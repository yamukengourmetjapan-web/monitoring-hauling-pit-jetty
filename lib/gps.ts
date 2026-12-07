// Helper GPS — gpsserver.id (white-label GPS-Server.net v4.x, HTTP API 1.20).
// API resmi memakai API key di query string (bukan password).
// Endpoint: {GPS_API_BASE_URL}?api=user&ver=1.0&key={GPS_API_KEY}&cmd=...
//   OBJECT_GET_LOCATIONS,*  -> posisi terakhir semua objek (satu panggilan)
//   OBJECT_GET_ROUTE,[IMEI],from,to,[min stop menit] -> jejak rute + pemberhentian
// Server mengembalikan waktu UTC; UI menampilkan WIB.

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

/** Zona kecepatan berdasarkan jarak ke Pit/Jetty (bila koordinat sudah diisi pengawas). */
export function zoneForPosition(
  lat: number, lng: number,
  pit: { lat: number; lng: number } | null,
  jetty: { lat: number; lng: number } | null,
  loaded: boolean,
): { zone: string; limit_kmh: number } {
  if (pit && haversineM(lat, lng, pit.lat, pit.lng) <= 300) return { zone: 'Pit', limit_kmh: 25 };
  if (jetty && haversineM(lat, lng, jetty.lat, jetty.lng) <= 300) return { zone: 'Jetty', limit_kmh: 25 };
  return loaded
    ? { zone: 'Haul bermuatan', limit_kmh: 40 }
    : { zone: 'Return kosong', limit_kmh: 50 };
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
    const t = it.time ?? it.dt ?? it.timestamp ?? it.server_time ?? new Date().toISOString();
    out.push({
      imei, lat, lng,
      speed_kmh: Number.isFinite(speed) ? speed : 0,
      course: it.course != null ? Number(it.course) : undefined,
      acc: it.acc === true || it.acc === 1 || it.acc === '1' || it.params?.acc === 1,
      time_utc: typeof t === 'string' ? t : new Date(t).toISOString(),
    });
  }
  return out;
}
