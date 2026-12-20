import type { AppView } from '../components/TopBar';

export const ANALYTICS_PATH = '/analytics';
export const HOME_PATH = '/';

export type PageRoute = 'home' | 'analytics';

/**
 * Resolves a URL pathname into either the dedicated `/analytics` console
 * or the public homepage (`/`). Trailing slashes and casing are normalized.
 */
export function resolveRouteFromPathname(pathname: string): PageRoute {
  const cleaned = (pathname || '/').trim().replace(/\/+$/, '').toLowerCase() || '/';
  if (cleaned === ANALYTICS_PATH) {
    return 'analytics';
  }
  return 'home';
}

export function getDocumentTitleForRoute(route: PageRoute, activeView?: AppView): string {
  if (route === 'analytics') {
    return "Analytics — Junior's Hints";
  }
  if (activeView === 'dictionary') {
    return "Kamus EN ↔ IT — Junior's Hints";
  }
  if (activeView === 'code') {
    return "Kode Ekstensi — Junior's Hints";
  }
  if (activeView === 'install') {
    return "Cara Pasang — Junior's Hints";
  }
  return "Junior's Hints — Study Helper for Duolingo";
}
