import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Edit3,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { ClassLevel, OPTION_KEYS, OptionKey, Question } from '../types';
import { sanitizeLatexFromScanner } from '../utils/mathFormat';
import { MathText } from './MathText';

interface RegenerateQuestionModalProps {
  question: Question;
  questionNumber: number;
  classLabel: ClassLevel;
  availableSubjects: string[];
  onReplaceQuestion: (updated: Question) => void;
  onClose: () => void;
}

interface ExtractedSingleDraft {
  subject: string;
  text: string;
  options: Record<OptionKey, string>;
  correctOption: OptionKey;
  detectedKeyFromPaper: boolean;
  diagramDataUrl?: string;
  diagramCaption?: string;
  hasDiagramFlag: boolean;
  modelUsed?: string;
}

function normalizeNullableKey(val?: string): OptionKey | '' {
  const s = String(val || '').trim().toUpperCase();
  if (s === '1' || s === 'A') return '1';
  if (s === '2' || s === 'B') return '2';
  if (s === '3' || s === 'C') return '3';
  if (s === '4' || s === 'D') return '4';
  return '';
}

async function prepareImageForUpload(
  file: File
): Promise<{ base64: string; mimeType: string; dataUrl: string }> {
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
          reject(new Error('Could not process camera image.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        const base64 = dataUrl.split(',')[1] || '';
        URL.revokeObjectURL(objectUrl);
        resolve({ base64, mimeType: 'image/jpeg', dataUrl });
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

async function cropDiagramFromImage(
  sourceDataUrl: string,
  box: number[]
): Promise<string | undefined> {
  if (!Array.isArray(box) || box.length !== 4) return undefined;
  const [ymin, xmin, ymax, xmax] = box.map((n) =>
    Math.max(0, Math.min(1000, Number(n) || 0))
  );
  if (ymax - ymin < 25 || xmax - xmin < 25) return undefined;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const pad = 16;
        const y1 = Math.max(0, ymin - pad) / 1000;
        const x1 = Math.max(0, xmin - pad) / 1000;
        const y2 = Math.min(1000, ymax + pad) / 1000;
        const x2 = Math.min(1000, xmax + pad) / 1000;

        const sx = Math.round(x1 * img.width);
        const sy = Math.round(y1 * img.height);
        const sw = Math.max(10, Math.round((x2 - x1) * img.width));
        const sh = Math.max(10, Math.round((y2 - y1) * img.height));

        const maxCropWidth = 680;
        const scale = sw > maxCropWidth ? maxCropWidth / sw : 1;
        const dw = Math.round(sw * scale);
        const dh = Math.round(sh * scale);

        const canvas = document.createElement('canvas');
        canvas.width = dw;
        canvas.height = dh;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(undefined);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, dw, dh);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      } catch {
        resolve(undefined);
      }
    };
    img.onerror = () => resolve(undefined);
    img.src = sourceDataUrl;
  });
}

