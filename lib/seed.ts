// DATA CONTOH — diambil dari file Daily_September_2026_0_pdzl.xlsx (26 Agt 2026).
// DITANDAI JELAS sebagai contoh agar dashboard tidak kosong sebelum ada data nyata.
// JANGAN dianggap data produksi nyata. Data nyata masuk lewat form Checker Pit + Timbangan.

export interface DemoTrip {
  id: string;
  surat_jalan: string;
  tanggal: string;
  shift: string;
  vendor: string;
  dt_code: string;
  dt_capacity_ton: number;
  driver: string;
  seam: string;
  quality: string;
  excavator: string;
  jam_masuk: string;
  jam_keluar: string;
  status: 'OPEN' | 'CLOSE';
  no_surat_timbangan?: string;
  bruto_ton?: number;
  tara_ton?: number;
  netto_ton?: number;
  tempat_timbang?: string;
  dumping?: string;
  loading_h?: number;
  haul_loaded_h?: number;
  dumping_h?: number;
  return_empty_h?: number;
  weighed_at?: string; // jam timbang (WIB) — sumber jam untuk chart progres per jam
  weighed_by_name?: string; // nama admin timbangan (TUWAH) — BUKAN driver
  is_seed: true;
}

export const DEMO_TRIPS: DemoTrip[] = [
  { id: 'seed-1', weighed_by_name: 'TUWAH', weighed_at: '2026-08-26T07:28:00+07:00', surat_jalan: '260900001', tanggal: '2026-08-26', shift: 'Shift 1', vendor: 'PT.BPH', dt_code: 'DT023', dt_capacity_ton: 30, driver: 'BELUM DIKONFIRMASI', seam: 'B27', quality: 'LS-LA', excavator: 'CEK-67', jam_masuk: '05:04', jam_keluar: '06:32', status: 'CLOSE', no_surat_timbangan: '17753/1', bruto_ton: 46.02, tara_ton: 15.53, netto_ton: 30.49, tempat_timbang: 'WB1', dumping: 'RL39 ROM B', loading_h: 1.47, haul_loaded_h: 0.9, dumping_h: 0.07, return_empty_h: 1.02, is_seed: true },
  { id: 'seed-2', weighed_by_name: 'TUWAH', weighed_at: '2026-08-26T07:35:00+07:00', surat_jalan: '260900002', tanggal: '2026-08-26', shift: 'Shift 1', vendor: 'PT.BPH', dt_code: 'DT026', dt_capacity_ton: 32, driver: 'BELUM DIKONFIRMASI', seam: 'B27', quality: 'LS-LA', excavator: 'CEK-67', jam_masuk: '05:07', jam_keluar: '06:41', status: 'CLOSE', no_surat_timbangan: '17754/1', bruto_ton: 47.23, tara_ton: 15.75, netto_ton: 31.48, tempat_timbang: 'WB1', dumping: 'RL39 ROM B', loading_h: 1.57, haul_loaded_h: 0.88, dumping_h: 0.08, return_empty_h: 0.88, is_seed: true },
  { id: 'seed-3', weighed_by_name: 'TUWAH', weighed_at: '2026-08-26T07:48:00+07:00', surat_jalan: '260900003', tanggal: '2026-08-26', shift: 'Shift 1', vendor: 'PT.BPH', dt_code: 'DT025', dt_capacity_ton: 32, driver: 'BELUM DIKONFIRMASI', seam: 'B27', quality: 'LS-LA', excavator: 'CEK-67', jam_masuk: '05:08', jam_keluar: '06:51', status: 'CLOSE', no_surat_timbangan: '17755/1', bruto_ton: 46.52, tara_ton: 15.64, netto_ton: 30.88, tempat_timbang: 'WB1', dumping: 'RL39 ROM B', loading_h: 1.73, haul_loaded_h: 0.92, dumping_h: 0.12, return_empty_h: 0.9, is_seed: true },
  { id: 'seed-4', weighed_by_name: 'TUWAH', weighed_at: '2026-08-26T07:53:00+07:00', surat_jalan: '260900004', tanggal: '2026-08-26', shift: 'Shift 1', vendor: 'PT.BPH', dt_code: 'DT029', dt_capacity_ton: 32, driver: 'BELUM DIKONFIRMASI', seam: 'B27', quality: 'LS-LA', excavator: 'CEK-67', jam_masuk: '05:09', jam_keluar: '06:58', status: 'CLOSE', no_surat_timbangan: '17756/1', bruto_ton: 45.97, tara_ton: 15.63, netto_ton: 30.34, tempat_timbang: 'WB1', dumping: 'RL39 ROM B', loading_h: 1.85, haul_loaded_h: 0.87, dumping_h: 0.08, return_empty_h: 0.83, is_seed: true },
  { id: 'seed-5', weighed_by_name: 'TUWAH', weighed_at: '2026-08-26T08:13:00+07:00', surat_jalan: '260900005', tanggal: '2026-08-26', shift: 'Shift 1', vendor: 'PT.MAS', dt_code: 'DT819', dt_capacity_ton: 36, driver: 'BELUM DIKONFIRMASI', seam: 'B27', quality: 'LS-LA', excavator: 'CEK-67', jam_masuk: '05:13', jam_keluar: '07:25', status: 'CLOSE', no_surat_timbangan: '17766/1', bruto_ton: 54.48, tara_ton: 18.96, netto_ton: 35.52, tempat_timbang: 'WB1', dumping: 'RL39 ROM B', loading_h: 2.17, haul_loaded_h: 0.82, dumping_h: 0.13, return_empty_h: 1.0, is_seed: true },
  // Contoh ritase OPEN (belum ditimbang) — supaya dashboard menampilkan OPEN.
  { id: 'seed-6', surat_jalan: '260900010', tanggal: '2026-08-26', shift: 'Shift 1', vendor: 'PT.BBP', dt_code: 'DT026', dt_capacity_ton: 32, driver: 'BELUM DIKONFIRMASI', seam: 'B17', quality: 'LS-HA', excavator: 'CEK-62', jam_masuk: '07:10', jam_keluar: '08:05', status: 'OPEN', dumping: 'RL39 ROM B', loading_h: 1.6, haul_loaded_h: 0, dumping_h: 0, return_empty_h: 0, is_seed: true },
];

