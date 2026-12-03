#!/usr/bin/env python3
"""Périmètre de l'étude et données de base des communes ajoutées autour de Rennes.

Le périmètre = les départements 22, 29, 35, 56, 85, 38 en entier, plus les communes des départements voisins
(44, 53, 50) dont la mairie est à 50 km ou moins de celle de Rennes.

Sources (Licence Ouverte 2.0) :
  - API Découpage administratif (geo.api.gouv.fr) : nom, population, mairie, contour des communes ;
  - IGN Géoplateforme, service d'altimétrie (RGE ALTI) : altitude de la mairie.

Écrit :
  - ref/perimetre.json : règle et liste des communes ajoutées ;
  - base/geo/pts_44.json, pts_53.json, pts_50.json : communes ajoutées (même format que pts_XX.json) ;
  - base/alti.json : coordonnées de la mairie et altitude des communes ajoutées (les autres ne changent pas) ;
  - base/codes_postaux.json : codes postaux de toutes les communes étudiées (liens vers les annonces) ;
  - base/geo/com_XX.geojson : contours détaillés pour les 9 départements (utilisés par dvf_prix.py et
    regions_ajouts.py ; non versionnés, ils se retéléchargent).

Usage : python3 -I pipeline/scripts/ref_perimetre.py
"""
import json, math, os, sys, time, urllib.request
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
BASE = os.path.join(DATA, "base")
DEPS_ETUDE = ("22", "29", "35", "56", "85", "38")
DEPS_VOISINS = ("44", "53", "50")
CENTRE, RAYON_KM = "35238", 50   # mairie de Rennes
UA = {"User-Agent": "etude-communes/1.0 (script de données publiques)"}
GEO = "https://geo.api.gouv.fr/departements/{d}/communes?fields={f}&format={fmt}"
ALTI = ("https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json"
        "?lon={lon}&lat={lat}&resource=ign_rge_alti_wld&zonly=true&delimiter=|")


def get(url):
    for essai in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return json.load(r)
        except Exception:
            if essai == 2:
                raise
            time.sleep(3)


def km(lat1, lon1, lat2, lon2):
    dy = (lat2 - lat1) * 111.2
    dx = (lon2 - lon1) * 111.2 * math.cos(math.radians((lat1 + lat2) / 2))
    return math.hypot(dx, dy)


def codes_postaux():
    """Codes postaux des communes étudiées (geo.api.gouv.fr) : liens vers les annonces immobilières."""
    alti = json.load(open(os.path.join(BASE, "alti.json"), encoding="utf-8"))
    cp = {}
    for d in DEPS_ETUDE + DEPS_VOISINS:
        for p in get(GEO.format(d=d, f="code,codesPostaux", fmt="json")):
            if p["code"] in alti:
                cp[p["code"]] = p.get("codesPostaux") or []
    with open(os.path.join(BASE, "codes_postaux.json"), "w", encoding="utf-8") as f:
        json.dump(dict(sorted(cp.items())), f, separators=(",", ":"))
    print("codes postaux :", len(cp), "communes")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    alti_p = os.path.join(BASE, "alti.json")
    alti = json.load(open(alti_p, encoding="utf-8"))
    c0 = alti[CENTRE]

    ajouts = {}
    for d in DEPS_VOISINS:
        pts = get(GEO.format(d=d, f="code,nom,mairie,centre,population", fmt="json"))
        garde = []
        for p in pts:
            lon, lat = (p.get("mairie") or p["centre"])["coordinates"]
            dist = km(c0["lat"], c0["lon"], lat, lon)
            if dist <= RAYON_KM:
                garde.append(p)
                ajouts[p["code"]] = {"nom": p["nom"], "dep": d, "km_rennes": round(dist, 1)}
        with open(os.path.join(BASE, "geo", f"pts_{d}.json"), "w", encoding="utf-8") as f:
            json.dump(sorted(garde, key=lambda p: p["code"]), f, ensure_ascii=False)
        print(d, len(garde), "communes à", RAYON_KM, "km ou moins de Rennes")

    # Altitude de la mairie (RGE ALTI), par lots
    nouveaux = []
    for d in DEPS_VOISINS:
        for p in json.load(open(os.path.join(BASE, "geo", f"pts_{d}.json"), encoding="utf-8")):
            lon, lat = (p.get("mairie") or p["centre"])["coordinates"]
            nouveaux.append((p["code"], lon, lat))
    for i in range(0, len(nouveaux), 50):
        lot = nouveaux[i:i + 50]
        z = get(ALTI.format(lon="|".join(str(x[1]) for x in lot), lat="|".join(str(x[2]) for x in lot)))["elevations"]
        for (code, lon, lat), h in zip(lot, z):
            alti[code] = {"lon": lon, "lat": lat, "alt": round(h)}
    with open(alti_p, "w", encoding="utf-8") as f:
        json.dump(dict(sorted(alti.items())), f, ensure_ascii=False, separators=(",", ":"))

    # Contours détaillés (tous les départements étudiés, communes ajoutées seulement pour les voisins)
    for d in DEPS_ETUDE + DEPS_VOISINS:
        g = get(GEO.format(d=d, f="code,nom", fmt="geojson") + "&geometry=contour")
        if d in DEPS_VOISINS:
            g["features"] = [ft for ft in g["features"] if ft["properties"]["code"] in ajouts]
        with open(os.path.join(BASE, "geo", f"com_{d}.geojson"), "w", encoding="utf-8") as f:
            json.dump(g, f, ensure_ascii=False, separators=(",", ":"))
        print("contours", d, len(g["features"]))

    meta = {"regle": f"départements {', '.join(DEPS_ETUDE)} en entier ; communes de {', '.join(DEPS_VOISINS)} "
                     f"dont la mairie est à {RAYON_KM} km ou moins (à vol d'oiseau) de la mairie de Rennes",
            "sources": ["API Découpage administratif, geo.api.gouv.fr (Licence Ouverte 2.0)",
                        "IGN Géoplateforme, altimétrie RGE ALTI (Licence Ouverte 2.0)"],
            "genere": date.today().isoformat()}
    os.makedirs(os.path.join(DATA, "ref"), exist_ok=True)
    with open(os.path.join(DATA, "ref", "perimetre.json"), "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "departements": list(DEPS_ETUDE), "ajouts": dict(sorted(ajouts.items()))},
                  f, ensure_ascii=False, indent=1)
    print(len(ajouts), "communes ajoutées ; alti.json :", len(alti), "communes")
    codes_postaux()


if __name__ == "__main__":
    main()
