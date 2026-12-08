import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  Award,
  BarChart3,
  BookOpenCheck,
  Building2,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  GraduationCap,
  Image as ImageIcon,
  KeyRound,
  Layers,
  LogOut,
  Menu,
  Pencil,
  Plus,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  Department,
  ExamActivityLog,
  ExamScheduleConfig,
  PortalBannerConfig,
  RetakeRequest,
  SectionAssessment,
  SHSSubjectCategory,
  StudentExamSubmission,
  StudentRecord,
  SubjectExamPackage,
  TermOption,
  UserAccount,
} from './types/assessment';
import {
  DEFAULT_SCHOOL_NAME,
  SCHOOL_YEAR,
  SEED_ACCOUNTS,
  SEED_ACTIVITY_LOGS,
  SEED_ASSESSMENTS,
  SEED_EXAM_PACKAGES,
  SEED_RETAKE_REQUESTS,
  SEED_SCHEDULES,
  SEED_STUDENTS,
} from './data/seedData';
import { OfficialAssessmentTable } from './components/OfficialAssessmentTable';
import { AdminConsolidatedView } from './components/AdminConsolidatedView';
import { UploadExcelModal } from './components/UploadExcelModal';
import { ExamSessionModal } from './components/ExamSessionModal';
import { EditSectionModal } from './components/EditSectionModal';
import { TOSQuestionnaireView } from './components/TOSQuestionnaireView';
import {
  EditCompetencyAnalysisPayload,
  EditItemAnalysisPayload,
  ItemAnalysisView,
} from './components/ItemAnalysisView';
import { StudentRegistryScheduleView } from './components/StudentRegistryScheduleView';
import { ActivityLogRetakesView } from './components/ActivityLogRetakesView';
import {
  PortalBackupPayload,
  SuperAdminSystemView,
} from './components/SuperAdminSystemView';
import { StudentExamPortalView } from './components/StudentExamPortalView';
import { TeacherStudentScoresView } from './components/TeacherStudentScoresView';
import {
  SaveTeacherProfilePayload,
  TeacherDepartmentSetupView,
} from './components/TeacherDepartmentSetupView';
import {
  GrenadeLoginScreen,
  TeacherInitialAssignment,
} from './components/GrenadeLoginScreen';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { PortalBannerManagerModal } from './components/PortalBannerManagerModal';
import {
  AutoCloudSyncControl,
  AutoCloudSyncSharedProps,
} from './components/AutoCloudSyncControl';
import { auth } from './firebase';
import {
  CloudSyncStatus,
  deleteAccountFromCloud,
  deleteActivityLogFromCloud,
  deleteAssessmentFromCloud,
  deleteBannerBinaryFromCloud,
  deleteScheduleFromCloud,
  deleteStudentFromCloud,
  DirtyWorkspaceSlices,
  ensureAutoCloudSession,
  ensureUserProfile,
  fetchBannerBinaryFromCloud,
  formatCloudSyncError,
  FullWorkspacePayload,
  isAnonymousAuthDisabledError,
  pushFullWorkspaceToCloud,
  sanitizeFirestoreId,
  signInWithGoogleForCloudSync,
  subscribeToCloudWorkspace,
  subscribeToPublicPublishedPortal,
  syncAccountToCloud,
  syncActivityLogToCloud,
  syncAssessmentToCloud,
  syncBannerBinaryToCloud,
  syncChangedWorkspaceSlicesToCloud,
  syncExamPackageToCloud,
  syncPortalConfigToCloud,
  syncRetakeRequestToCloud,
  syncScheduleToCloud,
  syncSchoolYearToCloud,
  syncStudentToCloud,
} from './services/cloudSyncService';
import {
  broadcastWorkspaceToLocalTabs,
  computeWorkspaceFingerprint,
  fetchServerWorkspaceState,
  getRealtimeClientId,
  loadLocalSyncMeta,
  pushServerWorkspaceState,
  saveLocalSyncMeta,
  sendWorkspaceBeacon,
  subscribeRealtimeWorkspace,
} from './services/realtimeSyncService';
import { downloadOfficialTemplate } from './utils/excelService';
import { applyAutoVanishCleanup } from './utils/examAutoVanish';
import {
  computeSchoolSummary,
  computeSectionStatsFromStudents,
  formatPct,
  formatSubjectDisplayTitle,
  inferDepartmentFromGrade,
  round2,
} from './utils/calculations';
import { isHashedPassword } from './utils/passwordAuth';

const STORAGE_KEYS = {
  schoolName: 'sukod_portal_school_name_v3',
  schoolYear: 'sukod_portal_sy_v3',
  portalBanner: 'sukod_portal_banner_v1',
  accounts: 'sukod_portal_accounts_v3',
  students: 'sukod_portal_students_v3',
  assessments: 'sukod_portal_assessments_v3',
  packages: 'sukod_portal_packages_v3',
  schedules: 'sukod_portal_schedules_v3',
  activityLogs: 'sukod_portal_activity_logs_v3',
  retakeRequests: 'sukod_portal_retake_requests_v3',
};

const STUDENT_PORTAL_ACCOUNT_ID = 'student-portal-login';

const STUDENT_PORTAL_PLACEHOLDER: UserAccount = {
  id: STUDENT_PORTAL_ACCOUNT_ID,
  name: 'Student LRN Portal',
  role: 'student',
  title: 'Learner Examination Access (LRN + Password)',
  assignedSubjects: [],
};

type ActiveViewTab =
  | 'results'
  | 'department_setup'
  | 'student_scores'
  | 'pending'
  | 'tos_questionnaire'
  | 'item_analysis'
  | 'students_schedules'
  | 'activity_logs'
  | 'super_admin_system'
  | 'admin_sheets';

function loadStoredArray<T>(key: string, fallback: T[]): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function loadStoredString(key: string, fallback: string): string {
  try {
    const raw = localStorage.getItem(key);
    return raw && raw.trim() ? raw : fallback;
  } catch {
    return fallback;
  }
}

function loadStoredPortalBanner(key: string): PortalBannerConfig | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PortalBannerConfig>;
    if (parsed && typeof parsed.url === 'string' && parsed.url.trim()) {
      return {
        url: parsed.url.trim(),
        sourceType: parsed.sourceType === 'google' ? 'google' : 'local',
        sourceName:
          typeof parsed.sourceName === 'string' && parsed.sourceName.trim()
            ? parsed.sourceName.trim()
            : 'portal-banner.gif',
        googleUrl: typeof parsed.googleUrl === 'string' ? parsed.googleUrl : undefined,
        altText: typeof parsed.altText === 'string' ? parsed.altText : undefined,
        width: typeof parsed.width === 'number' ? parsed.width : 2210,
        height: typeof parsed.height === 'number' ? parsed.height : 315,
        bannerVersion:
          typeof parsed.bannerVersion === 'string' && parsed.bannerVersion.trim()
            ? parsed.bannerVersion.trim()
            : undefined,
        chunkCount:
          typeof parsed.chunkCount === 'number' && parsed.chunkCount > 0
            ? Math.round(parsed.chunkCount)
            : undefined,
        updatedAt:
          typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim()
            ? parsed.updatedAt
            : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function base64ToGifBlobUrl(base64: string): string {
  const clean = base64.replace(/^data:image\/[^;]+;base64,/i, '').replace(/\s+/g, '');
  const binaryString = atob(clean);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'image/gif' });
  return URL.createObjectURL(blob);
}

async function blobToRawBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Unable to read banner binary data.'));
    reader.readAsDataURL(blob);
  });
}

function normalizePortalAccounts(list: UserAccount[]): {
  accounts: UserAccount[];
  changedAccounts: UserAccount[];
} {
  const base = list.length > 0 ? list : SEED_ACCOUNTS;
  const changedAccounts: UserAccount[] = [];
  let hasChanged = false;

  const updated = base.map((acc) => {
    if (
      acc.id === 'admin-principal' &&
      acc.name.trim().toLowerCase().includes('carmela')
    ) {
      hasChanged = true;
      const renamed: UserAccount = {
        ...acc,
        name: 'RICO JAN C. GOMEZ',
        title: 'Super Admin · School Principal',
      };
      changedAccounts.push(renamed);
      return renamed;
    }
    return acc;
  });

  const seedAdditionalAdmin = SEED_ACCOUNTS.find(
    (a) => a.id === 'admin-coordinator'
  );
  const superAdminCount = updated.filter((a) => a.role === 'super_admin').length;
  const hasCoordinator = updated.some((a) => a.id === 'admin-coordinator');

  if (seedAdditionalAdmin && !hasCoordinator && superAdminCount < 2) {
    hasChanged = true;
    updated.push(seedAdditionalAdmin);
    changedAccounts.push(seedAdditionalAdmin);
  }

  return {
    accounts: hasChanged ? updated : base,
    changedAccounts,
  };
}

