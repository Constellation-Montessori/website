// Moteur du modèle hybride : fait tourner le VRAI code de l'appli Apps Script (apps-script/dist, compilé)
// sur un faux classeur rempli depuis le cache Redis. Voir docs/espace-parents.md.
//
// Une seule version des règles (midi, places, mission commencée, pointage…) : celle d'Apps Script.
// Le moteur fournit à ce code les services Google dont il a besoin (SpreadsheetApp, Utilities…), note chaque
// écriture dans le faux classeur, et la rend sous deux formes :
//  - changements : les lignes à mettre à jour dans Redis ;
//  - mutations : ce qu'Apps Script devra recopier dans le vrai classeur (appliquerOperations, Synchro.ts).
import crypto from 'node:crypto';
import vm from 'node:vm';

/** Version du format échangé avec Apps Script (PROTOCOLE_SYNCHRO, apps-script/src/Synchro.ts). */
export const PROTOCOLE = 1;
const TZ = 'Europe/Paris';

/** Une ligne d'onglet : textes affichés, et valeurs brutes utiles (cases à cocher, nombres) par position. */
export interface LigneStockee { d: string[]; b?: Record<number, boolean | number> }
/** Onglet : numéro de ligne (1 = en-têtes) → ligne. */
export type Onglet = Record<number, LigneStockee>;

export interface Meta {
  protocole: number;
  /** Dernière opération du site déjà recopiée dans le classeur au moment de l'instantané (DERNIERE_OP). */
  seq: number;
  genere: string;
  /** GENERATION_JETONS : la changer (deconnecterTout) déconnecte tout le monde. */
  generation: string;
  classeur: string;
  /** Premier jour gardé dans les onglets qui grossissent (inscriptions, pointages, missions). */
  fenetre: { debut: string };
  /** SHA-256 (hex) de CLE_SITE_DEV : reconnaît le mode dev de la connexion. */
  empreinteCleDev?: string;
  /** EXPEDITEUR_SMS d'Apps Script. */
  expediteurSms?: string;
  /** SHA-256 (hex) de SECRET_JETON : doit être celui d'ESPACE_PARENTS_SECRET_JETON (hybride.ts, copieUtilisable). */
  empreinteSecretJeton?: string;
  /** Empreinte du code compilé d'Apps Script (dist/Version.js, outils/version.mjs) : comparée à celle du site. */
  versionCode?: string;
}

export interface Etat { meta: Meta; onglets: Record<string, Onglet> }

/** Instantané envoyé par Apps Script (exporterEtat). */
export interface EtatSynchro extends Meta { onglets: Record<string, [number, string[], Record<number, boolean | number>?][]> }

export type Mutation =
  | { type: 'ajout'; onglet: string; lignes: Record<string, unknown>[] }
  | { type: 'case'; onglet: string; ligne: number; colonne: string; avant: string; apres: unknown; controle: Record<string, string> };

export interface Changement { onglet: string; ligne: number; valeur: LigneStockee }

/** Ce que le code a fait de son cache (CacheService) : à reporter dans Redis. */
export interface SuiviCache { poses: Record<string, { valeur: string; secondes: number }>; retirees: string[] }
/** Appel réseau demandé par le code (UrlFetchApp) : fait par le site après coup (SMS de connexion). */
export interface RequeteReseau { url: string; options: { method?: string; contentType?: string; headers?: Record<string, string>; payload?: string } }

export interface Execution {
  reponse: { ok: true; resultat: unknown } | { ok: false; erreur: string };
  changements: Changement[];
  mutations: Mutation[];
  cache: SuiviCache;
  requetes: RequeteReseau[];
  /** Numéro du jeton (premier argument), si demandé (avecTelephone) et si le jeton est valable. */
  telephone?: string | null;
}

