import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  CloudUpload,
  Code2,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  ImagePlus,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  CLASS_LEVELS,
  ClassExamProfile,
  ClassLevel,
  ClassQuestionBank,
  ExamResult,
  ExamSettings,
  OPTION_KEYS,
  OptionKey,
  Question,
  SyllabusItem,
} from '../types';
import {
  clearClassResultsFromSheets,
  clearClassResultsLocally,
  deleteResultFromSheets,
  deleteResultLocally,
  downloadQuestionsCsv,
  downloadQuestionsJson,
  downloadResultsCsv,
  downloadResultsJson,
  fetchExamDataFromSheets,
  formatCoverDate,
  formatMasterTimer,
  loadLockedHallTickets,
  parseBulkQuestions,
  parseQuestionsJsonImport,
  pushCoverToSheets,
  pushQuestionsToSheets,
  pushResultToSheets,
  replaceClassQuestionsInSheets,
  unlockHallTicket,
  updateResultSyncStatus,
} from '../utils/storage';
import {
  buildCleanStudentUrl,
  formatAppTitle,
  syncDocumentMeta,
} from '../utils/documentMeta';
import { AppsScriptModal } from './AppsScriptModal';
import { ScanPaperModal } from './ScanPaperModal';
import { ScanCoverModal } from './ScanCoverModal';
import { RegenerateQuestionModal } from './RegenerateQuestionModal';
import { MathText } from './MathText';
import { hasMathSyntax } from '../utils/mathFormat';

interface AdminPanelProps {
  questionsByClass: ClassQuestionBank;
  results: ExamResult[];
  settings: ExamSettings;
  onUpdateClassQuestions: (classLevel: ClassLevel, questions: Question[]) => void;
  onUpdateAllQuestions: (bank: ClassQuestionBank) => void;
  onUpdateSettings: (settings: ExamSettings) => void;
  onUpdateResults: (results: ExamResult[]) => void;
  onExit: () => void;
}

type AdminTab = 'cover' | 'questions' | 'results' | 'sheets';

const SAMPLE_BULK_CSV = `Subject,Question,Option 1,Option 2,Option 3,Option 4,Correct Option,Time Limit (s)
Mathematics,"What is the value of 12 × 15?","160","170","180","190",3,90
Physics,"Which instrument is used to measure temperature?","Barometer","Thermometer","Ammeter","Hydrometer",2,60
Chemistry,"Which gas turns lime water milky?","Oxygen","Nitrogen","Carbon dioxide","Hydrogen",3,60`;

