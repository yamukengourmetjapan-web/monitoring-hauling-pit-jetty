import { NextResponse } from 'next/server';
import { getSupabaseAdmin, isSupabaseConfigured } from '../../../lib/supabase';
import { secretsEqual } from '../../../lib/secret-compare';

// Endpoint ingest ROADIQ (APK ROADIQ kirim lokasi + analisis segmen jalan).
// POST /api/roadiq-ingest
// Auth: header X-ROADIQ-KEY harus sama dengan env ROADIQ_INGEST_KEY.
// Body: { device_id, dt_code?, trip_id?, samples?: [...], segments?: [...] }
// Lihat docs/ROADIQ_INGEST.md untuk kontrak lengkap.
export const dynamic = 'force-dynamic';

// Batas ukuran batch per request (tolak lebih dari ini dengan 400).
const MAX_SAMPLES = 2000;
const MAX_SEGMENTS = 500;
// Batas ukuran BODY request (3c): 2 MB. Diperiksa SEBELUM req.json() dari
// header Content-Length (bila ada) dan dari panjang byte body yang dibaca.
// Tanpa ini, satu request JSON raksasa bisa membuat server OOM sebelum
// validasi batch sempat jalan. Angka 2 MB: batch maksimum yang sah
// (2.000 samples + 500 segmen dengan polyline wajar) hanya ~300–500 KB,
// jadi 2 MB memberi ruang 4x lipat untuk trip panjang tanpa mengizinkan
// JSONB bloat. Lebih besar dari itu -> 413, APK harus pecah jadi beberapa
// request (ROADIQ sudah mengirim per 30 menit, batch kecil).
const MAX_BODY_BYTES = 2 * 1024 * 1024;
// Batas titik per polyline segmen (3c): 1.000 titik. Satu segmen ROADIQ
// ~20–100 m; pada 1 Hz dan 40 km/jam itu ~9 titik per 100 m — 1.000 titik
// mencakup segmen sampai ~11 km, jauh di atas trip Pit–Jetty yang wajar,
// tapi mencegah satu segmen membawa puluhan ribu titik ke kolom JSONB
// geometry. Lebih dari itu -> 400, APK harus menyederhanakan polyline
// (mis. Douglas-Peucker) atau memecah segmen.
const MAX_POLYLINE_POINTS = 1000;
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

