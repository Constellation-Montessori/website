/**
 * Passage au classeur de prod, en trois fonctions à lancer depuis l'éditeur Apps Script,
 * AVEC LE COMPTE DE L'ASSOCIATION (le classeur créé lui appartiendra) :
 *
 *  1. creerClasseurProd  : crée un classeur neuf « Espace parents · Les Petons dans l’Herbe »,
 *                          avec tous ses onglets, et le note dans la propriété CLASSEUR_ID.
 *  2. migrerDonnees      : remplit ce classeur à partir des anciens fichiers (voir plus bas).
 *                          Relançable autant de fois qu'on veut : chaque lancement REMPLACE le contenu
 *                          du nouveau classeur. À relancer juste avant la mise en ligne.
 *  3. terminerMigration  : à lancer le jour de la mise en ligne. Bloque migrerDonnees (pour ne jamais
 *                          écraser les vraies données), puis il reste à déployer la nouvelle version.
 *
 * Propriétés du script utilisées par migrerDonnees :
 *  - ANCIEN_CLASSEUR_ID : le « Planning des bénévoles » actuel. On y prend les missions de l'année
 *                         scolaire (onglet Missions) et les bénévoles (onglet Bénévoles).
 *  - SHEET_ID           : le classeur du pilote (facultatif). On y prend app_parents, app_enfants,
 *                         app_peri_creneaux, app_fermetures et les inscriptions à venir du périscolaire.
 *                         S'il n'y en a pas, on les cherche dans l'ancien classeur.
 *
 * Après la mise en ligne, ce fichier ne sert plus : on pourra le supprimer.
 */

/** Réglages par défaut (onglet parametres). Ceux de l'ancien classeur les remplacent à la migration. */
const PARAMETRES_PAR_DEFAUT = [
  { parametre: 'engagement_famille_h', valeur: 20, remarque: 'Heures de bénévolat attendues par famille et par an' },
  { parametre: 'semaines_periscolaire', valeur: 36, remarque: 'Semaines de périscolaire par an (pour les heures d’encadrement)' },
  { parametre: 'url_recensement_periscolaire', valeur: '', remarque: 'Classeur du recensement périscolaire (onglet Encadrement)' },
];

/** Créneaux par défaut : lundi, mardi, jeudi et vendredi. Modifiables ensuite dans l'onglet. */
const CRENEAUX_PAR_DEFAUT = [
  { code: 'matin', libelle: 'Matin', debut: '08:15', fin: '08:45', jours: 'lundi, mardi, jeudi, vendredi' },
  { code: 'soir1', libelle: 'Soir 1', debut: '16:15', fin: '17:15', jours: 'lundi, mardi, jeudi, vendredi' },
  { code: 'soir2', libelle: 'Soir 2', debut: '17:15', fin: '18:15', jours: 'lundi, mardi, jeudi, vendredi' },
];

// ---------------------------------------------------------------------------
// 1. Création du classeur
// ---------------------------------------------------------------------------

