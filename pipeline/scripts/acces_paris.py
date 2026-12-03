#!/usr/bin/env python3
"""Acces a Paris par commune : temps de route (OSRM demo) vers gares TGV / aeroports,
porte-a-porte Paris (voiture + TGV), criteres acces_1h et ideal_430.

Usage : python3 -I acces_paris.py
Entrees : base/alti.json, base/geo/pts_XX.json,
          ref/gares_paris.json (ref_gares.py, horaires SNCF GTFS),
          ref/aeroports.json (ref_aeroports.py, DGAC + OurAirports)
Sorties : acces.json ; cache brut OSRM dans osrm_cache/

Hypotheses (parametres, pas des donnees) : MARGE_GARE et DERNIER_KM ci-dessous.
"""
import json, math, os, time, hashlib, urllib.request, urllib.error

ROOT = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
CACHE = os.path.join(ROOT, "osrm_cache")
OSRM = "https://router.project-osrm.org/table/v1/driving/"
UA = "commune-access-study/1.0 (python-urllib)"
MARGE_GARE = 15      # min : stationnement / marge avant le train
DERNIER_KM = 30      # min : dernier trajet dans Paris
SEUIL_IDEAL = 270    # 4 h 30
FALLBACK_K = 1.35    # coefficient de detour
FALLBACK_KMH = 65.0

SEUIL_FREQUENT = 5   # trains directs/jour pour la variante « gare bien desservie »


def charger_refs():
    g = json.load(open(os.path.join(ROOT, "ref", "gares_paris.json"), encoding="utf-8"))
    a = json.load(open(os.path.join(ROOT, "ref", "aeroports.json"), encoding="utf-8"))
    gares = [dict(nom=x["nom"], lat=x["lat"], lon=x["lon"], tgv_paris_min=x["min_paris"],
                  trains_jour=x["trains_jour"], regions=x["zones"], types=x["types"]) for x in g["gares"]]
    aeros = [dict(nom=x["nom"], oaci=x["oaci"], lat=x["lat"], lon=x["lon"], vols_reguliers=x["vols_reguliers"],
                  paris_flights=x["vols_paris"], pax_annee=x["pax_annee"], regions=x["zones"])
             for x in a["aeroports"] if x["pax_annee"] > 0]
    return gares, aeros, {"gares": g["meta"], "aeroports": a["meta"]}


# Iles sans pont (communes insulaires membres de l'Association des iles du Ponant, dans nos departements) :
# Brehat, Batz, Sein, Molene, Ouessant, Groix, Belle-Ile (4 communes), Houat, Hoedic, Ile-aux-Moines, Arz, Yeu.
# Source : Association les iles du Ponant (https://clean-energy-islands.ec.europa.eu/supporting-organisations/association-les-iles-du-ponant).
ILES_SANS_PONT = {"22016", "29082", "29083", "29084", "29155", "56009", "56069", "56085", "56086",
                  "56087", "56088", "56114", "56152", "56241", "85113"}

DEP_REGION = {"22": "bzh", "29": "bzh", "35": "bzh", "56": "bzh", "85": "vendee", "38": "isere",
              "44": "bzh", "53": "bzh", "50": "bzh",  # 44, 53, 50 : communes ajoutées autour de Rennes
              "26": "rhone", "07": "rhone", "42": "rhone", "43": "rhone", "69": "rhone"}  # autour de Tain-Tournon


