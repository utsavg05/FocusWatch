// background.js

const DEFAULT_BLACKLIST = [
  "facebook.com",
  "x.com",
  "instagram.com",
  "youtube.com",
  "reddit.com"
];

// Data model in storage:
// visits: { [dateString]: [{ domain, url, title, start, end, durationMs }] }
// settings: { blacklist: string[], enabled: boolean, idleTimeoutSec: number }

async function getSettings() {
  const s = await chrome.storage.local.get(["settings"]);
  return s.settings || { blacklist: DEFAULT_BLACKLIST, enabled: true, idleTimeoutSec: 60 };
}

async function saveVisitRecord(record) {
  const dateKey = new Date(record.start).toISOString().slice(0, 10);
  const data = await chrome.storage.local.get(["visits"]);
  const visits = data.visits || {};
  visits[dateKey] = visits[dateKey] || [];
  visits[dateKey].push(record);
  await chrome.storage.local.set({ visits });
}

// Utility: extract domain
function getDomain(url) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

// Active tracking state
let activeTabId = null;
let activeStartTs = null;
let activeUrl = null;
let activeTitle = null;
let idle = false;
let idleSince = null;

// Start tracking on a tab
async function startTracking(tabId, url, title) {
  const settings = await getSettings();
  if (!settings.enabled) return;
  const domain = getDomain(url);
  activeTabId = tabId;
  activeStartTs = Date.now();
  activeUrl = url;
  activeTitle = title || "";
}

// Stop tracking and save record if domain is blacklisted
async function stopTracking(tabId) {
  if (activeTabId === null || activeStartTs === null) return;
  if (tabId !== undefined && tabId !== activeTabId) {
    // we only stop if the stopping tab matches active; ignore otherwise
  }
  const settings = await getSettings();
  const domain = getDomain(activeUrl);
  const endTs = Date.now();
  const durationMs = Math.max(0, endTs - activeStartTs);

  if (domain && settings.blacklist.some(b => domain.endsWith(b))) {
    const record = {
      domain,
      url: activeUrl,
      title: activeTitle,
      start: activeStartTs,
      end: endTs,
      durationMs
    };
    await saveVisitRecord(record);
  }

  activeTabId = null;
  activeStartTs = null;
  activeUrl = null;
  activeTitle = null;
}

// Listen for tab activation or updates
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  // tab changed focus
  try {
    const tab = await chrome.tabs.get(tabId);
    await stopTracking(); // stop previous
    if (tab && tab.url && !tab.url.startsWith("chrome:")) {
      await startTracking(tabId, tab.url, tab.title);
    }
  } catch (err) {
    // ignore
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // URL changed or title changed in same tab
  if (changeInfo.url) {
    // url change in current active tab
    if (tab.active) {
      await stopTracking();
      await startTracking(tabId, changeInfo.url, tab.title);
    }
  } else if (changeInfo.title) {
    if (tab.active && activeTabId === tabId) {
      activeTitle = changeInfo.title;
    }
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  // if focus lost (-1), stop tracking
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    await stopTracking();
    return;
  }
  // otherwise, find active tab in focused window
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (tab) {
      await stopTracking();
      await startTracking(tab.id, tab.url, tab.title);
    }
  } catch {}
});

// Idle detection: pause timers when user idle
chrome.idle.onStateChanged.addListener(async (newState) => {
  const settings = await getSettings();
  if (newState === "idle" || newState === "locked") {
    if (!idle) {
      idle = true;
      idleSince = Date.now();
      // stop tracking (store record until now)
      await stopTracking();
    }
  } else { // active
    if (idle) {
      idle = false;
      idleSince = null;
      // resume tracking on active tab
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && tab.url) await startTracking(tab.id, tab.url, tab.title);
    }
  }
});

// Clean up on uninstall or other events as necessary (not implemented here)
// Expose message API for popup/options to query stats or clear data
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.action === "getStats") {
    chrome.storage.local.get(["visits", "settings"], (res) => sendResponse({ visits: res.visits || {}, settings: res.settings }));
    return true; // will respond asynchronously
  }
  if (msg?.action === "clearData") {
    chrome.storage.local.remove(["visits"], () => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.action === "saveSettings") {
    chrome.storage.local.set({ settings: msg.settings }, () => sendResponse({ ok: true }));
    return true;
  }
});
