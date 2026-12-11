/**
 * Synchronisation avec le cache du site (modèle hybride, voir docs/espace-parents.md à la racine du dépôt).
 *
 * Le site garde dans Redis une copie des onglets utiles et y fait tourner CE code (dist/, dans un faux classeur) :
 * il répond tout de suite, puis envoie ici ce qu'il a écrit. Deux sens :
 *
 *  - classeur → site : exporterEtat() renvoie l'instantané des onglets. Il est POUSSÉ au site après chaque
 *    modification faite à la main (onChange), après les traitements de nuit et les outils de l'éditeur
 *    (signalerModification_), et TIRÉ par le site toutes les 15 minutes.
 *  - site → classeur : appliquerOperations(ops) recopie dans le classeur les écritures faites sur le site
 *    (lignes ajoutées, case de mission), dans l'ordre, une seule fois chacune (numéro « seq »).
 *
 * Les règles (midi, places, mission commencée…) ont été vérifiées par le site, avec ce même code, au moment
 * de l'action : on ne revérifie ici que ce qui a pu changer à la main depuis (la case d'une mission).
 */

/** Version du format échangé avec le site. À changer des deux côtés en même temps. */
const PROTOCOLE_SYNCHRO = 1;

/** Onglets envoyés au site, et colonnes gardées (toutes si absent). Les autres ne servent pas aux fonctions du site. */
const COLONNES_SYNCHRO: Record<string, string[] | null> = {
  parents: ['id', 'famille', 'prenom', 'nom', 'email', 'telephone', 'actif', 'benevole_valide', 'encadrant_peri'],
  salaries: ['id', 'prenom', 'nom', 'telephone', 'email', 'actif', 'statut'],
  enfants: null,
  missions: null,
  peri_creneaux: null,
  peri_inscriptions: null,
  fermetures: null,
  journal: null,
  peri_encadrement: null,
  parametres: null,
  peri_pointages: null,
  poles: null,
  cercles: null,
  cercle_membres: null,
  demandes_cercles: null,
};

/** Onglets où l'appli ne fait qu'ajouter des lignes : seules les lignes récentes partent (renumérotées). */
const ONGLETS_JOURNAUX = [ONGLETS.inscriptions, ONGLETS.pointages, ONGLETS.journal];

/** [numéro de ligne, textes affichés, valeurs brutes utiles (cases à cocher, nombres) par position] */
type LigneSynchro = [number, string[], Record<number, boolean | number>?];

interface EtatSynchro {
  protocole: number;
  seq: number;
  genere: string;
  generation: string;
  classeur: string;
  fenetre: { debut: string };
  /** SHA-256 (hex) de CLE_SITE_DEV : le site reconnaît ainsi le mode dev (aucun SMS, code 000000) sans connaître la clé. */
  empreinteCleDev: string;
  /** Nom affiché sur les SMS de connexion envoyés par le site (EXPEDITEUR_SMS). */
  expediteurSms: string;
  /** SHA-256 (hex) de SECRET_JETON : le site vérifie qu'il signe les jetons avec le même secret. */
  empreinteSecretJeton: string;
  /** Empreinte du code compilé (dist/Version.js) : le site prévient s'il embarque une autre version. */
  versionCode: string;
  onglets: Record<string, LigneSynchro[]>;
}

/** Posée par outils/version.mjs dans dist/Version.js au build (absente avec tsc seul). */
declare const VERSION_CODE: string | undefined;

type Mutation =
  | { type: 'ajout'; onglet: string; lignes: Record<string, unknown>[] }
  | { type: 'case'; onglet: string; ligne: number; colonne: string; avant: string; apres: unknown; controle: Record<string, string> };

interface Operation {
  seq: number;
  faitLe: string;
  fonction: string;
  mutations: Mutation[];
}

/** Premier jour gardé dans les onglets qui grossissent : le lundi de la semaine précédente. */
function debutFenetreSynchro_(): string {
  return ajouterJours_(lundiDe_(aujourdhui_()), -7);
}

/** Appelé par le site (clé du site) : l'instantané à jour. */
function exporterEtat(): EtatSynchro {
  return avecVerrou_(() => exporterEtatSansVerrou_());
}

/** Sous le verrou : aucune opération ne peut passer entre la lecture de DERNIERE_OP et celle des onglets. */
function exporterEtatSansVerrou_(): EtatSynchro {
  const props = PropertiesService.getScriptProperties();
  const debut = debutFenetreSynchro_();
  const onglets: Record<string, LigneSynchro[]> = {};
  for (const nom of Object.keys(COLONNES_SYNCHRO)) {
    if (ONGLETS_FACULTATIFS.indexOf(nom) !== -1 && !classeur_().getSheetByName(nom)) continue;
    onglets[nom] = exporterOnglet_(nom, COLONNES_SYNCHRO[nom], debut);
  }
  return {
    protocole: PROTOCOLE_SYNCHRO,
    seq: Number(props.getProperty('DERNIERE_OP') || 0),
    genere: new Date().toISOString(),
    generation: generationJetons_(),
    classeur: props.getProperty('CLASSEUR_ID') || '',
    fenetre: { debut },
    empreinteCleDev: empreinteHex_(props.getProperty('CLE_SITE_DEV') || ''),
    expediteurSms: props.getProperty('EXPEDITEUR_SMS') || 'Petons',
    // Lu directement (pas secretJeton_, qui le créerait sous un verrou déjà pris) : vide s'il n'existe pas encore.
    empreinteSecretJeton: empreinteHex_(props.getProperty('SECRET_JETON') || ''),
    versionCode: typeof VERSION_CODE === 'string' ? VERSION_CODE : '',
    onglets,
  };
}