export const depuisSynchro = (s: EtatSynchro): Etat => {
  const { onglets, ...meta } = s;
  const res: Record<string, Onglet> = {};
  for (const [nom, lignes] of Object.entries(onglets)) {
    const o: Onglet = {};
    for (const [n, d, b] of lignes) o[n] = b && Object.keys(b).length ? { d, b } : { d };
    res[nom] = o;
  }
  return { meta, onglets: res };
};

// ---------------------------------------------------------------------------
// Dates et textes, comme Google
// ---------------------------------------------------------------------------
const parties = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
}).formatToParts(d).map((p) => [p.type, p.value]));

/** Utilities.formatDate, pour les motifs utilisés par l'appli (yyyy, MM, dd, HH, mm, ss, et E/EEE jamais utilisés). */
export const formaterDate = (d: Date, motif: string): string => {
  const p = parties(d);
  return motif.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day)
    .replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
};

/** « 2026-12-03 16:20:00 » (heure de Paris) → instant. */
const instantParis = (texte: string): number => {
  const [d, h = '12:00:00'] = texte.trim().split(/[ T]/);
  const hh = h.length === 5 ? `${h}:00` : h;
  const brut = Date.parse(`${d}T${hh}Z`);
  const p = parties(new Date(brut));
  let ecart = (Number(p.hour) * 60 + Number(p.minute)) - (Number(hh.slice(0, 2)) * 60 + Number(hh.slice(3, 5)));
  if (ecart > 720) ecart -= 1440;
  if (ecart < -720) ecart += 1440;
  return brut - ecart * 60000;
};

/** Texte affiché par Sheets pour une valeur écrite par l'appli. */
export const affiche = (v: unknown): string => {
  if (v instanceof Date) return formaterDate(v, 'dd/MM/yyyy HH:mm:ss');
  if (v === true) return 'TRUE';
  if (v === false) return 'FALSE';
  if (v === null || v === undefined) return '';
  return String(v);
};

/** En-tête → clé, comme cleColonne_ (Classeur.ts). */
export const cleColonne = (texte: string): string =>
  String(texte || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/[\s-]+/g, '_');

/** Valeur envoyée à Apps Script : les dates voyagent en { $date } (valeurSynchro_, Synchro.ts). */
const versEnvoi = (v: unknown): unknown => (v instanceof Date ? { $date: v.toISOString() } : v);
const depuisEnvoi = (v: unknown): unknown =>
  (v && typeof v === 'object' && typeof (v as { $date?: unknown }).$date === 'string' ? new Date((v as { $date: string }).$date) : v);

const CASE_BENEVOLE = /^benevole_\d+$/;

// ---------------------------------------------------------------------------
// Faux classeur : lit l'état, note les écritures
// ---------------------------------------------------------------------------
class FauxOnglet {
  /** affichage et valeurs brutes, lignes et colonnes à partir de 0 */
  affiches: string[][] = [];
  bruts: unknown[][] = [];
  readonly derniereInitiale: number;
  /** cellules modifiées : « ligne,colonne » (à partir de 1) → texte affiché avant */
  readonly modifiees = new Map<string, string>();
  max = 1000;

  constructor(readonly nom: string, onglet: Onglet) {
    for (const [n, l] of Object.entries(onglet)) {
      const i = Number(n) - 1;
      this.affiches[i] = l.d.slice();
      this.bruts[i] = l.d.map((x, j) => (l.b && l.b[j] !== undefined ? l.b[j] : x));
    }
    this.derniereInitiale = this.getLastRow();
    this.max = Math.max(1000, this.derniereInitiale);
  }

