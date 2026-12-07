import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getRequestUser, isSupabaseConfigured } from '../../../lib/supabase';
import { todayWIBISO } from '../../../lib/constants';
import { isValidDateISO } from '../../../lib/validation';

// Posisi terakhir tiap DT + jejak rute hari ini.
// GET /api/gps-positions            -> posisi terakhir per IMEI/DT
// GET /api/gps-positions?imei=X&date=YYYY-MM-DD -> jejak rute DT itu pada tanggal tersebut
// Auth (B1): bila Supabase terkonfigurasi, WAJIB header
// `Authorization: Bearer <access_token>` dari sesi login Supabase
// (client melampirkannya via fetchWithAuth di lib/supabase.ts) —
// tanpa/invalid token -> 401. Posisi GPS adalah data operasional internal,
// sebelumnya terbuka untuk siapa pun tanpa login. Mode demo (Supabase
// belum dikonfigurasi) tetap tanpa auth karena tidak ada data nyata.
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const imei = url.searchParams.get('imei');
  const date = url.searchParams.get('date') ?? todayWIBISO();
  const admin = getSupabaseAdmin();

  if (!isSupabaseConfigured || !admin) {
    return NextResponse.json({ configured: false, status: 'not_configured', message: 'GPS belum terhubung: Supabase / GPS_API_KEY belum dikonfigurasi. Tidak ada posisi yang ditampilkan (tidak mengarang).', positions: [], route: [] });
  }

  // Validasi format tanggal SEBELUM auth dan SEBELUM dipakai membangun
  // jendela query: 'invalid' dulu lolos jadi NaN-NaN-NaN lalu error 500
  // dari DB. Hanya tanggal yang eksplisit dikirim yang divalidasi;
  // default todayWIBISO() selalu valid. Berlaku untuk
  // ?imei=...&date=... maupun tanpa imei (parameter date tetap dibaca
  // konsisten). Diletakkan sebelum cek login supaya date=invalid selalu
  // dijawab 400 (bukan 401), dan tidak bergantung pada sesi.
  const dateParam = url.searchParams.get('date');
  if (dateParam !== null && !isValidDateISO(dateParam)) {
    return NextResponse.json({ configured: true, status: 'error', message: `Parameter date tidak valid: "${dateParam}". Pakai format YYYY-MM-DD dengan tanggal kalender yang benar, mis. 2026-12-07.`, positions: [], route: [] }, { status: 400 });
  }

  const user = await getRequestUser(req);
  if (!user) {
    return NextResponse.json({ configured: true, status: 'unauthorized', message: 'Butuh login: lampirkan token sesi Supabase (Authorization: Bearer <access_token>). Login ulang di dashboard bila sesi kedaluwarsa.', positions: [], route: [] }, { status: 401 });
  }

  if (imei) {
    // Jendela harian dalam WIB (+07:00), bukan UTC — tanggal "hari ini"
    // 00:00–06:59 WIB sebelumnya jatuh ke hari UTC sebelumnya.
    // Batas akhir hari = < 00:00:00 hari BERIKUT (bukan <= 23:59:59):
    // detik 23:59:59.xxx sebelumnya terlewat oleh .lt(...T23:59:59).
    // Hitung hari berikut dari komponen kalender (aritmetika UTC supaya
    // tidak bergantung zona lokal mesin).
    const parts = date.split('-').map(Number);
    const nextDay = new Date(Date.UTC(parts[0], (parts[1] ?? 1) - 1, (parts[2] ?? 1) + 1));
    const nextISO = `${nextDay.getUTCFullYear()}-${String(nextDay.getUTCMonth() + 1).padStart(2, '0')}-${String(nextDay.getUTCDate()).padStart(2, '0')}`;
    const { data, error } = await admin.from('gps_positions').select('*')
      .eq('imei', imei).gte('recorded_at', `${date}T00:00:00+07:00`).lt('recorded_at', `${nextISO}T00:00:00+07:00`)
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
