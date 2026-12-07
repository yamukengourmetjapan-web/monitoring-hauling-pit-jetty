// Uji klasifikasi error upsert road_segments (lib/segment-errors.ts) —
// dipakai POST /api/road-segments supaya deploy baru yang belum menjalankan
// migrasi 002/003 menjawab 200 + segments_note yang jujur, BUKAN HTTP 500.
// Simulasi murni (tanpa DB live): error Postgres dipalsukan sebagai objek
// { code, message } seperti yang dikembalikan supabase-js.
// Cara pakai: node scripts/test-segment-errors.mjs
// Keluar dengan kode 1 bila ada asersi yang gagal.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const tmp = fs.mkdtempSync(path.join(repo, '.tmp-segerr-test-'));
try {
  execSync(`"${path.join(repo, 'node_modules', '.bin', 'tsc')}" lib/segment-errors.ts --module commonjs --target es2020 --outDir "${tmp}" --skipLibCheck --esModuleInterop`, { cwd: repo, stdio: 'inherit' });
  const { classifySegmentUpsertError } = require(path.join(tmp, 'segment-errors.js'));
  const assert = (cond, msg) => { if (!cond) throw new Error('GAGAL: ' + msg); console.log('OK:', msg); };

  // 42703 — kolom segment_key belum ada (002 belum diterapkan) -> degrade 200.
  const e42703 = classifySegmentUpsertError({ code: '42703', message: 'column "segment_key" does not exist' });
  assert(typeof e42703 === 'string' && e42703.includes('002/003'), '42703 -> note migrasi 002/003 (bukan 500)');

  // 42P10 — ON CONFLICT ditolak karena index segment_key masih partial (003 belum) -> degrade 200.
  const e42P10 = classifySegmentUpsertError({ code: '42P10', message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification' });
  assert(typeof e42P10 === 'string' && e42P10.includes('003'), '42P10 -> note migrasi 003 (bukan 500)');

  // 23505 pada segment_no — unique(segment_no) global masih ada (003 belum) -> degrade 200.
  const e23505 = classifySegmentUpsertError({ code: '23505', message: 'duplicate key value violates unique constraint "road_segments_segment_no_key"' });
  assert(typeof e23505 === 'string' && e23505.includes('003'), '23505 segment_no -> note migrasi 003 (bukan 500)');

  // 23505 pada constraint lain (bukan segment_no) -> BUKAN kasus migrasi, tetap 500.
  assert(classifySegmentUpsertError({ code: '23505', message: 'duplicate key value violates unique constraint "road_segments_pkey"' }) === null, '23505 lain -> null (tetap 500)');

  // Error lain (mis. koneksi) -> null (tetap 500).
  assert(classifySegmentUpsertError({ code: 'XX000', message: 'internal error' }) === null, 'error lain -> null (tetap 500)');
  assert(classifySegmentUpsertError(null) === null, 'error null -> null');
  assert(classifySegmentUpsertError({}) === null, 'error kosong -> null');

  console.log('\nSemua asersi klasifikasi error segmen lolos.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