  getName() { return this.nom; }
  getLastRow() {
    for (let i = this.affiches.length - 1; i >= 0; i--) if ((this.affiches[i] || []).some((x) => x !== '')) return i + 1;
    return 0;
  }
  getLastColumn() {
    let n = 0;
    for (const l of this.affiches) if (l) { let k = l.length; while (k && l[k - 1] === '') k--; n = Math.max(n, k); }
    return n;
  }
  getMaxRows() { return this.max; }
  insertRowsAfter(_: number, n: number) { this.max += n; return this; }
  getDataRange() { return new FaussePlage(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  getRange(r: number, c: number, nr = 1, nc = 1) { return new FaussePlage(this, r, c, nr, nc); }

  poser(r: number, c: number, x: unknown) {
    const cle = `${r},${c}`;
    if (!this.modifiees.has(cle)) this.modifiees.set(cle, (this.affiches[r - 1] || [])[c - 1] ?? '');
    for (const t of [this.affiches, this.bruts]) {
      if (!t[r - 1]) t[r - 1] = [];
      while (t[r - 1].length < c) t[r - 1].push('');
    }
    this.bruts[r - 1][c - 1] = x;
    this.affiches[r - 1][c - 1] = affiche(x);
  }

  ligneStockee(r: number): LigneStockee {
    const d = (this.affiches[r - 1] || []).map((x) => x ?? '');
    const b: Record<number, boolean | number> = {};
    (this.bruts[r - 1] || []).forEach((x, j) => { if (typeof x === 'boolean' || typeof x === 'number') b[j] = x; });
    return Object.keys(b).length ? { d, b } : { d };
  }
}

class FaussePlage {
  constructor(private f: FauxOnglet, private r: number, private c: number, private nr: number, private nc: number) {}
  private lire<T>(t: T[][], vide: T): T[][] {
    const res: T[][] = [];
    for (let i = 0; i < this.nr; i++) {
      const l: T[] = [];
      for (let j = 0; j < this.nc; j++) { const x = (t[this.r - 1 + i] || [])[this.c - 1 + j]; l.push(x === undefined ? vide : x); }
      res.push(l);
    }
    return res;
  }
  getDisplayValues() { return this.lire(this.f.affiches, ''); }
  getDisplayValue() { return this.getDisplayValues()[0][0]; }
  getValues() { return this.lire(this.f.bruts, '' as unknown); }
  getValue() { return this.getValues()[0][0]; }
  setValues(v: unknown[][]) { v.forEach((l, i) => l.forEach((x, j) => this.f.poser(this.r + i, this.c + j, x))); return this; }
  setValue(x: unknown) { this.f.poser(this.r, this.c, x); return this; }
  getRow() { return this.r; }
  getColumn() { return this.c; }
}

class FauxClasseur {
  readonly onglets: FauxOnglet[];
  constructor(etat: Etat) { this.onglets = Object.entries(etat.onglets).map(([n, o]) => new FauxOnglet(n, o)); }
  getSheetByName(n: string) { return this.onglets.find((o) => o.nom === n) || null; }
  getSheets() { return this.onglets; }
  getId() { return 'CLASSEUR'; }
}

/** Écritures du faux classeur → lignes pour Redis, et mutations pour Apps Script. */
const releverEcritures = (ss: FauxClasseur): { changements: Changement[]; mutations: Mutation[] } => {
  const changements: Changement[] = [];
  const mutations: Mutation[] = [];
  for (const o of ss.onglets) {
    if (!o.modifiees.size) continue;
    const entetes = (o.affiches[0] || []).map(cleColonne);
    const lignes = new Set<number>();
    const cases: { r: number; c: number; avant: string }[] = [];
    for (const [cle, avant] of o.modifiees) {
      const [r, c] = cle.split(',').map(Number);
      lignes.add(r);
      if (r <= o.derniereInitiale) cases.push({ r, c, avant });
    }
    for (const r of [...lignes].sort((a, b) => a - b)) changements.push({ onglet: o.nom, ligne: r, valeur: o.ligneStockee(r) });
    for (const { r, c, avant } of cases) {
      const controle: Record<string, string> = {};
      entetes.forEach((e, j) => { if (e && j !== c - 1 && !CASE_BENEVOLE.test(e)) controle[e] = (o.affiches[r - 1] || [])[j] ?? ''; });
      mutations.push({ type: 'case', onglet: o.nom, ligne: r, colonne: entetes[c - 1], avant, apres: versEnvoi(o.bruts[r - 1][c - 1]), controle });
    }
    const ajoutees = [...lignes].filter((r) => r > o.derniereInitiale).sort((a, b) => a - b);
    if (ajoutees.length) {
      mutations.push({ type: 'ajout', onglet: o.nom, lignes: ajoutees.map((r) => {
        const l: Record<string, unknown> = {};
        entetes.forEach((e, j) => { const x = (o.bruts[r - 1] || [])[j]; if (e && x !== undefined && x !== '') l[e] = versEnvoi(x); });
        return l;
      }) });
    }
  }
  return { changements, mutations };
};

/**
 * Rejoue sur un état (instantané tout neuf) des mutations pas encore recopiées dans le classeur.
 * Renvoie les changements faits, ou null si l'opération ne s'applique plus (case modifiée à la main) :
 * Apps Script la refusera aussi.
 */
export const rejouerMutations = (etat: Etat, mutations: Mutation[]): Changement[] | null => {
  const ss = new FauxClasseur({ meta: etat.meta, onglets: Object.fromEntries(mutations.map((m) => [m.onglet, etat.onglets[m.onglet] || {}])) });
  for (const m of mutations) {
    const o = ss.getSheetByName(m.onglet);
    if (!o) return null;
    const entetes = (o.affiches[0] || []).map(cleColonne);
    if (m.type === 'case') {
      const j = entetes.indexOf(m.colonne);
      const ligne = o.affiches[m.ligne - 1];
      if (j === -1 || !ligne) return null;
      const val = (c: string) => String(ligne[entetes.indexOf(c)] ?? '').trim();
      if (Object.keys(m.controle).some((c) => entetes.indexOf(c) === -1 || val(c) !== String(m.controle[c]).trim())) return null;
      const actuelle = val(m.colonne);
      const apres = depuisEnvoi(m.apres);
      if (actuelle === affiche(apres).trim()) continue; // déjà dans l'instantané
      if (actuelle !== String(m.avant).trim()) return null;
      o.poser(m.ligne, j + 1, apres);
    } else {
      let r = o.getLastRow();
      for (const l of m.lignes) {
        r++;
        entetes.forEach((e, j) => { if (e) o.poser(r, j + 1, l[e] === undefined ? '' : depuisEnvoi(l[e])); });
      }
    }
  }
  return releverEcritures(ss).changements;
};

/** Applique des changements à un état (copie superficielle des onglets touchés). */
export const appliquerChangements = (etat: Etat, changements: Changement[]): Etat => {
  const onglets = { ...etat.onglets };
  for (const c of changements) {
    onglets[c.onglet] = { ...(onglets[c.onglet] || {}), [c.ligne]: c.valeur };
  }
  return { meta: etat.meta, onglets };
};

// ---------------------------------------------------------------------------
// Services Google, juste ce que les fonctions du site utilisent
// ---------------------------------------------------------------------------
const octets = (x: string | number[]) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x.map((b) => b & 255)));
const versSignes = (buf: Uint8Array) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));

