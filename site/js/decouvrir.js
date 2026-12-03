// Mode « Découvrir » : une commune à la fois, on glisse à droite (❤️), à gauche (❌), en haut (🔍), en bas (😐).
// Les choix sont des badges ordinaires : ils apparaissent sur la carte et dans « Mes badges ».
import {$, el, nombre, REDUIT, BADGES, DEPN, STATUT, photoDe, figurePhoto} from "./dom.js";
import {formatValue} from "./engine.js";

const SYM = {ideal: "⭐", ok: "✅", limite: "⚠️", ko: "❌", inconnu: "❔"};
const SENS = {droite: 1, haut: 2, bas: 3, gauche: 4};

function dialogue() {
  let d = $("#decouvrir");
  if (d) return d;
  d = el("dialog", {id: "decouvrir", class: "decouvrir", "aria-labelledby": "titre-decouvrir"},
    el("div", {class: "dialog-tete"}, el("h2", {id: "titre-decouvrir", text: "🃏 Découvrir"}),
      el("span", {id: "decouvrir-score", class: "score-jeu"}),
      el("button", {type: "button", class: "fermer", "aria-label": "Fermer", text: "✕"})),
    el("div", {id: "pile", class: "pile"}),
    el("div", {class: "boutons-jeu"},
      el("button", {type: "button", "data-n": "4", class: "rond-jeu non", "aria-label": "Non (flèche gauche)", text: "❌"}),
      el("button", {type: "button", "data-n": "3", class: "rond-jeu bof", "aria-label": "Bof (flèche bas)", text: "😐"}),
      el("button", {type: "button", id: "annuler-jeu", class: "rond-jeu petit", "aria-label": "Revenir à la commune précédente", text: "↶"}),
      el("button", {type: "button", "data-n": "2", class: "rond-jeu creuser", "aria-label": "À creuser (flèche haut)", text: "🔍"}),
      el("button", {type: "button", "data-n": "1", class: "rond-jeu coeur", "aria-label": "Coup de cœur (flèche droite)", text: "❤️"})),
    el("p", {class: "aide centre", text: "Glissez la carte ou utilisez les flèches du clavier. Les communes déjà badgées ne reviennent pas."}));
  d.querySelector(".fermer").addEventListener("click", () => d.close());
  document.body.append(d);
  return d;
}

