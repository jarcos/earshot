import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isHallucination } from '../extension/lib/transcribe.js';
import { flatten } from '../extension/lib/claude.js';

test('typical Whisper hallucinations on silence are filtered', () => {
  for (const text of [
    'Subtítulos realizados por la comunidad de Amara.org',
    'Thanks for watching!',
    '...',
    'Gracias.',
  ]) {
    assert.equal(isHallucination(text), true, text);
  }
  for (const text of ['Thanks for the update on the rate limiter', 'Gracias por el resumen, sigo yo']) {
    assert.equal(isHallucination(text), false, text);
  }
});

test('the Claude Code bridge gets earlier turns as text', () => {
  assert.equal(flatten([{ role: 'user', content: 'only' }]), 'only');
  const text = flatten([
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'answer' },
    { role: 'user', content: 'second' },
  ]);
  assert.match(text, /User: first/);
  assert.match(text, /You \(Claude\): answer/);
  assert.match(text, /new message:\nsecond$/);
});
