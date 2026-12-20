import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Active Gemini models with automatic fallback if any model returns 404 or is unavailable
const MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-2.5-pro',
] as const;

function getGeminiClient(): GoogleGenAI {
  const apiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ''
  ).trim();

  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw Object.assign(
      new Error(
        'Gemini API key is not configured. Please verify GEMINI_API_KEY in Settings > Secrets.'
      ),
      { httpStatus: 500, fatal: true }
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    unreadable: {
      type: Type.BOOLEAN,
      description:
        'True ONLY if the page is completely blank, severely blurred, pitch dark, or corrupted so no questions can be read at all.',
    },
    unreadableReason: {
      type: Type.STRING,
      description:
        'If unreadable is true, give a short, practical tip (e.g., "Photo is too blurry around the text—retake in bright, even lighting.").',
    },
    questions: {
      type: Type.ARRAY,
      description:
        'Ordered list of all multiple-choice questions found on this page or document, reading top-to-bottom (and left column before right column for two-column papers).',
      items: {
        type: Type.OBJECT,
        properties: {
          questionNumber: {
            type: Type.INTEGER,
            description:
              'The printed question number if visible (e.g., 1, 21, 45). Use 0 if unnumbered.',
          },
          subject: {
            type: Type.STRING,
            description:
              'Subject name: "Mathematics", "Physics", "Chemistry", or another explicitly printed section subject. When no section header is printed, infer by printed question number: 1-20 = Mathematics, 21-40 = Physics, 41-60 = Chemistry.',
          },
          questionText: {
            type: Type.STRING,
            description:
              'Complete question text with EVERY math expression, fraction, mixed fraction, exponent, subscript, root, angle, triangle, Greek letter, chemical formula, and blank wrapped in proper inline LaTeX delimiters $...$. Examples: "$3^a = 9^b = 27^c = 729$, then $\\frac{a \\times b}{c} = \\underline{\\hspace{2em}}$", "Find $\\frac{\\angle AGH + \\angle EFH - \\angle FHD}{2}$", "$\\frac{1}{(1^3 + 2^3 + 3^3 + \\dots + 10^3)^{-5/2}} = P_1^{n_1} \\cdot P_2^{n_2}$", "$\\frac{16^{-2} \\times 32^{-4}}{4^{-16}} \\times \\frac{16}{2^5} = 2^n$". NEVER emit raw unwrapped \\frac, ^, or _ outside $...$. Format Match-the-Following or tabular data cleanly across lines.',
          },
          option1: {
            type: Type.STRING,
            description:
              'Option 1 (or Option A) text with leading label removed. Wrap any fraction, mixed fraction, exponent, subscript, root, or math expression in $...$, e.g. "$2\\frac{1}{5}$", "$2\\frac{1}{15}$", "$2\\frac{2}{15}$", "$x^2 + 1$".',
          },
          option2: {
            type: Type.STRING,
            description:
              'Option 2 (or Option B) text with leading label removed. Wrap any math/fraction/mixed fraction/exponent/subscript in $...$.',
          },
          option3: {
            type: Type.STRING,
            description:
              'Option 3 (or Option C) text with leading label removed. Wrap any math/fraction/mixed fraction/exponent/subscript in $...$.',
          },
          option4: {
            type: Type.STRING,
            description:
              'Option 4 (or Option D) text with leading label removed. Wrap any math/fraction/mixed fraction/exponent/subscript in $...$.',
          },
          correctOption: {
            type: Type.STRING,
            description:
              'Return "1", "2", "3", or "4" ONLY if an answer key, tick mark, circle, or explicit answer indicator is printed/marked on the paper. Otherwise return "". Never guess.',
          },
          hasDiagram: {
            type: Type.BOOLEAN,
            description:
              'True if this question contains or references a printed geometric figure, circuit diagram, ray diagram, graph, chart, scientific illustration, or visual diagram.',
          },
          diagramBox: {
            type: Type.ARRAY,
            description:
              'If hasDiagram is true on an image page, return a tight bounding box [ymin, xmin, ymax, xmax] normalized to integers 0..1000 enclosing the figure/diagram. Return [] if no diagram.',
            items: {
              type: Type.INTEGER,
            },
          },
          diagramCaption: {
            type: Type.STRING,
            description:
              'Short description of the diagram/figure when hasDiagram is true (e.g., "Parallel lines with transversal", "Series electric circuit with bulb and cell").',
          },
        },
        required: [
          'questionNumber',
          'subject',
          'questionText',
          'option1',
          'option2',
          'option3',
          'option4',
          'correctOption',
          'hasDiagram',
        ],
      },
    },
  },
  required: ['unreadable', 'questions'],
};

