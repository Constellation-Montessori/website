/**
 * Inscription des enfants au périscolaire : une grille par semaine et par enfant.
 *
 * Onglets (ligne 1 = en-têtes, voir Classeur.ts) :
 *  - enfants           : id | prenom | nom | ambiance | parents | actif
 *                        « parents » = un ou plusieurs ids de l'onglet parents, séparés par « ; » (ex. « P001 ; P002 »).
 *                        Un parent voit le périscolaire dès qu'un enfant actif porte son id.
 *  - peri_creneaux     : code | libelle | debut | fin | jours      (« jours » = « lundi, mardi, jeudi, vendredi »)
 *  - peri_inscriptions : horodatage | date | creneau | enfant_id | statut | par
 *                        Écrit uniquement par l'appli. statut = « present » ou « absent ».
 *                        Pour un même enfant, une même date et un même créneau, la DERNIÈRE ligne gagne :
 *                        rien n'est effacé, l'historique reste lisible.
 *  - fermetures        : debut | fin | motif   (vacances, ponts, jours fériés)
 *
 * Règle : un jour est modifiable jusqu'à MIDI LE JOUR MÊME (heure de Paris). Pas de limite de places.
 */

const HEURE_LIMITE_PERI = '12:00';
const NB_SEMAINES_PERI_MAX = 12; // jusqu'où on peut avancer dans le calendrier
const NOMS_JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

interface PeriVue {
  creneaux: { code: string; libelle: string; debut: string; fin: string; jours: number[] }[];
  enfants: { id: string; prenom: string; nom: string; ambiance: string }[];
  lundi: string; // yyyy-MM-dd, lundi de la semaine affichée
  lundiMin: string; // semaine en cours
  lundiMax: string;
  jours: PeriJour[];
}

interface PeriJour {
  date: string; // yyyy-MM-dd
  jour: number; // 1 = lundi
  fermeture: string; // motif si l'école est fermée, sinon vide
  modifiable: boolean;
  /** presences[enfant][creneau] = présent ? (seulement pour les créneaux qui existent ce jour-là) */
  presences: Record<string, Record<string, boolean>>;
}

// ---------------------------------------------------------------------------
// Fonctions appelées depuis le navigateur
// ---------------------------------------------------------------------------

/** La semaine du lundi donné (vide = semaine en cours) pour le parent « nom ». null si le périscolaire n'est pas installé. */
function getPeri(jeton: string, nomChoisi: string, lundi: string): PeriVue | null {
  const moi = personneConnectee_(jeton, nomChoisi);
  return vuePeri_(moi.id, lundi);
}

/**
 * Présent ou absent, un jour et un créneau donnés.
 * Ne renvoie rien de lourd : la page a déjà affiché le changement, on gagne une relecture complète.
 */
function changerPresence(jeton: string, nomChoisi: string, enfantId: string, date: string, creneau: string, present: boolean): boolean {
  const moi = personneConnectee_(jeton, nomChoisi);
  verifierEnfantDuParent_(moi.id, enfantId);
  verifierCreneauModifiable_(date, creneau);
  avecVerrou_(() => ecrirePresences_([[date, creneau, enfantId, present]], moi));
  return true;
}

/**
 * Recopie la semaine affichée d'un enfant sur les semaines suivantes.
 * Seuls les jours encore modifiables et non fermés sont touchés, et seulement là où ça change quelque chose.
 */
