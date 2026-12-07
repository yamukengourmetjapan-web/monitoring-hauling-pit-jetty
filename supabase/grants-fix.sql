-- PERBAIKAN 2026-12-07: service_role / authenticated / anon butuh GRANT eksplisit
-- di tabel-tabel schema.sql. RLS saja tidak cukup: tanpa GRANT, REST API
-- Supabase mengembalikan 403 "permission denied for table ..." meski pakai
-- service_role key. Jalankan file ini sekali di SQL Editor project yang sama.
-- (Bot live test 7 Des 08:10 WIB: koneksi OK, tapi trips/weighbridge/
--  daily_targets/reminders/dll 403 — setelah GRANT ini, bot bisa baca semua tabel.)
--
-- PERBAIKAN migrasi 003: authenticated juga butuh INSERT/UPDATE/DELETE,
-- bukan hanya SELECT — dashboard menulis langsung via REST (trips,
-- weighbridge, reminders, daily_targets, settings — lihat lib/store.ts).
-- RLS policy tetap yang membatasi SIAPA boleh apa; GRANT hanya membuka
-- pintu di level Postgres. Jalankan file ini (atau migrasi 003) sekali
-- di SQL Editor project yang sama.

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on all tables in schema public to anon;

-- Tabel yang dibuat belakangan juga dapat GRANT yang sama:
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant select on tables to anon;
