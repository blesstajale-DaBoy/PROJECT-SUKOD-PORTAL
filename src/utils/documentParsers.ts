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
    const payload = new Uint8Array(compressed.byteLength);
    payload.set(compressed);

    const writer = stream.writable.getWriter();
    const reader = stream.readable.getReader();

    // Write and read concurrently so large DOCX XML entries (>64 KB) never hit backpressure deadlock
    const writePromise = (async () => {
      try {
        await writer.write(payload);
        await writer.close();
      } catch (err) {
        try {
          await writer.abort(err);
        } catch {
          // Ignore abort cleanup error
        }
        throw err;
      }
    })();

    const readPromise = (async () => {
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
    })();

    const [, merged] = await Promise.all([writePromise, readPromise]);
    return merged;
  }
  throw new Error('DecompressionStream is unavailable in this environment.');
}

/**
 * Extracts readable text locally from legacy Word 97-2003 (.doc) OLE binary files
 * without needing any server round-trip.
 */
export function extractLegacyDocTextFromBuffer(arrayBuffer: ArrayBuffer): string {
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.byteLength === 0) return '';

  const utf16Runs: string[] = [];
  try {
    const utf16Text = new TextDecoder('utf-16le', { fatal: false }).decode(bytes);
    const uMatches = utf16Text.match(/[\x20-\x7E\r\n\t]{16,}/g);
    if (uMatches) {
      for (const seg of uMatches) {
        const clean = seg.replace(/\s+/g, ' ').trim();
        if (
          clean.length >= 16 &&
          /[a-zA-Z]{3,}/.test(clean) &&
          !/^(?:Root Entry|WordDocument|CompObj|Microsoft Word)/i.test(clean)
        ) {
          utf16Runs.push(clean);
        }
      }
    }
  } catch {
    // Fall through to latin1 scan
  }

  if (utf16Runs.join('\n').length >= 120) {
    return utf16Runs.join('\n').slice(0, 45000);
  }

  const latinText = new TextDecoder('iso-8859-1', { fatal: false }).decode(bytes);
  const lMatches = latinText.match(/[\x20-\x7E\r\n\t]{16,}/g) || [];
  return lMatches
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(
      (s) =>
        s.length >= 16 &&
        /[a-zA-Z]{3,}/.test(s) &&
        !/^(?:Root Entry|WordDocument|CompObj|Microsoft Word)/i.test(s)
    )
    .join('\n')
    .slice(0, 45000);
}

interface ZipEntryFiles {
  documentXml: string;
  numberingXml: string;
  stylesXml: string;
}

export interface ExtractedEmbeddedImage {
  fileName: string;
  mimeType: string;
  data: string; // raw base64
}

function uint8ToBase64Universal(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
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
  let stylesXml = '';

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

    if (
      fileName === 'word/document.xml' ||
      fileName === 'word/numbering.xml' ||
      fileName === 'word/styles.xml'
    ) {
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
      if (fileName === 'word/styles.xml') stylesXml = xmlText;
      if (documentXml && numberingXml && stylesXml) break;
    }
  }

  return { documentXml, numberingXml, stylesXml };
}

/**
 * Extracts substantive embedded images (PNG/JPEG/WEBP >= 12 KB) from a Word .docx archive
 * so questionnaires made of pasted exam screenshots can be transcribed verbatim automatically.
 */
export async function extractDocxEmbeddedImages(
  arrayBuffer: ArrayBuffer,
  maxImages = 8
): Promise<ExtractedEmbeddedImage[]> {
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
  if (eocdOffset < 0) return [];

  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');

  let pos = centralDirOffset;
  const endPos = centralDirOffset + centralDirSize;
  const images: ExtractedEmbeddedImage[] = [];

  while (pos + 46 <= endPos && pos + 46 <= bytes.length && images.length < maxImages) {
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

    const lower = fileName.toLowerCase();
    if (
      lower.startsWith('word/media/') &&
      (lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp'))
    ) {
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);
      try {
        const imgBytes =
          compressionMethod === 0
            ? rawSlice
            : compressionMethod === 8
            ? await inflateRawBytes(rawSlice)
            : null;
        // Skip tiny icons/school logos (< 12 KB) and overly huge assets (> 6 MB)
        if (imgBytes && imgBytes.byteLength >= 12 * 1024 && imgBytes.byteLength <= 6 * 1024 * 1024) {
          const mimeType = lower.endsWith('.png')
            ? 'image/png'
            : lower.endsWith('.webp')
            ? 'image/webp'
            : 'image/jpeg';
          images.push({
            fileName: fileName.split('/').pop() || fileName,
            mimeType,
            data: uint8ToBase64Universal(imgBytes),
          });
        }
      } catch {
        // Skip corrupted image entry
      }
    }
  }

  return images;
}

