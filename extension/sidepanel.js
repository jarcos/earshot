// Side panel entry point: wires the modules up and restores the last conversation.
import { state } from './panel/state.js';
import { loadSettings } from './lib/settings.js';
import { BRIDGE_PROTOCOL, pingBridge } from './lib/claude.js';
import { notice, setupUi } from './panel/ui.js';
import { setupTranscriptTools } from './panel/transcript.js';
import { restoreCurrentConversation, setupConversations } from './panel/conversations.js';
import { setupLanguageChip } from './panel/language.js';
import { handlePendingInvoke, setStatus, setupListening } from './panel/listening.js';
import { applyModeUi, setupAssistant } from './panel/assistant.js';
import { fillSettingsForm, openSettings, refreshBackendLabel, setupSettingsForm } from './panel/settings-form.js';

async function init() {
  state.settings = await loadSettings();

  setupUi();
  setupTranscriptTools();
  setupConversations();
  setupLanguageChip();
  setupListening();
  setupAssistant();
  setupSettingsForm();

  fillSettingsForm();
  applyModeUi();
  refreshBackendLabel();
  await restoreCurrentConversation();
  setStatus();
  await handlePendingInvoke();

  // With the subscription option, say early if Claude Code isn't ready yet.
  if (state.settings.backend === 'bridge') {
    const nudge = () =>
      notice("Claude Code isn't ready yet: Settings → Claude shows what's missing. Or use an API key.", 'info', {
        label: 'Open Settings',
        run: openSettings,
      });
    pingBridge()
      .then((info) => {
        if ((info.protocol || 1) < BRIDGE_PROTOCOL || info.auth?.loggedIn === false) nudge();
      })
      .catch(nudge);
  }
}

init();
