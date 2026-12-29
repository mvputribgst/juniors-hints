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
      const m = rest.match(/^\[([a-zA-Z0-9_-]+)(?:(\*|\$|\^)?=["']?([^"'\]]*)["']?)?\]/);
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

  getBoundingClientRect() {
    return { top: 40, left: 40, right: 340, bottom: 90, width: 300, height: 50 };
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
  };
}

// ============================================================================
// LAYER 1: Static Structural Regression Guards on Generated Extension Code
// ============================================================================

test('STATIC INVARIANT: renderPopup captures focus & drafts strictly BEFORE shadow.innerHTML wipe', () => {
  const fnStart = CONTENT_JS.indexOf('function renderPopup(data, options)');
  assert.ok(fnStart !== -1, 'renderPopup must exist in content.js');
  const fnEnd = CONTENT_JS.indexOf('const aiCache = new Map();', fnStart);
  assert.ok(fnEnd > fnStart, 'renderPopup end boundary must exist');
  const fnSlice = CONTENT_JS.slice(fnStart, fnEnd);

  const prevCorrectIdx = fnSlice.indexOf("shadow.getElementById('pd-correct-input')");
  const prevBugIdx = fnSlice.indexOf("shadow.getElementById('pd-bug-note-input')");
  const inPlaceGuardIdx = fnSlice.indexOf('(wasCorrectInputFocused || wasBugNoteFocused)');
  const cardInnerHtmlIdx = fnSlice.indexOf('<div class="card" id="pd-card"');

  assert.ok(prevCorrectIdx !== -1, 'renderPopup must snapshot #pd-correct-input before re-render');
  assert.ok(prevBugIdx !== -1, 'renderPopup must snapshot #pd-bug-note-input before re-render');
  assert.ok(inPlaceGuardIdx !== -1, 'renderPopup must have an in-place update guard while typing');
  assert.ok(cardInnerHtmlIdx !== -1, 'renderPopup must render #pd-card template');

  assert.ok(
    prevCorrectIdx < cardInnerHtmlIdx,
    'REGRESSION: #pd-correct-input MUST be read BEFORE shadow.innerHTML wipes the Shadow DOM!'
  );
  assert.ok(
    prevBugIdx < cardInnerHtmlIdx,
    'REGRESSION: #pd-bug-note-input MUST be read BEFORE shadow.innerHTML wipes the Shadow DOM!'
  );
  assert.ok(
    inPlaceGuardIdx < cardInnerHtmlIdx,
    'REGRESSION: in-place typing guard MUST return BEFORE shadow.innerHTML wipes the Shadow DOM!'
  );

  // Ensure no dead duplicate post-innerHTML lookup re-shadows prevCorrectInput
  const afterHtml = fnSlice.slice(cardInnerHtmlIdx);
  assert.equal(
    afterHtml.includes('const prevCorrectInput ='),
    false,
    'REGRESSION: dead post-innerHTML prevCorrectInput lookup must never be reintroduced'
  );
});

