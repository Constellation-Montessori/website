/**
 * Inscription des enfants au périscolaire : une grille par semaine et par enfant.
 *
 * Onglets (ligne 1 = en-têtes) :
 *  - app_enfants           : id | prenom | nom | ambiance | parents | actif
 *                            « parents » = un ou plusieurs ids de app_parents, séparés par « ; » (ex. « P001 ; P002 »).
 *                            Un parent voit le périscolaire dès qu'un enfant actif porte son id.
 *  - app_peri_creneaux     : code | libelle | debut | fin | jours | places
 *                            « jours » = « lundi, mardi, jeudi, vendredi ». « places » : inutilisé pour l'instant.
 *  - app_peri_inscriptions : horodatage | date | creneau | enfant_id | statut | par | maj
 *                            Écrit uniquement par l'appli. statut = « present » ou « absent ».
 *                            Pour un même enfant, une même date et un même créneau, la DERNIÈRE ligne gagne :
 *                            rien n'est effacé, l'historique reste lisible.
 *  - app_fermetures        : debut | fin | motif   (facultatif : vacances, ponts, jours fériés)
 *
 * Règle : un jour est modifiable jusqu'à MIDI LE JOUR MÊME (heure de Paris). Pas de limite de places.
 */

const ONGLETS_PERI = {
  enfants: 'app_enfants',
  creneaux: 'app_peri_creneaux',
  inscriptions: 'app_peri_inscriptions',
  fermetures: 'app_fermetures',
} as const;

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
  if (!classeur_().getSheetByName(ONGLETS_PERI.enfants)) return null;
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
  let lundi = lundiDe_(dateIso_(lundiDemande) || lundiMin);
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

function verifierCreneauModifiable_(date: string, creneau: string): void {
  const d = dateIso_(date);
  if (!d || d < aujourdhui_()) throw new Error('Ce jour est déjà passé.');
  const c = lireCreneauxPeri_().find((x) => x.code === creneau);
  const jour = (new Date(`${d}T12:00:00Z`).getUTCDay());
  if (!c || c.jours.indexOf(jour) === -1) throw new Error('Ce créneau n’existe pas ce jour-là.');
  if (lireFermetures_().some((f) => d >= f.debut && d <= f.fin)) throw new Error('L’école est fermée ce jour-là.');
  if (!modifiablePeri_(d)) throw new Error('Trop tard : ce jour n’est plus modifiable depuis midi. Prévenez l’équipe du périscolaire.');
}

/** Ajoute une ligne par changement dans app_peri_inscriptions. « par » = « P001 Lise MAROT », lisible et sans ambiguïté. */
function ecrirePresences_(changements: [string, string, string, boolean][], moi: Personne): void {
  const par = `${moi.id} ${moi.nom}`;
  if (!changements.length) return;
  const sh = feuille_(ONGLETS_PERI.inscriptions);
  const maintenant = new Date();
  const debut = sh.getLastRow() + 1;
  sh.getRange(debut, 2, changements.length, 1).setNumberFormat('@'); // dates en texte : pas de conversion par Sheets
  sh.getRange(debut, 1, changements.length, 7).setValues(
    changements.map(([date, creneau, enfant, present]) => [maintenant, date, creneau, enfant, present ? 'present' : 'absent', par, '']),
  );
  SpreadsheetApp.flush();
}

/** On peut modifier un jour jusqu'à midi ce jour-là (heure de Paris). */
function modifiablePeri_(date: string): boolean {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') < `${date} ${HEURE_LIMITE_PERI}`;
}

function aujourdhui_(): string {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

/** Calcul de dates en UTC à midi : pas de souci de changement d'heure. */
function ajouterJours_(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function lundiDe_(iso: string): string {
  const jour = new Date(`${iso}T12:00:00Z`).getUTCDay(); // 0 = dimanche
  return ajouterJours_(iso, jour === 0 ? -6 : 1 - jour);
}

// ---------------------------------------------------------------------------
// Lecture des onglets (toujours en texte affiché, comme pour les missions)
// ---------------------------------------------------------------------------

/** Onglets remplis à la main par le bureau, qui changent rarement : gardés 10 minutes en cache. */
function lignesTexteEnCache_(onglet: string): string[][] {
  return enCache_(`onglet|${onglet}`, 600, () => lignesTexte_(onglet));
}

function lignesTexte_(onglet: string): string[][] {
  const sh = classeur_().getSheetByName(onglet);
  if (!sh) return [];
  return sh.getDataRange().getDisplayValues().slice(1).filter((l) => l.some((x) => x.trim() !== ''));
}

function lireEnfants_(): { id: string; prenom: string; nom: string; ambiance: string; parents: string[]; actif: boolean }[] {
  return lignesTexteEnCache_(ONGLETS_PERI.enfants)
    .filter((l) => l[0].trim())
    .map((l) => ({
      id: l[0].trim(),
      prenom: l[1].trim(),
      nom: l[2].trim(),
      ambiance: l[3].trim(),
      parents: l[4].split(/[;,]/).map(normaliserId_).filter(Boolean), // ids de app_parents
      actif: estVrai_(l[5]),
    }));
}

function lireCreneauxPeri_(): { code: string; libelle: string; debut: string; fin: string; jours: number[] }[] {
  return lignesTexteEnCache_(ONGLETS_PERI.creneaux)
    .filter((l) => l[0].trim())
    .map((l) => ({
      code: l[0].trim(),
      libelle: l[1].trim() || l[0].trim(),
      debut: heure_(l[2]),
      fin: heure_(l[3]),
      jours: l[4].split(/[,;\s]+/).map(jourNumero_).filter((j) => j > 0),
    }))
    .sort((a, b) => a.debut.localeCompare(b.debut));
}

/** presences["date|creneau|enfant"] = true si présent. La dernière ligne gagne. */
function lirePresences_(): Record<string, boolean> {
  const res: Record<string, boolean> = {};
  for (const l of lignesTexte_(ONGLETS_PERI.inscriptions)) {
    const statut = l[4].trim().toLowerCase();
    const cle = `${dateIso_(l[1])}|${l[2].trim()}|${l[3].trim()}`;
    if (statut === 'present' || statut === 'active') res[cle] = true; // « active » : ancien nom de « present »
    else if (statut === 'absent' || statut === 'annulee') res[cle] = false;
  }
  return res;
}

function lireFermetures_(): { debut: string; fin: string; motif: string }[] {
  return lignesTexteEnCache_(ONGLETS_PERI.fermetures)
    .map((l) => ({ debut: dateIso_(l[0]), fin: dateIso_(l[1]) || dateIso_(l[0]), motif: (l[2] || '').trim() }))
    .filter((f) => f.debut);
}

function verifierEnfantDuParent_(parentId: string, enfantId: string): void {
  const enfant = lireEnfants_().find((e) => e.id === enfantId);
  if (!enfant || !enfant.actif || enfant.parents.indexOf(parentId) === -1) {
    throw new Error('Cet enfant n’est pas rattaché à votre compte. Contactez le bureau si c’est une erreur.');
  }
}

/** « lundi », « Lundi », « lun » → 1 ; inconnu → 0. */
function jourNumero_(texte: string): number {
  const t = String(texte).trim().toLowerCase().slice(0, 3);
  const i = NOMS_JOURS.findIndex((n) => n.slice(0, 3) === t);
  return i <= 0 ? 0 : i;
}

function estVrai_(v: unknown): boolean {
  const t = String(v).trim().toLowerCase();
  return v === true || t === 'true' || t === 'vrai' || t === 'oui';
}
