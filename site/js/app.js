import {
  METRICS, METRIC, SCOPES, MISSING, PRESETS, newCriterion, sanitizeCriteria, encodeCriteria, decodeCriteria,
  evaluateAll, formatValue, describeRule, toPlain,
} from "./engine.js";

const CLE_CRITERES = "communes:criteres:v1";
const CLE_AVIS = "communes:avis:v1";
const NOTES = {1: "❤️ coup de cœur", 2: "🔍 à creuser", 3: "😐 bof", 4: "❌ non"};
const DEPN = {"22": "Côtes-d'Armor", "29": "Finistère", "35": "Ille-et-Vilaine", "56": "Morbihan", "85": "Vendée", "38": "Isère"};
const SYM = {ideal: "⭐", ok: "✅", limite: "⚠️", ko: "❌", inconnu: "❔"};
const PAGE = 60;

const $ = s => document.querySelector(s);
const el = (tag, attrs = {}, ...enfants) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else e.setAttribute(k, v);
  }
  for (const x of enfants) if (x != null) e.append(x);
  return e;
};
const lireJSON = (cle, defaut) => { try { return JSON.parse(localStorage.getItem(cle)) ?? defaut; } catch { return defaut; } };
const ecrireJSON = (cle, v) => { try { localStorage.setItem(cle, JSON.stringify(v)); } catch { /* stockage plein ou interdit */ } };

let DATA = [];
let criteres = [];
let depuisLien = false;
let eval_ = {results: new Map(), stats: {}};
let avis = lireJSON(CLE_AVIS, {});
const filtre = {z: "", s: "eligible", m: "", a: ""};
let montrees = PAGE, courant = [];

