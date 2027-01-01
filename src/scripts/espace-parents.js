/**
 * Espace parents · Les Petons dans l'Herbe — script de la page /espace-parents.
 *
 * L'appli tourne sur Google Apps Script (dossier apps-script/ de ce dépôt), au-dessus du classeur Google Sheets.
 * La page ne lui parle jamais directement : chaque appel passe par /api/espace-parents (fonction Vercel du site),
 * qui garde le jeton de connexion dans un cookie HttpOnly de 60 jours. La page ne voit donc jamais le jeton ;
 * elle sait seulement si la personne est connectée (le serveur répond CONNEXION_REQUISE sinon).
 * Voir docs/espace-parents.md.
 */
const CLE_NOM = 'petons.benevole';
const CLE_TELEPHONE = 'petons.telephone';
/** « Cet appareil s'est déjà connecté » : sert seulement à choisir le message quand la connexion a expiré. */
const CLE_CONNECTE = 'petons.connecte';
const ERREUR_CONNEXION = 'CONNEXION_REQUISE'; // même valeur que dans Connexion.ts (Apps Script) et le relais
const API = '/api/espace-parents';
let missions = [];
let designables = []; // administrateurs et référents : personnes qu'on peut désigner sur une mission { id, nom, role }
/** Liens de l'Accueil (Slack, documents de l'association…) : envoyés par le serveur du site après connexion. */
let liens = [];
/** Gouvernance : les pôles et leurs cercles (Gouvernance.ts d'Apps Script) ; null tant que le classeur n'en a pas. */
let gouvernance = null;
let gouvEnvois = 0; // demandes pour rejoindre un cercle, et réponses, en cours d'envoi
const CLE_TYPES_EXCLUS = 'petons.typesExclus';
const CLE_MANQUANTES = 'petons.manquantes';

// ----- Périscolaire : grille de la semaine -----
let peri = null;            // dernière vue reçue du serveur (null : pas d'enfant ou pas installé)
let periEnfant = '';        // enfant affiché ; TOUS = toute la fratrie (cocher une case inscrit tous les enfants)
const TOUS = '*';
/** Les enfants concernés par un toucher : l'enfant choisi, ou toute la fratrie. */
const enfantsChoisis = () => (periEnfant === TOUS ? peri.enfants.map((e) => e.id) : [periEnfant]);
/** « Nils + Noam », ou « Les 3 enfants » au-delà de deux. */
const nomFratrie = () => (peri.enfants.length > 2 ? 'Les ' + peri.enfants.length + ' enfants' : peri.enfants.map((e) => e.prenom).join(' + '));
let periEnvois = 0;         // nombre d'envois en cours
let periFile = Promise.resolve();

const JOURS_COURTS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
const jourDuMois = (iso) => Number(iso.slice(8, 10));
const moisCourt = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { month: 'short' });
const heureCourte = (h) => h.replace(':', 'h');
/** « Léa Hélène » → « lea helene » : recherche sans tenir compte des accents ni des majuscules. */
const sansAccents = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** La personne connectée et ses accès : bénévole → missions, parent → périscolaire, encadrant → pointage. */
const moi = () => personne || { nom: '', benevole: false, parent: false, encadrant: false };

// ----- Navigation -----
// L'Accueil montre une carte par rubrique : Missions, Périscolaire, puis les liens (Slack, Documents…).
// Chaque rubrique a sa propre adresse (#missions, #periscolaire/pointage, #liens-1…) : le bouton Retour du
// téléphone ramène à l'Accueil, et un lien peut ouvrir directement une rubrique (ex. le QR code du périscolaire).
// Dans une rubrique, une barre « ‹ Accueil » et son nom ; le Périscolaire a en plus ses onglets.

/** Les onglets du Périscolaire auxquels la personne a droit, dans l'ordre d'affichage. */
function ongletsPeri() {
  const m = moi();
  const res = [];
  // Parent : l'inscription, même pendant le chargement de la grille (peri pas encore reçu).
  if (m.parent && (!peri || peri.enfants.length > 0)) res.push('inscription');
  if (m.encadrant) res.push('pointage');
  if (m.salarie || m.stagiaire || m.admin) res.push('semaine');
  return res;
}
// Missions : bénévoles et salariés (s'inscrire), administrateurs (les gérer).
const aMissions = () => moi().benevole || moi().admin || moi().referent;
/** Gérer les missions (créer, modifier, annuler, y mettre ou retirer quelqu'un) : administrateurs et référents. */
const gereMissions = () => moi().admin || moi().referent;
const aPeri = () => ongletsPeri().length > 0;

// Gouvernance : pour toute personne connectée, dès que le classeur a ses cercles (gouvernance reçue du serveur).
const aGouvernance = () => !!(gouvernance && gouvernance.length);
/** Demandes auxquelles la personne peut répondre (coordination du pôle, administrateurs). */
const demandesATraiter = () => (gouvernance || []).flatMap((p) => p.cercles).flatMap((c) => (c.aTraiter || []).map((d) => ({ cercle: c, ...d })));

/** Lit l'adresse : { rubrique: 'accueil' | 'missions' | 'periscolaire' | 'gouvernance' | 'liens', sous: 'pointage' | '2'… }. */
function routeDeLAdresse() {
  const [rubrique, sous] = decodeURIComponent(location.hash.replace(/^#/, '')).split('/');
  const liensMatch = /^liens-(\d+)$/.exec(rubrique || '');
  if (liensMatch) return { rubrique: 'liens', sous: liensMatch[1] };
  return { rubrique: rubrique || 'accueil', sous: sous || '' };
}

/**
 * Va vers une rubrique (« missions », « periscolaire/pointage »…, '' = Accueil). remplacer : sans ajouter à l'historique.
 * L'historique retient si l'entrée précédente est l'Accueil de l'appli (depuisAccueil) : « ‹ Accueil » ne revient
 * en arrière que dans ce cas, sinon il sortirait de l'appli (page d'accueil du site) ou irait dans une autre rubrique.
 */
function allerA(chemin, remplacer) {
  const adresse = location.pathname + location.search + (chemin ? '#' + chemin : '');
  if (remplacer) {
    const depuisAccueil = !!(history.state && history.state.depuisAccueil);
    history.replaceState({ espace: true, depuisAccueil }, '', adresse);
  } else {
    const depuisAccueil = routeDeLAdresse().rubrique === 'accueil';
    history.pushState({ espace: true, depuisAccueil }, '', adresse);
  }
  afficherRoute();
  window.scrollTo(0, 0);
}

/** Affiche la rubrique de l'adresse. Une rubrique interdite ou inconnue ramène à l'Accueil. */
function afficherRoute() {
  if (!personne) return;
  let { rubrique, sous } = routeDeLAdresse();
  const lienChoisi = rubrique === 'liens' ? liens[Number(sous)] : null;
  if ((rubrique === 'missions' && !aMissions()) || (rubrique === 'periscolaire' && !aPeri()) ||
      (rubrique === 'gouvernance' && !aGouvernance()) ||
      (rubrique === 'liens' && !(lienChoisi && lienChoisi.liens.length > 1)) ||
      ['accueil', 'missions', 'periscolaire', 'gouvernance', 'liens'].indexOf(rubrique) === -1) {
    rubrique = 'accueil';
  }
  const onglets = ongletsPeri();
  const onglet = rubrique === 'periscolaire' ? (onglets.indexOf(sous) !== -1 ? sous : onglets[0]) : '';

  $('vue-accueil').hidden = rubrique !== 'accueil';
  $('vue-missions').hidden = rubrique !== 'missions';
  $('vue-liens').hidden = rubrique !== 'liens';
  $('vue-gouvernance').hidden = rubrique !== 'gouvernance';
  $('vue-peri').hidden = onglet !== 'inscription';
  $('vue-pointage').hidden = onglet !== 'pointage' && onglet !== 'semaine';

  // Titre : « Espace parents » à l'Accueil ; dans une rubrique, son nom, avec « Espace parents » en petit au-dessus.
  $('sur-titre').hidden = rubrique === 'accueil';
  $('titre-page').textContent = rubrique === 'missions' ? 'Missions'
    : rubrique === 'periscolaire' ? 'Périscolaire'
    : rubrique === 'gouvernance' ? 'Gouvernance'
    : lienChoisi ? lienChoisi.titre : 'Espace parents';
  rendreNavBas(rubrique === 'liens' || rubrique === 'gouvernance' ? 'accueil' : rubrique);

  // Onglets du Périscolaire : seulement s'il y en a plusieurs.
  $('peri-onglets').hidden = rubrique !== 'periscolaire' || onglets.length < 2;
  $('peri-onglets').classList.toggle('trois', onglets.length > 2);
  for (const o of ['inscription', 'pointage', 'semaine']) {
    $('onglet-' + o).hidden = onglets.indexOf(o) === -1;
    $('onglet-' + o).setAttribute('aria-selected', o === onglet);
  }
  // Le panneau du pointage sert aussi à la semaine : on précise lequel l'onglet ouvre.
  $('vue-pointage').setAttribute('aria-labelledby', 'onglet-' + (onglet === 'semaine' ? 'semaine' : 'pointage'));

  if (rubrique === 'accueil') rendreAccueil();
  if (rubrique === 'liens') rendreLiens(lienChoisi);
  if (rubrique === 'gouvernance') rendreGouvernance();
  if (onglet === 'pointage' || onglet === 'semaine') {
    const semaine = onglet === 'semaine';
    if (semaine && !psVue) chargerSemainePeri(psLundi);
    psVue = semaine;
    rendrePointage();
  } else {
    psVue = false; // en revenant à l'onglet Semaine, on relit la semaine
  }
}

/** « Accueil » : revient en arrière si on venait de l'Accueil de l'appli (même effet que le bouton Retour), sinon y va. */
function retourAccueil() {
  if (history.state && history.state.depuisAccueil && routeDeLAdresse().rubrique !== 'accueil') history.back();
  else allerA('', true);
}

// ----- Barre d'onglets en bas : Accueil et les rubriques de la personne -----
const ONGLETS_BAS = [
  { rubrique: 'accueil', emoji: '🏠', titre: 'Accueil', visible: () => true },
  { rubrique: 'missions', emoji: '🙋', titre: 'Missions', visible: () => aMissions() },
  { rubrique: 'periscolaire', emoji: '🧒', titre: 'Périscolaire', visible: () => aPeri() },
];
function rendreNavBas(active) {
  const nav = $('nav-bas');
  const onglets = ONGLETS_BAS.filter((o) => o.visible());
  // Une seule rubrique (l'Accueil) : pas de barre.
  nav.hidden = onglets.length < 2;
  document.body.classList.toggle('avec-nav', !nav.hidden);
  nav.innerHTML = '';
  for (const o of onglets) {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = '<span class="nav-emoji" aria-hidden="true"></span><span class="nav-titre"></span>';
    b.querySelector('.nav-emoji').textContent = o.emoji;
    b.querySelector('.nav-titre').textContent = o.titre;
    if (o.rubrique === active) b.setAttribute('aria-current', 'page');
    b.onclick = () => {
      if (o.rubrique === active) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      if (o.rubrique === 'accueil') retourAccueil(); else allerA(o.rubrique);
    };
    nav.appendChild(b);
  }
}

// ----- Menu du compte (pastille aux initiales, en haut à droite) -----
function initiales(n) {
  const mots = String(n || '').trim().split(/\s+/).filter(Boolean);
  return ((mots[0] || '?').charAt(0) + (mots.length > 1 ? mots[mots.length - 1].charAt(0) : '')).toUpperCase();
}
function afficherCompte() {
  $('compte').hidden = false;
  $('bonjour-nom').textContent = nom();
  $('compte-initiales').textContent = initiales(nom());
}
function ouvrirCompte(ouvrir) {
  $('compte-menu').hidden = !ouvrir;
  $('compte-bouton').setAttribute('aria-expanded', ouvrir);
}

/**
 * Rubrique à l'ouverture, quand l'adresse n'en demande pas : le pointage pendant un créneau du périscolaire
 * (de 30 min avant à 30 min après), pour l'encadrant qui arrive ; sinon l'Accueil.
 */
function routeDeDepart() {
  if (location.hash) return;
  const m = moi();
  if (m.encadrant && pointage && pointage.ouvert && pointage.date === pointage.aujourdhui) {
    const mo = pointage.moments[pointage.creneau];
    const h = versMinutes(heureParis());
    if (mo && h >= versMinutes(mo.debut) - 30 && h <= versMinutes(mo.fin) + 30) {
      // L'Accueil reste juste derrière : Retour ou « Accueil » y ramènent, sans sortir de l'appli.
      allerA('', true);
      allerA('periscolaire/pointage');
      return;
    }
  }
  afficherRoute();
}

// ----- Accueil : une carte par rubrique -----
const CARTES = {
  missions: { emoji: '🙋', titre: 'Missions', desc: 'Permanences, ménage, entretien : voir ce qui manque et s’inscrire.' },
  periscolaire: { emoji: '🧒', titre: 'Périscolaire' },
  gouvernance: { emoji: '🌳', titre: 'Gouvernance', desc: 'Les cercles de l’association : qui fait quoi, et comment en rejoindre un.' },
};
/** Ce que la carte Périscolaire propose, selon les onglets de la personne. */
function descriptionPeri() {
  const o = ongletsPeri();
  const morceaux = [];
  if (o.indexOf('inscription') !== -1) morceaux.push('inscrire vos enfants le matin et le soir');
  if (o.indexOf('pointage') !== -1) morceaux.push('pointer les arrivées et départs');
  if (o.indexOf('semaine') !== -1) morceaux.push('voir les effectifs de la semaine');
  const texte = morceaux.join(', ');
  return texte.charAt(0).toUpperCase() + texte.slice(1) + '.';
}

/** Logos affichés à la place de l'emoji (champ « icone » des rubriques de liens.ts). SVG fixes, écrits ici. */
const ICONES = {
  slack: '<svg viewBox="0 0 122.8 122.8" width="24" height="24" focusable="false">' +
    '<path fill="#e01e5a" d="M25.8 77.6c0 7.1-5.8 12.9-12.9 12.9S0 84.7 0 77.6s5.8-12.9 12.9-12.9h12.9v12.9zm6.5 0c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9v32.3c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V77.6z"/>' +
    '<path fill="#36c5f0" d="M45.2 25.8c-7.1 0-12.9-5.8-12.9-12.9S38.1 0 45.2 0s12.9 5.8 12.9 12.9v12.9H45.2zm0 6.5c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H12.9C5.8 58.1 0 52.3 0 45.2s5.8-12.9 12.9-12.9h32.3z"/>' +
    '<path fill="#2eb67d" d="M97 45.2c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9-5.8 12.9-12.9 12.9H97V45.2zm-6.5 0c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V12.9C64.7 5.8 70.5 0 77.6 0s12.9 5.8 12.9 12.9v32.3z"/>' +
    '<path fill="#ecb22e" d="M77.6 97c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9-12.9-5.8-12.9-12.9V97h12.9zm0-6.5c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9h32.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H77.6z"/>' +
    '</svg>',
};

/** Une carte : bouton (rubrique de l'Espace), lien (adresse externe, nouvel onglet) ou, sans action, « Bientôt disponible ». */
function creerCarteAccueil(emoji, titre, desc, action, icone) {
  const externe = typeof action === 'string';
  const carte = document.createElement(externe ? 'a' : action ? 'button' : 'div');
  carte.className = action ? 'hub-carte' : 'hub-carte bientot';
  if (externe) { carte.href = action; carte.target = '_blank'; carte.rel = 'noopener'; }
  else if (action) { carte.type = 'button'; carte.onclick = action; }
  carte.innerHTML = '<span class="hub-emoji" aria-hidden="true"></span><span class="hub-texte"><span class="hub-titre"></span>' +
    '<span class="hub-desc"></span></span><span class="hub-fleche" aria-hidden="true"></span>';
  // Logo connu (SVG fixe ci-dessus, jamais du texte venu du serveur) ; sinon l'emoji.
  if (Object.prototype.hasOwnProperty.call(ICONES, icone)) carte.querySelector('.hub-emoji').innerHTML = ICONES[icone];
  else carte.querySelector('.hub-emoji').textContent = emoji;
  carte.querySelector('.hub-titre').textContent = titre;
  carte.querySelector('.hub-desc').textContent = desc || '';
  carte.querySelector('.hub-fleche').textContent = externe ? '↗' : action ? '›' : 'Bientôt disponible';
  if (!action) carte.querySelector('.hub-fleche').removeAttribute('aria-hidden');
  if (externe) {
    const sr = document.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = ' (nouvel onglet)';
    carte.querySelector('.hub-titre').appendChild(sr);
  }
  return carte;
}

function rendreAccueil() {
  const zone = $('hub-cartes');
  zone.innerHTML = '';
  if (aMissions()) {
    zone.appendChild(creerCarteAccueil(CARTES.missions.emoji, CARTES.missions.titre, CARTES.missions.desc, () => allerA('missions')));
  }
  if (aPeri()) {
    zone.appendChild(creerCarteAccueil(CARTES.periscolaire.emoji, CARTES.periscolaire.titre, descriptionPeri(), () => allerA('periscolaire')));
  }
  if (aGouvernance()) {
    const n = demandesATraiter().length;
    const desc = n ? (n > 1 ? n + ' demandes attendent' : '1 demande attend') + ' votre réponse.' : CARTES.gouvernance.desc;
    zone.appendChild(creerCarteAccueil(CARTES.gouvernance.emoji, CARTES.gouvernance.titre, desc, () => allerA('gouvernance')));
  }
  // Liens (Slack, Documents…) : ils viennent du serveur du site, jamais du HTML public.
  // Une seule adresse : la carte l'ouvre directement. Plusieurs : la carte ouvre la liste. Aucune : « Bientôt disponible ».
  liens.forEach((r, i) => {
    const ls = r.liens || [];
    const action = ls.length === 0 ? null : ls.length === 1 ? ls[0].url : () => allerA('liens-' + i);
    zone.appendChild(creerCarteAccueil(r.emoji || '🔗', r.titre, r.description, action, r.icone));
  });
  if (!zone.children.length) {
    zone.innerHTML = '<p class="vide">Rien à afficher pour le moment.</p>';
  }
}

/** Une rubrique de liens (Documents…) : un lien par ligne, ouvert dans un nouvel onglet. */
function rendreLiens(r) {
  $('liens-description').textContent = r.description || '';
  const ul = $('liens-liste');
  ul.innerHTML = '';
  for (const l of r.liens) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = l.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = l.titre;
    if (l.detail) { const small = document.createElement('small'); small.textContent = l.detail; a.appendChild(small); }
    const sr = document.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = ' (nouvel onglet)';
    a.appendChild(sr);
    li.appendChild(a);
    ul.appendChild(li);
  }
}

async function chargerPeri(lundi) {
  // Pendant le chargement : la grille s'efface derrière une roue, les flèches sont bloquées,
  // et le titre annonce déjà la semaine demandée.
  grilleEnAttente(true);
  $('peri-precedente').disabled = true;
  $('peri-suivante').disabled = true;
  if (lundi) $('peri-semaine').textContent = 'Semaine du ' + jourDuMois(lundi) + ' ' + moisCourt(lundi);
  try {
    const vue = await appeler('getPeri', nom(), lundi || '');
    grilleEnAttente(false);
    appliquerPeri(vue);
  } catch (e) {
    // Échec : on garde la semaine affichée jusque-là (titre et flèches compris).
    grilleEnAttente(false);
    afficherMessage(e.message, true);
    rendrePeri();
  }
}

/** Affiche la vue périscolaire reçue (ou la cache s'il n'y a pas d'enfant rattaché). */
function appliquerPeri(vue) {
  peri = vue;
  const m = moi();
  const aDesEnfants = !!peri && peri.enfants.length > 0;
  if (aDesEnfants) {
    // Fratrie : par défaut, on coche pour tous les enfants à la fois.
    if (periEnfant === TOUS ? peri.enfants.length < 2 : !peri.enfants.some((e) => e.id === periEnfant)) {
      periEnfant = peri.enfants.length > 1 ? TOUS : peri.enfants[0].id;
    }
    rendrePeri();
  } else if (m.parent && !m.benevole && !m.encadrant) {
    afficherMessage('Aucun enfant n’est rattaché à votre nom pour le moment. Contactez les administrateurs.', true);
  }
  afficherRoute();
  sauverInstantane();
}

function rendrePeri() {
  if (!peri) return;
  // Enfants (boutons seulement s'il y en a plusieurs)
  const zone = $('peri-enfants');
  zone.innerHTML = '';
  zone.hidden = peri.enfants.length < 2;
  const choix = peri.enfants.length > 1 ? [{ id: TOUS, prenom: nomFratrie() }].concat(peri.enfants) : peri.enfants;
  for (const e of choix) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = e.prenom;
    b.setAttribute('aria-pressed', e.id === periEnfant);
    b.onclick = () => { periEnfant = e.id; rendrePeri(); };
    zone.appendChild(b);
  }
  $('peri-fratrie').hidden = peri.enfants.length < 2;
  $('legende-fratrie').hidden = periEnfant !== TOUS;
  $('peri-fratrie').textContent = periEnfant === TOUS
    ? 'Une case inscrit (ou désinscrit) tous les enfants. Pour une exception, choisissez un prénom.'
    : peri.enfants.find((e) => e.id === periEnfant).prenom + ' seulement : les autres enfants ne changent pas.';
  const ids = enfantsChoisis();
  const nomsChoisis = periEnfant === TOUS ? peri.enfants.map((e) => e.prenom).join(' et ') : peri.enfants.find((e) => e.id === periEnfant).prenom;

  // Semaine
  const dernier = peri.jours.length ? peri.jours[peri.jours.length - 1].date : peri.lundi;
  $('peri-semaine').textContent = 'Semaine du ' + jourDuMois(peri.lundi) + ' ' + moisCourt(peri.lundi) +
    (peri.jours.length ? ' au ' + jourDuMois(dernier) + ' ' + moisCourt(dernier) : '');
  $('peri-precedente').disabled = peri.lundi <= peri.lundiMin;
  $('peri-suivante').disabled = peri.lundi >= peri.lundiMax;

  // Grille : une ligne par jour, une colonne par créneau
  const grille = $('peri-grille');
  grille.innerHTML = '';
  const tete = grille.createTHead().insertRow();
  tete.appendChild(document.createElement('th'));
  for (const c of peri.creneaux) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = c.libelle;
    const petit = document.createElement('small');
    petit.textContent = heureCourte(c.debut) + '–' + heureCourte(c.fin);
    th.appendChild(petit);
    tete.appendChild(th);
  }
  const corps = grille.createTBody();
  for (const j of peri.jours) {
    const tr = corps.insertRow();
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = JOURS_COURTS[j.jour] + ' ' + jourDuMois(j.date);
    if (!j.modifiable && !j.fermeture) {
      // Jour figé : passé, ou après midi le jour même.
      th.className = 'clos';
      const petit = document.createElement('small');
      petit.textContent = j.date < aujourdhuiClient() ? 'passé' : 'figé à midi';
      th.appendChild(petit);
    }
    tr.appendChild(th);
    if (j.fermeture) {
      const td = tr.insertCell();
      td.colSpan = peri.creneaux.length;
      td.className = 'ferme';
      td.textContent = j.fermeture;
      continue;
    }
    for (const c of peri.creneaux) {
      const td = tr.insertCell();
      const p = etatCase(j, c.code, ids);
      if (p === undefined) continue; // pas ce créneau ce jour-là
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'case' + (j.modifiable ? '' : ' verrou');
      b.setAttribute('aria-pressed', p);
      b.setAttribute('aria-label', nomsChoisis + ', ' + formatJour(j.date) + ', ' + c.libelle +
        (p === 'mixed' ? ', inscrits : ' + inscritsCase(j, c.code, ids).join(', ') : p ? ', inscrit' : ', pas inscrit') +
        (j.modifiable ? '' : ', plus modifiable'));
      dessinerCase(b, p, j.modifiable, inscritsCase(j, c.code, ids));
      b.onclick = () => {
        if (!j.modifiable) { afficherMessage('Ce jour n’est plus modifiable (après midi). Prévenez l’équipe du périscolaire.', true); return; }
        basculerCase(j, c.code, b, ids);
      };
      td.appendChild(b);
    }
  }
}

