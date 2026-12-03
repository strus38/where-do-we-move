"""Moyennes mensuelles 2011-2025 par station (MENSQ Météo-France), pour la carte régionale.
Usage: python3 -I build_regions_stations.py <dossier_raw> <sortie.json>"""
import csv, gzip, json, os, sys, collections, statistics

RAW, OUT = sys.argv[1], sys.argv[2]
Y0, Y1 = 2011, 2025
MIN_YEARS = 10      # un mois doit être renseigné au moins 10 années sur 15
MIN_YEARS_SUN = 6   # ensoleillement : seuil assoupli (séries plus lacunaires)
FIELDS = {"TM": "tm", "TX": "tx", "TN": "tn", "INST": "sun", "NBSIGMA80": "sunny",
          "RR": "rr", "NBJRR1": "rdays", "NBJGELEE": "frost"}

vals = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(list)))
meta = {}
for fn in sorted(os.listdir(RAW)):
    if not fn.endswith(".csv.gz"):
        continue
    dep = fn.split("_")[1]
    with gzip.open(os.path.join(RAW, fn), "rt", encoding="utf-8", errors="replace") as f:
        for row in csv.DictReader(f, delimiter=";"):
            ym = row["AAAAMM"]
            y, m = int(ym[:4]), int(ym[4:])
            if not (Y0 <= y <= Y1):
                continue
            st = row["NUM_POSTE"]
            meta[st] = dict(name=row["NOM_USUEL"].strip(), lat=round(float(row["LAT"]), 4),
                            lon=round(float(row["LON"]), 4), alt=int(float(row["ALTI"] or 0)), dep=dep)
            for src, key in FIELDS.items():
                v = (row.get(src) or "").strip()
                if v:
                    vals[st][key][m].append(float(v))

stations = []
for st, d in vals.items():
    monthly, partial = {}, []
    for key, bym in d.items():
        nmin = min(len(bym.get(m, [])) for m in range(1, 13))
        if nmin < MIN_YEARS:
            if key in ("sun", "sunny") and nmin >= MIN_YEARS_SUN:
                partial.append(key)
            else:
                continue
        mm = [statistics.fmean(bym[m]) for m in range(1, 13)]
        if key == "sun":
            mm = [x / 60 for x in mm]  # minutes -> heures
        monthly[key] = [round(x, 2) for x in mm]
    if not monthly:
        continue
    stations.append(dict(id=st, **meta[st], partial=partial, monthly=monthly))

json.dump(dict(period=[Y0, Y1], stations=stations), open(OUT, "w"), ensure_ascii=False, separators=(",", ":"))
cnt = collections.Counter(k for s in stations for k in s["monthly"])
print("stations", len(stations), dict(cnt))
