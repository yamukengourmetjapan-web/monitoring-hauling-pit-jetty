import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Role } from './types';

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
  if (cronSecret && bearer && bearer === cronSecret) return true;
  return (await getRequestUser(req)) !== null;
}

/**
 * Peran (role) user login dari tabel profiles — dibaca dengan service_role
 * (melewati RLS) berdasarkan id user dari token sesi. Null bila tidak ada
 * token valid ATAU baris profiles-nya tidak ditemukan / tidak terbaca.
 */
export async function getRequestUserRole(req: Request): Promise<Role | null> {
  const user = await getRequestUser(req);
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
 * Fallback yang disengaja: bila peran TIDAK terbaca (baris profiles belum
 * dibuat untuk user itu — padahal akun dibuat admin, lalu peran diisi di
 * tabel profiles), sesi login tetap diizinkan supaya Admin Pengawas yang sah
 * tidak terblokir oleh data profil yang belum lengkap. Yang DITOLAK hanya
 * peran yang TERBACA sebagai pm/checker. Bila nanti semua akun dijamin punya
 * baris profiles, fallback ini bisa diperketat jadi tolak-bila-tak-dikenal.
 */
export async function isCronOrAdmin(req: Request): Promise<boolean> {
  const h = req.headers.get('authorization') ?? req.headers.get('Authorization');
  const bearer = h?.startsWith('Bearer ') ? h.slice('Bearer '.length).trim() : null;
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && bearer && bearer === cronSecret) return true;
  const user = await getRequestUser(req);
  if (!user) return false;
  const role = await getRequestUserRole(req);
  if (role === null) return true; // peran tak terbaca: jangan blokir admin yang sah (lihat komentar di atas)
  return role === 'admin_pengawas';
}

/** Respons 401 standar untuk API route yang butuh sesi login. */
export function unauthorizedResponse(message = 'Butuh login: sesi Supabase tidak ditemukan atau sudah kedaluwarsa. Login ulang di dashboard.') {
  return { status: 401 as const, body: { status: 'unauthorized', message } };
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
