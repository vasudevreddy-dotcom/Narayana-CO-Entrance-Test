import {
  DEFAULT_CLASS_PROFILES,
  DEFAULT_SETTINGS,
} from '../data/defaultQuestions';
import {
  ActiveSessionSnapshot,
  AnswerRecord,
  CLASS_LEVELS,
  ClassExamProfile,
  ClassLevel,
  ClassQuestionBank,
  ExamResult,
  ExamSettings,
  MarkingScheme,
  OptionKey,
  Question,
} from '../types';

const KEYS = {
  QUESTIONS_BY_CLASS: 'cbt_v4_questions_by_class',
  LEGACY_QUESTIONS_V3: 'cbt_v3_questions',
  LEGACY_QUESTIONS_V2: 'cbt_v2_questions',
  SETTINGS: 'cbt_v5_settings',
  LEGACY_SETTINGS_V3: 'cbt_v3_settings',
  EMPTY_OTHER_CLASSES_MIGRATED: 'cbt_v5_empty_other_classes_done',
  RESULTS: 'cbt_v3_results',
  LOCKED_HTS: 'cbt_v3_locked_hts',
  ACTIVE_SESSION: 'cbt_v3_active_session',
};

export function normalizeHallTicket(ht: string): string {
  return ht.replace(/[^a-zA-Z0-9-]/g, '').trim().toUpperCase();
}

export function normalizeOptionKey(val: unknown): OptionKey {
  const str = String(val ?? '1').trim().toUpperCase();
  if (str === '1' || str === 'A') return '1';
  if (str === '2' || str === 'B') return '2';
  if (str === '3' || str === 'C') return '3';
  if (str === '4' || str === 'D') return '4';
  return '1';
}

function buildEmptyBank(): ClassQuestionBank {
  return {
    '5th to 6th': [],
    '6th to 7th': [],
    '7th to 8th': [],
    '8th to 9th': [],
  };
}

function loadLegacyFlatQuestions(): Question[] | null {
  try {
    const raw =
      localStorage.getItem(KEYS.LEGACY_QUESTIONS_V3) ||
      localStorage.getItem(KEYS.LEGACY_QUESTIONS_V2);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as Question[];
    }
    return null;
  } catch {
    return null;
  }
}

const LEGACY_SAMPLE_QUESTION_IDS = new Set([
  'math-01',
  'math-02',
  'math-03',
  'math-04',
  'math-05',
  'phy-01',
  'phy-02',
  'phy-03',
  'phy-04',
  'phy-05',
  'chem-01',
  'chem-02',
  'chem-03',
  'chem-04',
  'chem-05',
]);

function isOnlyLegacySampleQuestions(list: Question[]): boolean {
  return (
    list.length === LEGACY_SAMPLE_QUESTION_IDS.size &&
    list.every((q) => Boolean(q && typeof q.id === 'string' && LEGACY_SAMPLE_QUESTION_IDS.has(q.id)))
  );
}

export function loadQuestionsByClass(): ClassQuestionBank {
  try {
    const raw = localStorage.getItem(KEYS.QUESTIONS_BY_CLASS);
    const alreadyCleaned =
      localStorage.getItem(KEYS.EMPTY_OTHER_CLASSES_MIGRATED) === '1';

    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
      if (parsed && typeof parsed === 'object') {
        const bank = buildEmptyBank();
        let mutated = false;
        for (const level of CLASS_LEVELS) {
          bank[level] = Array.isArray(parsed[level])
            ? (parsed[level] as Question[])
            : [];
        }
        // Clear ONLY the exact old hardcoded 15-question sample fallback if it was auto-seeded;
        // never touch real uploaded banks (e.g., 63 questions for 7th to 8th).
        if (isOnlyLegacySampleQuestions(bank['7th to 8th'])) {
          bank['7th to 8th'] = [];
          mutated = true;
        }
        if (!alreadyCleaned) {
          bank['5th to 6th'] = [];
          bank['6th to 7th'] = [];
          bank['8th to 9th'] = [];
          localStorage.setItem(KEYS.EMPTY_OTHER_CLASSES_MIGRATED, '1');
          mutated = true;
        }
        if (mutated) {
          saveQuestionsByClass(bank);
        }
        return bank;
      }
    }

    // One-time migration: preserve custom legacy questions (never seed the old 15 sample questions)
    const legacy = loadLegacyFlatQuestions();
    const validLegacy =
      legacy && !isOnlyLegacySampleQuestions(legacy) ? legacy : [];
    const migrated: ClassQuestionBank = {
      '5th to 6th': [],
      '6th to 7th': [],
      '7th to 8th': validLegacy,
      '8th to 9th': [],
    };
    saveQuestionsByClass(migrated);
    localStorage.setItem(KEYS.EMPTY_OTHER_CLASSES_MIGRATED, '1');
    return migrated;
  } catch {
    return buildEmptyBank();
  }
}

