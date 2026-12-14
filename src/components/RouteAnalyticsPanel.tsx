import React, { useMemo, useState } from 'react';
import { ArrowLeft, Bookmark, Check, Copy, Download, Link2, Loader2, Pencil, Share2, Trash2 } from 'lucide-react';
import { downloadRouteAsGpx } from '../lib/gpxParser';
import {
  computeGradientDistribution,
  computeRouteSegments,
  estimateRouteDurationSeconds,
  formatDistance,
  formatDuration,
  formatElevation,
  formatPacePerUnit,
  formatSpeed,
  getGradeColor,
  type PaceConfig,
} from '../lib/routeMath';
import type {
  ActivityType,
  ParsedRoute,
  RouteSegment,
  UnitSystem,
} from '../types/route';
import { ElevationProfileChart } from './ElevationProfileChart';
import { WeatherPanel } from './WeatherPanel';

interface RouteAnalyticsPanelProps {
  route: ParsedRoute;
  unitSystem: UnitSystem;
  paceConfig: PaceConfig;
  onChangePaceConfig: (next: PaceConfig) => void;
  onChangeActivityType: (next: ActivityType) => void;
  onRenameRoute: (nextName: string) => void;
  hoveredPointIndex: number | null;
  onHoverPoint: (index: number | null) => void;
  selectedSegment: RouteSegment | null;
  onSelectSegment: (segment: RouteSegment | null) => void;
  hoveredSegment: RouteSegment | null;
  onHoverSegment: (segment: RouteSegment | null) => void;
  onCloseRoute: () => void;
  onSaveToCloud: () => Promise<void>;
  isSavingCloud: boolean;
  saveFeedback: string | null;
  onShareRoute: () => Promise<void>;
  onRevokeShare: () => Promise<void>;
  isSharingRoute: boolean;
  shareFeedback: string | null;
  currentUserUid: string | null;
  isEnrichingElevation: boolean;
}

