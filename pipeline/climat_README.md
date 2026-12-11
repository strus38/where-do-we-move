# climat.json : chaleur estivale et piscine, par commune

2 411 communes (22, 29, 35, 56, 85, 38, 32 communes de 44, 53, 50 à 50 km ou moins de Rennes, 21 communes de 44 à 20 km ou moins de Pornichet et 391 communes de 26, 07, 42, 43, 69 à 50 km ou moins de Tain-Tournon, modèle « isere » ; pas de station de l'Ardèche ni de la Haute-Loire : valeurs interpolées). Période 2011-2025, données mensuelles Météo-France (MENSQ).
Construit le 2026-11-30.

## Fichiers

- `climat.json` : `{"methode", "validation", "distribution_piscine", "distribution_piscine_regle_discrete", "communes": {INSEE: {...}}}`
- `base/stations_nbjtx.json` : moyennes mensuelles NBJTX25/NBJTX30 par station (385 stations)
- `scripts/climat_stations_nbjtx.py` : agrège les fichiers `base/raw/MENSQ_*.csv.gz`
- `scripts/climat_communes.py` : interpolation par commune, validation, indicateurs, verdict (stdlib)
- `scripts/build_regions_*.py` : copies des scripts d'origine, pour référence (non modifiés)

Pour reconstruire :

    cd pipeline/data   # dossier des données (ou $ETUDE_DATA)
    python3 -I ../scripts/climat_stations_nbjtx.py base/raw base/stations_nbjtx.json
    python3 -I ../scripts/climat_communes.py base/stations_nbjtx.json base/regions.json base/alti.json climat.json

## Méthode

**Jours Tmax ≥ 25 / 30 °C** (NBJTX25, NBJTX30). Mêmes règles que `build_regions_stations.py` :
on fait la moyenne par station et par mois sur 2011-2025, et un mois n'est retenu que s'il est
renseigné au moins 10 années sur 15, pour les 12 mois. Ensuite, même méthode que
`build_regions_communes.py`, pour chaque région, indicateur et mois :
1. on ajuste une régression linéaire de la valeur sur l'altitude, sur un pool de stations
   (ouest : 22/29/35/56/85 plus les voisins 50/53/44/49/79/17, soit 172 stations ;
   Isère : 38 plus 73/26/01/69/42/05, soit 213 stations) ;
2. on interpole les résidus par IDW (6 stations les plus proches, puissance 2) ;
3. valeur de la commune = régression à l'altitude de la mairie + résidu interpolé. Le résultat est
   borné à [0, nombre de jours du mois].

**tx et ensoleillement** : repris de `base/regions.json`. Pour l'ensoleillement, c'est une IDW
simple, avec peu de stations.

## Champs par commune

| champ | définition |
|---|---|
| `jours_25_an`, `jours_25_juin_sept`, `jours_25_mois[12]` | nombre moyen de jours avec Tmax ≥ 25 °C |
| `jours_30_an` | nombre moyen de jours avec Tmax ≥ 30 °C par an |
| `tx_juil_aout` | moyenne des tx de juillet et août (tx = moyenne mensuelle des Tmax quotidiennes) |
| `tx_max_mois` | tx du mois le plus chaud |
| `tm_juil_aout` | température moyenne en juillet-août. Elle reflète la fraîcheur des nuits en altitude |
| `soleil_ete_h`, `soleil_ete_h_par_jour` | heures d'ensoleillement cumulées sur juin-juillet-août, et la même valeur divisée par 92 jours |
| `saison_piscine_mois` | **nombre de mois dont la tx est ≥ 23 °C** (comptage entier) |
| `saison_piscine_mois_liste` | liste de ces mois |
| `saison_piscine_mois_continu` | durée, en mois, pendant laquelle la courbe de tx dépasse 23 °C. Les 12 valeurs mensuelles sont placées au milieu de chaque mois et reliées par interpolation linéaire |
| `mois_tx25` | nombre de mois dont la tx est ≥ 25 °C |
| `piscine` | verdict : `bonne` / `correcte` / `faible` |

## Seuils et verdict piscine

Les seuils supposent une piscine enterrée **non chauffée**, de préférence couverte (bâche ou volet).
Ce sont des ordres de grandeur, pas une modélisation thermique.

- **Pourquoi tx ≥ 23 °C.** Dans l'Ouest, un mois avec une tx de 23 °C a une température moyenne
  journalière d'environ 18-19 °C. Avec le gain solaire et une couverture la nuit, l'eau d'une piscine
  non chauffée reste alors autour de 24-26 °C, ce qui est confortable. Un mois avec une tx de 21-22 °C
  donne de l'eau à 20-23 °C environ, ce qui n'est baignable que pour les courageux. Le seuil de 25 °C
  (`mois_tx25`) correspond à une eau chaude « sans y penser ».
- **Pourquoi `jours_25_an`.** Les jours à 25 °C ou plus sont ceux où l'on a vraiment envie de se baigner.
  25 jours par an représentent environ un jour sur quatre entre mi-juin et mi-septembre. 12 jours par an,
  c'est à peu près un jour chaud par semaine en juillet-août.
- **Pourquoi la version continue de la saison.** Le comptage entier crée un effet de seuil : une tx de
  juin à 22,9 °C ou à 23,0 °C fait passer de 2 à 3 mois. Par exemple, Les Sables-d'Olonne (juin 22,6 °C,
  2 mois, 39 j ≥ 25 °C, 840 h de soleil en été) serait classée moins bien que Rennes (juin 23,2 °C,
  3 mois). Le verdict utilise donc `saison_piscine_mois_continu`. Une valeur de 2,5 mois correspond en
  gros à la période de mi-juin à fin août.

