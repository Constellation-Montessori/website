/**
 * Le classeur de l'appli : sa structure et sa lecture.
 *
 * Le classeur est créé par creerClasseurProd (Migration.ts). Il appartient au compte qui lance
 * la fonction : celui de l'association. Son ID est dans la propriété de script CLASSEUR_ID.
 *
 * Règles communes à tous les onglets :
 *  - en-têtes en LIGNE 1, en minuscules avec des _ (ex. benevole_valide) ;
 *  - les colonnes sont retrouvées par leur en-tête : on peut en ajouter ou les déplacer,
 *    mais pas renommer celles de la liste ci-dessous ;
 *  - tout est lu en texte affiché (getDisplayValues), comme on le voit à l'écran,
 *    sauf le téléphone stocké comme nombre (voir lireLignes_).
 */

const TZ = 'Europe/Paris';

/** Noms des onglets. */
const ONGLETS = {
  parents: 'parents',
  enfants: 'enfants',
  missions: 'missions',
  creneaux: 'peri_creneaux',
  inscriptions: 'peri_inscriptions',
  fermetures: 'fermetures',
  journal: 'journal',
  heures: 'heures',
  encadrement: 'peri_encadrement',
  parametres: 'parametres',
  salaries: 'salaries',
  pointages: 'peri_pointages',
  synthese: 'peri_synthese',
  recurrentes: 'missions_recurrentes',
  poles: 'poles',
  cercles: 'cercles',
  membres: 'cercle_membres',
  demandes: 'demandes_cercles',
} as const;

/** Onglets créés par installerPointage, creerMissionsRecurrentes et poserGouvernance : avant, ils manquent, et c'est normal (lus vides). */
const ONGLETS_FACULTATIFS: string[] = [ONGLETS.salaries, ONGLETS.pointages, ONGLETS.synthese, ONGLETS.recurrentes,
  ONGLETS.poles, ONGLETS.cercles, ONGLETS.membres, ONGLETS.demandes];

/** Colonnes de chaque onglet, dans l'ordre de création. L'appli s'arrête si l'une manque. */
const COLONNES: Record<string, string[]> = {
  missions_recurrentes: ['type', 'mission', 'jours', 'debut', 'fin', 'lieu', 'benevoles_necessaires', 'remarques', 'du', 'au', 'cree_jusqu_au'],
  parents: ['id', 'famille', 'prenom', 'nom', 'email', 'telephone', 'actif', 'benevole_valide',
    'missions_souhaitees', 'disponibilites', 'competences', 'frequence', 'remarques', 'encadrant_peri'],
  enfants: ['id', 'prenom', 'nom', 'ambiance', 'parents', 'actif'],
  missions: ['date', 'type', 'mission', 'debut', 'fin', 'lieu', 'benevoles_necessaires',
    'benevole_1', 'benevole_2', 'benevole_3', 'benevole_4', 'remarques'],
  peri_creneaux: ['code', 'libelle', 'debut', 'fin', 'jours'],
  peri_inscriptions: ['horodatage', 'date', 'creneau', 'enfant_id', 'statut', 'par'],
  fermetures: ['debut', 'fin', 'motif'],
  journal: ['horodatage', 'action', 'parent', 'date_mission', 'debut', 'mission', 'ligne'],
  heures: ['nom', 'famille', 'heures_missions', 'heures_periscolaire', 'total_benevole',
    'total_famille', 'engagement_famille', 'reste_a_faire_famille'],
  peri_encadrement: ['jour', 'creneau', 'horaires', 'adultes_necessaires', 'adulte_1', 'adulte_2', 'adulte_3', 'duree_h'],
  parametres: ['parametre', 'valeur', 'remarque'],
  salaries: ['id', 'prenom', 'nom', 'telephone', 'email', 'actif', 'statut'],
  peri_pointages: ['horodatage', 'date', 'creneau', 'type', 'personne_id', 'arrivee', 'depart', 'statut', 'inscrit', 'par'],
  peri_synthese: ['section', 'mois', 'annee_scolaire', 'personne_id', 'nom', 'famille', 'matins', 'soirs_court', 'soirs_long',
    'montant_eur', 'hors_inscription', 'anomalies', 'heures', 'creneaux_offerts'],
  poles: ['code', 'nom', 'mission', 'fonction', 'coordinateur', 'adjoint'],
  cercles: ['code', 'pole', 'nom', 'mission', 'responsabilites', 'limites', 'slack'],
  cercle_membres: ['cercle', 'parent', 'role'],
  demandes_cercles: ['horodatage', 'cercle', 'parent', 'statut'],
};

/**
 * Colonnes dont l'appli a vraiment besoin. Les autres (infos du recensement…) sont créées pour les administrateurs :
 * on peut les supprimer ou les renommer sans casser l'appli.
 */
