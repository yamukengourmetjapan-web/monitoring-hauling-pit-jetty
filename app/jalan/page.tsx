'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatWIB, formatID, ROADIQ_PRIORITY_ALERT, ROADIQ_PRIORITY_WATCH, ROADIQ_PRIORITY_MAX } from '../../lib/constants';
import { fetchWithAuth } from '../../lib/supabase';

interface Segment {
  segment_no: number;
  segment_key?: string | null;
  distance_from_pit_m: number;
  avg_speed_kmh: number | null;
  stop_count?: number | null;
  sample_count?: number | null;
  priority_score?: number | null;
  median_anomaly_score?: number | null;
  observation_count?: number | null;
  // String dari ROADIQ/DB: "HIGH" / "MEDIUM" / "LOW" (bukan angka).
  confidence?: string | null;
  computed_at?: string | null;
}

// Rekomendasi perbaikan berdasarkan skor ROADIQ (skala 0–10, ikut V0Algorithm)
// dan/atau kecepatan rata-rata GPS.
function rekomendasi(s: Segment): string {
  const score = s.priority_score ?? null;
  const speed = s.avg_speed_kmh ?? null;
  // Tidak ada data sama sekali: jangan menilai.
  if (score == null && speed == null) return 'Belum dinilai';
  if ((score != null && score >= ROADIQ_PRIORITY_ALERT) || (speed != null && speed < 15)) return 'Perbaiki dulu';
  if ((score != null && score >= ROADIQ_PRIORITY_WATCH) || (speed != null && speed >= 15 && speed <= 25)) return 'Pantau';
  return 'Baik';
}

export default function JalanPage() {
  const [segments, setSegments] = useState<Segment[]>([]);
  const [status, setStatus] = useState('Memuat…');
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetchWithAuth('/api/road-segments', { cache: 'no-store' });
      const j = await res.json();
      setSegments(j.segments ?? []);
      setStatus(j.message ?? j.status ?? '');
    } catch {
      setStatus('Gagal memuat data segmen jalan.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => { void refresh(); const id = setInterval(() => void refresh(), 30000); return () => clearInterval(id); }, [refresh]);

  // Urutan prioritas perbaikan: skor ROADIQ tertinggi dulu; yang tanpa skor
  // diurutkan sesudahnya berdasarkan kecepatan rata-rata terendah.
  const sorted = useMemo(() => {
    const withScore = segments.filter((s) => s.priority_score != null)
      .sort((a, b) => (b.priority_score ?? 0) - (a.priority_score ?? 0));
    const withoutScore = segments.filter((s) => s.priority_score == null)
      .sort((a, b) => (a.avg_speed_kmh ?? Infinity) - (b.avg_speed_kmh ?? Infinity));
    return [...withScore, ...withoutScore];
  }, [segments]);

  const lastComputed = useMemo(() => {
    const times = segments.map((s) => s.computed_at).filter((t): t is string => !!t);
    if (times.length === 0) return null;
    return times.sort().at(-1) ?? null;
  }, [segments]);

  return (
    <div>
      <h1 style={{ margin: '4px 0 2px' }}>Kondisi Jalan — Perbaikan Segmen</h1>
      <p className="muted">Segmen jalan Pit → Jetty per 100 meter, diurutkan dari yang paling perlu diperbaiki. Refresh otomatis 30 detik.</p>

      <div className="card">
        <p style={{ marginTop: 0 }}>
          Skor prioritas ROADIQ dihitung dari getaran/akselerometer HP di DT — <b>bukan alat ukur bersertifikat dan bukan deteksi lubang pasti</b>.
          Kecepatan rata-rata GPS hanya proxy: segmen yang lambat atau sering berhenti bisa jadi jalan rusak, bisa juga antrean atau kondisi muatan.
          Gunakan tabel ini sebagai panduan inspeksi lapangan, bukan vonis kondisi jalan.
          <br />Skala skor: <b>0–{ROADIQ_PRIORITY_MAX}</b> (ikut V0Algorithm ROADIQ; contoh nyata 3,64 dan 8,75) — “Perbaiki dulu” bila skor ≥ {formatID(ROADIQ_PRIORITY_ALERT, 1)},
          “Pantau” bila {formatID(ROADIQ_PRIORITY_WATCH, 1)}–&lt;{formatID(ROADIQ_PRIORITY_ALERT, 1)}, “Baik” bila di bawah itu.
        </p>
        <p className="muted" style={{ marginBottom: 0 }}>
          {lastComputed ? `Terakhir dihitung: ${formatWIB(lastComputed)} WIB.` : 'Belum ada perhitungan segmen.'}
          {' '}Status: {status}
        </p>
      </div>

      <div className="card">
        <h2>Daftar segmen</h2>
        {!loaded ? (
          <p className="muted">Memuat data segmen jalan…</p>
        ) : segments.length === 0 ? (
          <div className="alert warn">
            <b>Belum ada data ROADIQ — segmen jalan akan muncul setelah HP ROADIQ di DT mengirim data.</b>
            <br />Pastikan aplikasi ROADIQ di HP DT aktif dan mengirim lokasi + getaran ke endpoint ingest, lalu tunggu kiriman berikutnya (tiap ~30 menit).
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th>Segmen</th><th>Skor prioritas (0–10)</th><th>Keyakinan</th><th>Observasi</th><th>Kecepatan rata-rata</th><th>Berhenti</th><th>Rekomendasi</th></tr></thead>
            <tbody>
              {sorted.map((s) => {
                const start = Number(s.distance_from_pit_m) || 0;
                const obs = s.observation_count ?? s.sample_count ?? null;
                const rec = rekomendasi(s);
                return (
                  <tr key={s.segment_key ?? `gps:${s.segment_no}`}>
                    <td><b>Segmen {s.segment_no}</b> · {start.toLocaleString('id-ID')}–{(start + 100).toLocaleString('id-ID')} m</td>
                    <td>{s.priority_score != null ? formatID(Number(s.priority_score), 2) : '—'}</td>
                    <td>{s.confidence ? String(s.confidence).toUpperCase() : '—'}</td>
                    <td>{obs != null ? obs : '—'}</td>
                    <td>{s.avg_speed_kmh != null ? `${s.avg_speed_kmh} km/jam` : '—'}</td>
                    <td>{s.stop_count != null ? `${s.stop_count}x` : '—'}</td>
                    <td><b>{rec}</b></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
        <p className="muted">Rekomendasi: “Perbaiki dulu” bila skor prioritas ≥ {formatID(ROADIQ_PRIORITY_ALERT, 1)} atau kecepatan rata-rata &lt; 15 km/jam; “Pantau” bila skor {formatID(ROADIQ_PRIORITY_WATCH, 1)}–&lt;{formatID(ROADIQ_PRIORITY_ALERT, 1)} atau kecepatan 15–25 km/jam; “Baik” bila di bawah itu; “Belum dinilai” bila tidak ada data.</p>
      </div>
    </div>
  );
}
