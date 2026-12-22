// FastStream-based offscreen script for HLS processing (Enhanced with fMP4 support)
import './site-config.js';
import './logger.js';
try {
  const map = { none: 'silent', error: 'error', warn: 'warn', log: 'info', info: 'info', debug: 'debug' };
  const sc = globalThis.SiteConfig || {};
  const lvl = map[String(sc.LOG_LEVEL || '').toLowerCase()] || undefined;
  const loggerRef = typeof globalThis.VimeoLogger !== 'undefined' ? globalThis.VimeoLogger : globalThis.sLogger;
  if (lvl && loggerRef && typeof loggerRef.setLevel === 'function') loggerRef.setLevel(lvl);
} catch (_) {}
import {
  set as idbSet,
  get as idbGet,
  remove as idbRemove,
} from "./indexed-db.js";
import {
  sanitizeDownloadFilename,
  shouldFallbackOffscreenSave,
  isManifestLikeUrl,
  isValidMediaContentType,
  looksLikeTextOrManifestBytes,
} from "./download-save-helpers.js";
import {
  getSavedDestinationHandle,
  getDestinationStatus,
  queryDestinationPermission,
  reserveUniqueFileHandle,
  writeBlobToDestinationDirectory,
} from "./destination-storage.js";

console.log("🚀 FastStream Offscreen script starting...");

// Global variables to hold loaded modules
let SimpleHLS2MP4Converter = null;

// Utility functions
const getBatchSize = (totalSegments) => Math.min(10, totalSegments);

const debugLog = (message, level = "info") => {
  // Only log important messages to reduce spam
  const isImportant = message.includes('❌') || message.includes('✅') || 
                     message.includes('Starting') || message.includes('Failed') || 
                     message.includes('completed') || level === "error";
  
  if (isImportant) {
    console.log(message);
    try {
      chrome.runtime
        .sendMessage({
          type: "DEBUG_MESSAGE",
          message: `📱 FASTSTREAM OFFSCREEN: ${message}`,
          level: level,
        })
        .catch(() => {});
    } catch (error) {}
  }
};

const toUint8Array = (data) => {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data);
};

