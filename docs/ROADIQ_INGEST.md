# Kontrak Ingest ROADIQ — POST /api/roadiq-ingest

Endpoint ini menerima kiriman lokasi GPS dan analisis segmen jalan dari
APK ROADIQ, lalu menyimpannya ke Supabase (`gps_positions` dan
`road_segments`).

## Endpoint

```
POST /api/roadiq-ingest
Content-Type: application/json
X-ROADIQ-KEY: <ROADIQ_INGEST_KEY>
```

## Auth

| Kondisi | Status | Respons |
| --- | --- | --- |
| Env `ROADIQ_INGEST_KEY` belum diset di server | 503 | `ROADIQ_INGEST_KEY belum dikonfigurasi di server` |
| Header `X-ROADIQ-KEY` tidak ada / tidak cocok | 401 | `X-ROADIQ-KEY salah atau tidak ada` |
| Supabase belum dikonfigurasi di server | 503 | `Supabase belum dikonfigurasi di server ...` |

Nilai key HANYA dari environment variable `ROADIQ_INGEST_KEY` di server.
Jangan pernah menulis nilai key di repo, dokumen, atau laporan.

## Payload

```json
{
  "device_id": "IMEI-860123456789012",
  "dt_code": "DT-07",
  "trip_id": "TRIP-2026-12-07-001",
  "samples": [
    {
      "lat": -1.1378,
      "lng": 114.5815,
      "speed_kmh": 32.5,
      "recorded_at": "2026-12-07T08:00:00Z",
      "accuracy_m": 4.2,
      "bearing": 128
    }
  ],
  "segments": [
    {
      "segment_id": "seg-12",
      "polyline": [[-1.1378, 114.5815], [-1.1381, 114.5820]],
      "priority_score": 8.75,
      "median_anomaly_score": 0.412,
      "observation_count": 37,
      "confidence": "high"
    }
  ]
}
```

| Field | Wajib | Keterangan |
| --- | --- | --- |
| `device_id` | Ya | String tidak kosong. Disimpan sebagai `imei` di `gps_positions`. |
| `dt_code` | Tidak | String. Disimpan sebagai `dt_code` di `gps_positions` (null bila kosong). |
| `trip_id` | Tidak | String. Diterima tapi **belum disimpan** — tabel `gps_positions` tidak punya kolom `trip_id`. |
| `samples` | Salah satu dari `samples` / `segments` harus ada dan tidak kosong | Array objek sampel GPS (lihat bawah). |
| `segments` | Salah satu dari `samples` / `segments` harus ada dan tidak kosong | Array objek segmen jalan (lihat bawah). |

### Sample (`samples[]`)

| Field | Wajib | Keterangan |
| --- | --- | --- |
| `lat` | Ya | Angka −90..90 |
| `lng` | Ya | Angka −180..180 |
| `recorded_at` | Ya | String tanggal ISO, contoh `2026-12-07T08:00:00Z` |
| `speed_kmh` | Tidak | Angka, default `0` |
| `bearing` | Tidak | Angka; dibulatkan ke int dan disimpan sebagai `course` (null bila tidak ada) |
| `accuracy_m` | Tidak | Diterima, tidak disimpan (tidak ada kolomnya) |

### Segment (`segments[]`)

| Field | Wajib | Keterangan |
| --- | --- | --- |
| `priority_score` | Ya | Angka |
| `segment_id` | Tidak | String asli ROADIQ, contoh `"723fce58-6b80-4602-a500-3081596b0c53:segment:18"` (format `"$tripId:segment:$segmentIndex"`, tripId UUID). Disimpan sebagai `segment_key` (setelah migrasi 002). |
| `polyline` | Tidak | Array titik `[lat, lng]`. Disimpan sebagai GeoJSON `LineString` di kolom `geometry` — urutan koordinat GeoJSON adalah `[lng, lat]`. |
| `median_anomaly_score` | Tidak | Angka |
| `observation_count` | Tidak | Angka (dibulatkan); juga dipakai sebagai `sample_count` |
| `confidence` | Tidak | String, contoh `"high"` |

