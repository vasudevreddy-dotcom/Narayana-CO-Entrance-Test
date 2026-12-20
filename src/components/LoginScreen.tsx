import React, { useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Calendar, Check, Lock, RefreshCw } from 'lucide-react';
import { getTodayIsoDate } from '../data/defaultQuestions';
import {
  CLASS_LEVELS,
  ClassLevel,
  ClassQuestionBank,
  ExamSettings,
  StudentInfo,
} from '../types';
import {
  checkHallTicketRemote,
  formatCoverDate,
  formatDurationLabel,
  isHallTicketLockedLocally,
  normalizeHallTicket,
} from '../utils/storage';
import { formatAppTitle, syncDocumentMeta } from '../utils/documentMeta';

interface LoginScreenProps {
  settings: ExamSettings;
  questionsByClass: ClassQuestionBank;
  studentOnly?: boolean;
  preselectedClass?: ClassLevel | null;
  isLoadingPaper?: boolean;
  paperSyncError?: string | null;
  onRetryLoadPaper?: () => void;
  onStartExam: (student: StudentInfo) => void;
  onOpenAdmin: () => void;
}

const HT_BOX_COUNT = 8;

export const LoginScreen: React.FC<LoginScreenProps> = ({
  settings,
  questionsByClass,
  studentOnly = false,
  preselectedClass = null,
  isLoadingPaper = false,
  paperSyncError = null,
  onRetryLoadPaper,
  onStartExam,
  onOpenAdmin,
}) => {
  const initialClass: ClassLevel =
    preselectedClass && CLASS_LEVELS.includes(preselectedClass)
      ? preselectedClass
      : CLASS_LEVELS.includes(settings.defaultClassLevel)
      ? settings.defaultClassLevel
      : '7th to 8th';
  const [selectedClass, setSelectedClass] = useState<ClassLevel>(initialClass);

  React.useEffect(() => {
    if (preselectedClass && CLASS_LEVELS.includes(preselectedClass)) {
      setSelectedClass(preselectedClass);
    }
  }, [preselectedClass]);

  React.useEffect(() => {
    syncDocumentMeta(selectedClass);
  }, [selectedClass]);
  const [fullName, setFullName] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [htChars, setHtChars] = useState<string[]>(() =>
    Array(HT_BOX_COUNT).fill('')
  );
  const examDate = getTodayIsoDate();
  const [phoneNumber, setPhoneNumber] = useState('');
  const [previousSchool, setPreviousSchool] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const htInputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const activeProfile =
    settings.classProfiles[selectedClass] || settings.classProfiles['7th to 8th'];
  const classQuestions = questionsByClass[selectedClass] || [];
  const hasQuestionsForClass = classQuestions.length > 0;
  const combinedHT = normalizeHallTicket(htChars.join(''));

  const handleHtChange = (index: number, rawValue: string) => {
    const cleaned = rawValue.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (error) setError(null);

    if (!cleaned) {
      const next = [...htChars];
      next[index] = '';
      setHtChars(next);
      return;
    }

    if (cleaned.length > 1) {
      const next = [...htChars];
      for (let i = 0; i < cleaned.length && index + i < HT_BOX_COUNT; i++) {
        next[index + i] = cleaned[i];
      }
      setHtChars(next);
      const focusIdx = Math.min(HT_BOX_COUNT - 1, index + cleaned.length);
      htInputRefs.current[focusIdx]?.focus();
      return;
    }

    const next = [...htChars];
    next[index] = cleaned;
    setHtChars(next);

    if (index < HT_BOX_COUNT - 1) {
      htInputRefs.current[index + 1]?.focus();
    }
  };

  const handleHtKeyDown = (
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (e.key === 'Backspace') {
      if (htChars[index]) {
        const next = [...htChars];
        next[index] = '';
        setHtChars(next);
      } else if (index > 0) {
        const next = [...htChars];
        next[index - 1] = '';
        setHtChars(next);
        htInputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      htInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < HT_BOX_COUNT - 1) {
      htInputRefs.current[index + 1]?.focus();
    }
  };

  const handleHtPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData
      .getData('text')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase()
      .slice(0, HT_BOX_COUNT);
    if (!pasted) return;

    const next = Array(HT_BOX_COUNT).fill('');
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setHtChars(next);
    if (error) setError(null);
    const focusIdx = Math.min(HT_BOX_COUNT - 1, pasted.length);
    htInputRefs.current[focusIdx]?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = fullName.trim();
    const trimmedFather = fatherName.trim();
    const cleanedPhone = phoneNumber.replace(/[^0-9+\-\s]/g, '').trim();
    const phoneDigits = cleanedPhone.replace(/\D/g, '');
    const trimmedSchool = previousSchool.trim();
    const ht = combinedHT; // Optional — may be empty

    if (!trimmedName) {
      setError('Please enter the Student Name.');
      return;
    }

    if (!trimmedFather) {
      setError('Please enter the Father Name.');
      return;
    }

    if (phoneDigits.length < 10) {
      setError('Please enter a valid 10-digit Phone Number (PH.NO.).');
      return;
    }

    if (!trimmedSchool) {
      setError('Please enter your Previous School Name.');
      return;
    }

    if (!hasQuestionsForClass) {
      setError(
        `The question paper for ${selectedClass} has not been uploaded yet (0 questions). Please select another class or contact your Teacher / Admin.`
      );
      return;
    }

    // Hall Ticket No. is optional, but if entered, block duplicate attempts
    if (ht) {
      if (isHallTicketLockedLocally(ht)) {
        setError(
          `Hall Ticket No. "${ht}" has already recorded an attempt on this device. Duplicate attempts are blocked.`
        );
        return;
      }

      if (settings.appsScriptUrl.trim()) {
        setChecking(true);
        const existsRemotely = await checkHallTicketRemote(
          settings.appsScriptUrl,
          ht
        );
        setChecking(false);
        if (existsRemotely) {
          setError(
            `Hall Ticket No. "${ht}" has already submitted this test. Duplicate attempts are not permitted.`
          );
          return;
        }
      }
    }

    onStartExam({
      fullName: trimmedName,
      fatherName: trimmedFather,
      hallTicketNo: ht,
      examDate: examDate || getTodayIsoDate(),
      phoneNumber: cleanedPhone,
      previousSchool: trimmedSchool,
      classInto: selectedClass,
    });
  };

  const { markingScheme } = activeProfile;
  const correctLabel =
    markingScheme.correct > 0
      ? `+${markingScheme.correct}`
      : `${markingScheme.correct}`;
  const wrongLabel =
    markingScheme.wrong < 0
      ? `${markingScheme.wrong}`
      : `-${Math.abs(markingScheme.wrong)}`;
  const wrongAbs = Math.abs(markingScheme.wrong);

  return (
    <div className="min-h-screen frosted-canvas flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 glass-bar border-b">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-13 flex items-center justify-between gap-4">
          <span className="font-display text-sm font-semibold text-slate-800 truncate">
            {formatAppTitle(selectedClass)}
          </span>

          {!studentOnly && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-950 hover:bg-slate-200/60 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-slate-500" />
              <span>Teacher / Admin</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Cover & Entry Slip */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-3.5 sm:px-6 py-5 sm:py-9">
        <form
          onSubmit={handleSubmit}
          noValidate
          className="glass-surface rounded-3xl overflow-hidden"
        >
          {/* 1. Institution Header */}
          <div className="px-5 sm:px-8 pt-7 pb-6 text-center border-b border-slate-200/80 bg-white/55">
            {settings.logoDataUrl && (
              <div className="flex justify-center mb-3">
                <img
                  src={settings.logoDataUrl}
                  alt={`${settings.institutionName} logo`}
                  className="h-14 sm:h-16 w-auto object-contain"
                />
              </div>
            )}

            <h1 className="font-display text-lg sm:text-2xl font-bold tracking-tight text-slate-950">
              {settings.institutionName}
            </h1>

            {settings.programSubtitle.trim() && (
              <p className="font-display text-xs sm:text-sm font-semibold tracking-wider text-blue-700 mt-1">
                {settings.programSubtitle}
              </p>
            )}

            <div className="mt-3 pt-3 border-t border-slate-200/70 max-w-xl mx-auto">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                {activeProfile.examTitle}
              </h2>
            </div>
          </div>

          {/* 2. Dynamic Exam Metadata Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 border-b border-slate-200/80 bg-slate-50/60">
            <div className="px-4 sm:px-5 py-3.5">
              <span className="block text-[11px] font-medium text-slate-500">
                Class Into
              </span>
              <span className="font-display text-sm sm:text-base font-semibold text-blue-700">
                {selectedClass}
              </span>
            </div>
            <div className="px-4 sm:px-5 py-3.5 border-l border-slate-200/80 sm:border-l-0">
              <span className="block text-[11px] font-medium text-slate-500">
                Max. Marks
              </span>
              <span className="font-mono tabular-nums text-sm sm:text-base font-semibold text-slate-900">
                {activeProfile.maxMarks}
              </span>
            </div>
            <div className="px-4 sm:px-5 py-3.5">
              <span className="block text-[11px] font-medium text-slate-500">
                Date
              </span>
              <span className="font-mono tabular-nums text-sm sm:text-base font-semibold text-slate-900">
                {formatCoverDate(examDate)}
              </span>
            </div>
            <div className="px-4 sm:px-5 py-3.5 border-l border-slate-200/80 sm:border-l-0">
              <span className="block text-[11px] font-medium text-slate-500">
                Time
              </span>
              <span className="font-mono tabular-nums text-sm sm:text-base font-semibold text-slate-900">
                {formatDurationLabel(activeProfile.durationMinutes)}
              </span>
            </div>
          </div>

          <div className="p-5 sm:p-8 space-y-7">
            {/* 3. Interactive "Class into" Selector */}
            <section aria-labelledby="class-into-heading" className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h3
                  id="class-into-heading"
                  className="font-display text-base font-semibold text-slate-950"
                >
                  Class Into <span className="text-red-600">*</span>
                </h3>
                <span className="text-xs text-slate-500">
                  Select your promotion class to load syllabus
                </span>
              </div>

              <div
                role="radiogroup"
                aria-label="Class into selection"
                className="grid grid-cols-2 sm:grid-cols-4 gap-2.5"
              >
                {CLASS_LEVELS.map((level) => {
                  const isActive = selectedClass === level;
                  const count = (questionsByClass[level] || []).length;
                  return (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      onClick={() => {
                        setSelectedClass(level);
                        if (error) setError(null);
                      }}
                      className={`min-h-[54px] px-3 py-2 rounded-2xl text-sm font-semibold transition-all duration-150 flex flex-col items-center justify-center gap-0.5 whitespace-nowrap active:scale-[0.98] cursor-pointer ${
                        isActive
                          ? 'bg-slate-900 text-white shadow-sm shadow-slate-900/15 border border-slate-900'
                          : 'bg-white/85 hover:bg-white text-slate-800 border border-slate-200/90 hover:border-slate-300'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        {isActive && <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                        <span>{level}</span>
                      </span>
                      <span
                        className={`text-[11px] font-mono tabular-nums font-medium ${
                          isActive
                            ? count > 0
                              ? 'text-blue-200'
                              : 'text-amber-300'
                            : count > 0
                            ? 'text-emerald-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {count} {count === 1 ? 'Q' : 'Qs'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 4. Narayana Entry Slip Fields */}
            <section aria-labelledby="student-slip-heading" className="space-y-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3
                  id="student-slip-heading"
                  className="font-display text-base font-semibold text-slate-950"
                >
                  Student Entry Details
                </h3>
                <span
                  className={`text-xs font-mono tabular-nums font-semibold ${
                    isLoadingPaper
                      ? 'text-blue-700'
                      : hasQuestionsForClass
                      ? 'text-emerald-700'
                      : 'text-amber-700'
                  }`}
                >
                  {isLoadingPaper
                    ? 'Loading paper...'
                    : hasQuestionsForClass
                    ? `${classQuestions.length} ${classQuestions.length === 1 ? 'Q' : 'Qs'} Ready`
                    : '0 Qs · Empty / Unsynced'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Student Name (Required) */}
                <div>
                  <label
                    htmlFor="student-full-name"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Student Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="student-full-name"
                    type="text"
                    required
                    autoComplete="name"
                    placeholder="Enter student full name"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (error) setError(null);
                    }}
                    className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-white/95 border border-slate-300/90 text-base text-slate-950 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-3 focus:ring-blue-600/15 transition-colors"
                  />
                </div>

                {/* Father Name (Required) */}
                <div>
                  <label
                    htmlFor="father-name"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Father Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="father-name"
                    type="text"
                    required
                    placeholder="Enter father's full name"
                    value={fatherName}
                    onChange={(e) => {
                      setFatherName(e.target.value);
                      if (error) setError(null);
                    }}
                    className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-white/95 border border-slate-300/90 text-base text-slate-950 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-3 focus:ring-blue-600/15 transition-colors"
                  />
                </div>

                {/* Phone Number / PH.NO. (Required) */}
                <div>
                  <label
                    htmlFor="phone-number"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Phone Number{' '}
                    <span className="text-slate-500 font-normal text-xs">
                      (PH.NO.)
                    </span>{' '}
                    <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="phone-number"
                    type="tel"
                    inputMode="numeric"
                    required
                    autoComplete="tel"
                    placeholder="e.g., 9876543210"
                    value={phoneNumber}
                    onChange={(e) => {
                      setPhoneNumber(e.target.value.replace(/[^0-9+\-\s]/g, ''));
                      if (error) setError(null);
                    }}
                    className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-white/95 border border-slate-300/90 font-mono text-base text-slate-950 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-3 focus:ring-blue-600/15 transition-colors"
                  />
                </div>

                {/* Date (Auto-filled today, read-only & non-editable) */}
                <div>
                  <span className="block text-sm font-medium text-slate-800 mb-1.5">
                    Date
                  </span>
                  <div
                    aria-label={`Exam date ${formatCoverDate(examDate)}`}
                    className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-slate-100/90 border border-slate-200/90 flex items-center justify-between gap-2 text-slate-900 select-none"
                  >
                    <span className="flex items-center gap-2 font-mono tabular-nums text-base font-semibold">
                      <Calendar className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>{formatCoverDate(examDate)}</span>
                    </span>
                    <span className="text-[11px] font-medium text-slate-500">
                      Today
                    </span>
                  </div>
                </div>

                {/* Previous School Name (Mandatory) */}
                <div>
                  <label
                    htmlFor="previous-school"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Previous School Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="previous-school"
                    type="text"
                    required
                    placeholder="Enter previous school name"
                    value={previousSchool}
                    onChange={(e) => {
                      setPreviousSchool(e.target.value);
                      if (error) setError(null);
                    }}
                    className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-white/95 border border-slate-300/90 text-base text-slate-950 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-3 focus:ring-blue-600/15 transition-colors"
                  />
                </div>

                {/* Hall Ticket No. (Optional 8-box segmented alphanumeric) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="ht-box-0"
                      className="block text-sm font-medium text-slate-800"
                    >
                      Hall Ticket No.{' '}
                      <span className="text-slate-400 font-normal text-xs">
                        (Optional)
                      </span>
                    </label>
                    {combinedHT && (
                      <button
                        type="button"
                        onClick={() => {
                          setHtChars(Array(HT_BOX_COUNT).fill(''));
                          htInputRefs.current[0]?.focus();
                        }}
                        className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  <div
                    className="grid grid-cols-8 gap-1.5"
                    role="group"
                    aria-label="Optional Hall Ticket Number 8-character input"
                  >
                    {htChars.map((ch, idx) => (
                      <input
                        key={idx}
                        id={`ht-box-${idx}`}
                        ref={(el) => {
                          htInputRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="text"
                        autoCapitalize="characters"
                        autoCorrect="off"
                        autoComplete="off"
                        maxLength={HT_BOX_COUNT}
                        aria-label={`Hall Ticket character ${idx + 1}`}
                        value={ch}
                        onChange={(e) => handleHtChange(idx, e.target.value)}
                        onKeyDown={(e) => handleHtKeyDown(idx, e)}
                        onPaste={handleHtPaste}
                        onFocus={(e) => e.currentTarget.select()}
                        className="w-full min-h-[48px] px-0 text-center rounded-xl bg-white/95 border border-slate-300/90 font-mono text-base sm:text-lg font-semibold text-slate-950 uppercase focus:outline-none focus:border-blue-600 focus:ring-3 focus:ring-blue-600/15 transition-colors"
                      />
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* 5 & 6. Dynamic Exam Syllabus & Instructions (or Clean Empty State) */}
            {activeProfile.syllabus.length === 0 &&
            activeProfile.instructions.length === 0 ? (
              <section
                aria-label="Class syllabus and instructions status"
                className="rounded-2xl border border-dashed border-slate-300 bg-white/65 px-5 py-7 text-center space-y-1.5"
              >
                <p className="font-display text-sm sm:text-base font-semibold text-slate-800">
                  No syllabus or instructions uploaded yet for {selectedClass}
                </p>
                <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                  Once your Teacher / Admin scans or adds the syllabus, instructions, and question paper for {selectedClass}, they will appear here automatically.
                </p>
              </section>
            ) : (
              <>
                {activeProfile.syllabus.length > 0 && (
                  <section aria-labelledby="syllabus-heading" className="space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3
                        id="syllabus-heading"
                        className="font-display text-base font-semibold text-slate-950"
                      >
                        Exam Syllabus
                      </h3>
                      <span className="text-xs font-medium text-blue-700">
                        {selectedClass}
                      </span>
                    </div>

                    <div className="rounded-2xl border border-slate-200/90 bg-white/75 overflow-hidden divide-y divide-slate-200/80">
                      {activeProfile.syllabus.map((row) => (
                        <div
                          key={row.id}
                          className="grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-4 px-4 py-3 text-sm"
                        >
                          <div className="sm:col-span-3 font-display font-semibold text-slate-900">
                            {row.subject}
                          </div>
                          <div className="sm:col-span-9 text-slate-700 leading-relaxed">
                            {row.topics}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {activeProfile.instructions.length > 0 && (
                  <section aria-labelledby="instructions-heading" className="space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3
                        id="instructions-heading"
                        className="font-display text-base font-semibold text-slate-950"
                      >
                        Important Instructions &amp; Marking Scheme
                      </h3>
                      <span className="text-xs font-mono text-slate-500 tabular-nums">
                        {activeProfile.questionCount} Qs · {activeProfile.maxMarks} Marks
                      </span>
                    </div>

                    <div className="rounded-2xl border border-slate-200/90 bg-white/75 p-4 sm:p-5 space-y-4 text-sm text-slate-700 leading-relaxed">
                      <ol className="space-y-2 list-decimal list-outside pl-5">
                        {activeProfile.instructions.map((line, index) => (
                          <li key={index} className="pl-1">
                            {line}
                          </li>
                        ))}
                      </ol>

                      <div className="pt-3 border-t border-slate-200/80 space-y-2">
                        <p>
                          <span className="font-semibold text-slate-900">i.</span> Each
                          question has four alternatives (
                          <strong className="font-mono text-slate-900">
                            1, 2, 3, and 4
                          </strong>
                          ) with only one correct answer.
                        </p>
                        <div className="space-y-1.5">
                          <p>
                            <span className="font-semibold text-slate-900">
                              ii. Marking Scheme:
                            </span>
                          </p>
                          <ul className="pl-5 space-y-1 text-slate-700">
                            <li>
                              (a) Each correct answer carries{' '}
                              <strong className="font-semibold text-emerald-700 font-mono">
                                {correctLabel} Marks
                              </strong>
                            </li>
                            <li>
                              (b) For each wrong answer{' '}
                              <strong className="font-semibold text-red-700 font-mono">
                                {wrongAbs} {wrongAbs === 1 ? 'mark' : 'marks'} will be
                                deducted ({wrongLabel})
                              </strong>
                            </li>
                            <li>
                              (c){' '}
                              <strong className="font-semibold text-slate-900 font-mono">
                                {markingScheme.unattempted === 0
                                  ? 'Zero marks (0)'
                                  : `${markingScheme.unattempted} marks`}
                              </strong>{' '}
                              if not attempted
                            </li>
                          </ul>
                        </div>
                      </div>
                    </div>
                  </section>
                )}
              </>
            )}

            {/* Empty / Loading Class Question Paper Notice */}
            {!hasQuestionsForClass && (
              <div
                role="status"
                className={`rounded-2xl border p-4 flex items-start gap-3 text-sm ${
                  isLoadingPaper
                    ? 'bg-blue-50 border-blue-200 text-blue-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                {isLoadingPaper ? (
                  <RefreshCw className="w-5 h-5 text-blue-600 shrink-0 mt-0.5 animate-spin" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className={`font-semibold ${isLoadingPaper ? 'text-blue-950' : 'text-amber-950'}`}>
                    {isLoadingPaper
                      ? `Loading synced question paper for ${selectedClass}...`
                      : `Question paper for ${selectedClass} is empty / unsynced (0 Qs)`}
                  </p>
                  <p className={`text-xs sm:text-sm ${isLoadingPaper ? 'text-blue-800' : 'text-amber-800'}`}>
                    {isLoadingPaper
                      ? 'Fetching the latest questions from Google Sheets. Please wait a moment.'
                      : paperSyncError
                      ? paperSyncError
                      : studentOnly
                      ? `No questions are currently synced for ${selectedClass}. Ask your Teacher / Admin to sync this class to Google Sheets or share the updated link.`
                      : `Please upload questions for ${selectedClass} or click "Load Questions from Google Sheets" in Teacher / Admin.`}
                  </p>
                  {!isLoadingPaper && onRetryLoadPaper && (
                    <button
                      type="button"
                      onClick={onRetryLoadPaper}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100/70 text-amber-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Load from Sheets</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Validation / Duplicate HT Alert */}
            {error && (
              <div
                role="alert"
                className="rounded-2xl bg-red-50 border border-red-200 p-4 flex items-start gap-3 text-sm text-red-800"
              >
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* 7. Start Test Button */}
            <div className="pt-1">
              <button
                type="submit"
                disabled={checking || !hasQuestionsForClass}
                className="w-full min-h-[54px] px-6 py-3.5 rounded-2xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-sm sm:text-base transition-all flex items-center justify-center gap-2.5 shadow-md shadow-slate-900/15 cursor-pointer"
              >
                <span>
                  {isLoadingPaper
                    ? `Loading ${selectedClass} Paper...`
                    : !hasQuestionsForClass
                    ? `No Questions Synced for ${selectedClass}`
                    : checking
                    ? 'Verifying Hall Ticket...'
                    : 'I have read the instructions — Start Test'}
                </span>
                {!checking && !isLoadingPaper && hasQuestionsForClass && (
                  <ArrowRight className="w-4 h-4 shrink-0" />
                )}
              </button>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
};
