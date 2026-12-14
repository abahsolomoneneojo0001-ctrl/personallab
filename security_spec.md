# PersonaLab Firestore Security Specification

## 1. Data Invariants
1. Every document in `users/{userId}` belongs strictly to the authenticated, email-verified user whose `request.auth.uid == userId`.
2. Every document in `personas/{personaId}`, `researchReports/{reportId}`, and `svgProjects/{projectId}` MUST contain `ownerId == request.auth.uid` on creation and preserve `ownerId` immutably on updates.
3. All document IDs (`userId`, `personaId`, `reportId`, `projectId`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
4. All `createdAt` and `updatedAt` timestamps must equal `request.time`; `createdAt` is immutable on update.
5. `researchReports/{reportId}` documents with `status == 'completed'` or `status == 'failed'` are terminal and locked against further client mutation.
6. Unbounded arrays, shadow fields, and oversized string payloads exceeding blueprint bounds are rejected via `keys().hasAll(...) && keys().hasOnly(...)` and `.size()` checks.

## 2. Adversarial Payloads ("Dirty Dozen")
1. Unauthenticated read on `/personas/p1` -> `PERMISSION_DENIED`
2. Unverified email user writing `/users/u1` -> `PERMISSION_DENIED`
3. Spoofed `ownerId` (`ownerId: 'victim_uid'`) on `/personas/p1` creation -> `PERMISSION_DENIED`
4. Shadow field (`isAdmin: true`) injected on `/users/u1` creation -> `PERMISSION_DENIED`
5. Oversized ID (`/personas/${'a'.repeat(300)}`) -> `PERMISSION_DENIED`
6. Invalid ID characters (`/personas/bad$id`) -> `PERMISSION_DENIED`
7. Client-forged `createdAt` timestamp (not `request.time`) -> `PERMISSION_DENIED`
8. Mutating `ownerId` on `/personas/p1` update -> `PERMISSION_DENIED`
9. Mutating `createdAt` on `/svgProjects/s1` update -> `PERMISSION_DENIED`
10. Updating a completed `/researchReports/r1` (`status == 'completed'`) -> `PERMISSION_DENIED`
11. Unscoped `list` query on `/personas` by non-owner (`resource.data.ownerId != request.auth.uid`) -> `PERMISSION_DENIED`
12. Invalid `recommendedVoice` enum (`'EvilVoice'`) on `/personas/p1` -> `PERMISSION_DENIED`
