/**
 * Installation des onglets du périscolaire dans un classeur.
 *
 * Fonctions à lancer à la main depuis l'éditeur Apps Script
 * (choisir la fonction dans la liste en haut, puis « Exécuter ») :
 *
 *  - installerPeriscolaire     → pour le VRAI classeur : crée les onglets vides,
 *                                avec leurs en-têtes et les 3 créneaux par défaut.
 *  - installerDemoPeriscolaire → pour un classeur de TEST : même chose, avec en plus
 *                                des enfants fictifs, des inscriptions et les vacances de Noël.
 *  - installerConnexion, puis importerParents (Parents.ts) → l'onglet app_parents ;
 *    verifierParents pour repérer les incohérences ; deconnecterTout en cas de besoin.
 *
 * Pour les installations :
 *  - seuls les onglets absents sont créés : relancer ne casse rien, aucune donnée n'est écrasée ;
 *  - le classeur visé est celui de la propriété de script SHEET_ID ;
 *  - la fonction refuse de tourner si elle est appelée depuis la page web.
 */

const ENTETES_PERI = {
  enfants: ['id', 'prenom', 'nom', 'ambiance', 'parents', 'actif'],
  creneaux: ['code', 'libelle', 'debut', 'fin', 'jours', 'places'],
  inscriptions: ['horodatage', 'date', 'creneau', 'enfant_id', 'statut', 'par', 'maj'],
  fermetures: ['debut', 'fin', 'motif'],
};

/** Créneaux par défaut : lundi, mardi, jeudi et vendredi. Modifiables ensuite dans l'onglet. */
function creneauxParDefaut_(): string[][] {
  const jours = 'lundi, mardi, jeudi, vendredi';
  return [
    ['matin', 'Matin', '08:15', '08:45', jours, ''],
    ['soir1', 'Soir 1', '16:15', '17:15', jours, ''],
    ['soir2', 'Soir 2', '17:15', '18:15', jours, ''],
  ];
}

/** Classeur de production : structure seule, sans aucune donnée fictive. */
function installerPeriscolaire(): string {
  verifierLanceDepuisEditeur_();
  const ss = classeur_();
  const crees: string[] = [];
  if (creerOnglet_(ss, ONGLETS_PERI.enfants, ENTETES_PERI.enfants, [])) crees.push(ONGLETS_PERI.enfants);
  if (creerOnglet_(ss, ONGLETS_PERI.creneaux, ENTETES_PERI.creneaux, creneauxParDefaut_(), [3, 4])) crees.push(ONGLETS_PERI.creneaux);
  if (creerOnglet_(ss, ONGLETS_PERI.inscriptions, ENTETES_PERI.inscriptions, [], [2])) crees.push(ONGLETS_PERI.inscriptions);
  if (creerOnglet_(ss, ONGLETS_PERI.fermetures, ENTETES_PERI.fermetures, [], [1, 2])) crees.push(ONGLETS_PERI.fermetures);
  protegerInscriptions_(ss);
  return bilanInstallation_(ss, crees, 'Remplissez maintenant app_enfants (un enfant par ligne) et app_fermetures (vacances).');
}

/**
 * Classeur de test : structure + enfants fictifs rattachés aux premiers parents de app_parents.
 * Lancer d'abord importerParents. Ajoute aussi un parent fictif non bénévole (P900).
 */
