/**
 * Espace parents — Les Petons dans l'Herbe
 *
 * Web App Google Apps Script posée sur le classeur de l'appli (voir Classeur.ts).
 * Les parents s'inscrivent aux missions (onglet missions) et inscrivent leurs enfants
 * au périscolaire (Peri.ts). Le classeur reste la source de vérité : les administrateurs peuvent
 * tout lire et tout corriger à la main.
 *
 * La page est ouverte à tous (pas besoin de compte Google), mais rien n'est montré
 * ni modifié sans connexion : code reçu par SMS, puis JWT signé (voir Connexion.ts).
 * Chaque fonction appelée par la page reçoit ce jeton en premier argument.
 *
 * Les fonctions dont le nom finit par _ sont privées : la page ne peut pas les appeler.
 */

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

/** Une personne connectée et ses droits (calculés par identifier_, voir Connexion.ts). */
interface Personne {
  id: string;
  nom: string;
  benevole: boolean; // missions (bénévoles validés et salariés)
  parent: boolean; // périscolaire de ses enfants
  salarie: boolean; // salarié du périscolaire (onglet salaries)
  stagiaire: boolean; // stagiaire du périscolaire (onglet salaries, statut « stagiaire »)
  encadrant: boolean; // pointage du périscolaire
  admin: boolean; // corrige les pointages des jours passés ; gère les missions (créer, modifier, annuler, désigner)
  referent: boolean; // gère les missions comme un admin (ligne « referents » de parametres), sans le reste
}

// ---------------------------------------------------------------------------
// Point d'entrée web
// ---------------------------------------------------------------------------

/** Adresse de l'Espace parents sur le site de l'école (la page vit désormais là-bas). */
const URL_ESPACE_PARENTS = 'https://www.ecolemontessorinantes.com/espace-parents';

/**
 * L'adresse /exec, ouverte dans un navigateur (ancien lien, ancien QR code), renvoie vers l'Espace parents du site.
 * La page Apps Script est dans un cadre Google : le lien ouvre la fenêtre entière (target _top), et le script
 * essaie d'y aller tout seul (certains navigateurs le bloquent : le lien reste alors à toucher).
 */
