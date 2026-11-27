/**
 * L'onglet app_parents : LA liste des parents, une ligne par personne.
 *
 *   id | nom | email | actif | benevole_valide
 *
 *  - id              : identifiant court et unique (P001, P002…). C'est lui qu'on écrit dans la colonne
 *                      « parents » de app_enfants : pas de faute de frappe possible sur un nom.
 *  - nom             : le nom affiché dans l'appli. Pour un bénévole, il est écrit tel quel dans les cases
 *                      Bénévole de l'onglet Missions : il doit donc être identique au « Nom affiché »
 *                      de l'onglet Bénévoles (sinon ses heures ne sont pas comptées).
 *  - email           : l'adresse qui reçoit le code de connexion. Deux parents peuvent partager une adresse :
 *                      la page leur demande alors qui est là.
 *  - actif           : case cochée = peut se connecter. Décochée = accès coupé (en 10 minutes au plus).
 *  - benevole_valide : case cochée = peut s'inscrire aux missions (habilité par le bureau).
 *
 * Les colonnes sont retrouvées par leur en-tête (ligne 1) : on peut en ajouter d'autres (téléphone,
 * remarques…), l'appli les ignore et ne les montre jamais.
 */

const ONGLET_PARENTS = 'app_parents';
const ENTETES_PARENTS = ['id', 'nom', 'email', 'actif', 'benevole_valide'];

interface Parent {
  id: string;
  nom: string;
  email: string;
  actif: boolean;
  benevoleValide: boolean;
}

/** Gardé 10 minutes en cache ; vidé dès qu'on modifie app_parents (voir clesCachePourOnglet_). */
function lireParents_(): Parent[] {
  return enCache_('parents', 600, lireParentsSansCache_);
}

function lireParentsSansCache_(): Parent[] {
  const sh = classeur_().getSheetByName(ONGLET_PARENTS);
  if (!sh) return [];
  const valeurs = sh.getDataRange().getDisplayValues();
  const entetes = (valeurs[0] || []).map((e) => clePersonne_(e));
  const col: Record<string, number> = {};
  for (const nom of ENTETES_PARENTS) {
    col[nom] = entetes.indexOf(nom);
    if (col[nom] === -1) {
      throw new Error(`Colonne « ${nom} » introuvable dans l’onglet ${ONGLET_PARENTS}. Lancez installerConnexion : elle ajoute les colonnes manquantes.`);
    }
  }
  return valeurs
    .slice(1)
    .map((l) => ({
      id: normaliserId_(l[col.id]),
      nom: l[col.nom].trim(),
      email: normaliserEmail_(l[col.email]),
      actif: estVrai_(l[col.actif]),
      benevoleValide: estVrai_(l[col.benevole_valide]),
    }))
    .filter((p) => p.id && p.nom);
}

/** Parents ACTIFS liés à cette adresse e-mail (souvent un seul, deux pour un couple qui la partage). */
function parentsDeLEmail_(email: string): Parent[] {
  const e = normaliserEmail_(email);
  return e ? lireParents_().filter((p) => p.actif && p.email === e) : [];
}

/** « p1 » et « P1 » désignent le même parent. */
function normaliserId_(id: string): string {
  return String(id || '').trim().toUpperCase();
}

// ---------------------------------------------------------------------------
// Outils pour le bureau, à lancer depuis l'éditeur Apps Script
// ---------------------------------------------------------------------------

/**
 * Remplit app_parents à partir de l'onglet Bénévoles, une seule fois au démarrage (relancer ne crée pas de doublon) :
 *  1. crée l'onglet app_parents s'il est absent ;
 *  2. ajoute chaque bénévole qui n'y est pas encore (même nom), avec un nouvel id, son e-mail du recensement,
 *     « actif » et « benevole_valide » cochés (comme aujourd'hui : tout bénévole recensé peut s'inscrire) ;
 *  3. dans app_enfants, remplace les NOMS de parents par leurs ids, quand le nom est reconnu.
 * Puis affiche le résultat de verifierParents.
 */
