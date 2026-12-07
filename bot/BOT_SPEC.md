# BOT SPEC — Bot Pemantau Monitoring Hauling Pit → Jetty

Dokumen ini arsitektur lengkap bot. Tujuannya: semua yang "berat" sudah
disusun di sini, supaya nanti bot tinggal running di mesin yang selalu nyala.
Bahasa Indonesia. Waktu: WIB (Asia/Jakarta).

## 0. Ringkasan satu paragraf

Bot adalah proses kecil (satu file `bot.py`, Python stdlib saja) yang jalan
tiap 1 menit. Ia membaca Supabase (tabel yang sama dengan aplikasi web),
menjalankan **aturan deterministik** (angka vs batas) untuk mendeteksi
overspeed, overweight, target tertinggal, ritase OPEN terlalu lama, dan DT
berhenti di jalan. Alert yang lolos aturan ditulis ke tabel `reminders`
(bila jenisnya diizinkan) dan selalu disimpan sebagai file di `bot/outbox/`
plus dikirim ke webhook bila dikonfigurasi. **AI hanya merangkai kalimat
ringkasan** dari angka yang sudah dihitung aturan — bila AI mati, template
teks tetap jalan dan tidak ada alert yang hilang.

## 1. Sumber data (satu sumber kebenaran: Supabase)

| Data | Tabel Supabase | Dipakai bot untuk |
|---|---|---|
| Ritase | `trips` | Status OPEN/CLOSE, Surat Jalan, DT, driver (docket), seam/quality, jam masuk/keluar tambang |
| Timbangan | `weighbridge` | NETTO ton (BRUTO−TARA), `weighed_at` → progres per jam. **Satu-satunya sumber tonase.** Estimasi checker tidak dipakai. |
| Master DT | `master_dt` | Kode DT, kapasitas ton (flag overweight), IMEI tracker |
| Master vendor | `master_vendors` | Nama vendor per DT (penerima reminder) |
| Target harian | `daily_targets` | Target ton/hari dari file SPO, periode EOM 26–25 |
| Pengaturan | `settings` | Target default, jam kerja (06:00–18:00), batas kecepatan, koordinat Pit/Jetty |
| Event overspeed | `overspeed_events` | Dibuat `/api/gps-poll` (2 posisi berurutan di atas batas) — bot mengubahnya jadi reminder |
| Reminder | `reminders` | Tujuan tulis bot (OVERWEIGHT/OVERSPEED). Bot juga membaca tabel ini untuk anti-duplikat. |
| Posisi GPS | `gps_positions` | Posisi terakhir per DT → berhenti di jalan + geofence |
| Surat pelanggaran | `violation_letters` | Dicatat aplikasi web saat PDF terbit — bot TIDAK membuat PDF |

Bot **tidak** membaca file Excel langsung. Target SPO masuk lewat tabel
`daily_targets` (diimpor admin dari aplikasi web, lihat `lib/spo.ts`).

Pembacaan tabel lewat `SupabaseRest.table()` memakai paginasi limit+offset
(env `BOT_PAGE_SIZE`, default 1000) sampai semua baris terambil — agregat
EOM tidak terpotong bila `trips`/`weighbridge` melewati 1000 baris.

Nama tabel/kolom di atas diambil dari `supabase/schema.sql` — jangan
mengarang nama baru. Bila skema berubah, ubah `bot.py` fungsi `load_all()`.

## 2. Aturan alert (deterministik — tanpa AI)

### 2.1 Overspeed — `OVERSPEED`

- Sumber: baris baru `overspeed_events` (dibuat `/api/gps-poll`).
- Syarat event: kecepatan di atas batas selama **>10 detik** (2 posisi
  berurutan di atas batas; anti spike GPS).
- Batas: Pit **25**, Haul bermuatan **40**, Return kosong **50** km/jam
  (dari `settings`; zona dari jarak ke Pit/Jetty, radius 300 m).
- Bot: satu event → satu reminder `OVERSPEED` (dedupe `overspeed:<id>`).
- Penerima: driver DT + pengawas hauling vendor.

### 2.2 Overweight — `OVERWEIGHT`

- Syarat: `weighbridge.netto_ton > master_dt.capacity_ton`.
- Satu reminder per ritase (`trip_id`). Trigger database
  `on_weighbridge_insert()` sudah membuat reminder ini saat timbang; bot
  adalah jaring pengaman bila reminder belum ada.
- Penerima: driver DT + pengawas hauling vendor.

### 2.3 Target per jam tertinggal — `TARGET_TERTINGGAL`

