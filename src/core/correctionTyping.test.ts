import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { getExtensionSourceFiles } from './extensionGenerator';
import { sanitizeCompactLogRecord } from './logSyncPayload';
import { extractMissingBlankParts, alignWordBankToTiles } from './solverEngine';

const EXTENSION_FILES = new Map(
  getExtensionSourceFiles('https://juniors-hints.test').map((f) => [f.path, f.content])
);
const DICT_JS = EXTENSION_FILES.get('dictionary.js') || '';
const CONTENT_JS = EXTENSION_FILES.get('content.js') || '';
const BG_JS = EXTENSION_FILES.get('background.js') || '';
const FEEDBACK_MODAL_HTML = EXTENSION_FILES.get('feedback-modal.html') || '';
const FEEDBACK_MODAL_JS = EXTENSION_FILES.get('feedback-modal.js') || '';
const FEEDBACK_MODAL_CSS = EXTENSION_FILES.get('feedback-modal.css') || '';
const MANIFEST_JSON = JSON.parse(EXTENSION_FILES.get('manifest.json') || '{}');

// ============================================================================
// Lightweight Faithful DOM + Shadow DOM + Event Propagation Harness
// Simulates real browser Shadow DOM innerHTML focus-loss & event retargeting so
// ANY regression in manual correction or Bug Report typing fails immediately.
// ============================================================================

interface ListenerEntry {
  fn: (ev: MockEvent) => void;
  capture: boolean;
}

class MockEvent {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  composed: boolean;
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  button: number;
  clientX: number;
  clientY: number;
  target: MockNode | null = null;
  currentTarget: MockNode | null = null;
  defaultPrevented = false;
  _stopped = false;
  _path: MockNode[] = [];

  constructor(
    type: string,
    init: Partial<{
      bubbles: boolean;
      cancelable: boolean;
      composed: boolean;
      key: string;
      ctrlKey: boolean;
      metaKey: boolean;
      shiftKey: boolean;
      button: number;
      clientX: number;
      clientY: number;
    }> = {}
  ) {
    this.type = type;
    this.bubbles = init.bubbles ?? true;
    this.cancelable = init.cancelable ?? true;
    this.composed = init.composed ?? true;
    this.key = init.key ?? '';
    this.ctrlKey = Boolean(init.ctrlKey);
    this.metaKey = Boolean(init.metaKey);
    this.shiftKey = Boolean(init.shiftKey);
    this.button = init.button ?? 0;
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
  }

  stopPropagation() {
    this._stopped = true;
  }

  stopImmediatePropagation() {
    this._stopped = true;
  }

  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }

  composedPath() {
    return [...this._path];
  }
}

class MockClassList {
  private set = new Set<string>();
  constructor(private el: MockElement) {}
  syncFromAttr(val: string) {
    this.set = new Set(String(val || '').split(/\s+/).filter(Boolean));
  }
  add(...tokens: string[]) {
    tokens.forEach((t) => t && this.set.add(t));
    this.el._attrs.set('class', [...this.set].join(' '));
  }
  remove(...tokens: string[]) {
    tokens.forEach((t) => this.set.delete(t));
    this.el._attrs.set('class', [...this.set].join(' '));
  }
  contains(token: string) {
    return this.set.has(token);
  }
  toggle(token: string, force?: boolean) {
    const shouldAdd = typeof force === 'boolean' ? force : !this.set.has(token);
    if (shouldAdd) this.set.add(token);
    else this.set.delete(token);
    this.el._attrs.set('class', [...this.set].join(' '));
    return shouldAdd;
  }
}

class MockNode {
  static ELEMENT_NODE = 1;
  static TEXT_NODE = 3;
  static DOCUMENT_NODE = 9;
  static DOCUMENT_FRAGMENT_NODE = 11;
  static DOCUMENT_POSITION_DISCONNECTED = 1;
  static DOCUMENT_POSITION_PRECEDING = 2;
  static DOCUMENT_POSITION_FOLLOWING = 4;
  static DOCUMENT_POSITION_CONTAINS = 8;
  static DOCUMENT_POSITION_CONTAINED_BY = 16;

  nodeType = 0;
  parentNode: MockNode | null = null;
  childNodes: MockNode[] = [];
  _listeners = new Map<string, ListenerEntry[]>();
  ownerDocument: MockDocument | null = null;

  get parentElement(): MockElement | null {
    return this.parentNode instanceof MockElement ? this.parentNode : null;
  }

  get children(): MockElement[] {
    return this.childNodes.filter((c): c is MockElement => c instanceof MockElement);
  }

  get isConnected(): boolean {
    let cur: MockNode | null = this;
    while (cur) {
      if (cur === this.ownerDocument) return true;
      if (cur instanceof MockShadowRoot) {
        cur = cur.host;
        continue;
      }
      cur = cur.parentNode;
    }
    return false;
  }

  appendChild<T extends MockNode>(child: T): T {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    child.ownerDocument = this.ownerDocument;
    this.childNodes.push(child);
    return child;
  }

  removeChild<T extends MockNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
      this._clearFocusIfSubtree(child);
    }
    return child;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  insertAdjacentElement(position: string, el: MockElement): MockElement {
    if (position === 'afterend' && this.parentNode) {
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx !== -1) {
        if (el.parentNode) el.parentNode.removeChild(el);
        el.parentNode = this.parentNode;
        el.ownerDocument = this.ownerDocument;
        this.parentNode.childNodes.splice(idx + 1, 0, el);
      }
    }
    return el;
  }

  contains(other: MockNode | null): boolean {
    let cur: MockNode | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  compareDocumentPosition(other: MockNode): number {
    if (this === other) return 0;
    if (this.contains(other)) return 16 | 4; // DOCUMENT_POSITION_CONTAINED_BY | FOLLOWING
    if (other.contains(this)) return 8 | 2; // DOCUMENT_POSITION_CONTAINS | PRECEDING
    const root = this.getRootNode();
    const order: MockNode[] = [];
    const walk = (n: MockNode) => {
      order.push(n);
      for (const c of n.childNodes) walk(c);
    };
    walk(root);
    const i1 = order.indexOf(this);
    const i2 = order.indexOf(other);
    if (i1 === -1 || i2 === -1) return 1; // DISCONNECTED
    return i1 < i2 ? 4 : 2;
  }

  getRootNode(): MockNode {
    let cur: MockNode = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur;
  }

  _clearFocusIfSubtree(removed: MockNode) {
    const root = this.getRootNode();
    if (root instanceof MockShadowRoot && root.activeElement && removed.contains(root.activeElement)) {
      root.activeElement = null;
    }
    if (this.ownerDocument && this.ownerDocument.activeElement && removed.contains(this.ownerDocument.activeElement)) {
      this.ownerDocument.activeElement = null;
    }
  }

  addEventListener(type: string, fn: (ev: MockEvent) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
    const list = this._listeners.get(type) || [];
    list.push({ fn, capture });
    this._listeners.set(type, list);
  }

  removeEventListener(type: string, fn: (ev: MockEvent) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
    const list = this._listeners.get(type);
    if (!list) return;
    this._listeners.set(
      type,
      list.filter((l) => !(l.fn === fn && l.capture === capture))
    );
  }

  dispatchEvent(ev: MockEvent): boolean {
    const path: MockNode[] = [];
    let cur: MockNode | null = this;
    while (cur) {
      path.push(cur);
      if (cur instanceof MockShadowRoot) {
        if (!ev.composed) break;
        cur = cur.host;
      } else {
        cur = cur.parentNode;
      }
    }
    const winNode = this.ownerDocument?._windowNode;
    if (winNode && path[path.length - 1] === this.ownerDocument) {
      path.push(winNode);
    }
    ev._path = path;

    // Determine shadow boundary for retargeting
    const rootOfOrigin = this.getRootNode();
    const shadowHost = rootOfOrigin instanceof MockShadowRoot ? rootOfOrigin.host : null;
    const targetForNode = (listenerNode: MockNode): MockNode => {
      if (!shadowHost) return this;
      if (listenerNode === rootOfOrigin || rootOfOrigin.contains(listenerNode)) {
        return this;
      }
      // Retargeted outside Shadow DOM — EXACTLY like real browsers!
      return shadowHost;
    };

    // Capture phase (outermost -> parent of target)
    for (let i = path.length - 1; i >= 1; i--) {
      if (ev._stopped) break;
      const node = path[i];
      ev.currentTarget = node;
      ev.target = targetForNode(node);
      for (const l of [...(node._listeners.get(ev.type) || [])]) {
        if (l.capture) {
          l.fn(ev);
          if (ev._stopped) break;
        }
      }
    }

    // Target phase
    if (!ev._stopped) {
      ev.currentTarget = this;
      ev.target = this;
      for (const l of [...(this._listeners.get(ev.type) || [])]) {
        l.fn(ev);
        if (ev._stopped) break;
      }
    }

    // Bubble phase (parent of target -> outermost)
    if (ev.bubbles && !ev._stopped) {
      for (let i = 1; i < path.length; i++) {
        if (ev._stopped) break;
        const node = path[i];
        ev.currentTarget = node;
        ev.target = targetForNode(node);
        for (const l of [...(node._listeners.get(ev.type) || [])]) {
          if (!l.capture) {
            l.fn(ev);
            if (ev._stopped) break;
          }
        }
      }
    }

    return !ev.defaultPrevented;
  }
}

class MockTextNode extends MockNode {
  nodeType = 3;
  constructor(public nodeValue: string, doc: MockDocument | null) {
    super();
    this.ownerDocument = doc;
  }
  get textContent() {
    return this.nodeValue;
  }
  set textContent(v: string) {
    this.nodeValue = String(v ?? '');
  }
  cloneNode(): MockTextNode {
    return new MockTextNode(this.nodeValue, this.ownerDocument);
  }
}

function matchesSimpleSelector(el: MockElement, sel: string): boolean {
  const s = sel.trim();
  if (!s) return false;
  if (s === '*') return true;
  // Support descendant combinator e.g. "#pd-feedback .feedback-label" or "div[data-test='x'] button"
  if (s.includes(' ')) {
    const parts = s.split(/\s+/).filter(Boolean);
    const tail = parts[parts.length - 1];
    if (!matchesSimpleSelector(el, tail)) return false;
    let cur = el.parentElement;
    let pi = parts.length - 2;
    while (cur && pi >= 0) {
      if (matchesSimpleSelector(cur, parts[pi])) {
        pi--;
      }
      cur = cur.parentElement;
    }
    return pi < 0;
  }

  let rest = s;
  // Tag name prefix
  const tagMatch = rest.match(/^([a-zA-Z0-9_-]+)/);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  // Parse #id, .class, [attr], [attr="val"], [attr*="val"], [attr$="val"], [attr^="val"], :not(...)
  while (rest.length > 0) {
    if (rest.startsWith(':not(')) {
      const end = rest.indexOf(')');
      if (end === -1) return false;
      const inner = rest.slice(5, end);
      if (matchesSimpleSelector(el, inner)) return false;
      rest = rest.slice(end + 1);
      continue;
    }
    if (rest.startsWith('#')) {
      const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m || el.id !== m[1]) return false;
      rest = rest.slice(m[0].length);
      continue;
    }
    if (rest.startsWith('.')) {
      const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m || !el.classList.contains(m[1])) return false;
      rest = rest.slice(m[0].length);
      continue;
    }
    if (rest.startsWith('[')) {
      const m = rest.match(/^\[([a-zA-Z0-9_-]+)(?:(\*|\$|\^|~)?=["']?([^"'\]]*)["']?)?\]/);
      if (!m) return false;
      const [, attr, op, val] = m;
      const actual = el.getAttribute(attr);
      if (op === undefined && val === undefined) {
        if (actual === null) return false;
      } else if (op === '*') {
        if (actual === null || !actual.includes(val)) return false;
      } else if (op === '$') {
        if (actual === null || !actual.endsWith(val)) return false;
      } else if (op === '^') {
        if (actual === null || !actual.startsWith(val)) return false;
      } else if (op === '~') {
        if (actual === null || !actual.split(/\s+/).includes(val)) return false;
      } else {
        if (actual !== val) return false;
      }
      rest = rest.slice(m[0].length);
      continue;
    }
    return false;
  }
  return true;
}

