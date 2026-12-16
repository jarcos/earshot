// The live transcript: incoming lines, the transcript view and its export.
import { $, el, state } from './state.js';
import { clock } from '../lib/prompts.js';
import { scrollToEnd } from './ui.js';
import { persistSoon } from './conversations.js';
import { maybeCheckLanguage } from './language.js';
import { autoSoon } from './assistant.js';

const EMPTY = 'What is said in the tab will appear here.';

function lineNode(seg, interim = false) {
  const div = document.createElement('div');
  div.className = `line${seg.speaker === 'Me' ? ' me' : ''}${interim ? ' interim' : ''}`;
  const time = document.createElement('time');
  time.textContent = interim ? '' : clock(seg.t).slice(0, 5);
  const body = document.createElement('div');
  const who = document.createElement('span');
  who.className = 'who';
  who.textContent = seg.speaker;
  const text = document.createElement('span');
  text.className = 'text';
  text.textContent = seg.text;
  body.append(who, text);
  div.append(time, body);
  return div;
}

function emptyLine() {
  const p = document.createElement('p');
  p.className = 'empty-line';
  p.textContent = EMPTY;
  return p;
}

let interimNodes = [];

export function renderInterim() {
  interimNodes.forEach((n) => n.remove());
  interimNodes = [];
  for (const [speaker, text] of Object.entries(state.interim)) {
    if (!text) continue;
    const node = lineNode({ speaker, text }, true);
    el.transcriptLines.appendChild(node);
    interimNodes.push(node);
  }
  scrollToEnd(el.transcriptView);
}

export function renderTranscript() {
  el.transcriptLines.replaceChildren(
    ...(state.segments.length ? state.segments.map((s) => lineNode(s)) : [emptyLine()])
  );
  interimNodes = [];
  renderInterim();
  el.lineCount.textContent = state.segments.length ? `· ${state.segments.length}` : '';
}

// A finished line from a transcription engine.
export function onFinal(text, speaker) {
  // Late lines from a stopped capture don't belong to a conversation opened since.
  if (state.receivingConvId !== state.conv.id) return;
  const seg = { t: Date.now(), speaker, text };
  if (!state.segments.length) el.transcriptLines.replaceChildren();
  state.segments.push(seg);
  state.interim[speaker] = '';
  interimNodes.forEach((n) => n.remove());
  interimNodes = [];
  el.transcriptLines.appendChild(lineNode(seg));
  renderInterim();
  el.lineCount.textContent = `· ${state.segments.length}`;
  persistSoon();
  maybeCheckLanguage();
  autoSoon();
}

export function onInterim(text, speaker) {
  state.interim[speaker] = text;
  renderInterim();
}

function transcriptMarkdown() {
  const title = state.conv.title ? ` — ${state.conv.title}` : '';
  const date = new Date(state.segments[0]?.t || Date.now()).toLocaleString();
  const lines = state.segments.map((s) => `**[${clock(s.t)}] ${s.speaker}:** ${s.text}`);
  return `# Transcript${title}\n\n_${date}_\n\n${lines.join('\n\n')}\n`;
}

export function setupTranscriptTools() {
  $('#copyTranscriptBtn').addEventListener('click', async (e) => {
    await navigator.clipboard.writeText(transcriptMarkdown());
    e.target.textContent = 'Copied';
    setTimeout(() => (e.target.textContent = 'Copy'), 1200);
  });

  $('#downloadTranscriptBtn').addEventListener('click', () => {
    const blob = new Blob([transcriptMarkdown()], { type: 'text/markdown' });
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    a.href = URL.createObjectURL(blob);
    a.download = `transcript-${stamp}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
}
