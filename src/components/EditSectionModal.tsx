import React, { useMemo, useState } from 'react';
import { Save, X } from 'lucide-react';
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
import { inferDepartmentFromGrade } from '../utils/calculations';

interface EditSectionModalProps {
  record: SectionAssessment | null;
  isNew?: boolean;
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

  const gradeNum = gradeLevel.replace(/\D/g, '') || (department === 'SHS' ? '11' : '7');
  const subjectHeader = `${subject.trim().toUpperCase() || 'SUBJECT'} - ${gradeNum}`;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!section.trim()) return;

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
      examStatus: record?.examStatus ?? 'pending',
      totalItems: record?.totalItems ?? 50,
      actualTakers: record?.actualTakers ?? 0,
      minScore: record?.minScore ?? 0,
      maxScore: record?.maxScore ?? 0,
      average: record?.average ?? 0,
      median: record?.median ?? 0,
      stdDeviation: record?.stdDeviation ?? 0,
      mps: record?.mps ?? 0,
      proficiency: record?.proficiency ?? EMPTY_PROFICIENCY,
      studentSubmissions: record?.studentSubmissions,
      itemResults: record?.itemResults,
      rawUploaded: record?.rawUploaded,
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
              Configure department, subject, grade level, section, and teacher profile for this assessment row.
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
              Save Section Row
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
