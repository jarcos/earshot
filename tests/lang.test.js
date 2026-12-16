import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGS, answerLanguageName, candidates, langBase, langName, langShort } from '../extension/lib/lang.js';
import { DEFAULTS, MODEL_IDS, MODEL_LABELS } from '../extension/lib/settings.js';

test('language helpers', () => {
  assert.equal(langBase('es-ES'), 'es');
  assert.equal(langShort('en-GB'), 'EN');
  assert.equal(langName('pt-BR'), 'Portuguese');
  assert.equal(langName('xx-YY'), 'xx-YY');
});

test('auto mode needs two different base languages', () => {
  assert.deepEqual(candidates({ autoLang1: 'en-US', autoLang2: 'es-ES' }), ['en-US', 'es-ES']);
  assert.deepEqual(candidates({ autoLang1: 'es-ES', autoLang2: 'es-MX' }), ['es-ES']);
});

test('answer language names', () => {
  assert.equal(answerLanguageName('es'), 'Spanish');
  assert.equal(answerLanguageName('auto').length > 0, true);
});

test('defaults are consistent', () => {
  assert.ok(LANGS[DEFAULTS.autoLang1]);
  assert.ok(LANGS[DEFAULTS.autoLang2]);
  assert.ok(MODEL_IDS[DEFAULTS.modelAsk] && MODEL_LABELS[DEFAULTS.modelAsk]);
  assert.ok(MODEL_IDS[DEFAULTS.modelAuto] && MODEL_LABELS[DEFAULTS.modelAuto]);
  assert.deepEqual(Object.keys(MODEL_IDS), Object.keys(MODEL_LABELS));
});
