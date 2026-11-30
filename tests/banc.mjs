/**
 * Banc d'essai local : fait tourner le VRAI code de l'appli (compilé dans dist/ par npm run build)
 * sur un faux classeur en mémoire. Aucune donnée réelle : les familles ci-dessous sont inventées.
 *
 *   npm test                        → compile, puis lance les essais automatiques (tests/essais.mjs)
 *   npm run banc                    → compile, puis serveur http://localhost:8787 (page + faux google.script.run)
 *
 * Ce dossier n'est jamais envoyé à Apps Script : clasp n'envoie que dist/.
 *
 * Sur la page :
 *   /?as=lise                 connecte directement cette personne (jeton signé par le vrai code, voir TELEPHONES)
 *   window.__regler('2026-12-03T16:20')   règle l'horloge (page ET serveur), heure de Paris
 *   window.__horsLigne = true / false     coupe ou rétablit le « réseau » (google.script.run échoue)
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(RACINE, 'dist');

/** Les personnes du banc et leur numéro (la connexion se fait par téléphone). */
export const TELEPHONES = {
  lise: '+33600000001', marc: '+33600000002', thomas: '+33600000003', claire: '+33600000004',
  antoine: '+33600000101', pauline: '+33600000102', ancien: '+33600000103',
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
  getMaxRows() { return Math.max(1000, this.lignes.length); }
  getDataRange() { return new Plage(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  getRange(r, c, nr, nc) {
    if (typeof r === 'string') { const m = r.match(/^([A-Z])(\d+)$/); return new Plage(this, Number(m[2]), m[1].charCodeAt(0) - 64); }
    return new Plage(this, r, c, nr || 1, nc || 1);
  }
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
      ['id', 'prenom', 'nom', 'telephone', 'email', 'actif'],
      ['S001', 'Antoine', 'LEROY', TELEPHONES.antoine, '', VRAI],
      ['S002', 'Pauline', 'ROUX', TELEPHONES.pauline, '', VRAI],
      ['S003', 'Ancien', 'SALARIE', TELEPHONES.ancien, '', FAUX],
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
      ['tarif_matin', 3, ''], ['tarif_soir_court', 6, ''], ['tarif_soir_long', 9, ''],
      ['heure_bascule_soir', '17:15', ''], ['adultes_min_soir', 2, ''], ['recalculer_synthese_peri', false, ''],
    ],
    peri_pointages: [['horodatage', 'date', 'creneau', 'type', 'personne_id', 'arrivee', 'depart', 'statut', 'inscrit', 'par']],
    peri_synthese: [['section', 'mois', 'annee_scolaire', 'personne_id', 'nom', 'famille', 'matins', 'soirs_court', 'soirs_long',
      'montant_eur', 'hors_inscription', 'anomalies', 'heures']],
  };
}

// ---------------------------------------------------------------------------
// Faux services Google + chargement du vrai code
// ---------------------------------------------------------------------------
export function creerServeur() {
  const ss = new Classeur(donneesEssai());
  const proprietes = { CLASSEUR_ID: 'CLASSEUR_TEST', CLE_API_BREVO: 'cleEssai' };
  // URL renvoyée par ScriptApp.getService().getUrl() : /exec (prod) ou /dev (mode dev).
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
  };
}

