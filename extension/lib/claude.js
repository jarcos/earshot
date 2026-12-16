// Two ways to reach Claude:
//  - 'bridge': your Claude subscription, through the Claude Code CLI on this
//    computer (the native messaging host in bridge/). The extension never sees
//    your login: Claude Code uses its own.
//  - 'api': the Anthropic API with your own API key, straight from the panel.
import { MODEL_IDS } from './settings.js';

export const BRIDGE_HOST = 'com.earshot.claude_bridge';
export const BRIDGE_PROTOCOL = 2; // what bridge/host.mjs reports in its pong
export const DEFAULT_EXTENSION_ID = 'ppinplgbilkmdcleedkndddgfealihai'; // from the manifest key

export function askClaude({ settings, model, effort, system, messages, maxTokens = 1500, onDelta, onStatus, signal }) {
  if (settings.backend === 'api') {
    return viaApi({ apiKey: settings.apiKey, model, system, messages, maxTokens, onDelta, signal });
  }
  return viaBridge({ model, effort, system, messages, onDelta, onStatus, signal });
}

// ---------------------------------------------------------------------------
// Anthropic API (streaming)
// ---------------------------------------------------------------------------
async function viaApi({ apiKey, model, system, messages, maxTokens, onDelta, signal }) {
  if (!apiKey) {
    throw new Error('Add your Anthropic API key in Settings, or switch to "My subscription".');
  }
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: MODEL_IDS[model] || model,
      max_tokens: maxTokens,
      system,
      messages,
      stream: true,
    }),
  });

  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).error?.message || detail;
    } catch {
      /* keep statusText */
    }
    throw new Error(`Anthropic API (${res.status}): ${detail}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r/g, '');
    let cut;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const event = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const data = event
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
      if (!data) continue;
      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        continue;
      }
      if (payload.type === 'content_block_delta' && payload.delta?.type === 'text_delta') {
        text += payload.delta.text;
        onDelta?.(payload.delta.text, text);
      } else if (payload.type === 'error') {
        throw new Error(`Anthropic API: ${payload.error?.message || 'error in the response'}`);
      }
    }
  }
  return text;
}

// ---------------------------------------------------------------------------
// Claude Code bridge (native messaging)
// ---------------------------------------------------------------------------
let port = null;
let nextId = 0;
const pending = new Map();

// Errors carry a code so Settings can tell what to show next.
// The bridge's own answers (Claude Code failed, was cancelled…) keep their message.
function hostError({ message, code }) {
  if (!code && /not logged in|please run \/login/i.test(message)) code = 'signed-out';
  return Object.assign(new Error(message), { code });
}

// Chrome couldn't start the bridge or lost it.
function bridgeError(message) {
  let code;
  let text = `Claude Code bridge: ${message}`;
  if (/not found/i.test(message)) {
    code = 'not-installed';
    text = "The Claude Code bridge isn't installed on this computer (see the README), or use an API key.";
  } else if (/forbidden/i.test(message)) {
    code = 'forbidden';
    text =
      "The Claude Code bridge doesn't recognise this extension. Run bridge/install.sh again (see Settings → Claude).";
  } else if (/exited/i.test(message)) {
    code = 'crashed';
    text =
      'The Claude Code bridge closed as it started. Run bridge/install.sh again; if it keeps failing, the reason is in the bridge log (see the README).';
  }
  return Object.assign(new Error(text), { code });
}

function getPort() {
  if (port) return port;
  port = chrome.runtime.connectNative(BRIDGE_HOST);
  port.onMessage.addListener((msg) => {
    const req = pending.get(msg.id);
    if (!req) return;
    switch (msg.type) {
      case 'delta':
        req.text += msg.text;
        req.onDelta?.(msg.text, req.text);
        break;
      case 'status':
        req.onStatus?.(msg.message);
        break;
      case 'login-url':
        req.onUrl?.(msg.url);
        break;
      case 'done':
        pending.delete(msg.id);
        req.resolve(req.text || msg.text || '');
        break;
      case 'pong':
        pending.delete(msg.id);
        req.resolve(msg);
        break;
      case 'error':
        pending.delete(msg.id);
        req.reject(hostError(msg));
        break;
    }
  });
  port.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message || 'the bridge closed';
    port = null;
    for (const req of pending.values()) req.reject(bridgeError(reason));
    pending.clear();
  });
  return port;
}

function send(message, handlers = {}) {
  return new Promise((resolve, reject) => {
    if (handlers.signal?.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }
    const id = `r${++nextId}`;
    pending.set(id, { text: '', resolve, reject, ...handlers });
    try {
      getPort().postMessage({ ...message, id });
    } catch (err) {
      pending.delete(id);
      reject(bridgeError(err.message));
      return;
    }
    handlers.signal?.addEventListener(
      'abort',
      () => {
        if (!pending.has(id)) return;
        pending.delete(id);
        try {
          port?.postMessage({ type: 'cancel', id });
        } catch {
          /* port already gone */
        }
        reject(new DOMException('Cancelled', 'AbortError'));
      },
      { once: true }
    );
  });
}

// Claude Code takes one prompt per run: earlier turns go in as text.
export function flatten(messages) {
  if (messages.length === 1) return messages[0].content;
  const history = messages
    .slice(0, -1)
    .map((m) => `${m.role === 'user' ? 'User' : 'You (Claude)'}: ${m.content}`)
    .join('\n\n');
  return `Earlier conversation with you in this panel:\n\n${history}\n\n---\nThe user's new message:\n${messages.at(-1).content}`;
}

function viaBridge({ model, effort, system, messages, onDelta, onStatus, signal }) {
  return send({ type: 'run', model, effort, system, prompt: flatten(messages) }, { onDelta, onStatus, signal });
}

// Drops the connection when nothing is waiting on it, so the next request starts the bridge afresh.
export function resetBridge() {
  if (!port || pending.size) return;
  try {
    port.disconnect();
  } catch {
    /* already gone */
  }
  port = null;
}

// {protocol, version, auth: {loggedIn, method, email, plan} | null}; rejects with a coded error.
export function pingBridge() {
  return send({ type: 'ping' });
}

// Runs Claude Code's own sign-in (`claude auth login`); resolves once it has finished.
export function bridgeLogin({ onUrl, signal } = {}) {
  return send({ type: 'login' }, { onUrl, signal });
}
