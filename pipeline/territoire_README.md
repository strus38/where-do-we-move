# Services, santé, fibre et risques (services.json, territoire.json)

## services.json : `scripts/ind_services.py`

Source : Insee, Base permanente des équipements (BPE) 2025, fichier détail géolocalisé
(https://www.insee.fr/fr/statistiques/8217525, Licence Ouverte 2.0), à placer dans
`data/sources/insee_bpe/BPE25.zip`.

Pour chaque commune et chaque groupe d'équipements : distance **à vol d'oiseau** de la mairie au plus
proche (`<groupe>_km`, dans ou hors de la commune) et nombre dans la commune (`<groupe>_nb`).

| Groupe | Codes BPE |
|---|---|
| supermarche | B104, B105 |
| alimentation | B201, B202, B207 |
| boulangerie | B207 |
| medecin | D265 |
| pharmacie | D307 |
| hopital | D101 (soins de courte durée : médecine, chirurgie, obstétrique) |
| urgences | D106 |
| maternite | D107 |
| ecole | C107, C108, C109 |
| college | C201 |
| lycee | C301, C302 |
| poste | A206, A207, A208 |
| gare | E107, E108, E109 |
| piscine | F101 |
| cinema | F303 |

Limite : la distance par la route est en général 1,2 à 1,5 fois plus longue. Les équipements sans
coordonnées (rares) sont comptés dans la commune mais pas dans les distances.

## territoire.json : `scripts/ind_territoire.py`

| Champ | Source |
|---|---|
| `fibre_pct`, `fibre_locaux` | Arcep, « Le marché du haut et très haut débit fixe (déploiements) », fichier communal 2026 T2 (data.gouv.fr, Licence Ouverte). `fibre_pct` = locaux raccordables FttH / locaux. Fichier `data/sources/arcep/2026t2-commune.zip` |
| `catnat_inond`, `catnat_terrain`, `catnat_secheresse`, `catnat_total`, `catnat_inond_recent` | Arrêtés de catastrophe naturelle par commune (TACCT, à partir de la base GASPAR), data.gouv.fr, Licence Ouverte 2.0. Fichier `data/sources/georisques/catnat.csv`. « recent » = événements depuis 2005 |
| `apl_mg`, `apl_mg65` | Drees, Accessibilité potentielle localisée aux médecins généralistes, feuille la plus récente (APL 2024), tous médecins et médecins de 65 ans ou moins (data.gouv.fr, Licence Ouverte 2.0). Fichier `data/sources/drees/apl_mg.xlsx` |

### Risques recensés (base GASPAR)

Source : Géorisques, base GASPAR (https://files.georisques.fr/GASPAR/gaspar.zip, version du 2 novembre 2026,
Licence Ouverte 2.0), à placer dans `data/sources/georisques/gaspar.zip`.

| Champ (1 = oui) | Contenu |
|---|---|
| `ppri`, `pprmt` | plan de prévention des risques naturels inondation / mouvement de terrain, opposable ou prescrit (table PPRN) |
| `azi` | commune couverte par un atlas des zones inondables (table AZI) |
| `rq_inond`, `rq_crue`, `rq_crue_rapide`, `rq_ruissellement`, `rq_nappe`, `rq_submersion`, `rq_littoral`, `rq_terrain`, `rq_tempete`, `rq_feu`, `rq_avalanche`, `rq_seisme`, `rq_barrage`, `rq_industriel`, `rq_nucleaire` | risque listé pour la commune dans le dossier départemental des risques majeurs (table DDRM ; codes dans `DDRM` du script) |
| `rq_nb` | nombre de risques naturels listés (crue, ruissellement, nappe, submersion, terrain, tempête, feu, avalanche, séisme) |
| `catnat_tempete` | arrêtés CatNat « Cyclones / Tempêtes » |

Chaque préfecture remplit le DDRM à sa façon : la tempête est notée pour toutes les communes des Côtes-d'Armor,
d'Ille-et-Vilaine, du Morbihan et des communes ajoutées, pour aucune du Finistère, de la Vendée et de l'Isère ;
le Morbihan note l'inondation sans préciser le type (pas de `rq_crue`). Ces champs distinguent mal deux communes
de départements différents. Les arrêtés CatNat tempête datent surtout de 1987 et 1999.

## vie_locale.json : `scripts/ind_vie_locale.py`

| Champ | Source |
|---|---|
| `tf_taux` | DGFiP, fichier REI 2025 (`data/sources/dgfip/REI-2025.zip`) : taux de taxe foncière bâtie applicable = commune (E12) + syndicats (E22) + intercommunalité (E32) + TSE (E52) + GEMAPI (E52gGEMAPI), hors ordures ménagères. Renseigné pour les 2 390 communes |
| `cambriolages`, `violences` | Ministère de l'Intérieur (SSMSI), base communale de la délinquance enregistrée 2016-2025 (`data/sources/ssmsi/delinquance_com.csv.gz`) : moyenne 2023-2025 des taux pour 1 000 logements (cambriolages) ou 1 000 habitants (violences physiques hors cadre familial). Vide si une des trois années n'est pas diffusée (petits nombres) : environ 430 communes renseignées |
| `ips`, `ips_ecoles` | Éducation nationale, IPS des écoles à partir de 2022 (`data/sources/education/ips_ecoles.csv`) : moyenne simple des écoles de la commune, rentrée la plus récente (2024-2025). 1 553 communes ont au moins une école |

## proximites.json : `scripts/ind_proximites.py`

Distance à vol d'oiseau de la mairie à la centrale nucléaire et au centre de données les plus proches
(© contributeurs OpenStreetMap, ODbL, via l'API Overpass ; réponses brutes dans `data/sources/osm/`).

| Champ | Contenu |
|---|---|
| `nucleaire_km`, `nucleaire_nom` | `power=plant` + `plant:source=nuclear`, en France et aux frontières ; sites `disused` / `abandoned` écartés. Le réacteur de recherche de l'ILL (Grenoble, 57 MW) est gardé et signalé « réacteur de recherche ». Brennilis, à l'arrêt, n'est pas compté |
| `datacenter_km`, `datacenter_nom`, `datacenter_10km` | `telecom=data_center` ou `building=data_center` (un même site saisi deux fois n'est compté qu'une fois). OSM n'est pas exhaustif : la distance réelle peut être plus courte |

## sport.json : `scripts/ind_sport.py`

Ministère chargé des Sports / INJEP, « Données géocodées issues du recensement des licences et clubs auprès des
fédérations sportives agréées », fichier `clubs-data-2023.csv` (data.gouv.fr, Licence Ouverte 2.0), dans
`data/sources/sport/`. Fédération française de handball = code 115 (2 311 clubs en France en 2023).

| Champ | Contenu |
|---|---|
| `hb_clubs` | Nombre de clubs de handball dont le siège est dans la commune (somme des lignes par quartier) |
| `hb_km`, `hb_commune` | Distance à vol d'oiseau de la mairie au centre (geo.api.gouv.fr) de la commune la plus proche qui a un club, en France entière ; 0 si la commune en a un |

Limites : un club est compté au siège déclaré, il peut jouer dans une salle d'une commune voisine (ex. Grenoble : aucun
club à son siège, Saint-Martin-d'Hères à 2,4 km). 24 communes à club du fichier ont un code ancien sans coordonnées
actuelles et ne servent pas au calcul de distance. Le niveau des équipes n'est pas dans ces données.

## photos.json : `scripts/photos_wikidata.py`

Image principale (P18) de l'élément Wikidata de chaque commune (code Insee P374), vignette 960 px, auteur et licence
lus dans Wikimedia Commons. Les 2 390 communes ont une image. Le site affiche l'auteur, la licence et le lien du fichier.

**Non disponible** : jours de rafales ≥ 100 km/h et jours de pluie ≥ 50 mm. Ils figurent dans les fichiers
mensuels Météo-France (MENSQ, champs NBJFXI28 et NBJRR50) déjà utilisés pour le climat, mais ces fichiers n'ont
pas pu être retéléchargés depuis le réseau où ce calcul a été fait.

Limites :
- Un arrêté CatNat compte un sinistre reconnu dans la commune, pas l'exposition d'un terrain donné :
  pour un bien précis, consulter Géorisques (https://www.georisques.gouv.fr) et l'état des risques.
- L'APL est calculée pour toute la commune ; sous 2,5 consultations par an et par habitant, la Drees
  parle de zone sous-dotée.
