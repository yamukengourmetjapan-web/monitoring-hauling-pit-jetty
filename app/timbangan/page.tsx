'use client';
import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { validateWeighbridgeForm, nettoTon, parseDecimalID } from '../../lib/validation';
import { loadTrips, saveWeighbridge, type TripView } from '../../lib/store';
import { formatID } from '../../lib/constants';

function nowLocalInput(): string {
  const d = new Date(Date.now() + 7 * 3600 * 1000); // WIB
  return d.toISOString().slice(0, 16);
}

export default function TimbanganPage() {
  const { role } = useAuth();
  const canInput = role === 'checker_timbangan' || role === 'admin_pengawas';
  const [trips, setTrips] = useState<TripView[]>([]);
  // Form timbangan — TIDAK ADA field "Jam Kembali ke Pit" (koreksi user 2026-12-06).
  // Field: Surat Jalan (OPEN), BRUTO (ton), TARA (ton), NETTO otomatis, tempat timbang,
  // nama driver sesuai docket, nama admin timbangan, jam timbang.
  const [form, setForm] = useState({ surat_jalan: '', no_surat_timbangan: '', bruto_ton: '', tara_ton: '', tempat_timbang: 'WB1', driver_name: '', weighed_by_name: '', weighed_at: nowLocalInput() });
  const [errors, setErrors] = useState<string[]>([]);
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { void loadTrips().then(setTrips); }, []);
  const brutoNum = parseDecimalID(form.bruto_ton);
  const taraNum = parseDecimalID(form.tara_ton);
  const netto = brutoNum != null && taraNum != null ? nettoTon(brutoNum, taraNum) : null;
  const openTrips = trips.filter((t) => t.status === 'OPEN');

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErrors([]); setOk('');
    if (brutoNum == null) { setErrors(['BRUTO tidak valid — pakai koma (,) untuk desimal, contoh: 46,02 ton.']); return; }
    if (taraNum == null) { setErrors(['TARA tidak valid — pakai koma (,) untuk desimal, contoh: 15,53 ton.']); return; }
    // Jam timbang: input datetime-local 'YYYY-MM-DDTHH:mm' adalah jam WIB —
    // tempel offset +07:00 eksplisit (pola yang sama di lib/store.ts).
    // JANGAN new Date(...).toISOString(): itu memakai jam lokal browser dan
    // menggeser jam timbang bila browser tidak di WIB.
    const payload = { ...form, bruto_ton: brutoNum, tara_ton: taraNum, weighed_at: form.weighed_at ? `${form.weighed_at}:00+07:00` : '' };
    const errs = validateWeighbridgeForm(payload);
    if (errs.length) { setErrors(errs); return; }
    setBusy(true);
    const res = await saveWeighbridge({ ...payload, driver: form.driver_name });
    setBusy(false);
    if (!res.ok) { setErrors([res.error ?? 'Gagal menyimpan.']); return; }
    setOk(`Timbangan tersimpan. NETTO ${formatID(res.netto_ton!, 2)} ton — ritase ${form.surat_jalan} CLOSE.${res.overweight ? ' PERINGATAN: OVERWEIGHT — reminder otomatis dibuat untuk driver & pengawas vendor.' : ''}`);
    setTrips(await loadTrips());
    setForm({ surat_jalan: '', no_surat_timbangan: '', bruto_ton: '', tara_ton: '', tempat_timbang: 'WB1', driver_name: '', weighed_by_name: '', weighed_at: nowLocalInput() });
  }

  return (
    <div>
      <h1 style={{ margin: '4px 0 2px' }}>Jembatan Timbang — Input Timbangan</h1>
      <p className="muted">Hanya input data timbangan + nama driver sesuai docket. NETTO dihitung otomatis (BRUTO − TARA). Menyimpan di sini men-CLOSE ritase. Admin timbangan tidak boleh mengubah data Checker Pit. Satuan timbangan: <b>TON</b> (BRUTO, TARA, NETTO — bukan kg).</p>
      <p className="muted">Operator timbangan (misal <b>TUWAH</b>) adalah <b>Admin Timbangan</b>, bukan driver DT — jangan pilih operator sebagai driver. Driver hanya sesuai kolom <b>Sopir</b> di docket (kolom Operator di file Daily = operator timbangan).</p>
      {!canInput && <div className="alert warn">Peran kamu ({role}) tidak boleh input timbangan. Hanya Checker Jembatan Timbang dan Admin Pengawas.</div>}
      <div className="grid two">
        <form className="card" onSubmit={submit}>
          <h2>Form timbangan</h2>
          <label>Nomor Surat Jalan * (pilih dari ritase OPEN — tidak diketik manual)</label>
          <select value={form.surat_jalan} onChange={(e) => setForm({ ...form, surat_jalan: e.target.value })} disabled={!canInput}>
            <option value="">— Pilih ritase OPEN —</option>
            {openTrips.map((t) => <option key={t.id} value={t.surat_jalan}>{t.surat_jalan} — {t.dt_code} / {t.vendor} ({t.seam} {t.quality})</option>)}
          </select>
          <p className="muted" style={{ margin: '2px 0 0' }}>Hanya ritase OPEN (dibuat Checker Pit, belum ditimbang) yang muncul. Ritase CLOSE tidak muncul lagi — ini juga mencegah Surat Jalan ganda.</p>
          <label>No Surat Timbangan *</label>
          <input value={form.no_surat_timbangan} onChange={(e) => setForm({ ...form, no_surat_timbangan: e.target.value })} placeholder="17753/1" disabled={!canInput} />
          <label>BRUTO (ton) *</label>
          <input type="text" inputMode="decimal" value={form.bruto_ton} onChange={(e) => setForm({ ...form, bruto_ton: e.target.value })} placeholder="46,02" disabled={!canInput} />
          <p className="muted" style={{ margin: '2px 0 0' }}>Pakai koma (,) untuk desimal, contoh: 46,02 ton. Titik (.) juga diterima.</p>
          <label>TARA (ton) *</label>
          <input type="text" inputMode="decimal" value={form.tara_ton} onChange={(e) => setForm({ ...form, tara_ton: e.target.value })} placeholder="15,53" disabled={!canInput} />
          <p className="muted" style={{ margin: '2px 0 0' }}>Pakai koma (,) untuk desimal, contoh: 15,53 ton.</p>
          <label>NETTO (ton, otomatis)</label>
          <input value={netto == null ? '—' : `${netto.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ton`} readOnly />
          <label>Tempat timbang *</label>
          <input value={form.tempat_timbang} onChange={(e) => setForm({ ...form, tempat_timbang: e.target.value })} disabled={!canInput} />
          <label>Nama driver * (sesuai docket / Surat Jalan)</label>
          <input value={form.driver_name} onChange={(e) => setForm({ ...form, driver_name: e.target.value })} placeholder="Isi sesuai Surat Jalan/docket" disabled={!canInput} />
          <p className="muted" style={{ margin: '2px 0 0' }}>Daftar driver resmi menunggu dari user — untuk sekarang ketik sesuai docket. Jangan isi nama admin timbangan sebagai driver.</p>
          <label>Nama admin timbangan *</label>
          <input value={form.weighed_by_name} onChange={(e) => setForm({ ...form, weighed_by_name: e.target.value })} placeholder="misal TUWAH" disabled={!canInput} />
          <label>Jam timbang *</label>
          <input type="datetime-local" value={form.weighed_at} onChange={(e) => setForm({ ...form, weighed_at: e.target.value })} disabled={!canInput} />
          <div style={{ marginTop: 14 }}><button className="btn" disabled={!canInput || busy}>{busy ? 'Menyimpan…' : 'Simpan & CLOSE ritase'}</button></div>
          {errors.length > 0 && <div className="alert err">{errors.map((x) => <div key={x}>• {x}</div>)}</div>}
          {ok && <div className="alert ok">{ok}</div>}
        </form>
        <div className="card">
          <h2>Ritase OPEN (menunggu timbang)</h2>
          {openTrips.length === 0 && <p className="muted">Tidak ada ritase OPEN.</p>}
          <table><thead><tr><th>Surat Jalan</th><th>DT</th><th>Produk</th><th>Jam keluar</th></tr></thead>
          <tbody>{openTrips.map((t) => (
            <tr key={t.id}><td>{t.surat_jalan}</td><td>{t.dt_code}</td><td>{t.seam} {t.quality}</td><td>{t.jam_keluar}</td></tr>
          ))}</tbody></table>
          <h3>Ritase CLOSE terbaru</h3>
          <table><thead><tr><th>Surat Jalan</th><th>DT</th><th>NETTO</th><th>Admin timbangan</th></tr></thead>
          <tbody>{trips.filter((t) => t.status === 'CLOSE').slice(0, 10).map((t) => (
            <tr key={t.id}><td>{t.surat_jalan}</td><td>{t.dt_code}</td><td>{t.netto_ton ? `${t.netto_ton.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ton` : '—'}</td><td>{t.weighed_by_name ?? '—'}</td></tr>
          ))}</tbody></table>
        </div>
      </div>
    </div>
  );
}
