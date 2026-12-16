// Service worker: opens the side panel and grants access to capture the tab.
//
// Chrome only lets an extension capture a tab after the user "invokes" it on
// that tab (activeTab). A side panel opened with openPanelOnActionClick does
// not reliably count, so the toolbar icon is handled here: action.onClicked
// and the keyboard shortcut both grant activeTab for the current tab and open
// the panel. The audio capture itself runs in the side panel.

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
});

function openPanelFor(tab, type) {
  // sidePanel.open() must run while the user gesture is alive: before anything is awaited.
  chrome.sidePanel.open({ windowId: tab.windowId }).catch((err) => console.warn('[Earshot] sidePanel.open:', err));

  const request = { type, tabId: tab.id, windowId: tab.windowId, at: Date.now() };
  // The panel may still be loading: it also reads this when it starts.
  chrome.storage.session.set({ pendingInvoke: request }).catch(() => {});
  chrome.runtime.sendMessage(request).catch(() => {});
}

// Toolbar icon: open the panel; capturing this tab is now allowed.
chrome.action.onClicked.addListener((tab) => openPanelFor(tab, 'action-clicked'));

// Shortcut (Alt+Shift+L by default): open the panel and start listening right away.
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'listen-current-tab' && tab) openPanelFor(tab, 'capture-request');
});
