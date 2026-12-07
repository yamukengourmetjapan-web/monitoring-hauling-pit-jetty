// GET /api/reminders/[id]/pdf — Unduh PDF "Surat Peringatan / Reminder Pelanggaran".
// Surat ditujukan kepada DRIVER (tembusan: pengawas hauling vendor) — BUKAN kepada HSE.
// Isi: kop LHL, nomor surat + tanggal, driver (sesuai docket), DT, vendor,
// Surat Jalan, seam/quality, detail pelanggaran (batas vs aktual, selisih),
// detail lokasi (zona, segmen, koordinat GPS bila ada), waktu kejadian (WIB),
// riwayat pelanggaran driver, tindakan yang diminta, tanda tangan driver + pengawas.
// PDF yang diterbitkan dicatat di tabel violation_letters (bila Supabase terhubung).
// Mode demo (Supabase belum dikonfigurasi): PDF dibuat dari data contoh seed.
import { NextResponse } from 'next/server';
import { getSupabaseAdmin, getRequestUser } from '../../../../../lib/supabase';
import { todayWIBISO, PDF_SUPPORTED_REMINDER_TYPES } from '../../../../../lib/constants';
import {
  buildViolationPdfBuffer, letterNoFor,
  type ViolationPdfData, type ViolationHistoryItem,
} from '../../../../../lib/violation-pdf';
import { DEMO_REMINDERS, DEMO_TRIPS, DEMO_OVERSPEED } from '../../../../../lib/seed';

export const dynamic = 'force-dynamic';

const fmtTon = (n: number) => n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ton';

function historyFrom(rows: { created_at: string; type: string; message: string }[]): ViolationHistoryItem[] {
  return rows.map((r) => ({
    tanggal: String(r.created_at).slice(0, 10),
    jenis: r.type,
    ringkasan: r.message,
  }));
}