function creerClasseurProd(): string {
  verifierLanceDepuisEditeur_();
  const props = PropertiesService.getScriptProperties();
  const existant = props.getProperty('CLASSEUR_ID');
  if (existant) {
    let url = '';
    try { url = SpreadsheetApp.openById(existant).getUrl(); } catch (e) { /* supprimé entre-temps */ }
    if (url) throw new Error(`Un classeur existe déjà : ${url}\nPour en créer un autre, supprimez d’abord la propriété CLASSEUR_ID.`);
  }

  const ss = SpreadsheetApp.create('Espace parents · Les Petons dans l’Herbe');
  ss.setSpreadsheetLocale('fr_FR');
  ss.setSpreadsheetTimeZone(TZ);
  const premier = ss.getSheets()[0];

  // missions
  const missions = nouvelOnglet_(ss, ONGLETS.missions, premier);
  formaterColonne_(missions, ONGLETS.missions, 'date', 'ddd dd/mm/yyyy');
  formaterColonne_(missions, ONGLETS.missions, 'debut', '@');
  formaterColonne_(missions, ONGLETS.missions, 'fin', '@');

  // parents, enfants
  const parents = nouvelOnglet_(ss, ONGLETS.parents);
  formaterColonne_(parents, ONGLETS.parents, 'telephone', '@');
  casesACocher_(parents, ONGLETS.parents, ['actif', 'benevole_valide', 'encadrant_peri']);
  // Cases benevole_N des missions : liste déroulante des noms de l'onglet parents (un nom annoté reste accepté).
  // Posée APRÈS la création de l'onglet parents, sinon la plage n'existe pas encore.
  const colNom = lettre_(ONGLETS.parents, 'nom');
  const listeNoms = SpreadsheetApp.newDataValidation()
    .requireValueInRange(parents.getRange(`${colNom}2:${colNom}`), true)
    .setAllowInvalid(true)
    .build();
  for (const c of COLONNES.missions.filter((x) => CASE_BENEVOLE.test(x))) plageColonne_(missions, ONGLETS.missions, c).setDataValidation(listeNoms);
  const enfants = nouvelOnglet_(ss, ONGLETS.enfants);
  casesACocher_(enfants, ONGLETS.enfants, ['actif']);

  // périscolaire
  const creneaux = nouvelOnglet_(ss, ONGLETS.creneaux);
  formaterColonne_(creneaux, ONGLETS.creneaux, 'debut', '@');
  formaterColonne_(creneaux, ONGLETS.creneaux, 'fin', '@');
  ecrireLignes_(creneaux, ONGLETS.creneaux, CRENEAUX_PAR_DEFAUT);
  const inscriptions = nouvelOnglet_(ss, ONGLETS.inscriptions);
  formaterColonne_(inscriptions, ONGLETS.inscriptions, 'date', '@');
  inscriptions.protect().setDescription('Écrit uniquement par l’appli').setWarningOnly(true);
  const fermetures = nouvelOnglet_(ss, ONGLETS.fermetures);
  formaterColonne_(fermetures, ONGLETS.fermetures, 'debut', 'dd/mm/yyyy');
  formaterColonne_(fermetures, ONGLETS.fermetures, 'fin', 'dd/mm/yyyy');

  // encadrement du périscolaire par les adultes (importé du classeur de recensement périscolaire)
  const encadrement = nouvelOnglet_(ss, ONGLETS.encadrement);
  encadrement.getRange('A1').setNote('Colonnes A à G importées du classeur de recensement périscolaire (lien dans parametres). Seule la colonne duree_h se remplit à la main.');

  // paramètres
  const parametres = nouvelOnglet_(ss, ONGLETS.parametres);
  ecrireLignes_(parametres, ONGLETS.parametres, PARAMETRES_PAR_DEFAUT);

  // heures (formules), journal
  const heures = nouvelOnglet_(ss, ONGLETS.heures);
  heures.protect().setDescription('Calculé automatiquement').setWarningOnly(true);
  classeurOuvert_ = ss;
  // pointage du périscolaire : salaries, peri_pointages, peri_synthese et leurs réglages (avant les formules)
  creerOngletsPointage_(ss);
  poserFormules_();
  const journal = nouvelOnglet_(ss, ONGLETS.journal);
  journal.protect().setDescription('Écrit uniquement par l’appli').setWarningOnly(true);

  props.setProperty('CLASSEUR_ID', ss.getId());
  installerDeclencheur_();
  const bilan = `Classeur créé : ${ss.getUrl()}\nIl est privé (partagé avec personne). Lancez maintenant migrerDonnees.`;
  console.log(bilan);
  return bilan;
}

