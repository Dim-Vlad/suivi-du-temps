/* =====================================================================
   Rapport mensuel d'un abonnement : lecture des mesures PageSpeed et contenu du PDF.
   Logique pure (aucun affichage, aucun appel réseau), testée seule : node --test tests/*.test.js
   Une ligne du suivi porte, pour le rapport :
   { commentaire, scores: { date, url, perf, access, pratiques, seo, lcp }, rapportPdf: { chemin, date },
     bilanTrim: { vues, appels, itineraires, clics, avis, note, recommandations } }  (mois de fin de trimestre)
   ===================================================================== */
(function (root) {
  "use strict";
  const S = typeof module !== "undefined" && module.exports ? require("./suivi-mois.js") : root.SuiviMois;
  const n = (v) => Number(v) || 0;
  const vide = (v) => v === "" || v == null;
  const heures = (h) => String(h).replace(".", ",") + " h";

  /* Les quatre notes de PageSpeed : [clé enregistrée, clé dans la réponse de Google, libellé du rapport]. */
  const NOTES = [
    ["perf", "performance", "Performance"],
    ["access", "accessibility", "Accessibilité"],
    ["pratiques", "best-practices", "Bonnes pratiques"],
    ["seo", "seo", "Référencement (SEO)"],
  ];
  const TRAVAUX = {
    maj: "Mises à jour du site",
    sauvegardes: "Sauvegardes du site",
    surveillance: "Surveillance du site",
    google: "Suivi de la fiche Google",
    bilan: "Bilan trimestriel de la fiche Google",
  };

  /* Chiffres du bilan trimestriel, relevés dans Google Business Profile › Performances : [clé, libellé]. */
  const BILAN = [
    ["vues", "Vues de la fiche"],
    ["appels", "Appels"],
    ["itineraires", "Demandes d'itinéraire"],
    ["clics", "Clics vers le site"],
    ["avis", "Nouveaux avis"],
    ["note", "Note moyenne"],
  ];
  const nombre = (v) => (vide(v) || !isFinite(Number(v)) ? null : Number(v));
  const fr1 = (x) => String(Math.round(x * 10) / 10).replace(".", ",");

  /* « janvier à mars 2027 » pour la ligne de mars 2027. */
  function trimestre(mois) {
    const fin = S.moisNom(mois), debut = S.moisNom(S.moisPlus(mois, -2));
    return debut.split(" ")[0] + " à " + fin;
  }

  /* Bilan du trimestre pour le rapport : null hors fin de trimestre ou si rien n'est rempli.
     « precedent » est la ligne du même abonnement trois mois plus tôt : l'évolution se calcule sur elle. */
  function bilan(l, precedent) {
    if (!S.avecBilan(l)) return null;
    const b = l.bilanTrim || {}, avant = (precedent && precedent.bilanTrim) || {};
    const chiffres = BILAN.filter(([k]) => nombre(b[k]) !== null).map(([k, lbl]) => {
      const v = nombre(b[k]), p = nombre(avant[k]);
      let evol = "";
      if (p !== null && k === "note") evol = v === p ? "stable" : (v > p ? "+" : "−") + fr1(Math.abs(v - p));
      else if (p !== null && k !== "avis") evol = !p ? "" : v === p ? "stable" : (v > p ? "+" : "−") + Math.round(Math.abs(v - p) / p * 100) + " %";
      return { cle: k, lbl, val: k === "note" ? fr1(v) + " / 5" : String(v), evol, hausse: p !== null && v > p, baisse: p !== null && v < p };
    });
    const recommandations = String(b.recommandations || "").split("\n").map((x) => x.replace(/^[\s•\-*]+/, "").trim()).filter(Boolean);
    if (!chiffres.length && !recommandations.length) return null;
    return { periode: trimestre(l.mois), chiffres, recommandations, compare: !!(precedent && precedent.bilanTrim) };
  }

  /* « exemple.fr » → « https://exemple.fr/ ». Renvoie "" si ce n'est pas l'adresse d'un site. */
  function adresse(site) {
    const t = String(site || "").trim();
    if (!t || /\s/.test(t)) return "";
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/]+:\d/.test(t) ? t : "https://" + t);
      return /^https?:$/.test(u.protocol) && /^[^.]+(\.[^.]+)+$/.test(u.hostname) && !u.username && !u.password ? u.href : "";
    } catch (e) { return ""; }
  }

  /* Réponse de Google → notes sur 100 et LCP en secondes. Une mesure incomplète est refusée :
     mieux vaut recommencer que d'envoyer un rapport avec un faux zéro. */
  function lire(json, date) {
    const lh = (json && json.lighthouseResult) || {}, cat = lh.categories || {};
    if (lh.runtimeError && lh.runtimeError.code && lh.runtimeError.code !== "NO_ERROR") throw new Error("Google n'a pas réussi à charger le site. Vérifiez qu'il est en ligne, puis recommencez.");
    const out = { date };
    NOTES.forEach(([k, google]) => {
      const s = cat[google] && cat[google].score;
      if (typeof s !== "number") throw new Error("La mesure est incomplète. Recommencez dans quelques minutes.");
      out[k] = Math.round(s * 100);
    });
    const lcp = ((lh.audits || {})["largest-contentful-paint"] || {}).numericValue;
    if (typeof lcp !== "number") throw new Error("La mesure est incomplète. Recommencez dans quelques minutes.");
    out.lcp = Math.round(lcp / 100) / 10;
    return out;
  }

  /* Seuils publiés par Google : 90 et 50 pour les notes, 2,5 s et 4 s pour le LCP. */
  const niveau = (note) => (note >= 90 ? "bon" : note >= 50 ? "moyen" : "faible");
  const niveauLcp = (s) => (s <= 2.5 ? "bon" : s <= 4 ? "moyen" : "faible");

  /* Phrase sur les heures de modification, sans prix : le montant est sur la facture. */
  function texteHeures(l) {
    const h = n(l.heures), inclus = n(l.cond.heures), sup = S.heuresSup(l);
    const incluses = inclus < 2 ? " incluse" : " incluses";
    if (!h) return inclus ? "Aucune modification demandée ce mois-ci (" + heures(inclus) + incluses + ")." : "Aucune modification demandée ce mois-ci.";
    if (!inclus) return heures(h) + " de modifications, hors formule.";
    return heures(h) + " de modifications sur " + heures(inclus) + incluses + (sup ? ", dont " + heures(sup) + " en plus" : "") + ".";
  }

  /* Tout ce que le rapport affiche. Une tâche non cochée n'est jamais annoncée au client. */
  function contenu(l, precedent) {
    const t = l.taches || {};
    return {
      travaux: S.ENTRETIEN.concat(l.cond.google ? ["google"] : [], S.avecBilan(l) ? ["bilan"] : []).filter((k) => t[k]).map((k) => TRAVAUX[k]),
      dispo: vide(l.dispo) ? "" : String(l.dispo).replace(".", ",") + " %",
      heures: texteHeures(l),
      google: l.cond.google ? (t.google ? "Votre fiche a été suivie ce mois-ci." + (S.avecBilan(l) && t.bilan ? (bilan(l) ? " Le bilan du trimestre est détaillé ci-dessous." : " Le bilan du trimestre a été réalisé.") : "") : "") : null,
      scores: l.scores || null,
      bilan: bilan(l, precedent),
      commentaire: String(l.commentaire || "").trim(),
    };
  }

  /* Ce qui manque avant de produire le PDF. Les notes PageSpeed sont à part : elles se mesurent toutes seules. */
  function manques(l, site) {
    const t = l.taches || {}, out = [];
    if (!S.ENTRETIEN.every((k) => t[k])) out.push("les tâches d'entretien ne sont pas toutes cochées");
    if (l.cond.google && !t.google) out.push("la fiche Google n'est pas cochée");
    if (S.avecBilan(l) && !t.bilan) out.push("le bilan trimestriel n'est pas coché");
    if (S.avecBilan(l) && !bilan(l)) out.push("les chiffres et recommandations du bilan trimestriel sont vides");
    if (vide(l.dispo)) out.push("« Site en ligne (%) » est vide");
    if (!adresse(site)) out.push("l'adresse du site manque ou n'est pas valable dans l'abonnement");
    return out;
  }

  /* Nom du PDF, unique parmi ceux déjà pris (deux abonnements d'un même client). */
  function titre(l, client, site, pris) {
    const u = adresse(site), hote = u ? new URL(u).hostname.replace(/^www\./, "") : "";
    const base = ["Rapport " + l.mois, client || "Client", hote].filter(Boolean).join(" - ").replace(/[<>:"/\\|?*]/g, ""); // interdits dans un nom de fichier Windows
    let t = base;
    for (let k = 2; (pris || []).some((p) => p.toLowerCase() === t.toLowerCase()); k++) t = base + " (" + k + ")";
    return t;
  }

  const api = { NOTES, BILAN, trimestre, bilan, adresse, lire, niveau, niveauLcp, contenu, manques, titre };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Rapport = api;
})(typeof window !== "undefined" ? window : globalThis);
