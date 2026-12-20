import React, { useMemo } from 'react';
import katex from 'katex';
import { normalizeMathLatex, parseMathSegments } from '../utils/mathFormat';

interface MathTextProps {
  text: string;
  className?: string;
  compact?: boolean;
}

/**
 * Renders mixed plain text and LaTeX/math expressions using KaTeX.
 * Automatically renders both delimited math (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`)
 * and unwrapped legacy math strings (e.g., `2\frac{1}{5}`, `3^a = 9^b`, `P_1^{n_1}`).
 */
export const MathText: React.FC<MathTextProps> = ({
  text,
  className = '',
  compact = false,
}) => {
  const renderedParts = useMemo(() => {
    if (!text) return [];
    const segments = parseMathSegments(text);
    return segments.map((seg, idx) => {
      if (seg.type === 'text') {
        return { key: `t-${idx}`, isMath: false as const, display: false, content: seg.content };
      }

      const normalized = normalizeMathLatex(seg.content);
      let html = '';
      try {
        html = katex.renderToString(normalized, {
          displayMode: Boolean(seg.display),
          throwOnError: false,
          strict: 'ignore',
          trust: false,
          output: 'htmlAndMathml',
        });
      } catch {
        html = '';
      }

      return {
        key: `m-${idx}`,
        isMath: true as const,
        display: Boolean(seg.display),
        html,
        fallback: seg.content,
      };
    });
  }, [text]);

  if (!text) return null;

  const baseClass = compact ? 'math-content-compact' : 'math-content';

  return (
    <span className={`${baseClass} whitespace-pre-wrap ${className}`}>
      {renderedParts.map((part) => {
        if (!part.isMath) {
          return <React.Fragment key={part.key}>{part.content}</React.Fragment>;
        }
        if (!part.html) {
          return <React.Fragment key={part.key}>{part.fallback}</React.Fragment>;
        }
        if (part.display) {
          return (
            <span
              key={part.key}
              className="block my-1.5 overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: part.html }}
            />
          );
        }
        return (
          <span
            key={part.key}
            className="math-inline-wrap"
            dangerouslySetInnerHTML={{ __html: part.html }}
          />
        );
      })}
    </span>
  );
};
