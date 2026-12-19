# Security Specification & Invariants

## Data Invariants
1. Every document ID must match `^[a-zA-Z0-9_\-]+$` and stay `<= 128` characters.
2. Users may only read or write their own `/users/{userId}/private/info` PII document (`uid == request.auth.uid`, `email_verified == true`).
3. Workspaces can only be created with `ownerId == request.auth.uid` and an atomic initial `admin` member document (`/workspaces/{workspaceId}/members/{request.auth.uid}`) verified via `existsAfter`.
4. All workspace subcollections (`members`, `articles`, `insights`) validate membership via the parent workspace member record (`exists(...)` / `get(...)`).
5. Only workspace `admin` role holders can add, modify, or remove members, or update workspace configuration (`name`, `recipientEmail`, `timezone`, `deliveryHour`, `setupCompleted`, `automationActive`).
6. Workspace `editor` and `admin` roles can save articles and curate insights; `viewer` roles are strictly read-only.
7. All creation/update timestamps (`createdAt`, `updatedAt`, `addedAt`) must equal `request.time`, and `createdAt` / `ownerId` / `workspaceId` are immutable once written.

## Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read or write on `/workspaces/ws1` -> Denied (Master Gate).
2. Unverified email (`email_verified: false`) writing `/users/u1` -> Denied.
3. Spoofed `ownerId` on workspace creation (`ownerId != request.auth.uid`) -> Denied.
4. Orphan workspace creation without atomic `/members/{uid}` doc -> Denied (`existsAfter` invariant).
5. Non-member reading `/workspaces/ws1/articles/art1` or listing `/workspaces/ws1/articles` -> Denied.
6. `viewer` role attempting to create an insight in `/workspaces/ws1/insights/ins1` -> Denied.
7. `editor` role attempting to escalate their own `/members/{uid}` `role` to `'admin'` -> Denied.
8. Non-owner reading `/users/victimUid/private/info` -> Denied (PII isolation).
9. Oversized string injection (`headline` > 300 chars or `workspaceId` > 128 chars) -> Denied.
10. Shadow / ghost field injection (`{ ..., isSuperAdmin: true }`) on create or update -> Denied (`hasOnly`).
11. Mutating immutable `ownerId` or `createdAt` during workspace update -> Denied.
12. Client-forged past/future `createdAt` timestamp (`!= request.time`) -> Denied.
