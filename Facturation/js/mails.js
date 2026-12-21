/* =====================================================================
   Modèles de mails des abonnements : textes et remplissage (aucun affichage, aucun envoi).
   Séparé de app.js pour pouvoir être testé seul : node --test tests/*.test.js
   Un modèle contient des repères {client}, {montant}… remplacés par les données du contrat, du mois et de la facture.
   Une valeur vaut : un texte ; "" si elle est sans objet (sa ligne disparaît) ; null si elle manque
   (le mail affiche alors ce qu'il faut compléter entre crochets).
   ===================================================================== */
(function (root) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const E = node ? require("./echeances.js") : root.Echeances;
  const S = node ? require("./suivi-mois.js") : root.SuiviMois;
  const TRAIT = "━".repeat(30); // encadre un passage : voir html()

  const MODELES = [
    { id: "bienvenue", groupe: "Contrat", nom: "Bienvenue", quand: "À la signature du contrat.",
      objet: "Bienvenue – votre contrat de maintenance {formule}",
      message: `Bonjour,

Merci pour votre confiance ! Votre contrat de maintenance « {formule} » pour {client} démarre le {debut}.

Chaque mois, je m'occupe des mises à jour, des sauvegardes et de la surveillance de votre site, et je vous envoie un rapport d'intervention.
{heures_offertes}

Tarif : {tarif}. {tva}
{mois_offert}
Le contrat court jusqu'au {fin_periode}, puis se renouvelle automatiquement par périodes de 12 mois.

Pour toute demande, il suffit de répondre à ce mail.

À très bientôt,` },
    { id: "reconduction", groupe: "Contrat", nom: "Rappel de reconduction (L215-1)", quand: "Particuliers et associations : entre 3 mois et 1 mois avant la date limite de résiliation. À envoyer seul, sans autre sujet. Une fois parti, cliquez sur « ✓ Rappel envoyé » dans le registre.",
      objet: "Votre contrat de maintenance – reconduction au {reconduction}",
      message: `Bonjour,

Votre contrat de maintenance « {formule} » pour {client} arrive au terme de sa période en cours le {fin_periode}. Sans démarche de votre part, il sera reconduit automatiquement pour 12 mois à partir du {reconduction}, au tarif de {tarif}.

${TRAIT}
Vous pouvez refuser cette reconduction jusqu'au {limite}.
${TRAIT}

Si vous ne souhaitez pas le reconduire, il vous suffit de me l'indiquer par écrit, par simple réponse à ce mail, au plus tard à cette date.

Ce rappel vous est adressé conformément à l'article L215-1 du Code de la consommation. Je reste à votre disposition pour toute question ou pour faire le point sur votre site.

Bonne journée,` },
    { id: "hausse", groupe: "Contrat", nom: "Hausse de tarif", quand: "Au moins 2 mois avant la date anniversaire. Le nouveau tarif proposé est celui de la grille des formules, s'il est plus élevé.",
      objet: "Évolution du tarif de votre contrat de maintenance",
      message: `Bonjour,

Je vous informe qu'à compter du {reconduction}, date anniversaire de votre contrat, le tarif de votre formule « {formule} » passera de {tarif_mois} à {nouveau_tarif} par mois. Le contenu de votre formule reste identique.

[Raison de l'évolution, à adapter]

Comme le prévoit l'article 4 du contrat, si vous ne souhaitez pas poursuivre à ce tarif, vous pouvez résilier sans frais à cette date en me prévenant par écrit.

Merci pour votre confiance,` },
    { id: "resiliation", groupe: "Contrat", nom: "Confirmation de résiliation", quand: "À réception d'une demande de résiliation, après avoir passé l'abonnement en « Préavis reçu ».",
      objet: "Confirmation de résiliation – contrat de maintenance {client}",
      message: `Bonjour,

J'ai bien reçu votre demande de résiliation et je vous en confirme la prise en compte. Votre contrat de maintenance prendra fin le {fin_contrat}. Les interventions se poursuivent normalement d'ici là.

À la fin du contrat, je vous transmettrai tous les accès à votre site, à votre hébergement et à votre nom de domaine, ainsi que la dernière sauvegarde.

Merci pour votre confiance, et n'hésitez pas à revenir vers moi si vous avez besoin d'aide plus tard.

Bien cordialement,` },
    { id: "facture", groupe: "Facture", nom: "Envoi de la facture", quand: "Dès que la facture du mois est émise.",
      objet: "Facture {facture} – maintenance {mois} – {client}",
      message: `Bonjour,

Vous trouverez ci-joint la facture {facture}, d'un montant de {montant} :
{detail_facture}

Merci de procéder au règlement par virement avant le {echeance}.

Bonne journée,` },
    { id: "relance", groupe: "Facture", nom: "Rappel de paiement", quand: "Quand le paiement n'est pas arrivé après la date limite.",
      objet: "Rappel – facture {facture} de {mois}",
      message: `Bonjour,

Sauf erreur de ma part, je n'ai pas encore reçu le règlement de la facture {facture} ({montant}), attendu pour le {echeance}.

Pouvez-vous vérifier de votre côté ? Si le paiement est déjà parti, merci de ne pas tenir compte de ce message.

Belle journée,` },
    { id: "derniere", groupe: "Facture", nom: "Dernière relance", quand: "15 jours après le premier rappel, sans réponse.",
      objet: "Dernière relance – facture {facture} de {mois}",
      message: `Bonjour,

Je reviens vers vous au sujet de la facture {facture} ({montant}), attendue pour le {echeance} et toujours en attente de règlement malgré mon précédent rappel.

Comme le prévoit l'article 4 de notre contrat, sans paiement de votre part sous 8 jours, je devrai suspendre les interventions de maintenance sur votre site jusqu'au règlement. Des pénalités de retard peuvent aussi s'appliquer, comme indiqué sur la facture.

Si vous rencontrez une difficulté, n'hésitez pas à me répondre : nous trouverons une solution.

Cordialement,` },
    { id: "rapport", groupe: "Suivi", nom: "Rapport du mois", quand: "En fin de mois, après les interventions. Les travaux listés sont les tâches cochées dans le suivi.",
      objet: "Rapport de maintenance – {mois} – {client}",
      message: `Bonjour,

Voici le point sur la maintenance de votre site pour {mois} :
{travaux}

{commentaire}

{pieces_jointes}

N'hésitez pas à m'écrire si vous avez des demandes pour le mois prochain.

Bonne journée,` },
    { id: "depassement", groupe: "Suivi", nom: "Accord pour des heures en plus", quand: "Avant de faire des modifications au-delà du forfait : attendez l'accord écrit du client.",
      objet: "Votre demande de modifications – accord avant intervention",
      message: `Bonjour,

Merci pour votre demande. Les modifications souhaitées représentent environ [X] h de travail.

{heures_restantes} Le temps supplémentaire est facturé {heure_sup} de l'heure.

Pouvez-vous me confirmer votre accord par retour de mail ? Je m'en occupe dès réception.

Bonne journée,` }
  ];

  /* Repères utilisables dans un modèle, avec leur sens (aussi affiché entre crochets quand la valeur manque). */
  const REPERES = {
    client: "nom du client", formule: "formule", mois: "mois concerné", debut: "date de début", fin_periode: "fin de la période en cours",
    limite: "date limite de résiliation", reconduction: "date de reconduction", fin_contrat: "fin du contrat",
    tarif: "tarif, au mois ou à l'année", tarif_mois: "tarif mensuel", nouveau_tarif: "nouveau tarif", mois_offert: "phrase du 1er mois offert", tva: "mention de TVA",
    facture: "n° de facture", montant: "montant à payer", detail_facture: "lignes de la facture", echeance: "date limite de paiement",
    travaux: "travaux réalisés", commentaire: "commentaire du mois (saisi dans le rapport)", pieces_jointes: "phrase du rapport et de la facture joints", heures_offertes: "phrase des heures incluses", heures_restantes: "phrase des heures restantes", heure_sup: "tarif de l'heure en plus"
  };

  const n = (v) => Number(v) || 0;
  const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
  const eur = (v) => n(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\s/g, "\u00a0") + "\u00a0€";
  const heures = (v) => String(round2(n(v))).replace(".", ",") + " h";
  const fr = (iso) => (iso ? iso.split("-").reverse().join("/") : null);
  const TRAVAUX = {
    maj: () => "mises à jour du système, du thème et des extensions effectuées",
    sauvegardes: () => "sauvegardes hebdomadaires réalisées et vérifiées",
    surveillance: (l) => "surveillance de la disponibilité et de la sécurité" + (l.dispo === "" || l.dispo == null ? "" : " : site en ligne " + String(l.dispo).replace(".", ",") + " % du mois"),
    google: () => "fiche Google Business mise à jour",
    bilan: () => "bilan trimestriel réalisé (visites et recommandations)"
  };
  /* Tâches attendues ce mois-ci, hors envoi du rapport. */
  const attendues = (l) => S.ENTRETIEN.concat(l.cond.google ? ["google"] : [], S.avecBilan(l) ? ["bilan"] : []);

  /* « Vous trouverez ci-joint le rapport du mois et la facture… », selon ce qui part vraiment avec le mail du rapport. */
  function phraseJointe(ctx) {
    const j = joindre("rapport", ctx), d = ctx.doc;
    if (!j.rapport && !j.facture) return "";
    return "Vous trouverez ci-joint " + (j.rapport ? "le rapport du mois" : "") + (j.rapport && j.facture ? " et " : "")
      + (j.facture ? "la facture " + d.numero + ", d'un montant de " + eur(d.montant) + (d.etat === "late" ? ", attendue pour le " : ", à régler avant le ") + fr(d.echeance) : "") + ".";
  }

  /* ctx = { a: abonnement, l: ligne du mois, lignes: tout le suivi, client: nom, type: type de client, today,
             franchise, grille: tarif actuel de la formule,
             factureDue: une facture est attendue ce mois-ci,
             doc: null ou { id, numero, etat, montant, echeance, lignes: [{ desc, montant ou null }] } } */
  function valeurs(ctx) {
    const { a, l, doc } = ctx, p = a.debut ? E.periode(a.debut, ctx.today) : null;
    const annuel = a.paiement === "annuel", inclus = n(l.cond.heures), sup = S.heuresSup(l), mois = S.moisNom(l.mois);
    const faits = attendues(l).filter((k) => l.taches[k]).map((k) => "- " + TRAVAUX[k](l));
    if (inclus || n(l.heures)) {
      faits.push("- modifications de contenu : " + heures(l.heures) + (inclus ? " sur " + heures(inclus) + (inclus < 2 ? " incluse" : " incluses") : "")
        + (sup ? ", dont " + heures(sup) + " en plus (" + eur(sup * n(l.cond.heureSup)) + ", sur la facture de " + S.moisNom(S.moisFactureSup(a, l, ctx.lignes)) + ")" : ""));
    }
    const reste = round2(inclus - n(l.heures));
    return {
      client: ctx.client || null, formule: a.formule || null, mois, debut: fr(a.debut),
      fin_periode: p && fr(p.fin), limite: p && fr(p.limite), reconduction: p && fr(E.plusJours(p.fin, 1)),
      fin_contrat: fr(a.fin) || (p && fr(p.fin)),
      tarif: !n(a.tarif) ? null : annuel ? eur(n(a.tarif) * E.MOIS_ANNUEL) + " par an (" + E.MOIS_ANNUEL + " mois facturés pour 12)" : eur(a.tarif) + " par mois",
      tarif_mois: n(a.tarif) ? eur(a.tarif) : null,
      nouveau_tarif: n(ctx.grille) > n(a.tarif) ? eur(ctx.grille) : null,
      mois_offert: a.moisOffert ? "Votre premier mois est offert." : "",
      tva: ctx.franchise ? "TVA non applicable, art. 293 B du CGI." : "",
      facture: (doc && doc.numero) || null, montant: doc ? eur(doc.montant) : null, echeance: doc ? fr(doc.echeance) : null,
      detail_facture: doc && doc.lignes.length ? doc.lignes.map((x) => "- " + x.desc + (x.montant == null ? "" : " : " + eur(x.montant))).join("\n") : null,
      commentaire: String(l.commentaire || "").trim(), // facultatif : sans commentaire, la ligne disparaît
      pieces_jointes: phraseJointe(ctx),
      travaux: faits.length ? faits.join("\n") : null,
      heures_offertes: n(a.heures) ? "Votre formule inclut aussi " + heures(a.heures) + " de modifications de contenu par mois : il suffit de m'envoyer vos demandes." : "",
      heures_restantes: !inclus ? "Votre formule ne comprend pas d'heures de modification."
        : "Votre formule inclut " + heures(inclus) + " de modifications par mois" + (reste > 0 ? " ; il en reste " + heures(reste) + " pour " + mois + "." : ", déjà utilisées ce mois-ci."),
      heure_sup: n(l.cond.heureSup) ? eur(l.cond.heureSup) : null

    };
  }

  /* Remplace les repères. Une ligne qui ne contient que des repères sans objet disparaît.
     Un repère inconnu (faute de frappe dans un modèle modifié) reste visible tel quel. */
  function remplir(texte, vals) {
    const connu = (k) => Object.prototype.hasOwnProperty.call(vals, k);
    return texte.split("\n").map((ligne) => {
      const reperes = ligne.match(/\{\w+\}/g) || [];
      const out = ligne.replace(/\{(\w+)\}/g, (tout, k) => (!connu(k) ? tout : vals[k] === null ? "[" + (REPERES[k] || k) + "]" : vals[k]));
      return reperes.length && !out.trim() ? null : out.replace(/[ \t]+$/, "");
    }).filter((x) => x !== null).join("\n").replace(/\n{3,}/g, "\n\n");
  }
  /* Ce qui reste à compléter à la main : passages entre crochets et repères inconnus. */
  const aCompleter = (texte) => Array.from(new Set(texte.match(/\[[^\]\n]+\]|\{\w+\}/g) || []));

  /* PDF à joindre au brouillon Gmail : { facture, rapport, manques }. S'il manque quelque chose, aucun brouillon n'est créé.
     La facture accompagne le rapport tant qu'elle est à payer et n'est pas déjà partie dans un autre brouillon. */
  function joindre(id, ctx) {
    const { l, doc } = ctx, manques = [], aPayer = !!doc && !!doc.numero && (doc.etat === "issued" || doc.etat === "late");
    const pasPrete = !doc ? "la facture n'est pas créée ou reliée au mois" : doc.etat === "draft" ? "la facture est encore un brouillon, émettez-la d'abord" : doc.etat === "credited" ? "la facture a été annulée par un avoir" : "la facture est déjà payée";
    if (id === "facture" || id === "relance" || id === "derniere") {
      if (!aPayer) manques.push(pasPrete);
      return { facture: aPayer, rapport: false, manques };
    }
    if (id !== "rapport") return { facture: false, rapport: false, manques };
    if (!l.rapportPdf) manques.push("le PDF du rapport n'est pas encore créé");
    if (ctx.factureDue && !aPayer && !(doc && doc.etat === "paid")) manques.push(pasPrete);
    const dejaPartie = aPayer && Object.keys(l.brouillons || {}).some((k) => k !== "rapport" && l.brouillons[k].facture === doc.id);
    return { facture: aPayer && !dejaPartie, rapport: !!l.rapportPdf, manques };
  }

  /* Ce qui rendrait le mail faux ou prématuré. */
  function alertes(id, ctx) {
    const { a, l, doc } = ctx, out = [], p = a.debut ? E.periode(a.debut, ctx.today) : null, mois = S.moisNom(l.mois);
    if (id === "facture" || id === "relance" || id === "derniere") {
      if (!doc) out.push("Aucune facture n'est reliée à " + mois + " : créez-la ou reliez-la dans le suivi du mois.");
      else if (doc.etat === "draft") out.push("La facture est encore un brouillon : émettez-la d'abord, elle n'a pas de numéro.");
      else if (doc.etat === "credited") out.push("Cette facture a été annulée par un avoir.");
      else if (doc.etat === "paid") out.push("Cette facture est déjà payée.");
      else if (id !== "facture" && doc.etat !== "late") out.push("La date limite de paiement n'est pas encore passée.");
    }
    if (id === "reconduction" && p) {
      if (!E.rappelDu(ctx.type)) out.push("Ce rappel n'est obligatoire que pour un particulier ou une association.");
      if (a.statut !== "actif") out.push("L'abonnement n'est pas actif : il n'y a pas de reconduction à annoncer.");
      else if (ctx.today < p.rappelDebut) out.push("Trop tôt : à envoyer entre le " + fr(p.rappelDebut) + " et le " + fr(p.rappelFin) + ".");
      else if (ctx.today > p.rappelFin) out.push("Le délai légal est passé depuis le " + fr(p.rappelFin) + " : le client pourra résilier à tout moment après la reconduction.");
    }
    if (id === "hausse" && p && ctx.today > E.plusMois(p.fin, -2)) out.push("Moins de 2 mois avant le " + fr(E.plusJours(p.fin, 1)) + " : c'est trop tard pour cette échéance.");
    if (id === "resiliation" && !a.fin) out.push("Passez d'abord l'abonnement en « Préavis reçu » : la date de fin affichée ici est celle de la période en cours.");
    if (id === "rapport") {
      const manque = attendues(l).filter((k) => !l.taches[k]).length;
      if (manque) out.push(manque + (manque > 1 ? " tâches ne sont pas cochées" : " tâche n'est pas cochée") + " pour " + mois + " : le mail n'en parle pas.");
    }
    return out;
  }

  /* Modèle proposé à l'ouverture. depuis = "registre" (le contrat) ou "suivi" (le mois). */
  function suggerer(ctx, depuis) {
    const { a, l, doc } = ctx;
    if (depuis === "registre") {
      if (a.statut === "preavis" || a.statut === "resilie") return "resiliation";
      const s = E.situation(a, ctx.type, ctx.today);
      if (s.alerte && s.alerte.cle === "a-envoyer") return "reconduction";
      if (a.debut && E.joursEntre(a.debut, ctx.today) <= 15) return "bienvenue";
    }
    if (doc && doc.etat === "late") return "relance";
    // Entretien terminé et rapport pas encore parti : c'est le rapport qui vient, sinon la facture.
    if (doc && doc.etat === "issued" && (l.taches.rapport || !attendues(l).every((k) => l.taches[k]))) return "facture";
    return "rapport";
  }

  /* Version mise en forme pour le presse-papiers : le passage entre deux traits devient un vrai cadre
     (l'article L215-1 demande la date limite « dans un encadré apparent »). */
  function html(texte) {
    const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    return "<div>" + esc(texte).replace(/\n?━{5,}\n([\s\S]*?)\n━{5,}\n?/g, (_, t) => `<table style="border-collapse:collapse"><tr><td style="border:2px solid #1B1F3B;padding:10px 14px"><b>${t}</b></td></tr></table>`).replace(/\n/g, "<br>") + "</div>";
  }

  const encadre = (texte) => /━{5}/.test(texte);

  const api = { MODELES, REPERES, valeurs, remplir, aCompleter, joindre, alertes, suggerer, encadre, html };
  if (node) module.exports = api;
  else root.Mails = api;
})(typeof window !== "undefined" ? window : globalThis);
