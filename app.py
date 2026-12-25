"""Lokálny server: zobrazí aplikáciu, spúšťa sken tlačidlom a každý deň o 8:00.

Spustenie:  python app.py
"""
from __future__ import annotations

import json
import sys
import threading
import time
import urllib.request
import webbrowser
from datetime import datetime, timedelta
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

from renta import config, scan

WEB = Path(__file__).resolve().parent / "web"
TZ = ZoneInfo(config.TIMEZONE)


class Scanner:
    """Drží stav skenu; naraz beží najviac jeden."""

    def __init__(self):
        self.lock = threading.Lock()
        self.state = {"running": False, "done": 0, "total": 0, "text": "", "error": None}

    def start(self):
        with self.lock:
            if self.state["running"]:
                return False
            self.state = {"running": True, "done": 0, "total": 0, "text": "Začínam", "error": None}
        threading.Thread(target=self._work, daemon=True).start()
        return True

    def _work(self):
        error = None
        try:
            scan.run(lambda d, t, text: self.state.update(done=d, total=t, text=text))
        except Exception as exc:  # chybu ukážeme v aplikácii, server beží ďalej
            error = str(exc) or type(exc).__name__
            print(f"Sken zlyhal: {error}", file=sys.stderr)
        self.state.update(running=False, error=error)


def last_scan():
    try:
        return datetime.fromtimestamp(scan.OUT.stat().st_mtime, TZ)
    except FileNotFoundError:
        return None


def slot(now):
    """Posledný plánovaný čas skenu, ktorý už nastal."""
    at = now.replace(hour=config.SCAN_HOUR, minute=config.SCAN_MINUTE, second=0, microsecond=0)
    return at if at <= now else at - timedelta(days=1)


def is_due(now, last):
    return last is None or last < slot(now)


def schedule(scanner):
    """O 8:00 spustí sken; ak bol počítač vypnutý, dobehne ho po štarte."""
    tried = None
    while True:
        now = datetime.now(TZ)
        current = slot(now)
        if tried != current and is_due(now, last_scan()):
            tried = current
            scanner.start()
        time.sleep(20)


class Handler(SimpleHTTPRequestHandler):
    scanner: Scanner

    def _json(self, code, body):
        raw = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        if self.path.split("?")[0] == "/api/status":
            now = datetime.now(TZ)
            upcoming = slot(now) + timedelta(days=1)
            return self._json(200, {**self.scanner.state, "next": upcoming.isoformat()})
        return super().do_GET()

    def do_POST(self):
        # vlastná hlavička: cudzia stránka v prehliadači sken spustiť nemôže
        if self.path != "/api/scan" or self.headers.get("X-Renta") != "1":
            return self._json(404, {"error": "not found"})
        return self._json(202, {"started": self.scanner.start()})

    def log_message(self, *args):
        pass


def already_running(url):
    try:
        with urllib.request.urlopen(f"{url}/api/status", timeout=3) as r:
            return "next" in json.load(r)
    except (OSError, ValueError):
        return False


def main():
    Handler.scanner = Scanner()
    url = f"http://localhost:{config.PORT}"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", config.PORT), partial(Handler, directory=str(WEB)))
    except OSError:
        if not already_running(url):
            sys.exit(f"Port {config.PORT} používa iný program. Zmeň PORT v renta/config.py.")
        print(f"Renta už beží na {url}")
        if "--no-browser" not in sys.argv:
            webbrowser.open(url)
        return
    threading.Thread(target=schedule, args=(Handler.scanner,), daemon=True).start()
    print(f"Renta beží na {url}  (ukončíš cez Ctrl+C)")
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