### Pemetaan `segment_no` dan dua key space

Tabel `road_segments` dipakai bersama oleh dua sumber dengan key space
berbeda:

| Sumber | `segment_key` (identitas, unique) | `segment_no` |
| --- | --- | --- |
| ROADIQ (~20 m) | `"$tripId:segment:$segmentIndex"`, contoh `"723fce58-…:segment:18"` | indeks segmen dalam trip (`18`) |
| GPS (100 m, POST `/api/road-segments`) | `"gps:<n>"`, contoh `"gps:18"` | `n` (segmen ke-n dari Pit) |

Upsert ROADIQ memakai `onConflict: 'segment_key'` — BUKAN `segment_no`.
`segment_no` boleh sama antar trip (dua trip sama-sama punya segmen 18)
karena sejak migrasi 003 `unique(segment_no)` global dicabut dan diganti
partial unique index yang hanya berlaku untuk baris GPS
(`segment_no WHERE segment_key IS NULL`) + unique index `segment_key`.

Penurunan `segment_no` dari `segment_id` (lihat komentar di
`app/api/roadiq-ingest/route.ts`):

1. Angka SETELAH `"segment:"` — `"723fce58-6b80-4602-a500-3081596b0c53:segment:18"` → `18`.
   (Dulu dipakai angka PERTAMA string itu — `723` dari UUID — sehingga
   semua segmen satu trip jadi `segment_no` sama dan bentrok di
   `unique(segment_no)` → HTTP 500. Jangan ulangi.)
2. Bila tidak ada awalan `"segment:"`, kelompok angka TERAKHIR, contoh `"seg-12"` → `12`.
3. Kalau `segment_id` ada tapi tidak mengandung angka → hash stabil
   (FNV-1a) dari `segment_id`, modulo 1.000.000 + 1.
4. Kalau `segment_id` tidak ada → urutan segmen di request (mulai 1).

Nilai dijaga dalam int32 Postgres (≤ 2.147.483.647); bila melebihi,
dipotong modulo 1.000.000.000 + 1. Indeks segmen `0` sah (segmen pertama
trip) dan dipertahankan sebagai `0`.

**Sebelum migrasi 003 diterapkan**, upsert segmen yang bentrok
`segment_no` (kode Postgres 23505) TIDAK membuat request 500: samples
tetap tersimpan, respons 200 dengan
`segments_note: "migrasi 003 belum diterapkan (segment_no masih unique global — segmen ROADIQ bentrok)"`.

### `distance_from_pit_m`

Dihitung (haversine, dibulatkan ke meter) dari titik pertama polyline
terhadap koordinat Pit (`pit_lat`/`pit_lng` di tabel `settings`, id=1).
Kalau koordinat Pit tidak tersedia, diisi `0` dan request tidak gagal.

## Batas ukuran batch

| Batas | Nilai | Kalau dilanggar |
| --- | --- | --- |
| `samples` per request | maks 2.000 | 400 |
| `segments` per request | maks 500 | 400 |
| Ukuran body request (JSON) | maks 2 MB | 413 — pecah jadi beberapa request |
| Titik per `segments[i].polyline` | maks 1.000 | 400 — sederhanakan polyline / pecah segmen |

Insert `gps_positions` dilakukan per batch 500 baris.

**Kenapa ada batas body 2 MB dan polyline 1.000 titik?** Tanpa batas ukuran
body, satu request JSON raksasa bisa membuat server OOM sebelum validasi
batch sempat jalan. Batch maksimum yang sah (2.000 samples + 500 segmen
dengan polyline wajar) hanya ~300–500 KB, jadi 2 MB memberi ruang 4x
lipat untuk trip panjang. Satu segmen ROADIQ ~20–100 m; pada 1 Hz dan
40 km/jam itu ~9 titik per 100 m — 1.000 titik mencakup segmen sampai
~11 km, jauh di atas koridor Pit–Jetty yang wajar, tapi mencegah satu
segmen membawa puluhan ribu titik ke kolom JSONB `geometry`. Bila
polyline melebihi batas, APK harus menyederhanakan (mis. Douglas-Peucker)
atau memecah segmen sebelum mengirim.

