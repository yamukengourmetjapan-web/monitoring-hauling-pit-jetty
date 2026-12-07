// Periode EOM (End of Month) tambang: tanggal 26 sampai 25 bulan berikutnya.
// BUKAN bulan kalender (1-31). Contoh: EOM Desember 2026 = 26 Nov 2026 s.d. 25 Des 2026.
export function eomPeriodStart(d: Date | string): Date {
  const date = typeof d === 'string' ? new Date(d + 'T00:00:00+07:00') : new Date(d);
  const y = date.getFullYear();
  const m = date.getMonth();
  const day = date.getDate();
  if (day >= 26) return new Date(y, m, 26);
  return new Date(y, m - 1, 26);
}
export function eomPeriodEnd(start: Date): Date {
  return new Date(start.getFullYear(), start.getMonth() + 1, 25);
}
export function eomLabel(start: Date): string {
  const fmt = (x: Date) => x.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
  return `${fmt(start)} – ${fmt(eomPeriodEnd(start))}`;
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
