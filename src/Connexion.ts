/**
 * Connexion par e-mail : un code à 6 chiffres, puis un jeton signé gardé sur le téléphone.
 *
 * 1. Le parent tape son adresse e-mail (demanderCodeConnexion).
 *    Si l'adresse est connue, le script envoie un code à 6 chiffres, valable 10 minutes.
 *    La réponse est la même que l'adresse soit connue ou non : on ne peut pas tester qui est à l'école.
 * 2. Le parent tape le code (validerCodeConnexion). S'il est bon, le script renvoie un JETON :
 *    l'adresse e-mail + une date d'expiration, signés avec un secret que seul le script connaît.
 *    Le jeton est gardé sur le téléphone ; rien n'est enregistré côté serveur.
 * 3. À chaque appel, la page renvoie le jeton. Le script vérifie la signature et la date, puis
 *    retrouve QUI est derrière cette adresse. Le nom ne vient donc jamais de la page.
 *    Le jeton est renouvelé à chaque ouverture de la page : on reste connecté tant qu'on revient
 *    au moins tous les 60 jours.
 *
 * Qui peut se connecter : les parents de l'onglet app_parents dont la case « actif » est cochée
 * (voir Parents.ts). Une même adresse peut servir à deux parents (un couple) : la page demande
 * alors qui est là. Décocher « actif » coupe l'accès en 10 minutes au plus (cache).
 *
 * Propriétés du script utilisées (créées automatiquement si besoin) :
 *  - SECRET_JETON      : secret de signature. Ne jamais le partager.
 *  - GENERATION_JETONS : numéro qui figure dans chaque jeton. La fonction deconnecterTout
 *                        l'augmente : tous les téléphones doivent alors se reconnecter.
 */

/** Message renvoyé quand il faut se (re)connecter : la page le reconnaît et affiche l'écran de connexion. */
const ERREUR_CONNEXION = 'CONNEXION_REQUISE';

const CONNEXION = {
  dureeCodeMinutes: 10,
  essaisMax: 5,
  envoisParHeure: 3,
  dureeJetonJours: 60,
  expediteur: 'Les Petons dans l’Herbe',
} as const;

// ---------------------------------------------------------------------------
// Fonctions appelées depuis le navigateur
// ---------------------------------------------------------------------------

/** Étape 1 : envoie un code si l'adresse est connue. Réponse identique dans tous les cas. */
function demanderCodeConnexion(emailSaisi: string): boolean {
  const email = normaliserEmail_(emailSaisi);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Cette adresse e-mail ne semble pas complète.');

  // Pas plus de 3 envois par adresse et par heure, connue ou non.
  const cache = CacheService.getScriptCache();
  const cleEnvois = `envois|${empreinte_(email)}`;
  const envois = Number(cache.get(cleEnvois) || 0);
  if (envois >= CONNEXION.envoisParHeure) throw new Error('Trop de codes demandés pour cette adresse. Réessayez dans une heure.');
  cache.put(cleEnvois, String(envois + 1), 3600);

  // Quota d'e-mails de Google épuisé : vérifié AVANT de regarder l'adresse, pour répondre pareil à tout le monde.
  if (MailApp.getRemainingDailyQuota() < 1) {
    throw new Error('Trop de codes envoyés aujourd’hui. Réessayez demain, ou contactez le bureau.');
  }
  if (!parentsDeLEmail_(email).length) return true; // adresse inconnue ou inactive : on ne dit rien

  const code = nouveauCode_();
  const expire = Date.now() + CONNEXION.dureeCodeMinutes * 60 * 1000;
  cache.put(`code|${empreinte_(email)}`, JSON.stringify({ code, essais: 0, expire }), CONNEXION.dureeCodeMinutes * 60);
  MailApp.sendEmail({
    to: email,
    name: CONNEXION.expediteur,
    subject: `${code} : votre code pour l’Espace parents`,
    body:
      `Bonjour,\n\nVoici votre code pour l’Espace parents des Petons dans l’Herbe : ${code}\n\n` +
      `Il est valable ${CONNEXION.dureeCodeMinutes} minutes. Ensuite, votre téléphone restera connecté.\n\n` +
      'Si vous n’avez rien demandé, ignorez simplement ce message.',
  });
  return true;
}

/** Étape 2 : vérifie le code et renvoie le jeton à garder sur le téléphone. */
function validerCodeConnexion(emailSaisi: string, codeSaisi: string): { jeton: string } {
  const email = normaliserEmail_(emailSaisi);
  const cache = CacheService.getScriptCache();
  const cle = `code|${empreinte_(email)}`;
  const garde = cache.get(cle);
  if (!garde) throw new Error('Ce code a expiré ou n’existe pas. Demandez-en un nouveau.');
  const attente = JSON.parse(garde) as { code: string; essais: number; expire: number };

  if (!egaux_(String(codeSaisi || '').replace(/\D/g, ''), attente.code)) {
    attente.essais++;
    if (attente.essais >= CONNEXION.essaisMax) {
      cache.remove(cle);
      throw new Error('Trop d’essais. Demandez un nouveau code.');
    }
    const reste = Math.max(1, Math.floor((attente.expire - Date.now()) / 1000));
    cache.put(cle, JSON.stringify(attente), reste);
    throw new Error('Ce code n’est pas le bon. Vérifiez-le et réessayez.');
  }

  cache.remove(cle); // un code ne sert qu'une fois
  if (!parentsDeLEmail_(email).length) throw new Error('Cette adresse n’a plus accès à l’Espace parents. Contactez le bureau.');
  return { jeton: signerJeton_(email) };
}

