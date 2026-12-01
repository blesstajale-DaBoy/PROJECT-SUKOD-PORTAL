import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  ShieldCheck,
  X,
} from 'lucide-react';

export interface ChangePasswordResult {
  newPasswordHash: string;
  email: string;
  passwordUpdatedAt: string;
  emailStatus: 'sent' | 'smtp_not_configured' | 'failed';
  emailMessage: string;
}

interface ChangePasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
  accountName: string;
  roleLabel: string;
  defaultEmail?: string;
  existingPasswordHash?: string;
  existingPlainPassword?: string;
  showDefaultPasswordHint?: boolean;
  onPasswordUpdated: (result: ChangePasswordResult) => void;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  isOpen,
  onClose,
  accountName,
  roleLabel,
  defaultEmail = '',
  existingPasswordHash,
  existingPlainPassword,
  showDefaultPasswordHint = false,
  onPasswordUpdated,
}) => {
  const [email, setEmail] = useState(defaultEmail);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{
    emailStatus: 'sent' | 'smtp_not_configured' | 'failed';
    emailMessage: string;
    email: string;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setEmail(defaultEmail);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrent(false);
      setShowNew(false);
      setError(null);
      setSuccessInfo(null);
    }
  }, [isOpen, defaultEmail]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      setError('Please enter a valid email address so we can send your confirmation notice.');
      return;
    }
    if (newPassword.trim().length < 6) {
      setError('New password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirm password do not match.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('Please choose a new password that is different from your current password.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountName,
          email: trimmedEmail,
          roleLabel,
          currentPassword,
          existingPasswordHash,
          existingPlainPassword,
          newPassword,
        }),
      });

      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        passwordHash?: string;
        passwordUpdatedAt?: string;
        emailStatus?: 'sent' | 'smtp_not_configured' | 'failed';
        emailMessage?: string;
      };

      if (!response.ok || !data.ok || !data.passwordHash) {
        setError(data.error || 'Could not update password. Please check your current password.');
        return;
      }

      const emailStatus = data.emailStatus || 'smtp_not_configured';
      const emailMessage =
        data.emailMessage || `Password updated for ${accountName}.`;
      const passwordUpdatedAt = data.passwordUpdatedAt || new Date().toISOString();

      onPasswordUpdated({
        newPasswordHash: data.passwordHash,
        email: trimmedEmail,
        passwordUpdatedAt,
        emailStatus,
        emailMessage,
      });

      setSuccessInfo({
        emailStatus,
        emailMessage,
        email: trimmedEmail,
      });
    } catch {
      setError('Unable to reach the authentication server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="change-password-title"
    >
      <div className="w-full max-w-md bg-white rounded-xl shadow-2xl border border-stone-200 overflow-hidden">
        {/* Institutional Maroon Header */}
        <div className="bg-[#661224] px-5 py-4 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-white/15 border border-[#FBF1D6]/30 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4 text-[#FBF1D6]" />
            </div>
            <div className="min-w-0">
              <h2
                id="change-password-title"
                className="text-sm font-bold tracking-tight truncate"
              >
                Change Account Password
              </h2>
              <p className="text-[11px] text-[#FBF1D6] truncate">
                {accountName} · {roleLabel}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close change password modal"
            className="p-1.5 text-[#FBF1D6]/80 hover:text-white hover:bg-white/10 rounded-md transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {successInfo ? (
          <div className="p-5 sm:p-6 space-y-4">
            <div
              className={`flex items-start gap-3 p-3.5 rounded-lg border text-xs ${
                successInfo.emailStatus === 'sent'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-[#FEFAEE] border-[#DFC47F] text-[#6B4605]'
              }`}
            >
              <CheckCircle2
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  successInfo.emailStatus === 'sent'
                    ? 'text-emerald-600'
                    : 'text-[#93640C]'
                }`}
              />
              <div className="space-y-1">
                <p className="font-bold">Password Updated Successfully</p>
                <p className="leading-relaxed">{successInfo.emailMessage}</p>
              </div>
            </div>

            <div className="bg-[#FAF8F8] border border-stone-200 rounded-md px-3.5 py-2.5 text-[11px] text-stone-600 flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#661224] shrink-0" />
              <span className="truncate">
                Notification email on file: <strong className="text-stone-800">{successInfo.email}</strong>
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 px-4 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4">
            <div className="bg-[#FEFAEE] border border-[#E8D5A3] rounded-md px-3.5 py-2.5 text-[11px] text-[#6B4605] flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-[#93640C] shrink-0 mt-0.5" />
              <span>
                When your password is updated, your new credentials are saved securely and a confirmation email is automatically sent to your email address.
              </span>
            </div>

            {error && (
              <div className="flex items-start gap-2 px-3 py-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="cp-email"
                className="block text-xs font-semibold text-stone-700 mb-1"
              >
                Email Address (for automatic confirmation)
              </label>
              <input
                id="cp-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@barobonhs.edu.ph"
                className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="cp-current"
                  className="block text-xs font-semibold text-stone-700"
                >
                  Current Password
                </label>
                {showDefaultPasswordHint && (
                  <span className="text-[10px] font-mono text-stone-500">
                    Initial default: bnhs2026
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  id="cp-current"
                  type={showCurrent ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter your current password"
                  className="w-full px-3 py-2 pr-9 text-xs border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((v) => !v)}
                  aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                >
                  {showCurrent ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="cp-new"
                  className="block text-xs font-semibold text-stone-700 mb-1"
                >
                  New Password
                </label>
                <div className="relative">
                  <input
                    id="cp-new"
                    type={showNew ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min. 6 characters"
                    className="w-full px-3 py-2 pr-9 text-xs border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((v) => !v)}
                    aria-label={showNew ? 'Hide new password' : 'Show new password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                  >
                    {showNew ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="cp-confirm"
                  className="block text-xs font-semibold text-stone-700 mb-1"
                >
                  Confirm New Password
                </label>
                <input
                  id="cp-confirm"
                  type={showNew ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:border-[#661224]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#661224] rounded-md hover:bg-[#7B162C] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Mail className="w-3.5 h-3.5" />
                {submitting ? 'Updating & Sending Email...' : 'Update Password & Email Me'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
