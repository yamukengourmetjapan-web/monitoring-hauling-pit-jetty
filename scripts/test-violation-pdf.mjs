// Uji generator PDF Surat Peringatan (lib/violation-pdf.ts).
// Cara pakai:  node scripts/test-violation-pdf.mjs
// Menghasilkan 2 PDF contoh di /tmp (OVERSPEED + OVERWEIGHT), lalu memeriksa
// dengan pdftotext bahwa isi wajib ada di dalam PDF:
// kop LHL, nomor surat, nama driver, DT, vendor, Surat Jalan, jenis pelanggaran,
// batas vs aktual, lokasi (zona/segmen/koordinat), waktu WIB, riwayat,
// tindakan yang diminta, dan tanda tangan driver + pengawas.
// Keluar dengan kode 1 bila ada pemeriksaan yang gagal.
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const tmp = fs.mkdtempSync(path.join(repo, '.tmp-pdf-test-'));
try {
execSync(`"${path.join(repo, 'node_modules', '.bin', 'tsc')}" lib/violation-pdf.ts --module commonjs --target es2020 --outDir "${tmp}" --skipLibCheck --esModuleInterop`, { cwd: repo, stdio: 'inherit' });
const { buildViolationPdfBuffer, letterNoFor } = require(path.join(tmp, 'violation-pdf.js'));

const base = {
  nomor_surat: '',
  tanggal_terbit: '2026-08-26',
  driver: 'DRIVER CONTOH (sesuai docket)',
  dt_code: 'DT026',
  vendor: 'PT.BPH',
  surat_jalan: '260900002',
  no_surat_timbangan: '17754/1',
  seam: 'B27',
  quality: 'LS-LA',
  zona: 'Haul bermuatan',
  lokasi_detail: 'Segmen 12 (koridor Pit-Jetty), ±1,2 km dari Pit',
  koordinat: 'lat -1,12345, lng 114,54321',
  koridor_km: '±1,2 km dari Pit',
  waktu_kejadian: '2026-08-26T06:20:00+07:00',
  tempat_timbang: 'WB1',
  admin_timbangan: 'TUWAH',
  riwayat: [{ tanggal: '2026-08-20', jenis: 'OVERSPEED', ringkasan: '46 km/jam di zona Haul bermuatan (batas 40 km/jam)' }],
  jumlah_pelanggaran_sebelumnya: 1,
};

const samples = [
  { ...base, jenis: 'OVERSPEED', batas: '40 km/jam', aktual: '47 km/jam', selisih: '+7 km/jam' },
  { ...base, jenis: 'OVERWEIGHT', batas: '32,00 ton (kapasitas DT)', aktual: '35,52 ton', selisih: '+3,52 ton', zona: 'Jetty (area timbang)', lokasi_detail: 'Jembatan Timbang WB1 — Jetty', koordinat: null, koridor_km: null, waktu_kejadian: '2026-08-26T07:35:00+07:00', riwayat: [], jumlah_pelanggaran_sebelumnya: 0 },
];

const check = (text, needle, label) => {
  // Normalisasi whitespace: pdftotext memutus baris panjang, jadi bandingkan
  // setelah semua whitespace (termasuk newline) diratakan jadi satu spasi.
  const norm = text.replace(/\s+/g, ' ');
  if (!norm.includes(needle)) throw new Error(`GAGAL: ${label} — tidak ditemukan: "${needle}"`);
  console.log('OK:', label);
};

for (const s of samples) {
  s.nomor_surat = letterNoFor(s.jenis, '2026-08-26T07:30:00+07:00', 'rem-seed-1');
  const buf = await buildViolationPdfBuffer(s);
  const out = path.join('/tmp', `surat-peringatan-${s.jenis.toLowerCase()}-contoh.pdf`);
  fs.writeFileSync(out, buf);
  console.log(`\n${s.jenis}: ${out} — ${buf.length.toLocaleString('id-ID')} byte, header: ${buf.subarray(0, 5).toString()}`);
  if (!buf.subarray(0, 5).toString().startsWith('%PDF')) throw new Error('GAGAL: bukan file PDF');
  if (buf.length < 2000) throw new Error('GAGAL: PDF terlalu kecil, kemungkinan kosong');
  const txt = execSync(`pdftotext "${out}" -`, { encoding: 'utf-8' });
  check(txt, 'PT LAUTAN HUTAN LESTARI', 'kop perusahaan');
  check(txt, s.nomor_surat, 'nomor surat');
  check(txt, 'DRIVER CONTOH', 'nama driver (penerima surat)');
  check(txt, 'DT026', 'nomor DT');
  check(txt, 'PT.BPH', 'vendor hauling');
  check(txt, '260900002', 'nomor Surat Jalan');
  check(txt, 'B27 / LS-LA', 'seam / quality');
  check(txt, s.jenis === 'OVERSPEED' ? 'Overspeed' : 'Overweight', 'jenis pelanggaran');
  check(txt, s.batas, 'batas yang berlaku');
  check(txt, s.aktual, 'nilai aktual');
  check(txt, s.jenis === 'OVERSPEED' ? 'Haul bermuatan' : 'Jetty (area timbang)', 'zona lokasi');
  if (s.jenis === 'OVERSPEED') check(txt, 'Segmen 12', 'detail lokasi segmen');
  else check(txt, 'Jembatan Timbang WB1', 'detail lokasi timbangan');
  check(txt, '26 Agustus 2026', 'waktu kejadian (WIB)');
  check(txt, 'Tindakan yang Diminta', 'bagian tindakan');
  check(txt, 'Pengawas Hauling', 'tembusan pengawas');
  check(txt, 'Driver,', 'kolom tanda tangan driver');
  if (s.jenis === 'OVERSPEED') {
    check(txt, 'lat -1,12345', 'koordinat GPS');
    check(txt, 'pelanggaran sebelumnya', 'riwayat pelanggaran');
    // (4a) Riwayat per UNIT DT, bukan per driver — judul + kalimat memakai DT.
    check(txt, 'Riwayat Pelanggaran DT DT026', 'judul riwayat per-DT (bukan "Riwayat Pelanggaran Driver")');
    check(txt, 'Unit DT DT026 ini tercatat', 'kalimat riwayat per-DT');
  } else {
    check(txt, 'Riwayat Pelanggaran DT DT026', 'judul riwayat per-DT (OVERWEIGHT)');
  }
}

// (4a) letterNoFor memakai WIB: 2026-08-31 17:30 UTC = 2026-09-01 00:30 WIB,
// jadi bulan surat harus 09 (server UTC mentah akan salah memberi 08).
const wibNo = letterNoFor('OVERSPEED', '2026-08-31T17:30:00Z', 'rem-seed-1');
if (!wibNo.startsWith('SP-OVERSPEED-LHL/2026/09/')) throw new Error(`GAGAL: letterNoFor WIB — dapat ${wibNo}, harus bulan 09`);
console.log('OK: letterNoFor memakai WIB (2026-08-31 17:30 UTC -> 2026/09):', wibNo);
const wibNo2 = letterNoFor('OVERWEIGHT', '2026-08-26T07:30:00+07:00', 'rem-seed-1');
if (!wibNo2.startsWith('SP-OVERWEIGHT-LHL/2026/08/')) throw new Error(`GAGAL: letterNoFor WIB (kasus normal) — dapat ${wibNo2}`);
console.log('OK: letterNoFor kasus normal tetap benar:', wibNo2);
console.log('\nSemua pemeriksaan PDF lolos.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
