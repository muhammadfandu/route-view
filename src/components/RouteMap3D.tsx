import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AltitudeMode, CollisionBehavior, Pin } from '@vis.gl/react-google-maps';
import {
  GestureHandling,
  Map3D,
  MapMode,
  Marker3D,
  Polyline3D,
  Popover,
  type Map3DCameraChangedEvent,
  type Map3DRef,
} from '@vis.gl/react-google-maps/3d';
import { AlertTriangle, Orbit, Square, Tag } from 'lucide-react';
import { formatDistance, formatElevation, getGradeColor } from '../lib/routeMath';
import type {
  ParsedRoute,
  RouteSegment,
  RouteWaypoint,
  UnitSystem,
} from '../types/route';

interface RouteMap3DProps {
  route: ParsedRoute;
  unitSystem: UnitSystem;
  colorByGrade: boolean;
  followPointer: boolean;
  fitTrigger: number;
  hoveredPointIndex: number | null;
  selectedSegment: RouteSegment | null;
  hoveredSegment: RouteSegment | null;
  onFallbackTo2D: () => void;
}

interface MarkerPopup3D {
  id: string;
  title: string;
  subtitle: string;
  position: { lat: number; lng: number; altitude: number };
}

interface CameraSnapshot {
  center: { lat: number; lng: number; altitude: number };
  range: number;
  heading: number;
  tilt: number;
  roll: number;
}

function haversineApproxMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const dLat = (b.lat - a.lat) * 111320;
  const dLng = (b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

function computeBearingDegrees(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): number {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  if (Math.abs(x) < 1e-9 && Math.abs(y) < 1e-9) return 24;
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function decimatePoints<T>(items: T[], maxCount: number): T[] {
  if (items.length <= maxCount) return items;
  const stride = Math.ceil(items.length / maxCount);
  const out: T[] = [];
  for (let i = 0; i < items.length; i += stride) {
    out.push(items[i]);
  }
  if (out[out.length - 1] !== items[items.length - 1]) {
    out.push(items[items.length - 1]);
  }
  return out;
}

function detectWebGL2(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(window.WebGL2RenderingContext && canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

export const RouteMap3D: React.FC<RouteMap3DProps> = ({
  route,
  unitSystem,
  colorByGrade,
  followPointer,
  fitTrigger,
  hoveredPointIndex,
  selectedSegment,
  hoveredSegment,
  onFallbackTo2D,
}) => {
  const map3dRef = useRef<Map3DRef | null>(null);
  const lastPanTimeRef = useRef(0);
  const lastFitTriggerRef = useRef(fitTrigger);

  const webgl2Available = useMemo(() => detectWebGL2(), []);
  const [map3dError, setMap3dError] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [isOrbiting, setIsOrbiting] = useState(false);
  const [activePopup, setActivePopup] = useState<MarkerPopup3D | null>(null);

  const startPt = route.points[0];
  const endPt = route.points[route.points.length - 1];
  const summitPt = route.points[route.summary.maxPointIndex];
  const lowPt = route.points[route.summary.minPointIndex];

  const isLoop = useMemo(() => {
    if (!startPt || !endPt) return false;
    return haversineApproxMeters(startPt, endPt) < 85;
  }, [startPt, endPt]);

  const initialCamera = useMemo<CameraSnapshot>(() => {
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

    const centerLat = (minLat + maxLat) / 2;
    const centerLng = (minLng + maxLng) / 2;
    const diagMeters = haversineApproxMeters(
      { lat: minLat, lng: minLng },
      { lat: maxLat, lng: maxLng }
    );
    const midAlt = route.hasElevation
      ? (route.summary.minEleMeters + route.summary.maxEleMeters) / 2
      : 0;

    return {
      center: { lat: centerLat, lng: centerLng, altitude: midAlt },
      range: Math.min(85000, Math.max(550, diagMeters * 1.45)),
      heading: startPt
        ? computeBearingDegrees(startPt, { lat: centerLat, lng: centerLng })
        : 24,
      tilt: 58,
      roll: 0,
    };
  }, [route.points, route.hasElevation, route.summary, startPt]);

  const cameraStateRef = useRef<CameraSnapshot>(initialCamera);

  useEffect(() => {
    cameraStateRef.current = initialCamera;
    setMap3dError(false);
    setActivePopup(null);
    setIsOrbiting(false);
  }, [route.id, initialCamera]);

  const handleCameraChanged = useCallback((ev: Map3DCameraChangedEvent) => {
    const detail = ev.detail;
    if (!detail?.center) return;
    cameraStateRef.current = {
      center: detail.center,
      range: detail.range,
      heading: detail.heading,
      tilt: detail.tilt,
      roll: detail.roll,
    };
  }, []);

  // Fit full route when Fit Route button is clicked
  useEffect(() => {
    if (fitTrigger === lastFitTriggerRef.current) return;
    lastFitTriggerRef.current = fitTrigger;
    setIsOrbiting(false);
    map3dRef.current?.flyCameraTo({
      endCamera: initialCamera,
      durationMillis: 850,
    });
  }, [fitTrigger, initialCamera]);

  // Zoom smoothly to selected segment when clicked in Segment Breakdown
  useEffect(() => {
    if (!selectedSegment) return;
    const segPts = route.points.slice(
      selectedSegment.startIndex,
      selectedSegment.endIndex + 1
    );
    if (segPts.length < 2) return;

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let eleSum = 0;

    for (const p of segPts) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
      eleSum += p.ele;
    }

    const segCenterLat = (minLat + maxLat) / 2;
    const segCenterLng = (minLng + maxLng) / 2;
    const segDiag = haversineApproxMeters(
      { lat: minLat, lng: minLng },
      { lat: maxLat, lng: maxLng }
    );
    const segHeading = computeBearingDegrees(segPts[0], segPts[segPts.length - 1]);

    setIsOrbiting(false);
    map3dRef.current?.flyCameraTo({
      endCamera: {
        center: {
          lat: segCenterLat,
          lng: segCenterLng,
          altitude: route.hasElevation ? eleSum / segPts.length : 0,
        },
        range: Math.min(18000, Math.max(380, segDiag * 1.65)),
        heading: segHeading,
        tilt: 60,
        roll: 0,
      },
      durationMillis: 800,
    });
  }, [selectedSegment, route.points, route.hasElevation]);

  // Follow hovered elevation pointer in 3D when Follow Pointer is toggled on
  useEffect(() => {
    if (!followPointer || hoveredPointIndex === null) return;
    const pt = route.points[hoveredPointIndex];
    if (!pt) return;

    const now = performance.now();
    if (now - lastPanTimeRef.current < 110) return;
    lastPanTimeRef.current = now;

    const cam = cameraStateRef.current;
    map3dRef.current?.flyCameraTo({
      endCamera: {
        center: {
          lat: pt.lat,
          lng: pt.lng,
          altitude: route.hasElevation ? pt.ele : 0,
        },
        range: cam.range,
        heading: cam.heading,
        tilt: cam.tilt,
        roll: 0,
      },
      durationMillis: 180,
    });
  }, [followPointer, hoveredPointIndex, route.points, route.hasElevation]);

  const toggleOrbit = useCallback(() => {
    if (!map3dRef.current) return;
    if (isOrbiting) {
      map3dRef.current.stopCameraAnimation();
      setIsOrbiting(false);
      return;
    }

    const cam = cameraStateRef.current;
    setIsOrbiting(true);
    map3dRef.current.flyCameraAround({
      camera: {
        center: cam.center,
        range: cam.range,
        heading: cam.heading,
        tilt: Math.max(54, Math.min(72, cam.tilt)),
        roll: 0,
      },
      durationMillis: 22000,
      repeatCount: 1,
    });
  }, [isOrbiting]);

  const displayPts = useMemo(
    () => decimatePoints(route.points, colorByGrade ? 550 : 900),
    [route.points, colorByGrade]
  );

  const solidCoords = useMemo(
    () => displayPts.map((p) => ({ lat: p.lat, lng: p.lng })),
    [displayPts]
  );

  const gradeRuns = useMemo(() => {
    if (!colorByGrade || displayPts.length < 2) return [];
    const runs: Array<{
      key: string;
      color: string;
      coordinates: Array<{ lat: number; lng: number }>;
    }> = [];

    let runStart = 0;
    let currentColor = getGradeColor(displayPts[0].gradePct);

    for (let i = 1; i < displayPts.length; i++) {
      const ptColor = getGradeColor(displayPts[i].gradePct);
      const isLast = i === displayPts.length - 1;
      if (ptColor !== currentColor || isLast) {
        const coords = displayPts
          .slice(runStart, i + 1)
          .map((p) => ({ lat: p.lat, lng: p.lng }));
        if (coords.length >= 2) {
          runs.push({
            key: `${runStart}-${i}-${currentColor}`,
            color: currentColor,
            coordinates: coords,
          });
        }
        runStart = i;
        currentColor = ptColor;
      }
    }
    return runs;
  }, [colorByGrade, displayPts]);

  const selectedSegmentCoords = useMemo(() => {
    if (!selectedSegment) return null;
    const slice = route.points.slice(
      selectedSegment.startIndex,
      selectedSegment.endIndex + 1
    );
    if (slice.length < 2) return null;
    return decimatePoints(slice, 350).map((p) => ({ lat: p.lat, lng: p.lng }));
  }, [route.points, selectedSegment]);

  const hoveredSegmentCoords = useMemo(() => {
    if (!hoveredSegment) return null;
    const slice = route.points.slice(
      hoveredSegment.startIndex,
      hoveredSegment.endIndex + 1
    );
    if (slice.length < 2) return null;
    return decimatePoints(slice, 350).map((p) => ({ lat: p.lat, lng: p.lng }));
  }, [route.points, hoveredSegment]);

  const hoveredPt =
    hoveredPointIndex !== null && route.points[hoveredPointIndex]
      ? route.points[hoveredPointIndex]
      : null;

  const hasSegmentFocus = Boolean(selectedSegment || hoveredSegment);

  if (!webgl2Available || map3dError) {
    return (
      <div className="w-full h-full flex items-center justify-center p-6 bg-slate-100 dark:bg-slate-900">
        <div className="max-w-sm w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-5 text-center shadow-sm">
          <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto mb-3">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            3D View Unavailable
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
            Photorealistic 3D terrain requires WebGL2 graphics support in your browser.
          </p>
          <button
            type="button"
            onClick={onFallbackTo2D}
            className="mt-4 px-4 py-2 rounded-lg bg-slate-900 dark:bg-orange-500 text-white dark:text-slate-950 text-xs font-medium hover:bg-slate-800 dark:hover:bg-orange-400 transition-colors cursor-pointer"
          >
            Switch to 2D Satellite
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-slate-900">
      <Map3D
        key={route.id}
        ref={map3dRef}
        mode={showLabels ? MapMode.HYBRID : MapMode.SATELLITE}
        gestureHandling={GestureHandling.GREEDY}
        defaultCenter={initialCamera.center}
        defaultRange={initialCamera.range}
        defaultHeading={initialCamera.heading}
        defaultTilt={initialCamera.tilt}
        defaultRoll={0}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        onCameraChanged={handleCameraChanged}
        onAnimationEnd={() => setIsOrbiting(false)}
        onError={() => setMap3dError(true)}
        style={{ width: '100%', height: '100%' }}
      >
        {/* Route Track Draped on 3D Terrain */}
        {!colorByGrade ? (
          <Polyline3D
            path={solidCoords}
            strokeColor="#EA580C"
            strokeWidth={hasSegmentFocus ? 6 : 9}
            outerColor="#0F172A"
            outerWidth={0.35}
            altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
            drawsOccludedSegments={true}
            zIndex={8}
          />
        ) : (
          gradeRuns.map((run) => (
            <Polyline3D
              key={run.key}
              path={run.coordinates}
              strokeColor={run.color}
              strokeWidth={hasSegmentFocus ? 6 : 9}
              outerColor="#0F172A"
              outerWidth={0.35}
              altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
              drawsOccludedSegments={true}
              zIndex={8}
            />
          ))
        )}

        {/* Selected Split Highlight */}
        {selectedSegmentCoords && (
          <Polyline3D
            path={selectedSegmentCoords}
            strokeColor="#F97316"
            strokeWidth={12}
            outerColor="#FFFFFF"
            outerWidth={0.35}
            altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
            drawsOccludedSegments={true}
            zIndex={20}
          />
        )}

        {/* Hovered Split Preview Highlight */}
        {hoveredSegmentCoords && (
          <Polyline3D
            path={hoveredSegmentCoords}
            strokeColor="#0EA5E9"
            strokeWidth={13}
            outerColor="#FFFFFF"
            outerWidth={0.35}
            altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
            drawsOccludedSegments={true}
            zIndex={22}
          />
        )}

        {/* Start (or Loop S/F) 3D Marker */}
        <Marker3D
          position={{ lat: startPt.lat, lng: startPt.lng, altitude: 18 }}
          altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
          extruded
          label={isLoop ? 'S / F' : 'START'}
          collisionBehavior={CollisionBehavior.REQUIRED}
          title={isLoop ? 'Start & Finish (Loop)' : 'Route Start'}
          onClick={() =>
            setActivePopup({
              id: 'start',
              title: isLoop ? 'Start & Finish (Loop)' : 'Route Start',
              subtitle: `Elevation ${formatElevation(startPt.ele, unitSystem)}`,
              position: { lat: startPt.lat, lng: startPt.lng, altitude: 22 },
            })
          }
        >
          <Pin background="#059669" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.95} />
        </Marker3D>

        {/* Finish 3D Marker */}
        {!isLoop && (
          <Marker3D
            position={{ lat: endPt.lat, lng: endPt.lng, altitude: 18 }}
            altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
            extruded
            label="FINISH"
            collisionBehavior={CollisionBehavior.REQUIRED}
            title="Route Finish"
            onClick={() =>
              setActivePopup({
                id: 'finish',
                title: 'Route Finish',
                subtitle: `${formatDistance(route.summary.totalDistanceMeters, unitSystem)} · ${formatElevation(endPt.ele, unitSystem)}`,
                position: { lat: endPt.lat, lng: endPt.lng, altitude: 22 },
              })
            }
          >
            <Pin background="#E11D48" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.95} />
          </Marker3D>
        )}

        {/* Highest Point 3D Marker */}
        {summitPt && route.hasElevation && (
          <Marker3D
            position={{ lat: summitPt.lat, lng: summitPt.lng, altitude: 24 }}
            altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
            extruded
            label={formatElevation(summitPt.ele, unitSystem)}
            collisionBehavior={CollisionBehavior.OPTIONAL_AND_HIDES_LOWER_PRIORITY}
            title="Highest Point"
            onClick={() =>
              setActivePopup({
                id: 'summit',
                title: 'Highest Point',
                subtitle: `${formatElevation(summitPt.ele, unitSystem)} at ${formatDistance(summitPt.distFromStartMeters, unitSystem)}`,
                position: { lat: summitPt.lat, lng: summitPt.lng, altitude: 28 },
              })
            }
          >
            <Pin background="#F59E0B" borderColor="#FFFFFF" glyphColor="#0F172A" scale={0.85} />
          </Marker3D>
        )}

        {/* Lowest Point 3D Marker */}
        {lowPt &&
          route.hasElevation &&
          route.summary.minPointIndex !== 0 &&
          route.summary.minPointIndex !== route.points.length - 1 && (
            <Marker3D
              position={{ lat: lowPt.lat, lng: lowPt.lng, altitude: 14 }}
              altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
              extruded
              label={formatElevation(lowPt.ele, unitSystem)}
              collisionBehavior={CollisionBehavior.OPTIONAL_AND_HIDES_LOWER_PRIORITY}
              title="Lowest Point"
              onClick={() =>
                setActivePopup({
                  id: 'low',
                  title: 'Lowest Point',
                  subtitle: `${formatElevation(lowPt.ele, unitSystem)} at ${formatDistance(lowPt.distFromStartMeters, unitSystem)}`,
                  position: { lat: lowPt.lat, lng: lowPt.lng, altitude: 18 },
                })
              }
            >
              <Pin background="#0284C7" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.8} />
            </Marker3D>
          )}

        {/* GPX Waypoints */}
        {route.waypoints.map((wp: RouteWaypoint, idx: number) => (
          <Marker3D
            key={`wp-3d-${idx}-${wp.lat}-${wp.lng}`}
            position={{ lat: wp.lat, lng: wp.lng, altitude: 14 }}
            altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
            extruded
            label={wp.name}
            collisionBehavior={CollisionBehavior.OPTIONAL_AND_HIDES_LOWER_PRIORITY}
            title={wp.name}
            onClick={() =>
              setActivePopup({
                id: `wp-${idx}`,
                title: wp.name,
                subtitle: wp.ele
                  ? `Elevation ${formatElevation(wp.ele, unitSystem)}`
                  : `${wp.lat.toFixed(4)}, ${wp.lng.toFixed(4)}`,
                position: { lat: wp.lat, lng: wp.lng, altitude: 18 },
              })
            }
          >
            <Pin background="#4F46E5" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.8} />
          </Marker3D>
        ))}

        {/* Live Elevation Profile Scrubbing Pin */}
        {hoveredPt && (
          <Marker3D
            position={{ lat: hoveredPt.lat, lng: hoveredPt.lng, altitude: 12 }}
            altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
            extruded
            collisionBehavior={CollisionBehavior.REQUIRED}
          >
            <Pin background="#F97316" borderColor="#FFFFFF" glyphColor="#FFFFFF" scale={0.8} />
          </Marker3D>
        )}

        {/* Popover Info Card for Clicked 3D Marker */}
        {activePopup && (
          <Popover
            open={true}
            position={activePopup.position}
            altitudeMode={AltitudeMode.RELATIVE_TO_GROUND}
            onClose={() => setActivePopup(null)}
          >
            <div className="p-2 text-slate-900 min-w-[160px] max-w-[230px]">
              <p className="text-xs font-semibold leading-snug">{activePopup.title}</p>
              <p className="text-[11px] text-slate-600 mt-0.5 font-mono tabular-nums">
                {activePopup.subtitle}
              </p>
            </div>
          </Popover>
        )}
      </Map3D>

      {/* Bottom-Right 3D Camera & Label Controls */}
      <div className="absolute bottom-6 right-3 z-10 flex items-center gap-1.5">
        <button
          type="button"
          onClick={toggleOrbit}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border shadow-sm transition-colors whitespace-nowrap cursor-pointer ${
            isOrbiting
              ? 'bg-orange-600 text-white border-orange-600 hover:bg-orange-700'
              : 'bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
          title={isOrbiting ? 'Stop 360° camera orbit' : 'Orbit 360° around route'}
        >
          {isOrbiting ? <Square className="w-3 h-3 fill-current" /> : <Orbit className="w-3.5 h-3.5" />}
          <span>{isOrbiting ? 'Stop Orbit' : 'Orbit'}</span>
        </button>

        <button
          type="button"
          role="switch"
          aria-checked={showLabels}
          onClick={() => setShowLabels((prev) => !prev)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
          title="Toggle place and road labels on 3D terrain"
        >
          <Tag className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
          <span>Labels</span>
          <span
            aria-hidden="true"
            className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
              showLabels
                ? 'bg-orange-600 dark:bg-orange-500'
                : 'bg-slate-300 dark:bg-slate-600'
            }`}
          >
            <span
              className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                showLabels ? 'translate-x-3.5' : 'translate-x-0.5'
              }`}
            />
          </span>
        </button>
      </div>
    </div>
  );
};
