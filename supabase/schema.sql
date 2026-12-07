-- ============================================================
-- Monitoring Hauling Pit -> Jetty — PT Lautan Hutan Lestari
-- Supabase (Postgres) schema
-- CARA PAKAI: buka project Supabase yang SUDAH ADA > SQL Editor >
-- paste SELURUH file ini > Run. Lalu jalankan seed.sql.
-- Jangan hardcode kredensial di mana pun; koneksi lewat env.
-- ============================================================

create extension if not exists "pgcrypto";

-- ---------- Peran ----------
do $$ begin
  create type app_role as enum ('admin_pengawas','checker_pit','checker_timbangan','pm');
exception when duplicate_object then null; end $$;

-- ---------- Profil pengguna (1 baris per user Supabase Auth) ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  role app_role not null default 'pm',
  created_at timestamptz not null default now()
);

-- ---------- Master data (hanya Admin Pengawas yang boleh ubah — lihat RLS di bawah) ----------
create table if not exists public.master_vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,            -- contoh: PT.BPH
  created_at timestamptz not null default now()
);

create table if not exists public.master_dt (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,            -- contoh: DT023
  vendor_id uuid not null references public.master_vendors(id),
  capacity_ton numeric(6,2) not null check (capacity_ton > 0),  -- kapasitas maks untuk flag OVERWEIGHT
  imei text unique,                      -- IMEI tracker gpsserver.id; mapping IMEI -> DT.
                                        -- HANYA Admin Pengawas yang mengisi (lihat RLS master).
                                        -- Kosong = DT belum terlacak di Peta Live.
  active boolean not null default true,
  created_at timestamptz not null default now()
);
-- Bila tabel sudah dibuat sebelum kolom imei ada (deploy lama):
alter table public.master_dt add column if not exists imei text unique;

create table if not exists public.master_excavators (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,            -- CEK-67 / CEK-62
  model text not null,                  -- PC 300 / PC 200
  owner text,                           -- CSMU
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.master_seams (
  id uuid primary key default gen_random_uuid(),
  code text not null unique             -- B10 .. B36, dari AKTUAL SAMPLING
);

create table if not exists public.master_qualities (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,            -- LS-LA / LS-HA / HS-LA / HS-HA
  spec text                              -- Ash <8%, TS <0,8% dst.
);

-- Kombinasi seam + quality yang VALID (40 kombinasi dari AKTUAL SAMPLING).
-- Checker hanya boleh memilih pasangan yang ada di tabel ini.
create table if not exists public.master_seam_quality (
  id uuid primary key default gen_random_uuid(),
  seam_id uuid not null references public.master_seams(id),
  quality_id uuid not null references public.master_qualities(id),
  unique (seam_id, quality_id)
);

create table if not exists public.master_drivers (
  id uuid primary key default gen_random_uuid(),
  name text not null,                    -- HANYA nama driver dari Surat Jalan/docket. Wawan, Tuwah, dkk adalah ADMIN JEMBATAN TIMBANG (peran checker_timbangan), BUKAN driver - jangan masukkan ke tabel ini
  vendor_id uuid references public.master_vendors(id),
  active boolean not null default true,
  unique (name, vendor_id)
);

-- ---------- Ritase (dibuat Checker Pit, kunci = Nomor Surat Jalan) ----------
create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  surat_jalan text not null unique,     -- join key ke timbangan
  trip_date date not null,
  shift text not null check (shift in ('Shift 1','Shift 2')),
  vendor_id uuid not null references public.master_vendors(id),
  dt_id uuid not null references public.master_dt(id),
  driver_id uuid references public.master_drivers(id),
  driver_name text not null,             -- disimpan apa adanya sesuai docket
  seam_id uuid not null references public.master_seams(id),
  quality_id uuid not null references public.master_qualities(id),
  excavator_id uuid not null references public.master_excavators(id),
  loader_owner text,                     -- CSMU
  dumping_location text,                 -- RL39 ROM B
  jam_masuk_tambang timestamptz,
  jam_keluar_tambang timestamptz,
  -- Tahap cycle (jam). Tahap >12 jam = parkir lintas hari, dikeluarkan dari rata-rata.
  loading_h numeric(6,2),
  haul_loaded_h numeric(6,2),
  dumping_h numeric(6,2),
  return_empty_h numeric(6,2),
  status text not null default 'OPEN' check (status in ('OPEN','CLOSE')),
  is_seed boolean not null default false, -- true = data contoh dari Excel, bukan produksi nyata
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (jam_keluar_tambang is null or jam_masuk_tambang is null or jam_keluar_tambang > jam_masuk_tambang)
);