/** État d'une case pour ces enfants : true (tous inscrits), false (aucun), 'mixed', ou undefined (pas de créneau). */
function etatCase(jour, creneau, ids) {
  const v = ids.map((id) => (jour.presences[id] || {})[creneau]).filter((x) => x !== undefined);
  if (!v.length) return undefined;
  return v.every(Boolean) ? true : v.some(Boolean) ? 'mixed' : false;
}
function inscritsCase(jour, creneau, ids) {
  return peri.enfants.filter((e) => ids.indexOf(e.id) !== -1 && (jour.presences[e.id] || {})[creneau]).map((e) => e.prenom);
}
/** Contenu d'une case : ✓ si inscrit, prénom(s) si une partie de la fratrie, « + » si on peut encore cocher, rien si figé et vide. */
function dessinerCase(bouton, present, modifiable, inscrits) {
  if (present === 'mixed') {
    bouton.innerHTML = '<span class="mixte"></span>';
    bouton.firstChild.textContent = (inscrits || []).join(', ');
    return;
  }
  bouton.innerHTML = present ? '✓' : modifiable ? '<span class="plus" aria-hidden="true">+</span>' : '';
}
function aujourdhuiClient() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }); // format yyyy-MM-dd
}
/** Premier jour que le serveur connaît : le lundi de la semaine dernière (debutFenetreSynchro_ d'Apps Script). */
function debutConsultable() {
  return ajouterJoursClient(lundiDe(aujourdhuiClient()), -7);
}

/** Change la case tout de suite à l'écran, puis envoie au serveur. Les envois partent l'un après l'autre. */
function basculerCase(jour, creneau, bouton, ids) {
  // Tous inscrits → on désinscrit tout le monde ; sinon (aucun ou une partie) → on inscrit tout le monde.
  const present = etatCase(jour, creneau, ids) !== true;
  const enfants = ids.filter((id) => jour.presences[id] && jour.presences[id][creneau] !== undefined && jour.presences[id][creneau] !== present);
  for (const id of enfants) jour.presences[id][creneau] = present;
  bouton.setAttribute('aria-pressed', present);
  dessinerCase(bouton, present, true);
  // La case garde une petite roue tant que SES envois ne sont pas tous partis (on peut la toucher plusieurs fois).
  bouton.dataset.envois = String(Number(bouton.dataset.envois || 0) + 1);
  bouton.classList.add('envoi');
  afficherMessage('');
  periEnvois++;
  afficherEnregistrement();
  periFile = periFile.then(async () => {
    let ok = true;
    try {
      // La case est déjà à jour à l'écran : le serveur se contente d'enregistrer.
      await appeler('changerPresence', nom(), enfants, jour.date, creneau, present);
    } catch (e) {
      ok = false;
      afficherMessage(e.message || 'Une erreur est survenue.', true);
      await chargerPeri(peri.lundi);
    } finally {
      periEnvois--;
      bouton.dataset.envois = String(Number(bouton.dataset.envois) - 1);
      if (bouton.dataset.envois === '0') bouton.classList.remove('envoi');
      afficherEnregistrement(ok);
      if (periEnvois === 0) { rendrePeri(); sauverInstantane(); }
    }
  });
}

/**
 * Ligne d'état sous la grille : « Enregistrement de N modifications… » tant que des envois sont en cours,
 * puis « Enregistré ✓ » pendant 2 secondes. Rien en cas d'erreur (le message d'erreur s'affiche en haut).
 */
let finEnregistrement = null;
function afficherEnregistrement(dernierOk) {
  const ligne = $('peri-enregistrement');
  clearTimeout(finEnregistrement);
  ligne.classList.remove('fini');
  if (periEnvois > 0) {
    // Texte seul : la roue est déjà dans la case touchée.
    ligne.textContent = periEnvois > 1 ? 'Enregistrement de ' + periEnvois + ' modifications…' : 'Enregistrement…';
    return;
  }
  if (dernierOk === false) { ligne.textContent = ''; return; }
  ligne.textContent = 'Enregistré ✓';
  ligne.classList.add('fini');
  finEnregistrement = setTimeout(() => { ligne.textContent = ''; ligne.classList.remove('fini'); }, 2000);
}

async function copierSemainePeri() {
  const n = Number($('peri-nb-semaines').value);
  const bouton = $('peri-copier');
  bouton.disabled = true;
  bouton.textContent = 'Recopie…'; // la roue est sur la grille
  afficherMessage('');
  try {
    await periFile; // attendre les cases en cours d'envoi
    grilleEnAttente(true);
    const res = await appeler('copierSemaine', nom(), enfantsChoisis(), peri.lundi, n);
    peri = res.vue;
    grilleEnAttente(false);
    rendrePeri();
    // Retour discret sur le bouton lui-même, qui reprend son libellé au bout de 2 secondes.
    boutonPret(bouton, 'Recopié ✓');
    setTimeout(() => { bouton.textContent = 'Recopier'; }, 2000);
  } catch (e) {
    grilleEnAttente(false);
    boutonPret(bouton, 'Recopier');
    afficherMessage(e.message || 'Une erreur est survenue.', true);
  }
}

// On mémorise les types décochés : un nouveau type ajouté au classeur est donc affiché par défaut.
let typesExclus = new Set();
let seulementManquantes = true;

/** Emoji et couleurs par type de mission (colonne « Type » du classeur). L'ordre ici est aussi l'ordre d'affichage.
    La couleur sert à la bande à gauche de la carte, à la pastille et au rond dans les filtres.
    Choisir une couleur vive mais assez foncée : le texte de la pastille est écrit en blanc dessus.
    Pour un nouveau type : copier une ligne et changer le nom, l'emoji et la couleur. */
const TYPES = {
  'Périscolaire':           { emoji: '🧒', couleur: '#1f6fd1' }, // bleu
  'Surveillance du midi':   { emoji: '🍽️', couleur: '#a16207' }, // ocre
  'Ménage':                 { emoji: '🧹', couleur: '#17803f' }, // vert
  'Entretien':              { emoji: '🔧', couleur: '#c2410c' }, // orange brique
  'Tâches administratives': { emoji: '📋', couleur: '#7c3aed' }, // violet
  'Communication':          { emoji: '📢', couleur: '#4338ca' }, // indigo
  'Sortie scolaire':        { emoji: '🚌', couleur: '#0e7c86' }, // turquoise
  'Événement / fête':       { emoji: '🎉', couleur: '#c0266d' }, // rose framboise
};
const TYPE_AUTRE = { emoji: '📌', couleur: '#5b6b72' }; // gris, pour un type absent de la liste
const infosType = (t) => TYPES[t] || TYPE_AUTRE;
const emoji = (t) => infosType(t).emoji;
/** Pastille colorée « emoji + type » (couleur prise dans --type, posée sur la carte). */
function pastilleType(t) {
  const p = document.createElement('span');
  p.className = 'pastille';
  p.textContent = emoji(t) + ' ' + t;
  return p;
}
const manque = (m) => m.inscrits.length < m.necessaires;

const $ = (id) => document.getElementById(id);
let personne = null; // { nom, benevole, parent }
const nom = () => (personne ? personne.nom : '');

// Préférences et instantané gardés sur l'appareil. Le jeton de connexion, lui, n'est jamais ici :
// il est dans un cookie HttpOnly posé par le serveur du site (Safari ne l'efface pas au bout de 7 jours).
function lire(cle) { try { return localStorage.getItem(cle); } catch (e) { return null; } }
function ecrire(cle, v) { try { localStorage.setItem(cle, v); } catch (e) {} }

function afficherMessage(texte, erreur) {
  $('message').innerHTML = texte ? '<div class="message' + (erreur ? ' erreur' : '') + '"></div>' : '';
  if (texte) $('message').firstChild.textContent = texte;
}

function effacer(cle) { try { localStorage.removeItem(cle); } catch (e) {} }

/**
 * Appel au serveur du site (/api/espace-parents), qui le transmet à Apps Script avec le jeton du cookie.
 * Réponse : { ok: true, resultat } ou { ok: false, erreur }. Un appel un peu long est signalé en haut de l'écran,
 * sauf si la page montre déjà une roue ailleurs (voir majActivite).
 * Un problème de réseau donne un message contenant « réseau » : le pointage le reconnaît et réessaie plus tard.
 */
async function appelerServeur(fonction, ...args) {
  const fin = debutActivite(fonction);
  try {
    let reponse;
    try {
      reponse = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ fonction, args }),
      });
    } catch (e) {
      throw new Error('Pas de réseau : vérifiez la connexion, puis réessayez.');
    }
    let corps = null;
    try { corps = await reponse.json(); } catch (e) {}
    if (!corps || typeof corps.ok !== 'boolean') {
      throw new Error('Le serveur ne répond pas (réseau ?). Réessayez dans un instant.');
    }
    if (!corps.ok) throw new Error(corps.erreur || 'Une erreur est survenue.');
    fin(true);
    return corps.resultat;
  } catch (e) {
    fin(false);
    throw e;
  }
}

// ----- Activité avec le serveur -----
const ECRITURES = ['changerPresence', 'copierSemaine', 'enregistrerPointages', 'desinscrire', 'inscrire', 'demanderCercle', 'repondreDemandeCercle'];
const enCours = [];          // un élément par appel en cours : 'ecriture' ou 'lecture'
let activiteSuivi = null, activiteFin = null;
function debutActivite(fonction) {
  const genre = ECRITURES.indexOf(fonction) !== -1 ? 'ecriture' : 'lecture';
  enCours.push(genre);
  // Rien tout de suite (pas de clignotement pour un appel rapide), puis on suit ce qui est à l'écran jusqu'à la réponse.
  if (!activiteSuivi) activiteSuivi = setInterval(majActivite, 350);
  let fini = false;
  return (ok) => {
    if (fini) return;
    fini = true;
    enCours.splice(enCours.indexOf(genre), 1);
    if (enCours.length) return;
    clearInterval(activiteSuivi); activiteSuivi = null;
    const t = $('activite-texte');
    const montrait = $('activite').classList.contains('actif');
    $('activite').classList.remove('actif');
    // Fin d'un enregistrement annoncé ici : « Enregistré ✓ » un instant. Sinon on efface (la confirmation ou l'erreur est ailleurs).
    if (ok && montrait && genre === 'ecriture') {
      t.className = 'visible ok';
      t.textContent = 'Enregistré ✓';
      activiteFin = setTimeout(() => { t.className = ''; }, 1500);
    } else if (montrait) t.className = '';
  };
}
/** Une autre roue est-elle déjà à l'écran (dans un bouton, une case, une liste…) ? */
function roueAilleurs() {
  return [...document.querySelectorAll('.roue, .case.envoi')].some((e) => {
    if (e.closest('#activite-texte')) return false;
    const c = e.getBoundingClientRect(); // tout à zéro si l'élément est caché
    return c.width > 0 && c.bottom > 0 && c.top < window.innerHeight;
  });
}
/** Barre et étiquette du haut. Une seule roue à la fois : rien en haut si la page montre déjà l'attente. */
function majActivite() {
  const t = $('activite-texte');
  const montrer = !roueAilleurs();
  if (!montrer && !$('activite').classList.contains('actif')) return;
  clearTimeout(activiteFin);
  $('activite').classList.toggle('actif', montrer);
  t.className = montrer ? 'visible' : '';
  if (!montrer) return;
  const n = enCours.filter((x) => x === 'ecriture').length;
  const texte = n > 1 ? 'Enregistrement (' + n + ')…' : n ? 'Enregistrement…' : 'Chargement…';
  if (t.textContent === texte && t.querySelector('.roue')) return; // déjà affiché : la roue continue de tourner
  t.innerHTML = '<span class="roue" aria-hidden="true"></span>';
  t.appendChild(document.createTextNode(texte));
}

/**
 * Appelle une fonction qui demande d'être connecté (le serveur du site ajoute le jeton du cookie).
 * Pas connecté ou connexion expirée (numéro retiré…) : écran de connexion. Le message d'expiration
 * n'est montré qu'à un appareil qui s'était déjà connecté (pas à quelqu'un qui arrive pour la première fois).
 */
function appeler(fonction, ...args) {
  return appelerServeur(fonction, ...args).catch((e) => {
    if (String(e && e.message).indexOf(ERREUR_CONNEXION) !== -1) {
      const dejaConnecte = !!lire(CLE_CONNECTE);
      seDeconnecter(dejaConnecte ? 'Votre connexion a expiré. Reconnectez-vous avec votre numéro de mobile.' : '', false);
      const err = new Error('Connexion expirée.');
      err.connexion = true;
      throw err;
    }
    throw e;
  });
}

/**
 * Oublie tout ce qui est gardé sur cet appareil (sauf le numéro, pour le pré-remplir) et revient à l'écran de connexion.
 * prevenirServeur : le serveur du site efface aussi le cookie de connexion (inutile quand c'est lui qui vient de refuser).
 */
function seDeconnecter(erreur, prevenirServeur = true) {
  effacer(CLE_CONNECTE); effacer(CLE_NOM); effacer(CLE_INSTANTANE);
  if (prevenirServeur) appelerServeur('seDeconnecter').catch(() => {});
  personne = null; missions = []; designables = []; peri = null; periEnfant = ''; liens = []; gouvernance = null;
  premierChargement = true;
  // Connexion demandée par le serveur : on garde l'adresse, pour y arriver ensuite (lien du courriel vers #gouvernance).
  if (prevenirServeur && location.hash) history.replaceState(null, '', location.pathname + location.search);
  pointage = null; ptChoix = null; // la file d'envoi du pointage, elle, reste : rien n'est perdu
  afficherConnexion(erreur);
}

/** Écran de connexion, étape 1 (numéro de mobile). */
function afficherConnexion(erreur) {
  $('app').hidden = true; $('ecran-connexion').hidden = false;
  $('compte').hidden = true; ouvrirCompte(false);
  $('sur-titre').hidden = true; $('titre-page').textContent = 'Espace parents';
  document.body.classList.remove('avec-nav');
  $('form-telephone').hidden = false; $('form-code').hidden = true;
  $('ecran-connexion').after($('message'));
  afficherMessage(erreur || '', !!erreur);
  $('telephone').value = lire(CLE_TELEPHONE) || '';
  $('telephone').focus();
}

