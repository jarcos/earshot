// The settings sheet: form binding, saving and the connection test.
import { $, el, state } from './state.js';
import { MODEL_LABELS, saveSettings } from '../lib/settings.js';
import { ANSWER_LANGS, LANGS } from '../lib/lang.js';
import { askClaude, pingBridge } from '../lib/claude.js';
import { warnOnce } from './ui.js';
import { renderLangChip } from './language.js';
import { openMicPermission } from './listening.js';
import { refreshClaudeCode, setupClaudeCode } from './claude-code.js';

// Changes to these only apply when listening starts again.
const CAPTURE_SETTINGS = [
  'sttEngine',
  'lang',
  'autoLang1',
  'autoLang2',
  'includeMic',
  'whisperKey',
  'whisperModel',
  'whisperBaseUrl',
];

let saveTimer = 0;
export function saveSettingsSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveSettings(state.settings), 300);
}

export function openSettings() {
  el.settingsSheet.hidden = false;
  refreshClaudeCode();
}

export function refreshBackendLabel() {
  const s = state.settings;
  const model = MODEL_LABELS[s.modelAsk]?.split(' ')[0] || s.modelAsk;
  const via = s.backend === 'api' ? 'Anthropic API' : 'your subscription (Claude Code)';
  el.backendLabel.textContent = `${model} · ${via}`;
}

function fillOptions(select, entries) {
  select.replaceChildren(
    ...entries.map(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    })
  );
}

function applyVisibility() {
  const s = state.settings;
  document.querySelectorAll('[data-show-backend]').forEach((n) => (n.hidden = n.dataset.showBackend !== s.backend));
  document.querySelectorAll('[data-show-stt]').forEach((n) => (n.hidden = n.dataset.showStt !== s.sttEngine));
  document
    .querySelectorAll('[data-show-lang]')
    .forEach((n) => (n.hidden = (s.lang === 'auto') !== (n.dataset.showLang === 'auto')));
  renderLangChip();
}

export function fillSettingsForm() {
  const s = state.settings;
  document.querySelectorAll('[data-setting]').forEach((input) => {
    const key = input.dataset.setting;
    if (input.type === 'checkbox') input.checked = Boolean(s[key]);
    else input.value = s[key] ?? '';
  });
  document.querySelectorAll('input[name="backend"]').forEach((r) => (r.checked = r.value === s.backend));
  el.customInstruction.value = s.customInstruction || '';
  applyVisibility();
}

async function testConnection() {
  const out = $('#testClaudeResult');
  out.className = 'test-result';
  out.textContent = 'Testing…';
  try {
    let version = '';
    if (state.settings.backend === 'bridge') {
      const pong = await pingBridge();
      version = pong.version ? ` · ${pong.version}` : '';
    }
    const reply = await askClaude({
      settings: state.settings,
      model: 'haiku',
      effort: 'low',
      system: 'Reply with exactly the word you are asked for, nothing else.',
      messages: [{ role: 'user', content: 'Reply only: OK' }],
      maxTokens: 10,
    });
    out.className = 'test-result ok';
    out.textContent = `Works: "${reply.trim().slice(0, 20)}"${version}`;
  } catch (err) {
    out.className = 'test-result bad';
    out.textContent = err.message;
  }
}

export function setupSettingsForm() {
  const models = Object.entries(MODEL_LABELS);
  document.querySelectorAll('select[data-setting^="model"]').forEach((s) => fillOptions(s, models));
  const langs = Object.entries(LANGS).map(([code, l]) => [code, l.label]);
  document.querySelectorAll('select.lang-select').forEach((s) => fillOptions(s, langs));
  fillOptions($('select[data-setting="answerLang"]'), ANSWER_LANGS);

  document.querySelectorAll('[data-setting]').forEach((input) => {
    const onChange = () => {
      const key = input.dataset.setting;
      let value = input.type === 'checkbox' ? input.checked : input.value;
      if (input.type === 'number') value = Number(value) || 0;
      state.settings[key] = value;
      applyVisibility();
      saveSettingsSoon();
      if (state.listening && CAPTURE_SETTINGS.includes(key)) {
        warnOnce('Transcription changes apply the next time you press "Listen".');
      }
    };
    input.addEventListener('input', onChange);
    input.addEventListener('change', onChange);
  });

  document.querySelectorAll('input[name="backend"]').forEach((radio) =>
    radio.addEventListener('change', () => {
      state.settings.backend = radio.value;
      applyVisibility();
      saveSettingsSoon();
      refreshBackendLabel();
      refreshClaudeCode();
    })
  );

  $('#settingsBtn').addEventListener('click', openSettings);
  $('#closeSettingsBtn').addEventListener('click', () => {
    el.settingsSheet.hidden = true;
    refreshBackendLabel();
  });
  $('#testClaudeBtn').addEventListener('click', testConnection);
  setupClaudeCode();
  $('#micPermBtn').addEventListener('click', openMicPermission);
}
