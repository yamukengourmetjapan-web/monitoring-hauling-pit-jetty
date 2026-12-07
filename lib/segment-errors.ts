// Klasifikasi error upsert road_segments — dipakai POST /api/road-segments
// (dan cerminan logika yang sama di POST /api/roadiq-ingest).
//
// Konteks: tabel road_segments berevolusi lewat migrasi 002 (kolom skor
// ROADIQ + segment_key) dan 003 (index segment_key non-partial + hapus
// unique(segment_no) global). Bila deploy baru jalan SEBELUM 002/003
// diterapkan, upsert gagal dengan kode Postgres berikut — dan itu BUKAN
// kesalahan data, melainkan skema yang belum lengkap. Respons yang benar:
// HTTP 200 + segments_note yang jujur (agregat dihitung tapi tidak
// tersimpan), BUKAN 500.
//
// Kembalikan string note bila error ini "diharapkan" (degrade gracefully),
// atau null bila error lain (pemanggil tetap menjawab 500).
export function classifySegmentUpsertError(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  const msg = String((err as { message?: unknown } | null)?.message ?? '').toLowerCase();
  const codeStr = typeof code === 'string' ? code : '';

  // 42703 undefined_column — kolom segment_key / kolom skor belum ada
  // (migrasi 002 belum diterapkan).
  const isMissingColumn =
    codeStr === '42703' ||
    msg.includes('undefined_column') ||
    (msg.includes('column') && msg.includes('does not exist'));
  if (isMissingColumn) {
    return 'migrasi 002/003 belum diterapkan (kolom segment_key belum ada) — agregat dihitung tapi tidak tersimpan';
  }

  // 42P10 — ON CONFLICT (segment_key) ditolak karena index segment_key
  // masih partial (dari 002); index non-partial baru ada di 003.
  if (
    codeStr === '42P10' ||
    msg.includes('no unique or exclusion constraint matching the on conflict specification')
  ) {
    return 'migrasi 003 belum diterapkan (index segment_key belum cocok untuk upsert) — agregat dihitung tapi tidak tersimpan';
  }

  // 23505 unique_violation pada segment_no — unique(segment_no) global
  // masih ada (003 belum diterapkan), segmen GPS bentrok dengan segmen
  // ROADIQ / trip lain yang nomornya sama.
  if (
    codeStr === '23505' &&
    (msg.includes('road_segments_segment_no_key') || msg.includes('segment_no'))
  ) {
    return 'migrasi 003 belum diterapkan (segment_no masih unique global — segmen bentrok) — agregat dihitung tapi tidak tersimpan';
  }

  return null;
}
