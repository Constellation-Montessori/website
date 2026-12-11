/**
 * Gestion des missions depuis l'appli : créer une mission (une fois, ou chaque semaine jusqu'à une date), la modifier et
 * l'annuler, pour les administrateurs (ligne « admins » de parametres) et les référents (ligne « referents ») ; y mettre
 * ou retirer quelqu'un, pour les administrateurs seulement.
 * Le classeur reste la source de vérité : tout ce qui est fait ici peut aussi être fait à la main dans l'onglet missions.
 *
 * Et chaque nuit (surNuitPeri) : les missions liées à l'école ouverte (périscolaire, surveillance du midi : voir
 * TYPES_ECOLE_OUVERTE) à venir d'un jour devenu fermé (onglet fermetures), sans personne d'inscrit, sont retirées.
 * Celles qui ont des inscrits restent : verifierClasseur les signale, pour prévenir les personnes. Les autres missions
 * (ménage, entretien…) ne sont jamais touchées : elles se font souvent pendant les vacances.
 */

/** Ce que la page envoie pour créer ou modifier une mission. */
interface SaisieMission {
  type?: string;
  intitule?: string;
  date?: string; // yyyy-MM-dd
  debut?: string; // HH:mm
  fin?: string;
  lieu?: string;
  necessaires?: number | string;
  remarques?: string;
  repeterJusquAu?: string; // yyyy-MM-dd : chaque semaine, le même jour, jusqu'à cette date (création seulement)
}

/** Une mission complète et vérifiée, prête à écrire. */
interface MissionValide {
  type: string; intitule: string; date: string; debut: string; fin: string; lieu: string; necessaires: number; remarques: string;
}

/**
 * Types de mission qui n'ont lieu que les jours d'école (texte du type, sans tenir compte des accents ni des majuscules).
 * Un jour de fermeture, ils ne sont ni créés ni gardés. Pour en ajouter un : l'écrire ici en minuscules sans accents.
 */
const TYPES_ECOLE_OUVERTE = ['periscolaire', 'surveillance du midi'];

/** Mission qui n'a lieu que si l'école est ouverte. */
function lieeAEcoleOuverte_(type: string): boolean {
  const t = clePersonne_(type);
  return TYPES_ECOLE_OUVERTE.some((x) => t.indexOf(x) !== -1);
}

/** Une répétition ne va pas plus loin qu'un an : au-delà, c'est sûrement une faute de frappe. */
const REPETITION_MAX_JOURS = 366;

function adminConnecte_(jeton: string, nom: string): Personne {
  const moi = personneConnectee_(jeton, nom);
  if (!moi.admin) throw new Error('Seuls les administrateurs peuvent mettre ou retirer quelqu’un d’une mission.');
  return moi;
}

/** Créer, modifier ou annuler une mission : administrateurs et référents. */
function gestionnaireConnecte_(jeton: string, nom: string): Personne {
  const moi = personneConnectee_(jeton, nom);
  if (!moi.admin && !moi.referent) throw new Error('Seuls les administrateurs et les référents peuvent créer, modifier ou annuler une mission.');
  return moi;
}

// ---------------------------------------------------------------------------
// Fonctions appelées par la page
// ---------------------------------------------------------------------------

/**
 * Crée une mission, ou une mission qui se répète chaque semaine (une ligne de missions_recurrentes, dont l'appli crée
 * les dates comme pour les autres modèles). Une soirée de périscolaire 16:15–18:15 fait deux lignes d'une heure.
 * Renvoie les missions à venir.
 */
