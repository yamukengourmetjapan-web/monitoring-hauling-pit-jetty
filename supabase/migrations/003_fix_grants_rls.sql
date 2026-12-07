-- ============================================================
-- Migrasi 003: perbaiki GRANT/RLS + pisah key space road_segments
--          + tautan reminder <-> overspeed_event
-- ============================================================
-- CARA MENJALANKAN (WAJIB MANUAL — sama seperti 002):
--   Dashboard Supabase -> SQL Editor -> paste isi file ini -> Run.
--   TIDAK BISA dijalankan otomatis (password DB hilang, tidak ada akses DDL).
--
--   Sampai migrasi ini diterapkan, endpoint tetap jalan (degrade gracefully):
--   - POST /api/roadiq-ingest: segmen yang bentrok segment_no ATAU yang
--     upsert-nya ditolak karena index segment_key masih partial (42P10)
--     dicatat di segments_note, samples tetap tersimpan (200, bukan 500).
--   - GET /api/gps-poll: reminder overspeed tetap dibuat tanpa tautan
--     event (kolom overspeed_event_id belum ada).
--   - POST /api/road-segments: agregat dihitung tapi tidak tersimpan.
--   - Insert timbangan via dashboard (role authenticated) tetap GAGAL
--     sampai (a)+(b)+(c) di bawah diterapkan: itu memang butuh DDL ini.
--
-- Idempotent: semua perintah memakai IF NOT EXISTS / OR REPLACE /
-- DROP ... IF EXISTS / DO-block pengecekan, aman dijalankan berulang kali.
-- Urutan: jalankan SETELAH 002 (003 menambah kolom segment_key bila 002
-- terlewat, tapi kolom skor ROADIQ tetap butuh 002).
-- ============================================================

-- ---------- (a) GRANT INSERT/UPDATE/DELETE ke role authenticated ----------
-- RLS saja TIDAK cukup: tanpa GRANT, REST API mengembalikan 403
-- "permission denied for table ..." (sudah terbukti di bot live test
-- 7 Des 08:10 WIB untuk service_role; authenticated mengalami hal sama
-- untuk tulis). RLS policy tetap yang membatasi SIAPA boleh apa — GRANT
-- hanya membuka pintu di level Postgres.
grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on all tables in schema public to anon;

-- Tabel yang dibuat belakangan juga dapat GRANT yang sama:
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant select on tables to anon;

-- ---------- (b) Trigger timbangan jadi SECURITY DEFINER ----------
-- on_weighbridge_insert() berjalan saat checker_timbangan insert ke
-- weighbridge (role authenticated). Sebagai SECURITY INVOKER (default),
-- INSERT reminder di dalam trigger dievaluasi dengan hak checker dan
-- ditolak RLS (tidak ada policy INSERT reminders). Sebagai SECURITY
-- DEFINER, trigger berjalan dengan hak pemilik fungsi (postgres) dan
-- melewati RLS — insert reminder + CLOSE ritase selalu lolos.
-- SET search_path = public mencegah pencarian skema yang dibajak.
create or replace function public.on_weighbridge_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_trip public.trips%rowtype;
  v_dt public.master_dt%rowtype;
  v_vendor text;
  v_netto_ton numeric;
begin
  select * into v_trip from public.trips where id = new.trip_id;
  select * into v_dt from public.master_dt where id = v_trip.dt_id;
  select name into v_vendor from public.master_vendors where id = v_trip.vendor_id;
  v_netto_ton := new.netto_ton;

  update public.trips set status = 'CLOSE', updated_at = now() where id = new.trip_id;

  if v_netto_ton > v_dt.capacity_ton then
    insert into public.reminders (type, trip_id, dt_code, driver_name, vendor_name, message)
    values ('OVERWEIGHT', new.trip_id, v_dt.code, new.driver_name, v_vendor,
      format('REMINDER OVERWEIGHT — %s (%s), driver %s: NETTO %s ton melebihi kapasitas %s ton (Surat Jalan %s). Mohon kurangi muatan ritase berikutnya.',
        v_dt.code, v_vendor, new.driver_name,
        to_char(v_netto_ton, 'FM99990.00'), to_char(v_dt.capacity_ton, 'FM99990.00'), v_trip.surat_jalan));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_weighbridge_insert on public.weighbridge;
