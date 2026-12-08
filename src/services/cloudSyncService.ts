import { signInAnonymously, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  ExamActivityLog,
  ExamScheduleConfig,
  PortalBannerConfig,
  RetakeRequest,
  SectionAssessment,
  StudentRecord,
  SubjectExamPackage,
  UserAccount,
} from '../types/assessment';

export type CloudSyncStatus =
  | 'disconnected'
  | 'connecting'
  | 'syncing'
  | 'synced'
  | 'paused'
  | 'error';

export const PORTAL_WORKSPACE_ID = 'sukod-bnhs-main';
const BANNER_CHUNK_CHAR_SIZE = 200_000;
const MAX_BANNER_CHUNKS = 80;

export function isAnonymousAuthDisabledError(err: unknown): boolean {
  const raw = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    raw.includes('auth/admin-restricted-operation') ||
    raw.includes('auth/operation-not-allowed')
  );
}

export function formatCloudSyncError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('auth/admin-restricted-operation') ||
    lower.includes('auth/operation-not-allowed')
  ) {
    return 'Enable Anonymous sign-in once in Firebase Console (Authentication → Sign-in method → Anonymous) so Auto Cloud Sync runs automatically without Google login.';
  }
  if (lower.includes('resource-exhausted') || lower.includes('quota exceeded')) {
    return 'Firestore daily free-tier quota exceeded. Auto Cloud Sync paused — wait for the daily reset or upgrade your Firebase plan.';
  }
  if (
    lower.includes('auth/popup-closed-by-user') ||
    lower.includes('auth/cancelled-popup-request')
  ) {
    return 'Google sign-in popup was closed before completing authentication.';
  }
  if (lower.includes('auth/popup-blocked')) {
    return 'Sign-in popup was blocked by the browser. Please allow popups for this site and try again.';
  }
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'Cloud permission denied for one or more records. Please verify Firestore rules or reconnect Auto Cloud Sync.';
  }
  if (lower.includes('offline') || lower.includes('unavailable')) {
    return 'Unable to reach Cloud Firestore right now. Changes are safely saved locally and will sync when back online.';
  }
  if (raw.startsWith('{') && raw.includes('"error"')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed.error) return parsed.error;
    } catch {
      // Fall through to raw message
    }
  }
  return raw || 'Cloud synchronization encountered an unexpected error.';
}

/**
 * Automatically establishes a Firebase Auth session without requiring Google login
 * by silently using Firebase Anonymous Authentication when no session is active.
 */
export async function ensureAutoCloudSession(): Promise<User> {
  if (auth.currentUser) {
    return auth.currentUser;
  }
  const cred = await signInAnonymously(auth);
  return cred.user;
}

export async function signInWithGoogleForCloudSync(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  await ensureUserProfile(cred.user);
  return cred.user;
}

export async function signOutCloudSync(): Promise<void> {
  await signOut(auth);
}

export interface WorkspaceSnapshotData {
  schoolName?: string;
  schoolYear?: string;
  portalBanner?: PortalBannerConfig | null;
  accounts?: UserAccount[];
  students?: StudentRecord[];
  assessments?: SectionAssessment[];
  examPackages?: SubjectExamPackage[];
  schedules?: ExamScheduleConfig[];
  activityLogs?: ExamActivityLog[];
  retakeRequests?: RetakeRequest[];
}

export interface FullWorkspacePayload {
  schoolName?: string;
  schoolYear: string;
  portalBanner?: PortalBannerConfig | null;
  accounts: UserAccount[];
  students: StudentRecord[];
  assessments: SectionAssessment[];
  examPackages: SubjectExamPackage[];
  schedules: ExamScheduleConfig[];
  activityLogs: ExamActivityLog[];
  retakeRequests: RetakeRequest[];
}

export const CLOUD_COLLECTIONS = {
  portalConfig: 'portal_config',
  accounts: 'accounts',
  students: 'students',
  assessments: 'assessments',
  examPackages: 'exam_packages',
  schedules: 'schedules',
  activityLogs: 'activity_logs',
  retakeRequests: 'retake_requests',
} as const;

export const BANNER_CHUNKS_COLLECTION = 'portal_banner_chunks';

export function isBootstrappedAdminUser(user: User | null): boolean {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
  );
}

/**
 * Sanitizes any entity ID to satisfy Firestore rule isValidId():
 * ^[a-zA-Z0-9_\-]+$, length 1..128
 */
