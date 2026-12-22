/**
 * Pure helper utilities for safe media/subtitle validation, filename sanitization,
 * onDeterminingFilename resolution, and single-prompt Save As coordination.
 */

export const MEDIA_EXTENSIONS = new Set([
  ".mp4",
  ".m4v",
  ".mov",
  ".webm",
  ".mkv",
  ".m4a",
  ".mp3",
  ".aac",
  ".ogg",
  ".opus",
  ".wav",
  ".vtt",
  ".srt",
]);

const DEFAULT_STEM_BY_EXT = Object.freeze({
  ".mp4": "untitled_video",
  ".webm": "untitled_video",
  ".mov": "untitled_video",
  ".mkv": "untitled_video",
  ".m4a": "untitled_audio",
  ".mp3": "untitled_audio",
  ".aac": "untitled_audio",
  ".vtt": "subtitles",
  ".srt": "subtitles",
});

const REJECTED_MEDIA_CONTENT_TYPES = [
  "text/",
  "application/json",
  "application/ld+json",
  "application/problem+json",
  "application/xml",
  "text/xml",
  "application/xhtml+xml",
  "application/vnd.apple.mpegurl",
  "application/x-mpegurl",
  "audio/mpegurl",
  "audio/x-mpegurl",
  "application/dash+xml",
  "application/javascript",
  "text/javascript",
];

function normalizeExt(ext, fallback = ".mp4") {
  const raw = String(ext || "").trim().toLowerCase();
  if (/^\.[a-z0-9]{2,5}$/.test(raw)) return raw;
  if (/^[a-z0-9]{2,5}$/.test(raw)) return `.${raw}`;
  return fallback;
}