export function saveQuestionsByClass(bank: ClassQuestionBank): void {
  const sanitized = buildEmptyBank();
  for (const level of CLASS_LEVELS) {
    sanitized[level] = Array.isArray(bank[level]) ? bank[level] : [];
  }
  localStorage.setItem(KEYS.QUESTIONS_BY_CLASS, JSON.stringify(sanitized));
}

function mergeClassProfiles(
  rawProfiles?: Partial<Record<ClassLevel, Partial<ClassExamProfile>>>
): Record<ClassLevel, ClassExamProfile> {
  const merged = {} as Record<ClassLevel, ClassExamProfile>;
  for (const level of CLASS_LEVELS) {
    const base = DEFAULT_CLASS_PROFILES[level];
    const incoming = rawProfiles?.[level];
    merged[level] = {
      ...base,
      ...(incoming || {}),
      markingScheme: {
        ...base.markingScheme,
        ...(incoming?.markingScheme || {}),
      },
      syllabus: Array.isArray(incoming?.syllabus)
        ? incoming.syllabus
        : base.syllabus,
      instructions: Array.isArray(incoming?.instructions)
        ? incoming.instructions
        : base.instructions,
    };
  }
  return merged;
}

export function loadSettings(): ExamSettings {
  try {
    const rawV5 = localStorage.getItem(KEYS.SETTINGS);
    if (rawV5) {
      const parsed = JSON.parse(rawV5) as Partial<ExamSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        defaultClassLevel: CLASS_LEVELS.includes(parsed.defaultClassLevel as ClassLevel)
          ? (parsed.defaultClassLevel as ClassLevel)
          : DEFAULT_SETTINGS.defaultClassLevel,
        classProfiles: mergeClassProfiles(parsed.classProfiles),
      };
    }

    // One-time migration from legacy v3 settings:
    // Preserve global settings and 7th to 8th completely; clear 5th to 6th, 6th to 7th, and 8th to 9th syllabus & instructions.
    const rawLegacy = localStorage.getItem(KEYS.LEGACY_SETTINGS_V3);
    if (rawLegacy) {
      const parsed = JSON.parse(rawLegacy) as Partial<ExamSettings>;
      const legacy7th = parsed.classProfiles?.['7th to 8th'];
      const migratedProfiles = mergeClassProfiles({
        '5th to 6th': { ...DEFAULT_CLASS_PROFILES['5th to 6th'], syllabus: [], instructions: [] },
        '6th to 7th': { ...DEFAULT_CLASS_PROFILES['6th to 7th'], syllabus: [], instructions: [] },
        '7th to 8th': legacy7th || DEFAULT_CLASS_PROFILES['7th to 8th'],
        '8th to 9th': { ...DEFAULT_CLASS_PROFILES['8th to 9th'], syllabus: [], instructions: [] },
      });
      const migrated: ExamSettings = {
        ...DEFAULT_SETTINGS,
        ...parsed,
        defaultClassLevel: CLASS_LEVELS.includes(parsed.defaultClassLevel as ClassLevel)
          ? (parsed.defaultClassLevel as ClassLevel)
          : DEFAULT_SETTINGS.defaultClassLevel,
        classProfiles: migratedProfiles,
      };
      saveSettings(migrated);
      return migrated;
    }

    return DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: ExamSettings): void {
  localStorage.setItem(KEYS.SETTINGS, JSON.stringify(settings));
}

