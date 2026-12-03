const addLabel = document.querySelector("#add");
const picker = document.querySelector("#picker");
const toast = document.querySelector("#toast");
const list = document.querySelector("#list");
const empty = document.querySelector("#empty");
const ghost = document.querySelector("#ghost");

// Metadata only. The saved copy and a small preview live in IndexedDB. The full copy is read on drop.
/** @type {Map<string, string>} */
const thumbUrls = new Map();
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
  fillPreview(row.querySelector(".preview"), entry.id);
  row.draggable = true;
  row.setAttribute("aria-label", `Drag ${name}`);
  row.querySelector(".remove").setAttribute(
    "aria-label",
    `Remove ${name} from the tray. The original file stays on disk.`,
  );
  const index = entries.findIndex((item) => item.id === entry.id);
  const up = row.querySelector(".nudge-up");
  const down = row.querySelector(".nudge-down");
  up.disabled = index <= 0;
  down.disabled = index < 0 || index >= entries.length - 1;
  up.setAttribute("aria-label", `Move ${name} up`);
  down.setAttribute("aria-label", `Move ${name} down`);
}

function buildRow(entry) {
  const row = document.createElement("li");
  row.className = "row";
  row.dataset.id = entry.id;
  row.append(previewBox(entry.id));

  const name = document.createElement("p");
  name.className = "name";
  row.append(name);

  const actions = document.createElement("div");
  actions.className = "actions";

  const nudge = document.createElement("div");
  nudge.className = "nudge";
  const up = document.createElement("button");
  up.type = "button";
  up.className = "nudge-up";
  up.textContent = "↑";
  const down = document.createElement("button");
  down.type = "button";
  down.className = "nudge-down";
  down.textContent = "↓";
  for (const button of [up, down]) {
    button.addEventListener("pointerdown", (event) => event.stopPropagation());
  }
  up.addEventListener("click", () => moveEntry(entry.id, -1));
  down.addEventListener("click", () => moveEntry(entry.id, 1));
  nudge.append(up, down);

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "remove";
  remove.textContent = "Remove";
  remove.title = "Removes it from the tray. The original file stays on disk.";
  remove.addEventListener("pointerdown", (event) => event.stopPropagation());
  remove.addEventListener("click", () => deleteEntry(entry.id));

  actions.append(nudge, remove);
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

let moving = false;

async function moveEntry(id, direction) {
  if (moving) return;
  const index = entries.findIndex((entry) => entry.id === id);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= entries.length) return;
  const reordered = entries.slice();
  const [moved] = reordered.splice(index, 1);
  reordered.splice(next, 0, moved);
  const stamped = reordered.map((entry, order) => ({ ...entry, order }));
  moving = true;
  try {
    await imageTrayDb.saveOrder(stamped);
  } catch {
    showToast("Couldn't save the new order.");
    return;
  } finally {
    moving = false;
  }
  entries = stamped;
  render();
}

async function deleteEntry(id) {
  try {
    await imageTrayDb.removeImage(id);
  } catch {
    showToast("Couldn't remove that image.");
    return;
  }
  const thumbUrl = thumbUrls.get(id);
  if (thumbUrl) URL.revokeObjectURL(thumbUrl);
  thumbUrls.delete(id);
  entries = entries.filter((entry) => entry.id !== id);
  render();
}

async function addFiles(fileList) {
  const known = new Set(entries.map((entry) => fileKey(entry)));
  let added = 0;
  let failed = false;
  const useOrder = entries.some((entry) => Number.isFinite(entry.order));
  let nextOrder =
    entries.reduce((max, entry) => Math.max(max, Number.isFinite(entry.order) ? entry.order : -1), -1) + 1;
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
      if (useOrder) entry.order = nextOrder++;
      try {
        await imageTrayDb.addImage(entry, file);
        try {
          const thumb = await makeThumbnail(file);
          await imageTrayDb.putThumbnail(entry.id, thumb);
          rememberThumb(entry.id, thumb);
        } catch {
          // The image is saved. The row keeps the picture icon if a preview cannot be made.
        }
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

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "tif", "tiff", "svg"]);

