"""Download a DTM grid (IGN RGE ALTI, layer ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES)
from the public IGN Geoplateforme WMS-R as raw float32 BIL tiles, cached in relief_cache/dem/.
Grid: lon 3.81..6.75 (6 tiles x 700 px, 0.0007 deg ~55 m), lat 44.44..46.12 (4 tiles x 840 px, 0.0005 deg ~56 m).
Usage: python3 -I relief_dl_dem.py <cache_dir>
"""
import os, sys, time, urllib.request, json

CACHE = sys.argv[1]
os.makedirs(CACHE, exist_ok=True)
LON0, LAT1 = 3.81, 46.12  # 3.81 : ouest de l'Ardèche et de la Haute-Loire (Tain-Tournon), horizon 25 km compris
TW, TH = 0.49, 0.42
NX, NY = 700, 840
NTX, NTY = 6, 4
URL = ("https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap"
       "&LAYERS=ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES&STYLES=&CRS=EPSG:4326"
       "&BBOX={s:.4f},{w:.4f},{n:.4f},{e:.4f}&WIDTH={nx}&HEIGHT={ny}&FORMAT=image/x-bil;bits=32")
meta = {"layer": "ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES", "lon0": LON0, "lat1": LAT1,
        "tw": TW, "th": TH, "nx": NX, "ny": NY, "ntx": NTX, "nty": NTY, "tiles": []}
for ty in range(NTY):
    for tx in range(NTX):
        w = LON0 + tx * TW; e = w + TW
        n = LAT1 - ty * TH; s = n - TH
        fn = os.path.join(CACHE, f"tile_{ty}_{tx}.bil")
        meta["tiles"].append({"ty": ty, "tx": tx, "file": os.path.basename(fn), "bbox": [w, s, e, n]})
        if os.path.exists(fn) and os.path.getsize(fn) == NX * NY * 4:
            continue
        url = URL.format(s=s, w=w, n=n, e=e, nx=NX, ny=NY)
        for attempt in range(4):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "generic-client"})
                data = urllib.request.urlopen(req, timeout=180).read()
                if len(data) != NX * NY * 4:
                    raise RuntimeError(f"bad size {len(data)}: {data[:200]!r}")
                with open(fn + ".tmp", "wb") as f:
                    f.write(data)
                os.replace(fn + ".tmp", fn)
                print("ok", fn, flush=True)
                break
            except Exception as ex:
                print("retry", fn, ex, flush=True)
                time.sleep(5 * (attempt + 1))
        else:
            sys.exit("failed " + fn)
        time.sleep(1.5)
with open(os.path.join(CACHE, "meta.json"), "w") as f:
    json.dump(meta, f, indent=1)