export function loadResults(): ExamResult[] {
  try {
    const raw = localStorage.getItem(KEYS.RESULTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveResults(results: ExamResult[]): void {
  localStorage.setItem(KEYS.RESULTS, JSON.stringify(results));
}

export function appendResult(result: ExamResult): ExamResult[] {
  const existing = loadResults();
  const deduped = existing.filter((item) => item.id !== result.id);
  const updated = [result, ...deduped];
  saveResults(updated);
  // Only lock non-empty Hall Ticket Numbers
  if (result.hallTicketNo.trim()) {
    lockHallTicket(result.hallTicketNo);
  }
  return updated;
}

export function updateResultSyncStatus(
  resultId: string,
  syncedToSheets: boolean,
  syncError?: string
): ExamResult[] {
  const updated = loadResults().map((r) =>
    r.id === resultId ? { ...r, syncedToSheets, syncError } : r
  );
  saveResults(updated);
  return updated;
}

export function deleteResultLocally(resultId: string): ExamResult[] {
  const updated = loadResults().filter((r) => r.id !== resultId);
  saveResults(updated);
  return updated;
}

export function clearClassResultsLocally(classLevel: ClassLevel): ExamResult[] {
  const updated = loadResults().filter((r) => r.classInto !== classLevel);
  saveResults(updated);
  return updated;
}

export function loadLockedHallTickets(): string[] {
  try {
    const raw = localStorage.getItem(KEYS.LOCKED_HTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function lockHallTicket(ht: string): void {
  const norm = normalizeHallTicket(ht);
  if (!norm) return;
  const existing = loadLockedHallTickets();
  if (!existing.includes(norm)) {
    localStorage.setItem(KEYS.LOCKED_HTS, JSON.stringify([...existing, norm]));
  }
}

export function unlockHallTicket(ht: string): string[] {
  const norm = normalizeHallTicket(ht);
  const next = loadLockedHallTickets().filter((item) => item !== norm);
  localStorage.setItem(KEYS.LOCKED_HTS, JSON.stringify(next));
  return next;
}

export function isHallTicketLockedLocally(ht: string): boolean {
  const norm = normalizeHallTicket(ht);
  if (!norm) return false;
  return loadLockedHallTickets().includes(norm);
}

export function saveActiveSession(snapshot: ActiveSessionSnapshot | null): void {
  if (!snapshot) {
    localStorage.removeItem(KEYS.ACTIVE_SESSION);
    return;
  }
  localStorage.setItem(KEYS.ACTIVE_SESSION, JSON.stringify(snapshot));
}

export function loadActiveSession(): ActiveSessionSnapshot | null {
  try {
    const raw = localStorage.getItem(KEYS.ACTIVE_SESSION);
    if (!raw) return null;
    return JSON.parse(raw) as ActiveSessionSnapshot;
  } catch {
    return null;
  }
}

export function formatTimer(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatMasterTimer(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDurationLabel(minutes: number): string {
  const mins = Math.max(1, Math.round(minutes));
  if (mins % 60 === 0) {
    const hrs = mins / 60;
    return hrs === 1 ? '1 Hr.' : `${hrs} Hrs.`;
  }
  if (mins > 60) {
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return `${hrs} Hr${hrs > 1 ? 's' : ''}. ${rem} Min.`;
  }
  return `${mins} Mins.`;
}

export function formatCoverDate(dateValue: string): string {
  if (!dateValue) return '—';
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue.trim());
  if (isoMatch) {
    return `${isoMatch[3]}-${isoMatch[2]}-${isoMatch[1]}`;
  }
  return dateValue;
}

export function calculateScoreSummary(
  answers: AnswerRecord[],
  totalQuestions: number,
  scheme: MarkingScheme
): {
  correctCount: number;
  wrongCount: number;
  unattemptedCount: number;
  attemptedCount: number;
  finalScore: number;
} {
  let correctCount = 0;
  let wrongCount = 0;

  for (const ans of answers) {
    if (ans.selectedOption === null) continue;
    if (ans.isCorrect) {
      correctCount++;
    } else {
      wrongCount++;
    }
  }

  const attemptedCount = correctCount + wrongCount;
  const unattemptedCount = Math.max(0, totalQuestions - attemptedCount);
  const finalScore =
    correctCount * scheme.correct +
    wrongCount * scheme.wrong +
    unattemptedCount * scheme.unattempted;

  return {
    correctCount,
    wrongCount,
    unattemptedCount,
    attemptedCount,
    finalScore,
  };
}

export async function pushResultToSheets(
  appsScriptUrl: string,
  result: ExamResult
): Promise<{ ok: boolean; error?: string }> {
  const url = appsScriptUrl.trim();
  if (!url) {
    return { ok: false, error: 'No Google Apps Script URL configured.' };
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'submitResult',
        ...result,
      }),
      keepalive: true,
    });

    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status} from Apps Script` };
    }

    const text = await response.text();
    try {
      const data = JSON.parse(text);
      if (data && data.ok === false) {
        return { ok: false, error: data.error || 'Apps Script returned an error' };
      }
      return { ok: true };
    } catch {
      return { ok: true };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error syncing to Sheets',
    };
  }
}

export async function deleteResultFromSheets(
  appsScriptUrl: string,
  result: Pick<ExamResult, 'id' | 'timestamp' | 'hallTicketNo' | 'studentName' | 'classInto'>
): Promise<{ ok: boolean; error?: string }> {
  const url = appsScriptUrl.trim();
  if (!url) {
    return { ok: false, error: 'No Google Apps Script URL configured.' };
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'deleteResult',
        id: result.id,
        timestamp: result.timestamp,
        hallTicketNo: result.hallTicketNo,
        studentName: result.studentName,
        classInto: result.classInto,
      }),
    });

    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status} from Apps Script` };
    }

    const text = await response.text();
    try {
      const data = JSON.parse(text);
      if (data && data.ok === false) {
        return { ok: false, error: data.error || 'Apps Script returned an error' };
      }
      return { ok: true };
    } catch {
      return { ok: true };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error deleting from Sheets',
    };
  }
}

