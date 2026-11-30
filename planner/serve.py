#!/usr/bin/env python3
"""Local dev server for the planner that also shows your real calendar.

Serves the site root like `python3 -m http.server`, and answers
/planner/calendar.ics by downloading your calendar's secret iCal address,
because Google blocks a web page from fetching it directly (CORS).

The address normally comes from the page itself (?src=..., saved in the
browser's localStorage when you press Connect). It can also be set here, in
planner/.ics-url (gitignored) or the ICS_URL environment variable. Never commit
the address: anyone with it can read your whole calendar.

    python3 planner/serve.py 5182      # then open http://localhost:5182/planner/
"""
import http.server
import os
import sys
import time
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CACHE_SECONDS = 300
_cache = {}  # url -> (fetched_at, body)


def ics_url():
    url = os.environ.get("ICS_URL", "").strip()
    if not url:
        try:
            with open(os.path.join(HERE, ".ics-url")) as f:
                url = f.read().strip()
        except FileNotFoundError:
            pass
    return url


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def do_GET(self):
        if self.path.split("?")[0] != "/planner/calendar.ics":
            return super().do_GET()
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        src = (query.get("src") or [""])[0].strip()
        if src and not src.startswith("https://"):
            self.send_error(400, "Only https calendar addresses")
            return
        url = src or ics_url()
        if not url:
            self.send_error(404, "No calendar address")
            return
        at, body = _cache.get(url, (0.0, b""))
        try:
            if time.time() - at > CACHE_SECONDS:
                req = urllib.request.Request(url, headers={"User-Agent": "planner-local"})
                with urllib.request.urlopen(req, timeout=20) as r:
                    body = r.read(20_000_000)
                _cache[url] = (time.time(), body)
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

    def log_message(self, fmt, *args):  # never print the private calendar address
        if "calendar.ics" not in str(getattr(self, "path", "")):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5182
    print(f"Planner: http://localhost:{port}/planner/")
    http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
