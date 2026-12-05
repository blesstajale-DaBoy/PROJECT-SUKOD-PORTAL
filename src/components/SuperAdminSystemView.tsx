import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  DatabaseBackup,
  Download,
  GitBranch,
  Globe,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  CIVIL_STATUS_OPTIONS,
  Department,
  ExamActivityLog,
  ExamScheduleConfig,
  IPCRF_RATING_OPTIONS,
  JHS_GRADE_LEVELS,
  RetakeRequest,
  SectionAssessment,
  SHS_GRADE_LEVELS,
  SHS_STRAND_OPTIONS,
  SHS_SUBJECT_CATEGORIES,
  SHSSubjectCategory,
  StudentRecord,
  SubjectExamPackage,
  TeacherProfile,
  TermOption,
  UserAccount,
} from '../types/assessment';
import { formatSubjectDisplayTitle } from '../utils/calculations';
import { hashPortalPassword } from '../utils/passwordAuth';
import {
  AutoCloudSyncCard,
  AutoCloudSyncSharedProps,
} from './AutoCloudSyncControl';
import { TeacherInitialAssignment } from './GrenadeLoginScreen';

function buildTeacherSubjectHeader(
  rawSubject: string,
  gradeLevel: string,
  department: Department
): string {
  const cleanSubject = rawSubject
    .trim()
    .replace(
      /^(SUBJECT|CORE\s+SUBJECTS?|APPLIED|SPECIALIZED|ACADEMIC\s+ELECTIVE\s+CLUSTERS|TECH\s*PRO(?:\s*\(TECHNICAL-PROFESSIONAL\))?\s+ELECTIVE\s+CLUSTERS)\s*:\s*/i,
      ''
    )
    .trim()
    .toUpperCase();
  if (!cleanSubject) return '';
  const gradeNum =
    gradeLevel.replace(/\D/g, '') || (department === 'SHS' ? '11' : '7');
  return new RegExp(`\\b${gradeNum}\\b`).test(cleanSubject)
    ? cleanSubject
    : `${cleanSubject} - ${gradeNum}`;
}

export interface PortalBackupPayload {
  version: string;
  exportedAt: string;
  schoolName?: string;
  schoolYear: string;
  accounts: UserAccount[];
  students: StudentRecord[];
  assessments: SectionAssessment[];
  examPackages: SubjectExamPackage[];
  schedules: ExamScheduleConfig[];
  activityLogs: ExamActivityLog[];
  retakeRequests: RetakeRequest[];
}

interface SuperAdminSystemViewProps {
  schoolName?: string;
  schoolYear: string;
  onChangeSchoolIdentity?: (schoolName: string, schoolYear: string) => void;
  onChangeSchoolYear: (sy: string) => void;
  selectedTerm: TermOption;
  onChangeTerm: (term: TermOption) => void;
  accounts: UserAccount[];
  onAddTeacherAccount: (account: UserAccount) => void;
  onUpdateTeacherAccount?: (
    account: UserAccount,
    newAssignments?: TeacherInitialAssignment[]
  ) => void;
  onDeleteTeacherAccount: (accountId: string) => void;
  backupData: Omit<PortalBackupPayload, 'version' | 'exportedAt'>;
  onRestoreBackup: (payload: PortalBackupPayload) => void;
  autoCloudSync?: AutoCloudSyncSharedProps;
}

