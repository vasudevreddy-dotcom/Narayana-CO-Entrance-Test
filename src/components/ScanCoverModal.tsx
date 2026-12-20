import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ClassExamProfile, ClassLevel, SyllabusItem } from '../types';

interface ScanCoverModalProps {
  classLabel: ClassLevel;
  currentProfile: ClassExamProfile;
  onApplyProfile: (patch: Partial<ClassExamProfile>) => void;
  onClose: () => void;
}

type PageStatus = 'pending' | 'extracting' | 'done' | 'failed';

interface QueuedFile {
  id: string;
  file: File;
  previewUrl?: string;
  isPdf: boolean;
  status: PageStatus;
  error?: string;
}

interface ExtractedCoverDraft {
  examTitle: string;
  durationMinutes: number;
  questionCount: number;
  maxMarks: number;
  markingFound: boolean;
  correctMarks: number;
  wrongMarks: number;
  unattemptedMarks: number;
  syllabus: SyllabusItem[];
  instructions: string[];
}

async function prepareImageForUpload(
  file: File
): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const maxDim = 1900;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const scale = maxDim / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Could not process image canvas.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        const base64 = dataUrl.split(',')[1] || '';
        URL.revokeObjectURL(objectUrl);
        resolve({ base64, mimeType: 'image/jpeg' });
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read the selected image file.'));
    };
    img.src = objectUrl;
  });
}

async function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result.split(',')[1] || '');
      } else {
        reject(new Error('Failed to read PDF file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read PDF file.'));
    reader.readAsDataURL(file);
  });
}

async function safeJsonResponse(response: Response) {
  const raw = await response.text();
  if (!raw.trim()) {
    return { error: `Empty response from server (HTTP ${response.status}). Please retry.` };
  }
  try {
    return JSON.parse(raw);
  } catch {
    return {
      error: `Server returned an unexpected response (HTTP ${response.status}). Please retry.`,
    };
  }
}