function installerDemoPeriscolaire(): string {
  verifierLanceDepuisEditeur_();
  const ss = classeur_();
  const crees: string[] = [];
  const presents = lireParentsSansCache_().filter((p) => p.actif);
  if (presents.length < 3) throw new Error('Il faut au moins 3 parents actifs dans app_parents : lancez d’abord importerParents.');
  const parents = presents.slice(0, 6).map((p) => p.id);
  if (!presents.some((p) => p.id === 'P900')) {
    ajouterLignesParents_(ss.getSheetByName(ONGLET_PARENTS)!, [{ id: 'P900', nom: 'Parent DÉMO', email: 'parent.demo@example.invalid', actif: true, benevoleValide: false }]);
    viderClesCache_(['parents']);
  }

  // 1. Enfants fictifs, rattachés à un ou deux parents (ids de app_parents).
  const enfants = [
    ['E01', 'Léon', 'Abeille', 'Ambiance 3-6 ans', parents[0], true],
    ['E02', 'Rose', 'Abeille', 'Ambiance 6-12 ans', parents[0], true],
    ['E03', 'Malo', 'Castor', 'Ambiance 3-6 ans', parents[1], true],
    ['E04', 'Iris', 'Écureuil', 'Ambiance 6-12 ans', `${parents[2]} ; ${parents[1]}`, true],
    ['E05', 'Timéo', 'Hérisson', 'Ambiance 3-6 ans', parents[3] || parents[0], true],
    ['E06', 'Nina', 'Libellule', 'Ambiance 6-12 ans', parents[4] || parents[1], true],
    ['E07', 'Sacha', 'Loutre', 'Ambiance 3-6 ans', parents[5] || parents[2], true],
    ['E08', 'Lou', 'Loutre', 'Ambiance 6-12 ans', parents[5] || parents[2], true],
    ['E09', 'Gabin', 'Mésange', 'Ambiance 3-6 ans', parents[3] || parents[0], false],
    // Un parent qui n'est pas bénévole : il ne verra que le périscolaire.
    ['E10', 'Jade', 'Renard', 'Ambiance 6-12 ans', 'P900', true],
  ];
  if (creerOnglet_(ss, ONGLETS_PERI.enfants, ENTETES_PERI.enfants, enfants)) crees.push(ONGLETS_PERI.enfants);

  // 2. Créneaux par défaut.
  if (creerOnglet_(ss, ONGLETS_PERI.creneaux, ENTETES_PERI.creneaux, creneauxParDefaut_(), [3, 4])) crees.push(ONGLETS_PERI.creneaux);

  // 3. Quelques inscriptions sur les 10 prochains jours d'école.
  const inscriptions: unknown[][] = [];
  const maintenant = new Date();
  const jours = prochainsJoursPeri_(10);
  const exemples: [string, string, number[]][] = [
    // enfant, créneau, index des jours d'école concernés
    ['E01', 'soir1', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
    ['E02', 'soir1', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
    ['E02', 'soir2', [0, 2, 4, 6, 8]],
    ['E03', 'matin', [0, 1, 4, 5, 8, 9]],
    ['E04', 'soir1', [1, 3, 5, 7, 9]],
    ['E04', 'soir2', [1, 5, 9]],
    ['E06', 'matin', [2, 3, 6, 7]],
    ['E07', 'soir1', [0, 4, 8]],
    ['E08', 'soir1', [0, 4, 8]],
  ];
  for (const [enfant, creneau, indexJours] of exemples) {
    for (const i of indexJours) {
      if (jours[i]) inscriptions.push([maintenant, jours[i], creneau, enfant, 'present', `${parents[0]} (démo)`, '']);
    }
  }
  if (creerOnglet_(ss, ONGLETS_PERI.inscriptions, ENTETES_PERI.inscriptions, inscriptions, [2])) crees.push(ONGLETS_PERI.inscriptions);

  // 4. Vacances de Noël, pour voir l'affichage d'une semaine fermée.
  const fermetures = [['2026-12-19', '2027-01-03', 'Vacances de Noël (dates à vérifier)']];
  if (creerOnglet_(ss, ONGLETS_PERI.fermetures, ENTETES_PERI.fermetures, fermetures, [1, 2])) crees.push(ONGLETS_PERI.fermetures);

  protegerInscriptions_(ss);
  return bilanInstallation_(ss, crees, `Enfants fictifs rattachés à : ${parents.join(', ')}.`);
}

/**
 * Connexion par e-mail : crée l'onglet app_parents (id | nom | email | actif | benevole_valide) s'il est absent,
 * ou le met à niveau (colonnes manquantes, ids), et crée le secret de signature des jetons. Relancer ne casse rien.
 * Ensuite : lancer importerParents pour le pré-remplir à partir de l'onglet Bénévoles.
 */
function installerConnexion(): string {
  verifierLanceDepuisEditeur_();
  const ss = classeur_();
  const preparation = preparerOngletParents_(ss);
  secretJeton_();
  const bilan = `Classeur « ${ss.getName()} » : ` + (preparation || `onglet ${ONGLET_PARENTS} déjà à jour. `) +
    'Le secret des jetons est en place. Lancez maintenant importerParents.';
  console.log(bilan);
  return bilan;
}

/**
 * Déconnecte TOUS les téléphones (ex. : secret divulgué, changement d'équipe).
 * Chacun devra redemander un code par e-mail. Les données du classeur ne bougent pas.
 */
function deconnecterTout(): string {
  verifierLanceDepuisEditeur_();
  const props = PropertiesService.getScriptProperties();
  const suivante = String(Number(props.getProperty('GENERATION_JETONS') || '1') + 1);
  props.setProperty('GENERATION_JETONS', suivante);
  const bilan = `Tous les téléphones sont déconnectés (génération ${suivante}).`;
  console.log(bilan);
  return bilan;
}

/**
 * À lancer après avoir modifié à la main les bénévoles, les enfants, les créneaux ou les fermetures,
 * pour que la page en tienne compte tout de suite (sinon, c'est automatique au bout de 10 minutes).
 */
function viderCache(): string {
  verifierLanceDepuisEditeur_();
  viderClesCache_(toutesLesClesCache_());
  console.log('Cache vidé : la page relira le classeur au prochain chargement.');
  return 'ok';
}

/**
 * À lancer une fois (et à relancer si SHEET_ID change) : installe les déclencheurs qui vident
 * le cache dès qu'on modifie Bénévoles, app_enfants, app_peri_creneaux ou app_fermetures.
 * Relancer ne crée pas de doublon : les anciens déclencheurs sont remplacés.
 */
function activerViderCacheAuto(): string {
  verifierLanceDepuisEditeur_();
  const gestionnaires = ['surModificationClasseur', 'surChangementClasseur', 'surReponseFormulaire'];
  for (const t of ScriptApp.getProjectTriggers()) {
    if (gestionnaires.indexOf(t.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(t);
  }
  const ss = classeur_();
  ScriptApp.newTrigger('surModificationClasseur').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('surChangementClasseur').forSpreadsheet(ss).onChange().create();
  ScriptApp.newTrigger('surReponseFormulaire').forSpreadsheet(ss).onFormSubmit().create();
  viderClesCache_(toutesLesClesCache_());
  const bilan = `Vidage automatique du cache activé sur « ${ss.getName()} ».`;
  console.log(bilan);
  return bilan;
}

// ---------------------------------------------------------------------------
// Utilitaires d'installation
// ---------------------------------------------------------------------------

/**
 * Ces fonctions écrivent dans le classeur : elles ne doivent pas pouvoir être
 * déclenchées depuis la page web (ouverte à tous). Depuis l'éditeur, Google connaît
 * la personne qui lance le script ; depuis la page web anonyme, non.
 */
function verifierLanceDepuisEditeur_(): void {
  const actif = Session.getActiveUser().getEmail();
  if (!actif || actif !== Session.getEffectiveUser().getEmail()) {
    throw new Error('Cette fonction se lance uniquement depuis l’éditeur Apps Script, par le propriétaire du script.');
  }
}

/** L'onglet des inscriptions n'est écrit que par l'appli : on avertit les humains qui voudraient le modifier. */
function protegerInscriptions_(ss: GoogleAppsScript.Spreadsheet.Spreadsheet): void {
  const sh = ss.getSheetByName(ONGLETS_PERI.inscriptions);
  if (sh && sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length === 0) {
    sh.protect().setDescription('Écrit uniquement par l’appli').setWarningOnly(true);
  }
}

function bilanInstallation_(ss: GoogleAppsScript.Spreadsheet.Spreadsheet, crees: string[], suite: string): string {
  const bilan = crees.length
    ? `Classeur « ${ss.getName()} » : onglets créés : ${crees.join(', ')}. ${suite}`
    : `Classeur « ${ss.getName()} » : les onglets existaient déjà, rien n’a été modifié.`;
  console.log(bilan);
  return bilan;
}

/** Crée l'onglet avec ses en-têtes et ses lignes, s'il n'existe pas. Renvoie false s'il existait déjà. */
function creerOnglet_(
  ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
  nom: string,
  entetes: string[],
  lignes: unknown[][],
  colonnesTexte: number[] = [],
): boolean {
  if (ss.getSheetByName(nom)) return false;
  const sh = ss.insertSheet(nom);
  sh.getRange(1, 1, 1, entetes.length).setValues([entetes]).setFontWeight('bold');
  sh.setFrozenRows(1);
  // Colonnes en texte brut (heures « 16:15 », dates « 2026-12-01 ») : Sheets ne les transforme pas.
  for (const c of colonnesTexte) sh.getRange(2, c, Math.max(lignes.length, 500), 1).setNumberFormat('@');
  if (lignes.length) sh.getRange(2, 1, lignes.length, entetes.length).setValues(lignes);
  sh.autoResizeColumns(1, entetes.length);
  return true;
}

/** Les n prochains jours de périscolaire (lundi, mardi, jeudi, vendredi), au format yyyy-MM-dd. */
function prochainsJoursPeri_(n: number): string[] {
  const res: string[] = [];
  let jour = aujourdhui_();
  while (res.length < n) {
    jour = ajouterJours_(jour, 1);
    if ([1, 2, 4, 5].indexOf(new Date(`${jour}T12:00:00Z`).getUTCDay()) !== -1) res.push(jour);
  }
  return res;
}
