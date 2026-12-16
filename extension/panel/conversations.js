// Conversations: one per captured tab, saved locally and listed in the history sheet.
import { $, el, state } from './state.js';
import {
  newConversationId,
  listConversations,
  loadConversation,
  saveConversation,
  deleteConversation,
  getCurrentConversationId,
  setCurrentConversationId,
} from '../lib/history.js';
import { addFeed, clearFeed, notice, showView } from './ui.js';
import { renderTranscript } from './transcript.js';
import { setStatus, stopListening } from './listening.js';

export function hasContent() {
  return state.segments.length > 0 || state.chat.length > 0 || state.notes.length > 0;
}

function plain(text) {
  return String(text || '')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function snapshot() {
  const feed = state.feed
    .filter((i) => i.kind !== 'notice' && !i.streaming)
    .slice(-150)
    .map(({ kind, text, mode, t }) => ({ kind, text, mode, t }));
  const conversation = {
    id: state.conv.id,
    title: state.conv.title,
    tabId: state.conv.tabId,
    startedAt: state.conv.startedAt,
    lang: state.conv.lang,
    segments: state.segments.slice(-5000),
    notes: state.notes.slice(-40),
    chat: state.chat.slice(-40),
    feed,
  };
  const lastNote = state.notes.at(-1)?.text;
  const lastAnswer = state.chat.findLast((m) => m.role === 'assistant')?.content;
  const lastLine = state.segments.at(-1)?.text;
  const summary = {
    title: state.conv.title,
    startedAt: state.conv.startedAt,
    endedAt: state.segments.at(-1)?.t || Date.now(),
    lines: state.segments.length,
    preview: plain(lastNote || lastAnswer || lastLine).slice(0, 140),
  };
  return { conversation, summary };
}

// ------------------------------------------------------------------ saving --
// Saves only when the content changed, so opening or browsing doesn't reorder the history.
let savedSignature = '';
let persistTimer = 0;

function signature() {
  const feed = state.feed.filter((i) => i.kind !== 'notice' && !i.streaming).length;
  const { id, title, lang } = state.conv;
  return [id, title, lang, state.segments.length, state.notes.length, state.chat.length, feed].join('|');
}

export function persistSoon() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 1200);
}

export function persistNow() {
  clearTimeout(persistTimer);
  if (!state.conv.id || !hasContent()) return Promise.resolve();
  const sig = signature();
  if (sig === savedSignature) return Promise.resolve();
  savedSignature = sig;
  const { conversation, summary } = snapshot();
  return saveConversation(conversation, summary);
}

// --------------------------------------------------------------- switching --
function clearConversationView() {
  state.asks.forEach((c) => c.abort());
  state.auto.controller?.abort();
  clearTimeout(state.auto.timer);
  clearFeed();
  state.segments = [];
  state.notes = [];
  state.chat = [];
  state.interim = {};
  state.switchNotice = null;
  Object.assign(state.auto, { inFlight: false, pending: false, lastIndex: 0, lastRunAt: 0, quietUntil: 0 });
}

export async function startNewConversation({ tabId = null, title = '', lang = null } = {}, { save = true } = {}) {
  if (save) await persistNow();
  clearConversationView();
  state.conv = { id: newConversationId(), title, tabId, startedAt: Date.now(), restored: false, lang };
  await setCurrentConversationId(state.conv.id);
  renderTranscript();
  setStatus();
  showView('assistant');
}

function showConversation(data) {
  state.conv = {
    id: data.id,
    title: data.title || '',
    tabId: data.tabId || null,
    startedAt: data.startedAt || Date.now(),
    restored: false,
    lang: data.lang || null,
  };
  state.segments = data.segments || [];
  state.notes = data.notes || [];
  state.chat = data.chat || [];
  for (const item of data.feed || []) addFeed({ ...item, streaming: false });
  savedSignature = signature();
  state.auto.lastIndex = state.segments.length;
  renderTranscript();
  setStatus();
}

export async function openConversation(id) {
  const data = await loadConversation(id);
  if (!data) {
    notice("Can't find that conversation; it may have been deleted.", 'error');
    return;
  }
  if (state.listening) stopListening();
  await persistNow();
  clearConversationView();
  state.receivingConvId = null; // late lines from the stopped capture stay out
  showConversation(data);
  state.conv.restored = true; // "Listen" continues this one, whatever the tab
  await setCurrentConversationId(id);
  showView('assistant');
  notice('Conversation restored. Keep asking about it, or press "Listen" to continue it.');
}