## Contoh curl

```bash
curl -X POST https://monitoring-hauling-pit-jetty.netlify.app/api/roadiq-ingest \
  -H 'Content-Type: application/json' \
  -H 'X-ROADIQ-KEY: <ROADIQ_INGEST_KEY>' \
  -d '{
    "device_id": "IMEI-860123456789012",
    "dt_code": "DT-07",
    "samples": [
      {"lat": -1.1378, "lng": 114.5815, "speed_kmh": 32.5, "recorded_at": "2026-12-07T08:00:00Z", "bearing": 128}
    ],
    "segments": [
      {"segment_id": "seg-12", "polyline": [[-1.1378, 114.5815], [-1.1381, 114.5820]], "priority_score": 8.75, "median_anomaly_score": 0.412, "observation_count": 37, "confidence": "high"}
    ]
  }'
```

Ganti `<ROADIQ_INGEST_KEY>` dengan nilai dari environment variable server.
Jangan menulis nilai aslinya di mana pun.

## Respons

### Sukses — 200

```json
{
  "ok": true,
  "saved_positions": 1,
  "saved_segments": 1
}
```

Kalau migrasi 002 belum diterapkan, segments tidak tersimpan tapi
positions tetap masuk, dan respons berisi catatan:

```json
{
  "ok": true,
  "saved_positions": 1,
  "saved_segments": 0,
  "segments_note": "migrasi 002 belum diterapkan"
}
```

### Gagal — contoh

```json
{ "ok": false, "message": "Field device_id wajib diisi (string, tidak boleh kosong)" }
```

| Status | Kondisi |
| --- | --- |
| 400 | Body bukan JSON / bukan objek; `device_id` kosong; `samples` dan `segments` keduanya kosong/tidak ada; `samples` > 2.000 atau `segments` > 500; sample tanpa `lat`/`lng`/`recorded_at` yang valid; segment tanpa `priority_score`; tipe field salah (pesan menyebut nama field + indeks, contoh `samples[3].recorded_at tidak valid`) |
| 401 | `X-ROADIQ-KEY` salah atau tidak ada |
| 500 | Insert `gps_positions` gagal; atau upsert `road_segments` gagal karena sebab selain kolom migrasi belum ada (respons menyertakan `saved_positions` yang sudah tersimpan) |
| 503 | `ROADIQ_INGEST_KEY` belum dikonfigurasi di server; atau Supabase belum dikonfigurasi |

## Migrasi 002 — WAJIB diterapkan manual

Sebelum segments bisa tersimpan, jalankan
`supabase/migrations/002_roadiq_segments.sql` **manual via SQL Editor
Supabase** (Dashboard Supabase → SQL Editor → paste → Run). File itu
idempotent (`ADD COLUMN IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`).

## Migrasi 003 — WAJIB diterapkan manual (setelah 002)

Jalankan `supabase/migrations/003_fix_grants_rls.sql` manual via SQL
Editor Supabase. Isinya: GRANT tulis ke role `authenticated`, trigger
timbangan `SECURITY DEFINER`, policy INSERT `reminders`, kolom penaut
`reminders.overspeed_event_id`, dan pemisahan key space `road_segments`
(cabut `unique(segment_no)` global → partial unique index GPS +
unique `segment_key`; backfill baris GPS lama menjadi
`segment_key = 'gps:<segment_no>'`). Sampai 003 diterapkan, endpoint
tetap jalan dengan degradasi (lihat `segments_note` di atas).

Kolom yang ditambahkan ke `road_segments`: `priority_score`,
`median_anomaly_score`, `observation_count`, `confidence`, `geometry`
(jsonb GeoJSON LineString), `segment_key` (text, `segment_id` asli
ROADIQ) + index unik parsial pada `segment_key` dan index prioritas.

**Kalau migrasi belum diterapkan:** endpoint tetap jawab 200,
`samples` tetap tersimpan di `gps_positions`, `saved_segments` = 0,
dan ada `segments_note: "migrasi 002 belum diterapkan"`.
