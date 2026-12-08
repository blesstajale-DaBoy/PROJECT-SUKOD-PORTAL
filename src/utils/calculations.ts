import {
  ALL_GRADE_LEVELS,
  JHS_LEARNING_AREAS,
  type CompetencyAnalysisRow,
  type ComputedProficiencyBand,
  type ComputedSectionMetrics,
  type Department,
  type ItemAnalysisRow,
  type ItemPerformanceStat,
  type MasteryStatus,
  type ProficiencyDistribution,
  type SchoolConsolidatedSummary,
  type SectionAssessment,
  type SHSSubjectCategory,
  type StudentExamSubmission,
  type SubjectExamPackage,
  type TermOption,
} from '../types/assessment.ts';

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

export interface PScoreWeights {
  highlyProficient: number;
  proficient: number;
  nearlyProficient: number;
  lowProficient: number;
  notProficient: number;
}

/**
 * Returns official Barobo NHS P-SCORE multipliers based on total number of test items:
 * - 30 items: HP×28, P×25, NP×19, LP×11, NotP×3
 * - 50 items: HP×48, P×41, NP×31, LP×19, NotP×6
 * - 60 items: HP×58, P×49, NP×37, LP×20, NotP×7
 * For other custom item counts, scales proportionally using standard band midpoints.
 */
export function getPScoreWeights(totalItems?: number): PScoreWeights {
  const items = Number(totalItems) || 50;
  if (items === 30) {
    return {
      highlyProficient: 28,
      proficient: 25,
      nearlyProficient: 19,
      lowProficient: 11,
      notProficient: 3,
    };
  }
  if (items === 50) {
    return {
      highlyProficient: 48,
      proficient: 41,
      nearlyProficient: 31,
      lowProficient: 19,
      notProficient: 6,
    };
  }
  if (items === 60) {
    return {
      highlyProficient: 58,
      proficient: 49,
      nearlyProficient: 37,
      lowProficient: 20,
      notProficient: 7,
    };
  }
  if (items <= 0) {
    return {
      highlyProficient: 48,
      proficient: 41,
      nearlyProficient: 31,
      lowProficient: 19,
      notProficient: 6,
    };
  }
  return {
    highlyProficient: Math.round(items * 0.95),
    proficient: Math.round(items * 0.82),
    nearlyProficient: Math.round(items * 0.62),
    lowProficient: Math.round(items * 0.37),
    notProficient: Math.round(items * 0.12),
  };
}

/**
 * Computes weighted P-SCORE from the 5 proficiency band percentages (0–100 scale):
 * P-SCORE = (HP% / 100)×wHP + (P% / 100)×wP + (NP% / 100)×wNP + (LP% / 100)×wLP + (NotP% / 100)×wNotP
 */
export function computeWeightedPScore(
  bandPcts: {
    highlyProficient: number;
    proficient: number;
    nearlyProficient: number;
    lowProficient: number;
    notProficient: number;
  },
  totalItems?: number
): number {
  const w = getPScoreWeights(totalItems);
  return (
    (bandPcts.highlyProficient / 100) * w.highlyProficient +
    (bandPcts.proficient / 100) * w.proficient +
    (bandPcts.nearlyProficient / 100) * w.nearlyProficient +
    (bandPcts.lowProficient / 100) * w.lowProficient +
    (bandPcts.notProficient / 100) * w.notProficient
  );
}

/**
 * Computes all official Barobo NHS SUKOD Portal indicators:
 * - Total N (per level) = Male + Female
 * - Total N of Takers = Sum of (Male + Female) across all 5 proficiency levels
 * - Percentage (%) = (Total N / Sum of all Male & Female students) * 100
 * - Percentage of Total Takers = (Total N of Takers / Actual Takers) * 100
 * - P-SCORE = Weighted sum of the 5 proficiency level percentages based on Test Items
 *   (30 items: 28/25/19/11/3; 50 items: 48/41/31/19/6; 60 items: 58/49/37/20/7)
 * - SKEWNESS = 3 × (Mean - Median) / Standard Deviation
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

  const computedPScore = computeWeightedPScore(
    {
      highlyProficient: bands[0]?.percentage ?? 0,
      proficient: bands[1]?.percentage ?? 0,
      nearlyProficient: bands[2]?.percentage ?? 0,
      lowProficient: bands[3]?.percentage ?? 0,
      notProficient: bands[4]?.percentage ?? 0,
    },
    record.totalItems
  );
  const pScore =
    useRawUploaded && raw?.pScore !== undefined ? raw.pScore : computedPScore;

  const mps = Number(record.mps) || 0;
  const meanVal = Number(record.average) || 0;
  const medianVal = Number(record.median) || 0;
  const stdDevVal = Number(record.stdDeviation) || 0;
  const computedSkewness =
    stdDevVal > 0 ? (3 * (meanVal - medianVal)) / stdDevVal : 0;
  const skewness =
    useRawUploaded && raw?.skewness !== undefined ? raw.skewness : computedSkewness;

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

/**
 * Formats subject banner title with SHS Subject Category when applicable.
 * Example: "Core Subject: UNDERSTANDING CULTURE, SOCIETY AND POLITICS - 12"
 * Never produces duplicated prefixes like "SUBJECT: SUBJECT: ...".
 */