const COLONNES_REQUISES: Record<string, string[]> = {
  parents: ['id', 'nom', 'telephone', 'actif', 'benevole_valide'],
  salaries: ['id', 'prenom', 'nom', 'telephone', 'actif'],
  poles: ['code', 'nom'],
  cercles: ['code', 'pole', 'nom'],
  cercle_membres: ['cercle', 'parent'],
  demandes_cercles: ['cercle', 'parent', 'statut'],
};
const colonnesRequises_ = (onglet: string) => COLONNES_REQUISES[onglet] || COLONNES[onglet] || [];

/** Cases où l'on écrit le nom des bénévoles : benevole_1, benevole_2… (on peut en ajouter). */
const CASE_BENEVOLE = /^benevole_(\d+)$/;

// ---------------------------------------------------------------------------
// Ouverture du classeur
// ---------------------------------------------------------------------------

/** Ouvert une seule fois par appel au serveur (l'ouverture coûte quelques centaines de millisecondes). */
let classeurOuvert_: GoogleAppsScript.Spreadsheet.Spreadsheet | null = null;

function classeur_(): GoogleAppsScript.Spreadsheet.Spreadsheet {
  if (classeurOuvert_) return classeurOuvert_;
  const id = PropertiesService.getScriptProperties().getProperty('CLASSEUR_ID');
  if (!id) throw new Error('Aucun classeur configuré : lancez creerClasseurProd depuis l’éditeur (propriété CLASSEUR_ID).');
  try {
    classeurOuvert_ = SpreadsheetApp.openById(id);
  } catch (e) {
    throw new Error('Classeur introuvable : vérifiez la propriété CLASSEUR_ID.');
  }
  return classeurOuvert_;
}

function feuille_(nom: string): GoogleAppsScript.Spreadsheet.Sheet {
  const sh = classeur_().getSheetByName(nom);
  if (!sh) throw new Error(`Onglet manquant dans le classeur : ${nom}`);
  return sh;
}

// ---------------------------------------------------------------------------
// Lecture d'un onglet par en-têtes
// ---------------------------------------------------------------------------

