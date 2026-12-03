import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileText,
  Link2,
  Loader2,
  Pencil,
  PlayCircle,
  Plus,
  Shuffle,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Department,
  ExamQuestion,
  SHSSubjectCategory,
  SubjectExamPackage,
  TermOption,
  TOSEntry,
} from '../types/assessment';
import {
  downloadQuestionnaireTemplate,
  downloadQuestionnaireTextTemplate,
  downloadTOSTemplate,
  downloadTOSTextTemplate,
  extractSpreadsheetAsText,
  parseItemNumberList,
  parseQuestionnaireSpreadsheetBuffer,
  parseTOSSpreadsheetBuffer,
} from '../utils/excelService';
import {
  formatSubjectDisplayTitle,
  inferDepartmentFromGrade,
} from '../utils/calculations';
import {
  buildTOSEntriesFromQuestions,
  extractDocxTextFromBuffer,
  extractTextFromLocalFile,
  fetchGoogleDocumentDirectlyInBrowser,
  parseQuestionnaireTextLocally,
  parseTOSTextLocally,
  safeParseJsonResponse,
} from '../utils/documentParsers';
import {
  extractPdfTextInBrowser,
  inspectPdfPageCount,
  renderPdfPagesToJpegChunks,
} from '../utils/browserPdfExtractor';
import {
  buildFileCacheKey,
  buildGoogleLinkCacheKey,
  getCachedQuestionnaire,
  getCachedTOS,
  hashArrayBuffer,
  setCachedQuestionnaire,
  setCachedTOS,
} from '../utils/extractionCache';

interface TOSQuestionnaireViewProps {
  initialSubTab?: 'manual' | 'upload';
  subjectHeader: string;
  department: Department;
  gradeLevel: string;
  shsCategory?: SHSSubjectCategory;
  term: TermOption;
  availableSubjects: string[];
  onSelectSubject: (subjectHeader: string) => void;
  examPackage: SubjectExamPackage | undefined;
  onSavePackage: (pkg: SubjectExamPackage) => void;
  onLaunchExamForSubject?: () => void;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

function normalizeGoogleLink(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

interface ExtractionProgress {
  message: string;
  count: number;
}

interface StreamResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  errorText: string;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));

  const runner = async () => {
    while (nextIdx < items.length) {
      const current = nextIdx++;
      results[current] = await worker(items[current], current);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runner()));
  return results;
}

function mergeParallelQuestions(batches: ExamQuestion[][]): ExamQuestion[] {
  const byNumber = new Map<number, ExamQuestion>();
  const seenText = new Set<string>();
  const overflow: ExamQuestion[] = [];

  for (const batch of batches) {
    for (const q of batch) {
      const cleanText = (q.questionText || '').trim();
      if (!cleanText) continue;
      const normKey = cleanText.toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
      const itemNum = Number(q.itemNumber);

      if (Number.isFinite(itemNum) && itemNum > 0) {
        const existing = byNumber.get(itemNum);
        if (!existing || cleanText.length > existing.questionText.length) {
          byNumber.set(itemNum, q);
          seenText.add(normKey);
        }
      } else if (!seenText.has(normKey)) {
        seenText.add(normKey);
        overflow.push(q);
      }
    }
  }

  const ordered = Array.from(byNumber.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, q]) => q);

  let nextNumber =
    ordered.length > 0 ? Math.max(...ordered.map((q) => q.itemNumber)) + 1 : 1;
  for (const extra of overflow) {
    ordered.push({ ...extra, itemNumber: nextNumber++ });
  }

  const stamp = Date.now();
  return ordered.map((q, idx) => ({
    ...q,
    id: `q-par-${stamp}-${idx}`,
  }));
}

function mergeParallelTosEntries(batches: TOSEntry[][]): TOSEntry[] {
  const map = new Map<string, TOSEntry>();
  for (const batch of batches) {
    for (const entry of batch) {
      const comp = (entry.competency || '').trim();
      if (!comp || !Array.isArray(entry.itemNumbers) || entry.itemNumbers.length === 0) continue;
      const key =
        (entry.competencyCode || '').trim().toLowerCase() ||
        comp.toLowerCase().replace(/\s+/g, ' ').slice(0, 96);
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          ...entry,
          itemNumbers: [...entry.itemNumbers],
        });
      } else {
        const mergedNums = Array.from(
          new Set([...existing.itemNumbers, ...entry.itemNumbers])
        ).sort((a, b) => a - b);
        map.set(key, {
          ...existing,
          competencyCode: existing.competencyCode || entry.competencyCode,
          competency:
            entry.competency.length > existing.competency.length
              ? entry.competency
              : existing.competency,
          itemNumbers: mergedNums,
        });
      }
    }
  }

  const stamp = Date.now();
  return Array.from(map.values())
    .sort((a, b) => (a.itemNumbers[0] ?? 9999) - (b.itemNumbers[0] ?? 9999))
    .map((entry, idx) => ({
      ...entry,
      id: `tos-par-${stamp}-${idx}`,
    }));
}

async function extractScannedPdfQuestionsInParallel(params: {
  buffer: ArrayBuffer;
  fileName: string;
  subjectHeader: string;
  tosEntries: TOSEntry[];
  onProgress: (update: ExtractionProgress) => void;
}): Promise<ExamQuestion[] | null> {
  const { buffer, fileName, subjectHeader, tosEntries, onProgress } = params;
  const pageCount = await inspectPdfPageCount(buffer).catch(() => 0);
  if (pageCount <= 2) return null;

  onProgress({
    message: `Preparing ${pageCount} PDF pages for parallel extraction...`,
    count: 0,
  });

  const rendered = await renderPdfPagesToJpegChunks(buffer, {
    pagesPerChunk: 2,
    maxPages: 24,
    maxWidth: 1150,
    quality: 0.78,
    onPageRendered: (done, total) => {
      onProgress({
        message: `Rendering PDF pages (${done}/${total}) for parallel AI scan...`,
        count: 0,
      });
    },
  });

  if (rendered.chunks.length <= 1) return null;

  let completedBatches = 0;
  let runningItemCount = 0;
  const totalBatches = rendered.chunks.length;

  onProgress({
    message: `Running ${totalBatches} parallel AI page batches...`,
    count: 0,
  });

  const batchResults = await runWithConcurrency(rendered.chunks, 3, async (chunk) => {
    const pageRangeLabel =
      chunk.pageStart === chunk.pageEnd
        ? `Page ${chunk.pageStart}`
        : `Pages ${chunk.pageStart}-${chunk.pageEnd}`;

    const res = await fetch('/api/parse-questionnaire', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inlineImages: chunk.images,
        pageRangeLabel,
        fileName,
        subjectHeader,
        tosEntries,
        stream: false,
      }),
    });

    const parsed = await safeParseJsonResponse<{
      questions?: ExamQuestion[];
      error?: string;
    }>(res);

    completedBatches += 1;
    const found = parsed.ok && Array.isArray(parsed.data?.questions) ? parsed.data.questions : [];
    runningItemCount += found.length;
    onProgress({
      message: `Parallel batch ${completedBatches}/${totalBatches} done · ${runningItemCount} questions found...`,
      count: runningItemCount,
    });
    return found;
  });

  const merged = mergeParallelQuestions(batchResults);
  return merged.length > 0 ? merged : null;
}

async function extractScannedPdfTosInParallel(params: {
  buffer: ArrayBuffer;
  fileName: string;
  subjectHeader: string;
  onProgress: (update: ExtractionProgress) => void;
}): Promise<TOSEntry[] | null> {
  const { buffer, fileName, subjectHeader, onProgress } = params;
  const pageCount = await inspectPdfPageCount(buffer).catch(() => 0);
  if (pageCount <= 2) return null;

  onProgress({
    message: `Preparing ${pageCount} TOS pages for parallel scan...`,
    count: 0,
  });

  const rendered = await renderPdfPagesToJpegChunks(buffer, {
    pagesPerChunk: 2,
    maxPages: 16,
    maxWidth: 1150,
    quality: 0.78,
    onPageRendered: (done, total) => {
      onProgress({
        message: `Rendering TOS pages (${done}/${total}) for parallel scan...`,
        count: 0,
      });
    },
  });

  if (rendered.chunks.length <= 1) return null;

  let completedBatches = 0;
  let runningCount = 0;
  const totalBatches = rendered.chunks.length;

  const batchResults = await runWithConcurrency(rendered.chunks, 3, async (chunk) => {
    const pageRangeLabel =
      chunk.pageStart === chunk.pageEnd
        ? `Page ${chunk.pageStart}`
        : `Pages ${chunk.pageStart}-${chunk.pageEnd}`;

    const res = await fetch('/api/parse-tos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inlineImages: chunk.images,
        pageRangeLabel,
        fileName,
        subjectHeader,
        stream: false,
      }),
    });

    const parsed = await safeParseJsonResponse<{
      entries?: TOSEntry[];
      error?: string;
    }>(res);

    completedBatches += 1;
    const found = parsed.ok && Array.isArray(parsed.data?.entries) ? parsed.data.entries : [];
    runningCount += found.length;
    onProgress({
      message: `Parallel TOS batch ${completedBatches}/${totalBatches} done · ${runningCount} competencies found...`,
      count: runningCount,
    });
    return found;
  });

  const merged = mergeParallelTosEntries(batchResults);
  return merged.length > 0 ? merged : null;
}

