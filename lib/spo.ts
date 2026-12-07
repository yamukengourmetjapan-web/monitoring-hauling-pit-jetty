// Parser file Excel "Standar Parameter Operation" (SPO) — FORMAT ASLI.
// Disusun dari file asli: SPO_DESEMBER_2026_to_CSMU.xlsx (PT.LHL, 1MRP,
// PERIODE Desember 2026). Struktur file asli — JANGAN ubah file aslinya,
// parser ini yang menyesuaikan:
//
// Sheet yang dipakai (dipilih berurutan):
//   1. sheet yang namanya mengandung "Plan Hauling" (contoh: "Plan Hauling Desember 2026")
//   2. sheet yang namanya mengandung "SPO" (contoh: "SPO Desember 2026")
//   3. sheet pertama
//
// Layout sheet "Plan Hauling Desember 2026" (dim A2:AV91, 90 baris):
//   Baris 2 : nama hari (Thursday, Friday, ...) di kolom F..AI
//   Baris 3 : TANGGAL serial Excel di kolom F..AI — 46352..46381
//             = 26 Nov 2026 s.d. 25 Des 2026 (30 hari, periode EOM 26-25).
//             Kolom AJ..AO = WEEK 48..53, AP = JETTY/Tonnage, AQ..AV = quality.
//   Baris 4 : header "PLAN" per tanggal; C=No, D=Seam, E=AREA, AP=Tonnage.
//   Baris 5..16 : baris PLAN per seam (B15 LS-LA, B16 HS-HA, B17 LS-LA,
//             B18 LS-LA, B19SUB LS-HA, B21SUB LS-HA, B25 LS-HA, B26 LS-LA,
//             B27 LS-LA, B29 LS-HA, B34 LS-HA, B36 LS-HA). AP = total ton/seam.
//   Baris 19 : baris TOTAL "LS Product" — JUMLAH target harian per tanggal.
//             AP = 29.999,99 ton (total periode 30.000 ton).
//   Baris 23 dst : bagian AKTUAL (bukan PLAN) — diabaikan parser.
//             Baris 45 "LS Product" di bagian AKTUAL = 0 semua, JANGAN dijumlah.
//
// Target harian Desember 2026 (terverifikasi dari file asli, ton):
//   26 Nov 1.027,52 | 27 Nov 0 | 28 Nov 1.027,52 | 29 Nov 1.027,52 |
//   30 Nov 1.027,52 | 01 Des 989,02 | 02 Des 1.027,52 | 03 Des 1.027,52 |
//   04 Des 0 | 05 Des 1.277,19 | 06 Des 1.277,19 | 07 Des 1.277,19 |
//   08 Des 1.229,33 | 09 Des 1.277,19 | 10 Des 1.277,19 | 11 Des 0 |
//   12 Des 1.277,19 | 13 Des 1.277,19 | 14 Des 1.277,19 | 15 Des 1.229,33 |
//   16 Des 1.277,19 | 17 Des 1.277,19 | 18 Des 0 | 19 Des 1.277,19 |
//   20 Des 1.277,19 | 21 Des 1.277,19 | 22 Des 1.229,33 | 23 Des 1.277,19 |
//   24 Des 1.277,19 | 25 Des 0 — TOTAL 30.000,00 ton.
//   Hari 0 ton = tidak ada target produksi hari itu (bukan data hilang).
//   Rata-rata ~1.000 ton/hari — JANGAN pakai 100 ton/hari flat.
//
// Bila file SPO bulan lain tidak punya baris "…Product", parser memakai
// fallback: menjumlahkan semua baris PLAN per seam di bagian PLAN.
// Parser generik lama (kolom TANGGAL + TARGET) tetap dipertahankan sebagai
// fallback terakhir di app/target/page.tsx.
import * as XLSX from 'xlsx';

export interface SpoTargetRow {
  tanggal: string; // ISO yyyy-mm-dd
  target_ton: number; // ton, dibulatkan 2 desimal; 0 = tidak ada target hari itu
}

export interface SpoParseResult {
  ok: boolean;
  sheet: string | null;
  rows: SpoTargetRow[];
  totalRowsFound: string[]; // nama baris total yang dipakai, misal ["LS Product"]
  seamRowsFound: string[]; // nama baris seam PLAN yang terbaca
  skipped: { baris: number; alasan: string }[];
  message: string;
}

/** Serial Excel (hari sejak 1899-12-30) -> ISO yyyy-mm-dd. */
export function excelSerialToISO(n: number): string | null {
  if (!Number.isFinite(n) || n < 20000 || n > 80000) return null;
  const d = new Date(Math.round((n - 25569) * 86400 * 1000));
  return d.toISOString().slice(0, 10);
}

function isSerial(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 20000 && v <= 80000;
}

/** YYYY-MM-DD dari KOMPONEN LOKAL Date (bukan toISOString/UTC).
 *  XLSX.read(..., { cellDates: true }) mengubah sel tanggal berformat Excel
 *  menjadi objek Date jam lokal — toISOString() di browser WIB memundurkan
 *  tanggal 1 hari (00:00 WIB = 17:00 UTC kemarin). Sama seperti
 *  dateToLocalISO() di app/target/page.tsx. */
function dateToLocalISO(d: Date): string | null {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Satu sel baris tanggal -> ISO yyyy-mm-dd, baik berupa serial Excel
 *  (number) maupun objek Date (sel berformat tanggal + cellDates: true). */
function dateCellToISO(v: unknown): string | null {
  if (isSerial(v)) return excelSerialToISO(v);
  if (v instanceof Date) return dateToLocalISO(v);
  return null;
}

function cellText(v: unknown): string {
  return String(v ?? '').trim();
}

function cellNumber(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v).trim().replace(/\s/g, '');
  let norm = t;
  if (t.includes(',')) norm = t.replace(/\./g, '').replace(',', '.');
  const n = Number(norm);
  return Number.isFinite(n) ? n : null;
}