async function envoyerTelephone(e) {
  e.preventDefault();
  const telephone = $('telephone').value.trim();
  if (!telephone) return;
  const bouton = $('bouton-telephone');
  boutonEnAttente(bouton, 'Envoi du code…');
  afficherMessage('');
  try {
    await appelerServeur('demanderCodeConnexion', telephone);
    ecrire(CLE_TELEPHONE, telephone);
    $('form-telephone').hidden = true; $('form-code').hidden = false;
    $('code-envoye-a').textContent = 'Si ce numéro est connu de l’école, un code vient d’y être envoyé (' + telephone +
      '). Il est valable 10 minutes.';
    $('code-recu').value = '';
    $('code-recu').focus();
  } catch (err) { afficherMessage(err.message || 'Une erreur est survenue.', true); }
  boutonPret(bouton, 'Recevoir un code');
}

async function validerCode(e) {
  if (e) e.preventDefault();
  const code = $('code-recu').value.replace(/\D/g, '');
  if (code.length !== 6) { afficherMessage('Le code fait 6 chiffres.', true); return; }
  const bouton = $('bouton-code');
  if (bouton.disabled) return;
  boutonEnAttente(bouton, 'Vérification…');
  afficherMessage('');
  try {
    // Le serveur du site garde le jeton dans un cookie : la page n'a rien à ranger.
    await appelerServeur('validerCodeConnexion', lire(CLE_TELEPHONE) || $('telephone').value, code);
    ecrire(CLE_CONNECTE, '1');
    demarrer();
  } catch (err) {
    afficherMessage(err.message || 'Une erreur est survenue.', true);
    $('code-recu').select();
  }
  boutonPret(bouton, 'Valider');
}

// Même règle que côté serveur : « Camille EXEMPLE (16h15-17h15) » compte pour « Camille EXEMPLE ».
const estInscrit = (m, n) => !!n && m.inscrits.some((x) => x === n || x.indexOf(n + ' ') === 0);
/** « Céline MARTIN (j’arrive vers 14h) » → { nom: 'Céline MARTIN', commentaire: 'j’arrive vers 14h' }. */
const lireCase = (x) => { const r = /^(.*?)\s*\((.*)\)\s*$/.exec(x); return r ? { nom: r[1], commentaire: r[2] } : { nom: x, commentaire: '' }; };
/** Mon commentaire sur ces missions (celui de la première où je suis inscrit·e). */
const monCommentaire = (ms, n) => {
  for (const m of ms) { const x = m.inscrits.find((y) => y === n || y.indexOf(n + ' ') === 0); if (x) return lireCase(x).commentaire; }
  return '';
};

// Une soirée de périscolaire est faite de deux missions d'une heure, réunies sur une seule carte.
const DebutSoir = '16:15', MilieuSoir = '17:15', FinSoir = '18:15';
const estHeureSoir = (m, debut, fin) => m.debut === debut && m.fin === fin &&
  m.type.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase() === 'periscolaire';

/** Une carte = une liste de missions : une seule, ou les deux heures d'une soirée. */
function grouperMissions(liste) {
  const cartes = [];
  for (const m of liste) {
    const soiree = estHeureSoir(m, MilieuSoir, FinSoir) &&
      cartes.find((ms) => ms.length === 1 && ms[0].date === m.date && estHeureSoir(ms[0], DebutSoir, MilieuSoir));
    if (soiree) soiree.push(m); else cartes.push([m]);
  }
  return cartes;
}
const horaireCarte = (ms) => horaire({ debut: ms[0].debut, fin: ms[ms.length - 1].fin });
const confirmeCarte = (ms) => !!confirmation && ms.some((m) => confirmation.cles.indexOf(m.cle) !== -1);

