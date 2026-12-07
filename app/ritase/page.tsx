'use client';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { SEAMS, validQualitiesForSeam, EXCAVATORS, SHIFTS, todayWIBISO } from '../../lib/constants';
import { DEMO_DRIVERS } from '../../lib/seed';
import { validateTripForm, normalizeSuratJalan, duplicateSuratJalanMessage } from '../../lib/validation';
import { loadTrips, saveTrip, checkSuratJalanDuplicate, loadMasterDt, demoMode, type TripView, type MasterDt } from '../../lib/store';

export default function RitasePage() {
  const { role } = useAuth();
  const canInput = role === 'checker_pit' || role === 'admin_pengawas';
  const [trips, setTrips] = useState<TripView[]>([]);
  // Daftar DT dari Supabase (master_dt) — DT baru yang ditambah Admin Pengawas
  // langsung bisa dipilih. Mode demo (Supabase belum terkonfigurasi): daftar contoh.
  const [dts, setDts] = useState<MasterDt[]>([]);
  const [form, setForm] = useState({ surat_jalan: '', tanggal: todayWIBISO(), shift: 'Shift 1', dt_code: '', driver_name: '', seam: '', quality: '', excavator_code: 'CEK-67', jam_masuk: '05:00', jam_keluar: '06:30', dumping: 'RL39 ROM B' });
  const [errors, setErrors] = useState<string[]>([]);
  const [dupWarning, setDupWarning] = useState('');
  const [checkingDup, setCheckingDup] = useState(false);
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  // Cek duplikat saat checker selesai mengetik Nomor Surat Jalan (keluar field).
  async function checkDuplicate(suratJalan: string) {
    const norm = normalizeSuratJalan(suratJalan);
    setDupWarning('');
    if (!norm) return;
    setCheckingDup(true);
    const hit = await checkSuratJalanDuplicate(norm);
    setCheckingDup(false);
    if (hit) setDupWarning(duplicateSuratJalanMessage(norm, hit.dt_code, hit.tanggal));
  }

  useEffect(() => { void loadTrips().then(setTrips); void loadMasterDt().then(setDts); }, []);
  const qualities = useMemo(() => (form.seam ? validQualitiesForSeam(form.seam) : []), [form.seam]);
  const vendorForDt = dts.find((d) => d.code === form.dt_code)?.vendor ?? '—';

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErrors([]); setOk('');
    // Tolak submit bila duplikat (cek ulang di sini + di server/store + unique constraint DB).
    const dup = await checkSuratJalanDuplicate(form.surat_jalan);
    if (dup) { setErrors([duplicateSuratJalanMessage(form.surat_jalan, dup.dt_code, dup.tanggal)]); return; }
    const errs = validateTripForm({ ...form, jam_masuk_tambang: form.jam_masuk, jam_keluar_tambang: form.jam_keluar }, dts.map((d) => d.code), DEMO_DRIVERS);
    if (errs.length) { setErrors(errs); return; }
    setBusy(true);
    const dt = dts.find((d) => d.code === form.dt_code)!;
    const res = await saveTrip({ surat_jalan: form.surat_jalan, tanggal: form.tanggal, shift: form.shift, dt_code: form.dt_code, driver: form.driver_name, seam: form.seam, quality: form.quality, excavator: form.excavator_code, jam_masuk: form.jam_masuk, jam_keluar: form.jam_keluar, dumping: form.dumping, vendor: dt.vendor, dt_capacity_ton: dt.capacity_ton });
    setBusy(false);
    if (!res.ok) { setErrors([res.error ?? 'Gagal menyimpan.']); return; }
    setOk(`Ritase ${form.surat_jalan} tersimpan sebagai OPEN. Lanjutkan ke Jembatan Timbang untuk penimbangan.`);
    setTrips(await loadTrips());
    setForm({ ...form, surat_jalan: '', driver_name: '', seam: '', quality: '' });
  }

  return (
    <div>
      <h1 style={{ margin: '4px 0 2px' }}>Checker Pit — Input Ritase</h1>
      <p className="muted">Seam, quality, DT, dan excavator HANYA dipilih dari dropdown master (data AKTUAL SAMPLING). Tidak ada ketik manual untuk field tersebut, supaya data tidak miss.</p>
      {!canInput && <div className="alert warn">Peran kamu ({role}) tidak boleh input ritase. Hanya Checker Pit dan Admin Pengawas.</div>}
      <div className="grid two">
        <form className="card" onSubmit={submit}>
          <h2>Form ritase baru</h2>
          <label>Nomor Surat Jalan * (unik — tidak boleh sama)</label>
          <input value={form.surat_jalan} onChange={(e) => { setForm({ ...form, surat_jalan: e.target.value }); setDupWarning(''); }} onBlur={(e) => void checkDuplicate(e.target.value)} placeholder="260900001" disabled={!canInput} />
          {checkingDup && <p className="muted">Memeriksa duplikat…</p>}
          {dupWarning && <div className="alert err">{dupWarning}</div>}
          <p className="muted">Nomor dinormalisasi otomatis (spasi dibuang, huruf jadi besar) sebelum dicek — tidak bisa lolos dengan spasi atau huruf kecil.</p>
          <label>Tanggal *</label>
          <input type="date" value={form.tanggal} onChange={(e) => setForm({ ...form, tanggal: e.target.value })} disabled={!canInput} />
          <label>Shift *</label>
          <select value={form.shift} onChange={(e) => setForm({ ...form, shift: e.target.value })} disabled={!canInput}>
            {SHIFTS.map((s) => <option key={s}>{s}</option>)}
          </select>
          <label>Nomor DT * (vendor otomatis)</label>
          <select value={form.dt_code} onChange={(e) => setForm({ ...form, dt_code: e.target.value })} disabled={!canInput}>
            <option value="">— Pilih DT —</option>
            {dts.map((d) => <option key={d.code} value={d.code}>{d.code} — {d.vendor} (kapasitas {d.capacity_ton} ton)</option>)}
          </select>
          {demoMode() && <p className="muted">Mode demo: daftar DT contoh — hubungkan Supabase untuk DT master yang sebenarnya.</p>}
          {form.dt_code && <p className="muted">Vendor: <b>{vendorForDt}</b></p>}
          <label>Nama driver * (sesuai Surat Jalan/docket)</label>
          <input value={form.driver_name} onChange={(e) => setForm({ ...form, driver_name: e.target.value })} placeholder="Isi sesuai Surat Jalan/docket" disabled={!canInput} />
          <p className="muted" style={{ margin: '2px 0 0' }}>Daftar driver resmi menunggu dari user — ketik sesuai docket. Jangan isi nama admin timbangan sebagai driver.</p>
          <label>Seam * (dari AKTUAL SAMPLING)</label>
          <select value={form.seam} onChange={(e) => setForm({ ...form, seam: e.target.value, quality: '' })} disabled={!canInput}>
            <option value="">— Pilih seam —</option>
            {SEAMS.map((s) => <option key={s}>{s}</option>)}
          </select>
          <label>Quality * (hanya yang valid untuk seam ini)</label>
          <select value={form.quality} onChange={(e) => setForm({ ...form, quality: e.target.value })} disabled={!canInput || !form.seam}>
            <option value="">— Pilih quality —</option>
            {qualities.map((q) => <option key={q}>{q}</option>)}
          </select>
          {form.seam && qualities.length === 0 && <p className="muted">Tidak ada quality valid untuk seam ini.</p>}
          <label>Alat loading *</label>
          <select value={form.excavator_code} onChange={(e) => setForm({ ...form, excavator_code: e.target.value })} disabled={!canInput}>
            {EXCAVATORS.map((x) => <option key={x.code} value={x.code}>{x.code} ({x.model})</option>)}
          </select>
          <label>Jam Masuk Tambang *</label>
          <input type="time" value={form.jam_masuk} onChange={(e) => setForm({ ...form, jam_masuk: e.target.value })} disabled={!canInput} />
          <label>Jam Keluar Tambang *</label>
          <input type="time" value={form.jam_keluar} onChange={(e) => setForm({ ...form, jam_keluar: e.target.value })} disabled={!canInput} />
          <label>Lokasi dumping</label>
          <input value={form.dumping} onChange={(e) => setForm({ ...form, dumping: e.target.value })} disabled={!canInput} />
          <div style={{ marginTop: 14 }}><button className="btn" disabled={!canInput || busy || !!dupWarning}>{busy ? 'Menyimpan…' : 'Simpan ritase (OPEN)'}</button></div>
          {errors.length > 0 && <div className="alert err">{errors.map((x) => <div key={x}>• {x}</div>)}</div>}
          {ok && <div className="alert ok">{ok}</div>}
        </form>
        <div className="card">
          <h2>Ritase (terbaru)</h2>
          <div style={{ overflowX: 'auto' }}>
          <table><thead><tr><th>Surat Jalan</th><th>DT</th><th>Produk</th><th>Exca</th><th>Status</th></tr></thead>
          <tbody>{trips.slice(0, 30).map((t) => (
            <tr key={t.id}><td>{t.surat_jalan}{t.is_seed ? ' (contoh)' : ''}</td><td>{t.dt_code}<br /><span className="muted">{t.driver}</span></td><td>{t.seam} {t.quality}</td><td>{t.excavator}</td><td><span className={`badge ${t.status === 'CLOSE' ? 'close' : 'open'}`}>{t.status}</span></td></tr>
          ))}</tbody></table>
          </div>
        </div>
      </div>
    </div>
  );
}