const SINGLE_QUESTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    unreadable: {
      type: Type.BOOLEAN,
      description:
        'True ONLY if the photo is completely blank, pitch dark, or too blurred to read this question.',
    },
    unreadableReason: {
      type: Type.STRING,
      description: 'Short helpful tip if unreadable is true.',
    },
    subject: {
      type: Type.STRING,
      description:
        'Subject name ("Mathematics", "Physics", "Chemistry", or another explicitly visible subject).',
    },
    questionText: {
      type: Type.STRING,
      description:
        'Exact single question text with EVERY math expression, fraction, mixed fraction, exponent, subscript, root, angle (\\angle), triangle (\\triangle), degree (^\\circ), Greek letter, chemical formula, and blank wrapped cleanly inside $...$ LaTeX delimiters. NEVER emit unwrapped \\frac, ^, or _ outside $...$.',
    },
    option1: {
      type: Type.STRING,
      description:
        'Option 1 text (leading marker stripped). Wrap any math, fraction, mixed fraction (e.g., "$2\\frac{1}{5}$"), exponent, or subscript inside $...$.',
    },
    option2: {
      type: Type.STRING,
      description:
        'Option 2 text (leading marker stripped). Wrap any math, fraction, mixed fraction, exponent, or subscript inside $...$.',
    },
    option3: {
      type: Type.STRING,
      description:
        'Option 3 text (leading marker stripped). Wrap any math, fraction, mixed fraction, exponent, or subscript inside $...$.',
    },
    option4: {
      type: Type.STRING,
      description:
        'Option 4 text (leading marker stripped). Wrap any math, fraction, mixed fraction, exponent, or subscript inside $...$.',
    },
    correctOption: {
      type: Type.STRING,
      description:
        'Return "1", "2", "3", or "4" ONLY if explicitly marked/ticked/circled on the photo. Otherwise return "". Never guess.',
    },
    hasDiagram: {
      type: Type.BOOLEAN,
      description:
        'True if this question contains or references a printed figure, geometric diagram, circuit, graph, or illustration.',
    },
    diagramBox: {
      type: Type.ARRAY,
      description:
        'If hasDiagram is true, return tight bounding box [ymin, xmin, ymax, xmax] scaled 0..1000 enclosing the figure. Return [] if no diagram.',
      items: {
        type: Type.INTEGER,
      },
    },
    diagramCaption: {
      type: Type.STRING,
      description: 'Brief description of the diagram if hasDiagram is true.',
    },
  },
  required: [
    'unreadable',
    'subject',
    'questionText',
    'option1',
    'option2',
    'option3',
    'option4',
    'correctOption',
    'hasDiagram',
  ],
};

interface ClassifiedError {
  status: number;
  message: string;
  shouldFallback: boolean;
  shouldRetrySameModel: boolean;
}

