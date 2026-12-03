import { ExamQuestion, TOSEntry } from '../types/assessment';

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
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser does not support DecompressionStream.');
  }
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

/**
 * Lightweight browser-native .docx text extractor (reads word/document.xml from ZIP)
 * so Word documents work even offline or if backend AI extraction is unavailable.
 */
async function extractDocxTextInBrowser(arrayBuffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // Locate End of Central Directory (EOCD) signature 0x06054b50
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

    if (fileName === 'word/document.xml') {
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

      if (compressionMethod === 0) {
        documentXml = decoder.decode(rawSlice);
      } else if (compressionMethod === 8) {
        const inflated = await inflateRawBytes(rawSlice);
        documentXml = decoder.decode(inflated);
      }
      break;
    }
  }

  if (!documentXml) return '';

  // Preserve table cells (tab-separated) and paragraphs (newline-separated)
  const withStructure = documentXml
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '');

  return decodeXmlEntities(withStructure)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extractTextFromLocalFile(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.docx') || file.type.includes('wordprocessingml.document')) {
    const buffer = await file.arrayBuffer();
    return extractDocxTextInBrowser(buffer);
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

/**
 * Local fallback parser for unstructured Test Questionnaire text (.docx, .txt, .md).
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
    const keyRegex = /(\d{1,3})\s*[.):\-]\s*([A-D])\b/gi;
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

  // 2. Split into numbered question blocks: e.g., "1. ...", "1) ...", "Q1. ...", "Item 1:"
  const normalized = mainBody.replace(/\r\n/g, '\n');
  const startMatches: Array<{ index: number; itemNum: number; headerLen: number }> = [];
  const itemStartRegex = /(?:^|\n)\s*(?:Q(?:uestion)?\s*|Item\s*)?(\d{1,3})\s*[.)]\s+/gi;
  let sm: RegExpExecArray | null;
  while ((sm = itemStartRegex.exec(normalized)) !== null) {
    const num = parseInt(sm[1], 10);
    if (num >= 1 && num <= 250) {
      startMatches.push({
        index: sm.index,
        itemNum: num,
        headerLen: sm[0].length,
      });
    }
  }

  if (startMatches.length === 0) return [];

  const questions: ExamQuestion[] = [];
  const seenItemNumbers = new Set<number>();

  for (let i = 0; i < startMatches.length; i++) {
    const current = startMatches[i];
    if (seenItemNumbers.has(current.itemNum)) continue;

    const blockStart = current.index + current.headerLen;
    const blockEnd = i + 1 < startMatches.length ? startMatches[i + 1].index : normalized.length;
    const block = normalized.slice(blockStart, blockEnd).trim();
    if (!block || block.length < 4) continue;

    // Extract inline Answer: X if present
    let inlineAns: 'A' | 'B' | 'C' | 'D' | undefined;
    const ansMatch = block.match(/(?:Answer|Ans|Correct\s*Answer)\s*[:\-]\s*([A-D])\b/i);
    if (ansMatch) {
      inlineAns = ansMatch[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
    }
    const blockWithoutAns = block
      .replace(/(?:^|\n|\s)(?:Answer|Ans|Correct\s*Answer)\s*[:\-]\s*[A-D][^\n]*/gi, '')
      .trim();

    // Match A., B., C., D. (either newline-separated or inline)
    const choiceRegex = /(?:^|[\n\t]|\s{2,}|\s)(?:\*?\s*)?(?:\(([A-Da-d])\)|([A-Da-d])[.)])\s+/g;
    const choicePositions: Array<{
      letter: 'A' | 'B' | 'C' | 'D';
      matchStart: number;
      textStart: number;
      starred: boolean;
    }> = [];

    let cm: RegExpExecArray | null;
    while ((cm = choiceRegex.exec(blockWithoutAns)) !== null) {
      const rawLetter = (cm[1] || cm[2] || '').toUpperCase() as 'A' | 'B' | 'C' | 'D';
      if (['A', 'B', 'C', 'D'].includes(rawLetter)) {
        // Avoid duplicating letters within same question if already found in sequence
        if (!choicePositions.some((c) => c.letter === rawLetter)) {
          choicePositions.push({
            letter: rawLetter,
            matchStart: cm.index,
            textStart: cm.index + cm[0].length,
            starred: cm[0].includes('*'),
          });
        }
      }
    }

    let questionText = blockWithoutAns;
    const choices: { A: string; B: string; C: string; D: string } = {
      A: 'Option A',
      B: 'Option B',
      C: 'Option C',
      D: 'Option D',
    };

    if (choicePositions.length >= 2) {
      questionText = blockWithoutAns.slice(0, choicePositions[0].matchStart).trim();
      for (let cIdx = 0; cIdx < choicePositions.length; cIdx++) {
        const cp = choicePositions[cIdx];
        const nextStart =
          cIdx + 1 < choicePositions.length
            ? choicePositions[cIdx + 1].matchStart
            : blockWithoutAns.length;
        const rawOpt = blockWithoutAns.slice(cp.textStart, nextStart).trim();
        const isStarred = cp.starred || rawOpt.endsWith('*');
        if (isStarred && !inlineAns) {
          inlineAns = cp.letter;
        }
        choices[cp.letter] = rawOpt.replace(/\*+$/, '').replace(/\s+/g, ' ').trim();
      }
    } else {
      // Check if it looks like a True/False item
      if (/\btrue\s*or\s*false\b/i.test(blockWithoutAns)) {
        choices.A = 'True';
        choices.B = 'False';
        choices.C = 'Both True and False';
        choices.D = 'Cannot be determined';
      }
    }

    const cleanQuestion = questionText.replace(/\s+/g, ' ').trim();
    if (!cleanQuestion) continue;

    seenItemNumbers.add(current.itemNum);
    questions.push({
      id: `q-local-${Date.now()}-${questions.length}`,
      itemNumber: current.itemNum,
      questionText: cleanQuestion,
      choices,
      correctAnswer: inlineAns || answerKeyMap.get(current.itemNum) || 'A',
      competency: itemCompetencyMap.get(current.itemNum) || '',
    });
  }

  return questions.sort((a, b) => a.itemNumber - b.itemNumber);
}