/** Libellé court d'un lien collé dans les remarques, à la place de l'URL complète. */
function libelleLien(url) {
  let hote = '';
  try { hote = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return '🔗 Lien'; }
  if (/slack\.com$/.test(hote)) return '💬 Voir sur Slack';
  if (/^(docs|drive)\.google\.com$/.test(hote)) return '📄 Voir le document';
  if (/^forms\.gle$|^forms\.google\.com$/.test(hote) || /\/forms\//.test(url)) return '📝 Ouvrir le formulaire';
  return '🔗 ' + hote;
}

/** Écrit le texte dans l'élément en transformant les URL en liens courts (sans innerHTML : le texte vient du classeur). */
function remplirAvecLiens(el, texte) {
  el.textContent = '';
  const morceaux = texte.split(/(https?:\/\/[^\s<>"]+)/);
  morceaux.forEach((morceau, i) => {
    if (i % 2 === 0) {
      // « voir : » juste avant un lien devient inutile : le lien dit déjà « Voir… ».
      const t = i + 1 < morceaux.length ? morceau.replace(/\bvoir\s*:?\s*$/i, '') : morceau;
      if (t) el.appendChild(document.createTextNode(t));
      return;
    }
    const url = morceau.replace(/[.,;:!?)]+$/, ''); // ponctuation collée à la fin de l'URL
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = libelleLien(url);
    el.appendChild(a);
    if (url.length < morceau.length) el.appendChild(document.createTextNode(morceau.slice(url.length)));
  });
}

function formatJour(iso) {
  const [a, m, j] = iso.split('-').map(Number);
  return new Date(a, m - 1, j).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
}
/** « 18:30 – 20:00 », « à partir de 14:00 », ou « Horaires à définir » quand l'admin a laissé les heures vides. */
const horaire = (m) => m.debut ? (m.fin ? m.debut + ' – ' + m.fin : 'à partir de ' + m.debut) : 'Horaires à définir';

const typeAffiche = (t) => !typesExclus.has(t);

/** Types présents dans les missions : ceux de TYPES d'abord, puis les autres par ordre alphabétique. */
function typesPresents() {
  const ordre = Object.keys(TYPES);
  const rang = (t) => (ordre.indexOf(t) === -1 ? ordre.length : ordre.indexOf(t));
  return [...new Set(missions.map((m) => m.type))].sort((a, b) => rang(a) - rang(b) || a.localeCompare(b, 'fr'));
}

function rendreFiltres() {
  const types = typesPresents();
  const base = grouperMissions(missions).filter((ms) => !seulementManquantes || ms.some(manque));
  const coches = types.filter(typeAffiche);
  const tout = coches.length === types.length;

  // Bouton et résumé sur l'écran principal.
  const actifs = (tout ? 0 : 1) + (seulementManquantes ? 1 : 0);
  $('ouvrir-filtres').classList.toggle('actif', actifs > 0);
  $('nb-filtres').hidden = actifs === 0;
  $('nb-filtres').textContent = actifs;
  const morceaux = [tout ? 'Tous les types' : coches.length ? coches.join(', ') : 'Aucun type'];
  if (seulementManquantes) morceaux.push('il manque du monde');
  $('resume-filtres').textContent = morceaux.join(' · ');

  // Contenu du panneau.
  $('manquantes').setAttribute('aria-pressed', seulementManquantes);
  $('tout-types').textContent = tout ? 'Tout décocher' : 'Tout cocher';
  const liste = $('types');
  liste.innerHTML = '';
  for (const t of types) {
    const nb = base.filter((ms) => ms[0].type === t).length;
    const l = document.createElement('label');
    l.className = 'option' + (nb === 0 ? ' zero' : '');
    l.innerHTML = '<input type="checkbox"><span class="emoji" aria-hidden="true"></span><span class="libelle"></span><span class="nb"></span>';
    const caseACocher = l.querySelector('input');
    caseACocher.checked = typeAffiche(t);
    caseACocher.setAttribute('aria-label', t + ', ' + nb + ' mission' + (nb > 1 ? 's' : ''));
    caseACocher.onchange = () => {
      if (caseACocher.checked) typesExclus.delete(t); else typesExclus.add(t);
      changerFiltres();
    };
    l.querySelector('.emoji').textContent = emoji(t);
    l.querySelector('.emoji').style.setProperty('--type', infosType(t).couleur);
    l.querySelector('.libelle').textContent = t;
    l.querySelector('.nb').textContent = nb;
    liste.appendChild(l);
  }
  const visibles = base.filter((ms) => typeAffiche(ms[0].type)).length;
  $('voir-missions').textContent = 'Voir ' + visibles + ' mission' + (visibles > 1 ? 's' : '');
}

function ouvrirFiltres(ouvrir) {
  $('voile').hidden = !ouvrir;
  $('panneau-filtres').hidden = !ouvrir;
  document.body.style.overflow = ouvrir ? 'hidden' : '';
  if (ouvrir) $('panneau-filtres').focus(); else $('ouvrir-filtres').focus();
}

function changerFiltres() {
  ecrire(CLE_TYPES_EXCLUS, JSON.stringify([...typesExclus]));
  rendreFiltres(); rendre();
}


/** « Mes prochaines missions » : les 3 premières, puis un lien pour voir les autres. Une soirée de périscolaire = une ligne. */
const MES_VISIBLES = 3;
let mesTout = false;

function rendreMes() {
  const n = nom();
  $('mes').innerHTML = '';
  const miennes = grouperMissions(missions).map((ms) => ms.filter((m) => estInscrit(m, n))).filter((ms) => ms.length);
  if (!miennes.length) return;
  const bloc = document.createElement('div');
  bloc.className = 'mes';
  bloc.innerHTML = '<h2 class="mes-tete">Mes prochaines missions <span class="nb"></span></h2><ul></ul>';
  bloc.querySelector('.nb').textContent = miennes.length;
  const ul = bloc.querySelector('ul');
  for (const ms of mesTout ? miennes : miennes.slice(0, MES_VISIBLES)) {
    const m = ms[0];
    const li = document.createElement('li');
    li.className = 'mes-ligne';
    li.style.setProperty('--type', infosType(m.type).couleur);
    li.innerHTML =
      '<span class="mes-date" aria-hidden="true"><span class="mes-jour"></span><span class="mes-num"></span><span class="mes-mois"></span></span>' +
      '<span class="mes-infos"><span class="mes-titre"></span><span class="mes-heure"></span></span>';
    li.setAttribute('aria-label', formatJour(m.date) + ', ' + horaireCarte(ms) + ', ' + m.intitule);
    li.querySelector('.mes-jour').textContent = JOURS_COURTS[new Date(m.date + 'T12:00:00Z').getUTCDay()];
    li.querySelector('.mes-num').textContent = jourDuMois(m.date);
    li.querySelector('.mes-mois').textContent = moisCourt(m.date);
    li.querySelector('.mes-titre').textContent = emoji(m.type) + ' ' + m.intitule;
    const commentaire = monCommentaire(ms, n);
    li.querySelector('.mes-heure').textContent = horaireCarte(ms) + (m.lieu ? ' · ' + m.lieu : '') + (commentaire ? ' · «\u00a0' + commentaire + '\u00a0»' : '');
    const retirables = ms.filter((x) => x.modifiable);
    if (retirables.length) {
      const retirer = document.createElement('button');
      retirer.type = 'button';
      retirer.className = 'action secondaire mes-retirer';
      retirer.textContent = 'Me retirer';
      retirer.setAttribute('aria-label', 'Me retirer de ' + m.intitule + ', ' + formatJour(m.date));
      retirer.onclick = (e) => { e.stopPropagation(); ouvrirModaleRetrait(retirables); };
      li.appendChild(retirer);
    }
    ul.appendChild(li);
  }
  if (miennes.length > MES_VISIBLES) {
    const suite = document.createElement('button');
    suite.type = 'button';
    suite.className = 'mes-suite';
    const autres = miennes.length - MES_VISIBLES;
    suite.textContent = mesTout ? 'Réduire' : 'Voir ' + (autres > 1 ? 'les ' + autres + ' autres' : 'l’autre');
    suite.setAttribute('aria-expanded', mesTout);
    suite.onclick = () => { mesTout = !mesTout; rendreMes(); };
    bloc.appendChild(suite);
  }
  $('mes').appendChild(bloc);
}

// ----- Se retirer depuis « Mes prochaines missions », après confirmation -----
let missionsARetirer = null;   // une mission, ou les heures d'une soirée où l'on est inscrit

function ouvrirModaleRetrait(ms) {
  missionsARetirer = ms;
  const m = ms[0];
  const bloc = $('modale-mission');
  bloc.style.setProperty('--type', infosType(m.type).couleur);
  bloc.querySelector('strong').textContent = emoji(m.type) + ' ' + m.intitule;
  bloc.querySelector('span').textContent = formatJour(m.date) + ', ' + horaireCarte(ms) + (m.lieu ? ' · ' + m.lieu : '');
  // Lien Slack collé dans les remarques de la mission : on propose de l'ouvrir directement.
  const lienSlack = ((m.remarques || '').match(/https?:\/\/[^\s<>"]*slack\.com[^\s<>"]*/) || [''])[0].replace(/[.,;:!?)]+$/, '');
  $('modale-slack-lien').hidden = !lienSlack;
  if (lienSlack) $('modale-slack-lien').href = lienSlack; else $('modale-slack-lien').removeAttribute('href');
  boutonPret($('modale-confirmer'), 'Oui, me retirer');
  $('modale-annuler').disabled = false;
  $('voile').hidden = false;
  $('modale-retrait').hidden = false;
  document.body.style.overflow = 'hidden';
  $('modale-annuler').focus(); // le choix le plus sûr a le focus
}

function fermerModaleRetrait() {
  if ($('modale-confirmer').disabled) return; // retrait en cours : on attend la réponse
  missionsARetirer = null;
  $('modale-retrait').hidden = true;
  $('voile').hidden = true;
  document.body.style.overflow = '';
}

async function confirmerRetrait() {
  const ms = missionsARetirer;
  if (!ms) return;
  boutonEnAttente($('modale-confirmer'), 'Retrait…');
  $('modale-annuler').disabled = true;
  afficherMessage('');
  let erreur = null;
  try {
    const majs = await appeler('desinscrire', nom(), ...ms.map((m) => m.cle));
    missions = missions.map((x) => majs.find((m) => m.cle === x.cle) || x);
  } catch (e) { erreur = e; }
  boutonPret($('modale-confirmer'), 'Oui, me retirer');
  fermerModaleRetrait();
  if (erreur) {
    afficherMessage(erreur.message || 'Une erreur est survenue.', true);
    await charger();
    return;
  }
  afficherMessage('Vous êtes retiré·e de « ' + ms[0].intitule + ' » (' + formatJour(ms[0].date) + ').');
  rendreFiltres(); rendre();
  sauverInstantane();
}

// ----- Missions : vue « Liste » ou vue « Semaine » -----
const CLE_VUE = 'petons.vueMissions';
let vueMissions = 'semaine'; // 'liste' ou 'semaine' (mémorisé sur l'appareil)
let semaineMissions = '';    // lundi (yyyy-MM-dd) de la semaine affichée dans la vue semaine
let jourChoisi = '';         // jour dont le détail est affiché sous la grille
let chargementMissions = false;
const ROUE_MISSIONS = '<div class="chargement"><span class="roue" aria-hidden="true"></span>Chargement des missions…</div>';
const MAX_PAR_JOUR = 4;      // au-delà, la colonne affiche « +N »

/** Lundi de la semaine qui contient ce jour (yyyy-MM-dd). */
function lundiDe(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * Cartes affichées avec les filtres actuels : une mission, ou les deux heures d'une soirée de périscolaire.
 * La mission qu'on vient de remplir reste visible le temps de la confirmation, même si un filtre la cache.
 */
function cartesVisibles() {
  return grouperMissions(missions).filter((ms) =>
    confirmeCarte(ms) || (typeAffiche(ms[0].type) && (!seulementManquantes || ms.some(manque))));
}

function choisirVue(vue) {
  vueMissions = vue === 'semaine' ? 'semaine' : 'liste';
  ecrire(CLE_VUE, vueMissions);
  rendre();
}

function rendre() {
  rendreMes();
  $('nouvelle-mission').hidden = !gereMissions();
  const enSemaine = vueMissions === 'semaine';
  $('liste').hidden = enSemaine;
  $('calendrier').hidden = !enSemaine;
  $('vue-liste').setAttribute('aria-pressed', !enSemaine);
  $('vue-semaine').setAttribute('aria-pressed', enSemaine);
  if (enSemaine) { rendreSemaine(); return; }

  const liste = $('liste');
  if (chargementMissions) { liste.innerHTML = ROUE_MISSIONS; return; }
  liste.innerHTML = '';
  const visibles = cartesVisibles();
  if (!visibles.length) {
    liste.innerHTML = '<p class="vide">' +
      (missions.some((m) => typeAffiche(m.type)) ? 'Aucune mission à venir ici. Essayez d’élargir les filtres.' : 'Aucun type de mission choisi dans les filtres.') + '</p>';
    return;
  }

  let jourCourant = '';
  for (const ms of visibles) {
    if (ms[0].date !== jourCourant) {
      jourCourant = ms[0].date;
      const h = document.createElement('div');
      h.className = 'jour'; h.textContent = formatJour(jourCourant);
      liste.appendChild(h);
    }
    liste.appendChild(creerCarte(ms));
  }
}

/**
 * Vue semaine : une colonne par jour (lundi → vendredi, + le week-end s'il y a des missions),
 * une étiquette colorée par carte (une soirée de périscolaire = une étiquette). Toucher un jour affiche
 * ses missions en détail sous la grille, avec les mêmes cartes et les mêmes boutons que la vue liste.
 */
function rendreSemaine() {
  const aujourdhui = aujourdhuiClient();
  const lundiMin = lundiDe(aujourdhui);
  const derniere = missions.reduce((max, m) => (m.date > max ? m.date : max), aujourdhui);
  const lundiMax = lundiDe(derniere);
  if (!semaineMissions || semaineMissions < lundiMin) semaineMissions = lundiMin;
  if (semaineMissions > lundiMax) semaineMissions = lundiMax;

  const visibles = cartesVisibles();
  const dimanche = ajouterJoursClient(semaineMissions, 6);
  const vendredi = ajouterJoursClient(semaineMissions, 4);
  const deLaSemaine = visibles.filter((ms) => ms[0].date >= semaineMissions && ms[0].date <= dimanche);
  // Week-end masqué s'il est vide : 5 colonnes, plus lisibles sur téléphone.
  const nbJours = deLaSemaine.some((ms) => ms[0].date > vendredi) ? 7 : 5;
  const jours = [];
  for (let i = 0; i < nbJours; i++) jours.push(ajouterJoursClient(semaineMissions, i));
  // Nouveau jour choisi automatiquement (autre semaine, première ouverture) : on fera défiler la grille jusqu'à lui.
  const recentrer = jours.indexOf(jourChoisi) === -1;
  if (recentrer) {
    // Par défaut : le premier jour (à partir d'aujourd'hui) qui a des missions, sinon aujourd'hui, sinon lundi.
    jourChoisi = jours.find((j) => j >= aujourdhui && deLaSemaine.some((ms) => ms[0].date === j)) ||
      (jours.indexOf(aujourdhui) !== -1 ? aujourdhui : jours[0]);
  }

  // En-tête : semaine et flèches.
  const fin = jours[jours.length - 1];
  $('cal-titre-semaine').textContent = 'Semaine du ' + jourDuMois(semaineMissions) + ' ' + moisCourt(semaineMissions) +
    ' au ' + jourDuMois(fin) + ' ' + moisCourt(fin);
  $('cal-precedente').disabled = semaineMissions <= lundiMin;
  $('cal-suivante').disabled = semaineMissions >= lundiMax;

  // Grille des jours.
  const grille = $('cal-grille');
  const defilement = grille.scrollLeft; // garder la position quand on touche un jour (sur téléphone)
  grille.innerHTML = '';
  grille.style.gridTemplateColumns = 'repeat(' + nbJours + ', minmax(0, 1fr))';
  const n = nom();
  for (const j of jours) {
    const duJour = deLaSemaine.filter((ms) => ms[0].date === j);
    const nbManque = duJour.filter((ms) => ms.some(manque)).length;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cal-jour' + (j === aujourdhui ? ' aujourdhui' : '') + (j < aujourdhui ? ' passe' : '');
    b.setAttribute('aria-pressed', j === jourChoisi);
    b.setAttribute('aria-label', formatJour(j) + ', ' +
      (duJour.length ? duJour.length + ' mission' + (duJour.length > 1 ? 's' : '') : 'aucune mission') +
      (nbManque ? ', il manque du monde sur ' + nbManque : ''));
    const tete = document.createElement('span');
    tete.className = 'cal-tete';
    tete.innerHTML = '<span class="cal-nom"></span><span class="cal-num"></span>';
    tete.firstChild.textContent = JOURS_COURTS[new Date(j + 'T12:00:00Z').getUTCDay()];
    tete.lastChild.textContent = jourDuMois(j);
    b.appendChild(tete);
    for (const ms of duJour.slice(0, MAX_PAR_JOUR)) {
      const m = ms[0];
      const e = document.createElement('span');
      e.className = 'cal-mission ' + (ms.some(manque) ? 'manque' : 'complet') + (ms.some((x) => estInscrit(x, n)) ? ' mienne' : '');
      e.style.setProperty('--type', infosType(m.type).couleur);
      e.innerHTML = '<span class="cal-heure"><span class="cal-emoji"></span><span class="cal-debut"></span></span><span class="cal-titre"></span>';
      e.querySelector('.cal-emoji').textContent = emoji(m.type);
      e.querySelector('.cal-debut').textContent = m.debut || '';
      e.querySelector('.cal-titre').textContent = m.intitule;
      b.appendChild(e);
    }
    if (duJour.length > MAX_PAR_JOUR) {
      const plus = document.createElement('span');
      plus.className = 'cal-plus';
      plus.textContent = '+' + (duJour.length - MAX_PAR_JOUR);
      b.appendChild(plus);
    }
    b.onclick = () => { jourChoisi = j; rendreSemaine(); };
    grille.appendChild(b);
  }
  // Sur téléphone (grille qui défile) : on montre le jour choisi, ou on reste où l'on était.
  if (grille.scrollWidth > grille.clientWidth) {
    const choisi = grille.querySelector('[aria-pressed="true"]');
    grille.scrollLeft = recentrer && choisi ? choisi.offsetLeft - 16 : defilement;
  }

  // Détail du jour choisi.
  const detail = $('cal-detail');
  detail.innerHTML = '';
  if (chargementMissions) { detail.innerHTML = ROUE_MISSIONS; return; }
  if (!deLaSemaine.length) {
    const p = document.createElement('p');
    p.className = 'vide';
    p.textContent = missions.some((m) => typeAffiche(m.type))
      ? 'Aucune mission cette semaine avec ces filtres.' : 'Aucun type de mission choisi dans les filtres.';
    detail.appendChild(p);
    // Raccourci vers la semaine de la prochaine mission visible.
    const prochaine = visibles.find((ms) => ms[0].date > dimanche);
    if (prochaine) {
      const zone = document.createElement('div');
      zone.className = 'cal-vide-actions';
      const aller = document.createElement('button');
      aller.type = 'button';
      aller.className = 'action secondaire';
      aller.textContent = 'Voir la prochaine : ' + formatJour(prochaine[0].date);
      aller.onclick = () => { semaineMissions = lundiDe(prochaine[0].date); jourChoisi = prochaine[0].date; rendreSemaine(); };
      zone.appendChild(aller);
      detail.appendChild(zone);
    }
    return;
  }
  const h = document.createElement('div');
  h.className = 'jour';
  h.textContent = formatJour(jourChoisi);
  detail.appendChild(h);
  const duJourChoisi = deLaSemaine.filter((ms) => ms[0].date === jourChoisi);
  if (!duJourChoisi.length) {
    const p = document.createElement('p');
    p.className = 'vide';
    p.textContent = 'Aucune mission ce jour-là. Touchez un autre jour.';
    detail.appendChild(p);
    return;
  }
  for (const ms of duJourChoisi) detail.appendChild(creerCarte(ms));
}

/**
 * Carte d'une mission (ou des deux heures d'une soirée) : utilisée par les deux vues. De haut en bas :
 *  - émoticône et intitulé, l'état à droite (« il manque 1 » / « complet ✓ ») ; horaire · lieu ; remarques ;
 *  - les inscrits, un par ligne avec leur commentaire (soirée : une ligne par heure, l'heure à gauche) ;
 *  - sur sa propre ligne, un petit « ✎ » pour son commentaire (se retirer : dans « Mes prochaines missions ») ;
 *  - le bas : un seul bouton orange qui vise l'heure qui manque, ou « + Venir en renfort » quand c'est complet.
 */
function creerCarte(ms) {
  const m = ms[0];
  const n = nom();
  const benevole = moi().benevole && !!n;
  const confirme = confirmeCarte(ms);
  const soiree = ms.length > 1;
  const places = Math.max(...ms.map((x) => x.necessaires - x.inscrits.length));
  const el = (tag, cls, texte) => { const e = document.createElement(tag); if (cls) e.className = cls; if (texte != null) e.textContent = texte; return e; };
  const bouton = (texte, cls, lancer, etiquette) => {
    const b = el('button', cls, texte);
    b.type = 'button';
    if (etiquette) b.setAttribute('aria-label', etiquette);
    b.onclick = () => lancer(b);
    return b;
  };
  const quand = m.intitule + ', ' + formatJour(m.date);
  const heuresDe = (liste) => liste.map((x) => heureCourte(x.debut)).join(' et ');
  const carte = el('div', 'mission ' + (places > 0 ? 'manque' : 'complet'));
  carte.style.setProperty('--type', infosType(m.type).couleur);

  // Haut : émoticône et intitulé, l'état à droite ; puis horaire · lieu, et les remarques.
  const haut = el('div', 'carte-haut');
  haut.appendChild(el('div', 'titre', (m.type ? emoji(m.type) + ' ' : '') + m.intitule));
  haut.appendChild(el('span', 'carte-etat', places > 0 ? 'il manque ' + places : 'complet ✓'));
  carte.appendChild(haut);
  const meta = el('div', 'carte-meta', [horaireCarte(ms), m.lieu].filter(Boolean).join(' · '));
  // Administrateurs et référents : « modifier » discret au bout de la ligne horaire · lieu (pas une fois la mission commencée).
  if (gereMissions() && ms.every((x) => x.modifiable)) meta.appendChild(bouton('modifier', 'lien-admin', () => ouvrirMission(ms), 'Modifier la mission, ' + quand));
  carte.appendChild(meta);
  if (m.remarques) { const d = el('div', 'detail'); remplirAvecLiens(d, m.remarques); carte.appendChild(d); }

  // Les places : une pastille par adulte attendu (● pris, ○ libre), puis les noms (« Vous » d'abord, en gras ;
  // commentaire en italique ; « ✎ laisser un commentaire » en bout de sa ligne).
  const peutCommenter = benevole && !confirme && ms.some((x) => x.modifiable && estInscrit(x, n));
  let lienPose = false;
  const personne = (c, montrerCommentaire, lien) => {
    const { nom: nomCase, commentaire } = lireCase(c);
    const moiMeme = !!n && memeNomPage(c, n);
    const span = el('span', 'inscrit' + (moiMeme ? ' moi' : ''));
    span.appendChild(el('span', 'inscrit-nom', moiMeme ? 'Vous' : nomCase));
    if (lien) span.appendChild(lien);
    if (commentaire && montrerCommentaire) span.appendChild(el('span', 'commentaire', ' «\u00a0' + commentaire + '\u00a0»'));
    return span;
  };
  const pastilles = (pris, attendus) => {
    const p = el('span', 'pastilles');
    p.setAttribute('aria-label', pris + ' sur ' + attendus);
    for (let i = 0; i < Math.max(pris, attendus); i++) p.appendChild(el('span', 'pastille-place' + (i < pris ? ' prise' : '')));
    return p;
  };
  const ouvertes = ms.filter((x) => x.modifiable && !estInscrit(x, n) && x.casesLibres > 0);
  const manquantes = ouvertes.filter(manque);
  const miennes = ms.filter((x) => estInscrit(x, n));
  const modeUneHeure = uneHeureOuverte === m.cle;
  const qui = el('div', 'inscrits');
  // Soirée : une seule ligne « 16h15 – 18h15 » tant que tout le monde fait les deux heures ; les heures
  // ne sont détaillées que si quelqu'un n'en fait qu'une (ou si l'on déplie « Une heure seulement ? »).
  const nomsDe = (x) => x.inscrits.map((c) => sansAccents(lireCase(c).nom.trim())).sort().join('|');
  const memesInscrits = soiree && ms.every((x) => nomsDe(x) === nomsDe(ms[0]) && x.necessaires === ms[0].necessaires);
  const detaillee = soiree && (!memesInscrits || modeUneHeure);
  const lignes = detaillee ? ms.map((x) => ({ x, inscrits: x.inscrits, attendus: x.necessaires }))
    : [{ x: m, inscrits: m.inscrits, attendus: m.necessaires }];
  const dejaCommente = new Set();
  for (const { x, inscrits, attendus } of lignes) {
    const ligne = el('div', 'inscrits-ligne');
    if (detaillee) ligne.appendChild(el('span', 'inscrits-heure', heureCourte(x.debut)));
    ligne.appendChild(pastilles(inscrits.length, attendus));
    // « Vous » d'abord. Un commentaire n'est montré qu'une fois par carte (sur la première heure où la personne
    // apparaît). Dès qu'une ligne a un commentaire, une personne par ligne, le commentaire sous son nom ;
    // sinon les noms à la suite, et le lien ✎ en bout de ligne.
    const tries = inscrits.slice().sort((p, q) => (n && memeNomPage(q, n) ? 1 : 0) - (n && memeNomPage(p, n) ? 1 : 0));
    const avecCom = tries.map((c) => { const { nom: nc, commentaire } = lireCase(c); return !!commentaire && !dejaCommente.has(sansAccents(nc.trim())); });
    const enListe = avecCom.some(Boolean);
    const noms = el('span', 'inscrits-noms' + (enListe ? ' en-liste' : ''));
    if (enListe) ligne.classList.add('en-liste');
    let lien = null;
    const monCom = tries.find((c) => n && memeNomPage(c, n));
    if (monCom && peutCommenter && !lienPose) {
      lienPose = true;
      const aUnCommentaire = !!lireCase(monCom).commentaire;
      const ouvert = commentaireOuvert === m.cle;
      lien = bouton(aUnCommentaire ? '✎' : '✎ commentaire', 'lien-mot', () => ouvrirCommentaire(ouvert ? null : ms),
        (aUnCommentaire ? 'Modifier mon commentaire, ' : 'Laisser un commentaire, ') + quand);
      lien.setAttribute('aria-expanded', ouvert);
    }
    tries.forEach((c, i) => {
      if (i && !enListe) noms.appendChild(document.createTextNode(', '));
      noms.appendChild(personne(c, avecCom[i], enListe && c === monCom ? lien : null));
      if (avecCom[i]) dejaCommente.add(sansAccents(lireCase(c).nom.trim()));
    });
    if (lien && !enListe) noms.appendChild(lien);
    if (!inscrits.length) noms.appendChild(el('span', 'personne', 'personne'));
    ligne.appendChild(noms);
    // « Une heure seulement » dépliée : chaque heure qui manque de monde a son propre petit bouton.
    if (soiree && modeUneHeure && manquantes.indexOf(x) !== -1) {
      ligne.appendChild(bouton('Cette heure', 'action secondaire mini', (b) => { uneHeureOuverte = ''; agir('inscrire', [x], b); },
        'Je m’inscris seulement de ' + heureCourte(x.debut) + ' à ' + heureCourte(x.fin) + ', ' + quand));
    }
    qui.appendChild(ligne);
  }
  carte.appendChild(qui);

  // Bas de carte : un seul bouton, et pour une soirée le petit lien « une heure seulement ».
  const bas = el('div', 'carte-bas');
  if (confirme) {
    bas.appendChild(el('div', 'action confirme', confirmation.texte));
  } else if (benevole && miennes.length) {
    // Déjà inscrit·e (se retirer : dans « Mes prochaines missions ») ; soirée : l'autre heure manque de monde ?
    if (manquantes.length) bas.appendChild(bouton('Je m’inscris aussi à ' + heuresDe(manquantes), 'action', (b) => agir('inscrire', manquantes, b)));
  } else if (benevole && manquantes.length) {
    // Soirée : par défaut les deux heures (même si l'une est complète : on y vient en renfort).
    const cible = soiree && ouvertes.length === ms.length ? ouvertes : manquantes;
    bas.appendChild(bouton('Je m’inscris', 'action', (b) => agir('inscrire', cible, b),
      'Je m’inscris' + (soiree ? ' de ' + heureCourte(cible[0].debut) + ' à ' + heureCourte(cible[cible.length - 1].fin) : '') + ', ' + quand));
    if (cible.length > 1) {
      const lien = bouton(modeUneHeure ? 'Annuler' : 'Une heure seulement\u00a0?', 'lien-discret', () => { uneHeureOuverte = modeUneHeure ? '' : m.cle; rendre(); });
      lien.setAttribute('aria-expanded', modeUneHeure);
      bas.appendChild(lien);
    }
  } else if (benevole && ouvertes.length) {
    // Complet partout, mais il reste une case : renfort, sans faire concurrence à un bouton orange.
    bas.appendChild(bouton('+ Venir en renfort', 'action renfort', (b) => agir('inscrire', ouvertes, b), 'Venir en renfort, ' + quand));
  }
  // Une seule ligne de places, sans commentaire ni « Une heure seulement ? » : le bouton se met au bout de cette
  // ligne (pas de blanc sous les pastilles). Sinon il garde sa ligne, en bas à droite.
  const ligneSeule = qui.children.length === 1 && !qui.firstChild.classList.contains('en-liste') && !bas.querySelector('.lien-discret');
  if (bas.childNodes.length && ligneSeule) { bas.classList.add('en-ligne'); qui.firstChild.classList.add('avec-bouton'); qui.firstChild.appendChild(bas); }
  else if (bas.childNodes.length) carte.appendChild(bas);
  if (commentaireOuvert === m.cle) carte.appendChild(formulaireCommentaire(ms));
  return carte;
}


/** « Thomas PETIT (j'arrive vers 19h) » est bien Thomas PETIT (comme estInscrit, case par case). */
const memeNomPage = (c, n) => c === n || c.indexOf(n + ' ') === 0;

// ----- Commentaire sur son inscription (« j’arrive vers 14h ») -----
// Écrit dans la case du classeur après le nom, entre parenthèses ; visible de tous à côté du nom.
const MAX_COMMENTAIRE = 60; // comme dans Code.ts
let uneHeureOuverte = ''; // clé de la soirée dont l'option « une seule heure » est dépliée
let commentaireOuvert = ''; // clé de la carte dont le champ est ouvert
let commentaireBrouillon = ''; // ce qui est tapé (gardé si la liste se redessine)

function ouvrirCommentaire(ms) {
  commentaireOuvert = ms ? ms[0].cle : '';
  commentaireBrouillon = ms ? monCommentaire(ms, nom()) : '';
  rendre();
  const champ = document.querySelector('.commentaire-champ');
  if (champ) { champ.focus(); champ.select(); }
}

function formulaireCommentaire(ms) {
  const f = document.createElement('form');
  f.className = 'commentaire-form';
  f.innerHTML = '<label class="commentaire-label">Votre commentaire, visible à côté de votre nom</label>' +
    '<input class="commentaire-champ" type="text" autocomplete="off" enterkeyhint="done">' +
    '<div class="commentaire-boutons"><button type="submit" class="action">Enregistrer</button>' +
    '<button type="button" class="action secondaire">Annuler</button></div>';
  const champ = f.querySelector('input');
  const id = 'commentaire-' + ms[0].cle.replace(/[^\w]/g, '-');
  champ.id = id;
  f.querySelector('label').htmlFor = id;
  champ.maxLength = MAX_COMMENTAIRE;
  champ.placeholder = 'Ex. J’arrive vers 14h';
  champ.value = commentaireBrouillon;
  champ.oninput = () => { commentaireBrouillon = champ.value; };
  f.querySelector('.secondaire').onclick = () => ouvrirCommentaire(null);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const bouton = f.querySelector('[type=submit]');
    const cles = ms.filter((m) => m.modifiable && estInscrit(m, nom())).map((m) => m.cle);
    boutonEnAttente(bouton, 'Enregistrement…'); afficherMessage('');
    try {
      const majs = await appeler('commenterInscription', nom(), champ.value, ...cles);
      missions = missions.map((x) => majs.find((m) => m.cle === x.cle) || x);
      commentaireOuvert = ''; commentaireBrouillon = '';
      const c = { cles: majs.map((m) => m.cle), texte: 'Enregistré ✓' };
      confirmation = c;
      setTimeout(() => { if (confirmation === c) { confirmation = null; rendreFiltres(); rendre(); } }, 2000);
    } catch (err) {
      boutonPret(bouton);
      afficherMessage(err.message || 'Une erreur est survenue.', true);
      return;
    }
    rendreFiltres(); rendre();
    sauverInstantane();
  };
  return f;
}

/** Bouton qui affiche « Inscrit·e ✓ » ou « Retiré·e ✓ » pendant 2 secondes. cles : les missions de la carte. */
let confirmation = null;

/** ms : une mission, ou les deux heures d'une soirée (tout ou rien côté serveur). */
async function agir(action, ms, bouton) {
  boutonEnAttente(bouton, action === 'inscrire' ? 'Inscription…' : 'Retrait…'); afficherMessage('');
  try {
    const majs = await appeler(action, nom(), ...ms.map((m) => m.cle));
    missions = missions.map((x) => majs.find((m) => m.cle === x.cle) || x);
    const c = { cles: majs.map((m) => m.cle), texte: action === 'inscrire' ? 'Inscrit·e ✓' : 'Retiré·e ✓' };
    confirmation = c;
    setTimeout(() => { if (confirmation === c) { confirmation = null; rendreFiltres(); rendre(); } }, 2000);
  } catch (e) {
    afficherMessage(e.message || 'Une erreur est survenue.', true);
    await charger();
  }
  rendreFiltres(); rendre();
  sauverInstantane();
}

// ----- Gestion des missions (administrateurs) -----
// « + Nouvelle mission » en haut des missions, et « Modifier » sur chaque carte : un panneau par le bas.
// Le serveur revérifie tout (administrateur, date à venir, heures, doublon, école fermée…).
const MAX_PERSONNES = 4; // colonnes benevole_1 à benevole_4 du classeur
let missionEditee = null; // null : nouvelle mission ; sinon les missions de la carte (une, ou les deux heures d'une soirée)
let annulationArmee = false; // « Annuler la mission » demande un second toucher
const estPeri = (t) => sansAccents(t || '') === 'periscolaire';
const inscritsDe = (ms) => [...new Set(ms.flatMap((m) => m.inscrits))];

function ouvrirMission(ms) {
  missionEditee = ms || null;
  annulationArmee = false;
  const m = ms ? ms[0] : null;
  const soiree = !!ms && ms.length > 1;
  $('titre-mission').textContent = !m ? 'Nouvelle mission' : soiree ? 'Modifier la soirée' : 'Modifier la mission';
  // Types : ceux de la liste du script, puis ceux trouvés dans le classeur.
  const types = [...new Set(Object.keys(TYPES).concat(typesPresents()))];
  $('m-type').innerHTML = '';
  for (const t of types) {
    const o = document.createElement('option');
    o.value = t; o.textContent = emoji(t) + ' ' + t;
    $('m-type').appendChild(o);
  }
  $('m-necessaires').innerHTML = '';
  for (let n = 1; n <= MAX_PERSONNES; n++) {
    const o = document.createElement('option');
    o.value = String(n); o.textContent = String(n);
    $('m-necessaires').appendChild(o);
  }
  const demain = ajouterJoursClient(aujourdhuiClient(), 1);
  $('m-type').value = m ? m.type : 'Ménage';
  $('m-intitule').value = m ? m.intitule : '';
  $('m-date').value = m ? m.date : (jourChoisi && jourChoisi >= demain ? jourChoisi : demain);
  $('m-date').min = aujourdhuiClient();
  $('m-debut').value = m ? m.debut : '';
  $('m-fin').value = m ? ms[ms.length - 1].fin : '';
  $('m-lieu').value = m ? m.lieu : '';
  $('m-necessaires').value = String(m ? Math.min(MAX_PERSONNES, m.necessaires) : 1);
  $('m-remarques').value = m ? m.remarques : '';
  $('m-champs-horaires').hidden = soiree;
  $('m-repetition').hidden = !!m;
  $('m-repeter').checked = false;
  $('m-fin-repetition').value = '';
  rendrePersonnesMission();
  $('m-annuler-mission').hidden = !m;
  $('m-annuler-mission').textContent = 'Annuler la mission';
  $('m-enregistrer').textContent = m ? 'Enregistrer' : 'Créer la mission';
  $('m-enregistrer').disabled = false;
  erreurMission('');
  majChampsMission();
  $('voile-mission').hidden = false;
  $('panneau-mission').hidden = false;
  document.body.style.overflow = 'hidden';
  $('panneau-mission').focus();
}

/**
 * « Personnes sur la mission » (modification seulement) : chaque personne avec « Retirer »,
 * puis « Désigner quelqu'un » (parents actifs, salariés, stagiaires) et, pour une soirée, les heures.
 */
function rendrePersonnesMission() {
  const ms = missionEditee;
  $('m-personnes').hidden = !ms;
  if (!ms) return;
  const soiree = ms.length > 1;
  const heures = (m) => heureCourte(m.debut) + '–' + heureCourte(m.fin);
  const liste = $('m-liste-personnes');
  liste.innerHTML = '';
  const inscrits = inscritsDe(ms);
  for (const qui of inscrits) {
    const sur = ms.filter((m) => m.inscrits.indexOf(qui) !== -1);
    const li = document.createElement('li');
    const texte = document.createElement('span');
    texte.className = 'qui';
    texte.textContent = qui;
    if (soiree && sur.length < ms.length) {
      const detail = document.createElement('small');
      detail.textContent = sur.map(heures).join(', ');
      texte.appendChild(detail);
    }
    const retirer = document.createElement('button');
    retirer.type = 'button';
    retirer.className = 'retirer';
    retirer.textContent = 'Retirer';
    retirer.onclick = () => changerPersonneMission('retirerPersonne', qui, sur, retirer);
    li.append(texte, retirer);
    liste.appendChild(li);
  }
  if (!inscrits.length) {
    const li = document.createElement('li');
    li.className = 'vide';
    li.textContent = 'Personne pour l’instant.';
    liste.appendChild(li);
  }
  $('m-inscrits').hidden = !inscrits.length || soiree;
  $('m-inscrits').textContent = 'Si vous changez la date ou l’heure, pensez à prévenir ces personnes.';

  const choix = $('m-personne');
  const avant = choix.value;
  choix.innerHTML = '';
  const premiere = document.createElement('option');
  premiere.value = '';
  premiere.textContent = designables.length ? 'Choisir une personne…' : 'Chargement de la liste…';
  choix.appendChild(premiere);
  for (const p of designables) {
    if (ms.every((m) => estInscrit(m, p.nom))) continue; // déjà sur toute la mission
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.nom + (p.role ? ' (' + p.role + ')' : '');
    choix.appendChild(o);
  }
  choix.value = [...choix.options].some((o) => o.value === avant) ? avant : '';
  $('m-heures-designer').hidden = !soiree;
  if (soiree) {
    const heure = $('m-heure');
    const avantHeure = heure.value;
    heure.innerHTML = '';
    const options = [['tout', 'Les deux heures']].concat(ms.map((m, i) => [String(i), heures(m)]));
    for (const [valeur, texte] of options) {
      const o = document.createElement('option');
      o.value = valeur; o.textContent = texte;
      heure.appendChild(o);
    }
    heure.value = options.some(([v]) => v === avantHeure) ? avantHeure : 'tout';
  }
}

/** Désigner (designerPersonne) ou retirer (retirerPersonne) quelqu'un ; le panneau reste ouvert. */
async function changerPersonneMission(fonction, qui, ms, bouton) {
  if (!ms.length) return;
  erreurMission('');
  const texte = bouton.textContent;
  boutonEnAttente(bouton, fonction === 'retirerPersonne' ? 'Retrait…' : 'Ajout…');
  try {
    missions = await appeler(fonction, nom(), qui, ...ms.map((m) => m.cle));
    // Les clés ne changent pas : on retrouve les missions de la carte dans la liste à jour.
    const cles = (missionEditee || []).map((m) => m.cle);
    missionEditee = missions.filter((m) => cles.indexOf(m.cle) !== -1);
    if (!missionEditee.length) { fermerMission(); rendre(); return; }
    rendreFiltres(); rendre();
    sauverInstantane();
    if (fonction === 'designerPersonne') $('m-personne').value = '';
    rendrePersonnesMission();
    if (fonction === 'designerPersonne') {
      boutonPret(bouton, 'Ajouté ✓');
      setTimeout(() => { if (bouton.textContent === 'Ajouté ✓') bouton.textContent = 'Ajouter'; }, 2000);
    }
  } catch (err) {
    boutonPret(bouton, texte);
    if (err.connexion) { fermerMission(); return; }
    erreurMission(err.message || 'Une erreur est survenue.');
    if (/modifié entre-temps/.test(err.message || '')) charger();
  }
}

function designerChoisi() {
  const ms = missionEditee || [];
  const id = $('m-personne').value;
  if (!id) { erreurMission('Choisissez la personne à désigner.'); return; }
  const h = ms.length > 1 ? $('m-heure').value : 'tout';
  const cible = h === 'tout' ? ms : [ms[Number(h)]];
  changerPersonneMission('designerPersonne', id, cible, $('m-ajouter-personne'));
}

function fermerMission() {
  $('voile-mission').hidden = true;
  $('panneau-mission').hidden = true;
  document.body.style.overflow = '';
  missionEditee = null;
}

function erreurMission(texte) {
  $('m-erreur').hidden = !texte;
  $('m-erreur').textContent = texte || '';
  if (texte) $('m-erreur').scrollIntoView({ block: 'nearest' });
}

/** Périscolaire : une nouvelle soirée est pré-remplie de 16h15 à 18h15 (deux missions d'une heure). */
function majChampsMission(typeChange) {
  const creation = !missionEditee;
  if (creation && typeChange && estPeri($('m-type').value)) {
    if (!$('m-debut').value) $('m-debut').value = '16:15';
    if (!$('m-fin').value) $('m-fin').value = '18:15';
    if (!$('m-intitule').value) $('m-intitule').value = 'Permanence du soir';
  }
  $('m-aide-peri').hidden = !(creation && estPeri($('m-type').value) && $('m-debut').value === '16:15' && $('m-fin').value === '18:15');
  $('m-aide-heures').hidden = estPeri($('m-type').value);
  $('m-jusqu-au').hidden = !$('m-repeter').checked;
  if ($('m-repeter').checked) $('m-fin-repetition').min = ajouterJoursClient($('m-date').value || aujourdhuiClient(), 7);
}

/** Ce qui part au serveur. Sur une soirée, seuls le lieu, le nombre de personnes et les remarques changent. */
function saisieMission() {
  const base = { lieu: $('m-lieu').value, necessaires: Number($('m-necessaires').value), remarques: $('m-remarques').value };
  if (missionEditee && missionEditee.length > 1) return base;
  const s = { ...base, type: $('m-type').value, intitule: $('m-intitule').value, date: $('m-date').value,
    debut: $('m-debut').value, fin: $('m-fin').value };
  if (!missionEditee && $('m-repeter').checked) s.repeterJusquAu = $('m-fin-repetition').value;
  return s;
}

async function enregistrerMission(e) {
  if (e) e.preventDefault();
  const s = saisieMission();
  const soiree = missionEditee && missionEditee.length > 1;
  // Heures facultatives (« Horaires à définir ») ; le périscolaire garde ses heures.
  if (!soiree && !s.date) { erreurMission('Indiquez la date.'); return; }
  if (!soiree && estPeri(s.type) && (!s.debut || !s.fin)) { erreurMission('Indiquez l’heure de début et l’heure de fin du périscolaire.'); return; }
  if (!soiree && s.fin && !s.debut) { erreurMission('Indiquez aussi l’heure de début (ou laissez les deux heures vides).'); return; }
  if (!soiree && s.debut && s.fin && s.fin <= s.debut) { erreurMission('L’heure de fin doit être après l’heure de début.'); return; }
  if (!missionEditee && $('m-repeter').checked && !s.repeterJusquAu) { erreurMission('Choisissez jusqu’à quand la mission se répète.'); return; }
  erreurMission('');
  const bouton = $('m-enregistrer');
  const texte = bouton.textContent;
  boutonEnAttente(bouton, missionEditee ? 'Enregistrement…' : 'Création…');
  try {
    missions = missionEditee
      ? await appeler('modifierMission', nom(), missionEditee.map((m) => m.cle), s)
      : await appeler('creerMission', nom(), s);
    boutonPret(bouton, missionEditee ? 'Enregistré ✓' : 'Créée ✓');
    bouton.disabled = true;
    // On montre la semaine de la mission (vue Semaine), avec son jour ouvert.
    if (s.date) { semaineMissions = lundiDe(s.date); jourChoisi = s.date; }
    rendreFiltres(); rendre();
    sauverInstantane();
    setTimeout(fermerMission, 900);
  } catch (err) {
    boutonPret(bouton, texte);
    if (err.connexion) { fermerMission(); return; }
    erreurMission(err.message || 'Une erreur est survenue.');
    if (/modifié entre-temps/.test(err.message || '')) charger();
  }
}

/** Premier toucher : rappelle qui est inscrit. Second toucher : annule (les lignes sont retirées du classeur). */
async function annulerMissionChoisie() {
  const ms = missionEditee;
  if (!ms) return;
  const bouton = $('m-annuler-mission');
  if (!annulationArmee) {
    annulationArmee = true;
    const inscrits = inscritsDe(ms);
    erreurMission(inscrits.length
      ? 'Attention : ' + inscrits.join(', ') + (inscrits.length > 1 ? ' sont inscrit·es' : ' est inscrit·e') +
        '. Pensez à prévenir sur Slack après l’annulation.'
      : 'Personne n’est inscrit : la mission sera simplement retirée.');
    bouton.textContent = 'Oui, annuler la mission';
    return;
  }
  boutonEnAttente(bouton, 'Annulation…');
  try {
    missions = await appeler('annulerMission', nom(), ...ms.map((m) => m.cle));
    boutonPret(bouton, 'Annulée ✓');
    bouton.disabled = true;
    rendreFiltres(); rendre();
    sauverInstantane();
    setTimeout(fermerMission, 900);
  } catch (err) {
    boutonPret(bouton, 'Annuler la mission');
    annulationArmee = false;
    if (err.connexion) { fermerMission(); return; }
    erreurMission(err.message || 'Une erreur est survenue.');
    if (/modifié entre-temps/.test(err.message || '')) charger();
  }
}

async function charger() {
  chargementMissions = true;
  rendre();
  try {
    const frais = await appeler('chargerTout', nom());
    garderConnexion(frais);
    missions = frais.missions;
    chargementMissions = false;
    rendreFiltres(); rendre();
  }
  catch (e) { chargementMissions = false; afficherMessage(e.message, true); $('liste').innerHTML = ''; $('cal-detail').innerHTML = ''; }
}

/** periConnu : vue périscolaire déjà reçue (undefined = à charger). */
function afficherPage(periConnu) {
  afficherChargement(false);
  afficherMessage('');
  $('page-missions').hidden = false;
  afficherCompte();
  if (!moi().benevole && !moi().parent && !moi().encadrant) {
    afficherMessage('Vous êtes bien connecté·e, mais aucune mission ni aucun enfant n’est encore rattaché à votre nom. Contactez les administrateurs.', true);
  }
  rendre();
  // Missions pas encore chargées : on les demande.
  if (aMissions() && !missions.length) charger();
  // Pointage : déjà reçu avec chargerTout, sinon on le demande.
  if (moi().encadrant) { if (pointage) rendrePointage(); else chargerPointage(); envoyerFilePointage(); }
  if (!moi().parent) appliquerPeri(null); // bénévole sans enfant : rien à charger
  else if (periConnu !== undefined) appliquerPeri(periConnu);
  else {
    peri = null;
    $('peri-grille').innerHTML = '';
    $('peri-enfants').innerHTML = '';
    $('peri-semaine').textContent = 'Chargement…';
    chargerPeri();
  }
  afficherRoute();
  window.scrollTo(0, 0);
}

// ----- Gouvernance : les cercles de l'association, par pôle -----

/** Petit élément avec une classe et un texte (le texte vient du classeur : jamais d'innerHTML). */
function element(balise, classe, texte) {
  const el = document.createElement(balise);
  if (classe) el.className = classe;
  if (texte !== undefined) el.textContent = texte;
  return el;
}

/** Remplace la carte des cercles seulement si elle a changé : les cercles dépliés restent ouverts. */
function majGouvernance(nouvelle) {
  const valeur = Array.isArray(nouvelle) ? nouvelle : null;
  if (JSON.stringify(valeur) === JSON.stringify(gouvernance)) return;
  const avant = aGouvernance();
  gouvernance = valeur;
  if (!personne) return;
  // La carte de l'Accueil apparaît, disparaît ou annonce une demande ; une rubrique devenue vide ramène à l'Accueil.
  if (avant !== aGouvernance() || !$('vue-accueil').hidden) afficherRoute();
  else if (!$('vue-gouvernance').hidden) rendreGouvernance();
}

function rendreGouvernance() {
  const zone = $('gouvernance');
  const ouverts = new Set([...zone.querySelectorAll('details.cercle[open]')].map((d) => d.dataset.code));
  zone.innerHTML = '';
  if (!aGouvernance()) {
    zone.appendChild(element('p', 'vide', 'La carte des cercles n’est pas encore disponible.'));
    return;
  }
  const demandes = demandesATraiter();
  if (demandes.length) zone.appendChild(blocDemandes(demandes));
  for (const pole of gouvernance) {
    const bloc = element('section', 'pole');
    bloc.appendChild(element('h2', '', pole.nom));
    if (pole.mission) bloc.appendChild(element('p', 'pole-mission', pole.mission));
    if (pole.fonction || pole.coordinateur) {
      const coordination = element('p', 'coordination');
      coordination.appendChild(element('strong', '', 'Coordination : '));
      coordination.appendChild(document.createTextNode([pole.fonction, pole.coordinateur || 'à désigner'].filter(Boolean).join(' · ')));
      if (pole.adjoint) coordination.appendChild(document.createTextNode(' (adjoint·e : ' + pole.adjoint + ')'));
      bloc.appendChild(coordination);
    }
    for (const c of pole.cercles) bloc.appendChild(carteCercle(c, ouverts.has(c.code)));
    zone.appendChild(bloc);
  }
}

/** En haut de la rubrique, pour la coordination : une ligne par demande, avec Accepter et Refuser. */
function blocDemandes(demandes) {
  const bloc = element('section', 'demandes');
  bloc.appendChild(element('h2', '', 'Demandes à traiter'));
  for (const d of demandes) {
    const ligne = element('div', 'demande');
    const texte = element('p');
    texte.appendChild(element('strong', '', d.nom));
    texte.appendChild(document.createTextNode(' souhaite rejoindre «\u00a0' + d.cercle.nom + '\u00a0»'));
    ligne.appendChild(texte);
    const boutons = element('div', 'boutons-cercle');
    for (const accepter of [true, false]) {
      const bouton = element('button', accepter ? 'action' : 'action secondaire', accepter ? 'Accepter' : 'Refuser');
      bouton.type = 'button';
      bouton.setAttribute('aria-label', bouton.textContent + ' : ' + d.nom + ', ' + d.cercle.nom);
      bouton.onclick = () => repondreDemande(d, accepter, bouton);
      boutons.appendChild(bouton);
    }
    ligne.appendChild(boutons);
    bloc.appendChild(ligne);
  }
  bloc.appendChild(element('p', 'detail', 'L’appli ne prévient pas la personne de votre réponse : écrivez-lui un mot, surtout en cas de refus.'));
  return bloc;
}

/** Accepter ajoute la personne au cercle. « Acceptée ✓ » un instant, puis la carte à jour. */
async function repondreDemande(d, accepter, bouton) {
  for (const b of bouton.parentElement.children) b.disabled = true;
  boutonEnAttente(bouton, 'Envoi…');
  afficherMessage('');
  gouvEnvois++;
  try {
    const carte = await appeler('repondreDemandeCercle', nom(), d.cercle.code, d.id, accepter);
    if (Array.isArray(carte)) gouvernance = carte;
    sauverInstantane();
    boutonPret(bouton, accepter ? 'Acceptée ✓' : 'Refusée ✓');
    bouton.disabled = true;
    bouton.classList.add('confirme');
    await new Promise((r) => setTimeout(r, 1500));
  } catch (e) {
    if (!e.connexion) afficherMessage(e.message || 'Une erreur est survenue.', true);
  }
  gouvEnvois--;
  // Une autre réponse est en route : son bouton reste affiché, la carte se redessinera après elle.
  if (!gouvEnvois && personne && !$('vue-gouvernance').hidden) rendreGouvernance();
}

/** Icône de personne et le nombre, lu « 0 membre », « 1 membre », « 3 membres ». */
function pastilleMembres(n) {
  const s = element('span', 'nb-membres');
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', n + ' membre' + (n > 1 ? 's' : ''));
  s.innerHTML = '<svg class="icone-personne" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
    '<path fill="currentColor" d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-2.7 0-8 1.3-8 4v2h16v-2c0-2.7-5.3-4-8-4z"/></svg>';
  s.appendChild(document.createTextNode(String(n)));
  return s;
}

/** Un cercle, replié : nom, raison d'être, nombre de membres. Ouvert : responsabilités, membres, boutons. */
function carteCercle(c, ouvert) {
  const carte = element('details', 'cercle');
  carte.dataset.code = c.code;
  if (ouvert) carte.open = true;
  const resume = element('summary');
  const tete = element('span', 'tete-cercle');
  tete.appendChild(element('span', 'titre', c.nom));
  tete.appendChild(pastilleMembres(c.membres.length));
  resume.appendChild(tete);
  if (c.mission) resume.appendChild(element('span', 'detail', c.mission));
  carte.appendChild(resume);

  const corps = element('div', 'cercle-corps');
  if (c.responsabilites.length || c.limites) {
    const plus = element('details', 'plus');
    plus.appendChild(element('summary', '', c.limites ? 'Responsabilités et limites' : 'Responsabilités'));
    if (c.responsabilites.length) {
      const ul = element('ul');
      for (const r of c.responsabilites) ul.appendChild(element('li', '', r));
      plus.appendChild(ul);
    }
    if (c.limites) plus.appendChild(element('p', '', 'Limites : ' + c.limites));
    corps.appendChild(plus);
  }
  if (!c.membres.some((m) => m.referent)) corps.appendChild(element('p', 'noms', 'Référent·e : pas encore désigné·e'));
  if (c.membres.length) {
    const ul = element('ul', 'membres');
    ul.setAttribute('aria-label', 'Membres du cercle');
    for (const m of c.membres) ul.appendChild(element('li', m.referent ? 'referent' : '', m.role ? m.nom + ' · ' + m.role : m.nom));
    corps.appendChild(ul);
  }

  const boutons = element('div', 'boutons-cercle');
  if (c.membre) {
    boutons.appendChild(element('span', 'fait-partie', 'Vous en faites partie ✓'));
  } else {
    const bouton = element('button', 'action', c.demande ? 'Demande envoyée' : 'Demander à rejoindre');
    bouton.type = 'button';
    bouton.disabled = c.demande;
    bouton.onclick = () => demanderCercle(c, bouton);
    boutons.appendChild(bouton);
  }
  if (c.slack) {
    const lien = element('a', 'action secondaire', '💬 Canal Slack');
    lien.href = c.slack;
    lien.target = '_blank';
    lien.rel = 'noopener';
    lien.appendChild(element('span', 'sr-only', ' (nouvel onglet)'));
    boutons.appendChild(lien);
  }
  corps.appendChild(boutons);
  carte.appendChild(corps);
  return carte;
}

/**
 * La demande part au classeur ; le site prévient le coordinateur du pôle par courriel (Brevo).
 * Le bouton dit « Envoyée ✓ » (« Enregistrée ✓ » si personne n'a pu être prévenu), puis « Demande envoyée ».
 */
async function demanderCercle(cercle, bouton) {
  boutonEnAttente(bouton, 'Envoi…');
  afficherMessage('');
  gouvEnvois++;
  try {
    const res = await appeler('demanderCercle', nom(), cercle.code);
    cercle.demande = true;
    sauverInstantane();
    boutonPret(bouton, res && res.courriel ? 'Envoyée ✓' : 'Enregistrée ✓');
    bouton.disabled = true;
    bouton.classList.add('confirme');
    if (!res || !res.courriel) {
      afficherMessage('Votre demande est enregistrée, mais le coordinateur du pôle n’a pas pu être prévenu par courriel. Prévenez-le sur Slack ou à l’école.', true);
    }
    setTimeout(() => { bouton.classList.remove('confirme'); bouton.textContent = 'Demande envoyée'; }, 2000);
  } catch (e) {
    boutonPret(bouton, 'Demander à rejoindre');
    if (!e.connexion) afficherMessage(e.message || 'Une erreur est survenue.', true);
  }
  gouvEnvois--;
}

// ----- Instantané : les dernières données reçues, gardées sur l'appareil -----
// À l'ouverture, on les affiche tout de suite, puis on les remplace par les données fraîches.
const CLE_INSTANTANE = 'petons.instantane';

function sauverInstantane() {
  if (!nom()) return;
  // Le pointage n'est gardé que s'il s'agit du créneau en cours (pas d'un jour passé consulté par un administrateur).
  const pt = pointage && !ptChoix ? pointage : null;
  try { localStorage.setItem(CLE_INSTANTANE, JSON.stringify({ personne, missions, peri, pointage: pt, liens, gouvernance })); } catch (e) {}
}
function lireInstantane() {
  try { return JSON.parse(localStorage.getItem(CLE_INSTANTANE) || 'null'); } catch (e) { return null; }
}

/** Bouton en attente du serveur : bloqué, avec une petite roue et un texte (« Envoi… »). */
function boutonEnAttente(bouton, texte) {
  bouton.disabled = true;
  bouton.setAttribute('aria-busy', 'true');
  bouton.innerHTML = '<span class="roue dans-bouton" aria-hidden="true"></span>';
  bouton.appendChild(document.createTextNode(texte));
}
/** Fin de l'attente : le bouton reprend un texte et redevient utilisable. */
function boutonPret(bouton, texte) {
  bouton.removeAttribute('aria-busy');
  bouton.textContent = texte;
  bouton.disabled = false;
}
/** La grille du périscolaire pâlit sous une roue (true) ou redevient normale (false). */
function grilleEnAttente(oui) {
  $('peri-zone').classList.toggle('en-charge', oui);
  if (oui) $('peri-zone').setAttribute('aria-busy', 'true'); else $('peri-zone').removeAttribute('aria-busy');
}

/** Roue « Chargement… » en plein écran (texte), ou rien (false). */
function afficherChargement(texte) {
  $('chargement').hidden = !texte;
  if (texte) $('chargement-texte').textContent = texte;
}

/** Le premier chargement complet après l'ouverture choisit la rubrique de départ (routeDeDepart). */
let premierChargement = true;

async function demarrer() {
  $('ecran-connexion').hidden = true; $('app').hidden = false;
  $('page-missions').before($('message'));
  afficherMessage('');
  $('page-missions').hidden = true;

  // 1. Affichage immédiat avec l'instantané, s'il décrit le parent connecté.
  const inst = lireInstantane();
  let dejaAffiche = false;
  if (inst && inst.personne && Array.isArray(inst.missions)) {
    personne = inst.personne;
    missions = inst.missions;
    liens = Array.isArray(inst.liens) ? inst.liens : [];
    gouvernance = Array.isArray(inst.gouvernance) ? inst.gouvernance : null;
    // Pointage gardé d'un autre jour : on ne le montre pas (il sera rechargé).
    pointage = inst.pointage && inst.pointage.date === aujourdhuiClient() ? appliquerFileSurVue(inst.pointage) : null;
    rendreFiltres();
    afficherPage(inst.peri || null);
    dejaAffiche = true;
  }
  // Rien à montrer en attendant (première ouverture, juste après la connexion) : la roue.
  if (!dejaAffiche) afficherChargement('Chargement de votre espace…');

  // 2. Données fraîches, en un seul appel au serveur.
  try {
    const frais = await appeler('chargerTout', nom());
    dernierChargement = Date.now();
    garderConnexion(frais);
    const autre = !dejaAffiche || nom() !== frais.personne.nom;
    personne = frais.personne;
    missions = frais.missions;
    if (!ptChoix) pointage = appliquerFileSurVue(frais.pointage || null);
    if (autre) afficherPage(frais.peri);
    else if (periEnvois === 0 && (!peri || !frais.peri || peri.lundi === frais.peri.lundi)) appliquerPeri(frais.peri);
    if (moi().encadrant) { rendrePointage(); envoyerFilePointage(); }
    if (premierChargement) { premierChargement = false; routeDeDepart(); } else afficherRoute();
    rendreFiltres();
    rendre();
    sauverInstantane();
  } catch (e) { if (!e.connexion) afficherMessage(e.message, true); }
  afficherChargement(false);
}

// ----- Pointage du jour (encadrants : salariés, parents « encadrant_peri », admins) -----
// L'écran se met à jour tout de suite ; chaque saisie part ensuite dans une file d'envoi.
// La file est gardée sur le téléphone (localStorage) : sans réseau, rien n'est perdu, tout repart au retour du réseau.
// Chaque saisie porte l'état COMPLET de la personne (arrivée, départ, statut) : la renvoyer deux fois est sans danger.
const CLE_FILE_POINTAGE = 'petons.pointage.file';
let pointage = null;          // dernière vue reçue (+ saisies pas encore envoyées)
let ptChoix = null;           // { date, creneau } choisis à la main ; null = jour et créneau en cours
let ptEnvoi = false;          // un envoi est en cours
let ptEchecs = 0;             // échecs d'envoi de suite (pour espacer les nouvelles tentatives)
let ptRelance = null;
let ptFinOk = null;
let ptFile = lireFilePointage();

function lireFilePointage() {
  // Les saisies d'un ancien mode essai (supprimé) restées sur l'appareil sont oubliées : jamais envoyées pour de vrai.
  try { const f = JSON.parse(localStorage.getItem(CLE_FILE_POINTAGE) || '[]'); return Array.isArray(f) ? f.filter((s) => !s.essai) : []; }
  catch (e) { return []; }
}
function sauverFilePointage() {
  try { localStorage.setItem(CLE_FILE_POINTAGE, JSON.stringify(ptFile)); } catch (e) {}
}
/** Saisies de la personne connectée (le téléphone peut servir à deux personnes de la même adresse). */
const fileDeMoi = () => ptFile.filter((s) => s.auteur === nom());

/** Heure de Paris, « 16:21 ». */
function heureParis() {
  return new Date().toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
}
const versMinutes = (h) => (h ? Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5)) : 0);
const versHeure = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');


