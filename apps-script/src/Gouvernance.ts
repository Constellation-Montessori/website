/**
 * Gouvernance : les cercles de l'association, regroupés par pôle (la « carte des cercles »).
 *
 * Onglets (ligne 1 = en-têtes, voir Classeur.ts), tenus à jour à la main par les coordinateurs de pôle :
 *  - poles            : code | nom | mission | fonction | coordinateur | adjoint
 *                       fonction = la fonction au CA qui coordonne le pôle (Secrétaire, Trésorier, Président).
 *                       coordinateur, adjoint : un id de l'onglet parents (P001). Vide = « à désigner ».
 *  - cercles          : code | pole | nom | mission | responsabilites | limites | slack
 *                       pole = le code du pôle. responsabilites : une par ligne dans la cellule (Ctrl+Entrée).
 *                       slack = l'adresse du canal (https://…). Sans adresse, pas de lien.
 *  - cercle_membres   : cercle | parent | role
 *                       Une ligne par personne et par cercle. parent = un id de l'onglet parents.
 *                       role = referent ou membre ; un autre texte est affiché tel quel.
 *  - demandes_cercles : horodatage | cercle | parent | statut | par
 *                       Écrit par l'appli, en ajout seul : une ligne « en_attente » pour la demande, puis une ligne
 *                       « acceptee » ou « refusee » pour la réponse (par = qui a répondu). Pour un cercle et une
 *                       personne, la dernière ligne compte. On peut aussi changer un statut à la main.
 *
 * Toute personne connectée voit la carte (rubrique « Gouvernance » de l'Espace parents, sur le site).
 * « Demander à rejoindre » ajoute une ligne dans demandes_cercles et renvoie de quoi prévenir le coordinateur du pôle
 * (son e-mail de l'onglet parents). Le courriel part du site (relais.ts, modèle Brevo « demande de cercle »), pas d'ici :
 * demanderCercle tourne aussi sur la copie du classeur (modèle hybride), comme les inscriptions.
 * Le coordinateur du pôle, son adjoint ou un administrateur répond dans la page (repondreDemandeCercle) :
 * accepter ajoute la personne dans cercle_membres. Le classeur ne sert plus que pour le reste (référents, départs…).
 * Les onglets sont créés par poserGouvernance (éditeur), remplis au départ avec la carte du 27/10/2026.
 */

interface MembreVue { nom: string; role: string; referent: boolean }

interface CercleVue {
  code: string;
  nom: string;
  mission: string;
  responsabilites: string[];
  limites: string;
  slack: string; // https://…, sinon vide
  membres: MembreVue[]; // référents d'abord
  membre: boolean; // la personne connectée en fait partie
  demande: boolean; // sa demande attend une réponse
  aTraiter: { id: string; nom: string }[]; // demandes auxquelles la personne connectée peut répondre
}

interface PoleVue {
  nom: string;
  mission: string;
  fonction: string;
  coordinateur: string; // nom affiché, vide = à désigner
  adjoint: string;
  cercles: CercleVue[];
}

const StatutEnAttente = 'en_attente';

// ---------------------------------------------------------------------------
// Fonctions appelées par la page
// ---------------------------------------------------------------------------

/** Le courriel au coordinateur, envoyé par le site avec le modèle Brevo (params = variables du modèle). */
interface CourrielCercle {
  a: { email: string; nom: string };
  repondreA: { email: string; nom: string } | null; // e-mail du parent, s'il est dans le classeur
  params: Record<string, string>;
  dev: boolean; // mode dev (clé CLE_SITE_DEV) : le site n'envoie rien
}

/**
 * Enregistre la demande et renvoie le courriel à envoyer au coordinateur du pôle (le site l'envoie).
 * courriel = null : la demande est gardée dans le classeur, mais personne ne sera prévenu
 * (pas de coordinateur, ou coordinateur sans e-mail).
 */