function creerMission(jeton: string, nomChoisi: string, saisie: SaisieMission): MissionVue[] {
  const moi = gestionnaireConnecte_(jeton, nomChoisi);
  const m = validerMission_(saisie || {});
  const jusquAu = dateIso_(String((saisie && saisie.repeterJusquAu) || ''));
  if (saisie && saisie.repeterJusquAu && !jusquAu) throw new Error('La date de fin de la répétition est illisible.');
  if (jusquAu && jusquAu <= m.date) throw new Error('La répétition doit finir après la première date.');
  if (jusquAu && jusquAu > ajouterJours_(m.date, REPETITION_MAX_JOURS)) throw new Error('La répétition ne peut pas dépasser un an.');

  const lignes = lignesDeMission_(m);
  // Tout est vérifié avant la première écriture.
  if (jusquAu && !classeur_().getSheetByName(ONGLETS.recurrentes)) {
    throw new Error('L’onglet missions_recurrentes n’existe pas encore : lancez creerMissionsRecurrentes dans l’éditeur.');
  }
  avecVerrou_(() => {
    verifierPasDeDoublon_(lignes, []);
    ajouterLignes_(ONGLETS.missions, lignes.map((l) => ({
      date: versDate_(l.date), type: l.type, mission: l.intitule, debut: l.debut, fin: l.fin, lieu: l.lieu,
      benevoles_necessaires: l.necessaires, remarques: l.remarques,
    })));
    if (jusquAu) {
      // Le modèle reprend à partir du lendemain : la première date vient d'être créée.
      ajouterLignes_(ONGLETS.recurrentes, lignes.map((l) => ({
        type: l.type, mission: l.intitule, jours: NOMS_JOURS[jourDe_(l.date)], debut: l.debut, fin: l.fin, lieu: l.lieu,
        benevoles_necessaires: l.necessaires, remarques: l.remarques, du: versDate_(l.date), au: versDate_(jusquAu), cree_jusqu_au: l.date,
      })));
    }
    journaliser_(moi.nom, jusquAu ? `création (chaque ${NOMS_JOURS[jourDe_(m.date)]} jusqu’au ${jusquAu})` : 'création', lignes, []);
    SpreadsheetApp.flush();
  });
  // Hors du verrou : ajouterMissionsRecurrentes_ prend le sien.
  if (jusquAu) ajouterMissionsRecurrentes_();
  viderMissionsPeri_([m.date]);
  return missionsAVenir_();
}

/**
 * Modifie une mission (cles : une ligne, ou les deux heures d'une soirée de périscolaire).
 * Sur une soirée, seuls le lieu, le nombre de personnes et les remarques changent (les heures sont fixes).
 * Les personnes inscrites restent inscrites : la page rappelle de les prévenir si la date ou l'heure change.
 */
function modifierMission(jeton: string, nomChoisi: string, cles: string[], changements: SaisieMission): MissionVue[] {
  const moi = gestionnaireConnecte_(jeton, nomChoisi);
  const c = changements || {};
  const soiree = cles.length > 1;
  if (soiree && (c.type !== undefined || c.intitule !== undefined || c.date !== undefined || c.debut !== undefined || c.fin !== undefined)) {
    throw new Error('Sur une soirée de périscolaire, seuls le lieu, le nombre de personnes et les remarques se modifient.');
  }
  return ecrireMissions_(cles, (missions, sh, colonnes) => {
    const apres = missions.map(({ mission }) => validerMission_({
      type: mission.type, intitule: mission.intitule, date: mission.date, debut: mission.debut, fin: mission.fin,
      lieu: mission.lieu, necessaires: mission.necessaires, remarques: mission.remarques, ...c,
    }, mission));
    verifierPasDeDoublon_(apres, missions.map((x) => x.ligne));
    if (!soiree && clePersonne_(apres[0].type) === 'periscolaire' && moitieSoir_(apres[0].type, apres[0].debut, apres[0].fin) === 'entiere') {
      throw new Error('Une soirée de périscolaire se fait en deux missions d’une heure : créez-la plutôt avec « Nouvelle mission ».');
    }
    const colonne = (nom: string) => colonnes.pos[nom];
    missions.forEach(({ ligne }, i) => {
      const m = apres[i];
      const valeurs: Record<string, unknown> = {
        date: versDate_(m.date), type: m.type, mission: m.intitule, debut: m.debut, fin: m.fin, lieu: m.lieu,
        benevoles_necessaires: m.necessaires, remarques: m.remarques,
      };
      for (const nom of Object.keys(valeurs)) {
        if (colonne(nom) !== undefined) sh.getRange(ligne, colonne(nom) + 1).setValue(valeurs[nom]);
      }
    });
    journaliser_(moi.nom, 'modification', apres, missions.map((x) => x.ligne));
    return missions.map((x) => x.mission.date).concat(apres.map((m) => m.date));
  });
}

