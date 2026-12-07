// Grafik batang sederhana (tanpa library eksternal) — cukup untuk dashboard produksi.
export function BarChart({ data, unit = 'ton' }: { data: { label: string; value: number }[]; unit?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div>
      {data.map((d) => (
        <div key={d.label} className="bar-row">
          <span className="lbl">{d.label}</span>
          <div className="bar"><div style={{ width: `${(d.value / max) * 100}%` }} /></div>
          <span className="val">{d.value.toLocaleString('id-ID', { maximumFractionDigits: 1 })} {unit}</span>
        </div>
      ))}
      {data.length === 0 && <p className="muted">Belum ada data.</p>}
    </div>
  );
}