def gc_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def osrm_table(srcs, dsts):
    """srcs, dsts : listes de (lon, lat). Retourne (durations, distances, src_snap) ou None."""
    coords = srcs + dsts
    path = ";".join("%.5f,%.5f" % c for c in coords)
    q = "?sources=%s&destinations=%s&annotations=duration,distance" % (
        ";".join(str(i) for i in range(len(srcs))),
        ";".join(str(len(srcs) + j) for j in range(len(dsts))))
    url = OSRM + path + q
    key = hashlib.sha1(url.encode()).hexdigest()[:16]
    fn = os.path.join(CACHE, key + ".json")
    if os.path.exists(fn):
        with open(fn) as f:
            data = json.load(f)
    else:
        data = None
        for attempt in range(4):
            time.sleep(1.5 if attempt == 0 else 5 * attempt)
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=60) as r:
                    data = json.loads(r.read().decode())
                if data.get("code") == "Ok":
                    with open(fn, "w") as f:
                        json.dump({"url": url, **data}, f)
                    break
                print("OSRM code", data.get("code"), data.get("message"))
                data = None
            except (urllib.error.URLError, OSError, ValueError) as e:
                print("OSRM erreur", attempt, e)
        if data is None:
            return None
    snaps = [s.get("distance") for s in data["sources"]]
    return data["durations"], data["distances"], snaps


