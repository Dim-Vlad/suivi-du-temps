/* =====================================================================
   Suivi mensuel des abonnements : calculs purs (aucun affichage, aucune donnée enregistrée).
   Séparé de app.js pour pouvoir être testé seul : node --test tests/*.test.js
   Un mois est un texte « AAAA-MM » : il se compare comme un texte et ne dépend pas du fuseau horaire.
   Une ligne = un abonnement pour un mois :
   { id, abonnementId, mois, cond, taches, heures, dispo, factureId } et, pour le rapport, commentaire, scores, rapportPdf (voir rapport.js), controle (voir controles.js)
   ===================================================================== */
(function (root) {
  "use strict";
  const E = typeof module !== "undefined" && module.exports ? require("./echeances.js") : root.Echeances;
  const ENTRETIEN = ["maj", "sauvegardes", "surveillance"];
  const n = (v) => Number(v) || 0;
  const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
  const moisDe = (iso) => String(iso || "").slice(0, 7);
  const moisPlus = (mois, k) => moisDe(E.plusMois(mois + "-01", k));
  const NOMS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  const moisNom = (mois) => NOMS[Number(mois.slice(5)) - 1] + " " + mois.slice(0, 4);
  const ecart = (a, b) => { const [y, m] = a.split("-").map(Number), [z, p] = b.split("-").map(Number); return (z - y) * 12 + p - m; };

  /* L'abonnement doit-il avoir une ligne ce mois-là ? Actif ou en préavis, contrat commencé et pas terminé,
     et pas un mois passé en suspension (repriseLe = date de la dernière reprise). */
  function concerne(a, mois) {
    if ((a.statut !== "actif" && a.statut !== "preavis") || !a.debut || mois < moisDe(a.debut)) return false;
    if (a.repriseLe && mois < moisDe(a.repriseLe)) return false;
    return !(a.statut === "preavis" && a.fin && mois > moisDe(a.fin));
  }

  /* Conditions copiées dans la ligne : changer de tarif ou de formule plus tard ne réécrit pas les mois passés. */
  const conditions = (a) => ({ formule: a.formule || "", tarif: n(a.tarif), heures: n(a.heures), heureSup: n(a.heureSup), paiement: a.paiement, google: !!a.google });
  const ligne = (a, mois, id) => ({ id, abonnementId: a.id, mois, cond: conditions(a), taches: {}, heures: 0, dispo: "", factureId: "" });
  /* Rien n'a encore été saisi : la ligne peut être retirée sans perte. */
  const vierge = (l) => !Object.values(l.taches).some(Boolean) && !n(l.heures) && (l.dispo === "" || l.dispo == null) && !l.factureId && !l.commentaire && !l.scores && !l.rapportPdf && !l.bilanTrim && !l.controle;

  /* Abonnements qui n'ont pas encore leur ligne pour ce mois. */
  const aPreparer = (abos, lignes, mois) => abos.filter((a) => concerne(a, mois) && !lignes.some((l) => l.abonnementId === a.id && l.mois === mois));
  /* Mois à préparer sans rien demander : le mois en cours, et ceux passés sans ouvrir l'application. */
  function moisARattraper(lignes, courant) {
    const dernier = lignes.reduce((m, l) => (l.mois > m ? l.mois : m), "");
    const out = [];
    if (dernier) for (let m = moisPlus(dernier, 1); m < courant; m = moisPlus(m, 1)) out.push(m);
    return out.concat(courant);
  }

  const heuresSup = (l) => round2(Math.max(0, n(l.heures) - n(l.cond.heures)));
  const trimestre = (mois) => Number(mois.slice(5)) % 3 === 0;
  const avecBilan = (l) => l.cond.google && trimestre(l.mois);

  /* Mois de la facture qui portera les heures en plus de cette ligne : le suivant, ou le mois lui-même
     quand aucun mois ne suivra (suspension, fin de contrat). */
  function moisFactureSup(a, l, lignes) {
    const miennes = lignes.filter((x) => x.abonnementId === l.abonnementId), suivant = moisPlus(l.mois, 1);
    if (miennes.some((x) => x.mois === suivant)) return suivant;
    const arrete = a.statut === "suspendu" || a.statut === "resilie" || (a.statut === "preavis" && !!a.fin && l.mois >= moisDe(a.fin));
    return arrete || miennes.some((x) => x.mois > l.mois) ? l.mois : suivant;
  }

  /* Ce qui est à facturer ce mois : l'abonnement (payé d'avance) et les heures en plus du mois précédent.
     Les heures en plus du mois lui-même s'ajoutent quand aucun mois ne suivra pour les porter. */
  function facture(a, l, lignes) {
    const c = l.cond, miennes = lignes.filter((x) => x.abonnementId === l.abonnementId);
    const k = ecart(moisDe(a.debut), l.mois);
    const horsContrat = !!a.fin && (a.statut === "preavis" || a.statut === "resilie") && E.plusMois(a.debut, k) > a.fin;
    const offert = !!a.moisOffert && k === 0;
    const du = k >= 0 && !horsContrat && !offert && (c.paiement !== "annuel" || k % 12 === 0);
    const abonnement = du ? round2(c.tarif * (c.paiement === "annuel" ? E.MOIS_ANNUEL : 1)) : 0;

    const avant = miennes.find((x) => x.mois === moisPlus(l.mois, -1));
    const dernier = moisFactureSup(a, l, lignes) === l.mois;
    const sup = [avant, dernier ? l : null].filter((x) => x && heuresSup(x) > 0).map((x) => ({ mois: x.mois, heures: heuresSup(x), pu: n(x.cond.heureSup), montant: round2(heuresSup(x) * n(x.cond.heureSup)) }));
    const montant = round2(sup.reduce((t, x) => t + x.montant, abonnement));
    return { due: montant > 0, montant, abonnement, sup, offert };
  }

  /* Contenu de la facture du mois, sans numéro ni date : app.js en fait un brouillon, relu puis émis à la main.
     Le total des lignes est toujours égal au montant de facture(). Renvoie null s'il n'y a rien à facturer.
     echeance = le 9 du mois pour l'abonnement mensuel (payé d'avance), "" pour le délai habituel. */
  function brouillon(a, l, lignes) {
    const f = facture(a, l, lignes), c = l.cond;
    if (!f.due) return null;
    const annuel = c.paiement === "annuel", nom = c.formule ? " " + c.formule : "", site = a.site ? "Site : " + a.site : "";
    const out = { objet: "", periodeDu: "", periodeAu: "", echeance: "", lignes: [] };
    if (f.abonnement) {
      const k = ecart(moisDe(a.debut), l.mois);
      out.periodeDu = E.plusMois(a.debut, k);
      out.periodeAu = E.plusJours(E.plusMois(a.debut, k + (annuel ? 12 : 1)), -1);
      if (a.fin && (a.statut === "preavis" || a.statut === "resilie") && a.fin < out.periodeAu) out.periodeAu = a.fin;
      out.objet = annuel ? "Abonnement annuel" + nom : "Abonnement" + nom + " — " + moisNom(l.mois);
      if (!annuel) out.echeance = l.mois + "-09";
      const detail = [site, annuel ? "12 mois d'abonnement, " + E.MOIS_ANNUEL + " facturés" : ""].filter(Boolean).join("\n");
      out.lignes.push({ genre: "abonnement", desc: out.objet, detail, qte: annuel ? E.MOIS_ANNUEL : 1, unite: "mois", pu: c.tarif });
    } else {
      out.objet = "Heures supplémentaires — " + f.sup.map((s) => moisNom(s.mois)).join(" et ");
      out.periodeDu = f.sup[0].mois + "-01";
      out.periodeAu = E.plusJours(moisPlus(f.sup[f.sup.length - 1].mois, 1) + "-01", -1);
    }
    f.sup.forEach((s) => out.lignes.push({ genre: "sup", desc: "Heures supplémentaires — " + moisNom(s.mois), detail: f.abonnement ? "" : site, qte: s.heures, unite: "h", pu: s.pu }));
    return out;
  }

  /* État de la ligne : la première chose qui reste à faire. etatFacture = "aucune" | "attente" | "payee". */
  function etat(l, due, etatFacture) {
    const t = l.taches;
    if (!ENTRETIEN.every((k) => t[k])) return "entretien";
    if (l.cond.google && !t.google) return "google";
    if (avecBilan(l) && !t.bilan) return "bilan";
    if (due && etatFacture === "aucune") return "facturer";
    if (!t.rapport) return "rapport";
    if (etatFacture === "attente") return "paiement";
    return "termine";
  }

  const api = { ENTRETIEN, moisDe, moisNom, moisPlus, concerne, conditions, ligne, vierge, aPreparer, moisARattraper, heuresSup, avecBilan, moisFactureSup, facture, brouillon, etat };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SuiviMois = api;
})(typeof window !== "undefined" ? window : globalThis);