Règle :
- **bonne** : `saison_piscine_mois_continu` ≥ 2,5 et `jours_25_an` ≥ 25
- **correcte** : `saison_piscine_mois_continu` ≥ 1 et `jours_25_an` ≥ 12. La baignade agréable se limite
  à juillet-août environ. Une pompe à chaleur rend la piscine pleinement utilisable.
- **faible** : dans les autres cas, l'eau reste fraîche sans chauffage

La distribution obtenue avec la règle à comptage entier (≥ 3 mois / ≥ 1 mois) est aussi donnée dans
`distribution_piscine_regle_discrete`.

Distribution du verdict (règle continue) :

| dép. | bonne | correcte | faible |
|---|---|---|---|
| 22 | 12 | 101 | 231 |
| 29 | 0 | 15 | 262 |
| 35 | 181 | 140 | 11 |
| 56 | 51 | 163 | 35 |
| 85 | 248 | 5 | 0 |
| 38 | 450 | 47 | 15 |

## Validation (leave-one-out sur les stations des départements cibles)

Pour chaque station, on la retire du modèle puis on compare la valeur prédite à sa position et la
valeur observée.

| | ouest (n = 89) | Isère (n = 35) |
|---|---|---|
| jours ≥ 25 °C par an : MAE / RMSE / biais | 6,3 / 8,3 / +1,6 j (moyenne observée 33 j) | 8,1 / 11,3 / +1,7 j (moyenne observée 55 j) |
| jours ≥ 25 °C de juin à septembre : MAE | 5,3 j | 6,3 j |
| jours ≥ 25 °C par mois (juin à septembre) : MAE | 1,4 j | 1,7 j |
| jours ≥ 30 °C par an : MAE | 1,7 j (moyenne observée 7 j) | 5,8 j (moyenne observée 19 j) |
| jours ≥ 25 °C par an, IDW sans correction d'altitude : MAE | 6,5 j | 19,9 j |

MAE des jours ≥ 25 °C par an, par département : 22 : 5,7 ; 29 : 4,3 ; 35 : 3,3 ; 56 : 5,9 ; 85 : 11,4.
Rappel de la validation de `regions.json` (MAE annuelle) : tx 0,33 °C dans l'ouest et 0,6 °C en Isère ;
ensoleillement 104 h/an dans l'ouest (n = 18) et 240 h/an en Isère (n = 3 seulement).

## Contrôles

| commune | alt | j25/an | j30/an | tx juil-août | soleil JJA (h/j) | mois tx≥23 (continu) | mois tx≥25 | verdict |
|---|---|---|---|---|---|---|---|---|
| Rennes 35238 | 32 | 49 | 11 | 25,1 | 666 (7,2) | 3 (2,8) | 2 | bonne |
| Brest 29019 | 54 | 15 | 2 | 21,4 | 566 (6,1) | 0 (0) | 0 | faible |
| Les Sables-d'Olonne 85194 | 4 | 39 | 11 | 24,5 | 840 (9,1) | 2 (2,5) | 0 | bonne (de justesse) |
| La Roche-sur-Yon 85191 | 71 | 58 | 17 | 25,8 | 751 (8,2) | 4 (3,3) | 2 | bonne |
| Vannes 56260 | 24 | 45 | 10 | 24,6 | 719 (7,8) | 2 (2,6) | 0 | bonne (de justesse) |
| Grenoble 38185 | 213 | 107 | 49 | 30,0 | 757 (8,2) | 4 (4,3) | 4 | bonne |
| Villard-de-Lans 38548 | 1023 | 42 | 8 | 24,1 | 758 (8,2) | 2 (1,7) | 0 | correcte |

Ces valeurs sont cohérentes avec les stations voisines : Rennes-St-Jacques 50 j, Brest-Guipavas 15 j,
Vannes-Séné 37 j, Grenoble-LVD 105 j, station de Villard-de-Lans 42 j.

## Limites

- **Gradient côte / intérieur.** Les erreurs les plus fortes se trouvent sur le littoral vendéen.
  Angles est sous-estimé de 24 j, tandis que Château-d'Olonne, Noirmoutier et Grues sont surestimés
  de 19 à 22 j. Les communes côtières, refroidies par la brise de mer, peuvent hériter de valeurs de
  stations de l'intérieur, et inversement. Le modèle ne tient pas compte de la distance à la mer.
- **Altitude en Isère.** Le verdict repose sur les Tmax. Or en altitude, les nuits sont fraîches
  (Villard-de-Lans : tm juillet-août 17 °C, tn 10 °C) et l'eau refroidit. Neuf communes au-dessus de
  900 m restent classées « bonne ». Pour ces communes, regarder aussi `tm_juil_aout`. Elles sortent de
  toute façon du critère « hors montagne ». La régression linéaire d'un comptage sur l'altitude est
  approximative au-dessus de 1200 m.
- **Ensoleillement.** Il est interpolé à partir de peu de stations (52 au total, 3 en Isère), sans
  correction de relief. Il faut le prendre comme un ordre de grandeur régional.
- **Climat récent.** La période 2011-2025 inclut des étés très chauds (2018, 2019, 2022, 2025). Les
  valeurs sont plus élevées que les normales 1991-2020, ce qui est pertinent pour un achat
  aujourd'hui.
- **Seuils de verdict.** Ce sont des choix raisonnés, pas des normes. Une pompe à chaleur avec une
  couverture rend une piscine utilisable de mai-juin à septembre partout hors montagne. Le verdict
  mesure ce que le climat apporte seul.
