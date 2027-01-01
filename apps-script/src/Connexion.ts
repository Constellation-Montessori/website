/**
 * Connexion par SMS : un code à 6 chiffres, puis un JWT signé gardé sur l'appareil.
 *
 * 1. Le parent tape son numéro (demanderCodeConnexion).
 *    Si le numéro est celui d'un parent actif, le script envoie un code à 6 chiffres par SMS (Brevo), valable 10 minutes.
 *    La réponse est la même que le numéro soit connu ou non : on ne peut pas tester qui est à l'école.
 *    Un classeur ou un onglet introuvable lève quand même une erreur.
 * 2. Le parent tape le code (validerCodeConnexion). S'il est bon, le script renvoie un JWT :
 *    le numéro + une date d'expiration, signés en HS256 avec un secret que seul le script connaît.
 *    Le site de l'école (fonction serveur Vercel) le garde dans un cookie HttpOnly de 60 jours, posé par
 *    le serveur : Safari sur iPhone ne l'efface pas au bout de 7 jours, et la page ne le voit jamais.
 *    Rien n'est enregistré côté Apps Script.
 * 3. À chaque appel, le site renvoie le JWT. Le script vérifie la signature et la date, puis
 *    retrouve QUI est derrière ce numéro. Le nom ne vient donc jamais de la page.
 *    Le JWT est renouvelé à chaque ouverture de la page : on reste connecté tant qu'on revient
 *    au moins tous les 60 jours.
 *
 * Qui peut se connecter : les parents de l'onglet parents dont la case « actif » est cochée
 * (voir Parents.ts). Un numéro égale un parent. Décocher « actif » coupe l'accès dès que l'instantané arrive sur le site.
 *
 * Propriétés du script :
 *  - SECRET_JETON      : secret de signature (créé tout seul). Ne jamais le partager.
 *  - GENERATION_JETONS : numéro qui figure dans chaque JWT. La fonction deconnecterTout
 *                        l'augmente : tous les appareils doivent alors se reconnecter.
 *  - CLE_API_BREVO     : clé API Brevo, à créer à la main. Sans elle, aucun SMS ne part.
 *  - EXPEDITEUR_SMS    : nom affiché sur le SMS (11 caractères, lettres et chiffres). Défaut : Petons.
 *
 * Mode dev : quand le site appelle avec la clé CLE_SITE_DEV (voir doPost, Code.ts), aucun SMS
 * n'est envoyé et le code 000000 connecte. Avec la clé CLE_SITE (production), les SMS partent toujours.
 * La clé de dev ne se met que dans le .env local (et éventuellement les prévisualisations protégées).
 */

/** Message renvoyé quand il faut se (re)connecter : la page le reconnaît et affiche l'écran de connexion. */
const ERREUR_CONNEXION = 'CONNEXION_REQUISE';

const CONNEXION = {
  dureeCodeMinutes: 10,
  essaisMax: 5,
  envoisParHeure: 3,
  dureeJetonJours: 60,
  codeDev: '000000',
} as const;

// ---------------------------------------------------------------------------
// Fonctions appelées depuis le navigateur
// ---------------------------------------------------------------------------

/** Étape 1 : envoie un code si le numéro est connu. Réponse identique dans tous les cas. */
function demanderCodeConnexion(telephoneSaisi: string): boolean {
  const telephone = normaliserTelephone_(telephoneSaisi);
  if (!telephone) throw new Error('Ce numéro ne semble pas complet. Ajoutez l’indicatif, par exemple +33.');

  const cache = CacheService.getScriptCache();
  // En mode dev (clé CLE_SITE_DEV) aucun SMS ne part : pas de limite, rien n'est compté.
  const dev = modeDev_();

  // Réglage Brevo vérifié AVANT de regarder le numéro, pour répondre pareil à tout le monde.
  // En mode dev on ne l'exige pas : aucun SMS ne part.
  const sms = dev ? null : reglageSms_();

  // Pas plus de 3 envois par numéro et par heure, connu ou non. Ne compte que les demandes
  // qui peuvent partir : ni le mode dev, ni une erreur de réglage Brevo. Fenêtre d'une heure
  // à partir de la première demande (le compteur ne la repousse pas).
  if (!dev) {
    const cleEnvois = cleEnvoisSms_(telephone);
    const garde = cache.get(cleEnvois);
    const compte = garde ? JSON.parse(garde) as { n: number; fin: number } : { n: 0, fin: Date.now() + 3600 * 1000 };
    if (compte.n >= CONNEXION.envoisParHeure) throw new Error('Trop de codes demandés. Réessayez dans une heure.');
    compte.n++;
    cache.put(cleEnvois, JSON.stringify(compte), Math.max(1, Math.ceil((compte.fin - Date.now()) / 1000)));
  }

  const code = nouveauCode_();
  const expire = Date.now() + CONNEXION.dureeCodeMinutes * 60 * 1000;
  const cle = cleCodeConnexion_(telephone);
  // Numéro inconnu : le code est rangé mais jamais envoyé, pour que les essais répondent pareil.
  // La lecture ouvre le classeur et l'onglet : ceux-là lèvent s'ils manquent.
  cache.put(cle, JSON.stringify({ code, essais: 0, expire }), CONNEXION.dureeCodeMinutes * 60);
  if (connuDuTelephone_(telephone)) {
    if (dev) console.log('Mode dev (clé CLE_SITE_DEV) : aucun SMS envoyé, le code 000000 connecte.');
    else if (sms && !envoyerSms_(telephone, code, sms)) cache.remove(cle);
  }
  return true;
}

