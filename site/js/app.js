import {
  METRICS, METRIC, SCOPES, MISSING, PRESETS, newCriterion, sanitizeCriteria, encodeCriteria, decodeCriteria,
  evaluateAll, formatValue, describeRule, toPlain, valueOf, applies, level,
} from "./engine.js";
import {creerCarte} from "./carte.js";
import {
  $, el, nombre, lireJSON, ecrireJSON, REDUIT, MOBILE, BADGES, DEPN, STATUT, photoDe, figurePhoto,
} from "./dom.js";
import {ouvrirVentes} from "./ventes.js";
import {ouvrirAssistant} from "./assistant.js";
import {ouvrirDecouverte} from "./decouvrir.js";
import {basculerComparaison, ouvrirComparaison, majPanier, ouvrirDuel, duelDepuisLien} from "./comparer.js";

const CLE_CRITERES = "communes:criteres:v1";
const CLE_AVIS = "communes:avis:v1";
const CLE_VU = "communes:assistant-vu:v1";
const CLE_INSTALL = "communes:installation-proposee:v1";
const SYM = {ideal: "⭐", ok: "✅", limite: "⚠️", ko: "❌", inconnu: "❔"};
const PAGE = 50;
// Indicateurs dont la ligne de la fiche ouvre la liste des ventes DVF
const VERS_VENTES = new Set(["ventes", "ventes_cible", "prix_maison", "prix_m2", "tendance", "terrain_med", "surf_med"]);

let DATA = [], PAR_CODE = new Map();
let criteres = [];
let depuisLien = false;
let eval_ = {results: new Map(), stats: {}};
let rangs = new Map(), nbEligibles = 0;
// Une note abîmée (stockage modifié à la main, ancienne version) ne doit pas empêcher la page de démarrer.
function nettoyerAvis(src) {
  const out = {};
  if (!src || typeof src !== "object" || Array.isArray(src)) return out;
  for (const [code, a] of Object.entries(src)) {
    if (!/^[0-9][0-9AB][0-9]{3}$/.test(code) || !a || typeof a !== "object") continue;
    const note = [1, 2, 3, 4].includes(a.note) ? a.note : null;
    const commentaire = typeof a.commentaire === "string" ? a.commentaire.slice(0, 5000) : "";
    if (note == null && !commentaire) continue;
    out[code] = {note, commentaire, maj: typeof a.maj === "string" ? a.maj : new Date().toISOString(),
                 nom: typeof a.nom === "string" ? a.nom.slice(0, 100) : ""};
  }
  return out;
}
let avis = nettoyerAvis(lireJSON(CLE_AVIS, {}));
const filtre = {z: "", s: new Set(["eligible", "limite"]), m: "", a: ""};
let montrees = PAGE, courant = [], ficheCode = null;
let carte = null;

