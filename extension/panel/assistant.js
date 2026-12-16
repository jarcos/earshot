// Talking to Claude: questions, quick actions and the automatic modes.
import { el, state } from './state.js';
import { askClaude } from '../lib/claude.js';
import { QUICK, autoInstruction, buildSystem, isNothing, mightBeNothing } from '../lib/prompts.js';
import { addFeed, notice, paint, removeFeed, showView } from './ui.js';
import { persistSoon } from './conversations.js';
import { conversationLanguageName } from './language.js';
import { answerLanguageName } from '../lib/lang.js';
import { openSettings, saveSettingsSoon } from './settings-form.js';

function systemPrompt(newFrom = null) {
  return buildSystem({
    settings: state.settings,
    segments: state.segments,
    notes: state.notes,
    listening: state.listening,
    tabTitle: state.conv.title,
    language: conversationLanguageName(),
    answerLanguage: answerLanguageName(state.settings.answerLang),
    newFrom,
  });
}

// The last few turns, starting with a user turn as the API requires.
function chatWindow() {
  const messages = state.chat.slice(-10);
  while (messages.length && messages[0].role !== 'user') messages.shift();
  return messages;
}

// ---------------------------------------------------------------- questions --
export async function ask(prompt, label = null) {
  const content = prompt.trim();
  if (!content) return;
  addFeed({ kind: 'user', text: label || content });
  state.chat.push({ role: 'user', content });
  const item = addFeed({ kind: 'assistant', text: '', streaming: true, t: Date.now() });

  const controller = new AbortController();
  const convId = state.conv.id;
  state.asks.add(controller);
  updateSendButton();
  try {
    const text = await askClaude({
      settings: state.settings,
      model: state.settings.modelAsk,
      system: systemPrompt(),
      messages: chatWindow(),
      maxTokens: 1500,
      signal: controller.signal,
      onDelta: (_, full) => {
        item.text = full;
        item.status = '';
        paint(item);
      },
      onStatus: (status) => {
        item.status = status;
        paint(item);
      },
    });
    if (state.conv.id !== convId) return; // another conversation was opened meanwhile
    item.text = text || item.text || '_(no answer)_';
    item.streaming = false;
    paint(item);
    state.chat.push({ role: 'assistant', content: item.text });
  } catch (err) {
    item.streaming = false;
    if (state.conv.id !== convId) return;
    if (err.name === 'AbortError') {
      item.text = `${item.text || ''}\n\n_(stopped)_`.trim();
      paint(item);
      state.chat.push({ role: 'assistant', content: item.text });
    } else {
      removeFeed(item);
      state.chat.pop();
      notice(
        err.message,
        'error',
        state.settings.backend === 'bridge' ? { label: 'Settings', run: openSettings } : null
      );
    }
  } finally {
    state.asks.delete(controller);
    updateSendButton();
    persistSoon();
  }
}

function updateSendButton() {
  const busy = state.asks.size > 0;
  el.sendBtn.classList.toggle('stop', busy);
  el.sendBtn.title = busy ? 'Stop' : 'Send (Enter)';
  el.sendBtn.setAttribute('aria-label', busy ? 'Stop' : 'Send');
}

function autosize() {
  el.input.style.height = 'auto';
  el.input.style.height = `${Math.min(el.input.scrollHeight, 140)}px`;
}

function submitInput() {
  if (state.asks.size) {
    state.asks.forEach((c) => c.abort());
    return;
  }
  const text = el.input.value;
  if (!text.trim()) return;
  el.input.value = '';
  autosize();
  ask(text);
}

// ---------------------------------------------------------- automatic modes --
function wordsSince(index) {
  return state.segments.slice(index).reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0);
}

export function autoSoon(delay) {
  const mode = state.settings.autoMode;
  if (mode === 'off' || !state.listening) return;
  clearTimeout(state.auto.timer);
  state.auto.timer = setTimeout(maybeRunAuto, delay ?? (mode === 'suggest' ? 1500 : 3000));
}

