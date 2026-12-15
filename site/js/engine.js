// Moteur de critères : fonctions pures, sans DOM (testées sous Node, voir tests/).
// Un critère compare un indicateur d'une commune à des seuils ; le site applique la liste
// de critères choisie par l'utilisateur à toutes les communes.

const kEur = v => `${Math.round(v / 1000).toLocaleString("fr-FR")} k€`;
const hMin = v => `${Math.floor(v / 60)} h ${String(Math.round(v % 60)).padStart(2, "0")}`;
const num = (v, dec = 0) => v.toLocaleString("fr-FR", {maximumFractionDigits: dec, minimumFractionDigits: 0});

const HB = "Ministère chargé des Sports / INJEP, recensement des clubs 2023 (data.gouv.fr). Un club est compté dans la commune de son siège : il peut jouer dans une salle voisine.";
const ISERE = "Isère et montagne autour de Tain-Tournon";
export function kmVol(lat1, lon1, lat2, lon2) {
  const dy = (lat2 - lat1) * 111.2, dx = (lon2 - lon1) * 111.2 * Math.cos((lat1 + lat2) / 2 * Math.PI / 180);
  return Math.hypot(dx, dy);
}
const BPE = "Distance à vol d'oiseau de la mairie au plus proche, dans ou hors de la commune (Insee, BPE 2025). Par la route, compter 1,2 à 1,5 fois plus.";
const CATNAT = "Nombre d'arrêtés de catastrophe naturelle publiés pour la commune (base GASPAR). Mesure les sinistres reconnus, pas l'exposition de chaque parcelle : consulter Géorisques.";
const ARGILES = "Les sols argileux gonflent quand ils sont humides et se rétractent en séchant : les maisons aux fondations peu profondes se fissurent, surtout après les sécheresses, de plus en plus fréquentes. Carte d'exposition 2026 du BRGM (Géorisques, arrêté du 9 janvier 2026) : en exposition moyenne ou forte, une étude de sol est obligatoire pour vendre un terrain à bâtir ou faire construire une maison. Calculé par ce site sur une grille de 50 m. Une maison peut être bien fondée dans une commune exposée : consulter l'adresse sur Géorisques.";
const GASPAR = "Source : Géorisques, base GASPAR (novembre 2026).";
const DDRM = "Risque listé pour la commune dans le dossier départemental des risques majeurs (DDRM, base GASPAR de Géorisques) : la commune est concernée, pas forcément chaque terrain. Chaque préfecture remplit ce dossier à sa façon.";
const SKI = "Domaines skiables en activité OpenSkiMap / OpenStreetMap, route OSRM jusqu'au pied des remontées, sans neige ni fermeture de col. Isère et montagne autour de Tain-Tournon.";

