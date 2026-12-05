import type { ExamQuestion, TOSEntry } from '../types/assessment.ts';

export interface SafeJsonResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T | null;
  errorText: string;
}

/**
 * Safely parses a fetch Response without ever throwing
 * "JSON.parse: unexpected character at line 1 column 1 of the JSON data"
 * when an endpoint returns HTML (e.g., 404/413/500 page or static SPA fallback).
 */
export async function safeParseJsonResponse<T = Record<string, unknown>>(
  res: Response
): Promise<SafeJsonResult<T>> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    return {
      ok: false,
      status: res.status,
      data: null,
      errorText: `Server returned an empty response (HTTP ${res.status}).`,
    };
  }

  const looksLikeJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  if (!looksLikeJson) {
    return {
      ok: false,
      status: res.status,
      data: null,
      errorText:
        res.status === 413
          ? 'The uploaded file is too large for the server. Please upload a smaller file (under 15 MB) or use a .docx / .xlsx / .txt version.'
          : `The document extraction service returned a non-JSON response (HTTP ${res.status}).`,
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T & { error?: string };
    return {
      ok: res.ok,
      status: res.status,
      data: parsed,
      errorText:
        !res.ok && parsed && typeof parsed === 'object' && 'error' in parsed && parsed.error
          ? String(parsed.error)
          : res.ok
          ? ''
          : `Request failed (HTTP ${res.status}).`,
    };
  } catch {
    return {
      ok: false,
      status: res.status,
      data: null,
      errorText: `Could not read response from server (HTTP ${res.status}).`,
    };
  }
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new DecompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const payload = new Uint8Array(compressed.byteLength);
    payload.set(compressed);
    await writer.write(payload);
    await writer.close();

    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalLength = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLength += value.byteLength;
      }
    }
    const merged = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }
  throw new Error('DecompressionStream is unavailable in this environment.');
}

interface ZipEntryFiles {
  documentXml: string;
  numberingXml: string;
}

async function readDocxXmlEntries(arrayBuffer: ArrayBuffer): Promise<ZipEntryFiles> {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid DOCX archive.');
  }

  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');

  let pos = centralDirOffset;
  const endPos = centralDirOffset + centralDirSize;
  let documentXml = '';
  let numberingXml = '';

  while (pos + 46 <= endPos && pos + 46 <= bytes.length) {
    const sig = view.getUint32(pos, true);
    if (sig !== 0x02014b50) break;

    const compressionMethod = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const fileName = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (fileName === 'word/document.xml' || fileName === 'word/numbering.xml') {
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

      let xmlText = '';
      if (compressionMethod === 0) {
        xmlText = decoder.decode(rawSlice);
      } else if (compressionMethod === 8) {
        const inflated = await inflateRawBytes(rawSlice);
        xmlText = decoder.decode(inflated);
      }

      if (fileName === 'word/document.xml') documentXml = xmlText;
      if (fileName === 'word/numbering.xml') numberingXml = xmlText;
      if (documentXml && numberingXml) break;
    }
  }

  return { documentXml, numberingXml };
}

function buildNumberingFormatMap(
  numberingXml: string
): Map<string, Map<number, string>> {
  const numIdToAbstract = new Map<string, string>();
  const abstractFormats = new Map<string, Map<number, string>>();

  if (!numberingXml) return new Map();

  // Map abstractNumId -> { ilvl -> numFmt }
  const absRegex = /<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g;
  let am: RegExpExecArray | null;
  while ((am = absRegex.exec(numberingXml)) !== null) {
    const absId = am[1];
    const body = am[2];
    const levelMap = new Map<number, string>();
    const lvlRegex = /<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g;
    let lm: RegExpExecArray | null;
    while ((lm = lvlRegex.exec(body)) !== null) {
      const ilvl = parseInt(lm[1], 10);
      const fmtMatch = lm[2].match(/<w:numFmt\b[^>]*w:val="([^"]+)"/);
      levelMap.set(ilvl, fmtMatch ? fmtMatch[1] : 'decimal');
    }
    abstractFormats.set(absId, levelMap);
  }

  // Map numId -> abstractNumId
  const numRegex = /<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g;
  let nm: RegExpExecArray | null;
  while ((nm = numRegex.exec(numberingXml)) !== null) {
    const numId = nm[1];
    const absRef = nm[2].match(/<w:abstractNumId\b[^>]*w:val="(\d+)"/);
    if (absRef) {
      numIdToAbstract.set(numId, absRef[1]);
    }
  }

  const result = new Map<string, Map<number, string>>();
  for (const [numId, absId] of numIdToAbstract.entries()) {
    const fmts = abstractFormats.get(absId);
    if (fmts) result.set(numId, fmts);
  }
  return result;
}

function formatListMarker(fmt: string, count: number): string {
  if (fmt === 'upperLetter') {
    const idx = Math.max(0, Math.min(25, count - 1));
    return `${String.fromCharCode(65 + idx)}. `;
  }
  if (fmt === 'lowerLetter') {
    const idx = Math.max(0, Math.min(25, count - 1));
    return `${String.fromCharCode(65 + idx)}. `;
  }
  if (fmt === 'decimal' || fmt === 'decimalZero') {
    return `${count}. `;
  }
  return '';
}

/**
 * Extracts text from a .docx ArrayBuffer while reconstructing Microsoft Word's
 * automatic numbered lists (1., 2., 3.) and lettered choices (A., B., C., D.)
 * plus table cells (tab-separated). Works in both browsers and Node 22+.
 */
