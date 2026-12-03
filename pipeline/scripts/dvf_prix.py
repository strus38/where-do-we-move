#!/usr/bin/env python3
"""Statistiques de prix des maisons par commune a partir de DVF geolocalise (Etalab).

Usage: python3 -I dvf_prix.py <dvf_raw_dir> <base_dir> <out_json>
Fichiers attendus dans dvf_raw_dir : <annee>_<dep>.csv.gz
"""
import csv
import gzip
import json
import math
import os
import re
import sys
from collections import defaultdict, Counter
from statistics import median

raw_dir, base_dir, out_json = sys.argv[1:4]

alti = json.load(open(os.path.join(base_dir, "alti.json"), encoding="utf-8"))
noms, mairies = {}, {}
for dep in ("22", "29", "35", "38", "56", "85", "44", "53", "50", "26", "07", "42", "43", "69"):  # communes ajoutées autour de Rennes et de Tain-Tournon
    for p in json.load(open(os.path.join(base_dir, "geo", f"pts_{dep}.json"), encoding="utf-8")):
        noms[p["code"]] = p["nom"]
        m = p.get("mairie") or p.get("centre")
        mairies[p["code"]] = m["coordinates"]
for c, v in alti.items():
    mairies.setdefault(c, [v["lon"], v["lat"]])

files = sorted(f for f in os.listdir(raw_dir) if re.fullmatch(r"\d{4}_\d{2}\.csv\.gz", f))
annees = sorted({int(f[:4]) for f in files})

def fnum(s):
    try:
        return float(s.replace(",", ".")) if s else None
    except ValueError:
        return None

# --- agregation par mutation
muts = {}
stats = Counter()
max_date = ""
codes_dvf = set()
prefixe_cn = defaultdict(Counter)  # ancien code -> Counter(nouveau code)
for f in files:
    with gzip.open(os.path.join(raw_dir, f), "rt", encoding="utf-8", newline="") as fh:
        for r in csv.DictReader(fh):
            stats["lignes"] += 1
            if r["nature_mutation"] != "Vente":
                continue
            mid = r["id_mutation"]
            m = muts.get(mid)
            if m is None:
                m = muts[mid] = {
                    "date": r["date_mutation"], "val": fnum(r["valeur_fonciere"]),
                    "communes": Counter(), "anciens": set(), "maisons": set(),
                    "autres": set(), "terrain": set(), "vals": set(),
                }
            if r["date_mutation"] > max_date:
                max_date = r["date_mutation"]
            m["vals"].add(r["valeur_fonciere"])
            m["communes"][r["code_commune"]] += 1
            codes_dvf.add(r["code_commune"])
            pid = r["id_parcelle"]
            if len(pid) == 14 and pid[5:8] != "000":
                # parcelle d'une commune nouvelle : <code nouveau><suffixe ancienne commune>...
                prefixe_cn[pid[:2] + pid[5:8]][pid[:5]] += 1
            if r["ancien_code_commune"]:
                m["anciens"].add(r["ancien_code_commune"])
            t = r["type_local"]
            if t == "Maison":
                if r["longitude"] and "lonlat" not in m:
                    m["lonlat"] = (float(r["longitude"]), float(r["latitude"]))
                m["maisons"].add((r["id_parcelle"], r["surface_reelle_bati"], r["nombre_pieces_principales"]))
            elif t and t != "Dépendance":
                m["autres"].add(t)
            st = fnum(r["surface_terrain"])
            if st:
                # une meme parcelle/culture est repetee pour chaque local -> dedoublonnage
                m["terrain"].add((r["id_parcelle"], r["code_nature_culture"],
                                  r["code_nature_culture_speciale"], st))

stats["mutations_vente"] = len(muts)

ventes = []
for mid, m in muts.items():
    if len(m["maisons"]) != 1:
        if m["maisons"]:
            stats["rejet_plusieurs_maisons"] += 1
        continue
    stats["mutations_1_maison"] += 1
    if m["autres"]:
        stats["rejet_autres_locaux"] += 1
        continue
    if len(m["vals"]) > 1:
        stats["rejet_valeurs_multiples"] += 1
        continue
    surf = fnum(next(iter(m["maisons"]))[1])
    prix = m["val"]
    terrain = sum(x[3] for x in m["terrain"])
    if prix is None or surf is None:
        stats["rejet_donnees_manquantes"] += 1
        continue
    if prix < 50_000 or prix > 3_000_000:
        stats["rejet_prix"] += 1
        continue
    if surf < 30:
        stats["rejet_surface"] += 1
        continue
    pm2 = prix / surf
    if pm2 < 500 or pm2 > 15000:
        stats["rejet_prix_m2"] += 1
        continue
    code = m["communes"].most_common(1)[0][0]
    ventes.append({"code": code, "anciens": m["anciens"], "annee": int(m["date"][:4]), "mois": m["date"][:7],
                   "prix": prix, "surf": surf, "terrain": terrain, "pm2": pm2,
                   "lonlat": m.get("lonlat"), "pid": next(iter(m["maisons"]))[0]})
