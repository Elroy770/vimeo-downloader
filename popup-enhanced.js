// popup-enhanced.js

document.addEventListener("DOMContentLoaded", () => {
  console.log("Popup script loaded and DOM ready");
  console.log("BUILD TAG: adaptive-quality-fix-2026-02-12-c");

  const statusDiv = document.getElementById("status");
  const videoInfoDiv = document.getElementById("videoInfo");
  const downloadBtn = document.getElementById("downloadBtn");
  // Removed URL input and process button elements
  const passwordSection = document.getElementById("passwordSection");
  const passwordInput = document.getElementById("passwordInput");
  const helpBtn = document.getElementById("helpBtn");
  const helpTextDisplay = document.getElementById("helpTextDisplay");
  const bootSplash = document.getElementById("bootSplash");
  const activationSection = document.getElementById("activationSection");
  const mainContent = document.getElementById("mainContent");
  const licenseKeyInput = document.getElementById("licenseKeyInput");
  const emailInput = document.getElementById("emailInput");
  const activateBtn = document.getElementById("activateBtn");
  const activationStatus = document.getElementById("activationStatus");
  const embedDetected = document.getElementById("embedDetected");
  const videoSelectionSection = document.getElementById(
    "videoSelectionSection"
  );
  const selectAllVideosCheckbox = document.getElementById(
    "selectAllVideosCheckbox"
  );
  const selectedVideosCount = document.getElementById("selectedVideosCount");
  const videoList = document.getElementById("videoList");
  const batchProgress = document.getElementById("batchProgress");
  const batchProgressText = document.getElementById("batchProgressText");
  const batchProgressFill = document.getElementById("batchProgressFill");
  const downloadSelectedBtn = document.getElementById("downloadSelectedBtn");
  const downloadSelectedBtnText = document.getElementById(
    "downloadSelectedBtnText"
  );
  const backToVideoListBtn = document.getElementById("backToVideoListBtn");
  const destinationSection = document.getElementById("destinationSection");
  const destinationFolderDisplay = document.getElementById("destinationFolderDisplay");
  const chooseDestinationBtn = document.getElementById("chooseDestinationBtn");
  const reauthDestinationBtn = document.getElementById("reauthDestinationBtn");
  const clearDestinationBtn = document.getElementById("clearDestinationBtn");
  const destinationStatusHint = document.getElementById("destinationStatusHint");
  const bulkToggleVideoBtn = document.getElementById("bulkToggleVideoBtn");
  const bulkToggleAudioBtn = document.getElementById("bulkToggleAudioBtn");
  const bulkToggleSubtitlesBtn = document.getElementById("bulkToggleSubtitlesBtn");
  const singleDownloadOptions = document.getElementById("singleDownloadOptions");
  const singleTypeVideoCheckbox = document.getElementById("singleTypeVideoCheckbox");
  const singleAudioOptionRow = document.getElementById("singleAudioOptionRow");
  const singleTypeAudioCheckbox = document.getElementById("singleTypeAudioCheckbox");
  const singleTypeSubtitlesCheckbox = document.getElementById("singleTypeSubtitlesCheckbox");
  const singleSubtitlesLabel = document.getElementById("singleSubtitlesLabel");
  const qualitySection = document.getElementById("qualitySection");
  const qualitySelect = document.getElementById("qualitySelect");
  const subtitleSection = document.getElementById("subtitleSection");
  const subtitleSelectRow = document.getElementById("subtitleSelectRow");
  const subtitleSelect = document.getElementById("subtitleSelect");
  const progressContainer = document.getElementById("progress");
  const progressFill = document.getElementById("progressFill");
  const progressText = document.getElementById("progressText");
  const progressSpeed = document.getElementById("progressSpeed");
  const cancelBtn = document.getElementById("cancelBtn");
  const getPlaylistBtn = document.getElementById("getPlaylistBtn");
  const updateNotice = document.getElementById("updateNotice");
  const updateNoticeText = document.getElementById("updateNoticeText");
  const updateNoticeLink = document.getElementById("updateNoticeLink");
  const updateNoticeDismiss = document.getElementById("updateNoticeDismiss");
  console.log("🔍 Cancel button element found:", cancelBtn);

  let currentVideoInfo = null;
  let selectedVideoIndex = null;
  // Map<number, { video: boolean, audio: boolean, subtitles: boolean }>
  let videoSelections = new Map();
  let multipleVideos = [];
  let downloadInProgress = false;
  let batchQueueInProgress = false;
  let activeBatchSummary = null;
  let lastDownloadId = null;
  let currentQualityOptions = [];
  let currentTextTracks = [];
  let updateNoticeVersion = null;
  let hasDownloadAccess = false;
  let hasActiveDownload = false;

  const UPDATE_DISMISSED_VERSION_KEY = "update:dismissedVersion";

  function hideUpdateNotice() {
    if (!updateNotice) return;
    updateNotice.classList.add("hidden");
    updateNoticeVersion = null;
  }

  function showUpdateNotice({ currentVersion, latestVersion, releaseUrl }) {
    if (!updateNotice || !updateNoticeText || !updateNoticeLink) return;

    const safeCurrent = String(currentVersion || "").trim() || "current";
    const safeLatest = String(latestVersion || "").trim() || "latest";
    const safeUrl =
      String(releaseUrl || "").trim() ||
      "https://github.com/serpapps/vimeo-video-downloader/releases/latest";

    updateNoticeText.textContent = `Update available: v${safeLatest} (installed v${safeCurrent})`;
    updateNoticeLink.setAttribute("href", safeUrl);
    updateNotice.classList.remove("hidden");
    updateNoticeVersion = safeLatest;
  }

  async function getStorageValue(key) {
    if (!chrome?.storage?.local) return null;
    return await new Promise((resolve) => {
      try {
        chrome.storage.local.get([key], (data) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(data ? data[key] : null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function setStorageValue(key, value) {
    if (!chrome?.storage?.local) return;
    await new Promise((resolve) => {
      try {
        chrome.storage.local.set({ [key]: value }, () => resolve());
      } catch (_) {
        resolve();
      }
    });
  }

  async function checkForUpdateNotice() {
    if (!chrome?.runtime?.sendMessage) return;
    try {
      const response = await chrome.runtime.sendMessage({ action: "update/check" });
      if (!response || !response.success || !response.hasUpdate || !response.latestVersion) {
        hideUpdateNotice();
        return;
      }

      const latestVersion = String(response.latestVersion || "").trim();
      const dismissedVersion = String(
        (await getStorageValue(UPDATE_DISMISSED_VERSION_KEY)) || ""
      ).trim();

      if (latestVersion && dismissedVersion === latestVersion) {
        hideUpdateNotice();
        return;
      }

      showUpdateNotice({
        currentVersion: response.currentVersion,
        latestVersion,
        releaseUrl: response.releaseUrl
      });
    } catch (error) {
      console.warn("Update check failed:", error?.message || error);
      hideUpdateNotice();
    }
  }

  function showStatus(message, type = "info") {
    // Clear any previous content
    statusDiv.innerHTML = "";
    statusDiv.className = `status ${type}`;

    // Check if this is the "Navigate to a Vimeo video page to begin." message
    if (message === "Navigate to a Vimeo video page to begin.") {
      // Create text span
      const textSpan = document.createElement("span");
      textSpan.textContent = message;
      statusDiv.appendChild(textSpan);

      // Create refresh button
      const refreshBtn = document.createElement("button");
      refreshBtn.textContent = "Refresh";
      refreshBtn.className = "refresh-btn";
      refreshBtn.style.marginLeft = "10px";
      refreshBtn.style.padding = "4px 8px";
      refreshBtn.style.fontSize = "12px";
      refreshBtn.style.border = "1px solid #ccc";
      refreshBtn.style.borderRadius = "4px";
      refreshBtn.style.background = "#f5f5f5";
      refreshBtn.style.cursor = "pointer";
      refreshBtn.title = "Try to detect Vimeo video again";

      // Add click handler to refresh detection
      refreshBtn.addEventListener("click", () => {
        console.log("🔄 Refresh button clicked - retrying video detection");
        showStatus("Checking current page for Vimeo video...", "loading");
        checkCurrentTabForVideo();
      });

      statusDiv.appendChild(refreshBtn);
    } else {
      // For other messages, just set text content as before
      statusDiv.textContent = message;
    }

    console.log(`Status [${type}]: ${message}`);
  }

  function updateShellVisibility() {
    const shouldShowMain = hasDownloadAccess || hasActiveDownload;
    if (shouldShowMain) {
      activationSection.classList.add("hidden");
      mainContent.classList.remove("hidden");
      try {
        if (bootSplash) bootSplash.classList.add("hidden");
      } catch {}
      return;
    }

    activationSection.classList.remove("hidden");
    mainContent.classList.add("hidden");
    try {
      if (bootSplash) bootSplash.classList.add("hidden");
    } catch {}
  }

  const {
    canDownloadAudio,
    getSubtitleTracks,
    getDefaultSubtitleIndex,
    formatSubtitleTrackLabel,
    normalizeSelectedTypes,
    hasAnySelectedType,
    getSelectedTypesList,
    buildBatchDownloadPlan,
  } = globalThis.VDDownloadOptions;

  const DestinationAPI = globalThis.VDDestination || null;
  const PENDING_DESTINATION_BATCH_KEY = "pendingDestinationBatch";

  function getVideoTypeSelection(index) {
    return normalizeSelectedTypes(videoSelections.get(index));
  }

  function setVideoTypeSelection(index, type, checked) {
    if (!Number.isInteger(index) || index < 0) return;
    const current = getVideoTypeSelection(index);
    current[type] = Boolean(checked);
    if (hasAnySelectedType(current)) {
      videoSelections.set(index, current);
    } else {
      videoSelections.delete(index);
    }
  }

  function toggleVideoRowSelection(index, forceChecked = null) {
    if (!Number.isInteger(index) || index < 0) return;
    const current = getVideoTypeSelection(index);
    const currentlyAny = hasAnySelectedType(current);
    const targetChecked = forceChecked === null ? !currentlyAny : Boolean(forceChecked);
    if (targetChecked) {
      if (!currentlyAny) {
        videoSelections.set(index, { video: true, audio: false, subtitles: false });
      }
    } else {
      videoSelections.delete(index);
    }
  }

  function getBatchSelectionStats() {
    let selectedVideos = 0;
    let totalItems = 0;
    for (const [idx, sel] of videoSelections.entries()) {
      if (!Number.isInteger(idx) || !multipleVideos[idx]) continue;
      const types = getSelectedTypesList(sel);
      if (types.length > 0) {
        selectedVideos += 1;
        totalItems += types.length;
      }
    }
    return { selectedVideos, totalItems };
  }

  function toggleBulkType(type) {
    if (downloadInProgress || batchQueueInProgress || !multipleVideos.length) return;
    const allHaveType = multipleVideos.every((_, idx) => Boolean(getVideoTypeSelection(idx)[type]));
    const nextValue = !allHaveType;
    multipleVideos.forEach((_, idx) => {
      setVideoTypeSelection(idx, type, nextValue);
    });
    updateMultiSelectionUI();
  }

  async function refreshDestinationUI() {
    if (!destinationSection || !destinationFolderDisplay) return;
    const busy = downloadInProgress || batchQueueInProgress;
    if (chooseDestinationBtn) chooseDestinationBtn.disabled = busy;
    if (reauthDestinationBtn) reauthDestinationBtn.disabled = busy;
    if (clearDestinationBtn) clearDestinationBtn.disabled = busy;

    if (!DestinationAPI) {
      destinationFolderDisplay.textContent = "Default (Save As prompt)";
      destinationFolderDisplay.classList.remove("is-custom");
      reauthDestinationBtn?.classList.add("hidden");
      clearDestinationBtn?.classList.add("hidden");
      destinationStatusHint?.classList.add("hidden");
      return;
    }

    try {
      const status = await DestinationAPI.getDestinationStatus();
      if (!status?.hasDestination) {
        destinationFolderDisplay.textContent = "Default (Save As prompt)";
        destinationFolderDisplay.title = "Browser default Save As prompt";
        destinationFolderDisplay.classList.remove("is-custom");
        reauthDestinationBtn?.classList.add("hidden");
        clearDestinationBtn?.classList.add("hidden");
        destinationStatusHint?.classList.add("hidden");
        return;
      }

      const folderLabel = status.name || "Selected Folder";
      destinationFolderDisplay.textContent = `📁 ${folderLabel}`;
      destinationFolderDisplay.title = `Selected destination folder: ${folderLabel}`;
      destinationFolderDisplay.classList.add("is-custom");
      clearDestinationBtn?.classList.remove("hidden");

      if (status.permission === "granted") {
        reauthDestinationBtn?.classList.add("hidden");
        destinationStatusHint?.classList.add("hidden");
      } else {
        reauthDestinationBtn?.classList.remove("hidden");
        if (destinationStatusHint) {
          destinationStatusHint.textContent =
            "Write access needed for this folder — click Grant Access or Choose Folder.";
          destinationStatusHint.classList.remove("hidden");
        }
      }
    } catch (_) {
      destinationFolderDisplay.textContent = "Default (Save As prompt)";
      destinationFolderDisplay.classList.remove("is-custom");
    }
  }

  async function isRunningInStandaloneTab() {
    try {
      const tab = await new Promise((resolve) => {
        chrome.tabs.getCurrent((t) => resolve(t || null));
      });
      return Boolean(tab && tab.id);
    } catch (_) {
      return false;
    }
  }

  async function openDestinationPickerWindow(mode = "browse") {
    if (downloadInProgress || batchQueueInProgress) return;
    if ((await isRunningInStandaloneTab()) && typeof window.showDirectoryPicker === "function" && DestinationAPI) {
      try {
        if (mode === "reauth") {
          const existing = await DestinationAPI.getDestinationStatus();
          if (existing?.handle) {
            const perm = await DestinationAPI.queryDestinationPermission(existing.handle, { request: true });
            if (perm === "granted") {
              await sendRuntimeMessage({ action: "ensureOffscreenForDestination" }).catch(() => {});
              await refreshDestinationUI();
              return;
            }
          }
        }
        const dirHandle = await window.showDirectoryPicker({
          id: "vimeo-downloader-dest",
          mode: "readwrite",
        });
        const perm = await DestinationAPI.queryDestinationPermission(dirHandle, { request: true });
        if (perm === "granted") {
          await DestinationAPI.saveDestinationHandle(dirHandle);
          await sendRuntimeMessage({ action: "ensureOffscreenForDestination" }).catch(() => {});
          await refreshDestinationUI();
        }
      } catch (err) {
        if (err?.name !== "AbortError") {
          showStatus(`Destination error: ${err?.message || err}`, "error");
        }
      }
      return;
    }

    const suffix = mode === "reauth" ? "?mode=reauth" : "";
    chrome.windows.create({
      url: chrome.runtime.getURL(`destination-picker.html${suffix}`),
      type: "popup",
      width: 440,
      height: 270,
      focused: true,
    });
  }

  async function ensureDestinationReadyBeforeDownload() {
    if (!DestinationAPI) return true;
    const status = await DestinationAPI.getDestinationStatus();
    if (!status?.hasDestination) return true;
    if (status.permission === "granted") {
      await sendRuntimeMessage({ action: "ensureOffscreenForDestination" }).catch(() => {});
      return true;
    }
    await refreshDestinationUI();
    showStatus(
      "Folder access required — please grant access or re-select your destination folder.",
      "warning"
    );
    await openDestinationPickerWindow("reauth");
    return false;
  }

  function sendRuntimeMessage(payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(payload, (reply) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(reply || null);
      });
    });
  }

  function setBatchProgress(percentage, text) {
    if (!batchProgress) return;
    batchProgress.classList.remove("hidden");
    if (batchProgressText && typeof text === "string") {
      batchProgressText.textContent = text;
    }
    if (batchProgressFill && typeof percentage === "number" && Number.isFinite(percentage)) {
      const clamped = Math.max(0, Math.min(100, Math.round(percentage)));
      batchProgressFill.style.width = `${clamped}%`;
    }
  }

  function hideBatchProgress() {
    if (!batchProgress) return;
    batchProgress.classList.add("hidden");
    if (batchProgressText) batchProgressText.textContent = "";
    if (batchProgressFill) batchProgressFill.style.width = "0%";
  }

  function updateMultiSelectionUI() {
    const total = Array.isArray(multipleVideos) ? multipleVideos.length : 0;
    const { selectedVideos, totalItems } = getBatchSelectionStats();
    const controlsLocked = !hasDownloadAccess || downloadInProgress || batchQueueInProgress;

    if (selectedVideosCount) {
      if (totalItems === 0) {
        selectedVideosCount.textContent = total > 0 ? `0 of ${total} selected` : "0 selected";
      } else {
        selectedVideosCount.textContent = `${totalItems} item${totalItems === 1 ? "" : "s"} (${selectedVideos} video${selectedVideos === 1 ? "" : "s"})`;
      }
    }
    if (downloadSelectedBtnText) {
      downloadSelectedBtnText.textContent = `Download Selected (${totalItems})`;
    }
    if (downloadSelectedBtn) {
      downloadSelectedBtn.disabled = controlsLocked || totalItems === 0;
    }
    if (selectAllVideosCheckbox) {
      selectAllVideosCheckbox.disabled = downloadInProgress || batchQueueInProgress || total === 0;
      selectAllVideosCheckbox.checked = total > 0 && selectedVideos === total;
      selectAllVideosCheckbox.indeterminate = selectedVideos > 0 && selectedVideos < total;
    }

    const updateBulkPill = (btn, type) => {
      if (!btn) return;
      const allSelected = total > 0 && multipleVideos.every((_, idx) => Boolean(getVideoTypeSelection(idx)[type]));
      btn.classList.toggle("active", allSelected);
      btn.disabled = downloadInProgress || batchQueueInProgress || total === 0;
    };
    updateBulkPill(bulkToggleVideoBtn, "video");
    updateBulkPill(bulkToggleAudioBtn, "audio");
    updateBulkPill(bulkToggleSubtitlesBtn, "subtitles");

    if (videoList) {
      videoList.querySelectorAll(".video-item").forEach((item) => {
        const idx = Number.parseInt(item.dataset.index, 10);
        const sel = Number.isInteger(idx) ? getVideoTypeSelection(idx) : { video: false, audio: false, subtitles: false };
        const isChecked = hasAnySelectedType(sel);
        item.classList.toggle("checked", isChecked);
        const cb = item.querySelector(".video-item-checkbox");
        if (cb) {
          cb.checked = isChecked;
          cb.disabled = downloadInProgress || batchQueueInProgress;
        }
        item.querySelectorAll(".video-type-chip").forEach((chip) => {
          const t = chip.dataset.type;
          const active = Boolean(t && sel[t]);
          chip.classList.toggle("active", active);
          const chipInput = chip.querySelector("input[type='checkbox']");
          if (chipInput) {
            chipInput.checked = active;
            chipInput.disabled = downloadInProgress || batchQueueInProgress;
          }
        });
        const singleBtn = item.querySelector(".video-item-single-btn");
        if (singleBtn) {
          singleBtn.disabled = downloadInProgress || batchQueueInProgress;
        }
      });
    }
    if (backToVideoListBtn) {
      backToVideoListBtn.disabled = downloadInProgress || batchQueueInProgress;
    }
    if (chooseDestinationBtn) {
      chooseDestinationBtn.disabled = downloadInProgress || batchQueueInProgress;
    }
    if (reauthDestinationBtn) {
      reauthDestinationBtn.disabled = downloadInProgress || batchQueueInProgress;
    }
    if (clearDestinationBtn) {
      clearDestinationBtn.disabled = downloadInProgress || batchQueueInProgress;
    }
  }

  function getSingleSelectedTypes() {
    const audioAvailable = canDownloadAudio(currentVideoInfo);
    const subsAvailable = currentTextTracks.length > 0;
    return {
      video: Boolean(singleTypeVideoCheckbox?.checked),
      audio: Boolean(audioAvailable && singleTypeAudioCheckbox?.checked),
      subtitles: Boolean(subsAvailable && singleTypeSubtitlesCheckbox?.checked),
    };
  }

  function updateSingleDownloadButtonUI() {
    const types = getSingleSelectedTypes();
    const selectedList = getSelectedTypesList(types);
    const count = selectedList.length;

    const videoRow = singleTypeVideoCheckbox?.closest(".single-option-row");
    if (videoRow) videoRow.classList.toggle("active", types.video);
    if (singleAudioOptionRow) singleAudioOptionRow.classList.toggle("active", types.audio);
    if (subtitleSection) subtitleSection.classList.toggle("active", types.subtitles);

    if (qualitySection) {
      const showQuality = types.video && currentQualityOptions.length > 1;
      qualitySection.classList.toggle("hidden", !showQuality);
    }
    if (qualitySelect) {
      qualitySelect.disabled = !types.video || downloadInProgress || batchQueueInProgress;
    }
    if (subtitleSelect) {
      subtitleSelect.disabled = !types.subtitles || downloadInProgress || batchQueueInProgress;
    }

    const btnText = downloadBtn?.querySelector(".btn-text");
    if (btnText) {
      if (count === 0) {
        btnText.textContent = "Select Download Option";
      } else if (count === 1) {
        if (selectedList[0] === "audio") btnText.textContent = "Download Audio Only (M4A)";
        else if (selectedList[0] === "subtitles") btnText.textContent = "Download Subtitles";
        else btnText.textContent = "Download Video";
      } else {
        btnText.textContent = `Download Selected (${count})`;
      }
    }

    const baseDisabled = !hasDownloadAccess || downloadInProgress || batchQueueInProgress || !currentVideoInfo;
    if (downloadBtn) {
      downloadBtn.disabled = baseDisabled || count === 0;
    }
    if (singleTypeVideoCheckbox) singleTypeVideoCheckbox.disabled = downloadInProgress || batchQueueInProgress;
    if (singleTypeAudioCheckbox) singleTypeAudioCheckbox.disabled = downloadInProgress || batchQueueInProgress || !canDownloadAudio(currentVideoInfo);
    if (singleTypeSubtitlesCheckbox) singleTypeSubtitlesCheckbox.disabled = downloadInProgress || batchQueueInProgress || currentTextTracks.length === 0;
  }

  function updateDownloadActionAvailability() {
    const isSelectionVisible =
      videoSelectionSection && !videoSelectionSection.classList.contains("hidden");
    if (!isSelectionVisible) {
      try { downloadBtn.classList.remove("hidden"); } catch {}
    }
    updateSingleDownloadButtonUI();
    updateMultiSelectionUI();
  }

  async function queryBackgroundDownloadState() {
    try {
      const [statusResult, queueResult] = await Promise.allSettled([
        sendRuntimeMessage({ action: "checkDownloadStatus" }),
        sendRuntimeMessage({ action: "getQueueStatus" }),
      ]);
      const response = statusResult.status === "fulfilled" ? statusResult.value : null;
      const queueResponse = queueResult.status === "fulfilled" ? queueResult.value : null;

      const queueSummary = queueResponse?.success ? queueResponse.queue : null;
      const downloadingCount = Number(queueSummary?.downloading || 0);
      const queuedCount = Number(queueSummary?.queued || 0);
      const activeCount = Math.max(
        response?.success ? Number(response.activeCount || 0) : 0,
        downloadingCount
      );
      const inProgress = Boolean(
        (response?.success && response?.inProgress) ||
        downloadingCount > 0 ||
        queuedCount > 0
      );

      return {
        inProgress,
        activeCount,
        queuedCount,
        currentProgress: response?.currentProgress || null,
      };
    } catch (error) {
      console.log("Could not query background download state:", error);
      return { inProgress: false, activeCount: 0, queuedCount: 0, currentProgress: null };
    }
  }

  function formatBackgroundDownloadStatus(state) {
    const activeCount = Number(state?.activeCount || 0);
    const queuedCount = Number(state?.queuedCount || 0);
    if (queuedCount > 0) {
      return `${activeCount} downloading, ${queuedCount} queued. Check the Downloads panel.`;
    }
    if (activeCount > 1) {
      return `${activeCount} downloads in progress. Check the Downloads panel.`;
    }
    return "Download in progress. Check the Downloads panel.";
  }

  function showProgress(percentage, status, speed = "") {
    // Progress UI now lives in the Download Manager. Keep popup minimal.
    console.log(`📊 [Popup minimized] ${percentage}% - ${status} ${speed || ''}`);
    downloadInProgress = true;
    try {
      chrome.storage.local.set({
        downloadInProgress: true,
        downloadPercentage: percentage,
        downloadStatus: status,
        downloadSpeed: speed,
      });
    } catch {}
    // Do not reveal or update the inline progress bar anymore.
    showStatus("Download in progress. Check the Downloads panel.", "loading");
  }

  function hideProgress() {
    console.log("🔲 Hiding progress");
    downloadInProgress = false;
    hasActiveDownload = false;

    // Clear download state from storage
    chrome.storage.local.remove([
      "downloadInProgress",
      "downloadPercentage",
      "downloadStatus",
      "downloadSpeed",
    ]);

    // Disable cancel button when hiding progress
    cancelBtn.disabled = true;

    progressContainer.classList.add("hidden");
    progressFill.style.width = "0%";
    progressText.textContent = "0%";
    progressSpeed.textContent = "";
    updateDownloadActionAvailability();
  }

  function parseQualityOptionIndex(value) {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  }

  function getSelectedQualityOption() {
    if (!Array.isArray(currentQualityOptions) || currentQualityOptions.length === 0) {
      return null;
    }

    const selectedIndex = parseQualityOptionIndex(qualitySelect.value);
    if (selectedIndex === null) {
      return currentQualityOptions[0] || null;
    }

    return (
      currentQualityOptions.find((option) => option.index === selectedIndex) ||
      currentQualityOptions[0] ||
      null
    );
  }

  function updateDisplayedQuality() {
    const videoResolution = document.getElementById("videoResolution");
    if (!videoResolution) return;

    const selectedQuality = getSelectedQualityOption();
    if (selectedQuality && selectedQuality.width && selectedQuality.height) {
      videoResolution.textContent = `${selectedQuality.width}x${selectedQuality.height}`;
      return;
    }

    if (currentVideoInfo?.width && currentVideoInfo?.height) {
      videoResolution.textContent = `${currentVideoInfo.width}x${currentVideoInfo.height}`;
      return;
    }

    videoResolution.textContent = "";
  }

  function populateQualityDropdown(videoInfo) {
    console.log("🔍 populateQualityDropdown called with videoInfo:", videoInfo);
    console.log("🔍 qualitySection element:", qualitySection);
    console.log("🔍 qualitySelect element:", qualitySelect);
    console.log("🔍 progressiveUrls:", videoInfo.progressiveUrls);
    console.log("🔍 playlistQualities:", videoInfo.playlistQualities);
    console.log("🔍 files:", videoInfo.files);

    // Clear existing options
    qualitySelect.innerHTML = "";
    currentQualityOptions = [];

    // Get available qualities from files array OR progressiveUrls (HTML extraction)
    const availableQualities = [];

    // PRIORITY 1: Check progressiveUrls from HTML extraction
    if (videoInfo.progressiveUrls && Array.isArray(videoInfo.progressiveUrls)) {
      console.log(
        "✅ Found progressiveUrls from HTML extraction:",
        videoInfo.progressiveUrls
      );
      videoInfo.progressiveUrls.forEach((file, index) => {
        availableQualities.push({
          index: index,
          rendition: file.quality || `${file.width}x${file.height}`,
          quality: file.quality || `${file.width}x${file.height}`,
          width: file.width || 0,
          height: file.height || 0,
          size_short: "Direct MP4", // We don't have size info from HTML extraction
          fps: file.fps,
          link: file.url,
        });
      });
    }
    // PRIORITY 2: Adaptive qualities extracted from playlist.json (HLS/DASH)
    else if (
      videoInfo.playlistQualities &&
      Array.isArray(videoInfo.playlistQualities)
    ) {
      console.log(
        "✅ Found adaptive playlist qualities:",
        videoInfo.playlistQualities
      );
      videoInfo.playlistQualities.forEach((quality, index) => {
        availableQualities.push({
          index: Number.isInteger(quality.index) ? quality.index : index,
          rendition:
            quality.rendition ||
            quality.quality ||
            `${quality.width || 0}x${quality.height || 0}`,
          quality:
            quality.quality ||
            quality.rendition ||
            `${quality.width || 0}x${quality.height || 0}`,
          width: quality.width || 0,
          height: quality.height || 0,
          size_short: quality.size_short || "Adaptive stream",
          fps: quality.fps,
          link: quality.url || null,
        });
      });
    }
    // FALLBACK: Check files array from API extraction
    else if (videoInfo.files && Array.isArray(videoInfo.files)) {
      console.log("✅ Found files from API extraction:", videoInfo.files);
      videoInfo.files.forEach((file, index) => {
        // More flexible filtering - include files that have either:
        // 1. A rendition property that's not "adaptive"
        // 2. Width/height properties (progressive files)
        // 3. A link/url property (downloadable files)
        const hasRendition = file.rendition && file.rendition !== "adaptive";
        const hasResolution = file.width && file.height;
        const hasDownloadLink = file.link || file.url;

        if (hasRendition || hasResolution || hasDownloadLink) {
          // Determine quality label
          let qualityLabel = "Unknown";
          if (file.rendition) {
            qualityLabel = file.rendition;
          } else if (file.quality) {
            qualityLabel = file.quality;
          } else if (file.width && file.height) {
            qualityLabel = `${file.width}x${file.height}`;
          }

          // Determine size info
          let sizeInfo = "Unknown size";
          if (file.size_short) {
            sizeInfo = file.size_short;
          } else if (file.size) {
            // Convert bytes to MB if needed
            const sizeInMB = Math.round(file.size / (1024 * 1024));
            sizeInfo = `${sizeInMB} MB`;
          }

          availableQualities.push({
            index: index,
            rendition: qualityLabel,
            quality: file.quality || qualityLabel,
            width: file.width || 0,
            height: file.height || 0,
            size_short: sizeInfo,
            fps: file.fps,
            link: file.link || file.url,
          });
        }
      });
    }

    // Sort by resolution (width) in descending order
    availableQualities.sort((a, b) => (b.width || 0) - (a.width || 0));

    // Debug logging
    console.log("🔍 Video files found:", videoInfo.files);
    console.log("✅ Available qualities after processing:", availableQualities);

    currentQualityOptions = availableQualities
      .map((quality, index) => ({
        ...quality,
        index:
          parseQualityOptionIndex(quality.index) !== null
            ? parseQualityOptionIndex(quality.index)
            : index,
      }))
      .filter((quality) => quality.index !== null);

    if (currentQualityOptions.length === 0) {
      // Hide the quality section when no options are available
      qualitySection.classList.add("hidden");
      console.log("🔍 No quality options available - hiding quality selection");
      updateDisplayedQuality();
      return;
    }

    if (currentQualityOptions.length === 1) {
      // Hide the quality section when only one option is available (no choice)
      qualitySection.classList.add("hidden");
      console.log(
        "🔍 Only one quality option available - hiding quality selection"
      );
      qualitySelect.value = String(currentQualityOptions[0].index);
      updateDisplayedQuality();
      return;
    }

    // Add options to dropdown
    currentQualityOptions.forEach((quality) => {
      const option = document.createElement("option");
      option.value = String(quality.index);
      option.textContent = `${quality.rendition} (${quality.width}x${quality.height}) - ${quality.size_short}`;
      qualitySelect.appendChild(option);
    });

    // Select the highest quality by default
    if (currentQualityOptions.length > 0) {
      qualitySelect.value = String(currentQualityOptions[0].index);
    }

    qualitySection.classList.remove("hidden");
    updateDisplayedQuality();
  }

  function displayVideoInfo(videoInfo, initialTypes = null) {
    console.log("🎬 displayVideoInfo called with:", videoInfo);
    console.log("🎬 videoInfoDiv element:", videoInfoDiv);
    console.log("🎬 Current videoInfo structure:", {
      title: videoInfo.title,
      thumbnail: videoInfo.thumbnail,
      duration: videoInfo.duration,
      owner: videoInfo.owner,
      width: videoInfo.width,
      height: videoInfo.height,
      description: videoInfo.description,
    });

    currentVideoInfo = videoInfo;

    // Update thumbnail
    const thumbnailImg = document.getElementById("videoThumbnail");
    const thumbnailPlaceholder = document.getElementById(
      "thumbnailPlaceholder"
    );

    console.log("🎬 Thumbnail elements:", {
      thumbnailImg,
      thumbnailPlaceholder,
    });

    if (videoInfo.thumbnail) {
      thumbnailImg.src = videoInfo.thumbnail;
      thumbnailImg.onload = () => {
        thumbnailImg.classList.remove("hidden");
        thumbnailPlaceholder.style.display = "none";
      };
      thumbnailImg.onerror = () => {
        thumbnailImg.classList.add("hidden");
        thumbnailPlaceholder.style.display = "flex";
      };
    } else {
      thumbnailImg.classList.add("hidden");
      thumbnailPlaceholder.style.display = "flex";
    }

    // Update duration badge on thumbnail
    const durationBadge = document.getElementById("durationBadge");
    if (videoInfo.duration) {
      const minutes = Math.floor(videoInfo.duration / 60);
      const seconds = Math.floor(videoInfo.duration % 60);
      durationBadge.textContent = `${minutes}:${seconds
        .toString()
        .padStart(2, "0")}`;
    } else {
      durationBadge.textContent = "";
    }

    // Update video details
    const videoTitle = document.getElementById("videoTitle");
    const videoOwner = document.getElementById("videoOwner");
    const videoResolution = document.getElementById("videoResolution");
    const videoDescription = document.getElementById("videoDescription");

    console.log("🎬 Video detail elements:", {
      videoTitle,
      videoOwner,
      videoResolution,
      videoDescription,
    });

    videoTitle.textContent = videoInfo.title || "Untitled Video";

    // Display owner in metadata
    if (videoInfo.owner) {
      videoOwner.textContent = videoInfo.owner;
    } else {
      videoOwner.textContent = "";
    }

    // Display source max resolution first, then synchronize to selected dropdown quality.
    if (videoInfo.width && videoInfo.height) {
      videoResolution.textContent = `${videoInfo.width}x${videoInfo.height}`;
    } else {
      videoResolution.textContent = "";
    }

    // Display description
    if (videoInfo.description) {
      videoDescription.textContent = videoInfo.description;
      videoDescription.title = videoInfo.description; // Full text on hover
    } else {
      videoDescription.textContent = "";
    }

    console.log("🎬 Making videoInfoDiv visible...");
    videoInfoDiv.classList.remove("hidden");
    videoInfoDiv.style.display = "block";

    // Populate quality dropdown
    console.log("🎯 About to populate quality dropdown...");
    populateQualityDropdown(videoInfo);
    updateDisplayedQuality();
    populateExtraDownloadOptions(videoInfo, initialTypes);
    // Ensure the download button is visible/enabled after a specific selection
    try { downloadBtn.classList.remove("hidden"); } catch {}
    if (backToVideoListBtn) {
      backToVideoListBtn.classList.toggle("hidden", multipleVideos.length <= 1);
    }
    updateDownloadActionAvailability();
    cancelBtn.disabled = true;
    showStatus("Video info extracted. Ready to download.", "success");
  }

  function populateExtraDownloadOptions(videoInfo, initialTypes = null) {
    const showAudio = canDownloadAudio(videoInfo);
    if (singleAudioOptionRow) {
      singleAudioOptionRow.classList.toggle("hidden", !showAudio);
    }

    currentTextTracks = getSubtitleTracks(videoInfo);

    if (subtitleSelect) {
      subtitleSelect.innerHTML = "";
    }

    if (subtitleSection) {
      if (currentTextTracks.length === 0) {
        subtitleSection.classList.add("hidden");
        subtitleSelectRow?.classList.add("hidden");
        if (singleSubtitlesLabel) singleSubtitlesLabel.textContent = "Subtitles";
      } else if (currentTextTracks.length === 1) {
        const track = currentTextTracks[0];
        const option = document.createElement("option");
        option.value = "0";
        option.textContent = track.label || track.lang || "Subtitles";
        subtitleSelect?.appendChild(option);
        if (subtitleSelect) subtitleSelect.value = "0";
        subtitleSelectRow?.classList.add("hidden");
        subtitleSection.classList.remove("hidden");
        const label = track.label || track.lang || "";
        if (singleSubtitlesLabel) {
          singleSubtitlesLabel.textContent = label ? `Subtitles (${label})` : "Subtitles";
        }
      } else {
        currentTextTracks.forEach((track, idx) => {
          const option = document.createElement("option");
          option.value = String(idx);
          option.textContent = formatSubtitleTrackLabel(track, idx);
          subtitleSelect?.appendChild(option);
        });
        const defaultIndex = getDefaultSubtitleIndex(currentTextTracks);
        if (subtitleSelect) subtitleSelect.value = String(defaultIndex);
        subtitleSelectRow?.classList.remove("hidden");
        subtitleSection.classList.remove("hidden");
        if (singleSubtitlesLabel) singleSubtitlesLabel.textContent = "Subtitles";
      }
    }

    const defaults = initialTypes && hasAnySelectedType(initialTypes)
      ? normalizeSelectedTypes(initialTypes)
      : { video: true, audio: false, subtitles: false };

    if (singleTypeVideoCheckbox) singleTypeVideoCheckbox.checked = Boolean(defaults.video);
    if (singleTypeAudioCheckbox) singleTypeAudioCheckbox.checked = Boolean(showAudio && defaults.audio);
    if (singleTypeSubtitlesCheckbox) singleTypeSubtitlesCheckbox.checked = Boolean(currentTextTracks.length > 0 && defaults.subtitles);

    if (singleDownloadOptions) {
      singleDownloadOptions.classList.remove("hidden");
    }
    updateSingleDownloadButtonUI();
  }

  function getSelectedSubtitleTrack() {
    if (!currentTextTracks.length) return null;
    const idx = parseQualityOptionIndex(subtitleSelect?.value);
    if (idx !== null && currentTextTracks[idx]) {
      return currentTextTracks[idx];
    }
    return currentTextTracks[0] || null;
  }

  // Removed manual URL processing function - now handles auto-detection only

  async function getActiveSourceTab() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      return tabs && tabs[0] ? tabs[0] : null;
    } catch (_) {
      return null;
    }
  }

  function normalizeDownloadUrl(url) {
    let normalizedUrl = url;
    try {
      if (normalizedUrl && normalizedUrl.startsWith("//")) {
        normalizedUrl = "https:" + normalizedUrl;
      }
    } catch {}
    return normalizedUrl;
  }

  async function buildDownloadVideoMessage({
    videoInfo,
    embedInfo = null,
    downloadType = "video",
    selectedQualityIndex = null,
    selectedSubtitleTrack = null,
    password = null,
    sourceTab = null,
  }) {
    const resolvedTab = sourceTab !== undefined ? sourceTab : await getActiveSourceTab();
    const rawUrl =
      videoInfo?.embedUrl ||
      videoInfo?.iframeSrc ||
      videoInfo?.url ||
      videoInfo?.pageUrl ||
      embedInfo?.iframeSrc ||
      embedInfo?.src ||
      embedInfo?.pageUrl ||
      null;
    const normalizedUrl = normalizeDownloadUrl(rawUrl);

    const embedHint = {
      ...(embedInfo && typeof embedInfo === "object" ? embedInfo : {}),
      iframeSrc:
        videoInfo?.embedUrl ||
        videoInfo?.iframeSrc ||
        embedInfo?.iframeSrc ||
        embedInfo?.src ||
        null,
      videoId:
        videoInfo?.id ||
        videoInfo?.videoId ||
        embedInfo?.videoId ||
        embedInfo?.vimeoId ||
        null,
      pageUrl:
        videoInfo?.pageUrl ||
        embedInfo?.pageUrl ||
        resolvedTab?.url ||
        null,
      configUrl:
        videoInfo?.config_url ||
        videoInfo?.configUrl ||
        embedInfo?.configUrl ||
        embedInfo?.config_url ||
        null,
      tabId: embedInfo?.tabId || resolvedTab?.id || null,
    };

    return {
      action: "downloadVideo",
      downloadType,
      url: normalizedUrl,
      password,
      videoInfo,
      embedInfo: embedHint,
      targetTabId: resolvedTab?.id || null,
      selectedQualityIndex,
      selectedSubtitleTrack,
    };
  }

  async function sendDownloadVideoRequest(args) {
    return await sendRuntimeMessage(await buildDownloadVideoMessage(args));
  }

  // When several files would be saved and no folder is ready, Chrome would show one Save As
  // dialog per file. Instead, park the batch and let the picker window start it once a folder
  // is chosen, so the user picks the destination a single time for all files.
  async function deferBatchUntilDestinationReady(items, { password = null, sourceTab = null } = {}) {
    if (!DestinationAPI || !chrome?.storage?.session) return false;
    let status = null;
    try {
      status = await DestinationAPI.getDestinationStatus();
    } catch (_) {
      return false;
    }
    if (status?.hasDestination && status.permission === "granted") {
      await sendRuntimeMessage({ action: "ensureOffscreenForDestination" }).catch(() => {});
      return false;
    }
    if (!status?.hasDestination && items.length <= 1) return false;

    const messages = [];
    for (const item of items) {
      messages.push({
        label: item.label || item.videoInfo?.title || "Item",
        message: await buildDownloadVideoMessage({
          videoInfo: item.videoInfo,
          embedInfo: item.embed || null,
          downloadType: item.downloadType || "video",
          selectedQualityIndex: item.selectedQualityIndex ?? null,
          selectedSubtitleTrack: item.selectedSubtitleTrack || null,
          password,
          sourceTab,
        }),
      });
    }
    await chrome.storage.session.set({
      [PENDING_DESTINATION_BATCH_KEY]: { createdAt: Date.now(), messages },
    });

    showStatus(
      `Choose a folder once — all ${messages.length} file${messages.length === 1 ? "" : "s"} will be saved there.`,
      "info"
    );
    const mode = status?.hasDestination ? "reauth" : "browse";
    chrome.windows.create({
      url: chrome.runtime.getURL(`destination-picker.html?mode=${mode}&pending=1`),
      type: "popup",
      width: 440,
      height: 300,
      focused: true,
    });
    return true;
  }

  async function startDownloadRequest({
    downloadType = "video",
    selectedQualityIndex = null,
    selectedSubtitleTrack = null,
    statusLabel = "Initiating download...",
  } = {}) {
    if (!hasDownloadAccess) {
      showStatus(
        "No access available. If you've used your free trial, please purchase access and try again.",
        "error"
      );
      updateDownloadActionAvailability();
      return;
    }

    if (!currentVideoInfo) {
      console.error("❌ No video info available for download");
      showStatus(
        "No video information available. Please process a URL first.",
        "error"
      );
      return;
    }

    const password = passwordInput ? passwordInput.value : null;

    showStatus(statusLabel, "loading");
    downloadInProgress = true;
    activeBatchSummary = null;
    updateDownloadActionAvailability();
    cancelBtn.disabled = false;

    try {
      console.log(`📤 Sending downloadVideo (${downloadType}) message to background`);
      const activeEmbed =
        selectedVideoIndex !== null && multipleVideos[selectedVideoIndex]
          ? multipleVideos[selectedVideoIndex]
          : null;
      const response = await sendDownloadVideoRequest({
        videoInfo: currentVideoInfo,
        embedInfo: activeEmbed,
        downloadType,
        selectedQualityIndex,
        selectedSubtitleTrack,
        password,
      });

      console.log("📥 Received download response from background:", response);

      if (response && response.success) {
        console.log("✅ Download started successfully");
        try { lastDownloadId = response.downloadId || null; } catch {}
        hasActiveDownload = true;
        updateShellVisibility();
        showStatus(
          response.message || "Download started successfully!",
          "success"
        );
      } else {
        console.error("❌ Download failed:", response?.error);
        downloadInProgress = false;
        updateDownloadActionAvailability();
        showStatus(
          response?.error || "An unknown error occurred during download.",
          "error"
        );
      }
    } catch (error) {
      console.error("❌ Error in startDownloadRequest:", error);
      downloadInProgress = false;
      updateDownloadActionAvailability();
      showStatus(`Download Error: ${error.message}`, "error");
    }
  }

  async function dispatchBatchDownloadItems(
    items,
    preFailures = [],
    { password = null, sourceTab = null, useBatchProgress = true, totalRequested = null } = {}
  ) {
    const failures = [...preFailures];
    const queueTotal = items.length;
    const displayTotal = Number.isInteger(totalRequested) ? totalRequested : queueTotal + failures.length;

    if (queueTotal === 0) {
      const firstError = failures[0]?.error || "No downloadable items matched your selection.";
      batchQueueInProgress = false;
      downloadInProgress = false;
      if (useBatchProgress) setBatchProgress(0, firstError);
      updateDownloadActionAvailability();
      showStatus(firstError, "error");
      return;
    }

    if (useBatchProgress) {
      setBatchProgress(60, `Queueing ${queueTotal} item${queueTotal === 1 ? "" : "s"}...`);
    }

    if (await deferBatchUntilDestinationReady(items, { password, sourceTab })) {
      batchQueueInProgress = false;
      downloadInProgress = hasActiveDownload;
      if (useBatchProgress) {
        setBatchProgress(0, `Waiting for folder selection (${queueTotal} item${queueTotal === 1 ? "" : "s"})...`);
      }
      updateDownloadActionAvailability();
      return;
    }
    showStatus(`Queueing ${queueTotal} item${queueTotal === 1 ? "" : "s"}...`, "loading");

    let settledCount = 0;
    const queuedIds = [];
    const queueResults = await Promise.allSettled(
      items.map(async (item) => {
        try {
          const response = await sendDownloadVideoRequest({
            videoInfo: item.videoInfo,
            embedInfo: item.embed || null,
            downloadType: item.downloadType || "video",
            selectedQualityIndex: item.selectedQualityIndex ?? null,
            selectedSubtitleTrack: item.selectedSubtitleTrack || null,
            password,
            sourceTab,
          });
          return { item, response };
        } finally {
          settledCount += 1;
          if (useBatchProgress) {
            const pct = 60 + Math.round((settledCount / queueTotal) * 40);
            setBatchProgress(pct, `Queued ${settledCount} of ${queueTotal}...`);
          }
        }
      })
    );

    for (let i = 0; i < queueResults.length; i += 1) {
      const result = queueResults[i];
      const fallbackTitle = items[i]?.label || `Item ${i + 1}`;
      if (result.status === "fulfilled") {
        const { item, response } = result.value;
        if (response && response.success) {
          if (response.downloadId) queuedIds.push(response.downloadId);
        } else {
          failures.push({
            title: item?.label || fallbackTitle,
            error: response?.error || "Failed to queue download",
          });
        }
      } else {
        failures.push({
          title: fallbackTitle,
          error: result.reason?.message || "Failed to queue download",
        });
      }
    }

    batchQueueInProgress = false;

    if (queuedIds.length > 0) {
      hasActiveDownload = true;
      downloadInProgress = true;
      try { lastDownloadId = queuedIds[queuedIds.length - 1] || null; } catch {}
      updateShellVisibility();

      const summary =
        failures.length > 0
          ? `Queued ${queuedIds.length} of ${displayTotal} items (${failures.length} failed: ${failures[0].title}). Check the Downloads panel.`
          : `Queued ${queuedIds.length} item${queuedIds.length === 1 ? "" : "s"}. Check the Downloads panel.`;

      activeBatchSummary = summary;
      if (useBatchProgress) setBatchProgress(100, summary);
      updateDownloadActionAvailability();
      showStatus(summary, failures.length > 0 ? "warning" : "success");
    } else {
      hasActiveDownload = false;
      downloadInProgress = false;
      activeBatchSummary = null;
      const firstError = failures[0]?.error || "Failed to queue selected downloads.";
      if (useBatchProgress) setBatchProgress(0, firstError);
      updateDownloadActionAvailability();
      showStatus(firstError, "error");
    }
  }

  async function handleBatchDownload() {
    if (!hasDownloadAccess) {
      showStatus(
        "No access available. If you've used your free trial, please purchase access and try again.",
        "error"
      );
      updateDownloadActionAvailability();
      return;
    }

    if (downloadInProgress || batchQueueInProgress) {
      return;
    }

    const indices = Array.from(videoSelections.keys())
      .filter((idx) => Number.isInteger(idx) && multipleVideos[idx] && hasAnySelectedType(getVideoTypeSelection(idx)))
      .sort((a, b) => a - b);

    if (indices.length === 0) {
      showStatus("Select at least one download option (Video, Audio, or Subtitles).", "info");
      return;
    }

    // Folder readiness is checked in dispatchBatchDownloadItems so the whole batch can wait
    // for a single folder selection.
    const totalVideos = indices.length;
    const { totalItems: plannedTotal } = getBatchSelectionStats();
    const password = passwordInput ? passwordInput.value : null;
    const sourceTab = await getActiveSourceTab();

    batchQueueInProgress = true;
    downloadInProgress = true;
    activeBatchSummary = null;
    updateDownloadActionAvailability();
    if (getPlaylistBtn) getPlaylistBtn.disabled = true;

    const resolvedEntries = [];
    const resolveFailures = [];

    try {
      setBatchProgress(0, `Preparing ${plannedTotal} item${plannedTotal === 1 ? "" : "s"} across ${totalVideos} video${totalVideos === 1 ? "" : "s"}...`);

      // Resolve getVideoInfo once per selected video before queueing all items together.
      for (let i = 0; i < indices.length; i += 1) {
        const idx = indices[i];
        const embed = multipleVideos[idx];
        const types = getVideoTypeSelection(idx);
        const fallbackLabel =
          embed?.title ||
          (embed?.videoId ? `Video ${embed.videoId}` : `Video ${idx + 1}`);
        const stepPct = Math.round((i / totalVideos) * 60);
        setBatchProgress(stepPct, `Resolving ${i + 1} of ${totalVideos}: ${fallbackLabel}...`);
        showStatus(`Resolving ${i + 1} of ${totalVideos} videos...`, "loading");

        try {
          const videoInfo = await resolveVideoInfoForEmbed(embed);
          resolvedEntries.push({
            index: idx,
            embed,
            videoInfo,
            title: videoInfo?.title || fallbackLabel,
            types,
          });
        } catch (error) {
          console.error(`❌ Failed to resolve video info for ${fallbackLabel}:`, error);
          const selectedTypeCount = getSelectedTypesList(types).length;
          for (let k = 0; k < selectedTypeCount; k += 1) {
            resolveFailures.push({
              title: fallbackLabel,
              error: error?.message || "Could not extract video information",
            });
          }
        }
      }

      const plan = buildBatchDownloadPlan(resolvedEntries);
      await dispatchBatchDownloadItems(plan.items, [...resolveFailures, ...plan.failures], {
        password,
        sourceTab,
        useBatchProgress: true,
        totalRequested: plannedTotal,
      });
    } catch (error) {
      console.error("❌ Error in handleBatchDownload:", error);
      batchQueueInProgress = false;
      downloadInProgress = hasActiveDownload;
      updateDownloadActionAvailability();
      showStatus(`Batch Download Error: ${error?.message || error}`, "error");
    } finally {
      if (getPlaylistBtn) getPlaylistBtn.disabled = false;
    }
  }

  async function handleDownload() {
    console.log("⬇️ handleDownload called");
    if (!hasDownloadAccess) {
      showStatus(
        "No access available. If you've used your free trial, please purchase access and try again.",
        "error"
      );
      updateDownloadActionAvailability();
      return;
    }

    if (!currentVideoInfo || downloadInProgress || batchQueueInProgress) {
      return;
    }

    const types = getSingleSelectedTypes();
    const selectedTypes = getSelectedTypesList(types);
    if (selectedTypes.length === 0) {
      showStatus("Select at least one option (Video, Audio, or Subtitles).", "info");
      return;
    }

    if (selectedTypes.length === 1 && !(await ensureDestinationReadyBeforeDownload())) {
      return;
    }

    const rawSelectedQualityIndex = qualitySelect.value;
    const parsedSelectedQualityIndex = Number.parseInt(rawSelectedQualityIndex, 10);
    const selectedQualityIndex =
      rawSelectedQualityIndex !== "" &&
      Number.isInteger(parsedSelectedQualityIndex) &&
      parsedSelectedQualityIndex >= 0
        ? parsedSelectedQualityIndex
        : null;
    const selectedQualityOption = getSelectedQualityOption();
    const selectedQualityLabel =
      selectedQualityOption && selectedQualityOption.width && selectedQualityOption.height
        ? `${selectedQualityOption.width}x${selectedQualityOption.height}`
        : null;
    const selectedSubtitleTrack = getSelectedSubtitleTrack();

    if (selectedTypes.length === 1) {
      const onlyType = selectedTypes[0];
      if (onlyType === "audio") {
        await startDownloadRequest({
          downloadType: "audio",
          selectedQualityIndex: null,
          statusLabel: "Initiating audio download...",
        });
        return;
      }
      if (onlyType === "subtitles") {
        if (!selectedSubtitleTrack) {
          showStatus("No subtitles available for this video.", "error");
          return;
        }
        const label = selectedSubtitleTrack.label || selectedSubtitleTrack.lang || "subtitles";
        await startDownloadRequest({
          downloadType: "subtitles",
          selectedSubtitleTrack,
          statusLabel: `Initiating subtitles download (${label})...`,
        });
        return;
      }
      await startDownloadRequest({
        downloadType: "video",
        selectedQualityIndex,
        statusLabel: selectedQualityLabel
          ? `Initiating download (${selectedQualityLabel})...`
          : "Initiating download...",
      });
      return;
    }

    // Multiple download types selected for this video (e.g. Video + Audio + Subtitles)
    const activeEmbed =
      selectedVideoIndex !== null && multipleVideos[selectedVideoIndex]
        ? multipleVideos[selectedVideoIndex]
        : null;
    const password = passwordInput ? passwordInput.value : null;
    const sourceTab = await getActiveSourceTab();

    const plan = buildBatchDownloadPlan([
      {
        index: selectedVideoIndex ?? 0,
        videoInfo: currentVideoInfo,
        embed: activeEmbed,
        types,
        selectedQualityIndex,
        selectedSubtitleTrack,
      },
    ]);

    batchQueueInProgress = true;
    downloadInProgress = true;
    activeBatchSummary = null;
    updateDownloadActionAvailability();
    if (getPlaylistBtn) getPlaylistBtn.disabled = true;
    try {
      await dispatchBatchDownloadItems(plan.items, plan.failures, {
        password,
        sourceTab,
        useBatchProgress: false,
        totalRequested: selectedTypes.length,
      });
    } catch (error) {
      batchQueueInProgress = false;
      downloadInProgress = hasActiveDownload;
      updateDownloadActionAvailability();
      showStatus(`Download Error: ${error?.message || error}`, "error");
    } finally {
      if (getPlaylistBtn) getPlaylistBtn.disabled = false;
    }
  }

  async function handleCancelDownload() {
    console.log("❌ User requested download cancellation");

    try {
      // Use a promise wrapper for better error handling
      const response = await new Promise((resolve, reject) => {
        const payload = lastDownloadId ? { action: "cancelDownload", downloadId: String(lastDownloadId) } : { action: "cancelDownload" };
        chrome.runtime.sendMessage(payload, (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve(response);
          }
        });
      });

      if (response && response.success) {
        console.log("✅ Cancel request sent to background");
        showStatus("Cancelling download...", "warning");
        // Don't hide progress here - let the background script send DOWNLOAD_CANCELLED message
      } else {
        console.error(
          "❌ Failed to cancel download:",
          response?.message || "No response"
        );
        showStatus(
          response?.message || "No active download to cancel",
          "warning"
        );
        // If there's nothing to cancel, disable the cancel button
        cancelBtn.disabled = true;
      }
    } catch (error) {
      console.error("❌ Error cancelling download:", error);
      showStatus("Error communicating with background script", "error");
      // If we can't communicate with background, assume no download and disable cancel button
      cancelBtn.disabled = true;
    }
  }

  // Event Listeners
  downloadBtn.addEventListener("click", handleDownload);
  if (downloadSelectedBtn) {
    downloadSelectedBtn.addEventListener("click", handleBatchDownload);
  }
  if (chooseDestinationBtn) {
    chooseDestinationBtn.addEventListener("click", () => {
      void openDestinationPickerWindow("browse");
    });
  }
  if (reauthDestinationBtn) {
    reauthDestinationBtn.addEventListener("click", () => {
      void openDestinationPickerWindow("reauth");
    });
  }
  if (clearDestinationBtn) {
    clearDestinationBtn.addEventListener("click", async () => {
      if (downloadInProgress || batchQueueInProgress || !DestinationAPI) return;
      await DestinationAPI.clearSavedDestination();
      await refreshDestinationUI();
      showStatus("Download destination reset to browser default Save As.", "info");
    });
  }
  if (selectAllVideosCheckbox) {
    selectAllVideosCheckbox.addEventListener("change", () => {
      if (downloadInProgress || batchQueueInProgress) return;
      if (selectAllVideosCheckbox.checked) {
        multipleVideos.forEach((_, idx) => toggleVideoRowSelection(idx, true));
      } else {
        videoSelections.clear();
      }
      updateMultiSelectionUI();
    });
  }
  if (bulkToggleVideoBtn) {
    bulkToggleVideoBtn.addEventListener("click", () => toggleBulkType("video"));
  }
  if (bulkToggleAudioBtn) {
    bulkToggleAudioBtn.addEventListener("click", () => toggleBulkType("audio"));
  }
  if (bulkToggleSubtitlesBtn) {
    bulkToggleSubtitlesBtn.addEventListener("click", () => toggleBulkType("subtitles"));
  }
  if (backToVideoListBtn) {
    backToVideoListBtn.addEventListener("click", () => {
      if (downloadInProgress || batchQueueInProgress) return;
      if (multipleVideos.length > 1) {
        showVideoSelection(multipleVideos, { resetSelection: false });
        showStatus(
          `Found ${multipleVideos.length} videos - select formats for one or more to download`,
          "success"
        );
      }
    });
  }
  [singleTypeVideoCheckbox, singleTypeAudioCheckbox, singleTypeSubtitlesCheckbox].forEach((cb) => {
    if (!cb) return;
    cb.addEventListener("change", () => {
      updateSingleDownloadButtonUI();
    });
  });
  qualitySelect.addEventListener("change", () => {
    updateDisplayedQuality();
  });
  cancelBtn.addEventListener("click", (event) => {
    console.log("🖱️ Cancel button clicked!");
    console.log("🖱️ Cancel button disabled state:", cancelBtn.disabled);
    console.log("🖱️ Download in progress:", downloadInProgress);
    if (!cancelBtn.disabled) {
      handleCancelDownload();
    } else {
      console.log("⚠️ Cancel button is disabled, ignoring click");
    }
  });
  let helpTimeout;
  helpBtn.addEventListener("click", () => {
    // Clear any existing timeout
    if (helpTimeout) {
      clearTimeout(helpTimeout);
    }

    // Show help text
    helpTextDisplay.classList.remove("hidden");

    // Hide help text after 5 seconds
    helpTimeout = setTimeout(() => {
      helpTextDisplay.classList.add("hidden");
    }, 5000);
  });
  if (activateBtn && licenseKeyInput && activationStatus) {
    activateBtn.addEventListener("click", handleActivation);
  }

  // Initialize button states on popup load
  async function initializeButtonStates() {
    try {
      const response = await queryBackgroundDownloadState();
      hasActiveDownload = Boolean(response?.inProgress);
      downloadInProgress = hasActiveDownload;

      if (hasActiveDownload) {
        // Minimal popup UI; actual progress in Download Manager
        cancelBtn.disabled = true;
        downloadBtn.disabled = true;
        updateMultiSelectionUI();
        showStatus(formatBackgroundDownloadStatus(response), "loading");
      } else {
        // No download active, disable cancel button
        cancelBtn.disabled = true;
        updateDownloadActionAvailability();
      }
    } catch (error) {
      console.log("Could not check download status:", error);
      cancelBtn.disabled = true;
      updateDownloadActionAvailability();
    }
  }

  // Initialize on DOM load
  initializeButtonStates();
  void refreshDestinationUI();
  checkForUpdateNotice();

  if (updateNoticeDismiss) {
    updateNoticeDismiss.addEventListener("click", async () => {
      if (updateNoticeVersion) {
        await setStorageValue(UPDATE_DISMISSED_VERSION_KEY, updateNoticeVersion);
      }
      hideUpdateNotice();
    });
  }

  // Removed URL input event listener

  async function handleActivation() {
    const licenseKey = licenseKeyInput.value.trim();
    const email = emailInput.value.trim();

    if (!email) {
      activationStatus.textContent = "Please enter your email.";
      activationStatus.className = "status error";
      return;
    }

    if (!licenseKey) {
      activationStatus.textContent = "Please enter a license key.";
      activationStatus.className = "status error";
      return;
    }

    activationStatus.textContent = "Verifying license key...";
    activationStatus.className = "status loading";
    activateBtn.disabled = true;

    try {
      const result = await Auth.activateLicense(licenseKey, email);

      if (result.success) {
        // Show messages sequentially using status-banner blocks (exact Skool behavior)
        activationStatus.className = "activation-status";
        activationStatus.innerHTML = `<div class="status-banner success">Activation successful!</div>`;
        setTimeout(() => {
          activationStatus.innerHTML = `<div class="status-banner info">Loading extension...</div>`;
          setTimeout(() => {
            showActivationSuccess();
          }, 700);
        }, 700);
      } else {
        activationStatus.textContent =
          result.error || "License verification failed.";
        activationStatus.className = "status error";
      }
    } catch (error) {
      console.error("Error during activation:", error);
      activationStatus.textContent =
        "An error occurred during verification. Please try again.";
      activationStatus.className = "status error";
    } finally {
      activateBtn.disabled = false;
    }
  }

  async function checkCurrentTabForVideo() {
    // Don't run video detection if download is in progress
    if (downloadInProgress) {
      console.log("⚠️ Download in progress, skipping video detection");
      return;
    }

    // Auto-fill URL from current tab
    chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
      console.log("📋 Current tab:", tabs[0]?.url);
      try {
        const url = tabs[0]?.url || "";
        const isVimeo = /(^|\/\/)(?:[\w-]+\.)*vimeo\.com\//i.test(url);
        if (isVimeo) {
          getPlaylistBtn?.classList.add("hidden");
        } else {
          getPlaylistBtn?.classList.remove("hidden");
        }
      } catch (_) {}
      if (
        tabs[0] &&
        tabs[0].url &&
        (
          // Standard watch/unlisted URLs (including share links like /<id>/<hash>)
          /(^|\/\/)(?:www\.)?vimeo\.com\/\d{6,}(?:\/[0-9a-z]{6,})?/i.test(tabs[0].url) ||
          // Player iframe URL
          /(^|\/\/)(?:www\.)?player\.vimeo\.com\/video\/\d{6,}/i.test(tabs[0].url) ||
          /vimeo\.com\/video\//.test(tabs[0].url) ||
          /vimeo\.com\/event\//.test(tabs[0].url) ||
          // Private share links: vimeo.com/share/<token> (the clip id comes from the page)
          /(^|\/\/)(?:www\.)?vimeo\.com\/share\/[^/?#]+/i.test(tabs[0].url) ||
          /vimeo\.com\/ondemand\//.test(tabs[0].url) ||
          /vimeo\.com\/user[^/]+\/review\//.test(tabs[0].url) ||
          /vimeo\.com\/channels\//.test(tabs[0].url) ||
          /vimeo\.com\/groups\//.test(tabs[0].url) ||
          /vimeo\.com\/album\//.test(tabs[0].url)
        )
      ) {
        console.log("✅ Vimeo URL detected, auto-processing:", tabs[0].url);
        showStatus(
          "Vimeo video detected. Automatically extracting info...",
          "loading"
        );

        // Automatically process the detected video
        try {
          console.log(
            "📤 Sending getVideoInfo message to background with URL:",
            tabs[0].url
          );
          const response = await chrome.runtime.sendMessage({
            action: "getVideoInfo",
            url: tabs[0].url,
            password: null,
          });

          console.log("📥 Received response from background:", response);

          if (response && response.success && response.videoInfo) {
            console.log(
              "✅ Video info extracted successfully:",
              response.videoInfo
            );
            multipleVideos = [];
            videoSelections.clear();
            displayVideoInfo(response.videoInfo);
            passwordSection.classList.add("hidden");
            updateDownloadActionAvailability();
          } else {
            console.error("❌ Failed to extract video info:", response?.error);
            const errorMessage =
              response?.error || "Failed to extract video info.";
            showStatus(errorMessage, "error");
            if (errorMessage.includes("password-protected")) {
              passwordSection.classList.remove("hidden");
              passwordInput.focus();
              showStatus(
                "This video is password-protected. Please provide the password.",
                "error"
              );
            }
          }
        } catch (error) {
          console.error("❌ Error in auto-processing:", error);
          showStatus(`Error: ${error.message}`, "error");
        }
      } else {
        // Check for Vimeo embed on third-party sites
        showStatus("Checking for Vimeo embeds...", "loading");
        try {
          const response = await chrome.runtime.sendMessage({
            action: "findVimeoEmbed",
          });

          if (response && response.success) {
            // Check if multiple embeds were found
            if (response.multipleEmbeds && response.embeds) {
              // Multiple videos found – only show selection UI; do not render details yet
              multipleVideos = response.embeds;
              showVideoSelection(multipleVideos);
              showStatus(
                `Found ${multipleVideos.length} videos - select one or more to download`,
                "success"
              );
            } else if (response.embedInfo) {
              // Single video found - use existing flow
              multipleVideos = [];
              videoSelections.clear();
              embedDetected.classList.remove("hidden");
              showStatus(`Ready to download embedded video`, "success");

              // If background did not include videoInfo for speed, fetch it now
              if (response.videoInfo) {
                displayVideoInfo(response.videoInfo);
                updateDownloadActionAvailability();
              } else {
                showStatus("Embedded video detected. Processing...", "loading");
                try { await getVideoInfoForEmbed(response.embedInfo); } catch (e) {}
              }
            }
          } else {
            console.log("ℹ️ No Vimeo video detected on current page");
            showStatus("Navigate to a Vimeo video page to begin.", "info");
            try { getPlaylistBtn?.classList.remove("hidden"); } catch {}
          }
        } catch (error) {
          console.error("❌ Error checking for embeds:", error);
          showStatus("Navigate to a Vimeo video page to begin.", "info");
          try { getPlaylistBtn?.classList.remove("hidden"); } catch {}
        }
      }
    });
  }

  function showVideoSelection(videos, { resetSelection = true } = {}) {
    console.log(
      `🎬 Showing video selection for ${videos.length} videos:`,
      videos
    );

    // Hide other sections
    embedDetected.classList.add("hidden");
    videoInfoDiv.classList.add("hidden");
    singleDownloadOptions?.classList.add("hidden");
    qualitySection.classList.add("hidden");
    subtitleSection?.classList.add("hidden");
    backToVideoListBtn?.classList.add("hidden");
    // Disable single-video download until a specific video is opened
    downloadBtn.disabled = true;
    try { downloadBtn.classList.add("hidden"); } catch {}
    // Reset any prior single-video details
    currentVideoInfo = null;
    currentTextTracks = [];
    selectedVideoIndex = null;
    if (resetSelection) {
      videoSelections.clear();
    }
    if (!batchQueueInProgress) {
      hideBatchProgress();
    }

    // Show video selection section
    videoSelectionSection.classList.remove("hidden");

    // Clear previous video list
    videoList.innerHTML = "";

    const openSingleVideo = (video, index) => {
      if (downloadInProgress || batchQueueInProgress) return;
      videoList.querySelectorAll(".video-item").forEach((item) => {
        item.classList.remove("selected");
      });
      const itemEl = videoList.querySelector(`.video-item[data-index="${index}"]`);
      if (itemEl) itemEl.classList.add("selected");
      selectedVideoIndex = index;
      const existingTypes = videoSelections.get(index) || null;
      processSelectedVideo(video, existingTypes);
    };

    const TYPE_LABELS = [
      { key: "video", label: "Video" },
      { key: "audio", label: "Audio" },
      { key: "subtitles", label: "Subtitles" },
    ];

    // Create video items
    videos.forEach((video, index) => {
      const videoItem = document.createElement("div");
      videoItem.className = "video-item";
      videoItem.dataset.index = String(index);

      const title = video.title || `Video ${index + 1}`;
      const videoId = video.videoId || "Unknown ID";
      const embedType = video.embedType || "iframe";

      const contentEl = document.createElement("div");
      contentEl.className = "video-item-content";

      const checkWrap = document.createElement("label");
      checkWrap.className = "video-item-check-wrap";
      checkWrap.addEventListener("click", (event) => {
        event.stopPropagation();
      });

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "video-item-checkbox";
      checkbox.setAttribute("aria-label", `Select ${title}`);
      checkbox.addEventListener("change", () => {
        if (downloadInProgress || batchQueueInProgress) {
          checkbox.checked = hasAnySelectedType(getVideoTypeSelection(index));
          return;
        }
        toggleVideoRowSelection(index, checkbox.checked);
        updateMultiSelectionUI();
      });
      checkWrap.appendChild(checkbox);

      const infoEl = document.createElement("div");
      infoEl.className = "video-item-info";

      const titleEl = document.createElement("div");
      titleEl.className = "video-item-title";
      titleEl.textContent = title;
      titleEl.title = title;

      const metaEl = document.createElement("div");
      metaEl.className = "video-item-meta";
      metaEl.textContent = `ID: ${videoId} • Type: ${embedType}`;

      infoEl.appendChild(titleEl);
      infoEl.appendChild(metaEl);

      const singleBtn = document.createElement("button");
      singleBtn.type = "button";
      singleBtn.className = "video-item-single-btn";
      singleBtn.textContent = "Options";
      singleBtn.title = "Choose quality, audio, or subtitles for this video";
      singleBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        openSingleVideo(video, index);
      });

      contentEl.appendChild(checkWrap);
      contentEl.appendChild(infoEl);
      contentEl.appendChild(singleBtn);
      videoItem.appendChild(contentEl);

      const typesRow = document.createElement("div");
      typesRow.className = "video-item-types";
      typesRow.addEventListener("click", (event) => {
        event.stopPropagation();
      });

      TYPE_LABELS.forEach(({ key, label }) => {
        const chip = document.createElement("label");
        chip.className = "video-type-chip";
        chip.dataset.type = key;

        const chipCb = document.createElement("input");
        chipCb.type = "checkbox";
        chipCb.setAttribute("aria-label", `${title} - ${label}`);
        chipCb.addEventListener("change", () => {
          if (downloadInProgress || batchQueueInProgress) {
            chipCb.checked = Boolean(getVideoTypeSelection(index)[key]);
            return;
          }
          setVideoTypeSelection(index, key, chipCb.checked);
          updateMultiSelectionUI();
        });

        const chipText = document.createElement("span");
        chipText.textContent = label;

        chip.appendChild(chipCb);
        chip.appendChild(chipText);
        typesRow.appendChild(chip);
      });

      videoItem.appendChild(typesRow);

      // Clicking a row toggles Video selection if multi-selection has started,
      // or opens the single-video options view otherwise.
      videoItem.addEventListener("click", () => {
        if (downloadInProgress || batchQueueInProgress) return;
        if (getBatchSelectionStats().totalItems > 0) {
          toggleVideoRowSelection(index);
          updateMultiSelectionUI();
          return;
        }
        openSingleVideo(video, index);
      });

      videoList.appendChild(videoItem);
    });

    updateMultiSelectionUI();
  }

  function processSelectedVideo(selectedVideo, initialTypes = null) {
    console.log("🎯 Processing selected video:", selectedVideo);

    // Hide video selection
    videoSelectionSection.classList.add("hidden");

    // Show that we're processing the selected video
    showStatus(
      `Processing selected video (ID: ${selectedVideo.videoId})...`,
      "loading"
    );

    // Re-show embed detected for consistency
    embedDetected.classList.remove("hidden");

    // Get video info for the selected video
    getVideoInfoForEmbed(selectedVideo, initialTypes);
  }

  async function resolveVideoInfoForEmbed(embedInfo) {
    const response = await sendRuntimeMessage({
      action: "getVideoInfo",
      url: embedInfo.iframeSrc,
      videoId: embedInfo.videoId,
      embedInfo: embedInfo,
    });

    if (response && response.success && response.videoInfo) {
      return response.videoInfo;
    }

    throw new Error(response?.error || "Error getting video information");
  }

  async function getVideoInfoForEmbed(embedInfo, initialTypes = null) {
    try {
      const videoInfo = await resolveVideoInfoForEmbed(embedInfo);
      displayVideoInfo(videoInfo, initialTypes);
      showStatus("Ready to download selected video", "success");
    } catch (error) {
      console.error("❌ Error getting video info for embed:", error);
      showStatus(
        error?.message && error.message !== "Error getting video information"
          ? `Error: ${error.message}`
          : "Error getting video information",
        "error"
      );
    }
  }

  function showActivationSuccess() {
    hasDownloadAccess = true;
    updateShellVisibility();
    showStatus("Vimeo Downloader activated!", "success");

    // Check download state first, then video detection if needed
    setTimeout(() => {
      void checkDownloadState();
    }, 1000); // Small delay to let the success message show briefly
  }

  async function checkDownloadState() {
    if (batchQueueInProgress) return;
    const backgroundState = await queryBackgroundDownloadState();
    hasActiveDownload = Boolean(backgroundState?.inProgress);
    downloadInProgress = hasActiveDownload;
    updateShellVisibility();

    if (hasActiveDownload) {
      cancelBtn.disabled = true;
      downloadBtn.disabled = true;
      updateMultiSelectionUI();
      showStatus(
        activeBatchSummary || formatBackgroundDownloadStatus(backgroundState),
        "loading"
      );
      return;
    }

    console.log("🧹 Clearing stale download state");
    activeBatchSummary = null;
    hideProgress();

    if (hasDownloadAccess) {
      checkCurrentTabForVideo();
      return;
    }

    showStatus("Please sign in or purchase access to continue.", "info");
  }

  function showMainContent() {
    updateShellVisibility();
    void checkDownloadState();
  }

  // Check activation status on load
  // If we were previously activated, avoid a blank popup while a fresh entitlement
  // check runs (network).
  try {
    chrome.storage.local.get(["isActivated"], (data) => {
      if (data && data.isActivated) {
        showMainContent();
      }
    });
  } catch {}

  Promise.allSettled([
    Auth.checkActivationStatus(),
    queryBackgroundDownloadState(),
  ]).then((results) => {
    const status =
      results[0]?.status === "fulfilled" ? results[0].value : null;
    const backgroundState =
      results[1]?.status === "fulfilled" ? results[1].value : { inProgress: false };

    console.log("🔍 Checking activation status:", status);
    hasDownloadAccess = Boolean(status?.isActivated);
    hasActiveDownload = Boolean(backgroundState?.inProgress);
    downloadInProgress = hasActiveDownload;
    updateShellVisibility();

    if (hasDownloadAccess || hasActiveDownload) {
      showMainContent();
      return;
    }

    showStatus("Please sign in or purchase access to continue.", "info");
  }).catch((error) => {
    console.warn("Error checking activation status:", error);
    hasDownloadAccess = false;
    hasActiveDownload = false;
    downloadInProgress = false;
    updateShellVisibility();
    showStatus("Please sign in or purchase access to continue.", "info");
  });

  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes?.downloadDestinationMeta) {
        void refreshDestinationUI();
      }
      const activationChange = changes?.isActivated;
      if (!activationChange) return;

      hasDownloadAccess = Boolean(activationChange.newValue);
      updateShellVisibility();

      if (!hasDownloadAccess && !hasActiveDownload) {
        showStatus("Please sign in or purchase access to continue.", "info");
        updateDownloadActionAvailability();
        return;
      }

      if (hasDownloadAccess && !downloadInProgress && (currentVideoInfo || multipleVideos.length > 0)) {
        updateDownloadActionAvailability();
      }
    });
  } catch {}

  async function handleTerminalBackgroundEvent({ statusText, statusType, resetDelayMs }) {
    if (batchQueueInProgress) {
      return;
    }

    // Brief pause so background handleDownloadCompletion finishes updating/promoting queue items.
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (batchQueueInProgress) return;

    const backgroundState = await queryBackgroundDownloadState();
    if (backgroundState.inProgress) {
      hasActiveDownload = true;
      downloadInProgress = true;
      updateShellVisibility();
      updateDownloadActionAvailability();
      showStatus(formatBackgroundDownloadStatus(backgroundState), "loading");
      return;
    }

    downloadInProgress = false;
    hasActiveDownload = false;
    activeBatchSummary = null;
    lastDownloadId = null;
    updateShellVisibility();
    showStatus(statusText, statusType);
    updateDownloadActionAvailability();
    cancelBtn.disabled = true;
    try { getPlaylistBtn?.classList.remove("hidden"); } catch {}
    setTimeout(() => {
      if (downloadInProgress || batchQueueInProgress) return;
      if (hasDownloadAccess) {
        checkCurrentTabForVideo();
      } else {
        showStatus("Please sign in or purchase access to continue.", "info");
      }
    }, resetDelayMs);
  }

  // Listen for progress updates from background script
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log("📩 Popup received message:", message);

    switch (message.type) {
      case "DESTINATION_FOLDER_UPDATED":
        void refreshDestinationUI();
        break;
      case "DOWNLOAD_PROGRESS":
        // Progress is handled by the in-page Download Manager
        hasActiveDownload = true;
        downloadInProgress = true;
        updateShellVisibility();
        if (!batchQueueInProgress) {
          showStatus(
            activeBatchSummary || "Download in progress. Check the Downloads panel.",
            "loading"
          );
        }
        break;
      case "DOWNLOAD_COMPLETE":
        void handleTerminalBackgroundEvent({
          statusText: message.status || "Download completed!",
          statusType: "success",
          resetDelayMs: 1500,
        });
        break;
      case "DOWNLOAD_ERROR":
        void handleTerminalBackgroundEvent({
          statusText: message.error || "Download failed",
          statusType: "error",
          resetDelayMs: 3000,
        });
        break;
      case "DOWNLOAD_CANCELLED":
        console.log("✅ Download cancelled, resetting UI");
        void handleTerminalBackgroundEvent({
          statusText: "Download cancelled",
          statusType: "warning",
          resetDelayMs: 2000,
        });
        break;
    }
  });

  // Force re-scan for playlist and populate selection
  async function handleGetPlaylist() {
    if (downloadInProgress || batchQueueInProgress) return;
    showStatus("Scanning page for playlist...", "loading");
    try {
      const response = await chrome.runtime.sendMessage({ action: "findVimeoEmbed" });
      if (response && response.success) {
        if (response.multipleEmbeds && response.embeds) {
          multipleVideos = response.embeds;
          showVideoSelection(multipleVideos);
          showStatus(`Found ${multipleVideos.length} videos - select one or more to download`, "success");
        } else if (response.embedInfo) {
          multipleVideos = [];
          videoSelections.clear();
          embedDetected.classList.remove("hidden");
          showStatus("Embedded video detected. Processing...", "loading");
          try { await getVideoInfoForEmbed(response.embedInfo); } catch (_) {}
        } else {
          showStatus("No Vimeo embeds detected. Try again after the page finishes loading.", "info");
        }
      } else {
        showStatus("No Vimeo embeds detected.", "info");
      }
    } catch (e) {
      console.error("❌ Error in handleGetPlaylist:", e);
      showStatus("Error scanning for playlist", "error");
    }
  }

  try { getPlaylistBtn?.addEventListener("click", handleGetPlaylist); } catch {}
});
