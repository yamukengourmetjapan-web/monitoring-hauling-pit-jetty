# Format File SPO Asli — Standar Parameter Operation

Sumber: **SPO_DESEMBER_2026_to_CSMU.xlsx** (9,5 MB, PT.LHL — Coal Mining Project,
SHEET 1MRP, PERIODE Desember 2026). File ini **tidak disalin ke repo** (besar);
strukturnya didokumentasikan di sini dan parser (`lib/spo.ts`) ditulis mengikuti
struktur ini. Template yang meniru format ini: `contoh-standar-parameter-operation.xlsx`.

## Sheet yang dipakai

| Urutan | Sheet | Isi |
|---|---|---|
| 1 | `Plan Hauling Desember 2026` | **Dipakai parser.** Target harian per tanggal. |
| 2 | `SPO Desember 2026` | Ringkasan SPO (jam kerja, shutdown, total produksi). Tidak dipakai untuk target harian — angkanya sama dengan Plan Hauling (TOTAL CSMU / Total Production Forecast). |
| — | `AKTUAL SAMPLING` | Data sampling quality (seam/quality). Bukan target. |
| — | `Sheet1` | Kosong. |

## Layout sheet "Plan Hauling Desember 2026"

- **Baris 2**: nama hari (Thursday, Friday, …) di kolom F..AI.
- **Baris 3**: **TANGGAL serial Excel** di kolom F..AI — `46352..46381` = **26 Nov 2026 s.d. 25 Des 2026** (30 hari, periode EOM 26–25). Kolom AJ..AO = WEEK 48–53 (rentang 26-26, 27-03, 04-10, 11-17, 18-24, 25-25), AP = JETTY/Tonnage, AQ..AV = quality (TM/IM/ASH/TS/CV(AR)/CV(ADB)).
- **Baris 4**: header "PLAN" per tanggal; C = No, D = Seam, E = AREA.
- **Baris 5–16**: baris PLAN per seam — B15 LS-LA, B16 HS-HA, B17 LS-LA, B18 LS-LA, B19SUB LS-HA, B21SUB LS-HA, B25 LS-HA, B26 LS-LA, B27 LS-LA, B29 LS-HA, B34 LS-HA, B36 LS-HA. Kolom AP = total tonase per seam (B17 = 5.060,90 ton; B18 = 17.323,82 ton; B27 = 7.615,28 ton; seam lain 0 di periode ini).
- **Baris 19**: baris TOTAL **`LS Product`** — inilah yang dibaca parser sebagai **target harian per tanggal**. AP = 29.999,99 ton (total periode 30.000 ton).
- **Baris 23 dst**: bagian **AKTUAL** (bukan PLAN) — **diabaikan parser**. Perhatian: baris 45 "LS Product" di bagian AKTUAL = 0 semua; jangan dijumlahkan dengan baris 19.

## Target harian terverifikasi (ton) — EOM Desember 2026

| Tanggal | Target | Tanggal | Target | Tanggal | Target |
|---|---|---|---|---|---|
| 26 Nov 2026 | 1.027,52 | 06 Des 2026 | 1.277,19 | 16 Des 2026 | 1.277,19 |
| 27 Nov 2026 | **0** | 07 Des 2026 | 1.277,19 | 17 Des 2026 | 1.277,19 |
| 28 Nov 2026 | 1.027,52 | 08 Des 2026 | 1.229,33 | 18 Des 2026 | **0** |
| 29 Nov 2026 | 1.027,52 | 09 Des 2026 | 1.277,19 | 19 Des 2026 | 1.277,19 |
| 30 Nov 2026 | 1.027,52 | 10 Des 2026 | 1.277,19 | 20 Des 2026 | 1.277,19 |
| 01 Des 2026 | 989,02 | 11 Des 2026 | **0** | 21 Des 2026 | 1.277,19 |
| 02 Des 2026 | 1.027,52 | 12 Des 2026 | 1.277,19 | 22 Des 2026 | 1.229,33 |
| 03 Des 2026 | 1.027,52 | 13 Des 2026 | 1.277,19 | 23 Des 2026 | 1.277,19 |
| 04 Des 2026 | **0** | 14 Des 2026 | 1.277,19 | 24 Des 2026 | 1.277,19 |
| 05 Des 2026 | 1.277,19 | 15 Des 2026 | 1.229,33 | 25 Des 2026 | **0** |

**Total periode: 30.000,00 ton** (jumlah nilai eksak dari file). Jumlah nilai yang
dibulatkan 2 desimal per hari = **29.999,98 ton** — selisih 0,02 ton adalah efek
pembulatan per hari, bukan kesalahan baca. Rata-rata ≈ 1.000 ton/hari, tapi target
**bervariasi per tanggal** — jangan pakai 100 ton/hari flat.

**Hari 0 ton** (27 Nov, 04 Des, 11 Des, 18 Des, 25 Des) = tidak ada target produksi
hari itu, **bukan data hilang** — disimpan sebagai target 0 di `daily_targets`
(check constraint sudah `>= 0`).

## Cara parser bekerja (`lib/spo.ts`)

1. Pilih sheet: nama mengandung `Plan Hauling` → nama diawali `SPO` → sheet pertama.
2. Cari baris tanggal: baris di 10 baris pertama dengan ≥10 sel serial Excel (20.000–80.000).
3. Tentukan akhir bagian PLAN: baris pertama setelah baris tanggal yang kolom C/D-nya berisi `AKTUAL`.
4. Di bagian PLAN, cari baris total yang kolom D-nya mengandung `Product` (`LS Product`, `HS Product`, …) — **dijumlahkan per tanggal bila ada lebih dari satu**.
5. Bila tidak ada baris total, fallback: jumlahkan semua baris PLAN per seam.
6. Bila format di atas tidak ditemukan sama sekali, halaman impor memakai fallback
   lama: file sederhana 2 kolom TANGGAL + TARGET.

Uji: `node scripts/test-spo-parser.mjs [path-file-spo.xlsx]` — default file asli
di `~/workspace/user/files/`, fallback ke template contoh bila file asli tidak ada.