function demanderCercle(jeton: string, nomChoisi: string, codeCercle: string): { courriel: CourrielCercle | null } {
  const moi = personneConnectee_(jeton, nomChoisi);
  const carte = lireCarte_();
  const code = codeCarte_(codeCercle);
  const cercle = carte.cercles.find((l) => codeCarte_(l.code) === code);
  if (!code || !cercle) throw new Error('Ce cercle n’existe plus. Rechargez la page.');
  const parents = lireParents_().filter((p) => p.actif);
  if (membresDuCercle_(carte, code, parents).some((m) => estMembre_(m, moi))) {
    throw new Error('Vous faites déjà partie de ce cercle.');
  }
  avecVerrou_(() => {
    if (demandesEnAttente_().some((d) => d.cercle === code && d.id === moi.id)) throw new Error('Votre demande pour ce cercle est déjà envoyée.');
    ajouterLignes_(ONGLETS.demandes, [{ horodatage: new Date(), cercle: cercle.code, parent: `${moi.id} ${moi.nom}`, statut: StatutEnAttente }]);
  });

  const pole = carte.poles.find((l) => codeCarte_(l.code) === codeCarte_(cercle.pole));
  const coordinateur = pole ? parentDe_(pole.coordinateur, parents) : null;
  if (!pole || !coordinateur || !coordinateur.email) return { courriel: null };
  const demandeur = parents.find((p) => p.id === moi.id);
  const email = demandeur && demandeur.email ? demandeur.email : '';
  return {
    courriel: {
      a: { email: coordinateur.email, nom: coordinateur.nom },
      repondreA: email ? { email, nom: moi.nom } : null,
      params: {
        coordinateur: coordinateur.nom,
        parent: moi.nom,
        cercle: cercle.nom,
        pole: pole.nom,
        // Phrase toute faite : les modèles Brevo du site n'ont que des variables, pas de condition (tests/modeles-brevo.test.ts).
        contact: email
          ? 'Pour lui répondre, répondez simplement à ce courriel.'
          : 'Son adresse e-mail n’est pas dans le classeur : contactez ce parent sur Slack ou par l’école.',
      },
      dev: modeDev_(),
    },
  };
}

/**
 * Réponse à une demande, par le coordinateur du pôle, son adjoint ou un administrateur. Accepter ajoute la personne
 * dans cercle_membres. Seulement des lignes ajoutées : rien à comparer quand le site les recopie dans le classeur.
 * Renvoie la carte à jour.
 */
function repondreDemandeCercle(jeton: string, nomChoisi: string, codeCercle: string, demandeurId: string, accepter: boolean): PoleVue[] | null {
  const moi = personneConnectee_(jeton, nomChoisi);
  const carte = lireCarte_();
  const code = codeCarte_(codeCercle);
  const cercle = carte.cercles.find((l) => codeCarte_(l.code) === code);
  if (!code || !cercle) throw new Error('Ce cercle n’existe plus. Rechargez la page.');
  const parents = lireParents_().filter((p) => p.actif);
  if (!repondPourLePole_(moi, carte, cercle.pole, parents)) throw new Error('Seule la coordination du pôle peut répondre à cette demande.');
  avecVerrou_(() => {
    const demande = demandesEnAttente_().find((d) => d.cercle === code && d.id === normaliserId_(demandeurId));
    if (!demande) throw new Error('Cette demande a déjà reçu une réponse. Rechargez la page.');
    const parent = parents.find((p) => p.id === demande.id);
    const nom = parent ? parent.nom : demande.nom;
    const dejaMembre = membresDuCercle_(lireCarte_(), code, parents).some((m) => estMembre_(m, { id: demande.id, nom }));
    // Un salarié n'a pas d'id dans l'onglet parents : on inscrit son nom, affiché tel quel.
    if (accepter === true && !dejaMembre) ajouterLignes_(ONGLETS.membres, [{ cercle: cercle.code, parent: parent ? parent.id : nom, role: 'membre' }]);
    ajouterLignes_(ONGLETS.demandes, [{
      horodatage: new Date(), cercle: cercle.code, parent: `${demande.id} ${nom}`,
      statut: accepter === true ? 'acceptee' : 'refusee', par: `${moi.id} ${moi.nom}`,
    }]);
  });
  return gouvernanceOuRien_(moi);
}

