# tronya.github.io

Landing: projects (`/`) and the games catalogue (`/games/`); `/bukovel/` and `/planner/` live in this repo. The list lives in `assets/projects.js`.

Games live in their own repositories with GitHub Pages enabled and are served at
`tronya.github.io/<repo-name>/` (e.g. `mars-rover` → `/mars-rover/`).

## Settings (env variables)

No tokens or addresses live in the code. Pages read them from `config.js`, which is
generated from environment variables and never committed.

| Name | Used by | Locally (`.env`) | GitHub (Settings → Secrets and variables → Actions) |
|---|---|---|---|
| `MAPBOX_TOKEN` | `/bukovel/` | yes | **Secret** |
| `HOLIDAYS_ICS_URL` | `/planner/` holidays | yes | **Variable** |
| `ICS_URL` | `/planner/` your calendar | yes, local only | never |
| `PORT` | `serve.py` | optional (5180) | no |

Locally: `cp .env.example .env`, fill it in, run `python3 serve.py` and open http://localhost:5180/

Deploys run from `.github/workflows/pages.yml` (Settings → Pages → Source: GitHub Actions).
To add a new setting: put its name in `PUBLIC` in `scripts/site_config.py` (only if the
browser needs it), in `.env.example`, and in the workflow's `env:`; read it as `config.NAME`.
