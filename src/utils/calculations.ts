import {
  CompetencyAnalysisRow,
  ComputedProficiencyBand,
  ComputedSectionMetrics,
  Department,
  ItemAnalysisRow,
  ItemPerformanceStat,
  MasteryStatus,
  ProficiencyDistribution,
  SchoolConsolidatedSummary,
  SectionAssessment,
  StudentExamSubmission,
  SubjectExamPackage,
} from '../types/assessment';

export const PROFICIENCY_BAND_META: Array<{
  key: keyof ProficiencyDistribution;
  label: string;
  shortLabel: string;
  rangeLabel: string;
}> = [
  {
    key: 'highlyProficient',
    label: 'Highly Proficient',
    shortLabel: 'Highly Prof.',
    rangeLabel: '100%–90%',
  },
  {
    key: 'proficient',
    label: 'Proficient',
    shortLabel: 'Proficient',
    rangeLabel: '89%–75%',
  },
  {
    key: 'nearlyProficient',
    label: 'Nearly Proficient',
    shortLabel: 'Nearly Prof.',
    rangeLabel: '74%–50%',
  },
  {
    key: 'lowProficient',
    label: 'Low Proficient',
    shortLabel: 'Low Prof.',
    rangeLabel: '49%–25%',
  },
  {
    key: 'notProficient',
    label: 'Not Proficient',
    shortLabel: 'Not Prof.',
    rangeLabel: '24%–0%',
  },
];

export function inferDepartmentFromGrade(gradeLevel: string): Department {
  const num = Number(gradeLevel.replace(/\D/g, ''));
  return num >= 11 ? 'SHS' : 'JHS';
}

/**
 * Classifies per-item or competency mastery % strictly per Barobo NHS thresholds:
 * - 85% – 100%: Most-Mastered Competency (MMC) — Green
 * - 60% – 84%:  Developing Competency — Gold
 * - 0% – 59%:   Least-Mastered Competency (LMC) — Red
 */
export function classifyMastery(masteryPct: number): MasteryStatus {
  if (masteryPct >= 85) return 'MMC';
  if (masteryPct >= 60) return 'Developing';
  return 'LMC';
}

export function getMasteryLabel(status: MasteryStatus): string {
  switch (status) {
    case 'MMC':
      return 'Most-Mastered Competency (MMC)';
    case 'Developing':
      return 'Developing Competency';
    case 'LMC':
      return 'Least-Mastered Competency (LMC)';
  }
}

/**
 * Computes all official Barobo NHS SUKOD Portal indicators:
 * - Total N (per level) = Male + Female
 * - Total N of Takers = Sum of (Male + Female) across all 5 proficiency levels
 * - Percentage (%) = (Total N / Sum of all Male & Female students) * 100
 * - Percentage of Total Takers = (Total N of Takers / Actual Takers) * 100
 * - P-SCORE = Sum of percentages of all 5 proficiency levels
 * - SKEWNESS = MPS - P-SCORE
 */
