const addLabel = document.querySelector("#add");
const picker = document.querySelector("#picker");
const toast = document.querySelector("#toast");
const list = document.querySelector("#list");
const empty = document.querySelector("#empty");
const ghost = document.querySelector("#ghost");

// Metadata only. The saved copy lives in IndexedDB and is read when a row is dropped.
/** @type {Array<{id: string, name: string, type: string, size: number, lastModified: number, addedAt: number}>} */
let entries = [];

let toastTimer = 0;

function showToast(message, sticky = false) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  if (sticky) return;
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 4000);
}

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

function fileKey(file) {
  return `${file.name}\0${file.size}\0${file.lastModified}`;
}

function glyph() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "glyph");
  svg.setAttribute("aria-hidden", "true");
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.setAttribute("x", "3");
  rect.setAttribute("y", "4");
  rect.setAttribute("width", "18");
  rect.setAttribute("height", "16");
  rect.setAttribute("rx", "2");
  rect.setAttribute("fill", "none");
  rect.setAttribute("stroke", "currentColor");
  rect.setAttribute("stroke-width", "1.8");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M6 16l4-4 2.5 2.5L15 12l3 4");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.8");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(rect, path);
  return svg;
}

function applyState(row, entry) {
  const name = entry.name;
  const nameEl = row.querySelector(".name");
  nameEl.textContent = name;
  nameEl.title = name;
  const meta = row.querySelector(".meta");
  meta.textContent = `${formatBytes(entry.size)} · Ready to drag`;
  meta.className = "meta ready";
  row.draggable = true;
  row.setAttribute("aria-label", `Drag ${name}`);
  row.querySelector(".remove").setAttribute(
    "aria-label",
    `Remove ${name} from the tray. The original file stays on disk.`,
  );
}

function buildRow(entry) {
  const row = document.createElement("li");
  row.className = "row";
  row.dataset.id = entry.id;
  row.append(glyph());

  const name = document.createElement("p");
  name.className = "name";
  row.append(name);

  const meta = document.createElement("p");
  meta.className = "meta";
  row.append(meta);

  const actions = document.createElement("div");
  actions.className = "actions";

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "remove";
  remove.textContent = "Remove";
  remove.title = "Removes it from the tray. The original file stays on disk.";
  remove.addEventListener("pointerdown", (event) => event.stopPropagation());
  remove.addEventListener("click", () => deleteEntry(entry.id));

  actions.append(remove);
  row.append(actions);

  let dragStarted = false;
  row.addEventListener("pointerdown", () => {
    dragStarted = false;
    notifyDrag(true, entry);
  });
  row.addEventListener("pointerup", () => {
    if (!dragStarted) notifyDrag(false);
  });
  row.addEventListener("pointercancel", () => {
    if (!dragStarted) notifyDrag(false);
  });
  row.addEventListener("dragstart", (event) => {
    dragStarted = true;
    onDragStart(event, entry);
  });
  row.addEventListener("dragend", () => {
    dragStarted = false;
    row.classList.remove("dragging");
    row.setAttribute("aria-grabbed", "false");
    notifyDrag(false);
  });

  applyState(row, entry);
  return row;
}

function render() {
  list.replaceChildren(...entries.map((entry) => buildRow(entry)));
  empty.hidden = entries.length !== 0;
}

function notifyDrag(active, entry) {
  const message = active
    ? { type: "tray-drag-start", id: entry.id, name: entry.name }
    : { type: "tray-drag-end" };
  browser.runtime.sendMessage(message).catch(() => {});
}

function onDragStart(event, entry) {
  // Do not attach the file here. A file dragged out of the sidebar arrives on
  // the page as a tiny unreadable stub. The saved copy is read when the row is dropped.
  event.dataTransfer.effectAllowed = "copy";
  try {
    event.dataTransfer.setData("application/x-image-tray", entry.id);
    event.dataTransfer.setData("text/plain", entry.name);
  } catch {
    // The page helper was already told this drag started.
  }
  ghost.textContent = entry.name;
  try {
    event.dataTransfer.setDragImage(ghost, 12, 16);
  } catch {
    // The drag continues with the browser's default preview.
  }
  event.currentTarget.classList.add("dragging");
  event.currentTarget.setAttribute("aria-grabbed", "true");
}

async function deleteEntry(id) {
  try {
    await imageTrayDb.removeImage(id);
  } catch {
    showToast("Couldn't remove that image.");
    return;
  }
  entries = entries.filter((entry) => entry.id !== id);
  render();
}

