#!/usr/bin/env python3
"""Rafraîchit les données du site : télécharge les sources publiques, relance les étapes concernées, exporte.

Lancé deux fois par semaine par .github/workflows/actualiser.yml (et à la main : python3 -I pipeline/scripts/actualiser.py).

Principe : chaque source est téléchargée depuis son adresse officielle (ou la ressource la plus récente du jeu
data.gouv.fr). Une étape n'est relancée que si toutes ses sources ont pu être téléchargées ; sinon son résultat
déjà versionné (pipeline/data/*.json) est gardé tel quel. Une source en panne ne bloque donc pas les autres.
Les étapes à base d'itinéraires (OSRM) ne sont relancées que si leurs points d'arrivée ont changé.

Ne sont pas rafraîchis (données fixes) : normales climatiques Météo-France 1991-2020, relief IGN, périmètre et
altitudes des mairies, liste loi Montagne (COG 2022), bulletin DGAC 2025 (liaisons vers Paris).
Millésimes à changer à la main une fois par an : REI (taxe foncière), SSMSI (années moyennées), BPE.
"""
import json, os, re, subprocess, sys, time, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
PIPE = os.path.dirname(HERE)
DATA = os.environ.get("ETUDE_DATA") or os.path.join(PIPE, "data")
SRC = os.path.join(DATA, "sources")
UA = {"User-Agent": "etude-communes/1.0 (actualisation automatique)"}
DGOUV = "https://www.data.gouv.fr/api/1/datasets/{}/"
DEPS_DVF = ("22", "29", "35", "38", "56", "85", "44", "53", "50", "26", "07", "42", "43", "69")
OVERPASS = ("https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter")


def dgouv(jeu, titre, fmt=None):
    """Ressource la plus récente d'un jeu data.gouv.fr dont le titre correspond à l'expression."""
    def url():
        d = json.load(urllib.request.urlopen(urllib.request.Request(DGOUV.format(jeu), headers=UA), timeout=60))
        rs = [r for r in d["resources"] if re.search(titre, r["title"], re.I) and (not fmt or r["format"] == fmt)]
        if not rs:
            raise LookupError(f"aucune ressource « {titre} » dans {jeu}")
        r = max(rs, key=lambda r: r.get("last_modified") or "")
        return r["url"], r["title"]
    return url


def melodi(jeu):
    """Fichier CSV d'un jeu du catalogue de l'Insee (API Melodi, sans clé) : le millésime le plus récent."""
    def url():
        d = json.load(urllib.request.urlopen(urllib.request.Request(
            "https://api.insee.fr/melodi/catalog/" + jeu, headers=UA), timeout=60))
        ps = [p for p in d["product"] if p["id"].endswith("_CSV_FR")]
        if not ps:
            raise LookupError(f"aucun fichier CSV dans {jeu}")
        p = max(ps, key=lambda p: p["id"])
        return p["accessURL"], p["id"]
    return url


def georisques(base, dep):
    """Fichier d'une base Géorisques pour un département (service de téléchargement du site Géorisques)."""
    def url():
        u = f"https://www.georisques.gouv.fr/webappReport/ws/telechargements/formats/zip/{base}?echelle=departementale&codeDepartement={dep}"
        d = json.load(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60))
        if not d:
            raise LookupError(f"aucun fichier {base} pour le département {dep}")
        return d[0]["lienFichier"], d[0]["lienFichier"].rsplit("/", 1)[-1]
    return url


def overpass(requete):
    return ("overpass", requete)


