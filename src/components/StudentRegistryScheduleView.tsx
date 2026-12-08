import React, { useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  Pencil,
  Plus,
  ShieldCheck,
  Shuffle,
  TimerOff,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  AutoVanishUnit,
  Department,
  ExamScheduleConfig,
  JHS_GRADE_LEVELS,
  SectionAssessment,
  SHS_GRADE_LEVELS,
  SHS_STRAND_OPTIONS,
  SHS_SUBJECT_CATEGORIES,
  SHSSubjectCategory,
  StudentRecord,
  TermOption,
  UserAccount,
} from '../types/assessment';
import {
  AUTO_VANISH_UNITS,
  computeAutoVanishAt,
  formatAutoVanishDisplay,
  formatAutoVanishDurationLabel,
} from '../utils/examAutoVanish';

interface EnsureSectionForSchedulePayload {
  subject: string;
  subjectHeader: string;
  department: Department;
  gradeLevel: string;
  shsCategory?: SHSSubjectCategory;
  section: string;
  term: TermOption;
}

interface StudentRegistryScheduleViewProps {
  activeAccount: UserAccount;
  term: TermOption;
  students: StudentRecord[];
  sections: SectionAssessment[];
  schedules: ExamScheduleConfig[];
  onAddStudent: (student: StudentRecord) => void;
  onDeleteStudent: (studentId: string) => void;
  onSaveSchedule: (schedule: ExamScheduleConfig) => void;
  onDeleteSchedule: (scheduleId: string) => void;
  onEnsureSectionForSchedule?: (
    payload: EnsureSectionForSchedulePayload
  ) => SectionAssessment;
}

function buildScheduleSubjectHeader(
  rawSubject: string,
  gradeLevel: string,
  dept: Department
): string {
  const clean = rawSubject
    .trim()
    .replace(
      /^(SUBJECT|CORE\s+SUBJECTS?|APPLIED|SPECIALIZED|ACADEMIC\s+ELECTIVE\s+CLUSTERS|TECH\s*PRO(?:\s*\(TECHNICAL-PROFESSIONAL\))?\s+ELECTIVE\s+CLUSTERS)\s*:\s*/i,
      ''
    )
    .trim()
    .toUpperCase();
  if (!clean) return '';
  const gradeNum = gradeLevel.replace(/\D/g, '') || (dept === 'SHS' ? '11' : '7');
  return new RegExp(`\\b${gradeNum}\\b`).test(clean) ? clean : `${clean} - ${gradeNum}`;
}

