-- ============================================================
-- SEED — Monitoring Hauling Pit -> Jetty
-- Jalankan SETELAH schema.sql, di SQL Editor project Supabase yang sama.
-- Isi: master data (vendor, excavator, seam, quality + 40 kombinasi valid,
-- driver, DT) + 5 ritase CONTOH dari Daily_September_2026 (26 Agt 2026)
-- + 1 ritase OPEN contoh. Semua baris contoh ditandai is_seed = true.
-- Data contoh ini BUKAN data produksi nyata — hapus dengan:
--   delete from public.trips where is_seed = true;
--   delete from public.weighbridge where trip_id not in (select id from public.trips);
-- ============================================================

-- Pengaturan dasar (target harian default 100 ton — prioritas user)
insert into public.settings (id, daily_target_ton, work_start_hour, work_end_hour, speed_limit_pit, speed_limit_loaded, speed_limit_empty)
values (1, 100, 6, 18, 25, 40, 50)
on conflict (id) do nothing;

-- Vendor (dari Daily: PT.BPH 270 / PT.BBP 67 / PT.MAS 50 ritase)
insert into public.master_vendors (name) values
  ('PT.BPH'), ('PT.BBP'), ('PT.MAS'), ('PT.LHL')
on conflict (name) do nothing;

-- Excavator Pit — HANYA 2 pilihan
insert into public.master_excavators (code, model, owner) values
  ('CEK-67', 'PC 300', 'CSMU'),
  ('CEK-62', 'PC 200', 'CSMU')
on conflict (code) do nothing;

-- Seam — 27 seam dari AKTUAL SAMPLING
insert into public.master_seams (code) values
  ('B10'),('B11'),('B12'),('B15'),('B16'),('B17'),('B18'),('B19'),('B19SUB'),
  ('B21SUB'),('B22'),('B23SUB'),('B24'),('B24SUB'),('B25'),('B25SUB'),('B26'),
  ('B26L'),('B26SUB'),('B26U'),('B27'),('B27SUB'),('B29'),('B29SUB'),('B30'),
  ('B34'),('B36')
on conflict (code) do nothing;

-- Quality — 4 kelas
insert into public.master_qualities (code, spec) values
  ('LS-LA', 'Ash <8%, TS <0,8%'),
  ('LS-HA', 'Ash >8%, TS <0,8%'),
  ('HS-LA', 'Ash <8%, TS >0,8%'),
  ('HS-HA', 'Ash >8%, TS >0,8%')
on conflict (code) do nothing;

-- 40 kombinasi seam + quality yang VALID (AKTUAL SAMPLING)
insert into public.master_seam_quality (seam_id, quality_id)
select s.id, q.id from public.master_seams s join public.master_qualities q on
  (s.code = 'B10'   and q.code in ('HS-HA','HS-LA'))
  or (s.code = 'B11'   and q.code in ('HS-LA','LS-HA','LS-LA'))
  or (s.code = 'B12'   and q.code in ('LS-HA','LS-LA'))
  or (s.code = 'B15'   and q.code in ('HS-HA','HS-LA','LS-HA','LS-LA'))
  or (s.code = 'B16'   and q.code in ('HS-HA'))
  or (s.code = 'B17'   and q.code in ('LS-HA','LS-LA'))
  or (s.code = 'B18'   and q.code in ('LS-LA'))
  or (s.code = 'B19'   and q.code in ('LS-LA'))
  or (s.code = 'B19SUB' and q.code in ('LS-HA'))
  or (s.code = 'B21SUB' and q.code in ('LS-HA','LS-LA'))
  or (s.code = 'B22'   and q.code in ('LS-HA'))
  or (s.code = 'B23SUB' and q.code in ('LS-HA','LS-LA'))
  or (s.code = 'B24'   and q.code in ('LS-HA'))
  or (s.code = 'B24SUB' and q.code in ('LS-HA'))
  or (s.code = 'B25'   and q.code in ('LS-HA','LS-LA'))
  or (s.code = 'B25SUB' and q.code in ('LS-HA'))
  or (s.code = 'B26'   and q.code in ('LS-LA'))
  or (s.code = 'B26L'  and q.code in ('LS-HA'))
  or (s.code = 'B26SUB' and q.code in ('LS-HA','LS-LA'))
  or (s.code = 'B26U'  and q.code in ('LS-LA'))
  or (s.code = 'B27'   and q.code in ('LS-LA'))
  or (s.code = 'B27SUB' and q.code in ('LS-HA'))
  or (s.code = 'B29'   and q.code in ('LS-HA','LS-LA'))
  or (s.code = 'B29SUB' and q.code in ('LS-HA'))
  or (s.code = 'B30'   and q.code in ('LS-HA'))
  or (s.code = 'B34'   and q.code in ('LS-HA'))
  or (s.code = 'B36'   and q.code in ('LS-HA'))