function empreinteHex_(texte: string): string {
  if (!texte) return '';
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texte, Utilities.Charset.UTF_8)
    .map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
}

function exporterOnglet_(nom: string, colonnes: string[] | null, debut: string): LigneSynchro[] {
  const plage = feuille_(nom).getDataRange();
  const affiches = plage.getDisplayValues();
  const bruts = plage.getValues();
  const entetes = (affiches[0] || []).map(cleColonne_);
  // Colonnes gardées : les utiles, plus tout numéro de téléphone (voir clesTelephone_).
  const garder = entetes.map((c, i) => i)
    .filter((i) => !colonnes || colonnes.indexOf(entetes[i]) !== -1 || /tel|mobile|portable/.test(entetes[i]));
  const versLigne = (i: number): LigneSynchro => {
    const brut: Record<number, boolean | number> = {};
    garder.forEach((j, k) => { const b = bruts[i][j]; if (typeof b === 'boolean' || typeof b === 'number') brut[k] = b; });
    const res: LigneSynchro = [i + 1, garder.map((j) => String(affiches[i][j]))];
    if (Object.keys(brut).length) res.push(brut);
    return res;
  };
  const lignes: LigneSynchro[] = [versLigne(0)];
  const colDate = entetes.indexOf('date');
  const recente = (i: number) => colDate === -1 || (dateIso_(affiches[i][colDate]) || '9999') >= debut;
  // Une ligne sans rien d'autre que des cases décochées (lignes préparées d'avance) ne sert à rien.
  const nonVide = (i: number) => garder.some((j) => { const x = String(affiches[i][j]).trim(); return x !== '' && x !== 'FALSE'; });

  if (nom === ONGLETS.missions) {
    // Les numéros de ligne comptent (clé des missions) : on les garde.
    for (let i = 1; i < affiches.length; i++) if (nonVide(i) && recente(i)) lignes.push(versLigne(i));
    return lignes;
  }
  if (ONGLETS_JOURNAUX.indexOf(nom as never) !== -1) {
    if (nom === ONGLETS.journal) return lignes; // jamais relu par le site : l'en-tête suffit pour y ajouter
    let gardees = [] as number[];
    for (let i = 1; i < affiches.length; i++) if (nonVide(i) && recente(i)) gardees.push(i);
    if (nom === ONGLETS.inscriptions) {
      // La dernière ligne de chaque (date, créneau, enfant) suffit : c'est elle qui compte (lirePresences_).
      const pos = positions_(affiches[0], nom, COLONNES[nom]);
      const derniere: Record<string, number> = {};
      for (const i of gardees) derniere[`${dateIso_(affiches[i][pos.date])}|${affiches[i][pos.creneau]}|${affiches[i][pos.enfant_id]}`] = i;
      const dernieres = Object.keys(derniere).map((k) => derniere[k]);
      gardees = gardees.filter((i) => dernieres.indexOf(i) !== -1);
    }
    // Renumérotées à la suite, dans l'ordre : seul l'ordre compte dans ces onglets.
    gardees.forEach((i, k) => { const l = versLigne(i); l[0] = k + 2; lignes.push(l); });
    return lignes;
  }
  for (let i = 1; i < affiches.length; i++) if (nonVide(i)) lignes.push(versLigne(i));
  return lignes;
}

/**
 * Appelé par le site (clé du site) : recopie ses écritures dans le classeur, dans l'ordre.
 * Une opération déjà appliquée (seq ≤ DERNIERE_OP) est ignorée : le site peut renvoyer sans risque.
 * Une opération dont une case de mission a changé à la main entre-temps est refusée en entier.
 */
function appliquerOperations(ops: Operation[]): { derniere: number; resultats: { seq: number; ok: boolean; raison?: string }[] } {
  if (!Array.isArray(ops)) throw new Error('Opérations illisibles.');
  return avecVerrou_(() => {
    const props = PropertiesService.getScriptProperties();
    let derniere = Number(props.getProperty('DERNIERE_OP') || 0);
    const resultats: { seq: number; ok: boolean; raison?: string }[] = [];
    for (const op of ops.slice().sort((a, b) => a.seq - b.seq)) {
      if (!(op.seq > derniere)) { resultats.push({ seq: op.seq, ok: true }); continue; }
      try {
        const refus = refusOperation_(op);
        if (refus) resultats.push({ seq: op.seq, ok: false, raison: refus });
        else { appliquerMutations_(op); resultats.push({ seq: op.seq, ok: true }); }
      } catch (e) {
        resultats.push({ seq: op.seq, ok: false, raison: (e as Error).message });
      }
      derniere = op.seq;
      props.setProperty('DERNIERE_OP', String(derniere));
    }
    SpreadsheetApp.flush();
    viderCacheClasseur_();
    return { derniere, resultats };
  });
}

