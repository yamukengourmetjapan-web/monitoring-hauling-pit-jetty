-- ============================================================
-- Migrasi 002: kolom ROADIQ untuk tabel road_segments
-- ============================================================
-- CARA MENJALANKAN (WAJIB MANUAL):
--   File ini HARUS dijalankan manual via SQL Editor Supabase
--   (Dashboard Supabase -> SQL Editor -> paste isi file ini -> Run).
--   Koordinator TIDAK BISA menjalankan DDL lewat REST API Supabase,
--   dan password database hilang — jadi tidak ada cara otomatis.
--
--   Sampai migrasi ini diterapkan, endpoint POST /api/roadiq-ingest
--   tetap menerima dan menyimpan gps_positions, tapi segments TIDAK
--   tersimpan dan respons berisi segments_note:
--   "migrasi 002 belum diterapkan".
--
-- Idempotent: semua perintah memakai IF NOT EXISTS, aman dijalankan
-- berulang kali.
-- ============================================================

alter table public.road_segments
  add column if not exists priority_score numeric(5,2);

alter table public.road_segments
  add column if not exists median_anomaly_score numeric(6,3);

alter table public.road_segments
  add column if not exists observation_count integer not null default 0;

alter table public.road_segments
  add column if not exists confidence text;

-- GeoJSON LineString dari polyline segmen: {"type":"LineString","coordinates":[[lng,lat],...]}
alter table public.road_segments
  add column if not exists geometry jsonb;

-- segment_id asli dari ROADIQ (contoh "seg-12"), supaya segment_no
-- (int turunan) bisa ditelusur balik ke sumbernya.
alter table public.road_segments
  add column if not exists segment_key text;

-- Satu segment_key hanya boleh muncul sekali (parsial: NULL diabaikan,
-- jadi baris lama tanpa segment_key tidak bentrok).
create unique index if not exists idx_road_segments_segment_key
  on public.road_segments (segment_key)
  where segment_key is not null;

-- Index untuk urutan prioritas di dashboard (skor tertinggi dulu).
create index if not exists idx_road_segments_priority
  on public.road_segments (priority_score desc nulls last);
