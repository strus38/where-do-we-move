# ski.json : communes de montagne et accès aux stations de ski (Isère et autour de Tain-Tournon)

Depuis décembre 2026 : aussi les communes de 26, 07, 42, 43, 69 du périmètre Tain-Tournon (stations du Vercors drômois,
de l'Ardèche, de la Haute-Loire et de la Loire ; emprise des stations élargie à 44,1-45,9 N, 3,6-6,55 E).

## Fichiers

| Fichier | Script | Source |
|---|---|---|
| `ref/montagne.json` | `scripts/ref_montagne.py` | DGALN, « Communes de la loi Montagne au Code officiel géographique », COG 2022 (data.gouv.fr, Licence Ouverte 2.0) |
| `ref/stations_ski.json` | `scripts/ref_ski.py` | OpenSkiMap (`ski_areas.csv`, `lifts.csv`, https://openskimap.org) et géométrie des remontées OpenStreetMap via Overpass, © contributeurs OpenStreetMap (ODbL) |
| `ski.json` | `scripts/ski_access.py` | les deux fichiers ci-dessus + temps de route OSRM |

Fichiers sources attendus dans `data/sources/` : `montagne/loi_montagne_cog2022.xlsx`,
`openskimap/ski_areas.csv`, `openskimap/lifts.csv`, `openskimap/osm_aerialways.json`
(requête Overpass `way[aerialway]` sur l'emprise 44,45 / 4,9 / 45,85 / 6,55).

## Méthode

1. **Montagne** : commune classée en zone de montagne (loi Montagne de 1985, liste officielle : 220 communes de
   l'Isère, aucune en Bretagne ni en Vendée) **et** mairie à 600 m ou plus. Résultat : 119 communes.
   `zone_montagne` garde l'appartenance à la zone officielle, y compris pour les vallées plus basses
   (Allevard, Le Bourg-d'Oisans…), que le site signale sans leur appliquer les critères « montagne ».
2. **Stations** : domaines OpenSkiMap en exploitation avec des pistes de descente, dans l'emprise ;
   les doublons qui partagent des remontées sont fusionnés. Pour chacun : nombre de remontées, km de pistes,
   altitude du sommet. Points d'accès = gares aval des remontées (premier nœud OSM de la remontée),
   au plus 3 par domaine, distants d'au moins 2 km. Résultat : 54 domaines, 90 points d'accès.
3. **Temps de route** : OSRM (router.project-osrm.org, voiture), de la mairie au point d'accès le plus proche,
   pour les communes de montagne et celles à moins de 40 km d'une station ; estimation orthodromique × 1,5 à
   45 km/h au-delà (`source = "estime"`, toutes nettement au-dessus de 20 min).

## Champs par commune

- `zone_montagne`, `montagne` (règle ci-dessus), `alt`.
- `station_tout`, `station_3`, `station_10`, `station_haut` : station la plus proche respectivement de toutes
  tailles, avec au moins 3 remontées, au moins 10 remontées, et dont le sommet est à 1 800 m ou plus :
  `{nom, minutes, km, source, remontees, km_pistes, alt_max}`.
- `stations_45` : `[nom, minutes]` pour toutes les stations à 45 min ou moins.

## Résultats (119 communes de montagne, station à 20 min ou moins)

- toutes tailles : 63 ; ≥ 3 remontées : 61 ; ≥ 10 remontées : 52 ; sommet ≥ 1 800 m : 47.

Le site utilise « ≥ 3 remontées » pour le critère ski du jeu « Étude d'origine ».

## Limites

- OSRM sous-estime les montées en lacets et ignore neige, chaînes, trafic du week-end et fermetures de cols :
  compter plusieurs minutes de plus en hiver.
- La présence d'une station dans OpenSkiMap ne garantit pas son ouverture chaque saison ; les petites stations
  basses ferment souvent faute de neige (le critère « sommet ≥ 1 800 m » sert à les écarter).
- Le point de départ est la mairie : dans les grandes communes, un hameau peut être nettement plus proche ou plus loin.
