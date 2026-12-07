// Perbandingan secret dalam waktu konstan (anti timing attack).
// Dipakai untuk X-ROADIQ-KEY dan CRON_SECRET — JANGAN pernah membandingkan
// secret dengan `===` langsung: waktu perbandingan membocorkan berapa
// karakter awal yang benar.
//
// Cara kerja: kedua sisi di-hash dulu dengan SHA-256 (Web Crypto — tersedia
// di Node 18+ dan browser, tanpa import node:crypto supaya file ini tetap
// bisa diimpor dari kode client), lalu digest 32-byte dibandingkan byte
// per byte TANPA early-exit (akumulasi XOR). Hash membuat panjang selalu
// sama (32 byte), jadi secret dengan panjang berbeda tidak crash dan tidak
// bocor lewat panjangnya.
//
// Fallback: bila Web Crypto tidak tersedia (lingkungan lama), dipakai
// perbandingan manual tanpa early-exit pada string UTF-8-nya (tetap
// menolak bila panjang berbeda, tanpa membocorkan posisi beda).
export async function secretsEqual(provided: string | null | undefined, expected: string | null | undefined): Promise<boolean> {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!provided || !expected) return false;
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return slowEqualString(provided, expected);
    const enc = new TextEncoder();
    const [a, b] = await Promise.all([
      subtle.digest('SHA-256', enc.encode(provided)),
      subtle.digest('SHA-256', enc.encode(expected)),
    ]);
    const x = new Uint8Array(a);
    const y = new Uint8Array(b);
    // Panjang digest SHA-256 selalu sama (32 byte) — tidak ada cabang
    // berdasarkan panjang input, dan loop tidak berhenti di beda pertama.
    let diff = 0;
    for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
    return diff === 0;
  } catch {
    return slowEqualString(provided, expected);
  }
}

/** Perbandingan string tanpa early-exit (fallback bila Web Crypto tidak ada). */
function slowEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** Samarkan API key di pesan error sebelum dicatat ke log atau dikembalikan
 *  di respons HTTP (3b): URL gpsserver.id berisi `key=<GPS_API_KEY>` —
 *  bila fetch gagal dan pesannya membawa URL itu, key bocor ke log DB +
 *  respons. Ganti nilai key apa pun dengan `***`. Dipakai
 *  app/api/gps-poll/route.ts (logPoll + respons 502). */
export function maskApiKeyInMessage(msg: string): string {
  return String(msg ?? '').replace(/key=[^&\s]+/gi, 'key=***');
}
