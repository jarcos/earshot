// User settings, kept in chrome.storage.local (private to the extension).
import { LANGS } from './lang.js';

// Second language for auto mode: the browser's own when it is not English.
function browserSecondLanguage() {
  const browser = globalThis.navigator?.language || '';
  if (!browser || browser.startsWith('en')) return 'es-ES';
  if (LANGS[browser]) return browser;
  const sameBase = Object.keys(LANGS).find((code) => code.split('-')[0] === browser.split('-')[0]);
  return sameBase || 'es-ES';
}

export const DEFAULTS = {
  // Claude
  backend: 'bridge', // 'bridge': your subscription through Claude Code · 'api': an Anthropic API key
  apiKey: '',
  modelAsk: 'sonnet', // your questions and the quick buttons
  modelAuto: 'haiku', // automatic modes: fast and cheap
  answerLang: 'auto', // language of Claude's notes and quick answers ('auto': the browser's)

  // Transcription
  sttEngine: 'webspeech', // 'webspeech' (Chrome, free) · 'whisper' (OpenAI-compatible API)
  lang: 'auto', // 'auto' detects between autoLang1 and autoLang2; or a fixed code such as 'en-US'
  autoLang1: 'en-US',
  autoLang2: browserSecondLanguage(),
  lastAutoLang: 'en-US', // where auto mode starts when it knows nothing about the meeting
  whisperBaseUrl: 'https://api.openai.com/v1',
  whisperKey: '',
  whisperModel: 'gpt-4o-mini-transcribe',
  includeMic: false,

  // Behaviour
  userContext: '',
  autoMode: 'off', // 'off' · 'suggest' · 'follow' · 'custom'
  customInstruction: '',
  followInterval: 45, // minimum seconds between notes in follow and custom modes
  maxTranscriptChars: 60000, // transcript sent to Claude; older lines are left out
};

// Model aliases map to these IDs in API mode; Claude Code resolves the aliases itself.
export const MODEL_IDS = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
};

export const MODEL_LABELS = {
  haiku: 'Haiku (fastest)',
  sonnet: 'Sonnet (balanced)',
  opus: 'Opus (most capable)',
};

export async function loadSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...(settings || {}) };
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ settings });
}
