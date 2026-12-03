import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardEdit,
  FileSpreadsheet,
  LayoutList,
  Lock,
  Pencil,
  PlayCircle,
  Printer,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  Department,
  SectionAssessment,
  SHSSubjectCategory,
  SubjectExamPackage,
  TermOption,
} from '../types/assessment';
import {
  computeSchoolSummary,
  computeSectionMetrics,
  formatCleanNum,
  formatNum,
  formatPct,
  formatSubjectDisplayTitle,
  getPScoreWeights,
  getSectionLeastLearnedCompetencies,
  inferDepartmentFromGrade,
} from '../utils/calculations';
import { exportSubjectToExcel } from '../utils/excelService';
import { ConsolidatedAssessmentChart } from './AssessmentAnalyticsCharts';

interface OfficialAssessmentTableProps {
  schoolName?: string;
  subjectHeader: string;
  term: string;
  schoolYear: string;
  records: SectionAssessment[];
  examPackages?: SubjectExamPackage[];
  department?: Department;
  shsCategory?: SHSSubjectCategory;
  selectedTermFilter?: TermOption | 'ALL';
  onChangeTermFilter?: (next: TermOption | 'ALL') => void;
  showGraph?: boolean;
  canEdit?: boolean;
  onEditSection?: (record: SectionAssessment) => void;
  onDeleteSection?: (recordId: string) => void;
  onConductExam?: (record: SectionAssessment) => void;
  onOpenUpload?: () => void;
}

