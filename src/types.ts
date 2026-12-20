export type OptionKey = '1' | '2' | '3' | '4';

export const OPTION_KEYS: OptionKey[] = ['1', '2', '3', '4'];

export type ClassLevel =
  | '5th to 6th'
  | '6th to 7th'
  | '7th to 8th'
  | '8th to 9th';

export const CLASS_LEVELS: ClassLevel[] = [
  '5th to 6th',
  '6th to 7th',
  '7th to 8th',
  '8th to 9th',
];

export type ClassQuestionBank = Record<ClassLevel, Question[]>;

export interface SyllabusItem {
  id: string;
  subject: string;
  topics: string;
}

export interface MarkingScheme {
  correct: number;
  wrong: number;
  unattempted: number;
}

export interface ClassExamProfile {
  examTitle: string;
  maxMarks: number;
  questionCount: number;
  durationMinutes: number;
  syllabus: SyllabusItem[];
  instructions: string[];
  markingScheme: MarkingScheme;
}

export interface Question {
  id: string;
  subject: string;
  text: string;
  options: Record<OptionKey, string>;
  correctOption: OptionKey;
  timeLimitSeconds: number;
  diagramDataUrl?: string;
  diagramCaption?: string;
}

export interface StudentInfo {
  fullName: string;
  fatherName: string;
  hallTicketNo: string;
  examDate: string;
  phoneNumber: string;
  previousSchool: string;
  classInto: ClassLevel;
}

export interface AnswerRecord {
  questionId: string;
  questionNumber: number;
  subject: string;
  questionText: string;
  selectedOption: OptionKey | null;
  correctOption: OptionKey;
  isCorrect: boolean;
  marksAwarded: number;
  timeSpentSeconds: number;
  timeLimitSeconds: number;
  timedOut: boolean;
  lockedAt: string;
}

export type SubmitReason =
  | 'Completed'
  | 'Master Timer Expired'
  | 'Tab Switch / App Minimized'
  | 'Page Exit / Refresh'
  | 'Manual Logout';

export interface ExamResult {
  id: string;
  timestamp: string;
  examDate: string;
  studentName: string;
  fatherName: string;
  hallTicketNo: string;
  phoneNumber: string;
  previousSchool: string;
  classInto: ClassLevel;
  correctCount: number;
  wrongCount: number;
  unattemptedCount: number;
  finalScore: number;
  maxMarks: number;
  totalQuestions: number;
  attemptedCount: number;
  submitReason: SubmitReason;
  durationSeconds: number;
  questionLog: AnswerRecord[];
  syncedToSheets: boolean;
  syncError?: string;
}

export interface ExamSettings {
  institutionName: string;
  programSubtitle: string;
  logoDataUrl: string;
  defaultClassLevel: ClassLevel;
  defaultQuestionTimeSeconds: number;
  classProfiles: Record<ClassLevel, ClassExamProfile>;
  showScoreImmediately: boolean;
  appsScriptUrl: string;
  adminPin: string;
}

export interface ActiveSessionSnapshot {
  student: StudentInfo;
  startedAtMs: number;
  currentIndex: number;
  answers: AnswerRecord[];
  totalQuestions: number;
  maxMarks: number;
  markingScheme: MarkingScheme;
}

export type AppView = 'login' | 'exam' | 'result' | 'admin';
