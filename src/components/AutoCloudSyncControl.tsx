import React, { useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { CloudSyncStatus } from '../services/cloudSyncService';

export interface AutoCloudSyncSharedProps {
  firebaseUser: User | null;
  autoCloudSyncEnabled: boolean;
  status: CloudSyncStatus;
  lastSyncedAt: string | null;
  error: string | null;
  busy: boolean;
  pendingLocalChanges: number;
  needsAnonymousAuthSetup?: boolean;
  onRetryAutoConnect: () => void;
  onSignInGoogleSync?: () => void;
  onSyncNow: () => void;
  onDismissError: () => void;
}

const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Syncing automatically...';
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return 'Recently synced';
    return date.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return 'Recently synced';
  }
}

function getStatusSummary(
  firebaseUser: User | null,
  status: CloudSyncStatus
): { label: string; toneClass: string } {
  if (status === 'connecting' || status === 'syncing') {
    return { label: 'Auto-Syncing to Cloud...', toneClass: 'text-[#661224]' };
  }
  if (status === 'error') {
    return { label: 'Sync Attention Needed', toneClass: 'text-red-700' };
  }
  if (firebaseUser) {
    return { label: 'Always-On Auto Cloud Sync Active', toneClass: 'text-emerald-700' };
  }
  return { label: 'Connecting to Cloud...', toneClass: 'text-[#93640C]' };
}

/**
 * Compact header button + popover for Always-On Auto Cloud Sync (no Google sign-in required).
 */
