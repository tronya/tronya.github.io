#!/usr/bin/env python3
"""Writes a plain HTML page per ski resort (/bukovel/, /drahobrat/, /goro/) for search engines.

The 3D map at /ski-map/ is drawn by JavaScript, so a search engine finds little text there.
These pages list the real runs and lifts from the same OpenStreetMap data the map uses
(*.geojson in the tronya/ski-map repo), in Ukrainian, and link to the map with that resort open.
Nothing here is made up: counts, numbers and lengths all come from the data.

Run it again after the map data changes, and commit the pages (needs a checkout of
tronya/ski-map next to this repo, or SKI_MAP_DIR=/path/to/ski-map):

    python3 scripts/resort_pages.py
"""
import html
import json
import math
import re
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# The map lives in its own repo (tronya/ski-map). Point SKI_MAP_DIR at its checkout; default: next to this repo.
SKI_MAP = os.environ.get("SKI_MAP_DIR") or os.path.join(os.path.dirname(ROOT), "ski-map")
SITE = "https://tronya.github.io"

RESORTS = [
    {
        "slug": "bukovel", "file": "pistes.geojson",
        "name": "Буковель", "name_en": "Bukovel", "gen": "Буковеля",
        "region": "Поляниця, Івано-Франківська область",
        "intro": "Найбільший гірськолижний курорт України, в Карпатах.",
        "links": [("Ski-pass і ціни", "https://bukovel.com/en/skipass"),
                  ("Вебкамери", "https://bukovel.com/en/cams"),
                  ("Офіційний сайт", "https://bukovel.com/en")],
    },
    {
        "slug": "drahobrat", "file": "resorts/drahobrat.geojson",
        "name": "Драгобрат", "name_en": "Drahobrat", "gen": "Драгобрату",
        "region": "біля Ясіні, Закарпатська область",
        "intro": "Найвисокогірніший курорт України на схилах Свидовця. Витяги тут належать "
                 "різним готелям і власникам, тому єдиного офіційного сайту чи ski-pass немає.",
        "links": [("Прогноз снігу", "https://www.snow-forecast.com/resorts/Drahobrat")],
    },
    {
        "slug": "goro", "file": "resorts/goro.geojson",
        "name": "GORO", "name_en": "GORO Mountain Resort", "gen": "GORO",
        "region": "Славське, Львівська область",
        "intro": "Курорт GORO Mountain Resort будують на старих схилах «Захара Беркута» біля Славського. "
                 "Ski-pass ще не продають; карта показує те, що вже є в OpenStreetMap.",
        "links": [("Офіційний сайт", "https://www.gororesort.com/en.html")],
    },
]

DIFF = [  # OpenStreetMap piste:difficulty -> Ukrainian, in order from easiest
    ("novice", "Навчальні"), ("easy", "Легкі"), ("intermediate", "Середні"),
    ("advanced", "Складні"), ("expert", "Експертні"), ("freeride", "Фрірайд"),
]
DIFF_COLOR = {"novice": "#3fa34d", "easy": "#2f7fd8", "intermediate": "#d23b33",
              "advanced": "#1b1c1e", "expert": "#e2a200", "freeride": "#e2a200"}
LIFT_TYPE = {
    "chair_lift": "крісельний", "gondola": "гондола", "cable_car": "канатна дорога",
    "drag_lift": "бугельний", "t-bar": "бугельний (якір)", "platter": "бугельний (тарілка)",
    "j-bar": "бугельний", "rope_tow": "мотузковий", "magic_carpet": "стрічка-траволатор",
    "zip_line": "тролей", "mixed_lift": "комбінований",
}


def plural(n, one, few, many):
    if n % 10 == 1 and n % 100 != 11:
        return one
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return few
    return many


def length_m(coords):
    total = 0.0
    for (x1, y1), (x2, y2) in zip(coords, coords[1:]):
        dx = math.radians(x2 - x1) * math.cos(math.radians((y1 + y2) / 2))
        dy = math.radians(y2 - y1)
        total += 6371000 * math.hypot(dx, dy)
    return total


# Run numbers exactly as the map gives them (numberRuns in app.js of tronya/ski-map): the resort's own
# number (OSM ref, or a short name like "E") in Latin letters, else "#1", "#2"... in OSM id order.
LATIN = dict(zip("АВСЕКМНОРТХІ", "ABCEKMHOPTXI"))
SHORT = re.compile(r"^[0-9A-ZА-ЯІЇЄ*/]{1,9}$")


def latin(s):
    return "".join(LATIN.get(c, c) for c in str(s).strip())


