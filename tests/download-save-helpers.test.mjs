import test from "node:test";
import assert from "node:assert/strict";

import {
  sanitizeFileName,
  sanitizeDownloadFilename,
  inferExtensionFromMimeOrType,
  isManifestLikeUrl,
  isNonProgressiveFileEntry,
  isRejectedMediaContentType,
  isValidMediaContentType,
  looksLikeTextOrManifestBytes,
  validateSubtitlePayload,
  isOwnExtensionDownload,
  resolveSuggestedFilename,
  shouldFallbackOffscreenSave,
  markSavePromptShown,
  hasSavePromptBeenShown,
} from "../download-save-helpers.js";

test("sanitizeFileName never returns empty or dot-only stems for non-ASCII or punctuation titles", () => {
  assert.equal(sanitizeFileName("Lesson 01: Intro!"), "lesson_01_intro");
  assert.equal(sanitizeFileName("日本語のビデオ"), "untitled_video");
  assert.equal(sanitizeFileName("שיעור ראשון", "subtitles"), "subtitles");
  assert.equal(sanitizeFileName("---___---"), "untitled_video");
  assert.equal(sanitizeFileName(""), "Untitled_Video");
});

test("sanitizeDownloadFilename preserves valid extensions and guarantees a safe stem", () => {
  assert.equal(sanitizeDownloadFilename("My Course Video.mp4", ".mp4"), "my_course_video.mp4");
  assert.equal(sanitizeDownloadFilename("שיעור.mp4", ".mp4"), "untitled_video.mp4");
  assert.equal(sanitizeDownloadFilename("שיעור.m4a", ".m4a"), "untitled_audio.m4a");
  assert.equal(sanitizeDownloadFilename("שיעור.vtt", ".vtt"), "subtitles.vtt");
  assert.equal(sanitizeDownloadFilename("/tmp/evil/path/audio_track.m4a", ".mp4"), "audio_track.m4a");
  assert.equal(sanitizeDownloadFilename(".mp4", ".mp4"), "untitled_video.mp4");
});

test("inferExtensionFromMimeOrType maps video, audio, and subtitles accurately", () => {
  assert.equal(inferExtensionFromMimeOrType({ mime: "text/vtt; charset=utf-8" }), ".vtt");
  assert.equal(inferExtensionFromMimeOrType({ mime: "application/x-subrip" }), ".srt");
  assert.equal(inferExtensionFromMimeOrType({ mime: "audio/mp4" }), ".m4a");
  assert.equal(inferExtensionFromMimeOrType({ mime: "video/webm" }), ".webm");
  assert.equal(inferExtensionFromMimeOrType({ downloadType: "audio" }), ".m4a");
  assert.equal(inferExtensionFromMimeOrType({ downloadType: "subtitles" }), ".vtt");
  assert.equal(inferExtensionFromMimeOrType({ downloadType: "video" }), ".mp4");
});

test("isManifestLikeUrl and isNonProgressiveFileEntry reject playlists, manifests, and blobs", () => {
  assert.equal(isManifestLikeUrl("https://vod-adaptive-ak.vimeocdn.com/foo/playlist.m3u8?sf=ts"), true);
  assert.equal(isManifestLikeUrl("https://vod-adaptive-ak.vimeocdn.com/foo/v2/playlist/av/primary/playlist.json"), true);
  assert.equal(isManifestLikeUrl("https://cdn.example.com/manifest.mpd"), true);
  assert.equal(isManifestLikeUrl("blob:https://player.vimeo.com/1234"), true);
  assert.equal(isManifestLikeUrl("https://vod-progressive.akamaized.net/exp=123/video.mp4?token=abc"), false);

  assert.equal(isNonProgressiveFileEntry({ quality: "hls", link: "https://player.vimeo.com/video.mp4" }), true);
  assert.equal(isNonProgressiveFileEntry({ rendition: "adaptive", url: "https://cdn.example.com/stream" }), true);
  assert.equal(isNonProgressiveFileEntry({ type: "application/x-mpegURL", link: "https://cdn.example.com/a" }), true);
  assert.equal(isNonProgressiveFileEntry({ quality: "1080p", url: "https://vod-progressive.akamaized.net/1080.mp4" }), false);
});

test("media content-type and byte sniffing reject HTML, JSON, XML, M3U8, and plain text error payloads", () => {
  assert.equal(isRejectedMediaContentType("text/html; charset=utf-8"), true);
  assert.equal(isRejectedMediaContentType("text/plain"), true);
  assert.equal(isRejectedMediaContentType("application/json"), true);
  assert.equal(isRejectedMediaContentType("application/xml"), true);
  assert.equal(isRejectedMediaContentType("application/vnd.apple.mpegurl"), true);
  assert.equal(isValidMediaContentType("video/mp4"), true);
  assert.equal(isValidMediaContentType("audio/mp4"), true);
  assert.equal(isValidMediaContentType("application/octet-stream"), true);
  assert.equal(isValidMediaContentType("text/html"), false);

  const enc = new TextEncoder();
  assert.equal(looksLikeTextOrManifestBytes(enc.encode("<!DOCTYPE html><html>403</html>"), "video/mp4"), true);
  assert.equal(looksLikeTextOrManifestBytes(enc.encode("#EXTM3U\n#EXT-X-VERSION:6"), "application/octet-stream"), true);
  assert.equal(looksLikeTextOrManifestBytes(enc.encode('{"error":"forbidden"}'), "application/octet-stream"), true);
  assert.equal(looksLikeTextOrManifestBytes(enc.encode("<Error><Code>AccessDenied</Code></Error>"), ""), true);
  assert.equal(looksLikeTextOrManifestBytes(enc.encode("Access denied for this domain embed."), "application/octet-stream"), true);

  // Real MP4 ftyp header (binary size bytes 00 00 00 18 + 'ftypisom')
  const mp4Header = new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
  ]);
  assert.equal(looksLikeTextOrManifestBytes(mp4Header, "video/mp4"), false);
  assert.equal(looksLikeTextOrManifestBytes(mp4Header, "application/octet-stream"), false);
});

