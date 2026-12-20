import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANALYTICS_PATH,
  HOME_PATH,
  getDocumentTitleForRoute,
  resolveRouteFromPathname,
} from './routes';

test('resolveRouteFromPathname separates /analytics cleanly from public homepage routes', () => {
  assert.equal(ANALYTICS_PATH, '/analytics');
  assert.equal(HOME_PATH, '/');

  assert.equal(resolveRouteFromPathname('/analytics'), 'analytics');
  assert.equal(resolveRouteFromPathname('/analytics/'), 'analytics');
  assert.equal(resolveRouteFromPathname('/ANALYTICS///'), 'analytics');

  assert.equal(resolveRouteFromPathname('/'), 'home');
  assert.equal(resolveRouteFromPathname(''), 'home');
  assert.equal(resolveRouteFromPathname('/unknown-path'), 'home');
});

test('getDocumentTitleForRoute returns accurate titles for /analytics and homepage tabs', () => {
  assert.equal(getDocumentTitleForRoute('analytics'), "Analytics — Junior's Hints");
  assert.equal(getDocumentTitleForRoute('home', 'simulator'), "Junior's Hints — Study Helper for Duolingo");
  assert.equal(getDocumentTitleForRoute('home', 'dictionary'), "Kamus EN ↔ IT — Junior's Hints");
  assert.equal(getDocumentTitleForRoute('home', 'code'), "Kode Ekstensi — Junior's Hints");
  assert.equal(getDocumentTitleForRoute('home', 'install'), "Cara Pasang — Junior's Hints");
});