function importerParents(): string {
  verifierLanceDepuisEditeur_();
  const ss = classeur_();
  const preparation = preparerOngletParents_(ss);
  const sh = ss.getSheetByName(ONGLET_PARENTS)!;
  const existants = lireParentsSansCache_();
  const parNom: Record<string, string> = {};
  for (const p of existants) parNom[clePersonne_(p.nom)] = p.id;

  // 1. Bénévoles → app_parents
  let numero = prochainNumero_(existants);
  const nouveaux: Parent[] = [];
  for (const b of benevolesAvecEmail_()) {
    const cle = clePersonne_(b.nom);
    if (parNom[cle]) continue;
    const id = nouvelId_(numero++);
    parNom[cle] = id;
    nouveaux.push({ id, nom: b.nom, email: b.email, actif: true, benevoleValide: true });
  }
  ajouterLignesParents_(sh, nouveaux);

  // 2. app_enfants : noms → ids
  const enfants = ss.getSheetByName(ONGLETS_PERI.enfants);
  let convertis = 0;
  if (enfants && enfants.getLastRow() > 1) {
    const plage = enfants.getRange(2, 5, enfants.getLastRow() - 1, 1); // colonne « parents »
    const lignes = plage.getDisplayValues().map(([cellule]) => {
      const morceaux = cellule.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
      const ids = morceaux.map((m) => {
        if (/^P\d+$/i.test(m)) return normaliserId_(m);
        const id = parNom[clePersonne_(m)];
        if (id) { convertis++; return id; }
        return m; // nom inconnu : laissé tel quel, verifierParents le signale
      });
      return [ids.join(' ; ')];
    });
    plage.setValues(lignes);
  }

  viderClesCache_(toutesLesClesCache_());
  const bilan = preparation + `${nouveaux.length} parent(s) ajouté(s) depuis Bénévoles, ${convertis} nom(s) remplacé(s) par un id dans app_enfants.\n` + verifierParents();
  console.log(bilan);
  return bilan;
}

/**
 * Liste les incohérences entre app_parents, app_enfants et Bénévoles. Ne modifie rien.
 * À lancer après chaque modification importante des listes.
 */
function verifierParents(): string {
  verifierLanceDepuisEditeur_();
  const parents = lireParentsSansCache_();
  const problemes: string[] = [];

  const vus: Record<string, number> = {};
  for (const p of parents) vus[p.id] = (vus[p.id] || 0) + 1;
  for (const id of Object.keys(vus)) if (vus[id] > 1) problemes.push(`L’id ${id} est utilisé ${vus[id]} fois dans app_parents.`);

  for (const p of parents) {
    if (p.actif && !p.email) problemes.push(`${p.id} (${p.nom}) est actif mais n’a pas d’e-mail : il ne pourra pas se connecter.`);
    if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) problemes.push(`${p.id} (${p.nom}) : l’e-mail « ${p.email} » semble incomplet.`);
  }

  // Un bénévole validé écrit son nom dans Missions : il doit être celui de l'onglet Bénévoles.
  const benevoles = listeBenevoles_();
  for (const p of parents) {
    if (p.actif && p.benevoleValide && benevoles.indexOf(p.nom) === -1) {
      problemes.push(`${p.id} (${p.nom}) est bénévole validé, mais ce nom n’est pas exactement dans la colonne « Nom affiché » de Bénévoles : ses inscriptions aux missions seront refusées.`);
    }
  }

  const ids = parents.map((p) => p.id);
  for (const e of lireEnfants_()) {
    if (!e.actif) continue;
    if (!e.parents.length) problemes.push(`L’enfant ${e.id} (${e.prenom}) n’a aucun parent.`);
    for (const id of e.parents) {
      const p = parents.find((x) => x.id === id);
      if (ids.indexOf(id) === -1) problemes.push(`L’enfant ${e.id} (${e.prenom}) a pour parent « ${id} », qui n’existe pas dans app_parents.`);
      else if (p && !p.actif) problemes.push(`L’enfant ${e.id} (${e.prenom}) a pour parent ${id} (${p.nom}), qui est inactif.`);
    }
  }

  const bilan = problemes.length ? `${problemes.length} point(s) à vérifier :\n- ${problemes.join('\n- ')}` : 'Aucun problème trouvé.';
  console.log(bilan);
  return bilan;
}

