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
  if (f.jam_masuk_tambang && f.jam_keluar_tambang && f.jam_keluar_tambang <= f.jam_masuk_tambang)
    err.push('Jam Keluar Tambang harus sesudah Jam Masuk Tambang.');
  return err;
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
