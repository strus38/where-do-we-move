// Carte plein écran (MapLibre GL JS, fond OpenFreeMap). Ne connaît ni les critères ni le DOM de l'interface :
// app.js lui passe l'état de chaque commune (statut, score, visibilité) et reçoit survols et clics.

const STYLE = "https://tiles.openfreemap.org/styles/dark";
export const VUES = {
  "": [[-5.3, 44.6], [6.7, 49.0]],
  "Bretagne": [[-5.15, 47.25], [-1.0, 48.92]],
  "Vendée": [[-2.6, 46.25], [-0.5, 47.1]],
  "Isère": [[4.72, 44.68], [6.38, 45.9]],
  "Drôme-Ardèche": [[4.2, 44.62], [5.48, 45.52]],
};
// Écran étroit en portrait : tout montrer rendrait les communes minuscules (la largeur Bretagne-Isère limite le zoom).
// « Tout » y cadre l'ouest (Bretagne et Vendée) ; l'Isère et Drôme-Ardèche restent à un appui.
const OUEST = [[-5.15, 46.25], [-0.5, 48.92]];
const ETROIT = () => matchMedia("(max-width: 760px) and (orientation: portrait)").matches;

const ST = ["feature-state", "st"];
const PC = ["coalesce", ["feature-state", "pc"], 0];
const COULEUR = ["case",
  ["==", ST, "eligible"], ["interpolate", ["linear"], PC, 0, "#0f766e", 0.5, "#22c55e", 0.85, "#a3e635", 0.92, "#facc15"],
  ["==", ST, "limite"], "#ea580c",
  "#b91c1c"];
const opacite = ([sel, vis, exclue, limite, autre]) => ["case",
  ["boolean", ["feature-state", "sel"], false], sel,
  ["boolean", ["feature-state", "hov"], false], sel,
  ["!", ["boolean", ["feature-state", "vis"], true]], vis,
  ["==", ST, "exclue"], exclue,
  ["==", ST, "limite"], limite,
  autre];
// Vue d'ensemble : aplats bien colorés. En zoomant, les aplats pâlissent pour laisser lire routes, hameaux et
// noms de lieux ; la couleur passe alors au contour de chaque commune (voir communes-trait).
const OPACITE = ["interpolate", ["linear"], ["zoom"],
  9, opacite([0.85, 0.05, 0.28, 0.5, 0.62]),
  12.5, opacite([0.22, 0.02, 0.08, 0.14, 0.18])];
const TRAIT_COULEUR = ["step", ["zoom"], "#e2e8f0", 10.5, COULEUR];
const NOTE_COULEUR = ["match", ["get", "note"], 1, "#f472b6", 2, "#38bdf8", 3, "#94a3b8", "#475569"];

// Rendu WebGL sans carte graphique (pilote logiciel) : chaque image est calculée par le processeur.
function renduLogiciel() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2") || document.createElement("canvas").getContext("webgl");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const nom = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "";
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|Basic Render|llvmpipe|softpipe|Software/i.test(nom);
  } catch { return false; }
}