/**
 * Cari baris tanggal: baris (di 10 baris pertama) yang berisi >=10 sel
 * tanggal — serial Excel (number) ATAU objek Date (sel berformat tanggal
 * bila workbook dibaca dengan cellDates: true, lihat app/target/page.tsx).
 * Kembalikan { rowIndex, dates: Map<colIndex, iso> }.
 */
function findDateRow(aoa: unknown[][]): { rowIndex: number; dates: Map<number, string> } | null {
  for (let i = 0; i < Math.min(aoa.length, 10); i++) {
    const row = aoa[i] ?? [];
    const dates = new Map<number, string>();
    for (let c = 0; c < row.length; c++) {
      const iso = dateCellToISO(row[c]);
      if (iso) dates.set(c, iso);
    }
    if (dates.size >= 10) return { rowIndex: i, dates };
  }
  return null;
}

/** Baris awal bagian AKTUAL (setelah bagian PLAN) — cari sel "AKTUAL" di kolom C/D. */
function findAktualStart(aoa: unknown[][], fromRow: number): number {
  for (let i = fromRow; i < aoa.length; i++) {
    const row = aoa[i] ?? [];
    for (const c of [2, 3]) {
      if (/^aktual$/i.test(cellText(row[c]))) return i;
    }
  }
  return aoa.length;
}

export function parseSpoSheet(aoa: unknown[][]): SpoParseResult {
  const empty: SpoParseResult = {
    ok: false, sheet: null, rows: [], totalRowsFound: [], seamRowsFound: [],
    skipped: [], message: 'Format SPO tidak dikenali di sheet ini.',
  };
  const dateRow = findDateRow(aoa);
  if (!dateRow) {
    return { ...empty, message: 'Baris tanggal (serial Excel atau sel tanggal) tidak ditemukan di 10 baris pertama sheet ini.' };
  }
  const dateCols = Array.from(dateRow.dates.entries()).sort((a, b) => a[0] - b[0]);
  const planEnd = findAktualStart(aoa, dateRow.rowIndex + 1);

  const totalRows: { name: string; row: unknown[] }[] = [];
  const seamRows: { name: string; row: unknown[] }[] = [];
  for (let i = dateRow.rowIndex + 1; i < planEnd; i++) {
    const row = aoa[i] ?? [];
    const label = cellText(row[3]); // kolom D = Seam / label total
    if (!label) continue;
    if (/product/i.test(label)) totalRows.push({ name: label, row });
    else if (/^B\d/i.test(label)) seamRows.push({ name: label, row });
  }

  // Sumber target: baris total "…Product" bila ada (dijumlahkan bila >1,
  // misal LS Product + HS Product); bila tidak ada, jumlahkan baris seam PLAN.
  const sourceRows = totalRows.length > 0 ? totalRows : seamRows;
  const sourceKind = totalRows.length > 0 ? 'total' : 'seam';
  if (sourceRows.length === 0) {
    return { ...empty, message: 'Tidak ada baris PLAN per seam maupun baris total "…Product" di bagian PLAN sheet ini.' };
  }

  const rows: SpoTargetRow[] = [];
  const skipped: { baris: number; alasan: string }[] = [];
  for (const [col, iso] of dateCols) {
    let sum = 0;
    let anyValue = false;
    for (const s of sourceRows) {
      const n = cellNumber(s.row[col]);
      if (n != null) { sum += n; anyValue = true; }
    }
    if (!anyValue) {
      skipped.push({ baris: dateRow.rowIndex + 1, alasan: `tanggal ${iso} tidak ada nilai target di baris ${sourceKind === 'total' ? 'total' : 'seam'}` });
      continue;
    }
    rows.push({ tanggal: iso, target_ton: Math.round(sum * 100) / 100 });
  }
  rows.sort((a, b) => (a.tanggal < b.tanggal ? -1 : 1));
  const total = rows.reduce((a, r) => a + r.target_ton, 0);
  return {
    ok: rows.length > 0,
    sheet: null,
    rows,
    totalRowsFound: totalRows.map((t) => t.name),
    seamRowsFound: seamRows.map((s) => s.name),
    skipped,
    message: rows.length
      ? `Terbaca ${rows.length} tanggal dari baris ${sourceKind === 'total' ? `total "${totalRows.map((t) => t.name).join(' + ')}"` : 'PLAN per seam'} — total periode ${total.toLocaleString('id-ID', { maximumFractionDigits: 2 })} ton.`
      : 'Tidak ada target harian yang terbaca.',
  };
}

/** Pilih sheet SPO lalu parse. Urutan: "Plan Hauling*" > "SPO*" > sheet pertama. */
export function parseSpoWorkbook(wb: XLSX.WorkBook): SpoParseResult {
  const pick = (re: RegExp) => wb.SheetNames.find((n) => re.test(n));
  const sheetName = pick(/plan hauling/i) ?? pick(/^spo/i) ?? wb.SheetNames[0];
  if (!sheetName) {
    return { ok: false, sheet: null, rows: [], totalRowsFound: [], seamRowsFound: [], skipped: [], message: 'Workbook tidak punya sheet.' };
  }
  const ws = wb.Sheets[sheetName];
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null, raw: true });
  const res = parseSpoSheet(aoa);
  return { ...res, sheet: sheetName };
}
