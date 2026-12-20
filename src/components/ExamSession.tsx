import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Clock,
  LogOut,
  ShieldAlert,
  Timer,
} from 'lucide-react';
import {
  AnswerRecord,
  ExamResult,
  ExamSettings,
  OPTION_KEYS,
  OptionKey,
  Question,
  StudentInfo,
  SubmitReason,
} from '../types';
import {
  appendResult,
  beaconResultToSheets,
  calculateScoreSummary,
  formatMasterTimer,
  formatTimer,
  saveActiveSession,
} from '../utils/storage';
import { MathText } from './MathText';
import { formatAppTitle, syncDocumentMeta } from '../utils/documentMeta';

interface ExamSessionProps {
  student: StudentInfo;
  questions: Question[];
  settings: ExamSettings;
  onComplete: (result: ExamResult) => void;
}

export const ExamSession: React.FC<ExamSessionProps> = ({
  student,
  questions,
  settings,
  onComplete,
}) => {
  const classProfile = settings.classProfiles[student.classInto];
  const masterDurationSeconds = Math.max(60, classProfile.durationMinutes * 60);

  const startedAtMsRef = useRef<number>(Date.now());
  const masterEndMsRef = useRef<number>(
    startedAtMsRef.current + masterDurationSeconds * 1000
  );

  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<OptionKey | null>(null);
  const [masterSecondsLeft, setMasterSecondsLeft] = useState(masterDurationSeconds);
  const [questionSecondsLeft, setQuestionSecondsLeft] = useState(
    questions[0]?.timeLimitSeconds ?? settings.defaultQuestionTimeSeconds
  );
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [backBlockedToast, setBackBlockedToast] = useState(false);

  const currentIndexRef = useRef(0);
  const selectedOptionRef = useRef<OptionKey | null>(null);
  const answersRef = useRef<AnswerRecord[]>([]);
  const questionStartMsRef = useRef<number>(Date.now());
  const isSubmittedRef = useRef(false);
  const advancingRef = useRef(false);

  const currentQuestion = questions[currentIndex];
  const isLastQuestion = currentIndex === questions.length - 1;
  const isMasterWarning = masterSecondsLeft <= 300;
  const isQuestionWarning = questionSecondsLeft <= 10;
  const isQuestionCaution = questionSecondsLeft > 10 && questionSecondsLeft <= 20;

  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  useEffect(() => {
    selectedOptionRef.current = selectedOption;
  }, [selectedOption]);

  useEffect(() => {
    syncDocumentMeta(student.classInto);
  }, [student.classInto]);

  useEffect(() => {
    saveActiveSession({
      student,
      startedAtMs: startedAtMsRef.current,
      currentIndex: 0,
      answers: [],
      totalQuestions: questions.length,
      maxMarks: classProfile.maxMarks,
      markingScheme: classProfile.markingScheme,
    });
  }, [student, questions.length, classProfile.maxMarks, classProfile.markingScheme]);

  const buildAnswerRecord = useCallback(
    (qIndex: number, chosen: OptionKey | null, timedOut: boolean): AnswerRecord => {
      const q = questions[qIndex];
      const elapsedSec = Math.min(
        q.timeLimitSeconds,
        Math.max(0, Math.round((Date.now() - questionStartMsRef.current) / 1000))
      );
      const isCorrect = chosen !== null && chosen === q.correctOption;
      const marksAwarded =
        chosen === null
          ? classProfile.markingScheme.unattempted
          : isCorrect
          ? classProfile.markingScheme.correct
          : classProfile.markingScheme.wrong;

      return {
        questionId: q.id,
        questionNumber: qIndex + 1,
        subject: q.subject || 'General',
        questionText: q.text,
        selectedOption: chosen,
        correctOption: q.correctOption,
        isCorrect,
        marksAwarded,
        timeSpentSeconds: timedOut ? q.timeLimitSeconds : elapsedSec,
        timeLimitSeconds: q.timeLimitSeconds,
        timedOut,
        lockedAt: new Date().toISOString(),
      };
    },
    [questions, classProfile.markingScheme]
  );

  const finalizeExam = useCallback(
    (reason: SubmitReason, useBeaconOnly: boolean) => {
      if (isSubmittedRef.current) return;
      isSubmittedRef.current = true;

      const recorded = [...answersRef.current];
      const idx = currentIndexRef.current;
      if (idx < questions.length && !recorded.some((r) => r.questionNumber === idx + 1)) {
        recorded.push(
          buildAnswerRecord(
            idx,
            selectedOptionRef.current,
            reason === 'Master Timer Expired'
          )
        );
      }

      const summary = calculateScoreSummary(
        recorded,
        questions.length,
        classProfile.markingScheme
      );
      const durationSeconds = Math.max(
        1,
        Math.round((Date.now() - startedAtMsRef.current) / 1000)
      );

      const result: ExamResult = {
        id: `res-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        examDate: student.examDate,
        studentName: student.fullName,
        fatherName: student.fatherName,
        hallTicketNo: student.hallTicketNo,
        phoneNumber: student.phoneNumber,
        previousSchool: student.previousSchool,
        classInto: student.classInto,
        correctCount: summary.correctCount,
        wrongCount: summary.wrongCount,
        unattemptedCount: summary.unattemptedCount,
        finalScore: summary.finalScore,
        maxMarks: classProfile.maxMarks,
        totalQuestions: questions.length,
        attemptedCount: summary.attemptedCount,
        submitReason: reason,
        durationSeconds,
        questionLog: recorded,
        syncedToSheets: false,
      };

      appendResult(result);
      saveActiveSession(null);

      if (useBeaconOnly && settings.appsScriptUrl.trim()) {
        const sent = beaconResultToSheets(settings.appsScriptUrl, result);
        if (sent) {
          result.syncedToSheets = true;
          appendResult(result);
        }
      }

      onComplete(result);
    },
    [
      buildAnswerRecord,
      classProfile.markingScheme,
      classProfile.maxMarks,
      onComplete,
      questions.length,
      settings.appsScriptUrl,
      student,
    ]
  );

  const lockAndAdvance = useCallback(
    (timedOut: boolean) => {
      if (isSubmittedRef.current || advancingRef.current) return;
      advancingRef.current = true;

      const idx = currentIndexRef.current;
      const record = buildAnswerRecord(idx, selectedOptionRef.current, timedOut);
      const nextAnswers = [...answersRef.current, record];
      answersRef.current = nextAnswers;

      if (idx >= questions.length - 1) {
        advancingRef.current = false;
        finalizeExam('Completed', false);
        return;
      }

      const nextIdx = idx + 1;
      const nextQuestion = questions[nextIdx];
      questionStartMsRef.current = Date.now();
      currentIndexRef.current = nextIdx;
      selectedOptionRef.current = null;

      saveActiveSession({
        student,
        startedAtMs: startedAtMsRef.current,
        currentIndex: nextIdx,
        answers: nextAnswers,
        totalQuestions: questions.length,
        maxMarks: classProfile.maxMarks,
        markingScheme: classProfile.markingScheme,
      });

      setCurrentIndex(nextIdx);
      setSelectedOption(null);
      setQuestionSecondsLeft(nextQuestion.timeLimitSeconds);

      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.setTimeout(() => {
        advancingRef.current = false;
      }, 120);
    },
    [
      buildAnswerRecord,
      classProfile.markingScheme,
      classProfile.maxMarks,
      finalizeExam,
      questions,
      student,
    ]
  );

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (isSubmittedRef.current) return;

      const now = Date.now();
      const masterRemaining = Math.ceil((masterEndMsRef.current - now) / 1000);
      setMasterSecondsLeft(Math.max(0, masterRemaining));

      if (masterRemaining <= 0) {
        finalizeExam('Master Timer Expired', false);
        return;
      }

      const activeQ = questions[currentIndexRef.current];
      if (activeQ) {
        const qEndMs = questionStartMsRef.current + activeQ.timeLimitSeconds * 1000;
        const qRemaining = Math.ceil((qEndMs - now) / 1000);
        setQuestionSecondsLeft(Math.max(0, qRemaining));

        if (qRemaining <= 0) {
          lockAndAdvance(true);
        }
      }
    }, 200);

    return () => window.clearInterval(interval);
  }, [finalizeExam, lockAndAdvance, questions]);

  useEffect(() => {
    window.history.pushState({ cbtExamLock: true }, '', window.location.href);

    const handlePopState = () => {
      if (isSubmittedRef.current) return;
      window.history.pushState({ cbtExamLock: true }, '', window.location.href);
      setBackBlockedToast(true);
      window.setTimeout(() => setBackBlockedToast(false), 2600);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && !isSubmittedRef.current) {
        finalizeExam('Tab Switch / App Minimized', true);
      }
    };

    const handlePageHide = () => {
      if (!isSubmittedRef.current) {
        finalizeExam('Page Exit / Refresh', true);
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isSubmittedRef.current) {
        finalizeExam('Page Exit / Refresh', true);
        e.preventDefault();
        e.returnValue = '';
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        ['c', 'v', 'x', 'a', 'u', 'p'].includes(e.key.toLowerCase())
      ) {
        e.preventDefault();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [finalizeExam]);

  if (!currentQuestion) {
    return null;
  }

  const questionRatio = Math.max(
    0,
    Math.min(1, questionSecondsLeft / Math.max(1, currentQuestion.timeLimitSeconds))
  );

  const { markingScheme } = classProfile;
  const correctSign =
    markingScheme.correct > 0
      ? `+${markingScheme.correct}`
      : `${markingScheme.correct}`;

  return (
    <div
      className="min-h-screen frosted-canvas exam-locked-surface flex flex-col"
      onContextMenu={(e) => e.preventDefault()}
      onCopy={(e) => e.preventDefault()}
      onCut={(e) => e.preventDefault()}
      onPaste={(e) => e.preventDefault()}
    >
      {/* Sticky Top Exam Header */}
      <header className="sticky top-0 z-30 glass-bar border-b">
        <div className="max-w-3xl mx-auto px-3 sm:px-6 pt-1.5 pb-1 border-b border-slate-200/60 flex items-center justify-between gap-2">
          <span className="font-display text-[11px] sm:text-xs font-semibold text-slate-600 truncate">
            {formatAppTitle(student.classInto)}
          </span>
        </div>
        <div className="max-w-3xl mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-2 sm:gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-950 truncate">
              <span className="truncate">{student.fullName}</span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="font-mono text-xs text-slate-600 shrink-0">
                {student.hallTicketNo || student.classInto}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-600 truncate mt-0.5">
              <span className="font-semibold text-blue-700 truncate">
                {currentQuestion.subject || 'General'}
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                Q {currentIndex + 1} / {questions.length}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div
              aria-label={`Question timer ${formatTimer(questionSecondsLeft)}`}
              className={`px-2 sm:px-2.5 py-1.5 rounded-lg border font-mono tabular-nums text-xs sm:text-sm font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
                isQuestionWarning
                  ? 'bg-red-50 border-red-300 text-red-700'
                  : isQuestionCaution
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-white/90 border-slate-200/90 text-slate-800'
              }`}
            >
              <Timer className="w-3.5 h-3.5 shrink-0" />
              <span>{formatTimer(questionSecondsLeft)}</span>
            </div>

            <div
              aria-label={`Master timer ${formatMasterTimer(masterSecondsLeft)}`}
              className={`px-2 sm:px-2.5 py-1.5 rounded-lg border font-mono tabular-nums text-xs sm:text-sm font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
                isMasterWarning
                  ? 'bg-red-600 border-red-700 text-white'
                  : 'bg-slate-900 border-slate-900 text-white'
              }`}
            >
              {isMasterWarning ? (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Clock className="w-3.5 h-3.5 shrink-0 text-slate-300" />
              )}
              <span>{formatMasterTimer(masterSecondsLeft)}</span>
            </div>

            <button
              type="button"
              onClick={() => setShowLogoutConfirm(true)}
              aria-label="Logout and auto-submit exam"
              title="Logout & Submit Exam"
              className="min-h-[36px] min-w-[36px] sm:px-2.5 rounded-lg border border-slate-200/90 bg-white/85 hover:bg-red-50 hover:border-red-200 hover:text-red-700 text-slate-600 transition-colors flex items-center justify-center gap-1 cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline text-xs font-medium whitespace-nowrap">
                Logout
              </span>
            </button>
          </div>
        </div>

        <div className="h-[3px] w-full bg-slate-200/70 overflow-hidden">
          <div
            className={`h-full w-full origin-left transition-transform duration-200 ease-linear ${
              isQuestionWarning
                ? 'bg-red-600'
                : isQuestionCaution
                ? 'bg-amber-500'
                : 'bg-blue-600'
            }`}
            style={{ transform: `scaleX(${questionRatio})` }}
          />
        </div>
      </header>

      <AnimatePresence>
        {backBlockedToast && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16 }}
            className="max-w-3xl w-full mx-auto px-4 pt-3"
          >
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs sm:text-sm text-amber-900 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              <span>Backward navigation is disabled during this examination.</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Single-Question Content Area */}
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 pt-5 pb-28 sm:pt-8">
        <AnimatePresence mode="wait">
          <motion.div
            key={currentQuestion.id}
            initial={{ opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -18 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-5"
          >
            <div className="glass-surface rounded-2xl sm:rounded-3xl p-5 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 mb-3">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-blue-700">
                    {currentQuestion.subject || 'General'}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-medium text-slate-700 font-mono tabular-nums">
                    Question {currentIndex + 1} of {questions.length}
                  </span>
                </div>
                <span className="font-mono tabular-nums text-slate-500">
                  {correctSign} / {markingScheme.wrong} · {currentQuestion.timeLimitSeconds}s
                </span>
              </div>

              <h2 className="font-display text-lg sm:text-xl font-semibold text-slate-950 leading-relaxed">
                <MathText text={currentQuestion.text} />
              </h2>

              {currentQuestion.diagramDataUrl && (
                <figure className="mt-4 rounded-2xl border border-slate-200/80 bg-white p-3 flex flex-col items-center">
                  <img
                    src={currentQuestion.diagramDataUrl}
                    alt={
                      currentQuestion.diagramCaption ||
                      `Figure for question ${currentIndex + 1}`
                    }
                    draggable={false}
                    className="max-h-60 sm:max-h-72 w-auto object-contain rounded-lg"
                  />
                  {currentQuestion.diagramCaption && (
                    <figcaption className="text-xs text-slate-500 mt-2 text-center">
                      {currentQuestion.diagramCaption}
                    </figcaption>
                  )}
                </figure>
              )}
            </div>

            <div
              role="radiogroup"
              aria-label={`Options for question ${currentIndex + 1}`}
              className="space-y-3"
            >
              {OPTION_KEYS.map((key) => {
                const isSelected = selectedOption === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() =>
                      setSelectedOption((prev) => (prev === key ? null : key))
                    }
                    className={`w-full min-h-[62px] text-left rounded-2xl p-4 sm:p-4.5 transition-all duration-150 flex items-center gap-3.5 active:scale-[0.99] cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/95 border-2 border-blue-600 shadow-sm shadow-blue-600/10'
                        : 'bg-white/80 hover:bg-white border border-slate-200/90 hover:border-slate-300'
                    }`}
                  >
                    <span
                      className={`w-9 h-9 rounded-xl font-mono text-sm font-bold flex items-center justify-center shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {key}
                    </span>

                    <span
                      className={`flex-1 text-[15px] sm:text-base leading-snug ${
                        isSelected ? 'text-slate-950 font-medium' : 'text-slate-800'
                      }`}
                    >
                      <MathText text={currentQuestion.options[key]} compact />
                    </span>

                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-opacity ${
                        isSelected
                          ? 'bg-blue-600 text-white opacity-100'
                          : 'border border-slate-300 opacity-50'
                      }`}
                      aria-hidden="true"
                    >
                      {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Sticky Bottom Thumb Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-30 glass-bar border-t pb-safe">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-3 flex items-center justify-between gap-4">
          <p className="hidden sm:block text-xs text-slate-500">
            {selectedOption
              ? `Option ${selectedOption} selected (tap again to clear) · Locks on Save & Next`
              : 'Unattempted carries 0 marks · No negative deduction'}
          </p>

          <button
            type="button"
            onClick={() => lockAndAdvance(false)}
            className={`w-full sm:w-auto sm:min-w-[210px] min-h-[48px] px-5 py-3 rounded-xl font-semibold text-sm sm:text-base transition-all active:scale-[0.98] flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer ${
              selectedOption
                ? 'bg-slate-900 hover:bg-slate-800 text-white shadow-md shadow-slate-900/15'
                : isLastQuestion
                ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-600/15'
                : 'bg-white hover:bg-slate-50 text-slate-800 border border-slate-300'
            }`}
          >
            <span>
              {isLastQuestion
                ? 'Save & Submit Test'
                : selectedOption
                ? 'Save & Next'
                : 'Skip & Next'}
            </span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>
        </div>
      </div>

      {/* Mid-Exam Logout Confirmation */}
      {showLogoutConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-confirm-title"
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5 text-red-600" />
              </div>
              <div>
                <h3
                  id="logout-confirm-title"
                  className="font-display text-lg font-semibold text-slate-950"
                >
                  Logout &amp; Auto-Submit Test?
                </h3>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                  Logging out now will immediately lock your session and submit all recorded answers. You cannot resume.
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="w-full sm:flex-1 min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Continue Test
              </button>
              <button
                type="button"
                onClick={() => finalizeExam('Manual Logout', false)}
                className="w-full sm:flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                Logout &amp; Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
