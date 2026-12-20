import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { OPTION_KEYS, OptionKey, Question } from '../types';
import { hasMathSyntax, sanitizeLatexFromScanner } from '../utils/mathFormat';
import { MathText } from './MathText';

interface ScanPaperModalProps {
  availableSubjects: string[];
  defaultTimerSeconds: number;
  existingQuestionCount: number;
  hasGoogleSheetsConnected: boolean;
  onAddQuestions: (questions: Question[]) => Promise<void> | void;
  onClose: () => void;
}

type PageStatus = 'pending' | 'extracting' | 'done' | 'failed';

interface QueuedImage {
  id: string;
  file: File;
  previewUrl: string;
  status: PageStatus;
  error?: string;
  extractedCount: number;
  drafts: ExtractedDraft[];
}

interface ExtractedDraft {
  id: string;
  sourcePageId?: string;
  questionNumber: number;
  subject: string;
  text: string;
  options: Record<OptionKey, string>;
  correctOption: OptionKey | '';
  timeLimitSeconds: number;
  hasDiagram: boolean;
  diagramDataUrl?: string;
  diagramCaption?: string;
}

interface RawExtractedItem {
  questionNumber?: number;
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
}

type ModalStage = 'upload' | 'review';
type ReviewFilter = 'all' | 'unverified' | 'diagrams';

function inferSubjectByRange(qNum: number, rawSubject?: string, hint?: string): string {
  if (hint && hint !== 'Auto') return hint;
  const cleaned = (rawSubject || '').trim();
  if (cleaned) {
    const lower = cleaned.toLowerCase();
    if (lower.includes('math')) return 'Mathematics';
    if (lower.includes('phy')) return 'Physics';
    if (lower.includes('chem')) return 'Chemistry';
    if (lower !== 'general' && lower !== 'unknown' && lower !== 'science') {
      return cleaned;
    }
  }
  if (qNum >= 1 && qNum <= 20) return 'Mathematics';
  if (qNum >= 21 && qNum <= 40) return 'Physics';
  if (qNum >= 41 && qNum <= 60) return 'Chemistry';
  return 'Mathematics';
}

function normalizeNullableKey(val?: string): OptionKey | '' {
  const s = String(val || '').trim().toUpperCase();
  if (s === '1' || s === 'A') return '1';
  if (s === '2' || s === 'B') return '2';
  if (s === '3' || s === 'C') return '3';
  if (s === '4' || s === 'D') return '4';
  return '';
}

async function safeJsonResponse(response: Response): Promise<{
  ok?: boolean;
  error?: string;
  modelUsed?: string;
  unreadable?: boolean;
  unreadableReason?: string;
  questions?: RawExtractedItem[];
}> {
  const raw = await response.text();
  if (!raw.trim()) {
    return {
      error: `Empty response from server (HTTP ${response.status}). Please retry.`,
    };
  }
  try {
    return JSON.parse(raw);
  } catch {
    return {
      error:
        response.status === 413
          ? 'File is too large to upload in one request. Try smaller images or a compressed PDF.'
          : `Server returned an unexpected response (HTTP ${response.status}). Please retry.`,
    };
  }
}