const containsMP4Box = (data, boxType) => {
  const dataArray = toUint8Array(data);
  const boxBytes = new TextEncoder().encode(boxType);
  for (let i = 0; i <= dataArray.length - boxBytes.length; i++) {
    let match = true;
    for (let j = 0; j < boxBytes.length; j++) {
      if (dataArray[i + j] !== boxBytes[j]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
};

const isSegmentFMP4 = (segmentData) => {
  try {
    const data = toUint8Array(segmentData);
    if (data.length < 16) return false;

    const hasMP4Boxes = containsMP4Box(data, "ftyp") || 
                       containsMP4Box(data, "moof") || 
                       containsMP4Box(data, "moov");
    
    return hasMP4Boxes;
  } catch (error) {
    return false;
  }
};

const getMP4BoxType = (data) => {
  if (data.length < 8) return "unknown";
  const type = String.fromCharCode(data[4], data[5], data[6], data[7]);
  const knownTypes = [
    "ftyp", "moov", "moof", "mdat", "free", "skip", "wide", "pdin", "meco", "styp",
  ];
  return knownTypes.includes(type) ? type : "unknown";
};

const containsBox = (data, boxType) => containsMP4Box(data, boxType);

const readAscii = (bytes, offset, length) => {
  try {
    if (!bytes || offset < 0 || length <= 0 || offset + length > bytes.length) return "";
    let value = "";
    for (let i = offset; i < offset + length; i += 1) {
      value += String.fromCharCode(bytes[i]);
    }
    return value;
  } catch (_) {
    return "";
  }
};

const findMP4BoxPayload = (bytes, boxType) => {
  try {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (!data || data.length < 8 || !boxType) return null;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let offset = 0; offset <= data.length - 8; offset += 1) {
      if (readAscii(data, offset + 4, 4) !== boxType) continue;
      const size = view.getUint32(offset);
      if (!Number.isFinite(size) || size < 8 || offset + size > data.length) continue;
      return data.slice(offset + 8, offset + size);
    }
  } catch (_) {}
  return null;
};

const codecStringFromAvcC = (avcConfig) => {
  try {
    if (!avcConfig || avcConfig.length < 4) return "avc1.42E01E";
    return `avc1.${[avcConfig[1], avcConfig[2], avcConfig[3]]
      .map((value) => value.toString(16).padStart(2, "0"))
      .join("")}`;
  } catch (_) {
    return "avc1.42E01E";
  }
};

const buildFallbackVideoDecoderConfig = async (videoBlob, videoTrack) => {
  try {
    const prefix = new Uint8Array(await videoBlob.slice(0, Math.min(videoBlob.size || 0, 1024 * 1024)).arrayBuffer());
    const avcConfig = findMP4BoxPayload(prefix, "avcC");
    if (!avcConfig) return null;
    return {
      codec: codecStringFromAvcC(avcConfig),
      codedWidth: videoTrack?.codedWidth || videoTrack?.displayWidth || 1920,
      codedHeight: videoTrack?.codedHeight || videoTrack?.displayHeight || 1080,
      description: avcConfig,
    };
  } catch (_) {
    return null;
  }
};

const parseMpdData = (mpdData) => {
  try {
    let mpdXml = "";
    if (typeof mpdData === "string") {
      mpdXml = mpdData;
    } else if (mpdData.mpdContent) {
      mpdXml = mpdData.mpdContent;
    } else if (mpdData.manifestContent) {
      mpdXml = mpdData.manifestContent;
    } else {
      debugLog("DASH MPD: Unknown data format, using defaults");
      mpdXml = "";
    }

    debugLog(`DASH MPD: Processing XML length: ${mpdXml.length} chars`);

    let totalDuration = 509.037;
    const durationMatch = mpdXml.match(/mediaPresentationDuration="PT([\d.]+)S"/);
    if (durationMatch) {
      totalDuration = parseFloat(durationMatch[1]);
      debugLog(`DASH MPD: Found duration: ${totalDuration}s`);
    }

    const timescale = 1000000;
    const segmentTimeline = { video: [], audio: [] };

    // Parse audio AdaptationSet
    const audioAdaptationMatch = mpdXml.match(
      /<AdaptationSet[^>]*contentType="audio"[^>]*>.*?<\/AdaptationSet>/s
    );
    if (audioAdaptationMatch) {
      const audioSection = audioAdaptationMatch[0];
      const audioTimelineMatches = [
        ...audioSection.matchAll(/<S t="(\d+)" d="(\d+)"/g),
      ];
      audioTimelineMatches.forEach((match) => {
        const t = parseInt(match[1]);
        const d = parseInt(match[2]);
        segmentTimeline.audio.push({ t, d });
      });
      debugLog(`DASH MPD: Found ${segmentTimeline.audio.length} audio timeline entries`);
    }

    // Parse video AdaptationSet
    const allAdaptationSets = [
      ...mpdXml.matchAll(/<AdaptationSet[^>]*>.*?<\/AdaptationSet>/gs),
    ];
    for (const adaptationSet of allAdaptationSets) {
      const section = adaptationSet[0];
      if (section.includes('contentType="audio"')) continue;

      const representations = [
        ...section.matchAll(/<Representation[^>]*bandwidth="(\d+)"[^>]*>/g),
      ];
      const hasHighBandwidth = representations.some(
        (rep) => parseInt(rep[1]) > 500000
      );

      if (hasHighBandwidth) {
        const videoTimelineMatches = [
          ...section.matchAll(/<S t="(\d+)" d="(\d+)"/g),
        ];
        videoTimelineMatches.forEach((match) => {
          const t = parseInt(match[1]);
          const d = parseInt(match[2]);
          segmentTimeline.video.push({ t, d });
        });
        debugLog(`DASH MPD: Found ${segmentTimeline.video.length} video timeline entries`);
        break;
      }
    }

    return { totalDuration, timescale, segmentTimeline };
  } catch (error) {
    debugLog(`DASH MPD: Parse failed, using defaults: ${error.message}`);
    return {
      totalDuration: 509.037,
      timescale: 1000000,
      segmentTimeline: { video: [], audio: [] },
    };
  }
};

const clickDownloadAnchor = (blobUrl, fileName) => {
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
};

const downloadBlob = async (blob, fileName, notificationName = fileName, options = {}) => {
  if (!(blob instanceof Blob) || blob.size <= 0) {
    throw new Error("Generated media file is empty");
  }
  const defaultExt = /\.m4a$/i.test(String(fileName || ""))
    ? ".m4a"
    : /\.webm$/i.test(String(fileName || ""))
      ? ".webm"
      : /\.srt$/i.test(String(fileName || ""))
        ? ".srt"
        : /\.vtt$/i.test(String(fileName || ""))
          ? ".vtt"
          : ".mp4";
  const safeFileName = sanitizeDownloadFilename(fileName, defaultExt);

  // If the user selected a custom destination folder, write directly there without Save As prompts.
  const destHandle = await getSavedDestinationHandle();
  if (destHandle) {
    const saved = await writeBlobToDestinationDirectory(
      destHandle,
      blob,
      safeFileName,
      defaultExt
    );
    try {
      chrome.runtime
        .sendMessage({
          type: "DOWNLOAD_COMPLETE_NOTIFICATION",
          fileName: saved.fileName || notificationName || safeFileName,
          savedToDirectory: true,
        })
        .catch(() => {});
    } catch (_) {}
    return {
      success: true,
      chromeDownloadId: null,
      cancelled: false,
      savedToDirectory: true,
      directoryName: saved.directoryName,
      fileName: saved.fileName,
    };
  }

  const blobUrl = URL.createObjectURL(blob);
  // Notify background that a Save As dialog is about to show so it can keep the offscreen alive
  try {
    chrome.runtime
      .sendMessage({ type: "FASTSTREAM_DOWNLOAD_WILL_PROMPT", fileName: safeFileName })
      .catch(() => {});
  } catch (_) {}
  // Offscreen documents can't use chrome.downloads, so ask the background to open the
  // native Save dialog (Finder on macOS). Only fall back to <a download> when the background
  // failed before prompting (never after user cancel or an ambiguous channel close).
  let saveResponse = null;
  let sendError = null;
  try {
    saveResponse = await chrome.runtime.sendMessage({
      type: "FASTSTREAM_SAVE_AS",
      url: blobUrl,
      fileName: safeFileName,
      requestId: options?.requestId || null,
    });
  } catch (err) {
    sendError = err;
  }
  const usedAnchorFallback = shouldFallbackOffscreenSave(saveResponse, sendError);
  if (usedAnchorFallback) {
    clickDownloadAnchor(blobUrl, safeFileName);
  }
  if (saveResponse?.success || usedAnchorFallback) {
    // Inform background the user clicked; extend the hold window if implemented
    try {
      chrome.runtime
        .sendMessage({ type: "FASTSTREAM_DOWNLOAD_CLICKED", fileName: safeFileName })
        .catch(() => {});
    } catch (_) {}
  }
  // Do not revoke too early — allow the user to complete Save As and the browser to read the data.
  // Give a generous grace period (5 minutes); background will typically close offscreen after idle.
  setTimeout(() => {
    try { URL.revokeObjectURL(blobUrl); } catch (_) {}
  }, 5 * 60 * 1000);

  // When background returned a chromeDownloadId, it tracks the download to real completion/cancellation.
  if (usedAnchorFallback && !saveResponse?.cancelled) {
    try {
      chrome.runtime
        .sendMessage({
          type: "DOWNLOAD_COMPLETE_NOTIFICATION",
          fileName: notificationName || safeFileName,
        })
        .catch(() => {});
    } catch (error) {}
  }

  return {
    success: Boolean(saveResponse?.success || usedAnchorFallback),
    chromeDownloadId: saveResponse?.chromeDownloadId ?? null,
    cancelled: Boolean(saveResponse?.cancelled),
    fileName: safeFileName,
  };
};

// Load modules dynamically
async function loadModules() {
  try {
    debugLog("🔄 Loading modules...");
    debugLog("✅ IndexedDB module imported");

    const { HLS2MP4 } = await import("./modules/hls2mp4/hls2mp4.mjs");

    SimpleHLS2MP4Converter = class FastStreamHLS2MP4Wrapper {
      constructor(options = {}) {
        this.cancelled = false;
        this.progressCallback = options.onProgress;
        this.hls2mp4 = null;
      }

      cancel() {
        this.cancelled = true;
        if (this.hls2mp4) {
          this.hls2mp4.cancel();
        }
      }

      async convertSegments(segments, options = {}) {
        debugLog(`🔧 FastStream converter processing ${segments.length} segments`);
        debugLog(`🔧 Stream format detected: ${options.streamFormat || "unknown"}`);

        try {
          if (this.isFMP4Stream(segments, options)) {
            debugLog("🔧 Detected fMP4 HLS stream with init segments");
            return await this.convertFMP4Segments(segments, options);
          }

          if (options.isDASH || options.segmentType === "DASH") {
            debugLog("🔧 Detected DASH segments, processing...");
            return await this.convertDashSegments(segments, options);
          }

          debugLog("🔧 Processing traditional TS segments");
          return await this.convertTSSegments(segments, options);
        } catch (error) {
          debugLog(`🔧 FastStream conversion failed: ${error.message}`);
          throw error;
        }
      }

      isFMP4Stream(segments, options) {
        if (
          options.streamFormat === "fmp4" ||
          options.sourceUrl?.includes("sf=fmp4") ||
          options.sourceUrl?.includes("format=fmp4")
        ) {
          debugLog("🔧 fMP4 detected via URL parameters");
          return true;
        }

        if (options.manifestContent) {
          const hasMap = options.manifestContent.includes("#EXT-X-MAP:");
          const version6Plus = /#EXT-X-VERSION:([6-9]|\d{2,})/.test(
            options.manifestContent
          );
          if (hasMap || version6Plus) {
            debugLog(`🔧 fMP4 indicators: EXT-X-MAP=${hasMap}, Version6+=${version6Plus}`);
            return true;
          }
        }

        if (segments.length > 0) {
          const firstSegment = segments[0];
          const outer = firstSegment && typeof firstSegment === 'object' && 'data' in firstSegment ? firstSegment.data : firstSegment;
          const bytes = outer && typeof outer === 'object' && 'data' in outer ? outer.data : outer;

          if (
            this.containsMP4Box(bytes, "ftyp") ||
            this.containsMP4Box(bytes, "moof")
          ) {
            debugLog("🔧 Found MP4 box structure in segments");
            return true;
          }
        }

        return false;
      }

      async convertFMP4Segments(segments, options = {}) {
        debugLog(`🔧 Processing ${segments.length} fMP4 HLS segments`);

        try {
          const { initSegments, mediaSegments } = this.separateFMP4Segments(segments);

          debugLog(`🔧 Found ${initSegments.length} init segments and ${mediaSegments.length} media segments`);

          if (initSegments.length === 0) {
            debugLog("🔧 No init segments found, trying fallback concatenation");
            return await this.fallbackConcatenateFMP4(segments, options);
          }

          const completeStream = await this.buildFMP4Stream(
            initSegments,
            mediaSegments,
            options
          );

          const result = await this.processWithMediaBunny(completeStream, options);
          return result;
        } catch (error) {
          debugLog(`🔧 fMP4 processing failed: ${error.message}`);
          debugLog("🔧 Trying fallback: concatenate all fMP4 segments");
          return await this.fallbackConcatenateFMP4(segments, options);
        }
      }

      separateFMP4Segments(segments) {
        const initSegments = [];
        const mediaSegments = [];

        for (let i = 0; i < segments.length; i++) {
          const segment = segments[i];
          const segmentData = segment.data || segment;
          const dataArray = this.toUint8Array(segmentData);

          const isMarkedInit = segment.isInit === true;
          const isContentInit = this.isInitializationSegment(dataArray);
          const isInitSegment = isMarkedInit || isContentInit;


          if (isInitSegment) {
            initSegments.push(dataArray);
          } else {
            mediaSegments.push(dataArray);
          }
        }

        return { initSegments, mediaSegments };
      }

      isInitializationSegment(data) {
        if (data.length < 16) return false;

        const hasFtyp = this.containsMP4Box(data, "ftyp");
        const hasMoov = this.containsMP4Box(data, "moov");
        const hasMoof = this.containsMP4Box(data, "moof");

        if ((hasFtyp || hasMoov) && !hasMoof) {
          return true;
        }

        if (data.length < 10000 && (hasFtyp || hasMoov)) {
          return true;
        }

        return false;
      }

      async buildFMP4Stream(initSegments, mediaSegments, options) {
        debugLog("🔧 Building complete fMP4 stream");

        const initSegment = initSegments.reduce((largest, current) =>
          current.length > largest.length ? current : largest
        );

        debugLog(`🔧 Using init segment: ${initSegment.length} bytes`);

        const streamBlob = new Blob([initSegment, ...mediaSegments], {
          type: "video/mp4",
        });

        debugLog(
          `🔧 Complete fMP4 stream built: ${(
            streamBlob.size /
            1024 /
            1024
          ).toFixed(2)} MB`
        );
        return streamBlob;
      }

      async processWithMediaBunny(streamData, options) {
        const isBlob = streamData instanceof Blob;
        const byteArray = isBlob ? null : this.toUint8Array(streamData);
        const size = isBlob ? streamData.size : byteArray?.byteLength ?? 0;
        debugLog(`🔧 Processing fMP4 with MediaBunny: ${size} bytes`);

        try {
          const {
            Input,
            Output,
            Conversion,
            ALL_FORMATS,
            BufferSource,
            BlobSource,
            Mp4OutputFormat,
            StreamTarget,
          } = await import("./modules/mediabunny/dist/modules/src/index.js");

          const source = isBlob
            ? new BlobSource(streamData)
            : new BufferSource(byteArray);

          const input = new Input({
            source,
            formats: ALL_FORMATS,
          });

          // Stream output directly to OPFS to avoid large in-memory buffers
          const of = await opfsCreateWritableFile("mediabunny-output.mp4");
          const bridge = new WritableStream({
            async write(chunk) {
              await of.writable.write({ type: 'write', position: chunk.position >>> 0, data: chunk.data });
            },
            async close() { try { await of.writable.close(); } catch (_) {} },
            async abort() { try { await of.writable.abort(); } catch (_) {} },
          });
          const output = new Output({
            format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 2 }),
            target: new StreamTarget(bridge, { chunked: true, chunkSize: 2 ** 24 }),
          });

          debugLog("🔧 Starting MediaBunny conversion...");

          const conversion = await Conversion.init({
            input: input,
            output: output,
          });

          await conversion.execute();
          const outBlob = await of.handle.getFile();
          debugLog(`🔧 MediaBunny conversion successful (OPFS): ${(
              outBlob.size /
              1024 /
              1024
            ).toFixed(2)} MB`);

          return outBlob;
        } catch (error) {
          debugLog(`🔧 MediaBunny processing failed: ${error.message}`);
          throw error;
        }
      }

      async fallbackConcatenateFMP4(segments, options) {
        debugLog(`🔧 Fallback: concatenating ${segments.length} fMP4 segments as Blob parts`);

        try {
          const parts = segments.map((segment) => {
            const segmentData = segment.data || segment;
            if (segmentData instanceof Uint8Array || segmentData instanceof ArrayBuffer || segmentData instanceof Blob) return segmentData;
            return new Uint8Array(segmentData);
          });

          const resultBlob = new Blob(parts, { type: "video/mp4" });

          debugLog(`🔧 Fallback concatenation complete: ${(
              resultBlob.size /
              1024 /
              1024
            ).toFixed(2)} MB`);

          return resultBlob;
        } catch (error) {
          debugLog(`🔧 Fallback concatenation failed: ${error.message}`);
          throw error;
        }
      }

      async convertTSSegments(segments, options = {}) {
        debugLog("🔧 Processing traditional TS segments with FastStream HLS2MP4");

        this.hls2mp4 = new HLS2MP4();

        if (this.progressCallback) {
          this.hls2mp4.on("progress", this.progressCallback);
        }

        const finalDuration =
          options.totalDuration || options.duration || segments.length * 2;

        const level = {
          audioCodec: options.audioCodec || "mp4a.40.2",
          videoCodec: options.videoCodec || "avc1.42E01E",
          details: {
            totalduration: finalDuration,
          },
        };

        const zippedFragments = [];

        for (let i = 0; i < segments.length; i++) {
          if (this.cancelled) {
            throw new Error("Conversion cancelled");
          }

          // Unwrap potential wrappers: segment may be { data: { data: Uint8Array, ... } } or similar
          const seg = segments[i];
          const outer = seg && typeof seg === 'object' && 'data' in seg ? seg.data : seg;
          const inner = outer && typeof outer === 'object' && 'data' in outer ? outer.data : outer;

          let arrayBuffer;
          if (inner instanceof ArrayBuffer) {
            arrayBuffer = inner;
          } else if (inner instanceof Uint8Array) {
            // Slice to a tight buffer to avoid including the full underlying ArrayBuffer
            arrayBuffer = inner.byteOffset === 0 && inner.byteLength === inner.buffer.byteLength
              ? inner.buffer
              : inner.slice().buffer;
          } else if (inner instanceof Blob) {
            arrayBuffer = await inner.arrayBuffer();
          } else if (inner && inner.buffer && inner.byteLength !== undefined) {
            // Typed array-like
            try {
              arrayBuffer = new Uint8Array(inner.buffer, inner.byteOffset || 0, inner.byteLength).slice().buffer;
            } catch {
              const blob = new Blob([inner]);
              arrayBuffer = await blob.arrayBuffer();
            }
          } else {
            // Last resort: try to coerce into a Blob then ArrayBuffer
            const blob = new Blob([inner]);
            arrayBuffer = await blob.arrayBuffer();
          }

          const fragment = {
            track: 0,
            fragment: {
              sn: i,
              cc: 0,
            },
            async getEntry() {
              return {
                async getDataFromBlob() {
                  return arrayBuffer;
                },
              };
            },
          };

          zippedFragments.push(fragment);
        }

        debugLog(`🔧 Starting FastStream TS conversion with ${zippedFragments.length} fragments`);

        const resultBlob = await this.hls2mp4.convert(
          level,
          null,
          null,
          null,
          zippedFragments
        );

        debugLog(`🔧 FastStream TS conversion complete: ${(
            resultBlob.size /
            1024 /
            1024
          ).toFixed(2)} MB`);

        return resultBlob;
      }

      toUint8Array = toUint8Array;

      containsMP4Box = containsMP4Box;

      async convertDashSegments(segments, options = {}) {
        debugLog(`🔧 DASH: Processing ${segments.length} DASH segments with proper muxing`);

        try {
          const result = await processDashSegments(
            segments,
            options.mpdData || {}
          );

          if (result.videoBlob && result.audioBlob) {
            debugLog(`🔧 DASH: Successfully created separate files - Video: ${(
                result.videoBlob.size /
                1024 /
                1024
              ).toFixed(2)} MB, Audio: ${(
                result.audioBlob.size /
                1024 /
                1024
              ).toFixed(2)} MB`);
            return result;
          } else if (result.videoBlob) {
            debugLog(`🔧 DASH: Successfully created video file: ${(
                result.videoBlob.size /
                1024 /
                1024
              ).toFixed(2)} MB (no audio)`);
            return result;
          } else {
            debugLog(`🔧 DASH: Successfully created ${(
                result.size /
                1024 /
                1024
              ).toFixed(2)} MB file`);
            return result;
          }
        } catch (error) {
          debugLog(`🔧 DASH: Processing failed: ${error.message}`);
          throw error;
        }
      }

      destroy() {
        if (this.hls2mp4) {
          this.hls2mp4.destroy();
          this.hls2mp4 = null;
        }
      }
    };

    debugLog("✅ All modules loaded successfully");
    return true;
  } catch (error) {
    debugLog(`❌ Failed to load modules: ${error.message}`);
    console.error("Failed to load modules:", error);
    return false;
  }
}