stats["ventes_retenues"] = len(ventes)

# --- rattachement aux codes de alti.json (COG recent)
# DVF peut utiliser d'anciens codes (communes nouvelles creees apres le millesime DVF)
# ou un code parent pour des communes retablies (ex. defusion). On rattache alors la
# vente par point-dans-polygone (geojson com_XX) a partir des coordonnees de la parcelle.
polys = []  # (code, bbox, [rings])
for dep in ("22", "29", "35", "38", "56", "85", "44", "53", "50", "26", "07", "42", "43", "69"):  # communes ajoutées autour de Rennes et de Tain-Tournon
    chemin = os.path.join(base_dir, "geo", f"com_{dep}.geojson")
    if not os.path.exists(chemin):  # actualisation automatique : contours téléchargés dans sources/geo/
        chemin = os.path.join(base_dir, "..", "sources", "geo", f"com_{dep}.geojson")
    for ft in json.load(open(chemin, encoding="utf-8"))["features"]:
        if ft["properties"]["code"] not in alti:  # départements voisins : seulement les communes étudiées
            continue
        g = ft["geometry"]
        parts = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        rings = [ring for part in parts for ring in part]
        xs = [pt[0] for ring in rings for pt in ring]
        ys = [pt[1] for ring in rings for pt in ring]
        polys.append((ft["properties"]["code"], (min(xs), min(ys), max(xs), max(ys)), rings))

def pip(lon, lat, rings):
    inside = False
    for ring in rings:  # regle pair-impair sur tous les anneaux (trous inclus)
        n = len(ring)
        j = n - 1
        for i in range(n):
            xi, yi = ring[i][0], ring[i][1]
            xj, yj = ring[j][0], ring[j][1]
            if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
                inside = not inside
            j = i
    return inside

def locate(lonlat):
    lon, lat = lonlat
    for code, (x0, y0, x1, y1), rings in polys:
        if x0 <= lon <= x1 and y0 <= lat <= y1 and pip(lon, lat, rings):
            return code
    return None

orphelins = {c for c in alti if c not in codes_dvf}  # codes COG absents de DVF
orph_bbox = [b for code, b, _ in polys if code in orphelins]

def near_orphan(lonlat):
    lon, lat = lonlat
    return any(x0 <= lon <= x1 and y0 <= lat <= y1 for x0, y0, x1, y1 in orph_bbox)

par_commune = defaultdict(list)
unmatched = Counter()
remap = Counter()
for v in ventes:
    c = v["code"]
    pid = v["pid"]
    pref = pid[:2] + pid[5:8] if len(pid) == 14 and pid[5:8] != "000" else None
    orph = [a for a in v["anciens"] if a in orphelins] + ([pref] if pref in orphelins else [])
    if orph:  # commune retablie (defusion) identifiee par ancien code ou prefixe de parcelle
        remap[(c, orph[0])] += 1
        par_commune[orph[0]].append(v)
        continue
    if c not in alti or (v["lonlat"] and near_orphan(v["lonlat"])):
        loc = None
        if c not in alti and prefixe_cn.get(c):
            cand = prefixe_cn[c].most_common(1)[0][0]
            if cand in alti and cand not in orphelins:
                loc = cand
        if loc is None and v["lonlat"]:
            loc = locate(v["lonlat"])
        if loc is None and c not in alti:
            alt = [a for a in v["anciens"] if a in alti]
            loc = alt[0] if alt else None
        if loc is None:
            if c in alti:
                loc = c
            else:
                unmatched[c] += 1
                continue
        if loc != c:
            remap[(c, loc)] += 1
        c = loc
    par_commune[c].append(v)

def med(xs):
    return round(median(xs)) if xs else None

# --- liste des ventes retenues, par commune (fiche du site : « voir les ventes »)
# Sans adresse ni parcelle : les conditions d'utilisation de DVF interdisent la réidentification des personnes.
# [mois, prix €, surface bâtie m², terrain m²], de la plus récente à la plus ancienne.
with open(os.path.join(os.path.dirname(out_json), "ventes.json"), "w", encoding="utf-8") as fv:
    json.dump({"meta": {"source": "DVF (DGFiP / Etalab), ventes de maisons seules retenues pour les prix ; sans adresse",
                        "champs": ["mois", "prix", "surface", "terrain"]},
               "communes": {c: sorted(([v["mois"], round(v["prix"]), round(v["surf"]), round(v["terrain"])] for v in vs),
                                      reverse=True) for c, vs in sorted(par_commune.items())}},
              fv, ensure_ascii=False, separators=(",", ":"))

