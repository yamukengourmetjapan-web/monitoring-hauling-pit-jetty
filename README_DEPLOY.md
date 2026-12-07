# Monitoring Hauling Pit → Jetty — Panduan Deploy (Netlify + Supabase)

Aplikasi web realtime untuk PT Lautan Hutan Lestari, Hauling to Jetty, Pit Durian, Site Tangucin.
Checker Pit input ritase → Checker Jembatan Timbang input BRUTO/TARA (NETTO otomatis, ritase CLOSE) →
dashboard produksi realtime, reminder overweight/overspeed, Peta Live GPS, segmen jalan.

**Bahasa UI: Bahasa Indonesia. Waktu tampil: WIB.**

## Koreksi penting (2026-12-06)

- **Satuan timbangan = TON (bukan kg).** BRUTO, TARA, NETTO di seluruh aplikasi — form, validasi, chart, dashboard, database — memakai ton. Data contoh dari file Daily yang aslinya dalam kg sudah dikonversi ke ton (dibagi 1.000) di `seed.sql` dan `lib/seed.ts`. Kapasitas DT dan target harian juga dalam ton. Jangan tampilkan kg untuk data timbangan.
- **Driver vs admin timbangan — jangan tertukar.** **Wawan, Tuwah, dkk adalah ADMIN JEMBATAN TIMBANG** (role `checker_timbangan`), **bukan driver**. Nama-nama dari kolom Sopir/Operator file Daily jangan dipakai sebagai driver. Daftar driver yang benar **menunggu dari user** — sampai ada, master driver kosong dan semua ritase contoh ditandai `BELUM DIKONFIRMASI`. Driver nyata hanya diisi sesuai Surat Jalan/docket saat input (form memakai ketik bebas).
- **Desimal pakai koma.** Semua input angka timbangan (BRUTO, TARA, NETTO) menerima koma (,) sebagai pemisah desimal ala Indonesia (contoh: `46,02`) dan tetap menerima titik. Keterangan "Pakai koma (,) untuk desimal, contoh: 30,49 ton" tampil di field timbangan. Tampilan angka di dashboard, chart, dan ekspor memakai format Indonesia (koma desimal, titik ribuan). Parsing mengubah koma jadi titik secara internal sebelum hitung NETTO = BRUTO − TARA.
- **Jembatan timbang tanpa Jam Kembali ke Pit.** Form/tabel/skema timbangan **tidak ada** field "Jam Kembali ke Pit" — jam kembali ke Pit bukan urusan timbangan. Form timbangan hanya: Nomor Surat Jalan (ritase OPEN), BRUTO (ton), TARA (ton), NETTO otomatis, tempat timbang, nama driver sesuai docket, nama admin timbangan, dan jam timbang itu sendiri.
- **Surat Jalan di timbangan hanya dipilih, tidak diketik.** Nomor Surat Jalan di form Jembatan Timbang HANYA dari dropdown ritase OPEN (dibuat Checker Pit, belum ditimbang) — menampilkan Nomor Surat Jalan + DT + vendor + seam/quality. Ritase CLOSE tidak muncul lagi. Satu ritase hanya bisa ditimbang satu kali (unique index `weighbridge(trip_id)`).

---

## 1. Yang kamu butuhkan

| Kebutuhan | Keterangan |
|---|---|
| Akun Netlify (gratis) | Untuk hosting aplikasi. Daftar di netlify.com. |
| Project Supabase | **Kamu SUDAH punya — pakai project itu saja, jangan buat baru.** Nanti kamu kirim link project-nya, atau buka sendiri dashboard-nya. |
| Repo ini | Upload ke GitHub (atau deploy langsung dari folder ini via Netlify CLI). |
| (Opsional) API key gpsserver.id | Untuk GPS live. Bukan password — minta/buat API key di akun gpsserver.id. Kalau belum ada, aplikasi tetap jalan, GPS menampilkan "belum terhubung". |

**Tidak ada kredensial apa pun yang di-hardcode di repo ini.** Semua koneksi lewat environment variable.

---

## 2. Kalau sudah punya project Supabase (kasus kamu)

