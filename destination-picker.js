import {
  getDestinationStatus,
  queryDestinationPermission,
  saveDestinationHandle,
} from "./destination-storage.js";

const PENDING_DESTINATION_BATCH_KEY = "pendingDestinationBatch";

document.addEventListener("DOMContentLoaded", async () => {
  const currentFolderBox = document.getElementById("currentFolderBox");
  const currentFolderName = document.getElementById("currentFolderName");
  const reauthBtn = document.getElementById("reauthBtn");
  const browseFolderBtn = document.getElementById("browseFolderBtn");
  const cancelPickerBtn = document.getElementById("cancelPickerBtn");
  const pickerStatus = document.getElementById("pickerStatus");

  const params = new URLSearchParams(window.location.search);
  const mode = params.get("mode") || "browse";
  const hasPendingParam = params.get("pending") === "1";
  const pendingBox = document.getElementById("pendingBatchBox");

  const setStatus = (text, type = "") => {
    pickerStatus.textContent = text || "";
    pickerStatus.className = `picker-status${type ? ` ${type}` : ""}`;
  };

  const readPendingBatch = async () => {
    if (!hasPendingParam || !chrome?.storage?.session) return null;
    try {
      const data = await chrome.storage.session.get(PENDING_DESTINATION_BATCH_KEY);
      const pending = data?.[PENDING_DESTINATION_BATCH_KEY];
      return Array.isArray(pending?.messages) && pending.messages.length > 0 ? pending : null;
    } catch (_) {
      return null;
    }
  };

  const clearPendingBatch = async () => {
    try {
      await chrome.storage.session.remove(PENDING_DESTINATION_BATCH_KEY);
    } catch (_) {}
  };

  const initialPending = await readPendingBatch();
  if (initialPending && pendingBox) {
    const count = initialPending.messages.length;
    pendingBox.textContent =
      `${count} file${count === 1 ? " is" : "s are"} waiting. Choose a folder once and ` +
      `${count === 1 ? "it" : "all of them"} will be saved there automatically.`;
    pendingBox.classList.remove("hidden");
  }

  // Queue every parked download now that the folder is ready (one folder choice for all files).
  async function startPendingBatch() {
    const pending = await readPendingBatch();
    if (!pending) return null;
    await clearPendingBatch();
    setStatus(`Starting ${pending.messages.length} download(s)...`);
    const results = await Promise.allSettled(
      pending.messages.map((entry) => chrome.runtime.sendMessage(entry.message))
    );
    let ok = 0;
    let firstError = null;
    results.forEach((r) => {
      if (r.status === "fulfilled" && r.value?.success) ok += 1;
      else if (!firstError) firstError = r.status === "fulfilled" ? r.value?.error : r.reason?.message;
    });
    const tabId = pending.messages.find((e) => e?.message?.targetTabId)?.message?.targetTabId;
    if (tabId) {
      try {
        await chrome.tabs.sendMessage(tabId, { action: "openDownloadManager" });
      } catch (_) {}
    }
    return { ok, total: pending.messages.length, firstError };
  }

  let existingStatus = null;
  try {
    existingStatus = await getDestinationStatus();
    if (existingStatus?.hasDestination && existingStatus.name) {
      currentFolderName.textContent = existingStatus.name;
      currentFolderBox.classList.remove("hidden");
      if (mode === "reauth" || existingStatus.permission === "prompt") {
        reauthBtn.querySelector(".btn-text").textContent =
          `Grant Access to "${existingStatus.name}"`;
        reauthBtn.classList.remove("hidden");
      }
    }
  } catch (_) {}

  if (typeof window.showDirectoryPicker !== "function") {
    setStatus(
      "Folder selection API (showDirectoryPicker) is not supported in this browser.",
      "error"
    );
    browseFolderBtn.disabled = true;
    return;
  }

  async function finalizeSelection(handle) {
    const meta = await saveDestinationHandle(handle);
    try {
      await chrome.runtime.sendMessage({
        action: "ensureOffscreenForDestination",
        destination: meta,
      });
    } catch (_) {}
    try {
      await chrome.runtime.sendMessage({
        type: "DESTINATION_FOLDER_UPDATED",
        destination: meta,
      });
    } catch (_) {}
    setStatus(`Selected folder: ${meta?.name || handle.name}`, "success");
    const batch = await startPendingBatch();
    if (batch) {
      if (batch.ok === batch.total) {
        setStatus(`Saving ${batch.ok} file(s) to "${meta?.name || handle.name}".`, "success");
      } else {
        setStatus(
          `Queued ${batch.ok} of ${batch.total}. ${batch.firstError || "Some items failed to start."}`,
          batch.ok > 0 ? "success" : "error"
        );
        if (batch.ok === 0) return;
      }
    }
    setTimeout(() => {
      try {
        window.close();
      } catch (_) {}
    }, batch ? 1200 : 180);
  }

  reauthBtn.addEventListener("click", async () => {
    if (!existingStatus?.handle) return;
    try {
      setStatus("Requesting folder access...");
      const perm = await queryDestinationPermission(existingStatus.handle, {
        request: true,
      });
      if (perm === "granted") {
        await finalizeSelection(existingStatus.handle);
      } else {
        setStatus("Permission not granted. Choose a folder below instead.", "error");
      }
    } catch (err) {
      setStatus(err?.message || "Could not re-authorize saved folder.", "error");
    }
  });

  browseFolderBtn.addEventListener("click", async () => {
    browseFolderBtn.disabled = true;
    reauthBtn.disabled = true;
    try {
      setStatus("Waiting for folder selection...");
      const dirHandle = await window.showDirectoryPicker({
        id: "vimeo-downloader-dest",
        mode: "readwrite",
      });
      const perm = await queryDestinationPermission(dirHandle, { request: true });
      if (perm !== "granted") {
        setStatus("Write permission is required to save downloads to that folder.", "error");
        return;
      }
      await finalizeSelection(dirHandle);
    } catch (err) {
      if (err?.name === "AbortError") {
        setStatus("Folder selection cancelled.");
      } else {
        setStatus(err?.message || "Could not select folder.", "error");
      }
    } finally {
      browseFolderBtn.disabled = false;
      reauthBtn.disabled = false;
    }
  });

  cancelPickerBtn.addEventListener("click", async () => {
    await clearPendingBatch();
    window.close();
  });

  if (mode === "reauth" && !reauthBtn.classList.contains("hidden")) {
    reauthBtn.focus();
  } else {
    browseFolderBtn.focus();
  }
});