function matchesSelectorList(el: MockElement, selector: string): boolean {
  return selector
    .split(',')
    .map((part) => part.trim())
    .some((part) => matchesSimpleSelector(el, part));
}

function queryDescendants(root: MockNode, selector: string, firstOnly: boolean): MockElement[] {
  const out: MockElement[] = [];
  const walk = (n: MockNode) => {
    for (const c of n.childNodes) {
      if (c instanceof MockElement) {
        if (matchesSelectorList(c, selector)) {
          out.push(c);
          if (firstOnly) return;
        }
        walk(c);
        if (firstOnly && out.length > 0) return;
      }
    }
  };
  walk(root);
  return out;
}

function parseHtmlInto(container: MockNode, html: string, doc: MockDocument) {
  // Wipe children AND drop focus if active element was inside — mirrors real browser innerHTML!
  for (const child of [...container.childNodes]) {
    container.removeChild(child);
  }
  const clean = String(html || '').replace(/<style[\s\S]*?<\/style>/gi, '');
  const stack: MockNode[] = [container];
  const voidTags = new Set(['input', 'img', 'br', 'hr', 'meta', 'link', 'line', 'path']);
  const tokenRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(clean)) !== null) {
    const parent = stack[stack.length - 1];
    if (m[3] !== undefined) {
      const txt = m[3];
      if (txt) {
        parent.appendChild(new MockTextNode(txt, doc));
        if (parent instanceof MockElement && parent.tagName === 'TEXTAREA') {
          parent.value += txt;
        }
      }
      continue;
    }
    const raw = m[0];
    const tag = m[1].toLowerCase();
    const attrStr = m[2] || '';
    if (raw.startsWith('</')) {
      for (let i = stack.length - 1; i >= 1; i--) {
        const node = stack[i];
        if (node instanceof MockElement && node.tagName.toLowerCase() === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const el = doc.createElement(tag);
    const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrStr)) !== null) {
      const k = am[1];
      const v = am[2] ?? am[3] ?? am[4] ?? '';
      el.setAttribute(k, v);
    }
    parent.appendChild(el);
    const selfClosing = raw.endsWith('/>') || voidTags.has(tag);
    if (!selfClosing) {
      stack.push(el);
    }
  }
}

class MockElement extends MockNode {
  nodeType = 1;
  tagName: string;
  _attrs = new Map<string, string>();
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  classList: MockClassList;
  shadowRoot: MockShadowRoot | null = null;
  value = '';
  type = '';
  placeholder = '';
  rows = 2;
  disabled = false;
  readOnly = false;
  hidden = false;
  contentWindow: any = null;
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;

  constructor(tag: string, doc: MockDocument | null) {
    super();
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.classList = new MockClassList(this);
  }

  get id(): string {
    return this._attrs.get('id') || '';
  }
  set id(v: string) {
    this._attrs.set('id', String(v || ''));
  }

  get className(): string {
    return this._attrs.get('class') || '';
  }
  set className(v: string) {
    this._attrs.set('class', String(v || ''));
    this.classList.syncFromAttr(v);
  }

  get textContent(): string {
    return this.childNodes.map((c) => (c instanceof MockTextNode ? c.nodeValue : (c as MockElement).textContent)).join('');
  }
  set textContent(v: string) {
    for (const c of [...this.childNodes]) this.removeChild(c);
    if (v !== '' && v !== null && v !== undefined) {
      this.appendChild(new MockTextNode(String(v), this.ownerDocument));
    }
  }

  get innerText(): string {
    return this.textContent;
  }

  get innerHTML(): string {
    return this.textContent;
  }
  set innerHTML(html: string) {
    if (this.ownerDocument) {
      parseHtmlInto(this, html, this.ownerDocument);
    }
  }

  setAttribute(name: string, val: string) {
    const k = name.toLowerCase();
    const s = String(val ?? '');
    this._attrs.set(k, s);
    if (k === 'class') this.classList.syncFromAttr(s);
    if (k === 'disabled') this.disabled = true;
    if (k === 'readonly') this.readOnly = true;
    if (k === 'value') this.value = s;
    if (k === 'type') this.type = s;
    if (k === 'placeholder') this.placeholder = s;
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = s;
    }
  }

  getAttribute(name: string): string | null {
    const k = name.toLowerCase();
    if (k === 'disabled' && this.disabled) return this._attrs.get('disabled') ?? '';
    return this._attrs.has(k) ? this._attrs.get(k)! : null;
  }

  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }

  removeAttribute(name: string) {
    const k = name.toLowerCase();
    this._attrs.delete(k);
    if (k === 'disabled') this.disabled = false;
  }

  attachShadow(_init: { mode: string }): MockShadowRoot {
    const sr = new MockShadowRoot(this, this.ownerDocument!);
    this.shadowRoot = sr;
    return sr;
  }

  getElementById(id: string): MockElement | null {
    return queryDescendants(this, '#' + id, true)[0] || null;
  }

  querySelector(sel: string): MockElement | null {
    return queryDescendants(this, sel, true)[0] || null;
  }

  querySelectorAll(sel: string): MockElement[] {
    return queryDescendants(this, sel, false);
  }

  closest(sel: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (matchesSelectorList(cur, sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  _rect: { top: number; left: number; right: number; bottom: number; width: number; height: number } | null = null;

  getBoundingClientRect() {
    return this._rect || { top: 40, left: 40, right: 340, bottom: 90, width: 300, height: 50 };
  }

  cloneNode(deep = false): MockElement {
    const copy = new MockElement(this.tagName, this.ownerDocument);
    for (const [k, v] of this._attrs.entries()) {
      copy.setAttribute(k, v);
    }
    copy.value = this.value;
    copy.disabled = this.disabled;
    copy.readOnly = this.readOnly;
    if (deep) {
      for (const ch of this.childNodes) {
        if (ch instanceof MockTextNode) {
          copy.appendChild(ch.cloneNode());
        } else if (ch instanceof MockElement) {
          copy.appendChild(ch.cloneNode(true));
        }
      }
    }
    return copy;
  }

  focus() {
    if (!this.isConnected) return;
    const root = this.getRootNode();
    if (root instanceof MockShadowRoot) {
      root.activeElement = this;
      if (this.ownerDocument) {
        this.ownerDocument.activeElement = root.host;
      }
    } else if (this.ownerDocument) {
      // Clear any shadow root activeElement when light DOM takes focus
      const host = this.ownerDocument.getElementById('juniors-hints-shadow-host');
      if (host && host.shadowRoot) host.shadowRoot.activeElement = null;
      this.ownerDocument.activeElement = this;
    }
    this.dispatchEvent(new MockEvent('focus', { bubbles: false, composed: false }));
    this.dispatchEvent(new MockEvent('focusin', { bubbles: true, composed: true }));
  }

  blur() {
    const root = this.getRootNode();
    if (root instanceof MockShadowRoot && root.activeElement === this) {
      root.activeElement = null;
    }
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = null;
    }
    this.dispatchEvent(new MockEvent('blur', { bubbles: false, composed: false }));
  }

  setSelectionRange(start: number, end: number) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  click() {
    this.dispatchEvent(new MockEvent('mousedown', { bubbles: true, composed: true }));
    this.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, composed: true }));
    if (this.tagName === 'BUTTON' || this.tagName === 'INPUT' || this.tagName === 'TEXTAREA') {
      this.focus();
    }
    this.dispatchEvent(new MockEvent('click', { bubbles: true, composed: true }));
  }
}

class MockShadowRoot extends MockNode {
  activeElement: MockElement | null = null;
  constructor(public host: MockElement, doc: MockDocument) {
    super();
    this.ownerDocument = doc;
  }

  set innerHTML(html: string) {
    parseHtmlInto(this, html, this.ownerDocument!);
  }

  getElementById(id: string): MockElement | null {
    return queryDescendants(this, '#' + id, true)[0] || null;
  }

  querySelector(sel: string): MockElement | null {
    return queryDescendants(this, sel, true)[0] || null;
  }

  querySelectorAll(sel: string): MockElement[] {
    return queryDescendants(this, sel, false);
  }
}

class MockDocument extends MockNode {
  documentElement: MockElement;
  body: MockElement;
  activeElement: MockElement | null = null;
  _windowNode: MockNode;

  constructor(winNode: MockNode) {
    super();
    this.ownerDocument = this;
    this._windowNode = winNode;
    this.documentElement = new MockElement('html', this);
    this.body = new MockElement('body', this);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag: string): MockElement {
    return new MockElement(tag, this);
  }

  getElementById(id: string): MockElement | null {
    return queryDescendants(this.documentElement, '#' + id, true)[0] || null;
  }

  querySelector(sel: string): MockElement | null {
    return queryDescendants(this.documentElement, sel, true)[0] || null;
  }

  querySelectorAll(sel: string): MockElement[] {
    return queryDescendants(this.documentElement, sel, false);
  }
}

interface PendingAiCall {
  payload: any;
  resolve: (resp: any) => void;
}

