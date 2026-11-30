const trayPorts = new Set();
let activeDrag = null;
let activeTabIds = new Set();
let dragTimer = 0;

function broadcast(message, tabIds) {
  for (const port of trayPorts) {
    const tabId = port.sender?.tab?.id;
    if (tabIds && !tabIds.has(tabId)) continue;
    try {
      port.postMessage(message);
    } catch {
      trayPorts.delete(port);
    }
  }
}

async function beginDrag(drag) {
  const token = Symbol("drag");
  activeDrag = { id: drag.id, name: drag.name, token };
  clearTimeout(dragTimer);
  dragTimer = setTimeout(() => {
    if (activeDrag?.token === token) endDrag();
  }, 120000);

  let tabs = [];
  try {
    tabs = await browser.tabs.query({ active: true, currentWindow: true });
  } catch {
    tabs = [];
  }
  if (activeDrag?.token !== token) return;

  activeTabIds = new Set(tabs.map((tab) => tab.id).filter((id) => id != null));
  const start = { type: "start", id: drag.id, name: drag.name };
  broadcast(start, activeTabIds);

  await Promise.all(
    [...activeTabIds].map(async (tabId) => {
      try {
        await browser.scripting.executeScript({
          target: { tabId, allFrames: true },
          files: ["page.js"],
          world: "MAIN",
        });
        await browser.scripting.executeScript({
          target: { tabId, allFrames: true },
          files: ["content.js"],
        });
      } catch {
        // Restricted pages cannot host the drop helper.
      }
    }),
  );

  if (activeDrag?.token !== token) return;
  broadcast(start, activeTabIds);
}

function endDrag() {
  activeDrag = null;
  const tabIds = activeTabIds;
  activeTabIds = new Set();
  clearTimeout(dragTimer);
  broadcast({ type: "end" }, tabIds.size ? tabIds : null);
}

browser.action.onClicked.addListener(() => {
  browser.sidebarAction.open().catch(() => {});
});

browser.runtime.onConnect.addListener((port) => {
  if (port.name !== "image-tray") return;
  trayPorts.add(port);
  port.onDisconnect.addListener(() => trayPorts.delete(port));
  const tabId = port.sender?.tab?.id;
  if (activeDrag && activeTabIds.has(tabId)) {
    port.postMessage({ type: "start", id: activeDrag.id, name: activeDrag.name });
  }
});

browser.runtime.onMessage.addListener((message) => {
  if (message?.type === "tray-drag-start" && message.id) {
    beginDrag({ id: message.id, name: message.name || "image" }).catch(() => {});
  } else if (message?.type === "tray-drag-end") {
    endDrag();
  }
});
