"""Estime le climat 2011-2025 de chaque commune (Bretagne + Vendée, Isère) à partir des stations Météo-France.

Méthode, par région, indicateur et mois :
  1. régression linéaire valeur ~ altitude sur les stations de la région (et des départements voisins) ;
  2. le résidu de chaque station est interpolé (IDW, 6 stations les plus proches, puissance 2) ;
  3. valeur commune = régression à l'altitude de la mairie + résidu interpolé.
  Ensoleillement : pas de correction d'altitude (trop peu de stations), IDW simple.
Une validation « leave-one-out » sur les stations des départements cibles mesure l'erreur.

Usage (shapely requis) :
  uv run --no-project --with shapely python -I build_regions_communes.py stations.json geo_dir alti.json sortie.json
"""
import json, math, sys, statistics

REGIONS = {
    "ouest": {"label": "Bretagne et Vendée", "deps": ["22", "29", "35", "56", "85"],
              "pool": ["22", "29", "35", "56", "85", "50", "53", "44", "49", "79", "17"]},
    "isere": {"label": "Isère", "deps": ["38"],
              "pool": ["38", "73", "26", "01", "69", "42", "05"]},
}
DEP_NAMES = {"22": "Côtes-d'Armor", "29": "Finistère", "35": "Ille-et-Vilaine", "56": "Morbihan",
             "85": "Vendée", "38": "Isère"}
VARS = ["tm", "tx", "tn", "frost", "rr", "rdays", "sun", "sunny"]
NO_ALT = {"sun", "sunny"}                       # pas de correction d'altitude
BOUNDS = {"frost": (0, 31), "rr": (0, None), "rdays": (0, 31), "sun": (0, None), "sunny": (0, 31)}
K, POW = 6, 2
SIMPLIFY = 0.0012  # ~100 m


def km(lat1, lon1, lat2, lon2):
    x = (lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2)) * 111.32
    y = (lat2 - lat1) * 110.57
    return math.hypot(x, y)

