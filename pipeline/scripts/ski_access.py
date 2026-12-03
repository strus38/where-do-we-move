"""Acces aux stations de ski alpin pour les communes de l'Isere (38) et autour de Tain-Tournon (26, 07, 42, 43, 69).

Usage : python3 -I pipeline/scripts/ski_access.py
Entrees : base/alti.json, base/geo/pts_38.json,
          ref/stations_ski.json (ref_ski.py : OpenSkiMap / OpenStreetMap),
          ref/montagne.json (ref_montagne.py : liste officielle loi Montagne)
Sorties : ski.json ; cache brut OSRM dans osrm_cache_ski/
Temps de route : OSRM demo (router.project-osrm.org, profil voiture, sans conditions hivernales),
mairie -> gare aval des remontees. Repli si OSRM echoue : orthodromie x 1.5 a 45 km/h ("estime").
Limites : routes fermees l'hiver (cols) et lacets non modelises par OSRM.
"""
import json, math, os, sys, time, hashlib, urllib.request, urllib.error

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")

CACHE = os.path.join(ROOT, "osrm_cache_ski")
OSRM = "https://router.project-osrm.org/table/v1/driving/"
UA = "commune-access-study/1.0 (python-urllib)"
DEPS = ("38", "26", "07", "42", "43", "69")
SEUIL_ALT = 600     # m : montagne = zone loi Montagne ET mairie au-dessus de ce seuil
ALT_HAUTE = 1800    # m : domaine « haut » (sommet au-dessus), indicateur d'enneigement
FILTRES = {
    "tout": lambda s: True,
    "3": lambda s: s["remontees"] >= 3,
    "10": lambda s: s["remontees"] >= 10,
    "haut": lambda s: (s["alt_max"] or 0) >= ALT_HAUTE,
}
RAYON_KM = 40       # communes non-montagne traitees si une station est a moins de 40 km
MAX_COORDS = 100
DEST_RAYON = 55     # stations envoyees a OSRM pour un lot : a moins de 55 km d'une source du lot

os.makedirs(CACHE, exist_ok=True)


