#!/usr/bin/env python3
"""Exporte les indicateurs bruts par commune pour le site statique (site/data/communes.json).

Le site applique lui-même les critères (modifiables par l'utilisateur) : ce fichier ne contient
aucun verdict, seulement des mesures. Bibliothèque standard uniquement.

Usage : python3 -I pipeline/scripts/export_site.py [dossier_données] [sortie.json]
  dossier_données : par défaut pipeline/data (ou $ETUDE_DATA)
  sortie          : par défaut site/data/communes.json
"""
import json, os, sys
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = (sys.argv[1] if len(sys.argv) > 1 else None) or os.environ.get("ETUDE_DATA") \
    or os.path.join(os.path.dirname(HERE), "data")
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(
    os.path.dirname(os.path.dirname(HERE)), "site", "data", "communes.json")

SERVICES = ("supermarche", "alimentation", "boulangerie", "medecin", "pharmacie", "hopital", "urgences", "maternite",
            "ecole", "college", "lycee", "poste", "gare", "piscine", "cinema")
DEPS = ("22", "29", "35", "56", "85", "38", "44", "53", "50", "26", "07", "42", "43", "69")
RISQUES = ("ppri", "azi", "pprmt", "rq_inond", "rq_crue", "rq_crue_rapide", "rq_ruissellement", "rq_nappe",
           "rq_submersion", "rq_terrain", "rq_littoral", "rq_tempete", "rq_feu", "rq_avalanche", "rq_seisme",
           "rq_barrage", "rq_industriel", "rq_nucleaire", "rq_nb")
# 44, 53, 50 : seulement les communes à 50 km ou moins de Rennes ou 20 km de Pornichet (ref_perimetre.py), rangées avec la Bretagne
ZONE = {"22": "Bretagne", "29": "Bretagne", "35": "Bretagne", "56": "Bretagne",
        "85": "Vendée", "38": "Isère", "44": "Bretagne", "53": "Bretagne", "50": "Bretagne",
        "26": "Drôme-Ardèche", "07": "Drôme-Ardèche", "42": "Drôme-Ardèche", "43": "Drôme-Ardèche", "69": "Drôme-Ardèche"}


def charger(nom, cle="communes"):
    p = os.path.join(DATA, nom)
    if not os.path.exists(p):
        print("absent :", nom, file=sys.stderr)
        return {}, {}
    j = json.load(open(p, encoding="utf-8"))
    return (j.get(cle, {}) if cle else j), j


def r(v, n=1):
    return None if v is None else round(v, n)


def arrondir(coords, n=3):
    """Arrondit un anneau ou une liste d'anneaux en supprimant les points répétés."""
    if coords and isinstance(coords[0], (int, float)):
        return [round(coords[0], n), round(coords[1], n)]
    out = [arrondir(c, n) for c in coords]
    if out and isinstance(out[0], list) and out[0] and isinstance(out[0][0], (int, float)):
        out = [p for i, p in enumerate(out) if i == 0 or p != out[i - 1]]
    return out


def valide(g):
    """Arrondit une géométrie et retire les anneaux réduits à moins de 4 points par l'arrondi (îlots) :
    la carte ignorait toute la commune pour un seul anneau dégénéré (ex. Quiberon, Brest)."""
    polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
    garde = []
    for p in polys:
        anneaux = [r for r in arrondir(p) if len(r) >= 4 and r[0] == r[-1]]
        if anneaux and anneaux[0] == arrondir(p[0]):  # l'anneau extérieur doit rester
            garde.append(anneaux)
    if not garde:
        return None
    return {"type": "Polygon", "coordinates": garde[0]} if len(garde) == 1 else {"type": "MultiPolygon", "coordinates": garde}


