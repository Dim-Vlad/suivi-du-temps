/* =====================================================================
   Facturation DG-Dev
   Devis, factures et avoirs pour l'EI DG-Dev, avec import des heures
   depuis « DG-Dev Gestion ».
   Deux modes :
   - intégré à DG-Dev Gestion (fenêtre Facturation, WebView2) : données
     enregistrées dans la base de DG-Dev Gestion, heures lues en direct ;
   - autonome (navigateur) : localStorage + lecture seule de suivitemps.db.
   Dans les deux cas : sauvegarde/restauration JSON.
   ===================================================================== */
(function () {
  "use strict";

  /* =================== Outils =================== */
  const STORE_KEY = "dgdev_facturation_v1";
  const DEFAULT_LOGO = "assets/logo-dg-dev.png";
  const euroFmt = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const euro = (n) => euroFmt.format(n || 0);
  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const num = (v) => { const n = parseFloat(String(v).replace(",", ".")); return isFinite(n) ? n : 0; };
  const fmtQte = (n) => (Math.round(n * 100) / 100).toLocaleString("fr-FR");
  const pad = (n) => String(n).padStart(2, "0");
  const isoLocal = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const todayISO = () => isoLocal(new Date());
  const frDate = (iso) => { if (!iso) return ""; const p = iso.slice(0, 10).split("-"); return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : iso; };
  const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + (n || 0)); return isoLocal(d); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const fmtHours = (h) => { const m = Math.round(h * 60); return Math.floor(m / 60) + " h " + pad(m % 60); };
  const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];

  function toast(msg, ms) {
    const t = document.createElement("div");
    t.className = "toast"; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), ms || 2200);
    return t;
  }
  /* Boîtes de dialogue au style de l'application (remplacent alert / confirm du navigateur).
     dialog() renvoie une promesse : true = bouton principal, false = annuler / Échap. */
  const DLG_ICONS = {
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-5M12 8h.01"/>',
    warn: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    danger: '<circle cx="12" cy="12" r="10"/><path d="M15 9l-6 6M9 9l6 6"/>',
    question: '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
  };
  function dialog(o) {
    const tone = o.tone || "info";
    const body = String(o.message || "").split("\n\n").map((block) => {
      const lines = block.split("\n"), items = lines.filter((l) => l.startsWith("• "));
      const text = lines.filter((l) => !l.startsWith("• ")).map(esc).join("<br>");
      return (text ? `<p>${text}</p>` : "") + (items.length ? `<ul>${items.map((l) => `<li>${esc(l.slice(2))}</li>`).join("")}</ul>` : "");
    }).join("");
    const back = document.createElement("div");
    back.className = "dlg-back";
    back.innerHTML = `<div class="dlg dlg-${tone}" role="alertdialog" aria-modal="true" aria-labelledby="dlgTitle">
      <div class="dlg-main"><span class="dlg-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${DLG_ICONS[tone] || DLG_ICONS.info}</svg></span>
        <div class="dlg-text"><h2 id="dlgTitle">${esc(o.title || "")}</h2>${body}</div></div>
      <div class="dlg-foot">${o.cancel ? `<button class="btn" data-r="0">${esc(o.cancel)}</button>` : ""}<button class="btn ${tone === "danger" && o.cancel ? "btn-solid-danger" : "btn-primary"}" data-r="1">${esc(o.ok || "OK")}</button></div></div>`;
    const prev = document.activeElement;
    document.body.appendChild(back);
    return new Promise((resolve) => {
      const close = (r) => { document.removeEventListener("keydown", onKey, true); back.parentNode && back.parentNode.removeChild(back); if (prev && prev.focus) prev.focus(); resolve(r); };
      const onKey = (ev) => {
        if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(false); }
        else if (ev.key === "Enter" && ev.target.tagName !== "BUTTON") { ev.preventDefault(); close(true); }
        else if (ev.key === "Tab") { // garde le focus dans la boîte
          const bs = $$("button", back), i = bs.indexOf(document.activeElement);
          ev.preventDefault(); bs[(i + (ev.shiftKey ? bs.length - 1 : 1)) % bs.length].focus();
        }
      };
      document.addEventListener("keydown", onKey, true);
      $$("[data-r]", back).forEach((b) => b.addEventListener("click", () => close(b.dataset.r === "1")));
      back.addEventListener("mousedown", (ev) => { if (ev.target === back && !o.cancel) close(true); });
      $('[data-r="1"]', back).focus();
    });
  }
  /* Message simple : le ton se déduit du texte (« impossible » → erreur). */
  const notify = (message, o) => {
    const err = /impossible|échec/i.test(message);
    return dialog(Object.assign({ message, tone: err ? "danger" : "warn", title: err ? "Une erreur est survenue" : "Attention" }, o));
  };
  /* Confirmation : true si l'utilisateur valide. */
  const ask = (title, message, o) => dialog(Object.assign({ title, message, tone: "question", ok: "Confirmer", cancel: "Annuler" }, o));

  function autoGrow(el) { el.style.height = "auto"; el.style.height = (el.scrollHeight + 2) + "px"; }
  function growAll(root) { $$("textarea", root).forEach(autoGrow); }
  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type || "application/json" }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* =================== Pont avec DG-Dev Gestion (mode intégré) ===================
     La page envoie {id, method, params} ; la fenêtre répond {id, result} ou {id, error}. */
  const HOST = window.chrome && window.chrome.webview ? window.chrome.webview : null;
  const EMBEDDED = !!HOST;
  let rpcSeq = 0;
  const rpcWait = new Map();
  if (HOST) {
    HOST.addEventListener("message", (ev) => {
      const m = ev.data, w = m && rpcWait.get(m.id);
      if (!w) return;
      rpcWait.delete(m.id);
      if (m.error) w.reject(new Error(m.error)); else w.resolve(m.result);
    });
    document.documentElement.classList.add("embedded");
  }
  function rpc(method, params) {
    if (!HOST) return Promise.reject(new Error("Disponible uniquement dans DG-Dev Gestion"));
    return new Promise((resolve, reject) => {
      const id = ++rpcSeq;
      rpcWait.set(id, { resolve, reject });
      HOST.postMessage({ id, method, params: params || {} });
    });
  }

  /* =================== Données =================== */
  const TYPES = {
    facture: { label: "Facture", prefix: "F" },
    devis: { label: "Devis", prefix: "D" },
    avoir: { label: "Avoir", prefix: "A" }
  };
  /* Unités proposées (lignes de document et catalogue de prestations). */
  const UNITS = ["h", "jour", "demi-journée", "forfait", "mois", "an", "unité", "page", "lot", ""];
  function unitOptions(cur) {
    cur = cur || "";
    const list = UNITS.includes(cur) ? UNITS : UNITS.concat([cur]);
    return list.map((u) => `<option value="${esc(u)}" ${u === cur ? "selected" : ""}>${esc(u) || "—"}</option>`).join("");
  }
  /* Suivi financier : catégorie et type de chaque ligne. Listes par défaut, modifiables dans les Réglages. */
  const SHEET_CATS = ["Développement web", "Dépannage et montage", "Vente de matériel"];
  const SHEET_TYPES = ["Création", "Option", "Abonnement", "Intervention", "Formation"];
  const listOf = (txt, def) => { const l = String(txt || "").split("\n").map((x) => x.trim()).filter(Boolean); return l.length ? l : def; };
  /* Réglages en cours de saisie (non enregistrés) : null hors de la page Réglages. */
  let setDraft = null;
  const em = () => setDraft || store.emetteur;
  const sheetCats = () => listOf(em().sheetCats, SHEET_CATS);
  const sheetTypes = () => listOf(em().sheetTypes, SHEET_TYPES);
  const lineCat = (l) => (l && l.cat) || em().sheetCat || sheetCats()[0];
  const lineTyp = (l) => (l && l.typ) || em().sheetType || sheetTypes()[0];
  const venteCats = () => listOf(em().venteCats, []);
  /* Taux en % de l'encaissé, par catégorie : cotisations URSSAF (formation pro comprise)
     et versement libératoire de l'impôt. Valeurs 2026, modifiables dans les Réglages. */
  const DEFAULT_TAUX = {
    "Développement web": { u: 25.8, vl: 2.2 },      // prestations libérales (BNC)
    "Dépannage et montage": { u: 21.5, vl: 1.7 },   // prestations artisanales (BIC)
    "Vente de matériel": { u: 12.4, vl: 1 }         // ventes de marchandises (BIC)
  };
  const listOptions = (list, cur) => (cur && !list.includes(cur) ? list.concat([cur]) : list)
    .map((v) => `<option ${v === cur ? "selected" : ""}>${esc(v)}</option>`).join("");
  /* Catégorie et type qui pèsent le plus (en montant) dans un document : pour les lignes d'acompte. */
  function mainCls(doc) {
    const m = new Map();
    (doc.lignes || []).forEach((l) => { const k = lineCat(l) + "\u0001" + lineTyp(l); m.set(k, (m.get(k) || 0) + Math.abs(lineAmount(l))); });
    const best = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    const [cat, typ] = best ? best[0].split("\u0001") : [lineCat(), lineTyp()];
    return { cat, typ };
  }
  /* Types de clients. Tout ce qui n'est pas « part » est un client professionnel (B2B). */
  const CLIENT_TYPES = [
    ["pro", "Entreprise / société"],
    ["ei", "Entrepreneur individuel / micro-entreprise"],
    ["liberal", "Profession libérale"],
    ["asso", "Association"],
    ["public", "Administration / collectivité"],
    ["part", "Particulier"]
  ];
  const clientTypeLabel = (t) => (CLIENT_TYPES.find((x) => x[0] === (t || "pro")) || CLIENT_TYPES[0])[1];
  /* Nature de l'opération (mention obligatoire sur les factures depuis la réforme de 2026). */
  const NATURES = ["Prestation de services", "Livraison de biens", "Mixte : livraison de biens et prestation de services"];
  /* Les 3 catégories légales, plus les libellés ajoutés dans Réglages (un par ligne). */
  function natureList(cur) {
    const perso = String(em().naturesPerso || "").split("\n").map((s) => s.trim()).filter(Boolean);
    const list = NATURES.concat(perso.filter((n) => !NATURES.includes(n)));
    if (cur && !list.includes(cur)) list.push(cur); // libellé retiré des Réglages mais encore utilisé
    return list;
  }
  const natureOptions = (cur) => natureList(cur).map((n) => `<option ${n === cur ? "selected" : ""}>${esc(n)}</option>`).join("");
  const natureText = (n) => n.charAt(0).toLowerCase() + n.slice(1);
  /* Nature déduite des catégories des lignes : catégories « ventes » (Réglages) = biens, les autres = services.
     Renvoie null tant que le document n'a aucune ligne (on garde alors la nature par défaut). */
  function natureFromLines(doc) {
    const all = doc.lignes || [];
    const filled = all.filter((l) => String(l.desc || "").trim() || num(l.pu) !== 0);
    const lines = filled.length ? filled : all;
    if (!lines.length) return null;
    const vente = venteCats();
    const nbBiens = lines.filter((l) => vente.includes(lineCat(l))).length;
    return nbBiens === 0 ? NATURES[0] : nbBiens === lines.length ? NATURES[1] : NATURES[2];
  }
  /* Nature automatique sauf si elle a été choisie à la main (natureAuto === false). */
  const natureIsAuto = (doc) => doc.natureAuto !== false;
  function applyAutoNature(doc) {
    if (!natureIsAuto(doc)) return;
    doc.nature = natureFromLines(doc) || store.emetteur.natureOperation || NATURES[0];
  }
  /* Options du champ de l'éditeur : « Automatique : … » en tête, puis les natures à choisir à la main. */
  function docNatureOptions(doc) {
    const auto = natureFromLines(doc) || store.emetteur.natureOperation || NATURES[0];
    const isAuto = natureIsAuto(doc);
    return `<option value="__auto" ${isAuto ? "selected" : ""}>Automatique : ${esc(natureText(auto))}</option>`
      + natureList(doc.nature).map((n) => `<option ${!isAuto && n === doc.nature ? "selected" : ""}>${esc(n)}</option>`).join("");
  }

  /* Formules d'abonnement proposées au départ ; la grille se modifie dans l'onglet Abonnements. */
  const HEURE_SUP = 30; // tarif d'une heure de modification supplémentaire, en euros
  const defaultFormules = () => [
    { id: uid(), nom: "Entretien", tarif: 25, heures: 0, heureSup: HEURE_SUP, detail: "Mises à jour, sauvegardes hebdomadaires, surveillance, rapport mensuel, remise en ligne après panne" },
    { id: uid(), nom: "Gestion", tarif: 59, heures: 1, heureSup: HEURE_SUP, detail: "Entretien + 1 h de modifications par mois, assistance prioritaire (48 h ouvrées)" },
    { id: uid(), nom: "Gestion +", tarif: 99, heures: 2, heureSup: HEURE_SUP, detail: "Gestion + 2 h de modifications par mois, fiche Google Business, bilan trimestriel", google: true }
  ];
  function defaults() {
    return {
      version: 1,
      emetteur: {
        nom: "",
        tagline: "DG-Dev · Développeur web",
        adresse: "",
        siret: "",
        tvaIntra: "",
        email: "contact@dg-dev.pro",
        tel: "",
        site: "dg-dev.pro",
        iban: "",
        bic: "",
        banque: "",
        logo: "",
        regime: "franchise",
        tauxTva: 20,
        delaiJours: 30,
        validiteDevis: 30,
        acomptePct: 30,
        natureOperation: "Prestation de services",
        conditions: "Paiement par virement bancaire.",
        mentions: "",
        assurance: "",
        plafondCA: 83600,      // plafond micro des prestations de services
        plafondVente: 203100,  // plafond micro global (ventes + services)
        seuilTva: 37500,       // franchise de TVA : prestations de services
        seuilTvaVente: 85000,  // franchise de TVA : global (ventes + services)
        seuilTvaMaj: 41250,    // seuil majoré services : au-delà, TVA due dès le jour du dépassement
        seuilTvaVenteMaj: 93500, // seuil majoré global
        venteCats: "Vente de matériel", // catégories comptées comme ventes de marchandises
        sheetUrl: "",
        sheetKey: "",
        sheetCat: "",
        sheetType: "",
        sheetCats: "",
        sheetTypes: "",
        taux: JSON.parse(JSON.stringify(DEFAULT_TAUX))
      },
      clients: [],
      prestations: [
        { id: uid(), libelle: "Développement web", detail: "", unite: "h", pu: 35 },
        { id: uid(), libelle: "Création de site vitrine", detail: "Conception, intégration, mise en ligne", unite: "forfait", pu: 0 },
        { id: uid(), libelle: "Maintenance mensuelle", detail: "Mises à jour, sauvegardes, support", unite: "mois", pu: 0 }
      ],
      prestaGroupes: [],  // groupes du catalogue, dans l'ordre d'affichage : [nom] (chaque prestation porte le sien dans « groupe »)
      docs: [],
      sheetQueue: [],
      achats: [],         // registre des achats : { id, date, fournisseur, desc, nature, piece, mode, montant, tva }
      charges: [],        // charges de fonctionnement : { id, libelle, fournisseur, cat, freq, montant, debut, fin }
      formules: defaultFormules(), // grille des abonnements : { id, nom, tarif, heures, heureSup, detail, google }
      abonnements: [],    // registre : { id, clientId, formuleId, formule, statut, tarif, heures, heureSup, paiement, debut, fin, site, moisOffert, rappelLe, suspenduLe, repriseLe, google, notes }
      suiviMensuel: [],   // une ligne par abonnement et par mois : { id, abonnementId, mois: "AAAA-MM", cond, taches, heures, dispo, factureId, brouillons: { modèle: { date, facture } }, controle (voir controles.js) }
      mails: {},          // modèles de mails modifiés seulement : { idDuModele: { objet, message } } (textes d'origine dans mails.js)
      suivi: {},          // par année : { vl, reserve, report, vire: [12 montants] }
      lastBackup: null
    };
  }

  /* Complète des données lues (base, localStorage ou sauvegarde) avec les valeurs par défaut. */
  function normalize(d) {
    const def = defaults();
    d.emetteur = Object.assign(def.emetteur, d.emetteur || {});
    d.clients = d.clients || []; d.prestations = d.prestations || []; d.docs = d.docs || [];
    // Un groupe porté par une prestation existe toujours dans la liste, même si celle-ci manque ou est incomplète.
    d.prestaGroupes = [...new Set((d.prestaGroupes || []).concat(d.prestations.map((p) => p.groupe)).filter(Boolean))];
    d.sheetQueue = d.sheetQueue || [];
    d.suivi = d.suivi || {};
    d.achats = d.achats || [];
    d.charges = d.charges || [];
    d.formules = d.formules || def.formules;
    d.abonnements = d.abonnements || [];
    d.suiviMensuel = d.suiviMensuel || [];
    d.mails = d.mails || {};
    // Données d'avant le suivi mensuel : la fiche Google et le bilan font partie de « Gestion + ».
    const gestionPlus = (nom) => /gestion\s*\+/i.test(nom || "");
    d.formules.forEach((f) => { if (f.google === undefined) f.google = gestionPlus(f.nom); });
    d.abonnements.forEach((a) => { if (a.google === undefined) a.google = gestionPlus(a.formule); });
    // Brouillons créés avant la v1.2 : le nombre de sessions et les heures réelles sortent
    // du détail imprimé et passent dans les données internes de la ligne (rapport d'heures).
    d.docs.forEach((doc) => {
      if (doc.statut !== "brouillon") return;
      (doc.lignes || []).forEach((l) => {
        const m = /\s·\s(\d+) session\(s\) · (\d+) h (\d+) réelles/.exec(l.detail || "");
        if (!m) return;
        l.tt = l.tt || { sessions: +m[1], reel: round2(+m[2] + +m[3] / 60) };
        l.detail = l.detail.replace(m[0], "");
      });
    });
    return d;
  }
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      return raw ? normalize(JSON.parse(raw)) : defaults();
    } catch (e) { console.error(e); return defaults(); }
  }
  // En mode intégré, les données arrivent de DG-Dev Gestion au démarrage (voir en bas du fichier).
  let store = EMBEDDED ? defaults() : load();
  let storeReady = !EMBEDDED;

  /* Ce que DG-Dev Gestion enregistre : les données, plus les sessions reprises sur
     une facture (numéro, ou « brouillon ») pour son récap « déjà facturé / à facturer ». */
  function hostPayload() {
    const sessions = {};
    store.docs.forEach((d) => {
      if (d.type === "facture") (d.sessions || []).forEach((s) => { sessions[s] = d.numero || "brouillon"; });
    });
    return { json: JSON.stringify(store), sessions };
  }
  let saveTimer = null;
  /* Bouton « Enregistrer » : valide le champ en cours puis enregistre tout de suite (l'enregistrement reste aussi automatique). */
  function saveNow(msg) {
    if (document.activeElement && app.contains(document.activeElement)) document.activeElement.blur();
    save(true); toast(msg || "✓ Enregistré");
  }
  function save(now) {
    clearTimeout(saveTimer);
    const write = () => {
      saveTimer = null;
      if (EMBEDDED) {
        if (storeReady) rpc("saveStore", hostPayload()).catch((e) => toast("⚠ Enregistrement impossible : " + e.message, 5000));
        return;
      }
      try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); }
      catch (e) { toast("⚠ Enregistrement impossible : " + e.message, 5000); }
    };
    if (now) write(); else saveTimer = setTimeout(write, 250);
  }
  if (!EMBEDDED) window.addEventListener("beforeunload", (ev) => { save(true); if (setDraft && settingsDirty()) { ev.preventDefault(); ev.returnValue = ""; } });

  const getDoc = (id) => store.docs.find((d) => d.id === id);
  const getClient = (id) => store.clients.find((c) => c.id === id);

  /* =================== Calculs =================== */
  function docRegime(doc) { return doc.tva || { regime: store.emetteur.regime, taux: store.emetteur.tauxTva }; }
  /* Remise propre à une ligne : en % (0 à 100) ou en euros sur le montant de la ligne. */
  function lineRemisePct(l) { return Math.min(Math.max(num(l.remise), 0), 100); }
  function lineGross(l) { return round2(num(l.qte) * num(l.pu)); }
  function lineRemise(l) {
    const g = lineGross(l);
    if (l.remiseType === "eur") return g > 0 ? Math.min(round2(Math.max(num(l.remise), 0)), g) : 0;
    const r = lineRemisePct(l);
    return r ? round2(g * r / 100) : 0;
  }
  function lineAmount(l) { return round2(lineGross(l) - lineRemise(l)); }
  /* Remise globale du document : en % ou en euros, calculée sur les lignes positives
     (les lignes négatives, comme un acompte déjà versé, ne sont pas remisées). */
  function remiseOf(doc) {
    const v = num(doc.remiseVal);
    if (!(v > 0)) return 0;
    const base = round2(doc.lignes.reduce((s, l) => s + Math.max(0, lineAmount(l)), 0));
    return doc.remiseType === "eur" ? Math.min(round2(v), base) : round2(base * Math.min(v, 100) / 100);
  }
  /* Reprend la remise habituelle du client si le document n'en a pas encore. */
  function applyClientRemise(doc) {
    const cl = getClient(doc.clientId);
    if (!cl || !(num(cl.remisePct) > 0) || num(doc.remiseVal) > 0 || doc.acompteDe || doc.statut !== "brouillon") return;
    doc.remiseVal = num(cl.remisePct); doc.remiseType = "pct";
    doc.remiseLib = doc.remiseLib || (cl.type === "asso" ? "Tarif association" : "");
    toast("Remise habituelle du client appliquée : " + fmtQte(doc.remiseVal) + " %");
  }
  function remiseLabel(doc) {
    const v = num(doc.remiseVal);
    return "Remise" + (doc.remiseType === "eur" ? "" : " " + fmtQte(Math.min(v, 100)) + " %") + (doc.remiseLib ? " — " + doc.remiseLib : "");
  }
  function totals(doc) {
    const sign = doc.type === "avoir" ? -1 : 1;
    const brut = round2(doc.lignes.reduce((s, l) => s + lineAmount(l), 0));
    const remise = remiseOf(doc);
    const ht = round2(brut - remise);
    const r = docRegime(doc);
    const tva = r.regime === "tva" ? round2(ht * num(r.taux) / 100) : 0;
    return { brut: sign * brut, remise: sign * remise, ht: sign * ht, tva: sign * tva, ttc: sign * round2(ht + tva), regime: r.regime, taux: num(r.taux) };
  }

  /* Statut d'affichage : clé CSS + libellé. */
  /* Avoirs émis sur une facture (montant négatif) et ce qu'il en reste à encaisser. */
  function creditOf(f) {
    return round2(store.docs.reduce((t, d) => t + (d.type === "avoir" && d.statut !== "brouillon" && d.refId === f.id ? totals(d).ttc : 0), 0));
  }
  const netDue = (f) => round2(totals(f).ttc + creditOf(f));
  function status(doc) {
    const today = todayISO();
    if (doc.statut === "brouillon") return { key: "draft", label: "Brouillon" };
    if (doc.type === "devis") {
      if (doc.statut === "accepte") return { key: "accepted", label: "Accepté" };
      if (doc.statut === "refuse") return { key: "refused", label: "Refusé" };
      if (doc.echeance && doc.echeance < today) return { key: "late", label: "Expiré" };
      return { key: "sent", label: "Envoyé" };
    }
    if (doc.statut === "payee") return { key: "paid", label: doc.type === "avoir" ? "Remboursé" : "Payée" };
    // Facture non payée entièrement annulée par ses avoirs : plus rien à encaisser, donc ni « Émise » ni « En retard ».
    if (doc.type === "facture" && netDue(doc) <= 0) return { key: "credited", label: "Annulée (avoir)" };
    if (doc.type === "facture" && doc.echeance && doc.echeance < today) return { key: "late", label: "En retard" };
    return { key: "issued", label: "Émise" };
  }
  const badge = (doc) => { const s = status(doc); return `<span class="badge ${s.key}">${esc(s.label)}</span>`; };

  function nextNumber(type, dateISO) {
    const year = (dateISO || todayISO()).slice(0, 4), p = TYPES[type].prefix;
    const re = new RegExp("^" + p + year + "-(\\d+)$");
    let max = 0;
    store.docs.forEach((d) => { if (d.type === type) { const m = (d.numero || "").match(re); if (m) max = Math.max(max, +m[1]); } });
    return p + year + "-" + String(max + 1).padStart(3, "0");
  }
  function clientOf(doc) { return doc.client || getClient(doc.clientId) || null; }
  function emetteurOf(doc) { return doc.emetteur || store.emetteur; }
  function docTitle(doc) { return TYPES[doc.type].label + (doc.numero ? " " + doc.numero : " (brouillon)"); }

  /* Sessions de DG-Dev Gestion déjà reprises dans un document (hors document exclu). */
  function reservedSessions(exceptDocId) {
    const set = new Set();
    store.docs.forEach((d) => { if (d.id !== exceptDocId && d.type === "facture") (d.sessions || []).forEach((s) => set.add(s)); });
    return set;
  }

  /* =================== Navigation =================== */
  const app = $("#app");
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
  window.addEventListener("hashchange", route);
  /* Bandeau d'actions fixe (.page-head.sticky) : se cale sous la barre d'outils ; la colonne de gauche de l'éditeur dessous. */
  (function stickyHeads() {
    const css = document.documentElement.style, tb = $(".toolbar");
    let head = null;
    const measure = () => {
      css.setProperty("--tb-h", (tb ? tb.offsetHeight : 0) + "px");
      css.setProperty("--ph-h", (head && head.isConnected ? head.offsetHeight : 0) + "px");
    };
    const ro = new ResizeObserver(measure);
    if (tb) ro.observe(tb);
    addEventListener("scroll", () => { if (head) head.classList.toggle("stuck", scrollY > 4); }, { passive: true });
    new MutationObserver(() => {
      const h = $(".page-head.sticky", app);
      if (h === head) return;
      if (head) ro.unobserve(head);
      head = h; if (head) ro.observe(head);
      measure();
    }).observe(app, { childList: true });
  })();
  function route() {
    const h = location.hash.replace(/^#\/?/, "");
    const [view, id] = h.split("/");
    if (setDraft && view !== "reglages") {
      if (settingsDirty()) {
        ask("Enregistrer les réglages ?", "Vous avez modifié des réglages sans les enregistrer.", { ok: "Enregistrer", cancel: "Ne pas enregistrer" })
          .then((ok) => { if (ok) commitSettings(); setDraft = null; route(); });
        return;
      }
      setDraft = null;
    }
    let nav = view;
    closeModal();
    if (view === "doc" && getDoc(id)) { nav = "documents"; renderEditor(getDoc(id)); }
    else if (view === "documents") renderDocs();
    else if (view === "clients") renderClients(id);
    else if (view === "prestations") renderPrestations();
    else if (view === "reglages") renderSettings();
    else if (view === "suivi") renderSuivi();
    else if (view === "achats") renderAchats();
    else if (view === "abonnements") renderAbonnements();
    else if (view === "rapport" && store.suiviMensuel.some((l) => l.id === id && smAbo(l))) { nav = "abonnements"; renderRapport(store.suiviMensuel.find((l) => l.id === id)); }
    else { nav = "tableau-de-bord"; renderDashboard(); }
    $$("#nav a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === "#/" + nav));
    window.scrollTo(0, 0);
  }

  $("#btnNewFacture").addEventListener("click", () => go("#/doc/" + newDoc("facture").id));
  $("#btnNewDevis").addEventListener("click", () => go("#/doc/" + newDoc("devis").id));
  /* Thème : dans l'application, DG-Dev Gestion le change pour toutes ses fenêtres et le garde.
     Ouverte seule dans un navigateur, la page le garde dans ce navigateur (data-theme sur <html>). */
  const THEME_KEY = "dgdev_theme";
  if (!EMBEDDED && localStorage.getItem(THEME_KEY)) document.documentElement.dataset.theme = localStorage.getItem(THEME_KEY);
  $("#btnTheme").addEventListener("click", () => {
    if (EMBEDDED) return void rpc("toggleTheme").catch((e) => toast("⚠ " + e.message));
    const actuel = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const t = actuel === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = t;
    localStorage.setItem(THEME_KEY, t);
  });
  if (EMBEDDED) {
    const b = $("#btnTimeTracker");
    b.hidden = false;
    b.addEventListener("click", () => rpc("openTimeTracker").catch((e) => toast("⚠ " + e.message)));
  }

  function newDoc(type, from) {
    const e = store.emetteur, date = todayISO();
    const doc = {
      id: uid(), type, numero: "", statut: "brouillon", date,
      echeance: addDays(date, type === "devis" ? num(e.validiteDevis) || 30 : num(e.delaiJours) || 30),
      clientId: "", objet: "", periodeDu: "", periodeAu: "",
      lignes: [], notes: "", conditions: e.conditions || "", nature: e.natureOperation || NATURES[0],
      tva: { regime: e.regime, taux: num(e.tauxTva) },
      sessions: [], refId: "", creeLe: new Date().toISOString()
    };
    if (from) {
      doc.clientId = from.clientId; doc.objet = from.objet; doc.periodeDu = from.periodeDu; doc.periodeAu = from.periodeAu;
      doc.lignes = from.lignes.map((l) => Object.assign({}, l, { id: uid() }));
      doc.notes = from.notes; doc.tva = Object.assign({}, docRegime(from));
      if (from.nature) doc.nature = from.nature;
      if (from.natureAuto === false) doc.natureAuto = false;
      if (num(from.remiseVal) > 0) { doc.remiseVal = from.remiseVal; doc.remiseType = from.remiseType || "pct"; doc.remiseLib = from.remiseLib || ""; }
      if (type === "devis" && from.type === "devis" && from.acomptePct != null) doc.acomptePct = from.acomptePct;
    }
    if (type === "devis" && doc.acomptePct == null) doc.acomptePct = num(e.acomptePct);
    if (!from && type === "facture") doc.lignes.push({ id: uid(), desc: "", detail: "", qte: 1, unite: "h", pu: 0 });
    if (!from && type === "devis") doc.lignes.push({ id: uid(), desc: "", detail: "", qte: 1, unite: "forfait", pu: 0 });
    store.docs.push(doc); save(true);
    return doc;
  }

  /* =================== Tableau de bord =================== */
  let dashYear = new Date().getFullYear();
  let importProject = null; // projet à présélectionner dans l'import (bouton de DG-Dev Gestion)
  let pendingImport = null; // ouvre l'import une fois l'éditeur affiché
  let autoDraft = null;     // brouillon créé pour cet import, retiré s'il reste vide
  function renderDashboard() {
    const y = String(dashYear), e = store.emetteur;
    const issued = store.docs.filter((d) => d.statut !== "brouillon");
    const factures = issued.filter((d) => d.type !== "devis");
    let facture = 0, encaisse = 0, aEncaisser = 0, nbRetard = 0, devisAttente = 0, nbDevis = 0;
    const byMonth = MONTHS.map(() => ({ f: 0, e: 0 }));
    factures.forEach((d) => {
      const T = totals(d), t = T.ht; // chiffre d'affaires : HT ; reste à encaisser : TTC
      if (d.date.slice(0, 4) === y) { facture += t; byMonth[+d.date.slice(5, 7) - 1].f += t; }
      if (d.statut === "payee" && d.paiement && d.paiement.date.slice(0, 4) === y) { encaisse += t; byMonth[+d.paiement.date.slice(5, 7) - 1].e += t; }
      if (d.statut === "emise" && d.type === "facture") { aEncaisser += Math.max(0, netDue(d)); if (status(d).key === "late") nbRetard++; }
    });
    issued.filter((d) => d.type === "devis" && d.statut === "envoye" && status(d).key !== "late").forEach((d) => { devisAttente += totals(d).ttc; nbDevis++; });
    const years = new Set([String(new Date().getFullYear())]);
    store.docs.forEach((d) => years.add(d.date.slice(0, 4)));
    const late = factures.filter((d) => d.type === "facture" && status(d).key === "late").sort((a, b) => a.echeance.localeCompare(b.echeance));
    const meter = (v, max) => { const p = max > 0 ? v / max : 0; return `<div class="meter ${p >= 1 ? "over" : p >= .85 ? "warn" : ""}"><span style="width:${Math.min(100, Math.max(0, p * 100)).toFixed(1)}%"></span></div>`; };
    // Encaissé de l'année réparti par activité (catégorie de chaque ligne) : ventes de marchandises / services.
    const vCats = venteCats();
    let encVente = 0;
    factures.forEach((d) => {
      if (d.statut !== "payee" || !d.paiement || d.paiement.date.slice(0, 4) !== y) return;
      sheetRows(d).forEach((r) => { if (vCats.includes(r[3])) encVente += r[5]; });
    });
    encVente = round2(encVente);
    const encServ = round2(encaisse - encVente);
    const seuil = (lbl, v, max) => `<div><label>${lbl} : ${euro(v)} / ${euro(num(max))}</label>${meter(v, num(max))}</div>`;
    // Franchise de TVA : la jauge va jusqu'au seuil majoré ; entre les deux seuils, orange (TVA due au 1er janvier suivant).
    const seuilTva = (lbl, v, base, maj) => {
      base = num(base); maj = Math.max(num(maj), base);
      const p = maj > 0 ? v / maj : 0, cls = v > maj ? "over" : v > base ? "warn" : p >= .85 ? "warn" : "";
      const etat = v > maj ? " · seuil majoré dépassé : TVA due depuis le jour du dépassement" : v > base ? " · seuil dépassé : TVA due à partir du 1er janvier suivant" : "";
      return `<div><label>${lbl} : ${euro(v)} / ${euro(base)} (majoré ${euro(maj)})${etat}</label><div class="meter ${cls}"><span style="width:${Math.min(100, Math.max(0, p * 100)).toFixed(1)}%"></span></div></div>`;
    };
    const alertes = aboAlertes(), restes = smRestes();
    const backupOld = store.docs.length && (!store.lastBackup || (Date.now() - new Date(store.lastBackup)) > 30 * 864e5);

    app.innerHTML = `
      <div class="page-head">
        <h2>Tableau de bord</h2>
        <select id="dashYear" style="width:auto">${[...years].sort().reverse().map((yy) => `<option ${yy === y ? "selected" : ""}>${yy}</option>`).join("")}</select>
        <div class="spacer"></div>
        <button class="btn" id="dashImport">⏱ Facturer des heures suivies</button>
      </div>
      ${!e.siret ? `<div class="notice warn" style="margin-bottom:14px">Votre SIRET n'est pas renseigné : il est obligatoire sur les factures. <a href="#/reglages">Compléter les réglages</a>.</div>` : ""}
      ${backupOld && !EMBEDDED ? `<div class="notice warn" style="margin-bottom:14px">Vos données ne sont stockées que dans ce navigateur. ${store.lastBackup ? "Dernière sauvegarde le " + frDate(store.lastBackup) + "." : "Aucune sauvegarde pour l'instant."} <a href="#/reglages">Faire une sauvegarde</a>.</div>` : ""}
      <div class="kpis">
        <div class="kpi"><div class="k-lbl">Encaissé en ${y}</div><div class="k-val">${euro(encaisse)}</div><div class="k-sub">base du chiffre d'affaires micro</div></div>
        <div class="kpi"><div class="k-lbl">Facturé en ${y}</div><div class="k-val">${euro(facture)}</div><div class="k-sub">factures émises moins avoirs</div></div>
        <div class="kpi"><div class="k-lbl">À encaisser</div><div class="k-val">${euro(aEncaisser)}</div><div class="k-sub">${nbRetard ? `<span style="color:var(--danger)">${nbRetard} facture(s) en retard</span>` : "aucun retard"}</div></div>
        <div class="kpi"><div class="k-lbl">Devis en attente</div><div class="k-val">${euro(devisAttente)}</div><div class="k-sub">${nbDevis} devis envoyé(s)</div></div>
      </div>
      ${alertes.length || restes.length ? `<div class="panel panel-abos" style="margin-bottom:18px">
        <div class="panel-head">Abonnements à suivre</div>
        <table class="table">${restes.map((r) => `<tr class="click" data-goabo="${r.mois}"><td><b>Suivi ${deMois(r.mois)}</b></td><td${r.mois < moisCourant() ? ` style="color:var(--warn); font-weight:600"` : ""}>${r.nb} abonnement${r.nb > 1 ? "s" : ""} à terminer</td></tr>`).join("")}${alertes.map(({ a, s }) => `<tr class="click" data-goabo><td><b>${esc((getClient(a.clientId) || {}).nom || "—")}</b><div class="sub">${esc(a.formule || "")}</div></td><td>${alerteHtml(s.alerte)}</td></tr>`).join("")}</table>
      </div>` : ""}
      <div class="grid2">
        <div class="panel">
          <div class="panel-head">Seuils ${y} (sur l'encaissé)</div>
          <div class="panel-body">
            <div class="seuil-grp">Plafond micro-entreprise</div>
            ${seuil("Prestations de services", encServ, e.plafondCA)}
            ${seuil("Total ventes + services" + (encVente ? " (dont ventes " + euro(encVente) + ")" : ""), encaisse, e.plafondVente)}
            ${e.regime === "franchise" ? `<div class="seuil-grp">Franchise de TVA</div>
            ${seuilTva("Prestations de services", encServ, e.seuilTva, e.seuilTvaMaj)}
            ${seuilTva("Total ventes + services", encaisse, e.seuilTvaVente, e.seuilTvaVenteMaj)}` : ""}
            <div class="hint">Activité mixte : la part « services » a son propre plafond, et le total ventes + services ne doit pas dépasser celui des ventes. Ventes = lignes de catégorie ${vCats.length ? vCats.map((c) => "« " + esc(c) + " »").join(", ") : "(aucune)"}. Montants modifiables dans les Réglages : vérifiez les seuils en vigueur sur urssaf.fr.</div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head">Factures en retard</div>
          ${late.length ? `<table class="table">${late.map((d) => `<tr class="click" data-open="${d.id}"><td>${esc(d.numero)}<div class="sub">${esc((clientOf(d) || {}).nom || "—")}</div></td><td class="sub">échue le ${frDate(d.echeance)}</td><td class="r num">${euro(netDue(d))}</td></tr>`).join("")}</table>` : `<div class="empty">Aucune facture en retard.</div>`}
        </div>
      </div>
      <div class="panel" style="margin-top:18px">
        <div class="panel-head">Détail mensuel ${y}</div>
        <table class="table">
          <thead><tr><th>Mois</th><th class="r">Facturé</th><th class="r">Encaissé</th></tr></thead>
          <tbody>${byMonth.map((m, i) => `<tr><td>${MONTHS[i]}</td><td class="r num">${m.f ? euro(m.f) : "—"}</td><td class="r num">${m.e ? euro(m.e) : "—"}</td></tr>`).join("")}
          <tr class="su-total"><td>Total ${y}</td><td class="r num">${euro(facture)}</td><td class="r num">${euro(encaisse)}</td></tr></tbody>
        </table>
      </div>`;
    $$("[data-goabo]").forEach((tr) => tr.addEventListener("click", () => { smMois = tr.dataset.goabo === moisCourant() ? "" : tr.dataset.goabo; go("#/abonnements"); }));
    $("#dashYear").addEventListener("change", (ev) => { dashYear = +ev.target.value; renderDashboard(); });
    $("#dashImport").addEventListener("click", () => {
      const d = newDoc("facture"); d.lignes = []; save(true);
      pendingImport = d.id; go("#/doc/" + d.id);
    });
    $$("[data-open]").forEach((tr) => tr.addEventListener("click", () => go("#/doc/" + tr.dataset.open)));
  }

  /* ---------- Suivi financier ----------
     Encaissé du mois (factures payées et avoirs
     remboursés, à la date de paiement), cotisations URSSAF et impôt (VL) selon le taux de la
     catégorie de chaque ligne, réserve en % de l'encaissé, disponible = encaissé − le reste ;
     « Viré au perso » se saisit, et le reste sur le compte pro passe d'une année à l'autre. */
  let suiviYear = new Date().getFullYear();
  const suiviOf = (y) => store.suivi[y] || {};
  function suiviYears() {
    const ys = new Set([new Date().getFullYear()]);
    store.docs.forEach((d) => { if (d.statut === "payee" && d.paiement && d.paiement.date) ys.add(+d.paiement.date.slice(0, 4)); });
    Object.keys(store.suivi).forEach((k) => ys.add(+k));
    return [...ys].filter((y) => y > 2000).sort((a, b) => a - b);
  }
  /* Réglages de l'année : versement libératoire et réserve reprennent ceux de l'année précédente. */
  function suiviCfg(y) {
    let vl = false, reserve = 15;
    suiviYears().filter((k) => k <= y).concat(y).forEach((k) => {
      const s = suiviOf(k);
      if (s.vl != null) vl = !!s.vl;
      if (s.reserve != null && s.reserve !== "") reserve = num(s.reserve);
    });
    return { vl, reserve };
  }
  function suiviData(y) {
    const cfg = suiviCfg(y), taux = store.emetteur.taux || {}, missing = new Set(), cats = [];
    const months = MONTHS.map(() => ({ ca: 0, tva: 0, u: 0, vl: 0, res: 0, cats: {} }));
    const rows = [];
    store.docs.forEach((d) => {
      if (d.type === "devis" || d.statut !== "payee" || !d.paiement || !d.paiement.date || +d.paiement.date.slice(0, 4) !== y) return;
      months[+d.paiement.date.slice(5, 7) - 1].tva += totals(d).tva;
      sheetRows(d).forEach((r) => {
        const t = taux[r[3]];
        if (!t && r[5]) missing.add(r[3]);
        const amt = r[5], u = amt * num(t && t.u) / 100, vl = cfg.vl ? amt * num(t && t.vl) / 100 : 0, res = amt * cfg.reserve / 100;
        const m = months[+r[0].slice(5, 7) - 1];
        m.ca += amt; m.u += u; m.vl += vl; m.res += res; m.cats[r[3]] = (m.cats[r[3]] || 0) + amt;
        if (!cats.includes(r[3])) cats.push(r[3]);
        rows.push({ r, u: round2(u), vl: round2(vl), res: round2(res), dispo: round2(amt - u - vl - res) });
      });
    });
    rows.sort((a, b) => a.r[0].localeCompare(b.r[0]) || String(a.r[6]).localeCompare(String(b.r[6])));
    const vire = suiviOf(y).vire || [], resUse = suiviOf(y).resUse || [];
    const val = (v) => (v === null || v === undefined || v === "" ? null : num(v));
    // Soldes au 1er janvier : saisis pour la première année suivie, repris de l'année précédente ensuite.
    const prev = y > suiviYears()[0] ? suiviData(y - 1) : null;
    const report = prev ? prev.reste : num(suiviOf(y).report);
    const resReport = prev ? prev.resSolde : num(suiviOf(y).resReport);
    let reste = report, resSolde = resReport;
    const tot = { ca: 0, tva: 0, u: 0, vl: 0, res: 0, dispo: 0, vire: 0, resUse: 0 };
    months.forEach((m, i) => {
      ["ca", "tva", "u", "vl", "res"].forEach((k) => { m[k] = round2(m[k]); });
      m.dispo = round2(m.ca - m.u - m.vl - m.res);
      m.vire = val(vire[i]);
      reste = round2(reste + m.dispo - (m.vire || 0));
      m.reste = reste;
      // Réserve : mise de côté du mois − dépenses payées avec (CFE, mois creux…)
      m.resUse = val(resUse[i]);
      resSolde = round2(resSolde + m.res - (m.resUse || 0));
      m.resSolde = resSolde;
      tot.resUse = round2(tot.resUse + (m.resUse || 0));
      ["ca", "tva", "u", "vl", "res", "dispo"].forEach((k) => { tot[k] = round2(tot[k] + m[k]); });
      tot.vire = round2(tot.vire + (m.vire || 0));
    });
    // Toutes les catégories des réglages (même sans encaissement), puis celles venues d'anciennes factures.
    const order = sheetCats().concat(cats.filter((c) => !sheetCats().includes(c)));
    return { y, cfg, months, rows, tot, report, reste, resReport, resSolde, cats: order, missing: [...missing] };
  }
  function suiviVireAvant(y) {
    return round2(Object.keys(store.suivi).filter((k) => +k < y).reduce((a, k) => a + (suiviOf(k).vire || []).reduce((b, v) => b + num(v), 0), 0));
  }
  function setSuivi(y, patch) {
    store.suivi[y] = Object.assign({}, store.suivi[y], patch);
    save();
  }

  let suiviTauxOpen = false;
  function renderSuivi() {
    const y = suiviYear, D = suiviData(y), first = suiviYears()[0];
    const now = new Date(), curY = now.getFullYear(), curM = now.getMonth();
    const future = (i) => y > curY || (y === curY && i > curM);
    const cell = (v) => (v ? euro(v) : `<span class="sub">—</span>`);
    const quarter = (q) => {
      const ms = D.months.slice(q * 3, q * 3 + 3);
      return D.cats.map((c) => round2(ms.reduce((a, m) => a + (m.cats[c] || 0), 0))).concat(round2(ms.reduce((a, m) => a + m.ca, 0)));
    };
    const vireAvant = suiviVireAvant(y);
    const resteNow = y === curY ? D.months[curM].reste : D.reste;
    const resNow = y === curY ? D.months[curM].resSolde : D.resSolde;
    const neg = (v) => (v < 0 ? ` style="color:var(--danger)"` : "");
    const aPayer = round2(D.tot.u + D.tot.vl);
    const hasTva = D.months.some((m) => m.tva);

    app.innerHTML = `
      <div class="page-head">
        <h2>Suivi financier</h2>
        <select id="suYear" style="width:auto">${suiviYears().slice().reverse().map((yy) => `<option ${yy === y ? "selected" : ""}>${yy}</option>`).join("")}</select>
        <button class="btn btn-sm" id="suNext" type="button" title="Commencer le suivi de l'année ${suiviYears().slice(-1)[0] + 1}">＋ Année</button>
        <div class="spacer"></div>
        <button class="btn" id="suExport" type="button">⬇ Exporter ${y} (Excel / CSV)</button>
      </div>
      ${D.missing.length ? `<div class="notice warn" style="margin-bottom:14px">Aucun taux pour la catégorie ${D.missing.map((c) => "« " + esc(c) + " »").join(", ")} : ses cotisations comptent pour 0. <a href="#" id="suGoTaux">Compléter les taux</a>.</div>` : ""}
      <div class="kpis">
        <div class="kpi"><div class="k-lbl">Encaissé en ${y}</div><div class="k-val">${euro(D.tot.ca)}</div><div class="k-sub">${hasTva ? "HT · TVA collectée " + euro(D.tot.tva) + " à reverser" : "factures payées, avoirs déduits"}</div></div>
        <div class="kpi"><div class="k-lbl">URSSAF${D.cfg.vl ? " + impôt" : ""}</div><div class="k-val">${euro(aPayer)}</div><div class="k-sub">${D.cfg.vl ? "cotisations " + euro(D.tot.u) + " · impôt " + euro(D.tot.vl) : "cotisations sur l'encaissé"}</div></div>
        <div class="kpi"><div class="k-lbl">Disponible en ${y}</div><div class="k-val">${euro(D.tot.dispo)}</div><div class="k-sub">après réserve de ${euro(D.tot.res)} · solde de la réserve <span${neg(resNow)}>${euro(resNow)}</span></div></div>
        <div class="kpi"><div class="k-lbl">Reste sur le compte pro</div><div class="k-val">${euro(resteNow)}</div><div class="k-sub">${y === curY ? "à ce jour (" + MONTHS[curM].toLowerCase() + ")" : "au 31 décembre " + y}</div></div>
      </div>
      <div class="panel" style="margin-bottom:18px">
        <div class="panel-body su-opts">
          <label class="check"><input type="checkbox" id="suVl" ${D.cfg.vl ? "checked" : ""}> Versement libératoire de l'impôt choisi en ${y}</label>
          <label class="inline">Réserve (mois creux, CFE) <input class="cell" type="number" id="suRes" step="any" min="0" max="100" value="${D.cfg.reserve}"> %</label>
          ${y === first ? `<label class="inline">Solde du compte pro au 1er janvier ${y} <input class="cell" type="number" id="suReport" step="0.01" value="${suiviOf(y).report == null ? "" : esc(suiviOf(y).report)}" placeholder="0"> €</label>
          <label class="inline">Réserve déjà mise de côté <input class="cell" type="number" id="suResReport" step="0.01" value="${suiviOf(y).resReport == null ? "" : esc(suiviOf(y).resReport)}" placeholder="0"> €</label>` : ""}
        </div>
      </div>
      <details class="panel fold" id="suTaux" style="margin-bottom:18px" ${suiviTauxOpen || D.missing.length ? "open" : ""}><summary class="panel-head">Catégories et taux<span class="spacer"></span><span class="fold-btn"></span></summary><div class="panel-body">
        <div class="hint">Chaque ligne de facture porte une <b>catégorie</b> et un <b>type</b>, choisis dans l'éditeur. Les modifications sont enregistrées tout de suite.</div>
        <div class="row2">
          <div><label for="suCat">Catégorie par défaut</label><select id="suCat">${listOptions(sheetCats(), lineCat())}</select></div>
          <div><label for="suTyp">Type par défaut</label><select id="suTyp">${listOptions(sheetTypes(), lineTyp())}</select></div>
        </div>
        <div class="row2">
          <div><label for="suCats">Catégories</label><textarea id="suCats" placeholder="${esc(SHEET_CATS.join("\n"))}">${esc(store.emetteur.sheetCats || "")}</textarea><div class="hint">Une par ligne.</div></div>
          <div><label for="suTyps">Types de prestation</label><textarea id="suTyps" placeholder="${esc(SHEET_TYPES.join("\n"))}">${esc(store.emetteur.sheetTypes || "")}</textarea></div>
        </div>
        <div><label>Taux par catégorie (% de l'encaissé)</label>
          <table class="table taux-table"><thead><tr><th>Catégorie</th><th class="r">URSSAF</th><th class="r">Impôt (VL)</th></tr></thead><tbody>${sheetCats().map((c) => {
            const t = (store.emetteur.taux || {})[c] || {}, v = (x) => (x === undefined || x === null || x === "" ? "" : x);
            return `<tr><td>${esc(c)}</td><td class="r"><input class="cell" type="number" step="any" min="0" data-taux="${esc(c)}" data-tk="u" value="${v(t.u)}" placeholder="0"></td><td class="r"><input class="cell" type="number" step="any" min="0" data-taux="${esc(c)}" data-tk="vl" value="${v(t.vl)}" placeholder="0"></td></tr>`;
          }).join("")}</tbody></table>
          <div class="hint">URSSAF : cotisations sociales + formation professionnelle. Impôt (VL) : versement libératoire, compté seulement les années où la case est cochée. Pendant l'ACRE, saisissez les taux réduits. Vérifiez les taux en vigueur sur urssaf.fr.</div>
        </div>
      </div></details>
      <div class="panel">
        <div class="panel-head">Bilan mensuel ${y}</div>
        <div class="table-scroll"><table class="table su-table">
          <thead><tr><th>Mois</th><th class="r">Encaissé${hasTva ? " HT" : ""}</th>${hasTva ? `<th class="r">TVA à reverser</th>` : ""}<th class="r">URSSAF</th><th class="r">Impôt (VL)</th><th class="r">Réserve</th><th class="r">Disponible</th><th class="r">Viré au perso</th><th class="r">Reste sur le compte pro</th><th></th></tr></thead>
          <tbody>
            <tr class="su-report"><td>${y === first ? "Solde au 1er janvier" : "Report " + (y - 1)}</td><td colspan="5"></td>${hasTva ? "<td></td>" : ""}<td class="r num sub">${vireAvant ? euro(vireAvant) + " avant" : ""}</td><td class="r num">${euro(D.report)}</td><td></td></tr>
            ${D.months.map((m, i) => `<tr class="${future(i) ? "su-future" : ""}${y === curY && i === curM ? " su-now" : ""}">
              <td>${MONTHS[i]}</td><td class="r num">${cell(m.ca)}</td>${hasTva ? `<td class="r num">${cell(m.tva)}</td>` : ""}<td class="r num">${cell(m.u)}</td><td class="r num">${cell(m.vl)}</td><td class="r num">${cell(m.res)}</td>
              <td class="r num">${cell(m.dispo)}</td>
              <td class="r"><input class="cell" type="number" step="0.01" min="0" data-vire="${i}" value="${m.vire === null ? "" : m.vire}" placeholder="—"></td>
              <td class="r num"><b>${euro(m.reste)}</b></td>
              <td class="r">${m.ca || m.vire ? `<button class="btn btn-sm btn-icon" type="button" data-exp="${i}" title="Exporter ${MONTHS[i].toLowerCase()} ${y}">⬇</button>` : ""}</td></tr>`).join("")}
            <tr class="su-total"><td>Total ${y}</td><td class="r num">${euro(D.tot.ca)}</td>${hasTva ? `<td class="r num">${euro(D.tot.tva)}</td>` : ""}<td class="r num">${euro(D.tot.u)}</td><td class="r num">${euro(D.tot.vl)}</td><td class="r num">${euro(D.tot.res)}</td><td class="r num">${euro(D.tot.dispo)}</td><td class="r num">${euro(D.tot.vire)}</td><td class="r num">${euro(D.reste)}</td><td></td></tr>
          </tbody>
        </table></div>
        <div class="panel-body"><div class="hint">Viré au perso depuis le début : <b>${euro(round2(vireAvant + D.tot.vire))}</b>. Les montants viennent des factures marquées payées (à leur date de paiement) et des avoirs remboursés${hasTva ? ", hors TVA : la TVA collectée est à reverser et n'entre ni dans les cotisations ni dans le disponible" : ""} ; les taux se règlent dans « Catégories et taux » en haut de page.</div></div>
      </div>
      <div class="panel" style="margin-top:18px">
        <div class="panel-head">Réserve ${y}</div>
        <div class="table-scroll"><table class="table su-table">
          <thead><tr><th>Mois</th><th class="r">Mise de côté (${fmtQte(D.cfg.reserve)} %)</th><th class="r">Utilisée</th><th class="r">Solde de la réserve</th></tr></thead>
          <tbody>
            <tr class="su-report"><td>${y === first ? "Solde au 1er janvier" : "Report " + (y - 1)}</td><td colspan="2"></td><td class="r num"${neg(D.resReport)}>${euro(D.resReport)}</td></tr>
            ${D.months.map((m, i) => `<tr class="${future(i) ? "su-future" : ""}${y === curY && i === curM ? " su-now" : ""}">
              <td>${MONTHS[i]}</td><td class="r num">${cell(m.res)}</td>
              <td class="r"><input class="cell" type="number" step="0.01" min="0" data-resuse="${i}" value="${m.resUse === null ? "" : m.resUse}" placeholder="—"></td>
              <td class="r num"${neg(m.resSolde)}><b>${euro(m.resSolde)}</b></td></tr>`).join("")}
            <tr class="su-total"><td>Total ${y}</td><td class="r num">${euro(D.tot.res)}</td><td class="r num">${euro(D.tot.resUse)}</td><td class="r num"${neg(D.resSolde)}>${euro(D.resSolde)}</td></tr>
          </tbody>
        </table></div>
        <div class="panel-body"><div class="hint">Saisissez dans « Utilisée » ce que vous avez payé avec la réserve (CFE, mois creux, gros achat…). Le solde passe d'une année à l'autre ; en rouge, la réserve ne couvre plus ce qui en a été pris.</div></div>
      </div>
      <div class="panel" style="margin-top:18px">
        <div class="panel-head">À déclarer à l'URSSAF (${y})</div>
        ${D.rows.length ? `<div class="table-scroll"><table class="table su-table">
          <thead><tr><th>Période</th>${D.cats.map((c) => `<th class="r">${esc(c)}</th>`).join("")}<th class="r">Total</th></tr></thead>
          <tbody>${[0, 1, 2, 3].map((q) => D.months.slice(q * 3, q * 3 + 3).map((m, k) => `<tr class="${future(q * 3 + k) ? "su-future" : ""}"><td>${MONTHS[q * 3 + k]}</td>${D.cats.map((c) => `<td class="r num">${cell(round2(m.cats[c] || 0))}</td>`).join("")}<td class="r num">${cell(m.ca)}</td></tr>`).join("")
            + `<tr class="su-quarter"><td>${q ? q + 1 + "<sup>e</sup>" : "1<sup>er</sup>"} trimestre</td>${quarter(q).map((v) => `<td class="r num">${cell(v)}</td>`).join("")}</tr>`).join("")}
          <tr class="su-total"><td>Total ${y}</td>${D.cats.map((c) => `<td class="r num">${euro(round2(D.months.reduce((a, m) => a + (m.cats[c] || 0), 0)))}</td>`).join("")}<td class="r num">${euro(D.tot.ca)}</td></tr></tbody>
        </table></div>
        <div class="panel-body"><div class="hint">Chiffre d'affaires encaissé par catégorie, à reporter sur votre déclaration mensuelle ou trimestrielle (autoentrepreneur.urssaf.fr).</div></div>` : `<div class="empty">Aucun encaissement en ${y}.</div>`}
      </div>`;

    $("#suYear").addEventListener("change", (ev) => { suiviYear = +ev.target.value; renderSuivi(); });
    $("#suNext").addEventListener("click", () => {
      const ny = suiviYears().slice(-1)[0] + 1;
      if (!store.suivi[ny]) setSuivi(ny, {});
      suiviYear = ny; renderSuivi();
    });
    $("#suVl").addEventListener("change", (ev) => { setSuivi(y, { vl: ev.target.checked }); renderSuivi(); });
    const rerender = () => requestAnimationFrame(() => {
      const a = document.activeElement, keep = a && a.dataset ? (a.dataset.vire !== undefined ? '[data-vire="' + a.dataset.vire + '"]' : a.dataset.resuse !== undefined ? '[data-resuse="' + a.dataset.resuse + '"]' : a.dataset.taux !== undefined ? '[data-taux="' + CSS.escape(a.dataset.taux) + '"][data-tk="' + a.dataset.tk + '"]' : a.id ? "#" + a.id : null) : null;
      renderSuivi();
      if (keep && $(keep)) { $(keep).focus(); if ($(keep).select) $(keep).select(); }
    });
    $("#suRes").addEventListener("change", (ev) => { setSuivi(y, { reserve: Math.min(100, Math.max(0, num(ev.target.value))) }); rerender(); });
    if ($("#suReport")) $("#suReport").addEventListener("change", (ev) => { setSuivi(y, { report: ev.target.value === "" ? null : round2(num(ev.target.value)) }); rerender(); });
    $$("[data-vire]").forEach((inp) => inp.addEventListener("change", () => {
      const v = (suiviOf(y).vire || []).slice();
      while (v.length < 12) v.push(null);
      v[+inp.dataset.vire] = inp.value === "" ? null : round2(num(inp.value));
      setSuivi(y, { vire: v }); rerender();
    }));
    if ($("#suResReport")) $("#suResReport").addEventListener("change", (ev) => { setSuivi(y, { resReport: ev.target.value === "" ? null : round2(num(ev.target.value)) }); rerender(); });
    document.querySelectorAll("[data-resuse]").forEach((inp) => inp.addEventListener("change", () => {
      const v = (suiviOf(y).resUse || []).slice();
      while (v.length < 12) v.push(null);
      v[+inp.dataset.resuse] = inp.value === "" ? null : round2(num(inp.value));
      setSuivi(y, { resUse: v }); rerender();
    }));
    $("#suExport").addEventListener("click", () => exportSuivi(y));
    // Catégories et taux : enregistrés directement dans les réglages de l'émetteur
    const se = store.emetteur;
    $("#suTaux").addEventListener("toggle", (ev) => { suiviTauxOpen = ev.target.open; });
    if ($("#suGoTaux")) $("#suGoTaux").addEventListener("click", (ev) => { ev.preventDefault(); $("#suTaux").open = true; $("#suTaux").scrollIntoView({ behavior: "smooth" }); });
    $("#suCat").addEventListener("change", (ev) => { se.sheetCat = ev.target.value; save(true); });
    $("#suTyp").addEventListener("change", (ev) => { se.sheetType = ev.target.value; save(true); });
    $$("#suCats, #suTyps").forEach((ta) => { autoGrow(ta); ta.addEventListener("input", () => autoGrow(ta)); });
    $("#suCats").addEventListener("change", (ev) => { se.sheetCats = ev.target.value; save(true); rerender(); });
    $("#suTyps").addEventListener("change", (ev) => { se.sheetTypes = ev.target.value; save(true); rerender(); });
    $$("[data-taux]").forEach((inp) => inp.addEventListener("change", () => {
      se.taux = se.taux || {};
      const t = se.taux[inp.dataset.taux] = Object.assign({ u: 0, vl: 0 }, se.taux[inp.dataset.taux]);
      t[inp.dataset.tk] = num(inp.value);
      save(true); rerender();
    }));
    $$("[data-exp]").forEach((b) => b.addEventListener("click", () => exportSuivi(y, +b.dataset.exp)));
  }

  /* Export CSV (séparateur « ; », virgule décimale : s'ouvre directement dans Excel). */
  function exportSuivi(y, month) {
    const D = suiviData(y), one = month !== undefined;
    const nb = (n) => String(round2(n || 0)).replace(".", ",");
    const cell = (v) => { v = String(v == null ? "" : v); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const label = one ? MONTHS[month] + " " + y : String(y);
    const hasTva = D.months.some((m) => m.tva), tv = (v) => (hasTva ? [nb(v)] : []);
    const rows = [["Suivi financier " + label], [],
      ["Mois", hasTva ? "Encaissé HT" : "Encaissé"].concat(hasTva ? ["TVA à reverser"] : [], ["URSSAF", "Impôt (VL)", "Réserve", "Disponible", "Viré au perso", "Reste sur le compte pro"])];
    if (!one) rows.push([y === suiviYears()[0] ? "Solde au 1er janvier" : "Report " + (y - 1), ""].concat(hasTva ? [""] : [], ["", "", "", "", "", nb(D.report)]));
    D.months.forEach((m, i) => {
      if (one && i !== month) return;
      rows.push([MONTHS[i] + " " + y, nb(m.ca)].concat(tv(m.tva), [nb(m.u), nb(m.vl), nb(m.res), nb(m.dispo), m.vire === null ? "" : nb(m.vire), nb(m.reste)]));
    });
    if (!one) rows.push(["Total " + y, nb(D.tot.ca)].concat(tv(D.tot.tva), [nb(D.tot.u), nb(D.tot.vl), nb(D.tot.res), nb(D.tot.dispo), nb(D.tot.vire), nb(D.reste)]));
    rows.push([], ["Versement libératoire", D.cfg.vl ? "Oui" : "Non", "", "Réserve", nb(D.cfg.reserve) + " %"]);
    rows.push([], ["Réserve"], ["Mois", "Mise de côté", "Utilisée", "Solde de la réserve"]);
    if (!one) rows.push([y === suiviYears()[0] ? "Solde au 1er janvier" : "Report " + (y - 1), "", "", nb(D.resReport)]);
    D.months.forEach((m, i) => { if (!one || i === month) rows.push([MONTHS[i] + " " + y, nb(m.res), m.resUse === null ? "" : nb(m.resUse), nb(m.resSolde)]); });
    if (!one) rows.push(["Total " + y, nb(D.tot.res), nb(D.tot.resUse), nb(D.resSolde)]);
    rows.push([], ["Encaissements"], ["Date", "Client", "Prestation", "Catégorie", "Type", hasTva ? "Montant encaissé HT" : "Montant encaissé", "N° de facture", "Mode de règlement", "URSSAF", "Impôt (VL)", "Réserve", "Disponible"]);
    const det = D.rows.filter((x) => !one || +x.r[0].slice(5, 7) - 1 === month);
    det.forEach((x) => { const r = x.r; rows.push([frDate(r[0]), r[1], r[2], r[3], r[4], nb(r[5]), r[6], r[7], nb(x.u), nb(x.vl), nb(x.res), nb(x.dispo)]); });
    if (!det.length) rows.push(["Aucun encaissement"]);
    rows.push([], ["À déclarer à l'URSSAF"], ["Période"].concat(D.cats, ["Total"]));
    D.months.forEach((m, i) => {
      if (one && i !== month) return;
      rows.push([MONTHS[i] + " " + y].concat(D.cats.map((c) => nb(m.cats[c])), [nb(m.ca)]));
    });
    if (!one) rows.push(["Total " + y].concat(D.cats.map((c) => nb(D.months.reduce((a, m) => a + (m.cats[c] || 0), 0))), [nb(D.tot.ca)]));
    const csv = rows.map((r) => r.map(cell).join(";")).join("\r\n");
    const name = "suivi-financier-" + y + (one ? "-" + String(month + 1).padStart(2, "0") : "") + ".csv";
    saveText(name, csv, "text/csv", "CSV pour Excel (*.csv)|*.csv").catch((e) => notify("Export impossible : " + e.message));
  }

  /* Enregistre un fichier texte : boîte « Enregistrer sous » dans DG-Dev Gestion, téléchargement sinon. */
  function saveText(name, text, mime, filter) {
    if (EMBEDDED) return rpc("saveFile", { name, text, filter }).then((path) => { if (path) toast("Fichier enregistré"); return path; });
    download(name, (mime === "text/csv" ? "﻿" : "") + text, mime);
    return Promise.resolve(name);
  }

  /* Rapport interne (jamais imprimé) : heures facturées / réelles / sessions, ligne par ligne,
     pour les documents affichés dans la liste (filtres appliqués). Format CSV pour Excel. */
  function exportHoursReport() {
    const docs = filteredDocs().slice().reverse();
    const nb = (n) => (n === "" || n == null) ? "" : String(round2(n)).replace(".", ",");
    const cell = (v) => { v = String(v == null ? "" : v); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const head = ["Type", "Numéro", "Date", "Statut", "Client", "Objet", "Désignation", "Projet", "Quantité facturée", "Unité", "Heures réelles", "Sessions", "Écart facturé - réel (h)", "Montant HT"];
    const rows = [head];
    let tq = 0, tr = 0, ts = 0, tm = 0;
    docs.forEach((d) => {
      const c = clientOf(d) || {}, sign = d.type === "avoir" ? -1 : 1;
      d.lignes.filter((l) => l.desc || lineAmount(l)).forEach((l) => {
        const tt = l.tt || null, isH = (l.unite || "") === "h";
        const ecart = tt && isH ? num(l.qte) - tt.reel : "";
        rows.push([TYPES[d.type].label, d.numero || "brouillon", frDate(d.date), status(d).label, c.nom || "", d.objet || "", l.desc, tt ? tt.projet || "" : "",
          nb(sign * num(l.qte)), l.unite || "", tt ? nb(tt.reel) : "", tt ? tt.sessions : "", nb(ecart), nb(sign * lineAmount(l))]);
        if (d.type !== "devis") {
          if (isH) tq += sign * num(l.qte);
          if (tt) { tr += sign * tt.reel; ts += tt.sessions; }
          tm += sign * lineAmount(l);
        }
      });
    });
    if (rows.length === 1) { notify("Aucune ligne à exporter avec les filtres actuels."); return; }
    rows.push([], ["Total factures et avoirs (hors devis)", "", "", "", "", "", "", "", nb(tq), "h", nb(tr), ts, nb(tq - tr), nb(tm)]);
    const csv = rows.map((r) => r.map(cell).join(";")).join("\r\n");
    saveText("rapport-heures-" + todayISO() + ".csv", csv, "text/csv", "CSV (*.csv)|*.csv")
      .catch((e) => notify("Export impossible : " + e.message));
  }

  /* =================== Liste des documents =================== */
  const docFilter = { type: "", year: "", statut: "", q: "" };
  function renderDocs() {
    const years = [...new Set(store.docs.map((d) => d.date.slice(0, 4)))].sort().reverse();
    app.innerHTML = `
      <div class="page-head">
        <h2>Factures &amp; devis</h2>
        <div class="spacer"></div>
        <div class="filters">
          <select id="fType"><option value="">Tous les types</option><option value="facture">Factures</option><option value="devis">Devis</option><option value="avoir">Avoirs</option></select>
          <select id="fYear"><option value="">Toutes les années</option>${years.map((y) => `<option>${y}</option>`).join("")}</select>
          <select id="fStatut"><option value="">Tous les statuts</option><option value="draft">Brouillons</option><option value="issued">Émises (à encaisser)</option><option value="late">En retard / expirés</option><option value="paid">Payées</option><option value="credited">Annulées par un avoir</option><option value="sent">Devis envoyés</option><option value="accepted">Devis acceptés</option></select>
          <input id="fQ" type="search" placeholder="Rechercher…">
        </div>
        <button class="btn" id="hoursReport" title="Pour vous uniquement : heures facturées, heures réelles et sessions des documents affichés">📊 Rapport d'heures (CSV)</button>
      </div>
      <div class="panel" id="docsTable"></div>`;
    const sync = () => {
      docFilter.type = $("#fType").value; docFilter.year = $("#fYear").value; docFilter.statut = $("#fStatut").value; docFilter.q = $("#fQ").value.trim().toLowerCase();
      drawDocsTable();
    };
    $("#fType").value = docFilter.type; $("#fYear").value = docFilter.year; $("#fStatut").value = docFilter.statut; $("#fQ").value = docFilter.q;
    ["fType", "fYear", "fStatut"].forEach((id) => $("#" + id).addEventListener("change", sync));
    $("#fQ").addEventListener("input", sync);
    $("#hoursReport").addEventListener("click", exportHoursReport);
    drawDocsTable();
  }
  function filteredDocs() {
    const f = docFilter;
    return store.docs.filter((d) => {
      if (f.type && d.type !== f.type) return false;
      if (f.year && d.date.slice(0, 4) !== f.year) return false;
      if (f.statut && status(d).key !== f.statut) return false;
      if (f.q) {
        const c = clientOf(d) || {};
        const hay = [d.numero, d.objet, c.nom, TYPES[d.type].label].join(" ").toLowerCase();
        if (hay.indexOf(f.q) < 0) return false;
      }
      return true;
    }).sort((a, b) => (b.date + b.numero).localeCompare(a.date + a.numero));
  }
  function drawDocsTable() {
    const list = filteredDocs();
    const el = $("#docsTable");
    if (!list.length) {
      el.innerHTML = `<div class="empty">${store.docs.length ? "Aucun document ne correspond aux filtres." : "Aucun document pour l'instant. Créez une facture ou un devis avec les boutons en haut à droite."}</div>`;
      return;
    }
    el.innerHTML = `<table class="table">
      <thead><tr><th>Numéro</th><th>Date</th><th>Client · objet</th><th class="r">Montant</th><th>Statut</th><th>Échéance</th></tr></thead>
      <tbody>${list.map((d) => {
        const c = clientOf(d) || {};
        return `<tr class="click" data-open="${d.id}">
          <td><b>${esc(d.numero || "—")}</b><div class="sub">${TYPES[d.type].label}</div></td>
          <td class="num">${frDate(d.date)}</td>
          <td>${esc(c.nom || "Client non choisi")}<div class="sub">${esc(d.objet || "")}</div></td>
          <td class="r num">${euro(totals(d).ttc)}</td>
          <td>${badge(d)}</td>
          <td class="num sub">${d.statut === "payee" && d.paiement ? "payée le " + frDate(d.paiement.date) : frDate(d.echeance)}</td>
        </tr>`;
      }).join("")}</tbody></table>`;
    $$("[data-open]", el).forEach((tr) => tr.addEventListener("click", () => go("#/doc/" + tr.dataset.open)));
  }

  /* =================== Éditeur de document =================== */
  // Position de défilement de l'éditeur, gardée quand on le redessine (ajout, suppression, import de lignes…)
  let edShown = null;
  function renderEditor(doc, opts = {}) {
    const prevSide = app.querySelector(".sidebar");
    const keep = edShown === doc.id && app.querySelector("#lines") ? { win: window.scrollY, side: prevSide ? prevSide.scrollTop : 0 } : null;
    edShown = doc.id;
    const locked = doc.statut !== "brouillon";
    const t = TYPES[doc.type];
    if (!locked) applyAutoNature(doc); // lignes ajoutées, supprimées ou importées depuis le dernier rendu
    const isF = doc.type === "facture", isD = doc.type === "devis", isA = doc.type === "avoir";
    const ref = doc.refId ? getDoc(doc.refId) : null;
    const reg = docRegime(doc);
    const actions = [];
    if (!locked) {
      actions.push(`<button class="btn btn-primary" data-act="emit">${isD ? "Finaliser le devis" : "Émettre " + (isA ? "l'avoir" : "la facture")}</button>`);
      actions.push(`<button class="btn" data-act="saveDraft" title="L'enregistrement est aussi automatique à chaque saisie">Enregistrer le brouillon</button>`);
      actions.push(`<button class="btn btn-danger" data-act="delete">Supprimer le brouillon</button>`);
    } else {
      if (isD && doc.statut === "envoye") {
        actions.push(`<button class="btn" data-act="accept">✓ Accepté</button>`, `<button class="btn btn-danger" data-act="refuse">Refusé</button>`);
      }
      if (isD && doc.statut === "accepte") {
        if (num(doc.acomptePct) > 0 && !linkedDocs(doc).some((d) => d.acompteDe === doc.id))
          actions.push(`<button class="btn btn-primary" data-act="toDeposit">Facture d'acompte (${fmtQte(num(doc.acomptePct))} %)</button>`);
        const hasDeposit = linkedDocs(doc).some((d) => d.acompteDe === doc.id);
        actions.push(`<button class="btn ${hasDeposit || !(num(doc.acomptePct) > 0) ? "btn-primary" : ""}" data-act="toInvoice">${hasDeposit ? "Facture de solde" : "Créer la facture"}</button>`);
      }
      if (isD && doc.statut !== "envoye") actions.push(`<button class="btn" data-act="reopenQuote">Remettre « envoyé »</button>`);
      if (isF) actions.push(`<button class="btn" data-act="credit">Créer un avoir</button>`);
      if (isLastNumber(doc) && doc.statut !== "payee") actions.push(`<button class="btn" data-act="unissue" title="Possible uniquement pour le dernier numéro émis">Annuler l'émission</button>`);
    }
    if (locked) actions.push(`<button class="btn" data-act="mail" title="Mail prêt à relire, avec le PDF ${isD ? "du devis" : isA ? "de l'avoir" : "de la facture"}">✉ Préparer le mail</button>`);
    actions.push(`<button class="btn" data-act="duplicate">Dupliquer</button>`);
    if (EMBEDDED) {
      actions.push(`<button class="btn" data-act="print">🖨 Imprimer</button>`);
      actions.push(`<button class="btn btn-primary" data-act="pdf">📄 Enregistrer en PDF</button>`);
    } else actions.push(`<button class="btn btn-primary" data-act="print">🖨 Imprimer / PDF</button>`);

    const clientOpts = store.clients.slice().sort((a, b) => a.nom.localeCompare(b.nom))
      .map((c) => `<option value="${c.id}" ${c.id === doc.clientId ? "selected" : ""}>${esc(c.nom)}</option>`).join("");
    const prestaOpts = (l) => l.map((p) => `<option value="${p.id}">${esc(p.libelle)}${p.pu ? " — " + euro(p.pu) + "/" + esc(p.unite) : ""}</option>`).join("");
    const presta = !store.prestaGroupes.length ? prestaOpts(store.prestations)
      : prestaParGroupe(store.prestations).filter((g) => g.items.length).map((g) => `<optgroup label="${esc(g.nom || SANS_GROUPE)}">${prestaOpts(g.items)}</optgroup>`).join("");

    app.innerHTML = `
      <div class="page-head sticky no-print">
        <a class="btn" href="#/documents">← Retour aux documents</a>
        <h2>${esc(docTitle(doc))}</h2> ${badge(doc)}
        <div class="spacer"></div>
        ${actions.join("")}
      </div>
      <div class="wrap">
        <div class="sidebar">
          ${locked ? `<div class="notice">${isD ? "Devis finalisé" : "Document émis"} : son contenu est verrouillé (obligation de numérotation continue). ${isF ? "Pour corriger une facture émise, créez un avoir puis une nouvelle facture." : ""}</div>` : ""}
          ${gmDocHtml(doc)}
          ${(isF || isA) && locked ? paymentPanel(doc) : ""}
          ${(isF || isA) && !locked ? `<div class="notice">Brouillon : ${isA ? "l'avoir" : "la facture"} n'a pas encore de numéro. Cliquez sur « Émettre ${isA ? "l'avoir" : "la facture"} » pour ${isA ? "pouvoir ensuite enregistrer le remboursement" : "pouvoir ensuite la marquer comme payée"}.</div>` : ""}
          <fieldset id="docForm" ${locked ? "disabled" : ""}>
            <div class="panel">
              <div class="panel-head">Client <span class="spacer"></span>${!locked ? `<button class="btn btn-sm" type="button" data-act="newClient">＋ Nouveau</button>` : ""}</div>
              <div class="panel-body">
                ${locked ? `<div><b>${esc((clientOf(doc) || {}).nom || "—")}</b></div>` : `
                <select id="d_client" data-f="clientId"><option value="">— Choisir un client —</option>${clientOpts}</select>
                ${doc.clientId ? `<div class="hint">${esc(clientSummary(getClient(doc.clientId)))} · <a href="#/clients/${doc.clientId}">modifier la fiche</a></div>` : ""}`}
              </div>
            </div>

            <div class="panel">
              <div class="panel-head">${t.label}</div>
              <div class="panel-body">
                <div class="row2">
                  <div><label for="d_date">Date d'émission</label><input id="d_date" type="date" data-f="date" value="${esc(doc.date)}"></div>
                  <div><label for="d_ech">${isD ? "Valable jusqu'au" : isA ? "Date de remboursement" : "Échéance"}</label><input id="d_ech" type="date" data-f="echeance" value="${esc(doc.echeance)}"></div>
                </div>
                <div><label for="d_objet">Objet</label><input id="d_objet" data-f="objet" value="${esc(doc.objet)}" placeholder="Ex. Refonte du site vitrine"></div>
                ${isA ? "" : `<div><label for="d_nature">Nature de l'opération</label><select id="d_nature">${docNatureOptions(doc)}</select><div class="hint" id="d_natureHint">${natureIsAuto(doc) ? "Déduite des catégories des lignes (ventes = biens, autres = services)." : "Choisie à la main. « Automatique » la déduit des catégories des lignes."}</div></div>`}
                <div class="row2">
                  <div><label for="d_du">Prestation du</label><input id="d_du" type="date" data-f="periodeDu" value="${esc(doc.periodeDu)}"></div>
                  <div><label for="d_au">au</label><input id="d_au" type="date" data-f="periodeAu" value="${esc(doc.periodeAu)}"></div>
                </div>
                ${ref ? `<div class="hint">${isA ? "Avoir sur" : doc.acompteDe ? "Acompte sur le" : "Issu du"} ${esc(docTitle(ref))} — <a href="#/doc/${ref.id}">ouvrir</a></div>` : ""}
                ${isD && linkedDocs(doc).length ? `<div class="hint">Factures liées : ${linkedDocs(doc).map((d) => `<a href="#/doc/${d.id}">${esc(docTitle(d))}</a>${d.acompteDe ? " (acompte)" : ""}`).join(", ")}</div>` : ""}
                ${!locked ? `<div class="hint">Le numéro est attribué à l'émission, dans l'ordre chronologique (${esc(nextNumber(doc.type, doc.date))}).</div>` : ""}
              </div>
            </div>

            <div class="panel">
              <div class="panel-head">Lignes</div>
              <div class="panel-body">
                <div id="lines">${doc.lignes.map((l, i) => lineHTML(l, i)).join("")}</div>
                ${!locked ? `<div class="line-tools">
                  <button class="btn" type="button" data-act="addLine">+ Ligne</button>
                  ${isF ? `<button class="btn" type="button" data-act="import">⏱ Importer des heures</button>` : ""}
                </div>
                ${presta ? `<select id="d_presta"><option value="">＋ Ajouter une prestation du catalogue…</option>${presta}</select>` : ""}
                ${(doc.sessions || []).length ? `<div class="hint">${doc.sessions.length} session(s) de suivi du temps rattachée(s). <a href="#" data-act="releaseSessions">Libérer</a></div>` : ""}` : ""}
              </div>
            </div>

            <div class="panel">
              <div class="panel-head">Remise globale</div>
              <div class="panel-body">
                <div class="row2">
                  <div><label for="d_remise">Montant de la remise</label><input id="d_remise" type="number" step="1" min="0" data-f="remiseVal" value="${esc(doc.remiseVal || "")}" placeholder="0"></div>
                  <div><label for="d_remiseType">Type</label><select id="d_remiseType" data-f="remiseType"><option value="pct" ${doc.remiseType !== "eur" ? "selected" : ""}>% du total</option><option value="eur" ${doc.remiseType === "eur" ? "selected" : ""}>€ (montant fixe)</option></select></div>
                </div>
                <div><label for="d_remiseLib">Motif (optionnel)</label><input id="d_remiseLib" data-f="remiseLib" value="${esc(doc.remiseLib || "")}" placeholder="Ex. Tarif association, geste commercial…"></div>
                ${!locked ? `<div class="hint">Appliquée au total des lignes et détaillée sous le tableau. Elle suit le devis dans la facture.</div>` : ""}
              </div>
            </div>

            <div class="panel">
              <div class="panel-head">TVA, règlement &amp; notes</div>
              <div class="panel-body">
                <div class="row2">
                  <div><label for="d_regime">TVA</label>
                    <select id="d_regime" data-f="tva.regime"><option value="franchise" ${reg.regime === "franchise" ? "selected" : ""}>Franchise (art. 293 B)</option><option value="tva" ${reg.regime === "tva" ? "selected" : ""}>Assujetti</option></select></div>
                  <div ${reg.regime === "tva" ? "" : "hidden"}><label for="d_taux">Taux (%)</label><input id="d_taux" type="number" step="0.1" min="0" data-f="tva.taux" value="${esc(reg.taux)}"></div>
                </div>
                ${!isD ? `<div><label for="d_cond">Conditions de règlement</label><textarea id="d_cond" data-f="conditions">${esc(doc.conditions)}</textarea></div>` : ""}
                ${isD ? `<div><label for="d_acompte">Acompte à la signature (%)</label><input id="d_acompte" type="number" step="5" min="0" max="100" data-f="acomptePct" value="${esc(doc.acomptePct == null ? "" : doc.acomptePct)}"><div class="hint">0 = pas d'acompte. Une fois le devis accepté, un bouton crée la facture d'acompte, puis la facture de solde qui la déduit.</div></div>` : ""}
                <div><label for="d_notes">Note visible sur le document (optionnel)</label><textarea id="d_notes" data-f="notes">${esc(doc.notes)}</textarea></div>
              </div>
            </div>
          </fieldset>
        </div>
        <div class="paper-scroll"><div id="paper"></div></div>
      </div>`;

    const form = $("#docForm");
    growAll(form);
    drawPaper(doc);

    if (!locked) {
      form.addEventListener("input", (ev) => {
        if (ev.target.tagName === "TEXTAREA") autoGrow(ev.target);
        if (ev.target.id === "d_presta" || ev.target.id === "d_nature") return;
        readForm(doc); save(); drawPaper(doc);
        const natSel = $("#d_nature");
        if (natSel && natureIsAuto(doc)) natSel.options[0].textContent = "Automatique : " + natureText(doc.nature);
      });
      form.addEventListener("change", (ev) => {
        if (ev.target.id === "d_presta") {
          const p = store.prestations.find((x) => x.id === ev.target.value);
          if (p) { doc.lignes.push({ id: uid(), desc: p.libelle, detail: p.detail || "", qte: 1, unite: p.unite || "", pu: num(p.pu), cat: lineCat(p), typ: lineTyp(p) }); save(true); renderEditor(doc, { reveal: doc.lignes.length - 1 }); }
          return;
        }
        if (ev.target.id === "d_nature") {
          readForm(doc);
          if (ev.target.value === "__auto") delete doc.natureAuto;
          else { doc.natureAuto = false; doc.nature = ev.target.value; }
          applyAutoNature(doc); save(true); renderEditor(doc);
          return;
        }
        if (ev.target.id === "d_client" || ev.target.id === "d_regime" || ev.target.id === "d_date") {
          if (ev.target.id === "d_date" && doc.type === "facture" && doc.lignes.length) { /* échéance gardée telle quelle */ }
          readForm(doc);
          if (ev.target.id === "d_client") applyClientRemise(doc);
          save(true); renderEditor(doc);
        }
      });
    }
    app.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", (ev) => { ev.preventDefault(); editorAction(doc, b.dataset.act, b); }));
    if (locked && (isF || isA)) bindPaymentPanel(doc);
    if (keep) {
      const side = app.querySelector(".sidebar");
      if (side) side.scrollTop = keep.side;
      window.scrollTo(0, keep.win);
    }
    if (opts.reveal != null) {
      // Amène à l'écran la première ligne ajoutée, sans faire sauter le reste de la page
      const row = $(`#lines .line[data-i="${opts.reveal}"]`);
      if (row) {
        row.scrollIntoView({ block: "nearest" });
        if (opts.focus) { const f = row.querySelector(".l-desc"); if (f) f.focus({ preventScroll: true }); }
      }
    }
    if (pendingImport === doc.id) { pendingImport = null; openImportModal(doc); autoDraft = doc.id; }
  }

  function lineHTML(l, i) {
    return `<div class="line" data-i="${i}">
      <textarea class="l-desc" rows="1" data-l="desc" placeholder="Désignation : développement, maintenance…">${esc(l.desc)}</textarea>
      <textarea class="l-detail" rows="1" data-l="detail" placeholder="Détail (optionnel)">${esc(l.detail)}</textarea>
      <div class="line-row">
        <label class="mini">Quantité<input class="num" type="number" step="1" data-l="qte" value="${esc(l.qte)}"></label>
        <label class="mini" style="flex:.8">Unité<select data-l="unite">${unitOptions(l.unite)}</select></label>
        <label class="mini">Prix unit. HT €<input class="num" type="number" step="1" data-l="pu" value="${esc(l.pu)}"></label>
        <button class="icon-btn" type="button" data-act="removeLine" data-i="${i}" title="Supprimer cette ligne">×</button>
      </div>
      <div class="line-row l-rem">
        <label class="mini">Remise sur la ligne<input class="num" type="number" step="1" min="0" data-l="remise" value="${esc(l.remise || "")}" placeholder="0"></label>
        <label class="mini">Type<select data-l="remiseType"><option value="pct" ${l.remiseType !== "eur" ? "selected" : ""}>% de la ligne</option><option value="eur" ${l.remiseType === "eur" ? "selected" : ""}>€ (montant)</option></select></label>
      </div>
      <div class="line-row l-rem" title="Non imprimé : sert au suivi financier">
        <label class="mini">Catégorie (suivi)<select data-l="cat">${listOptions(sheetCats(), lineCat(l))}</select></label>
        <label class="mini">Type de prestation (suivi)<select data-l="typ">${listOptions(sheetTypes(), lineTyp(l))}</select></label>
      </div>
    </div>`;
  }

  function readForm(doc) {
    $$("[data-f]", $("#docForm")).forEach((el) => {
      const k = el.dataset.f;
      if (k === "tva.regime") doc.tva = Object.assign({}, docRegime(doc), { regime: el.value });
      else if (k === "tva.taux") doc.tva = Object.assign({}, docRegime(doc), { taux: num(el.value) });
      else doc[k] = el.value;
    });
    $$(".line", $("#lines")).forEach((row) => {
      const l = doc.lignes[+row.dataset.i]; if (!l) return;
      $$("[data-l]", row).forEach((el) => { const k = el.dataset.l; l[k] = (k === "qte" || k === "pu" || k === "remise") ? num(el.value) : el.value; });
    });
    applyAutoNature(doc);
  }

  function clientSummary(c) {
    if (!c) return "";
    return [clientTypeLabel(c.type), (c.adresse || "").split("\n")[0], c.siren ? "SIREN/SIRET " + c.siren : ""].filter(Boolean).join(" · ");
  }

  function isLastNumber(doc) {
    if (!doc.numero) return false;
    const y = doc.numero.slice(1, 5);
    return nextNumber(doc.type, y + "-01-01") === (TYPES[doc.type].prefix + y + "-" + String(+doc.numero.split("-")[1] + 1).padStart(3, "0"));
  }

  async function editorAction(doc, act, btn) {
    switch (act) {
      case "addLine":
        readForm(doc); doc.lignes.push({ id: uid(), desc: "", detail: "", qte: 1, unite: doc.type === "devis" ? "forfait" : "h", pu: 0 });
        save(true); renderEditor(doc, { reveal: doc.lignes.length - 1, focus: true }); break;
      case "removeLine":
        readForm(doc); doc.lignes.splice(+btn.dataset.i, 1); save(true); renderEditor(doc); break;
      case "newClient":
        readForm(doc);
        openClientModal(null, (c) => { doc.clientId = c.id; applyClientRemise(doc); save(true); renderEditor(doc); });
        break;
      case "import": readForm(doc); save(true); openImportModal(doc); break;
      case "releaseSessions":
        if (await ask("Détacher les sessions ?", "Les " + doc.sessions.length + " sessions ne seront plus rattachées à ce document. Les lignes restent, mais les heures pourront être importées à nouveau.", { ok: "Détacher" })) { doc.sessions = []; save(true); renderEditor(doc); }
        break;
      case "saveDraft":
        // Enregistre tout de suite (sans attendre le délai de l'enregistrement automatique) et le confirme.
        readForm(doc); clearTimeout(saveTimer); saveTimer = null;
        try {
          if (EMBEDDED) {
            if (!storeReady) throw new Error("données pas encore chargées");
            await rpc("saveStore", hostPayload());
          } else localStorage.setItem(STORE_KEY, JSON.stringify(store));
          toast("✓ Brouillon enregistré");
        } catch (e) { toast("⚠ Enregistrement impossible : " + e.message, 5000); }
        break;
      case "emit": await emitDoc(doc); break;
      case "mail": openDocMailModal(doc); break;
      case "delete":
        if (await ask("Supprimer ce brouillon ?", "Il sera supprimé définitivement.", { ok: "Supprimer", tone: "danger" })) {
          store.docs = store.docs.filter((d) => d.id !== doc.id);
          store.suiviMensuel.forEach((l) => { if (l.factureId === doc.id) l.factureId = ""; }); // le mois redevient « à facturer »
          save(true); go("#/documents");
        }
        break;
      case "unissue": {
        /* Facture d'abonnement : elle part avec le rapport. Rapport envoyé = facture chez le client, son numéro ne peut plus être réutilisé. */
        const suivi = store.suiviMensuel.filter((l) => l.factureId === doc.id), envoyee = suivi.find((l) => l.taches.rapport);
        if (envoyee) {
          await notify("Le rapport " + deMois(envoyee.mois) + " est coché « envoyé » : le client a sans doute déjà reçu la facture " + doc.numero + ".\n\nPour la corriger, créez un avoir puis une nouvelle facture. Si rien n'est parti, décochez d'abord « Rapport envoyé » dans le suivi du mois.", { title: "Annulation bloquée" });
          break;
        }
        const isF = doc.type === "facture", isD = doc.type === "devis";
        /* Jointe à un brouillon Gmail : le numéro libéré resterait sur une facture prête à partir. */
        const joint = store.suiviMensuel.map((l) => Object.values(l.brouillons || {}).find((b) => b.facture === doc.id)).concat(Object.values(doc.brouillons || {})).find(Boolean);
        if (joint && !(await ask("Brouillon Gmail à supprimer", (isF ? "La facture " : isD ? "Le devis " : "L'avoir ") + doc.numero + " est joint" + (isF ? "e" : "") + " à un brouillon Gmail du " + rapFrDate(joint.date) + ". S'il est déjà envoyé, gardez " + (isF ? "la facture et créez un avoir" : "le document") + ".\n\nSinon, supprimez d'abord ce brouillon dans Gmail : le client recevrait un document qui n'existe plus.", { ok: "Brouillon supprimé, continuer", cancel: "Garder", tone: "danger" }))) break;
        if (await ask("Annuler l'émission de " + doc.numero + " ?", (suivi.length ? "C'est la facture d'abonnement " + deMois(suivi[0].mois) + ".\n\n" : "") + "N'utilisez ceci que si le document n'a pas encore été envoyé au client. Le numéro sera libéré.", { ok: "Annuler l'émission", cancel: "Garder", tone: "warn" })) {
          store.suiviMensuel.forEach((l) => Object.keys(l.brouillons || {}).forEach((k) => { if (l.brouillons[k].facture === doc.id) delete l.brouillons[k]; }));
          doc.statut = "brouillon"; doc.numero = ""; delete doc.brouillons; delete doc.client; delete doc.emetteur; delete doc.emisLe; save(true); renderEditor(doc);
        }
        break;
      }
      case "accept": doc.statut = "accepte"; save(true); renderEditor(doc); break;
      case "refuse": doc.statut = "refuse"; save(true); renderEditor(doc); break;
      case "reopenQuote": doc.statut = "envoye"; save(true); renderEditor(doc); break;
      case "toDeposit": {
        const pct = num(doc.acomptePct), ht = Math.abs(totals(doc).ht);
        const f = newDoc("facture", doc);
        f.refId = doc.id; f.acompteDe = doc.id; f.objet = "Acompte — " + (doc.objet || "devis " + doc.numero);
        delete f.remiseVal; delete f.remiseType; delete f.remiseLib; // l'acompte est déjà calculé sur le total remisé
        f.lignes = [{ id: uid(), desc: "Acompte de " + fmtQte(pct) + " % sur le devis n° " + doc.numero + " du " + frDate(doc.date),
          detail: doc.objet || "", qte: 1, unite: "forfait", pu: round2(ht * pct / 100), ...mainCls(doc) }];
        f.echeance = f.date;
        save(true); go("#/doc/" + f.id); toast("Facture d'acompte créée à partir du devis " + doc.numero); break;
      }
      case "toInvoice": {
        const deposits = linkedDocs(doc).filter((d) => d.acompteDe === doc.id);
        const drafts = deposits.filter((d) => d.statut === "brouillon");
        if (drafts.length && !(await ask("Acompte encore en brouillon", "La facture d'acompte n'est pas émise : elle ne sera pas déduite de cette facture.\nCréer la facture quand même ?", { ok: "Créer quand même", tone: "warn" }))) break;
        const f = newDoc("facture", doc); f.refId = doc.id; f.objet = doc.objet;
        deposits.filter((d) => d.statut !== "brouillon").forEach((d) => {
          f.lignes.push({ id: uid(), desc: "Acompte versé — facture n° " + d.numero + " du " + frDate(d.date), detail: "", qte: 1, unite: "", pu: -Math.abs(totals(d).ht), ...mainCls(d) });
        });
        save(true); go("#/doc/" + f.id);
        toast((deposits.length ? "Facture de solde" : "Facture") + " créée à partir du devis " + doc.numero); break;
      }
      case "credit": {
        const a = newDoc("avoir", doc); a.refId = doc.id; a.objet = "Avoir sur la facture " + doc.numero + (doc.objet ? " — " + doc.objet : "");
        a.clientId = doc.clientId || ""; a.echeance = a.date; save(true); go("#/doc/" + a.id);
        toast("Avoir créé : ajustez les lignes s'il est partiel"); break;
      }
      case "duplicate": {
        const d = newDoc(doc.type, doc); if (doc.client && !getClient(doc.clientId)) d.clientId = ""; save(true); go("#/doc/" + d.id); toast("Copie créée en brouillon"); break;
      }
      case "print": printDoc(doc); break;
      case "pdf": savePdf(doc); break;
    }
  }

  async function emitDoc(doc) {
    readForm(doc);
    const e = store.emetteur, errs = [];
    if (!doc.clientId || !getClient(doc.clientId)) errs.push("choisir un client");
    if (!doc.lignes.some((l) => l.desc.trim() && lineAmount(l) !== 0)) errs.push("ajouter au moins une ligne avec une désignation et un montant");
    if (!doc.date) errs.push("indiquer la date d'émission");
    if (doc.type === "facture" && doc.date && doc.echeance && doc.echeance < doc.date) errs.push("choisir une échéance qui ne précède pas la date d'émission");
    if (doc.type !== "devis" && !e.siret) errs.push("renseigner votre SIRET dans les Réglages");
    if (!e.nom || !e.adresse) errs.push("renseigner votre nom et adresse dans les Réglages");
    if (errs.length) { notify("Avant d'émettre, il faut :\n• " + errs.join("\n• "), { title: "Document incomplet" }); return; }
    const lastDate = store.docs.filter((d) => d.type === doc.type && d.numero && d.date.slice(0, 4) === doc.date.slice(0, 4)).map((d) => d.date).sort().pop();
    if (lastDate && doc.date < lastDate && !(await ask("Date antérieure", "Un document de la même série est daté du " + frDate(lastDate) + ", après celui-ci. La numérotation doit suivre l'ordre chronologique.\nÉmettre quand même ?", { ok: "Émettre quand même", tone: "warn" }))) return;
    const fxErrs = EMBEDDED ? fxMissing(doc) : [];
    if (fxErrs.length && !(await ask("Facture électronique incomplète", "Le PDF sera une facture simple, pas une facture électronique Factur-X, car il manque :\n• " + fxErrs.join("\n• ") + "\n\nVos informations et celles du client sont figées à l'émission : complétez-les d'abord si besoin.", { ok: "Émettre quand même", tone: "warn" }))) return;
    const numero = nextNumber(doc.type, doc.date);
    const verb = doc.type === "devis" ? "Finaliser ce devis" : "Émettre ce document";
    if (!(await ask(verb + " ?", "Il portera le numéro " + numero + " et ne sera plus modifiable ensuite.", { ok: doc.type === "devis" ? "Finaliser" : "Émettre" }))) return;
    doc.numero = numero;
    doc.statut = doc.type === "devis" ? "envoye" : "emise";
    doc.client = Object.assign({}, getClient(doc.clientId));
    const em = Object.assign({}, e); delete em.logo; doc.emetteur = em;
    doc.tva = Object.assign({}, docRegime(doc));
    doc.emisLe = new Date().toISOString();
    doc.lignes = doc.lignes.filter((l) => l.desc.trim() || lineAmount(l) !== 0);
    save(true); renderEditor(doc); toast(TYPES[doc.type].label + " " + numero + " enregistré(e)");
    archivePdf(doc);
  }

  /* Factures (acompte, solde…) créées à partir d'un devis. */
  function linkedDocs(devis) { return store.docs.filter((d) => d.type === "facture" && d.refId === devis.id); }

  /* Mode intégré : copie PDF de chaque document émis dans Documents\DG-Dev Gestion\Archives\AAAA. */
  function archivePdf(doc) {
    if (!EMBEDDED) return;
    setTimeout(() => {
      rpc("archivePdf", { title: printTitle(doc), year: (doc.date || "").slice(0, 4), xml: fxXmlFor(doc) })
        .then(() => toast("Copie PDF archivée"))
        .catch((e) => toast("⚠ Archive : " + pdfError(e), 6000));
    }, 400);
  }

  /* ---------- Règlement ---------- */
  function paymentPanel(doc) {
    const p = doc.paiement || {}, isA = doc.type === "avoir";
    const modes = ["Virement", "Chèque", "Carte bancaire", "Espèces", "PayPal", "Autre"];
    if (doc.statut === "payee") {
      return `<div class="panel"><div class="panel-head">${isA ? "Remboursement" : "Règlement"}</div><div class="panel-body">
        <div>${isA ? "Remboursé" : "Payée"} le <b>${frDate(p.date)}</b> par <b>${esc(p.mode || "—")}</b>${p.ref ? " · " + esc(p.ref) : ""}</div>
        <button class="btn btn-sm" type="button" id="payUndo" style="align-self:flex-start">Annuler ${isA ? "le remboursement" : "le paiement"}</button></div></div>`;
    }
    return `<div class="panel"><div class="panel-head">${isA ? "Remboursement" : "Règlement"}</div><div class="panel-body">
      <div class="row2">
        <div><label for="payDate">Date</label><input id="payDate" type="date" value="${todayISO()}"></div>
        <div><label for="payMode">Mode</label><select id="payMode">${modes.map((m) => `<option>${m}</option>`).join("")}</select></div>
      </div>
      <div><label for="payRef">Référence (optionnel)</label><input id="payRef" placeholder="N° de chèque, libellé du virement…"></div>
      <button class="btn btn-primary" type="button" id="payOk" style="align-self:flex-start">✓ Marquer comme ${isA ? "remboursé" : "payée"}</button>
    </div></div>`;
  }
  function bindPaymentPanel(doc) {
    const ok = $("#payOk"), undo = $("#payUndo");
    if (ok) ok.addEventListener("click", () => {
      const date = $("#payDate").value; if (!date) { notify("Indiquez la date du paiement."); return; }
      doc.paiement = { date, mode: $("#payMode").value, ref: $("#payRef").value.trim() };
      doc.statut = "payee"; save(true); renderEditor(doc);
    });
    if (undo) undo.addEventListener("click", async () => {
      if (!(await ask("Annuler le paiement ?", "Le document repassera en « émise », non payée.", { ok: "Annuler le paiement", cancel: "Garder", tone: "warn" }))) return;
      doc.statut = "emise"; delete doc.paiement; save(true); renderEditor(doc);
    });
  }

  /* =================== Répartition des encaissements par catégorie =================== */
  /* Un document payé = une ligne par couple catégorie / type. Le montant encaissé (HT, négatif
     pour un avoir) est réparti au prorata des lignes, remise globale comprise ; l'arrondi va au
     groupe le plus important. Sert au suivi financier et au tableau de bord. */
  const SHEET_MODES = { "Carte bancaire": "Carte" };
  /* La TVA éventuelle n'entre pas dans le montant (elle est reversée) ; en franchise HT = TTC. */
  function sheetRows(doc) {
    const total = totals(doc).ht, c = clientOf(doc) || {}, p = doc.paiement || {};
    const groups = new Map();
    doc.lignes.forEach((l) => {
      const a = lineAmount(l); if (!a) return;
      const k = lineCat(l) + "\u0001" + lineTyp(l);
      const g = groups.get(k) || { cat: lineCat(l), typ: lineTyp(l), base: 0, desc: [] };
      g.base = round2(g.base + a);
      if (a > 0 && l.desc.trim()) g.desc.push(l.desc.trim().split("\n")[0]);
      groups.set(k, g);
    });
    let gs = [...groups.values()].filter((g) => g.base !== 0);
    if (!gs.length) gs = [{ cat: lineCat(), typ: lineTyp(), base: 1, desc: [] }];
    const sum = gs.reduce((a, g) => a + g.base, 0) || 1;
    gs.forEach((g) => { g.amount = round2(total * g.base / sum); });
    const big = gs.reduce((a, g) => (Math.abs(g.base) > Math.abs(a.base) ? g : a), gs[0]);
    big.amount = round2(big.amount + total - gs.reduce((a, g) => a + g.amount, 0));
    const mode = SHEET_MODES[p.mode] || p.mode || "";
    return gs.map((g) => {
      let label = gs.length > 1 && g.desc.length ? [...new Set(g.desc)].join(" ; ") : doc.objet || g.desc[0] || "";
      if (label.length > 150) label = label.slice(0, 147) + "…";
      return [p.date, c.nom || "", label, g.cat, g.typ, g.amount, doc.numero, mode];
    });
  }

  /* =================== Aperçu A4 =================== */
  function drawPaper(doc) { $("#paper").innerHTML = paperHTML(doc); }

  function paperHTML(doc) {
    const e = emetteurOf(doc), c = clientOf(doc) || {};
    const t = totals(doc), isF = doc.type === "facture", isD = doc.type === "devis", isA = doc.type === "avoir";
    const sign = isA ? -1 : 1, franchise = t.regime !== "tva";
    const ref = doc.refId ? getDoc(doc.refId) : null;
    const logo = store.emetteur.logo || DEFAULT_LOGO;
    const metaLines = [e.adresse, e.tel ? "Tél. " + e.tel : "", e.email, e.site].filter(Boolean).join("\n");
    const ids = [e.siret ? "SIRET : " + e.siret : "", e.tvaIntra && !franchise ? "TVA intracom. : " + e.tvaIntra : ""].filter(Boolean).join("\n");

    const dates = [];
    dates.push("Date : <b>" + (frDate(doc.date) || "—") + "</b>");
    if (isF && doc.echeance) dates.push("Échéance : <b>" + frDate(doc.echeance) + "</b>");
    if (isD && doc.echeance) dates.push("Valable jusqu'au : <b>" + frDate(doc.echeance) + "</b>");
    if (doc.periodeDu || doc.periodeAu) {
      dates.push(doc.periodeDu && doc.periodeAu && doc.periodeDu !== doc.periodeAu
        ? "Prestation : du <b>" + frDate(doc.periodeDu) + "</b> au <b>" + frDate(doc.periodeAu) + "</b>"
        : "Prestation le : <b>" + frDate(doc.periodeDu || doc.periodeAu) + "</b>");
    }
    if (ref && ref.numero) dates.push((isA ? "Facture d'origine : " : "Devis : ") + "<b>" + esc(ref.numero) + "</b>");

    const rows = doc.lignes.filter((l) => l.desc || lineAmount(l)).map((l) => `<tr>
      <td>${esc(l.desc || "—")}${l.detail ? `<div class="detail">${esc(l.detail)}</div>` : ""}${lineRemise(l) ? `<div class="detail l-remise">Remise${l.remiseType === "eur" ? "" : " " + fmtQte(lineRemisePct(l)) + " %"} : ${euro(-sign * lineRemise(l))} (au lieu de ${euro(sign * lineGross(l))})</div>` : ""}</td>
      <td class="r num">${fmtQte(num(l.qte))}${l.unite ? " " + esc(l.unite) : ""}</td>
      <td class="r num">${euro(num(l.pu))}</td>
      <td class="r num">${euro(sign * lineAmount(l))}</td></tr>`).join("")
      || `<tr><td colspan="4" class="empty-note">Ajoutez des lignes dans le panneau de gauche…</td></tr>`;

    const remRows = t.remise ? `<tr><td class="lbl">${franchise ? "Sous-total" : "Sous-total HT"}</td><td class="val">${euro(t.brut)}</td></tr>
         <tr class="remise"><td class="lbl">${esc(remiseLabel(doc))}</td><td class="val">${euro(-t.remise)}</td></tr>` : "";
    const totRows = remRows + (franchise
      ? `<tr class="ttc"><td class="lbl">${isA ? "Montant de l'avoir" : isD ? "Total" : "Net à payer"}</td><td class="val">${euro(t.ttc)}</td></tr>`
      : `<tr><td class="lbl">Total HT</td><td class="val">${euro(t.ht)}</td></tr>
         <tr><td class="lbl">TVA (${fmtQte(t.taux)} %)</td><td class="val">${euro(t.tva)}</td></tr>
         <tr class="ttc"><td class="lbl">${isA ? "Montant de l'avoir TTC" : isD ? "Total TTC" : "Net à payer TTC"}</td><td class="val">${euro(t.ttc)}</td></tr>`);

    const bank = [e.iban ? "IBAN : " + e.iban : "", e.bic ? "BIC : " + e.bic : "", e.banque ? "Banque : " + e.banque : "", e.iban ? "Titulaire : " + e.nom : ""].filter(Boolean).join("\n");

    const mentions = [];
    if (franchise) mentions.push("TVA non applicable, art. 293 B du CGI.");
    if (isA && ref) mentions.push("Avoir relatif à la facture n° " + (ref.numero || "—") + " du " + frDate(ref.date) + ".");
    if (isF && doc.acompteDe && ref) mentions.push("Facture d'acompte relative au devis n° " + (ref.numero || "—") + " du " + frDate(ref.date) + ".");
    if (isF) {
      mentions.push("Pas d'escompte pour paiement anticipé.");
      if (c.type !== "part") mentions.push("En cas de retard de paiement : pénalités au taux de 3 fois le taux d'intérêt légal, et indemnité forfaitaire pour frais de recouvrement de 40 € (art. L441-10 et D441-5 du Code de commerce).");
    }
    if (e.assurance) mentions.push("Assurance responsabilité civile professionnelle : " + e.assurance + ".");
    if (e.mentions) mentions.push(e.mentions);
    mentions.push([e.nom, "Entrepreneur individuel", e.siret ? "SIRET " + e.siret : "", e.site].filter(Boolean).join(" — "));

    return `<div class="facture">
      ${doc.statut === "brouillon" ? `<div class="watermark">BROUILLON</div>` : ""}
      <div class="fac-top">
        <div class="fac-emetteur">
          <img class="fac-logo" src="${esc(logo)}" alt="">
          <div class="fac-club">${esc(e.nom || "Votre nom EI")}</div>
          ${e.tagline ? `<div class="fac-tagline">${esc(e.tagline)}</div>` : ""}
          <div class="meta">${esc(metaLines)}</div>
          ${ids ? `<div class="meta">${esc(ids)}</div>` : ""}
        </div>
        <div class="fac-title">
          <h2>${TYPES[doc.type].label}</h2>
          <div class="fac-num">${doc.numero ? "N° " + esc(doc.numero) : "Brouillon — non numéroté"}</div>
          <div class="dates">${dates.join("<br>")}</div>
          <div class="fac-client"><div class="box">
            <div class="lbl">${isD ? "Client" : isA ? "Avoir au bénéfice de" : "Facturé à"}</div>
            <div class="nom">${esc(c.nom || "—")}</div>
            ${c.contact ? `<div class="adr">À l'attention de ${esc(c.contact)}</div>` : ""}
            <div class="adr">${esc(c.adresse || "")}</div>
            <div class="adr">${esc([c.siren ? "SIREN/SIRET : " + c.siren : "", c.tva ? "TVA intracom. : " + c.tva : ""].filter(Boolean).join("\n"))}</div>
          </div></div>
        </div>
      </div>
      ${doc.objet ? `<div class="fac-objet"><b>Objet :</b> ${esc(doc.objet)}</div>` : ""}
      ${isA ? "" : `<div class="fac-objet" style="margin-top:-6px; font-size:11px; color:#6b7188">Nature de l'opération : ${esc(natureText(doc.nature || e.natureOperation || NATURES[0]))}</div>`}
      <table class="fac-lignes">
        <thead><tr><th>Désignation</th><th class="r">Qté</th><th class="r">Prix unit.${franchise ? "" : " HT"}</th><th class="r">Montant${franchise ? "" : " HT"}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="fac-totaux"><table>${totRows}</table></div>
      ${doc.notes ? `<div class="fac-block" style="margin-top:18px"><div class="lbl">Note</div><div class="txt">${esc(doc.notes)}</div></div>` : ""}
      ${isF ? `<div class="fac-paiement">
        <div class="fac-block"><div class="lbl">Règlement</div><div class="txt">${esc(doc.conditions || "")}${doc.echeance ? "\nÀ régler au plus tard le " + frDate(doc.echeance) + "." : ""}</div></div>
        ${bank ? `<div class="fac-block"><div class="lbl">Coordonnées bancaires</div><div class="txt">${esc(bank)}</div></div>` : ""}
      </div>` : ""}
      ${doc.statut === "payee" && doc.paiement ? `<div class="fac-paid">${isA ? "REMBOURSÉ" : "PAYÉE"} LE ${frDate(doc.paiement.date)} — ${esc((doc.paiement.mode || "").toUpperCase())}</div>` : ""}
      ${isD && num(doc.acomptePct) > 0 ? `<div class="fac-block" style="margin-top:18px"><div class="lbl">Conditions</div><div class="txt">Acompte de ${fmtQte(num(doc.acomptePct))} % à la signature, soit ${euro(round2(t.ttc * num(doc.acomptePct) / 100))}${franchise ? "" : " TTC"}. Solde à la livraison.</div></div>` : ""}
      ${isD ? `<div class="fac-signature"><div class="box"><b>Bon pour accord</b><br>Date, signature et mention manuscrite « Bon pour accord ».</div></div>` : ""}
      <div class="fac-mentions">${esc(mentions.join("\n"))}</div>
    </div>`;
  }

  /* =================== Factur-X (facture électronique, profil EN 16931) =================== */
  const FX_TYPES = { facture: "380", avoir: "381" };
  const FX_UNITS = { h: "HUR", jour: "DAY", mois: "MON", an: "ANN" };
  const digits = (s) => String(s || "").replace(/\D/g, "");
  const sirenOf = (s) => { const d = digits(s); return d.length === 9 || d.length === 14 ? d.slice(0, 9) : ""; };
  /* Adresse saisie sur plusieurs lignes : la ligne « 75001 Paris » donne le code postal et la ville. */
  function parseAdresse(txt) {
    const lines = String(txt || "").split("\n").map((s) => s.trim()).filter(Boolean);
    const i = lines.findIndex((l) => /^\d{5}\s+\S/.test(l));
    if (i < 0) return null;
    const m = lines[i].match(/^(\d{5})\s+(.+)$/);
    const rest = lines.filter((_, k) => k !== i && !/^france$/i.test(lines[k]));
    return { cp: m[1], ville: m[2], l1: rest[0] || "", l2: rest.slice(1).join(", ") };
  }
  /* Ce qui manque pour produire une facture Factur-X conforme (liste vide = c'est bon). */
  function facturXCheck(doc) {
    const e = emetteurOf(doc), c = clientOf(doc) || {}, errs = [];
    if (!FX_TYPES[doc.type]) return ["seules les factures et les avoirs sont concernés"];
    if (doc.statut === "brouillon") errs.push("émettre le document (il n'a pas encore de numéro)");
    if (c.type === "part") errs.push("le client est un particulier : la facture électronique ne concerne que les clients professionnels");
    if (digits(e.siret).length !== 14) errs.push("votre SIRET (14 chiffres) dans les Réglages");
    if (!parseAdresse(e.adresse)) errs.push("votre adresse dans les Réglages, avec une ligne « code postal + ville » (ex. 75001 Paris)");
    if (c.type !== "part") {
      if (!sirenOf(c.siren)) errs.push("le SIREN ou SIRET du client (fiche client)");
      if (!parseAdresse(c.adresse)) errs.push("l'adresse du client, avec une ligne « code postal + ville »");
    }
    if (docRegime(doc).regime === "tva" && !e.tvaIntra) errs.push("votre n° de TVA intracommunautaire (régime TVA)");
    if (doc.type === "avoir" && !(doc.refId && getDoc(doc.refId) && getDoc(doc.refId).numero)) errs.push("la facture d'origine de l'avoir");
    if (!doc.lignes.some((l) => lineAmount(l))) errs.push("au moins une ligne chiffrée");
    return errs;
  }
  /* Ce qui manque pour une facture ou un avoir à un client professionnel (rien pour un particulier ou un devis).
     Le numéro n'est pas compté : il est attribué à l'émission. */
  function fxMissing(doc) {
    if (!FX_TYPES[doc.type] || (clientOf(doc) || {}).type === "part") return [];
    return facturXCheck(doc).filter((m) => !/numéro/.test(m));
  }
  /* XML à joindre au PDF, ou "" si le document ne peut pas être une facture électronique. */
  function fxXmlFor(doc) {
    if (!FX_TYPES[doc.type] || (clientOf(doc) || {}).type === "part" || facturXCheck(doc).length) return "";
    try { return facturXML(doc); } catch (e) { console.error(e); return ""; }
  }
  /* XML CII (Cross Industry Invoice) embarqué dans le PDF/A-3 sous le nom factur-x.xml. */
  function facturXML(doc) {
    const e = emetteurOf(doc), c = clientOf(doc) || {};
    const x = (s) => esc(String(s == null ? "" : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ""));
    const amt = (n) => round2(n).toFixed(2);
    const qty = (n) => String(Math.round(n * 10000) / 10000);
    const d102 = (iso) => `<udt:DateTimeString format="102">${String(iso).slice(0, 10).replace(/-/g, "")}</udt:DateTimeString>`;
    const r = docRegime(doc), franchise = r.regime !== "tva", taux = franchise ? 0 : num(r.taux);
    const cat = franchise ? "E" : "S";
    const exo = franchise ? "<ram:ExemptionReason>TVA non applicable, art. 293 B du CGI</ram:ExemptionReason>" : "";
    const exoCode = franchise ? "<ram:ExemptionReasonCode>VATEX-FR-FRANCHISE</ram:ExemptionReasonCode>" : "";
    const lineTax = `<ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>${cat}</ram:CategoryCode><ram:RateApplicablePercent>${amt(taux)}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`;
    const ref = doc.refId ? getDoc(doc.refId) : null;
    const nature = doc.nature || e.natureOperation || NATURES[0];
    // Cadre de facturation (BT-23) : 1 = facture classique, 4 = facture définitive après acompte(s).
    const final = doc.type === "facture" && !doc.acompteDe && doc.lignes.some((l) => lineAmount(l) < 0);
    const cadre = (/mixte/i.test(nature) ? "M" : /bien/i.test(nature) ? "B" : "S") + (final ? "4" : "1");
    const typeCode = doc.type === "facture" && doc.acompteDe ? "386" : FX_TYPES[doc.type];

    // Lignes : quantité négative pour les lignes en moins (ex. acompte déjà versé), le prix restant positif.
    let lineSum = 0, n = 0;
    const lines = doc.lignes.filter((l) => l.desc || lineAmount(l)).map((l) => {
      let q = num(l.qte), pu = num(l.pu);
      if (pu < 0) { pu = -pu; q = -q; }
      const rem = lineGross(l) > 0 ? lineRemise(l) : 0;
      const total = round2(q * pu - rem);
      lineSum = round2(lineSum + total);
      const allow = rem ? `<ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>false</udt:Indicator></ram:ChargeIndicator>${l.remiseType !== "eur" ? `<ram:CalculationPercent>${qty(lineRemisePct(l))}</ram:CalculationPercent><ram:BasisAmount>${amt(lineGross(l))}</ram:BasisAmount>` : ""}<ram:ActualAmount>${amt(rem)}</ram:ActualAmount><ram:Reason>Remise</ram:Reason></ram:SpecifiedTradeAllowanceCharge>` : "";
      return `<ram:IncludedSupplyChainTradeLineItem>
<ram:AssociatedDocumentLineDocument><ram:LineID>${++n}</ram:LineID></ram:AssociatedDocumentLineDocument>
<ram:SpecifiedTradeProduct><ram:Name>${x(l.desc || "—")}</ram:Name>${l.detail ? `<ram:Description>${x(l.detail)}</ram:Description>` : ""}</ram:SpecifiedTradeProduct>
<ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${qty(pu)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
<ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="${FX_UNITS[l.unite] || "C62"}">${qty(q)}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
<ram:SpecifiedLineTradeSettlement>${lineTax}${allow}<ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${amt(total)}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
</ram:IncludedSupplyChainTradeLineItem>`;
    }).join("\n");

    const remise = remiseOf(doc);
    const basis = round2(lineSum - remise);
    const tva = franchise ? 0 : round2(basis * taux / 100);
    const grand = round2(basis + tva);

    const party = (p) => {
      const a = parseAdresse(p.adresse) || {};
      const siret = digits(p.siret), siren = sirenOf(p.siret);
      const elec = (p.adresseElec || "").trim() || siren;
      return `${siret.length === 14 ? `<ram:GlobalID schemeID="0009">${siret}</ram:GlobalID>` : ""}<ram:Name>${x(p.nom)}</ram:Name>`
        + (siren ? `<ram:SpecifiedLegalOrganization><ram:ID schemeID="0002">${siren}</ram:ID></ram:SpecifiedLegalOrganization>` : "")
        + (p.contact || p.email || p.tel ? `<ram:DefinedTradeContact>${p.contact ? `<ram:PersonName>${x(p.contact)}</ram:PersonName>` : ""}${p.tel ? `<ram:TelephoneUniversalCommunication><ram:CompleteNumber>${x(p.tel)}</ram:CompleteNumber></ram:TelephoneUniversalCommunication>` : ""}${p.email ? `<ram:EmailURIUniversalCommunication><ram:URIID>${x(p.email)}</ram:URIID></ram:EmailURIUniversalCommunication>` : ""}</ram:DefinedTradeContact>` : "")
        + `<ram:PostalTradeAddress>${a.cp ? `<ram:PostcodeCode>${a.cp}</ram:PostcodeCode>` : ""}${a.l1 ? `<ram:LineOne>${x(a.l1)}</ram:LineOne>` : ""}${a.l2 ? `<ram:LineTwo>${x(a.l2)}</ram:LineTwo>` : ""}${a.ville ? `<ram:CityName>${x(a.ville)}</ram:CityName>` : ""}<ram:CountryID>FR</ram:CountryID></ram:PostalTradeAddress>`
        + (elec ? `<ram:URIUniversalCommunication><ram:URIID schemeID="0225">${x(elec)}</ram:URIID></ram:URIUniversalCommunication>` : "")
        + (p.tva ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${x(String(p.tva).replace(/\s/g, ""))}</ram:ID></ram:SpecifiedTaxRegistration>` : "")
        + (p.fiscal ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">${x(p.fiscal)}</ram:ID></ram:SpecifiedTaxRegistration>` : "");
    };
    // En franchise sans n° de TVA, l'identifiant fiscal (BT-32) est le SIREN.
    const seller = { nom: e.nom, adresse: e.adresse, siret: e.siret, email: e.email, tel: e.tel, adresseElec: e.adresseElec,
      tva: e.tvaIntra || "", fiscal: !e.tvaIntra ? sirenOf(e.siret) : "" };
    const buyer = { nom: c.nom, adresse: c.adresse, siret: c.siren, contact: c.contact, email: c.email, adresseElec: c.adresseElec, tva: c.tva || "" };

    const notes = [
      ["PMT", "Indemnité forfaitaire pour frais de recouvrement en cas de retard de paiement : 40 €."],
      ["PMD", "Pénalités de retard : 3 fois le taux d'intérêt légal (art. L441-10 du Code de commerce)."],
      ["AAB", "Pas d'escompte pour paiement anticipé."]
    ];
    if (doc.objet) notes.unshift(["", "Objet : " + doc.objet]);
    if (doc.notes) notes.push(["", doc.notes]);
    const noteXml = notes.map(([code, txt]) => `<ram:IncludedNote><ram:Content>${x(txt)}</ram:Content>${code ? `<ram:SubjectCode>${code}</ram:SubjectCode>` : ""}</ram:IncludedNote>`).join("");

    const iban = String(e.iban || "").replace(/\s/g, "").toUpperCase(), bic = String(e.bic || "").replace(/\s/g, "").toUpperCase();
    const payMeans = iban ? `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${x(iban)}</ram:IBANID>${e.nom ? `<ram:AccountName>${x(e.nom)}</ram:AccountName>` : ""}</ram:PayeePartyCreditorFinancialAccount>${bic ? `<ram:PayeeSpecifiedCreditorFinancialInstitution><ram:BICID>${x(bic)}</ram:BICID></ram:PayeeSpecifiedCreditorFinancialInstitution>` : ""}</ram:SpecifiedTradeSettlementPaymentMeans>` : "";
    const terms = doc.conditions || doc.echeance ? `<ram:SpecifiedTradePaymentTerms>${doc.conditions ? `<ram:Description>${x(doc.conditions)}</ram:Description>` : ""}${doc.echeance ? `<ram:DueDateDateTime>${d102(doc.echeance)}</ram:DueDateDateTime>` : ""}</ram:SpecifiedTradePaymentTerms>` : "";
    // BT-72 (date de livraison / fin de prestation) : un bloc livraison vide déclenche l'avertissement PEPPOL-EN16931-R008.
    const period = doc.periodeDu || doc.periodeAu ? `<ram:BillingSpecifiedPeriod><ram:StartDateTime>${d102(doc.periodeDu || doc.periodeAu)}</ram:StartDateTime><ram:EndDateTime>${d102(doc.periodeAu || doc.periodeDu)}</ram:EndDateTime></ram:BillingSpecifiedPeriod>` : "";
    const tradeTax = (calc, base) => `<ram:ApplicableTradeTax><ram:CalculatedAmount>${amt(calc)}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode>${exo}<ram:BasisAmount>${amt(base)}</ram:BasisAmount><ram:CategoryCode>${cat}</ram:CategoryCode>${exoCode}<ram:RateApplicablePercent>${amt(taux)}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`;
    const globalAllow = remise ? `<ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>false</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>${amt(remise)}</ram:ActualAmount><ram:Reason>${x(remiseLabel(doc))}</ram:Reason><ram:CategoryTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>${cat}</ram:CategoryCode><ram:RateApplicablePercent>${amt(taux)}</ram:RateApplicablePercent></ram:CategoryTradeTax></ram:SpecifiedTradeAllowanceCharge>` : "";
    const refDoc = ref && ref.numero && doc.type === "avoir" ? `<ram:InvoiceReferencedDocument><ram:IssuerAssignedID>${x(ref.numero)}</ram:IssuerAssignedID>${ref.date ? `<ram:FormattedIssueDateTime><qdt:DateTimeString format="102">${ref.date.slice(0, 10).replace(/-/g, "")}</qdt:DateTimeString></ram:FormattedIssueDateTime>` : ""}</ram:InvoiceReferencedDocument>` : "";

    return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
<rsm:ExchangedDocumentContext><ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>${cadre}</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
<rsm:ExchangedDocument><ram:ID>${x(doc.numero)}</ram:ID><ram:TypeCode>${typeCode}</ram:TypeCode><ram:IssueDateTime>${d102(doc.date)}</ram:IssueDateTime>${noteXml}</rsm:ExchangedDocument>
<rsm:SupplyChainTradeTransaction>
${lines}
<ram:ApplicableHeaderTradeAgreement><ram:SellerTradeParty>${party(seller)}</ram:SellerTradeParty><ram:BuyerTradeParty>${party(buyer)}</ram:BuyerTradeParty></ram:ApplicableHeaderTradeAgreement>
<ram:ApplicableHeaderTradeDelivery><ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime>${d102(doc.periodeAu || doc.periodeDu || doc.date)}</ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent></ram:ApplicableHeaderTradeDelivery>
<ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>${payMeans}${tradeTax(tva, basis)}${period}${globalAllow}${terms}<ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>${amt(lineSum)}</ram:LineTotalAmount><ram:ChargeTotalAmount>0.00</ram:ChargeTotalAmount><ram:AllowanceTotalAmount>${amt(remise)}</ram:AllowanceTotalAmount><ram:TaxBasisTotalAmount>${amt(basis)}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="EUR">${amt(tva)}</ram:TaxTotalAmount><ram:GrandTotalAmount>${amt(grand)}</ram:GrandTotalAmount><ram:TotalPrepaidAmount>0.00</ram:TotalPrepaidAmount><ram:DuePayableAmount>${amt(grand)}</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>${refDoc}</ram:ApplicableHeaderTradeSettlement>
</rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`;
  }

  /* Titre du document imprimé (= nom de fichier PDF proposé). */
  function printTitle(doc) {
    const c = clientOf(doc) || {};
    return [docTitle(doc), c.nom].filter(Boolean).join(" - ");
  }

  /* Message d'erreur du PDF : « FX: » = PDF simple enregistré, seule la partie Factur-X a échoué. */
  function pdfError(e) {
    return e.message.startsWith("FX:") ? "Le PDF est enregistré, mais sans facture électronique Factur-X : " + e.message.slice(3) : "PDF impossible : " + e.message;
  }

  /* Ouvre la plateforme agréée choisie dans les Réglages (lien web seulement). */
  function paOuvrir(url) {
    url = (url || "").trim();
    if (!/^https?:\/\/\S+$/i.test(url)) return notify("Indiquez d'abord l'adresse de la plateforme, qui commence par https://");
    if (EMBEDDED) rpc("openExternal", { url }).catch((er) => notify("Impossible d'ouvrir le lien : " + er.message));
    else window.open(url, "_blank", "noopener");
  }
  /* Mode intégré : DG-Dev Gestion enregistre le PDF (A4, sans en-têtes du navigateur) puis l'ouvre. */
  async function savePdf(doc) {
    const missing = doc.statut === "brouillon" ? [] : fxMissing(doc);
    if (missing.length && !(await ask("Facture électronique incomplète", "Ce PDF ne sera pas une facture électronique Factur-X, car il manque :\n• " + missing.join("\n• "), { ok: "Enregistrer un PDF simple", tone: "warn" }))) return;
    const xml = fxXmlFor(doc);
    rpc("savePdf", { title: printTitle(doc), xml })
      .then((path) => { if (path) toast(xml ? "PDF Factur-X enregistré" + (store.emetteur.paNom ? " : à déposer sur " + store.emetteur.paNom : "") : "PDF enregistré"); })
      .catch((e) => notify(pdfError(e)));
  }

  const printDoc = (doc) => imprimer(printTitle(doc));
  function imprimer(titre) {
    const old = document.title;
    document.title = titre;
    const restore = () => { document.title = old; window.removeEventListener("afterprint", restore); };
    window.addEventListener("afterprint", restore);
    window.print();
  }

  /* =================== Clients =================== */
  function clientFormHTML(c) {
    c = c || {};
    return `
      <div><label for="c_nom">Nom / raison sociale</label><input id="c_nom" value="${esc(c.nom)}" placeholder="Société, association ou nom du particulier"></div>
      <div class="row2">
        <div><label for="c_type">Type</label><select id="c_type">${CLIENT_TYPES.map(([v, lbl]) => `<option value="${v}" ${(c.type || "pro") === v ? "selected" : ""}>${lbl}</option>`).join("")}</select></div>
        <div><label for="c_contact">À l'attention de</label><input id="c_contact" value="${esc(c.contact)}" placeholder="Nom du contact"></div>
      </div>
      <div><label for="c_adresse">Adresse</label><textarea id="c_adresse" placeholder="Rue&#10;Code postal Ville">${esc(c.adresse)}</textarea></div>
      <div class="row2">
        <div><label for="c_siren">SIREN / SIRET</label><input id="c_siren" value="${esc(c.siren)}"></div>
        <div><label for="c_tva">N° TVA intracom.</label><input id="c_tva" value="${esc(c.tva)}"></div>
      </div>
      <div class="row2">
        <div><label for="c_email">E-mail</label><input id="c_email" type="email" value="${esc(c.email)}"></div>
        <div><label for="c_tel">Téléphone</label><input id="c_tel" value="${esc(c.tel)}"></div>
      </div>
      <div><label for="c_remisePct">Remise habituelle (%)</label><input id="c_remisePct" type="number" step="1" min="0" max="100" value="${esc(c.remisePct || "")}" placeholder="0">
        <div class="hint">Appliquée automatiquement aux nouveaux devis et factures de ce client (ex. 15 % pour une association).</div></div>
      <div><label for="c_notes">Notes internes</label><textarea id="c_notes">${esc(c.notes)}</textarea></div>
      <div class="hint">Le SIREN du client professionnel devient une mention obligatoire avec la facturation électronique.</div>`;
  }
  function readClientForm(root, c) {
    ["nom", "type", "contact", "adresse", "siren", "tva", "email", "tel", "notes", "remisePct"].forEach((k) => { c[k] = $("#c_" + k, root).value.trim(); });
    return c;
  }

  /* Historique d'un client : documents, synthèse des montants et travail suivi dans DG-Dev Gestion. */
  function clientHistoryHTML(c) {
    const docs = store.docs.filter((d) => d.clientId === c.id).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const issued = docs.filter((d) => d.statut !== "brouillon");
    const sum = (arr) => round2(arr.reduce((t, d) => t + totals(d).ttc, 0));
    // Même logique que le tableau de bord : les avoirs comptent en négatif partout,
    // si bien que Facturé = Payé + Reste dû (une facture annulée par un avoir ne reste pas due).
    const billedDocs = issued.filter((d) => d.type !== "devis");
    const nbFact = billedDocs.filter((d) => d.type === "facture").length;
    const nbAvoir = billedDocs.length - nbFact;
    const billed = sum(billedDocs);
    const paid = sum(billedDocs.filter((d) => d.statut === "payee"));
    const due = round2(billed - paid);
    const late = billedDocs.filter((d) => d.type === "facture" && status(d).key === "late").length;
    const quotes = issued.filter((d) => d.type === "devis" && status(d).key === "sent");
    const kpi = (lbl, val, sub) => `<div class="kpi"><div class="k-lbl">${lbl}</div><div class="k-val">${val}</div><div class="k-sub">${sub}</div></div>`;
    return `<div class="panel" id="clientHistory">
      <div class="panel-head">Historique</div>
      <div class="panel-body">
        <div class="kpis hist-kpis">
          ${kpi("Facturé (TTC)", euro(billed), nbFact + " facture(s)" + (nbAvoir ? " · " + nbAvoir + " avoir(s) déduit(s)" : ""))}
          ${kpi("Payé", euro(paid), "factures payées" + (nbAvoir ? ", avoirs remboursés déduits" : ""))}
          ${due < 0
            ? kpi("Avoir à rembourser", euro(-due), "le client a un crédit chez vous")
            : kpi("Reste dû", euro(due), late ? `<span style="color:var(--danger)">${late} facture(s) en retard</span>` : due > 0 ? "aucun retard" : "tout est réglé")}
          ${kpi("Devis en attente", euro(sum(quotes)), quotes.length + " devis envoyé(s)")}
        </div>
        <div class="hist-title">Documents</div>
        ${docs.length ? `<table class="table">
          <thead><tr><th>Numéro</th><th>Date</th><th>Objet</th><th class="r">Montant</th><th>Statut</th></tr></thead>
          <tbody>${docs.map((d) => `<tr class="click" data-open="${d.id}">
            <td><b>${esc(d.numero || "—")}</b><div class="sub">${TYPES[d.type].label}</div></td>
            <td class="num">${frDate(d.date)}</td>
            <td>${esc(d.objet || "")}</td>
            <td class="r num">${euro(totals(d).ttc)}</td>
            <td>${badge(d)}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">Aucun document pour ce client.</div>`}
        <div class="hist-title">Travail suivi (DG-Dev Gestion)</div>
        <div id="histWork"><div class="sub">${EMBEDDED || TT ? "Lecture des heures…" : "Les heures suivies apparaissent ici quand la facturation est ouverte depuis DG-Dev Gestion."}</div></div>
      </div></div>`;
  }
  function fillClientWork(c, root) {
    const el = $("#histWork", root);
    if (!el || !TT) return;
    const reserved = reservedSessions(null);
    const same = (a, b) => (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();
    const projs = TT.projects.filter((p) => (p.client_id ? p.client_id === c.id : same(p.client_name, c.nom)));
    if (!projs.length) { el.innerHTML = `<div class="empty">Aucun projet du suivi du temps n'est rattaché à ce client.</div>`; return; }
    const hours = (arr) => arr.reduce((t, x) => t + Math.max(0, x.end - x.start), 0) / 3600000;
    const rows = projs.map((p) => {
      const ss = TT.sessions.filter((x) => x.project_id === p.id && x.start && x.end);
      const open = ss.filter((x) => x.invoice_id == null && !reserved.has(x.id));
      const last = ss.reduce((m, x) => (!m || x.end > m ? x.end : m), null);
      return { p, total: hours(ss), open: hours(open), rate: num(p.hourly_rate), last };
    }).sort((a, b) => (b.last || 0) - (a.last || 0));
    const T = rows.reduce((t, r) => ({ total: t.total + r.total, open: t.open + r.open, amt: t.amt + r.open * r.rate }), { total: 0, open: 0, amt: 0 });
    const cell = (h, txt) => (h > 0 ? txt : "—");
    el.innerHTML = `<table class="table">
      <thead><tr><th>Projet</th><th class="r">Heures</th><th class="r">Non facturées</th><th class="r">À facturer (HT)</th><th>Dernier travail</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td><b>${esc(r.p.name)}</b><div class="sub">${euro(r.rate)} / h</div></td>
        <td class="r num">${fmtHours(r.total)}</td>
        <td class="r num">${cell(r.open, fmtHours(r.open))}</td>
        <td class="r num">${cell(r.open, euro(round2(r.open * r.rate)))}</td>
        <td class="num sub">${r.last ? frDate(isoLocal(r.last)) : "—"}</td></tr>`).join("")}
        ${rows.length > 1 ? `<tr><td><b>Total</b></td><td class="r num"><b>${fmtHours(T.total)}</b></td><td class="r num"><b>${cell(T.open, fmtHours(T.open))}</b></td><td class="r num"><b>${cell(T.open, euro(round2(T.amt)))}</b></td><td></td></tr>` : ""}
      </tbody></table>
      <div class="hint">Heures lues à ${TT.loadedAt.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}. « Non facturées » : sessions terminées qui ne sont reprises dans aucune facture (montant hors remise et hors arrondi).</div>`;
  }

  function renderClients(selId) {
    const list = store.clients.slice().sort((a, b) => a.nom.localeCompare(b.nom));
    const sel = selId === "nouveau" ? null : getClient(selId);
    const stats = (c) => {
      const ds = store.docs.filter((d) => d.clientId === c.id && d.statut !== "brouillon" && d.type !== "devis");
      return { n: store.docs.filter((d) => d.clientId === c.id).length, total: ds.reduce((s, d) => s + totals(d).ttc, 0) };
    };
    app.innerHTML = `
      <div class="page-head"><h2>Clients</h2><div class="spacer"></div><a class="btn btn-primary" href="#/clients/nouveau">＋ Nouveau client</a></div>
      <div class="wrap">
        <div class="panel">
          <div class="panel-head">${list.length} client(s)</div>
          ${list.length ? `<table class="table">${list.map((c) => { const s = stats(c); return `<tr class="click${sel && sel.id === c.id ? " is-sel" : ""}" data-c="${c.id}"><td><b>${esc(c.nom)}</b><div class="sub">${esc(clientSummary(c))}</div></td><td class="r num sub">${s.n} doc.<br>${euro(s.total)}</td></tr>`; }).join("")}</table>` : `<div class="empty">Aucun client. Ils sont aussi créés automatiquement lors d'un import d'heures.</div>`}
        </div>
        ${sel || selId === "nouveau" ? `<div class="client-col"><div class="panel" id="clientPanel">
          <div class="panel-head">${sel ? "Fiche client" : "Nouveau client"}</div>
          <div class="panel-body">${clientFormHTML(sel)}
            <div style="display:flex; gap:8px; flex-wrap:wrap">
              <button class="btn btn-primary" id="cSave">Enregistrer</button>
              ${sel ? `<button class="btn" id="cInvoice">＋ Facture pour ce client</button><button class="btn btn-danger" id="cDel">Supprimer</button>` : ""}
            </div>
          </div></div>${sel ? clientHistoryHTML(sel) : ""}</div>` : `<div class="empty">Sélectionnez un client pour voir ou modifier sa fiche.</div>`}
      </div>`;
    $$("[data-c]").forEach((tr) => tr.addEventListener("click", () => go("#/clients/" + tr.dataset.c)));
    const hist = $("#clientHistory");
    if (hist) {
      $$("[data-open]", hist).forEach((tr) => tr.addEventListener("click", () => go("#/doc/" + tr.dataset.open)));
      // Intégré : heures relues à chaque ouverture de la fiche (le suivi continue pendant ce temps).
      if (EMBEDDED) loadTTFromHost().then(() => fillClientWork(sel, hist)).catch((e) => { const w = $("#histWork", hist); if (w) w.innerHTML = `<div class="notice err">Lecture de DG-Dev Gestion impossible : ${esc(e.message)}</div>`; });
      else fillClientWork(sel, hist);
    }
    const panel = $("#clientPanel");
    if (!panel) return;
    growAll(panel);
    panel.addEventListener("input", (ev) => { if (ev.target.tagName === "TEXTAREA") autoGrow(ev.target); });
    $("#cSave").addEventListener("click", () => {
      const c = readClientForm(panel, sel || { id: uid() });
      if (!c.nom) { notify("Le nom du client est obligatoire."); return; }
      if (!sel) store.clients.push(c);
      save(true); toast("Client enregistré"); go("#/clients/" + c.id);
    });
    if (sel) {
      $("#cInvoice").addEventListener("click", () => { const d = newDoc("facture"); d.clientId = sel.id; applyClientRemise(d); save(true); go("#/doc/" + d.id); });
      $("#cDel").addEventListener("click", async () => {
        const used = store.docs.filter((d) => d.clientId === sel.id && d.statut === "brouillon").length;
        const abos = store.abonnements.filter((a) => a.clientId === sel.id).length;
        if (abos) { notify("Ce client a " + abos + " abonnement" + (abos > 1 ? "s" : "") + " dans le registre. À supprimer d'abord dans l'onglet Abonnements."); return; }
        if (used) { notify("Ce client est utilisé par " + used + " brouillon(s). Supprimez-les ou changez leur client d'abord."); return; }
        if (!(await ask("Supprimer « " + sel.nom + " » ?", "La fiche client sera supprimée. Les documents émis gardent ses coordonnées.", { ok: "Supprimer", tone: "danger" }))) return;
        store.clients = store.clients.filter((c) => c.id !== sel.id); save(true); go("#/clients");
      });
    }
  }

  /* =================== Prestations (catalogue) =================== */
  /* L'ordre des lignes est celui du tableau store.prestations : il sert aussi au menu de l'éditeur de documents.
     Les filtres masquent des lignes sans toucher à cet ordre. Ils sont gardés tant que le logiciel est ouvert. */
  const prestaFilter = { cat: "", typ: "", q: "" };
  /* Recherche sans tenir compte des majuscules ni des accents. */
  const sansAccents = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  function filteredPrestations() {
    const f = prestaFilter, q = sansAccents(f.q);
    return store.prestations.filter((p) => (!f.cat || lineCat(p) === f.cat) && (!f.typ || lineTyp(p) === f.typ)
      && (!q || sansAccents(p.libelle).includes(q) || sansAccents(p.detail).includes(q)));
  }
  /* Groupes : ils servent seulement à ranger l'affichage (page et menu de l'éditeur). Aucun effet sur les taux ni les documents.
     Un groupe est désigné par son nom ; « "" » réunit les prestations sans groupe, toujours en dernier. */
  const SANS_GROUPE = "Sans groupe";
  const GROUPE_COULEURS = ["teal", "sky", "violet", "sun", "coral", "pink"];
  const prestaOuverts = new Set(); // groupes dépliés : tout est replié à l'ouverture du logiciel
  const prestaFiltree = () => !!(prestaFilter.cat || prestaFilter.typ || prestaFilter.q);
  const prestaParGroupe = (list) => store.prestaGroupes.concat("").map((nom) => ({ nom, items: list.filter((p) => (p.groupe || "") === nom) }));
  /* Fenêtre pour créer (nom vide) ou modifier un groupe. onSave reçoit le nom choisi. */
  function openGroupeModal(nom, onSave) {
    const m = openModal(nom ? "Modifier le groupe" : "Nouveau groupe", `<label for="gNom">Nom du groupe</label><input id="gNom" maxlength="60" autocomplete="off" value="${esc(nom)}">`,
      `${nom ? `<button class="btn btn-danger" id="gDel">Supprimer</button><span class="spacer"></span>` : ""}<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="gSave">Enregistrer</button>`);
    const champ = $("#gNom", m), cle = (t) => sansAccents(t).trim();
    const valider = () => {
      const v = champ.value.trim().replace(/\s+/g, " ");
      if (!v) { notify("Le nom du groupe est obligatoire."); return; }
      if (cle(v) === cle(SANS_GROUPE) || store.prestaGroupes.some((g) => g !== nom && cle(g) === cle(v))) { notify("Ce nom de groupe est déjà utilisé."); return; }
      if (nom) {
        store.prestaGroupes = store.prestaGroupes.map((g) => g === nom ? v : g);
        store.prestations.forEach((p) => { if (p.groupe === nom) p.groupe = v; });
        if (prestaOuverts.delete(nom)) prestaOuverts.add(v);
      } else store.prestaGroupes.push(v);
      closeModal(); onSave(v); save(true);
    };
    $("#gSave", m).addEventListener("click", valider);
    champ.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); valider(); } });
    if (nom) $("#gDel", m).addEventListener("click", async () => {
      const n = store.prestations.filter((p) => p.groupe === nom).length;
      if (n && !(await ask("Supprimer le groupe « " + nom + " » ?", "Ses prestations ne sont pas supprimées : elles passent dans « " + SANS_GROUPE + " ».", { ok: "Supprimer le groupe", tone: "danger" }))) return;
      store.prestaGroupes = store.prestaGroupes.filter((g) => g !== nom);
      store.prestations.forEach((p) => { if (p.groupe === nom) delete p.groupe; });
      prestaOuverts.delete(nom);
      save(true); closeModal(); drawPrestations();
    });
    champ.focus(); champ.select();
  }
  /* Groupes qui contiennent déjà des prestations de cette catégorie et de ce type, le plus fourni d'abord
     (à égalité, l'ordre de la page). Le classement suit donc le rangement de l'utilisateur, sans règle à paramétrer. */
  function groupesPour(cat, typ) {
    return prestaParGroupe(store.prestations.filter((p) => lineCat(p) === cat && lineTyp(p) === typ))
      .filter((g) => g.nom && g.items.length).sort((a, b) => b.items.length - a.items.length).map((g) => g.nom);
  }
  /* Fenêtre de création. Avec un groupe imposé (bouton d'un groupe), la catégorie et le type partent de ceux de sa dernière prestation. */
  function openPrestaModal(impose, onSave) {
    const modele = impose ? store.prestations.filter((p) => p.groupe === impose).pop() : { cat: prestaFilter.cat, typ: prestaFilter.typ };
    const m = openModal("Nouvelle prestation", `
      <div><label for="np_libelle">Libellé</label><input id="np_libelle" autocomplete="off"></div>
      <div><label for="np_detail">Détail</label><textarea id="np_detail" rows="2"></textarea></div>
      <div class="row2">
        <div><label for="np_cat">Catégorie</label><select id="np_cat">${listOptions(sheetCats(), lineCat(modele))}</select></div>
        <div><label for="np_typ">Type</label><select id="np_typ">${listOptions(sheetTypes(), lineTyp(modele))}</select></div>
      </div>
      <div class="row2">
        <div><label for="np_unite">Unité</label><select id="np_unite">${unitOptions("forfait")}</select></div>
        <div><label for="np_pu">Prix unitaire HT</label><input id="np_pu" type="number" step="1" placeholder="0"></div>
      </div>
      <div ${store.prestaGroupes.length ? "" : "hidden"}><label for="np_groupe">Groupe</label>
        <select id="np_groupe">${store.prestaGroupes.concat("").map((g) => `<option value="${esc(g)}">${esc(g || SANS_GROUPE)}</option>`).join("")}</select>
        <div class="hint" id="np_aide" aria-live="polite"></div></div>`,
      `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="np_save">Ajouter</button>`);
    const v = (id) => $("#np_" + id, m), groupe = v("groupe"), aide = v("aide");
    let choisi = !!impose; // un groupe choisi à la main n'est plus remplacé
    const proposer = () => {
      if (choisi) return;
      const [premier, ...autres] = groupesPour(v("cat").value, v("typ").value);
      groupe.value = premier || "";
      aide.textContent = !premier ? "Aucun groupe ne contient encore cette catégorie avec ce type. Choisissez-en un si besoin."
        : "Proposé d'après la catégorie et le type." + (autres.length ? " Autre groupe possible : " + autres.join(", ") + "." : "");
    };
    if (impose) groupe.value = impose; else proposer();
    v("cat").addEventListener("change", proposer);
    v("typ").addEventListener("change", proposer);
    groupe.addEventListener("change", () => { choisi = true; aide.textContent = ""; });
    const valider = () => {
      const libelle = v("libelle").value.trim();
      if (!libelle) { notify("Le libellé est obligatoire."); return; }
      const p = { id: uid(), libelle, detail: v("detail").value.trim(), unite: v("unite").value, pu: num(v("pu").value), cat: v("cat").value, typ: v("typ").value };
      if (groupe.value) p.groupe = groupe.value;
      store.prestations.push(p); save(true); closeModal(); onSave(p);
    };
    v("save").addEventListener("click", valider);
    m.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && ev.target.tagName === "INPUT") { ev.preventDefault(); valider(); } });
    v("libelle").focus();
  }
  function renderPrestations() {
    // Valeurs des Réglages, plus celles encore portées par des prestations.
    const choix = (list, val) => [...new Set(list.concat(store.prestations.map(val)))].map((v) => `<option>${esc(v)}</option>`).join("");
    app.innerHTML = `
      <div class="page-head"><h2>Prestations</h2><div class="spacer"></div>
        <div class="filters">
          <select id="pCat" aria-label="Filtrer par catégorie"><option value="">Toutes les catégories</option>${choix(sheetCats(), lineCat)}</select>
          <select id="pTyp" aria-label="Filtrer par type"><option value="">Tous les types</option>${choix(sheetTypes(), lineTyp)}</select>
          <input id="pQ" type="search" placeholder="Rechercher…" aria-label="Rechercher dans le libellé et le détail">
        </div>
        <button class="btn" id="pSave" title="Les modifications sont aussi enregistrées automatiquement">💾 Enregistrer</button><button class="btn btn-primary" id="pAdd">＋ Prestation</button></div>
      <div class="presta-bar"><div class="hint">Catalogue réutilisable dans les factures et devis (menu « Ajouter une prestation du catalogue »). Pour changer l'ordre, faites glisser une ligne par sa poignée ⠿.</div>
        <span class="spacer"></span><button class="btn btn-sm" id="pFoldAll" type="button"></button><button class="btn btn-sm" id="pGroupe" type="button">＋ Groupe</button></div>
      <div id="pListe"></div>`;
    const champs = { cat: $("#pCat"), typ: $("#pTyp"), q: $("#pQ") };
    const sync = () => { Object.keys(champs).forEach((k) => { prestaFilter[k] = champs[k].value.trim(); }); drawPrestations(); };
    Object.keys(champs).forEach((k) => {
      champs[k].value = prestaFilter[k];
      champs[k].addEventListener(k === "q" ? "input" : "change", sync);
    });
    $("#pSave").addEventListener("click", () => saveNow("✓ Prestations enregistrées"));
    const ajouter = (groupe) => openPrestaModal(groupe, (p) => {
      Object.assign(prestaFilter, { cat: "", typ: "", q: "" }); // sinon un filtre pourrait cacher la nouvelle ligne
      prestaOuverts.add(p.groupe || "");
      renderPrestations();
      $(`[data-p="${p.id}"] [data-k="libelle"]`).focus(); // montre où la ligne a été rangée
      toast("Prestation ajoutée" + (store.prestaGroupes.length ? " dans « " + (p.groupe || SANS_GROUPE) + " »" : ""));
    });
    $("#pAdd").addEventListener("click", () => ajouter(""));
    $("#pGroupe").addEventListener("click", () => openGroupeModal("", (nom) => { prestaOuverts.add(nom); drawPrestations(); }));
    $("#pFoldAll").addEventListener("click", () => {
      const all = $$("details.presta-grp"), ouvrir = !all.every((x) => x.open);
      all.forEach((x) => { x.open = ouvrir; });
    });
    const body = $("#pListe");
    const prestaDe = (el) => store.prestations.find((x) => x.id === el.closest("[data-p]").dataset.p);
    body.addEventListener("input", (ev) => {
      const k = ev.target.dataset.k; if (!k) return;
      prestaDe(ev.target)[k] = k === "pu" ? num(ev.target.value) : ev.target.value; save();
    });
    body.addEventListener("change", (ev) => {
      if (!ev.target.matches("[data-vers]")) return;
      const p = prestaDe(ev.target), choix = ev.target.value;
      const deplacer = (nom) => {
        if (nom) p.groupe = nom; else delete p.groupe;
        store.prestations = store.prestations.filter((x) => x !== p).concat(p); // en dernier dans son nouveau groupe
        save(true); drawPrestations(); toast("Prestation déplacée dans « " + (nom || SANS_GROUPE) + " »");
      };
      if (choix !== "+") return deplacer(choix.slice(1));
      ev.target.value = "=" + (p.groupe || ""); // la liste garde le groupe actuel si la fenêtre est annulée
      openGroupeModal("", deplacer);
    });
    body.addEventListener("click", (ev) => {
      const b = ev.target.closest("button"); if (!b) return;
      if (b.dataset.del) { store.prestations = store.prestations.filter((p) => p.id !== b.dataset.del); save(true); drawPrestations(); return; }
      if (b.dataset.ajout !== undefined) return ajouter(b.dataset.ajout);
      if (!b.dataset.gact) return;
      ev.preventDefault(); // un bouton du titre ne replie pas le groupe
      const l = store.prestaGroupes, i = +b.closest("[data-g]").dataset.g;
      if (b.dataset.gact === "nom") return openGroupeModal(l[i], drawPrestations);
      const j = i + (b.dataset.gact === "haut" ? -1 : 1);
      [l[i], l[j]] = [l[j], l[i]]; save(true); drawPrestations();
      // Le focus suit le groupe déplacé, sur l'autre flèche s'il est arrivé au bout.
      const t = $(`[data-g="${j}"]`); (t.querySelector(`[data-gact="${b.dataset.gact}"]:not(:disabled)`) || t.querySelector("[data-gact]:not(:disabled)")).focus();
    });
    bindOrdrePrestations(body);
    sync(); // relit les listes : un filtre dont la valeur n'existe plus revient à « tous »
  }
  function prestaRow(p) {
    const groupe = (nom) => `<option value="=${esc(nom)}" ${(p.groupe || "") === nom ? "selected" : ""}>${esc(nom || SANS_GROUPE)}</option>`;
    return `<tr data-p="${p.id}">
          <td><button class="drag-btn" type="button" title="Glisser pour déplacer la ligne (ou flèches ↑ ↓ du clavier)" aria-label="Déplacer la ligne, avec les flèches haut et bas">⠿</button></td>
          <td><textarea data-k="libelle" rows="1" class="cell-wrap">${esc(p.libelle)}</textarea></td>
          <td><textarea data-k="detail" rows="1" class="cell-wrap">${esc(p.detail)}</textarea></td>
          <td><select data-k="unite">${unitOptions(p.unite)}</select></td>
          <td><input data-k="pu" class="num" type="number" step="1" value="${esc(p.pu)}"></td>
          <td><select data-k="cat">${listOptions(sheetCats(), lineCat(p))}</select></td>
          <td><select data-k="typ">${listOptions(sheetTypes(), lineTyp(p))}</select></td>
          <td><div class="presta-act"><select class="vers-groupe" data-vers title="Changer de groupe" aria-label="Changer de groupe">${store.prestaGroupes.concat("").map(groupe).join("")}<option value="+">＋ Nouveau groupe…</option></select>
            <button class="icon-btn" data-del="${p.id}" title="Supprimer">×</button></div></td></tr>`;
  }
  function drawPrestations() {
    const liste = $("#pListe"), filtre = prestaFiltree(), visibles = filteredPrestations(), nb = store.prestaGroupes.length;
    const table = (items, vide) => `<table class="table">
        <thead><tr><th style="width:44px"></th><th style="width:24%">Libellé</th><th>Détail</th><th style="width:140px">Unité</th><th style="width:120px" class="r">Prix unit. HT</th><th style="width:210px">Catégorie</th><th style="width:160px">Type</th><th style="width:96px"></th></tr></thead>
        <tbody>${items.map(prestaRow).join("") || `<tr><td colspan="8" class="empty">${vide}</td></tr>`}</tbody></table>`;
    const outils = (i) => `<button class="grp-btn" type="button" data-gact="haut" title="Monter le groupe" aria-label="Monter le groupe" ${i ? "" : "disabled"}>↑</button><button class="grp-btn" type="button" data-gact="bas" title="Descendre le groupe" aria-label="Descendre le groupe" ${i < nb - 1 ? "" : "disabled"}>↓</button><button class="grp-btn" type="button" data-gact="nom" title="Renommer ou supprimer le groupe" aria-label="Renommer ou supprimer le groupe">✎</button>`;
    const groupe = (g, i) => `<details class="panel fold presta-grp" data-g="${i}" style="--hc:var(--c-${GROUPE_COULEURS[i % GROUPE_COULEURS.length]})" ${filtre || prestaOuverts.has(g.nom) ? "open" : ""}>
        <summary class="panel-head">${esc(g.nom || SANS_GROUPE)}<span class="grp-nb">${g.items.length}</span><span class="spacer"></span>${g.nom && !filtre ? outils(i) : ""}<span class="fold-btn"></span></summary>
        ${table(g.items, "Groupe vide.")}
        ${filtre ? "" : `<div class="grp-foot"><button class="btn btn-sm" type="button" data-ajout="${esc(g.nom)}">＋ Prestation dans ce groupe</button></div>`}</details>`;
    // Sans groupe créé, ou sans résultat : un seul tableau. Un groupe vide reste affiché, sauf pendant un filtre.
    liste.innerHTML = !nb || (filtre && !visibles.length)
      ? `<div class="panel">${table(visibles, store.prestations.length ? "Aucune prestation ne correspond aux filtres." : "Catalogue vide.")}</div>`
      : prestaParGroupe(visibles).map((g, i) => g.items.length || (g.nom && !filtre) ? groupe(g, i) : "").join("");
    const all = $$("details.presta-grp", liste), bouton = $("#pFoldAll");
    const majBouton = () => { bouton.hidden = !all.length; bouton.textContent = all.every((x) => x.open) ? "Tout replier" : "Tout déplier"; };
    all.forEach((x) => x.addEventListener("toggle", () => {
      const nom = store.prestaGroupes[+x.dataset.g] || "";
      // Un filtre ouvre les groupes trouvés sans modifier ceux que l'utilisateur avait dépliés.
      if (!filtre && x.isConnected) { if (x.open) prestaOuverts.add(nom); else prestaOuverts.delete(nom); }
      if (x.open) growAll(x); // une zone de texte repliée n'a pas de hauteur : à mesurer une fois visible
      majBouton();
    }));
    majBouton(); growAll(liste);
  }
  /* Déplacement d'une ligne, à la souris (poignée) ou au clavier (flèches sur la poignée).
     On déplace les lignes voisines autour de la ligne tenue, jamais celle-ci : retirée de la page
     même un instant, elle perdrait la capture de la souris et le focus. */
  function bindOrdrePrestations(body) {
    const descendre = (tr) => { const n = tr.nextElementSibling; if (n) tr.before(n); return !!n; };
    const monter = (tr) => { const p = tr.previousElementSibling; if (p) tr.after(p); return !!p; };
    /* Reporte la place affichée dans le catalogue : juste après la ligne visible du dessus, ou avant celle du dessous. */
    const ranger = (tr) => {
      const l = store.prestations, rang = (x) => l.findIndex((p) => p.id === x.dataset.p);
      const haut = tr.previousElementSibling, bas = tr.nextElementSibling;
      const [p] = l.splice(rang(tr), 1);
      l.splice(haut ? rang(haut) + 1 : rang(bas), 0, p);
      save(true);
    };
    body.addEventListener("keydown", (ev) => {
      if (!ev.target.closest(".drag-btn") || (ev.key !== "ArrowUp" && ev.key !== "ArrowDown")) return;
      ev.preventDefault();
      const tr = ev.target.closest("tr");
      if ((ev.key === "ArrowUp" ? monter : descendre)(tr)) { ranger(tr); tr.scrollIntoView({ block: "nearest" }); }
    });
    body.addEventListener("pointerdown", (ev) => {
      const btn = ev.target.closest(".drag-btn"); if (!btn || ev.button) return;
      const tr = btn.closest("tr"); let y = ev.clientY, bouge = false, frame = 0;
      const milieu = (x) => { const r = x.getBoundingClientRect(); return r.top + r.height / 2; };
      const placer = () => {
        while (tr.nextElementSibling && y > milieu(tr.nextElementSibling)) bouge = descendre(tr);
        while (tr.previousElementSibling && y < milieu(tr.previousElementSibling)) bouge = monter(tr);
      };
      // Près du haut ou du bas de la fenêtre, la page défile pour les longs catalogues.
      const defiler = () => {
        const pas = y < 120 ? -10 : y > window.innerHeight - 60 ? 10 : 0;
        if (pas) { window.scrollBy(0, pas); placer(); }
        frame = requestAnimationFrame(defiler);
      };
      const suivre = (e) => { y = e.clientY; placer(); };
      btn.setPointerCapture(ev.pointerId);
      btn.addEventListener("pointermove", suivre);
      frame = requestAnimationFrame(defiler);
      // Envoyé dans tous les cas de fin : bouton relâché, geste interrompu, page quittée.
      btn.addEventListener("lostpointercapture", () => {
        cancelAnimationFrame(frame); btn.removeEventListener("pointermove", suivre);
        if (bouge && tr.isConnected) ranger(tr);
      }, { once: true });
    });
  }

  /* =================== Abonnements (registre) =================== */
  /* Le tarif, les heures et le tarif de l'heure supplémentaire sont copiés de la formule à la signature :
     modifier la grille ne change donc jamais un abonnement existant.
     Les dates (fin de période, date limite, rappel) sont calculées par echeances.js, jamais enregistrées. */
  const ABO_STATUTS = { actif: ["Actif", "paid"], preavis: ["Préavis reçu", "sent"], suspendu: ["Suspendu", "draft"], resilie: ["Résilié", "credited"] };
  const ABO_PAIEMENTS = { mensuel: "Mensuel", annuel: "Annuel" };
  const typeOfClient = (c) => (c && c.type) || "pro";
  const aboSituation = (a) => Echeances.situation(a, typeOfClient(getClient(a.clientId)), todayISO());
  const aboAnnuel = (tarif) => round2(num(tarif) * Echeances.MOIS_ANNUEL);
  const ALERTE_COULEUR = { err: "var(--danger)", warn: "var(--warn)", info: "var(--muted)" };
  const alerteHtml = (al) => al ? `<span style="color:${ALERTE_COULEUR[al.ton]}${al.action ? "; font-weight:600" : ""}">${esc(al.texte)}</span>` : `<span class="sub">—</span>`;
  /* Abonnements qui ont une alerte : ce qui est à faire d'abord, puis par date de fin. */
  const aboAlertes = () => store.abonnements.map((a) => ({ a, s: aboSituation(a) })).filter((x) => x.s.alerte)
    .sort((x, y) => (y.s.alerte.action - x.s.alerte.action) || String(x.s.fin || "").localeCompare(String(y.s.fin || "")));

  /* Tri des tableaux de l'écran Abonnements : colonne choisie et sens (1 croissant, -1 décroissant), pour chaque tableau.
     Gardé tant que le logiciel est ouvert, pas enregistré. */
  const tris = { ab: { col: "statut", sens: 1 }, sm: { col: "client", sens: 1 } };
  const parNom = (x, y) => x.localeCompare(y, "fr", { sensitivity: "base" });
  /* En-tête cliquable : un bouton (atteignable au clavier) et aria-sort pour les lecteurs d'écran. */
  function thTri(t, col, libelle, attrs) {
    const on = tris[t].col === col, sens = tris[t].sens > 0;
    return `<th${attrs ? " " + attrs : ""} aria-sort="${on ? (sens ? "ascending" : "descending") : "none"}"><button class="th-sort${on ? " on" : ""}" type="button" data-tri="${t}:${col}" title="Trier par ${libelle.toLowerCase()}">${libelle}<span aria-hidden="true">${on ? (sens ? "▲" : "▼") : "↕"}</span></button></th>`;
  }
  /* cles : une fonction de comparaison par colonne. À égalité, on départage avec les clés de « ensuite », dans l'ordre. */
  const trier = (list, t, cles, ensuite) => list.sort((x, y) => cles[tris[t].col](x, y) * tris[t].sens || ensuite.reduce((r, k) => r || cles[k](x, y), 0));

  function renderAbonnements() {
    preparerAuto();
    const today = todayISO(), nomClient = (a) => (getClient(a.clientId) || {}).nom || "—";
    /* Statut : ordre du cycle de vie. Formule : ordre de la grille tarifaire. Sans date de fin : toujours en bas. */
    const statuts = Object.keys(ABO_STATUTS), rangF = (a) => { const i = store.formules.findIndex((f) => f.id === a.formuleId || (!a.formuleId && f.nom === a.formule)); return i < 0 ? store.formules.length : i; };
    const finDe = (x) => (x.a.statut === "resilie" ? x.a.fin : x.s.fin) || "";
    const list = trier(store.abonnements.map((a) => ({ a, s: aboSituation(a) })), "ab", {
      client: (x, y) => parNom(nomClient(x.a), nomClient(y.a)),
      formule: (x, y) => rangF(x.a) - rangF(y.a) || String(x.a.formule || "").localeCompare(String(y.a.formule || "")),
      statut: (x, y) => statuts.indexOf(x.a.statut) - statuts.indexOf(y.a.statut),
      fin: (x, y) => (!finDe(x) - !finDe(y)) * tris.ab.sens || finDe(x).localeCompare(finDe(y)), // « — » reste en bas dans les deux sens
    }, ["client", "fin"]);
    const comptes = store.abonnements.filter((a) => Echeances.compte(a, today));
    const mois = round2(comptes.reduce((t, a) => t + Echeances.revenuMensuel(a), 0));
    const actifs = store.abonnements.filter((a) => a.statut === "actif").length;
    const preavis = comptes.length - actifs;
    const aFaire = list.filter((x) => x.s.alerte && x.s.alerte.action).length;
    app.innerHTML = `
      <div class="page-head"><h2>Abonnements</h2><div class="spacer"></div><button class="btn btn-primary" id="abAdd" type="button">＋ Abonnement</button></div>
      <div class="hint" style="margin:-8px 0 14px">Engagement de 12 mois, reconduit tacitement, avec 1 mois de préavis. Les échéances sont calculées à partir de la date de début. Pour un particulier ou une association, un rappel de reconduction est à envoyer entre 3 mois et 1 mois avant la date limite de résiliation.</div>
      <div class="kpis">
        <div class="kpi"><div class="k-lbl">Revenu par mois</div><div class="k-val">${euro(mois)}</div><div class="k-sub">paiements annuels ramenés au mois</div></div>
        <div class="kpi"><div class="k-lbl">Revenu sur 12 mois</div><div class="k-val">${euro(round2(comptes.reduce((t, a) => t + Echeances.revenuMensuel(a) * 12, 0)))}</div><div class="k-sub">si rien ne change</div></div>
        <div class="kpi"><div class="k-lbl">Abonnements actifs</div><div class="k-val">${actifs}</div><div class="k-sub">${preavis ? preavis + " en préavis" : "aucun préavis en cours"}</div></div>
        <div class="kpi"><div class="k-lbl">À faire</div><div class="k-val">${aFaire}</div><div class="k-sub">${aFaire ? "voir la colonne Alerte" : "rien à traiter"}</div></div>
      </div>
      <div class="panel"><div class="table-scroll"><table class="table">
        <thead><tr>${thTri("ab", "client", "Client")}${thTri("ab", "formule", "Formule")}${thTri("ab", "statut", "Statut")}<th class="r">Tarif</th>${thTri("ab", "fin", "Fin de période")}<th>Résiliable jusqu'au</th><th>Alerte</th></tr></thead>
        <tbody id="abBody">${list.map(({ a, s }) => {
          const st = ABO_STATUTS[a.statut] || ABO_STATUTS.actif, fini = a.statut === "resilie", c = getClient(a.clientId);
          const fin = fini ? a.fin : s.fin, limite = a.statut === "actif" || a.statut === "suspendu" ? s.limite : "";
          return `<tr class="click${fini || a.statut === "suspendu" ? " row-off" : ""}" data-abo="${a.id}">
          <td><b>${esc(nomClient(a))}</b><div class="sub">${esc(clientTypeLabel(typeOfClient(c)))}</div><button class="btn btn-sm btn-mail" type="button" data-mail="${a.id}">Préparer un mail</button></td>
          <td>${esc(a.formule || "—")}<div class="sub">${num(a.heures) ? esc(String(num(a.heures)).replace(".", ",")) + " h par mois" : "sans heures incluses"}</div></td>
          <td><span class="badge ${st[1]}">${st[0]}</span>${a.statut === "suspendu" && a.suspenduLe ? `<div class="sub">depuis le ${frDate(a.suspenduLe)}</div>` : ""}</td>
          <td class="r num">${a.paiement === "annuel" ? euro(aboAnnuel(a.tarif)) + `<div class="sub">par an</div>` : euro(num(a.tarif)) + `<div class="sub">par mois</div>`}</td>
          <td>${fin ? frDate(fin) : "—"}</td>
          <td>${limite ? frDate(limite) : "—"}</td>
          <td>${alerteHtml(s.alerte)}${s.alerte && s.alerte.cle === "a-envoyer" ? `<div style="margin-top:6px"><button class="btn btn-sm" type="button" data-rappel="${a.id}" title="Note la date du jour comme date d'envoi">✓ Rappel envoyé</button></div>` : ""}</td></tr>`;
        }).join("") || `<tr><td colspan="7" class="empty">Aucun abonnement enregistré.</td></tr>`}</tbody>
      </table></div></div>
      ${smHtml()}
      ${formulesHtml()}`;
    bindSuiviMois(); bindFormules();
    $$("[data-tri]").forEach((b) => b.addEventListener("click", () => {
      const [t, col] = b.dataset.tri.split(":"), top = window.scrollY;
      tris[t] = { col, sens: tris[t].col === col ? -tris[t].sens : 1 }; // même colonne : on inverse le sens
      renderAbonnements(); window.scrollTo(0, top);
      $(`[data-tri="${t}:${col}"]`).focus({ preventScroll: true }); // le clavier reste sur la colonne
    }));
    $("#abAdd").addEventListener("click", async () => {
      if (store.clients.length) { openAboModal(null); return; }
      if (await ask("Créer d'abord un client ?", "Un abonnement est toujours rattaché à une fiche client, et vous n'en avez pas encore.", { ok: "Nouveau client" })) go("#/clients/nouveau");
    });
    $$("[data-abo]").forEach((tr) => tr.addEventListener("click", () => openAboModal(store.abonnements.find((a) => a.id === tr.dataset.abo))));
    $$("[data-mail]").forEach((b) => b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const a = store.abonnements.find((x) => x.id === b.dataset.mail);
      openMailModal(a, moisCourant(), "", "registre");
    }));
    $$("[data-rappel]").forEach((b) => b.addEventListener("click", (ev) => {
      ev.stopPropagation(); // sans ouvrir la fiche de l'abonnement
      store.abonnements.find((a) => a.id === b.dataset.rappel).rappelLe = todayISO();
      save(true); toast("✓ Rappel noté au " + frDate(todayISO())); renderAbonnements();
    }));
  }

  /* Création (a = null) ou modification d'un abonnement. */
  function openAboModal(a) {
    const v = a || { clientId: "", formuleId: "", statut: "actif", tarif: "", heures: 0, heureSup: 0, paiement: "mensuel", debut: todayISO(), fin: "", site: "", moisOffert: false, rappelLe: "", notes: "" };
    const clients = store.clients.slice().sort((x, y) => x.nom.localeCompare(y.nom));
    const retiree = a && !store.formules.some((f) => f.id === a.formuleId);
    const nbIn = (id, val, step) => `<input id="${id}" class="num" type="number" step="${step}" min="0" value="${esc(val)}">`;
    const m = openModal(a ? "Modifier l'abonnement" : "Nouvel abonnement", `
      <div class="row2">
        <div><label for="ab_client">Client</label><select id="ab_client"><option value="">Choisir…</option>${clients.map((c) => `<option value="${c.id}" ${c.id === v.clientId ? "selected" : ""}>${esc(c.nom)}</option>`).join("")}</select></div>
        <div><label for="ab_formule">Formule</label><select id="ab_formule">${a ? "" : `<option value="">Choisir…</option>`}${retiree ? `<option value="${esc(a.formuleId)}" selected>${esc(a.formule)} (retirée de la grille)</option>` : ""}${store.formules.map((f) => `<option value="${f.id}" ${f.id === v.formuleId ? "selected" : ""}>${esc(f.nom)}</option>`).join("")}</select></div>
      </div>
      <div class="hint" id="ab_infos" hidden></div>
      <div class="row3">
        <div><label for="ab_tarif">Tarif mensuel signé (€)</label>${nbIn("ab_tarif", v.tarif, "1")}</div>
        <div><label for="ab_heures">Heures incluses par mois</label>${nbIn("ab_heures", v.heures, "0.25")}</div>
        <div><label for="ab_heureSup">Tarif heure supplémentaire (€)</label>${nbIn("ab_heureSup", v.heureSup, "1")}</div>
      </div>
      <div class="row2">
        <div><label for="ab_paiement">Paiement</label><select id="ab_paiement">${Object.keys(ABO_PAIEMENTS).map((k) => `<option value="${k}" ${k === v.paiement ? "selected" : ""}>${ABO_PAIEMENTS[k]}</option>`).join("")}</select><div class="hint" id="ab_annuel" hidden></div></div>
        <div><label for="ab_debut">Date de début</label><input id="ab_debut" type="date" value="${esc(v.debut)}"></div>
      </div>
      <div class="row2">
        <div><label for="ab_statut">Statut</label><select id="ab_statut">${Object.keys(ABO_STATUTS).map((k) => `<option value="${k}" ${k === v.statut ? "selected" : ""}>${ABO_STATUTS[k][0]}</option>`).join("")}</select></div>
        <div id="ab_finBox" hidden><label for="ab_fin">Fin du contrat le</label><input id="ab_fin" type="date" value="${esc(v.fin)}"></div>
        <div id="ab_rappelBox" hidden><label for="ab_rappel">Rappel de reconduction envoyé le</label><input id="ab_rappel" type="date" value="${esc(v.rappelLe)}"></div>
      </div>
      <div><label for="ab_site">Site web</label><input id="ab_site" value="${esc(v.site)}" placeholder="exemple.fr"></div>
      <label class="check"><input type="checkbox" id="ab_offert" ${v.moisOffert ? "checked" : ""}> 1er mois offert (signé avec la création du site)</label>
      <label class="check"><input type="checkbox" id="ab_google" ${v.google ? "checked" : ""}> Fiche Google Business et bilan trimestriel à suivre</label>
      <div><label for="ab_notes">Notes internes</label><textarea id="ab_notes">${esc(v.notes)}</textarea></div>`,
      `${a ? `<button class="btn btn-danger" id="abDel" type="button">Supprimer</button>${a.statut === "actif" ? `<button class="btn" id="abPause" type="button" title="Met l'abonnement en pause : plus de suivi, ni de facture à préparer">Suspendre</button>` : a.statut === "suspendu" ? `<button class="btn" id="abPause" type="button" title="L'abonnement redevient actif">Reprendre</button>` : ""}<span class="spacer"></span>` : ""}<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="abSave">Enregistrer</button>`);
    $$("[data-close]", m).forEach((b) => b.addEventListener("click", closeModal));
    const f = (k) => $("#ab_" + k, m);
    const finPrevue = () => (f("debut").value ? Echeances.periode(f("debut").value, todayISO()).fin : "");
    /* Affiche seulement les champs utiles au client, au paiement et au statut choisis. */
    const refresh = () => {
      const c = getClient(f("client").value), t = typeOfClient(c), st = f("statut").value, info = f("infos");
      info.hidden = !c;
      if (c) info.innerHTML = esc(clientTypeLabel(t)) + " · " + (c.email ? esc(c.email) : `<span style="color:var(--warn)">E-mail manquant dans la fiche client : il servira aux rapports et aux rappels.</span>`)
        + (Echeances.rappelDu(t) ? " · rappel de reconduction obligatoire" : "");
      const an = f("paiement").value === "annuel";
      f("annuel").hidden = !an;
      if (an) f("annuel").textContent = "Soit " + euro(aboAnnuel(f("tarif").value)) + " par an : 10 mois payés pour 12.";
      const finit = st === "preavis" || st === "resilie";
      f("finBox").hidden = !finit;
      if (finit && !f("fin").value) f("fin").value = finPrevue();
      f("rappelBox").hidden = finit || !c || !Echeances.rappelDu(t);
    };
    ["client", "paiement", "statut"].forEach((k) => f(k).addEventListener("change", refresh));
    f("tarif").addEventListener("input", refresh);
    f("formule").addEventListener("change", () => {
      // Revenir à la formule d'origine rend les conditions signées, pas celles de la grille du jour.
      const id = f("formule").value, src = a && id === a.formuleId ? a : store.formules.find((x) => x.id === id);
      if (src) { f("tarif").value = num(src.tarif); f("heures").value = num(src.heures); f("heureSup").value = num(src.heureSup); f("google").checked = !!src.google; }
      refresh();
    });
    refresh(); growAll(m);
    f("notes").addEventListener("input", (ev) => autoGrow(ev.target));
    if (!a) f("client").focus();
    const enregistrer = (st, msg) => {
      const finit = st === "preavis" || st === "resilie", fid = f("formule").value;
      if (!f("client").value) { notify("Choisissez le client."); return; }
      if (!fid && !retiree) { notify("Choisissez la formule."); return; }
      if (!f("debut").value) { notify("La date de début est obligatoire : toutes les échéances en dépendent."); return; }
      if (finit && !f("fin").value) { notify("Indiquez la date de fin du contrat."); return; }
      if (finit && f("fin").value < f("debut").value) { notify("La fin du contrat est avant son début."); return; }
      const src = store.formules.find((x) => x.id === fid), o = a || { id: uid() }, avant = o.statut;
      // Le nom de la formule est lui aussi figé, sauf si on change de formule.
      if (!a || fid !== a.formuleId) o.formule = src ? src.nom : "";
      Object.assign(o, {
        clientId: f("client").value, formuleId: fid, statut: st,
        tarif: round2(num(f("tarif").value)), heures: num(f("heures").value), heureSup: round2(num(f("heureSup").value)),
        paiement: f("paiement").value, debut: f("debut").value, fin: finit ? f("fin").value : "",
        site: f("site").value.trim(), moisOffert: f("offert").checked, google: f("google").checked, rappelLe: f("rappel").value, notes: f("notes").value.trim()
      });
      // Dates de pause et de reprise : les mois passés en suspension n'ont pas de ligne de suivi.
      if (st === "suspendu") { if (avant !== "suspendu") o.suspenduLe = todayISO(); }
      else { if (avant === "suspendu") o.repriseLe = todayISO(); o.suspenduLe = ""; }
      if (a) majSuivi(o); else store.abonnements.push(o);
      save(true); closeModal(); toast(msg || "Abonnement enregistré"); renderAbonnements();
    };
    $("#abSave", m).addEventListener("click", () => enregistrer(f("statut").value));
    // Raccourci du menu « Statut » : enregistre aussi les autres champs de la fiche.
    if ($("#abPause", m)) $("#abPause", m).addEventListener("click", () => (a.statut === "actif" ? enregistrer("suspendu", "Abonnement suspendu") : enregistrer("actif", "Abonnement repris")));
    if (a) $("#abDel", m).addEventListener("click", async () => {
      const nb = store.suiviMensuel.filter((l) => l.abonnementId === a.id).length;
      if (!(await ask("Supprimer l'abonnement ?", (nb ? "Son suivi mensuel (" + nb + " mois) sera supprimé aussi. " : "") + "À réserver aux erreurs de saisie. Pour un contrat terminé, choisissez plutôt le statut « Résilié » : l'historique est gardé.", { ok: "Supprimer", tone: "danger" }))) return;
      store.abonnements = store.abonnements.filter((x) => x.id !== a.id);
      store.suiviMensuel = store.suiviMensuel.filter((l) => l.abonnementId !== a.id);
      save(true); closeModal(); toast("Abonnement supprimé"); renderAbonnements();
    });
  }

  /* =================== Suivi du mois =================== */
  /* Une ligne par abonnement et par mois. Seul ce qui est saisi est enregistré (cases, heures, disponibilité,
     facture liée) : l'état, le montant et « facturé / payé » sont recalculés par suivi-mois.js et la facture. */
  const SM_TACHES = { maj: "Mises à jour", sauvegardes: "Sauvegardes", surveillance: "Surveillance", google: "Fiche Google", bilan: "Bilan trimestriel", rapport: "Rapport envoyé" };
  const SM_ETATS = { entretien: ["Entretien à faire", "issued"], google: ["Fiche Google à faire", "issued"], bilan: ["Bilan à faire", "issued"], facturer: ["À facturer", "sent"], rapport: ["Rapport à envoyer", "sent"], paiement: ["Paiement attendu", "draft"], termine: ["Terminé", "paid"] };
  let smMois = ""; // mois affiché ; vide = mois en cours
  const moisCourant = () => todayISO().slice(0, 7);
  const moisLabel = (m) => MONTHS[Number(m.slice(5)) - 1].toLowerCase() + " " + m.slice(0, 4);
  const deMois = (m) => (/^[ao]/.test(moisLabel(m)) ? "d'" : "de ") + moisLabel(m); // « d'avril », « de mai »
  const fmtH = (h) => String(num(h)).replace(".", ",") + " h";
  const smAbo = (l) => store.abonnements.find((a) => a.id === l.abonnementId);

  function preparerMois(mois) {
    const abos = SuiviMois.aPreparer(store.abonnements, store.suiviMensuel, mois);
    abos.forEach((a) => store.suiviMensuel.push(SuiviMois.ligne(a, mois, uid())));
    return abos.length;
  }
  /* Mois en cours et mois passés sans ouvrir l'application. Sans effet si tout est déjà prêt. */
  function preparerAuto() {
    const nb = SuiviMois.moisARattraper(store.suiviMensuel, moisCourant()).reduce((t, m) => t + preparerMois(m), 0);
    if (nb) save(true);
    return nb;
  }
  /* Reprend les contrôles mensuels déjà faits sur les sites. Renvoie le nombre de lignes mises à jour.
     Dossier non choisi ou illisible : rien ne change, le suivi se remplit à la main. */
  const enSaisie = () => { const el = document.activeElement; return !!el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName); };
  async function reprendreControles() {
    if (!EMBEDDED) return 0;
    const controles = await rpc("maintenance");
    // Un rapport en cours de création ou de saisie ne change pas sous vos yeux : reprise au passage suivant.
    if ($("#rpEtape") || (enSaisie() && /^#\/rapport/.test(location.hash))) return 0;
    const nb = store.suiviMensuel.filter((l) => { const a = smAbo(l); return a && Controles.integrer(l, Controles.trouver(controles, a.site, l.mois)); }).length;
    if (nb) save(true);
    return nb;
  }
  /* Après la modification d'un abonnement : les lignes du mois en cours et des suivants prennent les nouvelles
     conditions tant qu'aucune facture n'y est liée ; une ligne restée vide disparaît si le contrat ne court plus. */
  function majSuivi(a) {
    const garde = (l) => {
      if (l.abonnementId !== a.id || l.mois < moisCourant() || l.factureId) return true;
      if (SuiviMois.vierge(l) && !SuiviMois.concerne(a, l.mois)) return false;
      l.cond = SuiviMois.conditions(a);
      return true;
    };
    store.suiviMensuel = store.suiviMensuel.filter(garde);
  }
  /* Tout ce qui se calcule pour une ligne. Une facture supprimée, en brouillon ou annulée par avoir ne compte pas comme facturée. */
  function smCalc(l) {
    const a = smAbo(l), doc = l.factureId ? getDoc(l.factureId) : null, st = doc ? status(doc).key : "";
    const fact = SuiviMois.facture(a, l, store.suiviMensuel);
    const paiement = st === "paid" ? "payee" : st === "issued" || st === "late" ? "attente" : "aucune";
    const etat = SuiviMois.etat(l, fact.due, paiement);
    /* creer : il faut une facture et aucune n'est valable. refaire : la précédente a été annulée par un avoir. */
    const refaire = st === "credited";
    return { a, doc, fact, etat, retard: etat === "paiement" && st === "late", brouillon: st === "draft", refaire, creer: fact.due && (!doc || refaire) };
  }

  /* =================== Brouillons des factures d'abonnement =================== */
  /* Facture du client qui semble déjà couvrir ce mois sans y être reliée : même montant, datée de ce mois ou pour ce mois. */
  function smDoublon(l, c) {
    const prises = new Set(store.suiviMensuel.map((x) => x.factureId).filter(Boolean)), duMois = (iso) => SuiviMois.moisDe(iso) === l.mois;
    return store.docs.find((d) => d.type === "facture" && d.clientId === c.a.clientId && !prises.has(d.id) && status(d).key !== "credited"
      && round2(totals(d).ht - c.fact.montant) === 0 && (duMois(d.date) || duMois(d.periodeDu)));
  }
  /* Lignes du mois à préparer en groupe. Une facture annulée par avoir se refait une par une : ce n'est pas toujours voulu. */
  const smACreer = (mois) => store.suiviMensuel.filter((l) => { if (l.mois !== mois || !smAbo(l)) return false; const c = smCalc(l); return c.creer && !c.refaire; });
  /* Crée le brouillon et le relie à la ligne. Aucun numéro : il n'est attribué qu'à l'émission, dans l'éditeur.
     Le prix signé est repris tel quel, sans la remise habituelle du client. */
  function smCreerBrouillon(l) {
    const a = smAbo(l), b = SuiviMois.brouillon(a, l, store.suiviMensuel);
    const typ = { abonnement: "Abonnement", sup: "Intervention" }, connu = (t) => (sheetTypes().includes(t) ? t : lineTyp());
    const doc = newDoc("facture");
    doc.clientId = a.clientId; doc.objet = b.objet; doc.periodeDu = b.periodeDu; doc.periodeAu = b.periodeAu;
    if (b.echeance) doc.echeance = b.echeance > doc.date ? b.echeance : doc.date;
    doc.lignes = b.lignes.map((x) => ({ id: uid(), desc: x.desc, detail: x.detail, qte: x.qte, unite: x.unite, pu: x.pu, cat: lineCat(), typ: connu(typ[x.genre]) }));
    l.factureId = doc.id;
    save(true);
    return doc;
  }
  /* Mois qui ont encore des lignes à terminer : [{ mois, nb }], du plus ancien au mois en cours. */
  function smRestes() {
    const par = {};
    store.suiviMensuel.forEach((l) => { if (l.mois <= moisCourant() && smAbo(l) && smCalc(l).etat !== "termine") par[l.mois] = (par[l.mois] || 0) + 1; });
    return Object.keys(par).sort().map((mois) => ({ mois, nb: par[mois] }));
  }
  const smEtatHtml = (c) => c.brouillon && c.etat === "facturer" ? `<span class="badge sent">Brouillon à émettre</span>` : c.retard ? `<span class="badge late">Paiement en retard</span>` : `<span class="badge ${SM_ETATS[c.etat][1]}">${SM_ETATS[c.etat][0]}</span>`;
  const smSupHtml = (l) => { const h = SuiviMois.heuresSup(l); return h ? `<span style="color:var(--warn); font-weight:600">+ ${fmtH(h)} en plus</span><div>${euro(round2(h * num(l.cond.heureSup)))} sur la facture ${deMois(SuiviMois.moisFactureSup(smAbo(l), l, store.suiviMensuel))}</div>` : l.cond.heures ? "sur " + fmtH(l.cond.heures) + (l.cond.heures < 2 ? " incluse" : " incluses") : "aucune incluse"; };
  function smFactHtml(c) {
    const f = c.fact;
    const lien = c.doc ? `<div class="sub"><a href="#/doc/${c.doc.id}">${c.brouillon ? "Relire et émettre le brouillon" : "Ouvrir la facture"}</a></div>${c.doc.objet ? `<div class="sub sm-objet" title="${esc(c.doc.objet)}">Objet : ${esc(c.doc.objet)}</div>` : ""}` : "";
    if (!f.due) return `<span class="sub">${f.offert ? "1er mois offert" : "Rien à facturer"}</span>${lien}`;
    const detail = (f.abonnement ? ["abonnement"] : []).concat(f.sup.map((s) => fmtH(s.heures) + " en plus " + deMois(s.mois)));
    // Facture liée moins élevée que prévu : par exemple des heures en plus ajoutées après son émission.
    const manque = c.doc ? round2(f.montant - totals(c.doc).ht) : 0;
    return `<b>${euro(f.montant)}</b><div class="sub">${esc(detail.join(" + "))}</div>${manque > 0 ? `<div class="sub" style="color:var(--warn); font-weight:600">Il manque ${euro(manque)} sur la facture liée</div>` : ""}${lien}${c.creer ? `<button class="btn btn-sm" type="button" data-creer style="margin-top:6px">${c.refaire ? "Refaire un brouillon" : "Créer le brouillon"}</button>` : ""}`;
  }
  /* Factures du client à relier, les plus récentes d'abord. Sont écartées : celles déjà reliées à un autre mois du même
     abonnement, les annulées par avoir et les déjà payées (sauf la facture reliée à ce mois, qui doit rester affichée). */
  function smFactures(l, a) {
    const prises = new Set(store.suiviMensuel.filter((x) => x !== l && x.abonnementId === l.abonnementId && x.factureId).map((x) => x.factureId));
    return store.docs.filter((d) => d.type === "facture" && d.clientId === a.clientId && !prises.has(d.id) && (d.id === l.factureId || !["credited", "paid"].includes(status(d).key)))
      .sort((x, y) => String(y.date).localeCompare(String(x.date)));
  }

  /* Liste déroulante en deux groupes : la facture au montant attendu passe devant, les autres du même client restent accessibles. */
  function smOptions(l, c) {
    /* L'objet, raccourci, aide à reconnaître la bonne facture ; il est entier dans la bulle de l'option. */
    const objet = (d) => !d.objet ? "" : " · " + (d.objet.length > 45 ? d.objet.slice(0, 44).trimEnd() + "…" : d.objet);
    const option = (d) => `<option value="${d.id}" ${d.id === l.factureId ? "selected" : ""} title="${esc(d.objet || "")}">${esc(d.numero || "Sans numéro")} · ${euro(totals(d).ttc)} · ${status(d).label} · ${frDate(d.date)}${esc(objet(d))}</option>`;
    const groupe = (titre, docs) => docs.length ? `<optgroup label="${esc(titre)}">${docs.map(option).join("")}</optgroup>` : "";
    const docs = smFactures(l, c.a), nom = (getClient(c.a.clientId) || {}).nom || "ce client";
    const bon = (d) => c.fact.due && round2(totals(d).ht - c.fact.montant) === 0;
    if (!docs.length) return `<option value="" disabled>Aucune facture pour ${esc(nom)}</option>`;
    return groupe(nom + " : montant attendu", docs.filter(bon)) + groupe(nom + " : autres factures", docs.filter((d) => !bon(d)));
  }

  /* Mois sans ligne : dit quand il se remplira, et rappelle les heures en plus qui y seront facturées. */
  function smVideHtml(mois) {
    if (mois <= moisCourant()) return "Ce mois n'est pas encore préparé.";
    const sup = round2(store.suiviMensuel.reduce((t, l) => {
      const a = smAbo(l), h = a ? SuiviMois.heuresSup(l) : 0;
      return h && SuiviMois.moisFactureSup(a, l, store.suiviMensuel) === mois ? t + round2(h * num(l.cond.heureSup)) : t;
    }, 0));
    return `<b>Les lignes ${deMois(mois)} se créeront toutes seules le 1er du mois.</b>${sup ? `<div>Heures en plus déjà prévues sur ces factures : ${euro(sup)}.</div>` : ""}<div>Pour préparer ces factures dès maintenant, cliquez sur « Préparer le mois ».</div>`;
  }

  function smHtml() {
    const mois = smMois || moisCourant(), nom = (l) => (getClient(smAbo(l).clientId) || {}).nom || "—";
    /* État : ordre du travail, de « Entretien à faire » à « Terminé ». Calculé une fois par ligne. */
    const etats = Object.keys(SM_ETATS), calc = new Map();
    const rangE = (l) => { if (!calc.has(l)) calc.set(l, smCalc(l)); return etats.indexOf(calc.get(l).etat); };
    const lignes = trier(store.suiviMensuel.filter((l) => l.mois === mois && smAbo(l)), "sm", {
      client: (x, y) => parNom(nom(x), nom(y)),
      etat: (x, y) => rangE(x) - rangE(y),
      heures: (x, y) => num(x.heures) - num(y.heures),
    }, ["client"]);
    const premier = store.suiviMensuel.reduce((m, l) => (l.mois < m ? l.mois : m), moisCourant());
    const manque = SuiviMois.aPreparer(store.abonnements, store.suiviMensuel, mois).length;
    const tache = (l, k) => `<label class="check"><input type="checkbox" data-t="${k}" ${l.taches[k] ? "checked" : ""}> ${SM_TACHES[k]}</label>`;
    return `
      <div class="section-sep" role="separator"></div>
      <div class="page-head"><h2>Suivi du mois</h2><div class="spacer"></div>
        ${manque ? `<button class="btn btn-primary" id="smPrep" type="button">Préparer le mois</button>` : ""}
        <button class="btn btn-primary" id="smFact" type="button" hidden></button>
        ${EMBEDDED ? `<button class="btn" id="smRap" type="button" hidden>Générer les rapports</button>
        <button class="btn" id="smGmail" type="button" hidden>Déposer les mails dans Gmail</button>` : ""}
        <button class="btn" id="smPrev" type="button" aria-label="Mois précédent" ${mois <= premier ? "disabled" : ""}>‹</button>
        <b class="sm-mois" aria-live="polite">${moisLabel(mois)}</b>
        <button class="btn" id="smNext" type="button" aria-label="Mois suivant" ${mois > moisCourant() ? "disabled" : ""}>›</button></div>
      <div class="hint" style="margin:-8px 0 14px">Une ligne par abonnement actif ou en préavis, créée toute seule chaque mois. L'état indique la prochaine chose à faire. Les heures en plus sont à facturer le mois suivant.<span id="smResume"></span></div>
      <div class="panel panel-suivimois"><div class="table-scroll"><table class="table fit">
        <thead><tr>${thTri("sm", "client", "Client", 'style="width:17%"')}${thTri("sm", "etat", "État", 'style="width:150px"')}<th>Tâches</th>${thTri("sm", "heures", "Heures utilisées", 'style="width:125px"')}<th style="width:105px">Site en ligne (%)</th><th style="width:215px">Facture</th></tr></thead>
        <tbody id="smBody">${lignes.map((l) => {
          const c = smCalc(l), t = SuiviMois.ENTRETIEN.concat(l.cond.google ? ["google"] : [], SuiviMois.avecBilan(l) ? ["bilan"] : [], ["rapport"]);
          return `<tr data-sm="${l.id}">
          <td><b>${esc(nom(l))}</b><div class="sub">${esc(l.cond.formule || "—")}</div><button class="btn btn-sm btn-mail" type="button" data-smmail>Préparer un mail</button><a class="btn btn-sm btn-mail" href="#/rapport/${l.id}">Rapport du mois</a>${l.rapportPdf ? `<div class="sub">PDF créé le ${rapFrDate(l.rapportPdf.date)}</div>` : ""}${gmHtml(l)}</td>
          <td data-etat>${smEtatHtml(c)}</td>
          <td><div class="sm-taches">${t.map((k) => tache(l, k)).join("")}</div>${l.controle ? `<div class="sub">Site contrôlé le ${rapFrDate(l.controle.date)}${l.controle.raisonMaj ? " : " + esc(l.controle.raisonMaj) : ""}</div>` : ""}</td>
          <td><input data-k="heures" class="num" type="number" step="0.25" min="0" aria-label="Heures utilisées" value="${esc(l.heures || "")}" placeholder="0"><div class="sub" data-sup>${smSupHtml(l)}</div></td>
          <td><input data-k="dispo" class="num" type="number" step="0.01" min="0" max="100" aria-label="Site en ligne, en pourcentage du mois" title="Part du mois où le site du client a été en ligne, à relever dans Uptime Kuma" value="${esc(l.dispo)}" placeholder="99,9"></td>
          <td><div data-due>${smFactHtml(c)}</div><select data-k="factureId" aria-label="Facture liée" ${c.fact.due || c.doc ? "" : "hidden"}><option value="">Relier une facture…</option>${smOptions(l, c)}</select></td></tr>`;
        }).join("") || `<tr><td colspan="6" class="empty">${manque ? smVideHtml(mois) : "Aucun abonnement à suivre ce mois-ci."}</td></tr>`}</tbody>
      </table></div></div>`;
  }
  function bindSuiviMois() {
    const rester = () => { const top = window.scrollY; renderAbonnements(); window.scrollTo(0, top); };
    const aller = (m, id) => { smMois = m === moisCourant() ? "" : m; rester(); const b = id && $("#" + id); if (b) b.focus({ preventScroll: true }); };
    const voir = () => smMois || moisCourant();
    /* Met à jour les seules cellules calculées : la saisie en cours et le clic suivant ne sont pas perdus. */
    const recalc = () => {
      $$("#smBody [data-sm]").forEach((tr) => {
        const l = store.suiviMensuel.find((x) => x.id === tr.dataset.sm), c = smCalc(l);
        $("[data-etat]", tr).innerHTML = smEtatHtml(c); $("[data-sup]", tr).innerHTML = smSupHtml(l); $("[data-due]", tr).innerHTML = smFactHtml(c);
        $("select", tr).hidden = !(c.fact.due || c.doc);
      });
      const nb = smACreer(voir()).length;
      $("#smFact").hidden = !nb; $("#smFact").textContent = nb > 1 ? "Créer les " + nb + " brouillons de facture" : "Créer le brouillon de facture";
      if ($("#smRap")) { $("#smRap").hidden = !rapAFaire(voir()).length; $("#smGmail").hidden = !gmAFaire(voir()).some((l) => l.rapportPdf); }
      const avant = smRestes().filter((r) => r.mois !== voir());
      $("#smResume").innerHTML = avant.length ? ` <b>Reste à terminer :</b> ` + avant.map((r) => `<button class="btn btn-sm" type="button" data-smgo="${r.mois}">${moisLabel(r.mois)} (${r.nb})</button>`).join(" ") : "";
    };
    recalc();
    $("#smPrev").addEventListener("click", () => aller(SuiviMois.moisPlus(voir(), -1), "smPrev"));
    $("#smNext").addEventListener("click", () => aller(SuiviMois.moisPlus(voir(), 1), "smNext"));
    $("#smResume").addEventListener("click", (ev) => { const b = ev.target.closest("[data-smgo]"); if (b) aller(b.dataset.smgo); });
    if ($("#smPrep")) $("#smPrep").addEventListener("click", () => { const nb = preparerMois(voir()); save(true); toast(nb + (nb > 1 ? " lignes créées" : " ligne créée")); rester(); });
    if ($("#smRap")) $("#smRap").addEventListener("click", () => genererRapports(voir()).catch((e) => notify(e.message)));
    if ($("#smGmail")) $("#smGmail").addEventListener("click", async (ev) => {
      ev.target.disabled = true;
      try { await gmDeposerMois(voir()); } catch (e) { notify(e.message); }
      if (document.contains(ev.target)) rester();
    });
    /* Tous les brouillons du mois affiché ; ceux qui ressemblent à une facture existante sont laissés de côté. */
    $("#smFact").addEventListener("click", () => {
      const lignes = smACreer(voir()), ecartes = [];
      let nb = 0;
      lignes.forEach((l) => {
        const c = smCalc(l), dbl = smDoublon(l, c);
        if (dbl) ecartes.push(((getClient(c.a.clientId) || {}).nom || "Client") + " : " + (dbl.numero || "brouillon du " + frDate(dbl.date)));
        else { smCreerBrouillon(l); nb++; }
      });
      rester();
      if (nb) toast(nb > 1 ? nb + " brouillons créés : à relire et à émettre un par un" : "Brouillon créé : à relire et à émettre");
      if (ecartes.length) notify("Une facture du même montant existe déjà ce mois-ci. Aucun brouillon n'a été créé pour :\n• " + ecartes.join("\n• ") + "\n\nReliez-la dans la liste de la ligne, ou créez le brouillon depuis cette ligne.", { title: "Déjà facturé ?", tone: "info" });
    });
    $("#smBody").addEventListener("click", async (ev) => {
      if (ev.target.closest("[data-smmail]")) {
        const x = store.suiviMensuel.find((y) => y.id === ev.target.closest("[data-sm]").dataset.sm);
        openMailModal(smAbo(x), x.mois, "", "suivi"); return;
      }
      const b = ev.target.closest("[data-creer]"); if (!b) return;
      const l = store.suiviMensuel.find((x) => x.id === b.closest("[data-sm]").dataset.sm), c = smCalc(l), dbl = smDoublon(l, c);
      if (dbl && !(await ask("Déjà facturé ?", "Une facture de ce client du même montant existe déjà : " + (dbl.numero || "brouillon") + " du " + frDate(dbl.date) + ".\n\nSi c'est la bonne, annulez et choisissez-la dans la liste de la ligne.", { ok: "Créer quand même", tone: "warn" }))) return;
      if (!smCalc(l).creer) return;
      go("#/doc/" + smCreerBrouillon(l).id); toast("Brouillon créé : à relire et à émettre");
    });
    $("#smBody").addEventListener("input", (ev) => {
      const el = ev.target, tr = el.closest("[data-sm]"); if (!tr) return;
      const l = store.suiviMensuel.find((x) => x.id === tr.dataset.sm);
      if (el.dataset.t) l.taches[el.dataset.t] = el.checked;
      else if (el.dataset.k === "heures") l.heures = Math.max(0, num(el.value));
      else if (el.dataset.k === "dispo") l.dispo = el.value === "" ? "" : Math.min(100, Math.max(0, num(el.value)));
      else if (el.dataset.k === "factureId") l.factureId = el.value;
      save(); recalc();
    });
    // La valeur affichée redevient celle qui est enregistrée (ex. 120 % ramené à 100).
    $("#smBody").addEventListener("change", (ev) => {
      const k = ev.target.dataset.k; if (k !== "heures" && k !== "dispo") return;
      const v = store.suiviMensuel.find((x) => x.id === ev.target.closest("[data-sm]").dataset.sm)[k];
      ev.target.value = k === "heures" && !v ? "" : v;
    });
  }
  /* =================== Rapport mensuel (PDF) =================== */
  /* Les notes PageSpeed et le PDF passent par Windows (rpc) : dans un navigateur, seuls l'aperçu et l'impression marchent. */
  const rapFrDate = (iso) => frDate(iso.slice(0, 10));
  const rapNom = (a) => (getClient(a.clientId) || {}).nom || "";
  /* Ligne du même abonnement trois mois plus tôt : sert à comparer le bilan trimestriel. */
  const rapPrecedent = (l) => store.suiviMensuel.find((x) => x.abonnementId === l.abonnementId && x.mois === SuiviMois.moisPlus(l.mois, -3)) || null;
  /* En-tête commun à tous les clients, le même que dans l'outil « Maintenance des sites » (lib/report.js).
     Seule la ligne sous le titre change de contenu : client, site, mois. Sans contrôle technique, pas de synthèse. */
  function rapEntete(l, a, ct) {
    const s = ct && ct.synthese, url = Rapport.adresse(a.site), site = url ? new URL(url).hostname.replace(/^www\./, "") : a.site;
    const jourLong = (d) => new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    const jour = (d) => new Date(d).toLocaleDateString("fr-FR");
    const [an, mo] = l.mois.split("-").map(Number), p = (s && s.periode) || { du: new Date(an, mo - 1, 1), au: new Date(an, mo, 0) };
    const fait = ct ? ct.date : ((l.rapportPdf && l.rapportPdf.date) || todayISO()) + "T12:00";
    const meta = (lbl, v) => `<div><span>${lbl}</span><b>${esc(v)}</b></div>`;
    const tuile = (v, lbl, c) => `<div class="rap-tuile"><div class="rap-tv ${c}">${v}</div><div class="rap-tl">${lbl}</div></div>`;
    const mesures = s ? [`${s.total} contrôles réalisés`, s.pages ? `${s.pages} page${s.pages > 1 ? "s testées" : " testée"}` : "", s.tempsMoyen ? `temps de réponse moyen ${s.tempsMoyen} ms` : ""].filter(Boolean).join(" · ") : "";
    return `<div class="rap-entete">
        <div><h1>Compte rendu de maintenance</h1>
          <div class="rap-sous">${esc([rapNom(a), site, moisLabel(l.mois).replace(/^./, (x) => x.toUpperCase())].filter(Boolean).join(" · "))}</div></div>
        <img src="${esc(store.emetteur.logo || DEFAULT_LOGO)}" alt="">
      </div>
      <div class="rap-meta">${meta("Référence", Controles.reference(l, a.site))}${meta(ct ? "Date du contrôle" : "Date du rapport", jourLong(fait))}${meta("Période couverte", jour(p.du) + " – " + jour(p.au))}${meta("Formule", (l.cond.formule || "").replace(/^Abonnement\s+/i, "") || "—")}</div>
      ${s ? `<section class="rap-synthese"><h2>Synthèse</h2>
        <div class="rap-tuiles">
          <div class="rap-tuile rap-score"><div class="rap-tv">${s.score}<small>/100</small></div><div class="rap-tl">Indice de santé du site</div>
            <div class="rap-etat">${s.etat}</div>${s.precedent ? `<div class="rap-evol">Mois précédent : ${s.precedent.critique} critique(s), ${s.precedent.attention} à surveiller</div>` : ""}</div>
          ${tuile(s.ok, "Points conformes", "rap-v-ok")}${tuile(s.attention, "À surveiller", "rap-v-attention")}${tuile(s.critique, "Actions requises", "rap-v-critique")}
        </div>
        <p>${mesures}.</p></section>` : ""}`;
  }
  function rapportHTML(l) {
    const a = smAbo(l), e = store.emetteur, r = Rapport.contenu(l, rapPrecedent(l)), ct = Controles.contenu(l), s = r.scores, b = r.bilan;
    const MOTS = { bon: "Bon", moyen: "À améliorer", faible: "Faible" };
    const note = (lbl, val, niv, pct) => `<div class="rap-note rap-${niv}"><div class="rap-val">${val}</div><div class="rap-barre"><i style="width:${pct}%"></i></div><b>${lbl}</b><span>${MOTS[niv]}</span></div>`;
    const bloc = (titre, html) => (html ? `<section class="rap-bloc"><h3>${titre}</h3>${html}</section>` : "");
    const NIVEAUX = { ok: "", attention: "rap-moyen", critique: "rap-faible", info: "rap-info" };
    const resultat = (x) => `<li class="${NIVEAUX[x.statut]}">${esc(x.titre)}${x.detail ? ` : <span>${esc(x.detail)}</span>` : ""}${x.items.length && x.statut !== "ok" ? `<br><span>${x.items.map(esc).join("<br>")}</span>` : ""}</li>`;
    const majs = (titre, fait) => { const x = ct.actions.filter((y) => y.fait === fait); return x.length ? `<div class="rap-controle"><b>${titre}</b><ul>${x.map((y) => `<li class="${fait ? "" : "rap-info"}">${esc(y.texte)}</li>`).join("")}</ul></div>` : ""; };
    return `<div class="facture rapport">
      ${rapEntete(l, a, ct)}
      ${bloc("Travaux réalisés", r.travaux.length ? `<ul class="rap-liste">${r.travaux.map((t) => `<li>${t}</li>`).join("")}</ul>` : "")}
      ${bloc("Disponibilité du site", r.dispo ? `<p>Votre site a été en ligne <b>${r.dispo}</b> du mois.</p>` : "")}
      ${bloc("Qualité du site", s ? `<div class="rap-notes">${Rapport.NOTES.map(([k, , lbl]) => note(lbl, `${s[k]}<small>/100</small>`, Rapport.niveau(s[k]), s[k])).join("")}</div>
        <p>Le contenu principal de la page d'accueil s'affiche en <b>${String(s.lcp).replace(".", ",")} s</b> sur mobile (${MOTS[Rapport.niveauLcp(s.lcp)].toLowerCase()} ; Google recommande 2,5 s au plus).</p>
        <p class="rap-source">Mesuré avec Google PageSpeed Insights, version mobile, le ${rapFrDate(s.date)}. Les notes peuvent varier de quelques points d'une mesure à l'autre.</p>` : "")}
      ${bloc("Contrôles techniques", ct ? `<p class="rap-source">Contrôle du site fait le ${rapFrDate(ct.date)}.</p>
        ${majs("Mises à jour effectuées", true)}${majs("Mises à jour prêtes, bientôt en ligne", false)}
        ${ct.sections.map((x) => `<div class="rap-controle"><b>${esc(x.titre)}</b><ul>${x.resultats.map(resultat).join("")}</ul></div>`).join("")}` : "")}
      ${bloc("Modifications demandées", `<p>${esc(r.heures)}</p>`)}
      ${bloc("Fiche Google", r.google ? `<p>${esc(r.google)}</p>` : "")}
      ${bloc("Bilan du trimestre", b ? `<p>Résultats de votre fiche Google ${/^[aeiou]/.test(b.periode) ? "d'" : "de "}${esc(b.periode)}${b.compare ? ", comparés au trimestre précédent" : ""}.</p>
        ${b.chiffres.length ? `<div class="rap-bilan">${b.chiffres.map((c) => `<div class="rap-chiffre"><div class="rap-val">${esc(c.val)}</div><b>${esc(c.lbl)}</b>${c.evol ? `<span class="${c.hausse ? "rap-hausse" : c.baisse ? "rap-baisse" : ""}">${esc(c.evol)}</span>` : ""}</div>`).join("")}</div>` : ""}
        ${b.recommandations.length ? `<p><b>Recommandations pour le trimestre à venir</b></p><ul class="rap-reco">${b.recommandations.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}` : "")}
      ${bloc("Commentaire", r.commentaire ? `<p class="rap-com">${esc(r.commentaire)}</p>` : "")}
      <div class="fac-mentions">${esc([e.nom, "Entrepreneur individuel", e.siret ? "SIRET " + e.siret : ""].filter(Boolean).join(" — ") + "\n" + [e.tel ? "Tél. " + e.tel : "", e.email, e.site].filter(Boolean).join(" · "))}</div>
    </div>`;
  }
  /* Interroge Google puis enregistre les notes dans la ligne du mois. */
  async function rapMesurer(l) {
    const url = Rapport.adresse(smAbo(l).site);
    if (!url) throw new Error("L'adresse du site manque ou n'est pas valable : corrigez-la dans l'abonnement.");
    l.scores = Object.assign(Rapport.lire(await rpc("pageSpeed", { url }), todayISO()), { url });
    save(true);
  }
  /* Enregistre en PDF le rapport affiché dans #paper. La page est imprimée telle quelle : si elle a changé
     entre-temps, le fichier n'est pas le bon et l'erreur le dit. */
  async function rapEnregistrer(l) {
    const paper = $("#paper"), a = smAbo(l);
    const pris = store.suiviMensuel.filter((x) => x !== l && x.mois === l.mois && x.rapportPdf).map((x) => x.rapportPdf.chemin.split(/[\\/]/).pop().replace(/\.pdf$/i, ""));
    await Promise.all($$("img", paper).map((i) => i.decode().catch(() => {})));
    await new Promise((ok) => setTimeout(ok, 150));
    const la = () => { if (!document.contains(paper)) throw new Error("Vous avez changé d'écran pendant la création du PDF. Recommencez."); };
    la();
    const chemin = await rpc("reportPdf", { title: Rapport.titre(l, rapNom(a), a.site, pris), month: l.mois });
    la();
    l.rapportPdf = { chemin, date: todayISO() };
    save(true);
  }
  const rapOuvrir = (l) => rpc("openExternal", { url: l.rapportPdf.chemin }).catch((e) => notify("Impossible d'ouvrir le PDF : " + e.message));

  function renderRapport(l) {
    const a = smAbo(l), url = Rapport.adresse(a.site), nom = rapNom(a) || "client supprimé";
    smMois = l.mois === moisCourant() ? "" : l.mois; // « ← Abonnements » revient sur le même mois
    app.innerHTML = `
      <div class="page-head sticky no-print">
        <a class="btn" href="#/abonnements">← Abonnements</a>
        <h2>Rapport ${deMois(l.mois)} — ${esc(nom)}</h2>
        <div class="spacer"></div>
        <button class="btn" type="button" id="rpOpen" hidden>Ouvrir le PDF</button>
        <button class="btn btn-primary" type="button" id="rpPdf">${EMBEDDED ? "📄 Enregistrer en PDF" : "🖨 Imprimer / PDF"}</button>
      </div>
      <div class="wrap">
        <div class="sidebar">
          <div id="rpInfo"></div>
          <div class="panel"><div class="panel-head">Qualité du site</div><div class="panel-body">
            <div class="hint">Google charge le site comme sur un téléphone et lui donne quatre notes sur 100. La mesure prend jusqu'à une minute.</div>
            <div id="rpScores"></div>
            <button class="btn" type="button" id="rpMesurer" style="align-self:flex-start" ${EMBEDDED && url ? "" : "disabled"}>Mesurer le site</button>
            ${EMBEDDED ? "" : `<div class="hint">La mesure fonctionne seulement dans DG-Dev Gestion.</div>`}
          </div></div>
          ${SuiviMois.avecBilan(l) ? `<div class="panel"><div class="panel-head">Bilan du trimestre</div><div class="panel-body">
            <div class="hint">Chiffres de ${esc(Rapport.trimestre(l.mois))}, dans Google Business Profile → Performances (période des 3 derniers mois). Une case vide n'apparaît pas dans le rapport.</div>
            <div class="row2">${Rapport.BILAN.map(([k, lbl]) => `<div><label for="rpB_${k}">${lbl}</label><input id="rpB_${k}" data-bilan="${k}" type="number" min="0" ${k === "note" ? 'max="5" step="0.1"' : 'step="1"'} value="${esc((l.bilanTrim || {})[k] ?? "")}"></div>`).join("")}</div>
            <div><label for="rpB_reco">Recommandations (une par ligne)</label><textarea id="rpB_reco" data-bilan="recommandations" placeholder="Ajouter des photos récentes&#10;Demander un avis aux clients satisfaits">${esc((l.bilanTrim || {}).recommandations || "")}</textarea></div>
            ${rapPrecedent(l) && rapPrecedent(l).bilanTrim ? "" : `<div class="hint">Pas de bilan saisi trois mois plus tôt : le rapport montre les chiffres sans évolution.</div>`}
          </div></div>` : ""}
          <div class="panel"><div class="panel-head">Commentaire</div><div class="panel-body">
            <div><label for="rpCom">Message au client (optionnel)</label><textarea id="rpCom" placeholder="Modifications faites, conseil, remarque…">${esc(l.commentaire || "")}</textarea>
            <div class="hint">Il apparaît dans le rapport et dans le mail « Rapport du mois ».</div></div>
          </div></div>
        </div>
        <div class="paper-scroll"><div id="paper"></div></div>
      </div>`;
    const maj = () => {
      const m = Rapport.manques(l, a.site), s = l.scores;
      if (!s) m.push("le site n'est pas encore mesuré");
      else if (s.url !== url) m.push("les notes ont été mesurées sur une autre adresse (" + s.url + ")");
      $("#rpInfo").innerHTML = m.length ? `<div class="notice warn">Ce rapport est incomplet :<ul class="rap-manques">${m.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>Ce qui manque n'apparaît pas dans le PDF.</div>` : "";
      $("#rpScores").innerHTML = s ? "Dernière mesure : <b>" + rapFrDate(s.date) + "</b>" : "Pas encore mesuré.";
      $("#rpOpen").hidden = !(EMBEDDED && l.rapportPdf);
      $("#paper").innerHTML = rapportHTML(l);
    };
    maj(); growAll(app);
    $("#rpCom").addEventListener("input", (ev) => { l.commentaire = ev.target.value; autoGrow(ev.target); save(); $("#paper").innerHTML = rapportHTML(l); });
    $$("[data-bilan]", app).forEach((el) => el.addEventListener("input", (ev) => {
      const k = el.dataset.bilan, v = k === "recommandations" ? el.value : el.value === "" ? "" : Number(el.value);
      l.bilanTrim = Object.assign({}, l.bilanTrim, { [k]: v });
      if (el.tagName === "TEXTAREA") autoGrow(el);
      save(); maj();
    }));
    $("#rpOpen").addEventListener("click", () => rapOuvrir(l));
    /* Pendant une action, les boutons sont bloqués ; si l'écran a changé à la fin, on ne touche plus à rien. */
    const agir = async (btn, texte, action) => {
      const avant = btn.textContent, page = $("#paper"), boutons = [$("#rpPdf"), $("#rpMesurer")].map((b) => [b, b.disabled]);
      boutons.forEach(([b]) => { b.disabled = true; }); btn.textContent = texte;
      let err = null;
      try { await action(); } catch (e) { err = e; }
      if (document.contains(page)) { boutons.forEach(([b, d]) => { b.disabled = d; }); btn.textContent = avant; maj(); }
      if (err) notify(err.message);
      return !err;
    };
    $("#rpMesurer").addEventListener("click", async (ev) => { if (await agir(ev.currentTarget, "Mesure en cours…", () => rapMesurer(l))) toast("Site mesuré"); });
    $("#rpPdf").addEventListener("click", async (ev) => {
      if (!EMBEDDED) { imprimer(Rapport.titre(l, rapNom(a), a.site)); return; }
      if (await agir(ev.currentTarget, "Création du PDF…", () => rapEnregistrer(l))) toast("PDF enregistré : " + l.rapportPdf.chemin, 6000);
    });
  }

  /* « Générer les rapports » : un par un, car l'impression ne voit que ce qui est affiché. Un client incomplet est
     laissé de côté avec la raison ; rien n'est envoyé et « Rapport envoyé » n'est pas coché. */
  const rapAFaire = (mois) => store.suiviMensuel.filter((l) => l.mois === mois && smAbo(l) && !l.taches.rapport);
  async function genererRapports(mois) {
    const lignes = rapAFaire(mois), prets = [], ecartes = [], nom = (l) => rapNom(smAbo(l)) || "Client";
    lignes.forEach((l) => { const m = Rapport.manques(l, smAbo(l).site); if (m.length) ecartes.push(nom(l) + " : " + m.join(", ")); else prets.push(l); });
    const bilan = (faits) => {
      if (faits) toast(faits > 1 ? faits + " rapports enregistrés" : "1 rapport enregistré");
      if (ecartes.length) notify("Aucun rapport n'a été créé pour :\n• " + ecartes.join("\n• "), { title: "Rapports à compléter", tone: "info" });
    };
    if (!prets.length) { bilan(0); return; }
    const aMesurer = (l) => !l.scores || l.scores.url !== Rapport.adresse(smAbo(l).site);
    let mesurer = true;
    if (mois === moisCourant() && Number(todayISO().slice(8)) < 25 && !(await ask("Le mois n'est pas terminé", "Les rapports " + deMois(mois) + " ne compteront pas ce que vous ferez d'ici la fin du mois.", { ok: "Générer quand même", tone: "warn" }))) return;
    if (prets.some(aMesurer) && !(await rpc("backupInfo")).pageSpeed) {
      if (!(await ask("Clé PageSpeed manquante", "Sans cette clé, le site ne peut pas être mesuré. Vous pouvez l'ajouter dans Réglages → Rapports mensuels, ou générer les rapports sans les notes du site.", { ok: "Générer sans les notes", tone: "warn" }))) return;
      mesurer = false;
    }
    closeModal();
    app.innerHTML = `<div class="page-head sticky no-print"><h2>Création des rapports</h2><div class="spacer"></div><b id="rpEtape" role="status"></b></div>
      <div class="hint no-print" style="margin:-8px 0 14px">Restez sur cet écran jusqu'à la fin. Un site à mesurer prend jusqu'à une minute.</div>
      <div class="paper-scroll"><div id="paper"></div></div>`;
    const paper = $("#paper"), etape = $("#rpEtape");
    let faits = 0;
    for (const [i, l] of prets.entries()) {
      try {
        const ou = (i + 1) + " / " + prets.length + " · " + nom(l) + " · ";
        paper.innerHTML = rapportHTML(l);
        if (mesurer && aMesurer(l)) { etape.textContent = ou + "mesure du site…"; await rapMesurer(l); }
        if (!document.contains(paper)) { ecartes.push("les clients suivants, car vous avez changé d'écran"); break; }
        etape.textContent = ou + "création du PDF…";
        paper.innerHTML = rapportHTML(l);
        await rapEnregistrer(l); faits++;
      } catch (e) { ecartes.push(nom(l) + " : " + e.message); }
    }
    if (document.contains(paper)) renderAbonnements();
    bilan(faits);
  }

  /* =================== Mails d'abonnement : préparés ici, relus et envoyés à la main =================== */
  const modeleOrigine = (id) => Mails.MODELES.concat(Mails.MODELES_DOC).find((m) => m.id === id);
  const mailModele = (id) => Object.assign({}, modeleOrigine(id), store.mails[id] || {});
  /* Rassemble ce dont mails.js a besoin. Le montant et la date limite viennent de la facture reliée, jamais d'un nouveau calcul. */
  function mailCtx(a, mois) {
    const l = store.suiviMensuel.find((x) => x.abonnementId === a.id && x.mois === mois) || SuiviMois.ligne(a, mois, "");
    const c = getClient(a.clientId), d = l.factureId ? getDoc(l.factureId) : null, f = store.formules.find((x) => x.id === a.formuleId);
    const etat = d ? status(d).key : "", t = d ? totals(d) : null;
    const detaille = t && t.ht === t.ttc && !t.remise && !creditOf(d); // sinon les lignes ne tombent pas sur le total à payer
    return {
      a, l, lignes: store.suiviMensuel, client: c ? c.nom : "", type: typeOfClient(c), today: todayISO(),
      franchise: store.emetteur.regime === "franchise", grille: f ? num(f.tarif) : 0,
      factureDue: SuiviMois.facture(a, l, store.suiviMensuel).due,
      doc: d && { id: d.id, numero: d.numero || "", etat, montant: etat === "paid" || etat === "credited" ? t.ttc : netDue(d), echeance: d.echeance,
        lignes: (d.lignes || []).map((x) => ({ desc: x.desc, montant: detaille ? lineAmount(x) : null })) }
    };
  }
  /* ---------- Brouillons Gmail ----------
     Le logiciel dépose un brouillon, il ne sait pas envoyer (voir GmailService.cs). La ligne du mois garde une trace
     { date, facture } par modèle : elle évite les doublons et protège la facture jointe d'une annulation. */
  const GMAIL = "https://mail.google.com/mail/#drafts";
  const GM_NOMS = { facture: "facture", relance: "rappel de paiement", derniere: "dernière relance", rapport: "rapport" };
  function gmHtml(l) {
    return Object.keys(l.brouillons || {}).filter((k) => GM_NOMS[k]).map((k) => `<div class="sub">Brouillon Gmail (${GM_NOMS[k]}) le ${rapFrDate(l.brouillons[k].date)}</div>`).join("");
  }
  const gmAFaire = (mois) => rapAFaire(mois).filter((l) => !(l.brouillons && l.brouillons.rapport));
  const gmJoints = (j, ctx) => [j.rapport ? "le rapport du mois" : "", j.facture ? "la facture " + ctx.doc.numero : ""].filter(Boolean).join(" et ");
  /* Raisons de ne pas créer le brouillon ; vide = tout est prêt. */
  function gmManques(id, ctx, objet, message) {
    const c = getClient(ctx.a.clientId), reste = Mails.aCompleter(objet + "\n" + message);
    return (store.emetteur.email ? [] : ["votre e-mail manque dans Réglages → Émetteur"])
      .concat(c && c.email ? [] : ["l'e-mail du client manque dans sa fiche"], Mails.joindre(id, ctx).manques, reste.length ? ["il reste à compléter " + reste.join(" ")] : []);
  }
  async function gmDeposer(id, ctx, objet, message) {
    const j = Mails.joindre(id, ctx), e = store.emetteur, l = ctx.l, d = j.facture ? getDoc(ctx.doc.id) : null;
    await rpc("gmailDraft", {
      from: e.email, fromName: e.nom || "", to: getClient(ctx.a.clientId).email, subject: objet, text: message, html: Mails.html(message),
      invoice: d && { title: printTitle(d), year: (d.date || "").slice(0, 4), issued: d.emisLe || "" },
      report: j.rapport ? { title: l.rapportPdf.chemin.split(/[\\/]/).pop().replace(/\.pdf$/i, ""), month: l.mois } : null
    });
    if (!store.suiviMensuel.includes(l)) return; // mail de contrat d'un mois non suivi : rien à noter
    l.brouillons = Object.assign({}, l.brouillons, { [id]: { date: todayISO(), facture: d ? d.id : "" } });
    save(true);
  }
  const gmErreur = (e) => ({ "NOPDF:facture": "le PDF archivé de la facture est introuvable", "NOPDF:rapport": "le PDF du rapport est introuvable, générez-le à nouveau" }[e.message] || e.message);
  async function gmPret() {
    if ((await rpc("backupInfo")).gmail) return true;
    if (await ask("Gmail n'est pas configuré", "Ajoutez votre compte dans Réglages → Brouillons Gmail. Il faut le faire une seule fois.", { ok: "Ouvrir les réglages", tone: "info" })) {
      foldsOpen.add("gmail"); closeModal(); go("#/reglages");
    }
    return false;
  }
  const gmFini = async (titre, texte) => { if (await ask(titre, texte + "\n\nRelisez, ajoutez votre signature (icône stylo en bas du message), puis envoyez depuis Gmail.", { ok: "Ouvrir Gmail", cancel: "Fermer", tone: "info" })) rpc("openExternal", { url: GMAIL }); };
  /* « Déposer les mails dans Gmail » : le mail du rapport de chaque client du mois. Au moindre doute, rien n'est créé pour ce client. */
  async function gmDeposerMois(mois) {
    if (!(await gmPret())) return;
    const lignes = gmAFaire(mois), ecartes = [], mod = mailModele("rapport"), nom = (l) => rapNom(smAbo(l)) || "Client";
    let faits = 0, avance = null; // avance : une seule notification à la fois, retirée à la fin
    for (const [i, l] of lignes.entries()) {
      const ctx = mailCtx(smAbo(l), mois), v = Mails.valeurs(ctx), objet = Mails.remplir(mod.objet, v).replace(/\s*\n\s*/g, " "), message = Mails.remplir(mod.message, v);
      const pb = gmManques("rapport", ctx, objet, message).concat(Mails.alertes("rapport", ctx).map((x) => x.split(" pour ")[0]));
      if (pb.length) { ecartes.push(nom(l) + " : " + pb.join(" ; ")); continue; }
      if (avance) avance.remove();
      avance = toast("Dépôt dans Gmail " + (i + 1) + " / " + lignes.length + "…", 60000);
      try { await gmDeposer("rapport", ctx, objet, message); faits++; }
      catch (e) {
        ecartes.push(nom(l) + " : " + gmErreur(e));
        if (!/^NOPDF:/.test(e.message)) { if (i < lignes.length - 1) ecartes.push("les clients suivants : non tentés"); break; } // Gmail ne répond pas : inutile d'insister
      }
    }
    if (avance) avance.remove();
    toast(faits ? (faits > 1 ? faits + " brouillons déposés dans Gmail" : "1 brouillon déposé dans Gmail") : "Aucun brouillon déposé");
    if (ecartes.length) await notify((faits ? faits + (faits > 1 ? " brouillons déposés" : " brouillon déposé") + " dans Gmail.\n\n" : "") + "Aucun brouillon n'a été créé pour :\n• " + ecartes.join("\n• "), { title: "Mails à compléter", tone: "info" });
    if (faits) await gmFini("Brouillons déposés", "Les mails sont dans vos brouillons Gmail, avec leurs pièces jointes. Rien n'a été envoyé.");
  }
  /* Copie un texte ; html ajoute la version mise en forme, reprise par Gmail (cadre de l'article L215-1). */
  async function copier(texte, html, msg) {
    let ok = false;
    try {
      if (html) await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([texte], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
      else await navigator.clipboard.writeText(texte);
      ok = true;
    } catch (err) { // presse-papiers moderne refusé : ancienne méthode
      const onCopy = (ev) => { ev.preventDefault(); ev.clipboardData.setData("text/plain", texte); if (html) ev.clipboardData.setData("text/html", html); ok = true; };
      document.addEventListener("copy", onCopy); document.execCommand("copy"); document.removeEventListener("copy", onCopy);
    }
    if (ok) toast(msg); else notify("La copie a été refusée. Sélectionnez le texte puis faites Ctrl + C.");
  }
  function openMailModal(a, mois, id, depuis) {
    const connus = store.suiviMensuel.filter((l) => l.abonnementId === a.id).map((l) => l.mois).concat(mois);
    const listeMois = Array.from(new Set(connus)).sort().reverse();
    const c = getClient(a.clientId), groupes = Array.from(new Set(Mails.MODELES.map((m) => m.groupe)));
    let choix = { id: id || Mails.suggerer(mailCtx(a, mois), depuis), mois }, touche = false;
    const m = openModal("Préparer un mail — " + (c ? c.nom : "client supprimé"), `
      <div class="row2">
        <div><label for="ml_id">Modèle</label><select id="ml_id">${groupes.map((g) => `<optgroup label="${g}">${Mails.MODELES.filter((x) => x.groupe === g).map((x) => `<option value="${x.id}">${esc(x.nom)}${store.mails[x.id] ? " (modifié)" : ""}</option>`).join("")}</optgroup>`).join("")}</select></div>
        <div id="ml_moisBox"><label for="ml_mois">Mois concerné</label><select id="ml_mois">${listeMois.map((x) => `<option value="${x}">${moisLabel(x)}</option>`).join("")}</select></div>
      </div>
      <div class="hint" id="ml_quand"></div>
      <div class="notice warn" id="ml_alertes" role="status" hidden></div>
      <div><label for="ml_a">Destinataire</label><div class="mail-ligne"><input id="ml_a" readonly value="${esc((c && c.email) || "")}" placeholder="E-mail manquant dans la fiche client"><button class="btn" type="button" id="mlCopA" ${c && c.email ? "" : "disabled"}>Copier l'adresse</button></div></div>
      <div><label for="ml_objet">Objet</label><div class="mail-ligne"><input id="ml_objet"><button class="btn" type="button" id="mlCopO">Copier l'objet</button></div></div>
      <div><label for="ml_message">Message</label><textarea id="ml_message"></textarea></div>
      <div class="hint" id="ml_joints" role="status"></div>
      <div class="hint">Vos retouches ne concernent que ce mail et ne sont pas enregistrées : ${EMBEDDED ? "créez le brouillon ou copiez le message" : "copiez-le"} avant de fermer. Rien n'est envoyé depuis le logiciel.</div>`,
      `<button class="btn" id="mlModele" type="button">Modifier ce modèle</button><span class="spacer"></span><button class="btn" data-close>Fermer</button><button class="btn${EMBEDDED ? "" : " btn-primary"}" id="mlCopM" type="button">Copier le message</button>${EMBEDDED ? `<button class="btn btn-primary" id="mlGmail" type="button">Créer le brouillon Gmail</button>` : ""}`);
    $$("#modalFoot [data-close]", m).forEach((b) => b.addEventListener("click", closeModal));
    const f = (k) => $("#ml_" + k, m);
    const verifier = () => {
      const reste = Mails.aCompleter(f("objet").value + "\n" + f("message").value);
      const pb = Mails.alertes(choix.id, mailCtx(a, choix.mois)).concat(reste.length ? ["À compléter avant l'envoi : " + reste.join(" ")] : []);
      f("alertes").hidden = !pb.length;
      f("alertes").innerHTML = pb.map((x) => `<div>${esc(x)}</div>`).join("");
      if (!EMBEDDED) return;
      const ctx = mailCtx(a, choix.mois), manques = gmManques(choix.id, ctx, f("objet").value, f("message").value), joints = gmJoints(Mails.joindre(choix.id, ctx), ctx), deja = (ctx.l.brouillons || {})[choix.id];
      $("#mlGmail", m).disabled = !!manques.length;
      f("joints").textContent = (manques.length ? "Brouillon Gmail impossible pour l'instant : " + manques.join(" ; ") + "." : joints ? "Joint au brouillon Gmail : " + joints + "." : "Aucune pièce jointe pour ce mail.")
        + (deja ? " Un brouillon a déjà été créé le " + rapFrDate(deja.date) + "." : "");
    };
    const remplir = () => {
      const mod = mailModele(choix.id), v = Mails.valeurs(mailCtx(a, choix.mois));
      f("id").value = choix.id; f("mois").value = choix.mois;
      f("moisBox").hidden = mod.groupe === "Contrat";
      f("quand").textContent = "Quand l'envoyer : " + mod.quand;
      f("objet").value = Mails.remplir(mod.objet, v).replace(/\s*\n\s*/g, " "); f("message").value = Mails.remplir(mod.message, v);
      touche = false; autoGrow(f("message")); verifier();
    };
    const peutPerdre = async () => !touche || ask("Abandonner vos retouches ?", "Le message a été modifié et n'est pas enregistré.", { ok: "Abandonner", tone: "warn" });
    const changer = async (ch) => { if (await peutPerdre()) choix = Object.assign({}, choix, ch); else { f("id").value = choix.id; f("mois").value = choix.mois; return; } remplir(); };
    f("id").addEventListener("change", () => changer({ id: f("id").value }));
    f("mois").addEventListener("change", () => changer({ mois: f("mois").value }));
    ["objet", "message"].forEach((k) => f(k).addEventListener("input", () => { touche = true; if (k === "message") autoGrow(f(k)); verifier(); }));
    $("#mlCopA", m).addEventListener("click", () => copier(f("a").value, "", "Adresse copiée"));
    $("#mlCopO", m).addEventListener("click", () => copier(f("objet").value, "", "Objet copié"));
    $("#mlCopM", m).addEventListener("click", () => { const t = f("message").value; copier(t, Mails.encadre(t) ? Mails.html(t) : "", "Message copié : collez-le dans un nouveau mail"); });
    if (EMBEDDED) $("#mlGmail", m).addEventListener("click", async (ev) => {
      const b = ev.currentTarget, id = choix.id, ctx = mailCtx(a, choix.mois), objet = f("objet").value.trim(), message = f("message").value.trim(), deja = (ctx.l.brouillons || {})[id];
      if (!objet || !message) { notify("L'objet et le message sont obligatoires."); return; }
      if (deja && !(await ask("Créer un deuxième brouillon ?", "Un brouillon de ce mail a déjà été déposé le " + rapFrDate(deja.date) + ". Supprimez l'ancien dans Gmail pour ne pas l'envoyer deux fois.", { ok: "Créer quand même", tone: "warn" }))) return;
      b.disabled = true; b.textContent = "Dépôt en cours…";
      try {
        if (!(await gmPret())) return;
        await gmDeposer(id, ctx, objet, message);
        touche = false;
        if (document.contains(b)) closeModal();
        if (/^#\/abonnements/.test(location.hash)) { const top = window.scrollY; renderAbonnements(); window.scrollTo(0, top); }
        await gmFini("Brouillon déposé", "Le mail est dans vos brouillons Gmail. Rien n'a été envoyé.");
      } catch (e) {
        if (e.message !== "NOPDF:facture") { notify(gmErreur(e).replace(/^./, (x) => x.toUpperCase())); return; }
        if (await ask("PDF de la facture introuvable", "Aucun brouillon n'a été créé. La copie archivée de la facture " + ctx.doc.numero + " manque ou date d'avant son émission.\n\nLe logiciel peut la refaire : la facture s'ouvre et son PDF est archivé. Revenez ensuite créer le brouillon.", { ok: "Refaire le PDF", tone: "warn" })) {
          closeModal(); go("#/doc/" + ctx.doc.id); archivePdf(getDoc(ctx.doc.id));
        }
      } finally { if (document.contains(b)) { b.textContent = "Créer le brouillon Gmail"; verifier(); } }
    });
    $("#mlModele", m).addEventListener("click", async () => { if (await peutPerdre()) openModeleModal(choix.id, () => openMailModal(a, choix.mois, choix.id, depuis)); });
    remplir(); f("id").focus();
  }
  /* =================== Mail d'un document (Factures & devis) ===================
     Même principe que les abonnements : un texte prérempli, relu, puis copié ou déposé en brouillon Gmail avec le PDF
     archivé du document. Le document garde { modèle: { date } } dans doc.brouillons : doublons signalés, annulation protégée. */
  const DOC_NOMS = { doc_devis: "devis", doc_facture: "facture", doc_relance: "rappel de paiement", doc_avoir: "avoir" };
  function gmDocHtml(doc) {
    const b = doc.brouillons || {};
    return Object.keys(b).length ? `<div class="hint">${Object.keys(b).map((k) => "Brouillon Gmail (" + (DOC_NOMS[k] || k) + ") créé le " + rapFrDate(b[k].date)).join("<br>")}</div>` : "";
  }
  function docMailCtx(doc) {
    const c = clientOf(doc), t = totals(doc), etat = status(doc).key, o = doc.refId ? getDoc(doc.refId) : null;
    return {
      type: doc.type, numero: doc.numero || "", etat, objet: doc.objet || "", client: c ? c.nom : "",
      montant: t.ttc, du: doc.type === "facture" ? netDue(doc) : t.ttc, echeance: doc.echeance || "",
      acompte: !!doc.acompteDe, acomptePct: doc.type === "devis" ? num(doc.acomptePct) : 0,
      iban: !!emetteurOf(doc).iban, paiement: (doc.paiement || {}).date || "",
      origine: doc.type === "avoir" && o ? { numero: o.numero, etat: status(o).key, du: netDue(o) } : null,
      brouillons: doc.brouillons || {}, today: todayISO()
    };
  }
  function openDocMailModal(doc, id) {
    const c = clientOf(doc), fiche = getClient(doc.clientId), email = (fiche && fiche.email) || (c && c.email) || "";
    const ids = Mails.modelesDoc(docMailCtx(doc));
    let choix = id && ids.includes(id) ? id : ids[0], touche = false;
    const m = openModal("Préparer le mail — " + docTitle(doc), `
      ${ids.length > 1 ? `<div><label for="dm_id">Modèle</label><select id="dm_id">${ids.map((x) => `<option value="${x}">${esc(modeleOrigine(x).nom)}${store.mails[x] ? " (modifié)" : ""}</option>`).join("")}</select></div>` : ""}
      <div class="hint" id="dm_quand"></div>
      <div class="notice warn" id="dm_alertes" role="status" hidden></div>
      <div><label for="dm_a">Destinataire</label><div class="mail-ligne"><input id="dm_a" readonly value="${esc(email)}" placeholder="E-mail manquant dans la fiche client"><button class="btn" type="button" id="dmCopA" ${email ? "" : "disabled"}>Copier l'adresse</button></div></div>
      <div><label for="dm_objet">Objet</label><div class="mail-ligne"><input id="dm_objet"><button class="btn" type="button" id="dmCopO">Copier l'objet</button></div></div>
      <div><label for="dm_message">Message</label><textarea id="dm_message"></textarea></div>
      <div class="hint" id="dm_joints" role="status"></div>
      <div class="hint">Vos retouches ne concernent que ce mail et ne sont pas enregistrées : ${EMBEDDED ? "créez le brouillon ou copiez le message" : "copiez-le, et joignez le PDF à la main"} avant de fermer. Rien n'est envoyé depuis le logiciel.</div>`,
      `<button class="btn" id="dmModele" type="button">Modifier ce modèle</button><span class="spacer"></span><button class="btn" data-close>Fermer</button><button class="btn${EMBEDDED ? "" : " btn-primary"}" id="dmCopM" type="button">Copier le message</button>${EMBEDDED ? `<button class="btn btn-primary" id="dmGmail" type="button">Créer le brouillon Gmail</button>` : ""}`);
    $$("#modalFoot [data-close]", m).forEach((b) => b.addEventListener("click", closeModal));
    const f = (k) => $("#dm_" + k, m), nomPiece = (TYPES[doc.type].label.toLowerCase()) + " " + doc.numero;
    const manques = () => {
      const ctx = docMailCtx(doc), reste = Mails.aCompleter(f("objet").value + "\n" + f("message").value);
      return (store.emetteur.email ? [] : ["votre e-mail manque dans Réglages → Émetteur"])
        .concat(email ? [] : ["l'e-mail du client manque dans sa fiche"], Mails.manqueDoc(ctx) ? [Mails.manqueDoc(ctx)] : [], reste.length ? ["il reste à compléter " + reste.join(" ")] : []);
    };
    const verifier = () => {
      const reste = Mails.aCompleter(f("objet").value + "\n" + f("message").value);
      const pb = Mails.alertesDoc(choix, docMailCtx(doc)).concat(reste.length ? ["À compléter avant l'envoi : " + reste.join(" ")] : []);
      f("alertes").hidden = !pb.length;
      f("alertes").innerHTML = pb.map((x) => `<div>${esc(x)}</div>`).join("");
      if (!EMBEDDED) return;
      const pbs = manques();
      $("#dmGmail", m).disabled = !!pbs.length;
      f("joints").textContent = pbs.length ? "Brouillon Gmail impossible pour l'instant : " + pbs.join(" ; ") + "." : "Joint au brouillon Gmail : le PDF " + (doc.type === "facture" ? "de la " : "du ") + nomPiece + ".";
    };
    const remplir = () => {
      const mod = mailModele(choix), v = Mails.valeursDoc(docMailCtx(doc));
      if (f("id")) f("id").value = choix;
      f("quand").textContent = "Quand l'envoyer : " + mod.quand;
      f("objet").value = Mails.remplir(mod.objet, v).replace(/\s*\n\s*/g, " "); f("message").value = Mails.remplir(mod.message, v);
      touche = false; autoGrow(f("message")); verifier();
    };
    const peutPerdre = async () => !touche || ask("Abandonner vos retouches ?", "Le message a été modifié et n'est pas enregistré.", { ok: "Abandonner", tone: "warn" });
    if (f("id")) f("id").addEventListener("change", async () => { if (await peutPerdre()) { choix = f("id").value; remplir(); } else f("id").value = choix; });
    ["objet", "message"].forEach((k) => f(k).addEventListener("input", () => { touche = true; if (k === "message") autoGrow(f(k)); verifier(); }));
    $("#dmCopA", m).addEventListener("click", () => copier(f("a").value, "", "Adresse copiée"));
    $("#dmCopO", m).addEventListener("click", () => copier(f("objet").value, "", "Objet copié"));
    $("#dmCopM", m).addEventListener("click", () => { const t = f("message").value; copier(t, Mails.encadre(t) ? Mails.html(t) : "", "Message copié : collez-le dans un nouveau mail"); });
    if (EMBEDDED) $("#dmGmail", m).addEventListener("click", async (ev) => {
      const b = ev.currentTarget, id = choix, objet = f("objet").value.trim(), message = f("message").value.trim(), deja = (doc.brouillons || {})[id];
      if (!objet || !message) { notify("L'objet et le message sont obligatoires."); return; }
      if (deja && !(await ask("Créer un deuxième brouillon ?", "Un brouillon de ce mail a déjà été déposé le " + rapFrDate(deja.date) + ". Supprimez l'ancien dans Gmail pour ne pas l'envoyer deux fois.", { ok: "Créer quand même", tone: "warn" }))) return;
      b.disabled = true; b.textContent = "Dépôt en cours…";
      try {
        if (!(await gmPret())) return;
        const e = store.emetteur;
        await rpc("gmailDraft", {
          from: e.email, fromName: e.nom || "", to: email, subject: objet, text: message, html: Mails.html(message),
          invoice: { title: printTitle(doc), year: (doc.date || "").slice(0, 4), issued: doc.emisLe || "" }, report: null
        });
        doc.brouillons = Object.assign({}, doc.brouillons, { [id]: { date: todayISO() } });
        save(true); touche = false;
        if (document.contains(b)) closeModal();
        if (location.hash === "#/doc/" + doc.id) renderEditor(doc);
        await gmFini("Brouillon déposé", "Le mail est dans vos brouillons Gmail, avec le PDF " + (doc.type === "facture" ? "de la " : "du ") + nomPiece + ". Rien n'a été envoyé.");
      } catch (err) {
        if (!/^NOPDF:/.test(err.message)) { notify(gmErreur(err).replace(/^./, (x) => x.toUpperCase())); return; }
        if (await ask("PDF introuvable", "Aucun brouillon n'a été créé. La copie archivée " + (doc.type === "facture" ? "de la " : "du ") + nomPiece + " manque ou date d'avant son émission.\n\nLe logiciel peut la refaire : le PDF est archivé à nouveau. Recréez ensuite le brouillon.", { ok: "Refaire le PDF", tone: "warn" })) {
          closeModal(); archivePdf(doc);
        }
      } finally { if (document.contains(b)) { b.textContent = "Créer le brouillon Gmail"; verifier(); } }
    });
    $("#dmModele", m).addEventListener("click", async () => { if (await peutPerdre()) openModeleModal(choix, () => openDocMailModal(doc, choix)); });
    remplir(); (f("id") || f("objet")).focus();
  }

  /* Texte du modèle, avec ses repères {…}. retour() rouvre le mail en préparation. */
  function openModeleModal(id, retour) {
    const origine = modeleOrigine(id), mod = mailModele(id), REP = origine.groupe === "Document" ? Mails.REPERES_DOC : Mails.REPERES;
    const m = openModal("Modifier le modèle — " + origine.nom, `
      <div class="hint">Ce texte servira pour tous vos clients. Les mots entre accolades sont remplacés par les données ${origine.groupe === "Document" ? "du document" : "du contrat"} : cliquez sur l'un d'eux pour l'insérer.</div>
      <div><label for="mo_objet">Objet</label><input id="mo_objet" value="${esc(mod.objet)}"></div>
      <div><label for="mo_message">Message</label><textarea id="mo_message">${esc(mod.message)}</textarea></div>
      <div class="mail-reperes">${Object.keys(REP).map((k) => `<button class="btn btn-sm" type="button" data-repere="{${k}}" title="${esc(REP[k])}">{${k}}</button>`).join("")}</div>`,
      `${store.mails[id] ? `<button class="btn btn-danger" id="moReset" type="button">Rétablir le texte d'origine</button>` : ""}<span class="spacer"></span><button class="btn" id="moAnnuler" type="button">Annuler</button><button class="btn btn-primary" id="moSave" type="button">Enregistrer le modèle</button>`);
    const o = $("#mo_objet", m), t = $("#mo_message", m);
    let cible = t;
    [o, t].forEach((el) => el.addEventListener("focus", () => { cible = el; }));
    t.addEventListener("input", () => autoGrow(t)); autoGrow(t);
    $$("[data-repere]", m).forEach((b) => b.addEventListener("click", () => { cible.setRangeText(b.dataset.repere, cible.selectionStart, cible.selectionEnd, "end"); cible.focus({ preventScroll: true }); autoGrow(t); }));
    $("#moAnnuler", m).addEventListener("click", retour);
    if ($("#moReset", m)) $("#moReset", m).addEventListener("click", async () => {
      if (!(await ask("Rétablir le texte d'origine ?", "Votre version de ce modèle sera perdue.", { ok: "Rétablir", tone: "danger" }))) return;
      delete store.mails[id]; save(true); toast("Texte d'origine rétabli"); retour();
    });
    $("#moSave", m).addEventListener("click", () => {
      const objet = o.value.trim(), message = t.value.trim();
      if (!objet || !message) { notify("L'objet et le message sont obligatoires."); return; }
      const inconnus = ((objet + message).match(/\{\w+\}/g) || []).filter((r) => !(r.slice(1, -1) in REP));
      if (inconnus.length) { notify("Repère inconnu : " + inconnus.join(" ") + "\n\nIl ne serait pas remplacé dans le mail."); return; }
      // Identique à l'original : rien à garder, le modèle suivra les futures versions.
      if (objet === origine.objet && message === origine.message) delete store.mails[id]; else store.mails[id] = { objet, message };
      save(true); toast("✓ Modèle enregistré"); retour();
    });
  }

  /* Au démarrage puis toutes les heures : le nouveau mois se prépare même si l'application reste ouverte. */
  function lancerSuiviAuto() {
    const passer = async () => {
      const nb = preparerAuto();
      if (!(nb + await reprendreControles().catch(() => 0))) return;
      if (enSaisie() || $("#modalRoot").innerHTML || $("#rpEtape")) return;
      if (/^#\/abonnements/.test(location.hash)) renderAbonnements();
      else if (/^#\/rapport/.test(location.hash)) route();
    };
    passer();
    setInterval(passer, 36e5);
  }

  /* Grille des formules : sous les abonnements, modifiable en ligne comme les prestations. */
  function formulesHtml() {
    return `
      <div class="section-sep" role="separator"></div>
      <div class="page-head"><h2>Formules</h2><div class="spacer"></div><button class="btn btn-primary" id="fAdd" type="button">＋ Formule</button></div>
      <div class="hint" style="margin:-8px 0 14px">Votre grille pour les nouveaux abonnements. Modifier un tarif ici ne change pas les abonnements déjà signés.</div>
      <div class="panel panel-formules"><div class="table-scroll"><table class="table fit">
        <thead><tr><th style="width:18%">Formule</th><th>Contenu</th><th style="width:130px" class="r">Tarif mensuel</th><th style="width:130px" class="r">Heures incluses</th><th style="width:150px" class="r">Tarif heure supplémentaire</th><th style="width:115px">Google et bilan</th><th style="width:50px"></th></tr></thead>
        <tbody id="fBody">${store.formules.map((f) => `<tr data-f="${f.id}">
          <td><textarea data-k="nom" rows="1" class="cell-wrap" aria-label="Formule" placeholder="Nom de la formule">${esc(f.nom)}</textarea></td>
          <td><textarea data-k="detail" rows="1" class="cell-wrap" aria-label="Contenu" placeholder="Ce qui est compris">${esc(f.detail)}</textarea></td>
          <td><input data-k="tarif" class="num" type="number" step="1" min="0" aria-label="Tarif mensuel" value="${esc(f.tarif)}"></td>
          <td><input data-k="heures" class="num" type="number" step="0.25" min="0" aria-label="Heures incluses" value="${esc(f.heures)}"></td>
          <td><input data-k="heureSup" class="num" type="number" step="1" min="0" aria-label="Tarif heure supplémentaire" value="${esc(f.heureSup)}"></td>
          <td><input data-k="google" type="checkbox" aria-label="Fiche Google et bilan trimestriel" ${f.google ? "checked" : ""}></td>
          <td><button class="icon-btn" data-fdel="${f.id}" title="Supprimer">×</button></td></tr>`).join("") || `<tr><td colspan="7" class="empty">Aucune formule.</td></tr>`}</tbody>
      </table></div></div>`;
  }
  function bindFormules() {
    const rester = () => { const top = window.scrollY; renderAbonnements(); window.scrollTo(0, top); };
    growAll($("#fBody"));
    $("#fAdd").addEventListener("click", () => {
      const f = { id: uid(), nom: "", detail: "", tarif: 0, heures: 0, heureSup: HEURE_SUP, google: false };
      store.formules.push(f); save(true); rester();
      const el = $(`[data-f="${f.id}"] [data-k="nom"]`); if (el) el.focus();
    });
    $("#fBody").addEventListener("input", (ev) => {
      const tr = ev.target.closest("[data-f]"), k = ev.target.dataset.k; if (!tr || !k) return;
      store.formules.find((x) => x.id === tr.dataset.f)[k] = k === "google" ? ev.target.checked : k === "nom" || k === "detail" ? ev.target.value : num(ev.target.value);
      save();
    });
    $$("[data-fdel]").forEach((b) => b.addEventListener("click", async () => {
      const f = store.formules.find((x) => x.id === b.dataset.fdel);
      if (!(await ask("Supprimer la formule ?", (f.nom || "Cette formule") + " sera retirée de la grille. Les abonnements déjà signés ne changent pas.", { ok: "Supprimer" }))) return;
      store.formules = store.formules.filter((x) => x.id !== f.id); save(true); rester();
    }));
  }

  /* =================== Registre des achats =================== */
  /* Obligatoire pour l'activité de vente (micro BIC) : un registre récapitulatif par année
     du détail des achats, appuyé des factures des fournisseurs. */
  const ACHAT_NATURES = ["Marchandise revendue", "Matériel et outillage", "Fournitures", "Logiciel et abonnement", "Autre"];
  const ACHAT_MODES = ["Carte bancaire", "Virement", "Chèque", "Espèces", "PayPal", "Prélèvement", "Autre"];
  let achatYear = new Date().getFullYear();

  /* Charges de fonctionnement : ce qui est payé régulièrement pour faire tourner l'entreprise
     (abonnements, internet, électricité…). Le coût d'une année compte les échéances qui tombent
     entre le début et la fin de la charge (sans début : toute l'année). */
  const CHARGE_CATS = ["Logiciel et abonnement", "Internet et téléphone", "Énergie", "Assurance", "Banque", "Loyer et local", "Déplacement", "Autre"];
  const CHARGE_FREQS = { "Mensuelle": 1, "Trimestrielle": 3, "Annuelle": 12 };
  const chargeMonthly = (c) => num(c.montant) / (CHARGE_FREQS[c.freq] || 1);
  const chargeActive = (c, iso) => (!c.debut || c.debut <= iso) && (!c.fin || c.fin >= iso);
  function chargeCostYear(c, y) {
    const step = CHARGE_FREQS[c.freq] || 1;
    let n = 0;
    if (!c.debut) {
      for (let m = 0; m < 12; m += step) if (chargeActive(c, y + "-" + String(m + 1).padStart(2, "0") + "-01")) n++;
    } else {
      const d0 = new Date(c.debut + "T00:00:00");
      for (let k = 0; k < 2400; k += step) {
        const d = new Date(d0.getFullYear(), d0.getMonth() + k, Math.min(d0.getDate(), 28));
        if (d.getFullYear() > y) break;
        const iso = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
        if (c.fin && iso > c.fin) break;
        if (d.getFullYear() === y) n++;
      }
    }
    return round2(n * num(c.montant));
  }
  const achatYears = () => {
    const ys = new Set([new Date().getFullYear()]);
    store.achats.forEach((a) => { const y = +String(a.date || "").slice(0, 4); if (y) ys.add(y); });
    return [...ys].sort((a, b) => b - a);
  };
  const achatsOf = (y) => store.achats.filter((a) => String(a.date || "").slice(0, 4) === String(y))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  function renderAchats() {
    const y = achatYear, list = achatsOf(y);
    const showTva = store.emetteur.regime !== "franchise" || list.some((a) => num(a.tva));
    const tot = round2(list.reduce((s, a) => s + num(a.montant), 0));
    const totM = round2(list.filter((a) => a.nature === ACHAT_NATURES[0]).reduce((s, a) => s + num(a.montant), 0));
    const totT = round2(list.reduce((s, a) => s + num(a.tva), 0));
    const sansPiece = list.filter((a) => !String(a.piece || "").trim()).length;
    const opts = (arr, v) => arr.concat(v && !arr.includes(v) ? [v] : []).map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("");
    app.innerHTML = `
      <div class="page-head">
        <h2>Registre des achats</h2>
        <select id="aYear" style="width:auto">${achatYears().map((yy) => `<option ${yy === y ? "selected" : ""}>${yy}</option>`).join("")}</select>
        <div class="spacer"></div>
        <button class="btn" id="aExport" type="button">⬇ Exporter ${y} (Excel / CSV)</button>
        <button class="btn btn-primary" id="aAdd" type="button">＋ Achat</button>
      </div>
      <div class="hint" style="margin:-8px 0 14px">Obligatoire pour la vente de matériel : notez chaque achat lié à l'activité et gardez la facture du fournisseur 10 ans. Ce registre n'entre pas dans le calcul des cotisations (en micro-entreprise, elles portent sur le chiffre d'affaires).</div>
      <div class="kpis">
        <div class="kpi"><div class="k-lbl">Achats en ${y}</div><div class="k-val">${euro(tot)}</div><div class="k-sub">${list.length} achat${list.length > 1 ? "s" : ""}${showTva ? " · dont TVA " + euro(totT) : ""}</div></div>
        <div class="kpi"><div class="k-lbl">Marchandises revendues</div><div class="k-val">${euro(totM)}</div><div class="k-sub">matériel acheté pour la vente</div></div>
        <div class="kpi"><div class="k-lbl">Pièces justificatives</div><div class="k-val">${list.length - sansPiece} / ${list.length}</div><div class="k-sub">${sansPiece ? sansPiece + " achat" + (sansPiece > 1 ? "s" : "") + " sans n° de facture fournisseur" : "toutes renseignées"}</div></div>
      </div>
      <div class="panel"><table class="table fit">
        <thead><tr><th style="width:140px">Date</th><th style="width:16%">Fournisseur</th><th>Désignation</th><th style="width:230px">Nature</th><th style="width:130px">N° de facture</th><th style="width:170px">Règlement</th><th style="width:110px" class="r">Montant TTC</th>${showTva ? `<th style="width:100px" class="r">dont TVA</th>` : ""}<th style="width:44px"></th></tr></thead>
        <tbody id="aBody">${list.map((a) => `<tr data-a="${a.id}">
          <td><input data-k="date" type="date" value="${esc(a.date)}"></td>
          <td><textarea data-k="fournisseur" rows="1" class="cell-wrap" placeholder="Fournisseur">${esc(a.fournisseur)}</textarea></td>
          <td><textarea data-k="desc" rows="1" class="cell-wrap wide" placeholder="Ce qui a été acheté">${esc(a.desc)}</textarea></td>
          <td><select data-k="nature">${opts(ACHAT_NATURES, a.nature)}</select></td>
          <td><input data-k="piece" value="${esc(a.piece)}" placeholder="—"></td>
          <td><select data-k="mode">${opts(ACHAT_MODES, a.mode)}</select></td>
          <td><input data-k="montant" class="num" type="number" step="0.01" min="0" value="${esc(a.montant)}"></td>
          ${showTva ? `<td><input data-k="tva" class="num" type="number" step="0.01" min="0" value="${a.tva == null ? "" : esc(a.tva)}" placeholder="0"></td>` : ""}
          <td><button class="icon-btn" data-adel="${a.id}" title="Supprimer">×</button></td></tr>`).join("") || `<tr><td colspan="${showTva ? 9 : 8}" class="empty">Aucun achat en ${y}.</td></tr>`}</tbody>
        ${list.length ? `<tfoot><tr class="su-total"><td colspan="6">Total des achats ${y}</td><td class="r num">${euro(tot)}</td>${showTva ? `<td class="r num">${euro(totT)}</td>` : ""}<td></td></tr></tfoot>` : ""}
      </table></div>
      ${chargesHtml(y)}`;
    bindCharges(y);
    $("#aYear").addEventListener("change", (ev) => { achatYear = +ev.target.value; renderAchats(); });
    $("#aAdd").addEventListener("click", () => {
      const date = y === new Date().getFullYear() ? todayISO() : y + "-01-01";
      const a = { id: uid(), date, fournisseur: "", desc: "", nature: ACHAT_NATURES[0], piece: "", mode: ACHAT_MODES[0], montant: 0, tva: null };
      store.achats.push(a); save(true); renderAchats();
      const tr = $$("#aBody [data-a]").find((r) => r.dataset.a === a.id);
      if (tr) tr.querySelector('[data-k="fournisseur"]').focus();
    });
    $("#aExport").addEventListener("click", () => exportAchats(y));
    const body = $("#aBody");
    growAll(body);
    const edit = (ev, done) => {
      const tr = ev.target.closest("[data-a]"); if (!tr) return;
      const a = store.achats.find((x) => x.id === tr.dataset.a), k = ev.target.dataset.k; if (!a || !k) return;
      a[k] = k === "montant" ? round2(num(ev.target.value)) : k === "tva" ? (ev.target.value === "" ? null : round2(num(ev.target.value))) : ev.target.value;
      save();
      if (!done) return;
      // Une date changée d'année fait sortir la ligne : on suit l'achat dans son année.
      const ay = +String(a.date || "").slice(0, 4);
      if (k === "date" && ay && ay !== y) achatYear = ay;
      if (!["date", "montant", "tva", "nature", "piece"].includes(k)) return;
      // Ré-affiche après le déplacement du focus (Tab, clic), puis le rend au champ choisi.
      setTimeout(() => {
        const act = document.activeElement, row = act && act.closest ? act.closest("[data-a]") : null;
        const sel = row && act.dataset.k ? "[data-a=\"" + row.dataset.a + "\"] [data-k=\"" + act.dataset.k + "\"]" : null;
        renderAchats();
        const el = sel && $(sel); if (el) { el.focus(); if (el.select && el.type !== "date") el.select(); }
      }, 0);
    };
    body.addEventListener("input", (ev) => edit(ev, false));
    body.addEventListener("change", (ev) => edit(ev, true));
    $$("[data-adel]").forEach((b) => b.addEventListener("click", () => {
      const a = store.achats.find((x) => x.id === b.dataset.adel);
      const what = [a.fournisseur, a.desc].filter(Boolean).join(" — ") || "Cet achat";
      ask("Supprimer l'achat ?", what + " (" + euro(num(a.montant)) + ") sera retiré du registre.", { ok: "Supprimer", cancel: "Annuler" })
        .then((ok) => { if (!ok) return; store.achats = store.achats.filter((x) => x.id !== a.id); save(true); renderAchats(); });
    }));
  }
  function chargesHtml(y) {
    const today = todayISO();
    const list = store.charges.slice().sort((a, b) => (CHARGE_CATS.indexOf(a.cat) - CHARGE_CATS.indexOf(b.cat)) || String(a.libelle).localeCompare(String(b.libelle)));
    const enCours = store.charges.filter((c) => chargeActive(c, today));
    const parMois = round2(enCours.reduce((t, c) => t + chargeMonthly(c), 0));
    const totY = round2(store.charges.reduce((t, c) => t + chargeCostYear(c, y), 0));
    const opts = (arr, v) => arr.concat(v && !arr.includes(v) ? [v] : []).map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("");
    return `
      <div class="section-sep" role="separator"></div>
      <div class="page-head">
        <h2>Charges</h2>
        <div class="spacer"></div>
        <button class="btn" id="cExport" type="button">⬇ Exporter les charges ${y} (Excel / CSV)</button>
        <button class="btn btn-primary" id="cAdd" type="button">＋ Charge</button>
      </div>
      <div class="hint" style="margin:-8px 0 14px">Ce que vous payez pour faire tourner l'entreprise : abonnements (Claude, logiciels…), internet, électricité, assurance, banque… Le coût de l'année compte les échéances entre la date de début et la date de fin (laissez la fin vide tant que la charge continue).</div>
      <div class="kpis">
        <div class="kpi"><div class="k-lbl">Charges par mois</div><div class="k-val">${euro(parMois)}</div><div class="k-sub">charges en cours, ramenées au mois</div></div>
        <div class="kpi"><div class="k-lbl">Coût sur ${y}</div><div class="k-val">${euro(totY)}</div><div class="k-sub">échéances de l'année</div></div>
        <div class="kpi"><div class="k-lbl">Charges en cours</div><div class="k-val">${enCours.length}</div><div class="k-sub">${store.charges.length - enCours.length ? (store.charges.length - enCours.length) + " terminée" + (store.charges.length - enCours.length > 1 ? "s" : "") + " ou à venir" : "sur " + store.charges.length + " enregistrée" + (store.charges.length > 1 ? "s" : "")}</div></div>
      </div>
      <div class="panel panel-charges"><table class="table fit">
        <thead><tr><th>Libellé</th><th style="width:13%">Fournisseur</th><th style="width:200px">Catégorie</th><th style="width:140px">Fréquence</th><th style="width:100px" class="r">Montant TTC</th><th style="width:130px">Début</th><th style="width:130px">Fin</th><th style="width:100px" class="r">Coût ${y}</th><th style="width:44px"></th></tr></thead>
        <tbody id="cBody">${list.map((c) => `<tr data-c="${c.id}"${chargeActive(c, today) ? "" : ' class="row-off" title="Charge terminée ou pas encore commencée"'}>
          <td><textarea data-k="libelle" rows="1" class="cell-wrap wide" placeholder="Ex. Abonnement Claude">${esc(c.libelle)}</textarea></td>
          <td><textarea data-k="fournisseur" rows="1" class="cell-wrap" placeholder="Fournisseur">${esc(c.fournisseur)}</textarea></td>
          <td><select data-k="cat">${opts(CHARGE_CATS, c.cat)}</select></td>
          <td><select data-k="freq">${opts(Object.keys(CHARGE_FREQS), c.freq)}</select></td>
          <td><input data-k="montant" class="num" type="number" step="0.01" min="0" value="${esc(c.montant)}"></td>
          <td><input data-k="debut" type="date" value="${esc(c.debut || "")}"></td>
          <td><input data-k="fin" type="date" value="${esc(c.fin || "")}"></td>
          <td class="r num">${euro(chargeCostYear(c, y))}</td>
          <td><button class="icon-btn" data-cdel="${c.id}" title="Supprimer">×</button></td></tr>`).join("") || `<tr><td colspan="9" class="empty">Aucune charge enregistrée.</td></tr>`}</tbody>
        ${list.length ? `<tfoot><tr class="su-total"><td colspan="7">Total des charges ${y}</td><td class="r num">${euro(totY)}</td><td></td></tr></tfoot>` : ""}
      </table></div>`;
  }
  function bindCharges(y) {
    $("#cAdd").addEventListener("click", () => {
      const c = { id: uid(), libelle: "", fournisseur: "", cat: CHARGE_CATS[0], freq: "Mensuelle", montant: 0, debut: todayISO(), fin: "" };
      store.charges.push(c); save(true); renderAchats();
      const el = $(`[data-c="${c.id}"] [data-k="libelle"]`); if (el) el.focus();
    });
    $("#cExport").addEventListener("click", () => exportCharges(y));
    const body = $("#cBody");
    growAll(body);
    const edit = (ev, done) => {
      const tr = ev.target.closest("[data-c]"); if (!tr) return;
      const c = store.charges.find((x) => x.id === tr.dataset.c), k = ev.target.dataset.k; if (!c || !k) return;
      c[k] = k === "montant" ? round2(num(ev.target.value)) : ev.target.value;
      save();
      if (!done || !["cat", "freq", "montant", "debut", "fin"].includes(k)) return;
      // Ré-affiche pour les totaux, puis rend le focus au champ choisi.
      setTimeout(() => {
        const act = document.activeElement, row = act && act.closest ? act.closest("[data-c]") : null;
        const sel = row && act.dataset.k ? "[data-c=\"" + row.dataset.c + "\"] [data-k=\"" + act.dataset.k + "\"]" : null;
        const top = window.scrollY;
        renderAchats(); window.scrollTo(0, top);
        const el = sel && $(sel); if (el) el.focus();
      }, 0);
    };
    body.addEventListener("input", (ev) => edit(ev, false));
    body.addEventListener("change", (ev) => edit(ev, true));
    $$("[data-cdel]").forEach((b) => b.addEventListener("click", () => {
      const c = store.charges.find((x) => x.id === b.dataset.cdel);
      const what = [c.libelle, c.fournisseur].filter(Boolean).join(" — ") || "Cette charge";
      ask("Supprimer la charge ?", what + " (" + euro(num(c.montant)) + ", " + String(c.freq || "").toLowerCase() + ") sera retirée de la liste.", { ok: "Supprimer", cancel: "Annuler" })
        .then((ok) => { if (!ok) return; const top = window.scrollY; store.charges = store.charges.filter((x) => x.id !== c.id); save(true); renderAchats(); window.scrollTo(0, top); });
    }));
  }
  function exportCharges(y) {
    const list = store.charges.filter((c) => chargeCostYear(c, y) > 0 || chargeActive(c, todayISO()));
    if (!list.length) { notify("Aucune charge à exporter pour " + y + "."); return; }
    const nb = (n) => String(round2(n || 0)).replace(".", ",");
    const cell = (v) => { v = String(v == null ? "" : v); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const e = store.emetteur;
    const rows = [["Charges " + y], [[e.nom, e.siret ? "SIRET " + e.siret : ""].filter(Boolean).join(" — ")], [],
      ["Libellé", "Fournisseur", "Catégorie", "Fréquence", "Montant TTC", "Début", "Fin", "Coût " + y]];
    list.forEach((c) => rows.push([c.libelle, c.fournisseur, c.cat, c.freq, nb(num(c.montant)), c.debut ? frDate(c.debut) : "", c.fin ? frDate(c.fin) : "", nb(chargeCostYear(c, y))]));
    rows.push([], ["Total " + y, "", "", "", "", "", "", nb(list.reduce((t, c) => t + chargeCostYear(c, y), 0))]);
    const csv = rows.map((r) => r.map(cell).join(";")).join("\r\n");
    saveText("charges-" + y + ".csv", csv, "text/csv", "CSV pour Excel (*.csv)|*.csv").catch((err) => notify("Export impossible : " + err.message));
  }
  function exportAchats(y) {
    const list = achatsOf(y);
    if (!list.length) { notify("Aucun achat à exporter en " + y + "."); return; }
    const nb = (n) => String(round2(n || 0)).replace(".", ",");
    const cell = (v) => { v = String(v == null ? "" : v); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const e = store.emetteur;
    const rows = [["Registre des achats " + y], [[e.nom, e.siret ? "SIRET " + e.siret : ""].filter(Boolean).join(" — ")], [],
      ["Date", "Fournisseur", "Désignation", "Nature", "N° de facture fournisseur", "Mode de règlement", "Montant TTC", "dont TVA"]];
    list.forEach((a) => rows.push([frDate(a.date), a.fournisseur, a.desc, a.nature, a.piece, a.mode, nb(num(a.montant)), a.tva == null ? "" : nb(a.tva)]));
    rows.push([], ["Total " + y, "", "", "", "", "", nb(list.reduce((s, a) => s + num(a.montant), 0)), nb(list.reduce((s, a) => s + num(a.tva), 0))]);
    const csv = rows.map((r) => r.map(cell).join(";")).join("\r\n");
    saveText("registre-achats-" + y + ".csv", csv, "text/csv", "CSV pour Excel (*.csv)|*.csv").catch((err) => notify("Export impossible : " + err.message));
  }

  /* =================== Réglages =================== */
  const foldsOpen = new Set();
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const settingsDirty = () => !!setDraft && JSON.stringify(setDraft) !== JSON.stringify(store.emetteur);
  function commitSettings() {
    if (!setDraft) return;
    store.emetteur = clone(setDraft);
    save(true);
  }
  // Ctrl+S dans les réglages = Enregistrer
  document.addEventListener("keydown", (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s" && setDraft && $("#s_save")) { ev.preventDefault(); if (settingsDirty()) $("#s_save").click(); }
  });

  function renderSettings() {
    const se = store.emetteur;
    if (!setDraft) setDraft = clone(se);
    const e = setDraft;
    /* Section repliable : fermée par défaut, l'état ouvert est gardé tant que l'application tourne. */
        const f = (id, label, val, opts) => `<div><label for="s_${id}">${label}</label>${opts && opts.area ? `<textarea id="s_${id}" data-s="${id}" placeholder="${esc(opts.ph || "")}">${esc(val)}</textarea>` : `<input id="s_${id}" data-s="${id}" ${opts && opts.type ? `type="${opts.type}" step="any"` : ""} value="${esc(val)}" placeholder="${esc((opts && opts.ph) || "")}">`}${opts && opts.hint ? `<div class="hint">${opts.hint}</div>` : ""}</div>`;
    app.innerHTML = `
      <div class="page-head sticky"><h2>Réglages</h2>
        <button class="btn btn-sm" id="s_foldAll" type="button"></button>
        <button class="btn btn-sm" id="s_manual" type="button" title="Toutes les fonctionnalités du logiciel expliquées pas à pas">📖 Manuel d'utilisation</button>
        <span class="app-version" id="s_version" title="Version de DG-Dev Gestion installée sur ce PC"></span>
        <div class="spacer"></div><span class="dirty-flag" id="s_dirty"></span>
        <button class="btn" id="s_cancel" type="button">Annuler</button>
        <button class="btn btn-primary" id="s_save" type="button" title="Ctrl+S">💾 Enregistrer</button></div>
      <div class="grid2" id="settingsForm">
        <div style="display:flex; flex-direction:column; gap:18px">
          <div class="panel"><div class="panel-head">Mon entreprise (émetteur)</div><div class="panel-body">
            <div><label>Logo</label><div class="field-logo"><img id="s_logoPrev" src="${esc(e.logo || DEFAULT_LOGO)}" alt=""><input type="file" id="s_logo" accept="image/*"><button class="btn btn-sm" id="s_logoReset" type="button">Par défaut</button></div></div>
            ${f("nom", "Nom (avec la mention « EI »)", e.nom, { hint: "Obligatoire pour une entreprise individuelle : nom et prénom suivis de « EI » ou « Entrepreneur individuel »." })}
            ${f("tagline", "Nom commercial / sous-titre", e.tagline)}
            ${f("adresse", "Adresse", e.adresse, { area: true })}
            <div class="row2">${f("siret", "SIRET", e.siret, { ph: "14 chiffres" })}${f("tvaIntra", "N° TVA intracom. (si assujetti)", e.tvaIntra)}</div>
            <div class="row2">${f("email", "E-mail", e.email)}${f("tel", "Téléphone", e.tel)}</div>
            ${f("site", "Site web", e.site)}
            ${f("assurance", "Assurance RC Pro (optionnel)", e.assurance, { ph: "Assureur, n° de contrat, zone couverte" })}
          </div></div>
          <details class="panel fold" data-fold="banque" ${foldsOpen.has("banque") ? "open" : ""}><summary class="panel-head">Coordonnées bancaires<span class="spacer"></span><span class="fold-btn"></span></summary><div class="panel-body">
            ${f("iban", "IBAN", e.iban)}
            <div class="row2">${f("bic", "BIC", e.bic)}${f("banque", "Banque", e.banque)}</div>
          </div></details>
          <details class="panel fold" data-fold="gmail" ${foldsOpen.has("gmail") ? "open" : ""}><summary class="panel-head">Brouillons Gmail<span class="spacer"></span><span class="fold-btn"></span></summary><div class="panel-body">
            ${EMBEDDED ? `
            <div class="hint">Les mails d'abonnement sont déposés dans vos brouillons Gmail avec leurs PDF. Le logiciel ne peut rien envoyer. Expéditeur : <b>${esc(e.email || "e-mail à remplir dans Émetteur")}</b> ; cette adresse doit figurer dans Gmail sous « Envoyer des e-mails en tant que ».</div>
            <div><label for="s_gmUser">Adresse du compte Gmail</label><input id="s_gmUser" type="email" autocomplete="off" spellcheck="false" placeholder="prenom.nom@gmail.com"></div>
            <div><label for="s_gmPass">Mot de passe d'application</label><div class="mail-ligne"><input id="s_gmPass" type="password" autocomplete="off" spellcheck="false" placeholder="16 lettres données par Google"><button class="btn" id="s_gmSave" type="button">Vérifier et enregistrer</button><button class="btn" id="s_gmDel" type="button" hidden>Retirer</button></div>
            <div class="hint"><b id="s_gmInfo" role="status">…</b> Ce n'est pas votre mot de passe habituel : Google en crée un réservé à ce logiciel, la marche à suivre est dans le manuel. Windows le chiffre pour votre compte ; il n'est jamais réaffiché ni exporté.</div></div>` : `
            <div class="hint">Le dépôt de brouillons fonctionne seulement dans DG-Dev Gestion.</div>`}
          </div></details>
        </div>
        <div style="display:flex; flex-direction:column; gap:18px">
          <div class="panel"><div class="panel-head">Facturation par défaut</div><div class="panel-body">
            <div class="row2">
              <div><label for="s_regime">Régime de TVA</label><select id="s_regime" data-s="regime"><option value="franchise" ${e.regime === "franchise" ? "selected" : ""}>Franchise en base (art. 293 B)</option><option value="tva" ${e.regime === "tva" ? "selected" : ""}>Assujetti à la TVA</option></select></div>
              ${f("tauxTva", "Taux de TVA (%)", e.tauxTva, { type: "number" })}
            </div>
            <div class="row2">${f("delaiJours", "Délai de paiement (jours)", e.delaiJours, { type: "number" })}${f("validiteDevis", "Validité des devis (jours)", e.validiteDevis, { type: "number" })}</div>
            <div class="row2">
              <div><label for="s_natureOperation">Nature de l'opération (par défaut)</label><select id="s_natureOperation" data-s="natureOperation">${natureOptions(e.natureOperation)}</select><div class="hint">Mention imprimée sous l'objet. Utilisée tant qu'un document n'a pas de ligne : ensuite, elle se déduit des catégories des lignes (modifiable document par document).</div></div>
              ${f("acomptePct", "Acompte à la signature du devis (%)", e.acomptePct, { type: "number", hint: "0 = pas d'acompte. Modifiable devis par devis." })}
            </div>
            ${f("naturesPerso", "Natures de l'opération personnalisées", e.naturesPerso || "", { area: true, ph: "Une par ligne, ex. :\nPrestation de services — développement web", hint: "S'ajoutent aux 3 choix légaux (prestation de services, livraison de biens, mixte) dans les listes déroulantes." })}
            ${f("conditions", "Conditions de règlement", e.conditions, { area: true })}
            ${f("mentions", "Mentions supplémentaires (bas de page)", e.mentions, { area: true, hint: "Les mentions légales (TVA, pénalités, indemnité de 40 €, EI, SIRET) sont ajoutées automatiquement." })}
          </div></div>
          <details class="panel fold" data-fold="seuils" ${foldsOpen.has("seuils") ? "open" : ""}><summary class="panel-head">Plafonds micro-entreprise et franchise de TVA<span class="spacer"></span><span class="fold-btn"></span></summary><div class="panel-body">
            <div class="hint">Deux activités : les <b>prestations de services</b> ont leur propre plafond, et le <b>total</b> (ventes de marchandises + services) ne doit pas dépasser celui des ventes.</div>
            <div class="row2">${f("plafondCA", "Plafond micro : services (€)", e.plafondCA, { type: "number" })}${f("plafondVente", "Plafond micro : total ventes + services (€)", e.plafondVente, { type: "number" })}</div>
            <div class="row2">${f("seuilTva", "Franchise TVA : services (€)", e.seuilTva, { type: "number" })}${f("seuilTvaVente", "Franchise TVA : total ventes + services (€)", e.seuilTvaVente, { type: "number" })}</div>
            <div class="row2">${f("seuilTvaMaj", "Franchise TVA : services, seuil majoré (€)", e.seuilTvaMaj, { type: "number" })}${f("seuilTvaVenteMaj", "Franchise TVA : total, seuil majoré (€)", e.seuilTvaVenteMaj, { type: "number" })}</div>
            <div class="hint">Franchise de TVA : au-delà du seuil, la TVA s'applique à partir du 1er janvier suivant ; au-delà du seuil majoré, dès le jour du dépassement.</div>
            ${f("venteCats", "Catégories comptées comme ventes de marchandises", e.venteCats || "", { area: true, ph: "Vente de matériel", hint: "Une par ligne, parmi les catégories du suivi financier (choisies sur chaque ligne de facture). Les autres catégories comptent comme services." })}
            <div class="hint">Valeurs indicatives (2026) : vérifiez les montants en vigueur sur urssaf.fr.</div>
          </div></details>
          <details class="panel fold" data-fold="pa" ${foldsOpen.has("pa") ? "open" : ""}><summary class="panel-head">Facture électronique<span class="spacer"></span><span class="fold-btn"></span></summary><div class="panel-body">
            <div class="hint">Les factures émises pour des clients professionnels sont créées au format <b>Factur-X</b> (bouton PDF). Vous les déposez vous-même sur votre plateforme agréée : la numérotation reste celle de ce logiciel.</div>
            <div class="row2">${f("paNom", "Plateforme agréée", e.paNom || "", { ph: "Nom de la plateforme choisie" })}
              <div><label for="s_paUrl">Adresse de la plateforme</label><div class="mail-ligne"><input id="s_paUrl" data-s="paUrl" type="url" spellcheck="false" placeholder="https://…" value="${esc(e.paUrl || "")}"><button class="btn" id="s_paOpen" type="button">Ouvrir</button></div></div></div>
            <div class="hint">À remplir une fois la plateforme choisie. Depuis le 1er septembre 2026, vous devez pouvoir y recevoir les factures de vos fournisseurs ; l'émission devient obligatoire le 1er septembre 2027.</div>
          </div></details>
          <details class="panel fold" data-fold="rapports" ${foldsOpen.has("rapports") ? "open" : ""}><summary class="panel-head">Rapports mensuels<span class="spacer"></span><span class="fold-btn"></span></summary><div class="panel-body">
            ${EMBEDDED ? `
            <div><label for="s_psKey">Clé Google PageSpeed</label><div class="mail-ligne"><input id="s_psKey" type="password" autocomplete="off" spellcheck="false"><button class="btn" id="s_psSave" type="button">Enregistrer la clé</button><button class="btn" id="s_psDel" type="button" hidden>Retirer</button></div>
            <div class="hint"><b id="s_psInfo">…</b> Elle sert à mesurer les sites de vos clients et se crée gratuitement dans Google Cloud : la marche à suivre est dans le manuel. Windows la chiffre pour votre compte ; elle n'est jamais réaffichée ni exportée.</div></div>
            <div class="folder-line"><div><label>Dossier « Maintenance des sites »</label><code id="s_mtDir">…</code></div><button class="btn btn-sm" id="s_mtPick" type="button">Changer…</button><button class="btn btn-sm" id="s_mtDef" type="button">Retirer</button></div>
            <div class="hint">Les contrôles faits le 5 du mois y sont lus au démarrage, puis toutes les heures. Ils cochent « Mises à jour » et « Surveillance » quand tout est vérifié, et ajoutent la partie « Contrôles techniques » au rapport du mois précédent.</div>` : `
            <div class="hint">La mesure des sites et le classement des rapports fonctionnent seulement dans DG-Dev Gestion.</div>`}
          </div></details>
          <details class="panel fold" data-fold="sauvegarde" ${foldsOpen.has("sauvegarde") ? "open" : ""}><summary class="panel-head">Sauvegarde &amp; archives<span class="spacer"></span><span class="fold-btn"></span></summary><div class="panel-body">
            ${EMBEDDED ? `
            <div class="hint">Clients, devis, factures et avoirs sont enregistrés dans la base de DG-Dev Gestion, avec le suivi du temps. Une copie de cette base est faite <b>automatiquement chaque jour</b> au démarrage (30 dernières gardées) et chaque document émis est <b>archivé en PDF</b>. Par défaut dans <code>Documents\\DG-Dev Gestion</code> ; un nouveau dossier (clé USB, dossier synchronisé OneDrive / Google Drive…) s'applique tout de suite, les fichiers déjà faits restent où ils sont.</div>
            <div class="folder-line"><div><label>Dossier des sauvegardes</label><code id="s_bkDir">…</code></div><button class="btn btn-sm" id="s_bkPick" type="button">Changer…</button><button class="btn btn-sm" id="s_bkDef" type="button">Par défaut</button></div>
            <div class="folder-line"><div><label>Dossier des archives Devis, Factures et Avoirs</label><code id="s_arDir">…</code></div><button class="btn btn-sm" id="s_arPick" type="button">Changer…</button><button class="btn btn-sm" id="s_arDef" type="button">Par défaut</button></div>
            <div class="folder-line"><div><label>Dossier des rapports mensuels</label><code id="s_raDir">…</code></div><button class="btn btn-sm" id="s_raPick" type="button">Changer…</button><button class="btn btn-sm" id="s_raDef" type="button">Par défaut</button></div>
            <div class="hint">Rapports mensuels des abonnements : un sous-dossier est créé par mois. Pour retrouver les rapports dans Google Drive, installez Google Drive pour ordinateur, puis choisissez ici un dossier de votre Drive.</div>
            <div class="hint" id="s_bkInfo">…</div>
            <div style="display:flex; gap:8px; flex-wrap:wrap">
              <button class="btn btn-primary" id="s_bkNow" type="button">💾 Sauvegarder maintenant</button>
              <button class="btn" id="s_bkOpen" type="button">📂 Dossier des sauvegardes</button>
              <button class="btn" id="s_arOpen" type="button">📂 Archives PDF</button>
            </div>
            <div class="hint">Pour restaurer la base entière : DG-Dev Gestion › Réglages › Restaurer, en choisissant un fichier <code>suivitemps-….db</code>. Conseil : copiez de temps en temps ce dossier sur une clé USB ou un cloud.</div>
            <div class="hint" style="margin-top:6px">Export de la facturation seule (JSON), lisible aussi par la version navigateur :</div>` : `
            <div class="hint">Les données sont enregistrées dans ce navigateur uniquement. Exportez-les régulièrement (et avant de vider le cache du navigateur). ${store.lastBackup ? "Dernière sauvegarde : " + frDate(store.lastBackup) + "." : ""}</div>`}
            <div style="display:flex; gap:8px; flex-wrap:wrap">
              <button class="btn ${EMBEDDED ? "" : "btn-primary"}" id="s_export" type="button">⬇ Exporter (JSON)</button>
              <label class="btn" style="margin:0; color:var(--ink)">⬆ Restaurer un export…<input type="file" id="s_import" accept=".json,application/json" hidden></label>
            </div>
            <div class="reset-zone">
              <div><b>Repartir à zéro</b><div class="hint">Efface les factures, devis, avoirs, achats, charges, abonnements et le suivi financier (par exemple après vos essais). Vos réglages sont gardés. Une sauvegarde est faite juste avant.</div></div>
              <button class="btn btn-danger" id="s_reset" type="button">Repartir à zéro…</button>
            </div>
          </div></details>
        </div>
      </div>`;
    const root = $("#settingsForm");
    growAll(root);
    root.addEventListener("input", (ev) => {
      const k = ev.target.dataset.s; if (!k) return;
      if (ev.target.tagName === "TEXTAREA") autoGrow(ev.target);
      e[k] = ev.target.type === "number" ? num(ev.target.value) : ev.target.value;
      dirtyUI();
    });
    root.addEventListener("change", (ev) => {
      const k = ev.target.dataset.s;
      if (k && ev.target.tagName === "SELECT") e[k] = ev.target.value;
      if (k === "naturesPerso") $("#s_natureOperation").innerHTML = natureOptions(e.natureOperation);
      dirtyUI();
    });
    // Enregistrer / Annuler / Tout déplier
    const dirtyUI = () => {
      const d = settingsDirty();
      $("#s_dirty").textContent = d ? "● Modifications non enregistrées" : "✓ Enregistré";
      $("#s_dirty").classList.toggle("on", d);
      $("#s_save").disabled = !d; $("#s_cancel").disabled = !d;
    };
    const foldUI = () => { const all = $$("details.fold", root); $("#s_foldAll").textContent = all.every((x) => x.open) ? "Tout replier" : "Tout déplier"; };
    $$("details.fold", root).forEach((x) => x.addEventListener("toggle", () => {
      if (x.open) foldsOpen.add(x.dataset.fold); else foldsOpen.delete(x.dataset.fold);
      growAll(x); foldUI();
    }));
    $("#s_manual").addEventListener("click", openManual);
    // La version vient de l'exe (C#) : rien à afficher dans la version navigateur.
    if (EMBEDDED) rpc("appVersion").then((v) => { const el = $("#s_version"); if (el && v) el.textContent = "Version " + v; }).catch(() => {});
    $("#s_paOpen").addEventListener("click", () => paOuvrir(e.paUrl));
    $("#s_foldAll").addEventListener("click", () => { const all = $$("details.fold", root), open = !all.every((x) => x.open); all.forEach((x) => { x.open = open; }); });
    $("#s_save").addEventListener("click", () => { commitSettings(); dirtyUI(); toast("Réglages enregistrés"); });
    $("#s_cancel").addEventListener("click", () => { setDraft = null; renderSettings(); toast("Modifications annulées"); });
    dirtyUI(); foldUI();
    $("#s_logo").addEventListener("change", function () {
      const file = this.files[0]; if (!file) return;
      resizeImage(file, 480).then((url) => { e.logo = url; $("#s_logoPrev").src = url; dirtyUI(); });
    });
    $("#s_logoReset").addEventListener("click", () => { e.logo = ""; $("#s_logoPrev").src = DEFAULT_LOGO; dirtyUI(); });
    $("#s_export").addEventListener("click", () => {
      saveText("facturation-dg-dev-" + todayISO() + ".json", JSON.stringify(store, null, 2), "application/json", "Sauvegarde JSON (*.json)|*.json")
        .then((path) => { if (!path) return; store.lastBackup = new Date().toISOString(); save(true); renderSettings(); })
        .catch((err) => notify("Export impossible : " + err.message));
    });
    if (EMBEDDED) {
      const cleUI = (oui) => {
        $("#s_psInfo").textContent = oui ? "✓ Clé enregistrée." : "Aucune clé enregistrée.";
        $("#s_psKey").placeholder = oui ? "Coller une nouvelle clé pour la remplacer" : "Coller la clé ici";
        $("#s_psDel").hidden = !oui;
      };
      const cle = (key) => rpc("pageSpeedKey", { key }).then((oui) => { $("#s_psKey").value = ""; cleUI(oui); toast(oui ? "Clé enregistrée" : "Clé retirée"); }).catch((err) => notify(err.message));
      const cleSaisie = () => { const v = $("#s_psKey").value.trim(); if (v) cle(v); else $("#s_psKey").focus(); };
      $("#s_psSave").addEventListener("click", cleSaisie);
      $("#s_psKey").addEventListener("keydown", (ev) => { if (ev.key === "Enter") cleSaisie(); });
      $("#s_psDel").addEventListener("click", async () => { if (await ask("Retirer la clé PageSpeed ?", "Les sites ne pourront plus être mesurés tant que vous n'en aurez pas saisi une autre.", { ok: "Retirer" })) cle(""); });
      const gmUI = (user) => {
        $("#s_gmInfo").textContent = user ? "✓ Relié à " + user + "." : "Aucun compte relié.";
        if (user) $("#s_gmUser").value = user;
        $("#s_gmDel").hidden = !user;
      };
      const gmSave = async () => {
        const b = $("#s_gmSave"), user = $("#s_gmUser").value.trim(), password = $("#s_gmPass").value;
        if (!user || !password.trim()) { $(user ? "#s_gmPass" : "#s_gmUser").focus(); return; }
        b.disabled = true; b.textContent = "Vérification…";
        try { const u = await rpc("gmailAccount", { user, password }); if (document.contains(b)) { $("#s_gmPass").value = ""; gmUI(u); } toast("Compte Gmail relié"); }
        catch (err) { notify(err.message); }
        b.disabled = false; b.textContent = "Vérifier et enregistrer";
      };
      $("#s_gmSave").addEventListener("click", gmSave);
      $("#s_gmPass").addEventListener("keydown", (ev) => { if (ev.key === "Enter") gmSave(); });
      $("#s_gmDel").addEventListener("click", async () => {
        if (!(await ask("Retirer le compte Gmail ?", "Le mot de passe d'application est effacé de ce logiciel. Pour le désactiver complètement, supprimez-le aussi dans votre compte Google.", { ok: "Retirer" }))) return;
        rpc("gmailAccount", {}).then(() => { gmUI(null); $("#s_gmUser").value = ""; toast("Compte retiré"); }).catch((err) => notify(err.message));
      });
      const info = () => rpc("backupInfo").then((b) => {
        $("#s_bkInfo").innerHTML = "Dernière sauvegarde de la base : <b>" + (b.last ? frDate(b.last.slice(0, 10)) + " à " + b.last.slice(11, 16) : "aucune") + "</b>";
        $("#s_bkDir").textContent = b.backupDir; $("#s_arDir").textContent = b.archiveDir;
        $("#s_bkDef").disabled = !!b.backupDefault; $("#s_arDef").disabled = !!b.archiveDefault;
        $("#s_raDir").textContent = b.reportDir; $("#s_raDef").disabled = !!b.reportDefault; cleUI(b.pageSpeed); gmUI(b.gmail);
        $("#s_mtDir").textContent = b.maintenanceDir || "Aucun dossier choisi"; $("#s_mtDef").disabled = !b.maintenanceDir;
      }).catch(() => { $("#s_bkInfo").textContent = ""; });
      info();
      $("#s_bkNow").addEventListener("click", () => { save(true); rpc("backupNow").then(() => { toast("Base sauvegardée"); info(); }).catch((err) => notify("Sauvegarde impossible : " + err.message)); });
      $("#s_bkOpen").addEventListener("click", () => rpc("openFolder", { kind: "backups" }));
      $("#s_arOpen").addEventListener("click", () => rpc("openFolder", { kind: "archives" }));
      const pick = (kind, reset) => rpc(reset ? "resetFolder" : "chooseFolder", { kind }).then((dir) => {
        if (kind === "maintenance" && dir !== null) {
          info();
          if (!dir) { toast("Dossier retiré"); return; }
          return reprendreControles().then((nb) => toast(nb ? nb + (nb > 1 ? " contrôles repris" : " contrôle repris") + " dans le suivi" : "Dossier enregistré : aucun nouveau contrôle à reprendre"));
        }
        if (!dir) return;
        toast(({ archives: "Archives PDF", rapports: "Rapports" }[kind] || "Sauvegardes") + " : " + dir); info();
      }).catch((err) => notify("Dossier impossible à utiliser : " + err.message));
      $("#s_bkPick").addEventListener("click", () => pick("backups"));
      $("#s_arPick").addEventListener("click", () => pick("archives"));
      $("#s_raPick").addEventListener("click", () => pick("rapports"));
      $("#s_mtPick").addEventListener("click", () => pick("maintenance"));
      $("#s_mtDef").addEventListener("click", () => pick("maintenance", true));
      $("#s_raDef").addEventListener("click", () => pick("rapports", true));
      $("#s_bkDef").addEventListener("click", () => pick("backups", true));
      $("#s_arDef").addEventListener("click", () => pick("archives", true));
    }
    $("#s_reset").addEventListener("click", () => resetData());
    $("#s_import").addEventListener("change", function () {
      const file = this.files[0]; if (!file) return;
      file.text().then(async (txt) => {
        const d = JSON.parse(txt);
        if (!d || !Array.isArray(d.docs) || !d.emetteur) throw new Error("fichier non reconnu");
        if (!(await ask("Restaurer cette sauvegarde ?", "Toutes les données actuelles seront remplacées par celles du fichier (" + d.docs.length + " documents, " + (d.clients || []).length + " clients).", { ok: "Restaurer", tone: "danger" }))) return;
        store = normalize(d); setDraft = null; save(true); toast("Sauvegarde restaurée"); go("#/tableau-de-bord");
      }).catch((err) => notify("Restauration impossible : " + err.message));
    });
  }

  function resizeImage(file, max) {
    return new Promise((resolve, reject) => {
      const img = new Image(), r = new FileReader();
      r.onload = () => { img.src = r.result; };
      r.onerror = reject;
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const cv = document.createElement("canvas"); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        resolve(cv.toDataURL("image/png"));
      };
      r.readAsDataURL(file);
    });
  }

  /* =================== Manuel d'utilisation =================== */
  // Le manuel (manuel.html, à côté de index.html) s'ouvre par-dessus l'application, dans le même thème.
  function openManual() {
    if ($(".manual-back")) return;
    const back = document.createElement("div");
    back.className = "manual-back";
    back.innerHTML = `<div class="manual" role="dialog" aria-modal="true" aria-label="Manuel d'utilisation">
      <div class="panel-head">📖 Manuel d'utilisation<span class="spacer"></span><button class="btn btn-sm" type="button" data-mclose>✕ Fermer</button></div>
      <iframe src="manuel.html" title="Manuel d'utilisation"></iframe></div>`;
    const close = () => { document.removeEventListener("keydown", onKey, true); back.remove(); };
    const onKey = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); close(); } };
    back.addEventListener("mousedown", (ev) => { if (ev.target === back) close(); });
    $("[data-mclose]", back).addEventListener("click", close);
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(back);
    // Échap fonctionne aussi quand le focus est dans le manuel.
    const frame = $("iframe", back);
    frame.addEventListener("load", () => { try { frame.contentWindow.addEventListener("keydown", onKey); } catch (_) { /* autre origine */ } });
  }

  /* =================== Repartir à zéro =================== */
  /* Efface les documents et le suivi (essais avant la vraie activité). Les réglages restent ;
     clients et prestations au choix. Une sauvegarde est faite avant, sinon rien n'est effacé. */
  function resetData() {
    const n = (k) => store.docs.filter((d) => d.type === k).length;
    const plural = (c, w) => c + " " + w + (c > 1 ? "s" : "");
    const emis = store.docs.filter((d) => d.statut !== "brouillon").length;
    const lines = [plural(n("facture"), "facture"), n("devis") + " devis", plural(n("avoir"), "avoir"), plural(store.achats.length, "achat"), plural(store.charges.length, "charge"), plural(store.abonnements.length, "abonnement")];
    const back = openModal("Repartir à zéro", `
      <p style="margin-top:0">Seront effacés : <b>${lines.join(", ")}</b>, ainsi que le suivi financier (virements, réserve, soldes de départ).</p>
      ${emis ? `<div class="notice warn" style="margin-bottom:12px">${plural(emis, "document")} émis seront effacés. À faire seulement s'il s'agit d'essais : une fois votre activité lancée, une facture émise doit être conservée.</div>` : ""}
      <label class="check"><input type="checkbox" id="rzClients" checked> Garder les clients (${store.clients.length})</label>
      <label class="check"><input type="checkbox" id="rzPrest" checked> Garder le catalogue de prestations (${store.prestations.length}) et les formules d'abonnement (${store.formules.length})</label>
      <div class="hint" style="margin-top:10px">Conservés : coordonnées de l'émetteur, banque, taux, plafonds et autres réglages. Les heures du suivi du temps ne sont pas touchées : celles qui avaient été facturées redeviennent « à facturer ».</div>
      <label style="margin-top:14px; display:block">Pour confirmer, tapez <b>EFFACER</b></label>
      <input id="rzConfirm" autocomplete="off" placeholder="EFFACER">`,
      `<button class="btn" data-close>Annuler</button><button class="btn btn-solid-danger" id="rzGo" disabled>Sauvegarder puis tout effacer</button>`);
    const go2 = $("#rzGo"), inp = $("#rzConfirm");
    inp.addEventListener("input", () => { go2.disabled = inp.value.trim().toUpperCase() !== "EFFACER"; });
    inp.focus();
    go2.addEventListener("click", async () => {
      const keepClients = $("#rzClients").checked, keepPrest = $("#rzPrest").checked;
      go2.disabled = true; go2.textContent = "Sauvegarde…";
      try {
        save(true);
        if (EMBEDDED) await rpc("backupNow");
        else {
          const path = await saveText("facturation-dg-dev-avant-remise-a-zero-" + todayISO() + ".json", JSON.stringify(store, null, 2), "application/json", "Sauvegarde JSON (*.json)|*.json");
          if (!path) { go2.textContent = "Sauvegarder puis tout effacer"; go2.disabled = false; return; }
        }
      } catch (err) {
        closeModal(); notify("Sauvegarde impossible : " + err.message + "\n\nRien n'a été effacé."); return;
      }
      store.docs = []; store.achats = []; store.charges = []; store.abonnements = []; store.suiviMensuel = []; store.suivi = {}; store.sheetQueue = [];
      if (!keepClients) store.clients = [];
      if (!keepPrest) { store.prestations = []; store.prestaGroupes = []; store.formules = []; }
      store.lastBackup = new Date().toISOString();
      save(true); closeModal();
      toast("Données effacées : vous repartez à zéro");
      go("#/tableau-de-bord");
    });
  }

  /* =================== Fenêtres modales =================== */
  function openModal(title, bodyHTML, footHTML) {
    $("#modalRoot").innerHTML = `<div class="modal-back"><div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="panel-head">${esc(title)}<span class="spacer"></span><button class="btn btn-sm" data-close>✕</button></div>
      <div class="panel-body" id="modalBody">${bodyHTML}</div>
      <div class="modal-foot" id="modalFoot">${footHTML || ""}</div></div></div>`;
    const back = $(".modal-back");
    back.addEventListener("mousedown", (ev) => { if (ev.target === back) closeModal(); });
    $$("[data-close]", back).forEach((b) => b.addEventListener("click", closeModal));
    return back;
  }
  function closeModal() {
    $("#modalRoot").innerHTML = "";
    // Facture vide créée par « Facturer des heures » puis import annulé : on la retire.
    if (autoDraft) {
      const d = getDoc(autoDraft); autoDraft = null;
      if (d && d.statut === "brouillon" && !d.lignes.length) {
        store.docs = store.docs.filter((x) => x !== d); save(true);
        if (location.hash === "#/doc/" + d.id) go("#/tableau-de-bord");
      }
    }
  }
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeModal(); });

  function openClientModal(c, onSave) {
    const m = openModal(c ? "Modifier le client" : "Nouveau client", clientFormHTML(c), `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="mcSave">Enregistrer</button>`);
    $$("[data-close]", m).forEach((b) => b.addEventListener("click", closeModal));
    growAll(m);
    $("#mcSave").addEventListener("click", () => {
      const obj = readClientForm(m, c || { id: uid() });
      if (!obj.nom) { notify("Le nom du client est obligatoire."); return; }
      if (!c) store.clients.push(obj);
      save(true); closeModal(); onSave(obj);
    });
    $("#c_nom").focus();
  }

  /* =================== DG-Dev Gestion =================== */
  let TT = null; // base chargée pour cette session : { file, projects, tasks, sessions, settings }

  function parseUtc(s) {
    if (!s) return null;
    s = String(s).trim().replace(" ", "T");
    return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z");
  }

  function loadTTFile(file) {
    return file.arrayBuffer().then((buf) => {
      const db = new SQLiteReader(buf);
      if (!db.hasTable("projects") || !db.hasTable("sessions")) throw new Error("Ce fichier n'est pas une base de DG-Dev Gestion.");
      const settings = {};
      if (db.hasTable("settings")) db.all("settings").forEach((r) => { settings[r.key] = r.value; });
      TT = {
        file: file.name, loadedAt: new Date(),
        projects: db.all("projects"),
        tasks: db.hasTable("tasks") ? db.all("tasks") : [],
        sessions: db.all("sessions").map((s) => Object.assign(s, { start: parseUtc(s.start_utc), end: parseUtc(s.end_utc) })),
        settings
      };
      return TT;
    });
  }

  /* Mode intégré : DG-Dev Gestion envoie ses projets, tâches, sessions et réglages. */
  function loadTTFromHost() {
    return rpc("getTimeData").then((d) => {
      TT = {
        file: "DG-Dev Gestion", loadedAt: new Date(),
        projects: d.projects || [], tasks: d.tasks || [],
        sessions: (d.sessions || []).map((s) => Object.assign(s, { start: parseUtc(s.start_utc), end: parseUtc(s.end_utc) })),
        settings: d.settings || {}, logo: d.logo || ""
      };
      return TT;
    });
  }

  function ttPickerHTML() {
    return `<div class="notice">Sélectionnez le fichier <b>suivitemps.db</b> de DG-Dev Gestion. Il se trouve dans :<br><code>%APPDATA%\\SuiviTemps\\suivitemps.db</code><br>
      <span class="hint">Astuce : dans la fenêtre d'ouverture, collez <code>%APPDATA%\\SuiviTemps</code> dans la barre d'adresse puis Entrée.</span></div>
      <div><input type="file" id="ttFile" accept=".db,.sqlite,application/octet-stream"></div>
      <div class="hint">Lecture seule : DG-Dev Gestion n'est jamais modifié. Les sessions importées sont mémorisées ici pour ne pas être facturées deux fois.</div>
      <div id="ttErr"></div>`;
  }
  function bindTTPicker(root, onOk) {
    $("#ttFile", root).addEventListener("change", function () {
      const file = this.files[0]; if (!file) return;
      loadTTFile(file).then(onOk).catch((err) => { $("#ttErr", root).innerHTML = `<div class="notice err">${esc(err.message)}</div>`; });
    });
  }

  function openImportModal(doc, fresh) {
    // Mode intégré : les heures sont relues à chaque ouverture (le suivi continue pendant ce temps).
    if (EMBEDDED && !fresh) {
      loadTTFromHost()
        .then(() => openImportModal(doc, true))
        .catch((e) => toast("⚠ Lecture de DG-Dev Gestion impossible : " + e.message, 5000));
      return;
    }
    if (!TT) {
      const m = openModal("Importer des heures suivies", ttPickerHTML(), `<button class="btn" data-close>Annuler</button>`);
      bindTTPicker(m, () => openImportModal(doc));
      return;
    }
    const reserved = reservedSessions(doc.id);
    const rateOf = (p) => num(p.hourly_rate);
    const opt = { projectId: "", du: "", au: "", group: "tache", includeBilled: false };
    const projStats = TT.projects.map((p) => {
      const ss = TT.sessions.filter((s) => s.project_id === p.id && s.end && s.invoice_id == null && !reserved.has(s.id) && !(doc.sessions || []).includes(s.id));
      return { p, n: ss.length, h: ss.reduce((a, s) => a + (s.end - s.start) / 36e5, 0) };
    }).sort((a, b) => b.h - a.h);
    const cur = clientOf(doc);
    const wanted = importProject != null && projStats.find((x) => x.p.id === importProject);
    importProject = null;
    const guess = wanted || projStats.find((x) => cur && x.p.client_id === cur.id && x.n) || projStats.find((x) => cur && (x.p.client_name || "").trim().toLowerCase() === cur.nom.trim().toLowerCase() && x.n) || projStats.find((x) => x.n) || projStats[0];
    opt.projectId = guess ? guess.p.id : "";

    const body = `
      <div class="notice">${EMBEDDED ? "Heures suivies (lues" : "Base : <b>" + esc(TT.file) + "</b> (chargée"} à ${TT.loadedAt.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}) — <a href="#" id="ttReload">recharger</a></div>
      <div><label for="ttProj">Projet</label><select id="ttProj">${projStats.map((x) => `<option value="${x.p.id}" ${x.p.id === opt.projectId ? "selected" : ""}>${esc(x.p.name)}${x.p.client_name ? " — " + esc(x.p.client_name) : ""} · ${x.n ? fmtHours(x.h) + " à facturer" : "rien à facturer"}</option>`).join("")}</select></div>
      <div class="row3">
        <div><label for="ttDu">Du</label><input id="ttDu" type="date"></div>
        <div><label for="ttAu">Au</label><input id="ttAu" type="date"></div>
        <div><label for="ttGroup">Regrouper</label><select id="ttGroup"><option value="tache">Une ligne par tâche</option><option value="unique">Une seule ligne</option><option value="jour">Une ligne par jour</option><option value="mois">Une ligne par mois</option></select></div>
      </div>
      <label class="check"><input type="checkbox" id="ttBilled"> Inclure les sessions déjà facturées (ici ou dans l’ancienne facturation), par exemple pour refacturer après un avoir</label>
      <div id="ttPreview"></div>`;
    const m = openModal("Importer des heures suivies", body, `<button class="btn" data-close>Annuler</button><button class="btn btn-primary" id="ttAdd" disabled>Ajouter</button>`);
    $("#ttReload", m).addEventListener("click", (ev) => { ev.preventDefault(); TT = null; openImportModal(doc); });

    const available = () => TT.sessions.filter((s) => s.project_id === +opt.projectId && s.end && (opt.includeBilled || (s.invoice_id == null && !reserved.has(s.id))) && !(doc.sessions || []).includes(s.id));
    const setRange = () => {
      const ss = available();
      opt.du = ss.length ? isoLocal(new Date(Math.min(...ss.map((s) => s.start)))) : "";
      opt.au = ss.length ? isoLocal(new Date(Math.max(...ss.map((s) => s.start)))) : "";
      $("#ttDu", m).value = opt.du; $("#ttAu", m).value = opt.au;
    };
    let built = null;
    const refresh = () => {
      const p = TT.projects.find((x) => x.id === +opt.projectId);
      const ss = available().filter((s) => { const d = isoLocal(s.start); return (!opt.du || d >= opt.du) && (!opt.au || d <= opt.au); });
      built = p ? buildLines(p, ss, opt.group) : null;
      const prev = $("#ttPreview", m), add = $("#ttAdd", m);
      if (!p || !ss.length) { prev.innerHTML = `<div class="empty">Aucune session à facturer sur cette période.</div>`; add.disabled = true; add.textContent = "Ajouter"; return; }
      const real = ss.reduce((a, s) => a + (s.end - s.start) / 36e5, 0);
      const billed = built.lines.reduce((a, l) => a + l.qte, 0);
      prev.innerHTML = `
        ${!rateOf(p) ? `<div class="notice warn">Ce projet n'a pas de taux horaire dans DG-Dev Gestion : le prix unitaire sera à saisir.</div>` : ""}
        <table class="table"><thead><tr><th>Ligne</th><th class="r">Heures</th><th class="r">Montant</th></tr></thead><tbody>
        ${built.lines.map((l) => `<tr><td>${esc(l.desc)}<div class="sub">${esc(l.detail)}</div></td><td class="r num">${fmtQte(l.qte)} h</td><td class="r num">${euro(lineAmount(l))}</td></tr>`).join("")}
        </tbody></table>
        <div class="hint">${ss.length} session(s) · ${fmtHours(real)} réelles → ${fmtQte(billed)} h facturées${num(p.rounding_minutes) ? " (arrondi de chaque ligne aux " + p.rounding_minutes + " min supérieures, comme le suivi du temps)" : ""}.</div>`;
      add.disabled = false; add.textContent = "Ajouter " + built.lines.length + " ligne(s)";
    };
    setRange(); refresh();
    $("#ttProj", m).addEventListener("change", (ev) => { opt.projectId = ev.target.value; setRange(); refresh(); });
    $("#ttDu", m).addEventListener("change", (ev) => { opt.du = ev.target.value; refresh(); });
    $("#ttAu", m).addEventListener("change", (ev) => { opt.au = ev.target.value; refresh(); });
    $("#ttGroup", m).addEventListener("change", (ev) => { opt.group = ev.target.value; refresh(); });
    $("#ttBilled", m).addEventListener("change", (ev) => { opt.includeBilled = ev.target.checked; setRange(); refresh(); });
    $("#ttAdd", m).addEventListener("click", () => {
      if (!built) return;
      const p = built.project;
      doc.lignes = doc.lignes.filter((l) => l.desc.trim() || lineAmount(l) !== 0);
      const firstNew = doc.lignes.length;
      built.lines.forEach((l) => doc.lignes.push(Object.assign({ id: uid() }, l)));
      doc.sessions = (doc.sessions || []).concat(built.sessionIds);
      if (!doc.clientId) { doc.clientId = clientFromProject(p).id; applyClientRemise(doc); }
      if (!doc.objet) doc.objet = p.name;
      if (!doc.periodeDu || built.from < doc.periodeDu) doc.periodeDu = built.from;
      if (!doc.periodeAu || built.to > doc.periodeAu) doc.periodeAu = built.to;
      save(true); closeModal();
      if (location.hash !== "#/doc/" + doc.id) go("#/doc/" + doc.id); else renderEditor(doc, { reveal: firstNew });
      toast(built.lines.length + " ligne(s) importée(s)");
    });
  }

  /* Regroupe les sessions en lignes de facture, avec l'arrondi du projet. */
  function buildLines(p, sessions, group) {
    const taskName = (id) => { const t = TT.tasks.find((x) => x.id === id); return t ? t.name : ""; };
    const groups = new Map();
    sessions.slice().sort((a, b) => a.start - b.start).forEach((s) => {
      let key, label;
      if (group === "tache") { key = s.task_id || 0; label = taskName(s.task_id) || (sessions.some((x) => x.task_id) ? "Autres travaux" : "Développement"); }
      else if (group === "jour") { key = isoLocal(s.start); label = "Travaux du " + frDate(key); }
      else if (group === "mois") { key = isoLocal(s.start).slice(0, 7); label = "Travaux de " + MONTHS[s.start.getMonth()].toLowerCase() + " " + s.start.getFullYear(); }
      else { key = "all"; label = "Développement"; }
      if (!groups.has(key)) groups.set(key, { label, ss: [] });
      groups.get(key).ss.push(s);
    });
    const rnd = num(p.rounding_minutes);
    const lines = [...groups.values()].map((g) => {
      const secs = g.ss.reduce((a, s) => a + Math.max(0, (s.end - s.start) / 1000), 0);
      const hours = rnd > 0 ? Math.ceil(secs / (rnd * 60) - 1e-9) * rnd / 60 : Math.round(secs / 36) / 100;
      const from = isoLocal(g.ss[0].start), to = isoLocal(g.ss[g.ss.length - 1].start);
      const notes = [...new Set(g.ss.map((s) => (s.note || "").trim()).filter(Boolean))].slice(0, 6);
      const detail = [
        from === to ? "Le " + frDate(from) : "Du " + frDate(from) + " au " + frDate(to),
        notes.length ? notes.join(" ; ") : ""
      ].filter(Boolean).join("\n");
      // tt : données internes (rapport d'heures), jamais imprimées sur le document.
      return { desc: p.name + " — " + g.label, detail, qte: round2(hours), unite: "h", pu: num(p.hourly_rate),
        tt: { projet: p.name, sessions: g.ss.length, reel: round2(secs / 3600) } };
    });
    const all = sessions.map((s) => isoLocal(s.start)).sort();
    return { project: p, lines, sessionIds: sessions.map((s) => s.id), from: all[0], to: all[all.length - 1] };
  }

  /* Retrouve (ou crée) la fiche client correspondant au client d'un projet. */
  function clientFromProject(p) {
    const name = (p.client_name || p.name || "").trim();
    // Projet rattaché à un client du Gestionnaire (v1.6) : on prend directement sa fiche.
    let c = p.client_id && store.clients.find((x) => x.id === p.client_id);
    if (c) return c;
    c = store.clients.find((x) => x.nom.trim().toLowerCase() === name.toLowerCase());
    if (c) return c;
    c = {
      id: uid(), nom: name, type: "pro", contact: "",
      adresse: String(p.client_address || "").replace(/\r\n/g, "\n").trim(),
      siren: p.client_siret || "", tva: p.client_vat || "", email: p.client_email || "", tel: "", notes: "Créé depuis DG-Dev Gestion (projet « " + p.name + " »)."
    };
    store.clients.push(c); save(true);
    toast("Fiche client « " + name + " » créée");
    return c;
  }

  /* =================== Démarrage =================== */
  document.addEventListener("input", (ev) => { if (ev.target.tagName === "TEXTAREA") autoGrow(ev.target); });
  /* Facture créée depuis le bouton « Facturer les heures… » de DG-Dev Gestion. */
  function billProject(projectId) {
    const d = newDoc("facture");
    d.lignes = [];
    save(true);
    importProject = projectId;
    pendingImport = d.id;
    go("#/doc/" + d.id);
  }

  /* Premier lancement intégré : l'émetteur reprend les coordonnées déjà saisies dans DG-Dev Gestion. */
  function firstRunFromTT(tt) {
    const s = tt.settings, e = store.emetteur;
    const map = {
      company: "nom", company_tagline: "tagline", company_address: "adresse", company_siret: "siret",
      company_vat: "tvaIntra", company_email: "email", company_phone: "tel", company_website: "site",
      company_iban: "iban", company_bic: "bic", company_insurance: "assurance"
    };
    Object.keys(map).forEach((k) => {
      const v = String(s[k] || "").replace(/\r\n/g, "\n").trim();
      if (v) e[map[k]] = v;
    });
    if (num(s.company_payment_days) > 0) e.delaiJours = num(s.company_payment_days);
    if (String(s.company_vat_rate || "").trim() !== "") {
      const r = num(s.company_vat_rate);
      e.regime = r > 0 ? "tva" : "franchise";
      if (r > 0) e.tauxTva = r;
    }
    if (tt.logo) e.logo = tt.logo;
  }

  if (EMBEDDED) {
    let queued = [];
    /* Appelé par la fenêtre : flush() à la fermeture (doit rester synchrone), billProject() par le bouton du récap. */
    window.DGBilling = {
      flush() {
        if (!storeReady) return null;
        if (setDraft && settingsDirty()) store.emetteur = clone(setDraft);
        clearTimeout(saveTimer);
        saveTimer = null;
        return hostPayload();
      },
      billProject(id) { if (storeReady) billProject(id); else queued.push(id); }
    };
    app.innerHTML = `<div class="empty">Chargement…</div>`;
    rpc("loadStore")
      .then((json) => {
        const data = json ? JSON.parse(json) : null;
        if (data && !data.firstRun) { store = normalize(data); storeReady = true; return null; }
        // Premier lancement. « firstRun » : l'application a seulement créé les fiches clients
        // de vos projets existants (passage à la v1.6) ; on les garde et on complète le reste.
        store = defaults();
        if (data && Array.isArray(data.clients)) store.clients = data.clients;
        storeReady = true;
        return loadTTFromHost().then(firstRunFromTT).catch(() => null).then(() => save(true));
      })
      .then(() => {
        lancerSuiviAuto();
        route();
        queued.forEach(billProject);
        queued = [];
      })
      .catch((e) => {
        app.innerHTML = `<div class="notice err">Impossible de lire les données de facturation : ${esc(e.message)}</div>`;
      });
  } else { lancerSuiviAuto(); route(); }
})();