// ---------------------------------------------------------------------------
// Identification à chaque appel
// ---------------------------------------------------------------------------

interface Identite {
  email: string;
  personnes: Personne[]; // les personnes liées à cette adresse (souvent une seule)
  moi: Personne | null; // celle qui est là, si on le sait
}

/**
 * Vérifie le jeton et retrouve les parents liés à l'adresse, avec leurs droits :
 *  - bénévole (missions) : case « benevole_valide » cochée dans app_parents ;
 *  - parent (périscolaire) : son id figure dans la colonne « parents » d'un enfant actif de app_enfants.
 * « nom » ne sert qu'à choisir parmi eux (adresse partagée par un couple) : on ne peut pas
 * se faire passer pour quelqu'un d'autre.
 */
function identifier_(jeton: string, nom: string): Identite {
  const email = verifierJeton_(jeton);
  const parents = parentsDeLEmail_(email);
  if (!parents.length) throw new Error(ERREUR_CONNEXION); // adresse retirée ou désactivée depuis
  const enfants = lireEnfants_().filter((e) => e.actif);
  const personnes: Personne[] = parents.map((p) => ({
    id: p.id,
    nom: p.nom,
    benevole: p.benevoleValide,
    parent: enfants.some((e) => e.parents.indexOf(p.id) !== -1),
  }));
  const moi = personnes.length === 1 ? personnes[0] : personnes.find((p) => p.nom === nom) || null;
  return { email, personnes, moi };
}

/** Comme identifier_, mais il faut savoir qui est là (pour toute action qui écrit). */
function personneConnectee_(jeton: string, nom: string): Personne {
  const id = identifier_(jeton, nom);
  if (!id.moi) throw new Error('Choisissez d’abord votre nom.');
  return id.moi;
}

/** Pour les missions : il faut en plus que la case « benevole_valide » soit cochée. */
function benevoleConnecte_(jeton: string, nom: string): Personne {
  const moi = personneConnectee_(jeton, nom);
  if (!moi.benevole) throw new Error('Les missions sont réservées aux bénévoles validés par le bureau.');
  return moi;
}

// ---------------------------------------------------------------------------
// Jeton signé : base64(données).base64(signature HMAC-SHA256)
// ---------------------------------------------------------------------------

function signerJeton_(email: string): string {
  const donnees = {
    e: email,
    g: generationJetons_(),
    x: Date.now() + CONNEXION.dureeJetonJours * 24 * 3600 * 1000,
  };
  const partie = Utilities.base64EncodeWebSafe(JSON.stringify(donnees), Utilities.Charset.UTF_8);
  return `${partie}.${signature_(partie)}`;
}

/** Renvoie l'adresse e-mail du jeton, ou lève ERREUR_CONNEXION s'il est faux, expiré ou d'une ancienne génération. */
function verifierJeton_(jeton: string): string {
  const [partie, sig] = String(jeton || '').split('.');
  if (!partie || !sig || !egaux_(sig, signature_(partie))) throw new Error(ERREUR_CONNEXION);
  let donnees: { e: string; g: string; x: number };
  try {
    donnees = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(partie, Utilities.Charset.UTF_8)).getDataAsString('UTF-8'));
  } catch (e) {
    throw new Error(ERREUR_CONNEXION);
  }
  if (!donnees.e || donnees.x < Date.now() || donnees.g !== generationJetons_()) throw new Error(ERREUR_CONNEXION);
  return donnees.e;
}

function signature_(texte: string): string {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(texte, secretJeton_(), Utilities.Charset.UTF_8));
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

// ---------------------------------------------------------------------------
// Petits utilitaires
// ---------------------------------------------------------------------------

function normaliserEmail_(email: string): string {
  return String(email || '').trim().toLowerCase();
}

/** Empreinte de l'adresse pour les clés du cache (on n'y range pas l'adresse en clair). */
function empreinte_(texte: string): string {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texte, Utilities.Charset.UTF_8));
}

/** Code à 6 chiffres tiré d'un identifiant aléatoire (Utilities.getUuid repose sur un générateur sûr). */
function nouveauCode_(): string {
  const hasard = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 12), 16);
  return String(hasard % 1000000).padStart(6, '0');
}

/** Comparaison en temps constant : ne laisse pas deviner un code ou une signature caractère par caractère. */
function egaux_(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