# fichier (dans sources/) -> adresse, ou fonction qui la trouve, ou requête Overpass
SOURCES = {
    "georisques/catnat.csv": dgouv("arretes-de-catastrophe-naturelle-par-commune", r"^catnat\.csv$"),
    "georisques/gaspar.zip": "https://files.georisques.fr/GASPAR/gaspar.zip",
    # carte d'exposition au retrait-gonflement des argiles 2026 (base « alearg_25 » de Géorisques), par département
    **{f"argiles/AleaRG_{d}.zip": georisques("alearg_25", d) for d in DEPS_DVF},
    "georisques/icpe.csv": "https://mapsref.brgm.fr/wxs/georisques/georisques_dl?&service=wfs&version=2.0.0&request=getfeature&typename=InstallationsClassees&outputformat=CSVTEXT",
    "population/DS_RP_POPULATION_PRINC.zip": melodi("DS_RP_POPULATION_PRINC"),
    "ssmsi/delinquance_com.csv.gz": dgouv("bases-statistiques-communale-departementale-et-regionale-de-la-delinquance-"
                                          "enregistree-par-la-police-et-la-gendarmerie-nationales", r"^COM - ", "csv.gz"),
    "arcep/*-commune.zip": dgouv("le-marche-du-haut-et-tres-haut-debit-fixe-deploiements", r"^\d{4}T\d-Commune$"),
    "drees/apl_mg.xlsx": dgouv("laccessibilite-potentielle-localisee-apl", r"m.decins g.n.ralistes\.xlsx$"),
    "dgfip/REI-2025.zip": dgouv("6657c57abbefc8869c7c6364", r"^REI-2025-"),
    "education/ips_ecoles.csv": "https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-ips-ecoles-ap2022/exports/csv?delimiter=%3B",
    "insee_bpe/BPE25.zip": "https://www.insee.fr/fr/statistiques/fichier/8217525/BPE25.zip",
    "dgac/apt.zip": dgouv("64808a5811da153f1439914c", r"^ASP_APT_"),
    "dgac/pap.zip": dgouv("64808a5811da153f1439914c", r"^ASP_PAP_"),
    "dgac/lsn.zip": dgouv("64808a5811da153f1439914c", r"^ASP_LSN_"),
    "sncf_gtfs/gtfs.zip": "https://eu.ftp.opendatasoft.com/sncf/plandata/Export_OpenData_SNCF_GTFS_NewTripId.zip",
    "ourairports/airports.csv": "https://davidmegginson.github.io/ourairports-data/airports.csv",
    "openskimap/ski_areas.csv": "https://tiles.openskimap.org/csv/ski_areas.csv",
    "openskimap/lifts.csv": "https://tiles.openskimap.org/csv/lifts.csv",
    "sport/clubs-data-*.csv": dgouv("53699ebba3a729239d205f58", r"^clubs-data-\d{4}\.csv$"),
    "revenus/filosofi_cc.zip": melodi("DS_FILOSOFI_CC"),
    "marche/zonage_abc.csv": dgouv("656715871172d08f8f680063", r"^Liste ensemble des communes", "csv"),
    "marche/rp_logement.zip": melodi("DS_RP_LOGEMENT_PRINC"),
    "revenus/ircom.zip": dgouv("536998cba3a729239d20505e", r"^Imp.t sur les revenus de \d{4} d.clar.s en \d{4} par collectivit"),
    "sport/communes_centres.json": "https://geo.api.gouv.fr/communes?fields=code,centre&format=json",
    # contours détaillés des communes (rattachement des ventes DVF) : non versionnés, retéléchargés ici
    **{f"geo/com_{d}.geojson": f"https://geo.api.gouv.fr/departements/{d}/communes?fields=code,nom&format=geojson&geometry=contour"
       for d in DEPS_DVF},
    "openskimap/osm_aerialways.json": overpass('[out:json][timeout:180];way["aerialway"](44.1,3.6,45.9,6.55);out geom;'),
}

# étape -> (commande, sources nécessaires, fichiers produits). Ordre = ordre d'exécution.
ETAPES = [
    ("services", ["scripts/ind_services.py"], ["insee_bpe/BPE25.zip"], ["services.json"]),
    ("territoire", ["scripts/ind_territoire.py"],
     ["arcep/*-commune.zip", "georisques/catnat.csv", "drees/apl_mg.xlsx", "georisques/gaspar.zip"], ["territoire.json"]),
    ("vie locale", ["scripts/ind_vie_locale.py"],
     ["dgfip/REI-2025.zip", "ssmsi/delinquance_com.csv.gz", "education/ips_ecoles.csv"], ["vie_locale.json"]),
    ("gares", ["scripts/ref_gares.py"], ["sncf_gtfs/gtfs.zip"], ["ref/gares_paris.json"]),
    ("aéroports", ["scripts/ref_aeroports.py"], ["dgac/apt.zip", "ourairports/airports.csv"], ["ref/aeroports.json"]),
    ("accès", ["scripts/acces_paris.py"], [], ["acces.json"]),            # si gares ou aéroports ont changé
    ("stations de ski", ["scripts/ref_ski.py"],
     ["openskimap/ski_areas.csv", "openskimap/lifts.csv", "openskimap/osm_aerialways.json"], ["ref/stations_ski.json"]),
    ("accès ski", ["scripts/ski_access.py"], [], ["ski.json"]),           # si les stations ont changé
    ("ventes DVF", ["scripts/dvf_telecharger.py"], [], []),
    ("prix DVF", ["../scripts/dvf_prix.py", "dvf_raw", "base", "prix.json"], ["étape ventes DVF"] + [f"geo/com_{d}.geojson" for d in DEPS_DVF], ["prix.json", "ventes.json"]),
    ("handball", ["scripts/ind_sport.py"], ["sport/clubs-data-*.csv", "sport/communes_centres.json"], ["sport.json"]),
    ("revenus", ["scripts/ind_revenus.py"], ["revenus/filosofi_cc.zip", "revenus/ircom.zip"], ["revenus.json"]),
    ("argiles", ["scripts/ind_argiles.py"], [f"argiles/AleaRG_{d}.zip" for d in DEPS_DVF], ["argiles.json"]),
    ("géorisques", ["scripts/ind_georisques.py"], ["georisques/icpe.csv"], ["georisques.json"]),   # + API Géorisques
    ("population", ["scripts/ind_population.py"], ["population/DS_RP_POPULATION_PRINC.zip"], ["population.json"]),
    ("marché", ["scripts/ind_marche.py"], ["marche/zonage_abc.csv", "marche/rp_logement.zip"], ["marche.json"]),
    ("proximités", ["scripts/ind_proximites.py", "--telecharger"], [], ["proximites.json"]),
    ("photos", ["scripts/photos_wikidata.py"], [], ["photos.json"]),
    ("export", ["scripts/export_site.py"], [], []),
]
DEPEND = {"accès": ["ref/gares_paris.json", "ref/aeroports.json"], "accès ski": ["ref/stations_ski.json"]}