-- ---------- Timbangan (diisi Checker Jembatan Timbang, men-CLOSE ritase) ----------
create table if not exists public.weighbridge (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  no_surat_timbangan text not null,      -- contoh: 17753/1
  -- SATUAN: TON (bukan kg). BRUTO/TARA/NETTO selalu dalam ton di seluruh aplikasi.
  bruto_ton numeric(8,2) not null check (bruto_ton > 0),
  tara_ton numeric(8,2) not null check (tara_ton > 0),
  netto_ton numeric(8,2) generated always as (bruto_ton - tara_ton) stored,
  tempat_timbang text not null default 'WB1',
  driver_name text not null,             -- sesuai docket (kolom Sopir); BUKAN admin timbangan
  status_penimbangan text default 'R1',
  weighed_at timestamptz not null default now(),  -- jam timbang itu sendiri
  weighed_by uuid references auth.users(id),
  weighed_by_name text,                  -- nama admin timbangan (misal TUWAH) — BUKAN driver
  -- TIDAK ADA field "Jam Kembali ke Pit" di tabel ini (koreksi user 2026-12-06):
  -- jam kembali ke Pit bukan urusan timbangan. Durasi perjalanan kosong dicatat
  -- sebagai return_empty_h (jam) di tabel trips, bukan sebagai jam di sini.
  check (bruto_ton > tara_ton)
);

-- ---------- HSE: overspeed & reminder ----------
create table if not exists public.overspeed_events (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid references public.trips(id),
  dt_code text not null,
  driver_name text,
  vendor_name text,
  zone text not null,                    -- Pit / Haul bermuatan / Return kosong
  speed_kmh numeric(5,1) not null,
  limit_kmh numeric(5,1) not null,
  duration_s integer not null default 0, -- harus >10 detik (anti spike GPS)
  location text,
  created_at timestamptz not null default now()
);

