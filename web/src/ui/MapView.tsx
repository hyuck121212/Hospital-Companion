import L from 'leaflet';
import { useEffect, useRef } from 'react';
import type { Leg, Place } from '../engine/types';
import type { Fix } from '../lib/track';

export default function MapView({ leg, fix, dest }: { leg: Leg; fix: Fix | null; dest: Place }) {
  const box = useRef<HTMLDivElement>(null), map = useRef<L.Map | null>(null), me = useRef<L.CircleMarker | null>(null);
  useEffect(() => {
    const m = map.current = L.map(box.current!, { zoomAnimation: false, fadeAnimation: false, scrollWheelZoom: false, dragging: !L.Browser.mobile });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(m);
    const path: [number, number][] = 'walk' in leg ? leg.walk.path : [[leg.from.lat, leg.from.lon]];
    const dot = (p: [number, number], fill: string, t: string) => L.circleMarker(p, { radius: 11, color: '#fff', weight: 3, fillColor: fill, fillOpacity: 1 }).bindTooltip(t, { permanent: true, direction: 'top', offset: [0, -10] }).addTo(m);
    if (path.length > 1) { L.polyline(path, { color: '#fff', weight: 11 }).addTo(m); const line = L.polyline(path, { color: '#245E53', weight: 7 }).addTo(m); dot(path[0], '#3F5751', '출발'); dot(path[path.length - 1], '#8E1B1B', '도착'); m.fitBounds(line.getBounds(), { padding: [36, 36], maxZoom: 18 }); }
    else { const p = path[0] ?? [dest.lat, dest.lon]; dot(p, '#8E1B1B', '타는 곳'); m.setView(p, 18); }
    return () => { m.remove(); map.current = null; me.current = null; };
  }, [leg]);
  useEffect(() => {
    if (!map.current || !fix) return;
    if (!me.current) me.current = L.circleMarker([fix.lat, fix.lon], { radius: 10, color: '#fff', weight: 3, fillColor: '#0B4FB3', fillOpacity: 1 }).bindTooltip('나').addTo(map.current);
    me.current.setLatLng([fix.lat, fix.lon]);
  }, [fix]);
  return <div ref={box} className="map" role="img" aria-label="걸어갈 길을 그린 지도. 같은 내용이 위의 글로도 안내됩니다." />;
}
