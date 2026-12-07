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
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  return `${iso(start)}_${iso(eomPeriodEnd(start))}`;
}
export function eomDates(start: Date): string[] {
  const out: string[] = [];
  const end = eomPeriodEnd(start);
  const cur = new Date(start);
  while (cur <= end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setDate(cur.getDate() + 1);
  }
  return out;
}
export function dateInEom(dateStr: string, start: Date): boolean {
  const d = new Date(dateStr + 'T00:00:00+07:00');
  return d >= start && d <= eomPeriodEnd(start);
}
