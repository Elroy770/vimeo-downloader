import { get as idbGet, set as idbSet, remove as idbRemove } from "./indexed-db.js";
import { buildIndexedFilenameCandidate, sanitizeDownloadFilename } from "./download-save-helpers.js";

export const DESTINATION_HANDLE_KEY = "downloadDestinationHandle";
export const DESTINATION_META_KEY = "downloadDestinationMeta";

let __dirWriteLock = Promise.resolve();

export function withDirectoryWriteLock(task) {
  const next = __dirWriteLock.then(() => task(), () => task());
  __dirWriteLock = next.catch(() => {});
  return next;
}

export async function getSavedDestinationMeta() {
  if (!chrome?.storage?.local) return null;
  return await new Promise((resolve) => {
    try {
      chrome.storage.local.get([DESTINATION_META_KEY], (data) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        const meta = data?.[DESTINATION_META_KEY];
        resolve(meta && typeof meta === "object" && meta.name ? meta : null);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

export async function setSavedDestinationMeta(meta) {
  if (!chrome?.storage?.local) return;
  await new Promise((resolve) => {
    try {
      if (!meta) {
        chrome.storage.local.remove([DESTINATION_META_KEY], () => resolve());
      } else {
        chrome.storage.local.set({ [DESTINATION_META_KEY]: meta }, () => resolve());
      }
    } catch (_) {
      resolve();
    }
  });
}

export async function getSavedDestinationRecord() {
  try {
    const record = await idbGet(DESTINATION_HANDLE_KEY);
    if (record && record.handle) {
      return record;
    }
  } catch (_) {}
  return null;
}

export async function getSavedDestinationHandle() {
  const record = await getSavedDestinationRecord();
  return record?.handle || null;
}

export async function saveDestinationHandle(handle) {
  if (!handle) {
    await clearSavedDestination();
    return null;
  }
  const meta = {
    name: String(handle.name || "Selected Folder"),
    selectedAt: Date.now(),
  };
  await idbSet(DESTINATION_HANDLE_KEY, {
    handle,
    ...meta,
  });
  await setSavedDestinationMeta(meta);
  return meta;
}

export async function clearSavedDestination() {
  try {
    await idbRemove(DESTINATION_HANDLE_KEY);
  } catch (_) {}
  await setSavedDestinationMeta(null);
}

export async function hasCustomDownloadDestination() {
  const handle = await getSavedDestinationHandle();
  if (handle) return true;
  const meta = await getSavedDestinationMeta();
  if (meta) {
    await setSavedDestinationMeta(null);
  }
  return false;
}

export async function queryDestinationPermission(handle, { request = false } = {}) {
  if (!handle || typeof handle.queryPermission !== "function") {
    return "denied";
  }
  try {
    const current = await handle.queryPermission({ mode: "readwrite" });
    if (current === "granted") return "granted";
    if (request && typeof handle.requestPermission === "function") {
      return await handle.requestPermission({ mode: "readwrite" });
    }
    return current || "prompt";
  } catch (_) {
    return "denied";
  }
}

export async function getDestinationStatus() {
  const record = await getSavedDestinationRecord();
  const meta = await getSavedDestinationMeta();
  if (!record?.handle) {
    if (meta) {
      await setSavedDestinationMeta(null);
    }
    return {
      hasDestination: false,
      name: null,
      permission: null,
      handle: null,
    };
  }
  const permission = await queryDestinationPermission(record.handle, { request: false });
  return {
    hasDestination: true,
    name: record.name || record.handle.name || meta?.name || "Selected Folder",
    permission,
    handle: record.handle,
    selectedAt: record.selectedAt || meta?.selectedAt || null,
  };
}

export async function reserveUniqueFileHandle(dirHandle, desiredFileName, defaultExt = ".mp4") {
  const safeName = sanitizeDownloadFilename(desiredFileName, defaultExt);
  return await withDirectoryWriteLock(async () => {
    for (let i = 0; i < 1000; i += 1) {
      const candidate = buildIndexedFilenameCandidate(safeName, i, defaultExt);
      let exists = false;
      try {
        await dirHandle.getFileHandle(candidate, { create: false });
        exists = true;
      } catch (err) {
        if (err?.name !== "NotFoundError") {
          throw err;
        }
      }
      if (!exists) {
        const fileHandle = await dirHandle.getFileHandle(candidate, { create: true });
        return { fileHandle, fileName: candidate };
      }
    }
    const fallback = buildIndexedFilenameCandidate(safeName, Date.now() % 100000, defaultExt);
    const fileHandle = await dirHandle.getFileHandle(fallback, { create: true });
    return { fileHandle, fileName: fallback };
  });
}

export async function writeBlobToDestinationDirectory(dirHandle, blob, desiredFileName, defaultExt = ".mp4") {
  if (!dirHandle) {
    throw new Error("No destination folder selected");
  }
  const perm = await queryDestinationPermission(dirHandle, { request: false });
  if (perm !== "granted") {
    const err = new Error(
      "Destination folder permission expired. Please re-select or re-authorize the folder in the popup."
    );
    err.code = "DESTINATION_PERMISSION_REQUIRED";
    throw err;
  }
  if (!(blob instanceof Blob) || blob.size <= 0) {
    throw new Error("Generated media file is empty");
  }

  const { fileHandle, fileName } = await reserveUniqueFileHandle(dirHandle, desiredFileName, defaultExt);
  const writable = await fileHandle.createWritable({ keepExistingData: false });
  try {
    if (typeof blob.stream === "function") {
      await blob.stream().pipeTo(writable);
    } else {
      const buf = await blob.arrayBuffer();
      await writable.write(buf);
      await writable.close();
    }
  } catch (writeErr) {
    try {
      await writable.abort();
    } catch (_) {}
    throw writeErr;
  }

  return {
    fileName,
    directoryName: String(dirHandle.name || "Selected Folder"),
    bytesWritten: blob.size,
  };
}

globalThis.VDDestination = {
  DESTINATION_HANDLE_KEY,
  DESTINATION_META_KEY,
  getSavedDestinationMeta,
  getSavedDestinationRecord,
  getSavedDestinationHandle,
  saveDestinationHandle,
  clearSavedDestination,
  hasCustomDownloadDestination,
  queryDestinationPermission,
  getDestinationStatus,
};