// ---------- Critères : chargement et sauvegarde ----------
function chargerCriteres() {
  const m = location.hash.match(/[#&]criteres=([\w-]+)/);
  if (m) {
    const c = decodeCriteria(m[1]);
    if (c) { depuisLien = true; return c; }
  }
  const stockes = lireJSON(CLE_CRITERES, null);
  return stockes ? sanitizeCriteria(stockes) : PRESETS.origine.criteria();
}

function criteresModifies() {
  ecrireJSON(CLE_CRITERES, toPlain(criteres));
  if (depuisLien) {  // les critères du lien deviennent les miens : on retire le lien de l'adresse
    depuisLien = false;
    history.replaceState(null, "", location.pathname + location.search);
    $("#partage").hidden = true;
  }
  recalculer();
}

// ---------- Éditeur de critères ----------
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
  const vals = DATA.map(d => d[metricId]).filter(v => typeof v === "number").sort((a, b) => a - b);
  return vals.length ? vals[Math.floor(vals.length / 2)] : 0;
}

function dessinerCriteres() {
  const boite = $("#criteres");
  const ouverts = new Set([...boite.querySelectorAll(".critere-form:not([hidden])")].map(f => f.closest(".critere").dataset.id));
  boite.replaceChildren();
  if (!criteres.length) boite.append(el("p", {class: "aide", text: "Aucun critère : toutes les communes sont éligibles. Ajoutez-en un ci-dessous ou chargez un jeu prédéfini."}));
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
      `${METRIC[c.metric].label}${c.param != null && METRIC[c.metric].param ? ` (${c.param} m²)` : ""} : ${describeRule(c)}` +
      (c.scope !== "all" ? ` · ${SCOPES[c.scope].toLowerCase()}` : "");
    const t = n.querySelector(".critere-type");
    t.textContent = c.required ? "éliminatoire" : `bonus · poids ${c.weight}`;
    t.className = "critere-type " + (c.required ? "elim" : "bonus");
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
  };
  remplir();

  let minuteur;
  form.addEventListener("input", e => {
    const name = e.target.name;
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

function majComptes() {
  for (const n of document.querySelectorAll("#criteres .critere")) {
    const s = eval_.stats[n.dataset.id];
    n.querySelector(".critere-compte").textContent = s
      ? `${s.ok} ok · ${s.limite + s.inconnu} à vérifier · ${s.ko} non tenus` : "";
  }
  const st = $("#stats"), parZone = {};
  for (const d of DATA) {
    const r = eval_.results.get(d.c);
    if (!r) continue;
    (parZone[d.z] ??= {eligible: 0, limite: 0, exclue: 0})[r.status]++;
  }
  st.replaceChildren(...Object.entries(parZone).map(([z, v]) =>
    el("span", {text: `${z} : ${v.eligible} éligibles · ${v.limite} à vérifier · ${v.exclue} exclues`})));
}

// ---------- Liste des communes ----------
const sansAccent = s => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function correspond(d) {
  const r = eval_.results.get(d.c);
  if (filtre.z && d.z !== filtre.z) return false;
  if (filtre.s === "ok" ? r.status === "exclue" : (filtre.s && r.status !== filtre.s)) return false;
  if (filtre.m && String(d.m) !== filtre.m) return false;
  if (filtre.a) {
    const a = avis[d.c];
    if (filtre.a === "avec") { if (!a || !a.commentaire) return false; }
    else if (!a || String(a.note) !== filtre.a) return false;
  }
  const q = sansAccent($("#q").value.trim());
  return !q || d._q.includes(q);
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

const marqueAvis = a => (a ? (a.note ? NOTES[a.note].split(" ")[0] : "") + (a.commentaire ? " 💬" : "") : "");

function ligne(d) {
  const r = eval_.results.get(d.c);
  const det = el("details", {class: "commune", id: "c-" + d.c});
  const puces = el("span", {class: "puces"});
  for (const x of r.res) {
    puces.append(el("span", {class: "puce l-" + x.l, title: `${x.c.label} : ${describeRule(x.c)}`,
      text: `${x.c.label} ${x.v == null ? "?" : formatValue(x.c, x.v)}`}));
  }
  const statutTxt = {eligible: "éligible", limite: "à vérifier", exclue: "exclue"}[r.status];
  det.append(el("summary", {},
    el("span", {class: "nom", text: d.n}),
    el("span", {class: "dep", text: `${DEPN[d.d]}${d.pop ? " · " + d.pop.toLocaleString("fr-FR") + " hab." : ""} · ${d.alt} m${d.m ? " · montagne" : d.zm ? " · zone de montagne (vallée)" : ""}`}),
    el("span", {class: "statut s-" + r.status, text: statutTxt}),
    el("span", {class: "score", text: `score ${r.score.toLocaleString("fr-FR")}`}),
    puces, el("span", {class: "marque", text: marqueAvis(avis[d.c])})));
  det.addEventListener("toggle", () => { if (det.open && !det._rempli) remplir(det, d); });
  return det;
}

function remplir(det, d) {
  det._rempli = true;
  const r = eval_.results.get(d.c);
  const corps = el("div", {class: "corps"});
  const ul = el("ul");
  for (const x of r.res) {
    const m = METRIC[x.c.metric];
    const ctx = x.v != null && m.ctx ? m.ctx(d) : "";
    ul.append(el("li", {}, el("b", {text: `${SYM[x.l]} ${x.c.label}`}),
      ` ${formatValue(x.c, x.v)}${ctx ? ` (${ctx})` : ""} — ${describeRule(x.c)}${x.c.required ? "" : " (bonus)"}`));
  }
  if (!r.res.length) ul.append(el("li", {text: "Aucun critère ne s'applique à cette commune."}));
  corps.append(ul);
  if (d.notes) for (const t of d.notes) corps.append(el("p", {class: "notes-commune", text: "⚠ " + t}));

  const utilises = new Set(r.res.map(x => x.c.metric));
  const table = el("table");
  for (const m of METRICS) {
    if (utilises.has(m.id) || m.param) continue;
    const v = d[m.id];
    if (typeof v !== "number") continue;
    table.append(el("tr", {}, el("td", {text: m.label}), el("td", {text: m.fmt(v) + (m.ctx && m.ctx(d) ? ` (${m.ctx(d)})` : "")})));
  }
  corps.append(el("details", {class: "donnees"}, el("summary", {text: "Autres données de la commune"}), table));

  const enc = encodeURIComponent;
  corps.append(el("div", {class: "liens"},
    el("a", {href: `https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lon}#map=13/${d.lat}/${d.lon}`, target: "_blank", rel: "noopener", text: "Carte"}),
    el("a", {href: `https://fr.wikipedia.org/wiki/Special:Search?search=${enc(d.n + " commune " + DEPN[d.d])}`, target: "_blank", rel: "noopener", text: "Wikipédia"})));

  const boite = el("div", {class: "avis"});
  const notes = el("div", {class: "notes", role: "group", "aria-label": "Ma note"});
  for (const n of [1, 2, 3, 4]) notes.append(el("button", {type: "button", class: "note", "data-note": n, "aria-pressed": "false", text: NOTES[n]}));
  const ta = el("textarea", {class: "commentaire", maxlength: "5000", placeholder: "Votre commentaire (enregistré dans ce navigateur)…"});
  const etat = el("div", {class: "etat", "aria-live": "polite"});
  boite.append(notes, ta, etat);
  corps.append(boite);
  det.append(corps);

  const a = avis[d.c];
  let note = a ? a.note : null;
  ta.value = a ? a.commentaire || "" : "";
  const peindre = () => { for (const b of notes.children) { const on = +b.dataset.note === note; b.classList.toggle("choisie", on); b.setAttribute("aria-pressed", String(on)); } };
  peindre();
  const enregistrer = () => {
    const commentaire = ta.value.trim();
    if (note == null && !commentaire) delete avis[d.c];
    else avis[d.c] = {note, commentaire, maj: new Date().toISOString(), nom: d.n};
    ecrireJSON(CLE_AVIS, avis);
    det.querySelector(".marque").textContent = marqueAvis(avis[d.c]);
    etat.textContent = "Enregistré ✓";
    clearTimeout(etat._t); etat._t = setTimeout(() => (etat.textContent = ""), 2000);
    dessinerCartes();
  };
  for (const b of notes.children) b.addEventListener("click", () => { const n = +b.dataset.note; note = note === n ? null : n; peindre(); enregistrer(); });
  let minuteur;
  ta.addEventListener("input", () => { clearTimeout(minuteur); minuteur = setTimeout(enregistrer, 600); });
  ta.addEventListener("blur", () => { clearTimeout(minuteur); enregistrer(); });
}

function rendre(remettre = true) {
  if (remettre) montrees = PAGE;
  courant = trier(DATA.filter(correspond));
  $("#liste").replaceChildren(...courant.slice(0, montrees).map(ligne));
  $("#plus").hidden = courant.length <= montrees;
  $("#plus").textContent = `Afficher plus (${courant.length - montrees} restantes)`;
  $("#nb").textContent = `${courant.length} commune${courant.length > 1 ? "s" : ""}`;
  dessinerCartes();
}

function recalculer() {
  eval_ = evaluateAll(DATA, criteres);
  majComptes();
  rendre();
}

// ---------- Cartes ----------
const BOITES = {
  "geo-ouest": {zones: ["Bretagne", "Vendée"], lon: [-5.2, -0.9], lat: [46.2, 48.95], w: 600, h: 420},
  "geo-isere": {zones: ["Isère"], lon: [4.7, 6.4], lat: [44.65, 45.9], w: 400, h: 420},
};
const SVG = "http://www.w3.org/2000/svg";
function dessinerCartes() {
  const visibles = new Set(courant.map(d => d.c));
  for (const [id, b] of Object.entries(BOITES)) {
    const svg = document.getElementById(id);
    const kx = Math.cos((b.lat[0] + b.lat[1]) / 2 * Math.PI / 180);
    const sx = (b.lon[1] - b.lon[0]) * kx, sy = b.lat[1] - b.lat[0];
    const s = Math.min(b.w / sx, b.h / sy);
    const ox = (b.w - sx * s) / 2, oy = (b.h - sy * s) / 2;
    const frag = document.createDocumentFragment(), dessus = [];
    for (const d of DATA) {
      if (!b.zones.includes(d.z)) continue;
      const x = ox + (d.lon - b.lon[0]) * kx * s, y = oy + (b.lat[1] - d.lat) * s;
      const vis = visibles.has(d.c), a = avis[d.c], st = eval_.results.get(d.c).status;
      const c = document.createElementNS(SVG, "circle");
      c.setAttribute("cx", x.toFixed(1)); c.setAttribute("cy", y.toFixed(1));
      c.setAttribute("r", vis ? 3.2 : 2);
      c.setAttribute("fill", !vis ? "#cbd5e1" : st === "eligible" ? "#15803d" : st === "limite" ? "#d97706" : "#ef4444");
      c.setAttribute("opacity", vis ? 0.9 : 0.6);
      const t = document.createElementNS(SVG, "title");
      t.textContent = d.n + (a && a.note ? " — " + NOTES[a.note] : "");
      c.append(t);
      c.addEventListener("click", () => ouvrir(d));
      if (vis) dessus.push(c); else frag.append(c);
      if (a && a.note && a.note <= 2) {
        const m = document.createElementNS(SVG, "text");
        m.setAttribute("x", (x + 4).toFixed(1)); m.setAttribute("y", (y - 3).toFixed(1));
        m.setAttribute("font-size", "11"); m.textContent = a.note === 1 ? "❤️" : "🔍";
        dessus.push(m);
      }
    }
    for (const c of dessus) frag.append(c);
    svg.replaceChildren(frag);
  }
}
function ouvrir(d) {
  let det = document.getElementById("c-" + d.c);
  if (!det) { det = ligne(d); $("#liste").prepend(det); }
  det.open = true;
  det.scrollIntoView({behavior: "smooth", block: "start"});
}

// ---------- Notes : export / import ----------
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
    const codes = new Set(DATA.map(d => d.c));
    let n = 0;
    for (const [code, a] of Object.entries(src)) {
      if (!codes.has(code) || !a || typeof a !== "object") continue;
      const note = [1, 2, 3, 4].includes(a.note) ? a.note : null;
      const commentaire = typeof a.commentaire === "string" ? a.commentaire.slice(0, 5000) : "";
      const maj = typeof a.maj === "string" ? a.maj : new Date().toISOString();
      if (note == null && !commentaire) continue;
      if (avis[code] && avis[code].maj > maj) continue;  // la note locale la plus récente gagne
      avis[code] = {note, commentaire, maj, nom: DATA.find(d => d.c === code).n};
      n++;
    }
    ecrireJSON(CLE_AVIS, avis);
    etat.textContent = `${n} note(s) importée(s).`;
    rendre(false);
  } catch (e) {
    etat.textContent = "Import impossible : " + e.message;
  }
}

// ---------- Démarrage ----------
async function demarrer() {
  const r = await fetch("data/communes.json");
  if (!r.ok) throw new Error("HTTP " + r.status);
  const j = await r.json();
  DATA = j.communes;
  for (const d of DATA) d._q = sansAccent(d.n + " " + d.c);
  $("#nb-total").textContent = DATA.length.toLocaleString("fr-FR");

  criteres = chargerCriteres();
  $("#partage").hidden = !depuisLien;
  $("#revenir").addEventListener("click", () => {
    history.replaceState(null, "", location.pathname + location.search);
    depuisLien = false;
    $("#partage").hidden = true;
    const stockes = lireJSON(CLE_CRITERES, null);
    criteres = stockes ? sanitizeCriteria(stockes) : PRESETS.origine.criteria();
    dessinerCriteres(); recalculer();
  });

  for (const [k, p] of Object.entries(PRESETS)) $("#preset").append(el("option", {value: k, text: p.label}));
  $("#appliquer-preset").addEventListener("click", () => {
    if (criteres.length && !confirm("Remplacer vos critères actuels par ce jeu prédéfini ?")) return;
    criteres = PRESETS[$("#preset").value].criteria();
    dessinerCriteres(); criteresModifies();
  });
  $("#copier-lien").addEventListener("click", async () => {
    const url = location.origin + location.pathname + "#criteres=" + encodeCriteria(criteres);
    const b = $("#copier-lien");
    try { await navigator.clipboard.writeText(url); b.textContent = "✓ Lien copié"; }
    catch { prompt("Copiez ce lien :", url); }
    setTimeout(() => (b.textContent = "🔗 Copier le lien"), 2000);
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

  for (const g of document.querySelectorAll(".groupe")) {
    const cle = g.dataset.g;
    const maj = () => { for (const b of g.querySelectorAll("button")) b.classList.toggle("actif", b.dataset.v === filtre[cle]); };
    for (const b of g.querySelectorAll("button")) b.addEventListener("click", () => { filtre[cle] = b.dataset.v; maj(); rendre(); });
    maj();
  }
  let tq; $("#q").addEventListener("input", () => { clearTimeout(tq); tq = setTimeout(() => rendre(), 200); });
  $("#tri").addEventListener("change", () => rendre());
  $("#plus").addEventListener("click", () => { montrees += PAGE; rendre(false); });
  $("#exporter-avis").addEventListener("click", exporterAvis);
  $("#importer-avis").addEventListener("change", e => { if (e.target.files[0]) importerAvis(e.target.files[0]); e.target.value = ""; });

  eval_ = evaluateAll(DATA, criteres);
  dessinerCriteres();
  rendre();
}

demarrer().catch(e => {
  $("#liste").replaceChildren(el("p", {class: "chargement", text: "Impossible de charger les données (" + e.message + "). La page doit être servie par HTTP, pas ouverte comme fichier."}));
});
