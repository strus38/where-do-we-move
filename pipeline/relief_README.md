# Ensoleillement direct d'été limité par le relief : communes de l'Isère

Fichier : `relief.json` (607 communes : les 512 de l'Isère et les 95 communes de montagne autour de Tain-Tournon ; grille IGN élargie à l'ouest jusqu'à 3,81 E). Cela couvre uniquement le **masque du relief** : les arbres, les bâtiments, les nuages et l'orientation de la façade sont ignorés. C'est un indicateur à l'échelle de la commune, pas une vérification à l'adresse.

## Méthode
- **MNT** : IGN RGE ALTI (terrain nu), couche WMS-R `ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES` de la Géoplateforme (publique, sans clé). Elle est téléchargée en raster float32 BIL, rééchantillonnée par le serveur sur une grille de 0,0007° × 0,0005° (environ 55 m). L'emprise va de lon 4,30 à 6,75 et de lat 44,44 à 46,12, soit au moins 25 km autour de l'Isère (Savoie, Écrins, Drôme comprises). Le cache est dans `relief_cache/dem/` (20 tuiles + meta.json), téléchargé par `scripts/relief_dl_dem.py`.
- **Observateur** : altitude du MNT au point + 2 m.
- **Horizon** : azimuts de 0 à 359° par pas de 1°, 160 distances en progression logarithmique de 200 m à 25 km, interpolation bilinéaire. La correction de courbure et de réfraction est h_eff = dz − d²/(2R)·(1−0,13). On retient l'angle maximal pour chaque azimut. Les horizons des mairies (pas de 5°) sont dans `relief_cache/horizons_mairies.json`.
- **Soleil** : formules NOAA, pas de 2 min, élévation apparente du centre du disque (réfraction NOAA incluse). Le soleil compte comme visible si son élévation est > 0 et > horizon(azimut) interpolé. La durée du jour astronomique correspond à une élévation apparente > 0 (horizon plat). Les heures sont en heure légale CEST (UTC+2). Année 2026.
- **Points** : la mairie (coordonnées de `pts_38.json`), plus jusqu'à 4 points aléatoires dans le polygone communal. Ces points sont pris à ±150 m de l'altitude de la mairie, sur une pente < 35 %, et espacés d'au moins 300 m (sélection du point le plus éloigné, graine = code INSEE). C'est une approximation grossière de la « partie habitée ». Ces points peuvent tomber sur un versant nord boisé et inhabité, donc `min_points_*` est pessimiste. `median_points_*` est l'indicateur le plus représentatif.

## Champs (par code INSEE)
- `soleil_{1mai,21juin,15aout,1oct}_h` : heures de soleil direct à la mairie. `jour_*_h` : durée du jour astronomique.
- `lever_relief_*` / `coucher_relief_*` : première et dernière minute de soleil visible au-dessus du relief. `lever_astro_*` / `coucher_astro_*` : mêmes heures sur horizon plat. `segments_*` : nombre de plages ensoleillées (> 1 quand le soleil passe derrière un sommet en cours de journée).
- `ete_moyen_h` / `ete_min_h` : moyenne et minimum journaliers du 1er juin au 31 août. Ce sont eux qui correspondent directement au critère « 10 à 16 h en moyenne, jamais < 8 h ». Le minimum tombe en pratique fin août.
- `perte_relief_21juin_h`, `horizon_{est,sud,ouest}_moy_max_deg` : moyenne et maximum de l'horizon (en degrés) sur les secteurs 50–120°, 150–210° et 240–310°.
- `points`, `min_points_h` / `median_points_h` / `max_points_h` (21 juin). Mêmes statistiques pour `_15aout`, `_ete_moyen` et `_ete_min`. `details_points` donne le détail par point.
- `critere_relief_mairie` / `critere_relief_median_points` : `ok` si moyenne JJA ≥ 10 h et minimum ≥ 8 h, `limite` si ≥ 9 h et ≥ 7 h, sinon `non`.

## Vérifier un point précis (une maison)
```
cd pipeline/data   # dossier des données (ou $ETUDE_DATA)
uv run --no-project --with numpy python -I ../scripts/relief_soleil.py --point LON LAT
```
Le script affiche les mêmes indicateurs, plus le profil d'horizon tous les 5°. Le MNT à 55 m ne voit ni le versant juste derrière la maison (< 200 m), ni les arbres, ni les bâtiments voisins. Il faut donc toujours contrôler sur place ou sur une carte (par exemple avec les ombres portées de SunCalc ou de PeakFinder).

## Validation
- Sur horizon plat (plaine nord-Isère), le 21 juin : jour de 15,63 h, de 05:54 à 21:32 CEST. Cela correspond au calcul analytique (15,63 h, lever 05:53, coucher 21:30).
- Horizon recalculé avec l'API altimétrique IGN en pleine résolution (pas de 5°, 40 distances) : écart sur la durée au 21 juin de 0,03 à 0,24 h (Bourg-d'Oisans 10,47 contre 10,23 ; Lans 12,70 contre 12,73 ; Grenoble 14,73 contre 14,83 ; Livet-et-Gavet 9,57 contre 9,73).
- Le MNT a été comparé à l'API sur 40 points aléatoires : écart médian de 6 m, maximum de 120 m (crêtes lissées par la grille à 55 m).