/**
 * Crée l'onglet app_parents s'il est absent, sinon le met à niveau :
 *  - ajoute à droite les colonnes manquantes (ex. : onglet créé par une version précédente avec nom | email | actif) ;
 *  - donne un id aux lignes qui n'en ont pas ;
 *  - si la colonne actif existait déjà, une case vide valait « oui » : elle est cochée ;
 *  - benevole_valide ajoutée : cochée si le nom est dans l'onglet Bénévoles (même règle que importerParents).
 * Renvoie un court bilan (vide si rien n'a changé).
 */
function preparerOngletParents_(ss: GoogleAppsScript.Spreadsheet.Spreadsheet): string {
  if (creerOnglet_(ss, ONGLET_PARENTS, ENTETES_PARENTS, [])) {
    poserCasesACocher_(ss.getSheetByName(ONGLET_PARENTS)!);
    return `Onglet ${ONGLET_PARENTS} créé.\n`;
  }
  const sh = ss.getSheetByName(ONGLET_PARENTS)!;
  const largeur = Math.max(sh.getLastColumn(), 1);
  const entetes = sh.getRange(1, 1, 1, largeur).getDisplayValues()[0].map((e) => clePersonne_(e));
  while (entetes.length && !entetes[entetes.length - 1]) entetes.pop();
  const ajoutees = ENTETES_PARENTS.filter((e) => entetes.indexOf(e) === -1);
  if (ajoutees.length) {
    sh.getRange(1, entetes.length + 1, 1, ajoutees.length).setValues([ajoutees]).setFontWeight('bold');
    entetes.push(...ajoutees);
  }
  const col = (nom: string) => entetes.indexOf(nom);
  const nbLignes = sh.getLastRow() - 1;
  let idsDonnes = 0;
  if (nbLignes > 0) {
    const plage = sh.getRange(2, 1, nbLignes, entetes.length);
    const lignes = plage.getDisplayValues();
    const benevoles = listeBenevoles_();
    let numero = prochainNumero_(lignes.map((l) => ({ id: normaliserId_(l[col('id')]) } as Parent)));
    for (const l of lignes) {
      if (!l[col('nom')].trim()) continue;
      if (!l[col('id')].trim()) { l[col('id')] = nouvelId_(numero++); idsDonnes++; }
      if (ajoutees.indexOf('actif') === -1) {
        // Ancienne règle : case vide = actif.
        const a = l[col('actif')].trim().toLowerCase();
        if (!a) l[col('actif')] = 'TRUE';
        else if (['non', 'faux', 'false', '0'].indexOf(a) !== -1) l[col('actif')] = 'FALSE';
        else if (['oui', 'vrai', 'true', '1'].indexOf(a) !== -1) l[col('actif')] = 'TRUE';
      } else if (!l[col('actif')].trim()) l[col('actif')] = 'TRUE';
      if (ajoutees.indexOf('benevole_valide') !== -1) l[col('benevole_valide')] = benevoles.indexOf(l[col('nom')].trim()) !== -1 ? 'TRUE' : 'FALSE';
    }
    // Les valeurs TRUE/FALSE en texte deviennent de vraies cases une fois converties en booléens.
    plage.setValues(lignes.map((l) => l.map((x, j) => (j === col('actif') || j === col('benevole_valide')) && (x === 'TRUE' || x === 'FALSE') ? x === 'TRUE' : x)));
  }
  poserCasesACocher_(sh);
  viderClesCache_(['parents']);
  const morceaux: string[] = [];
  if (ajoutees.length) morceaux.push(`colonne(s) ajoutée(s) à ${ONGLET_PARENTS} : ${ajoutees.join(', ')}`);
  if (idsDonnes) morceaux.push(`${idsDonnes} id(s) attribué(s)`);
  return morceaux.length ? `Mise à niveau : ${morceaux.join(' ; ')}.\n` : '';
}

