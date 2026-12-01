import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Award,
  CheckCircle2,
  Download,
  Lock,
  Search,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ExamActivityLog,
  ExamScheduleConfig,
  SectionAssessment,
  TermOption,
  UserAccount,
} from '../types/assessment';
import {
  formatPct,
  PROFICIENCY_BAND_META,
  round2,
} from '../utils/calculations';

interface TeacherStudentScoresViewProps {
  activeAccount: UserAccount;
  term: TermOption;
  schoolYear: string;
  selectedSubjectHeader: string;
  availableSubjects: string[];
  onSelectSubject: (subjectHeader: string) => void;
  assessments: SectionAssessment[];
  activityLogs: ExamActivityLog[];
  schedules: ExamScheduleConfig[];
  compact?: boolean;
  onOpenFullView?: () => void;
}

interface NormalizedStudentScoreRow {
  key: string;
  lrn: string;
  studentName: string;
  sex: 'Male' | 'Female';
  section: string;
  subjectHeader: string;
  term: TermOption;
  score: number;
  totalItems: number;
  percentage: number;
  proficiencyLabel: string;
  proficiencyColorClass: string;
  passed: boolean;
  passingScorePct: number;
  attemptNumber: number;
  submittedAt?: string;
}

function classifyProficiencyBand(pct: number): {
  label: string;
  colorClass: string;
} {
  if (pct >= 90) {
    return {
      label: 'Highly Proficient (100%–90%)',
      colorClass: 'text-emerald-800 bg-emerald-50 border-emerald-200',
    };
  }
  if (pct >= 75) {
    return {
      label: 'Proficient (89%–75%)',
      colorClass: 'text-emerald-700 bg-emerald-50/60 border-emerald-200',
    };
  }
  if (pct >= 50) {
    return {
      label: 'Nearly Proficient (74%–50%)',
      colorClass: 'text-[#7A5107] bg-[#FEFAEE] border-[#DFC47F]',
    };
  }
  if (pct >= 25) {
    return {
      label: 'Low Proficient (49%–25%)',
      colorClass: 'text-orange-800 bg-orange-50 border-orange-200',
    };
  }
  return {
    label: 'Not Proficient (24%–0%)',
    colorClass: 'text-red-800 bg-red-50 border-red-200',
  };
}

