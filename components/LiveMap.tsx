'use client';
import { useEffect, useRef } from 'react';

export interface MapPosition {
  imei: string;
  dt_code: string | null;
  lat: number;
  lng: number;
  speed_kmh: number;
  recorded_at: string;
  load_status?: string;
}

// Peta Leaflet + OpenStreetMap (gratis, tanpa API key).
// Leaflet dimuat dinamis di client saja supaya build Next.js (SSR) tidak gagal.
export default function LiveMap({ positions, route, pit, jetty, demoCorridor }: {
  positions: MapPosition[];
  route: { lat: number; lng: number }[];
  pit: { lat: number; lng: number; label: string } | null;
  jetty: { lat: number; lng: number; label: string } | null;
  demoCorridor: boolean;
}) {
  const divRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import('leaflet')).default;
      await import('leaflet/dist/leaflet.css');
      if (cancelled || !divRef.current || mapRef.current) return;
      const center: [number, number] = pit ? [pit.lat, pit.lng] : [-1.1378, 114.5815];
      const map = L.map(divRef.current).setView(center, 12);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(map);
      mapRef.current = map;
    })();
    return () => { cancelled = true; };
  }, [pit]);

  useEffect(() => {
    (async () => {
      const L = (await import('leaflet')).default;
      const map = mapRef.current;
      if (!map) return;
      // Bersihkan layer lama kecuali tile layer
      map.eachLayer((layer: any) => { if (layer.options && !layer.options.attribution) map.removeLayer(layer); });
      const bounds: [number, number][] = [];
      const dot = (color: string, label: string) => L.divIcon({
        className: '', html: `<div style="background:${color};color:#fff;font-weight:700;font-size:11px;padding:3px 7px;border-radius:999px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);white-space:nowrap;">${label}</div>`,
      });
      if (pit) {
        L.marker([pit.lat, pit.lng], { icon: dot('#0e7490', 'PIT' + (demoCorridor ? ' (contoh)' : '')) }).addTo(map)
          .bindPopup(`<b>${pit.label}</b><br/>Titik loading${demoCorridor ? ' — CONTOH, ganti dengan koordinat survei' : ''}`);
        bounds.push([pit.lat, pit.lng]);
      }
      if (jetty) {
        L.marker([jetty.lat, jetty.lng], { icon: dot('#b45309', 'JETTY' + (demoCorridor ? ' (contoh)' : '')) }).addTo(map)
          .bindPopup(`<b>${jetty.label}</b><br/>Titik bongkar${demoCorridor ? ' — CONTOH, ganti dengan koordinat survei' : ''}`);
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
      positions.forEach((p) => {
        const over = p.speed_kmh > 40;
        L.marker([p.lat, p.lng], { icon: dot(over ? '#b91c1c' : '#15803d', `${p.dt_code ?? p.imei} · ${p.speed_kmh} km/jam`) }).addTo(map)
          .bindPopup(`<b>${p.dt_code ?? p.imei}</b><br/>Kecepatan: ${p.speed_kmh} km/jam<br/>Status: ${p.load_status ?? 'Tidak diketahui'}<br/>Terakhir: ${new Date(p.recorded_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB<br/>IMEI: ${p.imei}`);
        bounds.push([p.lat, p.lng]);
      });
      if (bounds.length > 1) map.fitBounds(bounds, { padding: [30, 30] });
    })();
  }, [positions, route, pit, jetty, demoCorridor]);

  return <div ref={divRef} style={{ height: 420, width: '100%', borderRadius: 12, overflow: 'hidden', border: '1px solid #e2e8f0' }} />;
}