// ---------- Règles : chargement et sauvegarde ----------
function chargerCriteres() {
  const m = location.hash.match(/[#&]criteres=([\w-]+)/);
  if (m) {
    const c = decodeCriteria(m[1]);
    if (c) { depuisLien = true; return c; }
  }
  const stockes = lireJSON(CLE_CRITERES, null);
  return stockes ? sanitizeCriteria(stockes) : PRESETS.origine.criteria();
}

// Annuler : l'état d'avant chaque salve de modifications est empilé.
let pileAnnuler = [], etatCourant = null, enAnnulation = false;
const photographier = () => JSON.stringify(toPlain(criteres));
function majAnnuler() { const b = $("#annuler-regle"); if (b) b.disabled = !pileAnnuler.length; }
function annuler() {
  const etat = pileAnnuler.pop();
  if (etat == null) return;
  enAnnulation = true;
  criteres = sanitizeCriteria(JSON.parse(etat));
  dessinerCriteres();
  criteresModifies();
  enAnnulation = false;
  majAnnuler();
  majLieu();
}
function majLieu() { carte?.marquerLieu(criteres.find(c => c.lieu)?.lieu || null); }

function criteresModifies() {
  if (!enAnnulation && retour == null && etatCourant != null) { pileAnnuler.push(etatCourant); pileAnnuler = pileAnnuler.slice(-30); }
  etatCourant = photographier();
  majAnnuler();
  ecrireJSON(CLE_CRITERES, toPlain(criteres));
  if (depuisLien) {  // les règles du lien deviennent les miennes : on retire le lien de l'adresse
    depuisLien = false;
    history.replaceState(history.state, "", location.pathname + location.search);
    $("#partage").hidden = true;
  }
  // Retour visible : le volet des règles cache souvent la liste et la carte. Un seul message par salve de
  // modifications, comparé à l'état d'avant la première.
  const premierDe = () => [...rangs].find(([, r]) => r === 1)?.[0];
  retour ??= {avant: nbEligibles, premier: premierDe()};
  recalculer();
  clearTimeout(retourMinuteur);
  retourMinuteur = setTimeout(() => {
    const {avant, premier} = retour, tete = premierDe();
    retour = null;
    toast("⚙️ Règles appliquées",
      (avant === nbEligibles ? `${nombre(nbEligibles)} éligibles (inchangé)` : `${nombre(avant)} → ${nombre(nbEligibles)} éligibles`) +
      (tete && tete !== premier ? ` · n° 1 : ${PAR_CODE.get(tete).n}` : ""));
  }, 700);
}
let retour = null, retourMinuteur;

// ---------- Éditeur de règles ----------
function optionsIndicateurs(select, choisi) {
  select.replaceChildren();
  const groupes = {};
  for (const m of METRICS) {
    groupes[m.group] ??= select.appendChild(el("optgroup", {label: m.group}));
    groupes[m.group].append(el("option", {value: m.id, text: m.label}));
  }
  if (choisi) select.value = choisi;
}

function mediane(metricId) {
  if (METRIC[metricId]?.bool) return 0;  // oui / non : par défaut, « non » exigé
  if (METRIC[metricId]?.lieu) return 30;  // mon lieu : 30 km par défaut, avant même de placer le point
  if (METRIC[metricId]?.defaut != null) return METRIC[metricId].defaut;
  const vals = DATA.map(d => d[metricId]).filter(v => typeof v === "number").sort((a, b) => a - b);
  return vals.length ? vals[Math.floor(vals.length / 2)] : 0;
}

function dessinerCriteres() {
  const boite = $("#criteres");
  const ouverts = new Set([...boite.querySelectorAll(".critere-form:not([hidden])")].map(f => f.closest(".critere").dataset.id));
  boite.replaceChildren();
  if (!criteres.length) boite.append(el("p", {class: "aide", text: "Aucune règle : toutes les communes sont éligibles. Ajoutez-en une ci-dessous ou chargez un jeu prédéfini."}));
  for (const c of criteres) boite.append(carteCritere(c, ouverts.has(c.id)));
  majComptes();
}

function carteCritere(c, ouvert) {
  const n = $("#tpl-critere").content.firstElementChild.cloneNode(true);
  n.dataset.id = c.id;
  const form = n.querySelector(".critere-form"), bModif = n.querySelector(".modifier");
  const tete = () => {
    n.querySelector(".critere-nom").textContent = c.label || METRIC[c.metric].label;
    n.querySelector(".critere-regle").textContent =
      `${describeRule(c)}${c.param != null && METRIC[c.metric].param ? ` · ${c.param} m²` : ""}` +
      (c.scope !== "all" ? ` · ${SCOPES[c.scope].toLowerCase()}` : "");
    const t = n.querySelector(".critere-type");
    t.textContent = c.required ? "éliminatoire" : `bonus ×${c.weight}`;
    t.className = "critere-type " + (c.required ? "elim" : "bonus");
    n.classList.toggle("est-bonus", !c.required);
  };
  tete();
  form.hidden = !ouvert;
  bModif.setAttribute("aria-expanded", String(ouvert));
  bModif.addEventListener("click", () => {
    form.hidden = !form.hidden;
    bModif.setAttribute("aria-expanded", String(!form.hidden));
  });
  n.querySelector(".supprimer").addEventListener("click", () => {
    criteres = criteres.filter(x => x !== c);
    dessinerCriteres();
    criteresModifies();
    majLieu();
  });

  const f = name => form.querySelector(`[name=${name}]`);
  optionsIndicateurs(f("metric"), c.metric);
  for (const [k, v] of Object.entries(SCOPES)) f("scope").append(el("option", {value: k, text: v}));
  for (const [k, v] of Object.entries(MISSING)) f("missing").append(el("option", {value: k, text: v}));
  const remplir = () => {
    const m = METRIC[c.metric];
    f("label").value = c.label;
    f("metric").value = c.metric;
    form.querySelector(".desc").textContent = m.desc + (m.unit ? ` Unité des seuils : ${m.unit}.` : "");
    form.querySelector(".param").hidden = !m.param;
    f("param").value = c.param ?? "";
    f("op").value = c.op;
    for (const k of ["ideal", "ok", "limit", "weight"]) f(k).value = c[k] ?? "";
    f("scope").value = c.scope;
    f("required").value = c.required ? "1" : "0";
    f("missing").value = c.missing;
    const lieu = form.querySelector(".lieu");
    lieu.hidden = !m.lieu;
    lieu.querySelector(".lieu-nom").textContent = c.lieu ? `📍 ${c.lieu.nom || "point choisi"}` : "Aucun lieu : placez-le sur la carte.";
    dessinerHisto();
  };
  // Histogramme des valeurs (communes concernées par la règle) avec un curseur pour le seuil « ok ».
  const curseur = el("input", {type: "range", "aria-label": "Seuil ok"});
  const boiteSvg = el("div", {class: "histo-barres"}), texteHisto = el("p", {class: "histo-txt"});
  form.querySelector(".histo").append(boiteSvg, curseur, texteHisto);
  let bornes = [0, 1];
  curseur.addEventListener("input", () => {
    const [lo, hi] = bornes, brut = +curseur.value;
    const pasRond = 10 ** Math.max(0, Math.floor(Math.log10(Math.abs(hi - lo) || 1)) - 2);
    const nouveau = Math.round(brut / pasRond) * pasRond, delta = nouveau - c.ok;
    // Idéal et « à vérifier » suivent le seuil : la règle garde sa forme.
    for (const k of ["ideal", "limit"]) if (c[k] != null) { c[k] = Math.round((c[k] + delta) / pasRond) * pasRond; f(k).value = String(c[k]); }
    f("ok").value = String(nouveau);
    f("ok").dispatchEvent(new Event("input", {bubbles: true}));
  });
  const dessinerHisto = () => {
    const boite = form.querySelector(".histo"), m = METRIC[c.metric];
    if (m.bool || (m.lieu && !c.lieu)) { boite.hidden = true; return; }
    const vals = DATA.filter(d => applies(c, d)).map(d => valueOf(c, d)).filter(v => v != null).sort((a, b) => a - b);
    if (vals.length < 5) { boite.hidden = true; return; }
    boite.hidden = false;
    const q = k => vals[Math.min(vals.length - 1, Math.floor(k * vals.length))];
    let lo = Math.min(q(0.01), c.ok), hi = Math.max(q(0.99), c.ok);
    if (hi === lo) hi = lo + 1;
    // Pendant un glissement, on garde l'échelle : sinon le curseur fuirait sous le doigt.
    if (document.activeElement === curseur) [lo, hi] = bornes; else bornes = [lo, hi];
    const N = 36, pas = (hi - lo) / N, bacs = new Array(N).fill(0);
    for (const v of vals) bacs[Math.max(0, Math.min(N - 1, Math.floor((v - lo) / pas)))]++;
    const max = Math.max(...bacs), passe = vals.filter(v => ["ideal", "ok"].includes(level(c, v))).length;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${N * 10} 48`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.innerHTML = bacs.map((n, i) => {
      const h = n ? Math.max(1.5, 46 * n / max) : 0;
      return `<rect x="${i * 10 + 1}" y="${48 - h}" width="8" height="${h}" class="b-${level(c, lo + (i + 0.5) * pas)}"/>`;
    }).join("");
    if (document.activeElement !== curseur) {
      Object.assign(curseur, {min: String(lo), max: String(hi), step: String((hi - lo) / 400)});
      curseur.value = String(c.ok);
    }
    boiteSvg.replaceChildren(svg);
    texteHisto.textContent = `${nombre(passe)} commune${passe > 1 ? "s" : ""} sur ${nombre(vals.length)} tiennent le seuil « ok » · glissez pour le changer`;
  };
  form.querySelector(".placer-lieu").addEventListener("click", () => {
    if (!carte) { toast("Carte indisponible"); return; }
    if (MOBILE()) ouvrirPanneau("panneau-regles", false);
    toast("📍 Cliquez sur la carte", "à l'endroit de votre travail, de votre famille…");
    carte.attendreClic(ll => {
      const proche = DATA.reduce((best, d) => { const k = (d.lat - ll.lat) ** 2 + ((d.lon - ll.lng) * 0.68) ** 2; return k < best[0] ? [k, d] : best; }, [Infinity, null]);
      const nom = proche[1] && proche[0] < 0.01 ? proche[1].n : `${ll.lat.toFixed(3)}, ${ll.lng.toFixed(3)}`;
      c.lieu = {lat: Math.round(ll.lat * 1e4) / 1e4, lon: Math.round(ll.lng * 1e4) / 1e4, nom};
      carte.marquerLieu(c.lieu);
      remplir(); tete();
      criteresModifies();
      if (MOBILE()) ouvrirPanneau("panneau-regles", true);
    });
  });
  remplir();

  let minuteur;
  form.addEventListener("input", e => {
    const name = e.target.name;
    if (!name) return;  // curseur de l'histogramme : il passe par le champ « ok »
    if (name === "metric") {  // nouvel indicateur : seuils repris de la médiane, sens par défaut
      const m = METRIC[e.target.value];
      if (!c.label || c.label === METRIC[c.metric].label) c.label = m.label;
      Object.assign(c, {metric: m.id, op: m.op, ideal: null, limit: null,
        ok: m.param ? mediane("prix_m2") * m.param.def : mediane(m.id), param: m.param ? m.param.def : null});
      remplir();
    } else {
      const v = e.target.value;
      if (name === "label") c.label = v.slice(0, 80);
      else if (name === "op" || name === "scope" || name === "missing") c[name] = v;
      else if (name === "required") c.required = v === "1";
      else {
        const x = v === "" ? null : Number(v);
        if (x != null && !Number.isFinite(x)) return;
        if (name === "ok" && x == null) return;
        if (name === "weight") c.weight = Math.min(10, Math.max(0, x ?? 1));
        else c[name] = x;
      }
    }
    const err = form.querySelector(".erreur-form");
    const msg = verifier(c);
    err.hidden = !msg; err.textContent = msg || "";
    tete();
    dessinerHisto();
    clearTimeout(minuteur);
    minuteur = setTimeout(criteresModifies, 250);
  });
  return n;
}

function verifier(c) {
  const better = c.op === "ge" ? (a, b) => a >= b : (a, b) => a <= b;
  if (c.ideal != null && !better(c.ideal, c.ok)) return `L'idéal doit être ${c.op === "ge" ? "au-dessus" : "en dessous"} du seuil « ok ».`;
  if (c.limit != null && !better(c.ok, c.limit)) return `La zone « à vérifier » doit être ${c.op === "ge" ? "en dessous" : "au-dessus"} du seuil « ok ».`;
  return "";
}

// Compteurs : barre tenu / à vérifier / non tenu sous chaque règle, et gemmes du bandeau.
function majComptes() {
  for (const n of document.querySelectorAll("#criteres .critere")) {
    const s = eval_.stats[n.dataset.id], b = n.querySelector(".critere-compte");
    if (!s) { b.hidden = true; continue; }
    const tot = s.ok + s.limite + s.inconnu + s.ko || 1;
    b.hidden = false;
    b.title = `${s.ok} tenue(s) · ${s.limite + s.inconnu} à vérifier · ${s.ko} non tenue(s)`;
    b.children[0].style.width = (100 * s.ok / tot) + "%";
    b.children[1].style.width = (100 * (s.limite + s.inconnu) / tot) + "%";
    b.children[2].style.width = (100 * s.ko / tot) + "%";
  }
  const n = {eligible: 0, limite: 0, exclue: 0};
  for (const d of DATA) if (!filtre.z || d.z === filtre.z) n[eval_.results.get(d.c).status]++;
  for (const [k, v] of Object.entries(n)) compter($("#n-" + k), v);
}

function compter(b, cible) {
  const depart = +(b.dataset.v ?? 0);
  b.dataset.v = cible;
  if (REDUIT || depart === cible) { b.textContent = nombre(cible); return; }
  const t0 = performance.now(), duree = 600;
  b.classList.remove("pulse"); void b.offsetWidth; b.classList.add("pulse");
  const pas = t => {
    if (b.dataset.v != cible) return;
    const k = Math.min(1, (t - t0) / duree), e = 1 - (1 - k) ** 3;
    b.textContent = nombre(Math.round(depart + (cible - depart) * e));
    if (k < 1) requestAnimationFrame(pas);
  };
  requestAnimationFrame(pas);
}

// ---------- Filtres, classement ----------
const sansAccent = s => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function visible(d) {
  const r = eval_.results.get(d.c);
  if (!filtre.s.has(r.status)) return false;
  if (filtre.m && String(d.m) !== filtre.m) return false;
  if (filtre.a) {
    const a = avis[d.c];
    if (filtre.a === "avec") { if (!a || !a.commentaire) return false; }
    else if (!a || String(a.note) !== filtre.a) return false;
  }
  return true;
}

function trier(l) {
  const num = (v, inf) => (v == null ? inf : v);
  const sc = d => eval_.results.get(d.c).score;
  const f = {
    sc: (a, b) => sc(b) - sc(a) || a.n.localeCompare(b.n, "fr"),
    prix: (a, b) => num(a.prix_m2, 1e9) - num(b.prix_m2, 1e9),
    pap: (a, b) => num(a.pap, 1e9) - num(b.pap, 1e9),
    n: (a, b) => a.n.localeCompare(b.n, "fr"),
    pop: (a, b) => num(b.pop, 0) - num(a.pop, 0),
  }[$("#tri").value];
  return l.sort(f);
}

const marqueAvis = a => (a ? (a.note ? BADGES[a.note][0] : "") + (a.commentaire ? "💬" : "") : "");
const MEDAILLES = ["🥇", "🥈", "🥉"];

function ligne(d, i) {
  const r = eval_.results.get(d.c), rang = rangs.get(d.c);
  const b = el("button", {type: "button", class: "ligne s-" + r.status, "data-c": d.c},
    el("span", {class: "rang", text: rang ? (rang <= 3 ? MEDAILLES[rang - 1] : "#" + rang) : "·"}),
    el("span", {class: "ligne-nom"}, el("b", {text: d.n}), el("small", {text: `${DEPN[d.d]}${d.m ? " · 🏔️" : ""}`})),
    el("span", {class: "ligne-score"}, el("i", {style: `width:${r.score}%`}), el("em", {text: nombre(r.score)})),
    el("span", {class: "marque", text: marqueAvis(avis[d.c])}));
  b.addEventListener("click", () => ouvrirFiche(d, true));
  b.addEventListener("mouseenter", () => carte?.map && carte.maj([[d.c, {hov: true}]]));
  b.addEventListener("mouseleave", () => carte?.map && carte.maj([[d.c, {hov: false}]]));
  return el("li", {}, b);
}

function rendre(remettre = true) {
  if (remettre) montrees = PAGE;
  courant = trier(DATA.filter(d => (!filtre.z || d.z === filtre.z) && visible(d)));
  $("#liste").replaceChildren(...courant.slice(0, montrees).map(ligne));
  if (!courant.length) $("#liste").append(el("li", {class: "vide", text: "Aucune commune ne correspond. Assouplissez une règle ou réaffichez les statuts masqués."}));
  $("#plus").hidden = courant.length <= montrees;
  $("#plus").textContent = `Afficher plus (${courant.length - montrees} restantes)`;
  $("#nb").textContent = `${nombre(courant.length)} commune${courant.length > 1 ? "s" : ""}${filtre.z ? " en " + filtre.z : ""}`;
  majCarte();
}

function majCarte() {
  if (!carte) return;
  carte.maj(DATA.map(d => {
    const r = eval_.results.get(d.c);
    const rang = rangs.get(d.c);  // couleur selon le rang : le top 10 % brille en or
    return [d.c, {st: r.status, pc: rang ? 1 - (rang - 1) / nbEligibles : 0, vis: visible(d)}];
  }));
  carte.avis(Object.entries(avis).filter(([c, a]) => a.note && PAR_CODE.has(c)).map(([c, a]) => [PAR_CODE.get(c), a.note]));
}

function recalculer() {
  eval_ = evaluateAll(DATA, criteres);
  const elig = DATA.filter(d => eval_.results.get(d.c).status === "eligible")
    .sort((a, b) => eval_.results.get(b.c).score - eval_.results.get(a.c).score);
  rangs = new Map(elig.map((d, i) => [d.c, i + 1]));
  nbEligibles = elig.length;
  majComptes();
  rendre();
  if (ficheCode) dessinerFiche(PAR_CODE.get(ficheCode));
  majBadges();
}

// ---------- Panneaux ----------
function ouvrirPanneau(id, ouvert = true) {
  const p = document.getElementById(id);
  if (MOBILE() && ouvert) {  // sur mobile, une seule feuille ouverte à la fois
    for (const x of document.querySelectorAll(".panneau:not(.fiche)")) if (x !== p) x.classList.add("ferme");
    fermerFiche(false);
  }
  p.classList.toggle("ferme", !ouvert);
  if (id === "panneau-classement" && ouvert) fermerFiche(false);
  for (const b of document.querySelectorAll(`[data-ouvrir="${id}"]`)) b.classList.toggle("actif", ouvert);
  document.body.classList.toggle("regles-ouvertes", !$("#panneau-regles").classList.contains("ferme"));
  document.body.classList.toggle("droite-ouverte", !$("#panneau-classement").classList.contains("ferme") || !$("#fiche").hidden);
}

function paddingCarte() {
  const haut = $("#hud").getBoundingClientRect().bottom + 16;
  if (MOBILE()) {  // la feuille ouverte cache le bas de l'écran
    const feuille = [...document.querySelectorAll(".panneau")].find(x => !x.hidden && !x.classList.contains("ferme"));
    return {top: haut, bottom: feuille ? feuille.getBoundingClientRect().height + 10 : 80, left: 20, right: 20};
  }
  const largeur = $("#panneau-regles").getBoundingClientRect().width + 40;
  let left = $("#panneau-regles").classList.contains("ferme") ? 40 : largeur;
  let right = $("#panneau-classement").classList.contains("ferme") && $("#fiche").hidden ? 40 : largeur;
  const libre = innerWidth - left - right, minimum = Math.min(420, innerWidth * 0.45);
  if (libre < minimum) { const k = (innerWidth - minimum) / (left + right); left *= k; right *= k; }
  return {top: haut, bottom: 70, left, right};
}

// ---------- Fiche commune ----------
// Sur mobile, une fiche ouverte depuis la carte ou la recherche ramène à la carte (pas au classement, qui cacherait
// la carte). Sur grand écran le classement reste affiché à côté de la carte : retour au classement.
const VERS_CARTE = () => (MOBILE() ? {texte: "← Carte", aria: "Retour à la carte", action: () => document.body.classList.remove("droite-ouverte")} : null);
// Revenir à la carte en un geste : ferme fenêtres, fiche et volets.
function toutFermer() {
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  if (!$("#fiche").hidden) { fermerFiche(false); retourFiche = null; }
  for (const p of document.querySelectorAll(".panneau:not(.fiche):not(.ferme)")) ouvrirPanneau(p.id, false);
  document.body.classList.remove("droite-ouverte");
}
// retour : {texte, action} pour revenir ailleurs qu'au classement (ex. au jeu Découvrir).
let retourFiche = null;
function ouvrirFiche(d, voler, retour = null) {
  retourFiche = retour;
  $("#retour").textContent = retour ? retour.texte : "← Classement";
  $("#retour").setAttribute("aria-label", retour ? retour.aria || retour.texte.replace(/^←\s*/, "Retour à ") : "Retour au classement");
  ficheCode = d.c;
  $("#panneau-classement").classList.add("ferme");
  if (MOBILE()) $("#panneau-regles").classList.add("ferme");
  $("#fiche").hidden = false;
  $("#fiche").classList.remove("ferme");
  document.body.classList.add("droite-ouverte");
  dessinerFiche(d, true);
  carte?.choisir(d.c);
  if (voler) carte?.voler(d);
}

function fermerFiche(retourClassement = true) {
  if ($("#fiche").hidden) return;
  $("#fiche").hidden = true;
  ficheCode = null;
  carte?.choisir(null);
  if (retourClassement) ouvrirPanneau("panneau-classement");
}

// ---------- Bouton « retour » du navigateur et du téléphone ----------
// Chaque couche ouverte par-dessus la carte (fenêtre, fiche, et sur mobile le volet des règles ou du classement)
// ajoute une entrée à l'historique : « retour » ferme la couche du dessus au lieu de quitter le site. Fermer une
// couche avec ses propres boutons retire l'entrée correspondante. Les couches sont observées dans la page plutôt
// que déclarées à chaque ouverture : les fenêtres créées par les autres modules sont prises en compte.
let profondeur = 0, ignorerRetour = 0, navPrevue = false;
function couches() {
  const l = [...document.querySelectorAll("dialog[open]")];
  if (!$("#fiche").hidden) l.push($("#fiche"));
  if (MOBILE()) l.push(...document.querySelectorAll(".panneau:not(.fiche):not(.ferme)"));
  return l;
}
function fermerCouche() {
  const dlg = [...document.querySelectorAll("dialog[open]")].pop();
  if (dlg) { dlg.close(); return true; }
  if (!$("#fiche").hidden) { $("#retour").click(); return true; }  // même effet que « ← Classement » (ou « ← Découvrir »)
  const p = MOBILE() && document.querySelector(".panneau:not(.fiche):not(.ferme)");
  if (p) { ouvrirPanneau(p.id, false); return true; }
  return false;
}
function synchroniserHistorique() {
  navPrevue = false;
  if (ignorerRetour) return;  // un retour lancé par la page est en cours : on reprend quand il est arrivé
  const n = couches().length;
  $("#vers-carte")?.classList.toggle("actif", n === 0);
  if (n > profondeur) {
    for (; profondeur < n; profondeur++) history.pushState({...history.state, couche: profondeur + 1}, "");
  } else if (n < profondeur) {
    ignorerRetour = profondeur - n;
    history.go(-ignorerRetour);
    profondeur = n;
  }
}
function initHistorique() {
  if (history.state?.couche) history.replaceState({...history.state, couche: 0}, "");  // page rechargée
  new MutationObserver(() => {
    if (!navPrevue) { navPrevue = true; queueMicrotask(synchroniserHistorique); }
  }).observe(document.body, {subtree: true, attributes: true, attributeFilter: ["open", "hidden", "class"]});
  addEventListener("popstate", e => {
    const cible = e.state?.couche || 0;
    if (ignorerRetour) { ignorerRetour = 0; profondeur = cible; synchroniserHistorique(); return; }
    // Retour : une couche fermée par pas (plusieurs si l'utilisateur a remonté plusieurs pas d'un coup). Fermer
    // la fiche rouvre le classement : la couche suivante sera alors le classement.
    for (let pas = profondeur - cible; pas > 0 && fermerCouche(); pas--);
    profondeur = cible;
    // Avancer (bouton « suivant ») ne rouvre pas une fenêtre fermée : on remet l'historique d'accord
    synchroniserHistorique();
  });
}

// Sur mobile, un volet (règles, classement, fiche) se ferme en faisant glisser sa poignée vers le bas.
function initGlisser() {
  for (const tete of document.querySelectorAll(".panneau-tete")) {
    const p = tete.closest(".panneau");
    let y0 = null, dy = 0;
    tete.addEventListener("touchstart", e => {
      if (!MOBILE() || e.target.closest("button, a, input, select")) return;
      y0 = e.touches[0].clientY; dy = 0; p.classList.add("glisse");
    }, {passive: true});
    tete.addEventListener("touchmove", e => {
      if (y0 == null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      p.style.transform = `translateY(${dy}px)`;
    }, {passive: true});
    const fin = annule => {
      if (y0 == null) return;
      y0 = null; p.classList.remove("glisse"); p.style.transform = "";
      if (annule || dy < 70) return;
      if (p.id === "fiche") $("#fermer-fiche").click(); else ouvrirPanneau(p.id, false);
    };
    tete.addEventListener("touchend", () => fin(false));
    tete.addEventListener("touchcancel", () => fin(true));
  }
}

function anneau(score, statut) {
  const r = 30, L = 2 * Math.PI * r;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 76 76");
  svg.setAttribute("class", "anneau a-" + statut);
  svg.innerHTML = `<circle cx="38" cy="38" r="${r}" class="fond"/><circle cx="38" cy="38" r="${r}" class="val"
    stroke-dasharray="${L}" stroke-dashoffset="${L}" transform="rotate(-90 38 38)"/>
    <text x="38" y="43" text-anchor="middle">${Math.round(score)}</text>`;
  const val = svg.querySelector(".val");
  requestAnimationFrame(() => requestAnimationFrame(() => val.setAttribute("stroke-dashoffset", String(L * (1 - score / 100)))));
  return svg;
}

function dessinerFiche(d, neuve = false) {
  const r = eval_.results.get(d.c), rang = rangs.get(d.c);
  const corps = $("#fiche-corps");
  corps.replaceChildren();
  if (neuve) corps.scrollTop = 0;
  corps.classList.toggle("entree", neuve && !REDUIT);

  const photo = el("div", {class: "photo sans-photo", text: "📷"});
  corps.append(photo);
  photoDe(d.c).then(p => { if (ficheCode === d.c && photo.isConnected) photo.replaceWith(figurePhoto(p, d.n)); });

  const tags = [DEPN[d.d], d.pop ? nombre(d.pop) + " hab." : null, `${d.alt} m`,
    d.m ? "🏔️ montagne" : d.zm ? "⛰️ vallée (zone montagne)" : null, d.ile ? "⛴️ île" : null].filter(Boolean);
  corps.append(el("div", {class: "fiche-tete"},
    anneau(r.score, r.status),
    el("div", {},
      el("h2", {id: "fiche-nom", text: d.n}),
      el("p", {class: "tags", text: tags.join(" · ")}),
      el("p", {class: "titre-statut s-" + r.status},
        el("span", {class: "statut", text: STATUT[r.status]}),
        rang ? el("span", {class: "rang-txt", text: ` ${rang <= 3 ? MEDAILLES[rang - 1] : "#" + rang} sur ${nombre(nbEligibles)} éligibles`}) : null))));

  // Badges
  const a = avis[d.c];
  let note = a ? a.note : null;
  const badges = el("div", {class: "badges", role: "group", "aria-label": "Mon badge"});
  for (const n of [1, 2, 3, 4]) {
    badges.append(el("button", {type: "button", class: "badge b" + n, "data-note": n, "aria-pressed": String(note === n)},
      el("span", {class: "badge-icone", text: BADGES[n][0]}), el("span", {text: BADGES[n][1]})));
  }
  corps.append(badges);
  const bComp = el("button", {type: "button", class: "comparer-bouton"});
  const majComp = () => {
    const dans = basculerComparaison.contient(d.c);
    bComp.textContent = dans ? "⚖️ Dans le comparateur ✓" : "⚖️ Comparer";
    bComp.setAttribute("aria-pressed", String(dans));
  };
  bComp.addEventListener("click", () => { basculerComparaison(api, d); majComp(); });
  majComp();
  corps.append(bComp);

  // Biens en vente : liens vers les sites d'annonces, déjà filtrés sur la commune (aucune donnée n'est envoyée ni lue ici)
  if (d.cp) {
    const slug = (d.n + " " + d.cp).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const lbc = `https://www.leboncoin.fr/recherche?category=9&real_estate_type=1&locations=${encodeURIComponent(d.n + "_" + d.cp)}`;
    const bienici = `https://www.bienici.com/recherche/achat/${slug}/maisonvilla`;
    corps.append(el("div", {class: "annonces"},
      el("span", {text: "🏠 Maisons en vente"}),
      el("a", {href: lbc, target: "_blank", rel: "noopener", class: "bouton-annonce", text: "Leboncoin ↗"}),
      el("a", {href: bienici, target: "_blank", rel: "noopener", class: "bouton-annonce", text: "Bien'ici ↗"})));
  }
  const bVentes = el("button", {type: "button", class: "bouton-ventes", text: `📊 Voir les ${nombre(d.ventes ?? 0)} ventes de maisons 2022-2025 (prix réels, DVF)`});
  bVentes.addEventListener("click", () => ouvrirVentes(api, d));
  corps.append(bVentes);

  // Règles : une barre par règle
  const stats = el("ul", {class: "stats"});
  for (const x of r.res) {
    const m = METRIC[x.c.metric];
    const ctx = x.v != null && m.ctx ? m.ctx(d) : "";
    const versVentes = VERS_VENTES.has(m.id);
    const li = el("li", {class: "stat l-" + x.l + (versVentes ? " cliquable" : ""), title: versVentes ? "Voir les ventes" : describeRule(x.c),
      role: versVentes ? "button" : null, tabindex: versVentes ? "0" : null},
      el("div", {class: "stat-tete"},
        el("span", {text: `${SYM[x.l]} ${x.c.label}`}),
        el("b", {text: formatValue(x.c, x.v)})),
      el("div", {class: "jauge"}, el("i", {style: `width:${Math.round(100 * x.s)}%`})),
      el("small", {text: (ctx ? ctx + " · " : "") + describeRule(x.c) + (x.c.required ? "" : " · bonus") + (versVentes ? " · voir les ventes ›" : "")}));
    if (versVentes) {
      li.addEventListener("click", () => ouvrirVentes(api, d));
      li.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ouvrirVentes(api, d); } });
    }
    stats.append(li);
  }
  if (!r.res.length) stats.append(el("li", {class: "aide", text: "Aucune règle ne s'applique à cette commune."}));
  corps.append(el("h3", {text: "Vos règles"}), stats);
  if (d.notes) for (const t of d.notes) corps.append(el("p", {class: "alerte", text: "⚠ " + t}));

  // Autres données, par thème
  const utilises = new Set(r.res.map(x => x.c.metric));
  const parGroupe = {};
  for (const m of METRICS) {
    if (utilises.has(m.id) || m.param) continue;
    const v = d[m.id];
    if (typeof v !== "number") continue;
    const ctx = m.ctx && m.ctx(d);
    (parGroupe[m.group] ??= []).push(el("tr", {title: m.desc || ""}, el("td", {text: m.label}), el("td", {text: m.fmt(v) + (ctx ? ` (${ctx})` : "")})));
  }
  const ICONES = {Prix: "💶", "Accès": "🚄", Services: "🏪", Risques: "🌧️", Montagne: "🎿", Climat: "☀️", Commune: "📍", "Vie locale": "🏘️", Revenus: "💰", "Marché": "🤝", Sport: "🤾"};
  corps.append(el("h3", {text: "Tout savoir"}));
  for (const [g, lignes] of Object.entries(parGroupe)) {
    corps.append(el("details", {class: "donnees"}, el("summary", {text: `${ICONES[g] || ""} ${g}`}), el("table", {}, ...lignes)));
  }

  // Commentaire, liens
  const ta = el("textarea", {class: "commentaire", maxlength: "5000", placeholder: "Votre carnet de route (gardé dans ce navigateur)…", "aria-label": "Commentaire"});
  ta.value = a ? a.commentaire || "" : "";
  const etat = el("div", {class: "etat", "aria-live": "polite"});
  corps.append(el("h3", {text: "Carnet"}), ta, etat);
  const enc = encodeURIComponent;
  corps.append(el("div", {class: "liens"},
    el("a", {href: `https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lon}#map=13/${d.lat}/${d.lon}`, target: "_blank", rel: "noopener", text: "🗺️ OpenStreetMap"}),
    el("a", {href: `https://fr.wikipedia.org/wiki/Special:Search?search=${enc(d.n + " commune " + DEPN[d.d])}`, target: "_blank", rel: "noopener", text: "📖 Wikipédia"})));

  const enregistrer = (nouvelle) => {
    sauverAvis(d, note, ta.value.trim());
    etat.textContent = "Enregistré ✓";
    clearTimeout(etat._t); etat._t = setTimeout(() => (etat.textContent = ""), 1800);
    if (nouvelle) {
      const nb = Object.entries(avis).filter(([c, x]) => x.note === nouvelle && PAR_CODE.has(c)).length;
      toast(`${BADGES[nouvelle][0]} ${BADGES[nouvelle][1]} : ${d.n}`, `${nb} commune${nb > 1 ? "s" : ""} dans cette collection`);
    }
  };
  for (const b of badges.children) b.addEventListener("click", () => {
    const n = +b.dataset.note;
    note = note === n ? null : n;
    for (const x of badges.children) x.setAttribute("aria-pressed", String(+x.dataset.note === note));
    if (note && !REDUIT) { b.classList.remove("gagne"); void b.offsetWidth; b.classList.add("gagne"); }
    enregistrer(note);
  });
  let minuteur;
  ta.addEventListener("input", () => { clearTimeout(minuteur); minuteur = setTimeout(() => enregistrer(null), 600); });
  ta.addEventListener("blur", () => { clearTimeout(minuteur); enregistrer(null); });
}

function sauverAvis(d, note, commentaire) {
  if (note == null && !commentaire) delete avis[d.c];
  else avis[d.c] = {note, commentaire, maj: new Date().toISOString(), nom: d.n};
  ecrireJSON(CLE_AVIS, avis);
  const li = document.querySelector(`#liste [data-c="${d.c}"] .marque`);
  if (li) li.textContent = marqueAvis(avis[d.c]);
  majCarte();
  majBadges();
}

// Ce que les autres modules (assistant, découverte, comparateur, ventes) peuvent lire et faire.
const api = {
  get DATA() { return DATA; },
  PAR_CODE,
  resultat: c => eval_.results.get(c),
  rang: c => rangs.get(c),
  get nbEligibles() { return nbEligibles; },
  get criteres() { return criteres; },
  get filtre() { return filtre; },
  avis: c => avis[c],
  tousAvis: () => avis,
  noter(d, note) { sauverAvis(d, note, avis[d.c]?.commentaire || ""); if (ficheCode === d.c) dessinerFiche(d); },
  ouvrirFiche, toast, mediane,
  remplacerCriteres(liste) { criteres = liste; dessinerCriteres(); criteresModifies(); },
  choisirRelief(v) { document.querySelector(`.groupe[data-g="m"] button[data-v="${v}"]`)?.click(); },
  choisirZone(z) { document.querySelector(`.zones button[data-z="${z}"]`)?.click(); },
  ouvrirPanneau,
  get carte() { return carte; },
};

// ---------- Badges : collection, export / import ----------
function majBadges() {
  $("#nb-badges").textContent = Object.entries(avis).filter(([c, a]) => (a.note === 1 || a.note === 2) && PAR_CODE.has(c)).length;
  if ($("#collection").open) dessinerCollection();
}

function dessinerCollection() {
  const corps = $("#collection-corps");
  corps.replaceChildren();
  let total = 0;
  for (const n of [1, 2, 3, 4]) {
    const liste = Object.entries(avis).filter(([c, a]) => a.note === n && PAR_CODE.has(c)).map(([c]) => PAR_CODE.get(c))
      .sort((a, b) => a.n.localeCompare(b.n, "fr"));
    total += liste.length;
    const ul = el("ul", {class: "collection-liste"});
    for (const d of liste) {
      const b = el("button", {type: "button", text: `${d.n} `}, el("small", {text: DEPN[d.d]}));
      b.addEventListener("click", () => {
        $("#collection").close();
        ouvrirFiche(d, true, {texte: "← Mes badges", action: () => { dessinerCollection(); $("#collection").showModal(); }});
      });
      ul.append(el("li", {}, b));
    }
    if (!liste.length) ul.append(el("li", {class: "vide", text: "Aucune pour l'instant."}));
    corps.append(el("section", {class: "collection-groupe b" + n},
      el("h3", {text: `${BADGES[n][0]} ${BADGES[n][1]} (${liste.length})`}), ul));
  }
  if (!total) corps.prepend(el("p", {class: "aide", text: "Ouvrez la fiche d'une commune sur la carte et donnez-lui un badge pour commencer votre collection."}));
}

function exporterAvis() {
  const blob = new Blob([JSON.stringify({version: 1, avis}, null, 1)], {type: "application/json"});
  const a = el("a", {href: URL.createObjectURL(blob), download: `mes-notes-communes-${new Date().toISOString().slice(0, 10)}.json`});
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importerAvis(fichier) {
  const etat = $("#etat-avis");
  try {
    const j = JSON.parse(await fichier.text());
    const src = j && typeof j.avis === "object" ? j.avis : null;
    if (!src) throw new Error("format inconnu");
    let n = 0;
    for (const [code, a] of Object.entries(nettoyerAvis(src))) {
      if (!PAR_CODE.has(code)) continue;
      if (avis[code] && avis[code].maj > a.maj) continue;  // la note locale la plus récente gagne
      avis[code] = {...a, nom: PAR_CODE.get(code).n};
      n++;
    }
    ecrireJSON(CLE_AVIS, avis);
    etat.textContent = `${n} note(s) importée(s).`;
    rendre(false);
    majBadges();
  } catch (e) {
    etat.textContent = "Import impossible : " + e.message;
  }
}

// ---------- Petites choses ----------
function toast(titre, texte = "") {
  const t = el("div", {class: "toast"}, el("b", {text: titre}), texte ? el("span", {text: texte}) : null);
  $("#toasts").append(t);
  setTimeout(() => t.classList.add("sort"), 3200);
  setTimeout(() => t.remove(), 3800);
}

let bulle = null;  // commune affichée dans l'infobulle : la souris qui bouge dans la même commune ne la redessine pas
function infobulle(code, point) {
  const ib = $("#infobulle");
  if (!code || MOBILE()) { ib.hidden = true; bulle = null; return; }
  ib.style.transform = `translate(${point.x + 14}px, ${point.y + 14}px)`;
  if (code === bulle && !ib.hidden) return;
  bulle = code;
  const d = PAR_CODE.get(code), r = eval_.results.get(code), rang = rangs.get(code);
  // replaceChildren écrirait « null » en texte : les morceaux absents sont retirés avant.
  ib.replaceChildren(...[el("b", {text: d.n}),
    el("span", {class: "s-" + r.status, text: `${STATUT[r.status]} · score ${nombre(r.score)}${rang ? ` · #${rang}` : ""}`}),
    avis[code]?.note ? el("span", {text: BADGES[avis[code].note].join(" ")}) : null].filter(Boolean));
  ib.hidden = false;
}

function recherche() {
  const q = sansAccent($("#q").value.trim());
  const ul = $("#suggestions");
  if (q.length < 2) { ul.hidden = true; $("#q").setAttribute("aria-expanded", "false"); return; }
  const res = DATA.filter(d => d._q.includes(q))
    .sort((a, b) => (a._q.startsWith(q) ? 0 : 1) - (b._q.startsWith(q) ? 0 : 1) || (b.pop ?? 0) - (a.pop ?? 0)).slice(0, 8);
  ul.replaceChildren(...res.map((d, i) => {
    const r = eval_.results.get(d.c);
    const li = el("li", {role: "option", id: "sug-" + i, "aria-selected": "false", "data-c": d.c},
      el("b", {text: d.n}), el("small", {class: "s-" + r.status, text: ` ${DEPN[d.d]} · ${STATUT[r.status]}`}));
    li.addEventListener("mousedown", e => { e.preventDefault(); choisirSuggestion(d); });
    return li;
  }));
  if (!res.length) ul.append(el("li", {class: "vide", text: "Aucune commune trouvée"}));
  ul.hidden = false;
  $("#q").setAttribute("aria-expanded", "true");
}

function choisirSuggestion(d) {
  $("#q").value = "";
  $("#suggestions").hidden = true;
  $("#q").setAttribute("aria-expanded", "false");
  $("#q").blur();
  ouvrirFiche(d, true, VERS_CARTE());
}

// ---------- Démarrage ----------
async function demarrer() {
  const [rd, rc] = await Promise.all([fetch("data/communes.json"), fetch("data/contours.json")]);
  if (!rd.ok) throw new Error("HTTP " + rd.status);
  const j = await rd.json();
  DATA = j.communes;
  for (const d of DATA) { d._q = sansAccent(d.n + " " + d.c); PAR_CODE.set(d.c, d); }
  $("#nb-total").textContent = nombre(DATA.length);

  criteres = chargerCriteres();
  $("#partage").hidden = !depuisLien;
  $("#revenir").addEventListener("click", () => {
    history.replaceState(history.state, "", location.pathname + location.search);
    depuisLien = false;
    $("#partage").hidden = true;
    const stockes = lireJSON(CLE_CRITERES, null);
    criteres = stockes ? sanitizeCriteria(stockes) : PRESETS.origine.criteria();
    dessinerCriteres(); recalculer();
  });

  for (const [k, p] of Object.entries(PRESETS)) $("#preset").append(el("option", {value: k, text: p.label}));
  $("#appliquer-preset").addEventListener("click", () => {
    if (criteres.length && !confirm("Remplacer vos règles actuelles par ce jeu prédéfini ?")) return;
    criteres = PRESETS[$("#preset").value].criteria();
    dessinerCriteres(); criteresModifies();
  });
  $("#copier-lien").addEventListener("click", async () => {
    const url = location.origin + location.pathname + "#criteres=" + encodeCriteria(criteres);
    try { await navigator.clipboard.writeText(url); toast("🔗 Lien copié", "Il contient vos règles, pas vos badges."); }
    catch { prompt("Copiez ce lien :", url); }
  });
  optionsIndicateurs($("#nouvel-indicateur"), "prix_maison");
  $("#ajouter").addEventListener("click", () => {
    const id = $("#nouvel-indicateur").value, m = METRIC[id];
    const c = newCriterion(id, m.param ? mediane("prix_m2") * m.param.def : mediane(id));
    criteres.push(c);
    dessinerCriteres();
    const n = document.querySelector(`#criteres .critere[data-id="${c.id}"]`);
    n.querySelector(".critere-form").hidden = false;
    n.querySelector(".modifier").setAttribute("aria-expanded", "true");
    n.scrollIntoView({block: "nearest"});
    criteresModifies();
  });

  // Gemmes : montrer / masquer un statut
  for (const g of document.querySelectorAll(".gemme")) {
    g.addEventListener("click", () => {
      const s = g.dataset.s;
      if (filtre.s.has(s)) filtre.s.delete(s); else filtre.s.add(s);
      g.setAttribute("aria-pressed", String(filtre.s.has(s)));
      rendre();
    });
  }
  // Zones : voyage de la caméra et filtre du classement
  for (const b of document.querySelectorAll(".zones button")) {
    b.addEventListener("click", () => {
      filtre.z = b.dataset.z;
      for (const x of document.querySelectorAll(".zones button")) x.classList.toggle("actif", x === b);
      carte?.allerA(filtre.z);
      majComptes(); rendre();
    });
  }
  for (const g of document.querySelectorAll(".groupe")) {
    const cle = g.dataset.g;
    const maj = () => { for (const b of g.querySelectorAll("button")) b.classList.toggle("actif", b.dataset.v === filtre[cle]); };
    for (const b of g.querySelectorAll("button")) b.addEventListener("click", () => { filtre[cle] = b.dataset.v; maj(); rendre(); });
    maj();
  }
  $("#tri").addEventListener("change", () => rendre());
  $("#plus").addEventListener("click", () => { montrees += PAGE; rendre(false); });

  // Recherche avec suggestions (flèches, Entrée, Échap)
  let tq, actif = -1;
  $("#q").addEventListener("input", () => { actif = -1; clearTimeout(tq); tq = setTimeout(recherche, 120); });
  $("#q").addEventListener("keydown", e => {
    const items = [...$("#suggestions").querySelectorAll("li[data-c]")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      actif = (actif + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items.forEach((li, i) => li.setAttribute("aria-selected", String(i === actif)));
      $("#q").setAttribute("aria-activedescendant", items[actif].id);
    } else if (e.key === "Enter" && items.length) {
      choisirSuggestion(PAR_CODE.get(items[Math.max(0, actif)].dataset.c));
    } else if (e.key === "Escape") {
      $("#suggestions").hidden = true;
    }
  });
  $("#q").addEventListener("blur", () => setTimeout(() => ($("#suggestions").hidden = true), 150));

  // Panneaux et dialogues
  for (const b of document.querySelectorAll("[data-ouvrir]")) {
    b.addEventListener("click", () => {
      const id = b.dataset.ouvrir, p = document.getElementById(id);
      const ouvert = id === "panneau-classement" && !$("#fiche").hidden ? true : p.classList.contains("ferme");
      ouvrirPanneau(id, ouvert);
    });
  }
  for (const b of document.querySelectorAll("[data-fermer]")) b.addEventListener("click", () => ouvrirPanneau(b.dataset.fermer, false));
  $("#retour").addEventListener("click", () => {
    const r = retourFiche;
    retourFiche = null;
    if (r) { fermerFiche(false); r.action(); } else fermerFiche(true);
  });
  $("#fermer-fiche").addEventListener("click", () => { fermerFiche(false); document.body.classList.remove("droite-ouverte"); });
  $("#ouvrir-collection").addEventListener("click", () => { dessinerCollection(); $("#collection").showModal(); });
  $("#ouvrir-aide").addEventListener("click", () => $("#aide").showModal());
  $("#vers-carte").addEventListener("click", toutFermer);
  for (const b of document.querySelectorAll("[data-fermer-dialog]")) b.addEventListener("click", () => b.closest("dialog").close());
  for (const dlg of document.querySelectorAll("dialog")) dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !document.querySelector("dialog[open]") && document.activeElement !== $("#q")) fermerFiche(true);
  });
  $("#exporter-avis").addEventListener("click", exporterAvis);
  $("#importer-avis").addEventListener("change", e => { if (e.target.files[0]) importerAvis(e.target.files[0]); e.target.value = ""; });

  // Hauteur réelle du bandeau (il passe sur deux lignes sur les écrans étroits)
  new ResizeObserver(() => document.documentElement.style.setProperty("--haut-hud", $("#hud").getBoundingClientRect().bottom + "px")).observe($("#hud"));
  if (MOBILE()) { $("#panneau-regles").classList.add("ferme"); $("#panneau-classement").classList.add("ferme"); }
  ouvrirPanneau("panneau-regles", innerWidth >= 1200);
  ouvrirPanneau("panneau-classement", !MOBILE());

  $("#ouvrir-assistant").addEventListener("click", () => ouvrirAssistant(api));
  $("#annuler-regle").addEventListener("click", annuler);
  document.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key === "z" && !e.target.closest("input, textarea, select") && !document.querySelector("dialog[open]")) {
      e.preventDefault(); annuler();
    }
  });
  $("#ouvrir-decouvrir").addEventListener("click", () => ouvrirDecouverte(api));
  $("#ouvrir-comparer").addEventListener("click", () => ouvrirComparaison(api));
  $("#ouvrir-duel").addEventListener("click", () => { $("#collection").close(); ouvrirDuel(api); });
  majPanier(api);
  initHistorique();
  initGlisser();

  eval_ = evaluateAll(DATA, criteres);
  dessinerCriteres();
  recalculer();
  etatCourant = photographier();
  if (depuisLien) toast("🔗 Règles partagées chargées", "Vos propres règles restent enregistrées.");
  // Première visite dans ce navigateur (hors lien de règles ou de duel) : l'assistant s'ouvre directement, une seule
  // fois. Les règles déjà enregistrées ne sont remplacées que si l'on va au bout de l'assistant.
  if (!duelDepuisLien(api) && !depuisLien && !lireJSON(CLE_VU, false)) {
    ecrireJSON(CLE_VU, true);
    ouvrirAssistant(api, {premiere: true});
  }

  // Carte (après la liste : la page reste utilisable si la carte ne se charge pas)
  try {
    if (!rc.ok) throw new Error("contours HTTP " + rc.status);
    const contours = await rc.json();
    await new Promise(ok => (window.maplibregl ? ok() : window.addEventListener("load", ok, {once: true})));
    carte = await creerCarte({
      conteneur: "carte", contours, reduit: REDUIT, padding: paddingCarte,
      surSurvol: infobulle,
      surClic: code => {
        // Volet des règles ou du classement ouvert sur mobile : toucher la carte le referme d'abord
        const volet = MOBILE() && document.querySelector(".panneau:not(.fiche):not(.ferme)");
        if (volet) { ouvrirPanneau(volet.id, false); return; }
        ouvrirFiche(PAR_CODE.get(code), false, VERS_CARTE());
      },
    });
    majCarte();
    majLieu();
    carte.allerA(filtre.z);
    addEventListener("resize", () => carte.redimensionner());
  } catch (e) {
    $("#carte").append(el("p", {class: "carte-erreur", text: `Carte indisponible (${e.message}). Le classement et les fiches restent utilisables.`}));
  }
}

