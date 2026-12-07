-- ============================================================
-- Migrasi 004: security hardening (RLS + trigger + my_role + index GPS)
-- ============================================================
-- CARA MENJALANKAN (WAJIB MANUAL — sama seperti 002/003):
--   Dashboard Supabase -> SQL Editor -> paste isi file ini -> Run.
--   TIDAK BISA dijalankan otomatis (password DB hilang, tidak ada akses DDL).
--   File ini BELUM diterapkan — JANGAN klaim sudah diterapkan sebelum
--   dijalankan manual di SQL Editor dan hasil verifikasi di bawah dicek.
--
-- URUTAN EKSEKUSI (jangan dibalik):
--   1. supabase/migrations/002_roadiq_segments.sql
--   2. supabase/migrations/003_fix_grants_rls.sql
--   3. supabase/migrations/004_security_hardening.sql  <- file ini
--   Deploy BARU tidak perlu file ini: supabase/schema.sql sudah berisi
--   semua perubahan di bawah (schema.sql = deploy baru, 004 = DB live).
--   Keduanya harus tetap konsisten — bila mengubah salah satu, ubah
--   pasangannya juga.
--
-- Idempotent: semua perintah memakai IF NOT EXISTS / OR REPLACE /
-- DROP ... IF EXISTS, aman dijalankan berulang kali.
-- ============================================================

-- ---------- (1a) Tutup self-escalation di "profiles insert self" ----------
-- Policy lama: with check (id = auth.uid()) — user baru bisa mendaftarkan
-- dirinya dengan role = 'admin_pengawas' karena kolom role dikirim dari
-- client saat insert profile. Policy baru memaksa role = 'pm'; peran lain
-- hanya bisa diberikan Admin Pengawas (policy "profiles update admin")
-- atau service_role / SQL Editor.
drop policy if exists "profiles insert self" on public.profiles;
create policy "profiles insert self" on public.profiles for insert
  with check (id = auth.uid() and role = 'pm');

-- ---------- (1c) my_role() jadi SECURITY DEFINER ----------
-- "profiles read own or admin" memanggil fungsi ini saat membaca
-- public.profiles — sebagai SECURITY INVOKER, pembacaan profiles di dalam
-- fungsi memicu lagi policy yang sama -> rekursi RLS tak terbatas
-- (Postgres 42P17). Sebagai DEFINER, fungsi melewati RLS dan membaca
-- langsung dengan hak pemilik, jadi rekursi putus. search_path dikunci
-- ke public supaya pencarian skema tidak bisa dibajak.
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role::text from public.profiles where id = auth.uid();
$$;

-- ---------- (1b) Trigger: non-admin hanya boleh ubah STATUS reminder ----------
-- Policy "reminders update" memang mengizinkan semua user login (supaya
-- PM/checker bisa menandai DIBACA/DITINDAKLANJUTI) — tapi tanpa batasan
-- kolom, pm view-only bisa mengubah message, dt_code, driver_name,
-- vendor_name, type, overspeed_event_id. RLS tidak bisa membatasi PER
-- KOLOM, jadi pembatasnya trigger BEFORE UPDATE ini. service_role
-- (auth.uid() null — API route server) dan admin_pengawas boleh apa saja.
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

-- ---------- (1e) Unique index (imei, recorded_at) di gps_positions ----------
-- Satu tracker tidak boleh punya dua baris pada recorded_at yang sama.
-- Dedupe di app/api/gps-poll/route.ts (alreadyRecorded, ronde 4) tetap
-- lapisan pertama; index ini lapisan database-nya (race dua poll
-- bersamaan tetap tertangkap).
-- LANGKAH PEMBERSIHAN DULU: gps_positions lama bisa berisi duplikat
-- (poll berulang sebelum dedupe ronde 4). Tanpa dibersihkan, CREATE
-- UNIQUE INDEX gagal (23505) dan migrasi berhenti. Hapus duplikat dengan
-- menyimpan SATU baris per (imei, recorded_at) — baris dengan ctid
-- terkecil dipertahankan, sisanya dihapus. Perintah ini idempotent:
-- bila tidak ada duplikat, tidak ada baris yang terhapus.
delete from public.gps_positions a
using public.gps_positions b
where a.imei = b.imei
  and a.recorded_at = b.recorded_at
  and a.ctid > b.ctid;
create unique index if not exists idx_gps_imei_recorded_unique
  on public.gps_positions (imei, recorded_at);

-- ---------- (1d) Catatan: pemecahan blok DO ... EXCEPTION ... ----------
-- Perubahan 1d (satu blok DO ... EXCEPTION WHEN duplicate_object
-- THEN NULL; END; dipecah menjadi DROP POLICY IF EXISTS + CREATE
-- POLICY per policy) adalah perubahan CARA schema.sql ditulis, bukan
-- perubahan state DB — jadi TIDAK ada perintah DDL-nya di file ini.
-- Policy-policy di DB live sudah ada dari schema.sql/003; yang BERUBAH
-- di sini hanya "profiles insert self" (1a) di atas. Bila suatu saat ada
-- policy baru, tambahkan sebagai DROP + CREATE sendiri di migrasi
-- berikutnya, JANGAN dibungkus DO + EXCEPTION lagi (error tertelan
-- diam-diam dan policy yang gagal dibuat baru ketahuan setelah bocor).

-- ============================================================
-- VERIFIKASI SETELAH RUN (jalankan di SQL Editor, harus 4 baris):
--   select 'my_role definer' as cek,
--     prosecdef as ok
--     from pg_proc where proname = 'my_role' and pronamespace = 'public'::regnamespace;
--   select 'profiles insert self role=pm' as cek,
--     pg_get_expr(polwithcheck, polrelid) like '%role = ''pm''%' as ok
--     from pg_policy where polname = 'profiles insert self';
--   select 'trigger reminder' as cek,
--     count(*) = 1 as ok from pg_trigger where tgname = 'trg_restrict_reminder_update';
--   select 'idx gps unique' as cek,
--     pg_get_indexdef(indexrelid) like '%(imei, recorded_at)%' as ok
--     from pg_index where indexrelid = 'public.idx_gps_imei_recorded_unique'::regclass;
-- Keempatnya harus ok = true. Bila ada yang false, JANGAN lanjut deploy —
-- laporkan dan perbaiki dulu.
-- ============================================================
