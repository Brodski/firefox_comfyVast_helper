(() => {
  if (globalThis.__imageTrayPage) return;
  globalThis.__imageTrayPage = true;

  window.addEventListener("image-tray-place", (event) => {
    const detail = event.detail;
    if (!detail?.token) return;
    try {
      const file = new File(detail.parts, detail.name, {
        type: detail.type || "application/octet-stream",
        lastModified: detail.lastModified || Date.now(),
      });
      if (file.size !== detail.size) {
        throw new Error(`The page could not see the image (${file.size} bytes of ${detail.size}).`);
      }
      placeFile(file, detail.x, detail.y);
      report(detail.token, { ok: true, name: file.name });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The page did not accept the image.";
      report(detail.token, { ok: false, error: message || "The page did not accept the image." });
    }
  });

  function report(token, result) {
    window.dispatchEvent(new CustomEvent("image-tray-result", { detail: { token, ...result } }));
  }

  function placeFile(file, x, y) {
    const hit = document.elementFromPoint(x, y);
    const input = fileInput(hit);
    if (input) {
      const list = new DataTransfer();
      list.items.add(file);
      input.files = list.files;
      input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      if (!input.files?.length) throw new Error("The page did not keep the image.");
      return;
    }

    const target = hit || document.body || document.documentElement;
    let accepted = false;
    for (const type of ["dragenter", "dragover", "drop"]) {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      try {
        dataTransfer.effectAllowed = "copy";
      } catch {
        // The file is still attached.
      }
      const drag = new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        dataTransfer,
        clientX: x,
        clientY: y,
      });
      const canceled = !target.dispatchEvent(drag);
      if (type === "drop" && canceled) accepted = true;
    }
    if (!accepted) throw new Error("The page ignored the drop.");
  }

  function fileInput(element) {
    if (!(element instanceof Element)) return null;
    if (element instanceof HTMLInputElement && element.type === "file" && !element.disabled) return element;
    const control = element.closest("label")?.control;
    if (control instanceof HTMLInputElement && control.type === "file" && !control.disabled) return control;
    return null;
  }
})();
