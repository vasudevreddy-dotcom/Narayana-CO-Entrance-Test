import React, { useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { CODE_GS_TEMPLATE } from '../data/defaultQuestions';

interface AppsScriptModalProps {
  onClose: () => void;
}

export const AppsScriptModal: React.FC<AppsScriptModalProps> = ({ onClose }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(CODE_GS_TEMPLATE);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      const el = document.createElement('textarea');
      el.value = CODE_GS_TEMPLATE;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([CODE_GS_TEMPLATE], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Code.gs';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="apps-script-guide-title"
    >
      <div className="w-full sm:max-w-3xl max-h-[92vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2
              id="apps-script-guide-title"
              className="font-display text-lg font-bold text-slate-950"
            >
              Google Sheets Setup Guide (Code.gs)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Syncs CoverConfig, Questions (1–4 options), and student Results automatically
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup guide"
            className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
          <ol className="space-y-2.5 text-sm text-slate-700 list-decimal list-inside">
            <li>
              Open your Google Sheet and click{' '}
              <strong className="font-semibold text-slate-900">
                Extensions → Apps Script
              </strong>
              .
            </li>
            <li>
              Replace the editor content in{' '}
              <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">Code.gs</code>{' '}
              with the script below and click{' '}
              <strong className="font-semibold text-slate-900">Save</strong>.
            </li>
            <li>
              Click{' '}
              <strong className="font-semibold text-slate-900">
                Deploy → New deployment → Type: Web app
              </strong>
              . Set <em>Execute as</em> to <strong className="text-slate-900">Me</strong> and{' '}
              <em>Who has access</em> to <strong className="text-slate-900">Anyone</strong>, then deploy.
            </li>
            <li>
              Paste the Web App URL (<code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">.../exec</code>) into the Google Sheets tab in the Teacher/Admin panel. First sync automatically creates the{' '}
              <strong className="text-slate-900">CoverConfig</strong>,{' '}
              <strong className="text-slate-900">Questions</strong>, and{' '}
              <strong className="text-slate-900">Results</strong> tabs with headers.
            </li>
          </ol>

          <div className="rounded-2xl border border-slate-200 overflow-hidden bg-slate-950">
            <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-slate-300">Code.gs</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownload}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Script</span>
                    </>
                  )}
                </button>
              </div>
            </div>
            <pre className="p-4 text-xs font-mono text-slate-100 overflow-x-auto max-h-[340px] leading-relaxed">
              <code>{CODE_GS_TEMPLATE}</code>
            </pre>
          </div>
        </div>

        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
