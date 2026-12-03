"""Summer direct-sun duration limited by relief, for Isere communes and mountain communes around Tain-Tournon.

Only communes not yet in relief.json are computed (pass --tout to recompute all); mountain = ski.json "montagne".

Usage (from pipeline/; data dir = pipeline/data or $ETUDE_DATA):
  uv run --no-project --with numpy python -I scripts/relief_soleil.py            # all communes -> relief.json
  uv run --no-project --with numpy python -I scripts/relief_soleil.py --point LON LAT   # ad-hoc point (e.g. a house)

DEM: relief_cache/dem (IGN RGE ALTI via WMS-R, ~55 m grid), see relief_dl_dem.py.
"""
import json, math, os, sys, datetime as dt
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from relief_dem import DEM

ROOT = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
R_EARTH = 6371000.0
K_REFR = 0.13
OBS_H = 2.0
AZ = np.arange(0, 360, 1.0)                    # 1 deg azimuth step (finer than the 5 deg asked)
DIST = np.geomspace(200.0, 25000.0, 160)       # 200 m .. 25 km, log-spaced, 160 steps
STEP_MIN = 2                                   # sun sampled every 2 minutes
TZ_OFFSET_H = 2                                # CEST (all dates used are in summer time)
YEAR = 2026
SUMMER = [dt.date(YEAR, 6, 1) + dt.timedelta(days=i) for i in range(92)]   # JJA
NAMED = {"1mai": dt.date(YEAR, 5, 1), "21juin": dt.date(YEAR, 6, 21),
         "15aout": dt.date(YEAR, 8, 15), "1oct": dt.date(YEAR, 10, 1)}
DATES = sorted(set(SUMMER) | set(NAMED.values()))
DATE_IDX = {d: i for i, d in enumerate(DATES)}
NT = 24 * 60 // STEP_MIN


# ---------------------------------------------------------------- horizon
def horizon(dem, lon, lat):
    """Horizon elevation angle (deg) for azimuths AZ, observer at ground+2 m. Returns (hz, z_ground)."""
    z0 = float(dem.sample(lon, lat)) + OBS_H
    a = np.radians(AZ)[:, None]
    dn = DIST[None, :] * np.cos(a)
    de = DIST[None, :] * np.sin(a)
    plat = lat + np.degrees(dn / R_EARTH)
    plon = lon + np.degrees(de / (R_EARTH * math.cos(math.radians(lat))))
    z = dem.sample(plon, plat)
    h_eff = (z - z0) - DIST[None, :] ** 2 / (2 * R_EARTH) * (1 - K_REFR)
    ang = np.degrees(np.arctan2(h_eff, DIST[None, :]))
    return ang.max(axis=1), z0 - OBS_H


# ---------------------------------------------------------------- sun (NOAA)
def _sun_globals():
    """Declination (rad) and equation of time (min), shape (ndates, NT), UTC minutes grid."""
    minutes = np.arange(NT) * STEP_MIN
    decl = np.empty((len(DATES), NT)); eot = np.empty((len(DATES), NT))
    for i, d in enumerate(DATES):
        jd0 = dt.date(d.year, d.month, d.day).toordinal() + 1721424.5   # JD at 0h UTC
        jd = jd0 + minutes / 1440.0
        T = (jd - 2451545.0) / 36525.0
        L0 = np.radians((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360)
        M = np.radians(357.52911 + T * (35999.05029 - 0.0001537 * T))
        e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T)
        C = (np.sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T))
             + np.sin(2 * M) * (0.019993 - 0.000101 * T) + np.sin(3 * M) * 0.000289)
        true_long = np.degrees(L0) + C
        omega = np.radians(125.04 - 1934.136 * T)
        lam = np.radians(true_long - 0.00569 - 0.00478 * np.sin(omega))
        eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60
        eps = np.radians(eps0 + 0.00256 * np.cos(omega))
        decl[i] = np.arcsin(np.sin(eps) * np.sin(lam))
        y = np.tan(eps / 2) ** 2
        eot[i] = 4 * np.degrees(y * np.sin(2 * L0) - 2 * e * np.sin(M) + 4 * e * y * np.sin(M) * np.cos(2 * L0)
                                - 0.5 * y * y * np.sin(4 * L0) - 1.25 * e * e * np.sin(2 * M))
    return minutes, decl, eot


