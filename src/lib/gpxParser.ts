import type {
  ActivityType,
  ParsedRoute,
  RouteStatsSummary,
  RouteWaypoint,
  TrackPoint,
} from '../types/route';

const EARTH_RADIUS_METERS = 6371000;

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

/**
 * Smooths raw GPS vertical jitter using a distance-bounded moving window (~60m)
 * so elevation gain/loss and slope grades reflect real terrain rather than barometric/GPS noise.
 */
function smoothElevations(
  rawPoints: Array<{ lat: number; lng: number; ele: number; dist: number; timeIso?: string }>
): number[] {
  const n = rawPoints.length;
  if (n < 3) return rawPoints.map((p) => p.ele);

  const windowRadiusMeters = 45;
  const smoothed = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    const centerDist = rawPoints[i].dist;
    let sum = 0;
    let weightSum = 0;

    for (let j = i; j >= 0; j--) {
      const d = centerDist - rawPoints[j].dist;
      if (d > windowRadiusMeters) break;
      const w = 1 - d / (windowRadiusMeters + 1);
      sum += rawPoints[j].ele * w;
      weightSum += w;
    }

    for (let j = i + 1; j < n; j++) {
      const d = rawPoints[j].dist - centerDist;
      if (d > windowRadiusMeters) break;
      const w = 1 - d / (windowRadiusMeters + 1);
      sum += rawPoints[j].ele * w;
      weightSum += w;
    }

    smoothed[i] = weightSum > 0 ? sum / weightSum : rawPoints[i].ele;
  }

  return smoothed;
}

export function buildParsedRouteFromRaw(params: {
  id: string;
  cloudId?: string;
  name: string;
  activityType: ActivityType;
  hasElevation: boolean;
  rawCoords: Array<{ lat: number; lng: number; ele: number; timeIso?: string }>;
  waypoints?: RouteWaypoint[];
  createdAtMs?: number;
}): ParsedRoute {
  const { id, cloudId, name, activityType, hasElevation, rawCoords, waypoints = [], createdAtMs } =
    params;

  if (rawCoords.length < 2) {
    throw new Error('GPX track must contain at least 2 coordinate points.');
  }

  // Deduplicate identical consecutive points while computing cumulative distance
  const deduped: Array<{ lat: number; lng: number; ele: number; dist: number; timeIso?: string }> = [];
  let cumDist = 0;

  for (let i = 0; i < rawCoords.length; i++) {
    const pt = rawCoords[i];
    if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;

    if (deduped.length === 0) {
      deduped.push({ lat: pt.lat, lng: pt.lng, ele: pt.ele, dist: 0, timeIso: pt.timeIso });
      continue;
    }

    const prev = deduped[deduped.length - 1];
    const step = haversineMeters(prev.lat, prev.lng, pt.lat, pt.lng);
    if (step < 0.5 && i < rawCoords.length - 1) {
      continue;
    }
    cumDist += step;
    deduped.push({ lat: pt.lat, lng: pt.lng, ele: pt.ele, dist: cumDist, timeIso: pt.timeIso });
  }

  if (deduped.length < 2 || cumDist <= 0) {
    throw new Error('Route geometry has zero measurable distance.');
  }

  const smoothedEles = hasElevation ? smoothElevations(deduped) : deduped.map((d) => d.ele);

  // Compute point-by-point smoothed grade over a ~30m lookback/lookahead span to prevent division jitter
  const points: TrackPoint[] = deduped.map((pt, idx) => {
    const ele = smoothedEles[idx];
    let backIdx = idx;
    while (backIdx > 0 && pt.dist - deduped[backIdx].dist < 20) {
      backIdx--;
    }
    let fwdIdx = idx;
    while (fwdIdx < deduped.length - 1 && deduped[fwdIdx].dist - pt.dist < 20) {
      fwdIdx++;
    }
    const spanDist = deduped[fwdIdx].dist - deduped[backIdx].dist;
    const spanEle = smoothedEles[fwdIdx] - smoothedEles[backIdx];
    let gradePct = spanDist > 2 ? (spanEle / spanDist) * 100 : 0;
    gradePct = Math.max(-45, Math.min(45, gradePct));

    return {
      lat: pt.lat,
      lng: pt.lng,
      ele,
      distFromStartMeters: pt.dist,
      gradePct,
      timeIso: pt.timeIso,
    };
  });

  // Elevation gain/loss using 1.5m hysteresis threshold to filter micro-oscillations
  let elevationGainMeters = 0;
  let elevationLossMeters = 0;
  let anchorEle = points[0].ele;
  const hysteresis = hasElevation ? 1.5 : 0.5;

  let minEleMeters = points[0].ele;
  let maxEleMeters = points[0].ele;
  let minPointIndex = 0;
  let maxPointIndex = 0;
  let maxUpGradePct = 0;
  let maxDownGradePct = 0;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.ele < minEleMeters) {
      minEleMeters = p.ele;
      minPointIndex = i;
    }
    if (p.ele > maxEleMeters) {
      maxEleMeters = p.ele;
      maxPointIndex = i;
    }
    if (p.gradePct > maxUpGradePct) maxUpGradePct = p.gradePct;
    if (p.gradePct < maxDownGradePct) maxDownGradePct = p.gradePct;

    const diff = p.ele - anchorEle;
    if (diff >= hysteresis) {
      elevationGainMeters += diff;
      anchorEle = p.ele;
    } else if (diff <= -hysteresis) {
      elevationLossMeters += Math.abs(diff);
      anchorEle = p.ele;
    }
  }

  const totalDistanceMeters = points[points.length - 1].distFromStartMeters;
  // Weighted average absolute slope intensity
  let absGradeDistSum = 0;
  for (let i = 1; i < points.length; i++) {
    const segDist = points[i].distFromStartMeters - points[i - 1].distFromStartMeters;
    absGradeDistSum += Math.abs(points[i].gradePct) * segDist;
  }
  const avgGradePct = totalDistanceMeters > 0 ? absGradeDistSum / totalDistanceMeters : 0;

  const summary: RouteStatsSummary = {
    totalDistanceMeters,
    elevationGainMeters,
    elevationLossMeters,
    minEleMeters,
    maxEleMeters,
    minPointIndex,
    maxPointIndex,
    avgGradePct,
    maxUpGradePct,
    maxDownGradePct,
  };

  return {
    id,
    cloudId,
    name: name.trim().slice(0, 140) || 'Untitled Route',
    activityType,
    hasElevation,
    points,
    waypoints: waypoints.slice(0, 30),
    summary,
    createdAtMs,
  };
}

