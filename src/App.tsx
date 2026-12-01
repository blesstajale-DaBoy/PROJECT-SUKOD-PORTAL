import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  BookOpenCheck,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  GraduationCap,
  Layers,
  Menu,
  Plus,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  ExamActivityLog,
  ExamScheduleConfig,
  RetakeRequest,
  SectionAssessment,
  StudentExamSubmission,
  StudentRecord,
  SubjectExamPackage,
  TermOption,
  UserAccount,
} from './types/assessment';
import {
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
import { ItemAnalysisView } from './components/ItemAnalysisView';
import { StudentRegistryScheduleView } from './components/StudentRegistryScheduleView';
import { ActivityLogRetakesView } from './components/ActivityLogRetakesView';
import {
  PortalBackupPayload,
  SuperAdminSystemView,
} from './components/SuperAdminSystemView';
import { StudentExamPortalView } from './components/StudentExamPortalView';
import { TeacherStudentScoresView } from './components/TeacherStudentScoresView';
import { downloadOfficialTemplate } from './utils/excelService';
import {
  computeSchoolSummary,
  computeSectionStatsFromStudents,
  formatPct,
  inferDepartmentFromGrade,
  round2,
} from './utils/calculations';

const STORAGE_KEYS = {
  schoolYear: 'sukod_portal_sy_v3',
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

export default function App() {
  const [schoolYear, setSchoolYear] = useState<string>(() =>
    loadStoredString(STORAGE_KEYS.schoolYear, SCHOOL_YEAR)
  );
  const [accounts, setAccounts] = useState<UserAccount[]>(() => {
    const loaded = loadStoredArray<UserAccount>(STORAGE_KEYS.accounts, SEED_ACCOUNTS);
    return loaded.length > 0 ? loaded : SEED_ACCOUNTS;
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
  const [activeTab, setActiveTab] = useState<ActiveViewTab>('results');
  const [questionnaireSubTab, setQuestionnaireSubTab] = useState<'manual' | 'upload'>(
    'manual'
  );
  const [selectedSubjectHeader, setSelectedSubjectHeader] =
    useState<string>('ENGLISH - 7');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Modals
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [examModalRecord, setExamModalRecord] = useState<SectionAssessment | null>(null);
  const [editModalState, setEditModalState] = useState<{
    open: boolean;
    record: SectionAssessment | null;
    isNew: boolean;
  }>({ open: false, record: null, isNew: false });

  // Notification banner
  const [notice, setNotice] = useState<string | null>(null);

  // Persist state in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.schoolYear, schoolYear);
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
  }, [
    schoolYear,
    accounts,
    students,
    assessments,
    examPackages,
    schedules,
    activityLogs,
    retakeRequests,
  ]);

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

  const isSuperAdmin = activeAccount.role === 'super_admin';
  const isTeacher = activeAccount.role === 'teacher';
  const isStudentMode = activeAccount.role === 'student';

  // Records scoped to the selected term
  const termRecords = useMemo(
    () => assessments.filter((r) => r.term === selectedTerm),
    [assessments, selectedTerm]
  );

  // Teacher Account records: strictly scoped to assigned subjects
  const teacherRecords = useMemo(() => {
    if (!isTeacher) return termRecords;
    return termRecords.filter(
      (r) =>
        activeAccount.assignedSubjects.includes(r.subjectHeader) ||
        r.teacherId === activeAccount.id
    );
  }, [termRecords, activeAccount, isTeacher]);

  const visibleSubjectHeaders = useMemo(() => {
    const source = isSuperAdmin ? termRecords : teacherRecords;
    const set = new Set<string>();
    if (isTeacher) {
      activeAccount.assignedSubjects.forEach((s) => set.add(s));
    }
    source.forEach((r) => set.add(r.subjectHeader));
    return Array.from(set).sort();
  }, [activeAccount, isSuperAdmin, isTeacher, termRecords, teacherRecords]);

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

  // ==================== HANDLERS ====================
  const handleImportRecords = (
    imported: SectionAssessment[],
    replaceMatching: boolean
  ) => {
    setAssessments((prev) => {
      const next = [...prev];
      for (const incoming of imported) {
        const matchedTeacher = accounts.find(
          (a) =>
            a.role === 'teacher' &&
            a.assignedSubjects.includes(incoming.subjectHeader)
        );
        const enriched: SectionAssessment = {
          ...incoming,
          teacherId: matchedTeacher ? matchedTeacher.id : incoming.teacherId,
        };

        const existingIdx = next.findIndex(
          (r) =>
            r.subjectHeader === enriched.subjectHeader &&
            r.section.toUpperCase() === enriched.section.toUpperCase() &&
            r.term === enriched.term
        );

        if (existingIdx >= 0 && replaceMatching) {
          next[existingIdx] = { ...enriched, id: next[existingIdx].id };
        } else {
          next.push(enriched);
        }
      }
      return next;
    });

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
    setAssessments((prev) => {
      const idx = prev.findIndex((r) => r.id === updated.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = updated;
        return copy;
      }
      return [...prev, updated];
    });
    setSelectedSubjectHeader(updated.subjectHeader);
    setNotice(
      `Saved ${updated.subjectHeader} (${updated.section}). Exam metrics will reveal automatically once learners complete the exam.`
    );
  };

  const handleCompleteExamReveal = (updated: SectionAssessment) => {
    setAssessments((prev) =>
      prev.map((r) => (r.id === updated.id ? updated : r))
    );
    setSelectedSubjectHeader(updated.subjectHeader);
    setNotice(
      `Exam graded for ${updated.section} (${updated.actualTakers} takers). Assessment Table, Admin Consolidated Results, and Item Analysis updated automatically.`
    );
  };

  const handleDeleteSection = (recordId: string) => {
    setAssessments((prev) => prev.filter((r) => r.id !== recordId));
    setNotice('Section assessment record removed.');
  };

  const handleSaveExamPackage = (pkg: SubjectExamPackage) => {
    setExamPackages((prev) => {
      const idx = prev.findIndex(
        (p) => p.subjectHeader === pkg.subjectHeader && p.term === pkg.term
      );
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = pkg;
        return copy;
      }
      return [...prev, pkg];
    });
    setNotice(
      `Saved Test Questionnaire & TOS for ${pkg.subjectHeader} (${pkg.term}) with original item sequence preserved.`
    );
  };

  const handleAddStudent = (student: StudentRecord) => {
    setStudents((prev) => [student, ...prev]);
    setNotice(
      `Registered ${student.fullName} (LRN ${student.lrn}) under Section ${student.section}.`
    );
  };

  const handleDeleteStudent = (studentId: string) => {
    setStudents((prev) => prev.filter((s) => s.id !== studentId));
    setNotice('Student removed from registry.');
  };

  const handleSaveSchedule = (schedule: ExamScheduleConfig) => {
    setSchedules((prev) => {
      const idx = prev.findIndex(
        (s) => s.sectionAssessmentId === schedule.sectionAssessmentId
      );
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = schedule;
        return copy;
      }
      return [schedule, ...prev];
    });
    setNotice(
      `Saved Exam Schedule for ${schedule.subjectHeader} — ${schedule.section} (${schedule.term}).`
    );
  };

  const handleUpsertActivityLog = (log: ExamActivityLog) => {
    setActivityLogs((prev) => {
      const idx = prev.findIndex((l) => l.id === log.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = log;
        return copy;
      }
      return [log, ...prev];
    });
  };

  const handleUnlockExam = (logId: string, unlockedBy: string) => {
    const nowIso = new Date().toISOString();
    setActivityLogs((prev) =>
      prev.map((log) => {
        if (log.id !== logId) return log;
        const updatedLocks = log.lockEvents.map((ev, i) =>
          i === log.lockEvents.length - 1
            ? { ...ev, unlockedBy, unlockedAt: nowIso }
            : ev
        );
        return {
          ...log,
          isLocked: false,
          status: 'in_progress',
          lockEvents: updatedLocks,
        };
      })
    );
    setNotice(`Examination unlocked by ${unlockedBy}. Student can now resume immediately.`);
  };

  const handleRequestRetake = (request: RetakeRequest) => {
    setRetakeRequests((prev) => [request, ...prev]);
    setNotice(
      `Retake request submitted for ${request.subjectHeader} (${request.term}). Subject Teacher notified.`
    );
  };

  const handleRespondRetake = (
    requestId: string,
    decision: 'approved' | 'declined',
    retakeDateTime?: string
  ) => {
    setRetakeRequests((prev) =>
      prev.map((req) =>
        req.id === requestId
          ? {
              ...req,
              status: decision,
              scheduledRetakeDateTime:
                decision === 'approved' ? retakeDateTime : undefined,
              reviewedBy: activeAccount.name,
            }
          : req
      )
    );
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

    setAssessments((prev) =>
      prev.map((rec) => {
        if (rec.id !== payload.sectionAssessmentId) return rec;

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

        if (hasIndividualMode) {
          // Replace prior attempt for the same LRN if retaking, else append
          const filtered = existingSubs.filter(
            (s) => s.studentLrn !== payload.student.lrn
          );
          const nextSubmissions = [...filtered, submission];
          const computed = computeSectionStatsFromStudents(
            nextSubmissions,
            payload.totalItems
          );
          return {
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
        }

        // Fallback when appending a student to an aggregate-only uploaded Excel section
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

        return {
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
      })
    );
  };

  const handleAddTeacherAccount = (acc: UserAccount) => {
    setAccounts((prev) => [...prev, acc]);
    setNotice(`Created Teacher / Adviser account for ${acc.name}.`);
  };

  const handleDeleteTeacherAccount = (accountId: string) => {
    setAccounts((prev) => prev.filter((a) => a.id !== accountId));
    if (activeAccountId === accountId) {
      setActiveAccountId(SEED_ACCOUNTS[0].id);
    }
    setNotice('Teacher account removed.');
  };

  const handleRestoreBackup = (payload: PortalBackupPayload) => {
    setSchoolYear(payload.schoolYear);
    setAccounts(payload.accounts);
    setStudents(payload.students);
    setAssessments(payload.assessments);
    setExamPackages(payload.examPackages);
    setSchedules(payload.schedules);
    setActivityLogs(payload.activityLogs);
    setRetakeRequests(payload.retakeRequests);
    setNotice('Full system backup restored successfully.');
  };

  const handleResetDemo = () => {
    Object.values(STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
    setSchoolYear(SCHOOL_YEAR);
    setAccounts(SEED_ACCOUNTS);
    setStudents(SEED_STUDENTS);
    setAssessments(SEED_ASSESSMENTS);
    setExamPackages(SEED_EXAM_PACKAGES);
    setSchedules(SEED_SCHEDULES);
    setActivityLogs(SEED_ACTIVITY_LOGS);
    setRetakeRequests(SEED_RETAKE_REQUESTS);
    setSelectedTerm('Term 1');
    setNotice(
      'Restored Barobo NHS SY 2026–2027 sample dataset (Super Admin, Teachers, Students, Schedules, Logs, TOS & Questionnaires).'
    );
  };

  const activeSubjectRecords = useMemo(() => {
    const pool = isSuperAdmin ? termRecords : teacherRecords;
    return pool.filter((r) => r.subjectHeader === selectedSubjectHeader);
  }, [isSuperAdmin, termRecords, teacherRecords, selectedSubjectHeader]);

  const activeSubjectMeta = useMemo(() => {
    const sample =
      activeSubjectRecords[0] ||
      assessments.find((r) => r.subjectHeader === selectedSubjectHeader);
    const gradeNum = selectedSubjectHeader.match(/(7|8|9|10|11|12)\b/)?.[1] || '7';
    const gradeLevel = sample?.gradeLevel || `Grade ${gradeNum}`;
    return {
      department: sample?.department || inferDepartmentFromGrade(gradeLevel),
      gradeLevel,
      shsCategory: sample?.shsCategory,
    };
  }, [activeSubjectRecords, assessments, selectedSubjectHeader]);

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
        return `Super Admin / Create & Upload Test Questionnaire / ${selectedSubjectHeader}`;
      if (activeTab === 'students_schedules')
        return 'Super Admin / Students & Exam Schedules';
      if (activeTab === 'activity_logs')
        return 'Super Admin / Activity Logs & Retake Requests';
      if (activeTab === 'super_admin_system')
        return 'Super Admin / Teacher Accounts & Backup';
      return `Super Admin / Subject Sheets / ${selectedSubjectHeader}`;
    }
    if (activeTab === 'results') return `Teacher Account / ${selectedSubjectHeader}`;
    if (activeTab === 'student_scores')
      return `Teacher Account / Student Exam Scores / ${selectedSubjectHeader}`;
    if (activeTab === 'pending') return 'Teacher Account / Pending Exams';
    if (activeTab === 'tos_questionnaire')
      return `Teacher Account / Create & Upload Test Questionnaire / ${selectedSubjectHeader}`;
    if (activeTab === 'students_schedules')
      return 'Teacher & Adviser / Students & Exam Schedules';
    if (activeTab === 'activity_logs')
      return 'Teacher Account / Activity Logs & Retake Requests';
    return `Teacher Account / Item Analysis / ${selectedSubjectHeader}`;
  }, [isStudentMode, isSuperAdmin, activeTab, selectedSubjectHeader]);

  return (
    <div className="min-h-screen flex bg-[#F9F8F7] text-stone-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* ==================== LEFT INSTITUTIONAL SIDEBAR ==================== */}
      <aside
        className={`no-print fixed lg:static inset-y-0 left-0 z-40 w-64 bg-white border-r border-stone-200 flex flex-col justify-between transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="flex flex-col min-h-0 overflow-y-auto">
          {/* Official Barobo NHS Seal & SUKOD Portal Brand */}
          <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src="/assets/aistudio/BNHS_LOGO_29bb7e4c.jpg"
                alt="Barobo National High School Seal"
                className="w-11 h-11 rounded-full object-cover shrink-0 border border-stone-200 bg-white"
              />
              <div className="min-w-0">
                <div className="text-sm font-extrabold tracking-tight text-[#661224] leading-tight">
                  SUKOD Portal
                </div>
                <div className="text-[11px] text-stone-500 truncate">
                  Barobo NHS · {schoolYear}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation"
              className="lg:hidden p-1 text-stone-500 hover:text-stone-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 3-Role Portal Account Switcher */}
          <div className="px-4 py-4 border-b border-stone-200">
            <label
              htmlFor="account-switcher"
              className="block text-[11px] font-semibold text-stone-500 mb-1.5"
            >
              Active Portal Role / Account
            </label>
            <select
              id="account-switcher"
              value={activeAccountId}
              onChange={(e) => handleAccountSwitch(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-medium bg-[#FAF8F8] border border-stone-300 rounded-md text-stone-800 focus:outline-none focus:border-[#661224]"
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
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-stone-500">
              {isSuperAdmin ? (
                <ShieldCheck className="w-3.5 h-3.5 text-[#93640C] shrink-0" />
              ) : isStudentMode ? (
                <GraduationCap className="w-3.5 h-3.5 text-[#661224] shrink-0" />
              ) : (
                <UserCheck className="w-3.5 h-3.5 text-[#661224] shrink-0" />
              )}
              <span className="truncate">{activeAccount.title}</span>
            </div>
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
                    setQuestionnaireSubTab('manual');
                    setActiveTab('tos_questionnaire');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'tos_questionnaire'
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
                    setQuestionnaireSubTab('manual');
                    setActiveTab('tos_questionnaire');
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    activeTab === 'tos_questionnaire'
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
              </>
            )}

            {/* Assigned / Available Subjects Quick List */}
            {!isStudentMode && visibleSubjectHeaders.length > 0 && (
              <div className="pt-4 mt-4 border-t border-stone-200">
                <p className="px-3 text-[11px] font-semibold text-stone-400 mb-1.5">
                  {isSuperAdmin ? 'School Subjects' : 'Assigned Subjects'}
                </p>
                <div className="space-y-0.5">
                  {visibleSubjectHeaders.map((subj) => {
                    const isSelected =
                      selectedSubjectHeader === subj &&
                      activeTab !== 'pending' &&
                      activeTab !== 'students_schedules' &&
                      activeTab !== 'activity_logs' &&
                      activeTab !== 'super_admin_system' &&
                      !(isSuperAdmin && activeTab === 'results');
                    return (
                      <button
                        key={subj}
                        type="button"
                        onClick={() => {
                          setSelectedSubjectHeader(subj);
                          if (isSuperAdmin && activeTab === 'results') {
                            setActiveTab('admin_sheets');
                          } else if (
                            activeTab === 'pending' ||
                            activeTab === 'students_schedules' ||
                            activeTab === 'activity_logs' ||
                            activeTab === 'super_admin_system'
                          ) {
                            setActiveTab(isSuperAdmin ? 'admin_sheets' : 'results');
                          }
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#FDF5F7] text-[#661224] font-semibold'
                            : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                        }`}
                      >
                        <span className="truncate">{subj}</span>
                      </button>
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
                  setEditModalState({ open: true, record: null, isNew: true });
                  setMobileMenuOpen(false);
                }}
                className="sm:hidden w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-white hover:text-[#661224] rounded-md transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap">Add Section</span>
              </button>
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
          <button
            type="button"
            onClick={handleResetDemo}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-stone-500 hover:bg-white hover:text-stone-800 rounded-md transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">Reset Sample Data</span>
          </button>
        </div>
      </aside>

      {/* ==================== MAIN CONTENT WORKSPACE ==================== */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Workspace Header */}
        <header className="no-print sticky top-0 z-30 bg-white border-b border-stone-200 px-3 sm:px-5 lg:px-7 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-stone-600 hover:text-stone-900 border border-stone-200 rounded-md shrink-0"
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
              <span className="hidden sm:inline mx-2 text-stone-300">/</span>
              <span className="hidden sm:inline">{breadcrumbTrail}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {!isStudentMode && (
              <>
                <select
                  value={selectedTerm}
                  onChange={(e) => setSelectedTerm(e.target.value as TermOption)}
                  aria-label="Select assessment term"
                  className="px-2 sm:px-2.5 py-1.5 text-xs font-medium bg-[#FAF8F8] border border-stone-300 rounded-md text-stone-700 focus:outline-none focus:border-[#661224]"
                >
                  <option value="Term 1">Term 1</option>
                  <option value="Term 2">Term 2</option>
                  <option value="Term 3">Term 3</option>
                </select>

                <button
                  type="button"
                  onClick={() =>
                    setEditModalState({ open: true, record: null, isNew: true })
                  }
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Section
                </button>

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
                  <span className="md:hidden">Upload Test</span>
                </button>
              </>
            )}

            {isStudentMode && (
              <button
                type="button"
                onClick={() => handleAccountSwitch(accounts[0]?.id || SEED_ACCOUNTS[0].id)}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="hidden sm:inline">Switch to Teacher / Super Admin</span>
                <span className="sm:hidden">Switch Role</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main
          className={`print-full flex-1 p-3.5 sm:p-5 lg:p-7 max-w-[1600px] w-full mx-auto space-y-5 sm:space-y-6 ${
            isStudentMode ? 'pb-8' : 'pb-24 lg:pb-7'
          }`}
        >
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
            />
          )}

          {/* ==================== TEACHER: EXAMINATION RESULTS ==================== */}
          {isTeacher && activeTab === 'results' && (
            <div className="space-y-6">
              <div className="no-print flex flex-wrap items-end justify-between gap-3 sm:gap-4">
                <div>
                  <h1 className="text-lg sm:text-xl font-bold text-stone-900 tracking-tight">
                    Teacher Account — Examination Results Summary
                  </h1>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-500">
                    <span>{activeAccount.name}</span>
                    <span aria-hidden="true">·</span>
                    <span>Assigned: {activeAccount.assignedSubjects.join(', ')}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {selectedTerm} ({schoolYear})
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => handleAccountSwitch(STUDENT_PORTAL_ACCOUNT_ID)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <GraduationCap className="w-3.5 h-3.5 text-[#661224]" />
                    Student LRN Portal
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('item_analysis')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <BarChart3 className="w-3.5 h-3.5 text-[#661224]" />
                    View Item Analysis
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAccountSwitch('admin-principal')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded-md hover:bg-[#F8E8EC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    Super Admin View
                  </button>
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
                    {formatPct(teacherSummary.avgPScore, 1)} /{' '}
                    {teacherSummary.avgSkewness.toFixed(2)}
                  </p>
                </div>
              </div>

              {visibleSubjectHeaders.length > 1 && (
                <div className="no-print flex items-center gap-1.5 border-b border-stone-200 pb-2 overflow-x-auto no-scrollbar">
                  {visibleSubjectHeaders.map((subj) => (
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
                      {subj}
                    </button>
                  ))}
                </div>
              )}

              <OfficialAssessmentTable
                subjectHeader={selectedSubjectHeader}
                term={selectedTerm}
                schoolYear={schoolYear}
                records={activeSubjectRecords}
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
                          onClick={() => handleAccountSwitch(STUDENT_PORTAL_ACCOUNT_ID)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors cursor-pointer"
                        >
                          <GraduationCap className="w-3.5 h-3.5 text-[#661224]" />
                          Student LRN Exam Portal
                        </button>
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
              mode={isSuperAdmin ? 'admin' : 'teacher'}
              term={selectedTerm}
              schoolYear={schoolYear}
              records={isSuperAdmin ? termRecords : teacherRecords}
              examPackages={examPackages}
              selectedSubjectHeader={selectedSubjectHeader}
              availableSubjects={visibleSubjectHeaders}
              onSelectSubject={setSelectedSubjectHeader}
            />
          )}

          {/* ==================== STUDENTS & EXAM SCHEDULES ==================== */}
          {!isStudentMode && activeTab === 'students_schedules' && (
            <StudentRegistryScheduleView
              activeAccount={activeAccount}
              term={selectedTerm}
              students={students}
              sections={isSuperAdmin ? termRecords : teacherRecords}
              schedules={schedules}
              onAddStudent={handleAddStudent}
              onDeleteStudent={handleDeleteStudent}
              onSaveSchedule={handleSaveSchedule}
            />
          )}

          {/* ==================== ACTIVITY LOGS & RETAKE REQUESTS ==================== */}
          {!isStudentMode && activeTab === 'activity_logs' && (
            <ActivityLogRetakesView
              activeAccount={activeAccount}
              activityLogs={activityLogs}
              retakeRequests={retakeRequests}
              onUnlockExam={handleUnlockExam}
              onRespondRetake={handleRespondRetake}
            />
          )}

          {/* ==================== SUPER ADMIN: TEACHER ACCOUNTS & BACKUP ==================== */}
          {isSuperAdmin && activeTab === 'super_admin_system' && (
            <SuperAdminSystemView
              schoolYear={schoolYear}
              onChangeSchoolYear={setSchoolYear}
              selectedTerm={selectedTerm}
              onChangeTerm={setSelectedTerm}
              accounts={accounts}
              onAddTeacherAccount={handleAddTeacherAccount}
              onDeleteTeacherAccount={handleDeleteTeacherAccount}
              backupData={{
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
                    <span>Barobo National High School (JHS &amp; SHS)</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {selectedTerm} ({schoolYear})
                    </span>
                  </div>
                </div>
              </div>

              <AdminConsolidatedView
                records={termRecords}
                term={selectedTerm}
                schoolYear={schoolYear}
                onEditSection={(rec) =>
                  setEditModalState({ open: true, record: rec, isNew: false })
                }
                onDeleteSection={handleDeleteSection}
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
                subjectHeader={selectedSubjectHeader}
                term={selectedTerm}
                schoolYear={schoolYear}
                records={activeSubjectRecords}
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

        {/* ==================== MOBILE & TABLET BOTTOM NAVIGATION BAR ==================== */}
        {!isStudentMode && (
          <nav
            aria-label="Mobile quick navigation"
            className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-stone-200 px-1 py-1.5 grid grid-cols-5 gap-0.5"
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
          defaultTeacherId={activeAccount.id}
          defaultTerm={selectedTerm}
          onClose={() =>
            setEditModalState({ open: false, record: null, isNew: false })
          }
          onSave={handleSaveSection}
        />
      )}
    </div>
  );
}