// OPFS helpers for large streaming outputs
async function opfsCreateWritableFile(suggestedName) {
  const root = await navigator.storage.getDirectory();
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  const safeName = suggestedName && suggestedName.trim() ? suggestedName : `output-${stamp}.mp4`;
  const unique = `${safeName.replace(/\s+/g, '_').replace(/[^\w\-.]/g, '')}-${stamp}-${rand}`;
  const handle = await root.getFileHandle(unique, { create: true });
  const writable = await handle.createWritable({ keepExistingData: false });
  return { root, handle, writable, name: unique };
}

async function opfsCloseToBlob(handle, writable) {
  try { await writable.close(); } catch (_) {}
  const file = await handle.getFile();
  return file; // File extends Blob; URL.createObjectURL will stream from OPFS
}

// Load all segments at once
async function loadAllSegments(segmentsKey, totalSegments) {
  debugLog(`🔍 Loading all ${totalSegments} segments...`);

  const segments = [];
  const BATCH_SIZE = getBatchSize(totalSegments);

  for (let i = 0; i < totalSegments; i += BATCH_SIZE) {
    const batchEnd = Math.min(i + BATCH_SIZE, totalSegments);
    const batchPromises = [];

    for (let j = i; j < batchEnd; j++) {
      const segmentKey = `${segmentsKey}_${j}`;
      batchPromises.push(
        idbGet(segmentKey).then(async (segmentData) => {
          if (segmentData) {
            await idbRemove(segmentKey);
            return {
              index: j,
              data: segmentData,
            };
          }
          return null;
        })
      );
    }

    const batchResults = await Promise.all(batchPromises);

    for (const result of batchResults) {
      if (result && result.data) {
        segments.push(result);
      }
    }

    const loadedCount = batchResults.filter((r) => r && r.data).length;
    debugLog(`🔍 Batch ${
        Math.floor(i / BATCH_SIZE) + 1
      }: Loaded ${loadedCount} segments`);
  }

  segments.sort((a, b) => a.index - b.index);
  debugLog(`🔍 ✅ Successfully loaded ${segments.length} segments total`);

  return segments;
}

// Load separate A/V segments
async function loadSeparateAVSegments(
  segmentsKey,
  totalSegments,
  videoCount,
  audioCount
) {
  debugLog(`🔍 Loading ${videoCount} video and ${audioCount} audio segments...`);

  const videoSegments = [];
  const audioSegments = [];
  const BATCH_SIZE = getBatchSize(totalSegments);

  // Load video segments (indices 0 to videoCount-1)
  for (let i = 0; i < videoCount; i += BATCH_SIZE) {
    const batchEnd = Math.min(i + BATCH_SIZE, videoCount);
    const batchPromises = [];

    for (let j = i; j < batchEnd; j++) {
      const segmentKey = `${segmentsKey}_${j}`;
      batchPromises.push(
        idbGet(segmentKey).then(async (segmentData) => {
          if (segmentData) {
            await idbRemove(segmentKey);
            return {
              index: j,
              data: segmentData.data || segmentData,
              isInitSegment: segmentData.isInitSegment || false,
              segmentType: segmentData.segmentType || 'video',
              segmentIndex: segmentData.segmentIndex || j,
              mimeType: segmentData.mimeType || 'video/mp4'
            };
          }
          return null;
        })
      );
    }

    const batchResults = await Promise.all(batchPromises);
    for (const result of batchResults) {
      if (result && result.data) {
        videoSegments.push(result);
      }
    }
  }

  // Load audio segments (indices videoCount to totalSegments-1)
  for (let i = videoCount; i < totalSegments; i += BATCH_SIZE) {
    const batchEnd = Math.min(i + BATCH_SIZE, totalSegments);
    const batchPromises = [];

    for (let j = i; j < batchEnd; j++) {
      const segmentKey = `${segmentsKey}_${j}`;
      batchPromises.push(
        idbGet(segmentKey).then(async (segmentData) => {
          if (segmentData) {
            await idbRemove(segmentKey);
            return {
              index: j - videoCount,
              data: segmentData.data || segmentData,
              isInitSegment: segmentData.isInitSegment || false,
              segmentType: segmentData.segmentType || 'audio',
              segmentIndex: segmentData.segmentIndex || (j - videoCount),
              mimeType: segmentData.mimeType || 'audio/mp4'
            };
          }
          return null;
        })
      );
    }

    const batchResults = await Promise.all(batchPromises);
    for (const result of batchResults) {
      if (result && result.data) {
        audioSegments.push(result);
      }
    }
  }

  videoSegments.sort((a, b) => a.index - b.index);
  audioSegments.sort((a, b) => a.index - b.index);

  debugLog(`🔍 ✅ Loaded ${videoSegments.length} video and ${audioSegments.length} audio segments`);

  return { videoSegments, audioSegments };
}

