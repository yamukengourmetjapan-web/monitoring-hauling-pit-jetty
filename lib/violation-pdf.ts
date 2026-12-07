// Generator PDF "Surat Peringatan / Reminder Pelanggaran" (HSE).
// PENTING: surat ini ditujukan kepada DRIVER (tembusan: pengawas hauling
// vendor) — BUKAN kepada HSE. HSE hanya memantau daftar reminder; yang
// menerima peringatan adalah driver yang melakukan pelanggaran.
// Dipakai library pdfkit (JavaScript murni, tanpa dependensi native —
// aman jalan di serverless Netlify). Font built-in Helvetica (Latin).
// Bahasa Indonesia, angka format Indonesia (koma desimal, ton).
import PDFDocument from 'pdfkit';

export interface ViolationHistoryItem {
  tanggal: string; // ISO yyyy-mm-dd
  jenis: string; // OVERWEIGHT / OVERSPEED
  ringkasan: string;
}

export interface ViolationPdfData {
  nomor_surat: string; // contoh: SP-OVERSPEED-LHL/2026/08/001
  tanggal_terbit: string; // ISO yyyy-mm-dd
  driver: string; // sesuai docket (bukan admin timbangan)
  dt_code: string;
  vendor: string;
  surat_jalan: string;
  no_surat_timbangan?: string | null;
  seam: string;
  quality: string;
  jenis: 'OVERSPEED' | 'OVERWEIGHT';
  batas: string; // sudah diformat, contoh: "40 km/jam" / "30,00 ton"
  aktual: string; // contoh: "47 km/jam" / "35,52 ton"
  selisih: string; // contoh: "+7 km/jam" / "+5,52 ton"
  zona: string; // Pit / Haul bermuatan / Return kosong / Jetty
  lokasi_detail: string; // segmen jalan / tempat timbang
  koordinat?: string | null; // "lat -1,12345, lng 114,54321" (bila ada GPS)
  koridor_km?: string | null; // "±3,2 km dari Pit" (bila bisa dihitung)
  waktu_kejadian: string; // ISO datetime (ditampilkan WIB)
  tempat_timbang?: string | null;
  admin_timbangan?: string | null;
  riwayat: ViolationHistoryItem[];
  jumlah_pelanggaran_sebelumnya: number;
}

export function formatTanggalID(iso: string): string {
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00+07:00' : iso);
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
}

export function formatWaktuID(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('id-ID', {
    day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta',
  }) + ' WIB';
}

/** Nomor surat: SP-<JENIS>-LHL/YYYY/MM/<4 digit dari id reminder>.
 *  Tahun/bulan diambil dalam WIB (Asia/Jakarta) — server (Netlify) jalan
 *  di UTC, jadi new Date().getFullYear()/getMonth() mentah bisa salah
 *  bulan di sekitar pergantian bulan WIB (00:00–06:59 WIB masih tanggal
 *  kemarin di UTC). */
export function letterNoFor(jenis: 'OVERSPEED' | 'OVERWEIGHT', createdAt: string, reminderId: string): string {
  const d = new Date(createdAt);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value ?? String(d.getFullYear());
  const m = parts.find((p) => p.type === 'month')?.value ?? String(d.getMonth() + 1).padStart(2, '0');
  const seq = String(reminderId).replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase().padStart(4, '0');
  return `SP-${jenis}-LHL/${y}/${m}/${seq}`;
}