def lire_url(url, essais=3):
    for k in range(essais):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=600).read()
        except Exception as e:
            if k == essais - 1:
                raise
            print("   nouvel essai :", str(e)[:100])
            time.sleep(20 * (k + 1))


def telecharger(cle, quoi):
    if isinstance(quoi, tuple):                                   # Overpass : plusieurs serveurs
        corps = urllib.parse.urlencode({"data": quoi[1]}).encode()
        for serveur in OVERPASS * 2:
            try:
                brut = urllib.request.urlopen(urllib.request.Request(serveur, data=corps, headers=UA), timeout=300).read()
                if json.loads(brut).get("elements"):
                    return brut, cle
            except Exception as e:
                print("   ", serveur, str(e)[:100])
            time.sleep(15)
        raise RuntimeError("Overpass indisponible")
    url, titre = quoi() if callable(quoi) else (quoi, None)
    brut = lire_url(url)
    if len(brut) < 200 or brut[:15].lower().startswith((b"<!doctype", b"<html")):
        raise RuntimeError("réponse inattendue (page HTML ou fichier vide)")
    if "*" in cle:                                                # nom du fichier publié, ex. 2026t2-commune.zip
        cle = os.path.join(os.path.dirname(cle), os.path.basename(urllib.parse.urlparse(url).path))
    return brut, cle


def contenu(chemin):
    try:
        with open(os.path.join(DATA, chemin), "rb") as f:
            return f.read()
    except OSError:
        return None


def sans_date(brut):
    """Contenu d'un fichier de référence sans sa date de génération, pour voir s'il a vraiment changé."""
    if brut is None:
        return None
    j = json.loads(brut)
    if isinstance(j, dict) and isinstance(j.get("meta"), dict):
        j["meta"].pop("genere", None)
    return json.dumps(j, sort_keys=True)


def dates_seules():
    """Remet les fichiers versionnés dont seule la date de génération a changé : pas de commit pour rien."""
    racine = os.path.dirname(PIPE)
    r = subprocess.run(["git", "diff", "--name-only", "--", "pipeline/data", "site/data"], cwd=racine,
                       capture_output=True, text=True)
    for chemin in r.stdout.split():
        if not chemin.endswith(".json"):
            continue
        ancien = subprocess.run(["git", "show", "HEAD:" + chemin], cwd=racine, capture_output=True).stdout
        try:
            if ancien and sans_date(ancien) == sans_date(open(os.path.join(racine, chemin), "rb").read()):
                with open(os.path.join(racine, chemin), "wb") as f:
                    f.write(ancien)
        except ValueError:
            pass


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ok, rapport = set(), []
    for cle, quoi in SOURCES.items():
        try:
            brut, nom = telecharger(cle, quoi)
            chemin = os.path.join(SRC, nom)
            os.makedirs(os.path.dirname(chemin), exist_ok=True)
            with open(chemin + ".tmp", "wb") as f:
                f.write(brut)
            os.replace(chemin + ".tmp", chemin)
            ok.add(cle)
            print(f"ok   {cle} ({len(brut) // 1024} Ko)")
        except Exception as e:
            rapport.append(f"source {cle} : {e}")
            print(f"ÉCHEC {cle} : {e}")

    avant = {}
    for nom, cmd, besoins, sorties in ETAPES:
        manque = [b for b in besoins if b not in ok]
        if manque:
            rapport.append(f"étape {nom} non relancée (sources absentes : {', '.join(manque)}) : résultat précédent gardé")
            continue
        if nom in DEPEND and all(sans_date(contenu(f)) == sans_date(avant.get(f, contenu(f))) for f in DEPEND[nom]):
            print(f"--   {nom} : points d'arrivée inchangés, pas de nouveau calcul d'itinéraires")
            continue
        for s in sorties:
            avant.setdefault(s, contenu(s))
        for f in sum((DEPEND.get(n, []) for n, *_ in ETAPES), []):
            avant.setdefault(f, contenu(f))
        cwd = DATA if cmd[0].startswith("../") else PIPE
        print(f"==   {nom}", flush=True)
        r = subprocess.run([sys.executable, "-I", *cmd], cwd=cwd, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        if not r.returncode:
            ok.add("étape " + nom)
        else:
            rapport.append(f"étape {nom} en échec (code {r.returncode})")
            for s in sorties:                                     # on remet le résultat précédent
                if avant.get(s) is not None:
                    with open(os.path.join(DATA, s), "wb") as f:
                        f.write(avant[s])

    dates_seules()
    print("\n".join(["", "Bilan :"] + (rapport or ["tout a été rafraîchi"])))
    # Échec seulement si l'export lui-même n'a pas pu se faire
    sys.exit(1 if any(l.startswith("étape export") for l in rapport) else 0)


if __name__ == "__main__":
    main()
