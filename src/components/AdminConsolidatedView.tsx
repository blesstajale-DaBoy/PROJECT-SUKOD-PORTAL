import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ClipboardEdit,
  Eye,
  FileSpreadsheet,
  Lock,
  Pencil,
  PlayCircle,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  Department,
  JHS_GRADE_LEVELS,
  SectionAssessment,
  SHS_GRADE_LEVELS,
  SHS_SUBJECT_CATEGORIES,
  SubjectExamPackage,
  TermOption,
} from '../types/assessment';
import {
  computeGradeLevelConsolidatedTable,
  computeJhsLearningAreaTable,
  computeOverallMpsByTerm,
  computeSchoolSummary,
  computeSectionMetrics,
  computeShsCoreLearningAreaTable,
  ConsolidatedLearningAreaRow,
  formatCleanNum,
  formatNum,
  formatPct,
  formatSubjectDisplayTitle,
  getSectionLeastLearnedCompetencies,
  inferDepartmentFromGrade,
} from '../utils/calculations';
import { exportConsolidatedToExcel } from '../utils/excelService';
import { OfficialAssessmentTable } from './OfficialAssessmentTable';
import {
  ConsolidatedAssessmentChart,
  LearningAreaConsolidatedChart,
  OverallMpsByTermChart,
} from './AssessmentAnalyticsCharts';

interface AdminConsolidatedViewProps {
  records: SectionAssessment[];
  examPackages?: SubjectExamPackage[];
  term: TermOption;
  onChangeTerm?: (next: TermOption) => void;
  schoolName?: string;
  schoolYear: string;
  onChangeSchoolIdentity?: (nextSchoolName: string, nextSchoolYear: string) => void;
  onEditSection: (record: SectionAssessment) => void;
  onDeleteSection: (recordId: string) => void;
  onConductExam: (record: SectionAssessment) => void;
  onOpenUpload: () => void;
}

const TERM_OPTIONS: TermOption[] = ['Term 1', 'Term 2', 'Term 3'];

