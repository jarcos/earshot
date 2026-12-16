// Settings → Claude → "My subscription": shows whether the Claude Code bridge is
// installed and who Claude Code is signed in as, and starts Claude Code's own
// sign-in. Installing the bridge is a README step: this card only checks for it.
import { $, el, state } from './state.js';
import { BRIDGE_PROTOCOL, DEFAULT_EXTENSION_ID, bridgeLogin, pingBridge, resetBridge } from '../lib/claude.js';

const POLL_MS = 3000;
const PLANS = { pro: 'Pro', max: 'Max', ultra: 'Ultra', team: 'Team', enterprise: 'Enterprise' };
const SIGN_IN_PAGE = /^https:\/\/([\w-]+\.)*(claude\.ai|claude\.com|anthropic\.com)\//;

let info = null; // the bridge's last pong, or {error}
let signingIn = null; // {controller, url} while Claude Code's sign-in is open
let loginError = '';
let pollTimer = 0;
let checking = false;

function bridgeReady() {
  return Boolean(info && !info.error && (info.protocol || 1) >= BRIDGE_PROTOCOL);
}

function showStep(step, stepState, title, text) {
  step.dataset.state = stepState;
  step.querySelector('.step-title span').textContent = title;
  const p = step.querySelector('.step-text');
  p.textContent = text || '';
  p.hidden = !text;
}

function bridgeProblem({ code, message }) {
  const again = 'Run ./bridge/install.sh again from your copy of Earshot.';
  switch (code) {
    case 'not-installed':
      return ['Install the Claude Code bridge', ''];
    case 'forbidden':
      return [
        "The bridge doesn't know this copy of Earshot",
        chrome.runtime.id === DEFAULT_EXTENSION_ID
          ? again
          : `Run ./bridge/install.sh --id ${chrome.runtime.id} from your copy of Earshot.`,
      ];
    case 'crashed':
      return [
        "The bridge didn't start",
        `${again} If it keeps failing, the reason is in the bridge log (see the README).`,
      ];
    case 'claude-missing':
      return [
        "The bridge can't find Claude Code",
        `Install Claude Code, then ${again.charAt(0).toLowerCase()}${again.slice(1)}`,
      ];
    default:
      return ["The bridge didn't answer", message];
  }
}

function accountText(auth) {
  if (auth.method && auth.method !== 'claude.ai') return `Claude Code is signed in with ${auth.method}.`;
  return auth.plan ? `${PLANS[auth.plan] || auth.plan} plan.` : '';
}

function render() {
  const bridgeStep = $('#bridgeStep');
  const loginStep = $('#loginStep');

  // 1 · the bridge
  $('#bridgeHelp').hidden = true;
  if (!info) showStep(bridgeStep, 'checking', 'Checking the bridge…');
  else if (info.error) {
    const [title, text] = bridgeProblem(info.error);
    showStep(bridgeStep, 'error', title, text);
    $('#bridgeHelp').hidden = info.error.code !== 'not-installed';
  } else if (!bridgeReady()) {
    showStep(
      bridgeStep,
      'error',
      'Update the bridge',
      'This version of Earshot needs a newer one: run ./bridge/install.sh again.'
    );
  } else {
    const version = String(info.version || '').split(' ')[0];
    showStep(bridgeStep, 'done', version ? `Bridge ready · Claude Code ${version}` : 'Bridge ready');
  }

  // 2 · signing in
  const show = { loginBtn: false, loginLink: false, cancelLoginBtn: false, switchAccountBtn: false };
  const auth = bridgeReady() ? info.auth : undefined;
  if (!bridgeReady()) showStep(loginStep, 'off', 'Sign in to Claude');
  else if (signingIn) {
    showStep(
      loginStep,
      'waiting',
      'Finish signing in in your browser',
      "Claude's sign-in page opened in your browser. Come back here when it says you're done."
    );
    show.loginLink = Boolean(signingIn.url);
    show.cancelLoginBtn = true;
    if (signingIn.url) $('#loginLink').href = signingIn.url;
  } else if (auth?.loggedIn) {
    showStep(loginStep, 'done', `Signed in as ${auth.email || 'your Claude account'}`, accountText(auth));
    show.switchAccountBtn = true;
  } else {
    const hint =
      auth === null
        ? 'Couldn\'t check whether Claude Code is signed in. Try "Test connection"; if it fails, sign in here.'
        : "Opens Claude's sign-in page in your browser. Claude Code keeps the login; Earshot never sees it.";
    showStep(loginStep, 'todo', 'Sign in to Claude', loginError || hint);
    show.loginBtn = true;
  }
  for (const [id, visible] of Object.entries(show)) $(`#${id}`).hidden = !visible;
  $('#loginActions').hidden = !Object.values(show).some(Boolean);
}

// Keep checking while the card is open and something is still missing, so
// installing the bridge or signing in elsewhere shows up on its own.
function schedule() {
  clearTimeout(pollTimer);
  const open = !el.settingsSheet.hidden && state.settings.backend === 'bridge';
  if (open && !signingIn && !(bridgeReady() && info.auth?.loggedIn)) {
    pollTimer = setTimeout(refreshClaudeCode, POLL_MS);
  }
}

export async function refreshClaudeCode() {
  if (checking || el.settingsSheet.hidden || state.settings.backend !== 'bridge') return;
  checking = true;
  try {
    info = await pingBridge();
  } catch (err) {
    info = { error: { code: err.code, message: err.message } };
  } finally {
    checking = false;
  }
  // A bridge reinstalled while this panel was open only shows up on a new connection.
  if (!bridgeReady()) resetBridge();
  render();
  schedule();
}

async function signIn() {
  loginError = '';
  const controller = new AbortController();
  signingIn = { controller, url: '' };
  render();
  try {
    await bridgeLogin({
      signal: controller.signal,
      onUrl: (url) => {
        if (signingIn?.controller !== controller || !SIGN_IN_PAGE.test(url)) return;
        signingIn.url = url;
        render();
      },
    });
  } catch (err) {
    if (err.name !== 'AbortError') loginError = err.message;
  } finally {
    if (signingIn?.controller === controller) signingIn = null;
  }
  await refreshClaudeCode();
}

export function setupClaudeCode() {
  const homepage = chrome.runtime.getManifest().homepage_url || 'https://github.com/jarcos/earshot';
  $('#readmeLink').href = `${homepage}#1-install`;
  $('#loginBtn').addEventListener('click', signIn);
  $('#switchAccountBtn').addEventListener('click', signIn);
  $('#cancelLoginBtn').addEventListener('click', () => signingIn?.controller.abort());
  // Back from the terminal or the browser: check right away.
  window.addEventListener('focus', () => {
    if (!el.settingsSheet.hidden) refreshClaudeCode();
  });
  render();
}
