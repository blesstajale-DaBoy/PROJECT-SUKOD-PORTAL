import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  Cloud,
  Columns2,
  Copy,
  FileWarning,
  Filter,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type { ExamQuestion, TOSEntry } from '../types/assessment';
import {
  buildTosDistributionSummary,
  validateExtractedQuestions,
} from '../utils/documentParsers';

export interface DuplicateImportMatch {
  subjectHeader: string;
  term: string;
  updatedAt: string;
  questionnaireSourceName?: string;
}

export interface StagedQuestionnaireImport {
  sourceName: string;
  sourceMethod: 'Local Upload' | 'Google Drive' | 'Google Link' | 'Live Preview';
  extractionMode?: 'deterministic' | 'ocr_vision' | 'hybrid';
  examTitle?: string;
  examInstructions?: string;
  rawExtractedText?: string;
  sourceFingerprint?: string;
  tosSourceFingerprint?: string;
  stagedTosEntries?: TOSEntry[];
  stagedTosSourceName?: string;
  stagedTosSourceMethod?: 'Local Upload' | 'Google Drive' | 'Google Link';
  duplicateMatch?: DuplicateImportMatch | null;
  questions: ExamQuestion[];
  baselineQuestions?: ExamQuestion[];
  elapsedMs?: number;
  cacheKey?: string;
  noteSuffix?: string;
  isLiveEditing?: boolean;
}

interface AIQuestionnaireReviewPanelProps {
  staged: StagedQuestionnaireImport;
  subjectHeader: string;
  term: string;
  existingTos: TOSEntry[];
  autoSyncLivePreview?: boolean;
  onToggleAutoSyncLivePreview?: (enabled: boolean) => void;
  cloudSyncBadge?: 'idle' | 'syncing' | 'synced' | 'local';
  onChangeStagedMeta?: (patch: Partial<StagedQuestionnaireImport>) => void;
  onChangeQuestions: (next: ExamQuestion[]) => void;
  onApproveAndSave: (options: {
    questions: ExamQuestion[];
    examTitle?: string;
    examInstructions?: string;
    applyRecognizedTos: boolean;
    recognizedTos: TOSEntry[];
  }) => void;
  onDiscard: () => void;
}

const COGNITIVE_LEVELS = [
  'Remembering',
  'Understanding',
  'Applying',
  'Analyzing',
  'Evaluating',
  'Creating',
] as const;