async function muxDashStreamsWithMediaBunny(videoBlob, audioBlob) {
  debugLog("🔧 MUXING: Using EncodedVideoPacketSource with proper metadata...");

  try {
    const {
      Input,
      Output,
      ALL_FORMATS,
      BlobSource,
      Mp4OutputFormat,
      EncodedVideoPacketSource,
      EncodedAudioPacketSource,
      EncodedPacketSink,
      StreamTarget,
    } = await import("./modules/mediabunny/dist/modules/src/index.js");

    const videoInput = new Input({ source: new BlobSource(videoBlob), formats: ALL_FORMATS });
    const audioInput = new Input({ source: new BlobSource(audioBlob), formats: ALL_FORMATS });

    const videoTrack = await videoInput.getPrimaryVideoTrack();
    const audioTrack = await audioInput.getPrimaryAudioTrack();

    if (!videoTrack) throw new Error("No video track found");

    const videoWidth = videoTrack.codedWidth || videoTrack.displayWidth || 1920;
    const videoHeight =
      videoTrack.codedHeight || videoTrack.displayHeight || 1080;
    const audioChannels = audioTrack ? audioTrack.numberOfChannels || 2 : 2;
    const audioSampleRate = audioTrack ? audioTrack.sampleRate || 48000 : 48000;

    let videoDecoderConfig = await videoTrack.getDecoderConfig();
    const audioDecoderConfig = audioTrack
      ? await audioTrack.getDecoderConfig()
      : null;
    if (!videoDecoderConfig && videoBlob) {
      videoDecoderConfig = await buildFallbackVideoDecoderConfig(videoBlob, videoTrack);
      if (videoDecoderConfig) {
        debugLog(`🔧 MUXING: Recovered video decoder config from avcC (${videoDecoderConfig.codec})`);
      }
    }

    debugLog(`🔧 MUXING: Video: ${videoWidth}x${videoHeight}, Audio: ${audioChannels}ch @ ${audioSampleRate}Hz`);

    // Stream mux output directly to OPFS
    const of = await opfsCreateWritableFile(`vimeo-mux-${Date.now().toString(36)}.mp4`);
    const bridge = new WritableStream({
      async write(chunk) {
        await of.writable.write({ type: 'write', position: chunk.position >>> 0, data: chunk.data });
      },
      async close() { try { await of.writable.close(); } catch (_) {} },
      async abort() { try { await of.writable.abort(); } catch (_) {} },
    });
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: "fragmented", minimumFragmentDuration: 2 }),
      target: new StreamTarget(bridge, { chunked: true, chunkSize: 2 ** 24 }),
    });

    const videoCodec =
      videoTrack.codec ||
      (videoDecoderConfig?.codec && String(videoDecoderConfig.codec).startsWith("avc") ? "avc" : null);
    if (!videoCodec) {
      throw new Error("No supported video codec found for muxing");
    }

    const videoSource = new EncodedVideoPacketSource(videoCodec);

    let audioSource = null;
    if (audioTrack) {
      const audioCodec =
        audioTrack.codec ||
        (audioDecoderConfig?.codec && String(audioDecoderConfig.codec).startsWith("mp4a") ? "aac" : null);
      if (!audioCodec) {
        throw new Error("No supported audio codec found for muxing");
      }
      audioSource = new EncodedAudioPacketSource(audioCodec);
    }

    output.addVideoTrack(videoSource);
    if (audioSource) {
      output.addAudioTrack(audioSource);
    }

    await output.start();

    const videoSink = new EncodedPacketSink(videoTrack);
    let videoCount = 0;
    let isFirstVideoPacket = true;

    debugLog("🔧 MUXING: Processing video packets...");

    for await (const packet of videoSink.packets()) {
      videoCount++;

      try {
        if (isFirstVideoPacket && videoDecoderConfig) {
          await videoSource.add(packet, {
            decoderConfig: videoDecoderConfig,
          });
          isFirstVideoPacket = false;
          debugLog("🔧 MUXING: Added first video packet with decoder config");
        } else {
          await videoSource.add(packet);
          if (isFirstVideoPacket) {
            isFirstVideoPacket = false;
          }
        }
      } catch (methodError) {
        debugLog(`🔧 MUXING: Error with video packet ${videoCount}: ${methodError.message}`);
        if (videoCount === 1) {
          throw methodError;
        }
      }

      if (videoCount % 100 === 0) {
        debugLog(`🔧 MUXING: Processed ${videoCount} video packets...`);
      }
    }

    debugLog(`🔧 MUXING: Processed ${videoCount} video packets total`);

    if (audioTrack && audioSource) {
      debugLog("🔧 MUXING: Processing audio packets...");

      const audioSink = new EncodedPacketSink(audioTrack);
      let audioCount = 0;
      let isFirstAudioPacket = true;

      for await (const packet of audioSink.packets()) {
        audioCount++;

        try {
          if (isFirstAudioPacket) {
            await audioSource.add(packet, {
              decoderConfig: audioDecoderConfig,
            });
            isFirstAudioPacket = false;
            debugLog("🔧 MUXING: Added first audio packet with decoder config");
          } else {
            await audioSource.add(packet);
          }
        } catch (methodError) {
          debugLog(`🔧 MUXING: Error with audio packet ${audioCount}: ${methodError.message}`);
          if (audioCount === 1) {
            throw methodError;
          }
        }

        if (audioCount % 100 === 0) {
          debugLog(`🔧 MUXING: Processed ${audioCount} audio packets...`);
        }
      }

      debugLog(`🔧 MUXING: Processed ${audioCount} audio packets total`);
    }

    await output.finalize();
    const muxedBlob = await of.handle.getFile();
    debugLog(`✅ MUXING: completed: created ${(muxedBlob.size / 1024 / 1024).toFixed(2)} MB MP4`);
    return muxedBlob;
  } catch (error) {
    debugLog(`❌ MUXING: failed: ${error.message}`);
    throw error;
  }
}

async function processDashSegments(segments, mpdData) {
  debugLog(`🔧 MEDIABUNNY: Processing ${segments.length} DASH segments using Conversion API`);

  let videoBlob = null;
  let audioBlob = null;

  try {
    const { totalDuration, timescale, segmentTimeline } = parseMpdData(mpdData);

    debugLog(`🔧 MEDIABUNNY: Total duration: ${totalDuration}s, Timescale: ${timescale}`);

    const {
      Input,
      Output,
      Conversion,
      ALL_FORMATS,
      BufferSource,
      WebMOutputFormat,
      BufferTarget,
      Mp4OutputFormat,
    } = await import("./modules/mediabunny/dist/modules/src/index.js");

    debugLog("🔧 MEDIABUNNY: Analyzing segment structure...");

    let videoInit = null;
    let audioInit = null;
    const videoMediaSegments = [];
    const audioMediaSegments = [];

    segments.forEach((segment, index) => {
      const segmentData = segment.data || segment;

      let dataArray;
      if (segmentData instanceof Uint8Array) {
        dataArray = segmentData;
      } else if (segmentData instanceof ArrayBuffer) {
        dataArray = new Uint8Array(segmentData);
      } else {
        dataArray = new Uint8Array(segmentData);
      }

      const boxType = getMP4BoxType(dataArray);
      const containsFtyp = boxType === "ftyp" || containsBox(dataArray, "ftyp");
      const containsMoov = containsBox(dataArray, "moov");
      const isInitSegment =
        containsFtyp ||
        containsMoov ||
        segment.isInitSegment ||
        segment.url?.includes("init") ||
        (segment.range && segment.range.includes("0-")) ||
        dataArray.length < 10000;

      const isVideoSegment =
        segment.segmentType === "video" || segment.mimeType?.includes("video");
      const isAudioSegment =
        segment.segmentType === "audio" || segment.mimeType?.includes("audio");

      const likelyAudioBySize =
        dataArray.length < 100000 && dataArray.length > 1000;
      const likelyVideoBySize = dataArray.length > 200000;

      debugLog(`🔧 MEDIABUNNY: Segment ${index}: ${
          dataArray.length
        } bytes, box: ${boxType}, init: ${isInitSegment}, type: ${
          segment.segmentType || "unknown"
        }, audioSize: ${likelyAudioBySize}, videoSize: ${likelyVideoBySize}`);

      if (isInitSegment) {
        if (isVideoSegment) {
          videoInit = dataArray;
          debugLog(`🔧 MEDIABUNNY: Found VIDEO init segment at index ${index}: ${dataArray.length} bytes (by metadata)`);
        } else if (isAudioSegment) {
          if (!audioInit) {
            audioInit = dataArray;
            debugLog(`🔧 MEDIABUNNY: Found FIRST AUDIO init segment at index ${index}: ${dataArray.length} bytes (by metadata)`);
          } else {
            debugLog(`🔧 MEDIABUNNY: Skipping additional audio init segment at index ${index}: ${dataArray.length} bytes (already have audio init)`);
          }
        } else if (likelyVideoBySize && !videoInit) {
          videoInit = dataArray;
          debugLog(`🔧 MEDIABUNNY: Found VIDEO init segment (size fallback) at index ${index}: ${dataArray.length} bytes`);
        } else if (likelyAudioBySize && !audioInit) {
          audioInit = dataArray;
          debugLog(`🔧 MEDIABUNNY: Found AUDIO init segment (size fallback) at index ${index}: ${dataArray.length} bytes`);
        }
      } else {
        if (isVideoSegment) {
          videoMediaSegments.push(dataArray);
          debugLog(`🔧 MEDIABUNNY: Added video media segment ${index}: ${dataArray.length} bytes (by metadata)`);
        } else if (isAudioSegment) {
          audioMediaSegments.push(dataArray);
          debugLog(`🔧 MEDIABUNNY: Added audio media segment ${index}: ${dataArray.length} bytes (by metadata)`);
        } else if (likelyVideoBySize || dataArray.length > 100000) {
          videoMediaSegments.push(dataArray);
          debugLog(`🔧 MEDIABUNNY: Added video media segment ${index}: ${dataArray.length} bytes (by size fallback)`);
        } else if (likelyAudioBySize || dataArray.length < 100000) {
          audioMediaSegments.push(dataArray);
          debugLog(`🔧 MEDIABUNNY: Added audio media segment ${index}: ${dataArray.length} bytes (by size fallback)`);
        }
      }
    });

    debugLog(`🔧 MEDIABUNNY: Found ${videoMediaSegments.length} video segments and ${audioMediaSegments.length} audio segments`);

    if (!videoInit) {
      debugLog("🔧 MEDIABUNNY: No video init found by structure analysis, trying fallback...");

      for (let i = 0; i < Math.min(5, segments.length); i++) {
        const segment = segments[i];
        const segmentData = segment.data || segment;
        const dataArray =
          segmentData instanceof Uint8Array
            ? segmentData
            : new Uint8Array(segmentData);

        if (dataArray.length < 100000) {
          videoInit = dataArray;
          debugLog(`🔧 MEDIABUNNY: Using segment ${i} as video init (${dataArray.length} bytes)`);

          const index = videoMediaSegments.findIndex(
            (seg) => seg.length === dataArray.length
          );
          if (index >= 0) {
            videoMediaSegments.splice(index, 1);
            debugLog("🔧 MEDIABUNNY: Removed from video media segments");
          }
          break;
        }
      }
    }

    if (!audioInit && audioMediaSegments.length > 0) {
      debugLog("🔧 MEDIABUNNY: No audio init found, looking for FIRST audio init segment...");

      for (let i = 0; i < segments.length; i++) {
        const segment = segments[i];
        const segmentData = segment.data || segment;
        const dataArray =
          segmentData instanceof Uint8Array
            ? segmentData
            : new Uint8Array(segmentData);

        if (dataArray.length < 50000 && dataArray.length > 100) {
          const boxType = getMP4BoxType(dataArray);
          const containsFtyp =
            boxType === "ftyp" || containsBox(dataArray, "ftyp");
          const containsMoov = containsBox(dataArray, "moov");

          if (containsFtyp || containsMoov) {
            audioInit = dataArray;
            debugLog(`🔧 MEDIABUNNY: Found FIRST AUDIO init segment at index ${i}: ${dataArray.length} bytes`);

            const mediaIndex = audioMediaSegments.findIndex(
              (seg) => seg.length === dataArray.length
            );
            if (mediaIndex >= 0) {
              audioMediaSegments.splice(mediaIndex, 1);
              debugLog("🔧 MEDIABUNNY: Removed audio init from media segments");
            }
            break;
          }
        }
      }
    }

    if (!videoInit) {
      throw new Error("No video initialization segment found - unable to process DASH stream");
    }

    if (!audioInit && audioMediaSegments.length > 0) {
      throw new Error("No audio initialization segment found - cannot create playable audio MP4");
    }

    if (videoMediaSegments.length === 0) {
      throw new Error("No video media segments found");
    }

    try {
      debugLog("🔧 MEDIABUNNY: Building video/audio blobs (init-first)");

      const videoBlobParts = [videoInit, ...videoMediaSegments];
      videoBlob = new Blob(videoBlobParts, { type: 'video/mp4' });
      debugLog(`🔧 MEDIABUNNY: Video blob: ${(videoBlob.size/1024/1024).toFixed(2)} MB`);

      if (audioInit && audioMediaSegments.length > 0) {
        const audioBlobParts = [audioInit, ...audioMediaSegments];
        audioBlob = new Blob(audioBlobParts, { type: 'audio/mp4' });
        debugLog(`🔧 MEDIABUNNY: Audio blob: ${(audioBlob.size/1024/1024).toFixed(2)} MB`);
      }

    } catch (mediaBunnyError) {
      debugLog(`🔧 MEDIABUNNY: MediaBunny processing failed: ${mediaBunnyError.message}`);
      // Return whatever blobs we have (if any) as separate files
      return { videoBlob, audioBlob, success: !!videoBlob, message: 'Processed as separate A/V (build failed)' };
    }

    if (videoBlob && audioBlob) {
      try {
        debugLog("🔧 MEDIABUNNY: Attempting to mux video and audio MP4s using media sources...");
        const muxedBlob = await muxDashStreamsWithMediaBunny(videoBlob, audioBlob);
        if (muxedBlob && muxedBlob.size > 0) {
          debugLog(`🔧 MEDIABUNNY: Successfully muxed! Returning single combined MP4 (${(
              muxedBlob.size /
              1024 /
              1024
            ).toFixed(2)} MB)`);
          return muxedBlob;
        }
      } catch (muxError) {
        debugLog(`❌ MEDIABUNNY: mux failed: ${muxError.message}`);
        // Try audio rewrap to MP4 then re-mux
        try {
          const { Input, Output, Conversion, ALL_FORMATS, BlobSource, Mp4OutputFormat, StreamTarget } = await import("./modules/mediabunny/dist/modules/src/index.js");
          const baseFileName = 'vimeo-av';
          const ofAudio = await opfsCreateWritableFile(`${baseFileName}-audio-rewrap.mp4`);
          const bridge = new WritableStream({
            async write(chunk) { await ofAudio.writable.write({ type: 'write', position: chunk.position >>> 0, data: chunk.data }); },
            async close() { try { await ofAudio.writable.close(); } catch (_) {} },
            async abort() { try { await ofAudio.writable.abort(); } catch (_) {} },
          });
          const audioInput = new Input({ formats: ALL_FORMATS, source: new BlobSource(audioBlob) });
          const audioOutput = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 2 }), target: new StreamTarget(bridge, { chunked: true, chunkSize: 2 ** 24 }) });
          const conv = await Conversion.init({ input: audioInput, output: audioOutput });
          await conv.execute();
          const convertedAudioBlob = await ofAudio.handle.getFile();
          debugLog(`🔍 Audio converted to MP4 (OPFS): ${(convertedAudioBlob.size/1024/1024).toFixed(2)} MB`);
          const remux = await muxDashStreamsWithMediaBunny(videoBlob, convertedAudioBlob);
          if (remux && remux.size > 0) {
            debugLog(`✅ MEDIABUNNY: re-mux after audio convert: ${(remux.size/1024/1024).toFixed(2)} MB`);
            return remux;
          }
          debugLog('❌ Re-mux after audio convert produced no output; falling back to separate A/V');
        } catch (retryErr) {
          debugLog(`❌ Audio convert + re-mux failed: ${retryErr.message}`);
        }
      }
    }

    return { videoBlob, audioBlob };
  } catch (error) {
    debugLog(`🔧 MEDIABUNNY: Conversion failed: ${error.message}`);
    debugLog(`🔧 MEDIABUNNY: Error stack: ${error.stack}`);
    throw error;
  }
}

