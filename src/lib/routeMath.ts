import type {
  ActivityType,
  GradientBucket,
  ParsedRoute,
  RouteSegment,
  TrackPoint,
  UnitSystem,
} from '../types/route';

export const METERS_PER_KM = 1000;
export const METERS_PER_MILE = 1609.344;
export const FEET_PER_METER = 3.28084;

export interface PaceConfig {
  // For run/trail: flat base pace in seconds per km (e.g. 330 = 5:30/km)
  runPaceSecPerKm: number;
  // For cycle: flat cruising speed in km/h (e.g. 26 km/h)
  cycleSpeedKmh: number;
}

export const DEFAULT_PACE_BY_ACTIVITY: Record<ActivityType, PaceConfig> = {
  run: { runPaceSecPerKm: 315, cycleSpeedKmh: 28 },
  trail: { runPaceSecPerKm: 390, cycleSpeedKmh: 24 },
  cycle: { runPaceSecPerKm: 330, cycleSpeedKmh: 27 },
};

/**
 * Estimates speed (m/s) for a segment at a given grade (%) and activity mode.
 */
export function getEffectiveSpeedMps(
  gradePct: number,
  activityType: ActivityType,
  pace: PaceConfig
): number {
  const g = Math.max(-35, Math.min(35, gradePct)) / 100;

  if (activityType === 'cycle') {
    const flatMps = Math.max(2, (pace.cycleSpeedKmh * 1000) / 3600);
    // Simplified climbing/descending physics factor calibrated to flat cruising speed
    if (g >= 0) {
      const climbPenalty = 1 + g * 14.5 + g * g * 45;
      return Math.max(1.2, flatMps / climbPenalty);
    }
    // Descent boost capped for safety & technical corners
    const descentBoost = Math.min(1.65, 1 + Math.abs(g) * 4.2);
    return flatMps * descentBoost;
  }

  // Road Run or Trail Run using GAP / Naismith-inspired metabolic curve
  const flatMps = Math.max(0.8, 1000 / Math.max(150, pace.runPaceSecPerKm));
  const terrainFactor = activityType === 'trail' ? 1.12 : 1.0;

  if (g >= 0) {
    // Steep uphill cost rises nonlinearly; trail adds technical footing factor
    const uphillMultiplier = 1 + g * (activityType === 'trail' ? 6.2 : 5.2) + g * g * 18;
    return Math.max(0.55, flatMps / (uphillMultiplier * terrainFactor));
  }

  // Gentle descents (-1% to -8%) slightly speed up; steep descents (<-10%) slow down for braking
  const absG = Math.abs(g);
  if (absG <= 0.08) {
    const gentleSpeedup = 1 + absG * (activityType === 'trail' ? 1.4 : 2.1);
    return (flatMps * gentleSpeedup) / (activityType === 'trail' ? 1.05 : 1.0);
  }
  const brakingPenalty = 1 + (absG - 0.08) * (activityType === 'trail' ? 5.5 : 3.2);
  return Math.max(0.7, (flatMps * 1.12) / (brakingPenalty * terrainFactor));
}

export function estimateRouteDurationSeconds(
  points: TrackPoint[],
  activityType: ActivityType,
  pace: PaceConfig
): number {
  if (points.length < 2) return 0;
  let totalSeconds = 0;
  for (let i = 1; i < points.length; i++) {
    const dist = points[i].distFromStartMeters - points[i - 1].distFromStartMeters;
    if (dist <= 0) continue;
    const avgGrade = (points[i].gradePct + points[i - 1].gradePct) / 2;
    const speed = getEffectiveSpeedMps(avgGrade, activityType, pace);
    totalSeconds += dist / speed;
  }
  return totalSeconds;
}

export function getGradeColor(gradePct: number): string {
  if (gradePct < -6) return '#0284C7'; // Sky Blue - Steep Descent
  if (gradePct < -2) return '#0D9488'; // Teal - Moderate Descent
  if (gradePct <= 2) return '#16A34A'; // Emerald - Flat / Gentle
  if (gradePct <= 6) return '#D97706'; // Amber - Rolling Climb
  if (gradePct <= 12) return '#EA580C'; // Vermilion - Steep Climb
  return '#DC2626'; // Crimson - Extreme Climb
}

export function computeGradientDistribution(points: TrackPoint[]): GradientBucket[] {
  const defs = [
    { id: 'steep-down', label: 'Steep Descent', rangeLabel: '< -6%', min: -Infinity, max: -6, color: '#0284C7' },
    { id: 'mod-down', label: 'Mod. Descent', rangeLabel: '-6% to -2%', min: -6, max: -2, color: '#0D9488' },
    { id: 'flat', label: 'Flat / Rolling', rangeLabel: '-2% to 2%', min: -2, max: 2, color: '#16A34A' },
    { id: 'mod-up', label: 'Steady Climb', rangeLabel: '2% to 6%', min: 2, max: 6, color: '#D97706' },
    { id: 'steep-up', label: 'Steep Climb', rangeLabel: '6% to 12%', min: 6, max: 12, color: '#EA580C' },
    { id: 'extreme-up', label: 'Extreme Climb', rangeLabel: '> 12%', min: 12, max: Infinity, color: '#DC2626' },
  ];

  const totals = new Array<number>(defs.length).fill(0);
  let totalDist = 0;

  for (let i = 1; i < points.length; i++) {
    const segDist = points[i].distFromStartMeters - points[i - 1].distFromStartMeters;
    if (segDist <= 0) continue;
    totalDist += segDist;
    const grade = (points[i].gradePct + points[i - 1].gradePct) / 2;

    const bucketIdx = defs.findIndex((b, idx) => {
      if (idx === 0) return grade < b.max;
      if (idx === defs.length - 1) return grade >= b.min;
      return grade >= b.min && grade < b.max;
    });

    if (bucketIdx >= 0) {
      totals[bucketIdx] += segDist;
    }
  }

  return defs.map((def, i) => ({
    id: def.id,
    label: def.label,
    rangeLabel: def.rangeLabel,
    distanceMeters: totals[i],
    percentage: totalDist > 0 ? (totals[i] / totalDist) * 100 : 0,
    color: def.color,
  }));
}

