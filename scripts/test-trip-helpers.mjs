// Uji helper ritase/GPS (lib/store.ts, lib/validation.ts, lib/gps.ts):
// komparator ritase terbaru per DT (4e), Shift 2 lintas tengah malam (4c),
// validasi routeImei + mask key (3b), normalisasi waktu GPS + course (4d),
// dan batas kecepatan dari settings (4d).
// Cara pakai: node scripts/test-trip-helpers.mjs
// Keluar dengan kode 1 bila ada asersi yang gagal.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const tmp = fs.mkdtempSync(path.join(repo, '.tmp-trip-test-'));
try {
execSync(`"${path.join(repo, 'node_modules', '.bin', 'tsc')}" lib/store.ts lib/validation.ts lib/gps.ts lib/constants.ts --module commonjs --target es2020 --outDir "${tmp}" --skipLibCheck --esModuleInterop`, { cwd: repo, stdio: 'inherit' });
const { latestTripForDtCode, compareTripsByRecency } = require(path.join(tmp, 'store.js'));
const { tripExitDate, isValidRouteImei, validateTripForm } = require(path.join(tmp, 'validation.js'));
const { normalizeGpsTime, normalizeCourse, zoneForPosition, parseLocationsPayload } = require(path.join(tmp, 'gps.js'));

const assert = (cond, msg) => { if (!cond) throw new Error('GAGAL: ' + msg); console.log('OK:', msg); };

// ---------- 4e: ritase terbaru per DT ----------
const mk = (id, tanggal, jam_keluar, status) => ({ id, dt_code: 'DT026', tanggal, jam_keluar, status });
const trips = [
  mk('a', '2026-12-05', '08:00', 'CLOSE'),
  mk('b', '2026-12-05', '14:30', 'OPEN'),   // hari sama, jam keluar paling baru
  mk('c', '2026-12-04', '23:00', 'CLOSE'),
  mk('d', '2026-12-06', '06:00', 'CLOSE'),  // tanggal paling baru
  { ...mk('e', '2026-12-06', '09:00', 'OPEN'), dt_code: 'DT030' }, // DT lain
];
assert(latestTripForDtCode(trips, 'DT026')?.id === 'd', 'tanggal terbaru menang (2026-12-06, bukan 2026-12-05)');
assert(latestTripForDtCode(trips, 'DT030')?.id === 'e', 'DT lain tidak tercampur');
assert(latestTripForDtCode(trips, 'DT999') === null, 'DT tanpa ritase -> null');
const sameDay = [mk('x', '2026-12-05', '08:00', 'CLOSE'), mk('y', '2026-12-05', '14:30', 'OPEN')];
assert(latestTripForDtCode(sameDay, 'DT026')?.id === 'y', 'hari sama: jam keluar terbaru (14:30) menang atas 08:00');
// Komparator mengembalikan 0 bila tanggal + jam keluar sama (tidak acak):
const tied = [mk('p', '2026-12-05', '08:00', 'CLOSE'), mk('q', '2026-12-05', '08:00', 'OPEN')];
assert(compareTripsByRecency(tied[0], tied[1]) === 0, 'tanggal + jam keluar sama -> komparator 0');
assert(compareTripsByRecency(tied[0], mk('r', '2026-12-05', '09:00', 'CLOSE')) === 1, 'hari sama, jam lebih awal -> 1 (sesudah)');
assert(compareTripsByRecency(mk('r', '2026-12-05', '09:00', 'CLOSE'), tied[0]) === -1, 'hari sama, jam lebih baru -> -1 (duluan)');
assert(compareTripsByRecency(mk('s', '2026-12-04', '23:00', 'CLOSE'), tied[0]) === 1, 'tanggal lebih lama -> 1 (sesudah)');

// ---------- 4c: Shift 2 lintas tengah malam ----------
assert(tripExitDate('2026-12-07', '23:30', '00:45', 'Shift 2') === '2026-12-08', 'Shift 2 23:30 -> 00:45 = tanggal +1');
assert(tripExitDate('2026-12-07', '05:00', '06:30', 'Shift 1') === '2026-12-07', 'Shift 1 normal = tanggal sama');
assert(tripExitDate('2026-12-07', '23:30', '00:45', 'Shift 1') === '2026-12-07', 'Shift 1 tidak dianggap lintas malam (validasi menolaknya)');
assert(tripExitDate('2026-12-31', '23:30', '00:45', 'Shift 2') === '2027-01-01', 'Shift 2 lintas tahun baru benar');
const baseForm = { surat_jalan: '260900001', tanggal: '2026-12-07', shift: 'Shift 2', dt_code: 'DT026', driver_name: 'BUDI', seam: 'B27', quality: 'LS-LA', excavator_code: 'CEK-67', jam_masuk_tambang: '23:30', jam_keluar_tambang: '00:45' };
assert(validateTripForm(baseForm, ['DT026'], ['BUDI']).length === 0, 'validasi: Shift 2 23:30 -> 00:45 LOLOS');
assert(validateTripForm({ ...baseForm, shift: 'Shift 1' }, ['DT026'], ['BUDI']).some((m) => /sesudah Jam Masuk/.test(m)), 'validasi: Shift 1 23:30 -> 00:45 DITOLAK');
assert(validateTripForm({ ...baseForm, jam_keluar_tambang: '23:30' }, ['DT026'], ['BUDI']).some((m) => /sesudah Jam Masuk/.test(m)), 'validasi: keluar = masuk tetap DITOLAK (bukan lintas malam)');

// ---------- 3b: routeImei ----------
assert(isValidRouteImei('860123456789012') === true, 'IMEI 15 digit valid');
assert(isValidRouteImei('860-123_ABC') === true, 'dash/underscore/huruf valid');
assert(isValidRouteImei('860,123') === false, 'koma DITOLAK (injeksi argumen OBJECT_GET_ROUTE)');
assert(isValidRouteImei('860 123') === false, 'spasi DITOLAK');
assert(isValidRouteImei('860;123') === false, 'titik-koma DITOLAK');
assert(isValidRouteImei('abc') === false, 'terlalu pendek (<5) DITOLAK');
assert(isValidRouteImei('a'.repeat(33)) === false, 'terlalu panjang (>32) DITOLAK');
assert(isValidRouteImei(null) === false, 'null DITOLAK');
assert(isValidRouteImei('') === false, 'string kosong DITOLAK');

// ---------- 4d: normalisasi waktu GPS ----------
assert(normalizeGpsTime('2026-12-07 08:00:00') === '2026-12-07T08:00:00.000Z', 'string UTC tanpa offset dianggap UTC (tambah Z)');
assert(normalizeGpsTime('2026-12-07T08:00:00Z') === '2026-12-07T08:00:00.000Z', 'string ISO dengan Z dipakai apa adanya');
assert(normalizeGpsTime('2026-12-07T15:00:00+07:00') === '2026-12-07T08:00:00.000Z', 'string dengan offset +07:00 dikonversi ke UTC');
assert(normalizeGpsTime(1796630400) === '2026-12-07T08:00:00.000Z', 'Unix timestamp DETIK (10 digit) benar');
assert(normalizeGpsTime(1796630400000) === '2026-12-07T08:00:00.000Z', 'Unix timestamp MILIDETIK (13 digit) benar');
assert(normalizeGpsTime('bukan-tanggal') === null, 'string tak valid -> null');
assert(normalizeGpsTime(undefined) === null, 'undefined -> null');

// ---------- 4d: course ----------
assert(normalizeCourse(128.6) === 129, 'course 128,6 dibulatkan 129');
assert(normalizeCourse(370) === 10, 'course 370 dinormalisasi 10');
assert(normalizeCourse(-10) === 350, 'course -10 dinormalisasi 350');
assert(normalizeCourse(Number.NaN) === null, 'course NaN -> null');
assert(normalizeCourse(Number.POSITIVE_INFINITY) === null, 'course Infinity -> null');

// ---------- 4d: batas kecepatan dari settings ----------
const pit = { lat: -1.1378, lng: 114.5815 };
const far = { lat: -1.1, lng: 114.64 };
assert(zoneForPosition(pit.lat, pit.lng, pit, null, false, { pit: 20, loaded: 30, empty: 45 }).limit_kmh === 20, 'di Pit: batas settings (20), bukan hardcode 25');
assert(zoneForPosition(far.lat, far.lng, pit, null, true, { pit: 20, loaded: 30, empty: 45 }).limit_kmh === 30, 'bermuatan jauh dari Pit: batas settings (30), bukan 40');
assert(zoneForPosition(far.lat, far.lng, pit, null, false, { pit: 20, loaded: 30, empty: 45 }).limit_kmh === 45, 'kosong jauh dari Pit: batas settings (45), bukan 50');
assert(zoneForPosition(far.lat, far.lng, pit, null, true).limit_kmh === 40, 'tanpa limits: default 40 (SPEED_LIMITS)');
const parsed = parseLocationsPayload([
  { imei: '860123456789012', lat: -1.1, lng: 114.6, speed: 42, course: 128.6, time: '2026-12-07 08:00:00' },
  { imei: '860123456789013', lat: -1.1, lng: 114.6, speed: 10, course: 'rusak', timestamp: 1796630400 },
]);
assert(parsed.length === 2, 'parse 2 posisi');
assert(parsed[0].course === 129, 'course hasil parse dibulatkan (128,6 -> 129)');
assert(parsed[0].time_utc === '2026-12-07T08:00:00.000Z', 'waktu string tanpa offset jadi UTC');
assert(parsed[1].course === undefined, 'course tak valid -> undefined (bukan NaN)');
assert(parsed[1].time_utc === '2026-12-07T08:00:00.000Z', 'timestamp detik hasil parse benar');

console.log('\nSemua asersi helper ritase/GPS lolos.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
