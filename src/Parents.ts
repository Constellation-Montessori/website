/**
 * L'onglet parents : LA liste des parents, une ligne par personne.
 *
 *   id | nom | email | telephone | actif | benevole_valide
 *
 *  - id              : identifiant court et unique (P001, P002…). C'est lui qu'on écrit dans la colonne
 *                      « parents » de l'onglet enfants : pas de faute de frappe possible sur un nom.
 *  - nom             : le nom affiché dans l'appli et écrit dans les cases benevole_N des missions.
 *                      Les heures de l'onglet heures sont comptées sur ce nom.
 *  - email           : adresse du recensement, gardée pour les administrateurs. Elle ne sert pas à se connecter.
 *  - telephone       : le numéro qui reçoit le code. +336…, 06…, ou 685604825 si le 0 a sauté
 *                      dans une cellule nombre. Un numéro égale un parent.
 *  - actif           : case cochée = peut se connecter. Décochée = accès coupé (en 10 minutes au plus).
 *  - benevole_valide : case cochée = peut s'inscrire aux missions (habilité par les administrateurs).
 *
 * On peut ajouter d'autres colonnes (remarques…) : l'appli les ignore et ne les montre jamais.
 */

interface Parent {
  id: string;
  nom: string;
  email: string;
  telephone: string;
  actif: boolean;
  benevoleValide: boolean;
}

/** Gardé 10 minutes en cache, vidé dès qu'on modifie le classeur à la main. */
function lireParents_(): Parent[] {
  return lignesEnCache_(ONGLETS.parents)
    .map((l) => ({
      id: normaliserId_(l.id),
      nom: l.nom || [l.prenom, l.famille].filter(Boolean).join(' ').trim() || normaliserId_(l.id),
      email: normaliserEmail_(l.email),
      telephone: telephoneDeLigne_(l),
      actif: estVrai_(l.actif),
      benevoleValide: estVrai_(l.benevole_valide),
    }))
    .filter((p) => p.id);
}

/** Parent actif de ce numéro. Un numéro égale un parent. */
function parentDuTelephone_(telephone: string): Parent | null {
  const t = normaliserTelephone_(telephone);
  return t ? lireParents_().find((p) => p.actif && p.telephone === t) || null : null;
}

/** Le numéro de la ligne, en E.164. La colonne telephone d'abord, puis une colonne « mobile » ou « tel ». */
function telephoneDeLigne_(l: Ligne): string {
  for (const c of clesTelephone_(l)) {
    const n = normaliserTelephone_(l[c]);
    if (n) return n;
  }
  return '';
}

function clesTelephone_(l: Ligne): string[] {
  const cles = Object.keys(l).filter((c) => c === 'telephone' || /tel|mobile|portable/.test(c));
  cles.sort((a, b) => Number(b === 'telephone') - Number(a === 'telephone'));
  return cles;
}

/** « p1 » et « P1 » désignent le même parent. */
function normaliserId_(id: string): string {
  return String(id || '').trim().toUpperCase();
}
