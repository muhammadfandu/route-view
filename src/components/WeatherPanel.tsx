import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CloudRain,
  CloudSun,
  Droplets,
  RefreshCw,
  Sun,
  Sunrise,
  Sunset,
  Wind,
} from 'lucide-react';
import { haversineMeters } from '../lib/gpxParser';
import type {
  ParsedRoute,
  RouteWeatherResponse,
  UnitSystem,
} from '../types/route';

interface WeatherPanelProps {
  route: ParsedRoute;
  unitSystem: UnitSystem;
}

function formatWindCardinal(cardinal?: string): string {
  if (!cardinal) return '';
  return cardinal
    .replace(/_/g, ' ')
    .replace(/\bNORTH\b/g, 'N')
    .replace(/\bSOUTH\b/g, 'S')
    .replace(/\bEAST\b/g, 'E')
    .replace(/\bWEST\b/g, 'W')
    .replace(/\s+/g, '');
}

function formatShortHour(hours?: number): string {
  if (typeof hours !== 'number') return '--';
  const suffix = hours >= 12 ? 'p' : 'a';
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${h12}${suffix}`;
}

function formatClockFromIso(iso?: string, timeZone?: string | null): string {
  if (!iso) return '--';
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timeZone || undefined,
    }).format(new Date(iso));
  } catch {
    return '--';
  }
}

function formatDayName(displayDate?: { year?: number; month?: number; day?: number }): string {
  if (!displayDate?.year || !displayDate?.month || !displayDate?.day) return '--';
  const dt = new Date(displayDate.year, displayDate.month - 1, displayDate.day);
  return dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export const WeatherPanel: React.FC<WeatherPanelProps> = ({ route, unitSystem }) => {
  const [targetPoint, setTargetPoint] = useState<'start' | 'summit'>('start');
  const [forecastTab, setForecastTab] = useState<'hourly' | 'daily'>('hourly');
  const [weather, setWeather] = useState<RouteWeatherResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const startPt = route.points[0];
  const summitPt = route.points[route.summary.maxPointIndex] || startPt;

  const hasDistinctSummit = useMemo(() => {
    if (!startPt || !summitPt || !route.hasElevation) return false;
    return haversineMeters(startPt.lat, startPt.lng, summitPt.lat, summitPt.lng) > 1500;
  }, [startPt, summitPt, route.hasElevation]);

  useEffect(() => {
    setTargetPoint('start');
  }, [route.id]);

  const activeCoord = targetPoint === 'summit' && hasDistinctSummit ? summitPt : startPt;
  const unitsParam = unitSystem === 'imperial' ? 'IMPERIAL' : 'METRIC';

  const fetchWeather = useCallback(async () => {
    if (!activeCoord) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        lat: activeCoord.lat.toFixed(5),
        lng: activeCoord.lng.toFixed(5),
        units: unitsParam,
      });
      const res = await fetch(`/api/weather?${params.toString()}`);
      const payload = await res.json().catch(() => ({}));

      if (res.status === 429 || payload?.error === 'RESOURCE_EXHAUSTED' || payload?.status === 'RESOURCE_EXHAUSTED') {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        setError('Weather forecast unavailable because the Maps API quota has been reached.');
        return;
      }

      if (!res.ok) {
        setError(payload?.message || 'Unable to load route weather forecast.');
        return;
      }

      setWeather(payload as RouteWeatherResponse);
    } catch {
      setError('Network error while retrieving route weather forecast.');
    } finally {
      setLoading(false);
    }
  }, [activeCoord.lat, activeCoord.lng, unitsParam]);

  useEffect(() => {
    void fetchWeather();
  }, [fetchWeather, retryCount]);

  const tempUnitLabel = unitsParam === 'IMPERIAL' ? '°F' : '°C';
  const windUnitLabel = unitsParam === 'IMPERIAL' ? 'mph' : 'km/h';
  const current = weather?.current;
  const todaySun = weather?.forecastDays?.[0]?.sunEvents;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Route Weather Forecast
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {targetPoint === 'summit' && hasDistinctSummit
              ? `Summit coordinates (${activeCoord.lat.toFixed(3)}, ${activeCoord.lng.toFixed(3)})`
              : `Route start (${activeCoord.lat.toFixed(3)}, ${activeCoord.lng.toFixed(3)})`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {hasDistinctSummit && (
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setTargetPoint('start')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  targetPoint === 'start'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Start
              </button>
              <button
                type="button"
                onClick={() => setTargetPoint('summit')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  targetPoint === 'summit'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Summit
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setRetryCount((c) => c + 1)}
            disabled={loading}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
            title="Refresh weather forecast"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading && !weather ? (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3 animate-pulse">
          <div className="flex items-center justify-between">
            <div className="h-8 w-24 rounded bg-slate-200 dark:bg-slate-800" />
            <div className="h-5 w-32 rounded bg-slate-200 dark:bg-slate-800" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="h-10 rounded bg-slate-100 dark:bg-slate-800/70" />
            <div className="h-10 rounded bg-slate-100 dark:bg-slate-800/70" />
            <div className="h-10 rounded bg-slate-100 dark:bg-slate-800/70" />
          </div>
        </div>
      ) : error ? (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 flex items-center justify-between gap-3">
          <p className="text-xs text-slate-600 dark:text-slate-400">{error}</p>
          <button
            type="button"
            onClick={() => setRetryCount((c) => c + 1)}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            Retry
          </button>
        </div>
      ) : current ? (
        <div className="space-y-3">
          {/* Current Weather Summary */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {current.weatherCondition?.iconBaseUri ? (
                  <img
                    src={`${current.weatherCondition.iconBaseUri}.svg`}
                    alt={current.weatherCondition.description?.text || 'Weather'}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 object-contain"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                ) : (
                  <CloudSun className="w-9 h-9 text-amber-500" />
                )}
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {typeof current.temperature?.degrees === 'number'
                        ? `${Math.round(current.temperature.degrees)}${tempUnitLabel}`
                        : '--'}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      Feels{' '}
                      {typeof current.feelsLikeTemperature?.degrees === 'number'
                        ? `${Math.round(current.feelsLikeTemperature.degrees)}${tempUnitLabel}`
                        : '--'}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {current.weatherCondition?.description?.text || 'Current Conditions'}
                  </p>
                </div>
              </div>

              {todaySun && (
                <div className="text-right text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums space-y-0.5">
                  <div className="flex items-center justify-end gap-1">
                    <Sunrise className="w-3.5 h-3.5 text-amber-500" />
                    <span>{formatClockFromIso(todaySun.sunriseTime, weather?.timeZone?.id)}</span>
                  </div>
                  <div className="flex items-center justify-end gap-1">
                    <Sunset className="w-3.5 h-3.5 text-orange-500" />
                    <span>{formatClockFromIso(todaySun.sunsetTime, weather?.timeZone?.id)}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-4 gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800 text-xs">
              <div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Wind className="w-3 h-3" /> Wind
                </span>
                <p className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {typeof current.wind?.speed?.value === 'number'
                    ? `${Math.round(current.wind.speed.value)} ${windUnitLabel}`
                    : '--'}{' '}
                  <span className="text-[10px] text-slate-500">
                    {formatWindCardinal(current.wind?.direction?.cardinal)}
                  </span>
                </p>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <CloudRain className="w-3 h-3" /> Precip
                </span>
                <p className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {typeof current.precipitation?.probability?.percent === 'number'
                    ? `${current.precipitation.probability.percent}%`
                    : '0%'}
                </p>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Droplets className="w-3 h-3" /> Humidity
                </span>
                <p className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {typeof current.relativeHumidity === 'number'
                    ? `${current.relativeHumidity}%`
                    : '--'}
                </p>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Sun className="w-3 h-3" /> UV Index
                </span>
                <p className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                  {typeof current.uvIndex === 'number' ? current.uvIndex : '--'}
                </p>
              </div>
            </div>
          </div>

          {/* Hourly / 5-Day Forecast Switcher */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setForecastTab('hourly')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  forecastTab === 'hourly'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Next 12 Hours
              </button>
              <button
                type="button"
                onClick={() => setForecastTab('daily')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  forecastTab === 'daily'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                5-Day Outlook
              </button>
            </div>
          </div>

          {forecastTab === 'hourly' ? (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {(weather?.forecastHours || []).slice(0, 12).map((hr, idx) => (
                <div
                  key={idx}
                  className="min-w-[68px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-2.5 py-2 text-center space-y-1 shrink-0"
                >
                  <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {formatShortHour(hr.displayDateTime?.hours)}
                  </p>
                  {hr.weatherCondition?.iconBaseUri ? (
                    <img
                      src={`${hr.weatherCondition.iconBaseUri}.svg`}
                      alt={hr.weatherCondition.description?.text || ''}
                      referrerPolicy="no-referrer"
                      className="w-6 h-6 mx-auto object-contain"
                    />
                  ) : (
                    <CloudSun className="w-5 h-5 mx-auto text-slate-400" />
                  )}
                  <p className="text-xs font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {typeof hr.temperature?.degrees === 'number'
                      ? `${Math.round(hr.temperature.degrees)}°`
                      : '--'}
                  </p>
                  <p className="text-[10px] font-mono tabular-nums text-sky-600 dark:text-sky-400">
                    {hr.precipitation?.probability?.percent ?? 0}% rain
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {(weather?.forecastDays || []).slice(0, 5).map((day, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between px-3 py-2 bg-white dark:bg-slate-900/60 text-xs"
                >
                  <span className="font-medium text-slate-800 dark:text-slate-200 w-28 truncate">
                    {idx === 0 ? 'Today' : formatDayName(day.displayDate)}
                  </span>
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {day.daytimeForecast?.weatherCondition?.iconBaseUri && (
                      <img
                        src={`${day.daytimeForecast.weatherCondition.iconBaseUri}.svg`}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="w-5 h-5 shrink-0"
                      />
                    )}
                    <span className="text-slate-600 dark:text-slate-400 truncate">
                      {day.daytimeForecast?.weatherCondition?.description?.text || '--'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                    <span className="text-[11px] text-sky-600 dark:text-sky-400">
                      {day.daytimeForecast?.precipitation?.probability?.percent ?? 0}%
                    </span>
                    <span className="text-slate-900 dark:text-slate-100 font-medium">
                      {typeof day.maxTemperature?.degrees === 'number'
                        ? `${Math.round(day.maxTemperature.degrees)}°`
                        : '--'}{' '}
                      <span className="text-slate-400 font-normal">
                        /{' '}
                        {typeof day.minTemperature?.degrees === 'number'
                          ? `${Math.round(day.minTemperature.degrees)}°`
                          : '--'}
                      </span>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
};
