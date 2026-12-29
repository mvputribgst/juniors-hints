// Pure, DOM-free helpers for Duolingo Story Mode classification, arrange-vs-choice
// disambiguation, and compact privacy-safe DOM diagnostic skeleton formatting.
// Shared between server/unit tests and mirrored into the generated extension dictionary.

export type StoryInstructionKind =
  | 'tap_word_meaning'
  | 'arrange_words'
  | 'match_pairs'
  | 'fill_blank'
  | 'comprehension'
  | 'unknown';

export interface StoryInstructionClassification {
  kind: StoryInstructionKind;
  quoted: string;
}

export interface StoryArrangeCheckInput {
  instruction?: string;
  hasBlankTemplate?: boolean;
  blankFixedWordCount?: number;
  tokenTexts: string[];
  hasQuotedWord?: boolean;
  isExplicitRadioGroup?: boolean;
}

export interface StoryDiagnosticBlockSummary {
  relIndex: number; // e.g. -2, -1 (relative to last visible block)
  tag: string;
  dataTest: string;
  headerSnippet?: string;
  controlsSummary: string;
  textLen: number;
  blankCount: number;
  disabledCount: number;
}

export interface StoryDiagnosticMeta {
  totalElements: number;
  continueState: 'enabled' | 'disabled' | 'absent';
  detectedSubtype?: string;
}

function extractQuotedText(text: string): string {
  const s = String(text || '');
  const patterns = [
    /"([^"\n]{1,120})"/,
    /“([^”\n]{1,120})”/,
    /«([^»\n]{1,120})»/,
    /'([^'\n]{1,120})'/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m && m[1] && m[1].trim()) {
      return m[1].trim();
    }
  }
  return '';
}

export function classifyStoryInstruction(instructionText: string): StoryInstructionClassification {
  const raw = String(instructionText || '').replace(/\s+/g, ' ').trim();
  const lower = raw.toLowerCase();
  const quoted = extractQuotedText(raw);

  if (
    /\b(tap the matching pairs|select the matching pairs|match the pairs|tap the pairs|seleziona le coppie|abbina le coppie|tocca le coppie|pasangkan)\b/i.test(
      lower
    )
  ) {
    return { kind: 'match_pairs', quoted };
  }

  if (
    quoted &&
    /\b(tap|select|choose|means|meaning|word|phrase|option|pilih|arti|seleziona|tocca|scegli|significa|parola|frase|opzione)\b/i.test(
      lower
    )
  ) {
    return { kind: 'tap_word_meaning', quoted };
  }

  if (
    /\b(put .* in (?:the )?(?:right |correct )?order|words in (?:the )?(?:right |correct )?order|arrange|tap what you hear|metti .* (?:in ordine|nell'ordine giusto|nel giusto ordine)|parole (?:in ordine|nell'ordine giusto)|riordina|tocca quello che senti|susun kata)\b/i.test(
      lower
    )
  ) {
    return { kind: 'arrange_words', quoted };
  }

  if (
    /___+/.test(raw) ||
    /\b(fill in the blank|missing phrase|missing word|complete the (?:next )?(?:sentence|phrase|dialogue)|completing|completa la (?:prossima )?frase|completa il dialogo|parola mancante|frase mancante|riempi .* spazi|lengkapi kalimat)\b/i.test(
      lower
    )
  ) {
    return { kind: 'fill_blank', quoted };
  }

  if (
    raw.includes('?') ||
    /\b(yes, that's right|no, that's not right|according to|what happens next|what did|why did|where is|who is|secondo la storia|cosa succede|perché|vero o falso)\b/i.test(
      lower
    )
  ) {
    return { kind: 'comprehension', quoted };
  }

  return { kind: 'unknown', quoted };
}

/**
 * Decides whether a group of visible interactive word/phrase buttons in a Duolingo Story
 * active block represents a "Put the words in order" (arrange / word_bank) exercise rather
 * than a multiple-choice / comprehension / fill-in-the-blank exercise.
 */
