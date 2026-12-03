"""Indicateurs « chaleur estivale / piscine » par commune (Bretagne 22/29/35/56, Vendée 85, Isère 38).

1. NBJTX25 / NBJTX30 (jours Tmax >= 25 / 30 °C) estimés par commune avec la méthode de
   build_regions_communes.py (copié dans ce dossier) : par région, variable et mois,
   régression linéaire valeur ~ altitude sur le pool de stations (départements cibles + voisins),
   résidus interpolés par IDW (6 plus proches, puissance 2, distance plancher 0,3 km),
   valeur = régression(altitude mairie) + résidu interpolé, bornée à [0, nb de jours du mois].
   Validation leave-one-out sur les stations des départements cibles.
2. Indicateurs dérivés de regions.json (tx, sun mensuels déjà estimés par commune).

Stdlib uniquement. Usage :
  python3 -I climat_communes.py base/stations_nbjtx.json base/regions.json base/alti.json climat.json
"""
import json, math, sys, statistics, collections

ST_P, REG_P, ALT_P, OUT = sys.argv[1:5]
REGIONS = {  # identique à build_regions_communes.py
    "ouest": {"deps": ["22", "29", "35", "56", "85"],
              "pool": ["22", "29", "35", "56", "85", "50", "53", "44", "49", "79", "17"]},
    "isere": {"deps": ["38", "26", "42", "69"], "pool": ["38", "73", "26", "01", "69", "42", "05"]},
}
VARS = ["j25", "j30"]
NDAYS = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
K, POW = 6, 2
JJAS = [5, 6, 7, 8]       # index 0-based : juin..septembre
JJA = [5, 6, 7]
TX_SEUIL, TX_SEUIL_HAUT = 23.0, 25.0
MOIS = ["jan", "fev", "mar", "avr", "mai", "juin", "juil", "aout", "sept", "oct", "nov", "dec"]

stations = json.load(open(ST_P, encoding="utf-8"))["stations"]
regions = json.load(open(REG_P, encoding="utf-8"))
alti = json.load(open(ALT_P, encoding="utf-8"))
for code, a in alti.items():
    if a["alt"] < -50:  # même correction que build_regions_communes.py (trou IGN, Roscanvel)
        a["alt"] = 20

def km(lat1, lon1, lat2, lon2):
    x = (lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2)) * 111.32
    y = (lat2 - lat1) * 110.57
    return math.hypot(x, y)

