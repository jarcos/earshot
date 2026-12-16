// The assistant feed (questions, answers, automatic notes, notices) and the view tabs.
import { el, state } from './state.js';
import { renderMarkdown } from '../lib/markdown.js';
import { AUTO_LABELS, clock } from '../lib/prompts.js';
import { persistSoon } from './conversations.js';

let feedSeq = 0;

// ---------------------------------------------------------------- scrolling --
function nearBottom(view) {
  return view.scrollHeight - view.scrollTop - view.clientHeight < 90;
}

export function scrollToEnd(view, force = false) {
  if (force || view.stick) view.scrollTop = view.scrollHeight;
}

// -------------------------------------------------------------------- feed --
export function addFeed(item) {
  item.id = ++feedSeq;
  state.feed.push(item);
  el.emptyState.hidden = true;
  const node = document.createElement('div');
  node.dataset.id = item.id;
  item.el = node;
  el.assistantView.appendChild(node);
  paint(item);
  scrollToEnd(el.assistantView, item.kind === 'user');
  persistSoon();
  return item;
}

export function removeFeed(item) {
  if (!item) return;
  item.el?.remove();
  state.feed = state.feed.filter((i) => i !== item);
  el.emptyState.hidden = state.feed.length > 0;
  persistSoon();
}

export function clearFeed() {
  state.feed.forEach((i) => i.el?.remove());
  state.feed = [];
  el.emptyState.hidden = false;
}

const THINKING = '<span class="thinking"><i></i><i></i><i></i></span>';

function actions() {
  const bar = document.createElement('div');
  bar.className = 'msg-actions';
  const copy = document.createElement('button');
  copy.dataset.act = 'copy';
  copy.textContent = 'Copy';
  bar.appendChild(copy);
  return bar;
}

// Re-renders one feed item. Claude's text goes through the escaping Markdown renderer;
// everything else is set as text.
export function paint(item) {
  const node = item.el;
  if (!node) return;
  const body = item.text ? renderMarkdown(item.text) : THINKING;
  node.replaceChildren();

  if (item.kind === 'user') {
    node.className = 'msg user';
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = item.text;
    node.appendChild(bubble);
  } else if (item.kind === 'assistant' || item.kind === 'auto') {
    const isAuto = item.kind === 'auto';
    node.className = isAuto ? `card ${item.mode}` : 'msg assistant';
    if (item.streaming) node.classList.add('streaming');
    if (isAuto) {
      const head = document.createElement('div');
      head.className = 'card-head';
      const label = document.createElement('span');
      label.className = 'card-label';
      label.textContent = AUTO_LABELS[item.mode] || 'Note';
      const time = document.createElement('time');
      time.textContent = clock(item.t);
      head.append(label, time);
      node.appendChild(head);
    }
    const md = document.createElement('div');
    md.className = 'md';
    md.innerHTML = body; // escaped by renderMarkdown
    node.appendChild(md);
    if (item.status && item.streaming) {
      const status = document.createElement('div');
      status.className = 'status-line';
      status.textContent = item.status;
      node.appendChild(status);
    }
    if (!item.streaming) node.appendChild(actions());
  } else if (item.kind === 'notice') {
    node.className = `notice${item.level === 'error' ? ' error' : ''}`;
    const text = document.createElement('span');
    text.className = 'notice-text';
    text.textContent = item.text;
    node.appendChild(text);
    if (item.action) {
      const action = document.createElement('button');
      action.className = 'notice-action';
      action.dataset.act = 'notice-action';
      action.textContent = item.action.label;
      node.appendChild(action);
    }
    const close = document.createElement('button');
    close.dataset.act = 'dismiss';
    close.title = 'Dismiss';
    close.setAttribute('aria-label', 'Dismiss');
    close.textContent = '×';
    node.appendChild(close);
  }
  scrollToEnd(el.assistantView);
}

export function notice(text, level = 'info', action = null) {
  return addFeed({ kind: 'notice', text, level, action, t: Date.now() });
}

// Shows a warning at most once a minute.
const warned = new Map();
export function warnOnce(message) {
  const last = warned.get(message) || 0;
  if (Date.now() - last < 60000) return;
  warned.set(message, Date.now());
  notice(message, 'info');
}

// ------------------------------------------------------------------- views --
export function showView(name) {
  el.tabs.forEach((t) => t.classList.toggle('active', t.dataset.view === name));
  el.assistantView.hidden = name !== 'assistant';
  el.transcriptView.hidden = name !== 'transcript';
  scrollToEnd(name === 'assistant' ? el.assistantView : el.transcriptView, true);
}

export function setupUi() {
  for (const view of [el.assistantView, el.transcriptView]) {
    view.stick = true;
    view.addEventListener('scroll', () => (view.stick = nearBottom(view)));
  }
  el.tabs.forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));

  el.assistantView.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = Number(btn.closest('[data-id]')?.dataset.id);
    const item = state.feed.find((i) => i.id === id);
    if (!item) return;
    if (btn.dataset.act === 'copy') {
      await navigator.clipboard.writeText(item.text);
      btn.textContent = 'Copied';
      setTimeout(() => (btn.textContent = 'Copy'), 1200);
    } else if (btn.dataset.act === 'dismiss') {
      removeFeed(item);
    } else if (btn.dataset.act === 'notice-action') {
      item.action?.run?.();
      removeFeed(item);
    }
  });
}
