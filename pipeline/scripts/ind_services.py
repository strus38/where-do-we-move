#!/usr/bin/env python3
"""Services et commerces : distance (à vol d'oiseau) de la mairie à l'équipement le plus proche.

Source : Insee, Base permanente des équipements (BPE) 2025, fichier détail géolocalisé
https://www.insee.fr/fr/statistiques/8217525 (BPE25.zip), Licence Ouverte 2.0.
Types d'équipements : https://www.insee.fr/fr/metadonnees/source/fichier/TYPEQU_2025.csv

Pour chaque commune et chaque groupe d'équipements : distance en km jusqu'au plus proche
(toutes communes confondues, y compris hors des départements étudiés) et nombre dans la commune.
Distance à vol d'oiseau : la distance par la route est en général 1,2 à 1,5 fois plus longue.

Usage : python3 -I pipeline/scripts/ind_services.py
"""
import csv, io, json, math, os, sys, zipfile
from collections import defaultdict
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
BPE = os.path.join(DATA, "sources", "insee_bpe", "BPE25.zip")
OUT = os.path.join(DATA, "services.json")

GROUPES = {
    "supermarche": ("Supermarché ou hypermarché", {"B104", "B105"}),
    "alimentation": ("Commerce alimentaire de proximité (supérette, épicerie, boulangerie)", {"B201", "B202", "B207"}),
    "boulangerie": ("Boulangerie", {"B207"}),
    "medecin": ("Médecin généraliste", {"D265"}),
    "pharmacie": ("Pharmacie", {"D307"}),
    "hopital": ("Hôpital ou clinique de soins de courte durée (médecine, chirurgie, obstétrique)", {"D101"}),
    "urgences": ("Service d'urgences", {"D106"}),
    "maternite": ("Maternité", {"D107"}),
    "ecole": ("École maternelle ou élémentaire", {"C107", "C108", "C109"}),
    "college": ("Collège", {"C201"}),
    "lycee": ("Lycée (général, technologique ou professionnel)", {"C301", "C302"}),
    "poste": ("Bureau, relais ou agence postale", {"A206", "A207", "A208"}),
    "gare": ("Gare de voyageurs (tous trains)", {"E107", "E108", "E109"}),
    "piscine": ("Piscine (bassin de natation)", {"F101"}),
    "cinema": ("Cinéma", {"F303"}),
}
TYPES = {t: g for g, (_, ts) in GROUPES.items() for t in ts}
DEPS = ("22", "29", "35", "56", "85", "38", "44", "53", "50", "26", "07", "42", "43", "69")
BOX = (-6.0, 1.5, 44.0, 49.5)   # ouest de la France
BOX_ISERE = (4.0, 7.0, 44.0, 46.5)
CELL = 0.1


def km(lat1, lon1, lat2, lon2):
    dy = (lat2 - lat1) * 111.2
    dx = (lon2 - lon1) * 111.2 * math.cos(math.radians((lat1 + lat2) / 2))
    return math.hypot(dx, dy)


def dans(lon, lat):
    return any(b[0] <= lon <= b[1] and b[2] <= lat <= b[3] for b in (BOX, BOX_ISERE))


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    alti = json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8"))
    grille = {g: defaultdict(list) for g in GROUPES}
    compte = defaultdict(lambda: defaultdict(int))
    n = 0
    z = zipfile.ZipFile(BPE)
    for x in csv.DictReader(io.TextIOWrapper(z.open("BPE25.csv"), encoding="utf-8"), delimiter=";"):
        g = TYPES.get(x["TYPEQU"])
        if not g:
            continue
        if x["DEPCOM"] in alti:
            compte[x["DEPCOM"]][g] += 1
        try:
            lon, lat = float(x["LONGITUDE"]), float(x["LATITUDE"])
        except ValueError:
            continue
        if not dans(lon, lat):
            continue
        grille[g][(int(lat // CELL), int(lon // CELL))].append((lat, lon))
        n += 1

    def plus_proche(g, lat, lon):
        ci, cj = int(lat // CELL), int(lon // CELL)
        best = None
        for r in range(0, 40):  # anneaux de cellules jusqu'à ~40 km de côté
            for i in range(ci - r, ci + r + 1):
                for j in range(cj - r, cj + r + 1):
                    if max(abs(i - ci), abs(j - cj)) != r:
                        continue
                    for p in grille[g].get((i, j), ()):
                        d = km(lat, lon, p[0], p[1])
                        if best is None or d < best:
                            best = d
            if best is not None and best <= r * CELL * 111.2 * math.cos(math.radians(lat)):
                break
        return best

    out = {}
    for c, a in alti.items():
        rec = {}
        for g in GROUPES:
            d = plus_proche(g, a["lat"], a["lon"])
            rec[g + "_km"] = None if d is None else round(d, 1)
            rec[g + "_nb"] = compte[c][g]
        out[c] = rec
    meta = {"source": "Insee, Base permanente des équipements 2025, fichier détail géolocalisé (Licence Ouverte 2.0)",
            "url": "https://www.insee.fr/fr/statistiques/8217525",
            "groupes": {g: {"libelle": l, "types": sorted(t)} for g, (l, t) in GROUPES.items()},
            "distance": "à vol d'oiseau depuis la mairie (coordonnées base/alti.json)",
            "equipements_indexes": n, "genere": date.today().isoformat()}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": out}, f, ensure_ascii=False, separators=(",", ":"))
    print(OUT, len(out), "communes,", n, "équipements indexés")
    for c in ("35238", "38548", "29083", "85194"):
        print(" ", c, {k: v for k, v in out[c].items() if k.endswith("_km")})


if __name__ == "__main__":
    main()