export async function clearClassResultsFromSheets(
  appsScriptUrl: string,
  classLevel: ClassLevel
): Promise<{ ok: boolean; error?: string }> {
  const url = appsScriptUrl.trim();
  if (!url) {
    return { ok: false, error: 'No Google Apps Script URL configured.' };
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'clearClassResults',
        classLevel,
      }),
    });

    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status} from Apps Script` };
    }

    const text = await response.text();
    try {
      const data = JSON.parse(text);
      if (data && data.ok === false) {
        return { ok: false, error: data.error || 'Apps Script returned an error' };
      }
      return { ok: true };
    } catch {
      return { ok: true };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error clearing class results in Sheets',
    };
  }
}

export function beaconResultToSheets(appsScriptUrl: string, result: ExamResult): boolean {
  const url = appsScriptUrl.trim();
  if (!url || typeof navigator === 'undefined' || !navigator.sendBeacon) {
    return false;
  }
  try {
    const blob = new Blob(
      [JSON.stringify({ action: 'submitResult', ...result })],
      { type: 'text/plain;charset=utf-8' }
    );
    return navigator.sendBeacon(url, blob);
  } catch {
    return false;
  }
}

export async function pushCoverToSheets(
  appsScriptUrl: string,
  settings: ExamSettings
): Promise<{ ok: boolean; error?: string }> {
  const url = appsScriptUrl.trim();
  if (!url) {
    return { ok: false, error: 'Enter your Google Apps Script Web App URL first.' };
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'saveCover',
        cover: {
          institutionName: settings.institutionName,
          programSubtitle: settings.programSubtitle,
          defaultClassLevel: settings.defaultClassLevel,
          defaultQuestionTimeSeconds: settings.defaultQuestionTimeSeconds,
          showScoreImmediately: settings.showScoreImmediately,
          classProfilesJson: settings.classProfiles,
        },
      }),
    });
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status} from Apps Script` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to push cover config to Sheets.',
    };
  }
}

export async function pushQuestionsToSheets(
  appsScriptUrl: string,
  questions: Question[],
  classLevel: ClassLevel = '7th to 8th'
): Promise<{ ok: boolean; error?: string }> {
  const url = appsScriptUrl.trim();
  if (!url || questions.length === 0) {
    return { ok: false, error: 'No Google Apps Script URL configured.' };
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'appendQuestions',
        classLevel,
        questions: questions.map((q) => ({
          id: q.id,
          subject: q.subject,
          text: q.text,
          options: q.options,
          correctOption: q.correctOption,
          timeLimitSeconds: q.timeLimitSeconds,
          diagramCaption: q.diagramCaption || '',
          diagramDataUrl: q.diagramDataUrl || '',
        })),
      }),
    });
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status} from Apps Script` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to push questions to Google Sheets.',
    };
  }
}

export async function replaceClassQuestionsInSheets(
  appsScriptUrl: string,
  classLevel: ClassLevel,
  questions: Question[]
): Promise<{
  ok: boolean;
  replaced?: number;
  skippedDiagrams?: number;
  error?: string;
}> {
  const url = appsScriptUrl.trim();
  if (!url) {
    return { ok: false, error: 'Enter your Google Apps Script Web App URL first.' };
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'replaceClassQuestions',
        classLevel,
        questions: questions.map((q) => ({
          id: q.id,
          subject: q.subject,
          text: q.text,
          options: q.options,
          correctOption: q.correctOption,
          timeLimitSeconds: q.timeLimitSeconds,
          diagramCaption: q.diagramCaption || '',
          diagramDataUrl: q.diagramDataUrl || '',
        })),
      }),
    });

    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status} from Apps Script` };
    }

    const text = await response.text();
    try {
      const data = JSON.parse(text) as {
        ok?: boolean;
        replaced?: number;
        skippedDiagrams?: number;
        error?: string;
      };
      if (data && data.ok === false) {
        const msg =
          data.error === 'Unsupported action'
            ? 'Your deployed Code.gs is outdated. Copy the latest script from "View Code.gs Script", save it in Apps Script, and create a New Web App deployment.'
            : data.error || 'Apps Script returned an error while syncing questions.';
        return { ok: false, error: msg };
      }
      return {
        ok: true,
        replaced: typeof data.replaced === 'number' ? data.replaced : questions.length,
        skippedDiagrams: Number(data.skippedDiagrams) || 0,
      };
    } catch {
      return {
        ok: false,
        error:
          'Unexpected response from Apps Script. Make sure "Who has access" is set to "Anyone" and you re-deployed the latest Code.gs.',
      };
    }
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Network error syncing questions to Google Sheets.',
    };
  }
}

