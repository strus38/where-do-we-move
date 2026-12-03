// Petits outils DOM partagés par les modules du site.
export const $ = s => document.querySelector(s);
export const el = (tag, attrs = {}, ...enfants) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else e.setAttribute(k, v);
  }
  for (const x of enfants.flat()) if (x != null && x !== false) e.append(x);
  return e;
};
export const nombre = (v, dec = 0) => v.toLocaleString("fr-FR", {maximumFractionDigits: dec});
export const lireJSON = (cle, defaut) => { try { return JSON.parse(localStorage.getItem(cle)) ?? defaut; } catch { return defaut; } };
export const ecrireJSON = (cle, v) => { try { localStorage.setItem(cle, JSON.stringify(v)); } catch { /* stockage plein ou interdit */ } };
export const REDUIT = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const MOBILE = () => matchMedia("(max-width: 760px)").matches;
export const BADGES = {1: ["❤️", "Coup de cœur"], 2: ["🔍", "À creuser"], 3: ["😐", "Bof"], 4: ["❌", "Non"]};
export const DEPN = {"22": "Côtes-d'Armor", "29": "Finistère", "35": "Ille-et-Vilaine", "56": "Morbihan", "85": "Vendée", "38": "Isère",
  "44": "Loire-Atlantique", "53": "Mayenne", "50": "Manche",
  "26": "Drôme", "07": "Ardèche", "42": "Loire", "43": "Haute-Loire", "69": "Rhône"};
export const STATUT = {eligible: "éligible", limite: "à vérifier", exclue: "exclue"};

// Fichiers chargés à la demande, gardés en mémoire.
const caches = new Map();
export function charger(url) {
  if (!caches.has(url)) caches.set(url, fetch(url).then(r => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
    .catch(e => { caches.delete(url); throw e; }));
  return caches.get(url);
}
export const photoDe = code => charger("data/photos.json").then(p => p[code] || null).catch(() => null);
export const ventesDe = code => charger(`data/ventes/${code.slice(0, 2)}.json`).then(v => v[code] || []);

// Photo Wikimedia Commons avec son crédit (auteur, licence, lien vers la page du fichier).
export function figurePhoto(p, nom, classe = "photo") {
  if (!p) return el("div", {class: classe + " sans-photo", text: "📷"});
  return el("figure", {class: classe},
    el("img", {src: p.u, alt: nom, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer"}),
    el("figcaption", {}, el("a", {href: p.p, target: "_blank", rel: "noopener", text: `© ${p.a} · ${p.l} · Wikimedia Commons`})));
}