test("validateSubtitlePayload accepts VTT/SRT/HLS-subtitles and rejects HTML/JSON error pages", () => {
  assert.equal(validateSubtitlePayload("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello", "text/vtt"), true);
  assert.equal(validateSubtitlePayload("1\n00:00:01,000 --> 00:00:03,000\nHello", "text/plain"), true);
  assert.equal(validateSubtitlePayload("#EXTM3U\n#EXTINF:6.0,\nseg0.vtt", "application/vnd.apple.mpegurl"), true);
  assert.equal(validateSubtitlePayload("<html><body>Login required</body></html>", "text/html"), false);
  assert.equal(validateSubtitlePayload('{"error":"not found"}', "text/plain"), false);
  assert.equal(validateSubtitlePayload("WEBVTT\n00:00:00.000 --> 00:00:01.000\nHi", "text/html"), false);
});

test("isOwnExtensionDownload recognizes both chrome-extension and blob:chrome-extension URLs", () => {
  const extId = "abcdefghijklmnop";
  assert.equal(isOwnExtensionDownload({ byExtensionId: extId, url: "https://example.com/a.mp4" }, extId), true);
  assert.equal(isOwnExtensionDownload({ url: `blob:chrome-extension://${extId}/uuid-123` }, extId), true);
  assert.equal(isOwnExtensionDownload({ url: `chrome-extension://${extId}/file.mp4` }, extId), true);
  assert.equal(isOwnExtensionDownload({ byExtensionId: "other-ext", url: "https://example.com/a.mp4" }, extId), false);
  assert.equal(isOwnExtensionDownload({ url: "blob:chrome-extension://other-ext/uuid" }, extId), false);
});

test("resolveSuggestedFilename keeps subtitles/audio extensions and blocks stale offscreen hints on non-blob downloads", () => {
  // Stale offscreen MP4 hint must NOT overwrite a subtitle data: download
  const sub = resolveSuggestedFilename({
    downloadItem: {
      url: "data:text/vtt;base64,V0VCVlRU",
      filename: "lesson_1_en.vtt",
      mime: "text/vtt",
    },
    offscreenSuggestedName: "previous_video.mp4",
  });
  assert.equal(sub.filename, "lesson_1_en.vtt");
  assert.equal(sub.usedOffscreenHint, false);

  // Offscreen blob anchor with UUID.txt gets rescued by offscreenSuggestedName
  const blobFallback = resolveSuggestedFilename({
    downloadItem: {
      url: "blob:chrome-extension://ext123/12345678-1234-1234-1234-1234567890ab",
      filename: "12345678-1234-1234-1234-1234567890ab.txt",
      mime: "video/mp4",
    },
    offscreenSuggestedName: "course_module_2.mp4",
  });
  assert.equal(blobFallback.filename, "course_module_2.mp4");
  assert.equal(blobFallback.usedOffscreenHint, true);

  // Pending name wins over generic Chrome filename on data: or blob: URLs
  const pendingAudio = resolveSuggestedFilename({
    downloadItem: {
      url: "blob:chrome-extension://ext123/abcd",
      filename: "download.txt",
      mime: "audio/mp4",
    },
    pendingName: "podcast_episode.m4a",
  });
  assert.equal(pendingAudio.filename, "podcast_episode.m4a");
  assert.equal(pendingAudio.usedOffscreenHint, false);

  // Non-ASCII title in registry never yields ".mp4"
  const nonAscii = resolveSuggestedFilename({
    downloadItem: { url: "https://cdn.example.com/video.mp4", filename: "" },
    registryTitle: "שלום עולם",
    registryDownloadType: "audio",
  });
  assert.equal(nonAscii.filename, "untitled_audio.m4a");
});

test("shouldFallbackOffscreenSave prevents double Save dialogs after cancel or ambiguous channel errors", () => {
  assert.equal(shouldFallbackOffscreenSave({ success: true, chromeDownloadId: 42 }, null), false);
  assert.equal(shouldFallbackOffscreenSave({ success: false, cancelled: true, fallback: false }, null), false);
  assert.equal(shouldFallbackOffscreenSave({ success: false, fallback: false }, null), false);
  assert.equal(shouldFallbackOffscreenSave({ success: false, fallback: true }, null), true);
  assert.equal(
    shouldFallbackOffscreenSave(null, new Error("A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received")),
    false
  );
  assert.equal(
    shouldFallbackOffscreenSave(null, new Error("Could not establish connection. Receiving end does not exist.")),
    true
  );
});

test("save prompt guard propagates via shared downloadContext across fallback attempts", () => {
  const ctx = {};
  const opts1 = { downloadContext: ctx };
  const opts2 = { downloadContext: ctx };
  assert.equal(hasSavePromptBeenShown(opts1), false);
  markSavePromptShown(opts1);
  assert.equal(hasSavePromptBeenShown(opts1), true);
  assert.equal(hasSavePromptBeenShown(opts2), true);
});
