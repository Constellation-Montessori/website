/**
 * Missions qui se répètent (surveillance du midi, ménage…) : une ligne par modèle dans l'onglet missions_recurrentes,
 * et l'appli ajoute toute seule les dates dans l'onglet missions, quelques semaines à l'avance.
 *
 * Onglet missions_recurrentes : type | mission | jours | debut | fin | lieu | benevoles_necessaires | remarques | du | au | cree_jusqu_au
 *  - jours : « lundi, mardi, jeudi, vendredi » ; mission vide = le type ;
 *  - du, au : période (facultatives : vide = dès demain, sans fin) ;
 *  - cree_jusqu_au : rempli par l'appli. Elle ne revient jamais sur les dates déjà traitées : une mission supprimée
 *    ou modifiée à la main le reste. Vider la case fait repasser l'appli (sans doublon, mais les supprimées reviennent).
 *
 * Les jours de l'onglet fermetures sont sautés pour les missions liées à l'école ouverte seulement (périscolaire,
 * surveillance du midi : TYPES_ECOLE_OUVERTE, GestionMissions.ts) : le ménage, l'entretien… se font aussi pendant les vacances. Une fermeture ajoutée après coup : voir retirerMissionsFermees_ (GestionMissions.ts).
 * Chaque nuit (surNuitPeri, Pointage.ts), ou tout de suite avec creerMissionsRecurrentes (éditeur).
 */
const SEMAINES_RECURRENTES = 6;
const SEMAINES_RECURRENTES_MAX = 26;

interface ModeleMission {
  ligne: number; type: string; mission: string; jours: number[]; debut: string; fin: string; lieu: string;
  necessaires: number; remarques: string; du: string; au: string; creeJusquAu: string;
}

/**
 * À lancer depuis l'éditeur. La première fois : crée l'onglet missions_recurrentes (à remplir).
 * Ensuite : crée tout de suite les missions, sans attendre la nuit. Relançable sans risque.
 */
function creerMissionsRecurrentes(): string {
  verifierLanceDepuisEditeur_();
  const ss = classeur_();
  let bilan: string;
  if (!ss.getSheetByName(ONGLETS.recurrentes)) {
    const sh = nouvelOnglet_(ss, ONGLETS.recurrentes);
    for (const c of ['debut', 'fin', 'cree_jusqu_au']) formaterColonne_(sh, ONGLETS.recurrentes, c, '@');
    for (const c of ['du', 'au']) formaterColonne_(sh, ONGLETS.recurrentes, c, 'dd/mm/yyyy');
    const note = (c: string, texte: string) => { sh.getRange(1, COLONNES[ONGLETS.recurrentes].indexOf(c) + 1).setNote(texte); };
    note('jours', 'Par exemple : lundi, mardi, jeudi, vendredi');
    note('cree_jusqu_au', 'Rempli par l’appli : ne pas modifier.');
    if (parametre_('missions_recurrentes_semaines', '') === '') {
      ajouterLignes_(ONGLETS.parametres, [{ parametre: 'missions_recurrentes_semaines', valeur: SEMAINES_RECURRENTES,
        remarque: 'Missions récurrentes : combien de semaines à l’avance l’appli les crée' }]);
    }
    signalerModification_();
    bilan = 'Onglet missions_recurrentes créé. Remplissez une ligne par mission qui se répète, puis relancez cette fonction '
      + '(ou attendez la nuit prochaine).';
  } else {
    bilan = ajouterMissionsRecurrentes_();
  }
  console.log(bilan);
  return bilan;
}