- Target hari ini: `daily_targets[tanggal]` bila ada, else
  `settings.daily_target_ton` (default 100 ton — hanya contoh — dan HANYA
  bila nilainya None/tidak ada; nilai 0 yang disengaja dihormati sebagai 0,
  bukan 100). Perilaku yang sama dipakai agregat EOM untuk tanggal tanpa
  baris SPO.
- Target kumulatif jam berjalan = target harian ÷ jam kerja × jam yang
  sudah lewat (jam kerja default 06:00–18:00 = 12 jam).
- Aktual kumulatif = jumlah NETTO timbangan (`weighed_at`) sampai jam itu.
- Alert bila selisih negatif **≥10 ton DAN ≥10%** dari target kumulatif,
  sekali per jam. Hari bertarget **0 ton** (Jumat di SPO) tidak pernah
  alert — 0 artinya tidak ada target hari itu, bukan tertinggal.
- Perhitungan ini sama persis dengan `lib/progress.ts` di aplikasi web.
- Penerima: pengawas + PM. Tidak ditulis ke `reminders` (lihat §6).

### 2.4 Ritase OPEN terlalu lama — `OPEN_LAMA`

- Syarat: status `OPEN` dan umur ritase **>6 jam** sejak
  `jam_keluar_tambang` (fallback `jam_masuk_tambang`, lalu `created_at`).
- Sekali per ritase. Penerima: pengawas.

### 2.5 DT berhenti di jalan >2 menit — `BERHENTI_JALAN`

- Syarat: rangkaian posisi GPS berurutan dengan kecepatan **≤2,9 km/jam**
  (≈0,8 m/s, ambang diam V0 ROADIQ) selama **≥120 detik**, `acc = true`
  (mesin menyala), posisi terakhir **di luar** geofence Pit/Jetty
  (radius 300 m), dan data terakhir ≤30 menit dari waktu jalan bot.
- Posisi diam **di dalam** Pit/Jetty TIDAK dihitung (itu antre / loading /
  bongkar). Mesin mati = parkir, bukan berhenti di jalan.
- Sekali per jam per DT. Penerima: pengawas.

### 2.6 Geofence masuk/keluar — `GEOFENCE` (info, bukan alert)

- Bot mencatat zona terakhir per DT di `state.json`; bila zona berubah
  (Pit → Jalan, Jalan → Jetty, dst.) ditulis ke outbox sebagai info.
  Dipakai Peta Live; tidak mengirim peringatan.

### 2.7 Yang TIDAK dideteksi bot (jujur)

- **Lubang / kerusakan jalan**: GPS hanya memberi kecepatan rata-rata
  dan berhenti per segmen 100 m (proxy prioritas perbaikan). Skor getaran
  butuh accelerometer — bukan tugas bot ini.
- **Off-route (keluar jalur)**: belum ada polyline jalan hasil survei.
  Bila polyline tersedia, tambahkan aturan jarak tegak lurus ke polyline.
- **Muatan dari sensor**: status bermuatan/kosong diperkirakan dari
  ritase OPEN (lihat `lib/gps.ts`), bukan sensor muatan.

## 3. Jadwal

| Kapan | Apa | Keterangan |
|---|---|---|
| Tiap 1 menit | Putaran aturan §2 | Dipicu cron / systemd timer (oneshot) / Task Scheduler |
| Tiap jam, menit 00 | Ringkasan per jam | Hanya jam kerja (≥06:00) |
| Akhir shift (default 18:00) | Ringkasan shift | |
| Harian 19:00 WIB | Ringkasan harian | Sekali per tanggal |
| Tanggal 25, 19:00 WIB | Ringkasan EOM | Sekali per periode 26–25 |
| Saat ada alert | Alert langsung | Tidak menunggu jadwal ringkasan |

Ringkasan memakai angka `build_stats()` (total ton hari itu, ritase
CLOSE/OPEN, overspeed/overweight hari itu, per vendor, status ON-TRACK /
TERTINGGAL). Bila target hari itu belum ada di `daily_targets`, ringkasan
menyebut sumbernya: "default pengawas (file SPO belum diimpor)".
Pengecualian: ringkasan EOM memakai `build_eom_stats()` — agregat
seluruh periode 26–25 (total ton, total target SPO periode, ritase,
overspeed/overweight, per vendor) — bukan angka satu hari.

## 4. Siapa menerima apa

