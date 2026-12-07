import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  CheckCircle2,
  Cloud,
  Download,
  Eye,
  EyeOff,
  FileText,
  Link2,
  Loader2,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Shuffle,
  Trash2,
  Upload,
  Zap,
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
  alignQuestionsWithTOS,
  extractDocxEmbeddedImages,
  extractDocxTextFromBuffer,
  extractExamHeaderMetadata,
  extractLegacyDocTextFromBuffer,
  extractTextFromLocalFile,
  fetchGoogleDocumentDirectlyInBrowser,
  parseQuestionnaireTextLocally,
  parseTOSTextLocally,
  safeParseJsonResponse,
  splitIntegratedExamDocument,
  validateExtractedQuestions,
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
import {
  downloadGoogleDriveFileViaApi,
  extractGoogleDriveFileId,
  getDriveAuthState,
  type GoogleDriveDownloadResult,
} from '../services/googleDriveService';
import { GoogleDrivePickerPanel } from './GoogleDrivePickerPanel';
import {
  AIQuestionnaireReviewPanel,
  type DuplicateImportMatch,
  type StagedQuestionnaireImport,
} from './AIQuestionnaireReviewPanel';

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
  allExamPackages?: SubjectExamPackage[];
  isCloudConnected?: boolean;
  currentUserName?: string;
  onSavePackage: (pkg: SubjectExamPackage, options?: { silent?: boolean }) => void;
  onLaunchExamForSubject?: () => void;
}

const GENERATION_STAGES = [
  { id: 1, label: 'Reading source document' },
  { id: 2, label: 'Extracting questions' },
  { id: 3, label: 'Extracting TOS' },
  { id: 4, label: 'Matching question numbers' },
  { id: 5, label: 'Validating content' },
  { id: 6, label: 'Generating examination' },
  { id: 7, label: 'Saving to Firestore' },
] as const;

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

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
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