// Enhanced segment processing function that detects stream format
async function processSegmentsWithFastStream(
  segments,
  fileName,
  totalDuration = null,
  options = {}
) {
  debugLog(`🔍 Processing ${segments.length} segments with Enhanced FastStream`);

  const baseFileName = fileName.replace(/\.(webm|mkv|avi|ts|mp4)$/i, "");
  const outputFileName = `${baseFileName}.mp4`;

  try {
    const converter = new SimpleHLS2MP4Converter({
      onProgress: (progress) => {
        const progressPercent = (progress * 100).toFixed(1);
        if (progressPercent % 10 === 0 || progressPercent == 100) {
          debugLog(`🔍 Conversion progress: ${progressPercent}%`);
        }
      },
    });

    // Normalize to raw byte-like payloads if possible
    const segmentBuffers = segments.map((segment) => {
      const outer = segment && typeof segment === 'object' && 'data' in segment ? segment.data : segment;
      const inner = outer && typeof outer === 'object' && 'data' in outer ? outer.data : outer;
      return inner ?? outer ?? segment;
    });

    if (segmentBuffers.length > 0) {
      const firstSegment = segmentBuffers[0];
      debugLog("🔍 📊 SEGMENT FORMAT ANALYSIS:");
      debugLog(`🔍 📊 - Total segments: ${segmentBuffers.length}`);
      debugLog(`🔍 📊 - First segment type: ${firstSegment?.constructor?.name || typeof firstSegment}`);
      debugLog(`🔍 📊 - First segment size: ${firstSegment?.byteLength || firstSegment?.length || 'unknown'} bytes`);
      
      let headerBytes = null;
      if (firstSegment instanceof ArrayBuffer) {
        headerBytes = new Uint8Array(firstSegment.slice(0, 32));
      } else if (firstSegment instanceof Uint8Array) {
        headerBytes = firstSegment.slice(0, 32);
      } else if (firstSegment?.buffer) {
        headerBytes = new Uint8Array(firstSegment.buffer.slice(0, 32));
      }
      
      if (headerBytes) {
        const hexString = Array.from(headerBytes).map(b => b.toString(16).padStart(2, '0')).join(' ');
        const asciiString = Array.from(headerBytes).map(b => (b >= 32 && b <= 126) ? String.fromCharCode(b) : '.').join('');
        debugLog(`🔍 📊 - First 32 bytes (hex): ${hexString}`);
        debugLog(`🔍 📊 - First 32 bytes (ascii): ${asciiString}`);
        
        const header = headerBytes.slice(0, 16);
        if (header[0] === 0x47) {
          debugLog("🔍 📊 - Format detected: MPEG-TS (Transport Stream) - starts with sync byte 0x47");
        } else if (header[4] === 0x66 && header[5] === 0x74 && header[6] === 0x79 && header[7] === 0x70) {
          debugLog("🔍 📊 - Format detected: MP4/fMP4 - contains 'ftyp' box");
        } else if (header[4] === 0x6D && header[5] === 0x6F && header[6] === 0x6F && header[7] === 0x66) {
          debugLog("🔍 📊 - Format detected: fMP4 - contains 'moof' box");
        } else if (header[0] === 0x00 && header[1] === 0x00 && header[2] === 0x00) {
          debugLog("🔍 📊 - Format detected: Possible MP4 box structure");
        } else {
          debugLog("🔍 📊 - Format detected: UNKNOWN - header doesn't match common patterns");
        }
      }
    }

    const startTime = performance.now();

    const outputBlob = await converter.convertSegments(segmentBuffers, {
      videoCodec: "avc1.42E01E",
      audioCodec: "mp4a.40.2",
      totalDuration: totalDuration,
      duration: totalDuration || segmentBuffers.length * 2,
      isDASH: options.isDASH,
      segmentType: options.segmentType,
      streamFormat: options.streamFormat,
      sourceUrl: options.sourceUrl,
      manifestContent: options.manifestContent,
      videoMimeType: options.videoMimeType,
      audioMimeType: options.audioMimeType,
      videoInitSegment: options.videoInitSegment,
      audioInitSegment: options.audioInitSegment,
    });

    const endTime = performance.now();
    debugLog(`🔍 ✅ Enhanced FastStream conversion completed in ${(
        endTime - startTime
      ).toFixed(2)}ms`);
    debugLog(`🔍 Output file size: ${(outputBlob.size / 1024 / 1024).toFixed(2)} MB`);

    // Handle different result types
    if (outputBlob.videoBlob || outputBlob.audioBlob) {
      // Saving separate files would open a second Save dialog; fail instead.
      throw new Error("Could not merge video and audio into a single file. Please try again or choose a different quality.");
    } else {
      const saveResult = await downloadBlob(outputBlob, outputFileName, outputFileName, { requestId: options?.requestId });
      debugLog(`🔍 ✅ Download initiated for ${outputFileName}`);

      converter.destroy();

      return {
        fileName: saveResult.fileName || outputFileName,
        size: outputBlob.size,
        success: Boolean(saveResult?.success),
        chromeDownloadId: saveResult?.chromeDownloadId ?? null,
        cancelled: Boolean(saveResult?.cancelled),
      };
    }
  } catch (error) {
    debugLog(`🔍 ❌ Enhanced FastStream processing failed: ${error.message}`);
    throw error;
  }
}

