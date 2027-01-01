/* Tests des contrôles techniques repris dans le suivi. Lancer : node --test tests/*.test.js */
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../Facturation/js/suivi-mois.js");
const C = require("../Facturation/js/controles.js");

const lig = (o) => Object.assign(S.ligne({ id: "a1", formule: "Gestion", tarif: 59, heures: 1, paiement: "mensuel" }, "2027-01", "l1"), o);
const ctl = (o) => Object.assign({
  site: "https://www.exemple.fr", mois: "2027-01", date: "2027-02-05T09:00:00.000Z", faits: { maj: true, surveillance: true }, raisonMaj: "",
  sections: [{ titre: "Disponibilité", resultats: [{ statut: "ok", titre: "Pages accessibles", detail: "Toutes." }, { statut: "ok", titre: "Disponibilité sur la période", detail: "100 %" }] }, { titre: "Vide", resultats: [] }],
  actions: [{ texte: "Chart.js 1 → 2", enLigne: false }] }, o);

test("rapprochement par adresse, avec ou sans www, et par mois", () => {
  const c = ctl();
  assert.equal(C.trouver([c], "exemple.fr", "2027-01"), c);
  assert.equal(C.trouver([c], "https://exemple.fr/accueil", "2027-01"), c);
  assert.equal(C.trouver([c], "exemple.fr", "2027-02"), null);
  assert.equal(C.trouver([c], "autre.fr", "2027-01"), null);
  assert.equal(C.trouver([ctl({ site: "" })], "", "2027-01"), null);
});

test("fichiers abîmés ignorés, contrôle le plus récent choisi", () => {
  const b = ctl({ date: "2027-02-06T09:00:00.000Z" });
  assert.equal(C.trouver([null, ctl({ date: "hier" }), ctl({ sections: null }), ctl(), b], "exemple.fr", "2027-01"), b);
  assert.equal(C.trouver(null, "exemple.fr", "2027-01"), null);
});

test("coche ce qui est prouvé, jamais les sauvegardes", () => {
  const l = lig();
  assert.equal(C.integrer(l, ctl({ faits: { maj: true, surveillance: true, sauvegardes: true, rapport: true } })), true);
  assert.deepEqual(l.taches, { maj: true, surveillance: true });
  assert.equal(l.controle.sections.length, 1);
  assert.equal(S.vierge(lig({ controle: l.controle })), false);
});

test("mises à jour non prouvées : case laissée, raison gardée, puis cochée au contrôle suivant", () => {
  const l = lig();
  C.integrer(l, ctl({ faits: { maj: false, surveillance: true }, raisonMaj: "à mettre en ligne" }));
  assert.equal(l.taches.maj, undefined);
  assert.equal(l.controle.raisonMaj, "à mettre en ligne");
  C.integrer(l, ctl({ date: "2027-02-06T09:00:00.000Z" }));
  assert.equal(l.taches.maj, true);
});

test("une case décochée à la main le reste, et une case cochée à la main n'est jamais décochée", () => {
  const l = lig();
  C.integrer(l, ctl()); l.taches.surveillance = false;
  assert.equal(C.integrer(l, ctl()), false);
  assert.equal(C.integrer(l, ctl({ date: "2027-02-06T09:00:00.000Z" })), true);
  assert.equal(l.taches.surveillance, false);
  const m = lig({ taches: { maj: true } });
  C.integrer(m, ctl({ faits: { maj: false } }));
  assert.equal(m.taches.maj, true);
});

test("rapport déjà créé ou envoyé : son contrôle ne change plus", () => {
  const plusTard = ctl({ date: "2027-02-06T09:00:00.000Z" });
  const l = lig(); C.integrer(l, ctl()); l.rapportPdf = { chemin: "x.pdf", date: "2027-02-05" };
  assert.equal(C.integrer(l, plusTard), false);
  const m = lig(); C.integrer(m, ctl()); m.taches.rapport = true;
  assert.equal(C.integrer(m, plusTard), false);
  assert.equal(C.integrer(lig({ taches: { rapport: true } }), plusTard), true); // aucun contrôle encore : on le prend
});

test("rapport : un seul taux de disponibilité, mises à jour en attente annoncées comme telles", () => {
  const l = lig();
  assert.equal(C.contenu(l), null);
  C.integrer(l, ctl({ faits: { surveillance: true } }));
  assert.equal(C.contenu(l).sections[0].resultats.length, 2);
  assert.equal(C.contenu(l).actions[0].fait, false);
  l.dispo = 99.9; l.taches.maj = true;
  assert.deepEqual(C.contenu(l).sections[0].resultats.map((r) => r.titre), ["Pages accessibles"]);
  assert.equal(C.contenu(l).actions[0].fait, true);
});

test("synthèse : comptes des lignes affichées, chiffres du contrôle repris", () => {
  const l = lig();
  C.integrer(l, ctl({ synthese: { ref: "EX-MAINT-2027-01", periode: { du: "2027-01-05T09:00:00.000Z", au: "2027-02-05T09:00:00.000Z" }, pages: 8, tempsMoyen: 135.4, precedent: { attention: 2, critique: 0 } },
    sections: [{ titre: "A", resultats: [{ statut: "ok", titre: "Disponibilité sur la période" }, { statut: "ok", titre: "x" }, { statut: "attention", titre: "y" }, { statut: "info", titre: "z" }] }] }));
  const s = C.contenu(l).synthese;
  assert.deepEqual([s.total, s.ok, s.attention, s.critique, s.score, s.etat], [4, 2, 1, 0, 83, "Bon état général"]);
  assert.deepEqual([s.pages, s.tempsMoyen, s.precedent], [8, 135, { attention: 2, critique: 0 }]);
  assert.equal(C.reference(l, "exemple.fr"), "EX-MAINT-2027-01");
  l.dispo = 99;
  assert.deepEqual([C.contenu(l).synthese.total, C.contenu(l).synthese.ok], [3, 1]);
});

test("synthèse absente ou abîmée : comptes gardés, le reste vide, référence tirée du site", () => {
  const l = lig();
  C.integrer(l, ctl({ synthese: { ref: 3, periode: { du: "hier" }, pages: "8", precedent: { attention: -1 } } }));
  const s = C.contenu(l).synthese;
  assert.deepEqual([s.ref, s.periode, s.pages, s.tempsMoyen, s.precedent, s.score, s.etat], ["", null, null, null, null, 100, "Excellent état"]);
  delete l.controle.synthese;
  assert.equal(C.contenu(l).synthese.ok, 2);
  assert.equal(C.reference(l, "https://www.dg-dev.pro/"), "DGDEV-MAINT-2027-01");
  assert.equal(C.reference(lig(), ""), "MAINT-2027-01");
});