export function computeSectionMetrics(
  record: SectionAssessment,
  useRawUploaded = false
): ComputedSectionMetrics {
  const raw = record.rawUploaded;
  const hasRawOverrides = Boolean(
    raw &&
      (raw.pScore !== undefined ||
        raw.skewness !== undefined ||
        raw.hpPct !== undefined)
  );

  const actualTakers = record.actualTakers > 0 ? record.actualTakers : 0;

  const rawPctMap: Record<keyof ProficiencyDistribution, number | undefined> = {
    highlyProficient: raw?.hpPct,
    proficient: raw?.pPct,
    nearlyProficient: raw?.npPct,
    lowProficient: raw?.lpPct,
    notProficient: raw?.notPPct,
  };

  // First pass: calculate Male, Female, and Total N (Male + Female) for every proficiency bracket
  const rawBandCounts = PROFICIENCY_BAND_META.map((meta) => {
    const counts = record.proficiency[meta.key] ?? { male: 0, female: 0 };
    const male = Math.max(0, Number(counts.male) || 0);
    const female = Math.max(0, Number(counts.female) || 0);
    const totalN = male + female;
    return {
      meta,
      male,
      female,
      totalN,
    };
  });

  const totalMale = rawBandCounts.reduce((sum, b) => sum + b.male, 0);
  const totalFemale = rawBandCounts.reduce((sum, b) => sum + b.female, 0);
  const computedTotalN = totalMale + totalFemale;

  // Base denominator for Percentage (%) uses the sum of Male & Female students across all brackets
  const pctDenominator = computedTotalN > 0 ? computedTotalN : actualTakers;

  const bands: ComputedProficiencyBand[] = rawBandCounts.map(
    ({ meta, male, female, totalN }) => {
      const computedPct = pctDenominator > 0 ? (totalN / pctDenominator) * 100 : 0;
      const percentage =
        useRawUploaded && rawPctMap[meta.key] !== undefined
          ? Number(rawPctMap[meta.key])
          : computedPct;

      return {
        key: meta.key,
        label: meta.label,
        rangeLabel: meta.rangeLabel,
        male,
        female,
        totalN,
        percentage,
      };
    }
  );

  const totalNOfTakers =
    useRawUploaded && raw?.totalN !== undefined ? raw.totalN : computedTotalN;

  const percentageOfTotalTakers =
    useRawUploaded && raw?.totalNPct !== undefined
      ? raw.totalNPct
      : actualTakers > 0
      ? (computedTotalN / actualTakers) * 100
      : computedTotalN > 0
      ? 100
      : 0;

  const computedPScore = bands.reduce((sum, b) => sum + b.percentage, 0);
  const pScore =
    useRawUploaded && raw?.pScore !== undefined ? raw.pScore : computedPScore;

  const mps = Number(record.mps) || 0;
  const skewness =
    useRawUploaded && raw?.skewness !== undefined ? raw.skewness : mps - pScore;

  return {
    bands,
    totalMale,
    totalFemale,
    totalNOfTakers,
    percentageOfTotalTakers,
    pScore,
    skewness,
    mps,
    hasRawOverrides,
  };
}

/**
 * Classifies individual student exam submissions into Male/Female across the 5 proficiency bands
 * and computes exact section statistics + per-item mastery statistics for Item Analysis.
 */
export function computeSectionStatsFromStudents(
  submissions: StudentExamSubmission[],
  defaultTotalItems = 50
): {
  actualTakers: number;
  minScore: number;
  maxScore: number;
  average: number;
  median: number;
  stdDeviation: number;
  mps: number;
  totalItems: number;
  proficiency: ProficiencyDistribution;
  itemResults: Record<number, ItemPerformanceStat>;
} {
  const proficiency: ProficiencyDistribution = {
    highlyProficient: { male: 0, female: 0 },
    proficient: { male: 0, female: 0 },
    nearlyProficient: { male: 0, female: 0 },
    lowProficient: { male: 0, female: 0 },
    notProficient: { male: 0, female: 0 },
  };
  const itemResults: Record<number, ItemPerformanceStat> = {};

  if (submissions.length === 0) {
    return {
      actualTakers: 0,
      minScore: 0,
      maxScore: 0,
      average: 0,
      median: 0,
      stdDeviation: 0,
      mps: 0,
      totalItems: defaultTotalItems,
      proficiency,
      itemResults,
    };
  }

  const totalItems = submissions[0].totalItems || defaultTotalItems;
  const scores = submissions.map((s) => s.score).sort((a, b) => a - b);
  const n = scores.length;
  const minScore = scores[0];
  const maxScore = scores[n - 1];
  const sum = scores.reduce((acc, v) => acc + v, 0);
  const average = sum / n;

  const mid = Math.floor(n / 2);
  const median = n % 2 === 0 ? (scores[mid - 1] + scores[mid]) / 2 : scores[mid];

  const variance =
    n > 1
      ? scores.reduce((acc, v) => acc + Math.pow(v - average, 2), 0) / (n - 1)
      : 0;
  const stdDeviation = Math.sqrt(variance);
  const mps = totalItems > 0 ? (average / totalItems) * 100 : 0;

  for (const student of submissions) {
    const itemCount = student.totalItems || totalItems;
    const pct = itemCount > 0 ? (student.score / itemCount) * 100 : 0;
    const genderKey = student.sex === 'Female' ? 'female' : 'male';

    if (pct >= 90) {
      proficiency.highlyProficient[genderKey] += 1;
    } else if (pct >= 75) {
      proficiency.proficient[genderKey] += 1;
    } else if (pct >= 50) {
      proficiency.nearlyProficient[genderKey] += 1;
    } else if (pct >= 25) {
      proficiency.lowProficient[genderKey] += 1;
    } else {
      proficiency.notProficient[genderKey] += 1;
    }

    if (student.itemCorrect) {
      Object.entries(student.itemCorrect).forEach(([itemStr, isCorrect]) => {
        const itemNum = Number(itemStr);
        if (!Number.isFinite(itemNum)) return;
        if (!itemResults[itemNum]) {
          itemResults[itemNum] = { correct: 0, total: 0 };
        }
        itemResults[itemNum].total += 1;
        if (isCorrect) {
          itemResults[itemNum].correct += 1;
        }
      });
    }
  }

  return {
    actualTakers: n,
    minScore: round2(minScore),
    maxScore: round2(maxScore),
    average: round2(average),
    median: round2(median),
    stdDeviation: round2(stdDeviation),
    mps: round2(mps),
    totalItems,
    proficiency,
    itemResults,
  };
}

