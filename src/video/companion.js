/* Twilight — link to the native companion (companion/twilight_companion.py, yt-dlp).
 * Used for YouTube and every site yt-dlp supports. The port closes after 30 s idle so the
 * companion process does not stay alive for nothing. */
(function (g) {
  "use strict";
  if (g.TwilightCompanion) return;

  const HOST = "com.twilight.companion";
  const IDLE_MS = 30000;

  let port = null;
  let idleTimer = 0;
  let status = { state: "unknown" };
  const jobs = new Map(); // job id -> event callback
  let pingWaiters = [];
  const FINAL = new Set(["probe", "done", "error", "saved", "opened"]);
  let seq = 0;

  function armIdle() {
    clearTimeout(idleTimer);
    if (jobs.size === 0 && port) {
      idleTimer = setTimeout(() => {
        if (jobs.size === 0 && port) {
          port.disconnect();
          port = null;
        }
      }, IDLE_MS);
    }
  }

  function settlePings() {
    const w = pingWaiters;
    pingWaiters = [];
    w.forEach((fn) => fn(status));
  }

  function connect() {
    if (port) return port;
    try {
      port = chrome.runtime.connectNative(HOST);
    } catch (e) {
      status = { state: "missing", error: String(e.message || e) };
      return null;
    }
    port.onMessage.addListener((m) => {
      if (!m) return;
      if (m.type === "pong") {
        status = { state: "ok", ...m };
        settlePings();
      }
      const cb = m.id !== undefined && jobs.get(m.id);
      if (cb) {
        cb(m);
        if (FINAL.has(m.type)) {
          jobs.delete(m.id);
          armIdle();
        }
      }
    });
    port.onDisconnect.addListener(() => {
      const err = (chrome.runtime.lastError && chrome.runtime.lastError.message) || "";
      port = null;
      if (err) {
        status = { state: /not found|not registered|specified native messaging host|no such native application/i.test(err) ? "missing" : "error", error: err };
      }
      for (const cb of jobs.values()) cb({ type: "error", error: status.state === "missing" ? "Compagnon non installé" : "Compagnon arrêté", missing: status.state === "missing" });
      jobs.clear();
      settlePings();
    });
    return port;
  }

  function ping() {
    return new Promise((resolve) => {
      const p = connect();
      if (!p) return resolve(status);
      pingWaiters.push(resolve);
      p.postMessage({ cmd: "ping" });
      setTimeout(() => {
        if (pingWaiters.includes(resolve)) {
          pingWaiters = pingWaiters.filter((f) => f !== resolve);
          resolve(status);
        }
      }, 4000);
      armIdle();
    });
  }

  function call(cmd, payload, onEvent) {
    const p = connect();
    if (!p) {
      onEvent({ type: "error", error: "Compagnon non installé", missing: true });
      return;
    }
    clearTimeout(idleTimer);
    jobs.set(payload.id, onEvent);
    p.postMessage({ cmd, ...payload });
  }

  function fire(cmd, payload = {}) {
    const p = connect();
    if (p) {
      p.postMessage({ cmd, ...payload });
      armIdle();
    }
  }

  /* Probes start automatically on video pages and embeds: at most 2 extractions at once. */
  const MAX_PROBES = 2;
  const PROBE_TIMEOUT = 90000;
  let probing = 0;
  const probeQueue = [];
  function probe(id, url, cb) {
    probeQueue.push([id, url, cb]);
    pumpProbes();
  }
  function pumpProbes() {
    while (probing < MAX_PROBES && probeQueue.length) {
      const [id, url, cb] = probeQueue.shift();
      probing++;
      let done = false;
      const finish = () => {
        done = true;
        clearTimeout(timer);
        probing--;
        setTimeout(pumpProbes, 0);
      };
      // A hung yt-dlp must not hold a slot forever (the queue would stop for good).
      const timer = setTimeout(() => {
        if (done) return;
        finish();
        jobs.delete(id);
        fire("cancel", { id });
        cb({ type: "error", error: "Délai d'analyse dépassé" });
      }, PROBE_TIMEOUT);
      call("probe", { id, url }, (m) => {
        if (done) return;
        if (FINAL.has(m.type)) finish();
        cb(m);
      });
    }
  }

  /** One request, one final answer (or null on error / timeout). */
  function request(cmd, payload, timeoutMs) {
    return new Promise((resolve) => {
      const id = `r${++seq}`;
      const timer = setTimeout(() => {
        jobs.delete(id);
        armIdle();
        resolve(null);
      }, timeoutMs);
      call(cmd, { id, ...payload }, (m) => {
        clearTimeout(timer);
        resolve(m.type === "error" ? null : m);
      });
    });
  }

  g.TwilightCompanion = {
    ping,
    probe,
    /** Write report files into Documents/Twilight/<name>/. files: [{ name, data (base64) }]. */
    saveReport: (name, files) => request("save_report", { name, files }, 8000),
    openReports: () => request("open_reports", {}, 4000).then((m) => !!m),
    download: (id, url, height, cb) => call("download", { id, url, height }, cb),
    cancel: (id) => fire("cancel", { id }),
    reveal: (path) => fire("reveal", { path }),
    update: () => fire("update"),
    get status() {
      return status;
    },
  };
})(globalThis);