function classifyGeminiError(err: unknown): ClassifiedError {
  const rawMessage = err instanceof Error ? err.message : String(err || 'Unknown Gemini error');
  const lower = rawMessage.toLowerCase();
  const errObj = err as { status?: number; code?: number; httpStatus?: number } | null;
  const status = Number(errObj?.status || errObj?.code || errObj?.httpStatus || 0);

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('gemini_api_key is not configured')
  ) {
    return {
      status: status === 403 ? 403 : 400,
      message:
        'Gemini API key is missing or invalid. Please check your API key in Settings > Secrets.',
      shouldFallback: false,
      shouldRetrySameModel: false,
    };
  }

  if (
    status === 404 ||
    lower.includes('not_found') ||
    lower.includes('is not found') ||
    lower.includes('not supported for generatecontent') ||
    lower.includes('models/') && lower.includes('404')
  ) {
    return {
      status: 404,
      message: rawMessage,
      shouldFallback: true,
      shouldRetrySameModel: false,
    };
  }

  if (
    status === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit')
  ) {
    return {
      status: 429,
      message:
        'Gemini API rate limit reached. Wait a moment and retry, or check your API quota in Settings > Secrets.',
      shouldFallback: true,
      shouldRetrySameModel: true,
    };
  }

  if (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('deadline') ||
    lower.includes('timeout') ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset')
  ) {
    return {
      status: 503,
      message: 'Temporary Gemini service hiccup while reading this page. Please retry.',
      shouldFallback: true,
      shouldRetrySameModel: true,
    };
  }

  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: rawMessage,
    shouldFallback: false,
    shouldRetrySameModel: false,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const COVER_EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    unreadable: {
      type: Type.BOOLEAN,
      description:
        'True ONLY if the page is completely blank, severely blurred, pitch dark, or illegible.',
    },
    unreadableReason: {
      type: Type.STRING,
      description: 'Short helpful tip if unreadable is true.',
    },
    examTitle: {
      type: Type.STRING,
      description:
        'Printed exam title if clearly visible (e.g., "6th to 7th CO-SELECTION TEST"). Return "" if not visible.',
    },
    durationMinutes: {
      type: Type.INTEGER,
      description:
        'Total exam duration converted to minutes if printed (e.g., "2 Hrs." -> 120, "1 Hr. 30 Mins." -> 90). Return 0 if not shown.',
    },
    questionCount: {
      type: Type.INTEGER,
      description:
        'Total number of questions if printed (e.g., 60). Return 0 if not shown.',
    },
    maxMarks: {
      type: Type.INTEGER,
      description: 'Maximum marks if printed (e.g., 240). Return 0 if not shown.',
    },
    markingFound: {
      type: Type.BOOLEAN,
      description:
        'True if positive/negative marking rules (e.g., +4 correct, -1 wrong) are explicitly printed.',
    },
    correctMarks: {
      type: Type.NUMBER,
      description: 'Marks awarded per correct answer if printed (e.g., 4). Use 0 if not shown.',
    },
    wrongMarks: {
      type: Type.NUMBER,
      description:
        'Marks deducted per wrong answer as a negative number if printed (e.g., -1 for 1 mark deducted). Use 0 if not shown.',
    },
    unattemptedMarks: {
      type: Type.NUMBER,
      description: 'Marks for unattempted questions if printed (usually 0).',
    },
    syllabus: {
      type: Type.ARRAY,
      description:
        'Subject-wise syllabus rows extracted from the syllabus box/table on the page.',
      items: {
        type: Type.OBJECT,
        properties: {
          subject: {
            type: Type.STRING,
            description: 'Subject name (e.g., "MATHEMATICS", "PHYSICS", "CHEMISTRY").',
          },
          topics: {
            type: Type.STRING,
            description: 'Full list of syllabus topics for this subject separated cleanly by semicolons.',
          },
        },
        required: ['subject', 'topics'],
      },
    },
    instructions: {
      type: Type.ARRAY,
      description:
        'Ordered list of printed exam instructions / rules (without leading numbers like "1)" or "2.").',
      items: {
        type: Type.STRING,
      },
    },
  },
  required: ['unreadable', 'syllabus', 'instructions'],
};

function parseModelJson<T = Record<string, unknown>>(rawText: string): T {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    throw new Error('Malformed JSON returned by model');
  }
}

