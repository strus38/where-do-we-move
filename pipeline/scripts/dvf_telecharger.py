#!/usr/bin/env python3
"""Télécharge DVF géolocalisé (Etalab, Licence Ouverte 2.0) et écrit dvf_raw/<année>_<dep>.csv.gz.

Lit en flux les fichiers nationaux annuels du jeu « Demandes de valeurs foncières géolocalisées »
(https://www.data.gouv.fr/datasets/demandes-de-valeurs-foncieres-geolocalisees/) et ne garde que les
départements étudiés : rien n'est stocké en entier. Les adresses des fichiers sont lues dans l'API de
data.gouv.fr (ressources « DVF <année> »).

Usage : python3 -I pipeline/scripts/dvf_telecharger.py [années…]   (par défaut 2022 2023 2024 2025)
"""
import csv, gzip, io, json, os, sys, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
OUT = os.path.join(DATA, "dvf_raw")
DEPS = ("22", "29", "35", "56", "85", "38", "44", "53", "50", "26", "07", "42", "43", "69")
API = "https://www.data.gouv.fr/api/1/datasets/demandes-de-valeurs-foncieres-geolocalisees/"
UA = {"User-Agent": "etude-communes/1.0 (script de données publiques)"}


def ouvrir(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    annees = sys.argv[1:] or ["2022", "2023", "2024", "2025"]
    res = {r["title"].strip(): r["url"] for r in json.load(ouvrir(API))["resources"]}
    os.makedirs(OUT, exist_ok=True)
    for a in annees:
        url = res.get(f"DVF {a}")
        if not url:
            print("pas de fichier pour", a, "; ressources :", sorted(res))
            continue
        flux = io.TextIOWrapper(gzip.GzipFile(fileobj=ouvrir(url)), encoding="utf-8", newline="")
        lecteur = csv.reader(flux)
        entete = next(lecteur)
        i = entete.index("code_departement")
        sorties, n = {}, {}
        for d in DEPS:
            f = gzip.open(os.path.join(OUT, f"{a}_{d}.csv.gz.part"), "wt", encoding="utf-8", newline="")
            w = csv.writer(f)
            w.writerow(entete)
            sorties[d], n[d] = (f, w), 0
        for ligne in lecteur:
            s = sorties.get(ligne[i])
            if s:
                s[1].writerow(ligne)
                n[ligne[i]] += 1
        for d, (f, _) in sorties.items():
            f.close()
            os.replace(os.path.join(OUT, f"{a}_{d}.csv.gz.part"), os.path.join(OUT, f"{a}_{d}.csv.gz"))
        print(a, url.rsplit("/", 1)[-1], n, flush=True)


if __name__ == "__main__":
    main()
