import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getRequestUser, checkCronOrAdmin, isSupabaseConfigured } from '../../../lib/supabase';
import { haversineM } from '../../../lib/gps';
import { classifySegmentUpsertError } from '../../../lib/segment-errors';

// Segmen jalan ala RoadIQ per 100 m di koridor Pit-Jetty.
// Dihitung dari gps_positions: kecepatan rata-rata, jumlah berhenti (speed < 3 km/jam),
// dan jumlah sampel per segmen. GPS SAJA tidak mendeteksi lubang — ini proxy
// prioritas perbaikan jalan (hotspot lambat / banyak berhenti), bukan deteksi lubang.
//
// Auth (B1): bila Supabase terkonfigurasi, GET WAJIB header
// `Authorization: Bearer <access_token>` sesi login (fetchWithAuth).
// GET TIDAK LAGI MENULIS DB (dulu tiap GET meng-upsert road_segments —
// siapa pun bisa memicu tulis tanpa login). Agregasi + upsert pindah ke
// POST di bawah (dipanggil manual/cron/ingest dengan sesi login atau
// Bearer <CRON_SECRET>).
export const dynamic = 'force-dynamic';

type GpsBin = { speeds: number[]; stops: number; n: number };

async function computeGpsSegments(admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>, pit: { lat: number; lng: number }) {
  const { data, error } = await admin.from('gps_positions').select('lat,lng,speed_kmh')
    .order('recorded_at', { ascending: false }).limit(5000);
  if (error) throw new Error(error.message);

  const bins = new Map<number, GpsBin>();
  for (const p of data ?? []) {
    const d = haversineM(pit.lat, pit.lng, Number(p.lat), Number(p.lng));
    const seg = Math.floor(d / 100);
    const b = bins.get(seg) ?? { speeds: [], stops: 0, n: 0 };
    b.speeds.push(Number(p.speed_kmh) || 0);
    if ((Number(p.speed_kmh) || 0) < 3) b.stops++;
    b.n++;
    bins.set(seg, b);
  }
  return Array.from(bins.entries()).map(([seg, b]) => ({
    segment_no: seg + 1,
    distance_from_pit_m: seg * 100,
    avg_speed_kmh: Math.round((b.speeds.reduce((a, x) => a + x, 0) / Math.max(1, b.speeds.length)) * 10) / 10,
    stop_count: b.stops,
    sample_count: b.n,
  })).sort((a, b) => a.segment_no - b.segment_no);
}

// Baca kembali tabel road_segments supaya skor ROADIQ (migrasi 002:
// priority_score, median_anomaly_score, observation_count, confidence,
// geometry, segment_key) ikut terkirim bila kolomnya sudah ada.
// Kalau kolom baru belum ada (error 42703), ulangi select kolom dasar saja.
// Mengembalikan null bila baca gagal karena alasan lain.
async function readStoredSegments(admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>) {
  const fullCols = 'segment_no,distance_from_pit_m,avg_speed_kmh,stop_count,sample_count,computed_at,priority_score,median_anomaly_score,observation_count,confidence,geometry,segment_key';
  const baseCols = 'segment_no,distance_from_pit_m,avg_speed_kmh,stop_count,sample_count,computed_at';
  const full = await admin.from('road_segments').select(fullCols).order('segment_no', { ascending: true });
  if (full.error && full.error.code === '42703') {
    const base = await admin.from('road_segments').select(baseCols).order('segment_no', { ascending: true });
    if (!base.error) return base.data ?? [];
    return null;
  }
  if (!full.error) return full.data ?? [];
  return null;
}

