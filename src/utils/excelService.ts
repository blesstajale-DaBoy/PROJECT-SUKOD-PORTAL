import * as XLSX from 'xlsx';
import type {
  Department,
  ExamQuestion,
  ItemAnalysisRow,
  SectionAssessment,
  SHSSubjectCategory,
  StudentExamSubmission,
  TeacherProfile,
  TermOption,
  TOSEntry,
} from '../types/assessment.ts';
import {
  computeSchoolSummary,
  computeSectionMetrics,
  computeSectionStatsFromStudents,
  getMasteryLabel,
  inferDepartmentFromGrade,
  round2,
} from './calculations.ts';

export interface ParsedExcelResult {
  mode: 'summary-sheet' | 'raw-scores';
  records: SectionAssessment[];
  sheetNames: string[];
  warnings: string[];
}

function toNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[%,\s]/g, '').trim();
    if (!cleaned || cleaned === '-' || cleaned === '—') return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function toOptionalNumber(val: unknown): number | undefined {
  if (val === null || val === undefined) return undefined;
  if (typeof val === 'string' && (!val.trim() || val.trim() === '-' || val.trim() === '—')) {
    return undefined;
  }
  const n = toNumber(val);
  return Number.isFinite(n) ? n : undefined;
}

function toCleanString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function parseSubjectAndGrade(rawHeader: string, fallbackSheetName: string): {
  subject: string;
  gradeLevel: string;
  department: Department;
  subjectHeader: string;
} {
  const source = (rawHeader || fallbackSheetName || 'ENGLISH - 7').trim();
  const gradeMatch = source.match(/(?:grade\s*|g\s*|-?\s*)(7|8|9|10|11|12)\b/i);
  const gradeNum = gradeMatch ? gradeMatch[1] : '7';
  const gradeLevel = `Grade ${gradeNum}`;
  const department = inferDepartmentFromGrade(gradeLevel);

  const subjectClean = source
    .replace(/subject\s*[:\-]?\s*/i, '')
    .replace(/[-–—]?\s*(?:grade\s*)?(7|8|9|10|11|12)\b/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  const subject = subjectClean || 'ENGLISH';
  const subjectHeader = `${subject} - ${gradeNum}`;
  return { subject, gradeLevel, department, subjectHeader };
}

export function parseItemNumberList(raw: string): number[] {
  const result = new Set<number>();
  const parts = raw.split(/[,;&\s]+/).filter(Boolean);
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*[-–—to]+\s*(\d+)$/i);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (start <= end && end - start <= 200) {
        for (let i = start; i <= end; i++) result.add(i);
      }
    } else {
      const n = Number(part.replace(/\D/g, ''));
      if (Number.isFinite(n) && n > 0) result.add(n);
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}

/**
 * Parses an ArrayBuffer from either a local File or a fetched Google Sheets/Drive link.
 */