on conflict do nothing;

-- Driver (nama sesuai docket, dari Daily 26 Agt 2026)
-- KLARIFIKASI USER 2026-12-06: Wawan, Tuwah, dkk adalah ADMIN JEMBATAN TIMBANG, BUKAN driver.
-- Nama-nama dari kolom Sopir/Operator file Daily JANGAN dipakai sebagai driver.
-- Master driver SENGAJA DIKOSONGKAN di seed ini — daftar driver yang benar menunggu user.
-- Admin Pengawas menambahkan driver nanti lewat halaman Master Data, setelah daftar
-- driver benar diterima. Driver nyata diisi sesuai Surat Jalan/docket saat input.
-- (Tidak ada INSERT ke master_drivers di seed ini.)

-- DT + kapasitas (dipakai flag OVERWEIGHT; DT023 sengaja 30 t supaya contoh
-- ritase 260900001 (30,49 t) memicu reminder OVERWEIGHT).
-- IMEI sengaja NULL: isi IMEI tracker asli tiap DT di Master Data (Admin Pengawas).
-- JANGAN mengarang IMEI — tanpa IMEI yang benar, DT tidak muncul di Peta Live.
insert into public.master_dt (code, vendor_id, capacity_ton, imei) values
  ('DT023', (select id from public.master_vendors where name='PT.BPH'), 30, null),
  ('DT025', (select id from public.master_vendors where name='PT.BPH'), 32, null),
  ('DT026', (select id from public.master_vendors where name='PT.BPH'), 32, null),
  ('DT029', (select id from public.master_vendors where name='PT.BPH'), 32, null),
  ('DT819', (select id from public.master_vendors where name='PT.MAS'), 36, null),
  ('DT807', (select id from public.master_vendors where name='PT.MAS'), 36, null),
  ('DT822', (select id from public.master_vendors where name='PT.MAS'), 36, null)
on conflict (code) do nothing;

-- ---- 5 ritase CONTOH (CLOSE) + 1 OPEN, dari Daily 26 Agt 2026 ----
-- Jam masuk/keluar dalam WIB; loading/haul/dumping/return dalam jam.
-- Perhatian: cycle time di Excel aslinya cacat untuk ritase lintas hari;
-- contoh di bawah semuanya <12 jam per tahap, jadi aman.
insert into public.trips
  (surat_jalan, trip_date, shift, vendor_id, dt_id, driver_id, driver_name, seam_id, quality_id, excavator_id, loader_owner, dumping_location, jam_masuk_tambang, jam_keluar_tambang, loading_h, haul_loaded_h, dumping_h, return_empty_h, status, is_seed)
