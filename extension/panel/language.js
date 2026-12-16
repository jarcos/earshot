// Transcription language: fixed, chosen per conversation, or detected between two.
//
// Chrome's recogniser understands one language at a time. In auto mode Earshot
// starts with the likeliest one, asks Claude after a few lines which language
// people are speaking, and switches (dropping the garbled lines) if needed.
import { el, state } from './state.js';
import { candidates, langBase, langName, langShort, rememberedLang, rememberLang } from '../lib/lang.js';
import { languageCheck } from '../lib/prompts.js';
import { askClaude } from '../lib/claude.js';
import { notice } from './ui.js';
import { renderTranscript } from './transcript.js';
import { persistSoon } from './conversations.js';
import { autoSoon } from './assistant.js';
import { saveSettingsSoon } from './settings-form.js';

export async function chooseStartLang(title) {
  const s = state.settings;
  if (state.conv.lang) return { lang: state.conv.lang, detect: false };
  if (s.lang !== 'auto') return { lang: s.lang, detect: false };
  const options = candidates(s);
  const remembered = await rememberedLang(title).catch(() => null);
  if (remembered && options.includes(remembered)) return { lang: remembered, detect: options.length > 1 };
  const last = options.includes(s.lastAutoLang) ? s.lastAutoLang : options[0];
  return { lang: last, detect: options.length > 1 };
}

export function conversationLanguageName() {
  if (state.conv.lang) return langName(state.conv.lang);
  if (state.settings.lang !== 'auto') return langName(state.settings.lang);
  return '';
}

export function maybeCheckLanguage() {
  const L = state.lang;
  if (!L.detect || L.inFlight || !state.listening) return;
  const lines = state.segments.slice(L.fromIndex);
  const words = lines.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0);
  const needed = 12 * (L.attempts + 1);
  const waitedLong = Date.now() - L.startedAt > 25000 && words >= 5 && L.attempts === 0;
  if (words >= needed || waitedLong) checkLanguage(lines);
}

async function checkLanguage(lines) {
  const L = state.lang;
  const convId = state.conv.id;
  const whisper = state.settings.sttEngine === 'whisper';
  const options = candidates(state.settings);
  L.inFlight = true;
  renderLangChip();

  let answer = '';
  try {
    const { system, prompt } = languageCheck({
      lines: lines.slice(-15).map((s) => s.text),
      options: options.map((code) => ({ code: langBase(code), name: langName(code) })),
      current: whisper ? null : { name: langName(L.current) },
    });
    answer = await askClaude({
      settings: state.settings,
      model: 'haiku',
      effort: 'low',
      system,
      messages: [{ role: 'user', content: prompt }],
      maxTokens: 5,
    });
  } catch {
    // An error counts as an unclear answer.
  }
  L.inFlight = false;
  // Stale: the capture, the conversation or the decision changed meanwhile.
  if (state.lang !== L || state.conv.id !== convId || !state.listening || !L.detect) {
    renderLangChip();
    return;
  }

  const found = options.find((code) => new RegExp(`\\b${langBase(code)}\\b`, 'i').test(answer));
  if (!found) {
    L.attempts++;
    if (L.attempts >= 3) setConversationLang(L.current, { auto: true }); // keep what we have
    renderLangChip();
    return;
  }
  if (found === L.current || whisper) {
    setConversationLang(found, { auto: true });
    return;
  }

  // Recognised in the wrong language: those lines are noise. Take them out; undo puts them back.
  const previous = L.current;
  const removed = state.segments.splice(L.fromIndex);
  state.auto.lastIndex = Math.min(state.auto.lastIndex, state.segments.length);
  renderTranscript();
  setConversationLang(found, { auto: true });
  const dropped = removed.length
    ? ` and removing ${removed.length} garbled line${removed.length === 1 ? '' : 's'}`
    : '';
  notice(`This call is in ${langName(found)}: switching the transcript to ${langName(found)}${dropped}.`, 'info', {
    label: `It was ${langName(previous)}`,
    run: () => {
      setConversationLang(previous, { auto: false });
      state.segments = [...state.segments, ...removed].sort((a, b) => a.t - b.t);
      renderTranscript();
      persistSoon();
    },
  });
}

export function setConversationLang(code, { auto }) {
  state.conv.lang = code;
  state.lang.current = code;
  state.lang.detect = false;
  for (const engine of state.engines) {
    if (engine.setLang) engine.setLang(code);
    else engine.setLanguage?.(langBase(code));
  }
  rememberLang(state.conv.title, code);
  if (auto && state.settings.lang === 'auto') {
    state.settings.lastAutoLang = code;
    saveSettingsSoon();
  }
  renderLangChip();
  persistSoon();
  autoSoon(800); // the automatic modes waited for the language
}

export function renderLangChip() {
  const L = state.lang;
  const fixed = state.settings.lang !== 'auto' ? state.settings.lang : null;
  const code = state.conv.lang || (state.listening ? L.current : null) || fixed;
  const guessing = state.listening && L.detect;
  const whisperGuessing = guessing && state.settings.sttEngine === 'whisper';
  el.langChip.textContent = !code || whisperGuessing ? 'Auto' : langShort(code);
  el.langChip.className = `lang-chip${L.inFlight ? ' checking' : guessing || !code ? ' guess' : ''}`;
  el.langChip.title = guessing
    ? 'Detecting the language of the call… Click to choose it yourself.'
    : code
      ? `Transcribing in ${langName(code)}. Click to change the language of this conversation.`
      : 'Automatic language: detected when listening starts. Click to choose it yourself.';
}

export function setupLanguageChip() {
  el.langChip.addEventListener('click', () => {
    const s = state.settings;
    const options = [...new Set([...candidates(s), ...(s.lang !== 'auto' ? [s.lang] : [])])];
    const current = state.conv.lang || state.lang.current || (s.lang !== 'auto' ? s.lang : null);
    const next = current ? options[(options.indexOf(current) + 1) % options.length] : options[0];
    setConversationLang(next, { auto: false });
    if (state.listening) notice(`Transcribing in ${langName(next)} for this conversation.`);
  });
}
