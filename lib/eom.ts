// Periode EOM (End of Month) tambang: tanggal 26 sampai 25 bulan berikutnya.
// BUKAN bulan kalender (1-31). Contoh: EOM Desember 2026 = 26 Nov 2026 s.d. 25 Des 2026.
//
// WAKTU: semua hitungan di sini memakai KOMPONEN KALENDER (tahun/bulan/
// tanggal sebagai integer), BUKAN objek Date yang diparse dari string
// ber-offset — supaya hasilnya sama di zona waktu mesin apa pun.
// Dulu: new Date('2026-11-26T00:00:00+07:00') lalu .getDate() — dengan
// TZ=UTC itu dibaca 25 Nov 2026 17:00 UTC sehingga periode mundur sebulan.
export function eomPeriodStart(d: Date | string): Date {
  let y: number;
  let m: number; // 0-11
  let day: number;
  if (typeof d === 'string') {
    // 'YYYY-MM-DD' (atau diawali itu) -> parse komponennya langsung.
    const mch = d.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (mch) {
      y = Number(mch[1]);
      m = Number(mch[2]) - 1;
      day = Number(mch[3]);
    } else {
      // String tanggal bentuk lain (fallback): pakai komponen lokal Date.
      const dt = new Date(d);
      y = dt.getFullYear();
      m = dt.getMonth();
      day = dt.getDate();
    }
  } else {
    y = d.getFullYear();
    m = d.getMonth();
    day = d.getDate();
  }
  if (day >= 26) return new Date(y, m, 26);
  return new Date(y, m - 1, 26);
}
export function eomPeriodEnd(start: Date): Date {
  return new Date(start.getFullYear(), start.getMonth() + 1, 25);
}
// Nama bulan Indonesia singkat (seperti 'id-ID' month:'short'):
// dipakai eomLabel supaya label TIDAK bergantung zona waktu mesin SAMA
// SEKALI — dulu toLocaleDateString(..., { timeZone: 'Asia/Jakarta' })
// pada Date tengah malam lokal: di TZ=Asia/Makassar (+08:00) tanggal
// 26 Nov 00:00 lokal = 25 Nov 23:00 WIB sehingga label mundur sehari
// ("25 Nov 2026 – 24 Des 2026"). Format dari komponen integer
// (getFullYear/getMonth/getDate) tidak pernah bergeser, di zona apa pun.
const BULAN_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
function fmtTanggalID(x: Date): string {
  return `${x.getDate()} ${BULAN_ID[x.getMonth()]} ${x.getFullYear()}`;
}
export function eomLabel(start: Date): string {
  return `${fmtTanggalID(start)} – ${fmtTanggalID(eomPeriodEnd(start))}`;
}
export function eomKey(start: Date): string {
  // Format dari komponen tanggal LOKAL (bukan toISOString/UTC): periode
  // 26 Nov–25 Des WIB harus tetap "2026-11-26_2026-12-25", bukan bergeser
  // sehari (25 Nov–24 Des) saat server berjalan di zona WIB.
  return `${fmtDateLocal(start)}_${fmtDateLocal(eomPeriodEnd(start))}`;
}
export function eomDates(start: Date): string[] {
  const out: string[] = [];
  const end = eomPeriodEnd(start);
  const cur = new Date(start);
  while (cur <= end) {
    out.push(fmtDateLocal(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}
// YYYY-MM-DD dari komponen tanggal lokal (getFullYear/getMonth/getDate),
// bukan dari toISOString() yang memakai UTC dan menggeser tanggal di WIB.
function fmtDateLocal(x: Date): string {
  const y = x.getFullYear();
  const m = String(x.getMonth() + 1).padStart(2, '0');
  const d = String(x.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
export function dateInEom(dateStr: string, start: Date): boolean {
  // Bandingkan sebagai string YYYY-MM-DD supaya tidak bergantung zona waktu
  // server (Date lokal tengah malam vs timestamptz +07:00 bisa bergeser sehari).
  const d = dateStr.slice(0, 10);
  return d >= fmtDateLocal(start) && d <= fmtDateLocal(eomPeriodEnd(start));
}
