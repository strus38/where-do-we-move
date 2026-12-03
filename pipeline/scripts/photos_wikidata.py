#!/usr/bin/env python3
"""Une photo par commune : image principale (propriété P18) de l'élément Wikidata de la commune.

Sources :
  - Wikidata (CC0), point d'accès SPARQL https://query.wikidata.org : commune par code Insee (P374), image (P18) ;
  - Wikimedia Commons, API imageinfo : vignette de 640 px, auteur et licence de chaque fichier.
Chaque photo garde sa propre licence (CC BY, CC BY-SA, domaine public…) : le site affiche l'auteur, la licence
et un lien vers la page du fichier sur Commons.

Écrit data/photos.json, puis export_site.py le copie dans site/data/photos.json (chargé à la demande).
Usage : python3 -I pipeline/scripts/photos_wikidata.py
"""
import html, json, os, re, sys, time, urllib.parse, urllib.request
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("ETUDE_DATA") or os.path.join(os.path.dirname(HERE), "data")
OUT = os.path.join(DATA, "photos.json")
UA = {"User-Agent": "etude-communes/1.0 (script de données publiques ; https://github.com/strus38/where-do-we-move)"}
DEPS = ("22", "29", "35", "56", "85", "38", "44", "53", "50", "26", "07", "42", "43", "69")
SPARQL = """SELECT ?insee ?img WHERE {
  ?c wdt:P374 ?insee ; wdt:P18 ?img .
  FILTER(%s)
}"""


def get(url, data=None):
    for essai in range(4):
        try:
            req = urllib.request.Request(url, data=data, headers={**UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r)
        except Exception:
            if essai == 3:
                raise
            time.sleep(5 * (essai + 1))


def texte(s):
    """Auteur Commons : du HTML (liens), on garde le texte."""
    t = html.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()
    # « No machine-readable author provided. X assumed (based on copyright claims). » -> X
    m = re.match(r"No machine-readable author provided\.\s*(.+?) assumed", t)
    if m:
        t = m.group(1)
    return re.sub(r"~[a-z]+wiki", "", t).strip()[:120]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    codes = set(json.load(open(os.path.join(DATA, "base", "alti.json"), encoding="utf-8")))
    filtre = " || ".join(f'STRSTARTS(?insee, "{d}")' for d in DEPS)
    q = urllib.parse.urlencode({"query": SPARQL % filtre, "format": "json"}).encode()
    res = get("https://query.wikidata.org/sparql", data=q)["results"]["bindings"]
    fichiers = {}
    for b in res:
        c = b["insee"]["value"]
        if c in codes and c not in fichiers:  # une commune peut avoir plusieurs images : la première suffit
            fichiers[c] = urllib.parse.unquote(b["img"]["value"].rsplit("/", 1)[-1]).replace("_", " ")
    print(len(fichiers), "communes avec une image sur", len(codes))

    infos = {}
    titres = sorted(set(fichiers.values()))
    for i in range(0, len(titres), 50):
        lot = titres[i:i + 50]
        url = "https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode({
            "action": "query", "format": "json", "prop": "imageinfo", "iiprop": "url|extmetadata",
            "iiurlwidth": 640, "iiextmetadatafilter": "Artist|LicenseShortName|LicenseUrl",
            "titles": "|".join("File:" + t for t in lot)})
        j = get(url)
        norm = {n["to"]: n["from"] for n in j["query"].get("normalized", [])}
        for p in j["query"]["pages"].values():
            ii = (p.get("imageinfo") or [None])[0]
            if not ii:
                continue
            m = ii.get("extmetadata", {})
            titre = norm.get(p["title"], p["title"])[5:]
            infos[titre] = {"u": (ii.get("thumburl") or ii["url"]).split("?")[0], "p": ii["descriptionurl"],
                            "a": texte(m.get("Artist", {}).get("value")) or "auteur inconnu",
                            "l": texte(m.get("LicenseShortName", {}).get("value")) or "voir Commons"}
        time.sleep(0.5)
    out = {c: infos[t] for c, t in sorted(fichiers.items()) if t in infos}
    meta = {"source": "Wikidata (P18, CC0) et Wikimedia Commons ; chaque photo a sa licence (champ l), auteur (a), page (p)",
            "genere": date.today().isoformat()}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": out}, f, ensure_ascii=False, separators=(",", ":"))
    print(OUT, len(out), "photos")
    for c in ("35238", "38185", "29019"):
        print(" ", c, out.get(c))


if __name__ == "__main__":
    main()
