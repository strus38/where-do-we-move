// Moteur de critères : fonctions pures, sans DOM (testées sous Node, voir tests/).
// Un critère compare un indicateur d'une commune à des seuils ; le site applique la liste
// de critères choisie par l'utilisateur à toutes les communes.

const kEur = v => `${Math.round(v / 1000).toLocaleString("fr-FR")} k€`;
const hMin = v => `${Math.floor(v / 60)} h ${String(Math.round(v % 60)).padStart(2, "0")}`;
const num = (v, dec = 0) => v.toLocaleString("fr-FR", {maximumFractionDigits: dec, minimumFractionDigits: 0});

const ISERE = "Isère uniquement";
const BPE = "Distance à vol d'oiseau de la mairie au plus proche, dans ou hors de la commune (Insee, BPE 2025). Par la route, compter 1,2 à 1,5 fois plus.";
const CATNAT = "Nombre d'arrêtés de catastrophe naturelle publiés pour la commune (base GASPAR). Mesure les sinistres reconnus, pas l'exposition de chaque parcelle : consulter Géorisques.";
const GASPAR = "Source : Géorisques, base GASPAR (novembre 2026).";
const DDRM = "Risque listé pour la commune dans le dossier départemental des risques majeurs (DDRM, base GASPAR de Géorisques) : la commune est concernée, pas forcément chaque terrain. Chaque préfecture remplit ce dossier à sa façon.";
const SKI = "Domaines skiables en activité OpenSkiMap / OpenStreetMap, route OSRM jusqu'au pied des remontées, sans neige ni fermeture de col. Isère uniquement.";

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

  {id: "pop", group: "Commune", label: "Population", unit: "hab.", op: "ge", fmt: v => `${num(v)} hab.`, desc: ""},
  {id: "alt", group: "Commune", label: "Altitude de la mairie", unit: "m", op: "le", fmt: v => `${num(v)} m`, desc: ""},
];
// Sans prototype : un nom venu d'un lien partagé (« constructor », « __proto__ ») ne doit rien trouver.
export const METRIC = Object.assign(Object.create(null), Object.fromEntries(METRICS.map(m => [m.id, m])));
const propre = (table, cle) => typeof cle === "string" && Object.hasOwn(table, cle);

export const SCOPES = {all: "Toutes les communes", mountain: "Communes de montagne", lowland: "Hors montagne"};
export const MISSING = {unknown: "compte comme « à vérifier »", ko: "élimine la commune", ignore: "critère ignoré"};

let nextId = 1;
const C = o => ({id: o.id || "c" + nextId++, label: "", param: null, ideal: null, limit: null, scope: "all",
  required: true, weight: 1, missing: "unknown", ...o});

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

export function newCriterion(metricId = "prix_maison", ok = 0) {
  const m = METRIC[metricId];
  return C({label: m.label, metric: m.id, op: m.op, param: m.param ? m.param.def : null, ok});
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
    }));
  }
  return out;
}

// Forme compacte pour le partage : sans id ni valeurs par défaut.
const DEFAULTS = {param: null, ideal: null, limit: null, scope: "all", required: true, weight: 1, missing: "unknown"};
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
  const v = m.value ? m.value(d, {surface: crit.param}) : d[m.id];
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
