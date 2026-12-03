#!/usr/bin/env python3
"""Vie locale : taxe foncière, délinquance enregistrée, indice de position sociale des écoles.

Sources (Licence Ouverte 2.0), à placer dans data/sources/ :
  - DGFiP, fichier de recensement des éléments d'imposition à la fiscalité directe locale (REI) 2025
    https://www.data.gouv.fr/datasets/impots-locaux-fichier-de-recensement-des-elements-dimposition-a-la-fiscalite-directe-locale-rei
    -> dgfip/REI-2025.zip. Taux de taxe foncière sur les propriétés bâties applicable dans la commune =
    commune (E12) + syndicats (E22) + intercommunalité (E32) + taxe spéciale d'équipement (E52) + GEMAPI (E52gGEMAPI).
    Hors taxe d'enlèvement des ordures ménagères.
    Montant moyen par avis ≈ base nette communale (E11) / nombre d'articles (E14) × ce taux. Un article est un
    compte de propriétaire dans la commune (particulier ou entreprise, un ou plusieurs locaux) : ordre de grandeur.
  - Ministère de l'Intérieur (SSMSI), base statistique communale de la délinquance enregistrée par la police
    et la gendarmerie, 2016-2025, géographie 2026
    https://www.data.gouv.fr/datasets/bases-statistiques-communale-departementale-et-regionale-de-la-delinquance-enregistree-par-la-police-et-la-gendarmerie-nationales
    -> ssmsi/delinquance_com.csv.gz. Moyenne 2023-2025 des taux pour mille (cambriolages : pour mille logements ;
    violences physiques hors cadre familial : pour mille habitants). Le ministère ne diffuse pas les petits
    nombres : la valeur reste vide quand une des trois années n'est pas diffusée.
  - Ministère de l'Éducation nationale, indices de position sociale des écoles (à partir de 2022)
    https://www.data.gouv.fr/datasets/indices-de-position-sociale-des-ecoles-a-partir-de-2022
    -> education/ips_ecoles.csv. Moyenne simple des écoles publiques et privées sous contrat de la commune,
    rentrée la plus récente.

Usage : python3 -I pipeline/scripts/ind_vie_locale.py
"""
import csv, gzip, io, json, os, sys, zipfile
from collections import defaultdict
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
SRC = os.path.join(DATA, "sources")
OUT = os.path.join(DATA, "vie_locale.json")
ANNEES = ("2023", "2024", "2025")
DELITS = {"Cambriolages de logement": "cambriolages", "Violences physiques hors cadre familial": "violences"}


def nombre(s):
    s = (s or "").strip().replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def taxe_fonciere(codes):
    z = zipfile.ZipFile(os.path.join(SRC, "dgfip", "REI-2025.zip"))
    lecteur = csv.reader(io.TextIOWrapper(z.open("REI_2025.csv"), encoding="latin-1"), delimiter=";")
    h = next(lecteur)
    i = {k: h.index(k) for k in ("DEP", "COM", "E11", "E12", "E14", "E22", "E32", "E52", "E52gGEMAPI")}
    out = {}
    for row in lecteur:
        code = row[i["DEP"]].zfill(2) + row[i["COM"]].zfill(3)
        if code not in codes:
            continue
        parts = [nombre(row[i[k]]) for k in ("E12", "E22", "E32", "E52", "E52gGEMAPI")]
        if parts[0] is None:
            continue
        taux = round(sum(p or 0 for p in parts), 2)
        base, articles = nombre(row[i["E11"]]), nombre(row[i["E14"]])
        out[code] = {"tf_taux": taux, "tf_moyen": round(base / articles * taux / 100) if base and articles else None}
    return out


def delinquance(codes):
    vals = defaultdict(lambda: defaultdict(dict))
    with gzip.open(os.path.join(SRC, "ssmsi", "delinquance_com.csv.gz"), "rt", encoding="utf-8") as f:
        for x in csv.DictReader(f, delimiter=";"):
            c, an, ind = x["CODGEO_2026"], x["annee"], DELITS.get(x["indicateur"])
            if c in codes and an in ANNEES and ind:
                vals[c][ind][an] = nombre(x["taux_pour_mille"]) if x["est_diffuse"] == "diff" else None
    out = {}
    for c, par in vals.items():
        rec = {}
        for ind, ans in par.items():
            v = [ans.get(a) for a in ANNEES]
            if all(x is not None for x in v):
                rec[ind] = round(sum(v) / len(v), 2)
        out[c] = rec
    return out


def ips(codes):
    par = defaultdict(lambda: defaultdict(list))
    with open(os.path.join(SRC, "education", "ips_ecoles.csv"), encoding="utf-8-sig") as f:
        for x in csv.DictReader(f, delimiter=";"):
            c, v = x["code_insee_de_la_commune"], nombre(x["ips"])
            if c in codes and v is not None:
                par[c][x["rentree_scolaire"]].append(v)
    out = {}
    for c, ans in par.items():
        an = max(ans)
        out[c] = {"ips": round(sum(ans[an]) / len(ans[an]), 1), "ips_ecoles": len(ans[an]), "ips_rentree": an}
    return out


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    codes = set(json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8")))
    tf, de, ip = taxe_fonciere(codes), delinquance(codes), ips(codes)
    out = {}
    for c in sorted(codes):
        rec = {**(tf.get(c) or {}), **{k: v for k, v in (de.get(c) or {}).items()}, **(ip.get(c) or {})}
        out[c] = {k: v for k, v in rec.items() if v is not None}
    meta = {
        "sources": {
            "tf_taux": "DGFiP, REI 2025 : taux de taxe foncière bâtie applicable (commune + syndicats + intercommunalité + TSE + GEMAPI), en %",
            "tf_moyen": "DGFiP, REI 2025 : base nette communale (E11) / nombre d'articles (E14) × taux ci-dessus, en euros par avis",
            "cambriolages": "SSMSI, délinquance enregistrée, moyenne 2023-2025, cambriolages de logement pour 1 000 logements",
            "violences": "SSMSI, délinquance enregistrée, moyenne 2023-2025, violences physiques hors cadre familial pour 1 000 habitants",
            "ips": "Éducation nationale, IPS des écoles, moyenne des écoles de la commune, rentrée la plus récente",
        },
        "licence": "Licence Ouverte 2.0", "genere": date.today().isoformat(),
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": out}, f, ensure_ascii=False, separators=(",", ":"))
    n = {k: sum(1 for r in out.values() if k in r) for k in ("tf_taux", "cambriolages", "violences", "ips")}
    print(OUT, len(out), "communes ; renseignées :", n)
    for c in ("35238", "38185", "29019", "85191"):
        print(" ", c, out.get(c))


if __name__ == "__main__":
    main()
