import { NextResponse } from 'next/server';
import { getSupabaseAdmin, isSupabaseConfigured } from '../../../lib/supabase';

// Posisi terakhir tiap DT + jejak rute hari ini.
// GET /api/gps-positions            -> posisi terakhir per IMEI/DT
// GET /api/gps-positions?imei=X&date=YYYY-MM-DD -> jejak rute DT itu pada tanggal tersebut
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const imei = url.searchParams.get('imei');
  const date = url.searchParams.get('date') ?? new Date().toISOString().slice(0, 10);
  const admin = getSupabaseAdmin();

  if (!isSupabaseConfigured || !admin) {
    return NextResponse.json({ configured: false, status: 'not_configured', message: 'GPS belum terhubung: Supabase / GPS_API_KEY belum dikonfigurasi. Tidak ada posisi yang ditampilkan (tidak mengarang).', positions: [], route: [] });
  }

  if (imei) {
    const { data, error } = await admin.from('gps_positions').select('*')
      .eq('imei', imei).gte('recorded_at', `${date}T00:00:00Z`).lt('recorded_at', `${date}T23:59:59Z`)
      .order('recorded_at', { ascending: true }).limit(2000);
    if (error) return NextResponse.json({ configured: true, status: 'error', message: error.message, positions: [], route: [] }, { status: 500 });
    return NextResponse.json({ configured: true, status: 'ok', positions: [], route: data ?? [] });
  }

  // Posisi terakhir per IMEI: ambil 200 posisi terbaru lalu kelompokkan.
  const { data, error } = await admin.from('gps_positions').select('*')
    .order('recorded_at', { ascending: false }).limit(500);
  if (error) return NextResponse.json({ configured: true, status: 'error', message: error.message, positions: [], route: [] }, { status: 500 });
  const seen = new Map<string, any>();
  for (const p of data ?? []) if (!seen.has(p.imei)) seen.set(p.imei, p);
  return NextResponse.json({ configured: true, status: 'ok', positions: Array.from(seen.values()), route: [] });
}
