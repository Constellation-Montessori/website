/**
 * Outils pour les administrateurs, à lancer depuis l'éditeur Apps Script :
 * choisir la fonction dans la liste en haut, puis « Exécuter ». Le résultat s'affiche dans le journal.
 *
 *  - verifierClasseur : liste les incohérences (parents, enfants, missions). Ne modifie rien.
 *  - viderCache       : la page relit tout de suite le classeur (sinon : automatique, ou au bout de 10 minutes).
 *  - deconnecterTout  : déconnecte tous les appareils (secret divulgué, changement d'équipe…).
 *  - installerDeclencheurs : (ré)installe les automatismes du classeur ; à lancer une fois après une mise à jour
 *                       qui en ajoute un (ex. : masquer les missions passées à l'ouverture).
 *
 * Pour la mise en place du classeur, voir Migration.ts.
 */

function verifierClasseur(): string {
  verifierLanceDepuisEditeur_();
  viderCacheClasseur_();
  const parents = lireParents_();
  const problemes: string[] = [];

  // Parents
  const vus: Record<string, number> = {};
  for (const p of parents) vus[p.id] = (vus[p.id] || 0) + 1;
  for (const id of Object.keys(vus)) if (vus[id] > 1) problemes.push(`parents : l’id ${id} est utilisé ${vus[id]} fois.`);
  for (const p of parents) {
    if (p.actif && !p.telephone) problemes.push(`parents : ${p.id} (${p.nom}) est actif mais n’a pas de numéro, il ne pourra pas se connecter.`);
    else if (p.telephone && !normaliserTelephone_(p.telephone)) problemes.push(`parents : ${p.id} (${p.nom}), le numéro « ${p.telephone} » semble incomplet.`);
    if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) problemes.push(`parents : ${p.id} (${p.nom}), l’e-mail « ${p.email} » semble incomplet.`);
  }
  const telsVus: Record<string, string> = {};
  for (const p of parents) {
    const tel = normaliserTelephone_(p.telephone);
    if (!p.actif || !tel) continue;
    if (telsVus[tel]) problemes.push(`parents : ${telsVus[tel]} et ${p.id} ont le même numéro (${tel}) : un numéro égale un parent.`);
    telsVus[tel] = p.id;
  }
  const nomsVus: Record<string, string> = {};
  for (const p of parents) {
    const cle = clePersonne_(p.nom);
    if (nomsVus[cle]) problemes.push(`parents : ${nomsVus[cle]} et ${p.id} ont le même nom (${p.nom}) : les heures seraient mélangées.`);
    nomsVus[cle] = p.id;
  }

  // Enfants
  for (const e of lireEnfants_()) {
    if (!e.actif) continue;
    if (!e.parents.length) problemes.push(`enfants : ${e.id} (${e.prenom}) n’a aucun parent.`);
    for (const id of e.parents) {
      const p = parents.find((x) => x.id === id);
      if (!p) problemes.push(`enfants : ${e.id} (${e.prenom}) a pour parent « ${id} », qui n’existe pas dans parents.`);
      else if (!p.actif) problemes.push(`enfants : ${e.id} (${e.prenom}) a pour parent ${id} (${p.nom}), qui est inactif.`);
    }
  }

  // Missions à venir : chaque nom inscrit doit être celui d'un parent (sinon ses heures ne comptent pas).
  const noms = parents.map((p) => p.nom);
  const inconnus: Record<string, string> = {};
  for (const m of missionsAVenir_()) {
    for (const n of m.inscrits) {
      if (!noms.some((x) => memeNom_(n, x))) inconnus[n] = inconnus[n] || `${m.date} ${m.intitule}`;
    }
  }
  for (const n of Object.keys(inconnus)) problemes.push(`missions : « ${n} » (ex. ${inconnus[n]}) ne correspond à aucun nom de l’onglet parents.`);

  const bilan = problemes.length ? `${problemes.length} point(s) à vérifier :\n- ${problemes.join('\n- ')}` : 'Aucun problème trouvé.';
  console.log(bilan);
  return bilan;
}

/** À lancer après une modification faite à la main, si on veut la voir tout de suite dans la page. */
function viderCache(): string {
  verifierLanceDepuisEditeur_();
  viderCacheClasseur_();
  console.log('Cache vidé : la page relira le classeur au prochain chargement.');
  return 'ok';
}

/**
 * Déconnecte TOUS les appareils. Chacun devra redemander un code par SMS.
 * Les données du classeur ne bougent pas.
 */
function deconnecterTout(): string {
  verifierLanceDepuisEditeur_();
  const props = PropertiesService.getScriptProperties();
  const suivante = String(Number(props.getProperty('GENERATION_JETONS') || '1') + 1);
  props.setProperty('GENERATION_JETONS', suivante);
  const bilan = `Tous les appareils sont déconnectés (génération ${suivante}).`;
  console.log(bilan);
  return bilan;
}

// ---------------------------------------------------------------------------
// Vidage automatique du cache
// ---------------------------------------------------------------------------

/**
 * Déclencheur installé par creerClasseurProd : à chaque modification faite à la main dans le classeur
 * (cellule, ligne, onglet…), on vide le cache. La page voit le changement au chargement suivant.
 */
function surModificationClasseur(e: GoogleAppsScript.Events.SheetsOnChange): void {
  if (!e) return; // appel sans événement (ex. : depuis la page) : on ignore
  viderCacheClasseur_();
}