values
  ('260900001','2026-08-26','Shift 1',
    (select id from public.master_vendors where name='PT.BPH'),
    (select id from public.master_dt where code='DT023'),
    null, -- driver ritase contoh 260900001 BELUM DIKONFIRMASI (koreksi user 2026-12-06)
    'BELUM DIKONFIRMASI',
    (select id from public.master_seams where code='B27'),
    (select id from public.master_qualities where code='LS-LA'),
    (select id from public.master_excavators where code='CEK-67'),
    'CSMU','RL39 ROM B','2026-08-26 05:04:00+07','2026-08-26 06:32:00+07',1.47,0.90,0.07,1.02,'CLOSE',true),
  ('260900002','2026-08-26','Shift 1',
    (select id from public.master_vendors where name='PT.BPH'),
    (select id from public.master_dt where code='DT026'),
    null, -- driver BELUM DIKONFIRMASI (lihat catatan di atas)
    'BELUM DIKONFIRMASI',
    (select id from public.master_seams where code='B27'),
    (select id from public.master_qualities where code='LS-LA'),
    (select id from public.master_excavators where code='CEK-67'),
    'CSMU','RL39 ROM B','2026-08-26 05:07:00+07','2026-08-26 06:41:00+07',1.57,0.88,0.08,0.88,'CLOSE',true),
  ('260900003','2026-08-26','Shift 1',
    (select id from public.master_vendors where name='PT.BPH'),
    (select id from public.master_dt where code='DT025'),
    null, -- driver BELUM DIKONFIRMASI (lihat catatan di atas)
    'BELUM DIKONFIRMASI',
    (select id from public.master_seams where code='B27'),
    (select id from public.master_qualities where code='LS-LA'),
    (select id from public.master_excavators where code='CEK-67'),
    'CSMU','RL39 ROM B','2026-08-26 05:08:00+07','2026-08-26 06:51:00+07',1.73,0.92,0.12,0.90,'CLOSE',true),
  ('260900004','2026-08-26','Shift 1',
    (select id from public.master_vendors where name='PT.BPH'),
    (select id from public.master_dt where code='DT029'),
    null, -- driver BELUM DIKONFIRMASI (lihat catatan di atas)
    'BELUM DIKONFIRMASI',
    (select id from public.master_seams where code='B27'),
    (select id from public.master_qualities where code='LS-LA'),
    (select id from public.master_excavators where code='CEK-67'),
    'CSMU','RL39 ROM B','2026-08-26 05:09:00+07','2026-08-26 06:58:00+07',1.85,0.87,0.08,0.83,'CLOSE',true),
  ('260900005','2026-08-26','Shift 1',
    (select id from public.master_vendors where name='PT.MAS'),
    (select id from public.master_dt where code='DT819'),
    null, -- driver BELUM DIKONFIRMASI (lihat catatan di atas)
    'BELUM DIKONFIRMASI',
    (select id from public.master_seams where code='B27'),
    (select id from public.master_qualities where code='LS-LA'),
    (select id from public.master_excavators where code='CEK-67'),
    'CSMU','RL39 ROM B','2026-08-26 05:13:00+07','2026-08-26 07:25:00+07',2.17,0.82,0.13,1.00,'CLOSE',true),
  ('260900010','2026-08-26','Shift 1',
    (select id from public.master_vendors where name='PT.BBP'),
    (select id from public.master_dt where code='DT026'),
    null, -- driver BELUM DIKONFIRMASI (lihat catatan di atas)
    'BELUM DIKONFIRMASI',
    (select id from public.master_seams where code='B17'),
    (select id from public.master_qualities where code='LS-HA'),
    (select id from public.master_excavators where code='CEK-62'),
    'CSMU','RL39 ROM B','2026-08-26 07:10:00+07','2026-08-26 08:05:00+07',1.60,null,null,null,'OPEN',true)
on conflict (surat_jalan) do nothing;

-- Timbangan contoh — SATUAN TON (nilai asli Daily dalam kg dibagi 1.000).
-- Admin Jembatan Timbang contoh: TUWAH dan WAWAN (peran checker_timbangan) — dicatat di
-- kolom weighed_by (auth user), BUKAN di kolom driver. Contoh profiles (isi setelah user Auth dibuat):
--   insert into public.profiles (id, email, full_name, role) values ('<UUID TUWAH>', 'tuwah@lhl.co.id', 'TUWAH', 'checker_timbangan');
--   insert into public.profiles (id, email, full_name, role) values ('<UUID WAWAN>', 'wawan@lhl.co.id', 'WAWAN', 'checker_timbangan');
-- Timbangan contoh (NETTO dihitung otomatis BRUTO-TARA; trigger men-CLOSE ritase
-- dan membuat reminder OVERWEIGHT untuk 260900001 karena 30,49 t > 30 t).
-- NOTE: trigger hanya jalan saat INSERT; karena ritase sudah CLOSE di atas,
-- reminder contoh dimasukkan eksplisit di bawah supaya dashboard HSE tidak kosong.
insert into public.weighbridge (trip_id, no_surat_timbangan, bruto_ton, tara_ton, tempat_timbang, driver_name, status_penimbangan, weighed_by_name)
select id, x.no_surat, x.bruto, x.tara, 'WB1', x.driver, 'R1', 'TUWAH'
from public.trips t
join (values
  ('260900001','17753/1',46.02,15.53,'BELUM DIKONFIRMASI'),
  ('260900002','17754/1',47.23,15.75,'BELUM DIKONFIRMASI'),
  ('260900003','17755/1',46.52,15.64,'BELUM DIKONFIRMASI'),
  ('260900004','17756/1',45.97,15.63,'BELUM DIKONFIRMASI'),
  ('260900005','17766/1',54.48,18.96,'BELUM DIKONFIRMASI')
) as x(surat, no_surat, bruto, tara, driver) on x.surat = t.surat_jalan
where not exists (select 1 from public.weighbridge w where w.trip_id = t.id);

