// Ventes de maisons d'une commune (DVF 2022-2025) : résumé, nuage prix / surface, liste filtrable.
// Sans adresse : les conditions d'utilisation de DVF interdisent la réidentification des personnes.
import {$, el, nombre, ventesDe} from "./dom.js";

const CIBLE = v => v[2] >= 100 && v[2] <= 200 && v[3] >= 300 && v[3] <= 1650 && v[1] <= 600000;
const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const mois = m => `${MOIS[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
const kEur = v => `${nombre(Math.round(v / 1000))} k€`;
const mediane = xs => { const t = [...xs].sort((a, b) => a - b); return t.length ? t[Math.floor(t.length / 2)] : null; };

function dialogue() {
  let d = $("#ventes");
  if (d) return d;
  d = el("dialog", {id: "ventes", class: "large", "aria-labelledby": "titre-ventes"},
    el("div", {class: "dialog-tete"}, el("h2", {id: "titre-ventes"}),
      el("button", {type: "button", class: "fermer", "aria-label": "Fermer", text: "✕"})),
    el("div", {id: "ventes-corps"}));
  d.querySelector(".fermer").addEventListener("click", () => d.close());
  d.addEventListener("click", e => { if (e.target === d) d.close(); });
  document.body.append(d);
  return d;
}

// Budget de l'utilisateur : la règle « prix d'une maison » s'il en a une.
function budget(api) {
  const r = api.criteres.find(c => c.metric === "prix_maison");
  return r ? {max: r.limit ?? r.ok, surface: r.param} : null;
}

function nuage(liste, estCible) {
  const W = 560, H = 220, m = {g: 46, d: 10, h: 10, b: 28};
  const xs = liste.map(v => v[2]), ys = liste.map(v => v[1]);
  const xmax = Math.min(400, Math.max(160, ...xs)), ymax = Math.min(1500000, Math.max(400000, ...ys));
  const X = x => m.g + (W - m.g - m.d) * Math.min(x, xmax) / xmax, Y = y => H - m.b - (H - m.h - m.b) * Math.min(y, ymax) / ymax;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", "nuage");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Prix de vente selon la surface");
  const ajoute = (tag, attrs, texte) => {
    const n = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (texte) n.textContent = texte;
    svg.append(n);
    return n;
  };
  for (let y = 0; y <= ymax; y += ymax > 800000 ? 250000 : 100000) {
    ajoute("line", {x1: m.g, x2: W - m.d, y1: Y(y), y2: Y(y), class: "grille"});
    ajoute("text", {x: m.g - 6, y: Y(y) + 4, "text-anchor": "end", class: "axe"}, y ? kEur(y) : "0");
  }
  for (let x = 0; x <= xmax; x += 50) ajoute("text", {x: X(x), y: H - 8, "text-anchor": "middle", class: "axe"}, x + " m²");
  for (const v of liste) {
    const c = ajoute("circle", {cx: X(v[2]).toFixed(1), cy: Y(v[1]).toFixed(1), r: 3.2, class: estCible(v) ? "pt cible" : "pt"});
    const t = document.createElementNS(ns, "title");
    t.textContent = `${mois(v[0])} : ${kEur(v[1])}, ${v[2]} m², terrain ${nombre(v[3])} m²`;
    c.append(t);
  }
  return svg;
}

export async function ouvrirVentes(api, d) {
  const dlg = dialogue(), corps = $("#ventes-corps");
  $("#titre-ventes").textContent = `📊 Ventes de maisons · ${d.n}`;
  corps.replaceChildren(el("p", {class: "aide", text: "Chargement des ventes…"}));
  if (!dlg.open) dlg.showModal();
  let toutes;
  try { toutes = await ventesDe(d.c); }
  catch (e) { corps.replaceChildren(el("p", {class: "aide", text: "Ventes indisponibles (" + e.message + ")."})); return; }

  const b = budget(api);
  const filtres = {toutes: ["Toutes", () => true], cible: ["Cible 100-200 m², terrain 300-1 650 m², ≤ 600 k€", CIBLE]};
  if (b) filtres.budget = [`Mon budget (≤ ${kEur(b.max)})`, v => v[1] <= b.max];
  let filtre = "toutes", tri = "date", montrees = 60;

  const dessiner = () => {
    const f = filtres[filtre][1];
    const liste = toutes.filter(f);
    const cle = {date: v => v[0], prix: v => -v[1], surface: v => -v[2], pm2: v => v[1] / v[2], terrain: v => -v[3]}[tri];
    liste.sort((a, b2) => (tri === "date" ? (cle(b2) > cle(a) ? 1 : -1) : cle(a) - cle(b2)));
    const pm2 = mediane(liste.map(v => v[1] / v[2]));
    const parAn = {};
    for (const v of liste) parAn[v[0].slice(0, 4)] = (parAn[v[0].slice(0, 4)] || 0) + 1;

    const chips = el("div", {class: "chips", role: "group", "aria-label": "Filtrer les ventes"},
      Object.entries(filtres).map(([k, [lib]]) => {
        const c = el("button", {type: "button", class: k === filtre ? "actif" : null, "aria-pressed": String(k === filtre),
          text: `${lib} (${toutes.filter(filtres[k][1]).length})`});
        c.addEventListener("click", () => { filtre = k; montrees = 60; dessiner(); });
        return c;
      }));
    const resume = el("div", {class: "resume-ventes"},
      el("div", {}, el("b", {text: nombre(liste.length)}), el("span", {text: "ventes"})),
      el("div", {}, el("b", {text: liste.length ? kEur(mediane(liste.map(v => v[1]))) : "–"}), el("span", {text: "prix médian"})),
      el("div", {}, el("b", {text: pm2 ? nombre(Math.round(pm2)) + " €" : "–"}), el("span", {text: "médiane au m²"})),
      el("div", {}, el("b", {text: liste.length ? nombre(mediane(liste.map(v => v[2]))) + " m²" : "–"}), el("span", {text: "surface médiane"})),
      el("div", {class: "par-an"}, Object.keys(parAn).sort().map(a => el("span", {text: `${a} : ${parAn[a]}`}))));

    const triSel = el("select", {"aria-label": "Trier les ventes"},
      [["date", "Plus récentes"], ["prix", "Plus chères"], ["pm2", "€/m² le plus bas"], ["surface", "Plus grandes"], ["terrain", "Plus grand terrain"]]
        .map(([v, t]) => el("option", {value: v, text: t, selected: v === tri ? "" : null})));
    triSel.addEventListener("change", () => { tri = triSel.value; dessiner(); });

    const table = el("table", {class: "table-ventes"},
      el("thead", {}, el("tr", {}, ["Date", "Prix", "Surface", "Terrain", "€/m²"].map(t => el("th", {text: t})))),
      el("tbody", {}, liste.slice(0, montrees).map(v => el("tr", {class: CIBLE(v) ? "cible" : null},
        el("td", {text: mois(v[0])}), el("td", {text: kEur(v[1])}), el("td", {text: v[2] + " m²"}),
        el("td", {text: v[3] ? nombre(v[3]) + " m²" : "–"}), el("td", {text: nombre(Math.round(v[1] / v[2])) + " €"})))));
    const plus = liste.length > montrees ? el("button", {type: "button", class: "plus", text: `Afficher plus (${liste.length - montrees} restantes)`}) : null;
    plus?.addEventListener("click", () => { montrees += 120; dessiner(); });

    corps.replaceChildren(
      chips, resume,
      liste.length ? nuage(liste, CIBLE) : el("p", {class: "aide", text: "Aucune vente pour ce filtre."}),
      el("p", {class: "legende-nuage"}, el("i", {class: "pt-l cible"}), " dans la cible  ", el("i", {class: "pt-l"}), " autres ventes"),
      el("div", {class: "actions"}, triSel),
      table, plus,
      el("p", {class: "aide"},
        "Ventes notariées de maisons seules 2022-2025 retenues pour les prix (DVF, DGFiP / Etalab, Licence Ouverte). ",
        "Les adresses ne sont pas reprises ici. Pour voir une vente sur le plan cadastral : ",
        el("a", {href: "https://app.dvf.etalab.gouv.fr/", target: "_blank", rel: "noopener", text: "carte officielle DVF ↗"}),
        ". Ce sont des ventes passées, pas des biens à vendre : pour les annonces, voir Leboncoin ou Bien'ici dans la fiche."));
  };
  dessiner();
}
