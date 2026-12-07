/* Twilight — toggle Picture-in-Picture. Injected on demand with chrome.scripting.executeScript
 * (popup button, Alt+Shift+P) so the request carries the user's gesture. Result: "ok" | "exit" |
 * "none" | "denied" | "unsupported". */
(async () => {
  if (!document.pictureInPictureEnabled) return "unsupported";
  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
    return "exit";
  }
  const vids = [...document.querySelectorAll("video")].filter((v) => v.readyState > 0 && v.offsetWidth > 0 && v.offsetHeight > 0);
  if (!vids.length) return "none";
  const score = (v) => (v.paused ? 0 : 1e9) + v.offsetWidth * v.offsetHeight; // playing first, then biggest
  vids.sort((a, b) => score(b) - score(a));
  const v = vids[0];
  v.disablePictureInPicture = false;
  v.removeAttribute("disablepictureinpicture");
  try {
    await v.requestPictureInPicture();
    return "ok";
  } catch (e) {
    return "denied";
  }
})();
