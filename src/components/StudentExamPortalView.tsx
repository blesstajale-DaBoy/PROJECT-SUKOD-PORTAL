import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  LogOut,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Shuffle,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  ExamActivityLog,
  ExamQuestion,
  ExamScheduleConfig,
  RetakeRequest,
  SectionAssessment,
  StudentRecord,
  SubjectExamPackage,
} from '../types/assessment';
import { isHashedPassword, verifyPortalPassword } from '../utils/passwordAuth';

interface StudentExamPortalViewProps {
  schoolName?: string;
  schoolYear: string;
  students: StudentRecord[];
  schedules: ExamScheduleConfig[];
  assessments: SectionAssessment[];
  examPackages: SubjectExamPackage[];
  activityLogs: ExamActivityLog[];
  retakeRequests: RetakeRequest[];
  onUpsertActivityLog: (log: ExamActivityLog) => void;
  onSubmitStudentExam: (payload: {
    sectionAssessmentId: string;
    student: StudentRecord;
    score: number;
    totalItems: number;
    percentage: number;
    passed: boolean;
    answers: Record<number, 'A' | 'B' | 'C' | 'D'>;
    itemCorrect: Record<number, boolean>;
    finalLog: ExamActivityLog;
  }) => void;
  onRequestRetake: (request: RetakeRequest) => void;
  initialStudent?: StudentRecord | null;
  onLogout?: () => void;
  onOpenChangePassword?: () => void;
}

interface ActiveExamRunState {
  schedule: ExamScheduleConfig;
  questionsByOriginalItem: Record<number, ExamQuestion>;
  displayOrder: number[]; // Shuffled or original itemNumbers; answers strictly keyed by original itemNumber
  currentIndex: number;
  answers: Record<number, 'A' | 'B' | 'C' | 'D'>;
  timePerQuestionSec: Record<number, number>;
  elapsedSeconds: number;
  totalRemainingSec: number;
  perQuestionRemainingSec: number | null;
  logId: string;
  loginTime: string;
  startTime: string;
  tabSwitchCount: number;
  warningIssuedAt?: string;
  warningModalOpen: boolean;
  lastViolationReason: string;
  lockEvents: ExamActivityLog['lockEvents'];
  isLocked: boolean;
  ipAddress: string;
  deviceInfo: string;
  attemptNumber: number;
}

interface PostExamFeedbackState {
  schedule: ExamScheduleConfig;
  score: number;
  totalItems: number;
  percentage: number;
  passed: boolean;
  retakeRequested: boolean;
}

