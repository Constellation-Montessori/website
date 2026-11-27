/**
 * L'onglet parents : LA liste des parents, une ligne par personne.
 *
 *   id | nom | email | actif | benevole_valide
 *
 *  - id              : identifiant court et unique (P001, P002…). C'est lui qu'on écrit dans la colonne
 *                      « parents » de l'onglet enfants : pas de faute de frappe possible sur un nom.
 *  - nom             : le nom affiché dans l'appli et écrit dans les cases benevole_N des missions.
 *                      Les heures de l'onglet heures sont comptées sur ce nom.
 *  - email           : l'adresse qui reçoit le code de connexion. Deux parents peuvent partager une adresse :
 *                      la page leur demande alors qui est là.
 *  - actif           : case cochée = peut se connecter. Décochée = accès coupé (en 10 minutes au plus).
 *  - benevole_valide : case cochée = peut s'inscrire aux missions (habilité par le bureau).
 *
 * On peut ajouter d'autres colonnes (téléphone, remarques…) : l'appli les ignore et ne les montre jamais.
 */

interface Parent {
  id: string;
  nom: string;
  email: string;
  actif: boolean;
  benevoleValide: boolean;
}

/** Gardé 10 minutes en cache, vidé dès qu'on modifie le classeur à la main. */
function lireParents_(): Parent[] {
  return lignesEnCache_(ONGLETS.parents)
    .map((l) => ({
      id: normaliserId_(l.id),
      nom: l.nom,
      email: normaliserEmail_(l.email),
      actif: estVrai_(l.actif),
      benevoleValide: estVrai_(l.benevole_valide),
    }))
    .filter((p) => p.id && p.nom);
}

/** Parents ACTIFS liés à cette adresse e-mail (souvent un seul, deux pour un couple qui la partage). */
function parentsDeLEmail_(email: string): Parent[] {
  const e = normaliserEmail_(email);
  return e ? lireParents_().filter((p) => p.actif && p.email === e) : [];
}

/** « p1 » et « P1 » désignent le même parent. */
function normaliserId_(id: string): string {
  return String(id || '').trim().toUpperCase();
}