/**
 * Toutes les formules du classeur, reposées à chaque migration. Même calcul que l'ancien « Planning des bénévoles » :
 *
 * peri_encadrement (A2) : les créneaux d'encadrement importés du classeur de recensement périscolaire
 *   (onglet Encadrement, lignes 5 à 16 : jour, créneau, horaires, adultes nécessaires, adultes 1 à 3).
 *
 * heures, une ligne par parent actif :
 *  - heures_missions       : durée des missions de l'année scolaire (depuis le 1er septembre, passées et à venir)
 *                            où figure le nom (aussi s'il est annoté : « Camille EXEMPLE (16h15-17h15) ») ;
 *  - heures_periscolaire   : dont permanences de périscolaire (missions dont le type contient « périscolaire »),
 *                            déjà comptées dans heures_missions : pour information. Les heures pointées au pointage
 *                            ne s'ajoutent pas (elles servent au suivi et à la facturation : pas de double comptage) ;
 *  - total_benevole        : heures_missions ;
 *  - total_famille         : somme des total_benevole de la même famille ;
 *  - engagement_famille    : le paramètre engagement_famille_h ;
 *  - reste_a_faire_famille : engagement − total famille (0 au minimum).
 */
function poserFormules_(): void {
  const col = (onglet: string, c: string) => `${onglet}!$${lettre_(onglet, c)}$2:$${lettre_(onglet, c)}`;
  const p = (c: string) => col(ONGLETS.parents, c);
  const m = (c: string) => col(ONGLETS.missions, c);
  const param = (nom: string) => `VLOOKUP("${nom}",${ONGLETS.parametres}!$A:$B,2,FALSE)`;

  poserFormule_(feuille_(ONGLETS.encadrement).getRange('A2'),
    `=IFERROR(CHOOSECOLS(IMPORTRANGE(${param('url_recensement_periscolaire')},"Encadrement!A5:N16"),1,2,3,11,12,13,14),"")`);

  const present = '((' + COLONNES.missions.filter((c) => CASE_BENEVOLE.test(c))
    .map((c) => `(${m(c)}=n)+(LEFT(${m(c)},LEN(n)+1)=n&" ")`).join('+') + ')>0)';
  const duree = `IFERROR(VALUE(${m('fin')})-VALUE(${m('debut')}),0)`;
  const anneeScolaire = `(${m('date')}>=DATE(YEAR(TODAY())-(MONTH(TODAY())<9),9,1))`;
  // « riscolaire » : trouve « Périscolaire », « Accueil périscolaire », « periscolaire »… (avec ou sans accent).
  const periscolaire = `ISNUMBER(SEARCH("riscolaire",${m('type')}))`;

  const h = feuille_(ONGLETS.heures);
  const formules: Record<string, string> = {
    nom: `=IFERROR(SORT(FILTER(${p('nom')},${p('nom')}<>"",${p('actif')}=TRUE)),"")`,
    famille: `=MAP(A2:A,LAMBDA(n,IF(n="","",IFERROR(INDEX(FILTER(${p('famille')},${p('nom')}=n),1),""))))`,
    heures_missions: `=MAP(A2:A,LAMBDA(n,IF(n="","",ROUND(24*SUMPRODUCT(${anneeScolaire}*${present}*${duree}),2))))`,
    heures_periscolaire: `=MAP(A2:A,LAMBDA(n,IF(n="","",ROUND(24*SUMPRODUCT(${anneeScolaire}*${present}*${duree}*${periscolaire}),2))))`,
    total_benevole: '=MAP(C2:C,LAMBDA(c,IF(c="","",c)))',
    total_famille: '=MAP(B2:B,E2:E,LAMBDA(f,t,IF(t="","",IF(f="",t,SUMIF(B2:B,f,E2:E)))))',
    engagement_famille: `=MAP(E2:E,LAMBDA(t,IF(t="","",${param('engagement_famille_h')})))`,
    reste_a_faire_famille: '=MAP(F2:F,G2:G,LAMBDA(t,g,IF(t="","",MAX(0,g-t))))',
  };
  for (const c of COLONNES.heures) poserFormule_(h.getRange(`${lettre_(ONGLETS.heures, c)}2`), formules[c]);
}

