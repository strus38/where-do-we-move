#!/usr/bin/env python3
"""Exposition des sols au retrait-gonflement des argiles (RGA) : part de la surface de chaque commune.

Source (Licence Ouverte 2.0), dans data/sources/argiles/ (actualiser.py les télécharge) :
  - BRGM / Géorisques, « Retrait gonflement des argiles - Carte d'exposition (2026) » (arrêté du 9 janvier 2026,
    applicable aux ventes de terrains à bâtir et aux contrats de construction à partir du 1er juillet 2026),
    shapefile par département, Lambert 93
    https://www.georisques.gouv.fr/donnees/bases-de-donnees/retrait-gonflement-des-argiles-version-2026
    -> AleaRG_XX.zip ; polygones de niveau 1 (faible), 2 (moyen), 3 (fort) ; hors polygones : exposition nulle.
Contours des communes : base/geo/com_XX.geojson (ou sources/geo/ en actualisation automatique), geo.api.gouv.fr.

Méthode : la carte et chaque commune sont tracées sur une même grille de 50 m (Lambert 93) ; la part exposée est
la part des cases de la commune en niveau moyen ou fort. Les sols argileux gonflent quand ils sont humides et se
rétractent en séchant : les maisons sur fondations peu profondes se fissurent, surtout après les sécheresses.

Usage : python3 -I pipeline/scripts/ind_argiles.py
Sortie : argiles.json
"""
import io, json, math, os, struct, sys, zipfile
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
SRC = os.path.join(DATA, "sources", "argiles")
OUT = os.path.join(DATA, "argiles.json")
PAS = 50.0  # côté d'une case, en mètres


# --- Lambert 93 (conique conforme sécante, ellipsoïde GRS 80), formules de l'IGN (NTG 71)
A, F = 6378137.0, 1 / 298.257222101
E = math.sqrt(F * (2 - F))


def _lat_iso(phi):
    s = E * math.sin(phi)
    return math.log(math.tan(math.pi / 4 + phi / 2) * ((1 - s) / (1 + s)) ** (E / 2))


def _n(phi):
    return math.cos(phi) / math.sqrt(1 - (E * math.sin(phi)) ** 2)


_P1, _P2, _P0 = math.radians(44), math.radians(49), math.radians(46.5)
_N = math.log(A * _n(_P2) / (A * _n(_P1))) / (_lat_iso(_P1) - _lat_iso(_P2))
_C = A * _n(_P1) / _N * math.exp(_N * _lat_iso(_P1))
_XS, _YS = 700000.0, 6600000.0 + _C * math.exp(-_N * _lat_iso(_P0))
_L0 = math.radians(3)


def l93(lon, lat):
    r = _C * math.exp(-_N * _lat_iso(math.radians(lat)))
    g = _N * (math.radians(lon) - _L0)
    return _XS + r * math.sin(g), _YS - r * math.cos(g)


# --- Shapefile (polygones) et dBase, lus depuis le zip
def lire_shp(zf):
    noms = zf.namelist()
    shp = zf.read(next(n for n in noms if n.lower().endswith(".shp")))
    dbf = zf.read(next(n for n in noms if n.lower().endswith(".dbf")))
    n, hl, rl = struct.unpack("<IHH", dbf[4:12])
    champs, i = [], 32
    while dbf[i] != 0x0D:
        champs.append((dbf[i:i + 11].split(b"\0")[0].decode(), dbf[i + 16]))
        i += 32
    attrs = []
    for k in range(n):
        r, o, rec = dbf[hl + k * rl + 1:hl + (k + 1) * rl], 0, {}
        for nom, lg in champs:
            rec[nom] = r[o:o + lg].decode("latin-1").strip()
            o += lg
        attrs.append(rec)
    pos, k, out = 100, 0, []
    while pos < len(shp):
        _, lg = struct.unpack(">ii", shp[pos:pos + 8])
        corps = shp[pos + 8:pos + 8 + 2 * lg]
        pos += 8 + 2 * lg
        if struct.unpack("<i", corps[:4])[0] == 5:
            nparts, npts = struct.unpack("<ii", corps[36:44])
            parts = struct.unpack(f"<{nparts}i", corps[44:44 + 4 * nparts]) + (npts,)
            xy = struct.unpack(f"<{2 * npts}d", corps[44 + 4 * nparts:44 + 4 * nparts + 16 * npts])
            anneaux = [[(xy[2 * j], xy[2 * j + 1]) for j in range(parts[p], parts[p + 1])] for p in range(nparts)]
            out.append((attrs[k], anneaux))
        k += 1
    return out


