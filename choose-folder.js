(() => {
  const currentFolder = document.getElementById("currentFolder");
  const chooseBtn = document.getElementById("chooseBtn");
  const resetBtn = document.getElementById("resetBtn");
  const status = document.getElementById("status");

  function setStatus(text, kind = "") {
    status.textContent = text;
    status.className = kind;
  }

  async function refresh() {
    const name = await VDSaveFolder.getFolderName();
    currentFolder.textContent = name || "Ask every time";
    resetBtn.disabled = !name;
  }

  function closeSoon() {
    setTimeout(() => window.close(), 900);
  }

  chooseBtn.addEventListener("click", async () => {
    if (typeof window.showDirectoryPicker !== "function") {
      setStatus("This version of Chrome does not support choosing a folder.", "error");
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ id: "vd-downloads", mode: "readwrite", startIn: "downloads" });
      const state = await handle.requestPermission({ mode: "readwrite" });
      if (state !== "granted") {
        setStatus("Write access to the folder was not granted.", "error");
        return;
      }
      await VDSaveFolder.setHandle(handle);
      await refresh();
      setStatus(`Downloads will be saved to "${handle.name}".`, "success");
      closeSoon();
    } catch (error) {
      if (error?.name === "AbortError") return;
      setStatus(`Could not use this folder: ${error?.message || error}`, "error");
    }
  });

  resetBtn.addEventListener("click", async () => {
    await VDSaveFolder.clearHandle();
    await refresh();
    setStatus("Chrome will ask where to save each file.", "success");
    closeSoon();
  });

  refresh();
})();