function buildStyleNumberingMap(
  stylesXml: string
): Map<string, { numId: string; ilvl: number }> {
  const map = new Map<string, { numId: string; ilvl: number }>();
  if (!stylesXml) return map;
  const styleRegex = /<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g;
  let sm: RegExpExecArray | null;
  while ((sm = styleRegex.exec(stylesXml)) !== null) {
    const styleId = sm[1];
    const body = sm[2];
    const numPrMatch = body.match(/<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/);
    if (numPrMatch) {
      const numIdMatch = numPrMatch[1].match(/<w:numId\b[^>]*w:val="(\d+)"/);
      const ilvlMatch = numPrMatch[1].match(/<w:ilvl\b[^>]*w:val="(\d+)"/);
      if (numIdMatch && numIdMatch[1] !== '0') {
        map.set(styleId, {
          numId: numIdMatch[1],
          ilvl: ilvlMatch ? parseInt(ilvlMatch[1], 10) : 0,
        });
      }
    }
  }
  return map;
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
  const { documentXml, numberingXml, stylesXml } = await readDocxXmlEntries(arrayBuffer);
  if (!documentXml) return '';

  const numFormats = buildNumberingFormatMap(numberingXml);
  const styleNumbering = buildStyleNumberingMap(stylesXml);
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
    const pStyleMatch = pInner.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/);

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
    let resolvedNumId = '0';
    let resolvedIlvl = 0;

    if (numPrMatch) {
      const ilvlMatch = numPrMatch[1].match(/<w:ilvl\b[^>]*w:val="(\d+)"/);
      const numIdMatch = numPrMatch[1].match(/<w:numId\b[^>]*w:val="(\d+)"/);
      resolvedIlvl = ilvlMatch ? parseInt(ilvlMatch[1], 10) : 0;
      resolvedNumId = numIdMatch ? numIdMatch[1] : '0';
    } else if (pStyleMatch && styleNumbering.has(pStyleMatch[1])) {
      const inherited = styleNumbering.get(pStyleMatch[1])!;
      resolvedNumId = inherited.numId;
      resolvedIlvl = inherited.ilvl;
    }

    if (resolvedNumId !== '0') {
      const fmtMap = numFormats.get(resolvedNumId);
      const fmt = fmtMap?.get(resolvedIlvl) || (resolvedIlvl === 0 ? 'decimal' : 'upperLetter');

      // Reset sub-level counters when parent level increments
      if (resolvedIlvl === 0) {
        for (const key of Array.from(counters.keys())) {
          if (key.startsWith(`${resolvedNumId}:`) && key !== `${resolvedNumId}:0`) {
            counters.delete(key);
          }
        }
      }
      const counterKey = `${resolvedNumId}:${resolvedIlvl}`;
      const nextVal = (counters.get(counterKey) || 0) + 1;
      counters.set(counterKey, nextVal);

      // Only prepend marker if paragraph text does not already start with a number or A-D choice
      const alreadyNumbered =
        /^(?:[_.\-\s]*\d{1,3}\s*[.)]|[A-Da-d]\s*[.)]|\([A-Da-d]\))\s*/.test(rawParagraphText);
      if (!alreadyNumbered) {
        prefix = formatListMarker(fmt, nextVal);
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
  // Match A/B/C/D choice markers at start of line, after tabs/spaces, supporting A., A ., A), (A), [A], A:, A -, a., a), and compact A.Text
  const choiceRegex =
    /(?:^|[\n\t]| {2,}|[ ])(?:\*?\s*)?(?:\(([A-Da-d])\)|\[([A-Da-d])\]|([A-Da-d])\s*(?:[.):]|-(?=\s)))(?:\s+|(?=[A-Za-z0-9"'(\u201C\u2018]))/g;

  interface ChoiceCandidate {
    letter: 'A' | 'B' | 'C' | 'D';
    matchStart: number;
    textStart: number;
    starred: boolean;
  }

  const allCandidates: ChoiceCandidate[] = [];
  let cm: RegExpExecArray | null;
  while ((cm = choiceRegex.exec(blockWithoutAns)) !== null) {
    const matchedLetterChar = cm[1] || cm[2] || cm[3] || '';
    const rawLetter = matchedLetterChar.toUpperCase() as 'A' | 'B' | 'C' | 'D';
    if (!['A', 'B', 'C', 'D'].includes(rawLetter)) continue;
    // Skip lowercase single-letter mid-sentence false positives (e.g., "a.m." or "a-b")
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
      choices[cp.letter] = rawOpt
        .replace(/\*+$/, '')
        .replace(/[ \t]+/g, ' ')
        .replace(/\s*\n\s*/g, ' ')
        .trim();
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

const HEADER_SKIP_REGEX =
  /^(republic of the philippines|department of education|region\s+[ivx0-9]|division of|schools division|barobo national high school|name\s*[:_]|grade\s*(?:&|and)?\s*section\s*[:_]|section\s*[:_]|score\s*[:_]|date\s*[:_]|teacher\s*[:_]|subject\s*[:_]|directions?\s*[:.\-]|general\s+directions?\s*[:.\-]|instructions?\s*[:.\-]|periodical|quarterly\s+exam|summative\s+test|first\s+quarter|second\s+quarter|third\s+quarter|fourth\s+quarter|term\s+[123]|s\.?y\.?\s*\d{4}|page\s+\d+(?:\s+of\s+\d+)?$)/i;

/**
 * Fallback parser when a questionnaire has A./B./C./D. choice blocks
 * without explicit 1., 2., 3. item numbers (common in unnumbered Word/PDF/Google Docs exports).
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
    const stem = pendingStemLines
      .join(' ')
      .replace(/^[_•▪●◦–\-*\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    const hasChoices = Boolean(currentChoices.A && currentChoices.B);
    if (stem.length >= 4 && hasChoices) {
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
        rawSourceSnippet: `${itemNum}. ${stem}\nA. ${currentChoices.A || ''}\nB. ${currentChoices.B || ''}\nC. ${currentChoices.C || ''}\nD. ${currentChoices.D || ''}`.slice(
          0,
          600
        ),
      });
    }
    pendingStemLines = [];
    currentChoices = {};
    currentAnswer = undefined;
    collectingChoices = false;
  };

  const singleChoiceLineRegex =
    /^(?:\*?\s*)?(?:\(([A-Da-d])\)|\[([A-Da-d])\]|([A-Da-d])\s*[.):-])\s*(.+)$/;
  const inlineAnswerRegex = /^(?:Answer|Ans|Correct\s*Answer|Key)\s*[:\-]\s*([A-D])\b/i;

  for (const line of lines) {
    const ansMatch = line.match(inlineAnswerRegex);
    if (ansMatch && collectingChoices) {
      currentAnswer = ansMatch[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
      continue;
    }

    // Check if line contains multiple inline choices like "A. foo   B. bar   C. baz   D. qux"
    if (/(?:^|\s)[Aa]\s*[.)]\s*.+\s+[Bb]\s*[.)]\s*/.test(line)) {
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
      const letter = (cm[1] || cm[2] || cm[3]).toUpperCase() as 'A' | 'B' | 'C' | 'D';
      if (letter === 'A' && collectingChoices && currentChoices.A) {
        flushQuestion();
      }
      const val = cm[4].trim();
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
    if (pendingStemLines.length === 0 && HEADER_SKIP_REGEX.test(line)) {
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
 * Universal verbatim fallback parser for questionnaires without standard 1., 2., 3. / A-D markers
 * (e.g., bullet lists, Roman numerals, blank-line-separated prompts, Identification, True/False,
 * Fill-in-the-blank, Short Answer, Essay, or spreadsheet/table rows).
 * Preserves the exact original content verbatim so valid uploads are always accepted.
 */
function parseUnnumberedBlocksVerbatim(
  mainBody: string,
  answerKeyMap: Map<number, 'A' | 'B' | 'C' | 'D'>,
  itemCompetencyMap: Map<number, string>
): ExamQuestion[] {
  const normalized = mainBody.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const isSubstantiveLine = (line: string): boolean => {
    const clean = line.replace(/^[_•▪●◦–\-*\s]+/, '').trim();
    if (clean.length < 4) return false;
    if (/^[_\-=*#.\s]+$/.test(clean)) return false;
    return !HEADER_SKIP_REGEX.test(clean);
  };

  // Strategy A: Split by blank lines into multi-line blocks (preserves multi-line items & choices)
  const rawParagraphBlocks = normalized
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  let candidateBlocks: string[] = [];

  if (rawParagraphBlocks.length >= 2) {
    candidateBlocks = rawParagraphBlocks.filter((block) => {
      const firstLine = block.split('\n')[0]?.trim() || '';
      return isSubstantiveLine(firstLine) || block.includes('\n');
    });
  }

  // Strategy B: Split by bullet symbols, Roman numerals, or individual non-header lines
  if (candidateBlocks.length === 0) {
    const lines = normalized
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    const substantiveLines = lines.filter(isSubstantiveLine);
    if (substantiveLines.length > 0) {
      candidateBlocks = substantiveLines;
    } else if (lines.length > 0) {
      // Ultimate acceptance: keep original uploaded content verbatim as item(s)
      candidateBlocks = [lines.join('\n')];
    }
  }

  const questions: ExamQuestion[] = [];
  for (let i = 0; i < candidateBlocks.length && questions.length < 250; i++) {
    const rawBlock = candidateBlocks[i];
    // Strip only leading decorative bullet / Roman numeral marker while keeping exact wording
    const cleanedBlock = rawBlock
      .replace(/^(?:[•▪●◦]|[-*]\s+|(?=[IVX]{1,4}[.)]\s+)[IVX]{1,4}[.)]\s+)/i, '')
      .trim();
    if (!cleanedBlock) continue;

    // Extract inline Answer: X if present
    let inlineAns: 'A' | 'B' | 'C' | 'D' | undefined;
    const ansMatch = cleanedBlock.match(
      /(?:^|\n|\s)(?:Answer|Ans|Correct\s*Answer|Key)\s*[:\-]\s*([A-D])\b/i
    );
    if (ansMatch) {
      inlineAns = ansMatch[1].toUpperCase() as 'A' | 'B' | 'C' | 'D';
    }
    const blockWithoutAns = cleanedBlock
      .replace(/(?:^|\n|\s)(?:Answer|Ans|Correct\s*Answer|Key)\s*[:\-]\s*[A-D][^\n]*/gi, '')
      .trim();

    // Support tab-separated spreadsheet/table rows: [No?, Question, A, B, C, D, Ans?]
    const tabCols = blockWithoutAns
      .split('\t')
      .map((c) => c.trim())
      .filter(Boolean);

    let questionText = '';
    let choices: { A: string; B: string; C: string; D: string } = {
      A: '',
      B: '',
      C: '',
      D: '',
    };
    let starredAnswer: 'A' | 'B' | 'C' | 'D' | undefined;

    if (tabCols.length >= 3 && !blockWithoutAns.includes('\n')) {
      const startsWithNum = /^\d{1,3}[.)]?$/.test(tabCols[0]);
      const offset = startsWithNum ? 1 : 0;
      questionText = preserveVerbatimMultiline(tabCols[offset] || blockWithoutAns);
      choices = {
        A: tabCols[offset + 1] || '',
        B: tabCols[offset + 2] || '',
        C: tabCols[offset + 3] || '',
        D: tabCols[offset + 4] || '',
      };
      const maybeAns = (tabCols[offset + 5] || '').trim().toUpperCase();
      if (['A', 'B', 'C', 'D'].includes(maybeAns) && !inlineAns) {
        inlineAns = maybeAns as 'A' | 'B' | 'C' | 'D';
      }
    } else {
      const extracted = extractChoicesFromBlock(blockWithoutAns);
      questionText = extracted.questionText || preserveVerbatimMultiline(blockWithoutAns);
      choices = extracted.choices;
      starredAnswer = extracted.starredAnswer;
    }

    if (!questionText) continue;
    const itemNum = questions.length + 1;
    const detectedAnswer = inlineAns || starredAnswer || answerKeyMap.get(itemNum);
    questions.push({
      id: `q-local-${Date.now()}-${questions.length}`,
      itemNumber: itemNum,
      originalQuestionNumber: itemNum,
      questionText,
      choices,
      correctAnswer: detectedAnswer || 'A',
      answerVerified: Boolean(detectedAnswer),
      verificationStatus: detectedAnswer ? 'approved' : 'needs_review',
      competency: itemCompetencyMap.get(itemNum) || '',
      rawSourceSnippet: rawBlock.slice(0, 600),
    });
  }

  return questions;
}

export interface IntegratedDocumentSections {
  tosText: string;
  questionnaireText: string;
  answerKeyText: string;
  hasTosSection: boolean;
  hasQuestionnaireSection: boolean;
  hasAnswerKeySection: boolean;
}

const TOS_SECTION_HEADER_RE =
  /^\s*(?:(?:PART|SECTION|ANNEX|APPENDIX)\s+[A-Z0-9IVX]+\s*[:.\-–—]\s*)?(?:TABLE\s+OF\s+SPECIFICATIONS?(?:\s*\(?\s*T\.?O\.?S\.?\s*\)?)?|T\.O\.S\.|BLUEPRINT\s+OF\s+TEST|TEST\s+SPECIFICATIONS?)\b/i;

const TOS_TABLE_HEADER_LINE_RE =
  /(?:learning\s+competenc|most\s+essential\s+learning|melc|competency\s+code).*(?:item\s+placement|no\.?\s*of\s*items?|remember|understand|weight|%)/i;

const ANSWER_KEY_HEADER_RE =
  /^\s*(?:(?:PART|SECTION|ANNEX|APPENDIX)\s+[A-Z0-9IVX]+\s*[:.\-–—]\s*)?(?:ANSWER\s*KEYS?|KEY\s*TO\s*CORRECTIONS?|CORRECTION\s*KEY|SCORING\s*KEY|ANSWERS)\s*[:.\-–—]?\s*$/i;

const QUESTIONNAIRE_SECTION_HEADER_RE =
  /^\s*(?:(?:TEST\s+QUESTIONNAIRE|QUESTIONNAIRE|PERIODICAL\s+(?:EXAM(?:INATION)?|TEST)|QUARTERLY\s+(?:EXAM(?:INATION)?|TEST)|SUMMATIVE\s+(?:EXAM(?:INATION)?|TEST)|DIAGNOSTIC\s+(?:EXAM(?:INATION)?|TEST)|LONG\s+QUIZ|ACHIEVEMENT\s+TEST|GENERAL\s+DIRECTIONS?|DIRECTIONS?\s*[:.\-]|INSTRUCTIONS?\s*[:.\-]|PART\s*I\b|TEST\s*I\b|I\.\s*(?:MULTIPLE\s+CHOICE|TRUE\s+OR\s+FALSE|IDENTIFICATION|MATCHING|DIRECTIONS?)))/i;

const CHOICE_LINE_PROBE_RE =
  /^\s*(?:\*?\s*)?(?:\([A-Da-d]\)|\[[A-Da-d]\]|[A-Da-d]\s*[.)])\s+\S/;

const ANSWER_KEY_LINE_PROBE_RE =
  /^\s*(?:(?:\(?\d{1,3}\)?\s*(?:[.):\-]\s*|\s+)(?:[A-Da-d]|True|False)\b)[\s,;|\t]*)+$/i;

/**
 * Splits an integrated DepEd exam document (containing any combination of
 * Table of Specifications (TOS), Test Questionnaire, and Answer Key in any order)
 * into cleanly isolated sections so each uploader extracts ONLY what belongs to it.
 */
export function splitIntegratedExamDocument(rawText: string): IntegratedDocumentSections {
  const normalized = (rawText || '').replace(/\r\n/g, '\n');
  if (!normalized.trim()) {
    return {
      tosText: '',
      questionnaireText: '',
      answerKeyText: '',
      hasTosSection: false,
      hasQuestionnaireSection: false,
      hasAnswerKeySection: false,
    };
  }

  const lines = normalized.split('\n');

  type SectionMode = 'unknown' | 'tos' | 'questionnaire' | 'answer_key';
  let mode: SectionMode = 'unknown';

  const tosLines: string[] = [];
  const questionnaireLines: string[] = [];
  const answerKeyLines: string[] = [];
  const unknownLines: string[] = [];

  let sawTosHeader = false;
  let sawQuestionnaireHeader = false;
  let sawAnswerKeyHeader = false;

  const looksLikeNumberedQuestionStart = (line: string): boolean =>
    /^\s*(?:_{2,}\s*|\[\s*\]\s*|\(\s*\)\s*)?(?:(?:Q(?:uestion)?|Item|No\.?)\s*#?\s*)?(?:\(\d{1,3}\)|\[\d{1,3}\]|\d{1,3}\s*[.):\-])\s+\S/i.test(
      line
    );

  const looksLikeTosTableRow = (line: string): boolean =>
    /\t/.test(line) && (/\d+%/.test(line) || /\t\d{1,3}\s*[-–—]\s*\d{1,3}\s*$/.test(line));

  const looksLikeChoiceAhead = (idx: number): boolean => {
    for (let j = idx + 1; j < Math.min(lines.length, idx + 8); j++) {
      const probe = lines[j].trim();
      if (!probe) continue;
      if (CHOICE_LINE_PROBE_RE.test(probe)) return true;
      if (/\bA\s*[.)]\s+\S+.*\bB\s*[.)]\s+\S+/.test(probe)) return true;
      // Stop scanning if another numbered item, Total row, or major section header intervenes
      if (
        looksLikeNumberedQuestionStart(probe) ||
        QUESTIONNAIRE_SECTION_HEADER_RE.test(probe) ||
        TOS_SECTION_HEADER_RE.test(probe) ||
        ANSWER_KEY_HEADER_RE.test(probe) ||
        /^total\b/i.test(probe)
      ) {
        return false;
      }
    }
    return false;
  };

  const looksLikeAnswerKeyAhead = (idx: number): boolean => {
    let hits = 0;
    for (let j = idx + 1; j < Math.min(lines.length, idx + 8); j++) {
      const probe = lines[j].trim();
      if (!probe) continue;
      if (ANSWER_KEY_LINE_PROBE_RE.test(probe)) hits++;
    }
    return hits >= 1;
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Detect explicit TOS section start
    if (
      trimmed &&
      (TOS_SECTION_HEADER_RE.test(trimmed) ||
        (mode !== 'tos' && TOS_TABLE_HEADER_LINE_RE.test(trimmed)))
    ) {
      mode = 'tos';
      sawTosHeader = true;
      tosLines.push(rawLine);
      continue;
    }

    // Detect explicit Answer Key section start
    if (
      trimmed &&
      ANSWER_KEY_HEADER_RE.test(trimmed) &&
      trimmed.length <= 70 &&
      (looksLikeAnswerKeyAhead(i) || i > Math.floor(lines.length * 0.25))
    ) {
      mode = 'answer_key';
      sawAnswerKeyHeader = true;
      answerKeyLines.push(rawLine);
      continue;
    }

    // Detect transition from TOS or Answer Key back into Test Questionnaire
    if (trimmed && mode !== 'questionnaire') {
      const isExplicitQHeader =
        QUESTIONNAIRE_SECTION_HEADER_RE.test(trimmed) &&
        !TOS_SECTION_HEADER_RE.test(trimmed) &&
        !TOS_TABLE_HEADER_LINE_RE.test(trimmed);

      const isQuestionWithChoices =
        looksLikeNumberedQuestionStart(trimmed) &&
        !looksLikeTosTableRow(trimmed) &&
        !ANSWER_KEY_LINE_PROBE_RE.test(trimmed) &&
        (looksLikeChoiceAhead(i) ||
          /\bA\s*[.)]\s+\S+.*\bB\s*[.)]\s+\S+/.test(trimmed));

      if (isExplicitQHeader || isQuestionWithChoices) {
        // Avoid premature switch on exam title printed inside the TOS cover block (e.g., "TABLE OF SPECIFICATIONS / FIRST QUARTER EXAMINATION")
        if (
          mode === 'tos' &&
          isExplicitQHeader &&
          !isQuestionWithChoices &&
          !/^(?:directions?|general\s+directions?|instructions?|part\s*i\b|test\s*i\b|test\s+questionnaire|questionnaire)/i.test(
            trimmed
          ) &&
          tosLines.filter((l) => l.trim().length > 0).length <= 6
        ) {
          tosLines.push(rawLine);
          continue;
        }
        mode = 'questionnaire';
        sawQuestionnaireHeader = true;
        questionnaireLines.push(rawLine);
        continue;
      }
    }

    if (mode === 'tos') {
      tosLines.push(rawLine);
    } else if (mode === 'answer_key') {
      answerKeyLines.push(rawLine);
    } else if (mode === 'questionnaire') {
      questionnaireLines.push(rawLine);
    } else {
      unknownLines.push(rawLine);
    }
  }

  // If unknown header lines appeared before Questionnaire started (e.g., school header + title),
  // prepend them to questionnaireText unless there was no questionnaire section at all.
  const combinedQuestionnaire =
    sawQuestionnaireHeader || (!sawTosHeader && !sawAnswerKeyHeader)
      ? [...unknownLines, ...questionnaireLines].join('\n').trim()
      : unknownLines.join('\n').trim();

  return {
    tosText: tosLines.join('\n').trim(),
    questionnaireText: combinedQuestionnaire,
    answerKeyText: answerKeyLines.join('\n').trim(),
    hasTosSection: sawTosHeader && tosLines.join('').trim().length > 0,
    hasQuestionnaireSection:
      sawQuestionnaireHeader || (!sawTosHeader && combinedQuestionnaire.length > 0),
    hasAnswerKeySection: sawAnswerKeyHeader && answerKeyLines.join('').trim().length > 0,
  };
}