# --- Tracé par lignes de balayage (règle pair-impair : les trous sont respectés)
class Grille:
    def __init__(self, x0, y1, x1, y0):
        self.x0, self.y1 = x0, y1
        self.nx, self.ny = int((x1 - x0) / PAS) + 1, int((y1 - y0) / PAS) + 1
        self.lignes = [bytearray(self.nx) for _ in range(self.ny)]

    def segments(self, anneaux):
        """Pour chaque ligne de cases traversée : liste des intervalles [i0, i1) de cases à l'intérieur."""
        croise = {}
        for ring in anneaux:
            for (xa, ya), (xb, yb) in zip(ring, ring[1:] + ring[:1]):
                if ya == yb:
                    continue
                if ya > yb:
                    xa, ya, xb, yb = xb, yb, xa, ya
                # lignes dont le centre y_c = y1 - (j + 0,5) * PAS vérifie ya <= y_c < yb
                j0 = max(0, math.ceil((self.y1 - yb) / PAS - 0.5))
                j1 = min(self.ny - 1, math.floor((self.y1 - ya) / PAS - 0.5))
                pente = (xb - xa) / (yb - ya)
                for j in range(j0, j1 + 1):
                    yc = self.y1 - (j + 0.5) * PAS
                    if ya <= yc < yb:
                        croise.setdefault(j, []).append(xa + (yc - ya) * pente)
        for j, xs in croise.items():
            xs.sort()
            spans = []
            for a, b in zip(xs[0::2], xs[1::2]):
                i0 = max(0, math.ceil((a - self.x0) / PAS - 0.5))
                i1 = min(self.nx, math.ceil((b - self.x0) / PAS - 0.5))
                if i1 > i0:
                    spans.append((i0, i1))
            yield j, spans

    def remplir(self, anneaux, niveau):
        motif = bytes([niveau])
        for j, spans in self.segments(anneaux):
            ligne = self.lignes[j]
            for i0, i1 in spans:
                ligne[i0:i1] = motif * (i1 - i0)

    def compter(self, anneaux):
        n = [0, 0, 0, 0]
        for j, spans in self.segments(anneaux):
            ligne = self.lignes[j]
            for i0, i1 in spans:
                morceau = bytes(ligne[i0:i1])
                for v in (1, 2, 3):
                    n[v] += morceau.count(v)
                n[0] += i1 - i0
        return n  # n[0] = total des cases


def contours(dep):
    for p in (os.path.join(DATA, "base", "geo", f"com_{dep}.geojson"), os.path.join(DATA, "sources", "geo", f"com_{dep}.geojson")):
        if os.path.exists(p):
            return json.load(open(p, encoding="utf-8"))["features"]
    raise FileNotFoundError(f"contours com_{dep}.geojson")


def anneaux_l93(geom):
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    return [[l93(lon, lat) for lon, lat in ring[:-1]] for poly in polys for ring in poly]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    codes = set(json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8")))
    deps = sorted({c[:2] for c in codes})
    out = {}
    for dep in deps:
        coms = [(f["properties"]["code"], anneaux_l93(f["geometry"])) for f in contours(dep) if f["properties"]["code"] in codes]
        if not coms:
            continue
        zones = lire_shp(zipfile.ZipFile(os.path.join(SRC, f"AleaRG_{dep}.zip")))
        pts = [p for _, an in coms for ring in an for p in ring] + [p for _, an in zones for ring in an for p in ring]
        g = Grille(min(p[0] for p in pts) - PAS, max(p[1] for p in pts) + PAS,
                   max(p[0] for p in pts) + PAS, min(p[1] for p in pts) - PAS)
        for niveau in (1, 2, 3):  # le plus fort l'emporte en cas de chevauchement
            for attrs, an in zones:
                if round(float(attrs.get("niveau") or 0)) == niveau:
                    g.remplir(an, niveau)
        for code, an in coms:
            n = g.compter(an)
            if n[0]:
                out[code] = {"argiles_pct": round(100 * (n[2] + n[3]) / n[0], 1),
                             "argiles_fort_pct": round(100 * n[3] / n[0], 1)}
        print(dep, len(zones), "zones,", sum(1 for c, _ in coms if c in out), "communes")
    meta = {
        "sources": {
            "argiles_pct": "BRGM / Géorisques, carte d'exposition au retrait-gonflement des argiles 2026 : part de la "
                           "surface de la commune en exposition moyenne ou forte, en % (grille de 50 m)",
            "argiles_fort_pct": "Idem : part de la surface en exposition forte, en %",
        },
        "licence": "Licence Ouverte 2.0", "genere": date.today().isoformat(),
    }
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": dict(sorted(out.items()))}, f, ensure_ascii=False, separators=(",", ":"))
    print(OUT, len(out), "communes sur", len(codes))
    for c in ("44132", "35238", "26347", "85194", "38185", "56186"):
        print(" ", c, out.get(c))


if __name__ == "__main__":
    main()
