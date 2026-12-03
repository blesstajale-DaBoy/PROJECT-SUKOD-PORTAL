import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Building2,
  CheckCircle2,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  Department,
  JHS_GRADE_LEVELS,
  SectionAssessment,
  SHS_GRADE_LEVELS,
  SHS_SUBJECT_CATEGORIES,
  SHSSubjectCategory,
  TermOption,
  UserAccount,
} from '../types/assessment';
import {
  formatSubjectDisplayTitle,
  inferDepartmentFromGrade,
} from '../utils/calculations';

interface TeacherDepartmentSetupViewProps {
  activeAccount: UserAccount;
  schoolYear: string;
  selectedTerm: TermOption;
  teacherAssessments: SectionAssessment[];
  onSaveSubjectAndSection: (payload: {
    department: Department;
    shsCategory?: SHSSubjectCategory;
    gradeLevel: string;
    term: TermOption;
    schoolYear: string;
    subject: string;
    section: string;
  }) => void;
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

export const TeacherDepartmentSetupView: React.FC<TeacherDepartmentSetupViewProps> = ({
  activeAccount,
  schoolYear,
  selectedTerm,
  teacherAssessments,
  onSaveSubjectAndSection,
  onRenameSubject,
  onDeleteSubject,
  onEditSection,
  onDeleteSection,
  onOpenSubjectSheet,
}) => {
  const [department, setDepartment] = useState<Department>(
    activeAccount.department || 'JHS'
  );
  const [shsCategory, setShsCategory] = useState<SHSSubjectCategory>('Core Subject');
  const [gradeLevel, setGradeLevel] = useState<string>(
    activeAccount.department === 'SHS' ? 'Grade 11' : 'Grade 7'
  );
  const [term, setTerm] = useState<TermOption>(selectedTerm);
  const [manualSchoolYear, setManualSchoolYear] = useState<string>(schoolYear);
  const [subjectName, setSubjectName] = useState<string>('');
  const [sectionName, setSectionName] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);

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
    if (next === 'SHS' && !SHS_GRADE_LEVELS.includes(gradeLevel as 'Grade 11' | 'Grade 12')) {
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

  const gradeNum = gradeLevel.replace(/\D/g, '') || (department === 'SHS' ? '11' : '7');
  const cleanedSubject = subjectName.trim();
  const previewSubjectHeader = cleanedSubject
    ? new RegExp(`\\b${gradeNum}\\b`).test(cleanedSubject)
      ? cleanedSubject.toUpperCase()
      : `${cleanedSubject.toUpperCase()} - ${gradeNum}`
    : department === 'SHS'
    ? `GENERAL MATHEMATICS - ${gradeNum}`
    : `ENGLISH - ${gradeNum}`;

  const previewTitle = formatSubjectDisplayTitle(
    previewSubjectHeader,
    department,
    department === 'SHS' ? shsCategory : undefined
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectName.trim() || !sectionName.trim()) return;

    onSaveSubjectAndSection({
      department,
      shsCategory: department === 'SHS' ? shsCategory : undefined,
      gradeLevel,
      term,
      schoolYear: manualSchoolYear.trim() || schoolYear,
      subject: subjectName.trim(),
      section: sectionName.trim(),
    });

    setFeedback(
      `Saved "${previewTitle}" · Section ${sectionName
        .trim()
        .toUpperCase()} (${term}, ${manualSchoolYear.trim() || schoolYear}) strictly to your Teacher account.`
    );
    setSectionName('');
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
          Department, Subject &amp; Section Setup
        </h1>
        <p className="mt-1 text-xs text-stone-500">
          Select your Department, Term, and School Year, then encode the Subjects and Sections you teach. Saved entries belong strictly to your Teacher account ({activeAccount.name}) and reflect automatically in the Profile of Subject Teachers table.
        </p>
      </div>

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

      {/* Encoding Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-stone-200 rounded-lg overflow-hidden"
      >
        <div className="px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422]">
          <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#FBF1D6]" />
            Encode Department, Term, School Year, Subject &amp; Section
          </h2>
          <p className="text-[11px] text-rose-100 mt-0.5">
            Only visible in your own Teacher account — automatically reflects in Subject &amp; Section columns under Profile of Subject Teachers.
          </p>
        </div>

        <div className="p-5 space-y-5">
          {/* Live Subject Title Preview */}
          <div className="bg-[#FAF6F7] border border-[#661224]/20 rounded-md px-4 py-3 text-center">
            <p className="text-[10px] font-semibold tracking-wider text-stone-500">
              LIVE ASSESSMENT SHEET TITLE PREVIEW
            </p>
            <p className="mt-1 text-sm sm:text-base font-bold text-[#661224]">
              {previewTitle}
            </p>
            <p className="mt-0.5 text-xs text-stone-600">
              {term} · {manualSchoolYear.trim() || schoolYear}
              {sectionName.trim() ? ` · Section ${sectionName.trim().toUpperCase()}` : ''}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Department */}
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Department *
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

            {/* SHS Subject Category (Auto-reveals when SHS selected) */}
            {department === 'SHS' && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#661224] mb-1">
                  Subject&apos;s Category (Senior High School) *
                </label>
                <select
                  value={shsCategory}
                  onChange={(e) =>
                    setShsCategory(e.target.value as SHSSubjectCategory)
                  }
                  className="w-full px-3 py-2 text-xs bg-[#FEFAEE] border border-[#DFC47F] rounded-md text-stone-900 font-medium focus:outline-none focus:border-[#661224]"
                >
                  {SHS_SUBJECT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Grade Level */}
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Grade Level *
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

            {/* Term */}
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Term *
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

            {/* School Year (Manual Encoding) */}
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                School Year (Encode Manually) *
              </label>
              <input
                type="text"
                required
                value={manualSchoolYear}
                onChange={(e) => setManualSchoolYear(e.target.value)}
                placeholder="e.g. SY 2026–2027"
                className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
              />
            </div>

            {/* Add Subject */}
            <div className="sm:col-span-2 lg:col-span-2">
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Add Subject (Encode Subject You Teach) *
              </label>
              <input
                type="text"
                required
                value={subjectName}
                onChange={(e) => setSubjectName(e.target.value)}
                placeholder={
                  department === 'SHS'
                    ? 'e.g. General Mathematics 11'
                    : 'e.g. English 7 or Mathematics 8'
                }
                className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
              />
            </div>

            {/* Add Section */}
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Add Section (Encode Section You Teach) *
              </label>
              <input
                type="text"
                required
                value={sectionName}
                onChange={(e) => setSectionName(e.target.value)}
                placeholder={
                  department === 'SHS' ? 'e.g. 11 STEM-A' : 'e.g. 7 CAPUYAN'
                }
                className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Save Subject &amp; Section to My Account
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
              Private to {activeAccount.name}. Edit or delete assigned subjects anytime.
            </p>
          </div>
        </div>

        {subjectCards.length === 0 ? (
          <div className="p-8 text-center text-xs text-stone-500">
            No subjects encoded yet. Use the form above to add your Department, Subject, and Section.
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
