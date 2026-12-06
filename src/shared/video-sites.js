/* Twilight — video pages handled by the companion (yt-dlp): canonical URLs.
 * Shared by the content script (detect.js) and the background (bg.js). */
(function (g) {
  "use strict";
  if (g.TwilightVideoSites) return;

  /* Pages handled by the companion (yt-dlp). Each rule returns a canonical video URL. */
  const SITE_RULES = [
    [/^https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/watch\?(?:.*&)?v=([\w-]{11})/, (m) => `https://www.youtube.com/watch?v=${m[1]}`],
    [/^https?:\/\/(?:www\.|m\.)?youtube\.com\/(?:shorts|live|embed|v)\/([\w-]{11})/, (m) => `https://www.youtube.com/watch?v=${m[1]}`],
    [/^https?:\/\/(?:www\.)?youtube-nocookie\.com\/embed\/([\w-]{11})/, (m) => `https://www.youtube.com/watch?v=${m[1]}`],
    [/^https?:\/\/youtu\.be\/([\w-]{11})/, (m) => `https://www.youtube.com/watch?v=${m[1]}`],
    [/^https?:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d+)/, (m) => `https://vimeo.com/${m[1]}`],
    [/^https?:\/\/(?:www\.)?dailymotion\.com\/(?:embed\/)?video\/([a-z0-9]+)/i, (m) => `https://www.dailymotion.com/video/${m[1]}`],
    [/^https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[^/]+\/status\/(\d+)/, (m) => `https://x.com/i/status/${m[1]}`],
    [/^https?:\/\/(?:www\.)?tiktok\.com\/@[^/]+\/video\/(\d+)/, (m) => m[0]],
    [/^https?:\/\/(?:www\.)?instagram\.com\/(?:p|reels?|tv)\/([\w-]+)/, (m) => `https://www.instagram.com/p/${m[1]}/`],
    [/^https?:\/\/(?:www\.)?twitch\.tv\/videos\/(\d+)/, (m) => `https://www.twitch.tv/videos/${m[1]}`],
    [/^https?:\/\/clips\.twitch\.tv\/([\w-]+)/, (m) => m[0]],
    [/^https?:\/\/(?:www\.|old\.)?reddit\.com\/r\/[^/]+\/comments\/\w+/, (m) => m[0]],
    [/^https?:\/\/(?:www\.)?facebook\.com\/(?:[^/]+\/videos\/|watch\/?\?v=|reel\/)\d+/, (m) => m[0]],
    [/^https?:\/\/(?:www\.)?bilibili\.com\/video\/\w+/, (m) => m[0]],
    [/^https?:\/\/(?:www\.)?rumble\.com\/v\w+/, (m) => m[0]],
    [/^https?:\/\/(?:www\.)?soundcloud\.com\/[^/]+\/[^/?#]+/, (m) => m[0]],
  ];

  function siteUrl(url) {
    for (const [re, fn] of SITE_RULES) {
      const m = re.exec(url || "");
      if (m) return fn(m);
    }
    return null;
  }

  /** YouTube video id of a URL, or null. */
  function youtubeId(url) {
    const m = /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})$/.exec(siteUrl(url) || "");
    return m ? m[1] : null;
  }

  /** Thumbnail known without asking yt-dlp (YouTube only). */
  function quickThumb(url) {
    const id = youtubeId(url);
    return id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : "";
  }

  g.TwilightVideoSites = { siteUrl, youtubeId, quickThumb };
})(globalThis);
