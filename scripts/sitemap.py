#!/usr/bin/env python3
"""Builds sitemap.xml for search engines from the pages in this repo.

Lists every index.html (except pages marked noindex, such as redirects and 404.html)
plus the same-site projects from assets/projects.js that live in their own repos
(/mars-rover/, /particles/ ...). lastmod comes from git when it is available.

    python3 scripts/sitemap.py > sitemap.xml   # what the deploy does
"""
import os
import re
import subprocess
from xml.sax.saxutils import escape

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = "https://tronya.github.io"
SKIP_DIRS = {".git", ".github", "scripts", "assets", "node_modules"}


def lastmod(path):
    try:
        out = subprocess.run(["git", "log", "-1", "--format=%cs", "--", path], cwd=ROOT,
                             capture_output=True, text=True, timeout=10).stdout.strip()
        return out or None
    except Exception:
        return None


def local_pages():
    for dirpath, dirs, files in os.walk(ROOT):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith("."))
        if "index.html" not in files:
            continue
        html = open(os.path.join(dirpath, "index.html"), encoding="utf-8").read()
        if re.search(r'<meta[^>]+name="robots"[^>]+noindex', html):
            continue
        rel = os.path.relpath(dirpath, ROOT)
        url = "/" if rel == "." else f"/{rel}/"
        yield url, lastmod(dirpath)


def project_pages():
    try:
        src = open(os.path.join(ROOT, "assets", "projects.js"), encoding="utf-8").read()
    except FileNotFoundError:
        return
    for url in re.findall(r"""\burl:\s*['"](/[^'"]*)['"]""", src):
        yield url, None


def sitemap():
    seen, rows = set(), []
    for url, mod in [*local_pages(), *project_pages()]:
        if url in seen:
            continue
        seen.add(url)
        row = f"  <url><loc>{escape(SITE + url)}</loc>"
        if mod:
            row += f"<lastmod>{mod}</lastmod>"
        rows.append(row + "</url>")
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            + "\n".join(rows) + "\n</urlset>\n")


if __name__ == "__main__":
    print(sitemap(), end="")
