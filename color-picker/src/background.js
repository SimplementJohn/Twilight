/* Twilight Picker — background. Starts the pickers on demand (activeTab + scripting). */

const SCREEN_PAGE = "src/screen/screen.html";

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function inject(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["src/content/picker.js"] });
}

/** Small extension window running the system eyedropper (works over any page, any app). */
async function openScreenWindow() {
  await chrome.windows.create({
    url: chrome.runtime.getURL(SCREEN_PAGE),
    type: "popup",
    width: 340,
    height: 320,
    focused: true,
  });
}

async function startTab(tab) {
  tab = tab || (await activeTab());
  if (!tab) return;
  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    await inject(tab.id);
  } catch (e) {
    // Browser internal page or store: content scripts are not allowed there.
    return openScreenWindow();
  }
  await chrome.tabs.sendMessage(tab.id, { type: "tp-start", mode: "tab", dataUrl });
}

async function startScreen(tab) {
  tab = tab || (await activeTab());
  try {
    await inject(tab.id);
    await chrome.tabs.sendMessage(tab.id, { type: "tp-start", mode: "screen" });
  } catch (e) {
    await openScreenWindow();
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "pick-tab") startTab(tab);
  else if (command === "pick-screen") startScreen(tab);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;
  if (msg.type === "tp-pick-tab") startTab(sender.tab);
  else if (msg.type === "tp-pick-screen") startScreen(sender.tab);
  else if (msg.type === "tp-open-screen-window") openScreenWindow();
  else return false;
  sendResponse({ ok: true });
  return false;
});