export async function GET(req: Request) {
  const admin = getSupabaseAdmin();
  if (!isSupabaseConfigured || !admin) {
    return NextResponse.json({ configured: false, status: 'not_configured', message: 'GPS belum terhubung — segmen jalan kosong sampai GPS terhubung.', segments: [] });
  }
  const user = await getRequestUser(req);
  if (!user) {
    return NextResponse.json({ configured: true, status: 'unauthorized', message: 'Butuh login: lampirkan token sesi Supabase (Authorization: Bearer <access_token>).', segments: [] }, { status: 401 });
  }
  const { data: settings } = await admin.from('settings').select('pit_lat,pit_lng').eq('id', 1).single();
  const hasGeofence = !!(settings?.pit_lat && settings?.pit_lng);

  // Segmen tersimpan SELALU dibaca dulu — segmen ROADIQ sudah punya
  // geometri GeoJSON + priority_score sendiri dan TIDAK butuh koordinat Pit.
  // "no_geofence" hanya berarti "segmen GPS 100 m belum bisa dihitung",
  // BUKAN "tidak ada segmen sama sekali": segmen ROADIQ tersimpan tetap
  // dikembalikan supaya peta/halaman jalan tidak kosong karenanya.
  const stored = await readStoredSegments(admin);
  if (stored && stored.length > 0) {
    if (!hasGeofence) {
      return NextResponse.json({
        configured: true, status: 'no_geofence',
        message: 'Koordinat Pit belum diisi pengawas di Pengaturan — segmen GPS 100 m belum bisa dihitung. Yang tampil di bawah adalah segmen ROADIQ yang sudah tersimpan (punya geometri + skor sendiri).',
        segments: stored,
      });
    }
    return NextResponse.json({ configured: true, status: 'ok', segments: stored });
  }
  if (!hasGeofence) {
    return NextResponse.json({ configured: true, status: 'no_geofence', message: 'Koordinat Pit belum diisi pengawas di Pengaturan — segmen GPS 100 m belum bisa dihitung, dan belum ada segmen ROADIQ tersimpan.', segments: [] });
  }

  // Read-only: tabel masih kosong, hitung in-memory dari gps_positions
  // TANPA menulis DB.
  try {
    const segments = await computeGpsSegments(admin, { lat: settings.pit_lat, lng: settings.pit_lng });
    return NextResponse.json({ configured: true, status: 'ok', segments });
  } catch (e: any) {
    return NextResponse.json({ status: 'error', message: e?.message ?? 'Gagal menghitung segmen.', segments: [] }, { status: 500 });
  }
}

// POST /api/road-segments — hitung agregat GPS lalu upsert ke road_segments.
// Pengganti tulis-di-GET yang lama. Auth: ADMIN PENGAWAS atau Bearer
// <CRON_SECRET> (checkCronOrAdmin) — PM/checker hanya boleh membaca.
// Key space GPS: segment_key = "gps:<segment_no>" (unik per segmen 100 m),
// terpisah dari key ROADIQ "$tripId:segment:$index" — upsert memakai
// onConflict 'segment_key' (migrasi 002/003), bukan segment_no.
export async function POST(req: Request) {
  const admin = getSupabaseAdmin();
  if (!isSupabaseConfigured || !admin) {
    return NextResponse.json({ configured: false, status: 'not_configured', message: 'GPS belum terhubung — segmen jalan kosong sampai GPS terhubung.', segments: [] });
  }
  // 401 = belum login/tanpa sesi; 403 = sudah login tapi perannya bukan
  // admin_pengawas (pm/checker hanya boleh membaca segmen).
  const auth = await checkCronOrAdmin(req, 'POST /api/road-segments');
  if (!auth.allowed) {
    return NextResponse.json({ configured: true, status: auth.status === 401 ? 'unauthorized' : 'forbidden', message: auth.message, segments: [] }, { status: auth.status });
  }
  const { data: settings } = await admin.from('settings').select('pit_lat,pit_lng').eq('id', 1).single();
  if (!settings?.pit_lat || !settings?.pit_lng) {
    return NextResponse.json({ configured: true, status: 'no_geofence', message: 'Koordinat Pit belum diisi pengawas di Pengaturan — segmen tidak bisa dihitung.', segments: [] });
  }

  let segments;
  try {
    segments = await computeGpsSegments(admin, { lat: settings.pit_lat, lng: settings.pit_lng });
  } catch (e: any) {
    return NextResponse.json({ status: 'error', message: e?.message ?? 'Gagal menghitung segmen.', segments: [] }, { status: 500 });
  }

  // Simpan agregat (upsert per segment_key GPS).
  const now = new Date().toISOString();
  const upsertRows = segments.map((s) => ({
    segment_no: s.segment_no,
    segment_key: `gps:${s.segment_no}`,
    distance_from_pit_m: s.distance_from_pit_m,
    avg_speed_kmh: s.avg_speed_kmh,
    stop_count: s.stop_count,
    sample_count: s.sample_count,
    computed_at: now,
  }));
  const { error } = await admin.from('road_segments').upsert(upsertRows, { onConflict: 'segment_key' });
  if (error) {
    // Degrade gracefully sampai migrasi 002/003 diterapkan — sama seperti
    // POST /api/roadiq-ingest: kolom segment_key belum ada (42703), index
    // segment_key masih partial sehingga ON CONFLICT ditolak (42P10), atau
    // unique(segment_no) global masih ada (23505). Ketiganya dijawab 200 +
    // segments_note yang jujur, BUKAN 500 (lihat lib/segment-errors.ts).
    const note = classifySegmentUpsertError(error);
    if (note) {
      return NextResponse.json({
        configured: true, status: 'ok', segments,
        segments_note: note,
      });
    }
    return NextResponse.json({ status: 'error', message: error.message, segments }, { status: 500 });
  }

  const stored = await readStoredSegments(admin);
  return NextResponse.json({ configured: true, status: 'ok', segments: stored ?? segments });
}
