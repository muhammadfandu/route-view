import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Box, Crosshair, Flag, Layers, Maximize2, Mountain, Navigation } from 'lucide-react';
import { formatDistance, formatElevation, getGradeColor } from '../lib/routeMath';
import { RouteMap3D } from './RouteMap3D';
import type {
  MapLayerType,
  ParsedRoute,
  RouteSegment,
  RouteWaypoint,
  UnitSystem,
} from '../types/route';

type MapLayer2DType = Exclude<MapLayerType, '3d'>;

interface RouteMapProps {
  route: ParsedRoute;
  unitSystem: UnitSystem;
  mapLayer: MapLayerType;
  onChangeMapLayer: (layer: MapLayerType) => void;
  hoveredPointIndex: number | null;
  selectedSegment: RouteSegment | null;
  hoveredSegment: RouteSegment | null;
  onClearSelectedSegment: () => void;
}

interface MarkerPopupState {
  id: string;
  title: string;
  subtitle: string;
  position: { lat: number; lng: number };
}

function haversineApproxMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const dLat = (b.lat - a.lat) * 111320;
  const dLng = (b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

interface PolylineHandle {
  setMap: (map: unknown) => void;
}

const PolylineLayer: React.FC<{
  route: ParsedRoute;
  colorByGrade: boolean;
  selectedSegment: RouteSegment | null;
  hoveredSegment: RouteSegment | null;
  hoveredPointIndex: number | null;
  followPointer: boolean;
  fitTrigger: number;
  mapLayer: MapLayer2DType;
}> = ({
  route,
  colorByGrade,
  selectedSegment,
  hoveredSegment,
  hoveredPointIndex,
  followPointer,
  fitTrigger,
  mapLayer,
}) => {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const coreLib = useMapsLibrary('core');
  const polylinesRef = useRef<PolylineHandle[]>([]);
  const lastPanTimeRef = useRef(0);

  const routeSpan = useMemo(() => {
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of route.points) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    return {
      latSpan: Math.max(0.0001, maxLat - minLat),
      lngSpan: Math.max(0.0001, maxLng - minLng),
    };
  }, [route.points]);

  useEffect(() => {
    if (map) {
      map.setMapTypeId(mapLayer);
    }
  }, [map, mapLayer]);

  // Fit bounds on route load or Fit Route button click
  useEffect(() => {
    if (!map || !coreLib || route.points.length < 2) return;
    const bounds = new coreLib.LatLngBounds();
    const step = Math.max(1, Math.floor(route.points.length / 250));
    for (let i = 0; i < route.points.length; i += step) {
      bounds.extend({ lat: route.points[i].lat, lng: route.points[i].lng });
    }
    const last = route.points[route.points.length - 1];
    bounds.extend({ lat: last.lat, lng: last.lng });
    map.fitBounds(bounds, { top: 56, right: 44, bottom: 48, left: 44 });
  }, [map, coreLib, route.id, fitTrigger]);

  // Zoom smoothly to selected segment when clicked in breakdown table
  useEffect(() => {
    if (!map || !coreLib || !selectedSegment) return;
    const bounds = new coreLib.LatLngBounds();
    for (let i = selectedSegment.startIndex; i <= selectedSegment.endIndex; i++) {
      const p = route.points[i];
      if (p) bounds.extend({ lat: p.lat, lng: p.lng });
    }
    map.fitBounds(bounds, { top: 80, right: 80, bottom: 80, left: 80 });
  }, [map, coreLib, route.points, selectedSegment]);

  // Follow hovered elevation pointer when zoomed in or when pointer approaches viewport edge
  useEffect(() => {
    if (!map || !followPointer || hoveredPointIndex === null) return;
    const pt = route.points[hoveredPointIndex];
    if (!pt) return;

    const now = performance.now();
    if (now - lastPanTimeRef.current < 75) return;

    const bounds = map.getBounds();
    if (!bounds) {
      lastPanTimeRef.current = now;
      map.panTo({ lat: pt.lat, lng: pt.lng });
      return;
    }

    const ne = bounds.getNorthEast();
    const sw = bounds.getSouthWest();
    const viewLatSpan = Math.abs(ne.lat() - sw.lat());
    const viewLngSpan = Math.abs(ne.lng() - sw.lng());

    const isZoomedIn =
      viewLatSpan < routeSpan.latSpan * 0.85 ||
      viewLngSpan < routeSpan.lngSpan * 0.85;

    // Inner safe box (28% inset from edges -> central 44% area)
    const insetLat = viewLatSpan * 0.28;
    const insetLng = viewLngSpan * 0.28;
    const insideCentralBox =
      pt.lat >= sw.lat() + insetLat &&
      pt.lat <= ne.lat() - insetLat &&
      pt.lng >= sw.lng() + insetLng &&
      pt.lng <= ne.lng() - insetLng;

    if (isZoomedIn && !insideCentralBox) {
      lastPanTimeRef.current = now;
      map.panTo({ lat: pt.lat, lng: pt.lng });
    } else if (!bounds.contains({ lat: pt.lat, lng: pt.lng })) {
      lastPanTimeRef.current = now;
      map.panTo({ lat: pt.lat, lng: pt.lng });
    }
  }, [map, followPointer, hoveredPointIndex, route.points, routeSpan]);

  // Draw route casing, grade-colored segments, and active segment highlight
  useEffect(() => {
    if (!map || !mapsLib) return;

    // Clear previous polylines
    for (const line of polylinesRef.current) {
      line.setMap(null);
    }
    polylinesRef.current = [];

    const pts = route.points;
    if (pts.length < 2) return;

    // Decimate slightly if track is huge (>2500 pts) to keep rendering snappy
    const stride = pts.length > 2500 ? Math.ceil(pts.length / 2000) : 1;
    const displayPts: typeof pts = [];
    for (let i = 0; i < pts.length; i += stride) {
      displayPts.push(pts[i]);
    }
    if (displayPts[displayPts.length - 1] !== pts[pts.length - 1]) {
      displayPts.push(pts[pts.length - 1]);
    }

    const hasSegmentFocus = Boolean(selectedSegment || hoveredSegment);

    // 1. Crisp outer casing polyline for legibility over satellite imagery
    const casing = new mapsLib.Polyline({
      path: displayPts.map((p) => ({ lat: p.lat, lng: p.lng })),
      strokeColor: '#0F172A',
      strokeOpacity: hasSegmentFocus ? 0.42 : 0.72,
      strokeWeight: 7,
      zIndex: 5,
      map,
    });
    polylinesRef.current.push(casing);

    if (!colorByGrade) {
      const mainLine = new mapsLib.Polyline({
        path: displayPts.map((p) => ({ lat: p.lat, lng: p.lng })),
        strokeColor: '#EA580C',
        strokeOpacity: hasSegmentFocus ? 0.48 : 0.96,
        strokeWeight: 4,
        zIndex: 8,
        map,
      });
      polylinesRef.current.push(mainLine);
    } else {
      // Group consecutive points with the same grade color band to minimize Polyline count
      let runStart = 0;
      let currentColor = getGradeColor(displayPts[0].gradePct);

      for (let i = 1; i < displayPts.length; i++) {
        const ptColor = getGradeColor(displayPts[i].gradePct);
        const isLast = i === displayPts.length - 1;
        if (ptColor !== currentColor || isLast) {
          const sliceEnd = isLast && ptColor === currentColor ? i : i;
          const segPath = displayPts
            .slice(runStart, sliceEnd + 1)
            .map((p) => ({ lat: p.lat, lng: p.lng }));

          if (segPath.length >= 2) {
            const segLine = new mapsLib.Polyline({
              path: segPath,
              strokeColor: currentColor,
              strokeOpacity: hasSegmentFocus ? 0.42 : 0.96,
              strokeWeight: 4.5,
              zIndex: 8,
              map,
            });
            polylinesRef.current.push(segLine);
          }
          runStart = i;
          currentColor = ptColor;
        }
      }
    }

    // 2. Highlighted selected (clicked) segment overlay
    if (selectedSegment) {
      const highlightPath = pts
        .slice(selectedSegment.startIndex, selectedSegment.endIndex + 1)
        .map((p) => ({ lat: p.lat, lng: p.lng }));

      if (highlightPath.length >= 2) {
        const highlightCasing = new mapsLib.Polyline({
          path: highlightPath,
          strokeColor: '#FFFFFF',
          strokeOpacity: 0.95,
          strokeWeight: 9,
          zIndex: 18,
          map,
        });
        const highlightLine = new mapsLib.Polyline({
          path: highlightPath,
          strokeColor: '#F97316',
          strokeOpacity: 1,
          strokeWeight: 5.5,
          zIndex: 20,
          map,
        });
        polylinesRef.current.push(highlightCasing, highlightLine);
      }
    }

    // 3. Highlighted hovered segment preview overlay
    if (hoveredSegment) {
      const hoverPath = pts
        .slice(hoveredSegment.startIndex, hoveredSegment.endIndex + 1)
        .map((p) => ({ lat: p.lat, lng: p.lng }));

      if (hoverPath.length >= 2) {
        const hoverCasing = new mapsLib.Polyline({
          path: hoverPath,
          strokeColor: '#FFFFFF',
          strokeOpacity: 0.98,
          strokeWeight: 9.5,
          zIndex: 21,
          map,
        });
        const hoverLine = new mapsLib.Polyline({
          path: hoverPath,
          strokeColor: '#0EA5E9',
          strokeOpacity: 1,
          strokeWeight: 6,
          zIndex: 22,
          map,
        });
        polylinesRef.current.push(hoverCasing, hoverLine);
      }
    }

    return () => {
      for (const line of polylinesRef.current) {
        line.setMap(null);
      }
      polylinesRef.current = [];
    };
  }, [map, mapsLib, route, colorByGrade, selectedSegment, hoveredSegment]);

  return null;
};