/** Raison du refus, ou '' si tout peut s'appliquer. Rien n'est écrit ici. */
function refusOperation_(op: Operation): string {
  for (const m of op.mutations || []) {
    if (m.type !== 'case') continue;
    const sh = feuille_(m.onglet);
    const entetes = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(cleColonne_);
    if (entetes.indexOf(m.colonne) === -1 || m.ligne > sh.getLastRow()) return 'Le planning a été modifié entre-temps.';
    const ligne = sh.getRange(m.ligne, 1, 1, entetes.length).getDisplayValues()[0];
    const valeur = (c: string) => String(ligne[entetes.indexOf(c)] ?? '').trim();
    for (const c of Object.keys(m.controle || {})) {
      if (entetes.indexOf(c) === -1 || valeur(c) !== String(m.controle[c]).trim()) return 'Le planning a été modifié entre-temps.';
    }
    const actuelle = valeur(m.colonne);
    // Déjà fait (opération renvoyée) : rien à refuser.
    if (actuelle !== String(m.avant).trim() && actuelle !== String(m.apres ?? '').trim()) return 'La case a été modifiée entre-temps.';
  }
  return '';
}

function appliquerMutations_(op: Operation): void {
  for (const m of op.mutations || []) {
    if (m.type === 'ajout') {
      ajouterLignes_(m.onglet, m.lignes.map((l) => {
        const o: Record<string, unknown> = {};
        for (const c of Object.keys(l)) o[c] = valeurSynchro_(l[c]);
        return o;
      }));
    } else if (m.type === 'case') {
      const sh = feuille_(m.onglet);
      const entetes = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(cleColonne_);
      sh.getRange(m.ligne, entetes.indexOf(m.colonne) + 1).setValue(valeurSynchro_(m.apres));
    }
  }
}

/** Les dates voyagent en { $date: "2026-12-03T15:20:00.000Z" }. */
function valeurSynchro_(v: unknown): unknown {
  if (v && typeof v === 'object' && typeof (v as { $date?: unknown }).$date === 'string') return new Date((v as { $date: string }).$date);
  return v;
}

// ---------------------------------------------------------------------------
// Envoi de l'instantané au site
// ---------------------------------------------------------------------------

/**
 * Le classeur vient de changer hors de l'appli (à la main, traitement de nuit, outil de l'éditeur) :
 * on vide le cache et on pousse l'instantané au site. Plusieurs modifications rapprochées ne font
 * qu'un ou deux envois : pendant un envoi, les suivantes demandent seulement « à refaire ».
 */
function signalerModification_(): void {
  viderCacheClasseur_();
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('URL_SYNCHRO_SITE') || !props.getProperty('CLE_SYNCHRO_SITE')) return;
  const cache = CacheService.getScriptCache();
  if (cache.get('synchro|en_cours')) { cache.put('synchro|a_refaire', '1', 120); return; }
  cache.put('synchro|en_cours', '1', 120);
  try {
    for (let i = 0; i < 3; i++) {
      cache.remove('synchro|a_refaire');
      pousserEtat_();
      if (!cache.get('synchro|a_refaire')) break;
    }
  } finally {
    cache.remove('synchro|en_cours');
  }
}

/** Envoie l'instantané au site. Une panne n'est pas grave : le site le tire lui-même toutes les 15 minutes. */
function pousserEtat_(): boolean {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('URL_SYNCHRO_SITE') || '';
  const cle = props.getProperty('CLE_SYNCHRO_SITE') || '';
  if (!url || !cle) return false;
  try {
    const r = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: `Bearer ${cle}` }, payload: JSON.stringify(exporterEtat()),
    });
    if (r.getResponseCode() >= 300) console.warn(`Synchro du site : réponse ${r.getResponseCode()}`);
    return r.getResponseCode() < 300;
  } catch (e) {
    console.warn(`Synchro du site impossible : ${(e as Error).message}`);
    return false;
  }
}

/** Éditeur : pousse tout de suite l'instantané au site (après une correction, ou pour vérifier la liaison). */
function synchroniserSite(): string {
  verifierLanceDepuisEditeur_();
  const ok = pousserEtat_();
  const bilan = ok ? 'Instantané envoyé au site.' : 'Envoi impossible : vérifiez URL_SYNCHRO_SITE et CLE_SYNCHRO_SITE (installerSite), et le journal.';
  console.log(bilan);
  return bilan;
}
