import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Branch, DeliveryZonePolygon } from '../../types/domain';
import { apiRequest } from '../../api/client';
import {
  MapPointIcon,
  MagnifierIcon,
  RestartIcon,
  TrashBinTrashIcon,
  CheckCircleIcon,
} from '../icons/SolarIcons';

type TileStyleId = 'osm_light' | 'osm_dark' | 'satellite';

const TILE_LAYERS: Record<TileStyleId, { label: string; url: string; attribution: string; darkFilter?: boolean }> = {
  osm_light: {
    label: 'Светлая',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  osm_dark: {
    label: 'Тёмная',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    darkFilter: true,
  },
  satellite: {
    label: 'Спутник',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri World Imagery',
  },
};

interface DeliveryZoneMapEditorProps {
  branch: Branch;
  allBranches: Branch[];
  activeZoneId: string | null;
  onSelectZone: (zoneId: string) => void;
  onChangeZoneGeoPoints: (zoneId: string, nextPoints: [number, number][]) => void;
  onChangeBranchCoords?: (lat: number, lon: number, resolvedAddress?: string) => void;
}

const DEFAULT_SPB_CENTER: [number, number] = [59.9386, 30.3141];

function makeVertexDivIcon(color: string, index: number) {
  return L.divIcon({
    className: 'restavo-zone-vertex-icon',
    html: `<div style="width:16px;height:16px;border-radius:9999px;background:${color};border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:9px;font-weight:700;cursor:grab;">${index + 1}</div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
}

function makeBranchPinIcon(label: string, isCurrent: boolean) {
  const bg = isCurrent ? '#4F46E5' : '#64748B';
  return L.divIcon({
    className: 'restavo-branch-pin-icon',
    html: `<div style="display:flex;align-items:center;gap:4px;white-space:nowrap;transform:translate(-50%,-100%);">
      <div style="width:12px;height:12px;border-radius:9999px;background:${bg};border:2.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.4);"></div>
      <span style="background:${bg};color:#fff;padding:2px 7px;border-radius:8px;font-size:10px;font-weight:700;box-shadow:0 2px 6px rgba(0,0,0,0.28);">${label}</span>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function DeliveryZoneMapEditor({
  branch,
  allBranches,
  activeZoneId,
  onSelectZone,
  onChangeZoneGeoPoints,
  onChangeBranchCoords,
}: DeliveryZoneMapEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);
  const [drawMode, setDrawMode] = useState<'polygon' | 'branch_pin'>('polygon');
  const [showOtherBranches, setShowOtherBranches] = useState(true);
  const [tileStyle, setTileStyle] = useState<TileStyleId>('osm_light');
  const [searchText, setSearchText] = useState('');
  const [searchingAddr, setSearchingAddr] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [foundPoint, setFoundPoint] = useState<{ lat: number; lon: number; label: string } | null>(null);

  const activeZone: DeliveryZonePolygon | undefined =
    branch.zones.find((z) => z.id === activeZoneId) ?? branch.zones[0];

  // Keep latest callbacks in refs so Leaflet click listeners stay fresh
  const stateRef = useRef({
    drawMode,
    activeZone,
    onChangeZoneGeoPoints,
    onChangeBranchCoords,
    onSelectZone,
  });
  stateRef.current = {
    drawMode,
    activeZone,
    onChangeZoneGeoPoints,
    onChangeBranchCoords,
    onSelectZone,
  };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] =
      branch.lat != null && branch.lon != null
        ? [branch.lat, branch.lon]
        : DEFAULT_SPB_CENTER;

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: 12,
      zoomControl: true,
    });

    const initialTile = TILE_LAYERS.osm_light;
    tileLayerRef.current = L.tileLayer(initialTile.url, {
      maxZoom: 19,
      attribution: initialTile.attribution,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layersRef.current = group;

    // Fix grey map tiles inside animated drawers / modals
    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(containerRef.current);

    map.on('click', (ev: L.LeafletMouseEvent) => {
      const { lat, lng } = ev.latlng;
      const latR = Number(lat.toFixed(5));
      const lonR = Number(lng.toFixed(5));
      const cur = stateRef.current;

      if (cur.drawMode === 'branch_pin' && cur.onChangeBranchCoords) {
        cur.onChangeBranchCoords(latR, lonR);
        return;
      }

      if (cur.activeZone) {
        const existing = cur.activeZone.geoPoints ? [...cur.activeZone.geoPoints] : [];
        existing.push([latR, lonR]);
        cur.onChangeZoneGeoPoints(cur.activeZone.id, existing);
      }
    });

    // Ensure Leaflet measures container accurately inside Mantine Drawer animation
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 260);

    return () => {
      window.clearTimeout(resizeTimer);
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      layersRef.current = null;
    };
  }, []);

  // Switch tile provider cleanly without recreating map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const spec = TILE_LAYERS[tileStyle];
    tileLayerRef.current = L.tileLayer(spec.url, {
      maxZoom: 19,
      attribution: spec.attribution,
    }).addTo(map);
    const tilePane = map.getPane('tilePane');
    if (tilePane) {
      tilePane.style.filter = spec.darkFilter
        ? 'invert(100%) hue-rotate(180deg) brightness(92%) contrast(90%)'
        : '';
    }
  }, [tileStyle]);

  const handleSearchLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchText.trim();
    if (q.length < 2) return;
    setSearchingAddr(true);
    setSearchError(null);
    setFoundPoint(null);
    try {
      // 1. Try server DaData suggestions if configured
      try {
        const dd = await apiRequest<{
          suggestions?: { value: string; lat?: number | null; lon?: number | null }[];
        }>('/api/public/address/suggest', {
          method: 'POST',
          body: JSON.stringify({ query: q }),
        });
        const withCoords = dd.suggestions?.find((s) => typeof s.lat === 'number' && typeof s.lon === 'number');
        if (withCoords && typeof withCoords.lat === 'number' && typeof withCoords.lon === 'number') {
          mapRef.current?.flyTo([withCoords.lat, withCoords.lon], 15, { duration: 0.7 });
          setFoundPoint({ lat: withCoords.lat, lon: withCoords.lon, label: withCoords.value });
          return;
        }
      } catch {
        // Fallback to free OpenStreetMap Nominatim
      }

      // 2. Free OpenStreetMap Nominatim geocoder (no API key needed)
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=ru&q=${encodeURIComponent(q)}`,
      );
      if (res.ok) {
        const list = (await res.json()) as { lat?: string; lon?: string; display_name?: string }[];
        const first = list[0];
        if (first?.lat && first?.lon) {
          const lat = Number(Number(first.lat).toFixed(5));
          const lon = Number(Number(first.lon).toFixed(5));
          mapRef.current?.flyTo([lat, lon], 14, { duration: 0.7 });
          setFoundPoint({ lat, lon, label: first.display_name || q });
          return;
        }
      }
      setSearchError('Адрес не найден. Уточните город и улицу.');
    } catch {
      setSearchError('Не удалось выполнить поиск адреса.');
    } finally {
      setSearchingAddr(false);
    }
  };

  // Re-center gently when switching branch ID
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (branch.lat != null && branch.lon != null) {
      map.setView([branch.lat, branch.lon], 12, { animate: true });
    }
    const t = window.setTimeout(() => map.invalidateSize(), 180);
    return () => window.clearTimeout(t);
  }, [branch.id]);

  // Render polygons & draggable vertices whenever zones/other branches change
  useEffect(() => {
    const group = layersRef.current;
    if (!group) return;
    group.clearLayers();

    // 1. Other branches' polygons (translucent dashed overlay so admin spots overlaps/gaps)
    if (showOtherBranches) {
      for (const other of allBranches) {
        if (other.id === branch.id) continue;
        for (const z of other.zones) {
          if (z.geoPoints && z.geoPoints.length >= 3) {
            const otherRings =
              z.geoHoles && z.geoHoles.length > 0 ? [z.geoPoints, ...z.geoHoles] : z.geoPoints;
            const poly = L.polygon(otherRings, {
              color: '#64748B',
              weight: 1.5,
              dashArray: '5, 5',
              fillColor: z.color || '#64748B',
              fillOpacity: 0.08,
              interactive: true,
            });
            poly.bindTooltip(`${other.name} · ${z.name} (${z.deliveryFee === 0 ? '0 ₽' : `${z.deliveryFee} ₽`})`, {
              sticky: true,
            });
            poly.addTo(group);
          }
        }
        if (other.lat != null && other.lon != null) {
          L.marker([other.lat, other.lon], {
            icon: makeBranchPinIcon(other.name, false),
            interactive: false,
          }).addTo(group);
        }
      }
    }

    // 2. Current branch's polygons (drawn outside-in so inner zones remain clickable)
    [...branch.zones].reverse().forEach((zone) => {
      const isActive = activeZone?.id === zone.id;
      const pts = zone.geoPoints ?? [];

      if (pts.length >= 3) {
        const rings = zone.geoHoles && zone.geoHoles.length > 0 ? [pts, ...zone.geoHoles] : pts;
        const poly = L.polygon(rings, {
          color: zone.color,
          weight: isActive ? 2.6 : 1.5,
          fillColor: zone.color,
          fillOpacity: isActive ? 0.24 : 0.1,
        });
        poly.bindTooltip(`${zone.name} · ${zone.deliveryFee === 0 ? 'Бесплатно' : `${zone.deliveryFee} ₽`}`, {
          sticky: true,
        });
        // Render additional MultiPolygon rings if defined (ARC-101)
        if (zone.extraGeoPolygons && zone.extraGeoPolygons.length > 0) {
          for (const extraPoly of zone.extraGeoPolygons) {
            if (extraPoly.length >= 3) {
              L.polygon(extraPoly, {
                color: zone.color,
                weight: isActive ? 2.2 : 1.3,
                fillColor: zone.color,
                fillOpacity: isActive ? 0.2 : 0.08,
              }).addTo(group);
            }
          }
        }
        poly.on('click', (ev) => {
          if (!isActive) {
            L.DomEvent.stopPropagation(ev);
            stateRef.current.onSelectZone(zone.id);
          }
        });
        poly.addTo(group);
      } else if (pts.length === 2) {
        L.polyline(pts, {
          color: zone.color,
          weight: 2,
          dashArray: '4, 4',
        }).addTo(group);
      }

      // 3. Draggable vertex handles for the active zone
      if (isActive && pts.length > 0) {
        pts.forEach((pt, idx) => {
          const marker = L.marker(pt, {
            draggable: true,
            icon: makeVertexDivIcon(zone.color, idx),
          });
          marker.bindTooltip(`Вершина #${idx + 1} (перетащите или кликните ПКМ для удаления)`);
          marker.on('dragend', () => {
            const pos = marker.getLatLng();
            const updated = [...pts];
            updated[idx] = [Number(pos.lat.toFixed(5)), Number(pos.lng.toFixed(5))];
            stateRef.current.onChangeZoneGeoPoints(zone.id, updated);
          });
          marker.on('contextmenu', (ev) => {
            L.DomEvent.stopPropagation(ev);
            const updated = pts.filter((_, i) => i !== idx);
            stateRef.current.onChangeZoneGeoPoints(zone.id, updated);
          });
          marker.addTo(group);
        });
      }
    });

    // 4. Current branch pin
    if (branch.lat != null && branch.lon != null) {
      L.marker([branch.lat, branch.lon], {
        icon: makeBranchPinIcon(branch.name, true),
        interactive: false,
      }).addTo(group);
    }
  }, [branch, allBranches, activeZone?.id, showOtherBranches]);

  const activeGeoCount = activeZone?.geoPoints?.length ?? 0;

  const undoLastPoint = () => {
    if (!activeZone || !activeZone.geoPoints || activeZone.geoPoints.length === 0) return;
    onChangeZoneGeoPoints(activeZone.id, activeZone.geoPoints.slice(0, -1));
  };

  const clearPolygon = () => {
    if (!activeZone) return;
    onChangeZoneGeoPoints(activeZone.id, []);
  };

  const createDefaultSquareAroundBranch = () => {
    if (!activeZone) return;
    const cLat = branch.lat ?? DEFAULT_SPB_CENTER[0];
    const cLon = branch.lon ?? DEFAULT_SPB_CENTER[1];
    const dLat = 0.014;
    const dLon = 0.026;
    onChangeZoneGeoPoints(activeZone.id, [
      [Number((cLat + dLat).toFixed(5)), Number((cLon - dLon).toFixed(5))],
      [Number((cLat + dLat).toFixed(5)), Number((cLon + dLon).toFixed(5))],
      [Number((cLat - dLat).toFixed(5)), Number((cLon + dLon).toFixed(5))],
      [Number((cLat - dLat).toFixed(5)), Number((cLon - dLon).toFixed(5))],
    ]);
  };

  return (
    <div className="space-y-2.5">
      {/* Free Address / City Search Bar + Tile Layer Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <form onSubmit={(e) => void handleSearchLocation(e)} className="flex min-w-[220px] flex-1 items-center gap-1.5">
          <div className="relative flex-1">
            <MagnifierIcon
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--restavo-muted)' }}
            />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Найти город или адрес (например: Новосибирск, Ольги Жилиной 92Б)…"
              className="h-8 w-full rounded-lg pl-8 pr-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--restavo-section)',
                border: '1px solid var(--restavo-border)',
                color: 'var(--restavo-heading)',
              }}
            />
          </div>
          <button
            type="submit"
            disabled={searchingAddr || searchText.trim().length < 2}
            className="h-8 shrink-0 rounded-lg px-3 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-45"
            style={{
              backgroundColor: 'var(--restavo-accent)',
              color: 'var(--restavo-accent-contrast)',
            }}
          >
            {searchingAddr ? 'Поиск…' : 'Найти'}
          </button>
        </form>

        <div
          className="inline-flex rounded-lg p-0.5 text-[11px]"
          style={{ backgroundColor: 'var(--restavo-section)', border: '1px solid var(--restavo-border)' }}
        >
          {(['osm_light', 'osm_dark', 'satellite'] as TileStyleId[]).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setTileStyle(id)}
              className="rounded-md px-2 py-1 font-semibold transition-colors"
              style={{
                backgroundColor: tileStyle === id ? 'var(--restavo-surface)' : 'transparent',
                color: tileStyle === id ? 'var(--restavo-heading)' : 'var(--restavo-muted)',
              }}
            >
              {TILE_LAYERS[id].label}
            </button>
          ))}
        </div>
      </div>

      {foundPoint && onChangeBranchCoords && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
          style={{ backgroundColor: 'var(--restavo-accent-soft)', color: 'var(--restavo-heading)' }}
        >
          <span className="truncate">Найдено: {foundPoint.label}</span>
          <button
            type="button"
            onClick={() => {
              onChangeBranchCoords(foundPoint.lat, foundPoint.lon, foundPoint.label);
              setFoundPoint(null);
            }}
            className="shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
            style={{ backgroundColor: 'var(--restavo-accent)', color: 'var(--restavo-accent-contrast)' }}
          >
            Поставить точку филиала здесь
          </button>
        </div>
      )}

      {searchError && (
        <div className="text-[11px] font-medium" style={{ color: '#DC2626' }}>
          {searchError}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDrawMode('polygon')}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 font-semibold transition-colors"
            style={{
              backgroundColor: drawMode === 'polygon' ? 'var(--restavo-accent)' : 'var(--restavo-section)',
              color: drawMode === 'polygon' ? 'var(--restavo-accent-contrast)' : 'var(--restavo-heading)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <CheckCircleIcon size={14} />
            <span>Рисовать зону</span>
          </button>

          {onChangeBranchCoords && (
            <button
              type="button"
              onClick={() => setDrawMode('branch_pin')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 font-semibold transition-colors"
              style={{
                backgroundColor: drawMode === 'branch_pin' ? 'var(--restavo-accent)' : 'var(--restavo-section)',
                color: drawMode === 'branch_pin' ? 'var(--restavo-accent-contrast)' : 'var(--restavo-heading)',
                border: '1px solid var(--restavo-border)',
              }}
            >
              <MapPointIcon size={14} />
              <span>Точка филиала</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowOtherBranches((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 font-medium"
            style={{
              backgroundColor: showOtherBranches ? 'var(--restavo-accent-soft)' : 'var(--restavo-section)',
              color: showOtherBranches ? 'var(--restavo-accent)' : 'var(--restavo-muted)',
              border: '1px solid var(--restavo-border)',
            }}
          >
            <span>Соседние филиалы</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {activeGeoCount === 0 && activeZone && (
            <button
              type="button"
              onClick={createDefaultSquareAroundBranch}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 font-semibold"
              style={{
                backgroundColor: 'var(--restavo-accent-soft)',
                color: 'var(--restavo-accent)',
              }}
            >
              <span>Базовый контур</span>
            </button>
          )}
          <button
            type="button"
            onClick={undoLastPoint}
            disabled={activeGeoCount === 0}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 font-medium disabled:opacity-40"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: 'var(--restavo-heading)',
            }}
            title="Удалить последнюю вершину"
          >
            <RestartIcon size={13} />
            <span>Шаг назад</span>
          </button>
          <button
            type="button"
            onClick={clearPolygon}
            disabled={activeGeoCount === 0}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 font-medium disabled:opacity-40"
            style={{
              backgroundColor: 'var(--restavo-section)',
              border: '1px solid var(--restavo-border)',
              color: '#DC2626',
            }}
            title="Очистить контур выбранной зоны"
          >
            <TrashBinTrashIcon size={13} />
            <span>Сброс</span>
          </button>
        </div>
      </div>

      {/* Interactive Leaflet Map Container */}
      <div
        className="relative overflow-hidden rounded-2xl"
        style={{
          border: '1px solid var(--restavo-border)',
          height: 330,
        }}
      >
        <div ref={containerRef} className="h-full w-full z-0" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--restavo-muted)' }}>
        <span>
          {drawMode === 'branch_pin'
            ? 'Кликните на карту, чтобы переместить метку кухни филиала.'
            : `Клик по карте добавляет вершину для зоны «${activeZone?.name ?? '—'}». Перетаскивайте маркеры для коррекции, ПКМ — удалить вершину.`}
        </span>
        <span className="font-mono-tabular font-semibold" style={{ color: activeGeoCount >= 3 ? '#059669' : '#D97706' }}>
          Точек: {activeGeoCount} {activeGeoCount >= 3 ? '· полигон активен' : '· нужно ≥ 3'}
        </span>
      </div>
    </div>
  );
}
