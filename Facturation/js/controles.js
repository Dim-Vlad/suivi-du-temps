/* =====================================================================
   Contrôles techniques mensuels, faits par l'outil « Maintenance des sites » et lus par Windows (rpc « maintenance »).
   Logique pure (aucun affichage, aucun fichier), testée seule : node --test tests/*.test.js
   Une ligne du suivi garde sa copie du contrôle :
   controle: { date, raisonMaj, coches: [tâches cochées par un contrôle], sections: [{ titre, resultats: [{ statut, titre, detail, items }] }], actions: [{ texte, enLigne }],
               synthese: { ref, periode: { du, au } | null, pages, tempsMoyen, precedent: { attention, critique } | null } }
   ===================================================================== */
(function (root) {
  "use strict";
  const R = typeof module !== "undefined" && module.exports ? require("./rapport.js") : root.Rapport;
  /* Seules tâches qu'un contrôle peut prouver. Les sauvegardes restent à cocher à la main. */
  const PROUVEES = ["maj", "surveillance"];
  const STATUTS = ["ok", "attention", "critique", "info"];
  const texte = (v) => (typeof v === "string" ? v.trim() : "");
  const liste = (v) => (Array.isArray(v) ? v : []);
  const hote = (site) => { const u = R.adresse(site); return u ? new URL(u).hostname.replace(/^www\./, "") : ""; };

  const nombre = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

  /* Chiffres de l'en-tête du rapport. Un fichier d'une version plus ancienne n'en a pas : tout est alors vide. */
  function synthese(x) {
    const s = x || {}, p = s.periode || {}, a = s.precedent || {};
    return {
      ref: texte(s.ref),
      periode: !isNaN(Date.parse(p.du)) && !isNaN(Date.parse(p.au)) ? { du: p.du, au: p.au } : null,
      pages: nombre(s.pages), tempsMoyen: nombre(s.tempsMoyen),
      precedent: nombre(a.attention) != null && nombre(a.critique) != null ? { attention: nombre(a.attention), critique: nombre(a.critique) } : null,
    };
  }

  /* Référence du rapport : celle du contrôle, sinon le début du nom du site (exemple.fr : EXEMPLE-MAINT-2027-01). */
  const reference = (l, site) => (l.controle && l.controle.synthese && l.controle.synthese.ref)
    || [hote(site).split(".")[0].replace(/[^a-z0-9]/g, "").slice(0, 10).toUpperCase(), "MAINT", l.mois].filter(Boolean).join("-");

  /* Contrôle le plus récent de ce site pour ce mois, ou null. */
  function trouver(controles, site, mois) {
    const h = hote(site);
    if (!h) return null;
    return liste(controles).filter((c) => c && c.mois === mois && hote(c.site) === h && !isNaN(Date.parse(c.date)) && Array.isArray(c.sections))
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0] || null;
  }

  /* Copie le contrôle dans la ligne et coche ce qu'il prouve. Renvoie true si la ligne a changé.
     - Un rapport déjà créé avec son contrôle ne change plus : il doit rester identique au PDF.
     - Une case n'est cochée qu'une fois par un contrôle : si vous la décochez, elle le reste. */
  function integrer(l, c) {
    const avant = l.controle;
    if (!c || (avant && (l.rapportPdf || l.taches.rapport || Date.parse(c.date) <= Date.parse(avant.date)))) return false;
    const faits = c.faits || {}, coches = avant ? liste(avant.coches).slice() : [];
    PROUVEES.filter((k) => faits[k] === true && !coches.includes(k)).forEach((k) => { l.taches[k] = true; coches.push(k); });
    l.controle = {
      date: c.date,
      raisonMaj: texte(c.raisonMaj),
      coches,
      sections: c.sections.map((s) => ({
        titre: texte(s && s.titre),
        resultats: liste(s && s.resultats).filter((r) => r && texte(r.titre)).map((r) => ({
          statut: STATUTS.includes(r.statut) ? r.statut : "info", titre: texte(r.titre), detail: texte(r.detail), items: liste(r.items).map(texte).filter(Boolean),
        })),
      })).filter((s) => s.titre && s.resultats.length),
      actions: liste(c.actions).filter((a) => a && texte(a.texte)).map((a) => ({ texte: texte(a.texte), enLigne: a.enLigne === true })),
      synthese: synthese(c.synthese),
    };
    return true;
  }

  /* Ce que le rapport du client affiche, ou null sans contrôle.
     Le taux « Site en ligne » saisi à la main remplace celui des relevés : un seul chiffre pour le client. */
  function contenu(l) {
    const c = l.controle;
    if (!c) return null;
    const saisi = l.dispo !== "" && l.dispo != null;
    const sections = c.sections.map((s) => ({ titre: s.titre, resultats: s.resultats.filter((r) => !(saisi && r.titre === "Disponibilité sur la période")) })).filter((s) => s.resultats.length);
    // Comptes faits sur les lignes affichées : le client retrouve chaque point dans le détail.
    const tous = sections.flatMap((s) => s.resultats), n = (k) => tous.filter((r) => r.statut === k).length;
    const ok = n("ok"), attention = n("attention"), critique = n("critique");
    const bilan = Object.assign(synthese(c.synthese), {
      total: tous.length, ok, attention, critique,
      score: Math.round(100 * (ok + 0.5 * attention) / Math.max(ok + attention + critique, 1)),
      etat: critique ? "Interventions nécessaires" : attention ? "Bon état général" : "Excellent état",
    });
    return { date: c.date, synthese: bilan, sections, actions: c.actions.map((a) => ({ texte: a.texte, fait: a.enLigne || !!l.taches.maj })) };
  }

  const api = { PROUVEES, hote, trouver, integrer, contenu, reference };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Controles = api;
})(typeof window !== "undefined" ? window : globalThis);
