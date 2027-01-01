/* Tests du suivi mensuel des abonnements. Lancer : node --test tests/*.test.js */
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../Facturation/js/suivi-mois.js");

const abo = (o) => Object.assign({ id: "a", debut: "2026-12-01", statut: "actif", formule: "Gestion", tarif: 59, heures: 1, heureSup: 30, paiement: "mensuel", google: false, fin: "" }, o);
const lig = (a, mois, o) => Object.assign(S.ligne(a, mois, a.id + mois), o);
const montant = (a, l, all) => S.facture(a, l, all || [l]).montant;

test("mois : ajout et passage d'année", () => {
  assert.equal(S.moisPlus("2026-12", 1), "2027-01");
  assert.equal(S.moisPlus("2027-01", -1), "2026-12");
});

test("abonnements concernés selon le statut et les dates", () => {
  assert.equal(S.concerne(abo(), "2026-11"), false);
  assert.equal(S.concerne(abo(), "2026-12"), true);
  assert.equal(S.concerne(abo({ statut: "suspendu" }), "2026-12"), false);
  assert.equal(S.concerne(abo({ statut: "resilie" }), "2026-12"), false);
  const p = abo({ statut: "preavis", fin: "2027-11-30" });
  assert.equal(S.concerne(p, "2027-11"), true);
  assert.equal(S.concerne(p, "2027-12"), false);
});

test("les mois passés en suspension ne sont pas rattrapés à la reprise", () => {
  const a = abo({ repriseLe: "2027-03-10" });
  assert.equal(S.concerne(a, "2027-02"), false);
  assert.equal(S.concerne(a, "2027-03"), true);
});

test("préparer deux fois ne crée pas de doublon", () => {
  const abos = [abo(), abo({ id: "b" })], lignes = [];
  S.aPreparer(abos, lignes, "2026-12").forEach((a) => lignes.push(S.ligne(a, "2026-12", a.id)));
  assert.equal(lignes.length, 2);
  assert.equal(S.aPreparer(abos, lignes, "2026-12").length, 0);
});

test("rattrapage des mois passés sans ouvrir l'application", () => {
  assert.deepEqual(S.moisARattraper([], "2026-12"), ["2026-12"]);
  assert.deepEqual(S.moisARattraper([{ mois: "2026-11" }], "2027-02"), ["2026-12", "2027-01", "2027-02"]);
  assert.deepEqual(S.moisARattraper([{ mois: "2027-01" }], "2026-12"), ["2026-12"]);
});

test("paiement mensuel : facture chaque mois, premier mois offert", () => {
  const a = abo({ moisOffert: true });
  assert.equal(montant(a, lig(a, "2026-12")), 0);
  assert.equal(montant(a, lig(a, "2027-01")), 59);
});

test("paiement annuel : facture au mois anniversaire seulement", () => {
  const a = abo({ paiement: "annuel" });
  assert.equal(montant(a, lig(a, "2026-12")), 590);
  assert.equal(montant(a, lig(a, "2027-01")), 0);
  assert.equal(montant(a, lig(a, "2027-12")), 590);
  const o = abo({ paiement: "annuel", moisOffert: true }); // année déjà facturée : rien le premier mois
  assert.equal(montant(o, lig(o, "2026-12")), 0);
  assert.equal(montant(o, lig(o, "2027-12")), 590);
});

test("contrat commencé en cours de mois : 12 factures, pas 13", () => {
  const a = abo({ debut: "2026-12-21", statut: "preavis", fin: "2027-12-20" });
  assert.equal(montant(a, lig(a, "2027-11")), 59);
  assert.equal(montant(a, lig(a, "2027-12")), 0);
});

test("heures en plus : facturées le mois suivant, au tarif signé", () => {
  const a = abo({ paiement: "annuel" });
  const l1 = lig(a, "2027-01", { heures: 2.5 }), l2 = lig(a, "2027-02"), all = [l1, l2];
  assert.equal(S.heuresSup(l1), 1.5);
  assert.equal(montant(a, l1, all), 0);
  const f = S.facture(a, l2, all);
  assert.equal(f.montant, 45);
  assert.deepEqual(f.sup, [{ mois: "2027-01", heures: 1.5, pu: 30, montant: 45 }]);
  assert.equal(S.heuresSup(lig(a, "2027-03", { heures: 0.5 })), 0); // non utilisées : pas reportées
});

const total = (b) => b.lignes.reduce((t, x) => t + x.qte * x.pu, 0);

test("brouillon mensuel : abonnement du mois et heures en plus du mois précédent, à payer au plus tard le 9", () => {
  const a = abo({ site: "exemple.fr" }), l1 = lig(a, "2026-12", { heures: 3 }), l2 = lig(a, "2027-01"), all = [l1, l2];
  const b = S.brouillon(a, l2, all);
  assert.equal(b.objet, "Abonnement Gestion — janvier 2027");
  assert.deepEqual([b.periodeDu, b.periodeAu, b.echeance], ["2027-01-01", "2027-01-31", "2027-01-09"]);
  assert.deepEqual(b.lignes.map((x) => [x.desc, x.qte, x.unite, x.pu]), [
    ["Abonnement Gestion — janvier 2027", 1, "mois", 59],
    ["Heures supplémentaires — décembre 2026", 2, "h", 30]
  ]);
  assert.equal(total(b), montant(a, l2, all));
});

