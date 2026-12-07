// Uji lib/validation.ts: isValidDateISO + isValidDateTimeSpace.
// Dipakai route API yang menerima parameter date (GET /api/gps-positions
// ?imei=...&date=...) dan from/to (GET /api/gps-poll?route=...): tanggal
// tak valid HARUS ditolak di route dengan 400, bukan lolos jadi
// NaN-NaN-NaN lalu error 500 dari DB.
// Cara pakai: node scripts/test-date-validation.mjs
// Keluar dengan kode 1 bila ada asersi yang gagal.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const tmp = fs.mkdtempSync(path.join(repo, '.tmp-date-test-'));
try {
  execSync(`"${path.join(repo, 'node_modules', '.bin', 'tsc')}" lib/validation.ts lib/constants.ts --module commonjs --target es2020 --outDir "${tmp}" --skipLibCheck --esModuleInterop`, { cwd: repo, stdio: 'inherit' });
  const runner = path.join(tmp, 'run.cjs');
  fs.writeFileSync(runner, `
const { isValidDateISO, isValidDateTimeSpace } = require('./validation.js');
const cases = [
  // [fungsi, input, ekspektasi]
  ['date', '2026-12-07', true],
  ['date', '2026-11-26', true],
  ['date', '2024-02-29', true],   // kabisat: valid
  ['date', 'invalid', false],     // kasus laporan: dulu jadi NaN-NaN-NaN -> 500
  ['date', '', false],
  ['date', null, false],
  ['date', '2026-02-30', false],  // Feb tidak punya tgl 30
  ['date', '2023-02-29', false],  // 2023 bukan kabisat
  ['date', '2026-13-01', false],  // bulan 13
  ['date', '2026-00-10', false],
  ['date', '2026-12-00', false],
  ['date', '2026-12-32', false],
  ['date', '2026-2-6', false],    // harus 2 digit
  ['date', '2026/12/07', false],
  ['date', '07-12-2026', false],
  ['date', '2026-12-07T00:00:00', false],
  ['dt', '2026-12-07 06:00', true],
  ['dt', '2026-12-07 23:59', true],
  ['dt', '2026-12-07 00:00', true],
  ['dt', '2026-12-07 24:00', false],
  ['dt', '2026-12-07 06:60', false],
  ['dt', '2026-02-30 06:00', false],
  ['dt', '2026-12-07', false],    // tanpa jam
  ['dt', '2026-12-07T06:00', false], // pemisah harus spasi
  ['dt', 'invalid', false],
];
for (const [fn, input, want] of cases) {
  const got = fn === 'date' ? isValidDateISO(input) : isValidDateTimeSpace(input);
  console.log(fn + '(' + JSON.stringify(input) + ') = ' + got + ' (harap ' + want + ')');
  if (got !== want) throw new Error('GAGAL: ' + fn + '(' + JSON.stringify(input) + ') = ' + got + ', harap ' + want);
}
console.log('Semua ' + cases.length + ' kasus validasi tanggal lolos.');
`);
  execSync(`node "${runner}"`, { encoding: 'utf-8', stdio: 'inherit' });
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