function maybeRunAuto() {
  const { autoMode: mode, customInstruction, followInterval } = state.settings;
  const auto = state.auto;
  if (mode === 'off' || !state.listening) return;
  if (mode === 'custom' && !customInstruction.trim()) return;
  if (state.lang.detect) return; // until the language is clear, lines may be noise
  if (auto.inFlight) {
    auto.pending = true;
    return;
  }
  const now = Date.now();
  if (now < auto.quietUntil) return;
  const words = wordsSince(auto.lastIndex);
  const since = now - auto.lastRunAt;
  if (mode === 'suggest') {
    if (words < 4) return;
    if (since < 5000) {
      autoSoon(5000 - since);
      return;
    }
  } else {
    if (words < 20) return;
    const gap = Math.max(15, Number(followInterval) || 45) * 1000;
    if (since < gap) {
      autoSoon(gap - since);
      return;
    }
  }
  runAuto(mode);
}

async function runAuto(mode) {
  const auto = state.auto;
  auto.inFlight = true;
  auto.lastRunAt = Date.now();
  const from = auto.lastIndex;
  auto.lastIndex = state.segments.length;

  // The card only appears once it is clear the answer isn't "[NOTHING]".
  const item = { kind: 'auto', mode, text: '', streaming: true, t: Date.now() };
  let shown = false;
  const show = () => {
    if (shown) return paint(item);
    shown = true;
    addFeed(item);
  };

  const controller = new AbortController();
  const convId = state.conv.id;
  auto.controller = controller;
  try {
    const text = await askClaude({
      settings: state.settings,
      model: state.settings.modelAuto,
      effort: 'low',
      system: systemPrompt(from),
      messages: [{ role: 'user', content: autoInstruction(mode, state.settings.customInstruction) }],
      maxTokens: 700,
      signal: controller.signal,
      onDelta: (_, full) => {
        if (state.conv.id !== convId) return;
        item.text = full;
        if (!mightBeNothing(full)) show();
      },
    });
    if (state.conv.id !== convId) return;
    item.streaming = false;
    item.text = text || item.text;
    if (isNothing(item.text) || !item.text.trim()) {
      if (shown) removeFeed(item);
    } else {
      show();
      paint(item);
      state.notes.push({ t: item.t, mode, text: item.text });
    }
  } catch (err) {
    if (shown) removeFeed(item);
    if (err.name !== 'AbortError' && state.conv.id === convId) {
      auto.quietUntil = Date.now() + 60000; // don't repeat the same failure every few seconds
      notice(`Automatic mode paused for a minute: ${err.message}`, 'error');
    }
  } finally {
    auto.inFlight = false;
    auto.controller = null;
    persistSoon();
    if (auto.pending) {
      auto.pending = false;
      autoSoon();
    }
  }
}

export function applyModeUi() {
  const mode = state.settings.autoMode;
  el.autoMode.value = mode;
  el.customRow.hidden = mode !== 'custom';
  el.body.classList.toggle('auto-on', mode !== 'off');
}

export function setupAssistant() {
  el.sendBtn.addEventListener('click', submitInput);
  el.input.addEventListener('input', autosize);
  el.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submitInput();
    }
  });

  document.querySelectorAll('[data-quick]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const quick = QUICK[btn.dataset.quick];
      showView('assistant');
      ask(quick.prompt, quick.label);
    })
  );

  el.autoMode.addEventListener('change', () => {
    state.settings.autoMode = el.autoMode.value;
    saveSettingsSoon();
    applyModeUi();
    state.auto.controller?.abort();
    // Treat the last few lines as new so the mode can react right away.
    Object.assign(state.auto, { lastIndex: Math.max(0, state.segments.length - 4), lastRunAt: 0, quietUntil: 0 });
    if (state.settings.autoMode === 'custom' && !state.settings.customInstruction.trim()) {
      el.customInstruction.focus();
    }
    autoSoon(500);
  });

  el.customInstruction.addEventListener('input', () => {
    state.settings.customInstruction = el.customInstruction.value;
    saveSettingsSoon();
  });

  // Follow and custom modes also check on a timer, so long monologues get notes too.
  setInterval(() => {
    if (state.listening && ['follow', 'custom'].includes(state.settings.autoMode)) maybeRunAuto();
  }, 5000);
}
