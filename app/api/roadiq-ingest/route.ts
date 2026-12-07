import { NextResponse } from 'next/server';
import { getSupabaseAdmin, isSupabaseConfigured } from '../../../lib/supabase';

// Endpoint ingest ROADIQ (APK ROADIQ kirim lokasi + analisis segmen jalan).
// POST /api/roadiq-ingest
// Auth: header X-ROADIQ-KEY harus sama dengan env ROADIQ_INGEST_KEY.
// Body: { device_id, dt_code?, trip_id?, samples?: [...], segments?: [...] }
// Lihat docs/ROADIQ_INGEST.md untuk kontrak lengkap.
export const dynamic = 'force-dynamic';

// Batas ukuran batch per request (tolak lebih dari ini dengan 400).
const MAX_SAMPLES = 2000;
const MAX_SEGMENTS = 500;
// Ukuran batch insert ke Supabase (sekali insert jangan terlalu besar).
const INSERT_BATCH = 500;

type SampleInput = {
  lat?: unknown;
  lng?: unknown;
  speed_kmh?: unknown;
  recorded_at?: unknown;
  accuracy_m?: unknown;
  bearing?: unknown;
};

type SegmentInput = {
  segment_id?: unknown;
  polyline?: unknown;
  priority_score?: unknown;
  median_anomaly_score?: unknown;
  observation_count?: unknown;
  confidence?: unknown;
};

// Jarak garis lurus (meter) antara dua titik lat/lng — rumus haversine.
function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = 6371000; // jari-jari bumi (meter)
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * r * Math.asin(Math.sqrt(a));
}

// Hash sederhana yang stabil (FNV-1a 32-bit) dari sebuah string.
// Dipakai hanya sebagai fallback penurun segment_no bila segment_id
// tidak mengandung angka sama sekali — hasil sama untuk input yang sama.
function stableHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return Math.abs(h);
}