function createContentRuntime(initialPath = '/lesson') {
  const winNode = new MockNode();
  const doc = new MockDocument(winNode);
  winNode.ownerDocument = doc;

  const syncStore: Record<string, any> = {
    enabled: true,
    direction: 'auto',
    showGrammar: true,
    aiFallback: true,
    autoLearn: true,
    popupPosition: 'bottom-right',
    popupCollapsed: false,
    studyModeAutoCollapse: false,
    captureScreenshotOnDislike: false,
    theme: 'light',
  };
  const localStore: Record<string, any> = {
    feedbackLogs: [],
    learnedEntries: [],
    customEntries: [],
    dislikedAnswers: {},
  };

  const pendingAiCalls: PendingAiCall[] = [];
  let autoAiResponder: ((payload: any) => any) | null = null;

  const intervals: Array<() => void> = [];
  const timeouts: Array<{ id: number; fn: () => void; cleared: boolean }> = [];
  let nextTimerId = 1;
  const mutationCallbacks: Array<(mutations: any[]) => void> = [];

  class MockMutationObserver {
    constructor(private cb: (mutations: any[]) => void) {
      mutationCallbacks.push(cb);
    }
    observe() {}
    disconnect() {}
  }

  const locationObj = {
    href: 'https://www.duolingo.com' + initialPath,
    pathname: initialPath,
    origin: 'https://www.duolingo.com',
  };

  const windowObj: Record<string, any> = {
    document: doc,
    location: locationObj,
    innerWidth: 1440,
    innerHeight: 900,
    devicePixelRatio: 1,
    MutationObserver: MockMutationObserver,
    HTMLElement: MockElement,
    Element: MockElement,
    Node: MockNode,
    Event: MockEvent,
    KeyboardEvent: MockEvent,
    InputEvent: MockEvent,
    PointerEvent: MockEvent,
    MouseEvent: MockEvent,
    getComputedStyle: () => ({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      color: 'rgb(15, 23, 42)',
      backgroundColor: 'rgb(255, 255, 255)',
      borderBottomStyle: 'none',
      borderBottomWidth: '0px',
    }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (cb: () => void) => {
      cb();
      return 1;
    },
    cancelAnimationFrame: () => {},
    setTimeout: (fn: () => void) => {
      const entry = { id: nextTimerId++, fn, cleared: false };
      timeouts.push(entry);
      return entry.id;
    },
    clearTimeout: (id: number) => {
      const entry = timeouts.find((t) => t.id === id);
      if (entry) entry.cleared = true;
    },
    setInterval: (fn: () => void) => {
      intervals.push(fn);
      return intervals.length;
    },
    clearInterval: () => {},
    addEventListener: winNode.addEventListener.bind(winNode),
    removeEventListener: winNode.removeEventListener.bind(winNode),
    dispatchEvent: winNode.dispatchEvent.bind(winNode),
    navigator: {
      clipboard: {
        writeText: async () => {},
      },
    },
    chrome: {
      runtime: {
        lastError: null,
        getURL: (p: string) => 'chrome-extension://test/' + p,
        sendMessage: (msg: any, cb?: (resp: any) => void) => {
          if (!cb) return;
          if (msg && msg.type === 'AI_SOLVE') {
            if (autoAiResponder) {
              cb(autoAiResponder(msg.payload));
            } else {
              pendingAiCalls.push({ payload: msg.payload, resolve: cb });
            }
            return;
          }
          cb({ ok: true });
        },
      },
      storage: {
        sync: {
          get: (_keys: any, cb: (res: any) => void) => cb({ ...syncStore }),
          set: (patch: Record<string, any>, cb?: () => void) => {
            Object.assign(syncStore, patch);
            if (cb) cb();
          },
        },
        local: {
          get: (_keys: any, cb: (res: any) => void) => cb({ ...localStore }),
          set: (patch: Record<string, any>, cb?: () => void) => {
            Object.assign(localStore, patch);
            if (cb) cb();
          },
        },
        onChanged: {
          addListener: () => {},
        },
      },
    },
    console,
    JSON,
    Math,
    Date,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Map,
    Set,
    Promise,
    Error,
    TypeError,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
  };
  windowObj.window = windowObj;
  windowObj.self = windowObj;
  windowObj.globalThis = windowObj;

  const context = vm.createContext(windowObj);

  function bootExtension() {
    vm.runInContext(DICT_JS, context);
    vm.runInContext(CONTENT_JS, context);
  }

  function flushTimeouts() {
    const pending = timeouts.splice(0, timeouts.length);
    for (const t of pending) {
      if (!t.cleared) t.fn();
    }
  }

  function triggerMutation(target: MockElement = doc.body) {
    for (const cb of mutationCallbacks) {
      cb([{ target }]);
    }
    flushTimeouts();
  }

  function triggerHeartbeats() {
    for (const fn of intervals) fn();
  }

  function typeTextInto(inputEl: MockElement, text: string) {
    for (const ch of text) {
      const kd = new MockEvent('keydown', { key: ch, bubbles: true, composed: true });
      inputEl.dispatchEvent(kd);
      if (kd.defaultPrevented) continue;
      const kp = new MockEvent('keypress', { key: ch, bubbles: true, composed: true });
      inputEl.dispatchEvent(kp);
      const bi = new MockEvent('beforeinput', { bubbles: true, composed: true });
      inputEl.dispatchEvent(bi);
      const pos = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : inputEl.value.length;
      const end = typeof inputEl.selectionEnd === 'number' ? inputEl.selectionEnd : pos;
      inputEl.value = inputEl.value.slice(0, pos) + ch + inputEl.value.slice(end);
      inputEl.selectionStart = pos + 1;
      inputEl.selectionEnd = pos + 1;
      inputEl.dispatchEvent(new MockEvent('input', { bubbles: true, composed: true }));
      inputEl.dispatchEvent(new MockEvent('keyup', { key: ch, bubbles: true, composed: true }));
    }
  }

  function getShadow(): MockShadowRoot {
    const host = doc.getElementById('juniors-hints-shadow-host');
    assert.ok(host && host.shadowRoot, 'Extension shadow host must be mounted');
    return host.shadowRoot;
  }

  function dispatchMessageEvent(targetWinNode: MockNode, data: any, source: any) {
    const ev: any = new MockEvent('message', { bubbles: false, composed: false });
    ev.data = data;
    ev.source = source;
    targetWinNode.dispatchEvent(ev);
  }

  function mountPortalIframe() {
    const portal = doc.getElementById('juniors-hints-feedback-portal');
    assert.ok(portal, '#juniors-hints-feedback-portal must be mounted on documentElement');
    const frame = doc.getElementById('juniors-hints-feedback-frame');
    assert.ok(frame && frame.tagName === 'IFRAME', '#juniors-hints-feedback-frame must be an <iframe>');
    const src = frame.getAttribute('src') || '';
    const qIdx = src.indexOf('?');
    const search = qIdx >= 0 ? src.slice(qIdx) : '';

    // Completely separate isolated Document + Window (simulates chrome-extension:// iframe origin)
    const iframeWinNode = new MockNode();
    const iframeDoc = new MockDocument(iframeWinNode);
    iframeWinNode.ownerDocument = iframeDoc;

    const bodyMatch = FEEDBACK_MODAL_HTML.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    iframeDoc.body.innerHTML = bodyMatch ? bodyMatch[1] : FEEDBACK_MODAL_HTML;

    const iframeWindowObj: Record<string, any> = {
      document: iframeDoc,
      location: {
        href: src || 'chrome-extension://test/feedback-modal.html',
        search,
        pathname: '/feedback-modal.html',
      },
      URLSearchParams,
      requestAnimationFrame: (cb: () => void) => {
        cb();
        return 1;
      },
      addEventListener: iframeWinNode.addEventListener.bind(iframeWinNode),
      removeEventListener: iframeWinNode.removeEventListener.bind(iframeWinNode),
      dispatchEvent: iframeWinNode.dispatchEvent.bind(iframeWinNode),
      postMessage: (data: any) => {
        dispatchMessageEvent(iframeWinNode, data, windowObj);
      },
      parent: {
        postMessage: (data: any) => {
          dispatchMessageEvent(winNode, data, iframeWindowObj);
        },
      },
      console,
      Object,
      Array,
      String,
      Number,
      Boolean,
    };
    iframeWindowObj.window = iframeWindowObj;
    iframeWindowObj.self = iframeWindowObj;
    iframeWindowObj.globalThis = iframeWindowObj;
    frame.contentWindow = iframeWindowObj;

    const iframeCtx = vm.createContext(iframeWindowObj);
    vm.runInContext(FEEDBACK_MODAL_JS, iframeCtx);
    frame.dispatchEvent(new MockEvent('load', { bubbles: false, composed: false }));

    return {
      portal,
      frame,
      iframeDoc,
      iframeWindowObj,
      sendFakePageMessage: (data: any) => dispatchMessageEvent(winNode, data, windowObj),
    };
  }

  return {
    doc,
    windowObj,
    syncStore,
    localStore,
    pendingAiCalls,
    setAutoAiResponder: (fn: ((payload: any) => any) | null) => {
      autoAiResponder = fn;
    },
    bootExtension,
    flushTimeouts,
    triggerMutation,
    triggerHeartbeats,
    typeTextInto,
    getShadow,
    mountPortalIframe,
  };
}

// ============================================================================
// LAYER 1: Static Structural Regression Guards on Generated Extension Code
// ============================================================================

test('STATIC INVARIANT: Typing inputs are 100% separated out of Shadow DOM into isolated chrome-extension:// iframe portal', () => {
  // 1. ZERO inline typing inputs inside #juniors-hints-shadow-host
  assert.equal(
    CONTENT_JS.includes('id="pd-correct-input"'),
    false,
    'REGRESSION: #pd-correct-input must NEVER be rendered inline inside Shadow DOM again!'
  );
  assert.equal(
    CONTENT_JS.includes('id="pd-bug-note-input"'),
    false,
    'REGRESSION: #pd-bug-note-input must NEVER be rendered inline inside Shadow DOM again!'
  );

  // 2. Standalone portal assets exist, parse cleanly, and are declared in manifest web_accessible_resources
  assert.ok(FEEDBACK_MODAL_HTML.includes('id="fm-correct-input"'), 'feedback-modal.html must contain #fm-correct-input');
  assert.ok(FEEDBACK_MODAL_HTML.includes('id="fm-bug-input"'), 'feedback-modal.html must contain #fm-bug-input');
  assert.ok(FEEDBACK_MODAL_CSS.includes('.fm-shell'), 'feedback-modal.css must define .fm-shell');
  assert.doesNotThrow(() => new Function(FEEDBACK_MODAL_JS), 'feedback-modal.js must parse as valid JavaScript');

  const war = MANIFEST_JSON.web_accessible_resources?.[0]?.resources || [];
  assert.ok(war.includes('feedback-modal.html'), 'manifest.json must expose feedback-modal.html');
  assert.ok(war.includes('feedback-modal.js'), 'manifest.json must expose feedback-modal.js');
  assert.ok(war.includes('feedback-modal.css'), 'manifest.json must expose feedback-modal.css');

  // 3. content.js mounts isolated portal on documentElement & validates instanceId + ev.source
  assert.ok(CONTENT_JS.includes("const PORTAL_ID = 'juniors-hints-feedback-portal';"));
  assert.ok(CONTENT_JS.includes('function openFeedbackPortal(mode, data)'));
  assert.ok(CONTENT_JS.includes('ev.source !== activeFeedbackPortal.frameEl.contentWindow'));
  assert.ok(CONTENT_JS.includes('msg.instanceId !== activeFeedbackPortal.instanceId'));
  assert.ok(FEEDBACK_MODAL_JS.includes('JH_MODAL_READY'));
  assert.ok(FEEDBACK_MODAL_JS.includes('JH_MODAL_INIT'));
  assert.ok(FEEDBACK_MODAL_JS.includes('JH_MODAL_SUBMIT'));
  assert.ok(FEEDBACK_MODAL_JS.includes('JH_MODAL_CLOSE'));
});

test('STATIC INVARIANT: handleBugReportSubmit NEVER writes to Auto-Learn or overwrites userCorrectAnswer', () => {
  assert.ok(CONTENT_JS.includes('function handleBugReportSubmit(data, rawNote)'), 'handleBugReportSubmit must exist');

  const bugStart = CONTENT_JS.indexOf('function handleBugReportSubmit(data, rawNote)');
  const bugEnd = CONTENT_JS.indexOf('function persistLearnedEntry(', bugStart);
  assert.ok(bugStart !== -1 && bugEnd > bugStart);
  const bugFnBodyNoComments = CONTENT_JS.slice(bugStart, bugEnd).replace(/\/\/[^\n]*/g, '');
  assert.equal(
    bugFnBodyNoComments.includes('persistLearnedEntry('),
    false,
    'REGRESSION: Bug Report notes must NEVER be written into Auto-Learn!'
  );
  assert.equal(
    bugFnBodyNoComments.includes('userCorrectAnswer'),
    false,
    'REGRESSION: Bug Report notes must NEVER overwrite userCorrectAnswer!'
  );
});

// ============================================================================
// LAYER 2: Real Isolated Iframe Portal + Shadow DOM + Async AI Race Tests
// ============================================================================

test('RUNTIME 1: Isi Benar opens isolated iframe portal completely immune to CAPTURE-phase Duolingo keyboard traps and submits on Enter', () => {
  const rt = createContentRuntime('/lesson');

  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-translate">
        <h1 data-test="challenge-header">Write this in Italian</h1>
        <span data-test="hint-sentence" dir="ltr">A unique moment</span>
        <textarea data-test="challenge-translate-input" id="duo-textarea"></textarea>
      </div>
    </div>
  `;

  const duoTextarea = rt.doc.getElementById('duo-textarea')!;
  const leakedEvents: string[] = [];
  const hostileCaptureHandler = (ev: MockEvent) => {
    // Even the most hostile CAPTURE-phase listener on Duolingo window/document!
    leakedEvents.push(`${ev.type}:${ev.key}`);
    ev.preventDefault();
    duoTextarea.focus();
  };
  rt.doc.addEventListener('keydown', hostileCaptureHandler, true);
  rt.doc.addEventListener('keyup', hostileCaptureHandler, true);
  rt.doc.addEventListener('keypress', hostileCaptureHandler, true);
  rt.windowObj.addEventListener('keydown', hostileCaptureHandler, true);

  rt.bootExtension();

  const shadow = rt.getShadow();
  const openBtn = shadow.getElementById('pd-open-correct');
  assert.ok(openBtn, 'Isi Benar button must render');
  openBtn.click();

  // Isolated portal mounts OUTSIDE #juniors-hints-shadow-host on documentElement
  const { portal, iframeDoc, sendFakePageMessage } = rt.mountPortalIframe();
  assert.equal(shadow.getElementById('pd-correct-input'), null, 'Shadow DOM must have ZERO inline correction inputs');
  assert.equal(portal.parentElement, rt.doc.documentElement, 'Portal must live directly on documentElement');

  const input = iframeDoc.getElementById('fm-correct-input');
  assert.ok(input, '#fm-correct-input must exist inside isolated iframe');
  assert.equal(iframeDoc.activeElement, input, '#fm-correct-input must receive focus on open');

  // Spoofed message from page window must be ignored
  sendFakePageMessage({ type: 'JH_MODAL_SUBMIT', instanceId: 'fake', mode: 'correction', text: 'spoofed' });
  assert.equal(rt.localStore.feedbackLogs.length, 0, 'Spoofed page postMessage must be rejected');

  // Type keys including Duolingo shortcut triggers (digits 1-3, space, letters)
  rt.typeTextInto(input, 'un momento unico 123');

  assert.equal(leakedEvents.length, 0, `Expected 0 leaked keyboard events to Duolingo, got: ${leakedEvents.join(', ')}`);
  assert.equal(iframeDoc.activeElement, input, 'Focus must remain inside isolated iframe input');
  assert.equal(input.value, 'un momento unico 123');

  // Press Enter to submit
  input.dispatchEvent(new MockEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));

  assert.equal(leakedEvents.length, 0, 'Enter key must not leak to Duolingo');
  assert.equal(rt.localStore.feedbackLogs.length, 1);
  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, 'un momento unico 123');
  assert.ok(
    shadow.getElementById('pd-correction-slot')?.textContent.includes('Koreksi tersimpan: un momento unico 123'),
    'Saved confirmation banner must render on main card after submit'
  );

  // Auto-close timer closes portal cleanly
  rt.flushTimeouts();
  assert.equal(rt.doc.getElementById('juniors-hints-feedback-portal'), null, 'Portal must close after save');
});

test('RUNTIME 2: Mid-typing async AI completion & DOM mutations NEVER disturb isolated iframe portal typing', async () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-translate">
        <h1 data-test="challenge-header">Write this in Italian</h1>
        <span data-test="hint-sentence" dir="ltr">A realistic style</span>
        <textarea data-test="challenge-translate-input"></textarea>
      </div>
    </div>
  `;

  rt.bootExtension();
  const shadow = rt.getShadow();
  const dislikeBtn = shadow.getElementById('pd-dislike');
  assert.ok(dislikeBtn, 'Dislike button must exist');

  // Click Dislike -> starts async AI retry & shows isolated portal trigger button
  dislikeBtn.click();
  const openPanelBtn = shadow.getElementById('pd-open-correct-panel');
  assert.ok(openPanelBtn, 'Buka Panel Koreksi Terpisah button must appear on Dislike');
  openPanelBtn.click();

  const { iframeDoc } = rt.mountPortalIframe();
  const inputBefore = iframeDoc.getElementById('fm-correct-input')!;
  assert.equal(iframeDoc.activeElement, inputBefore);

  // User starts typing while AI is still thinking
  rt.typeTextInto(inputBefore, 'uno stile real');
  assert.equal(inputBefore.value, 'uno stile real');

  // Duolingo DOM mutations, heartbeats, AND full main-card re-render when AI resolves!
  rt.triggerMutation();
  rt.triggerHeartbeats();

  assert.ok(rt.pendingAiCalls.length >= 1, 'AI retry request should be in-flight');
  const aiCall = rt.pendingAiCalls.pop()!;
  aiCall.resolve({
    ok: true,
    data: {
      primaryAnswer: 'uno stile verosimile',
      grammarNote: 'Alternatif dari AI.',
      source: 'Fallback AI',
      confidenceLevel: 'high',
    },
  });
  await new Promise((r) => setImmediate(r));

  // Main card updated cleanly while isolated iframe input was 100% untouched!
  assert.equal(shadow.getElementById('pd-answer')?.textContent, 'uno stile verosimile');
  assert.equal(iframeDoc.getElementById('fm-correct-input'), inputBefore);
  assert.equal(iframeDoc.activeElement, inputBefore);
  assert.equal(inputBefore.value, 'uno stile real');

  // User finishes typing and presses Enter
  rt.typeTextInto(inputBefore, 'istico');
  assert.equal(inputBefore.value, 'uno stile realistico');
  inputBefore.dispatchEvent(new MockEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));

  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, 'uno stile realistico');
});

