import { NextResponse } from 'next/server';
import { getSupabaseAdmin, isSupabaseConfigured } from '../../../lib/supabase';
import { haversineM } from '../../../lib/gps';

// Segmen jalan ala RoadIQ per 100 m di koridor Pit-Jetty.
// Dihitung dari gps_positions: kecepatan rata-rata, jumlah berhenti (speed < 3 km/jam),
// dan jumlah sampel per segmen. GPS SAJA tidak mendeteksi lubang — ini proxy
// prioritas perbaikan jalan (hotspot lambat / banyak berhenti), bukan deteksi lubang.
export const dynamic = 'force-dynamic';

export async function GET() {
  const admin = getSupabaseAdmin();
  if (!isSupabaseConfigured || !admin) {
    return NextResponse.json({ configured: false, status: 'not_configured', message: 'GPS belum terhubung — segmen jalan kosong sampai GPS terhubung.', segments: [] });
  }
  const { data: settings } = await admin.from('settings').select('pit_lat,pit_lng').eq('id', 1).single();
  if (!settings?.pit_lat || !settings?.pit_lng) {
    return NextResponse.json({ configured: true, status: 'no_geofence', message: 'Koordinat Pit belum diisi pengawas di Pengaturan — segmen tidak bisa dihitung.', segments: [] });
  }
  const { data, error } = await admin.from('gps_positions').select('lat,lng,speed_kmh')
    .order('recorded_at', { ascending: false }).limit(5000);
  if (error) return NextResponse.json({ status: 'error', message: error.message, segments: [] }, { status: 500 });

  const bins = new Map<number, { speeds: number[]; stops: number; n: number }>();
  for (const p of data ?? []) {
    const d = haversineM(settings.pit_lat, settings.pit_lng, Number(p.lat), Number(p.lng));
    const seg = Math.floor(d / 100);
    const b = bins.get(seg) ?? { speeds: [], stops: 0, n: 0 };
    b.speeds.push(Number(p.speed_kmh) || 0);
    if ((Number(p.speed_kmh) || 0) < 3) b.stops++;
    b.n++;
    bins.set(seg, b);
  }
  const segments = Array.from(bins.entries()).map(([seg, b]) => ({
    segment_no: seg + 1,
    distance_from_pit_m: seg * 100,
    avg_speed_kmh: Math.round((b.speeds.reduce((a, x) => a + x, 0) / Math.max(1, b.speeds.length)) * 10) / 10,
    stop_count: b.stops,
    sample_count: b.n,
  })).sort((a, b) => a.segment_no - b.segment_no);

  // Simpan agregat (upsert) supaya dashboard bisa baca tanpa hitung ulang.
  for (const s of segments) {
    await admin.from('road_segments').upsert({
      segment_no: s.segment_no, distance_from_pit_m: s.distance_from_pit_m,
      avg_speed_kmh: s.avg_speed_kmh, stop_count: s.stop_count, sample_count: s.sample_count,
    }, { onConflict: 'segment_no' });
  }

  // Baca kembali tabel road_segments supaya skor ROADIQ (migrasi 002:
  // priority_score, median_anomaly_score, observation_count, confidence,
  // geometry, segment_key) ikut terkirim bila kolomnya sudah ada.
  // Kalau kolom baru belum ada (error 42703), ulangi select kolom dasar saja.
  const fullCols = 'segment_no,distance_from_pit_m,avg_speed_kmh,stop_count,sample_count,computed_at,priority_score,median_anomaly_score,observation_count,confidence,geometry,segment_key';
  const baseCols = 'segment_no,distance_from_pit_m,avg_speed_kmh,stop_count,sample_count,computed_at';
  let stored: any[] | null = null;
  const full = await admin.from('road_segments').select(fullCols).order('segment_no', { ascending: true });
  if (full.error && full.error.code === '42703') {
    const base = await admin.from('road_segments').select(baseCols).order('segment_no', { ascending: true });
    if (!base.error) stored = base.data ?? [];
  } else if (!full.error) {
    stored = full.data ?? [];
  }
  // Kalau baca ulang gagal karena alasan lain, kembalikan agregat yang baru dihitung.
  return NextResponse.json({ configured: true, status: 'ok', segments: stored ?? segments });
}
