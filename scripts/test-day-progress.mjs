// Uji progres harian (lib/progress.ts): KPI harian dari shownDate (2c),
// tonase di luar jam kerja / Shift 2 (2d), dan rumus ton/jam.
// Cara pakai: node scripts/test-day-progress.mjs
// Keluar dengan kode 1 bila ada asersi yang gagal.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const tmp = fs.mkdtempSync(path.join(repo, '.tmp-progress-test-'));
try {
execSync(`"${path.join(repo, 'node_modules', '.bin', 'tsc')}" lib/progress.ts lib/constants.ts --module commonjs --target es2020 --outDir "${tmp}" --skipLibCheck --esModuleInterop`, { cwd: repo, stdio: 'inherit' });
const { computeDayProgress, dayTon } = require(path.join(tmp, 'progress.js'));

const assert = (cond, msg) => { if (!cond) throw new Error('GAGAL: ' + msg); console.log('OK:', msg); };

// Tanggal uji di masa lalu (bukan hari ini) supaya "jam ini" = jam terakhir
// ada data, bukan jam sekarang.
const DATE = '2026-12-05';
const trips = [
  // Ditimbang 08:00 WIB (jam kerja) — 500 ton.
  { tanggal: DATE, netto_ton: 500, weighed_at: '2026-12-05T01:00:00Z' },
  // Ditimbang 20:00 WIB (di luar jam kerja 06:00–18:00, Shift 2) — 300 ton.
  { tanggal: DATE, netto_ton: 300, weighed_at: '2026-12-05T13:00:00Z' },
  // Ditimbang 02:30 WIB (Shift 2, lewat tengah malam) — 200 ton.
  { tanggal: DATE, netto_ton: 200, weighed_at: '2026-12-04T19:30:00Z' },
  // Tanggal lain — harus TIDAK ikut hitungan hari ini.
  { tanggal: '2026-12-04', netto_ton: 9999, weighed_at: '2026-12-04T01:00:00Z' },
  // Ritase OPEN (netto null) — 0 ton.
  { tanggal: DATE, netto_ton: null, weighed_at: '2026-12-05T02:00:00Z' },
];

const p = computeDayProgress(trips, DATE, 1000, 6, 18);
console.log('totalActualTon:', p.totalActualTon, '| offHoursTon:', p.offHoursTon);
assert(p.totalActualTon === 1000, `totalActualTon = 1.000 ton (500 jam kerja + 300 + 200 Shift 2), dapat ${p.totalActualTon}`);
assert(p.offHoursTon === 500, `offHoursTon = 500 ton (300 pukul 20:00 + 200 pukul 02:30), dapat ${p.offHoursTon}`);
assert(p.rows.length === 12, `12 baris jam kerja (06:00–18:00), dapat ${p.rows.length}`);
const last = p.rows[p.rows.length - 1];
assert(last.actualCumTon === 1000, `kumulatif baris terakhir = 1.000 ton (tonase luar jam kerja dilipat ke sini), dapat ${last.actualCumTon}`);
assert(p.rows[2].actualCumTon === 500, `kumulatif jam 08:00 = 500 ton (hanya jam kerja), dapat ${p.rows[2].actualCumTon}`);
assert(p.current !== null, 'baris "jam ini" ada');

// KPI harian (2c): hanya tonase tanggal yang ditampilkan.
assert(dayTon(trips, DATE) === 1000, `dayTon(${DATE}) = 1.000 ton, dapat ${dayTon(trips, DATE)}`);
assert(dayTon(trips, '2026-12-04') === 9999, `dayTon(2026-12-04) = 9.999 ton, dapat ${dayTon(trips, '2026-12-04')}`);
assert(dayTon(trips, '2026-12-06') === 0, `dayTon(tanggal tanpa ritase) = 0, dapat ${dayTon(trips, '2026-12-06')}`);

// Tanpa tonase luar jam kerja, perilaku lama tidak berubah.
const p2 = computeDayProgress(
  [{ tanggal: DATE, netto_ton: 100, weighed_at: '2026-12-05T01:00:00Z' }],
  DATE, 1000, 6, 18,
);
assert(p2.totalActualTon === 100 && p2.offHoursTon === 0, 'tanpa Shift 2: total = 100 ton, offHoursTon = 0');

console.log('\nSemua asersi progres harian lolos.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
