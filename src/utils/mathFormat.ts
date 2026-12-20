export interface MathSegment {
  type: 'text' | 'math';
  content: string;
  display?: boolean;
}

const KNOWN_LATEX_CMD_RE =
  /\\(?:frac|dfrac|tfrac|sqrt|angle|triangle|times|div|cdot|pm|mp|dots|ldots|cdots|overline|underline|text|mathrm|mathbf|left|right|circ|degree|le|leq|ge|geq|ne|neq|approx|equiv|infty|pi|theta|alpha|beta|gamma|delta|lambda|mu|sigma|omega|Omega|perp|parallel|cong|sim|sum|prod|int|sin|cos|tan|cot|sec|csc|log|ln|lim|implies|iff|rightarrow|to|Rightarrow|quad|qquad|hspace|space|binom|dbinom|vec|hat|bar|tilde|big|Big|bigg|Bigg)\b/;

/**
 * Normalize common OCR Unicode symbols and raw quirks inside a KaTeX math expression.
 * Promotes top-level `\frac` to `\dfrac` so fractions render tall and textbook-sharp
 * while keeping nested exponent/subscript fractions compact.
 */
export function normalizeMathLatex(raw: string): string {
  let s = raw.trim();

  // Fix accidental double-escaped backslashes from JSON/OCR (e.g., \\frac -> \frac)
  s = s.replace(/\\\\(?=[a-zA-Z])/g, '\\');

  // Convert literal blanks inside math expressions to a clean horizontal rule blank
  s = s.replace(/_{3,}/g, '\\underline{\\hspace{2.2em}}');

  // Replace Unicode math symbols with crisp KaTeX commands
  s = s
    .replace(/∠/g, '\\angle ')
    .replace(/△/g, '\\triangle ')
    .replace(/Δ/g, '\\Delta ')
    .replace(/×/g, '\\times ')
    .replace(/÷/g, '\\div ')
    .replace(/·/g, '\\cdot ')
    .replace(/±/g, '\\pm ')
    .replace(/∓/g, '\\mp ')
    .replace(/≤/g, '\\le ')
    .replace(/≥/g, '\\ge ')
    .replace(/≠/g, '\\ne ')
    .replace(/≈/g, '\\approx ')
    .replace(/≡/g, '\\equiv ')
    .replace(/∞/g, '\\infty ')
    .replace(/°/g, '^\\circ')
    .replace(/π/g, '\\pi ')
    .replace(/θ/g, '\\theta ')
    .replace(/α/g, '\\alpha ')
    .replace(/β/g, '\\beta ')
    .replace(/γ/g, '\\gamma ')
    .replace(/δ/g, '\\delta ')
    .replace(/λ/g, '\\lambda ')
    .replace(/μ/g, '\\mu ')
    .replace(/σ/g, '\\sigma ')
    .replace(/Ω/g, '\\Omega ')
    .replace(/ω/g, '\\omega ')
    .replace(/⊥/g, '\\perp ')
    .replace(/∥/g, '\\parallel ')
    .replace(/≅/g, '\\cong ')
    .replace(/→/g, '\\rightarrow ')
    .replace(/⇒/g, '\\Rightarrow ')
    .replace(/…/g, '\\dots ')
    .replace(/\.\.\./g, '\\dots ');

  // Convert Unicode superscripts/subscripts into proper LaTeX scripts
  const supMap: Record<string, string> = {
    '⁰': '0',
    '¹': '1',
    '²': '2',
    '³': '3',
    '⁴': '4',
    '⁵': '5',
    '⁶': '6',
    '⁷': '7',
    '⁸': '8',
    '⁹': '9',
    '⁺': '+',
    '⁻': '-',
    'ⁿ': 'n',
  };
  const subMap: Record<string, string> = {
    '₀': '0',
    '₁': '1',
    '₂': '2',
    '₃': '3',
    '₄': '4',
    '₅': '5',
    '₆': '6',
    '₇': '7',
    '₈': '8',
    '₉': '9',
    '₊': '+',
    '₋': '-',
  };

  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿ]+/g, (m) => {
    const converted = [...m].map((ch) => supMap[ch] ?? ch).join('');
    return `^{${converted}}`;
  });
  s = s.replace(/[₀₁₂₃₄₅₆₇₈₉₊₋]+/g, (m) => {
    const converted = [...m].map((ch) => subMap[ch] ?? ch).join('');
    return `_{${converted}}`;
  });

  // Convert √(...) or √number/letter to \sqrt{...}
  s = s.replace(/√\s*\(([^()]+)\)/g, '\\sqrt{$1}');
  s = s.replace(/√\s*([a-zA-Z0-9]+)/g, '\\sqrt{$1}');

  // Clean stray spaces in angle/triangle notation like "\angle  AGH" -> "\angle AGH"
  s = s.replace(/\\angle\s{2,}/g, '\\angle ');
  s = s.replace(/\\triangle\s{2,}/g, '\\triangle ');

  // Promote top-level \frac to \dfrac so mixed & stacked fractions look full-size,
  // while keeping nested superscript/subscript fractions compact.
  s = promoteTopLevelFracs(s);

  return s.trim();
}