/**
 * Computes School-Wide Consolidated Summary including Male, Female, Total N, and % for all 5 bands.
 * Ensures Total N = Male + Female and Percentage (%) calculates directly from the sum of Male and Female students.
 */
export function computeSchoolSummary(
  records: SectionAssessment[],
  useRawUploaded = false
): SchoolConsolidatedSummary {
  const completed = records.filter((r) => {
    if (r.examStatus !== 'completed') return false;
    const profSum = Object.values(r.proficiency || {}).reduce(
      (s, c) => s + Math.max(0, Number(c?.male) || 0) + Math.max(0, Number(c?.female) || 0),
      0
    );
    return r.actualTakers > 0 || profSum > 0;
  });
  const pendingSections = records.length - completed.length;

  let totalTakers = 0;
  let totalMale = 0;
  let totalFemale = 0;
  let mpsSum = 0;
  let pScoreSum = 0;
  let skewnessSum = 0;

  const bandTotals = {
    highlyProficient: { male: 0, female: 0, totalN: 0, pct: 0 },
    proficient: { male: 0, female: 0, totalN: 0, pct: 0 },
    nearlyProficient: { male: 0, female: 0, totalN: 0, pct: 0 },
    lowProficient: { male: 0, female: 0, totalN: 0, pct: 0 },
    notProficient: { male: 0, female: 0, totalN: 0, pct: 0 },
  };

  for (const r of completed) {
    const computed = computeSectionMetrics(r, useRawUploaded);
    const effectiveSectionTakers =
      r.actualTakers > 0 ? r.actualTakers : computed.totalNOfTakers;
    totalTakers += effectiveSectionTakers;
    totalMale += computed.totalMale;
    totalFemale += computed.totalFemale;
    mpsSum += computed.mps;
    pScoreSum += computed.pScore;
    skewnessSum += computed.skewness;

    for (const band of computed.bands) {
      bandTotals[band.key].male += band.male;
      bandTotals[band.key].female += band.female;
      bandTotals[band.key].totalN =
        bandTotals[band.key].male + bandTotals[band.key].female;
    }
  }

  const count = completed.length;
  const totalProficiencyN = totalMale + totalFemale;
  const pctDenominator = totalProficiencyN > 0 ? totalProficiencyN : totalTakers;

  (Object.keys(bandTotals) as Array<keyof typeof bandTotals>).forEach((k) => {
    bandTotals[k].totalN = bandTotals[k].male + bandTotals[k].female;
    bandTotals[k].pct =
      pctDenominator > 0 ? (bandTotals[k].totalN / pctDenominator) * 100 : 0;
  });

  const totalProficiencyPct =
    totalTakers > 0
      ? (totalProficiencyN / totalTakers) * 100
      : totalProficiencyN > 0
      ? 100
      : 0;

  return {
    totalSections: records.length,
    completedSections: count,
    pendingSections,
    totalTakers,
    totalMale,
    totalFemale,
    totalProficiencyN,
    totalProficiencyPct,
    avgTakers: count > 0 ? totalTakers / count : 0,
    avgMps: count > 0 ? mpsSum / count : 0,
    avgPScore: count > 0 ? pScoreSum / count : 0,
    avgSkewness: count > 0 ? skewnessSum / count : 0,
    bandTotals,
  };
}

/**
 * Computes per-item and per-competency Item Analysis mapped directly to the subject's TOS.
 */
