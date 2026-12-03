import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  LogIn,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  CIVIL_STATUS_OPTIONS,
  Department,
  IPCRF_RATING_OPTIONS,
  JHS_GRADE_LEVELS,
  SHS_GRADE_LEVELS,
  SHS_STRAND_OPTIONS,
  SHS_SUBJECT_CATEGORIES,
  SHSSubjectCategory,
  StudentRecord,
  TeacherProfile,
  UserAccount,
} from '../types/assessment';
import { formatSubjectDisplayTitle } from '../utils/calculations';
import { ChangePasswordModal } from './ChangePasswordModal';
import {
  hashPortalPassword,
  isHashedPassword,
  verifyPortalPassword,
} from '../utils/passwordAuth';

export interface LoginSectionOption {
  section: string;
  gradeLevel: string;
  department: Department;
}

export interface TeacherInitialAssignment {
  department: Department;
  shsCategory?: SHSSubjectCategory;
  gradeLevel: string;
  subject: string;
  subjectHeader: string;
  section: string;
}

interface GrenadeLoginScreenProps {
  schoolName?: string;
  schoolYear: string;
  onUpdateSchoolIdentity?: (schoolName: string, schoolYear: string) => void;
  accounts: UserAccount[];
  students: StudentRecord[];
  availableSubjects: string[];
  availableSections: LoginSectionOption[];
  onEnterAsStaff: (accountId: string) => void;
  onEnterAsStudent: (student: StudentRecord) => void;
  onCreateAccountAndLogin: (
    account: UserAccount,
    initialAssignments?: TeacherInitialAssignment[]
  ) => void;
  onRegisterStudentAndLogin: (student: StudentRecord) => void;
  onUpdateAccountPassword: (
    accountId: string,
    payload: {
      email: string;
      passwordHash: string;
      passwordUpdatedAt: string;
      emailMessage: string;
    }
  ) => void;
  onUpdateStudentPassword: (
    studentId: string,
    payload: {
      email: string;
      passwordHash: string;
      emailMessage: string;
    }
  ) => void;
}

type GrenadePhase = 'armed' | 'detonating' | 'revealed';

interface BlastParticle {
  id: number;
  angle: number;
  distance: number;
  size: number;
  color: string;
  duration: number;
  delay: number;
  rotation: number;
  shape: 'shard' | 'spark' | 'ember';
}

const PULL_THRESHOLD_PX = 108;

function playTacticalBlastAudio(muted: boolean) {
  if (muted || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    // 1. Metallic pin pull clink
    const clinkOsc = ctx.createOscillator();
    const clinkGain = ctx.createGain();
    clinkOsc.type = 'triangle';
    clinkOsc.frequency.setValueAtTime(1420, now);
    clinkOsc.frequency.exponentialRampToValueAtTime(580, now + 0.08);
    clinkGain.gain.setValueAtTime(0.18, now);
    clinkGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    clinkOsc.connect(clinkGain).connect(ctx.destination);
    clinkOsc.start(now);
    clinkOsc.stop(now + 0.1);

    // 2. Lever spring snap
    const snapOsc = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snapOsc.type = 'sine';
    snapOsc.frequency.setValueAtTime(920, now + 0.14);
    snapOsc.frequency.exponentialRampToValueAtTime(240, now + 0.22);
    snapGain.gain.setValueAtTime(0.14, now + 0.14);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
    snapOsc.connect(snapGain).connect(ctx.destination);
    snapOsc.start(now + 0.14);
    snapOsc.stop(now + 0.24);

    // 3. Controlled cinematic bass boom + crisp filtered noise burst
    const boomStart = now + 0.28;
    const subOsc = ctx.createOscillator();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(135, boomStart);
    subOsc.frequency.exponentialRampToValueAtTime(32, boomStart + 0.45);
    subGain.gain.setValueAtTime(0.32, boomStart);
    subGain.gain.exponentialRampToValueAtTime(0.001, boomStart + 0.5);
    subOsc.connect(subGain).connect(ctx.destination);
    subOsc.start(boomStart);
    subOsc.stop(boomStart + 0.52);

    const bufferSize = Math.floor(ctx.sampleRate * 0.42);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.11));
    }
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(980, boomStart);
    filter.frequency.exponentialRampToValueAtTime(160, boomStart + 0.38);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.24, boomStart);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, boomStart + 0.4);
    noiseSrc.connect(filter).connect(noiseGain).connect(ctx.destination);
    noiseSrc.start(boomStart);

    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1100);
  } catch {
    // Gracefully ignore audio autoplay restrictions
  }
}

function findAccountByEmail(
  accounts: UserAccount[],
  rawEmail: string
): UserAccount | undefined {
  const clean = rawEmail.trim().toLowerCase();
  if (!clean) return undefined;
  const direct = accounts.find((a) => (a.email || '').trim().toLowerCase() === clean);
  if (direct) return direct;
  if (clean === 'blesstajale@gmail.com') {
    return accounts.find((a) => a.role === 'super_admin');
  }
  return undefined;
}

function buildTeacherSubjectHeader(
  rawSubject: string,
  gradeLevel: string,
  department: Department
): string {
  const cleanSubject = rawSubject
    .trim()
    .replace(/^(SUBJECT|CORE\s+SUBJECTS?|APPLIED|SPECIALIZED|ACADEMIC\s+ELECTIVE\s+CLUSTERS|TECH\s*PRO(?:\s*\(TECHNICAL-PROFESSIONAL\))?\s+ELECTIVE\s+CLUSTERS)\s*:\s*/i, '')
    .trim()
    .toUpperCase();
  if (!cleanSubject) return '';
  const gradeNum =
    gradeLevel.replace(/\D/g, '') || (department === 'SHS' ? '11' : '7');
  return new RegExp(`\\b${gradeNum}\\b`).test(cleanSubject)
    ? cleanSubject
    : `${cleanSubject} - ${gradeNum}`;
}

