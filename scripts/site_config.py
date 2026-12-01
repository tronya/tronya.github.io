#!/usr/bin/env python3
"""Site settings come from environment variables, never from the code.

Locally they are read from `.env` in the repo root (gitignored; copy `.env.example`).
On GitHub they come from Actions secrets and variables (see .github/workflows/pages.yml).

Only the names in PUBLIC are written into config.js, which every visitor can read.
Everything else in .env (for example ICS_URL, your private calendar) stays on your machine.

    python3 scripts/site_config.py > config.js   # what the deploy does
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Values the pages need in the browser. Add a name here to expose it as config.<NAME>.
PUBLIC = ["MAPBOX_TOKEN", "HOLIDAYS_ICS_URL"]


def load_env(path=os.path.join(ROOT, ".env")):
    """Reads KEY=value lines from .env into os.environ (real env vars win)."""
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except FileNotFoundError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip().removeprefix("export ").strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        os.environ.setdefault(key, value)


def get(name, default=""):
    return os.environ.get(name, default).strip()


def config_js():
    values = {k: get(k) for k in PUBLIC}
    return ("// Generated from environment variables by scripts/site_config.py. Do not edit or commit.\n"
            f"export default {json.dumps(values, indent=2)};\n")


if __name__ == "__main__":
    load_env()
    print(config_js(), end="")