test('RUNTIME 3: Frozen snapshot inside isolated portal survives even if Duolingo advances to next exercise mid-typing', async () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-translate">
        <h1 data-test="challenge-header">Write this in Italian</h1>
        <span data-test="hint-sentence" dir="ltr">The worst flaw</span>
        <textarea data-test="challenge-translate-input"></textarea>
      </div>
    </div>
  `;

  rt.bootExtension();
  const shadow = rt.getShadow();
  shadow.getElementById('pd-open-correct')!.click();
  const { iframeDoc } = rt.mountPortalIframe();
  const input = iframeDoc.getElementById('fm-correct-input')!;
  rt.typeTextInto(input, 'il difetto peggiore');

  // Duolingo advances to a brand new exercise while user is still typing in the isolated panel!
  const rootEl = rt.doc.getElementById('root')!;
  rootEl.innerHTML = `
    <div data-test="challenge challenge-translate">
      <h1 data-test="challenge-header">Write this in Italian</h1>
      <span data-test="hint-sentence" dir="ltr">She feels terrible.</span>
      <textarea data-test="challenge-translate-input"></textarea>
    </div>
  `;
  rt.triggerMutation(rootEl);
  await new Promise((r) => setImmediate(r));

  // Main card moved to new exercise AND isolated panel stayed open with frozen draft!
  assert.ok(shadow.getElementById('pd-answer')?.textContent.toLowerCase().includes('terribile'));
  assert.equal(input.value, 'il difetto peggiore');

  // Submitting saves correction to the ORIGINAL frozen exercise ("The worst flaw"), NOT "She feels terrible."!
  iframeDoc.getElementById('fm-correct-save')!.click();
  assert.equal(rt.localStore.feedbackLogs.length, 1);
  assert.equal(rt.localStore.feedbackLogs[0].promptText, 'The worst flaw');
  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, 'il difetto peggiore');
  // Main card still displays the new exercise (not clobbered by old card)
  assert.ok(shadow.getElementById('pd-answer')?.textContent.toLowerCase().includes('terribile'));
});

test('RUNTIME 4: Story Mode Dislike on story_line NEVER downgrades to story_standby and isolated portal saves cleanly', async () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="stories-element">
        <button type="button" aria-label="Listen">Listen</button>
        <span>Lin: Questa storia era davvero unica!</span>
      </div>
      <button data-test="stories-player-continue">Continue</button>
    </div>
  `;

  rt.bootExtension();
  const shadow = rt.getShadow();
  assert.ok(
    shadow.getElementById('pd-meta')?.textContent.includes('Mode Story · Siaga'),
    'Passive dialogue line must start in zero-API Mode Story · Siaga'
  );

  // User clicks "Terjemahkan Dialog Ini"
  const translateBtn = shadow.getElementById('pd-story-translate-now');
  assert.ok(translateBtn, 'Terjemahkan Dialog Ini button must be visible');
  translateBtn.click();

  // Resolve initial story_line translation
  assert.equal(rt.pendingAiCalls.length, 1);
  rt.pendingAiCalls.pop()!.resolve({
    ok: true,
    data: { primaryAnswer: 'This story was really strange!', grammarNote: 'Story line.', source: 'Fallback AI' },
  });
  await new Promise((r) => setImmediate(r));

  assert.ok(
    shadow.getElementById('pd-meta')?.textContent.includes('Mode Story · Dialog'),
    'Card should now display Mode Story · Dialog'
  );

  // User clicks Dislike on story_line!
  const dislikeBtn = shadow.getElementById('pd-dislike');
  assert.ok(dislikeBtn, 'Dislike button must appear on story_line');
  dislikeBtn.click();

  // MUST NOT revert to Mode Story · Siaga!
  assert.equal(
    shadow.getElementById('pd-meta')?.textContent.includes('Mode Story · Siaga'),
    false,
    'REGRESSION: Dislike on story_line downgraded card back to story_standby!'
  );
  const openPanelBtn = shadow.getElementById('pd-open-correct-panel');
  assert.ok(openPanelBtn, 'Buka Panel Koreksi Terpisah button must appear on story_line Dislike');
  openPanelBtn.click();

  const { iframeDoc } = rt.mountPortalIframe();
  const input = iframeDoc.getElementById('fm-correct-input')!;
  rt.typeTextInto(input, 'This story was really unique!');
  // Resolve retry AI mid-typing -> must NOT wipe input
  rt.pendingAiCalls.pop()?.resolve({
    ok: true,
    data: { primaryAnswer: 'This story was truly special!', grammarNote: 'Retry.', source: 'Fallback AI' },
  });
  await new Promise((r) => setImmediate(r));

  assert.equal(input.value, 'This story was really unique!');
  iframeDoc.getElementById('fm-correct-save')!.click();
  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, 'This story was really unique!');
});

