'use client';
import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { loadSettings, saveSettings, type SettingsView } from '../../lib/store';
import { fetchWithAuth } from '../../lib/supabase';

export default function PengaturanPage() {
  const { role } = useAuth();
  const isAdmin = role === 'admin_pengawas';
  const [s, setS] = useState<SettingsView | null>(null);
  const [msg, setMsg] = useState('');
  const [gpsMsg, setGpsMsg] = useState('');
  const [gpsBusy, setGpsBusy] = useState(false);

  useEffect(() => { void loadSettings().then(setS); }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault(); setMsg('');
    if (!s) return;
    if (s.daily_target_ton <= 0) { setMsg('Target harian harus > 0 ton.'); return; }
    if (s.work_start_hour < 0 || s.work_start_hour > 23 || s.work_end_hour <= s.work_start_hour || s.work_end_hour > 24) { setMsg('Jam kerja tidak valid (mulai 0–23, selesai harus sesudah mulai, maks 24).'); return; }
    const res = await saveSettings(s);
    setMsg(res.ok ? 'Pengaturan tersimpan.' : 'Gagal menyimpan: ' + (res.error ?? ''));
  }

  async function pollGps() {
    setGpsBusy(true); setGpsMsg('Memanggil /api/gps-poll…');
    try {
      const res = await fetchWithAuth('/api/gps-poll', { cache: 'no-store' });
      const j = await res.json();
      setGpsMsg(`${j.status}: ${j.message} (posisi tersimpan: ${j.positions_saved ?? 0}, overspeed: ${j.overspeed_detected ?? 0})`);
    } catch (e: any) { setGpsMsg('Gagal memanggil /api/gps-poll: ' + (e?.message ?? e)); }
    setGpsBusy(false);
  }

  if (!s) return <p className="muted">Memuat pengaturan…</p>;
  return (
    <div>
      <h1 style={{ margin: '4px 0 2px' }}>Pengaturan &amp; GPS</h1>
      <p className="muted">Hanya Admin Pengawas yang boleh mengubah pengaturan ini.</p>
      {!isAdmin && <div className="alert warn">Peran kamu ({role}) hanya boleh melihat pengaturan.</div>}

      <form className="card" onSubmit={save}>
        <h2>Target produksi &amp; jam kerja</h2>
        <label>Target produksi harian (ton) *</label>
        <input type="number" min="1" step="1" value={s.daily_target_ton} onChange={(e) => setS({ ...s, daily_target_ton: Number(e.target.value) })} disabled={!isAdmin} />
        <p className="muted">Default 100 ton/hari. Chart progres per jam di dashboard membagi target ini rata ke jam kerja di bawah.</p>
        <div className="grid two">
          <div><label>Jam kerja mulai (WIB)</label>
          <input type="number" min="0" max="23" value={s.work_start_hour} onChange={(e) => setS({ ...s, work_start_hour: Number(e.target.value) })} disabled={!isAdmin} /></div>
          <div><label>Jam kerja selesai (WIB)</label>
          <input type="number" min="1" max="24" value={s.work_end_hour} onChange={(e) => setS({ ...s, work_end_hour: Number(e.target.value) })} disabled={!isAdmin} /></div>
        </div>
        <h2>Batas kecepatan (km/jam)</h2>
        <div className="grid two">
          <div><label>Pit</label><input type="number" min="1" value={s.speed_limit_pit} onChange={(e) => setS({ ...s, speed_limit_pit: Number(e.target.value) })} disabled={!isAdmin} /></div>
          <div><label>Haul bermuatan</label><input type="number" min="1" value={s.speed_limit_loaded} onChange={(e) => setS({ ...s, speed_limit_loaded: Number(e.target.value) })} disabled={!isAdmin} /></div>
          <div><label>Return kosong</label><input type="number" min="1" value={s.speed_limit_empty} onChange={(e) => setS({ ...s, speed_limit_empty: Number(e.target.value) })} disabled={!isAdmin} /></div>
        </div>
        <h2>Geofence Pit &amp; Jetty (koordinat survei)</h2>
        <p className="muted">Isi dari hasil survei GPS di lapangan. Titik acuan Tangucin (lat -1,1378, lon 114,5815) BUKAN koordinat Pit/Jetty — jangan pakai itu sebagai koordinat final.</p>
        <div className="grid two">
          <div><label>Pit — Latitude</label><input type="number" step="0.000001" value={s.pit_lat ?? ''} onChange={(e) => setS({ ...s, pit_lat: e.target.value ? Number(e.target.value) : null })} disabled={!isAdmin} /></div>
          <div><label>Pit — Longitude</label><input type="number" step="0.000001" value={s.pit_lng ?? ''} onChange={(e) => setS({ ...s, pit_lng: e.target.value ? Number(e.target.value) : null })} disabled={!isAdmin} /></div>
          <div><label>Jetty — Latitude</label><input type="number" step="0.000001" value={s.jetty_lat ?? ''} onChange={(e) => setS({ ...s, jetty_lat: e.target.value ? Number(e.target.value) : null })} disabled={!isAdmin} /></div>
          <div><label>Jetty — Longitude</label><input type="number" step="0.000001" value={s.jetty_lng ?? ''} onChange={(e) => setS({ ...s, jetty_lng: e.target.value ? Number(e.target.value) : null })} disabled={!isAdmin} /></div>
        </div>
        <div style={{ marginTop: 14 }}><button className="btn" disabled={!isAdmin}>Simpan pengaturan</button></div>
        {msg && <div className="alert ok">{msg}</div>}
      </form>

      <div className="card">
        <h2>GPS — gpsserver.id</h2>
        <p className="muted">
          Polling otomatis tiap menit dijadwalkan dari luar (cron eksternal / penjadwal manual) → <code>/api/gps-poll</code> (OBJECT_GET_LOCATIONS,*).
          API key dibaca dari environment variable <code>GPS_API_KEY</code> di Netlify — bukan password, dan tidak pernah disimpan di repo.
          Kalau key belum ada, polling mengembalikan <code>not_configured</code> dan tidak mengarang posisi.
        </p>
        <button className="btn secondary" onClick={() => void pollGps()} disabled={!isAdmin || gpsBusy}>{gpsBusy ? 'Memanggil…' : 'Poll GPS sekarang'}</button>
        {!isAdmin && <p className="muted">Hanya Admin Pengawas yang boleh memicu poll GPS (operasi tulis). Peran kamu ({role}) hanya boleh membaca.</p>}
        {gpsMsg && <div className="alert ok" style={{ marginTop: 10 }}>{gpsMsg}</div>}
        <p className="muted">Cek juga: mapping IMEI → Nomor DT di Master Data, dan koneksi internet/GSM di Pit–Jetty (update posisi tiap 10 detik dari vendor).</p>
      </div>
    </div>
  );
}