export const RouteAnalyticsPanel: React.FC<RouteAnalyticsPanelProps> = ({
  route,
  unitSystem,
  paceConfig,
  onChangePaceConfig,
  onChangeActivityType,
  onRenameRoute,
  hoveredPointIndex,
  onHoverPoint,
  selectedSegment,
  onSelectSegment,
  hoveredSegment,
  onHoverSegment,
  onCloseRoute,
  onSaveToCloud,
  isSavingCloud,
  saveFeedback,
  onShareRoute,
  onRevokeShare,
  isSharingRoute,
  shareFeedback,
  currentUserUid,
  isEnrichingElevation,
}) => {
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(route.name);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showSharedLinkBox, setShowSharedLinkBox] = useState(false);

  const shareUrl = route.shareId
    ? `${window.location.origin}/?share=${route.shareId}`
    : null;
  const canRevokeShare = Boolean(
    route.shareId && currentUserUid && route.sharedByUid === currentUserUid
  );
  const displayShareBox = Boolean(
    shareUrl && (!route.isSharedView || showSharedLinkBox)
  );

  const handleCopyShareUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard blocked; input remains focus-selectable
    }
  };

  const estimatedTotalSeconds = useMemo(
    () => estimateRouteDurationSeconds(route.points, route.activityType, paceConfig),
    [route.points, route.activityType, paceConfig]
  );

  const gradientBuckets = useMemo(
    () => computeGradientDistribution(route.points),
    [route.points]
  );

  const segments = useMemo(
    () => computeRouteSegments(route, unitSystem, paceConfig),
    [route, unitSystem, paceConfig]
  );

  const effectiveAvgPaceSecPerKm =
    route.summary.totalDistanceMeters > 0
      ? estimatedTotalSeconds / (route.summary.totalDistanceMeters / 1000)
      : paceConfig.runPaceSecPerKm;

  const effectiveAvgSpeedKmh =
    estimatedTotalSeconds > 0
      ? (route.summary.totalDistanceMeters / 1000) / (estimatedTotalSeconds / 3600)
      : paceConfig.cycleSpeedKmh;

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = draftTitle.trim();
    if (trimmed && trimmed !== route.name) {
      onRenameRoute(trimmed);
    } else {
      setDraftTitle(route.name);
    }
  };

  return (
    <div className="p-5 sm:p-6 space-y-6">
      {/* Route Header & Cloud Save */}
      <div className="space-y-3 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onCloseRoute}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to GPX Upload</span>
          </button>
        </div>
        <div className="space-y-2.5">
          <div className="min-w-0">
            {editingTitle ? (
              <input
                type="text"
                autoFocus
                maxLength={140}
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') {
                    setDraftTitle(route.name);
                    setEditingTitle(false);
                  }
                }}
                className="w-full px-2.5 py-1 text-lg font-semibold rounded-md border border-orange-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none"
              />
            ) : (
              <div className="flex items-center gap-2 group">
                <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                  {route.name}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setDraftTitle(route.name);
                    setEditingTitle(true);
                  }}
                  className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors shrink-0"
                  title="Rename route"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span>{route.points.length.toLocaleString()} track points</span>
              {route.waypoints.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{route.waypoints.length} waypoints</span>
                </>
              )}
              {isEnrichingElevation && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-orange-600 dark:text-orange-400">
                    Fetching terrain elevation...
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadRouteAsGpx(route)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Download this route as a .gpx file"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download GPX</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSharedLinkBox(true);
                void onShareRoute();
              }}
              disabled={isSharingRoute}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
              title="Share route link with another person"
            >
              {isSharingRoute ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Share2 className="w-3.5 h-3.5" />
              )}
              <span>{route.shareId ? 'Share Link' : 'Share'}</span>
            </button>

            <button
              type="button"
              onClick={() => void onSaveToCloud()}
              disabled={isSavingCloud}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                route.cloudId
                  ? 'border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60'
                  : 'bg-orange-600 text-white hover:bg-orange-700'
              } disabled:opacity-60`}
            >
              {isSavingCloud ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : route.cloudId ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Bookmark className="w-3.5 h-3.5" />
              )}
              <span>
                {route.cloudId
                  ? 'Saved'
                  : route.isSharedView
                    ? 'Save Copy'
                    : 'Save Route'}
              </span>
            </button>
          </div>
        </div>

        {route.isSharedView && (
          <p className="text-xs text-sky-700 dark:text-sky-300">
            Viewing a shared route link. Download the .gpx file or click &ldquo;Save Copy&rdquo; to keep it in your personal library.
          </p>
        )}

        {displayShareBox && shareUrl && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-2.5 space-y-2">
            <div className="flex items-center gap-2">
              <Link2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.target.select()}
                aria-label="Shareable route link"
                className="flex-1 min-w-0 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md px-2.5 py-1 text-xs font-mono text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-orange-500"
              />
              <button
                type="button"
                onClick={() => void handleCopyShareUrl()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-900 dark:bg-orange-500 text-white dark:text-slate-950 hover:bg-slate-800 dark:hover:bg-orange-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedUrl ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedUrl ? 'Copied' : 'Copy'}</span>
              </button>
              {canRevokeShare && (
                <button
                  type="button"
                  onClick={() => void onRevokeShare()}
                  disabled={isSharingRoute}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="Revoke shareable link"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Revoke</span>
                </button>
              )}
            </div>
          </div>
        )}

        {(saveFeedback || shareFeedback) && (
          <p className="text-xs text-slate-600 dark:text-slate-300">
            {shareFeedback || saveFeedback}
          </p>
        )}

        {/* Activity Selector */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            Activity Profile
          </span>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/90">
            {(
              [
                { id: 'run', label: 'Road Run' },
                { id: 'trail', label: 'Trail Run' },
                { id: 'cycle', label: 'Cycling' },
              ] as Array<{ id: ActivityType; label: string }>
            ).map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => onChangeActivityType(act.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  route.activityType === act.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {act.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Core Route Statistics Grid */}
      <section className="space-y-3 pb-5 border-b border-slate-200 dark:border-slate-800">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Route Statistics
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="bg-white dark:bg-slate-900 p-3.5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Distance</p>
            <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {formatDistance(route.summary.totalDistanceMeters, unitSystem)}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-3.5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Elevation Gain</p>
            <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              +{formatElevation(route.summary.elevationGainMeters, unitSystem)}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-3.5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Elevation Loss</p>
            <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              -{formatElevation(route.summary.elevationLossMeters, unitSystem)}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-3.5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Est. Moving Time</p>
            <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-orange-600 dark:text-orange-400">
              {formatDuration(estimatedTotalSeconds)}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-3.5">
            <p className="text-xs text-slate-500 dark:text-slate-400">High / Low Elev</p>
            <p className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {formatElevation(route.summary.maxEleMeters, unitSystem)}
              <span className="text-slate-400 font-normal"> / </span>
              {formatElevation(route.summary.minEleMeters, unitSystem)}
            </p>
          </div>
          <div className="bg-white dark:bg-slate-900 p-3.5">
            <p className="text-xs text-slate-500 dark:text-slate-400">Avg / Max Slope</p>
            <p className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {route.summary.avgGradePct.toFixed(1)}%
              <span className="text-slate-400 font-normal"> / </span>
              {route.summary.maxUpGradePct.toFixed(1)}%
            </p>
          </div>
        </div>
      </section>

      {/* Estimated Time & Grade-Adjusted Pace Planner */}
      <section className="space-y-3 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Estimated Time Planner
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {route.activityType === 'cycle'
                ? 'Adjust flat cruising speed — climbs and descents scale finish time'
                : 'Adjust flat target pace — climbs and technical grades adjust finish time'}
            </p>
          </div>
          <div className="text-right font-mono tabular-nums shrink-0">
            <p className="text-xs text-slate-500 dark:text-slate-400">Effective Avg</p>
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {route.activityType === 'cycle'
                ? formatSpeed(effectiveAvgSpeedKmh, unitSystem)
                : formatPacePerUnit(effectiveAvgPaceSecPerKm, unitSystem)}
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-2">
          {route.activityType === 'cycle' ? (
            <>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400">Flat Cruising Speed</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  {formatSpeed(paceConfig.cycleSpeedKmh, unitSystem)}
                </span>
              </div>
              <input
                type="range"
                min={12}
                max={45}
                step={0.5}
                value={paceConfig.cycleSpeedKmh}
                onChange={(e) =>
                  onChangePaceConfig({
                    ...paceConfig,
                    cycleSpeedKmh: Number(e.target.value),
                  })
                }
                className="w-full accent-orange-600 cursor-pointer"
              />
            </>
          ) : (
            <>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-400">Flat Base Pace</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  {formatPacePerUnit(paceConfig.runPaceSecPerKm, unitSystem)}
                </span>
              </div>
              <input
                type="range"
                min={180}
                max={660}
                step={5}
                value={paceConfig.runPaceSecPerKm}
                onChange={(e) =>
                  onChangePaceConfig({
                    ...paceConfig,
                    runPaceSecPerKm: Number(e.target.value),
                  })
                }
                className="w-full accent-orange-600 cursor-pointer"
              />
            </>
          )}
        </div>
      </section>

      {/* Elevation Profile */}
      <section className="space-y-3 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Elevation Profile
          </h2>
          {!route.hasElevation && !isEnrichingElevation && (
            <span className="text-xs text-amber-600 dark:text-amber-400">
              GPX file had no elevation tags
            </span>
          )}
        </div>
        <ElevationProfileChart
          route={route}
          unitSystem={unitSystem}
          hoveredPointIndex={hoveredPointIndex}
          onHoverPoint={onHoverPoint}
          selectedSegment={selectedSegment}
          hoveredSegment={hoveredSegment}
        />
      </section>

      {/* Gradient Distribution */}
      <section className="space-y-3 pb-5 border-b border-slate-200 dark:border-slate-800">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Gradient Distribution
        </h2>

        {/* Stacked proportional bar */}
        <div className="h-3 w-full rounded-full overflow-hidden flex bg-slate-100 dark:bg-slate-800">
          {gradientBuckets.map((bucket) =>
            bucket.percentage > 0.4 ? (
              <div
                key={bucket.id}
                style={{
                  width: `${bucket.percentage}%`,
                  backgroundColor: bucket.color,
                }}
                title={`${bucket.label} (${bucket.rangeLabel}): ${bucket.percentage.toFixed(1)}%`}
              />
            ) : null
          )}
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          {gradientBuckets.map((bucket) => (
            <div
              key={bucket.id}
              className="flex items-center justify-between px-3 py-2 text-xs bg-white dark:bg-slate-900/60"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-xs shrink-0"
                  style={{ backgroundColor: bucket.color }}
                />
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {bucket.label}
                </span>
                <span className="text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                  {bucket.rangeLabel}
                </span>
              </div>
              <div className="flex items-center gap-4 font-mono tabular-nums shrink-0">
                <span className="text-slate-600 dark:text-slate-400">
                  {formatDistance(bucket.distanceMeters, unitSystem, 2)}
                </span>
                <span className="w-12 text-right font-semibold text-slate-900 dark:text-slate-100">
                  {bucket.percentage.toFixed(1)}%
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Segment Breakdown */}
      <section className="space-y-3 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Segment Breakdown
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Hover to highlight · Click to zoom
          </span>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="grid grid-cols-12 px-3 py-2 bg-slate-50 dark:bg-slate-800/70 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
            <span className="col-span-3">Split</span>
            <span className="col-span-3 text-right">Gain / Loss</span>
            <span className="col-span-3 text-right">Avg Grade</span>
            <span className="col-span-3 text-right">Est. Time</span>
          </div>
          <div
            onMouseLeave={() => onHoverSegment(null)}
            className="divide-y divide-slate-200 dark:divide-slate-800 max-h-72 overflow-y-auto route-panel-scroll"
          >
            {segments.map((seg) => {
              const isSelected = selectedSegment?.index === seg.index;
              const isHovered = hoveredSegment?.index === seg.index;
              return (
                <button
                  key={seg.index}
                  type="button"
                  onMouseEnter={() => onHoverSegment(seg)}
                  onFocus={() => onHoverSegment(seg)}
                  onBlur={() => onHoverSegment(null)}
                  onClick={() => onSelectSegment(isSelected ? null : seg)}
                  className={`w-full grid grid-cols-12 items-center px-3 py-2 text-xs text-left transition-colors font-mono tabular-nums cursor-pointer ${
                    isSelected
                      ? 'bg-orange-50 dark:bg-orange-950/35 text-orange-950 dark:text-orange-100'
                      : isHovered
                        ? 'bg-sky-50/90 dark:bg-sky-950/35 text-sky-950 dark:text-sky-100'
                        : 'bg-white dark:bg-slate-900/60 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <span className="col-span-3 font-medium truncate">{seg.label}</span>
                  <span className="col-span-3 text-right text-[11px]">
                    +{Math.round(seg.elevationGainMeters * (unitSystem === 'imperial' ? 3.28084 : 1))}
                    <span className="text-slate-400">
                      /-{Math.round(seg.elevationLossMeters * (unitSystem === 'imperial' ? 3.28084 : 1))}
                    </span>
                  </span>
                  <span
                    className="col-span-3 text-right font-medium"
                    style={{ color: getGradeColor(seg.avgGradePct) }}
                  >
                    {seg.avgGradePct >= 0 ? '+' : ''}
                    {seg.avgGradePct.toFixed(1)}%
                  </span>
                  <span className="col-span-3 text-right text-slate-700 dark:text-slate-300">
                    {formatDuration(seg.estimatedSeconds)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Route Weather Forecast */}
      <WeatherPanel route={route} unitSystem={unitSystem} />
    </div>
  );
};