async function generateWithFallback(
  ai: GoogleGenAI,
  mimeType: string,
  base64Data: string,
  prompt: string,
  responseSchema: Record<string, unknown> = EXTRACTION_SCHEMA
): Promise<{ text: string; modelUsed: string }> {
  let lastError: ClassifiedError = {
    status: 500,
    message: 'Unable to reach Gemini API.',
    shouldFallback: false,
    shouldRetrySameModel: false,
  };

  for (const model of MODEL_CANDIDATES) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: base64Data,
                },
              },
              { text: prompt },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema,
          },
        });

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          throw new Error(`Model ${model} returned an empty response.`);
        }

        return { text: rawText, modelUsed: model };
      } catch (err) {
        const classified = classifyGeminiError(err);
        lastError = classified;
        console.warn(
          `[extract-paper] Model "${model}" attempt ${attempt} failed (${classified.status}): ${classified.message}`
        );

        if (!classified.shouldFallback && !classified.shouldRetrySameModel) {
          throw Object.assign(new Error(classified.message), {
            httpStatus: classified.status,
          });
        }

        if (classified.shouldRetrySameModel && attempt < maxAttempts) {
          await sleep(650 * attempt);
          continue;
        }

        // Move to next fallback model
        break;
      }
    }
  }

  throw Object.assign(new Error(lastError.message), {
    httpStatus: lastError.status || 502,
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '40mb' }));

  app.post('/api/extract-paper', async (req: Request, res: Response) => {
    try {
      const {
        base64Data,
        mimeType,
        subjectHint,
        startQuestionNumber,
        availableSubjects,
      } = req.body as {
        base64Data?: string;
        mimeType?: string;
        subjectHint?: string;
        startQuestionNumber?: number;
        availableSubjects?: string[];
      };

      if (!base64Data || typeof base64Data !== 'string') {
        res.status(400).json({ error: 'Missing file data.' });
        return;
      }

      const allowedMime =
        typeof mimeType === 'string' &&
        (mimeType.startsWith('image/') || mimeType === 'application/pdf');
      if (!allowedMime) {
        res.status(400).json({
          error: 'Unsupported file type. Please upload an image (JPG/PNG/WebP) or PDF.',
        });
        return;
      }

      const ai = getGeminiClient();

      const subjectsList =
        Array.isArray(availableSubjects) && availableSubjects.length > 0
          ? availableSubjects.join(', ')
          : 'Mathematics, Physics, Chemistry';

      const subjectInstruction =
        subjectHint && subjectHint !== 'Auto'
          ? `Assign subject "${subjectHint}" to all extracted questions unless a different subject heading is explicitly printed.`
          : `Detect the subject for each question from printed section headings or topic (${subjectsList}). If no heading is visible, assign strictly by printed question number range: 1–20 -> Mathematics, 21–40 -> Physics, 41–60 -> Chemistry.`;

      const prompt = [
        'You are an expert academic OCR and exam-paper digitization engine for Indian school & competitive exams (such as Narayana CO Selection Test papers).',
        'Extract EVERY multiple-choice question visible on the uploaded page(s) in exact reading order (for two-column printed layouts, read left column top-to-bottom first, then right column top-to-bottom).',
        subjectInstruction,
        startQuestionNumber
          ? `If questions are unnumbered on this page, approximate sequence starting at question #${startQuestionNumber}.`
          : '',
        'STRICT KaTeX / LaTeX formatting rules (CRITICAL):',
        '- ALWAYS wrap EVERY mathematical expression, fraction, mixed fraction, equation, exponent, subscript, root, angle, triangle, degree, Greek symbol, and chemical formula in inline LaTeX delimiters `$...$`.',
        '- NEVER emit raw or unwrapped `\\frac`, `^`, `_`, `\\angle`, `\\triangle`, `\\times`, `\\div`, or `\\sqrt` outside `$...$`.',
        '- Mixed fractions MUST use standard stacked notation inside `$...$`, e.g.: `$2\\frac{1}{5}$`, `$2\\frac{1}{15}$`, `$2\\frac{2}{15}$` (NOT `2 1/5` or `2\\frac{1}{5}`).',
        '- Stacked algebraic fractions & equations: e.g. `$3^a = 9^b = 27^c = 729$, then $\\frac{a \\times b}{c} = \\underline{\\hspace{2em}}$`.',
        '- Angles & triangles: ALWAYS use `\\angle` and `\\triangle` inside `$...$`, e.g. `$\\frac{\\angle AGH + \\angle EFH - \\angle FHD}{2}$`, `$\\triangle ABC$`, `$60^\\circ$`.',
        '- Complex denominators, subscripts & fractional exponents: e.g. `$\\frac{1}{(1^3 + 2^3 + 3^3 + \\dots + 10^3)^{-5/2}} = P_1^{n_1} \\cdot P_2^{n_2}$` and `$\\frac{16^{-2} \\times 32^{-4}}{4^{-16}} \\times \\frac{16}{2^5} = 2^n$`.',
        '- Keep ordinary English sentences OUTSIDE `$...$`. Only wrap the math parts inside `$...$`.',
        '- Preserve printed tables and "Match the Following" (Column I / Column II or List-I / List-II) cleanly using readable multi-line rows so nothing is lost.',
        '- Extract the 4 choices into option1, option2, option3, option4. Map options labeled (1)/(2)/(3)/(4) or (A)/(B)/(C)/(D) cleanly in order, stripping leading markers like "1)", "(1)", "A)", "(a)".',
        '- Set correctOption ("1", "2", "3", or "4") ONLY when an answer key, tick mark, circle, or answer label is explicitly present on the paper. Otherwise set correctOption to "".',
        '- Flag ANY question that includes or refers to a printed diagram, geometric figure, circuit diagram, ray diagram, graph, or pictorial illustration with hasDiagram=true, a concise diagramCaption, and its tight bounding box diagramBox=[ymin, xmin, ymax, xmax] scaled 0..1000.',
        '- Set unreadable=true ONLY if the page is genuinely unreadable (blank, extreme motion blur, or illegible). If partial questions are readable, extract them instead of marking unreadable.',
      ]
        .filter(Boolean)
        .join('\n');

      const { text: rawText, modelUsed } = await generateWithFallback(
        ai,
        mimeType,
        base64Data,
        prompt
      );

      let parsed: {
        unreadable?: boolean;
        unreadableReason?: string;
        questions?: unknown[];
      };

      try {
        parsed = parseModelJson(rawText);
      } catch {
        res.status(502).json({
          error:
            'Could not structure questions cleanly from this page. Try retrying this page or uploading a sharper scan.',
        });
        return;
      }

      res.json({
        ok: true,
        modelUsed,
        unreadable: Boolean(parsed.unreadable),
        unreadableReason: parsed.unreadableReason || '',
        questions: Array.isArray(parsed.questions) ? parsed.questions : [],
      });
    } catch (err) {
      const httpStatus =
        Number((err as { httpStatus?: number } | null)?.httpStatus) || 500;
      const message =
        err instanceof Error
          ? err.message
          : 'Unexpected error while reading the question paper.';
      console.error('[extract-paper] Final Error:', message);
      res.status(httpStatus).json({ error: message });
    }
  });

  app.post('/api/extract-single-question', async (req: Request, res: Response) => {
    try {
      const {
        base64Data,
        mimeType,
        existingSubject,
        questionNumber,
        availableSubjects,
      } = req.body as {
        base64Data?: string;
        mimeType?: string;
        existingSubject?: string;
        questionNumber?: number;
        availableSubjects?: string[];
      };

      if (!base64Data || typeof base64Data !== 'string') {
        res.status(400).json({ error: 'Missing image data.' });
        return;
      }

      const allowedMime =
        typeof mimeType === 'string' &&
        (mimeType.startsWith('image/') || mimeType === 'application/pdf');
      if (!allowedMime) {
        res.status(400).json({
          error: 'Unsupported file type. Please take a photo or choose an image (JPG/PNG/WebP).',
        });
        return;
      }

      const ai = getGeminiClient();
      const subjectsList =
        Array.isArray(availableSubjects) && availableSubjects.length > 0
          ? availableSubjects.join(', ')
          : 'Mathematics, Physics, Chemistry';

      const prompt = [
        'You are an ultra-accurate academic math & science OCR engine re-reading ONE SINGLE photographed exam question for the Narayana CO Selection Test.',
        questionNumber ? `The teacher is replacing question #${questionNumber}.` : '',
        existingSubject
          ? `Expected subject is "${existingSubject}" (override only if a different subject heading is clearly printed). Available subjects: ${subjectsList}.`
          : `Detect subject from (${subjectsList}).`,
        'Read the ENTIRE single question carefully, double-checking every exponent, subscript, negative sign, numerator, denominator, mixed fraction, angle letter, and all 4 options (1–4).',
        'STRICT KaTeX / LaTeX rules (CRITICAL):',
        '- Wrap EVERY math expression, fraction, mixed fraction, exponent, subscript, root, angle, triangle, degree, Greek symbol, and chemical formula inside inline `$...$` delimiters.',
        '- NEVER emit raw unwrapped `\\frac`, `^`, `_`, `\\angle`, `\\triangle`, `\\times`, `\\div`, or `\\sqrt` outside `$...$`.',
        '- Mixed fractions: `$2\\frac{1}{5}$`, `$2\\frac{1}{15}$`, `$2\\frac{2}{15}$`.',
        '- Stacked algebraic equations & blanks: `$3^a = 9^b = 27^c = 729$, then $\\frac{a \\times b}{c} = \\underline{\\hspace{2em}}$`.',
        '- Angles & divided expressions: `$\\frac{\\angle AGH + \\angle EFH - \\angle FHD}{2}$`, `$\\triangle ABC$`, `$60^\\circ$`.',
        '- Complex denominators & subscripts: `$\\frac{1}{(1^3 + 2^3 + 3^3 + \\dots + 10^3)^{-5/2}} = P_1^{n_1} \\cdot P_2^{n_2}$`, `$\\frac{16^{-2} \\times 32^{-4}}{4^{-16}} \\times \\frac{16}{2^5} = 2^n$`.',
        '- Keep plain English words OUTSIDE `$...$`.',
        '- Strip leading option labels like "1)", "(1)", "A)", "(a)" from option1..option4.',
        '- Set correctOption ("1"-"4") ONLY if visibly marked/circled/ticked on the image; otherwise return "".',
        '- If the question contains a printed diagram/figure/circuit/graph, set hasDiagram=true, diagramCaption, and tight diagramBox=[ymin, xmin, ymax, xmax] scaled 0..1000.',
        '- Set unreadable=true ONLY if the photo is completely illegible or blank.',
      ]
        .filter(Boolean)
        .join('\n');

      const { text: rawText, modelUsed } = await generateWithFallback(
        ai,
        mimeType,
        base64Data,
        prompt,
        SINGLE_QUESTION_SCHEMA
      );

      let parsed: {
        unreadable?: boolean;
        unreadableReason?: string;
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

      try {
        parsed = parseModelJson(rawText);
      } catch {
        res.status(502).json({
          error: 'Could not structure this question cleanly. Try retaking a closer, brighter photo.',
        });
        return;
      }

      res.json({
        ok: true,
        modelUsed,
        unreadable: Boolean(parsed.unreadable),
        unreadableReason: parsed.unreadableReason || '',
        question: {
          subject: typeof parsed.subject === 'string' ? parsed.subject.trim() : '',
          questionText: typeof parsed.questionText === 'string' ? parsed.questionText.trim() : '',
          option1: typeof parsed.option1 === 'string' ? parsed.option1.trim() : '',
          option2: typeof parsed.option2 === 'string' ? parsed.option2.trim() : '',
          option3: typeof parsed.option3 === 'string' ? parsed.option3.trim() : '',
          option4: typeof parsed.option4 === 'string' ? parsed.option4.trim() : '',
          correctOption: typeof parsed.correctOption === 'string' ? parsed.correctOption.trim() : '',
          hasDiagram: Boolean(parsed.hasDiagram),
          diagramBox: Array.isArray(parsed.diagramBox) ? parsed.diagramBox : [],
          diagramCaption:
            typeof parsed.diagramCaption === 'string' ? parsed.diagramCaption.trim() : '',
        },
      });
    } catch (err) {
      const httpStatus =
        Number((err as { httpStatus?: number } | null)?.httpStatus) || 500;
      const message =
        err instanceof Error
          ? err.message
          : 'Unexpected error while re-reading this question.';
      console.error('[extract-single-question] Final Error:', message);
      res.status(httpStatus).json({ error: message });
    }
  });

  app.post('/api/extract-cover', async (req: Request, res: Response) => {
    try {
      const { base64Data, mimeType, classLabel } = req.body as {
        base64Data?: string;
        mimeType?: string;
        classLabel?: string;
      };

      if (!base64Data || typeof base64Data !== 'string') {
        res.status(400).json({ error: 'Missing file data.' });
        return;
      }

      const allowedMime =
        typeof mimeType === 'string' &&
        (mimeType.startsWith('image/') || mimeType === 'application/pdf');
      if (!allowedMime) {
        res.status(400).json({
          error: 'Unsupported file type. Please upload an image (JPG/PNG/WebP) or PDF.',
        });
        return;
      }

      const ai = getGeminiClient();

      const prompt = [
        'You are an expert academic document OCR engine for Indian school exam cover sheets, syllabus tables, and instructions pages (such as Narayana CO-Selection tests).',
        classLabel
          ? `The teacher is scanning cover/syllabus/instructions material for class "${classLabel}".`
          : '',
        'Carefully extract:',
        '1. Exam Title (if printed, e.g., "6th to 7th CO-SELECTION TEST").',
        '2. Duration in minutes (convert hours to minutes, e.g., "2 Hrs." -> 120), Total Questions count, and Max. Marks if printed.',
        '3. Marking Scheme if printed (correct marks, negative wrong marks like -1, unattempted marks like 0).',
        '4. Syllabus rows: extract every subject heading (e.g., MATHEMATICS, PHYSICS, CHEMISTRY) and its complete list of topics cleanly separated by semicolons.',
        '5. Important Instructions: extract every printed instruction rule in order, stripping leading numbering like "1)" or "2.".',
        'If only a syllabus table OR only an instructions block is visible on this page, populate what is visible and leave the other array empty [].',
        'Set unreadable=true ONLY if the page is completely illegible or blank.',
      ]
        .filter(Boolean)
        .join('\n');

      const { text: rawText, modelUsed } = await generateWithFallback(
        ai,
        mimeType,
        base64Data,
        prompt,
        COVER_EXTRACTION_SCHEMA
      );

      let parsed: {
        unreadable?: boolean;
        unreadableReason?: string;
        examTitle?: string;
        durationMinutes?: number;
        questionCount?: number;
        maxMarks?: number;
        markingFound?: boolean;
        correctMarks?: number;
        wrongMarks?: number;
        unattemptedMarks?: number;
        syllabus?: Array<{ subject?: string; topics?: string }>;
        instructions?: string[];
      };

      try {
        parsed = parseModelJson(rawText);
      } catch {
        res.status(502).json({
          error:
            'Could not structure syllabus or instructions cleanly from this scan. Please retry with a clearer image.',
        });
        return;
      }

      res.json({
        ok: true,
        modelUsed,
        unreadable: Boolean(parsed.unreadable),
        unreadableReason: parsed.unreadableReason || '',
        examTitle: typeof parsed.examTitle === 'string' ? parsed.examTitle.trim() : '',
        durationMinutes: Number(parsed.durationMinutes) || 0,
        questionCount: Number(parsed.questionCount) || 0,
        maxMarks: Number(parsed.maxMarks) || 0,
        markingFound: Boolean(parsed.markingFound),
        correctMarks: Number(parsed.correctMarks) || 0,
        wrongMarks: Number(parsed.wrongMarks) || 0,
        unattemptedMarks: Number(parsed.unattemptedMarks) || 0,
        syllabus: Array.isArray(parsed.syllabus) ? parsed.syllabus : [],
        instructions: Array.isArray(parsed.instructions) ? parsed.instructions : [],
      });
    } catch (err) {
      const httpStatus =
        Number((err as { httpStatus?: number } | null)?.httpStatus) || 500;
      const message =
        err instanceof Error
          ? err.message
          : 'Unexpected error while reading the cover/syllabus page.';
      console.error('[extract-cover] Final Error:', message);
      res.status(httpStatus).json({ error: message });
    }
  });

  // Always return JSON for Express payload/JSON middleware errors on /api routes
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api/')) {
      const typedErr = err as { type?: string; status?: number; message?: string };
      if (typedErr?.type === 'entity.too.large' || typedErr?.status === 413) {
        res.status(413).json({
          error:
            'This file is too large to process in one request. Try uploading a smaller PDF or individual page images.',
        });
        return;
      }
      res.status(typedErr?.status || 500).json({
        error: typedErr?.message || 'Unexpected server error while handling request.',
      });
      return;
    }
    next(err);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('App build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
