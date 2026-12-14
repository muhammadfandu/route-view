/**
 * Verification specification for RouteView Firestore security rules.
 * Designed for execution against @firebase/rules-unit-testing when an emulator is attached.
 */
export const DIRTY_DOZEN_CASES = [
  { id: '1-unauth-private-read', operation: 'get', path: '/routes/route-1', expected: 'PERMISSION_DENIED' },
  { id: '2-unauth-create', operation: 'create', path: '/sharedRoutes/sh-1', expected: 'PERMISSION_DENIED' },
  { id: '3-cross-user-private-get', operation: 'get', path: '/routes/route-owned-by-A', expected: 'PERMISSION_DENIED' },
  { id: '4-shared-collection-list', operation: 'list', path: '/sharedRoutes', expected: 'PERMISSION_DENIED' },
  { id: '5-owner-spoof-create', operation: 'create', path: '/sharedRoutes/sh-1', expected: 'PERMISSION_DENIED' },
  { id: '6-unverified-email', operation: 'create', path: '/sharedRoutes/sh-1', expected: 'PERMISSION_DENIED' },
  { id: '7-ghost-field-create', operation: 'create', path: '/sharedRoutes/sh-1', expected: 'PERMISSION_DENIED' },
  { id: '8-id-poisoning', operation: 'create', path: '/sharedRoutes/bad..id', expected: 'PERMISSION_DENIED' },
  { id: '9-timestamp-forgery', operation: 'create', path: '/sharedRoutes/sh-1', expected: 'PERMISSION_DENIED' },
  { id: '10-shared-route-update', operation: 'update', path: '/sharedRoutes/sh-1', expected: 'PERMISSION_DENIED' },
  { id: '11-oversized-payload', operation: 'create', path: '/sharedRoutes/sh-1', expected: 'PERMISSION_DENIED' },
  { id: '12-cross-user-revoke', operation: 'delete', path: '/sharedRoutes/share-owned-by-A', expected: 'PERMISSION_DENIED' },
] as const;
