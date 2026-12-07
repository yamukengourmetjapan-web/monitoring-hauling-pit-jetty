// Lapisan data: Supabase kalau env terkonfigurasi, kalau tidak -> mode demo lokal.
// Mode demo memakai data contoh (lib/seed.ts) + localStorage untuk input baru,
// supaya aplikasi bisa dicoba sebelum Supabase dihubungkan. Banner demo tampil di UI.
import { getSupabase, isSupabaseConfigured } from './supabase';
import { normalizeSuratJalan, duplicateSuratJalanMessage, tripExitDate } from './validation';
import { formatID } from './constants';
import { DEMO_TRIPS, DEMO_REMINDERS, DEMO_OVERSPEED, DEMO_DT, type DemoTrip } from './seed';

/** Cek duplikat Nomor Surat Jalan (ternormalisasi). Kembalikan info ritase pemakai bila ada. */
export async function checkSuratJalanDuplicate(suratJalan: string): Promise<{ dt_code: string; tanggal: string } | null> {
  const norm = normalizeSuratJalan(suratJalan);
  if (!norm) return null;
  const sb = getSupabase();
  if (!sb) {
    const hit = demoTrips().find((t) => normalizeSuratJalan(t.surat_jalan) === norm);
    return hit ? { dt_code: hit.dt_code, tanggal: hit.tanggal } : null;
  }
  const { data } = await sb.from('trips')
    .select('surat_jalan,trip_date,master_dt(code)')
    .eq('surat_jalan', norm).limit(1).single();
  if (!data) return null;
  return { dt_code: (data as any).master_dt?.code ?? '-', tanggal: String((data as any).trip_date).slice(0, 10) };
}

export interface TripView {
  id: string;
  surat_jalan: string;
  tanggal: string;
  shift: string;
  vendor: string;
  dt_code: string;
  dt_capacity_ton: number;
  driver: string;
  seam: string;
  quality: string;
  excavator: string;
  jam_masuk: string;
  jam_keluar: string;
  status: 'OPEN' | 'CLOSE';
  no_surat_timbangan?: string;
  bruto_ton?: number;
  tara_ton?: number;
  netto_ton?: number;
  tempat_timbang?: string;
  dumping?: string;
  loading_h?: number;
  haul_loaded_h?: number;
  dumping_h?: number;
  return_empty_h?: number;
  weighed_at?: string;
  weighed_by_name?: string;
  is_seed: boolean;
}

export interface ReminderView {
  id: string; type: 'OVERWEIGHT' | 'OVERSPEED'; dt_code: string; driver: string;
  vendor: string; message: string; status: 'BARU' | 'DIBACA' | 'DITINDAKLANJUTI'; created_at: string;
}

const LS_TRIPS = 'mh_demo_trips_v1';
const LS_REMINDERS = 'mh_demo_reminders_v1';
const LS_MASTER_DT = 'mh_demo_master_dt';

const LS_REM_STATUS = 'mh_demo_rem_status';

function demoTrips(): TripView[] {
  if (typeof window === 'undefined') return DEMO_TRIPS as TripView[];
  try {
    const extra = JSON.parse(localStorage.getItem(LS_TRIPS) || '[]') as TripView[];
    // Deduplikasi per id: baris localStorage (mis. ritase contoh yang sudah
    // ditimbang) MENIMPA baris seed dengan id yang sama — tanpa ini satu
    // ritase muncul dua kali (OPEN + CLOSE).
    const map = new Map<string, TripView>();
    (DEMO_TRIPS as TripView[]).forEach((t) => map.set(t.id, t));
    extra.forEach((t) => { if (t?.id) map.set(t.id, t); });
    return Array.from(map.values());
  } catch { return DEMO_TRIPS as TripView[]; }
}
function demoReminders(): ReminderView[] {
  if (typeof window === 'undefined') return DEMO_REMINDERS as ReminderView[];
  try {
    const extra = JSON.parse(localStorage.getItem(LS_REMINDERS) || '[]') as ReminderView[];
    const base = DEMO_REMINDERS as unknown as ReminderView[];
    // Status reminder demo dibaca dari mh_demo_rem_status (ditulis markReminder)
    // supaya status seed (mis. rem-seed-1 -> DIBACA) tidak hilang saat refresh.
    const ov = JSON.parse(localStorage.getItem(LS_REM_STATUS) || '{}') as Record<string, string>;
    return [...base, ...extra].map((r) => (ov[r.id] ? { ...r, status: ov[r.id] as ReminderView['status'] } : r));
  } catch { return DEMO_REMINDERS as unknown as ReminderView[]; }
}