interface Suivi { cache: Map<string, string>; modifs: SuiviCache; requetes: RequeteReseau[]; reseau: boolean }

const services = (ss: FauxClasseur, proprietes: Record<string, string>, suivi: Suivi) => {
  const { cache, modifs } = suivi;
  const poser = (k: string, v: string, secondes = 600) => {
    cache.set(k, v);
    modifs.poses[k] = { valeur: v, secondes };
    modifs.retirees = modifs.retirees.filter((x) => x !== k);
  };
  const retirer = (k: string) => { cache.delete(k); delete modifs.poses[k]; if (!modifs.retirees.includes(k)) modifs.retirees.push(k); };
  return {
    SpreadsheetApp: { openById: () => ss, flush() {} },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k: string) => proprietes[k] ?? null,
      setProperty: (k: string, v: string) => { proprietes[k] = v; },
    }) },
    // Un cache neuf à chaque appel (le faux classeur est déjà en mémoire), sauf les clés préchargées (connexion).
    CacheService: { getScriptCache: () => ({
      get: (k: string) => cache.get(k) ?? null, put: poser, remove: retirer, removeAll: (ks: string[]) => ks.forEach(retirer),
      getAll: (ks: string[]) => Object.fromEntries(ks.filter((k) => cache.has(k)).map((k) => [k, cache.get(k)])),
    }) },
    // Le verrou est pris par le site dans Redis, autour de tout l'appel.
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
    // Appel réseau (SMS de connexion) : noté, puis fait par le site après coup ; on répond « envoyé ».
    UrlFetchApp: { fetch: (url: string, options: RequeteReseau['options']) => {
      if (!suivi.reseau) throw new Error('Pas d’appel réseau depuis le cache du site.');
      suivi.requetes.push({ url, options });
      return { getResponseCode: () => 200, getContentText: () => '{}' };
    } },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (texte: string) => { const s = { getContent: () => texte, setMimeType: () => s }; return s; },
    },
    Utilities: {
      Charset: { UTF_8: 'utf8' }, DigestAlgorithm: { SHA_256: 'sha256' },
      formatDate: (d: Date, _tz: string, motif: string) => formaterDate(d, motif),
      parseDate: (t: string) => new Date(instantParis(t)),
      getUuid: () => crypto.randomUUID(),
      base64EncodeWebSafe: (x: string | number[]) => octets(x).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64DecodeWebSafe: (t: string) => versSignes(Buffer.from(t.replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      newBlob: (b: string | number[]) => ({ getDataAsString: () => octets(b).toString('utf8') }),
      computeHmacSha256Signature: (t: string, k: string) => versSignes(crypto.createHmac('sha256', k).update(t, 'utf8').digest()),
      computeDigest: (_a: string, t: string) => versSignes(crypto.createHash('sha256').update(t, 'utf8').digest()),
    },
    Session: { getActiveUser: () => ({ getEmail: () => '' }), getEffectiveUser: () => ({ getEmail: () => '' }) },
  };
};