export const DEMO_DT = [
  { code: 'DT023', vendor: 'PT.BPH', capacity_ton: 30 },
  { code: 'DT025', vendor: 'PT.BPH', capacity_ton: 32 },
  { code: 'DT026', vendor: 'PT.BPH', capacity_ton: 32 },
  { code: 'DT029', vendor: 'PT.BPH', capacity_ton: 32 },
  { code: 'DT819', vendor: 'PT.MAS', capacity_ton: 36 },
  { code: 'DT807', vendor: 'PT.MAS', capacity_ton: 36 },
  { code: 'DT822', vendor: 'PT.MAS', capacity_ton: 36 },
];

// KOREKSI 2026-12-06: TUWAH adalah Admin Timbangan (operator timbangan), BUKAN driver.
// WAWAN JANGAN dijadikan driver otomatis sampai dikonfirmasi user — driver hanya
// sesuai kolom Sopir di docket (kolom Operator di Daily = operator/admin timbangan).
export const WEIGHBRIDGE_OPERATOR = 'TUWAH'; // Admin Timbangan, bukan driver DT
// KLARIFIKASI USER 2026-12-06: Wawan, Tuwah, dkk adalah ADMIN JEMBATAN TIMBANG, BUKAN driver.
// Nama-nama dari kolom Sopir/Operator file Daily JANGAN dipakai sebagai driver.
// Daftar driver yang benar MENUNGGU user — sampai ada, master driver KOSONG dan
// semua ritase contoh ditandai 'BELUM DIKONFIRMASI'. Driver nyata hanya diisi
// sesuai Surat Jalan/docket saat input (form memakai ketik bebas, bukan dropdown).
export const DEMO_DRIVERS: string[] = [];

// Reminder contoh: DT023 overweight (NETTO 30,49 t > kapasitas 30 t).
export const DEMO_REMINDERS = [
  {
    id: 'rem-seed-1', type: 'OVERWEIGHT', dt_code: 'DT023', driver: 'BELUM DIKONFIRMASI', vendor: 'PT.BPH',
    message: 'REMINDER OVERWEIGHT — DT023 (PT.BPH), driver belum dikonfirmasi: NETTO 30,49 ton melebihi kapasitas 30,00 ton (Surat Jalan 260900001, 26 Agt 2026). Mohon kurangi muatan ritase berikutnya.',
    status: 'BARU', created_at: '2026-08-26T07:30:00+07:00',
  },
];

export const DEMO_OVERSPEED = [
  { id: 'os-seed-1', dt_code: 'DT026', driver: 'BELUM DIKONFIRMASI', vendor: 'PT.BPH', zone: 'Haul bermuatan', speed_kmh: 47, limit_kmh: 40, duration_s: 14, at: '2026-08-26T06:20:00+07:00', location: 'Segmen 12 (koridor Pit-Jetty)' },
];
