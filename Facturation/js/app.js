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
      docs: [],
      sheetQueue: [],
      achats: [],         // registre des achats : { id, date, fournisseur, desc, nature, piece, mode, montant, tva }
      charges: [],        // charges de fonctionnement : { id, libelle, fournisseur, cat, freq, montant, debut, fin }
      suivi: {},          // par année : { vl, reserve, report, vire: [12 montants] }
      lastBackup: null
    };
  }

  /* Complète des données lues (base, localStorage ou sauvegarde) avec les valeurs par défaut. */
  function normalize(d) {
    const def = defaults();
    d.emetteur = Object.assign(def.emetteur, d.emetteur || {});
    d.clients = d.clients || []; d.prestations = d.prestations || []; d.docs = d.docs || [];
    d.sheetQueue = d.sheetQueue || [];
    d.suivi = d.suivi || {};
    d.achats = d.achats || [];
    d.charges = d.charges || [];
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
    else { nav = "tableau-de-bord"; renderDashboard(); }
    $$("#nav a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === "#/" + nav));
    window.scrollTo(0, 0);
  }

  $("#btnNewFacture").addEventListener("click", () => go("#/doc/" + newDoc("facture").id));
  $("#btnNewDevis").addEventListener("click", () => go("#/doc/" + newDoc("devis").id));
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
    actions.push(`<button class="btn" data-act="duplicate">Dupliquer</button>`);
    if (EMBEDDED) {
      actions.push(`<button class="btn" data-act="print">🖨 Imprimer</button>`);
      actions.push(`<button class="btn btn-primary" data-act="pdf">📄 Enregistrer en PDF</button>`);
    } else actions.push(`<button class="btn btn-primary" data-act="print">🖨 Imprimer / PDF</button>`);

    const clientOpts = store.clients.slice().sort((a, b) => a.nom.localeCompare(b.nom))
      .map((c) => `<option value="${c.id}" ${c.id === doc.clientId ? "selected" : ""}>${esc(c.nom)}</option>`).join("");
    const presta = store.prestations.map((p) => `<option value="${p.id}">${esc(p.libelle)}${p.pu ? " — " + euro(p.pu) + "/" + esc(p.unite) : ""}</option>`).join("");

    app.innerHTML = `
      <div class="page-head sticky no-print">
        <a class="btn" href="#/documents">← Documents</a>
        <h2>${esc(docTitle(doc))}</h2> ${badge(doc)}
        <div class="spacer"></div>
        ${actions.join("")}
      </div>
      <div class="wrap">
        <div class="sidebar">
          ${locked ? `<div class="notice">${isD ? "Devis finalisé" : "Document émis"} : son contenu est verrouillé (obligation de numérotation continue). ${isF ? "Pour corriger une facture émise, créez un avoir puis une nouvelle facture." : ""}</div>` : ""}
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
      case "delete":
        if (await ask("Supprimer ce brouillon ?", "Il sera supprimé définitivement.", { ok: "Supprimer", tone: "danger" })) { store.docs = store.docs.filter((d) => d.id !== doc.id); save(true); go("#/documents"); }
        break;
      case "unissue":
        if (await ask("Annuler l'émission de " + doc.numero + " ?", "N'utilisez ceci que si le document n'a pas encore été envoyé au client. Le numéro sera libéré.", { ok: "Annuler l'émission", cancel: "Garder", tone: "warn" })) {
          doc.statut = "brouillon"; doc.numero = ""; delete doc.client; delete doc.emetteur; delete doc.emisLe; save(true); renderEditor(doc);
        }
        break;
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

  /* Mode intégré : DG-Dev Gestion enregistre le PDF (A4, sans en-têtes du navigateur) puis l'ouvre. */
  async function savePdf(doc) {
    const missing = doc.statut === "brouillon" ? [] : fxMissing(doc);
    if (missing.length && !(await ask("Facture électronique incomplète", "Ce PDF ne sera pas une facture électronique Factur-X, car il manque :\n• " + missing.join("\n• "), { ok: "Enregistrer un PDF simple", tone: "warn" }))) return;
    const xml = fxXmlFor(doc);
    rpc("savePdf", { title: printTitle(doc), xml })
      .then((path) => { if (path) toast(xml ? "PDF Factur-X enregistré" : "PDF enregistré"); })
      .catch((e) => notify(pdfError(e)));
  }

  function printDoc(doc) {
    const old = document.title;
    document.title = printTitle(doc);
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
        if (used) { notify("Ce client est utilisé par " + used + " brouillon(s). Supprimez-les ou changez leur client d'abord."); return; }
        if (!(await ask("Supprimer « " + sel.nom + " » ?", "La fiche client sera supprimée. Les documents émis gardent ses coordonnées.", { ok: "Supprimer", tone: "danger" }))) return;
        store.clients = store.clients.filter((c) => c.id !== sel.id); save(true); go("#/clients");
      });
    }
  }

  /* =================== Prestations (catalogue) =================== */
  function renderPrestations() {
    app.innerHTML = `
      <div class="page-head"><h2>Prestations</h2><div class="spacer"></div><button class="btn" id="pSave" title="Les modifications sont aussi enregistrées automatiquement">💾 Enregistrer</button><button class="btn btn-primary" id="pAdd">＋ Prestation</button></div>
      <div class="hint" style="margin:-8px 0 14px">Catalogue réutilisable dans les factures et devis (menu « Ajouter une prestation du catalogue »).</div>
      <div class="panel"><table class="table">
        <thead><tr><th style="width:24%">Libellé</th><th>Détail</th><th style="width:140px">Unité</th><th style="width:120px" class="r">Prix unit. HT</th><th style="width:210px">Catégorie</th><th style="width:160px">Type</th><th style="width:50px"></th></tr></thead>
        <tbody id="pBody">${store.prestations.map((p) => `<tr data-p="${p.id}">
          <td><textarea data-k="libelle" rows="1" class="cell-wrap">${esc(p.libelle)}</textarea></td>
          <td><textarea data-k="detail" rows="1" class="cell-wrap">${esc(p.detail)}</textarea></td>
          <td><select data-k="unite">${unitOptions(p.unite)}</select></td>
          <td><input data-k="pu" class="num" type="number" step="1" value="${esc(p.pu)}"></td>
          <td><select data-k="cat">${listOptions(sheetCats(), lineCat(p))}</select></td>
          <td><select data-k="typ">${listOptions(sheetTypes(), lineTyp(p))}</select></td>
          <td><button class="icon-btn" data-del="${p.id}" title="Supprimer">×</button></td></tr>`).join("") || `<tr><td colspan="7" class="empty">Catalogue vide.</td></tr>`}</tbody>
      </table></div>`;
    growAll($("#pBody"));
    $("#pSave").addEventListener("click", () => saveNow("✓ Prestations enregistrées"));
    $("#pAdd").addEventListener("click", () => { store.prestations.push({ id: uid(), libelle: "Nouvelle prestation", detail: "", unite: "forfait", pu: 0 }); save(true); renderPrestations(); });
    $("#pBody").addEventListener("input", (ev) => {
      const tr = ev.target.closest("[data-p]"); const p = store.prestations.find((x) => x.id === tr.dataset.p);
      const k = ev.target.dataset.k; p[k] = k === "pu" ? num(ev.target.value) : ev.target.value; save();
    });
    $$("[data-del]").forEach((b) => b.addEventListener("click", () => { store.prestations = store.prestations.filter((p) => p.id !== b.dataset.del); save(true); renderPrestations(); }));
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
          <details class="panel fold" data-fold="sauvegarde" ${foldsOpen.has("sauvegarde") ? "open" : ""}><summary class="panel-head">Sauvegarde &amp; archives<span class="spacer"></span><span class="fold-btn"></span></summary><div class="panel-body">
            ${EMBEDDED ? `
            <div class="hint">Clients, devis, factures et avoirs sont enregistrés dans la base de DG-Dev Gestion, avec le suivi du temps. Une copie de cette base est faite <b>automatiquement chaque jour</b> au démarrage (30 dernières gardées) et chaque document émis est <b>archivé en PDF</b>. Par défaut dans <code>Documents\\DG-Dev Gestion</code> ; un nouveau dossier (clé USB, dossier synchronisé OneDrive / Google Drive…) s'applique tout de suite, les fichiers déjà faits restent où ils sont.</div>
            <div class="folder-line"><div><label>Dossier des sauvegardes</label><code id="s_bkDir">…</code></div><button class="btn btn-sm" id="s_bkPick" type="button">Changer…</button><button class="btn btn-sm" id="s_bkDef" type="button">Par défaut</button></div>
            <div class="folder-line"><div><label>Dossier des archives PDF</label><code id="s_arDir">…</code></div><button class="btn btn-sm" id="s_arPick" type="button">Changer…</button><button class="btn btn-sm" id="s_arDef" type="button">Par défaut</button></div>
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
              <div><b>Repartir à zéro</b><div class="hint">Efface les factures, devis, avoirs, achats, charges et le suivi financier (par exemple après vos essais). Vos réglages sont gardés. Une sauvegarde est faite juste avant.</div></div>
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
      const info = () => rpc("backupInfo").then((b) => {
        $("#s_bkInfo").innerHTML = "Dernière sauvegarde de la base : <b>" + (b.last ? frDate(b.last.slice(0, 10)) + " à " + b.last.slice(11, 16) : "aucune") + "</b>";
        $("#s_bkDir").textContent = b.backupDir; $("#s_arDir").textContent = b.archiveDir;
        $("#s_bkDef").disabled = !!b.backupDefault; $("#s_arDef").disabled = !!b.archiveDefault;
      }).catch(() => { $("#s_bkInfo").textContent = ""; });
      info();
      $("#s_bkNow").addEventListener("click", () => { save(true); rpc("backupNow").then(() => { toast("Base sauvegardée"); info(); }).catch((err) => notify("Sauvegarde impossible : " + err.message)); });
      $("#s_bkOpen").addEventListener("click", () => rpc("openFolder", { kind: "backups" }));
      $("#s_arOpen").addEventListener("click", () => rpc("openFolder", { kind: "archives" }));
      const pick = (kind, reset) => rpc(reset ? "resetFolder" : "chooseFolder", { kind }).then((dir) => {
        if (!dir) return;
        toast((kind === "archives" ? "Archives PDF" : "Sauvegardes") + " : " + dir); info();
      }).catch((err) => notify("Dossier impossible à utiliser : " + err.message));
      $("#s_bkPick").addEventListener("click", () => pick("backups"));
      $("#s_arPick").addEventListener("click", () => pick("archives"));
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
    const lines = [plural(n("facture"), "facture"), n("devis") + " devis", plural(n("avoir"), "avoir"), plural(store.achats.length, "achat"), plural(store.charges.length, "charge")];
    const back = openModal("Repartir à zéro", `
      <p style="margin-top:0">Seront effacés : <b>${lines.join(", ")}</b>, ainsi que le suivi financier (virements, réserve, soldes de départ).</p>
      ${emis ? `<div class="notice warn" style="margin-bottom:12px">${plural(emis, "document")} émis seront effacés. À faire seulement s'il s'agit d'essais : une fois votre activité lancée, une facture émise doit être conservée.</div>` : ""}
      <label class="check"><input type="checkbox" id="rzClients" checked> Garder les clients (${store.clients.length})</label>
      <label class="check"><input type="checkbox" id="rzPrest" checked> Garder le catalogue de prestations (${store.prestations.length})</label>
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
      store.docs = []; store.achats = []; store.charges = []; store.suivi = {}; store.sheetQueue = [];
      if (!keepClients) store.clients = [];
      if (!keepPrest) store.prestations = [];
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
        route();
        queued.forEach(billProject);
        queued = [];
      })
      .catch((e) => {
        app.innerHTML = `<div class="notice err">Impossible de lire les données de facturation : ${esc(e.message)}</div>`;
      });
  } else { route(); }
})();