const InteractivePinMarker: React.FC<{
  position: { lat: number; lng: number };
  title: string;
  subtitle: string;
  zIndex?: number;
  activePopupId: string | null;
  popupId: string;
  onOpenPopup: (popup: MarkerPopupState) => void;
  onClosePopup: () => void;
  children: React.ReactNode;
}> = ({
  position,
  title,
  subtitle,
  zIndex = 30,
  activePopupId,
  popupId,
  onOpenPopup,
  onClosePopup,
  children,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const isOpen = activePopupId === popupId;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        zIndex={zIndex}
        title={title}
        onClick={() => onOpenPopup({ id: popupId, title, subtitle, position })}
      >
        {children}
      </AdvancedMarker>
      {isOpen && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClosePopup} maxWidth={240}>
          <div className="p-0.5 text-slate-900">
            <p className="text-xs font-semibold leading-snug">{title}</p>
            <p className="text-[11px] text-slate-600 mt-0.5 font-mono tabular-nums">{subtitle}</p>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const RouteMap: React.FC<RouteMapProps> = ({
  route,
  unitSystem,
  mapLayer,
  onChangeMapLayer,
  hoveredPointIndex,
  selectedSegment,
  hoveredSegment,
  onClearSelectedSegment,
}) => {
  const [colorByGrade, setColorByGrade] = useState(true);
  const [followPointer, setFollowPointer] = useState(false);
  const [fitTrigger, setFitTrigger] = useState(0);
  const [activePopup, setActivePopup] = useState<MarkerPopupState | null>(null);

  const startPt = route.points[0];
  const endPt = route.points[route.points.length - 1];
  const summitPt = route.points[route.summary.maxPointIndex];
  const lowPt = route.points[route.summary.minPointIndex];

  const isLoop = useMemo(() => {
    if (!startPt || !endPt) return false;
    return haversineApproxMeters(startPt, endPt) < 85;
  }, [startPt, endPt]);

  const hoveredPt =
    hoveredPointIndex !== null && route.points[hoveredPointIndex]
      ? route.points[hoveredPointIndex]
      : null;

  const handleClosePopup = useCallback(() => setActivePopup(null), []);

  const initialCenter = useMemo(
    () => ({ lat: startPt.lat, lng: startPt.lng }),
    [startPt.lat, startPt.lng]
  );

  const is3D = mapLayer === '3d';
  const map2DLayer: MapLayer2DType = is3D ? 'hybrid' : mapLayer;

  return (
    <div className="relative w-full h-full bg-slate-200 dark:bg-slate-900">
      {is3D ? (
        <RouteMap3D
          route={route}
          unitSystem={unitSystem}
          colorByGrade={colorByGrade}
          followPointer={followPointer}
          fitTrigger={fitTrigger}
          hoveredPointIndex={hoveredPointIndex}
          selectedSegment={selectedSegment}
          hoveredSegment={hoveredSegment}
          onFallbackTo2D={() => onChangeMapLayer('hybrid')}
        />
      ) : (
        <GoogleMap
          mapId="DEMO_MAP_ID"
          defaultCenter={initialCenter}
          defaultZoom={13}
          mapTypeId={map2DLayer}
          gestureHandling="greedy"
          disableDefaultUI={true}
          zoomControl={true}
          scaleControl={true}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          style={{ width: '100%', height: '100%' }}
        >
          <PolylineLayer
            route={route}
            colorByGrade={colorByGrade}
            selectedSegment={selectedSegment}
            hoveredSegment={hoveredSegment}
            hoveredPointIndex={hoveredPointIndex}
            followPointer={followPointer}
            fitTrigger={fitTrigger}
            mapLayer={map2DLayer}
          />

        {/* Start (or Start/Finish Loop) Marker */}
        <InteractivePinMarker
          popupId="start"
          position={{ lat: startPt.lat, lng: startPt.lng }}
          title={isLoop ? 'Start & Finish (Loop)' : 'Route Start'}
          subtitle={`Elevation ${formatElevation(startPt.ele, unitSystem)}`}
          zIndex={45}
          activePopupId={activePopup?.id ?? null}
          onOpenPopup={setActivePopup}
          onClosePopup={handleClosePopup}
        >
          <div className="flex items-center justify-center px-2 h-7 rounded-full bg-emerald-600 text-white border-2 border-white shadow-md text-[11px] font-bold tracking-tight cursor-pointer">
            {isLoop ? 'S / F' : 'START'}
          </div>
        </InteractivePinMarker>

        {/* Finish Marker when point-to-point */}
        {!isLoop && (
          <InteractivePinMarker
            popupId="finish"
            position={{ lat: endPt.lat, lng: endPt.lng }}
            title="Route Finish"
            subtitle={`${formatDistance(route.summary.totalDistanceMeters, unitSystem)} · ${formatElevation(endPt.ele, unitSystem)}`}
            zIndex={44}
            activePopupId={activePopup?.id ?? null}
            onOpenPopup={setActivePopup}
            onClosePopup={handleClosePopup}
          >
            <div className="flex items-center gap-1 px-2 h-7 rounded-full bg-rose-600 text-white border-2 border-white shadow-md text-[11px] font-bold tracking-tight cursor-pointer">
              <Flag className="w-3 h-3" />
              FINISH
            </div>
          </InteractivePinMarker>
        )}

        {/* Summit / Highest Point Marker */}
        {summitPt && route.hasElevation && (
          <InteractivePinMarker
            popupId="summit"
            position={{ lat: summitPt.lat, lng: summitPt.lng }}
            title="Highest Point"
            subtitle={`${formatElevation(summitPt.ele, unitSystem)} at ${formatDistance(summitPt.distFromStartMeters, unitSystem)}`}
            zIndex={40}
            activePopupId={activePopup?.id ?? null}
            onOpenPopup={setActivePopup}
            onClosePopup={handleClosePopup}
          >
            <div className="flex items-center gap-1 px-2 h-6 rounded-full bg-amber-500 text-slate-950 border-2 border-white shadow-md text-[11px] font-bold cursor-pointer">
              <Mountain className="w-3 h-3" />
              {formatElevation(summitPt.ele, unitSystem)}
            </div>
          </InteractivePinMarker>
        )}

        {/* Lowest Point Marker (only if distinct from start/finish) */}
        {lowPt &&
          route.hasElevation &&
          route.summary.minPointIndex !== 0 &&
          route.summary.minPointIndex !== route.points.length - 1 && (
            <InteractivePinMarker
              popupId="low"
              position={{ lat: lowPt.lat, lng: lowPt.lng }}
              title="Lowest Point"
              subtitle={`${formatElevation(lowPt.ele, unitSystem)} at ${formatDistance(lowPt.distFromStartMeters, unitSystem)}`}
              zIndex={38}
              activePopupId={activePopup?.id ?? null}
              onOpenPopup={setActivePopup}
              onClosePopup={handleClosePopup}
            >
              <div className="flex items-center gap-1 px-2 h-6 rounded-full bg-sky-600 text-white border-2 border-white shadow-md text-[11px] font-semibold cursor-pointer">
                {formatElevation(lowPt.ele, unitSystem)}
              </div>
            </InteractivePinMarker>
          )}

        {/* GPX Waypoints (<wpt>) */}
        {route.waypoints.map((wp: RouteWaypoint, idx: number) => (
          <InteractivePinMarker
            key={`wp-${idx}-${wp.lat}-${wp.lng}`}
            popupId={`wp-${idx}`}
            position={{ lat: wp.lat, lng: wp.lng }}
            title={wp.name}
            subtitle={wp.ele ? `Elevation ${formatElevation(wp.ele, unitSystem)}` : `${wp.lat.toFixed(4)}, ${wp.lng.toFixed(4)}`}
            zIndex={35}
            activePopupId={activePopup?.id ?? null}
            onOpenPopup={setActivePopup}
            onClosePopup={handleClosePopup}
          >
            <div className="w-6 h-6 rounded-full bg-indigo-600 text-white border-2 border-white shadow-md flex items-center justify-center cursor-pointer">
              <Navigation className="w-3 h-3" />
            </div>
          </InteractivePinMarker>
        ))}

        {/* Live Synchronized Scrubbing Marker */}
        {hoveredPt && (
          <AdvancedMarker
            position={{ lat: hoveredPt.lat, lng: hoveredPt.lng }}
            zIndex={60}
          >
            <div className="relative flex items-center justify-center">
              <div className="w-5 h-5 rounded-full bg-orange-500/30 flex items-center justify-center">
                <div className="w-3 h-3 rounded-full bg-orange-500 border-2 border-white shadow" />
              </div>
            </div>
          </AdvancedMarker>
        )}
        </GoogleMap>
      )}

      {/* Top-Left Map Layer Switcher */}
      <div className="absolute top-3 left-3 z-10 flex items-center gap-1 p-1 rounded-lg bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border border-slate-200 dark:border-slate-700 shadow-sm">
        {(
          [
            { id: 'hybrid', label: 'Satellite' },
            { id: 'terrain', label: 'Terrain' },
            { id: 'roadmap', label: 'Map' },
            { id: '3d', label: '3D' },
          ] as Array<{ id: MapLayerType; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onChangeMapLayer(item.id)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mapLayer === item.id
                ? 'bg-slate-900 text-white dark:bg-orange-500 dark:text-slate-950'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {item.id === '3d' && <Box className="w-3.5 h-3.5" />}
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {/* Top-Right Route Map Controls */}
      <div className="absolute top-3 right-3 z-10 flex flex-wrap justify-end items-center gap-2">
        {selectedSegment && (
          <button
            type="button"
            onClick={onClearSelectedSegment}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-orange-600 text-white hover:bg-orange-700 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Clear Split ({selectedSegment.label})
          </button>
        )}

        <div className="flex items-center divide-x divide-slate-200 dark:divide-slate-700 rounded-lg bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border border-slate-200 dark:border-slate-700 shadow-sm">
          <button
            type="button"
            role="switch"
            aria-checked={followPointer}
            onClick={() => setFollowPointer((prev) => !prev)}
            className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 rounded-l-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Auto-pan map when hovering the elevation profile while zoomed in"
          >
            <Crosshair className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            <span>Follow Pointer</span>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                followPointer
                  ? 'bg-orange-600 dark:bg-orange-500'
                  : 'bg-slate-300 dark:bg-slate-600'
              }`}
            >
              <span
                className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                  followPointer ? 'translate-x-3.5' : 'translate-x-0.5'
                }`}
              />
            </span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={colorByGrade}
            onClick={() => setColorByGrade((prev) => !prev)}
            className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 rounded-r-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Toggle grade-based route coloring"
          >
            <Layers className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            <span>Grade Color</span>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                colorByGrade
                  ? 'bg-orange-600 dark:bg-orange-500'
                  : 'bg-slate-300 dark:bg-slate-600'
              }`}
            >
              <span
                className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                  colorByGrade ? 'translate-x-3.5' : 'translate-x-0.5'
                }`}
              />
            </span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onClearSelectedSegment();
            setFitTrigger((n) => n + 1);
          }}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          title="Fit entire route to viewport"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span>Fit Route</span>
        </button>
      </div>

      {/* Bottom-Left Compact Grade Legend */}
      {colorByGrade && (
        <div className="hidden sm:flex absolute bottom-6 left-3 z-10 items-center gap-2.5 px-3 py-1.5 rounded-lg bg-white/92 dark:bg-slate-900/92 backdrop-blur-sm border border-slate-200 dark:border-slate-700 shadow-sm text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-1.5 rounded-xs bg-sky-600" /> &lt;-6%
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-1.5 rounded-xs bg-green-600" /> Flat
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-1.5 rounded-xs bg-amber-600" /> 2-6%
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-1.5 rounded-xs bg-orange-600" /> 6-12%
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-1.5 rounded-xs bg-red-600" /> &gt;12%
          </span>
        </div>
      )}
    </div>
  );
};
