import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAPS_SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';

function getMapsApiKey(): string {
  return (
    process.env.GOOGLE_MAPS_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Google Maps Platform Weather API Proxy (prevents CORS & protects API key)
  app.get('/api/weather', async (req, res) => {
    const apiKey = getMapsApiKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'MISSING_API_KEY',
        message: 'Google Maps API key is not configured on the server.',
      });
      return;
    }

    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const unitsSystem = req.query.units === 'IMPERIAL' ? 'IMPERIAL' : 'METRIC';

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({
        error: 'INVALID_COORDINATES',
        message: 'Valid latitude and longitude parameters are required.',
      });
      return;
    }

    const headers = {
      'X-Goog-Maps-Solution-ID': MAPS_SOLUTION_ID,
    };

    const currentUrl = new URL('https://weather.googleapis.com/v1/currentConditions:lookup');
    currentUrl.searchParams.set('key', apiKey);
    currentUrl.searchParams.set('location.latitude', lat.toFixed(6));
    currentUrl.searchParams.set('location.longitude', lng.toFixed(6));
    currentUrl.searchParams.set('unitsSystem', unitsSystem);

    const hourlyUrl = new URL('https://weather.googleapis.com/v1/forecast/hours:lookup');
    hourlyUrl.searchParams.set('key', apiKey);
    hourlyUrl.searchParams.set('location.latitude', lat.toFixed(6));
    hourlyUrl.searchParams.set('location.longitude', lng.toFixed(6));
    hourlyUrl.searchParams.set('hours', '12');
    hourlyUrl.searchParams.set('pageSize', '12');
    hourlyUrl.searchParams.set('unitsSystem', unitsSystem);

    const dailyUrl = new URL('https://weather.googleapis.com/v1/forecast/days:lookup');
    dailyUrl.searchParams.set('key', apiKey);
    dailyUrl.searchParams.set('location.latitude', lat.toFixed(6));
    dailyUrl.searchParams.set('location.longitude', lng.toFixed(6));
    dailyUrl.searchParams.set('days', '5');
    dailyUrl.searchParams.set('pageSize', '5');
    dailyUrl.searchParams.set('unitsSystem', unitsSystem);

    try {
      const [currentRes, hourlyRes, dailyRes] = await Promise.all([
        fetch(currentUrl.toString(), { headers }),
        fetch(hourlyUrl.toString(), { headers }),
        fetch(dailyUrl.toString(), { headers }),
      ]);

      const responses = [currentRes, hourlyRes, dailyRes];
      for (const r of responses) {
        if (r.status === 429) {
          const payload = await r.json().catch(() => ({}));
          res.status(429).json({
            error: 'RESOURCE_EXHAUSTED',
            status: 'RESOURCE_EXHAUSTED',
            message: payload?.error?.message || 'Google Maps Platform Weather API quota exceeded.',
          });
          return;
        }
      }

      if (!currentRes.ok) {
        const errPayload = await currentRes.json().catch(() => ({}));
        const status = errPayload?.error?.status;
        if (status === 'RESOURCE_EXHAUSTED') {
          res.status(429).json({
            error: 'RESOURCE_EXHAUSTED',
            status: 'RESOURCE_EXHAUSTED',
            message: errPayload?.error?.message || 'Quota exceeded.',
          });
          return;
        }
        res.status(currentRes.status).json({
          error: status || 'WEATHER_UNAVAILABLE',
          message:
            errPayload?.error?.message ||
            'Weather forecast could not be retrieved for this route location.',
        });
        return;
      }

      const [current, hourly, daily] = await Promise.all([
        currentRes.json(),
        hourlyRes.ok ? hourlyRes.json() : Promise.resolve({ forecastHours: [] }),
        dailyRes.ok ? dailyRes.json() : Promise.resolve({ forecastDays: [] }),
      ]);

      res.json({
        current,
        forecastHours: Array.isArray(hourly.forecastHours) ? hourly.forecastHours : [],
        forecastDays: Array.isArray(daily.forecastDays) ? daily.forecastDays : [],
        timeZone: current.timeZone || daily.timeZone || hourly.timeZone || null,
        unitsSystem,
      });
    } catch (error) {
      console.error('Weather proxy error:', error);
      res.status(502).json({
        error: 'WEATHER_PROXY_FAILED',
        message: 'Unable to reach weather forecast service.',
      });
    }
  });

  // Google Maps Platform Elevation API Proxy (fallback when GPX file lacks <ele> tags)
  app.post('/api/elevation', async (req, res) => {
    const apiKey = getMapsApiKey();
    if (!apiKey) {
      res.status(503).json({
        error: 'MISSING_API_KEY',
        message: 'Google Maps API key is not configured.',
      });
      return;
    }

    const points = req.body?.points;
    if (!Array.isArray(points) || points.length < 2) {
      res.status(400).json({
        error: 'INVALID_POINTS',
        message: 'At least two coordinates are required for elevation sampling.',
      });
      return;
    }

    // Elevation API supports up to 512 coordinates and URL length <= 16,384 chars
    const maxInputPoints = 200;
    const step = Math.max(1, Math.floor(points.length / maxInputPoints));
    const sampledInput: Array<{ lat: number; lng: number }> = [];
    for (let i = 0; i < points.length; i += step) {
      const p = points[i];
      if (typeof p?.lat === 'number' && typeof p?.lng === 'number') {
        sampledInput.push({ lat: p.lat, lng: p.lng });
      }
    }
    const last = points[points.length - 1];
    if (
      typeof last?.lat === 'number' &&
      typeof last?.lng === 'number' &&
      (sampledInput.length === 0 ||
        sampledInput[sampledInput.length - 1].lat !== last.lat ||
        sampledInput[sampledInput.length - 1].lng !== last.lng)
    ) {
      sampledInput.push({ lat: last.lat, lng: last.lng });
    }

    if (sampledInput.length < 2) {
      res.status(400).json({ error: 'INVALID_POINTS', message: 'Invalid coordinate list.' });
      return;
    }

    const samplesCount = Math.min(250, Math.max(sampledInput.length, 40));
    const pathParam = sampledInput.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
    const url = new URL('https://maps.googleapis.com/maps/api/elevation/json');
    url.searchParams.set('path', pathParam);
    url.searchParams.set('samples', String(samplesCount));
    url.searchParams.set('key', apiKey);
    url.searchParams.set('solution_id', MAPS_SOLUTION_ID);

    try {
      const response = await fetch(url.toString(), {
        headers: { 'X-Goog-Maps-Solution-ID': MAPS_SOLUTION_ID },
      });

      if (response.status === 429) {
        res.status(429).json({
          error: 'RESOURCE_EXHAUSTED',
          status: 'RESOURCE_EXHAUSTED',
          message: 'Elevation API quota exceeded.',
        });
        return;
      }

      const data = await response.json();
      if (data.status === 'OVER_QUERY_LIMIT' || data.status === 'OVER_DAILY_LIMIT') {
        res.status(429).json({
          error: 'RESOURCE_EXHAUSTED',
          status: 'RESOURCE_EXHAUSTED',
          message: data.error_message || 'Elevation API quota exceeded.',
        });
        return;
      }

      if (data.status !== 'OK' || !Array.isArray(data.results)) {
        res.status(502).json({
          error: data.status || 'ELEVATION_FAILED',
          message: data.error_message || 'Unable to fetch elevation profile.',
        });
        return;
      }

      res.json({ results: data.results });
    } catch (error) {
      console.error('Elevation proxy error:', error);
      res.status(502).json({
        error: 'ELEVATION_PROXY_FAILED',
        message: 'Failed to contact elevation service.',
      });
    }
  });

  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RouteView server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