export function computeRouteSegments(
  route: ParsedRoute,
  unitSystem: UnitSystem,
  pace: PaceConfig
): RouteSegment[] {
  const { points, activityType } = route;
  if (points.length < 2) return [];

  const splitSizeMeters = unitSystem === 'imperial' ? METERS_PER_MILE : METERS_PER_KM;
  const unitLabel = unitSystem === 'imperial' ? 'mi' : 'km';
  const totalDist = points[points.length - 1].distFromStartMeters;

  const segments: RouteSegment[] = [];
  let segStartIdx = 0;
  let segStartDist = 0;
  let segNumber = 1;

  while (segStartDist < totalDist - 1) {
    const targetEndDist = Math.min(totalDist, segStartDist + splitSizeMeters);

    let segEndIdx = segStartIdx;
    while (
      segEndIdx < points.length - 1 &&
      points[segEndIdx].distFromStartMeters < targetEndDist
    ) {
      segEndIdx++;
    }

    let gain = 0;
    let loss = 0;
    let maxGrade = -Infinity;
    let estSec = 0;

    for (let i = segStartIdx + 1; i <= segEndIdx; i++) {
      const pPrev = points[i - 1];
      const pCurr = points[i];
      const d = pCurr.distFromStartMeters - pPrev.distFromStartMeters;
      if (d > 0) {
        const dEle = pCurr.ele - pPrev.ele;
        if (dEle > 0) gain += dEle;
        else loss += Math.abs(dEle);
        const avgG = (pCurr.gradePct + pPrev.gradePct) / 2;
        if (pCurr.gradePct > maxGrade) maxGrade = pCurr.gradePct;
        estSec += d / getEffectiveSpeedMps(avgG, activityType, pace);
      }
    }

    const actualSegDist = Math.max(
      1,
      points[segEndIdx].distFromStartMeters - points[segStartIdx].distFromStartMeters
    );
    const netEle = points[segEndIdx].ele - points[segStartIdx].ele;
    const avgGradePct = (netEle / actualSegDist) * 100;
    const isFinalPartial = targetEndDist >= totalDist && actualSegDist < splitSizeMeters * 0.96;

    const endUnitVal =
      unitSystem === 'imperial'
        ? points[segEndIdx].distFromStartMeters / METERS_PER_MILE
        : points[segEndIdx].distFromStartMeters / METERS_PER_KM;

    segments.push({
      index: segNumber - 1,
      label: isFinalPartial ? `${endUnitVal.toFixed(2)} ${unitLabel}` : `${segNumber} ${unitLabel}`,
      startDistMeters: points[segStartIdx].distFromStartMeters,
      endDistMeters: points[segEndIdx].distFromStartMeters,
      distanceMeters: actualSegDist,
      startIndex: segStartIdx,
      endIndex: segEndIdx,
      elevationGainMeters: gain,
      elevationLossMeters: loss,
      avgGradePct,
      maxGradePct: Number.isFinite(maxGrade) ? maxGrade : avgGradePct,
      estimatedSeconds: estSec,
    });

    if (segEndIdx >= points.length - 1) break;
    segStartIdx = segEndIdx;
    segStartDist = points[segEndIdx].distFromStartMeters;
    segNumber++;
  }

  return segments;
}

export function formatDistance(meters: number, unitSystem: UnitSystem, decimals = 2): string {
  if (unitSystem === 'imperial') {
    const miles = meters / METERS_PER_MILE;
    return `${miles.toFixed(decimals)} mi`;
  }
  const km = meters / METERS_PER_KM;
  return `${km.toFixed(decimals)} km`;
}

export function formatElevation(meters: number, unitSystem: UnitSystem): string {
  if (unitSystem === 'imperial') {
    return `${Math.round(meters * FEET_PER_METER).toLocaleString()} ft`;
  }
  return `${Math.round(meters).toLocaleString()} m`;
}

export function formatDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  return `${mins}m ${String(remSec).padStart(2, '0')}s`;
}

export function formatPacePerUnit(secPerKm: number, unitSystem: UnitSystem): string {
  const secPerUnit = unitSystem === 'imperial' ? secPerKm * 1.609344 : secPerKm;
  const mins = Math.floor(secPerUnit / 60);
  const secs = Math.round(secPerUnit % 60);
  const adjustedMins = secs === 60 ? mins + 1 : mins;
  const adjustedSecs = secs === 60 ? 0 : secs;
  return `${adjustedMins}:${String(adjustedSecs).padStart(2, '0')} /${unitSystem === 'imperial' ? 'mi' : 'km'}`;
}

export function formatSpeed(kmh: number, unitSystem: UnitSystem): string {
  if (unitSystem === 'imperial') {
    return `${(kmh / 1.609344).toFixed(1)} mph`;
  }
  return `${kmh.toFixed(1)} km/h`;
}