export const StudentRegistryScheduleView: React.FC<StudentRegistryScheduleViewProps> = ({
  activeAccount,
  term,
  students,
  sections,
  schedules,
  onAddStudent,
  onDeleteStudent,
  onSaveSchedule,
  onDeleteSchedule,
  onEnsureSectionForSchedule,
}) => {
  const [subTab, setSubTab] = useState<'students' | 'schedules'>('students');
  const scheduleFormRef = useRef<HTMLFormElement | null>(null);

  // ==================== ADVISER STUDENT REGISTRATION STATE ====================
  const [lrn, setLrn] = useState('');
  const [fullName, setFullName] = useState('');
  const [sex, setSex] = useState<'Male' | 'Female'>('Male');
  const [department, setDepartment] = useState<Department>(
    activeAccount.department || 'JHS'
  );
  const [gradeLevel, setGradeLevel] = useState<string>(
    activeAccount.adviserGradeLevel || (activeAccount.department === 'SHS' ? 'Grade 11' : 'Grade 7')
  );
  const [strand, setStrand] = useState<string>(activeAccount.adviserStrand || 'HUMSS 1');
  const [section, setSection] = useState(activeAccount.adviserSection || '7 CAPUYAN');
  const [password, setPassword] = useState('bnhs2026');
  const [filterSection, setFilterSection] = useState('ALL');
  const [studentNotice, setStudentNotice] = useState<string | null>(null);

  // ==================== CREATE / EDIT EXAM SCHEDULE STATE ====================
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [confirmDeleteScheduleId, setConfirmDeleteScheduleId] = useState<string | null>(null);
  const [targetMode, setTargetMode] = useState<'registered' | 'custom'>(
    sections.length > 0 ? 'registered' : 'custom'
  );
  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    sections[0]?.id || ''
  );

  // Custom / New Subject & Section fields inside Create Schedule of Exam
  const [customDept, setCustomDept] = useState<Department>(
    activeAccount.department || 'JHS'
  );
  const [customGradeLevel, setCustomGradeLevel] = useState<string>(
    activeAccount.department === 'SHS' ? 'Grade 11' : 'Grade 7'
  );
  const [customShsCategory, setCustomShsCategory] =
    useState<SHSSubjectCategory>('Core Subject');
  const [customSubjectName, setCustomSubjectName] = useState<string>('');
  const [customSectionName, setCustomSectionName] = useState<string>('');

  const selectedSectionRecord = useMemo(
    () => sections.find((s) => s.id === selectedSectionId) || sections[0],
    [sections, selectedSectionId]
  );

  const editingScheduleRecord = useMemo(
    () =>
      editingScheduleId
        ? schedules.find((sc) => sc.id === editingScheduleId) || null
        : null,
    [schedules, editingScheduleId]
  );

  const [schedTerm, setSchedTerm] = useState<TermOption>(term);
  const [startDateTime, setStartDateTime] = useState('2026-10-20T08:00');
  const [endDateTime, setEndDateTime] = useState('2026-10-20T09:00');
  const [totalTimeLimitMinutes, setTotalTimeLimitMinutes] = useState<number>(60);
  const [perQuestionTimeLimitMinutes, setPerQuestionTimeLimitMinutes] = useState<number>(5);
  const [passingScorePct, setPassingScorePct] = useState<number>(75);
  const [allowRetake, setAllowRetake] = useState<boolean>(true);
  const [retakeDateTime, setRetakeDateTime] = useState<string>('2026-10-23T10:00');
  const [randomizeQuestions, setRandomizeQuestions] = useState<boolean>(true);
  const [autoVanishEnabled, setAutoVanishEnabled] = useState<boolean>(false);
  const [autoVanishAmount, setAutoVanishAmount] = useState<number>(15);
  const [autoVanishUnit, setAutoVanishUnit] = useState<AutoVanishUnit>('days');
  const [autoVanishTime, setAutoVanishTime] = useState<string>('17:00');
  const [scheduleSavedMsg, setScheduleSavedMsg] = useState<string | null>(null);
  const [scheduleErrorMsg, setScheduleErrorMsg] = useState<string | null>(null);

  const previewAutoVanishAt = useMemo(() => {
    if (!autoVanishEnabled) return '';
    return computeAutoVanishAt(endDateTime, autoVanishAmount, autoVanishUnit, autoVanishTime);
  }, [autoVanishEnabled, endDateTime, autoVanishAmount, autoVanishUnit, autoVanishTime]);

  const allowedGrades = department === 'SHS' ? [...SHS_GRADE_LEVELS] : [...JHS_GRADE_LEVELS];
  const customAllowedGrades =
    customDept === 'SHS' ? [...SHS_GRADE_LEVELS] : [...JHS_GRADE_LEVELS];

  const handleDeptChange = (next: Department) => {
    setDepartment(next);
    setGradeLevel(next === 'SHS' ? 'Grade 11' : 'Grade 7');
  };

  const handleCustomDeptChange = (next: Department) => {
    setCustomDept(next);
    setCustomGradeLevel(next === 'SHS' ? 'Grade 11' : 'Grade 7');
  };

  const handleStartCreateSchedule = () => {
    setSubTab('schedules');
    setEditingScheduleId(null);
    setConfirmDeleteScheduleId(null);
    setScheduleSavedMsg(null);
    setScheduleErrorMsg(null);
    setTargetMode(sections.length > 0 ? 'registered' : 'custom');
    if (sections.length > 0 && !sections.some((s) => s.id === selectedSectionId)) {
      setSelectedSectionId(sections[0].id);
    }
    setSchedTerm(term);
    setStartDateTime('2026-10-20T08:00');
    setEndDateTime('2026-10-20T09:00');
    setTotalTimeLimitMinutes(60);
    setPerQuestionTimeLimitMinutes(5);
    setPassingScorePct(75);
    setAllowRetake(true);
    setRetakeDateTime('2026-10-23T10:00');
    setRandomizeQuestions(true);
    setAutoVanishEnabled(false);
    setAutoVanishAmount(15);
    setAutoVanishUnit('days');
    setAutoVanishTime('17:00');
    setCustomSubjectName('');
    setCustomSectionName('');
    window.setTimeout(() => {
      scheduleFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleSelectScheduleSection = (secId: string) => {
    setSelectedSectionId(secId);
    setScheduleSavedMsg(null);
    setScheduleErrorMsg(null);
    const rec = sections.find((s) => s.id === secId);
    if (!editingScheduleId && rec) {
      setSchedTerm(rec.term || term);
    }
  };

  const handleEditSchedule = (sc: ExamScheduleConfig) => {
    setSubTab('schedules');
    setEditingScheduleId(sc.id);
    setConfirmDeleteScheduleId(null);
    setScheduleSavedMsg(null);
    setScheduleErrorMsg(null);

    const matchingSection = sections.find((s) => s.id === sc.sectionAssessmentId);
    if (matchingSection) {
      setTargetMode('registered');
      setSelectedSectionId(matchingSection.id);
    } else {
      setTargetMode('custom');
      setCustomDept(sc.department);
      setCustomGradeLevel(sc.gradeLevel);
      setCustomShsCategory(sc.shsCategory || 'Core Subject');
      setCustomSubjectName(sc.subject || sc.subjectHeader);
      setCustomSectionName(sc.section);
    }

    setSchedTerm(sc.term);
    setStartDateTime(sc.startDateTime);
    setEndDateTime(sc.endDateTime);
    setTotalTimeLimitMinutes(sc.totalTimeLimitMinutes);
    setPerQuestionTimeLimitMinutes(sc.perQuestionTimeLimitMinutes);
    setPassingScorePct(sc.passingScorePct);
    setAllowRetake(sc.allowRetake);
    setRetakeDateTime(sc.retakeDateTime || '2026-10-23T10:00');
    setRandomizeQuestions(sc.randomizeQuestions);
    setAutoVanishEnabled(Boolean(sc.autoVanishEnabled));
    setAutoVanishAmount(sc.autoVanishAmount && sc.autoVanishAmount > 0 ? sc.autoVanishAmount : 15);
    setAutoVanishUnit(sc.autoVanishUnit || 'days');
    setAutoVanishTime(sc.autoVanishTime || '17:00');

    window.setTimeout(() => {
      scheduleFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleConfirmDeleteSchedule = (sc: ExamScheduleConfig) => {
    onDeleteSchedule(sc.id);
    setConfirmDeleteScheduleId(null);
    if (editingScheduleId === sc.id) {
      setEditingScheduleId(null);
    }
    setScheduleErrorMsg(null);
    setScheduleSavedMsg(
      `Deleted ${sc.term} examination schedule for ${sc.subjectHeader} (Section ${sc.section}).`
    );
  };

  const handleRegisterStudent = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLrn = lrn.replace(/\D/g, '');
    if (cleanLrn.length < 6 || !fullName.trim() || !section.trim()) return;

    const newStudent: StudentRecord = {
      id: `stu-${Date.now()}`,
      lrn: cleanLrn,
      fullName: fullName.trim(),
      sex,
      department,
      gradeLevel,
      strand: department === 'SHS' ? strand : undefined,
      section: section.trim().toUpperCase(),
      adviserId: activeAccount.id,
      password: password.trim() || 'bnhs2026',
      registeredAt: new Date().toISOString(),
    };
    onAddStudent(newStudent);
    setStudentNotice(
      `Registered ${newStudent.fullName} (LRN: ${newStudent.lrn}) under ${newStudent.gradeLevel} - ${newStudent.section}.`
    );
    setLrn('');
    setFullName('');
  };

  const uniqueSections = useMemo(
    () => Array.from(new Set(students.map((s) => s.section))).sort(),
    [students]
  );

  const visibleStudents = useMemo(() => {
    if (filterSection === 'ALL') return students;
    return students.filter((s) => s.section === filterSection);
  }, [students, filterSection]);

  const effectiveTargetSectionName =
    targetMode === 'registered'
      ? selectedSectionRecord?.section || ''
      : customSectionName.trim().toUpperCase();

  const effectiveTargetGradeLevel =
    targetMode === 'registered'
      ? selectedSectionRecord?.gradeLevel || ''
      : customGradeLevel;

  // Students automatically pulled for the selected Section + Grade Level
  const pulledStudentsForSchedule = useMemo(() => {
    if (!effectiveTargetSectionName || !effectiveTargetGradeLevel) return [];
    return students.filter(
      (s) =>
        s.section.toUpperCase() === effectiveTargetSectionName.toUpperCase() &&
        s.gradeLevel === effectiveTargetGradeLevel
    );
  }, [students, effectiveTargetSectionName, effectiveTargetGradeLevel]);

  const handleSaveExamSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    setScheduleErrorMsg(null);

    if (!startDateTime || !endDateTime) {
      setScheduleErrorMsg('Please set both Start Date & Time and End Date & Time.');
      return;
    }
    if (new Date(endDateTime).getTime() <= new Date(startDateTime).getTime()) {
      setScheduleErrorMsg('End Date & Time must be later than Start Date & Time.');
      return;
    }

    let targetRecord: SectionAssessment | null = null;

    if (targetMode === 'registered') {
      if (!selectedSectionRecord) {
        setScheduleErrorMsg(
          'No registered Subject & Section found. Switch to "+ New Subject & Section" to add one now.'
        );
        return;
      }
      targetRecord = selectedSectionRecord;
    } else {
      const cleanSubj = customSubjectName.trim().toUpperCase();
      const cleanSec = customSectionName.trim().toUpperCase();
      if (!cleanSubj) {
        setScheduleErrorMsg('Please enter the Subject Name (e.g., ENGLISH or GENERAL MATHEMATICS).');
        return;
      }
      if (!cleanSec) {
        setScheduleErrorMsg('Please enter the target Section name (e.g., 7 CAPUYAN or 12 STEM-A).');
        return;
      }
      const computedHeader = buildScheduleSubjectHeader(
        cleanSubj,
        customGradeLevel,
        customDept
      );
      if (onEnsureSectionForSchedule) {
        targetRecord = onEnsureSectionForSchedule({
          subject: cleanSubj,
          subjectHeader: computedHeader,
          department: customDept,
          gradeLevel: customGradeLevel,
          shsCategory: customDept === 'SHS' ? customShsCategory : undefined,
          section: cleanSec,
          term: schedTerm,
        });
        setSelectedSectionId(targetRecord.id);
      } else {
        targetRecord = {
          id: editingScheduleRecord?.sectionAssessmentId || `sec-sched-${Date.now()}`,
          subject: cleanSubj,
          subjectHeader: computedHeader,
          department: customDept,
          gradeLevel: customGradeLevel,
          shsCategory: customDept === 'SHS' ? customShsCategory : undefined,
          term: schedTerm,
          schoolYear: 'SY 2026–2027',
          section: cleanSec,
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
      }
    }

    if (!targetRecord) return;

    const matchedLrns = students
      .filter(
        (s) =>
          s.section.toUpperCase() === targetRecord.section.toUpperCase() &&
          s.gradeLevel === targetRecord.gradeLevel
      )
      .map((s) => s.lrn);

    const existingSameTarget = !editingScheduleId
      ? schedules.find(
          (sc) =>
            sc.sectionAssessmentId === targetRecord.id && sc.term === schedTerm
        )
      : null;

    const scheduleId =
      editingScheduleId ||
      existingSameTarget?.id ||
      `sched-${targetRecord.id}-${schedTerm.replace(/\s+/g, '').toLowerCase()}`;

    const safeAutoVanishAmount = Math.min(365, Math.max(1, Math.round(Number(autoVanishAmount) || 1)));
    const computedVanishAt = autoVanishEnabled
      ? computeAutoVanishAt(endDateTime, safeAutoVanishAmount, autoVanishUnit, autoVanishTime)
      : undefined;

    const cfg: ExamScheduleConfig = {
      id: scheduleId,
      sectionAssessmentId: targetRecord.id,
      subjectHeader: targetRecord.subjectHeader,
      subject: targetRecord.subject,
      section: targetRecord.section,
      department: targetRecord.department,
      gradeLevel: targetRecord.gradeLevel,
      shsCategory: targetRecord.shsCategory,
      term: schedTerm,
      startDateTime,
      endDateTime,
      totalTimeLimitMinutes: Math.max(1, totalTimeLimitMinutes),
      perQuestionTimeLimitMinutes: Math.max(0, perQuestionTimeLimitMinutes),
      passingScorePct: Math.min(100, Math.max(1, passingScorePct)),
      allowRetake,
      retakeDateTime: allowRetake ? retakeDateTime : undefined,
      randomizeQuestions,
      assignedStudentLrns: matchedLrns,
      isActive: true,
      autoVanishEnabled,
      autoVanishAmount: autoVanishEnabled ? safeAutoVanishAmount : undefined,
      autoVanishUnit: autoVanishEnabled ? autoVanishUnit : undefined,
      autoVanishTime: autoVanishEnabled ? autoVanishTime : undefined,
      autoVanishAt: computedVanishAt,
    };

    const wasEditing = Boolean(editingScheduleId);
    onSaveSchedule(cfg);
    setEditingScheduleId(null);
    if (targetMode === 'custom') {
      setTargetMode('registered');
      setCustomSubjectName('');
      setCustomSectionName('');
    }
    setScheduleSavedMsg(
      wasEditing
        ? `Updated ${cfg.term} exam schedule for ${cfg.subjectHeader} (${cfg.section}) with ${cfg.assignedStudentLrns.length} pulled student LRN(s).`
        : `Created & published ${cfg.term} exam schedule for ${cfg.subjectHeader} (${cfg.section}) with ${cfg.assignedStudentLrns.length} pulled student LRN(s).`
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-stone-900 tracking-tight">
            Class Adviser Student Registry (LRN) &amp; Exam Schedules
          </h1>
          <p className="mt-1 text-xs text-stone-500">
            Advisers register students by LRN, Section &amp; Year Level (JHS 7–10, SHS 11–12 with Strands). Subject Teachers create, edit, or delete exam schedules and automatically pull students by Section + Year Level.
          </p>
        </div>

        <button
          type="button"
          onClick={handleStartCreateSchedule}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <CalendarPlus className="w-4 h-4 text-[#FBF1D6]" />
          Create Schedule of Exam
        </button>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-col sm:inline-flex sm:flex-row w-full sm:w-auto items-stretch sm:items-center p-1 bg-stone-200/80 rounded-lg gap-1 sm:gap-0">
        <button
          type="button"
          onClick={() => setSubTab('students')}
          className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            subTab === 'students'
              ? 'bg-white text-[#661224] shadow-xs'
              : 'text-stone-600 hover:text-stone-900'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          Adviser Student Registry ({students.length} LRNs)
        </button>
        <button
          type="button"
          onClick={() => setSubTab('schedules')}
          className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            subTab === 'schedules'
              ? 'bg-white text-[#661224] shadow-xs'
              : 'text-stone-600 hover:text-stone-900'
          }`}
        >
          <CalendarClock className="w-3.5 h-3.5 shrink-0" />
          Create Schedule of Exam &amp; Active Schedules ({schedules.length})
        </button>
      </div>

      {subTab === 'students' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Register Student Form */}
          <form
            onSubmit={handleRegisterStudent}
            className="xl:col-span-5 bg-white border border-stone-200 rounded-lg overflow-hidden"
          >
            <div className="px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422]">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#FBF1D6]" />
                Register Student under Section &amp; Year Level
              </h2>
              <p className="text-[11px] text-rose-100 mt-0.5">
                Students log into the Student Portal using their 12-digit LRN + Password.
              </p>
            </div>

            <div className="p-5 space-y-3.5">
              {studentNotice && (
                <div className="flex items-center gap-2 p-2.5 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{studentNotice}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    LRN (Learner Reference Number) *
                  </label>
                  <input
                    type="text"
                    required
                    value={lrn}
                    onChange={(e) => setLrn(e.target.value)}
                    placeholder="e.g. 132456090015"
                    className="w-full px-3 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Student Portal Password *
                  </label>
                  <input
                    type="text"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Default password"
                    className="w-full px-3 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Student Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Last Name, First Name"
                    className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Sex *
                  </label>
                  <select
                    value={sex}
                    onChange={(e) => setSex(e.target.value as 'Male' | 'Female')}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Department *
                  </label>
                  <select
                    value={department}
                    onChange={(e) => handleDeptChange(e.target.value as Department)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  >
                    <option value="JHS">JHS (7–10)</option>
                    <option value="SHS">SHS (11–12)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Year Level *
                  </label>
                  <select
                    value={gradeLevel}
                    onChange={(e) => setGradeLevel(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  >
                    {allowedGrades.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Section *
                  </label>
                  <input
                    type="text"
                    required
                    value={section}
                    onChange={(e) => setSection(e.target.value)}
                    placeholder={department === 'SHS' ? '11 HUMSS-A' : '7 CAPUYAN'}
                    className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
              </div>

              {department === 'SHS' && (
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    SHS Strand (e.g., HUMSS 1, STEM, ABM) *
                  </label>
                  <select
                    value={strand}
                    onChange={(e) => setStrand(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  >
                    {SHS_STRAND_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Register Student LRN
              </button>
            </div>
          </form>

          {/* Registered Students List */}
          <div className="xl:col-span-7 bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-stone-900">
                Registered Students ({visibleStudents.length})
              </h3>
              <select
                value={filterSection}
                onChange={(e) => setFilterSection(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-700"
              >
                <option value="ALL">All Sections</option>
                {uniqueSections.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
              </select>
            </div>

            {/* Mobile Stacked Student Cards */}
            <div className="md:hidden divide-y divide-stone-200">
              {visibleStudents.map((stu) => (
                <div key={stu.id} className="p-3.5 flex items-start justify-between gap-3 hover:bg-[#FDFBFA]">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-stone-900">{stu.fullName}</div>
                    <div className="text-[11px] font-mono tabular-nums font-semibold text-[#661224]">
                      LRN: {stu.lrn}
                    </div>
                    <div className="text-[11px] text-stone-600 flex flex-wrap items-center gap-x-1.5">
                      <span>{stu.sex}</span>
                      <span>·</span>
                      <span>{stu.department} · {stu.gradeLevel}</span>
                      <span>·</span>
                      <span className="font-semibold text-stone-800">{stu.section}</span>
                      {stu.strand && (
                        <span className="text-[#93640C]">({stu.strand})</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteStudent(stu.id)}
                    aria-label={`Remove ${stu.fullName}`}
                    className="p-1.5 text-stone-400 hover:text-red-600 shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Desktop & Tablet Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-[#661224] text-white">
                    <th className="px-3 py-2 text-left">LRN</th>
                    <th className="px-3 py-2 text-left">Student Name</th>
                    <th className="px-2.5 py-2 text-center">Sex</th>
                    <th className="px-2.5 py-2 text-left">Dept / Grade</th>
                    <th className="px-2.5 py-2 text-left">Section / Strand</th>
                    <th className="px-2 py-2 text-center w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {visibleStudents.map((stu, idx) => (
                    <tr key={stu.id} className={idx % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white'}>
                      <td className="px-3 py-2 font-mono tabular-nums font-semibold text-[#661224] whitespace-nowrap">
                        {stu.lrn}
                      </td>
                      <td className="px-3 py-2 font-medium text-stone-900">{stu.fullName}</td>
                      <td className="px-2.5 py-2 text-center text-stone-600">{stu.sex}</td>
                      <td className="px-2.5 py-2 text-stone-700 whitespace-nowrap">
                        {stu.department} · {stu.gradeLevel}
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <span className="font-semibold text-stone-800">{stu.section}</span>
                        {stu.strand && (
                          <span className="ml-1.5 text-[11px] text-[#93640C]">({stu.strand})</span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => onDeleteStudent(stu.id)}
                          aria-label={`Remove ${stu.fullName}`}
                          className="text-stone-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* ==================== CREATE / EDIT SCHEDULE OF EXAM & ACTIVE SCHEDULES ==================== */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            ref={scheduleFormRef}
            onSubmit={handleSaveExamSchedule}
            className="xl:col-span-6 bg-white border border-stone-200 rounded-lg overflow-hidden scroll-mt-20"
          >
            <div className="px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422] flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2">
                  {editingScheduleId ? (
                    <Pencil className="w-4 h-4 text-[#FBF1D6]" />
                  ) : (
                    <CalendarPlus className="w-4 h-4 text-[#FBF1D6]" />
                  )}
                  {editingScheduleId
                    ? 'Edit Examination Schedule'
                    : 'Create Schedule of Exam'}
                </h2>
                <p className="text-[11px] text-rose-100 mt-0.5">
                  {editingScheduleId
                    ? 'Update the exam window, timers, passing score, retake policy, or randomization.'
                    : 'Pull students directly by Section + Year Level (or add a new Subject & Section) and publish the examination schedule.'}
                </p>
              </div>
              {editingScheduleId && (
                <button
                  type="button"
                  onClick={handleStartCreateSchedule}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#FBF1D6] bg-white/15 hover:bg-white/25 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="p-5 space-y-4">
              {editingScheduleRecord && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#FEFAEE] border border-[#C99422]/50 rounded-md text-xs text-[#6B4605]">
                  <span>
                    Editing schedule:{' '}
                    <strong>
                      {editingScheduleRecord.subjectHeader} · Section {editingScheduleRecord.section} ({editingScheduleRecord.term})
                    </strong>
                  </span>
                </div>
              )}

              {scheduleSavedMsg && (
                <div className="flex items-center gap-2 p-2.5 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{scheduleSavedMsg}</span>
                </div>
              )}

              {scheduleErrorMsg && (
                <div className="flex items-center gap-2 p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-700">
                  <span>{scheduleErrorMsg}</span>
                </div>
              )}

              {/* Target Subject & Section Selector + Direct New Subject & Section Mode */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-stone-700">
                    Target Subject &amp; Section (Pulls Students by Section + Year Level)
                  </label>
                  <div className="inline-flex items-center p-0.5 bg-stone-100 border border-stone-200 rounded-md">
                    <button
                      type="button"
                      disabled={sections.length === 0}
                      onClick={() => {
                        setTargetMode('registered');
                        setScheduleErrorMsg(null);
                      }}
                      className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer disabled:opacity-45 ${
                        targetMode === 'registered'
                          ? 'bg-white text-[#661224] shadow-xs'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      Registered ({sections.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTargetMode('custom');
                        setScheduleErrorMsg(null);
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                        targetMode === 'custom'
                          ? 'bg-[#661224] text-white shadow-xs'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <Plus className="w-3 h-3" />
                      New Subject &amp; Section
                    </button>
                  </div>
                </div>

                {targetMode === 'registered' ? (
                  <select
                    value={selectedSectionRecord?.id || ''}
                    onChange={(e) => handleSelectScheduleSection(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-medium bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  >
                    {sections.map((sec) => (
                      <option key={sec.id} value={sec.id}>
                        {sec.subjectHeader} — Section {sec.section} ({sec.gradeLevel} · {sec.term})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="p-3.5 bg-[#FAF8F8] border border-stone-200 rounded-md space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                          Department *
                        </label>
                        <select
                          value={customDept}
                          onChange={(e) => handleCustomDeptChange(e.target.value as Department)}
                          className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                        >
                          <option value="JHS">JHS (Grades 7–10)</option>
                          <option value="SHS">SHS (Grades 11–12)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                          Year Level *
                        </label>
                        <select
                          value={customGradeLevel}
                          onChange={(e) => setCustomGradeLevel(e.target.value)}
                          className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                        >
                          {customAllowedGrades.map((g) => (
                            <option key={g} value={g}>
                              {g}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {customDept === 'SHS' && (
                      <div>
                        <label className="block text-[11px] font-semibold text-[#661224] mb-1">
                          SHS Subject Category
                        </label>
                        <select
                          value={customShsCategory}
                          onChange={(e) =>
                            setCustomShsCategory(e.target.value as SHSSubjectCategory)
                          }
                          className="w-full px-2.5 py-2 text-xs bg-[#FEFAEE] border border-[#C99422]/60 rounded-md font-medium focus:outline-none focus:border-[#661224]"
                        >
                          {SHS_SUBJECT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                          Subject Name *
                        </label>
                        <input
                          type="text"
                          value={customSubjectName}
                          onChange={(e) => setCustomSubjectName(e.target.value)}
                          placeholder={
                            customDept === 'SHS'
                              ? 'e.g. GENERAL MATHEMATICS'
                              : 'e.g. ENGLISH or SCIENCE'
                          }
                          className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                          Section *
                        </label>
                        <input
                          type="text"
                          list="sukod-registered-sections-list"
                          value={customSectionName}
                          onChange={(e) => setCustomSectionName(e.target.value)}
                          placeholder={
                            customDept === 'SHS' ? 'e.g. 11 HUMSS-A' : 'e.g. 7 CAPUYAN'
                          }
                          className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                        />
                        <datalist id="sukod-registered-sections-list">
                          {uniqueSections.map((secName) => (
                            <option key={secName} value={secName} />
                          ))}
                        </datalist>
                      </div>
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-[#93640C] font-medium">
                  {effectiveTargetSectionName && effectiveTargetGradeLevel
                    ? `Automatically matched ${pulledStudentsForSchedule.length} registered student LRN(s) in ${effectiveTargetGradeLevel} — ${effectiveTargetSectionName}.`
                    : 'Enter a Grade Level and Section above to automatically match registered student LRNs.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">Term</label>
                  <select
                    value={schedTerm}
                    onChange={(e) => setSchedTerm(e.target.value as TermOption)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md"
                  >
                    <option value="Term 1">Term 1</option>
                    <option value="Term 2">Term 2</option>
                    <option value="Term 3">Term 3</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Start Date &amp; Time
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={startDateTime}
                    onChange={(e) => setStartDateTime(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    End Date &amp; Time
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={endDateTime}
                    onChange={(e) => setEndDateTime(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Total Time Limit (min)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={240}
                    value={totalTimeLimitMinutes}
                    onChange={(e) => setTotalTimeLimitMinutes(Number(e.target.value) || 60)}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Per-Question Limit (min, 0 = Off)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={perQuestionTimeLimitMinutes}
                    onChange={(e) =>
                      setPerQuestionTimeLimitMinutes(Math.max(0, Number(e.target.value) || 0))
                    }
                    className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Passing Score (%)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={passingScorePct}
                    onChange={(e) => setPassingScorePct(Number(e.target.value) || 75)}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="flex items-center gap-2 p-3 border border-stone-200 rounded-md cursor-pointer">
                  <input
                    type="checkbox"
                    checked={randomizeQuestions}
                    onChange={(e) => setRandomizeQuestions(e.target.checked)}
                    className="accent-[#661224]"
                  />
                  <div className="text-xs">
                    <div className="font-semibold text-stone-800 flex items-center gap-1">
                      <Shuffle className="w-3.5 h-3.5 text-[#661224]" />
                      Randomize Questions (On / Off)
                    </div>
                    <div className="text-[11px] text-stone-500">
                      Original item order remains preserved for Item Analysis
                    </div>
                  </div>
                </label>

                <label className="flex items-center gap-2 p-3 border border-stone-200 rounded-md cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowRetake}
                    onChange={(e) => setAllowRetake(e.target.checked)}
                    className="accent-[#661224]"
                  />
                  <div className="text-xs">
                    <div className="font-semibold text-stone-800">
                      Allow Retake Requests (Yes / No)
                    </div>
                    <div className="text-[11px] text-stone-500">
                      Allows students to request a scheduled retake
                    </div>
                  </div>
                </label>
              </div>

              {allowRetake && (
                <div>
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Default Retake Schedule Date &amp; Time
                  </label>
                  <input
                    type="datetime-local"
                    value={retakeDateTime}
                    onChange={(e) => setRetakeDateTime(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md"
                  />
                </div>
              )}

              {/* Auto-Vanish Exam Materials After Taking (Excludes Exam Results & Consolidated MPS) */}
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] p-3.5 space-y-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoVanishEnabled}
                    onChange={(e) => setAutoVanishEnabled(e.target.checked)}
                    className="mt-0.5 accent-[#661224]"
                  />
                  <div className="text-xs min-w-0">
                    <div className="font-bold text-stone-900 flex items-center gap-1.5">
                      <TimerOff className="w-3.5 h-3.5 text-[#661224] shrink-0" />
                      Auto-Vanish Exam After Taking (Questionnaire, TOS &amp; Schedule)
                    </div>
                    <p className="text-[11px] text-stone-600 mt-0.5 leading-snug">
                      Set a duration (day, week, month, or year) and cutoff time after the exam ends to automatically remove the Test Questionnaire, TOS, and Exam Schedule.
                    </p>
                  </div>
                </label>

                {autoVanishEnabled && (
                  <div className="space-y-2.5 pt-1 border-t border-stone-200">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                          Duration (Number)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          value={autoVanishAmount}
                          onChange={(e) =>
                            setAutoVanishAmount(
                              Math.min(365, Math.max(1, Number(e.target.value) || 1))
                            )
                          }
                          className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-stone-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                          Period Unit
                        </label>
                        <select
                          value={autoVanishUnit}
                          onChange={(e) =>
                            setAutoVanishUnit(e.target.value as AutoVanishUnit)
                          }
                          className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md"
                        >
                          {AUTO_VANISH_UNITS.map((u) => (
                            <option key={u.value} value={u.value}>
                              {u.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                          Vanish Time (e.g. 5:00 PM)
                        </label>
                        <input
                          type="time"
                          value={autoVanishTime}
                          onChange={(e) => setAutoVanishTime(e.target.value || '17:00')}
                          className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-stone-300 rounded-md"
                        />
                      </div>
                    </div>

                    {previewAutoVanishAt && (
                      <div className="rounded-md bg-[#FEFAEE] border border-[#DFC47F] px-3 py-2 text-[11px] text-[#7A5208] space-y-1">
                        <p className="font-semibold">
                          Auto-Vanish Trigger:{' '}
                          <span className="text-stone-900">
                            {formatAutoVanishDisplay(previewAutoVanishAt)}
                          </span>{' '}
                          ({formatAutoVanishDurationLabel(autoVanishAmount, autoVanishUnit, autoVanishTime)} after exam ends)
                        </p>
                        <p className="flex items-center gap-1 text-[11px] text-emerald-800 font-medium">
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
                          <span>
                            Only Questionnaire, TOS &amp; Exam Schedule will vanish. Exam Results &amp; Consolidated MPS are excluded and permanently preserved.
                          </span>
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
                >
                  {editingScheduleId ? (
                    <>
                      <Pencil className="w-3.5 h-3.5" />
                      Update Examination Schedule
                    </>
                  ) : (
                    <>
                      <CalendarPlus className="w-3.5 h-3.5" />
                      Create &amp; Publish Exam Schedule
                    </>
                  )}
                </button>
                {editingScheduleId && (
                  <button
                    type="button"
                    onClick={handleStartCreateSchedule}
                    className="px-3.5 py-2.5 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </form>

          {/* Active Examination Schedules with Edit & Delete Menu */}
          <div className="xl:col-span-6 bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-stone-900">
                Active Examination Schedules ({schedules.length})
              </h3>
              <button
                type="button"
                onClick={handleStartCreateSchedule}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-[#661224] bg-white border border-[#661224]/30 rounded-md hover:bg-[#FDF5F7] transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Create New Schedule
              </button>
            </div>

            {schedules.length === 0 ? (
              <div className="p-8 text-center space-y-2.5">
                <CalendarClock className="w-8 h-8 text-stone-300 mx-auto" />
                <p className="text-xs font-semibold text-stone-700">
                  No active examination schedules yet.
                </p>
                <p className="text-[11px] text-stone-500 max-w-xs mx-auto">
                  Use the Create Schedule of Exam form to publish an exam window for your subject and section.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-stone-200">
                {schedules.map((sc) => {
                  const isBeingEdited = editingScheduleId === sc.id;
                  const isConfirmingDelete = confirmDeleteScheduleId === sc.id;

                  return (
                    <div
                      key={sc.id}
                      className={`p-4 space-y-2 transition-colors ${
                        isBeingEdited ? 'bg-[#FEFAEE]/80 border-l-4 border-l-[#C99422]' : 'hover:bg-[#FDFBFA]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-[#661224]">
                              {sc.subjectHeader} · Section {sc.section}
                            </span>
                            <span className="text-[11px] font-mono font-semibold text-stone-600">
                              ({sc.gradeLevel} · {sc.term})
                            </span>
                          </div>
                        </div>

                        {/* Edit & Delete Action Menu */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleEditSchedule(sc)}
                            title={`Edit ${sc.subjectHeader} (${sc.section}) schedule`}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                              isBeingEdited
                                ? 'bg-[#661224] text-white border-[#661224]'
                                : 'bg-white text-[#661224] border-[#661224]/30 hover:bg-[#FDF5F7]'
                            }`}
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteScheduleId(
                                isConfirmingDelete ? null : sc.id
                              )
                            }
                            title={`Delete ${sc.subjectHeader} (${sc.section}) schedule`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-600">
                        <span>
                          Window: {sc.startDateTime.replace('T', ' ')} – {sc.endDateTime.replace('T', ' ')}
                        </span>
                        <span>·</span>
                        <span>Total: {sc.totalTimeLimitMinutes} min</span>
                        <span>·</span>
                        <span>
                          Per-Item:{' '}
                          {sc.perQuestionTimeLimitMinutes > 0
                            ? `${sc.perQuestionTimeLimitMinutes} min`
                            : 'Off'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-500">
                        <span>
                          Passing: <strong className="text-stone-800">{sc.passingScorePct}%</strong>
                        </span>
                        <span>·</span>
                        <span>
                          Randomize:{' '}
                          <strong className="text-stone-800">
                            {sc.randomizeQuestions ? 'On' : 'Off'}
                          </strong>
                        </span>
                        <span>·</span>
                        <span>
                          Retake:{' '}
                          <strong className="text-stone-800">
                            {sc.allowRetake ? 'Allowed' : 'No'}
                          </strong>
                        </span>
                        <span>·</span>
                        <span>
                          Pulled LRNs:{' '}
                          <strong className="font-mono text-[#661224]">
                            {sc.assignedStudentLrns.length}
                          </strong>
                        </span>
                      </div>

                      {sc.autoVanishEnabled && sc.autoVanishAt && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#7A5208] bg-[#FEFAEE] border border-[#DFC47F]/70 rounded px-2.5 py-1.5">
                          <TimerOff className="w-3.5 h-3.5 text-[#93640C] shrink-0" />
                          <span>
                            <strong>Auto-Vanish:</strong>{' '}
                            {formatAutoVanishDisplay(sc.autoVanishAt)}
                            {sc.autoVanishAmount && sc.autoVanishUnit
                              ? ` (${formatAutoVanishDurationLabel(
                                  sc.autoVanishAmount,
                                  sc.autoVanishUnit,
                                  sc.autoVanishTime
                                )})`
                              : ''}{' '}
                            — Questionnaire, TOS &amp; Schedule only (Results &amp; Consolidated MPS preserved)
                          </span>
                        </div>
                      )}

                      {isConfirmingDelete && (
                        <div className="mt-2 pt-2.5 border-t border-red-200 bg-red-50/70 -mx-4 px-4 pb-1 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-red-800">
                            Delete this examination schedule for {sc.subjectHeader} ({sc.section})?
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteScheduleId(null)}
                              className="px-2.5 py-1 text-[11px] font-medium text-stone-700 bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleConfirmDeleteSchedule(sc)}
                              className="px-2.5 py-1 text-[11px] font-bold text-white bg-red-700 rounded hover:bg-red-800 cursor-pointer"
                            >
                              Confirm Delete
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