create trigger trg_weighbridge_insert
  after insert on public.weighbridge
  for each row execute function public.on_weighbridge_insert();

-- ---------- (c) Policy INSERT reminders ----------
-- Sabuk + pengaman untuk (b): bila ada jalur yang insert reminder langsung
-- sebagai authenticated (bukan lewat trigger), peran timbangan/admin boleh.
-- Trigger SECURITY DEFINER di atas sudah melewati RLS, jadi policy ini
-- tidak menghalangi trigger apa pun.
drop policy if exists "reminders insert timbangan" on public.reminders;
create policy "reminders insert timbangan" on public.reminders for insert
  with check (public.my_role() in ('checker_timbangan', 'admin_pengawas'));

-- ---------- (A1) Pisah key space road_segments ----------
-- Masalah: segment_no ROADIQ ("$tripId:segment:$index" -> dulu angka
-- pertama UUID, mis. 723) bentrok dengan segment_no GPS (1 segmen / 100 m)
-- karena unique(segment_no) global. Perbaikan:
--  1. segment_key (dari 002) dijamin ada + di-backfill untuk baris GPS lama
--     menjadi 'gps:<segment_no>' — jadi SEMUA baris punya key unik.
--  2. unique(segment_no) global DICABUT; diganti partial unique index
--     yang hanya berlaku untuk baris GPS (segment_key IS NULL).
--  3. unique segment_key sebagai index BIASA (bukan partial). Partial index
--     (WHERE segment_key IS NOT NULL, seperti di 002) TIDAK bisa dipakai
--     ON CONFLICT (segment_key) dari PostgREST/supabase-js — Postgres
--     menolak dengan 42P10 dan semua upsert segmen gagal HTTP 500.
--     Unique index biasa tetap mengizinkan banyak NULL.
--     (Identitas ROADIQ "$tripId:segment:$index" dan GPS "gps:<n>".)
alter table public.road_segments
  add column if not exists segment_key text;

-- Backfill dulu (sebelum index unik segment_no parsial dibuat, supaya
-- baris lama tidak tertinggal tanpa key).
update public.road_segments
  set segment_key = 'gps:' || segment_no
  where segment_key is null;

-- Cabut unique(segment_no) global (nama constraint default Postgres).
do $$ begin
  if exists (
    select 1 from pg_constraint
    where conname = 'road_segments_segment_no_key'
      and conrelid = 'public.road_segments'::regclass
  ) then
    alter table public.road_segments drop constraint road_segments_segment_no_key;
  end if;
end $$;

-- Unique segment_no HANYA untuk baris GPS (tanpa segment_key — baris lama
-- yang belum ter-backfill, bila ada). Baris ROADIQ (segment_key terisi)
-- boleh berbagi segment_no antar trip.
create unique index if not exists idx_road_segments_segment_no_gps
  on public.road_segments (segment_no)
  where segment_key is null;

-- Unique segment_key (identitas ROADIQ + GPS) sebagai index BIASA.
-- WAJIB non-partial: ON CONFLICT (segment_key) tidak bisa memakai partial
-- index (002) — Postgres 42P10, semua upsert segmen gagal 500.
-- Drop dulu partial index lama, lalu buat ulang tanpa WHERE.
drop index if exists public.idx_road_segments_segment_key;
create unique index if not exists idx_road_segments_segment_key
  on public.road_segments (segment_key);

-- ---------- (B6) Tautan reminder -> overspeed_event ----------
-- PDF surat peringatan harus memakai event milik reminder itu, bukan
-- event terbaru DT itu. gps-poll mengisi kolom ini saat reminder dibuat.
alter table public.reminders
  add column if not exists overspeed_event_id uuid references public.overspeed_events(id) on delete set null;

create index if not exists idx_reminders_overspeed_event
  on public.reminders (overspeed_event_id)
  where overspeed_event_id is not null;