/**
 * Pose une formule écrite avec des virgules. Si Sheets ne la comprend pas (#ERROR!, ex. classeur en français
 * qui attend des points-virgules), on la repose avec des « ; ». Nos formules n'ont aucune virgule dans un texte.
 */
function poserFormule_(cellule: GoogleAppsScript.Spreadsheet.Range, formule: string): void {
  cellule.setFormula(formule);
  SpreadsheetApp.flush();
  if (cellule.getDisplayValue() === '#ERROR!') cellule.setFormula(formule.replace(/,/g, ';'));
}

// ---------------------------------------------------------------------------
// 2. Copie des données
// ---------------------------------------------------------------------------

function migrerDonnees(): string {
  verifierLanceDepuisEditeur_();
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIGRATION_TERMINEE')) {
    throw new Error('La migration est terminée : relancer migrerDonnees écraserait les vraies données. (Propriété MIGRATION_TERMINEE.)');
  }
  const idAncien = props.getProperty('ANCIEN_CLASSEUR_ID');
  if (!idAncien) throw new Error('Renseignez d’abord la propriété ANCIEN_CLASSEUR_ID (l’ID du « Planning des bénévoles »).');
  const cible = classeur_();
  const idPilote = props.getProperty('SHEET_ID');
  if (cible.getId() === idAncien || cible.getId() === idPilote) throw new Error('CLASSEUR_ID doit être le NOUVEAU classeur, pas un ancien.');
  const ancien = SpreadsheetApp.openById(idAncien);
  const pilote = idPilote && idPilote !== idAncien ? SpreadsheetApp.openById(idPilote) : null;
  /** Onglet app_* : celui du pilote s'il a des données, sinon celui de l'ancien classeur. */
  const source = (onglet: string) => {
    const duPilote = pilote ? lireAncien_(pilote, onglet, 1) : [];
    return duPilote.length ? duPilote : lireAncien_(ancien, onglet, 1);
  };
  const bilan: string[] = [];

  // Parents : ceux du pilote, puis les bénévoles de l'ancien classeur qui n'y sont pas encore.
  // Les infos du recensement (famille, téléphone, souhaits…) viennent de l'onglet Bénévoles.
  const parents: Record<string, unknown>[] = source('app_parents').filter((l) => l.id && l.nom).map((l) => ({
    id: normaliserId_(l.id), nom: l.nom, email: normaliserEmail_(l.email), telephone: normaliserTelephone_(l.telephone) || l.telephone || '', actif: estVrai_(l.actif), benevole_valide: estVrai_(l.benevole_valide),
  }));
  const deja = parents.length;
  const parNom: Record<string, Record<string, unknown>> = {};
  for (const p of parents) parNom[clePersonne_(String(p.nom))] = p;
  let numero = parents.reduce((max, p) => Math.max(max, Number((String(p.id).match(/^P(\d+)$/) || [])[1] || 0)), 0) + 1;
  for (const b of lireAncien_(ancien, 'Bénévoles', 5)) {
    const nom = b.nom_affiche;
    if (!nom) continue;
    const colEmail = Object.keys(b).find((k) => k.indexOf('mail') !== -1);
    const tel = normaliserTelephone_(b.telephone) || b.telephone || '';
    const recensement = {
      famille: b.famille || '', prenom: b.prenom || '', ...(tel ? { telephone: tel } : {}),
      missions_souhaitees: b.missions_souhaitees || '', disponibilites: b.disponibilites || '',
      competences: b.competences || '', frequence: b.frequence || '', remarques: b.remarques || '',
    };
    const existant = parNom[clePersonne_(nom)];
    if (existant) { Object.assign(existant, recensement); continue; }
    const p: Record<string, unknown> = {
      id: 'P' + String(numero++).padStart(3, '0'), nom,
      email: colEmail ? normaliserEmail_(b[colEmail].split(/[;,\s]+/)[0]) : '', telephone: tel,
      // Comme aujourd'hui : tout bénévole recensé peut s'inscrire. Les administrateurs décochent ensuite au cas par cas.
      actif: true, benevole_valide: true, ...recensement,
    };
    parNom[clePersonne_(nom)] = p;
    parents.push(p);
  }
  formaterColonne_(cible.getSheetByName(ONGLETS.parents)!, ONGLETS.parents, 'telephone', '@');
  remplacer_(cible, ONGLETS.parents, parents);
  bilan.push(`parents : ${parents.length} (${deja} du pilote, ${parents.length - deja} ajoutés depuis Bénévoles)`);

  // Paramètres : ceux de l'onglet Paramètres de l'ancien classeur, retrouvés par leur libellé.
  const anciensParametres = ancien.getSheetByName('Paramètres');
  const reglages = [...PARAMETRES_PAR_DEFAUT, ...PARAMETRES_POINTAGE].map((r) => ({ ...r }));
  if (anciensParametres) {
    const libelles: [string, RegExp][] = [
      ['engagement_famille_h', /engagement/i], ['semaines_periscolaire', /semaines/i], ['url_recensement_periscolaire', /url.*recensement/i],
    ];
    for (const l of anciensParametres.getDataRange().getDisplayValues()) {
      for (const [cle, motif] of libelles) {
        const r = reglages.find((x) => x.parametre === cle)!;
        if (motif.test(l[0]) && l[1].trim()) r.valeur = /^\d+([.,]\d+)?$/.test(l[1].trim()) ? Number(l[1].replace(',', '.')) : l[1].trim();
      }
    }
  }
  remplacer_(cible, ONGLETS.parametres, reglages);
  bilan.push(`paramètres : ${reglages.map((r) => `${r.parametre} = ${r.valeur || '(vide)'}`).join(', ')}`);

  // Encadrement du périscolaire : les colonnes A à G sont importées (formule) ; on recopie seulement les durées.
  const durees = lireAncien_(ancien, 'Périscolaire', 5)
    .map((l) => { const k = Object.keys(l).find((x) => x.indexOf('duree') === 0); return k ? l[k] : ''; })
    .filter((d) => d !== '')
    .map((d) => [Number(d.replace(',', '.')) || 0]);
  const enc = feuille_(ONGLETS.encadrement);
  const colDuree = COLONNES[ONGLETS.encadrement].indexOf('duree_h') + 1;
  enc.getRange(2, colDuree, 100, 1).clearContent();
  if (durees.length) enc.getRange(2, colDuree, durees.length, 1).setValues(durees);
  bilan.push(`encadrement périscolaire : ${durees.length} durées de créneaux`);

  // Enfants : les noms de parents éventuels sont remplacés par leurs ids.
  const enfants = source('app_enfants').filter((l) => l.id).map((l) => ({
    id: l.id, prenom: l.prenom, nom: l.nom, ambiance: l.ambiance, actif: estVrai_(l.actif),
    parents: l.parents.split(/[;,]/).map((x) => x.trim()).filter(Boolean)
      .map((x) => (/^P\d+$/i.test(x) ? normaliserId_(x) : String((parNom[clePersonne_(x)] || { id: x }).id))).join(' ; '),
  }));
  remplacer_(cible, ONGLETS.enfants, enfants);
  bilan.push(`enfants : ${enfants.length}`);

  // Créneaux et fermetures
  const creneaux = source('app_peri_creneaux').filter((l) => l.code)
    .map((l) => ({ code: l.code, libelle: l.libelle, debut: heure_(l.debut), fin: heure_(l.fin), jours: l.jours }));
  remplacer_(cible, ONGLETS.creneaux, creneaux.length ? creneaux : CRENEAUX_PAR_DEFAUT);
  const fermetures = source('app_fermetures').filter((l) => dateIso_(l.debut))
    .map((l) => ({ debut: versDate_(dateIso_(l.debut)), fin: versDate_(dateIso_(l.fin) || dateIso_(l.debut)), motif: l.motif }));
  remplacer_(cible, ONGLETS.fermetures, fermetures);
  bilan.push(`créneaux : ${creneaux.length || CRENEAUX_PAR_DEFAUT.length}, fermetures : ${fermetures.length}`);

  // Inscriptions au périscolaire : seulement l'état final des jours à venir (la dernière ligne gagne).
  const etat: Record<string, Ligne> = {};
  for (const l of source('app_peri_inscriptions')) etat[`${dateIso_(l.date)}|${l.creneau}|${l.enfant_id}`] = l;
  const aujourdhui = aujourdhui_();
  const maintenant = new Date();
  const inscriptions = Object.keys(etat).map((k) => etat[k])
    .filter((l) => dateIso_(l.date) >= aujourdhui && ['present', 'active'].indexOf(l.statut.toLowerCase()) !== -1)
    .map((l) => ({ horodatage: maintenant, date: dateIso_(l.date), creneau: l.creneau, enfant_id: l.enfant_id, statut: 'present', par: 'migration' }));
  remplacer_(cible, ONGLETS.inscriptions, inscriptions);
  bilan.push(`inscriptions au périscolaire à venir : ${inscriptions.length}`);

  // Missions de l'année scolaire (les passées servent au calcul des heures).
  const debutAnnee = rentreeScolaire_(aujourdhui);
  const missions = lireAncien_(ancien, 'Missions', 5)
    .filter((l) => dateIso_(l.date) >= debutAnnee)
    .map((l) => {
      const o: Record<string, unknown> = {};
      for (const c of COLONNES.missions) o[c] = l[c] || '';
      o.date = versDate_(dateIso_(l.date));
      o.debut = heure_(l.debut);
      o.fin = heure_(l.fin);
      return o;
    })
    .sort((a, b) => (a.date as Date).getTime() - (b.date as Date).getTime());
  remplacer_(cible, ONGLETS.missions, missions);
  // Les missions récurrentes viennent d'être effacées avec le reste : la nuit prochaine, l'appli les recrée.
  const recurrentes = cible.getSheetByName(ONGLETS.recurrentes);
  if (recurrentes) plageColonne_(recurrentes, ONGLETS.recurrentes, 'cree_jusqu_au').clearContent();
  const soirees = scinderSoirees_().length;
  masquerMissionsPassees_();
  bilan.push(`missions depuis le ${debutAnnee} : ${missions.length} (+ ${soirees} soirée(s) de périscolaire coupée(s) en deux lignes)`);

  // Formules (encadrement, heures) reposées à chaque migration.
  poserFormules_();
  bilan.push('formules des onglets peri_encadrement et heures reposées');

  signalerModification_();
  const texte = `Migration vers « ${cible.getName()} » :\n- ${bilan.join('\n- ')}\n\n${verifierClasseur()}`;
  console.log(texte);
  return texte;
}

