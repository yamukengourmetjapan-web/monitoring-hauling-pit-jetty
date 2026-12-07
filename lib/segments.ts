// Helper segmen jalan — SATU sumber kebenaran untuk panjang segmen dan
// format tampilannya, dipakai app/jalan dan app/hse.
//
// Dua sumber segmen berbagi tabel road_segments:
//  - GPS: segmen 100 m koridor Pit-Jetty, segment_key "gps:<n>", tanpa
//    priority_score.
//  - ROADIQ: segmen ~20 m (satu trip dipecah per 20 m), segment_key
//    "$tripId:segment:$index", priority_score selalu terisi (wajib di ingest).
// Panjang TIDAK boleh dikarang dari data yang tidak ada: bila sumber tidak
// bisa dibedakan, anggap GPS (100 m) — itu panjang default historis tabel ini.

export interface SegmentLike {
  segment_key?: string | null;
  priority_score?: number | null;
  distance_from_pit_m?: number | null;
  avg_speed_kmh?: number | null;
}

/** True bila baris ini segmen ROADIQ (bukan agregat GPS 100 m). */
export function isRoadiqSegment(s: SegmentLike): boolean {
  if (s.segment_key) return !s.segment_key.startsWith('gps:');
  // Baris lama tanpa segment_key: ROADIQ selalu punya priority_score.
  return s.priority_score != null;
}

/** Panjang segmen sebenarnya (meter): ROADIQ 20 m, GPS 100 m. */
export function segmentLengthM(s: SegmentLike): number {
  return isRoadiqSegment(s) ? 20 : 100;
}

/** Label jarak "X–Y m" dari Pit memakai panjang segmen sebenarnya. */
export function segmentRangeLabel(s: SegmentLike): string {
  const start = Number(s.distance_from_pit_m) || 0;
  const end = start + segmentLengthM(s);
  return `${start.toLocaleString('id-ID')}–${end.toLocaleString('id-ID')} m`;
}

/** Kecepatan rata-rata: "—" bila tidak ada data (jangan tampilkan "null km/jam"). */
export function formatAvgSpeed(v: number | null | undefined): string {
  return v != null ? `${v} km/jam` : '—';
}