/**
 * Promote `\frac` to `\dfrac` ONLY when brace depth is 0 and we are not inside
 * a superscript/subscript group (e.g., keeps `^{-5/2}` or `^{\frac{1}{2}}` compact).
 */
function promoteTopLevelFracs(latex: string): string {
  let out = '';
  let i = 0;
  let braceDepth = 0;
  const scriptBraceDepths: number[] = [];

  while (i < latex.length) {
    const ch = latex[i];

    if ((ch === '^' || ch === '_') && latex[i + 1] === '{') {
      out += ch + '{';
      braceDepth += 1;
      scriptBraceDepths.push(braceDepth);
      i += 2;
      continue;
    }

    if (ch === '{') {
      braceDepth += 1;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '}') {
      if (
        scriptBraceDepths.length > 0 &&
        scriptBraceDepths[scriptBraceDepths.length - 1] === braceDepth
      ) {
        scriptBraceDepths.pop();
      }
      braceDepth = Math.max(0, braceDepth - 1);
      out += ch;
      i += 1;
      continue;
    }

    if (
      latex.startsWith('\\frac', i) &&
      !/[a-zA-Z]/.test(latex[i + 5] || '') &&
      scriptBraceDepths.length === 0
    ) {
      out += '\\dfrac';
      i += 5;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Advance index past a balanced `{...}` group starting at `start` (which must be `{`).
 * Returns index just after the closing `}`, or `s.length` if unbalanced.
 */
function skipBalancedBraces(s: string, start: number): number {
  if (s[start] !== '{') return start;
  let depth = 0;
  let i = start;
  while (i < s.length) {
    if (s[i] === '\\' && i + 1 < s.length) {
      i += 2;
      continue;
    }
    if (s[i] === '{') depth++;
    else if (s[i] === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return s.length;
}

/**
 * Advance index past a single raw LaTeX command and its brace arguments
 * (e.g., `\frac{a}{b}`, `\sqrt[3]{x}`, `\angle`, `\underline{\hspace{2em}}`).
 */
function readLatexCommandEnd(s: string, start: number): number {
  let i = start + 1;
  while (i < s.length && /[a-zA-Z]/.test(s[i])) i++;
  if (i === start + 1 && i < s.length) {
    return i + 1; // single escaped char
  }

  const cmd = s.slice(start, i);

  // Skip optional [bracket] arg for \sqrt
  if (cmd === '\\sqrt' && s[i] === '[') {
    const closeBracket = s.indexOf(']', i);
    if (closeBracket !== -1) i = closeBracket + 1;
  }

  // Known argument counts for common commands
  let argCount = 0;
  if (cmd === '\\frac' || cmd === '\\dfrac' || cmd === '\\tfrac' || cmd === '\\binom' || cmd === '\\dbinom') {
    argCount = 2;
  } else if (
    cmd === '\\sqrt' ||
    cmd === '\\overline' ||
    cmd === '\\underline' ||
    cmd === '\\text' ||
    cmd === '\\mathrm' ||
    cmd === '\\mathbf' ||
    cmd === '\\vec' ||
    cmd === '\\hat' ||
    cmd === '\\bar' ||
    cmd === '\\tilde' ||
    cmd === '\\hspace'
  ) {
    argCount = 1;
  }

  for (let a = 0; a < argCount; a++) {
    let j = i;
    while (j < s.length && s[j] === ' ') j++;
    if (s[j] === '{') {
      i = skipBalancedBraces(s, j);
    } else if (s[j] === '\\') {
      i = readLatexCommandEnd(s, j);
    } else if (j < s.length) {
      i = j + 1;
    }
  }

  return i;
}

/**
 * Checks whether a plain text chunk (outside explicit `$...$`) contains unwrapped LaTeX
 * or math expressions like `2\frac{1}{5}`, `3^a = 9^b`, `P_1^{n_1}`, `\angle AGH`, etc.
 */
function containsUnwrappedMath(text: string): boolean {
  if (KNOWN_LATEX_CMD_RE.test(text)) return true;
  if (/[a-zA-Z0-9\])}]+\s*\^\s*(?:\{[^{}]*\}|[+-]?[a-zA-Z0-9]+(?:\/[a-zA-Z0-9]+)?)/.test(text)) {
    return true;
  }
  if (/[a-zA-Z]\s*_\s*(?:\{[^{}]*\}|[a-zA-Z0-9])(?!_)/.test(text)) {
    return true;
  }
  if (/[∠△]\s*[A-Z]{1,4}\b/.test(text)) {
    return true;
  }
  return false;
}

/**
 * Splits a plain-text chunk (that has no explicit `$...$`) into alternating text and
 * auto-detected math segments so legacy/unwrapped formulas still render with KaTeX.
 */
function parseUnwrappedMathSegments(text: string): MathSegment[] {
  if (!containsUnwrappedMath(text)) {
    return text ? [{ type: 'text', content: text }] : [];
  }

  // If the entire short string is strictly a pure math expression (like an option: `2\frac{1}{5}` or `P_1^{n_1}`),
  // render the whole thing as a single crisp math segment.
  const trimmed = text.trim();
  const strippedCommands = trimmed
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/_{3,}/g, '');
  const hasProseWord = /\b[a-zA-Z]{2,}\b/.test(strippedCommands);
  if (!hasProseWord && trimmed.length <= 140 && !/[?:,]$/.test(trimmed)) {
    return [{ type: 'math', content: trimmed, display: false }];
  }

  // Otherwise, scan character-by-character and extract math runs (balanced braces + operators + scripts)
  const segments: MathSegment[] = [];
  let i = 0;
  let plainStart = 0;

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      segments.push({ type: 'text', content: text.slice(plainStart, end) });
    }
  };

  while (i < text.length) {
    // Detect start of a raw LaTeX command
    const isLatexCmd = text[i] === '\\' && /[a-zA-Z]/.test(text[i + 1] || '');
    // Detect start of an exponent/subscript token like `3^a`, `16^{-2}`, `P_1^{n_1}`, `(x+1)^2`
    const scriptStartMatch =
      !isLatexCmd &&
      /[a-zA-Z0-9(∠△]/.test(text[i]) &&
      isStartOfScriptToken(text, i);

    // Detect mixed fraction prefix like `2\frac{1}{5}` or `2 \frac{1}{5}` or `-3\frac{2}{7}`
    const mixedFracPrefix =
      !isLatexCmd &&
      !scriptStartMatch &&
      /[0-9]/.test(text[i]) &&
      /^-?[0-9]+\s*\\(?:d|t)?frac\b/.test(text.slice(i));

    // Detect Unicode geometry tokens like `∠AGH` or `△ABC`
    const unicodeGeomMatch =
      !isLatexCmd &&
      !scriptStartMatch &&
      !mixedFracPrefix &&
      /^[∠△]\s*[A-Z]{1,4}\b/.test(text.slice(i));

    if (isLatexCmd || scriptStartMatch || mixedFracPrefix || unicodeGeomMatch) {
      // Check if preceded by a unary minus directly attached (e.g., `-2\frac{1}{5}`)
      let start = i;
      if (start > plainStart && text[start - 1] === '-' && (start - 2 < plainStart || /[\s(,;:]/.test(text[start - 2]))) {
        start -= 1;
      }

      // Check for equation/expression continuation forward
      const end = scanMathRunEnd(text, start);
      const rawExpr = text.slice(start, end).trimEnd();
      const trimmedEnd = start + rawExpr.length;

      if (rawExpr.length > 0 && containsUnwrappedMath(rawExpr)) {
        flushPlain(start);
        segments.push({ type: 'math', content: rawExpr, display: false });
        i = trimmedEnd;
        plainStart = trimmedEnd;
        continue;
      }
    }

    i++;
  }

  flushPlain(text.length);
  return segments;
}

function isStartOfScriptToken(s: string, index: number): boolean {
  // Only trigger at a token boundary (not in the middle of a prose word)
  if (index > 0 && /[a-zA-Z0-9_]/.test(s[index - 1])) return false;

  const slice = s.slice(index);
  // Matches `3^a`, `16^{-2}`, `x^2`, `P_1`, `P_1^{n_1}`, `(a+b)^2`
  if (/^[a-zA-Z0-9]+\s*\^\s*(?:\{[^{}]*\}|[+-]?[a-zA-Z0-9]+(?:\/[a-zA-Z0-9]+)?)/.test(slice)) {
    return true;
  }
  // Subscript must NOT be a run of underscores (blank) or snake_case prose
  if (/^[A-Za-z][0-9]*_\s*(?:\{[^{}]*\}|[0-9a-zA-Z])(?![a-zA-Z_]{2,})/.test(slice)) {
    return true;
  }
  return false;
}

function scanMathRunEnd(s: string, start: number): number {
  let i = start;
  let parenDepth = 0;

  while (i < s.length) {
    const ch = s[i];

    // Hard prose terminators (outside parentheses)
    if (parenDepth === 0 && (ch === ',' || ch === ';' || ch === '?' || ch === '!' || ch === '\n')) {
      break;
    }

    // Period ends sentence unless followed by digit/dot (ellipsis or decimal)
    if (parenDepth === 0 && ch === '.' && !/[0-9.]/.test(s[i + 1] || '')) {
      break;
    }

    if (ch === '\\' && /[a-zA-Z]/.test(s[i + 1] || '')) {
      i = readLatexCommandEnd(s, i);
      continue;
    }

    if (ch === '{') {
      i = skipBalancedBraces(s, i);
      continue;
    }

    if (ch === '(') {
      parenDepth++;
      i++;
      continue;
    }

    if (ch === ')') {
      if (parenDepth === 0) break;
      parenDepth--;
      i++;
      continue;
    }

    if (ch === '^' || ch === '_') {
      if (ch === '_' && s.slice(i, i + 3) === '___') {
        // Keep trailing blank inside equation if we are right after '='
        i += 3;
        while (s[i] === '_') i++;
        continue;
      }
      i++;
      while (s[i] === ' ') i++;
      if (s[i] === '{') {
        i = skipBalancedBraces(s, i);
      } else if (s[i] === '\\') {
        i = readLatexCommandEnd(s, i);
      } else {
        if (s[i] === '+' || s[i] === '-') i++;
        while (i < s.length && /[a-zA-Z0-9/]/.test(s[i])) i++;
      }
      continue;
    }

    if (ch === ' ') {
      // Peek ahead after spaces: stay in math run ONLY if next token is a math operator,
      // another LaTeX command, a number/single-variable, or script token.
      let j = i;
      while (j < s.length && s[j] === ' ') j++;
      const rest = s.slice(j);

      if (
        !rest ||
        /^[=+\-*/×÷·±<>≤≥≠≈≡^_]|^\\(?:frac|dfrac|tfrac|sqrt|angle|triangle|times|div|cdot|pm|dots|ldots|cdots|le|leq|ge|geq|ne|neq|circ|text|mathrm|underline)\b/.test(
          rest
        ) ||
        /^[∠△]\s*[A-Z]{1,4}\b/.test(rest) ||
        /^_{3,}/.test(rest)
      ) {
        i = j;
        continue;
      }

      // Allow short value right after `=`, `+`, `-`, `×`, `÷`, `\angle`, `\triangle`, or inside parens
      const prev = s.slice(start, i).trimEnd();
      if (
        parenDepth > 0 ||
        /[=+\-×÷·±≤≥≠]$/.test(prev) ||
        /\\(?:angle|triangle|times|div|cdot|pm)$/.test(prev) ||
        /[∠△]$/.test(prev)
      ) {
        if (
          /^(?:\d+(?:\.\d+)?|[A-Za-z][0-9]*[_^]|[A-Za-z]{1,4}\b(?!\s+[a-z]{3,})|\()/.test(
            rest
          )
        ) {
          i = j;
          continue;
        }
      }

      break;
    }

    // Stop if we hit a plain English word (>=3 lowercase letters) outside braces/commands
    if (parenDepth === 0 && /^[a-z]{3,}\b/.test(s.slice(i))) {
      // Only allow short angle names/math words? No, stop cleanly before prose
      break;
    }

    i++;
  }

  return i;
}

/**
 * Main parser: splits any question or option string into alternating plain-text and KaTeX math segments.
 * Handles:
 *  - `$$...$$` display math
 *  - `\[...\]` display math
 *  - `\(...\)` inline math
 *  - `$...$` inline math (avoiding false positives on plain currency like "$50 and $60")
 *  - Unwrapped legacy LaTeX / math expressions (`2\frac{1}{5}`, `3^a = 9^b`, `P_1^{n_1}`, `\angle AGH`)
 */
export function parseMathSegments(input: string): MathSegment[] {
  if (!input) return [];

  // Normalize accidental double-backslashes right before known LaTeX commands
  const source = input.replace(/\\\\(?=(?:frac|dfrac|tfrac|sqrt|angle|triangle|times|div|cdot|pm|dots|ldots|cdots|underline|overline|text|mathrm|left|right|circ|le|ge|ne|pi|theta)\b)/g, '\\');

  const segments: MathSegment[] = [];
  let i = 0;
  let textStart = 0;

  const pushPlainChunk = (end: number) => {
    if (end <= textStart) return;
    const chunk = source.slice(textStart, end);
    segments.push(...parseUnwrappedMathSegments(chunk));
  };

  while (i < source.length) {
    // 1. Display math: $$...$$
    if (source[i] === '$' && source[i + 1] === '$') {
      const close = source.indexOf('$$', i + 2);
      if (close !== -1) {
        pushPlainChunk(i);
        const content = source.slice(i + 2, close).trim();
        if (content) {
          segments.push({ type: 'math', content, display: true });
        }
        i = close + 2;
        textStart = i;
        continue;
      }
    }

    // 2. Display math: \[...\]
    if (source[i] === '\\' && source[i + 1] === '[') {
      const close = source.indexOf('\\]', i + 2);
      if (close !== -1) {
        pushPlainChunk(i);
        const content = source.slice(i + 2, close).trim();
        if (content) {
          segments.push({ type: 'math', content, display: true });
        }
        i = close + 2;
        textStart = i;
        continue;
      }
    }

    // 3. Inline math: \(...\)
    if (source[i] === '\\' && source[i + 1] === '(') {
      const close = source.indexOf('\\)', i + 2);
      if (close !== -1) {
        pushPlainChunk(i);
        const content = source.slice(i + 2, close).trim();
        if (content) {
          segments.push({ type: 'math', content, display: false });
        }
        i = close + 2;
        textStart = i;
        continue;
      }
    }

    // 4. Inline math: $...$ (ignoring escaped \$)
    if (source[i] === '$' && source[i - 1] !== '\\') {
      let close = i + 1;
      while (close < source.length) {
        if (source[close] === '$' && source[close - 1] !== '\\') break;
        close++;
      }
      if (close < source.length && close > i + 1) {
        const inner = source.slice(i + 1, close);
        // Guard against matching across plain currency values like "Cost is $5 and tax is $2"
        const looksLikeCurrencyOnly = /^\d+(?:\.\d+)?\s+[a-zA-Z]{2,}/.test(inner);
        if (!looksLikeCurrencyOnly) {
          pushPlainChunk(i);
          segments.push({ type: 'math', content: inner.trim(), display: false });
          i = close + 1;
          textStart = i;
          continue;
        }
      }
    }

    i++;
  }

  pushPlainChunk(source.length);
  return segments;
}

/**
 * Quick check to know whether an input field contains math/LaTeX worth previewing.
 */
export function hasMathSyntax(text: string): boolean {
  if (!text) return false;
  if (/\$\$|\\\[|\\\(|\$[^$]+\$/.test(text)) return true;
  return containsUnwrappedMath(text);
}

/**
 * Clean scanner-returned text so broken double-escaped backslashes or stray unwrapped
 * `\frac{...}{...}` strings are normalized cleanly right after extraction.
 */
export function sanitizeLatexFromScanner(raw: string): string {
  if (!raw) return '';
  let s = raw.trim();

  // Fix accidental JSON double-escape before LaTeX commands
  s = s.replace(/\\\\(?=[a-zA-Z])/g, '\\');

  // If the string already contains balanced `$...$` delimiters and no raw \frac outside them, keep it.
  // Otherwise, parse segments and wrap any auto-detected unwrapped math runs in `$...$`.
  const segments = parseMathSegments(s);
  const rebuilt = segments
    .map((seg) => {
      if (seg.type === 'text') return seg.content;
      return seg.display ? `$$${seg.content}$$` : `$${seg.content}$`;
    })
    .join('');

  return rebuilt;
}