// HH:MM dalam WIB dari timestamptz (Supabase mengembalikan string ISO UTC,
// mis. "...T05:00:00+00:00"). JANGAN .slice(11,16) mentah: itu jam UTC,
// 7 jam lebih lambat dari WIB.
function toWIBTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '-';
  // en-GB supaya pemisahnya titik dua ("12:00"), bukan titik ("12.00") ala id-ID.
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

export async function loadTrips(): Promise<TripView[]> {
  const sb = getSupabase();
  if (!sb) return demoTrips();
  // PAGINASI (2c): PostgREST membatasi 1.000 baris per request — .limit(500)
  // lama memotong eomActualTotal pada periode ~1.000 ritase (30.000 ton).
  // Ambil per halaman 1.000 sampai habis, dibatasi 10.000 baris sebagai
  // pengaman (di atas itu dashboard butuh agregasi server, bukan daftar).
  const PAGE = 1000;
  const MAX_ROWS = 10000;
  const all: any[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await sb
      .from('trips')
      .select('id,surat_jalan,trip_date,shift,status,is_seed,loading_h,haul_loaded_h,dumping_h,return_empty_h,jam_masuk_tambang,jam_keluar_tambang,driver_name,dumping_location,master_vendors(name),master_dt(code,capacity_ton),master_seams(code),master_qualities(code),master_excavators(code),weighbridge(no_surat_timbangan,bruto_ton,tara_ton,netto_ton,tempat_timbang,weighed_at,weighed_by_name)')
      .order('trip_date', { ascending: false })
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error || !data) return demoTrips();
    all.push(...data);
    if (data.length < PAGE) break;
  }
  const data = all;
  return (data as any[]).map((r) => {
    const wb = Array.isArray(r.weighbridge) ? r.weighbridge[0] : r.weighbridge;
    return {
      id: r.id, surat_jalan: r.surat_jalan, tanggal: String(r.trip_date).slice(0, 10),
      shift: r.shift, vendor: r.master_vendors?.name ?? '-', dt_code: r.master_dt?.code ?? '-',
      dt_capacity_ton: Number(r.master_dt?.capacity_ton ?? 0), driver: r.driver_name,
      seam: r.master_seams?.code ?? '-', quality: r.master_qualities?.code ?? '-',
      excavator: r.master_excavators?.code ?? '-',
      jam_masuk: r.jam_masuk_tambang ? toWIBTime(String(r.jam_masuk_tambang)) : '-',
      jam_keluar: r.jam_keluar_tambang ? toWIBTime(String(r.jam_keluar_tambang)) : '-',
      status: r.status, no_surat_timbangan: wb?.no_surat_timbangan, bruto_ton: wb?.bruto_ton,
      tara_ton: wb?.tara_ton, netto_ton: wb?.netto_ton, tempat_timbang: wb?.tempat_timbang,
      dumping: r.dumping_location ?? undefined, loading_h: r.loading_h ?? undefined,
      haul_loaded_h: r.haul_loaded_h ?? undefined, dumping_h: r.dumping_h ?? undefined,
      return_empty_h: r.return_empty_h ?? undefined, weighed_at: wb?.weighed_at ?? undefined, weighed_by_name: wb?.weighed_by_name ?? undefined, is_seed: !!r.is_seed,
    } as TripView;
  });
}

export async function loadReminders(): Promise<ReminderView[]> {
  const sb = getSupabase();
  if (!sb) return demoReminders();
  const { data, error } = await sb.from('reminders').select('*').order('created_at', { ascending: false }).limit(200);
  if (error || !data) return demoReminders();
  return data.map((r: any) => ({ id: r.id, type: r.type, dt_code: r.dt_code, driver: r.driver_name, vendor: r.vendor_name, message: r.message, status: r.status, created_at: r.created_at }));
}

