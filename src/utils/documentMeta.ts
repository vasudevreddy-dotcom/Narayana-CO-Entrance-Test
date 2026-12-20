import { ClassLevel } from '../types';

export const BASE_APP_TITLE = 'Narayana CO Selection Test';

export function formatAppTitle(classLevel?: ClassLevel | null): string {
  return classLevel ? `${BASE_APP_TITLE} — ${classLevel}` : BASE_APP_TITLE;
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/**
 * Dynamically updates document.title, OpenGraph, Twitter, and PWA title tags
 * to match the currently selected class.
 */
export function syncDocumentMeta(classLevel?: ClassLevel | null): void {
  if (typeof document === 'undefined') return;
  const fullTitle = formatAppTitle(classLevel);
  document.title = fullTitle;
  upsertMeta('property', 'og:title', fullTitle);
  upsertMeta('name', 'twitter:title', fullTitle);
  upsertMeta('name', 'application-name', fullTitle);
  upsertMeta('name', 'apple-mobile-web-app-title', fullTitle);
}

/**
 * Returns the clean deployed origin (converting AI Studio dev preview `ais-dev-`
 * hostnames to the clean shareable `.run.app` origin when applicable).
 */
export function getCleanPublishedOrigin(): { origin: string; convertedFromPreview: boolean } {
  if (typeof window === 'undefined') {
    return { origin: '', convertedFromPreview: false };
  }

  const { protocol, hostname, port } = window.location;
  if (hostname.startsWith('ais-dev-') && hostname.endsWith('.run.app')) {
    const cleanHost = hostname.replace(/^ais-dev-/, 'ais-pre-');
    return { origin: `${protocol}//${cleanHost}`, convertedFromPreview: true };
  }

  const portPart = port ? `:${port}` : '';
  return { origin: `${protocol}//${hostname}${portPart}`, convertedFromPreview: false };
}

/**
 * Builds a clean student-only share link with optional class preselection
 * and optional Google Sheets Web App endpoint so every student device loads
 * the synced question paper automatically.
 */
export function buildCleanStudentUrl(
  classLevel?: ClassLevel | '',
  customBaseOrigin?: string,
  appsScriptUrl?: string
): { url: string; convertedFromPreview: boolean; includesSheetUrl: boolean } {
  const cleanInfo = getCleanPublishedOrigin();
  const baseRaw = (customBaseOrigin || '').trim();
  const base = (baseRaw || cleanInfo.origin).replace(/\/+$/, '');
  const params = new URLSearchParams();
  params.set('view', 'student');
  if (classLevel) {
    params.set('class', classLevel);
  }
  const sheetTrimmed = (appsScriptUrl || '').trim();
  const validSheetUrl =
    sheetTrimmed && /^https:\/\/script\.google\.com\//i.test(sheetTrimmed)
      ? sheetTrimmed
      : '';
  if (validSheetUrl) {
    params.set('sheet', validSheetUrl);
  }
  return {
    url: `${base}/?${params.toString()}`,
    convertedFromPreview: !baseRaw && cleanInfo.convertedFromPreview,
    includesSheetUrl: Boolean(validSheetUrl),
  };
}
