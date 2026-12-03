import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  DatabaseBackup,
  Download,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  Department,
  ExamActivityLog,
  ExamScheduleConfig,
  JHS_GRADE_LEVELS,
  RetakeRequest,
  SectionAssessment,
  SHS_GRADE_LEVELS,
  SHS_STRAND_OPTIONS,
  StudentRecord,
  SubjectExamPackage,
  TermOption,
  UserAccount,
} from '../types/assessment';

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
  onDeleteTeacherAccount: (accountId: string) => void;
  backupData: Omit<PortalBackupPayload, 'version' | 'exportedAt'>;
  onRestoreBackup: (payload: PortalBackupPayload) => void;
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
  onDeleteTeacherAccount,
  backupData,
  onRestoreBackup,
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

  const restoreInputRef = useRef<HTMLInputElement>(null);

  const adminAccounts = accounts.filter((a) => a.role === 'super_admin');
  const teacherAccounts = accounts.filter((a) => a.role === 'teacher');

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
                  <button
                    type="button"
                    onClick={() => onDeleteTeacherAccount(acc.id)}
                    title="Remove teacher account"
                    className="p-1.5 text-stone-400 hover:text-red-700 hover:bg-red-50 rounded shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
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
                    <td className="px-3 py-3 text-center">
                      <button
                        type="button"
                        onClick={() => onDeleteTeacherAccount(acc.id)}
                        title="Remove teacher account"
                        className="p-1.5 text-stone-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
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
    </div>
  );
};