/** Qui répond aux demandes d'un pôle : son coordinateur, son adjoint, et les administrateurs (pôle sans coordinateur). */
function repondPourLePole_(moi: Personne, carte: Carte, codePole: string, parents: Parent[]): boolean {
  if (moi.admin) return true;
  const pole = carte.poles.find((l) => codeCarte_(l.code) === codeCarte_(codePole));
  return !!pole && [pole.coordinateur, pole.adjoint].some((v) => { const p = parentDe_(v, parents); return !!p && p.id === moi.id; });
}

// ---------------------------------------------------------------------------
// Vue pour la page
// ---------------------------------------------------------------------------

/** Une erreur dans les onglets des cercles ne doit pas bloquer les missions ni le périscolaire : verifierClasseur la montre. */
function gouvernanceOuRien_(moi: Personne): PoleVue[] | null {
  try {
    return vueGouvernance_(moi);
  } catch (e) {
    console.error('Gouvernance illisible : ' + (e instanceof Error ? e.message : e));
    return null;
  }
}

/** Les pôles et leurs cercles, dans l'ordre du classeur. null tant que la carte n'est pas posée. */
function vueGouvernance_(moi: Personne): PoleVue[] | null {
  const carte = lireCarte_();
  if (!carte.poles.length && !carte.cercles.length) return null;
  const parents = lireParents_().filter((p) => p.actif);
  const demandes = demandesEnAttente_();
  const nomDe = (valeur: string) => {
    const p = parentDe_(valeur, parents);
    return p ? p.nom : nomLibre_(valeur);
  };

  const cercles = carte.cercles.filter((l) => l.code && l.nom).map((l) => {
    const code = codeCarte_(l.code);
    const membres = membresDuCercle_(carte, code, parents);
    const vue: CercleVue = {
      code: l.code,
      nom: l.nom,
      mission: l.mission || '',
      responsabilites: lignesTexte_(l.responsabilites),
      limites: l.limites || '',
      slack: /^https:\/\/\S+$/i.test(String(l.slack || '').trim()) ? String(l.slack).trim() : '',
      membres: membres.map((m) => ({ nom: m.nom, role: roleAffiche_(m.role), referent: m.referent })),
      membre: membres.some((m) => estMembre_(m, moi)),
      demande: demandes.some((d) => d.cercle === code && d.id === moi.id),
      aTraiter: repondPourLePole_(moi, carte, l.pole, parents)
        ? demandes.filter((d) => d.cercle === code).map((d) => {
          const p = parents.find((x) => x.id === d.id);
          return { id: d.id, nom: p ? p.nom : d.nom };
        })
        : [],
    };
    return { pole: codeCarte_(l.pole), vue };
  });

  const codesPoles = carte.poles.filter((l) => l.code && l.nom).map((l) => codeCarte_(l.code));
  const poles: PoleVue[] = carte.poles.filter((l) => l.code && l.nom).map((l) => ({
    nom: l.nom,
    mission: l.mission || '',
    fonction: l.fonction || '',
    coordinateur: nomDe(l.coordinateur),
    adjoint: nomDe(l.adjoint),
    cercles: cercles.filter((c) => c.pole === codeCarte_(l.code)).map((c) => c.vue),
  }));
  const orphelins = cercles.filter((c) => codesPoles.indexOf(c.pole) === -1).map((c) => c.vue);
  if (orphelins.length) poles.push({ nom: 'Autres cercles', mission: '', fonction: '', coordinateur: '', adjoint: '', cercles: orphelins });
  return poles;
}

// ---------------------------------------------------------------------------
// Lecture des onglets
// ---------------------------------------------------------------------------

interface Carte { poles: Ligne[]; cercles: Ligne[]; membres: Ligne[] }

/** Vides tant que poserGouvernance n'a pas été lancée (ONGLETS_FACULTATIFS). */
function lireCarte_(): Carte {
  return {
    poles: lireLignes_(ONGLETS.poles),
    cercles: lireLignes_(ONGLETS.cercles),
    membres: lireLignes_(ONGLETS.membres),
  };
}