export const RegenerateQuestionModal: React.FC<RegenerateQuestionModalProps> = ({
  question,
  questionNumber,
  classLabel,
  availableSubjects,
  onReplaceQuestion,
  onClose,
}) => {
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ExtractedSingleDraft | null>(null);
  const [showRawEditor, setShowRawEditor] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runExtraction = async (file: File) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLastFile(file);
    setError(null);
    setDraft(null);
    setShowRawEditor(false);
    setIsExtracting(true);

    try {
      const prepared = await prepareImageForUpload(file);
      setPhotoPreviewUrl(prepared.dataUrl);

      const response = await fetch('/api/extract-single-question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          base64Data: prepared.base64,
          mimeType: prepared.mimeType,
          existingSubject: question.subject,
          questionNumber,
          availableSubjects,
        }),
      });

      const rawText = await response.text();
      let payload: {
        ok?: boolean;
        error?: string;
        modelUsed?: string;
        unreadable?: boolean;
        unreadableReason?: string;
        question?: {
          subject?: string;
          questionText?: string;
          option1?: string;
          option2?: string;
          option3?: string;
          option4?: string;
          correctOption?: string;
          hasDiagram?: boolean;
          diagramBox?: number[];
          diagramCaption?: string;
        };
      } = {};

      try {
        payload = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(
          response.status === 413
            ? 'Image file is too large. Take a slightly smaller photo and retry.'
            : `Server returned an unexpected response (HTTP ${response.status}).`
        );
      }

      if (!response.ok) {
        throw new Error(payload.error || `Failed to read question (HTTP ${response.status}).`);
      }

      if (payload.unreadable) {
        throw new Error(
          payload.unreadableReason ||
            'Photo looks too blurry or dark. Retake close to the question in bright light.'
        );
      }

      const q = payload.question;
      if (!q || !q.questionText?.trim()) {
        throw new Error('Could not find a readable question in this photo. Try cropping closer to the question.');
      }

      let croppedDiagram: string | undefined;
      if (q.hasDiagram && Array.isArray(q.diagramBox) && q.diagramBox.length === 4) {
        croppedDiagram = await cropDiagramFromImage(prepared.dataUrl, q.diagramBox);
      }

      const detectedKey = normalizeNullableKey(q.correctOption);

      setDraft({
        subject: q.subject?.trim() || question.subject || 'Mathematics',
        text: sanitizeLatexFromScanner(q.questionText || ''),
        options: {
          '1': sanitizeLatexFromScanner(q.option1 || ''),
          '2': sanitizeLatexFromScanner(q.option2 || ''),
          '3': sanitizeLatexFromScanner(q.option3 || ''),
          '4': sanitizeLatexFromScanner(q.option4 || ''),
        },
        correctOption: detectedKey || question.correctOption,
        detectedKeyFromPaper: Boolean(detectedKey),
        diagramDataUrl: croppedDiagram ?? question.diagramDataUrl,
        diagramCaption: q.diagramCaption || question.diagramCaption,
        hasDiagramFlag: Boolean(q.hasDiagram || croppedDiagram),
        modelUsed: payload.modelUsed,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(
        err instanceof Error
          ? err.message
          : 'Could not re-read this question cleanly. Please retry.'
      );
    } finally {
      setIsExtracting(false);
    }
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please select a photo or image file (JPG, PNG, or WebP).');
      return;
    }
    void runExtraction(file);
  };

  const handleSaveReplace = () => {
    if (!draft) return;
    if (!draft.text.trim()) {
      setError('Question text cannot be empty.');
      return;
    }
    const updated: Question = {
      ...question,
      subject: draft.subject.trim() || question.subject,
      text: draft.text.trim(),
      options: {
        '1': draft.options['1'].trim() || question.options['1'],
        '2': draft.options['2'].trim() || question.options['2'],
        '3': draft.options['3'].trim() || question.options['3'],
        '4': draft.options['4'].trim() || question.options['4'],
      },
      correctOption: draft.correctOption,
      diagramDataUrl: draft.diagramDataUrl,
      diagramCaption: draft.diagramDataUrl ? draft.diagramCaption : undefined,
    };
    onReplaceQuestion(updated);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="regen-q-title"
    >
      <div className="w-full sm:max-w-4xl max-h-[94vh] bg-[#F6F8FB] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-white/80">
        {/* Sticky Header */}
        <div className="px-5 sm:px-6 py-4 bg-white/95 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="regen-q-title"
              className="font-display text-base sm:text-lg font-bold text-slate-950 truncate"
            >
              Scan / Regenerate Q{questionNumber} ({classLabel})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Snap a clear photo of just this question to re-convert fractions, exponents, subscripts &amp; angles into crisp LaTeX.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close regenerate dialog"
            className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5">
          {/* Camera / Gallery Picker Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="min-h-[52px] px-4 py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-sm shadow-blue-600/20 cursor-pointer transition-colors">
              <Camera className="w-4.5 h-4.5 shrink-0" />
              <span>{photoPreviewUrl ? 'Retake Photo with Camera' : 'Take Photo with Camera'}</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileSelected}
                disabled={isExtracting}
                className="sr-only"
              />
            </label>

            <label className="min-h-[52px] px-4 py-3 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors">
              <ImageIcon className="w-4.5 h-4.5 text-blue-600 shrink-0" />
              <span>Choose Image from Gallery</span>
              <input
                type="file"
                accept="image/*"
                onChange={handleFileSelected}
                disabled={isExtracting}
                className="sr-only"
              />
            </label>
          </div>

          {/* Extracting State */}
          {isExtracting && (
            <div className="glass-surface rounded-2xl p-6 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-7 h-7 text-blue-600 animate-spin" />
              <div>
                <p className="font-display text-sm sm:text-base font-semibold text-slate-950">
                  Reading Q{questionNumber} and converting math to LaTeX...
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Checking fractions, mixed fractions, exponents, subscripts, angles &amp; options 1–4.
                </p>
              </div>
              {photoPreviewUrl && (
                <img
                  src={photoPreviewUrl}
                  alt="Captured question"
                  className="max-h-36 w-auto object-contain rounded-xl border border-slate-200 bg-white p-1.5 mt-1"
                />
              )}
            </div>
          )}

          {/* Error State */}
          {error && !isExtracting && (
            <div
              role="alert"
              className="rounded-2xl bg-red-50 border border-red-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 text-sm text-red-900">
                <AlertTriangle className="w-4.5 h-4.5 text-red-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {lastFile && (
                <button
                  type="button"
                  onClick={() => void runExtraction(lastFile)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          {/* Before / After Comparison Preview */}
          {draft && !isExtracting && (
            <div className="space-y-4">
              {photoPreviewUrl && (
                <div className="rounded-2xl bg-white border border-slate-200/90 p-3 flex flex-col sm:flex-row sm:items-center gap-3">
                  <img
                    src={photoPreviewUrl}
                    alt="Scanned single question"
                    className="max-h-28 w-auto object-contain rounded-lg border border-slate-200 bg-slate-50 p-1"
                  />
                  <div className="text-xs text-slate-600 space-y-1 flex-1">
                    <p className="font-semibold text-slate-900">
                      Freshly converted Q{questionNumber} — review Before vs. After below
                    </p>
                    <p>
                      Verify fractions, exponents, subscripts, and all four options before tapping{' '}
                      <strong className="text-slate-900">Save / Replace</strong>. Other questions will not be touched.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRawEditor((prev) => !prev)}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{showRawEditor ? 'Hide LaTeX Editor' : 'Edit LaTeX / Text'}</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* BEFORE CARD */}
                <div className="rounded-2xl bg-white/85 border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Before (Current Q{questionNumber})
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">
                      Key: Opt {question.correctOption}
                    </span>
                  </div>
                  <div className="text-sm text-slate-800 leading-relaxed">
                    <MathText text={question.text} />
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 pt-2 border-t border-slate-100 text-xs text-slate-700">
                    {OPTION_KEYS.map((key) => (
                      <div
                        key={key}
                        className={`px-2.5 py-1.5 rounded-lg ${
                          question.correctOption === key
                            ? 'bg-slate-100 font-semibold text-slate-950'
                            : 'bg-slate-50/70'
                        }`}
                      >
                        <span className="font-mono mr-1.5">({key})</span>
                        <MathText text={question.options[key]} compact />
                      </div>
                    ))}
                  </div>
                </div>

                {/* AFTER CARD */}
                <div className="rounded-2xl bg-white border-2 border-blue-500/80 p-4 space-y-3 shadow-sm shadow-blue-600/10">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                      After (New Scan Preview)
                    </span>
                    <span className="text-[11px] font-mono font-semibold text-emerald-700">
                      {draft.detectedKeyFromPaper
                        ? `Key detected: Opt ${draft.correctOption}`
                        : `Keeping Key: Opt ${draft.correctOption}`}
                    </span>
                  </div>

                  <div className="text-sm sm:text-[15px] font-medium text-slate-950 leading-relaxed">
                    <MathText text={draft.text} />
                  </div>

                  {draft.diagramDataUrl && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-2 flex items-center justify-between gap-2">
                      <img
                        src={draft.diagramDataUrl}
                        alt={draft.diagramCaption || 'Question diagram'}
                        className="max-h-24 w-auto object-contain rounded-lg bg-white p-1 border border-slate-200"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((prev) =>
                            prev ? { ...prev, diagramDataUrl: undefined } : prev
                          )
                        }
                        className="text-xs font-medium text-red-600 hover:underline px-2 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-1.5 pt-2 border-t border-slate-100 text-xs sm:text-sm text-slate-900">
                    {OPTION_KEYS.map((key) => {
                      const isKey = draft.correctOption === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            setDraft((prev) =>
                              prev ? { ...prev, correctOption: key } : prev
                            )
                          }
                          className={`text-left px-2.5 py-2 rounded-xl border transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                            isKey
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-medium'
                              : 'bg-white border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="font-mono font-bold mr-1.5">({key})</span>
                            <MathText text={draft.options[key]} compact />
                          </span>
                          {isKey && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Optional Raw LaTeX / Text Fine-Tuning Editor */}
              {showRawEditor && (
                <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
                  <h3 className="font-display text-xs font-bold uppercase tracking-wider text-slate-600">
                    Edit Raw Text / LaTeX
                  </h3>
                  <textarea
                    rows={3}
                    value={draft.text}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, text: e.target.value } : prev))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs text-slate-950 focus:bg-white focus:outline-none focus:border-blue-600"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {OPTION_KEYS.map((key) => (
                      <div key={key} className="flex items-center gap-2">
                        <span className="w-7 h-7 rounded-lg bg-slate-100 font-mono text-xs font-bold text-slate-700 flex items-center justify-center shrink-0">
                          {key}
                        </span>
                        <input
                          type="text"
                          value={draft.options[key]}
                          onChange={(e) =>
                            setDraft((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    options: { ...prev.options, [key]: e.target.value },
                                  }
                                : prev
                            )
                          }
                          className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-xs text-slate-950 focus:bg-white focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Idle State (before photo captured) */}
          {!photoPreviewUrl && !isExtracting && !draft && (
            <div className="rounded-2xl bg-white/80 border border-dashed border-slate-300 p-5 space-y-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Currently saved Q{questionNumber}
              </p>
              <div className="text-sm text-slate-900">
                <MathText text={question.text} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-700 pt-1">
                {OPTION_KEYS.map((key) => (
                  <div key={key} className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/70">
                    <span className="font-mono font-semibold mr-1.5">({key})</span>
                    <MathText text={question.options[key]} compact />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-5 sm:px-6 py-4 bg-white border-t border-slate-200 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 shrink-0 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[46px] px-5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!draft || isExtracting}
            onClick={handleSaveReplace}
            className="w-full sm:w-auto min-h-[46px] px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-sm shadow-blue-600/20 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>Save / Replace Q{questionNumber}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