/**
 * Extracts item-number -> answer-letter mappings from an Answer Key block or section.
 * Supports single-column, multi-column ("1. A  26. C"), tab-separated tables,
 * dash/colon formats ("1-A", "1: B"), and True/False keys ("1. True" -> A, "2. False" -> B).
 */
export function extractAnswerKeyMap(keyBlock: string): Map<number, 'A' | 'B' | 'C' | 'D'> {
  const answerKeyMap = new Map<number, 'A' | 'B' | 'C' | 'D'>();
  if (!keyBlock || !keyBlock.trim()) return answerKeyMap;

  // Match "1. A", "1) B", "(1) C", "[1] D", "1 - A", "1: B", "1\tA", "1 A", "1.A"
  const letterRegex =
    /(?:^|[\s,;|(\[])(?:\(?(\d{1,3})\)?\s*(?:[.):\-–—]\s*|\t+|\s+))([A-D])(?=$|[\s,;|)\].])/gi;
  let m: RegExpExecArray | null;
  while ((m = letterRegex.exec(keyBlock)) !== null) {
    const num = parseInt(m[1], 10);
    const ans = m[2].toUpperCase() as 'A' | 'B' | 'C' | 'D';
    if (num >= 1 && num <= 250) {
      answerKeyMap.set(num, ans);
    }
  }

  // Also support True/False answer keys if no A-D letters were matched for an item
  const tfRegex = /(?:^|[\s,;|])(\d{1,3})\s*(?:[.):\-–—]\s*|\t+|\s+)(TRUE|FALSE)\b/gi;
  while ((m = tfRegex.exec(keyBlock)) !== null) {
    const num = parseInt(m[1], 10);
    if (num >= 1 && num <= 250 && !answerKeyMap.has(num)) {
      answerKeyMap.set(num, m[2].toUpperCase() === 'TRUE' ? 'A' : 'B');
    }
  }

  return answerKeyMap;
}

