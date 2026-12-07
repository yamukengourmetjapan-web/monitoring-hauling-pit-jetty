# Objek GPS di gpsserver.id — hasil inspeksi panel 2026-12-07 10:33 WIB

Akun login: **bph** (nama Cristiano/Gilang Permadi tidak muncul di panel).
Panel: GPS-Server 3.1.24, https://gpsserver.id/tracking.php. Zona waktu panel UTC+8
(= WIB + 1 jam; jam di bawah ini waktu panel, kurangi 1 jam untuk WIB).

## API key — TIDAK ADA di panel
Semua 7 tab Settings (Objects, Events, Templates, KML, User interface, My account,
Sub accounts) + versi mobile + About sudah diperiksa: tidak ada kolom API key.
My account hanya berisi Contact information (semua kosong) + Change password.
Kesimpulan: API key harus diminta ke **administrator gpsserver.id**
(penjual/penyedia tracker). Tanpa key itu, `GPS_API_KEY` tidak bisa diisi dan
route `/api/gps-poll` tetap `not_configured`.

## Daftar objek — 15, semua Active, semua expire 2026-12-08 (!!)
| Nama | IMEI |
|---|---|
| BPH LV-601 | 353742373251677 |
| DT-010 | 353742373253384 |
| DT-013 # | 353742373251594 |
| DT-018* | 353742373039387 |
| DT-019* | 353742372663989 |
| DT-020* # | 353742373204478 |
| DT-021* | 353742373204460 |
| DT-023* | 353742373204353 |
| DT-024 | 353742373204304 |
| DT-025 | 353742373040831 |
| DT-026 | 353742373039460 |
| DT-027* | 353742373001916 |
| DT-028 | 353742373204270 |
| DT-029 # | 353742373202928 |
| DT-030 | 353742373204189 |

⚠️ **Semua objek expire 2026-12-08 (besok)** — kalau tidak diperpanjang,
tracking bisa berhenti. Konfirmasi perpanjangan ke penyedia.

## Posisi terakhir (dilihat 10:33 WIB)
- Klaster 12 unit di sekitar Muara Teweh (Kalimantan Tengah), klaster 2 unit
  di sekitar Rantau/Banjarmasin (Kalimantan Selatan).
- Bergerak saat itu: DT-010 (38 kph), DT-013 # (7 kph), DT-020* # (35 kph),
  DT-028 (35 kph). Sisanya 0 kph, Connection/GPS No.
- Contoh detail DT-028: -3.204182, 115.276033 (dekat Banjarmasin),
  11:33:33 waktu panel, speed 35 kph, Moving 17 mnt 32 dtk, engine ON,
  engine hours 8406 jam 28 mnt, fuel 198,2 L, odometer 10882 km, altitude 110 m.
- DT-023* terakhir update 2026-02-06 (sudah lama tidak aktif).

## Yang masih dibutuhkan
1. API key dari admin gpsserver.id (untuk `GPS_API_KEY`).
2. Perpanjangan masa aktif objek (expire 2026-12-08).
3. Konfirmasi: apakah semua 14 DT ini armada hauling Pit-Jetty LHL/BPH,
   dan LV-601 ikut dimonitor atau tidak.
