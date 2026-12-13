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

  globalThis.VDDownloadOptions = {
    canDownloadAudio,
    getSubtitleTracks,
    getDefaultSubtitleIndex,
    formatSubtitleTrackLabel,
  };
})();