// ---------------------------------------------------------------------------
// Le moteur
// ---------------------------------------------------------------------------
export interface OptionsExecution {
  /** SECRET_JETON d'Apps Script (variable ESPACE_PARENTS_SECRET_JETON) : même signature des jetons. */
  secretJeton: string;
  /** Appel avec la clé de dev (requeteDev_). */
  dev?: boolean;
  /** Clés du cache d'Apps Script déjà connues (lues dans Redis). */
  cacheInitial?: Record<string, string>;
  /** Propriétés du script en plus (CLE_API_BREVO, EXPEDITEUR_SMS). */
  proprietes?: Record<string, string>;
  /** Laisse le code demander un appel réseau (noté dans « requetes »). */
  reseau?: boolean;
  /** Donne aussi le numéro du jeton (args[0]) dans « telephone », sans refaire un contexte. */
  avecTelephone?: boolean;
}

export interface Moteur {
  /** Empreinte du code embarqué (VERSION_CODE de dist/Version.js), '' s'il n'y en a pas. */
  readonly versionCode: string;
  executer(etat: Etat, fonction: string, args: unknown[], options: OptionsExecution): Execution;
  /** Numéro de téléphone du jeton, ou null s'il est refusé (signature, génération, expiration). */
  telephoneDuJeton(etat: Etat, jeton: string, options: OptionsExecution): string | null;
  /** Clés du cache utilisées par la connexion pour ce numéro (clesCacheConnexion_, Connexion.ts). */
  clesConnexion(etat: Etat, telephoneSaisi: string, options: OptionsExecution): string[];
}