export function parseAssessmentBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  options: {
    term: TermOption;
    schoolYear: string;
    defaultTeacherId: string;
    defaultTeacherProfile?: TeacherProfile;
    overrideSubjectHeader?: string;
    defaultDepartment?: Department;
    defaultShsCategory?: SHSSubjectCategory;
  }
): ParsedExcelResult {
  const workbook = XLSX.read(buffer, { type: 'array' });
  const warnings: string[] = [];
  const allRecords: SectionAssessment[] = [];
  let detectedMode: 'summary-sheet' | 'raw-scores' = 'summary-sheet';

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });

    if (!rows || rows.length < 2) continue;

    const headerScan = rows
      .slice(0, 8)
      .map((r) => r.map((c) => toCleanString(c).toLowerCase()));

    const rawRosterHeaderIdx = headerScan.findIndex(
      (r) =>
        r.some((c) => c.includes('student') || c.includes('learner') || c.includes('name')) &&
        r.some((c) => c === 'score' || c.includes('raw score') || c.includes('exam score')) &&
        !r.some((c) => c.includes('actual taker') || c.includes('min. score') || c.includes('std. dev'))
    );

    if (rawRosterHeaderIdx !== -1) {
      detectedMode = 'raw-scores';
      const headerRow = headerScan[rawRosterHeaderIdx];
      const nameCol = headerRow.findIndex(
        (c) => c.includes('student') || c.includes('learner') || c === 'name'
      );
      const sexCol = headerRow.findIndex((c) => c === 'sex' || c === 'gender');
      const sectionCol = headerRow.findIndex((c) => c.includes('section'));
      const scoreCol = headerRow.findIndex(
        (c) => c === 'score' || c.includes('raw score') || c.includes('exam score')
      );
      const itemsCol = headerRow.findIndex(
        (c) => c.includes('total item') || c.includes('max item') || c === 'items'
      );
      const subjectCol = headerRow.findIndex((c) => c.includes('subject'));

      const grouped = new Map<string, { subjectRaw: string; students: StudentExamSubmission[] }>();

      for (let i = rawRosterHeaderIdx + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row) continue;
        const studentName = nameCol >= 0 ? toCleanString(row[nameCol]) : `Student ${i}`;
        const rawScore = scoreCol >= 0 ? toOptionalNumber(row[scoreCol]) : undefined;
        if (rawScore === undefined) continue;

        const sexRaw = sexCol >= 0 ? toCleanString(row[sexCol]).toLowerCase() : 'male';
        const sex: 'Male' | 'Female' =
          sexRaw.startsWith('f') || sexRaw === 'girl' ? 'Female' : 'Male';
        const sectionName =
          sectionCol >= 0 && toCleanString(row[sectionCol])
            ? toCleanString(row[sectionCol]).toUpperCase()
            : '7 ALAS-AS';
        const totalItems = itemsCol >= 0 && toNumber(row[itemsCol]) > 0 ? toNumber(row[itemsCol]) : 50;
        const subjectRaw =
          subjectCol >= 0 && toCleanString(row[subjectCol])
            ? toCleanString(row[subjectCol])
            : options.overrideSubjectHeader || sheetName;

        const key = `${subjectRaw}__${sectionName}`;
        if (!grouped.has(key)) {
          grouped.set(key, { subjectRaw, students: [] });
        }
        grouped.get(key)!.students.push({
          id: `stu-${i}-${Math.random().toString(36).slice(2, 7)}`,
          studentName: studentName || `Student ${i}`,
          sex,
          score: rawScore,
          totalItems,
        });
      }

      grouped.forEach(({ subjectRaw, students }, mapKey) => {
        const sectionName = mapKey.split('__')[1];
        const parsedSubject = parseSubjectAndGrade(subjectRaw, sheetName);
        const stats = computeSectionStatsFromStudents(students);
        const dept = options.defaultDepartment || parsedSubject.department;

        allRecords.push({
          id: `imp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          subject: parsedSubject.subject,
          department: dept,
          gradeLevel: parsedSubject.gradeLevel,
          shsCategory: dept === 'SHS' ? options.defaultShsCategory || 'Core Subject' : undefined,
          subjectHeader: parsedSubject.subjectHeader,
          term: options.term,
          schoolYear: options.schoolYear,
          section: sectionName,
          teacherId: options.defaultTeacherId,
          teacherProfile: options.defaultTeacherProfile ?? {
            name: '',
            age: '',
            sex: '',
            civilStatus: '',
            educationalAttainment: '',
            position: '',
            ipcrfSchoolYear: 'SY 2025-2026',
            ipcrfRating: '',
          },
          examStatus: 'completed',
          totalItems: stats.totalItems,
          actualTakers: stats.actualTakers,
          minScore: stats.minScore,
          maxScore: stats.maxScore,
          average: stats.average,
          median: stats.median,
          stdDeviation: stats.stdDeviation,
          mps: stats.mps,
          proficiency: stats.proficiency,
          studentSubmissions: students,
          sourceFileName: fileName,
          updatedAt: new Date().toISOString(),
        });
      });

      continue;
    }

    // Mode 1: Barobo NHS Multi-Header Summary Sheet
    let detectedSubjectTitle = options.overrideSubjectHeader || '';
    if (!detectedSubjectTitle) {
      for (let r = 0; r < Math.min(3, rows.length); r++) {
        const firstNonEmpty = rows[r].find((c) => {
          const s = toCleanString(c);
          return s.length > 0 && !/sections|name of subject|profile|male|female/i.test(s);
        });
        if (firstNonEmpty) {
          detectedSubjectTitle = toCleanString(firstNonEmpty);
          break;
        }
      }
    }
    const parsedSubj = parseSubjectAndGrade(detectedSubjectTitle, sheetName);

    let headerRowIndex = -1;
    for (let r = 0; r < Math.min(10, rows.length); r++) {
      const lowered = rows[r].map((c) => toCleanString(c).toLowerCase());
      if (
        lowered.some((c) => c.includes('section')) &&
        lowered.some(
          (c) =>
            c.includes('actual taker') ||
            c.includes('min') ||
            c.includes('mps') ||
            c.includes('mean percentage')
        )
      ) {
        headerRowIndex = r;
        break;
      }
    }

    if (headerRowIndex === -1) {
      warnings.push(
        `Sheet "${sheetName}" did not match standard Barobo NHS summary headers and was skipped.`
      );
      continue;
    }

    const headerRow1 = rows[headerRowIndex] || [];
    const headerRow2 = rows[headerRowIndex + 1] || [];
    const headerRow3 = rows[headerRowIndex + 2] || [];

    const maxCols = Math.max(headerRow1.length, headerRow2.length, headerRow3.length);
    const colText = (colIdx: number) =>
      [headerRow1[colIdx], headerRow2[colIdx], headerRow3[colIdx]]
        .map((c) => toCleanString(c).toLowerCase())
        .join(' | ');

    const findCol = (predicate: (txt: string, idx: number) => boolean, startFrom = 0) => {
      for (let c = startFrom; c < maxCols; c++) {
        if (predicate(colText(c), c)) return c;
      }
      return -1;
    };

    const sectionCol = findCol((t) => t.includes('section'));
    const teacherNameCol = findCol((t) => t.includes('name of subject') || t.includes('teacher'));
    const ageCol = findCol((t) => /\bage\b/.test(t));
    const sexCol = findCol((t, i) => /\bsex\b/.test(t) && i < 12);
    const civilCol = findCol((t) => t.includes('civil'));
    const educCol = findCol((t) => t.includes('educational') || t.includes('attainment'));
    const posCol = findCol((t) => t.includes('position'));
    const ipcrfCol = findCol((t) => t.includes('ipcrf') || t.includes('adjectival'));

    const actualTakersCol = findCol((t) => t.includes('actual taker'));
    const minCol = findCol((t) => t.includes('min'));
    const maxCol = findCol((t) => t.includes('max'));
    const avgCol = findCol((t) => t.includes('average') || t.includes('mean score'));
    const medCol = findCol((t) => t.includes('median'));
    const sdCol = findCol((t) => t.includes('std') || t.includes('deviation'));
    const mpsCol = findCol((t) => t.includes('mps') || t.includes('mean percentage'));

    const maleCols: number[] = [];
    const searchStart = mpsCol >= 0 ? mpsCol + 1 : 10;
    for (let c = searchStart; c < maxCols; c++) {
      const cell2 = toCleanString(headerRow2[c]).toLowerCase();
      const cell3 = toCleanString(headerRow3[c]).toLowerCase();
      const cell1 = toCleanString(headerRow1[c]).toLowerCase();
      if (cell3 === 'male' || cell2 === 'male' || cell1 === 'male') {
        maleCols.push(c);
      }
    }

    const fallbackMaleCols =
      maleCols.length >= 5
        ? maleCols.slice(0, 5)
        : [
            searchStart + 1,
            searchStart + 5,
            searchStart + 9,
            searchStart + 13,
            searchStart + 17,
          ];

    const lastBandEnd = fallbackMaleCols[4] + 3;
    const totalNCol = findCol(
      (t, i) => i > lastBandEnd && t.includes('total n') && !t.includes('%'),
      lastBandEnd + 1
    );
    const totalNPctCol = findCol(
      (t, i) => i > lastBandEnd && (t.includes('total n (%)') || t.includes('percentage of')),
      lastBandEnd + 1
    );
    const pScoreCol = findCol((t) => t.includes('p-score') || t.includes('pscore'), lastBandEnd);
    const skewnessCol = findCol((t) => t.includes('skewness'), lastBandEnd);

    let dataStartRow = headerRowIndex + 1;
    while (dataStartRow < rows.length) {
      const rowJoined = rows[dataStartRow]
        .map((c) => toCleanString(c).toLowerCase())
        .join(' ');
      if (
        rowJoined.includes('highly proficient') ||
        rowJoined.includes('educational attainment') ||
        rowJoined.includes('male') ||
        rowJoined.includes('takers')
      ) {
        dataStartRow++;
      } else {
        break;
      }
    }

    for (let r = dataStartRow; r < rows.length; r++) {
      const row = rows[r];
      if (!row) continue;
      const sectionVal = sectionCol >= 0 ? toCleanString(row[sectionCol]) : toCleanString(row[0]);
      if (!sectionVal) continue;
      if (/^(total|summary|average|school|grand total|mean)/i.test(sectionVal)) continue;

      const actualTakers = actualTakersCol >= 0 ? Math.round(toNumber(row[actualTakersCol])) : 0;
      const minScore = minCol >= 0 ? round2(toNumber(row[minCol])) : 0;
      const maxScore = maxCol >= 0 ? round2(toNumber(row[maxCol])) : 0;
      const average = avgCol >= 0 ? round2(toNumber(row[avgCol])) : 0;
      const median = medCol >= 0 ? round2(toNumber(row[medCol])) : 0;
      const stdDeviation = sdCol >= 0 ? round2(toNumber(row[sdCol])) : 0;
      const mps = mpsCol >= 0 ? round2(toNumber(row[mpsCol])) : 0;

      const bandCounts = fallbackMaleCols.map((mCol) => {
        const male = Math.max(0, Math.round(toNumber(row[mCol])));
        const female = Math.max(0, Math.round(toNumber(row[mCol + 1])));
        const pctRaw = toOptionalNumber(row[mCol + 3]);
        return { male, female, pctRaw };
      });

      const profSum = bandCounts.reduce((s, b) => s + b.male + b.female, 0);
      const effectiveTakers = actualTakers > 0 ? actualTakers : profSum;

      const inferredTotalItems =
        mps > 0 && average > 0 ? Math.max(Math.round((average / mps) * 100), Math.ceil(maxScore)) : 50;

      const teacherName = teacherNameCol >= 0 ? toCleanString(row[teacherNameCol]) : '';

      const rawUploaded = {
        hpPct: bandCounts[0]?.pctRaw,
        pPct: bandCounts[1]?.pctRaw,
        npPct: bandCounts[2]?.pctRaw,
        lpPct: bandCounts[3]?.pctRaw,
        notPPct: bandCounts[4]?.pctRaw,
        totalN: totalNCol >= 0 ? toOptionalNumber(row[totalNCol]) : undefined,
        totalNPct: totalNPctCol >= 0 ? toOptionalNumber(row[totalNPctCol]) : undefined,
        pScore: pScoreCol >= 0 ? toOptionalNumber(row[pScoreCol]) : undefined,
        skewness: skewnessCol >= 0 ? toOptionalNumber(row[skewnessCol]) : undefined,
      };

      const hasAnyData = effectiveTakers > 0 || mps > 0 || profSum > 0;
      const dept = options.defaultDepartment || parsedSubj.department;

      allRecords.push({
        id: `imp-${Date.now()}-${r}-${Math.random().toString(36).slice(2, 6)}`,
        subject: parsedSubj.subject,
        department: dept,
        gradeLevel: parsedSubj.gradeLevel,
        shsCategory: dept === 'SHS' ? options.defaultShsCategory || 'Core Subject' : undefined,
        subjectHeader: parsedSubj.subjectHeader,
        term: options.term,
        schoolYear: options.schoolYear,
        section: sectionVal.toUpperCase(),
        teacherId: options.defaultTeacherId,
        teacherProfile: {
          name: teacherName || options.defaultTeacherProfile?.name || '',
          age: (ageCol >= 0 ? toCleanString(row[ageCol]) : '') || options.defaultTeacherProfile?.age || '',
          sex: (sexCol >= 0 ? toCleanString(row[sexCol]) : '') || options.defaultTeacherProfile?.sex || '',
          civilStatus:
            (civilCol >= 0 ? toCleanString(row[civilCol]) : '') ||
            options.defaultTeacherProfile?.civilStatus ||
            '',
          educationalAttainment:
            (educCol >= 0 ? toCleanString(row[educCol]) : '') ||
            options.defaultTeacherProfile?.educationalAttainment ||
            '',
          position:
            (posCol >= 0 ? toCleanString(row[posCol]) : '') ||
            options.defaultTeacherProfile?.position ||
            '',
          ipcrfSchoolYear: options.defaultTeacherProfile?.ipcrfSchoolYear || 'SY 2025-2026',
          ipcrfRating:
            (ipcrfCol >= 0 ? toCleanString(row[ipcrfCol]) : '') ||
            options.defaultTeacherProfile?.ipcrfRating ||
            '',
        },
        examStatus: hasAnyData ? 'completed' : 'pending',
        totalItems: inferredTotalItems,
        actualTakers: effectiveTakers,
        minScore,
        maxScore,
        average,
        median,
        stdDeviation,
        mps,
        proficiency: {
          highlyProficient: { male: bandCounts[0].male, female: bandCounts[0].female },
          proficient: { male: bandCounts[1].male, female: bandCounts[1].female },
          nearlyProficient: { male: bandCounts[2].male, female: bandCounts[2].female },
          lowProficient: { male: bandCounts[3].male, female: bandCounts[3].female },
          notProficient: { male: bandCounts[4].male, female: bandCounts[4].female },
        },
        sourceFileName: fileName,
        updatedAt: new Date().toISOString(),
        rawUploaded,
      });
    }
  }

  return {
    mode: detectedMode,
    records: allRecords,
    sheetNames: workbook.SheetNames,
    warnings,
  };
}

export async function parseAssessmentExcelFile(
  file: File,
  options: {
    term: TermOption;
    schoolYear: string;
    defaultTeacherId: string;
    defaultTeacherProfile?: TeacherProfile;
    overrideSubjectHeader?: string;
    defaultDepartment?: Department;
    defaultShsCategory?: SHSSubjectCategory;
  }
): Promise<ParsedExcelResult> {
  const buffer = await file.arrayBuffer();
  return parseAssessmentBuffer(buffer, file.name, options);
}

/**
 * Converts non-empty rows of an Excel/CSV buffer into clean tab-separated text.
 * Supports optional target filtering ('tos' | 'questionnaire') for integrated workbooks.
 */
export function extractSpreadsheetAsText(
  buffer: ArrayBuffer,
  target: 'all' | 'tos' | 'questionnaire' = 'all'
): string {
  try {
    const wb = XLSX.read(buffer, { type: 'array' });
    let sheetNames = [...wb.SheetNames];

    if (target === 'tos') {
      const explicitTosSheets = sheetNames.filter((n) => /\btos\b|table\s*of\s*spec|specif|competenc/i.test(n));
      if (explicitTosSheets.length > 0) {
        sheetNames = explicitTosSheets;
      } else {
        const filtered = sheetNames.filter(
          (n) => !/guide|instruction|answer\s*key|^key$/i.test(n)
        );
        if (filtered.length > 0) sheetNames = filtered;
      }
    } else if (target === 'questionnaire') {
      const explicitQSheets = sheetNames.filter((n) => /question|exam|test|quiz|item/i.test(n));
      const answerSheets = sheetNames.filter((n) => /answer|key/i.test(n));
      if (explicitQSheets.length > 0) {
        sheetNames = Array.from(new Set([...explicitQSheets, ...answerSheets]));
      } else {
        const filtered = sheetNames.filter((n) => !/guide/i.test(n));
        if (filtered.length > 0) sheetNames = filtered;
      }
    }

    const sections: string[] = [];
    for (const sheetName of sheetNames) {
      const sheet = wb.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: '',
        blankrows: false,
      });
      const lines = rows
        .map((row) =>
          row
            .map((cell) => toCleanString(cell).replace(/\s+/g, ' '))
            .join('\t')
            .trim()
        )
        .filter(Boolean);
      if (lines.length > 0) {
        if (sheetNames.length > 1 && /answer|key/i.test(sheetName)) {
          sections.push(`ANSWER KEY\n${lines.join('\n')}`);
        } else if (sheetNames.length > 1 && /\btos\b|spec/i.test(sheetName)) {
          sections.push(`TABLE OF SPECIFICATIONS\n${lines.join('\n')}`);
        } else {
          sections.push(lines.join('\n'));
        }
      }
    }
    return sections.join('\n\n').trim();
  } catch {
    return '';
  }
}

/**
 * Direct client-side spreadsheet parser for structured DepEd TOS Excel/CSV files
 * (handles multi-sheet integrated workbooks, multi-row headers, cognitive item columns, and count-only TOS)
 */
export function parseTOSSpreadsheetBuffer(buffer: ArrayBuffer): TOSEntry[] {
  const wb = XLSX.read(buffer, { type: 'array' });
  const cognitiveKeywords = [
    { key: 'remember', label: 'Remembering' },
    { key: 'understand', label: 'Understanding' },
    { key: 'apply', label: 'Applying' },
    { key: 'analyz', label: 'Analyzing' },
    { key: 'evaluat', label: 'Evaluating' },
    { key: 'creat', label: 'Creating' },
  ];

  // Prioritize dedicated TOS tabs first; skip Guide, Answer Key, and Questionnaire-only tabs
  const orderedSheets = [...wb.SheetNames]
    .filter((n) => !/^guide$|answer\s*key|^key$/i.test(n.trim()))
    .sort((a, b) => {
      const score = (name: string) =>
        /\btos\b|table\s*of\s*spec|specif|competenc/i.test(name)
          ? 0
          : /question|exam|test\s*item/i.test(name)
          ? 2
          : 1;
      return score(a) - score(b);
    });

  for (const sheetName of orderedSheets) {
    const sheet = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    if (rows.length < 2) continue;

    // Scan up to first 25 rows to locate the real DepEd TOS table header row
    let headerIdx = -1;
    for (let i = 0; i < Math.min(25, rows.length); i++) {
      const joined = rows[i].map((c) => toCleanString(c).toLowerCase()).join(' ');
      if (
        joined.includes('competenc') ||
        joined.includes('learning objective') ||
        (joined.includes('topic') && (joined.includes('item') || joined.includes('placement'))) ||
        (joined.includes('item placement') && joined.includes('days'))
      ) {
        headerIdx = i;
        break;
      }
    }
    if (headerIdx < 0) {
      // Skip non-TOS questionnaire sheets if no TOS header row was found
      const firstFew = rows
        .slice(0, 6)
        .map((r) => r.map((c) => toCleanString(c).toLowerCase()).join(' '))
        .join(' ');
      if (
        (firstFew.includes('choice a') || firstFew.includes('option a')) &&
        !firstFew.includes('competenc')
      ) {
        continue;
      }
      headerIdx = 0;
    }

    // Merge header row + sub-header row (DepEd TOS often has 2-row merged headers: Cognitive Process -> Remembering, Understanding, ...)
    const rowA = rows[headerIdx] || [];
    const rowB = rows[headerIdx + 1] || [];
    const maxCols = Math.max(rowA.length, rowB.length);
    const hasSubHeader =
      headerIdx + 1 < rows.length &&
      rowB
        .map((c) => toCleanString(c).toLowerCase())
        .some((h) =>
          /remember|understand|apply|analyz|evaluat|creat|placement|item\s*no|item\s*#/.test(h)
        );
    const dataStartIdx = hasSubHeader ? headerIdx + 2 : headerIdx + 1;

    const headers: string[] = [];
    for (let c = 0; c < maxCols; c++) {
      const h1 = toCleanString(rowA[c]).toLowerCase();
      const h2 = hasSubHeader ? toCleanString(rowB[c]).toLowerCase() : '';
      headers.push(`${h1} ${h2}`.trim());
    }

    const codeCol = headers.findIndex(
      (h) => h.includes('code') || h.includes('melc') || h.includes('cg')
    );
    const compCol = headers.findIndex(
      (h) =>
        h.includes('competenc') ||
        h.includes('objective') ||
        h.includes('topic') ||
        h.includes('content') ||
        h.includes('lesson')
    );
    // Explicitly prefer "Item Placement" / "Item Numbers" over "No. of Items" (which is a count)
    const placementCol = headers.findIndex(
      (h) =>
        (h.includes('placement') || h.includes('item no') || h.includes('item #') || h.includes('item number') || h === 'items') &&
        !h.includes('no. of') &&
        !h.includes('number of') &&
        !h.includes('total')
    );
    const countCol = headers.findIndex(
      (h) =>
        (h.includes('no. of item') || h.includes('no of item') || h.includes('number of item') || h === 'no. items') &&
        !h.includes('placement')
    );
    const levelCol = headers.findIndex(
      (h) => (h.includes('cognitive') || h.includes('domain') || h.includes('level') || h.includes('bloom') || h.includes('dimension')) && !h.includes('remember')
    );
    const ptsCol = headers.findIndex(
      (h) =>
        (h.includes('points') || h.includes('pts') || h.includes('score') || h.includes('weight')) &&
        !h.includes('%') &&
        !h.includes('percent')
    );

    const cogCols: Array<{ idx: number; label: string }> = [];
    headers.forEach((h, idx) => {
      if (idx === compCol || idx === codeCol) return;
      for (const kw of cognitiveKeywords) {
        if (h.includes(kw.key)) {
          cogCols.push({ idx, label: kw.label });
          break;
        }
      }
    });

    const entries: TOSEntry[] = [];
    const countOnlyRows: Array<{
      code: string;
      comp: string;
      count: number;
      level: string;
    }> = [];

    for (let r = dataStartIdx; r < rows.length; r++) {
      const row = rows[r];
      const joinedLower = row.map((c) => toCleanString(c).toLowerCase()).join(' ');
      if (
        /^\s*total\b/.test(joinedLower) ||
        joinedLower.includes('prepared by') ||
        joinedLower.includes('checked by') ||
        joinedLower.includes('noted by')
      ) {
        continue;
      }

      let comp = compCol >= 0 ? toCleanString(row[compCol]) : '';
      if (!comp) {
        // Fallback to the longest alphabetic cell in the row
        const alphaCells = row
          .map((c) => toCleanString(c))
          .filter((s) => /[a-zA-Z]{5,}/.test(s) && !/^total$/i.test(s));
        comp = alphaCells.sort((a, b) => b.length - a.length)[0] || '';
      }
      if (!comp || comp.length < 4) continue;

      let itemNumbers: number[] = [];
      let detectedLevel =
        levelCol >= 0 ? toCleanString(row[levelCol]) || 'Understanding' : 'Understanding';

      if (placementCol >= 0) {
        itemNumbers = parseItemNumberList(toCleanString(row[placementCol]));
      }

      // Check cognitive domain columns (DepEd TOS often places item numbers like "1-3", "4,5" inside Remembering/Understanding/etc.)
      if (itemNumbers.length === 0 && cogCols.length > 0) {
        const collected = new Set<number>();
        const matchedLabels: string[] = [];
        for (const cc of cogCols) {
          const val = toCleanString(row[cc.idx]);
          if (!val || val.includes('%')) continue;
          if (/^\d{1,3}\s*[-–—,]\s*\d{1,3}/.test(val) || /^\d{1,3}(?:\s*,\s*\d{1,3})+$/.test(val)) {
            for (const n of parseItemNumberList(val)) collected.add(n);
            matchedLabels.push(cc.label);
          }
        }
        if (collected.size > 0) {
          itemNumbers = Array.from(collected).sort((a, b) => a - b);
          if (matchedLabels.length > 0) detectedLevel = matchedLabels[0];
        }
      }

      // Fallback: scan other cells in the row for explicit item ranges like "1-5" or "1, 2, 3"
      if (itemNumbers.length === 0) {
        const collected = new Set<number>();
        for (let c = 0; c < row.length; c++) {
          if (c === compCol || c === codeCol) continue;
          const val = toCleanString(row[c]);
          if (!val || val.includes('%')) continue;
          if (/^\d{1,3}\s*[-–—]\s*\d{1,3}(?:\s*,\s*\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)*$/.test(val) || /^\d{1,3}(?:\s*,\s*\d{1,3})+$/.test(val)) {
            for (const n of parseItemNumberList(val)) collected.add(n);
          }
        }
        itemNumbers = Array.from(collected).sort((a, b) => a - b);
      }

      const codeVal = codeCol >= 0 ? toCleanString(row[codeCol]) : '';
      const rawPts = ptsCol >= 0 ? toOptionalNumber(row[ptsCol]) : undefined;
      const computePointsPerItem = (itemCount: number): number => {
        if (rawPts !== undefined && Number.isFinite(rawPts) && rawPts > 0) {
          if (itemCount > 1 && rawPts >= itemCount) {
            return Number((rawPts / itemCount).toFixed(2));
          }
          return Number(rawPts.toFixed(2));
        }
        return 1;
      };

      if (itemNumbers.length > 0) {
        entries.push({
          id: `tos-xl-${r}-${Date.now()}`,
          competencyCode: codeVal,
          competency: comp,
          itemNumbers,
          cognitiveLevel: detectedLevel,
          pointsPerItem: computePointsPerItem(itemNumbers.length),
        });
      } else if (countCol >= 0) {
        const cnt = Math.round(toNumber(row[countCol]));
        if (cnt > 0 && cnt <= 100) {
          countOnlyRows.push({
            code: codeVal,
            comp,
            count: cnt,
            level: detectedLevel,
          });
        }
      }
    }

    if (entries.length > 0) return entries;
    if (countOnlyRows.length > 0) {
      let cursor = 1;
      return countOnlyRows.map((row, idx) => {
        const nums: number[] = [];
        for (let k = 0; k < row.count; k++) nums.push(cursor++);
        return {
          id: `tos-xl-cnt-${idx}-${Date.now()}`,
          competencyCode: row.code || `LC-${idx + 1}`,
          competency: row.comp,
          itemNumbers: nums,
          cognitiveLevel: row.level,
          pointsPerItem: 1,
        };
      });
    }
  }

  return [];
}

/**
 * Direct client-side spreadsheet parser for structured Questionnaire Excel/CSV files
 * (automatically skips TOS/Guide sheets and applies any dedicated Answer Key tab)
 */
export function parseQuestionnaireSpreadsheetBuffer(buffer: ArrayBuffer): ExamQuestion[] {
  const wb = XLSX.read(buffer, { type: 'array' });

  // Scan optional dedicated "Answer Key" worksheet (if present in the workbook)
  const externalAnswerKey = new Map<number, 'A' | 'B' | 'C' | 'D'>();
  for (const sheetName of wb.SheetNames) {
    if (!/answer|key/i.test(sheetName)) continue;
    const keySheet = wb.Sheets[sheetName];
    const keyRows = XLSX.utils.sheet_to_json<unknown[]>(keySheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    for (const row of keyRows) {
      // Support multi-column answer key sheets like [1, "A", 26, "C"]
      for (let c = 0; c + 1 < row.length; c += 2) {
        const num = Math.round(toNumber(row[c]));
        const rawAns = toCleanString(row[c + 1]).toUpperCase();
        const ans =
          rawAns === 'TRUE'
            ? 'A'
            : rawAns === 'FALSE'
            ? 'B'
            : rawAns.replace(/[^A-D]/g, '').charAt(0);
        if (num > 0 && (ans === 'A' || ans === 'B' || ans === 'C' || ans === 'D')) {
          externalAnswerKey.set(num, ans);
        }
      }
    }
  }

  const candidateSheets = wb.SheetNames.filter(
    (name) => !/^(?:guide|tos|table\s*of\s*spec|answer\s*key|key)$/i.test(name.trim())
  );

  for (const sheetName of candidateSheets) {
    const sheet = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    if (rows.length < 2) continue;

    let headerIdx = -1;
    for (let i = 0; i < Math.min(25, rows.length); i++) {
      const joined = rows[i].map((c) => toCleanString(c).toLowerCase()).join(' ');
      if (
        (joined.includes('question') || joined.includes('stem')) &&
        (joined.includes('answer') ||
          joined.includes('choice') ||
          joined.includes('option') ||
          /\ba\b.*\bb\b/.test(joined))
      ) {
        headerIdx = i;
        break;
      }
    }
    if (headerIdx < 0) headerIdx = 0;

    const headers = rows[headerIdx].map((c) => toCleanString(c).toLowerCase());
    const numCol = headers.findIndex(
      (h) => h.includes('item') || h === '#' || h === 'no' || h === 'no.' || h === 'number'
    );
    const qCol = headers.findIndex(
      (h) => h.includes('question') || h.includes('stem') || h.includes('prompt')
    );
    const aCol = headers.findIndex(
      (h) => h === 'a' || h === 'a.' || h.includes('choice a') || h.includes('option a')
    );
    const bCol = headers.findIndex(
      (h) => h === 'b' || h === 'b.' || h.includes('choice b') || h.includes('option b')
    );
    const cCol = headers.findIndex(
      (h) => h === 'c' || h === 'c.' || h.includes('choice c') || h.includes('option c')
    );
    const dCol = headers.findIndex(
      (h) => h === 'd' || h === 'd.' || h.includes('choice d') || h.includes('option d')
    );
    const ansCol = headers.findIndex(
      (h) => h.includes('answer') || h.includes('key') || h.includes('correct')
    );
    const compCol = headers.findIndex((h) => h.includes('competenc') || h.includes('topic'));
    const cogCol = headers.findIndex((h) => h.includes('cognitive') || h.includes('level') || h.includes('bloom'));
    const ptsCol = headers.findIndex((h) => h.includes('points') || h.includes('pts') || h === 'score');

    if (qCol < 0 || aCol < 0 || bCol < 0) continue;

    const questions: ExamQuestion[] = [];
    for (let r = headerIdx + 1; r < rows.length; r++) {
      const row = rows[r];
      const qText = toCleanString(row[qCol]);
      if (!qText) continue;
      const itemNum =
        numCol >= 0 && toNumber(row[numCol]) > 0
          ? Math.round(toNumber(row[numCol]))
          : questions.length + 1;
      const rawAnsCell =
        ansCol >= 0 ? toCleanString(row[ansCol]).toUpperCase().replace(/[^A-D]/g, '').charAt(0) : '';
      const sheetKeyAns = externalAnswerKey.get(itemNum) || '';
      const resolvedRaw = rawAnsCell || sheetKeyAns;
      const hasExplicitAnswer =
        resolvedRaw === 'A' ||
        resolvedRaw === 'B' ||
        resolvedRaw === 'C' ||
        resolvedRaw === 'D';
      const correctAnswer: 'A' | 'B' | 'C' | 'D' = hasExplicitAnswer ? resolvedRaw : 'A';
      const rawPts = ptsCol >= 0 ? toOptionalNumber(row[ptsCol]) : undefined;
      const points = rawPts !== undefined && Number.isFinite(rawPts) && rawPts >= 0 ? rawPts : 1;

      questions.push({
        id: `q-xl-${r}-${Date.now()}`,
        itemNumber: itemNum,
        originalQuestionNumber: itemNum,
        questionText: qText,
        choices: {
          A: toCleanString(row[aCol]),
          B: toCleanString(row[bCol]),
          C: cCol >= 0 ? toCleanString(row[cCol]) : '',
          D: dCol >= 0 ? toCleanString(row[dCol]) : '',
        },
        correctAnswer,
        answerVerified: hasExplicitAnswer,
        verificationStatus: hasExplicitAnswer ? 'approved' : 'needs_review',
        competency: compCol >= 0 ? toCleanString(row[compCol]) : '',
        cognitiveLevel: cogCol >= 0 ? toCleanString(row[cogCol]) : undefined,
        points,
      });
    }
    if (questions.length > 0) return questions;
  }

  return [];
}

function buildOfficialSubjectWorksheet(
  subjectHeader: string,
  term: string,
  schoolYear: string,
  records: SectionAssessment[],
  useRawUploaded = false
): XLSX.WorkSheet {
  const ipcrfSyLabel = records[0]?.teacherProfile.ipcrfSchoolYear || 'SY 2025-2026';
  const row0 = new Array(39).fill('');
  row0[0] = `${subjectHeader} — ${term} | ${schoolYear} (Barobo National High School)`;

  const row1 = [
    'SECTIONS',
    'NAME OF SUBJECT TEACHERS',
    'PROFILE OF SUBJECT TEACHERS',
    '',
    '',
    '',
    '',
    '',
    'Actual Takers',
    'Min. Score',
    'Max. Score',
    'Average',
    'Median',
    'Std. Deviation',
    'Mean Percentage Score (MPS)',
    'PROFICIENCY LEVELS',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    'TOTAL N OF TAKERS',
    'PERCENTAGE OF TOTAL TAKERS (%)',
    'P-SCORE',
    'SKEWNESS',
  ];

  const row2 = [
    '',
    '',
    'AGE',
    'SEX',
    'CIVIL STATUS',
    'EDUCATIONAL ATTAINMENT',
    'POSITION',
    `IPCRF ADJECTIVAL RATING (${ipcrfSyLabel})`,
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    'Highly Proficient (100%-90%)',
    '',
    '',
    '',
    'Proficient (89%-75%)',
    '',
    '',
    '',
    'Nearly Proficient (74%-50%)',
    '',
    '',
    '',
    'Low Proficient (49%-25%)',
    '',
    '',
    '',
    'Not Proficient (24%-0%)',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ];

  const row3 = [
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    'MALE',
    'FEMALE',
    'TOTAL N',
    'PERCENTAGE (%)',
    'MALE',
    'FEMALE',
    'TOTAL N',
    'PERCENTAGE (%)',
    'MALE',
    'FEMALE',
    'TOTAL N',
    'PERCENTAGE (%)',
    'MALE',
    'FEMALE',
    'TOTAL N',
    'PERCENTAGE (%)',
    'MALE',
    'FEMALE',
    'TOTAL N',
    'PERCENTAGE (%)',
    '',
    '',
    '',
    '',
  ];

  const dataRows = records.map((rec) => {
    const computed = computeSectionMetrics(rec, useRawUploaded);
    const b = computed.bands;
    return [
      rec.section,
      rec.teacherProfile.name || '—',
      rec.teacherProfile.age || '—',
      rec.teacherProfile.sex || '—',
      rec.teacherProfile.civilStatus || '—',
      rec.teacherProfile.educationalAttainment || '—',
      rec.teacherProfile.position || '—',
      rec.teacherProfile.ipcrfRating
        ? `${rec.teacherProfile.ipcrfRating} (${rec.teacherProfile.ipcrfSchoolYear || 'SY 2025-2026'})`
        : '—',
      rec.actualTakers,
      rec.minScore,
      rec.maxScore,
      rec.average,
      rec.median,
      rec.stdDeviation,
      round2(rec.mps),
      b[0].male,
      b[0].female,
      b[0].totalN,
      round2(b[0].percentage),
      b[1].male,
      b[1].female,
      b[1].totalN,
      round2(b[1].percentage),
      b[2].male,
      b[2].female,
      b[2].totalN,
      round2(b[2].percentage),
      b[3].male,
      b[3].female,
      b[3].totalN,
      round2(b[3].percentage),
      b[4].male,
      b[4].female,
      b[4].totalN,
      round2(b[4].percentage),
      round2(computed.totalNOfTakers),
      round2(computed.percentageOfTotalTakers),
      round2(computed.pScore),
      round2(computed.skewness),
    ];
  });

  const ws = XLSX.utils.aoa_to_sheet([row0, row1, row2, row3, ...dataRows]);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 38 } },
    { s: { r: 1, c: 2 }, e: { r: 1, c: 7 } },
    { s: { r: 1, c: 15 }, e: { r: 1, c: 34 } },
    { s: { r: 2, c: 15 }, e: { r: 2, c: 18 } },
    { s: { r: 2, c: 19 }, e: { r: 2, c: 22 } },
    { s: { r: 2, c: 23 }, e: { r: 2, c: 26 } },
    { s: { r: 2, c: 27 }, e: { r: 2, c: 30 } },
    { s: { r: 2, c: 31 }, e: { r: 2, c: 34 } },
  ];
  return ws;
}

export function exportSubjectToExcel(
  subjectHeader: string,
  term: string,
  schoolYear: string,
  records: SectionAssessment[],
  useRawUploaded = false
): void {
  const wb = XLSX.utils.book_new();
  const ws = buildOfficialSubjectWorksheet(
    subjectHeader,
    term,
    schoolYear,
    records,
    useRawUploaded
  );
  const safeSheet = subjectHeader.replace(/[\\/?*[\]]/g, '').slice(0, 31) || 'Assessment';
  XLSX.utils.book_append_sheet(wb, ws, safeSheet);
  const fileName = `BAROBO_NHS_${safeSheet.replace(/\s+/g, '_')}_${term.replace(/\s+/g, '_')}.xlsx`;
  XLSX.writeFile(wb, fileName);
}

export function exportConsolidatedToExcel(
  records: SectionAssessment[],
  term: string,
  schoolYear: string,
  useRawUploaded = false
): void {
  const wb = XLSX.utils.book_new();
  const summary = computeSchoolSummary(records, useRawUploaded);

  const headerRows = [
    [`SUKOD PORTAL — CONSOLIDATED ASSESSMENT RESULTS | ${term} | ${schoolYear} | BAROBO NATIONAL HIGH SCHOOL`],
    [
      '#',
      'DEPT',
      'SHS CATEGORY',
      'SUBJECT',
      'YEAR LEVEL',
      'SECTION',
      'ACTUAL TAKERS',
      'MPS (%)',
      'P-SCORE',
      'SKEWNESS',
      'PROFICIENCY LEVELS',
      '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '',
      'TOTAL N OF TAKERS',
      'PERCENTAGE (%)',
    ],
    [
      '', '', '', '', '', '', '', '', '', '',
      'Highly Proficient (100%-90%)', '', '', '',
      'Proficient (89%-75%)', '', '', '',
      'Nearly Proficient (74%-50%)', '', '', '',
      'Low Proficient (49%-25%)', '', '', '',
      'Not Proficient (24%-0%)', '', '', '',
      '', '',
    ],
    [
      '', '', '', '', '', '', '', '', '', '',
      'MALE', 'FEMALE', 'TOTAL N', 'PERCENTAGE (%)',
      'MALE', 'FEMALE', 'TOTAL N', 'PERCENTAGE (%)',
      'MALE', 'FEMALE', 'TOTAL N', 'PERCENTAGE (%)',
      'MALE', 'FEMALE', 'TOTAL N', 'PERCENTAGE (%)',
      'MALE', 'FEMALE', 'TOTAL N', 'PERCENTAGE (%)',
      '', '',
    ],
  ];

  const rows = records.map((rec, idx) => {
    if (rec.examStatus === 'pending') {
      return [
        idx + 1,
        rec.department,
        rec.shsCategory || '—',
        rec.subject,
        rec.gradeLevel,
        rec.section,
        '—',
        '—',
        '—',
        '—',
        ...new Array(22).fill('—'),
      ];
    }
    const m = computeSectionMetrics(rec, useRawUploaded);
    return [
      idx + 1,
      rec.department,
      rec.shsCategory || '—',
      rec.subject,
      rec.gradeLevel,
      rec.section,
      rec.actualTakers || m.totalNOfTakers,
      round2(m.mps),
      round2(m.pScore),
      round2(m.skewness),
      m.bands[0].male,
      m.bands[0].female,
      m.bands[0].totalN,
      round2(m.bands[0].percentage),
      m.bands[1].male,
      m.bands[1].female,
      m.bands[1].totalN,
      round2(m.bands[1].percentage),
      m.bands[2].male,
      m.bands[2].female,
      m.bands[2].totalN,
      round2(m.bands[2].percentage),
      m.bands[3].male,
      m.bands[3].female,
      m.bands[3].totalN,
      round2(m.bands[3].percentage),
      m.bands[4].male,
      m.bands[4].female,
      m.bands[4].totalN,
      round2(m.bands[4].percentage),
      round2(m.totalNOfTakers),
      round2(m.percentageOfTotalTakers),
    ];
  });

  const bt = summary.bandTotals;
  const summaryRow = [
    '',
    'SCHOOL-WIDE',
    'SUMMARY',
    `${summary.completedSections}/${summary.totalSections} Conducted`,
    `M: ${summary.totalMale} / F: ${summary.totalFemale}`,
    '',
    summary.totalTakers,
    round2(summary.avgMps),
    round2(summary.avgPScore),
    round2(summary.avgSkewness),
    bt.highlyProficient.male,
    bt.highlyProficient.female,
    bt.highlyProficient.totalN,
    round2(bt.highlyProficient.pct),
    bt.proficient.male,
    bt.proficient.female,
    bt.proficient.totalN,
    round2(bt.proficient.pct),
    bt.nearlyProficient.male,
    bt.nearlyProficient.female,
    bt.nearlyProficient.totalN,
    round2(bt.nearlyProficient.pct),
    bt.lowProficient.male,
    bt.lowProficient.female,
    bt.lowProficient.totalN,
    round2(bt.lowProficient.pct),
    bt.notProficient.male,
    bt.notProficient.female,
    bt.notProficient.totalN,
    round2(bt.notProficient.pct),
    summary.totalProficiencyN,
    round2(summary.totalProficiencyPct),
  ];

  const wsConsolidated = XLSX.utils.aoa_to_sheet([...headerRows, ...rows, summaryRow]);
  wsConsolidated['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 31 } },
    { s: { r: 1, c: 10 }, e: { r: 1, c: 29 } },
    { s: { r: 2, c: 10 }, e: { r: 2, c: 13 } },
    { s: { r: 2, c: 14 }, e: { r: 2, c: 17 } },
    { s: { r: 2, c: 18 }, e: { r: 2, c: 21 } },
    { s: { r: 2, c: 22 }, e: { r: 2, c: 25 } },
    { s: { r: 2, c: 26 }, e: { r: 2, c: 29 } },
  ];
  XLSX.utils.book_append_sheet(wb, wsConsolidated, 'CONSOLIDATED SUMMARY');

  const bySubject = new Map<string, SectionAssessment[]>();
  records
    .filter((r) => r.examStatus === 'completed')
    .forEach((r) => {
      const list = bySubject.get(r.subjectHeader) ?? [];
      list.push(r);
      bySubject.set(r.subjectHeader, list);
    });

  bySubject.forEach((subjRecords, subjHeader) => {
    const ws = buildOfficialSubjectWorksheet(
      subjHeader,
      term,
      schoolYear,
      subjRecords,
      useRawUploaded
    );
    const safeName = subjHeader.replace(/[\\/?*[\]]/g, '').slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  });

  XLSX.writeFile(
    wb,
    `BAROBO_NHS_CONSOLIDATED_${term.replace(/\s+/g, '_')}_${schoolYear.replace(/\s+/g, '')}.xlsx`
  );
}

export function exportItemAnalysisToExcel(
  rows: ItemAnalysisRow[],
  title: string,
  term: string,
  schoolYear: string
): void {
  const wb = XLSX.utils.book_new();
  const sheetRows = [
    [`BAROBO NATIONAL HIGH SCHOOL — ITEM ANALYSIS REPORT | ${title} | ${term} | ${schoolYear}`],
    [
      'Department',
      'Grade Level',
      'SHS Subject Category',
      'Subject',
      'Item #',
      'Competency Code',
      'Learning Competency (from TOS)',
      'Cognitive Level',
      'Correct Responses',
      'Total Takers',
      'Mastery (%)',
      'Classification Indicator',
    ],
    ...rows.map((r) => [
      r.department,
      r.gradeLevel,
      r.shsCategory || '—',
      r.subjectHeader,
      r.itemNumber,
      r.competencyCode,
      r.competency,
      r.cognitiveLevel,
      r.correctCount,
      r.totalTakers,
      round2(r.masteryPct),
      getMasteryLabel(r.status),
    ]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(sheetRows);
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 11 } }];
  XLSX.utils.book_append_sheet(wb, ws, 'ITEM ANALYSIS');
  XLSX.writeFile(
    wb,
    `BAROBO_NHS_ITEM_ANALYSIS_${title.replace(/[^a-zA-Z0-9]+/g, '_')}_${term.replace(/\s+/g, '_')}.xlsx`
  );
}

export function downloadOfficialTemplate(): void {
  const sampleRecord: SectionAssessment = {
    id: 'template-sample',
    subject: 'ENGLISH',
    department: 'JHS',
    gradeLevel: 'Grade 7',
    subjectHeader: 'ENGLISH - 7',
    term: 'Term 1',
    schoolYear: 'SY 2026–2027',
    section: '7 ALAS-AS',
    teacherId: 'teacher-english',
    teacherProfile: {
      name: 'Elena M. Reyes',
      age: '34',
      sex: 'Female',
      civilStatus: 'Married',
      educationalAttainment: 'MAEd English',
      position: 'Teacher III',
      ipcrfSchoolYear: 'SY 2025-2026',
      ipcrfRating: 'Very Satisfactory',
    },
    examStatus: 'completed',
    totalItems: 50,
    actualTakers: 34,
    minScore: 12,
    maxScore: 46,
    average: 29,
    median: 28,
    stdDeviation: 9,
    mps: 58,
    proficiency: {
      highlyProficient: { male: 1, female: 2 },
      proficient: { male: 1, female: 3 },
      nearlyProficient: { male: 11, female: 5 },
      lowProficient: { male: 3, female: 6 },
      notProficient: { male: 2, female: 0 },
    },
    updatedAt: new Date().toISOString(),
  };

  exportSubjectToExcel('ENGLISH - 7', 'Term 1', 'SY 2026–2027', [sampleRecord], false);
}

function triggerTextDownload(content: string, fileName: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFileSlug(label?: string): string {
  const clean = (label || '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return clean || 'BAROBO_NHS';
}

export function downloadTOSTemplate(subjectHeader?: string): void {
  const wb = XLSX.utils.book_new();
  const rows = [
    ['Competency Code', 'Learning Competency', 'Item Placement', 'Cognitive Level'],
    ['EN7RC-I-a-7', 'Use appropriate reading strategies to meet reading goals', '1-5', 'Understanding'],
    ['EN7V-I-a-22', 'Distinguish between slang and colloquial expressions in conversations', '6-10', 'Analyzing'],
    ['EN7G-I-a-11', 'Observe correct subject-verb agreement in sentences', '11-20', 'Applying'],
    ['EN7LT-I-a-1', 'Discover literature as a means of connecting to a significant past', '21-35', 'Understanding'],
    ['EN7WC-I-a-4', 'Distinguish between oral and written language use', '36-50', 'Evaluating'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 18 }, { wch: 62 }, { wch: 18 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, ws, 'TOS Template');

  const guideRows = [
    ['SUKOD Portal — Instant Table of Specifications (TOS) Template Guide'],
    ['1. Keep the header row on Row 1: Competency Code | Learning Competency | Item Placement | Cognitive Level.'],
    ['2. Enter item numbers as ranges (e.g., 1-5) or comma-separated lists (e.g., 1, 2, 3, 14, 15).'],
    ['3. Upload this .xlsx file locally OR upload to Google Sheets (Share: Anyone with the link) and paste the link.'],
    ['4. SUKOD parses this template directly in under 1 second with 100% accuracy.'],
  ];
  const guideWs = XLSX.utils.aoa_to_sheet(guideRows);
  guideWs['!cols'] = [{ wch: 95 }];
  XLSX.utils.book_append_sheet(wb, guideWs, 'Guide');

  XLSX.writeFile(wb, `${sanitizeFileSlug(subjectHeader)}_TOS_Template.xlsx`);
}

export function downloadTOSTextTemplate(subjectHeader?: string): void {
  const title = subjectHeader || 'SUBJECT - GRADE';
  const content = [
    `BAROBO NATIONAL HIGH SCHOOL — TABLE OF SPECIFICATIONS (TOS)`,
    `Subject: ${title}`,
    `Tip: Copy into Microsoft Word (.docx) or Google Docs, edit rows below, then upload for instant generation.`,
    ``,
    `Competency Code\tLearning Competency\tItem Placement\tCognitive Level`,
    `LC-01\tUse appropriate reading strategies to meet reading goals\t1-10\tUnderstanding`,
    `LC-02\tObserve correct subject-verb agreement in sentences\t11-20\tApplying`,
    `LC-03\tAnalyze key concepts and supporting details in passages\t21-35\tAnalyzing`,
    `LC-04\tEvaluate arguments and synthesize main ideas\t36-50\tEvaluating`,
    ``,
  ].join('\n');
  triggerTextDownload(content, `${sanitizeFileSlug(subjectHeader)}_TOS_Doc_Template.txt`);
}

export function downloadQuestionnaireTemplate(
  subjectHeader?: string,
  targetItemCount: number = 50
): void {
  const wb = XLSX.utils.book_new();
  const safeCount = Math.max(10, Math.min(100, Math.round(targetItemCount) || 50));
  const rows: Array<Array<string | number>> = [
    ['Item #', 'Question', 'Choice A', 'Choice B', 'Choice C', 'Choice D', 'Answer', 'Competency'],
    [
      1,
      'Which reading strategy is best used when looking for a specific date or name in a passage?',
      'Skimming',
      'Scanning',
      'Extensive reading',
      'Paraphrasing',
      'B',
      'Use appropriate reading strategies to meet reading goals',
    ],
    [
      2,
      'Which sentence observes correct subject-verb agreement?',
      'The students studies hard every day.',
      'Each of the books are on the shelf.',
      'Neither the teacher nor the learners were late.',
      'The bouquet of roses smell sweet.',
      'C',
      'Observe correct subject-verb agreement in sentences',
    ],
    [
      3,
      'What is the main purpose of a Table of Specifications (TOS) in exam preparation?',
      'To randomly pick test items',
      'To align test items with learning competencies and cognitive levels',
      'To replace classroom instruction',
      'To grade attendance automatically',
      'B',
      'Align assessment items with learning competencies',
    ],
  ];

  // Pre-number blank template rows so teachers can immediately paste/type items up to targetItemCount
  for (let i = 4; i <= safeCount; i++) {
    rows.push([i, '', '', '', '', '', '', '']);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 8 },
    { wch: 56 },
    { wch: 24 },
    { wch: 24 },
    { wch: 24 },
    { wch: 24 },
    { wch: 10 },
    { wch: 42 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Test Questionnaire');

  const guideRows = [
    ['SUKOD Portal — Instant Test Questionnaire Template Guide'],
    ['1. Keep the header row on Row 1: Item # | Question | Choice A | Choice B | Choice C | Choice D | Answer | Competency.'],
    ['2. Replace the 3 sample rows and fill in your exam items (blank rows are automatically ignored during upload).'],
    ['3. Put only A, B, C, or D in the Answer column. Competency is optional if you already uploaded a TOS.'],
    ['4. Upload locally as .xlsx OR paste into Google Sheets (Share: Anyone with the link) for instant (< 1 second) generation!'],
  ];
  const guideWs = XLSX.utils.aoa_to_sheet(guideRows);
  guideWs['!cols'] = [{ wch: 100 }];
  XLSX.utils.book_append_sheet(wb, guideWs, 'Guide');

  XLSX.writeFile(wb, `${sanitizeFileSlug(subjectHeader)}_Questionnaire_Template.xlsx`);
}

export function downloadQuestionnaireTextTemplate(
  subjectHeader?: string,
  targetItemCount: number = 50
): void {
  const title = subjectHeader || 'SUBJECT - GRADE';
  const content = [
    `BAROBO NATIONAL HIGH SCHOOL — TEST QUESTIONNAIRE (${title})`,
    `Target Items: ${targetItemCount} | Compatible with Microsoft Word (.docx), Google Docs, or .txt upload (Instant Generation)`,
    ``,
    `1. Which reading strategy is best used when looking for a specific date or name in a passage?`,
    `A. Skimming`,
    `B. Scanning`,
    `C. Extensive reading`,
    `D. Paraphrasing`,
    `Answer: B`,
    `Competency: Use appropriate reading strategies to meet reading goals`,
    ``,
    `2. Which sentence observes correct subject-verb agreement?`,
    `A. The students studies hard every day.`,
    `B. Each of the books are on the shelf.`,
    `C. Neither the teacher nor the learners were late.`,
    `D. The bouquet of roses smell sweet.`,
    `Answer: C`,
    `Competency: Observe correct subject-verb agreement in sentences`,
    ``,
    `3. What is the main purpose of a Table of Specifications (TOS)?`,
    `A. To randomly pick test items`,
    `B. To align test items with learning competencies and cognitive levels`,
    `C. To replace classroom instruction`,
    `D. To grade attendance automatically`,
    `Answer: B`,
    `Competency: Align assessment items with learning competencies`,
    ``,
    `--- Optional: You may also omit inline "Answer:" lines and place an Answer Key section at the bottom: ---`,
    `ANSWER KEY`,
    `1. B   2. C   3. B`,
    ``,
  ].join('\n');
  triggerTextDownload(content, `${sanitizeFileSlug(subjectHeader)}_Questionnaire_Doc_Template.txt`);
}

