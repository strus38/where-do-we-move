#!/usr/bin/env python3
"""Indicateurs communaux tirés de données publiques : fibre, catastrophes naturelles, accès aux médecins.

Sources :
  - Arcep, « Le marché du haut et très haut débit fixe (déploiements) », fichier communal 2026 T2
    https://www.data.gouv.fr/datasets/le-marche-du-haut-et-tres-haut-debit-fixe-deploiements (Licence Ouverte)
    -> part des locaux raccordables à la fibre (FttH).
  - Arrêtés de catastrophe naturelle par commune (TACCT, à partir de la base GASPAR du ministère
    de la Transition écologique), https://www.data.gouv.fr/datasets/arretes-de-catastrophe-naturelle-par-commune
    (Licence Ouverte 2.0) -> nombre d'arrêtés CatNat par type depuis 1982 et depuis 2005.
  - Drees, Accessibilité potentielle localisée (APL) aux médecins généralistes, millésime le plus récent
    https://www.data.gouv.fr/datasets/laccessibilite-potentielle-localisee-apl (Licence Ouverte 2.0)
    -> consultations accessibles par an et par habitant.

Usage : python3 -I pipeline/scripts/ind_territoire.py
"""
import csv, json, os, struct, sys, zipfile
from collections import defaultdict
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import xlsx  # noqa: E402

DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
SRC = os.path.join(DATA, "sources")
OUT = os.path.join(DATA, "territoire.json")
ARCEP_ZIP, ARCEP_DBF = os.path.join(SRC, "arcep", "2026t2-commune.zip"), "communes_2026T2.dbf"
CATNAT = os.path.join(SRC, "georisques", "catnat.csv")
APL = os.path.join(SRC, "drees", "apl_mg.xlsx")
RECENT = "2005"


def dbf(data):
    """Lecteur dBase III minimal -> liste de dicts (texte brut)."""
    n, hl, rl = struct.unpack("<IHH", data[4:12])
    champs, i = [], 32
    while data[i] != 0x0D:
        nom = data[i:i + 11].split(b"\0")[0].decode("latin-1")
        champs.append((nom, data[i + 16]))
        i += 32
    out = []
    for k in range(n):
        rec = data[hl + k * rl: hl + (k + 1) * rl]
        if rec[:1] == b"*":
            continue
        pos, row = 1, {}
        for nom, lg in champs:
            row[nom] = rec[pos:pos + lg].decode("utf-8", "replace").strip()
            pos += lg
        out.append(row)
    return out


def f(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    alti = json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8"))
    out = {c: {} for c in alti}

    # Fibre (Arcep)
    for r in dbf(zipfile.ZipFile(ARCEP_ZIP).read(ARCEP_DBF)):
        c = r.get("INSEE_COM")
        if c in out:
            loc, ftth = f(r.get("Locaux")), f(r.get("ftth"))
            if loc:
                out[c]["fibre_pct"] = round(min(100.0, 100 * (ftth or 0) / loc), 1)
                out[c]["fibre_locaux"] = int(loc)

    # Catastrophes naturelles (pas d'en-tête : col. 1 = code INSEE, 12 = type, 13 = début de l'événement)
    cat = defaultdict(lambda: defaultdict(int))
    non_trouves = set()
    with open(CATNAT, encoding="utf-8") as fh:
        for x in csv.reader(fh, delimiter=";"):
            if len(x) < 14:
                continue
            c, typ, debut = x[1], x[12], x[13][:4]
            if c[:2] not in ("22", "29", "35", "56", "85", "38"):
                continue
            if c not in out:
                non_trouves.add(c)
                continue
            cle = {"Inondations": "inond", "Sécheresse": "secheresse", "Retrait-gonflement des argiles": "secheresse",
                   "Mouvements de terrain": "terrain"}.get(typ, "autre")
            cat[c][cle] += 1
            cat[c]["total"] += 1
            if debut >= RECENT:
                cat[c][cle + "_recent"] += 1
    for c in out:
        for k in ("inond", "secheresse", "terrain", "total"):
            out[c]["catnat_" + k] = cat[c][k]
        out[c]["catnat_inond_recent"] = cat[c]["inond_recent"]

    # APL médecins généralistes (Drees) : dernière feuille « APL AAAA »
    feuilles = [n for n in xlsx.feuilles(APL) if n.startswith("APL ")]
    derniere = max(feuilles)
    for r in xlsx.lignes(APL, derniere):
        if len(r) > 3 and r[0] in out:
            v, v65 = f(r[2]), f(r[3])
            if v is not None:
                out[r[0]]["apl_mg"] = round(v, 2)
            if v65 is not None:
                out[r[0]]["apl_mg65"] = round(v65, 2)

    manquants = {k: sum(1 for c in out if k not in out[c]) for k in ("fibre_pct", "apl_mg")}
    meta = {
        "sources": {
            "fibre": "Arcep, déploiements haut et très haut débit fixe, fichier communal 2026 T2 (Licence Ouverte)",
            "catnat": "Arrêtés de catastrophe naturelle par commune (TACCT, depuis GASPAR), data.gouv.fr (Licence Ouverte 2.0)",
            "apl": f"Drees, APL aux médecins généralistes, feuille « {derniere} » (Licence Ouverte 2.0)",
        },
        "catnat_recent_depuis": RECENT,
        "codes_catnat_hors_cog": sorted(non_trouves),
        "communes_sans_donnee": manquants,
        "genere": date.today().isoformat(),
    }
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"meta": meta, "communes": out}, fh, ensure_ascii=False, separators=(",", ":"))
    print(OUT, "APL :", derniere, "| sans donnée :", manquants, "| codes CatNat hors COG :", len(non_trouves))
    for c in ("35238", "38548", "29083", "85194", "38185"):
        print(" ", c, out[c])


if __name__ == "__main__":
    main()