function formatNullablePct(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val.toFixed(2)}%`;
}

function getProficiencyLevelTextStyle(level: string): string {
  switch (level) {
    case 'Highly Proficient':
      return 'text-emerald-800 font-semibold';
    case 'Proficient':
      return 'text-teal-800 font-semibold';
    case 'Nearly Proficient':
      return 'text-[#93640C] font-semibold';
    case 'Low Proficient':
      return 'text-orange-700 font-semibold';
    case 'Not Proficient':
      return 'text-red-700 font-semibold';
    default:
      return 'text-stone-400';
  }
}

interface NineColumnConsolidatedTableProps {
  id: string;
  title: string;
  subtitle: string;
  firstColumnHeader: string;
  schoolName?: string;
  selectedTerm: TermOption;
  onSelectTerm: (t: TermOption) => void;
  rows: ConsolidatedLearningAreaRow[];
  meanRow: ConsolidatedLearningAreaRow;
  extraControls?: React.ReactNode;
  emptyMessage?: string;
}

const NineColumnConsolidatedTable: React.FC<NineColumnConsolidatedTableProps> = ({
  id,
  title,
  subtitle,
  firstColumnHeader,
  schoolName = 'Barobo National High School',
  selectedTerm,
  onSelectTerm,
  rows,
  meanRow,
  extraControls,
  emptyMessage,
}) => {
  return (
    <section id={id} className="space-y-4 scroll-mt-20">
      <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
        <div className="bg-[#661224] text-white px-4 sm:px-6 py-4 border-b-2 border-[#C99422] flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-medium tracking-wider text-[#FBF1D6]">
              {schoolName} · {selectedTerm}
            </p>
            <h3 className="mt-0.5 text-sm sm:text-lg font-bold tracking-tight text-white">
              {title}
            </h3>
            <p className="text-[11px] text-rose-100 mt-0.5">{subtitle}</p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            {extraControls}
            <div className="inline-flex items-center p-0.5 bg-white/15 rounded-md">
              {TERM_OPTIONS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onSelectTerm(t)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedTerm === t
                      ? 'bg-white text-[#661224] shadow-xs'
                      : 'text-rose-100 hover:text-white'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto sheet-scroll">
          {rows.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-stone-500">
              {emptyMessage || `No subjects recorded for ${selectedTerm}.`}
            </div>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#7B162C] text-white">
                  <th className="border border-[#8E2A3F] px-3 py-2.5 text-left font-bold min-w-[160px]">
                    {firstColumnHeader}
                  </th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-bold bg-[#865B0A] min-w-[82px]">
                    MPS (%)
                  </th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-semibold min-w-[116px]">
                    Highly Proficient (90–100%)
                  </th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-semibold min-w-[104px]">
                    Proficient (75–89%)
                  </th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-semibold min-w-[116px]">
                    Nearly Proficient (50–74%)
                  </th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-semibold min-w-[112px]">
                    Low Proficient (25–49%)
                  </th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-semibold min-w-[110px]">
                    Not Proficient (0–24%)
                  </th>
                  <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-bold bg-[#865B0A] min-w-[88px]">
                    TOTAL (%)
                  </th>
                  <th className="border border-[#8E2A3F] px-3 py-2.5 text-left font-bold min-w-[140px]">
                    PROFICIENCY LEVELS
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => (
                  <tr
                    key={row.label}
                    className={`${
                      idx % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white'
                    } hover:bg-[#F8E8EC]/60 transition-colors`}
                  >
                    <td className="border border-stone-200 px-3 py-2.5 font-bold text-[#661224] whitespace-nowrap">
                      {row.label}
                    </td>
                    <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                      {formatNullablePct(row.mps)}
                    </td>
                    <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-800">
                      {formatNullablePct(row.highlyProficientPct)}
                    </td>
                    <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-800">
                      {formatNullablePct(row.proficientPct)}
                    </td>
                    <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-800">
                      {formatNullablePct(row.nearlyProficientPct)}
                    </td>
                    <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-800">
                      {formatNullablePct(row.lowProficientPct)}
                    </td>
                    <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums text-stone-800">
                      {formatNullablePct(row.notProficientPct)}
                    </td>
                    <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                      {formatNullablePct(row.totalPct)}
                    </td>
                    <td
                      className={`border border-stone-200 px-3 py-2.5 whitespace-nowrap ${getProficiencyLevelTextStyle(
                        row.proficiencyLevel
                      )}`}
                    >
                      {row.proficiencyLevel}
                    </td>
                  </tr>
                ))}

                {/* MEAN Row */}
                <tr className="bg-[#661224] text-white font-bold">
                  <td className="border border-[#8E2A3F] px-3 py-2.5 whitespace-nowrap">
                    {meanRow.label}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                    {formatNullablePct(meanRow.mps)}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {formatNullablePct(meanRow.highlyProficientPct)}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {formatNullablePct(meanRow.proficientPct)}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {formatNullablePct(meanRow.nearlyProficientPct)}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {formatNullablePct(meanRow.lowProficientPct)}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {formatNullablePct(meanRow.notProficientPct)}
                  </td>
                  <td className="border border-[#8E2A3F] px-2.5 py-2.5 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                    {formatNullablePct(meanRow.totalPct)}
                  </td>
                  <td className="border border-[#8E2A3F] px-3 py-2.5 text-[#FBF1D6] whitespace-nowrap">
                    {meanRow.proficiencyLevel}
                  </td>
                </tr>
              </tbody>
            </table>
          )}
        </div>

        <div className="px-4 sm:px-5 py-2.5 bg-[#FAF8F8] border-t border-stone-200 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-stone-500">
          <span>
            <strong className="text-stone-700">MEAN:</strong> = AVERAGE of MPS (%) and each Proficiency Band (%)
          </span>
          <span>
            <strong className="text-stone-700">TOTAL (%)</strong> = SUM of all 5 Proficiency Bands
          </span>
          <span>
            <strong className="text-stone-700">PROFICIENCY LEVELS</strong> = IFS(MPS≤24,&quot;Not Proficient&quot;, ≤49,&quot;Low Proficient&quot;, ≤74,&quot;Nearly Proficient&quot;, ≤89,&quot;Proficient&quot;, ≤100,&quot;Highly Proficient&quot;)
          </span>
        </div>
      </div>

      <LearningAreaConsolidatedChart
        title={`${title} — Graph (${selectedTerm})`}
        subtitle={`${subtitle} · Auto-generated from consolidated table`}
        rows={rows}
        meanRow={meanRow}
      />
    </section>
  );
};