test('STATIC INVARIANT: Shadow host shields keyboard/pointer events and handles both correction & bug inputs', () => {
  assert.ok(CONTENT_JS.includes('jhKeyShielded'), 'ensureOverlay must install host-level keyboard shield');
  assert.ok(CONTENT_JS.includes('function isEditableShadowNode(node)'), 'isEditableShadowNode helper must exist');
  assert.ok(CONTENT_JS.includes("node.id === 'pd-correct-input'"), 'must protect #pd-correct-input');
  assert.ok(CONTENT_JS.includes("node.id === 'pd-bug-note-input'"), 'must protect #pd-bug-note-input');
  assert.ok(CONTENT_JS.includes('function handleBugReportSubmit(data, rawNote)'), 'handleBugReportSubmit must exist');

  // Verify handleBugReportSubmit NEVER writes to Auto-Learn (persistLearnedEntry) or userCorrectAnswer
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
// LAYER 2: Real Runtime Shadow DOM + Event Shield + Async AI Race Tests
// ============================================================================

test('RUNTIME 1: Isi Benar opens focused input, blocks ALL Duolingo keystroke leaks, and submits on Enter', () => {
  const rt = createContentRuntime('/lesson');

  // Mount a realistic Duolingo translate challenge + a hostile Duolingo global shortcut listener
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
  const hostileShortcutHandler = (ev: MockEvent) => {
    // Simulates Duolingo global bubble handler checking target.tagName (which is retargeted to DIV for Shadow DOM!)
    if ((ev.target as MockElement)?.tagName !== 'TEXTAREA' && (ev.target as MockElement)?.tagName !== 'INPUT') {
      leakedEvents.push(`${ev.type}:${ev.key}`);
      duoTextarea.focus(); // Steals focus just like Duolingo!
    }
  };
  rt.doc.addEventListener('keydown', hostileShortcutHandler);
  rt.doc.addEventListener('keyup', hostileShortcutHandler);
  rt.doc.addEventListener('keypress', hostileShortcutHandler);
  rt.windowObj.addEventListener('keydown', hostileShortcutHandler);

  rt.bootExtension();

  const shadow = rt.getShadow();
  const openBtn = shadow.getElementById('pd-open-correct');
  assert.ok(openBtn, 'Isi Benar button must render');
  openBtn.click();

  const input = shadow.getElementById('pd-correct-input');
  assert.ok(input, '#pd-correct-input must mount when Isi Benar is clicked');
  assert.equal(shadow.activeElement, input, '#pd-correct-input must receive focus immediately');

  // Type keys including Duolingo shortcut triggers (digits 1-3, space, letters)
  rt.typeTextInto(input, 'un momento unico 123');

  assert.equal(leakedEvents.length, 0, `Expected 0 leaked keyboard events to Duolingo, got: ${leakedEvents.join(', ')}`);
  assert.equal(shadow.activeElement, input, 'Focus must remain inside #pd-correct-input (never stolen by Duolingo)');
  assert.equal(input.value, 'un momento unico 123');

  // Press Enter to submit
  input.dispatchEvent(new MockEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));

  assert.equal(leakedEvents.length, 0, 'Enter key must not leak to Duolingo');
  assert.equal(rt.localStore.feedbackLogs.length, 1);
  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, 'un momento unico 123');
  assert.ok(
    shadow.getElementById('pd-correction-slot')?.textContent.includes('Koreksi tersimpan: un momento unico 123'),
    'Saved confirmation banner must render after submit'
  );
});

test('RUNTIME 2: Mid-typing async AI completion updates popup IN-PLACE without destroying input or losing focus', async () => {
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

  // Click Dislike -> starts async AI retry (deferred in pendingAiCalls)
  dislikeBtn.click();

  const inputBefore = shadow.getElementById('pd-correct-input');
  assert.ok(inputBefore, '#pd-correct-input must mount immediately (0ms) on Dislike');
  assert.equal(shadow.activeElement, inputBefore, '#pd-correct-input must be focused immediately on Dislike');

  // User starts typing while AI is still thinking
  rt.typeTextInto(inputBefore, 'uno stile real');
  assert.equal(inputBefore.value, 'uno stile real');
  assert.equal(inputBefore.selectionStart, 14);

  // Now simulate Duolingo DOM mutations AND heartbeat ticks while user is typing!
  rt.triggerMutation();
  rt.triggerHeartbeats();
  assert.equal(shadow.getElementById('pd-correct-input'), inputBefore, 'Mutation/heartbeat must NOT replace input');
  assert.equal(shadow.activeElement, inputBefore, 'Mutation/heartbeat must NOT steal focus');

  // Now resolve the async AI retry response right in the middle of typing!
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

  // CRITICAL ASSERTIONS: DOM node identity, focus, caret, and draft MUST all survive!
  assert.equal(
    shadow.getElementById('pd-correct-input'),
    inputBefore,
    'REGRESSION: Async AI completion destroyed #pd-correct-input mid-typing!'
  );
  assert.equal(shadow.activeElement, inputBefore, 'REGRESSION: Async AI completion stole focus mid-typing!');
  assert.equal(inputBefore.value, 'uno stile real', 'REGRESSION: Async AI completion wiped typed text!');
  assert.equal(
    shadow.getElementById('pd-answer')?.textContent,
    'uno stile verosimile',
    'Suggestion box should still update in-place while typing'
  );
  assert.equal(
    shadow.querySelector('#pd-feedback .feedback-label')?.textContent,
    'Jawaban tepat?',
    'Stale AI-loading feedback label should clear in-place once AI finishes'
  );

  // User finishes typing and presses Enter
  rt.typeTextInto(inputBefore, 'istico');
  assert.equal(inputBefore.value, 'uno stile realistico');
  inputBefore.dispatchEvent(new MockEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));

  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, 'uno stile realistico');
});

