// Uji parser SPO (lib/spo.ts) terhadap file SPO ASLI.
// Cara pakai:
//   node scripts/test-spo-parser.mjs [path-ke-file-spo.xlsx]
// Default: file asli SPO_DESEMBER_2026_to_CSMU.xlsx di ../user/files/
// (path relatif terhadap repo — jangan pakai path absolut /home/...).
// (bila file tidak ada, uji memakai template contoh-standar-parameter-operation.xlsx).
// Keluar dengan kode 1 bila ada asersi yang gagal.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const XLSX = require(path.join(repo, 'node_modules', 'xlsx'));

const target = process.argv[2]
  || path.join(repo, '..', 'user', 'files', 'SPO_DESEMBER_2026_to_CSMU.xlsx');
const file = fs.existsSync(target) ? target : path.join(repo, 'contoh-standar-parameter-operation.xlsx');
console.log('File uji:', file);

// Kompilasi lib/spo.ts ke direktori sementara DI DALAM repo (supaya require('xlsx')
// dari hasil kompilasi menemukan node_modules repo), lalu bersihkan.
const tmp = fs.mkdtempSync(path.join(repo, '.tmp-spo-test-'));
try {
execSync(`"${path.join(repo, 'node_modules', '.bin', 'tsc')}" lib/spo.ts --module commonjs --target es2020 --outDir "${tmp}" --skipLibCheck --esModuleInterop`, { cwd: repo, stdio: 'inherit' });
const { parseSpoWorkbook } = require(path.join(tmp, 'spo.js'));

const wb = XLSX.readFile(file);
const res = parseSpoWorkbook(wb);
console.log('Sheet:', res.sheet);
console.log('Pesan:', res.message);
console.log('Baris total:', res.totalRowsFound.join(' + ') || '—');
console.log('Baris seam:', res.seamRowsFound.join(', '));

const byDate = new Map(res.rows.map((r) => [r.tanggal, r.target_ton]));
const total = res.rows.reduce((a, r) => a + r.target_ton, 0);
const assert = (cond, msg) => { if (!cond) throw new Error('GAGAL: ' + msg); console.log('OK:', msg); };

assert(res.ok, 'parser berhasil');
assert(res.sheet === 'Plan Hauling Desember 2026', 'sheet yang dipakai = Plan Hauling Desember 2026');
assert(res.rows.length === 30, `30 tanggal terbaca (dapat ${res.rows.length})`);
assert(Math.abs(total - 30000) < 0.05, `total periode ≈ 30.000 ton (dapat ${total.toLocaleString('id-ID')} ton)`);
assert(byDate.get('2026-11-26') === 1027.52, '26 Nov 2026 = 1.027,52 ton');
assert(byDate.get('2026-11-27') === 0, '27 Nov 2026 = 0 ton (hari tanpa target)');
assert(byDate.get('2026-12-01') === 989.02, '01 Des 2026 = 989,02 ton');
assert(byDate.get('2026-12-05') === 1277.19, '05 Des 2026 = 1.277,19 ton');
assert(byDate.get('2026-12-08') === 1229.33, '08 Des 2026 = 1.229,33 ton');
assert(byDate.get('2026-12-25') === 0, '25 Des 2026 = 0 ton');
console.log('\nSemua asersi lolos. Total periode:', total.toLocaleString('id-ID', { minimumFractionDigits: 2 }), 'ton');

// ---- Uji tambahan (ronde 5, item 2b): sel tanggal berformat Excel ----
// app/target/page.tsx membaca workbook dengan XLSX.read(..., { cellDates: true }),
// sehingga sel tanggal berformat Excel menjadi objek Date (bukan serial
// number). Parser harus tetap membaca baris tanggal itu — dulu isSerial()
// hanya menerima number sehingga baris tanggal tidak ditemukan sama sekali.
// Bangun workbook sintetis: baris tanggal berisi 10 objek Date, baris
// total "LS Product" berisi target; tulis -> baca ulang dengan cellDates:
// true (jalur yang sama dengan halaman Impor Target), lalu parse.
{
  const dates = [];
  for (let d = 0; d < 10; d++) dates.push(new Date(2026, 10, 26 + d)); // 26 Nov .. 5 Des 2026
  const aoa = [
    ['PT.LHL — Plan Hauling Test'],
    ['', '', '', '', '', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    ['', '', '', '', '', ...dates],
    ['', '', '', 'PLAN'],
    ['', '', '', 'B27', '', 500, 0, 500, 500, 500, 500, 500, 500, 500, 500],
    ['', '', '', 'LS Product', '', 1000, 0, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000],
  ];
  const wb2 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb2, XLSX.utils.aoa_to_sheet(aoa), 'Plan Hauling Test');
  const buf = XLSX.write(wb2, { type: 'buffer', bookType: 'xlsx' });
  const wbRead = XLSX.read(buf, { type: 'buffer', cellDates: true });
  const res2 = parseSpoWorkbook(wbRead);
  console.log('\n[sel tanggal Date] Sheet:', res2.sheet, '| Pesan:', res2.message);
  const byDate2 = new Map(res2.rows.map((r) => [r.tanggal, r.target_ton]));
  assert(res2.ok, 'parser berhasil dengan sel tanggal Date (cellDates: true)');
  assert(res2.rows.length === 10, `10 tanggal terbaca dari sel Date (dapat ${res2.rows.length})`);
  assert(byDate2.get('2026-11-26') === 1000, '26 Nov 2026 = 1.000 ton (sel Date)');
  assert(byDate2.get('2026-11-27') === 0, '27 Nov 2026 = 0 ton (sel Date, hari tanpa target)');
  assert(byDate2.get('2026-12-05') === 1000, '05 Des 2026 = 1.000 ton (sel Date)');
  console.log('OK: sel tanggal berformat Date terbaca dengan benar.');
}
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
