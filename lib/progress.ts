// Progres produksi per jam — SUMBER TONASE HANYA DARI TIMBANGAN.
// Tonase dihitung dari NETTO (BRUTO-TARA) pada saat ritase CLOSE (weighed_at).
// Estimasi checker TIDAK dipakai. Ritase OPEN = 0 ton sampai ditimbang.
import { WORK_START_HOUR, WORK_END_HOUR } from './constants';

export interface HourRow {
  hour: number; // jam WIB (06 = pukul 06:00-07:00)
  label: string;
  targetCumTon: number; // target kumulatif sampai akhir jam ini
  actualCumTon: number; // aktual kumulatif NETTO timbangan sampai jam ini
  actualHourTon: number; // NETTO yang ditimbang pada jam ini saja
  diffTon: number; // aktual - target (negatif = tertinggal)
  status: 'ON-TRACK' | 'TERTINGGAL' | 'BELUM MULAI';
}

export interface DayProgress {
  date: string;
  targetTon: number;
  totalActualTon: number;
  /** NETTO yang ditimbang di luar jam kerja (18:00–05:59 WIB) — tetap
   *  dihitung ke totalActualTon dan progres kumulatif (2d), bukan hilang. */
  offHoursTon: number;
  rows: HourRow[];
  /** Baris jam yang sedang berjalan / terakhir ada data. */
  current: HourRow | null;
  onTrack: boolean;
}

/** Total NETTO (ton) ritase CLOSE pada satu tanggal — dipakai KPI harian
 *  dashboard (2c): persentase terhadap target harian dihitung dari tonase
 *  hari yang ditampilkan saja, BUKAN total semua tanggal. */
export function dayTon(
  closedTrips: { tanggal: string; netto_ton?: number | null }[],
  date: string,
): number {
  let sum = 0;
  for (const t of closedTrips) {
    if (t.tanggal === date) sum += t.netto_ton ?? 0;
  }
  return Math.round(sum * 100) / 100;
}

/** Jam WIB dari string ISO / timestamptz. */
export function hourWIB(iso: string): number {
  return Number(new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: 'numeric', hour12: false }).format(new Date(iso)));
}

export function computeDayProgress(
  closedTrips: { tanggal: string; netto_ton?: number | null; weighed_at?: string | null; jam_keluar?: string }[],
  date: string,
  targetTon: number,
  startHour = WORK_START_HOUR,
  endHour = WORK_END_HOUR,
): DayProgress {
  const perHour = new Map<number, number>();
  // Tonase yang ditimbang di LUAR jam kerja (Shift 2: 18:00–05:59 WIB) —
  // dulu HILANG dari totalActualTon karena loop baris hanya mencakup
  // work_start_hour..work_end_hour. Sekarang tetap dihitung: masuk ke
  // totalActualTon dan ke kumulatif baris jam kerja terakhir (2d).
  let offHoursTon = 0;
  for (const t of closedTrips) {
    if (t.tanggal !== date) continue;
    const ton = (t.netto_ton ?? 0);
    if (ton <= 0) continue;
    // Jam timbang; fallback ke jam keluar tambang bila weighed_at belum ada.
    let h: number | null = null;
    if (t.weighed_at) h = hourWIB(t.weighed_at);
    else if (t.jam_keluar && /^\d{2}:\d{2}$/.test(t.jam_keluar)) h = Number(t.jam_keluar.slice(0, 2));
    if (h == null) continue;
    if (h < startHour || h >= endHour) { offHoursTon += ton; continue; }
    perHour.set(h, (perHour.get(h) ?? 0) + ton);
  }
  offHoursTon = Math.round(offHoursTon * 100) / 100;
  const totalHours = Math.max(1, endHour - startHour);
  const perHourTarget = targetTon / totalHours;
  const rows: HourRow[] = [];
  let cum = 0;
  for (let h = startHour; h < endHour; h++) {
    const hourTon = perHour.get(h) ?? 0;
    cum += hourTon;
    const targetCum = perHourTarget * (h - startHour + 1);
    const diff = cum - targetCum;
    rows.push({
      hour: h, label: `${String(h).padStart(2, '0')}:00`,
      targetCumTon: Math.round(targetCum * 100) / 100,
      actualCumTon: Math.round(cum * 100) / 100,
      actualHourTon: Math.round(hourTon * 100) / 100,
      diffTon: Math.round(diff * 100) / 100,
      status: hourTon === 0 && cum === 0 && h > startHour ? 'BELUM MULAI' : diff >= 0 ? 'ON-TRACK' : 'TERTINGGAL',
    });
  }
  // Tonase di luar jam kerja dilipat ke baris jam kerja TERAKHIR supaya
  // kumulatif akhir hari = total hari itu (bukan hanya jam 06:00–18:00).
  // Baris-baris sebelumnya tidak berubah — tonase luar jam kerja tidak
  // dikarang masuk ke jam tertentu.
  if (offHoursTon > 0 && rows.length > 0) {
    const last = rows[rows.length - 1];
    last.actualHourTon = Math.round((last.actualHourTon + offHoursTon) * 100) / 100;
    last.actualCumTon = Math.round((last.actualCumTon + offHoursTon) * 100) / 100;
    last.diffTon = Math.round((last.actualCumTon - last.targetCumTon) * 100) / 100;
    last.status = last.diffTon >= 0 ? 'ON-TRACK' : 'TERTINGGAL';
  }
  // "Jam ini": jam terakhir yang sudah ada timbangan; kalau hari ini, jam sekarang (WIB).
  const nowHour = hourWIB(new Date().toISOString());
  const isToday = date === new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  const dataHours = Array.from(perHour.keys());
  const currentHour = isToday
    ? Math.min(Math.max(nowHour, startHour), endHour - 1)
    : dataHours.length ? Math.max(...dataHours) : startHour;
  const current = rows.find((r) => r.hour === currentHour) ?? rows[rows.length - 1] ?? null;
  return {
    date, targetTon,
    totalActualTon: Math.round((cum + offHoursTon) * 100) / 100,
    offHoursTon,
    rows, current,
    onTrack: current ? current.diffTon >= 0 : true,
  };
}
