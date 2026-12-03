#!/usr/bin/env python3
"""Communes classées en zone de montagne (loi Montagne de 1985), liste officielle.

Source : Ministère de la Cohésion des territoires (DGALN), « Communes de la loi Montagne au Code
Officiel Géographique », fichier COG 2022, Licence Ouverte 2.0 :
https://www.data.gouv.fr/datasets/600a90b60961636713297c87

Usage : python3 -I pipeline/scripts/ref_montagne.py
"""
import json, os, sys
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import xlsx  # noqa: E402

DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
XLSX = os.path.join(DATA, "sources", "montagne", "loi_montagne_cog2022.xlsx")
OUT = os.path.join(DATA, "ref", "montagne.json")
URL = ("https://static.data.gouv.fr/resources/communes-de-la-loi-montagne-au-code-officiel-geographique-cog-2020-2022/"
       "20220323-152301/dgaln-icapp-sidauh-opendata-loi-montagne-1985-cog-2022.xlsx")
DEPS_ENTIERS = {"22", "29", "35", "56", "85", "38"}
DEPS = DEPS_ENTIERS | {"44", "53", "50", "26", "07", "42", "43", "69"}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    codes = {}
    entete = None
    for r in xlsx.lignes(XLSX, "Perimetre"):
        if "INSEE_COM" in r:
            entete = r
            continue
        if not entete or len(r) < len(entete) - 1:
            continue
        x = dict(zip(entete, r))
        if x.get("INSEE_DEP") in DEPS:
            codes[x["INSEE_COM"]] = {"nom": x["NOM_COM"], "texte": x.get("Réglementation", "").strip()}
    alti = json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8"))
    # Départements pris en partie (communes à moins de 50 km de Rennes ou de Tain-Tournon) : on ne garde que le périmètre.
    codes = {c: v for c, v in codes.items() if c in alti or c[:2] in DEPS_ENTIERS}
    absents = sorted(c for c in codes if c not in alti)
    meta = {"source": "DGALN, Communes de la loi Montagne au COG 2022 (data.gouv.fr), Licence Ouverte 2.0",
            "url": URL, "genere": date.today().isoformat(), "codes_absents_du_cog_etudie": absents}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": codes}, f, ensure_ascii=False, indent=1)
    par_dep = {}
    for c in codes:
        par_dep[c[:2]] = par_dep.get(c[:2], 0) + 1
    print(OUT, len(codes), par_dep, "absents du COG étudié :", absents)


if __name__ == "__main__":
    main()
