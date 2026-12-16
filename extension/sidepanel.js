// Side panel entry point: wires the modules up and restores the last conversation.
import { state } from './panel/state.js';
import { loadSettings } from './lib/settings.js';
import { pingBridge } from './lib/claude.js';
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

  // First run with the subscription option: the bridge must be installed once.
  if (state.settings.backend === 'bridge') {
    pingBridge().catch(() => {
      notice(
        'To use your Claude subscription, install the Claude Code bridge once (Settings → Claude). Or use an API key.',
        'info',
        { label: 'Show me how', run: openSettings }
      );
    });
  }
}

init();
