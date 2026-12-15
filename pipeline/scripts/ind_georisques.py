#!/usr/bin/env python3
"""Autres risques Géorisques par commune : radon, zonage sismique, site Seveso le plus proche, sols pollués,
mouvements de terrain.

Sources (Licence Ouverte 2.0) :
  - Géorisques, API publique v1 (https://www.georisques.gouv.fr/doc-api), sans inscription :
      radon : potentiel radon de la commune (IRSN / ASNR), classe 1 (faible) à 3 (significatif) ;
      zonage_sismique : zone sismique réglementaire (décret 2010-1255), 1 (très faible) à 5 (forte) ;
      ssp/instructions et ssp/conclusions_sis : sites et sols pollués appelant une action des pouvoirs publics
        (ex-BASOL) et secteurs d'information sur les sols (SIS) ;
      ssp/casias : anciennes activités industrielles ou de service (inventaire historique CASIAS, ex-BASIAS) ;
      mvt : mouvements de terrain recensés (BDMvt, BRGM) : glissements, éboulements, effondrements, coulées.
  - Géorisques, installations classées pour la protection de l'environnement (ICPE), fichier national
    -> sources/georisques/icpe.csv (actualiser.py le télécharge) : établissements Seveso seuil haut et seuil bas.
Distances à vol d'oiseau depuis la mairie (base/alti.json).

Usage : python3 -I pipeline/scripts/ind_georisques.py
Sortie : georisques.json
"""
import csv, hashlib, io, json, math, os, sys, time, urllib.request
from collections import defaultdict
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from ind_argiles import l93  # noqa: E402

DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
OUT = os.path.join(DATA, "georisques.json")
API = "https://www.georisques.gouv.fr/api/v1/"
UA = {"User-Agent": "etude-communes/1.0 (script de données publiques)"}


CACHE = os.path.join(DATA, "sources", "georisques", "api", date.today().isoformat())  # réponses du jour (reprise)


def get(chemin):
    fichier = os.path.join(CACHE, hashlib.sha1(chemin.encode()).hexdigest()[:20] + ".json")
    if os.path.exists(fichier):
        return json.load(open(fichier, encoding="utf-8"))
    for essai in range(8):
        try:
            time.sleep(0.15)
            with urllib.request.urlopen(urllib.request.Request(API + chemin, headers=UA), timeout=90) as r:
                d = json.loads(r.read())
            os.makedirs(CACHE, exist_ok=True)
            with open(fichier, "w", encoding="utf-8") as f:
                json.dump(d, f)
            return d
        except Exception as e:
            if essai == 7:
                raise
            print("   nouvel essai :", chemin[:70], str(e)[:60], flush=True)
            time.sleep(5 * (essai + 1))


def pages(chemin, param_page="page"):
    p = 1
    while True:
        d = get(f"{chemin}&{param_page}={p}")
        yield from d.get("data") or []
        if p >= (d.get("total_pages") or 1):
            return
        p += 1


def par_lots(codes, endpoint, champ):
    """Valeur maximale de `champ` par commune, par lots de 10 codes (limite de l'API)."""
    out, codes = {}, sorted(codes)
    for i in range(0, len(codes), 10):
        for x in pages(f"{endpoint}?code_insee={','.join(codes[i:i + 10])}&page_size=100"):
            try:
                v = int(x[champ])
            except (KeyError, TypeError, ValueError):
                continue
            c = x.get("code_insee")
            if c in codes:
                out[c] = max(out.get(c, 0), v)
    return out


