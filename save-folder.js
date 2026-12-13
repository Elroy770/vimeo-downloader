// Local "save to folder" support (File System Access API).
// The chosen directory handle lives in IndexedDB; its display name is mirrored in
// chrome.storage.local so the popup and service worker can check it cheaply.
// Usable as a classic script or a side-effect module import: exposes globalThis.VDSaveFolder.
(() => {
  if (globalThis.VDSaveFolder) return;

  const DB_NAME = "vd-save-folder";
  const DB_VERSION = 1;
  const HANDLE_STORE = "handles";
  const TRANSFER_STORE = "transfers";
  const HANDLE_KEY = "saveDir";
  const NAME_STORAGE_KEY = "saveFolderName";

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(HANDLE_STORE)) db.createObjectStore(HANDLE_STORE);
        if (!db.objectStoreNames.contains(TRANSFER_STORE)) db.createObjectStore(TRANSFER_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function withStore(storeName, mode, fn) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const req = fn(tx.objectStore(storeName));
        let result;
        if (req) req.onsuccess = () => { result = req.result; };
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  async function getHandle() {
    try {
      return (await withStore(HANDLE_STORE, "readonly", (s) => s.get(HANDLE_KEY))) || null;
    } catch (_) {
      return null;
    }
  }

  async function setHandle(handle) {
    await withStore(HANDLE_STORE, "readwrite", (s) => s.put(handle, HANDLE_KEY));
    await chrome.storage.local.set({ [NAME_STORAGE_KEY]: handle.name });
  }

  async function clearHandle() {
    try { await withStore(HANDLE_STORE, "readwrite", (s) => s.delete(HANDLE_KEY)); } catch (_) {}
    await chrome.storage.local.remove(NAME_STORAGE_KEY);
  }

  async function getFolderName() {
    const data = await chrome.storage.local.get(NAME_STORAGE_KEY);
    return data?.[NAME_STORAGE_KEY] || null;
  }

  // Returns the handle only if readwrite access is granted. `request` needs a user gesture.
  async function getWritableHandle({ request = false } = {}) {
    const handle = await getHandle();
    if (!handle) return null;
    const opts = { mode: "readwrite" };
    let state = await handle.queryPermission(opts);
    if (state !== "granted" && request) state = await handle.requestPermission(opts);
    return state === "granted" ? handle : null;
  }

  function sanitizeFileName(name) {
    const cleaned = String(name || "")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .replace(/^[.\s]+|[.\s]+$/g, "")
      .slice(0, 200);
    return cleaned || "download";
  }

  async function entryExists(dir, name) {
    try {
      await dir.getFileHandle(name);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function uniqueFileName(dir, name) {
    const safe = sanitizeFileName(name);
    if (!(await entryExists(dir, safe))) return safe;
    const match = safe.match(/^(.*?)(\.[^.]{1,8})?$/);
    const base = match[1] || "download";
    const ext = match[2] || "";
    for (let i = 1; i < 1000; i++) {
      const candidate = `${base} (${i})${ext}`;
      if (!(await entryExists(dir, candidate))) return candidate;
    }
    return `${base} (${Date.now()})${ext}`;
  }

  // Writes a Blob or a ReadableStream into the folder. Returns the final file name.
  async function writeToFolder(dir, fileName, source, { onProgress, signal, total = 0 } = {}) {
    const finalName = await uniqueFileName(dir, fileName);
    const fileHandle = await dir.getFileHandle(finalName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      if (source instanceof Blob) {
        await writable.write(source);
        onProgress?.(source.size, source.size);
      } else {
        const reader = source.getReader();
        const onAbort = () => { try { reader.cancel("Download cancelled by user"); } catch (_) {} };
        signal?.addEventListener?.("abort", onAbort, { once: true });
        let received = 0;
        try {
          while (true) {
            if (signal?.aborted) throw new Error("Download cancelled by user");
            const { done, value } = await reader.read();
            if (done) break;
            if (signal?.aborted) throw new Error("Download cancelled by user");
            await writable.write(value);
            received += value.byteLength;
            onProgress?.(received, total);
          }
        } finally {
          signal?.removeEventListener?.("abort", onAbort);
        }
      }
      await writable.close();
      return finalName;
    } catch (error) {
      try { await writable.abort(); } catch (_) {}
      try { await dir.removeEntry(finalName); } catch (_) {}
      throw error;
    }
  }

  // Hands a Blob from the service worker to the offscreen document via IndexedDB.
  async function putTransfer(key, blob) {
    await withStore(TRANSFER_STORE, "readwrite", (s) => s.put(blob, key));
  }

  async function takeTransfer(key) {
    const blob = await withStore(TRANSFER_STORE, "readonly", (s) => s.get(key));
    try { await withStore(TRANSFER_STORE, "readwrite", (s) => s.delete(key)); } catch (_) {}
    return blob || null;
  }

  async function deleteTransfer(key) {
    try { await withStore(TRANSFER_STORE, "readwrite", (s) => s.delete(key)); } catch (_) {}
  }

  globalThis.VDSaveFolder = {
    NAME_STORAGE_KEY,
    getHandle,
    setHandle,
    clearHandle,
    getFolderName,
    getWritableHandle,
    writeToFolder,
    putTransfer,
    takeTransfer,
    deleteTransfer,
  };
})();
