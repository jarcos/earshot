// Capturing a tab: start/stop, the status line, and requests from the toolbar icon or shortcut.
import { el, state } from './state.js';
import { AudioSession } from '../lib/audio.js';
import { WebSpeechEngine, WhisperEngine } from '../lib/transcribe.js';
import { langBase } from '../lib/lang.js';
import { notice, removeFeed, showView, warnOnce } from './ui.js';
import { onFinal, onInterim, renderInterim } from './transcript.js';
import { hasContent, openConversation, persistSoon, startNewConversation } from './conversations.js';
import { chooseStartLang, renderLangChip } from './language.js';
import { openSettings } from './settings-form.js';

export function setStatus() {
  renderLangChip();
  el.body.classList.toggle('listening', state.listening);
  el.listenBtn.disabled = state.starting;
  if (state.starting) {
    el.listenLabel.textContent = 'Connecting…';
    el.statusText.textContent = 'Getting the audio…';
  } else if (state.listening) {
    el.listenLabel.textContent = 'Stop listening';
    const mins = Math.floor((Date.now() - state.startedAt) / 60000);
    el.statusText.textContent = `Listening${state.tabTitle ? ` · ${state.tabTitle}` : ''} · ${mins} min`;
  } else {
    el.listenLabel.textContent = 'Listen to tab';
    el.statusText.textContent = hasContent()
      ? `${state.conv.title || 'Conversation'} · ${state.segments.length} lines`
      : 'New conversation · not listening';
  }
}

export function openMicPermission() {
  chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
}

async function findTab(tabIdHint) {
  try {
    if (tabIdHint) return await chrome.tabs.get(tabIdHint);
    return (await chrome.tabs.query({ active: true, currentWindow: true }))[0] || null;
  } catch {
    return null;
  }
}

function createEngines(session, start) {
  const s = state.settings;
  const callbacks = {
    onFinal,
    onInterim,
    onWarn: (msg) => warnOnce(msg),
    onFatal: (msg) => {
      notice(msg, 'error', { label: 'Settings', run: openSettings });
      stopListening();
    },
  };

  if (s.sttEngine === 'whisper') {
    const options = {
      baseUrl: s.whisperBaseUrl,
      apiKey: s.whisperKey,
      model: s.whisperModel || 'gpt-4o-mini-transcribe',
      // While auto mode is still checking, the service detects the language itself.
      language: start.detect ? '' : langBase(start.lang),
      ...callbacks,
    };
    const engines = [
      new WhisperEngine({ stream: session.tabStream, analyser: session.tabAnalyser, speaker: 'Tab', ...options }),
    ];
    if (session.micStream) {
      engines.push(
        new WhisperEngine({ stream: session.micStream, analyser: session.micAnalyser, speaker: 'Me', ...options })
      );
    }
    return engines;
  }

  // Chrome's recogniser takes a single track: with the microphone on, both are mixed.
  const mixed = Boolean(session.micStream);
  const track = mixed ? session.mixedTrack() : session.tabStream.getAudioTracks()[0];
  return [new WebSpeechEngine({ track, lang: start.lang, speaker: mixed ? 'Mixed' : 'Tab', ...callbacks })];
}

export async function startListening(tabIdHint) {
  if (state.listening || state.starting) return;
  const s = state.settings;
  if (s.sttEngine === 'whisper' && !s.whisperKey) {
    notice(
      'The transcription service needs a key (Settings → Transcription), or switch the engine to Chrome.',
      'error',
      {
        label: 'Open settings',
        run: openSettings,
      }
    );
    return;
  }

  state.starting = true;
  setStatus();
  const tab = await findTab(tabIdHint);
  if (!tab) {
    state.starting = false;
    setStatus();
    notice("Can't find the active tab.", 'error');
    return;
  }

  const session = new AudioSession();
  try {
    await session.start({ tabId: tab.id, includeMic: s.includeMic });
  } catch (err) {
    session.stop();
    state.starting = false;
    setStatus();
    // Clicking the toolbar icon on that tab grants access: then start on our own.
    state.retryOnInvoke = err.code === 'not-invoked';
    notice(err.message, 'error');
    return;
  }
  state.retryOnInvoke = false;

  try {
    // Another tab gets a conversation of its own, unless this one was picked from the history.
    const tabTitle = (tab.title || '').slice(0, 80);
    if (hasContent() && !state.conv.restored && state.conv.tabId && state.conv.tabId !== tab.id) {
      await startNewConversation({ tabId: tab.id, title: tabTitle });
    } else {
      state.conv.tabId = tab.id;
      if (!state.conv.title) state.conv.title = tabTitle;
    }
    state.conv.restored = false;
    state.receivingConvId = state.conv.id;

    const start = await chooseStartLang(tabTitle);
    state.lang = {
      current: start.lang,
      detect: start.detect,
      fromIndex: state.segments.length,
      attempts: 0,
      inFlight: false,
      startedAt: Date.now(),
    };

    Object.assign(state, {
      session,
      tabId: tab.id,
      tabTitle,
      startedAt: Date.now(),
      listening: true,
      starting: false,
    });
    state.auto.lastIndex = state.segments.length;
    state.auto.lastRunAt = 0;

    if (s.includeMic && session.micError) {
      notice("Earshot can't use your microphone, so it is only listening to the tab.", 'info', {
        label: 'Allow microphone',
        run: openMicPermission,
      });
    }

    state.engines = createEngines(session, start);
    state.engines.forEach((engine) => engine.start());

    session.onEnded(() => {
      if (!state.listening) return;
      notice('The tab stopped sending audio (it was closed or the capture ended).');
      stopListening();
    });

    if (session.suspended) {
      notice('Chrome paused the tab sound. Click to keep hearing and transcribing it.', 'info', {
        label: 'Resume sound',
        run: () => session.resume(),
      });
    }

    setStatus();
    startMeter();
    persistSoon();
  } catch (err) {
    // Never leave a capture running behind a broken start.
    state.listening = true;
    state.session = session;
    stopListening();
    notice(`Couldn't start listening: ${err.message}`, 'error');
  }
}