test("brouillon annuel : 10 mois facturés pour une période de 12", () => {
  const a = abo({ paiement: "annuel" }), b = S.brouillon(a, lig(a, "2027-12"), []);
  assert.deepEqual([b.objet, b.periodeDu, b.periodeAu, b.echeance], ["Abonnement annuel Gestion", "2027-12-01", "2028-11-30", ""]);
  assert.deepEqual([b.lignes[0].qte, b.lignes[0].pu, total(b)], [10, 59, 590]);
});

test("brouillon d'heures seules : client annuel hors mois anniversaire", () => {
  const a = abo({ paiement: "annuel" }), l1 = lig(a, "2027-01", { heures: 2.5 }), l2 = lig(a, "2027-02");
  const b = S.brouillon(a, l2, [l1, l2]);
  assert.deepEqual([b.objet, b.periodeDu, b.periodeAu], ["Heures supplémentaires — janvier 2027", "2027-01-01", "2027-01-31"]);
  assert.deepEqual([b.lignes.length, total(b)], [1, 45]);
});

test("brouillon : période d'un contrat commencé en cours de mois, arrêtée à la fin du contrat", () => {
  const a = abo({ debut: "2026-12-21" });
  assert.deepEqual([S.brouillon(a, lig(a, "2027-02"), []).periodeDu, S.brouillon(a, lig(a, "2027-02"), []).periodeAu], ["2027-02-21", "2027-03-20"]);
  const fini = abo({ debut: "2026-12-21", statut: "preavis", fin: "2027-02-28" });
  assert.equal(S.brouillon(fini, lig(fini, "2027-02"), []).periodeAu, "2027-02-28");
});

test("aucun brouillon quand rien n'est à facturer", () => {
  const a = abo({ moisOffert: true });
  assert.equal(S.brouillon(a, lig(a, "2026-12"), []), null);
});

test("dernier mois ou suspension : les heures en plus du mois sont facturées tout de suite", () => {
  const fini = abo({ statut: "preavis", fin: "2027-11-30" });
  assert.equal(montant(fini, lig(fini, "2027-11", { heures: 2 })), 59 + 30);
  const pause = abo({ statut: "suspendu" });
  assert.equal(montant(pause, lig(pause, "2027-03", { heures: 2 })), 59 + 30);
});

test("mois de la facture qui porte les heures en plus", () => {
  const a = abo(), l = lig(a, "2026-12", { heures: 3 });
  assert.equal(S.moisFactureSup(a, l, [l]), "2027-01");
  assert.equal(S.moisFactureSup(abo({ statut: "suspendu" }), l, [l]), "2026-12");
  assert.equal(S.moisFactureSup(abo({ statut: "preavis", fin: "2026-12-31" }), l, [l]), "2026-12");
  assert.equal(S.moisFactureSup(a, l, [l, lig(a, "2027-03")]), "2026-12"); // mois suivant sans ligne : suspension passée
});

test("changer de tarif ne réécrit pas une ligne déjà créée", () => {
  const a = abo(), l = lig(a, "2027-01");
  a.tarif = 79;
  assert.equal(montant(a, l), 59);
});

test("ordre des états", () => {
  const a = abo({ google: true }), l = lig(a, "2026-12"), t = l.taches;
  assert.equal(S.etat(l, true, "aucune"), "entretien");
  t.maj = t.sauvegardes = t.surveillance = true;
  assert.equal(S.etat(l, true, "aucune"), "google");
  t.google = true;
  assert.equal(S.etat(l, true, "aucune"), "bilan"); // décembre : fin de trimestre
  t.bilan = true;
  assert.equal(S.etat(l, true, "aucune"), "facturer");
  assert.equal(S.etat(l, true, "attente"), "rapport");
  t.rapport = true;
  assert.equal(S.etat(l, true, "attente"), "paiement");
  assert.equal(S.etat(l, true, "payee"), "termine");
  assert.equal(S.etat(l, false, "aucune"), "termine");
});

test("bilan seulement avec la fiche Google, en fin de trimestre", () => {
  const g = abo({ google: true });
  assert.equal(S.avecBilan(lig(g, "2027-01")), false);
  assert.equal(S.avecBilan(lig(g, "2027-03")), true);
  assert.equal(S.avecBilan(lig(abo(), "2027-03")), false);
});

test("ligne vierge : rien de saisi", () => {
  const a = abo(), l = lig(a, "2027-01");
  assert.equal(S.vierge(l), true);
  l.taches.maj = true; assert.equal(S.vierge(l), false);
  l.taches.maj = false; l.dispo = 99.9; assert.equal(S.vierge(l), false);
  l.dispo = ""; assert.equal(S.vierge(l), true);
  l.commentaire = "Bonjour"; assert.equal(S.vierge(l), false);
});
