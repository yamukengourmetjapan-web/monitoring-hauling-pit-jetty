'use client';
import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { SEAM_QUALITY_MAP, EXCAVATORS, VENDORS, QUALITY_CLASSES } from '../../lib/constants';
import { DEMO_DT, DEMO_DRIVERS } from '../../lib/seed';
import { getSupabase } from '../../lib/supabase';

interface DtRow { code: string; vendor: string; capacity_ton: number; imei?: string | null; }

export default function MasterPage() {
  const { role } = useAuth();
  const isAdmin = role === 'admin_pengawas';
  const [dts, setDts] = useState<DtRow[]>(DEMO_DT);
  const [drivers, setDrivers] = useState<string[]>(DEMO_DRIVERS);
  const [dtForm, setDtForm] = useState({ code: '', vendor: 'PT.BPH', capacity_ton: '32', imei: '' });
  // Mode edit (4b): kode DT yang sedang diubah; null = mode tambah baru.
  const [editingDt, setEditingDt] = useState<string | null>(null);
  const [drvForm, setDrvForm] = useState({ name: '', vendor: 'PT.BPH' });
  const [msg, setMsg] = useState('');

  useEffect(() => {
    try {
      const extraDt = JSON.parse(localStorage.getItem('mh_demo_master_dt') || '[]');
      if (extraDt.length) setDts([...DEMO_DT, ...extraDt]);
      const extraDrv = JSON.parse(localStorage.getItem('mh_demo_master_drivers') || '[]');
      if (extraDrv.length) setDrivers([...DEMO_DRIVERS, ...extraDrv]);
    } catch { /* abaikan */ }
    const sb = getSupabase();
    if (sb) {
      void sb.from('master_dt').select('code,capacity_ton,imei,master_vendors(name)').then(({ data }) => {
        if (data?.length) setDts(data.map((d: any) => ({ code: d.code, vendor: d.master_vendors?.name ?? '-', capacity_ton: Number(d.capacity_ton), imei: d.imei ?? null })));
      });
      void sb.from('master_drivers').select('name').then(({ data }) => {
        if (data?.length) setDrivers(data.map((d: any) => d.name));
      });
    }
  }, []);

  async function addDt(e: React.FormEvent) {
    e.preventDefault(); setMsg('');
    const code = dtForm.code.trim().toUpperCase();
    if (!code) { setMsg('Kode DT wajib diisi.'); return; }
    if (!editingDt && dts.some((d) => d.code === code)) { setMsg(`DT ${code} sudah ada di master data.`); return; }
    const cap = Number(dtForm.capacity_ton);
    if (!Number.isFinite(cap) || cap <= 0) { setMsg('Kapasitas harus angka > 0 ton.'); return; }
    const imei = dtForm.imei.trim() || null;
    const sb = getSupabase();
    if (sb) {
      const { data: ven } = await sb.from('master_vendors').select('id').eq('name', dtForm.vendor).single();
      if (!ven) { setMsg('Vendor tidak ditemukan di Supabase.'); return; }
      if (editingDt) {
        // EDIT (4b): ubah IMEI + kapasitas (+ vendor) DT yang sudah ada.
        const { error } = await sb.from('master_dt').update({ capacity_ton: cap, imei, vendor_id: ven.id }).eq('code', editingDt);
        if (error) { setMsg('Gagal mengubah DT: ' + error.message); return; }
        setDts(dts.map((d) => d.code === editingDt ? { code: editingDt, vendor: dtForm.vendor, capacity_ton: cap, imei } : d));
        setMsg(`DT ${editingDt} diubah (kapasitas ${cap} ton${imei ? `, IMEI ${imei}` : ', IMEI dikosongkan — DT belum terlacak di Peta Live'}).`);
      } else {
        const { error } = await sb.from('master_dt').insert({ code, vendor_id: ven.id, capacity_ton: cap, imei });
        if (error) { setMsg('Gagal menyimpan DT: ' + error.message); return; }
        setDts([...dts, { code, vendor: dtForm.vendor, capacity_ton: cap, imei }]);
        setMsg(`DT ${code} ditambahkan (kapasitas ${cap} ton${dtForm.imei ? `, IMEI ${dtForm.imei.trim()}` : ', IMEI belum diisi — DT belum terlacak di Peta Live'}).`);
      }
    } else {
      try {
        const cur = JSON.parse(localStorage.getItem('mh_demo_master_dt') || '[]');
        if (editingDt) {
          const next = cur.map((d: any) => d.code === editingDt ? { code: editingDt, vendor: dtForm.vendor, capacity_ton: cap, imei } : d);
          // DT contoh (seed DEMO_DT) yang diedit juga harus tersimpan di localStorage.
          if (!cur.some((d: any) => d.code === editingDt)) next.push({ code: editingDt, vendor: dtForm.vendor, capacity_ton: cap, imei });
          localStorage.setItem('mh_demo_master_dt', JSON.stringify(next));
          setDts(dts.map((d) => d.code === editingDt ? { code: editingDt, vendor: dtForm.vendor, capacity_ton: cap, imei } : d));
          setMsg(`DT ${editingDt} diubah (kapasitas ${cap} ton${imei ? `, IMEI ${imei}` : ', IMEI dikosongkan'}).`);
        } else {
          localStorage.setItem('mh_demo_master_dt', JSON.stringify([...cur, { code, vendor: dtForm.vendor, capacity_ton: cap, imei }]));
          setDts([...dts, { code, vendor: dtForm.vendor, capacity_ton: cap, imei }]);
          setMsg(`DT ${code} ditambahkan (kapasitas ${cap} ton${dtForm.imei ? `, IMEI ${dtForm.imei.trim()}` : ', IMEI belum diisi — DT belum terlacak di Peta Live'}).`);
        }
      } catch { setMsg('Gagal menyimpan (localStorage).'); return; }
    }
    setEditingDt(null);
    setDtForm({ code: '', vendor: 'PT.BPH', capacity_ton: '32', imei: '' });
  }

  /** Isi form dari baris DT yang sudah ada untuk diubah (IMEI + kapasitas). */
  function startEditDt(d: DtRow) {
    setEditingDt(d.code);
    setDtForm({ code: d.code, vendor: d.vendor, capacity_ton: String(d.capacity_ton), imei: d.imei ?? '' });
    setMsg(`Mengubah DT ${d.code} — ubah IMEI / kapasitas / vendor lalu tekan "Simpan perubahan".`);
  }

  function cancelEditDt() {
    setEditingDt(null);
    setDtForm({ code: '', vendor: 'PT.BPH', capacity_ton: '32', imei: '' });
    setMsg('');
  }

  async function addDriver(e: React.FormEvent) {
    e.preventDefault(); setMsg('');
    const name = drvForm.name.trim().toUpperCase();
    if (!name) { setMsg('Nama driver wajib diisi.'); return; }
    if (drivers.includes(name)) { setMsg(`Driver ${name} sudah ada.`); return; }
    const sb = getSupabase();
    if (sb) {
      const { data: ven } = await sb.from('master_vendors').select('id').eq('name', drvForm.vendor).single();
      const { error } = await sb.from('master_drivers').insert({ name, vendor_id: ven?.id ?? null });
      if (error) { setMsg('Gagal menyimpan driver: ' + error.message); return; }
    } else {
      try {
        const cur = JSON.parse(localStorage.getItem('mh_demo_master_drivers') || '[]');
        localStorage.setItem('mh_demo_master_drivers', JSON.stringify([...cur, name]));
      } catch { setMsg('Gagal menyimpan (localStorage).'); return; }
    }
    setDrivers([...drivers, name]);
    setMsg(`Driver ${name} ditambahkan.`);
    setDrvForm({ name: '', vendor: 'PT.BPH' });
  }

  return (
    <div>
      <h1 style={{ margin: '4px 0 2px' }}>Master Data — Admin Pengawas</h1>
      <p className="muted">Hanya Admin Pengawas yang boleh menambah/mengubah master data. Checker hanya memilih dari daftar ini.</p>
      {!isAdmin && <div className="alert warn">Peran kamu ({role}) hanya boleh MELIHAT master data, tidak boleh mengubah.</div>}
      {msg && <div className="alert ok">{msg}</div>}

      <div className="grid two">
        <div className="card">
          <h2>Dump Truck (DT)</h2>
          <table><thead><tr><th>DT</th><th>Vendor</th><th>Kapasitas</th><th>IMEI</th><th>Aksi</th></tr></thead>
          <tbody>{dts.map((d) => <tr key={d.code}><td>{d.code}</td><td>{d.vendor}</td><td>{d.capacity_ton} ton</td><td>{d.imei ?? '—'}</td><td><button type="button" className="btn secondary small" disabled={!isAdmin} onClick={() => startEditDt(d)}>Ubah</button></td></tr>)}</tbody></table>
          <form onSubmit={addDt}>
            <h3>{editingDt ? `Ubah DT ${editingDt}` : 'Tambah DT'}</h3>
            <label>Kode DT *</label>
            <input value={dtForm.code} onChange={(e) => setDtForm({ ...dtForm, code: e.target.value })} placeholder="DT030" disabled={!isAdmin || !!editingDt} />
            <label>Vendor *</label>
            <select value={dtForm.vendor} onChange={(e) => setDtForm({ ...dtForm, vendor: e.target.value })} disabled={!isAdmin}>
              {VENDORS.map((v) => <option key={v}>{v}</option>)}
            </select>
            <label>Kapasitas (ton) *</label>
            <input type="number" step="0.5" min="1" value={dtForm.capacity_ton} onChange={(e) => setDtForm({ ...dtForm, capacity_ton: e.target.value })} disabled={!isAdmin} />
            <label>IMEI tracker gpsserver.id (untuk Peta Live)</label>
            <input value={dtForm.imei} onChange={(e) => setDtForm({ ...dtForm, imei: e.target.value })} placeholder="isi IMEI dari gpsserver.id" disabled={!isAdmin} />
            <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
              <button className="btn" disabled={!isAdmin}>{editingDt ? 'Simpan perubahan' : 'Tambah DT'}</button>
              {editingDt && <button type="button" className="btn secondary" onClick={cancelEditDt}>Batal</button>}
            </div>
          </form>
        </div>
        <div className="card">
          <h2>Driver</h2>
          <p className="muted">{drivers.length ? drivers.join(', ') : 'Belum ada — daftar driver resmi menunggu dari user.'}</p>
          <p className="muted">Wawan, Tuwah, dkk adalah Admin Jembatan Timbang, <b>bukan driver</b> — jangan tambahkan mereka ke daftar driver. Driver hanya sesuai Surat Jalan/docket.</p>
          <form onSubmit={addDriver}>
            <h3>Tambah driver</h3>
            <label>Nama driver * (sesuai docket)</label>
            <input value={drvForm.name} onChange={(e) => setDrvForm({ ...drvForm, name: e.target.value })} placeholder="BUDI" disabled={!isAdmin} />
            <label>Vendor</label>
            <select value={drvForm.vendor} onChange={(e) => setDrvForm({ ...drvForm, vendor: e.target.value })} disabled={!isAdmin}>
              {VENDORS.map((v) => <option key={v}>{v}</option>)}
            </select>
            <div style={{ marginTop: 12 }}><button className="btn" disabled={!isAdmin}>Tambah driver</button></div>
          </form>
          <h3>Excavator di Pit (tetap — ikut format Daily)</h3>
          <table><thead><tr><th>Kode</th><th>Model</th><th>Owner</th></tr></thead>
          <tbody>{EXCAVATORS.map((x) => <tr key={x.code}><td>{x.code}</td><td>{x.model}</td><td>{x.owner}</td></tr>)}</tbody></table>
          <p className="muted">Excavator hanya CEK-67 (PC 300) dan CEK-62 (PC 200). Perubahan daftar ini lewat seed.sql / SQL Editor, bukan form.</p>
        </div>
      </div>

      <div className="card">
        <h2>Seam &amp; Quality yang valid (dari AKTUAL SAMPLING — 40 kombinasi)</h2>
        <p className="muted">Quality: {QUALITY_CLASSES.map((q) => `${q.code} (${q.spec})`).join(' · ')}. Checker memilih seam lalu quality yang valid untuk seam itu.</p>
        <div style={{ overflowX: 'auto' }}>
        <table><thead><tr><th>Seam</th><th>Quality yang valid</th></tr></thead>
        <tbody>{Object.entries(SEAM_QUALITY_MAP).map(([seam, qs]) => (
          <tr key={seam}><td><b>{seam}</b></td><td>{qs.join(', ')}</td></tr>
        ))}</tbody></table>
        </div>
      </div>
    </div>
  );
}
