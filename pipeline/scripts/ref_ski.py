#!/usr/bin/env python3
"""Domaines de ski alpin autour de l'Isère et de Tain-Tournon (Vercors, Ardèche, Haute-Loire, Loire), depuis OpenSkiMap et OpenStreetMap.

Sources (© contributeurs OpenStreetMap, ODbL ; skimap.org) :
  - OpenSkiMap, export des domaines : https://tiles.openskimap.org/csv/ski_areas.csv
    (statut d'exploitation, nombre de remontées, km de pistes alpines, altitudes min/max)
  - OpenSkiMap, export des remontées : https://tiles.openskimap.org/csv/lifts.csv
    (domaine de rattachement, altitude basse, identifiant OSM)
  - OpenStreetMap via l'API Overpass : géométrie des remontées (way["aerialway"]) ; par convention
    OSM une remontée est tracée de bas en haut, le premier nœud est donc la gare aval.

Règles :
  - domaine retenu : statut « operating », pistes alpines, au moins une remontée, dans l'emprise.
  - doublons (deux domaines qui partagent des remontées) fusionnés, le plus grand est gardé.
  - points d'accès : gares aval des remontées, de la plus basse à la plus haute, en gardant
    jusqu'à 3 points distants d'au moins 2 km (fronts de neige ou télécabines de vallée).

Usage : python3 -I pipeline/scripts/ref_ski.py
"""
import csv, json, math, os, re, sys
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
SRC = os.path.join(DATA, "sources", "openskimap")
OUT = os.path.join(DATA, "ref", "stations_ski.json")
BOX = (44.1, 3.6, 45.9, 6.55)  # sud, ouest, nord, est (Isère + 50 km autour de Tain-Tournon, avec marge)
TYPES_EXCLUS = {"magic_carpet", "zip_line", "goods", "station", "pylon"}
MAX_POINTS, ECART_KM = 3, 2.0


def km(a, b):
    dy = (a[0] - b[0]) * 111.2
    dx = (a[1] - b[1]) * 111.2 * math.cos(math.radians((a[0] + b[0]) / 2))
    return math.hypot(dx, dy)


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    csv.field_size_limit(10 ** 8)
    zones = {}
    for a in csv.DictReader(open(os.path.join(SRC, "ski_areas.csv"), encoding="utf-8")):
        lat, lon = num(a["lat"]), num(a["lng"])
        if lat is None or not (BOX[0] <= lat <= BOX[2] and BOX[1] <= lon <= BOX[3]):
            continue
        if a["status"] != "operating" or a["has_downhill"] != "yes" or not num(a["lift_count"]):
            continue
        zones[a["id"]] = {
            "id": a["id"], "nom": a["name"] or "(sans nom)", "lat": lat, "lon": lon,
            "remontees": int(num(a["lift_count"])), "teleskis": int(num(a["surface_lifts_count"]) or 0),
            "km_pistes": num(a["downhill_distance_km"]) or 0, "alt_min": num(a["min_elevation_m"]),
            "alt_max": num(a["max_elevation_m"]), "communes": a["localities"],
            "sources": a["sources"].split(), "openskimap": a["openskimap"], "_lifts": [],
        }

    geom = {}
    for e in json.load(open(os.path.join(SRC, "osm_aerialways.json"), encoding="utf-8"))["elements"]:
        if e.get("geometry"):
            geom[e["id"]] = (e["geometry"][0]["lat"], e["geometry"][0]["lon"])

    for l in csv.DictReader(open(os.path.join(SRC, "lifts.csv"), encoding="utf-8")):
        if l["status"] != "operating" or l["lift_type"] in TYPES_EXCLUS:
            continue
        ids = [i for i in re.split(r"[;, ]+", l["ski_area_ids"]) if i in zones]
        if not ids:
            continue
        m = re.search(r"openstreetmap\.org/way/(\d+)", l["sources"])
        bas = geom.get(int(m.group(1))) if m else None
        if not bas:
            continue
        for i in ids:
            zones[i]["_lifts"].append((num(l["min_elevation_m"]) or 9999, bas, l["id"]))

    # Fusion des doublons : domaines partageant une remontée
    parent = {i: i for i in zones}
    def racine(i):
        while parent[i] != i:
            i = parent[i]
        return i
    proprio = {}
    for i, z in zones.items():
        for _, _, lid in z["_lifts"]:
            if lid in proprio:
                a, b = racine(proprio[lid]), racine(i)
                if a != b:
                    garde, autre = (a, b) if zones[a]["remontees"] >= zones[b]["remontees"] else (b, a)
                    parent[autre] = garde
            else:
                proprio[lid] = i
    groupes = {}
    for i in zones:
        groupes.setdefault(racine(i), []).append(i)

    stations = []
    for r, membres in groupes.items():
        z = dict(zones[r])
        lifts = sorted({(e, b) for m in membres for e, b, _ in zones[m]["_lifts"]})
        points = []
        for e, b in lifts:
            if all(km(b, p[:2]) >= ECART_KM for p in points):
                points.append((round(b[0], 5), round(b[1], 5), None if e == 9999 else round(e)))
            if len(points) == MAX_POINTS:
                break
        if not points:  # pas de géométrie OSM : centre du domaine
            points = [(z["lat"], z["lon"], z["alt_min"])]
        z["acces"] = points
        z["doublons"] = [zones[m]["nom"] for m in membres if m != r]
        del z["_lifts"]
        stations.append(z)
    stations.sort(key=lambda s: -s["remontees"])
    meta = {
        "sources": ["OpenSkiMap ski_areas.csv et lifts.csv (https://openskimap.org), données OpenStreetMap (ODbL) et skimap.org",
                    "OpenStreetMap via Overpass API : géométrie des remontées (premier nœud = gare aval)"],
        "regles": "domaines en exploitation avec pistes alpines ; points d'accès = gares aval (max %d, écart >= %.0f km)" % (MAX_POINTS, ECART_KM),
        "emprise": BOX, "genere": date.today().isoformat(),
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "stations": stations}, f, ensure_ascii=False, indent=1)
    print(OUT, len(stations), "domaines,", sum(len(s["acces"]) for s in stations), "points d'accès")
    for s in stations:
        print(f"  {s['nom'][:40]:40} remontées {s['remontees']:3} pistes {s['km_pistes']:5} km  {s['alt_min']}-{s['alt_max']} m  accès {len(s['acces'])}  {s['doublons'] or ''}")


if __name__ == "__main__":
    main()
