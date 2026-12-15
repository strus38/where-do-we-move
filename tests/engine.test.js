import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  PRESETS, METRIC, evaluate, evaluateAll, level, closeness, sanitizeCriteria,
  encodeCriteria, decodeCriteria, newCriterion, assistantCriteria, toPlain, valueOf,
} from "../site/js/engine.js";

const DATA = JSON.parse(fs.readFileSync(new URL("../site/data/communes.json", import.meta.url), "utf8")).communes;
const byCode = Object.fromEntries(DATA.map(d => [d.c, d]));

test("les données couvrent 2 411 communes avec les champs attendus", () => {
  assert.equal(DATA.length, 2411);
  for (const d of DATA) {
    assert.match(d.c, /^\d{5}$/);
    assert.equal(typeof d.lat, "number");
    assert.ok(["Bretagne", "Vendée", "Isère", "Drôme-Ardèche"].includes(d.z));
  }
  // chaque indicateur sans paramètre existe dans au moins une commune
  for (const m of Object.values(METRIC)) if (!m.param && !m.lieu) assert.ok(DATA.some(d => typeof d[m.id] === "number"), m.id);
});

test("niveaux dans les deux sens", () => {
  const le = {op: "le", ideal: 450, ok: 600, limit: 750};
  assert.equal(level(le, 400), "ideal");
  assert.equal(level(le, 600), "ok");
  assert.equal(level(le, 700), "limite");
  assert.equal(level(le, 751), "ko");
  const ge = {op: "ge", ideal: null, ok: 10, limit: 9};
  assert.equal(level(ge, 12), "ok");
  assert.equal(level(ge, 9.5), "limite");
  assert.equal(level(ge, 8), "ko");
});

test("la note continue décroît quand la valeur s'éloigne", () => {
  const c = {op: "le", ideal: 450, ok: 600, limit: 750};
  const s = [300, 450, 500, 600, 700, 750, 850, 1000].map(v => closeness(c, v));
  for (let i = 1; i < s.length; i++) assert.ok(s[i] <= s[i - 1], `${s}`);
  assert.equal(s[0], 1);
  assert.equal(closeness(c, 2000), 0);
});

test("préréglage d'origine : résultats de référence", () => {
  const crit = PRESETS.origine.criteria();
  const {results} = evaluateAll(DATA, crit);
  const st = c => results.get(c).status;
  assert.equal(st("38548"), "eligible");   // Villard-de-Lans : ski 12 min, soleil 13 h
  assert.equal(st("29019"), "exclue");     // Brest : climat trop frais pour une piscine
  assert.equal(st("29083"), "exclue");     // Île-de-Sein : accès non calculé => éliminée
  assert.equal(st("35238"), "limite");     // Rennes : budget 125 m² au-dessus de 600 k€
  const n = s => [...results.values()].filter(r => r.status === s).length;
  assert.equal(n("eligible") + n("limite") + n("exclue"), 2411);
  assert.ok(n("eligible") > 1000 && n("eligible") < 1400, String(n("eligible")));
});

test("sans critère, tout est éligible", () => {
  const r = evaluate(byCode["29019"], []);
  assert.equal(r.status, "eligible");
  assert.equal(r.res.length, 0);
});

test("donnée manquante : à vérifier, éliminée ou ignorée selon le choix", () => {
  const brest = byCode["29019"];  // pas de données de ski en Bretagne
  const c = {...newCriterion("ski_min", 20)};
  assert.equal(evaluate(brest, [c]).status, "limite");
  assert.equal(evaluate(brest, [{...c, missing: "ko"}]).status, "exclue");
  assert.equal(evaluate(brest, [{...c, missing: "ignore"}]).res.length, 0);
  assert.equal(evaluate(brest, [{...c, required: false}]).status, "eligible");
});

