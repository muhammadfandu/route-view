import React, { useMemo, useState } from 'react';
import { FolderOpen, Loader2, Search, Trash2, X } from 'lucide-react';
import { formatDistance, formatElevation } from '../lib/routeMath';
import type { SavedRouteDoc, UnitSystem } from '../types/route';

interface LibraryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  userSignedIn: boolean;
  userEmail: string | null;
  onSignIn: () => void;
  onSignOut: () => void;
  routes: SavedRouteDoc[];
  loading: boolean;
  activeCloudId?: string;
  unitSystem: UnitSystem;
  onSelectRoute: (doc: SavedRouteDoc) => void;
  onDeleteRoute: (routeId: string) => Promise<void>;
}

export const LibraryDrawer: React.FC<LibraryDrawerProps> = ({
  isOpen,
  onClose,
  userSignedIn,
  userEmail,
  onSignIn,
  onSignOut,
  routes,
  loading,
  activeCloudId,
  unitSystem,
  onSelectRoute,
  onDeleteRoute,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return routes;
    return routes.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.activityType.toLowerCase().includes(q)
    );
  }, [routes, searchQuery]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside className="relative z-10 w-full max-w-md bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 h-full flex flex-col shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Saved Route Library
            </h2>
            {userSignedIn && userEmail && (
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                {userEmail}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Close library"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!userSignedIn ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300">
              <FolderOpen className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Sign in to access your cloud library
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
                Save parsed GPX routes under your Google account so you can review them across sessions and devices.
              </p>
            </div>
            <button
              type="button"
              onClick={onSignIn}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-orange-600 text-white hover:bg-orange-700 transition-colors"
            >
              Sign in with Google
            </button>
          </div>
        ) : (
          <>
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search saved routes..."
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto route-panel-scroll divide-y divide-slate-200 dark:divide-slate-800">
              {loading ? (
                <div className="flex items-center justify-center py-12 text-slate-500 gap-2 text-sm">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading saved routes...</span>
                </div>
              ) : filtered.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  {routes.length === 0
                    ? 'No saved routes yet. Upload a GPX file and click "Save Route".'
                    : 'No saved routes match your search.'}
                </div>
              ) : (
                filtered.map((item) => {
                  const isActive = activeCloudId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`px-5 py-3.5 flex items-center justify-between gap-3 transition-colors ${
                        isActive
                          ? 'bg-orange-50/70 dark:bg-orange-950/20'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectRoute(item);
                          onClose();
                        }}
                        className="flex-1 min-w-0 text-left"
                      >
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.name}
                        </p>
                        <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          <span>
                            {item.activityType === 'cycle'
                              ? 'Cycling'
                              : item.activityType === 'trail'
                                ? 'Trail'
                                : 'Run'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDistance(item.totalDistanceMeters, unitSystem)}</span>
                          <span aria-hidden="true">·</span>
                          <span>+{formatElevation(item.elevationGainMeters, unitSystem)}</span>
                        </div>
                      </button>

                      <button
                        type="button"
                        disabled={deletingId === item.id}
                        onClick={async () => {
                          setDeletingId(item.id);
                          try {
                            await onDeleteRoute(item.id);
                          } finally {
                            setDeletingId(null);
                          }
                        }}
                        className="p-2 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0 disabled:opacity-50"
                        title="Delete saved route"
                      >
                        {deletingId === item.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>{routes.length} routes saved</span>
              <button
                type="button"
                onClick={onSignOut}
                className="font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:underline"
              >
                Sign out
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
};