/**
 * Déclencheur « réponse au formulaire de recensement ». Ne fait rien tant que le formulaire n'est pas
 * relié à ce classeur (Formulaire → Réponses → Sélectionner la destination des réponses → ce classeur).
 *
 * Les questions du formulaire, dans l'ordre : Famille, Prénom, E-mail, Téléphone, Missions souhaitées,
 * Disponibilités, Compétences, Fréquence, Remarques (comme l'ancien « Planning des bénévoles »).
 *  - Parent déjà connu (même nom « Prénom FAMILLE ») : ses infos sont mises à jour, la dernière réponse compte.
 *  - Nouveau parent : ajouté avec un nouvel id, « actif » coché, « benevole_valide » DÉCOCHÉ (les administrateurs valident).
 */
function surReponseRecensement(e: GoogleAppsScript.Events.SheetsOnFormSubmit): void {
  if (!e || !e.values) return;
  const [, famille, prenom, email, telephone, missions, disponibilites, competences, frequence, remarques] = e.values.map((v) => String(v || '').trim());
  if (!famille || !prenom) return;
  const nom = `${prenom} ${famille.toUpperCase()}`;
  const infos: Record<string, unknown> = {
    famille, prenom, email: normaliserEmail_(email), telephone: normaliserTelephone_(telephone) || telephone, missions_souhaitees: missions,
    disponibilites, competences, frequence, remarques,
  };
  avecVerrou_(() => {
    const sh = feuille_(ONGLETS.parents);
    const lignes = lireLignes_(ONGLETS.parents);
    const existant = lignes.find((l) => clePersonne_(l.nom) === clePersonne_(nom));
    if (existant) {
      const entetes = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(cleColonne_);
      for (const c of Object.keys(infos)) {
        const i = entetes.indexOf(c);
        if (i !== -1 && infos[c] !== '') sh.getRange(Number(existant._ligne), i + 1).setValue(infos[c]);
      }
    } else {
      const max = lignes.reduce((m, l) => Math.max(m, Number((normaliserId_(l.id).match(/^P(\d+)$/) || [])[1] || 0)), 0);
      ajouterLignes_(ONGLETS.parents, [{ id: 'P' + String(max + 1).padStart(3, '0'), nom, actif: true, benevole_valide: false, ...infos }]);
    }
  });
  viderCacheClasseur_();
}

/**
 * Déclencheur « ouverture du classeur » : masque les missions passées (voir masquerMissionsPassees_).
 * Il tourne à chaque fois que quelqu'un ouvre le fichier dans Google Sheets.
 */
function surOuvertureClasseur(e: GoogleAppsScript.Events.SheetsOnOpen): void {
  if (!e) return;
  masquerMissionsPassees_();
}

/**
 * Filtre sur l'onglet missions : n'affiche que les missions d'aujourd'hui et à venir, et les lignes sans date
 * (pour pouvoir en saisir une nouvelle). Pour revoir les missions passées : Données → Retirer le filtre
 * (ou modifier le filtre de la colonne date) ; il revient à la prochaine ouverture.
 */
function masquerMissionsPassees_(): void {
  const sh = feuille_(ONGLETS.missions);
  const colDate = colonnesMissions_(sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0]).pos.date + 1;
  const lettre = String.fromCharCode(64 + colDate);
  // Formule sans virgule ni point-virgule : elle marche quelle que soit la langue du classeur.
  const critere = SpreadsheetApp.newFilterCriteria()
    .whenFormulaSatisfied(`=($${lettre}2="")+($${lettre}2>=TODAY())`)
    .build();
  const filtre = sh.getFilter() || sh.getRange(1, 1, sh.getMaxRows(), sh.getLastColumn()).createFilter();
  filtre.setColumnFilterCriteria(colDate, critere);
}

/** À lancer depuis l'éditeur : remet en place les automatismes du classeur et masque tout de suite les missions passées. */
function installerDeclencheurs(): string {
  verifierLanceDepuisEditeur_();
  installerDeclencheur_();
  masquerMissionsPassees_();
  const bilan = 'Automatismes installés : vidage du cache, formulaire de recensement, missions passées masquées à l’ouverture.';
  console.log(bilan);
  return bilan;
}

/**
 * Remplace tous les déclencheurs du projet par ceux du classeur de l'appli :
 * surModificationClasseur (modification à la main), surReponseRecensement (formulaire de recensement)
 * et surOuvertureClasseur (masque les missions passées).
 */
function installerDeclencheur_(): void {
  for (const t of ScriptApp.getProjectTriggers()) ScriptApp.deleteTrigger(t);
  const ss = classeur_();
  ScriptApp.newTrigger('surModificationClasseur').forSpreadsheet(ss).onChange().create();
  ScriptApp.newTrigger('surReponseRecensement').forSpreadsheet(ss).onFormSubmit().create();
  ScriptApp.newTrigger('surOuvertureClasseur').forSpreadsheet(ss).onOpen().create();
}

/**
 * Ces fonctions écrivent dans le classeur ou dans les réglages : elles ne doivent pas pouvoir être
 * déclenchées depuis la page web (ouverte à tous). Depuis l'éditeur, Google connaît la personne
 * qui lance le script ; depuis la page web anonyme, non.
 */
function verifierLanceDepuisEditeur_(): void {
  const actif = Session.getActiveUser().getEmail();
  if (!actif || actif !== Session.getEffectiveUser().getEmail()) {
    throw new Error('Cette fonction se lance uniquement depuis l’éditeur Apps Script, par le propriétaire du script.');
  }
}
