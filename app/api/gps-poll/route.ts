import { NextResponse } from 'next/server';
import { getSupabaseAdmin, isCronOrAdmin } from '../../../lib/supabase';
import { parseLocationsPayload, zoneForPosition, type GpsRawPosition } from '../../../lib/gps';
import { SPEED_LIMITS, OVERSPEED_MIN_SECONDS } from '../../../lib/constants';

// Polling GPS gpsserver.id — dijadwalkan dari luar/manual (cron eksternal
// tiap menit, atau tombol "Poll GPS sekarang" di Pengaturan) — BUKAN dari
// halaman dashboard (dashboard hanya membaca status terakhir, lihat app/page.tsx).
// Auth: header Authorization: Bearer <CRON_SECRET> (cron resmi) ATAU sesi
// login ADMIN PENGAWAS (tombol manual di Pengaturan). PM/checker hanya boleh
// membaca — pemicu tulis ini ditolak untuk mereka (isCronOrAdmin).
// WAJIB isi CRON_SECRET di Netlify > Site settings > Environment variables,
// kalau tidak cron tiap menit akan 401.
// Tanpa GPS_API_KEY -> status "not_configured", TIDAK mengarang data posisi.
export const dynamic = 'force-dynamic';

async function logPoll(status: string, positions: number, overspeed: number, message: string) {
  const admin = getSupabaseAdmin();
  if (!admin) return;
  await admin.from('poll_log').insert({ status, positions_saved: positions, overspeed_detected: overspeed, message });
}

