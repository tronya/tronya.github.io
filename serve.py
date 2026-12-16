#!/usr/bin/env python3
"""Local dev server for the whole site, configured from .env.

Serves the repo root like `python3 -m http.server`, plus:
  /config.js             built on the fly from .env (see scripts/site_config.py)
  /sitemap.xml           built on the fly like the deploy does (scripts/sitemap.py)
  /planner/calendar.ics  your calendar, downloaded here because Google blocks a
                         web page from fetching it directly (CORS)

Calendar addresses are entered on the page and kept in that browser (localStorage);
the page passes one as ?src=... and this server downloads it. Nothing is stored here.

    cp .env.example .env    # fill in your values once
    python3 serve.py        # then open http://localhost:5180/
"""
import http.server
import os
import sys
import threading
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "scripts"))
import site_config  # noqa: E402
import sitemap  # noqa: E402

ROOT = os.path.dirname(os.path.abspath(__file__))
CACHE_SECONDS = 300          # how often a calendar is downloaded again
CACHE_KEEP_SECONDS = 86_400  # a copy older than this is dropped (it only covered failed downloads)
CACHE_MAX_ENTRIES = 8
CACHE_MAX_BYTES = 50_000_000
MAX_CALENDAR_BYTES = 20_000_000


class CalendarCache:
    """Last good copy of each calendar, bounded by count, total size and age (least recently used goes first)."""

    def __init__(self, max_entries=CACHE_MAX_ENTRIES, max_bytes=CACHE_MAX_BYTES, keep_seconds=CACHE_KEEP_SECONDS):
        self.max_entries, self.max_bytes, self.keep_seconds = max_entries, max_bytes, keep_seconds
        self._items = {}  # url -> (fetched_at, body); dict order = least recently used first
        self._bytes = 0
        self._lock = threading.Lock()

    def get(self, url, now=None):
        now = time.time() if now is None else now
        with self._lock:
            self._drop_old(now)
            item = self._items.pop(url, None)
            if item is None:
                return 0.0, b""
            self._items[url] = item  # now the most recently used
            return item

    def put(self, url, body, now=None):
        now = time.time() if now is None else now
        with self._lock:
            old = self._items.pop(url, None)
            if old:
                self._bytes -= len(old[1])
            if len(body) <= self.max_bytes:
                self._items[url] = (now, body)
                self._bytes += len(body)
            self._drop_old(now)
            while self._items and (len(self._items) > self.max_entries or self._bytes > self.max_bytes):
                self._remove(next(iter(self._items)))

    def __len__(self):
        return len(self._items)

    @property
    def size(self):
        return self._bytes

    def _drop_old(self, now):
        for url in [u for u, (at, _) in self._items.items() if now - at > self.keep_seconds]:
            self._remove(url)

    def _remove(self, url):
        self._bytes -= len(self._items.pop(url)[1])


_cache = CalendarCache()

LOCAL_HOSTS = {"localhost", "127.0.0.1", "[::1]"}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    # Only answer requests addressed to this machine: a web page on another site could otherwise point its own
    # domain at 127.0.0.1 (DNS rebinding) and read what this server returns.
    def _host_ok(self):
        host = (self.headers.get("Host") or "").strip().lower()
        name = host.rsplit(":", 1)[0] if not host.endswith("]") else host
        if name in LOCAL_HOSTS:
            return True
        super().send_error(403, "Only localhost")
        return False

    def do_HEAD(self):
        if self._host_ok():
            super().do_HEAD()

    def do_GET(self):
        if not self._host_ok():
            return
        path = self.path.split("?")[0]
        if path == "/config.js":
            body = site_config.config_js().encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/sitemap.xml":
            body = sitemap.sitemap().encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/xml; charset=utf-8")
            self.end_headers()
            self.wfile.write(body)
            return
        if path != "/planner/calendar.ics":
            return super().do_GET()
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        src = (query.get("src") or [""])[0].strip()
        if src and not src.startswith("https://"):
            self.send_error(400, "Only https calendar addresses")
            return
        url = src
        if not url:
            self.send_error(400, "No calendar address (?src=...)")
            return
        at, body = _cache.get(url)
        try:
            if time.time() - at > CACHE_SECONDS:
                req = urllib.request.Request(url, headers={"User-Agent": "planner-local"})
                with urllib.request.urlopen(req, timeout=20) as r:
                    body = r.read(MAX_CALENDAR_BYTES)
                _cache.put(url, body)
        except Exception as e:  # keep serving the last good copy
            if not body:
                self.send_error(502, f"Could not download the calendar: {e.__class__.__name__}")
                return
        if b"BEGIN:VCALENDAR" not in body[:2000]:
            self.send_error(502, "That address did not return a calendar")
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/calendar; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    # Like GitHub Pages: a missing page shows the site's 404.html.
    def send_error(self, code, message=None, explain=None):
        page = os.path.join(ROOT, "404.html")
        if code != 404 or self.command != "GET" or not os.path.exists(page):
            return super().send_error(code, message, explain)
        body = open(page, "rb").read()
        self.send_response(404)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(body)

    # Local dev: make the browser check every file again, so a changed page shows on a normal reload.
    def send_header(self, key, value):
        if key.lower() == "cache-control":
            self._cache_set = True
        super().send_header(key, value)

    def end_headers(self):
        if not getattr(self, "_cache_set", False):
            super().send_header("Cache-Control", "no-cache")
        self._cache_set = False
        super().end_headers()

    def log_message(self, fmt, *args):  # never print the private calendar address
        if "calendar.ics" not in str(getattr(self, "path", "")):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    site_config.load_env()
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(site_config.get("PORT") or 5180)
    missing = [k for k in site_config.PUBLIC if not site_config.get(k)]
    if missing:
        print("Not set in .env: " + ", ".join(missing))
    print(f"Site: http://localhost:{port}/")
    http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
