// Uji lib/eom.ts di dua zona waktu mesin (TZ=UTC dan TZ=Asia/Jakarta).
// eomPeriodStart('2026-11-26') HARUS memberi 26 Nov 2026 di keduanya —
// dulu new Date('2026-11-26T00:00:00+07:00') + .getDate() dibaca 25 Nov
// saat mesin di TZ=UTC sehingga periode EOM mundur satu bulan.
// Cara pakai: node scripts/test-eom-tz.mjs
// Keluar dengan kode 1 bila ada asersi yang gagal.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const tmp = fs.mkdtempSync(path.join(repo, '.tmp-eom-test-'));
try {
  execSync(`"${path.join(repo, 'node_modules', '.bin', 'tsc')}" lib/eom.ts --module commonjs --target es2020 --outDir "${tmp}" --skipLibCheck --esModuleInterop`, { cwd: repo, stdio: 'inherit' });
  // Runner kecil: cetak eomPeriodStart untuk beberapa input sebagai ISO lokal.
  const runner = path.join(tmp, 'run.cjs');
  fs.writeFileSync(runner, `
const { eomPeriodStart, eomLabel, eomKey } = require('./eom.js');
const fmt = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
for (const input of ['2026-11-26', '2026-12-25', '2026-12-26', '2026-11-25', '2026-01-15']) {
  const s = eomPeriodStart(input);
  console.log(input + ' -> ' + fmt(s) + ' | ' + eomLabel(s) + ' | ' + eomKey(s));
}
`);
  const assert = (cond, msg) => { if (!cond) throw new Error('GAGAL: ' + msg); console.log('OK:', msg); };
  for (const tz of ['UTC', 'Asia/Jakarta']) {
    const out = execSync(`node "${runner}"`, { encoding: 'utf-8', env: { ...process.env, TZ: tz } });
    console.log(`\n--- TZ=${tz} ---`);
    console.log(out.trim());
    const lines = out.trim().split('\n');
    const get = (input) => lines.find((l) => l.startsWith(input + ' -> ')) ?? '';
    assert(get('2026-11-26').includes('2026-11-26'), `[TZ=${tz}] eomPeriodStart('2026-11-26') = 26 Nov 2026`);
    assert(get('2026-11-26').includes('2026-11-26_2026-12-25'), `[TZ=${tz}] eomKey 26 Nov = 2026-11-26_2026-12-25`);
    assert(get('2026-12-25').includes('2026-11-26'), `[TZ=${tz}] eomPeriodStart('2026-12-25') = 26 Nov 2026`);
    assert(get('2026-12-26').includes('2026-12-26'), `[TZ=${tz}] eomPeriodStart('2026-12-26') = 26 Des 2026`);
    assert(get('2026-11-25').includes('2026-10-26'), `[TZ=${tz}] eomPeriodStart('2026-11-25') = 26 Okt 2026`);
    assert(get('2026-01-15').includes('2025-12-26'), `[TZ=${tz}] eomPeriodStart('2026-01-15') = 26 Des 2025`);
  }
  console.log('\nSemua asersi EOM lolos di TZ=UTC dan TZ=Asia/Jakarta.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
