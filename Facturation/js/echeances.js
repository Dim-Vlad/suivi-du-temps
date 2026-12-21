/* =====================================================================
   Échéances des abonnements : calculs purs (aucun affichage, aucune donnée enregistrée).
   Séparé de app.js pour pouvoir être testé seul : node --test tests/*.test.js
   Les dates sont des textes « AAAA-MM-JJ », comme partout dans la facturation :
   elles se comparent comme des textes et ne dépendent pas du fuseau horaire.
   ===================================================================== */
(function (root) {
  "use strict";
  const pad = (n) => String(n).padStart(2, "0");
  const DUREE = 12;        // engagement et reconduction, en mois
  const PREAVIS = 1;       // préavis, en mois
  const RAPPEL_TOT = 3;    // rappel de reconduction : au plus tôt 3 mois avant la date limite de résiliation…
  const RAPPEL_TARD = 1;   // … et au plus tard 1 mois avant (art. L215-1 du Code de la consommation)
  const BIENTOT = 60;      // « Fin de période dans X j » : à partir de ce nombre de jours
  const MOIS_ANNUEL = 10;  // paiement annuel : 10 mois payés pour 12

  /* Ajoute n mois ; si le jour n'existe pas dans le mois d'arrivée, prend le dernier jour du mois. */
  function plusMois(iso, n) {
    const [y, m, d] = iso.split("-").map(Number);
    const t = y * 12 + (m - 1) + n, yy = Math.floor(t / 12), mm = t - yy * 12;
    const dernier = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
    return yy + "-" + pad(mm + 1) + "-" + pad(Math.min(d, dernier));
  }
  const utc = (iso) => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  const plusJours = (iso, n) => new Date(utc(iso) + n * 864e5).toISOString().slice(0, 10);
  const joursEntre = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);

  /* Dates de la période n (0 = première année), toujours recalculées depuis la date de début. */
  function periodeN(debut, n) {
    const fin = plusJours(plusMois(debut, DUREE * (n + 1)), -1);
    const limite = plusMois(fin, -PREAVIS);
    return { n, debut: plusMois(debut, DUREE * n), fin, limite, rappelDebut: plusMois(limite, -RAPPEL_TOT), rappelFin: plusMois(limite, -RAPPEL_TARD) };
  }
  /* Période en cours à la date donnée (la première si l'abonnement n'a pas commencé). */
  function periode(debut, today) {
    let n = 0;
    while (n < 200 && plusMois(debut, DUREE * (n + 1)) <= today) n++;
    return periodeN(debut, n);
  }

  /* Le rappel de reconduction est dû aux non-professionnels : particuliers et associations. */
  const rappelDu = (typeClient) => typeClient === "part" || typeClient === "asso";

  /* Situation d'un abonnement : dates utiles et alerte éventuelle.
     alerte = { cle, ton: "err" | "warn" | "info", texte, action } ; action = quelque chose est à faire. */
  function situation(a, typeClient, today) {
    if (!a.debut) return { alerte: { cle: "sans-date", ton: "warn", texte: "Date de début à renseigner", action: true } };
    const p = periode(a.debut, today);
    const s = Object.assign({}, p, { jours: joursEntre(today, p.fin), rappel: rappelDu(typeClient), alerte: null });
    const fr = (iso) => iso.split("-").reverse().join("/");
    const alerte = (cle, ton, texte, action) => { s.alerte = { cle, ton, texte, action: !!action }; return s; };

    if (a.statut === "preavis") {
      s.fin = a.fin || p.fin; s.jours = joursEntre(today, s.fin);
      return s.jours < 0 ? alerte("termine", "warn", "Contrat terminé le " + fr(s.fin) + " : à passer en « Résilié »", true)
        : alerte("se-termine", "info", "Se termine le " + fr(s.fin));
    }
    if (a.statut !== "actif") return s;
    if (a.debut > today) return alerte("a-venir", "info", "Commence le " + fr(a.debut));

    if (s.rappel) {
      const envoye = (q) => !!a.rappelLe && a.rappelLe >= q.rappelDebut && a.rappelLe <= q.rappelFin;
      if (today < p.rappelDebut) {
        // Avant la nouvelle fenêtre, le rappel de la reconduction précédente compte encore.
        if (p.n > 0 && !envoye(periodeN(a.debut, p.n - 1))) return alerte("oublie", "err", "Rappel oublié : résiliable à tout moment", true);
      } else if (!envoye(p)) {
        return today <= p.rappelFin
          ? alerte("a-envoyer", "warn", "Envoyer le rappel de reconduction avant le " + fr(p.rappelFin), true)
          : alerte("oublie", "err", "Rappel oublié : résiliable à tout moment", true);
      }
    }
    if (s.jours <= BIENTOT) return alerte("bientot", "info", "Fin de période dans " + s.jours + " j");
    return s;
  }

  /* Revenu ramené au mois : 10/12 du tarif quand l'année est payée d'avance. */
  const revenuMensuel = (a) => (Number(a.tarif) || 0) * (a.paiement === "annuel" ? MOIS_ANNUEL / 12 : 1);
  /* Compte dans le revenu récurrent : actif, ou en préavis tant que le contrat n'est pas terminé. */
  const compte = (a, today) => a.statut === "actif" || (a.statut === "preavis" && !(a.fin && a.fin < today));

  const api = { plusMois, plusJours, joursEntre, periode, periodeN, situation, revenuMensuel, compte, rappelDu, MOIS_ANNUEL };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Echeances = api;
})(typeof window !== "undefined" ? window : globalThis);