test('RUNTIME 5: Hidden Lapor Bug opens isolated iframe on Bug tab (even on Story Standby), blocks ALL leaks, and NEVER pollutes Auto-Learn', () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="stories-element">
        <span>Junior: Dove sono le chiavi?</span>
      </div>
      <button data-test="stories-player-continue">Continue</button>
    </div>
  `;

  const leaked: string[] = [];
  rt.doc.addEventListener('keydown', (ev: MockEvent) => leaked.push(ev.key), true);
  rt.windowObj.addEventListener('keydown', (ev: MockEvent) => leaked.push(ev.key), true);

  rt.bootExtension();
  const shadow = rt.getShadow();

  // Portal hidden by default
  assert.equal(rt.doc.getElementById('juniors-hints-feedback-portal'), null, 'Portal must be hidden by default');
  const openBugBtn = shadow.getElementById('pd-open-bug-modal');
  assert.ok(openBugBtn, 'Lapor Bug button must be available on Mode Story · Siaga');

  // Click Lapor Bug -> opens isolated portal directly on Bug tab & focuses #fm-bug-input
  openBugBtn.click();
  const { iframeDoc } = rt.mountPortalIframe();
  const textarea = iframeDoc.getElementById('fm-bug-input');
  assert.ok(textarea, '#fm-bug-input must exist inside isolated iframe');
  assert.equal(iframeDoc.getElementById('fm-panel-bug')?.hidden, false, 'Bug tab panel must be visible');
  assert.equal(iframeDoc.getElementById('fm-panel-correction')?.hidden, true, 'Correction tab panel must be hidden');
  assert.equal(iframeDoc.activeElement, textarea, '#fm-bug-input must receive focus on open');

  // Type bug comment including shortcut keys -> 0 leaks even with capture listeners!
  rt.typeTextInto(textarea, 'Soal pilihan story tidak terdeteksi di baris 3');
  assert.equal(leaked.length, 0, 'Keystrokes inside isolated Bug Report iframe must NEVER leak to Duolingo');

  // Heartbeat & MutationObserver must NOT disturb typing
  rt.triggerMutation();
  rt.triggerHeartbeats();
  assert.equal(iframeDoc.activeElement, textarea);

  // Submit via Ctrl+Enter
  textarea.dispatchEvent(
    new MockEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, composed: true })
  );

  assert.ok(
    shadow.getElementById('pd-bug-saved')?.textContent.includes('Soal pilihan story tidak terdeteksi di baris 3'),
    'Saved bug note badge must render on main card'
  );
  assert.equal(rt.localStore.feedbackLogs.length, 1);
  assert.equal(rt.localStore.feedbackLogs[0].userNote, 'Soal pilihan story tidak terdeteksi di baris 3');
  assert.ok(rt.localStore.feedbackLogs[0].promptText.length > 0, 'Fallback promptText must be populated for sync');
  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, undefined, 'Bug note must not set userCorrectAnswer');
  assert.equal(rt.localStore.learnedEntries.length, 0, 'REGRESSION: Bug Report polluted Auto-Learn!');

  rt.flushTimeouts();
  assert.equal(rt.doc.getElementById('juniors-hints-feedback-portal'), null, 'Portal must close cleanly after submit');
});

test('RUNTIME 6: Real Duolingo /lesson Story DOM detects trailing sibling widgets outside stories-element & ignores answered ones above', () => {
  // Case A (like live log #368): earlier answered text-input + choices sit ABOVE trailing dialogue -> must stay story_standby!
  const rtStandby = createContentRuntime('/lesson');
  rtStandby.doc.body.innerHTML = `
    <div id="root">
      <div class="old-answered-block">
        <input type="text" data-test="stories-text-input" value="libro" />
        <div data-test="stories-choice">Old option A</div>
        <div data-test="stories-choice">Old option B</div>
      </div>
      <div data-test="stories-element">
        <span>Eddy: Che bella storia!</span>
      </div>
      <button data-test="stories-player-continue">Continue</button>
    </div>
  `;
  rtStandby.bootExtension();
  const standbyMeta = rtStandby.getShadow().getElementById('pd-meta')?.textContent || '';
  assert.ok(
    standbyMeta.includes('Mode Story · Siaga'),
    `Old answered widgets above trailing dialogue must be ignored (got: "${standbyMeta}")`
  );

  // Case B (like live log #366): live trailing tap-tokens mounted OUTSIDE [data-test="stories-element"] -> MUST detect!
  const rtActive = createContentRuntime('/lesson');
  rtActive.doc.body.innerHTML = `
    <div id="root">
      <div data-test="stories-element">
        <span>Completa la prossima frase</span>
      </div>
      <div class="outer-widget-wrapper">
        <button type="button" data-test="legge-challenge-tap-token">legge</button>
        <button type="button" data-test="scrive-challenge-tap-token">scrive</button>
        <button type="button" data-test="dorme-challenge-tap-token">dorme</button>
      </div>
      <button data-test="stories-player-continue" disabled>Continue</button>
    </div>
  `;
  rtActive.bootExtension();
  const activeMeta = rtActive.getShadow().getElementById('pd-meta')?.textContent || '';
  assert.equal(
    activeMeta.includes('Mode Story · Siaga'),
    false,
    `Trailing sibling tap-tokens outside stories-element MUST be detected as active Story challenge (got: "${activeMeta}")`
  );
});

test('RUNTIME 7: background.js userNote serialization & sanitizeCompactLogRecord 1200-char round-trip', () => {
  // Extract summarizeDomSnapshotForUpload & computeCompactSyncSignature from background.js
  assert.ok(BG_JS.includes('summarizeDomSnapshotForUpload(snap, userNote)'));
  const noteText = 'Koreksi tidak bisa diketik di mode story saat AI sedang memuat';
  const rawSummary = `userNote="${noteText}" | page=/lesson | ct=story_standby | story[els=12,cont=enabled,sub=standby] | ` + 'x'.repeat(950);

  const sanitized = sanitizeCompactLogRecord({
    id: 'bug_note_1',
    createdAt: '2026-12-22T10:00:00.000Z',
    vote: 'note',
    challengeType: 'story_standby',
    promptText: 'Junior: Dove sono le chiavi?',
    domSummary: rawSummary,
  });

  assert.ok(sanitized, 'Bug note log must pass sanitizeCompactLogRecord');
  assert.equal(sanitized.vote, 'passive', 'note vote should normalize cleanly to passive');
  assert.ok(sanitized.domSummary?.includes(`userNote="${noteText}"`), 'userNote must be preserved in domSummary');
  assert.ok((sanitized.domSummary?.length || 0) <= 1200, 'domSummary must clamp cleanly to 1200 chars');
  assert.ok((sanitized.domSummary?.length || 0) > 950, 'domSummary must allow up to 1200 chars (not old 900)');
});

test('RUNTIME 8: 3x Dislike (gaveUp) shows Buka Panel Koreksi Terpisah, opens isolated iframe, and saves cleanly', async () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-translate">
        <h1 data-test="challenge-header">Write this in Italian</h1>
        <span data-test="hint-sentence" dir="ltr">A unique moment</span>
        <textarea data-test="challenge-translate-input"></textarea>
      </div>
    </div>
  `;

  rt.bootExtension();
  const shadow = rt.getShadow();

  // Dislike #1
  shadow.getElementById('pd-dislike')!.click();
  rt.pendingAiCalls.pop()?.resolve({
    ok: true,
    data: { primaryAnswer: 'un attimo unico', grammarNote: 'Try 2', source: 'Fallback AI' },
  });
  await new Promise((r) => setImmediate(r));

  // Dislike #2
  shadow.getElementById('pd-dislike')!.click();
  rt.pendingAiCalls.pop()?.resolve({
    ok: true,
    data: { primaryAnswer: 'un istante unico', grammarNote: 'Try 3', source: 'Fallback AI' },
  });
  await new Promise((r) => setImmediate(r));

  // Dislike #3 -> enters gaveUp state immediately
  shadow.getElementById('pd-dislike')!.click();
  assert.ok(
    shadow.getElementById('pd-attempt')?.textContent.includes('Berhenti (3/3 Dislike)'),
    '3rd Dislike must enter gaveUp state'
  );

  const openPanelBtn = shadow.getElementById('pd-open-correct-panel');
  assert.ok(openPanelBtn, 'gaveUp state must show Buka Panel Koreksi Terpisah trigger');
  openPanelBtn.click();

  const { iframeDoc } = rt.mountPortalIframe();
  const input = iframeDoc.getElementById('fm-correct-input')!;
  rt.typeTextInto(input, 'un momento unico');
  rt.triggerMutation();
  rt.triggerHeartbeats();
  assert.equal(input.value, 'un momento unico');

  iframeDoc.getElementById('fm-correct-save')!.click();
  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, 'un momento unico');
  assert.ok(
    shadow.getElementById('pd-correction-slot')?.textContent.includes('Koreksi tersimpan: un momento unico')
  );
});

test('RUNTIME 9 (#510): After Dislike, advancing to next exercise IMMEDIATELY updates main popup without freezing', async () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-translate">
        <h1 data-test="challenge-header">Write this in Italian</h1>
        <span data-test="hint-sentence" dir="ltr">A unique moment</span>
        <textarea data-test="challenge-translate-input"></textarea>
      </div>
      <button id="duo-continue" data-test="continue-btn">Continue</button>
    </div>
  `;
  rt.bootExtension();
  const shadow = rt.getShadow();
  shadow.getElementById('pd-dislike')!.click();
  rt.pendingAiCalls.pop()?.resolve({
    ok: true,
    data: { primaryAnswer: 'un attimo unico', grammarNote: 'Alt.', source: 'Fallback AI' },
  });
  await new Promise((r) => setImmediate(r));

  // Simulate React updating #root to next exercise
  const rootEl = rt.doc.getElementById('root')!;
  rootEl.innerHTML = `
    <div data-test="challenge challenge-translate">
      <h1 data-test="challenge-header">Write this in Italian</h1>
      <span data-test="hint-sentence" dir="ltr">She feels terrible.</span>
      <textarea data-test="challenge-translate-input"></textarea>
    </div>
  `;
  rt.triggerMutation(rootEl);
  await new Promise((r) => setImmediate(r));

  assert.ok(
    shadow.getElementById('pd-answer')?.textContent.toLowerCase().includes('terribile'),
    `REGRESSION (#510): Popup stayed frozen on old exercise after moving to next challenge! Got: "${shadow.getElementById('pd-answer')?.textContent}"`
  );
});

