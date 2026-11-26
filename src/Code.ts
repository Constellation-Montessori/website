/**
 * Espace parents — Les Petons dans l'Herbe
 *
 * Web App Google Apps Script posée sur le classeur « Planning des bénévoles ».
 * Elle ne crée aucune nouvelle structure : elle lit l'onglet « Missions » et
 * écrit le nom du bénévole dans une case « Bénévole 1 à 4 », exactement comme
 * le ferait un parent à la main. Toutes les formules du classeur (statut,
 * heures, calendrier, agenda) continuent donc de fonctionner.
 *
 * Seul ajout : l'onglet « app_journal », qui garde une trace horodatée de
 * chaque inscription ou désinscription faite depuis l'appli.
 *
 * Réglages (Paramètres du projet › Propriétés du script) :
 *  - SHEET_ID   : ID du classeur visé. Sans lui, on prend le classeur auquel
 *                 le script est rattaché.
 *  - CODE_ECOLE : code partagé avec les familles. La page est ouverte à tous
 *                 (pas besoin de compte Google), donc rien n'est montré ni
 *                 modifié sans ce code. Le changer suffit à couper l'accès.
 */

const TZ = 'Europe/Paris';

/** Noms des onglets et des en-têtes du classeur. À adapter ici s'ils sont renommés. */
const CLASSEUR = {
  missions: 'Missions',
  ligneEntetes: 5, // les missions commencent à la ligne suivante
  benevoles: 'Bénévoles',
  colonneNomBenevole: 'Nom affiché',
  journal: 'app_journal',
} as const;

const ENTETES_MISSIONS = {
  date: 'Date',
  type: 'Type',
  mission: 'Mission',
  debut: 'Début',
  fin: 'Fin',
  lieu: 'Lieu',
  necessaires: 'Bénévoles nécessaires',
  remarques: 'Remarques',
} as const;

/** Les colonnes dont l'en-tête commence par ce texte reçoivent les noms (Bénévole 1, 2, 3, 4). */
const PREFIXE_CASES_BENEVOLE = 'Bénévole ';

interface MissionVue {
  cle: string; // ligne|date|début|intitulé : détecte un planning modifié entre-temps
  date: string; // yyyy-MM-dd
  debut: string; // HH:mm
  fin: string; // HH:mm
  type: string;
  intitule: string;
  lieu: string;
  remarques: string;
  necessaires: number;
  inscrits: string[];
  casesLibres: number;
  modifiable: boolean; // false une fois l'heure de début passée
}

// ---------------------------------------------------------------------------
// Point d'entrée web
// ---------------------------------------------------------------------------