export const SuperAdminSystemView: React.FC<SuperAdminSystemViewProps> = ({
  schoolName = 'Barobo National High School',
  schoolYear,
  onChangeSchoolIdentity,
  onChangeSchoolYear,
  selectedTerm,
  onChangeTerm,
  accounts,
  onAddTeacherAccount,
  onUpdateTeacherAccount,
  onDeleteTeacherAccount,
  backupData,
  onRestoreBackup,
  autoCloudSync,
}) => {
  const [accountRole, setAccountRole] = useState<'teacher' | 'super_admin'>('teacher');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [position, setPosition] = useState('Teacher I');
  const [department, setDepartment] = useState<Department>('JHS');
  const [subjectsInput, setSubjectsInput] = useState('ENGLISH - 7');
  const [isAdviser, setIsAdviser] = useState(true);
  const [adviserGradeLevel, setAdviserGradeLevel] = useState<string>('Grade 7');
  const [adviserStrand, setAdviserStrand] = useState<string>('HUMSS 1');
  const [adviserSection, setAdviserSection] = useState('');
  const [schoolNameDraft, setSchoolNameDraft] = useState(schoolName);
  const [syDraft, setSyDraft] = useState(schoolYear);

  useEffect(() => {
    setSchoolNameDraft(schoolName);
  }, [schoolName]);

  useEffect(() => {
    setSyDraft(schoolYear);
  }, [schoolYear]);

  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Edit Account Modal State (Super Admin & Teacher/Adviser accounts — Teacher modal matches Add Teacher Account Modal)
  const [editingAccount, setEditingAccount] = useState<UserAccount | null>(null);
  const [editModalError, setEditModalError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editDepartment, setEditDepartment] = useState<Department>('JHS');
  const [editTeachingGrade, setEditTeachingGrade] = useState<string>('Grade 7');
  const [editShsCategory, setEditShsCategory] = useState<SHSSubjectCategory>('Core Subject');
  const [editSubjectName, setEditSubjectName] = useState('');
  const [editSectionInput, setEditSectionInput] = useState('');
  const [editTeacherAssignments, setEditTeacherAssignments] = useState<TeacherInitialAssignment[]>([]);
  const [editAge, setEditAge] = useState('');
  const [editSex, setEditSex] = useState<'Male' | 'Female'>('Female');
  const [editCivilStatus, setEditCivilStatus] = useState('Single');
  const [editEducationalAttainment, setEditEducationalAttainment] = useState('');
  const [editPosition, setEditPosition] = useState('');
  const [editIpcrfSchoolYear, setEditIpcrfSchoolYear] = useState('SY 2025-2026');
  const [editIpcrfRating, setEditIpcrfRating] = useState('Very Satisfactory');
  const [editAdviserGradeLevel, setEditAdviserGradeLevel] = useState<string>('Grade 7');
  const [editAdviserSection, setEditAdviserSection] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editConfirmPassword, setEditConfirmPassword] = useState('');

  const restoreInputRef = useRef<HTMLInputElement>(null);

  const adminAccounts = accounts.filter((a) => a.role === 'super_admin');
  const teacherAccounts = accounts.filter((a) => a.role === 'teacher');

  const openEditAccountModal = (acc: UserAccount) => {
    setEditingAccount(acc);
    setEditModalError(null);
    setEditSaving(false);
    setEditName(acc.name);
    setEditEmail(acc.email || '');
    setEditTitle(acc.title || '');
    const dept: Department = acc.department || 'JHS';
    setEditDepartment(dept);

    // Pre-populate queued rows from existing section assessments owned by this teacher
    const existingRows = backupData.assessments.filter((r) => r.teacherId === acc.id);
    const dedupAssignments: TeacherInitialAssignment[] = [];
    for (const r of existingRows) {
      const exists = dedupAssignments.some(
        (item) =>
          item.subjectHeader === r.subjectHeader &&
          item.gradeLevel === r.gradeLevel &&
          item.section.toUpperCase() === r.section.toUpperCase()
      );
      if (!exists) {
        dedupAssignments.push({
          department: r.department || dept,
          shsCategory: (r.department || dept) === 'SHS' ? r.shsCategory || 'Core Subject' : undefined,
          gradeLevel: r.gradeLevel,
          subject: r.subject.toUpperCase(),
          subjectHeader: r.subjectHeader,
          section: r.section.toUpperCase(),
        });
      }
    }

    // If teacher has assignedSubjects not yet represented by section rows, add a fallback entry or prefill subject input
    const firstMetaKey = acc.assignedSubjects[0];
    const firstMeta = firstMetaKey && acc.subjectMeta ? acc.subjectMeta[firstMetaKey] : undefined;
    const defaultGrade =
      firstMeta?.gradeLevel ||
      dedupAssignments[0]?.gradeLevel ||
      acc.adviserGradeLevel ||
      (dept === 'SHS' ? 'Grade 11' : 'Grade 7');
    setEditTeachingGrade(defaultGrade);
    setEditShsCategory(
      firstMeta?.shsCategory || dedupAssignments[0]?.shsCategory || 'Core Subject'
    );
    setEditTeacherAssignments(dedupAssignments);
    setEditSubjectName(
      dedupAssignments.length === 0 && acc.assignedSubjects.length > 0
        ? acc.assignedSubjects[0].replace(/\s*-\s*\d+\s*$/, '')
        : ''
    );
    setEditSectionInput('');

    // Profile of Subject Teacher fields
    const existingProfile = acc.profile || existingRows[0]?.teacherProfile;
    setEditAge(existingProfile?.age || '');
    setEditSex(existingProfile?.sex === 'Male' ? 'Male' : 'Female');
    setEditCivilStatus(existingProfile?.civilStatus || 'Single');
    setEditEducationalAttainment(existingProfile?.educationalAttainment || '');
    setEditPosition(existingProfile?.position || '');
    setEditIpcrfSchoolYear(existingProfile?.ipcrfSchoolYear || 'SY 2025-2026');
    setEditIpcrfRating(existingProfile?.ipcrfRating || 'Very Satisfactory');
    setEditAdviserGradeLevel(
      acc.adviserGradeLevel || (dept === 'SHS' ? 'Grade 11' : 'Grade 7')
    );
    setEditAdviserSection(acc.adviserSection || '');
    setEditPassword('');
    setEditConfirmPassword('');
  };

  const buildEditDraftAssignments = (): TeacherInitialAssignment[] => {
    const cleanSubject = editSubjectName.trim();
    const header = buildTeacherSubjectHeader(
      cleanSubject,
      editTeachingGrade,
      editDepartment
    );
    if (!header) return [];
    const parsedSections = editSectionInput
      .split(/[;,\n]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (parsedSections.length === 0) return [];
    return parsedSections.map((sec) => ({
      department: editDepartment,
      shsCategory: editDepartment === 'SHS' ? editShsCategory : undefined,
      gradeLevel: editTeachingGrade,
      subject: cleanSubject.toUpperCase(),
      subjectHeader: header,
      section: sec,
    }));
  };

  const handleQueueEditTeacherAssignment = () => {
    setEditModalError(null);
    const cleanSubject = editSubjectName.trim();
    if (!cleanSubject) {
      setEditModalError(
        'Please encode the Assigned Subject first before adding a Subject & Section row.'
      );
      return;
    }
    const draftRows = buildEditDraftAssignments();
    if (draftRows.length === 0) {
      setEditModalError(
        'Please encode at least one Section you teach (e.g., Grade 8 Avocado or 12 STEM-A).'
      );
      return;
    }

    setEditTeacherAssignments((prev) => {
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
    setEditSectionInput('');
  };

  const handleRemoveEditQueuedAssignment = (idx: number) => {
    setEditTeacherAssignments((prev) => prev.filter((_, i) => i !== idx));
  };

  const liveEditEncodedSubjectHeader = useMemo(
    () =>
      buildTeacherSubjectHeader(
        editSubjectName,
        editTeachingGrade,
        editDepartment
      ),
    [editSubjectName, editTeachingGrade, editDepartment]
  );

  const liveEditEncodedSubjectTitle = useMemo(() => {
    if (!liveEditEncodedSubjectHeader) return '';
    return formatSubjectDisplayTitle(
      liveEditEncodedSubjectHeader,
      editDepartment,
      editDepartment === 'SHS' ? editShsCategory : undefined
    );
  }, [liveEditEncodedSubjectHeader, editDepartment, editShsCategory]);

  const handleSaveEditedAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAccount || !onUpdateTeacherAccount) return;
    setStatusMessage(null);
    setEditModalError(null);

    const cleanName = editName.trim();
    const cleanEmail = editEmail.trim().toLowerCase();
    if (!cleanName) {
      setEditModalError('Please enter the full name.');
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setEditModalError('Please enter a valid email address.');
      return;
    }
    if (editPassword.trim() || editConfirmPassword.trim()) {
      if (editPassword.trim().length < 6) {
        setEditModalError('New password must be at least 6 characters long.');
        return;
      }
      if (editPassword !== editConfirmPassword) {
        setEditModalError('Password and confirm password do not match.');
        return;
      }
    }

    setEditSaving(true);
    try {
      let nextPasswordHash = editingAccount.passwordHash;
      let nextPasswordUpdatedAt = editingAccount.passwordUpdatedAt;
      if (editPassword.trim().length >= 6) {
        const hashed = await hashPortalPassword(editPassword);
        nextPasswordHash = hashed.passwordHash;
        nextPasswordUpdatedAt = hashed.passwordUpdatedAt || new Date().toISOString();
      }

      if (editingAccount.role === 'super_admin') {
        const updatedAdmin: UserAccount = {
          ...editingAccount,
          name: cleanName.toUpperCase(),
          title: editTitle.trim() || editingAccount.title || 'Admin · School Administrator',
          email: cleanEmail || undefined,
          passwordHash: nextPasswordHash,
          passwordUpdatedAt: nextPasswordUpdatedAt,
        };
        onUpdateTeacherAccount(updatedAdmin);
        setEditingAccount(null);
        setStatusMessage({
          type: 'success',
          text: `Updated Admin account for ${updatedAdmin.name}.`,
        });
        return;
      }

      // Combine queued rows + any currently typed Subject & Section draft
      const combinedAssignments: TeacherInitialAssignment[] = [...editTeacherAssignments];
      const draftRows = buildEditDraftAssignments();
      for (const row of draftRows) {
        const exists = combinedAssignments.some(
          (item) =>
            item.subjectHeader === row.subjectHeader &&
            item.gradeLevel === row.gradeLevel &&
            item.section.toUpperCase() === row.section.toUpperCase()
        );
        if (!exists) {
          combinedAssignments.push(row);
        }
      }

      let parsedSubjects: string[] = Array.from(
        new Set(combinedAssignments.map((item) => item.subjectHeader))
      );

      // If teacher typed an Assigned Subject without sections (and has no queued rows), still honor it
      if (parsedSubjects.length === 0 && liveEditEncodedSubjectHeader) {
        parsedSubjects = [liveEditEncodedSubjectHeader];
      }
      if (parsedSubjects.length === 0) {
        parsedSubjects = editingAccount.assignedSubjects.length > 0
          ? editingAccount.assignedSubjects
          : [];
      }

      if (parsedSubjects.length === 0) {
        setEditModalError(
          'Please encode an Assigned Subject and at least one Section (or keep an existing subject).'
        );
        return;
      }

      const teacherProfile: TeacherProfile = {
        name: cleanName,
        age: editAge.trim(),
        sex: editSex,
        civilStatus: editCivilStatus || 'Single',
        educationalAttainment: editEducationalAttainment.trim(),
        position: editPosition.trim(),
        ipcrfSchoolYear: editIpcrfSchoolYear.trim() || 'SY 2025-2026',
        ipcrfRating: editIpcrfRating || 'Very Satisfactory',
      };

      const nextSubjectMeta: UserAccount['subjectMeta'] = {
        ...(editingAccount.subjectMeta || {}),
        ...Object.fromEntries(
          combinedAssignments.map((item) => [
            item.subjectHeader,
            {
              department: item.department,
              gradeLevel: item.gradeLevel,
              shsCategory: item.department === 'SHS' ? item.shsCategory : undefined,
              schoolYear,
            },
          ])
        ),
      };

      if (liveEditEncodedSubjectHeader && !nextSubjectMeta[liveEditEncodedSubjectHeader]) {
        nextSubjectMeta[liveEditEncodedSubjectHeader] = {
          department: editDepartment,
          gradeLevel: editTeachingGrade,
          shsCategory: editDepartment === 'SHS' ? editShsCategory : undefined,
          schoolYear,
        };
      }

      const cleanAdviserSection = editAdviserSection.trim()
        ? editAdviserSection.trim().toUpperCase()
        : undefined;

      const updatedTeacher: UserAccount = {
        ...editingAccount,
        name: cleanName,
        department: editDepartment,
        title: `${editDepartment} Subject Teacher${
          cleanAdviserSection ? ` & ${editAdviserGradeLevel} Adviser` : ''
        }`,
        email: cleanEmail || undefined,
        assignedSubjects: parsedSubjects.slice(0, 40),
        subjectMeta: nextSubjectMeta,
        profile: teacherProfile,
        adviserGradeLevel: cleanAdviserSection ? editAdviserGradeLevel : undefined,
        adviserSection: cleanAdviserSection,
        adviserStrand:
          cleanAdviserSection && editDepartment === 'SHS'
            ? editingAccount.adviserStrand
            : undefined,
        passwordHash: nextPasswordHash,
        passwordUpdatedAt: nextPasswordUpdatedAt,
      };

      onUpdateTeacherAccount(
        updatedTeacher,
        combinedAssignments.length > 0 ? combinedAssignments : undefined
      );
      setEditingAccount(null);
      setStatusMessage({
        type: 'success',
        text: `Updated Teacher account for ${cleanName}.`,
      });
    } catch (err) {
      setEditModalError(
        err instanceof Error
          ? err.message
          : 'Unable to update account right now. Please try again.'
      );
    } finally {
      setEditSaving(false);
    }
  };

  const handleCreateTeacher = (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    const trimmedName = name.trim().toUpperCase();

    if (accountRole === 'super_admin') {
      if (!trimmedName) {
        setStatusMessage({
          type: 'error',
          text: 'Enter the full name for the new Admin account.',
        });
        return;
      }

      const newAdmin: UserAccount = {
        id: `admin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: trimmedName,
        role: 'super_admin',
        title: position.trim()
          ? `Admin · ${position.trim()}`
          : 'Admin · School Administrator',
        assignedSubjects: ['ALL'],
        email: email.trim() || undefined,
      };

      onAddTeacherAccount(newAdmin);
      setName('');
      setEmail('');
      setPosition('Teacher I');
      setStatusMessage({
        type: 'success',
        text: `Created additional Admin account for ${trimmedName}.`,
      });
      return;
    }

    const assignedSubjects = subjectsInput
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    if (!trimmedName || assignedSubjects.length === 0) {
      setStatusMessage({
        type: 'error',
        text: 'Enter the teacher full name and at least one assigned subject (e.g., ENGLISH - 7).',
      });
      return;
    }

    const newAcc: UserAccount = {
      id: `teacher-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmedName,
      role: 'teacher',
      title: isAdviser && adviserSection.trim()
        ? `${position} · Adviser (${adviserSection.trim().toUpperCase()})`
        : `${position} · ${department} Subject Teacher`,
      department,
      assignedSubjects,
      email: email.trim() || undefined,
      adviserSection: isAdviser && adviserSection.trim() ? adviserSection.trim().toUpperCase() : undefined,
      adviserGradeLevel: isAdviser ? adviserGradeLevel : undefined,
      adviserStrand: isAdviser && department === 'SHS' ? adviserStrand : undefined,
      profile: {
        name: trimmedName,
        age: '',
        sex: '',
        civilStatus: 'Single',
        educationalAttainment: '',
        position,
        ipcrfSchoolYear: 'SY 2025-2026',
        ipcrfRating: 'Very Satisfactory',
      },
    };

    onAddTeacherAccount(newAcc);
    setName('');
    setEmail('');
    setAdviserSection('');
    setStatusMessage({
      type: 'success',
      text: `Created Teacher account for ${trimmedName}. They can now sign in with their email address.`,
    });
  };

  const handleSaveSchoolYear = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedName = schoolNameDraft.trim();
    const cleanedSy = syDraft.trim();
    if (!cleanedSy) return;
    if (onChangeSchoolIdentity && cleanedName) {
      onChangeSchoolIdentity(cleanedName, cleanedSy);
    } else {
      onChangeSchoolYear(cleanedSy);
    }
    setStatusMessage({
      type: 'success',
      text: `Updated school header to ${cleanedName || schoolName} · ${cleanedSy} (${selectedTerm}).`,
    });
  };

  const handleDownloadBackup = () => {
    const payload: PortalBackupPayload = {
      version: 'sukod-portal-v3',
      exportedAt: new Date().toISOString(),
      ...backupData,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `SUKOD_Portal_Backup_${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setStatusMessage({
      type: 'success',
      text: `Exported complete system backup (SUKOD_Portal_Backup_${dateStamp}.json).`,
    });
  };

  const handleRestoreFile = async (file: File) => {
    setStatusMessage(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<PortalBackupPayload>;
      if (
        !parsed ||
        !Array.isArray(parsed.accounts) ||
        !Array.isArray(parsed.assessments) ||
        !Array.isArray(parsed.students)
      ) {
        throw new Error(
          'Invalid backup file. Please upload a JSON file exported from SUKOD Portal.'
        );
      }

      onRestoreBackup({
        version: parsed.version || 'sukod-portal-v3',
        exportedAt: parsed.exportedAt || new Date().toISOString(),
        schoolYear: parsed.schoolYear || schoolYear,
        accounts: parsed.accounts,
        students: parsed.students,
        assessments: parsed.assessments,
        examPackages: Array.isArray(parsed.examPackages) ? parsed.examPackages : [],
        schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
        activityLogs: Array.isArray(parsed.activityLogs) ? parsed.activityLogs : [],
        retakeRequests: Array.isArray(parsed.retakeRequests) ? parsed.retakeRequests : [],
      });

      setStatusMessage({
        type: 'success',
        text: `Restored backup (${parsed.accounts.length} accounts, ${parsed.students.length} students, ${parsed.assessments.length} section assessments).`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to parse backup JSON.',
      });
    }
  };

  const gradeOptions = department === 'SHS' ? SHS_GRADE_LEVELS : JHS_GRADE_LEVELS;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-stone-900 tracking-tight">
          Super Admin — Teacher Accounts, School Year &amp; System Backup
        </h1>
        <p className="mt-1 text-xs text-stone-500">
          Create and manage Teacher / Class Adviser accounts, configure the active School Year and Term (Term 1–3), and back up or restore all Barobo NHS portal data.
        </p>
      </div>

      {statusMessage && (
        <div
          className={`flex items-start gap-2 px-4 py-3 rounded-md text-xs border ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="font-medium">{statusMessage.text}</span>
        </div>
      )}

      {/* ==================== SCHOOL YEAR / TERM + BACKUP & RESTORE ==================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* School Year & Examination Terms */}
        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#661224]" />
            <h2 className="text-sm font-bold text-stone-900">
              School Header, School Year &amp; Active Term
            </h2>
          </div>
          <form onSubmit={handleSaveSchoolYear} className="p-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                School Name
              </label>
              <input
                type="text"
                value={schoolNameDraft}
                onChange={(e) => setSchoolNameDraft(e.target.value)}
                placeholder="Barobo National High School"
                className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  School Year
                </label>
                <input
                  type="text"
                  value={syDraft}
                  onChange={(e) => setSyDraft(e.target.value)}
                  placeholder="SY 2026–2027"
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Active Examination Term
                </label>
                <select
                  value={selectedTerm}
                  onChange={(e) => onChangeTerm(e.target.value as TermOption)}
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                >
                  <option value="Term 1">Term 1</option>
                  <option value="Term 2">Term 2</option>
                  <option value="Term 3">Term 3</option>
                </select>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-stone-100">
              <span className="text-[11px] text-stone-500">
                Examination structure: 3 Terms (Term 1, Term 2, Term 3)
              </span>
              <button
                type="submit"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 sm:py-1.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Save School &amp; Period
              </button>
            </div>
          </form>
        </div>

        {/* Backup & Restore System Data */}
        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex items-center gap-2">
            <DatabaseBackup className="w-4 h-4 text-[#661224]" />
            <h2 className="text-sm font-bold text-stone-900">
              System Data Backup &amp; Restore
            </h2>
          </div>
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-3 gap-2 text-center bg-[#FAF8F8] border border-stone-200 rounded-md p-3">
              <div>
                <p className="text-[11px] text-stone-500">Teachers</p>
                <p className="text-sm font-bold font-mono tabular-nums text-[#661224]">
                  {teacherAccounts.length}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-stone-500">Students</p>
                <p className="text-sm font-bold font-mono tabular-nums text-stone-900">
                  {backupData.students.length}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-stone-500">Records / Logs</p>
                <p className="text-sm font-bold font-mono tabular-nums text-stone-900">
                  {backupData.assessments.length} / {backupData.activityLogs.length}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5">
              <button
                type="button"
                onClick={handleDownloadBackup}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download Full Backup (.json)
              </button>
              <input
                ref={restoreInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleRestoreFile(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => restoreInputRef.current?.click()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[#661224]" />
                Restore from Backup (.json)
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ==================== AUTO CLOUD SYNC (REAL-TIME FIRESTORE) ==================== */}
      {autoCloudSync && <AutoCloudSyncCard {...autoCloudSync} />}

      {/* ==================== SUKOD SYSTEM INFORMATION (ADMIN DEPLOYMENT VERSION VERIFICATION) ==================== */}
      {(() => {
        const meta =
          typeof __SUKOD_DEPLOY_META__ !== 'undefined'
            ? __SUKOD_DEPLOY_META__
            : {
                appName: 'PROJECT SUKOD',
                hosting: 'Google AI Studio',
                environment: 'Development',
                branch: 'main',
                commitSha: 'local-preview',
                builtAt: '',
              };
        const currentHost =
          typeof window !== 'undefined' ? window.location.hostname : '';
        const detectedHosting = currentHost.includes('vercel.app')
          ? 'Vercel'
          : currentHost.includes('run.app')
          ? 'Google AI Studio / Cloud Run'
          : meta.hosting;
        const formattedBuiltAt = meta.builtAt
          ? new Date(meta.builtAt).toLocaleString('en-US', {
              dateStyle: 'medium',
              timeStyle: 'short',
            })
          : 'Current Build';
        const firestoreDbId =
          (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
          'default';

        return (
          <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-[#661224]" />
                <h2 className="text-sm font-bold text-stone-900">
                  SUKOD System Information &amp; Deployment Version
                </h2>
              </div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#661224]">
                <GitBranch className="w-3.5 h-3.5" />
                {meta.environment} · {meta.branch}
              </span>
            </div>
            <div className="p-4 sm:p-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                  Application
                </p>
                <p className="mt-0.5 font-bold text-[#661224] truncate">
                  {meta.appName}
                </p>
              </div>
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                  Hosting
                </p>
                <p className="mt-0.5 font-semibold text-stone-900 truncate">
                  {detectedHosting}
                </p>
              </div>
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                  Branch
                </p>
                <p className="mt-0.5 font-mono font-semibold text-stone-900 truncate">
                  {meta.branch}
                </p>
              </div>
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                  Build Version
                </p>
                <p className="mt-0.5 font-mono font-bold text-[#93640C] truncate">
                  {meta.commitSha}
                </p>
              </div>
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                  Built At
                </p>
                <p className="mt-0.5 font-medium text-stone-800 truncate">
                  {formattedBuiltAt}
                </p>
              </div>
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                  Firebase DB
                </p>
                <p
                  className="mt-0.5 font-mono text-[11px] font-semibold text-stone-800 truncate"
                  title={`${firebaseConfig.projectId} / ${firestoreDbId}`}
                >
                  {firebaseConfig.projectId}
                </p>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ==================== CREATE & MANAGE TEACHER ACCOUNTS ==================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Create Teacher Account Form */}
        <form
          onSubmit={handleCreateTeacher}
          className="lg:col-span-5 bg-white border border-stone-200 rounded-lg overflow-hidden"
        >
          <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#661224]" />
            <h2 className="text-sm font-bold text-stone-900">
              Create Admin or Teacher Account
            </h2>
          </div>

          <div className="p-5 space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Account Role *
              </label>
              <select
                value={accountRole}
                onChange={(e) => {
                  const nextRole = e.target.value as 'teacher' | 'super_admin';
                  setAccountRole(nextRole);
                  setPosition(
                    nextRole === 'super_admin' ? 'Assistant Principal / Admin' : 'Teacher I'
                  );
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
              >
                <option value="teacher">Teacher / Class Adviser</option>
                <option value="super_admin">Additional Admin / Super Admin</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  accountRole === 'super_admin'
                    ? 'e.g. RICO JAN C. GOMEZ'
                    : 'e.g. JUAN A. DELA CRUZ'
                }
                className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="account@barobonhs.edu.ph"
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Position / Designation
                </label>
                <input
                  type="text"
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                  placeholder={
                    accountRole === 'super_admin'
                      ? 'School Principal / Head Teacher'
                      : 'Teacher III / Master Teacher I'
                  }
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
            </div>

            {accountRole === 'teacher' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">
                      Department
                    </label>
                    <select
                      value={department}
                      onChange={(e) => {
                        const dep = e.target.value as Department;
                        setDepartment(dep);
                        setAdviserGradeLevel(dep === 'SHS' ? 'Grade 11' : 'Grade 7');
                      }}
                      className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                    >
                      <option value="JHS">JHS (Junior High School)</option>
                      <option value="SHS">SHS (Senior High School)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">
                      Assigned Subjects (comma-separated) *
                    </label>
                    <input
                      type="text"
                      required
                      value={subjectsInput}
                      onChange={(e) => setSubjectsInput(e.target.value)}
                      placeholder="ENGLISH - 7, ENGLISH - 8"
                      className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-stone-200 space-y-3">
                  <label className="flex items-center gap-2 text-xs font-semibold text-stone-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isAdviser}
                      onChange={(e) => setIsAdviser(e.target.checked)}
                      className="rounded border-stone-300 text-[#661224] focus:ring-[#661224]"
                    />
                    Assign Class Adviser Role (can register learners under advisory section)
                  </label>

                  {isAdviser && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Advisory Grade Level
                        </label>
                        <select
                          value={adviserGradeLevel}
                          onChange={(e) => setAdviserGradeLevel(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                        >
                          {gradeOptions.map((gl) => (
                            <option key={gl} value={gl}>
                              {gl}
                            </option>
                          ))}
                        </select>
                      </div>
                      {department === 'SHS' && (
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            SHS Strand
                          </label>
                          <select
                            value={adviserStrand}
                            onChange={(e) => setAdviserStrand(e.target.value)}
                            className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                          >
                            {SHS_STRAND_OPTIONS.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      <div className={department === 'SHS' ? 'sm:col-span-2' : ''}>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Advisory Section
                        </label>
                        <input
                          type="text"
                          value={adviserSection}
                          onChange={(e) => setAdviserSection(e.target.value)}
                          placeholder={department === 'SHS' ? 'e.g. 11 STEM-A' : 'e.g. 7 NARRA'}
                          className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {accountRole === 'super_admin' ? 'Create Admin Account' : 'Create Teacher Account'}
            </button>
          </div>
        </form>

        {/* Existing Admin & Teacher Accounts List */}
        <div className="lg:col-span-7 space-y-5">
          {/* Super Admin Accounts Card */}
          <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 bg-[#FEFAEE] border-b border-[#DFC47F] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#93640C]" />
                <h2 className="text-sm font-bold text-[#6B4605]">
                  Super Admin &amp; Admin Accounts ({adminAccounts.length})
                </h2>
              </div>
            </div>
            <div className="divide-y divide-stone-200">
              {adminAccounts.map((acc) => (
                <div
                  key={acc.id}
                  className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#FDFBFA]"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-stone-900">{acc.name}</div>
                    <div className="text-[11px] text-stone-500">{acc.title}</div>
                    {acc.email && (
                      <div className="text-[10px] text-stone-500 font-mono">{acc.email}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {onUpdateTeacherAccount && (
                      <button
                        type="button"
                        onClick={() => openEditAccountModal(acc)}
                        title="Edit admin account"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-stone-600 hover:text-[#661224] hover:bg-[#FDF5F7] rounded transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    )}
                    {adminAccounts.length > 1 && acc.id !== 'admin-principal' && (
                      <button
                        type="button"
                        onClick={() => onDeleteTeacherAccount(acc.id)}
                        title="Remove admin account"
                        className="p-1.5 text-stone-400 hover:text-red-700 hover:bg-red-50 rounded shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#661224]" />
                <h2 className="text-sm font-bold text-stone-900">
                  Registered Teacher &amp; Adviser Accounts ({teacherAccounts.length})
                </h2>
              </div>
            </div>

          {/* Mobile Stacked Teacher Cards */}
          <div className="md:hidden divide-y divide-stone-200">
            {teacherAccounts.map((acc) => (
              <div key={acc.id} className="p-4 space-y-2 hover:bg-[#FDFBFA]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-stone-900">{acc.name}</div>
                    <div className="text-[11px] text-stone-500">{acc.title}</div>
                    {acc.email && <div className="text-[10px] text-stone-400">{acc.email}</div>}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {onUpdateTeacherAccount && (
                      <button
                        type="button"
                        onClick={() => openEditAccountModal(acc)}
                        title="Edit teacher account"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-stone-600 hover:text-[#661224] hover:bg-[#FDF5F7] rounded transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteTeacherAccount(acc.id)}
                      title="Remove teacher account"
                      className="p-1.5 text-stone-400 hover:text-red-700 hover:bg-red-50 rounded shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-600">
                  <span>
                    Dept: <strong className="text-stone-800">{acc.department || 'JHS'}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Subjects: <strong className="text-[#661224]">{acc.assignedSubjects.join(', ')}</strong>
                  </span>
                </div>
                {acc.adviserSection && (
                  <div className="text-[11px] text-stone-500">
                    Advisory: <strong className="text-stone-700">{acc.adviserSection}</strong> ({acc.adviserGradeLevel}{acc.adviserStrand ? ` · ${acc.adviserStrand}` : ''})
                  </div>
                )}
              </div>
            ))}
            {teacherAccounts.length === 0 && (
              <div className="px-4 py-8 text-center text-xs text-stone-500">
                No teacher accounts registered yet. Use the form above to add one.
              </div>
            )}
          </div>

          {/* Desktop & Tablet Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAF6F7] border-b border-stone-200 text-left text-[11px] font-semibold text-[#661224]">
                  <th className="px-4 py-2.5">Teacher Name</th>
                  <th className="px-3 py-2.5">Dept.</th>
                  <th className="px-3 py-2.5">Assigned Subjects</th>
                  <th className="px-3 py-2.5">Advisory Section</th>
                  <th className="px-3 py-2.5 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200">
                {teacherAccounts.map((acc) => (
                  <tr key={acc.id} className="hover:bg-[#FDFBFA]">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-stone-900">{acc.name}</div>
                      <div className="text-[11px] text-stone-500">{acc.title}</div>
                      {acc.email && (
                        <div className="text-[10px] text-stone-400">{acc.email}</div>
                      )}
                    </td>
                    <td className="px-3 py-3 font-medium text-stone-700 whitespace-nowrap">
                      {acc.department || 'JHS'}
                    </td>
                    <td className="px-3 py-3 text-stone-700">
                      {acc.assignedSubjects.join(', ')}
                    </td>
                    <td className="px-3 py-3 text-stone-700 whitespace-nowrap">
                      {acc.adviserSection ? (
                        <div>
                          <div className="font-medium">{acc.adviserSection}</div>
                          <div className="text-[10px] text-stone-500">
                            {acc.adviserGradeLevel}
                            {acc.adviserStrand ? ` · ${acc.adviserStrand}` : ''}
                          </div>
                        </div>
                      ) : (
                        <span className="text-stone-400">Subject Teacher</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-1">
                        {onUpdateTeacherAccount && (
                          <button
                            type="button"
                            onClick={() => openEditAccountModal(acc)}
                            title="Edit teacher account"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-stone-600 hover:text-[#661224] hover:bg-[#FDF5F7] rounded transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteTeacherAccount(acc.id)}
                          title="Remove teacher account"
                          className="p-1.5 text-stone-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {teacherAccounts.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-stone-500">
                      No teacher accounts registered yet. Use the form on the left to add one.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </div>
        </div>
      </div>

      {/* ==================== EDIT ACCOUNT MODAL (ADMIN / TEACHER) ==================== */}
      {editingAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4 overflow-y-auto">
          <div
            className={`w-full ${
              editingAccount.role === 'teacher' ? 'max-w-2xl' : 'max-w-lg'
            } bg-white rounded-xl border border-stone-200 shadow-2xl overflow-hidden my-auto max-h-[90vh] flex flex-col`}
          >
            <div className="bg-[#661224] text-white px-5 py-3.5 flex items-center justify-between border-b-2 border-[#C99422] shrink-0">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-[#FBF1D6]" />
                <h3 className="text-sm font-bold">
                  {editingAccount.role === 'super_admin'
                    ? 'Edit Super Admin / Admin Account'
                    : 'Edit Teacher & Adviser Account'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingAccount(null);
                  setEditModalError(null);
                }}
                className="p-1 rounded text-[#FBF1D6] hover:bg-white/15 cursor-pointer"
                aria-label="Close edit account modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveEditedAccount}
              className="p-5 space-y-3.5 overflow-y-auto"
            >
              {editModalError && (
                <div className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{editModalError}</span>
                </div>
              )}

              {editingAccount.role === 'super_admin' ? (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-stone-700 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="e.g. JUAN D. DELA CRUZ"
                      className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-stone-700 mb-1">
                        Email Address
                      </label>
                      <input
                        type="email"
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                        placeholder="name@barobonhs.edu.ph"
                        className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-700 mb-1">
                        Title / Designation
                      </label>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* Full Name & Email Address (Matches Add Teacher Account Modal) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-stone-700 mb-1">
                        Full Name
                      </label>
                      <input
                        type="text"
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="e.g. Ms. Maria Clara Santos"
                        className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-stone-700 mb-1">
                        Email Address
                      </label>
                      <input
                        type="email"
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                        placeholder="name@barobonhs.edu.ph"
                        className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                      />
                    </div>
                  </div>

                  {/* Department, Subject & Section You Teach (Matches Add Teacher Account Modal) */}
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
                          value={editDepartment}
                          onChange={(e) => {
                            const nextDept = e.target.value as Department;
                            setEditDepartment(nextDept);
                            setEditTeachingGrade(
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
                          value={editTeachingGrade}
                          onChange={(e) => setEditTeachingGrade(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                        >
                          {(editDepartment === 'SHS'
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

                    {editDepartment === 'SHS' && (
                      <div>
                        <label className="block text-xs font-semibold text-[#661224] mb-1">
                          Subject&apos;s Category (Senior High School)
                        </label>
                        <select
                          value={editShsCategory}
                          onChange={(e) =>
                            setEditShsCategory(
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
                        value={editSubjectName}
                        onChange={(e) => setEditSubjectName(e.target.value)}
                        placeholder={
                          editDepartment === 'SHS'
                            ? 'e.g. UNDERSTANDING CULTURE, SOCIETY AND POLITICS'
                            : 'e.g. ENGLISH or MATHEMATICS'
                        }
                        className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                      />

                      {(liveEditEncodedSubjectTitle ||
                        editTeacherAssignments.length > 0) && (
                        <div className="mt-2 rounded-md border border-[#C99422]/45 bg-[#FEFAEE] px-3 py-2 space-y-1.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[#7A5107]">
                            Encoded Subject Display Preview
                          </p>
                          {liveEditEncodedSubjectTitle ? (
                            <div className="text-xs font-extrabold text-[#661224]">
                              {liveEditEncodedSubjectTitle}
                              {editSectionInput.trim() && (
                                <span className="ml-2 font-semibold text-stone-700">
                                  · Section(s):{' '}
                                  {editSectionInput
                                    .split(/[;,\n]+/)
                                    .map((s) => s.trim().toUpperCase())
                                    .filter(Boolean)
                                    .join(' | ')}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="text-[11px] font-medium text-stone-600">
                              {Array.from(
                                new Set(
                                  editTeacherAssignments.map((item) =>
                                    formatSubjectDisplayTitle(
                                      item.subjectHeader,
                                      item.department,
                                      item.shsCategory
                                    )
                                  )
                                )
                              ).join(' · ')}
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
                          value={editSectionInput}
                          onChange={(e) => setEditSectionInput(e.target.value)}
                          placeholder={
                            editDepartment === 'SHS'
                              ? 'e.g. 12 HUMSS-A, 12 HUMSS-B (separate multiple sections with comma)'
                              : 'e.g. Grade 8 Avocado, Grade 8 Apple (separate multiple with comma)'
                          }
                          className="flex-1 px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                        />
                        <button
                          type="button"
                          onClick={handleQueueEditTeacherAssignment}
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

                    {editTeacherAssignments.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-stone-600">
                          Queued Rows for Profile of Subject Teachers (
                          {editTeacherAssignments.length})
                        </p>
                        <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                          {editTeacherAssignments.map((item, idx) => (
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
                                onClick={() => handleRemoveEditQueuedAssignment(idx)}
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

                  {/* Profile of Subject Teacher Fields (Matches Add Teacher Account Modal) */}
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
                          value={editAge}
                          onChange={(e) => setEditAge(e.target.value)}
                          placeholder="e.g. 32"
                          className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-stone-700 mb-1">
                          Sex
                        </label>
                        <select
                          value={editSex}
                          onChange={(e) =>
                            setEditSex(e.target.value as 'Male' | 'Female')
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
                          value={editCivilStatus}
                          onChange={(e) => setEditCivilStatus(e.target.value)}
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
                          value={editEducationalAttainment}
                          onChange={(e) =>
                            setEditEducationalAttainment(e.target.value)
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
                          value={editPosition}
                          onChange={(e) => setEditPosition(e.target.value)}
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
                          value={editIpcrfSchoolYear}
                          onChange={(e) =>
                            setEditIpcrfSchoolYear(e.target.value)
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
                          value={editIpcrfRating}
                          onChange={(e) => setEditIpcrfRating(e.target.value)}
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
                          value={editAdviserGradeLevel}
                          onChange={(e) => setEditAdviserGradeLevel(e.target.value)}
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
                          value={editAdviserSection}
                          onChange={(e) =>
                            setEditAdviserSection(e.target.value)
                          }
                          placeholder="e.g. SAMPAGUITA"
                          className="w-full px-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* Optional Password Reset (Matches Add Teacher Account Password Row) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Password{' '}
                    <span className="font-normal text-stone-400">
                      (leave blank to keep current)
                    </span>
                  </label>
                  <input
                    type="password"
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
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
                    value={editConfirmPassword}
                    onChange={(e) => setEditConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-stone-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingAccount(null);
                    setEditModalError(null);
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {editSaving ? 'Saving Changes...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