function formatSubmittedAt(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const TeacherStudentScoresView: React.FC<TeacherStudentScoresViewProps> = ({
  activeAccount,
  term,
  schoolYear,
  selectedSubjectHeader,
  availableSubjects,
  onSelectSubject,
  assessments,
  activityLogs,
  schedules,
  compact = false,
  onOpenFullView,
}) => {
  const [sectionFilter, setSectionFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  useEffect(() => {
    setSectionFilter('ALL');
  }, [selectedSubjectHeader, term]);

  const isSuperAdmin = activeAccount.role === 'super_admin';

  // Strictly scope assessments & logs ONLY to subjects belonging to this Teacher account
  const allowedSubjectsSet = useMemo(() => {
    const set = new Set<string>();
    if (!isSuperAdmin) {
      activeAccount.assignedSubjects.forEach((s) => set.add(s));
      assessments
        .filter((a) => a.teacherId === activeAccount.id)
        .forEach((a) => set.add(a.subjectHeader));
    }
    return set;
  }, [activeAccount, assessments, isSuperAdmin]);

  const schedulePassingMap = useMemo(() => {
    const map = new Map<string, number>();
    schedules.forEach((sch) => {
      map.set(sch.sectionAssessmentId, sch.passingScorePct);
    });
    return map;
  }, [schedules]);

  // Build deduplicated student score rows strictly scoped to this teacher's subject & selected term
  const subjectStudentScores = useMemo<NormalizedStudentScoreRow[]>(() => {
    const rows: NormalizedStudentScoreRow[] = [];
    const seenKeys = new Set<string>();

    const belongsToTeacherAndSelection = (
      subjectHeader: string,
      rowTerm: TermOption,
      sectionAssessmentId?: string
    ): boolean => {
      if (rowTerm !== term) return false;
      if (subjectHeader !== selectedSubjectHeader) return false;
      if (isSuperAdmin) return true;
      if (allowedSubjectsSet.has(subjectHeader)) return true;
      if (sectionAssessmentId) {
        const sec = assessments.find((a) => a.id === sectionAssessmentId);
        if (sec && sec.teacherId === activeAccount.id) return true;
      }
      return false;
    };

    // 1. Primary source: Submitted Exam Activity Logs (Student LRN Portal submissions & retakes)
    for (const log of activityLogs) {
      if (log.status !== 'submitted' || log.score === undefined || !log.totalItems) {
        continue;
      }
      if (
        !belongsToTeacherAndSelection(
          log.subjectHeader,
          log.term,
          log.sectionAssessmentId
        )
      ) {
        continue;
      }

      const dedupeKey = `${log.sectionAssessmentId}__${(
        log.studentLrn || log.studentName
      ).toUpperCase()}__${log.retakeAttemptNumber || 1}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const pct =
        log.percentage !== undefined
          ? round2(log.percentage)
          : round2((log.score / log.totalItems) * 100);
      const passingPct = schedulePassingMap.get(log.sectionAssessmentId) ?? 75;
      const passed = log.passed !== undefined ? log.passed : pct >= passingPct;
      const prof = classifyProficiencyBand(pct);

      rows.push({
        key: `log-${log.id}`,
        lrn: log.studentLrn || '—',
        studentName: log.studentName,
        sex: log.studentSex,
        section: log.section,
        subjectHeader: log.subjectHeader,
        term: log.term,
        score: log.score,
        totalItems: log.totalItems,
        percentage: pct,
        proficiencyLabel: prof.label,
        proficiencyColorClass: prof.colorClass,
        passed,
        passingScorePct: passingPct,
        attemptNumber: log.retakeAttemptNumber || 1,
        submittedAt: log.submitTime || log.startTime,
      });
    }

    // 2. Secondary source: SectionAssessment.studentSubmissions (Classroom Exam Sessions)
    for (const sec of assessments) {
      if (!belongsToTeacherAndSelection(sec.subjectHeader, sec.term, sec.id)) {
        continue;
      }
      if (!sec.studentSubmissions || sec.studentSubmissions.length === 0) {
        continue;
      }

      const passingPct = schedulePassingMap.get(sec.id) ?? 75;
      for (const sub of sec.studentSubmissions) {
        const attempt = sub.attemptNumber || 1;
        const dedupeKey = `${sec.id}__${(
          sub.studentLrn || sub.studentName
        ).toUpperCase()}__${attempt}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        const total = sub.totalItems || sec.totalItems || 1;
        const pct = round2((sub.score / total) * 100);
        const passed = pct >= passingPct;
        const prof = classifyProficiencyBand(pct);

        rows.push({
          key: `sub-${sec.id}-${sub.id}`,
          lrn: sub.studentLrn || 'Classroom Session',
          studentName: sub.studentName,
          sex: sub.sex,
          section: sec.section,
          subjectHeader: sec.subjectHeader,
          term: sec.term,
          score: sub.score,
          totalItems: total,
          percentage: pct,
          proficiencyLabel: prof.label,
          proficiencyColorClass: prof.colorClass,
          passed,
          passingScorePct: passingPct,
          attemptNumber: attempt,
          submittedAt: sub.submittedAt || sec.updatedAt,
        });
      }
    }

    // Sort newest submission first, then alphabetically by student name
    return rows.sort((a, b) => {
      const timeA = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
      const timeB = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
      if (timeB !== timeA) return timeB - timeA;
      return a.studentName.localeCompare(b.studentName);
    });
  }, [
    activityLogs,
    assessments,
    activeAccount.id,
    allowedSubjectsSet,
    isSuperAdmin,
    schedulePassingMap,
    selectedSubjectHeader,
    term,
  ]);

  const availableSections = useMemo(() => {
    const set = new Set<string>();
    subjectStudentScores.forEach((r) => set.add(r.section));
    assessments.forEach((sec) => {
      if (sec.term !== term || sec.subjectHeader !== selectedSubjectHeader) return;
      if (
        !isSuperAdmin &&
        !allowedSubjectsSet.has(sec.subjectHeader) &&
        sec.teacherId !== activeAccount.id
      ) {
        return;
      }
      if (sec.section) set.add(sec.section);
    });
    return Array.from(set).sort();
  }, [
    subjectStudentScores,
    assessments,
    term,
    selectedSubjectHeader,
    isSuperAdmin,
    allowedSubjectsSet,
    activeAccount.id,
  ]);

  const sectionScopedRows = useMemo(() => {
    if (sectionFilter === 'ALL') return subjectStudentScores;
    return subjectStudentScores.filter((row) => row.section === sectionFilter);
  }, [subjectStudentScores, sectionFilter]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sectionScopedRows.filter((row) => {
      if (!q) return true;
      return (
        row.studentName.toLowerCase().includes(q) ||
        row.lrn.toLowerCase().includes(q) ||
        row.section.toLowerCase().includes(q)
      );
    });
  }, [sectionScopedRows, searchQuery]);

  // Summary metrics scoped strictly to the selected subject and section (unique students, latest attempt)
  const sectionSummary = useMemo(() => {
    const latestByStudent = new Map<string, NormalizedStudentScoreRow>();
    for (const row of sectionScopedRows) {
      const identity =
        row.lrn && row.lrn !== '—' && row.lrn !== 'Classroom Session'
          ? row.lrn.toUpperCase()
          : row.studentName.toUpperCase();
      const studentKey = `${row.section.toUpperCase()}__${identity}`;
      if (!latestByStudent.has(studentKey)) {
        latestByStudent.set(studentKey, row);
      }
    }

    const uniqueStudents = Array.from(latestByStudent.values());

    // Live Proficiency Levels distribution strictly derived from Male & Female student counts
    const bandCounts: Record<
      'highlyProficient' | 'proficient' | 'nearlyProficient' | 'lowProficient' | 'notProficient',
      { male: number; female: number }
    > = {
      highlyProficient: { male: 0, female: 0 },
      proficient: { male: 0, female: 0 },
      nearlyProficient: { male: 0, female: 0 },
      lowProficient: { male: 0, female: 0 },
      notProficient: { male: 0, female: 0 },
    };

    for (const stu of uniqueStudents) {
      const sexKey = stu.sex === 'Female' ? 'female' : 'male';
      if (stu.percentage >= 90) bandCounts.highlyProficient[sexKey] += 1;
      else if (stu.percentage >= 75) bandCounts.proficient[sexKey] += 1;
      else if (stu.percentage >= 50) bandCounts.nearlyProficient[sexKey] += 1;
      else if (stu.percentage >= 25) bandCounts.lowProficient[sexKey] += 1;
      else bandCounts.notProficient[sexKey] += 1;
    }

    const totalMale = Object.values(bandCounts).reduce((s, c) => s + c.male, 0);
    const totalFemale = Object.values(bandCounts).reduce((s, c) => s + c.female, 0);
    const totalProficiencyN = totalMale + totalFemale;

    const proficiencyBands = PROFICIENCY_BAND_META.map((meta) => {
      const { male, female } = bandCounts[meta.key];
      const totalN = male + female;
      const percentage =
        totalProficiencyN > 0 ? (totalN / totalProficiencyN) * 100 : 0;
      return {
        key: meta.key,
        label: meta.label,
        rangeLabel: meta.rangeLabel,
        male,
        female,
        totalN,
        percentage,
      };
    });

    const totalProficiencyPct = totalProficiencyN > 0 ? 100 : 0;

    if (uniqueStudents.length === 0) {
      return {
        completedStudents: 0,
        passed: 0,
        failed: 0,
        avgPct: 0,
        avgRawScore: 0,
        avgTotalItems: 0,
        passRatePct: 0,
        totalMale: 0,
        totalFemale: 0,
        totalProficiencyN: 0,
        totalProficiencyPct: 0,
        proficiencyBands,
      };
    }

    const passed = uniqueStudents.filter((r) => r.passed).length;
    const sumPct = uniqueStudents.reduce((sum, r) => sum + r.percentage, 0);
    const sumScore = uniqueStudents.reduce((sum, r) => sum + r.score, 0);
    const sumItems = uniqueStudents.reduce((sum, r) => sum + r.totalItems, 0);

    return {
      completedStudents: uniqueStudents.length,
      passed,
      failed: uniqueStudents.length - passed,
      avgPct: round2(sumPct / uniqueStudents.length),
      avgRawScore: round2(sumScore / uniqueStudents.length),
      avgTotalItems: round2(sumItems / uniqueStudents.length),
      passRatePct: round2((passed / uniqueStudents.length) * 100),
      totalMale,
      totalFemale,
      totalProficiencyN,
      totalProficiencyPct,
      proficiencyBands,
    };
  }, [sectionScopedRows]);

  const activeSectionLabel =
    sectionFilter === 'ALL'
      ? availableSections.length > 0
        ? `All Sections (${availableSections.length})`
        : 'All Sections'
      : `Section ${sectionFilter}`;

  const handleExportExcel = () => {
    const exportRows = filteredRows.map((row, idx) => ({
      '#': idx + 1,
      LRN: row.lrn,
      'Student Name': row.studentName,
      Sex: row.sex,
      Section: row.section,
      Subject: row.subjectHeader,
      Term: row.term,
      'Raw Score': `${row.score} / ${row.totalItems}`,
      Score: row.score,
      'Total Items': row.totalItems,
      'Percentage (%)': row.percentage,
      'Proficiency Level': row.proficiencyLabel,
      Remarks: row.passed ? 'Passed' : 'Did Not Pass',
      Attempt: `Attempt #${row.attemptNumber}`,
      'Submitted At': formatSubmittedAt(row.submittedAt),
    }));

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Student Exam Scores');
    const safeSubject = selectedSubjectHeader.replace(/[^A-Z0-9]+/gi, '_');
    XLSX.writeFile(wb, `Student_Scores_${safeSubject}_${term.replace(/\s+/g, '')}.xlsx`);
  };

  return (
    <div className="space-y-5">
      {!compact && (
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-stone-900 tracking-tight">
              Student Examination Scores — {selectedSubjectHeader}
            </h1>
            <p className="mt-1 text-xs text-stone-500">
              Individual scores revealed automatically once learners finish their examination. Only learners taking{' '}
              <strong className="text-[#661224]">{selectedSubjectHeader}</strong> ({term} · {schoolYear}) are visible in this account.
            </p>
          </div>

          {availableSubjects.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {availableSubjects.map((subj) => (
                <button
                  key={subj}
                  type="button"
                  onClick={() => {
                    onSelectSubject(subj);
                    setSectionFilter('ALL');
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selectedSubjectHeader === subj
                      ? 'bg-[#661224] text-white'
                      : 'bg-white border border-stone-300 text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  {subj}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Assessment Summary Card — Selected Subject & Section */}
      <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
        <div className="px-4 sm:px-5 py-3 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-xs font-bold text-stone-900">
              Assessment Completion &amp; Class Average Summary
            </h2>
            <p className="text-[11px] text-stone-500 mt-0.5 flex flex-wrap items-center gap-x-1.5">
              <span className="font-semibold text-[#661224]">{selectedSubjectHeader}</span>
              <span aria-hidden="true">·</span>
              <span>{activeSectionLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{term}</span>
            </p>
          </div>

          {availableSections.length > 0 && (
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              aria-label="Select section for summary and score list"
              className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-md text-stone-700 w-full sm:w-auto focus:outline-none focus:border-[#661224]"
            >
              <option value="ALL">All Sections ({availableSections.length})</option>
              {availableSections.map((sec) => (
                <option key={sec} value={sec}>
                  Section {sec}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-stone-200">
          <div className="px-4 sm:px-5 py-4 bg-white">
            <p className="text-xs font-medium text-stone-500">
              Students Completed Assessment
            </p>
            <p className="mt-1 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#661224]">
              {sectionSummary.completedStudents}
            </p>
            <p className="mt-1 text-[11px] text-stone-500">
              {sectionSummary.completedStudents > 0 ? (
                <>
                  <span className="font-mono tabular-nums font-semibold text-emerald-700">
                    {sectionSummary.passed}
                  </span>{' '}
                  passed ·{' '}
                  <span className="font-mono tabular-nums font-semibold text-red-700">
                    {sectionSummary.failed}
                  </span>{' '}
                  did not pass
                </>
              ) : (
                'No completed assessments recorded yet for this selection'
              )}
            </p>
          </div>

          <div className="px-4 sm:px-5 py-4 bg-[#FEFAEE]">
            <p className="text-xs font-medium text-[#7A5107]">
              Class Average ({activeSectionLabel})
            </p>
            <p className="mt-1 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#93640C]">
              {sectionSummary.completedStudents > 0
                ? formatPct(sectionSummary.avgPct)
                : '—'}
            </p>
            <p className="mt-1 text-[11px] text-[#7A5107]/85">
              {sectionSummary.completedStudents > 0 ? (
                <>
                  Mean score{' '}
                  <span className="font-mono tabular-nums font-semibold">
                    {sectionSummary.avgRawScore} / {sectionSummary.avgTotalItems}
                  </span>{' '}
                  ·{' '}
                  <span className="font-mono tabular-nums font-semibold">
                    {formatPct(sectionSummary.passRatePct)}
                  </span>{' '}
                  pass rate
                </>
              ) : (
                'Updates automatically as students submit their exam'
              )}
            </p>
          </div>
        </div>
      </div>

      {/* Live Auto-Calculated Proficiency Levels Matrix (Male / Female) for Full View */}
      {!compact && (
        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
          <div className="px-4 sm:px-5 py-3 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-stone-900">
                Proficiency Levels Breakdown (Male / Female)
              </h2>
              <p className="text-[11px] text-stone-500 mt-0.5">
                Auto-calculated from completed student scores for{' '}
                <span className="font-semibold text-[#661224]">{selectedSubjectHeader}</span> ·{' '}
                {activeSectionLabel}
              </p>
            </div>
            <span className="text-[11px] font-mono text-stone-500">
              TOTAL N = MALE + FEMALE
            </span>
          </div>

          <div className="overflow-x-auto sheet-scroll">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#661224] text-white">
                  <th
                    colSpan={20}
                    className="border border-[#8E2A3F] px-2 py-1.5 text-center font-bold bg-[#7B162C]"
                  >
                    PROFICIENCY LEVELS
                  </th>
                  <th
                    rowSpan={3}
                    className="border border-[#8E2A3F] px-2.5 py-2 text-center min-w-[78px]"
                  >
                    TOTAL N OF TAKERS
                  </th>
                  <th
                    rowSpan={3}
                    className="border border-[#8E2A3F] px-2.5 py-2 text-center min-w-[84px] bg-[#865B0A]"
                  >
                    PERCENTAGE (%)
                  </th>
                </tr>
                <tr className="bg-[#7B162C] text-white text-[11px]">
                  {sectionSummary.proficiencyBands.map((band) => (
                    <th
                      key={band.key}
                      colSpan={4}
                      className="border border-[#8E2A3F] px-2 py-1.5 text-center font-semibold whitespace-nowrap"
                    >
                      {band.label} ({band.rangeLabel})
                    </th>
                  ))}
                </tr>
                <tr className="bg-[#911D37] text-white text-[10px]">
                  {sectionSummary.proficiencyBands.map((band) => (
                    <React.Fragment key={band.key}>
                      <th className="border border-[#A43850] px-2 py-1 text-center font-semibold min-w-[46px]">
                        MALE
                      </th>
                      <th className="border border-[#A43850] px-2 py-1 text-center font-semibold min-w-[54px]">
                        FEMALE
                      </th>
                      <th className="border border-[#A43850] px-2 py-1 text-center font-semibold min-w-[58px]">
                        TOTAL N
                      </th>
                      <th className="border border-[#A43850] px-2 py-1 text-center font-semibold min-w-[80px] bg-[#93640C] text-[#FEFAEE] whitespace-nowrap">
                        PERCENTAGE (%)
                      </th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="bg-white">
                  {sectionSummary.proficiencyBands.map((band) => (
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
                  <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-bold text-[#661224]">
                    {sectionSummary.totalProficiencyN}
                  </td>
                  <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums font-bold bg-[#FEFAEE] text-[#93640C]">
                    {formatPct(sectionSummary.totalProficiencyPct)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Compact or Full Student Scores Card */}
      <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
        {/* Card Header with Subject-Only Scoping Notice */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <Award className="w-4 h-4 text-[#661224] shrink-0 mt-0.5 sm:mt-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-stone-900">
                Student Exam Scores — {selectedSubjectHeader} ({term})
              </h2>
              <p className="text-[11px] text-stone-500 flex items-start sm:items-center gap-1 mt-0.5">
                <Lock className="w-3 h-3 text-[#93640C] shrink-0 mt-0.5 sm:mt-0" />
                <span>
                  Subject-Restricted View: Displays only students who took{' '}
                  {selectedSubjectHeader} under {activeAccount.name}.
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
            {filteredRows.length > 0 && (
              <button
                type="button"
                onClick={handleExportExcel}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#661224]" />
                Export Scores (.xlsx)
              </button>
            )}
            {compact && onOpenFullView && (
              <button
                type="button"
                onClick={onOpenFullView}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 rounded-md hover:bg-[#F8E8EC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" />
                Full Scores View
              </button>
            )}
          </div>
        </div>

        {/* Search & Record Count Toolbar */}
        <div className="px-4 sm:px-5 py-3 border-b border-stone-200 bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="text-xs text-stone-500">
            Showing{' '}
            <span className="font-mono tabular-nums font-semibold text-stone-800">
              {filteredRows.length}
            </span>{' '}
            of{' '}
            <span className="font-mono tabular-nums font-semibold text-stone-800">
              {sectionScopedRows.length}
            </span>{' '}
            submission{sectionScopedRows.length === 1 ? '' : 's'} · {activeSectionLabel}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student name or LRN..."
              className="pl-8 pr-3 py-1.5 text-xs border border-stone-300 rounded-md w-full focus:outline-none focus:border-[#661224]"
            />
          </div>
        </div>

        {/* Scores Content */}
        {filteredRows.length === 0 ? (
          <div className="px-4 sm:px-6 py-10 text-center space-y-1.5">
            <p className="text-sm font-semibold text-stone-700">
              No student exam scores recorded yet for {selectedSubjectHeader} ({term}).
            </p>
            <p className="text-xs text-stone-500 max-w-lg mx-auto">
              Once a learner logs into the Student LRN Portal and submits their{' '}
              <strong>{selectedSubjectHeader}</strong> examination (or a Classroom Exam Session is completed), their individual score will automatically reveal here. Students from other subjects will never appear on this account.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Stacked Score Cards */}
            <div className="md:hidden divide-y divide-stone-200">
              {filteredRows.map((row) => (
                <div key={row.key} className="p-4 space-y-2.5 bg-white">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-stone-900 truncate">
                        {row.studentName}
                      </p>
                      <p className="text-[11px] font-mono text-stone-500">
                        LRN: {row.lrn} · {row.sex}
                      </p>
                      <p className="text-[11px] text-stone-600 mt-0.5">
                        Section <span className="font-semibold">{row.section}</span> ·{' '}
                        <span className="text-[#661224] font-medium">
                          {row.subjectHeader}
                        </span>
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-base font-extrabold font-mono tabular-nums text-stone-900">
                        {row.score}/{row.totalItems}
                      </div>
                      <div className="text-xs font-bold font-mono tabular-nums text-[#93640C]">
                        {formatPct(row.percentage)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-100 text-[11px]">
                    <span
                      className={`inline-block px-2 py-0.5 font-medium border rounded ${row.proficiencyColorClass}`}
                    >
                      {row.proficiencyLabel}
                    </span>
                    <div className="flex items-center gap-2">
                      {row.passed ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Passed
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                          <XCircle className="w-3.5 h-3.5" />
                          Did Not Pass
                        </span>
                      )}
                      <span className="text-stone-400 font-mono">
                        {formatSubmittedAt(row.submittedAt)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop & Tablet Full Table */}
            <div className="hidden md:block overflow-x-auto sheet-scroll">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FAF6F7] border-b border-stone-200 text-left text-[11px] font-semibold text-[#661224]">
                    <th className="px-4 py-2.5 w-10">#</th>
                    <th className="px-3 py-2.5">LRN</th>
                    <th className="px-3 py-2.5">Student Name</th>
                    <th className="px-3 py-2.5">Sex</th>
                    <th className="px-3 py-2.5">Section</th>
                    <th className="px-3 py-2.5">Subject</th>
                    <th className="px-3 py-2.5 text-right">Score</th>
                    <th className="px-3 py-2.5 text-right">Percentage</th>
                    <th className="px-3 py-2.5">Proficiency Level</th>
                    <th className="px-3 py-2.5">Remarks</th>
                    <th className="px-3 py-2.5 text-right">Submitted</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {filteredRows.map((row, index) => (
                    <tr key={row.key} className="hover:bg-[#FDFBFA]">
                      <td className="px-4 py-3 font-mono tabular-nums text-stone-400">
                        {index + 1}
                      </td>
                      <td className="px-3 py-3 font-mono text-stone-700 whitespace-nowrap">
                        {row.lrn}
                      </td>
                      <td className="px-3 py-3 font-semibold text-stone-900 whitespace-nowrap">
                        {row.studentName}
                      </td>
                      <td className="px-3 py-3 text-stone-600 whitespace-nowrap">
                        {row.sex}
                      </td>
                      <td className="px-3 py-3 font-medium text-stone-800 whitespace-nowrap">
                        {row.section}
                      </td>
                      <td className="px-3 py-3 font-medium text-[#661224] whitespace-nowrap">
                        {row.subjectHeader}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-bold tabular-nums text-stone-900 whitespace-nowrap">
                        {row.score} / {row.totalItems}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-bold tabular-nums text-[#93640C] whitespace-nowrap">
                        {formatPct(row.percentage)}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-medium border rounded ${row.proficiencyColorClass}`}
                        >
                          {row.proficiencyLabel}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {row.passed ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            Passed
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            Did Not Pass
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right text-stone-500 whitespace-nowrap">
                        <div className="font-mono text-[11px]">
                          {formatSubmittedAt(row.submittedAt)}
                        </div>
                        {row.attemptNumber > 1 && (
                          <div className="text-[10px] font-semibold text-[#93640C]">
                            Retake #{row.attemptNumber}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
