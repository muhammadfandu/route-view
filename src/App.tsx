import React, { useCallback, useEffect, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { FolderOpen, Loader2, Moon, Sun, Upload, User as UserIcon } from 'lucide-react';
import { LibraryDrawer } from './components/LibraryDrawer';
import { RouteAnalyticsPanel } from './components/RouteAnalyticsPanel';
import { RouteMap } from './components/RouteMap';
import { UploadDropzone } from './components/UploadDropzone';
import {
  auth,
  createSharedRoute,
  deleteSavedRoute,
  deleteSharedRoute,
  fetchSavedRoutes,
  getSharedRoute,
  hydrateSavedRoute,
  saveRouteToLibrary,
  signInWithGoogle,
  signOutUser,
  updateSavedRouteMeta,
} from './lib/firebase';
import { buildParsedRouteFromRaw, parseGpxXml } from './lib/gpxParser';
import { DEFAULT_PACE_BY_ACTIVITY, type PaceConfig } from './lib/routeMath';
import type {
  ActivityType,
  MapLayerType,
  ParsedRoute,
  RouteSegment,
  SavedRouteDoc,
  ThemeMode,
  UnitSystem,
} from './types/route';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '') as string;

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('routeview_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [unitSystem, setUnitSystem] = useState<UnitSystem>(() => {
    const saved = localStorage.getItem('routeview_units');
    return saved === 'imperial' ? 'imperial' : 'metric';
  });
  const [mapLayer, setMapLayer] = useState<MapLayerType>('hybrid');

  const [activeRoute, setActiveRoute] = useState<ParsedRoute | null>(null);
  const [paceConfig, setPaceConfig] = useState<PaceConfig>(DEFAULT_PACE_BY_ACTIVITY.run);
  const [hoveredPointIndex, setHoveredPointIndex] = useState<number | null>(null);
  const [selectedSegment, setSelectedSegment] = useState<RouteSegment | null>(null);
  const [hoveredSegment, setHoveredSegment] = useState<RouteSegment | null>(null);

  const [isParsingGpx, setIsParsingGpx] = useState(false);
  const [isEnrichingElevation, setIsEnrichingElevation] = useState(false);
  const [gpxError, setGpxError] = useState<string | null>(null);

  // Google Maps Platform Quota Defense state
  const [quotaExceeded, setQuotaExceeded] = useState(false);

  // Firebase Auth & Cloud Library state
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [savedRoutes, setSavedRoutes] = useState<SavedRouteDoc[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [isSavingCloud, setIsSavingCloud] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [isLoadingSharedRoute, setIsLoadingSharedRoute] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get('share'));
  });
  const [isSharingRoute, setIsSharingRoute] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('routeview_theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('routeview_units', unitSystem);
  }, [unitSystem]);

  // Listen for Tier 1 / Tier 2 Google Maps Platform quota events
  useEffect(() => {
    const onQuotaExceeded = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Auth subscription & initial library load
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const refreshSavedRoutes = useCallback(async () => {
    if (!authReady || !user) {
      setSavedRoutes([]);
      return;
    }
    setLoadingLibrary(true);
    try {
      const items = await fetchSavedRoutes();
      setSavedRoutes(items);
    } catch (err) {
      console.error('Failed to fetch saved routes:', err);
    } finally {
      setLoadingLibrary(false);
    }
  }, [authReady, user]);

  useEffect(() => {
    void refreshSavedRoutes();
  }, [refreshSavedRoutes]);

  // Load shared route if URL includes ?share=<shareId>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareId = params.get('share')?.trim();
    if (!shareId) {
      setIsLoadingSharedRoute(false);
      return;
    }

    let cancelled = false;
    setIsLoadingSharedRoute(true);
    setGpxError(null);

    void (async () => {
      try {
        const shared = await getSharedRoute(shareId);
        if (cancelled) return;
        if (!shared) {
          setGpxError('This shared route link is invalid or has been revoked by its owner.');
          window.history.replaceState(null, '', window.location.pathname);
        } else {
          setActiveRoute(shared);
          setPaceConfig(DEFAULT_PACE_BY_ACTIVITY[shared.activityType]);
        }
      } catch (err) {
        if (!cancelled) {
          setGpxError(
            err instanceof Error ? err.message : 'Unable to load the shared route.'
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingSharedRoute(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const enrichMissingElevation = useCallback(async (route: ParsedRoute) => {
    setIsEnrichingElevation(true);
    try {
      const res = await fetch('/api/elevation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          points: route.points.map((p) => ({ lat: p.lat, lng: p.lng })),
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (
        res.status === 429 ||
        payload?.error === 'RESOURCE_EXHAUSTED' ||
        payload?.status === 'RESOURCE_EXHAUSTED'
      ) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        return;
      }

      if (!res.ok || !Array.isArray(payload.results) || payload.results.length < 2) {
        return;
      }

      const rawCoords = payload.results.map(
        (r: { location: { lat: number; lng: number }; elevation: number }) => ({
          lat: r.location.lat,
          lng: r.location.lng,
          ele: r.elevation,
        })
      );

      const enriched = buildParsedRouteFromRaw({
        id: route.id,
        cloudId: route.cloudId,
        name: route.name,
        activityType: route.activityType,
        hasElevation: true,
        rawCoords,
        waypoints: route.waypoints,
        createdAtMs: route.createdAtMs,
      });

      setActiveRoute((curr) => (curr && curr.id === route.id ? enriched : curr));
    } catch (err) {
      console.error('Elevation enrichment error:', err);
    } finally {
      setIsEnrichingElevation(false);
    }
  }, []);

  const clearShareQueryParam = useCallback(() => {
    if (window.location.search.includes('share=')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  const handleFileSelected = useCallback(
    async (file: File) => {
      clearShareQueryParam();
      setIsParsingGpx(true);
      setGpxError(null);
      setSaveFeedback(null);
      setShareFeedback(null);
      setSelectedSegment(null);
      setHoveredSegment(null);
      setHoveredPointIndex(null);

      try {
        const text = await file.text();
        const parsed = parseGpxXml(text, file.name);
        setActiveRoute(parsed);
        setPaceConfig(DEFAULT_PACE_BY_ACTIVITY[parsed.activityType]);

        if (!parsed.hasElevation) {
          void enrichMissingElevation(parsed);
        }
      } catch (err) {
        setGpxError(
          err instanceof Error ? err.message : 'Unable to parse the selected GPX file.'
        );
      } finally {
        setIsParsingGpx(false);
      }
    },
    [clearShareQueryParam, enrichMissingElevation]
  );

  const handleSignIn = useCallback(async () => {
    try {
      await signInWithGoogle();
    } catch (err) {
      console.error('Google Sign-In failed:', err);
    }
  }, []);

  const handleSelectSavedRoute = useCallback(
    (docItem: SavedRouteDoc) => {
      clearShareQueryParam();
      const hydrated = hydrateSavedRoute(docItem);
      setActiveRoute(hydrated);
      setPaceConfig(DEFAULT_PACE_BY_ACTIVITY[hydrated.activityType]);
      setSelectedSegment(null);
      setHoveredSegment(null);
      setHoveredPointIndex(null);
      setSaveFeedback(null);
      setShareFeedback(null);
      setGpxError(null);
    },
    [clearShareQueryParam]
  );

  const handleCloseRoute = useCallback(() => {
    clearShareQueryParam();
    setActiveRoute(null);
    setSelectedSegment(null);
    setHoveredSegment(null);
    setHoveredPointIndex(null);
    setSaveFeedback(null);
    setShareFeedback(null);
    setGpxError(null);
  }, [clearShareQueryParam]);

  const handleSaveToCloud = useCallback(async () => {
    if (!activeRoute) return;
    if (!user) {
      try {
        await signInWithGoogle();
      } catch {
        setSaveFeedback('Sign in with Google to save routes to your library.');
        return;
      }
    }

    setIsSavingCloud(true);
    setSaveFeedback(null);
    try {
      const savedId = await saveRouteToLibrary(activeRoute);
      setActiveRoute((prev) => (prev ? { ...prev, cloudId: savedId } : prev));
      setSaveFeedback('Route saved to your personal cloud library.');
      await refreshSavedRoutes();
    } catch (err) {
      setSaveFeedback(
        err instanceof Error ? err.message : 'Failed to save route to cloud library.'
      );
    } finally {
      setIsSavingCloud(false);
    }
  }, [activeRoute, user, refreshSavedRoutes]);

  const handleShareRoute = useCallback(async () => {
    if (!activeRoute) return;
    setShareFeedback(null);

    if (activeRoute.shareId) {
      const url = `${window.location.origin}/?share=${activeRoute.shareId}`;
      try {
        await navigator.clipboard.writeText(url);
        setShareFeedback('Share link copied to clipboard.');
      } catch {
        setShareFeedback('Share link ready to copy below.');
      }
      return;
    }

    if (!user) {
      try {
        await signInWithGoogle();
      } catch {
        setShareFeedback('Sign in with Google to generate a shareable route link.');
        return;
      }
    }

    setIsSharingRoute(true);
    try {
      const shareId = await createSharedRoute(activeRoute);
      const ownerUid = auth.currentUser?.uid;
      setActiveRoute((prev) =>
        prev
          ? {
              ...prev,
              shareId,
              sharedByUid: ownerUid,
            }
          : prev
      );
      const url = `${window.location.origin}/?share=${shareId}`;
      try {
        await navigator.clipboard.writeText(url);
        setShareFeedback('Share link created and copied to clipboard.');
      } catch {
        setShareFeedback('Share link created — copy the URL below.');
      }
    } catch (err) {
      setShareFeedback(
        err instanceof Error ? err.message : 'Failed to create shareable link.'
      );
    } finally {
      setIsSharingRoute(false);
    }
  }, [activeRoute, user]);

  const handleRevokeShare = useCallback(async () => {
    if (!activeRoute?.shareId) return;
    setIsSharingRoute(true);
    setShareFeedback(null);
    try {
      await deleteSharedRoute(activeRoute.shareId);
      clearShareQueryParam();
      setActiveRoute((prev) =>
        prev
          ? {
              ...prev,
              shareId: undefined,
              sharedByUid: undefined,
              isSharedView: false,
            }
          : prev
      );
      setShareFeedback('Share link revoked.');
    } catch (err) {
      setShareFeedback(
        err instanceof Error ? err.message : 'Unable to revoke share link.'
      );
    } finally {
      setIsSharingRoute(false);
    }
  }, [activeRoute?.shareId, clearShareQueryParam]);

  const handleChangeActivityType = useCallback(
    async (nextType: ActivityType) => {
      setActiveRoute((prev) =>
        prev
          ? {
              ...prev,
              activityType: nextType,
              shareId: prev.isSharedView ? prev.shareId : undefined,
            }
          : prev
      );
      setPaceConfig(DEFAULT_PACE_BY_ACTIVITY[nextType]);
      if (activeRoute?.cloudId && user) {
        try {
          await updateSavedRouteMeta(activeRoute.cloudId, activeRoute.name, nextType);
          void refreshSavedRoutes();
        } catch (err) {
          console.error('Failed to update activity type:', err);
        }
      }
    },
    [activeRoute, user, refreshSavedRoutes]
  );

  const handleRenameRoute = useCallback(
    async (nextName: string) => {
      setActiveRoute((prev) =>
        prev
          ? {
              ...prev,
              name: nextName,
              shareId: prev.isSharedView ? prev.shareId : undefined,
            }
          : prev
      );
      if (activeRoute?.cloudId && user) {
        try {
          await updateSavedRouteMeta(activeRoute.cloudId, nextName, activeRoute.activityType);
          void refreshSavedRoutes();
        } catch (err) {
          console.error('Failed to rename route:', err);
        }
      }
    },
    [activeRoute, user, refreshSavedRoutes]
  );

  const handleDeleteSavedRoute = useCallback(
    async (routeId: string) => {
      await deleteSavedRoute(routeId);
      setActiveRoute((prev) =>
        prev && prev.cloudId === routeId ? { ...prev, cloudId: undefined } : prev
      );
      await refreshSavedRoutes();
    },
    [refreshSavedRoutes]
  );

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      libraries={['maps', 'maps3d', 'marker', 'core']}
    >
      <div className="min-h-screen lg:h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 lg:overflow-hidden">
        {/* Mandatory Case A Quota Banner */}
        {quotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}

        {/* Top Bar Contract: Zone 1 Brand — Zone 2 Concise Links — Zone 3 Utility Controls */}
        <header className="h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8 shrink-0">
          <button
            type="button"
            onClick={handleCloseRoute}
            className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            RouteView
          </button>

          <nav className="flex items-center gap-5 sm:gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload GPX</span>
            </button>
            <button
              type="button"
              onClick={() => setIsLibraryOpen(true)}
              className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Saved Routes</span>
            </button>
            {activeRoute && (
              <button
                type="button"
                onClick={handleCloseRoute}
                className="inline-flex hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Close Route
              </button>
            )}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setUnitSystem('metric')}
                className={`px-2 py-1 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap ${
                  unitSystem === 'metric'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                km
              </button>
              <button
                type="button"
                onClick={() => setUnitSystem('imperial')}
                className={`px-2 py-1 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap ${
                  unitSystem === 'imperial'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                mi
              </button>
            </div>

            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
              title={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
              aria-label="Toggle theme"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            {user ? (
              <button
                type="button"
                onClick={() => setIsLibraryOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <UserIcon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline max-w-[110px] truncate">
                  {user.displayName || 'Account'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-orange-500 text-white dark:text-slate-950 text-xs font-medium hover:bg-slate-800 dark:hover:bg-orange-400 transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </header>

        <input
          ref={fileInputRef}
          type="file"
          accept=".gpx,application/gpx+xml,application/xml,text/xml"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFileSelected(f);
            e.target.value = '';
          }}
        />

        {/* Main Workspace: Loading Shared Route OR Empty Upload Dropzone OR 60/40 Split Screen */}
        {!activeRoute && isLoadingSharedRoute ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300">
            <Loader2 className="w-6 h-6 animate-spin text-orange-600" />
            <p className="text-sm font-medium">Loading shared route...</p>
          </div>
        ) : !activeRoute ? (
          <UploadDropzone
            onFileSelected={(f) => void handleFileSelected(f)}
            isLoading={isParsingGpx}
            error={gpxError}
            unitSystem={unitSystem}
            userSignedIn={Boolean(user)}
            savedRoutes={savedRoutes}
            onSignIn={() => void handleSignIn()}
            onSelectSavedRoute={handleSelectSavedRoute}
            onOpenLibrary={() => setIsLibraryOpen(true)}
          />
        ) : (
          <main className="flex-1 flex flex-col lg:flex-row min-h-0">
            {/* Left ~60%: Interactive Satellite / Terrain Map */}
            <div className="w-full lg:w-[60%] h-[44vh] min-h-[320px] lg:h-full shrink-0">
              <RouteMap
                route={activeRoute}
                unitSystem={unitSystem}
                mapLayer={mapLayer}
                onChangeMapLayer={setMapLayer}
                hoveredPointIndex={hoveredPointIndex}
                selectedSegment={selectedSegment}
                hoveredSegment={hoveredSegment}
                onClearSelectedSegment={() => setSelectedSegment(null)}
              />
            </div>

            {/* Right ~40%: Clean Scrollable Analytics & Weather Panel */}
            <div className="w-full lg:w-[40%] lg:h-full lg:overflow-y-auto route-panel-scroll border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
              <RouteAnalyticsPanel
                key={activeRoute.id}
                route={activeRoute}
                unitSystem={unitSystem}
                paceConfig={paceConfig}
                onChangePaceConfig={setPaceConfig}
                onChangeActivityType={(t) => void handleChangeActivityType(t)}
                onRenameRoute={(n) => void handleRenameRoute(n)}
                hoveredPointIndex={hoveredPointIndex}
                onHoverPoint={setHoveredPointIndex}
                selectedSegment={selectedSegment}
                onSelectSegment={setSelectedSegment}
                hoveredSegment={hoveredSegment}
                onHoverSegment={setHoveredSegment}
                onCloseRoute={handleCloseRoute}
                onSaveToCloud={handleSaveToCloud}
                isSavingCloud={isSavingCloud}
                saveFeedback={saveFeedback}
                onShareRoute={handleShareRoute}
                onRevokeShare={handleRevokeShare}
                isSharingRoute={isSharingRoute}
                shareFeedback={shareFeedback}
                currentUserUid={user?.uid ?? null}
                isEnrichingElevation={isEnrichingElevation}
              />
            </div>
          </main>
        )}

        <LibraryDrawer
          isOpen={isLibraryOpen}
          onClose={() => setIsLibraryOpen(false)}
          userSignedIn={Boolean(user)}
          userEmail={user?.email ?? null}
          onSignIn={() => void handleSignIn()}
          onSignOut={() => void signOutUser()}
          routes={savedRoutes}
          loading={loadingLibrary}
          activeCloudId={activeRoute?.cloudId}
          unitSystem={unitSystem}
          onSelectRoute={handleSelectSavedRoute}
          onDeleteRoute={handleDeleteSavedRoute}
        />
      </div>
    </APIProvider>
  );
}
