import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  connectGoogleDrive,
  disconnectGoogleDrive,
  downloadGoogleDriveFileViaApi,
  extractGoogleDriveFileId,
  getDriveAuthState,
  listGoogleDriveQuestionnaires,
  subscribeDriveAuthReset,
  type DriveAuthState,
  type GoogleDriveDownloadResult,
  type GoogleDriveFileItem,
} from '../services/googleDriveService';

interface GoogleDrivePickerPanelProps {
  mode: 'questionnaire' | 'tos';
  loading: boolean;
  urlValue: string;
  onUrlChange: (val: string) => void;
  onSubmitLink: (e: React.FormEvent, accessToken: string | null) => void;
  onSelectDriveFile: (downloaded: GoogleDriveDownloadResult) => Promise<void>;
  progressMessage?: string;
  elapsedSec?: number;
  progressPct?: number;
}

const GoogleGLogo: React.FC = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45c-.28 1.49-1.12 2.75-2.38 3.6v2.99h3.85c2.25-2.07 3.57-5.13 3.57-8.62z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.85-2.99c-1.07.72-2.44 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.28v3.08C3.25 21.27 7.31 24 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.25 14.28c-.24-.72-.38-1.49-.38-2.28s.14-1.56.38-2.28V6.64H1.28C.47 8.25 0 10.07 0 12s.47 3.75 1.28 5.36l3.97-3.08z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.73 1.28 6.64l3.97 3.08c.95-2.85 3.61-4.97 6.75-4.97z"
    />
  </svg>
);

