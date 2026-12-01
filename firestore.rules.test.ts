/**
 * Phase 0 Security Rules Verification Matrix (Dirty Dozen Test Cases)
 * Documents and validates the 12 adversarial payloads against firestore.rules.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read on assessments',
    operation: 'get',
    path: '/assessments/eng7-alas-as-t1',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email spoofing bootstrapped admin',
    operation: 'list',
    path: '/assessments',
    auth: { uid: 'spoof-1', email: 'blesstajale@gmail.com', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Shadow ghost field injection on portal_config',
    operation: 'create',
    path: '/portal_config/main',
    auth: { uid: 'teacher-1', email: 'teacher@school.edu', email_verified: true },
    payload: {
      id: 'main',
      ownerUid: 'teacher-1',
      schoolYear: 'SY 2026-2027',
      updatedBy: 'Teacher',
      isSuperUser: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Identity spoofing ownerUid on create',
    operation: 'create',
    path: '/assessments/sec-1',
    auth: { uid: 'attacker-1', email: 'attacker@example.com', email_verified: true },
    payload: { id: 'sec-1', ownerUid: 'victim-1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Owner hijack via update',
    operation: 'update',
    path: '/assessments/sec-1',
    auth: { uid: 'teacher-1', email: 'teacher@school.edu', email_verified: true },
    payload: { ownerUid: 'other-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Client-forged createdAt timestamp',
    operation: 'create',
    path: '/portal_config/main',
    auth: { uid: 'teacher-1', email: 'teacher@school.edu', email_verified: true },
    payload: { id: 'main', ownerUid: 'teacher-1', createdAt: '1999-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Immutable createdAt mutation on update',
    operation: 'update',
    path: '/portal_config/main',
    auth: { uid: 'teacher-1', email: 'teacher@school.edu', email_verified: true },
    payload: { createdAt: '2099-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Path ID poisoning with invalid characters',
    operation: 'create',
    path: '/assessments/bad$id;drop',
    auth: { uid: 'teacher-1', email: 'teacher@school.edu', email_verified: true },
    payload: { id: 'bad$id;drop', ownerUid: 'teacher-1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Oversized string boundary poisoning',
    operation: 'update',
    path: '/portal_config/main',
    auth: { uid: 'teacher-1', email: 'teacher@school.edu', email_verified: true },
    payload: { schoolYear: 'X'.repeat(500) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Cross-user PII read on private subcollection',
    operation: 'get',
    path: '/users/victim-uid/private/info',
    auth: { uid: 'attacker-1', email: 'attacker@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Terminal state overwrite on approved retake request',
    operation: 'update',
    path: '/retake_requests/req-1',
    auth: { uid: 'teacher-1', email: 'teacher@school.edu', email_verified: true },
    payload: { status: 'pending' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Self-assigned admin privilege escalation',
    operation: 'create',
    path: '/admins/attacker-1',
    auth: { uid: 'attacker-1', email: 'attacker@example.com', email_verified: true },
    payload: { uid: 'attacker-1' },
    expected: 'PERMISSION_DENIED',
  },
];
