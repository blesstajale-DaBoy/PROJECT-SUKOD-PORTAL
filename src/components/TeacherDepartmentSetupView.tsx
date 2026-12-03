import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Pencil,
  Plus,
  Save,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  CIVIL_STATUS_OPTIONS,
  Department,
  IPCRF_RATING_OPTIONS,
  JHS_GRADE_LEVELS,
  SectionAssessment,
  SHS_GRADE_LEVELS,
  SHS_SUBJECT_CATEGORIES,
  SHSSubjectCategory,
  TeacherProfile,
  TermOption,
  UserAccount,
} from '../types/assessment';
import {
  formatSubjectDisplayTitle,
  inferDepartmentFromGrade,
} from '../utils/calculations';

export interface TeacherProfileAssignmentDraft {
  department: Department;
  shsCategory?: SHSSubjectCategory;
  gradeLevel: string;
  term: TermOption;
  schoolYear: string;
  subject: string;
  subjectHeader: string;
  section: string;
}

export interface SaveTeacherProfilePayload {
  fullName: string;
  email: string;
  department: Department;
  adviserGradeLevel?: string;
  adviserSection?: string;
  profile: TeacherProfile;
  term: TermOption;
  schoolYear: string;
  newAssignments: TeacherProfileAssignmentDraft[];
}

interface TeacherDepartmentSetupViewProps {
  activeAccount: UserAccount;
  schoolYear: string;
  selectedTerm: TermOption;
  teacherAssessments: SectionAssessment[];
  onSaveTeacherProfile: (payload: SaveTeacherProfilePayload) => void;
  onRenameSubject: (
    oldSubjectHeader: string,
    nextConfig: {
      subject: string;
      department: Department;
      gradeLevel: string;
      shsCategory?: SHSSubjectCategory;
      term: TermOption;
      schoolYear: string;
    }
  ) => void;
  onDeleteSubject: (subjectHeader: string) => void;
  onEditSection?: (record: SectionAssessment) => void;
  onDeleteSection: (recordId: string) => void;
  onOpenSubjectSheet: (subjectHeader: string, term: TermOption) => void;
}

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