def linfit(xs, ys):
    mx, my = statistics.fmean(xs), statistics.fmean(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    b = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx if sxx > 0 else 0.0
    return my - b * mx, b

class Model:
    def __init__(self, sts, var, use_alt=True):
        self.var, self.sts = var, [s for s in sts if var in s["monthly"]]
        self.fits, self.res = [], []
        for m in range(12):
            ys = [s["monthly"][var][m] for s in self.sts]
            a, b = linfit([s["alt"] for s in self.sts], ys) if use_alt else (statistics.fmean(ys), 0.0)
            self.fits.append((a, b))
            self.res.append([y - (a + b * s["alt"]) for y, s in zip(ys, self.sts)])

    def predict(self, lat, lon, alt, exclude=None):
        near = sorted(((km(lat, lon, s["lat"], s["lon"]), i) for i, s in enumerate(self.sts)
                       if s["id"] != exclude))[:K]
        if near[0][0] < 0.3:
            near = near[:1]
        w = [1 / max(d, 0.3) ** POW for d, _ in near]
        out = []
        for m in range(12):
            a, b = self.fits[m]
            r = sum(wi * self.res[m][i] for wi, (_, i) in zip(w, near)) / sum(w)
            out.append(min(NDAYS[m], max(0.0, a + b * alt + r)))
        return out

def stats(pairs):
    e = [p - o for p, o in pairs]
    return dict(n=len(e), mae=round(statistics.fmean(abs(x) for x in e), 2),
                rmse=round(math.sqrt(statistics.fmean(x * x for x in e)), 2),
                biais=round(statistics.fmean(e), 2),
                max_abs=round(max(abs(x) for x in e), 1),
                moy_obs=round(statistics.fmean(o for _, o in pairs), 1))

def months_above(tx, thr):
    """Durée (en mois) où la courbe climatologique de tx (valeurs mensuelles placées au milieu
    de chaque mois, interpolation linéaire, cyclique) est >= thr."""
    tot = 0.0
    for m in range(12):
        a, b = tx[m], tx[(m + 1) % 12]
        if a >= thr and b >= thr:
            tot += 1
        elif a >= thr or b >= thr:
            f = (thr - a) / (b - a)          # fraction du segment où on franchit le seuil
            tot += (1 - f) if b >= thr else f
    return round(tot, 2)

# ---------- 1. modèles NBJTX + validation ----------
validation, models = {}, {}
for rk, R in REGIONS.items():
    pool = [s for s in stations if s["dep"] in R["pool"]]
    models[rk] = {v: Model(pool, v) for v in VARS}
    lapse = {v: [round(b * 100, 2) for _, b in models[rk][v].fits] for v in VARS}
    cv = {}
    for v in VARS:
        for label, M in (("methode", models[rk][v]), ("idw_sans_altitude", Model(pool, v, use_alt=False))):
            ann, jjas, mon, bydep = [], [], [], collections.defaultdict(list)
            for s in M.sts:
                if s["dep"] not in R["deps"]:
                    continue
                p = M.predict(s["lat"], s["lon"], s["alt"], exclude=s["id"])
                o = s["monthly"][v]
                ann.append((sum(p), sum(o)))
                bydep[s["dep"]].append((sum(p), sum(o)))
                jjas.append((sum(p[m] for m in JJAS), sum(o[m] for m in JJAS)))
                mon.extend((p[m], o[m]) for m in JJAS)
            key = f"{v}_{label}"
            cv[key] = dict(annuel=stats(ann), juin_sept=stats(jjas), mensuel_juin_sept=stats(mon))
            if label == "methode":
                cv[key]["annuel_par_dep"] = {d: stats(x) for d, x in sorted(bydep.items())}
    validation[rk] = dict(n_stations_pool=len(pool),
                          gradient_jours_par_100m=lapse,
                          loo=cv,
                          rappel_cv_regions_json={k: regions["regions"][rk]["cv"][k] for k in ("tx", "sun")})
    c = cv["j25_methode"]["annuel"]
    print(rk, "pool", len(pool), "| LOO j25 annuel:", c, "| j30:", cv["j30_methode"]["annuel"],
          "| IDW seul j25:", cv["j25_idw_sans_altitude"]["annuel"]["mae"])

# ---------- 2. communes ----------
SEUIL_BONNE = dict(saison=2.5, j25=25)
SEUIL_CORRECTE = dict(saison=1.0, j25=12)

def verdict(saison, j25):
    """saison = saison_piscine_mois_continu (mois avec tx climatologique >= 23 °C)."""
    if saison >= SEUIL_BONNE["saison"] and j25 >= SEUIL_BONNE["j25"]:
        return "bonne"
    if saison >= SEUIL_CORRECTE["saison"] and j25 >= SEUIL_CORRECTE["j25"]:
        return "correcte"
    return "faible"

communes = {}
for rk, R in REGIONS.items():
    for f in regions["regions"][rk]["communes"]["features"]:
        p = f["properties"]; a = alti[p["c"]]
        j25 = models[rk]["j25"].predict(a["lat"], a["lon"], a["alt"])
        j30 = models[rk]["j30"].predict(a["lat"], a["lon"], a["alt"])
        tx, sun = p["m"]["tx"], p["m"]["sun"]
        sun_jja = sum(sun[m] for m in JJA)
        n23 = sum(1 for x in tx if x >= TX_SEUIL)
        n25 = sum(1 for x in tx if x >= TX_SEUIL_HAUT)
        jours_25 = sum(j25)
        saison = months_above(tx, TX_SEUIL)
        tm = p["m"]["tm"]
        communes[p["c"]] = dict(
            n=p["n"], d=p["d"], alt=p["alt"],
            jours_25_an=round(jours_25, 1),
            jours_25_juin_sept=round(sum(j25[m] for m in JJAS), 1),
            jours_30_an=round(sum(j30), 1),
            jours_25_mois=[round(x, 1) for x in j25],
            tx_juil_aout=round((tx[6] + tx[7]) / 2, 1),
            tx_max_mois=max(tx),
            tm_juil_aout=round((tm[6] + tm[7]) / 2, 1),
            soleil_ete_h=round(sun_jja),
            soleil_ete_h_par_jour=round(sun_jja / 92, 1),
            saison_piscine_mois=n23,
            saison_piscine_mois_liste=[MOIS[m] for m in range(12) if tx[m] >= TX_SEUIL],
            saison_piscine_mois_continu=saison,
            mois_tx25=n25,
            piscine=verdict(saison, jours_25),
            _discret=verdict(n23, jours_25),   # règle alternative (comptage entier), retirée avant écriture
        )

# distribution
dist = collections.defaultdict(collections.Counter)
for c in communes.values():
    dist[c["d"]][c["piscine"]] += 1
dist_discret = collections.defaultdict(collections.Counter)
for c in communes.values():
    dist_discret[c["d"]][c.pop("_discret")] += 1
for d in sorted(dist):
    print(d, dict(dist[d]), "| règle discrète (>=3 / >=1 mois entiers):", dict(dist_discret[d]))

methode = {
    "periode": "2011-2025 (climatologie mensuelle Météo-France MENSQ)",
    "jours_25_30": ("NBJTX25/NBJTX30 moyens par station et par mois (mois retenu si renseigné >= 10 années sur 15, "
                    "pour les 12 mois) ; par région (ouest = 22/29/35/56/85 + voisins 50/53/44/49/79/17 ; "
                    "isere = 38 + voisins 73/26/01/69/42/05) et par mois : régression linéaire sur l'altitude, "
                    "résidus interpolés par IDW (6 stations les plus proches, puissance 2), valeur à l'altitude "
                    "et la position de la mairie, bornée à [0, nb de jours du mois]. Même méthode que "
                    "build_regions_communes.py (tx, tn, ...)."),
    "tx_soleil": "tx et ensoleillement mensuels repris de base/regions.json (ensoleillement : IDW simple, peu de stations).",
    "saison_piscine_mois": f"nombre de mois dont la moyenne des Tmax quotidiennes (tx) >= {TX_SEUIL} °C ; "
                           "mois_tx25 : idem avec 25 °C ; saison_piscine_mois_continu : durée (mois) où la courbe "
                           "mensuelle interpolée linéairement dépasse 23 °C (évite l'effet de seuil 22,9/23,0).",
    "piscine": ("bonne : saison_piscine_mois_continu >= 2,5 et jours_25_an >= 25 ; correcte : saison_piscine_mois_continu "
                ">= 1 et jours_25_an >= 12 ; faible : sinon. Climat naturel, piscine non chauffée (voir climat_README.md)."),
    "tm_juil_aout": "moyenne juillet-août de la température moyenne (tm, regions.json), indicatrice des nuits fraîches en altitude.",
    "soleil_ete_h": "somme juin+juillet+août des heures d'ensoleillement ; soleil_ete_h_par_jour = /92.",
}
json.dump(dict(methode=methode, validation=validation,
               distribution_piscine={d: dict(dist[d]) for d in sorted(dist)},
               distribution_piscine_regle_discrete={d: dict(dist_discret[d]) for d in sorted(dist)},
               communes=communes),
          open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=None, separators=(",", ":"))
print("communes", len(communes), "->", OUT)