async function addFiles(fileList) {
  const known = new Set(entries.map((entry) => fileKey(entry)));
  let added = 0;
  let failed = false;
  addLabel.style.pointerEvents = "none";
  try {
    for (const file of fileList) {
      if (!(file instanceof File)) continue;
      const record = { name: file.name, size: file.size, lastModified: file.lastModified };
      const key = fileKey(record);
      if (known.has(key)) continue;
      showToast(`Saving ${file.name}…`, true);
      const entry = {
        id: crypto.randomUUID(),
        name: file.name,
        type: file.type || mimeFromName(file.name),
        size: file.size,
        lastModified: file.lastModified,
        addedAt: Date.now(),
      };
      try {
        await imageTrayDb.addImage(entry, file);
      } catch (error) {
        failed = true;
        const quota = error?.name === "QuotaExceededError" || error?.name === "NS_ERROR_DOM_QUOTA_REACHED";
        showToast(quota ? `Firefox ran out of room for ${file.name}.` : `Couldn't save ${file.name}.`);
        break;
      }
      known.add(key);
      added += 1;
    }
  } finally {
    addLabel.style.pointerEvents = "";
  }
  try {
    entries = await imageTrayDb.listImages();
  } catch {
    showToast("Couldn't open the saved image list.");
    return;
  }
  render();
  if (failed) return;
  if (added === 0 && fileList.length > 0) showToast("Those images are already in the tray.");
  else if (added === 1) showToast("Saved. It stays in the tray.");
  else if (added > 1) showToast(`Saved ${added} images.`);
}

picker.addEventListener("change", () => {
  const chosen = [...picker.files];
  picker.value = "";
  addFiles(chosen);
});

picker.addEventListener("cancel", () => {
  addLabel.blur();
});

const CHUNK_BYTES = 4 * 1024 * 1024;

function mimeFromName(name) {
  const ext = String(name).split(".").pop()?.toLowerCase() ?? "";
  const types = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    avif: "image/avif",
    tif: "image/tiff",
    tiff: "image/tiff",
  };
  return types[ext] || "application/octet-stream";
}

async function fileForTransfer(id) {
  const entry = entries.find((item) => item.id === id);
  if (!entry) throw new Error("That image is no longer in the tray.");
  const blob = await imageTrayDb.getBlob(id);
  if (!blob) throw new Error("That saved image is missing. Remove it and add it again.");
  return {
    name: entry.name,
    type: blob.type || entry.type || mimeFromName(entry.name),
    size: blob.size,
    lastModified: entry.lastModified,
    slice(start, end) {
      return blob.slice(start, end);
    },
  };
}

function bytesToBase64(bytes) {
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

function postChunk(port, chunk) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(reject, new Error("The page stopped receiving the image.")), 30000);
    function onAck(message) {
      if (!message?.ack) return;
      finish(resolve);
    }
    function onDisconnect() {
      finish(reject, new Error("The page stopped receiving the image."));
    }
    function finish(settle, value) {
      clearTimeout(timeout);
      port.onMessage.removeListener(onAck);
      port.onDisconnect.removeListener(onDisconnect);
      settle(value);
    }
    port.onMessage.addListener(onAck);
    port.onDisconnect.addListener(onDisconnect);
    try {
      port.postMessage({ chunk });
    } catch (error) {
      finish(reject, error);
    }
  });
}

function waitForStatus(port) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(reject, new Error("The page did not confirm the drop.")), 15000);
    function onStatus(message) {
      if (!message?.status) return;
      finish(resolve, message);
    }
    function onDisconnect() {
      finish(reject, new Error("The page stopped receiving the image."));
    }
    function finish(settle, value) {
      clearTimeout(timeout);
      port.onMessage.removeListener(onStatus);
      port.onDisconnect.removeListener(onDisconnect);
      settle(value);
    }
    port.onMessage.addListener(onStatus);
    port.onDisconnect.addListener(onDisconnect);
  });
}

async function streamFile(port, id) {
  try {
    const file = await fileForTransfer(id);
    showToast(`Sending ${file.name}…`);
    port.postMessage({
      name: file.name,
      type: file.type || mimeFromName(file.name),
      size: file.size,
      lastModified: file.lastModified,
    });
    let offset = 0;
    while (offset < file.size) {
      const buffer = await file.slice(offset, offset + CHUNK_BYTES).arrayBuffer();
      if (buffer.byteLength === 0) break;
      offset += buffer.byteLength;
      await postChunk(port, bytesToBase64(new Uint8Array(buffer)));
    }
    if (offset !== file.size) {
      throw new Error(`The image was only partly read (${offset} bytes of ${file.size}).`);
    }
    port.postMessage({ done: true });
    const status = await waitForStatus(port);
    if (status.status === "delivered") showToast(`Dropped ${status.name || file.name} onto the page.`);
    else showToast(status.error || "The page did not receive the image.");
  } catch (error) {
    const text = error instanceof Error ? error.message : "Couldn't read that image.";
    showToast(text);
    try {
      port.postMessage({ error: text });
    } catch {
      // The page is already gone.
    }
  } finally {
    try {
      port.disconnect();
    } catch {
      // Already closed.
    }
  }
}

browser.runtime.onConnect.addListener((port) => {
  if (port.name !== "image-tray-file") return;
  let started = false;
  port.onMessage.addListener((message) => {
    if (!message?.id || started) return;
    started = true;
    streamFile(port, message.id);
  });
});

async function init() {
  try {
    entries = await imageTrayDb.listImages();
  } catch {
    showToast("Couldn't open the saved image list.");
    return;
  }
  render();
}

init();