// Process A/V segments with FastStream
async function processAVSegmentsWithFastStream(
  videoSegments,
  audioSegments,
  fileName,
  totalDuration = null,
  options = {}
) {
  debugLog(`🔍 Processing ${videoSegments.length} video and ${audioSegments.length} audio segments with FastStream`);

  const baseFileName = fileName.replace(/\.(webm|mkv|avi|ts|mp4)$/i, "");
  const outputFileName = `${baseFileName}.mp4`;

  try {
    if (options.isDASH) {
      debugLog("🔍 Detected DASH A/V segments, using proper DASH processing");
      const analyzedSegments = [
        ...videoSegments.map((segment) => ({
          data: segment.data,
          segmentType: segment.segmentType || 'video',
          mimeType: segment.mimeType || 'video/mp4',
          isInitSegment: segment.isInitSegment || false,
          segmentIndex: segment.segmentIndex || 0
        })),
        ...audioSegments.map((segment) => ({
          data: segment.data,
          segmentType: segment.segmentType || 'audio',
          mimeType: segment.mimeType || 'audio/mp4',
          isInitSegment: segment.isInitSegment || false,
          segmentIndex: segment.segmentIndex || 0
        }))
      ];
      debugLog(`🔍 Analyzed ${analyzedSegments.length} segments with proper metadata`);
      const result = await processDashSegments(
        analyzedSegments,
        options.mpdData || {}
      );

      const baseFileName = fileName.replace(/\.(webm|mkv|avi|ts|mp4)$/i, "");
      let totalSize = 0;

      if (result.videoBlob || result.audioBlob) {
        // Saving separate files would open a second Save dialog; fail instead.
        throw new Error("Could not merge video and audio into a single file. Please try again or choose a different quality.");
      } else {
        const dashExt = result.type?.includes("webm") ? ".webm" : ".mp4";
        const dashOutputFileName = baseFileName + dashExt;
        const saveResult = await downloadBlob(result, dashOutputFileName, dashOutputFileName, { requestId: options?.requestId });

        return {
          fileName: saveResult.fileName || dashOutputFileName,
          size: result.size,
          success: Boolean(saveResult?.success),
          chromeDownloadId: saveResult?.chromeDownloadId ?? null,
          cancelled: Boolean(saveResult?.cancelled),
        };
      }
    }

    const isFMP4Stream = 
      options.streamFormat === "fmp4" ||
      options.sourceUrl?.includes("sf=fmp4") ||
      options.sourceUrl?.includes("format=fmp4") ||
      (videoSegments.length > 0 && isSegmentFMP4(videoSegments[0].data));

    if (isFMP4Stream) {
      debugLog("🔍 Detected FMP4 A/V segments, building init-first Blobs and muxing via OPFS");

      try {
        // Build per-track Blobs without copying into giant typed arrays
        const videoParts = videoSegments.map((s) => s.data);
        const audioParts = audioSegments.map((s) => s.data);

        const videoBlob = new Blob(videoParts, { type: 'video/mp4' });
        debugLog(`🔍 Built video blob: ${(videoBlob.size/1024/1024).toFixed(2)} MB`);

        let audioBlob = null;
        if (audioParts.length > 0) {
          audioBlob = new Blob(audioParts, { type: 'audio/mp4' });
          debugLog(`🔍 Built audio blob: ${(audioBlob.size/1024/1024).toFixed(2)} MB`);
        }

        if (audioBlob) {
          // Try muxing using MediaBunny EncodedPacket sources → OPFS StreamTarget
          try {
            const muxed = await muxDashStreamsWithMediaBunny(videoBlob, audioBlob);
            if (muxed && muxed.size > 0) {
              const saveResult = await downloadBlob(muxed, outputFileName, outputFileName, { requestId: options?.requestId });
              debugLog(`🔍 ✅ MediaBunny OPFS mux download initiated for ${outputFileName}`);
              return {
                fileName: saveResult.fileName || outputFileName,
                size: muxed.size,
                success: Boolean(saveResult?.success),
                chromeDownloadId: saveResult?.chromeDownloadId ?? null,
                cancelled: Boolean(saveResult?.cancelled),
              };
            }
            debugLog('❌ Mux returned empty output, will retry after audio rewrap');
          } catch (e) {
            debugLog(`❌ MUXING: failed: ${e.message}`);
          }

          // Retry: convert audio to MP4 (fragmented) via OPFS, then re-mux
          try {
            const { Input, Output, Conversion, ALL_FORMATS, BlobSource, Mp4OutputFormat, StreamTarget } = await import("./modules/mediabunny/dist/modules/src/index.js");
            const baseName = baseFileName || 'vimeo-av';
            const ofAudio = await opfsCreateWritableFile(`${baseName}-audio-rewrap.mp4`);
            const bridge = new WritableStream({
              async write(chunk) { await ofAudio.writable.write({ type: 'write', position: chunk.position >>> 0, data: chunk.data }); },
              async close() { try { await ofAudio.writable.close(); } catch (_) {} },
              async abort() { try { await ofAudio.writable.abort(); } catch (_) {} },
            });
            const audioInput = new Input({ formats: ALL_FORMATS, source: new BlobSource(audioBlob) });
            const audioOutput = new Output({ format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 2 }), target: new StreamTarget(bridge, { chunked: true, chunkSize: 2 ** 24 }) });
            const conv = await Conversion.init({ input: audioInput, output: audioOutput });
            await conv.execute();
            const convertedAudioBlob = await ofAudio.handle.getFile();
            debugLog(`🔍 Audio converted to MP4 (OPFS): ${(convertedAudioBlob.size/1024/1024).toFixed(2)} MB`);

            try {
              const remux = await muxDashStreamsWithMediaBunny(videoBlob, convertedAudioBlob);
              if (remux && remux.size > 0) {
                const saveResult = await downloadBlob(remux, outputFileName, outputFileName, { requestId: options?.requestId });
                debugLog(`🔍 ✅ Re-mux after audio convert initiated for ${outputFileName}`);
                return {
                  fileName: saveResult.fileName || outputFileName,
                  size: remux.size,
                  success: Boolean(saveResult?.success),
                  chromeDownloadId: saveResult?.chromeDownloadId ?? null,
                  cancelled: Boolean(saveResult?.cancelled),
                };
              }
              debugLog('❌ Re-mux produced no output; falling back to separate A/V');
            } catch (remuxErr) {
              debugLog(`❌ Audio convert + re-mux failed: ${remuxErr.message}`);
            }
          } catch (retryErr) {
            debugLog(`❌ Audio convert path failed: ${retryErr.message}`);
          }

          throw new Error("Unable to mux separate audio/video fMP4 streams into a single MP4");
        } else {
          // No audio present; deliver video as-is
          const saveResult = await downloadBlob(videoBlob, outputFileName, outputFileName, { requestId: options?.requestId });
          debugLog(`🔍 ✅ Video-only fMP4 download initiated for ${outputFileName}`);
          return {
            fileName: saveResult.fileName || outputFileName,
            size: videoBlob.size,
            success: Boolean(saveResult?.success),
            chromeDownloadId: saveResult?.chromeDownloadId ?? null,
            cancelled: Boolean(saveResult?.cancelled),
          };
        }
      } catch (error) {
        debugLog(`🔍 fMP4 A/V path failed: ${error.message}`);
        throw error;
      }
    }

    // Create converter with progress tracking
    const converter = new SimpleHLS2MP4Converter({
      onProgress: (progress) => {
        const progressPercent = (progress * 100).toFixed(1);
        if (progressPercent % 10 === 0 || progressPercent == 100) {
          debugLog(`🔍 A/V Conversion progress: ${progressPercent}%`);
        }
      },
    });

    debugLog("🔍 Setting up separate A/V conversion");

    const { HLS2MP4 } = await import("./modules/hls2mp4/hls2mp4.mjs");
    const hls2mp4 = new HLS2MP4();

    hls2mp4.on("progress", (progress) => {
      const progressPercent = (progress * 100).toFixed(1);
      if (progressPercent % 10 === 0 || progressPercent == 100) {
        debugLog(`🔍 A/V FastStream progress: ${progressPercent}%`);
      }
    });

    const calculatedDuration =
      totalDuration || Math.max(videoSegments.length, audioSegments.length) * 2;

    const videoLevel = {
      audioCodec: "mp4a.40.2",
      videoCodec: "avc1.42E01E",
      details: {
        totalduration: calculatedDuration,
      },
    };

    const audioLevel = {
      audioCodec: "mp4a.40.2",
      videoCodec: "",
      details: {
        totalduration: calculatedDuration,
      },
    };

    hls2mp4.setup(videoLevel, null, audioLevel, null);

    // Process video segments in batches of 20
    const BATCH_SIZE = 20;
    for (
      let batchStart = 0;
      batchStart < videoSegments.length;
      batchStart += BATCH_SIZE
    ) {
      const batchEnd = Math.min(batchStart + BATCH_SIZE, videoSegments.length);
      const batch = videoSegments.slice(batchStart, batchEnd);

      await Promise.all(
        batch.map(async (segment, batchIndex) => {
          const i = batchStart + batchIndex;
          const segmentData = segment.data;
          let arrayBuffer;

          if (segmentData instanceof ArrayBuffer) {
            arrayBuffer = segmentData;
          } else if (segmentData instanceof Uint8Array) {
            arrayBuffer = segmentData.buffer;
          } else if (segmentData instanceof Blob) {
            arrayBuffer = await segmentData.arrayBuffer();
          } else {
            const blob = new Blob([segmentData]);
            arrayBuffer = await blob.arrayBuffer();
          }

          const fragment = {
            fragment: {
              sn: i,
              cc: 0,
            },
            async getEntry() {
              return {
                async getDataFromBlob() {
                  return arrayBuffer;
                },
              };
            },
          };

          await hls2mp4.pushFragment(fragment);
        })
      );
    }

    // Process audio segments in batches of 20
    for (
      let batchStart = 0;
      batchStart < audioSegments.length;
      batchStart += BATCH_SIZE
    ) {
      const batchEnd = Math.min(batchStart + BATCH_SIZE, audioSegments.length);
      const batch = audioSegments.slice(batchStart, batchEnd);

      await Promise.all(
        batch.map(async (segment, batchIndex) => {
          const i = batchStart + batchIndex;
          const segmentData = segment.data;
          let arrayBuffer;

          if (segmentData instanceof ArrayBuffer) {
            arrayBuffer = segmentData;
          } else if (segmentData instanceof Uint8Array) {
            arrayBuffer = segmentData.buffer;
          } else if (segmentData instanceof Blob) {
            arrayBuffer = await segmentData.arrayBuffer();
          } else {
            const blob = new Blob([segmentData]);
            arrayBuffer = await blob.arrayBuffer();
          }

          const fragment = {
            fragment: {
              sn: i,
              cc: 0,
            },
            async getEntry() {
              return {
                async getDataFromBlob() {
                  return arrayBuffer;
                },
              };
            },
          };

          await hls2mp4.pushFragmentAudio(fragment);
        })
      );
    }

    const outputBlob = await hls2mp4.finalize();

    debugLog("🔍 ✅ A/V FastStream conversion completed");
    debugLog(`🔍 Output file size: ${(outputBlob.size / 1024 / 1024).toFixed(2)} MB`);

    const saveResult = await downloadBlob(outputBlob, outputFileName, outputFileName, { requestId: options?.requestId });
    debugLog(`🔍 ✅ Download initiated for ${outputFileName}`);

    hls2mp4.destroy();

    return {
      fileName: saveResult.fileName || outputFileName,
      size: outputBlob.size,
      success: Boolean(saveResult?.success),
      chromeDownloadId: saveResult?.chromeDownloadId ?? null,
      cancelled: Boolean(saveResult?.cancelled),
    };
  } catch (error) {
    debugLog(`🔍 A/V Processing failed: ${error.message}`);
    throw error;
  }
}

