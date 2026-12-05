import React, { useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../firebase';
import { CloudSyncStatus } from '../services/cloudSyncService';

export interface AutoCloudSyncSharedProps {
  firebaseUser: User | null;
  autoCloudSyncEnabled: boolean;
  status: CloudSyncStatus;
  lastSyncedAt: string | null;
  error: string | null;
  busy: boolean;
  pendingLocalChanges: number;
  onConnectGoogle: () => void;
  onDisconnectGoogle: () => void;
  onToggleAutoSync: (enabled: boolean) => void;
  onSyncNow: () => void;
  onDismissError: () => void;
}

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Not synced yet';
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
  autoCloudSyncEnabled: boolean,
  status: CloudSyncStatus
): { label: string; toneClass: string } {
  if (!firebaseUser) {
    return { label: 'Not Connected', toneClass: 'text-stone-600' };
  }
  if (!autoCloudSyncEnabled || status === 'paused') {
    return { label: 'Auto Sync Paused', toneClass: 'text-[#93640C]' };
  }
  if (status === 'connecting' || status === 'syncing') {
    return { label: 'Syncing to Cloud...', toneClass: 'text-[#661224]' };
  }
  if (status === 'error') {
    return { label: 'Sync Attention Needed', toneClass: 'text-red-700' };
  }
  return { label: 'Auto Cloud Sync Active', toneClass: 'text-emerald-700' };
}

/**
 * Compact header button + popover for Auto Cloud Sync (Google Auth + Real-Time Firestore).
 */