> Kamu sudah punya akun/project Supabase — **jangan buat project baru**.

1. Buka [supabase.com/dashboard](https://supabase.com/dashboard) → pilih project kamu.
2. Menu **SQL Editor** → **New query**.
3. Buka file `supabase/schema.sql` di repo ini → salin **seluruh isinya** → paste ke SQL Editor → **Run**.
   - Ini membuat semua tabel (profiles, master_*, trips, weighbridge, overspeed_events, reminders, violation_letters, daily_targets, gps_positions, road_segments, poll_log, settings), trigger (NETTO otomatis men-CLOSE ritase + reminder OVERWEIGHT, normalisasi Nomor Surat Jalan), dan RLS (aturan per peran).
   - Kalau tabel `settings`/`master_dt` sudah ada dari percobaan sebelumnya, schema berisi `add column if not exists` untuk kolom baru (imei, jam kerja) — aman dijalankan ulang.
   - **Urutan eksekusi SQL (deploy baru) — JANGAN dibalik:**
     1. `supabase/schema.sql` — skema dasar. Sudah memuat 5 kolom skor ROADIQ di `road_segments` (priority_score, median_anomaly_score, observation_count, confidence, geometry) + `segment_key` + index non-partial, jadi deploy baru dari file ini saja sudah lengkap.
     2. `supabase/migrations/002_roadiq_segments.sql` — kolom ROADIQ + index segment_key (partial). Idempotent (`if not exists`): untuk DB lama yang dibuat dari schema.sql lama, migrasi ini yang menambahkan kolomnya; untuk DB baru (schema.sql sudah berisi kolomnya) migrasi ini tidak mengubah apa-apa.
     3. `supabase/migrations/003_fix_grants_rls.sql` — GRANT + RLS + index segment_key non-partial + kolom `reminders.overspeed_event_id`. Idempotent; WAJIB dijalankan setelah 002.
     4. `supabase/migrations/004_security_hardening.sql` — hardening keamanan (WAJIB dijalankan setelah 003, manual di SQL Editor — file ini BELUM diterapkan, jangan klaim sudah):
        - policy `profiles insert self` dipaksa `role = 'pm'` (menutup self-escalation ke `admin_pengawas`);
        - trigger `trg_restrict_reminder_update`: non-admin hanya boleh mengubah `status` (+ `updated_at`) reminder — isi reminder (message, dt_code, driver, vendor, type, overspeed_event_id) hanya admin;
        - `my_role()` jadi `SECURITY DEFINER SET search_path = public` (memutus rekursi RLS 42P17);
        - unique index `(imei, recorded_at)` di `gps_positions` (migrasi membersihkan duplikat lama dulu sebelum membuat index).
        - Perubahan cara tulis policy (blok `DO $$ ... EXCEPTION ...` dipecah jadi `DROP POLICY IF EXISTS` + `CREATE POLICY` per policy) hanya ada di `schema.sql` — tidak ada DDL-nya di 004 karena itu bukan perubahan state DB.
        - Verifikasi setelah Run ada di akhir file 004 (4 query, semuanya harus `ok = true`).
     - Sampai 002/003/004 diterapkan, endpoint tetap jalan dengan degrade gracefully (segmen tidak tersimpan, agregat tetap dihitung; lihat `segments_note` di respons API) — jangan klaim migrasi sudah diterapkan bila belum dijalankan manual di SQL Editor.
4. Masih di SQL Editor → **New query** → salin seluruh `supabase/seed.sql` → **Run**.
   - Ini mengisi master data: vendor PT.BPH/PT.BBP/PT.MAS/PT.LHL, excavator CEK-67 (PC 300) & CEK-62 (PC 200), 27 seam + 4 quality + **40 kombinasi seam+quality yang valid** (dari AKTUAL SAMPLING), driver, DT, dan **5 ritase CONTOH + 1 ritase OPEN** dari Daily 26 Agt 2026 (ditandai `is_seed = true`).
   - **Nomor Surat Jalan dijamin unik**: unique constraint + unique index + trigger normalisasi (trim + UPPERCASE). Duplikat ditolak di form, di server, dan di database — checker tidak bisa lolos dengan spasi/huruf kecil.
5. Ambil kredensial untuk Netlify (jangan dikirim lewat chat biasa — isi langsung di dashboard Netlify):
   - **Project Settings → API** → `Project URL` (= `NEXT_PUBLIC_SUPABASE_URL`) dan `anon public` key (= `NEXT_PUBLIC_SUPABASE_ANON_KEY`).
   - Di halaman yang sama → `service_role` key (= `SUPABASE_SERVICE_ROLE_KEY`, **rahasia, hanya server** — jangan pakai `NEXT_PUBLIC_`).
   - `ROADIQ_INGEST_KEY` — string acak panjang yang sama dengan yang dimasukkan di layar Pengaturan Sinkronisasi tiap HP DT (tanpa ini `/api/roadiq-ingest` menjawab 503).
6. Lanjut ke bagian 3 (deploy Netlify).

## 3. Deploy ke Netlify (LIVE: https://monitoring-hauling-pit-jetty.netlify.app)

### Opsi A — via GitHub (disarankan)
1. Buat repo GitHub baru, upload seluruh isi folder ini (`git init`, `git add .`, `git commit`, `git push`).
   - Pastikan `.env.local` **tidak** ikut ter-commit (sudah ada di `.gitignore`).
2. Netlify → **Add new site → Import an existing project** → pilih repo GitHub tersebut.
3. Di **Site settings → Environment variables**, isi:
   - `NEXT_PUBLIC_SUPABASE_URL` — dari langkah 2.5
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` — dari langkah 2.5
   - `SUPABASE_SERVICE_ROLE_KEY` — dari langkah 2.5
   - `ROADIQ_INGEST_KEY` — dari langkah 2.5 (wajib untuk upload ROADIQ)
   - `GPS_API_KEY` — (opsional) API key gpsserver.id
   - `GPS_API_BASE_URL` — (opsional) default `https://gpsserver.id/api/api.php`
   - `CRON_SECRET` — string acak panjang (untuk melindungi `/api/gps-poll`)
4. **Deploy**. Netlify memberi URL, misal `https://monitoring-hauling-pit-jetty.netlify.app`.
   - Catatan: `vercel.json` SUDAH DIHAPUS dari repo (Vercel ditinggalkan 7 Des 2026) — polling GPS dijadwalkan dari luar atau dipicu manual dari halaman Pengaturan → "Poll GPS sekarang". GPS saat ini digantikan ROADIQ (upload tiap 30 menit dari HP DT).

### Opsi B — via Netlify CLI
```bash
npm install -g netlify-cli
cd monitoring-hauling-deploy
cp .env.example .env.local   # lalu isi nilainya
netlify login
netlify deploy --prod --build
# lalu isi env di dashboard: app.netlify.com → site → Site settings → Environment variables
# (Bila `netlify login` gagal karena folder config tidak bisa ditulis, jalankan dengan
#  XDG_CONFIG_HOME=/tmp/nc di depan perintah netlify.)
```

> **Riwayat deploy:** Vercel sempat dicoba 7 Des 2026 tapi ditinggalkan — akun baru minta verifikasi nomor HP (user di hutan, tanpa sinyal GSM). Cloudflare Pages juga dicoba tapi build GAGAL (adapter next-on-pages tidak cocok dengan Next.js 14.2.5 — `async_hooks` tidak ter-resolve); file `wrangler.toml` dan dependensi Cloudflare sudah DIHAPUS dari repo. Deploy yang live adalah Netlify.

### Jalankan lokal (sebelum deploy)
```bash
npm install
cp .env.example .env.local   # isi URL + key Supabase kamu
npm run dev                  # buka http://localhost:3000
npm run build                # cek build lolos
```

---

## 4. Akun pertama: Admin Pengawas

1. Di Supabase → **Authentication → Users → Add user** → isi email + password Admin Pengawas → **Create**.
2. Di **SQL Editor**, jalankan (ganti email + UUID user dari langkah 1):
   ```sql
   insert into public.profiles (id, email, full_name, role)
   values ('<UUID-USER-DI-ATAS>', 'pengawas@lhl.co.id', 'Admin Pengawas', 'admin_pengawas');
   ```
3. Login di aplikasi dengan email/password itu.
4. Admin Pengawas lalu membuat akun lain dari Supabase Auth dengan cara yang sama, lalu mengisi `profiles`:
   - `checker_pit` — Checker Pit (input ritase)
   - `checker_timbangan` — Checker Jembatan Timbang (input timbangan + driver sesuai docket)
   - `pm` — PM, **view-only** (lihat dashboard & peta, tidak bisa input/ubah)
   - Peran di UI ditegakkan lewat RLS di database, bukan hanya di tampilan.

### Aturan otorisasi pemicu tulis (`isCronOrAdmin` / `checkCronOrAdmin`, lib/supabase.ts)

Endpoint pemicu tulis — GET /api/gps-poll dan POST /api/road-segments — hanya boleh dipicu oleh (a) cron resmi dengan `Authorization: Bearer <CRON_SECRET>`, atau (b) user login dengan peran `admin_pengawas`. Aturan bila peran user TIDAK terbaca (tidak ada baris `profiles` untuk user itu) adalah **fail-closed dengan satu pengecualian bootstrap**:
- Bila tabel `profiles` **masih kosong sama sekali** (instalasi baru, belum ada admin sama sekali), user login diizinkan — supaya admin pertama tidak terblokir sebelum sempat membuat baris `profiles`-nya (langkah 2 di atas). Begitu baris pertama dibuat, pengecualian ini mati.
- Bila `profiles` sudah berisi minimal 1 baris, user tanpa peran yang terbaca **ditolak** — akun login tanpa baris `profiles` tidak bisa lagi memicu tulis (dulu fail-open).
- Bila pembacaan tabel `profiles` gagal (error DB), ditolak juga.

Status HTTP dibedakan: **401** hanya untuk yang belum login / tanpa sesi; user yang **sudah login** tapi perannya bukan `admin_pengawas` (mis. `pm`/`checker`) mendapat **403** dengan pesan "peran Anda tidak diizinkan memicu ...". Route baca (GET gps-positions / road-segments / PDF) tetap 401 bila belum login — itu memang belum login, bukan soal peran.

## 5. Setelah login pertama (checklist pengawas)

1. **Master Data** — periksa DT, kapasitas, dan isi **IMEI tracker gpsserver.id** tiap DT (tanpa IMEI yang benar, DT tidak muncul di Peta Live). Tambah DT/driver baru bila perlu.
2. **Pengaturan** — ubah bila perlu: **target harian (default 100 ton)**, jam kerja (default 06:00–18:00 WIB), batas kecepatan (Pit 25 / bermuatan 40 / kosong 50 km/jam), dan **koordinat Pit & Jetty hasil survei** (titik acuan Tangucin lat -1,1378 lon 114,5815 BUKAN koordinat Pit/Jetty).
3. **GPS** — isi `GPS_API_KEY` di Netlify (langkah 3), redeploy, lalu tes di Pengaturan → "Poll GPS sekarang". Status `not_configured` = key belum diisi; aplikasi tidak mengarang posisi.
4. **Hapus data contoh** bila sudah masuk produksi:
   ```sql
   delete from public.weighbridge where trip_id in (select id from public.trips where is_seed = true);
   delete from public.trips where is_seed = true;
   delete from public.reminders where trip_id is null; -- hanya bila reminder contoh ikut terhapus seleksinya; cek dulu
   ```
   (Reminder/overspeed contoh di seed tidak terikat ritase contoh kecuali yang OVERWEIGHT 260900001 — hapus manual bila perlu.)

## 6. Target EOM & impor file Standar Parameter Operation (FORMAT ASLI)

**Periode EOM = tanggal 26 sampai 25 bulan berikutnya** (bukan bulan kalender).
Contoh: EOM Desember 2026 = 26 Nov 2026 s.d. 25 Des 2026. Dashboard & MTD memakai periode ini.

1. Tiap akhir bulan, admin menerima file Excel **"Standar Parameter Operation"** (contoh asli: `SPO_DESEMBER_2026_to_CSMU.xlsx`, PT.LHL, 1MRP).
2. Buka aplikasi → menu **Impor Target** → unggah file `.xlsx`.
3. Sistem membaca file, menampilkan **preview** (tanggal + target ton/hari + periode EOM + total), lalu admin tekan **Terapkan** — baru tersimpan ke tabel `daily_targets` (satu baris per tanggal; tanggal yang sama diganti).
4. Dashboard & chart progres per jam langsung memakai target dari file itu.
5. **Kalau file belum diunggah**, dashboard menampilkan **"Target EOM belum diimpor"** dan memakai target default pengawas (100 ton/hari, hanya contoh) — target tidak dikarang dari file yang belum ada.

**Format file asli** (didokumentasikan lengkap di `docs/SPO_FORMAT.md`):

- Sheet **`Plan Hauling Desember 2026`**: baris 3 = tanggal serial Excel (46352..46381 = 26 Nov–25 Des 2026), baris 5–16 = PLAN per seam (B15/B16/B17/B18/B19SUB/B21SUB/B25/B26/B27/B29/B34/B36), baris 19 = total **`LS Product`** — inilah target harian yang dibaca (dijumlahkan bila ada LS + HS Product; bila tidak ada baris total, dijumlahkan baris PLAN per seam; bagian AKTUAL di bawahnya diabaikan).
- **Total periode Desember 2026 = 30.000 ton; target harian BERVARIASI** — 0 / 989,02 / 1.027,52 / 1.229,33 / 1.277,19 ton (rata-rata ≈ 1.000 ton/hari). **Jangan pakai 100 ton/hari flat.**
- **Hari 0 ton** (27 Nov, 04 Des, 11 Des, 18 Des, 25 Des) = tidak ada target produksi hari itu — disimpan sebagai target 0 (check constraint `daily_targets` sudah `>= 0`). Jumlah nilai yang dibulatkan 2 desimal per hari = 29.999,98 ton (selisih 0,02 ton dari 30.000,00 adalah efek pembulatan, bukan kesalahan baca).
- Template yang meniru format asli: `contoh-standar-parameter-operation.xlsx` (sheet "Plan Hauling …" + sheet "Target Harian (sederhana)" sebagai format fallback 2 kolom TANGGAL + TARGET).

Uji parser terhadap file asli: `npm run test:spo` (atau `node scripts/test-spo-parser.mjs [path-file.xlsx]`).

## 6b. PDF Surat Peringatan / Reminder Pelanggaran (HSE)

Setiap reminder OVERWEIGHT/OVERSPEED bisa diunduh sebagai **PDF "Surat Peringatan / Reminder Pelanggaran"** dari halaman HSE (tombol **Unduh PDF Surat Peringatan** di tiap reminder) — endpoint `GET /api/reminders/[id]/pdf`.

- **Surat ditujukan kepada DRIVER** (tembusan: pengawas hauling vendor) — **BUKAN kepada HSE**.
- Isi PDF: kop PT Lautan Hutan Lestari / Hauling Pit-Jetty, nomor surat + tanggal, nama driver (sesuai docket), Nomor DT, vendor hauling, Nomor Surat Jalan, seam/quality, detail pelanggaran (jenis Overspeed/Overweight, batas vs aktual, selisih), detail lokasi (zona Pit/Jetty/segmen jalan, koordinat GPS bila ada, posisi di koridor Pit-Jetty), waktu kejadian (tanggal + jam WIB), riwayat pelanggaran driver itu, tindakan yang diminta, dan kolom tanda tangan driver + pengawas. Bahasa Indonesia, angka format Indonesia (koma desimal, ton).
- PDF yang diterbitkan dicatat di tabel `violation_letters` (satu surat per reminder; `schema.sql` sudah berisi tabel + RLS-nya).
- Library: `pdfkit` (JavaScript murni, aman di serverless Netlify; font Helvetica built-in).
- Uji: `npm run test:pdf` — menghasilkan 2 PDF contoh di `/tmp` dan memeriksa isinya dengan `pdftotext`.

## 7. Cara kerja harian

1. **Checker Pit** (`/ritase`): isi Nomor Surat Jalan (unik — dicek duplikat saat keluar field; pesan bila sudah dipakai ritase lain), tanggal, shift, DT (vendor otomatis), driver, seam → quality (hanya kombinasi valid), excavator CEK-67/CEK-62, jam masuk/keluar tambang. Simpan → ritase **OPEN**.
2. **Checker Timbangan** (`/timbangan`): pilih ritase OPEN → isi No Surat Timbangan, BRUTO (ton, boleh pakai koma — contoh `46,02`), TARA (ton), tempat timbang, driver sesuai docket, nama admin timbangan (misal TUWAH), dan jam timbang. NETTO = BRUTO − TARA otomatis → ritase **CLOSE**. Bila NETTO > kapasitas DT → reminder OVERWEIGHT otomatis ke driver & pengawas vendor. Tidak ada field Jam Kembali ke Pit di sini.
3. **Dashboard** (`/`): refresh otomatis 30 detik. **Chart utama = progres per jam dari timbangan**: target kumulatif per jam vs aktual kumulatif NETTO, plus angka "jam ini seharusnya X ton, baru Y ton, selisih Z ton" dan status ON-TRACK / TERTINGGAL. Di bawahnya grafik per vendor, per shift (split LS/HS), per produk/seam, dan cycle time per tahap (tahap >12 jam dikeluarkan sebagai parkir lintas hari — cacat Excel lama).
4. **Peta Live** (`/peta`): posisi terakhir tiap DT (Leaflet + OpenStreetMap, tanpa API key peta), jejak rute per DT per hari (OBJECT_GET_ROUTE), status bermuatan/kosong dari tahap ritase, kecepatan saat ini. Kalau GPS belum terhubung, halaman jujur menampilkan "GPS belum terhubung" dan tidak mengarang posisi.
5. **HSE** (`/hse`): daftar reminder (tandai DIBACA / DITINDAKLANJUTI; tiap reminder ada tombol **Unduh PDF Surat Peringatan** — PDF ditujukan kepada driver, tembusan pengawas vendor), event overspeed, segmen jalan per 100 m (kecepatan rata-rata, jumlah berhenti, hotspot lambat).
6. **Impor Target** (`/target`): unggah file Excel SPO tiap akhir bulan (parser membaca format asli: sheet "Plan Hauling …", baris tanggal serial, baris total "LS Product"); preview → Terapkan. Lihat bagian 6 di atas.

## 7b. Pengujian (sebelum deploy)

```bash
npm run test        # uji parser SPO terhadap file asli + uji generator PDF
npm run test:spo    # hanya parser SPO (butuh file asli di ~/workspace/user/files/; fallback ke template contoh)
npm run test:pdf    # hanya PDF: 2 PDF contoh di /tmp, isi diperiksa dengan pdftotext
npm run build       # cek build Next.js lolos
```

## 7. Struktur repo

```
monitoring-hauling-deploy/
├── app/
│   ├── page.tsx              # Dashboard (chart progres/jam + grafik ala Excel)
│   ├── peta/page.tsx         # Peta Live gpsserver.id
│   ├── ritase/page.tsx       # Form Checker Pit (cek duplikat Surat Jalan)
│   ├── timbangan/page.tsx    # Form Jembatan Timbang (NETTO otomatis)
│   ├── master/page.tsx       # Master data (Admin Pengawas)
│   ├── hse/page.tsx          # Reminder, overspeed, segmen jalan, Unduh PDF Surat Peringatan
│   ├── target/page.tsx       # Impor Target SPO (parser format asli lib/spo.ts)
│   ├── pengaturan/page.tsx   # Target, jam kerja, batas kecepatan, geofence, GPS
│   ├── login/page.tsx
│   └── api/
│       ├── gps-poll/route.ts      # Poll OBJECT_GET_LOCATIONS,* + OBJECT_GET_ROUTE, deteksi overspeed
│       ├── gps-positions/route.ts # Posisi terakhir + jejak rute per DT
│       ├── road-segments/route.ts # Agregasi segmen 100 m dari gps_positions
│       └── reminders/[id]/pdf/route.ts # PDF Surat Peringatan driver (pdfkit)
├── components/  Nav.tsx, Charts.tsx, LiveMap.tsx (Leaflet/OSM)
├── docs/  SPO_FORMAT.md (struktur file SPO asli + target harian terverifikasi)
├── scripts/  test-spo-parser.mjs, test-violation-pdf.mjs (`npm run test`)
├── lib/  constants.ts (40 kombinasi seam+quality, excavator, batas kecepatan)
│        gps.ts (parse API gpsserver.id, haversine, zona)
│        progress.ts (progres per jam dari NETTO timbangan)
│        seed.ts (5 ritase contoh Daily 26 Agt 2026 — DITANDAI contoh)
│        spo.ts (parser file SPO asli: sheet Plan Hauling, baris total "…Product")
│        violation-pdf.ts (generator PDF Surat Peringatan driver — pdfkit)
│        store.ts (baca/tulis Supabase, fallback mode demo)
│        validation.ts (validasi form + normalisasi Surat Jalan)
│        auth.tsx, supabase.ts (env saja, tanpa hardcode), types.ts
├── supabase/  schema.sql (termasuk tabel violation_letters + daily_targets target >= 0), seed.sql
├── package.json, next.config.js, tsconfig.json
├── .env.example, .gitignore
└── README_DEPLOY.md (file ini)
```

## 8. Batasan yang jujur

- **Timbangan langsung (RS232/USB/LAN) tidak bisa dari cloud (Netlify).** Timbangan di site tetap diinput lewat form Checker Timbangan (BRUTO/TARA, NETTO otomatis) sampai ada gateway kecil di PC timbangan yang mengirim hasil timbang ke API aplikasi ini. Jalur itu sudah disiapkan (tabel `weighbridge` + trigger CLOSE).
- **GPS saja tidak mendeteksi lubang.** Segmen jalan mengukur kecepatan rata-rata & berhenti (proxy prioritas perbaikan). Skor getaran sebenarnya butuh accelerometer (misal HP ROADIQ di 1–2 truk contoh).
- **HTTP API gpsserver.id v1.20 berstatus legacy** di changelog GPS-Server 4.35 — bila vendor merilis API 2.0, cukup ubah `lib/gps.ts` + `app/api/gps-poll/route.ts` (satu tempat).
- **Mode demo:** bila env Supabase kosong, aplikasi jalan dengan data contoh + localStorage (banner kuning "Mode demo"). Data demo hilang bila browser dibersihkan — bukan pengganti database.
- **Free tier:** Netlify Free + Supabase Free cukup untuk pemakaian ini; perhatikan batas (baris database, bandwidth) bila ritase/GPS membesar.

## 9. Bot Pemantau (folder `bot/`)

Bot kecil (Python stdlib, tanpa `pip install`) yang jalan tiap menit di
mesin yang selalu nyala: cek overspeed, overweight, target per jam
tertinggal, ritase OPEN terlalu lama, dan DT berhenti di jalan — semua dari
aturan deterministik; AI (FreeLLMAPI lokal / Gemini) hanya merangkai kalimat
ringkasan, dan bila AI mati bot tetap jalan pakai template. Lihat
`bot/README_BOT.md` untuk langkah "tinggal running" dan `bot/BOT_SPEC.md`
untuk arsitektur lengkap.

## 10. Troubleshooting

| Gejala | Periksa |
|---|---|
| Dashboard kosong / banner demo | Env Supabase belum diisi di Netlify (atau belum redeploy setelah isi env). |
| Login gagal | User dibuat di Auth? Baris `profiles` dengan role sudah diisi? |
| "Surat Jalan sudah dipakai" | Benar — nomor itu sudah ada (cek ritase di Dashboard). Pakai nomor baru; jangan input dua kali. |
| GPS "not_configured" | `GPS_API_KEY` belum diisi di Netlify, atau belum redeploy. |
| GPS terhubung tapi peta kosong | Mapping IMEI → DT di Master Data belum diisi; atau tracker belum mengirim posisi (cek GSM di Pit). |
| Segmen jalan kosong | Koordinat Pit belum diisi di Pengaturan, atau belum ada data `gps_positions`. |
| Build gagal di Netlify | Jalankan `npm run build` lokal; pastikan Node ≥ 18. |