MINUTES, DECL, EOT = _sun_globals()


def _refraction(el):
    el = np.asarray(el)
    r = np.zeros_like(el)
    te = np.tan(np.radians(np.clip(el, -89, 89)))
    m1 = (el > 5) & (el <= 85)
    r[m1] = 58.1 / te[m1] - 0.07 / te[m1] ** 3 + 0.000086 / te[m1] ** 5
    m2 = (el > -0.575) & (el <= 5)
    e2 = el[m2]
    r[m2] = 1735 + e2 * (-518.2 + e2 * (103.4 + e2 * (-12.79 + e2 * 0.711)))
    m3 = el <= -0.575
    r[m3] = -20.774 / te[m3]
    return r / 3600.0


def sun_pos(lon, lat):
    """Apparent elevation and azimuth (deg, from N clockwise), shape (ndates, NT)."""
    tst = MINUTES[None, :] + EOT + 4 * lon
    ha = np.radians(tst / 4 - 180)
    la = math.radians(lat)
    cosz = np.sin(la) * np.sin(DECL) + np.cos(la) * np.cos(DECL) * np.cos(ha)
    el = 90 - np.degrees(np.arccos(np.clip(cosz, -1, 1)))
    az = (np.degrees(np.arctan2(np.sin(ha), np.cos(ha) * np.sin(la) - np.tan(DECL) * np.cos(la))) + 180) % 360
    return el + _refraction(el), az


def sun_stats(lon, lat, hz):
    el, az = sun_pos(lon, lat)
    hz_ext = np.append(hz, hz[0])
    i0 = np.floor(az).astype(int) % 360
    f = az - np.floor(az)
    hz_at = hz_ext[i0] * (1 - f) + hz_ext[i0 + 1] * f
    up = el > 0
    vis = up & (el > hz_at)
    hours_vis = vis.sum(axis=1) * STEP_MIN / 60.0
    hours_day = up.sum(axis=1) * STEP_MIN / 60.0
    return el, vis, up, hours_vis, hours_day