export default function App() {
  const [schoolName, setSchoolName] = useState<string>(() =>
    loadStoredString(STORAGE_KEYS.schoolName, DEFAULT_SCHOOL_NAME)
  );
  const [schoolYear, setSchoolYear] = useState<string>(() =>
    loadStoredString(STORAGE_KEYS.schoolYear, SCHOOL_YEAR)
  );
  const [portalBanner, setPortalBanner] = useState<PortalBannerConfig | null>(() =>
    loadStoredPortalBanner(STORAGE_KEYS.portalBanner)
  );
  const [bannerModalOpen, setBannerModalOpen] = useState<boolean>(false);
  const [editingSidebarSchool, setEditingSidebarSchool] = useState<boolean>(false);
  const [sidebarSchoolNameDraft, setSidebarSchoolNameDraft] = useState<string>('');
  const [sidebarSchoolYearDraft, setSidebarSchoolYearDraft] = useState<string>('');
  const [accounts, setAccounts] = useState<UserAccount[]>(() => {
    const loaded = loadStoredArray<UserAccount>(STORAGE_KEYS.accounts, SEED_ACCOUNTS);
    return normalizePortalAccounts(loaded).accounts;
  });
  const [students, setStudents] = useState<StudentRecord[]>(() =>
    loadStoredArray<StudentRecord>(STORAGE_KEYS.students, SEED_STUDENTS)
  );
  const [assessments, setAssessments] = useState<SectionAssessment[]>(() => {
    const loaded = loadStoredArray<SectionAssessment>(
      STORAGE_KEYS.assessments,
      SEED_ASSESSMENTS
    );
    return loaded.length > 0 ? loaded : SEED_ASSESSMENTS;
  });
  const [examPackages, setExamPackages] = useState<SubjectExamPackage[]>(() => {
    const loaded = loadStoredArray<SubjectExamPackage>(
      STORAGE_KEYS.packages,
      SEED_EXAM_PACKAGES
    );
    return loaded.length > 0 ? loaded : SEED_EXAM_PACKAGES;
  });
  const [schedules, setSchedules] = useState<ExamScheduleConfig[]>(() =>
    loadStoredArray<ExamScheduleConfig>(STORAGE_KEYS.schedules, SEED_SCHEDULES)
  );
  const [activityLogs, setActivityLogs] = useState<ExamActivityLog[]>(() =>
    loadStoredArray<ExamActivityLog>(STORAGE_KEYS.activityLogs, SEED_ACTIVITY_LOGS)
  );
  const [retakeRequests, setRetakeRequests] = useState<RetakeRequest[]>(() =>
    loadStoredArray<RetakeRequest>(STORAGE_KEYS.retakeRequests, SEED_RETAKE_REQUESTS)
  );

  const [activeAccountId, setActiveAccountId] = useState<string>(SEED_ACCOUNTS[0].id);
  const [selectedTerm, setSelectedTerm] = useState<TermOption>('Term 1');
  const [sheetTermFilter, setSheetTermFilter] = useState<TermOption | 'ALL'>('Term 1');
  const [activeTab, setActiveTab] = useState<ActiveViewTab>('results');
  const [questionnaireSubTab, setQuestionnaireSubTab] = useState<'manual' | 'upload'>(
    'manual'
  );
  const [selectedSubjectHeader, setSelectedSubjectHeader] =
    useState<string>('ENGLISH - 7');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Sidebar Assigned Subjects inline edit / delete state
  const [editingSidebarSubject, setEditingSidebarSubject] = useState<string | null>(null);
  const [editingSidebarSubjectValue, setEditingSidebarSubjectValue] = useState<string>('');
  const [confirmDeleteSidebarSubject, setConfirmDeleteSidebarSubject] = useState<string | null>(
    null
  );

  // Modals
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [changePasswordModalOpen, setChangePasswordModalOpen] = useState(false);
  const [examModalRecord, setExamModalRecord] = useState<SectionAssessment | null>(null);
  const [editModalState, setEditModalState] = useState<{
    open: boolean;
    record: SectionAssessment | null;
    isNew: boolean;
  }>({ open: false, record: null, isNew: false });

  // Interactive Grenade Login Gate & Always-On Background Cloud Sync State
  const [isPortalUnlocked, setIsPortalUnlocked] = useState<boolean>(false);
  const [authenticatedAccountId, setAuthenticatedAccountId] = useState<string | null>(null);
  const [directStudentLogin, setDirectStudentLogin] = useState<StudentRecord | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const autoCloudSyncEnabled = true;
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('connecting');
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [cloudSyncBusy, setCloudSyncBusy] = useState<boolean>(false);
  const [cloudUnsyncedCount, setCloudUnsyncedCount] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('sukod_cloud_pending_sync_v1') || '0');
      return Number.isFinite(saved) && saved > 0 ? Math.floor(saved) : 0;
    } catch {
      return 0;
    }
  });
  const [needsAnonymousAuthSetup, setNeedsAnonymousAuthSetup] = useState<boolean>(false);
  const [resolvedBannerImgSrc, setResolvedBannerImgSrc] = useState<string | null>(null);

  const bannerBlobUrlRef = useRef<string | null>(null);
  const hydratedBannerVersionRef = useRef<string>('');
  const backfilledBannerUrlRef = useRef<string>('');
  const pendingBannerUploadRef = useRef<{
    banner: PortalBannerConfig;
    base64: string;
  } | null>(null);
  const cloudHydratedRef = useRef<boolean>(false);
  const fullCloudHydratedRef = useRef<boolean>(false);
  const firebaseUserRef = useRef<User | null>(null);
  firebaseUserRef.current = firebaseUser;
  const autoConnectAttemptedRef = useRef<boolean>(false);
  const lastCloudSliceFingerprintsRef = useRef<Record<string, string>>({});
  const autoCloudDeltaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCloudFlushFnRef = useRef<(() => void) | null>(null);

  const hashCloudSlice = useCallback((value: unknown): string => {
    try {
      const str = JSON.stringify(value ?? null);
      let h1 = 0x811c9dc5;
      let h2 = 0x9e3779b9;
      for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= ch + i;
        h2 = Math.imul(h2, 0x85ebca6b);
      }
      return `${str.length}-${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
    } catch {
      return String(Date.now());
    }
  }, []);

  const recordAllCloudSliceFingerprints = useCallback(
    (ws: FullWorkspacePayload) => {
      lastCloudSliceFingerprintsRef.current = {
        portalConfig: hashCloudSlice({
          schoolName: ws.schoolName,
          schoolYear: ws.schoolYear,
          portalBanner: ws.portalBanner ?? null,
        }),
        accounts: hashCloudSlice(ws.accounts),
        students: hashCloudSlice(ws.students),
        assessments: hashCloudSlice(ws.assessments),
        examPackages: hashCloudSlice(ws.examPackages),
        schedules: hashCloudSlice(ws.schedules),
        activityLogs: hashCloudSlice(ws.activityLogs),
        retakeRequests: hashCloudSlice(ws.retakeRequests),
      };
    },
    [hashCloudSlice]
  );

  // Latest local state ref for initial empty cloud seed & sync
  const latestWorkspaceRef = useRef<FullWorkspacePayload>({
    schoolName,
    schoolYear,
    portalBanner,
    accounts,
    students,
    assessments,
    examPackages,
    schedules,
    activityLogs,
    retakeRequests,
  });
  latestWorkspaceRef.current = {
    schoolName,
    schoolYear,
    portalBanner,
    accounts,
    students,
    assessments,
    examPackages,
    schedules,
    activityLogs,
    retakeRequests,
  };

  // Notification banner
  const [notice, setNotice] = useState<string | null>(null);

  // Revoke any banner Blob ObjectURL on unmount
  useEffect(() => {
    return () => {
      if (bannerBlobUrlRef.current) {
        URL.revokeObjectURL(bannerBlobUrlRef.current);
        bannerBlobUrlRef.current = null;
      }
    };
  }, []);

  // Firebase Auth listener — automatically signs in silently (Anonymous Auth, no Google login)
  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      if (user) {
        setFirebaseUser(user);
        setNeedsAnonymousAuthSetup(false);
        return;
      }

      setFirebaseUser(null);
      if (!autoConnectAttemptedRef.current) {
        autoConnectAttemptedRef.current = true;
        setCloudSyncStatus('connecting');
        void ensureAutoCloudSession().catch((err) => {
          if (!active) return;
          if (isAnonymousAuthDisabledError(err)) {
            setNeedsAnonymousAuthSetup(true);
            setCloudSyncError(null);
            setCloudSyncStatus('synced');
            setLastCloudSyncAt((prev) => prev || new Date().toISOString());
            return;
          }
          setCloudSyncStatus('error');
          setCloudSyncError(formatCloudSyncError(err));
          console.error('Automatic Firebase session setup failed:', err);
        });
      } else {
        setCloudSyncStatus('synced');
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const cloudAdminMigrationDoneRef = useRef<boolean>(false);
  const lastCloudPushedFingerprintRef = useRef<string>('');
  const cloudReconnectPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Helper: ensures any local or pending GIF banner binary is uploaded to Firestore chunks
  const uploadPendingOrLocalBannerBinary = useCallback(
    async (
      banner: PortalBannerConfig | null | undefined,
      user: User
    ): Promise<PortalBannerConfig | null | undefined> => {
      if (!banner) return banner;

      const pending = pendingBannerUploadRef.current;
      if (pending && pending.base64) {
        const ver =
          pending.banner.bannerVersion ||
          banner.bannerVersion ||
          `b${Date.now()}`;
        const chunkCount = await syncBannerBinaryToCloud(ver, pending.base64, user);
        pendingBannerUploadRef.current = null;
        if (chunkCount > 0) {
          return { ...banner, bannerVersion: ver, chunkCount };
        }
        return banner;
      }

      // Auto-backfill a banner that was previously uploaded to Preview container disk before cloud chunk sync
      if (
        (!banner.chunkCount || banner.chunkCount <= 0) &&
        banner.url.startsWith('/api/banner/image')
      ) {
        try {
          const resp = await fetch(banner.url, { cache: 'no-store' });
          if (resp.ok) {
            const blob = await resp.blob();
            if (blob.size > 0) {
              const rawBase64 = await blobToRawBase64(blob);
              const ver = banner.bannerVersion || `b${Date.now()}`;
              const chunkCount = await syncBannerBinaryToCloud(ver, rawBase64, user);
              if (chunkCount > 0) {
                return { ...banner, bannerVersion: ver, chunkCount };
              }
            }
          }
        } catch {
          // Non-blocking fallback (e.g., on Live container where local disk image does not exist)
        }
      }

      return banner;
    },
    []
  );

  // Persist pending unsynced Preview change count so edits survive reload and auto-push to Firestore
  useEffect(() => {
    try {
      if (cloudUnsyncedCount > 0) {
        localStorage.setItem('sukod_cloud_pending_sync_v1', String(cloudUnsyncedCount));
      } else {
        localStorage.removeItem('sukod_cloud_pending_sync_v1');
      }
    } catch {
      // Ignore storage errors
    }
  }, [cloudUnsyncedCount]);

  // Immediate Live Published hydration for non-PII portal branding, GIF banner & published exam packages
  // even before Firebase Auth finishes (or if Anonymous Auth is not yet enabled on Live Published)
  useEffect(() => {
    if (firebaseUser) return;
    const unsubPublic = subscribeToPublicPublishedPortal({
      onHydrate: (partial) => {
        cloudHydratedRef.current = true;
        applyingRemoteUpdateRef.current = true;
        if (partial.schoolName) setSchoolName(partial.schoolName);
        if (partial.schoolYear) setSchoolYear(partial.schoolYear);
        if ('portalBanner' in partial) {
          setPortalBanner(partial.portalBanner ?? null);
        }
        if (partial.examPackages && partial.examPackages.length > 0) {
          setExamPackages(partial.examPackages);
        }
        if (partial.schedules) {
          setSchedules(partial.schedules);
        }
        setCloudSyncStatus('synced');
        setLastCloudSyncAt(new Date().toISOString());
      },
    });
    return () => {
      unsubPublic();
    };
  }, [firebaseUser]);

  // Bidirectional Real-Time Always-On Auto Cloud Sync (Preview <-> Live Published)
  useEffect(() => {
    if (!firebaseUser) {
      fullCloudHydratedRef.current = false;
      return;
    }

    let cancelled = false;
    let unsubCloud: (() => void) | null = null;
    fullCloudHydratedRef.current = false;

    setCloudSyncStatus('connecting');
    setCloudSyncError(null);

    void (async () => {
      try {
        await ensureUserProfile(firebaseUser);
        if (cancelled) return;

        unsubCloud = subscribeToCloudWorkspace(firebaseUser, {
          onHydrate: (partial) => {
            cloudHydratedRef.current = true;
            applyingRemoteUpdateRef.current = true;
            const prevWs = latestWorkspaceRef.current;
            if (partial.schoolName || partial.schoolYear || 'portalBanner' in partial) {
              const nextName = partial.schoolName || prevWs.schoolName;
              const nextSy = partial.schoolYear || prevWs.schoolYear;
              const nextBanner =
                'portalBanner' in partial ? partial.portalBanner ?? null : prevWs.portalBanner ?? null;
              lastCloudSliceFingerprintsRef.current.portalConfig = hashCloudSlice({
                schoolName: nextName,
                schoolYear: nextSy,
                portalBanner: nextBanner,
              });
            }
            if (partial.schoolName) setSchoolName(partial.schoolName);
            if (partial.schoolYear) setSchoolYear(partial.schoolYear);
            if ('portalBanner' in partial) {
              setPortalBanner(partial.portalBanner ?? null);
            }
            if (partial.accounts && partial.accounts.length > 0) {
              const normalized = normalizePortalAccounts(partial.accounts);
              lastCloudSliceFingerprintsRef.current.accounts = hashCloudSlice(normalized.accounts);
              setAccounts(normalized.accounts);
              if (
                normalized.changedAccounts.length > 0 &&
                !cloudAdminMigrationDoneRef.current
              ) {
                cloudAdminMigrationDoneRef.current = true;
                void (async () => {
                  for (const acc of normalized.changedAccounts) {
                    try {
                      await syncAccountToCloud(acc, firebaseUser);
                    } catch {
                      // Non-blocking migration sync
                    }
                  }
                })();
              }
            }
            if (partial.students) {
              lastCloudSliceFingerprintsRef.current.students = hashCloudSlice(partial.students);
              setStudents(partial.students);
            }
            if (partial.assessments) {
              lastCloudSliceFingerprintsRef.current.assessments = hashCloudSlice(partial.assessments);
              setAssessments(partial.assessments);
            }
            if (partial.examPackages) {
              lastCloudSliceFingerprintsRef.current.examPackages = hashCloudSlice(partial.examPackages);
              setExamPackages(partial.examPackages);
            }
            if (partial.schedules) {
              lastCloudSliceFingerprintsRef.current.schedules = hashCloudSlice(partial.schedules);
              setSchedules(partial.schedules);
            }
            if (partial.activityLogs) {
              lastCloudSliceFingerprintsRef.current.activityLogs = hashCloudSlice(partial.activityLogs);
              setActivityLogs(partial.activityLogs);
            }
            if (partial.retakeRequests) {
              lastCloudSliceFingerprintsRef.current.retakeRequests = hashCloudSlice(partial.retakeRequests);
              setRetakeRequests(partial.retakeRequests);
            }
            // Also bridge subsequent live Firestore changes into the active server workspace so
            // any unlinked phone/browser on Live Published receives updates immediately via SSE.
            if (fullCloudHydratedRef.current) {
              window.setTimeout(() => {
                if (cancelled) return;
                const snapNow = latestWorkspaceRef.current;
                const fpNow = computeWorkspaceFingerprint(snapNow);
                if (fpNow !== lastCommittedFingerprintRef.current) {
                  void pushServerWorkspaceState(snapNow, fpNow).then((res) => {
                    if (res.ok) {
                      lastCommittedFingerprintRef.current = fpNow;
                      if (typeof res.revision === 'number') {
                        lastSyncedRevisionRef.current = res.revision;
                      }
                    }
                  });
                }
              }, 250);
            }
          },
          onInitialEmpty: async () => {
            const current = latestWorkspaceRef.current;
            const enrichedBanner = await uploadPendingOrLocalBannerBinary(
              current.portalBanner,
              firebaseUser
            );
            const seedPayload: FullWorkspacePayload = {
              ...current,
              portalBanner: enrichedBanner ?? null,
            };
            if (
              enrichedBanner &&
              enrichedBanner.chunkCount &&
              enrichedBanner.chunkCount !== current.portalBanner?.chunkCount
            ) {
              setPortalBanner(enrichedBanner);
            }
            const res = await pushFullWorkspaceToCloud(
              seedPayload,
              firebaseUser,
              false
            );
            lastCloudPushedFingerprintRef.current =
              computeWorkspaceFingerprint(seedPayload);
            recordAllCloudSliceFingerprints(seedPayload);
            setCloudUnsyncedCount(0);
            setLastCloudSyncAt(res.syncedAt);
          },
          onAllCollectionsHydrated: () => {
            if (cancelled) return;
            const hydratedSnapshot = latestWorkspaceRef.current;
            recordAllCloudSliceFingerprints(hydratedSnapshot);
            fullCloudHydratedRef.current = true;
            // Bridge authoritative Cloud Firestore state into the container server so any
            // teacher or student device connected to Live Published receives all updates in real time.
            const hydratedFp = computeWorkspaceFingerprint(hydratedSnapshot);
            if (hydratedFp !== lastCommittedFingerprintRef.current) {
              void pushServerWorkspaceState(hydratedSnapshot, hydratedFp).then((res) => {
                if (res.ok) {
                  lastCommittedFingerprintRef.current = hydratedFp;
                  if (typeof res.revision === 'number') {
                    lastSyncedRevisionRef.current = res.revision;
                  }
                }
              });
            }
          },
          onSyncMeta: (meta) => {
            if (cancelled) return;
            setCloudSyncStatus(meta.status);
            if (meta.lastSyncedAt) {
              setLastCloudSyncAt(meta.lastSyncedAt);
            }
            if (meta.error) {
              setCloudSyncError(meta.error);
              console.error('Cloud sync notice:', meta.error);
            } else if (meta.status === 'synced') {
              setCloudSyncError(null);
            }
          },
        });
      } catch (err) {
        if (!cancelled) {
          setCloudSyncStatus('error');
          setCloudSyncError(formatCloudSyncError(err));
          console.error('Unable to initialize cloud sync:', err);
        }
      }
    })();

    return () => {
      cancelled = true;
      fullCloudHydratedRef.current = false;
      if (unsubCloud) unsubCloud();
    };
  }, [
    firebaseUser,
    uploadPendingOrLocalBannerBinary,
    hashCloudSlice,
    recordAllCloudSliceFingerprints,
  ]);

  // Hydrate cloud-chunked GIF banner into a local Blob ObjectURL so Preview and Live Published
  // render the exact animated 2210×315 GIF even across separate containers.
  useEffect(() => {
    if (!portalBanner) {
      if (bannerBlobUrlRef.current) {
        URL.revokeObjectURL(bannerBlobUrlRef.current);
        bannerBlobUrlRef.current = null;
      }
      hydratedBannerVersionRef.current = '';
      setResolvedBannerImgSrc(null);
      return;
    }

    if (
      portalBanner.bannerVersion &&
      portalBanner.chunkCount &&
      portalBanner.chunkCount > 0
    ) {
      if (
        hydratedBannerVersionRef.current === portalBanner.bannerVersion &&
        bannerBlobUrlRef.current
      ) {
        return;
      }

      let active = true;
      const targetVersion = portalBanner.bannerVersion;
      const targetChunkCount = portalBanner.chunkCount;

      void fetchBannerBinaryFromCloud(targetVersion, targetChunkCount)
        .then((rawBase64) => {
          if (!active || !rawBase64) return;
          const nextBlobUrl = base64ToGifBlobUrl(rawBase64);
          if (bannerBlobUrlRef.current) {
            URL.revokeObjectURL(bannerBlobUrlRef.current);
          }
          bannerBlobUrlRef.current = nextBlobUrl;
          hydratedBannerVersionRef.current = targetVersion;
          setResolvedBannerImgSrc(nextBlobUrl);
        })
        .catch((err) => {
          console.error('Unable to hydrate cloud GIF banner chunks:', err);
        });

      return () => {
        active = false;
      };
    }

    // Auto-backfill an existing local Preview banner (uploaded before cloud chunk sync) to Firestore
    if (
      firebaseUser &&
      portalBanner.url.startsWith('/api/banner/image') &&
      backfilledBannerUrlRef.current !== portalBanner.url
    ) {
      backfilledBannerUrlRef.current = portalBanner.url;
      let active = true;
      void uploadPendingOrLocalBannerBinary(portalBanner, firebaseUser)
        .then((enriched) => {
          if (!active || !enriched || !enriched.chunkCount) return;
          setPortalBanner(enriched);
          return syncPortalConfigToCloud(
            {
              schoolName: latestWorkspaceRef.current.schoolName,
              schoolYear: latestWorkspaceRef.current.schoolYear,
              portalBanner: enriched,
            },
            firebaseUser
          );
        })
        .catch(() => {
          // Non-blocking fallback
        });

      return () => {
        active = false;
      };
    }
  }, [
    firebaseUser,
    portalBanner,
    uploadPendingOrLocalBannerBinary,
  ]);

  // Debounced automatic push of pending local edits when connecting to Auto Cloud Sync
  useEffect(() => {
    if (cloudReconnectPushTimerRef.current) {
      clearTimeout(cloudReconnectPushTimerRef.current);
      cloudReconnectPushTimerRef.current = null;
    }

    if (
      !firebaseUser ||
      (cloudUnsyncedCount === 0 && !pendingBannerUploadRef.current) ||
      cloudSyncBusy
    ) {
      return;
    }

    cloudReconnectPushTimerRef.current = setTimeout(() => {
      cloudReconnectPushTimerRef.current = null;
      const snapshot = latestWorkspaceRef.current;

      setCloudSyncStatus('syncing');
      void (async () => {
        try {
          const enrichedBanner = await uploadPendingOrLocalBannerBinary(
            snapshot.portalBanner,
            firebaseUser
          );
          const payloadToPush: FullWorkspacePayload = {
            ...snapshot,
            portalBanner: enrichedBanner ?? null,
          };
          const fp = computeWorkspaceFingerprint(payloadToPush);
          if (
            fp === lastCloudPushedFingerprintRef.current &&
            !enrichedBanner?.chunkCount
          ) {
            setCloudUnsyncedCount(0);
            setCloudSyncStatus('synced');
            return;
          }
          if (
            enrichedBanner &&
            enrichedBanner.chunkCount &&
            enrichedBanner.chunkCount !== snapshot.portalBanner?.chunkCount
          ) {
            setPortalBanner(enrichedBanner);
          }
          const res = await pushFullWorkspaceToCloud(
            payloadToPush,
            firebaseUser,
            false
          );
          lastCloudPushedFingerprintRef.current = fp;
          recordAllCloudSliceFingerprints(payloadToPush);
          setCloudUnsyncedCount(0);
          setLastCloudSyncAt(res.syncedAt);
          setCloudSyncStatus('synced');
          setCloudSyncError(null);
        } catch (err) {
          setCloudSyncStatus('error');
          setCloudSyncError(formatCloudSyncError(err));
        }
      })();
    }, 1200);

    return () => {
      if (cloudReconnectPushTimerRef.current) {
        clearTimeout(cloudReconnectPushTimerRef.current);
        cloudReconnectPushTimerRef.current = null;
      }
    };
  }, [
    firebaseUser,
    cloudUnsyncedCount,
    cloudSyncBusy,
    uploadPendingOrLocalBannerBinary,
    recordAllCloudSliceFingerprints,
  ]);

  const runCloudSync = useCallback(
    (task: (user: User) => Promise<unknown>) => {
      if (!firebaseUser) {
        setCloudUnsyncedCount((prev) => prev + 1);
        return;
      }
      setCloudSyncStatus('syncing');
      void task(firebaseUser)
        .then(() => {
          lastCloudPushedFingerprintRef.current = computeWorkspaceFingerprint(
            latestWorkspaceRef.current
          );
          recordAllCloudSliceFingerprints(latestWorkspaceRef.current);
          setCloudSyncStatus('synced');
          setLastCloudSyncAt(new Date().toISOString());
          setCloudSyncError(null);
        })
        .catch((err) => {
          setCloudUnsyncedCount((prev) => prev + 1);
          setCloudSyncStatus('error');
          setCloudSyncError(formatCloudSyncError(err));
          console.error('Auto Cloud Sync write failed:', err);
        });
    },
    [firebaseUser, recordAllCloudSliceFingerprints]
  );

  const handleSignInGoogleCloudSync = useCallback(() => {
    if (cloudSyncBusy) return;
    setCloudSyncBusy(true);
    setCloudSyncError(null);
    setCloudSyncStatus('connecting');

    void signInWithGoogleForCloudSync()
      .then((user) => {
        setFirebaseUser(user);
        setNeedsAnonymousAuthSetup(false);
        setNotice(
          'Connected to Cloud Firestore. All saved Preview data is now synchronized with Live Published.'
        );
      })
      .catch((err) => {
        setCloudSyncStatus('error');
        setCloudSyncError(formatCloudSyncError(err));
      })
      .finally(() => {
        setCloudSyncBusy(false);
      });
  }, [cloudSyncBusy]);

  const handleRetryAutoConnectCloudSync = useCallback(() => {
    if (cloudSyncBusy) return;
    setCloudSyncBusy(true);
    setCloudSyncError(null);
    setCloudSyncStatus('connecting');

    void ensureAutoCloudSession()
      .then((user) => {
        setFirebaseUser(user);
        setNeedsAnonymousAuthSetup(false);
        setNotice(
          'Always-On Auto Cloud Sync connected. Preview changes will automatically sync to Live Published.'
        );
      })
      .catch((err) => {
        if (isAnonymousAuthDisabledError(err)) {
          setNeedsAnonymousAuthSetup(true);
        }
        setCloudSyncStatus('error');
        setCloudSyncError(formatCloudSyncError(err));
      })
      .finally(() => {
        setCloudSyncBusy(false);
      });
  }, [cloudSyncBusy]);

  // ==================== AUTOMATIC REAL-TIME AUTO-SYNC ON PREVIEW CHANGES ====================
  const initialFingerprintRef = useRef<string>(
    computeWorkspaceFingerprint(latestWorkspaceRef.current)
  );
  const lastCommittedFingerprintRef = useRef<string>(initialFingerprintRef.current);
  const lastSyncedRevisionRef = useRef<number>(loadLocalSyncMeta()?.revision ?? 0);
  const applyingRemoteUpdateRef = useRef<boolean>(false);
  const serverHydratedRef = useRef<boolean>(false);
  const pendingPushRef = useRef<{
    payload: FullWorkspacePayload;
    fingerprint: string;
  } | null>(null);
  const pushDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const readLocalStorageWorkspace = useCallback((): FullWorkspacePayload | null => {
    try {
      const sName = loadStoredString(STORAGE_KEYS.schoolName, DEFAULT_SCHOOL_NAME);
      const sy = loadStoredString(STORAGE_KEYS.schoolYear, SCHOOL_YEAR);
      const accs = loadStoredArray<UserAccount>(STORAGE_KEYS.accounts, []);
      if (accs.length === 0) return null;
      return {
        schoolName: sName,
        schoolYear: sy,
        portalBanner: loadStoredPortalBanner(STORAGE_KEYS.portalBanner),
        accounts: normalizePortalAccounts(accs).accounts,
        students: loadStoredArray<StudentRecord>(STORAGE_KEYS.students, SEED_STUDENTS),
        assessments: loadStoredArray<SectionAssessment>(
          STORAGE_KEYS.assessments,
          SEED_ASSESSMENTS
        ),
        examPackages: loadStoredArray<SubjectExamPackage>(
          STORAGE_KEYS.packages,
          SEED_EXAM_PACKAGES
        ),
        schedules: loadStoredArray<ExamScheduleConfig>(
          STORAGE_KEYS.schedules,
          SEED_SCHEDULES
        ),
        activityLogs: loadStoredArray<ExamActivityLog>(
          STORAGE_KEYS.activityLogs,
          SEED_ACTIVITY_LOGS
        ),
        retakeRequests: loadStoredArray<RetakeRequest>(
          STORAGE_KEYS.retakeRequests,
          SEED_RETAKE_REQUESTS
        ),
      };
    } catch {
      return null;
    }
  }, []);

  const applyRemoteWorkspacePayload = useCallback(
    (payload: FullWorkspacePayload, revision: number, updatedAt: string, fingerprint: string) => {
      // When authenticated Cloud Firestore is already hydrating all collections in real time,
      // never allow ephemeral container-local /api/workspace/state or SSE broadcasts to overwrite cloud data.
      if (cloudHydratedRef.current && firebaseUserRef.current) {
        return;
      }

      const normalizedAccounts =
        payload.accounts && payload.accounts.length > 0
          ? normalizePortalAccounts(payload.accounts).accounts
          : SEED_ACCOUNTS;

      const normalizedPayload: FullWorkspacePayload = {
        schoolName: payload.schoolName || DEFAULT_SCHOOL_NAME,
        schoolYear: payload.schoolYear || SCHOOL_YEAR,
        portalBanner: 'portalBanner' in payload ? payload.portalBanner ?? null : null,
        accounts: normalizedAccounts,
        students: Array.isArray(payload.students) ? payload.students : SEED_STUDENTS,
        assessments:
          Array.isArray(payload.assessments) && payload.assessments.length > 0
            ? payload.assessments
            : SEED_ASSESSMENTS,
        examPackages:
          Array.isArray(payload.examPackages) && payload.examPackages.length > 0
            ? payload.examPackages
            : SEED_EXAM_PACKAGES,
        schedules: Array.isArray(payload.schedules) ? payload.schedules : SEED_SCHEDULES,
        activityLogs: Array.isArray(payload.activityLogs)
          ? payload.activityLogs
          : SEED_ACTIVITY_LOGS,
        retakeRequests: Array.isArray(payload.retakeRequests)
          ? payload.retakeRequests
          : SEED_RETAKE_REQUESTS,
      };

      const normalizedFp = computeWorkspaceFingerprint(normalizedPayload);
      applyingRemoteUpdateRef.current = true;
      lastCommittedFingerprintRef.current = normalizedFp;
      lastSyncedRevisionRef.current = Math.max(lastSyncedRevisionRef.current, revision);
      pendingPushRef.current = null;
      if (pushDebounceTimerRef.current) {
        clearTimeout(pushDebounceTimerRef.current);
        pushDebounceTimerRef.current = null;
      }

      // Preserve Firestore-hydrated public fields (school branding, GIF banner, published exam packages & schedules)
      if (!cloudHydratedRef.current) {
        setSchoolName(normalizedPayload.schoolName || DEFAULT_SCHOOL_NAME);
        setSchoolYear(normalizedPayload.schoolYear);
        if ('portalBanner' in payload) {
          setPortalBanner(normalizedPayload.portalBanner ?? null);
        }
        setExamPackages(normalizedPayload.examPackages);
        setSchedules(normalizedPayload.schedules);
      }
      setAccounts(normalizedPayload.accounts);
      setStudents(normalizedPayload.students);
      setAssessments(normalizedPayload.assessments);
      setActivityLogs(normalizedPayload.activityLogs);
      setRetakeRequests(normalizedPayload.retakeRequests);

      saveLocalSyncMeta({
        revision: lastSyncedRevisionRef.current,
        updatedAt: updatedAt || new Date().toISOString(),
        fingerprint: fingerprint || normalizedFp,
        clientId: getRealtimeClientId(),
      });
    },
    []
  );

  const handleManualCloudSyncNow = useCallback(() => {
    if (cloudSyncBusy) return;
    setCloudSyncBusy(true);
    setCloudSyncStatus('syncing');
    setCloudSyncError(null);

    const snapshot = latestWorkspaceRef.current;
    void (async () => {
      try {
        const activeUser = firebaseUser;

        if (activeUser) {
          const enrichedBanner = await uploadPendingOrLocalBannerBinary(
            snapshot.portalBanner,
            activeUser
          );
          const payloadToPush: FullWorkspacePayload = {
            ...snapshot,
            portalBanner: enrichedBanner ?? null,
          };
          if (
            enrichedBanner &&
            enrichedBanner.chunkCount &&
            enrichedBanner.chunkCount !== snapshot.portalBanner?.chunkCount
          ) {
            setPortalBanner(enrichedBanner);
          }

          // Replace old cloud data store with the full current Preview workspace
          const res = await pushFullWorkspaceToCloud(
            payloadToPush,
            activeUser,
            true
          );

          const fp = computeWorkspaceFingerprint(payloadToPush);
          const serverRes = await pushServerWorkspaceState(payloadToPush, fp);
          if (serverRes.ok) {
            lastCommittedFingerprintRef.current = fp;
            if (typeof serverRes.revision === 'number') {
              lastSyncedRevisionRef.current = serverRes.revision;
            }
          }

          lastCloudPushedFingerprintRef.current = fp;
          recordAllCloudSliceFingerprints(payloadToPush);
          setCloudUnsyncedCount(0);
          setLastCloudSyncAt(res.syncedAt);
          setCloudSyncStatus('synced');
          setNotice(
            `Cloud Synced: All changes saved and synced to Google Cloud Firestore (${res.syncedCount} records updated for all devices & browsers).`
          );
          return;
        }

        // No Gmail sign-in required: synchronize seamlessly with live server workspace & refresh latest data
        const localFp = computeWorkspaceFingerprint(snapshot);
        const serverEnvelope = await fetchServerWorkspaceState();
        const localMeta = loadLocalSyncMeta();
        const serverUpdatedAt = serverEnvelope?.updatedAt || '';
        const localUpdatedAt = localMeta?.updatedAt || '';

        if (
          serverEnvelope?.initialized &&
          serverEnvelope.payload &&
          serverEnvelope.fingerprint &&
          serverEnvelope.fingerprint !== localFp &&
          (!localUpdatedAt || serverUpdatedAt > localUpdatedAt)
        ) {
          applyRemoteWorkspacePayload(
            serverEnvelope.payload,
            serverEnvelope.revision,
            serverEnvelope.updatedAt,
            serverEnvelope.fingerprint
          );
          const syncedAt = serverEnvelope.updatedAt || new Date().toISOString();
          setCloudUnsyncedCount(0);
          setLastCloudSyncAt(syncedAt);
          setCloudSyncStatus('synced');
          setNotice(
            'Loaded the latest published server data. Sign in once under Link Cloud Sync to pull live updates directly from Google Cloud Firestore.'
          );
          return;
        }

        const serverRes = await pushServerWorkspaceState(snapshot, localFp);
        const syncedAt = serverRes.updatedAt || new Date().toISOString();
        if (serverRes.ok) {
          lastCommittedFingerprintRef.current = localFp;
          if (typeof serverRes.revision === 'number') {
            lastSyncedRevisionRef.current = serverRes.revision;
          }
          saveLocalSyncMeta({
            revision: lastSyncedRevisionRef.current,
            updatedAt: syncedAt,
            fingerprint: localFp,
            clientId: getRealtimeClientId(),
          });
        }
        setCloudUnsyncedCount(0);
        setLastCloudSyncAt(syncedAt);
        setCloudSyncStatus('synced');
        setNotice(
          'Saved to this server. Sign in once under Link Cloud Sync to sync directly with Google Cloud Firestore across devices.'
        );
      } catch (err) {
        setCloudSyncStatus('error');
        setCloudSyncError(formatCloudSyncError(err));
      } finally {
        setCloudSyncBusy(false);
      }
    })();
  }, [
    firebaseUser,
    cloudSyncBusy,
    uploadPendingOrLocalBannerBinary,
    recordAllCloudSliceFingerprints,
    applyRemoteWorkspacePayload,
  ]);

  const autoCloudSyncProps: AutoCloudSyncSharedProps = useMemo(
    () => ({
      firebaseUser,
      autoCloudSyncEnabled,
      status: cloudSyncStatus,
      lastSyncedAt: lastCloudSyncAt,
      error: cloudSyncError,
      busy: cloudSyncBusy,
      pendingLocalChanges: cloudUnsyncedCount,
      needsAnonymousAuthSetup,
      onRetryAutoConnect: handleRetryAutoConnectCloudSync,
      onSignInGoogleSync: handleSignInGoogleCloudSync,
      onSyncNow: handleManualCloudSyncNow,
      onDismissError: () => setCloudSyncError(null),
    }),
    [
      firebaseUser,
      autoCloudSyncEnabled,
      cloudSyncStatus,
      lastCloudSyncAt,
      cloudSyncError,
      cloudSyncBusy,
      cloudUnsyncedCount,
      needsAnonymousAuthSetup,
      handleRetryAutoConnectCloudSync,
      handleSignInGoogleCloudSync,
      handleManualCloudSyncNow,
    ]
  );

  // Initial server hydration + live SSE / BroadcastChannel / storage auto-sync subscription
  useEffect(() => {
    let active = true;

    void (async () => {
      const localSnapshot = latestWorkspaceRef.current;
      const localFp = computeWorkspaceFingerprint(localSnapshot);
      const localMeta = loadLocalSyncMeta();
      const serverEnvelope = await fetchServerWorkspaceState();
      if (!active) return;

      if (serverEnvelope?.initialized && serverEnvelope.payload) {
        // Only skip server baseline hydration when ALL 8 collections are authenticated & hydrated from Firestore.
        // Partial public Firestore listeners (portal_config, exam_packages, schedules) must NOT block
        // loading the full published Preview workspace (accounts, assessments, students, logs, retakes).
        if (fullCloudHydratedRef.current && firebaseUserRef.current) {
          lastCommittedFingerprintRef.current = localFp;
          lastSyncedRevisionRef.current = serverEnvelope.revision;
          serverHydratedRef.current = true;
          return;
        }
        const serverFp =
          serverEnvelope.fingerprint || computeWorkspaceFingerprint(serverEnvelope.payload);
        const BASELINE_VER_KEY = 'sukod_portal_baseline_ver_v1';
        let storedBaselineVer = '';
        try {
          storedBaselineVer = localStorage.getItem(BASELINE_VER_KEY) || '';
        } catch {
          storedBaselineVer = '';
        }
        const serverBaselineVer = serverEnvelope.baselineVersion || '';
        const serverHasNewerBaseline =
          Boolean(serverBaselineVer) && serverBaselineVer !== storedBaselineVer;
        const localStillHasDemoSeed =
          localSnapshot.accounts.some((a) => a.id === 'teacher-english') &&
          !serverEnvelope.payload.accounts.some((a) => a.id === 'teacher-english');

        const localHasNewerUnsyncedEdits =
          !serverHasNewerBaseline &&
          !localStillHasDemoSeed &&
          Boolean(localMeta?.updatedAt) &&
          Boolean(serverEnvelope.updatedAt) &&
          localMeta!.updatedAt > serverEnvelope.updatedAt &&
          localFp !== serverFp;

        if (localHasNewerUnsyncedEdits) {
          const pushed = await pushServerWorkspaceState(localSnapshot, localFp);
          if (active && pushed.ok) {
            lastCommittedFingerprintRef.current = localFp;
            lastSyncedRevisionRef.current = pushed.revision ?? serverEnvelope.revision + 1;
            saveLocalSyncMeta({
              revision: lastSyncedRevisionRef.current,
              updatedAt: pushed.updatedAt || new Date().toISOString(),
              fingerprint: localFp,
              clientId: getRealtimeClientId(),
            });
          }
        } else if (serverFp !== localFp || serverHasNewerBaseline || localStillHasDemoSeed) {
          applyRemoteWorkspacePayload(
            serverEnvelope.payload,
            serverEnvelope.revision,
            serverEnvelope.updatedAt,
            serverFp
          );
        } else {
          lastCommittedFingerprintRef.current = serverFp;
          lastSyncedRevisionRef.current = serverEnvelope.revision;
        }

        if (serverBaselineVer) {
          try {
            localStorage.setItem(BASELINE_VER_KEY, serverBaselineVer);
          } catch {
            // Ignore storage errors
          }
        }
        if (!firebaseUserRef.current) {
          setCloudSyncStatus('synced');
          setLastCloudSyncAt(
            (prev) => prev || serverEnvelope.updatedAt || new Date().toISOString()
          );
        }
      } else {
        // Seed server automatically on first run so all other devices & tabs receive this state
        const pushed = await pushServerWorkspaceState(localSnapshot, localFp);
        if (active && pushed.ok) {
          lastCommittedFingerprintRef.current = localFp;
          lastSyncedRevisionRef.current = pushed.revision ?? 1;
          saveLocalSyncMeta({
            revision: lastSyncedRevisionRef.current,
            updatedAt: pushed.updatedAt || new Date().toISOString(),
            fingerprint: localFp,
            clientId: getRealtimeClientId(),
          });
        }
      }

      serverHydratedRef.current = true;
    })();

    const unsubscribeRealtime = subscribeRealtimeWorkspace({
      getLocalFingerprint: () => computeWorkspaceFingerprint(latestWorkspaceRef.current),
      getLocalRevision: () => lastSyncedRevisionRef.current,
      readLocalStorageWorkspace,
      onRemoteUpdate: (update) => {
        if (!active) return;
        applyRemoteWorkspacePayload(
          update.payload,
          update.revision,
          update.updatedAt,
          update.fingerprint
        );
      },
    });

    return () => {
      active = false;
      unsubscribeRealtime();
    };
  }, [applyRemoteWorkspacePayload, readLocalStorageWorkspace]);

  // Hydrate server-persisted GIF banner metadata on mount without ever wiping out a cloud-synced banner
  useEffect(() => {
    let active = true;
    void fetch('/api/banner/meta', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { banner?: PortalBannerConfig | null } | null) => {
        if (!active || !data || !data.banner) return;
        setPortalBanner((prev) => (prev ? prev : data.banner ?? null));
      })
      .catch(() => {
        // Non-blocking fallback
      });
    return () => {
      active = false;
    };
  }, []);

  // Persist locally & auto-sync every preview/workspace change in real time
  useEffect(() => {
    const snapshot: FullWorkspacePayload = {
      schoolName,
      schoolYear,
      portalBanner,
      accounts,
      students,
      assessments,
      examPackages,
      schedules,
      activityLogs,
      retakeRequests,
    };

    try {
      localStorage.setItem(STORAGE_KEYS.schoolName, schoolName);
      localStorage.setItem(STORAGE_KEYS.schoolYear, schoolYear);
      if (portalBanner) {
        localStorage.setItem(STORAGE_KEYS.portalBanner, JSON.stringify(portalBanner));
      } else {
        localStorage.removeItem(STORAGE_KEYS.portalBanner);
      }
      localStorage.setItem(STORAGE_KEYS.accounts, JSON.stringify(accounts));
      localStorage.setItem(STORAGE_KEYS.students, JSON.stringify(students));
      localStorage.setItem(STORAGE_KEYS.assessments, JSON.stringify(assessments));
      localStorage.setItem(STORAGE_KEYS.packages, JSON.stringify(examPackages));
      localStorage.setItem(STORAGE_KEYS.schedules, JSON.stringify(schedules));
      localStorage.setItem(STORAGE_KEYS.activityLogs, JSON.stringify(activityLogs));
      localStorage.setItem(STORAGE_KEYS.retakeRequests, JSON.stringify(retakeRequests));
    } catch {
      // Ignore storage quota errors
    }

    const fp = computeWorkspaceFingerprint(snapshot);

    if (applyingRemoteUpdateRef.current) {
      applyingRemoteUpdateRef.current = false;
      lastCommittedFingerprintRef.current = fp;
      return;
    }

    if (fp === lastCommittedFingerprintRef.current) {
      return;
    }

    const optimisticRev = lastSyncedRevisionRef.current + 1;
    const nowIso = new Date().toISOString();
    saveLocalSyncMeta({
      revision: optimisticRev,
      updatedAt: nowIso,
      fingerprint: fp,
      clientId: getRealtimeClientId(),
    });
    broadcastWorkspaceToLocalTabs(snapshot, fp, optimisticRev);

    pendingPushRef.current = { payload: snapshot, fingerprint: fp };

    if (pushDebounceTimerRef.current) {
      clearTimeout(pushDebounceTimerRef.current);
    }

    pushDebounceTimerRef.current = setTimeout(() => {
      pushDebounceTimerRef.current = null;
      const pending = pendingPushRef.current;
      if (!pending || pending.fingerprint === lastCommittedFingerprintRef.current) return;

      void pushServerWorkspaceState(pending.payload, pending.fingerprint).then((res) => {
        if (res.ok) {
          lastCommittedFingerprintRef.current = pending.fingerprint;
          if (typeof res.revision === 'number') {
            lastSyncedRevisionRef.current = res.revision;
          }
          if (pendingPushRef.current?.fingerprint === pending.fingerprint) {
            pendingPushRef.current = null;
          }
          saveLocalSyncMeta({
            revision: lastSyncedRevisionRef.current,
            updatedAt: res.updatedAt || new Date().toISOString(),
            fingerprint: pending.fingerprint,
            clientId: getRealtimeClientId(),
          });
        }
      });
    }, 300);

    return () => {
      if (pushDebounceTimerRef.current) {
        clearTimeout(pushDebounceTimerRef.current);
      }
    };
  }, [
    schoolName,
    schoolYear,
    portalBanner,
    accounts,
    students,
    assessments,
    examPackages,
    schedules,
    activityLogs,
    retakeRequests,
  ]);

  // Always-On Debounced Automatic Cloud Sync Watcher:
  // Automatically detects any modified slice in Preview (banner, school settings, accounts,
  // students, assessments, questionnaires/TOS, schedules, logs, retakes) and saves ONLY
  // the changed collection(s) to Firestore so Live Published stays up to date automatically.
  useEffect(() => {
    if (autoCloudDeltaTimerRef.current) {
      clearTimeout(autoCloudDeltaTimerRef.current);
      autoCloudDeltaTimerRef.current = null;
    }

    if (!firebaseUser || !fullCloudHydratedRef.current || cloudSyncBusy) {
      pendingCloudFlushFnRef.current = null;
      return;
    }

    const currentSliceHashes: Record<string, string> = {
      portalConfig: hashCloudSlice({
        schoolName,
        schoolYear,
        portalBanner: portalBanner ?? null,
      }),
      accounts: hashCloudSlice(accounts),
      students: hashCloudSlice(students),
      assessments: hashCloudSlice(assessments),
      examPackages: hashCloudSlice(examPackages),
      schedules: hashCloudSlice(schedules),
      activityLogs: hashCloudSlice(activityLogs),
      retakeRequests: hashCloudSlice(retakeRequests),
    };

    const prevHashes = lastCloudSliceFingerprintsRef.current;
    const dirtySlices: DirtyWorkspaceSlices = {};
    let hasDirty = false;

    if (currentSliceHashes.portalConfig !== prevHashes.portalConfig) {
      dirtySlices.portalConfig = { schoolName, schoolYear, portalBanner };
      hasDirty = true;
    }
    if (currentSliceHashes.accounts !== prevHashes.accounts) {
      dirtySlices.accounts = accounts;
      hasDirty = true;
    }
    if (currentSliceHashes.students !== prevHashes.students) {
      dirtySlices.students = students;
      hasDirty = true;
    }
    if (currentSliceHashes.assessments !== prevHashes.assessments) {
      dirtySlices.assessments = assessments;
      hasDirty = true;
    }
    if (currentSliceHashes.examPackages !== prevHashes.examPackages) {
      dirtySlices.examPackages = examPackages;
      hasDirty = true;
    }
    if (currentSliceHashes.schedules !== prevHashes.schedules) {
      dirtySlices.schedules = schedules;
      hasDirty = true;
    }
    if (currentSliceHashes.activityLogs !== prevHashes.activityLogs) {
      dirtySlices.activityLogs = activityLogs;
      hasDirty = true;
    }
    if (currentSliceHashes.retakeRequests !== prevHashes.retakeRequests) {
      dirtySlices.retakeRequests = retakeRequests;
      hasDirty = true;
    }

    if (!hasDirty) {
      pendingCloudFlushFnRef.current = null;
      return;
    }

    const executeAutoCloudDeltaSync = () => {
      if (autoCloudDeltaTimerRef.current) {
        clearTimeout(autoCloudDeltaTimerRef.current);
        autoCloudDeltaTimerRef.current = null;
      }
      pendingCloudFlushFnRef.current = null;

      setCloudSyncStatus('syncing');
      void (async () => {
        try {
          const payloadSlices: DirtyWorkspaceSlices = { ...dirtySlices };
          if (payloadSlices.portalConfig) {
            const enrichedBanner = await uploadPendingOrLocalBannerBinary(
              payloadSlices.portalConfig.portalBanner,
              firebaseUser
            );
            payloadSlices.portalConfig = {
              ...payloadSlices.portalConfig,
              portalBanner: enrichedBanner ?? null,
            };
          }
          const res = await syncChangedWorkspaceSlicesToCloud(payloadSlices, firebaseUser);
          lastCloudSliceFingerprintsRef.current = {
            ...lastCloudSliceFingerprintsRef.current,
            ...currentSliceHashes,
          };
          lastCloudPushedFingerprintRef.current = computeWorkspaceFingerprint(
            latestWorkspaceRef.current
          );
          setCloudUnsyncedCount(0);
          setLastCloudSyncAt(res.syncedAt);
          setCloudSyncStatus('synced');
          setCloudSyncError(null);
        } catch (err) {
          setCloudUnsyncedCount((prev) => prev + 1);
          setCloudSyncStatus('error');
          setCloudSyncError(formatCloudSyncError(err));
        }
      })();
    };

    pendingCloudFlushFnRef.current = executeAutoCloudDeltaSync;
    autoCloudDeltaTimerRef.current = setTimeout(executeAutoCloudDeltaSync, 1500);

    return () => {
      if (autoCloudDeltaTimerRef.current) {
        clearTimeout(autoCloudDeltaTimerRef.current);
        autoCloudDeltaTimerRef.current = null;
      }
    };
  }, [
    firebaseUser,
    cloudSyncBusy,
    schoolName,
    schoolYear,
    portalBanner,
    accounts,
    students,
    assessments,
    examPackages,
    schedules,
    activityLogs,
    retakeRequests,
    hashCloudSlice,
    uploadPendingOrLocalBannerBinary,
  ]);

  // Flush any pending preview edits (both local server & Cloud Firestore) immediately on tab hide / page close
  useEffect(() => {
    const flushPendingChanges = () => {
      if (pendingCloudFlushFnRef.current) {
        pendingCloudFlushFnRef.current();
      }
      const pending = pendingPushRef.current;
      if (!pending || pending.fingerprint === lastCommittedFingerprintRef.current) return;
      if (pushDebounceTimerRef.current) {
        clearTimeout(pushDebounceTimerRef.current);
        pushDebounceTimerRef.current = null;
      }
      const sent = sendWorkspaceBeacon(pending.payload, pending.fingerprint);
      if (!sent) {
        void pushServerWorkspaceState(pending.payload, pending.fingerprint, {
          keepalive: true,
        });
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingChanges();
      }
    };

    window.addEventListener('pagehide', flushPendingChanges);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', flushPendingChanges);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5500);
    return () => clearTimeout(t);
  }, [notice]);

  const activeAccount: UserAccount = useMemo(() => {
    if (activeAccountId === STUDENT_PORTAL_ACCOUNT_ID) {
      return STUDENT_PORTAL_PLACEHOLDER;
    }
    return accounts.find((a) => a.id === activeAccountId) ?? accounts[0] ?? SEED_ACCOUNTS[0];
  }, [activeAccountId, accounts]);

  const authenticatedAccount: UserAccount | null = useMemo(() => {
    if (!authenticatedAccountId) return null;
    if (authenticatedAccountId === STUDENT_PORTAL_ACCOUNT_ID) {
      return STUDENT_PORTAL_PLACEHOLDER;
    }
    return accounts.find((a) => a.id === authenticatedAccountId) ?? null;
  }, [authenticatedAccountId, accounts]);

  const isAuthenticatedSuperAdmin = authenticatedAccount?.role === 'super_admin';
  const isSuperAdmin = activeAccount.role === 'super_admin';
  const isTeacher = activeAccount.role === 'teacher';
  const isStudentMode = activeAccount.role === 'student';

  const allAvailableSubjects = useMemo(() => {
    const set = new Set<string>();
    accounts.forEach((a) => a.assignedSubjects.forEach((s) => set.add(s)));
    assessments.forEach((r) => set.add(r.subjectHeader));
    examPackages.forEach((p) => {
      if (p.subjectHeader && p.subjectHeader.toUpperCase() !== 'ALL') {
        set.add(p.subjectHeader);
      }
    });
    schedules.forEach((sc) => {
      if (sc.subjectHeader) set.add(sc.subjectHeader);
    });
    return Array.from(set).sort();
  }, [accounts, assessments, examPackages, schedules]);

  const availableSectionsForLogin = useMemo(() => {
    const map = new Map<
      string,
      { section: string; gradeLevel: string; department: 'JHS' | 'SHS' }
    >();
    const registerOption = (
      section: string | undefined,
      gradeLevel: string | undefined,
      department: 'JHS' | 'SHS' | undefined
    ) => {
      const cleanSec = (section || '').trim().toUpperCase();
      const cleanGrade = (gradeLevel || '').trim();
      if (!cleanSec || !cleanGrade) return;
      const dept = department || inferDepartmentFromGrade(cleanGrade);
      const key = `${dept}__${cleanGrade.toLowerCase()}__${cleanSec}`;
      if (!map.has(key)) {
        map.set(key, { section: cleanSec, gradeLevel: cleanGrade, department: dept });
      }
    };
    assessments.forEach((r) => registerOption(r.section, r.gradeLevel, r.department));
    schedules.forEach((sc) => registerOption(sc.section, sc.gradeLevel, sc.department));
    students.forEach((s) => registerOption(s.section, s.gradeLevel, s.department));
    accounts.forEach((a) =>
      registerOption(a.adviserSection, a.adviserGradeLevel, a.department)
    );
    return Array.from(map.values()).sort((a, b) => a.section.localeCompare(b.section));
  }, [assessments, schedules, students, accounts]);

  // Records scoped to the selected term
  const termRecords = useMemo(
    () => assessments.filter((r) => r.term === selectedTerm),
    [assessments, selectedTerm]
  );

  // Teacher Account records across ALL terms: strictly isolated to this teacher's own account
  const teacherAllTermRecords = useMemo(() => {
    if (!isTeacher) return assessments;
    return assessments.filter((r) => {
      if (r.teacherId === activeAccount.id) return true;
      const ownedByAnotherTeacher =
        Boolean(r.teacherId) &&
        r.teacherId !== activeAccount.id &&
        accounts.some((a) => a.id === r.teacherId && a.role === 'teacher');
      return !ownedByAnotherTeacher && activeAccount.assignedSubjects.includes(r.subjectHeader);
    });
  }, [assessments, activeAccount, isTeacher, accounts]);

  // Teacher Account records scoped to the selected term
  const teacherRecords = useMemo(() => {
    if (!isTeacher) return termRecords;
    return teacherAllTermRecords.filter((r) => r.term === selectedTerm);
  }, [termRecords, teacherAllTermRecords, selectedTerm, isTeacher]);

  const teacherSchedules = useMemo(() => {
    if (!isTeacher) return schedules;
    const allowedSecIds = new Set(teacherAllTermRecords.map((r) => r.id));
    const allowedSubjects = new Set(activeAccount.assignedSubjects);
    return schedules.filter(
      (sc) =>
        allowedSecIds.has(sc.sectionAssessmentId) ||
        allowedSubjects.has(sc.subjectHeader)
    );
  }, [isTeacher, schedules, teacherAllTermRecords, activeAccount.assignedSubjects]);

  const visibleSubjectHeaders = useMemo(() => {
    const source = isSuperAdmin ? assessments : teacherAllTermRecords;
    const set = new Set<string>();
    if (isTeacher) {
      activeAccount.assignedSubjects.forEach((s) => set.add(s));
    }
    source.forEach((r) => set.add(r.subjectHeader));
    if (isSuperAdmin) {
      examPackages.forEach((p) => {
        if (p.subjectHeader && p.subjectHeader.toUpperCase() !== 'ALL') {
          set.add(p.subjectHeader);
        }
      });
      schedules.forEach((sc) => {
        if (sc.subjectHeader) set.add(sc.subjectHeader);
      });
    }
    return Array.from(set).sort();
  }, [
    activeAccount,
    isSuperAdmin,
    isTeacher,
    assessments,
    teacherAllTermRecords,
    examPackages,
    schedules,
  ]);

  useEffect(() => {
    if (
      visibleSubjectHeaders.length > 0 &&
      !visibleSubjectHeaders.includes(selectedSubjectHeader)
    ) {
      setSelectedSubjectHeader(visibleSubjectHeaders[0]);
    }
  }, [visibleSubjectHeaders, selectedSubjectHeader]);

  // Attention badge count for Activity Logs & Retakes (locked exams + pending retake requests)
  const attentionAlertCount = useMemo(() => {
    const scopedLogs = isSuperAdmin
      ? activityLogs
      : activityLogs.filter((l) =>
          activeAccount.assignedSubjects.includes(l.subjectHeader)
        );
    const scopedRetakes = isSuperAdmin
      ? retakeRequests
      : retakeRequests.filter((r) =>
          activeAccount.assignedSubjects.includes(r.subjectHeader)
        );
    const lockedCount = scopedLogs.filter((l) => l.isLocked).length;
    const pendingRetakes = scopedRetakes.filter((r) => r.status === 'pending').length;
    return lockedCount + pendingRetakes;
  }, [isSuperAdmin, activityLogs, retakeRequests, activeAccount]);

  const handleAccountSwitch = (accountId: string) => {
    setActiveAccountId(accountId);
    setActiveTab('results');
    setMobileMenuOpen(false);
    const acc = accounts.find((a) => a.id === accountId);
    if (acc?.role === 'teacher' && acc.assignedSubjects.length > 0) {
      setSelectedSubjectHeader(acc.assignedSubjects[0]);
    }
  };

  const handleLogout = () => {
    setMobileMenuOpen(false);
    setChangePasswordModalOpen(false);
    setDirectStudentLogin(null);
    setAuthenticatedAccountId(null);
    setActiveTab('results');
    setIsPortalUnlocked(false);
  };

  const handleCreateAccountFromLogin = (
    acc: UserAccount,
    initialAssignments?: TeacherInitialAssignment[]
  ) => {
    const normalized: UserAccount = {
      ...acc,
      id: sanitizeFirestoreId(acc.id, acc.role === 'super_admin' ? 'admin' : 'teacher'),
    };
    const nowTs = Date.now();
    const nowIso = new Date().toISOString();

    const newTeacherRows: SectionAssessment[] =
      normalized.role === 'teacher' &&
      initialAssignments &&
      initialAssignments.length > 0
        ? initialAssignments.map((item, idx) => ({
            id: sanitizeFirestoreId(`sec-${nowTs}-${idx}`, 'sec'),
            subject: item.subject.trim().toUpperCase(),
            department: item.department,
            gradeLevel: item.gradeLevel,
            shsCategory:
              item.department === 'SHS' ? item.shsCategory : undefined,
            subjectHeader: item.subjectHeader,
            term: selectedTerm,
            schoolYear,
            section: item.section.trim().toUpperCase(),
            teacherId: normalized.id,
            teacherProfile: {
              name: normalized.profile?.name || normalized.name,
              age: normalized.profile?.age || '',
              sex: normalized.profile?.sex || '',
              civilStatus: normalized.profile?.civilStatus || 'Single',
              educationalAttainment:
                normalized.profile?.educationalAttainment || '',
              position: normalized.profile?.position || '',
              ipcrfSchoolYear:
                normalized.profile?.ipcrfSchoolYear || 'SY 2025-2026',
              ipcrfRating:
                normalized.profile?.ipcrfRating || 'Very Satisfactory',
            },
            examStatus: 'pending',
            totalItems: 50,
            actualTakers: 0,
            minScore: 0,
            maxScore: 0,
            average: 0,
            median: 0,
            stdDeviation: 0,
            mps: 0,
            proficiency: {
              highlyProficient: { male: 0, female: 0 },
              proficient: { male: 0, female: 0 },
              nearlyProficient: { male: 0, female: 0 },
              lowProficient: { male: 0, female: 0 },
              notProficient: { male: 0, female: 0 },
            },
            updatedAt: nowIso,
          }))
        : [];

    setAccounts((prev) => [...prev, normalized]);
    if (newTeacherRows.length > 0) {
      setAssessments((prev) => [...prev, ...newTeacherRows]);
    }
    runCloudSync(async (user) => {
      await syncAccountToCloud(normalized, user);
      for (const row of newTeacherRows) {
        await syncAssessmentToCloud(row, user);
      }
    });
    setDirectStudentLogin(null);
    setAuthenticatedAccountId(normalized.id);
    setActiveAccountId(normalized.id);
    setActiveTab('results');
    setSheetTermFilter(selectedTerm);
    if (normalized.role === 'teacher' && normalized.assignedSubjects.length > 0) {
      setSelectedSubjectHeader(normalized.assignedSubjects[0]);
    }
    setIsPortalUnlocked(true);
    setNotice(
      newTeacherRows.length > 0
        ? `Account created for ${normalized.name} with ${newTeacherRows.length} Profile of Subject Teacher row${
            newTeacherRows.length === 1 ? '' : 's'
          } and signed in automatically.`
        : `Account created for ${normalized.name} and signed in automatically.`
    );
  };

  const handleRegisterStudentFromLogin = (student: StudentRecord) => {
    const normalized: StudentRecord = {
      ...student,
      id: sanitizeFirestoreId(student.id, 'stu'),
    };
    setStudents((prev) => [normalized, ...prev]);
    runCloudSync((user) => syncStudentToCloud(normalized, user));
    setDirectStudentLogin(normalized);
    setAuthenticatedAccountId(STUDENT_PORTAL_ACCOUNT_ID);
    setActiveAccountId(STUDENT_PORTAL_ACCOUNT_ID);
    setIsPortalUnlocked(true);
    setNotice(
      `Registered ${normalized.fullName} (LRN ${normalized.lrn}) under ${normalized.gradeLevel} - ${normalized.section} and signed in automatically.`
    );
  };

  const handleUpdateAccountPassword = (
    accountId: string,
    payload: {
      email: string;
      passwordHash: string;
      passwordUpdatedAt: string;
      emailMessage: string;
    }
  ) => {
    const existing = latestWorkspaceRef.current.accounts.find((a) => a.id === accountId);
    if (!existing) return;
    const updated: UserAccount = {
      ...existing,
      email: payload.email,
      passwordHash: payload.passwordHash,
      passwordUpdatedAt: payload.passwordUpdatedAt,
    };
    setAccounts((prev) => prev.map((a) => (a.id === accountId ? updated : a)));
    runCloudSync((user) => syncAccountToCloud(updated, user));
    setNotice(payload.emailMessage);
  };

  const handleUpdateStudentPassword = (
    studentId: string,
    payload: {
      email: string;
      passwordHash: string;
      emailMessage: string;
    }
  ) => {
    const existing = latestWorkspaceRef.current.students.find((s) => s.id === studentId);
    if (!existing) return;
    const updated: StudentRecord = {
      ...existing,
      email: payload.email,
      password: payload.passwordHash,
    };
    setStudents((prev) => prev.map((s) => (s.id === studentId ? updated : s)));
    setDirectStudentLogin((prev) => (prev && prev.id === studentId ? updated : prev));
    runCloudSync((user) => syncStudentToCloud(updated, user));
    setNotice(payload.emailMessage);
  };

  // ==================== HANDLERS ====================
  const handleChangeSchoolYear = (nextSy: string) => {
    const cleanSy = nextSy.trim() || SCHOOL_YEAR;
    setSchoolYear(cleanSy);
    runCloudSync((user) => syncSchoolYearToCloud(cleanSy, user));
  };

  const handleChangeSchoolIdentity = (nextSchoolName: string, nextSchoolYear: string) => {
    const cleanName = nextSchoolName.trim() || DEFAULT_SCHOOL_NAME;
    const cleanSy = nextSchoolYear.trim() || SCHOOL_YEAR;
    setSchoolName(cleanName);
    setSchoolYear(cleanSy);
    runCloudSync((user) =>
      syncPortalConfigToCloud(
        { schoolName: cleanName, schoolYear: cleanSy, portalBanner },
        user
      )
    );
    setNotice(`Updated school header to ${cleanName} · ${cleanSy}.`);
  };

  const handlePortalBannerChange = (
    nextBanner: PortalBannerConfig | null,
    bannerBase64?: string
  ) => {
    if (!nextBanner) {
      if (bannerBlobUrlRef.current) {
        URL.revokeObjectURL(bannerBlobUrlRef.current);
        bannerBlobUrlRef.current = null;
      }
      hydratedBannerVersionRef.current = '';
      pendingBannerUploadRef.current = null;
      setResolvedBannerImgSrc(null);
      setPortalBanner(null);

      runCloudSync(async (user) => {
        await deleteBannerBinaryFromCloud();
        await syncPortalConfigToCloud(
          { schoolName, schoolYear, portalBanner: null },
          user
        );
      });
      setNotice('Portal GIF banner deleted from Preview and Live Published views.');
      return;
    }

    if (bannerBase64 && bannerBase64.trim()) {
      const ver = nextBanner.bannerVersion || `b${Date.now()}`;
      const stagedBanner: PortalBannerConfig = {
        ...nextBanner,
        bannerVersion: ver,
      };
      try {
        const nextBlobUrl = base64ToGifBlobUrl(bannerBase64);
        if (bannerBlobUrlRef.current) {
          URL.revokeObjectURL(bannerBlobUrlRef.current);
        }
        bannerBlobUrlRef.current = nextBlobUrl;
        hydratedBannerVersionRef.current = ver;
        setResolvedBannerImgSrc(nextBlobUrl);
      } catch {
        // Fall back to banner URL
      }

      pendingBannerUploadRef.current = {
        banner: stagedBanner,
        base64: bannerBase64,
      };
      setPortalBanner(stagedBanner);

      runCloudSync(async (user) => {
        const uploadedChunkCount = await syncBannerBinaryToCloud(
          ver,
          bannerBase64,
          user
        );
        const finalBanner: PortalBannerConfig = {
          ...stagedBanner,
          chunkCount: uploadedChunkCount > 0 ? uploadedChunkCount : stagedBanner.chunkCount,
        };
        pendingBannerUploadRef.current = null;
        setPortalBanner(finalBanner);
        await syncPortalConfigToCloud(
          { schoolName, schoolYear, portalBanner: finalBanner },
          user
        );
      });

      setNotice(
        `Portal GIF banner updated (${nextBanner.sourceName}) and synced to Cloud for both Preview and Live Published.`
      );
      return;
    }

    // Metadata-only edit (e.g., alt text update)
    setPortalBanner(nextBanner);
    runCloudSync((user) =>
      syncPortalConfigToCloud(
        { schoolName, schoolYear, portalBanner: nextBanner },
        user
      )
    );
    setNotice(
      `Portal GIF banner details updated (${nextBanner.sourceName}) and synced to Cloud.`
    );
  };

  const handleImportRecords = (
    imported: SectionAssessment[],
    replaceMatching: boolean
  ) => {
    const prevList = latestWorkspaceRef.current.assessments;
    const next = [...prevList];
    const syncedToPush: SectionAssessment[] = [];

    for (const incoming of imported) {
      const matchedTeacher = accounts.find(
        (a) =>
          a.role === 'teacher' &&
          a.assignedSubjects.includes(incoming.subjectHeader)
      );
      const enriched: SectionAssessment = {
        ...incoming,
        id: sanitizeFirestoreId(incoming.id, 'sec'),
        teacherId: matchedTeacher ? matchedTeacher.id : incoming.teacherId,
      };

      const existingIdx = next.findIndex(
        (r) =>
          r.subjectHeader === enriched.subjectHeader &&
          r.section.toUpperCase() === enriched.section.toUpperCase() &&
          r.term === enriched.term
      );

      if (existingIdx >= 0 && replaceMatching) {
        const merged = {
          ...enriched,
          id: sanitizeFirestoreId(next[existingIdx].id, 'sec'),
        };
        next[existingIdx] = merged;
        syncedToPush.push(merged);
      } else {
        next.push(enriched);
        syncedToPush.push(enriched);
      }
    }

    setAssessments(next);

    if (syncedToPush.length > 0) {
      runCloudSync(async (user) => {
        for (const rec of syncedToPush) {
          await syncAssessmentToCloud(rec, user);
        }
      });
    }

    if (imported.length > 0) {
      setSelectedTerm(imported[0].term);
      setSelectedSubjectHeader(imported[0].subjectHeader);
      setNotice(
        `Imported ${imported.length} section record${
          imported.length === 1 ? '' : 's'
        } and updated the Teacher & Admin tables.`
      );
    }
  };

  const handleSaveSection = (updated: SectionAssessment) => {
    const normalized: SectionAssessment = {
      ...updated,
      id: sanitizeFirestoreId(updated.id, 'sec'),
      examStatus: updated.examStatus ?? 'pending',
    };
    setAssessments((prev) => {
      const idx = prev.findIndex((r) => r.id === normalized.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = normalized;
        return copy;
      }
      return [...prev, normalized];
    });
    // Keep teacher's default profile synchronized when they edit their Profile of Subject Teacher row
    if (
      normalized.teacherId === activeAccount.id &&
      activeAccount.role === 'teacher'
    ) {
      const updatedAcc: UserAccount = {
        ...activeAccount,
        profile: { ...normalized.teacherProfile },
      };
      setAccounts((prev) =>
        prev.map((a) => (a.id === updatedAcc.id ? updatedAcc : a))
      );
      runCloudSync(async (user) => {
        await syncAssessmentToCloud(normalized, user);
        await syncAccountToCloud(updatedAcc, user);
      });
    } else {
      runCloudSync((user) => syncAssessmentToCloud(normalized, user));
    }
    setSelectedTerm(normalized.term);
    setSelectedSubjectHeader(normalized.subjectHeader);
    setActiveTab('results');
    setNotice(
      `Saved section assessment row ${normalized.subjectHeader} (${normalized.section}).`
    );
  };

  const handleCompleteExamReveal = (updated: SectionAssessment) => {
    const normalized: SectionAssessment = {
      ...updated,
      id: sanitizeFirestoreId(updated.id, 'sec'),
    };
    setAssessments((prev) =>
      prev.map((r) => (r.id === normalized.id ? normalized : r))
    );
    runCloudSync((user) => syncAssessmentToCloud(normalized, user));
    setSelectedSubjectHeader(normalized.subjectHeader);
    setNotice(
      `Exam graded for ${normalized.section} (${normalized.actualTakers} takers). Assessment Table, Admin Consolidated Results, and Item Analysis updated automatically.`
    );
  };

  const handleDeleteSection = (recordId: string) => {
    setAssessments((prev) => prev.filter((r) => r.id !== recordId));
    runCloudSync(() => deleteAssessmentFromCloud(recordId));
    setNotice('Section assessment record removed.');
  };

  const handleSaveSectionsBatch = (updatedRecords: SectionAssessment[]) => {
    if (updatedRecords.length === 0) return;
    const normalizedList: SectionAssessment[] = updatedRecords.map((rec) => ({
      ...rec,
      id: sanitizeFirestoreId(rec.id, 'sec'),
      examStatus: rec.examStatus ?? 'completed',
    }));

    setAssessments((prev) => {
      const next = [...prev];
      for (const normalized of normalizedList) {
        const idx = next.findIndex((r) => r.id === normalized.id);
        if (idx >= 0) {
          next[idx] = normalized;
        } else {
          next.push(normalized);
        }
      }
      return next;
    });

    runCloudSync(async (user) => {
      for (const normalized of normalizedList) {
        await syncAssessmentToCloud(normalized, user);
      }
    });

    setNotice(
      `Updated consolidated assessment data (${normalizedList.length} record${
        normalizedList.length === 1 ? '' : 's'
      } synced).`
    );
  };

  const handleDeleteSectionsBatch = (recordIds: string[], label?: string) => {
    if (recordIds.length === 0) return;
    const idSet = new Set(recordIds);
    setAssessments((prev) => prev.filter((r) => !idSet.has(r.id)));
    runCloudSync(async () => {
      for (const id of recordIds) {
        await deleteAssessmentFromCloud(id);
      }
    });
    setNotice(
      label
        ? `Removed ${recordIds.length} consolidated assessment record${
            recordIds.length === 1 ? '' : 's'
          } for ${label}.`
        : `Removed ${recordIds.length} assessment record${
            recordIds.length === 1 ? '' : 's'
          }.`
    );
  };

  const handleSaveTeacherProfile = (payload: SaveTeacherProfilePayload) => {
    const cleanFullName = payload.fullName.trim() || activeAccount.name;
    const cleanEmail = payload.email.trim().toLowerCase();
    const cleanSy = payload.schoolYear.trim() || schoolYear;
    const updatedProfile = {
      ...payload.profile,
      name: cleanFullName,
    };

    if (cleanSy !== schoolYear) {
      setSchoolYear(cleanSy);
      runCloudSync((user) => syncSchoolYearToCloud(cleanSy, user));
    }

    const nextAssigned = [...activeAccount.assignedSubjects];
    const nextSubjectMeta = { ...(activeAccount.subjectMeta || {}) };

    for (const item of payload.newAssignments) {
      if (!nextAssigned.includes(item.subjectHeader)) {
        nextAssigned.push(item.subjectHeader);
      }
      nextSubjectMeta[item.subjectHeader] = {
        department: item.department,
        gradeLevel: item.gradeLevel,
        shsCategory: item.department === 'SHS' ? item.shsCategory : undefined,
        schoolYear: item.schoolYear || cleanSy,
      };
    }

    const updatedAccount: UserAccount = {
      ...activeAccount,
      name: cleanFullName,
      email: cleanEmail || activeAccount.email,
      department: payload.department,
      title:
        payload.profile.position ||
        (payload.department === 'SHS'
          ? 'Senior High School Subject Teacher'
          : 'Junior High School Subject Teacher'),
      adviserGradeLevel: payload.adviserGradeLevel || undefined,
      adviserSection: payload.adviserSection || undefined,
      profile: updatedProfile,
      assignedSubjects: nextAssigned,
      subjectMeta: nextSubjectMeta,
    };

    setAccounts((prev) =>
      prev.map((a) => (a.id === updatedAccount.id ? updatedAccount : a))
    );

    const existingAssessments = latestWorkspaceRef.current.assessments;
    const updatedExistingRows: SectionAssessment[] = [];
    const refreshedAssessments = existingAssessments.map((row) => {
      if (row.teacherId !== activeAccount.id) return row;
      const nextRow: SectionAssessment = {
        ...row,
        teacherProfile: { ...updatedProfile },
        updatedAt: new Date().toISOString(),
      };
      updatedExistingRows.push(nextRow);
      return nextRow;
    });

    const newlyCreatedRows: SectionAssessment[] = [];
    const baseTs = Date.now();
    payload.newAssignments.forEach((item, idx) => {
      const alreadyExists = [...refreshedAssessments, ...newlyCreatedRows].some(
        (r) =>
          r.teacherId === activeAccount.id &&
          r.subjectHeader === item.subjectHeader &&
          r.section.toUpperCase() === item.section.toUpperCase() &&
          r.term === item.term
      );
      if (alreadyExists) return;

      newlyCreatedRows.push({
        id: sanitizeFirestoreId(`sec-${baseTs}-${idx}`, 'sec'),
        subject: item.subject,
        department: item.department,
        gradeLevel: item.gradeLevel,
        shsCategory: item.department === 'SHS' ? item.shsCategory : undefined,
        subjectHeader: item.subjectHeader,
        term: item.term,
        schoolYear: item.schoolYear || cleanSy,
        section: item.section,
        teacherId: activeAccount.id,
        teacherProfile: { ...updatedProfile },
        examStatus: 'pending',
        totalItems: 50,
        actualTakers: 0,
        minScore: 0,
        maxScore: 0,
        average: 0,
        median: 0,
        stdDeviation: 0,
        mps: 0,
        proficiency: {
          highlyProficient: { male: 0, female: 0 },
          proficient: { male: 0, female: 0 },
          nearlyProficient: { male: 0, female: 0 },
          lowProficient: { male: 0, female: 0 },
          notProficient: { male: 0, female: 0 },
        },
        updatedAt: new Date().toISOString(),
      });
    });

    if (updatedExistingRows.length > 0 || newlyCreatedRows.length > 0) {
      setAssessments([...refreshedAssessments, ...newlyCreatedRows]);
    }

    runCloudSync(async (user) => {
      await syncAccountToCloud(updatedAccount, user);
      for (const row of updatedExistingRows) {
        await syncAssessmentToCloud(row, user);
      }
      for (const row of newlyCreatedRows) {
        await syncAssessmentToCloud(row, user);
      }
    });

    setSelectedTerm(payload.term);
    setSheetTermFilter(payload.term);
    if (payload.newAssignments.length > 0) {
      const latestItem = payload.newAssignments[payload.newAssignments.length - 1];
      setSelectedSubjectHeader(latestItem.subjectHeader);
      setNotice(
        `Saved Teacher Profile for ${cleanFullName} and added ${
          newlyCreatedRows.length || payload.newAssignments.length
        } section assignment${
          (newlyCreatedRows.length || payload.newAssignments.length) === 1 ? '' : 's'
        } to your Profile of Subject Teachers table.`
      );
    } else {
      setNotice(
        `Saved Teacher Profile for ${cleanFullName} and updated all your Profile of Subject Teachers rows.`
      );
    }
  };

  const handleRenameAssignedSubject = (
    oldSubjectHeader: string,
    nextConfig: {
      subject: string;
      department?: Department;
      gradeLevel?: string;
      shsCategory?: SHSSubjectCategory;
      term?: TermOption;
      schoolYear?: string;
    }
  ) => {
    const cleanInput = nextConfig.subject.trim().toUpperCase();
    if (!cleanInput) return;

    const existingSample = latestWorkspaceRef.current.assessments.find(
      (r) =>
        r.subjectHeader === oldSubjectHeader &&
        (isSuperAdmin || r.teacherId === activeAccount.id)
    );
    const resolvedGrade =
      nextConfig.gradeLevel ||
      activeAccount.subjectMeta?.[oldSubjectHeader]?.gradeLevel ||
      existingSample?.gradeLevel ||
      `Grade ${oldSubjectHeader.match(/(7|8|9|10|11|12)\b/)?.[1] || '7'}`;
    const resolvedDept =
      nextConfig.department ||
      activeAccount.subjectMeta?.[oldSubjectHeader]?.department ||
      existingSample?.department ||
      inferDepartmentFromGrade(resolvedGrade);
    const resolvedShsCat =
      resolvedDept === 'SHS'
        ? nextConfig.shsCategory ||
          activeAccount.subjectMeta?.[oldSubjectHeader]?.shsCategory ||
          existingSample?.shsCategory
        : undefined;
    const gradeNum = resolvedGrade.replace(/\D/g, '') || (resolvedDept === 'SHS' ? '11' : '7');
    const newSubjectHeader = new RegExp(`\\b${gradeNum}\\b`).test(cleanInput)
      ? cleanInput
      : `${cleanInput} - ${gradeNum}`;
    const newSubjectName = cleanInput.split('-')[0].trim() || cleanInput;
    const resolvedSy = nextConfig.schoolYear || schoolYear;

    // Update account(s)
    const updatedAccounts: UserAccount[] = [];
    setAccounts((prev) =>
      prev.map((acc) => {
        if (!isSuperAdmin && acc.id !== activeAccount.id) return acc;
        if (!acc.assignedSubjects.includes(oldSubjectHeader) && acc.id !== activeAccount.id) {
          return acc;
        }
        const nextSubjects = Array.from(
          new Set(
            acc.assignedSubjects.map((s) =>
              s === oldSubjectHeader ? newSubjectHeader : s
            )
          )
        );
        const nextMeta = { ...(acc.subjectMeta || {}) };
        delete nextMeta[oldSubjectHeader];
        nextMeta[newSubjectHeader] = {
          department: resolvedDept,
          gradeLevel: resolvedGrade,
          shsCategory: resolvedShsCat,
          schoolYear: resolvedSy,
        };
        const updatedAcc: UserAccount = {
          ...acc,
          assignedSubjects: nextSubjects,
          subjectMeta: nextMeta,
        };
        updatedAccounts.push(updatedAcc);
        return updatedAcc;
      })
    );

    // Update assessments owned by this teacher (or all matching if Super Admin)
    const updatedAssessments: SectionAssessment[] = [];
    setAssessments((prev) =>
      prev.map((rec) => {
        if (rec.subjectHeader !== oldSubjectHeader) return rec;
        if (!isSuperAdmin && rec.teacherId && rec.teacherId !== activeAccount.id) {
          return rec;
        }
        const nextRec: SectionAssessment = {
          ...rec,
          subject: newSubjectName,
          subjectHeader: newSubjectHeader,
          department: resolvedDept,
          gradeLevel: resolvedGrade,
          shsCategory: resolvedShsCat,
          schoolYear: resolvedSy,
          updatedAt: new Date().toISOString(),
        };
        updatedAssessments.push(nextRec);
        return nextRec;
      })
    );

    // Update exam packages
    const updatedPackages: SubjectExamPackage[] = [];
    setExamPackages((prev) =>
      prev.map((pkg) => {
        if (pkg.subjectHeader !== oldSubjectHeader) return pkg;
        const nextPkg: SubjectExamPackage = {
          ...pkg,
          subject: newSubjectName,
          subjectHeader: newSubjectHeader,
          department: resolvedDept,
          gradeLevel: resolvedGrade,
          shsCategory: resolvedShsCat,
          updatedAt: new Date().toISOString(),
        };
        updatedPackages.push(nextPkg);
        return nextPkg;
      })
    );

    runCloudSync(async (user) => {
      for (const acc of updatedAccounts) await syncAccountToCloud(acc, user);
      for (const rec of updatedAssessments) await syncAssessmentToCloud(rec, user);
      for (const pkg of updatedPackages) await syncExamPackageToCloud(pkg, user);
    });

    if (selectedSubjectHeader === oldSubjectHeader) {
      setSelectedSubjectHeader(newSubjectHeader);
    }
    setNotice(`Updated assigned subject "${oldSubjectHeader}" to "${newSubjectHeader}".`);
  };

  const handleDeleteAssignedSubject = (subjectHeader: string) => {
    const updatedAccounts: UserAccount[] = [];
    setAccounts((prev) =>
      prev.map((acc) => {
        if (!isSuperAdmin && acc.id !== activeAccount.id) return acc;
        if (!acc.assignedSubjects.includes(subjectHeader)) return acc;
        const nextMeta = { ...(acc.subjectMeta || {}) };
        delete nextMeta[subjectHeader];
        const nextAcc: UserAccount = {
          ...acc,
          assignedSubjects: acc.assignedSubjects.filter((s) => s !== subjectHeader),
          subjectMeta: nextMeta,
        };
        updatedAccounts.push(nextAcc);
        return nextAcc;
      })
    );

    const idsToDelete: string[] = [];
    setAssessments((prev) =>
      prev.filter((rec) => {
        const isMatch =
          rec.subjectHeader === subjectHeader &&
          (isSuperAdmin || !rec.teacherId || rec.teacherId === activeAccount.id);
        if (isMatch) {
          idsToDelete.push(rec.id);
          return false;
        }
        return true;
      })
    );

    runCloudSync(async (user) => {
      for (const acc of updatedAccounts) await syncAccountToCloud(acc, user);
      for (const id of idsToDelete) await deleteAssessmentFromCloud(id);
    });

    setConfirmDeleteSidebarSubject(null);
    setNotice(`Deleted assigned subject "${subjectHeader}" and its section rows.`);
  };

  const handleSaveExamPackage = (
    pkg: SubjectExamPackage,
    options?: { silent?: boolean }
  ) => {
    const normalized: SubjectExamPackage = {
      ...pkg,
      id: sanitizeFirestoreId(pkg.id || `${pkg.subjectHeader}__${pkg.term}`, 'pkg'),
    };
    setExamPackages((prev) => {
      const idx = prev.findIndex(
        (p) => p.subjectHeader === normalized.subjectHeader && p.term === normalized.term
      );
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = normalized;
        return copy;
      }
      return [...prev, normalized];
    });
    if (normalized.targetItemCount && normalized.targetItemCount > 0) {
      const targetItems = normalized.targetItemCount;
      const updatedRows: SectionAssessment[] = latestWorkspaceRef.current.assessments
        .filter(
          (r) =>
            r.subjectHeader === normalized.subjectHeader &&
            r.term === normalized.term &&
            r.totalItems !== targetItems
        )
        .map((r) => ({ ...r, totalItems: targetItems }));
      if (updatedRows.length > 0) {
        const updatedMap = new Map(updatedRows.map((r) => [r.id, r]));
        setAssessments((prev) => prev.map((r) => updatedMap.get(r.id) ?? r));
      }
      runCloudSync(async (user) => {
        await syncExamPackageToCloud(normalized, user);
        for (const r of updatedRows) await syncAssessmentToCloud(r, user);
      });
    } else {
      runCloudSync((user) => syncExamPackageToCloud(normalized, user));
    }
    if (!options?.silent) {
      setNotice(
        `Saved Test Questionnaire & TOS for ${normalized.subjectHeader} (${normalized.term}) with original item sequence preserved.`
      );
    }
  };

  const handleAddStudent = (student: StudentRecord) => {
    const normalized: StudentRecord = {
      ...student,
      id: sanitizeFirestoreId(student.id, 'stu'),
    };
    setStudents((prev) => [normalized, ...prev]);
    runCloudSync((user) => syncStudentToCloud(normalized, user));
    setNotice(
      `Registered ${normalized.fullName} (LRN ${normalized.lrn}) under Section ${normalized.section}.`
    );
  };

  const handleDeleteStudent = (studentId: string) => {
    setStudents((prev) => prev.filter((s) => s.id !== studentId));
    runCloudSync(() => deleteStudentFromCloud(studentId));
    setNotice('Student removed from registry.');
  };

  const handleSaveSchedule = (schedule: ExamScheduleConfig) => {
    const normalized: ExamScheduleConfig = {
      ...schedule,
      id: sanitizeFirestoreId(schedule.id, 'sch'),
    };
    setSchedules((prev) => {
      const byIdIdx = prev.findIndex((s) => s.id === normalized.id);
      if (byIdIdx >= 0) {
        const copy = [...prev];
        copy[byIdIdx] = normalized;
        return copy;
      }
      const byTargetIdx = prev.findIndex(
        (s) =>
          s.sectionAssessmentId === normalized.sectionAssessmentId &&
          s.term === normalized.term
      );
      if (byTargetIdx >= 0) {
        const copy = [...prev];
        copy[byTargetIdx] = normalized;
        return copy;
      }
      return [normalized, ...prev];
    });
    runCloudSync((user) => syncScheduleToCloud(normalized, user));
    setNotice(
      `Saved Exam Schedule for ${normalized.subjectHeader} — ${normalized.section} (${normalized.term}).`
    );
  };

  // Automatic Exam Auto-Vanish Engine:
  // When an exam schedule reaches its configured autoVanishAt deadline, automatically remove
  // the Exam Schedule, Test Questionnaire, and TOS while strictly preserving Exam Results & Consolidated MPS.
  useEffect(() => {
    const runAutoVanishCheck = () => {
      const current = latestWorkspaceRef.current;
      const result = applyAutoVanishCleanup(
        current.schedules,
        current.examPackages,
        Date.now()
      );
      if (!result.changed) return;

      setSchedules(result.nextSchedules);
      if (result.clearedPackages.length > 0) {
        setExamPackages(result.nextExamPackages);
      }

      const activeUser = firebaseUserRef.current;
      if (activeUser) {
        for (const vanishedSc of result.vanishedSchedules) {
          void deleteScheduleFromCloud(vanishedSc.id).catch((err) => {
            console.error('Auto-vanish cloud schedule delete failed:', err);
          });
        }
        for (const clearedPkg of result.clearedPackages) {
          void syncExamPackageToCloud(clearedPkg, activeUser).catch((err) => {
            console.error('Auto-vanish cloud exam package clear failed:', err);
          });
        }
      }

      const vanishedNames = result.vanishedSchedules
        .map((s) => `${s.subjectHeader} (${s.section})`)
        .join(', ');
      setNotice(
        `Auto-Vanish completed for ${vanishedNames}: Exam Schedule, Questionnaire, and TOS have been removed. Exam Results and Consolidated MPS remain permanently saved.`
      );
    };

    runAutoVanishCheck();
    const timer = window.setInterval(runAutoVanishCheck, 30000);
    return () => window.clearInterval(timer);
  }, [schedules, examPackages]);

  const handleDeleteSchedule = (scheduleId: string) => {
    const target = schedules.find((s) => s.id === scheduleId);
    setSchedules((prev) => prev.filter((s) => s.id !== scheduleId));
    runCloudSync(() => deleteScheduleFromCloud(scheduleId));
    setNotice(
      target
        ? `Deleted Exam Schedule for ${target.subjectHeader} — ${target.section} (${target.term}).`
        : 'Examination schedule deleted.'
    );
  };

  const handleEnsureSectionForSchedule = (payload: {
    subject: string;
    subjectHeader: string;
    department: Department;
    gradeLevel: string;
    shsCategory?: SHSSubjectCategory;
    section: string;
    term: TermOption;
  }): SectionAssessment => {
    const cleanSection = payload.section.trim().toUpperCase();
    const cleanSubject = payload.subject.trim().toUpperCase();
    const cleanHeader = payload.subjectHeader.trim().toUpperCase();

    const existing = latestWorkspaceRef.current.assessments.find(
      (r) =>
        r.subjectHeader.toUpperCase() === cleanHeader &&
        r.section.toUpperCase() === cleanSection &&
        r.term === payload.term &&
        (!isTeacher || r.teacherId === activeAccount.id)
    );
    if (existing) {
      return existing;
    }

    const newRow: SectionAssessment = {
      id: sanitizeFirestoreId(`sec-${Date.now()}-${Math.floor(Math.random() * 1000)}`, 'sec'),
      subject: cleanSubject,
      department: payload.department,
      gradeLevel: payload.gradeLevel,
      shsCategory: payload.department === 'SHS' ? payload.shsCategory : undefined,
      subjectHeader: cleanHeader,
      term: payload.term,
      schoolYear,
      section: cleanSection,
      teacherId: activeAccount.id,
      teacherProfile: activeAccount.profile
        ? { ...activeAccount.profile }
        : {
            name: activeAccount.name,
            age: '',
            sex: 'Female',
            civilStatus: 'Single',
            educationalAttainment: '',
            position: activeAccount.title || 'Subject Teacher',
            ipcrfSchoolYear: 'SY 2025-2026',
            ipcrfRating: 'Very Satisfactory',
          },
      examStatus: 'pending',
      totalItems: 50,
      actualTakers: 0,
      minScore: 0,
      maxScore: 0,
      average: 0,
      median: 0,
      stdDeviation: 0,
      mps: 0,
      proficiency: {
        highlyProficient: { male: 0, female: 0 },
        proficient: { male: 0, female: 0 },
        nearlyProficient: { male: 0, female: 0 },
        lowProficient: { male: 0, female: 0 },
        notProficient: { male: 0, female: 0 },
      },
      updatedAt: new Date().toISOString(),
    };

    setAssessments((prev) => [newRow, ...prev]);

    let updatedTeacherAccount: UserAccount | null = null;
    if (isTeacher && !activeAccount.assignedSubjects.includes(cleanHeader)) {
      updatedTeacherAccount = {
        ...activeAccount,
        assignedSubjects: [...activeAccount.assignedSubjects, cleanHeader],
        subjectMeta: {
          ...(activeAccount.subjectMeta || {}),
          [cleanHeader]: {
            department: payload.department,
            gradeLevel: payload.gradeLevel,
            shsCategory: payload.department === 'SHS' ? payload.shsCategory : undefined,
            schoolYear,
          },
        },
      };
      setAccounts((prev) =>
        prev.map((a) => (a.id === activeAccount.id ? updatedTeacherAccount! : a))
      );
    }

    runCloudSync(async (user) => {
      await syncAssessmentToCloud(newRow, user);
      if (updatedTeacherAccount) {
        await syncAccountToCloud(updatedTeacherAccount, user);
      }
    });

    return newRow;
  };

  const handleUpsertActivityLog = (log: ExamActivityLog) => {
    const normalized: ExamActivityLog = {
      ...log,
      id: sanitizeFirestoreId(log.id, 'log'),
    };
    setActivityLogs((prev) => {
      const idx = prev.findIndex((l) => l.id === normalized.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = normalized;
        return copy;
      }
      return [normalized, ...prev];
    });
    runCloudSync((user) => syncActivityLogToCloud(normalized, user));
  };

  const handleUnlockExam = (logId: string, unlockedBy: string) => {
    const nowIso = new Date().toISOString();
    const target = latestWorkspaceRef.current.activityLogs.find((l) => l.id === logId);
    if (!target) return;

    const updatedLocks = target.lockEvents.map((ev, i) =>
      i === target.lockEvents.length - 1
        ? { ...ev, unlockedBy, unlockedAt: nowIso }
        : ev
    );
    const unlockedLog: ExamActivityLog = {
      ...target,
      isLocked: false,
      status: 'in_progress',
      lockEvents: updatedLocks,
    };

    setActivityLogs((prev) =>
      prev.map((log) => (log.id === logId ? unlockedLog : log))
    );
    runCloudSync((user) => syncActivityLogToCloud(unlockedLog, user));
    setNotice(`Examination unlocked by ${unlockedBy}. Student can now resume immediately.`);
  };

  const handleUpdateActivityLog = (updatedLog: ExamActivityLog) => {
    setActivityLogs((prev) =>
      prev.map((log) => (log.id === updatedLog.id ? updatedLog : log))
    );
    runCloudSync((user) => syncActivityLogToCloud(updatedLog, user));
    setNotice(`Updated activity log for ${updatedLog.studentName} (${updatedLog.subjectHeader}).`);
  };

  const handleDeleteActivityLog = (logId: string) => {
    setActivityLogs((prev) => prev.filter((log) => log.id !== logId));
    runCloudSync(() => deleteActivityLogFromCloud(logId));
    setNotice('Examination activity log deleted.');
  };

  const handleEditItemAnalysisRow = (payload: EditItemAnalysisPayload) => {
    const nowIso = new Date().toISOString();
    const {
      subjectHeader,
      itemNumber,
      competencyCode,
      competency,
      cognitiveLevel,
      correctCount,
      totalTakers,
    } = payload;

    // 1. Update aggregated itemResults across completed sections for this subject & term
    const matchingCompleted = latestWorkspaceRef.current.assessments.filter(
      (r) =>
        r.subjectHeader === subjectHeader &&
        r.term === selectedTerm &&
        r.examStatus === 'completed'
    );
    if (matchingCompleted.length > 0) {
      const primaryId = matchingCompleted[0].id;
      const updatedRecords: SectionAssessment[] = [];
      setAssessments((prev) =>
        prev.map((rec) => {
          if (
            rec.subjectHeader !== subjectHeader ||
            rec.term !== selectedTerm ||
            rec.examStatus !== 'completed'
          ) {
            return rec;
          }
          const nextItemResults = { ...(rec.itemResults || {}) };
          if (rec.id === primaryId) {
            nextItemResults[itemNumber] = { correct: correctCount, total: totalTakers };
          } else if (itemNumber in nextItemResults) {
            delete nextItemResults[itemNumber];
          }
          const updated: SectionAssessment = {
            ...rec,
            itemResults: nextItemResults,
            updatedAt: nowIso,
          };
          updatedRecords.push(updated);
          return updated;
        })
      );
      updatedRecords.forEach((rec) => {
        runCloudSync((user) => syncAssessmentToCloud(rec, user));
      });
    }

    // 2. Update or create TOS entry mapping in matching exam package
    const existingPkg =
      latestWorkspaceRef.current.examPackages.find(
        (p) => p.subjectHeader === subjectHeader && p.term === selectedTerm
      ) ||
      latestWorkspaceRef.current.examPackages.find((p) => p.subjectHeader === subjectHeader);

    const refSec = matchingCompleted[0];
    if (existingPkg) {
      const cleanedTos = existingPkg.tosEntries
        .map((entry) => ({
          ...entry,
          itemNumbers: entry.itemNumbers.filter((n) => n !== itemNumber),
        }))
        .filter((entry) => entry.itemNumbers.length > 0);
      cleanedTos.push({
        id: `tos-${Date.now()}-${itemNumber}`,
        competencyCode,
        competency,
        itemNumbers: [itemNumber],
        cognitiveLevel,
      });
      const updatedPkg: SubjectExamPackage = {
        ...existingPkg,
        tosEntries: cleanedTos,
        updatedAt: nowIso,
      };
      setExamPackages((prev) =>
        prev.map((p) => (p.id === updatedPkg.id ? updatedPkg : p))
      );
      runCloudSync((user) => syncExamPackageToCloud(updatedPkg, user));
    } else if (refSec) {
      const newPkg: SubjectExamPackage = {
        id: sanitizeFirestoreId(`pkg-${subjectHeader}-${selectedTerm}-${Date.now()}`, 'pkg'),
        subjectHeader,
        subject: refSec.subject,
        department: refSec.department,
        gradeLevel: refSec.gradeLevel,
        shsCategory: refSec.shsCategory,
        term: selectedTerm,
        tosEntries: [
          {
            id: `tos-${Date.now()}-${itemNumber}`,
            competencyCode,
            competency,
            itemNumbers: [itemNumber],
            cognitiveLevel,
          },
        ],
        questions: [],
        updatedAt: nowIso,
      };
      setExamPackages((prev) => [...prev, newPkg]);
      runCloudSync((user) => syncExamPackageToCloud(newPkg, user));
    }

    setNotice(`Updated Item ${itemNumber} analysis for ${subjectHeader}.`);
  };

  const handleDeleteItemAnalysisRow = (subjectHeader: string, itemNumber: number) => {
    const nowIso = new Date().toISOString();
    const updatedRecords: SectionAssessment[] = [];

    setAssessments((prev) =>
      prev.map((rec) => {
        if (
          rec.subjectHeader !== subjectHeader ||
          rec.term !== selectedTerm ||
          !rec.itemResults ||
          !(itemNumber in rec.itemResults)
        ) {
          return rec;
        }
        const nextItemResults = { ...rec.itemResults };
        delete nextItemResults[itemNumber];
        const updated: SectionAssessment = {
          ...rec,
          itemResults: nextItemResults,
          updatedAt: nowIso,
        };
        updatedRecords.push(updated);
        return updated;
      })
    );
    updatedRecords.forEach((rec) => {
      runCloudSync((user) => syncAssessmentToCloud(rec, user));
    });

    const existingPkg =
      latestWorkspaceRef.current.examPackages.find(
        (p) => p.subjectHeader === subjectHeader && p.term === selectedTerm
      ) ||
      latestWorkspaceRef.current.examPackages.find((p) => p.subjectHeader === subjectHeader);
    if (existingPkg) {
      const updatedPkg: SubjectExamPackage = {
        ...existingPkg,
        tosEntries: existingPkg.tosEntries
          .map((e) => ({
            ...e,
            itemNumbers: e.itemNumbers.filter((n) => n !== itemNumber),
          }))
          .filter((e) => e.itemNumbers.length > 0),
        updatedAt: nowIso,
      };
      setExamPackages((prev) =>
        prev.map((p) => (p.id === updatedPkg.id ? updatedPkg : p))
      );
      runCloudSync((user) => syncExamPackageToCloud(updatedPkg, user));
    }

    setNotice(`Deleted Item ${itemNumber} from ${subjectHeader} item analysis.`);
  };

  const handleEditCompetencyAnalysisRow = (payload: EditCompetencyAnalysisPayload) => {
    const nowIso = new Date().toISOString();
    const { subjectHeader, itemNumbers, competencyCode, competency, cognitiveLevel } = payload;
    const itemSet = new Set(itemNumbers);

    const existingPkg =
      latestWorkspaceRef.current.examPackages.find(
        (p) => p.subjectHeader === subjectHeader && p.term === selectedTerm
      ) ||
      latestWorkspaceRef.current.examPackages.find((p) => p.subjectHeader === subjectHeader);

    if (existingPkg) {
      const cleanedTos = existingPkg.tosEntries
        .map((entry) => ({
          ...entry,
          itemNumbers: entry.itemNumbers.filter((n) => !itemSet.has(n)),
        }))
        .filter((entry) => entry.itemNumbers.length > 0);
      cleanedTos.push({
        id: `tos-${Date.now()}`,
        competencyCode,
        competency,
        itemNumbers: [...itemNumbers].sort((a, b) => a - b),
        cognitiveLevel,
      });
      const updatedPkg: SubjectExamPackage = {
        ...existingPkg,
        tosEntries: cleanedTos,
        updatedAt: nowIso,
      };
      setExamPackages((prev) =>
        prev.map((p) => (p.id === updatedPkg.id ? updatedPkg : p))
      );
      runCloudSync((user) => syncExamPackageToCloud(updatedPkg, user));
    } else {
      const refSec = latestWorkspaceRef.current.assessments.find(
        (r) => r.subjectHeader === subjectHeader && r.term === selectedTerm
      );
      if (refSec) {
        const newPkg: SubjectExamPackage = {
          id: sanitizeFirestoreId(`pkg-${subjectHeader}-${selectedTerm}-${Date.now()}`, 'pkg'),
          subjectHeader,
          subject: refSec.subject,
          department: refSec.department,
          gradeLevel: refSec.gradeLevel,
          shsCategory: refSec.shsCategory,
          term: selectedTerm,
          tosEntries: [
            {
              id: `tos-${Date.now()}`,
              competencyCode,
              competency,
              itemNumbers: [...itemNumbers].sort((a, b) => a - b),
              cognitiveLevel,
            },
          ],
          questions: [],
          updatedAt: nowIso,
        };
        setExamPackages((prev) => [...prev, newPkg]);
        runCloudSync((user) => syncExamPackageToCloud(newPkg, user));
      }
    }
    setNotice(`Updated competency mapping for ${subjectHeader}.`);
  };

  const handleDeleteCompetencyAnalysisRow = (subjectHeader: string, itemNumbers: number[]) => {
    const nowIso = new Date().toISOString();
    const itemSet = new Set(itemNumbers);
    const updatedRecords: SectionAssessment[] = [];

    setAssessments((prev) =>
      prev.map((rec) => {
        if (rec.subjectHeader !== subjectHeader || rec.term !== selectedTerm || !rec.itemResults) {
          return rec;
        }
        let changed = false;
        const nextItemResults = { ...rec.itemResults };
        itemNumbers.forEach((num) => {
          if (num in nextItemResults) {
            delete nextItemResults[num];
            changed = true;
          }
        });
        if (!changed) return rec;
        const updated: SectionAssessment = {
          ...rec,
          itemResults: nextItemResults,
          updatedAt: nowIso,
        };
        updatedRecords.push(updated);
        return updated;
      })
    );
    updatedRecords.forEach((rec) => {
      runCloudSync((user) => syncAssessmentToCloud(rec, user));
    });

    const existingPkg =
      latestWorkspaceRef.current.examPackages.find(
        (p) => p.subjectHeader === subjectHeader && p.term === selectedTerm
      ) ||
      latestWorkspaceRef.current.examPackages.find((p) => p.subjectHeader === subjectHeader);
    if (existingPkg) {
      const updatedPkg: SubjectExamPackage = {
        ...existingPkg,
        tosEntries: existingPkg.tosEntries
          .map((e) => ({
            ...e,
            itemNumbers: e.itemNumbers.filter((n) => !itemSet.has(n)),
          }))
          .filter((e) => e.itemNumbers.length > 0),
        updatedAt: nowIso,
      };
      setExamPackages((prev) =>
        prev.map((p) => (p.id === updatedPkg.id ? updatedPkg : p))
      );
      runCloudSync((user) => syncExamPackageToCloud(updatedPkg, user));
    }

    setNotice(`Deleted ${itemNumbers.length} item(s) from ${subjectHeader} item analysis.`);
  };

  const handleRequestRetake = (request: RetakeRequest) => {
    const normalized: RetakeRequest = {
      ...request,
      id: sanitizeFirestoreId(request.id, 'retake'),
    };
    setRetakeRequests((prev) => [normalized, ...prev]);
    runCloudSync((user) => syncRetakeRequestToCloud(normalized, user));
    setNotice(
      `Retake request submitted for ${normalized.subjectHeader} (${normalized.term}). Subject Teacher notified.`
    );
  };

  const handleRespondRetake = (
    requestId: string,
    decision: 'approved' | 'declined',
    retakeDateTime?: string
  ) => {
    const target = latestWorkspaceRef.current.retakeRequests.find(
      (req) => req.id === requestId
    );
    if (!target) return;

    const updatedReq: RetakeRequest = {
      ...target,
      status: decision,
      scheduledRetakeDateTime:
        decision === 'approved' ? retakeDateTime : undefined,
      reviewedBy: activeAccount.name,
    };

    setRetakeRequests((prev) =>
      prev.map((req) => (req.id === requestId ? updatedReq : req))
    );
    runCloudSync((user) => syncRetakeRequestToCloud(updatedReq, user));
    setNotice(
      decision === 'approved'
        ? 'Retake request approved and scheduled. Student can now start their retake exam.'
        : 'Retake request declined.'
    );
  };

  // Auto-reveal graded student exam directly onto Official Assessment Table, Admin Consolidated & Item Analysis
  const handleStudentSubmitExam = (payload: {
    sectionAssessmentId: string;
    student: StudentRecord;
    score: number;
    totalItems: number;
    percentage: number;
    passed: boolean;
    answers: Record<number, 'A' | 'B' | 'C' | 'D'>;
    itemCorrect: Record<number, boolean>;
    finalLog: ExamActivityLog;
  }) => {
    handleUpsertActivityLog(payload.finalLog);

    const rec = latestWorkspaceRef.current.assessments.find(
      (r) => r.id === payload.sectionAssessmentId
    );
    if (!rec) return;

    const submission: StudentExamSubmission = {
      id: `sub-${payload.student.lrn}-${Date.now()}`,
      studentLrn: payload.student.lrn,
      studentName: payload.student.fullName,
      sex: payload.student.sex,
      score: payload.score,
      totalItems: payload.totalItems,
      answers: payload.answers,
      itemCorrect: payload.itemCorrect,
      submittedAt: payload.finalLog.submitTime,
      attemptNumber: payload.finalLog.retakeAttemptNumber,
    };

    const existingSubs = rec.studentSubmissions ?? [];
    const hasIndividualMode =
      rec.examStatus === 'pending' || existingSubs.length > 0;

    let updatedAssessment: SectionAssessment;

    if (hasIndividualMode) {
      const filtered = existingSubs.filter(
        (s) => s.studentLrn !== payload.student.lrn
      );
      const nextSubmissions = [...filtered, submission];
      const computed = computeSectionStatsFromStudents(
        nextSubmissions,
        payload.totalItems
      );
      updatedAssessment = {
        ...rec,
        examStatus: 'completed',
        totalItems: computed.totalItems,
        actualTakers: computed.actualTakers,
        minScore: computed.minScore,
        maxScore: computed.maxScore,
        average: computed.average,
        median: computed.median,
        stdDeviation: computed.stdDeviation,
        mps: computed.mps,
        proficiency: computed.proficiency,
        studentSubmissions: nextSubmissions,
        itemResults: computed.itemResults,
        rawUploaded: undefined,
        updatedAt: new Date().toISOString(),
      };
    } else {
      const nextTakers = rec.actualTakers + 1;
      const pct = payload.percentage;
      const genderKey = payload.student.sex === 'Female' ? 'female' : 'male';
      const nextProf = {
        highlyProficient: { ...rec.proficiency.highlyProficient },
        proficient: { ...rec.proficiency.proficient },
        nearlyProficient: { ...rec.proficiency.nearlyProficient },
        lowProficient: { ...rec.proficiency.lowProficient },
        notProficient: { ...rec.proficiency.notProficient },
      };
      if (pct >= 90) nextProf.highlyProficient[genderKey] += 1;
      else if (pct >= 75) nextProf.proficient[genderKey] += 1;
      else if (pct >= 50) nextProf.nearlyProficient[genderKey] += 1;
      else if (pct >= 25) nextProf.lowProficient[genderKey] += 1;
      else nextProf.notProficient[genderKey] += 1;

      const nextAvg = round2(
        (rec.average * rec.actualTakers + payload.score) / nextTakers
      );
      const nextMps = round2(
        payload.totalItems > 0 ? (nextAvg / payload.totalItems) * 100 : rec.mps
      );

      const nextItemResults = { ...(rec.itemResults || {}) };
      Object.entries(payload.itemCorrect).forEach(([itemStr, isCorrect]) => {
        const num = Number(itemStr);
        const cur = nextItemResults[num] ?? { correct: 0, total: 0 };
        nextItemResults[num] = {
          correct: cur.correct + (isCorrect ? 1 : 0),
          total: cur.total + 1,
        };
      });

      updatedAssessment = {
        ...rec,
        examStatus: 'completed',
        actualTakers: nextTakers,
        minScore: Math.min(rec.minScore, payload.score),
        maxScore: Math.max(rec.maxScore, payload.score),
        average: nextAvg,
        mps: nextMps,
        proficiency: nextProf,
        itemResults: nextItemResults,
        rawUploaded: undefined,
        updatedAt: new Date().toISOString(),
      };
    }

    setAssessments((prev) =>
      prev.map((r) => (r.id === updatedAssessment.id ? updatedAssessment : r))
    );
    runCloudSync((user) => syncAssessmentToCloud(updatedAssessment, user));
  };

  const handleAddTeacherAccount = (acc: UserAccount) => {
    const normalized: UserAccount = {
      ...acc,
      id: sanitizeFirestoreId(acc.id, 'acc'),
    };
    setAccounts((prev) => [...prev, normalized]);
    runCloudSync((user) => syncAccountToCloud(normalized, user));
    setNotice(`Created ${normalized.role === 'super_admin' ? 'Admin' : 'Teacher / Adviser'} account for ${normalized.name}.`);
  };

  const handleUpdateTeacherAccount = (
    updated: UserAccount,
    assignments?: TeacherInitialAssignment[]
  ) => {
    setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));

    if (updated.role !== 'teacher') {
      runCloudSync((user) => syncAccountToCloud(updated, user));
      setNotice(`Updated Admin account for ${updated.name}.`);
      return;
    }

    const nowTs = Date.now();
    const nowIso = new Date().toISOString();
    const updatedProfile = updated.profile
      ? {
          ...updated.profile,
          name: updated.profile.name || updated.name,
        }
      : undefined;

    const existingTeacherRows = assessments.filter((r) => r.teacherId === updated.id);
    const syncedExistingRows: SectionAssessment[] = updatedProfile
      ? existingTeacherRows.map((row) => ({
          ...row,
          teacherProfile: { ...updatedProfile },
          updatedAt: nowIso,
        }))
      : [];

    const newlyAddedRows: SectionAssessment[] = [];
    if (assignments && assignments.length > 0) {
      assignments.forEach((item, idx) => {
        const alreadyExists = assessments.some(
          (r) =>
            r.teacherId === updated.id &&
            r.subjectHeader === item.subjectHeader &&
            r.gradeLevel === item.gradeLevel &&
            r.section.trim().toUpperCase() === item.section.trim().toUpperCase()
        );
        if (!alreadyExists) {
          newlyAddedRows.push({
            id: sanitizeFirestoreId(`sec-${nowTs}-${idx}`, 'sec'),
            subject: item.subject.trim().toUpperCase(),
            department: item.department,
            gradeLevel: item.gradeLevel,
            shsCategory: item.department === 'SHS' ? item.shsCategory : undefined,
            subjectHeader: item.subjectHeader,
            term: selectedTerm,
            schoolYear,
            section: item.section.trim().toUpperCase(),
            teacherId: updated.id,
            teacherProfile: updatedProfile || {
              name: updated.name,
              age: '',
              sex: '',
              civilStatus: 'Single',
              educationalAttainment: '',
              position: '',
              ipcrfSchoolYear: 'SY 2025-2026',
              ipcrfRating: 'Very Satisfactory',
            },
            examStatus: 'pending',
            totalItems: 50,
            actualTakers: 0,
            minScore: 0,
            maxScore: 0,
            average: 0,
            median: 0,
            stdDeviation: 0,
            mps: 0,
            proficiency: {
              highlyProficient: { male: 0, female: 0 },
              proficient: { male: 0, female: 0 },
              nearlyProficient: { male: 0, female: 0 },
              lowProficient: { male: 0, female: 0 },
              notProficient: { male: 0, female: 0 },
            },
            updatedAt: nowIso,
          });
        }
      });
    }

    if (syncedExistingRows.length > 0 || newlyAddedRows.length > 0) {
      const updatedMap = new Map(syncedExistingRows.map((r) => [r.id, r]));
      setAssessments((prev) => [
        ...prev.map((r) => updatedMap.get(r.id) ?? r),
        ...newlyAddedRows,
      ]);
    }

    runCloudSync(async (user) => {
      await syncAccountToCloud(updated, user);
      for (const row of [...syncedExistingRows, ...newlyAddedRows]) {
        await syncAssessmentToCloud(row, user);
      }
    });

    setNotice(
      newlyAddedRows.length > 0
        ? `Updated Teacher / Adviser account for ${updated.name} and added ${newlyAddedRows.length} new subject/section row${
            newlyAddedRows.length === 1 ? '' : 's'
          }.`
        : `Updated Teacher / Adviser account for ${updated.name}.`
    );
  };

  const handleDeleteTeacherAccount = (accountId: string) => {
    setAccounts((prev) => prev.filter((a) => a.id !== accountId));
    if (activeAccountId === accountId) {
      setActiveAccountId(SEED_ACCOUNTS[0].id);
    }
    runCloudSync(() => deleteAccountFromCloud(accountId));
    setNotice('Account removed.');
  };

  const handleRestoreBackup = (payload: PortalBackupPayload) => {
    setSchoolName(payload.schoolName || DEFAULT_SCHOOL_NAME);
    setSchoolYear(payload.schoolYear);
    setAccounts(payload.accounts);
    setStudents(payload.students);
    setAssessments(payload.assessments);
    setExamPackages(payload.examPackages);
    setSchedules(payload.schedules);
    setActivityLogs(payload.activityLogs);
    setRetakeRequests(payload.retakeRequests);
    runCloudSync((user) => pushFullWorkspaceToCloud(payload, user, true));
    setNotice('Full system backup restored and synced to Cloud.');
  };

  const handleResetDemo = () => {
    Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
    setSchoolName(DEFAULT_SCHOOL_NAME);
    setSchoolYear(SCHOOL_YEAR);
    setAccounts(SEED_ACCOUNTS);
    setStudents(SEED_STUDENTS);
    setAssessments(SEED_ASSESSMENTS);
    setExamPackages(SEED_EXAM_PACKAGES);
    setSchedules(SEED_SCHEDULES);
    setActivityLogs(SEED_ACTIVITY_LOGS);
    setRetakeRequests(SEED_RETAKE_REQUESTS);
    setSelectedTerm('Term 1');
    runCloudSync((user) =>
      pushFullWorkspaceToCloud(
        {
          schoolName: DEFAULT_SCHOOL_NAME,
          schoolYear: SCHOOL_YEAR,
          accounts: SEED_ACCOUNTS,
          students: SEED_STUDENTS,
          assessments: SEED_ASSESSMENTS,
          examPackages: SEED_EXAM_PACKAGES,
          schedules: SEED_SCHEDULES,
          activityLogs: SEED_ACTIVITY_LOGS,
          retakeRequests: SEED_RETAKE_REQUESTS,
        },
        user,
        true
      )
    );
    setNotice(
      'Restored Barobo NHS SY 2026–2027 sample dataset (Super Admin, Teachers, Students, Schedules, Logs, TOS & Questionnaires).'
    );
  };

  const activeSubjectRecords = useMemo(() => {
    const pool = isSuperAdmin ? termRecords : teacherRecords;
    return pool.filter((r) => r.subjectHeader === selectedSubjectHeader);
  }, [isSuperAdmin, termRecords, teacherRecords, selectedSubjectHeader]);

  const activeSubjectAllTermRecords = useMemo(() => {
    const pool = isSuperAdmin ? assessments : teacherAllTermRecords;
    return pool.filter((r) => r.subjectHeader === selectedSubjectHeader);
  }, [isSuperAdmin, assessments, teacherAllTermRecords, selectedSubjectHeader]);

  const activeSubjectMeta = useMemo(() => {
    const accountMeta = activeAccount.subjectMeta?.[selectedSubjectHeader];
    const sample =
      activeSubjectRecords[0] ||
      activeSubjectAllTermRecords[0] ||
      assessments.find((r) => r.subjectHeader === selectedSubjectHeader);
    const pkgSample = examPackages.find((p) => p.subjectHeader === selectedSubjectHeader);
    const schedSample = schedules.find((sc) => sc.subjectHeader === selectedSubjectHeader);
    const gradeNum = selectedSubjectHeader.match(/(7|8|9|10|11|12)\b/)?.[1] || '7';
    const gradeLevel =
      accountMeta?.gradeLevel ||
      sample?.gradeLevel ||
      pkgSample?.gradeLevel ||
      schedSample?.gradeLevel ||
      `Grade ${gradeNum}`;
    const department =
      accountMeta?.department ||
      sample?.department ||
      pkgSample?.department ||
      schedSample?.department ||
      inferDepartmentFromGrade(gradeLevel);
    return {
      department,
      gradeLevel,
      shsCategory:
        department === 'SHS'
          ? accountMeta?.shsCategory ||
            sample?.shsCategory ||
            pkgSample?.shsCategory ||
            schedSample?.shsCategory
          : undefined,
      schoolYear: accountMeta?.schoolYear || sample?.schoolYear || schoolYear,
    };
  }, [
    activeAccount.subjectMeta,
    activeSubjectRecords,
    activeSubjectAllTermRecords,
    assessments,
    examPackages,
    schedules,
    selectedSubjectHeader,
    schoolYear,
  ]);

  const activeExamPackage = useMemo(() => {
    return (
      examPackages.find(
        (p) => p.subjectHeader === selectedSubjectHeader && p.term === selectedTerm
      ) || examPackages.find((p) => p.subjectHeader === selectedSubjectHeader)
    );
  }, [examPackages, selectedSubjectHeader, selectedTerm]);

  const modalExamPackage = useMemo(() => {
    if (!examModalRecord) return undefined;
    return (
      examPackages.find(
        (p) =>
          p.subjectHeader === examModalRecord.subjectHeader &&
          p.term === examModalRecord.term
      ) || examPackages.find((p) => p.subjectHeader === examModalRecord.subjectHeader)
    );
  }, [examPackages, examModalRecord]);

  const teacherPendingRecords = useMemo(
    () => teacherRecords.filter((r) => r.examStatus === 'pending'),
    [teacherRecords]
  );

  const teacherSummary = useMemo(
    () => computeSchoolSummary(teacherRecords),
    [teacherRecords]
  );

  // Count of individual student exam scores belonging strictly to this Teacher's assigned subject(s)
  const teacherScopedScoreCount = useMemo(() => {
    if (!isTeacher) return 0;
    const seen = new Set<string>();
    const allowedSubjects = new Set(activeAccount.assignedSubjects);
    const allowedSectionIds = new Set(
      teacherRecords.map((r) => r.id)
    );

    for (const log of activityLogs) {
      if (log.status !== 'submitted' || log.score === undefined || !log.totalItems) {
        continue;
      }
      if (log.term !== selectedTerm) continue;
      if (
        !allowedSubjects.has(log.subjectHeader) &&
        !allowedSectionIds.has(log.sectionAssessmentId)
      ) {
        continue;
      }
      seen.add(
        `${log.sectionAssessmentId}__${(log.studentLrn || log.studentName).toUpperCase()}__${log.retakeAttemptNumber || 1}`
      );
    }

    for (const sec of teacherRecords) {
      for (const sub of sec.studentSubmissions || []) {
        seen.add(
          `${sec.id}__${(sub.studentLrn || sub.studentName).toUpperCase()}__${sub.attemptNumber || 1}`
        );
      }
    }

    return seen.size;
  }, [isTeacher, activeAccount.assignedSubjects, teacherRecords, activityLogs, selectedTerm]);

  const breadcrumbTrail = useMemo(() => {
    if (isStudentMode) {
      return 'Student Portal / LRN Examination Access';
    }
    if (isSuperAdmin) {
      if (activeTab === 'results') return 'Super Admin / Consolidated Assessment Results';
      if (activeTab === 'item_analysis') return 'Super Admin / Consolidated Item Analysis';
      if (activeTab === 'tos_questionnaire')
        return `Super Admin / ${
          questionnaireSubTab === 'upload'
            ? 'Import Questionnaire & TOS'
            : 'Create Test Questionnaire'
        } / ${selectedSubjectHeader}`;
      if (activeTab === 'students_schedules')
        return 'Super Admin / Students & Exam Schedules';
      if (activeTab === 'activity_logs')
        return 'Super Admin / Activity Logs & Retake Requests';
      if (activeTab === 'super_admin_system')
        return 'Super Admin / Teacher Accounts & Backup';
      return `Super Admin / Subject Sheets / ${selectedSubjectHeader}`;
    }
    if (activeTab === 'department_setup')
      return 'Teacher Account / Teacher Profile';
    if (activeTab === 'results') return `Teacher Account / ${selectedSubjectHeader}`;
    if (activeTab === 'student_scores')
      return `Teacher Account / Student Exam Scores / ${selectedSubjectHeader}`;
    if (activeTab === 'pending') return 'Teacher Account / Pending Exams';
    if (activeTab === 'tos_questionnaire')
      return `Teacher Account / ${
        questionnaireSubTab === 'upload'
          ? 'Import Questionnaire & TOS'
          : 'Create Test Questionnaire'
      } / ${selectedSubjectHeader}`;
    if (activeTab === 'students_schedules')
      return 'Teacher & Adviser / Students & Exam Schedules';
    if (activeTab === 'activity_logs')
      return 'Teacher Account / Activity Logs & Retake Requests';
    return `Teacher Account / Item Analysis / ${selectedSubjectHeader}`;
  }, [isStudentMode, isSuperAdmin, activeTab, questionnaireSubTab, selectedSubjectHeader]);

  // ==================== INTERACTIVE GRENADE LOGIN GATE ====================
  if (!isPortalUnlocked) {
    return (
      <GrenadeLoginScreen
        schoolName={schoolName}
        schoolYear={schoolYear}
        portalBanner={
          portalBanner
            ? {
                ...portalBanner,
                url: resolvedBannerImgSrc || portalBanner.url,
              }
            : null
        }
        autoCloudSync={autoCloudSyncProps}
        accounts={accounts}
        students={students}
        availableSubjects={allAvailableSubjects}
        availableSections={availableSectionsForLogin}
        onEnterAsStaff={(accountId) => {
          const matched = accounts.find((a) => a.id === accountId);
          setDirectStudentLogin(null);
          setAuthenticatedAccountId(accountId);
          handleAccountSwitch(accountId);
          setIsPortalUnlocked(true);
          if (matched) {
            setNotice(
              `Signed in automatically to ${matched.name}'s ${
                matched.role === 'super_admin' ? 'Super Admin' : 'Teacher'
              } account.`
            );
          }
        }}
        onEnterAsStudent={(student) => {
          setDirectStudentLogin(student);
          setAuthenticatedAccountId(STUDENT_PORTAL_ACCOUNT_ID);
          setActiveAccountId(STUDENT_PORTAL_ACCOUNT_ID);
          setIsPortalUnlocked(true);
          setNotice(`Signed in as ${student.fullName} (LRN ${student.lrn}).`);
        }}
        onCreateAccountAndLogin={handleCreateAccountFromLogin}
        onRegisterStudentAndLogin={handleRegisterStudentFromLogin}
        onUpdateAccountPassword={handleUpdateAccountPassword}
        onUpdateStudentPassword={handleUpdateStudentPassword}
      />
    );
  }

  return (
    <div className="min-h-[100dvh] flex bg-[#F9F8F7] text-stone-900">
      {/* Mobile & Tablet Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* ==================== LEFT INSTITUTIONAL SIDEBAR ==================== */}
      <aside
        className={`no-print fixed lg:sticky lg:top-0 inset-y-0 left-0 z-40 w-[min(17rem,84vw)] lg:w-64 lg:h-[100dvh] bg-white border-r border-stone-200 flex flex-col justify-between transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0 shadow-2xl lg:shadow-none' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="flex flex-col min-h-0 overflow-y-auto">
          {/* Official School Seal & SUKOD Portal Brand (Editable School Name & SY) */}
          <div className="px-4 py-3.5 border-b border-stone-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/assets/aistudio/BNHS_LOGO_29bb7e4c.jpg"
                  alt={`${schoolName} Seal`}
                  className="w-10 h-10 rounded-full object-cover shrink-0 border border-stone-200 bg-white"
                />
                <div className="min-w-0">
                  <div className="text-sm font-extrabold tracking-tight text-[#661224] leading-tight">
                    SUKOD Portal
                  </div>
                  <div className="flex items-center gap-1 min-w-0 mt-0.5">
                    <span
                      className="text-[11px] text-stone-600 truncate"
                      title={`${schoolName} · ${schoolYear}`}
                    >
                      {schoolName} · {schoolYear}
                    </span>
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setSidebarSchoolNameDraft(schoolName);
                          setSidebarSchoolYearDraft(schoolYear);
                          setEditingSidebarSchool((prev) => !prev);
                        }}
                        title="Edit School Name & School Year (Admin Only)"
                        aria-label="Edit School Name and School Year"
                        className="p-0.5 text-stone-400 hover:text-[#661224] rounded shrink-0 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="lg:hidden p-1 text-stone-500 hover:text-stone-900 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editingSidebarSchool && isSuperAdmin && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleChangeSchoolIdentity(sidebarSchoolNameDraft, sidebarSchoolYearDraft);
                  setEditingSidebarSchool(false);
                }}
                className="p-2.5 bg-[#FAF8F8] border border-stone-200 rounded-md space-y-2"
              >
                <div>
                  <label className="block text-[10px] font-semibold text-stone-600 mb-0.5">
                    School Name
                  </label>
                  <input
                    type="text"
                    required
                    value={sidebarSchoolNameDraft}
                    onChange={(e) => setSidebarSchoolNameDraft(e.target.value)}
                    placeholder="Barobo National High School"
                    className="w-full px-2 py-1 text-xs bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-stone-600 mb-0.5">
                    School Year
                  </label>
                  <input
                    type="text"
                    required
                    value={sidebarSchoolYearDraft}
                    onChange={(e) => setSidebarSchoolYearDraft(e.target.value)}
                    placeholder="SY 2026–2027"
                    className="w-full px-2 py-1 text-xs bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditingSidebarSchool(false)}
                    className="px-2 py-1 text-[11px] font-medium text-stone-600 bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-[#661224] rounded hover:bg-[#7B162C] cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Logged-In Account Profile Card (Role-Locked for Teachers & Students; Inspect Switcher for Super Admin) */}
          <div className="px-4 py-4 border-b border-stone-200 space-y-3">
            <div className="bg-[#FAF8F8] border border-stone-200 rounded-lg p-3 space-y-1.5">
              <div className="flex items-center gap-2 min-w-0">
                {isSuperAdmin ? (
                  <ShieldCheck className="w-4 h-4 text-[#93640C] shrink-0" />
                ) : isStudentMode ? (
                  <GraduationCap className="w-4 h-4 text-[#661224] shrink-0" />
                ) : (
                  <UserCheck className="w-4 h-4 text-[#661224] shrink-0" />
                )}
                <span className="text-xs font-bold text-stone-900 truncate">
                  {isStudentMode && directStudentLogin
                    ? directStudentLogin.fullName
                    : activeAccount.name}
                </span>
              </div>
              <div className="text-[11px] text-stone-600 truncate">
                {isStudentMode && directStudentLogin
                  ? `LRN ${directStudentLogin.lrn} · ${directStudentLogin.gradeLevel} - ${directStudentLogin.section}`
                  : activeAccount.email || activeAccount.title}
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#661224] truncate">
                {isSuperAdmin
                  ? 'Super Admin Account'
                  : isStudentMode
                  ? 'Student Examination Account'
                  : `Teacher Account · ${activeAccount.department || 'Faculty'}`}
              </div>
            </div>

            {isAuthenticatedSuperAdmin && (
              <div>
                <label
                  htmlFor="account-switcher"
                  className="block text-[10px] font-semibold text-stone-500 mb-1"
                >
                  Super Admin View Switcher
                </label>
                <select
                  id="account-switcher"
                  value={activeAccountId}
                  onChange={(e) => handleAccountSwitch(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-medium bg-white border border-stone-300 rounded-md text-stone-800 focus:outline-none focus:border-[#661224]"
                >
                  <optgroup label="Super Admin">
                    {accounts
                      .filter((a) => a.role === 'super_admin')
                      .map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name} (Super Admin)
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="JHS Teacher / Adviser Accounts">
                    {accounts
                      .filter((a) => a.role === 'teacher' && a.department === 'JHS')
                      .map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name} ({acc.assignedSubjects[0] || 'JHS'})
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="SHS Teacher / Adviser Accounts">
                    {accounts
                      .filter((a) => a.role === 'teacher' && a.department === 'SHS')
                      .map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name} (SHS)
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label="Student Role">
                    <option value={STUDENT_PORTAL_ACCOUNT_ID}>
                      Student Portal (LRN + Password Login)
                    </option>
                  </optgroup>
                </select>
              </div>
            )}
          </div>

          {/* Primary Navigation */}
          <nav className="px-3 py-4 space-y-1">
            {isStudentMode ? (
              <div className="px-3 py-3 bg-[#FDF5F7] border border-[#661224]/20 rounded-md text-xs text-stone-700 space-y-1.5">
                <p className="font-bold text-[#661224]">Student Examination Mode</p>
                <p className="text-[11px] text-stone-600 leading-relaxed">
                  Learners sign in using their 12-digit LRN and Password to view active exam schedules, take anti-cheating protected exams, see immediate results, and request retakes.
                </p>
              </div>
            ) : isTeacher ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('department_setup');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'department_setup'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <UserCheck className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Teacher Profile</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('results');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'results'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <Table2 className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Examination Results</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('student_scores');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'student_scores'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Award className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">Student Exam Scores</span>
                  </span>
                  {teacherScopedScoreCount > 0 && (
                    <span
                      className={`font-mono tabular-nums text-[11px] ${
                        activeTab === 'student_scores'
                          ? 'text-[#FBF1D6]'
                          : 'text-[#661224] font-semibold'
                      }`}
                    >
                      {teacherScopedScoreCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('pending');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'pending'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <ClipboardCheck className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">Pending Exams</span>
                  </span>
                  {teacherPendingRecords.length > 0 && (
                    <span
                      className={`font-mono tabular-nums text-[11px] ${
                        activeTab === 'pending'
                          ? 'text-[#FBF1D6]'
                          : 'text-[#93640C] font-semibold'
                      }`}
                    >
                      {teacherPendingRecords.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuestionnaireSubTab('upload');
                    setActiveTab('tos_questionnaire');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'tos_questionnaire' && questionnaireSubTab === 'upload'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Import Questionnaire &amp; TOS</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuestionnaireSubTab('manual');
                    setActiveTab('tos_questionnaire');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'tos_questionnaire' && questionnaireSubTab === 'manual'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <BookOpenCheck className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Create Test Questionnaire</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('item_analysis');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'item_analysis'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <BarChart3 className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Item Analysis</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('students_schedules');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'students_schedules'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <Users className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Students &amp; Schedules</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('activity_logs');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'activity_logs'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">Activity Logs &amp; Retakes</span>
                  </span>
                  {attentionAlertCount > 0 && (
                    <span
                      className={`font-mono tabular-nums text-[11px] font-bold ${
                        activeTab === 'activity_logs'
                          ? 'text-[#FBF1D6]'
                          : 'text-red-700'
                      }`}
                    >
                      {attentionAlertCount}
                    </span>
                  )}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('results');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'results'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <Building2 className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Consolidated Results</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('item_analysis');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'item_analysis'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <BarChart3 className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Consolidated Item Analysis</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuestionnaireSubTab('upload');
                    setActiveTab('tos_questionnaire');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'tos_questionnaire' && questionnaireSubTab === 'upload'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Import Questionnaire &amp; TOS</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuestionnaireSubTab('manual');
                    setActiveTab('tos_questionnaire');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'tos_questionnaire' && questionnaireSubTab === 'manual'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <BookOpenCheck className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Create Test Questionnaire</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('students_schedules');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'students_schedules'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <Users className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Students &amp; Schedules</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('activity_logs');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'activity_logs'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span className="whitespace-nowrap">Activity Logs &amp; Retakes</span>
                  </span>
                  {attentionAlertCount > 0 && (
                    <span
                      className={`font-mono tabular-nums text-[11px] font-bold ${
                        activeTab === 'activity_logs'
                          ? 'text-[#FBF1D6]'
                          : 'text-red-700'
                      }`}
                    >
                      {attentionAlertCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('super_admin_system');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'super_admin_system'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <Settings className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">Teachers &amp; Backup</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('admin_sheets');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'admin_sheets'
                      ? 'bg-[#661224] text-white'
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  <Layers className="w-4 h-4 shrink-0" />
                  <span className="whitespace-nowrap">All Subject Sheets</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBannerModalOpen(true);
                    setMobileMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer text-stone-700 hover:bg-stone-100"
                >
                  <span className="flex items-center gap-2.5">
                    <ImageIcon className="w-4 h-4 shrink-0 text-[#661224]" />
                    <span className="whitespace-nowrap">Portal Banner (GIF)</span>
                  </span>
                  <span className="text-[10px] font-semibold text-[#661224]">
                    {portalBanner ? 'Edit' : 'Upload'}
                  </span>
                </button>
              </>
            )}

            {/* Assigned / Available Subjects Quick List with Edit & Delete Menu */}
            {!isStudentMode && visibleSubjectHeaders.length > 0 && (
              <div className="pt-4 mt-4 border-t border-stone-200">
                <p className="px-3 text-[11px] font-semibold text-stone-400 mb-1.5">
                  {isSuperAdmin ? 'School Subjects' : 'Assigned Subjects'}
                </p>
                <div className="space-y-1">
                  {visibleSubjectHeaders.map((subj) => {
                    const isSelected =
                      selectedSubjectHeader === subj &&
                      activeTab !== 'department_setup' &&
                      activeTab !== 'pending' &&
                      activeTab !== 'students_schedules' &&
                      activeTab !== 'activity_logs' &&
                      activeTab !== 'super_admin_system' &&
                      !(isSuperAdmin && activeTab === 'results');

                    if (editingSidebarSubject === subj) {
                      return (
                        <form
                          key={subj}
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (editingSidebarSubjectValue.trim()) {
                              handleRenameAssignedSubject(subj, {
                                subject: editingSidebarSubjectValue.trim(),
                              });
                            }
                            setEditingSidebarSubject(null);
                          }}
                          className="flex items-center gap-1 px-2 py-1 bg-[#FAF8F8] border border-[#661224]/30 rounded-md"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={editingSidebarSubjectValue}
                            onChange={(e) => setEditingSidebarSubjectValue(e.target.value)}
                            aria-label="Edit subject name"
                            className="flex-1 min-w-0 px-1.5 py-1 text-[11px] bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                          />
                          <button
                            type="submit"
                            title="Save subject name"
                            className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSidebarSubject(null)}
                            title="Cancel edit"
                            className="p-1 text-stone-500 hover:bg-stone-200 rounded cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      );
                    }

                    if (confirmDeleteSidebarSubject === subj) {
                      return (
                        <div
                          key={subj}
                          className="px-2.5 py-1.5 bg-red-50 border border-red-200 rounded-md space-y-1"
                        >
                          <p className="text-[11px] font-medium text-red-900 truncate">
                            Delete {subj}?
                          </p>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDeleteAssignedSubject(subj)}
                              className="px-2 py-0.5 text-[10px] font-bold text-white bg-red-700 rounded hover:bg-red-800 cursor-pointer"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSidebarSubject(null)}
                              className="px-2 py-0.5 text-[10px] font-medium text-stone-700 bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={subj}
                        className={`group flex items-center gap-1 rounded-md transition-colors ${
                          isSelected
                            ? 'bg-[#FDF5F7] text-[#661224]'
                            : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSubjectHeader(subj);
                            if (isSuperAdmin && activeTab === 'results') {
                              setActiveTab('admin_sheets');
                            } else if (
                              activeTab === 'department_setup' ||
                              activeTab === 'pending' ||
                              activeTab === 'students_schedules' ||
                              activeTab === 'activity_logs' ||
                              activeTab === 'super_admin_system'
                            ) {
                              setActiveTab(isSuperAdmin ? 'admin_sheets' : 'results');
                            }
                            setMobileMenuOpen(false);
                          }}
                          className={`flex-1 min-w-0 text-left px-3 py-1.5 text-xs truncate cursor-pointer ${
                            isSelected ? 'font-semibold' : ''
                          }`}
                        >
                          {subj}
                        </button>
                        <div className="flex items-center pr-1.5 shrink-0">
                          <button
                            type="button"
                            title={`Edit ${subj}`}
                            aria-label={`Edit ${subj}`}
                            onClick={() => {
                              setConfirmDeleteSidebarSubject(null);
                              setEditingSidebarSubject(subj);
                              setEditingSidebarSubjectValue(subj);
                            }}
                            className="p-1 text-stone-400 hover:text-[#661224] rounded cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            title={`Delete ${subj}`}
                            aria-label={`Delete ${subj}`}
                            onClick={() => {
                              setEditingSidebarSubject(null);
                              setConfirmDeleteSidebarSubject(subj);
                            }}
                            className="p-1 text-stone-400 hover:text-red-700 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </nav>
        </div>

        {/* Sidebar Utilities */}
        <div className="p-4 border-t border-stone-200 space-y-1.5 bg-[#FAF8F8]">
          {!isStudentMode && (
            <>
              <button
                type="button"
                onClick={() => {
                  setUploadModalOpen(true);
                  setMobileMenuOpen(false);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-white hover:text-[#661224] rounded-md transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap">Import Assessment Excel</span>
              </button>
              <button
                type="button"
                onClick={downloadOfficialTemplate}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-white hover:text-[#661224] rounded-md transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap">Excel Template (.xlsx)</span>
              </button>
            </>
          )}
          {isAuthenticatedSuperAdmin && (
            <button
              type="button"
              onClick={handleResetDemo}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-stone-500 hover:bg-white hover:text-stone-800 rounded-md transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">Reset Sample Data</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setChangePasswordModalOpen(true);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-white hover:text-[#661224] rounded-md transition-colors cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">Change Password</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-bold text-[#661224] bg-[#FDF5F7] border border-[#661224]/20 hover:bg-[#F8E8EC] rounded-md transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">Logout</span>
          </button>
        </div>
      </aside>

      {/* ==================== MAIN CONTENT WORKSPACE ==================== */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Official Portal GIF Banner (2210 × 315 px) — Above Welcome Content (Clean display only; Upload/Edit/Delete controls live exclusively in Portal Banner Manager) */}
        {(resolvedBannerImgSrc || portalBanner?.url) && (
          <div className="no-print relative w-full bg-[#4A0B18] border-b border-[#C99422]/60 overflow-hidden">
            <div className="w-full max-w-[2210px] mx-auto aspect-[2210/315] relative overflow-hidden">
              <img
                src={resolvedBannerImgSrc || portalBanner?.url}
                alt={portalBanner?.altText || `${schoolName} Portal Banner`}
                width={2210}
                height={315}
                className="w-full h-full object-cover block"
              />
            </div>
          </div>
        )}

        {/* Welcome Banner Above SUKOD Portal */}
        <div className="no-print bg-[#661224] text-white border-b border-[#C99422]/60 px-3 sm:px-5 lg:px-7 py-2">
          <div className="max-w-[1600px] mx-auto flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-2.5">
            <span className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#FBF1D6] shrink-0">
              Welcome
            </span>
            <span className="hidden sm:inline text-[#C99422]" aria-hidden="true">
              ·
            </span>
            <p className="text-[11px] sm:text-xs text-rose-100/95 leading-snug">
              Welcome to the <strong className="text-white font-semibold">SUKOD Portal</strong> — {schoolName}&apos;s unified online assessment and academic performance monitoring platform supporting Three-Term examinations, real-time item analysis, and data-driven learner achievement.
            </p>
          </div>
        </div>

        {/* Top Workspace Header */}
        <header className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-stone-200 px-2.5 sm:px-5 lg:px-7 py-2 sm:py-3 flex items-center justify-between gap-1.5 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-stone-600 hover:text-stone-900 border border-stone-200 rounded-md shrink-0 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <img
              src="/assets/aistudio/BNHS_LOGO_29bb7e4c.jpg"
              alt="Barobo NHS Seal"
              className="lg:hidden w-7 h-7 rounded-full object-cover border border-stone-200 shrink-0"
            />
            <div className="text-xs font-medium text-stone-500 truncate min-w-0">
              <span className="text-[#661224] sm:text-stone-900 font-bold sm:font-semibold">
                SUKOD Portal
              </span>
              <span className="hidden md:inline mx-2 text-stone-300">/</span>
              <span className="hidden md:inline">{breadcrumbTrail}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">

            {!isStudentMode && (
              <>
                <select
                  value={selectedTerm}
                  onChange={(e) => {
                    const next = e.target.value as TermOption;
                    setSelectedTerm(next);
                    setSheetTermFilter(next);
                  }}
                  aria-label="Select assessment term"
                  className="px-2 sm:px-2.5 py-1.5 text-xs font-medium bg-[#FAF8F8] border border-stone-300 rounded-md text-stone-700 focus:outline-none focus:border-[#661224]"
                >
                  <option value="Term 1">Term 1</option>
                  <option value="Term 2">Term 2</option>
                  <option value="Term 3">Term 3</option>
                </select>

                <button
                  type="button"
                  onClick={() => {
                    setQuestionnaireSubTab('upload');
                    setActiveTab('tos_questionnaire');
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden md:inline">Upload the Test Questionnaire</span>
                  <span className="hidden sm:inline md:hidden">Upload Test</span>
                  <span className="sm:hidden">Upload</span>
                </button>
              </>
            )}

            <AutoCloudSyncControl {...autoCloudSyncProps} />

            <button
              type="button"
              onClick={() => setChangePasswordModalOpen(true)}
              title="Change Password & Send Email Confirmation"
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#661224] shrink-0" />
              <span className="hidden xl:inline">Change Password</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              title="Logout"
              className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-semibold text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded-md hover:bg-[#F8E8EC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xs:inline sm:inline">Logout</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="print-full flex-1 p-3.5 sm:p-5 lg:p-7 max-w-[1600px] w-full mx-auto space-y-5 sm:space-y-6">
          {/* Action Confirmation Toast */}
          {notice && (
            <div className="no-print flex items-center justify-between gap-3 px-4 py-3 bg-[#FEFAEE] border border-[#DFC47F] rounded-md text-xs text-[#6B4605]">
              <span className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 text-[#93640C] shrink-0" />
                {notice}
              </span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss notification"
                className="text-stone-500 hover:text-stone-900 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* ==================== STUDENT ROLE: LRN LOGIN & ANTI-CHEAT EXAM PORTAL ==================== */}
          {isStudentMode && (
            <StudentExamPortalView
              schoolName={schoolName}
              schoolYear={schoolYear}
              students={students}
              schedules={schedules}
              assessments={assessments}
              examPackages={examPackages}
              activityLogs={activityLogs}
              retakeRequests={retakeRequests}
              onUpsertActivityLog={handleUpsertActivityLog}
              onSubmitStudentExam={handleStudentSubmitExam}
              onRequestRetake={handleRequestRetake}
              initialStudent={directStudentLogin}
              onLogout={handleLogout}
              onOpenChangePassword={
                directStudentLogin ? () => setChangePasswordModalOpen(true) : undefined
              }
            />
          )}

          {/* ==================== TEACHER: TEACHER PROFILE ==================== */}
          {isTeacher && activeTab === 'department_setup' && (
            <TeacherDepartmentSetupView
              activeAccount={activeAccount}
              schoolYear={schoolYear}
              selectedTerm={selectedTerm}
              teacherAssessments={teacherAllTermRecords}
              onSaveTeacherProfile={handleSaveTeacherProfile}
              onRenameSubject={handleRenameAssignedSubject}
              onDeleteSubject={handleDeleteAssignedSubject}
              onEditSection={(rec) =>
                setEditModalState({ open: true, record: rec, isNew: false })
              }
              onDeleteSection={handleDeleteSection}
              onOpenSubjectSheet={(subjHeader, t) => {
                setSelectedSubjectHeader(subjHeader);
                setSelectedTerm(t);
                setSheetTermFilter(t);
                setActiveTab('results');
              }}
            />
          )}

          {/* ==================== TEACHER: EXAMINATION RESULTS ==================== */}
          {isTeacher && activeTab === 'results' && (
            <div className="space-y-6">
              <div className="no-print flex flex-wrap items-end justify-between gap-3 sm:gap-4">
                <div>
                  <h1 className="text-lg sm:text-xl font-bold text-stone-900 tracking-tight">
                    Teacher Account — Consolidated Assessment Results
                  </h1>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-500">
                    <span>{activeAccount.name}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Assigned: {activeAccount.assignedSubjects.join(', ') || 'None yet'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {selectedTerm} ({activeSubjectMeta.schoolYear || schoolYear})
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setActiveTab('department_setup')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Teacher Profile
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('item_analysis')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <BarChart3 className="w-3.5 h-3.5 text-[#661224]" />
                    View Item Analysis
                  </button>
                  {isAuthenticatedSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => handleAccountSwitch('admin-principal')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded-md hover:bg-[#F8E8EC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      Back to Super Admin
                    </button>
                  )}
                </div>
              </div>

              {/* Teacher KPI Strip */}
              <div className="no-print grid grid-cols-2 lg:grid-cols-4 gap-px bg-stone-200 border border-stone-200 rounded-lg overflow-hidden">
                <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-white">
                  <p className="text-[11px] sm:text-xs text-stone-500">Assigned Sections</p>
                  <p className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-[#661224]">
                    {teacherSummary.completedSections}
                    <span className="text-[11px] sm:text-xs font-normal text-stone-400">
                      {' '}
                      / {teacherSummary.totalSections} revealed
                    </span>
                  </p>
                </div>
                <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-white">
                  <p className="text-[11px] sm:text-xs text-stone-500">Total Exam Takers</p>
                  <p className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-stone-900">
                    {teacherSummary.totalTakers}
                  </p>
                </div>
                <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-[#FEFAEE]">
                  <p className="text-[11px] sm:text-xs text-[#7A5107]">Average Subject MPS</p>
                  <p className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-[#93640C]">
                    {formatPct(teacherSummary.avgMps)}
                  </p>
                </div>
                <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-white">
                  <p className="text-[11px] sm:text-xs text-stone-500">Avg P-Score / Skewness</p>
                  <p className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-stone-900">
                    {teacherSummary.avgPScore.toFixed(2)} /{' '}
                    {teacherSummary.avgSkewness.toFixed(2)}
                  </p>
                </div>
              </div>

              {visibleSubjectHeaders.length > 1 && (
                <div className="no-print flex items-center gap-1.5 border-b border-stone-200 pb-2 overflow-x-auto no-scrollbar">
                  {visibleSubjectHeaders.map((subj) => {
                    const meta = activeAccount.subjectMeta?.[subj];
                    const sample = teacherAllTermRecords.find(
                      (r) => r.subjectHeader === subj
                    );
                    const dept = meta?.department || sample?.department;
                    const cat = meta?.shsCategory || sample?.shsCategory;
                    const label =
                      dept === 'SHS' && cat
                        ? formatSubjectDisplayTitle(subj, dept, cat)
                        : subj;
                    return (
                      <button
                        key={subj}
                        type="button"
                        onClick={() => setSelectedSubjectHeader(subj)}
                        className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          selectedSubjectHeader === subj
                            ? 'bg-[#661224] text-white'
                            : 'text-stone-600 hover:bg-stone-200/70'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}

              <OfficialAssessmentTable
                schoolName={schoolName}
                subjectHeader={selectedSubjectHeader}
                term={selectedTerm}
                schoolYear={activeSubjectMeta.schoolYear || schoolYear}
                records={activeSubjectAllTermRecords}
                examPackages={examPackages}
                department={activeSubjectMeta.department}
                shsCategory={activeSubjectMeta.shsCategory}
                selectedTermFilter={sheetTermFilter}
                onChangeTermFilter={(next) => {
                  setSheetTermFilter(next);
                  if (next !== 'ALL') setSelectedTerm(next);
                }}
                showGraph={true}
                canEdit={true}
                onEditSection={(rec) =>
                  setEditModalState({ open: true, record: rec, isNew: false })
                }
                onDeleteSection={handleDeleteSection}
                onConductExam={(rec) => setExamModalRecord(rec)}
                onOpenUpload={() => setUploadModalOpen(true)}
              />

              {/* Subject-Restricted Individual Student Exam Scores */}
              <TeacherStudentScoresView
                activeAccount={activeAccount}
                term={selectedTerm}
                schoolYear={schoolYear}
                selectedSubjectHeader={selectedSubjectHeader}
                availableSubjects={visibleSubjectHeaders}
                onSelectSubject={setSelectedSubjectHeader}
                assessments={teacherRecords}
                activityLogs={activityLogs}
                schedules={schedules}
                compact={true}
                onOpenFullView={() => setActiveTab('student_scores')}
              />
            </div>
          )}

          {/* ==================== TEACHER: STUDENT EXAM SCORES (SUBJECT-ONLY) ==================== */}
          {isTeacher && activeTab === 'student_scores' && (
            <TeacherStudentScoresView
              activeAccount={activeAccount}
              term={selectedTerm}
              schoolYear={schoolYear}
              selectedSubjectHeader={selectedSubjectHeader}
              availableSubjects={visibleSubjectHeaders}
              onSelectSubject={setSelectedSubjectHeader}
              assessments={teacherRecords}
              activityLogs={activityLogs}
              schedules={schedules}
            />
          )}

          {/* ==================== TEACHER: PENDING EXAMS ==================== */}
          {isTeacher && activeTab === 'pending' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-xl font-bold text-stone-900 tracking-tight">
                  Pending Examinations — Auto-Reveal After Taking Exam
                </h1>
                <p className="mt-1 text-xs text-stone-500">
                  Learners can sign in via the Student LRN Portal to take scheduled exams, or you can run a quick classroom exam session directly below. Once submitted, Actual Takers, Min, Max, Average, Median, Std. Dev., MPS, Male/Female Proficiency totals, P-SCORE, Skewness, and Item Analysis reveal automatically with zero manual encoding.
                </p>
              </div>

              {teacherPendingRecords.length === 0 ? (
                <div className="bg-white border border-stone-200 rounded-lg p-10 text-center">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                  <p className="mt-3 text-sm font-semibold text-stone-800">
                    All assigned sections for {selectedTerm} have completed and revealed their examination tables.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('results')}
                    className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] cursor-pointer"
                  >
                    View Examination Results Table
                  </button>
                </div>
              ) : (
                <div className="bg-white border border-stone-200 rounded-lg divide-y divide-stone-200">
                  {teacherPendingRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-5 flex flex-wrap items-center justify-between gap-4"
                    >
                      <div>
                        <h3 className="text-base font-bold text-[#661224]">
                          {rec.subjectHeader} · Section {rec.section}
                        </h3>
                        <p className="mt-0.5 text-xs text-stone-500">
                          {rec.department} · {rec.term} · {rec.schoolYear} · Teacher:{' '}
                          {rec.teacherProfile.name || activeAccount.name}
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setExamModalRecord(rec)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
                        >
                          <ClipboardCheck className="w-4 h-4" />
                          Launch Classroom Exam
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ==================== CREATE & UPLOAD TEST QUESTIONNAIRE / TOS ==================== */}
          {!isStudentMode && activeTab === 'tos_questionnaire' && (
            <TOSQuestionnaireView
              initialSubTab={questionnaireSubTab}
              subjectHeader={selectedSubjectHeader}
              department={activeSubjectMeta.department}
              gradeLevel={activeSubjectMeta.gradeLevel}
              shsCategory={activeSubjectMeta.shsCategory}
              term={selectedTerm}
              availableSubjects={visibleSubjectHeaders}
              onSelectSubject={setSelectedSubjectHeader}
              examPackage={activeExamPackage}
              allExamPackages={examPackages}
              isCloudConnected={Boolean(firebaseUser)}
              currentUserName={activeAccount.name || firebaseUser?.displayName || 'Teacher'}
              onSavePackage={handleSaveExamPackage}
              onLaunchExamForSubject={() => {
                const target =
                  activeSubjectRecords.find((r) => r.examStatus === 'pending') ||
                  activeSubjectRecords[0];
                if (target) {
                  setExamModalRecord(target);
                } else {
                  setEditModalState({ open: true, record: null, isNew: true });
                }
              }}
            />
          )}

          {/* ==================== ITEM ANALYSIS (TEACHER & SUPER ADMIN CONSOLIDATED) ==================== */}
          {!isStudentMode && activeTab === 'item_analysis' && (
            <ItemAnalysisView
              schoolName={schoolName}
              mode={isSuperAdmin ? 'admin' : 'teacher'}
              term={selectedTerm}
              schoolYear={schoolYear}
              records={isSuperAdmin ? termRecords : teacherRecords}
              examPackages={examPackages}
              selectedSubjectHeader={selectedSubjectHeader}
              availableSubjects={visibleSubjectHeaders}
              onSelectSubject={setSelectedSubjectHeader}
              onEditItemRow={isSuperAdmin ? handleEditItemAnalysisRow : undefined}
              onDeleteItemRow={isSuperAdmin ? handleDeleteItemAnalysisRow : undefined}
              onEditCompetencyRow={isSuperAdmin ? handleEditCompetencyAnalysisRow : undefined}
              onDeleteCompetencyRow={isSuperAdmin ? handleDeleteCompetencyAnalysisRow : undefined}
            />
          )}

          {/* ==================== STUDENTS & EXAM SCHEDULES ==================== */}
          {!isStudentMode && activeTab === 'students_schedules' && (
            <StudentRegistryScheduleView
              activeAccount={activeAccount}
              term={selectedTerm}
              students={students}
              sections={isSuperAdmin ? assessments : teacherAllTermRecords}
              schedules={isSuperAdmin ? schedules : teacherSchedules}
              onAddStudent={handleAddStudent}
              onDeleteStudent={handleDeleteStudent}
              onSaveSchedule={handleSaveSchedule}
              onDeleteSchedule={handleDeleteSchedule}
              onEnsureSectionForSchedule={handleEnsureSectionForSchedule}
            />
          )}

          {/* ==================== ACTIVITY LOGS & RETAKE REQUESTS ==================== */}
          {!isStudentMode && activeTab === 'activity_logs' && (
            <ActivityLogRetakesView
              activeAccount={activeAccount}
              activityLogs={activityLogs}
              retakeRequests={retakeRequests}
              onUnlockExam={handleUnlockExam}
              onUpdateActivityLog={handleUpdateActivityLog}
              onDeleteActivityLog={handleDeleteActivityLog}
              onRespondRetake={handleRespondRetake}
            />
          )}

          {/* ==================== SUPER ADMIN: TEACHER ACCOUNTS & BACKUP ==================== */}
          {isSuperAdmin && activeTab === 'super_admin_system' && (
            <SuperAdminSystemView
              schoolName={schoolName}
              schoolYear={schoolYear}
              onChangeSchoolIdentity={handleChangeSchoolIdentity}
              onChangeSchoolYear={handleChangeSchoolYear}
              selectedTerm={selectedTerm}
              onChangeTerm={setSelectedTerm}
              accounts={accounts}
              onAddTeacherAccount={handleAddTeacherAccount}
              onUpdateTeacherAccount={handleUpdateTeacherAccount}
              onDeleteTeacherAccount={handleDeleteTeacherAccount}
              backupData={{
                schoolName,
                schoolYear,
                accounts,
                students,
                assessments,
                examPackages,
                schedules,
                activityLogs,
                retakeRequests,
              }}
              onRestoreBackup={handleRestoreBackup}
              autoCloudSync={autoCloudSyncProps}
            />
          )}

          {/* ==================== SUPER ADMIN: CONSOLIDATED ASSESSMENT RESULTS ==================== */}
          {isSuperAdmin && activeTab === 'results' && (
            <div className="space-y-5">
              <div className="no-print flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="text-xl font-bold text-stone-900 tracking-tight">
                    Super Admin — School-Wide Consolidated Assessment Data
                  </h1>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                    <span>{activeAccount.name}</span>
                    <span aria-hidden="true">·</span>
                    <span>{schoolName} (JHS &amp; SHS)</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {selectedTerm} ({schoolYear})
                    </span>
                  </div>
                </div>
              </div>

              <AdminConsolidatedView
                schoolName={schoolName}
                onChangeSchoolIdentity={handleChangeSchoolIdentity}
                records={assessments}
                examPackages={examPackages}
                term={selectedTerm}
                onChangeTerm={(next) => {
                  setSelectedTerm(next);
                  setSheetTermFilter(next);
                }}
                schoolYear={schoolYear}
                onEditSection={(rec) =>
                  setEditModalState({ open: true, record: rec, isNew: false })
                }
                onSaveSections={handleSaveSectionsBatch}
                onDeleteSection={handleDeleteSection}
                onDeleteSections={handleDeleteSectionsBatch}
                onConductExam={(rec) => setExamModalRecord(rec)}
                onOpenUpload={() => setUploadModalOpen(true)}
              />
            </div>
          )}

          {/* ==================== SUPER ADMIN: ALL SUBJECT SHEETS ==================== */}
          {isSuperAdmin && activeTab === 'admin_sheets' && (
            <div className="space-y-5">
              <div className="no-print flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-xl font-bold text-stone-900 tracking-tight">
                    Official Subject Assessment Sheets
                  </h1>
                  <p className="mt-0.5 text-xs text-stone-500">
                    Inspect the full Barobo NHS spreadsheet for any conducted JHS or SHS subject.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-1">
                  {visibleSubjectHeaders.map((subj) => (
                    <button
                      key={subj}
                      type="button"
                      onClick={() => setSelectedSubjectHeader(subj)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedSubjectHeader === subj
                          ? 'bg-[#661224] text-white'
                          : 'bg-white border border-stone-300 text-stone-700 hover:bg-stone-50'
                      }`}
                    >
                      {subj}
                    </button>
                  ))}
                </div>
              </div>

              <OfficialAssessmentTable
                schoolName={schoolName}
                subjectHeader={selectedSubjectHeader}
                term={selectedTerm}
                schoolYear={activeSubjectMeta.schoolYear || schoolYear}
                records={activeSubjectAllTermRecords}
                examPackages={examPackages}
                department={activeSubjectMeta.department}
                shsCategory={activeSubjectMeta.shsCategory}
                selectedTermFilter={sheetTermFilter}
                onChangeTermFilter={(next) => {
                  setSheetTermFilter(next);
                  if (next !== 'ALL') setSelectedTerm(next);
                }}
                showGraph={true}
                canEdit={true}
                onEditSection={(rec) =>
                  setEditModalState({ open: true, record: rec, isNew: false })
                }
                onDeleteSection={handleDeleteSection}
                onConductExam={(rec) => setExamModalRecord(rec)}
                onOpenUpload={() => setUploadModalOpen(true)}
              />
            </div>
          )}
        </main>

        {/* Official Portal Footer (Admin, Teacher & Student Accounts) */}
        <footer
          className={`no-print border-t border-stone-200 bg-white px-4 sm:px-6 lg:px-7 pt-3.5 text-center text-[11px] sm:text-xs text-stone-600 ${
            isStudentMode ? 'pb-5' : 'pb-20 lg:pb-4'
          }`}
        >
          <p className="max-w-[1600px] mx-auto leading-relaxed">
            <span className="font-semibold text-[#661224]">{schoolName}</span> · SUKOD (Student Understanding, Knowledge, Outcomes, and Data) Assessment and Academic Performance Monitoring Tool{' '}
            <span className="font-semibold text-stone-800 whitespace-nowrap">
              Developed by: Bless T. Tajale
            </span>
          </p>
        </footer>

        {/* ==================== MOBILE & TABLET BOTTOM NAVIGATION BAR ==================== */}
        {!isStudentMode && (
          <nav
            aria-label="Mobile quick navigation"
            className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-xs border-t border-stone-200 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] px-1 pt-1.5 safe-bottom-nav grid grid-cols-5 gap-0.5"
          >
            {isTeacher ? (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab('results')}
                  className={`flex flex-col items-center justify-center py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                    activeTab === 'results'
                      ? 'text-[#661224] bg-[#FDF5F7]'
                      : 'text-stone-500'
                  }`}
                >
                  <Table2 className="w-4 h-4 mb-0.5" />
                  <span>Results</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('student_scores')}
                  className={`flex flex-col items-center justify-center py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                    activeTab === 'student_scores'
                      ? 'text-[#661224] bg-[#FDF5F7]'
                      : 'text-stone-500'
                  }`}
                >
                  <Award className="w-4 h-4 mb-0.5" />
                  <span>Scores</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuestionnaireSubTab('manual');
                    setActiveTab('tos_questionnaire');
                  }}
                  className={`flex flex-col items-center justify-center py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                    activeTab === 'tos_questionnaire'
                      ? 'text-[#661224] bg-[#FDF5F7]'
                      : 'text-stone-500'
                  }`}
                >
                  <BookOpenCheck className="w-4 h-4 mb-0.5" />
                  <span>Exams</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('item_analysis')}
                  className={`flex flex-col items-center justify-center py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                    activeTab === 'item_analysis'
                      ? 'text-[#661224] bg-[#FDF5F7]'
                      : 'text-stone-500'
                  }`}
                >
                  <BarChart3 className="w-4 h-4 mb-0.5" />
                  <span>Analysis</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('activity_logs')}
                  className={`relative flex flex-col items-center justify-center py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                    activeTab === 'activity_logs'
                      ? 'text-[#661224] bg-[#FDF5F7]'
                      : 'text-stone-500'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4 mb-0.5" />
                  <span>Logs</span>
                  {attentionAlertCount > 0 && (
                    <span className="absolute top-0.5 right-2.5 text-[9px] font-mono font-bold text-red-700">
                      {attentionAlertCount}
                    </span>
                  )}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab('results')}
                  className={`flex flex-col items-center justify-center py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                    activeTab === 'results'
                      ? 'text-[#661224] bg-[#FDF5F7]'
                      : 'text-stone-500'
                  }`}
                >
                  <Building2 className="w-4 h-4 mb-0.5" />
                  <span>Summary</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('item_analysis')}
                  className={`flex flex-col items-center justify-center py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                    activeTab === 'item_analysis'
                      ? 'text-[#661224] bg-[#FDF5F7]'
                      : 'text-stone-500'
                  }`}
                >
                  <BarChart3 className="w-4 h-4 mb-0.5" />
                  <span>Analysis</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('students_schedules')}
                  className={`flex flex-col items-center justify-center py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                    activeTab === 'students_schedules'
                      ? 'text-[#661224] bg-[#FDF5F7]'
                      : 'text-stone-500'
                  }`}
                >
                  <Users className="w-4 h-4 mb-0.5" />
                  <span>Students</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('activity_logs')}
                  className={`relative flex flex-col items-center justify-center py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                    activeTab === 'activity_logs'
                      ? 'text-[#661224] bg-[#FDF5F7]'
                      : 'text-stone-500'
                  }`}
                >
                  <ShieldAlert className="w-4 h-4 mb-0.5" />
                  <span>Logs</span>
                  {attentionAlertCount > 0 && (
                    <span className="absolute top-0.5 right-2.5 text-[9px] font-mono font-bold text-red-700">
                      {attentionAlertCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('super_admin_system')}
                  className={`flex flex-col items-center justify-center py-1 rounded-md text-[10px] font-semibold cursor-pointer ${
                    activeTab === 'super_admin_system'
                      ? 'text-[#661224] bg-[#FDF5F7]'
                      : 'text-stone-500'
                  }`}
                >
                  <Settings className="w-4 h-4 mb-0.5" />
                  <span>Admin</span>
                </button>
              </>
            )}
          </nav>
        )}
      </div>

      {/* ==================== MODALS ==================== */}
      <UploadExcelModal
        isOpen={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        activeAccount={activeAccount}
        currentTerm={selectedTerm}
        onImportRecords={handleImportRecords}
      />

      <ExamSessionModal
        record={examModalRecord}
        examPackage={modalExamPackage}
        onClose={() => setExamModalRecord(null)}
        onSubmitExamResults={handleCompleteExamReveal}
        onGoToUploadQuestionnaire={() => {
          if (examModalRecord) {
            setSelectedSubjectHeader(examModalRecord.subjectHeader);
          }
          setQuestionnaireSubTab('upload');
          setActiveTab('tos_questionnaire');
        }}
      />

      {editModalState.open && (
        <EditSectionModal
          record={editModalState.record}
          isNew={editModalState.isNew}
          defaultSubjectHeader={selectedSubjectHeader}
          defaultDepartment={activeSubjectMeta.department}
          defaultGradeLevel={activeSubjectMeta.gradeLevel}
          defaultShsCategory={activeSubjectMeta.shsCategory}
          defaultTeacherId={activeAccount.id}
          defaultTeacherName={activeAccount.role === 'teacher' ? activeAccount.name : ''}
          defaultTeacherProfile={activeAccount.profile}
          defaultTerm={selectedTerm}
          defaultSchoolYear={activeSubjectMeta.schoolYear || schoolYear}
          defaultSection={activeSubjectRecords[0]?.section || ''}
          onClose={() =>
            setEditModalState({ open: false, record: null, isNew: false })
          }
          onSave={handleSaveSection}
        />
      )}

      {/* Change Password Modal (automatically emails confirmation notice) */}
      <ChangePasswordModal
        isOpen={changePasswordModalOpen}
        onClose={() => setChangePasswordModalOpen(false)}
        accountName={
          isStudentMode && directStudentLogin
            ? directStudentLogin.fullName
            : activeAccount.name
        }
        roleLabel={
          isStudentMode && directStudentLogin
            ? `Student · LRN ${directStudentLogin.lrn}`
            : activeAccount.role === 'super_admin'
            ? 'Super Admin'
            : 'Teacher / Adviser'
        }
        defaultEmail={
          isStudentMode && directStudentLogin
            ? directStudentLogin.email || ''
            : activeAccount.email || firebaseUser?.email || ''
        }
        existingPasswordHash={
          isStudentMode && directStudentLogin
            ? isHashedPassword(directStudentLogin.password)
              ? directStudentLogin.password
              : undefined
            : activeAccount.passwordHash
        }
        existingPlainPassword={
          isStudentMode &&
          directStudentLogin &&
          !isHashedPassword(directStudentLogin.password)
            ? directStudentLogin.password
            : undefined
        }
        showDefaultPasswordHint={!isStudentMode && !activeAccount.passwordHash}
        onPasswordUpdated={(res) => {
          if (isStudentMode && directStudentLogin) {
            handleUpdateStudentPassword(directStudentLogin.id, {
              email: res.email,
              passwordHash: res.newPasswordHash,
              emailMessage: res.emailMessage,
            });
          } else {
            handleUpdateAccountPassword(activeAccount.id, {
              email: res.email,
              passwordHash: res.newPasswordHash,
              passwordUpdatedAt: res.passwordUpdatedAt,
              emailMessage: res.emailMessage,
            });
          }
        }}
      />

      {/* Admin-Only Portal GIF Banner Manager Modal (2210 × 315 px) */}
      {isSuperAdmin && (
        <PortalBannerManagerModal
          open={bannerModalOpen}
          banner={
            portalBanner
              ? {
                  ...portalBanner,
                  url: resolvedBannerImgSrc || portalBanner.url,
                }
              : null
          }
          schoolName={schoolName}
          onClose={() => setBannerModalOpen(false)}
          onBannerChange={handlePortalBannerChange}
        />
      )}
    </div>
  );
}
