import React, { useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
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

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Just now';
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

function getStatusSummary(status: CloudSyncStatus): {
  label: string;
  toneClass: string;
  dotClass: string;
} {
  if (status === 'connecting' || status === 'syncing') {
    return {
      label: 'Syncing latest portal updates...',
      toneClass: 'text-[#661224]',
      dotClass: 'bg-amber-500 animate-pulse',
    };
  }
  if (status === 'error') {
    return {
      label: 'Sync retry needed',
      toneClass: 'text-red-700',
      dotClass: 'bg-red-500',
    };
  }
  return {
    label: 'All changes saved & synced across devices',
    toneClass: 'text-emerald-700',
    dotClass: 'bg-emerald-500',
  };
}

/**
 * Compact header button + popover for unified Cloud Synced status.
 * Shows Cloud icon + green dot + "Cloud Synced"; clicking syncs immediately across
 * Preview, Live Published, mobile phones, and all browsers with ZERO Gmail sign-in required.
 */
export const AutoCloudSyncControl: React.FC<AutoCloudSyncSharedProps> = ({
  status,
  lastSyncedAt,
  error,
  busy,
  pendingLocalChanges,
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

  const isSyncing = busy || status === 'syncing' || status === 'connecting';
  const summary = getStatusSummary(status);

  const buttonClasses =
    status === 'error'
      ? 'border-red-300 bg-red-50 text-red-800 hover:bg-red-100/70'
      : 'border-emerald-300/90 bg-emerald-50/80 text-emerald-950 hover:bg-emerald-100/70';

  const handleHeaderButtonClick = () => {
    const willOpen = !open;
    setOpen(willOpen);
    if (willOpen && !isSyncing && status !== 'error') {
      onSyncNow();
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleHeaderButtonClick}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Cloud Synced — All changes saved and synced automatically across all devices. Click to sync now."
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold border rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${buttonClasses}`}
      >
        <span className="relative inline-flex items-center justify-center shrink-0">
          {isSyncing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#661224]" />
          ) : status === 'error' ? (
            <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
          ) : (
            <Cloud className="w-3.5 h-3.5 text-emerald-700" />
          )}
          <span
            aria-hidden="true"
            className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-white ${summary.dotClass}`}
          />
        </span>
        <span className="hidden sm:inline">
          {isSyncing ? 'Syncing...' : 'Cloud Synced'}
        </span>
        <span className="sm:hidden text-[11px]">
          {isSyncing ? 'Syncing' : 'Synced'}
        </span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Cloud Synced Status"
          className="absolute right-0 mt-2 w-[320px] sm:w-[365px] bg-white border border-stone-200 rounded-lg shadow-xl z-50 overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 bg-[#FAF8F8] border-b border-stone-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative inline-flex items-center justify-center shrink-0">
                <Cloud className="w-4 h-4 text-emerald-700" />
                <span
                  aria-hidden="true"
                  className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-[#FAF8F8] ${summary.dotClass}`}
                />
              </span>
              <div className="min-w-0">
                <h3 className="text-xs font-bold text-stone-900">Cloud Synced</h3>
                <p className={`text-[11px] font-medium truncate ${summary.toneClass}`}>
                  Unified Live Cloud · No Sign-In Required
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Cloud Synced panel"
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

            {status === 'error' ? (
              <div className="p-2.5 rounded-md bg-amber-50 border border-amber-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="w-2.5 h-2.5 rounded-full bg-red-500 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="font-semibold text-amber-950">Shared Cloud Sync Needs Retry</p>
                    <p className="text-[11px] text-amber-800 truncate">
                      Click Sync Now below once the live server is reachable
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-red-700 shrink-0">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Retry
                </span>
              </div>
            ) : (
              <div className="p-2.5 rounded-md bg-emerald-50/85 border border-emerald-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="font-semibold text-emerald-950">Shared Cloud Sync Active</p>
                    <p className="text-[11px] text-emerald-800 truncate">
                      Preview &amp; Live Published stay identical automatically
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-700 shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Live
                </span>
              </div>
            )}

            <p className="text-[11px] text-stone-700 leading-relaxed">
              <strong>All changes are automatically saved and updated</strong> across laptops, mobile phones, and browsers — teachers and students never need to sign in to Gmail to see the latest portal data.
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
                {pendingLocalChanges === 1 ? 'change' : 'changes'} syncing now.
              </p>
            )}

            <button
              type="button"
              disabled={isSyncing}
              onClick={onSyncNow}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span>{isSyncing ? 'Syncing now...' : 'Sync Now'}</span>
            </button>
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
  status,
  lastSyncedAt,
  error,
  busy,
  pendingLocalChanges,
  onSyncNow,
  onDismissError,
}) => {
  const isSyncing = busy || status === 'syncing' || status === 'connecting';
  const summary = getStatusSummary(status);

  return (
    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="relative inline-flex items-center justify-center shrink-0">
            <Cloud className="w-4 h-4 text-emerald-700" />
            <span
              aria-hidden="true"
              className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-[#FAF8F8] ${summary.dotClass}`}
            />
          </span>
          <h2 className="text-sm font-bold text-stone-900">
            Cloud Synced · Unified Portal Storage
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

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1 text-xs">
            <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                Sync Mode
              </p>
              <p className="mt-0.5 font-semibold text-emerald-700 truncate flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                Automatic · Zero Sign-In
              </p>
            </div>
            <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                Preview &amp; Live
              </p>
              <p className="mt-0.5 font-semibold text-stone-900">
                Shared Live Data Across Devices
              </p>
            </div>
            <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                Last Synced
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
            <button
              type="button"
              disabled={isSyncing}
              onClick={onSyncNow}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span>{isSyncing ? 'Syncing now...' : 'Sync Now'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
