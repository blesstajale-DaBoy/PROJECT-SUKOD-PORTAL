# SUKOD Portal Security Specification (Phase 0 — Payload-First TDD)

## 1. Data Invariants
1. **Default Deny**: All unmatched paths under `/databases/{database}/documents` are denied for both reads and writes.
2. **Firebase Session Gate (Anonymous + Verified Google Auth)**: Every read/write requires `request.auth != null`. Shared SUKOD school portal collections support silent Firebase Anonymous Authentication (no Google sign-in prompt required) alongside verified Google sessions so Preview and Live Published stay synchronized automatically.
3. **Workspace Scoping**: Every synced document in `/portal_config`, `/portal_banner_chunks`, `/accounts`, `/students`, `/assessments`, `/exam_packages`, `/schedules`, `/activity_logs`, and `/retake_requests` is strictly scoped to `workspaceId == 'sukod-bnhs-main'`. List queries strictly evaluate `resource.data.workspaceId == 'sukod-bnhs-main'` with zero `get()`/`exists()` calls.
4. **PII Isolation**: Firebase Auth user email addresses stored inside `/users/{userId}/private/{docId}` and admin registry `/admins/{adminId}` remain strictly restricted to `isVerifiedUser()` + `isOwnerUid(userId) || isAdmin()`.
5. **Immutable Audit Fields & Server Timestamps**: `createdAt == request.time` on create and `createdAt == existing().createdAt` on update; `updatedAt == request.time` on every write; `id == existing().id` and `workspaceId == 'sukod-bnhs-main'` on every update.
6. **Banner Chunk Safety**: `/portal_banner_chunks/{chunkId}` enforces strict chunk size (`chunkData.size() <= 280000`), chunk index bounds (`0..79`), and `totalChunks` bounds (`1..80`).
7. **ID & Boundary Hardening**: Every document ID path variable matches `^[a-zA-Z0-9_\-]+$` (<= 128 chars), every string enforces `.size()` upper bounds, and every array enforces `.size() <= MAX`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Request with `auth == null` reading `/assessments/eng7-alas-as-t1` -> MUST return `PERMISSION_DENIED`.
2. **Unverified Email Admin Spoof**: `auth.token.email == 'blesstajale@gmail.com'` with `email_verified: false` accessing `/admins/uid` -> MUST return `PERMISSION_DENIED`.
3. **Shadow Ghost Field Injection**: Creating `/portal_config/main` with extra `isSuperUser: true` -> MUST return `PERMISSION_DENIED` (`hasOnly` check).
4. **Workspace Boundary Escape**: Creating or listing documents with `workspaceId: 'other-school'` -> MUST return `PERMISSION_DENIED`.
5. **Owner Spoofing on Create**: Creating `/assessments/sec-1` with `ownerUid != request.auth.uid` -> MUST return `PERMISSION_DENIED`.
6. **Client Timestamp Forgery**: Creating `/assessments/sec-1` with `createdAt` not equal to `request.time` -> MUST return `PERMISSION_DENIED`.
7. **Immutable `createdAt` Tampering**: Updating `/assessments/sec-1` with a modified `createdAt` -> MUST return `PERMISSION_DENIED`.
8. **ID Poisoning Attack**: Writing to `/assessments/bad$id;drop` or 200-char ID -> MUST return `PERMISSION_DENIED` (`isValidId`).
9. **String Size Exhaustion (DoW)**: Writing `subject` with 500-char string (> 100 max) or `chunkData` > 280,000 chars -> MUST return `PERMISSION_DENIED`.
10. **PII Blanket Read Leak**: `uid-attacker` reading `/users/uid-victim/private/info` -> MUST return `PERMISSION_DENIED`.
11. **Banner Chunk Index Overflow**: Writing `/portal_banner_chunks/c1` with `chunkIndex: 999` -> MUST return `PERMISSION_DENIED`.
12. **Self-Assigned Admin Escalation**: Non-admin creating `/admins/uid-attacker` or updating `/users/uid-attacker` `portalRole` to `'super_admin'` -> MUST return `PERMISSION_DENIED`.
