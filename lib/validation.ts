import { isValidSeamQuality } from './constants';

export interface TripForm {
  surat_jalan: string;
  tanggal: string;
  shift: string;
  dt_code: string;
  driver_name: string;
  seam: string;
  quality: string;
  excavator_code: string;
  jam_masuk_tambang: string;
  jam_keluar_tambang: string;
  dumping_location?: string;
}

export interface WeighbridgeForm {
  surat_jalan: string;
  no_surat_timbangan: string;
  bruto_ton: number;
  tara_ton: number;
  tempat_timbang: string;
  driver_name: string;
  weighed_by_name: string; // nama admin timbangan (misal TUWAH) — BUKAN driver
  weighed_at: string;      // jam timbang (datetime-local)
}

/**
 * Parse angka desimal ala Indonesia: koma (,) = pemisah desimal, titik (.) = ribuan.
 * Menerima "46,02" -> 46.02, "1.234,56" -> 1234.56, dan tetap menerima "46.02".
 * Mengembalikan null bila tidak bisa diparse — jangan menolak input hanya karena koma.
 */
export function parseDecimalID(raw: string): number | null {
  if (raw == null) return null;
  let t = String(raw).trim().replace(/\s/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
/** Format angka ala Indonesia (koma desimal, titik ribuan) untuk tampilan/ekspor. */
export function formatDecimalID(n: number, maxDigits = 2): string {
  return n.toLocaleString('id-ID', { maximumFractionDigits: maxDigits });
}

/** Validasi form Checker Pit. Mengembalikan daftar pesan error (kosong = valid). */
export function validateTripForm(f: TripForm, knownDt: string[], knownDrivers: string[]): string[] {
  const err: string[] = [];
  if (!f.surat_jalan?.trim()) err.push('Nomor Surat Jalan wajib diisi.');
  if (!f.tanggal) err.push('Tanggal wajib diisi.');
  if (!f.shift) err.push('Shift wajib dipilih.');
  if (!f.dt_code) err.push('Nomor DT wajib dipilih dari master data.');
  else if (!knownDt.includes(f.dt_code)) err.push(`DT ${f.dt_code} tidak ada di master data. Minta Admin Pengawas menambahkannya.`);
  if (!f.driver_name?.trim()) err.push('Nama driver wajib diisi.');
  else if (knownDrivers.length > 0 && !knownDrivers.includes(f.driver_name.trim())) err.push(`Driver "${f.driver_name}" tidak ada di master data.`);
  if (!f.seam) err.push('Seam wajib dipilih dari dropdown (data AKTUAL SAMPLING).');
  if (!f.quality) err.push('Quality wajib dipilih dari dropdown.');
  if (f.seam && f.quality && !isValidSeamQuality(f.seam, f.quality))
    err.push(`Kombinasi ${f.seam} + ${f.quality} TIDAK VALID menurut AKTUAL SAMPLING. Pilih quality yang tersedia untuk seam ini.`);
  if (!f.excavator_code) err.push('Alat loading wajib dipilih (CEK-67 / CEK-62).');
  else if (!['CEK-67', 'CEK-62'].includes(f.excavator_code)) err.push('Alat loading hanya boleh CEK-67 (PC 300) atau CEK-62 (PC 200).');
  if (!f.jam_masuk_tambang) err.push('Jam Masuk Tambang wajib diisi.');
  if (!f.jam_keluar_tambang) err.push('Jam Keluar Tambang wajib diisi.');
  // Shift 2 boleh lintas tengah malam (mis. masuk 23:30, keluar 00:45 hari
  // berikutnya — jam keluar "lebih kecil" karena tanggalnya +1 hari, lihat
  // tripExitDate()). Selain itu keluar harus sesudah masuk.
  if (f.jam_masuk_tambang && f.jam_keluar_tambang) {
    const overnight = f.shift === 'Shift 2' && f.jam_keluar_tambang < f.jam_masuk_tambang;
    if (!overnight && f.jam_keluar_tambang <= f.jam_masuk_tambang)
      err.push('Jam Keluar Tambang harus sesudah Jam Masuk Tambang (Shift 2 boleh lintas tengah malam: mis. masuk 23:30, keluar 00:45).');
  }
  return err;
}

/**
 * Tanggal keluar tambang (YYYY-MM-DD) untuk ritase Shift 2 lintas tengah
 * malam: bila jam keluar < jam masuk pada Shift 2, keluar terjadi keesokan
 * harinya (tanggal +1). Shift lain / jam keluar sesudah masuk -> tanggal sama.
 * Dipakai lib/store.ts (saveTrip) supaya jam_keluar_tambang tersimpan
 * sebagai timestamptz yang benar dan lolos check constraint DB
 * (jam_keluar > jam_masuk). Jam "HH:MM" — bandingkan sebagai string,
 * formatnya sudah divalidasi 2 digit.
 */
export function tripExitDate(tanggal: string, jamMasuk: string, jamKeluar: string, shift: string): string {
  if (shift === 'Shift 2' && jamKeluar < jamMasuk) {
    const d = new Date(`${tanggal}T12:00:00+07:00`);
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  }
  return tanggal;
}

/** Validasi ketat IMEI rute untuk GET /api/gps-poll?route=... (3b).
 *  IMEI gpsserver.id hanya berisi digit/huruf/dash/underscore — koma,
 *  titik-koma, spasi, atau karakter lain DITOLAK supaya tidak bisa
 *  menyuntikkan argumen tambahan ke cmd=OBJECT_GET_ROUTE (argumen
 *  dipisah koma di API gpsserver.id). Panjang 5–32. */
const ROUTE_IMEI_RE = /^[0-9A-Za-z_-]{5,32}$/;
export function isValidRouteImei(s: string | null | undefined): s is string {
  return typeof s === 'string' && ROUTE_IMEI_RE.test(s);
}

/** Validasi form timbangan. NETTO dihitung otomatis = BRUTO - TARA. */
export function validateWeighbridgeForm(f: WeighbridgeForm): string[] {
  const err: string[] = [];
  if (!f.surat_jalan?.trim()) err.push('Nomor Surat Jalan wajib diisi (kunci penghubung ke ritase Checker Pit).');
  if (!f.no_surat_timbangan?.trim()) err.push('No Surat Timbangan wajib diisi.');
  if (!Number.isFinite(f.bruto_ton) || f.bruto_ton <= 0) err.push('BRUTO harus angka > 0 ton.');
  if (!Number.isFinite(f.tara_ton) || f.tara_ton <= 0) err.push('TARA harus angka > 0 ton.');
  if (Number.isFinite(f.bruto_ton) && Number.isFinite(f.tara_ton)) {
    if (f.bruto_ton <= f.tara_ton) err.push('BRUTO harus lebih besar dari TARA.');
    if (f.bruto_ton - f.tara_ton <= 0) err.push('NETTO harus > 0 ton.');
  }
  if (!f.tempat_timbang?.trim()) err.push('Tempat timbang wajib diisi (misal WB1).');
  if (!f.driver_name?.trim()) err.push('Nama driver wajib diisi sesuai docket.');
  if (!f.weighed_by_name?.trim()) err.push('Nama admin timbangan wajib diisi (misal TUWAH).');
  if (!f.weighed_at?.trim()) err.push('Jam timbang wajib diisi.');
  else if (Number.isNaN(Date.parse(f.weighed_at))) err.push('Jam timbang tidak valid.');
  return err;
}

export function nettoTon(bruto: number, tara: number): number {
  return bruto - tara;
}

/** Validasi tanggal kalender format YYYY-MM-DD (bukan sekadar regex:
 * '2026-02-30', '2026-13-01', '2026-2-6' semuanya TIDAK valid).
 * Dipakai route API yang menerima parameter `date` (mis. GET
 * /api/gps-positions?imei=...&date=...) supaya tanggal tak valid dijawab
 * 400 dengan pesan jelas, bukan lolos jadi NaN-NaN-NaN lalu error 500
 * dari DB. */
const DATE_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export function isValidDateISO(s: string | null | undefined): s is string {
  if (typeof s !== 'string') return false;
  const m = DATE_ISO_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Validasi datetime format 'YYYY-MM-DD HH:mm' (parameter from/to di
 * GET /api/gps-poll?route=...). Bagian tanggal memakai aturan yang sama
 * dengan isValidDateISO; jam 00-23, menit 00-59. */
const DATETIME_SPACE_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;
export function isValidDateTimeSpace(s: string | null | undefined): s is string {
  if (typeof s !== 'string') return false;
  const m = DATETIME_SPACE_RE.exec(s);
  if (!m) return false;
  if (!isValidDateISO(`${m[1]}-${m[2]}-${m[3]}`)) return false;
  const hh = Number(m[4]);
  const mm = Number(m[5]);
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59;
}

/** Normalisasi Nomor Surat Jalan: buang spasi depan/belakang + huruf besar semua.
 * Dipakai di SEMUA tempat (form, simpan, cek duplikat) supaya checker tidak bisa
 * bypass dengan spasi atau huruf kecil/besar. */
export function normalizeSuratJalan(s: string): string {
  return (s ?? '').trim().toUpperCase();
}

/** Pesan duplikat yang jelas untuk form. */
export function duplicateSuratJalanMessage(suratJalan: string, dtCode: string, tanggal: string): string {
  return `Nomor Surat Jalan ${normalizeSuratJalan(suratJalan)} sudah dipakai oleh ritase ${dtCode} tanggal ${tanggal}. Periksa lagi nomornya — jangan input dua kali.`;
}