export async function GET(req: Request, ctx: { params: { id: string } }) {
  const id = ctx.params.id;
  const admin = getSupabaseAdmin();

  // Auth (B1): bila Supabase terkonfigurasi, PDF surat peringatan hanya
  // untuk user login (token sesi via Authorization: Bearer <access_token>).
  // <a href> biasa tidak bisa melampirkan header — halaman HSE memakai
  // tombol yang fetch dengan fetchWithAuth lalu mengunduh blob (lihat
  // app/hse/page.tsx). Mode demo (admin null) tetap tanpa auth.
  if (admin) {
    const user = await getRequestUser(req);
    if (!user) {
      return NextResponse.json(
        { error: 'Butuh login: PDF surat peringatan hanya untuk user yang sudah login. Buka lewat tombol "Unduh PDF" di halaman HSE setelah login.' },
        { status: 401 },
      );
    }
  }

  let data: ViolationPdfData | null = null;
  let letterNo = '';

  if (!admin) {
    // ---------- Mode demo: data contoh ----------
    const rem: any = DEMO_REMINDERS.find((r: any) => r.id === id);
    if (!rem) return NextResponse.json({ error: `Reminder ${id} tidak ditemukan (mode demo).` }, { status: 404 });
    // PDF hanya mendukung OVERWEIGHT / OVERSPEED — jenis lain (mis. dari
    // migrasi opsional 001_reminder_types.sql) tidak boleh dipaksakan jadi
    // surat pelanggaran: label jenisnya akan salah.
    if (!(PDF_SUPPORTED_REMINDER_TYPES as readonly string[]).includes(rem.type)) {
      return NextResponse.json({ error: `Surat PDF tidak tersedia untuk reminder jenis ${rem.type} (hanya OVERWEIGHT dan OVERSPEED).` }, { status: 400 });
    }
    const trip: any = DEMO_TRIPS.find((t: any) => t.surat_jalan && rem.message.includes(t.surat_jalan)) ?? DEMO_TRIPS[0];
    const os: any = rem.type === 'OVERSPEED' ? DEMO_OVERSPEED[0] : null;
    letterNo = letterNoFor(rem.type, rem.created_at, rem.id);
    const history: ViolationHistoryItem[] = [];
    data = {
      nomor_surat: letterNo,
      tanggal_terbit: todayWIBISO(),
      driver: rem.driver ?? 'BELUM DIKONFIRMASI',
      dt_code: rem.dt_code,
      vendor: rem.vendor,
      surat_jalan: trip?.surat_jalan ?? '—',
      no_surat_timbangan: trip?.no_surat_timbangan ?? null,
      seam: trip?.seam ?? '—',
      quality: trip?.quality ?? '—',
      jenis: rem.type,
      batas: rem.type === 'OVERWEIGHT' ? `${fmtTon(Number(trip?.dt_capacity_ton ?? 0))} (kapasitas DT)` : `${os?.limit_kmh ?? 40} km/jam`,
      aktual: rem.type === 'OVERWEIGHT' ? fmtTon(Number(trip?.netto_ton ?? 0)) : `${os?.speed_kmh ?? 0} km/jam`,
      selisih: rem.type === 'OVERWEIGHT'
        ? `+${fmtTon(Math.max(0, Number(trip?.netto_ton ?? 0) - Number(trip?.dt_capacity_ton ?? 0)))}`
        : `+${Math.max(0, Number(os?.speed_kmh ?? 0) - Number(os?.limit_kmh ?? 0))} km/jam`,
      zona: os?.zone ?? 'Jetty (area timbang)',
      // OVERSPEED tanpa event tertaut: JANGAN mengarang lokasi timbangan —
      // "Lokasi tidak tercatat" lebih jujur daripada "Jembatan Timbang WB1".
      // OVERWEIGHT memang kejadiannya di timbangan, jadi lokasi timbang sah.
      lokasi_detail: rem.type === 'OVERWEIGHT'
        ? `Jembatan Timbang ${trip?.tempat_timbang ?? 'WB1'} — Jetty`
        : (os?.location ?? 'Lokasi tidak tercatat'),
      koordinat: null,
      koridor_km: null,
      waktu_kejadian: rem.created_at,
      tempat_timbang: trip?.tempat_timbang ?? null,
      admin_timbangan: trip?.weighed_by_name ?? null,
      riwayat: history,
      jumlah_pelanggaran_sebelumnya: 0,
    };
  } else {
    // ---------- Mode Supabase ----------
    const { data: rem, error } = await admin.from('reminders').select('*').eq('id', id).single();
    if (error || !rem) return NextResponse.json({ error: `Reminder ${id} tidak ditemukan.` }, { status: 404 });
    // PDF hanya mendukung OVERWEIGHT / OVERSPEED (lihat komentar di atas).
    if (!(PDF_SUPPORTED_REMINDER_TYPES as readonly string[]).includes(rem.type)) {
      return NextResponse.json({ error: `Surat PDF tidak tersedia untuk reminder jenis ${rem.type} (hanya OVERWEIGHT dan OVERSPEED).` }, { status: 400 });
    }

    letterNo = letterNoFor(rem.type, rem.created_at, rem.id);

    // Data ritase + timbangan terkait
    let trip: any = null; let wb: any = null;
    if (rem.trip_id) {
      const t = await admin.from('trips')
        .select('surat_jalan,trip_date,master_dt(code,capacity_ton),master_seams(code),master_qualities(code),master_vendors(name),weighbridge(no_surat_timbangan,bruto_ton,tara_ton,netto_ton,tempat_timbang,weighed_at,weighed_by_name)')
        .eq('id', rem.trip_id).single();
      trip = t.data ?? null;
      wb = Array.isArray(trip?.weighbridge) ? trip.weighbridge[0] : trip?.weighbridge;
    }
    // (B6) Event overspeed HANYA yang tertaut ke reminder ini via
    // reminders.overspeed_event_id (diisi gps-poll saat reminder dibuat,
    // migrasi 003). JANGAN ambil "event terbaru DT ini" dan JANGAN filter
    // berdasarkan driver_name — keduanya mencampur pelanggaran lain.
    // Reminder lama tanpa tautan (sebelum migrasi 003): os tetap null dan
    // PDF hanya memakai field reminder itu sendiri (angka tampil '—',
    // bukan angka event orang lain).
    let os: any = null;
    if (rem.type === 'OVERSPEED' && rem.overspeed_event_id) {
      const o = await admin.from('overspeed_events').select('*')
        .eq('id', rem.overspeed_event_id).maybeSingle();
      os = o.data ?? null;
    }
    // Riwayat pelanggaran: cakupannya SATU DT (dt_code), bukan driver_name.
    // Filter driver_name dulu mencampur semua reminder 'BELUM DIKONFIRMASI'
    // (driver_name null) dari semua DT. Riwayat per-DT tetap bisa berisi
    // beberapa driver, tapi itu riwayat kendaraan yang sama — bukan campur
    // antar DT.
    // DEDUPE: satu event overspeed = satu hitungan. Event yang sudah punya
    // reminder (h1) JANGAN dihitung lagi dari overspeed_events (h2), dan
    // event yang sedang disurati (rem.overspeed_event_id) DIKECUALIKAN —
    // sebelumnya kejadian itu ikut dihitung sebagai "pelanggaran sebelumnya".
    // Fallback pra-migrasi 003: bila kolom reminders.overspeed_event_id
    // belum ada (error 42703), query h1 di atas gagal — ulangi TANPA kolom
    // itu supaya riwayat tidak diam-diam kosong (dulu: h1.data null,
    // PDF tetap terbit tapi riwayat hanya berisi h2). Setelah 003 jalan,
    // jalur pertama yang dipakai; tautan event tetap dihitung normal.
    const hist: any[] = [];
    let h1Data: any[] = [];
    const h1 = await admin.from('reminders').select('created_at,type,message,overspeed_event_id')
      .eq('dt_code', rem.dt_code).neq('id', id).order('created_at', { ascending: false }).limit(10);
    if (h1.error && (h1.error as { code?: string }).code === '42703') {
      const h1fallback = await admin.from('reminders').select('created_at,type,message')
        .eq('dt_code', rem.dt_code).neq('id', id).order('created_at', { ascending: false }).limit(10);
      h1Data = h1fallback.data ?? [];
    } else {
      h1Data = h1.data ?? [];
    }
    hist.push(...h1Data);
    const linkedEventIds = new Set<string>(
      h1Data.map((r: any) => r.overspeed_event_id).filter((x: unknown): x is string => typeof x === 'string' && x !== ''),
    );
    if (typeof rem.overspeed_event_id === 'string' && rem.overspeed_event_id) linkedEventIds.add(rem.overspeed_event_id);
    const h2 = await admin.from('overspeed_events').select('id,created_at,speed_kmh,limit_kmh,zone')
      .eq('dt_code', rem.dt_code).order('created_at', { ascending: false }).limit(10);
    for (const e of h2.data ?? []) {
      if (linkedEventIds.has(e.id)) continue; // sudah terhitung lewat remindernya
      hist.push({ created_at: e.created_at, type: 'OVERSPEED', message: `${e.speed_kmh} km/jam di zona ${e.zone} (batas ${e.limit_kmh} km/jam)` });
    }
    hist.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

    const capacity = Number(trip?.master_dt?.capacity_ton ?? 0);
    const netto = Number(wb?.netto_ton ?? 0);
    const speed = Number(os?.speed_kmh ?? 0);
    const limit = Number(os?.limit_kmh ?? 0);
    // Bila tidak ada event tertaut, JANGAN tampilkan "0 km/jam" — itu
    // angka karangan. Tampilkan '—' (data pelanggaran tidak tertaut).
    const noLinkedEvent = rem.type === 'OVERSPEED' && !os;
    data = {
      nomor_surat: letterNo,
      tanggal_terbit: todayWIBISO(),
      driver: rem.driver_name ?? 'BELUM DIKONFIRMASI',
      dt_code: rem.dt_code,
      vendor: rem.vendor_name ?? trip?.master_vendors?.name ?? '—',
      surat_jalan: trip?.surat_jalan ?? '—',
      no_surat_timbangan: wb?.no_surat_timbangan ?? null,
      seam: trip?.master_seams?.code ?? '—',
      quality: trip?.master_qualities?.code ?? '—',
      jenis: rem.type,
      batas: rem.type === 'OVERWEIGHT' ? `${fmtTon(capacity)} (kapasitas DT)` : noLinkedEvent ? '—' : `${limit} km/jam`,
      aktual: rem.type === 'OVERWEIGHT' ? fmtTon(netto) : noLinkedEvent ? '—' : `${speed} km/jam`,
      selisih: rem.type === 'OVERWEIGHT' ? `+${fmtTon(Math.max(0, netto - capacity))}` : noLinkedEvent ? '—' : `+${Math.max(0, speed - limit)} km/jam`,
      zona: os?.zone ?? (rem.type === 'OVERWEIGHT' ? 'Jetty (area timbang)' : '—'),
      // OVERSPEED tanpa event tertaut: JANGAN mengarang lokasi timbangan.
      // OVERWEIGHT memang kejadiannya di timbangan, jadi lokasi timbang sah.
      lokasi_detail: rem.type === 'OVERWEIGHT'
        ? `Jembatan Timbang ${wb?.tempat_timbang ?? 'WB1'} — Jetty`
        : (os?.location ?? 'Lokasi tidak tercatat'),
      koordinat: os?.location ?? null, // format "lat -1,12345, lng 114,54321" dari GPS (titik desimal standar koordinat)
      koridor_km: null,
      waktu_kejadian: os?.created_at ?? wb?.weighed_at ?? rem.created_at,
      tempat_timbang: wb?.tempat_timbang ?? null,
      admin_timbangan: wb?.weighed_by_name ?? null,
      riwayat: historyFrom(hist),
      jumlah_pelanggaran_sebelumnya: hist.length,
    };

    // Catat penerbitan PDF (satu surat per reminder; abaikan bila sudah tercatat).
    // Degrade gracefully: bila GRANT/policy violation_letters belum benar
    // (migrasi 003 belum diterapkan), pencatatan gagal tapi PDF tetap
    // diterbitkan — jangan 500-kan suratnya karena tabel log.
    const { error: letterErr } = await admin.from('violation_letters').upsert(
      { reminder_id: id, letter_no: letterNo },
      { onConflict: 'reminder_id' },
    );
    if (letterErr) {
      console.error(`[pdf] gagal mencatat violation_letters untuk reminder ${id}: ${letterErr.message} (cek migrasi 003 / GRANT)`);
    }
  }

  if (!data) return NextResponse.json({ error: 'Gagal menyusun data surat.' }, { status: 500 });
  const buf = await buildViolationPdfBuffer(data);
  // Sanitasi dt_code di nama file (3d): dt_code berasal dari data (bisa
  // berisi karakter seperti `"` / `;` / newline) — tanpa sanitasi, nilai
  // itu lolos mentah ke header Content-Disposition dan bisa memutus header
  // / menyuntikkan header lain (CRLF injection). Hanya huruf, angka,
  // titik, underscore, dash yang lolos.
  const safeDt = String(data.dt_code).replace(/[^A-Za-z0-9._-]/g, '_');
  const fname = `Surat-Peringatan-${data.jenis}-${safeDt}-${data.tanggal_terbit}.pdf`;
  return new Response(buf as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${fname}"`,
      'X-Letter-No': letterNo,
    },
  });
}