function isImageFile(file) {
  if (file.type.startsWith("image/")) return true;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return IMAGE_EXT.has(ext);
}

function isExternalFileDrag(event) {
  const types = [...(event.dataTransfer?.types || [])];
  return types.includes("Files") || types.includes("application/x-moz-file");
}

let fileDragDepth = 0;

document.addEventListener("dragenter", (event) => {
  if (!isExternalFileDrag(event)) return;
  event.preventDefault();
  fileDragDepth += 1;
  document.body.classList.add("file-drop");
});

document.addEventListener("dragover", (event) => {
  if (!isExternalFileDrag(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
});

document.addEventListener("dragleave", (event) => {
  if (!isExternalFileDrag(event)) return;
  fileDragDepth = Math.max(0, fileDragDepth - 1);
  if (fileDragDepth === 0) document.body.classList.remove("file-drop");
});

document.addEventListener("drop", (event) => {
  const external = isExternalFileDrag(event);
  fileDragDepth = 0;
  document.body.classList.remove("file-drop");
  if (!external) return;
  event.preventDefault();
  const images = [...event.dataTransfer.files].filter((file) => file instanceof File && isImageFile(file));
  if (images.length === 0) {
    showToast("Drop image files.");
    return;
  }
  addFiles(images);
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

const THUMB_EDGE = 128;

function previewBox(id) {
  const box = document.createElement("div");
  box.className = "preview";
  fillPreview(box, id);
  return box;
}

function fillPreview(box, id) {
  if (!box) return;
  const url = thumbUrls.get(id);
  if (url) {
    if (box.querySelector("img")?.dataset.thumb === url) return;
    const img = document.createElement("img");
    img.alt = "";
    img.dataset.thumb = url;
    img.src = url;
    box.replaceChildren(img);
    return;
  }
  if (box.querySelector(".glyph")) return;
  box.replaceChildren(glyph());
}

function rememberThumb(id, blob) {
  const previous = thumbUrls.get(id);
  if (previous) URL.revokeObjectURL(previous);
  thumbUrls.set(id, URL.createObjectURL(blob));
}

function patchRow(id) {
  const row = list.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (!row) return;
  fillPreview(row.querySelector(".preview"), id);
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((result) => resolve(result), type, quality);
  });
}

async function makeThumbnail(file) {
  const bitmap = await createImageBitmap(file, {
    resizeWidth: THUMB_EDGE,
    resizeQuality: "low",
  });
  try {
    const long = Math.max(bitmap.width, bitmap.height);
    const scale = long > THUMB_EDGE ? THUMB_EDGE / long : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Couldn't draw a preview.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = (await canvasBlob(canvas, "image/webp", 0.8)) || (await canvasBlob(canvas, "image/jpeg", 0.8));
    canvas.width = 0;
    canvas.height = 0;
    if (!blob) throw new Error("Couldn't save a preview.");
    return blob;
  } finally {
    bitmap.close();
  }
}

async function ensureThumbnails() {
  for (const entry of entries.slice()) {
    if (thumbUrls.has(entry.id)) continue;
    let blob = null;
    try {
      blob = await imageTrayDb.getThumbnail(entry.id);
    } catch {
      continue;
    }
    if (!blob) {
      try {
        const full = await imageTrayDb.getBlob(entry.id);
        if (!full) continue;
        blob = await makeThumbnail(full);
        await imageTrayDb.putThumbnail(entry.id, blob);
      } catch {
        continue;
      }
    }
    if (!entries.some((item) => item.id === entry.id)) continue;
    rememberThumb(entry.id, blob);
    patchRow(entry.id);
  }
}

async function init() {
  try {
    entries = await imageTrayDb.listImages();
  } catch {
    showToast("Couldn't open the saved image list.");
    return;
  }
  render();
  void ensureThumbnails();
}

init();
