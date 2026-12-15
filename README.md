# Où chercher une maison ? Communes et critères personnalisables

Application web statique qui classe **2 411 communes** (Bretagne : 22, 29, 35, 56, plus les 32 communes de Loire-Atlantique, Mayenne et Manche à 50 km ou moins de Rennes et les 21 communes de Loire-Atlantique à 20 km ou moins de Pornichet (Saint-Nazaire, La Baule, Guérande…) ; Vendée : 85 ; Isère : 38 ;
Drôme-Ardèche : les 391 communes de Drôme, Ardèche, Loire, Haute-Loire et Rhône à 50 km ou moins de Tain-l'Hermitage / Tournon-sur-Rhône)
selon des critères que chacun peut ajouter, supprimer et régler : prix des maisons, accès à Paris,
services (commerces, médecins, hôpitaux, écoles…), fibre, risques naturels, distance aux centrales nucléaires et aux centres de données,
taxe foncière, délinquance enregistrée, club de handball,
climat, ski et soleil d'été en montagne, distance à un lieu choisi sur la carte.
Toutes les données viennent de sources publiques citées ci-dessous.

- L'interface est une carte plein écran : chaque commune est colorée selon vos règles (or = meilleur 10 %),
  un classement et une fiche par commune (jauges par règle, badges ❤️ 🔍 😐 ❌, carnet de notes).
- Tout se passe dans le navigateur : critères et notes (❤️ / 🔍 / 😐 / ❌ + commentaire) sont gardés
  dans le `localStorage`. Rien n'est envoyé à un serveur.
- 🧭 Un assistant de 4 questions crée les premières règles ; ensuite chaque règle a un histogramme et un curseur,
  et ↶ annule la dernière modification.
- 🃏 « Découvrir » montre les communes une par une (photo, faits clés) : on glisse pour donner un badge.
- ⚖️ Le comparateur met jusqu'à 4 communes côte à côte ; 👫 le duel croise les badges de deux personnes
  (échangés par lien `#duel=…`, sans les commentaires).
- Chaque fiche a une photo (Wikimedia Commons, auteur et licence affichés) et la liste des ventes de maisons
  2022-2025 (DVF, sans adresse). Le bouton 3D de la carte montre le relief.
- Un jeu de critères se partage par lien (`#criteres=…` dans l'adresse).
- Chaque fiche ouvre en un clic les maisons en vente dans la commune sur Leboncoin et Bien'ici (liens de recherche :
  aucune annonce n'est copiée ni stockée, il n'existe pas de données ouvertes des biens en vente).
- Les notes s'exportent et s'importent en JSON (sauvegarde, changement d'appareil).

## Organisation

| Dossier | Contenu |
|---|---|
| `site/` | Le site publié sur GitHub Pages : `index.html`, `style.css`, `js/engine.js` (moteur de critères, sans DOM), `js/app.js` (interface), `js/carte.js` (carte MapLibre), `js/assistant.js`, `js/decouvrir.js`, `js/comparer.js` (comparateur et duel), `js/ventes.js`, `js/dom.js` (outils communs), `data/communes.json` (indicateurs bruts par commune), `data/contours.json` (contours simplifiés), `data/photos.json` et `data/ventes/<dep>.json` (chargés à la demande) |
| `pipeline/` | Calcul des indicateurs (Python) : `scripts/`, résultats intermédiaires dans `data/`, un `*_README.md` par thème (méthode, validation, limites) |
| `tests/` | Tests du moteur (`node --test`), lancés par la CI avant chaque publication |
| `.github/workflows/pages.yml` | Tests puis publication de `site/` sur GitHub Pages |

## Lancer en local

```sh
python3 -m http.server 8000 --directory site   # puis http://localhost:8000
npm test                                        # tests du moteur (Node ≥ 20, aucune dépendance)
```

La page doit être servie en HTTP (elle charge `data/communes.json`) : l'ouvrir comme fichier ne marche pas.

Seules dépendances externes, chargées par le navigateur : MapLibre GL JS 5.24.1 (unpkg.com, version figée avec
contrôle d'intégrité SRI) et le fond de carte OpenFreeMap (style « dark », sans clé). Sans elles, le classement et
les fiches restent utilisables ; seule la carte manque.

## Publier sur GitHub Pages

1. Pousser le dépôt sur GitHub (branche `main`).
2. *Settings → Pages → Build and deployment → Source* : **GitHub Actions**.
3. Chaque push sur `main` lance les tests puis publie `site/`.
4. Le lundi et le jeudi, `.github/workflows/actualiser.yml` rafraîchit les données (voir plus bas), versionne ce qui a
   changé et republie le site. On peut aussi le lancer à la main : *Actions → Actualisation des données → Run workflow*.

## Critères

Un critère = un indicateur, un sens (plus bas ou plus haut = mieux) et jusqu'à trois seuils :

- **idéal** (facultatif), **ok**, **à vérifier jusqu'à** (facultatif) ; au-delà, le critère n'est pas tenu ;
- **éliminatoire** (non tenu → commune exclue ; zone « à vérifier » → commune à vérifier) ou **bonus** (score seulement) ;
- **portée** : toutes les communes, montagne seulement, hors montagne seulement ;
- **poids** dans le score (0 à 100), et conduite à tenir **sans donnée** (à vérifier, éliminer, ignorer).

Les indicateurs disponibles sont listés dans `site/js/engine.js` (`METRICS`). Pour en ajouter un :
le calculer dans le pipeline, l'ajouter dans `pipeline/scripts/export_site.py`, puis le déclarer dans `METRICS`.

Le jeu « Étude d'origine » reprend les règles de l'étude initiale. Ses résultats diffèrent pour 59 communes,
toutes en Isère, parce que les données de montagne et de ski sont désormais sourcées : les communes de montagne
sont celles de la zone loi Montagne avec une mairie à 600 m ou plus (les vallées basses comme Allevard passent
« hors montagne »), et les stations viennent d'OpenSkiMap / OpenStreetMap (critère : au moins 3 remontées).

## Régénérer les données

**Automatiquement, deux fois par semaine** : `python3 -I pipeline/scripts/actualiser.py` télécharge toutes les
sources qui évoluent (DVF, Arcep, CatNat, GASPAR, SSMSI, Drees, IPS, REI, BPE, horaires SNCF, DGAC, OurAirports,
OpenSkiMap, OpenStreetMap, Wikidata, clubs sportifs), relance les étapes concernées et exporte le site. Une source indisponible
ne bloque pas les autres : l'étape qui en dépend garde son résultat précédent, et le bilan le signale. Les temps
de route (OSRM) ne sont recalculés que si les gares, aéroports ou stations ont changé. Restent fixes : normales
climatiques 1991-2020, relief IGN, périmètre, zone loi Montagne (COG 2022) ; les millésimes REI, SSMSI et BPE
sont à avancer à la main une fois par an.

**À la main** : les fichiers sources (plusieurs centaines de Mo) ne sont pas versionnés : les télécharger dans
`pipeline/data/sources/` aux adresses données dans chaque `pipeline/*_README.md` (ou dans `actualiser.py`). Puis, dans l'ordre :

```sh
# 1. Références
python3 -I pipeline/scripts/ref_gares.py       # gares avec trains directs pour Paris (SNCF GTFS)
python3 -I pipeline/scripts/ref_aeroports.py   # aéroports à vols réguliers (DGAC)
python3 -I pipeline/scripts/ref_ski.py         # domaines skiables (OpenSkiMap / OSM)
python3 -I pipeline/scripts/ref_montagne.py    # zone loi Montagne (DGALN)
python3 -I pipeline/scripts/ref_perimetre.py   # communes à 50 km de Rennes et de Tain-Tournon, 20 km de Pornichet ; contours, codes postaux
python3 -I pipeline/scripts/regions_ajouts.py  # climat mensuel des communes ajoutées (même modèle)
python3 -I pipeline/scripts/dvf_telecharger.py # DVF 2022-2025, découpé par département
# 2. Temps de route (serveur public OSRM, réponses en cache)
python3 -I pipeline/scripts/acces_paris.py
python3 -I pipeline/scripts/ski_access.py
# 3. Indicateurs
python3 -I pipeline/scripts/ind_services.py    # Insee BPE
python3 -I pipeline/scripts/ind_territoire.py  # Arcep, CatNat, GASPAR (risques), Drees
python3 -I pipeline/scripts/ind_vie_locale.py  # taxe foncière (REI), délinquance (SSMSI), IPS des écoles
python3 -I pipeline/scripts/ind_argiles.py    # retrait-gonflement des argiles, carte d'exposition 2026 (BRGM / Géorisques)
python3 -I pipeline/scripts/ind_georisques.py # radon, zone sismique, Seveso, sols pollués, mouvements de terrain (API Géorisques)
python3 -I pipeline/scripts/ind_population.py # évolution et âge de la population (Insee)
python3 -I pipeline/scripts/ind_proximites.py --telecharger # centrale nucléaire, centre de données (OSM)
python3 -I pipeline/scripts/ind_sport.py      # clubs de handball (ministère des Sports / INJEP)
python3 -I pipeline/scripts/photos_wikidata.py # une photo par commune (Wikidata, Wikimedia Commons)
# 4. Export pour le site
python3 -I pipeline/scripts/export_site.py     # pipeline/data/*.json -> site/data/ (communes, contours, photos, ventes)
```

Prix (DVF), climat (Météo-France) et relief (IGN) ont leurs propres scripts, décrits dans
`prix_README.md`, `climat_README.md` et `relief_README.md`. Le dossier de données se règle avec la
variable `ETUDE_DATA` (par défaut `pipeline/data`).

Limites connues du pipeline :
- `base/alti.json`, `base/geo/pts_*.json`, `base/stations.json` et `base/regions.json` sont fournis tels quels :
  le script qui les a produits n'est pas dans ce dépôt.
- Les temps de route OSRM sont en circulation fluide, sans neige : souvent 10 à 25 % trop optimistes.
- Les distances aux services sont à vol d'oiseau.

## Sources et licences des données

Licence Ouverte Etalab 2.0 :
- DVF (DGFiP / Etalab) — prix des maisons ;
- Météo-France, données climatologiques — climat ;
- IGN RGE ALTI, geo.api.gouv.fr — relief, découpage et population des communes ;
- DGAC, trafic aérien commercial (série ASP_APT, bulletin 2025) — aéroports ;
- DGALN, communes de la loi Montagne (COG 2022) — zone de montagne ;
- Insee, Base permanente des équipements 2025 — services ;
- Arcep, déploiements fibre par commune (2026 T2) — fibre ;
- Arrêtés de catastrophe naturelle par commune et base GASPAR de Géorisques (DDRM, PPRN, AZI) — risques ;
- API Découpage administratif (geo.api.gouv.fr) et altimétrie IGN — communes ajoutées autour de Rennes, de Tain-Tournon et de Pornichet, codes postaux ;
- BRGM / Géorisques, carte d'exposition au retrait-gonflement des argiles 2026 (arrêté du 9 janvier 2026) — part de la commune en exposition moyenne ou forte ;
- Géorisques (API et installations classées) — radon (IRSN / ASNR), zone sismique, sites Seveso, sites et sols pollués (BASOL, SIS, CASIAS), mouvements de terrain (BDMvt) ;
- Insee, recensement (évolution et structure de la population, période de construction des logements) ;
- Drees, Accessibilité potentielle localisée aux médecins généralistes (2024) — santé ;
- DGFiP, fichier REI 2025 — taux de taxe foncière ;
- Ministère de l'Intérieur (SSMSI), délinquance enregistrée par commune 2016-2025 — cambriolages, violences ;
- Ministère de l'Éducation nationale, indices de position sociale des écoles — IPS ;
- Ministère chargé des Sports / INJEP, recensement des licences et clubs (2023, géocodé par l'Insee) — clubs de handball.

CC0 : Wikidata — choix de la photo de chaque commune. Photos : Wikimedia Commons, licence propre à chaque fichier
(auteur et licence affichés sous la photo). Relief 3D : Mapzen Terrain Tiles (AWS Open Data).

ODbL :
- SNCF Voyageurs, horaires SNCF (GTFS) — gares et temps de train vers Paris ;
- © contributeurs OpenStreetMap, OpenSkiMap — stations de ski ; temps de route calculés avec OSRM ;
- © contributeurs OpenStreetMap — centrales nucléaires et centres de données (la carte OSM des centres de données n'est pas complète).

Domaine public : OurAirports — coordonnées des aéroports.

Fond de carte : OpenFreeMap, © OpenMapTiles, © contributeurs OpenStreetMap.
