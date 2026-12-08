import type {
  AutoVanishUnit,
  ExamScheduleConfig,
  SubjectExamPackage,
} from '../types/assessment.ts';

export const AUTO_VANISH_UNITS: Array<{ value: AutoVanishUnit; label: string }> = [
  { value: 'days', label: 'Day(s)' },
  { value: 'weeks', label: 'Week(s)' },
  { value: 'months', label: 'Month(s)' },
  { value: 'years', label: 'Year(s)' },
];

/**
 * Computes the exact ISO timestamp when an exam's Questionnaire, TOS, and Schedule
 * will automatically vanish after the exam ends.
 *
 * Example: Exam ends Oct 20, 2026 + 15 days at 17:00 (5:00 P.M.) -> Nov 4, 2026 at 5:00 P.M.
 */
export function computeAutoVanishAt(
  baseDateTimeStr: string,
  amount: number,
  unit: AutoVanishUnit,
  timeHHMM: string
): string {
  const safeAmount = Math.min(365, Math.max(1, Math.round(Number(amount) || 1)));
  const parsedBase = baseDateTimeStr ? new Date(baseDateTimeStr) : new Date();
  const baseDate = Number.isNaN(parsedBase.getTime()) ? new Date() : new Date(parsedBase.getTime());

  switch (unit) {
    case 'days':
      baseDate.setDate(baseDate.getDate() + safeAmount);
      break;
    case 'weeks':
      baseDate.setDate(baseDate.getDate() + safeAmount * 7);
      break;
    case 'months':
      baseDate.setMonth(baseDate.getMonth() + safeAmount);
      break;
    case 'years':
      baseDate.setFullYear(baseDate.getFullYear() + safeAmount);
      break;
  }

  const timeMatch = String(timeHHMM || '17:00')
    .trim()
    .match(/^(\d{1,2}):(\d{2})$/);
  const hours = timeMatch ? Math.min(23, Math.max(0, Number(timeMatch[1]))) : 17;
  const minutes = timeMatch ? Math.min(59, Math.max(0, Number(timeMatch[2]))) : 0;
  baseDate.setHours(hours, minutes, 0, 0);

  return baseDate.toISOString();
}

export function formatAutoVanishDisplay(isoOrDateTime?: string): string {
  if (!isoOrDateTime) return '';
  const dt = new Date(isoOrDateTime);
  if (Number.isNaN(dt.getTime())) return isoOrDateTime;
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatAutoVanishDurationLabel(
  amount?: number,
  unit?: AutoVanishUnit,
  timeHHMM?: string
): string {
  if (!amount || !unit) return '';
  const unitSingular: Record<AutoVanishUnit, string> = {
    days: amount === 1 ? 'day' : 'days',
    weeks: amount === 1 ? 'week' : 'weeks',
    months: amount === 1 ? 'month' : 'months',
    years: amount === 1 ? 'year' : 'years',
  };
  let timeLabel = '5:00 PM';
  const match = String(timeHHMM || '17:00').match(/^(\d{1,2}):(\d{2})$/);
  if (match) {
    const h24 = Math.min(23, Math.max(0, Number(match[1])));
    const mins = match[2];
    const suffix = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    timeLabel = `${h12}:${mins} ${suffix}`;
  }
  return `${amount} ${unitSingular[unit]} at ${timeLabel}`;
}

function normalizeSubjectTermKey(subjectHeader: string, term: string): string {
  return `${String(subjectHeader || '').trim().toUpperCase()}__${String(term || '').trim().toUpperCase()}`;
}

export interface AutoVanishCleanupResult {
  changed: boolean;
  nextSchedules: ExamScheduleConfig[];
  nextExamPackages: SubjectExamPackage[];
  vanishedSchedules: ExamScheduleConfig[];
  clearedPackages: SubjectExamPackage[];
}

/**
 * Automatically vanishes expired Exam Schedules, their Test Questionnaires, and their
 * Table of Specifications (TOS) once `autoVanishAt` is reached.
 *
 * STRICT EXCLUSION: Exam Results (`assessments`), student scores, item analysis results,
 * and Consolidated MPS are NEVER modified or removed.
 */
export function applyAutoVanishCleanup(
  schedules: ExamScheduleConfig[],
  examPackages: SubjectExamPackage[],
  nowMs: number = Date.now()
): AutoVanishCleanupResult {
  if (!Array.isArray(schedules) || schedules.length === 0) {
    return {
      changed: false,
      nextSchedules: schedules,
      nextExamPackages: examPackages,
      vanishedSchedules: [],
      clearedPackages: [],
    };
  }

  const vanishedSchedules: ExamScheduleConfig[] = [];
  const nextSchedules: ExamScheduleConfig[] = [];

  for (const sc of schedules) {
    if (sc && sc.autoVanishEnabled && sc.autoVanishAt) {
      const vanishMs = Date.parse(sc.autoVanishAt);
      if (Number.isFinite(vanishMs) && nowMs >= vanishMs) {
        vanishedSchedules.push(sc);
        continue;
      }
    }
    nextSchedules.push(sc);
  }

  if (vanishedSchedules.length === 0) {
    return {
      changed: false,
      nextSchedules: schedules,
      nextExamPackages: examPackages,
      vanishedSchedules: [],
      clearedPackages: [],
    };
  }

  // Only clear a subject+term's Questionnaire & TOS once no non-vanished active schedule still uses it
  const remainingSubjectTermKeys = new Set<string>(
    nextSchedules.map((sc) => normalizeSubjectTermKey(sc.subjectHeader, sc.term))
  );
  const keysToClear = new Set<string>();
  for (const sc of vanishedSchedules) {
    const key = normalizeSubjectTermKey(sc.subjectHeader, sc.term);
    if (!remainingSubjectTermKeys.has(key)) {
      keysToClear.add(key);
    }
  }

  const clearedPackages: SubjectExamPackage[] = [];
  const nowIso = new Date(nowMs).toISOString();

  const nextExamPackages = (Array.isArray(examPackages) ? examPackages : []).map((pkg) => {
    const key = normalizeSubjectTermKey(pkg.subjectHeader, pkg.term);
    if (!keysToClear.has(key)) return pkg;

    const hasMaterialsToVanish =
      (Array.isArray(pkg.questions) && pkg.questions.length > 0) ||
      (Array.isArray(pkg.tosEntries) && pkg.tosEntries.length > 0) ||
      Boolean(pkg.questionnaireSourceName) ||
      Boolean(pkg.tosSourceName) ||
      Boolean(pkg.examTitle);

    if (!hasMaterialsToVanish) return pkg;

    const cleared: SubjectExamPackage = {
      id: pkg.id,
      subjectHeader: pkg.subjectHeader,
      subject: pkg.subject,
      department: pkg.department,
      gradeLevel: pkg.gradeLevel,
      shsCategory: pkg.shsCategory,
      term: pkg.term,
      targetItemCount: pkg.targetItemCount,
      tosEntries: [],
      questions: [],
      updatedAt: nowIso,
    };
    clearedPackages.push(cleared);
    return cleared;
  });

  return {
    changed: true,
    nextSchedules,
    nextExamPackages,
    vanishedSchedules,
    clearedPackages,
  };
}