/** Étape 2 : vérifie le code et renvoie le JWT à garder sur l'appareil. */
function validerCodeConnexion(telephoneSaisi: string, codeSaisi: string): { jeton: string } {
  const telephone = normaliserTelephone_(telephoneSaisi);
  const saisi = String(codeSaisi || '').replace(/\D/g, '');
  const cache = CacheService.getScriptCache();
  const cle = cleCodeConnexion_(telephone);
  // 000000 ne connecte qu'en mode dev (clé CLE_SITE_DEV), et seulement pour une personne active.
  if (saisi === CONNEXION.codeDev && modeDev_()) {
    if (!telephone || !connuDuTelephone_(telephone)) throw new Error('Ce code n’est pas le bon, ou il a expiré.');
    cache.remove(cle);
    return { jeton: signerJeton_(telephone) };
  }
  const garde = cache.get(cle);
  if (!garde) throw new Error('Ce code n’est pas le bon, ou il a expiré.');
  const attente = JSON.parse(garde) as { code: string; essais: number; expire: number };

  if (saisi === CONNEXION.codeDev || !egaux_(saisi, attente.code)) {
    attente.essais++;
    if (attente.essais >= CONNEXION.essaisMax) {
      cache.remove(cle);
      throw new Error('Trop d’essais. Demandez un nouveau code.');
    }
    const reste = Math.max(1, Math.floor((attente.expire - Date.now()) / 1000));
    cache.put(cle, JSON.stringify(attente), reste);
    throw new Error('Ce code n’est pas le bon, ou il a expiré.');
  }

  cache.remove(cle); // un code ne sert qu'une fois
  if (!connuDuTelephone_(telephone)) throw new Error('Ce code n’est pas le bon, ou il a expiré.');
  return { jeton: signerJeton_(telephone) };
}

// ---------------------------------------------------------------------------
// Identification à chaque appel
// ---------------------------------------------------------------------------

interface Identite {
  telephone: string;
  moi: Personne;
}

/**
 * Vérifie le JWT et retrouve la personne liée au numéro (un parent, ou à défaut un salarié), avec ses droits :
 *  - bénévole (missions) : case « benevole_valide » cochée dans l'onglet parents, ou salarié actif ;
 *  - parent (périscolaire) : son id figure dans la colonne « parents » d'un enfant actif ;
 *  - stagiaire : actif dans salaries avec le statut « stagiaire » : encadrant (le soir), pas de missions ;
 *  - encadrant (pointage du périscolaire) : case « encadrant_peri » cochée, salarié ou stagiaire actif (onglet salaries),
 *    ou bénévole inscrit aujourd'hui à une mission « Périscolaire » (onglet missions) ;
 *  - admin (corrige les pointages des jours passés, gère les missions) : numéro ou e-mail listé dans la ligne « admins » de parametres ;
 *  - referent (gère les missions : créer, modifier, annuler, y mettre ou retirer quelqu'un) : numéro ou e-mail listé dans la ligne « referents » de parametres.
 * Un numéro égale une personne (le nom envoyé par la page est ignoré).
 */