export function sanitizeFirestoreId(rawId: string, fallbackPrefix = 'doc'): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 128);
  return cleaned.length > 0
    ? cleaned
    : `${fallbackPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  const s = typeof val === 'string' ? val : fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function safeNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Recursively strips `undefined` values and converts NaN/Infinity to 0
 * because Firestore rejects `undefined` anywhere inside nested maps/arrays.
 */
function deepClean<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : 0) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => deepClean(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = deepClean(v);
      }
    }
    return out as T;
  }
  return value;
}

// ==================== SERIALIZERS (SCHEMA-STRICT) ====================

function serializePortalConfig(
  schoolYear: string,
  user: User,
  options?: {
    schoolName?: string;
    portalBanner?: PortalBannerConfig | null;
  }
) {
  const docId = 'main';
  const mutable: Record<string, unknown> = {
    workspaceId: PORTAL_WORKSPACE_ID,
    schoolYear: clampStr(schoolYear || 'SY 2026–2027', 40, 'SY 2026–2027'),
    updatedBy: clampStr(
      user.displayName || user.email || 'SUKOD Cloud Synced',
      120,
      'SUKOD Cloud Synced'
    ),
  };
  if (typeof options?.schoolName === 'string' && options.schoolName.trim().length > 0) {
    mutable.schoolName = clampStr(options.schoolName.trim(), 140);
  }
  if (options && 'portalBanner' in options) {
    const b = options.portalBanner;
    if (b && b.url) {
      mutable.bannerUrl = clampStr(b.url, 500);
      mutable.bannerVersion = clampStr(b.bannerVersion || '', 64);
      mutable.bannerChunkCount = Math.min(
        MAX_BANNER_CHUNKS,
        Math.max(0, Math.round(safeNum(b.chunkCount, 0)))
      );
      mutable.bannerSourceType = b.sourceType === 'google' ? 'google' : 'local';
      mutable.bannerSourceName = clampStr(b.sourceName || 'portal-banner.gif', 200);
      mutable.bannerGoogleUrl = clampStr(b.googleUrl || '', 500);
      mutable.bannerAltText = clampStr(b.altText || '', 200);
      mutable.bannerWidth = Math.min(10000, Math.max(0, Math.round(safeNum(b.width, 2210))));
      mutable.bannerHeight = Math.min(10000, Math.max(0, Math.round(safeNum(b.height, 315))));
      mutable.bannerUpdatedAt = clampStr(b.updatedAt || new Date().toISOString(), 64);
    } else if (b === null) {
      mutable.bannerUrl = '';
      mutable.bannerVersion = '';
      mutable.bannerChunkCount = 0;
      mutable.bannerSourceType = '';
      mutable.bannerSourceName = '';
      mutable.bannerGoogleUrl = '';
      mutable.bannerAltText = '';
      mutable.bannerWidth = 0;
      mutable.bannerHeight = 0;
      mutable.bannerUpdatedAt = '';
    }
  }
  return {
    docId,
    createData: {
      id: docId,
      ownerUid: user.uid,
      ...mutable,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    updateData: {
      ...mutable,
      updatedAt: serverTimestamp(),
    },
  };
}

function serializeAccount(acc: UserAccount, ownerUid: string) {
  const docId = sanitizeFirestoreId(acc.id, 'acc');
  const mutable: Record<string, unknown> = {
    workspaceId: PORTAL_WORKSPACE_ID,
    name: clampStr(acc.name || 'Teacher', 120, 'Teacher'),
    role: ['super_admin', 'teacher', 'student'].includes(acc.role) ? acc.role : 'teacher',
    title: clampStr(acc.title || 'Faculty', 160, 'Faculty'),
    assignedSubjects: Array.isArray(acc.assignedSubjects)
      ? acc.assignedSubjects.slice(0, 40).map((s) => clampStr(s, 100))
      : [],
  };
  if (acc.department === 'JHS' || acc.department === 'SHS') {
    mutable.department = acc.department;
  }
  if (acc.adviserSection) mutable.adviserSection = clampStr(acc.adviserSection, 80);
  if (acc.adviserGradeLevel) mutable.adviserGradeLevel = clampStr(acc.adviserGradeLevel, 40);
  if (acc.adviserStrand) mutable.adviserStrand = clampStr(acc.adviserStrand, 60);
  if (acc.email) mutable.contactEmail = clampStr(acc.email, 200);
  if (acc.passwordHash) mutable.passwordHash = clampStr(acc.passwordHash, 256);
  if (acc.passwordUpdatedAt) mutable.passwordUpdatedAt = clampStr(acc.passwordUpdatedAt, 64);
  if (acc.profile) mutable.profile = deepClean(acc.profile);

  return {
    docId,
    createData: {
      id: docId,
      ownerUid,
      ...mutable,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    updateData: {
      ...mutable,
      updatedAt: serverTimestamp(),
    },
  };
}

function serializeStudent(st: StudentRecord, ownerUid: string) {
  const docId = sanitizeFirestoreId(st.id, 'stu');
  const lrnClean = clampStr(st.lrn || '000000', 24, '000000');
  const mutable: Record<string, unknown> = {
    workspaceId: PORTAL_WORKSPACE_ID,
    lrn: lrnClean.length >= 6 ? lrnClean : lrnClean.padEnd(6, '0'),
    fullName: clampStr(st.fullName || 'Learner', 140, 'Learner'),
    sex: st.sex === 'Female' ? 'Female' : 'Male',
    department: st.department === 'SHS' ? 'SHS' : 'JHS',
    gradeLevel: clampStr(st.gradeLevel || 'Grade 7', 32, 'Grade 7'),
    section: clampStr(st.section || 'Section A', 80, 'Section A'),
    adviserId: clampStr(st.adviserId || 'adviser', 128, 'adviser'),
    password: clampStr(st.password || 'bnhs2026', 256, 'bnhs2026'),
    registeredAt: clampStr(st.registeredAt || new Date().toISOString(), 64),
  };
  if (st.strand) mutable.strand = clampStr(st.strand, 60);
  if (st.email) mutable.contactEmail = clampStr(st.email, 200);

  return {
    docId,
    createData: {
      id: docId,
      ownerUid,
      ...mutable,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    updateData: {
      ...mutable,
      updatedAt: serverTimestamp(),
    },
  };
}

function serializeAssessment(rec: SectionAssessment, ownerUid: string) {
  const docId = sanitizeFirestoreId(rec.id, 'sec');
  const mutable: Record<string, unknown> = {
    workspaceId: PORTAL_WORKSPACE_ID,
    subject: clampStr(rec.subject || 'SUBJECT', 100, 'SUBJECT'),
    department: rec.department === 'SHS' ? 'SHS' : 'JHS',
    gradeLevel: clampStr(rec.gradeLevel || 'Grade 7', 32, 'Grade 7'),
    subjectHeader: clampStr(rec.subjectHeader || 'SUBJECT - 7', 120, 'SUBJECT - 7'),
    term: ['Term 1', 'Term 2', 'Term 3'].includes(rec.term) ? rec.term : 'Term 1',
    schoolYear: clampStr(rec.schoolYear || 'SY 2026–2027', 40, 'SY 2026–2027'),
    section: clampStr(rec.section || 'SECTION', 80, 'SECTION'),
    teacherId: clampStr(rec.teacherId || 'teacher', 128, 'teacher'),
    teacherProfile: deepClean(rec.teacherProfile || {}),
    examStatus: rec.examStatus === 'completed' ? 'completed' : 'pending',
    totalItems: Math.max(0, safeNum(rec.totalItems, 0)),
    actualTakers: Math.max(0, safeNum(rec.actualTakers, 0)),
    minScore: safeNum(rec.minScore, 0),
    maxScore: safeNum(rec.maxScore, 0),
    average: safeNum(rec.average, 0),
    median: safeNum(rec.median, 0),
    stdDeviation: safeNum(rec.stdDeviation, 0),
    mps: safeNum(rec.mps, 0),
    proficiency: deepClean(rec.proficiency),
    updatedAtStr: clampStr(rec.updatedAt || new Date().toISOString(), 64),
  };

  if (rec.shsCategory) mutable.shsCategory = clampStr(rec.shsCategory, 80);
  if (Array.isArray(rec.studentSubmissions)) {
    mutable.studentSubmissions = deepClean(rec.studentSubmissions.slice(0, 250));
  }
  if (rec.itemResults) mutable.itemResults = deepClean(rec.itemResults);
  if (rec.sourceFileName) mutable.sourceFileName = clampStr(rec.sourceFileName, 200);
  if (rec.rawUploaded) mutable.rawUploaded = deepClean(rec.rawUploaded);

  return {
    docId,
    createData: {
      id: docId,
      ownerUid,
      ...mutable,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    updateData: {
      ...mutable,
      updatedAt: serverTimestamp(),
    },
  };
}

function serializeExamPackage(pkg: SubjectExamPackage, ownerUid: string) {
  const docId = sanitizeFirestoreId(
    pkg.id || `${pkg.subjectHeader}__${pkg.term}`,
    'pkg'
  );
  const mutable: Record<string, unknown> = {
    workspaceId: PORTAL_WORKSPACE_ID,
    subjectHeader: clampStr(pkg.subjectHeader || 'SUBJECT', 120, 'SUBJECT'),
    subject: clampStr(pkg.subject || 'SUBJECT', 100, 'SUBJECT'),
    department: pkg.department === 'SHS' ? 'SHS' : 'JHS',
    gradeLevel: clampStr(pkg.gradeLevel || 'Grade 7', 32, 'Grade 7'),
    term: ['Term 1', 'Term 2', 'Term 3'].includes(pkg.term) ? pkg.term : 'Term 1',
    tosEntries: deepClean((pkg.tosEntries || []).slice(0, 150)),
    questions: deepClean((pkg.questions || []).slice(0, 200)),
    updatedAtStr: clampStr(pkg.updatedAt || new Date().toISOString(), 64),
  };
  const updateMutable: Record<string, unknown> = { ...mutable };
  if (pkg.shsCategory) mutable.shsCategory = clampStr(pkg.shsCategory, 80);
  if (typeof pkg.targetItemCount === 'number' && Number.isFinite(pkg.targetItemCount) && pkg.targetItemCount > 0) {
    mutable.targetItemCount = Math.min(300, Math.max(1, Math.round(pkg.targetItemCount)));
  }
  if (pkg.examTitle) {
    mutable.examTitle = clampStr(pkg.examTitle, 200);
    updateMutable.examTitle = mutable.examTitle;
  } else {
    updateMutable.examTitle = deleteField();
  }
  if (pkg.examInstructions) {
    mutable.examInstructions = clampStr(pkg.examInstructions, 2000);
    updateMutable.examInstructions = mutable.examInstructions;
  } else {
    updateMutable.examInstructions = deleteField();
  }
  if (pkg.tosSourceName) {
    mutable.tosSourceName = clampStr(pkg.tosSourceName, 200);
    updateMutable.tosSourceName = mutable.tosSourceName;
  } else {
    updateMutable.tosSourceName = deleteField();
  }
  if (pkg.questionnaireSourceName) {
    mutable.questionnaireSourceName = clampStr(pkg.questionnaireSourceName, 200);
    updateMutable.questionnaireSourceName = mutable.questionnaireSourceName;
  } else {
    updateMutable.questionnaireSourceName = deleteField();
  }
  if (pkg.sourceFingerprint) {
    mutable.sourceFingerprint = clampStr(pkg.sourceFingerprint, 128);
    updateMutable.sourceFingerprint = mutable.sourceFingerprint;
  } else {
    updateMutable.sourceFingerprint = deleteField();
  }
  if (pkg.tosSourceFingerprint) {
    mutable.tosSourceFingerprint = clampStr(pkg.tosSourceFingerprint, 128);
    updateMutable.tosSourceFingerprint = mutable.tosSourceFingerprint;
  } else {
    updateMutable.tosSourceFingerprint = deleteField();
  }
  if (pkg.importMetadata && typeof pkg.importMetadata === 'object') {
    mutable.importMetadata = deepClean(pkg.importMetadata);
    updateMutable.importMetadata = mutable.importMetadata;
  } else {
    updateMutable.importMetadata = deleteField();
  }
  if (mutable.shsCategory) updateMutable.shsCategory = mutable.shsCategory;
  if (mutable.targetItemCount !== undefined) updateMutable.targetItemCount = mutable.targetItemCount;

  return {
    docId,
    createData: {
      id: docId,
      ownerUid,
      ...mutable,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    updateData: {
      ...updateMutable,
      updatedAt: serverTimestamp(),
    },
  };
}

function serializeSchedule(sch: ExamScheduleConfig, ownerUid: string) {
  const docId = sanitizeFirestoreId(sch.id, 'sch');
  const mutable: Record<string, unknown> = {
    workspaceId: PORTAL_WORKSPACE_ID,
    sectionAssessmentId: sanitizeFirestoreId(sch.sectionAssessmentId, 'sec'),
    subjectHeader: clampStr(sch.subjectHeader || 'SUBJECT', 120, 'SUBJECT'),
    subject: clampStr(sch.subject || 'SUBJECT', 100, 'SUBJECT'),
    section: clampStr(sch.section || 'SECTION', 80, 'SECTION'),
    department: sch.department === 'SHS' ? 'SHS' : 'JHS',
    gradeLevel: clampStr(sch.gradeLevel || 'Grade 7', 32, 'Grade 7'),
    term: ['Term 1', 'Term 2', 'Term 3'].includes(sch.term) ? sch.term : 'Term 1',
    startDateTime: clampStr(sch.startDateTime || '', 40),
    endDateTime: clampStr(sch.endDateTime || '', 40),
    totalTimeLimitMinutes: Math.min(480, Math.max(1, safeNum(sch.totalTimeLimitMinutes, 60))),
    perQuestionTimeLimitMinutes: Math.min(60, Math.max(0, safeNum(sch.perQuestionTimeLimitMinutes, 0))),
    passingScorePct: Math.min(100, Math.max(0, safeNum(sch.passingScorePct, 75))),
    allowRetake: Boolean(sch.allowRetake),
    randomizeQuestions: Boolean(sch.randomizeQuestions),
    assignedStudentLrns: Array.isArray(sch.assignedStudentLrns)
      ? sch.assignedStudentLrns.slice(0, 250).map((l) => clampStr(l, 24))
      : [],
    isActive: Boolean(sch.isActive),
    autoVanishEnabled: Boolean(sch.autoVanishEnabled),
  };
  const updateMutable: Record<string, unknown> = { ...mutable };
  if (sch.shsCategory) {
    mutable.shsCategory = clampStr(sch.shsCategory, 80);
    updateMutable.shsCategory = mutable.shsCategory;
  }
  if (sch.retakeDateTime) {
    mutable.retakeDateTime = clampStr(sch.retakeDateTime, 40);
    updateMutable.retakeDateTime = mutable.retakeDateTime;
  } else {
    updateMutable.retakeDateTime = deleteField();
  }

  const validUnits = ['days', 'weeks', 'months', 'years'] as const;
  if (sch.autoVanishEnabled && sch.autoVanishAt) {
    const safeAmt = Math.min(365, Math.max(1, Math.round(safeNum(sch.autoVanishAmount, 15))));
    const safeUnit = validUnits.includes(sch.autoVanishUnit as (typeof validUnits)[number])
      ? sch.autoVanishUnit!
      : 'days';
    const safeTime = clampStr(sch.autoVanishTime || '17:00', 10, '17:00');
    const safeAt = clampStr(sch.autoVanishAt, 40);
    mutable.autoVanishAmount = safeAmt;
    mutable.autoVanishUnit = safeUnit;
    mutable.autoVanishTime = safeTime;
    mutable.autoVanishAt = safeAt;
    updateMutable.autoVanishAmount = safeAmt;
    updateMutable.autoVanishUnit = safeUnit;
    updateMutable.autoVanishTime = safeTime;
    updateMutable.autoVanishAt = safeAt;
  } else {
    updateMutable.autoVanishAmount = deleteField();
    updateMutable.autoVanishUnit = deleteField();
    updateMutable.autoVanishTime = deleteField();
    updateMutable.autoVanishAt = deleteField();
  }

  return {
    docId,
    createData: {
      id: docId,
      ownerUid,
      ...mutable,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    updateData: {
      ...updateMutable,
      updatedAt: serverTimestamp(),
    },
  };
}

function serializeActivityLog(log: ExamActivityLog, ownerUid: string) {
  const docId = sanitizeFirestoreId(log.id, 'log');
  const mutableOnUpdate: Record<string, unknown> = {
    workspaceId: PORTAL_WORKSPACE_ID,
    durationSeconds: Math.max(0, safeNum(log.durationSeconds, 0)),
    tabSwitchCount: Math.max(0, safeNum(log.tabSwitchCount, 0)),
    lockEvents: deepClean((log.lockEvents || []).slice(0, 50)),
    isLocked: Boolean(log.isLocked),
    timePerQuestionSec: deepClean(log.timePerQuestionSec || {}),
    status: ['in_progress', 'locked', 'submitted'].includes(log.status)
      ? log.status
      : 'in_progress',
  };
  if (log.submitTime) mutableOnUpdate.submitTime = clampStr(log.submitTime, 64);
  if (log.warningIssuedAt) mutableOnUpdate.warningIssuedAt = clampStr(log.warningIssuedAt, 64);
  if (log.savedAnswers) mutableOnUpdate.savedAnswers = deepClean(log.savedAnswers);
  if (Array.isArray(log.savedDisplayOrder)) {
    mutableOnUpdate.savedDisplayOrder = log.savedDisplayOrder.slice(0, 200).map((n) => safeNum(n, 0));
  }
  if (typeof log.score === 'number' && Number.isFinite(log.score)) mutableOnUpdate.score = log.score;
  if (typeof log.totalItems === 'number' && Number.isFinite(log.totalItems)) {
    mutableOnUpdate.totalItems = log.totalItems;
  }
  if (typeof log.percentage === 'number' && Number.isFinite(log.percentage)) {
    mutableOnUpdate.percentage = log.percentage;
  }
  if (typeof log.passed === 'boolean') mutableOnUpdate.passed = log.passed;

  const createOnly: Record<string, unknown> = {
    id: docId,
    ownerUid,
    studentLrn: clampStr(log.studentLrn || '', 24),
    studentName: clampStr(log.studentName || 'Learner', 140, 'Learner'),
    studentSex: log.studentSex === 'Female' ? 'Female' : 'Male',
    section: clampStr(log.section || 'SECTION', 80, 'SECTION'),
    subjectHeader: clampStr(log.subjectHeader || 'SUBJECT', 120, 'SUBJECT'),
    subject: clampStr(log.subject || 'SUBJECT', 100, 'SUBJECT'),
    term: ['Term 1', 'Term 2', 'Term 3'].includes(log.term) ? log.term : 'Term 1',
    sectionAssessmentId: sanitizeFirestoreId(log.sectionAssessmentId, 'sec'),
    loginTime: clampStr(log.loginTime || new Date().toISOString(), 64),
    startTime: clampStr(log.startTime || new Date().toISOString(), 64),
    retakeAttemptNumber: Math.max(1, safeNum(log.retakeAttemptNumber, 1)),
    ipAddress: clampStr(log.ipAddress || '127.0.0.1', 64, '127.0.0.1'),
    deviceInfo: clampStr(log.deviceInfo || 'Browser', 240, 'Browser'),
  };

  return {
    docId,
    createData: {
      ...createOnly,
      ...mutableOnUpdate,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    updateData: {
      ...mutableOnUpdate,
      updatedAt: serverTimestamp(),
    },
  };
}

function serializeRetakeRequest(req: RetakeRequest, ownerUid: string) {
  const docId = sanitizeFirestoreId(req.id, 'retake');
  const mutableOnUpdate: Record<string, unknown> = {
    workspaceId: PORTAL_WORKSPACE_ID,
    status: ['pending', 'approved', 'declined'].includes(req.status) ? req.status : 'pending',
  };
  if (req.scheduledRetakeDateTime) {
    mutableOnUpdate.scheduledRetakeDateTime = clampStr(req.scheduledRetakeDateTime, 40);
  }
  if (req.reviewedBy) mutableOnUpdate.reviewedBy = clampStr(req.reviewedBy, 120);
  if (req.teacherNote) mutableOnUpdate.teacherNote = clampStr(req.teacherNote, 300);

  return {
    docId,
    createData: {
      id: docId,
      ownerUid,
      studentLrn: clampStr(req.studentLrn || '', 24),
      studentName: clampStr(req.studentName || 'Learner', 140, 'Learner'),
      section: clampStr(req.section || 'SECTION', 80, 'SECTION'),
      subjectHeader: clampStr(req.subjectHeader || 'SUBJECT', 120, 'SUBJECT'),
      subject: clampStr(req.subject || 'SUBJECT', 100, 'SUBJECT'),
      term: ['Term 1', 'Term 2', 'Term 3'].includes(req.term) ? req.term : 'Term 1',
      sectionAssessmentId: sanitizeFirestoreId(req.sectionAssessmentId, 'sec'),
      previousScore: safeNum(req.previousScore, 0),
      previousTotal: safeNum(req.previousTotal, 0),
      previousPct: safeNum(req.previousPct, 0),
      requestedAt: clampStr(req.requestedAt || new Date().toISOString(), 64),
      ...mutableOnUpdate,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    updateData: {
      ...mutableOnUpdate,
      updatedAt: serverTimestamp(),
    },
  };
}

// ==================== DESERIALIZERS ====================

function deserializeAssessment(data: Record<string, unknown>): SectionAssessment {
  return {
    id: String(data.id || ''),
    subject: String(data.subject || ''),
    department: data.department === 'SHS' ? 'SHS' : 'JHS',
    gradeLevel: String(data.gradeLevel || 'Grade 7'),
    shsCategory: data.shsCategory as SectionAssessment['shsCategory'],
    subjectHeader: String(data.subjectHeader || ''),
    term: (data.term as SectionAssessment['term']) || 'Term 1',
    schoolYear: String(data.schoolYear || 'SY 2026–2027'),
    section: String(data.section || ''),
    teacherId: String(data.teacherId || ''),
    teacherProfile: data.teacherProfile as SectionAssessment['teacherProfile'],
    examStatus: data.examStatus === 'completed' ? 'completed' : 'pending',
    totalItems: safeNum(data.totalItems, 0),
    actualTakers: safeNum(data.actualTakers, 0),
    minScore: safeNum(data.minScore, 0),
    maxScore: safeNum(data.maxScore, 0),
    average: safeNum(data.average, 0),
    median: safeNum(data.median, 0),
    stdDeviation: safeNum(data.stdDeviation, 0),
    mps: safeNum(data.mps, 0),
    proficiency: data.proficiency as SectionAssessment['proficiency'],
    studentSubmissions: data.studentSubmissions as SectionAssessment['studentSubmissions'],
    itemResults: data.itemResults as SectionAssessment['itemResults'],
    sourceFileName: data.sourceFileName ? String(data.sourceFileName) : undefined,
    rawUploaded: data.rawUploaded as SectionAssessment['rawUploaded'],
    updatedAt: String(data.updatedAtStr || new Date().toISOString()),
  };
}

function deserializeExamPackage(data: Record<string, unknown>): SubjectExamPackage {
  return {
    id: String(data.id || ''),
    subjectHeader: String(data.subjectHeader || ''),
    subject: String(data.subject || ''),
    department: data.department === 'SHS' ? 'SHS' : 'JHS',
    gradeLevel: String(data.gradeLevel || 'Grade 7'),
    shsCategory: data.shsCategory as SubjectExamPackage['shsCategory'],
    term: (data.term as SubjectExamPackage['term']) || 'Term 1',
    targetItemCount:
      typeof data.targetItemCount === 'number' && Number.isFinite(data.targetItemCount)
        ? data.targetItemCount
        : undefined,
    examTitle: data.examTitle ? String(data.examTitle) : undefined,
    examInstructions: data.examInstructions ? String(data.examInstructions) : undefined,
    tosEntries: (data.tosEntries as SubjectExamPackage['tosEntries']) || [],
    tosSourceName: data.tosSourceName ? String(data.tosSourceName) : undefined,
    questions: (data.questions as SubjectExamPackage['questions']) || [],
    questionnaireSourceName: data.questionnaireSourceName
      ? String(data.questionnaireSourceName)
      : undefined,
    sourceFingerprint: data.sourceFingerprint ? String(data.sourceFingerprint) : undefined,
    tosSourceFingerprint: data.tosSourceFingerprint
      ? String(data.tosSourceFingerprint)
      : undefined,
    importMetadata: data.importMetadata as SubjectExamPackage['importMetadata'],
    updatedAt: String(data.updatedAtStr || new Date().toISOString()),
  };
}

function deserializeAccount(data: Record<string, unknown>): UserAccount {
  return {
    id: String(data.id || ''),
    name: String(data.name || ''),
    role: (data.role as UserAccount['role']) || 'teacher',
    title: String(data.title || ''),
    department: data.department as UserAccount['department'],
    adviserSection: data.adviserSection ? String(data.adviserSection) : undefined,
    adviserGradeLevel: data.adviserGradeLevel ? String(data.adviserGradeLevel) : undefined,
    adviserStrand: data.adviserStrand ? String(data.adviserStrand) : undefined,
    assignedSubjects: Array.isArray(data.assignedSubjects)
      ? (data.assignedSubjects as string[])
      : [],
    email: data.contactEmail ? String(data.contactEmail) : undefined,
    passwordHash: data.passwordHash ? String(data.passwordHash) : undefined,
    passwordUpdatedAt: data.passwordUpdatedAt
      ? String(data.passwordUpdatedAt)
      : undefined,
    profile: data.profile as UserAccount['profile'],
  };
}

function deserializeStudent(data: Record<string, unknown>): StudentRecord {
  return {
    id: String(data.id || ''),
    lrn: String(data.lrn || ''),
    fullName: String(data.fullName || ''),
    sex: data.sex === 'Female' ? 'Female' : 'Male',
    department: data.department === 'SHS' ? 'SHS' : 'JHS',
    gradeLevel: String(data.gradeLevel || 'Grade 7'),
    strand: data.strand ? String(data.strand) : undefined,
    section: String(data.section || ''),
    adviserId: String(data.adviserId || ''),
    email: data.contactEmail ? String(data.contactEmail) : undefined,
    password: String(data.password || ''),
    registeredAt: String(data.registeredAt || ''),
  };
}

function deserializeSchedule(data: Record<string, unknown>): ExamScheduleConfig {
  return {
    id: String(data.id || ''),
    sectionAssessmentId: String(data.sectionAssessmentId || ''),
    subjectHeader: String(data.subjectHeader || ''),
    subject: String(data.subject || ''),
    section: String(data.section || ''),
    department: data.department === 'SHS' ? 'SHS' : 'JHS',
    gradeLevel: String(data.gradeLevel || 'Grade 7'),
    shsCategory: data.shsCategory as ExamScheduleConfig['shsCategory'],
    term: (data.term as ExamScheduleConfig['term']) || 'Term 1',
    startDateTime: String(data.startDateTime || ''),
    endDateTime: String(data.endDateTime || ''),
    totalTimeLimitMinutes: safeNum(data.totalTimeLimitMinutes, 60),
    perQuestionTimeLimitMinutes: safeNum(data.perQuestionTimeLimitMinutes, 0),
    passingScorePct: safeNum(data.passingScorePct, 75),
    allowRetake: Boolean(data.allowRetake),
    retakeDateTime: data.retakeDateTime ? String(data.retakeDateTime) : undefined,
    randomizeQuestions: Boolean(data.randomizeQuestions),
    assignedStudentLrns: Array.isArray(data.assignedStudentLrns)
      ? (data.assignedStudentLrns as string[])
      : [],
    isActive: Boolean(data.isActive),
    autoVanishEnabled: Boolean(data.autoVanishEnabled),
    autoVanishAmount:
      typeof data.autoVanishAmount === 'number' && Number.isFinite(data.autoVanishAmount)
        ? data.autoVanishAmount
        : undefined,
    autoVanishUnit:
      data.autoVanishUnit === 'days' ||
      data.autoVanishUnit === 'weeks' ||
      data.autoVanishUnit === 'months' ||
      data.autoVanishUnit === 'years'
        ? data.autoVanishUnit
        : undefined,
    autoVanishTime: data.autoVanishTime ? String(data.autoVanishTime) : undefined,
    autoVanishAt: data.autoVanishAt ? String(data.autoVanishAt) : undefined,
  };
}

function deserializeActivityLog(data: Record<string, unknown>): ExamActivityLog {
  return {
    id: String(data.id || ''),
    studentLrn: String(data.studentLrn || ''),
    studentName: String(data.studentName || ''),
    studentSex: data.studentSex === 'Female' ? 'Female' : 'Male',
    section: String(data.section || ''),
    subjectHeader: String(data.subjectHeader || ''),
    subject: String(data.subject || ''),
    term: (data.term as ExamActivityLog['term']) || 'Term 1',
    sectionAssessmentId: String(data.sectionAssessmentId || ''),
    loginTime: String(data.loginTime || ''),
    startTime: String(data.startTime || ''),
    submitTime: data.submitTime ? String(data.submitTime) : undefined,
    durationSeconds: safeNum(data.durationSeconds, 0),
    tabSwitchCount: safeNum(data.tabSwitchCount, 0),
    warningIssuedAt: data.warningIssuedAt ? String(data.warningIssuedAt) : undefined,
    lockEvents: (data.lockEvents as ExamActivityLog['lockEvents']) || [],
    isLocked: Boolean(data.isLocked),
    timePerQuestionSec: (data.timePerQuestionSec as Record<number, number>) || {},
    savedAnswers: data.savedAnswers as ExamActivityLog['savedAnswers'],
    savedDisplayOrder: data.savedDisplayOrder as number[] | undefined,
    retakeAttemptNumber: safeNum(data.retakeAttemptNumber, 1),
    score: typeof data.score === 'number' ? data.score : undefined,
    totalItems: typeof data.totalItems === 'number' ? data.totalItems : undefined,
    percentage: typeof data.percentage === 'number' ? data.percentage : undefined,
    passed: typeof data.passed === 'boolean' ? data.passed : undefined,
    ipAddress: String(data.ipAddress || ''),
    deviceInfo: String(data.deviceInfo || ''),
    status: (data.status as ExamActivityLog['status']) || 'in_progress',
  };
}

function deserializeRetakeRequest(data: Record<string, unknown>): RetakeRequest {
  return {
    id: String(data.id || ''),
    studentLrn: String(data.studentLrn || ''),
    studentName: String(data.studentName || ''),
    section: String(data.section || ''),
    subjectHeader: String(data.subjectHeader || ''),
    subject: String(data.subject || ''),
    term: (data.term as RetakeRequest['term']) || 'Term 1',
    sectionAssessmentId: String(data.sectionAssessmentId || ''),
    previousScore: safeNum(reqNum(data.previousScore), 0),
    previousTotal: safeNum(reqNum(data.previousTotal), 0),
    previousPct: safeNum(reqNum(data.previousPct), 0),
    requestedAt: String(data.requestedAt || ''),
    status: (data.status as RetakeRequest['status']) || 'pending',
    scheduledRetakeDateTime: data.scheduledRetakeDateTime
      ? String(data.scheduledRetakeDateTime)
      : undefined,
    reviewedBy: data.reviewedBy ? String(data.reviewedBy) : undefined,
    teacherNote: data.teacherNote ? String(data.teacherNote) : undefined,
  };
}

function reqNum(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

// ==================== PROFILE & ADMIN BOOTSTRAP ====================

export async function ensureUserProfile(user: User): Promise<void> {
  if (user.isAnonymous || !user.emailVerified) return;
  const userRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users', user.uid, 'private', 'info');
  const displayName = clampStr(user.displayName || user.email || 'Portal User', 120, 'Portal User');
  const email = clampStr(user.email || 'user@bnhs.edu.ph', 200, 'user@bnhs.edu.ph');
  const portalRole = isBootstrappedAdminUser(user) ? 'super_admin' : 'teacher';

  try {
    const existing = await getDoc(userRef);
    if (!existing.exists()) {
      // Atomic batch creation so existsAfter(/users/$(userId)) passes on /private/info
      const batch = writeBatch(db);
      batch.set(userRef, {
        uid: user.uid,
        displayName,
        portalRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(privateRef, {
        uid: user.uid,
        email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } else {
      await updateDoc(userRef, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }
}

// ==================== REAL-TIME AUTO CLOUD SYNC SUBSCRIPTION ====================

const CLOUD_COLLECTION_QUERY_LIMIT = 250;

function scopedCollectionQuery(colName: string, _user: User) {
  const colRef = collection(db, colName);
  return query(
    colRef,
    where('workspaceId', '==', PORTAL_WORKSPACE_ID),
    limit(CLOUD_COLLECTION_QUERY_LIMIT)
  );
}

export interface SubscribeCallbacks {
  onHydrate: (partial: WorkspaceSnapshotData) => void;
  onInitialEmpty: () => Promise<void>;
  onAllCollectionsHydrated?: () => void;
  onSyncMeta: (info: { status: CloudSyncStatus; lastSyncedAt?: string; error?: string }) => void;
}

export function subscribeToCloudWorkspace(
  user: User,
  callbacks: SubscribeCallbacks
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const loadedCollections = new Set<string>();
  const counts: Record<string, number> = {};
  let initialSeedChecked = false;
  callbacks.onSyncMeta({ status: 'syncing' });

  const markCollectionLoaded = (key: string, docCount: number) => {
    loadedCollections.add(key);
    counts[key] = docCount;

    if (!initialSeedChecked && loadedCollections.size === 8) {
      initialSeedChecked = true;
      const totalDocs = Object.values(counts).reduce((sum, n) => sum + n, 0);
      const coreDocs =
        (counts[CLOUD_COLLECTIONS.accounts] || 0) +
        (counts[CLOUD_COLLECTIONS.assessments] || 0) +
        (counts[CLOUD_COLLECTIONS.students] || 0);
      if (totalDocs === 0 || coreDocs === 0) {
        callbacks.onSyncMeta({ status: 'syncing' });
        void callbacks
          .onInitialEmpty()
          .then(() => {
            callbacks.onAllCollectionsHydrated?.();
            callbacks.onSyncMeta({
              status: 'synced',
              lastSyncedAt: new Date().toISOString(),
            });
          })
          .catch((err) => {
            callbacks.onSyncMeta({
              status: 'error',
              error: formatCloudSyncError(err),
            });
          });
        return;
      }
      callbacks.onAllCollectionsHydrated?.();
    }

    callbacks.onSyncMeta({
      status: 'synced',
      lastSyncedAt: new Date().toISOString(),
    });
  };

  const handleSubError = (colName: string) => (err: unknown) => {
    callbacks.onSyncMeta({
      status: 'error',
      error: formatCloudSyncError(err),
    });
    try {
      handleFirestoreError(err, OperationType.LIST, colName);
    } catch {
      // Logged in structured JSON format; UI stays responsive via error notice
    }
  };

  // 1. Portal Config (School Name, School Year, Portal GIF Banner)
  unsubs.push(
    onSnapshot(
      scopedCollectionQuery(CLOUD_COLLECTIONS.portalConfig, user),
      (snap) => {
        const mainDoc =
          snap.docs.find((d) => d.id === 'main') || snap.docs[0];
        if (mainDoc) {
          const data = mainDoc.data();
          const hydrated: WorkspaceSnapshotData = {};
          if (typeof data.schoolYear === 'string' && data.schoolYear.trim()) {
            hydrated.schoolYear = data.schoolYear;
          }
          if (typeof data.schoolName === 'string' && data.schoolName.trim()) {
            hydrated.schoolName = data.schoolName;
          }
          if (typeof data.bannerUrl === 'string') {
            if (data.bannerUrl.trim()) {
              hydrated.portalBanner = {
                url: data.bannerUrl.trim(),
                sourceType: data.bannerSourceType === 'google' ? 'google' : 'local',
                sourceName:
                  typeof data.bannerSourceName === 'string' && data.bannerSourceName.trim()
                    ? data.bannerSourceName.trim()
                    : 'portal-banner.gif',
                googleUrl:
                  typeof data.bannerGoogleUrl === 'string' && data.bannerGoogleUrl.trim()
                    ? data.bannerGoogleUrl.trim()
                    : undefined,
                altText:
                  typeof data.bannerAltText === 'string' && data.bannerAltText.trim()
                    ? data.bannerAltText.trim()
                    : undefined,
                width: typeof data.bannerWidth === 'number' && data.bannerWidth > 0 ? data.bannerWidth : 2210,
                height: typeof data.bannerHeight === 'number' && data.bannerHeight > 0 ? data.bannerHeight : 315,
                bannerVersion:
                  typeof data.bannerVersion === 'string' && data.bannerVersion.trim()
                    ? data.bannerVersion.trim()
                    : undefined,
                chunkCount:
                  typeof data.bannerChunkCount === 'number' && data.bannerChunkCount > 0
                    ? Math.round(data.bannerChunkCount)
                    : undefined,
                updatedAt:
                  typeof data.bannerUpdatedAt === 'string' && data.bannerUpdatedAt.trim()
                    ? data.bannerUpdatedAt.trim()
                    : new Date().toISOString(),
              };
            } else {
              hydrated.portalBanner = null;
            }
          }
          if (Object.keys(hydrated).length > 0) {
            callbacks.onHydrate(hydrated);
          }
        }
        markCollectionLoaded(CLOUD_COLLECTIONS.portalConfig, snap.size);
      },
      handleSubError(CLOUD_COLLECTIONS.portalConfig)
    )
  );

  // 2. Accounts
  unsubs.push(
    onSnapshot(
      scopedCollectionQuery(CLOUD_COLLECTIONS.accounts, user),
      (snap) => {
        if (snap.size > 0) {
          const list = snap.docs.map((d) =>
            deserializeAccount(d.data() as Record<string, unknown>)
          );
          callbacks.onHydrate({ accounts: list });
        }
        markCollectionLoaded(CLOUD_COLLECTIONS.accounts, snap.size);
      },
      handleSubError(CLOUD_COLLECTIONS.accounts)
    )
  );

  // 3. Students
  unsubs.push(
    onSnapshot(
      scopedCollectionQuery(CLOUD_COLLECTIONS.students, user),
      (snap) => {
        if (snap.size > 0 || initialSeedChecked) {
          const list = snap.docs.map((d) =>
            deserializeStudent(d.data() as Record<string, unknown>)
          );
          callbacks.onHydrate({ students: list });
        }
        markCollectionLoaded(CLOUD_COLLECTIONS.students, snap.size);
      },
      handleSubError(CLOUD_COLLECTIONS.students)
    )
  );

  // 4. Section Assessments
  unsubs.push(
    onSnapshot(
      scopedCollectionQuery(CLOUD_COLLECTIONS.assessments, user),
      (snap) => {
        if (snap.size > 0 || initialSeedChecked) {
          const list = snap.docs.map((d) =>
            deserializeAssessment(d.data() as Record<string, unknown>)
          );
          callbacks.onHydrate({ assessments: list });
        }
        markCollectionLoaded(CLOUD_COLLECTIONS.assessments, snap.size);
      },
      handleSubError(CLOUD_COLLECTIONS.assessments)
    )
  );

  // 5. Exam Packages (TOS & Questionnaires)
  unsubs.push(
    onSnapshot(
      scopedCollectionQuery(CLOUD_COLLECTIONS.examPackages, user),
      (snap) => {
        if (snap.size > 0 || initialSeedChecked) {
          const list = snap.docs.map((d) =>
            deserializeExamPackage(d.data() as Record<string, unknown>)
          );
          callbacks.onHydrate({ examPackages: list });
        }
        markCollectionLoaded(CLOUD_COLLECTIONS.examPackages, snap.size);
      },
      handleSubError(CLOUD_COLLECTIONS.examPackages)
    )
  );

  // 6. Exam Schedules
  unsubs.push(
    onSnapshot(
      scopedCollectionQuery(CLOUD_COLLECTIONS.schedules, user),
      (snap) => {
        if (snap.size > 0 || initialSeedChecked) {
          const list = snap.docs.map((d) =>
            deserializeSchedule(d.data() as Record<string, unknown>)
          );
          callbacks.onHydrate({ schedules: list });
        }
        markCollectionLoaded(CLOUD_COLLECTIONS.schedules, snap.size);
      },
      handleSubError(CLOUD_COLLECTIONS.schedules)
    )
  );

  // 7. Activity Logs
  unsubs.push(
    onSnapshot(
      scopedCollectionQuery(CLOUD_COLLECTIONS.activityLogs, user),
      (snap) => {
        if (snap.size > 0 || initialSeedChecked) {
          const list = snap.docs.map((d) =>
            deserializeActivityLog(d.data() as Record<string, unknown>)
          );
          callbacks.onHydrate({ activityLogs: list });
        }
        markCollectionLoaded(CLOUD_COLLECTIONS.activityLogs, snap.size);
      },
      handleSubError(CLOUD_COLLECTIONS.activityLogs)
    )
  );

  // 8. Retake Requests
  unsubs.push(
    onSnapshot(
      scopedCollectionQuery(CLOUD_COLLECTIONS.retakeRequests, user),
      (snap) => {
        if (snap.size > 0 || initialSeedChecked) {
          const list = snap.docs.map((d) =>
            deserializeRetakeRequest(d.data() as Record<string, unknown>)
          );
          callbacks.onHydrate({ retakeRequests: list });
        }
        markCollectionLoaded(CLOUD_COLLECTIONS.retakeRequests, snap.size);
      },
      handleSubError(CLOUD_COLLECTIONS.retakeRequests)
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

/**
 * Real-time read-only subscription for non-PII published portal data (School Name, School Year,
 * active 2210×315 SUKOD GIF banner, and published Exam Packages) so Live Published immediately
 * reflects Preview changes from Firestore even before a Firebase Auth session is active.
 */
export function subscribeToPublicPublishedPortal(callbacks: {
  onHydrate: (partial: WorkspaceSnapshotData) => void;
}): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const publicWorkspaceQuery = (colName: string) =>
    query(
      collection(db, colName),
      where('workspaceId', '==', PORTAL_WORKSPACE_ID),
      limit(CLOUD_COLLECTION_QUERY_LIMIT)
    );

  // 1. Published Portal Config (School Name, School Year, SUKOD Banner) via direct doc point-listener
  unsubs.push(
    onSnapshot(
      doc(db, CLOUD_COLLECTIONS.portalConfig, 'main'),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        const hydrated: WorkspaceSnapshotData = {};
        if (typeof data.schoolYear === 'string' && data.schoolYear.trim()) {
          hydrated.schoolYear = data.schoolYear;
        }
        if (typeof data.schoolName === 'string' && data.schoolName.trim()) {
          hydrated.schoolName = data.schoolName;
        }
        if (typeof data.bannerUrl === 'string') {
          if (data.bannerUrl.trim()) {
            hydrated.portalBanner = {
              url: data.bannerUrl.trim(),
              sourceType: data.bannerSourceType === 'google' ? 'google' : 'local',
              sourceName:
                typeof data.bannerSourceName === 'string' && data.bannerSourceName.trim()
                  ? data.bannerSourceName.trim()
                  : 'portal-banner.gif',
              googleUrl:
                typeof data.bannerGoogleUrl === 'string' && data.bannerGoogleUrl.trim()
                  ? data.bannerGoogleUrl.trim()
                  : undefined,
              altText:
                typeof data.bannerAltText === 'string' && data.bannerAltText.trim()
                  ? data.bannerAltText.trim()
                  : undefined,
              width:
                typeof data.bannerWidth === 'number' && data.bannerWidth > 0
                  ? data.bannerWidth
                  : 2210,
              height:
                typeof data.bannerHeight === 'number' && data.bannerHeight > 0
                  ? data.bannerHeight
                  : 315,
              bannerVersion:
                typeof data.bannerVersion === 'string' && data.bannerVersion.trim()
                  ? data.bannerVersion.trim()
                  : undefined,
              chunkCount:
                typeof data.bannerChunkCount === 'number' && data.bannerChunkCount > 0
                  ? Math.round(data.bannerChunkCount)
                  : undefined,
              updatedAt:
                typeof data.bannerUpdatedAt === 'string' && data.bannerUpdatedAt.trim()
                  ? data.bannerUpdatedAt.trim()
                  : new Date().toISOString(),
            };
          } else {
            hydrated.portalBanner = null;
          }
        }
        if (Object.keys(hydrated).length > 0) {
          callbacks.onHydrate(hydrated);
        }
      },
      (err) => {
        console.warn('Public portal config listener notice:', err);
      }
    )
  );

  // 2. Published Exam Packages (TOS & Questionnaires)
  unsubs.push(
    onSnapshot(
      publicWorkspaceQuery(CLOUD_COLLECTIONS.examPackages),
      (snap) => {
        if (snap.size > 0) {
          const list = snap.docs.map((d) =>
            deserializeExamPackage(d.data() as Record<string, unknown>)
          );
          callbacks.onHydrate({ examPackages: list });
        }
      },
      (err) => {
        console.warn('Public exam packages listener notice:', err);
      }
    )
  );

  // 3. Published Whole-Section Exam Schedules (zero student PII: assignedStudentLrns == [])
  unsubs.push(
    onSnapshot(
      query(
        collection(db, CLOUD_COLLECTIONS.schedules),
        where('workspaceId', '==', PORTAL_WORKSPACE_ID),
        where('assignedStudentLrns', '==', []),
        limit(CLOUD_COLLECTION_QUERY_LIMIT)
      ),
      (snap) => {
        if (snap.size > 0) {
          const list = snap.docs.map((d) =>
            deserializeSchedule(d.data() as Record<string, unknown>)
          );
          callbacks.onHydrate({ schedules: list });
        }
      },
      (err) => {
        console.warn('Public exam schedules listener notice:', err);
      }
    )
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

// ==================== ATOMIC UPSERT & DELETE HELPERS ====================

async function upsertRecord(
  colName: string,
  docId: string,
  createData: Record<string, unknown>,
  updateData: Record<string, unknown>
): Promise<void> {
  const ref = doc(db, colName, docId);
  let activeOp: OperationType = OperationType.GET;
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      activeOp = OperationType.UPDATE;
      await updateDoc(ref, updateData);
    } else {
      activeOp = OperationType.CREATE;
      await setDoc(ref, createData);
    }
  } catch (err) {
    handleFirestoreError(err, activeOp, `${colName}/${docId}`);
  }
}

export async function syncSchoolYearToCloud(
  schoolYear: string,
  user: User
): Promise<void> {
  const { docId, createData, updateData } = serializePortalConfig(schoolYear, user);
  await upsertRecord(CLOUD_COLLECTIONS.portalConfig, docId, createData, updateData);
}

export async function syncPortalConfigToCloud(
  params: {
    schoolName?: string;
    schoolYear: string;
    portalBanner?: PortalBannerConfig | null;
  },
  user: User
): Promise<void> {
  const { docId, createData, updateData } = serializePortalConfig(params.schoolYear, user, {
    schoolName: params.schoolName,
    portalBanner: params.portalBanner,
  });
  await upsertRecord(CLOUD_COLLECTIONS.portalConfig, docId, createData, updateData);
}

export async function syncAccountToCloud(
  acc: UserAccount,
  user: User
): Promise<void> {
  const { docId, createData, updateData } = serializeAccount(acc, user.uid);
  await upsertRecord(CLOUD_COLLECTIONS.accounts, docId, createData, updateData);
}

export async function deleteAccountFromCloud(accountId: string): Promise<void> {
  const docId = sanitizeFirestoreId(accountId, 'acc');
  try {
    await deleteDoc(doc(db, CLOUD_COLLECTIONS.accounts, docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${CLOUD_COLLECTIONS.accounts}/${docId}`);
  }
}