def osm_num(f):
    try:
        return int(str(f["properties"].get("osm_id", "")).split("/")[1])
    except (IndexError, ValueError):
        return 0


def number_runs(features):
    runs = []
    for f in features:
        c = f["geometry"]["coordinates"]
        if f["properties"].get("kind") != "piste" or f["geometry"]["type"] != "LineString":
            continue
        if len(c) > 3 and c[0] == c[-1]:
            continue  # a run mapped as an area: the map shows it as a fill, not a numbered run
        runs.append(f)
    n = 0
    for f in sorted(runs, key=osm_num):
        p = f["properties"]
        nm = (p.get("name") or "").strip()
        code = p.get("ref") or (nm if nm and SHORT.match(nm) else None)
        if code:
            p["label"] = latin(code)
        else:
            n += 1
            p["label"] = f"#{n}"
    return runs


def lift_label(p):
    return (p.get("ref") or "").strip() or (p.get("name") or "").strip()


def sort_key(s):
    """Like the map's list: the resort's own numbers first (numeric order), then #1, #2..."""
    parts = re.split(r"(\d+)", s)
    return (s.startswith("#"), [(0, int(x), "") if x.isdigit() else (1, 0, x) for x in parts if x])


def collect(path):
    data = json.load(open(os.path.join(SKI_MAP, path), encoding="utf-8"))
    runs, lifts, unnamed_lifts, lons, lats = {}, {}, 0, [], []
    for f in data["features"]:
        if f["geometry"]["type"] == "LineString":
            for x, y in f["geometry"]["coordinates"]:
                lons.append(x)
                lats.append(y)
    for f in number_runs(data["features"]):
        p = f["properties"]
        nm = (p.get("name") or "").strip()
        r = runs.setdefault(p["label"], {"name": p["label"], "title": "", "diff": None, "len": 0})
        r["len"] += length_m(f["geometry"]["coordinates"])  # same sum as the map's run list
        r["diff"] = r["diff"] or p.get("difficulty")
        if nm and latin(nm) != p["label"] and not r["title"]:
            r["title"] = nm
    for f in data["features"]:
        p = f["properties"]
        if p.get("kind") != "lift" or f["geometry"]["type"] != "LineString":
            continue
        key = lift_label(p)
        if not key:
            unnamed_lifts += 1
            continue
        l = lifts.setdefault(key, {"name": key, "type": p.get("lift_type"), "len": 0})
        l["len"] = max(l["len"], length_m(f["geometry"]["coordinates"]))
    center = ((min(lons) + max(lons)) / 2, (min(lats) + max(lats)) / 2)
    return runs, lifts, unnamed_lifts, center


def km(m):
    return f"{m / 1000:.1f} км".replace(".", ",")