test('RUNTIME 10 (#525): Leaving /lesson to /learn IMMEDIATELY closes main popup while isolated portal stays open to finish submitting', () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-translate">
        <h1 data-test="challenge-header">Write this in Italian</h1>
        <span data-test="hint-sentence" dir="ltr">A unique moment</span>
        <textarea data-test="challenge-translate-input"></textarea>
      </div>
    </div>
  `;

  rt.bootExtension();
  const shadow = rt.getShadow();
  shadow.getElementById('pd-open-correct')!.click();
  const { iframeDoc } = rt.mountPortalIframe();
  const input = iframeDoc.getElementById('fm-correct-input')!;
  rt.typeTextInto(input, 'un momento unico');

  // User navigates SPA-style from /lesson -> /learn (Duolingo Home, no challenge DOM)
  rt.windowObj.location.pathname = '/learn';
  rt.windowObj.location.href = 'https://www.duolingo.com/learn';
  const rootEl = rt.doc.getElementById('root')!;
  rootEl.innerHTML = `<main><h1>Section 5, Unit 2</h1><a href="/lesson">START</a></main>`;

  // Heartbeat fires -> main overlay MUST be removed immediately while isolated portal stays open!
  rt.triggerHeartbeats();
  assert.equal(
    rt.doc.getElementById('juniors-hints-shadow-host'),
    null,
    'REGRESSION (#525): Main popup stayed stuck open after leaving /lesson to /learn!'
  );
  assert.ok(
    rt.doc.getElementById('juniors-hints-feedback-portal'),
    'Isolated feedback portal must stay open until user submits or closes'
  );

  // User finishes submitting frozen snapshot even after leaving /lesson!
  iframeDoc.getElementById('fm-correct-save')!.click();
  assert.equal(rt.localStore.feedbackLogs.length, 1);
  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, 'un momento unico');
});

test('RUNTIME 11 (#523): Dislike when Duolingo official answer is already visible skips AI retry completely', async () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-translate">
        <h1 data-test="challenge-header">Write this in Italian</h1>
        <span data-test="hint-sentence" dir="ltr">A unique moment</span>
        <textarea data-test="challenge-translate-input">un momento speciale</textarea>
      </div>
    </div>
  `;

  rt.bootExtension();
  const shadow = rt.getShadow();

  // Duolingo Check banner appears with official correct solution
  const rootEl = rt.doc.getElementById('root')!;
  const banner = rt.doc.createElement('div');
  banner.setAttribute('data-test', 'blame blame-incorrect');
  banner.innerHTML = `<h2>Correct solution:</h2><span>Un momento unico.</span>`;
  rootEl.appendChild(banner);
  rt.triggerMutation(rootEl);

  const aiCallsBefore = rt.pendingAiCalls.length;
  shadow.getElementById('pd-dislike')!.click();
  await new Promise((r) => setImmediate(r));

  assert.equal(
    rt.pendingAiCalls.length,
    aiCallsBefore,
    'REGRESSION (#523): Clicking Dislike after official solution appeared must NOT fire AI retry!'
  );
  assert.ok(
    shadow.querySelector('#pd-feedback .feedback-label')?.textContent.includes('evaluasi ulang AI dilewati'),
    'Feedback label must confirm AI retry was skipped because official answer is already available'
  );
  assert.ok(
    shadow.getElementById('pd-context')?.textContent.includes('Solusi resmi Duolingo: Un momento unico.'),
    'Official Duolingo solution must remain visible in popup'
  );
});

test('RUNTIME 12 (#515): Duolingo blame-correct banner visibly renders Solusi resmi Duolingo in popup', () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-translate">
        <h1 data-test="challenge-header">Write this in Italian</h1>
        <span data-test="hint-sentence" dir="ltr">A unique moment</span>
        <textarea data-test="challenge-translate-input">Un momento unico.</textarea>
      </div>
    </div>
  `;

  rt.bootExtension();
  const shadow = rt.getShadow();

  // Duolingo Check banner appears with blame-correct
  const rootEl = rt.doc.getElementById('root')!;
  const banner = rt.doc.createElement('div');
  banner.setAttribute('data-test', 'blame blame-correct');
  banner.innerHTML = `<h2>Nice job!</h2><span>Another correct solution: Un attimo unico.</span>`;
  rootEl.appendChild(banner);
  rt.triggerMutation(rootEl);

  const ctxText = shadow.getElementById('pd-context')?.textContent || '';
  assert.ok(
    ctxText.includes('Solusi resmi Duolingo:'),
    `REGRESSION (#515): Official Duolingo answer must visibly display in #pd-context on blame-correct! Got: "${ctxText}"`
  );
});

test('RUNTIME 13 (#518): fill_blank extracts ONLY missing span when optional pronoun/possessive differs & never leaks full sentence', () => {
  // 1. Direct solverEngine check on real production case #518
  const res = extractMissingBlankParts(
    'Uso la sedia come meglio posso.',
    'Io uso la mia sedia ___ che posso.'
  );
  assert.ok(res, 'Strategy 1.5 must extract missing span when optional Io/mia/che differ');
  assert.equal(res.copyText, 'come meglio');
  assert.deepEqual(res.missingParts, ['come meglio']);

  // 2. Generated dictionary.js runtime check
  const ctx: Record<string, any> = { window: {} };
  ctx.window = ctx;
  vm.runInNewContext(DICT_JS, ctx);
  const dictRes = ctx.JuniorsHintsDict.extractMissingBlankParts(
    'Uso la sedia come meglio posso.',
    'Io uso la mia sedia ___ che posso.'
  );
  assert.ok(dictRes, 'dictionary.js extractMissingBlankParts must extract missing span');
  assert.equal(dictRes.copyText, 'come meglio');

  // 3. Static safety guard: background.js queryPublicTranslationFallback must never leak full sentence for fill_blank
  assert.ok(
    BG_JS.includes('Pengaman wajib fill_blank: JANGAN PERNAH mengembalikan kalimat utuh sebagai primaryAnswer!'),
    'background.js must include fill_blank full-sentence safety net'
  );
});

test('RUNTIME 14 (#566, #569): Story card holds answered question & open Dislike correction box at same element count until Continue adds next element', async () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="stories-element"><span>Vikram: È una festa fantastica!</span></div>
      <div data-test="stories-element"><span>Lin: Dove sono tutti?</span></div>
      <div data-test="stories-element">
        <span>Tocca la parola che significa "zero persone".</span>
        <div>
          <button type="button" data-test="stories-token">mezzo</button>
          <button type="button" data-test="stories-token">Nessuno</button>
          <button type="button" data-test="stories-token">cornetto</button>
        </div>
      </div>
      <button id="duo-cont" data-test="stories-player-continue" disabled>Continue</button>
    </div>
  `;

  rt.bootExtension();
  const shadow = rt.getShadow();

  // Resolve initial AI call for the active Story tap-word question
  assert.ok(rt.pendingAiCalls.length >= 1, 'Active Story question must request AI/fallback');
  rt.pendingAiCalls.pop()!.resolve({
    ok: true,
    data: {
      primaryAnswer: 'zero people',
      grammarNote: 'Terjemahan.',
      source: 'Terjemahan Daring',
    },
  });
  await new Promise((r) => setImmediate(r));

  assert.equal(
    shadow.getElementById('pd-meta')?.textContent.includes('Mode Story · Siaga'),
    false,
    'Active Story tap-word question must not be in standby'
  );

  // User clicks Dislike -> shows #pd-open-correct-panel
  const dislikeBtn = shadow.getElementById('pd-dislike');
  assert.ok(dislikeBtn, 'Dislike button must be visible on active Story question');
  dislikeBtn.click();
  const openPanelBtn = shadow.getElementById('pd-open-correct-panel');
  assert.ok(openPanelBtn, '#pd-open-correct-panel must appear on Dislike');

  // Now user taps "Nessuno" on Duolingo!
  // Duolingo disables all story tokens & enables Continue, while stories-element count STAYS 3!
  const rootEl = rt.doc.getElementById('root')!;
  const tokens = rootEl.querySelectorAll('[data-test="stories-token"]');
  for (const tok of tokens) tok.setAttribute('disabled', 'true');
  const contBtn = rt.doc.getElementById('duo-cont')!;
  contBtn.removeAttribute('disabled');

  rt.triggerMutation(rootEl);
  rt.triggerHeartbeats();

  // CRITICAL (#566, #569): Card MUST STAY on the answered Story question with Dislike & #pd-open-correct-panel intact!
  assert.equal(
    shadow.getElementById('pd-meta')?.textContent.includes('Mode Story · Siaga'),
    false,
    'REGRESSION (#566/#569): Answering Story question wiped active card back to Mode Story · Siaga before Continue!'
  );
  assert.ok(
    shadow.getElementById('pd-dislike'),
    'REGRESSION (#566): Dislike button vanished immediately after answering Story question!'
  );
  assert.ok(
    shadow.getElementById('pd-open-correct-panel'),
    'REGRESSION (#569): Correction panel trigger vanished immediately when user tapped the answer on Duolingo!'
  );

  // Now user clicks Continue and Duolingo appends stories-element #4 (count 3 -> 4)!
  const nextEl = rt.doc.createElement('div');
  nextEl.setAttribute('data-test', 'stories-element');
  nextEl.innerHTML = '<span>Lin: Davvero nessuno è venuto.</span>';
  rootEl.appendChild(nextEl);
  rt.triggerMutation(rootEl);

  // Now it MUST cleanly release into Mode Story · Siaga for the new passive dialogue line!
  assert.ok(
    shadow.getElementById('pd-meta')?.textContent.includes('Mode Story · Siaga'),
    `After Continue appends element #4, popup must transition cleanly to Mode Story · Siaga (got: "${shadow.getElementById('pd-meta')?.textContent}")`
  );
});

test('RUNTIME 15 (#567): Story 4-word arrange ["Vik,", "la", "gente", "se ne va"] with empty drop-zone classifies as word_bank, NOT 1-word fill_blank', () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="stories-element">
        <span>Vikram: Aspetta un secondo!</span>
      </div>
      <div data-test="stories-element">
        <span>Lin:</span>
        <span data-test="stories-blank">___</span>
      </div>
      <div class="story-arrange-bank">
        <button type="button" data-test="vik-challenge-tap-token">Vik,</button>
        <button type="button" data-test="la-challenge-tap-token">la</button>
        <button type="button" data-test="gente-challenge-tap-token">gente</button>
        <button type="button" data-test="se-ne-va-challenge-tap-token">se ne va</button>
      </div>
      <button data-test="stories-player-continue" disabled>Continue</button>
    </div>
  `;

  rt.bootExtension();
  const shadow = rt.getShadow();
  const metaText = shadow.getElementById('pd-meta')?.textContent || '';

  assert.ok(
    metaText.includes('Susun Kata'),
    `REGRESSION (#567): 4-word Story arrange with empty drop-zone must classify as Mode Story · Susun Kata (word_bank), got: "${metaText}"`
  );
  assert.ok(rt.pendingAiCalls.length >= 1, 'Story arrange challenge must send word_bank payload to AI');
  const payload = rt.pendingAiCalls[0].payload;
  assert.equal(payload.challengeType, 'word_bank', 'Payload challengeType must be word_bank, NOT fill_blank');
  assert.deepEqual(Array.from(payload.wordBank), ['Vik,', 'la', 'gente', 'se ne va']);
});

