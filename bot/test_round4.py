#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Tes ronde 4 bot hauling — paginasi SupabaseRest + target harian 0.

Jalankan dari folder bot/:  python3 test_round4.py
Keluar 0 bila semua tes lolos. Hanya stdlib, tanpa Supabase asli.
"""
import json
import os
import sys
from datetime import date
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bot as B  # noqa: E402

PASS = []
FAIL = []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print(f"  [{'OK' if cond else 'GAGAL'}] {name}" + (f" — {detail}" if detail else ""))


class FakeRest(B.SupabaseRest):
    """SupabaseRest dengan _req() palsu: memotong data sesuai limit+offset
    dari query string, persis seperti PostgREST. Menghitung request."""

    def __init__(self, tables):
        super().__init__("http://fake.local", "fake-key")
        self.tables = tables
        self.requests = []

    def _req(self, method, path):
        self.requests.append(path)
        q = parse_qs(urlparse(path).query)
        name = path.split("/rest/v1/")[1].split("?")[0]
        rows = list(self.tables.get(name, []))
        for key, vals in q.items():
            if key.endswith("=eq."):
                pass
        # filter eq sederhana: ?kolom=eq.nilai
        for key, vals in q.items():
            if key in ("select", "limit", "offset", "order"):
                continue
            if vals and vals[0].startswith("eq."):
                rows = [r for r in rows if str(r.get(key)) == vals[0][3:]]
        limit = int(q.get("limit", ["1000"])[0])
        offset = int(q.get("offset", ["0"])[0])
        return rows[offset:offset + limit]


def test_pagination():
    print("== 1. Paginasi SupabaseRest.table() (mock PostgREST) ==")
    rows = [{"id": f"r{i:04d}", "v": i} for i in range(1250)]
    store = FakeRest({"trips": rows})

    got = store.table("trips", page_size=100)
    check("1250 baris terambil semua (page_size=100)",
          len(got) == 1250 and [r["id"] for r in got] == [r["id"] for r in rows],
          f"dapat {len(got)} baris, {len(store.requests)} request")
    check("tanpa duplikat / tanpa lompat",
          len({r['id'] for r in got}) == 1250)
    check("13 request untuk 1250 baris @100 (12 penuh + 1 parsial)",
          len(store.requests) == 13, f"{len(store.requests)} request")

    store.requests.clear()
    got = store.table("trips", limit=250, page_size=100)
    check("limit=250 dihormati (3 request, 250 baris)",
          len(got) == 250 and len(store.requests) == 3,
          f"{len(got)} baris, {len(store.requests)} request")

    store2 = FakeRest({"trips": rows[:5]})
    got = store2.table("trips", page_size=100)
    check("data kecil (5 baris) tetap 1 request & utuh",
          len(got) == 5 and len(store2.requests) == 1)

    store3 = FakeRest({"trips": rows})
    got = store3.table("trips")  # default page_size env (1000)
    check("default page_size=1000: 1250 baris dalam 2 request",
          len(got) == 1250 and len(store3.requests) == 2,
          f"{len(store3.requests)} request")

    store4 = FakeRest({"trips": rows})
    got = store4.table_eq("trips", "v", "7", page_size=100)
    check("table_eq() ikut terpaginasi",
          len(got) == 1 and got[0]["id"] == "r0007", f"dapat {len(got)} baris")


def test_eom_paged_end_to_end():
    print("== 2. Agregat EOM ujung-ke-ujung di atas data >1000 baris ==")
    fx = json.loads((B.BOT_DIR / "fixtures" / "eom-paged.json").read_text(encoding="utf-8"))
    assert len(fx["trips"]) == 1260 and len(fx["weighbridge"]) == 1258

    # Jalur A: FixtureStore (seperti --fixture di CLI)
    data = B.load_all(B.FixtureStore(str(B.BOT_DIR / "fixtures" / "eom-paged.json")))
    now = B.parse_iso("2026-09-25T19:00:00+07:00")
    s = B.build_eom_stats(data, date(2026, 8, 26), date(2026, 9, 25), now)
    check("FixtureStore: aktual 12.713,71 ton", abs(s["actual_ton"] - 12713.71) < 0.01,
          f"aktual={s['actual_ton']}")
    check("FixtureStore: target 600,00 ton", abs(s["target_ton"] - 600.0) < 0.01,
          f"target={s['target_ton']}")
    check("FixtureStore: 1.258 CLOSE / 2 OPEN", s["trips_close"] == 1258 and s["trips_open"] == 2,
          f"CLOSE={s['trips_close']} OPEN={s['trips_open']}")
    check("FixtureStore: 2 overspeed / 1 overweight", s["overspeed"] == 2 and s["overweight"] == 1)
    check("FixtureStore: BPH 6.403,19 / MAS 6.310,52",
          "PT.BPH 6.403,19 ton" in s["per_vendor"] and "PT.MAS 6.310,52 ton" in s["per_vendor"],
          s["per_vendor"])

    # Jalur B: SupabaseRest ASLI (kode paginasi yang diperbaiki) + _req mock
    # -> membuktikan loop limit+offset mengambil semua baris sebelum agregat.
    store = FakeRest({k: v for k, v in fx.items() if isinstance(v, list)})
    data2 = B.load_all(store)
    check("SupabaseRest mock: trips terambil 1.260 (bukan 1000)",
          len(data2["trips"]) == 1260, f"{len(data2['trips'])} baris")
    check("SupabaseRest mock: weighbridge terambil 1.258 (bukan 1000)",
          len(data2["weighbridge"]) == 1258, f"{len(data2['weighbridge'])} baris")
    s2 = B.build_eom_stats(data2, date(2026, 8, 26), date(2026, 9, 25), now)
    check("SupabaseRest mock: agregat sama dengan jalur FixtureStore",
          s2 == s, f"aktual={s2['actual_ton']} target={s2['target_ton']}")

    # Bukti potongnya bug lama: limit=1000 tanpa paginasi
    old_trips = fx["trips"][:1000]
    old_total = sum(
        float(w.get("netto_ton") or 0) for w in fx["weighbridge"][:1000]
        if (lambda t: t and str(t.get("trip_date")) >= "2026-08-26")(
            next((t for t in old_trips if str(t.get("id")) == str(w.get("trip_id"))), None))
    )
    check("bug lama memang memotong (1000 baris pertama < total)",
          old_total < 12713.71, f"total 1000 pertama={old_total:.2f} vs 12.713,71")


def test_target_zero():
    print("== 3. Target harian 0 dihormati, None tetap fallback 100 ==")
    check("settings tanpa kunci -> 100", B._default_daily_target({}) == 100.0)
    check("settings None -> 100", B._default_daily_target({"daily_target_ton": None}) == 100.0)
    check("settings 0 -> 0 (BUKAN 100)", B._default_daily_target({"daily_target_ton": 0}) == 0.0)
    check("settings 300 -> 300", B._default_daily_target({"daily_target_ton": 300}) == 300.0)

    base = {
        "_settings": {"daily_target_ton": 0, "work_start_hour": 6, "work_end_hour": 18},
        "daily_targets": [], "weighbridge": [], "trips": [], "overspeed_events": [],
        "_trip_by_id": {}, "_dt_by_id": {}, "_vendor_by_id": {},
    }
    now = B.parse_iso("2026-08-29T14:00:00+07:00")
    p = B.day_progress(base, "2026-08-29", now)
    check("day_progress: target 0 bila settings 0 & tanpa baris SPO",
          p["target_ton"] == 0.0, f"target={p['target_ton']}")
    check("check_target_lag: TIDAK ada alert TARGET_TERTINGGAL di hari target 0",
          B.check_target_lag(base, "2026-08-29", now) == [])

    base_none = dict(base)
    base_none["_settings"] = {"work_start_hour": 6, "work_end_hour": 18}
    p2 = B.day_progress(base_none, "2026-08-29", now)
    check("day_progress: target 100 bila settings tanpa daily_target_ton",
          p2["target_ton"] == 100.0, f"target={p2['target_ton']}")

    # EOM: tanggal tanpa baris SPO memakai default — 0 bila settings 0.
    data_eom = dict(base)
    data_eom["daily_targets"] = [{"tanggal": "2026-08-26", "target_ton": 300}]
    s = B.build_eom_stats(data_eom, date(2026, 8, 26), date(2026, 8, 28), now)
    check("EOM settings 0: 26 Agu 300 + 27-28 Agu 0 = total target 300",
          abs(s["target_ton"] - 300.0) < 0.01, f"total_target={s['target_ton']}")
    data_eom_none = dict(data_eom)
    data_eom_none["_settings"] = {"work_start_hour": 6, "work_end_hour": 18}
    s2 = B.build_eom_stats(data_eom_none, date(2026, 8, 26), date(2026, 8, 28), now)
    check("EOM settings None: 300 + 100 + 100 = total target 500",
          abs(s2["target_ton"] - 500.0) < 0.01, f"total_target={s2['target_ton']}")


if __name__ == "__main__":
    test_pagination()
    test_eom_paged_end_to_end()
    test_target_zero()
    print(f"\nRINGKASAN: {len(PASS)} lolos, {len(FAIL)} gagal")
    if FAIL:
        print("GAGAL:", ", ".join(FAIL))
        sys.exit(1)
    print("SEMUA TES RONDE 4 LOLOS")