export function formatSubjectDisplayTitle(
  subjectHeader: string,
  department?: Department,
  shsCategory?: SHSSubjectCategory
): string {
  const cleanHeader = (subjectHeader || '')
    .trim()
    .replace(/^(SUBJECT:\s*)+/i, '')
    .trim();

  if (shsCategory && (department === 'SHS' || department === undefined)) {
    const escapedCat = shsCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const withoutDupCat = cleanHeader
      .replace(new RegExp(`^(${escapedCat}:\\s*)+`, 'i'), '')
      .trim();
    return `${shsCategory}: ${withoutDupCat}`;
  }

  return `SUBJECT: ${cleanHeader}`;
}

/**
 * Official IFS Proficiency Level formula based on Subject/Group MPS (%):
 * IFS(MPS<=24,"Not Proficient", MPS<=49,"Low Proficient", MPS<=74,"Nearly Proficient", MPS<=89,"Proficient", MPS<=100,"Highly Proficient")
 */
export function classifyProficiencyLevelByMps(mps: number | null | undefined): string {
  if (mps === null || mps === undefined || !Number.isFinite(mps)) return '—';
  if (mps <= 24) return 'Not Proficient';
  if (mps <= 49) return 'Low Proficient';
  if (mps <= 74) return 'Nearly Proficient';
  if (mps <= 89) return 'Proficient';
  return 'Highly Proficient';
}

/**
 * Extracts Least Learned Competencies (LMC: < 60% mastery) for a section assessment
 * from its per-item results mapped against the matching SubjectExamPackage TOS.
 */