test('RUNTIME 3: Draft is preserved across full re-render if user temporarily blurs input (e.g. to copy text)', async () => {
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
  shadow.getElementById('pd-dislike')!.click();

  const input = shadow.getElementById('pd-correct-input')!;
  rt.typeTextInto(input, 'il difetto peggiore');
  // User clicks outside input (blur)
  input.blur();
  assert.equal(shadow.activeElement, null);

  // AI retry resolves and triggers a full re-render
  const aiCall = rt.pendingAiCalls.pop()!;
  aiCall.resolve({
    ok: true,
    data: { primaryAnswer: 'il problema peggiore', grammarNote: 'Alt.', source: 'Fallback AI' },
  });
  await Promise.resolve();
  await Promise.resolve();

  const inputAfter = shadow.getElementById('pd-correct-input');
  assert.ok(inputAfter, 'Correction box must stay open after full re-render');
  assert.equal(
    inputAfter.value,
    'il difetto peggiore',
    'REGRESSION: Typed draft was lost during full re-render after blur!'
  );
});

test('RUNTIME 4: Story Mode Dislike on story_line NEVER downgrades to story_standby and keeps typing working', async () => {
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
    'REGRESSION: Dislike on story_line downgraded card back to story_standby and deleted correction input!'
  );
  const input = shadow.getElementById('pd-correct-input');
  assert.ok(input, '#pd-correct-input must remain mounted after Dislike on story_line');
  assert.equal(shadow.activeElement, input, '#pd-correct-input must be focused on story_line Dislike');

  rt.typeTextInto(input, 'This story was really unique!');
  // Resolve retry AI mid-typing -> must NOT wipe input
  rt.pendingAiCalls.pop()?.resolve({
    ok: true,
    data: { primaryAnswer: 'This story was truly special!', grammarNote: 'Retry.', source: 'Fallback AI' },
  });
  await new Promise((r) => setImmediate(r));

  assert.equal(shadow.getElementById('pd-correct-input'), input);
  assert.equal(input.value, 'This story was really unique!');

  shadow.getElementById('pd-correct-save')!.click();
  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, 'This story was really unique!');
});