// Turunkan segment_no (int) dari segment_id.
// ID segmen ROADIQ asli berbentuk "$tripId:segment:$segmentIndex" dengan
// tripId UUID, contoh "723fce58-6b80-4602-a500-3081596b0c53:segment:18".
// Angka PERTAMA string itu (723, dari UUID) BUKAN nomor segmen — dulu
// semua segmen satu trip jadi segment_no 723 dan bentrok di constraint
// unique(segment_no) -> ON CONFLICT error -> HTTP 500. Urutan sekarang:
//  1. Angka SETELAH "segment:" — "…:segment:18" -> 18, "seg-12" -> 12
//     (diambil kelompok angka TERAKHIR bila tidak ada awalan "segment:").
//  2. Kalau segment_id ada tapi tidak mengandung angka -> hash stabil
//     (FNV-1a) dari segment_id, modulo 1.000.000 + 1.
//  3. Kalau segment_id tidak ada -> urutan segmen di request (mulai 1).
// segment_no TIDAK lagi identitas segmen: identitasnya segment_key
// (segment_id asli, unique — migrasi 002). segment_no boleh sama antar
// trip (mis. dua trip sama-sama punya segmen 18) karena sejak migrasi 003
// unique(segment_no) global diganti partial unique index yang hanya
// berlaku untuk baris GPS (segment_key IS NULL). Nilai dijaga dalam
// int32 Postgres (<= 2.147.483.647); kalau melebihi, dipotong modulo.
const INT32_MAX = 2147483647;
function deriveSegmentNo(segmentId: string | null, index: number): number {
  if (segmentId) {
    const afterSegment = segmentId.match(/segment:(\d+)/);
    const groups = segmentId.match(/\d+/g);
    const raw = afterSegment?.[1] ?? (groups ? groups[groups.length - 1] : undefined);
    if (raw !== undefined) {
      const n = parseInt(raw, 10);
      if (Number.isSafeInteger(n) && n > 0) {
        if (n <= INT32_MAX) return n;
        return (n % 1000000000) + 1; // overflow int32 -> potong, tetap > 0
      }
      if (n === 0) return 0; // indeks segmen 0 sah (segmen pertama trip)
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
  // Perbandingan dalam waktu konstan (3a): JANGAN `providedKey !== expectedKey`
  // — timing attack membocorkan awalan key. secretsEqual meng-hash kedua
  // sisi dengan SHA-256 dulu (panjang selalu sama), lalu membandingkan
  // digest tanpa early-exit; key dengan panjang berbeda tidak crash.
  if (!providedKey || !(await secretsEqual(providedKey, expectedKey))) {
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

  // ---------- 2. Parse body (dengan batas ukuran 3c) ----------
  // Tolak cepat dari Content-Length bila ada — tanpa membaca body sama sekali.
  const contentLength = req.headers.get('content-length');
  if (contentLength !== null) {
    const n = Number(contentLength);
    if (Number.isFinite(n) && n > MAX_BODY_BYTES) {
      return NextResponse.json(
        { ok: false, message: `Body request melebihi batas ${MAX_BODY_BYTES / (1024 * 1024)} MB — pecah menjadi beberapa request yang lebih kecil` },
        { status: 413 },
      );
    }
  }
  let body: unknown;
  try {
    // Baca sebagai teks dulu supaya panjang byte bisa diperiksa BILA header
    // Content-Length tidak dikirim (chunked): req.json() tidak memberi
    // kesempatan memeriksa ukuran sebelum seluruh body diparse.
    const text = await req.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json(
        { ok: false, message: `Body request melebihi batas ${MAX_BODY_BYTES / (1024 * 1024)} MB — pecah menjadi beberapa request yang lebih kecil` },
        { status: 413 },
      );
    }
    body = JSON.parse(text);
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
      // Batas titik per polyline (3c): cegah JSONB bloat dari satu segmen
      // yang membawa puluhan ribu titik. 1.000 titik sudah jauh di atas
      // segmen Pit–Jetty yang wajar (~20–100 m).
      if ((g.polyline as unknown[]).length > MAX_POLYLINE_POINTS) {
        return NextResponse.json(
          { ok: false, message: `segments[${i}].polyline melebihi batas ${MAX_POLYLINE_POINTS} titik — sederhanakan polyline (mis. Douglas-Peucker) atau pecah segmen` },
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
      // Upsert berdasarkan segment_key (identitas ROADIQ; index unique
      // BIASA sejak migrasi 003 — partial index dari 002 tidak bisa
      // dipakai ON CONFLICT dan membuat upsert gagal 42P10).
      // Dua key space berbagi tabel ini: segmen ROADIQ (~20 m, key "$tripId:segment:$index") dan segmen GPS
      // (100 m, key "gps:<n>" dari POST /api/road-segments). segment_no
      // boleh sama antar trip, jadi onConflict segment_no di sini salah.
      // Dedup dulu di dalam satu request: upsert Postgres gagal bila
      // dua baris dalam satu statement berebut key yang sama.
      const byKey = new Map<string, (typeof upsertRows)[number]>();
      const noKey: (typeof upsertRows)[number][] = [];
      for (const r of upsertRows) {
        if (r.segment_key) byKey.set(r.segment_key, r);
        else if (!noKey.some((x) => x.segment_no === r.segment_no)) noKey.push(r);
      }
      const deduped = [...Array.from(byKey.values()), ...noKey];
      const { error } = await admin
        .from('road_segments')
        .upsert(deduped, { onConflict: 'segment_key' });
      if (error) throw error;
      savedSegments = deduped.length;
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
      } else if (
        code === '23505' &&
        (msg.includes('road_segments_segment_no_key') || msg.includes('segment_no'))
      ) {
        // Migrasi 003 belum diterapkan: unique(segment_no) global masih
        // ada, jadi segment_no ROADIQ bentrok dengan segmen GPS / trip
        // lain. Samples sudah tersimpan; segmen ditahan sampai 003 jalan.
        segmentsNote =
          'migrasi 003 belum diterapkan (segment_no masih unique global — segmen ROADIQ bentrok)';
      } else if (
        code === '42P10' ||
        msg.includes('no unique or exclusion constraint matching the on conflict specification')
      ) {
        // Migrasi 003 belum diterapkan: index segment_key masih partial
        // (dari 002) sehingga ON CONFLICT (segment_key) ditolak Postgres.
        // Samples sudah tersimpan; segmen ditahan sampai 003 jalan.
        segmentsNote =
          'migrasi 003 belum diterapkan (index segment_key belum cocok untuk upsert)';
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