/**
 * Consumes an SSE (`text/event-stream`) extraction response with real-time progress
 * updates, or transparently falls back to `safeParseJsonResponse` for standard JSON/404 responses.
 */
async function consumeExtractionStream<T extends { error?: string }>(
  res: Response,
  onProgress: (update: ExtractionProgress) => void
): Promise<StreamResult<T>> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('text/event-stream') || !res.body) {
    return safeParseJsonResponse<T>(res);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalData: T | null = null;
  let streamError = '';

  const processEventBlock = (block: string) => {
    const dataLines = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim());
    if (dataLines.length === 0) return;
    const rawJson = dataLines.join('\n');
    try {
      const evt = JSON.parse(rawJson) as Record<string, unknown>;
      const evtType = String(evt.type || '');
      if (evtType === 'status' || evtType === 'progress') {
        onProgress({
          message:
            typeof evt.message === 'string' && evt.message
              ? evt.message
              : 'Extracting document...',
          count: typeof evt.count === 'number' ? evt.count : 0,
        });
      } else if (evtType === 'done') {
        finalData = evt as unknown as T;
      } else if (evtType === 'error') {
        streamError =
          typeof evt.error === 'string' && evt.error
            ? evt.error
            : 'Document extraction failed.';
      }
    } catch {
      // Ignore malformed SSE keep-alive frame
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: !done });
      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx >= 0) {
        const block = buffer.slice(0, sepIdx).trim();
        buffer = buffer.slice(sepIdx + 2);
        if (block) processEventBlock(block);
        sepIdx = buffer.indexOf('\n\n');
      }
    }
    if (done) break;
  }

  if (buffer.trim()) {
    processEventBlock(buffer.trim());
  }

  if (streamError) {
    return { ok: false, status: 400, data: null, errorText: streamError };
  }
  if (finalData) {
    return { ok: true, status: 200, data: finalData, errorText: '' };
  }
  return {
    ok: false,
    status: res.status || 500,
    data: null,
    errorText: 'Extraction stream closed before completing.',
  };
}