export async function GET(req: Request) {
  // ---------- 0. Auth ----------
  // Pemicu tulis: hanya CRON_SECRET atau Admin Pengawas (isCronOrAdmin).
  // PM/checker -> 403 (mereka hanya boleh membaca posisi/segmen/PDF).
  if (!(await isCronOrAdmin(req))) {
    return NextResponse.json(
      {
        status: 'unauthorized',
        positions_saved: 0,
        overspeed_detected: 0,
        message:
          'Tidak diizinkan: /api/gps-poll hanya boleh dipicu cron resmi (Bearer <CRON_SECRET>) atau Admin Pengawas (tombol manual di Pengaturan). PM/checker hanya boleh membaca.',
      },
      { status: 401 },
    );
  }

  const started = new Date().toISOString();
  const apiKey = process.env.GPS_API_KEY;
  const baseUrl = process.env.GPS_API_BASE_URL || 'https://gpsserver.id/api/api.php';
  const admin = getSupabaseAdmin();
  const url = new URL(req.url);
  const routeImei = url.searchParams.get('route'); // ?route=IMEI&from=YYYY-MM-DD HH:mm&to=...

  if (!apiKey) {
    await logPoll('not_configured', 0, 0, 'GPS_API_KEY belum diisi di environment variable (Netlify).');
    return NextResponse.json({ status: 'not_configured', positions_saved: 0, overspeed_detected: 0, message: 'GPS belum terhubung: GPS_API_KEY belum diisi. Isi di Netlify > Site settings > Environment variables, lalu redeploy.', checked_at: started });
  }
  if (!admin) {
    return NextResponse.json({ status: 'error', positions_saved: 0, overspeed_detected: 0, message: 'Supabase belum dikonfigurasi (SUPABASE_SERVICE_ROLE_KEY kosong) sehingga posisi tidak bisa disimpan.', checked_at: started }, { status: 500 });
  }

  try {
    // --- 1) Posisi terakhir semua objek ---
    const locUrl = `${baseUrl}?api=user&ver=1.0&key=${encodeURIComponent(apiKey)}&cmd=OBJECT_GET_LOCATIONS,*`;
    const locRes = await fetch(locUrl, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (!locRes.ok) throw new Error(`gpsserver.id menjawab HTTP ${locRes.status}`);
    const positions: GpsRawPosition[] = parseLocationsPayload(await locRes.json());

    // Mapping IMEI -> DT + status muatan + koordinat Pit/Jetty (dari settings/master)
    const { data: dts } = await admin.from('master_dt').select('id,code,imei,capacity_ton');
    const imeiToDt = new Map((dts ?? []).filter((d: any) => d.imei).map((d: any) => [String(d.imei), d]));
    const { data: settings } = await admin.from('settings').select('*').eq('id', 1).single();
    const pit = settings?.pit_lat && settings?.pit_lng ? { lat: settings.pit_lat, lng: settings.pit_lng } : null;
    const jetty = settings?.jetty_lat && settings?.jetty_lng ? { lat: settings.jetty_lat, lng: settings.jetty_lng } : null;

    let saved = 0;
    let overspeed = 0;
    for (const p of positions) {
      const dt = imeiToDt.get(p.imei);
      // Status muatan: ada ritase OPEN untuk DT ini?
      let loaded = false;
      if (dt) {
        const { data: openTrip } = await admin.from('trips').select('id').eq('dt_id', (dt as any).id ?? '').eq('status', 'OPEN').limit(1);
        loaded = !!openTrip?.length;
      }
      const zone = zoneForPosition(p.lat, p.lng, pit, jetty, loaded);
      const { error } = await admin.from('gps_positions').insert({
        imei: p.imei, dt_code: dt ? (dt as any).code : null, lat: p.lat, lng: p.lng,
        speed_kmh: p.speed_kmh, course: p.course ?? null, acc: p.acc ?? null,
        recorded_at: p.time_utc,
      });
      if (!error) saved++;

      // Overspeed: hanya bila 2 posisi BERBEDA yang berurutan (<=60 detik)
      // sama-sama di atas batas. Ini pendekatan anti-spike GPS.
      // (B5) Titik pertama DT (baru 1 baris tersimpan) TIDAK boleh memicu
      // reminder: prev[1] harus ada — dulu prev?.[1] jatuh ke prev?.[0]
      // (dirinya sendiri, gapS=0) sehingga satu spike langsung jadi
      // reminder OVERSPEED palsu.
      if (p.speed_kmh > zone.limit_kmh) {
        const { data: prev } = await admin.from('gps_positions')
          .select('speed_kmh,recorded_at').eq('imei', p.imei)
          .order('recorded_at', { ascending: false }).limit(2);
        const prevRow = prev?.[1]; // posisi SEBELUMNYA yang berbeda; wajib ada
        if (!prevRow) continue;
        const prevSpeed = prevRow.speed_kmh;
        const prevTime = prevRow.recorded_at;
        const gapS = prevTime ? (new Date(p.time_utc).getTime() - new Date(prevTime).getTime()) / 1000 : 999;
        // Syarat gapS > 0 (dan <= 60): bila truk hilang sinyal, gpsserver.id
        // mengembalikan timestamp yang SAMA berulang (gapS = 0) pada
        // kecepatan terakhir yang masih di atas batas — tanpa syarat ini
        // tiap putaran poll membuat reminder OVERSPEED baru dari posisi
        // yang sama. gapS == 0 berarti "bukan posisi baru", lewati.
        if (prevSpeed != null && Number(prevSpeed) > zone.limit_kmh && gapS > 0 && gapS <= 60) {
          const duration = Math.max(OVERSPEED_MIN_SECONDS + 1, Math.round(gapS));
          // (B6) Simpan event dulu, ambil id-nya, lalu tautkan reminder ke
          // event itu via reminders.overspeed_event_id (migrasi 003) —
          // PDF nanti hanya memakai event yang tertaut ini, bukan event
          // terbaru DT itu dan bukan filter driver_name.
          const { data: ev, error: evErr } = await admin.from('overspeed_events').insert({
            dt_code: dt ? (dt as any).code : p.imei, driver_name: null,
            vendor_name: null, zone: zone.zone, speed_kmh: p.speed_kmh,
            limit_kmh: zone.limit_kmh, duration_s: duration,
            location: `lat ${p.lat.toFixed(5)}, lng ${p.lng.toFixed(5)}`,
          }).select('id').single();
          if (evErr || !ev?.id) continue;
          const reminderBase = {
            type: 'OVERSPEED', dt_code: dt ? (dt as any).code : p.imei, driver_name: null, vendor_name: null,
            message: `REMINDER OVERSPEED — ${dt ? (dt as any).code : p.imei}: ${p.speed_kmh} km/jam di zona ${zone.zone} (batas ${zone.limit_kmh} km/jam) selama ~${duration} detik. Mohon patuhi batas kecepatan.`,
          };
          // Degrade gracefully sampai migrasi 003 diterapkan: bila kolom
          // overspeed_event_id belum ada (42703), simpan reminder tanpa
          // tautan daripada kehilangan reminder sama sekali.
          const { error: remErr } = await admin.from('reminders').insert({
            ...reminderBase,
            overspeed_event_id: ev.id,
          });
          if (remErr && (remErr as { code?: string }).code === '42703') {
            await admin.from('reminders').insert(reminderBase);
          }
          overspeed++;
        }
      }
    }

    // --- 2) Jejak rute per DT bila diminta (?route=IMEI) ---
    let routeSaved = 0;
    if (routeImei) {
      const from = url.searchParams.get('from') ?? new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
      const to = url.searchParams.get('to') ?? new Date().toISOString().slice(0, 16).replace('T', ' ');
      const routeUrl = `${baseUrl}?api=user&ver=1.0&key=${encodeURIComponent(apiKey)}&cmd=OBJECT_GET_ROUTE,${encodeURIComponent(routeImei)},${encodeURIComponent(from)},${encodeURIComponent(to)},2`;
      const routeRes = await fetch(routeUrl, { cache: 'no-store', signal: AbortSignal.timeout(25000) });
      if (routeRes.ok) {
        const pts = parseLocationsPayload(await routeRes.json());
        for (const p of pts) {
          const { error } = await admin.from('gps_positions').insert({
            imei: routeImei, dt_code: imeiToDt.get(routeImei)?.code ?? null,
            lat: p.lat, lng: p.lng, speed_kmh: p.speed_kmh, course: p.course ?? null,
            acc: p.acc ?? null, recorded_at: p.time_utc,
          });
          if (!error) routeSaved++;
        }
      }
    }

    const msg = `OK: ${saved} posisi terakhir disimpan${routeImei ? `, ${routeSaved} titik rute ${routeImei}` : ''}, ${overspeed} overspeed terdeteksi.`;
    await logPoll('ok', saved, overspeed, msg);
    return NextResponse.json({ status: 'ok', positions_saved: saved, route_points_saved: routeSaved, overspeed_detected: overspeed, message: msg, checked_at: started });
  } catch (e: any) {
    await logPoll('error', 0, 0, e?.message ?? 'Gagal menghubungi gpsserver.id');
    return NextResponse.json({ status: 'error', positions_saved: 0, overspeed_detected: 0, message: 'Gagal menghubungi gpsserver.id: ' + (e?.message ?? e), checked_at: started }, { status: 502 });
  }
}

export async function POST(req: Request) { return GET(req); }