interface MembreCarte { nom: string; role: string; referent: boolean; parent: Parent | null }

/** Les membres d'un cercle, référents d'abord. Un id inconnu ou d'un parent inactif n'est pas affiché. */
function membresDuCercle_(carte: Carte, code: string, parents: Parent[]): MembreCarte[] {
  return carte.membres
    .filter((l) => codeCarte_(l.cercle) === code)
    .map((l) => {
      const p = parentDe_(l.parent, parents);
      return { nom: p ? p.nom : nomLibre_(l.parent), role: l.role || '', referent: estReferentCercle_(l.role), parent: p };
    })
    .filter((m) => m.nom)
    .sort((a, b) => Number(b.referent) - Number(a.referent));
}

/** Cette ligne de membre est-elle cette personne ? Par l'id, ou par le nom pour un salarié (texte libre). */
function estMembre_(m: MembreCarte, qui: { id: string; nom: string }): boolean {
  return m.parent ? m.parent.id === qui.id : clePersonne_(m.nom) === clePersonne_(qui.nom);
}

/** Les demandes sans réponse (vide sans l'onglet). Pour un cercle et une personne, la dernière ligne compte. */
function demandesEnAttente_(): { cercle: string; id: string; nom: string }[] {
  const derniere: Record<string, Ligne> = {};
  for (const l of lireLignes_(ONGLETS.demandes)) derniere[`${codeCarte_(l.cercle)}|${idEnTete_(l.parent)}`] = l;
  return Object.keys(derniere).map((k) => derniere[k])
    .filter((l) => [StatutEnAttente, ''].indexOf(cleColonne_(l.statut)) !== -1)
    .map((l) => ({ cercle: codeCarte_(l.cercle), id: idEnTete_(l.parent), nom: l.parent.trim().split(/\s+/).slice(1).join(' ') || l.parent }));
}

/** « P001 », « P001 Camille EXEMPLE » ou « Camille EXEMPLE » → le parent ; sinon null. */
function parentDe_(valeur: string, parents: Parent[]): Parent | null {
  const v = String(valeur || '').trim();
  if (!v) return null;
  const id = idEnTete_(v);
  return parents.find((p) => p.id === id) || parents.find((p) => clePersonne_(p.nom) === clePersonne_(v)) || null;
}

function idEnTete_(valeur: string): string {
  return normaliserId_(String(valeur || '').trim().split(/\s+/)[0]);
}

/** Texte saisi à la place d'un id (ex. « l’équipe éducative ») : affiché tel quel. Un id inconnu n'est pas affiché. */
function nomLibre_(valeur: string): string {
  const v = String(valeur || '').trim();
  return /^P\d+$/i.test(v.split(/\s+/)[0]) ? '' : v;
}

/** « Projet pédagogique » et « projet_pedagogique » désignent le même code. */
function codeCarte_(code: string): string {
  return cleColonne_(code);
}

function estReferentCercle_(role: string): boolean {
  return /^referent/.test(cleColonne_(role));
}

function roleAffiche_(role: string): string {
  if (estReferentCercle_(role)) return 'Référent·e';
  return ['', 'membre'].indexOf(cleColonne_(role)) !== -1 ? '' : String(role).trim();
}

