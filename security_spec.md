# SUKOD Portal Security Specification (Phase 0 — Payload-First TDD)

## 1. Data Invariants
1. **Default Deny**: All unmatched paths under `/databases/{database}/documents` are denied for both reads and writes.
2. **Verified Identity Gate**: Every read/write requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Owner & Bootstrapped Admin Scoping**: Every synced document in `/portal_config`, `/accounts`, `/students`, `/assessments`, `/exam_packages`, `/schedules`, `/activity_logs`, and `/retake_requests` must bind `ownerUid == request.auth.uid` on create (immutable thereafter). List queries strictly evaluate `isBootstrappedAdmin() || resource.data.ownerUid == request.auth.uid` with zero `get()`/`exists()` calls.
4. **PII Isolation**: User email addresses are stored exclusively inside `/users/{userId}/private/{docId}` readable only by the matching owner (`request.auth.uid == userId`) or verified admin.
5. **Immutable Audit Fields & Server Timestamps**: `createdAt == request.time` on create and `createdAt == existing().createdAt` on update; `updatedAt == request.time` on every write; `ownerUid == existing().ownerUid` on every update.
6. **Terminal State Protection**: Once a `/retake_requests/{requestId}` status reaches `'approved'` or `'declined'`, or an `/activity_logs/{logId}` status reaches `'submitted'`, non-admin updates are blocked.
7. **ID & Boundary Hardening**: Every document ID path variable matches `^[a-zA-Z0-9_\-]+$` (<= 128 chars), every string enforces `.size()` upper bounds, and every array enforces `.size() <= MAX`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Request with `auth == null` reading `/assessments/eng7-alas-as-t1` -> MUST return `PERMISSION_DENIED`.
2. **Unverified Email Admin Spoof**: `auth.token.email == 'blesstajale@gmail.com'` with `email_verified: false` -> MUST return `PERMISSION_DENIED`.
3. **Shadow Ghost Field Injection**: Creating `/portal_config/main` with extra `isSuperUser: true` -> MUST return `PERMISSION_DENIED` (`hasOnly` check).
4. **Identity Spoofing on Create**: Non-admin `uid-attacker` creating `/assessments/sec-1` with `ownerUid: 'uid-victim'` -> MUST return `PERMISSION_DENIED`.
5. **Owner Hijack on Update**: Updating `/assessments/sec-1` to change `ownerUid` -> MUST return `PERMISSION_DENIED`.
6. **Client Timestamp Forgery**: Creating `/assessments/sec-1` with `createdAt` not equal to `request.time` -> MUST return `PERMISSION_DENIED`.
7. **Immutable `createdAt` Tampering**: Updating `/assessments/sec-1` with a modified `createdAt` -> MUST return `PERMISSION_DENIED`.
8. **ID Poisoning Attack**: Writing to `/assessments/bad$id;drop` or 200-char ID -> MUST return `PERMISSION_DENIED` (`isValidId`).
9. **String Size Exhaustion (DoW)**: Writing `subject` with 500-char string (> 100 max) -> MUST return `PERMISSION_DENIED`.
10. **PII Blanket Read Leak**: `uid-attacker` reading `/users/uid-victim/private/info` -> MUST return `PERMISSION_DENIED`.
11. **Terminal State Overwrite**: Non-admin modifying `/retake_requests/req-1` after `status == 'approved'` -> MUST return `PERMISSION_DENIED`.
12. **Self-Assigned Admin Escalation**: Non-admin creating `/admins/uid-attacker` or updating `/users/uid-attacker` `portalRole` to `'super_admin'` -> MUST return `PERMISSION_DENIED`.