def hhmm_local(idx):
    if idx is None:
        return None
    m = int(MINUTES[idx]) + TZ_OFFSET_H * 60
    return "%02d:%02d" % ((m // 60) % 24, m % 60)


def analyse_point(dem, lon, lat, full=False):
    hz, zg = horizon(dem, lon, lat)
    el, vis, up, hv, hd = sun_stats(lon, lat, hz)
    js = [DATE_IDX[d] for d in SUMMER]
    out = {"lon": round(lon, 5), "lat": round(lat, 5), "alt": round(zg),
           "ete_moyen_h": round(float(hv[js].mean()), 2), "ete_min_h": round(float(hv[js].min()), 2),
           "jour_ete_moyen_h": round(float(hd[js].mean()), 2)}
    for k, d in NAMED.items():
        i = DATE_IDX[d]
        out["soleil_%s_h" % k] = round(float(hv[i]), 2)
        out["jour_%s_h" % k] = round(float(hd[i]), 2)
        if full:
            w = np.where(vis[i])[0]; u = np.where(up[i])[0]
            out["lever_relief_%s" % k] = hhmm_local(w[0]) if len(w) else None
            out["coucher_relief_%s" % k] = hhmm_local(w[-1] + 1) if len(w) else None
            out["lever_astro_%s" % k] = hhmm_local(u[0]) if len(u) else None
            out["coucher_astro_%s" % k] = hhmm_local(u[-1] + 1) if len(u) else None
            # number of separate sunny segments (sun hiding behind a peak during the day)
            out["segments_%s" % k] = int(np.sum(np.diff(vis[i].astype(int)) == 1) + (1 if vis[i][0] else 0))
    if full:
        def sect(a0, a1):
            m = (AZ >= a0) & (AZ <= a1)
            return round(float(hz[m].mean()), 1), round(float(hz[m].max()), 1)
        out["horizon_est_moy_max_deg"] = sect(50, 120)     # sunrise side in summer
        out["horizon_sud_moy_max_deg"] = sect(150, 210)
        out["horizon_ouest_moy_max_deg"] = sect(240, 310)  # sunset side in summer
    return out, hz


# ---------------------------------------------------------------- polygons / extra points
def rings_of(geom):
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    return [np.asarray(r, dtype=float) for p in polys for r in p]


def in_poly(x, y, rings):
    inside = np.zeros(len(x), dtype=bool)
    for r in rings:
        x1, y1 = r[:-1, 0], r[:-1, 1]; x2, y2 = r[1:, 0], r[1:, 1]
        for a, b, c, d in zip(x1, y1, x2, y2):
            cond = ((b > y) != (d > y))
            with np.errstate(divide="ignore", invalid="ignore"):
                xi = a + (y - b) * (c - a) / (d - b)
            inside ^= cond & (x < xi)
    return inside


def extra_points(dem, code, rings, lon0, lat0, z0, n=4, band=150.0, max_slope=0.35, ncand=800):
    """Up to n points inside the commune, |alt - alt_mairie| <= band, slope < max_slope,
    spread out by farthest-point sampling from the mairie. Deterministic per commune."""
    rng = np.random.default_rng(int(code))
    allpts = np.vstack(rings)
    xmin, ymin = allpts.min(0); xmax, ymax = allpts.max(0)
    x = rng.uniform(xmin, xmax, ncand); y = rng.uniform(ymin, ymax, ncand)
    m = in_poly(x, y, rings); x, y = x[m], y[m]
    if len(x) == 0:
        return []
    z = dem.sample(x, y)
    dlo = 50 / (111320 * math.cos(math.radians(lat0))); dla = 50 / 111320
    gx = (dem.sample(x + dlo, y) - dem.sample(x - dlo, y)) / 100
    gy = (dem.sample(x, y + dla) - dem.sample(x, y - dla)) / 100
    slope = np.hypot(gx, gy)
    ok = (np.abs(z - z0) <= band) & (slope < max_slope)
    x, y = x[ok], y[ok]
    kx = 111320 * math.cos(math.radians(lat0)); ky = 111320
    chosen = []
    ref = [(lon0, lat0)]
    for _ in range(n):
        if len(x) == 0:
            break
        dmin = np.min([np.hypot((x - a) * kx, (y - b) * ky) for a, b in ref], axis=0)
        j = int(np.argmax(dmin))
        if dmin[j] < 300:     # too close to an existing point: stop
            break
        chosen.append((float(x[j]), float(y[j])))
        ref.append(chosen[-1])
    return chosen


def main():
    dem = DEM(os.path.join(ROOT, "relief_cache/dem"))
    if len(sys.argv) >= 4 and sys.argv[1] == "--point":
        lon, lat = float(sys.argv[2]), float(sys.argv[3])
        res, hz = analyse_point(dem, lon, lat, full=True)
        res["horizon_5deg"] = {int(a): round(float(h), 1) for a, h in zip(AZ, hz) if a % 5 == 0}
        print(json.dumps(res, ensure_ascii=False, indent=1))
        return
    alti = json.load(open(os.path.join(ROOT, "base/alti.json"), encoding="utf-8"))
    ski = json.load(open(os.path.join(ROOT, "ski.json"), encoding="utf-8"))["communes"]
    pts, geo = {}, {}
    for d in ("38", "26", "07", "42", "43", "69"):
        for p in json.load(open(os.path.join(ROOT, f"base/geo/pts_{d}.json"), encoding="utf-8")):
            # Isère : toutes les communes ; ailleurs, les communes de montagne du périmètre
            if p["code"] in alti and (d == "38" or (ski.get(p["code"]) or {}).get("montagne")):
                pts[p["code"]] = p
        for f in json.load(open(os.path.join(ROOT, f"base/geo/com_{d}.geojson"), encoding="utf-8"))["features"]:
            geo[f["properties"]["code"]] = f["geometry"]
    communes, horizons = {}, {}
    if "--tout" not in sys.argv and os.path.exists(os.path.join(ROOT, "relief.json")):
        communes = json.load(open(os.path.join(ROOT, "relief.json"), encoding="utf-8"))["communes"]
        hp = os.path.join(ROOT, "relief_cache/horizons_mairies.json")
        if os.path.exists(hp):
            horizons = json.load(open(hp))["horizons"]
    for k, code in enumerate(c for c in sorted(pts) if c not in communes):
        p = pts[code]
        lon, lat = p["mairie"]["coordinates"]
        main_res, hz = analyse_point(dem, lon, lat, full=True)
        horizons[code] = [round(float(h), 1) for h in hz[::5]]
        extra = extra_points(dem, code, rings_of(geo[code]), lon, lat, main_res["alt"]) if code in geo else []
        allp = [main_res] + [analyse_point(dem, a, b)[0] for a, b in extra]
        def agg(key):
            v = np.array([q[key] for q in allp])
            return round(float(v.min()), 2), round(float(np.median(v)), 2), round(float(v.max()), 2)
        r = {"nom": p["nom"], "population": p.get("population"), "alt_mairie": main_res["alt"],
             "lon": main_res["lon"], "lat": main_res["lat"]}
        r.update({kk: vv for kk, vv in main_res.items() if kk not in ("lon", "lat", "alt")})
        r["perte_relief_21juin_h"] = round(r["jour_21juin_h"] - r["soleil_21juin_h"], 2)
        r["points"] = len(allp)
        mn, md, mx = agg("soleil_21juin_h")
        r["min_points_h"], r["median_points_h"], r["max_points_h"] = mn, md, mx
        r["min_points_15aout_h"], r["median_points_15aout_h"], _ = agg("soleil_15aout_h")
        r["min_points_ete_moyen_h"], r["median_points_ete_moyen_h"], _ = agg("ete_moyen_h")
        r["min_points_ete_min_h"], r["median_points_ete_min_h"], _ = agg("ete_min_h")
        # relief-only screening vs criterion (mean JJA >= 10 h and no JJA day < 8 h)
        def crit(moy, mini):
            return "ok" if (moy >= 10 and mini >= 8) else ("limite" if (moy >= 9 and mini >= 7) else "non")
        r["critere_relief_mairie"] = crit(r["ete_moyen_h"], r["ete_min_h"])
        r["critere_relief_median_points"] = crit(r["median_points_ete_moyen_h"], r["median_points_ete_min_h"])
        r["details_points"] = [{kk: q[kk] for kk in ("lon", "lat", "alt", "soleil_21juin_h", "soleil_15aout_h",
                                                     "ete_moyen_h", "ete_min_h")} for q in allp]
        communes[code] = r
        if k % 50 == 0:
            print(k, code, p["nom"], r["soleil_21juin_h"], r["ete_moyen_h"], r["points"], flush=True)
    methode = {
        "dem": "IGN RGE ALTI (MNT, sol nu), couche WMS-R ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES, "
               "reechantillonnee par le serveur en grille 0.0007 x 0.0005 deg (~55 m), interpolation bilineaire",
        "observateur": "sol (MNT) + 2 m",
        "horizon": "azimuts 0-359 pas 1 deg, 160 distances log 200 m - 25 km, h_eff = dz - d^2/(2R)(1-0.13)",
        "soleil": "formules NOAA, pas 2 min, elevation apparente (refraction NOAA) du centre du soleil; "
                  "visible si elevation > 0 et > horizon(azimut) interpole",
        "jour": "duree astronomique = elevation apparente du centre > 0 (horizon plat)",
        "heures": "heure legale CEST (UTC+2)",
        "ete": "ete_moyen_h / ete_min_h = moyenne / minimum journalier sur 1 juin - 31 aout %d" % YEAR,
        "points": "mairie + jusqu'a 4 points aleatoires dans le polygone communal, |alt - alt_mairie| <= 150 m, "
                  "pente < 35 %, espaces (farthest-point), graine = code INSEE",
        "critere_relief": "ok si ete_moyen >= 10 h et ete_min >= 8 h; limite si >= 9 h et >= 7 h; sinon non "
                          "(relief seul: arbres, batiments, nuages ignores)",
        "annee": YEAR,
    }
    json.dump({"methode": methode, "communes": communes},
              open(os.path.join(ROOT, "relief.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump({"azimuts_deg": list(range(0, 360, 5)), "horizons": horizons},
              open(os.path.join(ROOT, "relief_cache/horizons_mairies.json"), "w"))
    print("done", len(communes))


if __name__ == "__main__":
    main()
