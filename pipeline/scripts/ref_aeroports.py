#!/usr/bin/env python3
"""Aéroports utiles pour les zones étudiées, avec leur trafic réel (sources publiques).

Sources :
  - DGAC, « Trafic aérien commercial mensuel français », série par aéroport (ASP_APT, CSV),
    https://www.data.gouv.fr/datasets/64808a5811da153f1439914c (Licence Ouverte)
    -> passagers commerciaux par mois et par aéroport.
  - DGAC, Bulletin statistique trafic aérien commercial 2025, §1.2.1 « liaisons radiales »
    (tableau Paris-province, liaisons de plus de 10 000 passagers/an), p. 5 :
    https://www.ecologie.gouv.fr/sites/default/files/documents/Bulletin_Statistiques_transport_aerien_2025.pdf
    -> liste PARIS_RADIALES ci-dessous, recopiée du tableau (le PDF n'a pas d'équivalent CSV :
       la série par paire d'aéroports ne publie que les liaisons au-dessus d'un seuil).
  - OurAirports (domaine public), https://ourairports.com/data/ -> coordonnées et codes OACI.

Règles :
  - vols_reguliers : passagers commerciaux chaque mois de l'année ET >= SEUIL_PAX passagers sur l'année.
  - vols_paris     : ville présente dans le tableau des radiales Paris-province du bulletin DGAC.

Usage : python3 -I pipeline/scripts/ref_aeroports.py
"""
import csv, io, json, os, sys, zipfile
from collections import defaultdict
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
SRC = os.path.join(DATA, "sources")
OUT = os.path.join(DATA, "ref", "aeroports.json")
ANNEE = "2025"
SEUIL_PAX = 50_000

# Bulletin DGAC 2025, p. 5, tableau « Paris - Province (radiales) » : villes de nos zones présentes.
# (Pas de ligne Paris pour Quimper, Lorient, Dinard, La Rochelle, Grenoble, Chambéry, Poitiers.)
PARIS_RADIALES = {"NANTES": "LFRS", "BREST": "LFRB", "RENNES": "LFRN", "LYON": "LFLL"}

ZONES = {  # mêmes zones que ref_gares.py (marge comprise)
    "bzh": (-5.3, -0.5, 47.0, 49.0),
    "vendee": (-2.6, 0.6, 45.9, 47.6),
    "isere": (4.4, 6.5, 44.4, 46.0),
    "rhone": (3.5, 6.2, 44.1, 46.1),  # 50 km autour de Tain-Tournon + marge
}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    trafic = defaultdict(lambda: {"mois": 0, "pax": 0, "nom": ""})
    z = zipfile.ZipFile(os.path.join(SRC, "dgac", "apt.zip"))
    for x in csv.DictReader(io.TextIOWrapper(z.open(f"ASP_APT_{ANNEE}.csv"), encoding="utf-8-sig"), delimiter=";"):
        p = int(x["APT_PAX_dep"] or 0) + int(x["APT_PAX_arr"] or 0)
        t = trafic[x["APT"]]
        t["nom"] = x["APT_NOM"]
        t["pax"] += p
        t["mois"] += p > 0

    aeros = []
    with open(os.path.join(SRC, "ourairports", "airports.csv"), encoding="utf-8") as f:
        for a in csv.DictReader(f):
            if a["iso_country"] != "FR" or a["type"] not in ("medium_airport", "large_airport"):
                continue
            lat, lon = float(a["latitude_deg"]), float(a["longitude_deg"])
            zones = [k for k, (x0, x1, y0, y1) in ZONES.items() if x0 <= lon <= x1 and y0 <= lat <= y1]
            if not zones:
                continue
            oaci = a["ident"]
            t = trafic.get(oaci, {"mois": 0, "pax": 0, "nom": ""})
            aeros.append({
                "oaci": oaci, "nom": a["name"], "lat": lat, "lon": lon, "zones": zones,
                "pax_annee": t["pax"], "mois_avec_trafic": t["mois"],
                "vols_reguliers": t["mois"] == 12 and t["pax"] >= SEUIL_PAX,
                "vols_paris": oaci in PARIS_RADIALES.values(),
            })
    aeros.sort(key=lambda a: -a["pax_annee"])
    meta = {
        "sources": {
            "trafic": "DGAC, Trafic aérien commercial mensuel français, série ASP_APT " + ANNEE +
                      " (https://www.data.gouv.fr/datasets/64808a5811da153f1439914c), Licence Ouverte",
            "vols_paris": "DGAC, Bulletin statistique trafic aérien commercial " + ANNEE + ", §1.2.1 liaisons radiales, p. 5",
            "coordonnees": "OurAirports (https://ourairports.com/data/), domaine public",
        },
        "regles": {"vols_reguliers": f"trafic passagers les 12 mois de {ANNEE} et >= {SEUIL_PAX} passagers",
                   "vols_paris": "liaison Paris-ville listée dans les radiales du bulletin DGAC (> 10 000 pax/an)"},
        "genere": date.today().isoformat(),
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "aeroports": aeros}, f, ensure_ascii=False, indent=1)
    print(OUT, len(aeros))
    for a in aeros:
        print(" ", a["oaci"], a["nom"], a["pax_annee"], a["mois_avec_trafic"], a["vols_reguliers"], a["vols_paris"])


if __name__ == "__main__":
    main()
