// Assistant de départ : 4 questions, un compteur de communes qui bouge à chaque réponse,
// puis des règles ordinaires que l'on peut ensuite modifier dans le panneau.
import {$, el, nombre, REDUIT} from "./dom.js";
import {assistantCriteria, evaluateAll, PRIORITES, TAILLES} from "./engine.js";

const kEur = v => `${nombre(Math.round(v / 1000))} k€`;
const ACCES = [[30, "30 min"], [45, "45 min"], [60, "1 h"], [90, "1 h 30"], [null, "Peu importe"]];
const CADRES = {
  mer: ["🌊", "Mer et campagne", "Bretagne, Vendée et autour de Rennes"],
  montagne: ["🏔️", "Montagne", "Isère, Ardèche, Drôme : ski, soleil, relief"],
  tout: ["🧭", "Je ne sais pas encore", "Tout le monde reste en lice"],
};

function dialogue() {
  let d = $("#assistant");
  if (d) return d;
  d = el("dialog", {id: "assistant", class: "assistant", "aria-labelledby": "titre-assistant"},
    el("div", {class: "dialog-tete"}, el("h2", {id: "titre-assistant", text: "🧭 Trouver mon coin"}),
      el("button", {type: "button", class: "fermer", "aria-label": "Fermer", text: "✕"})),
    el("div", {class: "etapes", "aria-hidden": "true"}, [0, 1, 2, 3].map(() => el("i"))),
    el("div", {id: "assistant-corps", class: "assistant-corps"}),
    el("div", {class: "assistant-pied"},
      el("div", {class: "compteur", "aria-live": "polite"}, el("b", {id: "assistant-n", text: "–"}), el("span", {text: " communes vous correspondent"})),
      el("div", {class: "actions"},
        el("button", {type: "button", id: "assistant-prec", text: "← Retour"}),
        el("button", {type: "button", id: "assistant-suiv", class: "primaire", text: "Suivant →"}))));
  d.querySelector(".fermer").addEventListener("click", () => d.close());
  document.body.append(d);
  return d;
}