def page(r, others):
    runs, lifts, unnamed, (lon, lat) = collect(r["file"])
    e = html.escape
    n_lifts = len(lifts) + unnamed
    # The resort's own run numbers; "#n" ones are OSM pieces without a number, so they are not counted as runs.
    n_runs = sum(1 for k in runs if not k.startswith("#"))
    runs_txt = (f"{n_runs} {plural(n_runs, 'траса', 'траси', 'трас')} з номерами курорту" if n_runs
                else "траси за складністю")
    map_url = "/ski-map/" if r["slug"] == "bukovel" else f"/ski-map/{r['slug']}/"
    url = f"{SITE}/{r['slug']}/"
    title = f"Карта трас {r['gen']}: траси і витяги на 3D карті"
    desc = (f"Карта трас і витягів {r['gen']} ({r['region']}): {runs_txt}, "
            f"{n_lifts} {plural(n_lifts, 'витяг', 'витяги', 'витягів')}, 3D карта, "
            "погода і маршрут до траси.")

    by_diff = []
    for code, title_d in DIFF + [(None, "Без позначки складності")]:
        items = sorted((x for x in runs.values() if x["diff"] == code), key=lambda x: sort_key(x["name"]))
        if items:
            by_diff.append((code, title_d, items))
    counts = ", ".join(f"{t.lower()}: {len(i)}" for c, t, i in by_diff if c)

    run_html = ""
    for code, title_d, items in by_diff:
        rows = "".join(f'<li><b>{e(x["name"])}</b><span>{e(x["title"]) + " · " if x["title"] else ""}{km(x["len"])}</span></li>' for x in items)
        dot = f'<i style="background:{DIFF_COLOR.get(code, "#888")}"></i>'
        run_html += f'<h3>{dot}{e(title_d)} траси · {len(items)}</h3><ul class="cols">{rows}</ul>\n'

    lift_rows = "".join(
        f'<li><b>{e(x["name"])}</b><span>{e(LIFT_TYPE.get(x["type"], x["type"] or "витяг"))} · {km(x["len"])}</span></li>'
        for x in sorted(lifts.values(), key=lambda x: sort_key(x["name"])))
    if unnamed:
        lift_rows += f'<li><b>ще {unnamed}</b><span>без номера (дитячі й навчальні)</span></li>'

    note = (" Номери з # дає сама карта: в OpenStreetMap ці траси без номера."
            if any(k.startswith("#") for k in runs) else "")
    links = "".join(f'<li><a href="{e(u)}" rel="noopener">{e(t)}</a></li>' for t, u in r["links"])
    other = " · ".join(f'<a href="/{o["slug"]}/">Карта трас {e(o["gen"])}</a>' for o in others)

    ld = {
        "@context": "https://schema.org",
        "@type": "SkiResort",
        "name": r["name"],
        "alternateName": r["name_en"],
        "description": r["intro"],
        "address": {"@type": "PostalAddress", "addressLocality": r["region"].split(",")[0].replace("біля ", ""),
                    "addressCountry": "UA"},
        "geo": {"@type": "GeoCoordinates", "latitude": round(lat, 4), "longitude": round(lon, 4)},
        "hasMap": f"{SITE}{map_url}",
        "url": url,
    }
    official = next((u for t, u in r["links"] if t == "Офіційний сайт"), None)
    if official:
        ld["sameAs"] = official

    return f"""<!doctype html>
<html lang="uk">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <!-- Generated by scripts/resort_pages.py from the map data. Edit the script, not this file. -->
  <title>{e(title)}</title>
  <meta name="description" content="{e(desc)}">
  <link rel="canonical" href="{url}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="tronya">
  <meta property="og:locale" content="uk_UA">
  <meta property="og:title" content="{e(title)}">
  <meta property="og:description" content="{e(desc)}">
  <meta property="og:url" content="{url}">
  <meta property="og:image" content="{SITE}/assets/previews/ski-map.jpg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/icons/favicon-32.png">
  <link rel="apple-touch-icon" href="/assets/icons/apple-touch-icon.png">
  <link rel="stylesheet" href="/assets/style.css">
  <link rel="stylesheet" href="/assets/resort.css">
  <script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
  <script type="module" src="/assets/analytics.js"></script>
</head>
<body>
  <div class="wrap resort">
    <header class="top">
      <a class="logo" href="/">tronya</a>
      <nav><a href="/ski-map/">Ski Map</a><a href="/">Проєкти</a></nav>
    </header>

    <section class="hero">
      <h1>Карта трас {e(r['gen'])}</h1>
      <p>{e(r['intro'])} {e(r['region'])}.</p>
      <a class="open" href="{map_url}">Відкрити 3D карту {e(r['gen'])}</a>
    </section>

    <a class="shot" href="{map_url}"><img src="/assets/previews/ski-map.jpg" width="1200" height="630" alt="3D карта трас і витягів" loading="lazy"></a>

    <ul class="facts">
      <li><b>{n_runs or len(runs)}</b>{plural(n_runs, 'траса', 'траси', 'трас') + ' з номерами' if n_runs else 'ділянок трас на карті'}</li>
      <li><b>{n_lifts}</b>{plural(n_lifts, 'витяг', 'витяги', 'витягів')}</li>
    </ul>

    <p>На 3D карті видно кожну трасу з її номером і кольором складності, витяги з опорами й кріслами,
    погоду і прогноз, вебкамери і маршрут від того місця, де ви стоїте, до потрібної траси чи парковки.
    Карта працює на телефоні, і її можна додати на головний екран як застосунок.</p>

    <h2>Траси {e(r['gen'])}</h2>
    <p class="muted">За складністю: {e(counts)}. Довжина кожної траси виміряна по її лінії на карті.{note}</p>
    {run_html}
    <h2>Витяги {e(r['gen'])}</h2>
    <ul class="cols">{lift_rows}</ul>

    <h2>Посилання</h2>
    <ul class="links">{links}</ul>

    <p class="muted small">Дані про траси й витяги з <a href="https://www.openstreetmap.org/copyright" rel="noopener">OpenStreetMap</a>
    (© учасники OpenStreetMap). Перед виїздом перевіряйте, що працює сьогодні, на сайті курорту.</p>
    <p class="muted small">{other}</p>
  </div>
</body>
</html>
"""


if __name__ == "__main__":
    for r in RESORTS:
        others = [o for o in RESORTS if o is not r]
        out = os.path.join(ROOT, r["slug"], "index.html")
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, "w", encoding="utf-8") as f:
            f.write(page(r, others))
        print("wrote", os.path.relpath(out, ROOT))
