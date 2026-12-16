# tronya.github.io

Landing: projects (`/`) and the games catalogue (`/games/`); `/planner/` lives in this repo.
The ski map (`/ski-map/`) has its own repo, [tronya/ski-map](https://github.com/tronya/ski-map), served at the same address. The list lives in `assets/projects.js`.

Games live in their own repositories with GitHub Pages enabled and are served at
`tronya.github.io/<repo-name>/` (e.g. `mars-rover` → `/mars-rover/`).

## Settings (env variables)

No tokens live in the code. Pages read them from `config.js`, which is generated from
environment variables and never committed. Calendar addresses for `/planner/` are not
settings: you add them on the page (Calendar button), and they stay in that browser.

| Name | Used by | Locally (`.env`) | GitHub (Settings → Secrets and variables → Actions) |
|---|---|---|---|
| `GA_MEASUREMENT_ID` | every page (Google Analytics 4, `G-...`) | optional (hits go to DebugView) | **Variable** |
| `GOOGLE_SITE_VERIFICATION` | deploy: Search Console file `google….html` | no | **Variable** |
| `PORT` | `serve.py` | optional (5180) | no |

Locally: `cp .env.example .env`, fill it in, run `python3 serve.py` and open http://localhost:5180/

Search engines: `robots.txt` allows everything and points to `sitemap.xml`, which the deploy
builds from the pages (`scripts/sitemap.py`; `serve.py` serves it locally too). A page with
`<meta name="robots" content="noindex">` is left out.

Resort pages `/bukovel/`, `/drahobrat/`, `/goro/` are plain Ukrainian text for search: runs and lifts
from the ski map's OpenStreetMap data, with a button to the 3D map. They are generated: after the map
data changes, run `python3 scripts/resort_pages.py` (reads a checkout of tronya/ski-map next to this
repo, or `SKI_MAP_DIR`) and commit the result. `robots.txt` also points to the map's own sitemap.

Deploys run from `.github/workflows/pages.yml` (Settings → Pages → Source: GitHub Actions).
To add a new setting: put its name in `PUBLIC` in `scripts/site_config.py` (only if the
browser needs it), in `.env.example`, and in the workflow's `env:`; read it as `config.NAME`.