export async function extractDocxTextFromBuffer(
  arrayBuffer: ArrayBuffer
): Promise<string> {
  const { documentXml, numberingXml } = await readDocxXmlEntries(arrayBuffer);
  if (!documentXml) return '';

  const numFormats = buildNumberingFormatMap(numberingXml);
  const counters = new Map<string, number>();

  // First preserve table cell and row separators cleanly, then process each <w:p> paragraph
  const withTableMarkers = documentXml
    .replace(/<\/w:tc>/g, '__SUKOD_TAB__')
    .replace(/<\/w:tr>/g, '__SUKOD_NL__');

  const lines: string[] = [];
  const pRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  let pm: RegExpExecArray | null;
  let lastIndex = 0;

  while ((pm = pRegex.exec(withTableMarkers)) !== null) {
    const between = withTableMarkers.slice(lastIndex, pm.index);
    if (between.includes('__SUKOD_NL__')) {
      lines.push('\n');
    } else if (between.includes('__SUKOD_TAB__') && lines.length > 0) {
      lines[lines.length - 1] += '\t';
    }
    lastIndex = pm.index + pm[0].length;

    const pInner = pm[1];
    const numPrMatch = pInner.match(/<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/);

    const rawParagraphText = decodeXmlEntities(
      pInner
        .replace(/<w:tab[^>]*\/>/g, '\t')
        .replace(/<w:br[^>]*\/>/g, '\n')
        .replace(/<[^>]+>/g, '')
    )
      .replace(/ {3,}/g, '  ')
      .trim();

    if (!rawParagraphText) continue;

    let prefix = '';
    if (numPrMatch) {
      const ilvlMatch = numPrMatch[1].match(/<w:ilvl\b[^>]*w:val="(\d+)"/);
      const numIdMatch = numPrMatch[1].match(/<w:numId\b[^>]*w:val="(\d+)"/);
      const ilvl = ilvlMatch ? parseInt(ilvlMatch[1], 10) : 0;
      const numId = numIdMatch ? numIdMatch[1] : '0';

      if (numId !== '0') {
        const fmtMap = numFormats.get(numId);
        const fmt = fmtMap?.get(ilvl) || (ilvl === 0 ? 'decimal' : 'upperLetter');

        // Reset sub-level counters when parent level increments
        if (ilvl === 0) {
          for (const key of Array.from(counters.keys())) {
            if (key.startsWith(`${numId}:`) && key !== `${numId}:0`) {
              counters.delete(key);
            }
          }
        }
        const counterKey = `${numId}:${ilvl}`;
        const nextVal = (counters.get(counterKey) || 0) + 1;
        counters.set(counterKey, nextVal);

        // Only prepend marker if paragraph text does not already start with a number or A-D choice
        const alreadyNumbered =
          /^(?:\d{1,3}\s*[.)]|[A-Da-d]\s*[.)]|\([A-Da-d]\))\s+/.test(rawParagraphText);
        if (!alreadyNumbered) {
          prefix = formatListMarker(fmt, nextVal);
        }
      }
    }

    if (lines.length > 0 && lines[lines.length - 1].endsWith('\t')) {
      lines[lines.length - 1] += `${prefix}${rawParagraphText}`;
    } else {
      lines.push(`${prefix}${rawParagraphText}`);
    }
  }

  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extractTextFromLocalFile(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.docx') || file.type.includes('wordprocessingml.document')) {
    const buffer = await file.arrayBuffer();
    return extractDocxTextFromBuffer(buffer);
  }
  if (
    file.type.startsWith('text/') ||
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.csv')
  ) {
    return (await file.text()).trim();
  }
  return '';
}

function expandItemPlacementSpec(spec: string): number[] {
  const nums = new Set<number>();
  const cleaned = spec.replace(/[–—]/g, '-');
  const tokens = cleaned.split(/[,;&\s]+/).filter(Boolean);
  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d{1,3})-(\d{1,3})$/);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (start > 0 && end >= start && end - start <= 200) {
        for (let n = start; n <= end; n++) nums.add(n);
      }
      continue;
    }
    if (/^\d{1,3}$/.test(token)) {
      const n = parseInt(token, 10);
      if (n > 0 && n <= 300) nums.add(n);
    }
  }
  return Array.from(nums).sort((a, b) => a - b);
}

