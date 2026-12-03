#!/usr/bin/env python3
"""Distance de chaque commune (mairie) à la centrale nucléaire et au centre de données les plus proches.

Source : OpenStreetMap (© contributeurs OpenStreetMap, ODbL), via l'API Overpass.
  - centrales : power=plant + plant:source=nuclear, en France et aux frontières ; les sites marqués
    disused / abandoned sont écartés (ex. Lemoniz, jamais exploitée). Le réacteur de recherche de
    l'Institut Laue-Langevin (Grenoble, 57 MW) est gardé et signalé comme tel.
  - centres de données : telecom=data_center ou building=data_center. La carte OSM n'est pas
    exhaustive : un centre absent d'OSM n'est pas compté, la distance est donc un plafond.
Distances à vol d'oiseau, depuis la mairie (base/alti.json).

Usage : python3 -I pipeline/scripts/ind_proximites.py [--telecharger]
  --telecharger : interroge Overpass (plusieurs serveurs essayés) ; sinon, réutilise sources/osm/.
Sortie : proximites.json
"""
import json, math, os, sys, time, urllib.parse, urllib.request
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
SRC = os.path.join(DATA, "sources", "osm")
OUT = os.path.join(DATA, "proximites.json")
SERVEURS = ("https://overpass-api.de/api/interpreter",
            "https://maps.mail.ru/osm/tools/overpass/api/interpreter")
REQUETES = {
    "centrales_nucleaires.json":
        '[out:json][timeout:180];nwr["power"="plant"]["plant:source"="nuclear"](41.3,-5.3,51.2,9.7);out center tags;',
    "data_centers.json":
        '[out:json][timeout:180];(nwr["telecom"="data_center"](43.5,-5.6,49.6,7.5);'
        'nwr["building"="data_center"](43.5,-5.6,49.6,7.5););out center tags;',
}


def telecharger(fichier, requete):
    corps = urllib.parse.urlencode({"data": requete}).encode()
    for essai in range(3):
        for url in SERVEURS:
            try:
                req = urllib.request.Request(url, data=corps, headers={"User-Agent": "etude-communes/1.0"})
                brut = urllib.request.urlopen(req, timeout=240).read()
                d = json.loads(brut)
                if not d.get("elements"):
                    raise ValueError("réponse vide")
                with open(os.path.join(SRC, fichier), "wb") as f:
                    f.write(brut)
                print(fichier, len(d["elements"]), "éléments depuis", url)
                return
            except Exception as e:  # serveur occupé, refusé ou réponse HTML : on essaie le suivant
                print("échec", url, str(e)[:120])
        time.sleep(30 * (essai + 1))
    print("Overpass indisponible : on garde", fichier, "déjà présent")


def km(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(a))


def points(fichier):
    for e in json.load(open(os.path.join(SRC, fichier), encoding="utf-8"))["elements"]:
        t = e.get("tags", {})
        if any(k.startswith(("disused", "abandoned", "demolished", "construction")) for k in t):
            continue
        c = e.get("center") or e
        if "lat" in c:
            yield c["lat"], c["lon"], t


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    os.makedirs(SRC, exist_ok=True)
    if "--telecharger" in sys.argv:
        for f, q in REQUETES.items():
            telecharger(f, q)

    centrales = []
    for la, lo, t in points("centrales_nucleaires.json"):
        nom = t.get("name:fr") or t.get("name") or "centrale"
        nom = nom.replace("Centre Nucléaire de Production d'Electricité", "Centrale").replace("Centre Nucléaire de Production d'Électricité", "Centrale")
        recherche = t.get("plant:output:neutrons") == "yes"
        centrales.append((la, lo, nom + (" (réacteur de recherche)" if recherche else "")))
    dcs, vus = [], set()
    for la, lo, t in points("data_centers.json"):
        cle = (round(la, 3), round(lo, 3))  # un même site saisi deux fois (bâtiment et point)
        if cle in vus:
            continue
        vus.add(cle)
        dcs.append((la, lo, t.get("name") or t.get("operator") or "centre de données"))

    alti = json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8"))
    out = {}
    for code, a in sorted(alti.items()):
        rec = {}
        for cle, liste in (("nucleaire", centrales), ("datacenter", dcs)):
            d, nom = min((km(a["lat"], a["lon"], la, lo), n) for la, lo, n in liste)
            rec[cle + "_km"] = round(d, 1)
            rec[cle + "_nom"] = nom
        rec["datacenter_10km"] = sum(1 for la, lo, _ in dcs if km(a["lat"], a["lon"], la, lo) <= 10)
        out[code] = rec
    meta = {"source": "OpenStreetMap (© contributeurs OpenStreetMap, ODbL) via l'API Overpass",
            "requetes": REQUETES, "centrales": len(centrales), "centres_de_donnees": len(dcs),
            "distance": "à vol d'oiseau depuis la mairie", "genere": date.today().isoformat()}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": out}, f, ensure_ascii=False, indent=1)
    print(OUT, len(out), "communes ;", len(centrales), "centrales,", len(dcs), "centres de données")
    for c in ("26347", "35238", "38185", "29019"):
        print(" ", c, out.get(c))


if __name__ == "__main__":
    main()
