# prix.json : prix des maisons par commune (DVF)

## Source
- DVF géolocalisé (Etalab), https://files.data.gouv.fr/geo-dvf/latest/csv/<année>/departements/<dep>.csv.gz
  (version publiée en mai 2026).
- Départements 22, 29, 35, 56, 85, 38, plus 44, 53, 50 (communes à 50 km ou moins de Rennes). Téléchargement : `scripts/dvf_telecharger.py` (fichiers nationaux annuels de data.gouv.fr, découpés par département). Années 2022, 2023, 2024, 2025 (complète, dernière mutation au 2025-12-31).
- Le script écrit aussi `ventes.json` : la liste des ventes retenues par commune (mois, prix, surface, terrain),
  **sans adresse ni parcelle** (les conditions d'utilisation de DVF interdisent la réidentification des personnes).
  `export_site.py` la découpe par département dans `site/data/ventes/` (fenêtre « Voir les ventes » de la fiche).
- Fichiers bruts : `dvf_raw/<année>_<dep>.csv.gz`. Script : `scripts/dvf_prix.py`
  (depuis `pipeline/data` : `python3 -I ../scripts/dvf_prix.py dvf_raw base prix.json`, stdlib uniquement, environ 1 min).

## Méthode
1. Lignes `nature_mutation = Vente`, regroupées par `id_mutation`.
2. On garde les mutations avec exactement 1 local `Maison` (dédoublonné sur parcelle + surface + pièces,
   car DVF répète le local pour chaque nature de culture) et aucun autre local hors `Dépendance`
   (appartement, local commercial ou industriel : mutation rejetée). Les mutations dont la valeur foncière
   varie selon les lignes sont rejetées.
3. Terrain = somme de `surface_terrain` sur les couples distincts (parcelle, nature de culture, surface).
   Prix = `valeur_fonciere` compté une seule fois par mutation.
4. Valeurs aberrantes exclues : prix < 50 k€ ou > 3 M€, surface bâtie < 30 m², €/m² hors de [500, 15000].
5. Statistiques par commune, sur les 4 années cumulées :
   - `n_ventes`, `prix_median`, `prix_m2_median`, `surface_mediane`, `terrain_median`
   - `n_cible` : surface 100–200 m², terrain 300–1650 m², prix ≤ 600 k€
   - `n_ideal` : surface 120–200 m², terrain 300–1650 m², prix ≤ 450 k€
   - `par_annee` : {année: {n, prix_m2_median}}, `prix_m2_dernier_an` (2025)
   - `tendance_pct` : €/m² médian 2025 comparé à 2022, renseigné seulement si n ≥ 5 pour chacune des deux années (1585 communes)
   - `prix_m2_retenu` : médiane brute si n ≥ 5, sinon valeur lissée
   - `prix_125` = `prix_m2_retenu` × 125, arrondi au millier d'euros
6. Lissage (`lisse: true`) si n < 5 : moyenne pondérée des médianes €/m² des 8 communes les plus proches
   ayant n ≥ 5 (distance entre mairies), poids = √n / (1 + d_km). Les ventes propres de la commune,
   s'il y en a, entrent avec un poids √n à distance 0. Champs ajoutés : `prix_m2_lisse`,
   `voisins_lissage`, `dist_max_voisins_km`.

## Effectifs
- 1 457 056 lignes lues, 502 933 mutations de vente, 206 286 avec une seule maison, **191 279 ventes retenues**.
- Rejets : 7 551 avec plusieurs maisons, 5 532 avec d'autres locaux, 7 422 sur le prix, 1 063 sur la surface,
  824 sur le €/m², 166 avec des données manquantes.
- Ventes par département : 85 : 36 138, 29 : 35 574, 35 : 32 081, 56 : 31 322, 22 : 28 850, 38 : 27 314.
- Sur 1999 communes (calcul de décembre 2026 sur la dernière publication DVF) : 1994 ont au moins une vente, **1963 ont n ≥ 5**, 36 sont lissées (34 avec 1 à 4 ventes,
  5 sans aucune vente : Île-de-Sein, Île-Molène, Chalon, Cognet, Oulles).

## Rattachement aux codes COG (alti.json)
Ventes non rattachées : **0**. 317 ventes ont été recodées (détail dans `codes_remappes` de prix.json) :
- Communes nouvelles postérieures aux données 2022–2024, par le préfixe des identifiants de parcelle
  (`<nouveau code><suffixe ancien>…`) : 22027 et 22043 → 22241 (Plumieux), 22200 → 22237, 22309 → 22147,
  35112 → 35062, 85021 → 85076, 85037 et 85053 → 85289, 85041 et 85271 → 85292, 85233 → 85223, 85307 → 85001.
  Les lignes avec un ancien code n'ont pas de coordonnées. Quand elles en ont, le rattachement se fait
  par point dans polygone (`base/geo/com_XX.geojson`).
- Communes rétablies L'Oie (85165) et Sainte-Florence (85212), codées 85084 (Essarts-en-Bocage) dans DVF :
  rattachées par `ancien_code_commune` ou par le préfixe de parcelle (165, 212). Cela donne 40 et 45 ventes.
- Codes COG absents de DVF : 29083, 29084 (îles), 85165, 85212.

## Limites
- Il s'agit de médianes de prix de vente réels, sans correction de l'état du bien, de la vue ou de l'ancienneté.
  Le `prix_125` extrapole linéairement le €/m² médian, alors que les grandes maisons ont souvent un €/m² plus bas.
- Le €/m² médian se calcule sur la surface bâtie DVF (surface réelle), pas sur la surface habitable Carrez.
  Les terrains peuvent inclure des parcelles agricoles ou boisées vendues avec la maison.
- Les communes dont la surface médiane est petite (ex. Lans-en-Vercors, 80 m²) ont un €/m² plus élevé,
  ce qui gonfle leur `prix_125`.
- Les valeurs lissées sont des estimations. Pour Île-de-Sein et Île-Molène, elles sont calculées à partir de
  communes du continent et n'ont donc pas de sens.
- Tendance : médiane globale −0,8 % entre 2022 et 2025, avec une baisse plus nette dans les marchés chers
  (Rennes −14 %, Villard-de-Lans −14 %). Sur de petits effectifs, l'écart d'une année à l'autre est surtout du bruit.

## Contrôles
| Commune | n | €/m² méd. | prix méd. | surf. méd. | terrain méd. | €/m² 2025 | prix_125 | n_cible / n_ideal |
|---|---|---|---|---|---|---|---|---|
| Villard-de-Lans 38548 | 92 | 4 623 | 544 800 | 120 | 811 | 4 327 | 578 000 | 23 / 3 |
| Lans-en-Vercors 38205 | 72 | 4 876 | 378 000 | 80 | 562 | 4 932 | 610 000 | 10 / 3 |
| Rennes 35238 | 1766 | 4 825 | 462 750 | 100 | 299 | 4 500 | 603 000 | 247 / 49 |
| Les Sables-d'Olonne 85194 | 2606 | 4 057 | 335 000 | 87 | 335 | 3 862 | 507 000 | 420 / 77 |
| Grenoble 38185 | 265 | 3 552 | 351 000 | 96 | 355 | 3 382 | 444 000 | 69 / 19 |
| Brest 29019 | 2406 | 2 416 | 226 000 | 94 | 328 | 2 415 | 302 000 | 657 / 267 |
| Vannes 56260 | 1132 | 4 155 | 450 000 | 110 | 448 | 4 103 | 519 000 | 338 / 77 |

Ces ordres de grandeur sont cohérents avec les prix de marché connus (maisons de station dans le Vercors,
Rennes intra-muros, littoral vendéen).
