import React, { useMemo, useState } from 'react';
import { CheckCircle2, Save, X } from 'lucide-react';
import {
  CIVIL_STATUS_OPTIONS,
  Department,
  IPCRF_RATING_OPTIONS,
  JHS_GRADE_LEVELS,
  ProficiencyDistribution,
  SectionAssessment,
  SHS_GRADE_LEVELS,
  SHS_SUBJECT_CATEGORIES,
  SHSSubjectCategory,
  TeacherProfile,
  TermOption,
} from '../types/assessment';
import { SCHOOL_YEAR } from '../data/seedData';
import {
  inferDepartmentFromGrade,
  PROFICIENCY_BAND_META,
  round2,
} from '../utils/calculations';

interface EditSectionModalProps {
  record: SectionAssessment | null;
  isNew?: boolean;
  isAdminAccount?: boolean;
  defaultSubjectHeader?: string;
  defaultTeacherId?: string;
  defaultTeacherName?: string;
  defaultTeacherProfile?: TeacherProfile;
  defaultTerm?: TermOption;
  onClose: () => void;
  onSave: (record: SectionAssessment) => void;
}

const EMPTY_PROFICIENCY: ProficiencyDistribution = {
  highlyProficient: { male: 0, female: 0 },
  proficient: { male: 0, female: 0 },
  nearlyProficient: { male: 0, female: 0 },
  lowProficient: { male: 0, female: 0 },
  notProficient: { male: 0, female: 0 },
};