function shuffleNumbers(nums: number[]): number[] {
  const arr = [...nums];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatScheduleWindow(start: string, end: string): string {
  const fmt = (val: string) => {
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return val;
    return d.toLocaleString('en-PH', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };
  return `${fmt(start)} — ${fmt(end)}`;
}

export const StudentExamPortalView: React.FC<StudentExamPortalViewProps> = ({
  schoolName = 'Barobo National High School',
  schoolYear,
  students,
  schedules,
  assessments,
  examPackages,
  activityLogs,
  retakeRequests,
  onUpsertActivityLog,
  onSubmitStudentExam,
  onRequestRetake,
  initialStudent,
  onLogout,
  onOpenChangePassword,
}) => {
  // Student Login State
  const [lrnInput, setLrnInput] = useState(initialStudent?.lrn || '');
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [loggedInStudent, setLoggedInStudent] = useState<StudentRecord | null>(
    initialStudent ?? null
  );
  const [loginTimestamp, setLoginTimestamp] = useState<string>(() =>
    initialStudent ? new Date().toISOString() : ''
  );

  useEffect(() => {
    if (initialStudent) {
      setLoggedInStudent(initialStudent);
      setLoginTimestamp((prev) => prev || new Date().toISOString());
    }
  }, [initialStudent]);

  // Live Exam & Result State
  const [activeRun, setActiveRun] = useState<ActiveExamRunState | null>(null);
  const [feedback, setFeedback] = useState<PostExamFeedbackState | null>(null);
  const [screenshotShieldActive, setScreenshotShieldActive] = useState(false);

  // Refs for anti-cheating debounce, mobile hardware combo detection & latest run access
  const lastViolationTsRef = useRef<number>(0);
  const lastVolumeKeyTsRef = useRef<number>(0);
  const activeRunRef = useRef<ActiveExamRunState | null>(null);
  activeRunRef.current = activeRun;

  // Keep locked state synchronized if Teacher or Super Admin clicks "Unlock & Resume"
  useEffect(() => {
    if (!activeRun || !activeRun.isLocked) return;
    const latestLog = activityLogs.find((l) => l.id === activeRun.logId);
    if (latestLog && !latestLog.isLocked && latestLog.status === 'in_progress') {
      setScreenshotShieldActive(false);
      setActiveRun((prev) =>
        prev
          ? {
              ...prev,
              isLocked: false,
              lockEvents: latestLog.lockEvents,
            }
          : null
      );
    }
  }, [activityLogs, activeRun]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const cleanedLrn = lrnInput.replace(/\D/g, '');
    const match = students.find((s) => s.lrn === cleanedLrn);
    if (!match) {
      setLoginError(
        'Invalid LRN or Password. Please check your 12-digit Learner Reference Number and password from your Class Adviser.'
      );
      return;
    }

    setLoginSubmitting(true);
    try {
      const isHashed = isHashedPassword(match.password);
      const data = await verifyPortalPassword({
        password: passwordInput.trim(),
        passwordHash: isHashed ? match.password : undefined,
        fallbackPlain: isHashed ? undefined : match.password,
      });
      if (!data.valid) {
        setLoginError(
          data.error ||
            'Invalid LRN or Password. Please check your 12-digit Learner Reference Number and password from your Class Adviser.'
        );
        return;
      }
      setLoggedInStudent(match);
      setLoginTimestamp(new Date().toISOString());
      setFeedback(null);
      setActiveRun(null);
    } catch {
      setLoginError('Unable to verify student credentials right now.');
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handleLogout = () => {
    if (onLogout) {
      onLogout();
      return;
    }
    setLoggedInStudent(null);
    setActiveRun(null);
    setFeedback(null);
    setLrnInput('');
    setPasswordInput('');
  };

  // Active schedules assigned to this student
  const studentSchedules = useMemo(() => {
    if (!loggedInStudent) return [];
    return schedules.filter((sch) => {
      if (!sch.isActive) return false;
      const inAssignedList = sch.assignedStudentLrns.includes(loggedInStudent.lrn);
      const matchesSection =
        sch.section.toUpperCase() === loggedInStudent.section.toUpperCase() &&
        sch.gradeLevel === loggedInStudent.gradeLevel;
      return inAssignedList || matchesSection;
    });
  }, [schedules, loggedInStudent]);

  const getExamQuestionsForSchedule = (schedule: ExamScheduleConfig): ExamQuestion[] => {
    const pkg =
      examPackages.find(
        (p) => p.subjectHeader === schedule.subjectHeader && p.term === schedule.term
      ) || examPackages.find((p) => p.subjectHeader === schedule.subjectHeader);
    return pkg?.questions ?? [];
  };

  const getLatestLogForSchedule = (
    schedule: ExamScheduleConfig
  ): ExamActivityLog | undefined => {
    if (!loggedInStudent) return undefined;
    const matches = activityLogs.filter(
      (l) =>
        l.studentLrn === loggedInStudent.lrn &&
        l.sectionAssessmentId === schedule.sectionAssessmentId
    );
    if (matches.length === 0) return undefined;
    return matches.sort(
      (a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime()
    )[0];
  };

  const getLatestRetakeForSchedule = (
    schedule: ExamScheduleConfig
  ): RetakeRequest | undefined => {
    if (!loggedInStudent) return undefined;
    const matches = retakeRequests.filter(
      (r) =>
        r.studentLrn === loggedInStudent.lrn &&
        r.sectionAssessmentId === schedule.sectionAssessmentId
    );
    if (matches.length === 0) return undefined;
    return matches.sort(
      (a, b) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime()
    )[0];
  };

  const persistRunToActivityLog = (
    run: ActiveExamRunState,
    student: StudentRecord,
    overrides?: Partial<ExamActivityLog>
  ): ExamActivityLog => {
    const log: ExamActivityLog = {
      id: run.logId,
      studentLrn: student.lrn,
      studentName: student.fullName,
      studentSex: student.sex,
      section: student.section,
      subjectHeader: run.schedule.subjectHeader,
      subject: run.schedule.subject,
      term: run.schedule.term,
      sectionAssessmentId: run.schedule.sectionAssessmentId,
      loginTime: run.loginTime,
      startTime: run.startTime,
      durationSeconds: run.elapsedSeconds,
      tabSwitchCount: run.tabSwitchCount,
      warningIssuedAt: run.warningIssuedAt,
      lockEvents: run.lockEvents,
      isLocked: run.isLocked,
      timePerQuestionSec: { ...run.timePerQuestionSec },
      savedAnswers: { ...run.answers },
      savedDisplayOrder: [...run.displayOrder],
      retakeAttemptNumber: run.attemptNumber,
      ipAddress: run.ipAddress,
      deviceInfo: run.deviceInfo,
      status: run.isLocked ? 'locked' : 'in_progress',
      ...overrides,
    };
    onUpsertActivityLog(log);
    return log;
  };

  const startOrResumeExam = async (
    schedule: ExamScheduleConfig,
    existingLog?: ExamActivityLog,
    isRetake = false
  ) => {
    if (!loggedInStudent) return;
    const questions = getExamQuestionsForSchedule(schedule);
    if (questions.length === 0) return;

    // Fetch real client IP & device string from Express backend
    let ipAddress = '127.0.0.1';
    let deviceInfo = navigator.userAgent.slice(0, 90);
    try {
      const res = await fetch('/api/client-info');
      if (res.ok) {
        const data = await res.json();
        if (data.ip) ipAddress = String(data.ip);
        if (data.userAgent) deviceInfo = String(data.userAgent).slice(0, 90);
      }
    } catch {
      // Fallback to browser UA
    }

    const questionsByOriginalItem: Record<number, ExamQuestion> = {};
    const sortedOriginalItems = [...questions]
      .sort((a, b) => a.itemNumber - b.itemNumber)
      .map((q) => {
        questionsByOriginalItem[q.itemNumber] = q;
        return q.itemNumber;
      });

    const isResuming =
      !isRetake && existingLog && existingLog.status !== 'submitted';

    const displayOrder =
      isResuming && existingLog.savedDisplayOrder?.length === sortedOriginalItems.length
        ? existingLog.savedDisplayOrder
        : schedule.randomizeQuestions
        ? shuffleNumbers(sortedOriginalItems)
        : sortedOriginalItems;

    const totalSecLimit = Math.max(60, schedule.totalTimeLimitMinutes * 60);
    const elapsedSeconds = isResuming ? existingLog.durationSeconds : 0;
    const totalRemainingSec = Math.max(30, totalSecLimit - elapsedSeconds);
    const perQuestionRemainingSec =
      schedule.perQuestionTimeLimitMinutes > 0
        ? schedule.perQuestionTimeLimitMinutes * 60
        : null;

    const attemptNumber = isRetake
      ? (existingLog?.retakeAttemptNumber || 1) + 1
      : existingLog?.retakeAttemptNumber || 1;

    const runState: ActiveExamRunState = {
      schedule,
      questionsByOriginalItem,
      displayOrder,
      currentIndex: 0,
      answers: isResuming && existingLog.savedAnswers ? { ...existingLog.savedAnswers } : {},
      timePerQuestionSec:
        isResuming && existingLog.timePerQuestionSec
          ? { ...existingLog.timePerQuestionSec }
          : {},
      elapsedSeconds,
      totalRemainingSec,
      perQuestionRemainingSec,
      logId: isResuming
        ? existingLog.id
        : `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      loginTime: isResuming ? existingLog.loginTime : loginTimestamp || new Date().toISOString(),
      startTime: isResuming ? existingLog.startTime : new Date().toISOString(),
      tabSwitchCount: isResuming ? existingLog.tabSwitchCount : 0,
      warningIssuedAt: isResuming ? existingLog.warningIssuedAt : undefined,
      warningModalOpen: false,
      lastViolationReason: '',
      lockEvents: isResuming ? existingLog.lockEvents : [],
      isLocked: isResuming ? existingLog.isLocked : false,
      ipAddress,
      deviceInfo,
      attemptNumber,
    };

    lastViolationTsRef.current = Date.now();
    lastVolumeKeyTsRef.current = 0;
    setScreenshotShieldActive(false);
    setFeedback(null);
    setActiveRun(runState);
    persistRunToActivityLog(runState, loggedInStudent);
  };

  const submitCurrentExam = (runSnapshot?: ActiveExamRunState) => {
    const run = runSnapshot ?? activeRunRef.current;
    if (!run || !loggedInStudent) return;

    const originalItemNums = Object.keys(run.questionsByOriginalItem)
      .map(Number)
      .sort((a, b) => a - b);

    const totalItems = originalItemNums.length;
    let score = 0;
    const itemCorrect: Record<number, boolean> = {};

    // Grade strictly against original itemNumber so Item Analysis stays 100% accurate
    for (const itemNum of originalItemNums) {
      const q = run.questionsByOriginalItem[itemNum];
      const chosen = run.answers[itemNum];
      const isRight = Boolean(chosen && chosen === q.correctAnswer);
      itemCorrect[itemNum] = isRight;
      if (isRight) score += 1;
    }

    const percentage =
      totalItems > 0 ? Math.round(((score / totalItems) * 100 + Number.EPSILON) * 100) / 100 : 0;
    const passed = percentage >= run.schedule.passingScorePct;

    const finalLog: ExamActivityLog = {
      id: run.logId,
      studentLrn: loggedInStudent.lrn,
      studentName: loggedInStudent.fullName,
      studentSex: loggedInStudent.sex,
      section: loggedInStudent.section,
      subjectHeader: run.schedule.subjectHeader,
      subject: run.schedule.subject,
      term: run.schedule.term,
      sectionAssessmentId: run.schedule.sectionAssessmentId,
      loginTime: run.loginTime,
      startTime: run.startTime,
      submitTime: new Date().toISOString(),
      durationSeconds: run.elapsedSeconds,
      tabSwitchCount: run.tabSwitchCount,
      warningIssuedAt: run.warningIssuedAt,
      lockEvents: run.lockEvents,
      isLocked: false,
      timePerQuestionSec: { ...run.timePerQuestionSec },
      savedAnswers: { ...run.answers },
      savedDisplayOrder: [...run.displayOrder],
      retakeAttemptNumber: run.attemptNumber,
      score,
      totalItems,
      percentage,
      passed,
      ipAddress: run.ipAddress,
      deviceInfo: run.deviceInfo,
      status: 'submitted',
    };

    onSubmitStudentExam({
      sectionAssessmentId: run.schedule.sectionAssessmentId,
      student: loggedInStudent,
      score,
      totalItems,
      percentage,
      passed,
      answers: { ...run.answers },
      itemCorrect,
      finalLog,
    });

    setActiveRun(null);
    setFeedback({
      schedule: run.schedule,
      score,
      totalItems,
      percentage,
      passed,
      retakeRequested: false,
    });
  };

  // ==================== ANTI-CHEATING VIOLATION HANDLER ====================
  const recordAntiCheatViolation = (
    reason: string,
    forceImmediateLock = false
  ) => {
    const run = activeRunRef.current;
    if (!run || !loggedInStudent || run.isLocked) return;

    const now = Date.now();
    // Screenshot / screen-capture attempts bypass debounce & warning and immediately auto-lock
    if (!forceImmediateLock && now - lastViolationTsRef.current < 1000) return;
    lastViolationTsRef.current = now;

    const isoNow = new Date().toISOString();
    const nextCount = run.tabSwitchCount + 1;

    if (forceImmediateLock) {
      setScreenshotShieldActive(true);
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText('').catch(() => {});
        }
      } catch {
        // Ignore clipboard permission errors
      }
      const updated: ActiveExamRunState = {
        ...run,
        tabSwitchCount: nextCount,
        warningModalOpen: false,
        lastViolationReason: reason,
        isLocked: true,
        lockEvents: [
          ...run.lockEvents,
          {
            timestamp: isoNow,
            reason: `Screenshot / Screen Capture Detected: ${reason} (Auto-Locked)`,
          },
        ],
      };
      setActiveRun(updated);
      persistRunToActivityLog(updated, loggedInStudent, {
        isLocked: true,
        status: 'locked',
      });
      return;
    }

    if (nextCount === 1) {
      // 1st tab-switch violation: Warning message
      const updated: ActiveExamRunState = {
        ...run,
        tabSwitchCount: nextCount,
        warningIssuedAt: isoNow,
        warningModalOpen: true,
        lastViolationReason: reason,
      };
      setActiveRun(updated);
      persistRunToActivityLog(updated, loggedInStudent);
    } else {
      // 2nd violation (or subsequent after unlock): Immediately freeze & lock exam
      const updated: ActiveExamRunState = {
        ...run,
        tabSwitchCount: nextCount,
        warningModalOpen: false,
        lastViolationReason: reason,
        isLocked: true,
        lockEvents: [
          ...run.lockEvents,
          {
            timestamp: isoNow,
            reason: `Violation #${nextCount}: ${reason} (Auto-Locked)`,
          },
        ],
      };
      setActiveRun(updated);
      persistRunToActivityLog(updated, loggedInStudent, {
        isLocked: true,
        status: 'locked',
      });
    }
  };

  // Attach anti-cheating listeners (tab switch, focus loss, and cross-device screenshot/screen-capture auto-lock)
  useEffect(() => {
    if (!activeRun || activeRun.isLocked) return;

    const triggerScreenshotLock = (reason: string) => {
      setScreenshotShieldActive(true);
      recordAntiCheatViolation(reason, true);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (Date.now() - lastVolumeKeyTsRef.current <= 1500) {
          triggerScreenshotLock('Mobile hardware screenshot chord detected');
        } else {
          recordAntiCheatViolation('Tab switched or browser minimized');
        }
      }
    };

    const handleWindowBlur = () => {
      if (Date.now() - lastVolumeKeyTsRef.current <= 1500) {
        triggerScreenshotLock('Mobile hardware screenshot chord detected');
      } else {
        recordAntiCheatViolation('Exam window lost focus / switched window');
      }
    };

    const inspectKeyForScreenshot = (e: KeyboardEvent) => {
      const key = e.key || '';
      const lowerKey = key.toLowerCase();
      const code = e.code || '';
      const metaActive = Boolean(
        e.metaKey || (typeof e.getModifierState === 'function' && e.getModifierState('Meta'))
      );

      // Track mobile hardware volume keys (Volume Down + Power screenshot combo)
      if (
        key === 'AudioVolumeDown' ||
        key === 'VolumeDown' ||
        key === 'AudioVolumeUp' ||
        key === 'VolumeUp'
      ) {
        lastVolumeKeyTsRef.current = Date.now();
        return;
      }

      // Dedicated PrintScreen / Snapshot / ScreenCapture keys (Windows / Linux / Android external keyboards)
      if (
        key === 'PrintScreen' ||
        code === 'PrintScreen' ||
        e.keyCode === 44 ||
        key === 'ScreenCapture' ||
        key === 'Snapshot' ||
        key === 'Camera'
      ) {
        e.preventDefault();
        e.stopPropagation();
        triggerScreenshotLock('PrintScreen / Screen Capture key pressed');
        return;
      }

      // Windows Snipping Tool: Win + Shift + S (or Win + Alt + R screen record)
      if (metaActive && e.shiftKey && lowerKey === 's') {
        e.preventDefault();
        e.stopPropagation();
        triggerScreenshotLock('Windows Snipping Tool shortcut (Win+Shift+S)');
        return;
      }
      if (metaActive && e.altKey && lowerKey === 'r') {
        e.preventDefault();
        e.stopPropagation();
        triggerScreenshotLock('Windows Screen Recording shortcut (Win+Alt+R)');
        return;
      }

      // macOS Screenshot & Screen Recording: Cmd + Shift + 3 / 4 / 5 / 6
      if (
        metaActive &&
        e.shiftKey &&
        (['3', '4', '5', '6', '#', '$', '%', '^'].includes(key) ||
          ['Digit3', 'Digit4', 'Digit5', 'Digit6'].includes(code))
      ) {
        e.preventDefault();
        e.stopPropagation();
        triggerScreenshotLock('macOS Screenshot shortcut (Cmd+Shift+3/4/5)');
        return;
      }

      // Chromebook Screenshot: Ctrl + F5 / ShowAllWindows / Overview
      if (
        e.ctrlKey &&
        (key === 'F5' ||
          code === 'F5' ||
          key === 'Overview' ||
          code === 'ShowAllWindows')
      ) {
        e.preventDefault();
        e.stopPropagation();
        triggerScreenshotLock('Chromebook Screenshot shortcut (Ctrl+Show Windows)');
        return;
      }

      // Print / Save-to-PDF capture: Ctrl+P / Cmd+P
      if ((e.ctrlKey || metaActive) && lowerKey === 'p') {
        e.preventDefault();
        e.stopPropagation();
        triggerScreenshotLock('Print / Save Screen attempt (Ctrl/Cmd+P)');
        return;
      }
    };

    const handleBeforePrint = () => {
      triggerScreenshotLock('Browser Print / Save-as-PDF capture attempted');
    };

    // Mobile 3-finger screenshot gesture (Android / Xiaomi / Oppo / Vivo / OnePlus / Realme)
    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches && e.touches.length >= 3) {
        e.preventDefault();
        triggerScreenshotLock('Mobile 3-finger screenshot gesture detected');
      }
    };

    // Intercept browser Screen Capture / Screen Recording API (getDisplayMedia)
    let originalGetDisplayMedia:
      | ((constraints?: DisplayMediaStreamOptions) => Promise<MediaStream>)
      | null = null;
    try {
      if (
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getDisplayMedia === 'function'
      ) {
        originalGetDisplayMedia = navigator.mediaDevices.getDisplayMedia.bind(
          navigator.mediaDevices
        );
        navigator.mediaDevices.getDisplayMedia = async () => {
          triggerScreenshotLock('Browser screen recording / capture attempted');
          throw new DOMException(
            'Screen capture is blocked during an active SUKOD examination.',
            'NotAllowedError'
          );
        };
      }
    } catch {
      // Ignore if mediaDevices is read-only
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('keydown', inspectKeyForScreenshot, true);
    window.addEventListener('keyup', inspectKeyForScreenshot, true);
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('touchstart', handleTouchStart, {
      passive: false,
      capture: true,
    });

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('keydown', inspectKeyForScreenshot, true);
      window.removeEventListener('keyup', inspectKeyForScreenshot, true);
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('touchstart', handleTouchStart, true);
      if (originalGetDisplayMedia && navigator.mediaDevices) {
        try {
          navigator.mediaDevices.getDisplayMedia = originalGetDisplayMedia;
        } catch {
          // Ignore restore errors
        }
      }
    };
  }, [activeRun?.logId, activeRun?.isLocked, loggedInStudent]);

  // Countdown timer & per-question time tracking (1-second interval)
  useEffect(() => {
    if (!activeRun || activeRun.isLocked) return;

    const timer = setInterval(() => {
      setActiveRun((prev) => {
        if (!prev || prev.isLocked) return prev;
        const currentOriginalItem = prev.displayOrder[prev.currentIndex];
        const nextTimePerQ = {
          ...prev.timePerQuestionSec,
          [currentOriginalItem]: (prev.timePerQuestionSec[currentOriginalItem] || 0) + 1,
        };
        const nextTotalRemaining = prev.totalRemainingSec - 1;
        const nextElapsed = prev.elapsedSeconds + 1;

        if (nextTotalRemaining <= 0) {
          const finalSnap: ActiveExamRunState = {
            ...prev,
            elapsedSeconds: nextElapsed,
            totalRemainingSec: 0,
            timePerQuestionSec: nextTimePerQ,
          };
          setTimeout(() => submitCurrentExam(finalSnap), 0);
          return finalSnap;
        }

        let nextIndex = prev.currentIndex;
        let nextPerQRemaining = prev.perQuestionRemainingSec;

        if (nextPerQRemaining !== null) {
          nextPerQRemaining -= 1;
          if (nextPerQRemaining <= 0) {
            if (prev.currentIndex < prev.displayOrder.length - 1) {
              nextIndex = prev.currentIndex + 1;
              nextPerQRemaining = prev.schedule.perQuestionTimeLimitMinutes * 60;
            } else {
              const finalSnap: ActiveExamRunState = {
                ...prev,
                elapsedSeconds: nextElapsed,
                totalRemainingSec: nextTotalRemaining,
                timePerQuestionSec: nextTimePerQ,
              };
              setTimeout(() => submitCurrentExam(finalSnap), 0);
              return finalSnap;
            }
          }
        }

        return {
          ...prev,
          elapsedSeconds: nextElapsed,
          totalRemainingSec: nextTotalRemaining,
          timePerQuestionSec: nextTimePerQ,
          currentIndex: nextIndex,
          perQuestionRemainingSec: nextPerQRemaining,
        };
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [activeRun?.logId, activeRun?.isLocked]);

  const handleSendRetakeRequest = (
    schedule: ExamScheduleConfig,
    score: number,
    totalItems: number,
    percentage: number
  ) => {
    if (!loggedInStudent) return;
    const req: RetakeRequest = {
      id: `retake-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      studentLrn: loggedInStudent.lrn,
      studentName: loggedInStudent.fullName,
      section: loggedInStudent.section,
      subjectHeader: schedule.subjectHeader,
      subject: schedule.subject,
      term: schedule.term,
      sectionAssessmentId: schedule.sectionAssessmentId,
      previousScore: score,
      previousTotal: totalItems,
      previousPct: percentage,
      requestedAt: new Date().toISOString(),
      status: 'pending',
    };
    onRequestRetake(req);
    if (feedback && feedback.schedule.id === schedule.id) {
      setFeedback({ ...feedback, retakeRequested: true });
    }
  };

  // ==================== VIEW 1: STUDENT LRN LOGIN ====================
  if (!loggedInStudent) {
    return (
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
          <div className="px-4 sm:px-6 py-4 sm:py-5 bg-[#661224] text-white flex items-center gap-3 sm:gap-4">
            <img
              src="/assets/aistudio/BNHS_LOGO_29bb7e4c.jpg"
              alt={`${schoolName} Seal`}
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-full object-cover border-2 border-[#FEFAEE]/40 bg-white shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight">
                SUKOD Student Examination Portal
              </h1>
              <p className="text-[11px] sm:text-xs text-[#FBF1D6]">
                {schoolName} · {schoolYear} · Sign in with your 12-digit LRN &amp; Password
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="p-4 sm:p-6 space-y-4">
            {loginError && (
              <div className="flex items-start gap-2 px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{loginError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Learner Reference Number (LRN)
                </label>
                <input
                  type="text"
                  required
                  value={lrnInput}
                  onChange={(e) => setLrnInput(e.target.value)}
                  placeholder="12-digit LRN (e.g. 132456090001)"
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Student Password
                </label>
                <input
                  type="password"
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Enter password provided by adviser"
                  className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
              <span className="text-[11px] text-stone-500">
                Anti-cheating monitoring and exam activity logging begin automatically upon starting an exam.
              </span>
              <button
                type="submit"
                disabled={loginSubmitting}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                {loginSubmitting ? 'Signing In...' : 'Sign In with LRN'}
              </button>
            </div>
          </form>
        </div>

        {/* Registered Student LRN Quick-Fill Directory for Testing */}
        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
          <div className="px-4 sm:px-5 py-3 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-stone-800">
              Registered Learners Directory (Tap any learner to auto-fill LRN login)
            </h2>
            <span className="text-[11px] text-stone-500 font-mono">
              {students.length} registered
            </span>
          </div>

          {/* Mobile Stacked Cards */}
          <div className="md:hidden divide-y divide-stone-200">
            {students.map((st) => (
              <div key={st.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-[#FDFBFA]">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-semibold text-stone-900 truncate">
                    {st.fullName}
                  </div>
                  <div className="text-[11px] font-mono font-semibold text-[#661224]">
                    LRN: {st.lrn}
                  </div>
                  <div className="text-[11px] text-stone-500 flex flex-wrap items-center gap-x-1.5">
                    <span>{st.gradeLevel}{st.strand ? ` · ${st.strand}` : ''}</span>
                    <span>·</span>
                    <span className="font-medium text-stone-700">{st.section}</span>
                    <span>·</span>
                    <span className="font-mono">
                      PW: {isHashedPassword(st.password) ? '•••••• (Updated)' : st.password}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLrnInput(st.lrn);
                    setPasswordInput(isHashedPassword(st.password) ? '' : st.password);
                    setLoginError(null);
                  }}
                  className="px-3 py-2 text-xs font-semibold text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded-md hover:bg-[#F8E8EC] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Use LRN
                </button>
              </div>
            ))}
          </div>

          {/* Desktop & Tablet Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAF6F7] border-b border-stone-200 text-left text-[11px] font-semibold text-[#661224]">
                  <th className="px-4 py-2">LRN</th>
                  <th className="px-3 py-2">Learner Name</th>
                  <th className="px-3 py-2">Level / Strand</th>
                  <th className="px-3 py-2">Section</th>
                  <th className="px-3 py-2">Password</th>
                  <th className="px-3 py-2 text-right">Quick Fill</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {students.map((st) => (
                  <tr key={st.id} className="hover:bg-[#FDFBFA]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#661224]">
                      {st.lrn}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-stone-900">
                      {st.fullName}
                    </td>
                    <td className="px-3 py-2.5 text-stone-600">
                      {st.gradeLevel}
                      {st.strand ? ` · ${st.strand}` : ''}
                    </td>
                    <td className="px-3 py-2.5 font-medium text-stone-800">
                      {st.section}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-stone-500">
                      {isHashedPassword(st.password) ? '•••••• (Updated)' : st.password}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setLrnInput(st.lrn);
                          setPasswordInput(
                            isHashedPassword(st.password) ? '' : st.password
                          );
                          setLoginError(null);
                        }}
                        className="px-2.5 py-1 text-[11px] font-semibold text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded hover:bg-[#F8E8EC] cursor-pointer"
                      >
                        Use LRN
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // ==================== VIEW 2: ACTIVE ANTI-CHEATING EXAM RUNNER ====================
  if (activeRun) {
    const currentOriginalItemNum = activeRun.displayOrder[activeRun.currentIndex];
    const currentQuestion = activeRun.questionsByOriginalItem[currentOriginalItemNum];
    const answeredCount = Object.keys(activeRun.answers).length;
    const totalCount = activeRun.displayOrder.length;

    return (
      <div
        className="exam-anti-screenshot-shield select-none max-w-4xl mx-auto space-y-4 sm:space-y-5 relative"
        onContextMenu={(e) => e.preventDefault()}
        onCopy={(e) => e.preventDefault()}
        onCut={(e) => e.preventDefault()}
      >
        {/* Instant Privacy Blackout Shield during Screenshot Attempt */}
        {screenshotShieldActive && !activeRun.isLocked && (
          <div className="fixed inset-0 z-[70] bg-stone-950 text-white flex flex-col items-center justify-center p-6 text-center">
            <Lock className="w-10 h-10 text-red-400 mb-3" />
            <div className="text-base font-bold">Screenshot Protection Triggered</div>
            <p className="text-xs text-stone-300 mt-1 max-w-sm">
              Screen capture is prohibited. Locking examination now...
            </p>
          </div>
        )}

        {/* Top Proctor & Timer Bar */}
        <div className="sticky top-14 lg:top-2 z-20 bg-[#661224] text-white rounded-lg px-4 sm:px-5 py-3 sm:py-3.5 flex flex-wrap items-center justify-between gap-3 sm:gap-4 shadow-sm">
          <div className="min-w-0">
            <div className="text-sm font-bold tracking-tight truncate">
              {activeRun.schedule.subjectHeader} · {activeRun.schedule.term} Examination
            </div>
            <div className="text-[11px] text-[#FBF1D6] flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
              <span>{loggedInStudent.fullName}</span>
              <span>·</span>
              <span className="font-mono">LRN {loggedInStudent.lrn}</span>
              <span>·</span>
              <span>Section {loggedInStudent.section}</span>
              {activeRun.schedule.randomizeQuestions && (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Shuffle className="w-3 h-3" /> Randomized
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 w-full sm:w-auto justify-end">
            {activeRun.perQuestionRemainingSec !== null && (
              <div className="flex-1 sm:flex-initial px-3 py-1.5 bg-white/10 rounded-md text-center sm:text-right">
                <div className="text-[10px] text-[#FBF1D6]">Item Timer</div>
                <div className="text-sm font-bold font-mono tabular-nums">
                  {formatClock(activeRun.perQuestionRemainingSec)}
                </div>
              </div>
            )}
            <div className="flex-1 sm:flex-initial px-3 py-1.5 bg-white/15 rounded-md text-center sm:text-right">
              <div className="text-[10px] text-[#FBF1D6]">Total Remaining</div>
              <div className="text-sm font-bold font-mono tabular-nums">
                {formatClock(activeRun.totalRemainingSec)}
              </div>
            </div>
          </div>
        </div>

        {/* Anti-Cheating Monitor Bar */}
        <div className="bg-[#FEFAEE] border border-[#DFC47F] rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-[#6B4605]">
            <ShieldAlert className="w-4 h-4 text-[#93640C] shrink-0" />
            <span>
              <strong>Anti-Cheating Active:</strong> Tab switch warnings:{' '}
              <span className="font-mono font-bold">{activeRun.tabSwitchCount} / 2</span>{' '}
              (1st = Warning, 2nd = Lock) ·{' '}
              <strong className="text-red-700">
                Screenshot / Screen Capture (Phone, Laptop, Any Device) = Instant Auto-Lock.
              </strong>
            </span>
          </div>
          {!activeRun.isLocked && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  recordAntiCheatViolation('Simulated tab switch / window focus loss')
                }
                className="px-2.5 py-1 text-[11px] font-semibold text-[#7A5107] bg-white border border-[#DFC47F] rounded hover:bg-[#FBF1D6] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Test Tab-Switch Lock
              </button>
              <button
                type="button"
                onClick={() =>
                  recordAntiCheatViolation(
                    'Simulated screenshot / screen capture attempt',
                    true
                  )
                }
                className="px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Test Screenshot Lock
              </button>
            </div>
          )}
        </div>

        {/* LOCKED / FROZEN EXAM OVERLAY */}
        {activeRun.isLocked ? (
          <div className="bg-white border-2 border-red-600 rounded-lg p-5 sm:p-8 text-center space-y-4">
            <div className="w-14 h-14 rounded-full bg-red-50 border border-red-200 flex items-center justify-center mx-auto">
              <Lock className="w-7 h-7 text-red-700" />
            </div>
            <h2 className="text-base sm:text-lg font-bold text-red-800">
              Examination Frozen &amp; Locked
            </h2>
            <p className="text-xs text-stone-700 max-w-lg mx-auto leading-relaxed">
              Your examination was automatically locked after an anti-cheating violation was detected — including a screenshot / screen-capture attempt, print attempt, or leaving the exam window (<strong>{activeRun.lastViolationReason}</strong>). All your answers ({answeredCount}/{totalCount}) and activity logs have been saved securely.
            </p>
            <div className="inline-block px-4 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs font-semibold text-red-800">
              Only your assigned Subject Teacher or the Super Admin can unlock and resume this examination.
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  setScreenshotShieldActive(false);
                  setActiveRun(null);
                }}
                className="w-full sm:w-auto px-4 py-2.5 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
              >
                Return to Student Dashboard
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* 1st Violation Warning Modal */}
            {activeRun.warningModalOpen && (
              <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
                <div className="bg-white border-2 border-amber-500 rounded-lg max-w-md w-full p-6 space-y-4">
                  <div className="flex items-center gap-3 text-amber-800">
                    <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" />
                    <h3 className="text-base font-bold">
                      Anti-Cheating Warning (1 of 2)
                    </h3>
                  </div>
                  <p className="text-xs text-stone-700 leading-relaxed">
                    A window focus change or tab switch was detected (
                    <strong>{activeRun.lastViolationReason}</strong>). This event has been recorded in your exam activity log.
                  </p>
                  <p className="text-xs font-semibold text-red-700">
                    A second violation will immediately freeze and lock your examination until your Subject Teacher or Super Admin unlocks it.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setActiveRun((prev) =>
                        prev ? { ...prev, warningModalOpen: false } : null
                      )
                    }
                    className="w-full py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] cursor-pointer"
                  >
                    I Understand — Return to Examination
                  </button>
                </div>
              </div>
            )}

            {/* Question Card */}
            {currentQuestion && (
              <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                <div className="px-4 sm:px-5 py-3 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-1.5 text-xs">
                  <span className="font-bold text-[#661224]">
                    Question {activeRun.currentIndex + 1} of {totalCount}
                  </span>
                  <span className="text-stone-500 font-mono tabular-nums text-[11px] sm:text-xs">
                    Answered: {answeredCount}/{totalCount} · Time:{' '}
                    {activeRun.timePerQuestionSec[currentOriginalItemNum] || 0}s
                  </span>
                </div>

                <div className="p-4 sm:p-6 space-y-5">
                  <p className="text-sm sm:text-base font-medium text-stone-900 leading-relaxed whitespace-pre-line">
                    {currentQuestion.questionText}
                  </p>

                  <div className="space-y-2.5">
                    {(['A', 'B', 'C', 'D'] as const).map((letter) => {
                      const isSelected =
                        activeRun.answers[currentOriginalItemNum] === letter;
                      return (
                        <button
                          key={letter}
                          type="button"
                          onClick={() => {
                            const updated: ActiveExamRunState = {
                              ...activeRun,
                              answers: {
                                ...activeRun.answers,
                                [currentOriginalItemNum]: letter,
                              },
                            };
                            setActiveRun(updated);
                            persistRunToActivityLog(updated, loggedInStudent);
                          }}
                          className={`w-full text-left px-3.5 sm:px-4 py-3.5 rounded-md border text-sm sm:text-xs transition-colors flex items-start gap-3 cursor-pointer ${
                            isSelected
                              ? 'bg-[#FDF5F7] border-[#661224] text-[#661224] font-semibold'
                              : 'bg-white border-stone-200 text-stone-800 hover:bg-stone-50'
                          }`}
                        >
                          <span
                            className={`w-6 h-6 sm:w-5 sm:h-5 rounded-full border flex items-center justify-center text-xs sm:text-[11px] font-bold shrink-0 ${
                              isSelected
                                ? 'bg-[#661224] border-[#661224] text-white'
                                : 'border-stone-300 text-stone-600'
                            }`}
                          >
                            {letter}
                          </span>
                          <span className="pt-0.5 leading-snug">{currentQuestion.choices[letter]}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Question Navigation Footer */}
                <div className="px-4 sm:px-5 py-3.5 bg-[#FAF8F8] border-t border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
                    {activeRun.displayOrder.map((origItem, idx) => {
                      const isCurrent = idx === activeRun.currentIndex;
                      const isAnswered = Boolean(activeRun.answers[origItem]);
                      return (
                        <button
                          key={origItem}
                          type="button"
                          onClick={() =>
                            setActiveRun((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    currentIndex: idx,
                                    perQuestionRemainingSec:
                                      prev.schedule.perQuestionTimeLimitMinutes > 0
                                        ? prev.schedule.perQuestionTimeLimitMinutes * 60
                                        : null,
                                  }
                                : null
                            )
                          }
                          className={`w-8 h-8 sm:w-7 sm:h-7 text-[11px] font-mono rounded border shrink-0 cursor-pointer ${
                            isCurrent
                              ? 'bg-[#661224] text-white border-[#661224] font-bold'
                              : isAnswered
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-semibold'
                              : 'bg-white text-stone-600 border-stone-300 hover:bg-stone-100'
                          }`}
                        >
                          {idx + 1}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                    <button
                      type="button"
                      disabled={activeRun.currentIndex === 0}
                      onClick={() =>
                        setActiveRun((prev) =>
                          prev
                            ? {
                                ...prev,
                                currentIndex: Math.max(0, prev.currentIndex - 1),
                                perQuestionRemainingSec:
                                  prev.schedule.perQuestionTimeLimitMinutes > 0
                                    ? prev.schedule.perQuestionTimeLimitMinutes * 60
                                    : null,
                              }
                            : null
                        )
                      }
                      className="flex-1 sm:flex-initial px-3 py-2 sm:py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 disabled:opacity-40 cursor-pointer"
                    >
                      Previous
                    </button>

                    {activeRun.currentIndex < totalCount - 1 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setActiveRun((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  currentIndex: Math.min(
                                    totalCount - 1,
                                    prev.currentIndex + 1
                                  ),
                                  perQuestionRemainingSec:
                                    prev.schedule.perQuestionTimeLimitMinutes > 0
                                      ? prev.schedule.perQuestionTimeLimitMinutes * 60
                                      : null,
                                }
                              : null
                          )
                        }
                        className="flex-1 sm:flex-initial px-4 py-2 sm:py-1.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] cursor-pointer"
                      >
                        Next Question
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => submitCurrentExam()}
                        className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 sm:py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Submit Exam
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  // ==================== VIEW 3: IMMEDIATE POST-EXAM RESULT & FEEDBACK ====================
  if (feedback) {
    const roundedPct = Math.round(feedback.percentage);
    return (
      <div className="max-w-2xl mx-auto bg-white border border-stone-200 rounded-lg overflow-hidden">
        <div
          className={`px-4 sm:px-6 py-4 sm:py-5 text-white ${
            feedback.passed ? 'bg-emerald-700' : 'bg-[#661224]'
          }`}
        >
          <div className="flex items-center gap-3">
            {feedback.passed ? (
              <CheckCircle2 className="w-7 h-7 shrink-0" />
            ) : (
              <XCircle className="w-7 h-7 shrink-0" />
            )}
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold tracking-tight">
                Examination Submitted — Immediate Result
              </h2>
              <p className="text-xs opacity-90">
                {feedback.schedule.subjectHeader} · {feedback.schedule.term} ·{' '}
                {loggedInStudent.fullName} (LRN {loggedInStudent.lrn})
              </p>
            </div>
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-5">
          {/* Exact Score Display */}
          <div className="p-4 sm:p-5 bg-[#FAF8F8] border border-stone-200 rounded-lg text-center">
            <p className="text-xs font-semibold text-stone-500 uppercase tracking-wider">
              Score
            </p>
            <p className="mt-1 text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#661224]">
              {feedback.score} / {feedback.totalItems} → {roundedPct}%
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              Passing Requirement: {feedback.schedule.passingScorePct}% · Automatically revealed in Teacher Results &amp; Item Analysis
            </p>
          </div>

          {/* Exact Passing or Failing Feedback Message */}
          <div
            className={`p-4 rounded-md border text-sm font-medium ${
              feedback.passed
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            {feedback.passed
              ? `Congratulations! You passed the ${feedback.schedule.term} Examination in ${feedback.schedule.subject}. Keep up the great work!`
              : 'Thank you for taking the exam. Your score did not meet the passing criteria. Better luck next time!'}
          </div>

          {/* Retake Option */}
          {(!feedback.passed || feedback.schedule.allowRetake) && (
            <div className="p-4 bg-[#FEFAEE] border border-[#DFC47F] rounded-md space-y-3">
              <p className="text-xs text-[#6B4605] font-medium">
                Would you like to request a retake? Please coordinate with your subject teacher for the retake schedule.
              </p>
              {feedback.retakeRequested ? (
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Retake request sent to your Subject Teacher. You will see the scheduled retake in your dashboard once approved.
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    handleSendRetakeRequest(
                      feedback.schedule,
                      feedback.score,
                      feedback.totalItems,
                      feedback.percentage
                    )
                  }
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#93640C] rounded-md hover:bg-[#7A5107] transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Request Retake
                </button>
              )}
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-stone-200">
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="w-full sm:w-auto px-5 py-2.5 sm:py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] cursor-pointer"
            >
              Back to My Examinations
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ==================== VIEW 4: STUDENT DASHBOARD (ASSIGNED EXAMS) ====================
  return (
    <div className="space-y-6">
      {/* Student Profile Header */}
      <div className="bg-white border border-stone-200 rounded-lg px-4 sm:px-5 py-4 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-[#FDF5F7] border border-[#661224]/25 flex items-center justify-center text-[#661224] shrink-0">
            <UserCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-stone-900 truncate">
              {loggedInStudent.fullName}
            </h1>
            <div className="text-xs text-stone-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-mono font-semibold text-[#661224]">
                LRN: {loggedInStudent.lrn}
              </span>
              <span>·</span>
              <span>{loggedInStudent.gradeLevel}</span>
              {loggedInStudent.strand && (
                <>
                  <span>·</span>
                  <span>{loggedInStudent.strand}</span>
                </>
              )}
              <span>·</span>
              <span>Section {loggedInStudent.section}</span>
              <span>·</span>
              <span>{loggedInStudent.sex}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenChangePassword && (
            <button
              type="button"
              onClick={onOpenChangePassword}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded-md hover:bg-[#F8E8EC] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Change Password
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Logout
          </button>
        </div>
      </div>

      {/* Assigned Active Examinations */}
      <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-[#661224] shrink-0" />
            <h2 className="text-sm font-bold text-stone-900">
              Assigned Active Examinations ({studentSchedules.length})
            </h2>
          </div>
          <span className="text-[11px] text-stone-500">
            {schoolYear} · Tab-switch lock enabled
          </span>
        </div>

        {studentSchedules.length === 0 ? (
          <div className="p-8 text-center text-xs text-stone-500">
            No active examination schedules are currently assigned to Section{' '}
            <strong>{loggedInStudent.section}</strong>. Your Subject Teacher can publish a schedule under Students &amp; Exam Schedules.
          </div>
        ) : (
          <div className="divide-y divide-stone-200">
            {studentSchedules.map((sch) => {
              const questions = getExamQuestionsForSchedule(sch);
              const latestLog = getLatestLogForSchedule(sch);
              const latestRetake = getLatestRetakeForSchedule(sch);
              const sectionRecord = assessments.find(
                (a) => a.id === sch.sectionAssessmentId
              );

              const isLocked = Boolean(latestLog?.isLocked);
              const isInProgressUnlocked =
                latestLog && latestLog.status === 'in_progress' && !latestLog.isLocked;
              const isSubmitted = latestLog?.status === 'submitted';
              const retakeAfterLatestAttempt = Boolean(
                latestRetake &&
                  latestLog &&
                  new Date(latestRetake.requestedAt).getTime() >=
                    new Date(latestLog.startTime).getTime()
              );
              const retakeApproved =
                isSubmitted &&
                retakeAfterLatestAttempt &&
                latestRetake?.status === 'approved';
              const retakePending =
                isSubmitted &&
                retakeAfterLatestAttempt &&
                latestRetake?.status === 'pending';

              return (
                <div
                  key={sch.id}
                  className="p-5 flex flex-wrap items-center justify-between gap-4 hover:bg-[#FDFBFA]"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-[#661224]">
                        {sch.subjectHeader} — {sch.term}
                      </h3>
                      <span className="text-[11px] font-medium text-stone-500">
                        ({sectionRecord?.teacherProfile.name || 'Subject Teacher'})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-600">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-stone-400" />
                        {formatScheduleWindow(sch.startDateTime, sch.endDateTime)}
                      </span>
                      <span>·</span>
                      <span className="font-mono">
                        {sch.totalTimeLimitMinutes} min total
                        {sch.perQuestionTimeLimitMinutes > 0
                          ? ` (${sch.perQuestionTimeLimitMinutes}m/item)`
                          : ''}
                      </span>
                      <span>·</span>
                      <span>Passing: {sch.passingScorePct}%</span>
                      <span>·</span>
                      <span>{questions.length} items</span>
                      {sch.randomizeQuestions && (
                        <>
                          <span>·</span>
                          <span className="text-[#93640C] font-medium">Randomized</span>
                        </>
                      )}
                    </div>

                    {isSubmitted && latestLog && (
                      <div className="pt-1 text-xs font-semibold">
                        <span
                          className={
                            latestLog.passed ? 'text-emerald-700' : 'text-red-700'
                          }
                        >
                          Last Score: {latestLog.score} / {latestLog.totalItems} →{' '}
                          {Math.round(latestLog.percentage || 0)}% (
                          {latestLog.passed ? 'Passed' : 'Did Not Meet Passing Criteria'})
                        </span>
                      </div>
                    )}

                    {isLocked && (
                      <div className="pt-1 text-xs font-semibold text-red-700 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5" />
                        Exam Frozen &amp; Locked — Contact your Subject Teacher or Super Admin to unlock and resume.
                      </div>
                    )}

                    {retakePending && (
                      <div className="pt-1 text-xs font-medium text-[#93640C]">
                        Retake Request Pending — Waiting for Subject Teacher approval &amp; schedule.
                      </div>
                    )}

                    {retakeApproved && latestRetake?.scheduledRetakeDateTime && (
                      <div className="pt-1 text-xs font-semibold text-emerald-700">
                        Retake Approved! Scheduled:{' '}
                        {new Date(latestRetake.scheduledRetakeDateTime).toLocaleString(
                          'en-PH',
                          {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          }
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                    {questions.length === 0 ? (
                      <span className="text-xs text-stone-400">
                        Test Questionnaire not uploaded yet
                      </span>
                    ) : isLocked ? (
                      <span className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-md">
                        <Lock className="w-3.5 h-3.5" />
                        Locked
                      </span>
                    ) : isInProgressUnlocked ? (
                      <button
                        type="button"
                        onClick={() => startOrResumeExam(sch, latestLog, false)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Resume Examination
                      </button>
                    ) : retakeApproved ? (
                      <button
                        type="button"
                        onClick={() => startOrResumeExam(sch, latestLog, true)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Start Retake Exam
                      </button>
                    ) : isSubmitted ? (
                      !retakePending && (!latestLog?.passed || sch.allowRetake) ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleSendRetakeRequest(
                              sch,
                              latestLog?.score || 0,
                              latestLog?.totalItems || questions.length,
                              latestLog?.percentage || 0
                            )
                          }
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-semibold text-[#7A5107] bg-[#FEFAEE] border border-[#DFC47F] rounded-md hover:bg-[#FBF1D6] cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Request Retake
                        </button>
                      ) : (
                        <span className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Completed
                        </span>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => startOrResumeExam(sch, undefined, false)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Take Examination
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
