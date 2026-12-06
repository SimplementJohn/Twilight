/* Twilight — HLS downloader. Runs in a DOM context (Chrome offscreen document, Firefox
 * background page). Parses .m3u8, fetches segments in parallel, decrypts AES-128,
 * and produces an MP4: fMP4 segments are concatenated, MPEG-TS goes through mux.js.
 * DRM (SAMPLE-AES, Widevine/FairPlay key formats) is refused. */
(function (g) {
  "use strict";
  if (g.TwilightHLS) return;

  const CONCURRENCY = 6;
  const RETRIES = 3;

  const abs = (u, base) => new URL(u, base).href;

  function parseAttrs(line) {
    const out = {};
    const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
    let m;
    while ((m = re.exec(line))) out[m[1]] = m[2].replace(/^"|"$/g, "");
    return out;
  }

  const isMaster = (text) => /#EXT-X-STREAM-INF/i.test(text);

  /** Variants sorted best first, plus audio renditions by group id. */
  function parseMaster(text, base) {
    const lines = text.split(/\r?\n/);
    const variants = [];
    const audio = {};
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith("#EXT-X-MEDIA:")) {
        const a = parseAttrs(line.slice(13));
        if (a.TYPE === "AUDIO" && a.URI) {
          const group = (audio[a["GROUP-ID"]] = audio[a["GROUP-ID"]] || []);
          group.push({ url: abs(a.URI, base), name: a.NAME, def: a.DEFAULT === "YES" });
        }
      } else if (line.startsWith("#EXT-X-STREAM-INF:")) {
        const a = parseAttrs(line.slice(18));
        let j = i + 1;
        while (j < lines.length && (!lines[j].trim() || lines[j].trim().startsWith("#"))) j++;
        if (j >= lines.length) break;
        const res = a.RESOLUTION || "";
        variants.push({
          url: abs(lines[j].trim(), base),
          bandwidth: +a.BANDWIDTH || +a["AVERAGE-BANDWIDTH"] || 0,
          resolution: res,
          height: +(res.split("x")[1] || 0),
          audioGroup: a.AUDIO || null,
        });
        i = j;
      }
    }
    variants.sort((x, y) => y.height - x.height || y.bandwidth - x.bandwidth);
    return { variants, audio };
  }

  function parseMedia(text, base) {
    const lines = text.split(/\r?\n/);
    const segments = [];
    let seq = 0, duration = 0, key = null, map = null, drm = false, range = null, lastEnd = {};
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) seq = parseInt(line.slice(22), 10) || 0;
      else if (line.startsWith("#EXTINF:")) duration = parseFloat(line.slice(8)) || 0;
      else if (line.startsWith("#EXT-X-BYTERANGE:")) range = line.slice(17);
      else if (line.startsWith("#EXT-X-KEY:")) {
        const a = parseAttrs(line.slice(11));
        const format = (a.KEYFORMAT || "identity").toLowerCase();
        if (a.METHOD === "NONE") key = null;
        else if (a.METHOD === "AES-128" && format === "identity") key = { uri: abs(a.URI, base), iv: a.IV || null };
        else drm = true;
      } else if (line.startsWith("#EXT-X-MAP:")) {
        const a = parseAttrs(line.slice(11));
        map = { url: abs(a.URI, base), range: a.BYTERANGE ? toRange(a.BYTERANGE, 0) : null };
      } else if (!line.startsWith("#")) {
        const url = abs(line, base);
        let r = null;
        if (range) {
          r = toRange(range, lastEnd[url] || 0);
          lastEnd[url] = r[1] + 1;
          range = null;
        }
        segments.push({ url, duration, key, seq: seq++, range: r });
        duration = 0;
      }
    }
    return { segments, map, drm, live: !/#EXT-X-ENDLIST/.test(text) };
  }

  /** "len@offset" -> [start, end] inclusive. */
  function toRange(spec, prevEnd) {
    const [len, off] = spec.split("@");
    const start = off !== undefined ? +off : prevEnd;
    return [start, start + +len - 1];
  }

  async function fetchBuf(url, range, signal) {
    let err;
    for (let attempt = 0; attempt < RETRIES; attempt++) {
      try {
        const headers = range ? { Range: `bytes=${range[0]}-${range[1]}` } : undefined;
        const res = await fetch(url, { headers, credentials: "include", signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.arrayBuffer();
      } catch (e) {
        if (signal && signal.aborted) throw e;
        err = e;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
    throw err;
  }

  async function fetchText(url, signal) {
    return new TextDecoder().decode(await fetchBuf(url, null, signal));
  }

  const keyCache = new Map();
  async function decrypt(buf, key, seq, signal) {
    if (!keyCache.has(key.uri)) {
      keyCache.set(
        key.uri,
        fetchBuf(key.uri, null, signal)
          .then((raw) => crypto.subtle.importKey("raw", raw, "AES-CBC", false, ["decrypt"]))
          .catch((e) => {
            keyCache.delete(key.uri); // retry on the next download
            throw e;
          })
      );
    }
    const cryptoKey = await keyCache.get(key.uri);
    const iv = new Uint8Array(16);
    if (key.iv) {
      const hex = key.iv.replace(/^0x/i, "").padStart(32, "0");
      for (let i = 0; i < 16; i++) iv[i] = parseInt(hex.substr(i * 2, 2), 16);
    } else {
      new DataView(iv.buffer).setUint32(12, seq);
    }
    return crypto.subtle.decrypt({ name: "AES-CBC", iv }, cryptoKey, buf);
  }

  const isTs = (u8) => u8.length > 376 && u8[0] === 0x47 && u8[188] === 0x47;

  /**
   * Download one media playlist into a Blob. Segments are fetched in parallel but consumed
   * in order, so memory holds only the output plus a small window.
   */
  async function downloadMedia(url, { signal, onProgress, mime = "video/mp4" }) {
    const media = parseMedia(await fetchText(url, signal), url);
    if (media.drm) throw new Error("DRM");
    if (!media.segments.length) throw new Error("Playlist vide");

    const parts = [];
    let transmuxer = null;
    let initDone = false;
    let mode = null; // "ts" | "raw"

    if (media.map) parts.push(await fetchBuf(media.map.url, media.map.range, signal));

    const total = media.segments.length;
    const results = new Array(total);
    let next = 0, cursor = 0, done = 0;

    const consume = () => {
      while (cursor < total && results[cursor]) {
        const u8 = new Uint8Array(results[cursor]);
        results[cursor] = true; // release the buffer
        if (!mode) mode = isTs(u8) && typeof muxjs !== "undefined" ? "ts" : "raw";
        if (mode === "ts") {
          if (!transmuxer) {
            transmuxer = new muxjs.mp4.Transmuxer({ keepOriginalTimestamps: false });
            transmuxer.on("data", (seg) => {
              if (!initDone) {
                parts.push(seg.initSegment);
                initDone = true;
              }
              parts.push(seg.data);
            });
          }
          transmuxer.push(u8);
          transmuxer.flush();
        } else {
          parts.push(u8);
        }
        cursor++;
      }
    };

    async function worker() {
      while (next < total) {
        const i = next++;
        const s = media.segments[i];
        let buf = await fetchBuf(s.url, s.range, signal);
        if (s.key) buf = await decrypt(buf, s.key, s.seq, signal);
        results[i] = buf;
        done++;
        if (onProgress) onProgress(done / total);
        consume();
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, worker));
    consume();

    return {
      blob: new Blob(parts, { type: mode === "ts" || media.map || mime === "video/mp4" ? "video/mp4" : mime }),
      ext: mode === "raw" && !media.map ? guessExt(media.segments[0].url) : "mp4",
      live: media.live,
    };
  }

  function guessExt(url) {
    const m = /\.(mp4|m4s|m4v|webm|ts|aac|mp3)(\?|$)/i.exec(url);
    if (!m) return "mp4";
    const e = m[1].toLowerCase();
    return e === "m4s" || e === "m4v" ? "mp4" : e;
  }

  /** Describe a playlist: variants for a master, a single entry otherwise. */
  async function probe(url, signal) {
    const text = await fetchText(url, signal);
    if (!isMaster(text)) {
      const m = parseMedia(text, url);
      return {
        variants: [{ url, resolution: "", height: 0, bandwidth: 0 }],
        drm: m.drm,
        duration: m.segments.reduce((s, x) => s + x.duration, 0),
      };
    }
    const { variants, audio } = parseMaster(text, url);
    return { variants, audio, drm: false };
  }

  /**
   * Download a playlist (master or media). Returns a list of files: the video, plus a separate
   * audio track when the stream keeps audio in its own rendition.
   */
  async function download(url, { signal, onProgress, variant = 0 } = {}) {
    const text = await fetchText(url, signal);
    if (!isMaster(text)) return [await downloadMedia(url, { signal, onProgress })];

    const { variants, audio } = parseMaster(text, url);
    const v = variants[Math.min(variant, variants.length - 1)];
    if (!v) throw new Error("Aucune qualité trouvée");
    const group = v.audioGroup && audio[v.audioGroup];
    const track = group && (group.find((a) => a.def) || group[0]);

    if (!track) return [await downloadMedia(v.url, { signal, onProgress })];

    const out = [];
    out.push(await downloadMedia(v.url, { signal, onProgress: (p) => onProgress && onProgress(p * 0.85) }));
    const a = await downloadMedia(track.url, { signal, onProgress: (p) => onProgress && onProgress(0.85 + p * 0.15), mime: "audio/mp4" });
    a.suffix = " (audio)";
    if (a.ext === "mp4") a.ext = "m4a";
    out.push(a);
    return out;
  }

  g.TwilightHLS = { probe, download, parseMaster, parseMedia };
})(globalThis);
