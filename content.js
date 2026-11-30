if (!globalThis.__imageTrayLoaded) {
  globalThis.__imageTrayLoaded = true;
  installTrayDrop();
}

function installTrayDrop() {
  const TRAY_TYPE = "application/x-image-tray";
  const port = browser.runtime.connect({ name: "image-tray" });
  let active = null;
  let hint = null;

  port.onMessage.addListener((message) => {
    if (message?.type === "start" && message.id) {
      active = { id: message.id, name: message.name || "image" };
      showHint(active.name);
      return;
    }
    if (message?.type === "end") {
      active = null;
      hideHint();
    }
  });

  window.addEventListener(
    "dragover",
    (event) => {
      if (!isTrayDrag(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    },
    true,
  );

  window.addEventListener(
    "drop",
    (event) => {
      if (!isTrayDrag(event)) return;
      if (hasRealNativeFile(event.dataTransfer)) {
        active = null;
        hideHint();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const id = idFromEvent(event) || active?.id;
      const point = { x: event.clientX, y: event.clientY, target: event.target };
      active = null;
      hideHint();
      if (!id) return;
      deliverTrayFile(id, point);
    },
    true,
  );

  function isTrayDrag(event) {
    if (active?.id) return true;
    const types = event.dataTransfer?.types;
    if (!types) return false;
    for (const type of types) {
      if (type === TRAY_TYPE) return true;
    }
    return false;
  }

  function idFromEvent(event) {
    try {
      return event.dataTransfer?.getData(TRAY_TYPE) || "";
    } catch {
      return "";
    }
  }

  function showHint(name) {
    if (!isTopFrame()) return;
    if (!hint) {
      hint = document.createElement("div");
      hint.setAttribute("role", "status");
      hint.style.cssText = [
        "position:fixed",
        "left:16px",
        "bottom:16px",
        "z-index:2147483647",
        "max-width:min(360px, calc(100vw - 32px))",
        "padding:10px 12px",
        "border-radius:10px",
        "background:#1b1c1f",
        "color:#fff",
        "font:600 13px/1.4 Segoe UI, system-ui, sans-serif",
        "box-shadow:0 8px 24px rgba(0,0,0,.28)",
        "pointer-events:none",
      ].join(";");
      (document.documentElement || document.body).append(hint);
    }
    hint.textContent = `Drop to upload ${name}`;
  }

  function hideHint() {
    hint?.remove();
    hint = null;
  }
}

function isTopFrame() {
  try {
    return window.top === window;
  } catch {
    return false;
  }
}

function hasRealNativeFile(dataTransfer) {
  const files = dataTransfer?.files;
  if (!files) return false;
  for (const file of files) {
    if (file.size > 1024) return true;
  }
  return false;
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function deliverTrayFile(id, point) {
  const transfer = browser.runtime.connect({ name: "image-tray-file" });
  const parts = [];
  let meta = null;
  let received = 0;
  let settled = false;
  let placing = false;

  const timeout = setTimeout(() => {
    report({ status: "failed", error: "Reading the image took too long." });
  }, 120000);

  function report(status) {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    try {
      transfer.postMessage(status);
    } catch {
      // The panel already stopped the transfer.
    }
  }

  transfer.onMessage.addListener((message) => {
    if (!message || settled) return;
    if (message.error) {
      settled = true;
      clearTimeout(timeout);
      try {
        transfer.disconnect();
      } catch {
        // Already closed.
      }
      return;
    }
    if (message.name) meta = message;
    if ("chunk" in message) {
      if (typeof message.chunk !== "string") {
        report({ status: "failed", error: "The image bytes arrived in the wrong format." });
        return;
      }
      const bytes = base64ToBytes(message.chunk);
      received += bytes.byteLength;
      parts.push(bytes);
      try {
        transfer.postMessage({ ack: true });
      } catch {
        report({ status: "failed", error: "The image transfer stopped." });
      }
      return;
    }
    if (!message.done) return;
    if (!meta?.name) {
      report({ status: "failed", error: "The image name was missing." });
      return;
    }
    if (received !== meta.size) {
      report({
        status: "failed",
        error: `The image arrived incomplete (${received} bytes of ${meta.size}). Try the drop again.`,
      });
      return;
    }
    if (placing) return;
    placing = true;
    const file = new File(parts, meta.name, {
      type: meta.type || "application/octet-stream",
      lastModified: meta.lastModified || Date.now(),
    });
    if (file.size !== meta.size) {
      parts.length = 0;
      report({
        status: "failed",
        error: `The image arrived incomplete (${file.size} bytes of ${meta.size}). Try the drop again.`,
      });
      return;
    }
    placeOnPage(parts, meta, point).then(
      (name) => {
        parts.length = 0;
        report({ status: "delivered", name });
      },
      (error) => {
        parts.length = 0;
        const text = error instanceof Error ? error.message : "";
        report({ status: "failed", error: text || "The page did not accept the image." });
      },
    );
  });

  transfer.postMessage({ id });
}

function placeOnPage(parts, meta, point) {
  const token = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    let timer = 0;
    let done = false;

    function finish(settle, value) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener("image-tray-result", onResult);
      settle(value);
    }

    function onResult(event) {
      const detail = event.detail;
      if (!detail || detail.token !== token) return;
      if (detail.ok) finish(resolve, detail.name || meta.name);
      else finish(reject, new Error(detail.error || "The page did not accept the image."));
    }

    window.addEventListener("image-tray-result", onResult);
    try {
      const pageParts = new window.wrappedJSObject.Array();
      for (const part of parts) pageParts.push(cloneInto(part, window));
      const detail = new window.wrappedJSObject.Object();
      detail.token = token;
      detail.parts = pageParts;
      detail.name = meta.name;
      detail.type = meta.type || "application/octet-stream";
      detail.size = meta.size;
      detail.lastModified = meta.lastModified || Date.now();
      detail.x = point.x;
      detail.y = point.y;
      const init = new window.wrappedJSObject.Object();
      init.detail = detail;
      window.wrappedJSObject.dispatchEvent(new window.wrappedJSObject.CustomEvent("image-tray-place", init));
    } catch (error) {
      finish(reject, error instanceof Error ? error : new Error("The page did not accept the image."));
      return;
    }
    timer = setTimeout(() => {
      finish(reject, new Error("Refresh the page, then drop the image again."));
    }, 2000);
    if (done) clearTimeout(timer);
  });
}