/** Pose les saisies pas encore envoyées sur la vue reçue du serveur : l'écran montre toujours le dernier état. */
function appliquerFileSurVue(v) {
  if (!v) return v;
  for (const s of fileDeMoi()) {
    if (s.date !== v.date || s.creneau !== v.creneau) continue;
    const liste = s.type === 'enfant' ? v.enfants : v.adultes;
    let pers = liste.find((x) => x.id === s.personne_id);
    if (!pers) {
      const modele = (s.type === 'enfant' ? v.tousEnfants : v.tousAdultes).find((x) => x.id === s.personne_id);
      if (!modele) continue;
      pers = Object.assign({}, modele, { inscrit: false, prevu: false, pointage: null });
      liste.push(pers);
    }
    pers.pointage = { statut: s.statut, arrivee: s.arrivee, depart: s.depart,
      inscrit: pers.pointage ? pers.pointage.inscrit : (s.type === 'enfant' ? (pers.inscrit ? 'oui' : 'non') : (pers.prevu ? 'oui' : 'non')) };
  }
  return v;
}

function appliquerPointage(v) {
  pointage = appliquerFileSurVue(v);
  rendrePointage();
}

async function chargerPointage(date, creneau) {
  $('pt-date').innerHTML = '<span class="roue dans-bouton" aria-hidden="true"></span>Chargement…';
  $('pt-corps').classList.add('en-charge-estompe');
  try {
    const v = await appeler('getPointage', nom(), date || '', creneau || '');
    appliquerPointage(v);
    if (!ptChoix && v) sauverInstantane();
  } catch (e) {
    afficherMessage(e.message, true);
    rendrePointage();
  } finally {
    $('pt-corps').classList.remove('en-charge-estompe');
  }
}

