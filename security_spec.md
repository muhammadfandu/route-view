# Security Specification — RouteView Firestore Rules

## 1. Data Invariants
1. Every document in `/routes/{routeId}` and `/sharedRoutes/{shareId}` must be owned by an authenticated, email-verified user whose `request.auth.uid` matches `ownerId`.
2. `routeId` and `shareId` must match `^[a-zA-Z0-9_\-]+$` and be 1..128 characters.
3. `/routes/{routeId}` allows `get` and `list` only when `request.auth.uid == ownerId`.
4. `/sharedRoutes/{shareId}` allows single-document `get` by exact valid `shareId` (so recipients opening a shared URL can inspect the route), forbids `list` (`allow list: if false;`) to prevent enumeration/scraping, forbids `update` (`allow update: if false;`) so shared snapshots remain immutable, and restricts `delete` to the verified creator (`existing().ownerId == request.auth.uid`).
5. No PII (`email`, `phone`, `address`) is stored in `/routes` or `/sharedRoutes`.
6. `ownerId` and `createdAt` are immutable; `createdAt` and `updatedAt` must equal `request.time`.
7. Track arrays (`trackLats`, `trackLngs`, `trackEles`) are strictly bounded (`2..500` items) with equal lengths, and `waypoints` is bounded to `0..30` items.
8. Strict key allowlisting (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly` on update) blocks shadow/ghost fields.

## 2. The "Dirty Dozen" Attack Payloads (All Expected: PERMISSION_DENIED)
1. **Unauthenticated Private Read**: Read `/routes/route-1` when `request.auth == null`.
2. **Unauthenticated Create**: Create `/routes/route-1` or `/sharedRoutes/sh-1` when `request.auth == null`.
3. **Cross-User Private Read (`get`)**: User B attempts `get(/routes/route-owned-by-A)`.
4. **Unscoped / Enumeration Query (`list`)**: Any user attempts `list` on `/sharedRoutes` or unscoped `list` on `/routes`.
5. **Identity Spoofing on Create**: User B creates a `/routes` or `/sharedRoutes` doc with `ownerId: uidA`.
6. **Unverified Email Write**: User with `email_verified: false` attempts to create a route or share link.
7. **Shadow / Ghost Field Injection**: User A creates a doc with an extra undocumented field `isAdmin: true`.
8. **ID Poisoning**: User A attempts to create `/sharedRoutes/../../admin` or a 300-character document ID.
9. **Timestamp Forgery**: User A creates a route or share snapshot with a backdated client timestamp `createdAt != request.time`.
10. **Shared Route Mutation**: User A or User B attempts to `update` an immutable `/sharedRoutes/{shareId}` snapshot.
11. **Value / Resource Poisoning**: User A creates a doc with `name` > 140 chars or `trackLats.size() > 500` or invalid `activityType: "flying"`.
12. **Cross-User Revoke/Delete**: User B attempts to delete `/routes/route-owned-by-A` or `/sharedRoutes/share-owned-by-A`.
