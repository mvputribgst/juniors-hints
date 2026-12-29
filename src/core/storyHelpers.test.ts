import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyStoryInstruction,
  shouldTreatTokensAsArrange,
  formatStoryDiagnosticSkeleton,
} from './storyHelpers';
import { sanitizeCompactLogRecord } from './logSyncPayload';
import { getExtensionSourceFiles } from './extensionGenerator';

test('classifyStoryInstruction: recognizes EN & IT tap_word_meaning instructions and extracts target term', () => {
  const itTap = classifyStoryInstruction('Seleziona l\'opzione che significa "adulto".');
  assert.equal(itTap.kind, 'tap_word_meaning');
  assert.equal(itTap.quoted, 'adulto');

  const enTap = classifyStoryInstruction('Tap the option that means "adult".');
  assert.equal(enTap.kind, 'tap_word_meaning');
  assert.equal(enTap.quoted, 'adult');

  const itDouble = classifyStoryInstruction('Tocca la parola che significa «libro».');
  assert.equal(itDouble.kind, 'tap_word_meaning');
  assert.equal(itDouble.quoted, 'libro');
});

test('classifyStoryInstruction: recognizes arrange_words, match_pairs, fill_blank, and comprehension', () => {
  assert.equal(classifyStoryInstruction('Put the words in the right order').kind, 'arrange_words');
  assert.equal(classifyStoryInstruction('Metti le parole nell\'ordine giusto').kind, 'arrange_words');
  assert.equal(classifyStoryInstruction('Tap the matching pairs').kind, 'match_pairs');
  assert.equal(classifyStoryInstruction('Abbina le coppie').kind, 'match_pairs');
  assert.equal(classifyStoryInstruction('Select the missing phrase').kind, 'fill_blank');
  assert.equal(classifyStoryInstruction('Complete the next phrase').kind, 'fill_blank');
  assert.equal(classifyStoryInstruction('Completa la frase').kind, 'fill_blank');
  assert.equal(classifyStoryInstruction('Completa la prossima frase').kind, 'fill_blank');
  assert.equal(classifyStoryInstruction('Why is Junior excited?').kind, 'comprehension');
});

test('shouldTreatTokensAsArrange: detects unlabelled Italian Story word-arrange chips vs comprehension/tap-word', () => {
  // Real log case: "pagine" / "Sono" / "solo" / "quaranta"
  assert.equal(
    shouldTreatTokensAsArrange({
      tokenTexts: ['pagine', 'Sono', 'solo', 'quaranta'],
      instruction: '',
      hasBlankTemplate: false,
      isExplicitRadioGroup: false,
    }),
    true
  );

  // Explicit arrange instruction
  assert.equal(
    shouldTreatTokensAsArrange({
      tokenTexts: ['Io', 'leggo', 'il', 'libro'],
      instruction: 'Put the words in the right order',
      hasBlankTemplate: false,
      isExplicitRadioGroup: false,
    }),
    true
  );

  // Tap word meaning must NEVER be classified as arrange
  assert.equal(
    shouldTreatTokensAsArrange({
      tokenTexts: ['adult', 'child', 'teacher', 'book'],
      instruction: 'Seleziona l\'opzione che significa "adulto".',
      hasBlankTemplate: false,
      isExplicitRadioGroup: false,
    }),
    false
  );

  // Blank cloze must NEVER be classified as arrange
  assert.equal(
    shouldTreatTokensAsArrange({
      tokenTexts: ['un', 'una', 'il'],
      instruction: 'Complete the sentence',
      hasBlankTemplate: true,
      isExplicitRadioGroup: false,
    }),
    false
  );

  // Explicit radio choices must NEVER be classified as arrange
  assert.equal(
    shouldTreatTokensAsArrange({
      tokenTexts: ['Yes', 'No', 'Maybe'],
      instruction: 'Is Junior happy?',
      hasBlankTemplate: false,
      isExplicitRadioGroup: true,
    }),
    false
  );

  // Real log #567: 4-word Story arrange with standalone empty drop-zone ("___" / "Lin: ___", blankFixedWordCount < 2)
  assert.equal(
    shouldTreatTokensAsArrange({
      tokenTexts: ['Vik,', 'la', 'gente', 'se ne va'],
      instruction: 'Metti le parole nell\'ordine giusto',
      hasBlankTemplate: true,
      blankFixedWordCount: 0,
      isExplicitRadioGroup: false,
    }),
    true
  );
  assert.equal(
    shouldTreatTokensAsArrange({
      tokenTexts: ['Vik,', 'la', 'gente', 'se ne va'],
      instruction: '',
      hasBlankTemplate: true,
      blankFixedWordCount: 1,
      isExplicitRadioGroup: false,
    }),
    true
  );

  // Real cloze with >= 2 fixed words must still stay false (fill_blank)
  assert.equal(
    shouldTreatTokensAsArrange({
      tokenTexts: ['un', 'una', 'il', 'lo'],
      instruction: 'Completa la frase',
      hasBlankTemplate: true,
      blankFixedWordCount: 4,
      isExplicitRadioGroup: false,
    }),
    false
  );

  // Real log #638: Story "Complete the next phrase" with 5 distractor word chips must stay fill_blank, NOT arrange_words
  assert.equal(
    shouldTreatTokensAsArrange({
      tokenTexts: ['drive', 'engine', 'bake', 'river', 'party'],
      instruction: 'Complete the next phrase',
      hasBlankTemplate: false,
      isExplicitRadioGroup: false,
    }),
    false
  );

  // Long comprehension sentences must NOT be classified as arrange
  assert.equal(
    shouldTreatTokensAsArrange({
      tokenTexts: [
        'Junior wants to read an adult book.',
        'Eddy forgot his wallet at home.',
        'They are going to the beach today.',
      ],
      instruction: 'What happened in the story?',
      hasBlankTemplate: false,
      isExplicitRadioGroup: false,
    }),
    false
  );
});

