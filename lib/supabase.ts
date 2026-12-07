import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { Role } from './types';
import { secretsEqual } from './secret-compare';

// Semua kredensial HANYA dari environment variable.
// User sudah punya project Supabase sendiri — jangan hardcode URL/key apa pun di sini.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(url && anonKey);

let browserClient: SupabaseClient | null = null;
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured || !url || !anonKey) return null;
  if (!browserClient) browserClient = createClient(url, anonKey);
  return browserClient;
}

// Server-side saja (API route). Memakai SERVICE_ROLE_KEY dari env — tidak pernah dikirim ke browser.
export function getSupabaseAdmin(): SupabaseClient | null {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

// ---------- Auth untuk API route (B1) ----------
// Sesi Supabase disimpan client-side oleh supabase-js di localStorage
// (lihat lib/auth.tsx: sb.auth.getSession()) — TIDAK ada cookie sesi,
// jadi server TIDAK bisa membaca sesi dari cookie. Satu-satunya cara:
// client melampirkan access_token lewat header
// `Authorization: Bearer <access_token>`, lalu route memvalidasinya
// di sini dengan anon client (auth.getUser memverifikasi JWT ke Auth).
// Route yang memakai ini tetap memakai service_role untuk query data
// (melewati RLS) — cek sesi di sini hanya membuktikan "user sudah login".

/** Ambil user login dari header Authorization: Bearer <access_token>. Null bila tidak ada/tidak valid. */
export async function getRequestUser(req: Request) {
  if (!isSupabaseConfigured || !url || !anonKey) return null;
  const h = req.headers.get('authorization') ?? req.headers.get('Authorization');
  const token = h?.startsWith('Bearer ') ? h.slice('Bearer '.length).trim() : null;
  if (!token) return null;
  try {
    const anon = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data, error } = await anon.auth.getUser(token);
    if (error || !data?.user) return null;
    return data.user;
  } catch {
    return null;
  }
}

/**
 * Otorisasi untuk endpoint server-ke-server (gps-poll, POST road-segments):
 * lolos bila salah satu benar —
 *  (a) header Authorization: Bearer <CRON_SECRET> (cron resmi mengirim ini
 *      otomatis bila env CRON_SECRET diset di project Netlify), atau
 *  (b) token sesi Supabase yang valid (tombol "Poll GPS sekarang" di dashboard).
 * Bila env CRON_SECRET belum diset, jalur (a) tidak bisa lolos — cron akan
 * 401 sampai CRON_SECRET diisi di Netlify. Itu disengaja: tanpa secret,
 * endpoint ini sebelumnya terbuka untuk siapa pun di internet.
 */
export async function isCronOrSession(req: Request): Promise<boolean> {
  const h = req.headers.get('authorization') ?? req.headers.get('Authorization');
  const bearer = h?.startsWith('Bearer ') ? h.slice('Bearer '.length).trim() : null;
  const cronSecret = process.env.CRON_SECRET;
  // Perbandingan secret dalam waktu konstan (3a): JANGAN `bearer === cronSecret`
  // — timing attack membocorkan awalan secret. secretsEqual meng-hash kedua
  // sisi dengan SHA-256 dulu sehingga panjang selalu sama, lalu membandingkan
  // digest tanpa early-exit; secret dengan panjang berbeda tidak crash.
  if (cronSecret && bearer && (await secretsEqual(bearer, cronSecret))) return true;
  return (await getRequestUser(req)) !== null;
}

/**
 * Peran (role) user login dari tabel profiles — dibaca dengan service_role
 * (melewati RLS) berdasarkan id user dari token sesi. Null bila tidak ada
 * user ATAU baris profiles-nya tidak ditemukan / tidak terbaca.
 *
 * Menerima user yang SUDAH diambil lewat getRequestUser(req) — JANGAN
 * memanggil getRequestUser lagi di dalam sini, supaya tiap request hanya
 * memvalidasi token sekali (dulu getRequestUser terpanggil 2x per request:
 * sekali di isCronOrAdmin, sekali lagi di sini).
 */
export async function getRequestUserRole(user: User | null): Promise<Role | null> {
  if (!user) return null;
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  try {
    const { data } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle();
    const role = (data as { role?: unknown } | null)?.role;
    return role === 'admin_pengawas' || role === 'checker_pit' || role === 'checker_timbangan' || role === 'pm'
      ? (role as Role)
      : null;
  } catch {
    return null;
  }
}

/**
 * Otorisasi KHUSUS pemicu tulis (GET /api/gps-poll, POST /api/road-segments):
 * hanya CRON_SECRET atau Admin Pengawas. PM dan checker hanya boleh membaca
 * (GET gps-positions / road-segments / pdf tetap butuh login, tapi tidak
 * memicu tulis) — sesuai peran di README (pm = view-only).
 *
 * Aturan peran tak terbaca (role === null) — FAIL-CLOSED dengan SATU
 * pengecualian bootstrap:
 *  - Bila tabel profiles MASIH KOSONG SAMA SEKALI (instalasi baru, belum
 *    ada admin sama sekali), user login diizinkan — supaya admin pertama
 *    tidak terblokir sebelum sempat membuat baris profiles-nya
 *    (lihat README_DEPLOY.md §4: akun pertama dibuat, LALU baris
 *    profiles-nya diisi; tanpa pengecualian ini admin pertama tidak bisa
 *    memicu poll/segmen sama sekali).
 *  - Bila profiles sudah berisi minimal 1 baris, user tanpa peran yang
 *    terbaca DITOLAK — dulu fail-open (return true) sehingga akun apa pun
 *    yang login tanpa baris profiles bisa memicu tulis.
 *  - Bila pengecekan tabel profiles gagal (error DB), DITOLAK (fail-closed).
 */
