// Shared state and element references for the side panel.

export const $ = (selector) => document.querySelector(selector);

export const el = {
  body: document.body,
  levelDot: $('#levelDot'),
  statusText: $('#statusText'),
  listenBtn: $('#listenBtn'),
  listenLabel: $('#listenLabel'),
  langChip: $('#langChip'),
  autoMode: $('#autoMode'),
  customRow: $('#customRow'),
  customInstruction: $('#customInstruction'),
  tabs: document.querySelectorAll('.tab'),
  assistantView: $('#assistantView'),
  transcriptView: $('#transcriptView'),
  transcriptLines: $('#transcriptLines'),
  lineCount: $('#lineCount'),
  emptyState: $('#emptyState'),
  input: $('#input'),
  sendBtn: $('#sendBtn'),
  backendLabel: $('#backendLabel'),
  settingsSheet: $('#settingsSheet'),
  historySheet: $('#historySheet'),
  historyList: $('#historyList'),
};

export const state = {
  settings: null,

  // The conversation on screen. Each tab gets its own; older ones live in the history.
  conv: { id: null, title: '', tabId: null, startedAt: 0, restored: false, lang: null },
  segments: [], // transcript lines: { t, speaker, text }
  interim: {}, // speaker -> provisional text
  notes: [], // automatic notes already shown: { t, mode, text }
  chat: [], // questions asked in the panel: { role, content }
  feed: [], // items in the assistant view

  // Capture
  listening: false,
  starting: false,
  session: null, // AudioSession
  engines: [], // speech-to-text engines
  tabId: null, // tab being captured
  tabTitle: '',
  startedAt: 0,
  receivingConvId: null, // conversation that receives new transcript lines
  retryOnInvoke: false, // start as soon as the toolbar icon grants access
  switchNotice: null,

  // Language of the current capture: `current` is what the recogniser uses,
  // `detect` is true while auto mode is still checking.
  lang: { current: null, detect: false, fromIndex: 0, attempts: 0, inFlight: false, startedAt: 0 },

  // Claude
  asks: new Set(), // AbortControllers of running questions
  auto: { inFlight: false, pending: false, lastIndex: 0, lastRunAt: 0, timer: null, controller: null, quietUntil: 0 },
};