export const EditSectionModal: React.FC<EditSectionModalProps> = ({
  record,
  isNew = false,
  isAdminAccount = false,
  defaultSubjectHeader = 'ENGLISH - 7',
  defaultTeacherId = 'teacher-english',
  defaultTeacherName = '',
  defaultTeacherProfile,
  defaultTerm = 'Term 1',
  onClose,
  onSave,
}) => {
  const initialSubjectHeader = record?.subjectHeader || defaultSubjectHeader;
  const parts = initialSubjectHeader.split('-').map((s) => s.trim());
  const initialGrade = record?.gradeLevel || (parts[1] ? `Grade ${parts[1]}` : 'Grade 7');
  const initialDept: Department =
    record?.department || inferDepartmentFromGrade(initialGrade);

  const [department, setDepartment] = useState<Department>(initialDept);
  const [shsCategory, setShsCategory] = useState<SHSSubjectCategory>(
    record?.shsCategory || 'Core Subject'
  );
  const [subject, setSubject] = useState(record?.subject || parts[0] || 'ENGLISH');
  const [gradeLevel, setGradeLevel] = useState<string>(initialGrade);
  const [term, setTerm] = useState<TermOption>(record?.term || defaultTerm);
  const [section, setSection] = useState(record?.section || '');

  // Teacher Profile (auto-prefills from logged-in teacher when adding new row)
  const [teacherName, setTeacherName] = useState(
    record?.teacherProfile.name || defaultTeacherProfile?.name || defaultTeacherName
  );
  const [age, setAge] = useState(
    record?.teacherProfile.age || defaultTeacherProfile?.age || ''
  );
  const [sex, setSex] = useState(
    record?.teacherProfile.sex || defaultTeacherProfile?.sex || ''
  );
  const [civilStatus, setCivilStatus] = useState(
    record?.teacherProfile.civilStatus || defaultTeacherProfile?.civilStatus || 'Single'
  );
  const [educationalAttainment, setEducationalAttainment] = useState(
    record?.teacherProfile.educationalAttainment ||
      defaultTeacherProfile?.educationalAttainment ||
      ''
  );
  const [position, setPosition] = useState(
    record?.teacherProfile.position || defaultTeacherProfile?.position || ''
  );
  const [ipcrfSchoolYear, setIpcrfSchoolYear] = useState(
    record?.teacherProfile.ipcrfSchoolYear ||
      defaultTeacherProfile?.ipcrfSchoolYear ||
      'SY 2025-2026'
  );
  const [ipcrfRating, setIpcrfRating] = useState(
    record?.teacherProfile.ipcrfRating ||
      defaultTeacherProfile?.ipcrfRating ||
      'Very Satisfactory'
  );

  // Encoded Examination Results & Statistics
  const [totalItems, setTotalItems] = useState<string>(
    String(record?.totalItems ?? 50)
  );
  const [actualTakers, setActualTakers] = useState<string>(
    record && record.actualTakers > 0 ? String(record.actualTakers) : ''
  );
  const [minScore, setMinScore] = useState<string>(
    record && record.examStatus === 'completed' ? String(record.minScore) : ''
  );
  const [maxScore, setMaxScore] = useState<string>(
    record && record.examStatus === 'completed' ? String(record.maxScore) : ''
  );
  const [average, setAverage] = useState<string>(
    record && record.examStatus === 'completed' ? String(record.average) : ''
  );
  const [median, setMedian] = useState<string>(
    record && record.examStatus === 'completed' ? String(record.median) : ''
  );
  const [stdDeviation, setStdDeviation] = useState<string>(
    record && record.examStatus === 'completed' ? String(record.stdDeviation) : ''
  );
  const [mps, setMps] = useState<string>(
    record && record.examStatus === 'completed' ? String(record.mps) : ''
  );
  const [mpsManuallyEdited, setMpsManuallyEdited] = useState<boolean>(false);

  // Proficiency Levels (Male & Female per bracket)
  const [proficiency, setProficiency] = useState<ProficiencyDistribution>(() =>
    record?.proficiency
      ? {
          highlyProficient: { ...record.proficiency.highlyProficient },
          proficient: { ...record.proficiency.proficient },
          nearlyProficient: { ...record.proficiency.nearlyProficient },
          lowProficient: { ...record.proficiency.lowProficient },
          notProficient: { ...record.proficiency.notProficient },
        }
      : {
          highlyProficient: { ...EMPTY_PROFICIENCY.highlyProficient },
          proficient: { ...EMPTY_PROFICIENCY.proficient },
          nearlyProficient: { ...EMPTY_PROFICIENCY.nearlyProficient },
          lowProficient: { ...EMPTY_PROFICIENCY.lowProficient },
          notProficient: { ...EMPTY_PROFICIENCY.notProficient },
        }
  );

  const allowedGrades = useMemo(
    () => (department === 'SHS' ? [...SHS_GRADE_LEVELS] : [...JHS_GRADE_LEVELS]),
    [department]
  );

  const handleDepartmentChange = (nextDept: Department) => {
    setDepartment(nextDept);
    if (nextDept === 'SHS' && !SHS_GRADE_LEVELS.includes(gradeLevel as 'Grade 11' | 'Grade 12')) {
      setGradeLevel('Grade 11');
    } else if (
      nextDept === 'JHS' &&
      !JHS_GRADE_LEVELS.includes(gradeLevel as 'Grade 7' | 'Grade 8' | 'Grade 9' | 'Grade 10')
    ) {
      setGradeLevel('Grade 7');
    }
  };

  const handleAverageChange = (val: string) => {
    setAverage(val);
    if (!mpsManuallyEdited) {
      const avgNum = parseFloat(val);
      const itemsNum = parseFloat(totalItems);
      if (Number.isFinite(avgNum) && Number.isFinite(itemsNum) && itemsNum > 0) {
        setMps(String(round2((avgNum / itemsNum) * 100)));
      }
    }
  };

  const handleTotalItemsChange = (val: string) => {
    setTotalItems(val);
    if (!mpsManuallyEdited) {
      const avgNum = parseFloat(average);
      const itemsNum = parseFloat(val);
      if (Number.isFinite(avgNum) && Number.isFinite(itemsNum) && itemsNum > 0) {
        setMps(String(round2((avgNum / itemsNum) * 100)));
      }
    }
  };

  const handleProficiencyChange = (
    key: keyof ProficiencyDistribution,
    gender: 'male' | 'female',
    rawVal: string
  ) => {
    const parsed = Math.max(0, Math.floor(Number(rawVal) || 0));
    setProficiency((prev) => ({
      ...prev,
      [key]: {
        ...prev[key],
        [gender]: parsed,
      },
    }));
  };

  // Live computed totals for Proficiency preview
  const liveTotals = useMemo(() => {
    let totalMale = 0;
    let totalFemale = 0;
    const rows = PROFICIENCY_BAND_META.map((meta) => {
      const male = Math.max(0, Number(proficiency[meta.key]?.male) || 0);
      const female = Math.max(0, Number(proficiency[meta.key]?.female) || 0);
      const totalN = male + female;
      totalMale += male;
      totalFemale += female;
      return { ...meta, male, female, totalN };
    });
    const totalN = totalMale + totalFemale;
    const denom = totalN > 0 ? totalN : Math.max(0, Number(actualTakers) || 0);
    const bands = rows.map((r) => ({
      ...r,
      pct: denom > 0 ? (r.totalN / denom) * 100 : 0,
    }));
    const pScore = bands.reduce((sum, b) => sum + b.pct, 0);
    const mpsNum = Number(mps) || 0;
    const skewness = mpsNum - pScore;
    return { bands, totalMale, totalFemale, totalN, pScore, skewness };
  }, [proficiency, actualTakers, mps]);

  const gradeNum = gradeLevel.replace(/\D/g, '') || (department === 'SHS' ? '11' : '7');
  const subjectHeader = `${subject.trim().toUpperCase() || 'SUBJECT'} - ${gradeNum}`;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!section.trim()) return;

    const parsedTotalItems = Math.max(1, Number(totalItems) || 50);
    const parsedTakers =
      Number(actualTakers) > 0
        ? Math.floor(Number(actualTakers))
        : liveTotals.totalN;
    const parsedMin = Number(minScore) || 0;
    const parsedMax = Number(maxScore) || 0;
    const parsedAvg = round2(Number(average) || 0);
    const parsedMedian = round2(Number(median) || 0);
    const parsedStd = round2(Number(stdDeviation) || 0);
    const parsedMps =
      mps.trim() !== '' && Number.isFinite(Number(mps))
        ? round2(Number(mps))
        : parsedTotalItems > 0 && parsedAvg > 0
        ? round2((parsedAvg / parsedTotalItems) * 100)
        : 0;

    const savedRecord: SectionAssessment = {
      id: record?.id || `sec-${Date.now()}`,
      subject: subject.trim().toUpperCase() || 'ENGLISH',
      department,
      gradeLevel,
      shsCategory: department === 'SHS' ? shsCategory : undefined,
      subjectHeader,
      term,
      schoolYear: record?.schoolYear || SCHOOL_YEAR,
      section: section.trim().toUpperCase(),
      teacherId: record?.teacherId || defaultTeacherId,
      teacherProfile: {
        name: teacherName.trim(),
        age: age.trim(),
        sex: sex.trim(),
        civilStatus: civilStatus.trim(),
        educationalAttainment: educationalAttainment.trim(),
        position: position.trim(),
        ipcrfSchoolYear: ipcrfSchoolYear.trim() || 'SY 2025-2026',
        ipcrfRating: ipcrfRating.trim(),
      },
      // Admin modal only manages section & teacher profile; Teacher modal encodes & auto-reveals exam results
      examStatus: isAdminAccount ? (record?.examStatus ?? 'pending') : 'completed',
      totalItems: isAdminAccount ? (record?.totalItems ?? 50) : parsedTotalItems,
      actualTakers: isAdminAccount ? (record?.actualTakers ?? 0) : parsedTakers,
      minScore: isAdminAccount ? (record?.minScore ?? 0) : parsedMin,
      maxScore: isAdminAccount ? (record?.maxScore ?? 0) : parsedMax,
      average: isAdminAccount ? (record?.average ?? 0) : parsedAvg,
      median: isAdminAccount ? (record?.median ?? 0) : parsedMedian,
      stdDeviation: isAdminAccount ? (record?.stdDeviation ?? 0) : parsedStd,
      mps: isAdminAccount ? (record?.mps ?? 0) : parsedMps,
      proficiency: isAdminAccount
        ? (record?.proficiency ?? EMPTY_PROFICIENCY)
        : proficiency,
      studentSubmissions: record?.studentSubmissions,
      itemResults: record?.itemResults,
      rawUploaded: isAdminAccount ? record?.rawUploaded : undefined,
      sourceFileName: record?.sourceFileName,
      updatedAt: new Date().toISOString(),
    };

    onSave(savedRecord);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-stone-200 rounded-lg w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-start sm:items-center justify-between gap-2 px-4 sm:px-6 py-3.5 sm:py-4 bg-[#661224] text-white border-b-2 border-[#C99422]">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold">
              {isNew ? 'Add New Section Assessment Row' : `Edit Section Assessment Row — ${record?.section}`}
            </h2>
            <p className="text-[11px] sm:text-xs text-rose-100 mt-0.5">
              {isAdminAccount
                ? 'Configure department, subject, grade level, section, and teacher profile for this assessment row.'
                : 'Encode section details, teacher profile, and exam results. Saving automatically reveals this row in your Assessment Results table and the Admin Consolidated Assessment Results.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close editor"
            className="p-1.5 text-rose-100 hover:text-white hover:bg-white/10 rounded transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-6">
          {/* 1. Department, Subject & Section */}
          <div>
            <h3 className="text-xs font-bold text-[#661224] tracking-wide mb-3">
              1. Department, Subject &amp; Section
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 mb-1">
                  Department *
                </label>
                <select
                  value={department}
                  onChange={(e) => handleDepartmentChange(e.target.value as Department)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                >
                  <option value="JHS">JHS (Junior High School)</option>
                  <option value="SHS">SHS (Senior High School)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 mb-1">
                  Grade Level *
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

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 mb-1">Term *</label>
                <select
                  value={term}
                  onChange={(e) => setTerm(e.target.value as TermOption)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                >
                  <option value="Term 1">Term 1</option>
                  <option value="Term 2">Term 2</option>
                  <option value="Term 3">Term 3</option>
                </select>
              </div>

              {/* Conditional SHS Subject Category */}
              {department === 'SHS' && (
                <div className="sm:col-span-6">
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Subject&apos;s Category (Senior High School) *
                  </label>
                  <select
                    value={shsCategory}
                    onChange={(e) =>
                      setShsCategory(e.target.value as SHSSubjectCategory)
                    }
                    className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  >
                    {SHS_SUBJECT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-stone-600 mb-1">
                  Subject Name *
                </label>
                <input
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder={department === 'SHS' ? 'e.g. ORAL COMMUNICATION' : 'e.g. ENGLISH'}
                  className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-stone-600 mb-1">
                  Section *
                </label>
                <input
                  type="text"
                  required
                  placeholder={department === 'SHS' ? 'e.g. 11 HUMSS-A' : 'e.g. 7 ALAS-AS'}
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
            </div>
          </div>

          {/* 2. Profile of Subject Teacher */}
          <div>
            <h3 className="text-xs font-bold text-[#661224] tracking-wide mb-3">
              2. Profile of Subject Teacher
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-stone-600 mb-1">
                  Name of Subject Teacher
                </label>
                <input
                  type="text"
                  value={teacherName}
                  onChange={(e) => setTeacherName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
              <div className="sm:col-span-1">
                <label className="block text-xs font-medium text-stone-600 mb-1">Age</label>
                <input
                  type="text"
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  placeholder="e.g. 34"
                  className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 mb-1">Sex</label>
                <select
                  value={sex}
                  onChange={(e) => setSex(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                >
                  <option value="">Select</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 mb-1">
                  Civil Status
                </label>
                <select
                  value={civilStatus}
                  onChange={(e) => setCivilStatus(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                >
                  {CIVIL_STATUS_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 mb-1">
                  Educational Attainment
                </label>
                <input
                  type="text"
                  value={educationalAttainment}
                  onChange={(e) => setEducationalAttainment(e.target.value)}
                  placeholder="e.g. MAEd English"
                  className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 mb-1">Position</label>
                <input
                  type="text"
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                  placeholder="e.g. Teacher III"
                  className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>

              {/* Editable IPCRF School Year + Rating Dropdown */}
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-stone-600 mb-1">
                  IPCRF School Year
                </label>
                <input
                  type="text"
                  value={ipcrfSchoolYear}
                  onChange={(e) => setIpcrfSchoolYear(e.target.value)}
                  placeholder="e.g. SY 2025-2026"
                  className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-stone-600 mb-1">
                  IPCRF Adjectival Rating ({ipcrfSchoolYear || 'SY'})
                </label>
                <select
                  value={ipcrfRating}
                  onChange={(e) => setIpcrfRating(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                >
                  {IPCRF_RATING_OPTIONS.map((rating) => (
                    <option key={rating} value={rating}>
                      {rating}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 3. Assessment Results Data & Proficiency Levels (Teacher Account Only — Hidden in Admin Account) */}
          {!isAdminAccount && (
            <div className="space-y-4 pt-2 border-t border-stone-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-[#661224] tracking-wide">
                  3. Examination Results &amp; Proficiency Levels (Auto-Reveals Upon Save)
                </h3>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-0.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Auto-Reveals in Assessment Results &amp; Admin Consolidated Table
                </span>
              </div>

              {/* Score Summary Inputs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Total Items
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={totalItems}
                    onChange={(e) => handleTotalItemsChange(e.target.value)}
                    placeholder="50"
                    className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Actual Takers
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={actualTakers}
                    onChange={(e) => setActualTakers(e.target.value)}
                    placeholder={liveTotals.totalN > 0 ? String(liveTotals.totalN) : 'e.g. 42'}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Min Score
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={minScore}
                    onChange={(e) => setMinScore(e.target.value)}
                    placeholder="e.g. 18"
                    className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Max Score
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={maxScore}
                    onChange={(e) => setMaxScore(e.target.value)}
                    placeholder="e.g. 48"
                    className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Average Score
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={average}
                    onChange={(e) => handleAverageChange(e.target.value)}
                    placeholder="e.g. 36.5"
                    className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Median
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={median}
                    onChange={(e) => setMedian(e.target.value)}
                    placeholder="e.g. 37"
                    className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Std. Deviation
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={stdDeviation}
                    onChange={(e) => setStdDeviation(e.target.value)}
                    placeholder="e.g. 6.42"
                    className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    MPS (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    value={mps}
                    onChange={(e) => {
                      setMpsManuallyEdited(true);
                      setMps(e.target.value);
                    }}
                    placeholder="Auto from Avg"
                    className="w-full px-2.5 py-2 text-xs font-mono font-semibold text-[#661224] bg-[#FEFAEE] border border-[#DFC47F] rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
              </div>

              {/* Proficiency Levels Male / Female Breakdown */}
              <div className="border border-stone-200 rounded-md overflow-hidden">
                <div className="px-3.5 py-2 bg-[#FAF8F8] border-b border-stone-200 flex items-center justify-between text-[11px]">
                  <span className="font-bold text-stone-800">
                    Proficiency Levels (Male &amp; Female Learners)
                  </span>
                  <span className="text-stone-500 font-mono">
                    Total N &amp; % calculate automatically
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#FAF6F7] border-b border-stone-200 text-[11px] font-semibold text-[#661224]">
                        <th className="px-3 py-2 text-left">Proficiency Bracket</th>
                        <th className="px-2 py-2 text-center w-24">Male</th>
                        <th className="px-2 py-2 text-center w-24">Female</th>
                        <th className="px-2 py-2 text-center w-24">TOTAL N</th>
                        <th className="px-3 py-2 text-right w-28">PERCENTAGE (%)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200">
                      {liveTotals.bands.map((band) => (
                        <tr key={band.key} className="hover:bg-[#FDFBFA]">
                          <td className="px-3 py-2 font-medium text-stone-800">
                            {band.label}{' '}
                            <span className="text-[11px] text-stone-500 font-normal">
                              ({band.rangeLabel})
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <input
                              type="number"
                              min={0}
                              step={1}
                              aria-label={`${band.label} Male`}
                              value={band.male === 0 ? '' : band.male}
                              onChange={(e) =>
                                handleProficiencyChange(band.key, 'male', e.target.value)
                              }
                              placeholder="0"
                              className="w-16 px-2 py-1 text-xs font-mono text-center border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                            />
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <input
                              type="number"
                              min={0}
                              step={1}
                              aria-label={`${band.label} Female`}
                              value={band.female === 0 ? '' : band.female}
                              onChange={(e) =>
                                handleProficiencyChange(band.key, 'female', e.target.value)
                              }
                              placeholder="0"
                              className="w-16 px-2 py-1 text-xs font-mono text-center border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                            />
                          </td>
                          <td className="px-2 py-2 text-center font-mono font-bold text-stone-900">
                            {band.totalN}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-stone-700">
                            {band.pct.toFixed(2)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-[#FEFAEE] border-t border-[#DFC47F] font-semibold text-xs text-[#6B4605]">
                        <td className="px-3 py-2">
                          Total Learners · P-SCORE: {liveTotals.pScore.toFixed(2)}% · Skewness:{' '}
                          {liveTotals.skewness.toFixed(2)}
                        </td>
                        <td className="px-2 py-2 text-center font-mono">
                          {liveTotals.totalMale}
                        </td>
                        <td className="px-2 py-2 text-center font-mono">
                          {liveTotals.totalFemale}
                        </td>
                        <td className="px-2 py-2 text-center font-mono font-bold text-[#661224]">
                          {liveTotals.totalN}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-[#661224]">
                          {liveTotals.pScore.toFixed(2)}%
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3.5 bg-[#FAF8F8] border-t border-stone-200 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-stone-500">
            Sheet: <strong className="text-[#661224]">{subjectHeader}</strong> · {term}
          </span>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 sm:flex-initial px-4 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {isAdminAccount ? 'Save Section Row' : 'Save & Reveal Section Row'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