export async function loadOverspeed(): Promise<any[]> {
  const sb = getSupabase();
  if (!sb) return DEMO_OVERSPEED as any[];
  const { data, error } = await sb.from('overspeed_events').select('*').order('created_at', { ascending: false }).limit(200);
  if (error || !data) return DEMO_OVERSPEED as any[];
  return data;
}

export interface MasterDt { code: string; vendor: string; capacity_ton: number; imei?: string | null; }

/** Daftar DT master: dari Supabase (master_dt) bila terkonfigurasi,
 *  kalau tidak -> DEMO_DT (mode demo, jelas di UI) + DT demo yang ditambah
 *  Admin lewat Master Data (localStorage mh_demo_master_dt — ditulis
 *  app/master/page.tsx). Dipakai form ritase supaya DT baru yang ditambah
 *  Admin Pengawas bisa dipilih. */
export async function loadMasterDt(): Promise<MasterDt[]> {
  const fallback = DEMO_DT.map((d) => ({ ...d }));
  const sb = getSupabase();
  if (!sb) {
    // Mode demo: gabungkan DT lokal (per kode; entri lokal menimpa seed
    // bila kodenya sama) — sebelumnya daftar ini hilang tiap refresh
    // karena mh_demo_master_dt tidak pernah dibaca di sini.
    try {
      const extra = JSON.parse(localStorage.getItem(LS_MASTER_DT) || '[]') as MasterDt[];
      const map = new Map<string, MasterDt>(fallback.map((d) => [d.code, d]));
      extra.forEach((d) => {
        if (d?.code) map.set(d.code, { code: d.code, vendor: d.vendor ?? '-', capacity_ton: Number(d.capacity_ton ?? 0), imei: d.imei ?? null });
      });
      return Array.from(map.values());
    } catch { return fallback; }
  }
  const { data, error } = await sb.from('master_dt')
    .select('code,capacity_ton,imei,master_vendors(name)').order('code', { ascending: true });
  if (error || !data) return fallback;
  return data.map((d: any) => ({
    code: d.code, vendor: d.master_vendors?.name ?? '-', capacity_ton: Number(d.capacity_ton ?? 0), imei: d.imei ?? null,
  }));
}

