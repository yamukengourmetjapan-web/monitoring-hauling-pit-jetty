// Konstanta domain — diambil dari file contoh user, BUKAN dikarang.
// Quality: tab AKTUAL SAMPLING, QUALITY_DASHBOARD_3MRP_LHL.xlsx (133 baris sampling).
// Seam x quality yang valid = 40 kombinasi di bawah ini.

export const QUALITY_CLASSES = [
  { code: 'LS-LA', spec: 'Ash <8%, TS <0,8%' },
  { code: 'LS-HA', spec: 'Ash >8%, TS <0,8%' },
  { code: 'HS-LA', spec: 'Ash <8%, TS >0,8%' },
  { code: 'HS-HA', spec: 'Ash >8%, TS >0,8%' },
] as const;

export const SEAMS = [
  'B10', 'B11', 'B12', 'B15', 'B16', 'B17', 'B18', 'B19', 'B19SUB',
  'B21SUB', 'B22', 'B23SUB', 'B24', 'B24SUB', 'B25', 'B25SUB', 'B26',
  'B26L', 'B26SUB', 'B26U', 'B27', 'B27SUB', 'B29', 'B29SUB', 'B30',
  'B34', 'B36',
] as const;

// Peta seam -> quality class yang valid (dari AKTUAL SAMPLING).
export const SEAM_QUALITY_MAP: Record<string, string[]> = {
  B10: ['HS-HA', 'HS-LA'],
  B11: ['HS-LA', 'LS-HA', 'LS-LA'],
  B12: ['LS-HA', 'LS-LA'],
  B15: ['HS-HA', 'HS-LA', 'LS-HA', 'LS-LA'],
  B16: ['HS-HA'],
  B17: ['LS-HA', 'LS-LA'],
  B18: ['LS-LA'],
  B19: ['LS-LA'],
  B19SUB: ['LS-HA'],
  B21SUB: ['LS-HA', 'LS-LA'],
  B22: ['LS-HA'],
  B23SUB: ['LS-HA', 'LS-LA'],
  B24: ['LS-HA'],
  B24SUB: ['LS-HA'],
  B25: ['LS-HA', 'LS-LA'],
  B25SUB: ['LS-HA'],
  B26: ['LS-LA'],
  B26L: ['LS-HA'],
  B26SUB: ['LS-HA', 'LS-LA'],
  B26U: ['LS-LA'],
  B27: ['LS-LA'],
  B27SUB: ['LS-HA'],
  B29: ['LS-HA', 'LS-LA'],
  B29SUB: ['LS-HA'],
  B30: ['LS-HA'],
  B34: ['LS-HA'],
  B36: ['LS-HA'],
};

export function validQualitiesForSeam(seam: string): string[] {
  return SEAM_QUALITY_MAP[seam] ?? [];
}
export function isValidSeamQuality(seam: string, quality: string): boolean {
  return validQualitiesForSeam(seam).includes(quality);
}

// Excavator di Pit — hanya 2 pilihan, ikut format Daily.
export const EXCAVATORS = [
  { code: 'CEK-67', model: 'PC 300', owner: 'CSMU' },
  { code: 'CEK-62', model: 'PC 200', owner: 'CSMU' },
] as const;

export const VENDORS = ['PT.BPH', 'PT.BBP', 'PT.MAS', 'PT.LHL'] as const;

// Batas kecepatan (km/jam) — usulan desain, bisa diubah pengawas di Pengaturan.
export const SPEED_LIMITS = { pit: 25, loaded: 40, empty: 50 } as const;
export const OVERSPEED_MIN_SECONDS = 10; // harus di atas batas >10 detik berturut-turut (anti spike GPS)

// Jenis reminder yang DIDUKUNG generator PDF Surat Peringatan
// (lib/violation-pdf.ts hanya mengenal OVERWEIGHT / OVERSPEED).
// Bila migrasi opsional bot/migrations/001_reminder_types.sql dipakai,
// reminder jenis lain (TARGET_TERTINGGAL, OPEN_LAMA, dll.) tetap tersimpan,
// tapi tombol "Unduh PDF" disembunyikan untuk jenis itu — PDF akan salah
// label jenis pelanggaran bila dipaksakan.
export const PDF_SUPPORTED_REMINDER_TYPES = ['OVERWEIGHT', 'OVERSPEED'] as const;

export const ROLES = {
  admin_pengawas: 'Admin Pengawas',
  checker_pit: 'Checker Pit',
  checker_timbangan: 'Checker Jembatan Timbang',
  pm: 'PM (lihat saja)',
} as const;
export type Role = keyof typeof ROLES;

export const SHIFTS = ['Shift 1', 'Shift 2'] as const;

// Geofence Pit -> Jetty (koordinat diisi pengawas di Pengaturan setelah survei;
// nilai di bawah HANYA placeholder area Tangucin, bukan koordinat Pit/Jetty sebenarnya).
export const GEOFENCE_PLACEHOLDER = {
  pit: { lat: -1.1378, lng: 114.5815, radius_m: 300, note: 'Titik acuan Tangucin — GANTI dengan koordinat Pit Durian hasil survei' },
  jetty: { lat: -1.1378, lng: 114.5815, radius_m: 300, note: 'GANTI dengan koordinat Jetty hasil survei' },
};

export const DAILY_TARGET_TON_DEFAULT = 100; // Prioritas user: target harian default 100 ton, bisa diubah pengawas di Pengaturan.
// Jam kerja untuk membagi target harian menjadi target per jam (kumulatif).
// 06:00–18:00 WIB = 12 jam kerja; pengawas bisa mengubah di Pengaturan.
export const WORK_START_HOUR = 6;
export const WORK_END_HOUR = 18;
export const CYCLE_STAGE_PARKING_HOURS = 12; // tahap >12 jam dikeluarkan sebagai parkir lintas hari

export function formatTon(ton: number): string {
  return ton.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}
// Format angka gaya Indonesia (koma desimal) dengan jumlah digit tetap —
// pengganti .toFixed() yang bertitik. Contoh: formatID(30.49, 2) = "30,49".
export function formatID(value: number, digits: number): string {
  return value.toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
// Tanggal hari ini (YYYY-MM-DD) dalam WIB — untuk <input type="date">.
// JANGAN new Date().toISOString().slice(0,10): itu tanggal UTC, salah tanggal
// pukul 00:00–06:59 WIB.
export function todayWIBISO(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

// ---------- Skala skor prioritas ROADIQ — SATU sumber kebenaran ----------
// Skala 0–10, ikut V0Algorithm.kt (ROADIQ): priority =
// 0,65*p90 + 0,25*median + 0,10*min(3, highCount*1,5), di-coerce 0–10;
// ANOMALY_THRESHOLD = 3.0; segmen jadi PRIORITY_ROAD_SEGMENT bila
// priority >= 3.0 dan ada window high-score. Contoh nyata: SHP 3,642406,
// docs/ROADIQ_INGEST.md menyebut 8,75. JANGAN pakai ambang skala 0–1
// (0,35/0,65) — hampir semua segmen jadi merah.
export const ROADIQ_PRIORITY_MAX = 10;
export const ROADIQ_PRIORITY_ALERT = 3.0; // = ANOMALY_THRESHOLD V0: "Perbaiki dulu".
export const ROADIQ_PRIORITY_WATCH = 1.5; // batas bawah "Pantau" (UI saja: setengah ambang V0).
export function formatWIB(d: string | Date): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(date) + ' WIB';
}
export function todayWIB(): string {
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta' }).format(new Date());
}