/** Change de jour ou de créneau (choix à la main). */
async function choisirPointage(date, creneau) {
  if (!pointage) return;
  const auj = pointage.aujourdhui;
  // Retour au jour et au créneau en cours : on suit de nouveau l'heure.
  ptChoix = date === auj && creneau === creneauEnCours() ? null : { date, creneau };
  await chargerPointage(date, creneau);
}
function creneauEnCours() {
  return !pointage || !pointage.moments.soir || (heureParis() < '12:00' && pointage.moments.matin) ? 'matin' : 'soir';
}

/** Une saisie : met l'écran à jour tout de suite, puis l'ajoute à la file d'envoi. */
function saisir(type, id, changements) {
  const v = pointage;
  if (!v || !v.modifiable) return;
  const liste = type === 'enfant' ? v.enfants : v.adultes;
  const pers = liste.find((x) => x.id === id);
  if (!pers) return;
  const avant = pers.pointage || { statut: 'absent', arrivee: '', depart: '', inscrit: type === 'enfant' ? (pers.inscrit ? 'oui' : 'non') : (pers.prevu ? 'oui' : 'non') };
  const p = Object.assign({}, avant, changements);
  if (p.statut !== 'present') { p.arrivee = p.arrivee || ''; }
  pers.pointage = p;
  const s = {
    uid: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    cle: [v.date, v.creneau, type, id].join('|'), auteur: nom(), saisi_le: Date.now(),
    date: v.date, creneau: v.creneau, type, personne_id: id, arrivee: p.arrivee || '', depart: p.depart || '', statut: p.statut,
  };
  // Une saisie pas encore partie pour la même personne est remplacée (seul le dernier état compte).
  ptFile = ptFile.filter((x) => x.cle !== s.cle || x.enVol || x.auteur !== s.auteur);
  ptFile.push(s);
  sauverFilePointage();
  afficherMessage('');
  rendrePointage();
  envoyerFilePointage();
}

/** Envoie la file, un lot à la fois. En cas d'échec (réseau), nouvelle tentative de plus en plus espacée. */
async function envoyerFilePointage() {
  clearTimeout(ptRelance);
  if (ptEnvoi || !nom()) return;
  const lot = fileDeMoi().slice(0, 50);
  if (!lot.length) { afficherEtatPointage(); return; }
  ptEnvoi = true;
  lot.forEach((s) => { s.enVol = true; });
  afficherEtatPointage();
  let ok = false;
  try {
    const res = await appeler('enregistrerPointages', nom(),
      lot.map(({ saisi_le, date, creneau, type, personne_id, arrivee, depart, statut, cle }) =>
        ({ saisi_le, date, creneau, type, personne_id, arrivee, depart, statut, cle })));
    const partis = new Set(lot.map((s) => s.uid));
    ptFile = ptFile.filter((s) => !partis.has(s.uid));
    sauverFilePointage();
    ptEchecs = 0;
    ok = true;
    if (res && res.refusees && res.refusees.length) {
      afficherMessage((res.refusees.length > 1 ? res.refusees.length + ' saisies refusées : ' : 'Saisie refusée : ') +
        res.refusees[0].raison, true);
      if (pointage) chargerPointage(pointage.date, pointage.creneau);
    }
  } catch (e) {
    lot.forEach((s) => { delete s.enVol; });
    sauverFilePointage();
    ptEchecs++;
    // Pas de réseau : on ne dérange pas, l'indicateur suffit. Autre erreur : on l'affiche.
    if (!estErreurReseau(e)) afficherMessage(e.message || 'Une erreur est survenue.', true);
  }
  ptEnvoi = false;
  if (ok && fileDeMoi().length) { envoyerFilePointage(); return; }
  if (!ok && fileDeMoi().length) ptRelance = setTimeout(envoyerFilePointage, Math.min(60000, 4000 * ptEchecs));
  afficherEtatPointage(ok);
}
function estErreurReseau(e) {
  const t = String((e && (e.message || e)) || '');
  return !navigator.onLine || /network|réseau|connection|failed to fetch|http 0|timeout/i.test(t);
}

/** « N en attente » / « Tout est enregistré ✓ ». */
function afficherEtatPointage(vientDeFinir) {
  const zone = $('pt-etat');
  if (!zone) return;
  clearTimeout(ptFinOk);
  const n = fileDeMoi().length;
  zone.className = 'pt-etat';
  if (n) {
    zone.classList.add('attente');
    zone.innerHTML = ptEnvoi ? '<span class="roue" aria-hidden="true"></span>' : '';
    zone.appendChild(document.createTextNode(n + ' en attente' + (ptEnvoi ? ' : envoi…' : !navigator.onLine || ptEchecs ? ' · pas de réseau, nouvel essai bientôt' : '')));
    return;
  }
  zone.classList.add('ok');
  zone.textContent = 'Tout est enregistré ✓';
}

// ----- Affichage -----
/** Enfant : [prénom, nom] ; adulte : [nom affiché, ''] (les adultes n'ont pas de champ prenom). */
function nomCourt(p) {
  return 'prenom' in p ? [p.prenom || p.nom, p.prenom ? p.nom : ''] : [p.nom, ''];
}
function rendrePointage() {
  afficherBasculePointage();
  const v = pointage;
  if (!v) { $('pt-date').textContent = 'Chargement…'; afficherEtatPointage(); return; }
  const d = new Date(v.date + 'T12:00:00');
  $('pt-date').textContent = (v.date === v.aujourdhui ? 'Aujourd’hui, ' : '') +
    d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  // Les jours passés : seulement pour les administrateurs.
  $('pt-precedent').hidden = $('pt-suivant').hidden = !v.admin;
  $('pt-suivant').disabled = v.date >= v.aujourdhui;
  $('pt-precedent').disabled = v.date <= debutConsultable();
  for (const c of ['matin', 'soir']) {
    const b = $('pt-' + c);
    const m = v.moments[c];
    b.hidden = !m;
    b.setAttribute('aria-pressed', v.creneau === c);
    if (m) b.querySelector('small').textContent = heureCourte(m.debut) + ' – ' + heureCourte(m.fin);
  }
  const info = !v.ouvert ? (v.fermeture ? 'École fermée : ' + v.fermeture + '.'
      : v.date === v.aujourdhui ? 'Pas de périscolaire ' + (v.creneau === 'matin' ? 'ce matin' : 'ce soir') + '.'
      : 'Pas de périscolaire ce ' + (v.creneau === 'matin' ? 'matin' : 'soir') + '-là.')
    : v.refus ? v.refus + (v.creneau === 'matin' && !v.salarie ? ' Vous pouvez consulter la liste.' : '') : '';
  $('pt-info').hidden = !info;
  $('pt-info').textContent = info;
  $('pt-corps').hidden = !v.ouvert;
  const moment = v.moments[v.creneau];
  // Adultes
  // Les stagiaires sont pointés, mais ne comptent pas dans le minimum d'adultes.
  const surPlace = (a) => a.doffice || (a.pointage && a.pointage.statut === 'present' && !a.pointage.depart);
  const presents = v.adultes.filter((a) => surPlace(a) && !a.stagiaire).length;
  const stagiaires = v.adultes.filter((a) => surPlace(a) && a.stagiaire).length;
  const enCours = v.date === v.aujourdhui && moment && heureParis() < moment.fin;
  const min = v.adultesMinSoir;
  const alerte = v.ouvert && v.creneau === 'soir' && enCours && presents < min;
  $('pt-alerte').hidden = !alerte;
  if (alerte) $('pt-alerte').textContent = '⚠ ' + (presents === 0 ? 'Aucun adulte pointé présent' : presents === 1 ? 'Un seul adulte présent' : presents + ' adultes présents') +
    ' : il en faut ' + min + ' au minimum le soir.';
  $('pt-nb-adultes').textContent = presents + ' présent' + (presents > 1 ? 's' : '') +
    (stagiaires ? ' + ' + stagiaires + ' stagiaire' + (stagiaires > 1 ? 's' : '') : '');
  remplirListe($('pt-adultes'), v.adultes, 'adulte', v, moment);
  $('pt-inconnus').hidden = !v.inconnus.length;
  $('pt-inconnus').textContent = v.inconnus.length ? 'Prévu au planning mais introuvable dans l’appli : ' + v.inconnus.join(', ').replace(/\.$/, '') +
    '. Ajoutez la personne comme remplaçant (ou prévenez les administrateurs).' : '';
  // Enfants
  const ici = v.enfants.filter((e) => e.pointage && e.pointage.statut === 'present');
  const encore = ici.filter((e) => !e.pointage.depart || v.creneau === 'matin').length;
  $('pt-nb-enfants').textContent = v.creneau === 'soir'
    ? ici.length + (ici.length > 1 ? ' venus · ' : ' venu · ') + ici.filter((e) => !e.pointage.depart).length + ' encore là'
    : encore + ' présent' + (encore > 1 ? 's' : '') + ' / ' + v.enfants.filter((e) => e.inscrit).length + ' inscrits';
  remplirListe($('pt-enfants'), v.enfants, 'enfant', v, moment);
  $('pt-ajout-adulte').hidden = $('pt-ajout-enfant').hidden = $('pt-aide-appui').hidden = !v.modifiable;
  afficherEtatPointage();
}

