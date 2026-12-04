// Comparateur (jusqu'à 4 communes côte à côte) et duel à deux (badges échangés par lien).
import {$, el, nombre, lireJSON, ecrireJSON, BADGES, DEPN, STATUT, photoDe, figurePhoto} from "./dom.js";
import {METRIC, formatValue, valueOf} from "./engine.js";

const CLE_PANIER = "communes:comparer:v1";
const CLE_DUEL = "communes:duel:v1";
const MAX = 4;
const EN_PLUS = ["prix_m2", "pap", "acces_min", "s_hopital", "s_ecole", "s_supermarche", "fibre", "tf_taux", "cambriolages",
  "catnat_inond", "j25", "ens_ete", "pop", "alt"];

const brut = lireJSON(CLE_PANIER, []);
let panier = (Array.isArray(brut) ? brut : []).filter(c => typeof c === "string" && /^\d{5}$/.test(c)).slice(0, MAX);

function dialogue(id, titre, classe = "large") {
  let d = document.getElementById(id);
  if (d) return d;
  d = el("dialog", {id, class: classe, "aria-labelledby": "titre-" + id},
    el("div", {class: "dialog-tete"}, el("h2", {id: "titre-" + id, text: titre}),
      el("button", {type: "button", class: "fermer", "aria-label": "Fermer", text: "✕"})),
    el("div", {id: id + "-corps"}));
  d.querySelector(".fermer").addEventListener("click", () => d.close());
  d.addEventListener("click", e => { if (e.target === d) d.close(); });
  document.body.append(d);
  return d;
}

// ---------- Comparateur ----------
export function majPanier(api) {
  panier = panier.filter(c => api.PAR_CODE.has(c));
  const b = $("#ouvrir-comparer");
  if (b) { b.hidden = !panier.length; b.querySelector("b").textContent = panier.length; }
}

export function basculerComparaison(api, d) {
  if (panier.includes(d.c)) panier = panier.filter(c => c !== d.c);
  else {
    if (panier.length >= MAX) { api.toast("⚖️ Comparateur plein", `${MAX} communes au plus : retirez-en une d'abord.`); return; }
    panier.push(d.c);
    api.toast("⚖️ Ajoutée au comparateur", panier.length > 1 ? `${panier.length} communes : ouvrez ⚖️ Comparer en bas.` : "Ajoutez-en une autre pour comparer.");
  }
  ecrireJSON(CLE_PANIER, panier);
  majPanier(api);
}
basculerComparaison.contient = c => panier.includes(c);

export function ouvrirComparaison(api) {
  const dlg = dialogue("comparer", "⚖️ Comparer");
  const corps = $("#comparer-corps");
  const ds = panier.map(c => api.PAR_CODE.get(c)).filter(Boolean);
  if (!ds.length) { corps.replaceChildren(el("p", {class: "aide", text: "Ajoutez des communes depuis leur fiche (bouton ⚖️ Comparer)."})); dlg.showModal(); return; }

  // Lignes : vos règles, puis quelques repères
  const lignes = api.criteres.map(c => ({lib: c.label, c, m: METRIC[c.metric], val: d => valueOf(c, d)}));
  const vus = new Set(api.criteres.map(c => c.metric));
  for (const id of EN_PLUS) if (!vus.has(id) && METRIC[id]) lignes.push({lib: METRIC[id].label, m: METRIC[id], val: d => (typeof d[id] === "number" ? d[id] : null)});

  const tete = el("tr", {}, el("th"), ds.map(d => {
    const r = api.resultat(d.c);
    const ph = el("div", {class: "photo mini sans-photo", text: "📷"});
    photoDe(d.c).then(p => ph.isConnected && p && ph.replaceWith(figurePhoto(p, d.n, "photo mini")));
    const voir = el("button", {type: "button", class: "lien", text: d.n});
    voir.addEventListener("click", () => { dlg.close(); api.ouvrirFiche(d, true, {texte: "← Comparaison", action: () => dlg.showModal()}); });
    const retirer = el("button", {type: "button", class: "retirer", "aria-label": "Retirer " + d.n, text: "✕"});
    retirer.addEventListener("click", () => { basculerComparaison(api, d); ouvrirComparaison(api); });
    const note = api.avis(d.c)?.note;
    return el("th", {}, ph, voir, retirer,
      el("small", {class: "s-" + r.status, text: `${STATUT[r.status]} · ${Math.round(r.score)}/100${note ? " · " + BADGES[note][0] : ""}`}),
      el("small", {text: DEPN[d.d]}));
  }));
  const corpsTable = lignes.map(l => {
    const vals = ds.map(d => l.val(d));
    const nums = vals.filter(v => v != null);
    const meilleur = nums.length > 1 && new Set(nums).size > 1 ? (l.c?.op ?? l.m.op) === "ge" ? Math.max(...nums) : Math.min(...nums) : null;
    return el("tr", {}, el("th", {text: l.lib, title: l.m.desc || ""}), vals.map(v =>
      el("td", {class: v != null && v === meilleur ? "meilleur" : null,
        text: v == null ? "–" : l.c ? formatValue(l.c, v) : l.m.fmt ? l.m.fmt(v) : String(v)})));
  });
  corps.replaceChildren(
    el("p", {class: "aide", text: "En vert, la meilleure valeur de chaque ligne (dans le sens de la règle). Vos règles d'abord, puis quelques repères."}),
    el("div", {class: "defile"}, el("table", {class: "table-comparer"}, el("thead", {}, tete), el("tbody", {}, corpsTable))));
  if (!dlg.open) dlg.showModal();
}

// ---------- Duel à deux ----------
const b64 = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deb64 = s => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));