export interface ParseQuestionnaireOptions {
  /**
   * When true (default), accepts unnumbered / bulleted / non-multiple-choice questionnaires
   * verbatim so teachers never hit a false "No numbered questions detected" rejection.
   * Pass false on initial PDF/DOCX probes so scanned/image-embedded files can trigger OCR first.
   */
  allowUnnumberedFallback?: boolean;
}

/**
 * Deterministic fast parser for Test Questionnaire text (.docx, .pdf, .txt, .md, Google Docs).
 * Automatically isolates the Questionnaire section and applies any integrated Answer Key,
 * excluding any Table of Specifications (TOS) section so TOS rows never pollute questions.
 */
export function parseQuestionnaireTextLocally(
  rawText: string,
  tosEntries: TOSEntry[] = [],
  options: ParseQuestionnaireOptions = {}
): ExamQuestion[] {
  const { allowUnnumberedFallback = true } = options;
  if (!rawText || !rawText.trim()) return [];

  // 1. Cleanly separate integrated TOS / Questionnaire / Answer Key sections
  const split = splitIntegratedExamDocument(rawText);
  let mainBody = split.questionnaireText || rawText;
  const answerKeyMap = extractAnswerKeyMap(split.answerKeyText);

  // Also check if an inline trailing Answer Key header exists inside mainBody
  const trailingKeyMatch = mainBody.match(
    /(?:^|\n)\s*(?:ANSWER\s*KEYS?|KEY\s*TO\s*CORRECTIONS?|CORRECTION\s*KEY|ANSWERS)\s*:?\s*\n([\s\S]+)$/i
  );
  if (trailingKeyMatch && trailingKeyMatch.index !== undefined) {
    mainBody = mainBody.slice(0, trailingKeyMatch.index).trim();
    const extraKeys = extractAnswerKeyMap(trailingKeyMatch[1]);
    extraKeys.forEach((ans, num) => {
      if (!answerKeyMap.has(num)) answerKeyMap.set(num, ans);
    });
  }

  // If the uploaded document had an embedded TOS and no external TOS was provided,
  // use the embedded TOS purely to tag competencies on the extracted questions
  const effectiveTos =
    tosEntries.length > 0
      ? tosEntries
      : split.hasTosSection
      ? parseTOSTextLocally(split.tosText, { allowFallback: false })
      : [];

  // Build itemNumber -> competency lookup from TOS
  const itemCompetencyMap = new Map<number, string>();
  for (const entry of effectiveTos) {
    const label = entry.competencyCode
      ? `${entry.competencyCode}: ${entry.competency}`
      : entry.competency;
    for (const num of entry.itemNumbers) {
      itemCompetencyMap.set(num, label);
    }
  }

  const runPassesOnText = (bodyText: string, useUnnumberedFallback: boolean): ExamQuestion[] => {
    const normalized = bodyText.replace(/\r\n/g, '\n');
    const startMatches: Array<{ index: number; itemNum: number; headerLen: number }> = [];
    const itemStartRegex =
      /(?:^|\n)[ \t]*(?:_{2,}[ \t]*|\[\s*\][ \t]*|\(\s*\)[ \t]*|[•▪●◦–\-][ \t]*)?(?:(?:Q(?:uestion)?|Item|No\.?)\s*#?\s*)?(?:\((\d{1,3})\)\s*|\[(\d{1,3})\]\s*|(\d{1,3})(?:\s*[.):\-]\s+|\t+|\s*[.)](?=[A-Za-z"'(\u201C\u2018\d])))/gi;
    let sm: RegExpExecArray | null;
    while ((sm = itemStartRegex.exec(normalized)) !== null) {
      const num = parseInt(sm[1] || sm[2] || sm[3], 10);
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
      if (!block || block.length < 2) continue;

      // Skip bare answer-key-only lines like "A" or "B" that accidentally remained
      if (/^[A-D]$/i.test(block)) continue;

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

    if (questions.length > 0) {
      return questions.sort((a, b) => a.itemNumber - b.itemNumber);
    }

    // Tertiary & Ultimate Verbatim Fallback (unnumbered / bulleted / non-multiple-choice documents)
    if (useUnnumberedFallback) {
      return parseUnnumberedBlocksVerbatim(normalized, answerKeyMap, itemCompetencyMap);
    }

    return [];
  };

  const primary = runPassesOnText(mainBody, false);
  if (primary.length > 0) return primary;

  // If the splitter isolated an empty questionnaire section (e.g. non-standard heading),
  // retry on rawText minus the answer key before running unnumbered fallback
  if (mainBody !== rawText) {
    const rawWithoutKey = split.hasAnswerKeySection
      ? rawText.replace(split.answerKeyText, '').trim()
      : rawText;
    const secondary = runPassesOnText(rawWithoutKey, false);
    if (secondary.length > 0) return secondary;
  }

  if (allowUnnumberedFallback) {
    return runPassesOnText(mainBody || rawText, true);
  }

  return [];
}

export interface ParseTOSOptions {
  /**
   * When true (default), guarantees that readable TOS or integrated documents are accepted
   * cleanly without error by deriving item placements from item counts or competency clusters.
   */
  allowFallback?: boolean;
}

/**
 * Deterministic fast parser for Table of Specifications (TOS) text (.docx, .pdf, .txt, .md, Google Docs/Sheets).
 * When given an integrated document (Questionnaire + TOS + Answer Key), automatically isolates
 * and extracts ONLY the TOS section.
 */
export function parseTOSTextLocally(
  rawText: string,
  options: ParseTOSOptions = {}
): TOSEntry[] {
  const { allowFallback = true } = options;
  if (!rawText || !rawText.trim()) return [];

  // 1. Isolate ONLY the TOS section if the uploaded file is an integrated Questionnaire + TOS + Answer Key doc
  const split = splitIntegratedExamDocument(rawText);
  const targetText = split.hasTosSection ? split.tosText : rawText;

  const rawLines = targetText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 2);

  const cognitiveWords = [
    'Remembering',
    'Understanding',
    'Applying',
    'Analyzing',
    'Evaluating',
    'Creating',
  ];

  const codePattern = /\b([A-Z]{1,6}\d{0,2}(?:\/\d{2})?[A-Z]{0,4}-[IVX]{1,4}[a-z]?(?:-[a-z0-9]+)+)\b/;

  const isTosSkipLine = (line: string): boolean =>
    /^(learning\s+competenc|most\s+essential|objectives?|topics?|content\s+standard|performance\s+standard|total\b|grand\s+total|sub-?total|no\.?\s+of|number\s+of|item\s+placement|table\s+of\s+specifications?|t\.o\.s\.|republic of the philippines|department of education|region\s+[ivx0-9]|division of|schools division|barobo national high school|prepared\s+by|checked\s+by|noted\s+by|approved\s+by|cognitive\s+process|remembering\s+understanding|easy\s+average|percentage|weight|days\s+taught|hours\s+taught|s\.?y\.?\s*\d{4}|quarter\s+\d|first\s+quarter|second\s+quarter|third\s+quarter|fourth\s+quarter|answer\s*key|key\s*to\s*correction)/i.test(
      line
    );

  // Skip lines that obviously belong to exam choices or answer keys when scanning non-headed docs
  const isQuestionChoiceOrKeyLine = (line: string): boolean =>
    CHOICE_LINE_PROBE_RE.test(line) ||
    ANSWER_KEY_LINE_PROBE_RE.test(line) ||
    /\bA\s*[.)]\s+\S+.*\bB\s*[.)]\s+\S+/.test(line);

  const entries: TOSEntry[] = [];
  const countBasedCandidates: Array<{
    competencyCode: string;
    competency: string;
    itemCount: number;
    cognitiveLevel: string;
  }> = [];
  const bareCompetencies: Array<{
    competencyCode: string;
    competency: string;
    cognitiveLevel: string;
  }> = [];

  // Merge multi-line wrapped competency descriptions with their following numeric/item-placement line
  const mergedLines: string[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const cur = rawLines[i];
    if (isTosSkipLine(cur) || (!split.hasTosSection && isQuestionChoiceOrKeyLine(cur))) {
      continue;
    }
    const next = rawLines[i + 1];
    const curHasNumbers = /\d/.test(cur);
    const nextIsNumericTail =
      next &&
      !isTosSkipLine(next) &&
      (/^[\d\s%,.\-–—;&()]+$/.test(next) ||
        /^(?:items?\s*#?\s*[:\-]?\s*)?\d{1,3}\s*[-–—,]\s*\d{1,3}/i.test(next));
    if (!curHasNumbers && nextIsNumericTail) {
      mergedLines.push(`${cur}\t${next}`);
      i += 1;
    } else {
      mergedLines.push(cur);
    }
  }

  for (const line of mergedLines) {
    if (line.length <= 4) continue;
    // Skip lines that look like full interrogative test questions when no explicit TOS header existed
    if (!split.hasTosSection && /^\d{1,3}\s*[.)]\s+.+\?$/.test(line)) {
      continue;
    }

    const cells = line
      .split(/\t+|\s*\|\s*/)
      .map((c) => c.trim())
      .filter(Boolean);

    let competency = '';
    let competencyCode = '';
    let itemNumbers: number[] = [];
    let detectedCount = 0;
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
      const isItemPlacementCell = (c: string): boolean => {
        const stripped = c.replace(/^items?\s*#?\s*[:\-]?\s*/i, '').trim();
        return (
          /^\d{1,3}\s*(?:[-–—]|to)\s*\d{1,3}(?:\s*[,;&]\s*\d{1,3}(?:\s*(?:[-–—]|to)\s*\d{1,3})?)*$/i.test(
            stripped
          ) ||
          /^\d{1,3}(?:\s*[,;&]\s*\d{1,3})+$/.test(stripped) ||
          (/^items?\s*#?\s*[:\-]?\s*\d{1,3}$/i.test(c) && /^\d{1,3}$/.test(stripped))
        );
      };
      const isPointsCell = (c: string): boolean =>
        /^\d+(?:\.\d+)?\s*(?:pts?|points?)$/i.test(c);

      const textCells = cells.filter(
        (c) =>
          /[a-zA-Z]{4,}/.test(c) &&
          !cognitiveWords.some((w) => w.toLowerCase() === c.toLowerCase()) &&
          !isItemPlacementCell(c) &&
          !isPointsCell(c)
      );
      competency = textCells.sort((a, b) => b.length - a.length)[0] || '';

      const candidateItemNums = new Set<number>();
      for (const cell of cells) {
        if (cell === competency || cell === competencyCode) continue;
        if (cell.includes('%') || isPointsCell(cell)) continue;
        if (isItemPlacementCell(cell)) {
          const normalizedSpec = cell
            .replace(/^items?\s*#?\s*[:\-]?\s*/i, '')
            .replace(/\bto\b/gi, '-')
            .trim();
          for (const n of expandItemPlacementSpec(normalizedSpec)) {
            candidateItemNums.add(n);
          }
        }
      }

      // Inspect trailing numeric cell(s) after a percentage cell (classic DepEd TOS layout)
      if (candidateItemNums.size === 0) {
        const pctIdx = cells.findIndex((c) => c.includes('%'));
        const tailCells = pctIdx >= 0 ? cells.slice(pctIdx + 1) : cells.slice(-2);
        for (const tc of tailCells) {
          if (/^\d{1,3}\s*(?:[-–—,;&]\s*\d{1,3})+$/.test(tc)) {
            for (const n of expandItemPlacementSpec(tc)) {
              candidateItemNums.add(n);
            }
          }
        }
        // If still no range/list, inspect single-item placement or item count in numeric tail cells
        if (candidateItemNums.size === 0) {
          const singleNums = tailCells
            .map((tc) => (/^\d{1,3}$/.test(tc) ? parseInt(tc, 10) : 0))
            .filter((n) => n > 0 && n <= 200);
          if (singleNums.length >= 2) {
            // Usually [No. of Items, Single Item Placement] or multiple cognitive item numbers
            const lastNum = singleNums[singleNums.length - 1];
            const firstNum = singleNums[0];
            if (firstNum === 1 && lastNum >= 1) {
              candidateItemNums.add(lastNum);
            } else {
              detectedCount = firstNum;
            }
          } else if (singleNums.length === 1) {
            detectedCount = singleNums[0];
          }
        }
      }

      itemNumbers = Array.from(candidateItemNums).sort((a, b) => a - b);
    } else {
      // Space-separated or pipe-delimited row (common in PDF / DOCX text extraction of TOS tables!)
      // Pattern 0: Leading item range format: "Items 1-5 | Remembering | Identify anatomy | 1 pt"
      const leadPipeMatch = line.match(
        /^(?:items?\s*#?\s*)?(\d{1,3}(?:\s*(?:-|–|—|to)\s*\d{1,3})?(?:\s*,\s*\d{1,3}(?:\s*(?:-|–|—|to)\s*\d{1,3})?)*)\s*[:|\-]\s*(.+)$/i
      );
      if (leadPipeMatch && (line.includes('|') || line.includes(';') || /^items?\s/i.test(line))) {
        const parsedLeadNums = expandItemPlacementSpec(leadPipeMatch[1]);
        if (parsedLeadNums.length > 0) {
          itemNumbers = parsedLeadNums;
          const restParts = leadPipeMatch[2]
            .replace(/\b\d+(?:\.\d+)?\s*(?:pts?|points?)\b/gi, '')
            .split(/\s*\|\s*|\s*;\s*/)
            .map((p) => p.trim())
            .filter(Boolean);
          const nonCogParts = restParts.filter(
            (p) => !/^(?:remembering|understanding|applying|analyzing|evaluating|creating)$/i.test(p)
          );
          competency = nonCogParts.join(' — ') || restParts[0] || '';
        }
      }

      if (itemNumbers.length === 0) {
        // Pattern A: Explicit "Items 1-5", "(1-5)", "| 1-5", or trailing range/list like "1-5", "1, 2, 3"
        const itemsMatch =
          line.match(
            /(?:items?\s*#?\s*[:\-]?\s*|\|\s*|\(\s*)(\d{1,3}\s*[-–—]\s*\d{1,3}(?:\s*[,;&]\s*\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)*|\d{1,3}(?:\s*[,;&]\s*\d{1,3})+)\s*\)?/i
          ) ||
          line.match(
            /\s+(\d{1,3}\s*[-–—]\s*\d{1,3}(?:\s*[,;&]\s*\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)*|\d{1,3}(?:\s*,\s*\d{1,3})+)\s*$/
          );
        if (itemsMatch && itemsMatch.index !== undefined) {
          itemNumbers = expandItemPlacementSpec(itemsMatch[1]);
          competency = line
            .slice(0, itemsMatch.index)
            .replace(/(?:\s+\d+(?:\.\d+)?%?){1,6}\s*$/, '')
            .replace(/[|\-:]+$/, '')
            .trim();
        } else {
          // Pattern B: Space-separated DepEd TOS row ending with "Days  Percent%  NoOfItems" (e.g. "Explain cells 4 10% 5")
          const pctCountMatch = line.match(
            /^(.{8,}?)\s+(?:\d+\s+)?\d+(?:\.\d+)?%\s+(\d{1,3})(?:\s+(\d{1,3}(?:\s*[-–—,]\s*\d{1,3})*))?\s*$/
          );
          if (pctCountMatch) {
            competency = pctCountMatch[1].trim();
            const numItems = parseInt(pctCountMatch[2], 10);
            if (pctCountMatch[3]) {
              itemNumbers = expandItemPlacementSpec(pctCountMatch[3]);
            } else if (numItems > 0 && numItems <= 100) {
              detectedCount = numItems;
            }
          } else if (split.hasTosSection && /[a-zA-Z]{6,}/.test(line)) {
            competency = line
              .replace(/^\d{1,2}\s*[.)]\s*/, '')
              .replace(/(?:\s+\d+(?:\.\d+)?%?){1,6}\s*$/, '')
              .trim();
          }
        }
      }
    }

    // Detect optional per-item points (e.g. "2 pts", "1.5 points")
    const ptsMatch = line.match(/\b(\d+(?:\.\d+)?)\s*(?:pts?|points?)\b/i);
    const detectedPoints = ptsMatch ? Number(ptsMatch[1]) : 1;
    const pointsPerItem =
      Number.isFinite(detectedPoints) && detectedPoints > 0 ? detectedPoints : 1;

    // Strip leading row index like "1. " on TOS competencies
    competency = competency
      .replace(/^\d{1,2}\s*[.)]\s+/, '')
      .replace(/\b\d+(?:\.\d+)?\s*(?:pts?|points?)\b/gi, '')
      .trim();
    if (competencyCode && competency.startsWith(competencyCode)) {
      competency = competency.slice(competencyCode.length).replace(/^[\s:\-–—]+/, '').trim();
    }

    if (competency.length >= 5) {
      if (itemNumbers.length > 0) {
        entries.push({
          id: `tos-local-${Date.now()}-${entries.length}`,
          competencyCode,
          competency,
          itemNumbers,
          cognitiveLevel,
          pointsPerItem,
        });
      } else if (detectedCount > 0 && detectedCount <= 100) {
        countBasedCandidates.push({
          competencyCode,
          competency,
          itemCount: detectedCount,
          cognitiveLevel,
        });
      } else if (split.hasTosSection && competency.length >= 10) {
        bareCompetencies.push({
          competencyCode,
          competency,
          cognitiveLevel,
        });
      }
    }
  }

  if (entries.length > 0) {
    return entries;
  }

  // 2. Count-based TOS rows (competencies had "No. of Items" without explicit "1-5" placement) -> sequentially assign 1..N
  if (countBasedCandidates.length > 0) {
    let cursor = 1;
    return countBasedCandidates.map((cand, idx) => {
      const nums: number[] = [];
      for (let k = 0; k < cand.itemCount; k++) {
        nums.push(cursor++);
      }
      return {
        id: `tos-local-${Date.now()}-${idx}`,
        competencyCode: cand.competencyCode || `LC-${idx + 1}`,
        competency: cand.competency,
        itemNumbers: nums,
        cognitiveLevel: cand.cognitiveLevel,
      };
    });
  }

  if (!allowFallback) {
    return [];
  }

  // 3. Fallback A: TOS section listed bare competencies without explicit numbers
  if (bareCompetencies.length > 0) {
    // Check if the integrated document also has questions so we know the total item count to distribute cleanly
    const embeddedQs = split.hasQuestionnaireSection
      ? parseQuestionnaireTextLocally(split.questionnaireText, [], {
          allowUnnumberedFallback: false,
        })
      : [];
    const totalItems = embeddedQs.length > 0 ? embeddedQs.length : bareCompetencies.length * 5;
    const perComp = Math.max(1, Math.floor(totalItems / bareCompetencies.length));
    let cursor = 1;
    return bareCompetencies.slice(0, 40).map((cand, idx) => {
      const isLast = idx === Math.min(bareCompetencies.length, 40) - 1;
      const end = isLast ? Math.max(cursor, totalItems) : Math.min(totalItems, cursor + perComp - 1);
      const nums: number[] = [];
      for (let n = cursor; n <= end; n++) nums.push(n);
      if (nums.length === 0) nums.push(cursor);
      cursor = end + 1;
      return {
        id: `tos-local-${Date.now()}-${idx}`,
        competencyCode: cand.competencyCode || `LC-${idx + 1}`,
        competency: cand.competency,
        itemNumbers: nums,
        cognitiveLevel: cand.cognitiveLevel,
      };
    });
  }

  // 4. Fallback B: Integrated document had a Questionnaire (no formatted TOS table) -> generate TOS clusters ONLY
  const fallbackQuestions = parseQuestionnaireTextLocally(rawText, [], {
    allowUnnumberedFallback: true,
  });
  if (fallbackQuestions.length > 0) {
    return buildTOSEntriesFromQuestions(fallbackQuestions);
  }

  return [];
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
    { competency: string; competencyCode: string; cognitiveLevel: string; pointsPerItem?: number }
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
            pointsPerItem: entry.pointsPerItem,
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
      const resolvedPoints =
        hit.pointsPerItem !== undefined && Number.isFinite(hit.pointsPerItem) && hit.pointsPerItem > 0
          ? hit.pointsPerItem
          : q.points !== undefined && Number.isFinite(q.points) && q.points >= 0
          ? q.points
          : 1;
      return {
        ...q,
        originalQuestionNumber: origNum,
        competency: hit.competency,
        competencyCode: hit.competencyCode || q.competencyCode,
        cognitiveLevel: hit.cognitiveLevel || q.cognitiveLevel,
        points: resolvedPoints,
        tosMatched: true,
      };
    }
    if (tosEntries.length > 0) {
      unmatchedItemNumbers.push(origNum);
    }
    return {
      ...q,
      originalQuestionNumber: origNum,
      points: q.points !== undefined && Number.isFinite(q.points) && q.points >= 0 ? q.points : 1,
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