function formatFileSize(sizeStr?: string): string {
  const n = Number(sizeStr);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export const GoogleDrivePickerPanel: React.FC<GoogleDrivePickerPanelProps> = ({
  mode,
  loading,
  urlValue,
  onUrlChange,
  onSubmitLink,
  onSelectDriveFile,
  progressMessage,
  elapsedSec = 0,
  progressPct = 30,
}) => {
  const [authState, setAuthState] = useState<DriveAuthState>(() => getDriveAuthState());
  const [connecting, setConnecting] = useState(false);
  const [driveFiles, setDriveFiles] = useState<GoogleDriveFileItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [driveError, setDriveError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeDriveAuthReset((next) => {
      setAuthState(next);
      if (!next.connected) {
        setDriveFiles([]);
      }
    });
    return unsub;
  }, []);

  const loadFiles = async (token: string, query = '') => {
    setLoadingFiles(true);
    setDriveError(null);
    try {
      const files = await listGoogleDriveQuestionnaires(token, query);
      setDriveFiles(files);
    } catch (err) {
      setAuthState(getDriveAuthState());
      setDriveError(err instanceof Error ? err.message : 'Could not load Google Drive files.');
    } finally {
      setLoadingFiles(false);
    }
  };

  useEffect(() => {
    if (authState.connected && authState.accessToken && driveFiles.length === 0) {
      void loadFiles(authState.accessToken, '');
    }
  }, [authState.connected, authState.accessToken]);

  const handleConnect = async () => {
    setConnecting(true);
    setDriveError(null);
    try {
      const next = await connectGoogleDrive();
      setAuthState(next);
      if (next.accessToken) {
        await loadFiles(next.accessToken, searchQuery);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Drive sign-in was cancelled.';
      if (!/popup-closed-by-user/i.test(msg)) {
        setDriveError(msg);
      }
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = () => {
    const next = disconnectGoogleDrive();
    setAuthState(next);
    setDriveFiles([]);
    setDriveError(null);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (authState.accessToken) {
      void loadFiles(authState.accessToken, searchQuery);
    }
  };

  const handlePickFile = async (file: GoogleDriveFileItem) => {
    if (!authState.accessToken || loading || downloadingId) return;
    setDownloadingId(file.id);
    setDriveError(null);
    try {
      const downloaded = await downloadGoogleDriveFileViaApi(file.id, authState.accessToken);
      await onSelectDriveFile(downloaded);
    } catch (err) {
      setAuthState(getDriveAuthState());
      setDriveError(
        err instanceof Error ? err.message : `Failed to download "${file.name}" from Google Drive.`
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const detectedFileId = extractGoogleDriveFileId(urlValue);

  const renderFormatIcon = (label: string) => {
    if (label === 'XLSX' || label === 'Google Sheet' || label === 'CSV') {
      return <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />;
    }
    if (label === 'JPG' || label === 'PNG') {
      return <ImageIcon className="w-4 h-4 text-amber-700 shrink-0" />;
    }
    return <FileText className="w-4 h-4 text-[#661224] shrink-0" />;
  };

  return (
    <div className="space-y-4">
      {/* Option A: Connect Google Drive & Browse Files */}
      <div className="border border-stone-200 rounded-md bg-[#FAF8F8] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
              <FolderOpen className="w-3.5 h-3.5 text-[#661224]" />
              Browse Your Google Drive ({mode === 'questionnaire' ? 'Questionnaires' : 'TOS Files'})
            </p>
            <p className="text-[11px] text-stone-500 mt-0.5">
              Works with both private and shared PDF, DOCX, DOC, Google Docs, Sheets, XLSX, CSV, TXT, JPG, and PNG files (exact original content preserved).
            </p>
          </div>

          {!authState.connected ? (
            <button
              type="button"
              onClick={handleConnect}
              disabled={connecting || loading}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#3c4043] bg-white border border-[#dadce0] rounded hover:bg-[#f8f9fa] hover:border-[#d2e3fc] shadow-2xs transition-colors disabled:opacity-50 cursor-pointer"
            >
              {connecting ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#4285F4]" />
              ) : (
                <GoogleGLogo />
              )}
              <span>Sign in with Google</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded">
                <CheckCircle2 className="w-3 h-3" />
                {authState.userEmail || 'Drive Connected'}
              </span>
              <button
                type="button"
                onClick={() =>
                  authState.accessToken && void loadFiles(authState.accessToken, searchQuery)
                }
                disabled={loadingFiles || loading}
                title="Refresh Drive files"
                className="p-1.5 text-stone-600 hover:text-[#661224] bg-white border border-stone-200 rounded cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={loading}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-stone-600 hover:text-red-700 bg-white border border-stone-200 rounded cursor-pointer"
              >
                <LogOut className="w-3 h-3" />
                Disconnect
              </button>
            </div>
          )}
        </div>

        {driveError && (
          <div className="flex items-start gap-2 p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-800">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{driveError}</span>
          </div>
        )}

        {authState.connected && (
          <div className="space-y-2.5">
            <form onSubmit={handleSearchSubmit} className="flex gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    mode === 'questionnaire'
                      ? 'Search questionnaires in Google Drive (e.g. English, Term 1, Exam)...'
                      : 'Search TOS files in Google Drive...'
                  }
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
                />
              </div>
              <button
                type="submit"
                disabled={loadingFiles}
                className="px-3 py-1.5 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
              >
                Search
              </button>
            </form>

            <div className="max-h-52 overflow-y-auto bg-white border border-stone-200 rounded-md divide-y divide-stone-100">
              {loadingFiles ? (
                <div className="p-6 flex items-center justify-center gap-2 text-xs text-stone-500">
                  <Loader2 className="w-4 h-4 animate-spin text-[#661224]" />
                  <span>Loading compatible files from your Google Drive...</span>
                </div>
              ) : driveFiles.length === 0 ? (
                <div className="p-5 text-center text-xs text-stone-500">
                  No matching PDF, DOCX, DOC, Google Docs, Sheets, XLSX, TXT, JPG, or PNG files found.
                </div>
              ) : (
                driveFiles.map((file) => {
                  const isBusy = downloadingId === file.id;
                  return (
                    <div
                      key={file.id}
                      className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-[#FDF5F7]/60 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {renderFormatIcon(file.formatLabel)}
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-stone-900 truncate" title={file.name}>
                            {file.name}
                          </p>
                          <p className="text-[11px] text-stone-500 flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-[#661224]">
                              {file.formatLabel}
                            </span>
                            {file.modifiedTime && (
                              <>
                                <span>·</span>
                                <span>{formatShortDate(file.modifiedTime)}</span>
                              </>
                            )}
                            {file.size && (
                              <>
                                <span>·</span>
                                <span>{formatFileSize(file.size)}</span>
                              </>
                            )}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={loading || Boolean(downloadingId)}
                        onClick={() => void handlePickFile(file)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#661224] rounded hover:bg-[#7B162C] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isBusy ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin" />
                            Reading...
                          </>
                        ) : (
                          'Import'
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Option B: Paste Google Drive / Docs / Sheets Share Link */}
      <form
        onSubmit={(e) => onSubmitLink(e, authState.accessToken)}
        className="space-y-2 pt-1 border-t border-stone-200"
      >
        <div className="flex flex-wrap items-center justify-between gap-1">
          <label className="block text-xs font-semibold text-stone-700">
            Or Paste a Google Drive / Docs / Sheets Link
          </label>
          {detectedFileId && (
            <span className="text-[11px] font-mono text-emerald-700">
              File ID detected: {detectedFileId.slice(0, 12)}…
            </span>
          )}
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            required
            value={urlValue}
            onChange={(e) => onUrlChange(e.target.value)}
            placeholder={
              mode === 'questionnaire'
                ? 'https://docs.google.com/document/d/... or https://drive.google.com/file/d/...'
                : 'https://docs.google.com/spreadsheets/d/... or https://drive.google.com/file/d/...'
            }
            className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-stone-300 rounded-md focus:outline-none focus:border-[#661224]"
          />
          <button
            type="submit"
            disabled={loading || Boolean(downloadingId)}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
            {mode === 'questionnaire' ? 'Extract from Link' : 'Import TOS Link'}
          </button>
        </div>
        <p className="text-[11px] text-stone-500">
          {authState.connected
            ? 'Signed in with Google Drive — private and shared files you can access will download via the official Google Drive API.'
            : 'Public links ("Anyone with the link") work directly. For private or DepEd-restricted Drive files, click "Sign in with Google" above.'}
        </p>

        {loading && (
          <div className="p-2.5 bg-[#FDF5F7] border border-[#661224]/20 rounded-md space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-[#661224]">
              <span>{progressMessage || 'Retrieving & processing document...'}</span>
              <span className="font-mono">{elapsedSec.toFixed(1)}s</span>
            </div>
            <div className="w-full h-1.5 bg-stone-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#661224] transition-all duration-300"
                style={{ width: `${Math.min(96, Math.max(12, progressPct))}%` }}
              />
            </div>
          </div>
        )}
      </form>
    </div>
  );
};