export const GrenadeLoginScreen: React.FC<GrenadeLoginScreenProps> = ({
  schoolName = 'Barobo National High School',
  schoolYear,
  onUpdateSchoolIdentity,
  accounts,
  students,
  availableSubjects,
  availableSections,
  onEnterAsStaff,
  onEnterAsStudent,
  onCreateAccountAndLogin,
  onRegisterStudentAndLogin,
  onUpdateAccountPassword,
  onUpdateStudentPassword,
}) => {
  const [phase, setPhase] = useState<GrenadePhase>('armed');
  const [pullPx, setPullPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isTensionDragging, setIsTensionDragging] = useState(false);
  const [isAutoPulling, setIsAutoPulling] = useState(false);
  const [muted, setMuted] = useState(false);
  const [editingSchoolBanner, setEditingSchoolBanner] = useState(false);
  const [schoolNameDraft, setSchoolNameDraft] = useState(schoolName);
  const [schoolYearDraft, setSchoolYearDraft] = useState(schoolYear);

  useEffect(() => {
    setSchoolNameDraft(schoolName);
  }, [schoolName]);

  useEffect(() => {
    setSchoolYearDraft(schoolYear);
  }, [schoolYear]);

  const handleSaveSchoolBanner = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = schoolNameDraft.trim();
    const cleanYear = schoolYearDraft.trim();
    if (!cleanName || !cleanYear) return;
    onUpdateSchoolIdentity?.(cleanName, cleanYear);
    setEditingSchoolBanner(false);
  };

  // Role Selector: Super Admin | Teacher | Students
  const [loginMode, setLoginMode] = useState<'super_admin' | 'teacher' | 'student'>(
    'super_admin'
  );
  const [staffSubMode, setStaffSubMode] = useState<'signin' | 'add_account'>('signin');
  const [studentSubMode, setStudentSubMode] = useState<'login' | 'register'>('login');

  // Staff / Teacher / Super Admin Sign-In state
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [showStaffPassword, setShowStaffPassword] = useState(false);
  const [staffSubmitting, setStaffSubmitting] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);

  // Add Account form state (scoped to selected role: Super Admin or Teacher)
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newDepartment, setNewDepartment] = useState<Department>('JHS');
  const [newShsCategory, setNewShsCategory] =
    useState<SHSSubjectCategory>('Core Subject');
  const [newTeachingGrade, setNewTeachingGrade] = useState<string>('Grade 7');
  const [newSubjectName, setNewSubjectName] = useState<string>('');
  const [newSectionInput, setNewSectionInput] = useState<string>('');
  const [teacherAssignments, setTeacherAssignments] = useState<
    TeacherInitialAssignment[]
  >([]);
  const [newAdviserGrade, setNewAdviserGrade] = useState('Grade 7');
  const [newAdviserSection, setNewAdviserSection] = useState('');
  // Profile of Subject Teacher fields
  const [newAge, setNewAge] = useState('');
  const [newSex, setNewSex] = useState<'Male' | 'Female'>('Female');
  const [newCivilStatus, setNewCivilStatus] = useState<string>('Single');
  const [newEducationalAttainment, setNewEducationalAttainment] = useState('');
  const [newPosition, setNewPosition] = useState('');
  const [newIpcrfSchoolYear, setNewIpcrfSchoolYear] = useState('SY 2025-2026');
  const [newIpcrfRating, setNewIpcrfRating] = useState<string>('Very Satisfactory');
  const [newPassword, setNewPassword] = useState('');
  const [newConfirmPassword, setNewConfirmPassword] = useState('');
  const [addAccountSubmitting, setAddAccountSubmitting] = useState(false);
  const [addAccountError, setAddAccountError] = useState<string | null>(null);

  // Student LRN Login state
  const [lrnInput, setLrnInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [studentSubmitting, setStudentSubmitting] = useState(false);
  const [studentError, setStudentError] = useState<string | null>(null);

  // Student Self-Registration state (under Section & Year Level)
  const [regStuDept, setRegStuDept] = useState<Department>('JHS');
  const [regStuGradeLevel, setRegStuGradeLevel] = useState<string>('Grade 7');
  const [regStuStrand, setRegStuStrand] = useState<string>('HUMSS 1');
  const [regStuSection, setRegStuSection] = useState<string>('');
  const [regStuLrn, setRegStuLrn] = useState<string>('');
  const [regStuFullName, setRegStuFullName] = useState<string>('');
  const [regStuSex, setRegStuSex] = useState<'Male' | 'Female'>('Male');
  const [regStuEmail, setRegStuEmail] = useState<string>('');
  const [regStuPassword, setRegStuPassword] = useState<string>('');
  const [regStuConfirmPassword, setRegStuConfirmPassword] = useState<string>('');
  const [regStuSubmitting, setRegStuSubmitting] = useState<boolean>(false);
  const [regStuError, setRegStuError] = useState<string | null>(null);

  // Change Password modal target from login screen
  const [changePwTarget, setChangePwTarget] = useState<
    | { kind: 'staff'; account: UserAccount }
    | { kind: 'student'; student: StudentRecord }
    | null
  >(null);

  const dragStartXRef = useRef<number>(0);
  const draggedDistanceRef = useRef<number>(0);
  const tensionDragMovedRef = useRef<boolean>(false);
  const tensionBarRef = useRef<HTMLDivElement | null>(null);
  const autoPullFrameRef = useRef<number | null>(null);
  const detonationTimerRef = useRef<number | null>(null);

  const superAdminAccounts = useMemo(
    () => accounts.filter((a) => a.role === 'super_admin'),
    [accounts]
  );

  const teacherAccounts = useMemo(
    () => accounts.filter((a) => a.role === 'teacher'),
    [accounts]
  );

  const sectionsForSelectedGrade = useMemo(() => {
    const filtered = availableSections.filter(
      (s) =>
        s.department === regStuDept &&
        s.gradeLevel.toLowerCase() === regStuGradeLevel.toLowerCase()
    );
    const unique = Array.from(new Set(filtered.map((s) => s.section))).sort();
    return unique;
  }, [availableSections, regStuDept, regStuGradeLevel]);

  useEffect(() => {
    return () => {
      if (detonationTimerRef.current) {
        window.clearTimeout(detonationTimerRef.current);
      }
      if (autoPullFrameRef.current) {
        window.cancelAnimationFrame(autoPullFrameRef.current);
      }
    };
  }, []);

  const particles: BlastParticle[] = useMemo(() => {
    const palette = ['#F6C84C', '#E8A317', '#FF6B4A', '#9E1F38', '#FFF4CC', '#D49B2A'];
    return Array.from({ length: 34 }, (_, idx) => {
      const angle = (idx / 34) * Math.PI * 2 + (idx % 3) * 0.08;
      const distance = 135 + ((idx * 47) % 210);
      const size = idx % 4 === 0 ? 11 : idx % 2 === 0 ? 7 : 5;
      const shape: BlastParticle['shape'] =
        idx % 3 === 0 ? 'shard' : idx % 3 === 1 ? 'spark' : 'ember';
      return {
        id: idx,
        angle,
        distance,
        size,
        color: palette[idx % palette.length],
        duration: 0.55 + (idx % 5) * 0.09,
        delay: 0.18 + (idx % 4) * 0.025,
        rotation: (idx % 2 === 0 ? 1 : -1) * (120 + (idx * 37) % 240),
        shape,
      };
    });
  }, []);

  const triggerDetonation = () => {
    if (phase !== 'armed') return;
    if (autoPullFrameRef.current) {
      window.cancelAnimationFrame(autoPullFrameRef.current);
      autoPullFrameRef.current = null;
    }
    setIsAutoPulling(false);
    setPullPx(PULL_THRESHOLD_PX + 18);
    setIsDragging(false);
    setIsTensionDragging(false);

    playTacticalBlastAudio(muted);
    setPhase('detonating');
    detonationTimerRef.current = window.setTimeout(() => {
      setPhase('revealed');
    }, 880);
  };

  // Smoothly animates Safety Pin Tension from current % up to 100%, then detonates
  const animatePinPullAndDetonate = (startPxOverride?: number) => {
    if (phase !== 'armed' || isAutoPulling) return;
    if (autoPullFrameRef.current) {
      window.cancelAnimationFrame(autoPullFrameRef.current);
    }

    const startPx = Math.max(0, Math.min(PULL_THRESHOLD_PX, startPxOverride ?? pullPx));
    const remainingRatio = Math.max(0.25, 1 - startPx / PULL_THRESHOLD_PX);
    const durationMs = Math.round(460 * remainingRatio);
    const startTime = performance.now();
    setIsAutoPulling(true);

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      // Mechanical resistance curve: slow initial tension buildup, sharp final snap
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const nextPx = startPx + (PULL_THRESHOLD_PX - startPx) * eased;
      setPullPx(nextPx);

      if (t < 1) {
        autoPullFrameRef.current = window.requestAnimationFrame(step);
      } else {
        autoPullFrameRef.current = null;
        triggerDetonation();
      }
    };

    autoPullFrameRef.current = window.requestAnimationFrame(step);
  };

  const handleRearm = () => {
    if (detonationTimerRef.current) {
      window.clearTimeout(detonationTimerRef.current);
    }
    if (autoPullFrameRef.current) {
      window.cancelAnimationFrame(autoPullFrameRef.current);
      autoPullFrameRef.current = null;
    }
    setPullPx(0);
    setIsDragging(false);
    setIsTensionDragging(false);
    setIsAutoPulling(false);
    setPhase('armed');
  };

  const handlePinPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'armed' || isAutoPulling) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartXRef.current = e.clientX;
    draggedDistanceRef.current = 0;
    setIsDragging(true);
  };

  const handlePinPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || phase !== 'armed') return;
    const dx = Math.max(0, e.clientX - dragStartXRef.current);
    draggedDistanceRef.current = Math.max(draggedDistanceRef.current, dx);
    const clamped = Math.min(dx, PULL_THRESHOLD_PX + 24);
    setPullPx(clamped);

    if (dx >= PULL_THRESHOLD_PX) {
      triggerDetonation();
    }
  };

  const handlePinPointerUp = () => {
    if (!isDragging || phase !== 'armed') return;
    setIsDragging(false);

    // Quick click/tap on the gold safety pin ring animates Safety Pin Tension smoothly to 100%
    if (draggedDistanceRef.current < 14) {
      animatePinPullAndDetonate(pullPx);
    } else if (pullPx >= PULL_THRESHOLD_PX * 0.82) {
      animatePinPullAndDetonate(pullPx);
    } else {
      setPullPx(0);
    }
  };

  // Interactive Safety Pin Tension Slider Bar handlers
  const updateTensionFromClientX = (clientX: number): number => {
    const rect = tensionBarRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const nextPx = ratio * PULL_THRESHOLD_PX;
    setPullPx(nextPx);
    return nextPx;
  };

  const handleTensionBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'armed' || isAutoPulling) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    tensionDragMovedRef.current = false;
    setIsTensionDragging(true);
    const nextPx = updateTensionFromClientX(e.clientX);
    if (nextPx >= PULL_THRESHOLD_PX) {
      triggerDetonation();
    }
  };

  const handleTensionBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isTensionDragging || phase !== 'armed') return;
    tensionDragMovedRef.current = true;
    const nextPx = updateTensionFromClientX(e.clientX);
    if (nextPx >= PULL_THRESHOLD_PX) {
      triggerDetonation();
    }
  };

  const handleTensionBarPointerUp = () => {
    if (!isTensionDragging || phase !== 'armed') return;
    setIsTensionDragging(false);
    // Tap or pull past 70% activates full 0->100% tension animation & detonation
    if (!tensionDragMovedRef.current || pullPx >= PULL_THRESHOLD_PX * 0.7) {
      animatePinPullAndDetonate(pullPx);
    } else {
      setPullPx(0);
    }
  };

  const pullProgress = Math.min(1, pullPx / PULL_THRESHOLD_PX);
  const tensionPercent = Math.round(pullProgress * 100);
  const tensionShake =
    (isDragging || isTensionDragging || isAutoPulling) && pullProgress > 0.1
      ? Math.sin(pullPx * 0.75) * 3 * pullProgress
      : 0;

  const handleStaffEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffError(null);
    const expectedRole: 'super_admin' | 'teacher' =
      loginMode === 'super_admin' ? 'super_admin' : 'teacher';
    const matched = findAccountByEmail(accounts, staffEmail);
    if (!matched) {
      setStaffError(
        `No registered ${
          expectedRole === 'super_admin' ? 'Super Admin' : 'Teacher'
        } account found for that email. Switch to "${
          expectedRole === 'super_admin' ? 'Add Admin Account' : 'Add Teacher Account'
        }" to register.`
      );
      return;
    }
    if (matched.role !== expectedRole) {
      setStaffError(
        matched.role === 'super_admin'
          ? 'This email belongs to a Super Admin account. Please select the "Super Admin" role tab.'
          : 'This email belongs to a Teacher account. Please select the "Teacher" role tab.'
      );
      return;
    }

    setStaffSubmitting(true);
    try {
      const data = await verifyPortalPassword({
        password: staffPassword,
        passwordHash: matched.passwordHash,
      });
      if (!data.valid) {
        setStaffError(
          data.error ||
            'Incorrect password. For initial demo accounts, the default password is "bnhs2026" until changed.'
        );
        return;
      }
      // Automatically enter the exact matched Super Admin or Teacher account
      onEnterAsStaff(matched.id);
    } catch {
      setStaffError('Unable to verify credentials right now. Please try again.');
    } finally {
      setStaffSubmitting(false);
    }
  };

  const buildDraftTeacherAssignments = (): TeacherInitialAssignment[] => {
    const cleanSubject = newSubjectName.trim();
    const header = buildTeacherSubjectHeader(
      cleanSubject,
      newTeachingGrade,
      newDepartment
    );
    if (!header) return [];
    const parsedSections = newSectionInput
      .split(/[;,\n]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (parsedSections.length === 0) return [];
    return parsedSections.map((sec) => ({
      department: newDepartment,
      shsCategory: newDepartment === 'SHS' ? newShsCategory : undefined,
      gradeLevel: newTeachingGrade,
      subject: cleanSubject.toUpperCase(),
      subjectHeader: header,
      section: sec,
    }));
  };

  const handleQueueTeacherAssignment = () => {
    setAddAccountError(null);
    const cleanSubject = newSubjectName.trim();
    if (!cleanSubject) {
      setAddAccountError(
        'Please encode the Assigned Subject first before adding a Subject & Section row.'
      );
      return;
    }
    const draftRows = buildDraftTeacherAssignments();
    if (draftRows.length === 0) {
      setAddAccountError(
        'Please encode at least one Section you teach (e.g., Grade 8 Avocado or 12 STEM-A).'
      );
      return;
    }

    setTeacherAssignments((prev) => {
      const next = [...prev];
      for (const row of draftRows) {
        const exists = next.some(
          (item) =>
            item.subjectHeader === row.subjectHeader &&
            item.gradeLevel === row.gradeLevel &&
            item.section.toUpperCase() === row.section.toUpperCase()
        );
        if (!exists) {
          next.push(row);
        }
      }
      return next;
    });
    setNewSectionInput('');
  };

  const handleRemoveQueuedAssignment = (idx: number) => {
    setTeacherAssignments((prev) => prev.filter((_, i) => i !== idx));
  };

  const liveEncodedSubjectHeader = useMemo(
    () =>
      buildTeacherSubjectHeader(
        newSubjectName,
        newTeachingGrade,
        newDepartment
      ),
    [newSubjectName, newTeachingGrade, newDepartment]
  );

  const liveEncodedSubjectTitle = useMemo(() => {
    if (!liveEncodedSubjectHeader) return '';
    return formatSubjectDisplayTitle(
      liveEncodedSubjectHeader,
      newDepartment,
      newDepartment === 'SHS' ? newShsCategory : undefined
    );
  }, [liveEncodedSubjectHeader, newDepartment, newShsCategory]);

  const handleAddAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddAccountError(null);

    const targetRole: 'super_admin' | 'teacher' =
      loginMode === 'super_admin' ? 'super_admin' : 'teacher';
    const cleanName = newName.trim();
    const cleanEmail = newEmail.trim().toLowerCase();
    if (!cleanName) {
      setAddAccountError('Please enter your full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setAddAccountError('Please enter a valid email address.');
      return;
    }
    if (findAccountByEmail(accounts, cleanEmail)) {
      setAddAccountError(
        'An account with this email address already exists. Switch to Sign In to access it.'
      );
      return;
    }
    if (newPassword.trim().length < 6) {
      setAddAccountError('Password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== newConfirmPassword) {
      setAddAccountError('Password and confirm password do not match.');
      return;
    }

    let finalAssignments: TeacherInitialAssignment[] = [];
    let parsedSubjects: string[] = ['ALL'];

    if (targetRole === 'teacher') {
      const combined: TeacherInitialAssignment[] = [...teacherAssignments];
      const draftRows = buildDraftTeacherAssignments();
      for (const row of draftRows) {
        const exists = combined.some(
          (item) =>
            item.subjectHeader === row.subjectHeader &&
            item.gradeLevel === row.gradeLevel &&
            item.section.toUpperCase() === row.section.toUpperCase()
        );
        if (!exists) {
          combined.push(row);
        }
      }

      if (combined.length === 0) {
        if (!newSubjectName.trim()) {
          setAddAccountError(
            'Please encode your Assigned Subject (e.g., UNDERSTANDING CULTURE, SOCIETY AND POLITICS or ENGLISH).'
          );
          return;
        }
        setAddAccountError(
          'Please encode at least one Section you teach in "Add Section (Encode Section You Teach)".'
        );
        return;
      }

      finalAssignments = combined;
      parsedSubjects = Array.from(
        new Set(finalAssignments.map((item) => item.subjectHeader))
      );
    }

    const teacherProfile: TeacherProfile | undefined =
      targetRole === 'teacher'
        ? {
            name: cleanName,
            age: newAge.trim(),
            sex: newSex,
            civilStatus: newCivilStatus || 'Single',
            educationalAttainment: newEducationalAttainment.trim(),
            position: newPosition.trim(),
            ipcrfSchoolYear: newIpcrfSchoolYear.trim() || 'SY 2025-2026',
            ipcrfRating: newIpcrfRating || 'Very Satisfactory',
          }
        : undefined;

    const subjectMeta: UserAccount['subjectMeta'] =
      targetRole === 'teacher'
        ? Object.fromEntries(
            finalAssignments.map((item) => [
              item.subjectHeader,
              {
                department: item.department,
                gradeLevel: item.gradeLevel,
                shsCategory:
                  item.department === 'SHS' ? item.shsCategory : undefined,
                schoolYear,
              },
            ])
          )
        : undefined;

    setAddAccountSubmitting(true);
    try {
      const data = await hashPortalPassword(newPassword);

      const newAcc: UserAccount = {
        id: `${targetRole === 'super_admin' ? 'admin' : 'teacher'}-${Date.now()}`,
        name: cleanName,
        role: targetRole,
        department: targetRole === 'teacher' ? newDepartment : undefined,
        title:
          targetRole === 'super_admin'
            ? 'Admin · School Administrator'
            : `${newDepartment} Subject Teacher${
                newAdviserSection.trim()
                  ? ` & ${newAdviserGrade} Adviser`
                  : ''
              }`,
        email: cleanEmail,
        assignedSubjects: parsedSubjects,
        subjectMeta,
        profile: teacherProfile,
        adviserGradeLevel:
          targetRole === 'teacher' && newAdviserSection.trim()
            ? newAdviserGrade
            : undefined,
        adviserSection:
          targetRole === 'teacher' && newAdviserSection.trim()
            ? newAdviserSection.trim().toUpperCase()
            : undefined,
        passwordHash: data.passwordHash,
        passwordUpdatedAt: data.passwordUpdatedAt || new Date().toISOString(),
      };

      onCreateAccountAndLogin(
        newAcc,
        targetRole === 'teacher' ? finalAssignments : undefined
      );
    } catch (err) {
      setAddAccountError(
        err instanceof Error
          ? err.message
          : 'Unable to create account right now. Please try again.'
      );
    } finally {
      setAddAccountSubmitting(false);
    }
  };

  const handleOpenStaffChangePassword = () => {
    setStaffError(null);
    const matched = findAccountByEmail(accounts, staffEmail);
    if (!matched) {
      setStaffError(
        'Enter your registered email address first (or pick an account below), then click "Change Password".'
      );
      return;
    }
    setChangePwTarget({ kind: 'staff', account: matched });
  };

  const handleOpenStudentChangePassword = () => {
    setStudentError(null);
    const cleanedLrn = lrnInput.replace(/\D/g, '');
    const match = students.find((s) => s.lrn === cleanedLrn);
    if (!match) {
      setStudentError(
        'Enter your registered 12-digit LRN first, then click "Change Password".'
      );
      return;
    }
    setChangePwTarget({ kind: 'student', student: match });
  };

  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStudentError(null);
    const cleanedLrn = lrnInput.replace(/\D/g, '');
    const match = students.find((s) => s.lrn === cleanedLrn);
    if (!match) {
      setStudentError(
        'Invalid 12-digit LRN or Password. Please verify with your Class Adviser or pick a registered sample learner below.'
      );
      return;
    }

    setStudentSubmitting(true);
    try {
      const isHashed = isHashedPassword(match.password);
      const data = await verifyPortalPassword({
        password: passwordInput.trim(),
        passwordHash: isHashed ? match.password : undefined,
        fallbackPlain: isHashed ? undefined : match.password,
      });
      if (!data.valid) {
        setStudentError(
          data.error ||
            'Invalid 12-digit LRN or Password. Please verify with your Class Adviser.'
        );
        return;
      }
      onEnterAsStudent(match);
    } catch {
      setStudentError('Unable to verify student credentials right now.');
    } finally {
      setStudentSubmitting(false);
    }
  };

  const handleStudentRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegStuError(null);

    const cleanLrn = regStuLrn.replace(/\D/g, '');
    const cleanName = regStuFullName.trim();
    const cleanSection = regStuSection.trim().toUpperCase();
    const cleanEmail = regStuEmail.trim().toLowerCase();

    if (cleanLrn.length < 6 || cleanLrn.length > 24) {
      setRegStuError('Please enter a valid 12-digit DepEd LRN (minimum 6 digits).');
      return;
    }
    if (students.some((s) => s.lrn === cleanLrn)) {
      setRegStuError(
        'A student account with this LRN is already registered. Switch to "Student Sign In" to access your account.'
      );
      return;
    }
    if (!cleanName) {
      setRegStuError('Please enter your full name (e.g., Dela Cruz, Juan M.).');
      return;
    }
    if (!cleanSection) {
      setRegStuError('Please enter or select your Section under Section & Year Level.');
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setRegStuError('Please enter a valid email address or leave it blank.');
      return;
    }
    if (regStuPassword.trim().length < 6) {
      setRegStuError('Password must be at least 6 characters long.');
      return;
    }
    if (regStuPassword !== regStuConfirmPassword) {
      setRegStuError('Password and confirm password do not match.');
      return;
    }

    setRegStuSubmitting(true);
    try {
      const data = await hashPortalPassword(regStuPassword);

      // Match adviser automatically by section or department
      const matchedAdviser =
        accounts.find(
          (a) =>
            a.role === 'teacher' &&
            (a.adviserSection || '').trim().toUpperCase() === cleanSection
        ) ||
        accounts.find((a) => a.role === 'teacher' && a.department === regStuDept) ||
        accounts.find((a) => a.role === 'teacher') ||
        accounts[0];

      const newStudent: StudentRecord = {
        id: `stu-${Date.now()}`,
        lrn: cleanLrn,
        fullName: cleanName.slice(0, 140),
        sex: regStuSex,
        department: regStuDept,
        gradeLevel: regStuGradeLevel,
        strand: regStuDept === 'SHS' ? regStuStrand : undefined,
        section: cleanSection.slice(0, 80),
        adviserId: matchedAdviser?.id || 'admin-principal',
        email: cleanEmail || undefined,
        password: data.passwordHash,
        registeredAt: new Date().toISOString(),
      };

      onRegisterStudentAndLogin(newStudent);
    } catch {
      setRegStuError('Unable to complete student registration right now. Please try again.');
    } finally {
      setRegStuSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full relative overflow-x-clip bg-[#14070B] text-stone-100 flex flex-col justify-between selection:bg-[#C99422]/30">
      {/* Subtle architectural radial lighting backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(122, 22, 44, 0.42) 0%, rgba(36, 11, 18, 0.85) 52%, rgba(16, 6, 9, 1) 100%)',
        }}
      />
      {/* Faint precision tactical grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(251, 241, 214, 0.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(251, 241, 214, 0.35) 1px, transparent 1px)',
          backgroundSize: '44px 44px',
        }}
      />

      {/* Top Institutional Bar */}
      <header className="relative z-20 px-4 sm:px-8 py-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/assets/aistudio/BNHS_LOGO_29bb7e4c.jpg"
            alt={`${schoolName} Seal`}
            className="w-10 h-10 rounded-full object-cover border border-[#C99422]/60 bg-white shrink-0"
          />
          <div className="min-w-0">
            <div className="text-sm font-extrabold tracking-tight text-white leading-tight">
              SUKOD Portal
            </div>
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[11px] text-[#E6D3A3]/85 truncate">
                {schoolName} · {schoolYear}
              </span>
              {onUpdateSchoolIdentity && (
                <button
                  type="button"
                  onClick={() => {
                    setSchoolNameDraft(schoolName);
                    setSchoolYearDraft(schoolYear);
                    setEditingSchoolBanner((prev) => !prev);
                  }}
                  title="Edit School Name & School Year"
                  aria-label="Edit School Name and School Year"
                  className="p-0.5 text-[#E6D3A3]/80 hover:text-white rounded hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
                >
                  <Pencil className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
            className="p-2 rounded-md bg-white/[0.06] border border-white/10 text-stone-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {editingSchoolBanner && onUpdateSchoolIdentity && (
        <div className="relative z-30 px-4 sm:px-8 pb-2">
          <form
            onSubmit={handleSaveSchoolBanner}
            className="max-w-xl mx-auto p-3 rounded-lg bg-[#260910]/95 border border-[#C99422]/50 shadow-xl flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5"
          >
            <div className="flex-1 min-w-0">
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#FBF1D6] mb-1">
                School Name
              </label>
              <input
                type="text"
                required
                value={schoolNameDraft}
                onChange={(e) => setSchoolNameDraft(e.target.value)}
                placeholder="Barobo National High School"
                className="w-full px-2.5 py-1.5 text-xs bg-white text-stone-900 border border-stone-300 rounded focus:outline-none focus:border-[#C99422]"
              />
            </div>
            <div className="sm:w-36">
              <label className="block text-[10px] font-semibold uppercase tracking-wider text-[#FBF1D6] mb-1">
                School Year
              </label>
              <input
                type="text"
                required
                value={schoolYearDraft}
                onChange={(e) => setSchoolYearDraft(e.target.value)}
                placeholder="SY 2026–2027"
                className="w-full px-2.5 py-1.5 text-xs bg-white text-stone-900 border border-stone-300 rounded focus:outline-none focus:border-[#C99422]"
              />
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setEditingSchoolBanner(false)}
                className="px-2.5 py-1.5 text-xs font-medium text-stone-200 bg-white/10 hover:bg-white/20 rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-bold text-[#240B12] bg-[#FBF1D6] hover:bg-white rounded cursor-pointer"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Centered Content Title Banner */}
      <div className="relative z-20 px-4 sm:px-8 pt-1 pb-2 text-center">
        <p className="max-w-3xl mx-auto text-xs sm:text-sm md:text-base font-semibold tracking-tight text-[#FBF1D6] leading-snug">
          Development and Implementation of an Online Assessment and Academic Performance Monitoring Tool for The Three-Term Examinations at {schoolName}
        </p>
      </div>

      {/* Main Center Stage */}
      <main className="relative z-20 flex-1 flex items-center justify-center px-4 py-4">
        <AnimatePresence mode="wait">
          {phase !== 'revealed' ? (
            <motion.section
              key="grenade-stage"
              initial={{ opacity: 0, scale: 0.96, x: 0, y: 0 }}
              animate={
                phase === 'detonating'
                  ? {
                      x: [0, -10, 12, -8, 6, -3, 0],
                      y: [0, 7, -9, 6, -4, 0],
                      scale: 1,
                      opacity: 1,
                    }
                  : { x: 0, y: 0, opacity: 1, scale: 1 }
              }
              exit={{ opacity: 0, scale: 1.06 }}
              transition={{
                duration: phase === 'detonating' ? 0.5 : 0.35,
                ease: 'easeOut',
              }}
              className="relative flex flex-col items-center justify-center w-full max-w-lg text-center"
            >
              {/* Detonation Flash, Shockwaves & Particle Burst */}
              {phase === 'detonating' && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center overflow-hidden"
                >
                  {/* Warm flash */}
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: [0, 0.85, 0.35, 0] }}
                    transition={{ duration: 0.72, times: [0, 0.25, 0.55, 1] }}
                    className="absolute inset-0 bg-gradient-to-tr from-[#661224] via-[#F6C84C] to-white"
                  />

                  {/* Expanding Primary Shockwave Ring */}
                  <motion.div
                    initial={{ scale: 0.15, opacity: 0.95 }}
                    animate={{ scale: 4.8, opacity: 0 }}
                    transition={{ duration: 0.72, delay: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute w-44 h-44 rounded-full border-[5px] border-[#F6C84C] shadow-[0_0_60px_rgba(246,200,76,0.9)]"
                  />

                  {/* Secondary Crimson Shockwave Ring */}
                  <motion.div
                    initial={{ scale: 0.1, opacity: 0.9 }}
                    animate={{ scale: 3.6, opacity: 0 }}
                    transition={{ duration: 0.65, delay: 0.22, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute w-44 h-44 rounded-full border-[3px] border-[#FF785A]"
                  />

                  {/* Central Core Bloom */}
                  <motion.div
                    initial={{ scale: 0.2, opacity: 0 }}
                    animate={{ scale: [0.2, 2.5, 3.2], opacity: [0, 1, 0] }}
                    transition={{ duration: 0.68, delay: 0.14 }}
                    className="absolute w-36 h-36 rounded-full bg-radial from-white via-[#F6C84C] to-[#9E1F38] blur-md"
                  />

                  {/* 34 Radial Shards & Sparks */}
                  {particles.map((p) => {
                    const tx = Math.cos(p.angle) * p.distance;
                    const ty = Math.sin(p.angle) * p.distance;
                    return (
                      <motion.span
                        key={p.id}
                        initial={{ x: 0, y: 0, scale: 0.4, opacity: 1, rotate: 0 }}
                        animate={{
                          x: tx,
                          y: ty,
                          scale: [0.6, 1.35, 0.1],
                          opacity: [1, 1, 0],
                          rotate: p.rotation,
                        }}
                        transition={{
                          duration: p.duration,
                          delay: p.delay,
                          ease: [0.12, 0.85, 0.25, 1],
                        }}
                        style={{
                          width: p.shape === 'spark' ? p.size * 2.2 : p.size,
                          height: p.shape === 'spark' ? 3 : p.size,
                          backgroundColor: p.color,
                          borderRadius: p.shape === 'ember' ? '9999px' : '2px',
                          boxShadow: `0 0 12px ${p.color}`,
                        }}
                        className="absolute"
                      />
                    );
                  })}
                </div>
              )}

              {/* Heading Above Grenade */}
              <div className="mb-4 sm:mb-6 space-y-1.5">
                <p className="text-[11px] font-mono uppercase tracking-[0.22em] text-[#E8B84B]">
                  Interactive Portal Access
                </p>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  Pull the Safety Pin to Enter
                </h1>
                <p className="text-xs sm:text-sm text-stone-300/85 max-w-md mx-auto">
                  Drag the gold safety ring to the right — or click it — to detonate and reveal the SUKOD Portal login form.
                </p>
              </div>

              {/* Interactive Grenade Assembly */}
              <div className="relative flex items-center justify-center py-4 select-none">
                <motion.div
                  initial={{ x: 0, rotate: 0, scale: 1, opacity: 1 }}
                  animate={
                    phase === 'detonating'
                      ? {
                          x: 0,
                          rotate: 0,
                          scale: [1, 1.14, 1.35, 0],
                          opacity: [1, 1, 0.9, 0],
                        }
                      : {
                          x: tensionShake,
                          rotate: tensionShake * 0.65,
                          scale: 1,
                          opacity: 1,
                        }
                  }
                  transition={
                    phase === 'detonating'
                      ? { duration: 0.34, times: [0, 0.35, 0.65, 1] }
                      : { type: 'spring', stiffness: 500, damping: 25 }
                  }
                  className="relative w-[300px] sm:w-[340px] h-[300px] sm:h-[320px] flex items-center justify-center"
                >
                  {/* Ambient glow behind grenade that intensifies as pin is pulled */}
                  <div
                    aria-hidden="true"
                    className="absolute w-52 h-52 rounded-full blur-3xl transition-opacity duration-150"
                    style={{
                      background:
                        'radial-gradient(circle, rgba(234,179,56,0.55) 0%, rgba(138,24,48,0.45) 55%, transparent 75%)',
                      opacity:
                        phase === 'detonating'
                          ? 1
                          : 0.38 + pullProgress * 0.55,
                    }}
                  />

                  {/* Main Grenade SVG */}
                  <svg
                    viewBox="0 0 320 320"
                    className="relative z-10 w-full h-full drop-shadow-[0_24px_38px_rgba(0,0,0,0.68)]"
                    aria-hidden="true"
                  >
                    <defs>
                      <linearGradient id="bodyShell" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#6D1629" />
                        <stop offset="48%" stopColor="#450D1A" />
                        <stop offset="100%" stopColor="#23060D" />
                      </linearGradient>
                      <linearGradient id="fuseMetal" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor="#5C5356" />
                        <stop offset="45%" stopColor="#9E9496" />
                        <stop offset="100%" stopColor="#3B3336" />
                      </linearGradient>
                      <linearGradient id="goldTrim" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#FCE29C" />
                        <stop offset="50%" stopColor="#D49B2A" />
                        <stop offset="100%" stopColor="#8E620D" />
                      </linearGradient>
                      <radialGradient id="coreHeat" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor="#FFF7D6" />
                        <stop offset="45%" stopColor="#F6B83B" />
                        <stop offset="100%" stopColor="#B81D38" stopOpacity="0" />
                      </radialGradient>
                    </defs>

                    {/* Safety Lever / Spoon (springs away left on detonation) */}
                    <motion.g
                      initial={{ x: 0, y: 0, rotate: 0, opacity: 1 }}
                      animate={
                        phase === 'detonating'
                          ? { x: -75, y: -40, rotate: -58, opacity: 0 }
                          : { x: 0, y: 0, rotate: -pullProgress * 8, opacity: 1 }
                      }
                      transition={{ duration: 0.28, ease: 'easeOut' }}
                      style={{ transformOrigin: '148px 56px' }}
                    >
                      <path
                        d="M150 48 L112 52 C98 54 90 68 88 94 L83 184 C82 195 94 200 100 190 L105 98 C106 80 112 72 124 70 L152 68 Z"
                        fill="url(#fuseMetal)"
                        stroke="#231D1F"
                        strokeWidth="2.5"
                      />
                      <path
                        d="M106 78 L100 176"
                        stroke="#D4CACD"
                        strokeOpacity="0.45"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </motion.g>

                    {/* Neck / Collar Assembly */}
                    <rect
                      x="130"
                      y="72"
                      width="52"
                      height="24"
                      rx="5"
                      fill="url(#fuseMetal)"
                      stroke="#1D1618"
                      strokeWidth="2.5"
                    />
                    {/* Gold collar band */}
                    <rect
                      x="126"
                      y="90"
                      width="60"
                      height="9"
                      rx="3"
                      fill="url(#goldTrim)"
                      stroke="#4D3405"
                      strokeWidth="1.5"
                    />

                    {/* Top Striker Fuse Head */}
                    <path
                      d="M138 42 H176 C181 42 184 46 184 52 V74 H130 V52 C130 46 133 42 138 42 Z"
                      fill="url(#fuseMetal)"
                      stroke="#1D1618"
                      strokeWidth="2.5"
                    />
                    {/* Pin Bore Hole */}
                    <circle
                      cx="171"
                      cy="58"
                      r="5.5"
                      fill="#16090D"
                      stroke="#D49B2A"
                      strokeWidth="1.8"
                    />

                    {/* Main Fragmentation Body */}
                    <path
                      d="M156 99 C198 99 224 134 224 186 C224 238 196 278 156 282 C116 278 88 238 88 186 C88 134 114 99 156 99 Z"
                      fill="url(#bodyShell)"
                      stroke="#1B050A"
                      strokeWidth="3"
                    />

                    {/* Waffle Segmentation Grid Lines (glow amber as pin pulls / detonates) */}
                    <g
                      stroke={
                        phase === 'detonating' || pullProgress > 0.35
                          ? '#F6C84C'
                          : '#26070F'
                      }
                      strokeOpacity={
                        phase === 'detonating'
                          ? 0.95
                          : 0.72 + pullProgress * 0.25
                      }
                      strokeWidth={phase === 'detonating' ? 3 : 2.2}
                    >
                      {/* Horizontal grooves */}
                      <path d="M97 140 Q156 150 215 140" fill="none" />
                      <path d="M89 178 Q156 189 223 178" fill="none" />
                      <path d="M93 218 Q156 229 219 218" fill="none" />
                      <path d="M108 253 Q156 262 204 253" fill="none" />
                      {/* Vertical grooves */}
                      <path d="M126 106 Q113 186 128 273" fill="none" />
                      <path d="M156 100 L156 281" fill="none" />
                      <path d="M186 106 Q199 186 184 273" fill="none" />
                    </g>

                    {/* Specular left metallic highlight */}
                    <path
                      d="M112 126 C100 156 100 208 112 242"
                      fill="none"
                      stroke="#FFFFFF"
                      strokeOpacity="0.16"
                      strokeWidth="6"
                      strokeLinecap="round"
                    />

                    {/* Incandescent core glow on pull / detonation */}
                    <circle
                      cx="156"
                      cy="188"
                      r={phase === 'detonating' ? 76 : 46}
                      fill="url(#coreHeat)"
                      opacity={phase === 'detonating' ? 0.95 : pullProgress * 0.55}
                    />

                    {/* Center Gold Seal Medallion */}
                    <circle
                      cx="156"
                      cy="188"
                      r="33"
                      fill="#1E080E"
                      stroke="url(#goldTrim)"
                      strokeWidth="3.5"
                    />
                    <circle
                      cx="156"
                      cy="188"
                      r="27"
                      fill="none"
                      stroke="#FCE29C"
                      strokeOpacity="0.35"
                      strokeWidth="1"
                    />
                    <text
                      x="156"
                      y="185"
                      textAnchor="middle"
                      fill="#FCE29C"
                      fontSize="12"
                      fontWeight="800"
                      letterSpacing="1.6"
                    >
                      SUKOD
                    </text>
                    <text
                      x="156"
                      y="200"
                      textAnchor="middle"
                      fill="#D49B2A"
                      fontSize="8.5"
                      fontWeight="700"
                      letterSpacing="1.1"
                    >
                      BNHS
                    </text>

                    {/* Base Cap */}
                    <rect
                      x="138"
                      y="278"
                      width="36"
                      height="11"
                      rx="4"
                      fill="url(#fuseMetal)"
                      stroke="#1D1618"
                      strokeWidth="2"
                    />
                  </svg>

                  {/* Interactive Draggable / Clickable Gold Safety Pin + Pull Ring */}
                  <motion.div
                    role="button"
                    tabIndex={0}
                    aria-label="Pull safety pin to open login form"
                    onPointerDown={handlePinPointerDown}
                    onPointerMove={handlePinPointerMove}
                    onPointerUp={handlePinPointerUp}
                    onPointerCancel={handlePinPointerUp}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        animatePinPullAndDetonate(pullPx);
                      }
                    }}
                    initial={{ x: 0, y: 0, rotate: 0, opacity: 1 }}
                    animate={
                      phase === 'detonating'
                        ? { x: 185, y: -38, rotate: 95, opacity: 0 }
                        : { x: pullPx, y: 0, rotate: pullProgress * 16, opacity: 1 }
                    }
                    transition={
                      isDragging || isTensionDragging || isAutoPulling
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 320, damping: 24 }
                    }
                    className="absolute z-20 top-[36px] sm:top-[41px] left-[164px] sm:left-[183px] flex items-center touch-none cursor-grab active:cursor-grabbing group focus:outline-none"
                  >
                    {/* Cotter Pin Shaft sliding out of fuse bore */}
                    <div className="w-11 sm:w-12 h-2 rounded-full bg-gradient-to-b from-[#FFF1BD] via-[#D49B2A] to-[#8C5E0B] shadow-md -mr-1.5 border border-[#5B3D06]" />
                    {/* Pull Ring Handle */}
                    <div className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-full border-[6px] border-[#E8B84B] shadow-[0_0_24px_rgba(232,184,75,0.55),inset_0_2px_6px_rgba(255,255,255,0.45)] group-hover:border-[#FCE29C] group-hover:scale-105 transition-transform flex items-center justify-center bg-[#E8B84B]/10">
                      <span className="text-[9px] font-mono font-bold uppercase tracking-wider text-[#FCE29C]">
                        PULL
                      </span>
                    </div>
                  </motion.div>
                </motion.div>
              </div>

              {/* Active Interactive Safety Pin Tension Meter & Accessible Action Button */}
              <div className="w-full max-w-xs space-y-3.5 mt-1">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="flex items-center gap-1.5 text-stone-300">
                      <motion.span
                        initial={{ opacity: 0.55, scale: 1 }}
                        animate={{
                          opacity: tensionPercent >= 75 ? [0.85, 1, 0.85] : [0.45, 1, 0.45],
                          scale: tensionPercent >= 75 ? [1, 1.3, 1] : [1, 1.15, 1],
                        }}
                        transition={{
                          duration: tensionPercent >= 75 ? 0.35 : 1.5,
                          repeat: Infinity,
                          ease: 'easeInOut',
                        }}
                        className={`inline-block w-2 h-2 rounded-full ${
                          tensionPercent >= 80
                            ? 'bg-[#FF6B4A] shadow-[0_0_8px_#FF6B4A]'
                            : tensionPercent > 0
                            ? 'bg-[#F6C84C] shadow-[0_0_8px_#F6C84C]'
                            : 'bg-[#C99422]'
                        }`}
                      />
                      <span>Safety Pin Tension</span>
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] uppercase tracking-wider text-stone-400">
                        {phase === 'detonating'
                          ? 'DETONATING'
                          : tensionPercent >= 80
                          ? 'RELEASE!'
                          : tensionPercent > 0
                          ? 'PULLING...'
                          : 'SLIDE OR TAP'}
                      </span>
                      <motion.span
                        initial={{ scale: 1, opacity: 1 }}
                        animate={{
                          scale: tensionPercent > 0 ? 1 + pullProgress * 0.16 : 1,
                          opacity: 1,
                        }}
                        transition={{ duration: 0.08 }}
                        className={`font-bold tabular-nums ${
                          tensionPercent >= 80
                            ? 'text-[#FF8566]'
                            : 'text-[#F6C84C]'
                        }`}
                      >
                        {tensionPercent}%
                      </motion.span>
                    </div>
                  </div>

                  {/* Interactive Draggable / Tappable Tension Track */}
                  <div
                    ref={tensionBarRef}
                    role="slider"
                    tabIndex={0}
                    aria-label="Safety Pin Tension slider"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={tensionPercent}
                    onPointerDown={handleTensionBarPointerDown}
                    onPointerMove={handleTensionBarPointerMove}
                    onPointerUp={handleTensionBarPointerUp}
                    onPointerCancel={handleTensionBarPointerUp}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        animatePinPullAndDetonate(pullPx);
                      } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                        e.preventDefault();
                        const next = Math.min(PULL_THRESHOLD_PX, pullPx + PULL_THRESHOLD_PX * 0.2);
                        setPullPx(next);
                        if (next >= PULL_THRESHOLD_PX) triggerDetonation();
                      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                        e.preventDefault();
                        setPullPx((prev) => Math.max(0, prev - PULL_THRESHOLD_PX * 0.2));
                      }
                    }}
                    className="relative h-4 w-full rounded-full bg-white/10 border border-[#E8B84B]/30 overflow-hidden cursor-ew-resize touch-none select-none shadow-inner focus:outline-none focus:ring-2 focus:ring-[#F6C84C]/60"
                  >
                    {/* Subtle armed idle shimmer sweep */}
                    {tensionPercent === 0 && phase === 'armed' && (
                      <motion.div
                        aria-hidden="true"
                        initial={{ x: '-100%', opacity: 0.45 }}
                        animate={{ x: '220%', opacity: 0.45 }}
                        transition={{
                          duration: 2.1,
                          repeat: Infinity,
                          ease: 'easeInOut',
                          repeatDelay: 0.5,
                        }}
                        className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-[#F6C84C]/45 to-transparent pointer-events-none"
                      />
                    )}

                    {/* Active Tension Fill Bar */}
                    <div
                      className="relative h-full rounded-full bg-gradient-to-r from-[#C99422] via-[#F6C84C] to-[#FF6B4A] shadow-[0_0_16px_rgba(246,200,76,0.75)]"
                      style={{
                        width: `${Math.max(tensionPercent, 0)}%`,
                        transition:
                          isDragging || isTensionDragging || isAutoPulling
                            ? 'none'
                            : 'width 180ms ease-out',
                      }}
                    />

                    {/* Active Glowing Tension Knob */}
                    <div
                      aria-hidden="true"
                      className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-[#FFF7D6] border-2 border-[#C99422] shadow-[0_0_12px_rgba(246,200,76,0.95)] pointer-events-none"
                      style={{
                        left: `${Math.max(4, Math.min(96, tensionPercent))}%`,
                        transition:
                          isDragging || isTensionDragging || isAutoPulling
                            ? 'none'
                            : 'left 180ms ease-out',
                      }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isAutoPulling || phase === 'detonating'}
                  onClick={() => animatePinPullAndDetonate(pullPx)}
                  className="w-full py-2.5 px-5 rounded-md bg-gradient-to-r from-[#C99422] to-[#DFA72C] hover:from-[#D7A22D] hover:to-[#EAB844] disabled:opacity-75 text-[#1A080D] font-bold text-xs tracking-wide shadow-lg shadow-black/30 transition-all cursor-pointer"
                >
                  {isAutoPulling || phase === 'detonating'
                    ? `Pulling Safety Pin (${tensionPercent}%)...`
                    : 'Pull Safety Pin & Reveal Login'}
                </button>
              </div>
            </motion.section>
          ) : (
            /* ==================== REVEALED LOGIN CARD ==================== */
            <motion.section
              key="login-form-card"
              initial={{ opacity: 0, scale: 0.9, y: 24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
              className={`w-full ${
                loginMode === 'teacher' && staffSubMode === 'add_account'
                  ? 'max-w-2xl'
                  : 'max-w-lg'
              } bg-white text-stone-900 rounded-xl shadow-2xl shadow-black/60 border border-[#C99422]/35 overflow-hidden transition-[max-width] duration-200`}
            >
              {/* Maroon Institutional Header */}
              <div className="bg-[#661224] px-5 sm:px-6 py-4 sm:py-5 text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <img
                    src="/assets/aistudio/BNHS_LOGO_29bb7e4c.jpg"
                    alt={`${schoolName} Seal`}
                    className="w-12 h-12 rounded-full object-cover border-2 border-[#FEFAEE]/45 bg-white shrink-0"
                  />
                  <div className="min-w-0">
                    <h1 className="text-base sm:text-lg font-extrabold tracking-tight leading-tight">
                      SUKOD Portal Sign In
                    </h1>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="text-[11px] sm:text-xs text-[#FBF1D6] truncate">
                        {schoolName} · {schoolYear}
                      </p>
                      {onUpdateSchoolIdentity && (
                        <button
                          type="button"
                          onClick={() => {
                            setSchoolNameDraft(schoolName);
                            setSchoolYearDraft(schoolYear);
                            setEditingSchoolBanner((prev) => !prev);
                          }}
                          title="Edit School Name & School Year"
                          aria-label="Edit School Name and School Year"
                          className="p-0.5 text-[#FBF1D6]/85 hover:text-white rounded hover:bg-white/15 transition-colors shrink-0 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRearm}
                  title="Re-arm grenade lock screen"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#FBF1D6] bg-white/10 hover:bg-white/20 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Re-arm</span>
                </button>
              </div>

              {/* 3-Role Selector ONLY: Super Admin | Teacher | Students */}
              <div className="px-4 sm:px-6 pt-4 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500 text-center">
                  Select Your Account Role
                </p>
                <div className="grid grid-cols-3 gap-1 p-1 bg-stone-100 rounded-lg border border-stone-200">
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMode('super_admin');
                      setStaffSubMode('signin');
                      setStaffEmail('');
                      setStaffPassword('');
                      setStaffError(null);
                      setAddAccountError(null);
                    }}
                    className={`inline-flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 py-2 px-1 sm:px-2 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      loginMode === 'super_admin'
                        ? 'bg-[#661224] text-white shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Super Admin</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMode('teacher');
                      setStaffSubMode('signin');
                      setStaffEmail('');
                      setStaffPassword('');
                      setStaffError(null);
                      setAddAccountError(null);
                    }}
                    className={`inline-flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 py-2 px-1 sm:px-2 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      loginMode === 'teacher'
                        ? 'bg-[#661224] text-white shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Teacher</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoginMode('student');
                      setStudentError(null);
                      setRegStuError(null);
                    }}
                    className={`inline-flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 py-2 px-1 sm:px-2 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      loginMode === 'student'
                        ? 'bg-[#661224] text-white shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    <GraduationCap className="w-3.5 h-3.5 shrink-0" />
                    <span>Students</span>
                  </button>
                </div>
              </div>

              {/* ==================== SUPER ADMIN & TEACHER ROLE TABS ==================== */}
              {(loginMode === 'super_admin' || loginMode === 'teacher') && (
                <div className="p-4 sm:p-6 space-y-4 max-h-[72dvh] sm:max-h-[68vh] overflow-y-auto">
                  {/* Inline Sign In / Add Account Sub-Toggle */}
                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#FAF8F8] border border-stone-200 rounded-md">
                    <button
                      type="button"
                      onClick={() => {
                        setStaffSubMode('signin');
                        setAddAccountError(null);
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 py-2 sm:py-1.5 px-2 sm:px-2.5 text-[11px] sm:text-xs font-semibold rounded transition-colors cursor-pointer ${
                        staffSubMode === 'signin'
                          ? 'bg-[#661224] text-white'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <LogIn className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {loginMode === 'super_admin' ? 'Admin Sign In' : 'Teacher Sign In'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStaffSubMode('add_account');
                        setStaffError(null);
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 py-2 sm:py-1.5 px-2 sm:px-2.5 text-[11px] sm:text-xs font-semibold rounded transition-colors cursor-pointer ${
                        staffSubMode === 'add_account'
                          ? 'bg-[#661224] text-white'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <UserPlus className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {loginMode === 'super_admin'
                          ? 'Add Admin Account'
                          : 'Add Teacher Account'}
                      </span>
                    </button>
                  </div>

                  {staffSubMode === 'signin' ? (
                    <form onSubmit={handleStaffEmailSignIn} className="space-y-4">
                      {staffError && (
                        <div className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{staffError}</span>
                        </div>
                      )}

                      <div className="space-y-3">
                        <div>
                          <label
                            htmlFor="login-staff-email"
                            className="block text-xs font-semibold text-stone-700 mb-1"
                          >
                            {loginMode === 'super_admin'
                              ? 'Super Admin Email Address'
                              : 'Teacher Email Address'}
                          </label>
                          <input
                            id="login-staff-email"
                            type="email"
                            required
                            value={staffEmail}
                            onChange={(e) => {
                              setStaffEmail(e.target.value);
                              setStaffError(null);
                            }}
                            placeholder={
                              loginMode === 'super_admin'
                                ? 'e.g. principal@barobonhs.edu.ph'
                                : 'e.g. elena.reyes@barobonhs.edu.ph'
                            }
                            className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label
                              htmlFor="login-staff-password"
                              className="block text-xs font-semibold text-stone-700"
                            >
                              Password
                            </label>
                            <button
                              type="button"
                              onClick={handleOpenStaffChangePassword}
                              className="text-[11px] font-semibold text-[#661224] hover:underline cursor-pointer"
                            >
                              Change Password
                            </button>
                          </div>
                          <div className="relative">
                            <input
                              id="login-staff-password"
                              type={showStaffPassword ? 'text' : 'password'}
                              required
                              value={staffPassword}
                              onChange={(e) => {
                                setStaffPassword(e.target.value);
                                setStaffError(null);
                              }}
                              placeholder="Enter your password"
                              className="w-full px-3 py-2 pr-9 text-xs border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowStaffPassword((v) => !v)}
                              aria-label={showStaffPassword ? 'Hide password' : 'Show password'}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                            >
                              {showStaffPassword ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Quick-Fill Registered Accounts filtered strictly to the selected Role */}
                      <div className="bg-[#FAF8F8] border border-stone-200 rounded-md p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] font-semibold text-stone-500">
                            {loginMode === 'super_admin'
                              ? 'Select Super Admin / Admin account:'
                              : 'Select registered Teacher account:'}
                          </p>
                          <span className="text-[10px] font-mono text-stone-400">
                            Default PW: bnhs2026
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                          {(loginMode === 'super_admin'
                            ? superAdminAccounts
                            : teacherAccounts
                          ).map((acc) => (
                            <button
                              key={acc.id}
                              type="button"
                              onClick={() => {
                                setStaffEmail(acc.email || '');
                                setStaffPassword(acc.passwordHash ? '' : 'bnhs2026');
                                setStaffError(null);
                              }}
                              className="px-2 py-1 text-[11px] font-medium text-[#661224] bg-white border border-[#661224]/25 rounded hover:bg-[#FDF5F7] cursor-pointer"
                            >
                              {loginMode === 'super_admin'
                                ? acc.name
                                : `${acc.name} (${acc.assignedSubjects[0] || acc.department || 'Teacher'})`}
                            </button>
                          ))}
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={staffSubmitting}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        <LogIn className="w-4 h-4" />
                        {staffSubmitting
                          ? 'Signing in to your account...'
                          : loginMode === 'super_admin'
                          ? 'Sign In as Super Admin'
                          : 'Sign In to Teacher Account'}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleAddAccountSubmit} className="space-y-3.5">
                      {addAccountError && (
                        <div className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{addAccountError}</span>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Full Name
                          </label>
                          <input
                            type="text"
                            required
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            placeholder={
                              loginMode === 'super_admin'
                                ? 'e.g. JUAN D. DELA CRUZ'
                                : 'e.g. Ms. Maria Clara Santos'
                            }
                            className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Email Address
                          </label>
                          <input
                            type="email"
                            required
                            value={newEmail}
                            onChange={(e) => setNewEmail(e.target.value)}
                            placeholder="name@barobonhs.edu.ph"
                            className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                      </div>

                      {loginMode === 'teacher' && (
                        <>
                          {/* Department, SHS Category (auto-reveal), and Grade Level */}
                          <div className="rounded-lg border border-stone-200 bg-[#FAF8F8] p-3.5 space-y-3">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-[#661224]">
                              Department, Subject &amp; Section You Teach
                            </p>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  Department
                                </label>
                                <select
                                  value={newDepartment}
                                  onChange={(e) => {
                                    const nextDept = e.target.value as Department;
                                    setNewDepartment(nextDept);
                                    setNewTeachingGrade(
                                      nextDept === 'SHS' ? 'Grade 11' : 'Grade 7'
                                    );
                                  }}
                                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                                >
                                  <option value="JHS">Junior High School (JHS)</option>
                                  <option value="SHS">Senior High School (SHS)</option>
                                </select>
                              </div>

                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  Grade Level Taught
                                </label>
                                <select
                                  value={newTeachingGrade}
                                  onChange={(e) => setNewTeachingGrade(e.target.value)}
                                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                                >
                                  {(newDepartment === 'SHS'
                                    ? SHS_GRADE_LEVELS
                                    : JHS_GRADE_LEVELS
                                  ).map((gl) => (
                                    <option key={gl} value={gl}>
                                      {gl}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            {newDepartment === 'SHS' && (
                              <div>
                                <label className="block text-xs font-semibold text-[#661224] mb-1">
                                  Subject&apos;s Category (Senior High School)
                                </label>
                                <select
                                  value={newShsCategory}
                                  onChange={(e) =>
                                    setNewShsCategory(
                                      e.target.value as SHSSubjectCategory
                                    )
                                  }
                                  className="w-full px-3 py-2 text-xs bg-[#FEFAEE] border border-[#C99422]/60 rounded-md text-stone-900 font-semibold focus:outline-none focus:border-[#661224]"
                                >
                                  {SHS_SUBJECT_CATEGORIES.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {cat}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            <div>
                              <label className="block text-xs font-semibold text-stone-700 mb-1">
                                Assigned Subject
                              </label>
                              <input
                                type="text"
                                value={newSubjectName}
                                onChange={(e) => setNewSubjectName(e.target.value)}
                                placeholder={
                                  newDepartment === 'SHS'
                                    ? 'e.g. UNDERSTANDING CULTURE, SOCIETY AND POLITICS'
                                    : 'e.g. ENGLISH or MATHEMATICS'
                                }
                                className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                              />

                              {/* Automatic Live Display of Encoded Subject directly below Assigned Subject */}
                              {(liveEncodedSubjectTitle ||
                                teacherAssignments.length > 0) && (
                                <div className="mt-2 rounded-md border border-[#C99422]/45 bg-[#FEFAEE] px-3 py-2 space-y-1.5">
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#7A5107]">
                                    Encoded Subject Display Preview
                                  </p>
                                  {liveEncodedSubjectTitle && (
                                    <div className="text-xs font-extrabold text-[#661224]">
                                      {liveEncodedSubjectTitle}
                                      {newSectionInput.trim() && (
                                        <span className="ml-2 font-semibold text-stone-700">
                                          · Section(s):{' '}
                                          {newSectionInput
                                            .split(/[;,\n]+/)
                                            .map((s) => s.trim().toUpperCase())
                                            .filter(Boolean)
                                            .join(' | ')}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            <div>
                              <label className="block text-xs font-semibold text-stone-700 mb-1">
                                Add Section (Encode Section You Teach)
                              </label>
                              <div className="flex flex-col sm:flex-row gap-2">
                                <input
                                  type="text"
                                  value={newSectionInput}
                                  onChange={(e) => setNewSectionInput(e.target.value)}
                                  placeholder={
                                    newDepartment === 'SHS'
                                      ? 'e.g. 12 HUMSS-A, 12 HUMSS-B (separate multiple sections with comma)'
                                      : 'e.g. Grade 8 Avocado, Grade 8 Apple (separate multiple with comma)'
                                  }
                                  className="flex-1 px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                                />
                                <button
                                  type="button"
                                  onClick={handleQueueTeacherAssignment}
                                  className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold text-[#661224] bg-white border border-[#661224]/35 rounded-md hover:bg-[#FDF5F7] whitespace-nowrap cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  Add Subject &amp; Section
                                </button>
                              </div>
                              <p className="mt-1 text-[10px] text-stone-500">
                                Teaching the same subject across multiple grade levels or sections? Click{' '}
                                <span className="font-semibold text-stone-700">
                                  + Add Subject &amp; Section
                                </span>{' '}
                                or separate sections with commas — each section creates its own separate row in{' '}
                                <span className="font-semibold text-stone-700">
                                  PROFILE OF SUBJECT TEACHERS
                                </span>
                                .
                              </p>
                            </div>

                            {teacherAssignments.length > 0 && (
                              <div className="space-y-1.5 pt-1">
                                <p className="text-[10px] font-bold uppercase tracking-wider text-stone-600">
                                  Queued Rows for Profile of Subject Teachers (
                                  {teacherAssignments.length})
                                </p>
                                <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                                  {teacherAssignments.map((item, idx) => (
                                    <div
                                      key={`${item.subjectHeader}-${item.section}-${idx}`}
                                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white border border-stone-200 rounded text-[11px]"
                                    >
                                      <div className="min-w-0">
                                        <span className="font-bold text-[#661224]">
                                          {formatSubjectDisplayTitle(
                                            item.subjectHeader,
                                            item.department,
                                            item.shsCategory
                                          )}
                                        </span>
                                        <span className="text-stone-500 ml-1.5">
                                          · {item.gradeLevel} ·{' '}
                                          <strong className="text-stone-800">
                                            {item.section}
                                          </strong>
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveQueuedAssignment(idx)}
                                        title="Remove row"
                                        className="p-1 text-stone-400 hover:text-red-600 cursor-pointer shrink-0"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Profile of Subject Teacher Fields */}
                          <div className="rounded-lg border border-stone-200 bg-[#FAF8F8] p-3.5 space-y-3">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-[#661224]">
                              Profile of Subject Teacher (Auto-Populates Official Table)
                            </p>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  Age
                                </label>
                                <input
                                  type="text"
                                  value={newAge}
                                  onChange={(e) => setNewAge(e.target.value)}
                                  placeholder="e.g. 32"
                                  className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  Sex
                                </label>
                                <select
                                  value={newSex}
                                  onChange={(e) =>
                                    setNewSex(e.target.value as 'Male' | 'Female')
                                  }
                                  className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                                >
                                  <option value="Female">Female</option>
                                  <option value="Male">Male</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  Civil Status
                                </label>
                                <select
                                  value={newCivilStatus}
                                  onChange={(e) => setNewCivilStatus(e.target.value)}
                                  className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                                >
                                  {CIVIL_STATUS_OPTIONS.map((cs) => (
                                    <option key={cs} value={cs}>
                                      {cs}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  Educational Attainment
                                </label>
                                <input
                                  type="text"
                                  value={newEducationalAttainment}
                                  onChange={(e) =>
                                    setNewEducationalAttainment(e.target.value)
                                  }
                                  placeholder="e.g. MAED-ELT (CAR) / BSED"
                                  className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  Position
                                </label>
                                <input
                                  type="text"
                                  value={newPosition}
                                  onChange={(e) => setNewPosition(e.target.value)}
                                  placeholder="e.g. Teacher I / Teacher III / Master Teacher I"
                                  className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  IPCRF School Year
                                </label>
                                <input
                                  type="text"
                                  value={newIpcrfSchoolYear}
                                  onChange={(e) =>
                                    setNewIpcrfSchoolYear(e.target.value)
                                  }
                                  placeholder="e.g. SY 2025-2026"
                                  className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                                />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  IPCRF Adjectival Rating in Last Years
                                </label>
                                <select
                                  value={newIpcrfRating}
                                  onChange={(e) => setNewIpcrfRating(e.target.value)}
                                  className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                                >
                                  {IPCRF_RATING_OPTIONS.map((rating) => (
                                    <option key={rating} value={rating}>
                                      {rating}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-stone-200">
                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  Advisory Grade (Optional)
                                </label>
                                <select
                                  value={newAdviserGrade}
                                  onChange={(e) => setNewAdviserGrade(e.target.value)}
                                  className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                                >
                                  <option value="Grade 7">Grade 7</option>
                                  <option value="Grade 8">Grade 8</option>
                                  <option value="Grade 9">Grade 9</option>
                                  <option value="Grade 10">Grade 10</option>
                                  <option value="Grade 11">Grade 11</option>
                                  <option value="Grade 12">Grade 12</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-stone-700 mb-1">
                                  Advisory Section (Optional)
                                </label>
                                <input
                                  type="text"
                                  value={newAdviserSection}
                                  onChange={(e) =>
                                    setNewAdviserSection(e.target.value)
                                  }
                                  placeholder="e.g. SAMPAGUITA"
                                  className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                                />
                              </div>
                            </div>
                          </div>
                        </>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Password
                          </label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder="Min. 6 characters"
                            className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Confirm Password
                          </label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={newConfirmPassword}
                            onChange={(e) => setNewConfirmPassword(e.target.value)}
                            placeholder="Re-enter password"
                            className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={addAccountSubmitting}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        <UserPlus className="w-4 h-4" />
                        {addAccountSubmitting
                          ? 'Creating Account...'
                          : loginMode === 'super_admin'
                          ? 'Create Admin Account & Sign In'
                          : 'Create Teacher Account & Sign In'}
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* ==================== TAB 3: STUDENT LRN LOGIN & REGISTER STUDENT ==================== */}
              {loginMode === 'student' && (
                <div className="p-5 sm:p-6 space-y-4 max-h-[68vh] overflow-y-auto">
                  {/* Student Sub-Menu Toggle: Student Sign In vs Register Student */}
                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#FAF8F8] border border-stone-200 rounded-md">
                    <button
                      type="button"
                      onClick={() => {
                        setStudentSubMode('login');
                        setRegStuError(null);
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                        studentSubMode === 'login'
                          ? 'bg-[#661224] text-white'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <KeyRound className="w-3.5 h-3.5 shrink-0" />
                      <span>Student Sign In</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStudentSubMode('register');
                        setStudentError(null);
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                        studentSubMode === 'register'
                          ? 'bg-[#661224] text-white'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <UserPlus className="w-3.5 h-3.5 shrink-0" />
                      <span>Register Student</span>
                    </button>
                  </div>

                  {studentSubMode === 'login' ? (
                    <form onSubmit={handleStudentSubmit} className="space-y-4">
                      {studentError && (
                        <div className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{studentError}</span>
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            12-Digit LRN
                          </label>
                          <input
                            type="text"
                            required
                            value={lrnInput}
                            onChange={(e) => {
                              setLrnInput(e.target.value);
                              setStudentError(null);
                            }}
                            placeholder="e.g. 132601202601"
                            className="w-full px-3 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-xs font-semibold text-stone-700">
                              Password
                            </label>
                            <button
                              type="button"
                              onClick={handleOpenStudentChangePassword}
                              className="text-[11px] font-semibold text-[#661224] hover:underline cursor-pointer"
                            >
                              Change Password
                            </button>
                          </div>
                          <input
                            type="password"
                            required
                            value={passwordInput}
                            onChange={(e) => {
                              setPasswordInput(e.target.value);
                              setStudentError(null);
                            }}
                            placeholder="Student password"
                            className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                      </div>

                      {students.length > 0 && (
                        <div className="bg-[#FAF8F8] border border-stone-200 rounded-md p-2.5 space-y-1.5">
                          <p className="text-[11px] font-semibold text-stone-500">
                            Quick-fill registered learner:
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {students.slice(0, 3).map((st) => (
                              <button
                                key={st.id}
                                type="button"
                                onClick={() => {
                                  setLrnInput(st.lrn);
                                  setPasswordInput(
                                    isHashedPassword(st.password) ? '' : st.password
                                  );
                                  setStudentError(null);
                                }}
                                className="px-2 py-1 text-[11px] font-mono font-medium text-[#661224] bg-white border border-[#661224]/25 rounded hover:bg-[#FDF5F7] cursor-pointer"
                              >
                                {st.fullName.split(',')[0]} ({st.lrn})
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={studentSubmitting}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        <KeyRound className="w-4 h-4" />
                        {studentSubmitting ? 'Signing In...' : 'Sign In with LRN'}
                      </button>

                      <p className="text-center text-[11px] text-stone-500">
                        New learner at Barobo NHS?{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setStudentSubMode('register');
                            setStudentError(null);
                          }}
                          className="font-semibold text-[#661224] hover:underline cursor-pointer"
                        >
                          Register Student under Section &amp; Year Level
                        </button>
                      </p>
                    </form>
                  ) : (
                    /* ==================== REGISTER STUDENT UNDER SECTION & YEAR LEVEL ==================== */
                    <form onSubmit={handleStudentRegisterSubmit} className="space-y-3.5">
                      {regStuError && (
                        <div className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{regStuError}</span>
                        </div>
                      )}

                      {/* Section & Year Level Placement Box */}
                      <div className="bg-[#FDF5F7] border border-[#661224]/20 rounded-lg p-3 space-y-2.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-[#661224]">
                          Section &amp; Year Level
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                              Department
                            </label>
                            <select
                              value={regStuDept}
                              onChange={(e) => {
                                const next = e.target.value as Department;
                                setRegStuDept(next);
                                setRegStuGradeLevel(next === 'SHS' ? 'Grade 11' : 'Grade 7');
                                setRegStuSection('');
                              }}
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                            >
                              <option value="JHS">Junior High School (JHS)</option>
                              <option value="SHS">Senior High School (SHS)</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                              Year / Grade Level
                            </label>
                            <select
                              value={regStuGradeLevel}
                              onChange={(e) => {
                                setRegStuGradeLevel(e.target.value);
                                setRegStuSection('');
                              }}
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                            >
                              {(regStuDept === 'SHS'
                                ? SHS_GRADE_LEVELS
                                : JHS_GRADE_LEVELS
                              ).map((gl) => (
                                <option key={gl} value={gl}>
                                  {gl}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div
                          className={`grid grid-cols-1 ${
                            regStuDept === 'SHS' ? 'sm:grid-cols-2' : ''
                          } gap-2.5`}
                        >
                          {regStuDept === 'SHS' && (
                            <div>
                              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                                SHS Strand
                              </label>
                              <select
                                value={regStuStrand}
                                onChange={(e) => setRegStuStrand(e.target.value)}
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                              >
                                {SHS_STRAND_OPTIONS.map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div>
                            <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                              Section
                            </label>
                            <input
                              type="text"
                              required
                              maxLength={80}
                              value={regStuSection}
                              onChange={(e) => setRegStuSection(e.target.value)}
                              placeholder={
                                regStuDept === 'SHS'
                                  ? 'e.g. 11 HUMSS-A'
                                  : 'e.g. 7 CAPUYAN'
                              }
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-900 uppercase focus:outline-none focus:border-[#661224]"
                            />
                          </div>
                        </div>

                        {sectionsForSelectedGrade.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 pt-0.5">
                            <span className="text-[10px] font-medium text-stone-500 mr-1">
                              Sections in {regStuGradeLevel}:
                            </span>
                            {sectionsForSelectedGrade.slice(0, 6).map((sec) => (
                              <button
                                key={sec}
                                type="button"
                                onClick={() => setRegStuSection(sec)}
                                className={`px-2 py-0.5 text-[10px] font-semibold rounded border transition-colors cursor-pointer ${
                                  regStuSection.trim().toUpperCase() === sec.toUpperCase()
                                    ? 'bg-[#661224] text-white border-[#661224]'
                                    : 'bg-white text-[#661224] border-[#661224]/25 hover:bg-[#F8E8EC]'
                                }`}
                              >
                                {sec}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Learner Identity Fields */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            12-Digit LRN
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={24}
                            value={regStuLrn}
                            onChange={(e) => setRegStuLrn(e.target.value)}
                            placeholder="e.g. 132601202699"
                            className="w-full px-3 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Sex
                          </label>
                          <select
                            value={regStuSex}
                            onChange={(e) =>
                              setRegStuSex(e.target.value as 'Male' | 'Female')
                            }
                            className="w-full px-3 py-2 text-xs bg-[#FAF8F8] border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                          >
                            <option value="Male">Male</option>
                            <option value="Female">Female</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Full Name (Last, First M.)
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={140}
                            value={regStuFullName}
                            onChange={(e) => setRegStuFullName(e.target.value)}
                            placeholder="e.g. Dela Cruz, Juan M."
                            className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Email Address (Optional)
                          </label>
                          <input
                            type="email"
                            maxLength={200}
                            value={regStuEmail}
                            onChange={(e) => setRegStuEmail(e.target.value)}
                            placeholder="student@email.com"
                            className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                      </div>

                      {/* Password Fields */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Password
                          </label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={regStuPassword}
                            onChange={(e) => setRegStuPassword(e.target.value)}
                            placeholder="Min. 6 characters"
                            className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-stone-700 mb-1">
                            Confirm Password
                          </label>
                          <input
                            type="password"
                            required
                            minLength={6}
                            value={regStuConfirmPassword}
                            onChange={(e) => setRegStuConfirmPassword(e.target.value)}
                            placeholder="Re-enter password"
                            className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={regStuSubmitting}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        <UserPlus className="w-4 h-4" />
                        {regStuSubmitting
                          ? 'Registering Student Account...'
                          : 'Register Student Account & Sign In'}
                      </button>
                    </form>
                  )}
                </div>
              )}
            </motion.section>
          )}
        </AnimatePresence>
      </main>

      {/* Subtle Footer */}
      <footer className="relative z-20 px-4 py-3 text-center text-[11px] text-stone-400/80">
        {schoolName} · SUKOD (Student Understanding, Knowledge, Outcomes, and Data) Assessment and Academic Performance Monitoring Tool Developed by: Bless T. Tajale
      </footer>

      {/* Change Password Modal accessible directly from Login Form */}
      {changePwTarget && (
        <ChangePasswordModal
          isOpen={true}
          onClose={() => setChangePwTarget(null)}
          accountName={
            changePwTarget.kind === 'staff'
              ? changePwTarget.account.name
              : changePwTarget.student.fullName
          }
          roleLabel={
            changePwTarget.kind === 'staff'
              ? changePwTarget.account.role === 'super_admin'
                ? 'Super Admin'
                : 'Teacher / Adviser'
              : `Student · LRN ${changePwTarget.student.lrn}`
          }
          defaultEmail={
            changePwTarget.kind === 'staff'
              ? changePwTarget.account.email || ''
              : changePwTarget.student.email || ''
          }
          existingPasswordHash={
            changePwTarget.kind === 'staff'
              ? changePwTarget.account.passwordHash
              : isHashedPassword(changePwTarget.student.password)
              ? changePwTarget.student.password
              : undefined
          }
          existingPlainPassword={
            changePwTarget.kind === 'student' &&
            !isHashedPassword(changePwTarget.student.password)
              ? changePwTarget.student.password
              : undefined
          }
          showDefaultPasswordHint={
            changePwTarget.kind === 'staff' && !changePwTarget.account.passwordHash
          }
          onPasswordUpdated={(res) => {
            if (changePwTarget.kind === 'staff') {
              onUpdateAccountPassword(changePwTarget.account.id, {
                email: res.email,
                passwordHash: res.newPasswordHash,
                passwordUpdatedAt: res.passwordUpdatedAt,
                emailMessage: res.emailMessage,
              });
              setStaffEmail(res.email);
              setStaffPassword('');
            } else {
              onUpdateStudentPassword(changePwTarget.student.id, {
                email: res.email,
                passwordHash: res.newPasswordHash,
                emailMessage: res.emailMessage,
              });
              setPasswordInput('');
            }
          }}
        />
      )}
    </div>
  );
};
