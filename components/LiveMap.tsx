'use client';
import { useEffect, useRef, useState } from 'react';
import { formatID, ROADIQ_PRIORITY_ALERT, ROADIQ_PRIORITY_WATCH, ROADIQ_PRIORITY_MAX, SPEED_LIMITS } from '../lib/constants';
import { haversineM, type SpeedLimits } from '../lib/gps';

export interface MapPosition {
  imei: string;
  dt_code: string | null;
  lat: number;
  lng: number;
  speed_kmh: number;
  recorded_at: string;
  load_status?: string;
}

export interface MapSegment {
  segment_no: number;
  // Geometri GeoJSON LineString dari server: coordinates [lng, lat].
  geometry?: { type: string; coordinates: [number, number][] } | null;
  // Fallback kalau server mengirim polyline siap pakai [lat, lng].
  polyline?: [number, number][];
  priority_score?: number | null;
  avg_speed_kmh?: number | null;
  observation_count?: number | null;
  sample_count?: number | null;
}

// Basemap gratis tanpa API key: OSM (default) dan satelit Esri World Imagery.
const BASEMAPS = {
  osm: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19,
  },
  sat: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Esri, Maxar, Earthstar Geographics',
    maxZoom: 19,
  },
} as const;
type BasemapKey = keyof typeof BASEMAPS;

// Warna segmen jalan ikut skor prioritas ROADIQ (skala 0–10, SATU sumber
// kebenaran di lib/constants.ts — ikut V0Algorithm: ambang 3,0).
function segmentColor(priorityScore: number | null | undefined): string {
  if (priorityScore == null) return '#0e7490'; // Biru: skor ROADIQ belum ada.
  if (priorityScore < ROADIQ_PRIORITY_WATCH) return '#15803d'; // Hijau: kondisi relatif baik.
  if (priorityScore < ROADIQ_PRIORITY_ALERT) return '#ca8a04'; // Kuning: pantau.
  return '#b91c1c'; // Merah: perbaiki dulu.
}

