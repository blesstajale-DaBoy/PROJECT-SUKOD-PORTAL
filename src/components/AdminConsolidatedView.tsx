import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  FileSpreadsheet,
  Printer,
  Search,
} from 'lucide-react';
import {
  Department,
  JHS_GRADE_LEVELS,
  SectionAssessment,
  SHS_GRADE_LEVELS,
  SHS_SUBJECT_CATEGORIES,
  TermOption,
} from '../types/assessment';
import {
  computeSchoolSummary,
  computeSectionMetrics,
  formatCleanNum,
  formatNum,
  formatPct,
  inferDepartmentFromGrade,
} from '../utils/calculations';
import { exportConsolidatedToExcel } from '../utils/excelService';
import { OfficialAssessmentTable } from './OfficialAssessmentTable';

interface AdminConsolidatedViewProps {
  records: SectionAssessment[];
  term: TermOption;
  schoolYear: string;
  onEditSection: (record: SectionAssessment) => void;
  onDeleteSection: (recordId: string) => void;
  onConductExam: (record: SectionAssessment) => void;
  onOpenUpload: () => void;
}

export const AdminConsolidatedView: React.FC<AdminConsolidatedViewProps> = ({
  records,
  term,
  schoolYear,
  onEditSection,
  onDeleteSection,
  onConductExam,
  onOpenUpload,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState<'ALL' | Department>('ALL');
  const [shsCategoryFilter, setShsCategoryFilter] = useState<string>('ALL');
  const [subjectFilter, setSubjectFilter] = useState('ALL');
  const [gradeFilter, setGradeFilter] = useState('ALL');
  const [groupMode, setGroupMode] = useState<'sections' | 'subjects'>('sections');
  const [detailTarget, setDetailTarget] = useState<{
    subjectHeader: string;
    sectionId?: string;
  } | null>(null);

  const uniqueSubjects = useMemo(() => {
    return Array.from(new Set(records.map((r) => r.subject))).sort();
  }, [records]);

  const gradeOptions = useMemo(() => {
    if (departmentFilter === 'JHS') return [...JHS_GRADE_LEVELS];
    if (departmentFilter === 'SHS') return [...SHS_GRADE_LEVELS];
    return [...JHS_GRADE_LEVELS, ...SHS_GRADE_LEVELS];
  }, [departmentFilter]);

  const handleDepartmentChange = (val: 'ALL' | Department) => {
    setDepartmentFilter(val);
    setGradeFilter('ALL');
    if (val === 'JHS') setShsCategoryFilter('ALL');
  };

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((r) => {
      const dept = r.department || inferDepartmentFromGrade(r.gradeLevel);
      if (departmentFilter !== 'ALL' && dept !== departmentFilter) return false;
      if (
        shsCategoryFilter !== 'ALL' &&
        (dept !== 'SHS' || r.shsCategory !== shsCategoryFilter)
      ) {
        return false;
      }
      if (subjectFilter !== 'ALL' && r.subject !== subjectFilter) return false;
      if (gradeFilter !== 'ALL' && r.gradeLevel !== gradeFilter) return false;
      if (!q) return true;
      return (
        r.subject.toLowerCase().includes(q) ||
        r.section.toLowerCase().includes(q) ||
        r.gradeLevel.toLowerCase().includes(q) ||
        (r.shsCategory || '').toLowerCase().includes(q) ||
        (r.teacherProfile.name || '').toLowerCase().includes(q)
      );
    });
  }, [records, searchQuery, departmentFilter, shsCategoryFilter, subjectFilter, gradeFilter]);

  const summary = useMemo(
    () => computeSchoolSummary(filteredRecords),
    [filteredRecords]
  );

  const subjectGroups = useMemo(() => {
    const map = new Map<string, SectionAssessment[]>();
    filteredRecords.forEach((rec) => {
      const list = map.get(rec.subjectHeader) ?? [];
      list.push(rec);
      map.set(rec.subjectHeader, list);
    });
    return Array.from(map.entries()).map(([subjectHeader, list]) => ({
      subjectHeader,
      subject: list[0].subject,
      department: list[0].department || inferDepartmentFromGrade(list[0].gradeLevel),
      shsCategory: list[0].shsCategory,
      gradeLevel: list[0].gradeLevel,
      records: list,
      summary: computeSchoolSummary(list),
    }));
  }, [filteredRecords]);

  if (detailTarget) {
    const detailRecords = detailTarget.sectionId
      ? records.filter((r) => r.id === detailTarget.sectionId)
      : records.filter((r) => r.subjectHeader === detailTarget.subjectHeader);

    return (
      <div className="space-y-4">
        <div className="no-print flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setDetailTarget(null)}
            className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Consolidated Results
          </button>
          <span className="text-xs text-stone-500">
            Admin Detail View · {detailTarget.subjectHeader}
          </span>
        </div>

        <OfficialAssessmentTable
          subjectHeader={detailTarget.subjectHeader}
          term={term}
          schoolYear={schoolYear}
          records={detailRecords}
          canEdit={true}
          onEditSection={onEditSection}
          onDeleteSection={(id) => {
            onDeleteSection(id);
            if (detailRecords.length <= 1) setDetailTarget(null);
          }}
          onConductExam={onConductExam}
          onOpenUpload={onOpenUpload}
        />
      </div>
    );
  }

  const bt = summary.bandTotals;

  return (
    <div className="space-y-6">
      {/* School-Wide Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-stone-200 border border-stone-200 rounded-lg overflow-hidden">
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 bg-white">
          <p className="text-[11px] sm:text-xs text-stone-500">Conducted Sections</p>
          <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#661224]">
            {summary.completedSections}
            <span className="text-xs sm:text-sm font-normal text-stone-400">
              {' '}
              / {summary.totalSections}
            </span>
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            {summary.pendingSections} pending exam
          </p>
        </div>
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 bg-white">
          <p className="text-[11px] sm:text-xs text-stone-500">Total Exam Takers</p>
          <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-stone-900">
            {summary.totalTakers}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            Avg {formatNum(summary.avgTakers, 1)} / section
          </p>
        </div>
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 bg-[#FEFAEE]">
          <p className="text-[11px] sm:text-xs text-[#7A5107]">School-Wide Avg MPS</p>
          <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#93640C]">
            {formatPct(summary.avgMps)}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            Mean % Score ({term})
          </p>
        </div>
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 bg-white">
          <p className="text-[11px] sm:text-xs text-stone-500">Avg P-Score / Skewness</p>
          <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-stone-900">
            {formatPct(summary.avgPScore, 1)}{' '}
            <span className="text-sm sm:text-base font-medium text-stone-500">
              / {formatNum(summary.avgSkewness, 2)}
            </span>
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            MPS minus P-Score
          </p>
        </div>
      </div>

      {/* Main Consolidated Table Container */}
      <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
        {/* Centered Maroon Banner */}
        <div className="bg-[#661224] text-white px-4 sm:px-6 py-4 sm:py-5 text-center border-b-2 border-[#C99422]">
          <p className="text-[11px] sm:text-xs font-medium tracking-wider text-[#FBF1D6]">
            Barobo National High School · Office of the Principal
          </p>
          <h2 className="mt-1 text-base sm:text-xl font-bold tracking-tight text-white">
            SUKOD PORTAL — CONSOLIDATED ASSESSMENT RESULTS
          </h2>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-xs text-rose-100">
            <span>{term}</span>
            <span aria-hidden="true">·</span>
            <span>{schoolYear}</span>
            <span aria-hidden="true">·</span>
            <span>All Conducted Subjects (Male &amp; Female Breakdown)</span>
          </div>
        </div>

        {/* Filter & Export Bar */}
        <div className="no-print flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 px-3.5 sm:px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2 w-full lg:w-auto">
            <div className="relative sm:col-span-2 lg:col-span-1">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search subject, section..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md w-full lg:w-48 focus:outline-none focus:border-[#661224]"
              />
            </div>

            <select
              value={departmentFilter}
              onChange={(e) =>
                handleDepartmentChange(e.target.value as 'ALL' | Department)
              }
              aria-label="Filter by department"
              className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-700 w-full lg:w-auto focus:outline-none focus:border-[#661224]"
            >
              <option value="ALL">All Depts (JHS &amp; SHS)</option>
              <option value="JHS">JHS (Grades 7–10)</option>
              <option value="SHS">SHS (Grades 11–12)</option>
            </select>

            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value)}
              aria-label="Filter by grade level"
              className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-700 w-full lg:w-auto focus:outline-none focus:border-[#661224]"
            >
              <option value="ALL">All Grades</option>
              {gradeOptions.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>

            {departmentFilter !== 'JHS' && (
              <select
                value={shsCategoryFilter}
                onChange={(e) => setShsCategoryFilter(e.target.value)}
                aria-label="Filter by SHS Subject Category"
                className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-700 w-full lg:w-auto focus:outline-none focus:border-[#661224]"
              >
                <option value="ALL">All SHS Categories</option>
                {SHS_SUBJECT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            )}

            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              aria-label="Filter by subject"
              className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-700 w-full lg:w-auto focus:outline-none focus:border-[#661224]"
            >
              <option value="ALL">All Subjects ({uniqueSubjects.length})</option>
              {uniqueSubjects.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center p-0.5 bg-stone-200/80 rounded-md">
              <button
                type="button"
                onClick={() => setGroupMode('sections')}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  groupMode === 'sections'
                    ? 'bg-white text-[#661224] shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                By Section
              </button>
              <button
                type="button"
                onClick={() => setGroupMode('subjects')}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  groupMode === 'subjects'
                    ? 'bg-white text-[#661224] shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                By Subject
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                exportConsolidatedToExcel(filteredRecords, term, schoolYear)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#661224]" />
              Export Consolidated Excel
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-stone-600" />
              Print / PDF
            </button>
          </div>
        </div>

        {/* Consolidated Data Grid with Male/Female/Total N/% for every Proficiency Band */}
        <div className="overflow-x-auto sheet-scroll">
          {filteredRecords.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-stone-700">
                No matching assessment records for this filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setDepartmentFilter('ALL');
                  setShsCategoryFilter('ALL');
                  setSubjectFilter('ALL');
                  setGradeFilter('ALL');
                }}
                className="mt-3 px-3 py-1.5 text-xs font-medium text-[#661224] border border-[#661224]/30 rounded-md hover:bg-[#FDF5F7] cursor-pointer"
              >
                Clear Filters
              </button>
            </div>
          ) : groupMode === 'sections' ? (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#661224] text-white">
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-center w-9">#</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-left">DEPT</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-left">SUBJECT</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-left">GRADE / CATEGORY</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-left">SECTION</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-right">ACTUAL TAKERS</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-right bg-[#865B0A]">MPS</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-right bg-[#865B0A]">P-SCORE</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-right">SKEWNESS</th>
                  <th colSpan={20} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-bold bg-[#7B162C]">
                    PROFICIENCY LEVELS
                  </th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-center min-w-[76px]">
                    TOTAL N OF TAKERS
                  </th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-center min-w-[84px] bg-[#865B0A]">
                    PERCENTAGE (%)
                  </th>
                  <th rowSpan={3} className="no-print border border-[#8E2A3F] px-2.5 py-2 text-center">ACTION</th>
                </tr>
                <tr className="bg-[#7B162C] text-white text-[11px]">
                  <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                    HIGHLY PROFICIENT (100%–90%)
                  </th>
                  <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                    PROFICIENT (89%–75%)
                  </th>
                  <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                    NEARLY PROFICIENT (74%–50%)
                  </th>
                  <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                    LOW PROFICIENT (49%–25%)
                  </th>
                  <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                    NOT PROFICIENT (24%–0%)
                  </th>
                </tr>
                <tr className="bg-[#911D37] text-white text-[10px]">
                  {[0, 1, 2, 3, 4].map((bandIdx) => (
                    <React.Fragment key={bandIdx}>
                      <th className="border border-[#A43850] px-1.5 py-1 text-center font-semibold min-w-[44px]">MALE</th>
                      <th className="border border-[#A43850] px-1.5 py-1 text-center font-semibold min-w-[52px]">FEMALE</th>
                      <th className="border border-[#A43850] px-1.5 py-1 text-center font-semibold min-w-[56px]">TOTAL N</th>
                      <th className="border border-[#A43850] px-1.5 py-1 text-center font-semibold min-w-[78px] bg-[#93640C] text-[#FEFAEE] whitespace-nowrap">
                        PERCENTAGE (%)
                      </th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredRecords.map((rec, idx) => {
                  const isAlt = idx % 2 === 1;
                  const isPending = rec.examStatus === 'pending';
                  const m = !isPending ? computeSectionMetrics(rec) : null;
                  const dept = rec.department || inferDepartmentFromGrade(rec.gradeLevel);

                  return (
                    <tr
                      key={rec.id}
                      className={`${
                        isAlt ? 'bg-[#FDF5F7]' : 'bg-white'
                      } hover:bg-[#F8E8EC]/60 transition-colors`}
                    >
                      <td className="border border-stone-200 px-2 py-2 text-center font-mono tabular-nums text-stone-500">
                        {idx + 1}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2 font-semibold text-stone-700 whitespace-nowrap">
                        {dept}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2 font-semibold text-stone-900 whitespace-nowrap">
                        {rec.subject}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2 text-stone-700 whitespace-nowrap">
                        <div>{rec.gradeLevel}</div>
                        {rec.shsCategory && (
                          <div className="text-[10px] text-[#93640C]">{rec.shsCategory}</div>
                        )}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2 font-semibold text-[#661224] whitespace-nowrap">
                        {rec.section}
                      </td>
                      <td className="border border-stone-200 px-2 py-2 text-right font-mono tabular-nums font-medium">
                        {isPending ? '—' : rec.actualTakers || m?.totalNOfTakers || 0}
                      </td>
                      <td className="border border-stone-200 px-2 py-2 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                        {m ? formatPct(m.mps) : '—'}
                      </td>
                      <td className="border border-stone-200 px-2 py-2 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                        {m ? formatPct(m.pScore) : '—'}
                      </td>
                      <td className="border border-stone-200 px-2 py-2 text-right font-mono tabular-nums">
                        {m ? formatNum(m.skewness, 2) : '—'}
                      </td>
                      {[0, 1, 2, 3, 4].map((bIdx) => (
                        <React.Fragment key={bIdx}>
                          <td className="border border-stone-200 px-1.5 py-2 text-right font-mono tabular-nums text-stone-700">
                            {m ? m.bands[bIdx].male : '—'}
                          </td>
                          <td className="border border-stone-200 px-1.5 py-2 text-right font-mono tabular-nums text-stone-700">
                            {m ? m.bands[bIdx].female : '—'}
                          </td>
                          <td className="border border-stone-200 px-1.5 py-2 text-right font-mono tabular-nums font-semibold text-stone-900">
                            {m ? m.bands[bIdx].totalN : '—'}
                          </td>
                          <td className="border border-stone-200 px-1.5 py-2 text-right font-mono tabular-nums bg-[#FEFAEE] text-[#93640C] font-medium">
                            {m ? formatPct(m.bands[bIdx].percentage) : '—'}
                          </td>
                        </React.Fragment>
                      ))}
                      <td className="border border-stone-200 px-2 py-2 text-right font-mono tabular-nums font-semibold text-stone-900">
                        {m ? formatCleanNum(m.totalNOfTakers) : '—'}
                      </td>
                      <td className="border border-stone-200 px-2 py-2 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                        {m ? formatPct(m.percentageOfTotalTakers) : '—'}
                      </td>
                      <td className="no-print border border-stone-200 px-2.5 py-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setDetailTarget({
                              subjectHeader: rec.subjectHeader,
                              sectionId: rec.id,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded hover:bg-[#661224] hover:text-white transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          View Details
                        </button>
                      </td>
                    </tr>
                  );
                })}

                {/* School-Wide Consolidated Summary Footer Row */}
                <tr className="bg-[#661224] text-white font-semibold">
                  <td colSpan={3} className="border border-[#8E2A3F] px-3 py-3 text-left whitespace-nowrap">
                    SCHOOL-WIDE SUMMARY
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-3 text-left font-normal text-rose-100 whitespace-nowrap">
                    {summary.completedSections}/{summary.totalSections} Conducted
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-3 text-left font-mono tabular-nums whitespace-nowrap">
                    M: {summary.totalMale} · F: {summary.totalFemale}
                  </td>
                  <td className="border border-[#8E2A3F] px-2 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {summary.totalTakers}
                  </td>
                  <td className="border border-[#8E2A3F] px-2 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                    {formatPct(summary.avgMps)}
                  </td>
                  <td className="border border-[#8E2A3F] px-2 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                    {formatPct(summary.avgPScore)}
                  </td>
                  <td className="border border-[#8E2A3F] px-2 py-3 text-right font-mono tabular-nums">
                    {formatNum(summary.avgSkewness, 2)}
                  </td>
                  {(
                    [
                      bt.highlyProficient,
                      bt.proficient,
                      bt.nearlyProficient,
                      bt.lowProficient,
                      bt.notProficient,
                    ] as const
                  ).map((band, i) => (
                    <React.Fragment key={i}>
                      <td className="border border-[#8E2A3F] px-1.5 py-3 text-right font-mono tabular-nums">
                        {band.male}
                      </td>
                      <td className="border border-[#8E2A3F] px-1.5 py-3 text-right font-mono tabular-nums">
                        {band.female}
                      </td>
                      <td className="border border-[#8E2A3F] px-1.5 py-3 text-right font-mono tabular-nums">
                        {band.totalN}
                      </td>
                      <td className="border border-[#8E2A3F] px-1.5 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                        {formatPct(band.pct)}
                      </td>
                    </React.Fragment>
                  ))}
                  <td className="border border-[#8E2A3F] px-2 py-3 text-right font-mono tabular-nums">
                    {summary.totalProficiencyN}
                  </td>
                  <td className="border border-[#8E2A3F] px-2 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                    {formatPct(summary.totalProficiencyPct)}
                  </td>
                  <td className="no-print border border-[#8E2A3F] px-2.5 py-3 text-center text-rose-200 font-normal">
                    Consolidated
                  </td>
                </tr>
              </tbody>
            </table>
          ) : (
            /* Subject-Level Consolidated Grouping with Explicit Male/Female/Total N/Percentage (%) Breakdown */
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#661224] text-white">
                  <th rowSpan={3} className="border border-[#8E2A3F] px-3 py-2 text-left">DEPT</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-3 py-2 text-left">SUBJECT SHEET</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center">SECTIONS</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-right">TOTAL TAKERS</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-right bg-[#865B0A]">AVG MPS</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-right bg-[#865B0A]">AVG P-SCORE</th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-right">SKEWNESS</th>
                  <th colSpan={20} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-bold bg-[#7B162C]">
                    PROFICIENCY LEVELS
                  </th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-center min-w-[76px]">
                    TOTAL N OF TAKERS
                  </th>
                  <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-center min-w-[84px] bg-[#865B0A]">
                    PERCENTAGE (%)
                  </th>
                  <th rowSpan={3} className="no-print border border-[#8E2A3F] px-2.5 py-2 text-center">FULL SHEET</th>
                </tr>
                <tr className="bg-[#7B162C] text-white text-[11px]">
                  <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                    HIGHLY PROFICIENT (100%–90%)
                  </th>
                  <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                    PROFICIENT (89%–75%)
                  </th>
                  <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                    NEARLY PROFICIENT (74%–50%)
                  </th>
                  <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                    LOW PROFICIENT (49%–25%)
                  </th>
                  <th colSpan={4} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold">
                    NOT PROFICIENT (24%–0%)
                  </th>
                </tr>
                <tr className="bg-[#911D37] text-white text-[10px]">
                  {[0, 1, 2, 3, 4].map((bandIdx) => (
                    <React.Fragment key={bandIdx}>
                      <th className="border border-[#A43850] px-1.5 py-1 text-center font-semibold min-w-[44px]">MALE</th>
                      <th className="border border-[#A43850] px-1.5 py-1 text-center font-semibold min-w-[52px]">FEMALE</th>
                      <th className="border border-[#A43850] px-1.5 py-1 text-center font-semibold min-w-[56px]">TOTAL N</th>
                      <th className="border border-[#A43850] px-1.5 py-1 text-center font-semibold min-w-[78px] bg-[#93640C] text-[#FEFAEE] whitespace-nowrap">
                        PERCENTAGE (%)
                      </th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {subjectGroups.map((g, idx) => {
                  const gbt = g.summary.bandTotals;
                  return (
                    <tr
                      key={g.subjectHeader}
                      className={idx % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white'}
                    >
                      <td className="border border-stone-200 px-3 py-2 font-semibold text-stone-700 whitespace-nowrap">
                        {g.department}
                      </td>
                      <td className="border border-stone-200 px-3 py-2 font-bold text-[#661224] whitespace-nowrap">
                        <div>{g.subjectHeader}</div>
                        {g.shsCategory && (
                          <div className="text-[10px] font-normal text-[#93640C]">{g.shsCategory}</div>
                        )}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2 text-center font-mono tabular-nums">
                        {g.summary.completedSections}/{g.summary.totalSections}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2 text-right font-mono tabular-nums font-semibold">
                        {g.summary.totalTakers}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                        {formatPct(g.summary.avgMps)}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                        {formatPct(g.summary.avgPScore)}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2 text-right font-mono tabular-nums">
                        {formatNum(g.summary.avgSkewness, 2)}
                      </td>
                      {(
                        [
                          gbt.highlyProficient,
                          gbt.proficient,
                          gbt.nearlyProficient,
                          gbt.lowProficient,
                          gbt.notProficient,
                        ] as const
                      ).map((band, bIdx) => (
                        <React.Fragment key={bIdx}>
                          <td className="border border-stone-200 px-1.5 py-2 text-right font-mono tabular-nums text-stone-700">
                            {band.male}
                          </td>
                          <td className="border border-stone-200 px-1.5 py-2 text-right font-mono tabular-nums text-stone-700">
                            {band.female}
                          </td>
                          <td className="border border-stone-200 px-1.5 py-2 text-right font-mono tabular-nums font-semibold text-stone-900">
                            {band.totalN}
                          </td>
                          <td className="border border-stone-200 px-1.5 py-2 text-right font-mono tabular-nums bg-[#FEFAEE] text-[#93640C] font-medium">
                            {formatPct(band.pct)}
                          </td>
                        </React.Fragment>
                      ))}
                      <td className="border border-stone-200 px-2 py-2 text-right font-mono tabular-nums font-semibold text-stone-900">
                        {g.summary.totalProficiencyN}
                      </td>
                      <td className="border border-stone-200 px-2 py-2 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                        {formatPct(g.summary.totalProficiencyPct)}
                      </td>
                      <td className="no-print border border-stone-200 px-2.5 py-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setDetailTarget({ subjectHeader: g.subjectHeader })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded hover:bg-[#661224] hover:text-white transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Open Sheet
                        </button>
                      </td>
                    </tr>
                  );
                })}

                {/* School-Wide Consolidated Summary Row for By Subject View */}
                <tr className="bg-[#661224] text-white font-semibold">
                  <td colSpan={2} className="border border-[#8E2A3F] px-3 py-3 text-left whitespace-nowrap">
                    SCHOOL-WIDE SUMMARY ({subjectGroups.length} Subject{subjectGroups.length === 1 ? '' : 's'})
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-3 text-center font-mono tabular-nums whitespace-nowrap">
                    {summary.completedSections}/{summary.totalSections}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {summary.totalTakers}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                    {formatPct(summary.avgMps)}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                    {formatPct(summary.avgPScore)}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums">
                    {formatNum(summary.avgSkewness, 2)}
                  </td>
                  {(
                    [
                      bt.highlyProficient,
                      bt.proficient,
                      bt.nearlyProficient,
                      bt.lowProficient,
                      bt.notProficient,
                    ] as const
                  ).map((band, i) => (
                    <React.Fragment key={i}>
                      <td className="border border-[#8E2A3F] px-1.5 py-3 text-right font-mono tabular-nums">
                        {band.male}
                      </td>
                      <td className="border border-[#8E2A3F] px-1.5 py-3 text-right font-mono tabular-nums">
                        {band.female}
                      </td>
                      <td className="border border-[#8E2A3F] px-1.5 py-3 text-right font-mono tabular-nums">
                        {band.totalN}
                      </td>
                      <td className="border border-[#8E2A3F] px-1.5 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                        {formatPct(band.pct)}
                      </td>
                    </React.Fragment>
                  ))}
                  <td className="border border-[#8E2A3F] px-2 py-3 text-right font-mono tabular-nums">
                    {summary.totalProficiencyN}
                  </td>
                  <td className="border border-[#8E2A3F] px-2 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                    {formatPct(summary.totalProficiencyPct)}
                  </td>
                  <td className="no-print border border-[#8E2A3F] px-2.5 py-3 text-center text-rose-200 font-normal">
                    Consolidated
                  </td>
                </tr>
              </tbody>
            </table>
          )}
        </div>

        {/* Formula Legend Bar */}
        <div className="px-4 sm:px-5 py-2.5 bg-[#FAF8F8] border-t border-stone-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              <strong className="text-stone-700">TOTAL N</strong> = MALE + FEMALE
            </span>
            <span>
              <strong className="text-stone-700">PERCENTAGE (%)</strong> = (TOTAL N ÷ Sum of all Male &amp; Female) × 100
            </span>
            <span>
              <strong className="text-stone-700">P-SCORE</strong> = Sum of all 5 Proficiency %
            </span>
          </div>
          <span className="no-print text-stone-400">
            All Proficiency Levels auto-calculate from Male &amp; Female counts
          </span>
        </div>
      </div>
    </div>
  );
};
