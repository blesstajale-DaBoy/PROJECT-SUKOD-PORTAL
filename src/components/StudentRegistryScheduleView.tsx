import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Plus,
  Shuffle,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  Department,
  ExamScheduleConfig,
  JHS_GRADE_LEVELS,
  SectionAssessment,
  SHS_GRADE_LEVELS,
  SHS_STRAND_OPTIONS,
  StudentRecord,
  TermOption,
  UserAccount,
} from '../types/assessment';

interface StudentRegistryScheduleViewProps {
  activeAccount: UserAccount;
  term: TermOption;
  students: StudentRecord[];
  sections: SectionAssessment[];
  schedules: ExamScheduleConfig[];
  onAddStudent: (student: StudentRecord) => void;
  onDeleteStudent: (studentId: string) => void;
  onSaveSchedule: (schedule: ExamScheduleConfig) => void;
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
}) => {
  const [subTab, setSubTab] = useState<'students' | 'schedules'>('students');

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

  // ==================== EXAM SCHEDULE CONFIGURATION STATE ====================
  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    sections[0]?.id || ''
  );

  const selectedSectionRecord = useMemo(
    () => sections.find((s) => s.id === selectedSectionId) || sections[0],
    [sections, selectedSectionId]
  );

  const existingSchedule = useMemo(
    () =>
      schedules.find(
        (sc) => sc.sectionAssessmentId === selectedSectionRecord?.id
      ),
    [schedules, selectedSectionRecord]
  );

  const [schedTerm, setSchedTerm] = useState<TermOption>(existingSchedule?.term || term);
  const [startDateTime, setStartDateTime] = useState(
    existingSchedule?.startDateTime || '2026-10-20T08:00'
  );
  const [endDateTime, setEndDateTime] = useState(
    existingSchedule?.endDateTime || '2026-10-20T09:00'
  );
  const [totalTimeLimitMinutes, setTotalTimeLimitMinutes] = useState<number>(
    existingSchedule?.totalTimeLimitMinutes ?? 60
  );
  const [perQuestionTimeLimitMinutes, setPerQuestionTimeLimitMinutes] = useState<number>(
    existingSchedule?.perQuestionTimeLimitMinutes ?? 5
  );
  const [passingScorePct, setPassingScorePct] = useState<number>(
    existingSchedule?.passingScorePct ?? 75
  );
  const [allowRetake, setAllowRetake] = useState<boolean>(
    existingSchedule?.allowRetake ?? true
  );
  const [retakeDateTime, setRetakeDateTime] = useState<string>(
    existingSchedule?.retakeDateTime || '2026-10-23T10:00'
  );
  const [randomizeQuestions, setRandomizeQuestions] = useState<boolean>(
    existingSchedule?.randomizeQuestions ?? true
  );
  const [scheduleSavedMsg, setScheduleSavedMsg] = useState<string | null>(null);

  const handleSelectScheduleSection = (secId: string) => {
    setSelectedSectionId(secId);
    const found = schedules.find((s) => s.sectionAssessmentId === secId);
    const rec = sections.find((s) => s.id === secId);
    setSchedTerm(found?.term || rec?.term || term);
    setStartDateTime(found?.startDateTime || '2026-10-20T08:00');
    setEndDateTime(found?.endDateTime || '2026-10-20T09:00');
    setTotalTimeLimitMinutes(found?.totalTimeLimitMinutes ?? 60);
    setPerQuestionTimeLimitMinutes(found?.perQuestionTimeLimitMinutes ?? 5);
    setPassingScorePct(found?.passingScorePct ?? 75);
    setAllowRetake(found?.allowRetake ?? true);
    setRetakeDateTime(found?.retakeDateTime || '2026-10-23T10:00');
    setRandomizeQuestions(found?.randomizeQuestions ?? true);
    setScheduleSavedMsg(null);
  };

  const allowedGrades = department === 'SHS' ? [...SHS_GRADE_LEVELS] : [...JHS_GRADE_LEVELS];

  const handleDeptChange = (next: Department) => {
    setDepartment(next);
    setGradeLevel(next === 'SHS' ? 'Grade 11' : 'Grade 7');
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

  // Students automatically pulled for the selected Section + Grade Level
  const pulledStudentsForSchedule = useMemo(() => {
    if (!selectedSectionRecord) return [];
    return students.filter(
      (s) =>
        s.section.toUpperCase() === selectedSectionRecord.section.toUpperCase() &&
        s.gradeLevel === selectedSectionRecord.gradeLevel
    );
  }, [students, selectedSectionRecord]);

  const handleSaveExamSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSectionRecord) return;
    const cfg: ExamScheduleConfig = {
      id: existingSchedule?.id || `sched-${selectedSectionRecord.id}`,
      sectionAssessmentId: selectedSectionRecord.id,
      subjectHeader: selectedSectionRecord.subjectHeader,
      subject: selectedSectionRecord.subject,
      section: selectedSectionRecord.section,
      department: selectedSectionRecord.department,
      gradeLevel: selectedSectionRecord.gradeLevel,
      shsCategory: selectedSectionRecord.shsCategory,
      term: schedTerm,
      startDateTime,
      endDateTime,
      totalTimeLimitMinutes: Math.max(1, totalTimeLimitMinutes),
      perQuestionTimeLimitMinutes: Math.max(0, perQuestionTimeLimitMinutes),
      passingScorePct: Math.min(100, Math.max(1, passingScorePct)),
      allowRetake,
      retakeDateTime: allowRetake ? retakeDateTime : undefined,
      randomizeQuestions,
      assignedStudentLrns: pulledStudentsForSchedule.map((s) => s.lrn),
      isActive: true,
    };
    onSaveSchedule(cfg);
    setScheduleSavedMsg(
      `Saved ${cfg.term} exam schedule for ${cfg.subjectHeader} (${cfg.section}) with ${cfg.assignedStudentLrns.length} pulled student LRN(s).`
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-stone-900 tracking-tight">
            Class Adviser Student Registry (LRN) &amp; Exam Schedules
          </h1>
          <p className="mt-1 text-xs text-stone-500">
            Advisers register students by LRN, Section &amp; Year Level (JHS 7–10, SHS 11–12 with Strands). Subject Teachers pull sections directly and configure exam windows, timers, passing scores, retakes, and randomization.
          </p>
        </div>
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
          Subject Exam Schedules &amp; Settings ({schedules.length})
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
        /* ==================== SUBJECT EXAM SCHEDULE & SETTINGS ==================== */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveExamSchedule}
            className="xl:col-span-6 bg-white border border-stone-200 rounded-lg overflow-hidden"
          >
            <div className="px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422]">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-[#FBF1D6]" />
                Configure Examination Schedule, Timers &amp; Retake Policy
              </h2>
              <p className="text-[11px] text-rose-100 mt-0.5">
                Pull students directly by Section + Year Level and set Term, Time Window, Limits, Passing Score &amp; Randomization.
              </p>
            </div>

            <div className="p-5 space-y-4">
              {scheduleSavedMsg && (
                <div className="flex items-center gap-2 p-2.5 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{scheduleSavedMsg}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Target Subject &amp; Section (Pulls Students by Section + Year Level)
                </label>
                <select
                  value={selectedSectionRecord?.id || ''}
                  onChange={(e) => handleSelectScheduleSection(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                >
                  {sections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.subjectHeader} — Section {sec.section} ({sec.gradeLevel})
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-[#93640C] font-medium">
                  Automatically matched {pulledStudentsForSchedule.length} registered student LRN(s) in {selectedSectionRecord?.gradeLevel} — {selectedSectionRecord?.section}.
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

              <button
                type="submit"
                className="w-full px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] cursor-pointer"
              >
                Save &amp; Publish Exam Schedule
              </button>
            </div>
          </form>

          {/* Active Schedules Table */}
          <div className="xl:col-span-6 bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200">
              <h3 className="text-sm font-bold text-stone-900">
                Active Examination Schedules ({schedules.length})
              </h3>
            </div>
            <div className="divide-y divide-stone-200">
              {schedules.map((sc) => (
                <div key={sc.id} className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#661224]">
                      {sc.subjectHeader} · Section {sc.section}
                    </span>
                    <span className="text-[11px] font-mono text-stone-600">{sc.term}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-600">
                    <span>Window: {sc.startDateTime.replace('T', ' ')} – {sc.endDateTime.replace('T', ' ')}</span>
                    <span>·</span>
                    <span>Total: {sc.totalTimeLimitMinutes} min</span>
                    <span>·</span>
                    <span>
                      Per-Item: {sc.perQuestionTimeLimitMinutes > 0 ? `${sc.perQuestionTimeLimitMinutes} min` : 'Off'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-500">
                    <span>Passing: <strong className="text-stone-800">{sc.passingScorePct}%</strong></span>
                    <span>·</span>
                    <span>Randomize: <strong className="text-stone-800">{sc.randomizeQuestions ? 'On' : 'Off'}</strong></span>
                    <span>·</span>
                    <span>Retake: <strong className="text-stone-800">{sc.allowRetake ? 'Allowed' : 'No'}</strong></span>
                    <span>·</span>
                    <span>Pulled LRNs: <strong className="font-mono text-[#661224]">{sc.assignedStudentLrns.length}</strong></span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
