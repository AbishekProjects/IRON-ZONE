# IRON ZONE — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants & Relationship Mapping
- **Master Source of Truth**: `/users/{userId}` holds each authenticated player's profile and PII (`email`). `/admins/{userId}` (plus the verified bootstrapped admin email `abishekm2805@gmail.com`) is the sole authority for admin privileges.
- **Invariant 1 (PII Isolation)**: No signed-in user may read or list another user's `/users/{userId}` document or `/matchResults/{resultId}` document unless they are a verified admin.
- **Invariant 2 (Anti-Privilege Escalation)**: A regular user may only create their own `/users/{uid}` document with `role == 'player'`, and may never modify `role`, `uid`, `email`, or `createdAt` afterward. Only a verified admin may write to `/admins/{userId}` or change a user's `role`.
- **Invariant 3 (Global Consistency & Terminal Outcome Locking)**: A `/matchResults/{resultId}` document cannot be created unless the player's `/users/{uid}` profile exists, `userId == request.auth.uid`, `status == 'completed'`, and `createdAt == request.time`. Once created, non-admins cannot update or delete match results.
- **Invariant 4 (Verified Identity)**: Every read/write rule requiring auth also enforces `request.auth.token.email_verified == true` so unverified or spoofed email tokens are always rejected.
- **Invariant 5 (Secure List Queries)**: `allow list` on `/matchResults` explicitly enforces `isAdmin() || resource.data.userId == request.auth.uid`. `allow list` on `/users` and `/admins` is restricted strictly to `isAdmin()`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: `auth = null` attempting `get /matchResults/res_1` -> `PERMISSION_DENIED`.
2. **Email Spoofing Attack**: `auth = { uid: 'attacker', token: { email: 'abishekm2805@gmail.com', email_verified: false } }` attempting `list /matchResults` -> `PERMISSION_DENIED`.
3. **Self-Assigned Admin on Signup**: Player creating `/users/player_1` with `{ ..., role: 'admin' }` -> `PERMISSION_DENIED`.
4. **Privilege Escalation Update**: Player updating `/users/player_1` changing `role` from `'player'` to `'admin'` -> `PERMISSION_DENIED`.
5. **Shadow Ghost Field Injection**: Player creating `/matchResults/res_1` with extra field `isVerified: true` -> `PERMISSION_DENIED`.
6. **Identity Spoofing on Match Result**: `player_1` creating `/matchResults/res_2` with `userId: 'player_2'` -> `PERMISSION_DENIED`.
7. **Cross-Player PII Read**: `player_1` attempting `get /users/player_2` or `get /matchResults/player2_res` -> `PERMISSION_DENIED`.
8. **Unscoped List Scraping**: `player_1` attempting `list /matchResults` without `where('userId', '==', 'player_1')` or `list /users` -> `PERMISSION_DENIED`.
9. **Resource / ID Poisoning**: Creating `/matchResults/../../bad$id` or passing a 200-char `playerCallsign` -> `PERMISSION_DENIED`.
10. **Terminal Outcome Tampering**: `player_1` attempting `update` on their own completed `/matchResults/res_1` to change `kills: 99` or `victory: true` -> `PERMISSION_DENIED`.
11. **Backdated / Client Timestamp Forgery**: Creating `/matchResults/res_1` with `createdAt` != `request.time` -> `PERMISSION_DENIED`.
12. **Value Poisoning & Bounds Overflow**: Updating `/users/player_1` with `wins: -5` or `totalKills: "9999"` or creating `/matchResults/res_1` with `mapId: 'hacked_map'` -> `PERMISSION_DENIED`.