function copierSemaine(jeton: string, nomChoisi: string, enfantId: string, lundi: string, nbSemaines: number): { vue: PeriVue; modifies: number } {
  const moi = personneConnectee_(jeton, nomChoisi);
  const n = Math.max(1, Math.min(NB_SEMAINES_PERI_MAX, Math.floor(Number(nbSemaines) || 0)));
  return avecVerrou_(() => {
    verifierEnfantDuParent_(moi.id, enfantId);
    const source = vuePeri_(moi.id, lundi);
    const aEcrire: [string, string, string, boolean][] = [];
    for (let s = 1; s <= n; s++) {
      const cible = vuePeri_(moi.id, ajouterJours_(source.lundi, 7 * s));
      for (const jourCible of cible.jours) {
        const jourSource = source.jours.find((j) => j.jour === jourCible.jour);
        if (!jourSource || jourSource.fermeture || jourCible.fermeture || !jourCible.modifiable) continue;
        const avant = jourCible.presences[enfantId] || {};
        const modele = jourSource.presences[enfantId] || {};
        for (const creneau of Object.keys(avant)) {
          const voulu = !!modele[creneau];
          if (avant[creneau] !== voulu) aEcrire.push([jourCible.date, creneau, enfantId, voulu]);
        }
      }
    }
    ecrirePresences_(aEcrire, moi);
    return { vue: vuePeri_(moi.id, source.lundi), modifies: aEcrire.length };
  });
}

// ---------------------------------------------------------------------------
// Calcul
// ---------------------------------------------------------------------------

function vuePeri_(parentId: string, lundiDemande: string): PeriVue {
  const enfants = lireEnfants_().filter((e) => e.actif && e.parents.indexOf(parentId) !== -1);
  const creneaux = lireCreneauxPeri_();
  const fermetures = lireFermetures_();
  const presences = lirePresences_();

  const lundiMin = lundiDe_(aujourdhui_());
  const lundiMax = ajouterJours_(lundiMin, 7 * NB_SEMAINES_PERI_MAX);
  let lundi = lundiDe_(dateIso_(lundiDemande) || semaineParDefaut_(lundiMin, creneaux));
  if (lundi < lundiMin) lundi = lundiMin;
  if (lundi > lundiMax) lundi = lundiMax;

  const jours: PeriJour[] = [];
  for (let i = 0; i < 7; i++) {
    const date = ajouterJours_(lundi, i);
    const jour = (i + 1) % 7;
    const duJour = creneaux.filter((c) => c.jours.indexOf(jour) !== -1);
    if (!duJour.length) continue; // pas de périscolaire ce jour-là (mercredi, week-end)
    const fermee = fermetures.find((f) => date >= f.debut && date <= f.fin);
    const p: PeriJour['presences'] = {};
    for (const e of enfants) {
      p[e.id] = {};
      for (const c of duJour) p[e.id][c.code] = !!presences[`${date}|${c.code}|${e.id}`];
    }
    jours.push({ date, jour, fermeture: fermee ? fermee.motif || 'Fermé' : '', modifiable: !fermee && modifiablePeri_(date), presences: p });
  }

  return {
    creneaux,
    enfants: enfants.map(({ id, prenom, nom: n, ambiance }) => ({ id, prenom, nom: n, ambiance })),
    lundi,
    lundiMin,
    lundiMax,
    jours,
  };
}

/**
 * Semaine affichée à l'ouverture : la semaine en cours, sauf si tous ses jours de périscolaire sont passés
 * (vendredi après midi, week-end) : on montre alors la semaine suivante. On peut toujours revenir en arrière.
 */
function semaineParDefaut_(lundiCourant: string, creneaux: { jours: number[] }[]): string {
  const aujourdhui = aujourdhui_();
  for (let i = 0; i < 7; i++) {
    const date = ajouterJours_(lundiCourant, i);
    const jour = (i + 1) % 7;
    if (!creneaux.some((c) => c.jours.indexOf(jour) !== -1)) continue;
    if (date > aujourdhui || (date === aujourdhui && modifiablePeri_(date))) return lundiCourant;
  }
  return ajouterJours_(lundiCourant, 7);
}

function verifierCreneauModifiable_(date: string, creneau: string): void {
  const d = dateIso_(date);
  if (!d || d < aujourdhui_()) throw new Error('Ce jour est déjà passé.');
  const c = lireCreneauxPeri_().find((x) => x.code === creneau);
  const jour = (new Date(`${d}T12:00:00Z`).getUTCDay());
  if (!c || c.jours.indexOf(jour) === -1) throw new Error('Ce créneau n’existe pas ce jour-là.');
  if (lireFermetures_().some((f) => d >= f.debut && d <= f.fin)) throw new Error('L’école est fermée ce jour-là.');
  if (!modifiablePeri_(d)) throw new Error('Trop tard : ce jour n’est plus modifiable depuis midi. Prévenez l’équipe du périscolaire.');
}