test('formatStoryDiagnosticSkeleton: builds compact privacy-safe skeleton within 560 chars', () => {
  const skeleton = formatStoryDiagnosticSkeleton(
    [
      {
        relIndex: -2,
        tag: 'div',
        dataTest: 'stories-element',
        controlsSummary: 'btn:0',
        textLen: 34,
        blankCount: 0,
        disabledCount: 0,
      },
      {
        relIndex: -1,
        tag: 'div',
        dataTest: 'stories-element',
        headerSnippet: 'Metti le parole nell ordine giusto',
        controlsSummary: 'tok:4[pagine|Sono|solo|quaranta]',
        textLen: 26,
        blankCount: 0,
        disabledCount: 0,
      },
    ],
    {
      totalElements: 6,
      continueState: 'disabled',
      detectedSubtype: 'arrange_words',
    }
  );

  assert.ok(skeleton.startsWith('story[els=6,cont=disabled,sub=arrange_words]'));
  assert.ok(skeleton.includes('el[-1]:'));
  assert.ok(skeleton.includes('tok:4'));
  assert.ok(skeleton.includes('pagine'));
  assert.ok(skeleton.length <= 560, `Expected <= 560 chars, got ${skeleton.length}`);
});

test('sanitizeCompactLogRecord: preserves Story DOM diagnostic skeleton up to 900 chars', () => {
  const longDomSummary =
    'page=/stories/it-en | ct=word_bank | story[els=9,cont=disabled,sub=arrange_words] | ' +
    'el[-3]:dt=stories-element,ch=0,tok=0,in=0,btns=[Listen] | ' +
    'el[-2]:dt=stories-element,ch=0,tok=0,in=0,btns=[Listen] | ' +
    'el[-1]:dt=stories-element,ch=0,tok=4,in=0,btns=[pagine,Sono,solo,quaranta] ' +
    'x'.repeat(300);

  const sanitized = sanitizeCompactLogRecord({
    id: 'story_diag_1',
    createdAt: '2026-06-01T10:00:00.000Z',
    challengeType: 'word_bank',
    prompt: 'pagine / Sono / solo / quaranta',
    domSummary: longDomSummary,
  });

  assert.ok(sanitized && sanitized.domSummary, 'Record and domSummary should be accepted');
  assert.ok(sanitized.domSummary.length > 400, 'Story skeleton should not be truncated at 320 chars');
  assert.ok(sanitized.domSummary.length <= 900);
  assert.ok(sanitized.domSummary.includes('story[els=9,cont=disabled,sub=arrange_words]'));
});

