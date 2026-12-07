#!/usr/bin/env python3
"""Generate bot/fixtures/eom-paged.json (ronde 4).

Turunan eom-multi-day.json + 1.250 ritase CLOSE @10,00 ton, disebar
26 Agu-25 Sep 2026 (40/hari, +10 ekstra tgl 26 Agu). Vendor selang-seling
BPH/MAS, DT digilir dari master_dt yang ada. Semua trip CLOSE, netto 10 ton
< kapasitas (30-36) -> tidak menambah overweight.

Ekspektasi agregat EOM 26 Agu-25 Sep 2026 (dihitung program, bukan karangan):
  aktual  = 213,71 + 1.250*10,00 = 12.713,71 ton
  target  = 600,00 ton (semua tanggal punya baris SPO di fixture)
  pct     = 2.119,0%  (12.713,71 / 600 * 100)
  CLOSE   = 8 + 1.250 = 1.258 ; OPEN = 2 ; overspeed = 2 ; overweight = 1
  BPH     = 153,19 + 625*10 = 6.403,19 ton
  MAS     = 60,52 + 625*10 = 6.310,52 ton
Total baris: trips 1.260, weighbridge 1.258 (keduanya > 1000 -> tanpa
paginasi, agregat EOM dari Supabase akan terpotong di 1000 baris).
"""
import json
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
base = json.loads((HERE / "eom-multi-day.json").read_text(encoding="utf-8"))

DT_IDS = ["dt-dt023", "dt-dt025", "dt-dt026", "dt-dt029", "dt-dt819", "dt-dt807", "dt-dt822"]
VENDORS = ["v-bph", "v-mas"]

trips, weighs = [], []
n = 0
start = date(2026, 8, 26)
for day in range(31):  # 26 Agu s.d. 25 Sep
    d = start + timedelta(days=day)
    count = 50 if day == 0 else 40  # 50 + 30*40 = 1.250
    for k in range(count):
        n += 1
        dt_id = DT_IDS[n % len(DT_IDS)]
        vendor = VENDORS[n % 2]
        hour = 6 + (k % 11)  # 06:00-16:00 WIB
        minute = (k * 7) % 60
        trips.append({
            "id": f"t-p{n:04d}", "surat_jalan": f"26P{n:06d}",
            "trip_date": str(d), "status": "CLOSE",
            "dt_id": dt_id, "vendor_id": vendor,
            "driver_name": "BELUM DIKONFIRMASI",
            "jam_masuk_tambang": f"{d}T05:00:00+07:00",
            "jam_keluar_tambang": f"{d}T{hour:02d}:{minute:02d}:00+07:00",
            "created_at": f"{d}T05:00:00+07:00",
            "shift": "Shift 1", "is_seed": False,
        })
        weighs.append({
            "id": f"w-p{n:04d}", "trip_id": f"t-p{n:04d}",
            "netto_ton": 10.0, "bruto_ton": 25.53, "tara_ton": 15.53,
            "weighed_at": f"{d}T{hour:02d}:{minute + 5 if minute < 55 else 59:02d}:00+07:00",
            "driver_name": "BELUM DIKONFIRMASI",
            "weighed_by_name": "TUWAH", "tempat_timbang": "WB1",
            "no_surat_timbangan": f"17P{n:05d}/1",
        })
assert n == 1250, n
assert len(trips) == 1250 and len(weighs) == 1250

base["trips"].extend(trips)
base["weighbridge"].extend(weighs)
base["_catatan"] = (
    "Fixture TES PAGINASI ronde 4 — eom-multi-day.json + 1.250 ritase CLOSE @10,00 ton "
    "(26 Agu-25 Sep 2026, 50 tgl 26 Agu + 40/hari sisanya; vendor selang-seling BPH/MAS). "
    "Total baris: trips 1.260, weighbridge 1.258 (keduanya > 1000). "
    "Ekspektasi agregat EOM 26 Agu-25 Sep 2026: aktual 12.713,71 / target 600,00 (2.119,0%), "
    "1.258 CLOSE, 2 OPEN, 2 overspeed, 1 overweight; BPH 6.403,19 ton, MAS 6.310,52 ton."
)
out = HERE / "eom-paged.json"
out.write_text(json.dumps(base, ensure_ascii=False, indent=1), encoding="utf-8")
print(f"ditulis {out}: trips={len(base['trips'])} weighbridge={len(base['weighbridge'])}")