function identifier_(jeton: string, _nom: string): Identite {
  const telephone = verifierJeton_(jeton);
  const p = parentDuTelephone_(telephone);
  const s = p ? null : salarieDuTelephone_(telephone);
  if (!p && !s) throw new Error(ERREUR_CONNEXION); // numéro retiré ou désactivé depuis
  const admin = estAdminPeri_(telephone, p ? p.email : '');
  const referent = estReferent_(telephone, p ? p.email : '');
  if (s) {
    return { telephone, moi: { id: s.id, nom: s.nom, benevole: !s.stagiaire, parent: false, salarie: !s.stagiaire, stagiaire: s.stagiaire,
      encadrant: true, admin, referent } };
  }
  const parent = p as Parent;
  const enfants = lireEnfants_().filter((e) => e.actif);
  return {
    telephone,
    moi: {
      id: parent.id,
      nom: parent.nom,
      benevole: parent.benevoleValide,
      parent: enfants.some((e) => e.parents.indexOf(parent.id) !== -1),
      salarie: false,
      stagiaire: false,
      encadrant: parent.encadrant || admin || benevolePeriLe_(parent.id, aujourdhui_()),
      admin,
      referent,
    },
  };
}

/** Comme identifier_, pour toute action qui écrit. */
function personneConnectee_(jeton: string, nom: string): Personne {
  return identifier_(jeton, nom).moi;
}

/** Pour les missions : il faut en plus être salarié, ou avoir la case « benevole_valide » cochée. */
function benevoleConnecte_(jeton: string, nom: string): Personne {
  const moi = personneConnectee_(jeton, nom);
  if (!moi.benevole) throw new Error('Les missions sont réservées aux bénévoles validés par les administrateurs.');
  return moi;
}

// ---------------------------------------------------------------------------
// JWT signé HS256 : base64url(en-tête).base64url(charge).base64url(signature)
// ---------------------------------------------------------------------------

function signerJeton_(telephone: string): string {
  const entete = base64Url_(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const corps = base64Url_(JSON.stringify({
    sub: telephone,
    g: generationJetons_(),
    exp: Math.floor(Date.now() / 1000) + CONNEXION.dureeJetonJours * 24 * 3600,
  }));
  return `${entete}.${corps}.${signature_(`${entete}.${corps}`)}`;
}

/** Renvoie le numéro du JWT, ou lève ERREUR_CONNEXION s'il est faux, expiré ou d'une ancienne génération. */
function verifierJeton_(jeton: string): string {
  const morceaux = String(jeton || '').split('.');
  const [entete, corps, sig] = morceaux;
  if (morceaux.length !== 3 || !entete || !corps || !sig || !egaux_(sig, signature_(`${entete}.${corps}`))) {
    throw new Error(ERREUR_CONNEXION);
  }
  let donnees: { sub: string; g: string; exp: number };
  try {
    const pad = '='.repeat((4 - (corps.length % 4)) % 4);
    donnees = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(corps + pad, Utilities.Charset.UTF_8)).getDataAsString('UTF-8'));
  } catch (e) {
    throw new Error(ERREUR_CONNEXION);
  }
  if (!donnees.sub || !(donnees.exp > Date.now() / 1000) || donnees.g !== generationJetons_()) throw new Error(ERREUR_CONNEXION);
  return donnees.sub;
}

function signature_(texte: string): string {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(texte, secretJeton_(), Utilities.Charset.UTF_8)).replace(/=+$/, '');
}