def linfit(xs, ys):
    mx, my = statistics.fmean(xs), statistics.fmean(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    b = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx if sxx > 0 else 0.0
    return my - b * mx, b

def clip(v, var):
    lo, hi = BOUNDS.get(var, (None, None))
    if lo is not None: v = max(lo, v)
    if hi is not None: v = min(hi, v)
    return v

class Model:
    """Modèle pour une région et un indicateur : 12 régressions + résidus par station."""
    def __init__(self, sts, var):
        self.var, self.sts = var, [s for s in sts if var in s["monthly"]]
        self.fits, self.res = [], []
        for m in range(12):
            ys = [s["monthly"][var][m] for s in self.sts]
            a, b = (statistics.fmean(ys), 0.0) if var in NO_ALT else linfit([s["alt"] for s in self.sts], ys)
            self.fits.append((a, b))
            self.res.append([y - (a + b * s["alt"]) for y, s in zip(ys, self.sts)])
    def predict(self, lat, lon, alt, exclude=None):
        near = sorted(((km(lat, lon, s["lat"], s["lon"]), i) for i, s in enumerate(self.sts) if s["id"] != exclude))[:K]
        if near[0][0] < 0.3:
            near = near[:1]
        w = [1 / max(d, 0.3) ** POW for d, _ in near]
        out = []
        for m in range(12):
            a, b = self.fits[m]
            r = sum(wi * self.res[m][i] for wi, (_, i) in zip(w, near)) / sum(w)
            out.append(clip(a + b * alt + r, self.var))
        return out

def season_val(mm, var):
    return statistics.fmean(mm) if var in ("tm", "tx", "tn") else sum(mm)

def main():
    from shapely.geometry import shape, mapping
    from shapely.ops import unary_union
    ST_P, GEO_D, ALT_P, OUT = sys.argv[1:5]
    stations = json.load(open(ST_P, encoding="utf-8"))["stations"]
    alti = json.load(open(ALT_P, encoding="utf-8"))
    for code, a in alti.items():
        if a["alt"] < -50:  # trou de donnée IGN (ex. Roscanvel) : valeur côtière plausible
            a["alt"] = 20
    result = {"period": [2011, 2025], "regions": {}, "lapse": {}}
    for rk, R in REGIONS.items():
        pool = [s for s in stations if s["dep"] in R["pool"]]
        models = {v: Model(pool, v) for v in VARS}
        # validation leave-one-out sur les stations des départements cibles (valeur annuelle)
        cv = {}
        for v, M in models.items():
            errs = []
            for s in M.sts:
                if s["dep"] in R["deps"]:
                    p = M.predict(s["lat"], s["lon"], s["alt"], exclude=s["id"])
                    errs.append(abs(season_val(p, v) - season_val(s["monthly"][v], v)))
            cv[v] = dict(n=len(errs), mae=round(statistics.fmean(errs), 2) if errs else None)
        result["lapse"][rk] = {v: round(statistics.fmean(b for _, b in models[v].fits) * 100, 3) for v in ("tm", "tx", "tn")}
        # communes
        feats, dep_shapes = [], {}
        for d in R["deps"]:
            g = json.load(open(f"{GEO_D}/com_{d}.geojson", encoding="utf-8"))
            shapes = []
            for f in g["features"]:
                p = f["properties"]; a = alti[p["code"]]
                geom = shape(f["geometry"])
                shapes.append(geom.buffer(0))
                simp = geom.simplify(SIMPLIFY, preserve_topology=True)
                monthly = {}
                for v, M in models.items():
                    monthly[v] = [round(x, 1) for x in M.predict(a["lat"], a["lon"], a["alt"])]
                near = sorted(((km(a["lat"], a["lon"], s["lat"], s["lon"]), s) for s in pool if "tm" in s["monthly"] or "rr" in s["monthly"]), key=lambda t: t[0])
                nsun = min((km(a["lat"], a["lon"], s["lat"], s["lon"]), s["name"]) for s in models["sun"].sts)
                feats.append({"type": "Feature", "geometry": mapping(simp),
                              "properties": {"c": p["code"], "n": p["nom"], "d": d, "pop": p.get("population"),
                                             "alt": a["alt"], "m": monthly,
                                             "near": [[s["name"], round(dk, 1), s["alt"]] for dk, s in near[:3]],
                                             "nsun": [nsun[1], round(nsun[0])]}})
            dep_shapes[d] = unary_union(shapes).simplify(SIMPLIFY * 2, preserve_topology=True)
        deps = [{"type": "Feature", "geometry": mapping(g), "properties": {"code": d, "nom": DEP_NAMES[d]}}
                for d, g in dep_shapes.items()]
        sts_out = [dict(id=s["id"], name=s["name"], lat=s["lat"], lon=s["lon"], alt=s["alt"], dep=s["dep"],
                        partial=s["partial"], monthly={k: [round(x, 1) for x in v] for k, v in s["monthly"].items()})
                   for s in pool]
        result["regions"][rk] = dict(label=R["label"], deps=R["deps"], cv=cv,
                                     communes={"type": "FeatureCollection", "features": feats},
                                     depLines={"type": "FeatureCollection", "features": deps},
                                     stations=sts_out)
        print(rk, "communes", len(feats), "stations", len(sts_out), "| CV (MAE annuelle):",
              {v: (c["mae"], c["n"]) for v, c in cv.items()}, "| gradient °C/100 m:", result["lapse"][rk])

    def rnd(o):
        if isinstance(o, float): return round(o, 4)
        if isinstance(o, (list, tuple)): return [rnd(x) for x in o]
        if isinstance(o, dict): return {k: rnd(v) for k, v in o.items()}
        return o
    for R in result["regions"].values():
        for fc in (R["communes"], R["depLines"]):
            for f in fc["features"]:
                f["geometry"]["coordinates"] = rnd(f["geometry"]["coordinates"])
    json.dump(result, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
