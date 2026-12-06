"""Twilight companion: native messaging host that downloads videos with yt-dlp + ffmpeg.

Protocol (browser native messaging): each message is a 4-byte little-endian length
followed by UTF-8 JSON, on stdin (requests) and stdout (replies / events).

Requests  {cmd: "ping"}
          {cmd: "probe", id, url}
          {cmd: "download", id, url, height?}
          {cmd: "cancel", id}
          {cmd: "update"}
          {cmd: "reveal", path}
Events    {type: "pong" | "probe" | "progress" | "done" | "error" | "updated", ...}
"""

import json
import os
import struct
import subprocess
import sys
import threading
import time

# Chromium browsers start native hosts with SSLKEYLOGFILE pointing to a file the host cannot
# open (\\?\Volume{...}\virtual_file.log): Python's ssl then fails every HTTPS request, which
# yt-dlp reports as "Unable to handle request: Unsupported url scheme: https".
os.environ.pop("SSLKEYLOGFILE", None)

VERSION = "1.0.0"
_out_lock = threading.Lock()
_cancelled = set()


# ---------------------------------------------------------------- protocol

def read_message():
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        return None
    size = struct.unpack("<I", raw)[0]
    return json.loads(sys.stdin.buffer.read(size).decode("utf-8"))


def send(obj):
    data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    with _out_lock:
        sys.stdout.buffer.write(struct.pack("<I", len(data)) + data)
        sys.stdout.buffer.flush()


# ---------------------------------------------------------------- helpers

def downloads_dir():
    """Real Downloads folder (it can be moved on Windows). TWILIGHT_DOWNLOAD_DIR overrides it (tests)."""
    if os.environ.get("TWILIGHT_DOWNLOAD_DIR"):
        return os.environ["TWILIGHT_DOWNLOAD_DIR"]
    if os.name == "nt":
        try:
            import winreg

            key = winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
            )
            value, _ = winreg.QueryValueEx(key, "{374DE290-123F-4565-9164-39C4925E467B}")
            return os.path.expandvars(value)
        except OSError:
            pass
    return os.path.join(os.path.expanduser("~"), "Downloads")