| Penerima | Menerima | Lewat |
|---|---|---|
| Driver DT (per kejadian) | Reminder overspeed / overweight dirinya | Outbox + webhook (diteruskan pengawas/vendor — bot tidak menyimpan nomor HP driver) |
| Pengawas hauling vendor | Semua reminder vendor-nya + target tertinggal + OPEN lama + berhenti | Outbox + webhook |
| PM (view-only) | Ringkasan per jam, shift, harian, EOM; jawaban pertanyaan produksi | Outbox + webhook |
| Admin Pengawas | Semua di atas + log putaran bot | Outbox + log konsol |

**Bot tidak menyimpan nomor WhatsApp/Telegram siapa pun.** Pengiriman ke
orang dilakukan lewat `BOT_WEBHOOK_URL` (misal n8n / Zapier / bot Telegram
via Bot API / WhatsApp gateway) yang dikonfigurasi pengawas. Bila webhook
kosong, semua pesan tetap tersimpan rapi di `bot/outbox/` (file `.md` +
`.json` per kejadian) dan bisa dibaca / diteruskan manual.

## 5. Otak AI — peran, batas, dan fallback

### 5.1 Peran AI: hanya merangkai kalimat

AI dipanggil **hanya** untuk ringkasan (per jam / shift / harian / EOM)
dan jawaban PM. Input ke AI adalah JSON angka yang sudah final; prompt
sistem (`bot/system-prompt.md`) melarang AI mengubah angka, menambah data,
atau menyatakan pelanggaran baru. Alert (§2) **tidak pernah** melewati AI.

### 5.2 Otak AI bukan Claude asli — ini fakta yang harus diingat

Yang ditemukan semalam (FreeLLMAPI / free-claude-code) adalah **router
lokal**: tampilannya Claude Code/Desktop, label "Opus" cuma label. Otak
yang menjawab adalah model gratis dari pool lain — default **NVIDIA
Nemotron-3-Ultra-550B** (via NVIDIA NIM), atau Gemini free tier, Qwen,
GPT-OSS, dst. Konsekuensinya:

- Kualitas di bawah model frontier; kadang jawaban bisa berganti model
  di tengah jalan (free-tier throttling).
- **Server router harus tetap jalan** di satu mesin (laptop/VPS). Mesin
  mati = AI mati (aturan tetap jalan — lihat §5.3).
- Jangan pernah menulis "dianalisis Claude Opus" di pesan bot. Tulis
  seperlunya saja, atau tidak usah menyebut nama model.

### 5.3 Fallback berlapis (bot tidak pernah diam karena AI mati)

1. `AI_BASE_URL` kosong → AI tidak dipanggil, langsung template.
2. AI timeout (>20 detik) / HTTP error / jawaban kosong → template.
3. Webhook gagal → pesan tetap di outbox, error hanya dicetak ke log.
4. Supabase tidak terjangkau → putaran gagal dengan pesan error jelas
   (bukan data karangan); cron berikutnya mencoba lagi.
5. Bila AI menjawab tapi tidak mengandung angka kunci → tetap dipakai
   apa adanya (angka sudah benar di template yang menyertainya); template
   aturan selalu tersimpan berdampingan di file outbox yang sama.

### 5.4 Konfigurasi AI

- `AI_BASE_URL` — endpoint OpenAI-compatible:
  - FreeLLMAPI lokal: `http://127.0.0.1:3001/v1` (butuh server jalan)
  - Gemini: `https://generativelanguage.googleapis.com/v1beta/openai/`
- `AI_API_KEY` — key router lokal (`local`) atau API key Gemini.
- `AI_MODEL` — **label** model di router (`opus`) atau nama model Gemini
  (`gemini-2.5-flash`). Bila ragu, pakai model kecil/cepat: ringkasan
  tidak butuh penalaran berat.
- Timeout 20 detik, `temperature 0.2`, `max_tokens 600`.

## 6. Penulisan ke database & anti-duplikat

- Bot menulis **hanya** ke tabel `reminders`, dan hanya jenis
  `OVERWEIGHT` / `OVERSPEED` — karena `CHECK` constraint tabel itu
  hanya mengizinkan dua jenis tersebut.
- Alert jenis lain (`TARGET_TERTINGGAL`, `OPEN_LAMA`, `BERHENTI_JALAN`,
  `GEOFENCE`, ringkasan) **tidak** ditulis ke `reminders`; mereka
  terkirim via outbox + webhook. Bila pengawas mau semuanya masuk tabel,
  jalankan **opsional** `bot/migrations/001_reminder_types.sql` di
  Supabase (melonggarkan constraint), lalu set `BOT_EXTRA_TYPES_IN_DB=1`
  — bot akan mencoba menulisnya juga; bila gagal, tetap outbox.
