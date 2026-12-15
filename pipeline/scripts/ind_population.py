#!/usr/bin/env python3
"""Population : évolution du nombre d'habitants et âge des habitants, par commune.

Source (Licence Ouverte 2.0), dans data/sources/population/ (actualiser.py la télécharge) :
  - Insee, recensement de la population, « Évolution et structure de la population - Principaux indicateurs »
    (DS_RP_POPULATION_PRINC), millésime le plus récent
    https://catalogue-donnees.insee.fr/fr/catalogue/recherche/DS_RP_POPULATION_PRINC -> DS_RP_POPULATION_PRINC.zip
    Population totale et par tranche d'âge aux trois derniers recensements publiés (ex. 2012, 2017, 2023).

Usage : python3 -I pipeline/scripts/ind_population.py
Sortie : population.json
"""
import csv, io, json, os, sys, zipfile
from collections import defaultdict
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
SRC = os.path.join(DATA, "sources", "population", "DS_RP_POPULATION_PRINC.zip")
OUT = os.path.join(DATA, "population.json")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    codes = set(json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8")))
    z = zipfile.ZipFile(SRC)
    nom = next(n for n in z.namelist() if n.endswith("_data.csv"))
    pop = defaultdict(dict)  # (commune, année) -> {âge: habitants}
    for r in csv.DictReader(io.TextIOWrapper(z.open(nom), encoding="utf-8-sig"), delimiter=";"):
        if r["GEO_OBJECT"] != "COM" or r["GEO"] not in codes or r["SEX"] != "_T" or r["RP_MEASURE"] != "POP":
            continue
        try:
            pop[(r["GEO"], r["TIME_PERIOD"])][r["AGE"]] = float(r["OBS_VALUE"])
        except ValueError:
            pass
    annees = sorted({a for _, a in pop})
    fin, debut = annees[-1], annees[-2]
    n = int(fin) - int(debut)
    out = {}
    for c in sorted(codes):
        v1, v0 = pop.get((c, fin), {}), pop.get((c, debut), {})
        p1, p0 = v1.get("_T"), v0.get("_T")
        rec = {}
        if p1 and p0 and p0 >= 50:  # en dessous, quelques habitants font des pourcentages trompeurs
            rec["evol_pop"] = round(100 * ((p1 / p0) ** (1 / n) - 1), 2)
        if p1:
            if v1.get("Y_LT20") is not None:
                rec["jeunes_pct"] = round(100 * v1["Y_LT20"] / p1, 1)
            if v1.get("Y_GE65") is not None:
                rec["seniors_pct"] = round(100 * v1["Y_GE65"] / p1, 1)
        out[c] = rec
    meta = {
        "sources": {
            "evol_pop": f"Insee, recensements {debut} et {fin} (DS_RP_POPULATION_PRINC) : évolution annuelle moyenne de la population, en %",
            "jeunes_pct": f"Insee, recensement {fin} : part des moins de 20 ans, en %",
            "seniors_pct": f"Insee, recensement {fin} : part des 65 ans ou plus, en %",
        },
        "periode": [debut, fin], "licence": "Licence Ouverte 2.0", "genere": date.today().isoformat(),
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": out}, f, ensure_ascii=False, separators=(",", ":"))
    k = {x: sum(1 for r in out.values() if x in r) for x in ("evol_pop", "jeunes_pct", "seniors_pct")}
    print(OUT, len(out), "communes ; renseignées :", k, "; période", debut, "-", fin)
    for c in ("35238", "44132", "29083", "26347", "38185"):
        print(" ", c, out.get(c))


if __name__ == "__main__":
    main()
