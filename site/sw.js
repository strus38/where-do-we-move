// Service worker : l'application s'ouvre instantanément et reste utilisable sans réseau.
//  - fichiers du site et données : réseau d'abord (toujours la dernière version en ligne), copie locale hors ligne ;
//  - bibliothèque de carte (version figée sur unpkg) : copie locale d'abord ;
//  - fond de carte, polices et photos : copie locale tout de suite, mise à jour en arrière-plan, nombre limité.
const VERSION = "v3";
const COQUILLE = "coquille-" + VERSION, TUILES = "tuiles-" + VERSION, IMAGES = "images-" + VERSION, LIBS = "libs-" + VERSION;
const A_PRECHARGER = [
  "index.html", "style.css", "manifest.webmanifest",
  "js/app.js", "js/assistant.js", "js/carte.js", "js/comparer.js", "js/decouvrir.js", "js/dom.js", "js/engine.js", "js/ventes.js",
  "data/communes.json", "data/contours.json",
  "icones/icone-192.png", "icones/icone-512.png",
];
const MAX = {[TUILES]: 1500, [IMAGES]: 300};

self.addEventListener("install", e => {
  // cache: "reload" : la copie vient du serveur, pas du cache HTTP du navigateur (qui peut être plus ancien)
  e.waitUntil(caches.open(COQUILLE).then(c => c.addAll(A_PRECHARGER.map(u => new Request(u, {cache: "reload"}))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  const gardes = new Set([COQUILLE, TUILES, IMAGES, LIBS]);
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => !gardes.has(k)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function reseauDabord(req) {
  const cache = await caches.open(COQUILLE);
  // Toutes les ouvertures de page (avec ou sans ?… ou #…) partagent une seule copie : celle de la dernière visite
  const cle = req.mode === "navigate" ? new URL("index.html", self.registration.scope).href : req;
  try {
    const rep = await fetch(req);
    if (rep.ok) cache.put(cle, rep.clone());
    return rep;
  } catch (err) {
    const copie = await cache.match(cle);
    if (copie) return copie;
    throw err;
  }
}

async function cacheDabord(req, nom) {
  const cache = await caches.open(nom);
  const copie = await cache.match(req);
  if (copie) return copie;
  const rep = await fetch(req);
  if (rep.ok || rep.type === "opaque") cache.put(req, rep.clone());
  return rep;
}

async function copiePuisMaj(req, nom, evt) {
  const cache = await caches.open(nom);
  const copie = await cache.match(req);
  const maj = fetch(req).then(async rep => {
    if (rep.ok) { await cache.put(req, rep.clone()); evt.waitUntil(elaguer(nom)); }
    return rep;
  });
  if (copie) { evt.waitUntil(maj.catch(() => {})); return copie; }
  return maj;
}

async function elaguer(nom) {  // garde les entrées les plus récentes
  const cache = await caches.open(nom), cles = await cache.keys();
  for (const k of cles.slice(0, Math.max(0, cles.length - MAX[nom]))) await cache.delete(k);
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin) e.respondWith(reseauDabord(req));
  else if (url.hostname === "unpkg.com") e.respondWith(cacheDabord(req, LIBS));
  else if (url.hostname.endsWith("openfreemap.org")) e.respondWith(copiePuisMaj(req, TUILES, e));
  else if (url.hostname.endsWith("wikimedia.org")) e.respondWith(copiePuisMaj(req, IMAGES, e));
  // autres adresses (relief 3D, liens externes) : comportement normal du navigateur
});