/** sources : les fichiers .js de apps-script/dist, dans l'ordre alphabétique (comme Apps Script les charge). */
export const creerMoteur = (
  sources: ReadonlyArray<{ nom: string; code: string }>,
  /** Pour les essais : l'heure vue par le code d'Apps Script (millisecondes). */
  maintenant?: () => number,
): Moteur => {
  const scripts = sources.map((s) => new vm.Script(s.code, { filename: s.nom }));
  const VraieDate = Date;
  const horloge: () => number = maintenant ?? (() => VraieDate.now());
  const DateDuCode = maintenant
    ? class extends VraieDate {
      constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(horloge()); }
      static now() { return horloge(); }
    }
    : Date;
  const contexte = (etat: Etat, options: OptionsExecution) => {
    const ss = new FauxClasseur(etat);
    const proprietes: Record<string, string> = {
      ...options.proprietes,
      CLASSEUR_ID: etat.meta.classeur || 'CLASSEUR', GENERATION_JETONS: etat.meta.generation || '1', SECRET_JETON: options.secretJeton,
    };
    const suivi: Suivi = {
      cache: new Map(Object.entries(options.cacheInitial ?? {})), modifs: { poses: {}, retirees: [] }, requetes: [], reseau: !!options.reseau,
    };
    const ctx = vm.createContext({
      console, Date: DateDuCode, JSON, Math, Number, String, Object, Array, Set, Map, Error, RegExp, isNaN, parseInt, parseFloat,
      ...services(ss, proprietes, suivi),
    });
    for (const s of scripts) s.runInContext(ctx);
    vm.runInContext(`requeteDev_ = ${options.dev ? 'true' : 'false'};`, ctx);
    return { ss, suivi, ctx: ctx as Record<string, (...a: unknown[]) => unknown> };
  };

  const version = sources.find((s) => s.nom === 'Version.js')?.code.match(/VERSION_CODE = '([0-9a-f]+)'/)?.[1] ?? '';

  return {
    versionCode: version,
    executer(etat, fonction, args, options) {
      if (!options.secretJeton) throw new Error('Secret des jetons manquant.');
      const { ss, suivi, ctx } = contexte(etat, options);
      const rien = { changements: [], mutations: [], cache: { poses: {}, retirees: [] }, requetes: [] };
      const fonctions = (ctx.fonctionsSite_ as () => Record<string, unknown>)();
      if (typeof fonctions[fonction] !== 'function') return { reponse: { ok: false, erreur: 'Fonction inconnue.' }, ...rien };
      // Lu avant l'appel : le jeton ne dépend que de la génération, que les fonctions du site ne changent pas.
      let telephone: string | null | undefined;
      if (options.avecTelephone) {
        try { telephone = String(ctx.verifierJeton_(String(args[0] ?? ''))); } catch { telephone = null; }
      }
      try {
        const resultat = (fonctions[fonction] as (...a: unknown[]) => unknown)(...args);
        // Copie hors du contexte (objets d'un autre « royaume » JavaScript).
        const reponse = { ok: true as const, resultat: resultat === undefined ? null : JSON.parse(JSON.stringify(resultat)) };
        return { reponse, ...releverEcritures(ss), cache: suivi.modifs, requetes: suivi.requetes, telephone };
      } catch (e) {
        // Une erreur annule le classeur (le code vérifie avant d'écrire) mais pas son cache : un code faux
        // compte un essai de plus (validerCodeConnexion), comme dans Apps Script.
        return { reponse: { ok: false, erreur: String((e as Error)?.message || e) }, ...rien, cache: suivi.modifs, telephone };
      }
    },
    telephoneDuJeton(etat, jeton, options) {
      const { ctx } = contexte(etat, options);
      try { return String(ctx.verifierJeton_(jeton)); } catch { return null; }
    },
    clesConnexion(etat, telephoneSaisi, options) {
      const { ctx } = contexte(etat, options);
      return JSON.parse(JSON.stringify(ctx.clesCacheConnexion_(telephoneSaisi))) as string[];
    },
  };
};