export const TOSQuestionnaireView: React.FC<TOSQuestionnaireViewProps> = ({
  initialSubTab = 'manual',
  subjectHeader,
  department,
  gradeLevel,
  shsCategory,
  term,
  availableSubjects,
  onSelectSubject,
  examPackage,
  onSavePackage,
  onLaunchExamForSubject,
}) => {
  const tosInputRef = useRef<HTMLInputElement>(null);
  const qInputRef = useRef<HTMLInputElement>(null);

  const [workspaceMode, setWorkspaceMode] = useState<'manual' | 'upload'>(initialSubTab);

  useEffect(() => {
    setWorkspaceMode(initialSubTab);
  }, [initialSubTab]);

  // Manual Questionnaire Encoding State
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [mQuestionText, setMQuestionText] = useState('');
  const [mChoiceA, setMChoiceA] = useState('');
  const [mChoiceB, setMChoiceB] = useState('');
  const [mChoiceC, setMChoiceC] = useState('');
  const [mChoiceD, setMChoiceD] = useState('');
  const [mCorrectAnswer, setMCorrectAnswer] = useState<'A' | 'B' | 'C' | 'D'>('A');
  const [mCompetency, setMCompetency] = useState('');
  const [manualSuccess, setManualSuccess] = useState<string | null>(null);

  // Upload TOS State
  const [tosSourceMode, setTosSourceMode] = useState<'local' | 'google'>('local');
  const [tosGoogleUrl, setTosGoogleUrl] = useState('');
  const [tosLoading, setTosLoading] = useState(false);
  const [tosProgress, setTosProgress] = useState<ExtractionProgress | null>(null);
  const [tosElapsedSec, setTosElapsedSec] = useState(0);
  const [tosError, setTosError] = useState<string | null>(null);
  const [tosSuccess, setTosSuccess] = useState<string | null>(null);

  // Upload Test Questionnaire State
  const [qSourceMode, setQSourceMode] = useState<'local' | 'google'>('local');
  const [qGoogleUrl, setQGoogleUrl] = useState('');
  const [qLoading, setQLoading] = useState(false);
  const [qProgress, setQProgress] = useState<ExtractionProgress | null>(null);
  const [qElapsedSec, setQElapsedSec] = useState(0);
  const [qError, setQError] = useState<string | null>(null);
  const [qSuccess, setQSuccess] = useState<string | null>(null);
  const [showAnswerKey, setShowAnswerKey] = useState(true);

  useEffect(() => {
    if (!tosLoading) {
      setTosElapsedSec(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setTosElapsedSec((Date.now() - start) / 1000);
    }, 200);
    return () => window.clearInterval(id);
  }, [tosLoading]);

  useEffect(() => {
    if (!qLoading) {
      setQElapsedSec(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setQElapsedSec((Date.now() - start) / 1000);
    }, 200);
    return () => window.clearInterval(id);
  }, [qLoading]);

  // Manual quick-add TOS competency form
  const [newCode, setNewCode] = useState('');
  const [newComp, setNewComp] = useState('');
  const [newItems, setNewItems] = useState('');
  const [newCogLevel] = useState('Understanding');

  const currentTos = examPackage?.tosEntries ?? [];
  const currentQuestions = examPackage?.questions ?? [];
  const [targetItemCountInput, setTargetItemCountInput] = useState<string>(
    String(examPackage?.targetItemCount ?? Math.max(currentQuestions.length, 50))
  );

  useEffect(() => {
    setTargetItemCountInput(
      String(examPackage?.targetItemCount ?? Math.max(currentQuestions.length, 50))
    );
  }, [examPackage?.id, examPackage?.targetItemCount, currentQuestions.length]);

  const effectiveTargetItemCount = Math.max(
    1,
    Number(examPackage?.targetItemCount ?? targetItemCountInput) || 50
  );

  const upsertPackage = (patch: Partial<SubjectExamPackage>) => {
    const subj = subjectHeader.split('-')[0]?.trim() || subjectHeader;
    const pkg: SubjectExamPackage = {
      id: `${subjectHeader}__${term}`,
      subjectHeader,
      subject: subj,
      department: department || inferDepartmentFromGrade(gradeLevel),
      gradeLevel,
      shsCategory,
      term,
      targetItemCount: examPackage?.targetItemCount,
      tosEntries: currentTos,
      tosSourceName: examPackage?.tosSourceName,
      questions: currentQuestions,
      questionnaireSourceName: examPackage?.questionnaireSourceName,
      updatedAt: new Date().toISOString(),
      ...patch,
    };
    onSavePackage(pkg);
  };

  const handleSaveTargetItemCount = (nextCount: number) => {
    const clamped = Math.max(1, Math.min(200, Math.round(nextCount)));
    setTargetItemCountInput(String(clamped));
    upsertPackage({ targetItemCount: clamped });
    setManualSuccess(`Target Test Items set to ${clamped} items for ${subjectHeader} (${term}).`);
  };

  // ==================== MANUAL QUESTION ENCODING ====================
  const resetManualForm = () => {
    setEditingQuestionId(null);
    setMQuestionText('');
    setMChoiceA('');
    setMChoiceB('');
    setMChoiceC('');
    setMChoiceD('');
    setMCorrectAnswer('A');
    setMCompetency('');
  };

  const handleSaveManualQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mQuestionText.trim() || !mChoiceA.trim() || !mChoiceB.trim()) return;

    if (editingQuestionId) {
      const updated = currentQuestions.map((q) =>
        q.id === editingQuestionId
          ? {
              ...q,
              questionText: mQuestionText.trim(),
              choices: {
                A: mChoiceA.trim(),
                B: mChoiceB.trim(),
                C: mChoiceC.trim() || 'Option C',
                D: mChoiceD.trim() || 'Option D',
              },
              correctAnswer: mCorrectAnswer,
              competency: mCompetency.trim(),
            }
          : q
      );
      upsertPackage({
        questions: updated,
        questionnaireSourceName: examPackage?.questionnaireSourceName || 'Manual Encoding',
      });
      setManualSuccess('Updated question while preserving its permanent original item number.');
      resetManualForm();
      return;
    }

    const nextItemNum =
      currentQuestions.length > 0
        ? Math.max(...currentQuestions.map((q) => q.itemNumber)) + 1
        : 1;

    const newQ: ExamQuestion = {
      id: `q-man-${Date.now()}`,
      itemNumber: nextItemNum,
      questionText: mQuestionText.trim(),
      choices: {
        A: mChoiceA.trim(),
        B: mChoiceB.trim(),
        C: mChoiceC.trim() || 'Option C',
        D: mChoiceD.trim() || 'Option D',
      },
      correctAnswer: mCorrectAnswer,
      competency: mCompetency.trim(),
    };

    upsertPackage({
      questions: [...currentQuestions, newQ],
      questionnaireSourceName: examPackage?.questionnaireSourceName || 'Manual Encoding',
    });
    setManualSuccess(`Added Item #${nextItemNum} to ${subjectHeader} (${term}).`);
    resetManualForm();
  };

  const handleStartEditQuestion = (q: ExamQuestion) => {
    setWorkspaceMode('manual');
    setEditingQuestionId(q.id);
    setMQuestionText(q.questionText);
    setMChoiceA(q.choices.A);
    setMChoiceB(q.choices.B);
    setMChoiceC(q.choices.C);
    setMChoiceD(q.choices.D);
    setMCorrectAnswer(q.correctAnswer);
    setMCompetency(q.competency || '');
  };

  const handleDeleteQuestion = (id: string) => {
    const remaining = currentQuestions
      .filter((q) => q.id !== id)
      .map((q, idx) => ({ ...q, itemNumber: idx + 1 }));
    upsertPackage({ questions: remaining });
  };

  // ==================== UPLOAD TOS ====================
  const handleTosLocalFile = async (file: File) => {
    setTosError(null);
    setTosSuccess(null);
    setTosLoading(true);
    setTosProgress({ message: `Reading ${file.name}...`, count: 0 });
    try {
      const lower = file.name.toLowerCase();
      const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';
      const fileBuffer = await file.arrayBuffer();
      const fileHash = await hashArrayBuffer(fileBuffer);
      const cacheKey = buildFileCacheKey('tos', fileHash);

      // 0. Instant cache hit for previously uploaded TOS files (< 5ms)
      const cachedTos = getCachedTOS(cacheKey);
      if (cachedTos && cachedTos.entries.length > 0) {
        upsertPackage({ tosEntries: cachedTos.entries, tosSourceName: file.name });
        setTosSuccess(
          `Loaded ${cachedTos.entries.length} TOS competencies from ${file.name} instantly (cached).`
        );
        return;
      }

      let extractedText = '';

      // 1. Instant browser spreadsheet parser (< 25ms)
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
        const entries = parseTOSSpreadsheetBuffer(fileBuffer);
        if (entries.length > 0) {
          setCachedTOS(cacheKey, entries, file.name);
          upsertPackage({ tosEntries: entries, tosSourceName: file.name });
          setTosSuccess(`Auto-generated ${entries.length} TOS competencies from ${file.name}.`);
          return;
        }
        extractedText = extractSpreadsheetAsText(fileBuffer);
      } else if (isPdf) {
        // 2. Parallel browser-native PDF text extraction via pdfjs-dist
        setTosProgress({ message: 'Extracting text from PDF pages in parallel...', count: 0 });
        extractedText = await extractPdfTextInBrowser(fileBuffer).catch(() => '');
      } else {
        // 3. Instant browser DOCX (with Word auto-numbering) / TXT / MD extractor
        extractedText = await extractTextFromLocalFile(file).catch(() => '');
      }

      if (extractedText) {
        const instantEntries = parseTOSTextLocally(extractedText);
        if (instantEntries.length > 0) {
          setCachedTOS(cacheKey, instantEntries, file.name);
          upsertPackage({ tosEntries: instantEntries, tosSourceName: file.name });
          setTosSuccess(
            `Auto-generated ${instantEntries.length} TOS learning competencies from ${file.name}.`
          );
          return;
        }
      }

      // 4. Parallel 2-page PDF chunked AI extraction for multi-page scanned/complex TOS PDFs
      if (isPdf) {
        const parallelEntries = await extractScannedPdfTosInParallel({
          buffer: fileBuffer,
          fileName: file.name,
          subjectHeader,
          onProgress: (update) => setTosProgress(update),
        }).catch(() => null);

        if (parallelEntries && parallelEntries.length > 0) {
          setCachedTOS(cacheKey, parallelEntries, file.name);
          upsertPackage({ tosEntries: parallelEntries, tosSourceName: file.name });
          setTosSuccess(
            `Auto-generated ${parallelEntries.length} learning competencies from ${file.name} via parallel PDF extraction.`
          );
          return;
        }
      }

      // 5. Fast streaming server-side AI extraction (single/2-page scanned PDFs, Images, or complex layouts)
      setTosProgress({ message: 'Scanning TOS layout with fast AI...', count: 0 });
      const fileBase64 = extractedText ? undefined : await fileToBase64(file);
      const res = await fetch('/api/parse-tos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64,
          textContent: extractedText || undefined,
          mimeType: file.type,
          fileName: file.name,
          subjectHeader,
          stream: true,
        }),
      });
      const parsed = await consumeExtractionStream<{
        entries?: TOSEntry[];
        fileName?: string;
        error?: string;
      }>(res, (update) => setTosProgress(update));

      if (parsed.ok && parsed.data?.entries && parsed.data.entries.length > 0) {
        const resolvedName = parsed.data.fileName || file.name;
        setCachedTOS(cacheKey, parsed.data.entries, resolvedName);
        upsertPackage({
          tosEntries: parsed.data.entries,
          tosSourceName: resolvedName,
        });
        setTosSuccess(
          `Auto-generated ${parsed.data.entries.length} learning competencies from ${file.name}.`
        );
        return;
      }

      throw new Error(
        parsed.status === 404
          ? 'Could not detect TOS rows in that file automatically. Please ensure the TOS table has a Learning Competency column and Item Placement numbers (e.g., 1-5 or 1, 2, 3), or upload it as .xlsx / .docx / text-based .pdf.'
          : parsed.errorText ||
              'No TOS competencies or item placements were detected in that file. Try uploading an Excel (.xlsx), Word (.docx), PDF, or text TOS file.'
      );
    } catch (err) {
      setTosError(err instanceof Error ? err.message : 'Failed to process TOS file.');
    } finally {
      setTosLoading(false);
      setTosProgress(null);
    }
  };

  const handleTosGoogleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = normalizeGoogleLink(tosGoogleUrl);
    if (!cleanUrl) return;
    setTosError(null);
    setTosSuccess(null);
    setTosLoading(true);
    setTosProgress({ message: 'Connecting to Google link...', count: 0 });
    try {
      const googleCacheKey = buildGoogleLinkCacheKey('tos', cleanUrl);
      const cachedGoogleTos = getCachedTOS(googleCacheKey);
      if (cachedGoogleTos && cachedGoogleTos.entries.length > 0) {
        upsertPackage({
          tosEntries: cachedGoogleTos.entries,
          tosSourceName: cachedGoogleTos.sourceName || 'Google Link TOS',
        });
        setTosSuccess(
          `Loaded ${cachedGoogleTos.entries.length} TOS competencies from Google link instantly (cached).`
        );
        setTosGoogleUrl('');
        return;
      }

      const classifyDownloadedBuffer = (
        buffer: ArrayBuffer,
        mimeType: string,
        fileName: string
      ): 'xlsx' | 'docx' | 'pdf' | 'image' | 'text' => {
        const bytes = new Uint8Array(buffer);
        const lowerName = fileName.toLowerCase();
        const lowerMime = mimeType.toLowerCase();
        const isPdf =
          (bytes.length >= 4 &&
            bytes[0] === 0x25 &&
            bytes[1] === 0x50 &&
            bytes[2] === 0x44 &&
            bytes[3] === 0x46) ||
          lowerName.endsWith('.pdf') ||
          lowerMime.includes('pdf');
        if (isPdf) return 'pdf';

        const isZip =
          bytes.length >= 4 &&
          bytes[0] === 0x50 &&
          bytes[1] === 0x4b &&
          bytes[2] === 0x03 &&
          bytes[3] === 0x04;
        if (isZip) {
          const probe = new TextDecoder('latin1').decode(
            bytes.subarray(0, Math.min(bytes.length, 65536))
          );
          if (probe.includes('word/') || lowerName.endsWith('.docx') || lowerMime.includes('wordprocessingml')) {
            return 'docx';
          }
          return 'xlsx';
        }

        const isOle =
          bytes.length >= 4 &&
          bytes[0] === 0xd0 &&
          bytes[1] === 0xcf &&
          bytes[2] === 0x11 &&
          bytes[3] === 0xe0;
        if (isOle || lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls') || lowerMime.includes('spreadsheet') || lowerMime.includes('excel')) {
          return 'xlsx';
        }

        const isPng = bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
        const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
        if (isPng || isJpeg || lowerMime.startsWith('image/')) {
          return 'image';
        }
        return 'text';
      };

      // 1. Fetch Google file via server proxy (zero browser CORS issues, supports Viewer & Editor sharing)
      let downloadedBuffer: ArrayBuffer | null = null;
      let downloadedBase64 = '';
      let downloadedMime = '';
      let downloadedName = 'Google Link TOS';
      let backendAvailable = true;

      setTosProgress({ message: 'Downloading TOS from Google link...', count: 0 });
      try {
        const fetchRes = await fetch('/api/fetch-google-file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            googleUrl: cleanUrl,
            preferFormat: cleanUrl.includes('/spreadsheets/') ? 'excel' : 'raw',
          }),
        });
        const fetchedParsed = await safeParseJsonResponse<{
          fileBase64?: string;
          mimeType?: string;
          fileName?: string;
          error?: string;
        }>(fetchRes);

        if (fetchedParsed.ok && fetchedParsed.data?.fileBase64) {
          downloadedBase64 = fetchedParsed.data.fileBase64;
          downloadedBuffer = base64ToArrayBuffer(fetchedParsed.data.fileBase64);
          downloadedMime = fetchedParsed.data.mimeType || '';
          downloadedName = fetchedParsed.data.fileName || 'Google Link TOS';
        } else if (fetchedParsed.status === 404) {
          backendAvailable = false;
        } else if (fetchedParsed.status === 400 && (fetchedParsed.data?.error || fetchedParsed.errorText)) {
          throw new Error(fetchedParsed.data?.error || fetchedParsed.errorText);
        } else {
          backendAvailable = false;
        }
      } catch (serverErr) {
        if (
          serverErr instanceof Error &&
          /Google|Anyone with the link|Only links|file ID|limit|sign-in|restricted/i.test(
            serverErr.message
          )
        ) {
          throw serverErr;
        }
        backendAvailable = false;
      }

      // 2. Static-host fallback only if backend /api/* is unavailable
      if (!downloadedBuffer && !backendAvailable) {
        setTosProgress({ message: 'Reading public Google file directly...', count: 0 });
        const direct = await fetchGoogleDocumentDirectlyInBrowser(cleanUrl);
        downloadedName = direct.fileName || 'Google Link TOS';
        if (direct.buffer) {
          downloadedBuffer = direct.buffer;
        } else if (direct.text) {
          downloadedBuffer = new TextEncoder().encode(direct.text).buffer;
          downloadedMime = 'text/plain';
        }
      }

      if (!downloadedBuffer) {
        throw new Error(
          'Could not download the file from that Google link. Please verify link sharing is set to "Anyone with the link" (Viewer or Editor).'
        );
      }

      // 3. Fast instant browser parsing (Excel, DOCX, parallel PDF text, CSV, TXT)
      const fileKind = classifyDownloadedBuffer(downloadedBuffer, downloadedMime, downloadedName);
      let entries: TOSEntry[] = [];
      let extractedText = '';

      if (fileKind === 'xlsx') {
        entries = parseTOSSpreadsheetBuffer(downloadedBuffer);
        if (entries.length === 0) {
          extractedText = extractSpreadsheetAsText(downloadedBuffer);
        }
      } else if (fileKind === 'docx') {
        setTosProgress({ message: 'Reading Word TOS document...', count: 0 });
        extractedText = await extractDocxTextFromBuffer(downloadedBuffer).catch(() => '');
      } else if (fileKind === 'pdf') {
        setTosProgress({ message: 'Extracting text from Google PDF pages in parallel...', count: 0 });
        extractedText = await extractPdfTextInBrowser(downloadedBuffer).catch(() => '');
      } else if (fileKind === 'text') {
        extractedText = new TextDecoder('utf-8').decode(new Uint8Array(downloadedBuffer)).trim();
        if (downloadedName.toLowerCase().endsWith('.csv') || downloadedMime.includes('csv')) {
          entries = parseTOSSpreadsheetBuffer(downloadedBuffer);
        }
      }

      if (entries.length === 0 && extractedText) {
        entries = parseTOSTextLocally(extractedText);
      }

      // 4. Parallel 2-page PDF AI scan for scanned/complex Google Drive PDFs
      if (entries.length === 0 && fileKind === 'pdf' && backendAvailable) {
        const parallelEntries = await extractScannedPdfTosInParallel({
          buffer: downloadedBuffer,
          fileName: downloadedName,
          subjectHeader,
          onProgress: (update) => setTosProgress(update),
        }).catch(() => null);
        if (parallelEntries && parallelEntries.length > 0) {
          entries = parallelEntries;
        }
      }

      // 5. Fast streaming server AI extraction for unstructured text / single-page scanned PDFs / images
      if (entries.length === 0 && backendAvailable) {
        setTosProgress({ message: 'Scanning Google TOS layout with fast AI...', count: 0 });
        const res = await fetch('/api/parse-tos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileBase64: extractedText ? undefined : downloadedBase64 || undefined,
            textContent: extractedText || undefined,
            mimeType: downloadedMime || undefined,
            fileName: downloadedName,
            subjectHeader,
            stream: true,
          }),
        });
        const parsed = await consumeExtractionStream<{
          entries?: TOSEntry[];
          fileName?: string;
          error?: string;
        }>(res, (update) => setTosProgress(update));
        if (parsed.ok && parsed.data?.entries && parsed.data.entries.length > 0) {
          entries = parsed.data.entries;
          downloadedName = parsed.data.fileName || downloadedName;
        } else if (parsed.data?.error || parsed.errorText) {
          throw new Error(parsed.data?.error || parsed.errorText);
        }
      }

      if (entries.length === 0) {
        throw new Error(
          'Connected to that Google link, but no TOS competencies and item placement numbers were detected. Please check that the TOS includes Learning Competency and Item Placement columns.'
        );
      }

      setCachedTOS(googleCacheKey, entries, downloadedName);
      upsertPackage({
        tosEntries: entries,
        tosSourceName: downloadedName,
      });
      setTosSuccess(
        `Auto-generated ${entries.length} TOS competencies from Google link.`
      );
      setTosGoogleUrl('');
    } catch (err) {
      setTosError(err instanceof Error ? err.message : 'Failed to import TOS from Google link.');
    } finally {
      setTosLoading(false);
      setTosProgress(null);
    }
  };

  // ==================== UPLOAD TEST QUESTIONNAIRE ====================
  const handleQuestionnaireLocalFile = async (file: File) => {
    setQError(null);
    setQSuccess(null);
    setQLoading(true);
    setQProgress({ message: `Reading ${file.name}...`, count: 0 });
    try {
      const lower = file.name.toLowerCase();
      const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';
      const fileBuffer = await file.arrayBuffer();
      const fileHash = await hashArrayBuffer(fileBuffer);
      const cacheKey = buildFileCacheKey('questionnaire', fileHash);

      let extractedText = '';
      let fallbackQuestions: ExamQuestion[] = [];

      const applyGeneratedQuestions = (
        questions: ExamQuestion[],
        sourceName: string,
        noteSuffix?: string
      ) => {
        setCachedQuestionnaire(cacheKey, questions, sourceName);
        const autoTos =
          currentTos.length === 0
            ? buildTOSEntriesFromQuestions(questions, subjectHeader)
            : currentTos;
        upsertPackage({
          questions,
          questionnaireSourceName: sourceName,
          ...(currentTos.length === 0 && autoTos.length > 0
            ? { tosEntries: autoTos, tosSourceName: `Auto-generated from ${sourceName}` }
            : {}),
        });
        setQSuccess(
          `Auto-generated ${questions.length} exam questions from ${sourceName}${
            currentTos.length === 0 && autoTos.length > 0
              ? ` and ${autoTos.length} TOS competencies`
              : ''
          }${noteSuffix ? ` ${noteSuffix}` : ' (original item sequence preserved for Item Analysis).'}`
        );
      };

      // 0. Instant cache hit for repeated local file uploads (< 5ms)
      const cached = getCachedQuestionnaire(cacheKey);
      if (cached && cached.questions.length > 0) {
        applyGeneratedQuestions(
          cached.questions,
          file.name,
          'instantly from cache (original item sequence preserved).'
        );
        return;
      }

      // 1. Instant browser spreadsheet parser (< 25ms)
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
        const questions = parseQuestionnaireSpreadsheetBuffer(fileBuffer);
        if (questions.length > 0) {
          applyGeneratedQuestions(questions, file.name);
          return;
        }
        extractedText = extractSpreadsheetAsText(fileBuffer);
      } else if (isPdf) {
        // 2. Parallel browser-native PDF text extraction via pdfjs-dist
        setQProgress({ message: 'Extracting text from PDF pages in parallel...', count: 0 });
        extractedText = await extractPdfTextInBrowser(fileBuffer).catch(() => '');
      } else {
        // 3. Instant browser DOCX (with Word auto-numbering) / TXT / MD extractor
        extractedText = await extractTextFromLocalFile(file).catch(() => '');
      }

      // Instant deterministic question generation for DOCX / PDF / TXT / MD / single-column Excel
      if (extractedText) {
        const instantQuestions = parseQuestionnaireTextLocally(extractedText, currentTos);
        fallbackQuestions = instantQuestions;
        const hasRealChoices = instantQuestions.some(
          (q) => q.choices.A !== 'Option A' && q.choices.B !== 'Option B'
        );
        if (instantQuestions.length >= 1 && hasRealChoices) {
          applyGeneratedQuestions(instantQuestions, file.name);
          return;
        }
      }

      // 4. Parallel 2-page PDF chunked AI extraction for multi-page scanned/complex PDFs
      if (isPdf) {
        const parallelQuestions = await extractScannedPdfQuestionsInParallel({
          buffer: fileBuffer,
          fileName: file.name,
          subjectHeader,
          tosEntries: currentTos,
          onProgress: (update) => setQProgress(update),
        }).catch(() => null);

        if (parallelQuestions && parallelQuestions.length > 0) {
          applyGeneratedQuestions(
            parallelQuestions,
            file.name,
            'via parallel PDF extraction (original item sequence preserved).'
          );
          return;
        }
      }

      // 5. Fast streaming server-side AI extraction (single/2-page scanned PDFs, Images, or non-standard layouts)
      setQProgress({ message: 'Scanning document with fast AI...', count: 0 });
      try {
        const fileBase64 = extractedText ? undefined : await fileToBase64(file);
        const res = await fetch('/api/parse-questionnaire', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileBase64,
            textContent: extractedText || undefined,
            mimeType: file.type,
            fileName: file.name,
            subjectHeader,
            tosEntries: currentTos,
            stream: true,
          }),
        });
        const parsed = await consumeExtractionStream<{
          questions?: ExamQuestion[];
          fileName?: string;
          error?: string;
        }>(res, (update) => setQProgress(update));

        if (parsed.ok && parsed.data?.questions && parsed.data.questions.length > 0) {
          applyGeneratedQuestions(
            parsed.data.questions,
            parsed.data.fileName || file.name
          );
          return;
        }

        // If backend returned 404/unavailable but local parser found numbered items, still generate them cleanly!
        if (fallbackQuestions.length > 0) {
          applyGeneratedQuestions(fallbackQuestions, file.name);
          return;
        }

        throw new Error(
          parsed.status === 404
            ? 'Could not detect numbered questions with A–D choices in this file. If it is a scanned image PDF, please upload a text-based PDF, Word (.docx), Excel (.xlsx), or .txt questionnaire.'
            : parsed.errorText ||
                'No exam questions were detected in that file. Try uploading a Word (.docx), Excel (.xlsx), PDF, or text questionnaire with numbered items (1., 2., 3.) and choices (A., B., C., D.).'
        );
      } catch (serverErr) {
        if (fallbackQuestions.length > 0) {
          applyGeneratedQuestions(fallbackQuestions, file.name);
          return;
        }
        throw serverErr;
      }
    } catch (err) {
      setQError(err instanceof Error ? err.message : 'Failed to generate questions from file.');
    } finally {
      setQLoading(false);
      setQProgress(null);
    }
  };

  const handleQuestionnaireGoogleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = normalizeGoogleLink(qGoogleUrl);
    if (!cleanUrl) return;
    setQError(null);
    setQSuccess(null);
    setQLoading(true);
    setQProgress({ message: 'Connecting to Google link...', count: 0 });
    try {
      const googleCacheKey = buildGoogleLinkCacheKey('questionnaire', cleanUrl);

      const applyGoogleQuestions = (
        questions: ExamQuestion[],
        sourceName: string,
        fromCache = false
      ) => {
        setCachedQuestionnaire(googleCacheKey, questions, sourceName);
        const autoTos =
          currentTos.length === 0
            ? buildTOSEntriesFromQuestions(questions, subjectHeader)
            : currentTos;
        upsertPackage({
          questions,
          questionnaireSourceName: sourceName,
          ...(currentTos.length === 0 && autoTos.length > 0
            ? { tosEntries: autoTos, tosSourceName: `Auto-generated from ${sourceName}` }
            : {}),
        });
        setQSuccess(
          `${fromCache ? 'Loaded' : 'Auto-generated'} ${questions.length} exam questions from Google link${
            currentTos.length === 0 && autoTos.length > 0
              ? ` and ${autoTos.length} TOS competencies`
              : ''
          }${fromCache ? ' instantly (cached).' : '.'}`
        );
        setQGoogleUrl('');
      };

      // 0. Instant cache hit for repeated Google links (< 5ms)
      const cachedGoogle = getCachedQuestionnaire(googleCacheKey);
      if (cachedGoogle && cachedGoogle.questions.length > 0) {
        applyGoogleQuestions(
          cachedGoogle.questions,
          cachedGoogle.sourceName || 'Google Link Questionnaire',
          true
        );
        return;
      }

      const classifyDownloadedBuffer = (
        buffer: ArrayBuffer,
        mimeType: string,
        fileName: string
      ): 'xlsx' | 'docx' | 'pdf' | 'image' | 'text' => {
        const bytes = new Uint8Array(buffer);
        const lowerName = fileName.toLowerCase();
        const lowerMime = mimeType.toLowerCase();
        const isPdf =
          (bytes.length >= 4 &&
            bytes[0] === 0x25 &&
            bytes[1] === 0x50 &&
            bytes[2] === 0x44 &&
            bytes[3] === 0x46) ||
          lowerName.endsWith('.pdf') ||
          lowerMime.includes('pdf');
        if (isPdf) return 'pdf';

        const isZip =
          bytes.length >= 4 &&
          bytes[0] === 0x50 &&
          bytes[1] === 0x4b &&
          bytes[2] === 0x03 &&
          bytes[3] === 0x04;
        if (isZip) {
          const probe = new TextDecoder('latin1').decode(
            bytes.subarray(0, Math.min(bytes.length, 65536))
          );
          if (probe.includes('word/') || lowerName.endsWith('.docx') || lowerMime.includes('wordprocessingml')) {
            return 'docx';
          }
          return 'xlsx';
        }

        const isOle =
          bytes.length >= 4 &&
          bytes[0] === 0xd0 &&
          bytes[1] === 0xcf &&
          bytes[2] === 0x11 &&
          bytes[3] === 0xe0;
        if (isOle || lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls') || lowerMime.includes('spreadsheet') || lowerMime.includes('excel')) {
          return 'xlsx';
        }

        const isPng = bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
        const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
        if (isPng || isJpeg || lowerMime.startsWith('image/')) {
          return 'image';
        }
        return 'text';
      };

      // 1. Download file via server proxy (zero browser CORS issues, works for Viewer & Editor sharing)
      let downloadedBuffer: ArrayBuffer | null = null;
      let downloadedBase64 = '';
      let downloadedMime = '';
      let downloadedName = 'Google Link Questionnaire';
      let backendAvailable = true;

      setQProgress({ message: 'Downloading questionnaire from Google link...', count: 0 });
      try {
        const fetchRes = await fetch('/api/fetch-google-file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            googleUrl: cleanUrl,
            preferFormat: cleanUrl.includes('/spreadsheets/') ? 'excel' : 'raw',
          }),
        });
        const fetchedParsed = await safeParseJsonResponse<{
          fileBase64?: string;
          mimeType?: string;
          fileName?: string;
          error?: string;
        }>(fetchRes);

        if (fetchedParsed.ok && fetchedParsed.data?.fileBase64) {
          downloadedBase64 = fetchedParsed.data.fileBase64;
          downloadedBuffer = base64ToArrayBuffer(fetchedParsed.data.fileBase64);
          downloadedMime = fetchedParsed.data.mimeType || '';
          downloadedName = fetchedParsed.data.fileName || 'Google Link Questionnaire';
        } else if (fetchedParsed.status === 404) {
          backendAvailable = false;
        } else if (fetchedParsed.status === 400 && (fetchedParsed.data?.error || fetchedParsed.errorText)) {
          throw new Error(fetchedParsed.data?.error || fetchedParsed.errorText);
        } else {
          backendAvailable = false;
        }
      } catch (serverErr) {
        if (
          serverErr instanceof Error &&
          /Google|Anyone with the link|Only links|file ID|limit|sign-in|restricted/i.test(
            serverErr.message
          )
        ) {
          throw serverErr;
        }
        backendAvailable = false;
      }

      // 2. Static-host fallback only when backend /api/* is unavailable
      if (!downloadedBuffer && !backendAvailable) {
        setQProgress({ message: 'Reading public Google file directly...', count: 0 });
        const direct = await fetchGoogleDocumentDirectlyInBrowser(cleanUrl);
        downloadedName = direct.fileName || 'Google Link Questionnaire';
        if (direct.buffer) {
          downloadedBuffer = direct.buffer;
        } else if (direct.text) {
          downloadedBuffer = new TextEncoder().encode(direct.text).buffer;
          downloadedMime = 'text/plain';
        }
      }

      if (!downloadedBuffer) {
        throw new Error(
          'Could not download the file from that Google link. Please verify link sharing is set to "Anyone with the link" (Viewer or Editor).'
        );
      }

      // 3. Fast instant browser parsing (Excel, DOCX, parallel PDF text, CSV, TXT)
      const fileKind = classifyDownloadedBuffer(downloadedBuffer, downloadedMime, downloadedName);
      let questions: ExamQuestion[] = [];
      let fallbackQuestions: ExamQuestion[] = [];
      let extractedText = '';

      if (fileKind === 'xlsx') {
        questions = parseQuestionnaireSpreadsheetBuffer(downloadedBuffer);
        if (questions.length === 0) {
          extractedText = extractSpreadsheetAsText(downloadedBuffer);
        }
      } else if (fileKind === 'docx') {
        setQProgress({ message: 'Reading Word questionnaire...', count: 0 });
        extractedText = await extractDocxTextFromBuffer(downloadedBuffer).catch(() => '');
      } else if (fileKind === 'pdf') {
        setQProgress({ message: 'Extracting text from Google PDF pages in parallel...', count: 0 });
        extractedText = await extractPdfTextInBrowser(downloadedBuffer).catch(() => '');
      } else if (fileKind === 'text') {
        extractedText = new TextDecoder('utf-8').decode(new Uint8Array(downloadedBuffer)).trim();
        if (downloadedName.toLowerCase().endsWith('.csv') || downloadedMime.includes('csv')) {
          questions = parseQuestionnaireSpreadsheetBuffer(downloadedBuffer);
        }
      }

      if (questions.length === 0 && extractedText) {
        const instantQuestions = parseQuestionnaireTextLocally(extractedText, currentTos);
        fallbackQuestions = instantQuestions;
        const hasRealChoices = instantQuestions.some(
          (q) => q.choices.A !== 'Option A' && q.choices.B !== 'Option B'
        );
        if (instantQuestions.length >= 1 && hasRealChoices) {
          questions = instantQuestions;
        }
      }

      // 4. Parallel 2-page PDF AI scan for scanned/complex Google Drive PDFs
      if (questions.length === 0 && fileKind === 'pdf' && backendAvailable) {
        const parallelQuestions = await extractScannedPdfQuestionsInParallel({
          buffer: downloadedBuffer,
          fileName: downloadedName,
          subjectHeader,
          tosEntries: currentTos,
          onProgress: (update) => setQProgress(update),
        }).catch(() => null);
        if (parallelQuestions && parallelQuestions.length > 0) {
          questions = parallelQuestions;
        }
      }

      // 5. Fast streaming server AI extraction for unstructured text / single-page scanned PDFs / images
      if (questions.length === 0 && backendAvailable) {
        setQProgress({ message: 'Scanning Google questionnaire with fast AI...', count: 0 });
        const res = await fetch('/api/parse-questionnaire', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileBase64: extractedText ? undefined : downloadedBase64 || undefined,
            textContent: extractedText || undefined,
            mimeType: downloadedMime || undefined,
            fileName: downloadedName,
            subjectHeader,
            tosEntries: currentTos,
            stream: true,
          }),
        });
        const parsed = await consumeExtractionStream<{
          questions?: ExamQuestion[];
          fileName?: string;
          error?: string;
        }>(res, (update) => setQProgress(update));

        if (parsed.ok && parsed.data?.questions && parsed.data.questions.length > 0) {
          questions = parsed.data.questions;
          downloadedName = parsed.data.fileName || downloadedName;
        } else if (fallbackQuestions.length > 0) {
          questions = fallbackQuestions;
        } else if (parsed.data?.error || parsed.errorText) {
          throw new Error(parsed.data?.error || parsed.errorText);
        }
      }

      if (questions.length === 0 && fallbackQuestions.length > 0) {
        questions = fallbackQuestions;
      }

      if (questions.length === 0) {
        throw new Error(
          'Connected to that Google link, but no exam questions were detected. Make sure the document contains numbered items (1., 2., 3.) and choices (A., B., C., D.) or a spreadsheet table.'
        );
      }

      applyGoogleQuestions(questions, downloadedName);
    } catch (err) {
      setQError(
        err instanceof Error ? err.message : 'Failed to extract questions from Google link.'
      );
    } finally {
      setQLoading(false);
      setQProgress(null);
    }
  };

  const handleAddManualTos = (e: React.FormEvent) => {
    e.preventDefault();
    const itemNumbers = parseItemNumberList(newItems);
    if (!newComp.trim() || itemNumbers.length === 0) return;
    const entry: TOSEntry = {
      id: `tos-man-${Date.now()}`,
      competencyCode: newCode.trim(),
      competency: newComp.trim(),
      itemNumbers,
      cognitiveLevel: newCogLevel,
    };
    upsertPackage({
      tosEntries: [...currentTos, entry],
      tosSourceName: examPackage?.tosSourceName || 'Manual TOS Entry',
    });
    setNewCode('');
    setNewComp('');
    setNewItems('');
  };

  const handleDeleteTosRow = (id: string) => {
    upsertPackage({
      tosEntries: currentTos.filter((t) => t.id !== id),
    });
  };

  return (
    <div className="space-y-6">
      {/* Header & Subject Selector */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-stone-900 tracking-tight">
            Create &amp; Upload Test Questionnaire + TOS
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500">
            <span className="font-semibold text-[#661224]">
              {formatSubjectDisplayTitle(subjectHeader, department, shsCategory)}
            </span>
            <span aria-hidden="true">·</span>
            <span>{department}</span>
            <span aria-hidden="true">·</span>
            <span>{term}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {availableSubjects.length > 1 && (
            <select
              value={subjectHeader}
              onChange={(e) => onSelectSubject(e.target.value)}
              aria-label="Select subject"
              className="px-3 py-1.5 text-xs font-medium bg-white border border-stone-300 rounded-md text-stone-800 focus:outline-none focus:border-[#661224]"
            >
              {availableSubjects.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
          {onLaunchExamForSubject && currentQuestions.length > 0 && (
            <button
              type="button"
              onClick={onLaunchExamForSubject}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PlayCircle className="w-3.5 h-3.5" />
              Preview / Run Exam ({currentQuestions.length} Items)
            </button>
          )}
        </div>
      </div>

      {/* Original Order vs Randomized Display Architecture Callout */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#FEFAEE] border border-[#E8D5A3] rounded-md text-xs text-[#6B4605]">
        <div className="flex items-center gap-2">
          <Shuffle className="w-4 h-4 text-[#93640C] shrink-0" />
          <span>
            <strong>Original Order vs. Exam Display:</strong> Each encoded or uploaded question keeps its permanent <strong>Original Item #</strong> for <strong>Item Analysis</strong>. During exams, questions display in randomized order per student without affecting Item Analysis.
          </span>
        </div>
      </div>

      {/* Test Item Configuration Menu */}
      <div className="bg-white border border-stone-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xs sm:text-sm font-bold text-[#661224]">
              Test Item Menu — Set Number of Test Items
            </h2>
            <p className="text-[11px] text-stone-500">
              Choose or encode the total number of test items for {subjectHeader} ({term}).
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums font-semibold text-stone-800">
            Encoded:{' '}
            <span className="text-[#661224]">{currentQuestions.length}</span> /{' '}
            <span>{effectiveTargetItemCount}</span> items
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 p-0.5 bg-stone-100 rounded-md border border-stone-200">
            {[10, 20, 30, 40, 50, 60].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleSaveTargetItemCount(preset)}
                className={`px-2.5 py-1 text-xs font-mono font-semibold rounded transition-colors cursor-pointer ${
                  effectiveTargetItemCount === preset
                    ? 'bg-[#661224] text-white'
                    : 'text-stone-700 hover:bg-white'
                }`}
              >
                {preset} Items
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="custom-test-items" className="text-xs font-medium text-stone-600">
              Custom:
            </label>
            <input
              id="custom-test-items"
              type="number"
              min={1}
              max={200}
              value={targetItemCountInput}
              onChange={(e) => setTargetItemCountInput(e.target.value)}
              className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
            />
            <button
              type="button"
              onClick={() => {
                const parsed = parseInt(targetItemCountInput, 10);
                if (!Number.isNaN(parsed) && parsed > 0) {
                  handleSaveTargetItemCount(parsed);
                }
              }}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
            >
              Set Items
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <div className="w-full h-1.5 bg-stone-200 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#661224] transition-all duration-200"
              style={{
                width: `${Math.min(
                  100,
                  Math.round((currentQuestions.length / effectiveTargetItemCount) * 100)
                )}%`,
              }}
            />
          </div>
          <p className="text-[11px] text-stone-500">
            {currentQuestions.length >= effectiveTargetItemCount
              ? `Target reached (${currentQuestions.length} of ${effectiveTargetItemCount} items encoded).`
              : `${effectiveTargetItemCount - currentQuestions.length} item${
                  effectiveTargetItemCount - currentQuestions.length === 1 ? '' : 's'
                } remaining to reach your ${effectiveTargetItemCount}-item target.`}
          </p>
        </div>
      </div>

      {/* Mode Switcher: Manual Encoding vs File/Google Link Upload */}
      <div className="flex flex-col sm:inline-flex sm:flex-row w-full sm:w-auto items-stretch sm:items-center p-1 bg-stone-200/80 rounded-lg gap-1 sm:gap-0">
        <button
          type="button"
          onClick={() => setWorkspaceMode('manual')}
          className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            workspaceMode === 'manual'
              ? 'bg-white text-[#661224] shadow-xs'
              : 'text-stone-600 hover:text-stone-900'
          }`}
        >
          <Pencil className="w-3.5 h-3.5 shrink-0" />
          Create Test Questionnaire (Manual Encoding)
        </button>
        <button
          type="button"
          onClick={() => setWorkspaceMode('upload')}
          className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
            workspaceMode === 'upload'
              ? 'bg-white text-[#661224] shadow-xs'
              : 'text-stone-600 hover:text-stone-900'
          }`}
        >
          <Upload className="w-3.5 h-3.5 shrink-0" />
          Upload Test Questionnaire &amp; TOS (Local / Google Link)
        </button>
      </div>

      {workspaceMode === 'manual' ? (
        /* ==================== MANUAL QUESTIONNAIRE ENCODING ==================== */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveManualQuestion}
            className="xl:col-span-5 bg-white border border-stone-200 rounded-lg overflow-hidden"
          >
            <div className="px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422]">
              <h2 className="text-sm font-bold">
                {editingQuestionId
                  ? 'Edit Encoded Question'
                  : `Encode Question Item #${
                      currentQuestions.length > 0
                        ? Math.max(...currentQuestions.map((q) => q.itemNumber)) + 1
                        : 1
                    }`}
              </h2>
              <p className="text-[11px] text-rose-100 mt-0.5">
                Permanent item order is saved automatically for TOS-based Item Analysis.
              </p>
            </div>

            <div className="p-5 space-y-3.5">
              {manualSuccess && (
                <div className="flex items-center gap-2 p-2.5 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{manualSuccess}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Question Text *
                </label>
                <textarea
                  required
                  rows={3}
                  value={mQuestionText}
                  onChange={(e) => setMQuestionText(e.target.value)}
                  placeholder="Type the examination question here..."
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">Choice A *</label>
                  <input
                    type="text"
                    required
                    value={mChoiceA}
                    onChange={(e) => setMChoiceA(e.target.value)}
                    placeholder="Option A"
                    className="w-full px-2.5 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">Choice B *</label>
                  <input
                    type="text"
                    required
                    value={mChoiceB}
                    onChange={(e) => setMChoiceB(e.target.value)}
                    placeholder="Option B"
                    className="w-full px-2.5 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">Choice C *</label>
                  <input
                    type="text"
                    required
                    value={mChoiceC}
                    onChange={(e) => setMChoiceC(e.target.value)}
                    placeholder="Option C"
                    className="w-full px-2.5 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600 mb-1">Choice D *</label>
                  <input
                    type="text"
                    required
                    value={mChoiceD}
                    onChange={(e) => setMChoiceD(e.target.value)}
                    placeholder="Option D"
                    className="w-full px-2.5 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Correct Answer *
                  </label>
                  <select
                    value={mCorrectAnswer}
                    onChange={(e) =>
                      setMCorrectAnswer(e.target.value as 'A' | 'B' | 'C' | 'D')
                    }
                    className="w-full px-2.5 py-2 text-xs font-semibold bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                  >
                    <option value="A">Choice A</option>
                    <option value="B">Choice B</option>
                    <option value="C">Choice C</option>
                    <option value="D">Choice D</option>
                  </select>
                </div>
                <div className="sm:col-span-8">
                  <label className="block text-xs font-semibold text-stone-700 mb-1">
                    Linked TOS Competency
                  </label>
                  {currentTos.length > 0 ? (
                    <select
                      value={mCompetency}
                      onChange={(e) => setMCompetency(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                    >
                      <option value="">Select TOS Competency (optional)</option>
                      {currentTos.map((t) => (
                        <option key={t.id} value={t.competency}>
                          {t.competencyCode ? `${t.competencyCode}: ` : ''}
                          {t.competency.slice(0, 68)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={mCompetency}
                      onChange={(e) => setMCompetency(e.target.value)}
                      placeholder="Enter competency description"
                      className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                    />
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                {editingQuestionId && (
                  <button
                    type="button"
                    onClick={resetManualForm}
                    className="px-3 py-2 text-xs font-medium text-stone-600 bg-white border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {editingQuestionId ? 'Update Question' : 'Add Question to Bank'}
                </button>
              </div>
            </div>
          </form>

          {/* Encoded Question Bank (Original Sequence) */}
          <div className="xl:col-span-7 bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-stone-900">
                  Question Bank — Original Order ({currentQuestions.length} Items)
                </h3>
                <p className="text-[11px] text-stone-500">
                  Preserved sequence for Item Analysis · Randomized during student exam sessions
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAnswerKey((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#661224] hover:underline cursor-pointer"
              >
                {showAnswerKey ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    Hide Keys
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    Show Keys
                  </>
                )}
              </button>
            </div>

            <div className="max-h-[540px] overflow-y-auto divide-y divide-stone-200">
              {currentQuestions.length === 0 ? (
                <div className="p-10 text-center text-xs text-stone-500">
                  No questions encoded yet for {subjectHeader}. Use the form on the left or switch to the Upload tab.
                </div>
              ) : (
                currentQuestions.map((q) => (
                  <div key={q.id} className="p-4 space-y-2 hover:bg-[#FDF5F7]/40 transition-colors">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-xs font-semibold text-stone-900">
                        <span className="font-mono text-[#661224] mr-1.5">
                          Item #{q.itemNumber}.
                        </span>
                        {q.questionText}
                      </p>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {showAnswerKey && (
                          <span className="text-[11px] font-mono font-semibold text-emerald-700 mr-1">
                            Key: {q.correctAnswer}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleStartEditQuestion(q)}
                          aria-label={`Edit item ${q.itemNumber}`}
                          className="p-1 text-stone-400 hover:text-[#661224] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteQuestion(q.id)}
                          aria-label={`Delete item ${q.itemNumber}`}
                          className="p-1 text-stone-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-4 text-xs text-stone-700">
                      {(['A', 'B', 'C', 'D'] as const).map((letter) => (
                        <div
                          key={letter}
                          className={`px-2 py-1 rounded ${
                            showAnswerKey && q.correctAnswer === letter
                              ? 'bg-emerald-50 text-emerald-900 font-medium'
                              : 'bg-stone-50'
                          }`}
                        >
                          <span className="font-mono font-semibold mr-1.5">{letter}.</span>
                          {q.choices[letter]}
                        </div>
                      ))}
                    </div>
                    {q.competency && (
                      <p className="pl-4 text-[11px] text-stone-500">
                        TOS Competency: {q.competency}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ==================== UPLOAD TOS & TEST QUESTIONNAIRE (LOCAL / GOOGLE LINK) ==================== */
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
          {/* PANEL 1: TABLE OF SPECIFICATIONS (TOS) */}
          <section className="bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-4 sm:px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <BookOpenCheck className="w-4 h-4 text-[#FBF1D6] shrink-0" />
                  1. Table of Specifications (TOS)
                </h2>
                <p className="text-[11px] text-rose-100 mt-0.5">
                  Basis for per-item Competency Mapping &amp; Item Analysis
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => downloadTOSTemplate(subjectHeader)}
                  title="Download Excel / Google Sheets TOS Template for instant (<1s) generation"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white/15 hover:bg-white/25 text-white rounded transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => downloadTOSTextTemplate(subjectHeader)}
                  title="Download Word / Google Docs compatible TOS Template"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white/10 hover:bg-white/20 text-white rounded transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  Doc (.txt)
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              <div className="inline-flex items-center p-0.5 bg-stone-200/80 rounded-md">
                <button
                  type="button"
                  onClick={() => setTosSourceMode('local')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    tosSourceMode === 'local'
                      ? 'bg-white text-[#661224] shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Local File
                </button>
                <button
                  type="button"
                  onClick={() => setTosSourceMode('google')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    tosSourceMode === 'google'
                      ? 'bg-white text-[#661224] shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Google Link
                </button>
              </div>

              {tosSourceMode === 'local' ? (
                <div
                  onClick={() => !tosLoading && tosInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (tosLoading) return;
                    const f = e.dataTransfer.files?.[0];
                    if (f) handleTosLocalFile(f);
                  }}
                  className="border-2 border-dashed border-stone-300 hover:border-[#661224]/60 rounded-lg p-5 text-center cursor-pointer transition-colors"
                >
                  <input
                    ref={tosInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv,.docx,.doc,.pdf,.txt,.md,image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleTosLocalFile(f);
                      e.target.value = '';
                    }}
                  />
                  {tosLoading ? (
                    <div className="flex flex-col items-center gap-2 text-xs text-[#661224] font-medium">
                      <Loader2 className="w-6 h-6 animate-spin" />
                      <span>{tosProgress?.message || 'Auto-generating TOS competencies...'}</span>
                      <div className="w-full max-w-xs h-1.5 bg-stone-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#661224] transition-all duration-300"
                          style={{
                            width: `${
                              tosProgress && tosProgress.count > 0
                                ? Math.min(95, 20 + tosProgress.count * 8)
                                : Math.min(85, 18 + tosElapsedSec * 12)
                            }%`,
                          }}
                        />
                      </div>
                      <span className="text-[11px] font-mono text-stone-500">
                        {tosElapsedSec.toFixed(1)}s elapsed
                        {tosProgress && tosProgress.count > 0
                          ? ` · ${tosProgress.count} competencies found`
                          : ''}
                      </span>
                    </div>
                  ) : (
                    <>
                      <Upload className="w-6 h-6 text-[#661224] mx-auto" />
                      <p className="mt-2 text-xs font-semibold text-stone-800">
                        Upload Local TOS File (.xlsx, .docx, .pdf, .csv, .txt, or image)
                      </p>
                      <p className="mt-0.5 text-[11px] text-stone-500">
                        {examPackage?.tosSourceName
                          ? `Current TOS: ${examPackage.tosSourceName}`
                          : 'Click to browse or drag & drop — auto-generates instantly'}
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <form onSubmit={handleTosGoogleImport} className="space-y-2.5">
                  <label className="block text-xs font-medium text-stone-700">
                    Paste Google Drive / Docs / Sheets TOS Link
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      required
                      value={tosGoogleUrl}
                      onChange={(e) => setTosGoogleUrl(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/d/... or drive.google.com/..."
                      className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                    />
                    <button
                      type="submit"
                      disabled={tosLoading}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {tosLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                      Import TOS
                    </button>
                  </div>
                  {tosLoading && (
                    <div className="p-2.5 bg-[#FDF5F7] border border-[#661224]/20 rounded-md space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-medium text-[#661224]">
                        <span>{tosProgress?.message || 'Importing TOS from Google link...'}</span>
                        <span className="font-mono">{tosElapsedSec.toFixed(1)}s</span>
                      </div>
                      <div className="w-full h-1.5 bg-stone-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#661224] transition-all duration-300"
                          style={{
                            width: `${
                              tosProgress && tosProgress.count > 0
                                ? Math.min(95, 20 + tosProgress.count * 8)
                                : Math.min(85, 18 + tosElapsedSec * 12)
                            }%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </form>
              )}

              {tosError && (
                <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{tosError}</span>
                </div>
              )}
              {tosSuccess && (
                <div className="flex items-start gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{tosSuccess}</span>
                </div>
              )}

              <div className="border border-stone-200 rounded-md overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#661224] text-white">
                      <th className="px-2.5 py-2 text-left">Code</th>
                      <th className="px-2.5 py-2 text-left">Learning Competency</th>
                      <th className="px-2.5 py-2 text-center">Items</th>
                      <th className="px-2 py-2 text-center w-9"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {currentTos.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-6 text-center text-stone-500">
                          No TOS competencies uploaded yet for {subjectHeader}.
                        </td>
                      </tr>
                    ) : (
                      currentTos.map((entry, idx) => (
                        <tr key={entry.id} className={idx % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white'}>
                          <td className="px-2.5 py-2 font-mono text-[11px] text-[#661224] whitespace-nowrap align-top">
                            {entry.competencyCode || '—'}
                          </td>
                          <td className="px-2.5 py-2 text-stone-800 align-top">
                            {entry.competency}
                          </td>
                          <td className="px-2.5 py-2 text-center font-mono tabular-nums font-semibold text-stone-900 whitespace-nowrap align-top">
                            {entry.itemNumbers.join(', ')}
                          </td>
                          <td className="px-2 py-2 text-center align-top">
                            <button
                              type="button"
                              onClick={() => handleDeleteTosRow(entry.id)}
                              aria-label="Remove TOS row"
                              className="text-stone-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <form
                onSubmit={handleAddManualTos}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2 border-t border-stone-200"
              >
                <input
                  type="text"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="Code (e.g. EN7RC-I)"
                  className="sm:col-span-3 px-2.5 py-1.5 text-xs border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                />
                <input
                  type="text"
                  required
                  value={newComp}
                  onChange={(e) => setNewComp(e.target.value)}
                  placeholder="Learning Competency description"
                  className="sm:col-span-5 px-2.5 py-1.5 text-xs border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                />
                <input
                  type="text"
                  required
                  value={newItems}
                  onChange={(e) => setNewItems(e.target.value)}
                  placeholder="Items (1-3)"
                  className="sm:col-span-2 px-2.5 py-1.5 text-xs font-mono border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                />
                <button
                  type="submit"
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#661224] rounded hover:bg-[#7B162C] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add
                </button>
              </form>
            </div>
          </section>

          {/* PANEL 2: UPLOAD THE TEST QUESTIONNAIRE */}
          <section className="bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-4 sm:px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#FBF1D6] shrink-0" />
                  2. Upload the Test Questionnaire
                </h2>
                <p className="text-[11px] text-rose-100 mt-0.5">
                  Auto-generates interactive questions from local files or Google links
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    downloadQuestionnaireTemplate(subjectHeader, effectiveTargetItemCount)
                  }
                  title="Download Excel / Google Sheets Questionnaire Template for instant (<1s) generation"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white/15 hover:bg-white/25 text-white rounded transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadQuestionnaireTextTemplate(subjectHeader, effectiveTargetItemCount)
                  }
                  title="Download Word / Google Docs compatible Questionnaire Template"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white/10 hover:bg-white/20 text-white rounded transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  Doc (.txt)
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              <div className="inline-flex items-center p-0.5 bg-stone-200/80 rounded-md">
                <button
                  type="button"
                  onClick={() => setQSourceMode('local')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    qSourceMode === 'local'
                      ? 'bg-white text-[#661224] shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Local File
                </button>
                <button
                  type="button"
                  onClick={() => setQSourceMode('google')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    qSourceMode === 'google'
                      ? 'bg-white text-[#661224] shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Google Link
                </button>
              </div>

              {qSourceMode === 'local' ? (
                <div
                  onClick={() => !qLoading && qInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (qLoading) return;
                    const f = e.dataTransfer.files?.[0];
                    if (f) handleQuestionnaireLocalFile(f);
                  }}
                  className="border-2 border-dashed border-stone-300 hover:border-[#661224]/60 rounded-lg p-5 text-center cursor-pointer transition-colors"
                >
                  <input
                    ref={qInputRef}
                    type="file"
                    accept=".pdf,.docx,.doc,.txt,.md,.xlsx,.xls,.csv,image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleQuestionnaireLocalFile(f);
                      e.target.value = '';
                    }}
                  />
                  {qLoading ? (
                    <div className="flex flex-col items-center gap-2 text-xs text-[#661224] font-medium">
                      <Loader2 className="w-6 h-6 animate-spin" />
                      <span>{qProgress?.message || 'Auto-generating exam questions...'}</span>
                      <div className="w-full max-w-xs h-1.5 bg-stone-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#661224] transition-all duration-300"
                          style={{
                            width: `${
                              qProgress && qProgress.count > 0
                                ? Math.min(
                                    96,
                                    Math.round((qProgress.count / effectiveTargetItemCount) * 100)
                                  )
                                : Math.min(85, 16 + qElapsedSec * 10)
                            }%`,
                          }}
                        />
                      </div>
                      <span className="text-[11px] font-mono text-stone-500">
                        {qElapsedSec.toFixed(1)}s elapsed
                        {qProgress && qProgress.count > 0
                          ? ` · ${qProgress.count} items extracted`
                          : ''}
                      </span>
                    </div>
                  ) : (
                    <>
                      <Sparkles className="w-6 h-6 text-[#93640C] mx-auto" />
                      <p className="mt-2 text-xs font-semibold text-stone-800">
                        Upload Test Questionnaire (.docx, .pdf, .txt, .xlsx, or image)
                      </p>
                      <p className="mt-0.5 text-[11px] text-stone-500">
                        {examPackage?.questionnaireSourceName
                          ? `Current Source: ${examPackage.questionnaireSourceName}`
                          : 'Click to browse or drag & drop — auto-generates choices, keys & TOS'}
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <form onSubmit={handleQuestionnaireGoogleImport} className="space-y-2.5">
                  <label className="block text-xs font-medium text-stone-700">
                    Paste Google Docs / Drive / Sheets Test Questionnaire Link
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      required
                      value={qGoogleUrl}
                      onChange={(e) => setQGoogleUrl(e.target.value)}
                      placeholder="https://docs.google.com/document/d/... or drive.google.com/..."
                      className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                    />
                    <button
                      type="submit"
                      disabled={qLoading}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {qLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      Generate Questions
                    </button>
                  </div>
                  {qLoading && (
                    <div className="p-2.5 bg-[#FDF5F7] border border-[#661224]/20 rounded-md space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-medium text-[#661224]">
                        <span>{qProgress?.message || 'Generating questions from Google link...'}</span>
                        <span className="font-mono">{qElapsedSec.toFixed(1)}s</span>
                      </div>
                      <div className="w-full h-1.5 bg-stone-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#661224] transition-all duration-300"
                          style={{
                            width: `${
                              qProgress && qProgress.count > 0
                                ? Math.min(
                                    96,
                                    Math.round((qProgress.count / effectiveTargetItemCount) * 100)
                                  )
                                : Math.min(85, 16 + qElapsedSec * 10)
                            }%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </form>
              )}

              {qError && (
                <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{qError}</span>
                </div>
              )}
              {qSuccess && (
                <div className="flex items-start gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{qSuccess}</span>
                </div>
              )}

              <div className="flex items-center justify-between text-xs text-stone-600 pt-1">
                <span>
                  Loaded Questions: <strong className="font-mono text-[#661224]">{currentQuestions.length}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('manual')}
                  className="text-xs font-medium text-[#661224] hover:underline cursor-pointer"
                >
                  Open in Manual Editor →
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
