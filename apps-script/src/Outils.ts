/**
 * Outils pour les administrateurs, à lancer depuis l'éditeur Apps Script :
 * choisir la fonction dans la liste en haut, puis « Exécuter ». Le résultat s'affiche dans le journal.
 *
 *  - verifierClasseur : liste les incohérences (parents, enfants, cercles, missions). Ne modifie rien.
 *  - scinderMissionsPeriscolaire : coupe chaque soirée 16:15–18:15 en deux lignes (16:15–17:15 et 17:15–18:15).
 *  - viderCache       : la page relit tout de suite le classeur (sinon : automatique, ou au bout de 10 minutes).
 *  - deconnecterTout  : déconnecte tous les appareils (secret divulgué, changement d'équipe…).
 *  - installerDeclencheurs : (ré)installe les automatismes du classeur ; à lancer une fois après une mise à jour
 *                       qui en ajoute un (ex. : masquer les missions passées à l'ouverture).
 *  - creerMissionsRecurrentes : (Recurrentes.ts) crée l'onglet missions_recurrentes, puis les missions qui en découlent.
 *  - installerSite    : crée les clés CLE_SITE et CLE_SITE_DEV qui autorisent le site de l'école à appeler le script,
 *                       et CLE_SYNCHRO_SITE qui autorise le script à pousser l'instantané au site (Synchro.ts).
 *  - synchroniserSite : (Synchro.ts) pousse tout de suite l'instantané au site, pour vérifier la liaison.
 *
 * Pointage du périscolaire (Pointage.ts) et messages Slack (Slack.ts) :
 *  - installerPointage      : crée salaries, peri_pointages, peri_synthese, la colonne encadrant_peri et les réglages,
 *                             repose les formules et les déclencheurs. Relançable.
 *  - recalculerSynthesePeri : recalcule peri_synthese tout de suite (sinon chaque nuit).
 *  - essayerSlack           : envoie un message d'essai dans le canal Slack (propriété SLACK_WEBHOOK_PERI).
 *
 * Gouvernance (Gouvernance.ts) :
 *  - poserGouvernance : crée les onglets des cercles et y inscrit la carte du 27/10/2026. Relançable.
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
    const connus = e.parents.filter((id) => parents.some((x) => x.id === id));
    e.parents.forEach((id, i) => {
      const p = parents.find((x) => x.id === id);
      const saisi = e.parentsSaisis[i] || id;
      if (!p && !connus.length) {
        problemes.push(`enfants : ${e.id} (${e.prenom}) : aucun de ses parents n’est dans l’onglet parents (« ${saisi} » introuvable). `
          + 'Ses parents ne verront pas son périscolaire. Vérifiez l’orthographe, ou mettez l’id P… du parent.');
      } else if (!p) {
        problemes.push(`enfants : ${e.id} (${e.prenom}) : « ${saisi} » n’est pas dans l’onglet parents (sans gravité si ce parent `
          + 'n’a pas de compte : il ne verra simplement pas le périscolaire).');
      } else if (!p.actif) problemes.push(`enfants : ${e.id} (${e.prenom}) a pour parent ${id} (${p.nom}), qui est inactif.`);
    });
  }

  // Gouvernance : pôles, cercles et membres.
  problemes.push(...problemesGouvernance_(parents));

  // Missions à venir : chaque nom inscrit doit être celui d'un parent (sinon ses heures ne comptent pas) ou d'un salarié.
  const noms = parents.map((p) => p.nom).concat(lireSalaries_().map((s) => s.nom));
  const inconnus: Record<string, string> = {};
  for (const m of missionsAVenir_()) {
    for (const n of m.inscrits) {
      if (!noms.some((x) => memeNom_(n, x))) inconnus[n] = inconnus[n] || `${m.date} ${m.intitule}`;
    }
  }
  for (const n of Object.keys(inconnus)) problemes.push(`missions : « ${n} » (ex. ${inconnus[n]}) ne correspond à aucun nom des onglets parents et salaries.`);

  // Soirées de périscolaire à venir : une ligne par heure, et chaque heure a sa jumelle.
  const ecart: Record<string, number> = {};
  for (const m of missionsAVenir_()) {
    const moitie = moitieSoir_(m.type, m.debut, m.fin);
    if (moitie === 'entiere') problemes.push(`missions : ${m.date} « ${m.intitule} » va encore de 16:15 à 18:15. Lancez scinderMissionsPeriscolaire.`);
    else if (moitie) ecart[m.date] = (ecart[m.date] || 0) + (moitie === 'premier' ? 1 : -1);
  }
  for (const date of Object.keys(ecart)) {
    if (ecart[date]) problemes.push(`missions : le ${date}, une heure de périscolaire (16:15–17:15 ou 17:15–18:15) n’a pas sa jumelle.`);
  }

  // Missions « Périscolaire » à venir un jour sans périscolaire (mercredi, week-end) : souvent une date tapée de travers.
  const joursPeri = lireCreneauxPeri_().reduce((js: number[], c) => js.concat(c.jours), []);
  if (joursPeri.length) {
    for (const m of missionsAVenir_()) {
      const jour = new Date(`${m.date}T12:00:00Z`).getUTCDay();
      if (clePersonne_(m.type) === 'periscolaire' && joursPeri.indexOf(jour) === -1) {
        problemes.push(`missions : le ${m.date} (${NOMS_JOURS[jour]}), « ${m.intitule} » ${m.debut}–${m.fin} est une mission `
          + 'Périscolaire un jour sans périscolaire. Date à corriger, ou ligne à supprimer.');
      }
    }
  }

  // Fermeture ajoutée après coup : les missions Périscolaire et Surveillance du midi sans inscrit sont retirées la nuit, les autres sont à régler à la main.
  problemes.push(...missionsFermeesAvecInscrits_());

  problemes.push(...lireModelesMissions_().erreurs);
  problemes.push(...problemesPointage_(telsVus));

  const bilan = problemes.length ? `${problemes.length} point(s) à vérifier :\n- ${problemes.join('\n- ')}` : 'Aucun problème trouvé.';
  console.log(bilan);
  return bilan;
}

/** Salariés et planning d'encadrement (pointage du périscolaire). telsParents : numéro → id du parent. */
function problemesPointage_(telsParents: Record<string, string>): string[] {
  const problemes: string[] = [];
  const salaries = lireSalaries_();
  for (const sal of salaries) {
    if (!/^S\d+$/.test(sal.id)) problemes.push(`salaries : l’id ${sal.id} (${sal.nom}) devrait commencer par S (S001, S002…).`);
    if (salaries.filter((x) => x.id === sal.id).length > 1) problemes.push(`salaries : l’id ${sal.id} est utilisé plusieurs fois.`);
    if (sal.statutInconnu) {
      problemes.push(`salaries : ${sal.id} (${sal.nom}), statut « ${sal.statutInconnu} » inconnu : laissez vide (salarié) ou écrivez « stagiaire ».`);
    }
    if (!sal.actif) continue;
    if (!sal.telephone) problemes.push(`salaries : ${sal.id} (${sal.nom}) est actif mais n’a pas de numéro, il ne pourra pas se connecter.`);
    else if (telsParents[sal.telephone]) {
      problemes.push(`salaries : ${sal.id} (${sal.nom}) a le numéro du parent ${telsParents[sal.telephone]} : c’est le parent qui se connecte. `
        + 'Pour qu’il pointe, cochez encadrant_peri sur sa ligne de parents, ou donnez un autre numéro au salarié.');
    }
  }
  // Encadrement prévu : chaque nom doit correspondre à un encadrant (sinon il n'est pas pré-rempli au pointage).
  const encadrants = encadrantsPeri_(false);
  const sansEncadrant: Record<string, string> = {};
  for (const l of lignesEnCache_(ONGLETS.encadrement)) {
    for (const k of Object.keys(l).filter((x) => /^adulte_\d+$/.test(x))) {
      if (l[k] && !trouverAdulte_(l[k], encadrants)) sansEncadrant[l[k]] = `${l.jour} ${l.creneau}`;
    }
  }
  // Pour chaque nom, on dit ce qui coince : case à cocher, initiale qui ne colle pas, ou personne inconnue.
  const candidats = encadrantsPeri_(true);
  for (const n of Object.keys(sansEncadrant)) {
    const debut = `peri_encadrement : « ${n} » (${sansEncadrant[n]})`;
    const parent = trouverAdulte_(n, candidats);
    if (parent) {
      problemes.push(`${debut} : c'est sans doute ${parent.nom} (${parent.id}), mais la case encadrant_peri n'est pas cochée sur sa ligne de parents.`);
      continue;
    }
    const prenom = clePersonne_(n).replace(/\(.*$/, '').replace(/\./g, ' ').split(/\s+/)[0];
    const memePrenom = candidats.filter((a) => clePersonne_(a.prenom) === prenom);
    if (memePrenom.length) {
      problemes.push(`${debut} : plusieurs personnes ou une initiale qui ne colle pas. Avec ce prénom : `
        + memePrenom.map((a) => `${a.nom} (${a.id}, nom de famille lu : « ${a.nomFamille} »)`).join(', ')
        + '. Écrivez le nom en entier dans le planning, ou corrigez la colonne famille (parents) / nom (salaries).');
    } else {
      problemes.push(`${debut} : aucun parent actif ni salarié ne porte ce prénom. Ajoutez la personne dans salaries `
        + '(actif coché) ou dans parents (encadrant_peri coché), ou corrigez le prénom dans le planning.');
    }
  }
  return problemes;
}

/** Coupe chaque soirée de périscolaire encore sur une ligne (16:15–18:15) en deux. Relançable. */
function scinderMissionsPeriscolaire(): string {
  verifierLanceDepuisEditeur_();
  const faites = scinderSoirees_();
  if (faites.length) signalerModification_();
  const texte = faites.length
    ? `${faites.length} soirée(s) coupée(s) en deux lignes :\n- ${faites.join('\n- ')}`
    : 'Aucune soirée de 16:15 à 18:15 à couper.';
  console.log(texte);
  return texte;
}

// Une soirée de périscolaire est faite de deux missions d'une heure, sur deux lignes.
const DebutSoir = '16:15';
const MilieuSoir = '17:15';
const FinSoir = '18:15';

/** '' si ce n'est pas une heure de soirée de périscolaire. 'entiere' : encore sur une seule ligne. */
function moitieSoir_(type: string, debut: string, fin: string): '' | 'premier' | 'second' | 'entiere' {
  if (clePersonne_(type) !== 'periscolaire') return '';
  if (debut === DebutSoir && fin === MilieuSoir) return 'premier';
  if (debut === MilieuSoir && fin === FinSoir) return 'second';
  if (debut === DebutSoir && fin === FinSoir) return 'entiere';
  return '';
}

/**
 * Ajoute sous chaque soirée encore sur une ligne une copie pour 17:15–18:15. Renvoie les soirées coupées.
 * Un nom va sur les deux lignes, sauf « Camille EXEMPLE (16h15-17h15) » ou « (17h15-18h15) » :
 * seulement sur cette heure, sans l'annotation.
 */
function scinderSoirees_(): string[] {
  const sh = feuille_(ONGLETS.missions);
  const valeurs = sh.getDataRange().getValues();
  const affichage = sh.getDataRange().getDisplayValues();
  const colonnes = colonnesMissions_(affichage[0] || []);
  const faites: string[] = [];
  // Du bas vers le haut : insérer une ligne ne décale pas celles qui restent à traiter.
  for (let i = affichage.length - 1; i >= 1; i--) {
    const m = versMission_(affichage[i], i + 1, colonnes);
    if (!m || moitieSoir_(m.type, m.debut, m.fin) !== 'entiere') continue;
    const premier: string[] = [];
    const second: string[] = [];
    for (const nom of m.inscrits) {
      const note = nom.match(/^(.*\S)\s*\(\s*(\S+)\s*[-–]\s*(\S+)\s*\)$/);
      const heures = note ? `${note[2]}-${note[3]}`.toLowerCase() : '';
      if (heures === '16h15-17h15') premier.push(note![1]);
      else if (heures === '17h15-18h15') second.push(note![1]);
      else { premier.push(nom); second.push(nom); }
    }
    const moitie = (debut: string, fin: string, noms: string[]) => {
      const l = valeurs[i].slice();
      l[colonnes.pos.debut] = debut;
      l[colonnes.pos.fin] = fin;
      colonnes.cases.forEach((c, k) => { l[c] = noms[k] || ''; });
      return l;
    };
    const ligne = i + 1;
    sh.insertRowAfter(ligne);
    sh.getRange(ligne, 1, 1, valeurs[i].length).copyTo(sh.getRange(ligne + 1, 1)); // mise en forme, listes déroulantes
    sh.getRange(ligne, 1, 2, valeurs[i].length).setValues([moitie(DebutSoir, MilieuSoir, premier), moitie(MilieuSoir, FinSoir, second)]);
    faites.unshift(`${m.date} « ${m.intitule} »`);
  }
  return faites;
}

/** À lancer après une modification faite à la main, si on veut la voir tout de suite dans la page. */
function viderCache(): string {
  verifierLanceDepuisEditeur_();
  signalerModification_();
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
  pousserEtat_(); // le site vérifie aussi la génération des jetons
  const bilan = `Tous les appareils sont déconnectés (génération ${suivante}).`;
  console.log(bilan);
  return bilan;
}

/**
 * Crée les trois clés qui relient le script et le site de l'école (Vercel), si elles n'existent pas encore.
 * Relançable : une clé existante n'est jamais changée.
 *  - CLE_SITE     : le site appelle le script (doPost, Code.ts). À copier dans la variable ESPACE_PARENTS_CLE
 *                   de Vercel, environnement « Production ».
 *  - CLE_SITE_DEV : mode dev (aucun SMS, code 000000). À copier seulement dans le fichier .env local
 *                   (et dans « Preview » de Vercel si les prévisualisations sont protégées par mot de passe).
 *  - CLE_SYNCHRO_SITE : le script pousse l'instantané au site (Synchro.ts). À copier dans ESPACE_PARENTS_CLE_SYNCHRO
 *                   (Vercel), avec la propriété URL_SYNCHRO_SITE posée à la main.
 * Les clés ne sont pas écrites dans le journal : les lire dans Paramètres du projet → Propriétés du script.
 * Pour changer une clé (divulguée) : la supprimer des propriétés, relancer installerSite, puis mettre à jour Vercel.
 */
function installerSite(): string {
  verifierLanceDepuisEditeur_();
  const props = PropertiesService.getScriptProperties();
  const crees: string[] = [];
  for (const nom of ['CLE_SITE', 'CLE_SITE_DEV', 'CLE_SYNCHRO_SITE']) {
    if (props.getProperty(nom)) continue;
    props.setProperty(nom, (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
    crees.push(nom);
  }
  const bilan = (crees.length ? `Clés créées : ${crees.join(', ')}. ` : 'Les trois clés existaient déjà. ')
    + 'Les copier depuis Paramètres du projet → Propriétés du script : CLE_SITE dans la variable ESPACE_PARENTS_CLE '
    + '(Vercel, Production) ; CLE_SITE_DEV seulement dans le .env local. ESPACE_PARENTS_URL_SCRIPT = l’adresse /exec du déploiement. '
    + 'Synchro du cache du site : CLE_SYNCHRO_SITE dans ESPACE_PARENTS_CLE_SYNCHRO (Vercel), et ajouter à la main la propriété '
    + 'URL_SYNCHRO_SITE = https://www.ecolemontessorinantes.com/api/espace-parents/synchro (sans elle, rien n’est poussé).';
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
  signalerModification_(); // vide le cache et pousse l'instantané au site (Synchro.ts)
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
  signalerModification_();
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
  const bilan = 'Automatismes installés : vidage du cache, formulaire de recensement, missions passées masquées à l’ouverture, '
    + 'synthèse du périscolaire chaque nuit et à la demande, messages Slack.';
  console.log(bilan);
  return bilan;
}

/**
 * Remplace tous les déclencheurs du projet par ceux du classeur de l'appli :
 * surModificationClasseur (modification à la main), surReponseRecensement (formulaire de recensement),
 * surOuvertureClasseur (masque les missions passées), et pour le périscolaire : surNuitPeri (synthèse chaque nuit),
 * surEditionClasseur (case recalculer_synthese_peri) et surQuartDHeurePeri (messages Slack).
 */
function installerDeclencheur_(): void {
  for (const t of ScriptApp.getProjectTriggers()) ScriptApp.deleteTrigger(t);
  const ss = classeur_();
  ScriptApp.newTrigger('surModificationClasseur').forSpreadsheet(ss).onChange().create();
  ScriptApp.newTrigger('surReponseRecensement').forSpreadsheet(ss).onFormSubmit().create();
  ScriptApp.newTrigger('surOuvertureClasseur').forSpreadsheet(ss).onOpen().create();
  // Pointage du périscolaire : synthèse recalculée chaque nuit, et à la demande (case de parametres).
  ScriptApp.newTrigger('surNuitPeri').timeBased().everyDays(1).atHour(2).inTimezone(TZ).create();
  ScriptApp.newTrigger('surEditionClasseur').forSpreadsheet(ss).onEdit().create();
  // Messages Slack du périscolaire : vérifie tous les quarts d'heure s'il y en a un à envoyer (Slack.ts).
  ScriptApp.newTrigger('surQuartDHeurePeri').timeBased().everyMinutes(15).create();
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