// Indicateurs disponibles. op = sens par défaut (le : plus bas = mieux, ge : plus haut = mieux).
export const METRICS = [
  {id: "prix_maison", group: "Prix", label: "Prix estimé d'une maison", unit: "€", op: "le",
   param: {key: "surface", label: "Surface (m²)", def: 125, min: 20, max: 1000},
   value: (d, c) => d.prix_m2 == null ? null : d.prix_m2 * (c.surface ?? 125), fmt: kEur,
   desc: "Prix médian au m² des maisons vendues dans la commune (DVF 2022-2025) × surface choisie.",
   ctx: d => `${num(d.prix_m2)} €/m² médian, ${d.ventes ?? 0} ventes${d.prix_lisse ? ", lissé sur les communes voisines" : ""}`},
  {id: "prix_m2", group: "Prix", label: "Prix médian au m² (maisons)", unit: "€/m²", op: "le",
   fmt: v => `${num(v)} €/m²`, desc: "Médiane DVF 2022-2025, lissée sur les voisines si moins de 5 ventes."},
  {id: "ventes", group: "Prix", label: "Ventes de maisons 2022-2025", unit: "ventes", op: "ge",
   fmt: v => `${num(v)} ventes`, desc: "Taille du marché local."},
  {id: "ventes_cible", group: "Prix", label: "Ventes 100-200 m², terrain 300-1 650 m², ≤ 600 k€", unit: "ventes", op: "ge",
   fmt: v => `${num(v)} ventes`, desc: "Offre réelle correspondant à une maison familiale (2022-2025)."},
  {id: "tendance", group: "Prix", label: "Évolution du prix au m² 2022 → 2025", unit: "%", op: "le",
   fmt: v => `${v > 0 ? "+" : ""}${num(v, 1)} %`, desc: "Renseigné si au moins 5 ventes en 2022 et en 2025."},
  {id: "terrain_med", group: "Prix", label: "Terrain médian des maisons vendues", unit: "m²", op: "ge",
   fmt: v => `${num(v)} m²`, desc: "Peut inclure des parcelles agricoles vendues avec la maison."},
  {id: "surf_med", group: "Prix", label: "Surface médiane des maisons vendues", unit: "m²", op: "ge",
   fmt: v => `${num(v)} m²`, desc: "Surface bâtie DVF."},

  {id: "acces_min", group: "Accès", label: "Route vers une gare (train direct Paris) ou un aéroport", unit: "min", op: "le",
   fmt: v => `${num(v)} min`, desc: "Minimum entre la gare avec train direct pour Paris (≥ 1/jour, horaires SNCF) et l'aéroport à vols réguliers (DGAC) les plus proches. Route OSRM, circulation fluide.",
   ctx: d => [d.gare && d.gare_min != null && `gare ${d.gare} ${d.gare_min} min`, d.aero && d.aero_min != null && `aéroport ${d.aero} ${d.aero_min} min`].filter(Boolean).join(", ")},
  {id: "gare_min", group: "Accès", label: "Route vers une gare avec train direct pour Paris", unit: "min", op: "le",
   fmt: v => `${num(v)} min`, desc: "Au moins un train direct par jour vers Paris (horaires SNCF GTFS). Route OSRM.",
   ctx: d => d.gare && `${d.gare}${d.gare_trains ? `, ${num(d.gare_trains, 1)} trains/jour` : ""}`},
  {id: "gare_freq_min", group: "Accès", label: "Route vers une gare bien desservie (≥ 5 trains directs Paris/jour)", unit: "min", op: "le",
   fmt: v => `${num(v)} min`, desc: "Horaires SNCF GTFS, moyenne journalière sur la période publiée. Route OSRM.", ctx: d => d.gare_freq},
  {id: "aero_min", group: "Accès", label: "Route vers un aéroport à vols réguliers", unit: "min", op: "le",
   fmt: v => `${num(v)} min`, desc: "Aéroport avec trafic sur 12 mois et ≥ 50 000 passagers par an (DGAC). Route OSRM.", ctx: d => d.aero},
  {id: "pap", group: "Accès", label: "Porte à porte vers Paris (voiture + train direct)", unit: "min", op: "le", fmt: hMin,
   desc: "Route + 15 min + train direct le plus rapide de l'horaire SNCF + 30 min dans Paris. Meilleur cas.",
   ctx: d => d.pap_gare && `via ${d.pap_gare}`},

  {id: "s_supermarche", group: "Services", label: "Supermarché ou hypermarché", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_boulangerie", group: "Services", label: "Boulangerie", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_alimentation", group: "Services", label: "Commerce alimentaire de proximité", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: `Supérette, épicerie ou boulangerie. ${BPE}`},
  {id: "s_medecin", group: "Services", label: "Médecin généraliste", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "apl", group: "Services", label: "Accès aux médecins généralistes (APL)", unit: "consult./an/hab.", op: "ge",
   fmt: v => `${num(v, 1)} consult./an/hab.`, desc: "Accessibilité potentielle localisée 2024 (Drees) : offre de médecins généralistes à proximité rapportée à la demande. Moins de 2,5 = zone sous-dotée."},
  {id: "s_pharmacie", group: "Services", label: "Pharmacie", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_hopital", group: "Services", label: "Hôpital ou clinique", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: `Établissement de soins de courte durée (médecine, chirurgie, obstétrique), public ou privé. ${BPE}`},
  {id: "s_urgences", group: "Services", label: "Service d'urgences", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_maternite", group: "Services", label: "Maternité", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_ecole", group: "Services", label: "École maternelle ou élémentaire", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_college", group: "Services", label: "Collège", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_lycee", group: "Services", label: "Lycée", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_poste", group: "Services", label: "Bureau, relais ou agence postale", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_gare", group: "Services", label: "Gare de voyageurs (tous trains)", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_piscine", group: "Services", label: "Piscine publique", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "s_cinema", group: "Services", label: "Cinéma", unit: "km", op: "le", fmt: v => `${num(v, 1)} km`, desc: BPE},
  {id: "fibre", group: "Services", label: "Locaux raccordables à la fibre", unit: "%", op: "ge",
   fmt: v => `${num(v)} %`, desc: "Part des logements et locaux professionnels raccordables en FttH, 2e trimestre 2026 (Arcep)."},

  {id: "catnat_inond", group: "Risques", label: "Arrêtés CatNat inondation depuis 1982", unit: "arrêtés", op: "le",
   fmt: v => `${num(v)} arrêtés`, desc: `${CATNAT} Inondations, coulées de boue et submersions marines.`,
   ctx: d => d.catnat_inond_rec != null && `dont ${d.catnat_inond_rec} depuis 2005`},
  {id: "catnat_inond_rec", group: "Risques", label: "Arrêtés CatNat inondation depuis 2005", unit: "arrêtés", op: "le",
   fmt: v => `${num(v)} arrêtés`, desc: CATNAT},
  {id: "catnat_terrain", group: "Risques", label: "Arrêtés CatNat mouvement de terrain depuis 1982", unit: "arrêtés", op: "le",
   fmt: v => `${num(v)} arrêtés`, desc: CATNAT},
  {id: "argiles_pct", group: "Risques", label: "Sols argileux qui gonflent et se rétractent", unit: "%", op: "le",
   fmt: v => `${num(v, 0)} % de la commune`, ctx: d => d.argiles_fort_pct ? `dont ${num(d.argiles_fort_pct, 0)} % en exposition forte` : "médiane du site ≈ 7 %",
   desc: `${ARGILES} Part de la surface de la commune en exposition moyenne ou forte.`},
  {id: "argiles_fort_pct", group: "Risques", label: "Sols argileux en exposition forte", unit: "%", op: "le",
   fmt: v => `${num(v, 0)} % de la commune`, desc: `${ARGILES} Part de la surface de la commune en exposition forte.`},
  {id: "radon", group: "Risques", label: "Potentiel radon", unit: "classe", op: "le",
   fmt: v => ["", "1 (faible)", "2 (faible, facteurs aggravants)", "3 (significatif)"][v] ?? String(v),
   desc: "Le radon est un gaz radioactif naturel qui sort des sols granitiques et volcaniques et s'accumule dans les maisons mal ventilées ; c'est la deuxième cause de cancer du poumon après le tabac. Classe officielle de la commune (IRSN / ASNR, Géorisques) : en classe 3, mesurer le radon et aérer, voire traiter le soubassement. Un vendeur ou bailleur doit le signaler dans l'état des risques."},
  {id: "sismique", group: "Risques", label: "Zone sismique", unit: "zone", op: "le",
   fmt: v => ["", "1 (très faible)", "2 (faible)", "3 (modérée)", "4 (moyenne)", "5 (forte)"][v] ?? String(v),
   desc: "Zonage sismique réglementaire (décret 2010-1255, Géorisques). À partir de la zone 2, les maisons neuves doivent respecter des règles de construction parasismique (zones 3 et 4 pour les maisons individuelles)."},
  {id: "seveso_km", group: "Risques", label: "Distance au site Seveso le plus proche", unit: "km", op: "ge",
   fmt: v => `${num(v, 1)} km`, ctx: d => d.seveso_nom && `${d.seveso_nom}${d.seveso_haut ? ", seuil haut" : ", seuil bas"}`,
   desc: "À vol d'oiseau, de la mairie à l'établissement industriel Seveso en activité le plus proche (seuil haut ou bas : dépôts pétroliers, chimie, engrais, gaz…), même hors des communes étudiées. Les sites seuil haut ont un plan de prévention des risques technologiques (PPRT) qui peut limiter la construction autour. Source : Géorisques, installations classées."},
  {id: "seveso_haut_km", group: "Risques", label: "Distance au site Seveso seuil haut le plus proche", unit: "km", op: "ge",
   fmt: v => `${num(v, 1)} km`, desc: "Comme ci-dessus, pour les seuls établissements Seveso seuil haut (les plus dangereux). Source : Géorisques, installations classées."},
  {id: "sites_pollues", group: "Risques", label: "Sites et sols pollués connus", unit: "sites", op: "le",
   fmt: v => `${num(v)} site${v > 1 ? "s" : ""}`,
   desc: "Sites pollués appelant une action des pouvoirs publics (ex-BASOL) et secteurs d'information sur les sols (SIS) de la commune (Géorisques). Un terrain en SIS impose une étude de sol avant de construire. Plus nombreux dans les communes industrielles et les grandes villes."},
  {id: "casias", group: "Risques", label: "Anciennes activités industrielles ou de service", unit: "sites", op: "le",
   fmt: v => `${num(v)} site${v > 1 ? "s" : ""}`,
   desc: "Inventaire historique CASIAS (ex-BASIAS, Géorisques) : anciens garages, stations-service, ateliers, décharges… qui ont pu polluer le sol. Ce n'est pas une pollution avérée ; le nombre croît avec la taille de la commune. À consulter à l'adresse sur Géorisques."},
  {id: "mvt", group: "Risques", label: "Mouvements de terrain recensés", unit: "événements", op: "le",
   fmt: v => `${num(v)} événement${v > 1 ? "s" : ""}`,
   desc: "Glissements, éboulements, effondrements, coulées et érosions de berges ou de falaises recensés dans la commune (base BDMvt du BRGM, Géorisques). Le recensement n'est pas exhaustif ; les communes issues d'une fusion peuvent être sous-comptées."},
  {id: "catnat_sech", group: "Risques", label: "Arrêtés CatNat sécheresse depuis 1982", unit: "arrêtés", op: "le",
   fmt: v => `${num(v)} arrêtés`, desc: `${CATNAT} Sécheresse = dommages aux bâtiments dus au retrait-gonflement des argiles : ce sont les fissures déjà reconnues.`},
  {id: "ppri", group: "Risques", label: "Plan de prévention des inondations (PPRI)", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `Un PPR inondation est en vigueur ou prescrit sur la commune : une partie du territoire est reconnue inondable. ${GASPAR}`},
  {id: "azi", group: "Risques", label: "Zone inondable cartographiée (atlas AZI)", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `La commune figure dans un atlas des zones inondables. ${GASPAR}`},
  {id: "rq_inond", group: "Risques", label: "Risque inondation recensé", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `Tous types : cours d'eau, ruissellement, nappe, submersion marine. ${DDRM}`},
  {id: "rq_crue", group: "Risques", label: "Débordement de cours d'eau recensé", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `Crue lente ou rapide. ${DDRM}`},
  {id: "rq_crue_rapide", group: "Risques", label: "Crue rapide ou torrentielle recensée", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `${DDRM}`},
  {id: "rq_ruissellement", group: "Risques", label: "Ruissellement et coulées de boue recensés", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `${DDRM}`},
  {id: "rq_nappe", group: "Risques", label: "Remontée de nappe recensée", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `${DDRM}`},
  {id: "rq_submersion", group: "Risques", label: "Submersion marine recensée", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `${DDRM}`},
  {id: "rq_littoral", group: "Risques", label: "Recul du trait de côte ou avancée dunaire", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `${DDRM}`},
  {id: "rq_terrain", group: "Risques", label: "Mouvement de terrain recensé", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `Glissements, éboulements, cavités, tassements. ${DDRM}`},
  {id: "pprmt", group: "Risques", label: "Plan de prévention mouvements de terrain", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `PPR mouvement de terrain en vigueur ou prescrit. ${GASPAR}`},
  {id: "rq_tempete", group: "Risques", label: "Tempête recensée (dossier départemental)", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `Attention : la Bretagne (22, 35, 56) et les communes ajoutées autour de Rennes le notent partout, le Finistère, la Vendée et l'Isère nulle part. Ne distingue pas une commune de sa voisine. ${DDRM}`},
  {id: "rq_feu", group: "Risques", label: "Feu de forêt recensé", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `${DDRM}`},
  {id: "rq_avalanche", group: "Risques", label: "Avalanche recensée", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `${DDRM}`},
  {id: "rq_barrage", group: "Risques", label: "Zone exposée à une rupture de barrage", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `${DDRM}`},
  {id: "rq_industriel", group: "Risques", label: "Risque industriel recensé", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `Site Seveso ou équivalent à proximité. ${DDRM}`},
  {id: "rq_nucleaire", group: "Risques", label: "Risque nucléaire recensé", unit: "", op: "le", fmt: v => (v ? "oui" : "non"), bool: true,
   desc: `${DDRM}`},
  {id: "nucl_km", group: "Risques", label: "Distance à la centrale nucléaire la plus proche", unit: "km", op: "ge",
   fmt: v => `${num(v)} km`, ctx: d => d.nucl_nom,
   desc: "À vol d'oiseau depuis la mairie. Centrales en service en France et aux frontières, plus le réacteur de recherche de Grenoble. OpenStreetMap (ODbL)."},
  {id: "dc_km", group: "Risques", label: "Distance au centre de données le plus proche", unit: "km", op: "ge",
   fmt: v => `${num(v, 1)} km`, ctx: d => [d.dc_nom, d.dc_10km ? `${d.dc_10km} à moins de 10 km` : null].filter(Boolean).join(" · "),
   desc: "À vol d'oiseau depuis la mairie. Centres de données cartographiés dans OpenStreetMap (ODbL) : la carte n'est pas complète, un centre peut manquer."},
  {id: "rq_nb", group: "Risques", label: "Nombre de risques naturels recensés", unit: "risques", op: "le",
   fmt: v => `${num(v)} risque${v > 1 ? "s" : ""}`, desc: `Parmi : débordement de cours d'eau, ruissellement, nappe, submersion, mouvement de terrain, tempête, feu de forêt, avalanche, séisme. ${DDRM}`},
  {id: "catnat_tempete", group: "Risques", label: "Arrêtés CatNat tempête depuis 1982", unit: "arrêtés", op: "le",
   fmt: v => `${num(v)} arrêtés`, desc: `${CATNAT} Surtout les tempêtes de 1987 et 1999 : peu discriminant. Les vents violents relèvent en général de l'assurance « tempête », hors CatNat.`},
  {id: "catnat", group: "Risques", label: "Arrêtés CatNat, tous risques, depuis 1982", unit: "arrêtés", op: "le",
   fmt: v => `${num(v)} arrêtés`, desc: `${CATNAT} Inclut la sécheresse (retrait-gonflement des argiles) et les tempêtes.`},

  {id: "ski_min", group: "Montagne", label: "Route vers une station de ski (≥ 3 remontées)", unit: "min", op: "le",
   fmt: v => `${num(v)} min`, desc: `${SKI} Les petites stations de 1-2 téléskis sont exclues.`,
   ctx: d => d.ski_nom && `${d.ski_nom} (${d.ski_remontees} remontées${d.ski_km ? `, ${num(d.ski_km)} km de pistes` : ""})`},
  {id: "ski_min_all", group: "Montagne", label: "Route vers un téléski (toutes tailles)", unit: "min", op: "le",
   fmt: v => `${num(v)} min`, desc: `${SKI} Inclut les stations d'une seule remontée.`, ctx: d => d.ski_nom_all},
  {id: "ski_min_10", group: "Montagne", label: "Route vers une grande station (≥ 10 remontées)", unit: "min", op: "le",
   fmt: v => `${num(v)} min`, desc: SKI, ctx: d => d.ski_nom_10},
  {id: "ski_min_haut", group: "Montagne", label: "Route vers une station culminant à 1 800 m ou plus", unit: "min", op: "le",
   fmt: v => `${num(v)} min`, desc: `${SKI} Enneigement plus sûr en altitude.`,
   ctx: d => d.ski_nom_haut && `${d.ski_nom_haut}${d.ski_alt_haut ? ` (${num(d.ski_alt_haut)} m)` : ""}`},
  {id: "sol_moy", group: "Montagne", label: "Soleil direct moyen en été (ombre du relief)", unit: "h", op: "ge",
   fmt: v => `${num(v, 1)} h/jour`, desc: `Au point mairie, 1er juin-31 août, relief seul (ni arbres ni bâtiments). ${ISERE}.`},
  {id: "sol_min", group: "Montagne", label: "Soleil direct, pire jour de l'été", unit: "h", op: "ge",
   fmt: v => `${num(v, 1)} h`, desc: `Au point mairie, relief seul. ${ISERE}.`},
  {id: "sol_pts_moy", group: "Montagne", label: "Soleil direct moyen en été, médiane sur 5 points", unit: "h", op: "ge",
   fmt: v => `${num(v, 1)} h/jour`, desc: `Mairie + 4 points de la commune à altitude voisine. ${ISERE}.`},

  {id: "j25", group: "Climat", label: "Jours ≥ 25 °C par an", unit: "jours", op: "ge",
   fmt: v => `${num(v)} jours`, desc: "Météo-France 2011-2025, interpolé (ne tient pas compte de la distance à la mer)."},
  {id: "j30", group: "Climat", label: "Jours ≥ 30 °C par an", unit: "jours", op: "le",
   fmt: v => `${num(v)} jours`, desc: "Météo-France 2011-2025, interpolé."},
  {id: "saison", group: "Climat", label: "Saison de baignade (mois où la Tmax moyenne ≥ 23 °C)", unit: "mois", op: "ge",
   fmt: v => `${num(v, 1)} mois`, desc: "Durée continue, piscine non chauffée. Météo-France 2011-2025."},
  {id: "tx_ja", group: "Climat", label: "Température maximale moyenne juillet-août", unit: "°C", op: "ge",
   fmt: v => `${num(v, 1)} °C`, desc: "Météo-France 2011-2025, interpolé."},
  {id: "tm_ja", group: "Climat", label: "Température moyenne juillet-août", unit: "°C", op: "ge",
   fmt: v => `${num(v, 1)} °C`, desc: "Reflète la fraîcheur des nuits."},
  {id: "ens_ete", group: "Climat", label: "Ensoleillement d'été (Météo-France)", unit: "h/jour", op: "ge",
   fmt: v => `${num(v, 1)} h/jour`, desc: "Ordre de grandeur régional, peu de stations."},

  {id: "tf_taux", group: "Vie locale", label: "Taux de taxe foncière (bâti)", unit: "%", op: "le", fmt: v => `${num(v, 1)} %`,
   ctx: d => [d.tf_moyen ? `≈ ${num(d.tf_moyen)} € par avis en moyenne dans la commune` : "", "médiane du site ≈ 39 %"].filter(Boolean).join(" ; "),
   desc: "Ce n'est pas un montant : c'est le pourcentage appliqué à la base du bien (la moitié de sa valeur locative cadastrale, un loyer annuel théorique fixé par les impôts). Exemple : maison de valeur locative 3 000 €, base 1 500 €, taux 40 % → environ 600 € par an. Taux 2025 cumulé : commune, intercommunalité, syndicats, taxe spéciale d'équipement et GEMAPI (DGFiP, fichier REI 2025), hors ordures ménagères. Le montant moyen par avis (base de la commune ÷ nombre de comptes de propriétaires × taux) inclut entreprises et appartements : un ordre de grandeur, pas la taxe d'une maison donnée."},
  {id: "cambriolages", group: "Vie locale", label: "Cambriolages de logement", unit: "‰ logements", op: "le", missing: "ignore",
   fmt: v => `${num(v, 1)} pour 1 000 logements`,
   desc: "Délinquance enregistrée par la police et la gendarmerie, moyenne 2023-2025 (ministère de l'Intérieur, SSMSI). Le ministère ne publie pas les petits nombres : la plupart des petites communes n'ont pas de valeur (la règle les ignore par défaut)."},
  {id: "violences", group: "Vie locale", label: "Violences physiques hors cadre familial", unit: "‰ hab.", op: "le", missing: "ignore",
   fmt: v => `${num(v, 1)} pour 1 000 habitants`,
   desc: "Victimes enregistrées par la police et la gendarmerie, moyenne 2023-2025 (SSMSI). Petits nombres non publiés : la règle ignore par défaut les communes sans valeur. Les communes touristiques ou avec une gare sont souvent plus hautes."},
  {id: "ips", group: "Vie locale", label: "Indice de position sociale des écoles", unit: "", op: "ge", missing: "ignore",
   fmt: v => num(v, 1), ctx: d => `${d.ips_ecoles} école(s) de la commune`,
   desc: "Moyenne de l'indice de position sociale (IPS) des écoles de la commune, rentrée 2024 (ministère de l'Éducation nationale). Il résume le milieu social des familles des élèves (moyenne nationale proche de 100) ; il ne mesure pas la qualité de l'enseignement."},
  {id: "niv_vie", group: "Revenus", label: "Niveau de vie médian des habitants", unit: "€/an", op: "ge", missing: "ignore",
   fmt: v => `${num(v)} € par an`, ctx: () => "médiane du site ≈ 25 800 €",
   desc: "Revenu disponible du ménage (après impôts et prestations sociales) divisé par le nombre d'unités de consommation (1 pour le premier adulte, 0,5 par autre personne de 14 ans ou plus, 0,3 par enfant), médiane des habitants, revenus 2023 (Insee, Filosofi). Tient compte de la taille du ménage. L'Insee ne publie rien pour les communes de moins de 50 ménages environ : la règle les ignore par défaut."},
  {id: "pauvrete", group: "Revenus", label: "Taux de pauvreté", unit: "%", op: "le", missing: "ignore",
   fmt: v => `${num(v, 0)} %`,
   desc: "Part des habitants dont le niveau de vie est sous 60 % du niveau de vie médian national (environ 1 300 € par mois pour une personne seule), revenus 2023 (Insee, Filosofi). Publié seulement pour les communes de plus de 1 000 ménages environ : la règle ignore les autres par défaut."},
  {id: "rfr_moyen", group: "Revenus", label: "Revenu fiscal moyen par foyer", unit: "€/an", op: "ge",
   fmt: v => `${num(v)} € par an`, ctx: () => "médiane du site ≈ 31 000 €",
   desc: "Revenu fiscal de référence moyen par foyer fiscal (déclaration de revenus), revenus 2024 (DGFiP, impôt sur le revenu par commune). Disponible pour presque toutes les communes, mais ne tient pas compte de la taille du foyer, et une moyenne est tirée vers le haut par quelques très hauts revenus."},
  {id: "imposes_pct", group: "Revenus", label: "Part des foyers imposés", unit: "%", op: "ge",
   fmt: v => `${num(v, 0)} %`,
   desc: "Part des foyers fiscaux qui paient l'impôt sur le revenu, revenus 2024 (DGFiP). Plus elle est haute, plus les revenus de la commune sont élevés (moyenne nationale proche de 45 %)."},

  {id: "tension", group: "Marché", label: "Indice de tension du marché", unit: "/100", op: "le",
   fmt: v => `${num(v)} / 100 (${v >= 67 ? "tendu" : v >= 34 ? "moyen" : "détendu"})`, ctx: () => "médiane du site ≈ 49",
   desc: "Plus il est haut, plus la demande dépasse l'offre : les biens partent vite et se négocient peu. Calculé par ce site : moyenne du classement de la commune, parmi les communes du site, sur quatre signes de tension (zonage ABC, logements vacants rares, résidences secondaires nombreuses, prix en hausse 2022 → 2025). 0 = la plus détendue, 100 = la plus tendue. Au moins trois des quatre doivent être connus."},
  {id: "abc", group: "Marché", label: "Zonage ABC (classement officiel)", unit: "zone", op: "le",
   fmt: v => ["", "C (détendu)", "B2", "B1", "A", "A bis (très tendu)"][v] ?? String(v),
   desc: "Classement des communes par l'État selon le déséquilibre entre l'offre et la demande de logements (ministère chargé du Logement, arrêté en vigueur) : 1 = C (le moins tendu), 2 = B2, 3 = B1, 4 = A, 5 = A bis. Il sert aux aides (prêt à taux zéro, plafonds de loyers…). La plupart des communes du site sont en C."},
  {id: "vacance_pct", group: "Marché", label: "Logements vacants", unit: "%", op: "ge",
   fmt: v => `${num(v, 1)} %`, ctx: () => "médiane du site ≈ 6,6 %",
   desc: "Part des logements inoccupés au recensement 2023 (Insee). Moins de 5 % signale un marché tendu (peu de biens libres) ; plus de 10 %, un marché détendu, parfois une commune qui perd des habitants."},
  {id: "rs_pct", group: "Marché", label: "Résidences secondaires", unit: "%", op: "le",
   fmt: v => `${num(v, 1)} %`, ctx: () => "médiane du site ≈ 6,7 %",
   desc: "Part des résidences secondaires et logements occasionnels au recensement 2023 (Insee). Une part élevée (littoral, stations) fait monter les prix et vide la commune hors saison."},
  {id: "rotation", group: "Marché", label: "Maisons vendues chaque année", unit: "%", op: "ge",
   fmt: v => `${num(v, 1)} % du parc`, ctx: () => "médiane du site ≈ 2,2 %",
   desc: "Ventes de maisons par an (DVF 2022-2025, moyenne) rapportées au nombre de maisons de la commune (Insee, recensement 2023). Plus il est haut, plus il y a d'occasions d'acheter. Non calculé pour les communes de moins de 20 maisons."},

  {id: "maisons_av1971_pct", group: "Marché", label: "Maisons construites avant 1971", unit: "%", op: "le",
   fmt: v => `${num(v, 0)} %`, ctx: () => "médiane du site ≈ 36 %",
   desc: "Part des maisons occupées comme résidence principale achevées avant 1971, recensement 2023 (Insee). Avant la première réglementation thermique (1974) : souvent du charme, mais isolation et chauffage à refaire (DPE)."},
  {id: "maisons_ap2006_pct", group: "Marché", label: "Maisons construites depuis 2006", unit: "%", op: "ge",
   fmt: v => `${num(v, 0)} %`, desc: "Part des maisons occupées comme résidence principale achevées depuis 2006, recensement 2023 (Insee). Indique une commune qui construit (lotissements récents, bonne isolation)."},

  {id: "hb_clubs", group: "Sport", label: "Club de handball dans la commune", unit: "clubs", op: "ge", defaut: 1,
   fmt: v => (v ? `${num(v)} club${v > 1 ? "s" : ""}` : "aucun"),
   desc: `Clubs affiliés à la Fédération française de handball dont le siège est dans la commune. ${HB}`},
  {id: "hb_km", group: "Sport", label: "Distance au club de handball le plus proche", unit: "km", op: "le", defaut: 10,
   fmt: v => (v ? `${num(v, 1)} km` : "dans la commune"), ctx: d => d.hb_km ? d.hb_commune : null,
   desc: `À vol d'oiseau, de la mairie à la commune la plus proche qui a un club (0 si la commune en a un). ${HB}`},

  {id: "lieu_km", group: "Mon lieu", label: "Distance à mon lieu (travail, famille…)", unit: "km", op: "le", lieu: true, missing: "ignore",
   value: (d, c) => (c.lieu ? kmVol(d.lat, d.lon, c.lieu.lat, c.lieu.lon) : null), fmt: v => `${num(v, 1)} km`,
   desc: "Distance à vol d'oiseau entre la mairie et le point que vous placez sur la carte. Par la route, compter 1,2 à 1,5 fois plus."},

  {id: "evol_pop", group: "Commune", label: "Évolution de la population", unit: "%/an", op: "ge",
   fmt: v => `${v > 0 ? "+" : ""}${num(v, 1)} % par an`, ctx: () => "médiane du site ≈ +0,5 %",
   desc: "Évolution annuelle moyenne du nombre d'habitants entre les recensements 2017 et 2023 (Insee), pour les communes d'au moins 50 habitants. Une commune qui gagne des habitants attire (emplois, services) ; une baisse peut signaler un territoire qui se vide, ou un bourg vieillissant."},
  {id: "jeunes_pct", group: "Commune", label: "Part des moins de 20 ans", unit: "%", op: "ge",
   fmt: v => `${num(v, 0)} %`, ctx: () => "médiane du site ≈ 23 %", desc: "Recensement 2023 (Insee). Un indice des familles avec enfants."},
  {id: "seniors_pct", group: "Commune", label: "Part des 65 ans ou plus", unit: "%", op: "le",
   fmt: v => `${num(v, 0)} %`, ctx: () => "médiane du site ≈ 22 %", desc: "Recensement 2023 (Insee). Élevée sur le littoral et dans les communes rurales qui perdent leurs jeunes."},
  {id: "pop", group: "Commune", label: "Nombre d'habitants", unit: "hab.", op: "ge", fmt: v => `${num(v)} hab.`,
   desc: "Population municipale, Insee (recensement le plus récent). Choisir « au plus » pour un village, « au moins » pour une ville."},
  {id: "alt", group: "Commune", label: "Altitude de la mairie", unit: "m", op: "le", fmt: v => `${num(v)} m`, desc: ""},
];
// Sans prototype : un nom venu d'un lien partagé (« constructor », « __proto__ ») ne doit rien trouver.
export const METRIC = Object.assign(Object.create(null), Object.fromEntries(METRICS.map(m => [m.id, m])));
const propre = (table, cle) => typeof cle === "string" && Object.hasOwn(table, cle);

export const SCOPES = {all: "Toutes les communes", mountain: "Communes de montagne", lowland: "Hors montagne"};
export const MISSING = {unknown: "compte comme « à vérifier »", ko: "élimine la commune", ignore: "critère ignoré"};

let nextId = 1;
const C = o => ({id: o.id || "c" + nextId++, label: "", param: null, ideal: null, limit: null, scope: "all",
  required: true, weight: 1, missing: "unknown", lieu: null, ...o});

export const PRESETS = {
  origine: {
    label: "Étude d'origine (gare ou aéroport < 1 h, 600 k€, piscine ou ski)",
    criteria: () => [
      C({id: "acces", label: "Gare ou aéroport", metric: "acces_min", op: "le", ok: 60, missing: "ko"}),
      C({id: "paris", label: "Paris porte à porte", metric: "pap", op: "le", ok: 270, limit: 330, required: false, missing: "ignore"}),
      C({id: "budget", label: "Budget 125 m²", metric: "prix_maison", param: 125, op: "le", ideal: 450000, ok: 600000, limit: 750000}),
      C({id: "offre", label: "Offre de maisons", metric: "ventes_cible", op: "ge", ok: 25, limit: 5, required: false, weight: 0.5}),
      C({id: "ski", label: "Ski", metric: "ski_min", op: "le", ok: 20, limit: 25, scope: "mountain"}),
      C({id: "soleil", label: "Soleil d'été moyen", metric: "sol_moy", op: "ge", ok: 10, limit: 9, scope: "mountain"}),
      C({id: "soleil_min", label: "Soleil d'été minimum", metric: "sol_min", op: "ge", ok: 8, limit: 7, scope: "mountain"}),
      C({id: "piscine", label: "Saison piscine", metric: "saison", op: "ge", ok: 2.5, limit: 1, scope: "lowland"}),
      C({id: "chaleur", label: "Jours chauds", metric: "j25", op: "ge", ok: 25, limit: 12, scope: "lowland"}),
    ],
  },
  vide: {label: "Aucun critère (partir de zéro)", criteria: () => []},
};

// Assistant de départ : quelques réponses simples deviennent des règles ordinaires (modifiables ensuite).
// r = {budget (€), surface (m²), acces (min ou null), paris (bool), cadre ("mer" | "montagne" | "tout"),
//      taille ("village" | "bourg" | "ville" | null), priorites: ["sante", "ecoles", …, "marche"]}
export const PRIORITES = {
  sante: {label: "🩺 Médecin et hôpital proches", regles: [
    {label: "Médecin généraliste", metric: "s_medecin", op: "le", ok: 5, limit: 10},
    {label: "Hôpital ou clinique", metric: "s_hopital", op: "le", ok: 20, limit: 35}]},
  ecoles: {label: "🎒 École et collège à côté", regles: [
    {label: "École", metric: "s_ecole", op: "le", ok: 2, limit: 5},
    {label: "Collège", metric: "s_college", op: "le", ok: 8, limit: 15}]},
  commerces: {label: "🛒 Commerces à proximité", regles: [
    {label: "Supermarché", metric: "s_supermarche", op: "le", ok: 5, limit: 10},
    {label: "Boulangerie", metric: "s_boulangerie", op: "le", ok: 2, limit: 5}]},
  fibre: {label: "📶 Fibre (télétravail)", regles: [
    {label: "Fibre", metric: "fibre", op: "ge", ok: 80, limit: 50}]},
  argiles: {label: "🏚️ Sols stables (peu d'argiles)", regles: [
    {label: "Sols argileux", metric: "argiles_pct", op: "le", ok: 25, limit: 50}]},
  seveso: {label: "🏭 Loin des sites Seveso", regles: [
    {label: "Site Seveso", metric: "seveso_km", op: "ge", ok: 5, limit: 2}]},
  radon: {label: "☢️ Peu de radon", regles: [
    {label: "Radon", metric: "radon", op: "le", ok: 1, limit: 2}]},
  dynamique: {label: "📈 Commune qui gagne des habitants", regles: [
    {label: "Évolution de la population", metric: "evol_pop", op: "ge", ok: 0.5, limit: 0}]},
  risques: {label: "🌊 Peu de risques naturels", regles: [
    {label: "Inondations reconnues", metric: "catnat_inond", op: "le", ok: 2, limit: 5},
    {label: "Risques naturels recensés", metric: "rq_nb", op: "le", ok: 3, limit: 5}]},
  calme: {label: "🔒 Peu de cambriolages", regles: [
    {label: "Cambriolages", metric: "cambriolages", op: "le", ok: 4, limit: 7, missing: "ignore"}]},
  impots: {label: "💶 Taxe foncière modérée", regles: [
    {label: "Taxe foncière", metric: "tf_taux", op: "le", ok: 40, limit: 50}]},
  revenus: {label: "💰 Habitants plutôt aisés", regles: [
    {label: "Niveau de vie médian", metric: "niv_vie", op: "ge", ok: 27500, limit: 24500, missing: "ignore"}]},
  marche: {label: "🤝 Marché détendu (plus de choix, prix négociables)", regles: [
    {label: "Tension du marché", metric: "tension", op: "le", ok: 45, limit: 65}]},
  handball: {label: "🤾 Club de handball proche", regles: [
    {label: "Club de handball", metric: "hb_km", op: "le", ok: 5, limit: 12}]},
  soleil: {label: "☀️ Étés chauds", regles: [
    {label: "Jours chauds", metric: "j25", op: "ge", ok: 25, limit: 12, scope: "lowland"}]},
};

// Taille de la commune (règles obligatoires, avec une marge de tolérance)
export const TAILLES = {
  village: {label: "🏡 Village (moins de 2 000 hab.)", regles: [
    {label: "Village", metric: "pop", op: "le", ok: 2000, limit: 3000}]},
  bourg: {label: "🏘️ Petite ville (2 000 à 10 000 hab.)", regles: [
    {label: "Au moins 2 000 habitants", metric: "pop", op: "ge", ok: 2000, limit: 1500},
    {label: "Au plus 10 000 habitants", metric: "pop", op: "le", ok: 10000, limit: 15000}]},
  ville: {label: "🏙️ Ville (plus de 10 000 hab.)", regles: [
    {label: "Ville", metric: "pop", op: "ge", ok: 10000, limit: 7000}]},
};

export function assistantCriteria(r = {}) {
  const out = [];
  const budget = finite(r.budget) ? r.budget : 400000, surface = finite(r.surface) ? r.surface : 120;
  out.push(C({label: `Budget ${num(surface)} m²`, metric: "prix_maison", param: surface, op: "le",
    ideal: Math.round(budget * 0.85 / 1000) * 1000, ok: budget, limit: Math.round(budget * 1.15 / 1000) * 1000}));
  if (finite(r.acces)) out.push(C({label: "Gare ou aéroport", metric: "acces_min", op: "le", ok: r.acces, limit: r.acces + 15}));
  if (r.paris) out.push(C({label: "Paris porte à porte", metric: "pap", op: "le", ok: 240, limit: 300, required: false, missing: "ignore"}));
  if (r.cadre === "montagne") {
    out.push(C({label: "Soleil d'été", metric: "sol_moy", op: "ge", ok: 9, limit: 8, scope: "mountain"}));
    out.push(C({label: "Ski", metric: "ski_min", op: "le", ok: 30, limit: 45, scope: "mountain", required: false}));
  }
  if (propre(TAILLES, r.taille)) for (const x of TAILLES[r.taille].regles) out.push(C(x));
  for (const k of r.priorites || []) {
    if (!propre(PRIORITES, k)) continue;
    for (const x of PRIORITES[k].regles) out.push(C({required: false, ...x}));
  }
  out.push(C({label: "Offre de maisons", metric: "ventes_cible", op: "ge", ok: 15, limit: 5, required: false, weight: 0.5}));
  return out;
}

export function newCriterion(metricId = "prix_maison", ok = 0) {
  const m = METRIC[metricId];
  return C({label: m.label, metric: m.id, op: m.op, param: m.param ? m.param.def : null, ok, missing: m.missing ?? "unknown"});
}

const finite = v => typeof v === "number" && Number.isFinite(v);
const numOrNull = v => (v === "" || v == null || !finite(Number(v)) ? null : Number(v));

// Nettoie une liste de critères venue de l'extérieur (lien partagé, fichier, localStorage).
export function sanitizeCriteria(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const x of raw.slice(0, 40)) {
    if (!x || typeof x !== "object" || !propre(METRIC, x.metric)) continue;
    const m = METRIC[x.metric];
    out.push(C({
      label: (typeof x.label === "string" ? x.label : m.label).slice(0, 80),
      metric: m.id,
      param: m.param ? Math.min(m.param.max, Math.max(m.param.min, numOrNull(x.param) ?? m.param.def)) : null,
      op: x.op === "ge" ? "ge" : "le",
      ideal: numOrNull(x.ideal), ok: numOrNull(x.ok) ?? 0, limit: numOrNull(x.limit),
      scope: propre(SCOPES, x.scope) ? x.scope : "all",
      required: x.required !== false,
      weight: Math.min(10, Math.max(0, numOrNull(x.weight) ?? 1)),
      missing: propre(MISSING, x.missing) ? x.missing : "unknown",
      lieu: m.lieu ? lieuPropre(x.lieu) : null,
    }));
  }
  return out;
}

// Point choisi sur la carte : France métropolitaine seulement, nom court.
function lieuPropre(l) {
  if (!l || typeof l !== "object") return null;
  const lat = Number(l.lat), lon = Number(l.lon);
  if (!(lat >= 41 && lat <= 51.5 && lon >= -5.5 && lon <= 10)) return null;
  return {lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4, nom: typeof l.nom === "string" ? l.nom.slice(0, 60) : ""};
}

// Forme compacte pour le partage : sans id ni valeurs par défaut.
const DEFAULTS = {param: null, ideal: null, limit: null, scope: "all", required: true, weight: 1, missing: "unknown", lieu: null};
export function toPlain(criteria) {
  return criteria.map(({id, ...c}) => {
    const o = {};
    for (const [k, v] of Object.entries(c)) if (DEFAULTS[k] !== v && !(k === "label" && v === METRIC[c.metric]?.label)) o[k] = v;
    return o;
  });
}

export function encodeCriteria(criteria) {
  const bytes = new TextEncoder().encode(JSON.stringify(toPlain(criteria)));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeCriteria(str) {
  try {
    const b = atob(str.replace(/-/g, "+").replace(/_/g, "/"));
    const json = new TextDecoder().decode(Uint8Array.from(b, ch => ch.charCodeAt(0)));
    return sanitizeCriteria(JSON.parse(json));
  } catch {
    return null;
  }
}

export function valueOf(crit, d) {
  const m = METRIC[crit.metric];
  if (!m) return null;
  const v = m.value ? m.value(d, {surface: crit.param, lieu: crit.lieu}) : d[m.id];
  return finite(v) ? v : null;
}

export function applies(crit, d) {
  return crit.scope === "all" || (crit.scope === "mountain") === !!d.m;
}

// Niveau : ideal / ok / limite / ko. Les seuils sont lus dans le sens du critère.
export function level(crit, v) {
  const better = crit.op === "ge" ? (a, b) => a >= b : (a, b) => a <= b;
  // Un seuil incohérent (idéal moins exigeant que « ok », ou limite plus exigeante) est ignoré.
  if (crit.ideal != null && better(crit.ideal, crit.ok) && better(v, crit.ideal)) return "ideal";
  if (better(v, crit.ok)) return "ok";
  if (crit.limit != null && better(crit.ok, crit.limit) && better(v, crit.limit)) return "limite";
  return "ko";
}

// Note continue entre 0 et 1, pour départager les communes d'un même niveau.
export function closeness(crit, v) {
  const s = crit.op === "ge" ? -1 : 1;              // on ramène tout à « plus bas = mieux »
  const x = s * v, O = s * crit.ok;
  const Iraw = crit.ideal != null ? s * crit.ideal : null, Lraw = crit.limit != null ? s * crit.limit : null;
  const span = Math.abs((Lraw ?? Iraw ?? O * 1.2) - O) || Math.abs(O) * 0.2 || 1;
  const I = Iraw != null && Iraw < O ? Iraw : O - span;
  const L = Lraw != null && Lraw > O ? Lraw : O + span;
  const lerp = (x, a, b, va, vb) => va + (vb - va) * (x - a) / (b - a);
  if (x <= I) return 1;
  if (x <= O) return lerp(x, I, O, 1, 0.75);
  if (x <= L) return lerp(x, O, L, 0.75, 0.35);
  return Math.max(0, lerp(x, L, L + (L - O), 0.35, 0));
}

const UNKNOWN_SCORE = 0.3;

// Évalue une commune : statut (eligible / limite / exclue), score sur 100 et détail par critère.
export function evaluate(d, criteria) {
  const res = [];
  let wsum = 0, ssum = 0, status = "eligible";
  for (const c of criteria) {
    if (!applies(c, d)) continue;
    const v = valueOf(c, d);
    let l, s;
    if (v == null) {
      if (c.missing === "ignore") continue;
      l = c.missing === "ko" ? "ko" : "inconnu";
      s = l === "ko" ? 0 : UNKNOWN_SCORE;
    } else {
      l = level(c, v);
      s = closeness(c, v);
    }
    res.push({c, v, l, s});
    if (c.weight > 0) { wsum += c.weight; ssum += c.weight * s; }
    if (c.required) {
      if (l === "ko") status = "exclue";
      else if ((l === "limite" || l === "inconnu") && status !== "exclue") status = "limite";
    }
  }
  return {status, score: wsum ? Math.round(1000 * ssum / wsum) / 10 : 0, res};
}

export function evaluateAll(communes, criteria) {
  const out = new Map(), stats = Object.fromEntries(criteria.map(c => [c.id, {ko: 0, limite: 0, inconnu: 0, ok: 0}]));
  for (const d of communes) {
    const e = evaluate(d, criteria);
    out.set(d.c, e);
    for (const r of e.res) {
      const k = r.l === "ideal" ? "ok" : r.l;
      stats[r.c.id][k]++;
    }
  }
  return {results: out, stats};
}

export function formatValue(crit, v) {
  const m = METRIC[crit.metric];
  return v == null ? "pas de donnée" : m.fmt ? m.fmt(v) : String(v);
}

export function describeRule(crit) {
  const m = METRIC[crit.metric];
  const sym = crit.op === "ge" ? "≥" : "≤";
  const f = v => (m.fmt ? m.fmt(v) : String(v));
  const parts = [];
  if (crit.ideal != null) parts.push(`idéal ${sym} ${f(crit.ideal)}`);
  parts.push(`ok ${sym} ${f(crit.ok)}`);
  if (crit.limit != null) parts.push(`à vérifier ${sym} ${f(crit.limit)}`);
  return parts.join(" · ");
}