def has_ffmpeg():
    try:
        subprocess.run(["ffmpeg", "-version"], capture_output=True, check=True,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return True
    except (OSError, subprocess.CalledProcessError):
        return False


class _QuietLogger:
    def debug(self, msg):
        pass

    def info(self, msg):
        pass

    def warning(self, msg):
        pass

    def error(self, msg):
        pass


def _ydl(opts=None):
    import yt_dlp

    base = {"quiet": True, "no_warnings": True, "noprogress": True, "logger": _QuietLogger()}
    base.update(opts or {})
    return yt_dlp.YoutubeDL(base)


# ---------------------------------------------------------------- commands

def cmd_ping(_msg):
    try:
        import yt_dlp

        ytv = yt_dlp.version.__version__
    except ImportError:
        ytv = None
    send({"type": "pong", "version": VERSION, "ytdlp": ytv, "ffmpeg": has_ffmpeg(), "downloads": downloads_dir()})


def cmd_probe(msg):
    try:
        with _ydl({"skip_download": True, "noplaylist": True}) as ydl:
            info = ydl.extract_info(msg["url"], download=False)
        if info.get("_type") == "playlist" and info.get("entries"):
            info = next(e for e in info["entries"] if e)
        heights = sorted(
            {f.get("height") for f in info.get("formats") or [] if f.get("height") and f.get("vcodec") != "none"},
            reverse=True,
        )
        send({
            "type": "probe",
            "id": msg["id"],
            "title": info.get("title") or "",
            "duration": info.get("duration") or 0,
            "thumbnail": info.get("thumbnail") or "",
            "extractor": info.get("extractor_key") or info.get("extractor") or "",
            "heights": heights,
            "live": bool(info.get("is_live")),
            "url": info.get("webpage_url") or msg["url"],
        })
    except Exception as e:  # noqa: BLE001 - report every failure to the extension
        send({"type": "error", "id": msg["id"], "stage": "probe", "error": _clean(e)})


def cmd_download(msg):
    job = msg["id"]
    height = int(msg.get("height") or 0)
    last = [0.0]

    def hook(d):
        if job in _cancelled:
            raise RuntimeError("Annulé")
        if d.get("status") == "downloading":
            now = time.time()
            if now - last[0] < 0.4:
                return
            last[0] = now
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            done = d.get("downloaded_bytes") or 0
            send({
                "type": "progress",
                "id": job,
                "p": (done / total) if total else 0,
                "speed": d.get("speed") or 0,
                "eta": d.get("eta") or 0,
                "part": os.path.basename(d.get("filename") or ""),
            })

    fmt = f"bv*[height<={height}]+ba/b[height<={height}]/bv*+ba/b" if height else "bv*+ba/b"
    sort = [f"res:{height}"] if height else []
    opts = {
        "format": fmt,
        # Highest resolution first, then the most compatible codecs for an MP4 file.
        "format_sort": sort + ["vcodec:h264", "acodec:aac"],
        "merge_output_format": "mp4",
        "outtmpl": os.path.join(downloads_dir(), "%(title).150B [%(id)s].%(ext)s"),
        "noplaylist": True,
        "progress_hooks": [hook],
        "windowsfilenames": True,
        "overwrites": False,
    }
    try:
        with _ydl(opts) as ydl:
            info = ydl.extract_info(msg["url"], download=True)
            path = info.get("requested_downloads", [{}])[0].get("filepath") or ydl.prepare_filename(info)
        send({"type": "done", "id": job, "file": path})
    except Exception as e:  # noqa: BLE001
        send({"type": "error", "id": job, "stage": "download", "error": _clean(e)})
    finally:
        _cancelled.discard(job)


def cmd_cancel(msg):
    _cancelled.add(msg["id"])


def cmd_update(_msg):
    try:
        r = subprocess.run(
            [sys.executable, "-m", "pip", "install", "-U", "yt-dlp"],
            capture_output=True, text=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        ok = r.returncode == 0
        send({"type": "updated", "ok": ok, "log": (r.stdout or r.stderr)[-400:]})
    except OSError as e:
        send({"type": "updated", "ok": False, "log": str(e)})


def cmd_reveal(msg):
    path = msg.get("path") or ""
    if os.name == "nt" and os.path.exists(path):
        subprocess.Popen(["explorer", "/select,", path])


def documents_dir():
    """Real Documents folder (it can be moved on Windows, e.g. to OneDrive)."""
    if os.name == "nt":
        try:
            import winreg

            key = winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
            )
            value, _ = winreg.QueryValueEx(key, "Personal")
            return os.path.expandvars(value)
        except OSError:
            pass
    return os.path.join(os.path.expanduser("~"), "Documents")


def reports_dir():
    return os.environ.get("TWILIGHT_REPORT_DIR") or os.path.join(documents_dir(), "Twilight")


REPORT_FILES = {"rapport.md", "capture.jpg"}


def cmd_save_report(msg):
    """Site report from the extension: Documents/Twilight/<host>_<date>/{rapport.md, capture.jpg}."""
    import base64
    import re

    jid = msg.get("id")
    name = re.sub(r"[^\w.\-]", "_", str(msg.get("name") or "rapport"))[:120].strip(".") or "rapport"
    folder = os.path.join(reports_dir(), name)
    try:
        os.makedirs(folder, exist_ok=True)
        for f in msg.get("files") or []:
            fname = str(f.get("name") or "")
            if fname not in REPORT_FILES:  # fixed names only: no path taken from the message
                continue
            with open(os.path.join(folder, fname), "wb") as fh:
                fh.write(base64.b64decode(f.get("data") or ""))
        send({"type": "saved", "id": jid, "path": folder})
    except (OSError, ValueError) as e:
        send({"type": "error", "id": jid, "error": str(e)[:200]})


def cmd_open_reports(msg):
    folder = reports_dir()
    try:
        os.makedirs(folder, exist_ok=True)
        if os.name == "nt":
            os.startfile(folder)  # our own folder
        send({"type": "opened", "id": msg.get("id"), "path": folder})
    except OSError as e:
        send({"type": "error", "id": msg.get("id"), "error": str(e)[:200]})


def _clean(e):
    text = str(e)
    for prefix in ("ERROR: ", "[youtube] ", "[generic] "):
        text = text.replace(prefix, "")
    return text.strip()[:300]


COMMANDS = {
    "ping": cmd_ping,
    "save_report": cmd_save_report,
    "open_reports": cmd_open_reports,
    "probe": cmd_probe,
    "download": cmd_download,
    "cancel": cmd_cancel,
    "update": cmd_update,
    "reveal": cmd_reveal,
}
THREADED = {"probe", "download", "update"}


def main():
    while True:
        msg = read_message()
        if msg is None:
            break
        fn = COMMANDS.get(msg.get("cmd"))
        if not fn:
            send({"type": "error", "id": msg.get("id"), "error": f"unknown command {msg.get('cmd')!r}"})
            continue
        if msg.get("cmd") in THREADED:
            threading.Thread(target=fn, args=(msg,), daemon=True).start()
        else:
            fn(msg)


if __name__ == "__main__":
    main()