function doGet(): GoogleAppsScript.HTML.HtmlOutput {
  return HtmlService.createTemplateFromFile('index')
    .evaluate()
    .setTitle('Espace parents · Les Petons')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ---------------------------------------------------------------------------
// Fonctions appelées depuis le navigateur (google.script.run)
// ---------------------------------------------------------------------------

/** Message renvoyé quand le code est faux : la page le reconnaît pour redemander le code. */
const ERREUR_CODE = 'CODE_INCORRECT';

/**
 * Tout ce qu'il faut pour afficher la page, en UN seul appel (chaque appel au serveur coûte cher) :
 * bénévoles, missions, et le périscolaire si le nom est déjà connu.
 */
function chargerTout(code: string, nom: string): { personnes: Personne[]; missions: MissionVue[]; peri: PeriVue | null } {
  verifierCode_(code);
  const personnes = listePersonnes_();
  const moi = personnes.find((p) => p.nom === nom);
  return {
    personnes,
    // Missions : pour les bénévoles (et tant qu'on ne sait pas encore qui est là).
    missions: !moi || moi.benevole ? missionsAVenir_() : [],
    // Périscolaire : pour les parents.
    peri: moi && moi.parent ? vuePeri_(nom, '') : null,
  };
}

/**
 * Deux listes de personnes :
 *  - les BÉNÉVOLES (onglet Bénévoles, rempli par le formulaire de recensement) → accès aux missions ;
 *  - les PARENTS (colonne « parents » de app_enfants, enfants actifs) → accès au périscolaire.
 * L'écran « Qui êtes-vous ? » affiche la réunion des deux, sans doublon. Un même nom écrit avec
 * d'autres majuscules ou accents est reconnu comme la même personne ; l'orthographe de l'onglet
 * Bénévoles est alors celle qui s'affiche.
 */
interface Personne { nom: string; benevole: boolean; parent: boolean }

function listePersonnes_(): Personne[] {
  const parCle: Record<string, Personne> = {};
  for (const nom of listeBenevoles_()) parCle[clePersonne_(nom)] = { nom, benevole: true, parent: false };
  for (const e of lireEnfants_()) {
    if (!e.actif) continue;
    for (const nom of e.parents) {
      const cle = clePersonne_(nom);
      if (parCle[cle]) parCle[cle].parent = true;
      else parCle[cle] = { nom, benevole: false, parent: true };
    }
  }
  return Object.keys(parCle).map((k) => parCle[k]).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

/** « Mégane  LE PALUD » et « megane le palud » donnent la même clé. */
function clePersonne_(nom: string): string {
  return String(nom).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Liste des bénévoles recensés (onglet Bénévoles, colonne « Nom affiché »). */
function getBenevoles(code: string): string[] {
  verifierCode_(code);
  return listeBenevoles_();
}

/** Missions d'aujourd'hui et des jours suivants, triées par date et heure. */
function getMissions(code: string): MissionVue[] {
  verifierCode_(code);
  return missionsAVenir_();
}

function missionsAVenir_(): MissionVue[] {
  const { valeurs, colonnes } = lireMissions_();
  const aujourdhui = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const res: MissionVue[] = [];
  for (let i = CLASSEUR.ligneEntetes; i < valeurs.length; i++) {
    const m = versMission_(valeurs[i], i + 1, colonnes);
    if (m && m.date >= aujourdhui) res.push(m);
  }
  return res.sort((a, b) => (a.date + a.debut).localeCompare(b.date + b.debut));
}

function inscrire(code: string, cle: string, nom: string): MissionVue {
  verifierCode_(code);
  return modifierMission_(cle, nom, (cases) => {
    if (cases.some((c) => memeNom_(c, nom))) throw new Error('Vous êtes déjà inscrit·e sur cette mission.');
    const libre = cases.findIndex((c) => c.trim() === '');
    if (libre === -1) throw new Error('Désolé, il n’y a plus de case libre sur cette mission.');
    return { index: libre, valeur: nom, action: 'inscription' };
  });
}

function desinscrire(code: string, cle: string, nom: string): MissionVue {
  verifierCode_(code);
  return modifierMission_(cle, nom, (cases) => {
    const index = cases.findIndex((c) => memeNom_(c, nom));
    if (index === -1) throw new Error('Votre nom n’apparaît pas sur cette mission.');
    return { index, valeur: '', action: 'désinscription' };
  });
}

// ---------------------------------------------------------------------------
// Utilitaires internes (le suffixe _ les rend invisibles depuis le navigateur)
// ---------------------------------------------------------------------------

/** Compare au code école, sans tenir compte des majuscules ni des espaces autour. */
function verifierCode_(code: string): void {
  const attendu = PropertiesService.getScriptProperties().getProperty('CODE_ECOLE');
  if (!attendu || !attendu.trim()) throw new Error('Le code école n’est pas encore configuré (propriété CODE_ECOLE).');
  const normaliser = (t: unknown) => String(t ?? '').trim().toLowerCase();
  if (normaliser(code) !== normaliser(attendu)) throw new Error(ERREUR_CODE);
}

/** Mise en cache 10 minutes : la liste ne change que quand quelqu'un remplit le formulaire de recensement. */
function listeBenevoles_(): string[] {
  return enCache_('benevoles', 600, lireBenevoles_);
}

function lireBenevoles_(): string[] {
  const sh = feuille_(CLASSEUR.benevoles);
  const valeurs = sh.getDataRange().getDisplayValues();
  const entetes = valeurs[CLASSEUR.ligneEntetes - 1] || [];
  const col = entetes.indexOf(CLASSEUR.colonneNomBenevole);
  if (col === -1) throw new Error(`Colonne « ${CLASSEUR.colonneNomBenevole} » introuvable dans ${CLASSEUR.benevoles}.`);
  const noms = valeurs
    .slice(CLASSEUR.ligneEntetes)
    .map((l) => l[col].trim())
    .filter((n) => n !== '');
  return noms.filter((n, i) => noms.indexOf(n) === i).sort((a, b) => a.localeCompare(b, 'fr'));
}

interface Colonnes {
  date: number; type: number; mission: number; debut: number; fin: number;
  lieu: number; necessaires: number; remarques: number; cases: number[];
}

/**
 * Lit tout l'onglet en texte affiché. On évite ainsi le piège des heures :
 * Sheets les stocke comme des dates de 1899, que le fuseau de Paris de
 * l'époque décale de quelques minutes.
 */
function lireMissions_(): { valeurs: string[][]; colonnes: Colonnes } {
  const valeurs = feuille_(CLASSEUR.missions).getDataRange().getDisplayValues();
  return { valeurs, colonnes: colonnes_(valeurs[CLASSEUR.ligneEntetes - 1] || []) };
}

/** Retrouve les colonnes par leur en-tête : on peut insérer ou déplacer des colonnes sans casser l'appli. */
function colonnes_(entetes: string[]): Colonnes {
  const propres = entetes.map((e) => e.trim());
  const trouver = (nom: string, obligatoire = true) => {
    const i = propres.indexOf(nom);
    if (i === -1 && obligatoire) throw new Error(`Colonne « ${nom} » introuvable dans l’onglet ${CLASSEUR.missions}.`);
    return i;
  };
  const cases = propres.map((e, i) => (e.indexOf(PREFIXE_CASES_BENEVOLE) === 0 ? i : -1)).filter((i) => i !== -1);
  if (!cases.length) throw new Error('Aucune colonne « Bénévole 1… » trouvée dans l’onglet Missions.');
  return {
    date: trouver(ENTETES_MISSIONS.date),
    type: trouver(ENTETES_MISSIONS.type),
    mission: trouver(ENTETES_MISSIONS.mission),
    debut: trouver(ENTETES_MISSIONS.debut),
    fin: trouver(ENTETES_MISSIONS.fin),
    lieu: trouver(ENTETES_MISSIONS.lieu, false),
    necessaires: trouver(ENTETES_MISSIONS.necessaires),
    remarques: trouver(ENTETES_MISSIONS.remarques, false),
    cases,
  };
}

function versMission_(l: string[], ligne: number, c: Colonnes): MissionVue | null {
  const date = dateIso_(l[c.date]);
  if (!date) return null; // ligne vide ou date illisible
  const debut = heure_(l[c.debut]);
  const intitule = l[c.mission].trim();
  const cases = c.cases.map((i) => l[i]);
  const inscrits = cases.map((x) => x.trim()).filter((x) => x !== '');
  const maintenant = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
  return {
    cle: [ligne, date, debut, intitule].join('|'),
    date,
    debut,
    fin: heure_(l[c.fin]),
    type: l[c.type].trim() || 'Autre',
    intitule,
    lieu: c.lieu === -1 ? '' : l[c.lieu].trim(),
    remarques: c.remarques === -1 ? '' : l[c.remarques].trim(),
    necessaires: Number(l[c.necessaires]) || 1,
    inscrits,
    casesLibres: cases.length - inscrits.length,
    // Sans heure de début, la mission reste modifiable jusqu'à la fin de la journée.
    modifiable: maintenant < `${date} ${debut || '23:59'}`,
  };
}

/** Écrit dans une case Bénévole, après avoir revérifié la ligne sous verrou. */
function modifierMission_(
  cle: string,
  nom: string,
  choisir: (cases: string[]) => { index: number; valeur: string; action: string },
): MissionVue {
  if (listeBenevoles_().indexOf(nom) === -1) throw new Error('Nom inconnu : choisissez-le dans la liste.');
  const ligne = Number(String(cle).split('|')[0]);
  if (!(ligne > CLASSEUR.ligneEntetes)) throw new Error('Mission introuvable.');

  return avecVerrou_(() => {
    const sh = feuille_(CLASSEUR.missions);
    // On ne lit que la ligne des en-têtes et la ligne de la mission, pas tout l'onglet.
    const largeur = sh.getLastColumn();
    if (ligne > sh.getLastRow()) throw new Error('Le planning a été modifié entre-temps. La liste vient d’être rechargée, réessayez.');
    const colonnes = colonnes_(sh.getRange(CLASSEUR.ligneEntetes, 1, 1, largeur).getDisplayValues()[0]);
    const avant = sh.getRange(ligne, 1, 1, largeur).getDisplayValues()[0];
    const mission = versMission_(avant, ligne, colonnes);
    if (!mission || mission.cle !== cle) {
      throw new Error('Le planning a été modifié entre-temps. La liste vient d’être rechargée, réessayez.');
    }
    if (!mission.modifiable) throw new Error('Cette mission a déjà commencé : elle n’est plus modifiable ici.');

    const cases = colonnes.cases.map((i) => avant[i]);
    const choix = choisir(cases);
    sh.getRange(ligne, colonnes.cases[choix.index] + 1).setValue(choix.valeur);
    journaliser_(choix.action, nom, mission);
    SpreadsheetApp.flush();

    const apres = sh.getRange(ligne, 1, 1, largeur).getDisplayValues()[0];
    return versMission_(apres, ligne, colonnes)!;
  });
}

/** Trace de chaque action faite depuis l'appli. L'onglet est créé au premier usage. */
function journaliser_(action: string, nom: string, m: MissionVue): void {
  const ss = classeur_();
  let sh = ss.getSheetByName(CLASSEUR.journal);
  if (!sh) {
    sh = ss.insertSheet(CLASSEUR.journal);
    sh.appendRow(['horodatage', 'action', 'bénévole', 'date mission', 'début', 'mission', 'ligne']);
    sh.setFrozenRows(1);
    sh.protect().setDescription('Écrit uniquement par l’appli').setWarningOnly(true);
  }
  sh.appendRow([new Date(), action, nom, m.date, m.debut, m.intitule, m.cle.split('|')[0]]);
}

/** Un seul utilisateur à la fois peut écrire : évite que deux parents prennent la même case. */
function avecVerrou_<T>(action: () => T): T {
  const verrou = LockService.getScriptLock();
  if (!verrou.tryLock(10000)) throw new Error('Beaucoup de monde en même temps, réessayez dans un instant.');
  try {
    return action();
  } finally {
    verrou.releaseLock();
  }
}

/** Ouvert une seule fois par appel au serveur (l'ouverture coûte quelques centaines de millisecondes). */
let classeurOuvert_: GoogleAppsScript.Spreadsheet.Spreadsheet | null = null;

function classeur_(): GoogleAppsScript.Spreadsheet.Spreadsheet {
  if (classeurOuvert_) return classeurOuvert_;
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  const ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
  if (!ss) throw new Error('Classeur introuvable : renseignez la propriété de script SHEET_ID.');
  classeurOuvert_ = ss;
  return ss;
}

/**
 * Garde le résultat de lire() en mémoire Google pendant « secondes ».
 * Seulement pour ce qui change rarement (bénévoles, enfants, créneaux, fermetures) :
 * une modification faite dans le classeur apparaît donc avec ce délai au plus.
 */
function enCache_<T>(cle: string, secondes: number, lire: () => T): T {
  const cache = CacheService.getScriptCache();
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID') || 'lie';
  const complete = `v1|${id}|${cle}`; // changer de classeur (SHEET_ID) change de cache
  try {
    const garde = cache.get(complete);
    if (garde) return JSON.parse(garde) as T;
  } catch (e) { /* cache indisponible : on lit le classeur */ }
  const valeur = lire();
  try { cache.put(complete, JSON.stringify(valeur), secondes); } catch (e) { /* trop gros : tant pis */ }
  return valeur;
}

// ---------------------------------------------------------------------------
// Vidage automatique du cache quand le classeur est modifié à la main
// ---------------------------------------------------------------------------

/**
 * Quels onglets alimentent quelle entrée du cache. Une modification dans l'un de ces onglets
 * vide l'entrée correspondante : la page voit le changement au chargement suivant.
 * Les missions et les inscriptions ne sont jamais en cache : rien à faire pour elles.
 */
function clesCachePourOnglet_(onglet: string): string[] {
  // L'onglet Bénévoles est calculé à partir des réponses au formulaire (via l'onglet Calcul).
  if (onglet === CLASSEUR.benevoles || onglet === 'Calcul' || onglet.indexOf('Réponses au formulaire') === 0) return ['benevoles'];
  // Les parents viennent de app_enfants : la liste des personnes dépend donc aussi de cet onglet.
  if (onglet === ONGLETS_PERI.enfants) return [`onglet|${onglet}`];
  if (onglet === ONGLETS_PERI.creneaux || onglet === ONGLETS_PERI.fermetures) return [`onglet|${onglet}`];
  return [];
}

function toutesLesClesCache_(): string[] {
  return ['benevoles', `onglet|${ONGLETS_PERI.enfants}`, `onglet|${ONGLETS_PERI.creneaux}`, `onglet|${ONGLETS_PERI.fermetures}`];
}

function viderClesCache_(cles: string[]): void {
  if (!cles.length) return;
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID') || 'lie';
  CacheService.getScriptCache().removeAll(cles.map((c) => `v1|${id}|${c}`));
}

/** Déclencheur « modification » : une cellule a été modifiée à la main. On ne vide que ce qui dépend de cet onglet. */
function surModificationClasseur(e: GoogleAppsScript.Events.SheetsOnEdit): void {
  if (!e || !e.range) return; // appel sans événement (ex. : depuis la page) : on ignore
  viderClesCache_(clesCachePourOnglet_(e.range.getSheet().getName()));
}

/**
 * Déclencheur « changement de structure » : ligne ou colonne ajoutée ou supprimée, onglet renommé…
 * L'événement ne dit pas quel onglet est touché : on vide tout le cache (c'est rare et sans risque).
 */
function surChangementClasseur(e: GoogleAppsScript.Events.SheetsOnChange): void {
  if (!e || !e.changeType || e.changeType === 'EDIT' || e.changeType === 'FORMAT') return; // EDIT : déjà traité ci-dessus
  viderClesCache_(toutesLesClesCache_());
}

/** Déclencheur « réponse au formulaire » : un nouveau bénévole s'est recensé. */
function surReponseFormulaire(e: GoogleAppsScript.Events.SheetsOnFormSubmit): void {
  if (!e || !e.range) return;
  viderClesCache_(['benevoles']);
}

function feuille_(nom: string): GoogleAppsScript.Spreadsheet.Sheet {
  const sh = classeur_().getSheetByName(nom);
  if (!sh) throw new Error(`Onglet manquant dans le classeur : ${nom}`);
  return sh;
}

/** « mar. 06/10/2026 », « 06/10/2026 » ou « 2026-10-06 » → « 2026-10-06 » ; sinon chaîne vide. */
function dateIso_(texte: string): string {
  const fr = String(texte).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (fr) return `${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`;
  const iso = String(texte).match(/(\d{4})-(\d{2})-(\d{2})/);
  return iso ? iso[0] : '';
}

/** « 16:15 », « 16:15:00 » ou « 16h15 » → « 16:15 » ; sinon chaîne vide. */
function heure_(texte: string): string {
  const h = String(texte).trim().match(/^(\d{1,2})\s*[:h]\s*(\d{2})/);
  return h ? `${h[1].padStart(2, '0')}:${h[2]}` : '';
}

/** Une case peut contenir « Lise MAROT (16h15-17h15) » : on compare le début du texte. */
function memeNom_(caseTexte: string, nom: string): boolean {
  const t = caseTexte.trim();
  return t === nom || t.indexOf(nom + ' ') === 0;
}
