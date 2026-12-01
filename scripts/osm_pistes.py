#!/usr/bin/env python3
"""Turns an Overpass JSON dump of a ski area into the GeoJSON the ski map reads.

Download the raw data (Overpass, `out tags geom`), then convert it:

    QUERY='[out:json][timeout:90];(way["piste:type"](S,W,N,E);relation["piste:type"](S,W,N,E);
      way["aerialway"](S,W,N,E);node["aerialway"="station"](S,W,N,E);way["landuse"="winter_sports"](S,W,N,E););
      out tags geom;'
    curl -s -A "ski-map" https://overpass-api.de/api/interpreter --data-urlencode "data=$QUERY" > raw.json
    python3 scripts/osm_pistes.py raw.json ski-map/resorts/<id>.geojson

Output features carry `kind`: piste, lift, station or area (landuse=winter_sports outline).
Data © OpenStreetMap contributors, ODbL.
"""
import json
import sys

SKIP_LIFTS = {"pylon", "station", "goods"}


def r(c):
    return [round(c["lon"], 5), round(c["lat"], 5)]


def line(geom):
    return [r(c) for c in geom if c]


def piste_props(t, osm_id):
    p = {"kind": "piste", "osm_id": osm_id, "piste_type": t.get("piste:type")}
    if t.get("piste:lit") == "yes" or t.get("lit") == "yes":
        p["lit"] = True
    for k_out, k_in in (("difficulty", "piste:difficulty"), ("grooming", "piste:grooming"),
                        ("name", "piste:name"), ("name", "name"), ("ref", "piste:ref"), ("ref", "ref")):
        if t.get(k_in) and k_out not in p:
            p[k_out] = t[k_in]
    return p


def convert(raw):
    feats, piste_ways = [], set()
    for e in raw["elements"]:
        t = e.get("tags", {})
        oid = f"{e['type']}/{e['id']}"
        if e["type"] == "node" and t.get("aerialway") == "station":
            p = {"kind": "station", "osm_id": oid}
            if t.get("name"):
                p["name"] = t["name"]
            feats.append({"type": "Feature", "properties": p, "geometry": {"type": "Point", "coordinates": r(e)}})
        elif e["type"] == "way" and t.get("aerialway") and t["aerialway"] not in SKIP_LIFTS:
            p = {"kind": "lift", "osm_id": oid, "lift_type": t["aerialway"]}
            for k in ("name", "ref", "aerialway:capacity", "aerialway:occupancy"):
                if t.get(k):
                    p[k.split(":")[-1]] = t[k]
            feats.append({"type": "Feature", "properties": p, "geometry": {"type": "LineString", "coordinates": line(e["geometry"])}})
        elif e["type"] == "way" and t.get("piste:type"):
            piste_ways.add(e["id"])
            feats.append({"type": "Feature", "properties": piste_props(t, oid), "geometry": {"type": "LineString", "coordinates": line(e["geometry"])}})
        elif e["type"] == "way" and t.get("landuse") == "winter_sports":
            ring = line(e["geometry"])
            if len(ring) >= 4 and ring[0] == ring[-1]:
                p = {"kind": "area", "osm_id": oid}
                if t.get("name"):
                    p["name"] = t["name"]
                feats.append({"type": "Feature", "properties": p, "geometry": {"type": "Polygon", "coordinates": [ring]}})
    # Piste relations: emit their member ways that are not pistes on their own.
    for e in raw["elements"]:
        t = e.get("tags", {})
        if e["type"] != "relation" or not t.get("piste:type"):
            continue
        for m in e.get("members", []):
            if m.get("type") == "way" and m.get("ref") not in piste_ways and m.get("geometry"):
                piste_ways.add(m["ref"])
                p = piste_props(t, f"relation/{e['id']}")
                feats.append({"type": "Feature", "properties": p, "geometry": {"type": "LineString", "coordinates": line(m["geometry"])}})
    feats = [f for f in feats if f["geometry"]["type"] != "LineString" or len(f["geometry"]["coordinates"]) >= 2]
    return {"type": "FeatureCollection", "attribution": "© OpenStreetMap contributors, ODbL", "features": feats}


if __name__ == "__main__":
    src, dst = sys.argv[1], sys.argv[2]
    with open(src, encoding="utf-8") as f:
        out = convert(json.load(f))
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    kinds = {}
    for ft in out["features"]:
        k = ft["properties"]["kind"]
        if k == "piste":
            k += ":" + str(ft["properties"].get("difficulty") or ft["properties"].get("piste_type"))
        if k == "lift":
            k += ":" + ft["properties"]["lift_type"]
        kinds[k] = kinds.get(k, 0) + 1
    print(dst, len(out["features"]), "features", json.dumps(kinds, ensure_ascii=False, sort_keys=True))
