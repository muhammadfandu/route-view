import React, { useCallback, useRef, useState } from 'react';
import { FolderOpen, Loader2, MapPin, Mountain, Upload } from 'lucide-react';
import { formatDistance, formatElevation } from '../lib/routeMath';
import type { SavedRouteDoc, UnitSystem } from '../types/route';

interface UploadDropzoneProps {
  onFileSelected: (file: File) => void;
  isLoading: boolean;
  error: string | null;
  unitSystem: UnitSystem;
  userSignedIn: boolean;
  savedRoutes: SavedRouteDoc[];
  onSignIn: () => void;
  onSelectSavedRoute: (doc: SavedRouteDoc) => void;
  onOpenLibrary: () => void;
}

export const UploadDropzone: React.FC<UploadDropzoneProps> = ({
  onFileSelected,
  isLoading,
  error,
  unitSystem,
  userSignedIn,
  savedRoutes,
  onSignIn,
  onSelectSavedRoute,
  onOpenLibrary,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = useCallback(
    (files: FileList | null) => {
      if (!files || files.length === 0) return;
      const file = files[0];
      if (!file.name.toLowerCase().endsWith('.gpx') && !file.type.includes('gpx') && !file.type.includes('xml')) {
        // Still allow parser to inspect and show an explicit validation message if invalid
      }
      onFileSelected(file);
    },
    [onFileSelected]
  );

  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  return (
    <div className="flex-1 flex flex-col items-center justify-center px-6 py-12 bg-slate-50 dark:bg-slate-950 overflow-y-auto">
      <div className="w-full max-w-2xl space-y-8">
        <div className="text-center space-y-3">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
            Inspect every climb, split, and forecast before you go
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-xl mx-auto">
            Upload a GPX track for running, trail running, or cycling to review satellite terrain,
            elevation gradients, pace-adjusted finish times, and route weather.
          </p>
        </div>

        <div
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onClick={() => !isLoading && inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !isLoading) {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          className={`relative rounded-xl border-2 border-dashed p-10 sm:p-12 text-center cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
            isDragging
              ? 'border-orange-500 bg-orange-50/70 dark:bg-orange-950/20'
              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-400 dark:hover:border-slate-600'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".gpx,application/gpx+xml,application/xml,text/xml"
            className="hidden"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div className="flex flex-col items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-orange-50 dark:bg-orange-950/50 border border-orange-200/80 dark:border-orange-800/60 flex items-center justify-center text-orange-600 dark:text-orange-400">
              {isLoading ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : (
                <Upload className="w-6 h-6" />
              )}
            </div>

            <div className="space-y-1.5">
              <p className="text-base font-medium text-slate-900 dark:text-slate-100">
                {isLoading ? 'Processing GPX track...' : 'Drop a .gpx file here, or click to browse'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Works with exports from Garmin, Strava, Coros, Suunto, and Ride with GPS
              </p>
            </div>

            <div className="pt-1">
              <span className="inline-flex items-center px-4 py-2 rounded-lg text-sm font-medium bg-orange-600 text-white hover:bg-orange-700 transition-colors whitespace-nowrap">
                Select GPX File
              </span>
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-sm text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        <div className="border-t border-slate-200 dark:border-slate-800 pt-6">
          {!userSignedIn ? (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-4">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  Personal Cloud Route Library
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Sign in with Google to save analyzed GPX routes and reopen them across devices.
                </p>
              </div>
              <button
                type="button"
                onClick={onSignIn}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                Sign in with Google
              </button>
            </div>
          ) : savedRoutes.length > 0 ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Recent Saved Routes
                </h2>
                <button
                  type="button"
                  onClick={onOpenLibrary}
                  className="text-xs font-medium text-orange-600 dark:text-orange-400 hover:underline whitespace-nowrap"
                >
                  View all ({savedRoutes.length})
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {savedRoutes.slice(0, 4).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectSavedRoute(item)}
                    className="text-left p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-orange-400 dark:hover:border-orange-500 transition-colors"
                  >
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </p>
                    <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>{item.activityType === 'cycle' ? 'Cycling' : item.activityType === 'trail' ? 'Trail Run' : 'Road Run'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDistance(item.totalDistanceMeters, unitSystem)}</span>
                      <span aria-hidden="true">·</span>
                      <span>+{formatElevation(item.elevationGainMeters, unitSystem)}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1">
              <span className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4" />
                Your cloud library is empty. Upload a GPX file above to analyze and save your first route.
              </span>
              <span className="hidden sm:flex items-center gap-3">
                <span className="inline-flex items-center gap-1"><Mountain className="w-3.5 h-3.5" /> Elevation</span>
                <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> Waypoints</span>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
