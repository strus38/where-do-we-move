#!/usr/bin/env python3
"""Tension du marché du logement : zonage officiel ABC, logements vacants, résidences secondaires, parc de maisons.

Sources (Licence Ouverte 2.0), dans data/sources/marche/ (actualiser.py les télécharge) :
  - Ministère chargé du Logement, « Liste des communes selon le zonage ABC » (article D304-1 du code de la
    construction), liste de toutes les communes en vigueur
    https://www.data.gouv.fr/datasets/liste-des-communes-selon-le-zonage-abc -> zonage_abc.csv
    Classement officiel selon le déséquilibre entre l'offre et la demande de logements :
    A bis (le plus tendu), A, B1, B2, C (le moins tendu).
  - Insee, recensement de la population, « Logements - Principaux indicateurs » (DS_RP_LOGEMENT_PRINC),
    millésime le plus récent https://catalogue-donnees.insee.fr/fr/catalogue/recherche/DS_RP_LOGEMENT_PRINC
    -> rp_logement.zip : logements, logements vacants, résidences secondaires et logements occasionnels, maisons.

L'indice de tension (0 à 100) est calculé par export_site.py, avec l'évolution des prix DVF.

Usage : python3 -I pipeline/scripts/ind_marche.py
Sortie : marche.json
"""
import csv, io, json, os, sys, zipfile
from collections import defaultdict
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
SRC = os.path.join(DATA, "sources", "marche")
OUT = os.path.join(DATA, "marche.json")
ZONES = {"C": 1, "B2": 2, "B1": 3, "A": 4, "Abis": 5, "A bis": 5}
AUTRES_DIMENSIONS = ("L_STAY", "CARS", "CARPARK", "NOR", "TSH", "BUILD_END", "NRG_SRC")


def zonage(codes):
    brut = open(os.path.join(SRC, "zonage_abc.csv"), "rb").read()
    try:
        texte = brut.decode("utf-8-sig")
    except UnicodeDecodeError:
        texte = brut.decode("latin-1")
    lignes = csv.reader(io.StringIO(texte), delimiter=";")
    entete = next(lignes)
    colonne = next(i for i, h in enumerate(entete) if "zonage" in h.lower())
    out = {}
    for x in lignes:
        if len(x) > colonne and x[0] in codes and x[colonne].strip() in ZONES:
            out[x[0]] = ZONES[x[colonne].strip()]
    return out, entete[colonne]


def recensement(codes):
    z = zipfile.ZipFile(os.path.join(SRC, "rp_logement.zip"))
    nom = next(n for n in z.namelist() if n.endswith("_data.csv"))
    lecteur = csv.reader(io.TextIOWrapper(z.open(nom), encoding="utf-8-sig"), delimiter=";")
    entete = next(lecteur)
    i = {k: entete.index(k) for k in ("GEO", "GEO_OBJECT", "OCS", "TDW", "RP_MEASURE", "TIME_PERIOD", "OBS_VALUE", *AUTRES_DIMENSIONS)}
    vals = defaultdict(dict)  # (commune, année) -> {(occupation, type): nombre}
    for x in lecteur:
        if x[i["GEO_OBJECT"]] != "COM" or x[i["RP_MEASURE"]] != "DWELLINGS" or x[i["GEO"]] not in codes:
            continue
        if any(x[i[k]] != "_T" for k in AUTRES_DIMENSIONS):
            continue
        try:
            vals[(x[i["GEO"]], x[i["TIME_PERIOD"]])][(x[i["OCS"]], x[i["TDW"]])] = float(x[i["OBS_VALUE"]])
        except ValueError:
            pass
    annee = max(a for _, a in vals)
    out = {}
    for c in codes:
        v = vals.get((c, annee))
        total = v and v.get(("_T", "_T"))
        if not total:
            continue
        out[c] = {"vacance_pct": round(100 * v.get(("DW_VAC", "_T"), 0) / total, 1),
                  "rs_pct": round(100 * v.get(("DW_SEC_DW_OCC", "_T"), 0) / total, 1),
                  "logements": round(total), "maisons": round(v.get(("_T", "1"), 0))}
    return out, annee


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    codes = set(json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8")))
    abc, colonne = zonage(codes)
    rp, annee = recensement(codes)
    out = {}
    for c in sorted(codes):
        rec = {**rp.get(c, {})}
        if c in abc:
            rec["abc"] = abc[c]
        out[c] = rec
    meta = {
        "sources": {
            "abc": f"Ministère chargé du Logement, zonage ABC ({colonne}) : 1 = C, 2 = B2, 3 = B1, 4 = A, 5 = A bis",
            "vacance_pct": f"Insee, recensement {annee} (DS_RP_LOGEMENT_PRINC) : logements vacants / logements, en %",
            "rs_pct": f"Insee, recensement {annee} : résidences secondaires et logements occasionnels / logements, en %",
            "maisons": f"Insee, recensement {annee} : nombre de maisons (toutes occupations)",
        },
        "annee_recensement": annee, "licence": "Licence Ouverte 2.0", "genere": date.today().isoformat(),
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": out}, f, ensure_ascii=False, separators=(",", ":"))
    n = {k: sum(1 for r in out.values() if k in r) for k in ("abc", "vacance_pct", "rs_pct", "maisons")}
    print(OUT, len(out), "communes ; renseignées :", n, "; recensement", annee)
    for c in ("35238", "56094", "29083", "56186", "26347", "38185"):
        print(" ", c, out.get(c))


if __name__ == "__main__":
    main()
