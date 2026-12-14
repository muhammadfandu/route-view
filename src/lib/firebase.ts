import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { buildParsedRouteFromRaw, downsampleForStorage } from './gpxParser';
import type { ActivityType, ParsedRoute, SavedRouteDoc } from '../types/route';

interface FirebaseAppletConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId?: string;
  measurementId?: string;
}

const localConfigModules = import.meta.glob('../../firebase-applet-config.json', {
  eager: true,
  import: 'default',
}) as Record<string, Partial<FirebaseAppletConfig>>;
const localConfig = Object.values(localConfigModules)[0] ?? {};

const firebaseConfig: FirebaseAppletConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY as string) || localConfig.apiKey || '',
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string) || localConfig.authDomain || '',
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID as string) || localConfig.projectId || '',
  storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string) || localConfig.storageBucket || '',
  messagingSenderId:
    (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string) ||
    localConfig.messagingSenderId ||
    '',
  appId: (import.meta.env.VITE_FIREBASE_APP_ID as string) || localConfig.appId || '',
  firestoreDatabaseId:
    (import.meta.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID as string) ||
    localConfig.firestoreDatabaseId,
  measurementId: localConfig.measurementId || '',
};

const app = initializeApp(firebaseConfig);
export const db = firebaseConfig.firestoreDatabaseId
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : getFirestore(app);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

// Defensive constants synchronized verbatim with firebase-blueprint.json & firestore.rules
const MAX_ROUTE_NAME_LEN = 140;
const MAX_WAYPOINT_NAME_LEN = 100;
const MAX_WAYPOINTS = 30;
const MAX_TRACK_POINTS = 500;
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function makeSafeRouteDocId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const sanitized = `rt-${randomPart}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return VALID_ID_REGEX.test(sanitized) ? sanitized : `rt-${Date.now()}`;
}

function makeSafeShareDocId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const sanitized = `sh-${randomPart}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return VALID_ID_REGEX.test(sanitized) ? sanitized : `sh-${Date.now()}`;
}