export const AutoCloudSyncControl: React.FC<AutoCloudSyncSharedProps> = ({
  firebaseUser,
  autoCloudSyncEnabled,
  status,
  lastSyncedAt,
  error,
  busy,
  pendingLocalChanges,
  onConnectGoogle,
  onDisconnectGoogle,
  onToggleAutoSync,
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

  const isConnected = Boolean(firebaseUser && firebaseUser.emailVerified);
  const isAdminCloud =
    Boolean(firebaseUser?.email) &&
    firebaseUser!.email!.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
  const summary = getStatusSummary(firebaseUser, autoCloudSyncEnabled, status);

  const buttonClasses = isConnected
    ? status === 'error'
      ? 'border-red-300 bg-red-50 text-red-800 hover:bg-red-100/70'
      : autoCloudSyncEnabled
      ? 'border-emerald-300/80 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-50'
      : 'border-[#DFC47F] bg-[#FEFAEE] text-[#6B4605] hover:bg-[#FBF1D6]'
    : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Auto Cloud Sync settings"
        className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 text-xs font-semibold border rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${buttonClasses}`}
      >
        {busy || status === 'syncing' || status === 'connecting' ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[#661224]" />
        ) : status === 'error' ? (
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-red-600" />
        ) : isConnected && autoCloudSyncEnabled ? (
          <Cloud className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
        ) : (
          <CloudOff className="w-3.5 h-3.5 shrink-0 text-stone-500" />
        )}
        <span className="hidden lg:inline">Auto Cloud Sync</span>
        <span className="hidden sm:inline lg:hidden">Cloud Sync</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Auto Cloud Sync"
          className="absolute right-0 mt-2 w-[320px] sm:w-[356px] bg-white border border-stone-200 rounded-lg shadow-xl z-50 overflow-hidden"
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

            {!isConnected ? (
              <div className="space-y-3">
                <p className="text-stone-600 leading-relaxed">
                  Connect your Google account to automatically synchronize exam packages,
                  schedules, learner scores, item analysis, and portal settings across
                  Preview, Live, and all devices in real time.
                </p>
                {pendingLocalChanges > 0 && (
                  <p className="text-[11px] font-medium text-[#93640C] bg-[#FEFAEE] border border-[#DFC47F] rounded-md px-2.5 py-2">
                    {pendingLocalChanges} local{' '}
                    {pendingLocalChanges === 1 ? 'change' : 'changes'} saved on this device
                    will automatically sync once connected.
                  </p>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={onConnectGoogle}
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Cloud className="w-3.5 h-3.5" />
                  )}
                  <span>{busy ? 'Connecting Google...' : 'Connect Google Auto Cloud Sync'}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3.5">
                {/* Connected Account Info */}
                <div className="p-2.5 rounded-md bg-[#FAF8F8] border border-stone-200 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-stone-900 truncate">
                      {firebaseUser?.displayName || 'Google Account'}
                    </p>
                    <p className="text-[11px] text-stone-500 truncate">
                      {firebaseUser?.email}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#661224] shrink-0">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {isAdminCloud ? 'Admin' : 'Teacher'}
                  </span>
                </div>

                {/* Automatic Sync Toggle */}
                <div className="flex items-center justify-between gap-3 py-1">
                  <div>
                    <p className="font-semibold text-stone-800">
                      Automatic Cloud Sync
                    </p>
                    <p className="text-[11px] text-stone-500">
                      Save every edit and receive live updates automatically
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoCloudSyncEnabled}
                    aria-label="Toggle Automatic Cloud Sync"
                    onClick={() => onToggleAutoSync(!autoCloudSyncEnabled)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      autoCloudSyncEnabled ? 'bg-[#661224]' : 'bg-stone-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                        autoCloudSyncEnabled ? 'translate-x-[18px]' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                {/* Last Sync Metadata */}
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
                    {pendingLocalChanges} pending local{' '}
                    {pendingLocalChanges === 1 ? 'edit' : 'edits'} ready to upload.
                  </p>
                )}

                {/* Actions */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy || status === 'syncing'}
                    onClick={onSyncNow}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        busy || status === 'syncing' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>{busy || status === 'syncing' ? 'Syncing...' : 'Sync Now'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onDisconnectGoogle}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 text-stone-500" />
                    <span>Disconnect</span>
                  </button>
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
  autoCloudSyncEnabled,
  status,
  lastSyncedAt,
  error,
  busy,
  pendingLocalChanges,
  onConnectGoogle,
  onDisconnectGoogle,
  onToggleAutoSync,
  onSyncNow,
  onDismissError,
}) => {
  const isConnected = Boolean(firebaseUser && firebaseUser.emailVerified);
  const summary = getStatusSummary(firebaseUser, autoCloudSyncEnabled, status);

  return (
    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cloud className="w-4 h-4 text-[#661224]" />
          <h2 className="text-sm font-bold text-stone-900">
            Auto Cloud Sync (Real-Time Firestore)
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

        {!isConnected ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-stone-900">
                Sign in with Google to activate continuous Auto Cloud Sync
              </p>
              <p className="text-xs text-stone-600">
                All portal records, questionnaires, TOS mappings, schedules, banners, and
                assessment results synchronize automatically with your Cloud Firestore database.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={onConnectGoogle}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Cloud className="w-3.5 h-3.5" />
              )}
              <span>{busy ? 'Connecting...' : 'Connect Google Auto Cloud Sync'}</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1 text-xs">
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                  Connected Account
                </p>
                <p className="mt-0.5 font-semibold text-stone-900 truncate">
                  {firebaseUser?.email}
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
              <div className="rounded-md border border-stone-200 bg-[#FAF8F8] px-3 py-2 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                    Auto Sync Mode
                  </p>
                  <p className="mt-0.5 font-semibold text-stone-900">
                    {autoCloudSyncEnabled ? 'Enabled (Real-Time)' : 'Paused'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoCloudSyncEnabled}
                  aria-label="Toggle Auto Cloud Sync Mode"
                  onClick={() => onToggleAutoSync(!autoCloudSyncEnabled)}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    autoCloudSyncEnabled ? 'bg-[#661224]' : 'bg-stone-300'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      autoCloudSyncEnabled ? 'translate-x-[18px]' : 'translate-x-1'
                    }`}
                  />
                </button>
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
                disabled={busy || status === 'syncing'}
                onClick={onSyncNow}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    busy || status === 'syncing' ? 'animate-spin' : ''
                  }`}
                />
                <span>{busy || status === 'syncing' ? 'Syncing...' : 'Sync Now'}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onDisconnectGoogle}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 text-stone-500" />
                <span>Disconnect</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