def gc_km(lon1, lat1, lon2, lat2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def estime_min(km):
    return km * 1.5 / 45 * 60


STATS = {"requetes_osrm": 0, "requetes_cache": 0, "requetes_echec": 0}


def osrm_table(srcs, dsts):
    coords = srcs + dsts
    path = ";".join("%.5f,%.5f" % c for c in coords)
    q = "?sources=%s&destinations=%s&annotations=duration,distance" % (
        ";".join(str(i) for i in range(len(srcs))),
        ";".join(str(i) for i in range(len(srcs), len(coords))))
    url = OSRM + path + q
    fn = os.path.join(CACHE, hashlib.sha1(url.encode()).hexdigest()[:16] + ".json")
    if os.path.exists(fn):
        STATS["requetes_cache"] += 1
        with open(fn) as f:
            return json.load(f)
    data = None
    for attempt in range(4):
        time.sleep(1.5 if attempt == 0 else 5 * attempt)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = json.loads(r.read().decode())
            if data.get("code") == "Ok":
                break
            print("OSRM code", data.get("code"), data.get("message"), flush=True)
            data = None
        except (urllib.error.URLError, OSError, ValueError) as e:
            print("OSRM erreur", attempt, e, flush=True)
    STATS["requetes_osrm"] += 1
    if data is None:
        STATS["requetes_echec"] += 1
        return None
    with open(fn, "w") as f:
        json.dump(data, f)
    return data


def main():
    alti = json.load(open(os.path.join(ROOT, "base", "alti.json"), encoding="utf-8"))
    noms = {}
    for d in DEPS:
        for c in json.load(open(os.path.join(ROOT, "base", "geo", f"pts_{d}.json"), encoding="utf-8")):
            if c["code"] in alti:  # départements pris en partie : seulement le périmètre étudié
                noms[c["code"]] = c["nom"]
    ref_ski = json.load(open(os.path.join(ROOT, "ref", "stations_ski.json"), encoding="utf-8"))
    ref_mont = json.load(open(os.path.join(ROOT, "ref", "montagne.json"), encoding="utf-8"))
    stations = ref_ski["stations"]
    # un point d'accès = (index station, lat, lon)
    points = [(i, la, lo) for i, s in enumerate(stations) for la, lo, _ in s["acces"]]
    codes = sorted(noms)

    com = {}
    for c in codes:
        a = alti[c]
        zone = c in ref_mont["communes"]
        com[c] = {"nom": noms[c], "alt": a["alt"], "lon": a["lon"], "lat": a["lat"],
                  "zone_montagne": zone, "montagne": zone and a["alt"] >= SEUIL_ALT}

    def dmin(c):
        x = com[c]
        return min(gc_km(x["lon"], x["lat"], lo, la) for _, la, lo in points)
    todo = [c for c in codes if com[c]["montagne"] or dmin(c) <= RAYON_KM]
    todo.sort(key=lambda c: (round(com[c]["lat"] / 0.12), com[c]["lon"]))

    res = {c: {} for c in codes}       # code -> index station -> (min, km, src)
    snap_src = {}

    def garder(c, si, val):
        if si not in res[c] or val[0] < res[c][si][0]:
            res[c][si] = val

    i = 0
    batch_src = 50
    while i < len(todo):
        batch = todo[i:i + batch_src]
        i += batch_src
        dst = [p for p in points if min(gc_km(com[c]["lon"], com[c]["lat"], p[2], p[1]) for c in batch) <= DEST_RAYON]
        maxd = MAX_COORDS - len(batch)
        for k in range(0, len(dst), maxd):
            dchunk = dst[k:k + maxd]
            data = osrm_table([(com[c]["lon"], com[c]["lat"]) for c in batch], [(p[2], p[1]) for p in dchunk])
            for si_, c in enumerate(batch):
                for di, (sidx, la, lo) in enumerate(dchunk):
                    dur = dist = None
                    if data:
                        dur = data["durations"][si_][di]
                        dist = data["distances"][si_][di]
                        snap_src[c] = data["sources"][si_].get("distance")
                    if dur is None:
                        g = gc_km(com[c]["lon"], com[c]["lat"], lo, la)
                        garder(c, sidx, (estime_min(g), g * 1.5, "estime"))
                    else:
                        garder(c, sidx, (dur / 60, (dist or 0) / 1000, "osrm"))
        print("lot", min(i, len(todo)), "/", len(todo), flush=True)

    for c in codes:  # communes hors rayon : estimation simple
        if not res[c]:
            for sidx, la, lo in points:
                g = gc_km(com[c]["lon"], com[c]["lat"], lo, la)
                garder(c, sidx, (estime_min(g), g * 1.5, "estime"))

    out_c = {}
    for c in codes:
        x = com[c]
        lst = sorted((v[0], v[1], v[2], stations[sidx]) for sidx, v in res[c].items())
        rec = {k: x[k] for k in ("nom", "alt", "zone_montagne", "montagne")}
        for cle, filtre in FILTRES.items():
            t = next((t for t in lst if filtre(t[3])), None)
            rec["station_" + cle] = None if t is None else {
                "nom": t[3]["nom"], "minutes": round(t[0], 1), "km": round(t[1], 1), "source": t[2],
                "remontees": t[3]["remontees"], "km_pistes": t[3]["km_pistes"], "alt_max": t[3]["alt_max"]}
        rec["stations_45"] = [[t[3]["nom"], round(t[0], 1)] for t in lst if t[0] <= 45]
        if snap_src.get(c) is not None and snap_src[c] > 1500:
            rec["alerte"] = "mairie loin du reseau routier (%d m)" % snap_src[c]
        out_c[c] = rec

    meta = {"date": time.strftime("%Y-%m-%d"),
            "source_temps": "OSRM demo router.project-osrm.org (voiture, sans neige ni trafic), mairie -> gare aval",
            "repli": "orthodromie x1.5 a 45 km/h, source='estime'",
            "stations": ref_ski["meta"], "montagne": ref_mont["meta"],
            "montagne_regle": "commune classee loi Montagne ET mairie >= %d m" % SEUIL_ALT,
            "filtres": {"tout": ">= 1 remontee", "3": ">= 3 remontees", "10": ">= 10 remontees",
                        "haut": "sommet du domaine >= %d m" % ALT_HAUTE},
            "stats": STATS}
    with open(os.path.join(ROOT, "ski.json"), "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": out_c}, f, ensure_ascii=False, indent=1)
    print("routees:", len(todo), STATS)


if __name__ == "__main__":
    main()