def seveso(codes, alti):
    sites = []
    with open(os.path.join(DATA, "sources", "georisques", "icpe.csv"), "rb") as f:
        brut = f.read()
    try:
        texte = brut.decode("utf-8")
    except UnicodeDecodeError:
        texte = brut.decode("latin-1")
    for r in csv.DictReader(io.StringIO(texte), delimiter=";"):
        if r.get("seveso") not in ("1", "2") or r.get("code_epsg") != "2154":
            continue
        if "cess" in (r.get("etat_activite") or "").lower():   # activité cessée
            continue
        try:
            sites.append((float(r["x"]), float(r["y"]), r["nom_ets"].strip(), r["commune"].strip(), r["seveso"]))
        except (TypeError, ValueError):
            pass
    out = {}
    for c in codes:
        x0, y0 = l93(alti[c]["lon"], alti[c]["lat"])
        best = {}
        for x, y, nom, commune, s in sites:
            d = math.hypot(x - x0, y - y0)
            for cle in ("tous", s):
                if cle not in best or d < best[cle][0]:
                    best[cle] = (d, nom, commune, s)
        if "tous" in best:
            d, nom, commune, s = best["tous"]
            out[c] = {"seveso_km": round(d / 1000, 1), "seveso_nom": f"{nom} ({commune})".replace(" ()", ""),
                      "seveso_haut": s == "1"}
            if "1" in best:
                out[c]["seveso_haut_km"] = round(best["1"][0] / 1000, 1)
    return out, len(sites)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    alti = json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8"))
    codes = set(alti)
    deps = sorted({c[:2] for c in codes})
    out = defaultdict(dict)

    sev, n_sites = seveso(codes, alti)
    for c, v in sev.items():
        out[c].update(v)
    print("Seveso :", n_sites, "établissements en activité en métropole")

    for c, v in par_lots(codes, "radon", "classe_potentiel").items():
        out[c]["radon"] = v
    print("radon :", sum("radon" in v for v in out.values()), "communes")
    for c, v in par_lots(codes, "zonage_sismique", "code_zone").items():
        out[c]["sismique"] = v
    print("zonage sismique :", sum("sismique" in v for v in out.values()), "communes")

    pollues, casias, mvt = defaultdict(set), defaultdict(int), defaultdict(int)
    for d in deps:
        for x in pages(f"ssp/instructions?code_departement={d}&page_size=100"):
            pollues[x.get("code_insee")].add(x.get("identifiant_ssp"))
        for x in pages(f"ssp/conclusions_sis?code_departement={d}&page_size=100"):
            pollues[x.get("code_insee")].add(x.get("identifiant_ssp"))
        for x in pages(f"ssp/casias?code_departement={d}&page_size=100"):
            casias[x.get("code_insee")] += 1
        for x in pages(f"mvt?departement={d}&page_size=100"):
            mvt[x.get("code_insee")] += 1
        print("  ", d, "sols pollués et mouvements de terrain")
    for c in codes:
        out[c].update({"sites_pollues": len(pollues.get(c, ())), "casias": casias.get(c, 0), "mvt": mvt.get(c, 0)})

    meta = {
        "sources": {
            "radon": "Géorisques (IRSN / ASNR), potentiel radon de la commune : 1 faible, 2 faible avec facteurs aggravants, 3 significatif",
            "sismique": "Géorisques, zonage sismique réglementaire (décret 2010-1255) : 1 très faible à 5 forte",
            "seveso_km": "Géorisques, installations classées : distance de la mairie à l'établissement Seveso (seuil haut ou bas) en activité le plus proche",
            "sites_pollues": "Géorisques, sites et sols pollués appelant une action des pouvoirs publics (ex-BASOL) et secteurs d'information sur les sols (SIS)",
            "casias": "Géorisques, inventaire historique des anciennes activités industrielles et de service (CASIAS)",
            "mvt": "Géorisques / BRGM, base des mouvements de terrain (BDMvt) : événements recensés dans la commune",
        },
        "licence": "Licence Ouverte 2.0", "genere": date.today().isoformat(),
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": dict(sorted(out.items()))}, f, ensure_ascii=False, separators=(",", ":"))
    print(OUT, len(out), "communes")
    for c in ("44132", "29019", "38185", "26347", "85194", "07324"):
        print(" ", c, out.get(c))


if __name__ == "__main__":
    main()