test('RUNTIME 5: Hidden Lapor Bug modal opens only on click (even on Story Standby), shields typing, and NEVER pollutes Auto-Learn', () => {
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
  rt.doc.addEventListener('keydown', (ev: MockEvent) => leaked.push(ev.key));
  rt.windowObj.addEventListener('keydown', (ev: MockEvent) => leaked.push(ev.key));

  rt.bootExtension();
  const shadow = rt.getShadow();

  // Hidden by default
  assert.equal(shadow.getElementById('pd-bug-modal'), null, 'Bug modal must be hidden by default');
  const openBugBtn = shadow.getElementById('pd-open-bug-modal');
  assert.ok(openBugBtn, 'Lapor Bug button must be available on Mode Story · Siaga');
  assert.equal(openBugBtn.getAttribute('aria-expanded'), 'false');

  // Click Lapor Bug -> modal mounts and focuses textarea
  openBugBtn.click();
  assert.equal(openBugBtn.getAttribute('aria-expanded'), 'true');
  const textarea = shadow.getElementById('pd-bug-note-input');
  assert.ok(textarea, '#pd-bug-note-input must open when Lapor Bug is clicked');
  assert.equal(shadow.activeElement, textarea, '#pd-bug-note-input must receive focus on open');

  // Type bug comment including shortcut keys
  rt.typeTextInto(textarea, 'Soal pilihan story tidak terdeteksi di baris 3');
  assert.equal(leaked.length, 0, 'Keystrokes inside Bug Report modal must NEVER leak to Duolingo');

  // Heartbeat & MutationObserver must NOT disturb typing in Bug Report modal
  rt.triggerMutation();
  rt.triggerHeartbeats();
  assert.equal(shadow.getElementById('pd-bug-note-input'), textarea);
  assert.equal(shadow.activeElement, textarea);

  // Escape closes modal without losing draft
  textarea.dispatchEvent(new MockEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
  assert.equal(shadow.getElementById('pd-bug-modal'), null, 'Escape must close Bug Report modal');

  // Re-open -> draft still preserved -> submit via Ctrl+Enter
  shadow.getElementById('pd-open-bug-modal')!.click();
  const textarea2 = shadow.getElementById('pd-bug-note-input')!;
  assert.equal(textarea2.value, 'Soal pilihan story tidak terdeteksi di baris 3');
  textarea2.dispatchEvent(
    new MockEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, composed: true })
  );

  assert.equal(shadow.getElementById('pd-bug-modal'), null, 'Modal must close after submit');
  assert.ok(
    shadow.getElementById('pd-bug-saved')?.textContent.includes('Soal pilihan story tidak terdeteksi di baris 3'),
    'Saved bug note badge must render'
  );
  assert.equal(rt.localStore.feedbackLogs.length, 1);
  assert.equal(rt.localStore.feedbackLogs[0].userNote, 'Soal pilihan story tidak terdeteksi di baris 3');
  assert.ok(rt.localStore.feedbackLogs[0].promptText.length > 0, 'Fallback promptText must be populated for sync');
  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, undefined, 'Bug note must not set userCorrectAnswer');
  assert.equal(rt.localStore.learnedEntries.length, 0, 'REGRESSION: Bug Report polluted Auto-Learn!');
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

test('RUNTIME 8: 3x Dislike (gaveUp) mounts focused correction box, survives stray mutations/heartbeats, and saves cleanly', async () => {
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

  const input = shadow.getElementById('pd-correct-input');
  assert.ok(input, 'gaveUp state must mount #pd-correct-input immediately');
  assert.equal(shadow.activeElement, input, 'gaveUp state must auto-focus #pd-correct-input');

  rt.typeTextInto(input, 'un momento unico');
  // Stray mutations & heartbeats while typing in gaveUp state must NOT destroy input!
  rt.triggerMutation();
  rt.triggerHeartbeats();
  assert.equal(shadow.getElementById('pd-correct-input'), input);
  assert.equal(shadow.activeElement, input);
  assert.equal(input.value, 'un momento unico');

  shadow.getElementById('pd-correct-save')!.click();
  assert.equal(rt.localStore.feedbackLogs[0].userCorrectAnswer, 'un momento unico');
  assert.ok(
    shadow.getElementById('pd-correction-slot')?.textContent.includes('Koreksi tersimpan: un momento unico')
  );
});

