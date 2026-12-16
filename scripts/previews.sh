#!/bin/sh
# Takes the 1200x630 card screenshots in assets/previews/ with headless Chrome (macOS).
# Run it with the local server up (python3 serve.py), from the repo root:
#   sh scripts/previews.sh              # all of them
#   sh scripts/previews.sh ski-map      # just one
# Pages in this repo come from localhost; projects in their own repos (ski map, games) come from the live site.
set -e
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
LOCAL="${LOCAL:-http://localhost:5180}"
OUT="assets/previews"
mkdir -p "$OUT"

url_for() {
  case "$1" in
    ski-map)    echo "https://tronya.github.io/ski-map/" ;;
    planner)    echo "$LOCAL/planner/" ;;
    particles)  echo "https://tronya.github.io/particles/" ;;
    mars-rover) echo "https://tronya.github.io/mars-rover/" ;;
    *) return 1 ;;
  esac
}

for id in ${*:-ski-map planner particles mars-rover}; do
  url=$(url_for "$id") || { echo "Unknown page: $id"; exit 1; }
  echo "$id <- $url"
  # The budget lets maps and 3D scenes load and settle before the shot.
  "$CHROME" --headless=new --hide-scrollbars --window-size=1200,630 \
    --virtual-time-budget=12000 --enable-unsafe-swiftshader --ignore-gpu-blocklist \
    --screenshot="$OUT/$id.png" "$url" >/dev/null 2>&1
  sips -s format jpeg -s formatOptions 82 "$OUT/$id.png" --out "$OUT/$id.jpg" >/dev/null
  rm "$OUT/$id.png"
done