// ---------------------------------------------------------------------------
// 3. Fin de la migration
// ---------------------------------------------------------------------------

function terminerMigration(): string {
  verifierLanceDepuisEditeur_();
  const props = PropertiesService.getScriptProperties();
  props.setProperty('MIGRATION_TERMINEE', Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'));
  installerDeclencheur_();
  signalerModification_();
  const bilan = `Migration terminée : migrerDonnees est désormais bloquée.\n` +
    'Il reste à déployer la nouvelle version (Déployer → Gérer les déploiements → modifier → Nouvelle version), ' +
    'puis à supprimer les propriétés SHEET_ID et ANCIEN_CLASSEUR_ID.';
  console.log(bilan);
  return bilan;
}

// ---------------------------------------------------------------------------
// Utilitaires
// ---------------------------------------------------------------------------

/** Lignes d'un onglet d'un ANCIEN classeur, chaque valeur sous la clé de son en-tête (« Nom affiché » → nom_affiche). */
function lireAncien_(ss: GoogleAppsScript.Spreadsheet.Spreadsheet, onglet: string, ligneEntetes: number): Ligne[] {
  const sh = ss.getSheetByName(onglet);
  if (!sh) return [];
  const valeurs = sh.getDataRange().getDisplayValues();
  const cles = (valeurs[ligneEntetes - 1] || []).map(cleColonne_);
  return valeurs.slice(ligneEntetes)
    .filter((l) => l.some((x) => x.trim() !== ''))
    .map((l, i) => {
      const o = { _ligne: String(ligneEntetes + i + 1) } as Ligne;
      cles.forEach((c, j) => { if (c && o[c] === undefined) o[c] = (l[j] || '').trim(); });
      return o;
    });
}

/** Remplace toutes les lignes de données d'un onglet du nouveau classeur (les en-têtes et les mises en forme restent). */
function remplacer_(ss: GoogleAppsScript.Spreadsheet.Spreadsheet, onglet: string, objets: Record<string, unknown>[]): void {
  const sh = ss.getSheetByName(onglet);
  if (!sh) throw new Error(`Onglet ${onglet} absent du nouveau classeur.`);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
  ecrireLignes_(sh, onglet, objets);
}

function ecrireLignes_(sh: GoogleAppsScript.Spreadsheet.Sheet, onglet: string, objets: Record<string, unknown>[]): void {
  if (!objets.length) return;
  const entetes = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(cleColonne_);
  positions_(entetes, onglet, COLONNES[onglet]);
  sh.getRange(2, 1, objets.length, entetes.length).setValues(objets.map((o) => entetes.map((c) => (o[c] === undefined ? '' : o[c]))));
}

/** Crée un onglet (ou renomme le premier onglet du fichier) avec ses en-têtes en gras et figés. */
function nouvelOnglet_(ss: GoogleAppsScript.Spreadsheet.Spreadsheet, nom: string, existant?: GoogleAppsScript.Spreadsheet.Sheet): GoogleAppsScript.Spreadsheet.Sheet {
  const sh = existant ? existant.setName(nom) : ss.insertSheet(nom);
  const entetes = COLONNES[nom];
  sh.getRange(1, 1, 1, entetes.length).setValues([entetes]).setFontWeight('bold');
  sh.setFrozenRows(1);
  return sh;
}

/** Lettre de colonne (A, B…) d'après l'ordre de création des colonnes. */
function lettre_(onglet: string, colonne: string): string {
  return String.fromCharCode(65 + COLONNES[onglet].indexOf(colonne));
}

function plageColonne_(sh: GoogleAppsScript.Spreadsheet.Sheet, onglet: string, colonne: string): GoogleAppsScript.Spreadsheet.Range {
  return sh.getRange(2, COLONNES[onglet].indexOf(colonne) + 1, 1000, 1);
}

function formaterColonne_(sh: GoogleAppsScript.Spreadsheet.Sheet, onglet: string, colonne: string, format: string): void {
  plageColonne_(sh, onglet, colonne).setNumberFormat(format);
}

/** Cases à cocher par règle de validation : les lignes vides restent vides. */
function casesACocher_(sh: GoogleAppsScript.Spreadsheet.Sheet, onglet: string, colonnes: string[]): void {
  const regle = SpreadsheetApp.newDataValidation().requireCheckbox().build();
  for (const c of colonnes) plageColonne_(sh, onglet, c).setDataValidation(regle);
}

/** « 2026-12-07 » → vraie date (midi à Paris, pour éviter tout décalage de jour). */
function versDate_(iso: string): Date | string {
  return iso ? Utilities.parseDate(`${iso} 12:00`, TZ, 'yyyy-MM-dd HH:mm') : '';
}

/** Le 1er septembre de l'année scolaire en cours. */
function rentreeScolaire_(iso: string): string {
  const annee = Number(iso.slice(0, 4));
  return Number(iso.slice(5, 7)) >= 9 ? `${annee}-09-01` : `${annee - 1}-09-01`;
}