/**
 * Local fallback parser for Table of Specifications (TOS) text (.docx, .txt, .md).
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
      /^(learning\s+competenc|objectives?|topics?|total|no\.?\s+of|item\s+placement|table\s+of\s+specifications)/i.test(
        line
      )
    ) {
      continue;
    }

    // Prefer tab-delimited rows (from DOCX tables)
    const cells = line
      .split(/\t+/)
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
      // Find the longest descriptive cell as competency
      const textCells = cells.filter((c) => /[a-zA-Z]{4,}/.test(c));
      competency = textCells.sort((a, b) => b.length - a.length)[0] || '';

      // Find cells containing item ranges/lists (e.g. "1-5", "6, 7, 8", "11-15")
      const candidateItemNums = new Set<number>();
      for (const cell of cells) {
        if (cell === competency) continue;
        // Skip percentage cells like "20%"
        if (cell.includes('%')) continue;
        // Look for explicit ranges like 1-5 or comma lists like 1, 2, 3
        if (/^\d{1,3}\s*[-–—]\s*\d{1,3}(?:\s*,\s*\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)*$/.test(cell) || /^\d{1,3}(?:\s*,\s*\d{1,3})+$/.test(cell)) {
          for (const n of expandItemPlacementSpec(cell)) {
            candidateItemNums.add(n);
          }
        }
      }
      itemNumbers = Array.from(candidateItemNums).sort((a, b) => a - b);
    } else {
      // Single-line pattern like: "EN7RC-I-a-7 Identify analogy ... (Items 1-5)" or "... | 1-5"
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

  const grouped = new Map<string, number[]>();
  for (const q of questions) {
    const comp = (q.competency || '').trim();
    if (!comp) continue;
    if (!grouped.has(comp)) grouped.set(comp, []);
    grouped.get(comp)!.push(q.itemNumber);
  }

  const result: TOSEntry[] = [];
  let idx = 0;
  for (const [rawComp, nums] of grouped.entries()) {
    const colonIdx = rawComp.indexOf(':');
    let competencyCode = '';
    let competency = rawComp;
    if (colonIdx > 0 && colonIdx <= 22 && !rawComp.slice(0, colonIdx).includes(' ')) {
      competencyCode = rawComp.slice(0, colonIdx).trim();
      competency = rawComp.slice(colonIdx + 1).trim();
    }
    result.push({
      id: `tos-auto-${Date.now()}-${idx++}`,
      competencyCode,
      competency,
      itemNumbers: Array.from(new Set(nums)).sort((a, b) => a - b),
      cognitiveLevel: 'Understanding',
    });
  }

  if (result.length > 0) return result;

  // Fallback when uploaded questionnaire items do not include embedded competency labels:
  // group items cleanly into DepEd TOS item-placement blocks so TOS auto-populates immediately.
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
