const test = require("node:test");
const assert = require("node:assert");
const M = require("../Facturation/js/mails.js");
const S = require("../Facturation/js/suivi-mois.js");

const abo = (o) => Object.assign({ id: "a", formule: "Gestion +", statut: "actif", tarif: 99, heures: 2, heureSup: 30, paiement: "mensuel", debut: "2026-12-01", fin: "", google: true }, o);
function ctx(a, o = {}) {
  const l = Object.assign(S.ligne(a, o.mois || "2026-12", "l"), o.ligne);
  return Object.assign({ a, l, lignes: [l], client: "Client Test", type: "asso", today: "2026-12-21", franchise: true, grille: 0, doc: null }, o.ctx);
}
const facture = (o) => Object.assign({ numero: "F2026-009", etat: "issued", montant: 174, echeance: "2026-12-05", lignes: [{ desc: "Abonnement", montant: 99 }, { desc: "Heures supplémentaires", montant: 75 }] }, o);
const mail = (id, c) => { const m = M.MODELES.find((x) => x.id === id), v = M.valeurs(c); return { objet: M.remplir(m.objet, v), message: M.remplir(m.message, v).replace(/\u00a0/g, " ") }; };

test("les modèles n'utilisent que des repères connus, et chaque repère a une valeur", () => {
  const vals = M.valeurs(ctx(abo()));
  assert.deepEqual(Object.keys(vals).sort(), Object.keys(M.REPERES).sort());
  M.MODELES.forEach((m) => (m.objet + m.message).replace(/\{(\w+)\}/g, (_, k) => assert.ok(k in vals, m.id + " : " + k)));
});
test("complet : seuls les passages prévus restent à compléter", () => {
  const c = ctx(abo(), { ligne: { taches: { maj: true } }, ctx: { doc: facture(), grille: 139 } });
  const reste = {};
  M.MODELES.forEach((m) => { const r = mail(m.id, c), t = M.aCompleter(r.objet + "\n" + r.message); if (t.length) reste[m.id] = t; });
  assert.deepEqual(reste, { hausse: ["[Raison de l'évolution, à adapter]"], depassement: ["[X]"] });
});
test("rapport : le commentaire est facultatif et apparaît s'il est saisi", () => {
  const r = mail("rapport", ctx(abo(), { ligne: { taches: { maj: true }, commentaire: " Horaires d'été mis à jour. " } }));
  assert.match(r.message, /Horaires d'été mis à jour\./);
  assert.deepEqual(M.aCompleter(r.message), []);
});
test("facture : montant, numéro et lignes viennent de la facture", () => {
  const r = mail("facture", ctx(abo(), { ctx: { doc: facture() } }));
  assert.equal(r.objet, "Facture F2026-009 – maintenance décembre 2026 – Client Test");
  assert.match(r.message, /174,00 € :\n- Abonnement : 99,00 €\n- Heures supplémentaires : 75,00 €\n\nMerci .* avant le 05\/12\/2026/);
});
test("facture absente ou brouillon : passages entre crochets et alerte", () => {
  assert.match(mail("facture", ctx(abo())).message, /\[n° de facture\].*\[montant à payer\]/);
  assert.match(M.alertes("facture", ctx(abo()))[0], /Aucune facture/);
  assert.match(M.alertes("facture", ctx(abo(), { ctx: { doc: facture({ numero: "", etat: "draft" }) } }))[0], /brouillon/);
  assert.match(M.alertes("relance", ctx(abo(), { ctx: { doc: facture({ etat: "paid" }) } }))[0], /déjà payée/);
  assert.deepEqual(M.alertes("relance", ctx(abo(), { ctx: { doc: facture({ etat: "late" }) } })), []);
});
test("reconduction : dates du contrat, encadré, tarif annuel", () => {
  const c = ctx(abo({ paiement: "annuel" }), { ctx: { today: "2027-08-15" } }), r = mail("reconduction", c);
  assert.match(r.objet, /01\/12\/2027/);
  assert.match(r.message, /990,00 € par an \(10 mois facturés pour 12\)/);
  assert.match(r.message, /━\nVous pouvez refuser cette reconduction jusqu'au 30\/10\/2027\.\n━/);
  assert.match(M.html(r.message), /<td style="border:2px[^>]*><b>Vous pouvez refuser/);
  assert.ok(!M.html(r.message).includes("━"));
  assert.deepEqual(M.alertes("reconduction", c), []);
  assert.match(M.alertes("reconduction", ctx(abo()))[0], /Trop tôt : à envoyer entre le 30\/07\/2027 et le 30\/09\/2027/);
  assert.match(M.alertes("reconduction", ctx(abo(), { ctx: { today: "2027-10-10" } }))[0], /délai légal/);
});
test("bienvenue : les phrases sans objet disparaissent sans laisser de trou", () => {
  const r = mail("bienvenue", ctx(abo({ heures: 0 })));
  assert.match(r.message, /rapport d'intervention\.\n\nTarif : 99,00 € par mois\. TVA non applicable, art\. 293 B du CGI\.\nLe contrat court/);
  assert.match(mail("bienvenue", ctx(abo({ moisOffert: true }))).message, /premier mois est offert/);
});
test("rapport : tâches cochées, heures en plus et mois de leur facture", () => {
  const c = ctx(abo(), { ligne: { taches: { maj: true, surveillance: true }, dispo: 99.95, heures: 3.5 } }), t = mail("rapport", c).message;
  assert.match(t, /- mises à jour .*\n- surveillance .* : site en ligne 99,95 % du mois\n- modifications de contenu : 3,5 h sur 2 h incluses, dont 1,5 h en plus \(45,00 €, sur la facture de janvier 2027\)/);
  assert.ok(!/sauvegardes/.test(t));
  assert.match(M.alertes("rapport", c)[0], /^3 tâches/); // sauvegardes, fiche Google, bilan de décembre
});
test("dépassement : phrase selon les heures incluses et déjà utilisées", () => {
  const t = (h, u) => mail("depassement", ctx(abo({ heures: h }), { ligne: { heures: u } })).message;
  assert.match(t(0, 0), /ne comprend pas d'heures/);
  assert.match(t(2, 0.5), /il en reste 1,5 h pour décembre 2026/);
  assert.match(t(2, 2), /déjà utilisées ce mois-ci\. Le temps supplémentaire est facturé 30,00 € de l'heure/);
});
test("hausse : tarif de la grille s'il est plus élevé, sinon à compléter ; délai de 2 mois", () => {
  assert.match(mail("hausse", ctx(abo(), { ctx: { grille: 139 } })).message, /de 99,00 € à 139,00 € par mois/);
  assert.match(mail("hausse", ctx(abo(), { ctx: { grille: 99 } })).message, /à \[nouveau tarif\] par mois/);
  assert.equal(M.alertes("hausse", ctx(abo(), { ctx: { today: "2027-10-15" } })).length, 1);
  assert.equal(M.alertes("hausse", ctx(abo())).length, 0);
});
test("résiliation : fin du contrat saisie", () => {
  assert.match(mail("resiliation", ctx(abo({ statut: "preavis", fin: "2027-03-31" }))).message, /prendra fin le 31\/03\/2027/);
  assert.equal(M.alertes("resiliation", ctx(abo())).length, 1);
});
test("modèle proposé selon la situation", () => {
  const s = (a, o, d) => M.suggerer(ctx(a, o), d);
  assert.equal(s(abo({ statut: "preavis", fin: "2027-11-30" }), {}, "registre"), "resiliation");
  assert.equal(s(abo(), { ctx: { today: "2027-08-15" } }, "registre"), "reconduction");
  assert.equal(s(abo(), { ctx: { today: "2026-12-05" } }, "registre"), "bienvenue");
  assert.equal(s(abo(), { ctx: { doc: facture({ etat: "late" }) } }, "suivi"), "relance");
  assert.equal(s(abo(), { ctx: { doc: facture() } }, "suivi"), "facture");
  assert.equal(s(abo(), {}, "suivi"), "rapport");
});
test("repère inconnu gardé visible ; texte du client échappé dans la version mise en forme", () => {
  assert.equal(M.remplir("Bonjour {nmo}", M.valeurs(ctx(abo()))), "Bonjour {nmo}");
  assert.deepEqual(M.aCompleter("Bonjour {nmo}"), ["{nmo}"]);
  assert.equal(M.html("<b>A & B</b>\nx"), "<div>&lt;b&gt;A &amp; B&lt;/b&gt;<br>x</div>");
});

/* ---------- Pièces jointes du brouillon Gmail ---------- */
const pdf = { rapportPdf: { chemin: "x.pdf", date: "2026-12-20T10:00:00" } };
const jointes = (id, ligne, o) => { const r = M.joindre(id, ctx(abo(), { ligne, ctx: o })); return [r.facture, r.rapport, r.manques.length]; };
test("rapport : la facture due part avec, sinon le rapport seul", () => {
  assert.deepEqual(jointes("rapport", pdf, { factureDue: true, doc: facture({ id: "f" }) }), [true, true, 0]);
  assert.deepEqual(jointes("rapport", pdf, { factureDue: false }), [false, true, 0]);
  assert.deepEqual(jointes("rapport", pdf, { factureDue: true, doc: facture({ id: "f", etat: "paid" }) }), [false, true, 0]);
});
test("rapport : facture due mais absente, brouillon ou annulée, ou PDF manquant : rien n'est créé", () => {
  assert.deepEqual(jointes("rapport", pdf, { factureDue: true }), [false, true, 1]);
  assert.deepEqual(jointes("rapport", pdf, { factureDue: true, doc: facture({ numero: "", etat: "draft" }) }), [false, true, 1]);
  assert.deepEqual(jointes("rapport", pdf, { factureDue: true, doc: facture({ etat: "credited" }) }), [false, true, 1]);
  assert.deepEqual(jointes("rapport", {}, { factureDue: false }), [false, false, 1]);
});
test("rapport : une facture déjà partie dans un autre brouillon n'est pas jointe deux fois", () => {
  const l = Object.assign({ brouillons: { facture: { date: "2026-12-02", facture: "f" } } }, pdf);
  assert.deepEqual(jointes("rapport", l, { factureDue: true, doc: facture({ id: "f" }) }), [false, true, 0]);
  assert.deepEqual(jointes("rapport", Object.assign({}, l, { brouillons: { rapport: { facture: "f" } } }), { factureDue: true, doc: facture({ id: "f" }) }), [true, true, 0]);
});
test("facture et relances : la facture est obligatoire ; mails de contrat : aucune pièce jointe", () => {
  ["facture", "relance", "derniere"].forEach((id) => {
    assert.deepEqual(jointes(id, {}, { doc: facture() }), [true, false, 0]);
    assert.deepEqual(jointes(id, {}, {}), [false, false, 1]);
    assert.deepEqual(jointes(id, {}, { doc: facture({ etat: "paid" }) }), [false, false, 1]);
  });
  assert.deepEqual(jointes("bienvenue", {}, {}), [false, false, 0]);
});
test("rapport : le texte n'annonce que ce qui est joint", () => {
  const texte = (ligne, o) => mail("rapport", ctx(abo(), { ligne: Object.assign({ taches: { maj: true } }, ligne), ctx: o })).message;
  assert.match(texte(pdf, { factureDue: true, doc: facture() }), /ci-joint le rapport du mois et la facture F2026-009, d'un montant de 174,00 €, à régler avant le 05\/12\/2026\./);
  assert.match(texte(pdf, { factureDue: true, doc: facture({ etat: "late" }) }), /attendue pour le 05\/12\/2026/);
  assert.match(texte(pdf, {}), /ci-joint le rapport du mois\./);
  assert.doesNotMatch(texte({}, {}), /ci-joint|\n\n\n/);
});