def main():
    os.makedirs(CACHE, exist_ok=True)
    alti = json.load(open(os.path.join(ROOT, "base/alti.json"), encoding="utf-8"))
    noms = {}
    for d in DEP_REGION:
        for c in json.load(open(os.path.join(ROOT, "base/geo/pts_%s.json" % d), encoding="utf-8")):
            noms[c["code"]] = c["nom"]

    gares, aeros, refs_meta = charger_refs()

    out = {}
    stats = {"requetes_osrm": 0, "requetes_echec": 0, "paires_estimees": 0, "paires_total": 0}
    for region in ("bzh", "vendee", "isere", "rhone"):
        dests = [("g", i, g) for i, g in enumerate(gares) if region in g["regions"]] + \
                [("a", i, a) for i, a in enumerate(aeros) if region in a["regions"]]
        codes = sorted(c for c in alti if DEP_REGION[c[:2]] == region)
        per = max(1, 98 - len(dests))
        for k in range(0, len(codes), per):
            batch = codes[k:k + per]
            srcs = [(alti[c]["lon"], alti[c]["lat"]) for c in batch]
            dsts = [(d[2]["lon"], d[2]["lat"]) for d in dests]
            res = osrm_table(srcs, dsts)
            stats["requetes_osrm"] += 1
            if res is None:
                stats["requetes_echec"] += 1
            for si, c in enumerate(batch):
                rec = out.setdefault(c, {"nom": noms.get(c, ""), "dep": c[:2], "_g": {}, "_a": {}, "snap_m": None})
                if res:
                    rec["snap_m"] = round(res[2][si]) if res[2][si] is not None else None
                for di, (kind, idx, d) in enumerate(dests):
                    stats["paires_total"] += 1
                    dur = res[0][si][di] if res else None
                    dist = res[1][si][di] if res else None
                    if dur is None:
                        km = gc_km(alti[c]["lat"], alti[c]["lon"], d["lat"], d["lon"]) * FALLBACK_K
                        mins, src, km_r = km / FALLBACK_KMH * 60, "estime", km
                        stats["paires_estimees"] += 1
                    else:
                        mins, src, km_r = dur / 60, "osrm", (dist or 0) / 1000
                    rec["_g" if kind == "g" else "_a"][idx] = (mins, km_r, src)
            print(region, k + len(batch), "/", len(codes), "ok" if res else "FALLBACK", flush=True)

    communes = {}
    for c in sorted(out):
        rec = out[c]
        gd, ad = rec["_g"], rec["_a"]
        gi = min(gd, key=lambda i: gd[i][0])
        freq = [i for i in gd if gares[i]["trains_jour"] >= SEUIL_FREQUENT]
        gf = min(freq, key=lambda i: gd[i][0]) if freq else None
        # porte-a-porte
        best = min(gd, key=lambda i: gd[i][0] + MARGE_GARE + gares[i]["tgv_paris_min"] + DERNIER_KM)
        pap = gd[best][0] + MARGE_GARE + gares[best]["tgv_paris_min"] + DERNIER_KM
        ai = min(ad, key=lambda i: ad[i][0])
        qual = [i for i in ad if aeros[i]["vols_reguliers"] or aeros[i]["paris_flights"]]
        aq = min(qual, key=lambda i: ad[i][0]) if qual else None
        ap = [i for i in ad if aeros[i]["paris_flights"]]
        apar = min(ap, key=lambda i: ad[i][0]) if ap else None
        tgv1h = gd[gi][0] <= 60
        aero1h = aq is not None and ad[aq][0] <= 60
        aerop1h = apar is not None and ad[apar][0] <= 60
        sources = {v[2] for v in list(gd.values()) + list(ad.values())}
        flags = []
        ile = c in ILES_SANS_PONT
        if ile:
            flags.append("ile_sans_pont : temps OSRM (ferry/accrochage continent) non fiables ; criteres forces a False")
            tgv1h = aero1h = aerop1h = False
        if rec["snap_m"] is not None and rec["snap_m"] > 2000:
            flags.append("point mairie loin du reseau routier (%d m)" % rec["snap_m"])
        communes[c] = {
            "nom": rec["nom"], "dep": rec["dep"],
            "gare_tgv_proche": gares[gi]["nom"], "gare_tgv_min": round(gd[gi][0]), "gare_tgv_km": round(gd[gi][1], 1),
            "gare_tgv_trains_jour": gares[gi]["trains_jour"],
            "gare_frequente": gares[gf]["nom"] if gf is not None else None,
            "gare_frequente_min": round(gd[gf][0]) if gf is not None else None,
            "aeroport_proche": aeros[ai]["nom"], "aeroport_min": round(ad[ai][0]),
            "aeroport_paris_flights": aeros[ai]["paris_flights"],
            "aeroport_qualifiant": aeros[aq]["nom"] if aq is not None else None,
            "aeroport_qualifiant_min": round(ad[aq][0]) if aq is not None else None,
            "aeroport_vols_paris": aeros[apar]["nom"] if apar is not None else None,
            "aeroport_vols_paris_min": round(ad[apar][0]) if apar is not None else None,
            "acces_1h": tgv1h or aero1h,
            "acces_1h_strict": tgv1h or aerop1h,
            "acces_1h_min": round(min([gd[gi][0]] + ([ad[aq][0]] if aq is not None else []))),
            "acces_1h_par": ("tgv" if tgv1h else "") + ("+" if tgv1h and aero1h else "") + ("aeroport" if aero1h else ""),
            "porte_a_porte_paris_min": round(pap),
            "porte_a_porte_gare": gares[best]["nom"],
            "porte_a_porte_route_min": round(gd[best][0]),
            "ideal_430": (pap <= SEUIL_IDEAL) and not ile,
            "source_temps": "osrm" if sources == {"osrm"} else ("estime" if sources == {"estime"} else "mixte"),
            "flags": flags,
        }

    meta = {
        "methode": "OSRM demo (router.project-osrm.org) table driving ; repli grand-cercle x%.2f a %d km/h" % (FALLBACK_K, FALLBACK_KMH),
        "porte_a_porte": "route + %d min marge + TGV direct le plus rapide + %d min dernier trajet Paris" % (MARGE_GARE, DERNIER_KM),
        "seuil_ideal_min": SEUIL_IDEAL,
        "acces_1h": "gare avec train direct Paris <= 60 min OU aeroport a vols reguliers (ou vols Paris) <= 60 min",
        "acces_1h_strict": "gare TGV directe <= 60 min OU aeroport avec vols reguliers vers Paris <= 60 min",
        "stats": stats,
        "sources": refs_meta,
        "gare_frequente": "gare avec >= %d trains directs/jour vers Paris" % SEUIL_FREQUENT,
        "genere": time.strftime("%Y-%m-%d %H:%M"),
    }
    with open(os.path.join(ROOT, "acces.json"), "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "gares": gares, "aeroports": aeros, "communes": communes}, f,
                  ensure_ascii=False, indent=1)
    print(json.dumps(stats))


if __name__ == "__main__":
    main()