function sanitizeSheetQuestionList(
  rawList: unknown,
  defaultTimeSeconds: number,
  prefix: string
): Question[] {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map((q: Partial<Question>, idx: number) => {
      const opts = (q.options || {}) as Record<string, string>;
      const sanitized: Question = {
        id: q.id ? String(q.id).trim() : `${prefix}-${Date.now()}-${idx}`,
        subject: String(q.subject || 'Mathematics').trim() || 'Mathematics',
        text: String(q.text || '').trim(),
        options: {
          '1': String(opts['1'] ?? opts['A'] ?? '').trim(),
          '2': String(opts['2'] ?? opts['B'] ?? '').trim(),
          '3': String(opts['3'] ?? opts['C'] ?? '').trim(),
          '4': String(opts['4'] ?? opts['D'] ?? '').trim(),
        },
        correctOption: normalizeOptionKey(q.correctOption),
        timeLimitSeconds: Math.max(
          10,
          Number(q.timeLimitSeconds) || defaultTimeSeconds
        ),
      };
      if (q.diagramCaption && String(q.diagramCaption).trim()) {
        sanitized.diagramCaption = String(q.diagramCaption).trim();
      }
      if (q.diagramDataUrl && String(q.diagramDataUrl).trim()) {
        sanitized.diagramDataUrl = String(q.diagramDataUrl).trim();
      }
      return sanitized;
    })
    .filter((q: Question) => q.text.length > 0);
}