test('RUNTIME 16 (#564, #568, #570): Story speaker avatars, 36-line full context, deduplicated inline choices, and storyEvidence-first schema', () => {
  const rt = createContentRuntime('/lesson');
  // Build 20 dialogue lines using avatar <img alt="Speaker"> (no data-test="speaker-name" text!)
  // Line 1 has the decisive plot fact ("E ho anche assunto un pianista.") far earlier than the old 14-line cutoff!
  const lines: string[] = [
    `<div data-test="stories-element"><img alt="Vikram" src="/avatars/vikram.svg" /><span>E ho anche assunto un pianista per la festa!</span></div>`,
  ];
  for (let i = 2; i <= 19; i++) {
    const speaker = i % 2 === 0 ? 'Lin' : 'Vikram';
    lines.push(
      `<div data-test="stories-element"><img alt="${speaker}" src="/avatars/${speaker.toLowerCase()}.svg" /><span>Dialogo numero ${i} della festa in casa.</span></div>`
    );
  }
  // Element #20: inline tap-word choice with DUPLICATE "mezzo" button
  lines.push(`
    <div data-test="stories-element">
      <span>Tocca la parola che significa "zero persone".</span>
      <div>
        <button type="button" data-test="stories-token">mezzo</button>
        <button type="button" data-test="stories-token">Nessuno</button>
        <button type="button" data-test="stories-token">mezzo</button>
        <button type="button" data-test="stories-token">cornetto</button>
      </div>
    </div>
  `);

  rt.doc.body.innerHTML = `
    <div id="root">
      ${lines.join('\n')}
      <button data-test="stories-player-continue" disabled>Continue</button>
    </div>
  `;

  rt.bootExtension();
  assert.ok(rt.pendingAiCalls.length >= 1, 'Story question must invoke AI with full context');
  const payload = rt.pendingAiCalls[0].payload;

  // 1. Full story context > 16 lines (keeps early plot line #1!)
  assert.ok(
    Array.isArray(payload.storyContext) && payload.storyContext.length >= 19,
    `REGRESSION (#564/#570): storyContext truncated too early (got ${payload.storyContext?.length} lines, expected >= 19)`
  );
  assert.ok(
    payload.storyContext[0].includes('Vikram:') && payload.storyContext[0].includes('assunto un pianista'),
    `REGRESSION (#564): Early speaker/line from avatar alt missing in storyContext[0]: "${payload.storyContext[0]}"`
  );
  assert.ok(
    payload.storyContext[1].startsWith('Lin:'),
    `REGRESSION (#570): Speaker name from <img alt="Lin"> missing in storyContext[1]: "${payload.storyContext[1]}"`
  );

  // 2. Deduplicated inline choices (#568: ["mezzo", "Nessuno", "mezzo", "cornetto"] -> 3 unique)
  assert.deepEqual(
    Array.from(payload.choices),
    ['mezzo', 'Nessuno', 'cornetto'],
    'REGRESSION (#568): Duplicate Story inline choices were not deduplicated!'
  );

  // 3. Server /api/solve responseSchema must require storyEvidence BEFORE primaryAnswer
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const storyEvidenceIdx = serverSource.indexOf('storyEvidence: {');
  const primaryAnswerIdx = serverSource.indexOf('primaryAnswer: {', storyEvidenceIdx);
  assert.ok(storyEvidenceIdx !== -1, 'server.ts must define storyEvidence in Story responseSchema');
  assert.ok(
    primaryAnswerIdx > storyEvidenceIdx,
    'REGRESSION (#564/#570): storyEvidence MUST appear BEFORE primaryAnswer in Story responseSchema!'
  );
});

test('RUNTIME 17 (#552): Word-bank capitalization prefers capitalized tile at sentence start and lowercase mid-sentence', () => {
  const tiles = ['begin', 'children', 'he', 'tonight', 'finished', 'said', 'had', 'how disgusting', 'He'];

  // 1. Core solverEngine alignWordBankToTiles
  const aligned = alignWordBankToTiles('He said he had finished', tiles, 'Diceva che ha finito.');
  assert.deepEqual(
    aligned.wordOrder,
    ['He', 'said', 'he', 'had', 'finished'],
    `REGRESSION (#552): Expected ["He","said","he","had","finished"], got ${JSON.stringify(aligned.wordOrder)}`
  );

  // 2. Generated dictionary.js matchWordBankLocally
  const ctx: Record<string, any> = { window: {} };
  ctx.window = ctx;
  vm.runInNewContext(DICT_JS, ctx);
  const dictMatch = ctx.JuniorsHintsDict.matchWordBankLocally(
    'Diceva che ha finito.',
    'it-en',
    tiles,
    [],
    [{ en: 'He said he had finished.', it: 'Diceva che ha finito.' }]
  );
  assert.ok(dictMatch, 'dictionary.js must match word-bank locally');
  assert.equal(
    dictMatch.answer,
    'He said he had finished',
    `REGRESSION (#552): dictionary.js produced wrong capitalization "${dictMatch.answer}"`
  );
});

test('RUNTIME 18 (#576, #590, #638): Word-bank synonym/article alignment & Story "Complete the next phrase" classification', () => {
  // #576: "interpreter" rescues "performer" tile when prompt is "L'interprete canta molto bene."
  const perfAligned = alignWordBankToTiles(
    'The interpreter sings very well.',
    ['little', 'night', 'sings', 'well', 'performer', 'at', 'The', 'very'],
    "L'interprete canta molto bene."
  );
  assert.deepEqual(
    perfAligned.wordOrder,
    ['The', 'performer', 'sings', 'very', 'well'],
    `REGRESSION (#576): Expected ["The","performer","sings","very","well"], got ${JSON.stringify(perfAligned.wordOrder)}`
  );

  // #590: Italian indefinite article "un'" rescues missing "a" tile ("a travel agency")
  const agencyAligned = alignWordBankToTiles(
    'travel agency',
    ['a', 'February', 'travel', 'am', 'know', 'agency'],
    "un'agenzia di viaggi"
  );
  assert.deepEqual(
    agencyAligned.wordOrder,
    ['a', 'travel', 'agency'],
    `REGRESSION (#590): Expected ["a","travel","agency"], got ${JSON.stringify(agencyAligned.wordOrder)}`
  );

  // #638: Story "Complete the next phrase" with 5 distractor chips MUST NOT classify as word_bank (arrange)
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="stories-element">
        <span>Bea: We should plan a fun weekend!</span>
      </div>
      <div data-test="stories-element">
        <span>Complete the next phrase</span>
      </div>
      <div class="outer-story-choices">
        <button type="button" data-test="drive-challenge-tap-token">drive</button>
        <button type="button" data-test="engine-challenge-tap-token">engine</button>
        <button type="button" data-test="bake-challenge-tap-token">bake</button>
        <button type="button" data-test="river-challenge-tap-token">river</button>
        <button type="button" data-test="party-challenge-tap-token">party</button>
      </div>
      <button data-test="stories-player-continue" disabled>Continue</button>
    </div>
  `;
  rt.bootExtension();
  assert.ok(rt.pendingAiCalls.length >= 1, 'Story #638 question must request AI/fallback');
  assert.notEqual(
    rt.pendingAiCalls[0].payload.challengeType,
    'word_bank',
    'REGRESSION (#638): "Complete the next phrase" must NOT be classified as word_bank (Susun Kata)!'
  );
});

test('RUNTIME 19 (#652, #237): match_pairs auto-click detects CSS-class keyboard selection without double-toggling, handles cognates, and logs insertDebug', async () => {
  const rt = createContentRuntime('/lesson');
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-match">
        <h1 data-test="challenge-header">Seleziona le coppie</h1>
        <div class="match-columns">
          <div class="col-left">
            <button type="button" data-test="ripetere-challenge-tap-token" class="tile"><span>1</span><span data-test="challenge-tap-token-text">ripetere</span></button>
            <button type="button" data-test="clinica-challenge-tap-token" class="tile"><span>2</span><span data-test="challenge-tap-token-text">clinica</span></button>
            <button type="button" data-test="puzzle-challenge-tap-token" class="tile"><span>3</span><span data-test="challenge-tap-token-text">puzzle</span></button>
            <button type="button" data-test="causare-challenge-tap-token" class="tile"><span>4</span><span data-test="challenge-tap-token-text">causare</span></button>
            <button type="button" data-test="hobby-challenge-tap-token" class="tile"><span>5</span><span data-test="challenge-tap-token-text">hobby</span></button>
          </div>
          <div class="col-right">
            <button type="button" data-test="clinic-challenge-tap-token" class="tile"><span>6</span><span data-test="challenge-tap-token-text">clinic</span></button>
            <button type="button" data-test="repeat-challenge-tap-token" class="tile"><span>7</span><span data-test="challenge-tap-token-text">repeat</span></button>
            <button type="button" data-test="hobby-r-challenge-tap-token" class="tile"><span>8</span><span data-test="challenge-tap-token-text">hobby</span></button>
            <button type="button" data-test="cause-challenge-tap-token" class="tile"><span>9</span><span data-test="challenge-tap-token-text">cause</span></button>
            <button type="button" data-test="puzzle-r-challenge-tap-token" class="tile"><span>0</span><span data-test="challenge-tap-token-text">puzzle</span></button>
          </div>
        </div>
      </div>
    </div>
  `;

  // Assign distinct horizontal rects for left vs right columns (mirrors real Duolingo 2-column layout)
  const leftBtns = rt.doc.querySelectorAll('.col-left button');
  const rightBtns = rt.doc.querySelectorAll('.col-right button');
  leftBtns.forEach((b, i) => {
    b._rect = { top: 100 + i * 60, left: 80, right: 260, bottom: 148 + i * 60, width: 180, height: 48 };
  });
  rightBtns.forEach((b, i) => {
    b._rect = { top: 100 + i * 60, left: 420, right: 600, bottom: 148 + i * 60, width: 180, height: 48 };
  });

  // Realistic Duolingo challenge-match state machine:
  // - Selecting a tile ONLY toggles CSS class "selected" (NO aria-pressed="true"!)
  // - Triggering an already-selected tile DESELECTS it (this was the exact #652 double-toggle bug!)
  // - Selecting a valid left+right pair disables both buttons!
  const validPairs: Record<string, string> = {
    ripetere: 'repeat',
    clinica: 'clinic',
    puzzle: 'puzzle',
    causare: 'cause',
    hobby: 'hobby',
  };
  const digitToBtn = new Map<string, MockElement>();
  ['1', '2', '3', '4', '5'].forEach((d, idx) => digitToBtn.set(d, leftBtns[idx]));
  ['6', '7', '8', '9', '0'].forEach((d, idx) => digitToBtn.set(d, rightBtns[idx]));

  let activeLeft: MockElement | null = null;
  let activeRight: MockElement | null = null;
  let deselectCount = 0;

  function labelOf(btn: MockElement) {
    return (btn.querySelector('[data-test="challenge-tap-token-text"]')?.textContent || '').trim().toLowerCase();
  }

  function handleTileActivate(btn: MockElement) {
    if (btn.disabled) return;
    const isLeft = leftBtns.includes(btn);
    if (isLeft) {
      if (activeLeft === btn) {
        btn.classList.remove('selected');
        activeLeft = null;
        deselectCount++;
        return;
      }
      if (activeLeft) activeLeft.classList.remove('selected');
      activeLeft = btn;
      btn.classList.add('selected');
    } else {
      if (activeRight === btn) {
        btn.classList.remove('selected');
        activeRight = null;
        deselectCount++;
        return;
      }
      if (activeRight) activeRight.classList.remove('selected');
      activeRight = btn;
      btn.classList.add('selected');
    }

    if (activeLeft && activeRight) {
      const lTxt = labelOf(activeLeft);
      const rTxt = labelOf(activeRight);
      if (validPairs[lTxt] === rTxt) {
        activeLeft.classList.remove('selected');
        activeRight.classList.remove('selected');
        activeLeft.setAttribute('disabled', 'true');
        activeRight.setAttribute('disabled', 'true');
      } else {
        activeLeft.classList.remove('selected');
        activeRight.classList.remove('selected');
      }
      activeLeft = null;
      activeRight = null;
    }
  }

  [...leftBtns, ...rightBtns].forEach((btn) => {
    btn.addEventListener('click', () => handleTileActivate(btn));
  });
  rt.windowObj.addEventListener('keydown', (ev: MockEvent) => {
    const targetBtn = digitToBtn.get(ev.key);
    if (targetBtn) handleTileActivate(targetBtn);
  });

  rt.bootExtension();
  // Resolve AI response with the exact #652 pairs (including cognates puzzle->puzzle & hobby->hobby)
  if (rt.pendingAiCalls.length > 0) {
    rt.pendingAiCalls.pop()!.resolve({
      ok: true,
      data: {
        primaryAnswer: 'ripetere -> repeat\nclinica -> clinic\npuzzle -> puzzle\ncausare -> cause\nhobby -> hobby',
        matchedPairs: [
          { left: 'ripetere', right: 'repeat' },
          { left: 'clinica', right: 'clinic' },
          { left: 'puzzle', right: 'puzzle' },
          { left: 'causare', right: 'cause' },
          { left: 'hobby', right: 'hobby' },
        ],
        grammarNote: 'Pasangan kata.',
        source: 'Gemini AI',
      },
    });
    await new Promise((r) => setImmediate(r));
  }

  const shadow = rt.getShadow();
  const insertBtn = shadow.getElementById('pd-insert-answer');
  assert.ok(insertBtn, '#pd-insert-answer must be visible for match_pairs');

  insertBtn.click();
  // Drive async sleep() timers to completion
  for (let i = 0; i < 40; i++) {
    rt.flushTimeouts();
    await new Promise((r) => setImmediate(r));
  }

  assert.equal(
    deselectCount,
    0,
    `REGRESSION (#652): Double-toggle deselection happened ${deselectCount} time(s)! Keyboard selection must NOT be followed by a redundant .click().`
  );
  const allBtns = [...leftBtns, ...rightBtns];
  assert.equal(
    allBtns.filter((b) => b.disabled).length,
    10,
    `All 10 match_pairs buttons (including cognates puzzle/hobby) must be disabled after auto-match, got ${allBtns.filter((b) => b.disabled).length}/10`
  );

  // Trigger Like to capture domSnapshot and verify insertDebug is present & serialized by background.js
  shadow.getElementById('pd-like')!.click();
  const logRec = rt.localStore.feedbackLogs[0];
  assert.ok(logRec?.domSnapshot?.insertDebug, 'domSnapshot.insertDebug must be captured after match_pairs auto-click');
  assert.ok(
    logRec.domSnapshot.insertDebug.includes('fill[match,') &&
      logRec.domSnapshot.insertDebug.includes('L5/R5') &&
      logRec.domSnapshot.insertDebug.includes('dis=5') &&
      logRec.domSnapshot.insertDebug.includes('m=K10/C0/P0/F0'),
    `Unexpected insertDebug format: ${logRec.domSnapshot.insertDebug}`
  );

  // Verify background.js summarizeDomSnapshotForUpload keeps insertDebug inside domSummary
  assert.ok(
    BG_JS.includes('snap.insertDebug'),
    'background.js summarizeDomSnapshotForUpload must serialize snap.insertDebug'
  );
});