function preserveVerbatimMultiline(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(
      (line, idx, arr) =>
        line.length > 0 || (idx > 0 && idx < arr.length - 1 && arr[idx - 1].length > 0)
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractChoicesFromBlock(blockWithoutAns: string): {
  questionText: string;
  choices: { A: string; B: string; C: string; D: string };
  starredAnswer?: 'A' | 'B' | 'C' | 'D';
  foundChoiceCount: number;
} {
  // Match A/B/C/D choice markers at start of line, after tabs/spaces, supporting A., A), (A), A:, A - and compact A.Text
  const choiceRegex =
    /(?:^|[\n\t]| {2,}|[ ])(?:\*?\s*)?(?:\(([A-Da-d])\)|([A-Da-d])(?:[.):]|-(?=\s)))(?:\s+|(?=[A-Z0-9"'(]))/g;

  interface ChoiceCandidate {
    letter: 'A' | 'B' | 'C' | 'D';
    matchStart: number;
    textStart: number;
    starred: boolean;
  }

  const allCandidates: ChoiceCandidate[] = [];
  let cm: RegExpExecArray | null;
  while ((cm = choiceRegex.exec(blockWithoutAns)) !== null) {
    const rawLetter = (cm[1] || cm[2] || '').toUpperCase() as 'A' | 'B' | 'C' | 'D';
    if (!['A', 'B', 'C', 'D'].includes(rawLetter)) continue;
    // Skip lowercase single-letter mid-sentence false positives (e.g., "a.m." or "a-b")
    const matchedLetterChar = cm[1] || cm[2] || '';
    const isLower = matchedLetterChar === matchedLetterChar.toLowerCase();
    const prevChar = cm.index > 0 ? blockWithoutAns[cm.index - 1] : '\n';
    const nextChunk = blockWithoutAns.slice(cm.index + cm[0].length, cm.index + cm[0].length + 4);
    if (isLower && prevChar !== '\n' && prevChar !== '\t' && /^[a-z]\./i.test(nextChunk)) {
      continue;
    }
    allCandidates.push({
      letter: rawLetter,
      matchStart: cm.index,
      textStart: cm.index + cm[0].length,
      starred: cm[0].includes('*'),
    });
  }

  // Pick the best A..D sequence (supports vertical A-B-C-D, inline A B C D, and 2-column A C / B D)
  let bestChoicePositions: ChoiceCandidate[] = [];
  for (let startIdx = 0; startIdx < allCandidates.length; startIdx++) {
    if (allCandidates[startIdx].letter !== 'A') continue;
    const picked: ChoiceCandidate[] = [allCandidates[startIdx]];
    const used = new Set<'A' | 'B' | 'C' | 'D'>(['A']);
    for (let j = startIdx + 1; j < allCandidates.length; j++) {
      const cand = allCandidates[j];
      if (!used.has(cand.letter)) {
        used.add(cand.letter);
        picked.push(cand);
        if (used.size === 4) break;
      }
    }
    if (
      used.has('B') &&
      (picked.length > bestChoicePositions.length ||
        (picked.length === bestChoicePositions.length && picked.length >= 2))
    ) {
      bestChoicePositions = picked;
    }
  }

  let questionText = blockWithoutAns;
  const choices: { A: string; B: string; C: string; D: string } = {
    A: '',
    B: '',
    C: '',
    D: '',
  };
  let starredAnswer: 'A' | 'B' | 'C' | 'D' | undefined;

  if (bestChoicePositions.length >= 2) {
    questionText = blockWithoutAns.slice(0, bestChoicePositions[0].matchStart).trim();
    for (let cIdx = 0; cIdx < bestChoicePositions.length; cIdx++) {
      const cp = bestChoicePositions[cIdx];
      const nextStart =
        cIdx + 1 < bestChoicePositions.length
          ? bestChoicePositions[cIdx + 1].matchStart
          : blockWithoutAns.length;
      const rawOpt = blockWithoutAns.slice(cp.textStart, nextStart).trim();
      const isStarred = cp.starred || rawOpt.endsWith('*');
      if (isStarred && !starredAnswer) {
        starredAnswer = cp.letter;
      }
      choices[cp.letter] = rawOpt.replace(/\*+$/, '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim();
    }
  } else if (/\btrue\s*(?:or|\/)\s*false\b/i.test(blockWithoutAns)) {
    choices.A = 'True';
    choices.B = 'False';
    choices.C = '';
    choices.D = '';
  }

  return {
    questionText: preserveVerbatimMultiline(questionText),
    choices,
    starredAnswer,
    foundChoiceCount: bestChoicePositions.length,
  };
}

/**
 * Fallback parser when a questionnaire has A./B./C./D. choice blocks
 * without explicit 1., 2., 3. item numbers (common in unnumbered Word/PDF exports).
 */
function parseChoiceAnchoredQuestions(
  mainBody: string,
  answerKeyMap: Map<number, 'A' | 'B' | 'C' | 'D'>,
  itemCompetencyMap: Map<number, string>
): ExamQuestion[] {
  const lines = mainBody
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const questions: ExamQuestion[] = [];
  let pendingStemLines: string[] = [];
  let currentChoices: Partial<Record<'A' | 'B' | 'C' | 'D', string>> = {};
  let currentAnswer: 'A' | 'B' | 'C' | 'D' | undefined;
  let collectingChoices = false;

  const flushQuestion = () => {
    const stem = pendingStemLines.join(' ').replace(/\s+/g, ' ').trim();
    const hasChoices = Boolean(currentChoices.A && currentChoices.B);
    if (stem.length >= 6 && hasChoices) {
      const itemNum = questions.length + 1;
      const detectedAnswer = currentAnswer || answerKeyMap.get(itemNum);
      questions.push({
        id: `q-local-${Date.now()}-${questions.length}`,
        itemNumber: itemNum,
        originalQuestionNumber: itemNum,
        questionText: stem,
        choices: {
          A: currentChoices.A || '',
          B: currentChoices.B || '',
          C: currentChoices.C || '',
          D: currentChoices.D || '',
        },
        correctAnswer: detectedAnswer || 'A',
        answerVerified: Boolean(detectedAnswer),
        verificationStatus: detectedAnswer ? 'approved' : 'needs_review',
        competency: itemCompetencyMap.get(itemNum) || '',
        rawSourceSnippet: `${itemNum}. ${stem}\nA. ${currentChoices.A || ''}\nB. ${currentChoices.B || ''}\nC. ${currentChoices.C || ''}\nD. ${currentChoices.D || ''}`.slice(0, 600),
      });
    }
    pendingStemLines = [];
    currentChoices = {};
    currentAnswer = undefined;
    collectingChoices = false;
  };

  const singleChoiceLineRegex = /^(?:\*?\s*)?(?:\(([A-Da-d])\)|([A-Da-d])[.):-])\s+(.+)$/;
  const inlineAnswerRegex = /^(?:Answer|Ans|Correct\s*Answer|Key)\s*[:\-]\s*([A-D])\b/i;

  for (const line of lines) {
    const ansMatch = line.match(inlineAnswerRegex);
    if (ansMatch && collectingChoices) {
      currentAnswer = ansMatch[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
      continue;
    }

    // Check if line contains multiple inline choices like "A. foo   B. bar   C. baz   D. qux"
    if (/(?:^|\s)[A-a][.)]\s+.+\s+[B-b][.)]\s+/i.test(line)) {
      const extracted = extractChoicesFromBlock(line);
      if (extracted.foundChoiceCount >= 2) {
        if (extracted.questionText) {
          if (collectingChoices) flushQuestion();
          pendingStemLines.push(extracted.questionText);
        }
        currentChoices = { ...currentChoices, ...extracted.choices };
        if (extracted.starredAnswer) currentAnswer = extracted.starredAnswer;
        collectingChoices = true;
        continue;
      }
    }

    const cm = line.match(singleChoiceLineRegex);
    if (cm) {
      const letter = (cm[1] || cm[2]).toUpperCase() as 'A' | 'B' | 'C' | 'D';
      if (letter === 'A' && collectingChoices && currentChoices.A) {
        flushQuestion();
      }
      const val = cm[3].trim();
      if (line.startsWith('*') || val.endsWith('*')) {
        currentAnswer = letter;
      }
      currentChoices[letter] = val.replace(/\*+$/, '').trim();
      collectingChoices = true;
      continue;
    }

    if (collectingChoices) {
      flushQuestion();
    }
    // Skip obvious exam title/header lines before question stems
    if (
      pendingStemLines.length === 0 &&
      /^(republic of the philippines|department of education|barobo national high school|directions?:|name:|grade|section:|score:|date:|periodical|quarterly|term\s+\d)/i.test(
        line
      )
    ) {
      continue;
    }
    pendingStemLines.push(line);
  }

  if (collectingChoices) {
    flushQuestion();
  }

  return questions;
}

/**
 * Deterministic fast parser for Test Questionnaire text (.docx, .pdf, .txt, .md, Google Docs).
 */
export function parseQuestionnaireTextLocally(
  rawText: string,
  tosEntries: TOSEntry[] = []
): ExamQuestion[] {
  if (!rawText || !rawText.trim()) return [];

  // 1. Detect an Answer Key block at the end (if present)
  const answerKeyMap = new Map<number, 'A' | 'B' | 'C' | 'D'>();
  let mainBody = rawText;

  const keyHeaderMatch = rawText.match(
    /(?:^|\n)\s*(?:ANSWER\s*KEY|KEY\s*TO\s*CORRECTION|ANSWERS)\s*:?\s*\n([\s\S]+)$/i
  );
  if (keyHeaderMatch && keyHeaderMatch.index !== undefined) {
    mainBody = rawText.slice(0, keyHeaderMatch.index).trim();
    const keyBlock = keyHeaderMatch[1];
    const keyRegex = /(\d{1,3})\s*(?:[.):\-]\s*|\s+)([A-D])\b/gi;
    let m: RegExpExecArray | null;
    while ((m = keyRegex.exec(keyBlock)) !== null) {
      const num = parseInt(m[1], 10);
      const ans = m[2].toUpperCase() as 'A' | 'B' | 'C' | 'D';
      answerKeyMap.set(num, ans);
    }
  }

  // Build itemNumber -> competency lookup from TOS
  const itemCompetencyMap = new Map<number, string>();
  for (const entry of tosEntries) {
    const label = entry.competencyCode
      ? `${entry.competencyCode}: ${entry.competency}`
      : entry.competency;
    for (const num of entry.itemNumbers) {
      itemCompetencyMap.set(num, label);
    }
  }

  // 2. Split into numbered question blocks: "1. ...", "1) ...", "(1) ...", "1: ...", "1\t...", "Q1. ...", "Item 1:"
  const normalized = mainBody.replace(/\r\n/g, '\n');
  const startMatches: Array<{ index: number; itemNum: number; headerLen: number }> = [];
  const itemStartRegex =
    /(?:^|\n)[ \t]*(?:(?:Q(?:uestion)?|Item|No\.?)\s*#?\s*)?(?:\((\d{1,3})\)\s+|(\d{1,3})(?:[.):\-]\s+|\t+|[.)](?=[A-Z"'(\d])))/gi;
  let sm: RegExpExecArray | null;
  while ((sm = itemStartRegex.exec(normalized)) !== null) {
    const num = parseInt(sm[1] || sm[2], 10);
    if (num >= 1 && num <= 250) {
      startMatches.push({
        index: sm.index,
        itemNum: num,
        headerLen: sm[0].length,
      });
    }
  }

  const questions: ExamQuestion[] = [];
  const seenItemNumbers = new Set<number>();

  for (let i = 0; i < startMatches.length; i++) {
    const current = startMatches[i];
    if (seenItemNumbers.has(current.itemNum)) continue;

    const blockStart = current.index + current.headerLen;
    const blockEnd = i + 1 < startMatches.length ? startMatches[i + 1].index : normalized.length;
    const block = normalized.slice(blockStart, blockEnd).trim();
    if (!block || block.length < 3) continue;

    // Extract inline Answer: X if present
    let inlineAns: 'A' | 'B' | 'C' | 'D' | undefined;
    const ansMatch = block.match(
      /(?:^|\n|\s)(?:Answer|Ans|Correct\s*Answer|Key)\s*[:\-]\s*([A-D])\b/i
    );
    if (ansMatch) {
      inlineAns = ansMatch[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
    }
    const blockWithoutAns = block
      .replace(
        /(?:^|\n|\s)(?:Answer|Ans|Correct\s*Answer|Key)\s*[:\-]\s*[A-D][^\n]*/gi,
        ''
      )
      .trim();

    const extracted = extractChoicesFromBlock(blockWithoutAns);
    if (!extracted.questionText) continue;

    seenItemNumbers.add(current.itemNum);
    const detectedAnswer =
      inlineAns || extracted.starredAnswer || answerKeyMap.get(current.itemNum);
    const rawOriginalSlice = normalized
      .slice(current.index, blockEnd)
      .trim()
      .slice(0, 600);
    questions.push({
      id: `q-local-${Date.now()}-${questions.length}`,
      itemNumber: current.itemNum,
      originalQuestionNumber: current.itemNum,
      questionText: extracted.questionText,
      choices: extracted.choices,
      correctAnswer: detectedAnswer || 'A',
      answerVerified: Boolean(detectedAnswer),
      verificationStatus: detectedAnswer ? 'approved' : 'needs_review',
      competency: itemCompetencyMap.get(current.itemNum) || '',
      rawSourceSnippet: rawOriginalSlice,
    });
  }

  const hasNumberedChoices = questions.some(
    (q) => Boolean(q.choices.A.trim()) && Boolean(q.choices.B.trim())
  );
  if (questions.length > 0 && hasNumberedChoices) {
    return questions.sort((a, b) => a.itemNumber - b.itemNumber);
  }

  // Secondary choice-anchored pass (handles unnumbered Word/PDF/Google Docs with A/B/C/D options)
  const anchored = parseChoiceAnchoredQuestions(
    normalized,
    answerKeyMap,
    itemCompetencyMap
  );
  if (anchored.length > 0 && anchored.length >= questions.length) {
    return anchored;
  }

  return questions.sort((a, b) => a.itemNumber - b.itemNumber);
}

/**
 * Deterministic fast parser for Table of Specifications (TOS) text (.docx, .pdf, .txt, .md, Google Docs/Sheets).
 */
export function parseTOSTextLocally(rawText: string): TOSEntry[] {
  if (!rawText || !rawText.trim()) return [];
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 4);

  const entries: TOSEntry[] = [];
  const cognitiveWords = [
    'Remembering',
    'Understanding',
    'Applying',
    'Analyzing',
    'Evaluating',
    'Creating',
  ];

  const codePattern = /\b([A-Z]{2,6}\d{0,2}(?:\/\d{2})?[A-Z]{0,4}-[IVX]{1,4}[a-z]?-[a-z0-9-]+)\b/;

  for (const line of lines) {
    // Skip obvious table header lines
    if (
      /^(learning\s+competenc|objectives?|topics?|total|no\.?\s+of|item\s+placement|table\s+of\s+specifications|republic of the philippines|department of education)/i.test(
        line
      )
    ) {
      continue;
    }

    // Prefer tab-delimited or pipe-delimited rows (from DOCX/PDF/Sheet tables)
    const cells = line
      .split(/\t+|\s*\|\s*/)
      .map((c) => c.trim())
      .filter(Boolean);

    let competency = '';
    let competencyCode = '';
    let itemNumbers: number[] = [];
    let cognitiveLevel = 'Understanding';

    for (const cog of cognitiveWords) {
      if (new RegExp(`\\b${cog}\\b`, 'i').test(line)) {
        cognitiveLevel = cog;
        break;
      }
    }

    const codeMatch = line.match(codePattern);
    if (codeMatch) {
      competencyCode = codeMatch[1];
    }

    if (cells.length >= 2) {
      const textCells = cells.filter((c) => /[a-zA-Z]{4,}/.test(c));
      competency = textCells.sort((a, b) => b.length - a.length)[0] || '';

      const candidateItemNums = new Set<number>();
      for (const cell of cells) {
        if (cell === competency) continue;
        if (cell.includes('%')) continue;
        if (
          /^\d{1,3}\s*[-–—]\s*\d{1,3}(?:\s*[,;&]\s*\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)*$/.test(cell) ||
          /^\d{1,3}(?:\s*[,;&]\s*\d{1,3})+$/.test(cell)
        ) {
          for (const n of expandItemPlacementSpec(cell)) {
            candidateItemNums.add(n);
          }
        }
      }

      // If no range/comma cell found, inspect trailing numeric cell(s) after a percentage cell (DepEd TOS layout)
      if (candidateItemNums.size === 0) {
        const pctIdx = cells.findIndex((c) => c.includes('%'));
        const tailCells = pctIdx >= 0 ? cells.slice(pctIdx + 1) : cells.slice(-1);
        for (const tc of tailCells) {
          if (/^\d{1,3}(?:\s*[-–—,;&\s]\s*\d{1,3})*$/.test(tc)) {
            for (const n of expandItemPlacementSpec(tc)) {
              candidateItemNums.add(n);
            }
          }
        }
      }

      itemNumbers = Array.from(candidateItemNums).sort((a, b) => a - b);
    } else {
      const itemsMatch = line.match(
        /(?:items?\s*#?\s*[:\-]?\s*|\|\s*|\(\s*)(\d{1,3}\s*[-–—]\s*\d{1,3}(?:\s*,\s*\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)*|\d{1,3}(?:\s*,\s*\d{1,3})+)\s*\)?/i
      );
      if (itemsMatch) {
        itemNumbers = expandItemPlacementSpec(itemsMatch[1]);
        competency = line.slice(0, itemsMatch.index).replace(/[|\-:]+$/, '').trim();
      }
    }

    if (competencyCode && competency.startsWith(competencyCode)) {
      competency = competency.slice(competencyCode.length).replace(/^[\s:\-–—]+/, '').trim();
    }

    if (competency.length >= 6 && itemNumbers.length > 0) {
      entries.push({
        id: `tos-local-${Date.now()}-${entries.length}`,
        competencyCode,
        competency,
        itemNumbers,
        cognitiveLevel,
      });
    }
  }

  return entries;
}

/**
 * Generates TOS entries automatically from ExamQuestions when the teacher uploads
 * a Test Questionnaire before uploading a separate TOS.
 */
export function buildTOSEntriesFromQuestions(
  questions: ExamQuestion[],
  subjectHeader?: string
): TOSEntry[] {
  if (!questions || questions.length === 0) return [];

  const grouped = new Map<string, { nums: number[]; cogLevels: string[] }>();
  for (const q of questions) {
    const comp = (q.competency || '').trim();
    if (!comp) continue;
    if (!grouped.has(comp)) grouped.set(comp, { nums: [], cogLevels: [] });
    const bucket = grouped.get(comp)!;
    bucket.nums.push(q.itemNumber);
    if (q.cognitiveLevel) bucket.cogLevels.push(q.cognitiveLevel);
  }

  const result: TOSEntry[] = [];
  let idx = 0;
  for (const [rawComp, bucket] of grouped.entries()) {
    const colonIdx = rawComp.indexOf(':');
    let competencyCode = '';
    let competency = rawComp;
    if (colonIdx > 0 && colonIdx <= 22 && !rawComp.slice(0, colonIdx).includes(' ')) {
      competencyCode = rawComp.slice(0, colonIdx).trim();
      competency = rawComp.slice(colonIdx + 1).trim();
    }
    const primaryCog = bucket.cogLevels[0] || 'Understanding';
    result.push({
      id: `tos-auto-${Date.now()}-${idx++}`,
      competencyCode,
      competency,
      itemNumbers: Array.from(new Set(bucket.nums)).sort((a, b) => a - b),
      cognitiveLevel: primaryCog,
    });
  }

  if (result.length > 0) return result;

  const sortedNums = Array.from(
    new Set(questions.map((q) => q.itemNumber).filter((n) => n > 0))
  ).sort((a, b) => a - b);
  const chunkSize = sortedNums.length <= 15 ? 5 : 10;
  const cognitiveCycle = [
    'Remembering',
    'Understanding',
    'Applying',
    'Analyzing',
    'Evaluating',
    'Creating',
  ];
  const subjLabel = (subjectHeader || 'Subject').split('-')[0].trim();

  for (let i = 0; i < sortedNums.length; i += chunkSize) {
    const slice = sortedNums.slice(i, i + chunkSize);
    const first = slice[0];
    const last = slice[slice.length - 1];
    const blockIdx = Math.floor(i / chunkSize);
    result.push({
      id: `tos-auto-${Date.now()}-${blockIdx}`,
      competencyCode: `LC-${blockIdx + 1}`,
      competency: `${subjLabel} Competency Cluster ${blockIdx + 1} (Items ${first}${
        last > first ? `–${last}` : ''
      })`,
      itemNumbers: slice,
      cognitiveLevel: cognitiveCycle[blockIdx % cognitiveCycle.length],
    });
  }

  return result;
}

export interface ExamHeaderMetadata {
  examTitle: string;
  examInstructions: string;
}

/**
 * Extracts verbatim exam title and general instructions/directions printed before Question #1.
 * Never invents or rewrites text.
 */
export function extractExamHeaderMetadata(rawText: string): ExamHeaderMetadata {
  if (!rawText || !rawText.trim()) {
    return { examTitle: '', examInstructions: '' };
  }
  const normalized = rawText.replace(/\r\n/g, '\n');
  const firstQMatch = normalized.match(
    /(?:^|\n)[ \t]*(?:(?:Q(?:uestion)?|Item|No\.?)\s*#?\s*)?(?:\(1\)\s+|1(?:[.):\-]\s+|\t+|[.)](?=[A-Z"'(\d])))/i
  );
  const headerBlock = firstQMatch && firstQMatch.index !== undefined
    ? normalized.slice(0, firstQMatch.index).trim()
    : normalized.split('\n').slice(0, 12).join('\n').trim();

  if (!headerBlock) {
    return { examTitle: '', examInstructions: '' };
  }

  const lines = headerBlock
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let examTitle = '';
  const instructionLines: string[] = [];
  let inInstructions = false;

  for (const line of lines) {
    if (/^(?:directions?|instructions?|general\s+directions?)\s*[:.\-]/i.test(line)) {
      inInstructions = true;
      instructionLines.push(line);
      continue;
    }
    if (inInstructions) {
      if (/^(?:name|grade|section|date|score)\s*[:_]/i.test(line)) {
        inInstructions = false;
      } else {
        instructionLines.push(line);
      }
      continue;
    }
    if (
      !examTitle &&
      /(?:examination|exam|test|assessment|quarter|term|periodical|summative|diagnostic)/i.test(
        line
      ) &&
      line.length <= 180
    ) {
      examTitle = line;
    }
  }

  if (!examTitle && lines.length > 0) {
    const candidate = lines.find(
      (l) =>
        !/^(republic of the philippines|department of education|region|division|name:|date:|score:|grade|section:)/i.test(
          l
        ) && l.length >= 6 && l.length <= 160
    );
    if (candidate) examTitle = candidate;
  }

  return {
    examTitle: examTitle.slice(0, 200),
    examInstructions: instructionLines.join('\n').slice(0, 2000),
  };
}

export interface TosAlignmentResult {
  alignedQuestions: ExamQuestion[];
  matchedCount: number;
  unmatchedItemNumbers: number[];
  tosOnlyItemNumbers: number[];
  tosTotalItemCount: number;
}

/**
 * Aligns extracted questions with an uploaded Table of Specifications (TOS) strictly by
 * permanent original itemNumber. Never modifies questionText, choices, or original numbering,
 * and never invents TOS mappings when an item number is not listed in the TOS.
 */
export function alignQuestionsWithTOS(
  questions: ExamQuestion[],
  tosEntries: TOSEntry[]
): TosAlignmentResult {
  const itemLookup = new Map<
    number,
    { competency: string; competencyCode: string; cognitiveLevel: string }
  >();
  const tosAllItems = new Set<number>();

  for (const entry of tosEntries) {
    const label = entry.competencyCode
      ? `${entry.competencyCode}: ${entry.competency}`
      : entry.competency;
    for (const num of entry.itemNumbers) {
      if (num > 0) {
        tosAllItems.add(num);
        if (!itemLookup.has(num)) {
          itemLookup.set(num, {
            competency: label,
            competencyCode: entry.competencyCode || '',
            cognitiveLevel: entry.cognitiveLevel || 'Understanding',
          });
        }
      }
    }
  }

  const questionItemSet = new Set<number>();
  const unmatchedItemNumbers: number[] = [];
  let matchedCount = 0;

  const alignedQuestions: ExamQuestion[] = questions.map((q) => {
    const origNum = q.originalQuestionNumber ?? q.itemNumber;
    questionItemSet.add(origNum);
    const hit = itemLookup.get(origNum);
    if (hit) {
      matchedCount += 1;
      return {
        ...q,
        originalQuestionNumber: origNum,
        competency: hit.competency,
        competencyCode: hit.competencyCode || q.competencyCode,
        cognitiveLevel: hit.cognitiveLevel || q.cognitiveLevel,
        tosMatched: true,
      };
    }
    if (tosEntries.length > 0) {
      unmatchedItemNumbers.push(origNum);
    }
    return {
      ...q,
      originalQuestionNumber: origNum,
      tosMatched: tosEntries.length > 0 ? false : q.tosMatched,
    };
  });

  const tosOnlyItemNumbers = Array.from(tosAllItems)
    .filter((num) => !questionItemSet.has(num))
    .sort((a, b) => a - b);

  return {
    alignedQuestions,
    matchedCount,
    unmatchedItemNumbers: Array.from(new Set(unmatchedItemNumbers)).sort((a, b) => a - b),
    tosOnlyItemNumbers,
    tosTotalItemCount: tosAllItems.size,
  };
}

export interface QuestionValidationReport {
  totalItems: number;
  verifiedAnswerCount: number;
  unverifiedAnswerItemNumbers: number[];
  missingChoiceItemNumbers: number[];
  missingQuestionNumbers: number[];
  outOfOrderItemNumbers: number[];
  duplicateQuestionItemNumbers: number[];
  duplicateItemNumbers: number[];
  uncertainOcrItemNumbers: number[];
  tosMatchedCount: number;
  tosUnmatchedItemNumbers: number[];
  tosExpectedItemCount: number;
  tosCountMismatch: boolean;
  hasIssues: boolean;
}

export function validateExtractedQuestions(
  questions: ExamQuestion[],
  tosEntries: TOSEntry[] = []
): QuestionValidationReport {
  const unverifiedAnswerItemNumbers: number[] = [];
  const missingChoiceItemNumbers: number[] = [];
  const duplicateQuestionItemNumbers: number[] = [];
  const duplicateItemNumbers: number[] = [];
  const outOfOrderItemNumbers: number[] = [];
  const uncertainOcrItemNumbers: number[] = [];

  const seenNumbers = new Set<number>();
  const seenStems = new Map<string, number>();
  let maxItemNumber = 0;
  let prevItemNumber = 0;

  for (const q of questions) {
    const num = q.originalQuestionNumber ?? q.itemNumber;
    if (num > maxItemNumber) maxItemNumber = num;
    if (prevItemNumber > 0 && num < prevItemNumber) {
      outOfOrderItemNumbers.push(num);
    }
    prevItemNumber = num;

    const needsAnswerVerification =
      q.answerVerified === false || q.verificationStatus === 'needs_review';
    if (needsAnswerVerification) {
      unverifiedAnswerItemNumbers.push(num);
    }

    if (q.uncertainOcr) {
      uncertainOcrItemNumbers.push(num);
    }

    const choiceVals = [q.choices.A, q.choices.B, q.choices.C, q.choices.D];
    const hasMissingOrPlaceholderChoice = choiceVals.some((val, idx) => {
      const trimmed = (val || '').trim();
      const placeholder = `Option ${String.fromCharCode(65 + idx)}`;
      return !trimmed || trimmed === placeholder;
    });
    if (hasMissingOrPlaceholderChoice) {
      missingChoiceItemNumbers.push(num);
    }

    if (seenNumbers.has(num)) {
      duplicateItemNumbers.push(num);
    } else {
      seenNumbers.add(num);
    }

    const normStem = (q.questionText || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (normStem.length >= 12) {
      if (seenStems.has(normStem)) {
        duplicateQuestionItemNumbers.push(num);
      } else {
        seenStems.set(normStem, num);
      }
    }
  }

  // Detect missing question numbers (gaps between 1..maxItemNumber)
  const missingQuestionNumbers: number[] = [];
  if (maxItemNumber > 0 && maxItemNumber <= 250) {
    for (let n = 1; n <= maxItemNumber; n++) {
      if (!seenNumbers.has(n)) {
        missingQuestionNumbers.push(n);
      }
    }
  }

  // TOS alignment validation
  const tosAllItems = new Set<number>();
  for (const entry of tosEntries) {
    for (const n of entry.itemNumbers) {
      if (n > 0) tosAllItems.add(n);
    }
  }
  const tosExpectedItemCount = tosAllItems.size;
  let tosMatchedCount = 0;
  const tosUnmatchedItemNumbers: number[] = [];
  if (tosExpectedItemCount > 0) {
    for (const q of questions) {
      const num = q.originalQuestionNumber ?? q.itemNumber;
      if (tosAllItems.has(num)) {
        tosMatchedCount += 1;
      } else {
        tosUnmatchedItemNumbers.push(num);
      }
    }
  } else {
    for (const q of questions) {
      if (q.tosMatched) tosMatchedCount += 1;
    }
  }
  const tosCountMismatch =
    tosExpectedItemCount > 0 && questions.length !== tosExpectedItemCount;

  const totalItems = questions.length;
  const verifiedAnswerCount = totalItems - unverifiedAnswerItemNumbers.length;

  return {
    totalItems,
    verifiedAnswerCount,
    unverifiedAnswerItemNumbers,
    missingChoiceItemNumbers,
    missingQuestionNumbers,
    outOfOrderItemNumbers,
    duplicateQuestionItemNumbers,
    duplicateItemNumbers,
    uncertainOcrItemNumbers,
    tosMatchedCount,
    tosUnmatchedItemNumbers,
    tosExpectedItemCount,
    tosCountMismatch,
    hasIssues:
      unverifiedAnswerItemNumbers.length > 0 ||
      missingChoiceItemNumbers.length > 0 ||
      missingQuestionNumbers.length > 0 ||
      duplicateQuestionItemNumbers.length > 0 ||
      duplicateItemNumbers.length > 0 ||
      uncertainOcrItemNumbers.length > 0 ||
      tosCountMismatch ||
      tosUnmatchedItemNumbers.length > 0,
  };
}

export interface TosCognitiveSummaryRow {
  level: string;
  count: number;
  percentage: number;
  itemNumbers: number[];
}

export interface TosDistributionSummary {
  totalItems: number;
  cognitiveBreakdown: TosCognitiveSummaryRow[];
  recognizedEntries: TOSEntry[];
}

export function buildTosDistributionSummary(
  questions: ExamQuestion[],
  existingTosEntries: TOSEntry[],
  subjectHeader?: string
): TosDistributionSummary {
  const recognizedEntries =
    existingTosEntries.length > 0
      ? existingTosEntries
      : buildTOSEntriesFromQuestions(questions, subjectHeader);

  const canonicalLevels = [
    'Remembering',
    'Understanding',
    'Applying',
    'Analyzing',
    'Evaluating',
    'Creating',
  ];

  const itemLevelMap = new Map<number, string>();
  for (const entry of recognizedEntries) {
    const matchedLevel =
      canonicalLevels.find((lvl) =>
        (entry.cognitiveLevel || '').toLowerCase().includes(lvl.toLowerCase().slice(0, 5))
      ) || 'Understanding';
    for (const num of entry.itemNumbers) {
      itemLevelMap.set(num, matchedLevel);
    }
  }
  for (const q of questions) {
    if (q.cognitiveLevel) {
      const matchedLevel =
        canonicalLevels.find((lvl) =>
          q.cognitiveLevel!.toLowerCase().includes(lvl.toLowerCase().slice(0, 5))
        ) || q.cognitiveLevel;
      itemLevelMap.set(q.itemNumber, matchedLevel);
    }
  }

  const buckets = new Map<string, number[]>();
  for (const lvl of canonicalLevels) buckets.set(lvl, []);

  for (const q of questions) {
    const lvl = itemLevelMap.get(q.itemNumber) || 'Understanding';
    if (!buckets.has(lvl)) buckets.set(lvl, []);
    buckets.get(lvl)!.push(q.itemNumber);
  }

  const totalItems = Math.max(1, questions.length);
  const cognitiveBreakdown: TosCognitiveSummaryRow[] = canonicalLevels
    .map((level) => {
      const nums = Array.from(new Set(buckets.get(level) || [])).sort((a, b) => a - b);
      return {
        level,
        count: nums.length,
        percentage: Math.round((nums.length / totalItems) * 100),
        itemNumbers: nums,
      };
    })
    .filter((row) => row.count > 0);

  return {
    totalItems: questions.length,
    cognitiveBreakdown,
    recognizedEntries,
  };
}

export interface DirectGoogleFetchResult {
  kind: 'xlsx' | 'docx' | 'pdf' | 'text';
  buffer?: ArrayBuffer;
  text?: string;
  fileName: string;
}

/**
 * Browser-side fallback for fetching public Google Sheets / Docs / Slides / Drive links
 * directly when backend `/api/*` endpoints are unavailable (e.g., static live hosting).
 */
export async function fetchGoogleDocumentDirectlyInBrowser(
  rawUrl: string
): Promise<DirectGoogleFetchResult> {
  const cleanUrl = /^https?:\/\//i.test(rawUrl.trim())
    ? rawUrl.trim()
    : `https://${rawUrl.trim()}`;

  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    throw new Error('Please paste a valid Google Docs, Google Sheets, Slides, or Drive URL.');
  }

  const host = parsed.hostname.toLowerCase();
  const allowedHosts = [
    'docs.google.com',
    'drive.google.com',
    'drive.usercontent.google.com',
    'sheets.google.com',
  ];
  if (!allowedHosts.includes(host)) {
    throw new Error(
      'Only Google Docs, Google Sheets, Google Slides, or Google Drive links are supported.'
    );
  }

  const candidates: Array<{
    url: string;
    expectedKind: 'xlsx' | 'docx' | 'pdf' | 'text';
    fileName: string;
  }> = [];

  const resourceKey =
    parsed.searchParams.get('resourcekey') || parsed.searchParams.get('resourceKey') || '';
  const rkParam = resourceKey ? `&resourcekey=${encodeURIComponent(resourceKey)}` : '';

  const sheetsMatch = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (sheetsMatch) {
    const id = sheetsMatch[1];
    const gid =
      parsed.searchParams.get('gid') ||
      parsed.hash.match(/gid=(\d+)/)?.[1] ||
      '';
    const gidParam = gid ? `&gid=${gid}` : '';
    candidates.push(
      {
        url: `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx${gidParam}${rkParam}`,
        expectedKind: 'xlsx',
        fileName: 'Google_Sheet.xlsx',
      },
      {
        url: `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv${gidParam}${rkParam}`,
        expectedKind: 'text',
        fileName: 'Google_Sheet.csv',
      }
    );
  }

  const docsMatch = parsed.pathname.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (docsMatch) {
    const id = docsMatch[1];
    candidates.push(
      {
        url: `https://docs.google.com/document/d/${id}/export?format=txt${rkParam}`,
        expectedKind: 'text',
        fileName: 'Google_Doc.txt',
      },
      {
        url: `https://docs.google.com/document/d/${id}/export?format=docx${rkParam}`,
        expectedKind: 'docx',
        fileName: 'Google_Doc.docx',
      }
    );
  }

  const slidesMatch = parsed.pathname.match(/\/presentation\/d\/([a-zA-Z0-9_-]+)/);
  if (slidesMatch) {
    const id = slidesMatch[1];
    candidates.push({
      url: `https://docs.google.com/presentation/d/${id}/export/txt`,
      expectedKind: 'text',
      fileName: 'Google_Slides.txt',
    });
  }

  const driveMatch =
    parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    (parsed.searchParams.get('id') ? [null, parsed.searchParams.get('id')!] : null);
  if (driveMatch && driveMatch[1]) {
    const id = driveMatch[1];
    candidates.push(
      {
        url: `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx${rkParam}`,
        expectedKind: 'xlsx',
        fileName: 'Google_Drive_Sheet.xlsx',
      },
      {
        url: `https://docs.google.com/spreadsheets/d/${id}/gviz/tq?tqx=out:csv${rkParam}`,
        expectedKind: 'text',
        fileName: 'Google_Drive_Sheet.csv',
      },
      {
        url: `https://docs.google.com/document/d/${id}/export?format=txt${rkParam}`,
        expectedKind: 'text',
        fileName: 'Google_Drive_Doc.txt',
      },
      {
        url: `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t${rkParam}`,
        expectedKind: 'text',
        fileName: 'Google_Drive_File',
      }
    );
  }

  if (candidates.length === 0) {
    throw new Error(
      'Could not extract a Google file ID from that link. Please paste the full Google Docs, Google Sheets, or Google Drive share URL.'
    );
  }

  for (const cand of candidates) {
    try {
      const res = await fetch(cand.url, { method: 'GET' });
      if (!res.ok) continue;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) continue;

      const buffer = await res.arrayBuffer();
      if (!buffer || buffer.byteLength === 0) continue;

      const bytes = new Uint8Array(buffer);
      const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
      const isPdf =
        bytes.length >= 4 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46;

      if (isPdf) {
        return { kind: 'pdf', buffer, fileName: 'Google_File.pdf' };
      }

      if (isZip) {
        const probe = new TextDecoder('latin1').decode(
          bytes.subarray(0, Math.min(bytes.length, 65536))
        );
        if (probe.includes('word/')) {
          return { kind: 'docx', buffer, fileName: 'Google_Doc.docx' };
        }
        return { kind: 'xlsx', buffer, fileName: cand.fileName };
      }

      const text = new TextDecoder('utf-8').decode(bytes).trim();
      if (
        !text ||
        text.startsWith('<!DOCTYPE html') ||
        text.startsWith('<html')
      ) {
        continue;
      }

      return { kind: 'text', text, buffer, fileName: cand.fileName };
    } catch {
      // Try next candidate URL
    }
  }

  throw new Error(
    'Could not read that Google link directly. Make sure sharing is set to "Anyone with the link" (Viewer or Editor) and external sharing is allowed — or download it as .xlsx / .docx / .pdf and upload via Local File.'
  );
}
