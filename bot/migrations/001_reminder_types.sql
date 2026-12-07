-- Migrasi OPSIONAL — Bot Pemantau
-- Jalankan di Supabase SQL Editor HANYA bila pengawas mau alert jenis lain
-- (TARGET_TERTINGGAL, OPEN_LAMA, BERHENTI_JALAN, GEOFENCE, RINGKASAN)
-- ikut tersimpan di tabel reminders, bukan hanya di outbox + webhook.
--
-- Default (tanpa migrasi ini): bot hanya menulis OVERWEIGHT / OVERSPEED ke
-- reminders, karena CHECK constraint tabel itu hanya mengizinkan dua jenis
-- tersebut. Itu sudah cukup untuk operasional — migrasi ini tidak wajib.
--
-- Setelah migrasi dijalankan, set BOT_EXTRA_TYPES_IN_DB=1 di .env bot.

alter table public.reminders drop constraint if exists reminders_type_check;
alter table public.reminders add constraint reminders_type_check
  check (type in (
    'OVERWEIGHT', 'OVERSPEED',
    'TARGET_TERTINGGAL', 'OPEN_LAMA', 'BERHENTI_JALAN',
    'GEOFENCE', 'RINGKASAN'
  ));