export const TeacherDepartmentSetupView: React.FC<TeacherDepartmentSetupViewProps> = ({
  activeAccount,
  schoolYear,
  selectedTerm,
  teacherAssessments,
  onSaveTeacherProfile,
  onRenameSubject,
  onDeleteSubject,
  onEditSection,
  onDeleteSection,
  onOpenSubjectSheet,
}) => {
  // Derive initial teacher profile from activeAccount.profile or first owned assessment row
  const latestProfile = useMemo<TeacherProfile>(() => {
    const rowProf = teacherAssessments[0]?.teacherProfile;
    return {
      name: activeAccount.profile?.name || rowProf?.name || activeAccount.name,
      age: activeAccount.profile?.age || rowProf?.age || '',
      sex: activeAccount.profile?.sex || rowProf?.sex || 'Female',
      civilStatus: activeAccount.profile?.civilStatus || rowProf?.civilStatus || 'Single',
      educationalAttainment:
        activeAccount.profile?.educationalAttainment || rowProf?.educationalAttainment || '',
      position: activeAccount.profile?.position || rowProf?.position || '',
      ipcrfSchoolYear:
        activeAccount.profile?.ipcrfSchoolYear || rowProf?.ipcrfSchoolYear || 'SY 2025-2026',
      ipcrfRating:
        activeAccount.profile?.ipcrfRating || rowProf?.ipcrfRating || 'Very Satisfactory',
    };
  }, [activeAccount, teacherAssessments]);

  // Account & Identity (same data fields as Create Teacher Account)
  const [fullName, setFullName] = useState<string>(activeAccount.name);
  const [email, setEmail] = useState<string>(activeAccount.email || '');

  // Department, Subject & Section You Teach
  const [department, setDepartment] = useState<Department>(
    activeAccount.department || teacherAssessments[0]?.department || 'JHS'
  );
  const [shsCategory, setShsCategory] = useState<SHSSubjectCategory>('Core Subject');
  const [gradeLevel, setGradeLevel] = useState<string>(
    (activeAccount.department || teacherAssessments[0]?.department) === 'SHS'
      ? 'Grade 11'
      : 'Grade 7'
  );
  const [term, setTerm] = useState<TermOption>(selectedTerm);
  const [manualSchoolYear, setManualSchoolYear] = useState<string>(schoolYear);
  const [subjectName, setSubjectName] = useState<string>('');
  const [sectionInput, setSectionInput] = useState<string>('');
  const [queuedAssignments, setQueuedAssignments] = useState<
    TeacherProfileAssignmentDraft[]
  >([]);

  // Profile of Subject Teacher fields (identical to Create Teacher Account)
  const [age, setAge] = useState<string>(latestProfile.age);
  const [sex, setSex] = useState<'Male' | 'Female'>(
    latestProfile.sex === 'Male' ? 'Male' : 'Female'
  );
  const [civilStatus, setCivilStatus] = useState<string>(latestProfile.civilStatus || 'Single');
  const [educationalAttainment, setEducationalAttainment] = useState<string>(
    latestProfile.educationalAttainment
  );
  const [position, setPosition] = useState<string>(latestProfile.position);
  const [ipcrfSchoolYear, setIpcrfSchoolYear] = useState<string>(
    latestProfile.ipcrfSchoolYear || 'SY 2025-2026'
  );
  const [ipcrfRating, setIpcrfRating] = useState<string>(
    latestProfile.ipcrfRating || 'Very Satisfactory'
  );
  const [adviserGrade, setAdviserGrade] = useState<string>(
    activeAccount.adviserGradeLevel || 'Grade 7'
  );
  const [adviserSection, setAdviserSection] = useState<string>(
    activeAccount.adviserSection || ''
  );

  const [feedback, setFeedback] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Sync form when switching teacher accounts
  useEffect(() => {
    setFullName(activeAccount.name);
    setEmail(activeAccount.email || '');
    const dept = activeAccount.department || teacherAssessments[0]?.department || 'JHS';
    setDepartment(dept);
    setGradeLevel(dept === 'SHS' ? 'Grade 11' : 'Grade 7');
    setAge(latestProfile.age);
    setSex(latestProfile.sex === 'Male' ? 'Male' : 'Female');
    setCivilStatus(latestProfile.civilStatus || 'Single');
    setEducationalAttainment(latestProfile.educationalAttainment);
    setPosition(latestProfile.position);
    setIpcrfSchoolYear(latestProfile.ipcrfSchoolYear || 'SY 2025-2026');
    setIpcrfRating(latestProfile.ipcrfRating || 'Very Satisfactory');
    setAdviserGrade(activeAccount.adviserGradeLevel || 'Grade 7');
    setAdviserSection(activeAccount.adviserSection || '');
  }, [activeAccount.id]);

  // Inline edit state for an existing assigned subject
  const [editingSubjectHeader, setEditingSubjectHeader] = useState<string | null>(null);
  const [editSubjectName, setEditSubjectName] = useState<string>('');
  const [editDept, setEditDept] = useState<Department>('JHS');
  const [editGrade, setEditGrade] = useState<string>('Grade 7');
  const [editShsCat, setEditShsCat] = useState<SHSSubjectCategory>('Core Subject');

  const allowedGrades = useMemo(
    () => (department === 'SHS' ? [...SHS_GRADE_LEVELS] : [...JHS_GRADE_LEVELS]),
    [department]
  );

  const editAllowedGrades = useMemo(
    () => (editDept === 'SHS' ? [...SHS_GRADE_LEVELS] : [...JHS_GRADE_LEVELS]),
    [editDept]
  );

  const handleDeptChange = (next: Department) => {
    setDepartment(next);
    if (
      next === 'SHS' &&
      !SHS_GRADE_LEVELS.includes(gradeLevel as 'Grade 11' | 'Grade 12')
    ) {
      setGradeLevel('Grade 11');
    } else if (
      next === 'JHS' &&
      !JHS_GRADE_LEVELS.includes(
        gradeLevel as 'Grade 7' | 'Grade 8' | 'Grade 9' | 'Grade 10'
      )
    ) {
      setGradeLevel('Grade 7');
    }
  };

  const liveSubjectHeader = useMemo(
    () => buildTeacherSubjectHeader(subjectName, gradeLevel, department),
    [subjectName, gradeLevel, department]
  );

  const liveEncodedSubjectTitle = useMemo(() => {
    if (!liveSubjectHeader) return '';
    return formatSubjectDisplayTitle(
      liveSubjectHeader,
      department,
      department === 'SHS' ? shsCategory : undefined
    );
  }, [liveSubjectHeader, department, shsCategory]);

  const buildDraftAssignmentsFromInputs = (): TeacherProfileAssignmentDraft[] => {
    const cleanSubject = subjectName.trim();
    const header = buildTeacherSubjectHeader(cleanSubject, gradeLevel, department);
    if (!header) return [];
    const parsedSections = sectionInput
      .split(/[;,\n]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (parsedSections.length === 0) return [];
    const cleanSy = manualSchoolYear.trim() || schoolYear;
    return parsedSections.map((sec) => ({
      department,
      shsCategory: department === 'SHS' ? shsCategory : undefined,
      gradeLevel,
      term,
      schoolYear: cleanSy,
      subject: cleanSubject.toUpperCase(),
      subjectHeader: header,
      section: sec,
    }));
  };

  const handleQueueAssignment = () => {
    setFormError(null);
    if (!subjectName.trim()) {
      setFormError('Please encode the Assigned Subject first before adding a Subject & Section row.');
      return;
    }
    const drafts = buildDraftAssignmentsFromInputs();
    if (drafts.length === 0) {
      setFormError('Please encode at least one Section you teach (e.g., Grade 8 Avocado, Grade 8 Apple).');
      return;
    }
    setQueuedAssignments((prev) => {
      const next = [...prev];
      for (const row of drafts) {
        const exists = next.some(
          (item) =>
            item.subjectHeader === row.subjectHeader &&
            item.gradeLevel === row.gradeLevel &&
            item.term === row.term &&
            item.section.toUpperCase() === row.section.toUpperCase()
        );
        if (!exists) next.push(row);
      }
      return next;
    });
    setSectionInput('');
  };

  const handleRemoveQueued = (idx: number) => {
    setQueuedAssignments((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFeedback(null);

    const cleanName = fullName.trim();
    if (!cleanName) {
      setFormError('Please enter your Full Name.');
      return;
    }

    // Combine queued rows + any currently typed subject/section
    const combined: TeacherProfileAssignmentDraft[] = [...queuedAssignments];
    const inlineDrafts = buildDraftAssignmentsFromInputs();
    for (const row of inlineDrafts) {
      const exists = combined.some(
        (item) =>
          item.subjectHeader === row.subjectHeader &&
          item.gradeLevel === row.gradeLevel &&
          item.term === row.term &&
          item.section.toUpperCase() === row.section.toUpperCase()
      );
      if (!exists) combined.push(row);
    }

    if (subjectName.trim() && combined.length === 0) {
      setFormError(
        'Please encode at least one Section you teach in "Add Section (Encode Section You Teach)".'
      );
      return;
    }

    const cleanSy = manualSchoolYear.trim() || schoolYear;
    const updatedProfile: TeacherProfile = {
      name: cleanName,
      age: age.trim(),
      sex,
      civilStatus: civilStatus || 'Single',
      educationalAttainment: educationalAttainment.trim(),
      position: position.trim(),
      ipcrfSchoolYear: ipcrfSchoolYear.trim() || 'SY 2025-2026',
      ipcrfRating: ipcrfRating || 'Very Satisfactory',
    };

    onSaveTeacherProfile({
      fullName: cleanName,
      email: email.trim().toLowerCase(),
      department,
      adviserGradeLevel: adviserSection.trim() ? adviserGrade : undefined,
      adviserSection: adviserSection.trim()
        ? adviserSection.trim().toUpperCase()
        : undefined,
      profile: updatedProfile,
      term,
      schoolYear: cleanSy,
      newAssignments: combined,
    });

    setFeedback(
      combined.length > 0
        ? `Saved Teacher Profile for ${cleanName} and added ${combined.length} Subject & Section row${
            combined.length === 1 ? '' : 's'
          } to the Profile of Subject Teachers table.`
        : `Updated Teacher Profile for ${cleanName} across all your Profile of Subject Teachers rows.`
    );
    setQueuedAssignments([]);
    setSectionInput('');
    setSubjectName('');
  };

  const startEditSubject = (subjHeader: string) => {
    const meta = activeAccount.subjectMeta?.[subjHeader];
    const sample = teacherAssessments.find((r) => r.subjectHeader === subjHeader);
    const detectedGrade =
      meta?.gradeLevel ||
      sample?.gradeLevel ||
      `Grade ${subjHeader.match(/(7|8|9|10|11|12)\b/)?.[1] || '7'}`;
    const detectedDept =
      meta?.department || sample?.department || inferDepartmentFromGrade(detectedGrade);

    setEditingSubjectHeader(subjHeader);
    setEditSubjectName(sample?.subject || subjHeader.split('-')[0].trim());
    setEditDept(detectedDept);
    setEditGrade(detectedGrade);
    setEditShsCat(meta?.shsCategory || sample?.shsCategory || 'Core Subject');
  };

  const handleSaveEditSubject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSubjectHeader || !editSubjectName.trim()) return;
    onRenameSubject(editingSubjectHeader, {
      subject: editSubjectName.trim(),
      department: editDept,
      gradeLevel: editGrade,
      shsCategory: editDept === 'SHS' ? editShsCat : undefined,
      term,
      schoolYear: manualSchoolYear.trim() || schoolYear,
    });
    setEditingSubjectHeader(null);
  };

  const subjectCards = useMemo(() => {
    return activeAccount.assignedSubjects.map((subjHeader) => {
      const meta = activeAccount.subjectMeta?.[subjHeader];
      const rows = teacherAssessments.filter((r) => r.subjectHeader === subjHeader);
      const sample = rows[0];
      const detectedGrade =
        meta?.gradeLevel ||
        sample?.gradeLevel ||
        `Grade ${subjHeader.match(/(7|8|9|10|11|12)\b/)?.[1] || '7'}`;
      const dept =
        meta?.department || sample?.department || inferDepartmentFromGrade(detectedGrade);
      const shsCat = dept === 'SHS' ? meta?.shsCategory || sample?.shsCategory : undefined;
      return {
        subjectHeader: subjHeader,
        department: dept,
        gradeLevel: detectedGrade,
        shsCategory: shsCat,
        displayTitle: formatSubjectDisplayTitle(subjHeader, dept, shsCat),
        rows,
      };
    });
  }, [activeAccount, teacherAssessments]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg sm:text-xl font-bold text-stone-900 tracking-tight">
          Teacher Profile
        </h1>
        <p className="mt-1 text-xs text-stone-500">
          Manage your complete Teacher Profile, Department, Assigned Subjects, and Sections taught. Every saved profile update and section automatically reflects in your own{' '}
          <strong>PROFILE OF SUBJECT TEACHERS</strong> table ({activeAccount.name}).
        </p>
      </div>

      {formError && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
          <span className="font-medium">{formError}</span>
          <button
            type="button"
            onClick={() => setFormError(null)}
            aria-label="Dismiss error"
            className="text-red-700 hover:text-red-950 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {feedback && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {feedback}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss"
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Teacher Profile Form — Matching Create Teacher Account Content */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-stone-200 rounded-lg overflow-hidden"
      >
        <div className="px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422]">
          <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#FBF1D6]" />
            Teacher Account &amp; Profile Details
          </h2>
          <p className="text-[11px] text-rose-100 mt-0.5">
            Same data fields as Create Teacher Account — automatically updates your Profile of Subject Teachers rows privately.
          </p>
        </div>

        <div className="p-5 space-y-5">
          {/* 1. Account Identity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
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
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@barobonhs.edu.ph"
                className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
              />
            </div>
          </div>

          {/* 2. Department, Subject & Section You Teach */}
          <div className="rounded-lg border border-stone-200 bg-[#FAF8F8] p-4 space-y-3.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#661224]">
              Department, Subject &amp; Section You Teach
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Department
                </label>
                <select
                  value={department}
                  onChange={(e) => handleDeptChange(e.target.value as Department)}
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
                  value={gradeLevel}
                  onChange={(e) => setGradeLevel(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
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
                  Term
                </label>
                <select
                  value={term}
                  onChange={(e) => setTerm(e.target.value as TermOption)}
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                >
                  <option value="Term 1">Term 1</option>
                  <option value="Term 2">Term 2</option>
                  <option value="Term 3">Term 3</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  School Year (Encode Manually)
                </label>
                <input
                  type="text"
                  value={manualSchoolYear}
                  onChange={(e) => setManualSchoolYear(e.target.value)}
                  placeholder="e.g. SY 2026–2027"
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                />
              </div>
            </div>

            {department === 'SHS' && (
              <div>
                <label className="block text-xs font-semibold text-[#661224] mb-1">
                  Subject&apos;s Category (Senior High School)
                </label>
                <select
                  value={shsCategory}
                  onChange={(e) => setShsCategory(e.target.value as SHSSubjectCategory)}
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
                value={subjectName}
                onChange={(e) => setSubjectName(e.target.value)}
                placeholder={
                  department === 'SHS'
                    ? 'e.g. UNDERSTANDING CULTURE, SOCIETY AND POLITICS'
                    : 'e.g. ENGLISH or MATHEMATICS'
                }
                className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
              />

              {/* Live Display of Encoded Subject directly below Assigned Subject */}
              {liveEncodedSubjectTitle && (
                <div className="mt-2 rounded-md border border-[#C99422]/45 bg-[#FEFAEE] px-3 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#7A5107]">
                    Encoded Subject Display Preview
                  </p>
                  <p className="mt-0.5 text-xs sm:text-sm font-extrabold text-[#661224]">
                    {liveEncodedSubjectTitle}
                  </p>
                  <p className="text-[11px] text-stone-600">
                    {term} · {manualSchoolYear.trim() || schoolYear}
                    {sectionInput.trim()
                      ? ` · Section(s): ${sectionInput
                          .split(/[;,\n]+/)
                          .map((s) => s.trim().toUpperCase())
                          .filter(Boolean)
                          .join(' | ')}`
                      : ''}
                  </p>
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
                  value={sectionInput}
                  onChange={(e) => setSectionInput(e.target.value)}
                  placeholder={
                    department === 'SHS'
                      ? 'e.g. 12 HUMSS-A, 12 HUMSS-B (separate multiple sections with comma)'
                      : 'e.g. Grade 8 Avocado, Grade 8 Apple (separate multiple with comma)'
                  }
                  className="flex-1 px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
                <button
                  type="button"
                  onClick={handleQueueAssignment}
                  className="inline-flex items-center justify-center gap-1 px-3.5 py-2 text-xs font-semibold text-[#661224] bg-white border border-[#661224]/35 rounded-md hover:bg-[#FDF5F7] whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Subject &amp; Section
                </button>
              </div>
              <p className="mt-1 text-[10px] text-stone-500">
                Teaching one subject across multiple grade levels or sections? Separate sections with commas or click{' '}
                <span className="font-semibold text-stone-700">+ Add Subject &amp; Section</span> — each section creates a separate row in{' '}
                <span className="font-semibold text-stone-700">PROFILE OF SUBJECT TEACHERS</span>.
              </p>
            </div>

            {queuedAssignments.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <p className="text-[10px] font-bold uppercase tracking-wider text-stone-600">
                  Queued New Rows for Profile of Subject Teachers ({queuedAssignments.length})
                </p>
                <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                  {queuedAssignments.map((item, idx) => (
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
                          · {item.gradeLevel} · {item.term} ·{' '}
                          <strong className="text-stone-800">{item.section}</strong>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveQueued(idx)}
                        title="Remove queued row"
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

          {/* 3. Profile of Subject Teacher Fields (Exact Match to Create Teacher Account) */}
          <div className="rounded-lg border border-stone-200 bg-[#FAF8F8] p-4 space-y-3.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#661224]">
              Profile of Subject Teacher (Auto-Populates Official Table)
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Age
                </label>
                <input
                  type="text"
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  placeholder="e.g. 32"
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Sex
                </label>
                <select
                  value={sex}
                  onChange={(e) => setSex(e.target.value as 'Male' | 'Female')}
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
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
                  value={civilStatus}
                  onChange={(e) => setCivilStatus(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                >
                  {CIVIL_STATUS_OPTIONS.map((cs) => (
                    <option key={cs} value={cs}>
                      {cs}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Educational Attainment
                </label>
                <input
                  type="text"
                  value={educationalAttainment}
                  onChange={(e) => setEducationalAttainment(e.target.value)}
                  placeholder="e.g. MAED-ELT (CAR) / BSED"
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Position
                </label>
                <input
                  type="text"
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                  placeholder="e.g. Teacher I / Teacher III / Master Teacher I"
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  IPCRF School Year
                </label>
                <input
                  type="text"
                  value={ipcrfSchoolYear}
                  onChange={(e) => setIpcrfSchoolYear(e.target.value)}
                  placeholder="e.g. SY 2025-2026"
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  IPCRF Adjectival Rating in Last Years
                </label>
                <select
                  value={ipcrfRating}
                  onChange={(e) => setIpcrfRating(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                >
                  {IPCRF_RATING_OPTIONS.map((rating) => (
                    <option key={rating} value={rating}>
                      {rating}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-stone-200">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Advisory Grade (Optional)
                </label>
                <select
                  value={adviserGrade}
                  onChange={(e) => setAdviserGrade(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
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
                  value={adviserSection}
                  onChange={(e) => setAdviserSection(e.target.value)}
                  placeholder="e.g. SAMPAGUITA"
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Save Teacher Profile &amp; Subject/Section
            </button>
          </div>
        </div>
      </form>

      {/* Teacher's Encoded Assigned Subjects & Sections */}
      <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#661224]" />
              My Assigned Subjects &amp; Sections ({subjectCards.length})
            </h3>
            <p className="text-[11px] text-stone-500">
              Private to {activeAccount.name}. Edit or delete assigned subjects and section rows anytime.
            </p>
          </div>
        </div>

        {subjectCards.length === 0 ? (
          <div className="p-8 text-center text-xs text-stone-500">
            No subjects encoded yet. Use the Teacher Profile form above to encode your Subject and Section.
          </div>
        ) : (
          <div className="divide-y divide-stone-200">
            {subjectCards.map((card) => (
              <div key={card.subjectHeader} className="p-4 sm:p-5 space-y-3">
                {editingSubjectHeader === card.subjectHeader ? (
                  <form
                    onSubmit={handleSaveEditSubject}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-[#FAF8F8] p-3 rounded-md border border-stone-200"
                  >
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                        Department
                      </label>
                      <select
                        value={editDept}
                        onChange={(e) => {
                          const next = e.target.value as Department;
                          setEditDept(next);
                          setEditGrade(next === 'SHS' ? 'Grade 11' : 'Grade 7');
                        }}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md"
                      >
                        <option value="JHS">JHS</option>
                        <option value="SHS">SHS</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                        Grade
                      </label>
                      <select
                        value={editGrade}
                        onChange={(e) => setEditGrade(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md"
                      >
                        {editAllowedGrades.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </div>
                    {editDept === 'SHS' && (
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                          SHS Category
                        </label>
                        <select
                          value={editShsCat}
                          onChange={(e) =>
                            setEditShsCat(e.target.value as SHSSubjectCategory)
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md"
                        >
                          {SHS_SUBJECT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div className={editDept === 'SHS' ? 'sm:col-span-4' : 'sm:col-span-5'}>
                      <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                        Subject Name
                      </label>
                      <input
                        type="text"
                        required
                        value={editSubjectName}
                        onChange={(e) => setEditSubjectName(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md"
                      />
                    </div>
                    <div className="sm:col-span-12 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingSubjectHeader(null)}
                        className="px-3 py-1.5 text-xs font-medium text-stone-600 bg-white border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Save Changes
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-[#661224]">
                        {card.displayTitle}
                      </h4>
                      <p className="text-[11px] text-stone-500">
                        {card.department === 'SHS'
                          ? 'Senior High School (SHS)'
                          : 'Junior High School (JHS)'}{' '}
                        · {card.gradeLevel}
                        {card.shsCategory ? ` · ${card.shsCategory}` : ''} ·{' '}
                        {card.rows.length} section record{card.rows.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenSubjectSheet(
                            card.subjectHeader,
                            card.rows[0]?.term || selectedTerm
                          )
                        }
                        className="px-2.5 py-1.5 text-xs font-semibold text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded-md hover:bg-[#661224] hover:text-white transition-colors cursor-pointer"
                      >
                        Open Results Table
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditSubject(card.subjectHeader)}
                        title="Edit Assigned Subject"
                        className="p-1.5 text-stone-500 hover:text-[#661224] hover:bg-stone-100 rounded-md transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSubject(card.subjectHeader)}
                        title="Delete Assigned Subject"
                        className="p-1.5 text-stone-500 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {card.rows.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#FAF6F7] border-b border-stone-200 text-[11px] text-[#661224]">
                          <th className="px-3 py-1.5 text-left font-semibold">Term</th>
                          <th className="px-3 py-1.5 text-left font-semibold">School Year</th>
                          <th className="px-3 py-1.5 text-left font-semibold">Subject</th>
                          <th className="px-3 py-1.5 text-left font-semibold">Section</th>
                          <th className="px-3 py-1.5 text-left font-semibold">Position</th>
                          <th className="px-3 py-1.5 text-left font-semibold">IPCRF Rating</th>
                          <th className="px-3 py-1.5 text-right font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {card.rows.map((r) => (
                          <tr key={r.id}>
                            <td className="px-3 py-1.5 font-medium text-stone-700">
                              {r.term}
                            </td>
                            <td className="px-3 py-1.5 text-stone-600">{r.schoolYear}</td>
                            <td className="px-3 py-1.5 font-medium text-stone-800">
                              {r.subjectHeader}
                            </td>
                            <td className="px-3 py-1.5 font-semibold text-[#661224]">
                              {r.section}
                            </td>
                            <td className="px-3 py-1.5 text-stone-600">
                              {r.teacherProfile.position || '—'}
                            </td>
                            <td className="px-3 py-1.5 text-stone-600">
                              {r.teacherProfile.ipcrfRating || '—'}
                            </td>
                            <td className="px-3 py-1.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                {onEditSection && (
                                  <button
                                    type="button"
                                    onClick={() => onEditSection(r)}
                                    className="text-[11px] font-medium text-[#661224] hover:underline cursor-pointer"
                                  >
                                    Edit Profile
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onDeleteSection(r.id)}
                                  className="text-[11px] font-medium text-red-700 hover:underline cursor-pointer"
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
