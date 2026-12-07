'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { getSupabase, fetchWithAuth, isSupabaseConfigured } from '../../lib/supabase';
import { loadTrips, latestTripForDtCode, type TripView } from '../../lib/store';
import { formatWIB, todayWIBISO } from '../../lib/constants';

const LiveMap = dynamic(() => import('../../components/LiveMap'), { ssr: false });

interface Pos { imei: string; dt_code: string | null; lat: number; lng: number; speed_kmh: number; recorded_at: string; }

export default function PetaPage() {
  const [positions, setPositions] = useState<Pos[]>([]);
  const [segments, setSegments] = useState<any[]>([]);
  const [segStatus, setSegStatus] = useState('');
  const [route, setRoute] = useState<{ lat: number; lng: number }[]>([]);
  const [status, setStatus] = useState('Memuat…');
  const [configured, setConfigured] = useState(false);
  const [selectedImei, setSelectedImei] = useState('');
  const [trips, setTrips] = useState<TripView[]>([]);
  const [settings, setSettings] = useState<{ pit_lat: number | null; pit_lng: number | null; jetty_lat: number | null; jetty_lng: number | null; speed_limit_pit: number | null; speed_limit_loaded: number | null; speed_limit_empty: number | null } | null>(null);
  const today = todayWIBISO();

  const refresh = useCallback(async () => {
    try {
      const res = await fetchWithAuth('/api/gps-positions', { cache: 'no-store' });
      const j = await res.json();
      setConfigured(!!j.configured);
      setStatus(j.message ?? j.status ?? '');
      setPositions(j.positions ?? []);
    } catch { setStatus('Gagal memuat posisi GPS.'); }
    try {
      const segRes = await fetchWithAuth('/api/road-segments', { cache: 'no-store' });
      const segJson = await segRes.json();
      setSegments(segJson.segments ?? []);
      setSegStatus(segJson.status ?? '');
    } catch { setSegments([]); }
    void loadTrips().then(setTrips);
    const sb = getSupabase();
    if (sb) {
      const { data } = await sb.from('settings').select('pit_lat,pit_lng,jetty_lat,jetty_lng,speed_limit_pit,speed_limit_loaded,speed_limit_empty').eq('id', 1).single();
      if (data) setSettings(data);
    }
  }, []);

  useEffect(() => { void refresh(); const id = setInterval(() => void refresh(), 30000); return () => clearInterval(id); }, [refresh]);

  const loadRoute = useCallback(async (imei: string) => {
    setSelectedImei(imei);
    if (!imei) { setRoute([]); return; }
    try {
      const res = await fetchWithAuth(`/api/gps-positions?imei=${encodeURIComponent(imei)}&date=${today}`, { cache: 'no-store' });
      const j = await res.json();
      setRoute((j.route ?? []).map((p: any) => ({ lat: Number(p.lat), lng: Number(p.lng) })));
    } catch { setRoute([]); }
  }, [today]);

  const demoCorridor = !isSupabaseConfigured || !settings?.pit_lat || !settings?.jetty_lat;
  const pit = useMemo(() => {
    if (settings?.pit_lat && settings?.pit_lng) return { lat: settings.pit_lat, lng: settings.pit_lng, label: 'Pit Durian' };
    return { lat: -1.1378, lng: 114.5815, label: 'Pit Durian' };
  }, [settings]);
  const jetty = useMemo(() => {
    if (settings?.jetty_lat && settings?.jetty_lng) return { lat: settings.jetty_lat, lng: settings.jetty_lng, label: 'Jetty' };
    // Titik CONTOH di mode demo — jelas dilabeli, ganti dengan koordinat survei.
    return { lat: -1.098, lng: 114.64, label: 'Jetty' };
  }, [settings]);

  const loadStatus = (dtCode: string | null): string => {
    if (!dtCode) return 'Tidak diketahui';
    const t = latestTripForDtCode(trips, dtCode);
    if (!t) return 'Tidak diketahui';
    return t.status === 'OPEN' ? 'Bermuatan' : 'Kosong';
  };
  const positionsWithStatus = positions.map((p) => ({ ...p, load_status: loadStatus(p.dt_code) }));

  // Terakhir update = recorded_at terbaru dari posisi yang diterima.
  const lastUpdate = useMemo(() => {
    if (positions.length === 0) return null;
    const latest = positions.reduce((a, b) => (a.recorded_at > b.recorded_at ? a : b));
    return latest.recorded_at;
  }, [positions]);

  return (
    <div>
      <h1 style={{ margin: '4px 0 2px' }}>Peta Live — Pergerakan DT (Pit → Jetty)</h1>
      <p className="muted">Sumber: ROADIQ — HP di DT mengirim lokasi + getaran jalan ke endpoint ingest, diteruskan ke Supabase. Posisi diperbarui tiap ~30 menit dari ROADIQ (bukan live per detik). Peta: OpenStreetMap / satelit Esri via Leaflet, tanpa API key berbayar. Refresh otomatis 30 detik.</p>

      {!configured && (
        <div className="alert warn">
          <b>GPS belum terhubung.</b> {status || 'ROADIQ belum mengirim data dan/atau Supabase belum dikonfigurasi.'}
          <br />Tidak ada posisi DT yang ditampilkan — aplikasi tidak mengarang posisi.
          Cara menghubungkan: pastikan HP ROADIQ di DT aktif dan mengirim data ke endpoint ingest ROADIQ,
          isi mapping IMEI → Nomor DT di Master Data (hanya Admin Pengawas), lalu isi koordinat Pit &amp; Jetty di Pengaturan.
        </div>
      )}
      {configured && positions.length === 0 && (
        <div className="alert warn"><b>GPS terhubung, tapi belum ada posisi tersimpan.</b> ROADIQ mengirim posisi tiap ~30 menit — tunggu kiriman berikutnya dari HP ROADIQ di DT. Periksa juga mapping IMEI di Master Data dan apakah aplikasi ROADIQ di HP masih aktif.</div>
      )}
      {demoCorridor && (
        <div className="banner"><b>Koridor di peta ini CONTOH.</b> Titik Pit memakai titik acuan Tangucin dan Jetty memakai titik contoh — keduanya harus diganti Admin Pengawas dengan koordinat survei Pit Durian &amp; Jetty di halaman Pengaturan.</div>
      )}
      {segStatus === 'no_geofence' && segments.length > 0 && (
        <div className="alert warn"><b>Koordinat Pit belum diisi</b> — segmen GPS 100 m belum bisa dihitung, tapi segmen ROADIQ yang sudah tersimpan tetap tampil di peta (punya geometri + skor sendiri).</div>
      )}

      <div className="card">
        <LiveMap
          positions={positionsWithStatus}
          route={route}
          pit={pit}
          jetty={jetty}
          demoCorridor={demoCorridor}
          segments={segments}
          speedLimits={settings ? {
            pit: Number(settings.speed_limit_pit ?? 25),
            loaded: Number(settings.speed_limit_loaded ?? 40),
            empty: Number(settings.speed_limit_empty ?? 50),
          } : undefined}
        />
        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="muted">Terakhir update: {lastUpdate ? `${formatWIB(lastUpdate)} WIB` : 'belum ada posisi'}</span>
          <label style={{ margin: 0 }}>Jejak rute DT hari ini ({today}):</label>
          <select value={selectedImei} onChange={(e) => void loadRoute(e.target.value)} style={{ width: 'auto', minWidth: 220 }}>
            <option value="">— Pilih DT —</option>
            {positions.map((p) => <option key={p.imei} value={p.imei}>{p.dt_code ?? p.imei} (IMEI {p.imei})</option>)}
          </select>
          <button className="btn secondary small" onClick={() => void refresh()}>Refresh posisi</button>
          <span className="muted">Status: {status}</span>
        </div>
      </div>

      <div className="card">
        <h2>Posisi terakhir tiap DT</h2>
        {positions.length === 0 ? (
          <p className="muted">Belum ada posisi. {configured ? 'Menunggu kiriman ROADIQ berikutnya (tiap ~30 menit).' : 'GPS belum terhubung.'}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr><th>DT</th><th>IMEI</th><th>Kecepatan</th><th>Status muatan*</th><th>Terakhir (WIB)</th><th>Koordinat</th></tr></thead>
            <tbody>
              {positionsWithStatus.map((p) => (
                <tr key={p.imei}>
                  <td><b>{p.dt_code ?? '—'}</b></td><td>{p.imei}</td>
                  <td>{p.speed_kmh} km/jam</td><td>{p.load_status}</td>
                  <td>{formatWIB(p.recorded_at)}</td>
                  <td>{Number(p.lat).toFixed(5)}, {Number(p.lng).toFixed(5)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
        <p className="muted">* Status muatan berdasarkan tahap ritase terakhir DT itu (OPEN setelah keluar tambang = bermuatan; ritase CLOSE terakhir = kosong). Bukan sensor muatan.</p>
      </div>
    </div>
  );
}
