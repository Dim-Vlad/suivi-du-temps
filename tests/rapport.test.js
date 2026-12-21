/* Tests du rapport mensuel. Lancer : node --test tests/*.test.js */
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../Facturation/js/suivi-mois.js");
const R = require("../Facturation/js/rapport.js");

const lig = (o, cond) => Object.assign(S.ligne(Object.assign({ id: "a1", formule: "Gestion", tarif: 59, heures: 1, heureSup: 30, paiement: "mensuel", google: false }, cond), "2026-11", "l1"), o);
const fini = { maj: true, sauvegardes: true, surveillance: true };
const reponse = (o) => ({ lighthouseResult: Object.assign({
  categories: { performance: { score: 0.905 }, accessibility: { score: 1 }, "best-practices": { score: 0.78 }, seo: { score: 0 } },
  audits: { "largest-contentful-paint": { numericValue: 2449.6 } } }, o) });

test("adresse du site", () => {
  assert.equal(R.adresse("exemple.fr"), "https://exemple.fr/");
  assert.equal(R.adresse(" http://www.exemple.fr/accueil "), "http://www.exemple.fr/accueil");
  assert.equal(R.adresse("exemple.fr:8080"), "https://exemple.fr:8080/");
  ["", null, "mon site", "localhost", "ftp://exemple.fr", "javascript:alert(1)", "https://moi:secret@exemple.fr"].forEach((s) => assert.equal(R.adresse(s), "", String(s)));
});

test("lecture de la réponse de Google", () => {
  assert.deepEqual(R.lire(reponse(), "2026-12-01"), { date: "2026-12-01", perf: 91, access: 100, pratiques: 78, seo: 0, lcp: 2.4 });
});

test("mesure incomplète ou en erreur : refusée, jamais un faux zéro", () => {
  assert.throws(() => R.lire({}, "x"), /incomplète/);
  assert.throws(() => R.lire(reponse({ audits: {} }), "x"), /incomplète/);
  assert.throws(() => R.lire(reponse({ categories: { performance: { score: null } } }), "x"), /incomplète/);
  assert.throws(() => R.lire(reponse({ runtimeError: { code: "NO_FCP" } }), "x"), /charger le site/);
});

test("seuils de Google", () => {
  assert.deepEqual([90, 89, 50, 49].map(R.niveau), ["bon", "moyen", "moyen", "faible"]);
  assert.deepEqual([2.5, 2.6, 4, 4.1].map(R.niveauLcp), ["bon", "moyen", "moyen", "faible"]);
});

test("travaux : seulement ce qui est coché", () => {
  assert.deepEqual(R.contenu(lig({ taches: { maj: true, rapport: true } })).travaux, ["Mises à jour du site"]);
  assert.equal(R.contenu(lig({})).google, null);
  const g = R.contenu(lig({ mois: "2026-12", taches: Object.assign({ google: true, bilan: true }, fini) }, { google: true }));
  assert.equal(g.travaux.length, 5);
  assert.match(g.google, /bilan du trimestre/);
});

test("phrase sur les heures", () => {
  const h = (heures, incluses) => R.contenu(lig({ heures }, { heures: incluses })).heures;
  assert.equal(h(0, 0), "Aucune modification demandée ce mois-ci.");
  assert.equal(h(0, 1), "Aucune modification demandée ce mois-ci (1 h incluse).");
  assert.equal(h(1.5, 2), "1,5 h de modifications sur 2 h incluses.");
  assert.equal(h(3, 2), "3 h de modifications sur 2 h incluses, dont 1 h en plus.");
  assert.equal(h(1, 0), "1 h de modifications, hors formule.");
});

test("ce qui manque avant de générer", () => {
  assert.deepEqual(R.manques(lig({ taches: fini, dispo: 0 }), "exemple.fr"), []); // 0 % est une vraie valeur
  assert.equal(R.manques(lig({}), "").length, 3);
  assert.equal(R.manques(lig({ mois: "2026-12", taches: fini, dispo: 100 }, { google: true }), "exemple.fr").length, 3); // fiche, bilan non coché, bilan vide
});

test("bilan trimestriel : chiffres, évolution, recommandations", () => {
  const g = { google: true };
  assert.equal(R.bilan(lig({ mois: "2026-11", bilanTrim: { vues: 10 } }, g)), null); // pas une fin de trimestre
  assert.equal(R.bilan(lig({ mois: "2026-12", bilanTrim: { vues: "", recommandations: "  " } }, g)), null); // rien de rempli
  const avant = lig({ mois: "2026-09", bilanTrim: { vues: 200, appels: 4, note: 4.5, avis: 2 } }, g);
  const b = R.bilan(lig({ mois: "2026-12", bilanTrim: { vues: 250, appels: 4, clics: 0, note: 4.7, avis: 3, recommandations: "- Ajouter des photos\n\n• Publier une actualité" } }, g), avant);
  assert.equal(b.periode, "octobre à décembre 2026");
  assert.ok(b.compare);
  const c = Object.fromEntries(b.chiffres.map((x) => [x.cle, x]));
  assert.deepEqual(Object.keys(c), ["vues", "appels", "clics", "avis", "note"]); // 0 clic est une vraie valeur
  assert.equal(c.vues.evol, "+25 %");
  assert.equal(c.appels.evol, "stable");
  assert.equal(c.clics.evol, "");
  assert.equal(c.avis.evol, ""); // nouveaux avis : pas de pourcentage
  assert.equal(c.note.val, "4,7 / 5");
  assert.equal(c.note.evol, "+0,2");
  assert.deepEqual(b.recommandations, ["Ajouter des photos", "Publier une actualité"]);
  const r = R.contenu(lig({ mois: "2026-12", taches: Object.assign({ google: true, bilan: true }, fini), bilanTrim: { vues: 1 } }, g));
  assert.match(r.google, /détaillé ci-dessous/);
  assert.equal(R.manques(lig({ mois: "2026-12", taches: Object.assign({ google: true, bilan: true }, fini), dispo: 100, bilanTrim: { vues: 1 } }, g), "exemple.fr").length, 0);
});

test("nom du fichier, sans doublon", () => {
  const l = lig({});
  assert.equal(R.titre(l, "Client A", "https://www.exemple.fr/x"), "Rapport 2026-11 - Client A - exemple.fr");
  assert.equal(R.titre(l, "Client A", "exemple.fr", ["rapport 2026-11 - client a - exemple.fr"]), "Rapport 2026-11 - Client A - exemple.fr (2)");
});
