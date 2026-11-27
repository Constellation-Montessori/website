/**
 * Espace parents — Les Petons dans l'Herbe
 *
 * Web App Google Apps Script posée sur le classeur de l'appli (voir Classeur.ts).
 * Les parents s'inscrivent aux missions (onglet missions) et inscrivent leurs enfants
 * au périscolaire (Peri.ts). Le classeur reste la source de vérité : le bureau peut
 * tout lire et tout corriger à la main.
 *
 * La page est ouverte à tous (pas besoin de compte Google), mais rien n'est montré
 * ni modifié sans connexion : code reçu par e-mail, puis jeton signé (voir Connexion.ts).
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
interface Personne { id: string; nom: string; benevole: boolean; parent: boolean }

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
// Fonctions appelées par la page (google.script.run)
// ---------------------------------------------------------------------------

/**
 * Tout ce qu'il faut pour afficher la page, en UN seul appel (chaque appel au serveur coûte cher) :
 * les personnes liées à l'adresse connectée, les missions, le périscolaire si on sait qui est là,
 * et un jeton renouvelé (on reste connecté tant qu'on revient régulièrement).
 */
function chargerTout(jeton: string, nom: string): { jeton: string; personnes: Personne[]; missions: MissionVue[]; peri: PeriVue | null } {
  const { email, personnes, moi } = identifier_(jeton, nom);
  return {
    jeton: signerJeton_(email),
    personnes,
    // Missions : pour les bénévoles (et tant qu'on ne sait pas encore qui est là).
    missions: (moi ? moi.benevole : personnes.some((p) => p.benevole)) ? missionsAVenir_() : [],
    // Périscolaire : pour les parents.
    peri: moi && moi.parent ? vuePeri_(moi.id, '') : null,
  };
}

function inscrire(jeton: string, nomChoisi: string, cle: string): MissionVue {
  const nom = benevoleConnecte_(jeton, nomChoisi).nom;
  return modifierMission_(cle, nom, (cases) => {
    if (cases.some((c) => memeNom_(c, nom))) throw new Error('Vous êtes déjà inscrit·e sur cette mission.');
    const libre = cases.findIndex((c) => c.trim() === '');
    if (libre === -1) throw new Error('Désolé, il n’y a plus de case libre sur cette mission.');
    return { index: libre, valeur: nom, action: 'inscription' };
  });
}

function desinscrire(jeton: string, nomChoisi: string, cle: string): MissionVue {
  const nom = benevoleConnecte_(jeton, nomChoisi).nom;
  return modifierMission_(cle, nom, (cases) => {
    const index = cases.findIndex((c) => memeNom_(c, nom));
    if (index === -1) throw new Error('Votre nom n’apparaît pas sur cette mission.');
    return { index, valeur: '', action: 'désinscription' };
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

/** Écrit dans une case benevole_N, après avoir revérifié la ligne sous verrou. */
function modifierMission_(
  cle: string,
  nom: string,
  choisir: (cases: string[]) => { index: number; valeur: string; action: string },
): MissionVue {
  const ligne = Number(String(cle).split('|')[0]);
  if (!(ligne > 1)) throw new Error('Mission introuvable.');
  const modifie = 'Le planning a été modifié entre-temps. La liste vient d’être rechargée, réessayez.';

  return avecVerrou_(() => {
    const sh = feuille_(ONGLETS.missions);
    // On ne lit que la ligne des en-têtes et la ligne de la mission, pas tout l'onglet.
    const largeur = sh.getLastColumn();
    if (ligne > sh.getLastRow()) throw new Error(modifie);
    const colonnes = colonnesMissions_(sh.getRange(1, 1, 1, largeur).getDisplayValues()[0]);
    const avant = sh.getRange(ligne, 1, 1, largeur).getDisplayValues()[0];
    const mission = versMission_(avant, ligne, colonnes);
    if (!mission || mission.cle !== cle) throw new Error(modifie);
    if (!mission.modifiable) throw new Error('Cette mission a déjà commencé : elle n’est plus modifiable ici.');

    const choix = choisir(colonnes.cases.map((i) => avant[i]));
    sh.getRange(ligne, colonnes.cases[choix.index] + 1).setValue(choix.valeur);
    ajouterLignes_(ONGLETS.journal, [{
      horodatage: new Date(), action: choix.action, parent: nom,
      date_mission: mission.date, debut: mission.debut, mission: mission.intitule, ligne,
    }]);
    SpreadsheetApp.flush();

    const apres = sh.getRange(ligne, 1, 1, largeur).getDisplayValues()[0];
    return versMission_(apres, ligne, colonnes)!;
  });
}

/** Une case peut contenir « Lise MAROT (16h15-17h15) » : on compare le début du texte. */
function memeNom_(caseTexte: string, nom: string): boolean {
  const t = caseTexte.trim();
  return t === nom || t.indexOf(nom + ' ') === 0;
}