test("lien partagé : aller-retour et entrées hostiles", () => {
  const crit = PRESETS.origine.criteria();
  const back = decodeCriteria(encodeCriteria(crit));
  assert.equal(back.length, crit.length);
  for (let i = 0; i < crit.length; i++) {
    const {id: _a, ...x} = crit[i], {id: _b, ...y} = back[i];
    assert.deepEqual(y, x);
  }
  assert.ok(encodeCriteria(crit).length < 1200);
  assert.equal(decodeCriteria("%%%"), null);
  const s = sanitizeCriteria([
    {metric: "inconnu", ok: 1},
    {metric: "pop", ok: "abc", label: "<img src=x onerror=alert(1)>".repeat(10), weight: 99, scope: "x", op: "?"},
    {metric: "prix_maison", param: 1e9, ok: 1},
  ]);
  assert.equal(s.length, 2);
  assert.equal(s[0].ok, 0);
  assert.equal(s[0].weight, 10);
  assert.equal(s[0].scope, "all");
  assert.equal(s[0].op, "le");
  assert.ok(s[0].label.length <= 80);
  assert.equal(s[1].param, 1000);
});

test("lien partagé piégé : noms hérités d'Object refusés", () => {
  const s = sanitizeCriteria([
    {metric: "constructor", ok: 1}, {metric: "__proto__", ok: 1}, {metric: "toString", ok: 1},
    {metric: "prix_m2", ok: 2000, scope: "constructor", missing: "toString", label: {a: 1}},
  ]);
  assert.equal(s.length, 1);
  assert.equal(s[0].scope, "all");
  assert.equal(s[0].missing, "unknown");
  assert.equal(s[0].label, METRIC.prix_m2.label);
  assert.equal(METRIC.constructor, undefined);
});

test("un seuil incohérent est ignoré", () => {
  const c = {op: "le", ideal: 450, ok: 400, limit: 300};
  assert.equal(level(c, 420), "ko");
  assert.equal(level(c, 390), "ok");
});

test("assistant : réponses → règles valides, partageables", () => {
  const c = assistantCriteria({budget: 350000, surface: 110, acces: 45, paris: true, cadre: "montagne",
    priorites: ["sante", "calme", "inconnue", "__proto__"]});
  const ids = c.map(x => x.metric);
  assert.ok(ids.includes("prix_maison") && ids.includes("acces_min") && ids.includes("s_hopital") && ids.includes("cambriolages"));
  assert.equal(c.find(x => x.metric === "prix_maison").param, 110);
  for (const x of c) assert.ok(METRIC[x.metric], x.metric);
  assert.equal(sanitizeCriteria(JSON.parse(JSON.stringify(toPlain(c)))).length, c.length);
  assert.ok(assistantCriteria({}).length >= 2);
});

test("mon lieu : distance au point choisi, point hors France refusé", () => {
  const [c] = sanitizeCriteria([{metric: "lieu_km", ok: 30, lieu: {lat: 48.11, lon: -1.68, nom: "Rennes"}}]);
  assert.ok(c.lieu && c.lieu.nom === "Rennes");
  const v = valueOf(c, {lat: 48.11, lon: -1.68 + 0.5});
  assert.ok(v > 35 && v < 40, String(v));
  assert.equal(sanitizeCriteria([{metric: "lieu_km", ok: 30, lieu: {lat: 0, lon: 0}}])[0].lieu, null);
  assert.equal(sanitizeCriteria([{metric: "prix_m2", ok: 3000, lieu: {lat: 48, lon: -1}}])[0].lieu, null);
  assert.equal(valueOf({metric: "lieu_km", lieu: null}, {lat: 48, lon: -1}), null);
});

test("revenus : niveau de vie (Insee) et revenu fiscal (DGFiP)", () => {
  const rennes = byCode["35238"];
  assert.ok(rennes.niv_vie > 15000 && rennes.niv_vie < 40000);
  assert.ok(rennes.rfr_moyen > 15000 && rennes.imposes_pct > 20 && rennes.imposes_pct < 80);
  // le revenu fiscal couvre presque toutes les communes, le niveau de vie la grande majorité
  assert.ok(DATA.filter(d => typeof d.rfr_moyen === "number").length > 2350);
  assert.ok(DATA.filter(d => typeof d.niv_vie === "number").length > 2200);
  const regle = newCriterion("niv_vie", 1_000_000);
  assert.equal(evaluate(rennes, [regle]).status, "exclue");
  assert.equal(evaluate(rennes, [newCriterion("niv_vie", 10000)]).status, "eligible");
});