last = max(annees)
communes = {}
for c in alti:
    vs = par_commune.get(c, [])
    d = {"nom": noms.get(c), "n_ventes": len(vs)}
    if vs:
        pm2 = median(v["pm2"] for v in vs)
        d.update({
            "prix_median": med([v["prix"] for v in vs]),
            "prix_m2_median": round(pm2),
            "surface_mediane": med([v["surf"] for v in vs]),
            "terrain_median": med([v["terrain"] for v in vs]),
            "n_cible": sum(1 for v in vs if 100 <= v["surf"] <= 200 and 300 <= v["terrain"] <= 1650 and v["prix"] <= 600_000),
            "n_ideal": sum(1 for v in vs if 120 <= v["surf"] <= 200 and 300 <= v["terrain"] <= 1650 and v["prix"] <= 450_000),
        })
        par_an = {}
        for y in annees:
            ys = [v["pm2"] for v in vs if v["annee"] == y]
            if ys:
                par_an[str(y)] = {"n": len(ys), "prix_m2_median": round(median(ys))}
        d["par_annee"] = par_an
        d["prix_m2_dernier_an"] = par_an.get(str(last), {}).get("prix_m2_median")
    else:
        d.update({"prix_median": None, "prix_m2_median": None, "surface_mediane": None,
                  "terrain_median": None, "n_cible": 0, "n_ideal": 0, "par_annee": {},
                  "prix_m2_dernier_an": None})
    communes[c] = d

# --- tendance : (pm2 derniere annee) / (pm2 premiere annee) - 1 quand n>=5 sur chacune
first = min(annees)
for c, d in communes.items():
    pa = d["par_annee"]
    a, b = pa.get(str(first)), pa.get(str(last))
    d["tendance_pct"] = (round(100 * (b["prix_m2_median"] / a["prix_m2_median"] - 1), 1)
                         if a and b and a["n"] >= 5 and b["n"] >= 5 else None)

# --- lissage pour n < 5 : k=8 plus proches communes avec n>=5, poids = sqrt(n) / (1 + d_km)
def dist_km(p, q):
    lon1, lat1, lon2, lat2 = map(math.radians, (p[0], p[1], q[0], q[1]))
    a = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(a))

refs = [c for c, d in communes.items() if d["n_ventes"] >= 5]
K = 8
for c, d in communes.items():
    if d["n_ventes"] >= 5:
        d["lisse"] = False
        d["prix_m2_retenu"] = d["prix_m2_median"]
    else:
        voisins = sorted(((dist_km(mairies[c], mairies[r]), r) for r in refs if r != c))[:K]
        # inclut les ventes propres de la commune (poids = sqrt(n), distance 0)
        num = den = 0.0
        for dk, r in voisins:
            w = math.sqrt(communes[r]["n_ventes"]) / (1 + dk)
            num += w * communes[r]["prix_m2_median"]
            den += w
        if d["n_ventes"]:
            w = math.sqrt(d["n_ventes"])
            num += w * d["prix_m2_median"]
            den += w
        d["lisse"] = True
        d["prix_m2_lisse"] = round(num / den)
        d["prix_m2_retenu"] = d["prix_m2_lisse"]
        d["voisins_lissage"] = [r for _, r in voisins]
        d["dist_max_voisins_km"] = round(voisins[-1][0], 1)
    d["prix_125"] = round(d["prix_m2_retenu"] * 125 / 1000) * 1000

out = {
    "source": "DVF geolocalise (Etalab, files.data.gouv.fr/geo-dvf/latest/csv), ventes de maisons seules",
    "annees": annees,
    "date_max_mutation": max_date,
    "stats_filtrage": dict(stats),
    "ventes_non_rattachees": dict(unmatched),
    "codes_cog_absents_de_dvf": sorted(orphelins),
    "codes_remappes": {f"{a}->{b}": n for (a, b), n in sorted(remap.items())},
    "communes": communes,
}
with open(out_json, "w", encoding="utf-8") as fh:
    json.dump(out, fh, ensure_ascii=False, indent=1)

print(json.dumps({k: out[k] for k in ("annees", "date_max_mutation", "stats_filtrage", "ventes_non_rattachees", "codes_cog_absents_de_dvf", "codes_remappes")}, ensure_ascii=False, indent=1))
print("communes avec >=1 vente:", sum(1 for d in communes.values() if d["n_ventes"]),
      "| n>=5:", len(refs), "| lissees:", sum(1 for d in communes.values() if d["lisse"]),
      "| sans vente:", sum(1 for d in communes.values() if not d["n_ventes"]))