export const OfficialAssessmentTable: React.FC<OfficialAssessmentTableProps> = ({
  schoolName = 'Barobo National High School',
  subjectHeader,
  term,
  schoolYear,
  records,
  examPackages = [],
  department,
  shsCategory,
  selectedTermFilter,
  onChangeTermFilter,
  showGraph = true,
  canEdit = true,
  onEditSection,
  onDeleteSection,
  onConductExam,
  onOpenUpload,
}) => {
  const [viewLayout, setViewLayout] = useState<'sheet' | 'structured'>('sheet');
  const [useRawUploaded, setUseRawUploaded] = useState(false);

  const visibleRecords = useMemo(() => {
    if (!selectedTermFilter || selectedTermFilter === 'ALL') return records;
    return records.filter((r) => r.term === selectedTermFilter);
  }, [records, selectedTermFilter]);

  const completedRecords = visibleRecords.filter((r) => r.examStatus === 'completed');
  const pendingRecords = visibleRecords.filter((r) => r.examStatus === 'pending');
  const anyHasRawOverrides = completedRecords.some(
    (r) => computeSectionMetrics(r, false).hasRawOverrides
  );
  const subjectSummary = computeSchoolSummary(visibleRecords, useRawUploaded);
  const sampleRec = visibleRecords[0] || records[0];
  const ipcrfSyHeader = sampleRec?.teacherProfile.ipcrfSchoolYear || 'SY 2025-2026';

  const resolvedDept: Department =
    sampleRec?.department ||
    department ||
    inferDepartmentFromGrade(sampleRec?.gradeLevel || subjectHeader);
  const resolvedShsCat =
    resolvedDept === 'SHS' ? sampleRec?.shsCategory || shsCategory : undefined;
  const resolvedSchoolYear = sampleRec?.schoolYear || schoolYear;
  const displayTermLabel =
    selectedTermFilter === 'ALL'
      ? 'All Terms (Term 1 – Term 3)'
      : selectedTermFilter || term;

  const formattedSubjectTitle = formatSubjectDisplayTitle(
    subjectHeader,
    resolvedDept,
    resolvedShsCat
  );

  return (
    <div className="space-y-5">
      <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
        {/* Centered Official Subject Header */}
        <div className="bg-[#661224] text-white px-4 sm:px-6 py-4 sm:py-5 text-center border-b-2 border-[#C99422]">
          <p className="text-[11px] sm:text-xs font-medium tracking-wider text-[#FBF1D6] opacity-90">
            {schoolName} · SUKOD Consolidated Assessment Results
          </p>
          <h2 className="mt-1 text-lg sm:text-2xl font-bold tracking-tight text-white">
            {formattedSubjectTitle}
          </h2>
          <p className="mt-1 text-xs sm:text-sm font-semibold text-[#FBF1D6]">
            {displayTermLabel} · {resolvedSchoolYear}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs text-rose-100">
            <span>
              {resolvedDept === 'SHS'
                ? 'Senior High School (SHS)'
                : 'Junior High School (JHS)'}
            </span>
            {resolvedShsCat && (
              <>
                <span aria-hidden="true">·</span>
                <span>{resolvedShsCat}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {completedRecords.length} of {visibleRecords.length} section
              {visibleRecords.length === 1 ? '' : 's'} revealed
            </span>
          </div>
        </div>

        {/* Table Toolbar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 px-3.5 sm:px-5 py-3 bg-[#FAF8F8] border-b border-stone-200">
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {/* Segmented View Toggle */}
            <div className="inline-flex items-center p-0.5 bg-stone-200/80 rounded-md w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setViewLayout('sheet')}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewLayout === 'sheet'
                    ? 'bg-white text-[#661224] shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                Official Sheet
              </button>
              <button
                type="button"
                onClick={() => setViewLayout('structured')}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewLayout === 'structured'
                    ? 'bg-white text-[#661224] shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <LayoutList className="w-3.5 h-3.5" />
                Summary View
              </button>
            </div>

            {/* Term Filter Segmented Control */}
            {onChangeTermFilter && selectedTermFilter && (
              <div className="grid grid-cols-4 sm:inline-flex items-center p-0.5 bg-stone-200/80 rounded-md w-full sm:w-auto">
                {(['Term 1', 'Term 2', 'Term 3', 'ALL'] as const).map((tOpt) => (
                  <button
                    key={tOpt}
                    type="button"
                    onClick={() => onChangeTermFilter(tOpt)}
                    className={`px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedTermFilter === tOpt
                        ? 'bg-white text-[#661224] shadow-xs font-semibold'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {tOpt === 'ALL' ? 'All Terms' : tOpt}
                  </button>
                ))}
              </div>
            )}

            {anyHasRawOverrides && (
              <div className="grid grid-cols-2 sm:inline-flex items-center p-0.5 bg-stone-200/80 rounded-md w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setUseRawUploaded(false)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    !useRawUploaded
                      ? 'bg-white text-[#661224] shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Auto-Computed
                </button>
                <button
                  type="button"
                  onClick={() => setUseRawUploaded(true)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    useRawUploaded
                      ? 'bg-white text-[#661224] shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Raw Uploaded
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              type="button"
              disabled={completedRecords.length === 0}
              onClick={() =>
                exportSubjectToExcel(
                  subjectHeader,
                  displayTermLabel,
                  resolvedSchoolYear,
                  completedRecords,
                  useRawUploaded
                )
              }
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#661224]" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-stone-600" />
              Print / PDF
            </button>
          </div>
        </div>

        {/* Mobile Swipe Hint for Wide Official Sheet */}
        {viewLayout === 'sheet' && visibleRecords.length > 0 && (
          <div className="no-print md:hidden px-3.5 py-2 bg-[#FEFAEE] border-b border-[#DFC47F]/60 flex items-center justify-between gap-2 text-[11px] text-[#7A5107]">
            <span>Swipe horizontally to inspect all official columns</span>
            <button
              type="button"
              onClick={() => setViewLayout('structured')}
              className="font-semibold underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Mobile Summary
            </button>
          </div>
        )}

        {/* Empty State */}
        {visibleRecords.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-semibold text-stone-800">
              No assessment records found for {formattedSubjectTitle} ({displayTermLabel})
            </p>
            <p className="mt-1 text-xs text-stone-500 max-w-md mx-auto">
              Encode your Department, Subject, and Section or upload your Barobo NHS Excel workbook to display and reveal the official proficiency table.
            </p>
            {onOpenUpload && (
              <button
                type="button"
                onClick={onOpenUpload}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Upload Excel Assessment Data
              </button>
            )}
          </div>
        ) : viewLayout === 'sheet' ? (
          /* ==================== OFFICIAL WIDE MULTI-HEADER SHEET VIEW ==================== */
          <div>
            <div className="overflow-x-auto sheet-scroll">
              <table className="w-full border-collapse text-xs">
                <thead>
                  {/* Row 1: Primary Group Headers */}
                  <tr className="bg-[#661224] text-white">
                    <th
                      rowSpan={3}
                      className="sticky left-0 z-20 bg-[#661224] border border-[#8E2A3F] px-3 py-2 text-left font-bold min-w-[118px]"
                    >
                      SECTIONS
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[74px]"
                    >
                      TERM
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-3 py-2 text-left font-bold min-w-[148px]"
                    >
                      NAME OF SUBJECT TEACHERS
                    </th>
                    <th
                      colSpan={canEdit ? 9 : 8}
                      className="border border-[#8E2A3F] px-2 py-2 text-center font-bold bg-[#7B162C]"
                    >
                      PROFILE OF SUBJECT TEACHERS
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[68px]"
                    >
                      Actual Takers
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[60px]"
                    >
                      Min. Score
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[60px]"
                    >
                      Max. Score
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[66px]"
                    >
                      Average
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[62px]"
                    >
                      Median
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[70px]"
                    >
                      Std. Deviation
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[88px] bg-[#865B0A] text-white"
                    >
                      Mean Percentage Score (MPS)
                    </th>
                    <th
                      colSpan={20}
                      className="border border-[#8E2A3F] px-2 py-2 text-center font-bold bg-[#7B162C]"
                    >
                      PROFICIENCY LEVELS
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[78px]"
                    >
                      TOTAL N OF TAKERS
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[86px] bg-[#865B0A] text-white"
                    >
                      PERCENTAGE OF TOTAL TAKERS (%)
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[76px] bg-[#865B0A] text-white"
                    >
                      P-SCORE
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[76px]"
                    >
                      SKEWNESS
                    </th>
                    <th
                      rowSpan={3}
                      className="border border-[#8E2A3F] px-3 py-2 text-left font-bold min-w-[200px] bg-[#7B162C]"
                    >
                      LEAST LEARNED COMPETENCIES
                    </th>
                    {canEdit && (
                      <th
                        rowSpan={3}
                        className="no-print border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[96px]"
                      >
                        ACTION
                      </th>
                    )}
                  </tr>

                  {/* Row 2: Teacher Profile Fields (including Subject & Section) + 5 Proficiency Bands */}
                  <tr className="bg-[#7B162C] text-white text-[11px]">
                    <th rowSpan={2} className="border border-[#8E2A3F] px-2.5 py-1.5 text-left font-semibold min-w-[140px]">
                      SUBJECT
                    </th>
                    <th rowSpan={2} className="border border-[#8E2A3F] px-2.5 py-1.5 text-left font-semibold min-w-[100px]">
                      SECTION
                    </th>
                    <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold min-w-[46px]">
                      AGE
                    </th>
                    <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold min-w-[60px]">
                      SEX
                    </th>
                    <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold min-w-[78px]">
                      CIVIL STATUS
                    </th>
                    <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold min-w-[120px]">
                      EDUCATIONAL ATTAINMENT
                    </th>
                    <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold min-w-[96px]">
                      POSITION
                    </th>
                    <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold min-w-[138px]">
                      IPCRF ADJECTIVAL RATING ({ipcrfSyHeader})
                    </th>
                    {canEdit && (
                      <th rowSpan={2} className="no-print border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold min-w-[84px]">
                        EDIT / DELETE
                      </th>
                    )}

                    <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                      Highly Proficient (100%–90%)
                    </th>
                    <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                      Proficient (89%–75%)
                    </th>
                    <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                      Nearly Proficient (74%–50%)
                    </th>
                    <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                      Low Proficient (49%–25%)
                    </th>
                    <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                      Not Proficient (24%–0%)
                    </th>
                  </tr>

                  {/* Row 3: MALE / FEMALE / TOTAL N / PERCENTAGE (%) for each of the 5 bands */}
                  <tr className="bg-[#911D37] text-white text-[10px]">
                    {[0, 1, 2, 3, 4].map((bandIdx) => (
                      <React.Fragment key={bandIdx}>
                        <th className="border border-[#A43850] px-2 py-1 text-center font-semibold min-w-[46px]">
                          MALE
                        </th>
                        <th className="border border-[#A43850] px-2 py-1 text-center font-semibold min-w-[54px]">
                          FEMALE
                        </th>
                        <th className="border border-[#A43850] px-2 py-1 text-center font-semibold min-w-[58px]">
                          TOTAL N
                        </th>
                        <th className="border border-[#A43850] px-2 py-1 text-center font-semibold min-w-[82px] bg-[#93640C] text-[#FEFAEE] whitespace-nowrap">
                          PERCENTAGE (%)
                        </th>
                      </React.Fragment>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {visibleRecords.map((rec, rowIndex) => {
                    const isAlt = rowIndex % 2 === 1;
                    const rowBg = isAlt ? 'bg-[#FDF5F7]' : 'bg-white';
                    const recDept = rec.department || inferDepartmentFromGrade(rec.gradeLevel);
                    const recSubjectDisplay = formatSubjectDisplayTitle(
                      rec.subjectHeader,
                      recDept,
                      rec.shsCategory
                    );
                    const leastLearnedList = getSectionLeastLearnedCompetencies(rec, examPackages);
                    const leastLearned =
                      leastLearnedList.length > 0 ? leastLearnedList.join('; ') : '—';

                    if (rec.examStatus === 'pending') {
                      return (
                        <tr key={rec.id} className={`${rowBg} hover:bg-[#F8E8EC]/60 transition-colors`}>
                          <td
                            className={`sticky left-0 z-10 ${rowBg} border border-stone-200 px-3 py-3 font-semibold text-[#661224] whitespace-nowrap`}
                          >
                            {rec.section}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-3 text-center font-medium text-stone-700 whitespace-nowrap">
                            {rec.term}
                          </td>
                          <td className="border border-stone-200 px-3 py-3 text-stone-700 whitespace-nowrap">
                            {rec.teacherProfile.name || '—'}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-3 font-medium text-stone-800 whitespace-nowrap">
                            {recSubjectDisplay}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-3 font-semibold text-[#661224] whitespace-nowrap">
                            {rec.section}
                          </td>
                          <td className="border border-stone-200 px-2 py-3 text-center text-stone-700 font-mono tabular-nums">
                            {rec.teacherProfile.age || '—'}
                          </td>
                          <td className="border border-stone-200 px-2 py-3 text-center text-stone-700 whitespace-nowrap">
                            {rec.teacherProfile.sex || '—'}
                          </td>
                          <td className="border border-stone-200 px-2 py-3 text-center text-stone-700 whitespace-nowrap">
                            {rec.teacherProfile.civilStatus || '—'}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-3 text-stone-700 whitespace-nowrap">
                            {rec.teacherProfile.educationalAttainment || '—'}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-3 text-stone-700 whitespace-nowrap">
                            {rec.teacherProfile.position || '—'}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-3 text-stone-700 whitespace-nowrap">
                            {rec.teacherProfile.ipcrfRating
                              ? `${rec.teacherProfile.ipcrfRating}${
                                  rec.teacherProfile.ipcrfSchoolYear
                                    ? ` (${rec.teacherProfile.ipcrfSchoolYear})`
                                    : ''
                                }`
                              : '—'}
                          </td>
                          {canEdit && (
                            <td className="no-print border border-stone-200 px-2 py-2 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {onEditSection && (
                                  <button
                                    type="button"
                                    title="Edit Teacher Profile"
                                    onClick={() => onEditSection(rec)}
                                    className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded hover:bg-[#661224] hover:text-white transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Edit
                                  </button>
                                )}
                                {onDeleteSection && (
                                  <button
                                    type="button"
                                    title="Delete Teacher Profile Row"
                                    onClick={() => onDeleteSection(rec.id)}
                                    className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-700 hover:text-white transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    Delete
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                          <td
                            colSpan={32}
                            className="border border-stone-200 px-4 py-3 text-left"
                          >
                            <div className="flex flex-wrap items-center gap-3">
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-600">
                                <Lock className="w-3.5 h-3.5 text-[#93640C]" />
                                Awaiting exam completion — results table will reveal automatically once the exam is taken or uploaded.
                              </span>
                              {onConductExam && (
                                <button
                                  type="button"
                                  onClick={() => onConductExam(rec)}
                                  className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#661224] rounded hover:bg-[#7B162C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <PlayCircle className="w-3.5 h-3.5" />
                                  Take Online Exam to Reveal
                                </button>
                              )}
                            </div>
                          </td>
                          {canEdit && (
                            <td className="no-print border border-stone-200 px-2 py-2 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {onEditSection && (
                                  <button
                                    type="button"
                                    title="Edit Teacher Profile"
                                    onClick={() => onEditSection(rec)}
                                    className="p-1.5 text-stone-500 hover:text-[#661224] hover:bg-stone-100 rounded transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {onDeleteSection && (
                                  <button
                                    type="button"
                                    title="Delete Section Record"
                                    onClick={() => onDeleteSection(rec.id)}
                                    className="p-1.5 text-stone-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    }

                    const m = computeSectionMetrics(rec, useRawUploaded);

                    return (
                      <tr
                        key={rec.id}
                        className={`${rowBg} hover:bg-[#F8E8EC]/70 transition-colors`}
                      >
                        <td
                          className={`sticky left-0 z-10 ${rowBg} border border-stone-200 px-3 py-2.5 font-semibold text-[#661224] whitespace-nowrap`}
                        >
                          {rec.section}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-center font-medium text-stone-700 whitespace-nowrap">
                          {rec.term}
                        </td>
                        <td className="border border-stone-200 px-3 py-2.5 text-stone-800 whitespace-nowrap">
                          {rec.teacherProfile.name || '—'}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 font-medium text-stone-800 whitespace-nowrap">
                          {recSubjectDisplay}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 font-semibold text-[#661224] whitespace-nowrap">
                          {rec.section}
                        </td>
                        <td className="border border-stone-200 px-2 py-2.5 text-center text-stone-700 font-mono tabular-nums">
                          {rec.teacherProfile.age || '—'}
                        </td>
                        <td className="border border-stone-200 px-2 py-2.5 text-center text-stone-700 whitespace-nowrap">
                          {rec.teacherProfile.sex || '—'}
                        </td>
                        <td className="border border-stone-200 px-2 py-2.5 text-center text-stone-700 whitespace-nowrap">
                          {rec.teacherProfile.civilStatus || '—'}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-stone-700 whitespace-nowrap">
                          {rec.teacherProfile.educationalAttainment || '—'}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-stone-700 whitespace-nowrap">
                          {rec.teacherProfile.position || '—'}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-stone-700 whitespace-nowrap">
                          {rec.teacherProfile.ipcrfRating
                            ? `${rec.teacherProfile.ipcrfRating}${
                                rec.teacherProfile.ipcrfSchoolYear
                                  ? ` (${rec.teacherProfile.ipcrfSchoolYear})`
                                  : ''
                              }`
                            : '—'}
                        </td>
                        {canEdit && (
                          <td className="no-print border border-stone-200 px-2 py-2 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {onEditSection && (
                                <button
                                  type="button"
                                  title="Edit Teacher Profile"
                                  onClick={() => onEditSection(rec)}
                                  className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded hover:bg-[#661224] hover:text-white transition-colors cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Edit
                                </button>
                              )}
                              {onDeleteSection && (
                                <button
                                  type="button"
                                  title="Delete Teacher Profile Row"
                                  onClick={() => onDeleteSection(rec.id)}
                                  className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-700 hover:text-white transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Delete
                                </button>
                              )}
                            </div>
                          </td>
                        )}

                        {/* Exam Statistics */}
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold text-stone-900">
                          {rec.actualTakers || m.totalNOfTakers}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-700">
                          {formatCleanNum(rec.minScore)}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-700">
                          {formatCleanNum(rec.maxScore)}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-700">
                          {formatCleanNum(rec.average)}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-700">
                          {formatCleanNum(rec.median)}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-700">
                          {formatCleanNum(rec.stdDeviation)}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                          {formatPct(m.mps)}
                        </td>

                        {/* 5 Proficiency Bands */}
                        {m.bands.map((band) => (
                          <React.Fragment key={band.key}>
                            <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums text-stone-700">
                              {band.male}
                            </td>
                            <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums text-stone-700">
                              {band.female}
                            </td>
                            <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums font-semibold text-stone-900">
                              {band.totalN}
                            </td>
                            <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums font-medium bg-[#FEFAEE] text-[#93640C]">
                              {formatPct(band.percentage)}
                            </td>
                          </React.Fragment>
                        ))}

                        {/* Summary Indicators */}
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold text-stone-900">
                          {formatCleanNum(m.totalNOfTakers)}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                          {formatPct(m.percentageOfTotalTakers)}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                          {formatNum(m.pScore, 2)}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold text-stone-900">
                          {formatNum(m.skewness, 2)}
                        </td>

                        {/* Least Learned Competencies (Between SKEWNESS and ACTION) */}
                        <td className="border border-stone-200 px-3 py-2.5 text-left text-[11px] text-stone-700 max-w-[240px]">
                          <span className="line-clamp-2" title={leastLearned}>
                            {leastLearned}
                          </span>
                        </td>

                        {canEdit && (
                          <td className="no-print border border-stone-200 px-2 py-2 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {onConductExam && (
                                <button
                                  type="button"
                                  title="Record / Re-take Exam Scores"
                                  onClick={() => onConductExam(rec)}
                                  className="p-1.5 text-stone-500 hover:text-[#661224] hover:bg-stone-100 rounded transition-colors cursor-pointer"
                                >
                                  <ClipboardEdit className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {onEditSection && (
                                <button
                                  type="button"
                                  title="Edit Teacher Profile"
                                  onClick={() => onEditSection(rec)}
                                  className="p-1.5 text-stone-500 hover:text-[#661224] hover:bg-stone-100 rounded transition-colors cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {onDeleteSection && (
                                <button
                                  type="button"
                                  title="Delete Section Record"
                                  onClick={() => onDeleteSection(rec.id)}
                                  className="p-1.5 text-stone-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}

                  {/* Subject-Level Auto-Calculated Proficiency Summary Row */}
                  {completedRecords.length > 0 && (
                    <tr className="bg-[#661224] text-white font-semibold">
                      <td className="sticky left-0 z-10 bg-[#661224] border border-[#8E2A3F] px-3 py-2.5 whitespace-nowrap">
                        SUBJECT TOTAL
                      </td>
                      <td
                        colSpan={canEdit ? 11 : 10}
                        className="border border-[#8E2A3F] px-3 py-2.5 text-left font-normal text-rose-100 whitespace-nowrap"
                      >
                        {subjectSummary.completedSections} of {subjectSummary.totalSections} section
                        {subjectSummary.totalSections === 1 ? '' : 's'} completed · Male:{' '}
                        <span className="font-mono font-semibold text-white">
                          {subjectSummary.totalMale}
                        </span>{' '}
                        · Female:{' '}
                        <span className="font-mono font-semibold text-white">
                          {subjectSummary.totalFemale}
                        </span>
                      </td>
                      <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {subjectSummary.totalTakers}
                      </td>
                      <td
                        colSpan={5}
                        className="border border-[#8E2A3F] px-2.5 py-2.5 text-center text-[11px] font-normal text-rose-100"
                      >
                        Avg MPS →
                      </td>
                      <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                        {formatPct(subjectSummary.avgMps)}
                      </td>
                      {(
                        [
                          subjectSummary.bandTotals.highlyProficient,
                          subjectSummary.bandTotals.proficient,
                          subjectSummary.bandTotals.nearlyProficient,
                          subjectSummary.bandTotals.lowProficient,
                          subjectSummary.bandTotals.notProficient,
                        ] as const
                      ).map((band, bIdx) => (
                        <React.Fragment key={bIdx}>
                          <td className="border border-[#8E2A3F] px-2 py-2.5 text-right font-mono tabular-nums">
                            {band.male}
                          </td>
                          <td className="border border-[#8E2A3F] px-2 py-2.5 text-right font-mono tabular-nums">
                            {band.female}
                          </td>
                          <td className="border border-[#8E2A3F] px-2 py-2.5 text-right font-mono tabular-nums">
                            {band.totalN}
                          </td>
                          <td className="border border-[#8E2A3F] px-2 py-2.5 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                            {formatPct(band.pct)}
                          </td>
                        </React.Fragment>
                      ))}
                      <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {subjectSummary.totalProficiencyN}
                      </td>
                      <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                        {formatPct(subjectSummary.totalProficiencyPct)}
                      </td>
                      <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                        {formatNum(subjectSummary.avgPScore, 2)}
                      </td>
                      <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums">
                        {formatNum(subjectSummary.avgSkewness, 2)}
                      </td>
                      <td className="border border-[#8E2A3F] px-3 py-2.5 text-left text-[11px] font-normal text-rose-100 whitespace-nowrap">
                        Item Analysis Linked
                      </td>
                      {canEdit && (
                        <td className="no-print border border-[#8E2A3F] px-2 py-2.5 text-center text-[11px] font-normal text-rose-200">
                          Auto-Sum
                        </td>
                      )}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Horizontal Scroll Hint & Formula Legend */}
            <div className="px-3.5 sm:px-5 py-3 bg-[#FAF8F8] border-t border-stone-200 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 text-[11px] text-stone-500">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>
                  <strong className="text-stone-700">TOTAL N</strong> = MALE + FEMALE
                </span>
                <span>
                  <strong className="text-stone-700">PERCENTAGE (%)</strong> = (TOTAL N ÷ Sum of all Male &amp; Female) × 100
                </span>
                <span>
                  <strong className="text-stone-700">P-SCORE</strong> = Weighted Sum of Proficiency % (30 items: 28/25/19/11/3 · 50 items: 48/41/31/19/6 · 60 items: 58/49/37/20/7)
                </span>
                <span>
                  <strong className="text-stone-700">Skewness</strong> = 3 × (Mean − Median) ÷ Std. Dev.
                </span>
              </div>
              <span className="no-print text-stone-400">
                Scroll horizontally to inspect all 43 official columns
              </span>
            </div>
          </div>
        ) : (
          /* ==================== STRUCTURED STACKED SUMMARY VIEW ==================== */
          <div className="divide-y divide-stone-200">
            {visibleRecords.map((rec) => {
              const recDept = rec.department || inferDepartmentFromGrade(rec.gradeLevel);
              const recSubjectDisplay = formatSubjectDisplayTitle(
                rec.subjectHeader,
                recDept,
                rec.shsCategory
              );
              const leastLearnedList = getSectionLeastLearnedCompetencies(rec, examPackages);
              const leastLearned =
                leastLearnedList.length > 0 ? leastLearnedList.join('; ') : '—';

              if (rec.examStatus === 'pending') {
                return (
                  <div key={rec.id} className="p-6 space-y-4 bg-[#FAF8F8]">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h3 className="text-base font-bold text-[#661224]">
                          {rec.section} · {rec.term}
                        </h3>
                        <p className="mt-1 text-xs text-stone-600 flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-[#93640C]" />
                          Exam pending — complete or upload exam results to reveal this section&apos;s proficiency table.
                        </p>
                      </div>
                      <div className="no-print flex flex-wrap items-center gap-2">
                        {onConductExam && (
                          <button
                            type="button"
                            onClick={() => onConductExam(rec)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
                          >
                            <PlayCircle className="w-4 h-4" />
                            Take / Record Exam
                          </button>
                        )}
                        {canEdit && onEditSection && (
                          <button
                            type="button"
                            onClick={() => onEditSection(rec)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#661224] bg-white border border-[#661224]/30 rounded-md hover:bg-[#FDF5F7] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit Profile
                          </button>
                        )}
                        {canEdit && onDeleteSection && (
                          <button
                            type="button"
                            onClick={() => onDeleteSection(rec.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#7B162C] text-white text-[11px]">
                            <th className="border border-[#8E2A3F] px-2.5 py-1.5 text-left">TEACHER</th>
                            <th className="border border-[#8E2A3F] px-2.5 py-1.5 text-left">SUBJECT</th>
                            <th className="border border-[#8E2A3F] px-2.5 py-1.5 text-left">SECTION</th>
                            <th className="border border-[#8E2A3F] px-2 py-1.5 text-center">AGE</th>
                            <th className="border border-[#8E2A3F] px-2 py-1.5 text-center">SEX</th>
                            <th className="border border-[#8E2A3F] px-2 py-1.5 text-center">CIVIL STATUS</th>
                            <th className="border border-[#8E2A3F] px-2.5 py-1.5 text-left">EDUCATIONAL ATTAINMENT</th>
                            <th className="border border-[#8E2A3F] px-2.5 py-1.5 text-left">POSITION</th>
                            <th className="border border-[#8E2A3F] px-2.5 py-1.5 text-left">
                              IPCRF RATING ({rec.teacherProfile.ipcrfSchoolYear || 'SY 2025-2026'})
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr className="bg-white">
                            <td className="border border-stone-200 px-2.5 py-2 text-stone-800">{rec.teacherProfile.name || '—'}</td>
                            <td className="border border-stone-200 px-2.5 py-2 font-medium text-stone-800">{recSubjectDisplay}</td>
                            <td className="border border-stone-200 px-2.5 py-2 font-semibold text-[#661224]">{rec.section}</td>
                            <td className="border border-stone-200 px-2 py-2 text-center font-mono tabular-nums">{rec.teacherProfile.age || '—'}</td>
                            <td className="border border-stone-200 px-2 py-2 text-center">{rec.teacherProfile.sex || '—'}</td>
                            <td className="border border-stone-200 px-2 py-2 text-center">{rec.teacherProfile.civilStatus || '—'}</td>
                            <td className="border border-stone-200 px-2.5 py-2">{rec.teacherProfile.educationalAttainment || '—'}</td>
                            <td className="border border-stone-200 px-2.5 py-2">{rec.teacherProfile.position || '—'}</td>
                            <td className="border border-stone-200 px-2.5 py-2">{rec.teacherProfile.ipcrfRating || '—'}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              }

              const m = computeSectionMetrics(rec, useRawUploaded);

              return (
                <div key={rec.id} className="p-6 space-y-6">
                  {/* Section Header */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-bold text-[#661224]">
                        Section {rec.section} · {rec.term}
                      </h3>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Exam Completed &amp; Revealed
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Teacher: {rec.teacherProfile.name || 'Not assigned'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{recSubjectDisplay}</span>
                        {rec.sourceFileName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Source: {rec.sourceFileName}</span>
                          </>
                        )}
                      </div>
                    </div>
                    {canEdit && (
                      <div className="no-print flex items-center gap-2">
                        {onConductExam && (
                          <button
                            type="button"
                            onClick={() => onConductExam(rec)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors cursor-pointer"
                          >
                            <ClipboardEdit className="w-3.5 h-3.5" />
                            Record Exam Scores
                          </button>
                        )}
                        {onEditSection && (
                          <button
                            type="button"
                            onClick={() => onEditSection(rec)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Edit Profile
                          </button>
                        )}
                        {onDeleteSection && (
                          <button
                            type="button"
                            onClick={() => onDeleteSection(rec.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Part 1: Teacher Profile & Statistics Summary */}
                  <div className="overflow-x-auto">
                    <p className="text-xs font-semibold text-stone-700 mb-2">
                      1. Section, Subject Teacher Profile &amp; Examination Statistics
                    </p>
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#661224] text-white">
                          <th rowSpan={2} className="border border-[#8E2A3F] px-2.5 py-2 text-left">SECTIONS</th>
                          <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-2 text-center">TERM</th>
                          <th rowSpan={2} className="border border-[#8E2A3F] px-2.5 py-2 text-left">NAME OF SUBJECT TEACHERS</th>
                          <th colSpan={8} className="border border-[#8E2A3F] px-2 py-1.5 text-center bg-[#7B162C]">
                            PROFILE OF SUBJECT TEACHERS
                          </th>
                          <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-2 text-right">Actual Takers</th>
                          <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-2 text-right">Min. Score</th>
                          <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-2 text-right">Max. Score</th>
                          <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-2 text-right">Average</th>
                          <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-2 text-right">Median</th>
                          <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-2 text-right">Std. Dev.</th>
                          <th rowSpan={2} className="border border-[#8E2A3F] px-2 py-2 text-right bg-[#865B0A]">MPS</th>
                        </tr>
                        <tr className="bg-[#7B162C] text-white text-[11px]">
                          <th className="border border-[#8E2A3F] px-2 py-1.5 text-left">SUBJECT</th>
                          <th className="border border-[#8E2A3F] px-2 py-1.5 text-left">SECTION</th>
                          <th className="border border-[#8E2A3F] px-2 py-1.5 text-center">AGE</th>
                          <th className="border border-[#8E2A3F] px-2 py-1.5 text-center">SEX</th>
                          <th className="border border-[#8E2A3F] px-2 py-1.5 text-center">CIVIL STATUS</th>
                          <th className="border border-[#8E2A3F] px-2 py-1.5 text-left">EDUCATIONAL ATTAINMENT</th>
                          <th className="border border-[#8E2A3F] px-2 py-1.5 text-left">POSITION</th>
                          <th className="border border-[#8E2A3F] px-2 py-1.5 text-left">
                            IPCRF RATING ({rec.teacherProfile.ipcrfSchoolYear || 'SY 2025-2026'})
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="bg-white">
                          <td className="border border-stone-200 px-2.5 py-2.5 font-semibold text-[#661224]">{rec.section}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-center">{rec.term}</td>
                          <td className="border border-stone-200 px-2.5 py-2.5 text-stone-800">{rec.teacherProfile.name || '—'}</td>
                          <td className="border border-stone-200 px-2 py-2.5">{recSubjectDisplay}</td>
                          <td className="border border-stone-200 px-2 py-2.5 font-semibold text-[#661224]">{rec.section}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-center font-mono tabular-nums">{rec.teacherProfile.age || '—'}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-center">{rec.teacherProfile.sex || '—'}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-center">{rec.teacherProfile.civilStatus || '—'}</td>
                          <td className="border border-stone-200 px-2 py-2.5">{rec.teacherProfile.educationalAttainment || '—'}</td>
                          <td className="border border-stone-200 px-2 py-2.5">{rec.teacherProfile.position || '—'}</td>
                          <td className="border border-stone-200 px-2 py-2.5">{rec.teacherProfile.ipcrfRating || '—'}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums font-semibold">{rec.actualTakers}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums">{formatCleanNum(rec.minScore)}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums">{formatCleanNum(rec.maxScore)}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums">{formatCleanNum(rec.average)}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums">{formatCleanNum(rec.median)}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums">{formatCleanNum(rec.stdDeviation)}</td>
                          <td className="border border-stone-200 px-2 py-2.5 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                            {formatPct(m.mps)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* Part 2 & 3 Side-by-Side on Desktop */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    {/* Proficiency Levels Table */}
                    <div className="lg:col-span-7 overflow-x-auto">
                      <p className="text-xs font-semibold text-stone-700 mb-2">
                        2. Proficiency Levels Breakdown (Male / Female)
                      </p>
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#661224] text-white">
                            <th className="border border-[#8E2A3F] px-3 py-2 text-left">PROFICIENCY LEVELS</th>
                            <th className="border border-[#8E2A3F] px-3 py-2 text-right">MALE</th>
                            <th className="border border-[#8E2A3F] px-3 py-2 text-right">FEMALE</th>
                            <th className="border border-[#8E2A3F] px-3 py-2 text-right">TOTAL N</th>
                            <th className="border border-[#8E2A3F] px-3 py-2 text-right bg-[#865B0A]">
                              PERCENTAGE (%)
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {m.bands.map((band, bIdx) => (
                            <tr
                              key={band.key}
                              className={bIdx % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white'}
                            >
                              <td className="border border-stone-200 px-3 py-2 font-medium text-stone-800">
                                {band.label}{' '}
                                <span className="text-stone-500 font-normal">({band.rangeLabel})</span>
                              </td>
                              <td className="border border-stone-200 px-3 py-2 text-right font-mono tabular-nums">
                                {band.male}
                              </td>
                              <td className="border border-stone-200 px-3 py-2 text-right font-mono tabular-nums">
                                {band.female}
                              </td>
                              <td className="border border-stone-200 px-3 py-2 text-right font-mono tabular-nums font-semibold">
                                {band.totalN}
                              </td>
                              <td className="border border-stone-200 px-3 py-2 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                                {formatPct(band.percentage)}
                              </td>
                            </tr>
                          ))}
                          <tr className="bg-[#F8E8EC] font-semibold text-[#661224]">
                            <td className="border border-stone-300 px-3 py-2">TOTAL N OF TAKERS</td>
                            <td className="border border-stone-300 px-3 py-2 text-right font-mono tabular-nums">
                              {m.totalMale}
                            </td>
                            <td className="border border-stone-300 px-3 py-2 text-right font-mono tabular-nums">
                              {m.totalFemale}
                            </td>
                            <td className="border border-stone-300 px-3 py-2 text-right font-mono tabular-nums">
                              {formatCleanNum(m.totalNOfTakers)}
                            </td>
                            <td className="border border-stone-300 px-3 py-2 text-right font-mono tabular-nums bg-[#FBF1D6] text-[#93640C]">
                              {formatPct(m.percentageOfTotalTakers)}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {/* Summary Indicators & Least Learned Competencies */}
                    <div className="lg:col-span-5 overflow-x-auto">
                      <p className="text-xs font-semibold text-stone-700 mb-2">
                        3. Summary Indicators &amp; Least Learned Competencies
                      </p>
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#661224] text-white">
                            <th className="border border-[#8E2A3F] px-3 py-2 text-left">INDICATOR</th>
                            <th className="border border-[#8E2A3F] px-3 py-2 text-right">VALUE</th>
                            <th className="border border-[#8E2A3F] px-3 py-2 text-left">FORMULA / DETAILS</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr className="bg-white">
                            <td className="border border-stone-200 px-3 py-2.5 font-medium text-stone-800">
                              TOTAL N OF TAKERS
                            </td>
                            <td className="border border-stone-200 px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                              {formatCleanNum(m.totalNOfTakers)}
                            </td>
                            <td className="border border-stone-200 px-3 py-2.5 text-[11px] font-mono text-stone-500">
                              Male ({m.totalMale}) + Female ({m.totalFemale})
                            </td>
                          </tr>
                          <tr className="bg-[#FDF5F7]">
                            <td className="border border-stone-200 px-3 py-2.5 font-medium text-stone-800">
                              PERCENTAGE OF TOTAL TAKERS
                            </td>
                            <td className="border border-stone-200 px-3 py-2.5 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                              {formatPct(m.percentageOfTotalTakers)}
                            </td>
                            <td className="border border-stone-200 px-3 py-2.5 text-[11px] font-mono text-stone-500">
                              ({formatCleanNum(m.totalNOfTakers)} ÷ {rec.actualTakers || m.totalNOfTakers}) × 100
                            </td>
                          </tr>
                          <tr className="bg-white">
                            <td className="border border-stone-200 px-3 py-2.5 font-medium text-stone-800">
                              P-SCORE
                            </td>
                            <td className="border border-stone-200 px-3 py-2.5 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                              {formatNum(m.pScore, 2)}
                            </td>
                            <td className="border border-stone-200 px-3 py-2.5 text-[11px] font-mono text-stone-500">
                              {(() => {
                                const items = rec.totalItems || 50;
                                const w = getPScoreWeights(items);
                                return `${items} items: (HP%×${w.highlyProficient}) + (P%×${w.proficient}) + (NP%×${w.nearlyProficient}) + (LP%×${w.lowProficient}) + (NotP%×${w.notProficient})`;
                              })()}
                            </td>
                          </tr>
                          <tr className="bg-[#FDF5F7]">
                            <td className="border border-stone-200 px-3 py-2.5 font-medium text-stone-800">
                              SKEWNESS
                            </td>
                            <td className="border border-stone-200 px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-stone-900">
                              {formatNum(m.skewness, 2)}
                            </td>
                            <td className="border border-stone-200 px-3 py-2.5 text-[11px] font-mono text-stone-500">
                              {formatPct(m.mps)} − {formatNum(m.pScore, 2)}
                            </td>
                          </tr>
                          <tr className="bg-white">
                            <td className="border border-stone-200 px-3 py-2.5 font-medium text-[#661224]">
                              LEAST LEARNED COMPETENCIES
                            </td>
                            <td
                              colSpan={2}
                              className="border border-stone-200 px-3 py-2.5 text-[11px] text-stone-700"
                            >
                              {leastLearned}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Subtle Pending Count Footer if there are pending sections */}
        {pendingRecords.length > 0 && (
          <div className="no-print px-5 py-2.5 bg-[#FEFAEE] border-t border-[#E8D5A3] text-xs text-[#7A5107] flex items-center justify-between gap-2">
            <span>
              {pendingRecords.length} section{pendingRecords.length === 1 ? '' : 's'} still pending exam completion ({pendingRecords.map((r) => r.section).join(', ')}).
            </span>
          </div>
        )}
      </div>

      {/* Auto-Generated Graph for Consolidated Assessment Results */}
      {showGraph && (
        <ConsolidatedAssessmentChart
          title={`Assessment Results Graph — ${formattedSubjectTitle}`}
          subtitle={`${displayTermLabel} · ${resolvedSchoolYear} · Auto-generated from Consolidated Assessment Results`}
          records={visibleRecords}
          mode="section"
        />
      )}
    </div>
  );
};