function remplirListe(ul, personnes, type, v, moment) {
  ul.innerHTML = '';
  if (!personnes.length) {
    const li = document.createElement('li');
    li.className = 'pt-vide';
    li.textContent = type === 'enfant' ? 'Aucun enfant inscrit sur ce créneau.' : 'Aucun adulte prévu sur ce créneau.';
    ul.appendChild(li);
    return;
  }
  const enAttente = new Set(fileDeMoi().filter((s) => s.date === v.date && s.creneau === v.creneau && s.type === type)
    .map((s) => s.personne_id));
  for (const pers of personnes) {
    if (pers.doffice) { ul.appendChild(ligneDOffice(pers)); continue; }
    const p = pers.pointage;
    const present = !!p && p.statut === 'present';
    const parti = present && !!p.depart && (type === 'adulte' || v.creneau === 'soir');
    const anomalie = present && !p.depart && v.creneau === 'soir' && v.date < v.aujourdhui;
    const li = document.createElement('li');
    li.className = 'pt-ligne ' + (parti ? 'parti' : present ? 'present' : p ? 'absent' : '') + (anomalie ? ' anomalie' : '') +
      (enAttente.has(pers.id) ? ' envoi' : '');
    const principal = document.createElement('button');
    principal.type = 'button';
    principal.className = 'pt-principal';
    const [n1, n2] = nomCourt(pers);
    principal.innerHTML = '<span class="pt-coche" aria-hidden="true"></span><span class="pt-texte"><span class="pt-nom"><strong></strong> <span></span></span><span class="pt-heures"></span></span>';
    principal.querySelector('.pt-coche').textContent = parti ? '✓' : present ? '✓' : '';
    principal.querySelector('strong').textContent = n1;
    principal.querySelector('.pt-nom span').textContent = n2;
    const marques = [];
    if (type === 'enfant' && (p ? p.inscrit === 'non' : !pers.inscrit)) marques.push(['hors inscription', '']);
    if (type === 'adulte' && pers.stagiaire) marques.push(['stagiaire', '']);
    if (type === 'adulte' && !pers.prevu) marques.push(['remplaçant', '']);
    if (anomalie) marques.push(['départ non pointé', 'rouge']);
    const heures = principal.querySelector('.pt-heures');
    heures.textContent = !p || p.statut !== 'present'
      ? (p ? (type === 'enfant' && v.modifiable ? 'absent · toucher s’il arrive' : 'absent') : type === 'enfant' ? (v.modifiable ? 'pas encore là · toucher pour pointer' : 'pas pointé') : (v.modifiable ? 'pas arrivé·e · toucher à l’arrivée' : 'pas pointé·e'))
      : heureCourte(p.arrivee) + (p.depart ? ' → ' + heureCourte(p.depart) : type === 'adulte' ? ' · présent·e' : ' · présent');
    // Marques sous le nom, à côté des heures (sur la ligne du nom, elles seraient coupées sur téléphone).
    for (const [t, c] of marques) {
      const m = document.createElement('span');
      m.className = 'pt-marque ' + c;
      m.textContent = t;
      heures.appendChild(m);
    }
    principal.setAttribute('aria-label', n1 + ' ' + n2 + ', ' + heures.textContent);
    principal.disabled = !v.modifiable;
    principal.onclick = () => {
      if (li.dataset.appuiLong) { delete li.dataset.appuiLong; return; }
      toucherPersonne(type, pers, v, moment);
    };
    li.appendChild(principal);
    // Bouton d'action rapide à droite. Aucun montant n'est affiché : les tarifs ne servent qu'à la facturation.
    // Boutons « maintenant » : seulement le jour même (un jour passé se corrige avec ✎).
    const direct = v.modifiable && v.date === v.aujourdhui;
    if (direct && present && !p.depart && v.creneau === 'soir' && type === 'enfant') {
      li.appendChild(boutonRapide('Parent arrivé', () => saisir('enfant', pers.id, { depart: heureBornee(p.arrivee) })));
    } else if (direct && present && !p.depart && type === 'adulte') {
      li.appendChild(boutonRapide('Parti·e', () => saisir('adulte', pers.id, { depart: heureBornee(p.arrivee) })));
    } else if (v.modifiable && !p && type === 'enfant') {
      // Inscrit mais pas venu : « Absent » en un toucher (0 €, et plus d'alerte « pas pointé »). Toucher la ligne
      // ensuite le remet présent, s'il arrive finalement.
      const b = boutonRapide('Absent', () => saisir('enfant', pers.id, { statut: 'absent', arrivee: '', depart: '' }));
      b.classList.add('secondaire');
      b.setAttribute('aria-label', n1 + ' n’est pas venu·e : marquer absent');
      li.appendChild(b);
    }
    if (v.modifiable) {
      const crayon = document.createElement('button');
      crayon.type = 'button';
      crayon.className = 'pt-corriger';
      crayon.textContent = '✎';
      crayon.setAttribute('aria-label', 'Corriger les heures de ' + n1);
      crayon.onclick = () => ouvrirCorrection(type, pers.id);
      li.appendChild(crayon);
      brancherAppuiLong(li, () => ouvrirCorrection(type, pers.id));
    }
    ul.appendChild(li);
  }
}
/** Salarié le matin : présent d'office, rien à pointer (ses heures du matin ne sont pas comptées). */
function ligneDOffice(pers) {
  const li = document.createElement('li');
  li.className = 'pt-ligne present doffice';
  const [n1, n2] = nomCourt(pers);
  li.innerHTML = '<div class="pt-principal"><span class="pt-coche" aria-hidden="true">✓</span><span class="pt-texte"><span class="pt-nom"><strong></strong> <span></span></span><span class="pt-heures">présent·e tous les matins</span></span></div>';
  li.querySelector('strong').textContent = n1;
  li.querySelector('.pt-nom span').textContent = n2;
  return li;
}
function boutonRapide(texte, action) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'action pt-bouton';
  b.textContent = texte;
  b.onclick = action;
  return b;
}
/** L'heure actuelle, jamais avant l'arrivée (un départ ne peut pas précéder l'arrivée). */
function heureBornee(arrivee) {
  const h = heureParis();
  return arrivee && h < arrivee ? arrivee : h;
}

/** Toucher une ligne : pointer l'arrivée si la personne n'est pas là, sinon ouvrir la correction. */
function toucherPersonne(type, pers, v, moment) {
  const p = pers.pointage;
  if (p && p.statut === 'present') { ouvrirCorrection(type, pers.id); return; }
  saisir(type, pers.id, arriveeParDefaut(type, v, moment));
}
/** Matin : arrivée = maintenant, départ = fin du créneau. Soir : arrivée = début du créneau (enfants), maintenant (adultes). */
function arriveeParDefaut(type, v, moment) {
  const maintenant = v.date === v.aujourdhui ? heureParis() : moment.debut;
  if (type === 'adulte') return { statut: 'present', arrivee: maintenant, depart: '' };
  if (v.creneau === 'matin') {
    const arrivee = maintenant > moment.fin ? moment.fin : maintenant;
    return { statut: 'present', arrivee, depart: moment.fin };
  }
  return { statut: 'present', arrivee: moment.debut, depart: '' };
}