function classifyDocumentBuffer(
  buffer: ArrayBuffer,
  mimeType: string,
  fileName: string
): 'xlsx' | 'docx' | 'doc' | 'pdf' | 'image' | 'text' {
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
    if (
      probe.includes('word/') ||
      lowerName.endsWith('.docx') ||
      lowerMime.includes('wordprocessingml')
    ) {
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
  if (isOle) {
    const oleProbe = new TextDecoder('latin1').decode(
      bytes.subarray(0, Math.min(bytes.length, 131072))
    );
    if (
      lowerName.endsWith('.doc') ||
      lowerMime === 'application/msword' ||
      oleProbe.includes('WordDocument') ||
      oleProbe.includes('W\x00o\x00r\x00d\x00D\x00o\x00c')
    ) {
      return 'doc';
    }
    return 'xlsx';
  }
  if (
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.xls') ||
    lowerMime.includes('spreadsheet') ||
    lowerMime.includes('excel')
  ) {
    return 'xlsx';
  }
  if (lowerName.endsWith('.doc') || lowerMime === 'application/msword') {
    return 'doc';
  }

  const isPng =
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  const isJpeg =
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;
  if (isPng || isJpeg || lowerMime.startsWith('image/')) {
    return 'image';
  }
  return 'text';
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

function hasSubstantiveReadableText(text: string): boolean {
  const trimmed = (text || '').trim();
  if (trimmed.length < 80) return false;
  const words = trimmed.match(/[A-Za-z]{2,}/g);
  return Boolean(words && words.length >= 12);
}

interface ExtractedQuestionnairePayload {
  questions: ExamQuestion[];
  resolvedName: string;
  extractionMode: 'deterministic' | 'ocr_vision' | 'hybrid';
  examTitle: string;
  examInstructions: string;
  rawExtractedText: string;
  sourceFingerprint?: string;
  embeddedTosEntries?: TOSEntry[];
}

interface ExtractedTosPayload {
  entries: TOSEntry[];
  resolvedName: string;
  extractionMode: 'deterministic' | 'ocr_vision';
  sourceFingerprint?: string;
}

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
  allExamPackages = [],
  isCloudConnected = false,
  currentUserName = 'Teacher',
  onSavePackage,
  onLaunchExamForSubject,
}) => {
  const tosInputRef = useRef<HTMLInputElement>(null);
  const qInputRef = useRef<HTMLInputElement>(null);
  const batchQInputRef = useRef<HTMLInputElement>(null);
  const batchTosInputRef = useRef<HTMLInputElement>(null);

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

  // Unified Automated Generation Studio (Questionnaire + Optional TOS together)
  const [batchQFile, setBatchQFile] = useState<File | null>(null);
  const [batchQGoogleUrl, setBatchQGoogleUrl] = useState('');
  const [batchTosFile, setBatchTosFile] = useState<File | null>(null);
  const [batchTosGoogleUrl, setBatchTosGoogleUrl] = useState('');
  const [batchTitleInput, setBatchTitleInput] = useState('');
  const [batchRunning, setBatchRunning] = useState(false);
  const [activeStage, setActiveStage] = useState<number>(0);
  const [stageDetail, setStageDetail] = useState<string>('');
  const [batchElapsedSec, setBatchElapsedSec] = useState(0);
  const [batchError, setBatchError] = useState<string | null>(null);

  // Individual Upload TOS State
  const [tosSourceMode, setTosSourceMode] = useState<'local' | 'google'>('local');
  const [tosGoogleUrl, setTosGoogleUrl] = useState('');
  const [tosLoading, setTosLoading] = useState(false);
  const [tosProgress, setTosProgress] = useState<ExtractionProgress | null>(null);
  const [tosElapsedSec, setTosElapsedSec] = useState(0);
  const [tosError, setTosError] = useState<string | null>(null);
  const [tosSuccess, setTosSuccess] = useState<string | null>(null);

  // Individual Upload Test Questionnaire State
  const [qSourceMode, setQSourceMode] = useState<'local' | 'google'>('local');
  const [qGoogleUrl, setQGoogleUrl] = useState('');
  const [qLoading, setQLoading] = useState(false);
  const [qProgress, setQProgress] = useState<ExtractionProgress | null>(null);
  const [qElapsedSec, setQElapsedSec] = useState(0);
  const [qError, setQError] = useState<string | null>(null);
  const [qSuccess, setQSuccess] = useState<string | null>(null);
  const [showAnswerKey, setShowAnswerKey] = useState(true);
  const [stagedImport, setStagedImport] = useState<StagedQuestionnaireImport | null>(null);

  // Live Preview Cloud Auto-Save (Preview Edits == Live Published automatically)
  const [autoSyncLivePreview, setAutoSyncLivePreview] = useState<boolean>(true);
  const [cloudSyncBadge, setCloudSyncBadge] = useState<'idle' | 'syncing' | 'synced' | 'local'>(
    isCloudConnected ? 'synced' : 'local'
  );
  const autoSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCloudSyncBadge(isCloudConnected ? 'synced' : 'local');
  }, [isCloudConnected]);

  useEffect(() => {
    if (!batchRunning) {
      setBatchElapsedSec(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setBatchElapsedSec((Date.now() - start) / 1000);
    }, 200);
    return () => window.clearInterval(id);
  }, [batchRunning]);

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

  const findDuplicateFingerprintMatch = (fingerprint?: string): DuplicateImportMatch | null => {
    if (!fingerprint) return null;
    const hit = allExamPackages.find(
      (pkg) => pkg.sourceFingerprint && pkg.sourceFingerprint === fingerprint
    );
    if (!hit) return null;
    return {
      subjectHeader: hit.subjectHeader,
      term: hit.term,
      updatedAt: hit.updatedAt,
      questionnaireSourceName: hit.questionnaireSourceName,
    };
  };

  const upsertPackage = (
    patch: Partial<SubjectExamPackage>,
    options?: { silent?: boolean }
  ) => {
    const subj = subjectHeader.split('-')[0]?.trim() || subjectHeader;
    const pkg: SubjectExamPackage = {
      id: `${subjectHeader}__${term}`,
      subjectHeader,
      subject: subj,
      department: department || inferDepartmentFromGrade(gradeLevel),
      gradeLevel,
      shsCategory,
      term,
      examTitle: examPackage?.examTitle,
      examInstructions: examPackage?.examInstructions,
      targetItemCount: examPackage?.targetItemCount,
      tosEntries: currentTos,
      tosSourceName: examPackage?.tosSourceName,
      questions: currentQuestions,
      questionnaireSourceName: examPackage?.questionnaireSourceName,
      sourceFingerprint: examPackage?.sourceFingerprint,
      tosSourceFingerprint: examPackage?.tosSourceFingerprint,
      importMetadata: examPackage?.importMetadata,
      updatedAt: new Date().toISOString(),
      ...patch,
    };
    if (isCloudConnected) {
      setCloudSyncBadge('syncing');
      window.setTimeout(() => setCloudSyncBadge('synced'), 900);
    } else {
      setCloudSyncBadge('local');
    }
    onSavePackage(pkg, options);
  };

  // Debounced Cloud Sync Auto-Save whenever teacher edits an already-published Live Preview
  const scheduleLivePreviewAutoSave = (nextStaged: StagedQuestionnaireImport) => {
    if (!nextStaged.isLiveEditing || !autoSyncLivePreview) return;
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    setCloudSyncBadge('syncing');
    autoSaveTimerRef.current = window.setTimeout(() => {
      const sorted = [...nextStaged.questions].sort(
        (a, b) => (a.originalQuestionNumber ?? a.itemNumber) - (b.originalQuestionNumber ?? b.itemNumber)
      );
      upsertPackage(
        {
          questions: sorted,
          examTitle: nextStaged.examTitle,
          examInstructions: nextStaged.examInstructions,
          targetItemCount: sorted.length > 0 ? sorted.length : examPackage?.targetItemCount,
        },
        { silent: true }
      );
    }, 1200);
  };

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, []);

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
                C: mChoiceC.trim() || '',
                D: mChoiceD.trim() || '',
              },
              correctAnswer: mCorrectAnswer,
              answerVerified: true,
              verificationStatus: 'approved' as const,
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
      originalQuestionNumber: nextItemNum,
      questionText: mQuestionText.trim(),
      choices: {
        A: mChoiceA.trim(),
        B: mChoiceB.trim(),
        C: mChoiceC.trim() || '',
        D: mChoiceD.trim() || '',
      },
      correctAnswer: mCorrectAnswer,
      answerVerified: true,
      verificationStatus: 'approved',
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
      .map((q, idx) => ({ ...q, itemNumber: idx + 1, originalQuestionNumber: idx + 1 }));
    upsertPackage({ questions: remaining });
  };

  // ==================== SHARED GOOGLE LINK DOWNLOADER ====================
  const downloadGoogleLinkBuffer = async (
    rawUrl: string,
    preferExcel: boolean,
    driveAccessToken: string | null,
    onStatus: (msg: string) => void
  ): Promise<{
    buffer: ArrayBuffer;
    fileBase64: string;
    mimeType: string;
    fileName: string;
    backendAvailable: boolean;
    usedDriveApi: boolean;
  }> => {
    const cleanUrl = normalizeGoogleLink(rawUrl);
    let downloadedBuffer: ArrayBuffer | null = null;
    let downloadedBase64 = '';
    let downloadedMime = '';
    let downloadedName = preferExcel ? 'Google_Sheet_TOS' : 'Google_Drive_Document';
    let backendAvailable = true;
    let usedDriveApi = false;

    const fileId = extractGoogleDriveFileId(cleanUrl);
    if (driveAccessToken && fileId) {
      onStatus('Retrieving file through authorized Google Drive API...');
      try {
        const authDl = await downloadGoogleDriveFileViaApi(fileId, driveAccessToken);
        downloadedBuffer = authDl.buffer;
        downloadedBase64 = authDl.fileBase64;
        downloadedMime = authDl.mimeType;
        downloadedName = authDl.fileName;
        usedDriveApi = true;
      } catch {
        // Fall through to server proxy for public links owned by another account
      }
    }

    if (!downloadedBuffer) {
      onStatus('Downloading document from Google link...');
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (driveAccessToken) headers.Authorization = `Bearer ${driveAccessToken}`;
        const fetchRes = await fetch('/api/fetch-google-file', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            googleUrl: cleanUrl,
            preferFormat: preferExcel || cleanUrl.includes('/spreadsheets/') ? 'excel' : 'raw',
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
          downloadedName = fetchedParsed.data.fileName || downloadedName;
        } else if (fetchedParsed.status === 404) {
          backendAvailable = false;
        } else if (
          fetchedParsed.status === 400 &&
          (fetchedParsed.data?.error || fetchedParsed.errorText)
        ) {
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
    }

    if (!downloadedBuffer && !backendAvailable) {
      onStatus('Reading public Google file directly...');
      const direct = await fetchGoogleDocumentDirectlyInBrowser(cleanUrl);
      downloadedName = direct.fileName || downloadedName;
      if (direct.buffer) {
        downloadedBuffer = direct.buffer;
      } else if (direct.text) {
        downloadedBuffer = new TextEncoder().encode(direct.text).buffer;
        downloadedMime = 'text/plain';
      }
    }

    if (!downloadedBuffer) {
      throw new Error(
        'Could not download the file from that Google link. Sign in with Google Drive above for private files, or ensure link sharing is set to "Anyone with the link".'
      );
    }

    return {
      buffer: downloadedBuffer,
      fileBase64: downloadedBase64,
      mimeType: downloadedMime,
      fileName: downloadedName,
      backendAvailable,
      usedDriveApi,
    };
  };

  // ==================== HYBRID TOS EXTRACTOR (INSTANT DETERMINISTIC FIRST -> ONLY TOS SECTION) ====================
  const extractTosBuffer = async (params: {
    buffer: ArrayBuffer;
    fileBase64?: string;
    mimeType: string;
    fileName: string;
    backendAvailable?: boolean;
    onProgress: (p: ExtractionProgress) => void;
  }): Promise<ExtractedTosPayload> => {
    const {
      buffer,
      fileBase64,
      mimeType,
      fileName,
      backendAvailable = true,
      onProgress,
    } = params;

    let resolvedName = fileName || 'Uploaded TOS';
    const fileKind = classifyDocumentBuffer(buffer, mimeType, resolvedName);
    const sourceFingerprint = await hashArrayBuffer(buffer).catch(() => undefined);
    let entries: TOSEntry[] = [];
    let extractedText = '';
    let extractionMode: 'deterministic' | 'ocr_vision' = 'deterministic';

    // 1. Instant deterministic browser extraction (isolates ONLY the TOS from integrated files)
    if (fileKind === 'xlsx') {
      onProgress({ message: 'Reading TOS spreadsheet verbatim...', count: 0 });
      entries = parseTOSSpreadsheetBuffer(buffer);
      if (entries.length === 0) extractedText = extractSpreadsheetAsText(buffer, 'tos');
    } else if (fileKind === 'docx') {
      onProgress({ message: 'Reading Word TOS table verbatim...', count: 0 });
      extractedText = await extractDocxTextFromBuffer(buffer).catch(() => '');
    } else if (fileKind === 'doc') {
      onProgress({ message: 'Reading legacy Word (.doc) TOS locally...', count: 0 });
      extractedText = extractLegacyDocTextFromBuffer(buffer);
    } else if (fileKind === 'pdf') {
      onProgress({ message: 'Reading PDF TOS text...', count: 0 });
      extractedText = await extractPdfTextInBrowser(buffer).catch(() => '');
    } else if (fileKind === 'text') {
      extractedText = new TextDecoder('utf-8').decode(new Uint8Array(buffer)).trim();
      if (resolvedName.toLowerCase().endsWith('.csv') || mimeType.includes('csv')) {
        entries = parseTOSSpreadsheetBuffer(buffer);
      }
    }

    if (entries.length === 0 && extractedText) {
      entries = parseTOSTextLocally(extractedText, { allowFallback: false });
    }

    const hasReadableText = hasSubstantiveReadableText(extractedText);
    let ocrAttempted = false;

    // 2. Truly scanned / image-only PDF -> Fast Verbatim OCR fallback (never runs on text-based PDFs)
    if (entries.length === 0 && fileKind === 'pdf' && !hasReadableText && backendAvailable) {
      ocrAttempted = true;
      try {
        onProgress({
          message: 'Scanned TOS PDF detected — running verbatim OCR...',
          count: 0,
        });
        const rendered = await renderPdfPagesToJpegChunks(buffer, {
          pagesPerChunk: 4,
          maxPages: 6,
          onPageRendered: (done, total) =>
            onProgress({ message: `Rendering scanned TOS page ${done} of ${total}...`, count: 0 }),
        });
        const allImages = rendered.chunks.flatMap((c) => c.images).slice(0, 6);
        const res = await fetch('/api/parse-tos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            inlineImages: allImages,
            fileName: resolvedName,
            subjectHeader,
            stream: true,
          }),
        });
        const parsed = await consumeExtractionStream<{
          entries?: TOSEntry[];
          fileName?: string;
          error?: string;
        }>(res, onProgress);
        if (parsed.ok && parsed.data?.entries && parsed.data.entries.length > 0) {
          entries = parsed.data.entries;
          resolvedName = parsed.data.fileName || resolvedName;
          extractionMode = 'ocr_vision';
        }
      } catch {
        // Fall through to deterministic fallback below
      }
    }

    // 2B. Screenshot-only Word (.docx) with no readable text -> OCR embedded images
    if (entries.length === 0 && fileKind === 'docx' && !hasReadableText && backendAvailable) {
      try {
        const embeddedImages = await extractDocxEmbeddedImages(buffer, 4).catch(() => []);
        if (embeddedImages.length > 0) {
          ocrAttempted = true;
          onProgress({ message: 'Reading embedded TOS image verbatim...', count: 0 });
          const res = await fetch('/api/parse-tos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              inlineImages: embeddedImages.map((img) => ({
                mimeType: img.mimeType,
                data: img.data,
              })),
              fileName: resolvedName,
              subjectHeader,
              stream: false,
            }),
          });
          const parsed = await safeParseJsonResponse<{
            entries?: TOSEntry[];
            fileName?: string;
          }>(res);
          if (parsed.ok && parsed.data?.entries && parsed.data.entries.length > 0) {
            entries = parsed.data.entries;
            resolvedName = parsed.data.fileName || resolvedName;
            extractionMode = 'ocr_vision';
          }
        }
      } catch {
        // Fall through
      }
    }

    // 3. Server-side extraction ONLY for JPG/PNG scans or unreadable files where OCR has not already run
    let serverTosError: string | null = null;
    if (
      entries.length === 0 &&
      !ocrAttempted &&
      backendAvailable &&
      (fileKind === 'image' || !hasReadableText)
    ) {
      try {
        onProgress({
          message:
            fileKind === 'image'
              ? 'Scanned TOS image detected — running verbatim OCR...'
              : 'Reading TOS document verbatim...',
          count: 0,
        });
        const sendBinary = !hasReadableText || fileKind === 'doc' || fileKind === 'image';
        const payloadBase64 = sendBinary
          ? fileBase64 || arrayBufferToBase64(buffer)
          : undefined;
        const res = await fetch('/api/parse-tos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileBase64: payloadBase64,
            textContent: !sendBinary ? extractedText : undefined,
            mimeType: mimeType || undefined,
            fileName: resolvedName,
            subjectHeader,
            stream: true,
          }),
        });
        const parsed = await consumeExtractionStream<{
          entries?: TOSEntry[];
          fileName?: string;
          mode?: string;
          error?: string;
        }>(res, onProgress);
        if (parsed.ok && parsed.data?.entries && parsed.data.entries.length > 0) {
          entries = parsed.data.entries;
          resolvedName = parsed.data.fileName || resolvedName;
          if (parsed.data.mode === 'ocr_vision') extractionMode = 'ocr_vision';
        } else if (parsed.data?.error || parsed.errorText) {
          serverTosError = parsed.data?.error || parsed.errorText || null;
        }
      } catch (err) {
        serverTosError = err instanceof Error ? err.message : null;
      }
    }

    // 4. Instant guaranteed local TOS fallback (extracts ONLY TOS competencies/clusters without error)
    if (entries.length === 0 && fileKind === 'xlsx' && !extractedText.trim()) {
      extractedText = extractSpreadsheetAsText(buffer, 'tos');
    }
    if (entries.length === 0 && extractedText.trim()) {
      entries = parseTOSTextLocally(extractedText, { allowFallback: true });
    }

    if (entries.length === 0) {
      throw new Error(
        serverTosError ||
          'That file appears to be empty or unreadable. Please check that the document contains text or clear scanned pages.'
      );
    }

    return {
      entries,
      resolvedName,
      extractionMode,
      sourceFingerprint,
    };
  };

  // ==================== HYBRID QUESTIONNAIRE EXTRACTOR (INSTANT DETERMINISTIC FIRST -> INTEGRATED-AWARE) ====================
  const extractQuestionnaireBuffer = async (params: {
    buffer: ArrayBuffer;
    fileBase64?: string;
    mimeType: string;
    fileName: string;
    tosForHint: TOSEntry[];
    backendAvailable?: boolean;
    onProgress: (p: ExtractionProgress) => void;
  }): Promise<ExtractedQuestionnairePayload> => {
    const {
      buffer,
      fileBase64,
      mimeType,
      fileName,
      tosForHint,
      backendAvailable = true,
      onProgress,
    } = params;

    let resolvedName = fileName || 'Uploaded Questionnaire';
    const fileKind = classifyDocumentBuffer(buffer, mimeType, resolvedName);
    const sourceFingerprint = await hashArrayBuffer(buffer).catch(() => undefined);
    let questions: ExamQuestion[] = [];
    let embeddedTosEntries: TOSEntry[] | undefined;
    let extractedText = '';
    let extractionMode: 'deterministic' | 'ocr_vision' | 'hybrid' = 'deterministic';
    let examTitle = '';
    let examInstructions = '';

    // 1. Instant deterministic verbatim extraction in browser (< 1 second, zero unnecessary network delay)
    if (fileKind === 'xlsx') {
      onProgress({ message: 'Reading spreadsheet questionnaire verbatim...', count: 0 });
      questions = parseQuestionnaireSpreadsheetBuffer(buffer);
      const xlEmbeddedTos = parseTOSSpreadsheetBuffer(buffer);
      if (xlEmbeddedTos.length > 0) embeddedTosEntries = xlEmbeddedTos;
      if (questions.length === 0) {
        extractedText = extractSpreadsheetAsText(buffer, 'questionnaire');
      }
    } else if (fileKind === 'docx') {
      onProgress({ message: 'Reading Word (.docx) original questions & answer key...', count: 0 });
      extractedText = await extractDocxTextFromBuffer(buffer).catch(() => '');
    } else if (fileKind === 'doc') {
      onProgress({ message: 'Reading legacy Word (.doc) questions locally...', count: 0 });
      extractedText = extractLegacyDocTextFromBuffer(buffer);
    } else if (fileKind === 'pdf') {
      onProgress({ message: 'Reading PDF questionnaire text...', count: 0 });
      extractedText = await extractPdfTextInBrowser(buffer).catch(() => '');
    } else if (fileKind === 'text') {
      extractedText = new TextDecoder('utf-8').decode(new Uint8Array(buffer)).trim();
      if (resolvedName.toLowerCase().endsWith('.csv') || mimeType.includes('csv')) {
        questions = parseQuestionnaireSpreadsheetBuffer(buffer);
      }
    }

    if (extractedText) {
      const split = splitIntegratedExamDocument(extractedText);
      if (split.hasTosSection) {
        const parsedEmbeddedTos = parseTOSTextLocally(split.tosText, { allowFallback: false });
        if (parsedEmbeddedTos.length > 0) {
          embeddedTosEntries = parsedEmbeddedTos;
        }
      }
      const meta = extractExamHeaderMetadata(split.questionnaireText || extractedText);
      examTitle = meta.examTitle;
      examInstructions = meta.examInstructions;
    }

    const effectiveTosHint =
      tosForHint.length > 0 ? tosForHint : embeddedTosEntries || [];

    if (questions.length === 0 && extractedText) {
      questions = parseQuestionnaireTextLocally(extractedText, effectiveTosHint, {
        allowUnnumberedFallback: false,
      });
    }

    const hasReadableText = hasSubstantiveReadableText(extractedText);
    let ocrAttempted = false;

    // 2. Truly scanned / image-only PDF (no substantive selectable text) -> Parallel Page Rasterization + Verbatim OCR
    if (questions.length === 0 && fileKind === 'pdf' && !hasReadableText && backendAvailable) {
      ocrAttempted = true;
      try {
        const pageCount = await inspectPdfPageCount(buffer).catch(() => 1);
        onProgress({
          message: `Scanned PDF detected (${pageCount} page${
            pageCount === 1 ? '' : 's'
          }) — running verbatim OCR...`,
          count: 0,
        });
        const rendered = await renderPdfPagesToJpegChunks(buffer, {
          pagesPerChunk: 2,
          maxPages: 24,
          onPageRendered: (done, total) =>
            onProgress({
              message: `Preparing scanned page ${done} of ${total} for verbatim OCR...`,
              count: 0,
            }),
        });

        const mergedQuestions: ExamQuestion[] = [];
        const transcriptParts: string[] = [];

        const chunks = rendered.chunks;
        const concurrency = 3;
        for (let i = 0; i < chunks.length; i += concurrency) {
          const batch = chunks.slice(i, i + concurrency);
          const batchResults = await Promise.all(
            batch.map(async (chunk) => {
              const label =
                chunk.pageStart === chunk.pageEnd
                  ? `Page ${chunk.pageStart}`
                  : `Pages ${chunk.pageStart}–${chunk.pageEnd}`;
              const res = await fetch('/api/parse-questionnaire', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  inlineImages: chunk.images,
                  pageRangeLabel: label,
                  fileName: resolvedName,
                  subjectHeader,
                  stream: false,
                }),
              });
              const parsed = await safeParseJsonResponse<{
                questions?: ExamQuestion[];
                examTitle?: string;
                examInstructions?: string;
                rawExtractedText?: string;
                error?: string;
              }>(res);
              if (!parsed.ok) {
                throw new Error(
                  parsed.data?.error || parsed.errorText || `OCR failed on ${label}.`
                );
              }
              return parsed.data;
            })
          );

          for (const data of batchResults) {
            if (!data) continue;
            if (!examTitle && data.examTitle) examTitle = data.examTitle;
            if (!examInstructions && data.examInstructions) {
              examInstructions = data.examInstructions;
            }
            if (data.rawExtractedText) transcriptParts.push(data.rawExtractedText);
            if (Array.isArray(data.questions)) {
              mergedQuestions.push(...data.questions);
            }
          }
          onProgress({
            message: `Transcribed ${mergedQuestions.length} original items via verbatim OCR...`,
            count: mergedQuestions.length,
          });
        }

        if (mergedQuestions.length > 0) {
          questions = mergedQuestions;
          extractedText = transcriptParts.join('\n\n') || extractedText;
          extractionMode = 'ocr_vision';
        }
      } catch {
        // Fall through to deterministic fallback below
      }
    }

    // 2B. Screenshot-only Word (.docx) with no substantive text -> Verbatim OCR on embedded images
    if (questions.length === 0 && fileKind === 'docx' && !hasReadableText && backendAvailable) {
      try {
        const embeddedImages = await extractDocxEmbeddedImages(buffer, 8).catch(() => []);
        if (embeddedImages.length > 0) {
          ocrAttempted = true;
          onProgress({
            message: `Found ${embeddedImages.length} embedded image${
              embeddedImages.length === 1 ? '' : 's'
            } in Word document — reading verbatim...`,
            count: 0,
          });
          const mergedQuestions: ExamQuestion[] = [];
          const transcriptParts: string[] = [];
          for (let i = 0; i < embeddedImages.length; i += 4) {
            const slice = embeddedImages.slice(i, i + 4);
            const res = await fetch('/api/parse-questionnaire', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                inlineImages: slice.map((img) => ({
                  mimeType: img.mimeType,
                  data: img.data,
                })),
                pageRangeLabel: `Embedded Images ${i + 1}–${i + slice.length}`,
                fileName: resolvedName,
                subjectHeader,
                stream: false,
              }),
            });
            const parsed = await safeParseJsonResponse<{
              questions?: ExamQuestion[];
              examTitle?: string;
              examInstructions?: string;
              rawExtractedText?: string;
            }>(res);
            if (parsed.ok && parsed.data) {
              if (!examTitle && parsed.data.examTitle) examTitle = parsed.data.examTitle;
              if (!examInstructions && parsed.data.examInstructions) {
                examInstructions = parsed.data.examInstructions;
              }
              if (parsed.data.rawExtractedText) {
                transcriptParts.push(parsed.data.rawExtractedText);
              }
              if (Array.isArray(parsed.data.questions)) {
                mergedQuestions.push(...parsed.data.questions);
              }
            }
          }
          if (mergedQuestions.length > 0) {
            questions = mergedQuestions;
            extractedText = transcriptParts.join('\n\n') || extractedText;
            extractionMode = 'ocr_vision';
          }
        }
      } catch {
        // Fall through
      }
    }

    // 3. Server-side extraction ONLY for JPG/PNG scans or unreadable files where OCR has not already run
    let serverErrorMessage: string | null = null;
    if (
      questions.length === 0 &&
      !ocrAttempted &&
      backendAvailable &&
      (fileKind === 'image' || !hasReadableText)
    ) {
      try {
        onProgress({
          message:
            fileKind === 'image'
              ? 'Scanned image detected — running strict verbatim OCR transcription...'
              : 'Reading original document content verbatim...',
          count: 0,
        });
        const sendBinary = !hasReadableText || fileKind === 'doc' || fileKind === 'image' || fileKind === 'pdf';
        const payloadBase64 = sendBinary
          ? fileBase64 || arrayBufferToBase64(buffer)
          : undefined;

        const res = await fetch('/api/parse-questionnaire', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileBase64: payloadBase64,
            textContent: !sendBinary ? extractedText : undefined,
            mimeType: mimeType || undefined,
            fileName: resolvedName,
            subjectHeader,
            tosEntries: effectiveTosHint,
            stream: true,
          }),
        });
        const parsed = await consumeExtractionStream<{
          questions?: ExamQuestion[];
          fileName?: string;
          examTitle?: string;
          examInstructions?: string;
          rawExtractedText?: string;
          mode?: string;
          error?: string;
        }>(res, onProgress);

        if (parsed.ok && parsed.data?.questions && parsed.data.questions.length > 0) {
          questions = parsed.data.questions;
          resolvedName = parsed.data.fileName || resolvedName;
          if (!examTitle && parsed.data.examTitle) examTitle = parsed.data.examTitle;
          if (!examInstructions && parsed.data.examInstructions) {
            examInstructions = parsed.data.examInstructions;
          }
          if (!extractedText && parsed.data.rawExtractedText) {
            extractedText = parsed.data.rawExtractedText;
            const splitSrv = splitIntegratedExamDocument(extractedText);
            if (splitSrv.hasTosSection && !embeddedTosEntries) {
              const parsedSrvTos = parseTOSTextLocally(splitSrv.tosText, { allowFallback: false });
              if (parsedSrvTos.length > 0) embeddedTosEntries = parsedSrvTos;
            }
          }
          if (parsed.data.mode === 'ocr_vision') extractionMode = 'ocr_vision';
        } else if (parsed.data?.error || parsed.errorText) {
          serverErrorMessage = parsed.data?.error || parsed.errorText || null;
        }
      } catch (err) {
        serverErrorMessage = err instanceof Error ? err.message : null;
      }
    }

    // 4. Instant guaranteed local verbatim acceptance fallback (zero network wait, zero error on readable files)
    if (questions.length === 0 && fileKind === 'xlsx' && !extractedText.trim()) {
      extractedText = extractSpreadsheetAsText(buffer, 'questionnaire');
    }

    if (questions.length === 0 && extractedText.trim()) {
      questions = parseQuestionnaireTextLocally(extractedText, effectiveTosHint, {
        allowUnnumberedFallback: true,
      });
    }

    if (questions.length === 0) {
      throw new Error(
        serverErrorMessage ||
          'That file appears to be empty or unreadable. Please check that the document contains text or clear scanned pages.'
      );
    }

    const sorted = [...questions]
      .map((q) => ({
        ...q,
        originalQuestionNumber: q.originalQuestionNumber ?? q.itemNumber,
      }))
      .sort((a, b) => a.itemNumber - b.itemNumber);

    return {
      questions: sorted,
      resolvedName,
      extractionMode,
      examTitle,
      examInstructions,
      rawExtractedText: extractedText.slice(0, 30000),
      sourceFingerprint,
      embeddedTosEntries,
    };
  };

  const cloneQuestionsSnapshot = (items: ExamQuestion[]): ExamQuestion[] =>
    items.map((q) => ({
      ...q,
      originalQuestionNumber: q.originalQuestionNumber ?? q.itemNumber,
      points: typeof q.points === 'number' && Number.isFinite(q.points) ? q.points : 1,
      choices: { ...q.choices },
    }));

  const isFastMultipartEligibleFile = (file: File | null): boolean => {
    if (!file) return true;
    const lower = file.name.toLowerCase();
    const mime = (file.type || '').toLowerCase();
    if (mime.startsWith('image/') || /\.(jpg|jpeg|png|gif|webp|bmp)$/i.test(lower)) {
      return false;
    }
    return file.size <= 10 * 1024 * 1024;
  };

  // ==================== UNIFIED "START AUTOMATIC GENERATION" WORKFLOW (FAST ZERO-AI MULTIPART + 7-STAGE PIPELINE) ====================
  const handleStartAutomaticGeneration = async () => {
    const hasQSource = Boolean(batchQFile || batchQGoogleUrl.trim());
    const hasTosSource = Boolean(batchTosFile || batchTosGoogleUrl.trim());

    if (!hasQSource) {
      setBatchError(
        'Please attach a Questionnaire file or paste a Google Drive / Docs / Sheets link before starting automatic generation.'
      );
      return;
    }

    const runStartPerf = performance.now();
    setBatchError(null);
    setQError(null);
    setQSuccess(null);
    setTosError(null);
    setTosSuccess(null);
    setBatchRunning(true);
    setActiveStage(1);
    setStageDetail('Reading source questionnaire and TOS documents...');

    try {
      const driveToken = getDriveAuthState().accessToken;
      const usesGoogleLink =
        Boolean(!batchQFile && batchQGoogleUrl.trim()) ||
        Boolean(!batchTosFile && batchTosGoogleUrl.trim());

      // Local-First Instant Mode: Local files extract directly in the browser in milliseconds
      // without waiting on a server upload. Use /api/extract-questionnaire only when fetching Google Drive links.
      if (
        usesGoogleLink &&
        isFastMultipartEligibleFile(batchQFile) &&
        isFastMultipartEligibleFile(batchTosFile)
      ) {
        try {
          setActiveStage(2);
          setStageDetail(
            'Fetching & extracting Google Drive questionnaire verbatim (zero AI)...'
          );

          const formData = new FormData();
          if (batchQFile) {
            formData.append('questionnaire', batchQFile);
          } else if (batchQGoogleUrl.trim()) {
            formData.append('driveUrl', normalizeGoogleLink(batchQGoogleUrl));
          }

          if (batchTosFile) {
            formData.append('tos', batchTosFile);
          } else if (batchTosGoogleUrl.trim()) {
            formData.append('tosDriveUrl', normalizeGoogleLink(batchTosGoogleUrl));
          }

          const headers: Record<string, string> = {};
          if (driveToken) {
            headers.Authorization = `Bearer ${driveToken}`;
          }

          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 20_000);
          let fastRes: Response;
          try {
            fastRes = await fetch('/api/extract-questionnaire', {
              method: 'POST',
              headers,
              body: formData,
              signal: controller.signal,
            });
          } finally {
            window.clearTimeout(timeoutId);
          }

          const fastParsed = await safeParseJsonResponse<{
            source?: 'upload' | 'google_drive';
            tosSource?: 'upload' | 'google_drive' | 'integrated' | null;
            fileName?: string;
            tosFileName?: string | null;
            examTitle?: string;
            examInstructions?: string;
            rawExtractedText?: string;
            questions?: ExamQuestion[];
            tosEntries?: TOSEntry[];
            elapsedMs?: number;
            needsOcr?: boolean;
            error?: string;
          }>(fastRes);

          if (
            fastParsed.ok &&
            fastParsed.data?.questions &&
            fastParsed.data.questions.length > 0
          ) {
            const payload = fastParsed.data;
            const extractedQuestions = fastParsed.data.questions;
            const resolvedTos =
              payload.tosEntries && payload.tosEntries.length > 0
                ? payload.tosEntries
                : currentTos;
            const aligned = alignQuestionsWithTOS(extractedQuestions, resolvedTos);

            setActiveStage(5);
            const qSourceFingerprint = batchQFile
              ? await hashArrayBuffer(await batchQFile.arrayBuffer()).catch(() => undefined)
              : undefined;
            const tosSourceFingerprint = batchTosFile
              ? await hashArrayBuffer(await batchTosFile.arrayBuffer()).catch(() => undefined)
              : examPackage?.tosSourceFingerprint;
            const report = validateExtractedQuestions(aligned.alignedQuestions, resolvedTos);
            const duplicateMatch = findDuplicateFingerprintMatch(qSourceFingerprint);
            const elapsedMs =
              typeof payload.elapsedMs === 'number' && payload.elapsedMs > 0
                ? payload.elapsedMs
                : Math.max(1, Math.round(performance.now() - runStartPerf));

            setStageDetail(
              `Extracted ${report.totalItems} verbatim items in ${(elapsedMs / 1000).toFixed(2)}s (${elapsedMs} ms) · ${report.tosMatchedCount} TOS matched`
            );
            setActiveStage(6);

            const qMethod: 'Local Upload' | 'Google Drive' | 'Google Link' = batchQFile
              ? 'Local Upload'
              : driveToken
              ? 'Google Drive'
              : 'Google Link';
            const tosMethod: 'Local Upload' | 'Google Drive' | 'Google Link' | undefined =
              payload.tosSource === 'upload'
                ? 'Local Upload'
                : payload.tosSource === 'google_drive'
                ? driveToken
                  ? 'Google Drive'
                  : 'Google Link'
                : payload.tosSource === 'integrated'
                ? qMethod
                : undefined;

            const hasDetectedOrUploadedTos = Boolean(
              payload.tosEntries && payload.tosEntries.length > 0
            );
            const cacheKey = qSourceFingerprint
              ? buildFileCacheKey('questionnaire', qSourceFingerprint)
              : undefined;
            const finalQuestions = cloneQuestionsSnapshot(aligned.alignedQuestions);

            setStagedImport({
              sourceName: payload.fileName || batchQFile?.name || 'Uploaded Questionnaire',
              sourceMethod: qMethod,
              extractionMode: 'deterministic',
              examTitle:
                batchTitleInput.trim() ||
                payload.examTitle ||
                `${subjectHeader} — ${term} Examination`,
              examInstructions: payload.examInstructions || '',
              rawExtractedText: payload.rawExtractedText || '',
              sourceFingerprint: qSourceFingerprint,
              tosSourceFingerprint,
              stagedTosEntries: hasDetectedOrUploadedTos ? payload.tosEntries : undefined,
              stagedTosSourceName: hasDetectedOrUploadedTos
                ? payload.tosFileName || undefined
                : undefined,
              stagedTosSourceMethod: tosMethod,
              duplicateMatch,
              questions: finalQuestions,
              baselineQuestions: cloneQuestionsSnapshot(finalQuestions),
              elapsedMs,
              cacheKey,
              isLiveEditing: false,
            });

            setBatchQFile(null);
            setBatchQGoogleUrl('');
            setBatchTosFile(null);
            setBatchTosGoogleUrl('');
            setBatchTitleInput('');
            return;
          }

          // If Google Drive link failed with an explicit permission/link error, surface it immediately
          if (
            !fastParsed.ok &&
            !fastParsed.data?.needsOcr &&
            !batchQFile &&
            fastParsed.status !== 404 &&
            fastParsed.status < 500 &&
            (fastParsed.data?.error || fastParsed.errorText)
          ) {
            throw new Error(fastParsed.data?.error || fastParsed.errorText);
          }
          // Otherwise fall through cleanly to browser-side deterministic + scanned OCR pipeline
        } catch (fastErr) {
          if (
            fastErr instanceof Error &&
            (fastErr.name === 'AbortError' ||
              /Google|Anyone with the link|Only links|file ID|limit|sign-in|restricted/i.test(
                fastErr.message
              ))
          ) {
            throw fastErr.name === 'AbortError'
              ? new Error('Extraction timed out after 20 seconds. Check your Google Drive sharing settings or upload a local file.')
              : fastErr;
          }
        }
      }

      // Stage 1: Read source document(s)
      let qBuffer: ArrayBuffer;
      let qBase64: string | undefined;
      let qMime = '';
      let qName = '';
      let qMethod: 'Local Upload' | 'Google Drive' | 'Google Link' = 'Local Upload';
      let qBackendAvailable = true;

      if (batchQFile) {
        setStageDetail(`Reading local questionnaire "${batchQFile.name}"...`);
        qBuffer = await batchQFile.arrayBuffer();
        qMime = batchQFile.type;
        qName = batchQFile.name;
        qMethod = 'Local Upload';
      } else {
        const dl = await downloadGoogleLinkBuffer(
          batchQGoogleUrl,
          false,
          driveToken,
          (msg) => setStageDetail(msg)
        );
        qBuffer = dl.buffer;
        qBase64 = dl.fileBase64;
        qMime = dl.mimeType;
        qName = dl.fileName;
        qMethod = dl.usedDriveApi ? 'Google Drive' : 'Google Link';
        qBackendAvailable = dl.backendAvailable;
      }

      // Stage 2: Extracting questions verbatim
      setActiveStage(2);
      setStageDetail('Extracting exact original questions, choices & answer keys...');
      const extractedQ = await extractQuestionnaireBuffer({
        buffer: qBuffer,
        fileBase64: qBase64,
        mimeType: qMime,
        fileName: qName,
        tosForHint: currentTos,
        backendAvailable: qBackendAvailable,
        onProgress: (p) => setStageDetail(p.message),
      });

      // Stage 3: Extracting TOS (if attached, or reuse existing subject TOS)
      setActiveStage(3);
      let resolvedTosEntries: TOSEntry[] = currentTos;
      let resolvedTosName: string | undefined = examPackage?.tosSourceName;
      let resolvedTosMethod: 'Local Upload' | 'Google Drive' | 'Google Link' | undefined;
      let resolvedTosFingerprint: string | undefined = examPackage?.tosSourceFingerprint;
      let tosUsedOcr = false;

      if (hasTosSource) {
        let tosBuffer: ArrayBuffer;
        let tosBase64: string | undefined;
        let tosMime = '';
        let tosName = '';
        let tosBackendAvailable = true;

        if (batchTosFile) {
          setStageDetail(`Reading Table of Specifications "${batchTosFile.name}"...`);
          tosBuffer = await batchTosFile.arrayBuffer();
          tosMime = batchTosFile.type;
          tosName = batchTosFile.name;
          resolvedTosMethod = 'Local Upload';
        } else {
          const dl = await downloadGoogleLinkBuffer(
            batchTosGoogleUrl,
            true,
            driveToken,
            (msg) => setStageDetail(msg)
          );
          tosBuffer = dl.buffer;
          tosBase64 = dl.fileBase64;
          tosMime = dl.mimeType;
          tosName = dl.fileName;
          resolvedTosMethod = dl.usedDriveApi ? 'Google Drive' : 'Google Link';
          tosBackendAvailable = dl.backendAvailable;
        }

        const extractedTos = await extractTosBuffer({
          buffer: tosBuffer,
          fileBase64: tosBase64,
          mimeType: tosMime,
          fileName: tosName,
          backendAvailable: tosBackendAvailable,
          onProgress: (p) => setStageDetail(p.message),
        });
        resolvedTosEntries = extractedTos.entries;
        resolvedTosName = extractedTos.resolvedName;
        resolvedTosFingerprint = extractedTos.sourceFingerprint;
        tosUsedOcr = extractedTos.extractionMode === 'ocr_vision';
      } else if (extractedQ.embeddedTosEntries && extractedQ.embeddedTosEntries.length > 0) {
        resolvedTosEntries = extractedQ.embeddedTosEntries;
        resolvedTosName = `${extractedQ.resolvedName} (Integrated TOS)`;
        resolvedTosMethod = qMethod;
        setStageDetail(
          `Detected integrated TOS (${extractedQ.embeddedTosEntries.length} competencies) inside uploaded document...`
        );
      } else {
        setStageDetail(
          currentTos.length > 0
            ? `Using existing subject TOS (${currentTos.length} competencies)...`
            : 'No separate TOS uploaded — continuing with questionnaire items...'
        );
      }

      // Stage 4: Matching question numbers with TOS
      setActiveStage(4);
      setStageDetail('Aligning original question numbers #1..N with TOS competencies...');
      const aligned = alignQuestionsWithTOS(extractedQ.questions, resolvedTosEntries);

      // Stage 5: Validating content (numbering, missing choices, missing answers, duplicates, TOS alignment)
      setActiveStage(5);
      const report = validateExtractedQuestions(aligned.alignedQuestions, resolvedTosEntries);
      const duplicateMatch = findDuplicateFingerprintMatch(extractedQ.sourceFingerprint);
      setStageDetail(
        `Validated ${report.totalItems} items · ${report.tosMatchedCount} TOS matched · ${report.missingQuestionNumbers.length} missing`
      );

      // Stage 6: Generating examination draft for Teacher Verification
      setActiveStage(6);
      const combinedMode: 'deterministic' | 'ocr_vision' | 'hybrid' =
        extractedQ.extractionMode === 'ocr_vision' && !tosUsedOcr && hasTosSource
          ? 'hybrid'
          : extractedQ.extractionMode === 'deterministic' && tosUsedOcr
          ? 'hybrid'
          : extractedQ.extractionMode;

      const cacheKey = extractedQ.sourceFingerprint
        ? buildFileCacheKey('questionnaire', extractedQ.sourceFingerprint)
        : undefined;

      const hasDetectedOrUploadedTos =
        hasTosSource ||
        Boolean(extractedQ.embeddedTosEntries && extractedQ.embeddedTosEntries.length > 0);

      const finalFallbackQuestions = cloneQuestionsSnapshot(aligned.alignedQuestions);
      const fallbackElapsedMs = Math.max(1, Math.round(performance.now() - runStartPerf));

      setStagedImport({
        sourceName: extractedQ.resolvedName,
        sourceMethod: qMethod,
        extractionMode: combinedMode,
        examTitle: batchTitleInput.trim() || extractedQ.examTitle || `${subjectHeader} — ${term} Examination`,
        examInstructions: extractedQ.examInstructions,
        rawExtractedText: extractedQ.rawExtractedText,
        sourceFingerprint: extractedQ.sourceFingerprint,
        tosSourceFingerprint: resolvedTosFingerprint,
        stagedTosEntries: hasDetectedOrUploadedTos ? resolvedTosEntries : undefined,
        stagedTosSourceName: hasDetectedOrUploadedTos ? resolvedTosName : undefined,
        stagedTosSourceMethod: resolvedTosMethod,
        duplicateMatch,
        questions: finalFallbackQuestions,
        baselineQuestions: cloneQuestionsSnapshot(finalFallbackQuestions),
        elapsedMs: fallbackElapsedMs,
        cacheKey,
        isLiveEditing: false,
      });

      setStageDetail(
        'Examination preview generated! Review extracted questions below and click "Approve & Publish Examination" to save to Firestore.'
      );
      setBatchQFile(null);
      setBatchQGoogleUrl('');
      setBatchTosFile(null);
      setBatchTosGoogleUrl('');
      setBatchTitleInput('');
    } catch (err) {
      setBatchError(
        err instanceof Error ? err.message : 'Automatic examination generation failed.'
      );
      setActiveStage(0);
    } finally {
      setBatchRunning(false);
    }
  };

  // ==================== INDIVIDUAL TOS UPLOAD HANDLERS ====================
  const applyExtractedTos = (
    extracted: ExtractedTosPayload,
    cacheKey?: string
  ) => {
    if (cacheKey) setCachedTOS(cacheKey, extracted.entries, extracted.resolvedName);
    // Automatically align existing questions with newly uploaded TOS (preserving original wording 100%)
    const aligned =
      currentQuestions.length > 0
        ? alignQuestionsWithTOS(currentQuestions, extracted.entries)
        : null;
    upsertPackage({
      tosEntries: extracted.entries,
      tosSourceName: extracted.resolvedName,
      tosSourceFingerprint: extracted.sourceFingerprint,
      ...(aligned ? { questions: aligned.alignedQuestions } : {}),
    });
    setTosSuccess(
      `Loaded ${extracted.entries.length} TOS competencies from ${extracted.resolvedName}${
        aligned ? ` and mapped ${aligned.matchedCount} existing exam items` : ''
      }.`
    );
  };

  const handleTosLocalFile = async (file: File) => {
    setTosError(null);
    setTosSuccess(null);
    setTosLoading(true);
    setTosProgress({ message: `Reading ${file.name}...`, count: 0 });
    try {
      const fileBuffer = await file.arrayBuffer();
      const fileHash = await hashArrayBuffer(fileBuffer);
      const cacheKey = buildFileCacheKey('tos', fileHash);

      const cachedTos = getCachedTOS(cacheKey);
      if (cachedTos && cachedTos.entries.length > 0) {
        applyExtractedTos(
          {
            entries: cachedTos.entries,
            resolvedName: file.name,
            extractionMode: 'deterministic',
            sourceFingerprint: fileHash,
          },
          cacheKey
        );
        return;
      }

      const extracted = await extractTosBuffer({
        buffer: fileBuffer,
        mimeType: file.type,
        fileName: file.name,
        onProgress: (p) => setTosProgress(p),
      });
      applyExtractedTos(extracted, cacheKey);
    } catch (err) {
      setTosError(err instanceof Error ? err.message : 'Failed to process TOS file.');
    } finally {
      setTosLoading(false);
      setTosProgress(null);
    }
  };

  const handleTosDriveFileSelected = async (downloaded: GoogleDriveDownloadResult) => {
    setTosError(null);
    setTosSuccess(null);
    setTosLoading(true);
    setTosProgress({
      message: `Processing "${downloaded.fileName}" from Google Drive...`,
      count: 0,
    });
    try {
      const fileHash = await hashArrayBuffer(downloaded.buffer);
      const cacheKey = buildFileCacheKey('tos', fileHash);
      const extracted = await extractTosBuffer({
        buffer: downloaded.buffer,
        fileBase64: downloaded.fileBase64,
        mimeType: downloaded.mimeType,
        fileName: downloaded.fileName,
        onProgress: (p) => setTosProgress(p),
      });
      applyExtractedTos(extracted, cacheKey);
    } catch (err) {
      setTosError(err instanceof Error ? err.message : 'Failed to import TOS from Google Drive.');
    } finally {
      setTosLoading(false);
      setTosProgress(null);
    }
  };

  const handleTosGoogleImport = async (
    e: React.FormEvent,
    driveAccessToken: string | null = null
  ) => {
    e.preventDefault();
    const cleanUrl = normalizeGoogleLink(tosGoogleUrl);
    if (!cleanUrl) return;
    setTosError(null);
    setTosSuccess(null);
    setTosLoading(true);
    setTosProgress({ message: 'Connecting to Google Drive / link...', count: 0 });
    try {
      const googleCacheKey = buildGoogleLinkCacheKey('tos', cleanUrl);
      const cachedGoogleTos = getCachedTOS(googleCacheKey);
      if (cachedGoogleTos && cachedGoogleTos.entries.length > 0) {
        applyExtractedTos(
          {
            entries: cachedGoogleTos.entries,
            resolvedName: cachedGoogleTos.sourceName || 'Google Link TOS',
            extractionMode: 'deterministic',
          },
          googleCacheKey
        );
        setTosGoogleUrl('');
        return;
      }

      const dl = await downloadGoogleLinkBuffer(cleanUrl, true, driveAccessToken, (msg) =>
        setTosProgress({ message: msg, count: 0 })
      );
      const extracted = await extractTosBuffer({
        buffer: dl.buffer,
        fileBase64: dl.fileBase64,
        mimeType: dl.mimeType,
        fileName: dl.fileName,
        backendAvailable: dl.backendAvailable,
        onProgress: (p) => setTosProgress(p),
      });
      applyExtractedTos(extracted, googleCacheKey);
      setTosGoogleUrl('');
    } catch (err) {
      setTosError(err instanceof Error ? err.message : 'Failed to import TOS from Google link.');
    } finally {
      setTosLoading(false);
      setTosProgress(null);
    }
  };

  // ==================== INDIVIDUAL QUESTIONNAIRE UPLOAD HANDLERS ====================
  const stageExtractedQuestionnaire = (
    extracted: ExtractedQuestionnairePayload,
    sourceMethod: 'Local Upload' | 'Google Drive' | 'Google Link',
    cacheKey?: string,
    elapsedMs?: number
  ) => {
    const resolvedTos =
      currentTos.length > 0
        ? currentTos
        : extracted.embeddedTosEntries && extracted.embeddedTosEntries.length > 0
        ? extracted.embeddedTosEntries
        : [];
    const aligned = alignQuestionsWithTOS(extracted.questions, resolvedTos);
    const duplicateMatch = findDuplicateFingerprintMatch(extracted.sourceFingerprint);
    const hasEmbeddedTos =
      currentTos.length === 0 &&
      Boolean(extracted.embeddedTosEntries && extracted.embeddedTosEntries.length > 0);
    const snapshotQuestions = cloneQuestionsSnapshot(aligned.alignedQuestions);
    setStagedImport({
      sourceName: extracted.resolvedName,
      sourceMethod,
      extractionMode: extracted.extractionMode,
      examTitle: extracted.examTitle || examPackage?.examTitle || `${subjectHeader} — ${term} Examination`,
      examInstructions: extracted.examInstructions || examPackage?.examInstructions,
      rawExtractedText: extracted.rawExtractedText,
      sourceFingerprint: extracted.sourceFingerprint,
      stagedTosEntries: hasEmbeddedTos ? extracted.embeddedTosEntries : undefined,
      stagedTosSourceName: hasEmbeddedTos ? `${extracted.resolvedName} (Integrated TOS)` : undefined,
      stagedTosSourceMethod: hasEmbeddedTos ? sourceMethod : undefined,
      duplicateMatch,
      questions: snapshotQuestions,
      baselineQuestions: cloneQuestionsSnapshot(snapshotQuestions),
      elapsedMs,
      cacheKey,
      isLiveEditing: false,
    });
  };

  const handleQuestionnaireLocalFile = async (file: File) => {
    const startPerf = performance.now();
    setQError(null);
    setQSuccess(null);
    setQLoading(true);
    setQProgress({ message: `Reading ${file.name}...`, count: 0 });
    try {
      const fileBuffer = await file.arrayBuffer();
      const fileHash = await hashArrayBuffer(fileBuffer);
      const cacheKey = buildFileCacheKey('questionnaire', fileHash);

      const cached = getCachedQuestionnaire(cacheKey);
      if (cached && cached.questions.length > 0) {
        const aligned = alignQuestionsWithTOS(cached.questions, currentTos);
        const snapshotQuestions = cloneQuestionsSnapshot(aligned.alignedQuestions);
        setStagedImport({
          sourceName: file.name,
          sourceMethod: 'Local Upload',
          extractionMode: 'deterministic',
          sourceFingerprint: fileHash,
          duplicateMatch: findDuplicateFingerprintMatch(fileHash),
          questions: snapshotQuestions,
          baselineQuestions: cloneQuestionsSnapshot(snapshotQuestions),
          elapsedMs: Math.max(1, Math.round(performance.now() - startPerf)),
          cacheKey,
          noteSuffix: 'loaded from cache',
          isLiveEditing: false,
        });
        return;
      }

      const extracted = await extractQuestionnaireBuffer({
        buffer: fileBuffer,
        mimeType: file.type,
        fileName: file.name,
        tosForHint: currentTos,
        onProgress: (p) => setQProgress(p),
      });
      stageExtractedQuestionnaire(
        extracted,
        'Local Upload',
        cacheKey,
        Math.max(1, Math.round(performance.now() - startPerf))
      );
    } catch (err) {
      setQError(err instanceof Error ? err.message : 'Failed to generate questions from file.');
    } finally {
      setQLoading(false);
      setQProgress(null);
    }
  };

  const handleQuestionnaireDriveFileSelected = async (downloaded: GoogleDriveDownloadResult) => {
    const startPerf = performance.now();
    setQError(null);
    setQSuccess(null);
    setQLoading(true);
    setQProgress({
      message: `Processing "${downloaded.fileName}" from Google Drive...`,
      count: 0,
    });
    try {
      const fileHash = await hashArrayBuffer(downloaded.buffer);
      const cacheKey = buildFileCacheKey('questionnaire', fileHash);
      const extracted = await extractQuestionnaireBuffer({
        buffer: downloaded.buffer,
        fileBase64: downloaded.fileBase64,
        mimeType: downloaded.mimeType,
        fileName: downloaded.fileName,
        tosForHint: currentTos,
        onProgress: (p) => setQProgress(p),
      });
      stageExtractedQuestionnaire(
        extracted,
        'Google Drive',
        cacheKey,
        Math.max(1, Math.round(performance.now() - startPerf))
      );
    } catch (err) {
      setQError(
        err instanceof Error ? err.message : 'Failed to extract questions from Google Drive file.'
      );
    } finally {
      setQLoading(false);
      setQProgress(null);
    }
  };

  const handleQuestionnaireGoogleImport = async (
    e: React.FormEvent,
    driveAccessToken: string | null = null
  ) => {
    e.preventDefault();
    const cleanUrl = normalizeGoogleLink(qGoogleUrl);
    if (!cleanUrl) return;
    const startPerf = performance.now();
    setQError(null);
    setQSuccess(null);
    setQLoading(true);
    setQProgress({ message: 'Connecting to Google Drive / link...', count: 0 });
    try {
      const googleCacheKey = buildGoogleLinkCacheKey('questionnaire', cleanUrl);
      const dl = await downloadGoogleLinkBuffer(cleanUrl, false, driveAccessToken, (msg) =>
        setQProgress({ message: msg, count: 0 })
      );
      const extracted = await extractQuestionnaireBuffer({
        buffer: dl.buffer,
        fileBase64: dl.fileBase64,
        mimeType: dl.mimeType,
        fileName: dl.fileName,
        tosForHint: currentTos,
        backendAvailable: dl.backendAvailable,
        onProgress: (p) => setQProgress(p),
      });
      stageExtractedQuestionnaire(
        extracted,
        dl.usedDriveApi ? 'Google Drive' : 'Google Link',
        googleCacheKey,
        Math.max(1, Math.round(performance.now() - startPerf))
      );
      setQGoogleUrl('');
    } catch (err) {
      setQError(
        err instanceof Error ? err.message : 'Failed to extract questions from Google link.'
      );
    } finally {
      setQLoading(false);
      setQProgress(null);
    }
  };

  // ==================== STAGE 7: APPROVE & SAVE TO FIRESTORE ====================
  const handleApproveStagedImport = (options: {
    questions: ExamQuestion[];
    examTitle?: string;
    examInstructions?: string;
    applyRecognizedTos: boolean;
    recognizedTos: TOSEntry[];
  }) => {
    if (!stagedImport) return;
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    setActiveStage(7);

    const { questions, examTitle, examInstructions, applyRecognizedTos, recognizedTos } = options;
    const sortedQuestions = [...questions]
      .sort(
        (a, b) =>
          (a.originalQuestionNumber ?? a.itemNumber) - (b.originalQuestionNumber ?? b.itemNumber)
      )
      .map((q) => ({
        ...q,
        originalQuestionNumber: q.originalQuestionNumber ?? q.itemNumber,
        choices: {
          A: q.choices.A,
          B: q.choices.B,
          C: q.choices.C,
          D: q.choices.D,
        },
      }));

    if (stagedImport.cacheKey) {
      setCachedQuestionnaire(stagedImport.cacheKey, sortedQuestions, stagedImport.sourceName);
    }
    const shouldUpdateTos = applyRecognizedTos && recognizedTos.length > 0;
    const finalTos = shouldUpdateTos ? recognizedTos : currentTos;
    const finalReport = validateExtractedQuestions(sortedQuestions, finalTos);

    const totalPoints = Number(
      sortedQuestions
        .reduce((acc, q) => acc + (typeof q.points === 'number' && Number.isFinite(q.points) ? q.points : 1), 0)
        .toFixed(2)
    );

    upsertPackage({
      questions: sortedQuestions,
      examTitle: examTitle?.trim() || examPackage?.examTitle,
      examInstructions: examInstructions?.trim() || examPackage?.examInstructions,
      targetItemCount:
        sortedQuestions.length > 0 ? sortedQuestions.length : examPackage?.targetItemCount,
      questionnaireSourceName: stagedImport.sourceName,
      sourceFingerprint: stagedImport.sourceFingerprint || examPackage?.sourceFingerprint,
      tosSourceFingerprint:
        stagedImport.tosSourceFingerprint || examPackage?.tosSourceFingerprint,
      importMetadata: {
        questionnaireSourceMethod: stagedImport.sourceMethod,
        tosSourceMethod:
          stagedImport.stagedTosSourceMethod || examPackage?.importMetadata?.tosSourceMethod,
        extractionMode: stagedImport.extractionMode || 'deterministic',
        approvalStatus: 'approved',
        importedBy: currentUserName,
        importedAt: new Date().toISOString(),
        extractedCount: finalReport.totalItems,
        tosMatchedCount: finalReport.tosMatchedCount,
        missingItemCount: finalReport.missingQuestionNumbers.length,
        unverifiedAnswerCount: finalReport.unverifiedAnswerItemNumbers.length,
        uncertainOcrCount: finalReport.uncertainOcrItemNumbers.length,
        duplicateWarning: Boolean(stagedImport.duplicateMatch),
        extractionElapsedMs: stagedImport.elapsedMs,
        totalPoints,
      },
      ...(shouldUpdateTos
        ? {
            tosEntries: recognizedTos,
            tosSourceName:
              stagedImport.stagedTosSourceName ||
              (currentTos.length === 0
                ? `Mapped from ${stagedImport.sourceName}`
                : examPackage?.tosSourceName || `Updated from ${stagedImport.sourceName}`),
          }
        : {}),
    });

    setQSuccess(
      `Saved & published ${sortedQuestions.length} exact original exam items (${totalPoints} total pts) from ${
        stagedImport.sourceName
      }${shouldUpdateTos ? ` with ${recognizedTos.length} TOS competencies` : ''} ${
        isCloudConnected ? 'to Firestore (Live Synced)' : '(saved locally)'
      }.`
    );
    setStagedImport(null);
    window.setTimeout(() => setActiveStage(0), 1800);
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
    const nextTos = [...currentTos, entry];
    const aligned =
      currentQuestions.length > 0 ? alignQuestionsWithTOS(currentQuestions, nextTos) : null;
    upsertPackage({
      tosEntries: nextTos,
      tosSourceName: examPackage?.tosSourceName || 'Manual TOS Entry',
      ...(aligned ? { questions: aligned.alignedQuestions } : {}),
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

  const liveValidationSummary = useMemo(
    () => validateExtractedQuestions(currentQuestions, currentTos),
    [currentQuestions, currentTos]
  );

  const openLivePreviewEditor = () => {
    const liveSnapshot = cloneQuestionsSnapshot(currentQuestions);
    setStagedImport({
      sourceName: examPackage?.questionnaireSourceName || 'Published Questionnaire',
      sourceMethod: 'Live Preview',
      extractionMode: examPackage?.importMetadata?.extractionMode || 'deterministic',
      examTitle: examPackage?.examTitle,
      examInstructions: examPackage?.examInstructions,
      sourceFingerprint: examPackage?.sourceFingerprint,
      tosSourceFingerprint: examPackage?.tosSourceFingerprint,
      elapsedMs: examPackage?.importMetadata?.extractionElapsedMs,
      questions: liveSnapshot,
      baselineQuestions: cloneQuestionsSnapshot(liveSnapshot),
      isLiveEditing: true,
    });
  };

  return (
    <div className="space-y-6">
      {/* Header & Subject Selector */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-stone-900 tracking-tight">
            {workspaceMode === 'upload'
              ? 'Import Questionnaire & TOS'
              : 'Create & Upload Test Questionnaire + TOS'}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500">
            <span className="font-semibold text-[#661224]">
              {formatSubjectDisplayTitle(subjectHeader, department, shsCategory)}
            </span>
            <span aria-hidden="true">·</span>
            <span>{department}</span>
            <span aria-hidden="true">·</span>
            <span>{term}</span>
            <span aria-hidden="true">·</span>
            <span
              className={`inline-flex items-center gap-1 font-medium ${
                cloudSyncBadge === 'synced'
                  ? 'text-emerald-700'
                  : cloudSyncBadge === 'syncing'
                  ? 'text-[#93640C]'
                  : 'text-stone-500'
              }`}
            >
              {cloudSyncBadge === 'syncing' ? (
                <RefreshCw className="w-3 h-3 animate-spin" />
              ) : (
                <Cloud className="w-3 h-3" />
              )}
              {cloudSyncBadge === 'synced'
                ? 'Cloud Synced (Preview = Live)'
                : cloudSyncBadge === 'syncing'
                ? 'Syncing to Firestore...'
                : 'Local Storage Mode'}
            </span>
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

      {/* Original Order & Verbatim Preservation Architecture Callout */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#FEFAEE] border border-[#E8D5A3] rounded-md text-xs text-[#6B4605]">
        <div className="flex items-center gap-2">
          <Shuffle className="w-4 h-4 text-[#93640C] shrink-0" />
          <span>
            <strong>Exact Original Fidelity &amp; Item Tracking:</strong> SUKOD preserves your
            original question wording, punctuation, choices, and permanent{' '}
            <strong>Original Item #</strong> verbatim for TOS alignment and{' '}
            <strong>Item Analysis</strong>, even when questions display randomized per student.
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

      {/* Mode Switcher: Manual Encoding vs Automated Import */}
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
          Import Questionnaire &amp; TOS (Automatic Generation)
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
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Choice A *
                  </label>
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
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Choice B *
                  </label>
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
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Choice C *
                  </label>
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
                  <label className="block text-xs font-medium text-stone-600 mb-1">
                    Choice D *
                  </label>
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
                  No questions encoded yet for {subjectHeader}. Use the form on the left or switch
                  to the Import Questionnaire &amp; TOS tab.
                </div>
              ) : (
                currentQuestions.map((q) => (
                  <div
                    key={q.id}
                    className="p-4 space-y-2 hover:bg-[#FDF5F7]/40 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-xs font-semibold text-stone-900 whitespace-pre-line">
                        <span className="font-mono text-[#661224] mr-1.5">
                          Item #{q.originalQuestionNumber ?? q.itemNumber}.
                        </span>
                        {q.questionText}
                      </p>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {(q.answerVerified === false ||
                          q.verificationStatus === 'needs_review') && (
                          <span className="text-[10px] font-semibold text-amber-800 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded mr-1">
                            Verify Key
                          </span>
                        )}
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
        /* ==================== AUTOMATED QUESTIONNAIRE & TOS IMPORT STUDIO ==================== */
        <div className="space-y-6">
          {/* UNIFIED ONE-CLICK AUTOMATIC GENERATION PANEL */}
          <section className="bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-4 sm:px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
                  <Zap className="w-4 h-4 text-[#FBF1D6] shrink-0" />
                  Automated Questionnaire &amp; TOS Exam Generator
                </h2>
                <p className="text-[11px] text-rose-100 mt-0.5">
                  Instant local extraction for Word (.docx/.doc), Excel (.xlsx), text PDF &amp; TXT
                  right in your browser — works locally with zero wait, plus optional Google Drive
                  links.
                </p>
              </div>
              <span className="text-[11px] font-mono bg-white/15 px-2.5 py-1 rounded text-[#FBF1D6]">
                {subjectHeader} · {term}
              </span>
            </div>

            <div className="p-4 sm:p-5 space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Questionnaire Source Slot */}
                <div className="p-3.5 bg-[#FAF8F8] border border-stone-200 rounded-md space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-stone-900">
                      1. Questionnaire Source (Required)
                    </span>
                    <span className="text-[10px] font-mono text-stone-500">
                      PDF, DOCX, DOC, XLSX, TXT, JPG, PNG
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={batchQInputRef}
                      type="file"
                      accept=".pdf,.docx,.doc,.xlsx,.xls,.csv,.txt,.md,.jpg,.jpeg,.png"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        setBatchQFile(f);
                        if (f) setBatchQGoogleUrl('');
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      disabled={batchRunning}
                      onClick={() => batchQInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#661224] bg-white border border-[#661224]/40 rounded hover:bg-[#FDF5F7] cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {batchQFile ? 'Change File' : 'Choose Local File'}
                    </button>
                    {batchQFile && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded truncate max-w-[240px]">
                        <FileText className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{batchQFile.name}</span>
                        <button
                          type="button"
                          onClick={() => setBatchQFile(null)}
                          className="text-emerald-700 hover:text-red-700 cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    disabled={batchRunning}
                    value={batchQGoogleUrl}
                    onChange={(e) => {
                      setBatchQGoogleUrl(e.target.value);
                      if (e.target.value.trim()) setBatchQFile(null);
                    }}
                    placeholder="Or paste Google Drive / Google Docs / Google Sheets link..."
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                  />
                </div>

                {/* TOS Source Slot */}
                <div className="p-3.5 bg-[#FAF8F8] border border-stone-200 rounded-md space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-stone-900">
                      2. Table of Specifications (TOS — Optional)
                    </span>
                    <span className="text-[10px] font-mono text-stone-500">
                      XLSX, DOCX, PDF, Google Sheets, JPG/PNG
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={batchTosInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv,.docx,.doc,.pdf,.txt,.md,.jpg,.jpeg,.png"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        setBatchTosFile(f);
                        if (f) setBatchTosGoogleUrl('');
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      disabled={batchRunning}
                      onClick={() => batchTosInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {batchTosFile ? 'Change TOS File' : 'Choose TOS File'}
                    </button>
                    {batchTosFile ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded truncate max-w-[240px]">
                        <BookOpenCheck className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{batchTosFile.name}</span>
                        <button
                          type="button"
                          onClick={() => setBatchTosFile(null)}
                          className="text-emerald-700 hover:text-red-700 cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    ) : currentTos.length > 0 ? (
                      <span className="text-[11px] text-stone-500">
                        Active TOS: {currentTos.length} competencies ready
                      </span>
                    ) : null}
                  </div>
                  <input
                    type="text"
                    disabled={batchRunning}
                    value={batchTosGoogleUrl}
                    onChange={(e) => {
                      setBatchTosGoogleUrl(e.target.value);
                      if (e.target.value.trim()) setBatchTosFile(null);
                    }}
                    placeholder="Or paste Google Drive / Google Sheets TOS link..."
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  type="text"
                  disabled={batchRunning}
                  value={batchTitleInput}
                  onChange={(e) => setBatchTitleInput(e.target.value)}
                  placeholder={`Optional Exam Title (defaults to detected title or "${subjectHeader} — ${term} Examination")`}
                  className="flex-1 min-w-[240px] px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={batchRunning || (!batchQFile && !batchQGoogleUrl.trim())}
                    onClick={() => void handleStartAutomaticGeneration()}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {batchRunning ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Extracting Exam ({batchElapsedSec.toFixed(1)}s)...
                      </>
                    ) : (
                      <>
                        <Zap className="w-4 h-4 text-[#FBF1D6]" />
                        Extract Questions &amp; TOS
                      </>
                    )}
                  </button>
                  {(batchQFile || batchQGoogleUrl || batchTosFile || batchTosGoogleUrl || batchTitleInput) && (
                    <button
                      type="button"
                      disabled={batchRunning}
                      onClick={() => {
                        setBatchQFile(null);
                        setBatchQGoogleUrl('');
                        setBatchTosFile(null);
                        setBatchTosGoogleUrl('');
                        setBatchTitleInput('');
                        setBatchError(null);
                        setActiveStage(0);
                      }}
                      className="px-3.5 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      Clear All
                    </button>
                  )}
                </div>
              </div>

              {/* 7-Stage Processing Progress Stepper */}
              {(batchRunning || activeStage > 0) && (
                <div className="p-3.5 bg-[#FDF5F7] border border-[#661224]/20 rounded-md space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#661224]">
                      {stageDetail || 'Processing examination import...'}
                    </span>
                    {batchRunning && (
                      <span className="font-mono text-[11px] text-stone-600">
                        {batchElapsedSec.toFixed(1)}s elapsed · Target &lt; 5 min
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
                    {GENERATION_STAGES.map((step) => {
                      const isDone = activeStage > step.id;
                      const isCurrent = activeStage === step.id;
                      return (
                        <div
                          key={step.id}
                          className={`px-2 py-1.5 rounded border text-[11px] flex items-center gap-1.5 ${
                            isDone
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-medium'
                              : isCurrent
                              ? 'bg-[#661224] border-[#661224] text-white font-semibold'
                              : 'bg-white border-stone-200 text-stone-500'
                          }`}
                        >
                          {isDone ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
                          ) : isCurrent && batchRunning ? (
                            <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                          ) : (
                            <span className="font-mono text-[10px] font-bold shrink-0">
                              {step.id}.
                            </span>
                          )}
                          <span className="truncate">{step.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {batchError && (
                <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{batchError}</span>
                </div>
              )}
            </div>
          </section>

          {/* TEACHER VERIFICATION & PREVIEW PANEL */}
          {stagedImport && (
            <AIQuestionnaireReviewPanel
              staged={stagedImport}
              subjectHeader={subjectHeader}
              term={term}
              existingTos={currentTos}
              autoSyncLivePreview={autoSyncLivePreview}
              onToggleAutoSyncLivePreview={setAutoSyncLivePreview}
              cloudSyncBadge={cloudSyncBadge}
              onChangeStagedMeta={(patch) => {
                setStagedImport((prev) => {
                  if (!prev) return null;
                  const next = { ...prev, ...patch };
                  scheduleLivePreviewAutoSave(next);
                  return next;
                });
              }}
              onChangeQuestions={(nextQuestions) => {
                setStagedImport((prev) => {
                  if (!prev) return null;
                  const next = { ...prev, questions: nextQuestions };
                  scheduleLivePreviewAutoSave(next);
                  return next;
                });
              }}
              onApproveAndSave={handleApproveStagedImport}
              onDiscard={() => setStagedImport(null)}
            />
          )}

          {/* INDIVIDUAL TOS & QUESTIONNAIRE UPLOAD PANELS (WITH GOOGLE DRIVE PICKER) */}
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
                    title="Download Excel / Google Sheets TOS Template"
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
                    Google Drive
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
                      if (f) void handleTosLocalFile(f);
                    }}
                    className="border-2 border-dashed border-stone-300 hover:border-[#661224]/60 rounded-lg p-5 text-center cursor-pointer transition-colors"
                  >
                    <input
                      ref={tosInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv,.docx,.doc,.pdf,.txt,.md,.jpg,.jpeg,.png"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleTosLocalFile(f);
                        e.target.value = '';
                      }}
                    />
                    {tosLoading ? (
                      <div className="flex flex-col items-center gap-2 text-xs text-[#661224] font-medium">
                        <Loader2 className="w-6 h-6 animate-spin" />
                        <span>{tosProgress?.message || 'Extracting original TOS competencies...'}</span>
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
                        </span>
                      </div>
                    ) : (
                      <>
                        <Upload className="w-6 h-6 text-[#661224] mx-auto" />
                        <p className="mt-2 text-xs font-semibold text-stone-800">
                          Upload TOS File (.xlsx, .docx, .doc, .pdf, .csv, .txt, .jpg, .png)
                        </p>
                        <p className="mt-0.5 text-[11px] text-stone-500">
                          {examPackage?.tosSourceName
                            ? `Current TOS: ${examPackage.tosSourceName}`
                            : 'Click to browse or drag & drop — maps competencies to original item numbers'}
                        </p>
                      </>
                    )}
                  </div>
                ) : (
                  <GoogleDrivePickerPanel
                    mode="tos"
                    loading={tosLoading}
                    urlValue={tosGoogleUrl}
                    onUrlChange={setTosGoogleUrl}
                    onSubmitLink={(e, token) => void handleTosGoogleImport(e, token)}
                    onSelectDriveFile={handleTosDriveFileSelected}
                    progressMessage={tosProgress?.message}
                    elapsedSec={tosElapsedSec}
                    progressPct={
                      tosProgress && tosProgress.count > 0
                        ? Math.min(95, 20 + tosProgress.count * 8)
                        : Math.min(85, 18 + tosElapsedSec * 12)
                    }
                  />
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
                          <tr
                            key={entry.id}
                            className={idx % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white'}
                          >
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

            {/* PANEL 2: DIRECT QUESTIONNAIRE UPLOAD (VERBATIM + SCANNED OCR FALLBACK) */}
            <section className="bg-white border border-stone-200 rounded-lg overflow-hidden">
              <div className="px-4 sm:px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#FBF1D6] shrink-0" />
                    2. Test Questionnaire Upload (Exact Original Content)
                  </h2>
                  <p className="text-[11px] text-rose-100 mt-0.5">
                    Deterministic verbatim parser for DOCX/PDF/XLSX/TXT + strict OCR for scanned
                    PDFs &amp; JPG/PNG
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      downloadQuestionnaireTemplate(subjectHeader, effectiveTargetItemCount)
                    }
                    title="Download Excel / Google Sheets Questionnaire Template"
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
                    Local Upload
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
                    Google Drive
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
                      if (f) void handleQuestionnaireLocalFile(f);
                    }}
                    className="border-2 border-dashed border-stone-300 hover:border-[#661224]/60 rounded-lg p-5 text-center cursor-pointer transition-colors"
                  >
                    <input
                      ref={qInputRef}
                      type="file"
                      accept=".docx,.doc,.pdf,.xlsx,.xls,.csv,.txt,.md,.jpg,.jpeg,.png"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleQuestionnaireLocalFile(f);
                        e.target.value = '';
                      }}
                    />
                    {qLoading ? (
                      <div className="flex flex-col items-center gap-2 text-xs text-[#661224] font-medium">
                        <Loader2 className="w-6 h-6 animate-spin" />
                        <span>{qProgress?.message || 'Reading exact original questions...'}</span>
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
                        <FileText className="w-6 h-6 text-[#661224] mx-auto" />
                        <p className="mt-2 text-xs font-semibold text-stone-800">
                          Upload Test Questionnaire (PDF, DOCX, DOC, XLSX, CSV, TXT, JPG, PNG)
                        </p>
                        <p className="mt-0.5 text-[11px] text-stone-500">
                          {examPackage?.questionnaireSourceName
                            ? `Current Source: ${examPackage.questionnaireSourceName}`
                            : 'Click to browse or drag & drop — opens verification preview before saving'}
                        </p>
                      </>
                    )}
                  </div>
                ) : (
                  <GoogleDrivePickerPanel
                    mode="questionnaire"
                    loading={qLoading}
                    urlValue={qGoogleUrl}
                    onUrlChange={setQGoogleUrl}
                    onSubmitLink={(e, token) => void handleQuestionnaireGoogleImport(e, token)}
                    onSelectDriveFile={handleQuestionnaireDriveFileSelected}
                    progressMessage={qProgress?.message}
                    elapsedSec={qElapsedSec}
                    progressPct={
                      qProgress && qProgress.count > 0
                        ? Math.min(
                            96,
                            Math.round((qProgress.count / effectiveTargetItemCount) * 100)
                          )
                        : Math.min(85, 16 + qElapsedSec * 10)
                    }
                  />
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

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600 pt-1">
                  <span>
                    Live Published Questions:{' '}
                    <strong className="font-mono text-[#661224]">
                      {currentQuestions.length}
                    </strong>
                    {liveValidationSummary.tosMatchedCount > 0 && (
                      <span className="ml-2 text-[11px] text-emerald-700">
                        ({liveValidationSummary.tosMatchedCount} TOS-mapped)
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-3">
                    {currentQuestions.length > 0 && !stagedImport && (
                      <button
                        type="button"
                        onClick={openLivePreviewEditor}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#661224] hover:underline cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit Live Preview
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setWorkspaceMode('manual')}
                      className="text-xs font-medium text-[#661224] hover:underline cursor-pointer"
                    >
                      Open in Manual Editor →
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Live Published Questionnaire Preview (1-to-1 match with Live Student Exam) */}
          {currentQuestions.length > 0 && !stagedImport && (
            <section className="bg-white border border-stone-200 rounded-lg overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-stone-900">
                    {examPackage?.examTitle || 'Live Published Questionnaire Preview'} (
                    {currentQuestions.length} Exact Original Items)
                  </h3>
                  <p className="text-[11px] text-stone-500">
                    Source: {examPackage?.questionnaireSourceName || 'Saved Questionnaire'} ·
                    Synced live to Firestore &amp; identical for student examination sessions
                  </p>
                  {examPackage?.examInstructions && (
                    <p className="text-[11px] text-stone-600 mt-1 italic">
                      {examPackage.examInstructions}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAnswerKey((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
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
                  <button
                    type="button"
                    onClick={openLivePreviewEditor}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#661224] rounded hover:bg-[#7B162C] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Preview (Auto-Syncs Live)
                  </button>
                </div>
              </div>

              <div className="max-h-[460px] overflow-y-auto divide-y divide-stone-200">
                {currentQuestions.map((q) => (
                  <div
                    key={q.id}
                    className="p-4 space-y-2 hover:bg-[#FDF5F7]/30 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-xs font-semibold text-stone-900 whitespace-pre-line">
                        <span className="font-mono text-[#661224] mr-1.5">
                          {q.originalQuestionNumber ?? q.itemNumber}.
                        </span>
                        {q.questionText}
                      </p>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] font-mono font-semibold text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 px-1.5 py-0.5 rounded">
                          {q.points ?? 1} {(q.points ?? 1) === 1 ? 'pt' : 'pts'}
                        </span>
                        {q.tosMatched && (
                          <span className="text-[10px] font-medium text-[#6B4605] bg-[#FEFAEE] border border-[#E8D5A3] px-1.5 py-0.5 rounded">
                            TOS
                          </span>
                        )}
                        {showAnswerKey && (
                          <span className="text-[11px] font-mono font-semibold text-emerald-700">
                            Key: {q.correctAnswer}
                          </span>
                        )}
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
                        {q.cognitiveLevel ? ` (${q.cognitiveLevel})` : ''}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