export const AutoCloudSyncControl: React.FC<AutoCloudSyncSharedProps> = ({
  firebaseUser,
  status,
  lastSyncedAt,
  error,
  busy,
  pendingLocalChanges,
  needsAnonymousAuthSetup = false,
  onRetryAutoConnect,
  onSignInGoogleSync,
  onSyncNow,
  onDismissError,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const isConnected = Boolean(firebaseUser);
  const summary = getStatusSummary(firebaseUser, status);

  const buttonClasses =
    status === 'error'
      ? 'border-red-300 bg-red-50 text-red-800 hover:bg-red-100/70'
      : isConnected
      ? 'border-emerald-300/80 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-50'
      : 'border-[#DFC47F] bg-[#FEFAEE] text-[#6B4605] hover:bg-[#FBF1D6]';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Auto Cloud Sync status"
        className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 text-xs font-semibold border rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${buttonClasses}`}
      >
        {busy || status === 'syncing' || status === 'connecting' ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[#661224]" />
        ) : status === 'error' ? (
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-red-600" />
        ) : isConnected ? (
          <Cloud className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
        ) : (
          <CloudOff className="w-3.5 h-3.5 shrink-0 text-[#93640C]" />
        )}
        <span className="hidden lg:inline">Auto Cloud Sync</span>
        <span className="hidden sm:inline lg:hidden">Auto Sync</span>
        <span className="sm:hidden text-[11px]">Sync</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Auto Cloud Sync"
          className="absolute right-0 mt-2 w-[320px] sm:w-[360px] bg-white border border-stone-200 rounded-lg shadow-xl z-50 overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 bg-[#FAF8F8] border-b border-stone-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Cloud className="w-4 h-4 text-[#661224] shrink-0" />
              <div className="min-w-0">
                <h3 className="text-xs font-bold text-stone-900">
                  Auto Cloud Sync
                </h3>
                <p className={`text-[11px] font-medium truncate ${summary.toneClass}`}>
                  {summary.label}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Auto Cloud Sync panel"
              className="p-1 text-stone-400 hover:text-stone-700 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Body */}
          <div className="p-4 space-y-3.5 text-xs">
            {error && (
              <div className="flex items-start justify-between gap-2 p-2.5 rounded-md bg-red-50 border border-red-200 text-red-800 text-[11px] leading-snug">
                <div className="flex items-start gap-1.5 min-w-0">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-600" />
                  <span>{error}</span>
                </div>
                <button
                  type="button"
                  onClick={onDismissError}
                  aria-label="Dismiss error"
                  className="text-red-500 hover:text-red-800 shrink-0 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {needsAnonymousAuthSetup ? (
              <div className="space-y-3">
                <p className="text-stone-700 leading-relaxed">
                  One-time Firebase Console step for automatic sign-in without Google login:
                </p>
                <ol className="list-decimal list-inside space-y-1 text-[11px] text-stone-600 bg-[#FAF8F8] border border-stone-200 rounded-md p-2.5">
                  <li>Open Firebase Console Authentication providers</li>
                  <li>Click <strong>Add new provider</strong> → <strong>Anonymous</strong></li>
                  <li>Toggle <strong>Enable</strong> and click <strong>Save</strong></li>
                </ol>
                <div className="space-y-2">
                  {onSignInGoogleSync && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onSignInGoogleSync}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <Cloud className="w-3.5 h-3.5" />
                      <span>{busy ? 'Connecting...' : 'Save & Sync Now (Google)'}</span>
                    </button>
                  )}
                  <div className="flex items-center gap-2">
                    <a
                      href={FIREBASE_AUTH_PROVIDERS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#661224] bg-[#FDF5F7] border border-[#661224]/30 rounded-md hover:bg-[#F9E7EC] transition-colors"
                    >
                      <span>Enable Anonymous Auth</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onRetryAutoConnect}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 disabled:opacity-60 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                      <span>Retry</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3.5">
                <div className="p-2.5 rounded-md bg-[#FAF8F8] border border-stone-200 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-stone-900">
                      Automatic Cloud Connection
                    </p>
                    <p className="text-[11px] text-stone-500">
                      Always enabled — no Google sign-in required
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-700 shrink-0">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Always On
                  </span>
                </div>

                <p className="text-[11px] text-stone-600 leading-relaxed">
                  Changes made in Preview mode (including the 2210×315 SUKOD banner,
                  questionnaires, TOS, schedules, and scores) automatically save to Cloud
                  Firestore and appear immediately in Live Published.
                </p>

                <div className="flex items-center justify-between text-[11px] text-stone-500 border-t border-stone-100 pt-2.5">
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    Last synced
                  </span>
                  <span className="font-medium text-stone-700">
                    {formatSyncTimestamp(lastSyncedAt)}
                  </span>
                </div>

                {pendingLocalChanges > 0 && (
                  <p className="text-[11px] font-medium text-[#93640C] bg-[#FEFAEE] border border-[#DFC47F] rounded-md px-2.5 py-2">
                    {pendingLocalChanges} local{' '}
                    {pendingLocalChanges === 1 ? 'change' : 'changes'} queued for automatic sync.
                  </p>
                )}

                <div className="flex items-center gap-2 pt-1">
                  {isConnected ? (
                    <button
                      type="button"
                      disabled={busy || status === 'syncing'}
                      onClick={onSyncNow}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          busy || status === 'syncing' ? 'animate-spin' : ''
                        }`}
                      />
                      <span>
                        {busy || status === 'syncing'
                          ? 'Saving Preview → Live...'
                          : 'Save & Sync All to Live Now'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onRetryAutoConnect}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                      <span>{busy ? 'Connecting...' : 'Reconnect Auto Cloud Sync'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * Full-width inline card variant for Super Admin System Settings & Backup view.
 */
export const AutoCloudSyncCard: React.FC<AutoCloudSyncSharedProps> = ({
  firebaseUser,
  status,
  lastSyncedAt,
  error,
  busy,
  pendingLocalChanges,
  needsAnonymousAuthSetup = false,
  onRetryAutoConnect,
  onSignInGoogleSync,
  onSyncNow,
  onDismissError,
}) => {
  const isConnected = Boolean(firebaseUser);
  const summary = getStatusSummary(firebaseUser, status);

  return (
    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cloud className="w-4 h-4 text-[#661224]" />
          <h2 className="text-sm font-bold text-stone-900">
            Auto Cloud Sync (Always On · Preview → Live Published)
          </h2>
        </div>
        <span className={`text-xs font-semibold ${summary.toneClass}`}>
          {summary.label}
        </span>
      </div>

      <div className="p-5 space-y-4">
        {error && (
          <div className="flex items-start justify-between gap-2 p-3 rounded-md bg-red-50 border border-red-200 text-red-800 text-xs">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={onDismissError}
              aria-label="Dismiss cloud sync error"
              className="text-red-500 hover:text-red-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {needsAnonymousAuthSetup ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 text-xs">
              <p className="font-semibold text-stone-900">
                Enable Anonymous Sign-In once in Firebase Console for zero-login Auto Cloud Sync
              </p>
              <p className="text-stone-600">
                Open <strong>Authentication → Sign-in method → Anonymous → Enable → Save</strong>.
                After saving, Preview and Live Published will sync automatically without Google sign-in.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onSignInGoogleSync && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onSignInGoogleSync}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>{busy ? 'Connecting...' : 'Save & Sync Now (Google)'}</span>
                </button>
              )}
              <a
                href={FIREBASE_AUTH_PROVIDERS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#661224] bg-[#FDF5F7] border border-[#661224]/30 rounded-md hover:bg-[#F9E7EC] whitespace-nowrap"
              >
                <span>Open Firebase Console</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                disabled={busy}
                onClick={onRetryAutoConnect}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>Retry</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1 text-xs">
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                  Sync Mode
                </p>
                <p className="mt-0.5 font-semibold text-emerald-700">
                  Always Enabled (No Google Login)
                </p>
              </div>
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                  Preview → Live Sync
                </p>
                <p className="mt-0.5 font-semibold text-stone-900">
                  Banner, Exams, TOS &amp; Records
                </p>
              </div>
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                  Last Cloud Sync
                </p>
                <p className="mt-0.5 font-semibold text-stone-900 truncate">
                  {formatSyncTimestamp(lastSyncedAt)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {pendingLocalChanges > 0 && (
                <span className="text-[11px] font-semibold text-[#93640C] mr-1">
                  {pendingLocalChanges} pending
                </span>
              )}
              {isConnected ? (
                <button
                  type="button"
                  disabled={busy || status === 'syncing'}
                  onClick={onSyncNow}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      busy || status === 'syncing' ? 'animate-spin' : ''
                    }`}
                  />
                  <span>
                    {busy || status === 'syncing' ? 'Saving to Live...' : 'Save & Sync All to Live Now'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onRetryAutoConnect}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  <span>{busy ? 'Connecting...' : 'Reconnect Cloud'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