test('RUNTIME 20 (#120, #652): match_pairs falls back to .click() when keyboard is ignored (including "reading" tile), and logs auto-debug on 0-reaction failure', async () => {
  // Part A: Keyboard ignored, .click() works, AND includes "reading" with aria-label="reading" (previously dropped by isAudioOrIconButton!)
  const rtClick = createContentRuntime('/lesson');
  rtClick.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-match">
        <h1 data-test="challenge-header">Select the matching pairs</h1>
        <div class="col-left">
          <button type="button" data-test="reading-challenge-tap-token" aria-label="reading"><span>1</span><span data-test="challenge-tap-token-text">reading</span></button>
          <button type="button" data-test="play-challenge-tap-token" aria-label="play"><span>2</span><span data-test="challenge-tap-token-text">play</span></button>
        </div>
        <div class="col-right">
          <button type="button" data-test="giocare-challenge-tap-token"><span>6</span><span data-test="challenge-tap-token-text">giocare</span></button>
          <button type="button" data-test="lettura-challenge-tap-token"><span>7</span><span data-test="challenge-tap-token-text">lettura</span></button>
        </div>
      </div>
    </div>
  `;
  const lBtns = rtClick.doc.querySelectorAll('.col-left button');
  const rBtns = rtClick.doc.querySelectorAll('.col-right button');
  lBtns.forEach((b, i) => {
    b._rect = { top: 100 + i * 60, left: 60, right: 240, bottom: 148 + i * 60, width: 180, height: 48 };
  });
  rBtns.forEach((b, i) => {
    b._rect = { top: 100 + i * 60, left: 400, right: 580, bottom: 148 + i * 60, width: 180, height: 48 };
  });

  // NO keydown handler — ONLY click handler!
  let selL: MockElement | null = null;
  let selR: MockElement | null = null;
  const pairsMap: Record<string, string> = { reading: 'lettura', play: 'giocare' };
  const txtOf = (b: MockElement) => (b.querySelector('[data-test="challenge-tap-token-text"]')?.textContent || '').trim().toLowerCase();
  [...lBtns, ...rBtns].forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      if (lBtns.includes(btn)) {
        selL = btn;
        btn.classList.add('selected');
      } else {
        selR = btn;
        btn.classList.add('selected');
      }
      if (selL && selR && pairsMap[txtOf(selL)] === txtOf(selR)) {
        selL.setAttribute('disabled', 'true');
        selR.setAttribute('disabled', 'true');
        selL = null;
        selR = null;
      }
    });
  });

  rtClick.bootExtension();
  if (rtClick.pendingAiCalls.length > 0) {
    rtClick.pendingAiCalls.pop()!.resolve({
      ok: true,
      data: {
        primaryAnswer: 'reading -> lettura\nplay -> giocare',
        matchedPairs: [
          { left: 'reading', right: 'lettura' },
          { left: 'play', right: 'giocare' },
        ],
        grammarNote: 'Pasangan kata.',
        source: 'Gemini AI',
      },
    });
    await new Promise((r) => setImmediate(r));
  }

  rtClick.getShadow().getElementById('pd-insert-answer')!.click();
  for (let i = 0; i < 25; i++) {
    rtClick.flushTimeouts();
    await new Promise((r) => setImmediate(r));
  }

  assert.equal(
    [...lBtns, ...rBtns].filter((b) => b.disabled).length,
    4,
    'REGRESSION (#120): "reading" and "play" tiles must NOT be dropped by isAudioOrIconButton and must match via .click() fallback!'
  );
  rtClick.getShadow().getElementById('pd-like')!.click();
  const clickDebug = rtClick.localStore.feedbackLogs[0]?.domSnapshot?.insertDebug || '';
  assert.ok(
    clickDebug.includes('m=K0/C4/P0/F0') && clickDebug.includes('dis=2'),
    `Expected .click() fallback telemetry m=K0/C4/P0/F0, got: ${clickDebug}`
  );

  // Part B: Completely unresponsive tiles -> honest failure + auto passive diagnostic log written!
  const rtFail = createContentRuntime('/lesson');
  rtFail.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-match">
        <h1 data-test="challenge-header">Select the matching pairs</h1>
        <div class="col-left">
          <button type="button" data-test="casa-challenge-tap-token"><span data-test="challenge-tap-token-text">casa</span></button>
        </div>
        <div class="col-right">
          <button type="button" data-test="house-challenge-tap-token"><span data-test="challenge-tap-token-text">house</span></button>
        </div>
      </div>
    </div>
  `;
  rtFail.doc.querySelector('.col-left button')!._rect = { top: 100, left: 60, right: 240, bottom: 148, width: 180, height: 48 };
  rtFail.doc.querySelector('.col-right button')!._rect = { top: 100, left: 400, right: 580, bottom: 148, width: 180, height: 48 };

  rtFail.bootExtension();
  if (rtFail.pendingAiCalls.length > 0) {
    rtFail.pendingAiCalls.pop()!.resolve({
      ok: true,
      data: {
        primaryAnswer: 'casa -> house',
        matchedPairs: [{ left: 'casa', right: 'house' }],
        grammarNote: 'Pasangan kata.',
        source: 'Gemini AI',
      },
    });
    await new Promise((r) => setImmediate(r));
  }

  rtFail.getShadow().getElementById('pd-insert-answer')!.click();
  for (let i = 0; i < 20; i++) {
    rtFail.flushTimeouts();
    await new Promise((r) => setImmediate(r));
  }

  assert.equal(
    rtFail.localStore.feedbackLogs.length,
    1,
    'When 0 match_pairs tiles react, extension must automatically save a diagnostic log for investigation'
  );
  assert.ok(
    String(rtFail.localStore.feedbackLogs[0]?.userNote || '').includes('Auto-debug match_pairs'),
    `Expected Auto-debug match_pairs userNote, got: ${rtFail.localStore.feedbackLogs[0]?.userNote}`
  );
  assert.ok(
    String(rtFail.localStore.feedbackLogs[0]?.domSnapshot?.insertDebug || '').includes('m=K0/C0/P0/F2'),
    `Expected failure telemetry m=K0/C0/P0/F2, got: ${rtFail.localStore.feedbackLogs[0]?.domSnapshot?.insertDebug}`
  );
});




