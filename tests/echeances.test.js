/* Tests des échéances d'abonnement. Lancer : node --test tests/*.test.js */
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../Facturation/js/echeances.js");

const abo = (o) => Object.assign({ debut: "2026-12-01", statut: "actif", tarif: 99, paiement: "mensuel", rappelLe: "", fin: "" }, o);
const cle = (a, type, today) => { const s = E.situation(a, type, today); return s.alerte ? s.alerte.cle : null; };

test("ajout de mois : fin de mois et année bissextile", () => {
  assert.equal(E.plusMois("2027-01-31", 1), "2027-02-28");
  assert.equal(E.plusMois("2028-01-31", 1), "2028-02-29");
  assert.equal(E.plusMois("2027-01-15", -1), "2026-12-15");
  assert.equal(E.plusMois("2028-02-29", 12), "2029-02-28");
  assert.equal(E.plusMois("2028-02-29", 48), "2032-02-29");
});

test("première période : fin, date limite et fenêtre du rappel", () => {
  const p = E.periode("2026-12-01", "2026-12-21");
  assert.deepEqual([p.fin, p.limite, p.rappelDebut, p.rappelFin], ["2027-11-30", "2027-10-30", "2027-07-30", "2027-09-30"]);
});

test("la période change le jour anniversaire, pas la veille", () => {
  assert.equal(E.periode("2026-12-01", "2027-11-30").fin, "2027-11-30");
  assert.equal(E.periode("2026-12-01", "2027-12-01").fin, "2028-11-30");
  assert.equal(E.periode("2026-12-01", "2030-01-15").n, 3);
});

test("début un 29 février", () => {
  assert.equal(E.periode("2028-02-29", "2028-03-01").fin, "2029-02-27");
  assert.equal(E.periode("2028-02-29", "2031-06-01").fin, "2032-02-28");
});

test("avant le début : première période", () => {
  assert.equal(E.periode("2027-03-01", "2026-12-21").fin, "2028-02-29");
  assert.equal(cle(abo({ debut: "2027-03-01" }), "asso", "2026-12-21"), "a-venir");
});

test("rappel : bornes de la fenêtre", () => {
  const a = abo();
  assert.equal(cle(a, "asso", "2027-07-29"), null);
  assert.equal(cle(a, "asso", "2027-07-30"), "a-envoyer");
  assert.equal(cle(a, "part", "2027-09-30"), "a-envoyer");
  assert.equal(cle(a, "asso", "2027-10-01"), "oublie");
});

test("rappel envoyé à temps, trop tôt ou trop tard", () => {
  assert.equal(cle(abo({ rappelLe: "2027-08-15" }), "asso", "2027-09-01"), null);
  assert.equal(cle(abo({ rappelLe: "2027-08-15" }), "asso", "2027-10-05"), "bientot");
  assert.equal(cle(abo({ rappelLe: "2027-06-01" }), "asso", "2027-08-01"), "a-envoyer");
  assert.equal(cle(abo({ rappelLe: "2027-10-05" }), "asso", "2027-10-06"), "oublie");
});

test("après reconduction : le rappel de l'an passé ne vaut plus pour la période suivante", () => {
  const a = abo({ rappelLe: "2027-08-15" });
  assert.equal(cle(a, "asso", "2028-01-10"), null);
  assert.equal(cle(a, "asso", "2028-08-01"), "a-envoyer");
  assert.equal(cle(abo(), "asso", "2028-01-10"), "oublie");
});

test("client professionnel ou public : pas de rappel obligatoire", () => {
  assert.equal(cle(abo(), "pro", "2027-08-15"), null);
  assert.equal(cle(abo(), "pro", "2027-10-05"), "bientot");
  assert.equal(E.situation(abo(), "pro", "2027-10-01").jours, 60);
  assert.equal(cle(abo(), "pro", "2027-09-30"), null);
});

test("préavis, suspendu, résilié", () => {
  assert.equal(cle(abo({ statut: "preavis", fin: "2027-01-15" }), "asso", "2027-01-15"), "se-termine");
  assert.equal(cle(abo({ statut: "preavis", fin: "2027-01-15" }), "asso", "2027-01-16"), "termine");
  assert.equal(cle(abo({ statut: "suspendu" }), "asso", "2027-08-15"), null);
  assert.equal(cle(abo({ statut: "resilie" }), "asso", "2027-08-15"), null);
});

test("revenu récurrent", () => {
  assert.equal(E.revenuMensuel(abo()), 99);
  assert.equal(E.revenuMensuel(abo({ paiement: "annuel" })), 82.5);
  assert.equal(E.compte(abo({ statut: "suspendu" }), "2027-01-01"), false);
  assert.equal(E.compte(abo({ statut: "preavis", fin: "2027-01-15" }), "2027-01-15"), true);
  assert.equal(E.compte(abo({ statut: "preavis", fin: "2027-01-15" }), "2027-01-16"), false);
});