/** En-tête → clé : minuscules, sans accents, espaces et tirets remplacés par _. « Bénévole 1 » → « benevole_1 ». */
function cleColonne_(texte: string): string {
  return String(texte || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

/** Position (0, 1, 2…) de chaque colonne, d'après la ligne d'en-têtes. Erreur claire si une colonne attendue manque. */
function positions_(entetes: string[], onglet: string, attendues: string[]): Record<string, number> {
  const cles = entetes.map(cleColonne_);
  const pos: Record<string, number> = {};
  cles.forEach((c, i) => { if (c && pos[c] === undefined) pos[c] = i; });
  const manquantes = attendues.filter((c) => pos[c] === undefined);
  if (manquantes.length) throw new Error(`Onglet ${onglet} : colonne(s) introuvable(s) : ${manquantes.join(', ')}.`);
  return pos;
}

/** Une ligne de tableau : chaque colonne par son nom, plus son numéro de ligne dans l'onglet. */
type Ligne = Record<string, string> & { _ligne: string };

/**
 * Toutes les lignes non vides d'un onglet, chaque valeur sous le nom de sa colonne.
 * On lit l'affichage (les heures restent « 16:15 », pas une date de 1899), sauf le téléphone :
 * un 06 saisi dans une cellule nombre perd son 0. La barre de formule montre 685604825,
 * l'affichage français « 685 604 825 ». On reprend le nombre brut.
 */
function lireLignes_(onglet: string): Ligne[] {
  if (ONGLETS_FACULTATIFS.indexOf(onglet) !== -1 && !classeur_().getSheetByName(onglet)) return [];
  const sh = feuille_(onglet);
  const plage = sh.getDataRange();
  const valeurs = plage.getDisplayValues();
  const bruts = plage.getValues();
  const pos = positions_(valeurs[0] || [], onglet, colonnesRequises_(onglet));
  const res: Ligne[] = [];
  for (let i = 1; i < valeurs.length; i++) {
    const l = valeurs[i];
    if (!l.some((x) => String(x).trim() !== '')) continue;
    const o = { _ligne: String(i + 1) } as Ligne;
    for (const c of Object.keys(pos)) o[c] = celluleTexte_(c, l[pos[c]], bruts[i][pos[c]]);
    res.push(o);
  }
  return res;
}

/** Texte affiché de la cellule. Une case à cocher est lue comme booléen (pas le texte localisé).
 *  Un téléphone stocké comme nombre est lu sans les espaces de milliers : 685604825. */
function celluleTexte_(colonne: string, affiche: string, brut: unknown): string {
  if ((colonne === 'actif' || colonne === 'benevole_valide' || colonne === 'encadrant_peri') && typeof brut === 'boolean') {
    return brut ? 'true' : 'false';
  }
  if (colonne === 'telephone' && typeof brut === 'number' && Number.isFinite(brut) && brut > 0) {
    return String(Math.round(brut));
  }
  return String(affiche || '').trim();
}

/** Onglets remplis à la main par les administrateurs, qui changent rarement : gardés 10 minutes en cache. */
function lignesEnCache_(onglet: string): Ligne[] {
  return enCache_(`onglet|${onglet}`, 600, () => lireLignes_(onglet));
}

/** Ajoute des lignes à la fin d'un onglet, chaque valeur sous son en-tête. */
function ajouterLignes_(onglet: string, objets: Record<string, unknown>[]): void {
  if (!objets.length) return;
  const sh = feuille_(onglet);
  const entetes = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(cleColonne_);
  const lignes = objets.map((o) => entetes.map((c) => (o[c] === undefined ? '' : o[c])));
  const derniere = sh.getLastRow();
  // Un onglet a un nombre de lignes fixe (1000 au départ) : on l'agrandit quand il est plein.
  const manque = derniere + lignes.length - sh.getMaxRows();
  if (manque > 0) sh.insertRowsAfter(sh.getMaxRows(), manque);
  sh.getRange(derniere + 1, 1, lignes.length, entetes.length).setValues(lignes);
}

/** Crée un onglet (ou renomme le premier onglet du fichier) avec ses en-têtes en gras et figés. */
function nouvelOnglet_(ss: GoogleAppsScript.Spreadsheet.Spreadsheet, nom: string, existant?: GoogleAppsScript.Spreadsheet.Sheet): GoogleAppsScript.Spreadsheet.Sheet {
  const sh = existant ? existant.setName(nom) : ss.insertSheet(nom);
  const entetes = COLONNES[nom];
  sh.getRange(1, 1, 1, entetes.length).setValues([entetes]).setFontWeight('bold');
  sh.setFrozenRows(1);
  return sh;
}

// ---------------------------------------------------------------------------
// Cache et verrou
// ---------------------------------------------------------------------------

/** Les entrées du cache : les onglets remplis à la main. Les missions et les inscriptions sont toujours lues en direct. */
const ONGLETS_EN_CACHE = [ONGLETS.parents, ONGLETS.enfants, ONGLETS.creneaux, ONGLETS.fermetures, ONGLETS.salaries, ONGLETS.parametres,
  ONGLETS.encadrement, ONGLETS.poles, ONGLETS.cercles, ONGLETS.membres];

/**
 * Garde le résultat de lire() en mémoire Google pendant « secondes ».
 * Vidé dès qu'on modifie le classeur à la main (voir activerViderCacheAuto).
 */
function enCache_<T>(cle: string, secondes: number, lire: () => T): T {
  const cache = CacheService.getScriptCache();
  const complete = cleCache_(cle);
  try {
    const garde = cache.get(complete);
    if (garde) return JSON.parse(garde) as T;
  } catch (e) { /* cache indisponible : on lit le classeur */ }
  const valeur = lire();
  try { cache.put(complete, JSON.stringify(valeur), secondes); } catch (e) { /* trop gros : tant pis */ }
  return valeur;
}

/** Changer de classeur (CLASSEUR_ID) change de cache. */
function cleCache_(cle: string): string {
  return `v5|${PropertiesService.getScriptProperties().getProperty('CLASSEUR_ID') || ''}|${cle}`;
}

function viderCacheClasseur_(): void {
  // Inscriptions et bénévoles du périscolaire du jour et du lendemain, gardés pour le pointage (presencesDuJour_,
  // missionsPeriDuJour_) : une correction faite à la main dans le classeur doit se voir tout de suite.
  const jours = [aujourdhui_(), ajouterJours_(aujourdhui_(), 1)]
    .flatMap((d) => [cleCache_(clePresencesDuJour_(d)), cleCache_(cleMissionsPeri_(d))]);
  CacheService.getScriptCache().removeAll(ONGLETS_EN_CACHE.map((o) => cleCache_(`onglet|${o}`)).concat(jours));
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

// ---------------------------------------------------------------------------
// Petits utilitaires de texte et de dates
// ---------------------------------------------------------------------------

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

/** Case cochée, « oui », « vrai »… */
function estVrai_(v: unknown): boolean {
  const t = String(v).trim().toLowerCase();
  return v === true || t === 'true' || t === 'vrai' || t === 'oui';
}

/** « Hélène  EXEMPLE » et « helene exemple » donnent la même clé. */
function clePersonne_(nom: string): string {
  return String(nom).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function aujourdhui_(): string {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

/** Calcul de dates en UTC à midi : pas de souci de changement d'heure. */
function ajouterJours_(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function lundiDe_(iso: string): string {
  const jour = new Date(`${iso}T12:00:00Z`).getUTCDay(); // 0 = dimanche
  return ajouterJours_(iso, jour === 0 ? -6 : 1 - jour);
}