def exporter_contours(sortie):
    """Contours simplifiés des communes et limites départementales, pour la carte du site."""
    reg, _ = charger("base/regions.json", None)
    feats, lignes = [], []
    for r in (reg.get("regions") or {}).values():
        for f in r["communes"]["features"]:
            g = valide(f["geometry"])
            if g:
                feats.append({"type": "Feature", "properties": {"c": f["properties"]["c"]}, "geometry": g})
        dl = r.get("depLines")
        if dl:
            lignes.extend(dl["features"] if isinstance(dl, dict) else dl)
    geo = {"communes": {"type": "FeatureCollection", "features": feats},
           "deps": {"type": "FeatureCollection", "features": lignes}}
    with open(sortie, "w", encoding="utf-8") as fh:
        json.dump(geo, fh, ensure_ascii=False, separators=(",", ":"))
    print(sortie, len(feats), "contours,", os.path.getsize(sortie) // 1024, "Ko")


def rotation(ventes, maisons, annees=4):
    """Part des maisons de la commune vendues chaque année (ventes DVF 2022-2025 / 4 / maisons du recensement), en %."""
    if not ventes or not maisons or maisons < 20:
        return None
    return round(100 * ventes / annees / maisons, 2)


# Indice de tension du marché (0 à 100) : moyenne des rangs (centiles) de la commune parmi celles du site sur
# quatre signes de tension. Plus haut = marché plus tendu (plus de demande que d'offre).
TENSION = (("abc", 1), ("vacance_pct", -1), ("rs_pct", 1), ("tendance", 1))


def indice_tension(lignes):
    rangs = {}
    for cle, sens in TENSION:
        vals = sorted(sens * l[cle] for l in lignes if l.get(cle) is not None)
        n = len(vals)
        if n < 2:
            continue
        # centile moyen des ex aequo (le zonage ABC n'a que 5 valeurs)
        premiers, derniers = {}, {}
        for i, v in enumerate(vals):
            premiers.setdefault(v, i)
            derniers[v] = i
        rangs[cle] = {v: (premiers[v] + derniers[v]) / 2 / (n - 1) for v in premiers}
    for l in lignes:
        parts = [rangs[c][s * l[c]] for c, s in TENSION if c in rangs and l.get(c) is not None]
        if len(parts) >= 3:
            l["tension"] = round(100 * sum(parts) / len(parts))


def main():
    alti, _ = charger("base/alti.json", None)
    pts = {}
    for d in DEPS:
        for x in json.load(open(os.path.join(DATA, f"base/geo/pts_{d}.json"), encoding="utf-8")):
            pts[x["code"]] = x
    acces, acces_j = charger("acces.json")
    prix, _ = charger("prix.json")
    climat, _ = charger("climat.json")
    ski, ski_j = charger("ski.json")
    relief, _ = charger("relief.json")
    services, serv_j = charger("services.json")
    terr, terr_j = charger("territoire.json")
    vie, _ = charger("vie_locale.json")
    rev, _ = charger("revenus.json")
    prox, _ = charger("proximites.json")
    sport, _ = charger("sport.json")
    marche, _ = charger("marche.json")
    argiles, _ = charger("argiles.json")
    georisques, _ = charger("georisques.json")
    population, _ = charger("population.json")
    cps, _ = charger("base/codes_postaux.json", None)

    lignes = []
    for code, b in sorted(alti.items()):
        n = pts.get(code, {})
        a, p, c, s, rl = (acces.get(code) or {}, prix.get(code) or {}, climat.get(code) or {},
                          ski.get(code) or {}, relief.get(code) or {})
        flags = a.get("flags") or []
        ile = any(f.startswith("ile_sans_pont") for f in flags)
        notes = [f for f in flags if not f.startswith("ile_sans_pont")]
        if ile:
            notes.append("Île sans pont : temps de route non fiables (ferry), accès non calculé.")
        if p.get("lisse"):
            notes.append(f"Prix lissé sur les communes voisines ({p.get('n_ventes', 0)} vente(s) propre(s)).")

        st3, st_all, st10, st_h = (s.get("station_" + k) or {} for k in ("3", "tout", "10", "haut"))
        sv, t = services.get(code) or {}, terr.get(code) or {}

        l = {
            "c": code, "n": n.get("nom", code), "d": code[:2], "z": ZONE[code[:2]],
            "pop": n.get("population"), "cp": (cps.get(code) or [None])[0], "alt": b["alt"], "lon": b["lon"], "lat": b["lat"],
            "m": 1 if s.get("montagne") else 0, "zm": 1 if s.get("zone_montagne") else 0, "ile": 1 if ile else 0,
            # Prix (DVF 2022-2025)
            "prix_m2": p.get("prix_m2_retenu"), "prix_lisse": 1 if p.get("lisse") else 0,
            "ventes": p.get("n_ventes"), "ventes_cible": p.get("n_cible"), "ventes_ideal": p.get("n_ideal"),
            "prix_m2_2025": p.get("prix_m2_dernier_an"), "tendance": p.get("tendance_pct"),
            "surf_med": p.get("surface_mediane"), "terrain_med": p.get("terrain_median"),
            # Accès (OSRM ; gares : horaires SNCF GTFS ; aéroports : DGAC)
            "acces_min": None if ile else a.get("acces_1h_min"),
            "gare": a.get("gare_tgv_proche"), "gare_min": None if ile else a.get("gare_tgv_min"),
            "gare_trains": a.get("gare_tgv_trains_jour"),
            "gare_freq": a.get("gare_frequente"), "gare_freq_min": None if ile else a.get("gare_frequente_min"),
            "aero": a.get("aeroport_qualifiant"), "aero_min": None if ile else a.get("aeroport_qualifiant_min"),
            "pap": None if ile else a.get("porte_a_porte_paris_min"), "pap_gare": a.get("porte_a_porte_gare"),
            # Ski (Isère)
            "ski_min": r(st3.get("minutes")), "ski_nom": st3.get("nom"),
            "ski_remontees": st3.get("remontees"), "ski_km": st3.get("km_pistes"),
            "ski_min_all": r(st_all.get("minutes")), "ski_nom_all": st_all.get("nom"),
            "ski_min_10": r(st10.get("minutes")), "ski_nom_10": st10.get("nom"),
            "ski_min_haut": r(st_h.get("minutes")), "ski_nom_haut": st_h.get("nom"),
            "ski_alt_haut": st_h.get("alt_max"),
            # Soleil direct limité par le relief (Isère)
            "sol_moy": r(rl.get("ete_moyen_h")), "sol_min": r(rl.get("ete_min_h")),
            "sol_pts_moy": r(rl.get("median_points_ete_moyen_h")), "sol_21juin": r(rl.get("soleil_21juin_h")),
            # Climat (Météo-France 2011-2025)
            "j25": r(c.get("jours_25_an")), "j30": r(c.get("jours_30_an")),
            "tx_ja": r(c.get("tx_juil_aout")), "tm_ja": r(c.get("tm_juil_aout")),
            "saison": r(c.get("saison_piscine_mois_continu"), 2), "ens_ete": r(c.get("soleil_ete_h_par_jour")),
            # Territoire (Arcep, CatNat, Drees)
            "fibre": t.get("fibre_pct"), "apl": t.get("apl_mg"),
            "catnat": t.get("catnat_total"), "catnat_inond": t.get("catnat_inond"),
            "catnat_inond_rec": t.get("catnat_inond_recent"), "catnat_terrain": t.get("catnat_terrain"),
            "catnat_tempete": t.get("catnat_tempete"), "catnat_sech": t.get("catnat_secheresse"),
            **{k: (argiles.get(code) or {}).get(k) for k in ("argiles_pct", "argiles_fort_pct")},
            **{k: (georisques.get(code) or {}).get(k) for k in ("radon", "sismique", "seveso_km", "seveso_haut_km", "seveso_nom",
                                                                "seveso_haut", "sites_pollues", "casias", "mvt")},
            **{k: (population.get(code) or {}).get(k) for k in ("evol_pop", "jeunes_pct", "seniors_pct")},
            # Vie locale (DGFiP REI 2025, SSMSI 2023-2025, Éducation nationale IPS)
            "tf_taux": (vie.get(code) or {}).get("tf_taux"), "tf_moyen": (vie.get(code) or {}).get("tf_moyen"), "cambriolages": (vie.get(code) or {}).get("cambriolages"),
            "violences": (vie.get(code) or {}).get("violences"), "ips": (vie.get(code) or {}).get("ips"),
            "ips_ecoles": (vie.get(code) or {}).get("ips_ecoles"),
            # Revenus (Insee Filosofi, DGFiP IRCOM)
            **{k: (rev.get(code) or {}).get(k) for k in ("niv_vie", "pauvrete", "rfr_moyen", "imposes_pct")},
            # Proximités (OpenStreetMap, ODbL) : centrale nucléaire, centre de données, à vol d'oiseau
            "nucl_km": (prox.get(code) or {}).get("nucleaire_km"), "nucl_nom": (prox.get(code) or {}).get("nucleaire_nom"),
            "dc_km": (prox.get(code) or {}).get("datacenter_km"), "dc_nom": (prox.get(code) or {}).get("datacenter_nom"),
            "dc_10km": (prox.get(code) or {}).get("datacenter_10km"),
            # Handball (ministère des Sports / INJEP, recensement des clubs)
            "hb_clubs": (sport.get(code) or {}).get("hb_clubs"), "hb_km": (sport.get(code) or {}).get("hb_km"),
            "hb_commune": (sport.get(code) or {}).get("hb_commune"),
            # Marché du logement (zonage ABC, Insee recensement) ; rotation = ventes DVF de maisons par an / maisons
            **{k: (marche.get(code) or {}).get(k) for k in ("abc", "vacance_pct", "rs_pct", "maisons_av1971_pct", "maisons_ap2006_pct")},
            "rotation": rotation(p.get("n_ventes"), (marche.get(code) or {}).get("maisons")),
        }
        # Risques recensés (Géorisques GASPAR) : 1 = oui, 0 = non
        for k in RISQUES:
            l[k] = t.get(k)
        # Services (Insee BPE 2025) : distance à vol d'oiseau, km
        for g in SERVICES:
            l["s_" + g] = sv.get(g + "_km")
        if notes:
            l["notes"] = notes
        lignes.append({k: v for k, v in l.items() if v is not None})
    indice_tension(lignes)

    meta = {
        "genere": date.today().isoformat(),
        "communes": len(lignes),
        "gares": acces_j.get("gares"),
        "aeroports": acces_j.get("aeroports"),
        "catnat_recent_depuis": terr_j.get("meta", {}).get("catnat_recent_depuis"),
        "sources": ("DVF (DGFiP/Etalab), Météo-France, IGN RGE ALTI, geo.api.gouv.fr, SNCF (GTFS), DGAC, OurAirports, "
                    "OpenStreetMap / OpenSkiMap / OSRM, DGALN (loi Montagne), Insee BPE 2025, Arcep, "
                    "CatNat (GASPAR), Drees (APL), DGFiP (REI, IRCOM), SSMSI, Éducation nationale (IPS), Insee (Filosofi, "
                    "recensement), ministère du Logement (zonage ABC), BRGM / Géorisques (argiles 2026, radon, séismes, Seveso, sols pollués, mouvements de terrain)"),
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "communes": lignes}, f, ensure_ascii=False, separators=(",", ":"))
    print(OUT, len(lignes), "communes,", os.path.getsize(OUT) // 1024, "Ko")
    exporter_contours(os.path.join(os.path.dirname(OUT), "contours.json"))
    exporter_annexes(os.path.dirname(OUT))


def exporter_annexes(dossier):
    """Fichiers chargés à la demande par le site : ventes DVF par département, photos."""
    ventes, _ = charger("ventes.json")
    os.makedirs(os.path.join(dossier, "ventes"), exist_ok=True)
    if not ventes:  # ventes.json non versionné : sans lui, on garde les fichiers déjà publiés
        print("ventes : ventes.json absent, site/data/ventes/ inchangé")
        ventes = None
    for d in DEPS if ventes is not None else ():
        part = {c: v for c, v in ventes.items() if c.startswith(d)}
        with open(os.path.join(dossier, "ventes", f"{d}.json"), "w", encoding="utf-8") as f:
            json.dump(part, f, separators=(",", ":"))
    if ventes is not None:
        print("ventes :", sum(map(len, ventes.values())), "ventes en", len(DEPS), "fichiers")
    photos, _ = charger("photos.json")
    with open(os.path.join(dossier, "photos.json"), "w", encoding="utf-8") as f:
        json.dump(photos, f, ensure_ascii=False, separators=(",", ":"))
    print("photos :", len(photos))


if __name__ == "__main__":
    main()
