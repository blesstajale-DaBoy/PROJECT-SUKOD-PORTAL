import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  Printer,
  Search,
} from 'lucide-react';
import {
  Department,
  ItemAnalysisRow,
  JHS_GRADE_LEVELS,
  MasteryStatus,
  SectionAssessment,
  SHS_GRADE_LEVELS,
  SHS_SUBJECT_CATEGORIES,
  SubjectExamPackage,
  TermOption,
} from '../types/assessment';
import {
  computeItemAnalysisForSubject,
  formatPct,
  getMasteryLabel,
  inferDepartmentFromGrade,
} from '../utils/calculations';
import { exportItemAnalysisToExcel } from '../utils/excelService';

interface ItemAnalysisViewProps {
  schoolName?: string;
  mode: 'teacher' | 'admin';
  term: TermOption;
  schoolYear: string;
  records: SectionAssessment[];
  examPackages: SubjectExamPackage[];
  selectedSubjectHeader?: string;
  availableSubjects?: string[];
  onSelectSubject?: (subjectHeader: string) => void;
}

function getIndicatorStyle(status: MasteryStatus): {
  cellBg: string;
  text: string;
  barColor: string;
  label: string;
  range: string;
} {
  switch (status) {
    case 'MMC':
      return {
        cellBg: 'bg-emerald-50',
        text: 'text-emerald-800 font-semibold',
        barColor: 'bg-emerald-600',
        label: 'Most-Mastered Competency (MMC)',
        range: '85% – 100%',
      };
    case 'Developing':
      return {
        cellBg: 'bg-[#FEFAEE]',
        text: 'text-[#93640C] font-semibold',
        barColor: 'bg-[#C99422]',
        label: 'Developing Competency',
        range: '60% – 84%',
      };
    case 'LMC':
      return {
        cellBg: 'bg-red-50',
        text: 'text-red-800 font-semibold',
        barColor: 'bg-red-600',
        label: 'Least-Mastered Competency (LMC)',
        range: '0% – 59%',
      };
  }
}

