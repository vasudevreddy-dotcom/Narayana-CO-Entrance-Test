import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudCheck,
  CloudOff,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { ExamResult, ExamSettings } from '../types';
import { formatCoverDate, formatMasterTimer } from '../utils/storage';
import { MathText } from './MathText';
import { formatAppTitle, syncDocumentMeta } from '../utils/documentMeta';

interface ResultScreenProps {
  result: ExamResult;
  settings: ExamSettings;
  isSyncing: boolean;
  onRetrySync: (result: ExamResult) => Promise<void>;
  onReturnToLogin: () => void;
}

export const ResultScreen: React.FC<ResultScreenProps> = ({
  result,
  settings,
  isSyncing,
  onRetrySync,
  onReturnToLogin,
}) => {
  const [showLog, setShowLog] = useState(false);

  useEffect(() => {
    syncDocumentMeta(result.classInto);
  }, [result.classInto]);

  const isAbnormalExit = result.submitReason !== 'Completed';
  const hasSheetsUrl = Boolean(settings.appsScriptUrl.trim());
  const classProfile =
    settings.classProfiles[result.classInto] ||
    settings.classProfiles[settings.defaultClassLevel];
  const { markingScheme } = classProfile;

  const formattedTime = new Date(result.timestamp).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  return (
    <div className="min-h-screen frosted-canvas flex flex-col">
      <header className="sticky top-0 z-20 glass-bar border-b">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <span className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 truncate">
            {formatAppTitle(result.classInto)}
          </span>
          <span className="text-xs font-mono font-semibold text-slate-600 shrink-0">
            {result.hallTicketNo ? `HT: ${result.hallTicketNo}` : result.classInto}
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-7 sm:py-11 space-y-5">
        <section className="glass-surface rounded-3xl p-6 sm:p-8 space-y-6">
          <div className="flex items-start gap-4">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                isAbnormalExit
                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              }`}
            >
              {isAbnormalExit ? (
                <AlertTriangle className="w-6 h-6" />
              ) : (
                <CheckCircle2 className="w-6 h-6" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-slate-500">
                {settings.institutionName}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight mt-0.5">
                {isAbnormalExit ? 'Test Auto-Submitted' : 'Submitted Successfully'}
              </h1>
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                {isAbnormalExit
                  ? `Your session was locked automatically due to: ${result.submitReason}. All recorded responses have been saved.`
                  : 'Your test responses have been securely locked and recorded.'}
              </p>
            </div>
          </div>

          {/* Candidate Slip Metadata */}
          <div className="pt-4 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 gap-y-3 gap-x-6 text-sm">
            <div>
              <span className="text-xs text-slate-500 block">Student Name</span>
              <span className="font-semibold text-slate-900">{result.studentName}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Father Name</span>
              <span className="font-medium text-slate-900">{result.fatherName}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Class Into · Hall Ticket No.</span>
              <span className="font-semibold text-blue-700">{result.classInto}</span>
              <span className="text-slate-400"> · </span>
              <span className="font-mono text-slate-800">
                {result.hallTicketNo || 'Not provided'}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Phone Number · Date</span>
              <span className="font-mono text-slate-800">{result.phoneNumber}</span>
              <span className="text-slate-400"> · </span>
              <span className="font-mono text-slate-700">
                {formatCoverDate(result.examDate)}
              </span>
            </div>
            {result.previousSchool && (
              <div className="sm:col-span-2">
                <span className="text-xs text-slate-500 block">Previous School Name</span>
                <span className="text-slate-800">{result.previousSchool}</span>
              </div>
            )}
            <div>
              <span className="text-xs text-slate-500 block">Submitted At</span>
              <span className="text-slate-800">{formattedTime}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Submit Reason · Duration</span>
              <span className="font-medium text-slate-800">{result.submitReason}</span>
              <span className="text-slate-500 font-mono tabular-nums">
                {' '}· {formatMasterTimer(result.durationSeconds)}
              </span>
            </div>
          </div>

          {settings.showScoreImmediately && (
            <div className="pt-5 border-t border-slate-200/80 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <span className="text-xs text-slate-500 block">Final Score</span>
                  <span className="font-display text-2xl sm:text-3xl font-bold text-slate-950 font-mono tabular-nums">
                    {result.finalScore}
                    <span className="text-base font-normal text-slate-400">
                      /{result.maxMarks}
                    </span>
                  </span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">
                    Correct (
                    {markingScheme.correct > 0
                      ? `+${markingScheme.correct}`
                      : markingScheme.correct}
                    )
                  </span>
                  <span className="font-display text-2xl sm:text-3xl font-bold text-emerald-700 font-mono tabular-nums">
                    {result.correctCount}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">
                    Wrong ({markingScheme.wrong})
                  </span>
                  <span className="font-display text-2xl sm:text-3xl font-bold text-red-700 font-mono tabular-nums">
                    {result.wrongCount}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">
                    Unattempted ({markingScheme.unattempted})
                  </span>
                  <span className="font-display text-2xl sm:text-3xl font-bold text-slate-700 font-mono tabular-nums">
                    {result.unattemptedCount}
                  </span>
                </div>
              </div>
            </div>
          )}

          {hasSheetsUrl && (
            <div className="pt-4 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm">
                {isSyncing ? (
                  <>
                    <RefreshCw className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                    <span className="text-slate-700">
                      Syncing result to Google Sheets...
                    </span>
                  </>
                ) : result.syncedToSheets ? (
                  <>
                    <CloudCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-emerald-800 font-medium">
                      Synced to Google Sheets Results tab
                    </span>
                  </>
                ) : (
                  <>
                    <CloudOff className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="text-amber-900">
                      Saved locally. Sheets sync pending
                      {result.syncError ? ` (${result.syncError})` : ''}.
                    </span>
                  </>
                )}
              </div>

              {!result.syncedToSheets && !isSyncing && (
                <button
                  type="button"
                  onClick={() => onRetrySync(result)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry Sync</span>
                </button>
              )}
            </div>
          )}
        </section>

        {settings.showScoreImmediately && result.questionLog.length > 0 && (
          <section className="glass-surface rounded-2xl sm:rounded-3xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowLog((prev) => !prev)}
              className="w-full min-h-[56px] px-5 sm:px-7 py-4 flex items-center justify-between text-left hover:bg-white/60 transition-colors cursor-pointer"
            >
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Question-by-Question Breakdown
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Review your locked responses, subject, and marks awarded
                </p>
              </div>
              {showLog ? (
                <ChevronUp className="w-5 h-5 text-slate-500 shrink-0" />
              ) : (
                <ChevronDown className="w-5 h-5 text-slate-500 shrink-0" />
              )}
            </button>

            {showLog && (
              <div className="border-t border-slate-200/80 divide-y divide-slate-200/70">
                {result.questionLog.map((entry) => {
                  const statusLabel = entry.isCorrect
                    ? `Correct (${entry.marksAwarded > 0 ? `+${entry.marksAwarded}` : entry.marksAwarded})`
                    : entry.selectedOption
                    ? `Wrong (${entry.marksAwarded})`
                    : `Unattempted (${entry.marksAwarded})`;

                  return (
                    <div
                      key={`${entry.questionId}-${entry.questionNumber}`}
                      className="px-5 sm:px-7 py-4 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm font-medium text-slate-900 leading-snug">
                          <span className="font-mono text-slate-500 mr-1.5">
                            Q{entry.questionNumber}.
                          </span>
                          <span className="text-blue-700 text-xs font-semibold mr-1.5">
                            [{entry.subject}]
                          </span>
                          <MathText text={entry.questionText} compact />
                        </p>
                        <span
                          className={`text-xs font-semibold font-mono flex items-center gap-1 whitespace-nowrap shrink-0 ${
                            entry.isCorrect
                              ? 'text-emerald-700'
                              : entry.selectedOption
                              ? 'text-red-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {entry.isCorrect ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : entry.selectedOption ? (
                            <XCircle className="w-3.5 h-3.5" />
                          ) : null}
                          {statusLabel}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 font-mono tabular-nums">
                        <span>Your option: {entry.selectedOption ?? 'None'}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span>Correct option: {entry.correctOption}</span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span>
                          {entry.timeSpentSeconds}s / {entry.timeLimitSeconds}s
                          {entry.timedOut ? ' (Timed out)' : ''}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        <div className="pt-2">
          <button
            type="button"
            onClick={onReturnToLogin}
            className="w-full sm:w-auto min-h-[48px] px-6 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Return to Exam Entry Slip</span>
          </button>
        </div>
      </main>
    </div>
  );
};