/** Appui long (0,6 s) sur une ligne : ouvre la correction. Un doigt qui glisse (défilement) annule. */
function brancherAppuiLong(el, action) {
  let minuteur = null, x = 0, y = 0;
  const annuler = () => { clearTimeout(minuteur); minuteur = null; };
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.pt-corriger, .pt-bouton')) return;
    x = e.clientX; y = e.clientY;
    annuler();
    minuteur = setTimeout(() => { minuteur = null; el.dataset.appuiLong = '1'; if (navigator.vibrate) navigator.vibrate(20); action(); }, 600);
  });
  el.addEventListener('pointermove', (e) => { if (minuteur && Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 12) annuler(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => el.addEventListener(t, annuler));
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ----- Fenêtre de correction des heures (−5 / +5 min) -----
let ptCorr = null; // { type, id, statut, arrivee, depart }

function ouvrirCorrection(type, id) {
  const v = pointage;
  if (!v || !v.modifiable) return;
  const pers = (type === 'enfant' ? v.enfants : v.adultes).find((x) => x.id === id);
  if (!pers) return;
  const moment = v.moments[v.creneau];
  const p = pers.pointage && pers.pointage.statut === 'present' ? pers.pointage : arriveeParDefaut(type, v, moment);
  ptCorr = { type, id, statut: pers.pointage ? pers.pointage.statut : 'absent', arrivee: p.arrivee, depart: p.depart || '' };
  const [n1, n2] = nomCourt(pers);
  $('pt-modale-titre').textContent = n1 + (n2 ? ' ' + n2 : '');
  $('pt-modale-aide').textContent = type === 'enfant'
    ? (v.creneau === 'soir' ? 'Départ = heure d’arrivée du parent.' : 'Matin : heure d’arrivée de l’enfant ; le départ est la fin du créneau.')
    : 'Heures réelles d’arrivée et de départ.';
  rendreCorrection();
  $('voile').hidden = false;
  $('modale-pointage').hidden = false;
  document.body.style.overflow = 'hidden';
  $('pt-modale-ok').focus();
}
function rendreCorrection() {
  const c = ptCorr;
  const present = c.statut === 'present';
  $('pt-reglage').hidden = !present;
  $('pt-arr').textContent = c.arrivee ? heureCourte(c.arrivee) : '—';
  $('pt-dep').textContent = c.depart ? heureCourte(c.depart) : '—';
  $('pt-arr-moins').disabled = versMinutes(c.arrivee) < 5;
  $('pt-arr-plus').disabled = !!c.depart && versMinutes(c.arrivee) + 5 > versMinutes(c.depart);
  $('pt-dep-moins').disabled = !c.depart || versMinutes(c.depart) - 5 < versMinutes(c.arrivee);
  $('pt-dep-plus').disabled = !c.depart || versMinutes(c.depart) + 5 > 23 * 60 + 59;
  $('pt-dep-maintenant').hidden = !!c.depart;
  $('pt-dep-effacer').hidden = !c.depart;
  $('pt-basculer-statut').textContent = present ? (c.type === 'enfant' ? 'Marquer absent' : 'Marquer absent·e') : 'Marquer présent';
  $('pt-basculer-statut').classList.toggle('danger', present);
}
function decaler(champ, n) {
  const c = ptCorr;
  if (!c[champ]) return;
  c[champ] = versHeure(Math.max(0, Math.min(23 * 60 + 59, versMinutes(c[champ]) + n)));
  rendreCorrection();
}
function fermerCorrection() {
  ptCorr = null;
  $('modale-pointage').hidden = true;
  $('voile').hidden = true;
  document.body.style.overflow = '';
}
function validerCorrection() {
  const c = ptCorr;
  if (!c) return;
  fermerCorrection();
  saisir(c.type, c.id, c.statut === 'present'
    ? { statut: 'present', arrivee: c.arrivee, depart: c.depart }
    : { statut: 'absent', arrivee: '', depart: '' });
}
$('pt-arr-moins').onclick = () => decaler('arrivee', -5);
$('pt-arr-plus').onclick = () => decaler('arrivee', 5);
$('pt-dep-moins').onclick = () => decaler('depart', -5);
$('pt-dep-plus').onclick = () => decaler('depart', 5);
$('pt-dep-maintenant').onclick = () => {
  const v = pointage;
  ptCorr.depart = v.date === v.aujourdhui ? heureBornee(ptCorr.arrivee) : (v.moments[v.creneau].fin < ptCorr.arrivee ? ptCorr.arrivee : v.moments[v.creneau].fin);
  rendreCorrection();
};
$('pt-dep-effacer').onclick = () => { ptCorr.depart = ''; rendreCorrection(); };
$('pt-basculer-statut').onclick = () => {
  if (ptCorr.statut === 'present') ptCorr.statut = 'absent';
  else {
    const d = arriveeParDefaut(ptCorr.type, pointage, pointage.moments[pointage.creneau]);
    Object.assign(ptCorr, d);
  }
  rendreCorrection();
};
$('pt-modale-annuler').onclick = fermerCorrection;
$('pt-modale-ok').onclick = validerCorrection;

// ----- « + Enfant non inscrit » et « + Remplaçant » -----
let ptAjout = '';  // 'enfant' ou 'adulte'

function ouvrirAjout(type) {
  if (!pointage || !pointage.modifiable) return;
  ptAjout = type;
  $('pt-ajout-titre').textContent = type === 'enfant' ? 'Enfant non inscrit' : 'Adulte remplaçant';
  $('pt-ajout-recherche').value = '';
  rendreAjout();
  $('voile').hidden = false;
  $('panneau-ajout').hidden = false;
  document.body.style.overflow = 'hidden';
  // Pas de focus sur la recherche : le clavier du téléphone cacherait la liste. On touche directement un nom.
  $('pt-ajout-liste').scrollTop = 0;
  $('panneau-ajout').focus();
}
function fermerAjout() {
  ptAjout = '';
  $('panneau-ajout').hidden = true;
  $('voile').hidden = true;
  document.body.style.overflow = '';
}
function rendreAjout() {
  const v = pointage;
  const deja = new Set((ptAjout === 'enfant' ? v.enfants : v.adultes).map((x) => x.id));
  const cherche = sansAccents($('pt-ajout-recherche').value.trim());
  const tous = (ptAjout === 'enfant' ? v.tousEnfants : v.tousAdultes)
    .filter((x) => !deja.has(x.id) && sansAccents([x.prenom, x.nom].filter(Boolean).join(' ')).indexOf(cherche) !== -1);
  const ul = $('pt-ajout-liste');
  ul.innerHTML = '';
  const total = (ptAjout === 'enfant' ? v.tousEnfants : v.tousAdultes).filter((x) => !deja.has(x.id)).length;
  $('pt-ajout-aide').textContent = ptAjout === 'enfant'
    ? 'Touchez l’enfant présent sans être inscrit (' + total + ' enfant' + (total > 1 ? 's' : '') + ') : il sera pointé et facturé.'
    : 'Touchez l’adulte qui remplace (' + total + ' encadrant' + (total > 1 ? 's' : '') + ').';
  // La recherche ne sert que pour une longue liste.
  $('pt-ajout-recherche').hidden = total < 8;
  if (!tous.length) {
    const li = document.createElement('li');
    li.className = 'pt-vide';
    li.textContent = total ? 'Aucun nom ne correspond à « ' + $('pt-ajout-recherche').value.trim() + ' ».'
      : ptAjout === 'enfant' ? 'Tous les enfants actifs sont déjà dans la liste.' : 'Aucun autre encadrant (parents encadrant_peri, salariés actifs).';
    ul.appendChild(li);
    return;
  }
  for (const x of tous) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    const [n1, n2] = nomCourt(x);
    b.innerHTML = '<span class="pt-coche" aria-hidden="true">+</span><strong></strong><span></span>';
    b.querySelector('strong').textContent = n1;
    b.querySelector('span:last-child').textContent = n2 + (x.ambiance ? ' · ' + x.ambiance : '') + (x.salarie ? ' · salarié·e' : x.stagiaire ? ' · stagiaire' : '');
    b.onclick = () => ajouterPersonne(x);
    li.appendChild(b);
    ul.appendChild(li);
  }
}
function ajouterPersonne(x) {
  const v = pointage;
  const type = ptAjout;
  fermerAjout();
  const pers = Object.assign({}, x, { inscrit: false, prevu: false, pointage: null });
  (type === 'enfant' ? v.enfants : v.adultes).push(pers);
  saisir(type, x.id, arriveeParDefaut(type, v, v.moments[v.creneau]));
}
$('pt-ajout-enfant').onclick = () => ouvrirAjout('enfant');
$('pt-ajout-adulte').onclick = () => ouvrirAjout('adulte');
$('pt-ajout-fermer').onclick = fermerAjout;
$('pt-ajout-recherche').oninput = rendreAjout;
$('pt-matin').onclick = () => pointage && pointage.creneau !== 'matin' && choisirPointage(pointage.date, 'matin');
$('pt-soir').onclick = () => pointage && pointage.creneau !== 'soir' && choisirPointage(pointage.date, 'soir');
// ----- Semaine du périscolaire (salariés et administrateurs) : effectifs attendus -----
let psVue = false;      // true : la semaine est affichée à la place du pointage du jour
let psLundi = '';
function afficherBasculePointage() {
  // psVue est réglé par afficherRoute (onglet Semaine du Périscolaire).
  $('ps-semaine').hidden = !psVue;
  $('pt-du-jour').hidden = psVue;
  // Dans la semaine, la ligne « Tout est enregistré » ne sert à rien (sauf s'il reste des pointages à envoyer).
  $('pt-etat').hidden = psVue && !fileDeMoi().length;
}
async function chargerSemainePeri(lundi) {
  $('ps-titre').textContent = lundi ? 'Semaine du ' + jourDuMois(lundi) + ' ' + moisCourt(lundi) : 'Semaine';
  $('ps-precedente').disabled = $('ps-suivante').disabled = true;
  $('ps-jours').innerHTML = '<div class="chargement"><span class="roue" aria-hidden="true"></span>Chargement de la semaine…</div>';
  try {
    const s = await appeler('getSemainePeri', nom(), lundi || '');
    psLundi = s.lundi;
    rendreSemainePeri(s);
  } catch (e) {
    $('ps-titre').textContent = 'Semaine indisponible';
    $('ps-jours').innerHTML = '';
    afficherMessage(e.message, true);
  } finally {
    $('ps-suivante').disabled = false;
    $('ps-precedente').disabled = !!psLundi && psLundi <= debutConsultable();
  }
}
/**
 * La semaine en deux parties :
 *  1. « À régler » : les créneaux d'aujourd'hui et à venir où il manque un adulte (ou un nom introuvable) ;
 *  2. une grille : une colonne par jour, une ligne par créneau (matin, puis chaque heure du soir). Chaque case
 *     donne le nombre d'enfants et d'adultes, en orange s'il manque un adulte. Toucher une case (ou une alerte)
 *     affiche dessous ses adultes et ses enfants ; en orange : venus sans être inscrits.
 */
let psChoix = ''; // case affichée en détail : « date|code »
function rendreSemainePeri(s) {
  const court = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const dernier = s.jours.length ? s.jours[s.jours.length - 1].date : s.lundi;
  $('ps-titre').textContent = 'Semaine du ' + court(s.lundi) + ' au ' + court(dernier);
  const box = $('ps-jours');
  box.innerHTML = '';
  const el = (tag, cls, texte) => { const e = document.createElement(tag); if (cls) e.className = cls; if (texte != null) e.textContent = texte; return e; };
  const heure = (h) => heureCourte(h).replace(/^0/, '');
  const jourCourt = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '');
  const jourLong = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  if (!s.jours.length) { box.appendChild(el('p', 'aide', 'Pas de périscolaire cette semaine.')); return; }

  // Toutes les cases : cases[date|code] = { jour, moment, creneau, equipe, enfants, manque }.
  const cases = {};
  const lignes = []; // les créneaux de la semaine, dans l'ordre (matin, soir 1, soir 2…)
  for (const j of s.jours) {
    for (const m of j.moments) {
      m.creneaux.forEach((c, i) => {
        if (!lignes.some((l) => l.code === c.code)) lignes.push({ code: c.code, moment: m.moment, debut: c.debut });
        const q = m.equipes[i];
        const enfants = m.enfants.filter((e) => e.codes.indexOf(c.code) !== -1);
        const adultes = q.adultes.filter((a) => !a.stagiaire).length; // les stagiaires ne comptent pas dans le besoin
        cases[j.date + '|' + c.code] = { jour: j, moment: m.moment, creneau: c, equipe: q, enfants, adultes,
          manque: enfants.length > 0 && adultes < q.besoin };
      });
    }
  }
  lignes.sort((x, y) => (x.moment === 'matin' ? 0 : 1) - (y.moment === 'matin' ? 0 : 1) || x.debut.localeCompare(y.debut));
  const titreCase = (k) => { const c = cases[k]; return jourLong(c.jour.date) + ' · ' + heure(c.creneau.debut) + '–' + heure(c.creneau.fin); };

  // 1. À régler (aujourd'hui et après) : adulte manquant, nom introuvable dans le planning.
  //    Une alerte par jour, moment (matin / soir) et sujet : les deux heures d'une soirée n'en font qu'une.
  const alertes = [];
  const ajouterAlerte = (k, sujet, texte, detail) => {
    const c = cases[k];
    const cle = c.jour.date + '|' + c.moment + '|' + sujet;
    const deja = alertes.find((a) => a.cle === cle);
    if (deja) { deja.fin = c.creneau.fin; if (deja.details.indexOf(detail) === -1) deja.details.push(detail); return; }
    alertes.push({ cle, k, debut: c.creneau.debut, fin: c.creneau.fin, texte, details: [detail] });
  };
  for (const k of Object.keys(cases).sort()) {
    const c = cases[k];
    if (c.jour.date < s.aujourdhui) continue;
    if (c.jour.date === s.aujourdhui && versMinutes(c.creneau.fin) <= versMinutes(heureParis())) continue; // déjà fini
    const h = heure(c.creneau.debut) + ' : ';
    if (c.manque) ajouterAlerte(k, 'manque', 'il manque un adulte', h + c.enfants.length + (c.enfants.length > 1 ? ' enfants, ' : ' enfant, ') +
      (c.adultes ? c.adultes + ' adulte sur ' + c.equipe.besoin : 'aucun adulte'));
    if (c.equipe.inconnus.length) ajouterAlerte(k, 'inconnu', 'nom à vérifier', c.equipe.inconnus.join(', ') + ' : introuvable dans l’appli');
  }
  alertes.sort((x, y) => x.k.localeCompare(y.k));
  const aVenir = s.jours.some((j) => j.date > s.aujourdhui) ||
    Object.keys(cases).some((k) => k.indexOf(s.aujourdhui + '|') === 0 && versMinutes(cases[k].creneau.fin) > versMinutes(heureParis()));
  if (aVenir) {
    const bloc = el('section', 'ps-alertes');
    if (!alertes.length) bloc.appendChild(el('p', 'ps-ok', '✓ Tous les créneaux à venir ont assez d’adultes.'));
    else {
      bloc.appendChild(el('h3', '', 'À régler'));
      for (const a of alertes) {
        const b = el('button', 'ps-alerte');
        b.type = 'button';
        b.appendChild(el('strong', '', jourLong(cases[a.k].jour.date) + ' · ' + heure(a.debut) + '–' + heure(a.fin) + ' : ' + a.texte));
        for (const d of a.details) b.appendChild(el('span', '', d));
        b.onclick = () => { psChoix = a.k; dessinerGrille(); $('ps-detail').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
        bloc.appendChild(b);
      }
    }
    box.appendChild(bloc);
  }

  // 2. La grille, puis le détail de la case choisie.
  const grille = el('div', 'ps-grille');
  grille.style.gridTemplateColumns = '3rem repeat(' + s.jours.length + ', minmax(0, 1fr))';
  const detail = el('section', 'ps-detail');
  detail.id = 'ps-detail';
  box.appendChild(grille);
  const legende = el('p', 'ps-legende');
  for (const [cls, texte] of [['peu', '1 à 3 enfants'], ['moyen', '4 à 6'], ['beaucoup', '7 et plus'], ['manque', 'manque un adulte']]) {
    const x = el('span', 'ps-pastille ' + cls);
    x.setAttribute('aria-hidden', 'true');
    legende.appendChild(x);
    legende.appendChild(document.createTextNode(texte + ' '));
  }
  box.appendChild(legende);
  box.appendChild(detail);
  // Case affichée par défaut : la première alerte, sinon le premier créneau d'aujourd'hui avec des enfants.
  if (!cases[psChoix]) {
    const auj = lignes.map((l) => s.aujourdhui + '|' + l.code).find((k) => cases[k] && cases[k].enfants.length);
    psChoix = alertes.length ? alertes[0].k : auj || '';
  }

  // Façon agenda : une colonne par jour (en-tête « LUN 30 », aujourd'hui entouré), les heures dans la marge.
  function dessinerGrille() {
    grille.innerHTML = '';
    const marge = el('div', 'ps-marge');
    marge.appendChild(el('span', 'ps-tete'));
    for (const l of lignes) marge.appendChild(el('span', 'ps-rang', l.moment === 'matin' ? 'Matin' : heure(l.debut)));
    grille.appendChild(marge);
    for (const j of s.jours) {
      const col = el('div', 'ps-col' + (j.date === s.aujourdhui ? ' aujourdhui' : j.date < s.aujourdhui ? ' passe' : ''));
      const t = el('span', 'ps-tete');
      t.appendChild(el('span', 'ps-jour-nom', jourCourt(j.date)));
      t.appendChild(el('span', 'ps-jour-num', String(Number(j.date.slice(8)))));
      if (j.date === s.aujourdhui) t.setAttribute('aria-label', 'Aujourd’hui, ' + jourLong(j.date));
      col.appendChild(t);
      for (const l of lignes) {
        const k = j.date + '|' + l.code;
        const c = cases[k];
        if (!c) { col.appendChild(el('span', 'ps-case vide', j.fermeture ? 'fermé' : '–')); continue; }
        const n = c.enfants.length;
        const niveau = n === 0 ? ' zero' : n <= 3 ? ' peu' : n <= 6 ? ' moyen' : ' beaucoup';
        const b = el('button', 'ps-case' + (c.manque ? ' manque' : niveau) + (k === psChoix ? ' choisie' : ''));
        b.type = 'button';
        b.setAttribute('aria-pressed', k === psChoix);
        b.setAttribute('aria-label', titreCase(k) + ' : ' + n + ' enfant' + (n > 1 ? 's' : '') +
          (c.manque ? ', il manque un adulte' : ''));
        b.appendChild(el('strong', '', String(n)));
        const na = c.equipe.adultes.length;
        b.appendChild(el('span', '', c.manque ? '⚠ ' + c.adultes + ' sur ' + c.equipe.besoin
          : na ? na + (na > 1 ? ' adultes' : ' adulte') : 'personne'));
        b.onclick = () => { psChoix = k; dessinerGrille(); };
        col.appendChild(b);
      }
      grille.appendChild(col);
    }
    dessinerDetail();
  }

  function dessinerDetail() {
    detail.innerHTML = '';
    const c = cases[psChoix];
    if (!c) { detail.appendChild(el('p', 'aide', 'Touchez une case pour voir les adultes et les enfants.')); return; }
    const h = el('h3', '', titreCase(psChoix));
    detail.appendChild(h);
    detail.appendChild(adultesSemaine(c.equipe, c.enfants.length, el));
    if (!c.enfants.length) { detail.appendChild(el('p', 'aide', 'Aucun enfant.')); return; }
    const ul = el('ul', 'ps-enfants');
    for (const e of c.enfants) {
      const li = el('li', e.inscrit === false ? 'venu' : '', e.prenom + (e.nom ? ' ' + e.nom.charAt(0) + '.' : ''));
      if (e.inscrit === false) li.appendChild(el('span', 'sr-only', ' (sans inscription)'));
      ul.appendChild(li);
    }
    detail.appendChild(ul);
    if (c.enfants.some((e) => e.inscrit === false))
      detail.appendChild(el('p', 'aide', 'En orange : venus sans inscription.'));
  }

  dessinerGrille();
}
/** « 👤 Pauline D., Alexandra M. », ou « ⚠ 1 adulte sur 2 : Pauline D. » s'il en manque pour les enfants présents. */
function adultesSemaine(q, nbEnfants, el) {
  const na = q.adultes.filter((a) => !a.stagiaire).length; // les stagiaires ne comptent pas dans le besoin
  const manque = nbEnfants > 0 && na < q.besoin;
  const p = el('span', 'ps-adultes' + (manque ? ' manque' : ''));
  const noms = q.adultes.map((a) => (a.court || a.nom) + (a.stagiaire ? ' (stagiaire)' : '')).join(', ');
  if (manque) p.appendChild(el('strong', '', '⚠ ' + na + (na > 1 ? ' adultes' : ' adulte') + ' sur ' + q.besoin));
  else p.appendChild(document.createTextNode(noms || q.inconnus.length ? '👤 ' : 'Aucun adulte prévu'));
  if (manque && (noms || q.inconnus.length)) p.appendChild(document.createTextNode(' : '));
  p.appendChild(document.createTextNode(noms));
  q.inconnus.forEach((t, i) => {
    if (i || noms) p.appendChild(document.createTextNode(', '));
    const x = el('span', 'ps-inconnu', t + ' ?');
    x.title = 'Introuvable dans l’appli : vérifiez le nom dans le planning';
    p.appendChild(x);
  });
  return p;
}
$('ps-precedente').onclick = () => psLundi && chargerSemainePeri(ajouterJoursClient(psLundi, -7));
$('ps-suivante').onclick = () => psLundi && chargerSemainePeri(ajouterJoursClient(psLundi, 7));

$('pt-precedent').onclick = () => pointage && choisirPointage(ajouterJoursClient(pointage.date, -1), pointage.creneau);
$('pt-suivant').onclick = () => pointage && pointage.date < pointage.aujourdhui && choisirPointage(ajouterJoursClient(pointage.date, 1), pointage.creneau);
window.addEventListener('online', () => { ptEchecs = 0; envoyerFilePointage(); });
window.addEventListener('offline', () => afficherEtatPointage());
// L'indicateur et les heures bougent avec le temps (fin du créneau, alerte adultes) : petit rafraîchissement.
setInterval(() => { if (!$('vue-pointage').hidden && !ptCorr && !ptAjout) rendrePointage(); }, 60 * 1000);

try { typesExclus = new Set(JSON.parse(lire(CLE_TYPES_EXCLUS) || '[]')); } catch (e) { typesExclus = new Set(); }
// Activé par défaut : on montre d'abord les missions où il manque du monde, sauf si le parent l'a désactivé.
seulementManquantes = lire(CLE_MANQUANTES) !== '0';
$('manquantes').onclick = () => {
  seulementManquantes = !seulementManquantes;
  ecrire(CLE_MANQUANTES, seulementManquantes ? '1' : '0');
  rendreFiltres(); rendre();
};
$('changer-nom').onclick = () => { ouvrirCompte(false); seDeconnecter(); };
$('compte-bouton').onclick = (e) => { e.stopPropagation(); ouvrirCompte($('compte-menu').hidden); };
// Le menu du compte se ferme en touchant ailleurs ou avec Échap.
document.addEventListener('click', (e) => { if (!$('compte').contains(e.target)) ouvrirCompte(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('compte-menu').hidden) { ouvrirCompte(false); $('compte-bouton').focus(); } });
// Pendant une saisie au clavier, la barre du bas se cache : sur téléphone, elle remonterait au-dessus du clavier.
const estSaisie = (el) => el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ||
  (el.tagName === 'INPUT' && ['checkbox', 'radio', 'button', 'submit'].indexOf(el.type) === -1));
document.addEventListener('focusin', (e) => { if (estSaisie(e.target)) document.body.classList.add('saisie'); });
document.addEventListener('focusout', () => setTimeout(() => {
  if (!estSaisie(document.activeElement)) document.body.classList.remove('saisie');
}, 0));
// Vue Semaine (calendrier) par défaut ; la Liste seulement si la personne l'a choisie sur cet appareil.
vueMissions = lire(CLE_VUE) === 'liste' ? 'liste' : 'semaine';
$('vue-liste').onclick = () => choisirVue('liste');
$('vue-semaine').onclick = () => choisirVue('semaine');
$('cal-precedente').onclick = () => { semaineMissions = ajouterJoursClient(semaineMissions, -7); jourChoisi = ''; rendreSemaine(); };
$('cal-suivante').onclick = () => { semaineMissions = ajouterJoursClient(semaineMissions, 7); jourChoisi = ''; rendreSemaine(); };
$('onglet-inscription').onclick = () => allerA('periscolaire/inscription', true);
$('onglet-pointage').onclick = () => allerA('periscolaire/pointage', true);
$('onglet-semaine').onclick = () => allerA('periscolaire/semaine', true);
// Bouton Retour du téléphone ou du navigateur : la rubrique de la nouvelle adresse.
window.addEventListener('popstate', () => { afficherRoute(); window.scrollTo(0, 0); });
$('peri-precedente').onclick = async () => { await periFile; chargerPeri(ajouterJoursClient(peri.lundi, -7)); };
$('peri-suivante').onclick = async () => { await periFile; chargerPeri(ajouterJoursClient(peri.lundi, 7)); };
$('peri-copier').onclick = copierSemainePeri;
function ajouterJoursClient(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('panneau-mission').hidden) { fermerMission(); return; }
  if (e.key === 'Escape' && !$('modale-retrait').hidden) { fermerModaleRetrait(); return; }
  if (e.key === 'Escape' && !$('modale-pointage').hidden) { fermerCorrection(); return; }
  if (e.key === 'Escape' && !$('panneau-ajout').hidden) { fermerAjout(); return; }
  if (e.key === 'Escape' && !$('panneau-filtres').hidden) ouvrirFiltres(false);
});
$('ouvrir-filtres').onclick = (e) => { e.stopPropagation(); ouvrirFiltres(true); };
$('fermer-filtres').onclick = () => ouvrirFiltres(false);
$('voir-missions').onclick = () => ouvrirFiltres(false);
$('modale-annuler').onclick = fermerModaleRetrait;
$('modale-confirmer').onclick = confirmerRetrait;
$('voile').onclick = () => {
  if (!$('modale-retrait').hidden) { fermerModaleRetrait(); return; }
  if (!$('modale-pointage').hidden) fermerCorrection();
  else if (!$('panneau-ajout').hidden) fermerAjout();
  else ouvrirFiltres(false);
};
$('nouvelle-mission').onclick = () => ouvrirMission(null);
$('voile-mission').onclick = $('fermer-mission').onclick = fermerMission;
$('form-mission').onsubmit = enregistrerMission;
$('m-annuler-mission').onclick = annulerMissionChoisie;
$('m-ajouter-personne').onclick = designerChoisi;
$('m-type').onchange = () => majChampsMission(true);
$('m-debut').oninput = $('m-fin').oninput = $('m-date').oninput = $('m-repeter').onchange = () => majChampsMission(false);
$('tout-types').onclick = () => {
  const types = typesPresents();
  typesExclus = types.every(typeAffiche) ? new Set(types) : new Set();
  changerFiltres();
};
$('reinitialiser').onclick = () => {
  typesExclus = new Set();
  seulementManquantes = true;
  ecrire(CLE_MANQUANTES, '1');
  changerFiltres();
};
$('form-telephone').onsubmit = envoyerTelephone;
$('form-code').onsubmit = validerCode;
// Les 6 chiffres tapés (ou collés depuis le SMS) : on valide tout de suite.
$('code-recu').oninput = () => { if ($('code-recu').value.replace(/\D/g, '').length === 6) validerCode(); };
$('changer-telephone').onclick = () => afficherConnexion();

/**
 * Après chaque chargement complet : le serveur du site a renouvelé le cookie (60 jours de plus)
 * et ajouté les liens de l'Accueil.
 */
function garderConnexion(frais) {
  ecrire(CLE_CONNECTE, '1');
  if (Array.isArray(frais.liens)) liens = frais.liens;
  if (Array.isArray(frais.designables)) designables = frais.designables;
  if ('gouvernance' in frais) majGouvernance(frais.gouvernance);
  // Action enregistrée sur le site mais refusée ensuite par le classeur (case prise à la main entre-temps…) :
  // affiché après le rendu de la page, qui efface les messages.
  if (Array.isArray(frais.messages) && frais.messages.length) {
    const texte = frais.messages.join('\n');
    setTimeout(() => afficherMessage(texte, true), 0);
  }
}
// ----- Mise à jour automatique -----
// La page peut rester ouverte longtemps sur un appareil (en arrière-plan, par exemple).
// Quand on y revient, et toutes les 2 minutes tant qu'elle est affichée, on relit le classeur :
// une mission ajoutée ou une inscription faite directement dans le fichier apparaît alors toute seule.
let dernierChargement = 0;
const DELAI_RAFRAICHISSEMENT = 30 * 1000; // pas plus d'une relecture toutes les 30 secondes
let rafraichissementEnCours = false;

async function rafraichir() {
  if (document.hidden || rafraichissementEnCours || $('page-missions').hidden || !nom()) return;
  if (Date.now() - dernierChargement < DELAI_RAFRAICHISSEMENT) return;
  if (periEnvois > 0 || gouvEnvois > 0 || confirmation || commentaireOuvert) return; // une action est en cours : on attendra le prochain passage
  rafraichissementEnCours = true;
  try {
    const frais = await appeler('chargerTout', nom());
    dernierChargement = Date.now();
    garderConnexion(frais);
    personne = frais.personne;
    afficherCompte();
    if (aMissions()) missions = frais.missions;
    // Pointage : une autre personne pointe peut-être sur un autre téléphone. Jour/créneau choisis à la main : on les relit.
    if (moi().encadrant && !ptCorr && !ptAjout) {
      if (ptChoix) await chargerPointage(ptChoix.date, ptChoix.creneau);
      else appliquerPointage(frais.pointage || null);
      envoyerFilePointage();
    }
    if (periEnvois === 0 && moi().parent) {
      // Même semaine affichée : on remplace ; autre semaine choisie par le parent : on la relit.
      if (peri && frais.peri && peri.lundi !== frais.peri.lundi) await chargerPeri(peri.lundi);
      else appliquerPeri(frais.peri);
    }
    rendreFiltres();
    rendre();
    sauverInstantane();
  } catch (e) { /* silencieux : on réessaiera au prochain passage */ }
  rafraichissementEnCours = false;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) rafraichir(); });
window.addEventListener('focus', rafraichir);
setInterval(rafraichir, 2 * 60 * 1000);

// On ne sait pas d'ici si le cookie de connexion existe (il est HttpOnly) : on demande au serveur.
// Sans cookie, il répond tout de suite CONNEXION_REQUISE et l'écran de connexion s'affiche.
demarrer();