/** Annule une mission (supprime ses lignes). Les personnes inscrites sont notées dans le journal. */
function annulerMission(jeton: string, nomChoisi: string, ...cles: string[]): MissionVue[] {
  const moi = gestionnaireConnecte_(jeton, nomChoisi);
  return ecrireMissions_(cles, (missions, sh) => {
    const inscrits = [...new Set(missions.flatMap((x) => x.mission.inscrits))];
    journaliser_(moi.nom, inscrits.length ? `annulation (inscrits : ${inscrits.join(', ')})` : 'annulation',
      missions.map((x) => x.mission), missions.map((x) => x.ligne));
    // De bas en haut : supprimer une ligne décale les suivantes.
    for (const ligne of missions.map((x) => x.ligne).sort((a, b) => b - a)) sh.deleteRow(ligne);
    return missions.map((x) => x.mission.date);
  });
}

/** Quelqu'un que l'administrateur peut mettre sur une mission : parent actif, salarié ou stagiaire actif. */
interface Designable { id: string; nom: string; role: string } // role : '', 'salarié' ou 'stagiaire'

/** Tous les parents actifs, puis les salariés et stagiaires actifs (sans le numéro ni l'e-mail), par ordre alphabétique. */
function personnesDesignables_(): Designable[] {
  const parents = lireParents_().filter((p) => p.actif).map((p) => ({ id: p.id, nom: p.nom, role: '' }));
  const salaries = lireSalaries_().filter((s) => s.actif)
    .map((s) => ({ id: s.id, nom: s.nom, role: s.stagiaire ? 'stagiaire' : 'salarié' }));
  return parents.concat(salaries).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

/**
 * Un administrateur met une personne sur une mission (une ou les deux heures d'une soirée de périscolaire),
 * par exemple une stagiaire ce soir. Son nom va dans la première case libre, comme si elle s'était inscrite.
 * Renvoie les missions à venir.
 */
function designerPersonne(jeton: string, nomChoisi: string, personneId: string, ...cles: string[]): MissionVue[] {
  const moi = adminConnecte_(jeton, nomChoisi);
  const id = normaliserId_(String(personneId || ''));
  const personne = personnesDesignables_().find((p) => p.id === id);
  if (!personne) throw new Error('Cette personne n’est pas (ou plus) active dans le classeur.');
  const salarie = personne.role !== '';
  modifierMissions_(cles, moi.nom, (cases, mission) => {
    if (cases.some((c) => memeNom_(c, personne.nom))) throw new Error(`${personne.nom} est déjà sur cette mission.`);
    if (salarie && estMissionPeri_(mission.type) && auPlanningPeri_(personne.id, mission.date, mission.debut, mission.fin)) {
      throw new Error(`${personne.nom} encadre déjà le périscolaire sur ce créneau (planning des salariés).`);
    }
    const libre = cases.findIndex((c) => c.trim() === '');
    if (libre === -1) throw new Error('Il n’y a plus de case libre sur cette mission.');
    return { index: libre, valeur: personne.nom, action: `désignation : ${personne.nom}` };
  });
  return missionsAVenir_();
}

/** Un administrateur retire une personne d'une mission (nomInscrit : le texte de sa case, tel que la page l'affiche). */
function retirerPersonne(jeton: string, nomChoisi: string, nomInscrit: string, ...cles: string[]): MissionVue[] {
  const moi = adminConnecte_(jeton, nomChoisi);
  const nom = String(nomInscrit || '').trim();
  if (!nom) throw new Error('Personne à retirer manquante.');
  modifierMissions_(cles, moi.nom, (cases) => {
    const index = cases.findIndex((c) => c.trim() === nom);
    if (index === -1) throw new Error(`${nom} n’est plus sur cette mission.`);
    return { index, valeur: '', action: `retrait : ${nom}` };
  });
  return missionsAVenir_();
}

// ---------------------------------------------------------------------------
// Fermetures ajoutées après coup (chaque nuit)
// ---------------------------------------------------------------------------

/** Retire les missions liées à l'école ouverte, à venir, d'un jour fermé, sans personne d'inscrit. Renvoie le bilan. */
function retirerMissionsFermees_(): string {
  const fermetures = lireFermetures_();
  if (!fermetures.length) return 'Fermetures : aucune mission à retirer.';
  return avecVerrou_(() => {
    const sh = feuille_(ONGLETS.missions);
    const valeurs = sh.getDataRange().getDisplayValues();
    const colonnes = colonnesMissions_(valeurs[0] || []);
    const aujourdhui = aujourdhui_();
    const retirees: { ligne: number; mission: MissionVue }[] = [];
    for (let i = 1; i < valeurs.length; i++) {
      const m = versMission_(valeurs[i], i + 1, colonnes);
      if (!m || m.date < aujourdhui || !lieeAEcoleOuverte_(m.type) || m.inscrits.length || !fermeLe_(m.date, fermetures)) continue;
      retirees.push({ ligne: i + 1, mission: m });
    }
    if (!retirees.length) return 'Fermetures : aucune mission à retirer.';
    journaliser_('appli (nuit)', 'retrait (école fermée)', retirees.map((r) => r.mission), retirees.map((r) => r.ligne));
    for (const r of retirees.slice().sort((a, b) => b.ligne - a.ligne)) sh.deleteRow(r.ligne);
    SpreadsheetApp.flush();
    viderMissionsPeri_(retirees.map((r) => r.mission.date));
    return `Fermetures : ${retirees.length} mission(s) sans inscrit retirée(s) (${retirees.map((r) => `${r.mission.date} ${r.mission.intitule}`).join(', ')}).`;
  });
}

/** Pour verifierClasseur : les missions liées à l'école ouverte, à venir, d'un jour fermé où quelqu'un est inscrit. */
function missionsFermeesAvecInscrits_(): string[] {
  const fermetures = lireFermetures_();
  return missionsAVenir_()
    .filter((m) => lieeAEcoleOuverte_(m.type) && m.inscrits.length && fermeLe_(m.date, fermetures))
    .map((m) => `missions : le ${m.date}, l’école est fermée mais « ${m.intitule} » ${m.debut}–${m.fin} a des inscrits `
      + `(${m.inscrits.join(', ')}). Prévenez-les, puis supprimez la ligne.`);
}

// ---------------------------------------------------------------------------
// Utilitaires
// ---------------------------------------------------------------------------

function fermeLe_(date: string, fermetures: { debut: string; fin: string; motif: string }[]): { motif: string } | undefined {
  return fermetures.find((f) => date >= f.debut && date <= f.fin);
}

function jourDe_(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

/**
 * Vérifie et complète une saisie. avant : la mission modifiée (une mission déjà commencée n'est pas modifiable,
 * mais on peut laisser sa date telle quelle si elle est aujourd'hui).
 */
function validerMission_(s: SaisieMission, avant?: MissionVue): MissionValide {
  const texte = (v: unknown, max: number) => String(v === undefined || v === null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
  const type = texte(s.type, 60);
  const m: MissionValide = {
    type,
    intitule: texte(s.intitule, 120) || type,
    date: dateIso_(texte(s.date, 20)),
    debut: heure_(texte(s.debut, 10)),
    fin: heure_(texte(s.fin, 10)),
    lieu: texte(s.lieu, 120),
    necessaires: Number(s.necessaires),
    remarques: texte(s.remarques, 500),
  };
  if (!m.type) throw new Error('Choisissez un type de mission.');
  if (!m.date) throw new Error('La date est illisible.');
  // Heures facultatives (« horaires à définir ») ; une heure de fin seule n'a pas de sens. Le périscolaire a ses créneaux.
  if ((texte(s.debut, 10) && !m.debut) || (texte(s.fin, 10) && !m.fin)) throw new Error('Les heures sont illisibles (par exemple 12:00 et 13:30).');
  if (m.fin && !m.debut) throw new Error('Indiquez aussi l’heure de début (ou laissez les deux heures vides).');
  if (m.debut && m.fin && m.fin <= m.debut) throw new Error('L’heure de fin doit être après l’heure de début.');
  if (clePersonne_(m.type) === 'periscolaire' && (!m.debut || !m.fin)) throw new Error('Indiquez l’heure de début et l’heure de fin du périscolaire.');
  const cases = colonnesMissions_(feuille_(ONGLETS.missions).getRange(1, 1, 1, feuille_(ONGLETS.missions).getLastColumn()).getDisplayValues()[0]).cases.length;
  if (!(Number.isInteger(m.necessaires) && m.necessaires >= 1 && m.necessaires <= cases)) {
    throw new Error(`Le nombre de personnes va de 1 à ${cases}.`);
  }
  const maintenant = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
  const inchangee = avant && avant.date === m.date && avant.debut === m.debut;
  if (!inchangee && `${m.date} ${m.debut || '23:59'}` <= maintenant) throw new Error('Cette date et cette heure sont déjà passées.');
  if (m.date > ajouterJours_(aujourdhui_(), REPETITION_MAX_JOURS)) throw new Error('La date est à plus d’un an : vérifiez l’année.');
  // École fermée : ni périscolaire ni surveillance du midi. Le ménage, l'entretien… peuvent se faire pendant les vacances.
  const fermeture = lieeAEcoleOuverte_(m.type) ? fermeLe_(m.date, lireFermetures_()) : undefined;
  if (fermeture && !inchangee) throw new Error(`L’école est fermée ce jour-là${fermeture.motif ? ` (${fermeture.motif})` : ''}.`);
  if (clePersonne_(m.type) === 'periscolaire') {
    const jours = lireCreneauxPeri_().reduce((js: number[], c) => js.concat(c.jours), []);
    if (jours.length && jours.indexOf(jourDe_(m.date)) === -1) {
      throw new Error(`Il n’y a pas de périscolaire le ${NOMS_JOURS[jourDe_(m.date)]}.`);
    }
  }
  return m;
}

/** Les lignes à écrire : une soirée de périscolaire 16:15–18:15 fait deux missions d'une heure. */
function lignesDeMission_(m: MissionValide): MissionValide[] {
  if (moitieSoir_(m.type, m.debut, m.fin) !== 'entiere') return [m];
  return [{ ...m, fin: MilieuSoir }, { ...m, debut: MilieuSoir }];
}

/** Même date, même type, même heure de début et même intitulé qu'une mission existante (hors lignes « sauf ») : refusé. */
function verifierPasDeDoublon_(missions: MissionValide[], sauf: number[]): void {
  const cle = (date: string, type: string, debut: string, intitule: string) =>
    [date, clePersonne_(type), debut, clePersonne_(intitule)].join('|');
  const voulues = missions.map((m) => cle(m.date, m.type, m.debut, m.intitule));
  for (const l of lireLignes_(ONGLETS.missions)) {
    if (sauf.indexOf(Number(l._ligne)) !== -1) continue;
    if (voulues.indexOf(cle(dateIso_(l.date), l.type, heure_(l.debut), l.mission)) !== -1) {
      throw new Error(`Cette mission existe déjà le ${dateIso_(l.date)}${heure_(l.debut) ? ` à ${heure_(l.debut)}` : ''}.`);
    }
  }
}

/**
 * Relit les lignes sous verrou, vérifie qu'elles n'ont pas bougé et que la mission n'a pas commencé, puis écrit.
 * ecrire renvoie les dates touchées (pour le pointage du périscolaire). Renvoie les missions à venir.
 */
function ecrireMissions_(
  cles: string[],
  ecrire: (missions: { ligne: number; mission: MissionVue }[], sh: GoogleAppsScript.Spreadsheet.Sheet, colonnes: ColonnesMissions) => string[],
): MissionVue[] {
  const lignes = (cles || []).map((cle) => Number(String(cle).split('|')[0]));
  if (!lignes.length || lignes.some((ligne) => !(ligne > 1))) throw new Error('Mission introuvable.');
  const modifie = 'Le planning a été modifié entre-temps. La liste vient d’être rechargée, réessayez.';
  const dates = avecVerrou_(() => {
    const sh = feuille_(ONGLETS.missions);
    const largeur = sh.getLastColumn();
    if (lignes.some((ligne) => ligne > sh.getLastRow())) throw new Error(modifie);
    const colonnes = colonnesMissions_(sh.getRange(1, 1, 1, largeur).getDisplayValues()[0]);
    const missions = lignes.map((ligne, i) => {
      const mission = versMission_(sh.getRange(ligne, 1, 1, largeur).getDisplayValues()[0], ligne, colonnes);
      if (!mission || mission.cle !== cles[i]) throw new Error(modifie);
      if (!mission.modifiable) throw new Error('Cette mission a déjà commencé : elle se corrige dans le classeur.');
      return { ligne, mission };
    });
    const touchees = ecrire(missions, sh, colonnes);
    SpreadsheetApp.flush();
    return touchees;
  });
  viderMissionsPeri_(dates);
  return missionsAVenir_();
}

function journaliser_(par: string, action: string, missions: { date: string; debut: string; intitule: string }[], lignes: number[]): void {
  ajouterLignes_(ONGLETS.journal, missions.map((m, i) => ({
    horodatage: new Date(), action, parent: par, date_mission: m.date, debut: m.debut, mission: m.intitule, ligne: lignes[i] || '',
  })));
}
