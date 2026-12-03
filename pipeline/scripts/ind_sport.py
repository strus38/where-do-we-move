#!/usr/bin/env python3
"""Clubs de handball : nombre de clubs dans la commune et distance à la commune la plus proche qui en a un.

Source : ministère chargé des Sports / INJEP, « Données géocodées issues du recensement des licences et clubs
auprès des fédérations sportives agréées », fichier clubs-data-<année>.csv (data.gouv.fr, Licence Ouverte 2.0).
Fédération française de handball = code 115. Un club est compté dans la commune de son siège (géocodage Insee) :
il peut s'entraîner ou jouer dans une commune voisine, d'où la distance.
Coordonnées des autres communes de France : geo.api.gouv.fr (centre de la commune, Licence Ouverte 2.0).

Usage : python3 -I pipeline/scripts/ind_sport.py
Entrées : sources/sport/clubs-data-*.csv (le plus récent), sources/sport/communes_centres.json, base/alti.json
Sortie : sport.json
"""
import csv, glob, json, math, os, sys
from collections import Counter
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
SRC = os.path.join(DATA, "sources", "sport")
OUT = os.path.join(DATA, "sport.json")
HANDBALL = "115"


def km(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(a))


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    fichier = max(glob.glob(os.path.join(SRC, "clubs-data-*.csv")))
    annee = os.path.basename(fichier)[11:15]
    clubs = Counter()
    with open(fichier, encoding="utf-8-sig") as f:
        for x in csv.DictReader(f, delimiter=";"):        # une ligne par commune x quartier (QPV) x fédération
            if x["Code"] == HANDBALL and x["Code Commune"]:
                clubs[x["Code Commune"]] += int(x["Clubs"] or 0)
    clubs = {c: n for c, n in clubs.items() if n > 0}

    noms, pos = {}, {}
    for c in json.load(open(os.path.join(SRC, "communes_centres.json"), encoding="utf-8")):
        if c.get("centre"):
            lon, lat = c["centre"]["coordinates"]
            pos[c["code"]], noms[c["code"]] = (lat, lon), c["nom"]
    alti = json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8"))
    avec = [(pos[c], c) for c in clubs if c in pos]       # communes de France avec au moins un club
    print(len(clubs), "communes avec un club,", sum(clubs.values()), "clubs ;", len(clubs) - len(avec), "sans coordonnées")

    out = {}
    for code, a in sorted(alti.items()):
        if code in clubs:
            out[code] = {"hb_clubs": clubs[code], "hb_km": 0.0, "hb_commune": noms.get(code)}
            continue
        d, c = min((km(a["lat"], a["lon"], la, lo), c) for (la, lo), c in avec)
        out[code] = {"hb_clubs": 0, "hb_km": round(d, 1), "hb_commune": noms.get(c, c)}
    meta = {"source": "Ministère chargé des Sports / INJEP, recensement des licences et clubs (géocodé par l'Insee), "
                      f"fichier clubs-data-{annee}.csv, data.gouv.fr, Licence Ouverte 2.0 ; centres des communes : geo.api.gouv.fr",
            "federation": "FF de Handball (code 115)", "annee": annee,
            "distance": "à vol d'oiseau, de la mairie au centre de la commune la plus proche ayant un club (0 si la commune en a un)",
            "genere": date.today().isoformat()}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": out}, f, ensure_ascii=False, indent=1)
    n = sum(1 for r in out.values() if r["hb_clubs"])
    print(OUT, len(out), "communes, dont", n, "avec un club de handball")
    for c in ("26347", "07324", "35238", "38185", "56186"):
        print(" ", c, out.get(c))


if __name__ == "__main__":
    main()
