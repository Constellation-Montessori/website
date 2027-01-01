/**
 * Banc d'essai local : fait tourner le VRAI code de l'appli (compilé dans dist/ par npm run build)
 * sur un faux classeur en mémoire. Aucune donnée réelle : les familles ci-dessous sont inventées.
 *
 *   npm test                        → compile, puis lance les essais automatiques (tests/essais.mjs)
 *   npm run banc                    → compile, puis un faux Apps Script sur http://localhost:8787/exec
 *
 * Ce dossier n'est jamais envoyé à Apps Script : clasp n'envoie que dist/.
 *
 * La page de l'Espace parents est sur le site de l'école (racine du dépôt, page /espace-parents).
 * Pour l'essayer sur ce faux classeur, dans le .env du site :
 *   ESPACE_PARENTS_URL_SCRIPT=http://localhost:8787/exec
 *   ESPACE_PARENTS_CLE=cle-banc-dev          (mode dev : aucun SMS, le code 000000 connecte)
 * puis « bun run dev » dans le site, et se connecter avec un numéro de TELEPHONES ci-dessous (06 00 00 01 01 = Antoine).
 *
 * Adresses du banc :
 *   POST /exec            le vrai doPost (corps { cle, fonction, args }), comme Apps Script
 *   POST /horloge         règle l'horloge du serveur (corps « 2026-12-03T16:20 », heure de Paris)
 *   GET  /onglet?nom=…    contenu d'un onglet du faux classeur
 *   GET  /remise-a-zero   repart du classeur d'essai
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(RACINE, 'dist');

/** Clés du site sur le banc (propriétés CLE_SITE et CLE_SITE_DEV). */
export const CLE_BANC = 'cle-banc';
export const CLE_BANC_DEV = 'cle-banc-dev';

/** Les personnes du banc et leur numéro (la connexion se fait par téléphone). */
export const TELEPHONES = {
  lise: '+33600000001', marc: '+33600000002', thomas: '+33600000003', claire: '+33600000004',
  antoine: '+33600000101', pauline: '+33600000102', ancien: '+33600000103', ines: '+33600000104',
};
const TZ = 'Europe/Paris';

// ---------------------------------------------------------------------------
// Horloge réglable
// ---------------------------------------------------------------------------
let decalage = 0; // millisecondes ajoutées à l'heure réelle
/** « 2026-12-03T16:20 » (heure de Paris) → millisecondes. */
export function versInstant(isoParis) {
  const [d, h = '12:00'] = isoParis.split('T');
  // Décalage de Paris à cette date (+1 h l'hiver, +2 h l'été).
  const brut = Date.parse(`${d}T${h}:00Z`);
  const affiche = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(brut));
  const [hh, mm] = affiche.split(':').map(Number);
  let ecart = (hh * 60 + mm) - (Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5)));
  if (ecart > 720) ecart -= 1440;
  if (ecart < -720) ecart += 1440;
  return brut - ecart * 60000;
}
export function reglerHorloge(isoParis) { decalage = versInstant(isoParis) - Date.now(); }
/** L'heure du banc (millisecondes). */
export const maintenant = () => Date.now() + decalage;
const VraieDate = Date;
class DateReglee extends VraieDate {
  constructor(...a) { if (a.length) super(...a); else super(VraieDate.now() + decalage); }
  static now() { return VraieDate.now() + decalage; }
}

// ---------------------------------------------------------------------------
// Faux classeur
// ---------------------------------------------------------------------------
const parties = (d, opts) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', ...opts })
  .formatToParts(d).map((p) => [p.type, p.value]));
