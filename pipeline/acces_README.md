# Accès à Paris par commune (acces.json)

Généré par `scripts/acces_paris.py` à partir de deux fichiers de référence, eux-mêmes calculés
sur des données publiques :

| Fichier | Script | Source |
|---|---|---|
| `ref/gares_paris.json` | `scripts/ref_gares.py` | SNCF Voyageurs, horaires SNCF au format GTFS (ODbL) |
| `ref/aeroports.json` | `scripts/ref_aeroports.py` | DGAC, trafic mensuel par aéroport (série ASP_APT) et bulletin statistique 2025 (Licence Ouverte) ; coordonnées OurAirports (domaine public) |

Les réponses OSRM sont en cache dans `osrm_cache/` (clé = hash de l'URL) : le script est relançable.

## Gares (ref_gares.py)

- Fichier : `Export_OpenData_SNCF_GTFS_NewTripId.zip`
  (https://eu.ftp.opendatasoft.com/sncf/plandata/, jeu « Horaires SNCF » sur data.gouv.fr), à placer dans
  `data/sources/sncf_gtfs/gtfs.zip`. Version utilisée : 2026-12-02, circulations du 2 décembre 2026 au 31 mai 2027.
- Une gare est retenue si elle est dans l'une des zones d'étude élargies (Bretagne et voisins, Vendée et
  voisins, Isère et voisins) et qu'au moins **1 train direct par jour en moyenne** la relie à une gare
  parisienne (Montparnasse, Gare de Lyon, Bercy, Austerlitz, Saint-Lazare, Est, Nord, Massy, Marne-la-Vallée, CDG).
- `min_paris` = trajet direct le plus rapide de la période ; `trains_jour` = nombre moyen de trains directs par jour.
- Résultat : 51 gares. Lannion et Ancenis ne sont plus retenues (moins d'un direct par jour) ;
  Châtellerault, Futuroscope, Saint-Maixent, La Baule, Le Croisic, Flers, Vire, Aix-les-Bains,
  Albertville, Annecy… apparaissent.
- Variante `gare_frequente` : la gare la plus proche avec au moins 5 trains directs par jour.

## Aéroports (ref_aeroports.py)

- Trafic : DGAC, « Trafic aérien commercial mensuel français », série ASP_APT 2025
  (https://www.data.gouv.fr/datasets/64808a5811da153f1439914c), fichier `data/sources/dgac/apt.zip`.
- `vols_reguliers` : trafic passagers chacun des 12 mois de 2025 et au moins 50 000 passagers sur l'année.
- `vols_paris` : liaison listée dans le tableau des radiales (Paris ↔ province) du bulletin statistique
  DGAC 2025, § 1.2.1, p. 5 (Nantes, Brest, Rennes, Lyon). Recopié dans `PARIS_RADIALES` avec la référence.
- Coordonnées : OurAirports (https://ourairports.com/data/), `data/sources/ourairports/airports.csv`.
- Résultat : avec vols réguliers Lyon, Nantes, Brest, Rennes, La Rochelle, Poitiers ; Grenoble et Chambéry
  sont saisonniers. Quimper, Lorient et Dinard n'ont plus de trafic publié depuis 2024 (la série ne détaille
  que les aéroports au-dessus de 1 000 passagers par mois).

## Temps de route

- Départ : coordonnées de la mairie (`base/alti.json`), 2 411 communes (22, 29, 35, 56, 85, 38, 32 communes de 44, 53, 50 autour de Rennes, 21 communes de 44 autour de Pornichet et 391 communes de 26, 07, 42, 43, 69 autour de Tain-Tournon, zone de calcul « rhone »).
- API table du serveur public OSRM (router.project-osrm.org, profil voiture), requêtes de ≤ 98 coordonnées,
  pause ≥ 1,5 s, User-Agent générique, seules des coordonnées sont envoyées.
- Repli prévu : distance orthodromique × 1,35 à 65 km/h (`source_temps = "estime"`), non utilisé lors du dernier calcul.

## Indicateurs

- `acces_1h_min` = min(route vers la gare retenue la plus proche, route vers l'aéroport à vols réguliers le plus proche).
- `acces_1h` = `acces_1h_min` ≤ 60 min.
- Porte à porte Paris = route jusqu'à la gare + 15 min (`MARGE_GARE`) + train direct le plus rapide
  + 30 min dans Paris (`DERNIER_KM`), minimum sur toutes les gares de la zone. Ces deux marges sont des
  hypothèses, pas des données.
- Îles sans pont (communes insulaires de l'Association des îles du Ponant dans nos départements :
  Bréhat, Batz, Sein, Molène, Ouessant, Groix, Belle-Île ×4, Houat, Hoëdic, Île-aux-Moines, Arz, Yeu) :
  temps non calculés, signalés dans `flags`.

## Résultats (acces_1h / porte à porte ≤ 4 h 30 / total)

- 22 : 342 / 343 / 344
- 29 : 271 / 152 / 277
- 35 : 332 / 332 / 332
- 38 : 485 / 485 / 512
- 56 : 238 / 240 / 249
- 85 : 245 / 252 / 253

Par rapport à l'ancienne liste de gares (temps de mémoire), `acces_1h` ne change que pour 2 communes ;
les temps porte à porte bougent de −21 à +28 min (médiane −3 min).

## Limites

- OSRM = vitesse de flux libre, sans trafic ni conditions hivernales : temps réels souvent 10 à 25 % plus longs.
- Temps de train = meilleur direct de la période ; la plupart des trains sont plus lents.
- Les horaires GTFS couvrent environ six mois : relancer `ref_gares.py` sur un fichier récent pour mettre à jour.
- Porte à porte = scénario optimiste (pas d'attente, marge de 15 min). L'avion n'y est pas compté.