const MAX_FILENAME_STEM_LENGTH = 150;
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function sanitizeFileName(title, fallbackStem = "Untitled_Video") {
  const fallback =
    String(fallbackStem || "Untitled_Video")
      .replace(/[^a-z0-9\-_]/gi, "_")
      .replace(/_+/g, "_")
      .replace(/^[_-]+|[_-]+$/g, "") || "Untitled_Video";

  if (!title) return fallback;

  // Keep the human-readable title (any language, spaces, case) and only remove what
  // Windows/Chrome reject: reserved characters, control and bidi-control characters.
  let cleaned = String(title)
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/\s*:\s*/g, " - ")
    .replace(/[\/\\|]/g, "-")
    .replace(/[<>"?*]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s._-]+|[\s.]+$/g, "");

  if (cleaned.length > MAX_FILENAME_STEM_LENGTH) {
    cleaned = Array.from(cleaned).slice(0, MAX_FILENAME_STEM_LENGTH).join("").replace(/[\s.]+$/g, "");
  }
  if (WINDOWS_RESERVED_NAMES.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }

  if (!cleaned || !/[\p{L}\p{N}]/u.test(cleaned)) {
    return fallback.toLowerCase();
  }
  return cleaned;
}

export function inferExtensionFromMimeOrType({
  mime = "",
  downloadType = "",
  fallbackExt = ".mp4",
} = {}) {
  const normalizedMime = String(mime || "").split(";")[0].trim().toLowerCase();
  if (normalizedMime === "text/vtt") return ".vtt";
  if (normalizedMime === "application/x-subrip") return ".srt";
  if (
    normalizedMime === "audio/mp4" ||
    normalizedMime === "audio/x-m4a" ||
    normalizedMime === "audio/m4a" ||
    normalizedMime === "audio/aac"
  ) {
    return ".m4a";
  }
  if (normalizedMime === "audio/mpeg" || normalizedMime === "audio/mp3") return ".mp3";
  if (normalizedMime === "audio/webm" || normalizedMime === "video/webm") return ".webm";
  if (normalizedMime === "video/mp4") return ".mp4";

  const type = String(downloadType || "").trim().toLowerCase();
  if (type === "subtitles") return ".vtt";
  if (type === "audio") return ".m4a";
  if (type === "video") return ".mp4";

  return normalizeExt(fallbackExt, ".mp4");
}

export function sanitizeDownloadFilename(fileName, defaultExt = ".mp4") {
  const fallbackExt = normalizeExt(defaultExt, ".mp4");
  const leaf = String(fileName || "")
    .split(/[\\/]/)
    .pop()
    .trim();

  const extMatch = leaf.match(/\.[a-z0-9]{2,5}$/i);
  const ext = extMatch ? extMatch[0].toLowerCase() : fallbackExt;
  const base = extMatch ? leaf.slice(0, -extMatch[0].length) : leaf;
  const fallbackStem = DEFAULT_STEM_BY_EXT[ext] || "untitled_video";
  const cleanBase = sanitizeFileName(base, fallbackStem);

  return `${cleanBase}${ext}`;
}

export function isManifestLikeUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return false;
  if (/^(?:blob|data):/i.test(raw)) return true;
  try {
    const parsed = new URL(raw, "https://player.vimeo.com/");
    const pathname = String(parsed.pathname || "").toLowerCase();
    if (/\.(?:m3u8|mpd|txt|html?)$/i.test(pathname)) return true;
    if (/\/(?:playlist|master)\.json$/i.test(pathname)) return true;
    if (/\/v2\/playlist\//i.test(pathname)) return true;
    return false;
  } catch (_) {
    return /\.(?:m3u8|mpd)(?:$|[?#])|playlist\.json|\/v2\/playlist\//i.test(raw);
  }
}

export function isNonProgressiveFileEntry(entry) {
  if (!entry || typeof entry !== "object") return true;
  const url = entry.link || entry.url;
  if (!url || typeof url !== "string") return true;
  const quality = String(entry.quality || "").trim().toLowerCase();
  const rendition = String(entry.rendition || "").trim().toLowerCase();
  const mime = String(entry.type || entry.mime || "").trim().toLowerCase();
  if (quality === "hls" || quality === "dash") return true;
  if (rendition === "adaptive") return true;
  if (/mpegurl|dash\+xml|text\/|json|xml|html/i.test(mime)) return true;
  if (isManifestLikeUrl(url)) return true;
  return false;
}

export function isRejectedMediaContentType(contentType) {
  const normalized = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (!normalized) return false;
  return REJECTED_MEDIA_CONTENT_TYPES.some(
    (prefix) => normalized === prefix || (prefix.endsWith("/") && normalized.startsWith(prefix))
  );
}

export function isValidMediaContentType(contentType) {
  const normalized = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (!normalized) return true;
  if (isRejectedMediaContentType(normalized)) return false;
  if (
    normalized.startsWith("video/") ||
    normalized.startsWith("audio/") ||
    normalized === "application/octet-stream" ||
    normalized === "binary/octet-stream"
  ) {
    return true;
  }
  return false;
}

export function looksLikeTextOrManifestBytes(inputBytes, contentType = "") {
  if (!inputBytes) return false;
  const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (bytes.length === 0) return true;

  let offset = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    offset = 3;
  }
  while (offset < bytes.length) {
    const b = bytes[offset];
    if (b === 0x20 || b === 0x09 || b === 0x0d || b === 0x0a) {
      offset += 1;
    } else {
      break;
    }
  }

  const sliceEnd = Math.min(bytes.length, offset + 512);
  let textHead = "";
  for (let i = offset; i < sliceEnd; i += 1) {
    textHead += String.fromCharCode(bytes[i]);
  }
  const lowerHead = textHead.toLowerCase();

  if (
    lowerHead.startsWith("<!doctype") ||
    lowerHead.startsWith("<html") ||
    lowerHead.startsWith("<head") ||
    lowerHead.startsWith("<body") ||
    lowerHead.startsWith("<?xml") ||
    lowerHead.startsWith("<error") ||
    lowerHead.startsWith("<mpd") ||
    lowerHead.startsWith("#extm3u") ||
    lowerHead.startsWith("webvtt")
  ) {
    return true;
  }

  const normalizedCt = String(contentType || "").split(";")[0].trim().toLowerCase();
  const isGenericBinaryCt =
    !normalizedCt ||
    normalizedCt === "application/octet-stream" ||
    normalizedCt === "binary/octet-stream";

  if ((lowerHead.startsWith("{") || lowerHead.startsWith("[")) && (isGenericBinaryCt || isRejectedMediaContentType(normalizedCt))) {
    return true;
  }

  if (isGenericBinaryCt && bytes.length - offset >= 16) {
    let allPrintableAscii = true;
    for (let i = offset; i < sliceEnd; i += 1) {
      const b = bytes[i];
      const isAsciiText = (b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d;
      if (!isAsciiText) {
        allPrintableAscii = false;
        break;
      }
    }
    if (allPrintableAscii) return true;
  }

  return false;
}

export function validateSubtitlePayload(text, contentType = "") {
  const ct = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (
    ct === "text/html" ||
    ct === "application/xhtml+xml" ||
    ct === "application/json" ||
    ct === "application/xml" ||
    ct === "text/xml"
  ) {
    return false;
  }
  const trimmed = String(text || "")
    .replace(/^\uFEFF/, "")
    .trim();
  if (!trimmed) return false;
  const lower = trimmed.slice(0, 256).toLowerCase();
  if (
    lower.startsWith("<!doctype") ||
    lower.startsWith("<html") ||
    lower.startsWith("<head") ||
    lower.startsWith("<body") ||
    lower.startsWith("<?xml") ||
    lower.startsWith("<error") ||
    lower.startsWith("{") ||
    lower.startsWith("[")
  ) {
    return false;
  }
  if (/^WEBVTT(?:\s|$)/i.test(trimmed)) return true;
  if (/^#EXTM3U\b/i.test(trimmed)) return true;
  if (/\d{1,2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{3}/.test(trimmed)) return true;
  return false;
}

export function isOwnExtensionDownload(downloadItem, extensionId) {
  if (!downloadItem || !extensionId) return false;
  if (downloadItem.byExtensionId && downloadItem.byExtensionId === extensionId) {
    return true;
  }
  const urls = [downloadItem.finalUrl, downloadItem.url];
  const extPrefix = `chrome-extension://${extensionId}/`.toLowerCase();
  const blobPrefix = `blob:chrome-extension://${extensionId}/`.toLowerCase();
  return urls.some((u) => {
    const val = String(u || "").toLowerCase();
    return val.startsWith(extPrefix) || val.startsWith(blobPrefix);
  });
}

function isGenericOrUuidFilename(name) {
  const leaf = String(name || "").split(/[\\/]/).pop().trim();
  if (!leaf) return true;
  const stem = leaf.replace(/\.[a-z0-9]{2,5}$/i, "");
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stem)) {
    return true;
  }
  if (/^(?:download|untitled|file|data)$/i.test(stem)) {
    return true;
  }
  return false;
}

export function resolveSuggestedFilename({
  downloadItem = {},
  registryName = null,
  registryTitle = null,
  registryDownloadType = null,
  pendingName = null,
  offscreenSuggestedName = null,
} = {}) {
  const url = String(downloadItem?.finalUrl || downloadItem?.url || "");
  const isBlobUrl = /^blob:chrome-extension:\/\//i.test(url);
  const itemFilename = String(downloadItem?.filename || "").trim();
  const mimeExt = inferExtensionFromMimeOrType({
    mime: downloadItem?.mime,
    downloadType: registryDownloadType,
    fallbackExt: "",
  });

  let chosen = null;
  let usedOffscreenHint = false;

  if (pendingName && String(pendingName).trim()) {
    chosen = String(pendingName).trim();
  } else if (registryName && String(registryName).trim()) {
    chosen = String(registryName).trim();
  } else if (registryTitle && String(registryTitle).trim()) {
    const ext = inferExtensionFromMimeOrType({
      mime: downloadItem?.mime,
      downloadType: registryDownloadType,
      fallbackExt: ".mp4",
    });
    chosen = `${sanitizeFileName(registryTitle, DEFAULT_STEM_BY_EXT[ext] || "untitled_video")}${ext}`;
  } else if (
    itemFilename &&
    !isGenericOrUuidFilename(itemFilename) &&
    !(isBlobUrl && /\.txt$/i.test(itemFilename))
  ) {
    chosen = itemFilename;
  } else if (isBlobUrl && offscreenSuggestedName && String(offscreenSuggestedName).trim()) {
    chosen = String(offscreenSuggestedName).trim();
    usedOffscreenHint = true;
  } else if (itemFilename && !/\.txt$/i.test(itemFilename)) {
    chosen = itemFilename;
  }

  const fallbackExt = mimeExt || ".mp4";
  const filename = sanitizeDownloadFilename(chosen || "", fallbackExt);
  return { filename, usedOffscreenHint };
}

export function shouldFallbackOffscreenSave(response, sendError) {
  if (response && response.success === true) return false;
  if (response && response.cancelled === true) return false;
  if (response && response.fallback === false) return false;
  if (response && response.success === false && response.fallback === true) return true;
  if (!response && sendError) {
    const msg = String(sendError?.message || sendError || "");
    return /receiving end does not exist|could not establish connection/i.test(msg);
  }
  return false;
}

export function markSavePromptShown(options) {
  if (!options || typeof options !== "object") return;
  options._savePromptShown = true;
  if (options.downloadContext && typeof options.downloadContext === "object") {
    options.downloadContext._savePromptShown = true;
  }
}

export function hasSavePromptBeenShown(options) {
  if (!options || typeof options !== "object") return false;
  return Boolean(options._savePromptShown || options.downloadContext?._savePromptShown);
}

export function markSavedToDestination(options, details = {}) {
  if (!options || typeof options !== "object") return;
  options._savedToDestination = true;
  if (details && typeof details === "object") {
    options._savedDestinationDetails = details;
  }
  if (options.downloadContext && typeof options.downloadContext === "object") {
    options.downloadContext._savedToDestination = true;
    if (details && typeof details === "object") {
      options.downloadContext._savedDestinationDetails = details;
    }
  }
}

export function hasSavedToDestination(options) {
  if (!options || typeof options !== "object") return false;
  return Boolean(options._savedToDestination || options.downloadContext?._savedToDestination);
}

export function buildIndexedFilenameCandidate(fileName, index = 0, defaultExt = ".mp4") {
  const safeName = sanitizeDownloadFilename(fileName, defaultExt);
  const idx = Number.isInteger(index) && index > 0 ? index : 0;
  if (idx === 0) return safeName;
  const extMatch = safeName.match(/\.[a-z0-9]{2,5}$/i);
  const ext = extMatch ? extMatch[0] : "";
  const stem = extMatch ? safeName.slice(0, -ext.length) : safeName;
  return `${stem} (${idx})${ext}`;
}