test("marché : zonage ABC, recensement, indice de tension 0-100", () => {
  const rennes = byCode["35238"], quiberon = byCode["56186"];
  assert.equal(rennes.abc, 4);
  assert.ok(quiberon.rs_pct > 40 && quiberon.tension > 70);
  assert.ok(DATA.filter(d => typeof d.tension === "number").length > 2300);
  assert.ok(DATA.every(d => d.tension == null || (d.tension >= 0 && d.tension <= 100)));
  assert.ok(DATA.every(d => d.abc == null || [1, 2, 3, 4, 5].includes(d.abc)));
  assert.equal(METRIC.abc.fmt(5), "A bis (très tendu)");
  const detendu = assistantCriteria({priorites: ["marche"]}).find(c => c.metric === "tension");
  assert.ok(detendu && !detendu.required);
});

test("assistant : taille de la commune", () => {
  const ok = (taille, d) => evaluate(d, assistantCriteria({taille, budget: 5_000_000, surface: 60})).status !== "exclue";
  const rennes = byCode["35238"], sein = byCode["29083"], quiberon = byCode["56186"];
  assert.ok(ok("ville", rennes) && !ok("ville", sein));
  assert.ok(ok("village", sein) && !ok("village", rennes));
  assert.ok(ok("bourg", quiberon) && !ok("bourg", rennes) && !ok("bourg", sein));
  assert.equal(assistantCriteria({taille: "constructor"}).filter(c => c.metric === "pop").length, 0);
});

test("argiles : carte d'exposition 2026 (BRGM), part de la commune", () => {
  assert.ok(DATA.every(d => typeof d.argiles_pct === "number" && d.argiles_pct >= 0 && d.argiles_pct <= 100));
  assert.ok(DATA.every(d => d.argiles_fort_pct <= d.argiles_pct));
  assert.ok(byCode["26347"].argiles_pct > 80);   // Tain-l'Hermitage : vallée du Rhône argileuse
  assert.ok(byCode["35238"].argiles_pct < 5);    // Rennes : socle armoricain
  assert.ok(byCode["85194"].argiles_fort_pct > 5);
  const regle = assistantCriteria({priorites: ["argiles"]}).find(c => c.metric === "argiles_pct");
  assert.ok(regle && !regle.required);
});

test("Géorisques : radon, zone sismique, Seveso, sols pollués, mouvements de terrain", () => {
  assert.ok(DATA.filter(d => [1, 2, 3].includes(d.radon)).length > 2350);
  assert.ok(DATA.filter(d => [1, 2, 3, 4, 5].includes(d.sismique)).length > 2350);
  assert.equal(byCode["29019"].radon, 3);                 // Brest : granite
  assert.ok(byCode["44184"].seveso_km < 10);              // Saint-Nazaire : zone portuaire de Montoir et Donges
  assert.ok(DATA.every(d => d.seveso_km == null || (d.seveso_km >= 0 && d.seveso_km < 150)));
  assert.ok(byCode["38185"].mvt > 0 && byCode["44184"].sites_pollues > 0);
  for (const k of ["seveso", "radon", "dynamique"]) assert.ok(assistantCriteria({priorites: [k]}).length >= 3);
});

test("Insee : évolution et âge de la population, âge des maisons", () => {
  assert.ok(DATA.filter(d => typeof d.evol_pop === "number").length > 2350);
  assert.ok(DATA.every(d => d.evol_pop == null || Math.abs(d.evol_pop) < 15));
  assert.ok(DATA.every(d => d.jeunes_pct == null || (d.jeunes_pct + d.seniors_pct <= 100)));
  assert.ok(DATA.filter(d => typeof d.maisons_av1971_pct === "number").length > 2300);
  assert.ok(DATA.every(d => d.maisons_av1971_pct == null || d.maisons_av1971_pct + d.maisons_ap2006_pct <= 100.1));
});
