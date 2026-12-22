// Shared rules for the extra download formats (audio-only, subtitles), used by the
// popup and the in-page overlay menu. Pure functions; exposes globalThis.VDDownloadOptions.
(() => {
  if (globalThis.VDDownloadOptions) return;

  function canDownloadAudio(videoInfo) {
    if (!videoInfo) return false;
    if (videoInfo.hasAudio === false) return false;
    if (videoInfo.hasAudio === true) return true;
    return Boolean(
      videoInfo.hlsUrl ||
        videoInfo.dashUrl ||
        videoInfo.playlistJsonUrl ||
        (Array.isArray(videoInfo.playlistQualities) && videoInfo.playlistQualities.length > 0) ||
        (Array.isArray(videoInfo.progressiveUrls) && videoInfo.progressiveUrls.length > 0) ||
        (Array.isArray(videoInfo.files) && videoInfo.files.length > 0) ||
        (Array.isArray(videoInfo.download) && videoInfo.download.length > 0) ||
        videoInfo.config?.request?.files
    );
  }

  function getSubtitleTracks(videoInfo) {
    return Array.isArray(videoInfo?.textTracks)
      ? videoInfo.textTracks.filter((track) => track && track.url)
      : [];
  }

  function getDefaultSubtitleIndex(tracks) {
    if (!Array.isArray(tracks)) return 0;
    let defaultIndex = 0;
    tracks.forEach((track, idx) => { if (track?.isDefault) defaultIndex = idx; });
    return defaultIndex;
  }

  function formatSubtitleTrackLabel(track, idx = 0) {
    const kindSuffix = track?.kind === "captions" ? " (CC)" : "";
    const langSuffix =
      track?.lang && track?.label && !track.label.toLowerCase().includes(track.lang.toLowerCase())
        ? ` [${track.lang}]`
        : "";
    return `${track?.label || track?.lang || `Track ${idx + 1}`}${langSuffix}${kindSuffix}`;
  }

  const DOWNLOAD_TYPES = Object.freeze(["video", "audio", "subtitles"]);

  function normalizeSelectedTypes(selection) {
    const src = selection && typeof selection === "object" ? selection : {};
    return {
      video: Boolean(src.video),
      audio: Boolean(src.audio),
      subtitles: Boolean(src.subtitles),
    };
  }

  function hasAnySelectedType(selection) {
    const normalized = normalizeSelectedTypes(selection);
    return normalized.video || normalized.audio || normalized.subtitles;
  }

  function getSelectedTypesList(selection) {
    const normalized = normalizeSelectedTypes(selection);
    return DOWNLOAD_TYPES.filter((type) => normalized[type]);
  }

  function formatDownloadTypeLabel(downloadType) {
    if (downloadType === "audio") return "Audio";
    if (downloadType === "subtitles") return "Subtitles";
    return "Video";
  }

  /**
   * Expand a map/array of per-video type selections into flat download items.
   * Each entry has `{ index, videoInfo, embed, types, selectedQualityIndex, selectedSubtitleTrack }`.
   */
  function buildBatchDownloadPlan(entries = []) {
    const items = [];
    const failures = [];

    for (const entry of entries) {
      if (!entry) continue;
      const types = getSelectedTypesList(entry.types);
      if (types.length === 0) continue;

      const videoInfo = entry.videoInfo || null;
      const title = videoInfo?.title || entry.title || `Video ${Number(entry.index ?? 0) + 1}`;
      const tracks = getSubtitleTracks(videoInfo);
      const defaultTrack = tracks.length > 0 ? tracks[getDefaultSubtitleIndex(tracks)] || tracks[0] : null;

      for (const downloadType of types) {
        if (downloadType === "audio" && !canDownloadAudio(videoInfo)) {
          failures.push({
            title: `${title} (${formatDownloadTypeLabel(downloadType)})`,
            error: "No audio track available for this video.",
          });
          continue;
        }
        if (downloadType === "subtitles") {
          const chosenTrack =
            entry.selectedSubtitleTrack && entry.selectedSubtitleTrack.url
              ? entry.selectedSubtitleTrack
              : defaultTrack;
          if (!chosenTrack) {
            failures.push({
              title: `${title} (${formatDownloadTypeLabel(downloadType)})`,
              error: "No subtitles available for this video.",
            });
            continue;
          }
          items.push({
            index: entry.index,
            videoInfo,
            embed: entry.embed || null,
            downloadType: "subtitles",
            selectedQualityIndex: null,
            selectedSubtitleTrack: chosenTrack,
            label: `${title} (${formatDownloadTypeLabel("subtitles")})`,
          });
          continue;
        }

        items.push({
          index: entry.index,
          videoInfo,
          embed: entry.embed || null,
          downloadType,
          selectedQualityIndex:
            downloadType === "video" && Number.isInteger(entry.selectedQualityIndex)
              ? entry.selectedQualityIndex
              : null,
          selectedSubtitleTrack: null,
          label: `${title} (${formatDownloadTypeLabel(downloadType)})`,
        });
      }
    }

    return { items, failures };
  }

  globalThis.VDDownloadOptions = {
    canDownloadAudio,
    getSubtitleTracks,
    getDefaultSubtitleIndex,
    formatSubtitleTrackLabel,
    DOWNLOAD_TYPES,
    normalizeSelectedTypes,
    hasAnySelectedType,
    getSelectedTypesList,
    formatDownloadTypeLabel,
    buildBatchDownloadPlan,
  };
})();