/** Simpan ritase baru. Mode Supabase: insert ke trips. Mode demo: localStorage. */
export async function saveTrip(input: {
  surat_jalan: string; tanggal: string; shift: string; dt_code: string; driver: string;
  seam: string; quality: string; excavator: string; jam_masuk: string; jam_keluar: string;
  vendor: string; dt_capacity_ton: number; dumping?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabase();
  if (!sb) {
    // Mode demo: tolak duplikat dari daftar lokal (ternormalisasi).
    const norm = normalizeSuratJalan(input.surat_jalan);
    const hit = demoTrips().find((t) => normalizeSuratJalan(t.surat_jalan) === norm);
    if (hit) return { ok: false, error: duplicateSuratJalanMessage(norm, hit.dt_code, hit.tanggal) };
    const t: TripView = { id: 'demo-' + Date.now(), ...input, surat_jalan: norm, status: 'OPEN', is_seed: false };
    try {
      const cur = JSON.parse(localStorage.getItem(LS_TRIPS) || '[]');
      localStorage.setItem(LS_TRIPS, JSON.stringify([...cur, t]));
      return { ok: true };
    } catch { return { ok: false, error: 'Gagal menyimpan (localStorage penuh/diblokir).' }; }
  }
  // Cek duplikat dulu (pesan ramah), lalu insert ternormalisasi.
  // Bila tetap lolos race (dua checker bersamaan), unique constraint DB (23505) menangkapnya.
  const normSj = normalizeSuratJalan(input.surat_jalan);
  const dup = await checkSuratJalanDuplicate(normSj);
  if (dup) return { ok: false, error: duplicateSuratJalanMessage(normSj, dup.dt_code, dup.tanggal) };
  const [dt, seam, qual, exc, ven] = await Promise.all([
    sb.from('master_dt').select('id,vendor_id,capacity_ton').eq('code', input.dt_code).single(),
    sb.from('master_seams').select('id').eq('code', input.seam).single(),
    sb.from('master_qualities').select('id').eq('code', input.quality).single(),
    sb.from('master_excavators').select('id').eq('code', input.excavator).single(),
    sb.from('master_vendors').select('id').eq('name', input.vendor).single(),
  ]);
  if (dt.error || seam.error || qual.error || exc.error || ven.error)
    return { ok: false, error: 'Master data tidak ditemukan di Supabase (DT/seam/quality/excavator/vendor).' };
  const { error } = await sb.from('trips').insert({
    surat_jalan: normSj, trip_date: input.tanggal, shift: input.shift,
    vendor_id: ven.data.id, dt_id: dt.data.id, driver_name: input.driver,
    seam_id: seam.data.id, quality_id: qual.data.id, excavator_id: exc.data.id,
    dumping_location: input.dumping || 'RL39 ROM B',
    jam_masuk_tambang: `${input.tanggal}T${input.jam_masuk}:00+07:00`,
    // Shift 2 lintas tengah malam (masuk 23:30, keluar 00:45): jam keluar
    // memakai tanggal +1 hari (tripExitDate) supaya timestamptz-nya benar
    // dan lolos check constraint DB (jam_keluar > jam_masuk).
    jam_keluar_tambang: `${tripExitDate(input.tanggal, input.jam_masuk, input.jam_keluar, input.shift)}T${input.jam_keluar}:00+07:00`,
    status: 'OPEN', is_seed: false,
  });
  if (error) {
    if ((error as any).code === '23505' || /duplicate key/i.test(error.message))
      return { ok: false, error: `Nomor Surat Jalan ${normSj} sudah dipakai (duplikat). Periksa lagi nomornya — jangan input dua kali.` };
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

/** Simpan timbangan + CLOSE ritase. Mode demo: update localStorage + buat reminder overweight bila perlu. */
export async function saveWeighbridge(input: {
  surat_jalan: string; no_surat_timbangan: string; bruto_ton: number; tara_ton: number;
  tempat_timbang: string; driver: string; weighed_by_name: string; weighed_at: string;
}): Promise<{ ok: boolean; error?: string; netto_ton?: number; overweight?: boolean }> {
  const netto = input.bruto_ton - input.tara_ton;
  const normSj = normalizeSuratJalan(input.surat_jalan);
  const sb = getSupabase();
  if (!sb) {
    const trips = demoTrips();
    const t = trips.find((x) => normalizeSuratJalan(x.surat_jalan) === normSj);
    if (!t) return { ok: false, error: `Ritase Surat Jalan ${input.surat_jalan} tidak ditemukan. Checker Pit harus input dulu.` };
    const updated = trips.map((x) => x.id === t.id ? { ...x, status: 'CLOSE' as const, no_surat_timbangan: input.no_surat_timbangan, bruto_ton: input.bruto_ton, tara_ton: input.tara_ton, netto_ton: netto, tempat_timbang: input.tempat_timbang, weighed_at: input.weighed_at, weighed_by_name: input.weighed_by_name } : x);
    try {
      // Simpan SEMUA baris yang berubah, termasuk ritase contoh (is_seed) yang
      // baru ditimbang — memfilter !is_seed membuang update CLOSE-nya sehingga
      // ritase contoh kembali OPEN setelah refresh.
      // PENTING: simpan juga baris seed yang SUDAH berubah sebelumnya (mis.
      // 260900010 yang sudah CLOSE dari penimbangan lalu) — filter lama
      // `!is_seed || id === t.id` membuangnya saat ritase NON-seed ditimbang
      // berikutnya, sehingga status CLOSE contoh itu hilang. Kriteria yang
      // benar: simpan baris bila non-seed ATAU isinya berbeda dari seed
      // aslinya (perubahan nyata), bukan hanya bila itu ritase yang baru
      // ditimbang.
      const seedById = new Map((DEMO_TRIPS as TripView[]).map((s) => [s.id, s]));
      const extra = updated.filter((x) => {
        if (!x.is_seed) return true;
        const seed = seedById.get(x.id);
        return !seed || JSON.stringify(seed) !== JSON.stringify(x);
      });
      localStorage.setItem(LS_TRIPS, JSON.stringify(extra));
      const overweight = netto > t.dt_capacity_ton;
      if (overweight) {
        const rems = demoReminders();
        const r: ReminderView = { id: 'rem-' + Date.now(), type: 'OVERWEIGHT', dt_code: t.dt_code, driver: input.driver, vendor: t.vendor, message: `REMINDER OVERWEIGHT — ${t.dt_code} (${t.vendor}), driver ${input.driver}: NETTO ${formatID(netto, 2)} ton melebihi kapasitas ${formatID(t.dt_capacity_ton, 2)} ton (Surat Jalan ${input.surat_jalan}). Mohon kurangi muatan ritase berikutnya.`, status: 'BARU', created_at: new Date().toISOString() };
        localStorage.setItem(LS_REMINDERS, JSON.stringify([...rems.filter((x) => !String(x.id).startsWith('rem-seed')), r]));
      }
      return { ok: true, netto_ton: netto, overweight };
    } catch { return { ok: false, error: 'Gagal menyimpan (localStorage).' }; }
  }
  const { data: trip, error: terr } = await sb.from('trips').select('id,master_dt(capacity_ton)').eq('surat_jalan', normSj).single();
  if (terr || !trip) return { ok: false, error: `Ritase Surat Jalan ${input.surat_jalan} tidak ditemukan.` };
  const { error } = await sb.from('weighbridge').insert({
    trip_id: trip.id, no_surat_timbangan: input.no_surat_timbangan,
    bruto_ton: input.bruto_ton, tara_ton: input.tara_ton,
    tempat_timbang: input.tempat_timbang, driver_name: input.driver,
    weighed_by_name: input.weighed_by_name, weighed_at: input.weighed_at,
  });
  if (error) return { ok: false, error: error.message };
  // Flag overweight (dipakai banner peringatan di halaman timbangan).
  // Reminder OVERWEIGHT-nya dibuat trigger DB saat INSERT weighbridge.
  const cap = Number((trip as any).master_dt?.capacity_ton ?? 0);
  return { ok: true, netto_ton: netto, overweight: cap > 0 ? netto > cap : false };
}

export async function markReminder(id: string, status: 'DIBACA' | 'DITINDAKLANJUTI'): Promise<void> {
  const sb = getSupabase();
  if (!sb) {
    try {
      const rems = demoReminders().map((r) => r.id === id ? { ...r, status } : r);
      localStorage.setItem(LS_REMINDERS, JSON.stringify(rems.filter((r) => !String(r.id).startsWith('rem-seed'))));
      // simpan status seed juga agar tidak hilang saat refresh: simpan override
      const ov = JSON.parse(localStorage.getItem(LS_REM_STATUS) || '{}');
      ov[id] = status; localStorage.setItem(LS_REM_STATUS, JSON.stringify(ov));
    } catch { /* abaikan */ }
    return;
  }
  await sb.from('reminders').update({ status }).eq('id', id);
}

export function demoMode(): boolean { return !isSupabaseConfigured; }

/**
 * Ritase TERBARU satu DT (4e): urutkan tanggal MENURUN, lalu jam keluar
 * MENURUN untuk ritase di hari yang sama — komparator mengembalikan 0
 * bila tanggal DAN jam keluar sama (dulu: tidak pernah 0, dan ritase
 * terbaru di hari yang sama dipilih sembarang tergantung urutan datang).
 * Dipakai app/peta/page.tsx (status muatan) — diekstrak ke sini supaya
 * bisa diuji unit (scripts/test-trip-helpers.mjs).
 */
/**
 * Komparator "ritase terbaru dulu" (4e): tanggal MENURUN, lalu jam keluar
 * MENURUN untuk ritase di hari yang sama; 0 bila tanggal DAN jam keluar
 * sama. Diekspor supaya bisa diuji langsung (scripts/test-trip-helpers.mjs).
 */
export function compareTripsByRecency(a: TripView, b: TripView): number {
  if (a.tanggal !== b.tanggal) return a.tanggal < b.tanggal ? 1 : -1; // tanggal terbaru dulu
  const ja = a.jam_keluar || '';
  const jb = b.jam_keluar || '';
  if (ja !== jb) return ja < jb ? 1 : -1; // jam keluar terbaru dulu
  return 0;
}

export function latestTripForDtCode(trips: TripView[], dtCode: string): TripView | null {
  const mine = trips.filter((x) => x.dt_code === dtCode);
  if (mine.length === 0) return null;
  return [...mine].sort(compareTripsByRecency)[0] ?? null;
}

// ---------- Target harian EOM (dari file Excel Standar Parameter Operation) ----------
export interface DailyTarget { tanggal: string; target_ton: number; periode_eom: string; sumber_file: string | null; }
const LS_TARGETS = 'mh_demo_targets_v1';
export async function loadDailyTargets(): Promise<DailyTarget[]> {
  const sb = getSupabase();
  if (!sb) {
    try { return JSON.parse(localStorage.getItem(LS_TARGETS) || '[]') as DailyTarget[]; } catch { return []; }
  }
  const { data, error } = await sb.from('daily_targets').select('tanggal,target_ton,periode_eom,sumber_file').order('tanggal', { ascending: true });
  if (error || !data) return [];
  return data as DailyTarget[];
}
export async function saveDailyTargets(rows: { tanggal: string; target_ton: number }[], periodeEom: string, sourceFile: string): Promise<{ ok: boolean; error?: string; saved?: number }> {
  const sb = getSupabase();
  if (!sb) {
    try {
      const cur = JSON.parse(localStorage.getItem(LS_TARGETS) || '[]') as DailyTarget[];
      const map = new Map(cur.map((r) => [r.tanggal, r]));
      rows.forEach((r) => map.set(r.tanggal, { ...r, periode_eom: periodeEom, sumber_file: sourceFile }));
      localStorage.setItem(LS_TARGETS, JSON.stringify(Array.from(map.values())));
      return { ok: true, saved: rows.length };
    } catch { return { ok: false, error: 'Gagal menyimpan (localStorage).' }; }
  }
  const payload = rows.map((r) => ({ tanggal: r.tanggal, target_ton: r.target_ton, periode_eom: periodeEom, sumber_file: sourceFile }));
  const { error } = await sb.from('daily_targets').upsert(payload, { onConflict: 'tanggal' });
  return error ? { ok: false, error: error.message } : { ok: true, saved: rows.length };
}

export interface SettingsView {
  daily_target_ton: number;
  speed_limit_pit: number;
  speed_limit_loaded: number;
  speed_limit_empty: number;
  work_start_hour: number;
  work_end_hour: number;
  pit_lat: number | null; pit_lng: number | null;
  jetty_lat: number | null; jetty_lng: number | null;
}
const LS_SETTINGS = 'mh_demo_settings_v1';
export async function loadSettings(): Promise<SettingsView> {
  const fallback: SettingsView = { daily_target_ton: 100, speed_limit_pit: 25, speed_limit_loaded: 40, speed_limit_empty: 50, work_start_hour: 6, work_end_hour: 18, pit_lat: null, pit_lng: null, jetty_lat: null, jetty_lng: null };
  const sb = getSupabase();
  if (!sb) {
    try { return { ...fallback, ...(JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}') as Partial<SettingsView>) }; } catch { return fallback; }
  }
  const { data } = await sb.from('settings').select('*').eq('id', 1).single();
  if (!data) return fallback;
  return {
    daily_target_ton: Number(data.daily_target_ton ?? 100),
    speed_limit_pit: Number(data.speed_limit_pit ?? 25),
    speed_limit_loaded: Number(data.speed_limit_loaded ?? 40),
    speed_limit_empty: Number(data.speed_limit_empty ?? 50),
    work_start_hour: Number(data.work_start_hour ?? 6),
    work_end_hour: Number(data.work_end_hour ?? 18),
    pit_lat: data.pit_lat ?? null, pit_lng: data.pit_lng ?? null,
    jetty_lat: data.jetty_lat ?? null, jetty_lng: data.jetty_lng ?? null,
  };
}
export async function saveSettings(patch: Partial<SettingsView>): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabase();
  if (!sb) {
    try {
      const cur = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}');
      localStorage.setItem(LS_SETTINGS, JSON.stringify({ ...cur, ...patch }));
      return { ok: true };
    } catch { return { ok: false, error: 'Gagal menyimpan pengaturan (localStorage).' }; }
  }
  const { error } = await sb.from('settings').update(patch).eq('id', 1);
  return error ? { ok: false, error: error.message } : { ok: true };
}
