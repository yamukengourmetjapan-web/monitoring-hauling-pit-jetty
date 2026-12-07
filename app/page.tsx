'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadTrips, loadReminders, loadSettings, loadDailyTargets, demoMode, type TripView, type ReminderView, type SettingsView, type DailyTarget } from '../lib/store';
import { computeDayProgress, dayTon } from '../lib/progress';
import { fetchWithAuth } from '../lib/supabase';
import { eomPeriodStart, eomLabel, eomKey, dateInEom } from '../lib/eom';
import { BarChart } from '../components/Charts';
import { DAILY_TARGET_TON_DEFAULT, CYCLE_STAGE_PARKING_HOURS, formatTon, formatID, todayWIB } from '../lib/constants';

function avgStage(trips: TripView[], key: 'loading_h' | 'haul_loaded_h' | 'dumping_h' | 'return_empty_h'): number | null {
  const vals = trips.map((t) => t[key]).filter((v): v is number => typeof v === 'number' && v > 0 && v <= CYCLE_STAGE_PARKING_HOURS);
  if (!vals.length) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

export default function Dashboard() {
  const [trips, setTrips] = useState<TripView[]>([]);
  const [reminders, setReminders] = useState<ReminderView[]>([]);
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [dailyTargets, setDailyTargets] = useState<DailyTarget[]>([]);
  const [updatedAt, setUpdatedAt] = useState('');
  const [gps, setGps] = useState<{ status: string; message: string } | null>(null);

  const refresh = useCallback(async () => {
    const [t, r, s, dt] = await Promise.all([loadTrips(), loadReminders(), loadSettings(), loadDailyTargets()]);
    setTrips(t); setReminders(r); setSettings(s); setDailyTargets(dt);
    setUpdatedAt(new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' }));
    // Dashboard HANYA MEMBACA status GPS terakhir (GET /api/gps-positions,
    // read-only) — JANGAN PERNAH memicu /api/gps-poll dari sini: poll itu
    // operasi TULIS (simpan posisi + bisa membuat reminder overspeed) dan
    // interval 30 detik per tab sebelumnya memicu poll berulang + 401 terus
    // di mode demo. Poll hanya dari aksi eksplisit: tombol "Poll GPS
    // sekarang" di Pengaturan, atau cron eksternal.
    try {
      const res = await fetchWithAuth('/api/gps-positions', { cache: 'no-store' });
      if (res.ok) {
        const j = await res.json();
        const n = (j.positions ?? []).length;
        setGps({
          status: j.status,
          message: j.configured === false
            ? (j.message ?? 'GPS belum terhubung')
            : n > 0 ? `${n} DT terakhir tercatat` : (j.message ?? 'belum ada posisi tersimpan'),
        });
      }
    } catch { /* GPS opsional */ }
  }, []);

  useEffect(() => { void refresh(); const id = setInterval(() => void refresh(), 30000); return () => clearInterval(id); }, [refresh]);

  const closed = useMemo(() => trips.filter((t) => t.status === 'CLOSE'), [trips]);
  const open = useMemo(() => trips.filter((t) => t.status === 'OPEN'), [trips]);
  const totalTon = closed.reduce((a, t) => a + (t.netto_ton ?? 0), 0);
  // Target harian: dari file Standar Parameter Operation bila sudah diimpor untuk tanggal itu,
  // kalau belum -> target default pengawas (100 ton/hari, hanya contoh).
  // Hari yang ditampilkan = tanggal ritase CLOSE terbaru (supaya data contoh 26 Agt 2026 tetap keluar chart-nya).
  const shownDate = useMemo(() => {
    const dates = closed.map((t) => t.tanggal).sort();
    return dates[dates.length - 1] ?? new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  }, [closed]);
  const targetMap = useMemo(() => new Map(dailyTargets.map((d) => [d.tanggal, Number(d.target_ton)])), [dailyTargets]);
  const targetSource: 'file' | 'default' = targetMap.has(shownDate) ? 'file' : 'default';
  const target = targetMap.get(shownDate) ?? settings?.daily_target_ton ?? DAILY_TARGET_TON_DEFAULT;
  // KPI HARIAN (2c): tonase hari yang ditampilkan SAJA (shownDate, 1 hari) —
  // dulu kartu "% dari target harian" memakai totalTon SEMUA tanggal,
  // sehingga persentasenya membengkak melewati 100% begitu ada data
  // lebih dari satu hari. totalTon tetap dipakai kartu "Produksi (data tampil)".
  const dayTonShown = useMemo(() => dayTon(closed, shownDate), [closed, shownDate]);
  // Progres EOM (26-25): target & aktual kumulatif dalam periode EOM tanggal yang ditampilkan.
  const eomStart = useMemo(() => eomPeriodStart(shownDate), [shownDate]);
  const eomTargetsInPeriod = useMemo(() => dailyTargets.filter((d) => dateInEom(d.tanggal, eomStart)), [dailyTargets, eomStart]);
  const eomImported = eomTargetsInPeriod.length > 0;
  const eomTargetTotal = eomImported
    ? eomTargetsInPeriod.reduce((a, d) => a + Number(d.target_ton), 0)
    : null;
  const eomActualTotal = useMemo(() => closed
    .filter((t) => dateInEom(t.tanggal, eomStart))
    .reduce((a, t) => a + (t.netto_ton ?? 0), 0), [closed, eomStart]);
  const progress = useMemo(() => computeDayProgress(
    closed, shownDate, target,
    settings?.work_start_hour ?? 6, settings?.work_end_hour ?? 18,
  ), [closed, shownDate, target, settings]);
  const chartMax = Math.max(target, progress.totalActualTon, 1);
  const byVendor = useMemo(() => {
    const m = new Map<string, number>();
    closed.forEach((t) => m.set(t.vendor, (m.get(t.vendor) ?? 0) + (t.netto_ton ?? 0)));
    return Array.from(m.entries()).map(([label, value]) => ({ label, value }));
  }, [closed]);
  const byProduct = useMemo(() => {
    const m = new Map<string, number>();
    closed.forEach((t) => m.set(`${t.seam} ${t.quality}`, (m.get(`${t.seam} ${t.quality}`) ?? 0) + (t.netto_ton ?? 0)));
    return Array.from(m.entries()).map(([label, value]) => ({ label, value }));
  }, [closed]);
  const byShift = useMemo(() => {
    const m = new Map<string, { ls: number; hs: number }>();
    closed.forEach((t) => {
      const cur = m.get(t.shift) ?? { ls: 0, hs: 0 };
      const ton = (t.netto_ton ?? 0);
      if (t.quality.startsWith('LS')) cur.ls += ton; else cur.hs += ton;
      m.set(t.shift, cur);
    });
    return Array.from(m.entries());
  }, [closed]);
  // Ton/jam dari DURASI SIKLUS NYATA (jumlah tahap loading+haul+dumping+
  // return per ritase, tiap tahap 0 < jam <= 12 — tahap parkir lintas hari
  // dikeluarkan seperti di avgStage), bukan perkiraan kasar
  // totalTon / (jumlah ritase x 3,5 jam). Bila tidak ada data tahap sama
  // sekali, fallback ke estimasi lama supaya kartu tidak kosong.
  const tonPerJam = useMemo(() => {
    let hours = 0;
    let withStages = 0;
    for (const t of closed) {
      const stages = [t.loading_h, t.haul_loaded_h, t.dumping_h, t.return_empty_h]
        .filter((v): v is number => typeof v === 'number' && v > 0 && v <= CYCLE_STAGE_PARKING_HOURS);
      if (stages.length) { hours += stages.reduce((a, b) => a + b, 0); withStages++; }
    }
    if (hours > 0) return totalTon / hours;
    return closed.length ? totalTon / Math.max(1, closed.length * 3.5) : 0;
  }, [closed, totalTon]);
  const stages = [
    { label: 'Loading di Pit', v: avgStage(closed, 'loading_h') },
    { label: 'Haul bermuatan', v: avgStage(closed, 'haul_loaded_h') },
    { label: 'Bongkar di Jetty', v: avgStage(closed, 'dumping_h') },
    { label: 'Return kosong', v: avgStage(closed, 'return_empty_h') },
  ];
  const baru = reminders.filter((r) => r.status === 'BARU');

  return (
    <div>
      <h1 style={{ margin: '4px 0 2px' }}>Dashboard Produksi — {todayWIB()}</h1>
      <p className="muted">Refresh otomatis tiap 30 detik · Terakhir diperbarui {updatedAt} WIB · Target harian {target.toLocaleString('id-ID')} ton</p>
      {demoMode() && (
        <div className="banner">
          <b>Mode demo (data contoh).</b> Supabase belum dikonfigurasi — angka di bawah ini dari 5 ritase contoh
          Daily 26 Agt 2026 (ditandai “contoh”). Isi env Supabase di Netlify untuk data nyata. GPS: {gps ? `${gps.status} — ${gps.message}` : 'belum dicek'}.
        </div>
      )}
      {!demoMode() && gps && <p className="muted">Posisi GPS terakhir (hanya baca — dashboard tidak memicu poll): <b>{gps.status}</b> — {gps.message}</p>}

      <div className="grid kpi">
        <div className="card"><b>{totalTon.toLocaleString('id-ID', { maximumFractionDigits: 2 })} ton</b><span>Produksi (data tampil)</span></div>
        <div className="card"><b>{closed.length} / {open.length}</b><span>Ritase CLOSE / OPEN</span></div>
        <div className="card"><b>{tonPerJam.toLocaleString('id-ID', { maximumFractionDigits: 1 })} ton/jam</b><span>Ton/jam (dari durasi siklus ritase)</span></div>
        <div className="card"><b>{target ? Math.round((dayTonShown / target) * 100) : 0}%</b><span>dari target harian {target.toLocaleString('id-ID')} ton ({shownDate}: {dayTonShown.toLocaleString('id-ID', { maximumFractionDigits: 2 })} ton)</span></div>
        <div className="card"><b>{baru.length}</b><span>Reminder BARU (overweight/overspeed)</span></div>
      </div>

      {/* PROGRES EOM 26-25 (bukan bulan kalender) */}
      <div className="card">
        <h2>Progres EOM — {eomLabel(eomStart)}</h2>
        {!eomImported ? (
          <div className="alert warn"><b>Target EOM belum diimpor.</b> File Excel "Standar Parameter Operation" untuk periode ini belum diunggah — target di bawah memakai target default pengawas ({(settings?.daily_target_ton ?? DAILY_TARGET_TON_DEFAULT).toLocaleString('id-ID')} ton/hari, hanya contoh) dan tidak dikarang dari file yang belum ada. Admin: impor lewat menu <b>Impor Target</b>.</div>
        ) : (
          <p className="muted">Target dari file Standar Parameter Operation ({eomTargetsInPeriod.length} tanggal diimpor).</p>
        )}
        <div className="grid kpi">
          <div className="card"><b>{eomActualTotal.toLocaleString('id-ID', { maximumFractionDigits: 2 })} ton</b><span>Aktual EOM (NETTO timbangan)</span></div>
          <div className="card"><b>{eomTargetTotal != null ? `${eomTargetTotal.toLocaleString('id-ID', { maximumFractionDigits: 2 })} ton` : '—'}</b><span>Target EOM{!eomImported ? ' (belum diimpor)' : ''}</span></div>
          <div className="card"><b>{eomTargetTotal != null && eomTargetTotal > 0 ? `${Math.round((eomActualTotal / eomTargetTotal) * 100)}%` : '—'}</b><span>dari target EOM</span></div>
        </div>
      </div>

      {/* CHART UTAMA — progres per jam dari TIMBANGAN (NETTO saat CLOSE), bukan estimasi checker */}
      <div className="card">
        <h2>Progres Produksi per Jam — {shownDate} (target {target.toLocaleString('id-ID')} ton/hari{targetSource === 'file' ? ' — dari file Standar Parameter Operation' : ' — default/contoh, target EOM belum diimpor'})</h2>
        <p className="muted">
          Sumber tonase HANYA dari timbangan (NETTO = BRUTO − TARA saat ritase CLOSE). Ritase OPEN = 0 ton sampai ditimbang.
          Target per jam = {target.toLocaleString('id-ID')} ton ÷ {progress.rows.length} jam kerja ({String(settings?.work_start_hour ?? 6).padStart(2, '0')}:00–{String(settings?.work_end_hour ?? 18).padStart(2, '0')}:00 WIB).
          Pengawas bisa mengubah target &amp; jam kerja di Pengaturan.
          {progress.offHoursTon > 0 && (
            <> Termasuk <b>{progress.offHoursTon.toLocaleString('id-ID')} ton</b> yang ditimbang di luar jam kerja (18:00–05:59 WIB / Shift 2) — tetap dihitung ke total hari ini, dilipat ke baris jam kerja terakhir.</>
          )}
        </p>
        {progress.current && (
          <div className={`alert ${progress.onTrack ? 'ok' : 'err'}`} style={{ fontSize: 16 }}>
            <b>Jam {progress.current.label} WIB — seharusnya {progress.current.targetCumTon.toLocaleString('id-ID')} ton, baru dapat {progress.current.actualCumTon.toLocaleString('id-ID')} ton, selisih {progress.current.diffTon >= 0 ? '+' : ''}{progress.current.diffTon.toLocaleString('id-ID')} ton.</b>
            {' '}Status: <b>{progress.onTrack ? 'ON-TRACK' : 'TERTINGGAL'}</b>
            {!progress.onTrack && ` — butuh ${(Math.abs(progress.current.diffTon)).toLocaleString('id-ID')} ton lagi untuk mengejar target jam ini.`}
          </div>
        )}
        <svg viewBox="0 0 560 230" style={{ width: '100%', height: 'auto' }} role="img" aria-label="Grafik progres kumulatif per jam: target vs aktual timbangan">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const y = 200 - f * 180;
            return (<g key={f}><line x1="40" y1={y} x2="550" y2={y} stroke="#e2e8f0" /><text x="36" y={y + 4} textAnchor="end" fontSize="10" fill="#64748b">{Math.round(chartMax * f)}</text></g>);
          })}
          {progress.rows.map((r, i) => {
            const x = 50 + (i * 500) / Math.max(1, progress.rows.length - 1);
            return <text key={r.hour} x={x} y="220" textAnchor="middle" fontSize="10" fill="#64748b">{r.label}</text>;
          })}
          <polyline fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="6 4" points={progress.rows.map((r, i) => `${50 + (i * 500) / Math.max(1, progress.rows.length - 1)},${200 - (r.targetCumTon / chartMax) * 180}`).join(' ')} />
          <polyline fill="none" stroke="#0e7490" strokeWidth="3" points={progress.rows.map((r, i) => `${50 + (i * 500) / Math.max(1, progress.rows.length - 1)},${200 - (r.actualCumTon / chartMax) * 180}`).join(' ')} />
          {progress.rows.map((r, i) => (
            <circle key={r.hour} cx={50 + (i * 500) / Math.max(1, progress.rows.length - 1)} cy={200 - (r.actualCumTon / chartMax) * 180} r="4" fill={r.diffTon >= 0 ? '#15803d' : '#b91c1c'} />
          ))}
          <text x="50" y="14" fontSize="11" fill="#94a3b8">— — target kumulatif</text>
          <text x="210" y="14" fontSize="11" fill="#0e7490">— aktual kumulatif (timbangan)</text>
        </svg>
        <div style={{ overflowX: 'auto' }}>
        <table>
          <thead><tr><th>Jam (WIB)</th><th>Target kumulatif</th><th>Aktual kumulatif</th><th>Ditimbang jam ini</th><th>Selisih</th><th>Status</th></tr></thead>
          <tbody>
            {progress.rows.map((r) => (
              <tr key={r.hour} style={progress.current?.hour === r.hour ? { background: '#f0f9ff' } : undefined}>
                <td>{r.label}</td>
                <td>{r.targetCumTon.toLocaleString('id-ID')} ton</td>
                <td>{r.actualCumTon.toLocaleString('id-ID')} ton</td>
                <td>{r.actualHourTon.toLocaleString('id-ID')} ton</td>
                <td style={{ color: r.diffTon >= 0 ? '#15803d' : '#b91c1c', fontWeight: 700 }}>{r.diffTon >= 0 ? '+' : ''}{r.diffTon.toLocaleString('id-ID')} ton</td>
                <td><span className={`badge ${r.status === 'ON-TRACK' ? 'close' : r.status === 'TERTINGGAL' ? 'baru' : 'open'}`}>{r.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>

      <div className="grid two">
        <div className="card"><h2>Produksi per vendor (ton)</h2><BarChart data={byVendor} /></div>
        <div className="card"><h2>Produksi per produk / seam (ton)</h2><BarChart data={byProduct} /></div>
      </div>

      <div className="grid two">
        <div className="card">
          <h2>Per shift — split LS / HS (ton)</h2>
          {byShift.map(([shift, v]) => (
            <div key={shift} className="bar-row"><span className="lbl">{shift}</span>
              <div className="bar"><div style={{ width: `${Math.min(100, ((v.ls + v.hs) / Math.max(1, totalTon)) * 100)}%` }} /></div>
              <span className="val">LS {formatID(v.ls, 1)} · HS {formatID(v.hs, 1)}</span></div>
          ))}
          {byShift.length === 0 && <p className="muted">Belum ada data.</p>}
        </div>
        <div className="card">
          <h2>Cycle time per tahap (jam, rata-rata)</h2>
          <p className="muted">Tahap &gt;{CYCLE_STAGE_PARKING_HOURS} jam dikeluarkan sebagai parkir lintas hari (cacat Excel lama: parkir semalam ikut dihitung).</p>
          {stages.map((s) => (
            <div key={s.label} className="bar-row"><span className="lbl">{s.label}</span>
              <div className="bar"><div style={{ width: `${Math.min(100, ((s.v ?? 0) / 3) * 100)}%` }} /></div>
              <span className="val">{s.v == null ? '—' : `${formatID(s.v, 2)} jam`}</span></div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Ritase terbaru</h2>
        <div style={{ overflowX: 'auto' }}>
        <table>
          <thead><tr><th>Surat Jalan</th><th>Tanggal</th><th>DT / Vendor</th><th>Produk</th><th>Excavator</th><th>NETTO</th><th>Status</th></tr></thead>
          <tbody>
            {trips.slice(0, 20).map((t) => (
              <tr key={t.id}>
                <td>{t.surat_jalan}{t.is_seed ? ' (contoh)' : ''}</td>
                <td>{t.tanggal} · {t.shift}</td>
                <td>{t.dt_code} / {t.vendor}<br /><span className="muted">{t.driver}</span></td>
                <td>{t.seam} {t.quality}</td><td>{t.excavator}</td>
                <td>{t.netto_ton ? `${formatTon(t.netto_ton)} ton` : '—'}</td>
                <td><span className={`badge ${t.status === 'CLOSE' ? 'close' : 'open'}`}>{t.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        {trips.length === 0 && <p className="muted">Belum ada ritase.</p>}
      </div>
    </div>
  );
}
