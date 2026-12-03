import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Link2,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  Department,
  SectionAssessment,
  SHS_SUBJECT_CATEGORIES,
  SHSSubjectCategory,
  TermOption,
  UserAccount,
} from '../types/assessment';
import {
  downloadOfficialTemplate,
  parseAssessmentBuffer,
  parseAssessmentExcelFile,
  ParsedExcelResult,
} from '../utils/excelService';
import { computeSectionMetrics, formatPct } from '../utils/calculations';
import {
  fetchGoogleDocumentDirectlyInBrowser,
  safeParseJsonResponse,
} from '../utils/documentParsers';
import { SCHOOL_YEAR } from '../data/seedData';

interface UploadExcelModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeAccount: UserAccount;
  currentTerm: TermOption;
  onImportRecords: (records: SectionAssessment[], replaceExisting: boolean) => void;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export const UploadExcelModal: React.FC<UploadExcelModalProps> = ({
  isOpen,
  onClose,
  activeAccount,
  currentTerm,
  onImportRecords,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sourceMode, setSourceMode] = useState<'local' | 'google'>('local');
  const [googleUrl, setGoogleUrl] = useState('');
  const [selectedTerm, setSelectedTerm] = useState<TermOption>(currentTerm);
  const [department, setDepartment] = useState<Department>(activeAccount.department || 'JHS');
  const [shsCategory, setShsCategory] = useState<SHSSubjectCategory>('Core Subject');
  const [overrideSubject, setOverrideSubject] = useState('');
  const [revealImmediately, setRevealImmediately] = useState(true);
  const [replaceMatching, setReplaceMatching] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [parsedResult, setParsedResult] = useState<ParsedExcelResult | null>(null);
  const [fileName, setFileName] = useState<string>('');

  if (!isOpen) return null;

  const parseOptions = {
    term: selectedTerm,
    schoolYear: SCHOOL_YEAR,
    defaultTeacherId:
      activeAccount.role === 'teacher' ? activeAccount.id : 'teacher-english',
    defaultTeacherProfile: activeAccount.profile,
    overrideSubjectHeader: overrideSubject.trim() || undefined,
    defaultDepartment: department,
    defaultShsCategory: department === 'SHS' ? shsCategory : undefined,
  };

  const handleFile = async (file: File) => {
    setErrorMsg(null);
    setIsParsing(true);
    setFileName(file.name);
    try {
      const result = await parseAssessmentExcelFile(file, parseOptions);
      if (result.records.length === 0) {
        setErrorMsg(
          'No section rows or student exam scores were detected in this file. Please download the official Barobo NHS Excel template to check the expected headers.'
        );
        setParsedResult(null);
      } else {
        setParsedResult(result);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Failed to read spreadsheet: ${err.message}`
          : 'Failed to parse the uploaded Excel file.'
      );
      setParsedResult(null);
    } finally {
      setIsParsing(false);
    }
  };

  const handleGoogleLinkFetch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!googleUrl.trim()) return;
    setErrorMsg(null);
    setIsParsing(true);
    try {
      let buffer: ArrayBuffer | null = null;
      let resolvedName = 'Google_Sheet_Assessment.xlsx';

      try {
        const res = await fetch('/api/fetch-google-file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ googleUrl: googleUrl.trim(), preferFormat: 'excel' }),
        });
        const parsed = await safeParseJsonResponse<{
          fileBase64?: string;
          fileName?: string;
          error?: string;
        }>(res);
        if (parsed.ok && parsed.data?.fileBase64) {
          buffer = base64ToArrayBuffer(parsed.data.fileBase64);
          resolvedName = parsed.data.fileName || resolvedName;
        } else if (parsed.status === 400 && (parsed.data?.error || parsed.errorText)) {
          throw new Error(parsed.data?.error || parsed.errorText);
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
      }

      if (!buffer) {
        const direct = await fetchGoogleDocumentDirectlyInBrowser(googleUrl.trim());
        if (direct.buffer) {
          buffer = direct.buffer;
          resolvedName = direct.fileName || resolvedName;
        } else {
          throw new Error('Could not download spreadsheet data from that Google link.');
        }
      }

      setFileName(resolvedName);
      const result = parseAssessmentBuffer(buffer, resolvedName, parseOptions);
      if (result.records.length === 0) {
        setErrorMsg(
          'Connected to Google link, but no matching Barobo NHS assessment rows were found in the sheets.'
        );
        setParsedResult(null);
      } else {
        setParsedResult(result);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to import Google Sheets / Drive link.'
      );
      setParsedResult(null);
    } finally {
      setIsParsing(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  const handleConfirmImport = () => {
    if (!parsedResult || parsedResult.records.length === 0) return;
    const finalized = parsedResult.records.map((rec) => ({
      ...rec,
      term: selectedTerm,
      department,
      shsCategory: department === 'SHS' ? shsCategory : undefined,
      examStatus: revealImmediately ? ('completed' as const) : ('pending' as const),
    }));
    onImportRecords(finalized, replaceMatching);
    setParsedResult(null);
    setFileName('');
    setGoogleUrl('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4">
      <div className="bg-white border border-stone-200 rounded-lg w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start sm:items-center justify-between gap-2 px-4 sm:px-6 py-3.5 sm:py-4 bg-[#661224] text-white border-b-2 border-[#C99422]">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold">
              Upload Assessment Data (Local File or Google Link)
            </h2>
            <p className="text-[11px] sm:text-xs text-rose-100 mt-0.5">
              Supports Barobo NHS Excel workbooks (.xlsx / .xls / .csv) and pasted Google Sheets / Drive share links
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload dialog"
            className="p-1.5 text-rose-100 hover:text-white hover:bg-white/10 rounded transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5">
          {/* Import Configuration Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Assessment Term
              </label>
              <select
                value={selectedTerm}
                onChange={(e) => setSelectedTerm(e.target.value as TermOption)}
                className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
              >
                <option value="Term 1">Term 1 ({SCHOOL_YEAR})</option>
                <option value="Term 2">Term 2 ({SCHOOL_YEAR})</option>
                <option value="Term 3">Term 3 ({SCHOOL_YEAR})</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Department
              </label>
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value as Department)}
                className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
              >
                <option value="JHS">JHS (Junior High School)</option>
                <option value="SHS">SHS (Senior High School)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                Subject Header Override
              </label>
              <input
                type="text"
                value={overrideSubject}
                onChange={(e) => setOverrideSubject(e.target.value)}
                placeholder="Auto-detect (e.g. ENGLISH - 7)"
                className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
              />
            </div>
          </div>

          {department === 'SHS' && (
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">
                SHS Subject Category
              </label>
              <select
                value={shsCategory}
                onChange={(e) => setShsCategory(e.target.value as SHSSubjectCategory)}
                className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
              >
                {SHS_SUBJECT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Source Switcher: Local File vs Google Link */}
          <div className="inline-flex items-center p-0.5 bg-stone-200/80 rounded-md">
            <button
              type="button"
              onClick={() => setSourceMode('local')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                sourceMode === 'local'
                  ? 'bg-white text-[#661224] shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              Local Excel File
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('google')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                sourceMode === 'google'
                  ? 'bg-white text-[#661224] shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              Paste Google Link
            </button>
          </div>

          {sourceMode === 'local' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-lg p-7 text-center cursor-pointer transition-colors ${
                isDragging
                  ? 'border-[#661224] bg-[#FDF5F7]'
                  : 'border-stone-300 hover:border-[#661224]/60 hover:bg-stone-50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFile(file);
                  e.target.value = '';
                }}
              />
              {isParsing ? (
                <Loader2 className="w-8 h-8 text-[#661224] mx-auto animate-spin" />
              ) : (
                <Upload className="w-8 h-8 text-[#661224] mx-auto" />
              )}
              <p className="mt-3 text-sm font-semibold text-stone-800">
                {isParsing
                  ? 'Reading and validating spreadsheet...'
                  : fileName
                  ? `Selected: ${fileName}`
                  : 'Click to choose your Excel file or drag and drop here'}
              </p>
              <p className="mt-1 text-xs text-stone-500">
                Upload BAROBO NHS Assessment Data (.xlsx) or a raw student score sheet (.xlsx / .csv)
              </p>
            </div>
          ) : (
            <form onSubmit={handleGoogleLinkFetch} className="space-y-2.5">
              <label className="block text-xs font-semibold text-stone-700">
                Paste Google Sheets or Google Drive File Link
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  required
                  value={googleUrl}
                  onChange={(e) => setGoogleUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/... or https://drive.google.com/file/d/..."
                  className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
                <button
                  type="submit"
                  disabled={isParsing}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isParsing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  Fetch &amp; Preview
                </button>
              </div>
              <p className="text-[11px] text-stone-500">
                Make sure the Google Sheet or Drive file is shared as &quot;Anyone with the link can view&quot;.
              </p>
            </form>
          )}

          {/* Download Template Helper */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#FAF8F8] border border-stone-200 rounded-md">
            <div className="text-xs text-stone-600">
              Need a ready-to-upload sample workbook matching the official Barobo NHS format?
            </div>
            <button
              type="button"
              onClick={downloadOfficialTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#661224] bg-white border border-[#661224]/30 rounded hover:bg-[#FDF5F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Official Template (.xlsx)
            </button>
          </div>

          {/* Error Feedback */}
          {errorMsg && (
            <div className="flex items-start gap-2.5 p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Parsed Preview */}
          {parsedResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>
                    Detected {parsedResult.records.length} section record
                    {parsedResult.records.length === 1 ? '' : 's'} (
                    {parsedResult.mode === 'raw-scores'
                      ? 'Raw Student Exam Scores'
                      : 'Barobo NHS Summary Sheet'}
                    )
                  </span>
                </div>
                <span className="text-[11px] text-stone-500">
                  Sheets: {parsedResult.sheetNames.join(', ')}
                </span>
              </div>

              <div className="overflow-x-auto border border-stone-200 rounded-md">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#661224] text-white">
                      <th className="px-3 py-2 text-left">Subject</th>
                      <th className="px-3 py-2 text-left">Section</th>
                      <th className="px-3 py-2 text-right">Actual Takers</th>
                      <th className="px-3 py-2 text-right">MPS</th>
                      <th className="px-3 py-2 text-right">Total N</th>
                      <th className="px-3 py-2 text-right">P-SCORE</th>
                      <th className="px-3 py-2 text-right">Skewness</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsedResult.records.map((rec, i) => {
                      const m = computeSectionMetrics(rec);
                      return (
                        <tr
                          key={rec.id}
                          className={i % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white'}
                        >
                          <td className="border-t border-stone-200 px-3 py-2 font-semibold text-stone-800">
                            {rec.subjectHeader}
                          </td>
                          <td className="border-t border-stone-200 px-3 py-2 font-semibold text-[#661224]">
                            {rec.section}
                          </td>
                          <td className="border-t border-stone-200 px-3 py-2 text-right font-mono tabular-nums">
                            {rec.actualTakers}
                          </td>
                          <td className="border-t border-stone-200 px-3 py-2 text-right font-mono tabular-nums bg-[#FEFAEE] text-[#93640C] font-semibold">
                            {formatPct(m.mps)}
                          </td>
                          <td className="border-t border-stone-200 px-3 py-2 text-right font-mono tabular-nums">
                            {m.totalNOfTakers}
                          </td>
                          <td className="border-t border-stone-200 px-3 py-2 text-right font-mono tabular-nums bg-[#FEFAEE] text-[#93640C] font-semibold">
                            {m.pScore.toFixed(2)}
                          </td>
                          <td className="border-t border-stone-200 px-3 py-2 text-right font-mono tabular-nums">
                            {m.skewness.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={revealImmediately}
                    onChange={(e) => setRevealImmediately(e.target.checked)}
                    className="accent-[#661224]"
                  />
                  <span>
                    Reveal results immediately in Teacher Account &amp; Admin Consolidated Dashboard
                  </span>
                </label>
                <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replaceMatching}
                    onChange={(e) => setReplaceMatching(e.target.checked)}
                    className="accent-[#661224]"
                  />
                  <span>
                    Update existing rows if Subject + Section + Term already exists
                  </span>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3.5 bg-[#FAF8F8] border-t border-stone-200 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 sm:flex-initial px-4 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!parsedResult || parsedResult.records.length === 0}
            onClick={handleConfirmImport}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Import &amp; {revealImmediately ? 'Reveal Table' : 'Save as Pending'}
          </button>
        </div>
      </div>
    </div>
  );
};