// ---------------------------------------------------------------------------
// Serveur web : la page + /appel (faux google.script.run)
// ---------------------------------------------------------------------------
const CALE = `<script>
(function () {
  // Horloge de la page alignée sur celle du serveur de test.
  var x = new XMLHttpRequest(); x.open('GET', '/horloge', false); x.send();
  var decalage = Number(x.responseText) || 0;
  var VraieDate = Date;
  function DateReglee() {
    var a = Array.prototype.slice.call(arguments);
    if (!(this instanceof DateReglee)) return new VraieDate(VraieDate.now() + decalage).toString();
    return a.length ? new (Function.prototype.bind.apply(VraieDate, [null].concat(a)))() : new VraieDate(VraieDate.now() + decalage);
  }
  DateReglee.prototype = VraieDate.prototype;
  DateReglee.now = function () { return VraieDate.now() + decalage; };
  DateReglee.parse = VraieDate.parse; DateReglee.UTC = VraieDate.UTC;
  window.Date = DateReglee;
  window.__regler = function (iso) {
    var r = new XMLHttpRequest(); r.open('POST', '/horloge', false); r.send(iso);
    decalage = Number(r.responseText) || 0;
  };
  // Réseau coupé à la demande.
  window.__horsLigne = false;
  Object.defineProperty(navigator, 'onLine', { get: function () { return !window.__horsLigne; } });
  window.__reseau = function (ok) { window.__horsLigne = !ok; window.dispatchEvent(new Event(ok ? 'online' : 'offline')); };
  window.__appels = [];
  // Connexion directe : /?as=lise
  var as = new URLSearchParams(location.search).get('as');
  if (as) {
    var j = new XMLHttpRequest(); j.open('GET', '/jeton?qui=' + encodeURIComponent(as), false); j.send();
    localStorage.setItem('petons.jeton', j.responseText);
    history.replaceState(null, '', '/');
  }
  function executeur(ok, ko) {
    return new Proxy({}, { get: function (_, nom) {
      if (nom === 'withSuccessHandler') return function (f) { return executeur(f, ko); };
      if (nom === 'withFailureHandler') return function (f) { return executeur(ok, f); };
      return function () {
        var args = Array.prototype.slice.call(arguments);
        window.__appels.push(nom);
        setTimeout(function () {
          if (window.__horsLigne) { (ko || function () {})(new Error('NetworkError: Connection failure due to HTTP 0')); return; }
          fetch('/appel', { method: 'POST', body: JSON.stringify({ fonction: nom, args: args }) })
            .then(function (r) { return r.json(); })
            .then(function (r) { if (r.ok) (ok || function () {})(r.valeur); else (ko || function () {})(new Error(r.message)); })
            .catch(function (e) { (ko || function () {})(e); });
        }, Number(localStorage.getItem('banc.latence') || 250));
      };
    } });
  }
  window.google = { script: { get run() { return executeur(null, null); } } };
})();
</script>`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || process.env.PORT || 8787);
  reglerHorloge(`${JOUR_ESSAI}T16:20`);
  let banc = creerServeur();
  const corps = (req) => new Promise((ok) => { let t = ''; req.on('data', (c) => { t += c; }); req.on('end', () => ok(t)); });
  http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname === '/') {
        const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
          // doGet ajoute la balise viewport (Code.ts) : on fait pareil.
          .replace('<head>', '<head>\n<meta name="viewport" content="width=device-width, initial-scale=1">')
          .replace('<script>', CALE + '\n<script>');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
      } else if (url.pathname === '/horloge') {
        if (req.method === 'POST') reglerHorloge(await corps(req));
        res.end(String(decalage));
      } else if (url.pathname === '/jeton') {
        res.end(banc.jeton(url.searchParams.get('qui')));
      } else if (url.pathname === '/remise-a-zero') {
        banc = creerServeur();
        res.end('ok');
      } else if (url.pathname === '/onglet') {
        const f = banc.ss.getSheetByName(url.searchParams.get('nom'));
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(f ? f.objets() : null));
      } else if (url.pathname === '/appel') {
        const { fonction, args } = JSON.parse(await corps(req));
        let r;
        try { r = { ok: true, valeur: banc.appeler(fonction, args) }; }
        catch (e) { r = { ok: false, message: e.message }; }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(r));
      } else res.writeHead(404).end();
    } catch (e) { res.writeHead(500).end(String(e.stack)); }
  }).listen(port, () => console.log(`Banc d'essai : http://localhost:${port}/?as=antoine`));
}
