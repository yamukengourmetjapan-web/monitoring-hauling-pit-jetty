// Uji perbandingan secret waktu-konstan + mask key (lib/secret-compare.ts):
// kunci benar lolos, kunci salah ditolak, kunci panjang berbeda tidak crash,
// dan key tidak bocor di pesan error yang dimask.
// Cara pakai: node scripts/test-secret-compare.mjs
// Keluar dengan kode 1 bila ada asersi yang gagal.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const tmp = fs.mkdtempSync(path.join(repo, '.tmp-secret-test-'));
try {
execSync(`"${path.join(repo, 'node_modules', '.bin', 'tsc')}" lib/secret-compare.ts --module commonjs --target es2020 --outDir "${tmp}" --skipLibCheck --esModuleInterop`, { cwd: repo, stdio: 'inherit' });
const { secretsEqual, maskApiKeyInMessage } = require(path.join(tmp, 'secret-compare.js'));

const assert = (cond, msg) => { if (!cond) throw new Error('GAGAL: ' + msg); console.log('OK:', msg); };

// secretsEqual — dipakai X-ROADIQ-KEY (roadiq-ingest) dan CRON_SECRET (supabase.ts).
assert((await secretsEqual('kunci-rahasia-123', 'kunci-rahasia-123')) === true, 'kunci benar -> true');
assert((await secretsEqual('kunci-rahasia-123', 'kunci-rahasia-124')) === false, 'kunci salah 1 karakter -> false');
assert((await secretsEqual('kunci-rahasia-123', 'salah')) === false, 'kunci salah total -> false');
assert((await secretsEqual('abc', 'abcdef')) === false, 'kunci lebih pendek -> false (tidak crash)');
assert((await secretsEqual('abcdef', 'abc')) === false, 'kunci lebih panjang -> false (tidak crash)');
assert((await secretsEqual('', 'kunci-rahasia-123')) === false, 'kunci kosong -> false');
assert((await secretsEqual('kunci-rahasia-123', '')) === false, 'secret server kosong -> false');
assert((await secretsEqual(null, 'kunci-rahasia-123')) === false, 'null -> false');
assert((await secretsEqual(undefined, undefined)) === false, 'undefined -> false');
// Unicode + panjang ekstrem.
assert((await secretsEqual('kunci-🔑-panjang', 'kunci-🔑-panjang')) === true, 'kunci unicode sama -> true');
assert((await secretsEqual('x'.repeat(10000), 'x'.repeat(10000))) === true, 'kunci 10.000 karakter sama -> true');
assert((await secretsEqual('x'.repeat(10000), 'x'.repeat(9999) + 'y')) === false, 'kunci 10.000 karakter beda 1 -> false');

// maskApiKeyInMessage — dipakai gps-poll (logPoll + respons 502).
const leaked = 'fetch failed: https://gpsserver.id/api/api.php?api=user&ver=1.0&key=RAHASIA123&cmd=OBJECT_GET_LOCATIONS,*';
const masked = maskApiKeyInMessage(leaked);
assert(masked.includes('key=***'), 'key disamarkan jadi key=***');
assert(!masked.includes('RAHASIA123'), 'nilai key asli TIDAK muncul di pesan yang dimask');
assert(masked.includes('cmd=OBJECT_GET_LOCATIONS'), 'bagian URL lain tetap ada (hanya key yang disamarkan)');
assert(maskApiKeyInMessage('tidak ada key di sini') === 'tidak ada key di sini', 'pesan tanpa key tidak berubah');
assert(maskApiKeyInMessage('a key=SATU&b key=DUA') === 'a key=***&b key=***', 'dua key sekaligus disamarkan');
assert(maskApiKeyInMessage('key=abc def') === 'key=*** def', 'key di akhir string (tanpa &) disamarkan sampai spasi');

console.log('\nSemua asersi secret-compare lolos.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
