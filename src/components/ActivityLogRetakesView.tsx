import React, { useMemo, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  Clock,
  Lock,
  ShieldAlert,
  Unlock,
  XCircle,
} from 'lucide-react';
import {
  ExamActivityLog,
  RetakeRequest,
  UserAccount,
} from '../types/assessment';

interface ActivityLogRetakesViewProps {
  activeAccount: UserAccount;
  activityLogs: ExamActivityLog[];
  retakeRequests: RetakeRequest[];
  onUnlockExam: (logId: string, unlockedBy: string) => void;
  onRespondRetake: (
    requestId: string,
    decision: 'approved' | 'declined',
    retakeDateTime?: string
  ) => void;
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s`;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ActivityLogRetakesView: React.FC<ActivityLogRetakesViewProps> = ({
  activeAccount,
  activityLogs,
  retakeRequests,
  onUnlockExam,
  onRespondRetake,
}) => {
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [retakeDates, setRetakeDates] = useState<Record<string, string>>({});
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'locked' | 'submitted' | 'in_progress'>('ALL');

  const scopedLogs = useMemo(() => {
    const base =
      activeAccount.role === 'super_admin'
        ? activityLogs
        : activityLogs.filter((l) =>
            activeAccount.assignedSubjects.includes(l.subjectHeader)
          );
    if (statusFilter === 'ALL') return base;
    return base.filter((l) => l.status === statusFilter);
  }, [activityLogs, activeAccount, statusFilter]);

  const scopedRetakes = useMemo(() => {
    return activeAccount.role === 'super_admin'
      ? retakeRequests
      : retakeRequests.filter((r) =>
          activeAccount.assignedSubjects.includes(r.subjectHeader)
        );
  }, [retakeRequests, activeAccount]);

  const lockedCount = scopedLogs.filter((l) => l.isLocked).length;
  const pendingRetakeCount = scopedRetakes.filter((r) => r.status === 'pending').length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-stone-900 tracking-tight">
          Exam Security Activity Logs, Locked Exams &amp; Retake Requests
        </h1>
        <p className="mt-1 text-xs text-stone-500">
          Monitors tab switches, window minimizes, lock timestamps, IP addresses, device info, time spent per question, and student retake requests. Only assigned Teachers or Super Admin can unlock frozen exams.
        </p>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-stone-200 border border-stone-200 rounded-lg overflow-hidden">
        <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-white">
          <p className="text-[11px] sm:text-xs text-stone-500">Logged Sessions</p>
          <p className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-stone-900">
            {scopedLogs.length}
          </p>
        </div>
        <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-red-50">
          <p className="text-[11px] sm:text-xs font-semibold text-red-800">Locked Exams</p>
          <p className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-red-700">
            {lockedCount}
          </p>
        </div>
        <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-[#FEFAEE]">
          <p className="text-[11px] sm:text-xs font-semibold text-[#93640C]">Pending Retakes</p>
          <p className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-[#93640C]">
            {pendingRetakeCount}
          </p>
        </div>
        <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-white">
          <p className="text-[11px] sm:text-xs text-stone-500">Tab-Switch Alerts</p>
          <p className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-stone-900">
            {scopedLogs.reduce((s, l) => s + l.tabSwitchCount, 0)}
          </p>
        </div>
      </div>

      {/* ==================== RETAKE REQUEST NOTIFICATIONS ==================== */}
      <section className="bg-white border border-stone-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 bg-[#661224] text-white border-b-2 border-[#C99422] flex items-center justify-between">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <BellRing className="w-4 h-4 text-[#FBF1D6]" />
            Student Retake Request Notifications ({scopedRetakes.length})
          </h2>
        </div>

        {scopedRetakes.length === 0 ? (
          <div className="p-6 text-center text-xs text-stone-500">
            No student retake requests submitted yet.
          </div>
        ) : (
          <div className="divide-y divide-stone-200">
            {scopedRetakes.map((req) => (
              <div
                key={req.id}
                className="p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-stone-900">
                    {req.studentName}{' '}
                    <span className="font-mono font-normal text-stone-500">
                      (LRN: {req.studentLrn})
                    </span>
                  </div>
                  <div className="text-xs text-stone-600">
                    {req.subjectHeader} · Section {req.section} · {req.term} · Previous Score:{' '}
                    <strong className="font-mono text-red-700">
                      {req.previousScore}/{req.previousTotal} ({req.previousPct.toFixed(1)}%)
                    </strong>
                  </div>
                  <div className="text-[11px] text-stone-400">
                    Requested: {formatDateTime(req.requestedAt)}
                    {req.scheduledRetakeDateTime && (
                      <> · Retake Scheduled: <strong className="text-emerald-700">{req.scheduledRetakeDateTime.replace('T', ' ')}</strong></>
                    )}
                  </div>
                </div>

                {req.status === 'pending' ? (
                  <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
                    <input
                      type="datetime-local"
                      value={retakeDates[req.id] || '2026-10-24T09:00'}
                      onChange={(e) =>
                        setRetakeDates((prev) => ({ ...prev, [req.id]: e.target.value }))
                      }
                      aria-label="Retake schedule date and time"
                      className="px-2.5 py-1.5 text-xs border border-stone-300 rounded-md w-full sm:w-auto"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onRespondRetake(
                          req.id,
                          'approved',
                          retakeDates[req.id] || '2026-10-24T09:00'
                        )
                      }
                      className="inline-flex items-center justify-center gap-1 px-3 py-2 sm:py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve &amp; Schedule Retake
                    </button>
                    <button
                      type="button"
                      onClick={() => onRespondRetake(req.id, 'declined')}
                      className="inline-flex items-center justify-center gap-1 px-3 py-2 sm:py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Decline
                    </button>
                  </div>
                ) : (
                  <span
                    className={`text-xs font-semibold ${
                      req.status === 'approved' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {req.status === 'approved' ? 'Approved & Scheduled' : 'Declined'}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ==================== EXAM ACTIVITY LOG TABLE ==================== */}
      <section className="bg-white border border-stone-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 bg-[#FAF8F8] border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-stone-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#661224]" />
            Examination Activity &amp; Anti-Cheating Audit Log
          </h2>
          <div className="inline-flex items-center p-0.5 bg-stone-200/80 rounded-md">
            {(
              [
                { id: 'ALL', label: 'All Logs' },
                { id: 'locked', label: `Locked (${lockedCount})` },
                { id: 'submitted', label: 'Submitted' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-[#661224] shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Mobile Stacked Audit Log Cards */}
        <div className="md:hidden divide-y divide-stone-200">
          {scopedLogs.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-stone-500">
              No activity logs recorded yet.
            </div>
          ) : (
            scopedLogs.map((log) => (
              <div key={log.id} className="p-4 space-y-2.5 bg-white">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-stone-900 truncate">
                      {log.studentName}
                    </div>
                    <div className="font-mono text-[11px] text-[#661224]">
                      LRN: {log.studentLrn}
                    </div>
                    <div className="text-[11px] text-stone-600 mt-0.5">
                      {log.subjectHeader} · {log.section} · {log.term}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {log.score !== undefined && log.totalItems ? (
                      <div className="text-sm font-bold font-mono tabular-nums text-stone-900">
                        {log.score}/{log.totalItems} ({Math.round(log.percentage || 0)}%)
                      </div>
                    ) : (
                      <div className="text-xs font-semibold text-stone-400">In Progress</div>
                    )}
                    <div className="text-[11px] font-mono text-stone-500">
                      {formatDuration(log.durationSeconds)} · Attempt #{log.retakeAttemptNumber}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-600 pt-2 border-t border-stone-100">
                  <span>
                    Tab switches:{' '}
                    <strong
                      className={
                        log.tabSwitchCount >= 2
                          ? 'text-red-700'
                          : log.tabSwitchCount === 1
                          ? 'text-[#93640C]'
                          : 'text-emerald-700'
                      }
                    >
                      {log.tabSwitchCount}
                    </strong>
                  </span>
                  <span className="font-mono text-stone-500">{log.ipAddress}</span>
                </div>

                {log.isLocked && (
                  <button
                    type="button"
                    onClick={() => onUnlockExam(log.id, activeAccount.name)}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-red-700 rounded-md hover:bg-red-800 cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Unlock &amp; Resume Exam
                  </button>
                )}
              </div>
            ))
          )}
        </div>

        <div className="hidden md:block overflow-x-auto sheet-scroll">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-[#661224] text-white">
                <th className="border border-[#8E2A3F] px-3 py-2.5 text-left">STUDENT &amp; LRN</th>
                <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">SECTION / SUBJECT</th>
                <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">START / SUBMIT</th>
                <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right">DURATION</th>
                <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-center">TAB SWITCHES</th>
                <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-center">ATTEMPT</th>
                <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-right bg-[#865B0A]">SCORE</th>
                <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-left">IP &amp; DEVICE</th>
                <th className="border border-[#8E2A3F] px-2.5 py-2.5 text-center">STATUS / ACTION</th>
              </tr>
            </thead>
            <tbody>
              {scopedLogs.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-6 py-10 text-center text-stone-500">
                    No activity logs recorded yet.
                  </td>
                </tr>
              ) : (
                scopedLogs.map((log, idx) => (
                  <React.Fragment key={log.id}>
                    <tr className={idx % 2 === 1 ? 'bg-[#FDF5F7]' : 'bg-white'}>
                      <td className="border border-stone-200 px-3 py-2.5 whitespace-nowrap">
                        <div className="font-semibold text-stone-900">{log.studentName}</div>
                        <div className="font-mono text-[11px] text-[#661224]">
                          LRN: {log.studentLrn}
                        </div>
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 whitespace-nowrap">
                        <div className="font-semibold text-stone-800">{log.subjectHeader}</div>
                        <div className="text-[11px] text-stone-500">
                          {log.section} · {log.term}
                        </div>
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 whitespace-nowrap text-[11px] text-stone-600">
                        <div>Start: {formatDateTime(log.startTime)}</div>
                        <div>End: {formatDateTime(log.submitTime)}</div>
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatDuration(log.durationSeconds)}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-center font-mono tabular-nums">
                        <span
                          className={
                            log.tabSwitchCount >= 2
                              ? 'font-bold text-red-700'
                              : log.tabSwitchCount === 1
                              ? 'font-semibold text-[#93640C]'
                              : 'text-emerald-700'
                          }
                        >
                          {log.tabSwitchCount}
                        </span>
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-center font-mono tabular-nums">
                        #{log.retakeAttemptNumber}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-right font-mono tabular-nums bg-[#FEFAEE] whitespace-nowrap">
                        {log.score !== undefined && log.totalItems !== undefined ? (
                          <span className="font-semibold text-[#93640C]">
                            {log.score}/{log.totalItems} ({(log.percentage ?? 0).toFixed(0)}%)
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-[11px] text-stone-600 max-w-[180px] truncate">
                        <div className="font-mono text-stone-800">{log.ipAddress}</div>
                        <div className="truncate" title={log.deviceInfo}>
                          {log.deviceInfo}
                        </div>
                      </td>
                      <td className="border border-stone-200 px-2.5 py-2.5 text-center whitespace-nowrap">
                        <div className="flex flex-col items-center gap-1.5">
                          {log.isLocked ? (
                            <button
                              type="button"
                              onClick={() => onUnlockExam(log.id, activeAccount.name)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-red-700 rounded hover:bg-red-800 cursor-pointer"
                            >
                              <Unlock className="w-3 h-3" />
                              Unlock &amp; Resume
                            </button>
                          ) : (
                            <span
                              className={`text-[11px] font-semibold ${
                                log.status === 'submitted'
                                  ? 'text-emerald-700'
                                  : 'text-[#93640C]'
                              }`}
                            >
                              {log.status === 'submitted' ? 'Submitted' : 'In Progress'}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedLogId(expandedLogId === log.id ? null : log.id)
                            }
                            className="text-[11px] text-[#661224] hover:underline cursor-pointer"
                          >
                            {expandedLogId === log.id ? 'Hide Audit Details' : 'View Audit Details'}
                          </button>
                        </div>
                      </td>
                    </tr>

                    {/* Expanded Per-Question Timing & Lock Events */}
                    {expandedLogId === log.id && (
                      <tr className="bg-[#FAF8F8]">
                        <td colSpan={9} className="border border-stone-200 px-4 py-3 text-xs space-y-2">
                          <div className="flex flex-wrap items-center gap-4 text-[11px] text-stone-600">
                            <span>
                              <strong>Login Time:</strong> {formatDateTime(log.loginTime)}
                            </span>
                            {log.warningIssuedAt && (
                              <span className="text-[#93640C]">
                                <strong>1st Warning Issued:</strong> {formatDateTime(log.warningIssuedAt)}
                              </span>
                            )}
                          </div>

                          {log.lockEvents.length > 0 && (
                            <div className="space-y-1">
                              <div className="text-[11px] font-bold text-red-800 flex items-center gap-1">
                                <Lock className="w-3 h-3" />
                                Lock Events History:
                              </div>
                              {log.lockEvents.map((ev, eIdx) => (
                                <div key={eIdx} className="text-[11px] text-stone-700 pl-4">
                                  • Locked at {formatDateTime(ev.timestamp)} — {ev.reason}
                                  {ev.unlockedBy && (
                                    <span className="text-emerald-700">
                                      {' '}
                                      (Unlocked by {ev.unlockedBy} at {formatDateTime(ev.unlockedAt)})
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          <div>
                            <div className="text-[11px] font-bold text-stone-700 flex items-center gap-1 mb-1">
                              <Clock className="w-3 h-3" />
                              Time Spent Per Question (Mapped to Original Item #):
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {Object.entries(log.timePerQuestionSec).map(([itemNo, sec]) => (
                                <span
                                  key={itemNo}
                                  className="px-2 py-0.5 bg-white border border-stone-200 rounded font-mono text-[11px] text-stone-700"
                                >
                                  Item #{itemNo}: {sec}s
                                </span>
                              ))}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