export async function isCronOrAdmin(req: Request): Promise<boolean> {
  const verdict = await checkCronOrAdmin(req, 'endpoint ini');
  return verdict.allowed;
}

/**
 * Seperti isCronOrAdmin, tapi membedakan ALASAN penolakan supaya route bisa
 * menjawab status HTTP yang tepat:
 *  - 401: belum login / tanpa sesi (tidak ada token valid, bukan CRON_SECRET).
 *  - 403: SUDAH login, tapi perannya bukan admin_pengawas (pm/checker), atau
 *    perannya tidak terbaca padahal tabel profiles sudah berisi admin lain.
 * `action` dipakai di pesan 403, mis. "memicu poll GPS" / "POST /api/road-segments".
 */
export async function checkCronOrAdmin(
  req: Request,
  action: string,
): Promise<{ allowed: true } | { allowed: false; status: 401 | 403; message: string }> {
  const h = req.headers.get('authorization') ?? req.headers.get('Authorization');
  const bearer = h?.startsWith('Bearer ') ? h.slice('Bearer '.length).trim() : null;
  const cronSecret = process.env.CRON_SECRET;
  // Perbandingan dalam waktu konstan — lihat komentar di isCronOrSession.
  if (cronSecret && bearer && (await secretsEqual(bearer, cronSecret))) return { allowed: true };
  const user = await getRequestUser(req);
  if (!user) {
    return {
      allowed: false, status: 401,
      message: 'Butuh login: sesi Supabase tidak ditemukan atau sudah kedaluwarsa. Login ulang di dashboard.',
    };
  }
  const role = await getRequestUserRole(user);
  if (role === 'admin_pengawas') return { allowed: true };
  if (role !== null) {
    return {
      allowed: false, status: 403,
      message: `Peran Anda (${role}) tidak diizinkan memicu ${action}. Hanya Admin Pengawas (atau cron resmi dengan CRON_SECRET) yang boleh. PM/checker hanya boleh membaca.`,
    };
  }
  // Peran tak terbaca: izinkan HANYA bila tabel profiles masih kosong sama
  // sekali (bootstrap admin pertama — lihat komentar isCronOrAdmin di atas).
  const admin = getSupabaseAdmin();
  if (!admin) {
    return { allowed: false, status: 403, message: `Peran Anda tidak terbaca dan tidak bisa diverifikasi, sehingga tidak diizinkan memicu ${action}. Minta Admin Pengawas mengisi baris profiles Anda.` };
  }
  try {
    const { data, error } = await admin.from('profiles').select('id').limit(1);
    if (error) {
      return { allowed: false, status: 403, message: `Peran Anda tidak terbaca (gagal membaca tabel profiles), sehingga tidak diizinkan memicu ${action}. Minta Admin Pengawas mengisi baris profiles Anda.` };
    }
    if ((data?.length ?? 0) === 0) return { allowed: true }; // bootstrap: belum ada admin sama sekali
  } catch {
    return { allowed: false, status: 403, message: `Peran Anda tidak terbaca (gagal membaca tabel profiles), sehingga tidak diizinkan memicu ${action}. Minta Admin Pengawas mengisi baris profiles Anda.` };
  }
  return {
    allowed: false, status: 403,
    message: `Peran Anda tidak diizinkan memicu ${action}: akun Anda belum punya peran Admin Pengawas di tabel profiles. Minta Admin Pengawas mengisi baris profiles Anda.`,
  };
}

/** Respons 401 standar untuk API route yang butuh sesi login. */
export function unauthorizedResponse(message = 'Butuh login: sesi Supabase tidak ditemukan atau sudah kedaluwarsa. Login ulang di dashboard.') {
  return { status: 401 as const, body: { status: 'unauthorized', message } };
}

/** Respons 403 standar untuk user yang SUDAH login tapi perannya tidak diizinkan. */
export function forbiddenResponse(message: string) {
  return { status: 403 as const, body: { status: 'forbidden', message } };
}

// ---------- Helper client-side (B1) ----------
// Dipakai halaman dashboard (komponen 'use client') supaya fetch ke API
// route melampirkan token sesi dari supabase.auth.getSession().

/** Access token sesi saat ini (dari localStorage via supabase-js), atau null bila belum login / mode demo. */
export async function getSessionAccessToken(): Promise<string | null> {
  try {
    const sb = getSupabase();
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

/** fetch() yang melampirkan `Authorization: Bearer <access_token>` bila ada sesi login. */
export async function fetchWithAuth(input: string, init?: RequestInit): Promise<Response> {
  const token = await getSessionAccessToken();
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(input, { ...init, headers });
}