export function getSectionLeastLearnedCompetencies(
  record: SectionAssessment,
  examPackages: SubjectExamPackage[]
): string[] {
  if (record.examStatus !== 'completed') return [];

  const pkg =
    examPackages.find(
      (p) => p.subjectHeader === record.subjectHeader && p.term === record.term
    ) || examPackages.find((p) => p.subjectHeader === record.subjectHeader);

  if (record.itemResults && Object.keys(record.itemResults).length > 0) {
    const { competencies } = computeItemAnalysisForSubject([record], pkg);
    const lmcs = competencies
      .filter((c) => c.status === 'LMC')
      .sort((a, b) => a.avgMasteryPct - b.avgMasteryPct)
      .map((c) => {
        const prefix =
          c.competencyCode && !c.competencyCode.startsWith('ITEM-')
            ? `${c.competencyCode}: `
            : '';
        return `${prefix}${c.competency} (${c.avgMasteryPct.toFixed(0)}%)`;
      });
    if (lmcs.length > 0) return lmcs;
  }

  if (record.leastLearnedCompetencies && record.leastLearnedCompetencies.trim()) {
    return record.leastLearnedCompetencies
      .split(/[;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  return [];
}

export interface OverallMpsByTermRow {
  label: 'JHS' | 'SHS' | 'Average';
  term1: number | null;
  term2: number | null;
  term3: number | null;
  total: number | null;
}

function avgDefined(values: Array<number | null>): number | null {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (valid.length === 0) return null;
  return round2(valid.reduce((s, v) => s + v, 0) / valid.length);
}

function getDeptTermMps(
  records: SectionAssessment[],
  dept: Department,
  term: TermOption
): number | null {
  const matching = records.filter((r) => {
    const d = r.department || inferDepartmentFromGrade(r.gradeLevel);
    if (d !== dept || r.term !== term || r.examStatus !== 'completed') return false;
    return r.actualTakers > 0 || r.mps > 0;
  });
  if (matching.length === 0) return null;
  const sum = matching.reduce((acc, r) => acc + (Number(r.mps) || 0), 0);
  return round2(sum / matching.length);
}

/**
 * Computes Overall MPS for JHS, SHS, and Average across Term 1, Term 2, Term 3, and Total.
 */
export function computeOverallMpsByTerm(
  allRecords: SectionAssessment[]
): OverallMpsByTermRow[] {
  const jhsT1 = getDeptTermMps(allRecords, 'JHS', 'Term 1');
  const jhsT2 = getDeptTermMps(allRecords, 'JHS', 'Term 2');
  const jhsT3 = getDeptTermMps(allRecords, 'JHS', 'Term 3');
  const jhsTotal = avgDefined([jhsT1, jhsT2, jhsT3]);

  const shsT1 = getDeptTermMps(allRecords, 'SHS', 'Term 1');
  const shsT2 = getDeptTermMps(allRecords, 'SHS', 'Term 2');
  const shsT3 = getDeptTermMps(allRecords, 'SHS', 'Term 3');
  const shsTotal = avgDefined([shsT1, shsT2, shsT3]);

  const avgT1 = avgDefined([jhsT1, shsT1]);
  const avgT2 = avgDefined([jhsT2, shsT2]);
  const avgT3 = avgDefined([jhsT3, shsT3]);
  const avgTotal = avgDefined([jhsTotal, shsTotal]);

  return [
    { label: 'JHS', term1: jhsT1, term2: jhsT2, term3: jhsT3, total: jhsTotal },
    { label: 'SHS', term1: shsT1, term2: shsT2, term3: shsT3, total: shsTotal },
    { label: 'Average', term1: avgT1, term2: avgT2, term3: avgT3, total: avgTotal },
  ];
}

export interface ConsolidatedLearningAreaRow {
  label: string;
  hasData: boolean;
  sectionCount: number;
  totalTakers: number;
  mps: number | null;
  highlyProficientPct: number | null;
  proficientPct: number | null;
  nearlyProficientPct: number | null;
  lowProficientPct: number | null;
  notProficientPct: number | null;
  totalPct: number | null;
  proficiencyLevel: string;
}

export interface ConsolidatedLearningAreaTableResult {
  rows: ConsolidatedLearningAreaRow[];
  meanRow: ConsolidatedLearningAreaRow;
}

function buildGroupMetricsRow(
  label: string,
  matching: SectionAssessment[]
): ConsolidatedLearningAreaRow {
  const completed = matching.filter(
    (r) => r.examStatus === 'completed' && (r.actualTakers > 0 || r.mps > 0)
  );
  if (completed.length === 0) {
    return {
      label,
      hasData: false,
      sectionCount: 0,
      totalTakers: 0,
      mps: null,
      highlyProficientPct: null,
      proficientPct: null,
      nearlyProficientPct: null,
      lowProficientPct: null,
      notProficientPct: null,
      totalPct: null,
      proficiencyLevel: '—',
    };
  }

  const sectionStats = completed.map((r) =>
    computeSectionMetrics(r, Boolean(r.rawUploaded?.consolidatedOverride))
  );
  const count = sectionStats.length;
  const totalTakers = completed.reduce(
    (s, r, idx) => s + (r.actualTakers > 0 ? r.actualTakers : sectionStats[idx].totalNOfTakers),
    0
  );

  const avgBand = (bandIdx: number) =>
    round2(
      sectionStats.reduce((s, m) => s + (m.bands[bandIdx]?.percentage ?? 0), 0) / count
    );

  const mps = round2(sectionStats.reduce((s, m) => s + m.mps, 0) / count);
  const hp = avgBand(0);
  const p = avgBand(1);
  const np = avgBand(2);
  const lp = avgBand(3);
  const notP = avgBand(4);
  const totalPct = round2(hp + p + np + lp + notP);

  return {
    label,
    hasData: true,
    sectionCount: count,
    totalTakers,
    mps,
    highlyProficientPct: hp,
    proficientPct: p,
    nearlyProficientPct: np,
    lowProficientPct: lp,
    notProficientPct: notP,
    totalPct,
    proficiencyLevel: classifyProficiencyLevelByMps(mps),
  };
}

function computeMeanSummaryRow(
  rows: ConsolidatedLearningAreaRow[]
): ConsolidatedLearningAreaRow {
  const active = rows.filter((r) => r.hasData);
  if (active.length === 0) {
    return {
      label: 'MEAN:',
      hasData: false,
      sectionCount: 0,
      totalTakers: 0,
      mps: null,
      highlyProficientPct: null,
      proficientPct: null,
      nearlyProficientPct: null,
      lowProficientPct: null,
      notProficientPct: null,
      totalPct: null,
      proficiencyLevel: '—',
    };
  }

  const avg = (getter: (r: ConsolidatedLearningAreaRow) => number | null) => {
    const vals = active
      .map(getter)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    if (vals.length === 0) return 0;
    return round2(vals.reduce((s, v) => s + v, 0) / vals.length);
  };

  const mps = avg((r) => r.mps);
  const hp = avg((r) => r.highlyProficientPct);
  const p = avg((r) => r.proficientPct);
  const np = avg((r) => r.nearlyProficientPct);
  const lp = avg((r) => r.lowProficientPct);
  const notP = avg((r) => r.notProficientPct);
  const totalPct = round2(hp + p + np + lp + notP);

  return {
    label: 'MEAN:',
    hasData: true,
    sectionCount: active.reduce((s, r) => s + r.sectionCount, 0),
    totalTakers: active.reduce((s, r) => s + r.totalTakers, 0),
    mps,
    highlyProficientPct: hp,
    proficientPct: p,
    nearlyProficientPct: np,
    lowProficientPct: lp,
    notProficientPct: notP,
    totalPct,
    proficiencyLevel: classifyProficiencyLevelByMps(mps),
  };
}

export function matchJhsLearningArea(subject: string, learningArea: string): boolean {
  const norm = subject.trim().toUpperCase();
  const area = learningArea.trim().toUpperCase();
  if (norm === area || norm.startsWith(`${area} `) || norm.startsWith(`${area}-`)) {
    return true;
  }
  switch (area) {
    case 'ENGLISH':
      return norm.includes('ENGLISH') || norm.startsWith('ENG');
    case 'FILIPINO':
      return norm.includes('FILIPINO') || norm.startsWith('FIL');
    case 'MATHEMATICS':
      return norm.includes('MATH');
    case 'SCIENCE':
      return norm.includes('SCIENCE') || norm.startsWith('SCI');
    case 'ARAL PAN':
      return norm.includes('ARAL') || norm.includes('AP ') || norm === 'AP' || norm.includes('SOCIAL');
    case 'MAPEH':
      return (
        norm.includes('MAPEH') ||
        norm.includes('MUSIC') ||
        norm.includes('ARTS') ||
        norm.includes('PHYSICAL EDUCATION') ||
        norm.includes('HEALTH')
      );
    case 'ESP':
      return norm.includes('ESP') || norm.includes('EDUKASYON SA PAGPAPAKATAO') || norm.includes('VALUES');
    case 'TVE':
      return norm.includes('TVE') || norm.includes('TLE') || norm.includes('TECH') || norm.includes('LIVELIHOOD');
    default:
      return norm.includes(area);
  }
}

export function computeJhsLearningAreaTable(
  allRecords: SectionAssessment[],
  term: TermOption | 'ALL'
): ConsolidatedLearningAreaTableResult {
  const scoped = allRecords.filter((r) => {
    const dept = r.department || inferDepartmentFromGrade(r.gradeLevel);
    if (dept !== 'JHS') return false;
    if (term !== 'ALL' && r.term !== term) return false;
    return true;
  });

  const rows = JHS_LEARNING_AREAS.map((area) => {
    const matching = scoped.filter((r) =>
      matchJhsLearningArea(r.subject || r.subjectHeader, area)
    );
    return buildGroupMetricsRow(area, matching);
  });

  return {
    rows,
    meanRow: computeMeanSummaryRow(rows),
  };
}

export function computeShsCoreLearningAreaTable(
  allRecords: SectionAssessment[],
  term: TermOption | 'ALL',
  coreOnly = true
): ConsolidatedLearningAreaTableResult {
  const scoped = allRecords.filter((r) => {
    const dept = r.department || inferDepartmentFromGrade(r.gradeLevel);
    if (dept !== 'SHS') return false;
    if (term !== 'ALL' && r.term !== term) return false;
    if (coreOnly && r.shsCategory && r.shsCategory !== 'Core Subject') return false;
    return true;
  });

  const subjectKeys = Array.from(
    new Set(scoped.map((r) => r.subject.trim().toUpperCase()))
  ).sort();

  const rows = subjectKeys.map((subj) => {
    const matching = scoped.filter(
      (r) => r.subject.trim().toUpperCase() === subj
    );
    return buildGroupMetricsRow(subj, matching);
  });

  return {
    rows,
    meanRow: computeMeanSummaryRow(rows),
  };
}

export function computeGradeLevelConsolidatedTable(
  allRecords: SectionAssessment[],
  term: TermOption | 'ALL'
): ConsolidatedLearningAreaTableResult {
  const scoped = allRecords.filter((r) => term === 'ALL' || r.term === term);
  const rows = ALL_GRADE_LEVELS.map((grade) => {
    const matching = scoped.filter(
      (r) => r.gradeLevel.trim().toLowerCase() === grade.toLowerCase()
    );
    return buildGroupMetricsRow(grade, matching);
  });

  return {
    rows,
    meanRow: computeMeanSummaryRow(rows),
  };
}