export const ScanCoverModal: React.FC<ScanCoverModalProps> = ({
  classLabel,
  currentProfile,
  onApplyProfile,
  onClose,
}) => {
  const [stage, setStage] = useState<'upload' | 'review'>('upload');
  const [queuedFiles, setQueuedFiles] = useState<QueuedFile[]>([]);
  const [isExtracting, setIsExtracting] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');
  const [progressStep, setProgressStep] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [extracted, setExtracted] = useState<ExtractedCoverDraft>({
    examTitle: currentProfile.examTitle,
    durationMinutes: currentProfile.durationMinutes,
    questionCount: currentProfile.questionCount,
    maxMarks: currentProfile.maxMarks,
    markingFound: false,
    correctMarks: currentProfile.markingScheme.correct,
    wrongMarks: currentProfile.markingScheme.wrong,
    unattemptedMarks: currentProfile.markingScheme.unattempted,
    syllabus: [],
    instructions: [],
  });

  const abortRef = useRef<AbortController | null>(null);
  const cancelledRef = useRef(false);
  const filesRef = useRef<QueuedFile[]>([]);
  filesRef.current = queuedFiles;

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      filesRef.current.forEach((f) => {
        if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
      });
    };
  }, []);

  const handleSelectImages = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).filter((f) =>
      f.type.startsWith('image/')
    );
    if (files.length === 0) return;
    setBannerError(null);
    const added: QueuedFile[] = files.map((file, idx) => ({
      id: `cov-img-${Date.now()}-${idx}`,
      file,
      previewUrl: URL.createObjectURL(file),
      isPdf: false,
      status: 'pending',
    }));
    setQueuedFiles((prev) => [...prev.filter((f) => !f.isPdf), ...added]);
    e.target.value = '';
  };

  const handleSelectPdf = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBannerError(null);
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setBannerError('Please select a valid PDF (.pdf) file.');
      e.target.value = '';
      return;
    }
    if (file.size > 24 * 1024 * 1024) {
      setBannerError('This PDF is larger than 24 MB. Try uploading page photos instead.');
      e.target.value = '';
      return;
    }
    queuedFiles.forEach((f) => {
      if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    });
    setQueuedFiles([
      {
        id: `cov-pdf-${Date.now()}`,
        file,
        isPdf: true,
        status: 'pending',
      },
    ]);
    e.target.value = '';
  };

  const handleRemoveFile = (id: string) => {
    if (isExtracting) return;
    setQueuedFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  };

  const handleCancel = () => {
    cancelledRef.current = true;
    abortRef.current?.abort();
  };

  const runExtraction = async (onlyIds?: string[]) => {
    if (isExtracting || queuedFiles.length === 0) return;
    setBannerError(null);

    const snapshot = [...queuedFiles];
    const targets = snapshot
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) =>
        onlyIds ? onlyIds.includes(item.id) : item.status !== 'done'
      );

    if (targets.length === 0) {
      setStage('review');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    cancelledRef.current = false;

    setIsExtracting(true);
    setProgressTotal(targets.length);
    setProgressStep(0);

    const workingFiles = [...snapshot];
    const mergedDraft: ExtractedCoverDraft = {
      ...extracted,
      syllabus: [...extracted.syllabus],
      instructions: [...extracted.instructions],
    };

    let succeeded = 0;

    try {
      for (let step = 0; step < targets.length; step++) {
        if (cancelledRef.current) break;

        const { idx } = targets[step];
        const entry = workingFiles[idx];
        setProgressStep(step + 1);
        setProgressLabel(
          entry.isPdf
            ? `Reading "${entry.file.name}"...`
            : `Extracting page ${idx + 1} of ${workingFiles.length}...`
        );

        workingFiles[idx] = { ...entry, status: 'extracting', error: undefined };
        setQueuedFiles([...workingFiles]);

        try {
          const payload = entry.isPdf
            ? {
                base64Data: await readFileAsBase64(entry.file),
                mimeType: 'application/pdf',
              }
            : await prepareImageForUpload(entry.file);

          const response = await fetch('/api/extract-cover', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              ...payload,
              classLabel,
            }),
          });

          const data = await safeJsonResponse(response);
          if (!response.ok) {
            throw new Error(data.error || `Extraction failed (HTTP ${response.status}).`);
          }
          if (data.unreadable) {
            throw new Error(
              data.unreadableReason ||
                'Photo appears too blurry or dark. Retake in bright, even light.'
            );
          }

          if (data.examTitle && typeof data.examTitle === 'string' && data.examTitle.trim()) {
            mergedDraft.examTitle = data.examTitle.trim();
          }
          if (Number(data.durationMinutes) > 0) {
            mergedDraft.durationMinutes = Number(data.durationMinutes);
          }
          if (Number(data.questionCount) > 0) {
            mergedDraft.questionCount = Number(data.questionCount);
          }
          if (Number(data.maxMarks) > 0) {
            mergedDraft.maxMarks = Number(data.maxMarks);
          }
          if (data.markingFound) {
            mergedDraft.markingFound = true;
            if (Number(data.correctMarks)) {
              mergedDraft.correctMarks = Number(data.correctMarks);
            }
            if (typeof data.wrongMarks === 'number') {
              mergedDraft.wrongMarks =
                data.wrongMarks > 0 ? -data.wrongMarks : data.wrongMarks;
            }
            if (typeof data.unattemptedMarks === 'number') {
              mergedDraft.unattemptedMarks = data.unattemptedMarks;
            }
          }

          if (Array.isArray(data.syllabus)) {
            data.syllabus.forEach(
              (row: { subject?: string; topics?: string }, rIdx: number) => {
                const subject = String(row?.subject || '').trim();
                const topics = String(row?.topics || '').trim();
                if (!subject && !topics) return;
                mergedDraft.syllabus.push({
                  id: `scan-syl-${Date.now()}-${idx}-${rIdx}`,
                  subject: subject.toUpperCase() || 'SUBJECT',
                  topics,
                });
              }
            );
          }

          if (Array.isArray(data.instructions)) {
            data.instructions.forEach((line: unknown) => {
              const cleaned = String(line || '').trim();
              if (cleaned && !mergedDraft.instructions.includes(cleaned)) {
                mergedDraft.instructions.push(cleaned);
              }
            });
          }

          workingFiles[idx] = { ...entry, status: 'done', error: undefined };
          setQueuedFiles([...workingFiles]);
          succeeded++;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            workingFiles[idx] = { ...entry, status: 'pending', error: undefined };
            setQueuedFiles([...workingFiles]);
            break;
          }
          const msg =
            err instanceof Error
              ? err.message
              : 'Could not read this page. Tap Retry to try again.';
          workingFiles[idx] = { ...entry, status: 'failed', error: msg };
          setQueuedFiles([...workingFiles]);
        }
      }
    } finally {
      abortRef.current = null;
      setIsExtracting(false);
      setProgressLabel('');
    }

    if (cancelledRef.current) return;

    setExtracted(mergedDraft);

    const anyFailed = workingFiles.some((f) => f.status === 'failed');
    if (succeeded > 0 && !anyFailed) {
      setStage('review');
    } else if (anyFailed && succeeded === 0) {
      const firstErr = workingFiles.find((f) => f.status === 'failed')?.error;
      setBannerError(
        firstErr || 'Could not read syllabus or instructions cleanly. Tap Retry below.'
      );
    }
  };

  const handleApplyToClass = () => {
    const cleanedSyllabus = extracted.syllabus
      .map((s) => ({
        ...s,
        subject: s.subject.trim(),
        topics: s.topics.trim(),
      }))
      .filter((s) => s.subject || s.topics);

    const cleanedInstructions = extracted.instructions
      .map((line) => line.trim())
      .filter(Boolean);

    onApplyProfile({
      examTitle: extracted.examTitle.trim() || currentProfile.examTitle,
      durationMinutes: Math.max(
        1,
        Math.min(360, Number(extracted.durationMinutes) || currentProfile.durationMinutes)
      ),
      questionCount: Math.max(
        1,
        Number(extracted.questionCount) || currentProfile.questionCount
      ),
      maxMarks: Math.max(1, Number(extracted.maxMarks) || currentProfile.maxMarks),
      markingScheme: {
        correct: Number(extracted.correctMarks) || currentProfile.markingScheme.correct,
        wrong: Number(extracted.wrongMarks),
        unattempted: Number(extracted.unattemptedMarks) || 0,
      },
      syllabus: cleanedSyllabus,
      instructions: cleanedInstructions,
    });
    onClose();
  };

  const hasAnyDone = queuedFiles.some((f) => f.status === 'done');
  const progressFraction =
    progressTotal > 0 ? Math.min(1, Math.max(0.08, progressStep / progressTotal)) : 0.1;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-cover-title"
    >
      <div className="w-full sm:max-w-3xl max-h-[94vh] bg-[#F7F9FC] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-white/80">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-white/90 backdrop-blur-md border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <ScanLine className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="scan-cover-title"
                className="font-display text-base sm:text-lg font-bold text-slate-950 truncate"
              >
                {stage === 'review'
                  ? `Review Syllabus & Instructions (${classLabel})`
                  : `Scan Syllabus & Instructions (${classLabel})`}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Extract exam title, syllabus table, marking scheme, and instructions from photo or PDF
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              handleCancel();
              onClose();
            }}
            aria-label="Close cover scanner modal"
            className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Pinned Top Upload Strip */}
        {stage === 'upload' && (
          <div className="px-4 sm:px-6 py-3 bg-white/80 backdrop-blur-md border-b border-slate-200/80 shrink-0 space-y-2.5">
            <div className="grid grid-cols-3 gap-2">
              <label
                className={`min-h-[44px] px-2.5 sm:px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                  isExtracting
                    ? 'bg-slate-200 text-slate-400 pointer-events-none'
                    : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer'
                }`}
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>Camera</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  disabled={isExtracting}
                  onChange={handleSelectImages}
                  className="sr-only"
                />
              </label>

              <label
                className={`min-h-[44px] px-2.5 sm:px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                  isExtracting
                    ? 'bg-slate-100 border-slate-200 text-slate-400 pointer-events-none'
                    : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-800 cursor-pointer'
                }`}
              >
                <ImageIcon className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="truncate">Gallery / Files</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={isExtracting}
                  onChange={handleSelectImages}
                  className="sr-only"
                />
              </label>

              <label
                className={`min-h-[44px] px-2.5 sm:px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                  isExtracting
                    ? 'bg-slate-100 border-slate-200 text-slate-400 pointer-events-none'
                    : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-800 cursor-pointer'
                }`}
              >
                <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                <span className="truncate">Upload PDF</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  disabled={isExtracting}
                  onChange={handleSelectPdf}
                  className="sr-only"
                />
              </label>
            </div>

            {isExtracting && (
              <div className="rounded-xl bg-blue-50/95 border border-blue-200/90 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                    <span className="text-xs sm:text-sm font-semibold text-blue-950 truncate tabular-nums">
                      {progressLabel || 'Extracting syllabus & instructions...'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="min-h-[34px] px-3 py-1 rounded-lg bg-white hover:bg-red-50 border border-slate-200 text-xs font-semibold text-slate-700 hover:text-red-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                <div className="w-full h-1.5 rounded-full bg-blue-200/70 overflow-hidden">
                  <div
                    className="h-full w-full bg-blue-600 origin-left transition-transform duration-300"
                    style={{ transform: `scaleX(${progressFraction})` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* STAGE 1: UPLOAD BODY */}
        {stage === 'upload' && (
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
            {bannerError && !isExtracting && (
              <div
                role="alert"
                className="rounded-2xl bg-red-50 border border-red-200 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-red-800"
              >
                <AlertTriangle className="w-4.5 h-4.5 text-red-600 shrink-0 mt-0.5" />
                <span className="flex-1 leading-relaxed">{bannerError}</span>
              </div>
            )}

            {queuedFiles.length === 0 ? (
              <div className="rounded-2xl bg-white/85 border border-dashed border-slate-300 p-6 sm:p-8 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="space-y-1 max-w-md mx-auto">
                  <h3 className="font-display text-sm sm:text-base font-semibold text-slate-950">
                    Scan cover sheet for {classLabel}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Capture or upload the exam cover sheet, syllabus box, or instructions page. Gemini extracts subjects, topics, instructions, duration, and marking rules for review.
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {queuedFiles.map((item, idx) => (
                  <div
                    key={item.id}
                    className={`rounded-xl overflow-hidden border bg-white flex flex-col ${
                      item.status === 'failed'
                        ? 'border-red-300'
                        : item.status === 'done'
                        ? 'border-emerald-300'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="relative aspect-[4/3] bg-slate-100 flex items-center justify-center overflow-hidden">
                      {item.previewUrl ? (
                        <img
                          src={item.previewUrl}
                          alt={`Cover page ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-1 text-slate-600 p-3 text-center">
                          <FileText className="w-7 h-7 text-blue-600" />
                          <span className="text-[11px] font-medium line-clamp-2">
                            {item.file.name}
                          </span>
                        </div>
                      )}
                      {!isExtracting && (
                        <button
                          type="button"
                          onClick={() => handleRemoveFile(item.id)}
                          aria-label="Remove file"
                          className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-slate-950/75 text-white flex items-center justify-center hover:bg-red-600 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="p-2 flex flex-col gap-1.5 bg-slate-50/70">
                      <div className="text-[11px] font-semibold flex items-center gap-1">
                        {item.status === 'pending' && (
                          <span className="text-slate-500">Ready</span>
                        )}
                        {item.status === 'extracting' && (
                          <span className="text-blue-700">Extracting...</span>
                        )}
                        {item.status === 'done' && (
                          <span className="text-emerald-700 flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Extracted</span>
                          </span>
                        )}
                        {item.status === 'failed' && (
                          <span className="text-red-700 flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Failed</span>
                          </span>
                        )}
                      </div>

                      {item.status === 'failed' && (
                        <>
                          {item.error && (
                            <p className="text-[10px] text-red-700 line-clamp-2">
                              {item.error}
                            </p>
                          )}
                          <button
                            type="button"
                            disabled={isExtracting}
                            onClick={() => runExtraction([item.id])}
                            className="w-full min-h-[30px] px-2 py-1 rounded-lg bg-white border border-red-200 text-[11px] font-semibold text-red-700 hover:bg-red-50 flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Retry</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* STAGE 2: REVIEW EXTRACTED SYLLABUS & INSTRUCTIONS */}
        {stage === 'review' && (
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-5">
            {/* Metadata Summary */}
            <div className="rounded-2xl bg-white/95 border border-slate-200 p-4 space-y-3">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Detected Exam Details ({classLabel})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2 lg:col-span-4">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Exam Title
                  </label>
                  <input
                    type="text"
                    value={extracted.examTitle}
                    onChange={(e) =>
                      setExtracted((prev) => ({ ...prev, examTitle: e.target.value }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-950 focus:bg-white focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Duration (Mins)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={360}
                    value={extracted.durationMinutes}
                    onChange={(e) =>
                      setExtracted((prev) => ({
                        ...prev,
                        durationMinutes: Number(e.target.value),
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-sm text-slate-950 focus:bg-white focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Questions
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={extracted.questionCount}
                    onChange={(e) =>
                      setExtracted((prev) => ({
                        ...prev,
                        questionCount: Number(e.target.value),
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-sm text-slate-950 focus:bg-white focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Max. Marks
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={extracted.maxMarks}
                    onChange={(e) =>
                      setExtracted((prev) => ({
                        ...prev,
                        maxMarks: Number(e.target.value),
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-sm text-slate-950 focus:bg-white focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-emerald-700 mb-1">
                      Correct
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      value={extracted.correctMarks}
                      onChange={(e) =>
                        setExtracted((prev) => ({
                          ...prev,
                          correctMarks: Number(e.target.value),
                        }))
                      }
                      className="w-full min-h-[40px] px-2 py-1.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-sm text-center text-slate-950 focus:bg-white focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-red-700 mb-1">
                      Wrong
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      value={extracted.wrongMarks}
                      onChange={(e) =>
                        setExtracted((prev) => ({
                          ...prev,
                          wrongMarks: Number(e.target.value),
                        }))
                      }
                      className="w-full min-h-[40px] px-2 py-1.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-sm text-center text-slate-950 focus:bg-white focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Syllabus Editor */}
            <div className="rounded-2xl bg-white/95 border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Extracted Syllabus ({extracted.syllabus.length})
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    setExtracted((prev) => ({
                      ...prev,
                      syllabus: [
                        ...prev.syllabus,
                        { id: `syl-${Date.now()}`, subject: '', topics: '' },
                      ],
                    }))
                  }
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Row</span>
                </button>
              </div>

              {extracted.syllabus.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No syllabus rows detected on this page. Add rows manually or scan a syllabus page.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {extracted.syllabus.map((row) => (
                    <div
                      key={row.id}
                      className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-start"
                    >
                      <input
                        type="text"
                        placeholder="Subject"
                        value={row.subject}
                        onChange={(e) =>
                          setExtracted((prev) => ({
                            ...prev,
                            syllabus: prev.syllabus.map((s) =>
                              s.id === row.id ? { ...s, subject: e.target.value } : s
                            ),
                          }))
                        }
                        className="sm:col-span-3 min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-semibold text-slate-900 focus:bg-white focus:outline-none focus:border-blue-600"
                      />
                      <input
                        type="text"
                        placeholder="Topics..."
                        value={row.topics}
                        onChange={(e) =>
                          setExtracted((prev) => ({
                            ...prev,
                            syllabus: prev.syllabus.map((s) =>
                              s.id === row.id ? { ...s, topics: e.target.value } : s
                            ),
                          }))
                        }
                        className="sm:col-span-8 min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 focus:bg-white focus:outline-none focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setExtracted((prev) => ({
                            ...prev,
                            syllabus: prev.syllabus.filter((s) => s.id !== row.id),
                          }))
                        }
                        aria-label="Remove syllabus row"
                        className="sm:col-span-1 min-h-[40px] rounded-xl border border-slate-200 text-slate-500 hover:bg-red-50 hover:text-red-600 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Instructions Editor */}
            <div className="rounded-2xl bg-white/95 border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Extracted Instructions ({extracted.instructions.length})
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    setExtracted((prev) => ({
                      ...prev,
                      instructions: [...prev.instructions, ''],
                    }))
                  }
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Line</span>
                </button>
              </div>

              {extracted.instructions.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No instructions detected on this page. Add lines manually or scan an instructions page.
                </p>
              ) : (
                <div className="space-y-2">
                  {extracted.instructions.map((line, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <span className="font-mono text-xs text-slate-500 pt-2.5 w-5 shrink-0">
                        {idx + 1}.
                      </span>
                      <input
                        type="text"
                        value={line}
                        onChange={(e) =>
                          setExtracted((prev) => ({
                            ...prev,
                            instructions: prev.instructions.map((l, i) =>
                              i === idx ? e.target.value : l
                            ),
                          }))
                        }
                        className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 focus:bg-white focus:outline-none focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setExtracted((prev) => ({
                            ...prev,
                            instructions: prev.instructions.filter((_, i) => i !== idx),
                          }))
                        }
                        aria-label="Remove instruction"
                        className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 text-slate-500 hover:bg-red-50 hover:text-red-600 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3.5 bg-white/95 backdrop-blur-md border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          {stage === 'upload' ? (
            <>
              <button
                type="button"
                onClick={isExtracting ? handleCancel : onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                {isExtracting ? 'Stop Extraction' : 'Cancel'}
              </button>

              <div className="flex items-center gap-2">
                {hasAnyDone && !isExtracting && (
                  <button
                    type="button"
                    onClick={() => setStage('review')}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>Review Extracted</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isExtracting || queuedFiles.length === 0}
                  onClick={() => runExtraction()}
                  className="min-h-[46px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  {isExtracting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Extracting...</span>
                    </>
                  ) : (
                    <>
                      <ScanLine className="w-4 h-4" />
                      <span>Extract Cover &amp; Syllabus</span>
                    </>
                  )}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStage('upload')}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-medium text-slate-700 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Scan More Pages</span>
              </button>

              <button
                type="button"
                onClick={handleApplyToClass}
                className="min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Apply to {classLabel}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