/** Ajoute une ligne par changement dans peri_inscriptions. « par » = « P001 Camille EXEMPLE », lisible et sans ambiguïté. */
function ecrirePresences_(changements: [string, string, string, boolean][], moi: Personne): void {
  if (!changements.length) return;
  const maintenant = new Date();
  ajouterLignes_(ONGLETS.inscriptions, changements.map(([date, creneau, enfant, present]) => ({
    horodatage: maintenant, date, creneau, enfant_id: enfant, statut: present ? 'present' : 'absent', par: `${moi.id} ${moi.nom}`,
  })));
  SpreadsheetApp.flush();
}

/** On peut modifier un jour jusqu'à midi ce jour-là (heure de Paris). */
function modifiablePeri_(date: string): boolean {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') < `${date} ${HEURE_LIMITE_PERI}`;
}

// ---------------------------------------------------------------------------
// Lecture des onglets (toujours en texte affiché, comme pour les missions)
// ---------------------------------------------------------------------------

interface Enfant { id: string; prenom: string; nom: string; ambiance: string; parents: string[]; actif: boolean }

function lireEnfants_(): Enfant[] {
  return lignesEnCache_(ONGLETS.enfants)
    .filter((l) => l.id)
    .map((l) => ({
      id: l.id,
      prenom: l.prenom,
      nom: l.nom,
      ambiance: l.ambiance,
      parents: l.parents.split(/[;,]/).map(normaliserId_).filter(Boolean), // ids de l'onglet parents
      actif: estVrai_(l.actif),
    }));
}

function lireCreneauxPeri_(): { code: string; libelle: string; debut: string; fin: string; jours: number[] }[] {
  return lignesEnCache_(ONGLETS.creneaux)
    .filter((l) => l.code)
    .map((l) => ({
      code: l.code,
      libelle: l.libelle || l.code,
      debut: heure_(l.debut),
      fin: heure_(l.fin),
      jours: l.jours.split(/[,;\s]+/).map(jourNumero_).filter((j) => j > 0),
    }))
    .sort((a, b) => a.debut.localeCompare(b.debut));
}

/** presences["date|creneau|enfant"] = true si présent. La dernière ligne gagne. Toujours lu en direct. */
function lirePresences_(): Record<string, boolean> {
  const res: Record<string, boolean> = {};
  for (const l of lireLignes_(ONGLETS.inscriptions)) {
    const statut = l.statut.toLowerCase();
    const cle = `${dateIso_(l.date)}|${l.creneau}|${l.enfant_id}`;
    if (statut === 'present') res[cle] = true;
    else if (statut === 'absent') res[cle] = false;
  }
  return res;
}

function lireFermetures_(): { debut: string; fin: string; motif: string }[] {
  return lignesEnCache_(ONGLETS.fermetures)
    .map((l) => ({ debut: dateIso_(l.debut), fin: dateIso_(l.fin) || dateIso_(l.debut), motif: l.motif }))
    .filter((f) => f.debut);
}

function verifierEnfantDuParent_(parentId: string, enfantId: string): void {
  const enfant = lireEnfants_().find((e) => e.id === enfantId);
  if (!enfant || !enfant.actif || enfant.parents.indexOf(parentId) === -1) {
    throw new Error('Cet enfant n’est pas rattaché à votre compte. Contactez les administrateurs si c’est une erreur.');
  }
}

/** « lundi », « Lundi », « lun » → 1 ; inconnu → 0. */
function jourNumero_(texte: string): number {
  const t = String(texte).trim().toLowerCase().slice(0, 3);
  const i = NOMS_JOURS.findIndex((n) => n.slice(0, 3) === t);
  return i <= 0 ? 0 : i;
}