// Turunkan segment_no (int, unique di tabel road_segments) dari segment_id.
// Urutan prioritas:
//  1. Angka di dalam segment_id, contoh "seg-12" -> 12.
//  2. Kalau segment_id ada tapi tidak mengandung angka -> hash stabil
//     dari segment_id, modulo 1.000.000 + 1 (tetap dalam int, > 0).
//  3. Kalau segment_id tidak ada -> urutan segmen di request (mulai 1).
function deriveSegmentNo(segmentId: string | null, index: number): number {
  if (segmentId) {
    const m = segmentId.match(/\d+/);
    if (m) {
      const n = parseInt(m[0], 10);
      if (Number.isSafeInteger(n) && n > 0) return n;
    }
    return (stableHash(segmentId) % 1000000) + 1;
  }
  return index + 1;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export async function POST(req: Request) {
  // ---------- 1. Auth ----------
  const expectedKey = process.env.ROADIQ_INGEST_KEY;
  if (!expectedKey) {
    return NextResponse.json(
      { ok: false, message: 'ROADIQ_INGEST_KEY belum dikonfigurasi di server' },
      { status: 503 },
    );
  }
  const providedKey = req.headers.get('x-roadiq-key');
  if (!providedKey || providedKey !== expectedKey) {
    return NextResponse.json(
      { ok: false, message: 'X-ROADIQ-KEY salah atau tidak ada' },
      { status: 401 },
    );
  }

  const admin = getSupabaseAdmin();
  if (!isSupabaseConfigured || !admin) {
    return NextResponse.json(
      {
        configured: false,
        ok: false,
        message: 'Supabase belum dikonfigurasi di server (URL / SERVICE_ROLE_KEY).',
      },
      { status: 503 },
    );
  }

  // ---------- 2. Parse body ----------
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: 'Body bukan JSON yang valid' },
      { status: 400 },
    );
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json(
      { ok: false, message: 'Body harus berupa objek JSON' },
      { status: 400 },
    );
  }
  const b = body as Record<string, unknown>;

  // ---------- 3. Validasi field utama ----------
  const deviceId = b.device_id;
  if (typeof deviceId !== 'string' || deviceId.trim() === '') {
    return NextResponse.json(
      { ok: false, message: 'Field device_id wajib diisi (string, tidak boleh kosong)' },
      { status: 400 },
    );
  }
  const dtCode =
    typeof b.dt_code === 'string' && b.dt_code.trim() !== '' ? b.dt_code.trim() : null;
  // trip_id diterima tapi belum disimpan: tabel gps_positions tidak punya kolom trip_id.
  if (b.trip_id !== undefined && b.trip_id !== null && typeof b.trip_id !== 'string') {
    return NextResponse.json(
      { ok: false, message: 'Field trip_id harus berupa string bila diisi' },
      { status: 400 },
    );
  }

  const samplesRaw = b.samples;
  const segmentsRaw = b.segments;
  if (samplesRaw !== undefined && !Array.isArray(samplesRaw)) {
    return NextResponse.json(
      { ok: false, message: 'Field samples harus berupa array bila diisi' },
      { status: 400 },
    );
  }
  if (segmentsRaw !== undefined && !Array.isArray(segmentsRaw)) {
    return NextResponse.json(
      { ok: false, message: 'Field segments harus berupa array bila diisi' },
      { status: 400 },
    );
  }
  const samples: unknown[] = (samplesRaw as unknown[]) ?? [];
  const segments: unknown[] = (segmentsRaw as unknown[]) ?? [];
  if (samples.length === 0 && segments.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        message: 'Request harus berisi samples atau segments (keduanya kosong/tidak ada)',
      },
      { status: 400 },
    );
  }
  if (samples.length > MAX_SAMPLES) {
    return NextResponse.json(
      {
        ok: false,
        message: `Jumlah samples melebihi batas: ${samples.length} > ${MAX_SAMPLES} per request`,
      },
      { status: 400 },
    );
  }
  if (segments.length > MAX_SEGMENTS) {
    return NextResponse.json(
      {
        ok: false,
        message: `Jumlah segments melebihi batas: ${segments.length} > ${MAX_SEGMENTS} per request`,
      },
      { status: 400 },
    );
  }

  // ---------- 4. Validasi samples ----------
  type PositionRow = {
    imei: string;
    dt_code: string | null;
    lat: number;
    lng: number;
    speed_kmh: number;
    course: number | null;
    recorded_at: string;
  };
  const positionRows: PositionRow[] = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] as SampleInput;
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      return NextResponse.json(
        { ok: false, message: `samples[${i}]: harus berupa objek` },
        { status: 400 },
      );
    }
    if (!isFiniteNumber(s.lat) || s.lat < -90 || s.lat > 90) {
      return NextResponse.json(
        { ok: false, message: `samples[${i}].lat tidak valid (harus angka -90..90)` },
        { status: 400 },
      );
    }
    if (!isFiniteNumber(s.lng) || s.lng < -180 || s.lng > 180) {
      return NextResponse.json(
        { ok: false, message: `samples[${i}].lng tidak valid (harus angka -180..180)` },
        { status: 400 },
      );
    }
    if (typeof s.recorded_at !== 'string' || Number.isNaN(Date.parse(s.recorded_at))) {
      return NextResponse.json(
        {
          ok: false,
          message: `samples[${i}].recorded_at tidak valid (harus string tanggal ISO, contoh 2026-12-07T08:00:00Z)`,
        },
        { status: 400 },
      );
    }
    if (s.speed_kmh !== undefined && s.speed_kmh !== null && !isFiniteNumber(s.speed_kmh)) {
      return NextResponse.json(
        { ok: false, message: `samples[${i}].speed_kmh tidak valid (harus angka bila diisi)` },
        { status: 400 },
      );
    }
    if (s.bearing !== undefined && s.bearing !== null && !isFiniteNumber(s.bearing)) {
      return NextResponse.json(
        { ok: false, message: `samples[${i}].bearing tidak valid (harus angka bila diisi)` },
        { status: 400 },
      );
    }
    positionRows.push({
      imei: deviceId.trim(),
      dt_code: dtCode,
      lat: s.lat,
      lng: s.lng,
      speed_kmh: isFiniteNumber(s.speed_kmh) ? s.speed_kmh : 0,
      // course = bearing dibulatkan ke int; null kalau tidak ada.
      course: isFiniteNumber(s.bearing) ? Math.round(s.bearing) : null,
      recorded_at: new Date(s.recorded_at).toISOString(),
    });
  }

  // ---------- 5. Validasi segments ----------
  type SegmentRow = {
    segment_no: number;
    segment_key: string | null;
    distance_from_pit_m: number;
    priority_score: number;
    median_anomaly_score: number | null;
    observation_count: number;
    confidence: string | null;
    geometry: { type: 'LineString'; coordinates: [number, number][] } | null;
  };
  const segmentRows: SegmentRow[] = [];
  for (let i = 0; i < segments.length; i++) {
    const g = segments[i] as SegmentInput;
    if (!g || typeof g !== 'object' || Array.isArray(g)) {
      return NextResponse.json(
        { ok: false, message: `segments[${i}]: harus berupa objek` },
        { status: 400 },
      );
    }
    if (!isFiniteNumber(g.priority_score)) {
      return NextResponse.json(
        {
          ok: false,
          message: `segments[${i}].priority_score wajib diisi (angka)`,
        },
        { status: 400 },
      );
    }
    if (
      g.median_anomaly_score !== undefined &&
      g.median_anomaly_score !== null &&
      !isFiniteNumber(g.median_anomaly_score)
    ) {
      return NextResponse.json(
        {
          ok: false,
          message: `segments[${i}].median_anomaly_score tidak valid (harus angka bila diisi)`,
        },
        { status: 400 },
      );
    }
    if (
      g.observation_count !== undefined &&
      g.observation_count !== null &&
      !isFiniteNumber(g.observation_count)
    ) {
      return NextResponse.json(
        {
          ok: false,
          message: `segments[${i}].observation_count tidak valid (harus angka bila diisi)`,
        },
        { status: 400 },
      );
    }
    if (
      g.confidence !== undefined &&
      g.confidence !== null &&
      typeof g.confidence !== 'string'
    ) {
      return NextResponse.json(
        { ok: false, message: `segments[${i}].confidence tidak valid (harus string bila diisi)` },
        { status: 400 },
      );
    }
    const segmentId =
      typeof g.segment_id === 'string' && g.segment_id.trim() !== ''
        ? g.segment_id.trim()
        : null;
    if (g.segment_id !== undefined && g.segment_id !== null && segmentId === null) {
      return NextResponse.json(
        { ok: false, message: `segments[${i}].segment_id tidak valid (harus string bila diisi)` },
        { status: 400 },
      );
    }

    // Polyline: [[lat, lng], ...] — opsional; bila ada, tiap titik harus valid.
    let geometry: SegmentRow['geometry'] = null;
    let firstPoint: [number, number] | null = null;
    if (g.polyline !== undefined && g.polyline !== null) {
      if (!Array.isArray(g.polyline)) {
        return NextResponse.json(
          { ok: false, message: `segments[${i}].polyline harus berupa array bila diisi` },
          { status: 400 },
        );
      }
      const coords: [number, number][] = [];
      for (let j = 0; j < (g.polyline as unknown[]).length; j++) {
        const pt = (g.polyline as unknown[])[j];
        if (
          !Array.isArray(pt) ||
          pt.length < 2 ||
          !isFiniteNumber(pt[0]) ||
          !isFiniteNumber(pt[1]) ||
          pt[0] < -90 ||
          pt[0] > 90 ||
          pt[1] < -180 ||
          pt[1] > 180
        ) {
          return NextResponse.json(
            {
              ok: false,
              message: `segments[${i}].polyline[${j}] tidak valid (harus [lat, lng] dengan angka yang sah)`,
            },
            { status: 400 },
          );
        }
        if (j === 0) firstPoint = [pt[0], pt[1]];
        // GeoJSON memakai urutan [lng, lat].
        coords.push([pt[1], pt[0]]);
      }
      if (coords.length > 0) geometry = { type: 'LineString', coordinates: coords };
    }

    segmentRows.push({
      segment_no: deriveSegmentNo(segmentId, i),
      segment_key: segmentId,
      // distance_from_pit_m diisi nanti setelah koordinat Pit dibaca;
      // sementara 0 (dipakai apa adanya bila Pit tidak tersedia).
      distance_from_pit_m: 0,
      priority_score: g.priority_score,
      median_anomaly_score: isFiniteNumber(g.median_anomaly_score)
        ? g.median_anomaly_score
        : null,
      observation_count: isFiniteNumber(g.observation_count)
        ? Math.round(g.observation_count)
        : 0,
      confidence:
        typeof g.confidence === 'string' && g.confidence.trim() !== ''
          ? g.confidence.trim()
          : null,
      geometry,
      // Disimpan sementara di objek untuk hitung jarak (dihapus sebelum upsert).
      _firstPoint: firstPoint,
    } as SegmentRow & { _firstPoint: [number, number] | null });
  }

  // ---------- 6. Simpan samples ke gps_positions (insert batch) ----------
  let savedPositions = 0;
  for (let i = 0; i < positionRows.length; i += INSERT_BATCH) {
    const batch = positionRows.slice(i, i + INSERT_BATCH);
    const { error } = await admin.from('gps_positions').insert(batch);
    if (error) {
      return NextResponse.json(
        {
          ok: false,
          message: `Gagal menyimpan gps_positions: ${error.message}`,
          saved_positions: savedPositions,
        },
        { status: 500 },
      );
    }
    savedPositions += batch.length;
  }

  // ---------- 7. Simpan segments ke road_segments (upsert) ----------
  let savedSegments = 0;
  let segmentsNote: string | undefined;
  if (segmentRows.length > 0) {
    // Baca koordinat Pit dari settings (id=1). Kalau tidak ada, jarak = 0.
    let pit: { lat: number; lng: number } | null = null;
    const { data: settingsRow } = await admin
      .from('settings')
      .select('pit_lat, pit_lng')
      .eq('id', 1)
      .maybeSingle();
    if (
      settingsRow &&
      isFiniteNumber(settingsRow.pit_lat) &&
      isFiniteNumber(settingsRow.pit_lng)
    ) {
      pit = { lat: settingsRow.pit_lat, lng: settingsRow.pit_lng };
    }

    const upsertRows = segmentRows.map((row) => {
      const r = row as SegmentRow & { _firstPoint: [number, number] | null };
      const distance =
        pit && r._firstPoint
          ? Math.round(haversineMeters(pit.lat, pit.lng, r._firstPoint[0], r._firstPoint[1]))
          : 0;
      return {
        segment_no: r.segment_no,
        segment_key: r.segment_key,
        distance_from_pit_m: distance,
        priority_score: r.priority_score,
        median_anomaly_score: r.median_anomaly_score,
        observation_count: r.observation_count,
        // sample_count di skema lama = jumlah sampel segmen; samakan dengan observation_count.
        sample_count: r.observation_count,
        confidence: r.confidence,
        geometry: r.geometry,
        computed_at: new Date().toISOString(),
      };
    });

    try {
      const { error } = await admin
        .from('road_segments')
        .upsert(upsertRows, { onConflict: 'segment_no' });
      if (error) throw error;
      savedSegments = upsertRows.length;
    } catch (err) {
      // TAHAN TERHADAP MIGRASI YANG BELUM DITERAPKAN:
      // kolom baru (priority_score dkk) hanya ada setelah migrasi 002.
      // Kalau upsert gagal karena kolom belum ada (Postgres 42703
      // undefined_column atau pesan sejenis), JANGAN 500 — samples
      // sudah tersimpan, laporkan segments_note dan tetap jawab 200.
      const code = (err as { code?: string })?.code ?? '';
      const msg = ((err as { message?: string })?.message ?? '').toLowerCase();
      const isMissingColumn =
        code === '42703' ||
        msg.includes('undefined_column') ||
        (msg.includes('column') && msg.includes('does not exist'));
      if (isMissingColumn) {
        segmentsNote = 'migrasi 002 belum diterapkan';
      } else {
        return NextResponse.json(
          {
            ok: false,
            message: `Gagal menyimpan road_segments: ${(err as { message?: string })?.message ?? String(err)}`,
            saved_positions: savedPositions,
            saved_segments: 0,
          },
          { status: 500 },
        );
      }
    }
  }

  // ---------- 8. Sukses ----------
  return NextResponse.json({
    ok: true,
    saved_positions: savedPositions,
    saved_segments: savedSegments,
    ...(segmentsNote ? { segments_note: segmentsNote } : {}),
  });
}
