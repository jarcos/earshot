import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTHING,
  buildSystem,
  isNothing,
  languageCheck,
  mightBeNothing,
  transcriptText,
} from '../extension/lib/prompts.js';

const seg = (text, speaker = 'Tab', t = 0) => ({ t, speaker, text });

test('transcriptText marks where the new part starts', () => {
  const text = transcriptText([seg('a'), seg('b'), seg('c')], { newFrom: 1 });
  const lines = text.split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[1], /NEW since your last note/);
  assert.match(lines[2], /\[Tab\] b$/);
});

test('transcriptText keeps the newest lines when it has to trim', () => {
  const segments = Array.from({ length: 50 }, (_, i) => seg(`line ${i} ${'x'.repeat(40)}`));
  const text = transcriptText(segments, { maxChars: 600 });
  assert.match(text, /earlier lines left out/);
  assert.match(text, /line 49/);
  assert.ok(!text.includes('line 0 '));
  assert.ok(text.length < 700);
});

test('the NEW marker stays visible when the new part starts before the trimmed window', () => {
  const segments = Array.from({ length: 50 }, (_, i) => seg(`line ${i} ${'x'.repeat(40)}`));
  assert.match(transcriptText(segments, { maxChars: 600, newFrom: 2 }), /NEW since your last note/);
});

test('[NOTHING] answers are recognised, also while streaming', () => {
  assert.equal(isNothing(NOTHING), true);
  assert.equal(isNothing(` ${NOTHING}.`), true);
  assert.equal(isNothing('**Question:** when?'), false);
  assert.equal(mightBeNothing('[NOT'), true);
  assert.equal(mightBeNothing(''), true);
  assert.equal(mightBeNothing('**Question'), false);
});

test('buildSystem includes context, language and transcript', () => {
  const system = buildSystem({
    settings: { userContext: 'I am the tech lead.', maxTranscriptChars: 1000 },
    segments: [seg('hello there')],
    notes: [{ t: 0, text: 'earlier note' }],
    listening: true,
    tabTitle: 'Weekly sync',
    language: 'Spanish',
    answerLanguage: 'English',
  });
  assert.match(system, /<context>\nI am the tech lead\.\n<\/context>/);
  assert.match(system, /language of the conversation \(Spanish\)/);
  assert.match(system, /Write in English/);
  assert.match(system, /\[Tab\] hello there/);
  assert.match(system, /earlier note/);
  assert.match(system, /tab: "Weekly sync"/);
});

test('languageCheck explains the misrecognition only for Chrome engine', () => {
  const options = [
    { code: 'en', name: 'English' },
    { code: 'es', name: 'Spanish' },
  ];
  const chrome = languageCheck({ lines: ['hola'], options, current: { name: 'English' } });
  assert.match(chrome.prompt, /recogniser was set to English/);
  assert.match(chrome.prompt, /English \(en\) or Spanish \(es\)/);
  const whisper = languageCheck({ lines: ['hola'], options, current: null });
  assert.ok(!whisper.prompt.includes('recogniser was set'));
});
