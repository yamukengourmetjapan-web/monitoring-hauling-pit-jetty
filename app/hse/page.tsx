'use client';
import { useCallback, useEffect, useState } from 'react';
import { loadReminders, loadOverspeed, markReminder, type ReminderView } from '../../lib/store';
import { SPEED_LIMITS, PDF_SUPPORTED_REMINDER_TYPES } from '../../lib/constants';
import { fetchWithAuth } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { segmentRangeLabel, formatAvgSpeed } from '../../lib/segments';

export default function HsePage() {
  const { role } = useAuth();
  // Hitung segmen = operasi TULIS (POST /api/road-segments) — hanya Admin
  // Pengawas (API menolak pm/checker dengan 401, lihat lib/supabase.ts).
  const isAdmin = role === 'admin_pengawas';
  const [reminders, setReminders] = useState<ReminderView[]>([]);
  const [overspeed, setOverspeed] = useState<any[]>([]);
  const [segments, setSegments] = useState<any[]>([]);
  const [segMsg, setSegMsg] = useState('');
  const [pdfMsg, setPdfMsg] = useState('');
  const [pdfBusyId, setPdfBusyId] = useState('');

  // Unduh PDF surat peringatan: route PDF butuh sesi login (B1) dan <a href>
  // biasa tidak bisa melampirkan header Authorization — jadi fetch dengan
  // token sesi (fetchWithAuth) lalu unduh sebagai blob.
  async function downloadPdf(r: ReminderView) {
    setPdfMsg(''); setPdfBusyId(r.id);
    try {
      const res = await fetchWithAuth(`/api/reminders/${r.id}/pdf`, { cache: 'no-store' });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        setPdfMsg(`Gagal mengunduh PDF: ${j?.error ?? res.statusText} (login ulang bila sesi kedaluwarsa).`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Surat-Peringatan-${r.type}-${r.dt_code}.pdf`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      setPdfMsg('Gagal mengunduh PDF: koneksi gagal.');
    } finally {
      setPdfBusyId('');
    }
  }

  const refresh = useCallback(async () => {
    const [r, o] = await Promise.all([loadReminders(), loadOverspeed()]);
    setReminders(r); setOverspeed(o);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  // Hitung segmen = POST (GET /api/road-segments kini read-only, B1).
  async function loadSegments() {
    setSegMsg('Menghitung segmen dari data GPS…');
    try {
      const res = await fetchWithAuth('/api/road-segments', { method: 'POST', cache: 'no-store' });
      const j = await res.json();
      setSegments(j.segments ?? []);
      setSegMsg(j.segments_note ?? j.message ?? (j.segments?.length ? `${j.segments.length} segmen dihitung.` : 'Belum ada data GPS.'));
    } catch { setSegMsg('Gagal memuat segmen jalan.'); }
  }

  async function mark(id: string, status: 'DIBACA' | 'DITINDAKLANJUTI') {
    await markReminder(id, status);
    setReminders(await loadReminders().then((r) => r));
    void refresh();
  }

  const baru = reminders.filter((r) => r.status === 'BARU');
  return (
    <div>
      <h1 style={{ margin: '4px 0 2px' }}>HSE &amp; Reminder</h1>
      <p className="muted">Batas kecepatan: Pit {SPEED_LIMITS.pit} km/jam · Haul bermuatan {SPEED_LIMITS.loaded} km/jam · Return kosong {SPEED_LIMITS.empty} km/jam (overspeed = di atas batas &gt;10 detik berturut-turut, anti spike GPS). Overweight = NETTO &gt; kapasitas DT.</p>

      <div className="card">
        <h2>Reminder untuk driver DT &amp; pengawas hauling vendor ({baru.length} BARU)</h2>
        <p className="muted">Setiap reminder bisa diunduh sebagai <b>PDF “Surat Peringatan / Reminder Pelanggaran”</b> yang ditujukan kepada <b>driver</b> (tembusan: pengawas hauling vendor) — bukan kepada HSE. PDF berisi detail lokasi &amp; pelanggaran, riwayat driver, dan kolom tanda tangan driver + pengawas.</p>
        {reminders.length === 0 && <p className="muted">Belum ada reminder.</p>}
        {pdfMsg && <div className="alert warn">{pdfMsg}</div>}
        {reminders.map((r) => (
          <div key={r.id} className="card" style={{ marginBottom: 10 }}>
            <span className={`badge ${r.status === 'BARU' ? 'baru' : r.status === 'DIBACA' ? 'dibaca' : 'tindak'}`}>{r.type} · {r.status}</span>
            <p style={{ margin: '8px 0' }}>{r.message}</p>
            <p className="muted">{r.dt_code} · {r.driver} · {r.vendor} · {new Date(r.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB</p>
            {(PDF_SUPPORTED_REMINDER_TYPES as readonly string[]).includes(r.type) ? (
              <button className="btn small" onClick={() => void downloadPdf(r)} disabled={pdfBusyId === r.id}>{pdfBusyId === r.id ? 'Mengunduh…' : 'Unduh PDF Surat Peringatan'}</button>
            ) : (
              <span className="muted">Surat PDF tidak tersedia untuk reminder jenis {r.type} (hanya OVERWEIGHT dan OVERSPEED).</span>
            )}{' '}
            <button className="btn small secondary" onClick={() => void mark(r.id, 'DIBACA')}>Tandai dibaca</button>{' '}
            <button className="btn small" onClick={() => void mark(r.id, 'DITINDAKLANJUTI')}>Tandai ditindaklanjuti</button>
          </div>
        ))}
      </div>

      <div className="card">
        <h2>Event overspeed</h2>
        {overspeed.length === 0 && <p className="muted">Belum ada event overspeed.</p>}
        <table><thead><tr><th>DT</th><th>Zona</th><th>Kecepatan</th><th>Batas</th><th>Durasi</th><th>Lokasi</th></tr></thead>
        <tbody>{overspeed.map((o: any) => (
          <tr key={o.id}><td>{o.dt_code}<br /><span className="muted">{o.driver_name ?? o.driver ?? ''} · {o.vendor_name ?? o.vendor ?? ''}</span></td><td>{o.zone}</td><td>{o.speed_kmh} km/jam</td><td>{o.limit_kmh} km/jam</td><td>{o.duration_s} detik</td><td>{o.location ?? '—'}</td></tr>
        ))}</tbody></table>
      </div>

      <div className="card">
        <h2>Segmen jalan (ala RoadIQ, koridor Pit–Jetty)</h2>
        <p className="muted">GPS saja TIDAK mendeteksi lubang. Yang diukur: kecepatan rata-rata, jumlah berhenti, dan hotspot lambat — proxy prioritas perbaikan jalan. Perlu accelerometer (misal HP ROADIQ di 1–2 truk contoh) untuk skor getaran per segmen yang sebenarnya. Segmen GPS = 100 m; segmen ROADIQ = 20 m.</p>
        <button className="btn secondary" onClick={() => void loadSegments()} disabled={!isAdmin}>Hitung segmen dari data GPS</button>
        {!isAdmin && <p className="muted">Hanya Admin Pengawas yang boleh menghitung segmen (operasi tulis). Peran kamu ({role}) hanya boleh membaca.</p>}
        {segMsg && <p className="muted">{segMsg}</p>}
        {segments.length > 0 && (
          <table><thead><tr><th>Segmen</th><th>Jarak dari Pit</th><th>Kecepatan rata-rata</th><th>Berhenti</th><th>Sampel</th></tr></thead>
          <tbody>{segments.map((s: any) => (
            <tr key={s.segment_key ?? `gps:${s.segment_no}`}><td>Segmen {s.segment_no}</td><td>{segmentRangeLabel(s)}</td><td>{formatAvgSpeed(s.avg_speed_kmh)}</td><td>{s.stop_count ?? '—'}</td><td>{s.sample_count ?? s.observation_count ?? '—'}</td></tr>
          ))}</tbody></table>
        )}
      </div>
    </div>
  );
}