export function shouldTreatTokensAsArrange(input: StoryArrangeCheckInput): boolean {
  if (!input || input.isExplicitRadioGroup) return false;

  const tokens = Array.isArray(input.tokenTexts)
    ? input.tokenTexts.map((t) => String(t || '').trim()).filter(Boolean)
    : [];
  if (tokens.length < 2) return false;

  const instrRaw = String(input.instruction || '').trim();
  const cls = classifyStoryInstruction(instrRaw);
  if (cls.kind === 'tap_word_meaning' || input.hasQuotedWord) return false;
  if (cls.kind === 'match_pairs') return false;
  if (cls.kind === 'arrange_words') return true;
  if (cls.kind === 'comprehension') return false;
  if (cls.kind === 'fill_blank') {
    const isBareDropZoneOnly =
      /___+/.test(instrRaw) &&
      instrRaw
        .replace(/___+/g, ' ')
        .replace(/^[^:]{1,24}:\s*/, '')
        .replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length < 2;
    if (!isBareDropZoneOnly) return false;
  }

  // Only treat blankTemplate as a real fill-in-the-blank cloze when there are >= 2 fixed words around the blank.
  // A standalone drop-zone ("___" or "Vikram: ___") with 0-1 fixed words is a sentence-arrange slot!
  const hasRealClozeTemplate =
    Boolean(input.hasBlankTemplate) &&
    (typeof input.blankFixedWordCount === 'number' ? input.blankFixedWordCount >= 2 : true);
  if (hasRealClozeTemplate) return false;

  // Heuristic for unlabelled Story arrange trays (e.g., ["pagine", "Sono", "solo", "quaranta"]
  // or ["Vik,", "la", "gente", "se ne va"]):
  // - At least 3 tokens (arrange sentences have >= 3 word/phrase chips; binary Yes/No has 2)
  // - Majority of tokens are 1-2 word fragments (never full multi-word sentence choices)
  // - Not all tokens end with sentence-final punctuation
  if (tokens.length < 3) return false;

  const wordCounts = tokens.map((t) => t.split(/\s+/).filter(Boolean).length);
  const singleWordCount = wordCounts.filter((c) => c === 1).length;
  const shortFragmentCount = wordCounts.filter((c) => c <= 2).length;
  const maxWords = Math.max(...wordCounts);
  const maxLen = Math.max(...tokens.map((t) => t.length));
  const sentenceLikeCount = tokens.filter((t) => /[.!?]$/.test(t) && t.split(/\s+/).length >= 3).length;

  if (sentenceLikeCount >= 2) return false;
  if (maxWords > 4 || maxLen > 28) return false;

  // At least 60% single-word tokens OR (at least 50% single-word AND 75%+ short 1-2 word fragments) -> arrange tray!
  return (
    singleWordCount / tokens.length >= 0.6 ||
    (singleWordCount / tokens.length >= 0.5 && shortFragmentCount / tokens.length >= 0.75)
  );
}

/**
 * Formats a compact, privacy-safe structural snapshot of the active Story DOM blocks
 * suitable for inclusion inside `domSummary` (<= 560 chars) on Dislike logs.
 */
export function formatStoryDiagnosticSkeleton(
  blocks: StoryDiagnosticBlockSummary[],
  meta: StoryDiagnosticMeta
): string {
  const safeTotal = Math.max(0, Math.min(999, Math.floor(meta.totalElements || 0)));
  const cont =
    meta.continueState === 'enabled' || meta.continueState === 'disabled'
      ? meta.continueState
      : 'absent';
  const subtypePart = meta.detectedSubtype
    ? `,sub=${String(meta.detectedSubtype).replace(/[^a-z0-9_-]/gi, '').slice(0, 24)}`
    : '';

  const header = `story[els=${safeTotal},cont=${cont}${subtypePart}]`;
  const blockParts = (Array.isArray(blocks) ? blocks : []).slice(-3).map((b) => {
    const idxLabel = `el[${b.relIndex}]`;
    const tag = String(b.tag || 'div').toLowerCase().slice(0, 12);
    const dt = String(b.dataTest || '-').replace(/\s+/g, '_').slice(0, 36);
    const hdr = b.headerSnippet
      ? `,hdr="${String(b.headerSnippet).replace(/["\r\n]+/g, ' ').trim().slice(0, 48)}"`
      : '';
    const ctrl = b.controlsSummary ? `,ctrl=${String(b.controlsSummary).slice(0, 110)}` : '';
    const extras: string[] = [];
    if (b.blankCount > 0) extras.push(`blk=${b.blankCount}`);
    if (b.disabledCount > 0) extras.push(`dis=${b.disabledCount}`);
    extras.push(`txt=${Math.max(0, Math.floor(b.textLen || 0))}c`);
    return `${idxLabel}:${tag}(${dt})${hdr}${ctrl},${extras.join(',')}`;
  });

  const combined = [header, ...blockParts].join(' | ');
  return combined.slice(0, 560);
}