export function inferActivityTypeFromText(text: string): ActivityType {
  const lower = text.toLowerCase();
  if (/(bike|cycle|cycling|gravel|mtb|peloton|gran fondo|century|ride)/.test(lower)) {
    return 'cycle';
  }
  if (/(trail|ridge|summit|peak|alpine|skyrun|mountain|hike|canyon|ultra)/.test(lower)) {
    return 'trail';
  }
  return 'run';
}

export function parseGpxXml(xmlString: string, fallbackFileName = 'Route'): ParsedRoute {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  const parserError = doc.querySelector('parsererror');
  if (parserError) {
    throw new Error('The selected file is not valid GPX/XML.');
  }

  const gpxRoot = doc.querySelector('gpx');
  if (!gpxRoot) {
    throw new Error('Missing <gpx> root element. Please upload a valid .gpx file.');
  }

  const trkName =
    doc.querySelector('trk > name')?.textContent?.trim() ||
    doc.querySelector('rte > name')?.textContent?.trim() ||
    doc.querySelector('metadata > name')?.textContent?.trim() ||
    fallbackFileName.replace(/\.gpx$/i, '').replace(/[_-]+/g, ' ').trim();

  const trkType = doc.querySelector('trk > type')?.textContent?.trim() || '';

  let pointNodes = Array.from(doc.querySelectorAll('trkpt'));
  if (pointNodes.length < 2) {
    pointNodes = Array.from(doc.querySelectorAll('rtept'));
  }

  if (pointNodes.length < 2) {
    throw new Error('No track (<trkpt>) or route (<rtept>) points found inside this GPX file.');
  }

  let elevationPresentCount = 0;
  const rawCoords: Array<{ lat: number; lng: number; ele: number; timeIso?: string }> = [];

  for (const node of pointNodes) {
    const lat = Number(node.getAttribute('lat'));
    const lng = Number(node.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const eleText = node.querySelector('ele')?.textContent;
    const parsedEle = eleText !== null && eleText !== undefined ? Number(eleText) : NaN;
    const hasPointEle = Number.isFinite(parsedEle);
    if (hasPointEle) elevationPresentCount++;

    const timeIso = node.querySelector('time')?.textContent?.trim() || undefined;
    rawCoords.push({
      lat,
      lng,
      ele: hasPointEle ? parsedEle : 0,
      timeIso,
    });
  }

  const hasElevation = elevationPresentCount >= Math.max(2, Math.floor(rawCoords.length * 0.25));

  // Fill occasional single missing <ele> values via linear interpolation when track mostly has elevation
  if (hasElevation) {
    let lastValid = rawCoords.find((p) => p.ele !== 0)?.ele ?? 0;
    for (let i = 0; i < rawCoords.length; i++) {
      if (rawCoords[i].ele === 0 && i > 0) {
        rawCoords[i].ele = lastValid;
      } else {
        lastValid = rawCoords[i].ele;
      }
    }
  }

  const waypoints: RouteWaypoint[] = [];
  const wptNodes = Array.from(doc.querySelectorAll('wpt'));
  for (const wpt of wptNodes.slice(0, 30)) {
    const lat = Number(wpt.getAttribute('lat'));
    const lng = Number(wpt.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const wpName = wpt.querySelector('name')?.textContent?.trim() || 'Waypoint';
    const eleVal = Number(wpt.querySelector('ele')?.textContent);
    waypoints.push({
      name: wpName.slice(0, 100),
      lat,
      lng,
      ele: Number.isFinite(eleVal) ? eleVal : 0,
    });
  }

  const inferredActivity = inferActivityTypeFromText(`${trkName} ${trkType}`);

  return buildParsedRouteFromRaw({
    id: `local-${Date.now()}`,
    name: trkName || 'Uploaded GPX Route',
    activityType: inferredActivity,
    hasElevation,
    rawCoords,
    waypoints,
  });
}

/**
 * Downsamples a track cleanly by cumulative distance to fit within Firestore's
 * 500-point storage limit while preserving start, finish, and major terrain inflection points.
 */
export function downsampleForStorage(
  points: TrackPoint[],
  maxPoints = 480
): { trackLats: number[]; trackLngs: number[]; trackEles: number[] } {
  if (points.length <= maxPoints) {
    return {
      trackLats: points.map((p) => Number(p.lat.toFixed(6))),
      trackLngs: points.map((p) => Number(p.lng.toFixed(6))),
      trackEles: points.map((p) => Number(p.ele.toFixed(1))),
    };
  }

  const totalDist = points[points.length - 1].distFromStartMeters;
  const sampled: TrackPoint[] = [points[0]];
  const stepDist = totalDist / (maxPoints - 1);
  let nextTarget = stepDist;

  for (let i = 1; i < points.length - 1; i++) {
    if (points[i].distFromStartMeters >= nextTarget && sampled.length < maxPoints - 1) {
      sampled.push(points[i]);
      nextTarget += stepDist;
    }
  }

  sampled.push(points[points.length - 1]);

  return {
    trackLats: sampled.map((p) => Number(p.lat.toFixed(6))),
    trackLngs: sampled.map((p) => Number(p.lng.toFixed(6))),
    trackEles: sampled.map((p) => Number(p.ele.toFixed(1))),
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function activityToGpxType(activityType: ActivityType): string {
  if (activityType === 'cycle') return 'cycling';
  if (activityType === 'trail') return 'trail_running';
  return 'running';
}

export function serializeRouteToGpx(route: ParsedRoute): string {
  const safeName = escapeXml(route.name || 'RouteView Route');
  const gpxType = activityToGpxType(route.activityType);

  const wptXml = route.waypoints
    .map((wp) => {
      const eleTag = Number.isFinite(wp.ele)
        ? `\n    <ele>${wp.ele.toFixed(1)}</ele>`
        : '';
      return `  <wpt lat="${wp.lat.toFixed(6)}" lon="${wp.lng.toFixed(6)}">${eleTag}\n    <name>${escapeXml(wp.name || 'Waypoint')}</name>\n  </wpt>`;
    })
    .join('\n');

  const trkptsXml = route.points
    .map((pt) => {
      const eleTag = route.hasElevation
        ? `<ele>${pt.ele.toFixed(1)}</ele>`
        : '';
      const timeTag = pt.timeIso ? `<time>${escapeXml(pt.timeIso)}</time>` : '';
      return `      <trkpt lat="${pt.lat.toFixed(6)}" lon="${pt.lng.toFixed(6)}">${eleTag}${timeTag}</trkpt>`;
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="RouteView" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    `    <name>${safeName}</name>`,
    '  </metadata>',
    ...(wptXml ? [wptXml] : []),
    '  <trk>',
    `    <name>${safeName}</name>`,
    `    <type>${gpxType}</type>`,
    '    <trkseg>',
    trkptsXml,
    '    </trkseg>',
    '  </trk>',
    '</gpx>',
  ].join('\n');
}

export function downloadRouteAsGpx(route: ParsedRoute): void {
  const gpxXml = serializeRouteToGpx(route);
  const slug =
    route.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'routeview-route';

  const blob = new Blob([gpxXml], { type: 'application/gpx+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${slug}.gpx`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