/** Une responsabilité par ligne de la cellule ; les puces collées depuis un document sont retirées. */
function lignesTexte_(texte: string): string[] {
  return String(texte || '').split(/\n/).map((t) => t.replace(/^[\s●•*-]+/, '').trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------
// Contrôles (appelés par verifierClasseur)
// ---------------------------------------------------------------------------

function problemesGouvernance_(tous: Parent[]): string[] {
  const ss = classeur_();
  if (!ss.getSheetByName(ONGLETS.poles) || !ss.getSheetByName(ONGLETS.cercles)) {
    return ['gouvernance : onglets poles et cercles absents. Lancez poserGouvernance.'];
  }
  const carte = lireCarte_();
  const actifs = tous.filter((p) => p.actif);
  const res: string[] = [];

  const doublons = (lignes: Ligne[], onglet: string) => {
    const vus: Record<string, number> = {};
    for (const l of lignes) if (l.code) vus[codeCarte_(l.code)] = (vus[codeCarte_(l.code)] || 0) + 1;
    for (const c of Object.keys(vus)) if (vus[c] > 1) res.push(`${onglet} : le code ${c} est utilisé ${vus[c]} fois.`);
  };
  doublons(carte.poles, ONGLETS.poles);
  doublons(carte.cercles, ONGLETS.cercles);

  for (const l of carte.poles.filter((x) => x.code)) {
    const p = parentDe_(l.coordinateur, actifs);
    if (!String(l.coordinateur || '').trim()) {
      res.push(`poles : ${l.nom} n’a pas de coordinateur : les demandes pour ses cercles sont enregistrées, sans courriel.`);
    } else if (!p) {
      res.push(`poles : ${l.nom}, le coordinateur « ${l.coordinateur} » n’est pas un parent actif.`);
    } else if (!p.email) {
      res.push(`poles : ${l.nom}, le coordinateur ${p.id} (${p.nom}) n’a pas d’e-mail : les demandes ne pourront pas partir.`);
    }
    if (String(l.adjoint || '').trim() && !parentDe_(l.adjoint, actifs)) {
      res.push(`poles : ${l.nom}, l’adjoint « ${l.adjoint} » n’est pas un parent actif.`);
    }
  }

  const codesPoles = carte.poles.map((l) => codeCarte_(l.code));
  for (const l of carte.cercles.filter((x) => x.code)) {
    if (codesPoles.indexOf(codeCarte_(l.pole)) === -1) res.push(`cercles : ${l.nom}, le pôle « ${l.pole} » n’existe pas dans poles.`);
    if (String(l.slack || '').trim() && !/^https:\/\/\S+$/i.test(String(l.slack).trim())) {
      res.push(`cercles : ${l.nom}, le lien Slack « ${l.slack} » ne commence pas par https:// : il n’est pas affiché.`);
    }
  }

  const codesCercles = carte.cercles.map((l) => codeCarte_(l.code));
  for (const l of carte.membres) {
    if (codesCercles.indexOf(codeCarte_(l.cercle)) === -1) res.push(`cercle_membres : ligne ${l._ligne}, le cercle « ${l.cercle} » n’existe pas dans cercles.`);
    // Un texte libre (« l’équipe éducative ») est affiché tel quel : seul un id inconnu ou inactif est signalé.
    if (!parentDe_(l.parent, actifs) && !nomLibre_(l.parent)) res.push(`cercle_membres : ligne ${l._ligne}, « ${l.parent} » n’est pas un parent actif.`);
  }
  return res;
}

// ---------------------------------------------------------------------------
// Mise en place (éditeur)
// ---------------------------------------------------------------------------

/**
 * À lancer une fois depuis l'éditeur : crée les onglets de la gouvernance qui manquent et, s'ils sont vides,
 * y inscrit les pôles et les cercles de la carte du 27/10/2026. Relançable : ne touche pas aux lignes déjà saisies.
 */
function poserGouvernance(): string {
  verifierLanceDepuisEditeur_();
  const bilan = poserGouvernance_();
  signalerModification_(); // pousse l'instantané au site
  console.log(bilan);
  return bilan;
}

function poserGouvernance_(): string {
  const ss = classeur_();
  const faits: string[] = [];
  const parents = feuille_(ONGLETS.parents);
  const ids = colonneEntiere_(parents, ONGLETS.parents, 'id');

  let sh = ss.getSheetByName(ONGLETS.poles);
  if (!sh) {
    sh = nouvelOnglet_(ss, ONGLETS.poles);
    listeDeroulante_(colonneEntiere_(sh, ONGLETS.poles, 'coordinateur'), ids);
    listeDeroulante_(colonneEntiere_(sh, ONGLETS.poles, 'adjoint'), ids);
    texteLong_(sh, ONGLETS.poles, ['mission']);
    faits.push(`onglet ${ONGLETS.poles} créé`);
  }
  if (sh.getLastRow() <= 1) {
    ajouterLignes_(ONGLETS.poles, PolesCarte);
    faits.push(`${PolesCarte.length} pôles de la carte inscrits`);
  }
  const codesPoles = colonneEntiere_(sh, ONGLETS.poles, 'code');

  sh = ss.getSheetByName(ONGLETS.cercles);
  if (!sh) {
    sh = nouvelOnglet_(ss, ONGLETS.cercles);
    listeDeroulante_(colonneEntiere_(sh, ONGLETS.cercles, 'pole'), codesPoles);
    texteLong_(sh, ONGLETS.cercles, ['mission', 'responsabilites', 'limites']);
    faits.push(`onglet ${ONGLETS.cercles} créé`);
  }
  if (sh.getLastRow() <= 1) {
    ajouterLignes_(ONGLETS.cercles, CerclesCarte);
    faits.push(`${CerclesCarte.length} cercles de la carte inscrits`);
  }
  const codesCercles = colonneEntiere_(sh, ONGLETS.cercles, 'code');

  if (!ss.getSheetByName(ONGLETS.membres)) {
    sh = nouvelOnglet_(ss, ONGLETS.membres);
    listeDeroulante_(colonneEntiere_(sh, ONGLETS.membres, 'cercle'), codesCercles);
    listeDeroulante_(colonneEntiere_(sh, ONGLETS.membres, 'parent'), ids);
    colonneEntiere_(sh, ONGLETS.membres, 'role').setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(['referent', 'membre'], true).setAllowInvalid(true).build());
    faits.push(`onglet ${ONGLETS.membres} créé`);
  }
  if (!ss.getSheetByName(ONGLETS.demandes)) {
    nouvelOnglet_(ss, ONGLETS.demandes);
    faits.push(`onglet ${ONGLETS.demandes} créé`);
  }

  return faits.length
    ? `Gouvernance : ${faits.join(', ')}. Remplissez les coordinateurs (onglet poles), les membres (cercle_membres) et les liens Slack (cercles).`
    : 'Gouvernance : tout est déjà en place, rien n’a été modifié.';
}

/** Toute la colonne sous l'en-tête, retrouvée par son nom. */
function colonneEntiere_(sh: GoogleAppsScript.Spreadsheet.Sheet, onglet: string, colonne: string): GoogleAppsScript.Spreadsheet.Range {
  const entetes = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  const col = positions_(entetes, onglet, [colonne])[colonne] + 1;
  return sh.getRange(2, col, sh.getMaxRows() - 1, 1);
}

/** Liste déroulante tirée d'une autre colonne ; une autre valeur reste acceptée. */
function listeDeroulante_(cible: GoogleAppsScript.Spreadsheet.Range, source: GoogleAppsScript.Spreadsheet.Range): void {
  cible.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInRange(source, true).setAllowInvalid(true).build());
}