/**
 * Compress & normalize image to high-clarity JPEG (max 1900px side) for crisp OCR & fast mobile upload
 */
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
          reject(new Error('Could not process image canvas.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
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

/**
 * Crop a Gemini normalized [ymin, xmin, ymax, xmax] (0..1000) box from an image dataUrl
 */
async function cropDiagramFromImage(
  sourceDataUrl: string,
  box: number[]
): Promise<string | undefined> {
  if (!Array.isArray(box) || box.length !== 4) return undefined;
  const [ymin, xmin, ymax, xmax] = box.map((n) => Math.max(0, Math.min(1000, Number(n) || 0)));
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
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch {
        resolve(undefined);
      }
    };
    img.onerror = () => resolve(undefined);
    img.src = sourceDataUrl;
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

export const ScanPaperModal: React.FC<ScanPaperModalProps> = ({
  availableSubjects,
  defaultTimerSeconds,
  existingQuestionCount,
  hasGoogleSheetsConnected,
  onAddQuestions,
  onClose,
}) => {
  const initialTimer = defaultTimerSeconds >= 10 ? defaultTimerSeconds : 90;

  const [stage, setStage] = useState<ModalStage>('upload');
  const [uploadMode, setUploadMode] = useState<'images' | 'pdf'>('images');
  const [queuedImages, setQueuedImages] = useState<QueuedImage[]>([]);
  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const [pdfStatus, setPdfStatus] = useState<PageStatus>('pending');
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfDrafts, setPdfDrafts] = useState<ExtractedDraft[]>([]);
  const [subjectHint, setSubjectHint] = useState<string>('Auto');

  // Batch processing state
  const [isExtracting, setIsExtracting] = useState(false);
  const [currentPageIndex, setCurrentPageIndex] = useState<number>(0);
  const [totalRunPages, setTotalRunPages] = useState<number>(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [bannerError, setBannerError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const cancelledRef = useRef<boolean>(false);

  // Review state
  const [drafts, setDrafts] = useState<ExtractedDraft[]>([]);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');
  const [savingToExam, setSavingToExam] = useState(false);
  const [unverifiedWarning, setUnverifiedWarning] = useState(false);

  // Cleanup object URLs on unmount
  const queuedImagesRef = useRef<QueuedImage[]>([]);
  queuedImagesRef.current = queuedImages;
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      queuedImagesRef.current.forEach((img) => URL.revokeObjectURL(img.previewUrl));
    };
  }, []);

  const subjectOptions = useMemo(() => {
    const base = new Set(['Mathematics', 'Physics', 'Chemistry']);
    availableSubjects.forEach((s) => {
      if (s.trim()) base.add(s.trim());
    });
    return Array.from(base);
  }, [availableSubjects]);

  const queueStats = useMemo(() => {
    let pending = 0;
    let done = 0;
    let failed = 0;
    let totalExtracted = 0;
    queuedImages.forEach((img) => {
      if (img.status === 'pending') pending++;
      else if (img.status === 'done') {
        done++;
        totalExtracted += img.drafts.length;
      } else if (img.status === 'failed') failed++;
    });
    return { pending, done, failed, totalExtracted };
  }, [queuedImages]);

  const unverifiedCount = useMemo(
    () => drafts.filter((d) => !d.correctOption).length,
    [drafts]
  );

  const diagramCount = useMemo(
    () => drafts.filter((d) => d.hasDiagram || Boolean(d.diagramDataUrl)).length,
    [drafts]
  );

  const filteredDrafts = useMemo(() => {
    if (reviewFilter === 'unverified') {
      return drafts.filter((d) => !d.correctOption);
    }
    if (reviewFilter === 'diagrams') {
      return drafts.filter((d) => d.hasDiagram || Boolean(d.diagramDataUrl));
    }
    return drafts;
  }, [drafts, reviewFilter]);

  const handleSelectImages = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setBannerError(null);
    setUploadMode('images');
    setSelectedPdf(null);
    setPdfStatus('pending');
    setPdfError(null);
    setPdfDrafts([]);

    const added: QueuedImage[] = files
      .filter((f) => f.type.startsWith('image/'))
      .map((file, idx) => ({
        id: `img-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        status: 'pending',
        extractedCount: 0,
        drafts: [],
      }));

    setQueuedImages((prev) => [...prev, ...added]);
    e.target.value = '';
  };

  const handleRemoveQueuedImage = (id: string) => {
    if (isExtracting) return;
    setQueuedImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  };

  const handleClearAllImages = () => {
    if (isExtracting) return;
    queuedImages.forEach((i) => URL.revokeObjectURL(i.previewUrl));
    setQueuedImages([]);
    setBannerError(null);
  };

  const handleSelectPdf = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBannerError(null);
    setPdfError(null);
    setPdfStatus('pending');
    setPdfDrafts([]);

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setBannerError('Please select a valid PDF (.pdf) question paper file.');
      e.target.value = '';
      return;
    }

    if (file.size > 24 * 1024 * 1024) {
      setBannerError(
        'This PDF is larger than 24 MB. Try a compressed PDF or upload individual page photos instead.'
      );
      e.target.value = '';
      return;
    }

    setUploadMode('pdf');
    setSelectedPdf(file);
    e.target.value = '';
  };

  /**
   * Extract a single queued image page cleanly and return its drafts (or throw a user-friendly error)
   */
  const extractSingleImagePage = async (
    page: QueuedImage,
    startQNo: number,
    signal: AbortSignal
  ): Promise<ExtractedDraft[]> => {
    const prepared = await prepareImageForUpload(page.file);

    const response = await fetch('/api/extract-paper', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        base64Data: prepared.base64,
        mimeType: prepared.mimeType,
        subjectHint,
        startQuestionNumber: startQNo,
        availableSubjects: subjectOptions,
      }),
    });

    const data = await safeJsonResponse(response);
    if (!response.ok) {
      throw new Error(data.error || `Extraction failed (HTTP ${response.status}).`);
    }

    if (data.unreadable) {
      throw new Error(
        data.unreadableReason ||
          'Photo looks too blurry or dark to read reliably. Retake in bright, even light.'
      );
    }

    const items: RawExtractedItem[] = Array.isArray(data.questions) ? data.questions : [];
    if (items.length === 0) {
      throw new Error('No multiple-choice questions were detected on this page.');
    }

    let runningQNo = startQNo;
    const pageDrafts: ExtractedDraft[] = [];

    for (let qIdx = 0; qIdx < items.length; qIdx++) {
      const raw = items[qIdx];
      const qNum =
        raw.questionNumber && raw.questionNumber > 0 ? raw.questionNumber : runningQNo;
      runningQNo = Math.max(runningQNo + 1, qNum + 1);

      let diagramDataUrl: string | undefined;
      if (raw.hasDiagram && Array.isArray(raw.diagramBox) && raw.diagramBox.length === 4) {
        diagramDataUrl = await cropDiagramFromImage(prepared.dataUrl, raw.diagramBox);
      }

      pageDrafts.push({
        id: `ext-${page.id}-${qIdx}-${Date.now()}`,
        sourcePageId: page.id,
        questionNumber: qNum,
        subject: inferSubjectByRange(qNum, raw.subject, subjectHint),
        text: sanitizeLatexFromScanner(String(raw.questionText || '')),
        options: {
          '1': sanitizeLatexFromScanner(String(raw.option1 || '')),
          '2': sanitizeLatexFromScanner(String(raw.option2 || '')),
          '3': sanitizeLatexFromScanner(String(raw.option3 || '')),
          '4': sanitizeLatexFromScanner(String(raw.option4 || '')),
        },
        correctOption: normalizeNullableKey(raw.correctOption),
        timeLimitSeconds: initialTimer,
        hasDiagram: Boolean(raw.hasDiagram || diagramDataUrl),
        diagramDataUrl,
        diagramCaption: raw.diagramCaption?.trim() || undefined,
      });
    }

    return pageDrafts;
  };

  /**
   * Run extraction for selected image pages (all pending/failed, or a specific subset like a single failed page)
   */
  const runImageBatchExtraction = async (targetPageIds?: string[]) => {
    if (isExtracting) return;
    setBannerError(null);
    setUnverifiedWarning(false);

    const pagesSnapshot = [...queuedImages];
    const targetIndices = pagesSnapshot
      .map((img, idx) => ({ img, idx }))
      .filter(({ img }) => {
        if (targetPageIds) return targetPageIds.includes(img.id);
        return img.status === 'pending' || img.status === 'failed';
      });

    if (targetIndices.length === 0) {
      // All pages already extracted — go directly to review!
      openReviewFromQueue(pagesSnapshot);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    cancelledRef.current = false;

    setIsExtracting(true);
    setTotalRunPages(targetIndices.length);
    setCurrentPageIndex(0);

    // Track latest snapshot locally so we can auto-advance cleanly after the loop
    const updatedPages = [...pagesSnapshot];
    let runningQuestionNo =
      existingQuestionCount +
      updatedPages.reduce((acc, p) => acc + p.drafts.length, 0) +
      1;
    let failedInRun = 0;

    try {
      for (let step = 0; step < targetIndices.length; step++) {
        if (cancelledRef.current) break;

        const { idx } = targetIndices[step];
        const page = updatedPages[idx];
        const pageNum = idx + 1;
        const totalPagesInQueue = updatedPages.length;

        setCurrentPageIndex(step + 1);
        setProgressLabel(
          targetIndices.length === totalPagesInQueue
            ? `Extracting page ${pageNum} of ${totalPagesInQueue}...`
            : `Extracting page ${pageNum} of ${totalPagesInQueue} (${step + 1}/${targetIndices.length})...`
        );

        // Mark this page extracting
        updatedPages[idx] = { ...page, status: 'extracting', error: undefined };
        setQueuedImages([...updatedPages]);

        try {
          const pageDrafts = await extractSingleImagePage(
            page,
            runningQuestionNo,
            controller.signal
          );

          const maxQ = pageDrafts.reduce(
            (m, d) => Math.max(m, d.questionNumber),
            runningQuestionNo
          );
          runningQuestionNo = maxQ + 1;

          updatedPages[idx] = {
            ...page,
            status: 'done',
            error: undefined,
            extractedCount: pageDrafts.length,
            drafts: pageDrafts,
          };
          setQueuedImages([...updatedPages]);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            updatedPages[idx] = { ...page, status: 'pending', error: undefined };
            setQueuedImages([...updatedPages]);
            break;
          }

          failedInRun++;
          const msg =
            err instanceof Error
              ? err.message
              : 'Could not read this page. Tap Retry to try again.';
          updatedPages[idx] = {
            ...page,
            status: 'failed',
            error: msg,
            extractedCount: 0,
            drafts: [],
          };
          setQueuedImages([...updatedPages]);
        }
      }
    } finally {
      abortRef.current = null;
      setIsExtracting(false);
      setProgressLabel('');
    }

    if (cancelledRef.current) {
      return;
    }

    const totalDoneDrafts = updatedPages.reduce((acc, p) => acc + p.drafts.length, 0);
    const totalFailedPages = updatedPages.filter((p) => p.status === 'failed').length;

    if (totalFailedPages === 0 && totalDoneDrafts > 0) {
      openReviewFromQueue(updatedPages);
    } else if (failedInRun > 0 && totalDoneDrafts === 0) {
      const firstErr = updatedPages.find((p) => p.status === 'failed')?.error;
      setBannerError(
        firstErr ||
          'Extraction could not complete. Check the page error below and tap Retry.'
      );
    }
  };

  /**
   * Run extraction for a selected PDF file
   */
  const runPdfExtraction = async () => {
    if (!selectedPdf || isExtracting) return;
    setBannerError(null);
    setPdfError(null);
    setUnverifiedWarning(false);

    const controller = new AbortController();
    abortRef.current = controller;
    cancelledRef.current = false;

    setIsExtracting(true);
    setPdfStatus('extracting');
    setTotalRunPages(1);
    setCurrentPageIndex(1);
    setProgressLabel(`Extracting "${selectedPdf.name}"...`);

    try {
      const base64Pdf = await readFileAsBase64(selectedPdf);

      const response = await fetch('/api/extract-paper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          base64Data: base64Pdf,
          mimeType: 'application/pdf',
          subjectHint,
          startQuestionNumber: existingQuestionCount + 1,
          availableSubjects: subjectOptions,
        }),
      });

      const data = await safeJsonResponse(response);
      if (!response.ok) {
        throw new Error(data.error || `Failed to extract PDF (HTTP ${response.status}).`);
      }

      if (data.unreadable) {
        throw new Error(
          data.unreadableReason ||
            'This PDF appears scanned at very low resolution. Try uploading clear page photos instead.'
        );
      }

      const items: RawExtractedItem[] = Array.isArray(data.questions) ? data.questions : [];
      if (items.length === 0) {
        throw new Error('No multiple-choice questions were detected in this PDF.');
      }

      let runningQuestionNo = existingQuestionCount + 1;
      const extracted: ExtractedDraft[] = items.map((raw, qIdx) => {
        const qNum =
          raw.questionNumber && raw.questionNumber > 0
            ? raw.questionNumber
            : runningQuestionNo;
        runningQuestionNo = Math.max(runningQuestionNo + 1, qNum + 1);

        return {
          id: `ext-pdf-${Date.now()}-${qIdx}`,
          questionNumber: qNum,
          subject: inferSubjectByRange(qNum, raw.subject, subjectHint),
          text: sanitizeLatexFromScanner(String(raw.questionText || '')),
          options: {
            '1': sanitizeLatexFromScanner(String(raw.option1 || '')),
            '2': sanitizeLatexFromScanner(String(raw.option2 || '')),
            '3': sanitizeLatexFromScanner(String(raw.option3 || '')),
            '4': sanitizeLatexFromScanner(String(raw.option4 || '')),
          },
          correctOption: normalizeNullableKey(raw.correctOption),
          timeLimitSeconds: initialTimer,
          hasDiagram: Boolean(raw.hasDiagram),
          diagramCaption: raw.diagramCaption?.trim() || undefined,
        };
      });

      setPdfStatus('done');
      setPdfDrafts(extracted);
      setDrafts((prev) => mergeDrafts(prev, extracted));
      setReviewFilter('all');
      setStage('review');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setPdfStatus('pending');
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not read PDF question paper. Tap Retry to try again.';
      setPdfStatus('failed');
      setPdfError(msg);
      setBannerError(msg);
    } finally {
      abortRef.current = null;
      setIsExtracting(false);
      setProgressLabel('');
    }
  };

  const mergeDrafts = (
    existing: ExtractedDraft[],
    incoming: ExtractedDraft[]
  ): ExtractedDraft[] => {
    const incomingPageIds = new Set(
      incoming.map((d) => d.sourcePageId).filter(Boolean) as string[]
    );
    const keptExisting = existing.filter(
      (d) => !d.sourcePageId || !incomingPageIds.has(d.sourcePageId)
    );
    return [...keptExisting, ...incoming];
  };

  const openReviewFromQueue = (pages: QueuedImage[] = queuedImages) => {
    const allFromPages = pages.flatMap((p) => p.drafts);
    if (allFromPages.length === 0 && drafts.length === 0) {
      setBannerError('No extracted questions yet. Extract at least one page first.');
      return;
    }
    setDrafts((prev) => mergeDrafts(prev, allFromPages));
    setReviewFilter('all');
    setStage('review');
  };

  const handleCancelExtraction = () => {
    cancelledRef.current = true;
    abortRef.current?.abort();
  };

  const handlePrimaryExtractClick = () => {
    if (uploadMode === 'pdf') {
      runPdfExtraction();
    } else {
      runImageBatchExtraction();
    }
  };

  // --- Review list editors ---
  const updateDraft = (id: string, patch: Partial<ExtractedDraft>) => {
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
    if (unverifiedWarning) setUnverifiedWarning(false);
  };

  const updateDraftOption = (id: string, key: OptionKey, value: string) => {
    setDrafts((prev) =>
      prev.map((d) =>
        d.id === id ? { ...d, options: { ...d.options, [key]: value } } : d
      )
    );
  };

  const handleUploadDiagramForDraft = async (
    id: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const prepared = await prepareImageForUpload(file);
      updateDraft(id, {
        hasDiagram: true,
        diagramDataUrl: prepared.dataUrl,
      });
    } catch {
      // ignore invalid image
    }
    e.target.value = '';
  };

  const handleDeleteDraft = (id: string) => {
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  };

  const handleAddBlankDraft = () => {
    const nextNum =
      drafts.length > 0
        ? drafts[drafts.length - 1].questionNumber + 1
        : existingQuestionCount + 1;
    setDrafts((prev) => [
      ...prev,
      {
        id: `manual-${Date.now()}`,
        questionNumber: nextNum,
        subject: inferSubjectByRange(nextNum, undefined, subjectHint),
        text: '',
        options: { '1': '', '2': '', '3': '', '4': '' },
        correctOption: '',
        timeLimitSeconds: initialTimer,
        hasDiagram: false,
      },
    ]);
    setReviewFilter('all');
  };

  const handleCommitAll = async (allowDefaultUnverified = false) => {
    const validDrafts = drafts.filter((d) => d.text.trim().length > 0);
    if (validDrafts.length === 0) {
      setBannerError('Add or edit at least one question with text before saving.');
      return;
    }

    const missingKeys = validDrafts.filter((d) => !d.correctOption);
    if (missingKeys.length > 0 && !allowDefaultUnverified) {
      setUnverifiedWarning(true);
      return;
    }

    const readyQuestions: Question[] = validDrafts.map((d, idx) => ({
      id: `scan-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      subject: d.subject.trim() || 'Mathematics',
      text: d.text.trim(),
      options: {
        '1': d.options['1'].trim() || '—',
        '2': d.options['2'].trim() || '—',
        '3': d.options['3'].trim() || '—',
        '4': d.options['4'].trim() || '—',
      },
      correctOption: d.correctOption || '1',
      timeLimitSeconds: Math.max(10, Math.min(3600, Number(d.timeLimitSeconds) || 90)),
      diagramDataUrl: d.diagramDataUrl,
      diagramCaption: d.diagramCaption,
    }));

    setSavingToExam(true);
    try {
      await onAddQuestions(readyQuestions);
      onClose();
    } finally {
      setSavingToExam(false);
    }
  };

  const progressFraction =
    totalRunPages > 0 ? Math.min(1, Math.max(0.06, currentPageIndex / totalRunPages)) : 0.1;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-paper-title"
    >
      <div className="w-full sm:max-w-3xl max-h-[94vh] bg-[#F7F9FC] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-white/80">
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-white/90 backdrop-blur-md border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <ScanLine className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2
                id="scan-paper-title"
                className="font-display text-base sm:text-lg font-bold text-slate-950 truncate"
              >
                {stage === 'review'
                  ? 'Review & Edit Extracted Questions'
                  : 'Scan / Upload Question Paper'}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {stage === 'review'
                  ? `${drafts.length} ${drafts.length === 1 ? 'question' : 'questions'} · ${diagramCount} ${diagramCount === 1 ? 'diagram flagged' : 'diagrams flagged'}`
                  : 'Extract printed math, science, tables, options 1–4, and diagrams'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              handleCancelExtraction();
              onClose();
            }}
            aria-label="Close scanner modal"
            className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* PINNED TOP UPLOAD ACTION BAR — Always visible even with 12+ pages queued */}
        {stage === 'upload' && (
          <div className="px-4 sm:px-6 py-3 bg-white/80 backdrop-blur-md border-b border-slate-200/80 shrink-0 space-y-2.5">
            <div className="grid grid-cols-3 gap-2">
              <label
                className={`min-h-[44px] px-2.5 sm:px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                  isExtracting
                    ? 'bg-slate-200 text-slate-400 pointer-events-none'
                    : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer shadow-xs'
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
                    : uploadMode === 'images' && queuedImages.length > 0
                    ? 'bg-blue-50/90 border-blue-400 text-blue-800 hover:bg-blue-100/80 cursor-pointer'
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
                    : uploadMode === 'pdf' && selectedPdf
                    ? 'bg-blue-50/90 border-blue-400 text-blue-800 hover:bg-blue-100/80 cursor-pointer'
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

            {/* Live Per-Page Progress Banner during extraction */}
            {isExtracting && (
              <div className="rounded-xl bg-blue-50/95 border border-blue-200/90 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                    <span className="text-xs sm:text-sm font-semibold text-blue-950 truncate tabular-nums">
                      {progressLabel || 'Extracting question paper...'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelExtraction}
                    className="min-h-[34px] px-3 py-1 rounded-lg bg-white hover:bg-red-50 border border-slate-200 hover:border-red-200 text-xs font-semibold text-slate-700 hover:text-red-700 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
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

                {uploadMode === 'images' && queuedImages.length > 1 && (
                  <div className="flex items-center justify-between text-[11px] text-blue-900/80 tabular-nums">
                    <span>
                      Completed: {queueStats.done} / {queuedImages.length} pages (
                      {queueStats.totalExtracted} questions)
                    </span>
                    {queueStats.failed > 0 && (
                      <span className="text-red-700 font-semibold">
                        {queueStats.failed} failed
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* STAGE 1: UPLOAD & BATCH QUEUE BODY */}
        {stage === 'upload' && (
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
            {bannerError && !isExtracting && (
              <div
                role="alert"
                className="rounded-2xl bg-red-50 border border-red-200 p-3.5 flex items-start justify-between gap-3 text-xs sm:text-sm text-red-800"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4.5 h-4.5 text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-semibold text-red-900">Extraction notice</p>
                    <p className="leading-relaxed break-words">{bannerError}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBannerError(null)}
                  aria-label="Dismiss error"
                  className="text-red-400 hover:text-red-700 p-1 shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Empty State Guidance when no files selected yet */}
            {uploadMode === 'images' && queuedImages.length === 0 && !selectedPdf && (
              <div className="rounded-2xl bg-white/85 border border-dashed border-slate-300 p-6 sm:p-8 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="space-y-1 max-w-md mx-auto">
                  <h3 className="font-display text-sm sm:text-base font-semibold text-slate-950">
                    Add question paper pages or a PDF above
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Capture pages with <strong className="text-slate-800">Camera</strong>, select multiple pages from{' '}
                    <strong className="text-slate-800">Gallery / Files</strong>, or choose a{' '}
                    <strong className="text-slate-800">PDF</strong>. Equations, fractions, tables, options 1–4, and diagrams are extracted automatically.
                  </p>
                </div>
              </div>
            )}

            {/* Queued Image Pages List (with per-page status & individual Retry button) */}
            {uploadMode === 'images' && queuedImages.length > 0 && (
              <div className="rounded-2xl bg-white/90 border border-slate-200/80 p-3.5 sm:p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs sm:text-sm font-semibold text-slate-900 tabular-nums">
                      Selected Pages ({queuedImages.length})
                    </span>
                    {queueStats.done > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-700 tabular-nums">
                        {queueStats.done} Done · {queueStats.totalExtracted} Qs
                      </span>
                    )}
                    {queueStats.failed > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700 tabular-nums">
                        {queueStats.failed} Failed
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {queueStats.failed > 0 && !isExtracting && (
                      <button
                        type="button"
                        onClick={() =>
                          runImageBatchExtraction(
                            queuedImages
                              .filter((p) => p.status === 'failed')
                              .map((p) => p.id)
                          )
                        }
                        className="min-h-[32px] px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-xs font-semibold text-red-700 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Retry Failed ({queueStats.failed})</span>
                      </button>
                    )}

                    {!isExtracting && (
                      <button
                        type="button"
                        onClick={handleClearAllImages}
                        className="text-xs font-medium text-slate-500 hover:text-red-600 cursor-pointer"
                      >
                        Clear All
                      </button>
                    )}
                  </div>
                </div>

                {/* Compact scrollable-friendly grid of pages */}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {queuedImages.map((img, idx) => (
                    <div
                      key={img.id}
                      className={`rounded-xl overflow-hidden border bg-white flex flex-col transition-colors ${
                        img.status === 'failed'
                          ? 'border-red-300 ring-1 ring-red-200'
                          : img.status === 'extracting'
                          ? 'border-blue-400 ring-1 ring-blue-200'
                          : img.status === 'done'
                          ? 'border-emerald-300'
                          : 'border-slate-200'
                      }`}
                    >
                      <div className="relative aspect-[4/3] bg-slate-100 overflow-hidden">
                        <img
                          src={img.previewUrl}
                          alt={`Page ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-slate-950/80 text-[10px] font-mono font-bold text-white tabular-nums">
                          Page {idx + 1}
                        </span>

                        {!isExtracting && (
                          <button
                            type="button"
                            onClick={() => handleRemoveQueuedImage(img.id)}
                            aria-label={`Remove page ${idx + 1}`}
                            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-slate-950/75 text-white flex items-center justify-center hover:bg-red-600 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {img.status === 'extracting' && (
                          <div className="absolute inset-0 bg-slate-950/40 flex items-center justify-center">
                            <Loader2 className="w-6 h-6 text-white animate-spin" />
                          </div>
                        )}
                      </div>

                      {/* Page Status Bar */}
                      <div className="p-2 flex flex-col gap-1.5 flex-1 justify-between bg-slate-50/60">
                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          {img.status === 'pending' && (
                            <span className="text-slate-500 font-medium">Ready</span>
                          )}
                          {img.status === 'extracting' && (
                            <span className="text-blue-700 font-semibold">Extracting...</span>
                          )}
                          {img.status === 'done' && (
                            <span className="text-emerald-700 font-semibold flex items-center gap-1 tabular-nums">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>{img.extractedCount} Qs</span>
                            </span>
                          )}
                          {img.status === 'failed' && (
                            <span className="text-red-700 font-semibold flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>Failed</span>
                            </span>
                          )}
                        </div>

                        {img.status === 'failed' && (
                          <>
                            {img.error && (
                              <p
                                className="text-[10px] leading-snug text-red-700 line-clamp-2"
                                title={img.error}
                              >
                                {img.error}
                              </p>
                            )}
                            <button
                              type="button"
                              disabled={isExtracting}
                              onClick={() => runImageBatchExtraction([img.id])}
                              className="w-full min-h-[30px] px-2 py-1 rounded-lg bg-white hover:bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700 flex items-center justify-center gap-1 disabled:opacity-45 cursor-pointer"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Retry Page</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Selected PDF Card (with inline status & Retry button) */}
            {uploadMode === 'pdf' && selectedPdf && (
              <div
                className={`rounded-2xl bg-white/95 border p-4 space-y-3 ${
                  pdfStatus === 'failed'
                    ? 'border-red-300'
                    : pdfStatus === 'done'
                    ? 'border-emerald-300'
                    : 'border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {selectedPdf.name}
                      </p>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        {(selectedPdf.size / (1024 * 1024)).toFixed(2)} MB · PDF Document
                        {pdfStatus === 'done' && ` · ${pdfDrafts.length} Qs extracted`}
                      </p>
                    </div>
                  </div>

                  {!isExtracting && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPdf(null);
                        setPdfStatus('pending');
                        setPdfError(null);
                        setPdfDrafts([]);
                      }}
                      className="min-h-[36px] min-w-[36px] rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600 flex items-center justify-center cursor-pointer"
                      aria-label="Remove PDF"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {pdfStatus === 'failed' && pdfError && (
                  <div className="rounded-xl bg-red-50 border border-red-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-red-800">
                    <span className="flex-1 min-w-[200px] leading-relaxed">{pdfError}</span>
                    <button
                      type="button"
                      disabled={isExtracting}
                      onClick={runPdfExtraction}
                      className="min-h-[34px] px-3 py-1 rounded-lg bg-white hover:bg-red-100 border border-red-200 text-xs font-semibold text-red-700 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry PDF</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Subject Detection Hint */}
            <div className="rounded-2xl bg-white/85 border border-slate-200/80 p-3.5 sm:p-4 space-y-2">
              <label
                htmlFor="scan-subject-hint"
                className="block text-xs font-semibold text-slate-800"
              >
                Subject Detection Mode
              </label>
              <select
                id="scan-subject-hint"
                value={subjectHint}
                disabled={isExtracting}
                onChange={(e) => setSubjectHint(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-blue-600 disabled:opacity-60"
              >
                <option value="Auto">
                  Auto-detect (1–20 Mathematics · 21–40 Physics · 41–60 Chemistry)
                </option>
                {subjectOptions.map((subj) => (
                  <option key={subj} value={subj}>
                    Force Subject: {subj}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* STAGE 2: REVIEW & EDIT EXTRACTED QUESTIONS */}
        {stage === 'review' && (
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
            {/* Quick Filter Tabs for Review */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setReviewFilter('all')}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                  reviewFilter === 'all'
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                All ({drafts.length})
              </button>

              <button
                type="button"
                onClick={() => setReviewFilter('unverified')}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                  reviewFilter === 'unverified'
                    ? 'bg-amber-600 border-amber-600 text-white'
                    : 'bg-white border-amber-200 text-amber-800 hover:bg-amber-50'
                }`}
              >
                Needs Key ({unverifiedCount})
              </button>

              <button
                type="button"
                onClick={() => setReviewFilter('diagrams')}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                  reviewFilter === 'diagrams'
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white border-blue-200 text-blue-800 hover:bg-blue-50'
                }`}
              >
                Flagged Diagrams ({diagramCount})
              </button>
            </div>

            {bannerError && (
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 text-xs sm:text-sm text-amber-900 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>{bannerError}</span>
              </div>
            )}

            {unverifiedCount > 0 && reviewFilter !== 'diagrams' && (
              <div className="rounded-2xl bg-blue-50/90 border border-blue-200/90 p-3.5 text-xs sm:text-sm text-blue-950">
                <strong className="font-semibold tabular-nums">{unverifiedCount}</strong>{' '}
                {unverifiedCount === 1 ? 'question has' : 'questions have'} no marked answer key on the paper. Tap{' '}
                <strong className="font-mono">1–4</strong> on each card to set the correct option.
              </div>
            )}

            {unverifiedWarning && (
              <div
                role="alert"
                className="rounded-2xl bg-amber-50 border border-amber-300 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-amber-950"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    {unverifiedCount}{' '}
                    {unverifiedCount === 1 ? 'question still needs' : 'questions still need'} an answer key. Select 1–4 below, or add with Option 1 as placeholder.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCommitAll(true)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Add Anyway (Key = 1)
                </button>
              </div>
            )}

            {filteredDrafts.length === 0 && (
              <div className="rounded-2xl bg-white/85 border border-slate-200 p-6 text-center text-sm text-slate-500">
                No questions match this filter.
              </div>
            )}

            {/* Editable Extracted Question Cards */}
            <div className="space-y-4">
              {filteredDrafts.map((item) => {
                const overallIndex = drafts.findIndex((d) => d.id === item.id);
                const lineCount = item.text.split('\n').length;
                const textareaRows = Math.min(7, Math.max(2, lineCount + (item.text.length > 130 ? 1 : 0)));

                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl bg-white/95 border p-4 sm:p-5 space-y-3.5 shadow-xs ${
                      item.hasDiagram && !item.diagramDataUrl
                        ? 'border-blue-300'
                        : !item.correctOption
                        ? 'border-amber-300/90'
                        : 'border-slate-200/90'
                    }`}
                  >
                    {/* Card Top Row: Number, Subject Dropdown, Timer, Diagram Flag, Delete */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-700 tabular-nums">
                          Q{item.questionNumber || overallIndex + 1}
                        </span>

                        <select
                          aria-label="Question subject"
                          value={item.subject}
                          onChange={(e) =>
                            updateDraft(item.id, { subject: e.target.value })
                          }
                          className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-blue-800 focus:outline-none focus:border-blue-600"
                        >
                          {subjectOptions.map((subj) => (
                            <option key={subj} value={subj}>
                              {subj}
                            </option>
                          ))}
                          {!subjectOptions.includes(item.subject) && (
                            <option value={item.subject}>{item.subject}</option>
                          )}
                        </select>

                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={10}
                            max={3600}
                            aria-label="Time limit in seconds"
                            value={item.timeLimitSeconds}
                            onChange={(e) =>
                              updateDraft(item.id, {
                                timeLimitSeconds: Number(e.target.value),
                              })
                            }
                            className="w-16 min-h-[36px] px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 font-mono text-xs text-slate-900 text-center focus:outline-none focus:border-blue-600 tabular-nums"
                          />
                          <span className="text-xs text-slate-500">sec</span>
                        </div>

                        {item.hasDiagram && (
                          <span className="px-2 py-1 rounded-lg bg-blue-50 border border-blue-200 text-[11px] font-semibold text-blue-800 flex items-center gap-1 whitespace-nowrap">
                            <ImageIcon className="w-3 h-3 shrink-0" />
                            <span>
                              {item.diagramDataUrl ? 'Diagram Attached' : 'Diagram Flagged'}
                            </span>
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDeleteDraft(item.id)}
                        aria-label="Delete extracted question"
                        className="min-h-[36px] min-w-[36px] rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Question Text (supports multi-line tables, fractions, equations) */}
                    <textarea
                      rows={textareaRows}
                      value={item.text}
                      placeholder="Question text..."
                      onChange={(e) => updateDraft(item.id, { text: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50/70 border border-slate-200 text-sm text-slate-950 whitespace-pre-wrap leading-relaxed focus:bg-white focus:outline-none focus:border-blue-600"
                    />
                    {hasMathSyntax(item.text) && (
                      <div className="rounded-xl bg-blue-50/55 border border-blue-200/70 px-3.5 py-2.5 text-sm text-slate-950">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-blue-700 mb-1">
                          Rendered Preview
                        </span>
                        <MathText text={item.text} />
                      </div>
                    )}

                    {/* Diagram Preview / Flagged Figure Callout */}
                    {item.hasDiagram || item.diagramDataUrl ? (
                      <div className="rounded-xl border border-blue-200/80 bg-blue-50/40 p-3 space-y-2.5">
                        {item.diagramDataUrl ? (
                          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                            <img
                              src={item.diagramDataUrl}
                              alt={item.diagramCaption || 'Cropped question diagram'}
                              className="max-h-40 w-auto object-contain rounded-lg border border-slate-200 bg-white p-1.5"
                            />
                            <div className="space-y-2 flex-1">
                              {item.diagramCaption && (
                                <p className="text-xs text-slate-700 font-medium">
                                  Figure: {item.diagramCaption}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <label className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 font-medium hover:bg-slate-50 cursor-pointer">
                                  Replace Figure
                                  <input
                                    type="file"
                                    accept="image/*"
                                    onChange={(e) => handleUploadDiagramForDraft(item.id, e)}
                                    className="sr-only"
                                  />
                                </label>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft(item.id, {
                                      diagramDataUrl: undefined,
                                      hasDiagram: false,
                                    })
                                  }
                                  className="px-3 py-1.5 rounded-lg text-red-600 hover:bg-red-50 font-medium cursor-pointer"
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-blue-950">
                            <div className="space-y-0.5 min-w-0 flex-1">
                              <p className="font-semibold">
                                Diagram / Figure flagged for review
                              </p>
                              <p className="text-blue-900/80">
                                {item.diagramCaption
                                  ? item.diagramCaption
                                  : 'This question references a figure or diagram. Attach a cropped image if needed.'}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <label className="px-3 py-1.5 rounded-lg bg-white border border-blue-300 font-semibold text-blue-700 hover:bg-blue-50 flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                                <ImagePlus className="w-3.5 h-3.5" />
                                <span>Attach Figure</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  onChange={(e) => handleUploadDiagramForDraft(item.id, e)}
                                  className="sr-only"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => updateDraft(item.id, { hasDiagram: false })}
                                className="px-2 py-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-white cursor-pointer"
                                title="Dismiss diagram flag"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div>
                        <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-blue-700 cursor-pointer">
                          <ImagePlus className="w-3.5 h-3.5" />
                          <span>Attach diagram / figure (optional)</span>
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => handleUploadDiagramForDraft(item.id, e)}
                            className="sr-only"
                          />
                        </label>
                      </div>
                    )}

                    {/* Options 1–4 */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {OPTION_KEYS.map((key) => (
                        <div key={key} className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="w-7 h-7 rounded-lg bg-slate-100 font-mono text-xs font-bold text-slate-700 flex items-center justify-center shrink-0">
                              {key}
                            </span>
                            <input
                              type="text"
                              value={item.options[key]}
                              placeholder={`Option ${key}`}
                              onChange={(e) =>
                                updateDraftOption(item.id, key, e.target.value)
                              }
                              className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-blue-600"
                            />
                          </div>
                          {hasMathSyntax(item.options[key]) && (
                            <div className="ml-9 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/70 text-xs sm:text-sm text-slate-900">
                              <MathText text={item.options[key]} compact />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Correct Option Key Selector */}
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`text-xs font-medium ${
                          item.correctOption ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {item.correctOption
                          ? `Correct Key: Option ${item.correctOption}`
                          : 'Answer key not marked — select 1–4'}
                      </span>

                      <div className="flex items-center gap-1.5">
                        {OPTION_KEYS.map((key) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => updateDraft(item.id, { correctOption: key })}
                            className={`min-w-[38px] min-h-[36px] rounded-lg font-mono text-xs font-bold border transition-colors cursor-pointer ${
                              item.correctOption === key
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {key}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleAddBlankDraft}
              className="w-full min-h-[46px] rounded-2xl border border-dashed border-slate-300 bg-white/70 hover:bg-white text-sm font-semibold text-slate-700 flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Missing Question</span>
            </button>
          </div>
        )}

        {/* Modal Footer */}
        <div className="px-4 sm:px-6 py-3.5 bg-white/95 backdrop-blur-md border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          {stage === 'upload' && (
            <>
              <button
                type="button"
                onClick={() => {
                  if (isExtracting) {
                    handleCancelExtraction();
                  } else {
                    onClose();
                  }
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                {isExtracting ? 'Stop Extraction' : 'Cancel'}
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {uploadMode === 'images' &&
                  queueStats.totalExtracted > 0 &&
                  !isExtracting && (
                    <button
                      type="button"
                      onClick={() => openReviewFromQueue()}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer tabular-nums"
                    >
                      <Check className="w-4 h-4" />
                      <span>Review Extracted ({queueStats.totalExtracted})</span>
                    </button>
                  )}

                <button
                  type="button"
                  disabled={
                    isExtracting ||
                    (uploadMode === 'images' && queuedImages.length === 0) ||
                    (uploadMode === 'pdf' && !selectedPdf)
                  }
                  onClick={handlePrimaryExtractClick}
                  className="min-h-[46px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-sm font-semibold flex items-center gap-2 shadow-sm shadow-blue-600/20 whitespace-nowrap cursor-pointer tabular-nums"
                >
                  {isExtracting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Extracting...</span>
                    </>
                  ) : (
                    <>
                      <ScanLine className="w-4 h-4" />
                      <span>
                        {uploadMode === 'pdf'
                          ? pdfStatus === 'failed'
                            ? 'Retry PDF'
                            : 'Extract from PDF'
                          : queuedImages.length === 0
                          ? 'Extract Questions'
                          : queueStats.pending + queueStats.failed === 0
                          ? `Review ${queueStats.totalExtracted} Questions`
                          : queueStats.done > 0
                          ? `Extract Remaining (${queueStats.pending + queueStats.failed})`
                          : `Extract from ${queuedImages.length} ${queuedImages.length === 1 ? 'Page' : 'Pages'}`}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}

          {stage === 'review' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setBannerError(null);
                  setUnverifiedWarning(false);
                  setStage('upload');
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-medium text-slate-700 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Scan More</span>
              </button>

              <button
                type="button"
                disabled={drafts.length === 0 || savingToExam}
                onClick={() => handleCommitAll(false)}
                className="min-h-[46px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer tabular-nums"
              >
                {savingToExam ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>
                      Add All to Exam ({drafts.length})
                      {hasGoogleSheetsConnected ? ' & Sync' : ''}
                    </span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
