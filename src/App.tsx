import { useCallback, useEffect, useState } from 'react';
import { AdminPanel } from './components/AdminPanel';
import { ExamSession } from './components/ExamSession';
import { LoginScreen } from './components/LoginScreen';
import { ResultScreen } from './components/ResultScreen';
import {
  AppView,
  CLASS_LEVELS,
  ClassLevel,
  ClassQuestionBank,
  ExamResult,
  ExamSettings,
  Question,
  StudentInfo,
} from './types';
import {
  appendResult,
  calculateScoreSummary,
  fetchExamDataFromSheets,
  loadActiveSession,
  loadQuestionsByClass,
  loadResults,
  loadSettings,
  pushResultToSheets,
  saveActiveSession,
  saveQuestionsByClass,
  saveSettings,
  updateResultSyncStatus,
} from './utils/storage';
import { syncDocumentMeta } from './utils/documentMeta';

function parseStudentUrlParams(): {
  studentOnly: boolean;
  preselectedClass: ClassLevel | null;
  sheetUrl: string | null;
} {
  if (typeof window === 'undefined') {
    return { studentOnly: false, preselectedClass: null, sheetUrl: null };
  }

  const searchParams = new URLSearchParams(window.location.search);
  const rawHash = window.location.hash || '';
  const hashLower = rawHash.toLowerCase();
  const hashQueryIdx = rawHash.indexOf('?');
  const hashParams =
    hashQueryIdx !== -1
      ? new URLSearchParams(rawHash.slice(hashQueryIdx + 1))
      : new URLSearchParams();

  const viewParam = (
    searchParams.get('view') ||
    hashParams.get('view') ||
    ''
  )
    .trim()
    .toLowerCase();

  const studentOnly =
    viewParam === 'student' ||
    hashLower === '#exam' ||
    hashLower.startsWith('#exam?');

  const rawClass = (
    searchParams.get('class') ||
    hashParams.get('class') ||
    ''
  )
    .trim()
    .toLowerCase();

  const matchedClass =
    CLASS_LEVELS.find((lvl) => lvl.toLowerCase() === rawClass) ?? null;

  const rawSheet = (
    searchParams.get('sheet') ||
    hashParams.get('sheet') ||
    ''
  ).trim();
  const sheetUrl =
    rawSheet && /^https:\/\/script\.google\.com\//i.test(rawSheet)
      ? rawSheet
      : null;

  return { studentOnly, preselectedClass: matchedClass, sheetUrl };
}