test('RUNTIME 9 (#510): After Dislike auto-focuses empty #pd-correct-input, advancing to next exercise IMMEDIATELY updates popup', async () => {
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

  // Click Dislike -> auto-focuses empty #pd-correct-input
  shadow.getElementById('pd-dislike')!.click();
  const input = shadow.getElementById('pd-correct-input');
  assert.ok(input && shadow.activeElement === input, 'Empty #pd-correct-input is focused after Dislike');
  assert.equal(input.value, '');

  // Resolve in-flight AI retry so session.reevaluating clears
  rt.pendingAiCalls.pop()?.resolve({
    ok: true,
    data: { primaryAnswer: 'un attimo unico', grammarNote: 'Alt.', source: 'Fallback AI' },
  });
  await new Promise((r) => setImmediate(r));

  // User does NOT type into #pd-correct-input; instead Duolingo advances to Exercise 2!
  rt.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-translate">
        <h1 data-test="challenge-header">Write this in Italian</h1>
        <span data-test="hint-sentence" dir="ltr">She feels terrible.</span>
        <textarea data-test="challenge-translate-input"></textarea>
      </div>
    </div>
  `;
  // Note: body.innerHTML replaced root & detached old shadow host in MockDocument, so test realistic SPA mutation on #root!
  // Let's re-run with realistic React #root innerHTML replacement so #juniors-hints-shadow-host stays mounted on body!
  const rt2 = createContentRuntime('/lesson');
  rt2.doc.body.innerHTML = `
    <div id="root">
      <div data-test="challenge challenge-translate">
        <h1 data-test="challenge-header">Write this in Italian</h1>
        <span data-test="hint-sentence" dir="ltr">A unique moment</span>
        <textarea data-test="challenge-translate-input"></textarea>
      </div>
      <button id="duo-continue" data-test="continue-btn">Continue</button>
    </div>
  `;
  rt2.bootExtension();
  const shadow2 = rt2.getShadow();
  shadow2.getElementById('pd-dislike')!.click();
  rt2.pendingAiCalls.pop()?.resolve({
    ok: true,
    data: { primaryAnswer: 'un attimo unico', grammarNote: 'Alt.', source: 'Fallback AI' },
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(shadow2.activeElement?.id, 'pd-correct-input');

  // Simulate React updating #root to next exercise (without even clicking Continue — pure DOM transition!)
  const rootEl = rt2.doc.getElementById('root')!;
  rootEl.innerHTML = `
    <div data-test="challenge challenge-translate">
      <h1 data-test="challenge-header">Write this in Italian</h1>
      <span data-test="hint-sentence" dir="ltr">She feels terrible.</span>
      <textarea data-test="challenge-translate-input"></textarea>
    </div>
  `;
  rt2.triggerMutation(rootEl);
  await new Promise((r) => setImmediate(r));

  assert.ok(
    shadow2.getElementById('pd-answer')?.textContent.toLowerCase().includes('terribile'),
    `REGRESSION (#510): Popup stayed frozen on old exercise after moving to next challenge! Got: "${shadow2.getElementById('pd-answer')?.textContent}"`
  );
  assert.equal(shadow2.activeElement, null, 'Empty old correction input must be blurred on exercise transition');
});

test('RUNTIME 10 (#525): Leaving /lesson to /learn IMMEDIATELY closes popup even when #pd-correct-input is focused', () => {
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
  const input = shadow.getElementById('pd-correct-input')!;
  rt.typeTextInto(input, 'draft lama');
  assert.equal(shadow.activeElement, input);

  // User navigates SPA-style from /lesson -> /learn (Duolingo Home, no challenge DOM)
  rt.windowObj.location.pathname = '/learn';
  rt.windowObj.location.href = 'https://www.duolingo.com/learn';
  const rootEl = rt.doc.getElementById('root')!;
  rootEl.innerHTML = `<main><h1>Section 5, Unit 2</h1><a href="/lesson">START</a></main>`;

  // Heartbeat or mutation fires -> overlay MUST be completely removed!
  rt.triggerHeartbeats();
  assert.equal(
    rt.doc.getElementById('juniors-hints-shadow-host'),
    null,
    'REGRESSION (#525): Popup stayed stuck open after leaving /lesson to /learn!'
  );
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

  // User clicks Dislike -> opens #pd-correct-input
  const dislikeBtn = shadow.getElementById('pd-dislike');
  assert.ok(dislikeBtn, 'Dislike button must be visible on active Story question');
  dislikeBtn.click();
  const corrInput = shadow.getElementById('pd-correct-input');
  assert.ok(corrInput, '#pd-correct-input must open on Dislike');

  // Now user taps "Nessuno" on Duolingo!
  // Duolingo disables all story tokens & enables Continue, while stories-element count STAYS 3!
  const rootEl = rt.doc.getElementById('root')!;
  const tokens = rootEl.querySelectorAll('[data-test="stories-token"]');
  for (const tok of tokens) tok.setAttribute('disabled', 'true');
  const contBtn = rt.doc.getElementById('duo-cont')!;
  contBtn.removeAttribute('disabled');
  // User clicked outside shadow DOM onto Duolingo button -> blur correction input
  corrInput.blur();

  rt.triggerMutation(rootEl);
  rt.triggerHeartbeats();

  // CRITICAL (#566, #569): Card MUST STAY on the answered Story question with Dislike & #pd-correct-input intact!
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
    shadow.getElementById('pd-correct-input'),
    'REGRESSION (#569): Open correction input closed immediately when user tapped the answer on Duolingo!'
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