export function computeItemAnalysisForSubject(
  sections: SectionAssessment[],
  examPackage?: SubjectExamPackage
): {
  items: ItemAnalysisRow[];
  competencies: CompetencyAnalysisRow[];
} {
  const completedSections = sections.filter((s) => s.examStatus === 'completed');
  if (completedSections.length === 0) {
    return { items: [], competencies: [] };
  }

  const ref = completedSections[0];
  const aggByItem = new Map<number, { correct: number; total: number }>();

  for (const sec of completedSections) {
    if (sec.itemResults) {
      Object.entries(sec.itemResults).forEach(([k, stat]) => {
        const itemNum = Number(k);
        if (!Number.isFinite(itemNum)) return;
        const curr = aggByItem.get(itemNum) ?? { correct: 0, total: 0 };
        curr.correct += stat.correct;
        curr.total += stat.total;
        aggByItem.set(itemNum, curr);
      });
    }
  }

  // Build item -> TOS mapping
  const itemToTos = new Map<
    number,
    { competencyCode: string; competency: string; cognitiveLevel: string }
  >();
  if (examPackage) {
    for (const entry of examPackage.tosEntries) {
      for (const num of entry.itemNumbers) {
        itemToTos.set(num, {
          competencyCode: entry.competencyCode || '',
          competency: entry.competency,
          cognitiveLevel: entry.cognitiveLevel || 'Understanding',
        });
      }
    }
    for (const q of examPackage.questions) {
      if (!itemToTos.has(q.itemNumber) && q.competency) {
        itemToTos.set(q.itemNumber, {
          competencyCode: '',
          competency: q.competency,
          cognitiveLevel: 'Understanding',
        });
      }
    }
  }

  const allItemNumbers = Array.from(aggByItem.keys()).sort((a, b) => a - b);

  const items: ItemAnalysisRow[] = allItemNumbers.map((itemNumber) => {
    const stat = aggByItem.get(itemNumber)!;
    const masteryPct = stat.total > 0 ? round2((stat.correct / stat.total) * 100) : 0;
    const tosInfo = itemToTos.get(itemNumber);

    return {
      itemNumber,
      competencyCode: tosInfo?.competencyCode || `ITEM-${itemNumber}`,
      competency:
        tosInfo?.competency || `Unmapped Competency (Item ${itemNumber})`,
      cognitiveLevel: tosInfo?.cognitiveLevel || '—',
      correctCount: stat.correct,
      totalTakers: stat.total,
      masteryPct,
      status: classifyMastery(masteryPct),
      subjectHeader: ref.subjectHeader,
      subject: ref.subject,
      department: ref.department || inferDepartmentFromGrade(ref.gradeLevel),
      gradeLevel: ref.gradeLevel,
      shsCategory: ref.shsCategory,
    };
  });

  // Group into Competency Summary rows
  const compMap = new Map<
    string,
    {
      competencyCode: string;
      competency: string;
      cognitiveLevel: string;
      rows: ItemAnalysisRow[];
    }
  >();

  for (const row of items) {
    const key = `${row.competencyCode}__${row.competency}`;
    if (!compMap.has(key)) {
      compMap.set(key, {
        competencyCode: row.competencyCode,
        competency: row.competency,
        cognitiveLevel: row.cognitiveLevel,
        rows: [],
      });
    }
    compMap.get(key)!.rows.push(row);
  }

  const competencies: CompetencyAnalysisRow[] = Array.from(compMap.values()).map(
    (grp) => {
      const totalCorrect = grp.rows.reduce((s, r) => s + r.correctCount, 0);
      const totalAttempts = grp.rows.reduce((s, r) => s + r.totalTakers, 0);
      const avgMasteryPct =
        totalAttempts > 0 ? round2((totalCorrect / totalAttempts) * 100) : 0;
      return {
        competencyCode: grp.competencyCode,
        competency: grp.competency,
        cognitiveLevel: grp.cognitiveLevel,
        subjectHeader: ref.subjectHeader,
        department: ref.department || inferDepartmentFromGrade(ref.gradeLevel),
        gradeLevel: ref.gradeLevel,
        shsCategory: ref.shsCategory,
        itemNumbers: grp.rows.map((r) => r.itemNumber),
        totalCorrect,
        totalAttempts,
        avgMasteryPct,
        status: classifyMastery(avgMasteryPct),
        mmcItems: grp.rows.filter((r) => r.status === 'MMC').map((r) => r.itemNumber),
        developingItems: grp.rows
          .filter((r) => r.status === 'Developing')
          .map((r) => r.itemNumber),
        lmcItems: grp.rows.filter((r) => r.status === 'LMC').map((r) => r.itemNumber),
      };
    }
  );

  return { items, competencies };
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatNum(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  const rounded = Number(value.toFixed(decimals));
  if (Number.isInteger(rounded) && decimals === 0) return String(rounded);
  return value.toFixed(decimals);
}

export function formatCleanNum(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

export function formatPct(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${value.toFixed(decimals)}%`;
}
