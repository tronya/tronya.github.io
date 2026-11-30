# tronya.github.io

Landing: projects (`/`) and the games catalogue (`/games/`); `/bukovel/` and `/planner/` live in this repo. The list lives in `assets/projects.js`.

Games live in their own repositories with GitHub Pages enabled and are served at
`tronya.github.io/<repo-name>/` (e.g. `mars-rover` → `/mars-rover/`).

Locally: `python3 -m http.server 5180` and open http://localhost:5180/

Deploys run from `.github/workflows/pages.yml` (Settings → Pages → Source: GitHub Actions).
`/bukovel/` gets its Mapbox token from the `MAPBOX_TOKEN` Actions secret at deploy time;
locally, open `http://localhost:5180/bukovel/#token=pk...` once.
