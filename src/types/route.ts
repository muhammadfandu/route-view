export type ActivityType = 'run' | 'trail' | 'cycle';
export type UnitSystem = 'metric' | 'imperial';
export type MapLayerType = 'hybrid' | 'terrain' | 'roadmap' | '3d';
export type ThemeMode = 'light' | 'dark';

export interface TrackPoint {
  lat: number;
  lng: number;
  ele: number;
  distFromStartMeters: number;
  gradePct: number;
  timeIso?: string;
}

export interface RouteWaypoint {
  name: string;
  lat: number;
  lng: number;
  ele: number;
}

export interface RouteStatsSummary {
  totalDistanceMeters: number;
  elevationGainMeters: number;
  elevationLossMeters: number;
  minEleMeters: number;
  maxEleMeters: number;
  minPointIndex: number;
  maxPointIndex: number;
  avgGradePct: number;
  maxUpGradePct: number;
  maxDownGradePct: number;
}

export interface ParsedRoute {
  id: string;
  cloudId?: string;
  shareId?: string;
  isSharedView?: boolean;
  sharedByUid?: string;
  name: string;
  activityType: ActivityType;
  hasElevation: boolean;
  points: TrackPoint[];
  waypoints: RouteWaypoint[];
  summary: RouteStatsSummary;
  createdAtMs?: number;
}

export interface GradientBucket {
  id: string;
  label: string;
  rangeLabel: string;
  distanceMeters: number;
  percentage: number;
  color: string;
}

export interface RouteSegment {
  index: number;
  label: string;
  startDistMeters: number;
  endDistMeters: number;
  distanceMeters: number;
  startIndex: number;
  endIndex: number;
  elevationGainMeters: number;
  elevationLossMeters: number;
  avgGradePct: number;
  maxGradePct: number;
  estimatedSeconds: number;
}

export interface SavedRouteDoc {
  id: string;
  ownerId: string;
  name: string;
  activityType: ActivityType;
  totalDistanceMeters: number;
  elevationGainMeters: number;
  elevationLossMeters: number;
  minEleMeters: number;
  maxEleMeters: number;
  startLat: number;
  startLng: number;
  trackLats: number[];
  trackLngs: number[];
  trackEles: number[];
  waypoints: RouteWaypoint[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface WeatherTemp {
  degrees: number;
  unit: string;
}

export interface WeatherCondition {
  iconBaseUri?: string;
  description?: { text?: string };
  type?: string;
}

export interface WeatherWind {
  direction?: { degrees?: number; cardinal?: string };
  speed?: { value?: number; unit?: string };
  gust?: { value?: number; unit?: string };
}

export interface WeatherPrecipitation {
  probability?: { percent?: number; type?: string };
  qpf?: { quantity?: number; unit?: string };
}

export interface CurrentWeatherData {
  currentTime?: string;
  isDaytime?: boolean;
  weatherCondition?: WeatherCondition;
  temperature?: WeatherTemp;
  feelsLikeTemperature?: WeatherTemp;
  relativeHumidity?: number;
  uvIndex?: number;
  precipitation?: WeatherPrecipitation;
  wind?: WeatherWind;
  visibility?: { distance?: number; unit?: string };
  cloudCover?: number;
}

export interface HourlyWeatherItem {
  interval?: { startTime?: string; endTime?: string };
  displayDateTime?: { hours?: number; day?: number; month?: number };
  weatherCondition?: WeatherCondition;
  temperature?: WeatherTemp;
  precipitation?: WeatherPrecipitation;
  wind?: WeatherWind;
}

export interface DailyWeatherItem {
  displayDate?: { year?: number; month?: number; day?: number };
  daytimeForecast?: {
    weatherCondition?: WeatherCondition;
    precipitation?: WeatherPrecipitation;
    wind?: WeatherWind;
    uvIndex?: number;
  };
  maxTemperature?: WeatherTemp;
  minTemperature?: WeatherTemp;
  sunEvents?: { sunriseTime?: string; sunsetTime?: string };
}

export interface RouteWeatherResponse {
  current: CurrentWeatherData;
  forecastHours: HourlyWeatherItem[];
  forecastDays: DailyWeatherItem[];
  timeZone?: { id?: string } | null;
  unitsSystem: 'METRIC' | 'IMPERIAL';
}