export const AdminConsolidatedView: React.FC<AdminConsolidatedViewProps> = ({
  records,
  examPackages = [],
  term,
  onChangeTerm,
  schoolName = 'Barobo National High School',
  schoolYear,
  onChangeSchoolIdentity,
  onEditSection,
  onDeleteSection,
  onConductExam,
  onOpenUpload,
}) => {
  const [consolidatedTerm, setConsolidatedTerm] = useState<TermOption | 'ALL'>(term);
  const [jhsAreaTerm, setJhsAreaTerm] = useState<TermOption>(term);
  const [shsCoreTerm, setShsCoreTerm] = useState<TermOption>(term);
  const [shsCoreOnly, setShsCoreOnly] = useState<boolean>(true);
  const [gradeLevelTerm, setGradeLevelTerm] = useState<TermOption>(term);
  const [isEditingIdentity, setIsEditingIdentity] = useState(false);
  const [draftSchoolName, setDraftSchoolName] = useState(schoolName);
  const [draftSchoolYear, setDraftSchoolYear] = useState(schoolYear);

  useEffect(() => {
    setConsolidatedTerm(term);
    setJhsAreaTerm(term);
    setShsCoreTerm(term);
    setGradeLevelTerm(term);
  }, [term]);

  useEffect(() => {
    if (!isEditingIdentity) {
      setDraftSchoolName(schoolName);
      setDraftSchoolYear(schoolYear);
    }
  }, [schoolName, schoolYear, isEditingIdentity]);

  const handleSaveSchoolIdentity = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onChangeSchoolIdentity) return;
    const nextName = draftSchoolName.trim() || schoolName;
    const nextYear = draftSchoolYear.trim() || schoolYear;
    onChangeSchoolIdentity(nextName, nextYear);
    setIsEditingIdentity(false);
  };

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

  const termScopedRecords = useMemo(() => {
    if (consolidatedTerm === 'ALL') return records;
    return records.filter((r) => r.term === consolidatedTerm);
  }, [records, consolidatedTerm]);

  const uniqueSubjects = useMemo(() => {
    return Array.from(new Set(termScopedRecords.map((r) => r.subject))).sort();
  }, [termScopedRecords]);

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

  const handleConsolidatedTermSelect = (next: TermOption | 'ALL') => {
    setConsolidatedTerm(next);
    if (next !== 'ALL' && onChangeTerm) {
      onChangeTerm(next);
    }
  };

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return termScopedRecords.filter((r) => {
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
        r.subjectHeader.toLowerCase().includes(q) ||
        r.section.toLowerCase().includes(q) ||
        r.gradeLevel.toLowerCase().includes(q) ||
        r.term.toLowerCase().includes(q) ||
        (r.shsCategory || '').toLowerCase().includes(q) ||
        (r.teacherProfile.name || '').toLowerCase().includes(q)
      );
    });
  }, [
    termScopedRecords,
    searchQuery,
    departmentFilter,
    shsCategoryFilter,
    subjectFilter,
    gradeFilter,
  ]);

  const summary = useMemo(
    () => computeSchoolSummary(filteredRecords),
    [filteredRecords]
  );

  const subjectGroups = useMemo(() => {
    const map = new Map<string, SectionAssessment[]>();
    filteredRecords.forEach((rec) => {
      const key = `${rec.subjectHeader}__${rec.term}`;
      const list = map.get(key) ?? [];
      list.push(rec);
      map.set(key, list);
    });
    return Array.from(map.values()).map((list) => {
      const first = list[0];
      const dept = first.department || inferDepartmentFromGrade(first.gradeLevel);
      const llcSet = new Set<string>();
      list.forEach((item) => {
        const llcItems = getSectionLeastLearnedCompetencies(item, examPackages);
        llcItems.forEach((entry) => {
          if (entry && entry !== '—') llcSet.add(entry);
        });
      });
      return {
        key: `${first.subjectHeader}__${first.term}`,
        subjectHeader: first.subjectHeader,
        subject: first.subject,
        term: first.term,
        department: dept,
        shsCategory: first.shsCategory,
        gradeLevel: first.gradeLevel,
        displayTitle: formatSubjectDisplayTitle(
          first.subjectHeader,
          dept,
          first.shsCategory
        ),
        leastLearnedSummary:
          llcSet.size > 0 ? Array.from(llcSet).slice(0, 2).join(' · ') : '—',
        records: list,
        summary: computeSchoolSummary(list),
      };
    });
  }, [filteredRecords, examPackages]);

  // 4 Additional Admin Consolidated Tables
  const overallMpsByTermRows = useMemo(
    () => computeOverallMpsByTerm(records),
    [records]
  );

  const jhsLearningAreaTable = useMemo(
    () => computeJhsLearningAreaTable(records, jhsAreaTerm),
    [records, jhsAreaTerm]
  );

  const shsCoreLearningAreaTable = useMemo(
    () => computeShsCoreLearningAreaTable(records, shsCoreTerm, shsCoreOnly),
    [records, shsCoreTerm, shsCoreOnly]
  );

  const gradeLevelTable = useMemo(
    () => computeGradeLevelConsolidatedTable(records, gradeLevelTerm),
    [records, gradeLevelTerm]
  );

  if (detailTarget) {
    const detailRecords = detailTarget.sectionId
      ? records.filter((r) => r.id === detailTarget.sectionId)
      : termScopedRecords.filter(
          (r) => r.subjectHeader === detailTarget.subjectHeader
        );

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
          term={consolidatedTerm === 'ALL' ? term : consolidatedTerm}
          schoolName={schoolName}
          schoolYear={schoolYear}
          records={detailRecords}
          examPackages={examPackages}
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
  const activeTermLabel =
    consolidatedTerm === 'ALL' ? 'All Terms (Term 1 – Term 3)' : consolidatedTerm;
  const sampleIpcrfSy =
    filteredRecords[0]?.teacherProfile.ipcrfSchoolYear || 'SY 2025-2026';

  return (
    <div className="space-y-8">
      {/* Quick Section Jump Navigation */}
      <div className="no-print flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap border-b border-stone-200 pb-3">
        {[
          { href: '#admin-consolidated-table', label: 'Consolidated Results & Graph' },
          { href: '#admin-overall-mps-term', label: 'Overall MPS (JHS / SHS by Term)' },
          { href: '#admin-jhs-learning-areas', label: 'JHS Learning Areas' },
          { href: '#admin-shs-core-areas', label: 'SHS Core Learning Areas' },
          { href: '#admin-grade-levels', label: 'Grades 7–12 Consolidated' },
        ].map((link) => (
          <a
            key={link.href}
            href={link.href}
            className="px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-200 rounded-md hover:border-[#661224] hover:text-[#661224] transition-colors whitespace-nowrap shrink-0"
          >
            {link.label}
          </a>
        ))}
      </div>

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
            Mean % Score ({activeTermLabel})
          </p>
        </div>
        <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 bg-white">
          <p className="text-[11px] sm:text-xs text-stone-500">Avg P-Score / Skewness</p>
          <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-stone-900">
            {formatNum(summary.avgPScore, 2)}{' '}
            <span className="text-sm sm:text-base font-medium text-stone-500">
              / {formatNum(summary.avgSkewness, 2)}
            </span>
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">3 × (Mean − Median) ÷ Std. Dev.</p>
        </div>
      </div>

      {/* ==================== 1. MAIN CONSOLIDATED ASSESSMENT RESULTS TABLE (SAME AS TEACHER TABLE) ==================== */}
      <section id="admin-consolidated-table" className="space-y-5 scroll-mt-20">
        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
          {/* Centered Maroon Banner */}
          <div className="bg-[#661224] text-white px-4 sm:px-6 py-4 sm:py-5 text-center border-b-2 border-[#C99422]">
            <p className="text-[11px] sm:text-xs font-medium tracking-wider text-[#FBF1D6]">
              {schoolName} · Office of the Principal
            </p>
            <h2 className="mt-1 text-base sm:text-xl font-bold tracking-tight text-white">
              SUKOD PORTAL — CONSOLIDATED ASSESSMENT RESULTS
            </h2>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-xs text-rose-100">
              <span className="font-semibold text-[#FBF1D6]">{activeTermLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{schoolYear}</span>
              <span aria-hidden="true">·</span>
              <span>Unified Teacher &amp; Admin Official Assessment Sheet</span>
              {onChangeSchoolIdentity && !isEditingIdentity && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftSchoolName(schoolName);
                    setDraftSchoolYear(schoolYear);
                    setIsEditingIdentity(true);
                  }}
                  title="Edit School Name & School Year"
                  className="no-print inline-flex items-center gap-1 ml-1 px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 text-[10px] font-semibold text-[#FBF1D6] transition-colors cursor-pointer"
                >
                  <Pencil className="w-2.5 h-2.5" />
                  Edit School / SY
                </button>
              )}
            </div>
            {onChangeSchoolIdentity && isEditingIdentity && (
              <form
                onSubmit={handleSaveSchoolIdentity}
                className="no-print mt-3 max-w-2xl mx-auto flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2 bg-black/25 border border-white/20 rounded-md p-2.5 text-left"
              >
                <input
                  type="text"
                  value={draftSchoolName}
                  onChange={(e) => setDraftSchoolName(e.target.value)}
                  placeholder="School Name"
                  aria-label="School Name"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white text-stone-900 rounded border border-stone-300 focus:outline-none focus:border-[#C99422]"
                  required
                />
                <input
                  type="text"
                  value={draftSchoolYear}
                  onChange={(e) => setDraftSchoolYear(e.target.value)}
                  placeholder="SY 2026–2027"
                  aria-label="School Year"
                  className="sm:w-36 px-2.5 py-1.5 text-xs bg-white text-stone-900 rounded border border-stone-300 focus:outline-none focus:border-[#C99422]"
                  required
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#C99422] hover:bg-[#B2811C] text-white text-xs font-semibold rounded transition-colors cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditingIdentity(false)}
                    className="inline-flex items-center gap-1 px-2 py-1.5 bg-white/15 hover:bg-white/25 text-white text-xs font-medium rounded transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Filter & Export Bar */}
          <div className="no-print flex flex-col gap-3 px-3.5 sm:px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5">
              {/* Term Selector (Term 1 / Term 2 / Term 3 / All Terms) */}
              <div className="grid grid-cols-4 sm:inline-flex items-center p-0.5 bg-stone-200/80 rounded-md w-full sm:w-auto">
                {(['Term 1', 'Term 2', 'Term 3', 'ALL'] as const).map((tOpt) => (
                  <button
                    key={tOpt}
                    type="button"
                    onClick={() => handleConsolidatedTermSelect(tOpt)}
                    className={`px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      consolidatedTerm === tOpt
                        ? 'bg-white text-[#661224] shadow-xs font-semibold'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {tOpt === 'ALL' ? 'All Terms' : tOpt}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() =>
                    exportConsolidatedToExcel(filteredRecords, activeTermLabel, schoolYear)
                  }
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#661224]" />
                  <span className="hidden sm:inline">Export Consolidated Excel</span>
                  <span className="sm:hidden">Export Excel</span>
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

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2">
              <div className="relative sm:col-span-2 lg:col-span-1">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search subject, section, teacher..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md w-full lg:w-52 focus:outline-none focus:border-[#661224]"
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

              <div className="grid grid-cols-2 sm:inline-flex items-center p-0.5 bg-stone-200/80 rounded-md w-full sm:w-auto sm:col-span-2 lg:col-span-1">
                <button
                  type="button"
                  onClick={() => setGroupMode('sections')}
                  className={`px-2.5 py-1.5 sm:py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
                  className={`px-2.5 py-1.5 sm:py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    groupMode === 'subjects'
                      ? 'bg-white text-[#661224] shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  By Subject
                </button>
              </div>
            </div>
          </div>

          {/* Mobile swipe helper for wide official sheet */}
          {filteredRecords.length > 0 && (
            <div className="no-print md:hidden px-3.5 py-2 bg-[#FEFAEE] border-b border-[#DFC47F]/60 text-[11px] text-[#7A5107]">
              Swipe left or right across the table to inspect all official columns
            </div>
          )}

          {/* Consolidated Data Grid (Identical Structure to Teacher Official Table) */}
          <div className="overflow-x-auto sheet-scroll">
            {filteredRecords.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-medium text-stone-700">
                  No matching assessment records for {activeTermLabel}.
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
                      colSpan={8}
                      className="border border-[#8E2A3F] px-2 py-2 text-center font-bold bg-[#7B162C]"
                    >
                      PROFILE OF SUBJECT TEACHERS
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[68px]">
                      Actual Takers
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[60px]">
                      Min. Score
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[60px]">
                      Max. Score
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[66px]">
                      Average
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[62px]">
                      Median
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[70px]">
                      Std. Deviation
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[88px] bg-[#865B0A] text-white">
                      Mean Percentage Score (MPS)
                    </th>
                    <th colSpan={20} className="border border-[#8E2A3F] px-2 py-2 text-center font-bold bg-[#7B162C]">
                      PROFICIENCY LEVELS
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[78px]">
                      TOTAL N OF TAKERS
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[86px] bg-[#865B0A] text-white">
                      PERCENTAGE OF TOTAL TAKERS (%)
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[76px] bg-[#865B0A] text-white">
                      P-SCORE
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[76px]">
                      SKEWNESS
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-3 py-2 text-left font-bold min-w-[200px] bg-[#7B162C]">
                      LEAST LEARNED COMPETENCIES
                    </th>
                    <th rowSpan={3} className="no-print border border-[#8E2A3F] px-2.5 py-2 text-center font-bold min-w-[120px]">
                      ACTION
                    </th>
                  </tr>

                  <tr className="bg-[#7B162C] text-white text-[11px]">
                    <th rowSpan={2} className="border border-[#8E2A3F] px-2.5 py-1.5 text-left font-semibold min-w-[160px]">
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
                      IPCRF ADJECTIVAL RATING ({sampleIpcrfSy})
                    </th>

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
                    const rowBg = isAlt ? 'bg-[#FDF5F7]' : 'bg-white';
                    const isPending = rec.examStatus === 'pending';
                    const dept = rec.department || inferDepartmentFromGrade(rec.gradeLevel);
                    const recSubjectDisplay = formatSubjectDisplayTitle(
                      rec.subjectHeader,
                      dept,
                      rec.shsCategory
                    );
                    const leastLearnedList = getSectionLeastLearnedCompetencies(rec, examPackages);
                    const leastLearned =
                      leastLearnedList.length > 0 ? leastLearnedList.join('; ') : '—';

                    if (isPending) {
                      return (
                        <tr key={rec.id} className={`${rowBg} hover:bg-[#F8E8EC]/60 transition-colors`}>
                          <td className={`sticky left-0 z-10 ${rowBg} border border-stone-200 px-3 py-2.5 font-semibold text-[#661224] whitespace-nowrap`}>
                            {rec.section}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 text-center font-medium text-stone-700 whitespace-nowrap">
                            {rec.term}
                          </td>
                          <td className="border border-stone-200 px-3 py-2.5 text-stone-800 whitespace-nowrap">
                            {rec.teacherProfile.name || '—'}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 whitespace-nowrap">
                            <div className="font-semibold text-stone-900">{recSubjectDisplay}</div>
                            <div className="text-[10px] text-stone-500">
                              {dept} · {rec.gradeLevel}
                            </div>
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 font-semibold text-[#661224] whitespace-nowrap">
                            {rec.section}
                          </td>
                          <td className="border border-stone-200 px-2 py-2.5 text-center font-mono tabular-nums text-stone-700">
                            {rec.teacherProfile.age || '—'}
                          </td>
                          <td className="border border-stone-200 px-2 py-2.5 text-center text-stone-700">
                            {rec.teacherProfile.sex || '—'}
                          </td>
                          <td className="border border-stone-200 px-2 py-2.5 text-center text-stone-700">
                            {rec.teacherProfile.civilStatus || '—'}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 text-stone-700 whitespace-nowrap">
                            {rec.teacherProfile.educationalAttainment || '—'}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 text-stone-700 whitespace-nowrap">
                            {rec.teacherProfile.position || '—'}
                          </td>
                          <td className="border border-stone-200 px-2.5 py-2.5 text-stone-700 whitespace-nowrap">
                            {rec.teacherProfile.ipcrfRating || '—'}
                          </td>
                          <td colSpan={32} className="border border-stone-200 px-4 py-2.5 text-left">
                            <div className="flex flex-wrap items-center gap-3">
                              <span className="inline-flex items-center gap-1.5 text-xs text-stone-600">
                                <Lock className="w-3.5 h-3.5 text-[#93640C]" />
                                Awaiting exam completion — metrics auto-reveal upon submission.
                              </span>
                              <button
                                type="button"
                                onClick={() => onConductExam(rec)}
                                className="no-print inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#661224] rounded hover:bg-[#7B162C] cursor-pointer"
                              >
                                <PlayCircle className="w-3.5 h-3.5" />
                                Conduct Exam
                              </button>
                            </div>
                          </td>
                          <td className="no-print border border-stone-200 px-2 py-2 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                title="Edit Teacher Profile"
                                onClick={() => onEditSection(rec)}
                                className="p-1.5 text-stone-500 hover:text-[#661224] hover:bg-stone-100 rounded cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Delete Section"
                                onClick={() => onDeleteSection(rec.id)}
                                className="p-1.5 text-stone-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    }

                    const m = computeSectionMetrics(rec);

                    return (
                      <tr
                        key={rec.id}
                        className={`${rowBg} hover:bg-[#F8E8EC]/60 transition-colors`}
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
                        <td className="border border-stone-200 px-2.5 py-2.5 whitespace-nowrap">
                          <div className="font-semibold text-stone-900">{recSubjectDisplay}</div>
                          <div className="text-[10px] text-stone-500">
                            {dept} · {rec.gradeLevel}
                          </div>
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2.5 font-semibold text-[#661224] whitespace-nowrap">
                          {rec.section}
                        </td>
                        <td className="border border-stone-200 px-2 py-2.5 text-center font-mono tabular-nums text-stone-700">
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
                            <td className="border border-stone-200 px-1.5 py-2.5 text-right font-mono tabular-nums text-stone-700">
                              {band.male}
                            </td>
                            <td className="border border-stone-200 px-1.5 py-2.5 text-right font-mono tabular-nums text-stone-700">
                              {band.female}
                            </td>
                            <td className="border border-stone-200 px-1.5 py-2.5 text-right font-mono tabular-nums font-semibold text-stone-900">
                              {band.totalN}
                            </td>
                            <td className="border border-stone-200 px-1.5 py-2.5 text-right font-mono tabular-nums bg-[#FEFAEE] text-[#93640C] font-medium">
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

                        <td className="no-print border border-stone-200 px-2 py-2 text-center whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              title="Inspect Full Sheet"
                              onClick={() =>
                                setDetailTarget({
                                  subjectHeader: rec.subjectHeader,
                                  sectionId: rec.id,
                                })
                              }
                              className="p-1.5 text-[#661224] hover:bg-[#FDF5F7] rounded transition-colors cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Record / Re-take Exam Scores"
                              onClick={() => onConductExam(rec)}
                              className="p-1.5 text-stone-500 hover:text-[#661224] hover:bg-stone-100 rounded transition-colors cursor-pointer"
                            >
                              <ClipboardEdit className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Edit Teacher Profile"
                              onClick={() => onEditSection(rec)}
                              className="p-1.5 text-stone-500 hover:text-[#661224] hover:bg-stone-100 rounded transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Delete Section Record"
                              onClick={() => onDeleteSection(rec.id)}
                              className="p-1.5 text-stone-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {/* School-Wide Consolidated Summary Footer Row */}
                  <tr className="bg-[#661224] text-white font-semibold">
                    <td className="sticky left-0 z-10 bg-[#661224] border border-[#8E2A3F] px-3 py-3 text-left whitespace-nowrap">
                      SCHOOL SUMMARY
                    </td>
                    <td
                      colSpan={10}
                      className="border border-[#8E2A3F] px-3 py-3 text-left font-normal text-rose-100 whitespace-nowrap"
                    >
                      {summary.completedSections}/{summary.totalSections} Conducted · Male:{' '}
                      <span className="font-mono font-semibold text-white">
                        {summary.totalMale}
                      </span>{' '}
                      · Female:{' '}
                      <span className="font-mono font-semibold text-white">
                        {summary.totalFemale}
                      </span>
                    </td>
                    <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {summary.totalTakers}
                    </td>
                    <td
                      colSpan={5}
                      className="border border-[#8E2A3F] px-2.5 py-3 text-center text-[11px] font-normal text-rose-100"
                    >
                      Avg MPS →
                    </td>
                    <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                      {formatPct(summary.avgMps)}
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
                    <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums">
                      {summary.totalProficiencyN}
                    </td>
                    <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                      {formatPct(summary.totalProficiencyPct)}
                    </td>
                    <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                      {formatNum(summary.avgPScore, 2)}
                    </td>
                    <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums">
                      {formatNum(summary.avgSkewness, 2)}
                    </td>
                    <td className="border border-[#8E2A3F] px-3 py-3 text-left text-[11px] font-normal text-rose-100 whitespace-nowrap">
                      Item Analysis Linked
                    </td>
                    <td className="no-print border border-[#8E2A3F] px-2.5 py-3 text-center text-rose-200 font-normal">
                      Consolidated
                    </td>
                  </tr>
                </tbody>
              </table>
            ) : (
              /* Subject-Level Consolidated Grouping */
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-[#661224] text-white">
                    <th rowSpan={3} className="border border-[#8E2A3F] px-3 py-2 text-left">DEPT</th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center">TERM</th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-3 py-2 text-left">SUBJECT SHEET</th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-center">SECTIONS</th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-right">TOTAL TAKERS</th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-right bg-[#865B0A]">AVG MPS</th>
                    <th colSpan={20} className="border border-[#8E2A3F] px-2 py-1.5 text-center font-bold bg-[#7B162C]">
                      PROFICIENCY LEVELS
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-center min-w-[76px]">
                      TOTAL N OF TAKERS
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2 py-2 text-center min-w-[84px] bg-[#865B0A]">
                      PERCENTAGE (%)
                    </th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-right bg-[#865B0A]">AVG P-SCORE</th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-2.5 py-2 text-right">SKEWNESS</th>
                    <th rowSpan={3} className="border border-[#8E2A3F] px-3 py-2 text-left min-w-[200px] bg-[#7B162C]">
                      LEAST LEARNED COMPETENCIES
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
                  {subjectGroups.map((g, idx) => {
                    const gbt = g.summary.bandTotals;
                    return (
                      <tr
                        key={g.key}
                        className={idx % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white'}
                      >
                        <td className="border border-stone-200 px-3 py-2 font-semibold text-stone-700 whitespace-nowrap">
                          {g.department}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2 text-center font-medium text-stone-700 whitespace-nowrap">
                          {g.term}
                        </td>
                        <td className="border border-stone-200 px-3 py-2 font-bold text-[#661224] whitespace-nowrap">
                          <div>{g.displayTitle}</div>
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
                        <td className="border border-stone-200 px-2.5 py-2 text-right font-mono tabular-nums font-semibold bg-[#FEFAEE] text-[#93640C]">
                          {formatNum(g.summary.avgPScore, 2)}
                        </td>
                        <td className="border border-stone-200 px-2.5 py-2 text-right font-mono tabular-nums">
                          {formatNum(g.summary.avgSkewness, 2)}
                        </td>
                        <td className="border border-stone-200 px-3 py-2 text-left text-[11px] text-stone-700 max-w-[240px]">
                          <span className="line-clamp-2" title={g.leastLearnedSummary}>
                            {g.leastLearnedSummary}
                          </span>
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

                  <tr className="bg-[#661224] text-white font-semibold">
                    <td colSpan={3} className="border border-[#8E2A3F] px-3 py-3 text-left whitespace-nowrap">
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
                    <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums bg-[#865B0A] text-[#FEFAEE]">
                      {formatNum(summary.avgPScore, 2)}
                    </td>
                    <td className="border border-[#8E2A3F] px-2.5 py-3 text-right font-mono tabular-nums">
                      {formatNum(summary.avgSkewness, 2)}
                    </td>
                    <td className="border border-[#8E2A3F] px-3 py-3 text-left text-[11px] font-normal text-rose-100 whitespace-nowrap">
                      Item Analysis Linked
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
                <strong className="text-stone-700">P-SCORE</strong> = Weighted Sum of Proficiency % (30 items: 28/25/19/11/3 · 50 items: 48/41/31/19/6 · 60 items: 58/49/37/20/7)
              </span>
              <span>
                <strong className="text-stone-700">Skewness</strong> = 3 × (Mean − Median) ÷ Std. Dev.
              </span>
            </div>
            <span className="no-print text-stone-400">
              All columns synced with Teacher Official Assessment Table
            </span>
          </div>
        </div>

        {/* Auto-Generated Graph Based on Consolidated Assessment Results */}
        <ConsolidatedAssessmentChart
          title="Consolidated Assessment Results Graph"
          subtitle={`${activeTermLabel} · ${schoolYear} · Based on filtered Consolidated Assessment Results`}
          records={filteredRecords}
          mode="subject"
        />
      </section>

      {/* ==================== 2. OVERALL MPS FOR JHS, SHS BY TERM + AUTO GRAPH ==================== */}
      <section id="admin-overall-mps-term" className="space-y-4 scroll-mt-20">
        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
          <div className="bg-[#661224] text-white px-4 sm:px-6 py-4 border-b-2 border-[#C99422]">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-medium tracking-wider text-[#FBF1D6]">
                {schoolName} · {schoolYear}
              </p>
              {onChangeSchoolIdentity && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftSchoolName(schoolName);
                    setDraftSchoolYear(schoolYear);
                    setIsEditingIdentity(true);
                    document.getElementById('admin-consolidated-table')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  title="Edit School Name & School Year"
                  className="no-print inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/15 hover:bg-white/25 text-[10px] font-semibold text-[#FBF1D6] transition-colors cursor-pointer"
                >
                  <Pencil className="w-2.5 h-2.5" />
                  Edit
                </button>
              )}
            </div>
            <h3 className="mt-0.5 text-sm sm:text-lg font-bold tracking-tight text-white">
              Overall MPS for JHS, SHS by Term
            </h3>
            <p className="text-[11px] text-rose-100 mt-0.5">
              Mean Percentage Score (MPS) summary across Term 1, Term 2, Term 3, and Total for Junior High School and Senior High School.
            </p>
          </div>

          <div className="overflow-x-auto sheet-scroll">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#7B162C] text-white">
                  <th className="border border-[#8E2A3F] px-4 py-2.5 text-left font-bold min-w-[140px]">
                    MPS
                  </th>
                  <th className="border border-[#8E2A3F] px-4 py-2.5 text-right font-bold min-w-[110px]">
                    Term 1
                  </th>
                  <th className="border border-[#8E2A3F] px-4 py-2.5 text-right font-bold min-w-[110px]">
                    Term 2
                  </th>
                  <th className="border border-[#8E2A3F] px-4 py-2.5 text-right font-bold min-w-[110px]">
                    Term 3
                  </th>
                  <th className="border border-[#8E2A3F] px-4 py-2.5 text-right font-bold bg-[#865B0A] min-w-[120px]">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {overallMpsByTermRows.map((row) => {
                  const isAvg = row.label === 'Average';
                  return (
                    <tr
                      key={row.label}
                      className={
                        isAvg
                          ? 'bg-[#661224] text-white font-bold'
                          : row.label === 'SHS'
                          ? 'bg-[#FDF5F7]'
                          : 'bg-white'
                      }
                    >
                      <td
                        className={`border px-4 py-3 font-bold whitespace-nowrap ${
                          isAvg
                            ? 'border-[#8E2A3F] text-[#FBF1D6]'
                            : 'border-stone-200 text-[#661224]'
                        }`}
                      >
                        {row.label}
                      </td>
                      <td
                        className={`border px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                          isAvg ? 'border-[#8E2A3F]' : 'border-stone-200 text-stone-800'
                        }`}
                      >
                        {formatNullablePct(row.term1)}
                      </td>
                      <td
                        className={`border px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                          isAvg ? 'border-[#8E2A3F]' : 'border-stone-200 text-stone-800'
                        }`}
                      >
                        {formatNullablePct(row.term2)}
                      </td>
                      <td
                        className={`border px-4 py-3 text-right font-mono tabular-nums font-semibold ${
                          isAvg ? 'border-[#8E2A3F]' : 'border-stone-200 text-stone-800'
                        }`}
                      >
                        {formatNullablePct(row.term3)}
                      </td>
                      <td
                        className={`border px-4 py-3 text-right font-mono tabular-nums font-bold ${
                          isAvg
                            ? 'border-[#8E2A3F] bg-[#865B0A] text-[#FEFAEE]'
                            : 'border-stone-200 bg-[#FEFAEE] text-[#93640C]'
                        }`}
                      >
                        {formatNullablePct(row.total)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <OverallMpsByTermChart rows={overallMpsByTermRows} schoolYear={schoolYear} />
      </section>

      {/* ==================== 3. OVER-ALL CONSOLIDATED DATA ACCORDING TO JHS LEARNING AREAS ==================== */}
      <NineColumnConsolidatedTable
        id="admin-jhs-learning-areas"
        title="Over-all Consolidated Data According to JHS Learning Areas"
        subtitle={`Junior High School (Grades 7–10) · ${schoolYear}`}
        firstColumnHeader="Learning Areas / Subject"
        schoolName={schoolName}
        selectedTerm={jhsAreaTerm}
        onSelectTerm={setJhsAreaTerm}
        rows={jhsLearningAreaTable.rows}
        meanRow={jhsLearningAreaTable.meanRow}
      />

      {/* ==================== 4. OVER-ALL CONSOLIDATED DATA ACCORDING TO SHS CORE LEARNING AREAS ==================== */}
      <NineColumnConsolidatedTable
        id="admin-shs-core-areas"
        title="Over-all Consolidated Data According to SHS CORE Learning Areas"
        subtitle={`Senior High School (Grades 11–12) · Based on subjects offered in ${shsCoreTerm} · ${schoolYear}`}
        firstColumnHeader="Learning Areas / Subject"
        schoolName={schoolName}
        selectedTerm={shsCoreTerm}
        onSelectTerm={setShsCoreTerm}
        rows={shsCoreLearningAreaTable.rows}
        meanRow={shsCoreLearningAreaTable.meanRow}
        emptyMessage={`No SHS ${
          shsCoreOnly ? 'Core ' : ''
        }subjects recorded for ${shsCoreTerm}.`}
        extraControls={
          <div className="inline-flex items-center p-0.5 bg-white/15 rounded-md">
            <button
              type="button"
              onClick={() => setShsCoreOnly(true)}
              className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                shsCoreOnly ? 'bg-white text-[#661224]' : 'text-rose-100 hover:text-white'
              }`}
            >
              SHS Core Only
            </button>
            <button
              type="button"
              onClick={() => setShsCoreOnly(false)}
              className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                !shsCoreOnly ? 'bg-white text-[#661224]' : 'text-rose-100 hover:text-white'
              }`}
            >
              All SHS Subjects
            </button>
          </div>
        }
      />

      {/* ==================== 5. OVER-ALL CONSOLIDATED ASSESSMENT DATA BY GRADE LEVELS (GRADES 7–12) ==================== */}
      <NineColumnConsolidatedTable
        id="admin-grade-levels"
        title="Over-all Consolidated Assessment Data by Grade Levels (Grades 7–12)"
        subtitle={`School-Wide Consolidated Performance by Grade Level · ${schoolYear}`}
        firstColumnHeader="Grade Level"
        schoolName={schoolName}
        selectedTerm={gradeLevelTerm}
        onSelectTerm={setGradeLevelTerm}
        rows={gradeLevelTable.rows}
        meanRow={gradeLevelTable.meanRow}
      />
    </div>
  );
};