function doGet(): GoogleAppsScript.HTML.HtmlOutput {
  const html = `<p style="font-family:sans-serif;font-size:1.1rem;padding:24px">L’Espace parents a déménagé sur le site de l’école :
    <a href="${URL_ESPACE_PARENTS}" target="_top">${URL_ESPACE_PARENTS}</a></p>
    <script>try { window.top.location.href = ${JSON.stringify(URL_ESPACE_PARENTS)}; } catch (e) {}</script>`;
  return HtmlService.createHtmlOutput(html)
    .setTitle('Espace parents · Les Petons')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ---------------------------------------------------------------------------
// API appelée par le site (doPost)
// ---------------------------------------------------------------------------

/**
 * Fonctions de la page, que le site fait tourner sur SA COPIE du classeur (src/lib/espace-parents/moteur.ts) :
 * elles ne sont jamais appelées ici. Leurs écritures arrivent ensuite par appliquerOperations.
 * La table est construite à l'appel : les fonctions des autres fichiers n'existent pas encore
 * quand ce fichier est chargé.
 */
function fonctionsSite_(): Record<string, (...args: any[]) => unknown> {
  return {
    demanderCodeConnexion, validerCodeConnexion, chargerTout, inscrire, desinscrire, commenterInscription,
    getPeri, changerPresence, copierSemaine, getPointage, getSemainePeri, enregistrerPointages,
    demanderCercle, // le courriel au coordinateur est envoyé par le site (relais.ts)
    repondreDemandeCercle,
  };
}

/**
 * Fonctions que le site appelle ici (doPost). Toutes les autres sont refusées, même publiques
 * (les fonctions de la page, de l'éditeur, les déclencheurs…).
 */
function fonctionsAppsScript_(): Record<string, (...args: any[]) => unknown> {
  return {
    // Gestion des missions (administrateurs et référents, GestionMissions.ts) : elle ajoute et supprime des lignes,
    // ce que la copie ne sait pas recopier. Le site retire ensuite un instantané.
    creerMission, modifierMission, annulerMission, designerPersonne, retirerPersonne,
    // Synchro de la copie (Synchro.ts) : jamais appelées par la page (le relais du site les refuse).
    exporterEtat, appliquerOperations,
  };
}

/**
 * Point d'entrée du site de l'école (fonction serveur Vercel, voir src/lib/espace-parents/ à la racine du dépôt).
 * Corps JSON : { cle, fonction, args }. Réponse JSON : { ok: true, resultat } ou { ok: false, erreur }.
 *
 *  - cle : CLE_SITE (production) ou CLE_SITE_DEV (mode dev : aucun SMS, le code 000000 connecte).
 *    Sans l'une de ces clés, rien ne répond : seul le site peut appeler le script.
 *  - args : les arguments de la fonction, jeton de connexion compris (le site le garde dans un cookie).
 *
 * Apps Script ne donne pas accès aux en-têtes HTTP : la clé voyage donc dans le corps.
 */
function doPost(e: GoogleAppsScript.Events.DoPost): GoogleAppsScript.Content.TextOutput {
  let reponse: { ok: true; resultat: unknown } | { ok: false; erreur: string };
  requeteDev_ = false;
  try {
    const demande = JSON.parse((e && e.postData && e.postData.contents) || '{}') as { cle?: string; fonction?: string; args?: unknown[] };
    requeteDev_ = verifierCleSite_(String(demande.cle || ''));
    const fonctions = fonctionsAppsScript_();
    const fonction = String(demande.fonction || '');
    if (!Object.prototype.hasOwnProperty.call(fonctions, fonction)) throw new Error('Fonction inconnue.');
    const args = Array.isArray(demande.args) ? demande.args : [];
    const resultat = fonctions[fonction](...args);
    reponse = { ok: true, resultat: resultat === undefined ? null : resultat };
  } catch (err) {
    reponse = { ok: false, erreur: String((err as Error)?.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(reponse)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Vérifie la clé envoyée par le site. Renvoie true pour la clé de dev, false pour celle de production,
 * et lève une erreur sinon. Les deux clés sont créées par installerSite (Outils.ts).
 */
function verifierCleSite_(cle: string): boolean {
  const props = PropertiesService.getScriptProperties();
  const prod = props.getProperty('CLE_SITE') || '';
  const dev = props.getProperty('CLE_SITE_DEV') || '';
  if (cle && prod && egaux_(cle, prod)) return false;
  if (cle && dev && egaux_(cle, dev)) return true;
  throw new Error('Accès refusé.');
}

// ---------------------------------------------------------------------------
// Fonctions de la page (le site les fait tourner sur sa copie du classeur)
// ---------------------------------------------------------------------------

/**
 * Tout ce qu'il faut pour afficher la page, en UN seul appel (chaque appel au serveur coûte cher) :
 * le parent lié au numéro, les missions, le périscolaire, les cercles,
 * et un jeton renouvelé (on reste connecté tant qu'on revient régulièrement).
 */
function chargerTout(jeton: string, nom: string): {
  jeton: string; personne: Personne; missions: MissionVue[]; peri: PeriVue | null; pointage: VuePointage | null;
  designables: Designable[]; gouvernance: PoleVue[] | null;
} {
  const { telephone, moi } = identifier_(jeton, nom);
  return {
    jeton: signerJeton_(telephone),
    personne: moi,
    // Missions : pour les bénévoles, les salariés, les administrateurs et les référents (qui les gèrent). Périscolaire : pour les parents.
    missions: moi.benevole || moi.admin || moi.referent ? missionsAVenir_() : [],
    peri: moi.parent ? vuePeri_(moi.id, '') : null,
    // Pointage du jour : pour les encadrants (salariés, parents encadrant_peri, admins). Jamais pour les autres.
    pointage: moi.encadrant ? vuePointage_(moi, '', '') : null,
    // Administrateurs : les personnes qu'on peut désigner sur une mission (noms seulement).
    designables: moi.admin || moi.referent ? personnesDesignables_() : [],
    // Cercles et pôles : pour tous (null si les onglets manquent ou sont illisibles).
    gouvernance: gouvernanceOuRien_(moi),
  };
}

/** cles : une mission, ou les deux heures d'une soirée de périscolaire. */
function inscrire(jeton: string, nomChoisi: string, ...cles: string[]): MissionVue[] {
  const moi = benevoleConnecte_(jeton, nomChoisi);
  const nom = moi.nom;
  return modifierMissions_(cles, nom, (cases, mission) => {
    if (cases.some((c) => memeNom_(c, nom))) throw new Error('Vous êtes déjà inscrit·e sur cette mission.');
    // Un salarié peut remplacer un parent le soir, mais pas s'il y travaille déjà : il compterait pour deux.
    if (moi.salarie && estMissionPeri_(mission.type) && auPlanningPeri_(moi.id, mission.date, mission.debut, mission.fin)) {
      throw new Error('Vous encadrez déjà le périscolaire sur ce créneau (planning des salariés) : cette place est pour une autre personne.');
    }
    const libre = cases.findIndex((c) => c.trim() === '');
    if (libre === -1) throw new Error('Désolé, il n’y a plus de case libre sur cette mission.');
    return { index: libre, valeur: nom, action: 'inscription' };
  });
}

function desinscrire(jeton: string, nomChoisi: string, ...cles: string[]): MissionVue[] {
  const nom = benevoleConnecte_(jeton, nomChoisi).nom;
  return modifierMissions_(cles, nom, (cases) => {
    const index = cases.findIndex((c) => memeNom_(c, nom));
    if (index === -1) throw new Error('Votre nom n’apparaît pas sur cette mission.');
    return { index, valeur: '', action: 'désinscription' };
  });
}

/** Longueur maximale d'un commentaire sur une inscription. */
const MAX_COMMENTAIRE = 60;

/**
 * Commentaire du bénévole sur son inscription (« j'arrive vers 14h ») : écrit dans sa case, après son nom,
 * entre parenthèses (« Céline MARTIN (j'arrive vers 14h) »), comme une case annotée à la main. Vide : on l'efface.
 * cles : les missions où il est inscrit (une, ou les deux heures d'une soirée).
 */
function commenterInscription(jeton: string, nomChoisi: string, commentaire: string, ...cles: string[]): MissionVue[] {
  const nom = benevoleConnecte_(jeton, nomChoisi).nom;
  // Une seule ligne, sans parenthèses (elles délimitent le commentaire dans la case).
  const texte = String(commentaire || '').replace(/[()\s]+/g, ' ').trim();
  if (texte.length > MAX_COMMENTAIRE) throw new Error(`Commentaire trop long (${MAX_COMMENTAIRE} caractères au plus).`);
  return modifierMissions_(cles, nom, (cases) => {
    const index = cases.findIndex((c) => memeNom_(c, nom));
    if (index === -1) throw new Error('Votre nom n’apparaît pas sur cette mission.');
    return { index, valeur: texte ? `${nom} (${texte})` : nom, action: texte ? `commentaire : ${texte}` : 'commentaire effacé' };
  });
}

// ---------------------------------------------------------------------------
// Missions
// ---------------------------------------------------------------------------

/** Missions d'aujourd'hui et des jours suivants, triées par date et heure. Toujours lues en direct. */
function missionsAVenir_(): MissionVue[] {
  const valeurs = feuille_(ONGLETS.missions).getDataRange().getDisplayValues();
  const colonnes = colonnesMissions_(valeurs[0] || []);
  const aujourdhui = aujourdhui_();
  const res: MissionVue[] = [];
  for (let i = 1; i < valeurs.length; i++) {
    const m = versMission_(valeurs[i], i + 1, colonnes);
    if (m && m.date >= aujourdhui) res.push(m);
  }
  return res.sort((a, b) => (a.date + a.debut).localeCompare(b.date + b.debut));
}

interface ColonnesMissions { pos: Record<string, number>; cases: number[] }

/** Positions des colonnes de l'onglet missions, et des cases benevole_1, benevole_2… dans l'ordre. */
function colonnesMissions_(entetes: string[]): ColonnesMissions {
  const pos = positions_(entetes, ONGLETS.missions, ['date', 'type', 'mission', 'debut', 'fin', 'benevoles_necessaires']);
  const cases = Object.keys(pos)
    .filter((c) => CASE_BENEVOLE.test(c))
    .sort((a, b) => Number(a.match(CASE_BENEVOLE)![1]) - Number(b.match(CASE_BENEVOLE)![1]))
    .map((c) => pos[c]);
  if (!cases.length) throw new Error('Onglet missions : aucune colonne benevole_1, benevole_2…');
  return { pos, cases };
}

function versMission_(l: string[], ligne: number, c: ColonnesMissions): MissionVue | null {
  const val = (nom: string) => (c.pos[nom] === undefined ? '' : (l[c.pos[nom]] || '').trim());
  const date = dateIso_(val('date'));
  if (!date) return null; // ligne vide ou date illisible
  const debut = heure_(val('debut'));
  const intitule = val('mission');
  const cases = c.cases.map((i) => l[i] || '');
  const inscrits = cases.map((x) => x.trim()).filter((x) => x !== '');
  const maintenant = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
  return {
    cle: [ligne, date, debut, intitule].join('|'),
    date,
    debut,
    fin: heure_(val('fin')),
    type: val('type') || 'Autre',
    intitule,
    lieu: val('lieu'),
    remarques: val('remarques'),
    necessaires: Number(val('benevoles_necessaires')) || 1,
    inscrits,
    casesLibres: cases.length - inscrits.length,
    // Sans heure de début, la mission reste modifiable jusqu'à la fin de la journée.
    modifiable: maintenant < `${date} ${debut || '23:59'}`,
  };
}

/** Écrit dans une case benevole_N de chaque mission, après avoir revérifié les lignes sous verrou. */
function modifierMissions_(
  cles: string[],
  nom: string,
  choisir: (cases: string[], mission: MissionVue) => { index: number; valeur: string; action: string },
): MissionVue[] {
  const lignes = cles.map((cle) => Number(String(cle).split('|')[0]));
  if (!lignes.length || lignes.some((ligne) => !(ligne > 1))) throw new Error('Mission introuvable.');
  const modifie = 'Le planning a été modifié entre-temps. La liste vient d’être rechargée, réessayez.';

  return avecVerrou_(() => {
    const sh = feuille_(ONGLETS.missions);
    // On ne lit que la ligne des en-têtes et les lignes des missions, pas tout l'onglet.
    const largeur = sh.getLastColumn();
    const derniere = sh.getLastRow();
    if (lignes.some((ligne) => ligne > derniere)) throw new Error(modifie);
    const colonnes = colonnesMissions_(sh.getRange(1, 1, 1, largeur).getDisplayValues()[0]);
    const lire = (ligne: number) => sh.getRange(ligne, 1, 1, largeur).getDisplayValues()[0];

    // Tout est vérifié avant la première écriture : si une mission refuse, rien n'est modifié.
    const ecritures = lignes.map((ligne, i) => {
      const avant = lire(ligne);
      const mission = versMission_(avant, ligne, colonnes);
      if (!mission || mission.cle !== cles[i]) throw new Error(modifie);
      if (!mission.modifiable) throw new Error('Cette mission a déjà commencé : elle n’est plus modifiable ici.');
      return { ligne, mission, choix: choisir(colonnes.cases.map((c) => avant[c]), mission) };
    });
    for (const { ligne, choix } of ecritures) sh.getRange(ligne, colonnes.cases[choix.index] + 1).setValue(choix.valeur);
    ajouterLignes_(ONGLETS.journal, ecritures.map(({ ligne, mission, choix }) => ({
      horodatage: new Date(), action: choix.action, parent: nom,
      date_mission: mission.date, debut: mission.debut, mission: mission.intitule, ligne,
    })));
    SpreadsheetApp.flush();
    // Les bénévoles du périscolaire de ces jours ont changé : le pointage doit le voir tout de suite.

    return lignes.map((ligne) => versMission_(lire(ligne), ligne, colonnes)!);
  });
}

/** Une case peut contenir « Camille EXEMPLE (16h15-17h15) » : on compare le début du texte. */
function memeNom_(caseTexte: string, nom: string): boolean {
  const t = caseTexte.trim();
  return t === nom || t.indexOf(nom + ' ') === 0;
}