export function stopListening() {
  if (!state.listening) return;
  state.engines.forEach((engine) => engine.stop());
  state.engines = [];
  // Let the engines flush their last piece before the tracks stop.
  const session = state.session;
  setTimeout(() => session?.stop(), 400);
  state.session = null;
  state.listening = false;
  state.starting = false;
  state.interim = {};
  clearTimeout(state.auto.timer);
  renderInterim();
  setStatus();
  persistSoon();
}

// Level meter on the status dot, plus a status refresh every 15 s.
let meterFrame = 0;
let lastStatusPaint = 0;
function startMeter() {
  cancelAnimationFrame(meterFrame);
  const tick = (now) => {
    if (!state.listening || !state.session) {
      el.levelDot.style.setProperty('--level', 0);
      return;
    }
    const level = Math.min(1, state.session.level() * 12);
    el.levelDot.style.setProperty('--level', level.toFixed(2));
    if (now - lastStatusPaint > 15000) {
      lastStatusPaint = now;
      setStatus();
    }
    meterFrame = requestAnimationFrame(tick);
  };
  meterFrame = requestAnimationFrame(tick);
}

// ------------------------------------------------ toolbar icon and shortcut --
async function tabTitleOf(tabId, max = 80) {
  try {
    return ((await chrome.tabs.get(tabId)).title || '').slice(0, max);
  } catch {
    return '';
  }
}

async function offerSwitch(tabId) {
  const title = await tabTitleOf(tabId, 60);
  removeFeed(state.switchNotice);
  state.switchNotice = notice(
    `Still listening to "${state.tabTitle || 'the other tab'}". Switch to ${title ? `"${title}"` : 'this tab'}? ` +
      'A new conversation starts; the current one stays in the history.',
    'info',
    { label: 'Listen to this one', run: () => handleInvoke({ type: 'capture-request', tabId }) }
  );
  showView('assistant');
}

async function freshConversationFor(tabId) {
  const title = await tabTitleOf(tabId);
  const previous = { id: state.conv.id, title: state.conv.title };
  await startNewConversation({ tabId, title });
  notice(`New conversation for this tab. "${previous.title || 'The previous one'}" is in the history.`, 'info', {
    label: 'Go back to it',
    run: () => openConversation(previous.id),
  });
}

export function handleInvoke({ type, tabId }) {
  // Icon clicked on another tab while listening: offer to switch.
  if (type === 'action-clicked' && state.listening && state.tabId !== tabId) {
    offerSwitch(tabId);
    return;
  }
  // Icon clicked on another tab while idle: that tab starts with a clean conversation.
  if (type === 'action-clicked' && !state.listening && !state.retryOnInvoke) {
    if (hasContent() && !state.conv.restored && state.conv.tabId !== tabId) freshConversationFor(tabId);
    return;
  }
  const wanted = type === 'capture-request' || state.retryOnInvoke;
  if (!wanted || (state.listening && state.tabId === tabId)) return;
  state.retryOnInvoke = false;
  removeFeed(state.switchNotice);
  state.switchNotice = null;
  const wasListening = state.listening;
  if (wasListening) stopListening();
  setTimeout(() => startListening(tabId), wasListening ? 500 : 0);
}

export function setupListening() {
  el.listenBtn.addEventListener('click', () => (state.listening ? stopListening() : startListening()));

  // Messages from background.js (toolbar icon and keyboard shortcut).
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg?.type !== 'capture-request' && msg?.type !== 'action-clicked') return;
    chrome.storage.session.remove('pendingInvoke').catch(() => {});
    handleInvoke(msg);
  });
}

// The panel may have been opened by the icon or shortcut before it could receive messages.
export async function handlePendingInvoke() {
  const { pendingInvoke } = await chrome.storage.session.get('pendingInvoke').catch(() => ({}));
  if (pendingInvoke && Date.now() - pendingInvoke.at < 10000) {
    chrome.storage.session.remove('pendingInvoke').catch(() => {});
    handleInvoke(pendingInvoke);
  }
}