export async function saveRouteToLibrary(route: ParsedRoute): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sign in with Google to save routes to your cloud library.');
  }

  const routeId = route.cloudId && VALID_ID_REGEX.test(route.cloudId)
    ? route.cloudId
    : makeSafeRouteDocId();

  const path = `routes/${routeId}`;
  const { trackLats, trackLngs, trackEles } = downsampleForStorage(
    route.points,
    MAX_TRACK_POINTS
  );

  const boundedWaypoints = route.waypoints.slice(0, MAX_WAYPOINTS).map((wp) => ({
    name: wp.name.trim().slice(0, MAX_WAYPOINT_NAME_LEN) || 'Waypoint',
    lat: Math.max(-90, Math.min(90, Number(wp.lat.toFixed(6)))),
    lng: Math.max(-180, Math.min(180, Number(wp.lng.toFixed(6)))),
    ele: Math.max(-500, Math.min(9000, Number(wp.ele.toFixed(1)))),
  }));

  const safeName = route.name.trim().slice(0, MAX_ROUTE_NAME_LEN) || 'Untitled Route';
  const minEle = Math.max(-500, Math.min(9000, Number(route.summary.minEleMeters.toFixed(1))));
  const maxEle = Math.max(minEle, Math.min(9000, Number(route.summary.maxEleMeters.toFixed(1))));

  try {
    if (route.cloudId) {
      await updateDoc(doc(db, 'routes', routeId), {
        name: safeName,
        activityType: route.activityType,
        updatedAt: serverTimestamp(),
      });
      return routeId;
    }

    await setDoc(doc(db, 'routes', routeId), {
      ownerId: uid,
      name: safeName,
      activityType: route.activityType,
      totalDistanceMeters: Math.max(1, Math.min(5000000, Number(route.summary.totalDistanceMeters.toFixed(1)))),
      elevationGainMeters: Math.max(0, Math.min(100000, Number(route.summary.elevationGainMeters.toFixed(1)))),
      elevationLossMeters: Math.max(0, Math.min(100000, Number(route.summary.elevationLossMeters.toFixed(1)))),
      minEleMeters: minEle,
      maxEleMeters: maxEle,
      startLat: Math.max(-90, Math.min(90, Number(route.points[0].lat.toFixed(6)))),
      startLng: Math.max(-180, Math.min(180, Number(route.points[0].lng.toFixed(6)))),
      trackLats,
      trackLngs,
      trackEles,
      waypoints: boundedWaypoints,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return routeId;
  } catch (error) {
    handleFirestoreError(error, route.cloudId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function updateSavedRouteMeta(
  routeId: string,
  name: string,
  activityType: ActivityType
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const safeName = name.trim().slice(0, MAX_ROUTE_NAME_LEN) || 'Untitled Route';
  const path = `routes/${routeId}`;
  try {
    await updateDoc(doc(db, 'routes', routeId), {
      name: safeName,
      activityType,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSavedRoute(routeId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const path = `routes/${routeId}`;
  try {
    await deleteDoc(doc(db, 'routes', routeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchSavedRoutes(): Promise<SavedRouteDoc[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = 'routes';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => {
      const data = d.data();
      const createdTs = data.createdAt as Timestamp | undefined;
      const updatedTs = data.updatedAt as Timestamp | undefined;
      return {
        id: d.id,
        ownerId: String(data.ownerId || ''),
        name: String(data.name || 'Untitled Route'),
        activityType: (data.activityType as ActivityType) || 'run',
        totalDistanceMeters: Number(data.totalDistanceMeters || 0),
        elevationGainMeters: Number(data.elevationGainMeters || 0),
        elevationLossMeters: Number(data.elevationLossMeters || 0),
        minEleMeters: Number(data.minEleMeters || 0),
        maxEleMeters: Number(data.maxEleMeters || 0),
        startLat: Number(data.startLat || 0),
        startLng: Number(data.startLng || 0),
        trackLats: Array.isArray(data.trackLats) ? data.trackLats : [],
        trackLngs: Array.isArray(data.trackLngs) ? data.trackLngs : [],
        trackEles: Array.isArray(data.trackEles) ? data.trackEles : [],
        waypoints: Array.isArray(data.waypoints) ? data.waypoints : [],
        createdAtMs: createdTs ? createdTs.toMillis() : Date.now(),
        updatedAtMs: updatedTs ? updatedTs.toMillis() : Date.now(),
      };
    });
    return items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function hydrateSavedRoute(docItem: SavedRouteDoc): ParsedRoute {
  const rawCoords = docItem.trackLats.map((lat, i) => ({
    lat,
    lng: docItem.trackLngs[i] ?? docItem.startLng,
    ele: docItem.trackEles[i] ?? 0,
  }));

  return buildParsedRouteFromRaw({
    id: docItem.id,
    cloudId: docItem.id,
    name: docItem.name,
    activityType: docItem.activityType,
    hasElevation: true,
    rawCoords,
    waypoints: docItem.waypoints,
    createdAtMs: docItem.createdAtMs,
  });
}

export async function createSharedRoute(route: ParsedRoute): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sign in with Google to generate a shareable route link.');
  }

  const shareId = makeSafeShareDocId();
  const path = `sharedRoutes/${shareId}`;
  const { trackLats, trackLngs, trackEles } = downsampleForStorage(
    route.points,
    MAX_TRACK_POINTS
  );

  const boundedWaypoints = route.waypoints.slice(0, MAX_WAYPOINTS).map((wp) => ({
    name: wp.name.trim().slice(0, MAX_WAYPOINT_NAME_LEN) || 'Waypoint',
    lat: Math.max(-90, Math.min(90, Number(wp.lat.toFixed(6)))),
    lng: Math.max(-180, Math.min(180, Number(wp.lng.toFixed(6)))),
    ele: Math.max(-500, Math.min(9000, Number(wp.ele.toFixed(1)))),
  }));

  const safeName = route.name.trim().slice(0, MAX_ROUTE_NAME_LEN) || 'Untitled Route';
  const minEle = Math.max(-500, Math.min(9000, Number(route.summary.minEleMeters.toFixed(1))));
  const maxEle = Math.max(minEle, Math.min(9000, Number(route.summary.maxEleMeters.toFixed(1))));

  try {
    await setDoc(doc(db, 'sharedRoutes', shareId), {
      ownerId: uid,
      name: safeName,
      activityType: route.activityType,
      totalDistanceMeters: Math.max(1, Math.min(5000000, Number(route.summary.totalDistanceMeters.toFixed(1)))),
      elevationGainMeters: Math.max(0, Math.min(100000, Number(route.summary.elevationGainMeters.toFixed(1)))),
      elevationLossMeters: Math.max(0, Math.min(100000, Number(route.summary.elevationLossMeters.toFixed(1)))),
      minEleMeters: minEle,
      maxEleMeters: maxEle,
      startLat: Math.max(-90, Math.min(90, Number(route.points[0].lat.toFixed(6)))),
      startLng: Math.max(-180, Math.min(180, Number(route.points[0].lng.toFixed(6)))),
      trackLats,
      trackLngs,
      trackEles,
      waypoints: boundedWaypoints,
      createdAt: serverTimestamp(),
    });
    return shareId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function getSharedRoute(shareId: string): Promise<ParsedRoute | null> {
  if (!VALID_ID_REGEX.test(shareId) || shareId.length > 128) {
    return null;
  }
  const path = `sharedRoutes/${shareId}`;
  try {
    const snap = await getDoc(doc(db, 'sharedRoutes', shareId));
    if (!snap.exists()) {
      return null;
    }
    const data = snap.data();
    const trackLats = Array.isArray(data.trackLats) ? data.trackLats : [];
    const trackLngs = Array.isArray(data.trackLngs) ? data.trackLngs : [];
    const trackEles = Array.isArray(data.trackEles) ? data.trackEles : [];
    const startLng = Number(data.startLng || 0);

    const rawCoords = trackLats.map((lat: number, i: number) => ({
      lat: Number(lat),
      lng: Number(trackLngs[i] ?? startLng),
      ele: Number(trackEles[i] ?? 0),
    }));

    const createdTs = data.createdAt as Timestamp | undefined;
    const parsed = buildParsedRouteFromRaw({
      id: `shared-${snap.id}`,
      name: String(data.name || 'Shared Route'),
      activityType: (data.activityType as ActivityType) || 'run',
      hasElevation: true,
      rawCoords,
      waypoints: Array.isArray(data.waypoints) ? data.waypoints : [],
      createdAtMs: createdTs ? createdTs.toMillis() : Date.now(),
    });

    return {
      ...parsed,
      shareId: snap.id,
      isSharedView: true,
      sharedByUid: String(data.ownerId || ''),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function deleteSharedRoute(shareId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !VALID_ID_REGEX.test(shareId)) return;
  const path = `sharedRoutes/${shareId}`;
  try {
    await deleteDoc(doc(db, 'sharedRoutes', shareId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