export async function syncStudentToCloud(
  student: StudentRecord,
  user: User
): Promise<void> {
  const { docId, createData, updateData } = serializeStudent(student, user.uid);
  await upsertRecord(CLOUD_COLLECTIONS.students, docId, createData, updateData);
}

export async function deleteStudentFromCloud(studentId: string): Promise<void> {
  const docId = sanitizeFirestoreId(studentId, 'stu');
  try {
    await deleteDoc(doc(db, CLOUD_COLLECTIONS.students, docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${CLOUD_COLLECTIONS.students}/${docId}`);
  }
}

export async function syncAssessmentToCloud(
  rec: SectionAssessment,
  user: User
): Promise<void> {
  const { docId, createData, updateData } = serializeAssessment(rec, user.uid);
  await upsertRecord(CLOUD_COLLECTIONS.assessments, docId, createData, updateData);
}

export async function deleteAssessmentFromCloud(assessmentId: string): Promise<void> {
  const docId = sanitizeFirestoreId(assessmentId, 'sec');
  try {
    await deleteDoc(doc(db, CLOUD_COLLECTIONS.assessments, docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${CLOUD_COLLECTIONS.assessments}/${docId}`);
  }
}

export async function syncExamPackageToCloud(
  pkg: SubjectExamPackage,
  user: User
): Promise<void> {
  const { docId, createData, updateData } = serializeExamPackage(pkg, user.uid);
  await upsertRecord(CLOUD_COLLECTIONS.examPackages, docId, createData, updateData);
}

export async function syncScheduleToCloud(
  schedule: ExamScheduleConfig,
  user: User
): Promise<void> {
  const { docId, createData, updateData } = serializeSchedule(schedule, user.uid);
  await upsertRecord(CLOUD_COLLECTIONS.schedules, docId, createData, updateData);
}

export async function deleteScheduleFromCloud(scheduleId: string): Promise<void> {
  const docId = sanitizeFirestoreId(scheduleId, 'sch');
  try {
    await deleteDoc(doc(db, CLOUD_COLLECTIONS.schedules, docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${CLOUD_COLLECTIONS.schedules}/${docId}`);
  }
}

export async function syncActivityLogToCloud(
  log: ExamActivityLog,
  user: User
): Promise<void> {
  const { docId, createData, updateData } = serializeActivityLog(log, user.uid);
  await upsertRecord(CLOUD_COLLECTIONS.activityLogs, docId, createData, updateData);
}

export async function deleteActivityLogFromCloud(logId: string): Promise<void> {
  const docId = sanitizeFirestoreId(logId, 'log');
  try {
    await deleteDoc(doc(db, CLOUD_COLLECTIONS.activityLogs, docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${CLOUD_COLLECTIONS.activityLogs}/${docId}`);
  }
}

export async function syncRetakeRequestToCloud(
  request: RetakeRequest,
  user: User
): Promise<void> {
  const { docId, createData, updateData } = serializeRetakeRequest(request, user.uid);
  await upsertRecord(CLOUD_COLLECTIONS.retakeRequests, docId, createData, updateData);
}

/**
 * Stores an uploaded 2210×315 GIF banner as bounded chunks in Firestore so
 * Live Published and all devices display the exact banner uploaded in Preview mode.
 */
export async function syncBannerBinaryToCloud(
  bannerVersion: string,
  rawBase64: string,
  user: User
): Promise<number> {
  const cleanVer = sanitizeFirestoreId(bannerVersion, 'bver').slice(0, 64);
  const cleaned = rawBase64.replace(/^data:image\/gif;base64,/i, '').trim();
  if (!cleaned) return 0;

  const chunks: string[] = [];
  for (let i = 0; i < cleaned.length; i += BANNER_CHUNK_CHAR_SIZE) {
    chunks.push(cleaned.slice(i, i + BANNER_CHUNK_CHAR_SIZE));
  }
  if (chunks.length > MAX_BANNER_CHUNKS) {
    throw new Error(
      'GIF banner exceeds the maximum cloud sync size (~11 MB). Please compress the GIF slightly or use a public Google Drive link.'
    );
  }

  try {
    // Write new version chunks first so readers never see partial data
    for (let i = 0; i < chunks.length; i += 20) {
      const batch = writeBatch(db);
      const end = Math.min(i + 20, chunks.length);
      for (let idx = i; idx < end; idx++) {
        const docId = sanitizeFirestoreId(`banner_${cleanVer}_${idx}`, 'bchunk');
        const ref = doc(db, BANNER_CHUNKS_COLLECTION, docId);
        batch.set(ref, {
          id: docId,
          workspaceId: PORTAL_WORKSPACE_ID,
          ownerUid: user.uid,
          bannerVersion: cleanVer,
          chunkIndex: idx,
          totalChunks: chunks.length,
          chunkData: chunks[idx],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    // Best-effort cleanup of older banner chunks to keep Firestore storage tidy
    try {
      const existingSnap = await getDocs(
        query(
          collection(db, BANNER_CHUNKS_COLLECTION),
          where('workspaceId', '==', PORTAL_WORKSPACE_ID),
          limit(MAX_BANNER_CHUNKS * 2)
        )
      );
      const staleDocs = existingSnap.docs.filter(
        (d) => String(d.data().bannerVersion || '') !== cleanVer
      );
      for (let i = 0; i < staleDocs.length; i += 400) {
        const delBatch = writeBatch(db);
        staleDocs.slice(i, i + 400).forEach((d) => delBatch.delete(d.ref));
        await delBatch.commit();
      }
    } catch {
      // Non-blocking cleanup
    }

    return chunks.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, BANNER_CHUNKS_COLLECTION);
  }
}

/**
 * Fetches all chunks of a specific bannerVersion via exact point reads
 * (zero composite indexes required) and returns the reassembled base64 GIF string.
 */
export async function fetchBannerBinaryFromCloud(
  bannerVersion: string,
  chunkCount: number
): Promise<string | null> {
  const cleanVer = sanitizeFirestoreId(bannerVersion, 'bver').slice(0, 64);
  const count = Math.min(MAX_BANNER_CHUNKS, Math.max(0, Math.round(chunkCount)));
  if (!cleanVer || count <= 0) return null;

  try {
    const snaps = await Promise.all(
      Array.from({ length: count }, (_, idx) => {
        const docId = sanitizeFirestoreId(`banner_${cleanVer}_${idx}`, 'bchunk');
        return getDoc(doc(db, BANNER_CHUNKS_COLLECTION, docId));
      })
    );

    const parts: string[] = [];
    for (const snap of snaps) {
      if (!snap.exists()) return null;
      const chunkData = snap.data()?.chunkData;
      if (typeof chunkData !== 'string' || !chunkData) return null;
      parts.push(chunkData);
    }
    return parts.join('');
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${BANNER_CHUNKS_COLLECTION}/${cleanVer}`);
  }
}

export async function deleteBannerBinaryFromCloud(): Promise<void> {
  try {
    const snap = await getDocs(
      query(
        collection(db, BANNER_CHUNKS_COLLECTION),
        where('workspaceId', '==', PORTAL_WORKSPACE_ID),
        limit(MAX_BANNER_CHUNKS * 2)
      )
    );
    if (snap.empty) return;
    for (let i = 0; i < snap.docs.length; i += 400) {
      const delBatch = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach((d) => delBatch.delete(d.ref));
      await delBatch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, BANNER_CHUNKS_COLLECTION);
  }
}

/**
 * Uploads a full workspace (used for first-time empty cloud seeding,
 * Auto Cloud Sync manual/reconnect upsert, Super Admin backup restore, or sample reset).
 * Preserves immutable `createdAt` fields by using `batch.update` on existing docs
 * when `clearExistingFirst` is false.
 */
export async function pushFullWorkspaceToCloud(
  payload: FullWorkspacePayload,
  user: User,
  clearExistingFirst = false
): Promise<{ syncedCount: number; syncedAt: string }> {
  try {
    const existingIdsByCol = new Map<string, Set<string>>();
    const cols = Object.values(CLOUD_COLLECTIONS);
    await Promise.all(
      cols.map(async (colName) => {
        const snap = await getDocs(scopedCollectionQuery(colName, user));
        const set = new Set<string>();
        for (const d of snap.docs) {
          set.add(d.id);
        }
        existingIdsByCol.set(colName, set);
      })
    );

    const rawOps: Array<{
      col: string;
      docId: string;
      createData: Record<string, unknown>;
      updateData: Record<string, unknown>;
    }> = [];

    const cfg = serializePortalConfig(payload.schoolYear, user, {
      schoolName: payload.schoolName,
      portalBanner: payload.portalBanner,
    });
    rawOps.push({
      col: CLOUD_COLLECTIONS.portalConfig,
      docId: cfg.docId,
      createData: cfg.createData,
      updateData: cfg.updateData,
    });

    for (const acc of payload.accounts) {
      const s = serializeAccount(acc, user.uid);
      rawOps.push({
        col: CLOUD_COLLECTIONS.accounts,
        docId: s.docId,
        createData: s.createData,
        updateData: s.updateData,
      });
    }
    for (const st of payload.students) {
      const s = serializeStudent(st, user.uid);
      rawOps.push({
        col: CLOUD_COLLECTIONS.students,
        docId: s.docId,
        createData: s.createData,
        updateData: s.updateData,
      });
    }
    for (const rec of payload.assessments) {
      const s = serializeAssessment(rec, user.uid);
      rawOps.push({
        col: CLOUD_COLLECTIONS.assessments,
        docId: s.docId,
        createData: s.createData,
        updateData: s.updateData,
      });
    }
    for (const pkg of payload.examPackages) {
      const s = serializeExamPackage(pkg, user.uid);
      rawOps.push({
        col: CLOUD_COLLECTIONS.examPackages,
        docId: s.docId,
        createData: s.createData,
        updateData: s.updateData,
      });
    }
    for (const sch of payload.schedules) {
      const s = serializeSchedule(sch, user.uid);
      rawOps.push({
        col: CLOUD_COLLECTIONS.schedules,
        docId: s.docId,
        createData: s.createData,
        updateData: s.updateData,
      });
    }
    for (const log of payload.activityLogs) {
      const s = serializeActivityLog(log, user.uid);
      rawOps.push({
        col: CLOUD_COLLECTIONS.activityLogs,
        docId: s.docId,
        createData: s.createData,
        updateData: s.updateData,
      });
    }
    for (const req of payload.retakeRequests) {
      const s = serializeRetakeRequest(req, user.uid);
      rawOps.push({
        col: CLOUD_COLLECTIONS.retakeRequests,
        docId: s.docId,
        createData: s.createData,
        updateData: s.updateData,
      });
    }

    // Deduplicate by col/docId so a single batch never writes the same doc twice
    const dedupMap = new Map<string, (typeof rawOps)[number]>();
    for (const op of rawOps) {
      dedupMap.set(`${op.col}/${op.docId}`, op);
    }
    const ops = Array.from(dedupMap.values());

    // Detect any pre-existing legacy docs (created before workspaceId was added) by exact docId
    // so we use batch.update (preserving immutable createdAt & ownerUid) instead of batch.set
    const missingFromWorkspaceQuery = ops.filter(
      (op) => !existingIdsByCol.get(op.col)?.has(op.docId)
    );
    for (let i = 0; i < missingFromWorkspaceQuery.length; i += 25) {
      const slice = missingFromWorkspaceQuery.slice(i, i + 25);
      await Promise.all(
        slice.map(async (op) => {
          try {
            const snap = await getDoc(doc(db, op.col, op.docId));
            if (snap.exists()) {
              let set = existingIdsByCol.get(op.col);
              if (!set) {
                set = new Set<string>();
                existingIdsByCol.set(op.col, set);
              }
              set.add(op.docId);
            }
          } catch {
            // If unreadable, let the write path report the exact path error
          }
        })
      );
    }

    let syncedCount = 0;

    // Commit in batches of 400 with per-doc fallback on batch error
    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = writeBatch(db);
      let chunkOps = 0;

      for (const op of chunk) {
        const ref = doc(db, op.col, op.docId);
        const existingSet = existingIdsByCol.get(op.col);
        const exists = Boolean(existingSet?.has(op.docId));

        if (exists) {
          batch.update(ref, op.updateData);
        } else {
          batch.set(ref, op.createData);
        }
        chunkOps += 1;
      }

      if (chunkOps > 0) {
        try {
          await batch.commit();
          syncedCount += chunkOps;
        } catch {
          // Fall back to individual upserts so valid docs sync and any failing doc reports its exact path
          for (const op of chunk) {
            await upsertRecord(op.col, op.docId, op.createData, op.updateData);
            syncedCount += 1;
          }
        }
      }
    }

    // When replacing the old cloud data store, remove obsolete documents not present in the pushed workspace
    // AFTER all current records have been upserted so other connected devices never see an empty state.
    if (clearExistingFirst) {
      const pushedIdsByCol = new Map<string, Set<string>>();
      for (const op of ops) {
        let set = pushedIdsByCol.get(op.col);
        if (!set) {
          set = new Set<string>();
          pushedIdsByCol.set(op.col, set);
        }
        set.add(op.docId);
      }
      const staleRefs: Array<ReturnType<typeof doc>> = [];
      for (const [colName, existingSet] of existingIdsByCol.entries()) {
        const keepSet = pushedIdsByCol.get(colName);
        for (const existingId of existingSet) {
          if (!keepSet?.has(existingId)) {
            staleRefs.push(doc(db, colName, existingId));
          }
        }
      }
      for (let i = 0; i < staleRefs.length; i += 400) {
        const delBatch = writeBatch(db);
        staleRefs.slice(i, i + 400).forEach((ref) => delBatch.delete(ref));
        await delBatch.commit();
      }
    }

    return {
      syncedCount,
      syncedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'workspace_batch_sync');
  }
}

export interface DirtyWorkspaceSlices {
  portalConfig?: {
    schoolName?: string;
    schoolYear: string;
    portalBanner?: PortalBannerConfig | null;
  };
  accounts?: UserAccount[];
  students?: StudentRecord[];
  assessments?: SectionAssessment[];
  examPackages?: SubjectExamPackage[];
  schedules?: ExamScheduleConfig[];
  activityLogs?: ExamActivityLog[];
  retakeRequests?: RetakeRequest[];
}

/**
 * Targeted Auto Cloud Sync writer: synchronizes ONLY the workspace collections
 * that actually changed in Preview, preserving immutable createdAt fields and
 * keeping Firestore read/write usage minimal.
 */
export async function syncChangedWorkspaceSlicesToCloud(
  slices: DirtyWorkspaceSlices,
  user: User
): Promise<{ syncedCount: number; syncedAt: string }> {
  const rawOps: Array<{
    col: string;
    docId: string;
    createData: Record<string, unknown>;
    updateData: Record<string, unknown>;
  }> = [];
  const touchedCols = new Set<string>();

  if (slices.portalConfig) {
    const cfg = serializePortalConfig(slices.portalConfig.schoolYear, user, {
      schoolName: slices.portalConfig.schoolName,
      portalBanner: slices.portalConfig.portalBanner,
    });
    touchedCols.add(CLOUD_COLLECTIONS.portalConfig);
    rawOps.push({
      col: CLOUD_COLLECTIONS.portalConfig,
      docId: cfg.docId,
      createData: cfg.createData,
      updateData: cfg.updateData,
    });
  }
  if (slices.accounts) {
    touchedCols.add(CLOUD_COLLECTIONS.accounts);
    for (const acc of slices.accounts) {
      const s = serializeAccount(acc, user.uid);
      rawOps.push({ col: CLOUD_COLLECTIONS.accounts, ...s });
    }
  }
  if (slices.students) {
    touchedCols.add(CLOUD_COLLECTIONS.students);
    for (const st of slices.students) {
      const s = serializeStudent(st, user.uid);
      rawOps.push({ col: CLOUD_COLLECTIONS.students, ...s });
    }
  }
  if (slices.assessments) {
    touchedCols.add(CLOUD_COLLECTIONS.assessments);
    for (const rec of slices.assessments) {
      const s = serializeAssessment(rec, user.uid);
      rawOps.push({ col: CLOUD_COLLECTIONS.assessments, ...s });
    }
  }
  if (slices.examPackages) {
    touchedCols.add(CLOUD_COLLECTIONS.examPackages);
    for (const pkg of slices.examPackages) {
      const s = serializeExamPackage(pkg, user.uid);
      rawOps.push({ col: CLOUD_COLLECTIONS.examPackages, ...s });
    }
  }
  if (slices.schedules) {
    touchedCols.add(CLOUD_COLLECTIONS.schedules);
    for (const sch of slices.schedules) {
      const s = serializeSchedule(sch, user.uid);
      rawOps.push({ col: CLOUD_COLLECTIONS.schedules, ...s });
    }
  }
  if (slices.activityLogs) {
    touchedCols.add(CLOUD_COLLECTIONS.activityLogs);
    for (const log of slices.activityLogs) {
      const s = serializeActivityLog(log, user.uid);
      rawOps.push({ col: CLOUD_COLLECTIONS.activityLogs, ...s });
    }
  }
  if (slices.retakeRequests) {
    touchedCols.add(CLOUD_COLLECTIONS.retakeRequests);
    for (const req of slices.retakeRequests) {
      const s = serializeRetakeRequest(req, user.uid);
      rawOps.push({ col: CLOUD_COLLECTIONS.retakeRequests, ...s });
    }
  }

  if (rawOps.length === 0) {
    return { syncedCount: 0, syncedAt: new Date().toISOString() };
  }

  try {
    const existingIdsByCol = new Map<string, Set<string>>();
    await Promise.all(
      Array.from(touchedCols).map(async (colName) => {
        const snap = await getDocs(scopedCollectionQuery(colName, user));
        const set = new Set<string>();
        for (const d of snap.docs) set.add(d.id);
        existingIdsByCol.set(colName, set);
      })
    );

    const dedupMap = new Map<string, (typeof rawOps)[number]>();
    for (const op of rawOps) {
      dedupMap.set(`${op.col}/${op.docId}`, op);
    }
    const ops = Array.from(dedupMap.values());

    // Verify any doc not returned by workspaceId query by exact docId before set vs update
    const missing = ops.filter((op) => !existingIdsByCol.get(op.col)?.has(op.docId));
    for (let i = 0; i < missing.length; i += 25) {
      await Promise.all(
        missing.slice(i, i + 25).map(async (op) => {
          try {
            const snap = await getDoc(doc(db, op.col, op.docId));
            if (snap.exists()) {
              let set = existingIdsByCol.get(op.col);
              if (!set) {
                set = new Set<string>();
                existingIdsByCol.set(op.col, set);
              }
              set.add(op.docId);
            }
          } catch {
            // Let write path report exact error if needed
          }
        })
      );
    }

    let syncedCount = 0;
    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const op of chunk) {
        const ref = doc(db, op.col, op.docId);
        if (existingIdsByCol.get(op.col)?.has(op.docId)) {
          batch.update(ref, op.updateData);
        } else {
          batch.set(ref, op.createData);
        }
      }
      try {
        await batch.commit();
        syncedCount += chunk.length;
      } catch {
        for (const op of chunk) {
          await upsertRecord(op.col, op.docId, op.createData, op.updateData);
          syncedCount += 1;
        }
      }
    }

    return { syncedCount, syncedAt: new Date().toISOString() };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'workspace_auto_delta_sync');
  }
}