/** actif et benevole_valide en cases à cocher : une règle de validation, pour que les lignes vides restent vides. */
function poserCasesACocher_(sh: GoogleAppsScript.Spreadsheet.Sheet): void {
  const entetes = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getDisplayValues()[0].map((e) => clePersonne_(e));
  const caseACocher = SpreadsheetApp.newDataValidation().requireCheckbox().build();
  for (const nom of ['actif', 'benevole_valide']) {
    const c = entetes.indexOf(nom);
    if (c !== -1) sh.getRange(2, c + 1, 1000, 1).setDataValidation(caseACocher);
  }
}

/** Ajoute des parents juste après la dernière ligne remplie (colonne id), chaque valeur sous son en-tête. */
function ajouterLignesParents_(sh: GoogleAppsScript.Spreadsheet.Sheet, parents: Parent[]): void {
  if (!parents.length) return;
  const largeur = sh.getLastColumn();
  const entetes = sh.getRange(1, 1, 1, largeur).getDisplayValues()[0].map((e) => clePersonne_(e));
  const colId = entetes.indexOf('id');
  const ids = sh.getRange(1, colId + 1, Math.max(sh.getLastRow(), 1), 1).getDisplayValues();
  let derniere = ids.length;
  while (derniere > 1 && !ids[derniere - 1][0].trim()) derniere--;
  const lignes = parents.map((p) => {
    const l: unknown[] = Array(largeur).fill('');
    l[colId] = p.id;
    l[entetes.indexOf('nom')] = p.nom;
    l[entetes.indexOf('email')] = p.email;
    l[entetes.indexOf('actif')] = p.actif;
    l[entetes.indexOf('benevole_valide')] = p.benevoleValide;
    return l;
  });
  sh.getRange(derniere + 1, 1, lignes.length, largeur).setValues(lignes);
}

function nouvelId_(numero: number): string {
  return 'P' + String(numero).padStart(3, '0');
}

/** Prochain numéro libre pour un id « P… ». */
function prochainNumero_(parents: Parent[]): number {
  const max = parents.reduce((m, p) => Math.max(m, Number((p.id.match(/^P(\d+)$/) || [])[1] || 0)), 0);
  return max + 1;
}

/** Bénévoles et leur e-mail du recensement (colonne dont l'en-tête contient « mail »). Pour l'import seulement. */
function benevolesAvecEmail_(): { nom: string; email: string }[] {
  const valeurs = feuille_(CLASSEUR.benevoles).getDataRange().getDisplayValues();
  const entetes = (valeurs[CLASSEUR.ligneEntetes - 1] || []).map((e) => clePersonne_(e));
  const colNom = entetes.indexOf(clePersonne_(CLASSEUR.colonneNomBenevole));
  const colEmail = entetes.findIndex((e) => e.indexOf('mail') !== -1);
  if (colNom === -1) throw new Error(`Colonne « ${CLASSEUR.colonneNomBenevole} » introuvable dans ${CLASSEUR.benevoles}.`);
  const res: { nom: string; email: string }[] = [];
  for (const l of valeurs.slice(CLASSEUR.ligneEntetes)) {
    const nom = l[colNom].trim();
    if (!nom || res.some((r) => clePersonne_(r.nom) === clePersonne_(nom))) continue;
    res.push({ nom, email: colEmail === -1 ? '' : normaliserEmail_(l[colEmail].split(/[;,\s]+/)[0]) });
  }
  return res;
}