// Un lien partagé collé dans un onglet déjà ouvert ne recharge pas la page : on relit les règles.
addEventListener("hashchange", () => {
  if (DATA.length && duelDepuisLien(api)) return;
  const m = location.hash.match(/[#&]criteres=([\w-]+)/);
  const c = m && decodeCriteria(m[1]);
  if (!c || !DATA.length) return;
  criteres = c;
  depuisLien = true;
  $("#partage").hidden = false;
  dessinerCriteres(); recalculer();
  toast("🔗 Règles partagées chargées", "Vos propres règles restent enregistrées.");
});

// ---------- Partie visible de l'écran ----------
// Sur iPhone, Safari peut superposer ses barres (adresse, onglets) au haut et au bas de la page. On mesure ce qu'elles
// cachent : un repère collé en haut et un en bas de l'écran, comparés à la zone réellement visible (visualViewport).
// Les menus du haut et du bas, les volets et les fenêtres s'en écartent d'autant (variables --masque-haut / --masque-bas).
function initEcran() {
  const vv = window.visualViewport;
  if (!vv) return;
  const haut = el("div", {id: "sonde-haut"}), bas = el("div", {id: "sonde-bas"});
  document.body.append(haut, bas);
  let prevu = false;
  const mesurer = () => {
    prevu = false;
    if (Math.abs(vv.scale - 1) > 0.01) return;  // zoom avec deux doigts : on ne bouge rien
    const h = Math.round(vv.offsetTop - haut.getBoundingClientRect().top);
    const b = Math.round(bas.getBoundingClientRect().bottom - (vv.offsetTop + vv.height));
    const st = document.documentElement.style;
    st.setProperty("--masque-haut", Math.max(0, Math.min(h, 120)) + "px");
    // au-delà de 120 px, c'est le clavier : les menus restent à leur place au lieu de monter avec lui
    st.setProperty("--masque-bas", (b > 0 && b <= 120 ? b : 0) + "px");
    // le bandeau du haut a pu descendre : les volets s'arrêtent sous lui
    requestAnimationFrame(() => st.setProperty("--haut-hud", $("#hud").getBoundingClientRect().bottom + "px"));
  };
  const plus_tard = () => { if (!prevu) { prevu = true; requestAnimationFrame(mesurer); } };
  vv.addEventListener("resize", plus_tard);
  vv.addEventListener("scroll", plus_tard);
  addEventListener("orientationchange", () => setTimeout(mesurer, 300));
  mesurer();
}
initEcran();

// ---------- Application installable ----------
// Le service worker garde le site et les données pour les ouvertures suivantes (y compris sans réseau).
// Le bouton « Installer » (fenêtre Méthode) apparaît quand le navigateur le permet ; sur iPhone, une consigne.
let invitation = null;
function initApplication() {
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
  const installee = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (!$("#installer")) return;  // page en cache d'une version précédente
  $("#installer-fait").hidden = !installee;
  $("#installer-ios").hidden = installee || !ios;
  if (installee) document.documentElement.classList.add("installee");
  addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    invitation = e;
    $("#installer").hidden = false;
    // Sur téléphone, une seule proposition discrète (en plus du bouton de la fenêtre Méthode)
    if (MOBILE() && !lireJSON(CLE_INSTALL, false)) {
      ecrireJSON(CLE_INSTALL, true);
      const b = el("button", {type: "button", class: "toast-action", text: "Installer"});
      const t = el("div", {class: "toast"}, el("b", {text: "📲 Installer l'application ?"}),
        el("span", {text: "Icône sur l'écran d'accueil, plein écran, utilisable sans réseau."}), b);
      b.addEventListener("click", () => { t.remove(); $("#installer").click(); });
      $("#toasts").append(t);
      setTimeout(() => t.classList.add("sort"), 9000);
      setTimeout(() => t.remove(), 9600);
    }
  });
  $("#installer").addEventListener("click", async () => {
    if (!invitation) return;
    invitation.prompt();
    const {outcome} = await invitation.userChoice;
    invitation = null;
    $("#installer").hidden = true;
    if (outcome === "accepted") toast("📲 Application installée", "Retrouvez-la sur votre écran d'accueil.");
  });
  addEventListener("appinstalled", () => { $("#installer").hidden = true; $("#installer-fait").hidden = false; });
}
initApplication();

demarrer().catch(e => {
  const fichier = location.protocol === "file:";
  $("#liste").replaceChildren(el("li", {class: "chargement", text: fichier
    ? "La page doit être servie par HTTP (par exemple python3 -m http.server), pas ouverte comme fichier."
    : "Erreur au chargement (" + e.message + "). Rechargez la page ; si le problème vient d'un lien partagé, ouvrez le site sans la partie #criteres=…"}));
  console.error(e);
});
