# README_BOT — Bot Pemantau: Tinggal Running

Bot kecil yang memantau produksi hauling Pit → Jetty tiap menit: cek
overspeed, overweight, target per jam, ritase OPEN terlalu lama, dan DT
berhenti di jalan. Alert dari aturan (angka vs batas) — AI hanya merangkai
kalimat ringkasan, dan bila AI mati bot tetap jalan pakai template.

Detail arsitektur: baca `BOT_SPEC.md`. Template pesan: `templates.md`.

## 1. Yang dibutuhkan

| Kebutuhan | Keterangan |
|---|---|
| Python 3.9+ (disarankan 3.11/3.12) | Cek: `python --version`. Windows: centang "Add Python to PATH" saat install. |
| Mesin yang selalu nyala | Laptop/PC site atau VPS. Bot jalan tiap menit — mesin mati = bot mati. |
| Akses Supabase | Project yang SUDAH ADA (sama seperti aplikasi web). |
| (Opsional) Otak AI | FreeLLMAPI lokal yang sedang jalan, ATAU API key Gemini. Bila tidak ada, bot tetap jalan (template). |
| (Opsional) Webhook | URL n8n / Zapier / bot Telegram / WhatsApp gateway untuk meneruskan pesan. Bila tidak ada, pesan tersimpan di `bot/outbox/`. |

**Tidak perlu `pip install` apa pun** — bot hanya memakai Python standar library.

## 2. Install (sekali)

```bash
cd monitoring-hauling-deploy/bot
cp config.example.env .env
# lalu isi .env dengan editor teks (lihat isinya — ada petunjuk per baris)
```

Isi minimal `.env`:

```ini
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOi...
```

Isi bila mau AI (pilih SATU):

```ini
# A. FreeLLMAPI lokal (router gratis semalam — servernya harus jalan dulu):
AI_BASE_URL=http://127.0.0.1:3001/v1
AI_API_KEY=local
AI_MODEL=opus
# B. Gemini (tanpa router lokal):
# AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
# AI_API_KEY=<API key Gemini dari Google AI Studio>
# AI_MODEL=gemini-2.5-flash
```

Isi bila mau pesan diteruskan otomatis:

```ini
BOT_WEBHOOK_URL=https://alamat-webhook-kamu/...
```

## 3. Tes dulu (wajib sebelum dijadikan service)

```bash
# Tes aturan melawan data contoh — tanpa menyentuh Supabase sama sekali:
python bot.py --dry-run --fixture fixtures/seed-sample.json --now 2026-08-26T14:30:00+07:00

# Harusnya muncul 5 alert: OVERWEIGHT (DT023 30,49 ton > 30 ton),
# OVERSPEED (DT026 47 km/jam), TARGET_TERTINGGAL, OPEN_LAMA (260900010),
# BERHENTI_JALAN (DT026). File pesan tersimpan di bot/outbox/.

# Tes ringkasan harian (template, tanpa AI):
python bot.py --dry-run --fixture fixtures/seed-sample.json --now 2026-08-26T19:00:00+07:00 --force-summary daily

# Tes melawan Supabase asli (baca saja dulu, tanpa tulis):
python bot.py --dry-run
```

## 4. Jadikan service (pilih satu — bot jalan tiap menit)

### Windows — Task Scheduler (disarankan di laptop/PC site)

Lihat `cron/windows-task-scheduler.md`, atau sekali perintah (PowerShell
sebagai Administrator — sesuaikan path):

```powershell
schtasks /create /tn "Bot Pemantau Hauling" /tr "C:\monitoring-hauling-deploy\bot\cron\run-bot.bat" /sc minute /mo 1 /f
```

### Linux / VPS — cron (paling sederhana)

```bash
crontab -e
# tambahkan baris dari cron/crontab.txt, contoh:
# * * * * * cd /home/user/monitoring-hauling-deploy/bot && /usr/bin/python3 bot.py >> bot.log 2>&1
```

### Linux / VPS — systemd (sekali jalan per menit via timer)

```bash
sudo cp cron/bot.service /etc/systemd/system/bot-pemantau.service
sudo cp cron/bot.timer /etc/systemd/system/bot-pemantau.timer
# sesuaikan WorkingDirectory + EnvironmentFile di bot.service, lalu:
sudo systemctl daemon-reload
sudo systemctl enable --now bot-pemantau.timer
sudo systemctl status bot-pemantau.timer
```

### Alternatif tanpa mesin sendiri

Vercel Cron di repo ini sudah memanggil `/api/gps-poll` tiap menit — tapi
itu hanya polling GPS + deteksi overspeed, BUKAN seluruh aturan bot
(target, OPEN lama, berhenti). Bila mau semua aturan tanpa mesin sendiri,
opsi berikutnya adalah menjalankan bot sebagai GitHub Actions terjadwal
(dokumen menyusul bila user memilih jalur ini).

## 5. Operasional harian

- **Lihat pesan keluar:** buka folder `bot/outbox/` — satu file `.md` +
  `.json` per kejadian, nama file berisi tanggal-jam dan jenis alert.
- **Cek bot jalan atau tidak:** lihat `bot/state.json` — field
  `sent_keys` bertambah tiap ada alert; tanggal ringkasan tercatat di
  `daily_summary_dates`. Bila `state.json` tidak berubah berhari-hari,
  service-nya mati — jalankan ulang langkah 4.
- **Alert ganda?** Bot tidak mengirim alert yang sama dua kali (dedupe
  `state.json` + cek tabel `reminders`, OVERSPEED lewat
  `overspeed_event_id`). Bila alert terlewat karena bot mati, jalankan
  manual sekali: `python bot.py` — bot memproses event yang belum ada
  reminder-nya.
- **Ubah ambang:** edit `.env` (`BOT_SPEED_LIMIT_*`, `BOT_OPEN_MAX_HOURS`,
  `BOT_TARGET_LAG_MIN_TON`, dst.) lalu restart service. Jangan ubah angka
  di `bot.py` langsung kecuali ambang itu mau dikunci permanen.
- **Hapus data contoh:** di Supabase, `delete from trips where is_seed = true;`
  (lihat README_DEPLOY.md bagian 5).

## 6. Troubleshooting

| Gejala | Periksa |
|---|---|
| `SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY belum diisi` | `.env` belum dibuat / belum diisi; atau jalankan dari folder `bot/` |
| `Supabase ... tidak bisa terhubung` | Internet mesin bot; URL Supabase salah; key salah |
| Bot jalan tapi tidak ada alert | Cek `bot/outbox/` dan log: mungkin memang tidak ada pelanggaran hari itu; cek `state.json` |
| Log "Bot lain sedang berjalan" | Dua eksekusi cron tumpang tindih — putaran dilewati, bukan error; tidak perlu diapa-apakan. Bila muncul terus-menerus, cek proses bot yang menggantung. |
| AI selalu fallback template | `AI_BASE_URL` tidak terjangkau (FreeLLMAPI belum jalan?) atau key salah — aturan tetap jalan, ini bukan error fatal |
| Pesan tidak sampai ke HP | `BOT_WEBHOOK_URL` belum diisi / webhook-nya error — pesan tetap ada di `bot/outbox/` |
| `ModuleNotFoundError` | Bot tidak butuh modul luar — pastikan menjalankan `bot.py` dari repo ini, bukan salinan lama |
| Waktu di pesan salah zona | Mesin bot harus memakai zona Asia/Jakarta, atau bot memakai `ZoneInfo` sendiri — cek jam sistem |
