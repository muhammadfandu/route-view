import React, { useMemo, useRef } from 'react';
import {
  FEET_PER_METER,
  METERS_PER_KM,
  METERS_PER_MILE,
  formatDistance,
  formatElevation,
  getGradeColor,
} from '../lib/routeMath';
import type { ParsedRoute, RouteSegment, UnitSystem } from '../types/route';

interface ElevationProfileChartProps {
  route: ParsedRoute;
  unitSystem: UnitSystem;
  hoveredPointIndex: number | null;
  onHoverPoint: (index: number | null) => void;
  selectedSegment: RouteSegment | null;
  hoveredSegment: RouteSegment | null;
}

export const ElevationProfileChart: React.FC<ElevationProfileChartProps> = ({
  route,
  unitSystem,
  hoveredPointIndex,
  onHoverPoint,
  selectedSegment,
  hoveredSegment,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);

  const width = 640;
  const height = 190;
  const padLeft = 44;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const totalDist = route.summary.totalDistanceMeters;
  const rawMin = route.summary.minEleMeters;
  const rawMax = route.summary.maxEleMeters;
  const span = Math.max(20, rawMax - rawMin);
  const yMin = rawMin - span * 0.08;
  const yMax = rawMax + span * 0.12;
  const ySpan = Math.max(1, yMax - yMin);

  const { sampledPoints, linePath, areaPath, gradientStops } = useMemo(() => {
    const pts = route.points;
    // Downsample SVG path to <= 220 points for crisp performance
    const step = Math.max(1, Math.floor(pts.length / 220));
    const sampled: Array<{ index: number; x: number; y: number; dist: number; ele: number; gradePct: number }> = [];

    for (let i = 0; i < pts.length; i += step) {
      const p = pts[i];
      const x = padLeft + (p.distFromStartMeters / Math.max(1, totalDist)) * plotW;
      const y = padTop + (1 - (p.ele - yMin) / ySpan) * plotH;
      sampled.push({ index: i, x, y, dist: p.distFromStartMeters, ele: p.ele, gradePct: p.gradePct });
    }
    const lastIdx = pts.length - 1;
    if (sampled[sampled.length - 1]?.index !== lastIdx) {
      const p = pts[lastIdx];
      const x = padLeft + (p.distFromStartMeters / Math.max(1, totalDist)) * plotW;
      const y = padTop + (1 - (p.ele - yMin) / ySpan) * plotH;
      sampled.push({ index: lastIdx, x, y, dist: p.distFromStartMeters, ele: p.ele, gradePct: p.gradePct });
    }

    const line = sampled
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');
    const baseLineY = padTop + plotH;
    const area = `${line} L ${sampled[sampled.length - 1].x.toFixed(1)} ${baseLineY.toFixed(1)} L ${sampled[0].x.toFixed(1)} ${baseLineY.toFixed(1)} Z`;

    const stops = sampled
      .filter((_, i) => i % Math.max(1, Math.floor(sampled.length / 36)) === 0 || i === sampled.length - 1)
      .map((pt) => ({
        offset: `${((pt.dist / Math.max(1, totalDist)) * 100).toFixed(1)}%`,
        color: getGradeColor(pt.gradePct),
      }));

    return { sampledPoints: sampled, linePath: line, areaPath: area, gradientStops: stops };
  }, [route.points, totalDist, yMin, ySpan, plotW, plotH]);

  const handlePointer = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg || route.points.length < 2) return;
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * width;
    const ratio = Math.max(0, Math.min(1, (relX - padLeft) / plotW));
    const targetDist = ratio * totalDist;

    // Binary search nearest track point by cumulative distance
    const pts = route.points;
    let lo = 0;
    let hi = pts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].distFromStartMeters < targetDist) lo = mid + 1;
      else hi = mid;
    }
    if (
      lo > 0 &&
      Math.abs(pts[lo - 1].distFromStartMeters - targetDist) <
        Math.abs(pts[lo].distFromStartMeters - targetDist)
    ) {
      lo = lo - 1;
    }
    onHoverPoint(lo);
  };

  const hoveredPoint =
    hoveredPointIndex !== null && route.points[hoveredPointIndex]
      ? route.points[hoveredPointIndex]
      : null;

  const hoveredSvgX = hoveredPoint
    ? padLeft + (hoveredPoint.distFromStartMeters / Math.max(1, totalDist)) * plotW
    : null;
  const hoveredSvgY = hoveredPoint
    ? padTop + (1 - (hoveredPoint.ele - yMin) / ySpan) * plotH
    : null;

  const segmentHighlight = useMemo(() => {
    if (!selectedSegment) return null;
    const x1 = padLeft + (selectedSegment.startDistMeters / Math.max(1, totalDist)) * plotW;
    const x2 = padLeft + (selectedSegment.endDistMeters / Math.max(1, totalDist)) * plotW;
    return { x: x1, w: Math.max(3, x2 - x1) };
  }, [selectedSegment, totalDist, plotW]);

  const hoverSegmentHighlight = useMemo(() => {
    if (!hoveredSegment) return null;
    const x1 = padLeft + (hoveredSegment.startDistMeters / Math.max(1, totalDist)) * plotW;
    const x2 = padLeft + (hoveredSegment.endDistMeters / Math.max(1, totalDist)) * plotW;
    return { x: x1, w: Math.max(3, x2 - x1) };
  }, [hoveredSegment, totalDist, plotW]);

  const yTicks = [0, 0.5, 1].map((t) => {
    const valMeters = yMin + (1 - t) * ySpan;
    const valDisplay =
      unitSystem === 'imperial'
        ? Math.round(valMeters * FEET_PER_METER)
        : Math.round(valMeters);
    return {
      y: padTop + t * plotH,
      label: `${valDisplay}${unitSystem === 'imperial' ? 'ft' : 'm'}`,
    };
  });

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const dMeters = t * totalDist;
    const dVal =
      unitSystem === 'imperial' ? dMeters / METERS_PER_MILE : dMeters / METERS_PER_KM;
    return {
      x: padLeft + t * plotW,
      label: t === 0 ? '0' : `${dVal.toFixed(1)}`,
    };
  });

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
        <span>Hover or drag chart to inspect route position</span>
        {hoveredPoint ? (
          <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100 font-medium">
            {formatDistance(hoveredPoint.distFromStartMeters, unitSystem)} ·{' '}
            {formatElevation(hoveredPoint.ele, unitSystem)} ·{' '}
            <span style={{ color: getGradeColor(hoveredPoint.gradePct) }}>
              {hoveredPoint.gradePct >= 0 ? '+' : ''}
              {hoveredPoint.gradePct.toFixed(1)}%
            </span>
          </span>
        ) : (
          <span className="font-mono tabular-nums">
            {unitSystem === 'imperial' ? 'mi / ft' : 'km / m'}
          </span>
        )}
      </div>

      <div className="relative rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto select-none touch-none cursor-crosshair"
          onPointerMove={(e) => handlePointer(e.clientX)}
          onPointerDown={(e) => handlePointer(e.clientX)}
          onPointerLeave={() => onHoverPoint(null)}
        >
          <defs>
            <linearGradient id="routeEleStroke" x1="0%" y1="0%" x2="100%" y2="0%">
              {gradientStops.map((s, idx) => (
                <stop key={idx} offset={s.offset} stopColor={s.color} />
              ))}
            </linearGradient>
            <linearGradient id="routeEleFill" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#EA580C" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#EA580C" stopOpacity="0.03" />
            </linearGradient>
          </defs>

          {/* Horizontal Elevation Gridlines */}
          {yTicks.map((tick, i) => (
            <g key={`ytick-${i}`}>
              <line
                x1={padLeft}
                y1={tick.y}
                x2={width - padRight}
                y2={tick.y}
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-800"
                strokeDasharray="3 3"
              />
              <text
                x={padLeft - 6}
                y={tick.y + 3}
                textAnchor="end"
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono tabular-nums"
              >
                {tick.label}
              </text>
            </g>
          ))}

          {/* X-axis Distance Labels */}
          {xTicks.map((tick, i) => (
            <text
              key={`xtick-${i}`}
              x={tick.x}
              y={height - 6}
              textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
              className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono tabular-nums"
            >
              {tick.label}
              {i === xTicks.length - 1 ? (unitSystem === 'imperial' ? ' mi' : ' km') : ''}
            </text>
          ))}

          {/* Selected Segment Highlight Band */}
          {segmentHighlight && (
            <rect
              x={segmentHighlight.x}
              y={padTop}
              width={segmentHighlight.w}
              height={plotH}
              className="fill-orange-500/15 stroke-orange-500/50"
              strokeWidth={1}
            />
          )}

          {/* Hovered Segment Preview Band */}
          {hoverSegmentHighlight && (
            <rect
              x={hoverSegmentHighlight.x}
              y={padTop}
              width={hoverSegmentHighlight.w}
              height={plotH}
              className="fill-sky-500/20 stroke-sky-500/70"
              strokeWidth={1.25}
            />
          )}

          {/* Elevation Fill & Grade-Colored Profile Line */}
          {sampledPoints.length > 1 && (
            <>
              <path d={areaPath} fill="url(#routeEleFill)" />
              <path
                d={linePath}
                fill="none"
                stroke="url(#routeEleStroke)"
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </>
          )}

          {/* Hover Scrubbing Crosshair */}
          {hoveredSvgX !== null && hoveredSvgY !== null && (
            <g>
              <line
                x1={hoveredSvgX}
                y1={padTop}
                x2={hoveredSvgX}
                y2={padTop + plotH}
                stroke="#EA580C"
                strokeWidth="1.25"
                strokeDasharray="3 2"
              />
              <circle
                cx={hoveredSvgX}
                cy={hoveredSvgY}
                r="4.5"
                fill="#EA580C"
                stroke="#FFFFFF"
                strokeWidth="2"
              />
            </g>
          )}
        </svg>
      </div>
    </div>
  );
};
