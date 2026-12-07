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
 *  - encadrant_peri  : case cochée = peut pointer les présences du périscolaire (le soir). Colonne facultative.
 *
 * L'onglet salaries : l'équipe du périscolaire (salariés et stagiaires), qui se connecte comme les parents (code par SMS).
 *
 *   id | prenom | nom | telephone | email | actif | statut
 *
 *  - id        : S001, S002… (jamais le même qu'un parent : les P… sont aux parents).
 *  - telephone : le numéro qui reçoit le code. Un numéro égale une personne : s'il est aussi celui d'un parent,
 *                c'est le parent qui se connecte (verifierClasseur le signale).
 *  - actif     : case cochée = peut se connecter et pointer (matin et soir).
 *  - statut    : vide (ou « salarié ») = salarié ; « stagiaire » = stagiaire. Un stagiaire pointe et est pointé
 *                le soir comme un parent encadrant, n'est pas présent d'office le matin, ne compte pas dans le
 *                minimum d'adultes du soir, n'a pas accès aux missions ; ses heures vont dans la section
 *                « stagiaire » de peri_synthese. Colonne facultative (ajoutée par installerPointage).
 *
 * On peut ajouter d'autres colonnes (remarques…) : l'appli les ignore et ne les montre jamais.
 */

interface Parent {
  id: string;
  nom: string;
  prenom: string;
  famille: string;
  email: string;
  telephone: string;
  actif: boolean;
  benevoleValide: boolean;
  encadrant: boolean; // case encadrant_peri : pointe le périscolaire du soir
}

interface Salarie {
  id: string;
  prenom: string;
  nomFamille: string;
  nom: string; // « Prénom Nom »
  telephone: string;
  actif: boolean;
  stagiaire: boolean; // colonne statut = « stagiaire »
  statutInconnu: string; // statut ni vide, ni salarié, ni stagiaire (signalé par verifierClasseur)
}

/** Gardé 10 minutes en cache, vidé dès qu'on modifie le classeur à la main. */
function lireParents_(): Parent[] {
  return lignesEnCache_(ONGLETS.parents)
    .map((l) => ({
      id: normaliserId_(l.id),
      nom: l.nom || [l.prenom, l.famille].filter(Boolean).join(' ').trim() || normaliserId_(l.id),
      prenom: l.prenom || '',
      famille: l.famille || '',
      email: normaliserEmail_(l.email),
      telephone: telephoneDeLigne_(l),
      actif: estVrai_(l.actif),
      benevoleValide: estVrai_(l.benevole_valide),
      encadrant: estVrai_(l.encadrant_peri),
    }))
    .filter((p) => p.id);
}

/** Parent actif de ce numéro. Un numéro égale un parent. */
function parentDuTelephone_(telephone: string): Parent | null {
  const t = normaliserTelephone_(telephone);
  return t ? lireParents_().find((p) => p.actif && p.telephone === t) || null : null;
}

/** Salariés du périscolaire. Le nom affiché est « Prénom Nom ». Onglet absent : aucun salarié. */
function lireSalaries_(): Salarie[] {
  return lignesEnCache_(ONGLETS.salaries)
    .map((l) => ({
      id: normaliserId_(l.id),
      prenom: l.prenom || '',
      nomFamille: l.nom || '',
      nom: [l.prenom, l.nom].filter(Boolean).join(' '),
      telephone: telephoneDeLigne_(l),
      actif: estVrai_(l.actif),
      stagiaire: estStagiaire_(l.statut),
      statutInconnu: /^(|salarie|salariee|stagiaire.*)$/.test(clePersonne_(l.statut || '').replace(/[·.]/g, '')) ? '' : (l.statut || ''),
    }))
    .filter((s) => s.id && s.nom);
}

/** Colonne statut : « stagiaire », « Stagiaire », « stagiaire BPJEPS »… */
function estStagiaire_(statut: string | undefined): boolean {
  return clePersonne_(statut || '').indexOf('stagiaire') === 0;
}

/** Salarié actif de ce numéro (seulement si aucun parent actif ne l'a : un numéro égale une personne). */
function salarieDuTelephone_(telephone: string): Salarie | null {
  const t = normaliserTelephone_(telephone);
  return t ? lireSalaries_().find((s) => s.actif && s.telephone === t) || null : null;
}

/** Peut se connecter : un parent actif, ou à défaut un salarié actif. */
function connuDuTelephone_(telephone: string): boolean {
  return !!(parentDuTelephone_(telephone) || salarieDuTelephone_(telephone));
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