export function ouvrirAssistant(api, {premiere = false} = {}) {
  const dlg = dialogue();
  const rep = {budget: 400000, surface: 120, acces: 60, paris: false, cadre: "tout", taille: null, priorites: []};
  let etape = 0, minuteur, affiche = 0;

  const compter = () => {
    clearTimeout(minuteur);
    minuteur = setTimeout(() => {
      const res = evaluateAll(api.DATA, assistantCriteria(rep)).results;
      let n = 0;
      for (const d of api.DATA) {
        if (rep.cadre === "mer" && d.m) continue;
        if (rep.cadre === "montagne" && !d.m) continue;
        if (res.get(d.c).status === "eligible") n++;
      }
      const b = $("#assistant-n"), depart = affiche, t0 = performance.now();
      affiche = n;
      if (REDUIT) { b.textContent = nombre(n); return; }
      b.classList.remove("pulse"); void b.offsetWidth; b.classList.add("pulse");
      const pas = t => {
        const k = Math.min(1, (t - t0) / 450);
        b.textContent = nombre(Math.round(depart + (n - depart) * (1 - (1 - k) ** 3)));
        if (k < 1 && affiche === n) requestAnimationFrame(pas);
      };
      requestAnimationFrame(pas);
    }, 60);
  };

  const curseur = (lib, min, max, pas, val, fmt, surChange) => {
    const sortie = el("output", {text: fmt(val)});
    const input = el("input", {type: "range", min, max, step: pas, value: val, "aria-label": lib});
    input.addEventListener("input", () => { sortie.textContent = fmt(+input.value); surChange(+input.value); compter(); });
    return el("label", {class: "curseur"}, el("span", {}, lib, " ", sortie), input);
  };
  const choix = (options, actuel, surChoix, multi = false) => el("div", {class: "chips grands", role: "group"},
    options.map(([v, lib]) => {
      const pris = multi ? actuel.includes(v) : actuel === v;
      const b = el("button", {type: "button", class: pris ? "actif" : null, "aria-pressed": String(pris), text: lib});
      b.addEventListener("click", () => { surChoix(v); dessiner(); compter(); });
      return b;
    }));

  const ETAPES = [
    () => [el("h3", {text: "💶 Votre budget pour une maison"}),
      el("p", {class: "aide", text: "Le prix est estimé à partir des ventes réelles de la commune (prix médian au m² × la surface)."}),
      curseur("Budget maximum", 150000, 1200000, 10000, rep.budget, kEur, v => (rep.budget = v)),
      curseur("Surface habitable", 60, 250, 5, rep.surface, v => v + " m²", v => (rep.surface = v))],
    () => [el("h3", {text: "🚄 Une gare (train direct pour Paris) ou un aéroport à moins de…"}),
      choix(ACCES, rep.acces, v => (rep.acces = v)),
      el("h3", {text: "🗼 Vous allez souvent à Paris ?"}),
      choix([[true, "Oui, ça compte"], [false, "Pas spécialement"]], rep.paris, v => (rep.paris = v))],
    () => [el("h3", {text: "🗺️ Où vous voyez-vous ?"}),
      el("div", {class: "cartes-choix"}, Object.entries(CADRES).map(([k, [ic, titre, sous]]) => {
        const b = el("button", {type: "button", class: "carte-choix" + (rep.cadre === k ? " actif" : ""), "aria-pressed": String(rep.cadre === k)},
          el("span", {class: "ic", text: ic}), el("b", {text: titre}), el("small", {text: sous}));
        b.addEventListener("click", () => { rep.cadre = k; dessiner(); compter(); });
        return b;
      })),
      el("h3", {text: "👥 Plutôt village ou ville ?"}),
      choix([...Object.entries(TAILLES).map(([k, t]) => [k, t.label]), [null, "Peu importe"]], rep.taille, v => (rep.taille = v))],
    () => [el("h3", {text: "✨ Ce qui compte pour vous (plusieurs choix)"}),
      el("p", {class: "aide", text: "Ces choix ne retirent aucune commune : ils montent dans le classement celles qui les remplissent."}),
      choix(Object.entries(PRIORITES).map(([k, p]) => [k, p.label]), rep.priorites,
        v => (rep.priorites = rep.priorites.includes(v) ? rep.priorites.filter(x => x !== v) : [...rep.priorites, v]), true)],
  ];

  const dessiner = () => {
    $("#assistant-corps").replaceChildren(...ETAPES[etape]());
    dlg.querySelectorAll(".etapes i").forEach((i, k) => i.classList.toggle("fait", k <= etape));
    $("#assistant-prec").hidden = etape === 0;
    $("#assistant-suiv").textContent = etape === ETAPES.length - 1 ? "🎯 Voir mes communes" : "Suivant →";
  };
  $("#assistant-prec").onclick = () => { etape = Math.max(0, etape - 1); dessiner(); };
  $("#assistant-suiv").onclick = () => {
    if (etape < ETAPES.length - 1) { etape++; dessiner(); return; }
    api.remplacerCriteres(assistantCriteria(rep));
    api.choisirRelief(rep.cadre === "mer" ? "0" : rep.cadre === "montagne" ? "1" : "");
    api.choisirZone("");
    dlg.close();
    api.ouvrirPanneau("panneau-classement");
    api.toast("🎯 C'est parti !", "Vos règles sont dans ⚙️ Règles : ajustez-les quand vous voulez. Essayez aussi 🃏 Découvrir.");
  };
  dlg.querySelector("h2").textContent = premiere ? "👋 Bienvenue ! 4 questions pour trouver votre coin" : "🧭 Trouver mon coin";
  dessiner();
  compter();
  if (!dlg.open) dlg.showModal();
}
