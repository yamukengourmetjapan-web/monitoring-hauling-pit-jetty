# Template Pesan Bot Pemantau — Hauling Pit → Jetty

Semua template Bahasa Indonesia, format angka Indonesia (koma desimal,
titik ribuan), waktu WIB. Template ini HARUS sama dengan fungsi `tpl_*`
di `bot.py` — bila mengubah satu, ubah keduanya.

`{...}` = diisi bot dari data (aturan). Jangan mengetik angka manual.

## 1. Alert Overspeed (ke driver + pengawas hauling vendor)

```
REMINDER OVERSPEED — {dt_code} ({vendor}), driver {driver}: {speed} km/jam
di zona {zona} (batas {batas} km/jam) selama {durasi} detik, {lokasi},
{waktu WIB}. Mohon patuhi batas kecepatan.
```

Contoh (data contoh):

```
REMINDER OVERSPEED — DT026 (PT.BPH), driver BELUM DIKONFIRMASI: 47,0 km/jam
di zona Haul bermuatan (batas 40,0 km/jam) selama 14 detik, Segmen 12
(koridor Pit-Jetty), 26 Agu 2026 06:20 WIB. Mohon patuhi batas kecepatan.
```

## 2. Alert Overweight (ke driver + pengawas hauling vendor)

```
REMINDER OVERWEIGHT — {dt_code} ({vendor}), driver {driver}: NETTO
{netto} ton melebihi kapasitas {kapasitas} ton (Surat Jalan {sj},
{tanggal}). Mohon kurangi muatan ritase berikutnya.
```

Contoh (data contoh):

```
REMINDER OVERWEIGHT — DT023 (PT.BPH), driver BELUM DIKONFIRMASI: NETTO
30,49 ton melebihi kapasitas 30,00 ton (Surat Jalan 260900001,
26 Agu 2026). Mohon kurangi muatan ritase berikutnya.
```

## 3. Peringatan target tertinggal (ke pengawas + PM)

```
PERINGATAN TARGET TERTINGGAL — {tanggal} pukul {jam}: target kumulatif
{target_kum} ton, baru tercapai {aktual_kum} ton (selisih {selisih} ton).
Target hari ini {target} ton. Mohon percepat ritase / cek antrean di Pit.
```

## 4. Ritase OPEN terlalu lama (ke pengawas)

```
RITASE OPEN TERLALU LAMA — {dt_code} Surat Jalan {sj} sudah OPEN
{jam} jam sejak {sejak} dan belum ditimbang. Mohon cek posisi DT dan
selesaikan ritase.
```

## 5. DT berhenti di jalan >2 menit (ke pengawas)

```
DT BERHENTI DI JALAN — {dt_code} berhenti {menit} menit di {lokasi}
({lat}, {lng}), mesin menyala, {waktu WIB}. Mohon cek kondisi DT/driver.
```

## 6. Ringkasan per jam (ke pengawas + PM)

```
RINGKASAN PER JAM — {tanggal} pukul {jam}: produksi hari ini {aktual} ton
dari target {target} ton ({persen}%), {close} ritase CLOSE, {open} ritase
masih OPEN, {overspeed} overspeed, {overweight} overweight. Status: {status}.
```

## 7. Ringkasan harian 19:00 WIB (ke pengawas + PM)

```
RINGKASAN HARIAN — {tanggal}: total {aktual} ton dari target {target} ton
({persen}%), {close} ritase CLOSE, {open} ritase OPEN, {overspeed}
overspeed, {overweight} overweight. Per vendor: {per_vendor}.
Status: {status}.
```

## 8. Ringkasan akhir shift (ke pengawas + PM)

Sama dengan ringkasan per jam, judul "RINGKASAN SHIFT", dikirim saat jam
kerja berakhir (default 18:00 WIB).

## 9. Ringkasan EOM — tanggal 25, 19:00 WIB (ke pengawas + PM)

```
RINGKASAN EOM — periode {awal} – {akhir}: total {aktual} ton dari target
{target} ton ({persen}%), {close} ritase CLOSE, {open} ritase OPEN,
{overspeed} overspeed, {overweight} overweight. Per vendor: {per_vendor}.
Status: {status}.
```

Angka EOM adalah AGREGAT seluruh periode 26–25 (fungsi `build_eom_stats()`
di `bot.py`), bukan angka satu hari. Judulnya "RINGKASAN EOM", bukan
"RINGKASAN HARIAN".

## 10. Jawaban PM — "produksi hari ini berapa?"

```
Produksi hari ini ({tanggal}, per {waktu WIB}): {aktual} ton dari target
{target} ton ({persen}%) — sumber: {sumber_target}.
Ritase: {close} CLOSE, {open} OPEN. Overspeed: {overspeed}, overweight:
{overweight}. Per vendor: {per_vendor}. Status: {status}.
```

Bila data belum ada, bot menjawab: "Belum ada data timbangan hari ini
({tanggal}) — belum ada ritase yang CLOSE." Jangan menebak angka.