function texteLong_(sh: GoogleAppsScript.Spreadsheet.Sheet, onglet: string, colonnes: string[]): void {
  for (const c of colonnes) {
    const plage = colonneEntiere_(sh, onglet, c);
    plage.setWrap(true);
    sh.setColumnWidth(plage.getColumn(), 360);
  }
}

// ---------------------------------------------------------------------------
// Carte des cercles du 27/10/2026 (contenu de départ)
// ---------------------------------------------------------------------------

const PolesCarte = [
  {
    code: 'pedagogie', nom: 'Pédagogie & Vie de l’école', fonction: 'Secrétaire',
    mission: 'Garantir l’intégrité du projet éducatif et le bien-être des enfants, en appui de la direction et de l’équipe éducative, et faire vivre la communauté de l’école.',
  },
  {
    code: 'operations', nom: 'Opérations', fonction: 'Trésorier',
    mission: 'Assurer le fonctionnement administratif, financier, matériel et numérique de l’école.',
  },
  {
    code: 'relations_exterieures', nom: 'Relations extérieures', fonction: 'Président',
    mission: 'Assurer la légalité, la reconnaissance et la pérennité de l’école, et faire venir de nouvelles familles.',
  },
];

const CerclesCarte = [
  {
    code: 'projet_pedagogique', pole: 'pedagogie', nom: 'Projet pédagogique',
    mission: 'Faire vivre le projet pédagogique de l’école, en collaboration avec le directeur et l’équipe éducative.',
    responsabilites: [
      'Préparer avec le directeur le projet pédagogique soumis à l’AG, puis ses mises à jour.',
      'Organiser des temps d’échange entre parents et éducateurs sur la pédagogie Montessori.',
      'Proposer des ateliers ou conférences sur la parentalité et la pédagogie pour les familles.',
      'Veiller à ce que les valeurs de l’Association se reflètent dans le projet.',
    ].join('\n'),
    limites: 'Le cercle ne valide ni n’évalue les pratiques individuelles des éducateurs (règlement, section 7.2).',
  },
  {
    code: 'materiel_amenagement', pole: 'pedagogie', nom: 'Matériel & Aménagement',
    mission: 'Veiller à ce que les ambiances disposent du matériel Montessori nécessaire et d’un environnement adapté.',
    responsabilites: [
      'Recenser les besoins en matériel avec l’équipe éducative.',
      'Fabriquer, réparer ou acheter le matériel pédagogique et le mobilier adapté, dans le budget du cercle.',
      'Aider l’équipe éducative à aménager les ambiances, à sa demande.',
    ].join('\n'),
    limites: 'L’aménagement des ambiances reste décidé par l’équipe éducative.',
  },
  {
    code: 'evenements', pole: 'pedagogie', nom: 'Événements',
    mission: 'Créer du lien entre les familles et contribuer au financement de l’école par des événements.',
    responsabilites: [
      'Organiser les fêtes de l’école, marchés et bourses.',
      'Mener de petites actions de financement (ventes de gâteaux, cagnottes) pour le matériel ou les sorties.',
      'Gérer la logistique et le planning des bénévoles lors des événements.',
    ].join('\n'),
    limites: 'Les recettes sont versées sur le compte de l’Association et suivies par le trésorier. Les sorties scolaires restent organisées avec l’APE (règlement, section 4.6).',
  },
  {
    code: 'temps_accueil', pole: 'pedagogie', nom: 'Temps d’accueil',
    mission: 'Organiser la participation des familles aux temps d’accueil.',
    responsabilites: [
      'Établir les calendriers tournants de déjeuner et de garderie (règlement, section 8.3).',
      'Désigner le référent du planning et transmettre chaque semaine le planning au directeur.',
      'Vérifier que seuls les bénévoles autorisés figurent au planning (règlement, section 10.4).',
      'Organiser les remplacements via l’outil d’échange.',
    ].join('\n'),
    limites: 'L’encadrement se fait sous l’autorité du directeur et selon son protocole d’accueil (règlement, section 8.4).',
  },
  {
    code: 'finances', pole: 'operations', nom: 'Finances',
    mission: 'Suivre la facturation, la trésorerie et le budget de l’Association.',
    responsabilites: [
      'Établir les factures de scolarité et de périscolaire, et suivre les paiements.',
      'Traiter les remboursements de frais sur justificatif.',
      'Préparer les déclarations de paie (Chèque emploi associatif) et faire le lien avec l’expert-comptable.',
      'Aider le trésorier à préparer le budget et à suivre le prévisionnel.',
    ].join('\n'),
    limites: 'Les paiements sont effectués par le président ou le trésorier, selon les seuils du règlement (section 6.1). La situation financière des familles et les impayés restent confidentiels (section 10.2).',
  },
  {
    code: 'ressources_humaines', pole: 'operations', nom: 'Ressources humaines',
    mission: 'Assister le président et le directeur dans la gestion administrative du personnel.',
    responsabilites: [
      'Préparer les contrats, avenants, fiches de poste et formalités d’embauche.',
      'Suivre les congés, absences et plannings des salariés, en lien avec le directeur.',
      'Organiser les recrutements : rédaction et diffusion des offres, préparation des entretiens avec le directeur.',
    ].join('\n'),
    limites: 'Les recrutements, ruptures et avenants sont décidés par le CA ; le pouvoir de direction appartient au président. Le cercle ne donne pas d’instructions aux salariés (règlement, section 9.2). La médiation relève du CA (section 9.3).',
  },
  {
    code: 'batiment_jardin', pole: 'operations', nom: 'Bâtiment & Jardin',
    mission: 'Nettoyer, entretenir, aménager et sécuriser les locaux, le jardin et les espaces extérieurs.',
    responsabilites: [
      'Établir le calendrier tournant de ménage (règlement, section 8.3) et s’assurer que le ménage est assuré chaque semaine par les bénévoles.',
      'Organiser les chantiers participatifs de bricolage, d’entretien et de jardinage.',
      'Tenir le registre de sécurité et préparer, avec le directeur, les exercices d’évacuation et les visites de la commission de sécurité.',
      'Suivre les contrats d’assurance et les relations courantes avec le bailleur.',
    ].join('\n'),
    limites: 'Le cercle ne signe ni ne modifie le bail ou les contrats d’assurance, qui sont décidés par le CA et signés par le président.',
  },
  {
    code: 'outils_numeriques', pole: 'operations', nom: 'Outils numériques',
    mission: 'Administrer et sécuriser les outils numériques de l’Association.',
    responsabilites: [
      'Administrer les comptes, la messagerie, l’outil d’échange et le stockage partagé.',
      'Tenir la liste des accès et les retirer au départ d’une personne (règlement, section 10.3).',
      'Veiller à la sécurité des données.',
    ].join('\n'),
    limites: 'Les comptes sont ouverts au nom de l’Association, jamais à titre personnel.',
  },
  {
    code: 'institutions', pole: 'relations_exterieures', nom: 'Institutions',
    mission: 'Entretenir les relations avec les institutions, aux côtés du président et du directeur.',
    responsabilites: [
      'Suivre les échanges avec les services académiques et préparer les inspections avec le directeur.',
      'Faire le lien avec la mairie.',
      'Étudier une affiliation à un réseau Montessori (AMF, AMI), soumise au CA.',
      'Assurer une veille juridique sur les règles applicables aux écoles hors contrat.',
    ].join('\n'),
    limites: 'Le président et le directeur restent les correspondants officiels de l’école (règlement, section 9.1).',
  },
  {
    code: 'financements_annexes', pole: 'relations_exterieures', nom: 'Financements annexes',
    mission: 'Rechercher des ressources complémentaires pour la pérennité de l’école.',
    responsabilites: [
      'Monter les dossiers de subvention auprès des organismes publics et privés.',
      'Développer les partenariats de mécénat avec des entreprises et fondations.',
      'Étudier la location des locaux en dehors des heures scolaires.',
    ].join('\n'),
    limites: 'Aucun reçu fiscal n’est émis sans décision du CA. Toute location suppose une décision du CA et, si le bail l’exige, l’accord du bailleur.',
  },
  {
    code: 'communication', pole: 'relations_exterieures', nom: 'Communication',
    mission: 'Faire connaître l’école et partager ses valeurs.',
    responsabilites: [
      'Définir les messages clés de l’école.',
      'Gérer le site internet, les réseaux sociaux et les plaquettes d’information.',
      'Organiser les journées portes ouvertes.',
    ].join('\n'),
    limites: '',
  },
  {
    code: 'inscriptions_accueil', pole: 'relations_exterieures', nom: 'Inscriptions & Accueil des familles',
    mission: 'Accompagner les familles, du premier contact à leur intégration dans l’école.',
    responsabilites: [
      'Répondre aux demandes et organiser les visites.',
      'Préparer les entretiens d’admission avec le directeur.',
      'Accueillir les nouvelles familles : livret d’accueil, présentation du fonctionnement associatif, invitation à adhérer.',
      'Relancer les familles pour les pièces manquantes, à la demande du directeur.',
    ].join('\n'),
    limites: 'Le directeur décide des admissions, tient le registre des élèves et les dossiers d’inscription, auxquels le cercle n’a pas accès (règlement, section 9.1).',
  },
];