// Extract or remux audio-only track from segments or a single media blob into .m4a
async function processAudioOnlySegments(
  segments,
  fileName,
  totalDuration = null,
  options = {}
) {
  debugLog(`🔍 Processing ${segments.length} segments for audio-only (.m4a) output`);

  const baseFileName = fileName.replace(/\.(webm|mkv|avi|ts|mp4|m4a|aac|mp3)$/i, "");
  const outputFileName = `${baseFileName}.m4a`;

  const segmentBuffers = segments.map((segment) => {
    const outer = segment && typeof segment === "object" && "data" in segment ? segment.data : segment;
    const inner = outer && typeof outer === "object" && "data" in outer ? outer.data : outer;
    return inner ?? outer ?? segment;
  });

  if (segmentBuffers.length === 0) {
    throw new Error("No segments available for audio extraction");
  }

  const firstBytes = toUint8Array(segmentBuffers[0]);
  const isMp4OrFmp4 =
    Boolean(options.isSingleMediaFile) ||
    options.streamFormat === "fmp4" ||
    options.streamFormat === "mp4" ||
    isSegmentFMP4(firstBytes) ||
    containsMP4Box(firstBytes, "ftyp") ||
    containsMP4Box(firstBytes, "moov");

  let mp4InputBlob = null;
  if (isMp4OrFmp4) {
    mp4InputBlob = new Blob(segmentBuffers, {
      type: options.isSingleMediaFile ? "video/mp4" : "audio/mp4",
    });
    debugLog(`🔍 Built MP4/fMP4 input blob for audio extraction: ${(mp4InputBlob.size / 1024 / 1024).toFixed(2)} MB`);
  } else {
    // TS / ADTS AAC / MP3 segments: transmux to MP4 first via SimpleHLS2MP4Converter
    const converter = new SimpleHLS2MP4Converter({
      onProgress: (progress) => {
        const progressPercent = (progress * 100).toFixed(1);
        if (progressPercent % 10 === 0 || progressPercent == 100) {
          debugLog(`🔍 Audio transmux progress: ${progressPercent}%`);
        }
      },
    });
    try {
      const transmuxed = await converter.convertSegments(segmentBuffers, {
        videoCodec: options.hasVideoTrack === false ? "" : "avc1.42E01E",
        audioCodec: "mp4a.40.2",
        totalDuration: totalDuration,
        duration: totalDuration || segmentBuffers.length * 2,
      });
      if (transmuxed && (transmuxed.audioBlob || transmuxed instanceof Blob)) {
        mp4InputBlob = transmuxed.audioBlob instanceof Blob ? transmuxed.audioBlob : transmuxed;
      }
    } finally {
      converter.destroy();
    }
  }

  if (!mp4InputBlob || mp4InputBlob.size === 0) {
    throw new Error("NO_AUDIO_TRACK: Could not build audio stream");
  }

  try {
    const {
      Input,
      Output,
      Conversion,
      ALL_FORMATS,
      BlobSource,
      Mp4OutputFormat,
      StreamTarget,
    } = await import("./modules/mediabunny/dist/modules/src/index.js");

    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(mp4InputBlob) });
    const audioTrack = await input.getPrimaryAudioTrack();
    if (!audioTrack) {
      throw new Error("NO_AUDIO_TRACK: This video does not contain an audio track.");
    }

    const ofAudio = await opfsCreateWritableFile(`${baseFileName || "vimeo-audio"}.m4a`);
    const bridge = new WritableStream({
      async write(chunk) {
        await ofAudio.writable.write({ type: "write", position: chunk.position >>> 0, data: chunk.data });
      },
      async close() { try { await ofAudio.writable.close(); } catch (_) {} },
      async abort() { try { await ofAudio.writable.abort(); } catch (_) {} },
    });
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new StreamTarget(bridge, { chunked: true, chunkSize: 2 ** 24 }),
    });
    const conv = await Conversion.init({
      input,
      output,
      video: { discard: true },
      subtitle: { discard: true },
    });
    await conv.execute();
    const outBlob = await ofAudio.handle.getFile();
    if (outBlob && outBlob.size > 0) {
      const saveResult = await downloadBlob(outBlob, outputFileName, outputFileName, { requestId: options?.requestId });
      debugLog(`🔍 ✅ Audio-only M4A download initiated for ${outputFileName} (${(outBlob.size / 1024 / 1024).toFixed(2)} MB)`);
      return {
        fileName: saveResult.fileName || outputFileName,
        size: outBlob.size,
        success: Boolean(saveResult?.success),
        chromeDownloadId: saveResult?.chromeDownloadId ?? null,
        cancelled: Boolean(saveResult?.cancelled),
      };
    }
  } catch (err) {
    if (String(err?.message || "").includes("NO_AUDIO_TRACK")) {
      throw err;
    }
    debugLog(`⚠️ MediaBunny audio-only remux failed, checking fallback: ${err?.message || err}`);
    if (options.isSingleMediaFile) {
      throw err;
    }
  }

  // Fallback for pure audio fMP4/TS when MediaBunny rewrap fails
  const saveResult = await downloadBlob(mp4InputBlob, outputFileName, outputFileName, { requestId: options?.requestId });
  debugLog(`🔍 ✅ Audio-only fallback M4A download initiated for ${outputFileName}`);
  return {
    fileName: saveResult.fileName || outputFileName,
    size: mp4InputBlob.size,
    success: Boolean(saveResult?.success),
    chromeDownloadId: saveResult?.chromeDownloadId ?? null,
    cancelled: Boolean(saveResult?.cancelled),
  };
}

// HLS segments merge using FastStream
async function mergeSegmentsWithFastStream(request) {
  debugLog("🔄 Starting FastStream segments merge...");

  const {
    requestId,
    segmentsKey,
    fileName,
    totalSegments,
    totalDuration,
    isDashStream,
    streamFormat,
    sourceUrl,
    manifestContent,
    audioOnly,
    isSingleMediaFile,
  } = request;

  console.log("🕐 FastStream received totalDuration:", totalDuration);

  try {
    chrome.runtime
      .sendMessage({
        type: "DEBUG_MESSAGE",
        message: `🔄 FASTSTREAM OFFSCREEN: Starting HLS merge for ${totalSegments} segments`,
      })
      .catch(() => {});
  } catch (error) {}

  try {
    const segments = await loadAllSegments(segmentsKey, totalSegments);

    if (segments.length === 0) {
      throw new Error("No segments found");
    }

    const result = audioOnly
      ? await processAudioOnlySegments(segments, fileName, totalDuration, {
          isDASH: isDashStream,
          streamFormat: streamFormat,
          sourceUrl: sourceUrl,
          manifestContent: manifestContent,
          isSingleMediaFile: !!isSingleMediaFile,
          requestId: requestId,
        })
      : await processSegmentsWithFastStream(
          segments,
          fileName,
          totalDuration,
          {
            isDASH: isDashStream,
            streamFormat: streamFormat,
            sourceUrl: sourceUrl,
            manifestContent: manifestContent,
            requestId: requestId,
          }
        );

    if (result?.cancelled) {
      chrome.runtime
        .sendMessage({
          type: "MERGE_SEGMENTS_RESPONSE",
          success: false,
          cancelled: true,
          requestId: requestId,
          error: { message: "Download cancelled by user" },
        })
        .catch(() => {});
      return;
    }

    debugLog("🔍 ✅ FastStream merge completed successfully");

    try {
      chrome.runtime
        .sendMessage({
          type: "MERGE_SEGMENTS_RESPONSE",
          success: true,
          requestId: requestId,
          downloadInitiated: Boolean(result?.success),
          chromeDownloadId: result?.chromeDownloadId ?? null,
          savedToDirectory: Boolean(result?.savedToDirectory),
          savedFileName: result?.fileName || null,
          directoryName: result?.directoryName || null,
          splitIntoMultipleParts: false,
          totalParts: 1,
          successfulParts: 1,
          failedParts: 0,
          results: [result],
        })
        .catch(() => {});
    } catch (error) {}
  } catch (error) {
    debugLog(`🔍 ❌ FastStream merge failed: ${error.message}`);
    console.error("❌ FastStream segments merge failed:", error);

    try {
      chrome.runtime
        .sendMessage({
          type: "MERGE_SEGMENTS_RESPONSE",
          success: false,
          requestId: requestId,
          error: {
            message: error.message,
            stack: error.stack,
            name: error.name,
          },
        })
        .catch(() => {});
    } catch (error) {}
  }
}

