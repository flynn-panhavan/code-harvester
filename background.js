// Code Harvester — service worker
const enablePanelOnClick = () =>
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

enablePanelOnClick();
chrome.runtime.onInstalled.addListener(enablePanelOnClick);

// Pill button on the page -> open the side panel
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'CH_OPEN_PANEL' && sender.tab) {
    chrome.sidePanel.open({ tabId: sender.tab.id }).catch(() => {});
  }
});

// Ask the page to download everything; attach the script first if the tab predates the extension
async function downloadAll(tabId) {
  const send = () => chrome.tabs.sendMessage(tabId, { type: 'CH_DOWNLOAD_ALL' });
  try {
    await send();
  } catch (e) {
    try {
      await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
      await chrome.scripting.executeScript({ target: { tabId }, files: ['lib/zip.js', 'content.js'] });
      await send();
    } catch (e2) { /* restricted page */ }
  }
}

// Keyboard shortcuts
chrome.commands.onCommand.addListener((command, tab) => {
  if (!tab || tab.id == null) return;
  if (command === 'open-panel') chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  if (command === 'download-all') downloadAll(tab.id);
});