- Anti-duplikat berlapis:
  1. `bot/state.json` — kunci `sent_keys` (`overweight:<trip_id>`,
     `overspeed:<event_id>`, `target_lag:<tanggal>:<jam>`,
     `open_long:<trip_id>`, `stop:<dt>:<tanggal>:<jam>`), daftar
     `processed_overspeed_ids`, tanggal ringkasan yang sudah dikirim.
  2. Cek tabel `reminders` sebelum menulis OVERWEIGHT (satu per ritase).
  3. OVERSPEED didedupe lewat `reminders.overspeed_event_id` — kunci yang
     sama dipakai `/api/gps-poll` sejak migrasi 003: bot melewati event
     yang sudah punya reminder di tabel itu, mengecek sekali lagi tepat
     sebelum insert (bila gps-poll menulis di tengah putaran), dan selalu
     menyimpan `overspeed_event_id` saat insert reminder OVERSPEED.
  4. Unique constraint database (`trips.surat_jalan`, `weighbridge.trip_id`).
- Retry Supabase: hanya GET yang di-retry 5x (backoff, idempoten). POST
  insert TIDAK di-retry (1x percobaan): putus koneksi setelah request
  terkirim bisa berarti baris sudah tersimpan — retry akan membuat
  reminder kembar. POST yang gagal melempar error jelas dan reminder
  tidak ditulis (tetap outbox).
- `state.json` ditulis atomik (file sementara + `os.replace()`), dan tiap
  putaran yang menulis state memegang file lock `state.lock` (flock):
  putaran kedua yang datang bersamaan dilewati dengan pesan
  "Bot lain sedang berjalan", bukan menimpa state. Lock dilepas OS bila
  proses mati — tidak bisa nyangkut permanen. Dry-run tidak memakai lock
  (tidak menulis state).
- `--dry-run`: tidak menulis DB, tidak kirim webhook, tidak simpan state.
  Outbox tetap ditulis dan ditandai DRY-RUN.
- `--fixture`: database diganti file JSON lokal — tidak menyentuh Supabase
  sama sekali (untuk tes).

## 7. File-file bot

```
bot/
├── BOT_SPEC.md            # dokumen ini
├── README_BOT.md          # langkah "tinggal running"
├── system-prompt.md       # prompt sistem AI (Bahasa Indonesia)
├── templates.md           # template semua pesan (harus sama dengan bot.py)
├── bot.py                 # bot (Python stdlib saja, tanpa pip install)
├── config.example.env     # contoh konfigurasi — salin ke .env lalu isi
├── fixtures/
│   └── seed-sample.json   # data contoh (cermin seed.sql + target SPO Des 2026)
├── cron/
│   ├── run-bot.bat        # Windows: jalankan bot sekali
│   ├── windows-task-scheduler.md
│   ├── crontab.txt        # Linux/VPS: cron tiap menit
│   ├── bot.service        # systemd service (oneshot, dipicu timer)
│   └── bot.timer          # systemd timer (tiap menit)
├── migrations/
│   └── 001_reminder_types.sql   # OPSIONAL: longgarkan CHECK reminders
├── outbox/                # file pesan keluar (.md + .json per kejadian)
└── state.json             # dibuat otomatis saat jalan (jangan commit isinya)
```

## 8. Batasan yang jujur

1. **Butuh mesin yang selalu nyala.** Bot jalan tiap menit — bila
   dijalankan di laptop yang dimatikan malam hari, tidak ada alert malam
   hari. Pilihan: (a) laptop/PC site yang selalu nyala, (b) VPS murah,
   (c) Vercel Cron untuk `/api/gps-poll` (sudah ada — tapi itu hanya
   polling GPS + overspeed, bukan seluruh aturan bot ini).
2. **FreeLLMAPI butuh server lokal jalan.** Bila memilih otak Gemini API,
   tidak perlu router lokal — cukup API key Gemini.
3. **GPS 10 detik, bot 1 menit.** Bot melihat posisi paling lambat 1 menit
   setelah kejadian (plus jeda GSM di Pit). Bukan kontrol real-time
   detik-per-detik.
4. **Tanpa nomor HP di bot**, pengiriman ke driver/PM bergantung webhook
   yang dipasang pengawas. Sampai webhook dipasang, outbox adalah
   saluran resminya.
5. **PDF Surat Peringatan diterbitkan aplikasi web** (`/hse`, lihat
   `lib/violation-pdf.ts`), bukan bot. Bot hanya membuat reminder yang
   menjadi dasar surat itu.
6. **Data contoh di fixture/seed** ditandai `is_seed` / `BELUM DIKONFIRMASI`
   — hapus sebelum produksi (`delete from trips where is_seed = true`).
