/* Twilight — Chrome offscreen document: runs HLS downloads (needs a DOM for blob URLs). */
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.target !== "offscreen") return false;

  if (msg.type === "tv-hls") {
    let last = 0;
    // Keep the service worker awake on slow streams (it sleeps after ~30 s without events).
    const beat = setInterval(() => chrome.runtime.sendMessage({ type: "tv-progress", job: msg.job, p: last }).catch(() => {}), 20000);
    TwilightHLS.download(msg.url, {
      variant: msg.variant || 0,
      onProgress: (p) => {
        if (p - last < 0.01 && p < 1) return; // throttle messages
        last = p;
        chrome.runtime.sendMessage({ type: "tv-progress", job: msg.job, p }).catch(() => {});
      },
    })
      .then((files) => {
        const out = files.map((f) => ({ url: URL.createObjectURL(f.blob), ext: f.ext, suffix: f.suffix || "" }));
        chrome.runtime.sendMessage({ type: "tv-hls-done", job: msg.job, files: out }).catch(() => {});
      })
      .catch((e) => {
        chrome.runtime.sendMessage({ type: "tv-hls-done", job: msg.job, error: String((e && e.message) || e) }).catch(() => {});
      })
      .finally(() => clearInterval(beat));
  } else if (msg.type === "tv-revoke") {
    URL.revokeObjectURL(msg.url);
  }
  return false;
});