function encoderBadges(nom, avis) {
  const notes = Object.entries(avis).filter(([, a]) => a.note).map(([c, a]) => c + a.note).join("");
  return b64(JSON.stringify({n: nom.slice(0, 30), b: notes}));
}

function decoderBadges(s) {
  try {
    const j = JSON.parse(deb64(s));
    const notes = {};
    for (const m of String(j.b || "").matchAll(/(\d{5})([1-4])/g)) notes[m[1]] = +m[2];
    return {nom: typeof j.n === "string" && j.n.trim() ? j.n.slice(0, 30) : "Votre partenaire", notes};
  } catch { return null; }
}

// Lien #duel=… ouvert : on garde les badges reçus (ils ne remplacent pas les vôtres).
export function duelDepuisLien(api) {
  const m = location.hash.match(/[#&]duel=([\w-]+)/);
  if (!m) return false;
  const recu = decoderBadges(m[1]);
  history.replaceState(history.state, "", location.pathname + location.search);
  if (!recu) { api.toast("👫 Lien de duel illisible"); return false; }
  recu.notes = Object.fromEntries(Object.entries(recu.notes).filter(([c]) => api.PAR_CODE.has(c)));
  ecrireJSON(CLE_DUEL, {...recu, recu: new Date().toISOString()});
  ouvrirDuel(api);
  return true;
}

export function ouvrirDuel(api) {
  const dlg = dialogue("duel", "👫 Duel à deux");
  const corps = $("#duel-corps");
  const autre = lireJSON(CLE_DUEL, null);
  const mesNotes = Object.fromEntries(Object.entries(api.tousAvis()).filter(([c, a]) => a.note && api.PAR_CODE.has(c)).map(([c, a]) => [c, a.note]));

  const nomIn = el("input", {placeholder: "Votre prénom (facultatif)", maxlength: "30", "aria-label": "Votre prénom"});
  nomIn.value = lireJSON("communes:prenom:v1", "") || "";
  const envoyer = el("button", {type: "button", class: "primaire", text: "🔗 Copier mon lien de duel"});
  envoyer.addEventListener("click", async () => {
    ecrireJSON("communes:prenom:v1", nomIn.value.trim());
    const url = location.origin + location.pathname + "#duel=" + encoderBadges(nomIn.value.trim(), api.tousAvis());
    try { await navigator.clipboard.writeText(url); api.toast("🔗 Lien copié", "Envoyez-le : il contient vos badges, pas vos commentaires."); }
    catch { prompt("Copiez ce lien :", url); }
  });
  const intro = el("div", {class: "duel-envoi"},
    el("p", {class: "aide", text: `Chacun donne ses badges de son côté, puis envoie son lien à l'autre. Vous avez ${Object.keys(mesNotes).length} badge(s). Le lien contient vos badges, pas vos commentaires.`}),
    el("div", {class: "actions"}, nomIn, envoyer));

  if (!autre || !Object.keys(autre.notes || {}).length) {
    corps.replaceChildren(intro, el("p", {class: "aide", text: "Pas encore de badges reçus : ouvrez le lien de duel de votre partenaire dans ce navigateur."}));
    if (!dlg.open) dlg.showModal();
    return;
  }
  const lui = autre.notes;
  const communs = Object.keys(lui).filter(c => mesNotes[c]);
  const proche = (a, b) => a === b || (a <= 2 && b <= 2);
  const accord = communs.filter(c => proche(mesNotes[c], lui[c])).length;
  const groupes = [
    ["💞 Coups de cœur communs", c => mesNotes[c] === 1 && lui[c] === 1],
    ["🤝 À creuser ensemble", c => mesNotes[c] <= 2 && lui[c] <= 2 && !(mesNotes[c] === 1 && lui[c] === 1)],
    ["⚡ À discuter (l'un aime, l'autre non)", c => (mesNotes[c] <= 2 && lui[c] >= 3) || (mesNotes[c] >= 3 && lui[c] <= 2)],
    [`👀 Coups de cœur reçus que vous n'avez pas encore notés`, c => lui[c] === 1 && !mesNotes[c]],
  ];
  const codes = new Set([...Object.keys(lui), ...Object.keys(mesNotes)]);
  const sections = groupes.map(([titre, f]) => {
    const liste = [...codes].filter(f).map(c => api.PAR_CODE.get(c)).sort((a, b) => a.n.localeCompare(b.n, "fr"));
    return el("section", {class: "collection-groupe"},
      el("h3", {text: `${titre} (${liste.length})`}),
      el("ul", {class: "collection-liste"}, liste.length ? liste.map(d => {
        const b = el("button", {type: "button", text: `${d.n} `},
          el("small", {text: `vous ${mesNotes[d.c] ? BADGES[mesNotes[d.c]][0] : "·"} · ${autre.nom} ${lui[d.c] ? BADGES[lui[d.c]][0] : "·"}`}));
        b.addEventListener("click", () => { dlg.close(); api.ouvrirFiche(d, true, {texte: "← Duel", action: () => dlg.showModal()}); });
        return el("li", {}, b);
      }) : el("li", {class: "vide", text: "Aucune pour l'instant."})));
  });
  const oublier = el("button", {type: "button", class: "lien", text: `Oublier les badges de ${autre.nom}`});
  oublier.addEventListener("click", () => { localStorage.removeItem(CLE_DUEL); ouvrirDuel(api); });
  corps.replaceChildren(
    el("div", {class: "compat"},
      el("b", {text: communs.length ? Math.round(100 * accord / communs.length) + " %" : "–"}),
      el("span", {text: communs.length ? `d'accord avec ${autre.nom} sur ${communs.length} commune(s) notées par vous deux` : `aucune commune notée par vous deux avec ${autre.nom}`})),
    ...sections, intro, oublier);
  if (!dlg.open) dlg.showModal();
}