export const ItemAnalysisView: React.FC<ItemAnalysisViewProps> = ({
  schoolName = 'Barobo National High School',
  mode,
  term,
  schoolYear,
  records,
  examPackages,
  selectedSubjectHeader,
  availableSubjects = [],
  onSelectSubject,
}) => {
  const [viewMode, setViewMode] = useState<'items' | 'competencies'>('items');
  const [departmentFilter, setDepartmentFilter] = useState<'ALL' | Department>('ALL');
  const [gradeFilter, setGradeFilter] = useState<string>('ALL');
  const [shsCategoryFilter, setShsCategoryFilter] = useState<string>('ALL');
  const [subjectFilter, setSubjectFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | MasteryStatus>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Dynamic grade level options: JHS -> Grade 7-10, SHS -> Grade 11-12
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

  // Compute all Item Analysis rows across relevant subjects
  const computedAll = useMemo(() => {
    const scopedRecords =
      mode === 'teacher' && selectedSubjectHeader
        ? records.filter((r) => r.subjectHeader === selectedSubjectHeader)
        : records;

    // Group sections by subjectHeader
    const bySubject = new Map<string, SectionAssessment[]>();
    scopedRecords.forEach((r) => {
      const list = bySubject.get(r.subjectHeader) ?? [];
      list.push(r);
      bySubject.set(r.subjectHeader, list);
    });

    const allItems: ItemAnalysisRow[] = [];
    const allCompetencies: ReturnType<typeof computeItemAnalysisForSubject>['competencies'] = [];

    bySubject.forEach((secList, subjHeader) => {
      const pkg =
        examPackages.find(
          (p) => p.subjectHeader === subjHeader && p.term === term
        ) || examPackages.find((p) => p.subjectHeader === subjHeader);
      const { items, competencies } = computeItemAnalysisForSubject(secList, pkg);
      allItems.push(...items);
      allCompetencies.push(...competencies);
    });

    return { allItems, allCompetencies };
  }, [mode, selectedSubjectHeader, records, examPackages, term]);

  const uniqueSubjectsInAnalysis = useMemo(() => {
    return Array.from(new Set(computedAll.allItems.map((r) => r.subjectHeader))).sort();
  }, [computedAll.allItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedAll.allItems.filter((row) => {
      const dept = row.department || inferDepartmentFromGrade(row.gradeLevel);
      if (mode === 'admin') {
        if (departmentFilter !== 'ALL' && dept !== departmentFilter) return false;
        if (gradeFilter !== 'ALL' && row.gradeLevel !== gradeFilter) return false;
        if (
          shsCategoryFilter !== 'ALL' &&
          (dept !== 'SHS' || row.shsCategory !== shsCategoryFilter)
        ) {
          return false;
        }
        if (subjectFilter !== 'ALL' && row.subjectHeader !== subjectFilter) return false;
      }
      if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
      if (!q) return true;
      return (
        row.competency.toLowerCase().includes(q) ||
        row.competencyCode.toLowerCase().includes(q) ||
        row.subjectHeader.toLowerCase().includes(q) ||
        `item ${row.itemNumber}`.includes(q)
      );
    });
  }, [
    computedAll.allItems,
    mode,
    departmentFilter,
    gradeFilter,
    shsCategoryFilter,
    subjectFilter,
    statusFilter,
    searchQuery,
  ]);

  const filteredCompetencies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computedAll.allCompetencies.filter((row) => {
      const dept = row.department || inferDepartmentFromGrade(row.gradeLevel);
      if (mode === 'admin') {
        if (departmentFilter !== 'ALL' && dept !== departmentFilter) return false;
        if (gradeFilter !== 'ALL' && row.gradeLevel !== gradeFilter) return false;
        if (
          shsCategoryFilter !== 'ALL' &&
          (dept !== 'SHS' || row.shsCategory !== shsCategoryFilter)
        ) {
          return false;
        }
        if (subjectFilter !== 'ALL' && row.subjectHeader !== subjectFilter) return false;
      }
      if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
      if (!q) return true;
      return (
        row.competency.toLowerCase().includes(q) ||
        row.competencyCode.toLowerCase().includes(q) ||
        row.subjectHeader.toLowerCase().includes(q)
      );
    });
  }, [
    computedAll.allCompetencies,
    mode,
    departmentFilter,
    gradeFilter,
    shsCategoryFilter,
    subjectFilter,
    statusFilter,
    searchQuery,
  ]);

  const counts = useMemo(() => {
    const mmc = filteredItems.filter((r) => r.status === 'MMC').length;
    const developing = filteredItems.filter((r) => r.status === 'Developing').length;
    const lmc = filteredItems.filter((r) => r.status === 'LMC').length;
    return { total: filteredItems.length, mmc, developing, lmc };
  }, [filteredItems]);

  const reportTitle =
    mode === 'admin'
      ? `CONSOLIDATED ITEM ANALYSIS${
          departmentFilter !== 'ALL' ? ` — ${departmentFilter}` : ''
        }${gradeFilter !== 'ALL' ? ` (${gradeFilter})` : ''}${
          shsCategoryFilter !== 'ALL' ? ` · ${shsCategoryFilter}` : ''
        }`
      : `ITEM ANALYSIS — ${selectedSubjectHeader || 'SUBJECT'}`;

  return (
    <div className="space-y-6">
      {/* Top Heading */}
      <div className="no-print flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-stone-900 tracking-tight">
            {mode === 'admin'
              ? 'Admin Consolidated Item Analysis (JHS & SHS)'
              : 'Item Analysis — Mapped to Table of Specifications (TOS)'}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500">
            <span>MMC (85%–100%): Green</span>
            <span aria-hidden="true">·</span>
            <span>Developing (60%–84%): Gold</span>
            <span aria-hidden="true">·</span>
            <span>LMC (0%–59%): Red</span>
          </div>
        </div>

        {mode === 'teacher' && availableSubjects.length > 1 && onSelectSubject && (
          <select
            value={selectedSubjectHeader}
            onChange={(e) => onSelectSubject(e.target.value)}
            className="px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 rounded-md text-stone-800 focus:outline-none focus:border-[#661224]"
          >
            {availableSubjects.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Mastery Summary Strip (Green / Gold / Red Legend + Live Counts) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-stone-200 border border-stone-200 rounded-lg overflow-hidden">
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 bg-white">
          <p className="text-[11px] sm:text-xs text-stone-500">Analyzed Items</p>
          <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-stone-900">
            {counts.total}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            Mapped to TOS
          </p>
        </div>
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 bg-emerald-50">
          <p className="text-[11px] sm:text-xs font-semibold text-emerald-800">
            Most-Mastered (MMC)
          </p>
          <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {counts.mmc}
            <span className="text-xs font-normal text-emerald-700/80"> items</span>
          </p>
          <p className="mt-0.5 text-[11px] text-emerald-700">85% – 100% (Green)</p>
        </div>
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 bg-[#FEFAEE]">
          <p className="text-[11px] sm:text-xs font-semibold text-[#93640C]">
            Developing Competency
          </p>
          <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-[#93640C]">
            {counts.developing}
            <span className="text-xs font-normal text-[#93640C]/80"> items</span>
          </p>
          <p className="mt-0.5 text-[11px] text-[#93640C]">60% – 84% (Gold)</p>
        </div>
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 bg-red-50">
          <p className="text-[11px] sm:text-xs font-semibold text-red-800">
            Least-Mastered (LMC)
          </p>
          <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-red-700">
            {counts.lmc}
            <span className="text-xs font-normal text-red-700/80"> items</span>
          </p>
          <p className="mt-0.5 text-[11px] text-red-700">0% – 59% (Red)</p>
        </div>
      </div>

      {/* Main Item Analysis Table Container */}
      <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
        {/* Centered Maroon Institutional Header */}
        <div className="bg-[#661224] text-white px-4 sm:px-6 py-4 sm:py-5 text-center border-b-2 border-[#C99422]">
          <p className="text-[11px] sm:text-xs font-medium tracking-wider text-[#FBF1D6]">
            {schoolName} · SUKOD Assessment Portal
          </p>
          <h2 className="mt-1 text-base sm:text-xl font-bold tracking-tight text-white">
            {reportTitle}
          </h2>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-xs text-rose-100">
            <span>{term}</span>
            <span aria-hidden="true">·</span>
            <span>{schoolYear}</span>
            <span aria-hidden="true">·</span>
            <span>Based on Table of Specifications (TOS)</span>
          </div>
        </div>

        {/* Filter & Controls Toolbar */}
        <div className="no-print flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 px-3.5 sm:px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2 w-full lg:w-auto">
            <div className="inline-flex items-center p-0.5 bg-stone-200/80 rounded-md sm:col-span-2 lg:col-span-1">
              <button
                type="button"
                onClick={() => setViewMode('items')}
                className={`flex-1 lg:flex-initial px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'items'
                    ? 'bg-white text-[#661224] shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Per-Item Table
              </button>
              <button
                type="button"
                onClick={() => setViewMode('competencies')}
                className={`flex-1 lg:flex-initial px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'competencies'
                    ? 'bg-white text-[#661224] shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                By Competency
              </button>
            </div>

            {mode === 'admin' && (
              <>
                <select
                  value={departmentFilter}
                  onChange={(e) =>
                    handleDepartmentChange(e.target.value as 'ALL' | Department)
                  }
                  aria-label="Filter by Department"
                  className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-700 w-full lg:w-auto focus:outline-none focus:border-[#661224]"
                >
                  <option value="ALL">All Departments (JHS &amp; SHS)</option>
                  <option value="JHS">JHS (Grades 7–10)</option>
                  <option value="SHS">SHS (Grades 11–12)</option>
                </select>

                <select
                  value={gradeFilter}
                  onChange={(e) => setGradeFilter(e.target.value)}
                  aria-label="Filter by Grade Level"
                  className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-700 w-full lg:w-auto focus:outline-none focus:border-[#661224]"
                >
                  <option value="ALL">
                    {departmentFilter === 'JHS'
                      ? 'All JHS Grades (7–10)'
                      : departmentFilter === 'SHS'
                      ? 'All SHS Grades (11–12)'
                      : 'All Grade Levels'}
                  </option>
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
                  aria-label="Filter by Subject"
                  className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-700 w-full lg:w-auto focus:outline-none focus:border-[#661224]"
                >
                  <option value="ALL">All Subjects</option>
                  {uniqueSubjectsInAnalysis.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </>
            )}

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | MasteryStatus)}
              aria-label="Filter by Mastery Classification"
              className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-700 w-full lg:w-auto focus:outline-none focus:border-[#661224]"
            >
              <option value="ALL">All Indicators</option>
              <option value="MMC">MMC (85%–100%)</option>
              <option value="Developing">Developing (60%–84%)</option>
              <option value="LMC">LMC (0%–59%)</option>
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search competency or item..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md w-full lg:w-48 focus:outline-none focus:border-[#661224]"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 w-full lg:w-auto justify-end">
            <button
              type="button"
              disabled={filteredItems.length === 0}
              onClick={() =>
                exportItemAnalysisToExcel(filteredItems, reportTitle, term, schoolYear)
              }
              className="flex-1 lg:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#661224]" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex-1 lg:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-stone-600" />
              Print / PDF
            </button>
          </div>
        </div>

        {/* Item Analysis Data Table */}
        <div className="overflow-x-auto sheet-scroll">
          {filteredItems.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="text-sm font-semibold text-stone-800">
                No item analysis data available for this selection yet.
              </p>
              <p className="mt-1 text-xs text-stone-500 max-w-md mx-auto">
                Upload a Table of Specifications (TOS) and have students complete the online exam to automatically populate per-item mastery and MMC / Developing / LMC classifications.
              </p>
            </div>
          ) : viewMode === 'items' ? (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#661224] text-white">
                  {mode === 'admin' && (
                    <>
                      <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">DEPT</th>
                      <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">GRADE LEVEL</th>
                      <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">SHS CATEGORY</th>
                      <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">SUBJECT</th>
                    </>
                  )}
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-center w-16">ITEM #</th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">CODE</th>
                  <th className="border border-[#8E2A3F] px-3 py-2.5 text-left min-w-[260px]">
                    LEARNING COMPETENCY (FROM TOS)
                  </th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right">CORRECT</th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right">TAKERS</th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right bg-[#865B0A]">
                    MASTERY (%)
                  </th>
                  <th className="border border-[#8E2A3F] px-3 py-2.5 text-left min-w-[220px]">
                    MASTERY INDICATOR (MMC / DEVELOPING / LMC)
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((row, idx) => {
                  const style = getIndicatorStyle(row.status);
                  const rowBg = idx % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white';
                  return (
                    <tr
                      key={`${row.subjectHeader}-${row.itemNumber}-${idx}`}
                      className={`${rowBg} hover:bg-[#F8E8EC]/60 transition-colors`}
                    >
                      {mode === 'admin' && (
                        <>
                          <td className="border border-stone-200 px-2.5 py-2.5 font-semibold text-stone-800 whitespace-nowrap">
                            {row.department}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 text-stone-700 whitespace-nowrap">
                            {row.gradeLevel}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 text-stone-600 whitespace-nowrap">
                            {row.shsCategory || '—'}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 font-semibold text-[#661224] whitespace-nowrap">
                            {row.subjectHeader}
                          </td>
                        </>
                      )}
                      <td className="border border-stone-200 px-2.5 py-2.5 text-center font-mono tabular-nums font-bold text-[#661224]">
                        Item {row.itemNumber}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 font-mono text-[11px] text-stone-600 whitespace-nowrap">
                        {row.competencyCode}
                      </td>
                      <td className="border border-stone-200 px-3 py-2.5 text-stone-800">
                        {row.competency}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-800">
                        {row.correctCount}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-600">
                        {row.totalTakers}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                        {formatPct(row.masteryPct)}
                      </td>
                      <td className={`border border-stone-200 px-3 py-2.5 ${style.cellBg}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-xs ${style.text}`}>{style.label}</span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full bg-black/10 rounded-full overflow-hidden">
                          <div
                            className={`h-full ${style.barColor}`}
                            style={{ width: `${Math.min(100, Math.max(0, row.masteryPct))}%` }}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            /* Competency-Level Consolidated Table */
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#661224] text-white">
                  {mode === 'admin' && (
                    <>
                      <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">DEPT / GRADE</th>
                      <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">SHS CATEGORY</th>
                      <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">SUBJECT</th>
                    </>
                  )}
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">CODE</th>
                  <th className="border border-[#8E2A3F] px-3 py-2.5 text-left min-w-[240px]">
                    LEARNING COMPETENCY
                  </th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-center">ITEM NUMBERS</th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right bg-[#865B0A]">
                    AVG MASTERY (%)
                  </th>
                  <th className="border border-[#8E2A3F] px-3 py-2.5 text-left min-w-[220px]">
                    OVERALL CLASSIFICATION
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredCompetencies.map((comp, idx) => {
                  const style = getIndicatorStyle(comp.status);
                  const rowBg = idx % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white';
                  return (
                    <tr
                      key={`${comp.subjectHeader}-${comp.competencyCode}-${idx}`}
                      className={rowBg}
                    >
                      {mode === 'admin' && (
                        <>
                          <td className="border border-stone-200 px-2.5 py-2.5 whitespace-nowrap">
                            <span className="font-semibold text-stone-900">{comp.department}</span>{' '}
                            <span className="text-stone-500">· {comp.gradeLevel}</span>
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 text-stone-600 whitespace-nowrap">
                            {comp.shsCategory || '—'}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 font-semibold text-[#661224] whitespace-nowrap">
                            {comp.subjectHeader}
                          </td>
                        </>
                      )}
                      <td className="border border-stone-200 px-2.5 py-2.5 font-mono text-[11px] text-stone-600 whitespace-nowrap">
                        {comp.competencyCode}
                      </td>
                      <td className="border border-stone-200 px-3 py-2.5 text-stone-800">
                        {comp.competency}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-center font-mono tabular-nums font-semibold text-stone-800">
                        {comp.itemNumbers.join(', ')}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                        {formatPct(comp.avgMasteryPct)}
                      </td>
                      <td className={`border border-stone-200 px-3 py-2.5 ${style.cellBg}`}>
                        <span className={`text-xs ${style.text}`}>
                          {getMasteryLabel(comp.status)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
