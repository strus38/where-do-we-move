"""Moyennes mensuelles 2011-2025 par station de NBJTX25 / NBJTX30 (nb de jours Tmax >= 25 / 30 °C),
fichiers MENSQ Météo-France. Mêmes règles que build_regions_stations.py (copié ici) :
un mois n'est retenu que s'il est renseigné au moins MIN_YEARS années sur 15, pour les 12 mois.
Doublons (même station, même AAAAMM dans previous/latest) : on garde la dernière valeur lue.
Usage: python3 -I climat_stations_nbjtx.py <dossier_raw> <sortie.json>"""
import csv, gzip, json, os, sys, collections, statistics

RAW, OUT = sys.argv[1], sys.argv[2]
Y0, Y1 = 2011, 2025
MIN_YEARS = 10
FIELDS = {"NBJTX25": "j25", "NBJTX30": "j30", "TX": "tx"}   # tx : contrôle de cohérence seulement

raw = collections.defaultdict(dict)   # (st, key) -> {(y, m): v}
meta, dups = {}, 0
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
                    d = raw[(st, key)]
                    dups += (y, m) in d
                    d[(y, m)] = float(v)

stations = {}
for (st, key), d in raw.items():
    bym = collections.defaultdict(list)
    for (y, m), v in d.items():
        bym[m].append(v)
    if min(len(bym.get(m, [])) for m in range(1, 13)) < MIN_YEARS:
        continue
    s = stations.setdefault(st, dict(id=st, **meta[st], monthly={}, nyears={}))
    s["monthly"][key] = [round(statistics.fmean(bym[m]), 3) for m in range(1, 13)]
    s["nyears"][key] = min(len(bym[m]) for m in range(1, 13))

stations = [s for s in stations.values() if "j25" in s["monthly"] or "j30" in s["monthly"]]
json.dump(dict(period=[Y0, Y1], min_years=MIN_YEARS, stations=stations), open(OUT, "w"),
          ensure_ascii=False, separators=(",", ":"))
cnt = collections.Counter(k for s in stations for k in s["monthly"])
print("stations", len(stations), dict(cnt), "doublons", dups)
