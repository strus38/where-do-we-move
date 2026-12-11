#!/usr/bin/env python3
"""Ajoute à base/regions.json les communes ajoutées autour de Rennes, Tain-Tournon et Pornichet (ref/perimetre.json).

Même méthode que build_regions_communes.py (régression sur l'altitude + résidus interpolés), sans recalculer
les communes existantes, avec les stations Météo-France de base/stations.json :
  - autour de Rennes et de Pornichet : région « ouest » (stations 22, 29, 35, 56, 85, 50, 53, 44, 49, 79, 17) ;
  - autour de Tain-Tournon : région « isere » (stations 38, 73, 26, 01, 69, 42, 05). Pas de station de
    l'Ardèche ni de la Haute-Loire dans ces données : pour ces communes, les valeurs sont interpolées depuis
    la Drôme, la Loire et l'Isère, avec la correction d'altitude. Contours : base/geo/com_XX.geojson (ref_perimetre.py), simplifiés à ~100 m.
Relançable : une commune déjà présente est remplacée.

Usage : python3 -I pipeline/scripts/regions_ajouts.py
"""
import json, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from build_regions_communes import Model, REGIONS, VARS, SIMPLIFY, km  # noqa: E402

DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
BASE = os.path.join(DATA, "base")


def rdp(pts, tol):
    """Douglas-Peucker sur un anneau (garde le premier et le dernier point)."""
    if len(pts) < 4:
        return pts
    (x1, y1), (x2, y2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1
    n = math.hypot(dx, dy)
    dmax, imax = 0, 0
    for i in range(1, len(pts) - 1):
        x, y = pts[i]
        d = abs(dy * (x - x1) - dx * (y - y1)) / n if n else math.hypot(x - x1, y - y1)
        if d > dmax:
            dmax, imax = d, i
    if dmax <= tol:
        return [pts[0], pts[-1]]
    return rdp(pts[:imax + 1], tol)[:-1] + rdp(pts[imax:], tol)


def simplifier(geom):
    def anneau(r):
        if len(r) < 8:
            return [[round(x, 4), round(y, 4)] for x, y in r]
        # anneau fermé : on coupe en deux pour garder une forme fermée
        m = len(r) // 2
        s = rdp(r[:m + 1], SIMPLIFY)[:-1] + rdp(r[m:], SIMPLIFY)
        return [[round(x, 4), round(y, 4)] for x, y in s] if len(s) >= 4 else [[round(x, 4), round(y, 4)] for x, y in r]
    if geom["type"] == "Polygon":
        return {"type": "Polygon", "coordinates": [anneau(r) for r in geom["coordinates"]]}
    return {"type": "MultiPolygon", "coordinates": [[anneau(r) for r in p] for p in geom["coordinates"]]}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    per = json.load(open(os.path.join(DATA, "ref", "perimetre.json"), encoding="utf-8"))
    ajouts = per["ajouts"]
    alti = json.load(open(os.path.join(BASE, "alti.json"), encoding="utf-8"))
    stations = json.load(open(os.path.join(BASE, "stations.json"), encoding="utf-8"))["stations"]
    reg_p = os.path.join(BASE, "regions.json")
    regions = json.load(open(reg_p, encoding="utf-8"))

    pop = {}
    contours = {}
    for d in sorted({x["dep"] for x in ajouts.values()}):
        for p in json.load(open(os.path.join(BASE, "geo", f"pts_{d}.json"), encoding="utf-8")):
            pop[p["code"]] = p.get("population")
        for ft in json.load(open(os.path.join(BASE, "geo", f"com_{d}.geojson"), encoding="utf-8"))["features"]:
            contours[ft["properties"]["code"]] = ft["geometry"]

    for rk in ("ouest", "isere"):
        R = REGIONS[rk]
        pool = [s for s in stations if s["dep"] in R["pool"]]
        models = {v: Model(pool, v) for v in VARS}
        mes = {c: x for c, x in ajouts.items() if (x.get("centre") or "").startswith("Tain") == (rk == "isere")}
        feats = ajouter(regions, rk, mes, ajouts, alti, pool, models, contours, pop)
        print(f"regions.json {rk} :", len(feats), "communes (dont", len(mes), "ajoutées)")
    with open(reg_p, "w", encoding="utf-8") as f:
        json.dump(regions, f, ensure_ascii=False, separators=(",", ":"))


def ajouter(regions, rk, mes, ajouts, alti, pool, models, contours, pop):
    feats = [f for f in regions["regions"][rk]["communes"]["features"] if f["properties"]["c"] not in ajouts]
    for code, x in sorted(mes.items()):
        a = alti[code]
        monthly = {v: [round(val, 1) for val in M.predict(a["lat"], a["lon"], a["alt"])] for v, M in models.items()}
        near = sorted(((km(a["lat"], a["lon"], s["lat"], s["lon"]), s) for s in pool
                       if "tm" in s["monthly"] or "rr" in s["monthly"]), key=lambda t: t[0])
        nsun = min((km(a["lat"], a["lon"], s["lat"], s["lon"]), s["name"]) for s in models["sun"].sts)
        feats.append({"type": "Feature", "geometry": simplifier(contours[code]),
                      "properties": {"c": code, "n": x["nom"], "d": x["dep"], "pop": pop.get(code), "alt": a["alt"],
                                     "m": monthly, "near": [[s["name"], round(dk, 1), s["alt"]] for dk, s in near[:3]],
                                     "nsun": [nsun[1], round(nsun[0])]}})
    regions["regions"][rk]["communes"]["features"] = feats
    return feats


if __name__ == "__main__":
    main()