// Escape string sebelum disisipkan ke HTML popup Leaflet — label/IMEI/kode DT
// berasal dari data (bisa berisi karakter HTML) dan bindPopup memakai innerHTML.
function escapeHtml(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Peta Leaflet + OpenStreetMap / satelit Esri (gratis, tanpa API key).
// Leaflet dimuat dinamis di client saja supaya build Next.js (SSR) tidak gagal.
export default function LiveMap({ positions, route, pit, jetty, demoCorridor, segments = [], speedLimits }: {
  positions: MapPosition[];
  route: { lat: number; lng: number }[];
  pit: { lat: number; lng: number; label: string } | null;
  jetty: { lat: number; lng: number; label: string } | null;
  demoCorridor: boolean;
  segments?: MapSegment[];
  /** Batas kecepatan dari tabel settings (Pit / bermuatan / kosong).
   *  Bila tidak dikirim (mode demo), pakai default SPEED_LIMITS.
   *  JANGAN hardcode 40 di warna marker. */
  speedLimits?: SpeedLimits;
}) {
  const divRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const tileRef = useRef<any>(null);
  const segmentGroupRef = useRef<any>(null);
  const [basemap, setBasemap] = useState<BasemapKey>('osm');
  const basemapRef = useRef<BasemapKey>('osm');

  // Pasang tile layer basemap yang dipilih; hapus tile layer lama supaya tidak menumpuk.
  const applyBasemap = async (kind: BasemapKey) => {
    const L = (await import('leaflet')).default;
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) {
      map.removeLayer(tileRef.current);
      tileRef.current = null;
    }
    const def = BASEMAPS[kind];
    tileRef.current = L.tileLayer(def.url, { attribution: def.attribution, maxZoom: def.maxZoom }).addTo(map);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import('leaflet')).default;
      await import('leaflet/dist/leaflet.css');
      if (cancelled || !divRef.current || mapRef.current) return;
      const center: [number, number] = pit ? [pit.lat, pit.lng] : [-1.1378, 114.5815];
      const map = L.map(divRef.current).setView(center, 12);
      mapRef.current = map;
      await applyBasemap(basemapRef.current);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pit]);

  // Ganti basemap saat pengguna menekan tombol Peta / Satelit.
  useEffect(() => {
    basemapRef.current = basemap;
    void applyBasemap(basemap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [basemap]);

  useEffect(() => {
    (async () => {
      const L = (await import('leaflet')).default;
      const map = mapRef.current;
      if (!map) return;
      // Bersihkan layer lama kecuali tile layer (tile layer punya attribution).
      map.eachLayer((layer: any) => { if (layer.options && !layer.options.attribution) map.removeLayer(layer); });
      // Hapus juga LayerGroup segmen dari render sebelumnya, bila masih menempel.
      if (segmentGroupRef.current) {
        map.removeLayer(segmentGroupRef.current);
        segmentGroupRef.current = null;
      }
      const bounds: [number, number][] = [];
      const dot = (color: string, label: string) => L.divIcon({
        className: '', html: `<div style="background:${color};color:#fff;font-weight:700;font-size:11px;padding:3px 7px;border-radius:999px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);white-space:nowrap;">${escapeHtml(label)}</div>`,
      });
      if (pit) {
        L.marker([pit.lat, pit.lng], { icon: dot('#0e7490', 'PIT' + (demoCorridor ? ' (contoh)' : '')) }).addTo(map)
          .bindPopup(`<b>${escapeHtml(pit.label)}</b><br/>Titik loading${demoCorridor ? ' — CONTOH, ganti dengan koordinat survei' : ''}`);
        bounds.push([pit.lat, pit.lng]);
      }
      if (jetty) {
        L.marker([jetty.lat, jetty.lng], { icon: dot('#b45309', 'JETTY' + (demoCorridor ? ' (contoh)' : '')) }).addTo(map)
          .bindPopup(`<b>${escapeHtml(jetty.label)}</b><br/>Titik bongkar${demoCorridor ? ' — CONTOH, ganti dengan koordinat survei' : ''}`);
        bounds.push([jetty.lat, jetty.lng]);
      }
      if (pit && jetty) {
        L.polyline([[pit.lat, pit.lng], [jetty.lat, jetty.lng]], { color: '#0e7490', weight: 3, dashArray: '8 6' }).addTo(map)
          .bindPopup('Koridor Pit → Jetty' + (demoCorridor ? ' (contoh)' : ''));
      }
      if (route.length > 1) {
        L.polyline(route.map((p) => [p.lat, p.lng] as [number, number]), { color: '#b91c1c', weight: 3 }).addTo(map);
        route.forEach((p) => bounds.push([p.lat, p.lng]));
      }
      // Gambar segmen jalan ROADIQ sebagai polyline berwarna skor prioritas.
      const segmentGroup = L.layerGroup();
      segments.forEach((s) => {
        // Geometri GeoJSON [lng, lat] dikonversi ke [lat, lng] untuk Leaflet.
        let points: [number, number][] = [];
        if (s.geometry?.coordinates?.length) {
          points = s.geometry.coordinates
            .filter((c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
            .map((c) => [c[1], c[0]] as [number, number]);
        } else if (s.polyline?.length) {
          points = s.polyline.filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
        }
        // Geometri kosong: lewati segmen ini diam-diam, jangan crash.
        if (points.length < 2) return;
        const score = s.priority_score ?? null;
        const obs = s.observation_count ?? s.sample_count ?? null;
        const popup = `<b>Segmen ${s.segment_no}</b><br/>` +
          `Skor prioritas: ${score != null ? formatID(Number(score), 2) : '— (skor ROADIQ belum ada)'}<br/>` +
          `Kecepatan rata-rata: ${s.avg_speed_kmh != null ? `${s.avg_speed_kmh} km/jam` : '—'}<br/>` +
          (obs != null ? `Observasi: ${obs}` : '');
        L.polyline(points, { color: segmentColor(score), weight: 5, opacity: 0.9 }).addTo(segmentGroup).bindPopup(popup);
      });
      segmentGroup.addTo(map);
      segmentGroupRef.current = segmentGroup;
      positions.forEach((p) => {
        // Batas kecepatan posisi ini dari settings (4d): di dalam geofence
        // Pit/Jetty (300 m) = batas Pit; di luar itu ikut status muatan
        // (Bermuatan = loaded, selain itu = empty). Dulu hardcode `> 40`
        // untuk semua posisi — pengawas mengubah batas di Pengaturan tapi
        // warna marker tidak ikut berubah.
        const limits = speedLimits ?? SPEED_LIMITS;
        const inPit = pit && haversineM(p.lat, p.lng, pit.lat, pit.lng) <= 300;
        const inJetty = jetty && haversineM(p.lat, p.lng, jetty.lat, jetty.lng) <= 300;
        const limit = inPit || inJetty ? limits.pit : p.load_status === 'Bermuatan' ? limits.loaded : limits.empty;
        const over = p.speed_kmh > limit;
        const label = `${p.dt_code ?? p.imei} · ${p.speed_kmh} km/jam`;
        L.marker([p.lat, p.lng], { icon: dot(over ? '#b91c1c' : '#15803d', label) }).addTo(map)
          .bindPopup(`<b>${escapeHtml(p.dt_code ?? p.imei)}</b><br/>Kecepatan: ${escapeHtml(String(p.speed_kmh))} km/jam (batas ${escapeHtml(String(limit))} km/jam)<br/>Status: ${escapeHtml(p.load_status ?? 'Tidak diketahui')}<br/>Terakhir: ${escapeHtml(new Date(p.recorded_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }))} WIB<br/>IMEI: ${escapeHtml(p.imei)}`);
        bounds.push([p.lat, p.lng]);
      });
      if (bounds.length > 1) map.fitBounds(bounds, { padding: [30, 30] });
    })();
  }, [positions, route, pit, jetty, demoCorridor, segments, speedLimits]);

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center' }}>
        <span className="muted" style={{ fontSize: 13 }}>Basemap:</span>
        <button type="button" className="btn secondary small" aria-pressed={basemap === 'osm'} disabled={basemap === 'osm'} onClick={() => setBasemap('osm')}>Peta</button>
        <button type="button" className="btn secondary small" aria-pressed={basemap === 'sat'} disabled={basemap === 'sat'} onClick={() => setBasemap('sat')}>Satelit</button>
        <span className="muted" style={{ fontSize: 13 }}>
          Segmen jalan (skor ROADIQ 0–{ROADIQ_PRIORITY_MAX}): <span style={{ color: '#15803d' }}>■</span> baik (&lt;{formatID(ROADIQ_PRIORITY_WATCH, 1)}) &nbsp;
          <span style={{ color: '#ca8a04' }}>■</span> pantau ({formatID(ROADIQ_PRIORITY_WATCH, 1)}–&lt;{formatID(ROADIQ_PRIORITY_ALERT, 1)}) &nbsp;
          <span style={{ color: '#b91c1c' }}>■</span> perbaiki dulu (≥{formatID(ROADIQ_PRIORITY_ALERT, 1)}) &nbsp;
          <span style={{ color: '#0e7490' }}>■</span> skor belum ada
        </span>
      </div>
      <div ref={divRef} style={{ height: 420, width: '100%', borderRadius: 12, overflow: 'hidden', border: '1px solid #e2e8f0' }} />
    </div>
  );
}
