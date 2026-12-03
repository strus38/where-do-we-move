#!/usr/bin/env python3
"""Gares avec trains directs vers Paris, calculées depuis les horaires officiels SNCF (GTFS).

Source : « Horaires SNCF » (transport.data.gouv.fr / data.gouv.fr), fichier
https://eu.ftp.opendatasoft.com/sncf/plandata/Export_OpenData_SNCF_GTFS_NewTripId.zip
Licence : ODbL (conditions SNCF Open Data).

Pour chaque gare des zones étudiées (+ marge), on cherche les trains qui s'y arrêtent puis
s'arrêtent plus loin dans une gare parisienne (sens province → Paris), sans correspondance :
  - min_paris     : trajet direct le plus rapide (minutes)
  - median_paris  : durée médiane des trajets directs
  - trains_jour   : nombre moyen de trains directs par jour vers Paris sur la période du fichier
  - types         : services (TGV INOUI, OUIGO, Intercités, TER…)
Une gare est retenue si trains_jour >= SEUIL_TRAINS_JOUR.

Usage : python3 -I pipeline/scripts/ref_gares.py [gtfs.zip] [sortie.json]
"""
import csv, io, json, os, statistics, sys, zipfile
from collections import defaultdict
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
GTFS = sys.argv[1] if len(sys.argv) > 1 else os.path.join(DATA, "sources", "sncf_gtfs", "gtfs.zip")
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(DATA, "ref", "gares_paris.json")
URL = "https://eu.ftp.opendatasoft.com/sncf/plandata/Export_OpenData_SNCF_GTFS_NewTripId.zip"

SEUIL_TRAINS_JOUR = 1.0
# Zones (lon_min, lon_max, lat_min, lat_max) : départements étudiés + environ 60 km de marge
ZONES = {
    "bzh": (-5.3, -0.5, 47.0, 49.0),
    "vendee": (-2.6, 0.6, 45.9, 47.6),
    "isere": (4.4, 6.5, 44.4, 46.0),
    "rhone": (3.5, 6.2, 44.1, 46.1),  # 50 km autour de Tain-Tournon + marge
}
PARIS_BOX = (2.22, 2.47, 48.81, 48.91)


def lire(z, nom):
    return csv.DictReader(io.TextIOWrapper(z.open(nom), encoding="utf-8-sig"))


def minutes(hhmmss):
    h, m, s = hhmmss.split(":")
    return int(h) * 60 + int(m) + int(s) / 60


def dans(box, lon, lat):
    return box[0] <= lon <= box[1] and box[2] <= lat <= box[3]


def main():
    z = zipfile.ZipFile(GTFS)
    feed = next(lire(z, "feed_info.txt"))
    areas, parent = {}, {}
    for s in lire(z, "stops.txt"):
        if s["location_type"] == "1":
            areas[s["stop_id"]] = (s["stop_name"], float(s["stop_lat"]), float(s["stop_lon"]))
        else:
            parent[s["stop_id"]] = s["parent_station"]
    paris = {a for a, (n, la, lo) in areas.items() if dans(PARIS_BOX, lo, la)}
    cand = {a: [k for k, b in ZONES.items() if dans(b, lo, la)] for a, (n, la, lo) in areas.items()}
    cand = {a: v for a, v in cand.items() if v}

    jours_service = defaultdict(int)
    for c in lire(z, "calendar_dates.txt"):
        if c["exception_type"] == "1":
            jours_service[c["service_id"]] += 1
    debut, fin = feed["feed_start_date"], feed["feed_end_date"]
    nb_jours = (date(int(fin[:4]), int(fin[4:6]), int(fin[6:])) - date(int(debut[:4]), int(debut[4:6]), int(debut[6:]))).days + 1

    trip_service = {}
    for t in lire(z, "trips.txt"):
        trip_service[t["trip_id"]] = t["service_id"]

    trajets = defaultdict(list)  # gare -> [(minutes, jours, type, gare_paris)]

    def traiter(tid, arrets):
        arrets.sort()
        jours = jours_service.get(trip_service.get(tid), 0)
        if not jours:
            return
        idx_paris = [i for i, a in enumerate(arrets) if a[1] in paris and a[4] != "1"]  # drop_off autorisé
        if not idx_paris:
            return
        ip = idx_paris[0]
        arr_paris = arrets[ip][2]
        vus = set()
        for seq, area, arr, dep, drop, pick, typ in arrets[:ip]:
            if area in cand and area not in paris and area not in vus and pick != "1":
                vus.add(area)
                trajets[area].append((arr_paris - dep, jours, typ, areas[arrets[ip][1]][0]))

    courant, arrets = None, []
    for st in lire(z, "stop_times.txt"):
        if st["trip_id"] != courant:
            if courant is not None:
                traiter(courant, arrets)
            courant, arrets = st["trip_id"], []
        sp = st["stop_id"]
        typ = sp.split("OCE", 1)[-1].rsplit("-", 1)[0] if "OCE" in sp else ""
        arrets.append((int(st["stop_sequence"]), parent.get(sp, sp), minutes(st["arrival_time"]),
                       minutes(st["departure_time"]), st.get("drop_off_type", ""), st.get("pickup_type", ""), typ))
    if courant is not None:
        traiter(courant, arrets)

    gares = []
    for area, tr in trajets.items():
        tj = sum(j for _, j, _, _ in tr) / nb_jours
        if tj < SEUIL_TRAINS_JOUR:
            continue
        nom, lat, lon = areas[area]
        durees = [m for m, _, _, _ in tr]
        rapide = min(tr)
        gares.append({
            "id": area, "nom": nom, "lat": lat, "lon": lon, "zones": cand[area],
            "min_paris": round(rapide[0]), "median_paris": round(statistics.median(durees)),
            "trains_jour": round(tj, 1), "gare_paris_rapide": rapide[3],
            "types": sorted({t for _, _, t, _ in tr if t}),
        })
    gares.sort(key=lambda g: (g["zones"][0], g["min_paris"]))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    meta = {"source": "SNCF Voyageurs, Horaires SNCF (GTFS)", "url": URL, "licence": "ODbL",
            "feed_version": feed["feed_version"], "periode": [debut, fin], "nb_jours": nb_jours,
            "regle": f"trains directs province -> gare parisienne, moyenne >= {SEUIL_TRAINS_JOUR}/jour sur la période",
            "genere": date.today().isoformat()}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "gares": gares}, f, ensure_ascii=False, indent=1)
    print(OUT, len(gares), "gares")


if __name__ == "__main__":
    main()