// A/V segments merge using FastStream
async function mergeSeparateAVSegmentsWithFastStream(request) {
  debugLog("🔄 Starting FastStream A/V segments merge...");

  const {
    requestId,
    segmentsKey,
    fileName,
    totalSegments,
    videoCount,
    audioCount,
    totalDuration,
    isDashStream,
    mpdContent,
    streamFormat,
    sourceUrl,
    manifestContent,
  } = request;

  try {
    chrome.runtime
      .sendMessage({
        type: "DEBUG_MESSAGE",
        message: `🔄 FASTSTREAM OFFSCREEN: Starting A/V merge (${videoCount} video, ${audioCount} audio)`,
      })
      .catch(() => {});
  } catch (error) {}

  try {
    const { videoSegments, audioSegments } = await loadSeparateAVSegments(
      segmentsKey,
      totalSegments,
      videoCount,
      audioCount
    );

    if (videoSegments.length === 0) {
      throw new Error("No video segments found");
    }

    const result = await processAVSegmentsWithFastStream(
      videoSegments,
      audioSegments,
      fileName,
      totalDuration,
      {
        isDASH: isDashStream,
        mpdData: mpdContent,
        streamFormat: streamFormat,
        sourceUrl: sourceUrl,
        manifestContent: manifestContent,
        requestId: requestId,
      }
    );

    if (result?.cancelled) {
      chrome.runtime
        .sendMessage({
          type: "MERGE_SEGMENTS_RESPONSE",
          success: false,
          cancelled: true,
          requestId: requestId,
          error: { message: "Download cancelled by user" },
        })
        .catch(() => {});
      return;
    }

    debugLog("🔍 ✅ FastStream A/V merge completed successfully");

    try {
      chrome.runtime
        .sendMessage({
          type: "MERGE_SEGMENTS_RESPONSE",
          success: true,
          requestId: requestId,
          downloadInitiated: Boolean(result?.success),
          chromeDownloadId: result?.chromeDownloadId ?? null,
          savedToDirectory: Boolean(result?.savedToDirectory),
          savedFileName: result?.fileName || null,
          directoryName: result?.directoryName || null,
          splitIntoMultipleParts: false,
          totalParts: 1,
          successfulParts: 1,
          failedParts: 0,
          results: [result],
        })
        .catch(() => {});
    } catch (error) {}
  } catch (error) {
    console.error("❌ FastStream A/V merge failed:", error);
    try {
      chrome.runtime
        .sendMessage({
          type: "MERGE_SEGMENTS_RESPONSE",
          success: false,
          requestId: requestId,
          error: {
            message: error.message,
            stack: error.stack,
            name: error.name,
          },
        })
        .catch(() => {});
    } catch (error) {}
  }
}

const activeDestinationTransfers = new Map();

async function saveIdbBlobToDestination(request) {
  const { requestId, blobKey, fileName, defaultExt = ".mp4" } = request;
  try {
    const destHandle = await getSavedDestinationHandle();
    if (!destHandle) {
      throw new Error("No destination folder selected");
    }
    const blob = await idbGet(blobKey);
    if (!(blob instanceof Blob) || blob.size <= 0) {
      throw new Error("Missing or empty download payload");
    }
    const saved = await writeBlobToDestinationDirectory(
      destHandle,
      blob,
      fileName,
      defaultExt
    );
    chrome.runtime
      .sendMessage({
        type: "SAVE_TO_DESTINATION_RESPONSE",
        requestId,
        success: true,
        savedToDirectory: true,
        fileName: saved.fileName,
        directoryName: saved.directoryName,
        bytesWritten: saved.bytesWritten,
      })
      .catch(() => {});
  } catch (error) {
    chrome.runtime
      .sendMessage({
        type: "SAVE_TO_DESTINATION_RESPONSE",
        requestId,
        success: false,
        error: { message: error?.message || String(error), code: error?.code || null },
      })
      .catch(() => {});
  } finally {
    if (blobKey) {
      try {
        await idbRemove(blobKey);
      } catch (_) {}
    }
  }
}

async function saveUrlToDestination(request) {
  const { requestId, url, fileName, defaultExt = ".mp4" } = request;
  const abortController = new AbortController();
  if (requestId) {
    activeDestinationTransfers.set(requestId, abortController);
  }
  let createdFileName = null;
  let destHandle = null;
  let writable = null;
  try {
    destHandle = await getSavedDestinationHandle();
    if (!destHandle) {
      throw new Error("No destination folder selected");
    }
    const perm = await queryDestinationPermission(destHandle, { request: false });
    if (perm !== "granted") {
      const err = new Error(
        "Destination folder permission expired. Please re-select or re-authorize the folder in the popup."
      );
      err.code = "DESTINATION_PERMISSION_REQUIRED";
      throw err;
    }

    const response = await fetch(url, {
      credentials: "include",
      signal: abortController.signal,
    });
    if (!response.ok) {
      const err = new Error(`Download failed: ${response.status} ${response.statusText}`);
      err.httpStatus = response.status;
      throw err;
    }
    if (isManifestLikeUrl(response.url || url)) {
      throw new Error("Response redirected to a stream manifest instead of media");
    }
    const contentType = response.headers?.get?.("Content-Type") || "";
    if (!isValidMediaContentType(contentType)) {
      throw new Error(`Unexpected non-media content-type: ${contentType}`);
    }

    const contentLengthHeader = response.headers?.get?.("Content-Length");
    const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;
    let received = 0;

    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      let validatedFirstChunk = false;
      let lastProgressAt = 0;

      while (true) {
        if (abortController.signal.aborted) {
          try {
            await reader.cancel("Download cancelled by user");
          } catch (_) {}
          throw new Error("Download cancelled by user");
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.length) continue;

        if (!validatedFirstChunk) {
          validatedFirstChunk = true;
          if (looksLikeTextOrManifestBytes(value.subarray(0, 2048), contentType)) {
            try {
              await reader.cancel("non-media payload");
            } catch (_) {}
            throw new Error("Fetched response is text/HTML/manifest instead of media");
          }
          const reserved = await reserveUniqueFileHandle(destHandle, fileName, defaultExt);
          createdFileName = reserved.fileName;
          writable = await reserved.fileHandle.createWritable({ keepExistingData: false });
        }

        await writable.write(value);
        received += value.length;

        const now = Date.now();
        if (now - lastProgressAt >= 250) {
          lastProgressAt = now;
          const pct = totalBytes > 0 ? Math.min(99, (received / totalBytes) * 100) : 25;
          const mbDone = (received / 1024 / 1024).toFixed(1);
          const status =
            totalBytes > 0
              ? `Downloading... ${mbDone}/${(totalBytes / 1024 / 1024).toFixed(1)} MB`
              : `Downloading... ${mbDone} MB`;
          chrome.runtime
            .sendMessage({
              type: "MERGE_PROGRESS",
              requestId,
              percentage: pct,
              status,
              downloaded: received,
              total: totalBytes || 0,
              filename: createdFileName || fileName,
            })
            .catch(() => {});
        }
      }

      if (!writable || received <= 0) {
        throw new Error("Downloaded media file was empty");
      }
      await writable.close();
      writable = null;
    } else {
      const buf = await response.arrayBuffer();
      if (!buf || buf.byteLength <= 0) {
        throw new Error("Downloaded media file was empty");
      }
      if (looksLikeTextOrManifestBytes(new Uint8Array(buf.slice(0, 2048)), contentType)) {
        throw new Error("Fetched response is text/HTML/manifest instead of media");
      }
      const reserved = await reserveUniqueFileHandle(destHandle, fileName, defaultExt);
      createdFileName = reserved.fileName;
      writable = await reserved.fileHandle.createWritable({ keepExistingData: false });
      await writable.write(buf);
      await writable.close();
      writable = null;
      received = buf.byteLength;
    }

    chrome.runtime
      .sendMessage({
        type: "SAVE_TO_DESTINATION_RESPONSE",
        requestId,
        success: true,
        savedToDirectory: true,
        fileName: createdFileName,
        directoryName: String(destHandle.name || "Selected Folder"),
        bytesWritten: received,
      })
      .catch(() => {});
  } catch (error) {
    if (writable) {
      try {
        await writable.abort();
      } catch (_) {}
      writable = null;
    }
    if (destHandle && createdFileName) {
      try {
        await destHandle.removeEntry(createdFileName);
      } catch (_) {}
    }
    const cancelled =
      abortController.signal.aborted ||
      error?.name === "AbortError" ||
      /cancel/i.test(error?.message || "");
    chrome.runtime
      .sendMessage({
        type: "SAVE_TO_DESTINATION_RESPONSE",
        requestId,
        success: false,
        cancelled,
        error: {
          message: cancelled ? "Download cancelled by user" : error?.message || String(error),
          code: error?.code || null,
          httpStatus: error?.httpStatus || null,
        },
      })
      .catch(() => {});
  } finally {
    if (requestId) {
      activeDestinationTransfers.delete(requestId);
    }
  }
}

// Initialize the module
async function initialize() {
  debugLog("🔄 Initializing FastStream offscreen document...");

  // Start lazy module loading; do not block READY
  let __modulesReady = loadModules().then(() => true).catch((e) => {
    debugLog(`❌ Module loading failed: ${e?.message || e}`);
    return false;
  });

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    console.log("🔔 FastStream Offscreen received message:", request);
    debugLog(`🔍 MESSAGE: Received ${request.type} message`);

    switch (request.type) {
      case "MERGE_SEGMENTS_FASTSTREAM":
        __modulesReady.then(() => mergeSegmentsWithFastStream(request)).catch(()=>{});
        break;
      case "MERGE_SEPARATE_AV_FASTSTREAM":
        __modulesReady.then(() => mergeSeparateAVSegmentsWithFastStream(request)).catch(()=>{});
        break;
      case "SAVE_IDB_BLOB_TO_DESTINATION":
        saveIdbBlobToDestination(request).catch(() => {});
        break;
      case "SAVE_URL_TO_DESTINATION":
        saveUrlToDestination(request).catch(() => {});
        break;
      case "FASTSTREAM_CANCEL":
        if (request.requestId && activeDestinationTransfers.has(request.requestId)) {
          try {
            activeDestinationTransfers.get(request.requestId).abort(request.reason || "Cancelled");
          } catch (_) {}
        }
        break;
      case "CHECK_DESTINATION_HANDLE":
        getDestinationStatus()
          .then((status) => sendResponse({ success: true, ...status }))
          .catch((err) => sendResponse({ success: false, error: err?.message || String(err) }));
        return true;
      case "PING":
        console.log("Received PING, sending PONG");
        sendResponse({ type: "PONG", testId: request.testId });
        return true;
    }

    return false;
  });

  console.log("✅ FastStream Offscreen document ready");
  try {
    chrome.runtime
      .sendMessage({ type: "FASTSTREAM_OFFSCREEN_READY" })
      .catch(() => {});
  } catch (error) {}
  // Also send a generic readiness message for compatibility with older listeners
  try {
    chrome.runtime
      .sendMessage({ type: "OFFSCREEN_DOCUMENT_READY" })
      .catch(() => {});
  } catch (error) {}
}

initialize();
