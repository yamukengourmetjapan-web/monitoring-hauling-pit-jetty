// Helper GPS — gpsserver.id (white-label GPS-Server.net v4.x, HTTP API 1.20).
// API resmi memakai API key di query string (bukan password).
// Endpoint: {GPS_API_BASE_URL}?api=user&ver=1.0&key={GPS_API_KEY}&cmd=...
//   OBJECT_GET_LOCATIONS,*  -> posisi terakhir semua objek (satu panggilan)
//   OBJECT_GET_ROUTE,[IMEI],from,to,[min stop menit] -> jejak rute + pemberhentian
// Server mengembalikan waktu UTC; UI menampilkan WIB.
import { SPEED_LIMITS } from './constants';

export interface GpsRawPosition {
  imei: string;
  lat: number;
  lng: number;
  speed_kmh: number;
  course?: number;
  acc?: boolean;
  time_utc: string;
}

export function haversineM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Batas kecepatan (km/jam) per zona — dari tabel settings, bukan hardcode.
 *  Default = SPEED_LIMITS (Pit 25 / bermuatan 40 / kosong 50) bila settings
 *  belum dibaca. */
export interface SpeedLimits { pit: number; loaded: number; empty: number }

/** Zona kecepatan berdasarkan jarak ke Pit/Jetty (bila koordinat sudah diisi pengawas).
 *  Batas diambil dari `limits` (tabel settings: speed_limit_pit / loaded /
 *  empty) — JANGAN hardcode 25/40/50 di sini; pengawas bisa mengubahnya di
 *  Pengaturan dan gps-poll + LiveMap harus ikut berubah. */
export function zoneForPosition(
  lat: number, lng: number,
  pit: { lat: number; lng: number } | null,
  jetty: { lat: number; lng: number } | null,
  loaded: boolean,
  limits: SpeedLimits = SPEED_LIMITS,
): { zone: string; limit_kmh: number } {
  const pitLimit = Number.isFinite(limits.pit) ? limits.pit : SPEED_LIMITS.pit;
  const loadedLimit = Number.isFinite(limits.loaded) ? limits.loaded : SPEED_LIMITS.loaded;
  const emptyLimit = Number.isFinite(limits.empty) ? limits.empty : SPEED_LIMITS.empty;
  if (pit && haversineM(lat, lng, pit.lat, pit.lng) <= 300) return { zone: 'Pit', limit_kmh: pitLimit };
  if (jetty && haversineM(lat, lng, jetty.lat, jetty.lng) <= 300) return { zone: 'Jetty', limit_kmh: pitLimit };
  return loaded
    ? { zone: 'Haul bermuatan', limit_kmh: loadedLimit }
    : { zone: 'Return kosong', limit_kmh: emptyLimit };
}

/**
 * Status muatan berdasarkan tahap ritase terakhir DT tersebut.
 * OPEN setelah Jam Keluar Tambang = sedang haul bermuatan; ritase CLOSE terakhir
 * dan belum ada OPEN baru = return kosong / antre. Ini perkiraan dari data ritase,
 * bukan sensor muatan — ditulis apa adanya di UI.
 */
export function loadStatusFromTrip(latestTrip: { status: string; jam_keluar_tambang: string | null } | null): 'Bermuatan' | 'Kosong' | 'Tidak diketahui' {
  if (!latestTrip) return 'Tidak diketahui';
  if (latestTrip.status === 'OPEN') return 'Bermuatan';
  return 'Kosong';
}

/**
 * Normalisasi waktu GPS ke ISO UTC.
 * gpsserver.id bisa mengembalikan waktu dalam tiga bentuk:
 *  1. string ISO dengan offset ("2026-12-07T08:00:00Z" / "+07:00") — dipakai apa adanya;
 *  2. string UTC TANPA offset ("2026-12-07 08:00:00") — server gpsserver.id
 *     mengirim UTC, jadi ditambah 'Z' (JANGAN dibiarkan diparse sebagai
 *     waktu lokal server — Netlify UTC vs WIB selisih 7 jam);
 *  3. Unix timestamp ANGKA — detik (10 digit, mis. 1765094400) atau
 *     milidetik (13 digit). Ambang: < 1e12 = detik, >= 1e12 = milidetik.
 * Kembalikan string ISO, atau null bila tidak bisa diparse.
 */
export function normalizeGpsTime(t: unknown): string | null {
  if (typeof t === 'number' && Number.isFinite(t)) {
    const ms = t < 1e12 ? t * 1000 : t;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof t === 'string' && t.trim() !== '') {
    const s = t.trim();
    // Bentuk "YYYY-MM-DD HH:mm[:ss]" atau "YYYY-MM-DDTHH:mm[:ss]" tanpa
    // offset/Z di akhir -> UTC, tambahkan 'Z'.
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(s)) {
      const d = new Date(s.replace(' ', 'T') + 'Z');
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

/** Course (derajat 0–359) dibulatkan ke integer yang sah untuk kolom
 *  integer Postgres — JANGAN simpan float/NaN/Infinity (dulu
 *  Number(it.course) mentah bisa lolos NaN). Null bila tidak valid. */
export function normalizeCourse(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  // Normalisasi ke 0–359 (mis. 360 -> 0, -10 -> 350).
  return ((r % 360) + 360) % 360;
}

/** Parse jawaban OBJECT_GET_LOCATIONS yang bentuknya bisa bermacam-macam antar versi server. */
export function parseLocationsPayload(json: unknown): GpsRawPosition[] {
  const arr: unknown[] = Array.isArray(json)
    ? json
    : (json as any)?.data ?? (json as any)?.objects ?? (json as any)?.items ?? [];
  if (!Array.isArray(arr)) return [];
  const out: GpsRawPosition[] = [];
  for (const it of arr as any[]) {
    const imei = String(it.imei ?? it.device ?? it.object ?? '');
    const lat = Number(it.lat ?? it.latitude ?? it.y);
    const lng = Number(it.lng ?? it.lon ?? it.longitude ?? it.x);
    if (!imei || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const speed = Number(it.speed ?? it.spd ?? 0);
    const t = it.time ?? it.dt ?? it.timestamp ?? it.server_time;
    const timeUtc = normalizeGpsTime(t) ?? new Date().toISOString();
    out.push({
      imei, lat, lng,
      speed_kmh: Number.isFinite(speed) ? speed : 0,
      course: it.course != null ? normalizeCourse(it.course) ?? undefined : undefined,
      acc: it.acc === true || it.acc === 1 || it.acc === '1' || it.params?.acc === 1,
      time_utc: timeUtc,
    });
  }
  return out;
}