export function ouvrirDecouverte(api) {
  const dlg = dialogue();
  const f = api.filtre;
  // Les communes que le classement montre, les mieux classées d'abord, sans badge.
  const pile = api.DATA.filter(d => {
    const r = api.resultat(d.c);
    return r.status !== "exclue" && (!f.z || d.z === f.z) && (f.m === "" || String(d.m) === f.m) && !api.avis(d.c)?.note;
  }).sort((a, b) => api.resultat(b.c).score - api.resultat(a.c).score);
  let i = 0;
  const faits = [];
  const compte = {1: 0, 2: 0, 3: 0, 4: 0};

  const majScore = () => {
    $("#decouvrir-score").textContent = `${faits.length} vue${faits.length > 1 ? "s" : ""} · ❤️ ${compte[1]} · 🔍 ${compte[2]}`;
    $("#annuler-jeu").disabled = !faits.length;
  };

  const carte = d => {
    const r = api.resultat(d.c), rang = api.rang(d.c);
    const photo = el("div", {class: "photo sans-photo", text: "📷"});
    photoDe(d.c).then(p => photo.isConnected && photo.replaceWith(figurePhoto(p, d.n)));
    const faitsCles = r.res.filter(x => x.v != null).slice(0, 5).map(x =>
      el("li", {class: "l-" + x.l}, el("span", {text: `${SYM[x.l]} ${x.c.label}`}), el("b", {text: formatValue(x.c, x.v)})));
    const voir = el("button", {type: "button", class: "lien", text: "Voir la fiche complète ›"});
    // La fiche s'ouvre à la place du jeu ; son bouton « ← Découvrir » ramène à la même carte.
    voir.addEventListener("click", () => {
      dlg.close();
      api.ouvrirFiche(d, true, {texte: "← Découvrir", action: reprendre});
    });
    return el("article", {class: "carte-jeu", "data-c": d.c},
      photo,
      el("div", {class: "tampon t1", text: "❤️ COUP DE CŒUR"}), el("div", {class: "tampon t4", text: "❌ NON"}),
      el("div", {class: "tampon t2", text: "🔍 À CREUSER"}), el("div", {class: "tampon t3", text: "😐 BOF"}),
      el("div", {class: "carte-jeu-corps"},
        el("div", {class: "carte-jeu-titre"},
          el("h3", {text: d.n}),
          el("span", {class: "pastille s-" + r.status, text: `${Math.round(r.score)}`})),
        el("p", {class: "tags", text: [DEPN[d.d], d.pop ? nombre(d.pop) + " hab." : null, `${d.alt} m`, STATUT[r.status],
          rang ? `#${rang}` : null].filter(Boolean).join(" · ")}),
        el("ul", {class: "faits"}, faitsCles),
        voir));
  };

  const montrer = () => {
    const zone = $("#pile");
    if (i >= pile.length) {
      zone.replaceChildren(el("div", {class: "fin-jeu"},
        el("p", {class: "gros", text: "🏁"}),
        el("p", {text: pile.length ? "Vous avez vu toutes les communes de la sélection !" : "Aucune commune à découvrir avec ces filtres."}),
        el("p", {class: "aide", text: "Vos ❤️ et 🔍 sont dans 🎖️ Mes badges et sur la carte."})));
      return;
    }
    const c = carte(pile[i]);
    zone.replaceChildren(c);
    if (pile[i + 1]) photoDe(pile[i + 1].c).then(p => { if (p) new Image().src = p.u; });  // précharge la suivante
    glisser(c);
  };

  const decider = (note, sens) => {
    const d = pile[i], c = $("#pile .carte-jeu");
    if (!d) return;
    faits.push({d, avant: api.avis(d.c)?.note ?? null, note});
    compte[note]++;
    api.noter(d, note);
    i++;
    majScore();
    if (c && !REDUIT) {
      const dx = {droite: 1, gauche: -1}[sens] || 0, dy = {haut: -1, bas: 1}[sens] || 0;
      c.style.transition = "transform .35s ease-in, opacity .35s";
      c.style.transform = `translate(${dx * 140}%, ${dy * 120}%) rotate(${dx * 25}deg)`;
      c.style.opacity = "0";
      setTimeout(montrer, 280);
    } else montrer();
  };
  // Retour depuis la fiche : si la commune y a reçu un badge, on passe à la suivante.
  const reprendre = () => {
    const d = pile[i], note = d && api.avis(d.c)?.note;
    if (note) { faits.push({d, avant: null, note}); compte[note]++; i++; majScore(); }
    montrer();
    if (!dlg.open) dlg.showModal();
  };
  const sensDe = n => Object.keys(SENS).find(k => SENS[k] === n);

  // Glisser à la souris ou au doigt
  const glisser = c => {
    let x0, y0, dx = 0, dy = 0, actif = false;
    c.addEventListener("pointerdown", e => {
      if (e.target.closest("a, button")) return;
      actif = true; x0 = e.clientX; y0 = e.clientY; c.setPointerCapture(e.pointerId); c.style.transition = "none";
    });
    c.addEventListener("pointermove", e => {
      if (!actif) return;
      dx = e.clientX - x0; dy = e.clientY - y0;
      c.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`;
      const s = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 4) : (dy < 0 ? 2 : 3);
      for (const t of c.querySelectorAll(".tampon")) t.style.opacity = t.classList.contains("t" + s) ? Math.min(1, Math.hypot(dx, dy) / 110) : 0;
    });
    const fin = () => {
      if (!actif) return;
      actif = false;
      if (Math.hypot(dx, dy) > 110) {
        const sens = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "droite" : "gauche") : (dy < 0 ? "haut" : "bas");
        decider(SENS[sens], sens);
      } else {
        c.style.transition = "transform .25s"; c.style.transform = "";
        for (const t of c.querySelectorAll(".tampon")) t.style.opacity = 0;
      }
      dx = dy = 0;
    };
    c.addEventListener("pointerup", fin);
    c.addEventListener("pointercancel", fin);
  };

  for (const b of dlg.querySelectorAll(".rond-jeu[data-n]")) b.onclick = () => decider(+b.dataset.n, sensDe(+b.dataset.n));
  $("#annuler-jeu").onclick = () => {
    const f2 = faits.pop();
    if (!f2) return;
    compte[f2.note]--;
    api.noter(f2.d, f2.avant);
    i--;
    majScore();
    montrer();
  };
  dlg.onkeydown = e => {
    const n = {ArrowRight: 1, ArrowUp: 2, ArrowDown: 3, ArrowLeft: 4}[e.key];
    if (n) { e.preventDefault(); decider(n, sensDe(n)); }
    else if (e.key === "Backspace") { e.preventDefault(); $("#annuler-jeu").click(); }
  };
  majScore();
  montrer();
  if (!dlg.open) dlg.showModal();
}