/** Le secret est créé tout seul au premier usage, sous verrou (deux premiers appels simultanés). */
function secretJeton_(): string {
  const props = PropertiesService.getScriptProperties();
  const existant = props.getProperty('SECRET_JETON');
  if (existant) return existant;
  return avecVerrou_(() => {
    const deja = props.getProperty('SECRET_JETON');
    if (deja) return deja;
    const secret = (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('SECRET_JETON', secret);
    return secret;
  });
}

function generationJetons_(): string {
  return PropertiesService.getScriptProperties().getProperty('GENERATION_JETONS') || '1';
}

/** Posé par doPost (Code.ts) à chaque appel : vrai si le site a appelé avec la clé CLE_SITE_DEV. */
let requeteDev_ = false;

/**
 * Vrai si l'appel en cours vient du site avec la clé de dev (CLE_SITE_DEV), faux avec la clé de production.
 * C'est le script qui le décide d'après la clé reçue : la page ne peut pas se dire « en dev ».
 */
function modeDev_(): boolean {
  return requeteDev_;
}

// ---------------------------------------------------------------------------
// SMS Brevo
// ---------------------------------------------------------------------------

/** Clé API et nom d'expéditeur (11 lettres ou chiffres, limite Brevo). */
function reglageSms_(): { cle: string; expediteur: string } {
  const props = PropertiesService.getScriptProperties();
  const cle = (props.getProperty('CLE_API_BREVO') || '').trim();
  const expediteur = (props.getProperty('EXPEDITEUR_SMS') || 'Petons').trim();
  if (!cle || !/^[A-Za-z0-9]{1,11}$/.test(expediteur)) throw new Error('L’envoi de codes est momentanément indisponible.');
  return { cle, expediteur };
}

/**
 * Texte du SMS. La dernière ligne « @domaine #code » lie le code au site : l'iPhone le propose au-dessus du clavier,
 * seulement sur la page de l'Espace parents. Format imposé (une espace, rien après le code) : ne pas le modifier.
 */
function texteSms_(code: string): string {
  const domaine = URL_ESPACE_PARENTS.replace(/^https:\/\//, '').split('/')[0];
  return `Votre code Espace parents : ${code}. Valable ${CONNEXION.dureeCodeMinutes} minutes.\n\n@${domaine} #${code}`;
}

/** Envoie le code. false si Brevo refuse : l'appelant retire alors le code du cache et répond quand même oui. */
function envoyerSms_(telephone: string, code: string, sms: { cle: string; expediteur: string }): boolean {
  try {
    const reponse = UrlFetchApp.fetch('https://api.brevo.com/v3/transactionalSMS/sms', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'api-key': sms.cle, accept: 'application/json' },
      payload: JSON.stringify({
        type: 'transactional',
        unicodeEnabled: false,
        sender: sms.expediteur,
        recipient: telephone.replace(/^\+/, ''),
        content: texteSms_(code),
      }),
      muteHttpExceptions: true,
    });
    const statut = reponse.getResponseCode();
    if (statut >= 200 && statut < 300) return true;
    console.error(`Envoi SMS refusé (HTTP ${statut}).`);
  } catch (e) {
    console.error('Envoi SMS impossible.');
  }
  return false;
}

// ---------------------------------------------------------------------------
// Petits utilitaires
// ---------------------------------------------------------------------------

function normaliserEmail_(email: string): string {
  return String(email || '').trim().toLowerCase();
}

/**
 * Numéro en E.164 (+ et 8 à 15 chiffres), ou chaîne vide si la saisie est illisible.
 * 06…, +33…, 0033… et « +33 (0)6… » deviennent +33….
 * Un 06 collé dans une cellule nombre perd son 0 : 685604825, ou « 685 604 825 »
 * avec les espaces de milliers du tableur. Ces 9 chiffres commençant par 6 ou 7
 * sont un mobile français.
 */
function normaliserTelephone_(saisi: string): string {
  const brut = String(saisi || '').trim();
  if (!brut || /e\s*[+-]/i.test(brut)) return '';
  let tel = brut.replace(/[.,]0+$/, '').replace(/\D/g, '');
  if (tel.startsWith('00')) tel = tel.slice(2);
  // « +33 (0)6… » : le 0 national ne fait pas partie du numéro international.
  if (/^330\d{9}$/.test(tel)) tel = `33${tel.slice(3)}`;
  else if (/^0\d{9}$/.test(tel)) tel = `33${tel.slice(1)}`;
  else if (/^[67]\d{8}$/.test(tel)) tel = `33${tel}`;
  return /^[1-9]\d{7,14}$/.test(tel) ? `+${tel}` : '';
}

/** Clés du cache de la connexion (aussi lues par le site, qui garde ce cache dans Redis : moteur.ts). */
const cleEnvoisSms_ = (telephone: string) => `envoisSms|${empreinte_(telephone)}`;
const cleCodeConnexion_ = (telephone: string) => `code|${empreinte_(telephone)}`;
function clesCacheConnexion_(telephoneSaisi: string): string[] {
  const t = normaliserTelephone_(telephoneSaisi);
  return t ? [cleEnvoisSms_(t), cleCodeConnexion_(t)] : [];
}

/** Empreinte du numéro pour les clés du cache (on n'y range pas le numéro en clair). */
function empreinte_(texte: string): string {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texte, Utilities.Charset.UTF_8));
}

/** Code à 6 chiffres tiré d'un identifiant aléatoire (Utilities.getUuid repose sur un générateur sûr). */
function nouveauCode_(): string {
  const hasard = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 12), 16);
  const code = String(hasard % 1000000).padStart(6, '0');
  return code === CONNEXION.codeDev ? '100000' : code;
}

/** Comparaison en temps constant : ne laisse pas deviner un code ou une signature caractère par caractère. */
function egaux_(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** base64url sans le « = » final, comme l'attend un JWT. */
function base64Url_(texte: string): string {
  return Utilities.base64EncodeWebSafe(texte, Utilities.Charset.UTF_8).replace(/=+$/, '');
}