export const AIQuestionnaireReviewPanel: React.FC<AIQuestionnaireReviewPanelProps> = ({
  staged,
  subjectHeader,
  term,
  existingTos,
  autoSyncLivePreview = false,
  onToggleAutoSyncLivePreview,
  cloudSyncBadge = 'idle',
  onChangeStagedMeta,
  onChangeQuestions,
  onApproveAndSave,
  onDiscard,
}) => {
  const [filterMode, setFilterMode] = useState<'all' | 'needs_review' | 'unmatched_tos'>('all');
  const [showSideBySide, setShowSideBySide] = useState(false);

  const effectiveTos = useMemo(
    () =>
      staged.stagedTosEntries && staged.stagedTosEntries.length > 0
        ? staged.stagedTosEntries
        : existingTos,
    [staged.stagedTosEntries, existingTos]
  );

  const [applyRecognizedTos, setApplyRecognizedTos] = useState<boolean>(
    (staged.stagedTosEntries && staged.stagedTosEntries.length > 0) || existingTos.length === 0
  );
  const [confirmUnverifiedSave, setConfirmUnverifiedSave] = useState(false);

  const validation = useMemo(
    () => validateExtractedQuestions(staged.questions, effectiveTos),
    [staged.questions, effectiveTos]
  );

  const tosSummary = useMemo(
    () => buildTosDistributionSummary(staged.questions, effectiveTos, subjectHeader),
    [staged.questions, effectiveTos, subjectHeader]
  );

  const reviewIssueCount = useMemo(() => {
    const issueSet = new Set<number>([
      ...validation.unverifiedAnswerItemNumbers,
      ...validation.missingChoiceItemNumbers,
      ...validation.duplicateQuestionItemNumbers,
      ...validation.uncertainOcrItemNumbers,
    ]);
    return issueSet.size;
  }, [validation]);

  const liveTotalPoints = useMemo(() => {
    const sum = staged.questions.reduce((acc, q) => {
      const pts = typeof q.points === 'number' && Number.isFinite(q.points) ? q.points : 1;
      return acc + Math.max(0, pts);
    }, 0);
    return Number(sum.toFixed(2));
  }, [staged.questions]);

  const baselineMap = useMemo(() => {
    const map = new Map<string, ExamQuestion>();
    for (const q of staged.baselineQuestions || []) {
      map.set(q.id, q);
    }
    return map;
  }, [staged.baselineQuestions]);

  const visibleQuestions = useMemo(() => {
    if (filterMode === 'all') return staged.questions;
    if (filterMode === 'unmatched_tos') {
      return staged.questions.filter((q) => {
        const num = q.originalQuestionNumber ?? q.itemNumber;
        return validation.tosUnmatchedItemNumbers.includes(num);
      });
    }
    return staged.questions.filter((q) => {
      const num = q.originalQuestionNumber ?? q.itemNumber;
      return (
        q.answerVerified === false ||
        q.verificationStatus === 'needs_review' ||
        Boolean(q.uncertainOcr) ||
        validation.missingChoiceItemNumbers.includes(num) ||
        validation.duplicateQuestionItemNumbers.includes(num)
      );
    });
  }, [filterMode, staged.questions, validation]);

  const updateQuestion = (id: string, patch: Partial<ExamQuestion>) => {
    setConfirmUnverifiedSave(false);
    onChangeQuestions(
      staged.questions.map((q) => (q.id === id ? { ...q, ...patch } : q))
    );
  };

  const updateChoice = (id: string, letter: 'A' | 'B' | 'C' | 'D', value: string) => {
    setConfirmUnverifiedSave(false);
    onChangeQuestions(
      staged.questions.map((q) =>
        q.id === id ? { ...q, choices: { ...q.choices, [letter]: value } } : q
      )
    );
  };

  const handleSelectVerifiedAnswer = (id: string, letter: 'A' | 'B' | 'C' | 'D') => {
    setConfirmUnverifiedSave(false);
    onChangeQuestions(
      staged.questions.map((q) =>
        q.id === id
          ? {
              ...q,
              correctAnswer: letter,
              answerVerified: true,
              uncertainOcr: false,
              verificationStatus: 'approved',
            }
          : q
      )
    );
  };

  const handleMarkOcrVerified = (id: string) => {
    setConfirmUnverifiedSave(false);
    onChangeQuestions(
      staged.questions.map((q) =>
        q.id === id
          ? {
              ...q,
              uncertainOcr: false,
              verificationStatus: q.answerVerified ? 'approved' : q.verificationStatus,
            }
          : q
      )
    );
  };

  const handleUnsetAnswer = (id: string) => {
    setConfirmUnverifiedSave(false);
    onChangeQuestions(
      staged.questions.map((q) =>
        q.id === id
          ? {
              ...q,
              answerVerified: false,
              verificationStatus: 'needs_review',
            }
          : q
      )
    );
  };

  const handlePointsChange = (id: string, rawValue: string) => {
    const parsed = Number(rawValue);
    const nextPoints =
      rawValue.trim() === '' || !Number.isFinite(parsed) || parsed < 0 ? 0 : parsed;
    updateQuestion(id, { points: nextPoints });
  };

  const handleResetItem = (id: string) => {
    const original = baselineMap.get(id);
    if (!original) return;
    setConfirmUnverifiedSave(false);
    onChangeQuestions(
      staged.questions.map((q) =>
        q.id === id
          ? {
              ...original,
              choices: { ...original.choices },
            }
          : q
      )
    );
  };

  const handleRemoveItem = (id: string) => {
    setConfirmUnverifiedSave(false);
    onChangeQuestions(staged.questions.filter((q) => q.id !== id));
  };

  const handleRemoveDuplicates = () => {
    const seenStems = new Set<string>();
    const deduped: ExamQuestion[] = [];
    for (const q of staged.questions) {
      const norm = (q.questionText || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
      if (norm.length >= 12 && seenStems.has(norm)) {
        continue;
      }
      if (norm.length >= 12) seenStems.add(norm);
      deduped.push(q);
    }
    onChangeQuestions(deduped);
  };

  const needsConfirmation =
    validation.unverifiedAnswerItemNumbers.length > 0 ||
    validation.uncertainOcrItemNumbers.length > 0 ||
    validation.missingChoiceItemNumbers.length > 0;

  const handleTriggerSave = () => {
    if (staged.questions.length === 0) return;
    if (needsConfirmation && !confirmUnverifiedSave) {
      setConfirmUnverifiedSave(true);
      return;
    }
    onApproveAndSave({
      questions: staged.questions,
      examTitle: staged.examTitle,
      examInstructions: staged.examInstructions,
      applyRecognizedTos,
      recognizedTos:
        staged.stagedTosEntries && staged.stagedTosEntries.length > 0
          ? staged.stagedTosEntries
          : tosSummary.recognizedEntries,
    });
  };

  const extractionModeLabel =
    staged.extractionMode === 'ocr_vision'
      ? 'Verbatim Scan OCR'
      : staged.extractionMode === 'hybrid'
      ? 'Hybrid Verbatim + OCR'
      : 'Exact Verbatim Parser';

  return (
    <section className="bg-white border-2 border-[#661224] rounded-lg overflow-hidden shadow-sm">
      {/* Review Stage Header */}
      <div className="px-4 sm:px-5 py-4 bg-[#661224] text-white border-b-2 border-[#C99422] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-[#FBF1D6] shrink-0" />
            {staged.isLiveEditing
              ? 'Live Examination Preview Editor (Synced to Published Exam)'
              : 'Questionnaire Import Preview & Verification'}
          </h2>
          <p className="text-[11px] text-rose-100 mt-0.5">
            Source: <strong>{staged.sourceName}</strong> ({staged.sourceMethod} ·{' '}
            {extractionModeLabel}) · {subjectHeader} · {term}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {staged.isLiveEditing && onToggleAutoSyncLivePreview && (
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-white/15 text-white rounded cursor-pointer">
              <input
                type="checkbox"
                checked={autoSyncLivePreview}
                onChange={(e) => onToggleAutoSyncLivePreview(e.target.checked)}
                className="accent-[#FBF1D6]"
              />
              <span>Auto-Save to Cloud</span>
              {cloudSyncBadge === 'syncing' && (
                <Loader2 className="w-3 h-3 animate-spin text-[#FBF1D6]" />
              )}
              {cloudSyncBadge === 'synced' && (
                <Cloud className="w-3 h-3 text-emerald-300" />
              )}
            </label>
          )}
          <button
            type="button"
            onClick={() => setShowSideBySide((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
              showSideBySide
                ? 'bg-[#FBF1D6] text-[#661224] font-semibold'
                : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            {showSideBySide ? 'Hide Original Comparison' : 'Original vs. Extracted'}
          </button>
          <button
            type="button"
            onClick={onDiscard}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 text-white rounded transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Close Preview
          </button>
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {/* Duplicate Source Fingerprint Warning */}
        {staged.duplicateMatch && (
          <div className="flex items-start gap-2.5 p-3.5 bg-amber-50 border border-amber-300 rounded-md text-xs text-amber-950">
            <Copy className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Duplicate Source File Detected</p>
              <p className="text-[11px] text-amber-900 mt-0.5">
                An identical questionnaire file (matching SHA-256 fingerprint) was previously
                imported for <strong>{staged.duplicateMatch.subjectHeader}</strong> (
                {staged.duplicateMatch.term}). Review below before approving to avoid unintentional
                duplicates.
              </p>
            </div>
          </div>
        )}

        {/* Validation Metric Strip (with Live Total Points & Extraction Timing) */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="p-3 bg-[#FAF8F8] border border-stone-200 rounded-md">
            <p className="text-[11px] font-medium text-stone-500">Extracted Questions</p>
            <p className="text-lg font-bold font-mono tabular-nums text-stone-900 mt-0.5">
              {validation.totalItems}
            </p>
            <p className="text-[11px] text-stone-500 truncate">
              {extractionModeLabel}
            </p>
          </div>

          <div className="p-3 bg-[#FDF5F7] border border-[#661224]/25 rounded-md">
            <p className="text-[11px] font-medium text-[#661224]">Live Total Points</p>
            <p className="text-lg font-bold font-mono tabular-nums text-[#661224] mt-0.5">
              {liveTotalPoints}
            </p>
            <p className="text-[11px] text-stone-600">
              Updates live on edit
            </p>
          </div>

          <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-md">
            <p className="text-[11px] font-medium text-emerald-900">Extraction Time</p>
            <p className="text-lg font-bold font-mono tabular-nums text-emerald-800 mt-0.5">
              {typeof staged.elapsedMs === 'number' && staged.elapsedMs > 0
                ? `${(staged.elapsedMs / 1000).toFixed(2)}s`
                : 'Instant'}
            </p>
            <p className="text-[11px] text-emerald-800/80 font-mono">
              {typeof staged.elapsedMs === 'number' && staged.elapsedMs > 0
                ? `${staged.elapsedMs} ms · Zero-AI`
                : 'Verbatim in memory'}
            </p>
          </div>

          <div
            className={`p-3 rounded-md border ${
              validation.tosExpectedItemCount > 0 &&
              (validation.tosCountMismatch || validation.tosUnmatchedItemNumbers.length > 0)
                ? 'bg-amber-50 border-amber-300'
                : 'bg-emerald-50/70 border-emerald-200'
            }`}
          >
            <p className="text-[11px] font-medium text-stone-700">TOS Matched Items</p>
            <p className="text-lg font-bold font-mono tabular-nums text-stone-900 mt-0.5">
              {validation.tosMatchedCount} / {validation.totalItems}
            </p>
            <p className="text-[11px] text-stone-600 truncate">
              {validation.tosExpectedItemCount === 0
                ? 'No TOS file linked yet'
                : validation.tosUnmatchedItemNumbers.length > 0
                ? `${validation.tosUnmatchedItemNumbers.length} item(s) not in TOS`
                : `Aligned with ${validation.tosExpectedItemCount} TOS items`}
            </p>
          </div>

          <div
            className={`p-3 rounded-md border ${
              validation.missingQuestionNumbers.length > 0
                ? 'bg-rose-50 border-rose-200'
                : 'bg-[#FAF8F8] border-stone-200'
            }`}
          >
            <p className="text-[11px] font-medium text-stone-600">Missing Question #s</p>
            <p className="text-lg font-bold font-mono tabular-nums text-stone-900 mt-0.5">
              {validation.missingQuestionNumbers.length}
            </p>
            <p className="text-[11px] text-stone-600 truncate">
              {validation.missingQuestionNumbers.length > 0
                ? `Missing: #${validation.missingQuestionNumbers.slice(0, 6).join(', #')}${
                    validation.missingQuestionNumbers.length > 6 ? '…' : ''
                  }`
                : 'No gaps in item sequence'}
            </p>
          </div>

          <div
            className={`p-3 rounded-md border ${
              reviewIssueCount > 0
                ? 'bg-amber-50 border-amber-300'
                : 'bg-emerald-50/70 border-emerald-200'
            }`}
          >
            <p className="text-[11px] font-medium text-stone-700">Items Needing Review</p>
            <p className="text-lg font-bold font-mono tabular-nums text-stone-900 mt-0.5">
              {reviewIssueCount}
            </p>
            <p className="text-[11px] text-stone-600 truncate">
              Keys: {validation.verifiedAnswerCount}/{validation.totalItems}
              {validation.missingChoiceItemNumbers.length > 0
                ? ` · Choices: ${validation.missingChoiceItemNumbers.length}`
                : ''}
            </p>
          </div>
        </div>

        {/* Editable Exam Title & Instructions (Preserved Verbatim from Source Header) */}
        {onChangeStagedMeta && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 p-3.5 bg-[#FAF8F8] border border-stone-200 rounded-md">
            <div className="lg:col-span-5">
              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                Examination Title (Optional)
              </label>
              <input
                type="text"
                value={staged.examTitle || ''}
                onChange={(e) => onChangeStagedMeta({ examTitle: e.target.value })}
                placeholder={`e.g. ${subjectHeader} — ${term} Periodical Examination`}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
              />
            </div>
            <div className="lg:col-span-7">
              <label className="block text-[11px] font-semibold text-stone-700 mb-1">
                General Exam Directions / Instructions (Preserved Verbatim)
              </label>
              <input
                type="text"
                value={staged.examInstructions || ''}
                onChange={(e) => onChangeStagedMeta({ examInstructions: e.target.value })}
                placeholder="e.g. Directions: Read each question carefully and choose the letter of the best answer."
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
              />
            </div>
          </div>
        )}

        {/* Validation Alerts: Unverified Answers, Missing Numbers, TOS Discrepancy, Uncertain OCR */}
        {(validation.unverifiedAnswerItemNumbers.length > 0 ||
          validation.uncertainOcrItemNumbers.length > 0 ||
          validation.tosCountMismatch ||
          validation.missingQuestionNumbers.length > 0) && (
          <div className="space-y-2">
            {validation.unverifiedAnswerItemNumbers.length > 0 && (
              <div className="flex flex-wrap items-start justify-between gap-3 p-3 bg-amber-50 border border-amber-300 rounded-md text-xs text-amber-950">
                <div className="flex items-start gap-2 max-w-3xl">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      {validation.unverifiedAnswerItemNumbers.length} item
                      {validation.unverifiedAnswerItemNumbers.length === 1 ? '' : 's'} had no
                      answer key in the uploaded document.
                    </p>
                    <p className="text-[11px] text-amber-900 mt-0.5">
                      SUKOD never guesses missing answers. Click A, B, C, or D on each highlighted
                      question below to confirm its verified answer key before publishing.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setFilterMode((prev) => (prev === 'needs_review' ? 'all' : 'needs_review'))
                  }
                  className="px-3 py-1.5 text-xs font-semibold bg-amber-800 text-white rounded hover:bg-amber-900 whitespace-nowrap cursor-pointer"
                >
                  {filterMode === 'needs_review'
                    ? 'Show All Items'
                    : `Review Flagged (${reviewIssueCount})`}
                </button>
              </div>
            )}

            {validation.uncertainOcrItemNumbers.length > 0 && (
              <div className="flex items-start gap-2 p-3 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-950">
                <FileWarning className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">
                    {validation.uncertainOcrItemNumbers.length} scanned item
                    {validation.uncertainOcrItemNumbers.length === 1 ? '' : 's'} flagged for blurry
                    or uncertain OCR text (#
                    {validation.uncertainOcrItemNumbers.slice(0, 12).join(', #')}).
                  </p>
                  <p className="text-[11px] text-rose-900 mt-0.5">
                    Please double-check those items against your scanned original and click "Mark
                    Verified" once confirmed.
                  </p>
                </div>
              </div>
            )}

            {(validation.tosCountMismatch || validation.tosUnmatchedItemNumbers.length > 0) && (
              <div className="flex items-start gap-2 p-3 bg-[#FEFAEE] border border-[#E8D5A3] rounded-md text-xs text-[#6B4605]">
                <AlertTriangle className="w-4 h-4 text-[#93640C] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">
                    TOS Alignment Check: {validation.tosMatchedCount} of {validation.totalItems}{' '}
                    questions matched the uploaded TOS ({validation.tosExpectedItemCount} TOS items
                    expected).
                  </p>
                  {validation.tosUnmatchedItemNumbers.length > 0 && (
                    <p className="text-[11px] mt-0.5">
                      Unmatched question numbers (left unmapped without guessing): #
                      {validation.tosUnmatchedItemNumbers.slice(0, 15).join(', #')}
                      {validation.tosUnmatchedItemNumbers.length > 15 ? '…' : ''}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TOS Recognition & Cognitive Level Distribution */}
        {tosSummary.cognitiveBreakdown.length > 0 && (
          <div className="p-3.5 bg-[#FEFAEE] border border-[#E8D5A3] rounded-md space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpenCheck className="w-4 h-4 text-[#93640C] shrink-0" />
                <span className="text-xs font-bold text-[#6B4605]">
                  TOS Mapping &amp; Cognitive Level Distribution (
                  {tosSummary.recognizedEntries.length} competencies
                  {staged.stagedTosSourceName ? ` · ${staged.stagedTosSourceName}` : ''})
                </span>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6B4605] cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyRecognizedTos}
                  onChange={(e) => setApplyRecognizedTos(e.target.checked)}
                  className="accent-[#661224]"
                />
                Save TOS mapping with this examination
              </label>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              {tosSummary.cognitiveBreakdown.map((row) => (
                <div
                  key={row.level}
                  className="bg-white border border-[#E8D5A3] rounded px-2.5 py-2"
                >
                  <p className="text-[11px] font-semibold text-stone-800">{row.level}</p>
                  <p className="text-xs font-mono tabular-nums font-bold text-[#661224] mt-0.5">
                    {row.count} item{row.count === 1 ? '' : 's'} ({row.percentage}%)
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filter & Approval Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-stone-200">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-0.5 bg-stone-200/80 rounded-md">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                  filterMode === 'all'
                    ? 'bg-white text-[#661224] shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <Filter className="w-3 h-3" />
                All Items ({staged.questions.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('needs_review')}
                className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                  filterMode === 'needs_review'
                    ? 'bg-white text-amber-800 shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <AlertTriangle className="w-3 h-3" />
                Needs Review ({reviewIssueCount})
              </button>
              {validation.tosUnmatchedItemNumbers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterMode('unmatched_tos')}
                  className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                    filterMode === 'unmatched_tos'
                      ? 'bg-white text-[#661224] shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  Unmatched TOS ({validation.tosUnmatchedItemNumbers.length})
                </button>
              )}
            </div>

            {validation.duplicateQuestionItemNumbers.length > 0 && (
              <button
                type="button"
                onClick={handleRemoveDuplicates}
                className="px-2.5 py-1 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded hover:bg-rose-100 cursor-pointer"
              >
                Remove {validation.duplicateQuestionItemNumbers.length} Duplicate
                {validation.duplicateQuestionItemNumbers.length === 1 ? '' : 's'}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onDiscard}
              className="px-3.5 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={staged.questions.length === 0}
              onClick={handleTriggerSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {confirmUnverifiedSave
                ? 'Confirm & Publish Examination (Include Flagged Items)'
                : `Approve & Publish Examination (${staged.questions.length} Items)`}
            </button>
          </div>
        </div>

        {confirmUnverifiedSave && (
          <div className="p-3 bg-amber-50 border border-amber-300 rounded-md text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>{reviewIssueCount} item{reviewIssueCount === 1 ? '' : 's'}</strong> still
              need teacher verification (unverified answer keys, missing choices, or uncertain OCR).
              Click{' '}
              <strong>"Confirm &amp; Publish Examination (Include Flagged Items)"</strong> to save
              now and finish verifying later, or fix them below first.
            </span>
            <button
              type="button"
              onClick={() => setConfirmUnverifiedSave(false)}
              className="text-xs font-semibold text-[#661224] underline cursor-pointer"
            >
              Keep Reviewing
            </button>
          </div>
        )}

        {/* Main Content: Optional Side-by-Side Original Source + Editable Question Preview */}
        <div
          className={
            showSideBySide ? 'grid grid-cols-1 xl:grid-cols-12 gap-4 items-start' : 'block'
          }
        >
          {showSideBySide && (
            <div className="xl:col-span-5 border border-stone-300 rounded-md overflow-hidden bg-[#FAF8F8]">
              <div className="px-3.5 py-2.5 bg-stone-800 text-white text-xs font-semibold flex items-center justify-between">
                <span>Original Source Text (Verbatim Reference)</span>
                <span className="font-mono text-[10px] text-stone-300">Read-only</span>
              </div>
              <div className="max-h-[560px] overflow-y-auto p-3.5">
                {staged.rawExtractedText ? (
                  <pre className="text-[11px] leading-relaxed text-stone-800 whitespace-pre-wrap font-mono">
                    {staged.rawExtractedText}
                  </pre>
                ) : (
                  <div className="space-y-3">
                    {staged.questions.map((q) => (
                      <div
                        key={`orig-${q.id}`}
                        className="p-2.5 bg-white border border-stone-200 rounded text-[11px] font-mono text-stone-800 whitespace-pre-wrap"
                      >
                        {q.rawSourceSnippet ||
                          `${q.originalQuestionNumber ?? q.itemNumber}. ${q.questionText}\nA. ${
                            q.choices.A
                          }\nB. ${q.choices.B}\nC. ${q.choices.C}\nD. ${q.choices.D}`}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Editable Question Preview List */}
          <div
            className={`${
              showSideBySide ? 'xl:col-span-7' : ''
            } max-h-[560px] overflow-y-auto border border-stone-200 rounded-md divide-y divide-stone-200`}
          >
            {visibleQuestions.length === 0 ? (
              <div className="p-8 text-center text-xs text-stone-500">
                {filterMode === 'needs_review'
                  ? 'All extracted questions have been verified and passed validation checks.'
                  : filterMode === 'unmatched_tos'
                  ? 'All questions matched the uploaded Table of Specifications.'
                  : 'No questions left in preview.'}
              </div>
            ) : (
              visibleQuestions.map((q) => {
                const origNum = q.originalQuestionNumber ?? q.itemNumber;
                const needsAnswer =
                  q.answerVerified === false || q.verificationStatus === 'needs_review';
                const hasMissingChoice = validation.missingChoiceItemNumbers.includes(origNum);
                const isDuplicate = validation.duplicateQuestionItemNumbers.includes(origNum);
                const isUnmatchedTos = validation.tosUnmatchedItemNumbers.includes(origNum);

                const itemPoints =
                  typeof q.points === 'number' && Number.isFinite(q.points) ? q.points : 1;
                const hasBaseline = baselineMap.has(q.id);

                return (
                  <div
                    key={q.id}
                    className={`p-3.5 space-y-2.5 ${
                      q.uncertainOcr
                        ? 'bg-rose-50/40'
                        : needsAnswer
                        ? 'bg-amber-50/40'
                        : 'bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[#661224]">
                          Original Item #{origNum}
                        </span>
                        <span className="text-[11px] font-mono font-semibold text-[#661224] bg-[#FDF5F7] border border-[#661224]/25 px-2 py-0.5 rounded">
                          {itemPoints} {itemPoints === 1 ? 'pt' : 'pts'}
                        </span>
                        {needsAnswer ? (
                          <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded">
                            Needs Answer Key
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                            Verified Key: {q.correctAnswer}
                          </span>
                        )}
                        {q.tosMatched && (
                          <span className="text-[11px] font-medium text-[#6B4605] bg-[#FEFAEE] border border-[#E8D5A3] px-2 py-0.5 rounded">
                            TOS Mapped
                          </span>
                        )}
                        {isUnmatchedTos && (
                          <span className="text-[11px] font-semibold text-stone-700 bg-stone-100 border border-stone-300 px-2 py-0.5 rounded">
                            Unmatched TOS
                          </span>
                        )}
                        {q.uncertainOcr && (
                          <button
                            type="button"
                            onClick={() => handleMarkOcrVerified(q.id)}
                            title="Click after checking against original scan"
                            className="text-[11px] font-semibold text-rose-800 bg-rose-100 border border-rose-300 px-2 py-0.5 rounded hover:bg-rose-200 cursor-pointer"
                          >
                            Uncertain OCR — Click to Mark Verified
                          </button>
                        )}
                        {hasMissingChoice && (
                          <span className="text-[11px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded">
                            Missing Choice
                          </span>
                        )}
                        {isDuplicate && (
                          <span className="text-[11px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded">
                            Duplicate Stem
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-stone-500 mr-0.5">
                          Answer:
                        </span>
                        {(['A', 'B', 'C', 'D'] as const).map((letter) => {
                          const isSelectedVerified = !needsAnswer && q.correctAnswer === letter;
                          return (
                            <button
                              key={letter}
                              type="button"
                              onClick={() => handleSelectVerifiedAnswer(q.id, letter)}
                              className={`w-7 h-7 text-xs font-mono font-bold rounded border transition-colors cursor-pointer ${
                                isSelectedVerified
                                  ? 'bg-emerald-700 text-white border-emerald-700'
                                  : 'bg-white text-stone-700 border-stone-300 hover:border-[#661224] hover:text-[#661224]'
                              }`}
                            >
                              {letter}
                            </button>
                          );
                        })}
                        {hasBaseline && (
                          <button
                            type="button"
                            onClick={() => handleResetItem(q.id)}
                            title={`Reset item #${origNum} back to extracted values`}
                            className="ml-1 inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-stone-600 bg-white border border-stone-300 rounded hover:bg-stone-50 hover:text-[#661224] cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Reset Item
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(q.id)}
                          title={`Remove item #${origNum}`}
                          className="ml-0.5 p-1.5 text-stone-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Inline Controls: Competency, Cognitive Level, Points, Answer Key Selector */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 bg-[#FAF8F8] border border-stone-200/80 rounded">
                      <div className="sm:col-span-5">
                        <label
                          htmlFor={`comp-${q.id}`}
                          className="block text-[10px] font-semibold text-stone-600 mb-0.5"
                        >
                          TOS Learning Competency
                        </label>
                        <input
                          id={`comp-${q.id}`}
                          type="text"
                          value={q.competency || ''}
                          onChange={(e) => updateQuestion(q.id, { competency: e.target.value })}
                          placeholder="Enter or verify learning competency"
                          className="w-full px-2 py-1 text-[11px] bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label
                          htmlFor={`cog-${q.id}`}
                          className="block text-[10px] font-semibold text-stone-600 mb-0.5"
                        >
                          Cognitive Level
                        </label>
                        <input
                          id={`cog-${q.id}`}
                          list={`cog-options-${q.id}`}
                          type="text"
                          value={q.cognitiveLevel || ''}
                          onChange={(e) => updateQuestion(q.id, { cognitiveLevel: e.target.value })}
                          placeholder="e.g. Remembering, Applying"
                          className="w-full px-2 py-1 text-[11px] bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                        />
                        <datalist id={`cog-options-${q.id}`}>
                          {COGNITIVE_LEVELS.map((lvl) => (
                            <option key={lvl} value={lvl} />
                          ))}
                        </datalist>
                      </div>
                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`pts-${q.id}`}
                          className="block text-[10px] font-semibold text-stone-600 mb-0.5"
                        >
                          Points
                        </label>
                        <input
                          id={`pts-${q.id}`}
                          type="number"
                          min={0}
                          step="0.5"
                          value={itemPoints}
                          onChange={(e) => handlePointsChange(q.id, e.target.value)}
                          className="w-full px-2 py-1 text-[11px] font-mono tabular-nums bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`ans-${q.id}`}
                          className="block text-[10px] font-semibold text-stone-600 mb-0.5"
                        >
                          Answer Key
                        </label>
                        <select
                          id={`ans-${q.id}`}
                          value={needsAnswer ? '' : q.correctAnswer}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === 'A' || val === 'B' || val === 'C' || val === 'D') {
                              handleSelectVerifiedAnswer(q.id, val);
                            } else {
                              handleUnsetAnswer(q.id);
                            }
                          }}
                          className="w-full px-2 py-1 text-[11px] font-mono font-semibold bg-white border border-stone-300 rounded focus:outline-none focus:border-[#661224]"
                        >
                          <option value="">— Unset</option>
                          <option value="A">A</option>
                          <option value="B">B</option>
                          <option value="C">C</option>
                          <option value="D">D</option>
                        </select>
                      </div>
                    </div>

                    <textarea
                      rows={2}
                      value={q.questionText}
                      onChange={(e) => updateQuestion(q.id, { questionText: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs text-stone-900 bg-white border border-stone-300 rounded whitespace-pre-line focus:outline-none focus:border-[#661224]"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(['A', 'B', 'C', 'D'] as const).map((letter) => (
                        <div key={letter} className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-stone-600 w-5 shrink-0">
                            {letter}.
                          </span>
                          <input
                            type="text"
                            value={q.choices[letter]}
                            onChange={(e) => updateChoice(q.id, letter, e.target.value)}
                            className={`flex-1 min-w-0 px-2 py-1 text-xs border rounded focus:outline-none focus:border-[#661224] ${
                              !needsAnswer && q.correctAnswer === letter
                                ? 'bg-emerald-50/70 border-emerald-300 font-medium text-emerald-950'
                                : 'bg-white border-stone-300 text-stone-800'
                            }`}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