-- Reminder OVERWEIGHT contoh (untuk 260900001) + OVERSPEED contoh
insert into public.reminders (type, trip_id, dt_code, driver_name, vendor_name, message, status)
select 'OVERWEIGHT', t.id, 'DT023', 'BELUM DIKONFIRMASI', 'PT.BPH',
  'REMINDER OVERWEIGHT — DT023 (PT.BPH), driver belum dikonfirmasi: NETTO 30,49 ton melebihi kapasitas 30,00 ton (Surat Jalan 260900001, 26 Agt 2026). Mohon kurangi muatan ritase berikutnya.', 'BARU'
from public.trips t where t.surat_jalan = '260900001'
and not exists (select 1 from public.reminders r where r.trip_id = t.id and r.type = 'OVERWEIGHT');

-- Idempoten: guard WHERE NOT EXISTS (tabel ini tidak punya unique key untuk
-- ON CONFLICT — id-nya gen_random_uuid — jadi jalankan ulang tidak menggandakan).
insert into public.overspeed_events (dt_code, driver_name, vendor_name, zone, speed_kmh, limit_kmh, duration_s, location)
select 'DT026','BELUM DIKONFIRMASI','PT.BPH','Haul bermuatan',47,40,14,'Segmen 12 (koridor Pit-Jetty)'
where not exists (select 1 from public.overspeed_events where dt_code = 'DT026' and zone = 'Haul bermuatan' and speed_kmh = 47 and duration_s = 14 and location = 'Segmen 12 (koridor Pit-Jetty)');

-- Reminder OVERSPEED contoh — DITautkan ke event contoh di atas via
-- reminders.overspeed_event_id (skema migrasi 003) supaya PDF suratnya
-- memakai angka event yang benar, bukan '—'. Subselect mencari event
-- contoh itu (bila seed dijalankan sebelum 003, kolom belum ada dan
-- seed gagal di baris ini — jalankan 003 dulu, atau seed tanpa baris ini).
insert into public.reminders (type, dt_code, driver_name, vendor_name, message, status, overspeed_event_id)
select 'OVERSPEED', 'DT026','BELUM DIKONFIRMASI','PT.BPH',
  'REMINDER OVERSPEED — DT026 (PT.BPH), driver belum dikonfirmasi: 47 km/jam di zona Haul bermuatan (batas 40 km/jam) selama 14 detik, Segmen 12 koridor Pit-Jetty, 26 Agt 2026 06:20 WIB. Mohon patuhi batas kecepatan.', 'BARU',
  (select id from public.overspeed_events where dt_code = 'DT026' and zone = 'Haul bermuatan' and speed_kmh = 47 and duration_s = 14 and location = 'Segmen 12 (koridor Pit-Jetty)' limit 1)
where not exists (select 1 from public.reminders where type = 'OVERSPEED' and dt_code = 'DT026' and message = 'REMINDER OVERSPEED — DT026 (PT.BPH), driver belum dikonfirmasi: 47 km/jam di zona Haul bermuatan (batas 40 km/jam) selama 14 detik, Segmen 12 koridor Pit-Jetty, 26 Agt 2026 06:20 WIB. Mohon patuhi batas kecepatan.');