export async function fetchExamDataFromSheets(
  appsScriptUrl: string,
  currentSettings: ExamSettings,
  classFilter?: ClassLevel
): Promise<{
  ok: boolean;
  questions?: Question[];
  questionsByClass?: Partial<ClassQuestionBank>;
  settingsPatch?: Partial<ExamSettings>;
  error?: string;
}> {
  const url = appsScriptUrl.trim();
  if (!url) {
    return { ok: false, error: 'Please enter your Google Apps Script Web App URL first.' };
  }

  try {
    const separator = url.includes('?') ? '&' : '?';
    const classParam = classFilter
      ? `&class=${encodeURIComponent(classFilter)}`
      : '';
    const response = await fetch(`${url}${separator}action=getExamData${classParam}`, {
      method: 'GET',
    });

    if (!response.ok) {
      return { ok: false, error: `Server responded with status ${response.status}.` };
    }

    const data = await response.json();
    if (!data || data.ok === false) {
      return { ok: false, error: data?.error || 'Could not parse response from Sheets.' };
    }

    let settingsPatch: Partial<ExamSettings> | undefined;
    if (data.cover && typeof data.cover === 'object') {
      const c = data.cover as Record<string, string>;
      const patch: Partial<ExamSettings> = {};
      if (c.institutionName) patch.institutionName = c.institutionName;
      if (c.programSubtitle !== undefined) patch.programSubtitle = c.programSubtitle;
      if (c.defaultClassLevel && CLASS_LEVELS.includes(c.defaultClassLevel as ClassLevel)) {
        patch.defaultClassLevel = c.defaultClassLevel as ClassLevel;
      }
      if (c.defaultQuestionTimeSeconds && !isNaN(Number(c.defaultQuestionTimeSeconds))) {
        patch.defaultQuestionTimeSeconds = Math.max(10, Number(c.defaultQuestionTimeSeconds));
      }
      if (c.showScoreImmediately !== undefined) {
        patch.showScoreImmediately = String(c.showScoreImmediately).toLowerCase() === 'true';
      }
      if (c.classProfilesJson) {
        try {
          const parsedProfiles = JSON.parse(c.classProfilesJson);
          patch.classProfiles = mergeClassProfiles(parsedProfiles);
        } catch {
          // ignore malformed json
        }
      }
      settingsPatch = patch;
    }

    let questionsByClass: Partial<ClassQuestionBank> | undefined;
    if (data.questionsByClass && typeof data.questionsByClass === 'object') {
      const bankPatch: Partial<ClassQuestionBank> = {};
      for (const level of CLASS_LEVELS) {
        if (Array.isArray(data.questionsByClass[level])) {
          bankPatch[level] = sanitizeSheetQuestionList(
            data.questionsByClass[level],
            currentSettings.defaultQuestionTimeSeconds,
            `sheet-${level.replace(/\s+/g, '-')}`
          );
        }
      }
      questionsByClass = bankPatch;
    }

    const sanitizedQuestions = sanitizeSheetQuestionList(
      data.questions,
      currentSettings.defaultQuestionTimeSeconds,
      'sheet'
    );

    return {
      ok: true,
      questionsByClass,
      questions: Array.isArray(data.questions) ? sanitizedQuestions : undefined,
      settingsPatch,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Connection failed: ${err.message}. Ensure Web App access is set to "Anyone".`
          : 'Failed to reach Google Apps Script URL.',
    };
  }
}

export async function checkHallTicketRemote(
  appsScriptUrl: string,
  hallTicketNo: string
): Promise<boolean> {
  const url = appsScriptUrl.trim();
  const norm = normalizeHallTicket(hallTicketNo);
  if (!url || !norm) return false;
  try {
    const separator = url.includes('?') ? '&' : '?';
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `${url}${separator}action=checkHT&ht=${encodeURIComponent(norm)}`,
      { signal: controller.signal }
    );
    window.clearTimeout(timeout);
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data && data.exists);
  } catch {
    return false;
  }
}

export function parseBulkQuestions(
  rawInput: string,
  defaultTimeSeconds = 90
): { questions: Question[]; errors: string[] } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { questions: [], errors: ['Input is empty.'] };
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const questions: Question[] = [];
      const errors: string[] = [];

      list.forEach((item, index) => {
        const subject = String(item.subject ?? item.Subject ?? 'General').trim() || 'General';
        const text = String(item.text ?? item.question ?? item.Question ?? '').trim();
        const opt1 = String(
          item.options?.['1'] ?? item.option1 ?? item['Option 1'] ?? item.options?.A ?? item['Option A'] ?? ''
        ).trim();
        const opt2 = String(
          item.options?.['2'] ?? item.option2 ?? item['Option 2'] ?? item.options?.B ?? item['Option B'] ?? ''
        ).trim();
        const opt3 = String(
          item.options?.['3'] ?? item.option3 ?? item['Option 3'] ?? item.options?.C ?? item['Option C'] ?? ''
        ).trim();
        const opt4 = String(
          item.options?.['4'] ?? item.option4 ?? item['Option 4'] ?? item.options?.D ?? item['Option D'] ?? ''
        ).trim();
        const correct = normalizeOptionKey(
          item.correctOption ?? item.correct ?? item['Correct Option'] ?? '1'
        );
        const timeLimit = Math.max(
          10,
          parseInt(
            String(
              item.timeLimitSeconds ??
                item.timeLimit ??
                item['Time Limit (s)'] ??
                defaultTimeSeconds
            ),
            10
          ) || defaultTimeSeconds
        );

        if (!text || !opt1 || !opt2) {
          errors.push(`Item #${index + 1}: Missing question text or options 1/2.`);
          return;
        }

        questions.push({
          id: `imp-${Date.now()}-${index}`,
          subject,
          text,
          options: { '1': opt1, '2': opt2, '3': opt3 || '—', '4': opt4 || '—' },
          correctOption: correct,
          timeLimitSeconds: timeLimit,
        });
      });

      return { questions, errors };
    } catch {
      return {
        questions: [],
        errors: ['Invalid JSON syntax. Please check commas, quotes, and brackets.'],
      };
    }
  }

  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const firstLine = lines[0] || '';
  const delimiter = firstLine.includes('\t') ? '\t' : ',';
  const rows = lines.map((line) => parseDelimitedLine(line, delimiter));

  const questions: Question[] = [];
  const errors: string[] = [];

  const firstRowLower = (rows[0] || []).map((c) => c.toLowerCase());
  const hasHeader =
    firstRowLower.some((c) => c.includes('question')) &&
    firstRowLower.some((c) => c.includes('option'));
  const hasSubjectCol = hasHeader
    ? firstRowLower[0]?.includes('subject')
    : (rows[0]?.length ?? 0) >= 8 ||
      ((rows[0]?.length ?? 0) === 7 &&
        !['1', '2', '3', '4', 'A', 'B', 'C', 'D'].includes(
          rows[0][5]?.trim().toUpperCase()
        ));

  rows.forEach((cols, rowIdx) => {
    if (rowIdx === 0 && hasHeader) return;

    const offset = hasSubjectCol ? 1 : 0;
    const minCols = 6 + offset;

    if (cols.length < minCols) {
      errors.push(
        `Row ${rowIdx + 1}: Expected at least ${minCols} columns (Subject, Question, Option 1–4, Correct Option[, Time]).`
      );
      return;
    }

    const subject = hasSubjectCol ? cols[0].trim() || 'General' : 'General';
    const text = cols[0 + offset].trim();
    const opt1 = cols[1 + offset].trim();
    const opt2 = cols[2 + offset].trim();
    const opt3 = cols[3 + offset].trim();
    const opt4 = cols[4 + offset].trim();
    const correctRaw = cols[5 + offset].trim().toUpperCase();
    const timeCol = cols[6 + offset];
    const timeRaw = timeCol ? parseInt(timeCol.trim(), 10) : defaultTimeSeconds;

    if (!text) {
      errors.push(`Row ${rowIdx + 1}: Question text is empty.`);
      return;
    }
    if (!['1', '2', '3', '4', 'A', 'B', 'C', 'D'].includes(correctRaw)) {
      errors.push(
        `Row ${rowIdx + 1}: Correct option "${cols[5 + offset]}" must be 1, 2, 3, or 4.`
      );
      return;
    }

    questions.push({
      id: `bulk-${Date.now()}-${rowIdx}`,
      subject,
      text,
      options: { '1': opt1, '2': opt2, '3': opt3, '4': opt4 },
      correctOption: normalizeOptionKey(correctRaw),
      timeLimitSeconds: isNaN(timeRaw) || timeRaw < 10 ? defaultTimeSeconds : timeRaw,
    });
  });

  return { questions, errors };
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  if (delimiter === '\t') {
    return line.split('\t').map((cell) => cell.replace(/^"|"$/g, '').trim());
  }
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function csvEscape(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadResultsCsv(results: ExamResult[]): void {
  const headers = [
    'Timestamp',
    'Date',
    'Student Name',
    'Father Name',
    'Hall Ticket No.',
    'Phone Number',
    'Previous School Name',
    'Class Into',
    'Correct Count',
    'Wrong Count',
    'Unattempted Count',
    'Score',
    'Max Marks',
    'Submit Reason',
    'Duration (s)',
    'Synced to Sheets',
    'Question-by-Question Log',
  ];

  const rows = results.map((r) => {
    const logSummary = r.questionLog
      .map((q) => {
        const markStr = q.marksAwarded > 0 ? `+${q.marksAwarded}` : `${q.marksAwarded}`;
        return `Q${q.questionNumber}[${q.subject}]:${q.selectedOption ?? 'Unattempted'}/${q.correctOption}(${markStr},${q.timeSpentSeconds}s)`;
      })
      .join(' | ');

    return [
      r.timestamp,
      r.examDate,
      r.studentName,
      r.fatherName,
      r.hallTicketNo,
      r.phoneNumber,
      r.previousSchool,
      r.classInto,
      r.correctCount,
      r.wrongCount,
      r.unattemptedCount,
      r.finalScore,
      r.maxMarks,
      r.submitReason,
      r.durationSeconds,
      r.syncedToSheets ? 'Yes' : 'No',
      logSummary,
    ]
      .map(csvEscape)
      .join(',');
  });

  const csvContent = '\uFEFF' + [headers.map(csvEscape).join(','), ...rows].join('\r\n');
  triggerDownload(
    csvContent,
    `cbt-results-${new Date().toISOString().slice(0, 10)}.csv`,
    'text/csv;charset=utf-8;'
  );
}

export function downloadResultsJson(results: ExamResult[]): void {
  const jsonContent = JSON.stringify(results, null, 2);
  triggerDownload(
    jsonContent,
    `cbt-results-${new Date().toISOString().slice(0, 10)}.json`,
    'application/json;charset=utf-8;'
  );
}

export function downloadQuestionsCsv(
  questions: Question[],
  classLevel?: ClassLevel
): void {
  const headers = [
    'Subject',
    'Question',
    'Option 1',
    'Option 2',
    'Option 3',
    'Option 4',
    'Correct Option',
    'Time Limit (s)',
  ];
  const rows = questions.map((q) =>
    [
      q.subject,
      q.text,
      q.options['1'],
      q.options['2'],
      q.options['3'],
      q.options['4'],
      q.correctOption,
      q.timeLimitSeconds,
    ]
      .map(csvEscape)
      .join(',')
  );
  const csvContent = '\uFEFF' + [headers.map(csvEscape).join(','), ...rows].join('\r\n');
  const slug = classLevel
    ? `-${classLevel.toLowerCase().replace(/\s+/g, '-')}`
    : '';
  triggerDownload(
    csvContent,
    `cbt-questions${slug}-${new Date().toISOString().slice(0, 10)}.csv`,
    'text/csv;charset=utf-8;'
  );
}

export function downloadQuestionsJson(
  questions: Question[],
  classLevel: ClassLevel
): void {
  const payload = {
    app: 'Narayana CO Selection Test',
    classLevel,
    exportedAt: new Date().toISOString(),
    count: questions.length,
    questions,
  };
  const slug = classLevel.toLowerCase().replace(/\s+/g, '-');
  triggerDownload(
    JSON.stringify(payload, null, 2),
    `narayana-questions-${slug}-${new Date().toISOString().slice(0, 10)}.json`,
    'application/json;charset=utf-8;'
  );
}

export function parseQuestionsJsonImport(
  rawJson: string,
  defaultTimeSeconds = 90,
  targetClass?: ClassLevel
): {
  questions: Question[];
  questionsByClass?: Partial<ClassQuestionBank>;
  detectedClass?: ClassLevel;
  errors: string[];
} {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return { questions: [], errors: ['The JSON file is empty.'] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      questions: [],
      errors: ['Invalid JSON syntax. Please choose a valid exported questions JSON file.'],
    };
  }

  const normalizeArray = (list: unknown[], prefix: string): { items: Question[]; errs: string[] } => {
    const items: Question[] = [];
    const errs: string[] = [];
    list.forEach((rawItem, idx) => {
      if (!rawItem || typeof rawItem !== 'object') {
        errs.push(`Item #${idx + 1}: Not a valid question object.`);
        return;
      }
      const item = rawItem as Record<string, unknown>;
      const rawOpts =
        item.options && typeof item.options === 'object'
          ? (item.options as Record<string, unknown>)
          : {};
      const subject = String(item.subject ?? item.Subject ?? 'Mathematics').trim() || 'Mathematics';
      const text = String(item.text ?? item.question ?? item.Question ?? '').trim();
      const opt1 = String(
        rawOpts['1'] ?? item.option1 ?? item['Option 1'] ?? rawOpts.A ?? item['Option A'] ?? ''
      ).trim();
      const opt2 = String(
        rawOpts['2'] ?? item.option2 ?? item['Option 2'] ?? rawOpts.B ?? item['Option B'] ?? ''
      ).trim();
      const opt3 = String(
        rawOpts['3'] ?? item.option3 ?? item['Option 3'] ?? rawOpts.C ?? item['Option C'] ?? ''
      ).trim();
      const opt4 = String(
        rawOpts['4'] ?? item.option4 ?? item['Option 4'] ?? rawOpts.D ?? item['Option D'] ?? ''
      ).trim();

      if (!text) {
        errs.push(`Item #${idx + 1}: Missing question text.`);
        return;
      }

      const rawCorrect = item.correctOption ?? item.correct ?? item['Correct Option'] ?? '1';
      const rawTime = Number(
        item.timeLimitSeconds ?? item.timeLimit ?? item['Time Limit (s)'] ?? defaultTimeSeconds
      );
      const qObj: Question = {
        id:
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : `${prefix}-${Date.now()}-${idx}`,
        subject,
        text,
        options: {
          '1': opt1,
          '2': opt2,
          '3': opt3,
          '4': opt4,
        },
        correctOption: normalizeOptionKey(rawCorrect),
        timeLimitSeconds:
          !isNaN(rawTime) && rawTime >= 10 ? Math.min(3600, Math.round(rawTime)) : defaultTimeSeconds,
      };
      if (typeof item.diagramDataUrl === 'string' && item.diagramDataUrl.trim()) {
        qObj.diagramDataUrl = item.diagramDataUrl.trim();
      }
      if (typeof item.diagramCaption === 'string' && item.diagramCaption.trim()) {
        qObj.diagramCaption = item.diagramCaption.trim();
      }
      items.push(qObj);
    });
    return { items, errs };
  };

  if (Array.isArray(parsed)) {
    const { items, errs } = normalizeArray(parsed, 'json-imp');
    return { questions: items, errors: errs };
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;

    // Wrapped single-class export: { classLevel, questions: [...] }
    if (Array.isArray(obj.questions)) {
      const detectedClass =
        typeof obj.classLevel === 'string' &&
        CLASS_LEVELS.includes(obj.classLevel as ClassLevel)
          ? (obj.classLevel as ClassLevel)
          : undefined;
      const { items, errs } = normalizeArray(obj.questions, 'json-imp');
      return { questions: items, detectedClass, errors: errs };
    }

    // Multi-class bank export: { questionsByClass: { '7th to 8th': [...] } } or direct class-key map
    const candidateBank =
      obj.questionsByClass && typeof obj.questionsByClass === 'object'
        ? (obj.questionsByClass as Record<string, unknown>)
        : obj;
    const hasAnyClassKey = CLASS_LEVELS.some((lvl) => Array.isArray(candidateBank[lvl]));
    if (hasAnyClassKey) {
      const bankPatch: Partial<ClassQuestionBank> = {};
      const allErrs: string[] = [];
      let total = 0;
      for (const lvl of CLASS_LEVELS) {
        if (Array.isArray(candidateBank[lvl])) {
          const { items, errs } = normalizeArray(
            candidateBank[lvl] as unknown[],
            `json-${lvl.replace(/\s+/g, '-')}`
          );
          bankPatch[lvl] = items;
          total += items.length;
          errs.forEach((e) => allErrs.push(`[${lvl}] ${e}`));
        }
      }
      const targetQuestions =
        targetClass && Array.isArray(bankPatch[targetClass])
          ? (bankPatch[targetClass] as Question[])
          : [];
      return {
        questions: targetQuestions.length > 0 ? targetQuestions : Object.values(bankPatch).flat(),
        questionsByClass: bankPatch,
        detectedClass: targetClass,
        errors: total === 0 ? allErrs : allErrs,
      };
    }
  }

  return {
    questions: [],
    errors: ['Unrecognized JSON format. Expected an exported Narayana questions JSON file or array of questions.'],
  };
}

function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
