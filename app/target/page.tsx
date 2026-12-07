'use client';
import { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { useAuth } from '../../lib/auth';
import { loadDailyTargets, saveDailyTargets, type DailyTarget } from '../../lib/store';
import { eomPeriodStart, eomLabel, eomKey } from '../../lib/eom';

interface ParsedRow { tanggal: string; target_ton: number; }
interface SkippedRow { baris: number; alasan: string; }

import { parseSpoWorkbook } from '../../lib/spo';

interface ParsedRow { tanggal: string; target_ton: number; }
interface SkippedRow { baris: number; alasan: string; }

// Format file yang diharapkan — "Standar Parameter Operation" (FORMAT ASLI):
// File asli: SPO_DESEMBER_2026_to_CSMU.xlsx (PT.LHL, 1MRP, PERIODE Desember 2026).
//   Sheet "Plan Hauling Desember 2026": baris 3 = TANGGAL serial Excel
//   (46352..46381 = 26 Nov 2026 s.d. 25 Des 2026, periode EOM 26-25),
//   baris 5..16 = PLAN per seam, baris 19 = TOTAL "LS Product" (target harian).
//   Total periode Desember 2026 = 30.000 ton; target harian BERVARIASI
//   (0 / 989,02 / 1.027,52 / 1.229,33 / 1.277,19 ton) — bukan flat 100 ton/hari.
//   Hari 0 ton = tidak ada target produksi hari itu, tetap disimpan (bukan data hilang).
// Parser ini membaca baris total "…Product" (dijumlahkan bila ada LS + HS);
// bila tidak ada baris total, dijumlahkan baris PLAN per seam di bagian PLAN
// (bagian AKTUAL di bawahnya diabaikan).
// Fallback: file sederhana 2 kolom TANGGAL + TARGET (nama kolom boleh
// tanggal/date/tgl | target/target_ton/tonase), satu baris per tanggal.

function excelSerialToISO(n: number): string | null {
  if (!Number.isFinite(n) || n < 20000 || n > 80000) return null;
  // Serial -> tengah malam UTC -> ISO: aman di zona waktu apa pun, karena
  // tanggalnya memang tanggal UTC itu (bukan tanggal lokal yang digeser).
  const d = new Date(Math.round((n - 25569) * 86400 * 1000));
  return d.toISOString().slice(0, 10);
}
/** YYYY-MM-DD dari KOMPONEN LOKAL Date (bukan toISOString/UTC).
 *  XLSX dengan cellDates:true memberi Date jam lokal — toISOString() di
 *  browser WIB memundurkan tanggal 1 hari (00:00 WIB = 17:00 UTC kemarin). */
function dateToLocalISO(d: Date): string | null {
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function parseDateCell(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return excelSerialToISO(v);
  if (v instanceof Date) return dateToLocalISO(v);
  const t = String(v).trim();
  const m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  const d = new Date(t);
  return dateToLocalISO(d);
}
function parseTargetCell(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  const t = String(v).trim().replace(/\s/g, '');
  // Format Indonesia: 1.234,56 -> 1234.56 ; 100,5 -> 100.5 ; 100.5 tetap 100.5
  let norm = t;
  if (t.includes(',')) norm = t.replace(/\./g, '').replace(',', '.');
  const n = Number(norm);
  return Number.isFinite(n) && n >= 0 ? n : null; // 0 = tidak ada target hari itu, tetap valid
}

export default function TargetImportPage() {
  const { role } = useAuth();
  const isAdmin = role === 'admin_pengawas';
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [skipped, setSkipped] = useState<SkippedRow[]>([]);
  const [spoInfo, setSpoInfo] = useState<{ sheet: string | null; totalRowsFound: string[]; seamRowsFound: string[] } | null>(null);
  const [existing, setExisting] = useState<DailyTarget[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { void loadDailyTargets().then(setExisting); }, []);

  async function onFile(f: File | undefined) {
    setMsg(''); setRows([]); setSkipped([]); setSpoInfo(null);
    if (!f) return;
    setFileName(f.name);
    // Validasi file SEBELUM parse (3e): xlsx 0.18.5 punya kerentanan parsing
    // (Prototype Pollution / ReDoS) pada file Excel tidak tepercaya — file
    // SPO di sini HANYA boleh diunggah Admin Pengawas (tombol & input
    // disabled bila bukan admin, dan policy RLS "daily_targets write admin"
    // menolak simpan dari peran lain), tapi parse-nya tetap jalan di
    // browser pengawas, jadi file jahat tetap harus ditolak sebelum dibaca:
    // ekstensi .xlsx/.xls saja dan ukuran maks 15 MB (file SPO asli
    // ~9,5 MB; di atas itu bukan file SPO yang wajar).
    if (!/\.xlsx?$/i.test(f.name)) { setMsg('File harus berekstensi .xlsx atau .xls.'); return; }
    if (f.size > 15 * 1024 * 1024) { setMsg(`File terlalu besar (${(f.size / (1024 * 1024)).toFixed(1)} MB) — maks 15 MB. File SPO asli ~9,5 MB.`); return; }
    try {
      const buf = await f.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array', cellDates: true });
      // 1) Coba format SPO asli dulu (sheet "Plan Hauling*" / "SPO*",
      //    baris tanggal serial Excel + baris total "…Product").
      const spo = parseSpoWorkbook(wb);
      if (spo.ok && spo.rows.length) {
        setSpoInfo({ sheet: spo.sheet, totalRowsFound: spo.totalRowsFound, seamRowsFound: spo.seamRowsFound });
        setRows(spo.rows); setSkipped(spo.skipped); setMsg(spo.message);
        return;
      }
      // 2) Fallback: file sederhana 2 kolom TANGGAL + TARGET.
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null });
      // Cari baris header
      let headerIdx = -1; let dateCol = -1; let targetCol = -1;
      for (let i = 0; i < Math.min(aoa.length, 20); i++) {
        const row = aoa[i] ?? [];
        const dIdx = row.findIndex((c) => /tanggal|date|^tgl$/i.test(String(c ?? '').trim()));
        const tIdx = row.findIndex((c) => /target|tonase|ton$/i.test(String(c ?? '').trim()));
        if (dIdx >= 0 && tIdx >= 0) { headerIdx = i; dateCol = dIdx; targetCol = tIdx; break; }
      }
      if (headerIdx < 0) { setMsg('Header tidak ditemukan. File harus punya kolom TANGGAL dan TARGET (tonase). Lihat format yang diharapkan di bawah.'); return; }
      const parsed: ParsedRow[] = []; const skip: SkippedRow[] = []; const seen = new Set<string>();
      for (let i = headerIdx + 1; i < aoa.length; i++) {
        const row = aoa[i] ?? [];
        const tanggal = parseDateCell(row[dateCol]);
        const target = parseTargetCell(row[targetCol]);
        if (!tanggal && target == null) continue; // baris kosong
        if (!tanggal) { skip.push({ baris: i + 1, alasan: 'tanggal tidak terbaca' }); continue; }
        if (target == null) { skip.push({ baris: i + 1, alasan: `target tanggal ${tanggal} tidak valid/kosong` }); continue; }
        if (seen.has(tanggal)) { skip.push({ baris: i + 1, alasan: `tanggal ${tanggal} duplikat di file (dipakai yang pertama)` }); continue; }
        seen.add(tanggal); parsed.push({ tanggal, target_ton: Math.round(target * 100) / 100 });
      }
      parsed.sort((a, b) => (a.tanggal < b.tanggal ? -1 : 1));
      setRows(parsed); setSkipped(skip);
      if (!parsed.length) setMsg('Tidak ada baris target yang valid di file ini. Periksa format kolom tanggal & target.');
    } catch (e: any) {
      setMsg('Gagal membaca file Excel: ' + (e?.message ?? e));
    }
  }

  const period = rows.length ? eomLabel(eomPeriodStart(rows[0].tanggal)) : '';
  const periodKey = rows.length ? eomKey(eomPeriodStart(rows[0].tanggal)) : '';

  async function confirm() {
    if (!rows.length) return;
    setBusy(true); setMsg('');
    const res = await saveDailyTargets(rows, periodKey, fileName);
    setBusy(false);
    if (!res.ok) { setMsg('Gagal menyimpan target: ' + (res.error ?? '')); return; }
    setMsg(`Berhasil: ${res.saved} target harian diterapkan untuk periode EOM ${period} (dari file ${fileName}). Dashboard & chart per jam kini memakai target ini.`);
    setExisting(await loadDailyTargets());
    setRows([]); setSkipped([]); setFileName('');
  }

  return (
    <div>
      <h1 style={{ margin: '4px 0 2px' }}>Impor Target — Standar Parameter Operation</h1>
      <p className="muted">Periode EOM = <b>26 sampai 25 bulan berikutnya</b> (bukan 1–31). Admin mengunggah file Excel ini tiap akhir bulan; sistem mengambil target tonase harian per tanggal untuk periode EOM berikutnya. Target 100 ton/hari yang dipakai sebelumnya hanya contoh/default.</p>
      {!isAdmin && <div className="alert warn">Hanya Admin Pengawas yang boleh mengimpor target. Peran kamu ({role}) hanya boleh melihat.</div>}

      <div className="card">
        <h2>Format file yang diharapkan — file SPO asli</h2>
        <p className="muted">File asli <b>SPO_…_to_CSMU.xlsx</b> (contoh: SPO Desember 2026, PT.LHL, 1MRP): sheet <b>“Plan Hauling …”</b> — baris tanggal serial Excel (26 Nov 2026 s.d. 25 Des 2026 untuk EOM Desember 2026), baris PLAN per seam, dan baris total <b>“LS Product”</b> (total periode 30.000 ton; target harian bervariasi 0 / 989,02 / 1.027,52 / 1.229,33 / 1.277,19 ton). Hari 0 ton = tidak ada target produksi, tetap disimpan. Bila tidak ada baris total, sistem menjumlahkan baris PLAN per seam. <b>Fallback:</b> file sederhana 2 kolom TANGGAL + TARGET (nama kolom boleh tanggal/date/tgl dan target/target_ton/tonase, satu baris per tanggal).</p>
        <p className="muted">Template yang meniru format asli: <b>contoh-standar-parameter-operation.xlsx</b> di repo ini (sheet “Plan Hauling …” + sheet “Target Harian (sederhana)”). Struktur lengkap file asli didokumentasikan di <b>docs/SPO_FORMAT.md</b>.</p>
        <label>Unggah file .xlsx *</label>
        <input type="file" accept=".xlsx,.xls" onChange={(e) => void onFile(e.target.files?.[0])} disabled={!isAdmin} />
        {fileName && <p className="muted">File: {fileName}</p>}
      </div>

      {rows.length > 0 && (
        <div className="card">
          <h2>Preview hasil baca ({rows.length} tanggal) — periode EOM {period}</h2>
          {spoInfo && <p className="muted">Sumber: sheet <b>{spoInfo.sheet ?? '—'}</b> · baris total: <b>{spoInfo.totalRowsFound.join(' + ') || '— (dijumlahkan dari baris PLAN per seam)'}</b> · baris seam PLAN terbaca: {spoInfo.seamRowsFound.length} ({spoInfo.seamRowsFound.join(', ') || '—'}).</p>}
          <p className="muted">Periksa dulu sebelum diterapkan. Target yang sudah ada untuk tanggal yang sama akan <b>diganti</b> dengan nilai dari file ini. Hari bertarget <b>0,00 ton</b> = tidak ada target produksi hari itu (bukan data hilang).</p>
          <div style={{ maxHeight: 320, overflow: 'auto' }}>
          <table><thead><tr><th>Tanggal</th><th>Target (ton/hari)</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.tanggal}><td>{r.tanggal}</td><td>{r.target_ton.toLocaleString('id-ID', { maximumFractionDigits: 2 })} ton</td></tr>
          ))}</tbody></table>
          </div>
          <p className="muted">Total target periode ini: <b>{rows.reduce((a, r) => a + r.target_ton, 0).toLocaleString('id-ID', { maximumFractionDigits: 2 })} ton</b> · Rata-rata: <b>{(rows.reduce((a, r) => a + r.target_ton, 0) / rows.length).toLocaleString('id-ID', { maximumFractionDigits: 2 })} ton/hari</b></p>
          {skipped.length > 0 && <div className="alert warn">Baris dilewati ({skipped.length}): {skipped.slice(0, 10).map((s) => `baris ${s.baris} (${s.alasan})`).join('; ')}{skipped.length > 10 ? '…' : ''}</div>}
          <button className="btn" onClick={() => void confirm()} disabled={!isAdmin || busy}>{busy ? 'Menyimpan…' : `Terapkan ${rows.length} target ini`}</button>
          {msg && <div className="alert ok" style={{ marginTop: 10 }}>{msg}</div>}
        </div>
      )}
      {msg && rows.length === 0 && <div className="alert err">{msg}</div>}

      <div className="card">
        <h2>Target yang sudah tersimpan ({existing.length})</h2>
        {existing.length === 0 && <p className="muted">Belum ada target EOM yang diimpor. Dashboard memakai target default pengawas (contoh 100 ton/hari) dan menampilkan "target EOM belum diimpor" — target tidak dikarang dari file yang belum ada.</p>}
        {existing.length > 0 && (
          <div style={{ maxHeight: 300, overflow: 'auto' }}>
          <table><thead><tr><th>Tanggal</th><th>Target</th><th>Periode EOM</th><th>Sumber file</th></tr></thead>
          <tbody>{existing.map((t) => (
            <tr key={t.tanggal}><td>{t.tanggal}</td><td>{Number(t.target_ton).toLocaleString('id-ID', { maximumFractionDigits: 2 })} ton</td><td>{t.periode_eom}</td><td>{t.sumber_file ?? '—'}</td></tr>
          ))}</tbody></table>
          </div>
        )}
      </div>
    </div>
  );
}