export const AdminPanel: React.FC<AdminPanelProps> = ({
  questionsByClass,
  results,
  settings,
  onUpdateClassQuestions,
  onUpdateAllQuestions,
  onUpdateSettings,
  onUpdateResults,
  onExit,
}) => {
  const [authenticated, setAuthenticated] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTab>('cover');
  const [showScriptModal, setShowScriptModal] = useState(false);
  const [showScanModal, setShowScanModal] = useState(false);
  const [showCoverScanModal, setShowCoverScanModal] = useState(false);
  const [coverScanBanner, setCoverScanBanner] = useState<string | null>(null);
  const [regenTarget, setRegenTarget] = useState<{
    question: Question;
    questionNumber: number;
  } | null>(null);
  const [linkClass, setLinkClass] = useState<ClassLevel | ''>('');
  const [studentLinkCopied, setStudentLinkCopied] = useState(false);

  const studentLinkInfo = useMemo(
    () => buildCleanStudentUrl(linkClass, undefined, settings.appsScriptUrl),
    [linkClass, settings.appsScriptUrl]
  );
  const studentExamUrl = studentLinkInfo.url;

  const handleCopyStudentLink = async () => {
    try {
      await navigator.clipboard.writeText(studentExamUrl);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = studentExamUrl;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setStudentLinkCopied(true);
    window.setTimeout(() => setStudentLinkCopied(false), 2400);
  };

  // Draft Cover & Per-Class Rules state (shared class selector for Cover & Questions)
  const initialClass: ClassLevel = CLASS_LEVELS.includes(settings.defaultClassLevel)
    ? settings.defaultClassLevel
    : '7th to 8th';
  const [draft, setDraft] = useState<ExamSettings>(settings);
  const [editingClass, setEditingClass] = useState<ClassLevel>(initialClass);
  const [coverSaved, setCoverSaved] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);

  // Question CRUD state (scoped to editingClass)
  const [subjectFilter, setSubjectFilter] = useState<string>('All');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showQuestionForm, setShowQuestionForm] = useState(false);
  const [qSubject, setQSubject] = useState('Mathematics');
  const [qText, setQText] = useState('');
  const [qOptions, setQOptions] = useState<Record<OptionKey, string>>({
    '1': '',
    '2': '',
    '3': '',
    '4': '',
  });
  const [qCorrect, setQCorrect] = useState<OptionKey>('1');
  const [qTime, setQTime] = useState(settings.defaultQuestionTimeSeconds);
  const [qDiagramDataUrl, setQDiagramDataUrl] = useState<string | undefined>(undefined);
  const [qFormError, setQFormError] = useState<string | null>(null);

  // Bulk import state
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkRaw, setBulkRaw] = useState('');
  const [bulkReplace, setBulkReplace] = useState(false);
  const [bulkStatus, setBulkStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(
    null
  );

  // JSON import state
  const [showJsonImport, setShowJsonImport] = useState(false);
  const [jsonImportFileName, setJsonImportFileName] = useState('');
  const [jsonImportPreview, setJsonImportPreview] = useState<{
    questions: Question[];
    questionsByClass?: Partial<ClassQuestionBank>;
    detectedClass?: ClassLevel;
    errors: string[];
  } | null>(null);
  const [jsonImportReplace, setJsonImportReplace] = useState(true);

  // Google Sheets sync state
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [pushingClassQuestions, setPushingClassQuestions] = useState<ClassLevel | null>(null);
  const [loadingClassQuestions, setLoadingClassQuestions] = useState<ClassLevel | null>(null);
  const [pushingCover, setPushingCover] = useState(false);
  const [retryingResults, setRetryingResults] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);

  // Results search, class filter, deletion confirmations & locks
  const [searchQuery, setSearchQuery] = useState('');
  const [resultsClassFilter, setResultsClassFilter] = useState<ClassLevel | 'All'>('All');
  const [expandedResultId, setExpandedResultId] = useState<string | null>(null);
  const [lockedHTs, setLockedHTs] = useState<string[]>(() => loadLockedHallTickets());
  const [deleteTargetResult, setDeleteTargetResult] = useState<ExamResult | null>(null);
  const [deletingResult, setDeletingResult] = useState(false);
  const [clearClassModalStep, setClearClassModalStep] = useState<0 | 1 | 2>(0);
  const [clearingClassResults, setClearingClassResults] = useState(false);

  useEffect(() => {
    syncDocumentMeta(editingClass);
  }, [editingClass]);

  const activeClassProfile =
    draft.classProfiles[editingClass] || draft.classProfiles['7th to 8th'];
  const classQuestions = questionsByClass[editingClass] || [];
  const totalQuestionsAllClasses = useMemo(
    () =>
      CLASS_LEVELS.reduce(
        (acc, lvl) => acc + (questionsByClass[lvl]?.length || 0),
        0
      ),
    [questionsByClass]
  );

  const updateCurrentClassQuestions = (next: Question[]) => {
    onUpdateClassQuestions(editingClass, next);
  };

  const handleSwitchQuestionClass = (level: ClassLevel) => {
    setEditingClass(level);
    setSubjectFilter('All');
    setShowQuestionForm(false);
    setShowJsonImport(false);
    setJsonImportPreview(null);
    setJsonImportFileName('');
    setEditingId(null);
    setBulkStatus(null);
  };

  const updateClassProfile = (
    updater: (profile: ClassExamProfile) => ClassExamProfile
  ) => {
    setDraft((prev) => ({
      ...prev,
      classProfiles: {
        ...prev.classProfiles,
        [editingClass]: updater(prev.classProfiles[editingClass]),
      },
    }));
  };

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinInput.trim() === settings.adminPin) {
      setAuthenticated(true);
      setPinError(null);
      setPinInput('');
    } else {
      setPinError('Incorrect Admin PIN. Please try again.');
    }
  };

  // --- Logo upload ---
  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setLogoError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setLogoError('Please choose an image file (PNG, JPG, SVG, or WebP).');
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      setLogoError('Logo image should be smaller than 1.5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDraft((prev) => ({ ...prev, logoDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  // --- Per-Class Syllabus helpers ---
  const handleAddSyllabusRow = () => {
    const nextItem: SyllabusItem = {
      id: `syl-${Date.now()}`,
      subject: '',
      topics: '',
    };
    updateClassProfile((p) => ({ ...p, syllabus: [...p.syllabus, nextItem] }));
  };

  const handleUpdateSyllabusRow = (
    id: string,
    field: 'subject' | 'topics',
    value: string
  ) => {
    updateClassProfile((p) => ({
      ...p,
      syllabus: p.syllabus.map((row) =>
        row.id === id ? { ...row, [field]: value } : row
      ),
    }));
  };

  const handleRemoveSyllabusRow = (id: string) => {
    updateClassProfile((p) => ({
      ...p,
      syllabus: p.syllabus.filter((row) => row.id !== id),
    }));
  };

  // --- Per-Class Instructions helpers ---
  const handleUpdateInstruction = (idx: number, value: string) => {
    updateClassProfile((p) => ({
      ...p,
      instructions: p.instructions.map((line, i) => (i === idx ? value : line)),
    }));
  };

  const handleAddInstruction = () => {
    updateClassProfile((p) => ({
      ...p,
      instructions: [...p.instructions, ''],
    }));
  };

  const handleRemoveInstruction = (idx: number) => {
    updateClassProfile((p) => ({
      ...p,
      instructions: p.instructions.filter((_, i) => i !== idx),
    }));
  };

  const handleSaveCoverSettings = (e: React.FormEvent) => {
    e.preventDefault();

    const cleanedProfiles = {} as Record<ClassLevel, ClassExamProfile>;
    for (const level of CLASS_LEVELS) {
      const p = draft.classProfiles[level];
      cleanedProfiles[level] = {
        examTitle: p.examTitle.trim() || `${level} CO-SELECTION TEST`,
        maxMarks: Math.max(1, Number(p.maxMarks) || 240),
        questionCount: Math.max(1, Number(p.questionCount) || 60),
        durationMinutes: Math.max(1, Math.min(360, Number(p.durationMinutes) || 120)),
        syllabus: p.syllabus
          .map((s) => ({
            ...s,
            subject: s.subject.trim(),
            topics: s.topics.trim(),
          }))
          .filter((s) => s.subject || s.topics),
        instructions: p.instructions.map((i) => i.trim()).filter(Boolean),
        markingScheme: {
          correct: Number(p.markingScheme.correct) || 0,
          wrong: Number(p.markingScheme.wrong) || 0,
          unattempted: Number(p.markingScheme.unattempted) || 0,
        },
      };
    }

    const cleaned: ExamSettings = {
      ...draft,
      institutionName: draft.institutionName.trim() || 'INSTITUTION NAME',
      programSubtitle: draft.programSubtitle.trim(),
      defaultQuestionTimeSeconds: Math.max(
        10,
        Math.min(600, Number(draft.defaultQuestionTimeSeconds) || 90)
      ),
      classProfiles: cleanedProfiles,
      appsScriptUrl: draft.appsScriptUrl.trim(),
      adminPin: draft.adminPin.trim() || settings.adminPin,
    };

    onUpdateSettings(cleaned);
    setDraft(cleaned);
    setCoverSaved(true);
    window.setTimeout(() => setCoverSaved(false), 2400);
  };

  const handleApplyScannedCover = (patch: Partial<ClassExamProfile>) => {
    const existingProfile = draft.classProfiles[editingClass];
    const mergedProfile: ClassExamProfile = {
      ...existingProfile,
      ...patch,
      markingScheme: patch.markingScheme
        ? { ...existingProfile.markingScheme, ...patch.markingScheme }
        : existingProfile.markingScheme,
      syllabus: patch.syllabus !== undefined ? patch.syllabus : existingProfile.syllabus,
      instructions:
        patch.instructions !== undefined ? patch.instructions : existingProfile.instructions,
    };

    const nextSettings: ExamSettings = {
      ...draft,
      classProfiles: {
        ...draft.classProfiles,
        [editingClass]: mergedProfile,
      },
    };

    setDraft(nextSettings);
    onUpdateSettings(nextSettings);
    setShowCoverScanModal(false);
    setCoverScanBanner(
      `Applied scanned cover, ${mergedProfile.syllabus.length} syllabus item${
        mergedProfile.syllabus.length === 1 ? '' : 's'
      }, and ${mergedProfile.instructions.length} instruction${
        mergedProfile.instructions.length === 1 ? '' : 's'
      } to ${editingClass}.`
    );
    window.setTimeout(() => setCoverScanBanner(null), 5000);
  };

  // --- Questions CRUD (scoped to editingClass) ---
  const availableSubjects = useMemo(() => {
    const set = new Set<string>(['Mathematics', 'Physics', 'Chemistry']);
    activeClassProfile.syllabus.forEach((s) => {
      if (s.subject.trim()) {
        const formatted =
          s.subject.charAt(0).toUpperCase() + s.subject.slice(1).toLowerCase();
        set.add(formatted);
      }
    });
    classQuestions.forEach((q) => {
      if (q.subject.trim()) set.add(q.subject.trim());
    });
    return Array.from(set);
  }, [activeClassProfile.syllabus, classQuestions]);

  const filteredQuestions = useMemo(() => {
    if (subjectFilter === 'All') return classQuestions;
    return classQuestions.filter(
      (q) => q.subject.toLowerCase() === subjectFilter.toLowerCase()
    );
  }, [classQuestions, subjectFilter]);

  const openNewQuestion = () => {
    setEditingId(null);
    setQSubject(
      subjectFilter !== 'All'
        ? subjectFilter
        : availableSubjects[0] || 'Mathematics'
    );
    setQText('');
    setQOptions({ '1': '', '2': '', '3': '', '4': '' });
    setQCorrect('1');
    setQTime(settings.defaultQuestionTimeSeconds);
    setQDiagramDataUrl(undefined);
    setQFormError(null);
    setShowQuestionForm(true);
    setShowBulkImport(false);
  };

  const openEditQuestion = (q: Question) => {
    setEditingId(q.id);
    setQSubject(q.subject || 'General');
    setQText(q.text);
    setQOptions({ ...q.options });
    setQCorrect(q.correctOption);
    setQTime(q.timeLimitSeconds);
    setQDiagramDataUrl(q.diagramDataUrl);
    setQFormError(null);
    setShowQuestionForm(true);
    setShowBulkImport(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleQuestionDiagramUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setQDiagramDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleAddScannedQuestions = async (scanned: Question[]) => {
    const targetClass = editingClass;
    const updated = [...(questionsByClass[targetClass] || []), ...scanned];
    onUpdateClassQuestions(targetClass, updated);

    if (settings.appsScriptUrl.trim()) {
      const syncRes = await pushQuestionsToSheets(
        settings.appsScriptUrl,
        scanned,
        targetClass
      );
      if (syncRes.ok) {
        setSyncFeedback({
          type: 'ok',
          msg: `Added ${scanned.length} extracted ${scanned.length === 1 ? 'question' : 'questions'} to ${targetClass} and synced to Google Sheets.`,
        });
      } else {
        setSyncFeedback({
          type: 'ok',
          msg: `Added ${scanned.length} extracted ${scanned.length === 1 ? 'question' : 'questions'} to ${targetClass} locally (Sheets note: ${syncRes.error || 'update Code.gs'}).`,
        });
      }
    } else {
      setSyncFeedback({
        type: 'ok',
        msg: `Added ${scanned.length} extracted ${scanned.length === 1 ? 'question' : 'questions'} to ${targetClass}.`,
      });
    }
  };

  const handleReplaceSingleQuestion = (updated: Question) => {
    const targetClass = editingClass;
    const nextList = (questionsByClass[targetClass] || []).map((q) =>
      q.id === updated.id ? updated : q
    );
    onUpdateClassQuestions(targetClass, nextList);

    // If the Edit Question form is currently open for this exact question, sync its fields too
    if (showQuestionForm && editingId === updated.id) {
      setQSubject(updated.subject || 'Mathematics');
      setQText(updated.text);
      setQOptions({ ...updated.options });
      setQCorrect(updated.correctOption);
      setQDiagramDataUrl(updated.diagramDataUrl);
    }

    const num = regenTarget?.questionNumber;
    setRegenTarget(null);
    setSyncFeedback({
      type: 'ok',
      msg: num
        ? `Replaced Q${num} in ${targetClass} with refreshed LaTeX scan.`
        : `Question updated in ${targetClass} with refreshed LaTeX scan.`,
    });
  };

  const handleSaveQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!qText.trim()) {
      setQFormError('Question text is required.');
      return;
    }
    if (
      !qOptions['1'].trim() ||
      !qOptions['2'].trim() ||
      !qOptions['3'].trim() ||
      !qOptions['4'].trim()
    ) {
      setQFormError('All four options (1, 2, 3, 4) are required.');
      return;
    }

    const sanitizedTime = Math.max(10, Math.min(3600, Number(qTime) || 90));
    const subjectName = qSubject.trim() || 'Mathematics';

    if (editingId) {
      updateCurrentClassQuestions(
        classQuestions.map((q) =>
          q.id === editingId
            ? {
                ...q,
                subject: subjectName,
                text: qText.trim(),
                options: {
                  '1': qOptions['1'].trim(),
                  '2': qOptions['2'].trim(),
                  '3': qOptions['3'].trim(),
                  '4': qOptions['4'].trim(),
                },
                correctOption: qCorrect,
                timeLimitSeconds: sanitizedTime,
                diagramDataUrl: qDiagramDataUrl,
              }
            : q
        )
      );
    } else {
      const next: Question = {
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        subject: subjectName,
        text: qText.trim(),
        options: {
          '1': qOptions['1'].trim(),
          '2': qOptions['2'].trim(),
          '3': qOptions['3'].trim(),
          '4': qOptions['4'].trim(),
        },
        correctOption: qCorrect,
        timeLimitSeconds: sanitizedTime,
        diagramDataUrl: qDiagramDataUrl,
      };
      updateCurrentClassQuestions([...classQuestions, next]);
    }

    setShowQuestionForm(false);
    setEditingId(null);
  };

  const handleDeleteQuestion = (id: string) => {
    updateCurrentClassQuestions(classQuestions.filter((q) => q.id !== id));
  };

  const handleMoveQuestionById = (id: string, delta: -1 | 1) => {
    const idx = classQuestions.findIndex((q) => q.id === id);
    const target = idx + delta;
    if (idx === -1 || target < 0 || target >= classQuestions.length) return;
    const copy = [...classQuestions];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    updateCurrentClassQuestions(copy);
  };

  // --- Bulk CSV / File Import ---
  const handleCsvFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBulkRaw(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleRunBulkImport = () => {
    setBulkStatus(null);
    const { questions: parsed, errors } = parseBulkQuestions(
      bulkRaw,
      settings.defaultQuestionTimeSeconds
    );
    if (parsed.length === 0) {
      setBulkStatus({
        type: 'err',
        msg: errors[0] || 'No valid questions found in pasted input.',
      });
      return;
    }

    updateCurrentClassQuestions(
      bulkReplace ? parsed : [...classQuestions, ...parsed]
    );
    setBulkRaw('');
    setBulkStatus({
      type: 'ok',
      msg: `Imported ${parsed.length} ${parsed.length === 1 ? 'question' : 'questions'} into ${editingClass}${
        errors.length > 0 ? ` (${errors.length} skipped)` : ''
      }.`,
    });
  };

  // --- Lossless JSON Import / Export ---
  const handleJsonFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setJsonImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const result = parseQuestionsJsonImport(
          reader.result,
          settings.defaultQuestionTimeSeconds,
          editingClass
        );
        setJsonImportPreview(result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleConfirmJsonImport = () => {
    if (!jsonImportPreview || jsonImportPreview.questions.length === 0) return;

    if (jsonImportPreview.questionsByClass) {
      const mergedBank: ClassQuestionBank = { ...questionsByClass };
      let importedTotal = 0;
      const updatedClasses: string[] = [];
      for (const lvl of CLASS_LEVELS) {
        const incoming = jsonImportPreview.questionsByClass[lvl];
        if (Array.isArray(incoming)) {
          mergedBank[lvl] = jsonImportReplace
            ? incoming
            : [...(mergedBank[lvl] || []), ...incoming];
          if (incoming.length > 0) {
            importedTotal += incoming.length;
            updatedClasses.push(`${lvl} (${incoming.length})`);
          }
        }
      }
      onUpdateAllQuestions(mergedBank);
      setSyncFeedback({
        type: 'ok',
        msg: `Imported ${importedTotal} questions from JSON across: ${updatedClasses.join(', ')}.`,
      });
    } else {
      const next = jsonImportReplace
        ? jsonImportPreview.questions
        : [...classQuestions, ...jsonImportPreview.questions];
      updateCurrentClassQuestions(next);
      setSyncFeedback({
        type: 'ok',
        msg: `${jsonImportReplace ? 'Replaced' : 'Appended'} ${jsonImportPreview.questions.length} ${
          jsonImportPreview.questions.length === 1 ? 'question' : 'questions'
        } for ${editingClass} from JSON (${next.length} total).`,
      });
    }

    setShowJsonImport(false);
    setJsonImportPreview(null);
    setJsonImportFileName('');
  };

  const handleSyncClassQuestionsToSheets = async (targetClass: ClassLevel) => {
    const url = (draft.appsScriptUrl || settings.appsScriptUrl).trim();
    if (!url) {
      setSyncFeedback({
        type: 'err',
        msg: 'Enter your Google Apps Script Web App URL in the Google Sheets tab first.',
      });
      setActiveTab('sheets');
      return;
    }

    const list = questionsByClass[targetClass] || [];
    setPushingClassQuestions(targetClass);
    setSyncFeedback(null);
    const res = await replaceClassQuestionsInSheets(url, targetClass, list);
    setPushingClassQuestions(null);

    if (!res.ok) {
      setSyncFeedback({
        type: 'err',
        msg: res.error || `Failed to sync ${targetClass} questions to Google Sheets.`,
      });
      return;
    }

    const diagramNote =
      res.skippedDiagrams && res.skippedDiagrams > 0
        ? ` (${res.skippedDiagrams} large diagram image${res.skippedDiagrams === 1 ? '' : 's'} skipped due to Sheets 50k cell limit—keep JSON backup too)`
        : '';

    setSyncFeedback({
      type: 'ok',
      msg: `Synced ${res.replaced ?? list.length} ${targetClass} ${
        (res.replaced ?? list.length) === 1 ? 'question' : 'questions'
      } to Google Sheets. Other classes were untouched.${diagramNote}`,
    });
  };

  const handleLoadClassQuestionsFromSheets = async (targetClass: ClassLevel) => {
    const url = (draft.appsScriptUrl || settings.appsScriptUrl).trim();
    if (!url) {
      setSyncFeedback({
        type: 'err',
        msg: 'Enter your Google Apps Script Web App URL in the Google Sheets tab first.',
      });
      setActiveTab('sheets');
      return;
    }

    setLoadingClassQuestions(targetClass);
    setSyncFeedback(null);
    const res = await fetchExamDataFromSheets(url, settings, targetClass);
    setLoadingClassQuestions(null);

    if (!res.ok) {
      setSyncFeedback({
        type: 'err',
        msg: res.error || `Failed to load ${targetClass} questions from Google Sheets.`,
      });
      return;
    }

    const incoming =
      res.questionsByClass && Array.isArray(res.questionsByClass[targetClass])
        ? res.questionsByClass[targetClass] || []
        : Array.isArray(res.questions)
        ? res.questions
        : [];

    onUpdateClassQuestions(targetClass, incoming);
    setSyncFeedback({
      type: 'ok',
      msg:
        incoming.length > 0
          ? `Loaded ${incoming.length} ${targetClass} ${
              incoming.length === 1 ? 'question' : 'questions'
            } from Google Sheets.`
          : `Google Sheets currently has 0 questions for ${targetClass}. Other classes were untouched.`,
    });
  };

  // --- Google Sheets Sync ---
  const handleSyncFromSheets = async (urlOverride?: string) => {
    const url = (urlOverride ?? draft.appsScriptUrl).trim();
    if (!url) {
      setSyncFeedback({
        type: 'err',
        msg: 'Enter your Google Apps Script Web App URL first.',
      });
      setActiveTab('sheets');
      return;
    }

    setSyncingSheets(true);
    setSyncFeedback(null);
    const res = await fetchExamDataFromSheets(url, settings);
    setSyncingSheets(false);

    if (!res.ok) {
      setSyncFeedback({ type: 'err', msg: res.error || 'Sync failed.' });
      return;
    }

    const parts: string[] = [];
    if (res.settingsPatch) {
      const merged = { ...draft, ...res.settingsPatch, appsScriptUrl: url };
      onUpdateSettings(merged);
      setDraft(merged);
      parts.push('Cover & class rules');
    } else if (url !== settings.appsScriptUrl) {
      const merged = { ...draft, appsScriptUrl: url };
      onUpdateSettings(merged);
      setDraft(merged);
    }

    if (res.questionsByClass) {
      const mergedBank: ClassQuestionBank = { ...questionsByClass };
      const summaryParts: string[] = [];
      for (const level of CLASS_LEVELS) {
        const incoming = res.questionsByClass[level];
        if (Array.isArray(incoming)) {
          mergedBank[level] = incoming;
          if (incoming.length > 0) {
            summaryParts.push(`${level}: ${incoming.length}`);
          }
        }
      }
      onUpdateAllQuestions(mergedBank);
      parts.push(
        summaryParts.length > 0
          ? `questions (${summaryParts.join(', ')})`
          : '0 questions across classes'
      );
    } else if (Array.isArray(res.questions)) {
      onUpdateClassQuestions(editingClass, res.questions);
      parts.push(`${res.questions.length} questions for ${editingClass}`);
    }

    setSyncFeedback({
      type: 'ok',
      msg:
        parts.length > 0
          ? `Synced ${parts.join(' and ')} from Google Sheets.`
          : 'Connected to Google Sheets. Add rows in the Questions tab and sync again.',
    });
  };

  const handlePushCoverToSheets = async () => {
    const url = draft.appsScriptUrl.trim();
    if (!url) {
      setSyncFeedback({
        type: 'err',
        msg: 'Enter your Google Apps Script Web App URL first.',
      });
      return;
    }
    const merged = { ...draft, appsScriptUrl: url };
    onUpdateSettings(merged);
    setPushingCover(true);
    setSyncFeedback(null);
    const res = await pushCoverToSheets(url, merged);
    setPushingCover(false);
    setSyncFeedback(
      res.ok
        ? { type: 'ok', msg: 'Pushed all per-class Cover & Marking settings to Google Sheets.' }
        : { type: 'err', msg: res.error || 'Failed to push cover settings.' }
    );
  };

  const handleRetryPendingSyncs = async () => {
    const url = settings.appsScriptUrl.trim();
    if (!url) {
      setSyncFeedback({
        type: 'err',
        msg: 'Configure your Google Apps Script Web App URL under the Google Sheets tab first.',
      });
      return;
    }
    const pending = results.filter((r) => !r.syncedToSheets);
    if (pending.length === 0) return;

    setRetryingResults(true);
    let latest = results;
    let successCount = 0;
    for (const item of pending) {
      const outcome = await pushResultToSheets(url, item);
      if (outcome.ok) {
        successCount++;
        latest = updateResultSyncStatus(item.id, true, undefined);
      } else {
        latest = updateResultSyncStatus(item.id, false, outcome.error);
      }
    }
    onUpdateResults(latest);
    setRetryingResults(false);
    setSyncFeedback({
      type: successCount > 0 ? 'ok' : 'err',
      msg:
        successCount > 0
          ? `Synced ${successCount} of ${pending.length} pending results to Google Sheets.`
          : 'Could not reach Google Sheets. Verify your Web App deployment URL.',
    });
  };

  const handleUnlockHT = (ht: string) => {
    setLockedHTs(unlockHallTicket(ht));
  };

  const handleConfirmDeleteResult = async () => {
    if (!deleteTargetResult) return;
    const target = deleteTargetResult;
    setDeletingResult(true);

    // 1. Remove from local state & storage immediately
    const nextResults = deleteResultLocally(target.id);
    onUpdateResults(nextResults);
    if (expandedResultId === target.id) {
      setExpandedResultId(null);
    }

    // 2. If Google Apps Script URL is configured, also request deletion in Google Sheets
    const scriptUrl = settings.appsScriptUrl.trim();
    if (scriptUrl) {
      const sheetRes = await deleteResultFromSheets(scriptUrl, target);
      setDeletingResult(false);
      setDeleteTargetResult(null);
      if (sheetRes.ok) {
        setSyncFeedback({
          type: 'ok',
          msg: `Deleted result for ${target.studentName} (${target.classInto}) locally and synced deletion to Google Sheets.`,
        });
      } else {
        setSyncFeedback({
          type: 'err',
          msg: `Deleted locally for ${target.studentName}, but Google Sheets delete reported: ${sheetRes.error || 'update Code.gs script'}.`,
        });
      }
      return;
    }

    setDeletingResult(false);
    setDeleteTargetResult(null);
    setSyncFeedback({
      type: 'ok',
      msg: `Deleted result for ${target.studentName} (${target.classInto}).`,
    });
  };

  const handleConfirmClearSelectedClass = async () => {
    if (resultsClassFilter === 'All') return;
    const targetClass = resultsClassFilter;
    const countToDelete = results.filter((r) => r.classInto === targetClass).length;
    if (countToDelete === 0) {
      setClearClassModalStep(0);
      return;
    }

    setClearingClassResults(true);
    const nextResults = clearClassResultsLocally(targetClass);
    onUpdateResults(nextResults);
    setExpandedResultId(null);

    const scriptUrl = settings.appsScriptUrl.trim();
    if (scriptUrl) {
      const sheetRes = await clearClassResultsFromSheets(scriptUrl, targetClass);
      setClearingClassResults(false);
      setClearClassModalStep(0);
      if (sheetRes.ok) {
        setSyncFeedback({
          type: 'ok',
          msg: `Cleared ${countToDelete} ${targetClass} ${countToDelete === 1 ? 'result' : 'results'} locally and sent cleanup to Google Sheets.`,
        });
      } else {
        setSyncFeedback({
          type: 'err',
          msg: `Cleared ${countToDelete} ${targetClass} results locally, but Sheets cleanup reported: ${sheetRes.error || 'update Code.gs script'}.`,
        });
      }
      return;
    }

    setClearingClassResults(false);
    setClearClassModalStep(0);
    setSyncFeedback({
      type: 'ok',
      msg: `Cleared all ${countToDelete} ${targetClass} ${countToDelete === 1 ? 'result' : 'results'}.`,
    });
  };

  // --- Results filtering & metrics ---
  const resultsCountByClass = useMemo(() => {
    const map: Record<ClassLevel, number> = {
      '5th to 6th': 0,
      '6th to 7th': 0,
      '7th to 8th': 0,
      '8th to 9th': 0,
    };
    results.forEach((r) => {
      if (r.classInto in map) {
        map[r.classInto] += 1;
      }
    });
    return map;
  }, [results]);

  const classScopedResults = useMemo(() => {
    if (resultsClassFilter === 'All') return results;
    return results.filter((r) => r.classInto === resultsClassFilter);
  }, [results, resultsClassFilter]);

  const filteredResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return classScopedResults;
    return classScopedResults.filter(
      (r) =>
        r.studentName.toLowerCase().includes(q) ||
        r.fatherName.toLowerCase().includes(q) ||
        r.hallTicketNo.toLowerCase().includes(q) ||
        r.phoneNumber.toLowerCase().includes(q) ||
        r.previousSchool.toLowerCase().includes(q) ||
        r.classInto.toLowerCase().includes(q) ||
        r.submitReason.toLowerCase().includes(q)
    );
  }, [classScopedResults, searchQuery]);

  const metrics = useMemo(() => {
    const total = classScopedResults.length;
    const avgScore =
      total > 0
        ? (
            classScopedResults.reduce((acc, r) => acc + r.finalScore, 0) / total
          ).toFixed(1)
        : '0.0';
    const autoExits = classScopedResults.filter(
      (r) => r.submitReason !== 'Completed' && r.submitReason !== 'Master Timer Expired'
    ).length;
    const unsynced = classScopedResults.filter((r) => !r.syncedToSheets).length;
    return { total, avgScore, autoExits, unsynced };
  }, [classScopedResults]);

  // --- PIN Gate ---
  if (!authenticated) {
    return (
      <div className="min-h-screen frosted-canvas flex flex-col">
        <header className="sticky top-0 z-20 glass-bar border-b">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
            <span className="font-display text-base font-bold tracking-tight text-slate-900">
              Narayana CO Selection Test · Admin
            </span>
            <button
              type="button"
              onClick={onExit}
              className="min-h-[40px] px-3 py-2 rounded-xl text-sm font-medium text-slate-700 hover:bg-slate-200/60 flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Entry Slip</span>
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center px-4 py-10">
          <div className="w-full max-w-sm glass-surface rounded-3xl p-6 sm:p-7 space-y-5">
            <div className="w-11 h-11 rounded-2xl bg-slate-900 text-white flex items-center justify-center">
              <KeyRound className="w-5 h-5" />
            </div>

            <div>
              <h1 className="font-display text-xl font-bold text-slate-950">
                Enter Admin PIN
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                Edit per-class syllabi, marking schemes, questions, AI paper scans, and Google Sheets sync.
              </p>
            </div>

            <form onSubmit={handlePinSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="admin-pin"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Admin PIN
                </label>
                <input
                  id="admin-pin"
                  type="password"
                  inputMode="numeric"
                  autoFocus
                  placeholder="Enter PIN"
                  value={pinInput}
                  onChange={(e) => {
                    setPinInput(e.target.value);
                    if (pinError) setPinError(null);
                  }}
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-white border border-slate-200 font-mono text-lg tracking-widest text-slate-950 focus:outline-none focus:border-blue-600 focus:ring-3 focus:ring-blue-600/15"
                />
                {settings.adminPin === '1234' && (
                  <p className="text-xs text-slate-500 mt-1.5">
                    Default setup PIN:{' '}
                    <span className="font-mono font-semibold text-slate-700">1234</span>
                  </p>
                )}
              </div>

              {pinError && (
                <div
                  role="alert"
                  className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 flex items-center gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{pinError}</span>
                </div>
              )}

              <button
                type="submit"
                className="w-full min-h-[48px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                Unlock Editor
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen frosted-canvas flex flex-col">
      <header className="sticky top-0 z-30 glass-bar border-b">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-950 whitespace-nowrap truncate">
            {formatAppTitle(editingClass)}
          </span>

          <button
            type="button"
            onClick={onExit}
            className="min-h-[40px] px-3.5 py-2 rounded-xl text-sm font-medium text-slate-700 hover:text-slate-950 hover:bg-slate-200/60 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Exam</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Top Tab Navigation */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div
            role="tablist"
            className="inline-flex flex-wrap gap-1 p-1 rounded-2xl bg-slate-200/75 backdrop-blur-sm self-start"
          >
            {(
              [
                { id: 'cover', label: 'Cover & Rules' },
                { id: 'questions', label: `Questions (${totalQuestionsAllClasses})` },
                { id: 'results', label: `Results (${results.length})` },
                { id: 'sheets', label: 'Google Sheets' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={activeTab === tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  setSyncFeedback(null);
                }}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowScriptModal(true)}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-white/85 hover:bg-white border border-slate-200/90 text-xs sm:text-sm font-semibold text-slate-800 flex items-center justify-center gap-2 whitespace-nowrap self-start sm:self-auto cursor-pointer"
          >
            <Code2 className="w-4 h-4 text-blue-600" />
            <span>View Code.gs Script</span>
          </button>
        </div>

        {/* Student Exam Link Generator (Parent-Ready Clean Student-Only Mode) */}
        <section className="glass-surface rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-700 flex items-center justify-center shrink-0 mt-0.5">
              <Link2 className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0 space-y-1 flex-1">
              <h2 className="font-display text-sm font-semibold text-slate-950">
                Student Exam Link
              </h2>
              <p className="text-xs text-slate-600 leading-snug">
                Opens directly in student-only mode (hides Teacher / Admin button) so you can paste it straight to parents.
              </p>
              <input
                type="text"
                readOnly
                aria-label="Generated student exam link"
                value={studentExamUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] sm:text-xs text-slate-700 focus:outline-none focus:border-blue-600"
              />
              {(studentLinkInfo.convertedFromPreview || studentLinkInfo.includesSheetUrl) && (
                <p className="text-[11px] text-emerald-700 font-medium">
                  {studentLinkInfo.convertedFromPreview
                    ? 'Using clean published .run.app URL (no preview prefix)'
                    : 'Student-only link ready'}
                  {studentLinkInfo.includesSheetUrl
                    ? ' · includes Google Sheets auto-sync so every student loads all synced questions.'
                    : '. Configure Google Sheets URL first so shared links load synced questions across devices.'}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
            <select
              aria-label="Optional preselected class for student link"
              value={linkClass}
              onChange={(e) => setLinkClass(e.target.value as ClassLevel | '')}
              className="min-h-[42px] px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs sm:text-sm font-medium text-slate-800 focus:outline-none focus:border-blue-600"
            >
              <option value="">All Classes (Student chooses)</option>
              {CLASS_LEVELS.map((lvl) => (
                <option key={lvl} value={lvl}>
                  Preselect: {lvl}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleCopyStudentLink}
              className={`min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                studentLinkCopied
                  ? 'bg-emerald-600 text-white'
                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm shadow-blue-600/20'
              }`}
            >
              {studentLinkCopied ? (
                <>
                  <Check className="w-4 h-4 shrink-0" />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 shrink-0" />
                  <span>Copy Student Link</span>
                </>
              )}
            </button>
          </div>
        </section>

        {syncFeedback && (
          <div
            role="status"
            className={`rounded-2xl px-4 py-3 text-sm flex items-center justify-between gap-3 border ${
              syncFeedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <span>{syncFeedback.msg}</span>
            <button
              type="button"
              onClick={() => setSyncFeedback(null)}
              className="text-xs font-semibold underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* TAB 1: COVER & PER-CLASS RULES */}
        {activeTab === 'cover' && (
          <form onSubmit={handleSaveCoverSettings} className="space-y-6">
            {/* Institution & Global Controls */}
            <section className="glass-surface rounded-3xl p-5 sm:p-7 space-y-5">
              <h2 className="font-display text-lg font-semibold text-slate-950">
                Institution Header &amp; General Controls
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Institution Name
                  </label>
                  <input
                    type="text"
                    value={draft.institutionName}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, institutionName: e.target.value }))
                    }
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-sm font-medium text-slate-950 focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Program / Subtitle Label
                  </label>
                  <input
                    type="text"
                    value={draft.programSubtitle}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, programSubtitle: e.target.value }))
                    }
                    placeholder="e.g., CO-PROGRAM"
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Institution Logo (Optional)
                  </label>
                  <div className="flex items-center gap-2.5">
                    <label className="min-h-[46px] px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs sm:text-sm font-medium text-slate-700 flex items-center gap-2 cursor-pointer">
                      <ImagePlus className="w-4 h-4 text-blue-600" />
                      <span>{draft.logoDataUrl ? 'Change Logo' : 'Upload Logo'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleLogoUpload}
                        className="sr-only"
                      />
                    </label>
                    {draft.logoDataUrl && (
                      <>
                        <img
                          src={draft.logoDataUrl}
                          alt="Uploaded institution logo"
                          className="h-10 w-10 object-contain rounded-lg border border-slate-200 bg-white p-1"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({ ...prev, logoDataUrl: '' }))
                          }
                          className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                  {logoError && <p className="text-xs text-red-600 mt-1">{logoError}</p>}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Default Selected &ldquo;Class Into&rdquo; on Login
                  </label>
                  <select
                    value={draft.defaultClassLevel}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        defaultClassLevel: e.target.value as ClassLevel,
                      }))
                    }
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                  >
                    {CLASS_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Default Per-Question Timer (Seconds)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={600}
                    value={draft.defaultQuestionTimeSeconds}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        defaultQuestionTimeSeconds: Number(e.target.value),
                      }))
                    }
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-white border border-slate-200 font-mono text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Teacher / Admin PIN
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={draft.adminPin}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, adminPin: e.target.value }))
                    }
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-white border border-slate-200 font-mono text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200/80 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Show Final Score Immediately After Submission
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {draft.showScoreImmediately
                      ? 'Students see their Final Score, Correct/Wrong/Unattempted counts, and answer review.'
                      : 'Students see only a "Submitted Successfully" confirmation screen.'}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.showScoreImmediately}
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      showScoreImmediately: !prev.showScoreImmediately,
                    }))
                  }
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    draft.showScoreImmediately ? 'bg-blue-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                      draft.showScoreImmediately ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </section>

            {/* Per-Class Syllabus, Duration, Question Count, Marking Scheme & Instructions */}
            <section className="glass-surface rounded-3xl p-5 sm:p-7 space-y-6">
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-950">
                      Class-Wise Syllabus, Instructions &amp; Marking Rules
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                      Choose a class below to edit manually or scan printed syllabus &amp; instructions pages directly into it.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowCoverScanModal(true)}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap shadow-sm shadow-blue-600/20 shrink-0 cursor-pointer"
                  >
                    <ScanLine className="w-4 h-4" />
                    <span>Scan / Upload with Camera or File</span>
                  </button>
                </div>

                {coverScanBanner && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-900 flex items-center gap-2">
                    <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{coverScanBanner}</span>
                  </div>
                )}

                <div
                  role="tablist"
                  aria-label="Select class profile to edit"
                  className="grid grid-cols-2 sm:grid-cols-4 gap-2"
                >
                  {CLASS_LEVELS.map((level) => {
                    const isSelected = editingClass === level;
                    const prof = draft.classProfiles[level];
                    const hasContent =
                      prof.syllabus.length > 0 || prof.instructions.length > 0;
                    return (
                      <button
                        key={level}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => setEditingClass(level)}
                        className={`min-h-[48px] px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer flex items-center justify-between gap-2 ${
                          isSelected
                            ? 'bg-blue-600 text-white shadow-xs shadow-blue-600/20'
                            : 'bg-white/90 hover:bg-white text-slate-700 border border-slate-200'
                        }`}
                      >
                        <span>{level}</span>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md ${
                            isSelected
                              ? 'bg-white/20 text-white'
                              : hasContent
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                                : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {hasContent ? 'Ready' : 'Empty'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Per-Class Metadata & Marking Scheme */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-200/80">
                <div className="sm:col-span-2 lg:col-span-4">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Exam Title ({editingClass})
                  </label>
                  <input
                    type="text"
                    value={activeClassProfile.examTitle}
                    onChange={(e) =>
                      updateClassProfile((p) => ({ ...p, examTitle: e.target.value }))
                    }
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-sm font-medium text-slate-950 focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-slate-700">
                      Duration (Mins)
                    </label>
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          updateClassProfile((p) => ({ ...p, durationMinutes: 60 }))
                        }
                        className="text-blue-700 hover:underline font-medium cursor-pointer"
                      >
                        1 Hr
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateClassProfile((p) => ({ ...p, durationMinutes: 120 }))
                        }
                        className="text-blue-700 hover:underline font-medium cursor-pointer"
                      >
                        2 Hrs
                      </button>
                    </div>
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={360}
                    value={activeClassProfile.durationMinutes}
                    onChange={(e) =>
                      updateClassProfile((p) => ({
                        ...p,
                        durationMinutes: Number(e.target.value),
                      }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 font-mono text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Question Count
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={activeClassProfile.questionCount}
                    onChange={(e) =>
                      updateClassProfile((p) => ({
                        ...p,
                        questionCount: Number(e.target.value),
                      }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 font-mono text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Max. Marks
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={activeClassProfile.maxMarks}
                    onChange={(e) =>
                      updateClassProfile((p) => ({
                        ...p,
                        maxMarks: Number(e.target.value),
                      }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 font-mono text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-emerald-800 mb-1.5">
                      Correct
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      value={activeClassProfile.markingScheme.correct}
                      onChange={(e) =>
                        updateClassProfile((p) => ({
                          ...p,
                          markingScheme: {
                            ...p.markingScheme,
                            correct: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full min-h-[44px] px-2 py-2 rounded-xl bg-white border border-slate-200 font-mono text-sm text-center text-slate-950 focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-red-800 mb-1.5">
                      Wrong
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      value={activeClassProfile.markingScheme.wrong}
                      onChange={(e) =>
                        updateClassProfile((p) => ({
                          ...p,
                          markingScheme: {
                            ...p.markingScheme,
                            wrong: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full min-h-[44px] px-2 py-2 rounded-xl bg-white border border-slate-200 font-mono text-sm text-center text-slate-950 focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1.5">
                      Blank
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      value={activeClassProfile.markingScheme.unattempted}
                      onChange={(e) =>
                        updateClassProfile((p) => ({
                          ...p,
                          markingScheme: {
                            ...p.markingScheme,
                            unattempted: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-full min-h-[44px] px-2 py-2 rounded-xl bg-white border border-slate-200 font-mono text-sm text-center text-slate-950 focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>
              </div>

              {/* Per-Class Syllabus Table Editor */}
              <div className="space-y-3 pt-4 border-t border-slate-200/80">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900">
                    Exam Syllabus ({editingClass})
                  </h3>
                  <button
                    type="button"
                    onClick={handleAddSyllabusRow}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Subject</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {activeClassProfile.syllabus.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 p-4 text-center space-y-2">
                      <p className="text-xs sm:text-sm text-slate-600">
                        No syllabus uploaded yet for{' '}
                        <span className="font-semibold text-slate-900">{editingClass}</span>.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowCoverScanModal(true)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ScanLine className="w-3.5 h-3.5" />
                          <span>Scan Syllabus Page</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleAddSyllabusRow}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add Manually</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    activeClassProfile.syllabus.map((row) => (
                      <div
                        key={row.id}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start"
                      >
                        <input
                          type="text"
                          placeholder="Subject (e.g., MATHEMATICS)"
                          value={row.subject}
                          onChange={(e) =>
                            handleUpdateSyllabusRow(row.id, 'subject', e.target.value)
                          }
                          className="sm:col-span-3 min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold text-slate-900 focus:outline-none focus:border-blue-600"
                        />
                        <input
                          type="text"
                          placeholder="Topics separated by semicolons..."
                          value={row.topics}
                          onChange={(e) =>
                            handleUpdateSyllabusRow(row.id, 'topics', e.target.value)
                          }
                          className="sm:col-span-8 min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm text-slate-800 focus:outline-none focus:border-blue-600"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveSyllabusRow(row.id)}
                          aria-label="Remove syllabus row"
                          className="sm:col-span-1 min-h-[44px] rounded-xl border border-slate-200 bg-white hover:bg-red-50 hover:text-red-700 text-slate-500 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Per-Class Instructions Editor */}
              <div className="space-y-3 pt-4 border-t border-slate-200/80">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm sm:text-base font-semibold text-slate-900">
                    Important Instructions ({editingClass})
                  </h3>
                  <button
                    type="button"
                    onClick={handleAddInstruction}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Instruction</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {activeClassProfile.instructions.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 p-4 text-center space-y-2">
                      <p className="text-xs sm:text-sm text-slate-600">
                        No instructions uploaded yet for{' '}
                        <span className="font-semibold text-slate-900">{editingClass}</span>.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowCoverScanModal(true)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ScanLine className="w-3.5 h-3.5" />
                          <span>Scan Instructions Page</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleAddInstruction}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add Manually</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    activeClassProfile.instructions.map((line, idx) => (
                      <div key={idx} className="flex items-start gap-2">
                        <span className="font-mono text-xs text-slate-500 pt-3 w-5 shrink-0">
                          {idx + 1}.
                        </span>
                        <input
                          type="text"
                          value={line}
                          onChange={(e) => handleUpdateInstruction(idx, e.target.value)}
                          className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm text-slate-800 focus:outline-none focus:border-blue-600"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveInstruction(idx)}
                          aria-label="Remove instruction"
                          className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 bg-white hover:bg-red-50 hover:text-red-700 text-slate-500 flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200/80 flex items-center justify-end gap-3">
                {coverSaved && (
                  <span className="text-sm font-medium text-emerald-700 flex items-center gap-1.5">
                    <Check className="w-4 h-4" />
                    All class profiles &amp; cover saved
                  </span>
                )}
                <button
                  type="submit"
                  className="min-h-[48px] px-6 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  Save Cover &amp; Rules
                </button>
              </div>
            </section>
          </form>
        )}

        {/* TAB 2: MANAGE QUESTIONS (PER-CLASS QUESTION BANKS) */}
        {activeTab === 'questions' && (
          <div className="space-y-5">
            {/* Independent Class Question Bank Selector */}
            <section className="glass-surface rounded-3xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm sm:text-base font-semibold text-slate-950">
                    Select Class Question Paper
                  </h2>
                  <p className="text-xs text-slate-600">
                    Each class stores its own independent question list. Uploading or editing one class never affects the others.
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums font-semibold text-blue-700">
                  Editing: {editingClass} ({classQuestions.length}{' '}
                  {classQuestions.length === 1 ? 'Q' : 'Qs'})
                </span>
              </div>

              <div
                role="tablist"
                aria-label="Select class question bank"
                className="grid grid-cols-2 sm:grid-cols-4 gap-2"
              >
                {CLASS_LEVELS.map((level) => {
                  const isSelected = editingClass === level;
                  const count = (questionsByClass[level] || []).length;
                  return (
                    <button
                      key={level}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => handleSwitchQuestionClass(level)}
                      className={`min-h-[52px] px-3 py-2 rounded-2xl text-xs sm:text-sm font-semibold transition-all flex flex-col items-center justify-center gap-0.5 whitespace-nowrap cursor-pointer ${
                        isSelected
                          ? 'bg-blue-600 text-white shadow-sm shadow-blue-600/20'
                          : 'bg-white/90 hover:bg-white text-slate-800 border border-slate-200'
                      }`}
                    >
                      <span>{level}</span>
                      <span
                        className={`text-[11px] font-mono tabular-nums font-medium ${
                          isSelected
                            ? count > 0
                              ? 'text-blue-100'
                              : 'text-amber-200'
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

            {/* Google Sheets Per-Class Sync Bar */}
            <section className="glass-surface rounded-2xl p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-slate-900">
                  Cloud Sync for <span className="text-blue-700">{editingClass}</span> ({classQuestions.length}{' '}
                  {classQuestions.length === 1 ? 'Q' : 'Qs'} local)
                </p>
                <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5">
                  {settings.appsScriptUrl.trim()
                    ? `Sync pushes only ${editingClass} to Google Sheets so every student opening the shared .run.app link gets the exact same questions.`
                    : 'Connect your Google Apps Script URL in the Google Sheets tab to push/load questions across devices.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={
                    pushingClassQuestions !== null ||
                    loadingClassQuestions !== null ||
                    !settings.appsScriptUrl.trim()
                  }
                  onClick={() => handleSyncClassQuestionsToSheets(editingClass)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {pushingClassQuestions === editingClass
                      ? 'Syncing...'
                      : `Sync Questions to Google Sheets`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={
                    loadingClassQuestions !== null ||
                    pushingClassQuestions !== null ||
                    !settings.appsScriptUrl.trim()
                  }
                  onClick={() => handleLoadClassQuestionsFromSheets(editingClass)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  <CloudDownload className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>
                    {loadingClassQuestions === editingClass
                      ? 'Loading...'
                      : `Load Questions from Google Sheets`}
                  </span>
                </button>
              </div>
            </section>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openNewQuestion}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Question</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowScanModal(true);
                    setShowQuestionForm(false);
                    setShowBulkImport(false);
                    setShowJsonImport(false);
                  }}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap shadow-sm shadow-blue-600/20 cursor-pointer"
                >
                  <ScanLine className="w-4 h-4" />
                  <span>Scan / Upload with Camera or File</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowBulkImport((prev) => !prev);
                    setShowQuestionForm(false);
                    setShowJsonImport(false);
                    setBulkStatus(null);
                  }}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/85 hover:bg-white border border-slate-200 text-slate-800 text-sm font-medium flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-slate-500" />
                  <span>CSV / Bulk Import</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowJsonImport((prev) => !prev);
                    setShowQuestionForm(false);
                    setShowBulkImport(false);
                    setJsonImportPreview(null);
                    setJsonImportFileName('');
                  }}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/85 hover:bg-white border border-slate-200 text-slate-800 text-sm font-medium flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-blue-600" />
                  <span>Import JSON</span>
                </button>

                <button
                  type="button"
                  disabled={classQuestions.length === 0}
                  onClick={() => downloadQuestionsJson(classQuestions, editingClass)}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/85 hover:bg-white border border-slate-200 text-slate-800 text-sm font-medium flex items-center gap-2 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-blue-600" />
                  <span>Export JSON</span>
                </button>

                <button
                  type="button"
                  disabled={classQuestions.length === 0}
                  onClick={() => downloadQuestionsCsv(classQuestions, editingClass)}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/85 hover:bg-white border border-slate-200 text-slate-700 text-sm font-medium flex items-center gap-2 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-slate-500" />
                  <span>Export CSV</span>
                </button>
              </div>

              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70">
                {['All', ...availableSubjects].map((subj) => (
                  <button
                    key={subj}
                    type="button"
                    onClick={() => setSubjectFilter(subj)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      subjectFilter === subj
                        ? 'bg-white text-slate-950 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {subj}
                  </button>
                ))}
              </div>
            </div>

            {showQuestionForm && (
              <form
                onSubmit={handleSaveQuestion}
                className="glass-surface rounded-3xl p-5 sm:p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-semibold text-slate-950">
                    {editingId
                      ? `Edit Question (${editingClass})`
                      : `Add Question (${editingClass})`}
                  </h2>
                  <div className="flex items-center gap-2">
                    {editingId && (
                      <button
                        type="button"
                        onClick={() => {
                          const existing = classQuestions.find((q) => q.id === editingId);
                          if (!existing) return;
                          const idx = classQuestions.findIndex((q) => q.id === editingId);
                          setRegenTarget({
                            question: {
                              ...existing,
                              subject: qSubject.trim() || existing.subject,
                              text: qText,
                              options: { ...qOptions },
                              correctOption: qCorrect,
                              diagramDataUrl: qDiagramDataUrl,
                            },
                            questionNumber: idx + 1,
                          });
                        }}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Scan / Regenerate with Camera</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowQuestionForm(false)}
                      className="text-sm text-slate-500 hover:text-slate-800 px-2 py-1 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Subject
                    </label>
                    <input
                      type="text"
                      list="subject-suggestions"
                      value={qSubject}
                      onChange={(e) => setQSubject(e.target.value)}
                      placeholder="e.g., Mathematics, Physics, Chemistry"
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                    />
                    <datalist id="subject-suggestions">
                      {availableSubjects.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Per-Question Time Limit (Seconds)
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={3600}
                      value={qTime}
                      onChange={(e) => setQTime(Number(e.target.value))}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 font-mono text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Question Text (supports LaTeX math like $2\frac&#123;1&#125;&#123;5&#125;$)
                  </label>
                  <textarea
                    rows={3}
                    value={qText}
                    onChange={(e) => setQText(e.target.value)}
                    placeholder="Enter question statement..."
                    className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                  />
                  {hasMathSyntax(qText) && (
                    <div className="mt-2 rounded-xl bg-blue-50/55 border border-blue-200/70 px-3.5 py-2.5 text-sm text-slate-950">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-blue-700 mb-1">
                        Live Math Preview
                      </span>
                      <MathText text={qText} />
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-slate-700">
                    Diagram / Figure Attachment (Optional)
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700 flex items-center gap-1.5 cursor-pointer">
                      <ImagePlus className="w-4 h-4 text-blue-600" />
                      <span>{qDiagramDataUrl ? 'Replace Diagram' : 'Upload Diagram'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleQuestionDiagramUpload}
                        className="sr-only"
                      />
                    </label>
                    {qDiagramDataUrl && (
                      <>
                        <img
                          src={qDiagramDataUrl}
                          alt="Question diagram preview"
                          className="h-16 w-auto object-contain rounded-lg border border-slate-200 bg-white p-1"
                        />
                        <button
                          type="button"
                          onClick={() => setQDiagramDataUrl(undefined)}
                          className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {OPTION_KEYS.map((key) => (
                    <div key={key} className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700">
                        Option {key}
                      </label>
                      <input
                        type="text"
                        value={qOptions[key]}
                        onChange={(e) =>
                          setQOptions((prev) => ({ ...prev, [key]: e.target.value }))
                        }
                        placeholder={`Option ${key} text`}
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm text-slate-950 focus:outline-none focus:border-blue-600"
                      />
                      {hasMathSyntax(qOptions[key]) && (
                        <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80 text-xs sm:text-sm text-slate-900">
                          <MathText text={qOptions[key]} compact />
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">
                    Correct Option (1–4)
                  </span>
                  <div className="grid grid-cols-4 gap-2 max-w-xs">
                    {OPTION_KEYS.map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setQCorrect(key)}
                        className={`min-h-[44px] rounded-xl font-mono text-sm font-bold border transition-colors cursor-pointer ${
                          qCorrect === key
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {key}
                      </button>
                    ))}
                  </div>
                </div>

                {qFormError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                    {qFormError}
                  </p>
                )}

                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowQuestionForm(false)}
                    className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer"
                  >
                    {editingId ? 'Save Changes' : 'Add Question'}
                  </button>
                </div>
              </form>
            )}

            {showBulkImport && (
              <div className="glass-surface rounded-3xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-950">
                      CSV / Bulk Question Import ({editingClass})
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Columns: Subject, Question, Option 1, Option 2, Option 3, Option 4, Correct Option (1–4), Time Limit (s)
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer">
                      Upload .CSV File
                      <input
                        type="file"
                        accept=".csv,.tsv,.txt,.json"
                        onChange={handleCsvFileUpload}
                        className="sr-only"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setBulkRaw(SAMPLE_BULK_CSV)}
                      className="text-xs font-semibold text-slate-700 hover:underline cursor-pointer"
                    >
                      Insert Sample
                    </button>
                  </div>
                </div>

                <textarea
                  rows={6}
                  value={bulkRaw}
                  onChange={(e) => setBulkRaw(e.target.value)}
                  placeholder={SAMPLE_BULK_CSV}
                  className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 font-mono text-xs text-slate-900 focus:outline-none focus:border-blue-600"
                />

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bulkReplace}
                      onChange={(e) => setBulkReplace(e.target.checked)}
                      className="w-4 h-4 rounded accent-blue-600"
                    />
                    <span>Replace existing {editingClass} questions instead of appending</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowBulkImport(false)}
                      className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 cursor-pointer"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={handleRunBulkImport}
                      className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
                    >
                      Import Now
                    </button>
                  </div>
                </div>

                {bulkStatus && (
                  <p
                    className={`text-xs rounded-xl px-3.5 py-2.5 border ${
                      bulkStatus.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {bulkStatus.msg}
                  </p>
                )}
              </div>
            )}

            {showJsonImport && (
              <div className="glass-surface rounded-3xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-950">
                      Import Questions JSON ({editingClass})
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Restores full question text, LaTeX math, options 1–4, correct keys, timers, and diagrams losslessly.
                    </p>
                  </div>
                  <label className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer self-start">
                    <Upload className="w-4 h-4" />
                    <span>{jsonImportFileName ? 'Choose Another File' : 'Select .json File'}</span>
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleJsonFileSelected}
                      className="sr-only"
                    />
                  </label>
                </div>

                {jsonImportFileName && jsonImportPreview && (
                  <div
                    className={`rounded-2xl border p-4 space-y-2 text-xs sm:text-sm ${
                      jsonImportPreview.questions.length > 0
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                        : 'bg-red-50 border-red-200 text-red-900'
                    }`}
                  >
                    <p className="font-semibold">
                      File: <span className="font-mono">{jsonImportFileName}</span>
                    </p>
                    {jsonImportPreview.questionsByClass ? (
                      <p>
                        Detected multi-class backup:{' '}
                        {CLASS_LEVELS.map(
                          (lvl) =>
                            `${lvl}: ${jsonImportPreview.questionsByClass?.[lvl]?.length ?? 0} Qs`
                        ).join(' · ')}
                      </p>
                    ) : (
                      <p>
                        Ready to import{' '}
                        <strong className="font-mono">
                          {jsonImportPreview.questions.length}
                        </strong>{' '}
                        {jsonImportPreview.questions.length === 1 ? 'question' : 'questions'}
                        {jsonImportPreview.detectedClass
                          ? ` (exported from ${jsonImportPreview.detectedClass})`
                          : ''}{' '}
                        into <strong>{editingClass}</strong>.
                      </p>
                    )}
                    {jsonImportPreview.errors.length > 0 && (
                      <p className="text-xs text-red-700">
                        {jsonImportPreview.errors.slice(0, 3).join(' ')}
                        {jsonImportPreview.errors.length > 3
                          ? ` (+${jsonImportPreview.errors.length - 3} more)`
                          : ''}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={jsonImportReplace}
                      onChange={(e) => setJsonImportReplace(e.target.checked)}
                      className="w-4 h-4 rounded accent-blue-600"
                    />
                    <span>
                      Replace existing {editingClass} questions ({classQuestions.length}) with imported file
                    </span>
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowJsonImport(false);
                        setJsonImportPreview(null);
                        setJsonImportFileName('');
                      }}
                      className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!jsonImportPreview || jsonImportPreview.questions.length === 0}
                      onClick={handleConfirmJsonImport}
                      className="min-h-[42px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-45 text-white text-sm font-semibold cursor-pointer"
                    >
                      Import {jsonImportPreview?.questions.length || ''} Questions
                    </button>
                  </div>
                </div>
              </div>
            )}

            {filteredQuestions.length === 0 ? (
              <div className="glass-surface rounded-3xl p-10 text-center space-y-2">
                <p className="font-display text-base font-semibold text-slate-900">
                  {classQuestions.length === 0
                    ? `No questions uploaded for ${editingClass} yet (0 Qs)`
                    : `No ${subjectFilter} questions in ${editingClass}`}
                </p>
                <p className="text-sm text-slate-500">
                  Use Add Question, Scan / Upload Paper, or CSV / Bulk Import above to add questions specifically for {editingClass}.
                </p>
              </div>
            ) : (
              <div className="glass-surface rounded-3xl divide-y divide-slate-200/75 overflow-hidden">
                {filteredQuestions.map((q) => {
                  const globalIdx = classQuestions.findIndex((item) => item.id === q.id);
                  return (
                    <div
                      key={q.id}
                      className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-white/60 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 font-mono tabular-nums">
                          <span className="font-semibold text-slate-900">
                            Q{globalIdx + 1}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-sans font-semibold text-blue-700">
                            {q.subject}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{q.timeLimitSeconds}s</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-emerald-700 font-semibold">
                            Key: Option {q.correctOption}
                          </span>
                        </div>

                        <p className="text-sm sm:text-base font-medium text-slate-900 leading-relaxed">
                          <MathText text={q.text} />
                        </p>

                        {q.diagramDataUrl && (
                          <div className="pt-1">
                            <img
                              src={q.diagramDataUrl}
                              alt={q.diagramCaption || `Diagram for question ${globalIdx + 1}`}
                              className="max-h-36 w-auto object-contain rounded-xl border border-slate-200 bg-white p-1.5"
                            />
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs sm:text-sm text-slate-600 pt-1">
                          {OPTION_KEYS.map((key) => (
                            <div
                              key={key}
                              className={`leading-relaxed break-words ${
                                q.correctOption === key
                                  ? 'text-slate-950 font-semibold'
                                  : 'text-slate-700'
                              }`}
                            >
                              <span className="font-mono mr-1.5">({key})</span>
                              <MathText text={q.options[key]} compact />
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0 self-end sm:self-start">
                        <button
                          type="button"
                          onClick={() =>
                            setRegenTarget({ question: q, questionNumber: globalIdx + 1 })
                          }
                          aria-label={`Scan or regenerate question ${globalIdx + 1} with camera`}
                          title="Scan / Regenerate with Camera"
                          className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200/80 text-blue-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                        >
                          <Camera className="w-3.5 h-3.5 shrink-0" />
                          <span>Scan / Regenerate with Camera</span>
                        </button>
                        <button
                          type="button"
                          disabled={globalIdx === 0}
                          onClick={() => handleMoveQuestionById(q.id, -1)}
                          aria-label="Move up"
                          className="min-h-[38px] min-w-[38px] rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={globalIdx === classQuestions.length - 1}
                          onClick={() => handleMoveQuestionById(q.id, 1)}
                          aria-label="Move down"
                          className="min-h-[38px] min-w-[38px] rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditQuestion(q)}
                          aria-label="Edit question"
                          className="min-h-[38px] min-w-[38px] rounded-lg text-slate-600 hover:bg-blue-50 hover:text-blue-700 flex items-center justify-center cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteQuestion(q.id)}
                          aria-label="Delete question"
                          className="min-h-[38px] min-w-[38px] rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: STUDENT RESULTS & BACKUP EXPORTS */}
        {activeTab === 'results' && (
          <div className="space-y-5">
            <div className="glass-surface rounded-3xl p-5 sm:p-6 grid grid-cols-2 lg:grid-cols-4 gap-5">
              <div>
                <span className="text-xs text-slate-500 block">Submissions</span>
                <span className="font-display text-2xl font-bold text-slate-950 font-mono tabular-nums">
                  {metrics.total}
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 block">Average Score</span>
                <span className="font-display text-2xl font-bold text-blue-700 font-mono tabular-nums">
                  {metrics.avgScore}
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 block">Auto-Submit Exits</span>
                <span className="font-display text-2xl font-bold text-amber-700 font-mono tabular-nums">
                  {metrics.autoExits}
                </span>
              </div>
              <div>
                <span className="text-xs text-slate-500 block">Pending Sheet Sync</span>
                <span className="font-display text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {metrics.unsynced}
                </span>
              </div>
            </div>

            {/* Class Filter Bar for Results & Cleanup */}
            <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-2xl bg-slate-200/70">
              <button
                type="button"
                onClick={() => setResultsClassFilter('All')}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  resultsClassFilter === 'All'
                    ? 'bg-white text-slate-950 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Classes ({results.length})
              </button>
              {CLASS_LEVELS.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setResultsClassFilter(lvl)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    resultsClassFilter === lvl
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lvl} ({resultsCountByClass[lvl]})
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Name, Father, HT. NO., Phone, School, Class..."
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl bg-white/90 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {resultsClassFilter !== 'All' && (
                  <button
                    type="button"
                    disabled={classScopedResults.length === 0}
                    onClick={() => setClearClassModalStep(1)}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs sm:text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <span>Clear Selected Class Results</span>
                  </button>
                )}

                {metrics.unsynced > 0 && settings.appsScriptUrl.trim() && (
                  <button
                    type="button"
                    disabled={retryingResults}
                    onClick={handleRetryPendingSyncs}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-4 h-4 ${retryingResults ? 'animate-spin' : ''}`}
                    />
                    <span>Sync Pending ({metrics.unsynced})</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={classScopedResults.length === 0}
                  onClick={() => downloadResultsCsv(classScopedResults)}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Export CSV</span>
                </button>

                <button
                  type="button"
                  disabled={classScopedResults.length === 0}
                  onClick={() => downloadResultsJson(classScopedResults)}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/85 hover:bg-white border border-slate-200 text-slate-800 text-xs sm:text-sm font-medium flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-4 h-4 text-slate-500" />
                  <span>Export JSON</span>
                </button>
              </div>
            </div>

            {filteredResults.length === 0 ? (
              <div className="glass-surface rounded-3xl p-10 text-center space-y-2">
                <p className="font-display text-base font-semibold text-slate-900">
                  {results.length === 0
                    ? 'No student submissions recorded yet'
                    : 'No submissions match your search'}
                </p>
                <p className="text-sm text-slate-500">
                  Every submission saves full student entry slip details and score breakdown locally and to Google Sheets.
                </p>
              </div>
            ) : (
              <div className="glass-surface rounded-3xl divide-y divide-slate-200/75 overflow-hidden">
                {filteredResults.map((r) => {
                  const isExpanded = expandedResultId === r.id;
                  const isFlagged = r.submitReason !== 'Completed';
                  const hasHT = Boolean(r.hallTicketNo.trim());
                  const isLocked =
                    hasHT && lockedHTs.includes(r.hallTicketNo.trim().toUpperCase());

                  return (
                    <div key={r.id} className="p-4 sm:p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-semibold text-slate-950">
                              {r.studentName}
                            </span>
                            <span className="text-xs text-slate-500">
                              S/o D/o {r.fatherName}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-xs font-semibold text-blue-700">
                              {r.classInto}
                            </span>
                            {hasHT && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="font-mono text-xs text-slate-700">
                                  HT: {r.hallTicketNo}
                                </span>
                              </>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                            <span className="font-mono">{r.phoneNumber}</span>
                            {r.previousSchool && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{r.previousSchool}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{formatCoverDate(r.examDate)}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                isFlagged
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-emerald-700 font-medium'
                              }
                            >
                              {r.submitReason}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatMasterTimer(r.durationSeconds)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {r.syncedToSheets ? 'Synced to Sheets' : 'Local Copy'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                          <div className="text-left sm:text-right font-mono tabular-nums">
                            <div className="text-base font-bold text-slate-950">
                              {r.finalScore} / {r.maxMarks}
                            </div>
                            <div className="text-[11px] text-slate-600">
                              <span className="text-emerald-700 font-semibold">
                                {r.correctCount}✓
                              </span>{' '}
                              ·{' '}
                              <span className="text-red-700 font-semibold">
                                {r.wrongCount}✗
                              </span>{' '}
                              · <span>{r.unattemptedCount}–</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {isLocked && (
                              <button
                                type="button"
                                onClick={() => handleUnlockHT(r.hallTicketNo)}
                                title="Unlock Hall Ticket No. for retake"
                                className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                              >
                                <Unlock className="w-3.5 h-3.5" />
                                <span>Unlock</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                setExpandedResultId(isExpanded ? null : r.id)
                              }
                              className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1 cursor-pointer"
                            >
                              <span>Log</span>
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeleteTargetResult(r)}
                              aria-label={`Delete result for ${r.studentName}`}
                              title="Delete result"
                              className="min-h-[38px] px-2.5 rounded-lg border border-red-200/80 bg-red-50/70 hover:bg-red-100 text-xs font-medium text-red-700 flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" />
                              <span className="hidden sm:inline">Delete</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="pt-3 border-t border-slate-200/70 space-y-2">
                          <p className="text-xs font-semibold text-slate-700">
                            Question-by-Question Log
                          </p>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {r.questionLog.map((q) => (
                              <div
                                key={`${r.id}-${q.questionNumber}`}
                                className="rounded-xl bg-white/80 border border-slate-200/70 px-3 py-2 text-xs space-y-0.5"
                              >
                                <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                                  <span className="font-semibold text-slate-800">
                                    Q{q.questionNumber} [{q.subject}] · Chosen:{' '}
                                    {q.selectedOption ?? 'None'} / Key: {q.correctOption}
                                  </span>
                                  <span
                                    className={
                                      q.isCorrect
                                        ? 'text-emerald-700 font-semibold'
                                        : q.selectedOption
                                        ? 'text-red-700 font-semibold'
                                        : 'text-slate-500'
                                    }
                                  >
                                    {q.marksAwarded > 0
                                      ? `+${q.marksAwarded}`
                                      : q.marksAwarded}
                                  </span>
                                </div>
                                <p className="text-slate-600 truncate">{q.questionText}</p>
                                <p className="text-slate-400 font-mono tabular-nums">
                                  {q.timeSpentSeconds}s / {q.timeLimitSeconds}s
                                  {q.timedOut ? ' · Timed out' : ''}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {lockedHTs.length > 0 && (
              <div className="glass-surface rounded-2xl p-4 sm:p-5 space-y-2.5">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Locked Hall Ticket Numbers ({lockedHTs.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {lockedHTs.map((ht) => (
                    <button
                      key={ht}
                      type="button"
                      onClick={() => handleUnlockHT(ht)}
                      className="min-h-[34px] px-3 py-1 rounded-lg bg-white border border-slate-200 hover:border-red-300 hover:text-red-700 font-mono text-xs text-slate-700 flex items-center gap-1.5 transition-colors cursor-pointer"
                      title="Click to unlock Hall Ticket No. on this device"
                    >
                      <span>{ht}</span>
                      <Unlock className="w-3 h-3 opacity-70" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: GOOGLE SHEETS CONNECTION */}
        {activeTab === 'sheets' && (
          <div className="space-y-6">
            <section className="glass-surface rounded-3xl p-5 sm:p-7 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-slate-950">
                    Google Sheets Web App Connection
                  </h2>
                  <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                    Connect your deployed Google Apps Script Web App URL to sync{' '}
                    <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                      CoverConfig
                    </code>{' '}
                    (all 4 classes),{' '}
                    <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                      Questions
                    </code>
                    , and full student entry slip submissions into{' '}
                    <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                      Results
                    </code>
                    .
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowScriptModal(true)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100/80 text-blue-800 text-xs sm:text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap self-start cursor-pointer"
                >
                  <Code2 className="w-4 h-4" />
                  <span>Open Code.gs Setup Guide</span>
                </button>
              </div>

              <div>
                <label
                  htmlFor="sheets-webapp-url"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Google Apps Script Web App URL
                </label>
                <input
                  id="sheets-webapp-url"
                  type="url"
                  placeholder="https://script.google.com/macros/s/.../exec"
                  value={draft.appsScriptUrl}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraft((prev) => ({ ...prev, appsScriptUrl: val }));
                    onUpdateSettings({ ...settings, appsScriptUrl: val.trim() });
                  }}
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-white border border-slate-200 font-mono text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={syncingSheets || !draft.appsScriptUrl.trim()}
                  onClick={() => handleSyncFromSheets(draft.appsScriptUrl)}
                  className="min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <CloudDownload className="w-4 h-4" />
                  <span>
                    {syncingSheets ? 'Pulling...' : 'Pull Cover & Questions from Sheets'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={pushingCover || !draft.appsScriptUrl.trim()}
                  onClick={handlePushCoverToSheets}
                  className="min-h-[46px] px-5 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-semibold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <CloudUpload className="w-4 h-4 text-blue-600" />
                  <span>
                    {pushingCover ? 'Pushing...' : 'Push Cover Details to Sheets'}
                  </span>
                </button>
              </div>

              <div className="pt-4 border-t border-slate-200/80 space-y-3">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-semibold text-slate-950">
                    Per-Class Question Sync (Google Sheets)
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Sync or load each class independently so empty classes remain at 0 questions until uploaded.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {CLASS_LEVELS.map((lvl) => {
                    const count = (questionsByClass[lvl] || []).length;
                    return (
                      <div
                        key={lvl}
                        className="rounded-2xl border border-slate-200 bg-white/80 p-3.5 flex flex-col gap-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-sm font-semibold text-slate-950">
                            {lvl}
                          </span>
                          <span
                            className={`text-xs font-mono tabular-nums font-semibold ${
                              count > 0 ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {count} {count === 1 ? 'Q' : 'Qs'}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={
                              pushingClassQuestions !== null ||
                              loadingClassQuestions !== null ||
                              !draft.appsScriptUrl.trim()
                            }
                            onClick={() => handleSyncClassQuestionsToSheets(lvl)}
                            className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                          >
                            <CloudUpload className="w-3.5 h-3.5" />
                            <span>
                              {pushingClassQuestions === lvl ? 'Syncing...' : 'Sync to Sheets'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={
                              loadingClassQuestions !== null ||
                              pushingClassQuestions !== null ||
                              !draft.appsScriptUrl.trim()
                            }
                            onClick={() => handleLoadClassQuestionsFromSheets(lvl)}
                            className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                          >
                            <CloudDownload className="w-3.5 h-3.5 text-blue-600" />
                            <span>
                              {loadingClassQuestions === lvl ? 'Loading...' : 'Load from Sheets'}
                            </span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            <section className="glass-surface rounded-3xl p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-950">
                  Local Backup Export
                </h3>
                <p className="text-sm text-slate-600 mt-0.5">
                  Download all recorded results ({results.length}) with Student Name, Father Name, Hall Ticket No., Phone, School, Class Into, and Scores.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={results.length === 0}
                  onClick={() => downloadResultsCsv(results)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>CSV Backup</span>
                </button>
                <button
                  type="button"
                  disabled={results.length === 0}
                  onClick={() => downloadResultsJson(results)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-xs sm:text-sm font-medium flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>JSON Backup</span>
                </button>
              </div>
            </section>
          </div>
        )}
      </main>

      {showScriptModal && (
        <AppsScriptModal onClose={() => setShowScriptModal(false)} />
      )}

      {showScanModal && (
        <ScanPaperModal
          availableSubjects={availableSubjects}
          defaultTimerSeconds={settings.defaultQuestionTimeSeconds || 90}
          existingQuestionCount={classQuestions.length}
          hasGoogleSheetsConnected={Boolean(settings.appsScriptUrl.trim())}
          onAddQuestions={handleAddScannedQuestions}
          onClose={() => setShowScanModal(false)}
        />
      )}

      {showCoverScanModal && (
        <ScanCoverModal
          classLabel={editingClass}
          currentProfile={activeClassProfile}
          onApplyProfile={handleApplyScannedCover}
          onClose={() => setShowCoverScanModal(false)}
        />
      )}

      {regenTarget && (
        <RegenerateQuestionModal
          question={regenTarget.question}
          questionNumber={regenTarget.questionNumber}
          classLabel={editingClass}
          availableSubjects={availableSubjects}
          onReplaceQuestion={handleReplaceSingleQuestion}
          onClose={() => setRegenTarget(null)}
        />
      )}

      {/* Single Result Delete Confirmation Dialog */}
      {deleteTargetResult && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-result-title"
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="delete-result-title"
                  className="font-display text-lg font-bold text-slate-950"
                >
                  Delete Student Result?
                </h3>
                <p className="text-sm text-slate-600 mt-1">
                  This removes the submission immediately from this device
                  {settings.appsScriptUrl.trim()
                    ? ' and sends a delete request to Google Sheets.'
                    : '.'}
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 text-sm space-y-1">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Student Name</span>
                <span className="font-semibold text-slate-950 text-right">
                  {deleteTargetResult.studentName}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">HT. NO.</span>
                <span className="font-mono font-medium text-slate-900">
                  {deleteTargetResult.hallTicketNo.trim() || 'Not provided'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Class</span>
                <span className="font-semibold text-blue-700">
                  {deleteTargetResult.classInto}
                </span>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1 pb-safe">
              <button
                type="button"
                disabled={deletingResult}
                onClick={() => setDeleteTargetResult(null)}
                className="w-full sm:flex-1 min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingResult}
                onClick={handleConfirmDeleteResult}
                className="w-full sm:flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-sm font-semibold text-white cursor-pointer"
              >
                {deletingResult ? 'Deleting...' : 'Delete Result'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Double Confirmation Dialog: Clear Selected Class Results */}
      {clearClassModalStep > 0 && resultsClassFilter !== 'All' && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-class-title"
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="clear-class-title"
                  className="font-display text-lg font-bold text-slate-950"
                >
                  {clearClassModalStep === 1
                    ? `Clear ${resultsClassFilter} Results?`
                    : `Final Confirmation: Delete ${resultsClassFilter} Results`}
                </h3>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                  {clearClassModalStep === 1 ? (
                    <>
                      You are about to remove{' '}
                      <strong className="text-slate-950 font-mono">
                        {classScopedResults.length}
                      </strong>{' '}
                      recorded{' '}
                      {classScopedResults.length === 1 ? 'result' : 'results'} for{' '}
                      <strong className="text-slate-950">{resultsClassFilter}</strong>.
                      Other classes will remain untouched.
                    </>
                  ) : (
                    <>
                      This action cannot be undone. All{' '}
                      <strong className="text-red-700 font-mono">
                        {classScopedResults.length}
                      </strong>{' '}
                      results for{' '}
                      <strong className="text-slate-950">{resultsClassFilter}</strong> will
                      be permanently cleared locally
                      {settings.appsScriptUrl.trim()
                        ? ' and removed from Google Sheets.'
                        : '.'}
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1 pb-safe">
              <button
                type="button"
                disabled={clearingClassResults}
                onClick={() => setClearClassModalStep(0)}
                className="w-full sm:flex-1 min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              {clearClassModalStep === 1 ? (
                <button
                  type="button"
                  onClick={() => setClearClassModalStep(2)}
                  className="w-full sm:flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-sm font-semibold text-white cursor-pointer"
                >
                  Continue (1 of 2)
                </button>
              ) : (
                <button
                  type="button"
                  disabled={clearingClassResults}
                  onClick={handleConfirmClearSelectedClass}
                  className="w-full sm:flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-sm font-semibold text-white cursor-pointer"
                >
                  {clearingClassResults
                    ? 'Clearing...'
                    : `Yes, Delete All (${classScopedResults.length})`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