export function buildViolationPdfBuffer(data: ViolationPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 48, bottom: 48, left: 56, right: 56 } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const section = (title: string) => {
      if (doc.y > 680) doc.addPage();
      doc.moveDown(0.6).font('Helvetica-Bold').fontSize(11).text(title, { underline: false });
      doc.moveDown(0.2);
      doc.strokeColor('#999999').lineWidth(0.5)
        .moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.width - doc.page.margins.right, doc.y).stroke();
      doc.moveDown(0.4);
    };
    const row = (label: string, value: string) => {
      doc.font('Helvetica').fontSize(10);
      doc.font('Helvetica-Bold').text(label, { continued: true, width: 150 });
      doc.font('Helvetica').text(`: ${value || '—'}`, { width: W - 150 });
      doc.moveDown(0.15);
    };

    // ---- Kop ----
    doc.font('Helvetica-Bold').fontSize(14).text('PT LAUTAN HUTAN LESTARI', { align: 'center' });
    doc.font('Helvetica').fontSize(10).text('Coal Mining Project — Hauling Pit-Jetty, Pit Durian, Site Tangucin', { align: 'center' });
    doc.moveDown(0.3);
    doc.strokeColor('#000000').lineWidth(1)
      .moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.width - doc.page.margins.right, doc.y).stroke();
    doc.moveDown(0.8);

    // ---- Judul ----
    doc.font('Helvetica-Bold').fontSize(13).text('SURAT PERINGATAN / REMINDER PELANGGARAN', { align: 'center' });
    doc.font('Helvetica').fontSize(10)
      .text(`Nomor: ${data.nomor_surat}`, { align: 'center' })
      .text(`Tanggal: ${formatTanggalID(data.tanggal_terbit)}`, { align: 'center' });
    doc.moveDown(0.6);

    // ---- Kepada ----
    doc.font('Helvetica').fontSize(10).text('Kepada Yth.', { continued: false });
    doc.font('Helvetica-Bold').text(`Driver DT ${data.dt_code} — ${data.driver}`);
    doc.font('Helvetica').text(`Vendor Hauling: ${data.vendor}`);
    doc.font('Helvetica').text(`Tembusan: Pengawas Hauling ${data.vendor}`);
    doc.moveDown(0.4);
    doc.font('Helvetica').text(
      'Dengan hormat, melalui surat ini kami menyampaikan bahwa Saudara tercatat melakukan pelanggaran ' +
      'dalam kegiatan hauling Pit-Jetty sebagai berikut:',
    );
    doc.moveDown(0.3);

    // ---- 1. Data ritase ----
    section('1. Data Ritase');
    row('Nomor Surat Jalan', data.surat_jalan);
    if (data.no_surat_timbangan) row('No Surat Timbangan', data.no_surat_timbangan);
    row('Nomor DT', data.dt_code);
    row('Vendor hauling', data.vendor);
    row('Driver (sesuai docket)', data.driver);
    row('Seam / Quality', `${data.seam} / ${data.quality}`);
    if (data.tempat_timbang) row('Tempat timbang', data.tempat_timbang);
    if (data.admin_timbangan) row('Admin timbangan', data.admin_timbangan);

    // ---- 2. Detail pelanggaran ----
    section('2. Detail Pelanggaran');
    row('Jenis pelanggaran', data.jenis === 'OVERSPEED' ? 'Overspeed (melebihi batas kecepatan)' : 'Overweight (muatan melebihi kapasitas DT)');
    row('Batas yang berlaku', data.batas);
    row('Aktual tercatat', data.aktual);
    row('Selisih', data.selisih);
    row('Waktu kejadian', formatWaktuID(data.waktu_kejadian));

    // ---- 3. Detail lokasi ----
    section('3. Detail Lokasi');
    row('Zona', data.zona);
    row('Lokasi', data.lokasi_detail);
    if (data.koordinat) row('Koordinat GPS', data.koordinat);
    if (data.koridor_km) row('Posisi di koridor Pit–Jetty', data.koridor_km);
    row('Koridor', 'Pit Durian-Jetty (Hauling to Jetty)');

    // ---- 4. Riwayat — PER UNIT DT (dt_code), bukan per driver (4a).
    // Riwayat dihitung dari reminders + overspeed_events dengan filter
    // dt_code (lihat route PDF) — satu DT bisa dipakai beberapa driver,
    // jadi judul/teks "Riwayat Pelanggaran Driver" membebankan pelanggaran
    // driver lain ke driver yang menerima surat ini. Judul dan kalimat
    // memakai unit DT; nama driver tetap tercantum di bagian Kepada.
    section(`4. Riwayat Pelanggaran DT ${data.dt_code}`);
    if (data.jumlah_pelanggaran_sebelumnya <= 0 && data.riwayat.length === 0) {
      doc.font('Helvetica').fontSize(10)
        .text(`Tidak ada pelanggaran sebelumnya yang tercatat untuk unit DT ${data.dt_code} ini (ini pelanggaran pertama yang tercatat di sistem untuk unit ini).`);
    } else {
      doc.font('Helvetica').fontSize(10)
        .text(`Unit DT ${data.dt_code} ini tercatat melakukan ${data.jumlah_pelanggaran_sebelumnya} pelanggaran sebelumnya:`);
      doc.moveDown(0.2);
      data.riwayat.slice(0, 10).forEach((h, i) => {
        doc.font('Helvetica').fontSize(10)
          .text(`${i + 1}. ${formatTanggalID(h.tanggal)} — ${h.jenis}: ${h.ringkasan}`);
        doc.moveDown(0.1);
      });
    }

    // ---- 5. Tindakan yang diminta ----
    section('5. Tindakan yang Diminta');
    const actions = data.jenis === 'OVERSPEED'
      ? [
        'Patuhi batas kecepatan di setiap zona (Pit 25 km/jam, haul bermuatan 40 km/jam, return kosong 50 km/jam).',
        'Kurangi kecepatan sebelum memasuki zona Pit dan area Jetty.',
        'Pengawas hauling vendor melakukan pembinaan kepada driver dan mencatatnya.',
        'Pelanggaran berulang dapat dikenakan sanksi sesuai aturan perusahaan.',
      ]
      : [
        'Kurangi muatan pada ritase berikutnya agar NETTO tidak melebihi kapasitas DT.',
        'Koordinasikan dengan operator excavator (CEK-67 / CEK-62) saat loading di Pit.',
        'Pengawas hauling vendor melakukan pembinaan kepada driver dan mencatatnya.',
        'Pelanggaran berulang dapat dikenakan sanksi sesuai aturan perusahaan.',
      ];
    actions.forEach((a, i) => {
      doc.font('Helvetica').fontSize(10).text(`${i + 1}. ${a}`);
      doc.moveDown(0.1);
    });

    // ---- Penutup ----
    doc.moveDown(0.5);
    doc.font('Helvetica').fontSize(10)
      .text('Demikian surat peringatan ini disampaikan untuk menjadi perhatian dan segera ditindaklanjuti. Terima kasih atas kerja samanya.');
    doc.moveDown(1.2);

    // ---- Tanda tangan ----
    // Guard halaman (4a): blok tanda tangan + footer butuh ~150 pt vertikal.
    // Bila sisa halaman < itu, pindah ke halaman baru supaya blok tidak
    // terpotong dua halaman (dulu: doc.y bisa sudah di bawah 680 dan
    // tanda tangan jatuh melewati batas bawah A4).
    if (doc.y > 640) doc.addPage();
    const ySig = doc.y;
    doc.font('Helvetica').fontSize(10).text(`Tangucin, ${formatTanggalID(data.tanggal_terbit)}`, { align: 'right' });
    doc.moveDown(0.4);
    const colW = W / 2;
    const x0 = doc.page.margins.left;
    doc.font('Helvetica').fontSize(10)
      .text('Driver,', x0, doc.y, { width: colW })
      .text('Pengawas Hauling,', x0 + colW, doc.y - 12, { width: colW });
    doc.moveDown(3);
    doc.font('Helvetica-Bold').fontSize(10)
      .text(`( ${data.driver} )`, x0, doc.y, { width: colW })
      .text(`( Pengawas ${data.vendor} )`, x0 + colW, doc.y - 12, { width: colW });
    void ySig;

    // ---- Footer ----
    doc.moveDown(1.5);
    doc.font('Helvetica-Oblique').fontSize(8).fillColor('#666666')
      .text('Dokumen ini diterbitkan otomatis oleh Sistem Monitoring Hauling Pit-Jetty PT Lautan Hutan Lestari. ' +
        'Surat ini ditujukan kepada driver dan tembusan pengawas hauling vendor.', { align: 'center' });

    doc.end();
  });
}