create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('OVERWEIGHT','OVERSPEED')),
  trip_id uuid references public.trips(id),
  overspeed_event_id uuid references public.overspeed_events(id) on delete set null,
  dt_code text not null,
  driver_name text,
  vendor_name text,
  message text not null,                 -- teks reminder untuk driver + pengawas vendor
  status text not null default 'BARU' check (status in ('BARU','DIBACA','DITINDAKLANJUTI')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Bila tabel sudah dibuat sebelum kolom penaut ada (deploy lama):
-- tautan ke event overspeed milik reminder ini (diisi gps-poll, migrasi 003).
alter table public.reminders add column if not exists overspeed_event_id uuid references public.overspeed_events(id) on delete set null;
create index if not exists idx_reminders_overspeed_event
  on public.reminders (overspeed_event_id) where overspeed_event_id is not null;

-- ---------- GPS gpsserver.id ----------
create table if not exists public.gps_positions (
  id uuid primary key default gen_random_uuid(),
  imei text not null,
  dt_code text,
  lat double precision not null,
  lng double precision not null,
  speed_kmh numeric(5,1) not null default 0,
  course integer,
  acc boolean,                           -- mesin menyala (acc=1)
  recorded_at timestamptz not null,      -- waktu server (UTC) -> tampil WIB di UI
  created_at timestamptz not null default now()
);
-- Unique index anti-duplikat GPS (1e): satu tracker tidak boleh punya dua
-- baris pada recorded_at yang sama. Dedupe di app/api/gps-poll/route.ts
-- (alreadyRecorded, ronde 4) tetap dipertahankan sebagai lapisan pertama;
-- index ini lapisan database-nya (race dua poll bersamaan tetap tertangkap).
-- Deploy BARU: tabel masih kosong, index langsung dibuat. DB LIVE: pakai
-- migrasi 004 (membersihkan duplikat lama dulu sebelum membuat index).
create unique index if not exists idx_gps_imei_recorded_unique
  on public.gps_positions (imei, recorded_at);

-- Segmen jalan ala RoadIQ per 100 m di koridor Pit-Jetty.
-- GPS SAJA tidak mendeteksi lubang: yang diukur = kecepatan rata-rata,
-- jumlah berhenti, dan hotspot lambat (proxy prioritas perbaikan jalan).
create table if not exists public.road_segments (
  id uuid primary key default gen_random_uuid(),
  segment_no integer not null,           -- segmen ke-n dari Pit (tiap 100 m) untuk GPS;
                                        -- untuk ROADIQ = indeks segmen dalam trip (boleh sama
                                        -- antar trip; identitasnya segment_key, lihat bawah).
  distance_from_pit_m integer not null,
  avg_speed_kmh numeric(5,1),
  stop_count integer not null default 0,
  sample_count integer not null default 0,
  -- Kolom skor ROADIQ (migrasi 002) — ditulis LANGSUNG di definisi tabel
  -- supaya deploy baru dari schema.sql saja sudah lengkap (tanpa 002 pun
  -- kolom ini ada). Migrasi 002 tetap idempotent (add column if not exists)
  -- untuk DB lama yang dibuat dari schema.sql versi sebelum ini.
  priority_score numeric(5,2),           -- skor prioritas ROADIQ 0-10
  median_anomaly_score numeric(6,3),    -- median skor anomali getaran
  observation_count integer not null default 0, -- jumlah observasi segmen
  confidence text,                       -- "HIGH" / "MEDIUM" / "LOW"
  geometry jsonb,                        -- GeoJSON LineString [lng, lat]
  computed_at timestamptz not null default now()
);
-- TIDAK ADA unique(segment_no) global: segmen ROADIQ dan GPS berbagi tabel
-- dengan key space berbeda (ROADIQ "$tripId:segment:$index", GPS "gps:<n>").
-- Uniknya: segment_key (unique index BIASA, lihat bawah) + segment_no hanya
-- unik untuk baris GPS (segment_key IS NULL).
-- PENTING: index segment_key WAJIB non-partial. Partial index
-- (WHERE segment_key IS NOT NULL, seperti di migrasi 002) TIDAK bisa dipakai
-- ON CONFLICT (segment_key) dari PostgREST/supabase-js — Postgres menolak
-- dengan 42P10 dan semua upsert segmen gagal HTTP 500. Unique index biasa
-- tetap mengizinkan banyak NULL, jadi baris GPS tanpa key tetap aman.
alter table public.road_segments add column if not exists segment_key text;
update public.road_segments set segment_key = 'gps:' || segment_no where segment_key is null;
do $$ begin
  if exists (
    select 1 from pg_constraint
    where conname = 'road_segments_segment_no_key'
      and conrelid = 'public.road_segments'::regclass
  ) then
    alter table public.road_segments drop constraint road_segments_segment_no_key;
  end if;
end $$;
create unique index if not exists idx_road_segments_segment_no_gps
  on public.road_segments (segment_no) where segment_key is null;
drop index if exists public.idx_road_segments_segment_key;
create unique index if not exists idx_road_segments_segment_key
  on public.road_segments (segment_key);
-- Index skor prioritas ROADIQ (sudah ada di migrasi 002; ditambahkan di
-- sini supaya deploy BARU dari schema.sql saja sudah lengkap tanpa 002).
-- Hanya kelengkapan deploy baru — DB live yang sudah menjalankan 002
-- tidak berubah (IF NOT EXISTS).
create index if not exists idx_road_segments_priority
  on public.road_segments (priority_score desc nulls last);

create table if not exists public.poll_log (
  id uuid primary key default gen_random_uuid(),
  status text not null,                  -- ok / not_configured / error
  positions_saved integer not null default 0,
  overspeed_detected integer not null default 0,
  message text,
  checked_at timestamptz not null default now()
);

-- ---------- Pengaturan (diisi Admin Pengawas) ----------
create table if not exists public.settings (
  id int primary key default 1,
  daily_target_ton numeric(8,2) not null default 100,  -- target harian (ton), diubah pengawas
  work_start_hour int not null default 6,   -- jam kerja mulai (WIB) untuk target per jam
  work_end_hour int not null default 18,    -- jam kerja selesai (WIB)
  speed_limit_pit numeric(5,1) not null default 25,
  speed_limit_loaded numeric(5,1) not null default 40,
  speed_limit_empty numeric(5,1) not null default 50,
  pit_lat double precision,
  pit_lng double precision,
  jetty_lat double precision,
  jetty_lng double precision,
  updated_at timestamptz not null default now(),
  check (id = 1)
);
-- Bila tabel settings sudah dibuat sebelum kolom jam kerja ada:
alter table public.settings add column if not exists work_start_hour int not null default 6;
alter table public.settings add column if not exists work_end_hour int not null default 18;

-- Normalisasi Nomor Surat Jalan (trim + UPPERCASE) di database, supaya
-- duplikat tidak bisa lolos lewat spasi / huruf kecil-besar.
create or replace function public.normalize_surat_jalan()
returns trigger language plpgsql as $$
begin
  new.surat_jalan := upper(btrim(new.surat_jalan));
  return new;
end;
$$;
drop trigger if exists trg_normalize_surat_jalan on public.trips;
create trigger trg_normalize_surat_jalan
  before insert or update of surat_jalan on public.trips
  for each row execute function public.normalize_surat_jalan();

-- UNIQUE + index (unique constraint sudah ada di definisi tabel; index ini
-- menegaskan + mempercepat cek duplikat di form).
create unique index if not exists idx_trips_surat_jalan_unique on public.trips (surat_jalan);
-- Satu ritase hanya boleh ditimbang SATU kali (Nomor Surat Jalan dipilih dari
-- dropdown ritase OPEN di form — tidak diketik manual; ritase CLOSE tidak muncul lagi).
create unique index if not exists idx_weighbridge_trip_unique on public.weighbridge (trip_id);

-- ---------- Target harian per tanggal (dari file Excel "Standar Parameter Operation") ----------
-- Periode EOM = tanggal 26 s.d. 25 bulan berikutnya (BUKAN bulan kalender).
-- Admin mengunggah file tiap akhir bulan; sistem mengimpor target tonase harian per tanggal.
-- Target 100 ton/hari di settings HANYA default/contoh bila file belum diimpor.
create table if not exists public.daily_targets (
  id uuid primary key default gen_random_uuid(),
  tanggal date not null unique,            -- satu baris per tanggal
  target_ton numeric(8,2) not null check (target_ton >= 0),
  periode_eom text not null,               -- contoh: 2026-11-26_2026-12-25
  sumber_file text,                        -- nama file Excel yang diimpor
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_daily_targets_periode on public.daily_targets (periode_eom, tanggal);

-- KOREKSI 2026-12-06: target 0 ton HARUS bisa disimpan — di file SPO asli
-- (Des 2026) ada hari bertarget 0 ton (27 Nov, 04 Des, 11 Des, 18 Des,
-- 25 Des) yang artinya tidak ada target produksi hari itu, bukan data hilang.
-- Bila tabel dibuat versi lama dengan check target_ton > 0, longgarkan di sini:
do $$ begin
  alter table public.daily_targets drop constraint if exists daily_targets_target_ton_check;
  alter table public.daily_targets add constraint daily_targets_target_ton_check check (target_ton >= 0);
exception when others then null; end $$;

-- ---------- Surat Peringatan / Reminder Pelanggaran (PDF HSE) ----------
-- Setiap reminder OVERWEIGHT/OVERSPEED diterbitkan sebagai PDF "Surat Peringatan"
-- yang ditujukan kepada DRIVER (tembusan: pengawas hauling vendor) — BUKAN kepada HSE.
-- Tabel ini mencatat PDF yang sudah diterbitkan (satu surat per reminder).
create table if not exists public.violation_letters (
  id uuid primary key default gen_random_uuid(),
  reminder_id uuid unique references public.reminders(id) on delete cascade,
  letter_no text not null unique,          -- contoh: SP-OVERSPEED-LHL/2026/08/001
  issued_at timestamptz not null default now(),
  issued_by uuid references auth.users(id)
);
create index if not exists idx_violation_letters_reminder on public.violation_letters (reminder_id);

-- SECURITY DEFINER (migrasi 003): trigger ini berjalan saat checker_timbangan
-- insert ke weighbridge (role authenticated). Sebagai SECURITY INVOKER
-- (default), INSERT reminder di dalam trigger ditolak RLS (tidak ada policy
-- INSERT reminders untuk checker). Sebagai DEFINER, trigger berjalan dengan
-- hak pemilik fungsi dan melewati RLS. SET search_path mencegah pembajakan skema.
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

-- ---------- RLS ----------
alter table public.profiles enable row level security;
alter table public.master_vendors enable row level security;
alter table public.master_dt enable row level security;
alter table public.master_excavators enable row level security;
alter table public.master_seams enable row level security;
alter table public.master_qualities enable row level security;
alter table public.master_seam_quality enable row level security;
alter table public.master_drivers enable row level security;
alter table public.trips enable row level security;
alter table public.weighbridge enable row level security;
alter table public.overspeed_events enable row level security;
alter table public.reminders enable row level security;
alter table public.gps_positions enable row level security;
alter table public.road_segments enable row level security;
alter table public.daily_targets enable row level security;
alter table public.violation_letters enable row level security;
alter table public.poll_log enable row level security;
alter table public.settings enable row level security;

-- Helper: peran user yang sedang login.
-- SECURITY DEFINER + SET search_path = public (1c): "profiles read own or
-- admin" memanggil fungsi ini saat membaca public.profiles — bila fungsi
-- ini SECURITY INVOKER (default), pembacaan profiles di dalam fungsi
-- memicu lagi policy yang sama -> rekursi RLS tak terbatas (Postgres
-- 42P17). Sebagai DEFINER, fungsi melewati RLS dan membaca langsung
-- dengan hak pemilik, jadi rekursi putus. search_path dikunci ke public
-- supaya pencarian skema tidak bisa dibajak.
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role::text from public.profiles where id = auth.uid();
$$;

-- Trigger: non-admin hanya boleh mengubah STATUS (+ updated_at) reminder (1b).
-- Policy "reminders update" di bawah memang mengizinkan semua user login
-- (supaya PM/checker bisa menandai DIBACA/DITINDAKLANJUTI) — tapi tanpa
-- batasan kolom, pm view-only bisa mengubah message, dt_code, driver_name,
-- vendor_name, type, overspeed_event_id. Policy RLS tidak bisa membatasi
-- PER KOLOM, jadi pembatasnya trigger BEFORE UPDATE ini: bila ada kolom
-- selain status/updated_at yang berubah dan pelakunya bukan admin, tolak.
-- service_role (auth.uid() null — API route server) dan admin_pengawas
-- boleh mengubah apa saja.
create or replace function public.restrict_reminder_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.my_role() = 'admin_pengawas' then
    return new;
  end if;
  if new.message is distinct from old.message
    or new.dt_code is distinct from old.dt_code
    or new.driver_name is distinct from old.driver_name
    or new.vendor_name is distinct from old.vendor_name
    or new.type is distinct from old.type
    or new.overspeed_event_id is distinct from old.overspeed_event_id
    or new.trip_id is distinct from old.trip_id
    or new.created_at is distinct from old.created_at
  then
    raise exception 'Hanya Admin Pengawas yang boleh mengubah isi reminder; peran lain hanya boleh mengubah status.';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_restrict_reminder_update on public.reminders;
create trigger trg_restrict_reminder_update
  before update on public.reminders
  for each row execute function public.restrict_reminder_update();

-- Semua user login boleh BACA data operasional (PM = view-only lewat sini).
-- Tulis dibatasi per peran; service_role (server) melewati RLS.
-- (1d) SETIAP policy ditulis sebagai pasangan DROP POLICY IF EXISTS +
-- CREATE POLICY sendiri — JANGAN lagi dibungkus satu blok
-- DO $$ ... EXCEPTION WHEN duplicate_object THEN NULL; END $$;.
-- Blok itu menelan SEMUA error diam-diam: bila satu policy gagal dibuat
-- (mis. salah nama kolom), eksekusi lanjut seolah semua policy berhasil
-- dan policy yang hilang baru ketahuan saat sudah bocor di produksi.
-- Dengan DROP + CREATE per policy, schema.sql gagal keras di baris yang
-- salah dan idempotent bila dijalankan ulang.
-- profiles: baca sendiri / admin baca semua
drop policy if exists "profiles read own or admin" on public.profiles;
create policy "profiles read own or admin" on public.profiles for select using (id = auth.uid() or public.my_role() = 'admin_pengawas');
-- (1a) insert self HANYA dengan role = 'pm': policy lama (id = auth.uid()
-- saja) membiarkan user baru mendaftarkan dirinya sebagai admin_pengawas
-- (self-escalation) — kolom role dikirim dari client saat insert profile.
-- Bila butuh peran selain pm, Admin Pengawas yang mengubahnya lewat
-- policy "profiles update admin" (atau service_role / SQL Editor).
drop policy if exists "profiles insert self" on public.profiles;
create policy "profiles insert self" on public.profiles for insert with check (id = auth.uid() and role = 'pm');
drop policy if exists "profiles update admin" on public.profiles;
create policy "profiles update admin" on public.profiles for update using (public.my_role() = 'admin_pengawas');

-- master: baca semua login; tulis hanya admin_pengawas
drop policy if exists "read master_vendors" on public.master_vendors;
create policy "read master_vendors" on public.master_vendors for select using (auth.uid() is not null);
drop policy if exists "write master_vendors admin" on public.master_vendors;
create policy "write master_vendors admin" on public.master_vendors for all using (public.my_role() = 'admin_pengawas');
drop policy if exists "read master_dt" on public.master_dt;
create policy "read master_dt" on public.master_dt for select using (auth.uid() is not null);
drop policy if exists "write master_dt admin" on public.master_dt;
create policy "write master_dt admin" on public.master_dt for all using (public.my_role() = 'admin_pengawas');
drop policy if exists "read master_excavators" on public.master_excavators;
create policy "read master_excavators" on public.master_excavators for select using (auth.uid() is not null);
drop policy if exists "write master_excavators admin" on public.master_excavators;
create policy "write master_excavators admin" on public.master_excavators for all using (public.my_role() = 'admin_pengawas');
drop policy if exists "read master_seams" on public.master_seams;
create policy "read master_seams" on public.master_seams for select using (auth.uid() is not null);
drop policy if exists "write master_seams admin" on public.master_seams;
create policy "write master_seams admin" on public.master_seams for all using (public.my_role() = 'admin_pengawas');
drop policy if exists "read master_qualities" on public.master_qualities;
create policy "read master_qualities" on public.master_qualities for select using (auth.uid() is not null);
drop policy if exists "write master_qualities admin" on public.master_qualities;
create policy "write master_qualities admin" on public.master_qualities for all using (public.my_role() = 'admin_pengawas');
drop policy if exists "read master_seam_quality" on public.master_seam_quality;
create policy "read master_seam_quality" on public.master_seam_quality for select using (auth.uid() is not null);
drop policy if exists "write master_seam_quality admin" on public.master_seam_quality;
create policy "write master_seam_quality admin" on public.master_seam_quality for all using (public.my_role() = 'admin_pengawas');
drop policy if exists "read master_drivers" on public.master_drivers;
create policy "read master_drivers" on public.master_drivers for select using (auth.uid() is not null);
drop policy if exists "write master_drivers admin" on public.master_drivers;
create policy "write master_drivers admin" on public.master_drivers for all using (public.my_role() = 'admin_pengawas');

-- trips: baca semua login; buat hanya checker_pit + admin; ubah hanya admin
drop policy if exists "trips read" on public.trips;
create policy "trips read" on public.trips for select using (auth.uid() is not null);
drop policy if exists "trips insert checker" on public.trips;
create policy "trips insert checker" on public.trips for insert with check (public.my_role() in ('checker_pit','admin_pengawas'));
drop policy if exists "trips update admin" on public.trips;
create policy "trips update admin" on public.trips for update using (public.my_role() = 'admin_pengawas');

-- weighbridge: baca semua; tulis hanya checker_timbangan + admin
drop policy if exists "wb read" on public.weighbridge;
create policy "wb read" on public.weighbridge for select using (auth.uid() is not null);
drop policy if exists "wb insert timbangan" on public.weighbridge;
create policy "wb insert timbangan" on public.weighbridge for insert with check (public.my_role() in ('checker_timbangan','admin_pengawas'));

-- reminders: baca semua; update status boleh semua peran operasional (tandai dibaca/ditindaklanjuti).
-- Isi reminder (message, dt_code, driver_name, vendor_name, type,
-- overspeed_event_id) dilindungi trigger trg_restrict_reminder_update (1b)
-- — policy ini sengaja tetap longgar supaya PM/checker tetap bisa ubah status.
drop policy if exists "reminders read" on public.reminders;
create policy "reminders read" on public.reminders for select using (auth.uid() is not null);
drop policy if exists "reminders update" on public.reminders;
create policy "reminders update" on public.reminders for update using (auth.uid() is not null);
-- reminders insert: peran timbangan/admin (trigger SECURITY DEFINER di
-- atas sudah melewati RLS; policy ini untuk jalur insert langsung).
drop policy if exists "reminders insert timbangan" on public.reminders;
create policy "reminders insert timbangan" on public.reminders for insert with check (public.my_role() in ('checker_timbangan','admin_pengawas'));

-- overspeed / gps / segments / poll_log: baca semua login; tulis via service_role (API route)
drop policy if exists "overspeed read" on public.overspeed_events;
create policy "overspeed read" on public.overspeed_events for select using (auth.uid() is not null);
drop policy if exists "gps read" on public.gps_positions;
create policy "gps read" on public.gps_positions for select using (auth.uid() is not null);
drop policy if exists "segments read" on public.road_segments;
create policy "segments read" on public.road_segments for select using (auth.uid() is not null);
drop policy if exists "poll log read" on public.poll_log;
create policy "poll log read" on public.poll_log for select using (auth.uid() is not null);

-- settings: baca semua; tulis hanya admin
drop policy if exists "settings read" on public.settings;
create policy "settings read" on public.settings for select using (auth.uid() is not null);
drop policy if exists "settings write admin" on public.settings;
create policy "settings write admin" on public.settings for all using (public.my_role() = 'admin_pengawas');

-- daily_targets: baca semua login; tulis (impor) hanya admin_pengawas
drop policy if exists "daily_targets read" on public.daily_targets;
create policy "daily_targets read" on public.daily_targets for select using (auth.uid() is not null);
drop policy if exists "daily_targets write admin" on public.daily_targets;
create policy "daily_targets write admin" on public.daily_targets for all using (public.my_role() = 'admin_pengawas');

-- violation_letters: baca semua login (PM/pengawas bisa melihat surat yang terbit);
-- tulis hanya lewat service_role (API route /api/reminders/[id]/pdf).
drop policy if exists "violation_letters read" on public.violation_letters;
create policy "violation_letters read" on public.violation_letters for select using (auth.uid() is not null);

-- PERBAIKAN 2026-12-07 (bot live test 08:10 WIB): RLS saja TIDAK cukup.
-- Tanpa GRANT eksplisit, REST API Supabase mengembalikan 403
-- "permission denied for table ..." meski pakai service_role key.
-- GRANT ini wajib ada di schema supaya deploy baru tidak mengulang bug yang sama.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
-- authenticated BUTUH tulis juga (bukan hanya select): dashboard menulis
-- langsung via REST (trips, weighbridge, reminders, daily_targets,
-- settings — lihat lib/store.ts). RLS policy tetap yang membatasi siapa
-- boleh apa; GRANT hanya membuka pintu level Postgres. Tanpa ini: 403
-- "permission denied for table ..." meski policy benar (migrasi 003).
grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on all tables in schema public to anon;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant select on tables to anon;
