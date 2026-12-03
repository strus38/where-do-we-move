#!/usr/bin/env python3
"""Niveau de vie des habitants : revenus des ménages (Insee) et des foyers fiscaux (DGFiP), par commune.

Sources (Licence Ouverte 2.0), à placer dans data/sources/revenus/ (actualiser.py les télécharge) :
  - Insee, Filosofi (fichier localisé social et fiscal), « Niveau de vie, taux de pauvreté, décomposition du
    revenu disponible », jeu DS_FILOSOFI_CC, millésime le plus récent (revenus 2023)
    https://catalogue-donnees.insee.fr/fr/catalogue/recherche/DS_FILOSOFI_CC -> filosofi_cc.zip
    -> niveau de vie médian (MED_SL, euros par an et par unité de consommation) et taux de pauvreté (PR_MD60, %).
    Le niveau de vie tient compte de la taille du ménage (revenu disponible après impôts et prestations divisé par
    le nombre d'unités de consommation). L'Insee ne diffuse rien pour les communes de moins de 50 ménages
    environ, et pas le taux de pauvreté pour les communes de moins de 1 000 ménages environ.
  - DGFiP, « L'impôt sur le revenu par collectivité territoriale » (IRCOM), revenus de l'année la plus récente
    https://www.data.gouv.fr/datasets/limpot-sur-le-revenu-par-collectivite-territoriale-ircom -> ircom.zip
    -> revenu fiscal de référence moyen par foyer fiscal et part des foyers imposés. Toutes les communes
    (l'administration masque seulement les communes de moins de 11 foyers).

Usage : python3 -I pipeline/scripts/ind_revenus.py
Sortie : revenus.json
"""
import csv, io, json, os, re, sys, zipfile
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import xlsx  # noqa: E402

DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
SRC = os.path.join(DATA, "sources", "revenus")
OUT = os.path.join(DATA, "revenus.json")


def nombre(s):
    try:
        return float(str(s).strip().replace(",", "."))
    except (TypeError, ValueError):
        return None


def filosofi(codes):
    z = zipfile.ZipFile(os.path.join(SRC, "filosofi_cc.zip"))
    nom = next(n for n in z.namelist() if n.endswith("_data.csv"))
    out, annee = {}, None
    for r in csv.DictReader(io.TextIOWrapper(z.open(nom), encoding="utf-8-sig"), delimiter=";"):
        if r["GEO_OBJECT"] != "COM" or r["GEO"] not in codes:
            continue
        cle = {"MED_SL": "niv_vie", "PR_MD60": "pauvrete"}.get(r["FILOSOFI_MEASURE"])
        v = nombre(r["OBS_VALUE"])
        if cle and v is not None:
            out.setdefault(r["GEO"], {})[cle] = round(v) if cle == "niv_vie" else round(v, 1)
            annee = r["TIME_PERIOD"]
    return out, annee


def ircom(codes):
    z = zipfile.ZipFile(os.path.join(SRC, "ircom.zip"))
    nom = next(n for n in z.namelist() if re.search(r"ircom_communes_complet.*\.xlsx$", n))
    annee = re.search(r"revenus_(\d{4})", nom).group(1)
    chemin = os.path.join(SRC, "ircom_communes.xlsx")   # extrait du zip (le lecteur xlsx lit un fichier)
    with open(chemin, "wb") as f:
        f.write(z.read(nom))
    out = {}
    # Colonnes : -, département (3 car., ex. 350 / 2A0), commune, libellé, tranche, foyers, RFR (k€), impôt net (k€),
    # foyers imposés, ... ; une ligne « Total » par commune.
    for r in xlsx.lignes(chemin, next(iter(xlsx.feuilles(chemin)))):
        if len(r) < 9 or str(r[4]).strip() != "Total":
            continue
        code = str(r[1]).strip()[:2] + str(r[2]).strip().zfill(3)
        foyers, rfr, imposes = nombre(r[5]), nombre(r[6]), nombre(r[8])
        if code in codes and foyers:
            rec = {"rfr_moyen": round(rfr * 1000 / foyers) if rfr is not None else None,
                   "imposes_pct": round(100 * imposes / foyers, 1) if imposes is not None else None,
                   "foyers": int(foyers)}
            out[code] = {k: v for k, v in rec.items() if v is not None}
    return out, annee


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    codes = set(json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8")))
    fi, an_fi = filosofi(codes)
    ir, an_ir = ircom(codes)
    out = {c: {**fi.get(c, {}), **ir.get(c, {})} for c in sorted(codes)}
    meta = {
        "sources": {
            "niv_vie": f"Insee, Filosofi {an_fi} (DS_FILOSOFI_CC) : niveau de vie médian, euros par an et par unité de consommation",
            "pauvrete": f"Insee, Filosofi {an_fi} : taux de pauvreté au seuil de 60 % du niveau de vie médian, en %",
            "rfr_moyen": f"DGFiP, IRCOM revenus {an_ir} : revenu fiscal de référence moyen par foyer fiscal, en euros",
            "imposes_pct": f"DGFiP, IRCOM revenus {an_ir} : part des foyers fiscaux imposés, en %",
        },
        "annee_filosofi": an_fi, "annee_ircom": an_ir,
        "licence": "Licence Ouverte 2.0", "genere": date.today().isoformat(),
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": out}, f, ensure_ascii=False, separators=(",", ":"))
    n = {k: sum(1 for r in out.values() if k in r) for k in ("niv_vie", "pauvrete", "rfr_moyen", "imposes_pct")}
    print(OUT, len(out), "communes ; renseignées :", n)
    for c in ("35238", "26347", "38185", "56186", "07324"):
        print(" ", c, out.get(c))


if __name__ == "__main__":
    main()