function formater(d, tz, motif) {
  const p = parties(d, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return motif.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day)
    .replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
}
function affiche(v) {
  if (v instanceof VraieDate) return formater(v, TZ, 'dd/MM/yyyy HH:mm:ss');
  if (v === true) return 'TRUE';
  if (v === false) return 'FALSE';
  if (v === null || v === undefined) return '';
  return String(v);
}
class Plage {
  constructor(f, r, c, nr = 1, nc = 1) { Object.assign(this, { f, r, c, nr, nc }); }
  getDisplayValues() {
    const res = [];
    for (let i = 0; i < this.nr; i++) {
      const l = [];
      for (let j = 0; j < this.nc; j++) l.push(affiche((this.f.lignes[this.r - 1 + i] || [])[this.c - 1 + j]));
      res.push(l);
    }
    return res;
  }
  getDisplayValue() { return this.getDisplayValues()[0][0]; }
  getValues() {
    const res = [];
    for (let i = 0; i < this.nr; i++) {
      const l = [];
      for (let j = 0; j < this.nc; j++) { const x = (this.f.lignes[this.r - 1 + i] || [])[this.c - 1 + j]; l.push(x === undefined ? '' : x); }
      res.push(l);
    }
    return res;
  }
  setValues(v) { v.forEach((l, i) => l.forEach((x, j) => this.f.poser(this.r + i, this.c + j, x))); return this; }
  setValue(x) { this.f.poser(this.r, this.c, x); return this; }
  setFormula(x) { this.f.poser(this.r, this.c, x); return this; }
  clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) if (this.f.lignes[this.r - 1 + i]) this.f.lignes[this.r - 1 + i][this.c - 1 + j] = ''; this.f.nettoyer(); return this; }
  setNumberFormat() { return this; }
  setDataValidation() { return this; }
  setFontWeight() { return this; }
  setNote() { return this; }
  getRow() { return this.r; }
  getColumn() { return this.c; }
  getSheet() { return this.f; }
  createFilter() { return { setColumnFilterCriteria() {} }; }
}
class Feuille {
  constructor(nom, lignes = []) { this.nom = nom; this.lignes = lignes.map((l) => l.slice()); }
  getName() { return this.nom; }
  setName(n) { this.nom = n; return this; }
  poser(r, c, x) { while (this.lignes.length < r) this.lignes.push([]); const l = this.lignes[r - 1]; while (l.length < c) l.push(''); l[c - 1] = x; }
  nettoyer() { while (this.lignes.length && !this.lignes[this.lignes.length - 1].some((x) => affiche(x) !== '')) this.lignes.pop(); }
  getLastRow() { this.nettoyer(); return this.lignes.length; }
  getLastColumn() { return Math.max(0, ...this.lignes.map((l) => { let n = l.length; while (n && affiche(l[n - 1]) === '') n--; return n; })); }
  getMaxRows() { return this.max || 1000; }
  insertRowsAfter(_, n) { this.max = this.getMaxRows() + n; return this; }
  getDataRange() { return new Plage(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  getRange(r, c, nr, nc) {
    if (typeof r === 'string') { const m = r.match(/^([A-Z])(\d+)$/); return new Plage(this, Number(m[2]), m[1].charCodeAt(0) - 64); }
    if (r > this.getMaxRows()) throw new Error('Plage hors de l’onglet.'); // par prudence : départ après la dernière ligne
    return new Plage(this, r, c, nr || 1, nc || 1);
  }
  deleteRow(r) { this.lignes.splice(r - 1, 1); return this; }
  setFrozenRows() { return this; }
  hideSheet() { this.masque = true; return this; }
  protect() { const p = { setDescription: () => p, setWarningOnly: () => p }; return p; }
  getFilter() { return null; }
  /** Les lignes sous forme d'objets (pour les essais). */
  objets() {
    const [ent, ...rest] = this.getDataRange().getDisplayValues();
    return rest.map((l) => Object.fromEntries(ent.map((e, i) => [e, l[i]])));
  }
}
class Classeur {
  constructor(onglets) { this.feuilles = Object.entries(onglets).map(([n, l]) => new Feuille(n, l)); }
  getSheetByName(n) { return this.feuilles.find((f) => f.nom === n) || null; }
  insertSheet(n) { const f = new Feuille(n); this.feuilles.push(f); return f; }
  getSheets() { return this.feuilles; }
  getId() { return 'CLASSEUR_TEST'; }
  getUrl() { return 'https://exemple/classeur'; }
  getName() { return 'Classeur de test'; }
}

// ---------------------------------------------------------------------------
// Données d'essai
// ---------------------------------------------------------------------------
export const JOUR_ESSAI = '2026-12-03'; // un jeudi
export function donneesEssai() {
  const VRAI = true, FAUX = false;
  return {
    parents: [
      ['id', 'famille', 'prenom', 'nom', 'email', 'telephone', 'actif', 'benevole_valide', 'missions_souhaitees', 'disponibilites', 'competences', 'frequence', 'remarques', 'encadrant_peri'],
      ['P001', 'MAROT', 'Lise', 'Lise MAROT', 'lise@test.fr', TELEPHONES.lise, VRAI, VRAI, '', '', '', '', '', VRAI],
      ['P002', 'DURAND', 'Marc', 'Marc DURAND', 'marc@test.fr', TELEPHONES.marc, VRAI, FAUX, '', '', '', '', '', FAUX],
      ['P003', 'PETIT', 'Thomas', 'Thomas PETIT', 'thomas@test.fr', TELEPHONES.thomas, VRAI, VRAI, '', '', '', '', '', VRAI],
      ['P004', 'BUREAU', 'Claire', 'Claire BUREAU', 'claire@test.fr', TELEPHONES.claire, VRAI, VRAI, '', '', '', '', '', FAUX],
    ],
    salaries: [
      ['id', 'prenom', 'nom', 'telephone', 'email', 'actif', 'statut'],
      ['S001', 'Antoine', 'LEROY', TELEPHONES.antoine, '', VRAI, ''],
      ['S002', 'Pauline', 'ROUX', TELEPHONES.pauline, '', VRAI, ''],
      ['S003', 'Ancien', 'SALARIE', TELEPHONES.ancien, '', FAUX, ''],
      ['S004', 'Inès', 'STAGE', TELEPHONES.ines, '', VRAI, 'Stagiaire'],
    ],
    enfants: [
      ['id', 'prenom', 'nom', 'ambiance', 'parents', 'actif'],
      ['E01', 'Léo', 'MAROT', 'Primaire', 'P001', VRAI],
      ['E02', 'Mia', 'DURAND', 'Maternelle', 'P002', VRAI],
      ['E03', 'Noé', 'PETIT', 'Primaire', 'P003', VRAI],
      ['E04', 'Zoé', 'DURAND', 'Maternelle', 'P002', VRAI],
      ['E05', 'Jules', 'BERNARD', 'Primaire', 'P002', VRAI],
      ['E06', 'Inès', 'MARTIN', 'Primaire', 'P001 ; P003', VRAI],
      ['E07', 'Paul', 'ANCIEN', 'Primaire', 'P002', FAUX],
      // Une classe plus réaliste : de quoi faire défiler la liste « + Enfant non inscrit ».
      ...['Adam', 'Alice', 'Arthur', 'Chloé', 'Emma', 'Gabriel', 'Hugo', 'Jade', 'Louise', 'Nina', 'Raphaël', 'Rose']
        .map((p, i) => [`E${20 + i}`, p, ['LEFEBVRE', 'GARCIA', 'ROUSSEL', 'FONTAINE'][i % 4], i % 2 ? 'Maternelle' : 'Primaire', 'P002', VRAI]),
    ],
    missions: [
      ['date', 'type', 'mission', 'debut', 'fin', 'lieu', 'benevoles_necessaires', 'benevole_1', 'benevole_2', 'benevole_3', 'benevole_4', 'remarques'],
      // Quelques missions inventées, pour voir la liste et la vue semaine des missions.
      // Bénévoles du périscolaire : inscrits aux missions « Périscolaire » (peri_encadrement ne liste que les salariés).
      ['jeu. 03/12/2026', 'Périscolaire', 'Permanence du soir', '16:15', '17:15', 'École', 1, 'Lise MAROT', '', '', '', ''],
      ['jeu. 03/12/2026', 'Périscolaire', 'Permanence du soir', '17:15', '18:15', 'École', 1, 'Lise MAROT', '', '', '', ''],
      ['ven. 04/12/2026', 'Périscolaire', 'Permanence du soir', '16:15', '17:15', 'École', 1, 'Thomas PETIT', '', '', '', ''],
      ['ven. 04/12/2026', 'Périscolaire', 'Permanence du soir', '17:15', '18:15', 'École', 1, '', '', '', '', ''],
      ['ven. 04/12/2026', 'Ménage', 'Ménage de la classe', '18:30', '20:00', 'École', 2, '', '', '', '', ''],
      ['mar. 08/12/2026', 'Entretien', 'Jardin', '09:00', '11:00', 'Jardin', 3, 'Claire BUREAU', '', '', '', ''],
    ],
    peri_creneaux: [
      ['code', 'libelle', 'debut', 'fin', 'jours'],
      ['matin', 'Matin', '08:15', '08:45', 'lundi, mardi, jeudi, vendredi'],
      ['soir1', 'Soir 1', '16:15', '17:15', 'lundi, mardi, jeudi, vendredi'],
      ['soir2', 'Soir 2', '17:15', '18:15', 'lundi, mardi, jeudi, vendredi'],
    ],
    peri_inscriptions: [
      ['horodatage', 'date', 'creneau', 'enfant_id', 'statut', 'par'],
      ...[['matin', 'E01'], ['matin', 'E02'], ['soir1', 'E01'], ['soir1', 'E03'], ['soir2', 'E02'], ['soir2', 'E05'], ['soir1', 'E06']]
        .map(([c, e]) => [new VraieDate('2026-11-20T10:00:00Z'), JOUR_ESSAI, c, e, 'present', 'P001 Lise MAROT']),
      // Inès s'est désinscrite ensuite : la dernière ligne gagne.
      [new VraieDate('2026-11-21T10:00:00Z'), JOUR_ESSAI, 'soir1', 'E06', 'absent', 'P001 Lise MAROT'],
      // Le lendemain (vendredi)
      [new VraieDate('2026-11-20T10:00:00Z'), '2026-12-04', 'soir1', 'E01', 'present', 'P001 Lise MAROT'],
    ],
    fermetures: [['debut', 'fin', 'motif']],
    journal: [['horodatage', 'action', 'parent', 'date_mission', 'debut', 'mission', 'ligne']],
    heures: [['nom', 'famille', 'heures_missions', 'heures_periscolaire', 'total_benevole', 'total_famille', 'engagement_famille', 'reste_a_faire_famille']],
    peri_encadrement: [
      ['jour', 'creneau', 'horaires', 'adultes_necessaires', 'adulte_1', 'adulte_2', 'adulte_3', 'duree_h'],
      ['Jeudi', 'Matin', '8h15-8h45', 1, 'Pauline', '', '', 0.5],
      ['Jeudi', 'Soir', '16h15-18h15', 2, 'Antoine', 'Bob INCONNU', '', 2],
      ['Vendredi', 'Soir', '16h15-18h15', 2, 'Antoine', '', '', 2],
    ],
    parametres: [
      ['parametre', 'valeur', 'remarque'],
      ['engagement_famille_h', 20, ''],
      ['semaines_periscolaire', 36, ''],
      ['url_recensement_periscolaire', '', ''],
      ['admins', 'claire@test.fr, direction@test.fr', ''],
      ['referents', '06 00 00 00 02', ''], // Marc : crée et modifie les missions
      ['tarif_matin', 3, ''], ['tarif_soir_court', 6, ''], ['tarif_soir_long', 9, ''],
      ['heure_bascule_soir', '17:15', ''], ['adultes_min_soir', 2, ''], ['recalculer_synthese_peri', false, ''],
    ],
    peri_pointages: [['horodatage', 'date', 'creneau', 'type', 'personne_id', 'arrivee', 'depart', 'statut', 'inscrit', 'par']],
    peri_synthese: [['section', 'mois', 'annee_scolaire', 'personne_id', 'nom', 'famille', 'matins', 'soirs_court', 'soirs_long',
      'montant_eur', 'hors_inscription', 'anomalies', 'heures']],

    // Gouvernance : 2 pôles (Opérations sans coordinateur), 3 cercles, des membres, une demande en attente de Marc.
    poles: [
      ['code', 'nom', 'mission', 'fonction', 'coordinateur', 'adjoint'],
      ['pedagogie', 'Pédagogie & Vie de l’école', 'Le projet éducatif.', 'Secrétaire', 'P004', ''],
      ['operations', 'Opérations', 'Le fonctionnement de l’école.', 'Trésorier', '', ''],
    ],
    cercles: [
      ['code', 'pole', 'nom', 'mission', 'responsabilites', 'limites', 'slack'],
      ['evenements', 'pedagogie', 'Événements', 'Créer du lien.', '● Organiser les fêtes\nGérer la logistique', 'Recettes au trésorier.', 'https://slack.test/evenements'],
      ['temps_accueil', 'pedagogie', 'Temps d’accueil', 'Les plannings.', '', '', 'pas-un-lien'],
      ['finances', 'operations', 'Finances', 'La trésorerie.', '', '', ''],
    ],
    cercle_membres: [
      ['cercle', 'parent', 'role'],
      ['evenements', 'P001', 'membre'],
      ['evenements', 'P003', 'referent'],
      ['finances', 'l’équipe éducative', ''],
    ],
    demandes_cercles: [
      ['horodatage', 'cercle', 'parent', 'statut', 'par'],
      [new VraieDate('2026-11-20T10:00:00Z'), 'finances', 'P002 Marc DURAND', 'en_attente', ''],
    ],
  };
}

// ---------------------------------------------------------------------------
// Faux services Google + chargement du vrai code
// ---------------------------------------------------------------------------
export function creerServeur() {
  const ss = new Classeur(donneesEssai());
  // CLE_SITE / CLE_SITE_DEV : clés du site (doPost, Code.ts). Elles ne servent qu'au banc.
  const proprietes = { CLASSEUR_ID: 'CLASSEUR_TEST', CLE_API_BREVO: 'cleEssai', CLE_SITE: CLE_BANC, CLE_SITE_DEV: CLE_BANC_DEV };
  // URL renvoyée par ScriptApp.getService().getUrl() (le code ne s'en sert plus : un essai vérifie que /dev n'a aucun effet).
  const service = { url: 'https://script.google.com/macros/s/TEST/exec' };
  const cache = new Map();
  const slack = [];   // messages Slack « envoyés » (faux webhook)
  const sms = [];     // SMS « envoyés » (fausse API Brevo)
  const octets = (x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x.map ? x.map((b) => b & 255) : x));
  const versSignes = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
  const ctx = {
    console, Date: DateReglee, JSON, Math, Number, String, Object, Array, Set, Map, Error, RegExp, isNaN, parseInt,
    SpreadsheetApp: {
      openById: () => ss, flush() {}, create: () => ss,
      newDataValidation: () => { const v = { requireCheckbox: () => v, requireValueInRange: () => v, setAllowInvalid: () => v, build: () => ({}) }; return v; },
      newFilterCriteria: () => { const v = { whenFormulaSatisfied: () => v, build: () => ({}) }; return v; },
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => proprietes[k] || null, setProperty: (k, v) => { proprietes[k] = v; } }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => (cache.has(k) ? cache.get(k) : null), put: (k, v) => cache.set(k, v), remove: (k) => cache.delete(k),
      removeAll: (ks) => ks.forEach((k) => cache.delete(k)),
    }) },
    HtmlService: {
      createHtmlOutput: (html) => { const page = { contenu: html, setTitle: () => page, addMetaTag: () => page }; return page; },
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (texte) => { const sortie = { getContent: () => texte, setMimeType: () => sortie }; return sortie; },
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Session: { getActiveUser: () => ({ getEmail: () => 'proprio@test.fr' }), getEffectiveUser: () => ({ getEmail: () => 'proprio@test.fr' }) },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: () => { const t = new Proxy({}, { get: () => () => t }); return t; },
      getService: () => ({ getUrl: () => service.url }) },
    UrlFetchApp: { fetch: (url, o) => {
      if (/brevo/.test(url)) {
        sms.push(JSON.parse(o.payload));
        return { getResponseCode: () => 201, getContentText: () => '{}' };
      }
      slack.push({ url, ...JSON.parse(o.payload) });
      return { getResponseCode: () => (slack.panne ? 500 : 200), getContentText: () => (slack.panne ? 'panne' : 'ok') };
    } },
    Utilities: {
      Charset: { UTF_8: 'utf8' }, DigestAlgorithm: { SHA_256: 'sha256' },
      formatDate: (d, tz, motif) => formater(d, tz, motif),
      parseDate: (t) => new VraieDate(versInstant(t.replace(' ', 'T'))),
      getUuid: () => crypto.randomUUID(),
      base64EncodeWebSafe: (x) => octets(x).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64DecodeWebSafe: (t) => versSignes(Buffer.from(t.replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      newBlob: (b) => ({ getDataAsString: () => octets(b).toString('utf8') }),
      computeHmacSha256Signature: (t, k) => versSignes(crypto.createHmac('sha256', k).update(t, 'utf8').digest()),
      computeDigest: (a, t) => versSignes(crypto.createHash('sha256').update(t, 'utf8').digest()),
    },
  };
  vm.createContext(ctx);
  if (!fs.existsSync(DIST)) throw new Error('Pas de dossier dist/ : lancez d’abord npm run build (ou npm test).');
  for (const f of fs.readdirSync(DIST).filter((x) => x.endsWith('.js')).sort()) {
    vm.runInContext(fs.readFileSync(path.join(DIST, f), 'utf8'), ctx, { filename: f });
  }
  return {
    ss, ctx, cache, slack, sms, proprietes, service,
    /** Jeton de connexion d'une personne du banc (« lise », « antoine »…) ou d'un numéro. */
    jeton: (qui) => ctx.signerJeton_(TELEPHONES[qui] || qui),
    appeler: (fonction, args) => {
      if (typeof ctx[fonction] !== 'function' || /_$/.test(fonction)) throw new Error(`Fonction inconnue : ${fonction}`);
      // Comme Apps Script : chaque appel repart d'une exécution neuve (classeur rouvert).
      vm.runInContext('classeurOuvert_ = null;', ctx);
      return JSON.parse(JSON.stringify(ctx[fonction](...args) ?? null));
    },
    /** Appel par le site, comme en vrai : doPost avec un corps JSON { cle, fonction, args }. */
    poster: (corps) => {
      vm.runInContext('classeurOuvert_ = null;', ctx);
      const texte = typeof corps === 'string' ? corps : JSON.stringify(corps);
      return JSON.parse(ctx.doPost({ postData: { contents: texte } }).getContent());
    },
    /** Une fonction de la page, appelée comme le fait le moteur du site (fonctionsSite_, requeteDev_). */
    site: (fonction, args, dev = false) => {
      vm.runInContext(`classeurOuvert_ = null; requeteDev_ = ${dev ? 'true' : 'false'};`, ctx);
      const f = ctx.fonctionsSite_()[fonction];
      if (typeof f !== 'function') return { ok: false, erreur: 'Fonction inconnue.' };
      try {
        const r = f(...args);
        return { ok: true, resultat: r === undefined ? null : JSON.parse(JSON.stringify(r)) };
      } catch (e) {
        return { ok: false, erreur: String(e?.message || e) };
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Serveur web : un faux Apps Script (/exec) pour le site de l'école en local
// ---------------------------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || process.env.PORT || 8787);
  reglerHorloge(`${JOUR_ESSAI}T16:20`);
  let banc = creerServeur();
  const corps = (req) => new Promise((ok) => { let t = ''; req.on('data', (c) => { t += c; }); req.on('end', () => ok(t)); });
  http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname === '/exec' && req.method === 'POST') {
        // Latence d'Apps Script, à peu près (réglable : BANC_LATENCE=0 npm run banc).
        await new Promise((ok) => setTimeout(ok, Number(process.env.BANC_LATENCE ?? 250)));
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(banc.poster(await corps(req))));
      } else if (url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
          .end(`Banc d'essai : faux Apps Script sur POST /exec (clé ${CLE_BANC_DEV}). Voir tests/banc.mjs.`);
      } else if (url.pathname === '/horloge') {
        if (req.method === 'POST') reglerHorloge(await corps(req));
        res.end(String(decalage));
      } else if (url.pathname === '/remise-a-zero') {
        banc = creerServeur();
        res.end('ok');
      } else if (url.pathname === '/onglet') {
        const f = banc.ss.getSheetByName(url.searchParams.get('nom'));
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(f ? f.objets() : null));
      } else res.writeHead(404).end();
    } catch (e) { res.writeHead(500).end(String(e.stack)); }
  }).listen(port, () => console.log(`Banc d'essai : faux Apps Script sur http://localhost:${port}/exec (clé ${CLE_BANC_DEV})`));
}