test('generated extension scripts include Story Mode Option 1 contracts and parse as valid JS', () => {
  const files = getExtensionSourceFiles('https://juniors-hints.ai.studio');
  const byPath = new Map(files.map((f) => [f.path, f.content]));

  const dictJs = byPath.get('dictionary.js') || '';
  const bgJs = byPath.get('background.js') || '';
  const contentJs = byPath.get('content.js') || '';
  const popupJs = byPath.get('popup.js') || '';
  const optionsJs = byPath.get('options.js') || '';
  const feedbackModalJs = byPath.get('feedback-modal.js') || '';
  const feedbackModalHtml = byPath.get('feedback-modal.html') || '';
  const feedbackModalCss = byPath.get('feedback-modal.css') || '';
  const manifestJson = JSON.parse(byPath.get('manifest.json') || '{}');

  // Syntax check all 6 scripts
  for (const [name, src] of [
    ['dictionary.js', dictJs],
    ['background.js', bgJs],
    ['content.js', contentJs],
    ['popup.js', popupJs],
    ['options.js', optionsJs],
    ['feedback-modal.js', feedbackModalJs],
  ]) {
    assert.doesNotThrow(() => new Function(src), `${name} must parse as valid JavaScript`);
  }

  // Isolated feedback-modal assets are exposed via web_accessible_resources
  const war = manifestJson.web_accessible_resources?.[0]?.resources || [];
  assert.ok(war.includes('feedback-modal.html'));
  assert.ok(war.includes('feedback-modal.js'));
  assert.ok(war.includes('feedback-modal.css'));
  assert.ok(feedbackModalHtml.includes('id="fm-correct-input"'));
  assert.ok(feedbackModalHtml.includes('id="fm-bug-input"'));
  assert.ok(feedbackModalCss.includes('.fm-shell'));

  // dictionary.js exports Story helpers
  assert.ok(dictJs.includes('classifyStoryInstruction'));
  assert.ok(dictJs.includes('shouldTreatTokensAsArrange'));
  assert.ok(dictJs.includes('formatStoryDiagnosticSkeleton'));

  // background.js forwards storySkeleton in summarizeDomSnapshotForUpload
  assert.ok(bgJs.includes('snap.storySkeleton'));

  // content.js implements Option 1 contracts + sibling-widget Story detection + Isolated Feedback Portal
  assert.ok(contentJs.includes('function findActiveStoryScope(root)'));
  assert.ok(contentJs.includes('function captureStoryDiagnosticSkeleton(detected)'));
  assert.ok(contentJs.includes('function getStoryInteractiveChipButtons(container)'));
  assert.ok(contentJs.includes("type: 'story_standby'"));
  assert.ok(contentJs.includes('pd-story-translate-now'));
  assert.ok(contentJs.includes("borderBottomStyle === 'solid'"));
  assert.ok(contentJs.includes('isTrailingActiveNode'));
  assert.ok(contentJs.includes('pd-open-bug-modal'));
  assert.ok(contentJs.includes('juniors-hints-feedback-portal'));
  assert.ok(contentJs.includes('function openFeedbackPortal(mode, data)'));
  assert.ok(contentJs.includes('handleBugReportSubmit'));
  // Zero inline typing inputs inside Shadow DOM!
  assert.equal(contentJs.includes('id="pd-correct-input"'), false);
  assert.equal(contentJs.includes('id="pd-bug-note-input"'), false);

  // dictionary.js includes vocabulary gap fixes
  assert.ok(dictJs.includes('difetto'));
  assert.ok(dictJs.includes('raccolto'));
  assert.ok(dictJs.includes('uno stile realistico'));
  assert.ok(dictJs.includes('un momento unico'));
  assert.ok(dictJs.includes("L'interprete canta molto bene."));
  assert.ok(dictJs.includes("un'agenzia di viaggi"));
});