export async function creerCarte({conteneur, contours, padding, surSurvol, surClic, reduit}) {
  const ml = window.maplibregl;
  if (!ml) throw new Error("la bibliothèque de carte n'a pas pu être chargée");
  // Sans carte graphique : une image par pixel d'écran (pas 1,25 ou 2 par pixel), pas d'animation continue,
  // et la page retire ses effets de flou au-dessus de la carte (classe rendu-lent, voir style.css).
  const lent = renduLogiciel();
  if (lent) document.documentElement.classList.add("rendu-lent");
  const map = new ml.Map({
    container: conteneur, style: STYLE, bounds: [[-12, 41], [12, 52]],
    attributionControl: {compact: true}, dragRotate: false, pitchWithRotate: false,
    minZoom: 4, maxZoom: 14, renderWorldCopies: false, fadeDuration: lent ? 0 : 300,
    ...(lent ? {pixelRatio: 1} : {}),
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new ml.NavigationControl({showCompass: false}), "bottom-right");

  await new Promise((ok, ko) => {
    const t = setTimeout(() => ko(new Error("le fond de carte ne répond pas")), 20000);
    map.once("load", () => { clearTimeout(t); ok(); });
  });

  const avant = map.getStyle().layers.find(l => l.type === "symbol")?.id;
  // Noms de lieux et de routes du fond de carte : texte clair cerné de sombre, lisible sur toutes les couleurs
  for (const l of map.getStyle().layers) {
    if (l.type !== "symbol" || !l.layout?.["text-field"]) continue;
    map.setPaintProperty(l.id, "text-color", "#f1f5f9");
    map.setPaintProperty(l.id, "text-halo-color", "rgba(11, 16, 32, 0.9)");
    map.setPaintProperty(l.id, "text-halo-width", 1.6);
  }
  // Routes et voies ferrées du fond sombre, trop discrètes une fois les aplats pâlis : éclaircies, mais seulement
  // en vue rapprochée (la vue d'ensemble reste sobre)
  const ROUTES = [[/^highway_(path|minor)$/, "#5b6578"], [/^highway_major_inner$/, "#9aa5b8"], [/^railway$/, "#6b7280"]];
  for (const l of map.getStyle().layers) {
    const c = l.type === "line" && ROUTES.find(([re]) => re.test(l.id));
    if (!c) continue;
    map.setPaintProperty(l.id, "line-color", c[1]);
    map.setPaintProperty(l.id, "line-opacity", ["interpolate", ["linear"], ["zoom"], 9, 0.25, 11.5, 1]);
  }
  // maxzoom 10 : les contours sont arrondis à ~80 m, des tuiles plus fines n'apportent rien. Au-delà, MapLibre
  // agrandit les tuiles du niveau 10 au lieu de tout redécouper (et de réappliquer l'état des 2 390 communes)
  // à chaque niveau de zoom : le zoom reste fluide.
  map.addSource("communes", {type: "geojson", data: contours.communes, promoteId: "c", maxzoom: 10});
  map.addSource("deps", {type: "geojson", data: contours.deps, maxzoom: 10});
  // Survol et commune choisie : petites sources à part, remplies avec les seuls contours concernés. Changer le
  // filtre d'une couche de la source « communes » ferait redécouper toutes ses tuiles à chaque commune survolée.
  const vide = {type: "FeatureCollection", features: []};
  const PAR_C = new Map(contours.communes.features.map(f => [f.properties.c, f]));
  const formes = codes => ({type: "FeatureCollection", features: codes.map(c => PAR_C.get(c)).filter(Boolean)});
  map.addSource("survol", {type: "geojson", data: vide, maxzoom: 10});
  map.addSource("choix", {type: "geojson", data: vide, maxzoom: 10});
  map.addSource("avis", {type: "geojson", data: {type: "FeatureCollection", features: []}});
  map.addLayer({id: "communes-fond", type: "fill", source: "communes",
    paint: {"fill-color": COULEUR, "fill-opacity": OPACITE, "fill-opacity-transition": {duration: 400}}}, avant);
  map.addLayer({id: "communes-trait", type: "line", source: "communes",
    paint: {"line-color": TRAIT_COULEUR, "line-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.05, 10, 0.25,
      11, ["case", ["boolean", ["feature-state", "vis"], true], 0.7, 0.1], 13, ["case", ["boolean", ["feature-state", "vis"], true], 0.9, 0.15]],
      "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 10.5, 0.6, 11, 1.8, 14, 3]}}, avant);
  map.addLayer({id: "deps-trait", type: "line", source: "deps",
    paint: {"line-color": "#cbd5e1", "line-opacity": 0.55, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.8, 10, 2]}}, avant);
  // Survol (carte ou liste) : contour blanc des seules communes survolées
  map.addLayer({id: "communes-halo", type: "line", source: "survol",
    paint: {"line-color": "#ffffff", "line-opacity": 0.9, "line-width": 2.5}});
  // Commune choisie : halo doré
  map.addLayer({id: "communes-glow", type: "line", source: "choix",
    paint: {"line-color": "#fde68a", "line-width": 6, "line-blur": 3, "line-opacity": 0.9}});
  map.addLayer({id: "communes-sel", type: "line", source: "choix",
    paint: {"line-color": "#fffbeb", "line-width": 2}});
  map.addLayer({id: "avis-points", type: "circle", source: "avis",
    paint: {"circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 4, 11, 8], "circle-color": NOTE_COULEUR,
      "circle-stroke-color": "#0b1020", "circle-stroke-width": 1.5}});

  let survol = null, selection = null;
  const survoles = new Set();
  const etat = (code, s) => {
    if (!code) return;
    map.setFeatureState({source: "communes", id: code}, s);
    if ("hov" in s && s.hov !== survoles.has(code)) {
      if (s.hov) survoles.add(code); else survoles.delete(code);
      map.getSource("survol").setData(formes([...survoles]));
    }
  };
  // Suivi de la souris : une seule recherche de commune par image affichée (pas une par mouvement), et aucune
  // pendant un glisser ou un zoom, où l'infobulle et le contour de survol suivraient de toute façon en retard.
  let point = null, prevu = false;
  const survoler = () => {
    prevu = false;
    if (!point || map.isMoving()) return;
    const code = map.queryRenderedFeatures(point, {layers: ["communes-fond"]})[0]?.properties.c ?? null;
    if (code !== survol) { etat(survol, {hov: false}); survol = code; etat(survol, {hov: true}); }
    map.getCanvas().style.cursor = code && !attente ? "pointer" : attente ? "crosshair" : "";
    surSurvol(code, point);
  };
  const quitter = () => {
    point = null;
    if (survol) { etat(survol, {hov: false}); survol = null; }
    surSurvol(null);
  };
  map.on("mousemove", e => {
    point = e.point;
    if (!prevu) { prevu = true; requestAnimationFrame(survoler); }
  });
  map.on("movestart", quitter);
  map.on("mouseout", quitter);
  // Un clic choisit une commune, sauf quand l'utilisateur place « mon lieu » : le prochain clic donne alors le point.
  let attente = null;
  map.on("click", e => {
    if (attente) { const f = attente; attente = null; map.getCanvas().style.cursor = ""; f(e.lngLat); return; }
    const code = map.queryRenderedFeatures(e.point, {layers: ["communes-fond"]})[0]?.properties.c;
    if (code) surClic(code);
  });

  // Relief 3D (bouton ⛰️) : tuiles d'altitude ouvertes Mapzen Terrain Tiles (AWS Open Data, encodage terrarium).
  let relief = false;
  const basculer3D = bouton => {
    relief = !relief;
    if (relief && !map.getSource("dem")) {
      const src = {type: "raster-dem", encoding: "terrarium", tileSize: 256, maxzoom: 14,
        tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
        attribution: "Relief : Mapzen Terrain Tiles (AWS Open Data)"};
      map.addSource("dem", src);
      map.addSource("dem-ombre", {...src});
      map.addLayer({id: "ombrage", type: "hillshade", source: "dem-ombre",
        paint: {"hillshade-exaggeration": 0.45, "hillshade-shadow-color": "#000000", "hillshade-highlight-color": "#64748b"}}, "communes-fond");
    }
    if (map.getLayer("ombrage")) map.setLayoutProperty("ombrage", "visibility", relief ? "visible" : "none");
    map.setTerrain(relief ? {source: "dem", exaggeration: 1.5} : null);
    if (relief) { map.dragRotate.enable(); map.touchZoomRotate.enableRotation(); map.touchPitch.enable(); }
    else { map.dragRotate.disable(); map.touchZoomRotate.disableRotation(); }
    map.easeTo({pitch: relief ? 62 : 0, bearing: relief ? -15 : 0, duration: reduit ? 0 : 1400});
    bouton.classList.toggle("actif", relief);
    bouton.setAttribute("aria-pressed", String(relief));
  };
  map.addControl({
    onAdd() {
      const div = document.createElement("div");
      div.className = "maplibregl-ctrl maplibregl-ctrl-group";
      const b = document.createElement("button");
      b.type = "button"; b.className = "bouton-3d"; b.textContent = "3D";
      b.title = "Relief en 3D (glisser avec le bouton droit ou deux doigts pour tourner)";
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => basculer3D(b));
      div.append(b);
      return div;
    },
    onRemove() {},
  }, "bottom-right");
  let marqueur = null;

  // Halo de la commune choisie qui « respire » (sauf si l'utilisateur préfère moins d'animations).
  // Mis en pause pendant les déplacements de la carte : chaque changement redessine toute la carte.
  let t0 = performance.now();
  let derniere = 0;
  const respirer = t => {
    // ~20 images/s suffisent pour une respiration lente ; rien tant qu'aucune commune n'est choisie
    if (selection && t - derniere > 50 && !map.isMoving()) {
      derniere = t;
      const k = (Math.sin((t - t0) / 450) + 1) / 2;
      map.setPaintProperty("communes-glow", "line-width", 4 + 6 * k);
    }
    requestAnimationFrame(respirer);
  };
  if (!reduit && !lent) requestAnimationFrame(respirer);

  const pad = () => (typeof padding === "function" ? padding() : padding || 40);
  const api = {
    map,
    maj(etats) { for (const [code, s] of etats) etat(code, s); },
    choisir(code) {
      etat(selection, {sel: false});
      selection = code;
      etat(selection, {sel: true});
      map.getSource("choix").setData(formes(code ? [code] : []));
    },
    allerA(zone) {
      map.fitBounds(VUES[zone] && zone ? VUES[zone] : ETROIT() ? OUEST : VUES[""], {padding: pad(), duration: reduit ? 0 : 2200, essential: true});
    },
    voler(d) {
      map.flyTo({center: [d.lon, d.lat], zoom: Math.max(map.getZoom(), 10.2), padding: pad(),
        duration: reduit ? 0 : 1800, curve: 1.6, essential: true});
    },
    avis(points) {
      map.getSource("avis").setData({type: "FeatureCollection", features: points.map(([d, note]) => ({
        type: "Feature", properties: {note}, geometry: {type: "Point", coordinates: [d.lon, d.lat]}}))});
    },
    redimensionner() { map.resize(); },
    attendreClic(f) { attente = f; map.getCanvas().style.cursor = f ? "crosshair" : ""; },
    marquerLieu(lieu) {
      marqueur?.remove(); marqueur = null;
      if (!lieu) return;
      const e = document.createElement("div");
      e.className = "marqueur-lieu"; e.textContent = "📍"; e.title = lieu.nom || "Mon lieu";
      marqueur = new ml.Marker({element: e, anchor: "bottom"}).setLngLat([lieu.lon, lieu.lat]).addTo(map);
    },
  };
  return api;
}