export async function restoreCurrentConversation() {
  const data = await loadConversation(await getCurrentConversationId());
  if (data) {
    showConversation(data);
    return;
  }
  state.conv = { id: newConversationId(), title: '', tabId: null, startedAt: Date.now(), restored: false, lang: null };
  await setCurrentConversationId(state.conv.id);
}

// ---------------------------------------------------------------- history --
function when(ts) {
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return `today, ${time}`;
  if (d.toDateString() === new Date(Date.now() - 86400000).toDateString()) return `yesterday, ${time}`;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}

const TRASH_ICON =
  '<svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d="M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function historyRow(meta) {
  const row = document.createElement('div');
  row.className = `conv-item${meta.id === state.conv.id ? ' current' : ''}`;
  row.dataset.id = meta.id;

  const open = document.createElement('button');
  open.className = 'conv-open';
  const title = document.createElement('span');
  title.className = 'conv-title';
  title.textContent = meta.title || 'Untitled conversation';
  const info = document.createElement('span');
  info.className = 'conv-meta';
  const mins = Math.max(1, Math.round((meta.endedAt - meta.startedAt) / 60000) || 0);
  const parts = [when(meta.startedAt), meta.lines ? `${mins} min · ${meta.lines} lines` : 'no transcript'];
  if (meta.id === state.conv.id) parts.push(state.listening ? 'listening now' : 'open');
  info.textContent = parts.join(' · ');
  const preview = document.createElement('span');
  preview.className = 'conv-preview';
  preview.textContent = meta.preview || '';
  open.append(title, info, preview);

  const del = document.createElement('button');
  del.className = 'conv-del';
  del.title = 'Delete this conversation';
  del.setAttribute('aria-label', 'Delete');
  del.innerHTML = TRASH_ICON;

  row.append(open, del);
  return row;
}

async function renderHistory() {
  const list = await listConversations();
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'muted small history-empty';
    empty.textContent = 'No saved conversations yet.';
    el.historyList.replaceChildren(empty);
    return;
  }
  el.historyList.replaceChildren(...list.map(historyRow));
}

async function onHistoryClick(e) {
  const row = e.target.closest('.conv-item');
  if (!row) return;
  const id = row.dataset.id;
  const del = e.target.closest('.conv-del');
  if (del) {
    // Two clicks to delete, so a slip doesn't lose a meeting.
    if (!del.classList.contains('armed')) {
      del.classList.add('armed');
      del.title = 'Click again to delete';
      setTimeout(() => del.classList.remove('armed'), 3000);
      return;
    }
    await deleteConversation(id);
    if (id === state.conv.id) {
      const keep = state.listening ? { tabId: state.tabId, title: state.tabTitle, lang: state.conv.lang } : {};
      await startNewConversation(keep, { save: false });
      if (state.listening) state.receivingConvId = state.conv.id;
    }
    renderHistory();
    return;
  }
  if (e.target.closest('.conv-open')) {
    el.historySheet.hidden = true;
    if (id !== state.conv.id) await openConversation(id);
  }
}

export function setupConversations() {
  el.historyList.addEventListener('click', onHistoryClick);
  $('#historyBtn').addEventListener('click', () => {
    el.historySheet.hidden = false;
    renderHistory();
  });
  $('#closeHistoryBtn').addEventListener('click', () => (el.historySheet.hidden = true));

  // New conversation; the current one stays in the history. While listening,
  // the same tab keeps being transcribed into the new one.
  $('#newConversationBtn').addEventListener('click', async () => {
    if (!hasContent()) return;
    const keep = state.listening
      ? { tabId: state.tabId, title: state.tabTitle, lang: state.lang.detect ? null : state.lang.current }
      : {};
    await startNewConversation(keep);
    if (state.listening) {
      state.receivingConvId = state.conv.id;
      state.lang.fromIndex = 0;
    }
  });

  // Don't lose the last seconds when the panel closes.
  addEventListener('pagehide', () => persistNow());
}