export default function App() {
  const [urlMode, setUrlMode] = useState(() => parseStudentUrlParams());
  const [questionsByClass, setQuestionsByClass] = useState<ClassQuestionBank>(
    () => loadQuestionsByClass()
  );
  const [settings, setSettings] = useState<ExamSettings>(() => loadSettings());
  const [results, setResults] = useState<ExamResult[]>(() => loadResults());

  const [view, setView] = useState<AppView>('login');
  const [activeStudent, setActiveStudent] = useState<StudentInfo | null>(null);
  const [latestResult, setLatestResult] = useState<ExamResult | null>(null);
  const [isSyncingResult, setIsSyncingResult] = useState(false);
  const [isLoadingPaper, setIsLoadingPaper] = useState(false);
  const [paperSyncError, setPaperSyncError] = useState<string | null>(null);

  useEffect(() => {
    syncDocumentMeta(urlMode.preselectedClass);
  }, [urlMode.preselectedClass]);

  const loadQuestionsFromRemoteSheet = useCallback(
    async (scriptUrl: string, currentSettings: ExamSettings) => {
      const trimmed = scriptUrl.trim();
      if (!trimmed) return;
      setIsLoadingPaper(true);
      setPaperSyncError(null);
      const res = await fetchExamDataFromSheets(
        trimmed,
        currentSettings,
        urlMode.preselectedClass ?? undefined
      );
      setIsLoadingPaper(false);

      if (!res.ok) {
        setPaperSyncError(
          res.error || 'Could not load the latest question paper from Google Sheets.'
        );
        return;
      }

      if (res.settingsPatch) {
        setSettings((prev) => {
          const next: ExamSettings = {
            ...prev,
            ...res.settingsPatch,
            appsScriptUrl: trimmed,
          };
          saveSettings(next);
          return next;
        });
      }

      if (res.questionsByClass) {
        setQuestionsByClass((prev) => {
          const merged: ClassQuestionBank = { ...prev };
          for (const lvl of CLASS_LEVELS) {
            if (Array.isArray(res.questionsByClass?.[lvl])) {
              merged[lvl] = res.questionsByClass[lvl] as Question[];
            }
          }
          saveQuestionsByClass(merged);
          return merged;
        });
      } else if (Array.isArray(res.questions)) {
        const targetLvl = urlMode.preselectedClass ?? '7th to 8th';
        setQuestionsByClass((prev) => {
          const merged: ClassQuestionBank = {
            ...prev,
            [targetLvl]: res.questions as Question[],
          };
          saveQuestionsByClass(merged);
          return merged;
        });
      }
    },
    [urlMode.preselectedClass]
  );

  // If a student link includes ?sheet=<apps_script_url>, save it and pull all synced class questions.
  // Also auto-pull when in student-only mode or when local storage has 0 questions total.
  // Never overwrite unsynced teacher-preview questions when not in student-only mode.
  useEffect(() => {
    const remoteUrl = (urlMode.sheetUrl || settings.appsScriptUrl).trim();
    if (!remoteUrl) return;

    if (urlMode.sheetUrl && urlMode.sheetUrl !== settings.appsScriptUrl) {
      const updatedSettings: ExamSettings = {
        ...settings,
        appsScriptUrl: urlMode.sheetUrl,
      };
      saveSettings(updatedSettings);
      setSettings(updatedSettings);
    }

    const totalLocalQuestions = CLASS_LEVELS.reduce(
      (sum, lvl) => sum + (questionsByClass[lvl]?.length || 0),
      0
    );
    const shouldAutoFetch =
      urlMode.studentOnly || Boolean(urlMode.sheetUrl) || totalLocalQuestions === 0;

    if (shouldAutoFetch) {
      void loadQuestionsFromRemoteSheet(remoteUrl, settings);
    }
    // Intentionally run when URL mode or configured sheet link changes on startup
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlMode.studentOnly, urlMode.sheetUrl]);

  useEffect(() => {
    const syncUrlMode = () => {
      const next = parseStudentUrlParams();
      setUrlMode(next);
      if (next.studentOnly) {
        setView((curr) => (curr === 'admin' ? 'login' : curr));
      }
    };
    window.addEventListener('hashchange', syncUrlMode);
    window.addEventListener('popstate', syncUrlMode);
    return () => {
      window.removeEventListener('hashchange', syncUrlMode);
      window.removeEventListener('popstate', syncUrlMode);
    };
  }, []);

  const syncResultToSheets = useCallback(
    async (result: ExamResult, scriptUrl: string) => {
      if (!scriptUrl.trim() || result.syncedToSheets) return;
      setIsSyncingResult(true);
      const outcome = await pushResultToSheets(scriptUrl, result);
      setIsSyncingResult(false);

      const updatedList = updateResultSyncStatus(
        result.id,
        outcome.ok,
        outcome.error
      );
      setResults(updatedList);
      setLatestResult((prev) =>
        prev && prev.id === result.id
          ? { ...prev, syncedToSheets: outcome.ok, syncError: outcome.error }
          : prev
      );
    },
    []
  );

  // Auto-submit & lock if an active exam session was abruptly terminated (e.g., hard refresh)
  useEffect(() => {
    const interrupted = loadActiveSession();
    if (!interrupted) return;

    const fallbackProfile =
      settings.classProfiles[interrupted.student.classInto] ||
      settings.classProfiles[settings.defaultClassLevel];
    const scheme = interrupted.markingScheme || fallbackProfile.markingScheme;

    const summary = calculateScoreSummary(
      interrupted.answers,
      interrupted.totalQuestions,
      scheme
    );
    const durationSeconds = Math.max(
      1,
      Math.round((Date.now() - interrupted.startedAtMs) / 1000)
    );

    const recoveredResult: ExamResult = {
      id: `res-rec-${Date.now()}`,
      timestamp: new Date().toISOString(),
      examDate: interrupted.student.examDate,
      studentName: interrupted.student.fullName,
      fatherName: interrupted.student.fatherName,
      hallTicketNo: interrupted.student.hallTicketNo,
      phoneNumber: interrupted.student.phoneNumber,
      previousSchool: interrupted.student.previousSchool,
      classInto: interrupted.student.classInto,
      correctCount: summary.correctCount,
      wrongCount: summary.wrongCount,
      unattemptedCount: summary.unattemptedCount,
      finalScore: summary.finalScore,
      maxMarks: interrupted.maxMarks || fallbackProfile.maxMarks,
      totalQuestions: interrupted.totalQuestions,
      attemptedCount: summary.attemptedCount,
      submitReason: 'Page Exit / Refresh',
      durationSeconds,
      questionLog: interrupted.answers,
      syncedToSheets: false,
    };

    const updated = appendResult(recoveredResult);
    saveActiveSession(null);
    setResults(updated);
    setLatestResult(recoveredResult);
    setView('result');

    if (settings.appsScriptUrl.trim()) {
      void syncResultToSheets(recoveredResult, settings.appsScriptUrl);
    }
  }, [
    settings.appsScriptUrl,
    settings.classProfiles,
    settings.defaultClassLevel,
    syncResultToSheets,
  ]);

  const handleStartExam = (student: StudentInfo) => {
    const classQuestions = questionsByClass[student.classInto] || [];
    if (classQuestions.length === 0) return;
    setActiveStudent(student);
    setLatestResult(null);
    setView('exam');
  };

  const handleExamComplete = useCallback(
    (result: ExamResult) => {
      const updated = loadResults();
      setResults(updated);
      setLatestResult(result);
      setActiveStudent(null);
      setView('result');

      if (settings.appsScriptUrl.trim() && !result.syncedToSheets) {
        void syncResultToSheets(result, settings.appsScriptUrl);
      }
    },
    [settings.appsScriptUrl, syncResultToSheets]
  );

  const handleUpdateClassQuestions = (classLevel: ClassLevel, next: Question[]) => {
    setQuestionsByClass((prev) => {
      const updated: ClassQuestionBank = {
        ...prev,
        [classLevel]: next,
      };
      saveQuestionsByClass(updated);
      return updated;
    });
  };

  const handleUpdateAllQuestions = (nextBank: ClassQuestionBank) => {
    saveQuestionsByClass(nextBank);
    setQuestionsByClass(nextBank);
  };

  const handleUpdateSettings = (next: ExamSettings) => {
    saveSettings(next);
    setSettings(next);
  };

  const handleUpdateResults = (next: ExamResult[]) => {
    setResults(next);
  };

  if (view === 'exam' && activeStudent) {
    const activeQuestions = questionsByClass[activeStudent.classInto] || [];
    return (
      <ExamSession
        student={activeStudent}
        questions={activeQuestions}
        settings={settings}
        onComplete={handleExamComplete}
      />
    );
  }

  if (view === 'result' && latestResult) {
    return (
      <ResultScreen
        result={latestResult}
        settings={settings}
        isSyncing={isSyncingResult}
        onRetrySync={(res) => syncResultToSheets(res, settings.appsScriptUrl)}
        onReturnToLogin={() => {
          setLatestResult(null);
          setView('login');
        }}
      />
    );
  }

  if (view === 'admin' && !urlMode.studentOnly) {
    return (
      <AdminPanel
        questionsByClass={questionsByClass}
        results={results}
        settings={settings}
        onUpdateClassQuestions={handleUpdateClassQuestions}
        onUpdateAllQuestions={handleUpdateAllQuestions}
        onUpdateSettings={handleUpdateSettings}
        onUpdateResults={handleUpdateResults}
        onExit={() => setView('login')}
      />
    );
  }

  return (
    <LoginScreen
      settings={settings}
      questionsByClass={questionsByClass}
      studentOnly={urlMode.studentOnly}
      preselectedClass={urlMode.preselectedClass}
      isLoadingPaper={isLoadingPaper}
      paperSyncError={paperSyncError}
      onRetryLoadPaper={
        (urlMode.sheetUrl || settings.appsScriptUrl).trim()
          ? () =>
              void loadQuestionsFromRemoteSheet(
                urlMode.sheetUrl || settings.appsScriptUrl,
                settings
              )
          : undefined
      }
      onStartExam={handleStartExam}
      onOpenAdmin={() => {
        if (!urlMode.studentOnly) {
          setView('admin');
        }
      }}
    />
  );
}