/** Ajoute les missions manquantes de chaque modèle, de demain à l'horizon. Renvoie le bilan. */
function ajouterMissionsRecurrentes_(): string {
  if (!classeur_().getSheetByName(ONGLETS.recurrentes)) return 'Pas d’onglet missions_recurrentes.';
  const semaines = Math.min(SEMAINES_RECURRENTES_MAX, nombre_(parametre_('missions_recurrentes_semaines', SEMAINES_RECURRENTES), SEMAINES_RECURRENTES));
  const demain = ajouterJours_(aujourdhui_(), 1);
  const horizon = ajouterJours_(aujourdhui_(), 7 * semaines);
  return avecVerrou_(() => {
    const { modeles, erreurs } = lireModelesMissions_();
    const fermetures = lireFermetures_();
    const cle = (date: string, type: string, debut: string, mission: string) => [date, clePersonne_(type), debut, clePersonne_(mission)].join('|');
    const existantes: Record<string, boolean> = {};
    for (const l of lireLignes_(ONGLETS.missions)) existantes[cle(dateIso_(l.date), l.type, heure_(l.debut), l.mission)] = true;

    const nouvelles: { date: string; m: ModeleMission }[] = [];
    const traites: { ligne: number; fin: string }[] = [];
    for (const m of modeles) {
      const debut = [demain, m.du, m.creeJusquAu ? ajouterJours_(m.creeJusquAu, 1) : ''].sort().pop()!;
      const fin = m.au && m.au < horizon ? m.au : horizon;
      if (debut > fin) continue;
      for (let date = debut; date <= fin; date = ajouterJours_(date, 1)) {
        if (m.jours.indexOf(new Date(`${date}T12:00:00Z`).getUTCDay()) === -1) continue;
        if (lieeAEcoleOuverte_(m.type) && fermetures.some((f) => date >= f.debut && date <= f.fin)) continue;
        const k = cle(date, m.type, m.debut, m.mission);
        if (existantes[k]) continue;
        existantes[k] = true;
        nouvelles.push({ date, m });
      }
      traites.push({ ligne: m.ligne, fin });
    }

    nouvelles.sort((a, b) => (a.date + a.m.debut).localeCompare(b.date + b.m.debut));
    ajouterLignes_(ONGLETS.missions, nouvelles.map(({ date, m }) => ({
      date: versDate_(date), type: m.type, mission: m.mission, debut: m.debut, fin: m.fin, lieu: m.lieu,
      benevoles_necessaires: m.necessaires, remarques: m.remarques,
    })));
    // Noté après l'ajout : en cas d'échec, on recommence la nuit suivante (sans doublon).
    const sh = feuille_(ONGLETS.recurrentes);
    const entetes = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    const colonne = positions_(entetes, ONGLETS.recurrentes, COLONNES[ONGLETS.recurrentes]).cree_jusqu_au + 1;
    for (const t of traites) sh.getRange(t.ligne, colonne).setNumberFormat('@').setValue(t.fin);
    SpreadsheetApp.flush();
    viderMissionsPeri_(nouvelles.map((n) => n.date));
    return `Missions récurrentes : ${nouvelles.length} mission(s) créée(s)`
      + (erreurs.length ? `. Lignes ignorées :\n- ${erreurs.join('\n- ')}` : '.');
  });
}

/** Les modèles utilisables, et les lignes mal remplies (reprises par verifierClasseur). */
function lireModelesMissions_(): { modeles: ModeleMission[]; erreurs: string[] } {
  const modeles: ModeleMission[] = [];
  const erreurs: string[] = [];
  for (const l of lireLignes_(ONGLETS.recurrentes)) {
    const textesJours = l.jours.split(/[,;\s]+/).filter(Boolean);
    const m: ModeleMission = {
      ligne: Number(l._ligne), type: l.type, mission: l.mission || l.type, jours: textesJours.map(jourNumero_),
      debut: heure_(l.debut), fin: heure_(l.fin), lieu: l.lieu, necessaires: nombre_(l.benevoles_necessaires, 1) || 1,
      remarques: l.remarques, du: dateIso_(l.du), au: dateIso_(l.au), creeJusquAu: dateIso_(l.cree_jusqu_au),
    };
    const manques: string[] = [];
    if (!m.type) manques.push('type vide');
    if (!m.jours.length || m.jours.indexOf(0) !== -1) manques.push('jours illisibles (écrire par exemple « lundi, mardi »)');
    // Heures facultatives (« horaires à définir »), sauf pour le périscolaire ; jamais une fin sans début.
    const sansHeures = !String(l.debut).trim() && !String(l.fin).trim() && clePersonne_(m.type) !== 'periscolaire';
    const debutSeul = m.debut && !String(l.fin).trim() && clePersonne_(m.type) !== 'periscolaire';
    if (!sansHeures && !debutSeul && (!m.debut || !m.fin || m.fin <= m.debut)) manques.push('horaires illisibles (debut et fin, par exemple 12:00 et 13:30, ou les deux vides)');
    if ((l.du && !m.du) || (l.au && !m.au) || (m.du && m.au && m.au < m.du)) manques.push('dates du / au illisibles ou inversées');
    if (manques.length) erreurs.push(`missions_recurrentes, ligne ${m.ligne} : ${manques.join(', ')}.`);
    else modeles.push(m);
  }
  return { modeles, erreurs };
}
