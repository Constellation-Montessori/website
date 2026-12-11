// Relais POST /api/espace-parents : la page /espace-parents → ce relais (Vercel) → l'appli Google Apps Script.
// Voir docs/espace-parents.md.
//
// Pourquoi un relais : Safari sur iPhone efface au bout de 7 jours tout ce qu'un script range (localStorage,
// cookie posé en JavaScript). Un cookie posé PAR LE SERVEUR du même site, lui, dure ce qu'on lui demande.
// Le relais garde donc le jeton de connexion (JWT signé par Apps Script) dans un cookie HttpOnly de 60 jours,
// renouvelé à chaque chargement. La page ne voit jamais le jeton.
//
// Ce que fait le relais, dans l'ordre :
//  1. méthode, origine (même site), taille, fonction autorisée ;
//  2. « seDeconnecter » : efface le cookie, sans appeler Apps Script ;
//  3. fonction qui demande d'être connecté : sans cookie, répond CONNEXION_REQUISE sans appeler Apps Script ;
//     sinon, ajoute le jeton en premier argument ;
//  4. appelle Apps Script avec la clé du site (ESPACE_PARENTS_CLE) ;
//  5. range le jeton reçu (connexion, chargement) dans le cookie et le retire de la réponse ;
//     ajoute les liens de l'Accueil (liens.ts) à la réponse de chargerTout, donc seulement après un jeton accepté.
// Toute la logique est ici, sans Astro ni réseau, pour être testée (tests/espace-parents-relais.test.ts).
//
// Modèle hybride (hybride.ts) : si une copie du classeur est dans Redis, l'étape 4 se fait sur cette copie,
// avec le même code qu'Apps Script, sans appeler Google ; les écritures partent ensuite en arrière-plan.
import type { Fetch } from '../brevo';
import { ECRITURES, tirerInstantane, traiterHybride, type DependancesHybride } from './hybride';
import { origineDuSite } from '../origine';
import type { Rubrique } from './liens';

/** Message d'Apps Script quand il faut se (re)connecter (Connexion.ts) : la page le reconnaît. */
export const ERREUR_CONNEXION = 'CONNEXION_REQUISE';
export const NOM_COOKIE = 'petons_jeton';
/** Le cookie n'est envoyé qu'au relais, jamais aux pages. */
export const CHEMIN_COOKIE = '/api/espace-parents';
/** 60 jours, comme le jeton (Connexion.ts) : renouvelés à chaque chargement de la page. */
export const DUREE_COOKIE_S = 60 * 24 * 3600;
export const TAILLE_MAX_OCTETS = 65536;
/** Apps Script met parfois plusieurs secondes à répondre (démarrage à froid, verrou). */
export const DELAI_MAX_MS = 25_000;

/** Fonctions d'Apps Script appelables sans être connecté (écran de connexion). */
const SANS_CONNEXION = new Set(['demanderCodeConnexion', 'validerCodeConnexion']);
/** Fonctions d'Apps Script qui reçoivent (jeton, nom, …) : le relais ajoute le jeton du cookie. */
const AVEC_CONNEXION = new Set([
  'chargerTout', 'inscrire', 'desinscrire', 'getPeri', 'changerPresence', 'copierSemaine',
  'getPointage', 'getSemainePeri', 'enregistrerPointages', 'creerMission', 'modifierMission', 'annulerMission',
  'designerPersonne', 'retirerPersonne', 'demanderCercle',
]);
/**
 * Toujours faites par Apps Script (jamais sur la copie), qui ajoute ou supprime des lignes : la gestion des missions
 * par les administrateurs et les référents, et la demande pour rejoindre un cercle (elle envoie un courriel au
 * coordinateur, MailApp n'existe pas sur la copie). La copie se remet ensuite à jour, comme après une modification à la main.
 */
const TOUJOURS_APPS_SCRIPT = new Set(['creerMission', 'modifierMission', 'annulerMission', 'designerPersonne', 'retirerPersonne',
  'demanderCercle']);

export type JournalEspaceParents = (evenement: { fonction: string; etape: string; statut: number | null }) => void;

interface Dependances {
  /** Adresse /exec du déploiement Apps Script (variable ESPACE_PARENTS_URL_SCRIPT). */
  readonly urlScript: string | undefined;
  /** CLE_SITE (production) ou CLE_SITE_DEV (mode dev) d'Apps Script (variable ESPACE_PARENTS_CLE). */
  readonly cle: string | undefined;
  readonly fetch: Fetch;
  readonly journal: JournalEspaceParents;
  /** Liens de l'Accueil, déjà filtrés (rubriquesAffichees). */
  readonly liens: ReadonlyArray<Rubrique>;
  readonly delaiMs?: number;
  /** Modèle hybride (copie du classeur dans Redis) : absent = tout passe par Apps Script. */
  readonly hybride?: Omit<DependancesHybride, 'appeler' | 'journal' | 'cleSite' | 'fetch'>;
}

type Corps = { ok: true; resultat: unknown } | { ok: false; erreur: string };

const repondre = (statut: number, corps: Corps, cookie?: string, chemin?: { nom: string; debut: number }): Response => {
  const headers = new Headers({ 'cache-control': 'no-store' });
  // Onglet Réseau du navigateur : « hybride » (copie du classeur) ou « apps-script », et la durée côté serveur.
  if (chemin) headers.set('server-timing', `${chemin.nom};dur=${Math.round(performance.now() - chemin.debut)}`);
  if (statut === 405) headers.set('allow', 'POST');
  if (cookie) headers.append('set-cookie', cookie);
  return Response.json(corps, { status: statut, headers });
};
const erreur = (statut: number, message: string, cookie?: string) => repondre(statut, { ok: false, erreur: message }, cookie);

const INDISPONIBLE = 'L’Espace parents est momentanément indisponible. Réessayez un peu plus tard.';
const INJOIGNABLE = 'Le serveur de l’école ne répond pas (réseau). Réessayez dans un instant.';

/** Cookie du jeton ; valeur vide = effacer. Secure sauf en local (http://localhost). */
export const cookieJeton = (requete: Request, jeton: string): string => {
  const securise = new URL(requete.url).protocol === 'https:';
  return [
    `${NOM_COOKIE}=${jeton}`,
    `Path=${CHEMIN_COOKIE}`,
    `Max-Age=${jeton ? DUREE_COOKIE_S : 0}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(securise ? ['Secure'] : []),
  ].join('; ');
};

const lireCookie = (requete: Request): string => {
  for (const morceau of (requete.headers.get('cookie') ?? '').split(';')) {
    const [nom, ...valeur] = morceau.trim().split('=');
    if (nom === NOM_COOKIE) return valeur.join('=').trim();
  }
  return '';
};

/** Un JWT : trois morceaux base64url. Rien d'autre ne part vers Apps Script ni dans un cookie. */
const estJeton = (x: unknown): x is string => typeof x === 'string' && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(x) && x.length < 2048;

const lireCorps = async (requete: Request): Promise<{ fonction: string; args: unknown[] } | null | 'trop-gros'> => {
  if (Number(requete.headers.get('content-length') ?? 0) > TAILLE_MAX_OCTETS) return 'trop-gros';
  const texte = await requete.text();
  if (new TextEncoder().encode(texte).length > TAILLE_MAX_OCTETS) return 'trop-gros';
  try {
    const valeur: unknown = JSON.parse(texte);
    if (!valeur || typeof valeur !== 'object' || Array.isArray(valeur)) return null;
    const { fonction, args = [] } = valeur as { fonction?: unknown; args?: unknown };
    if (typeof fonction !== 'string' || !Array.isArray(args)) return null;
    return { fonction, args };
  } catch {
    return null;
  }
};

/** Appelle Apps Script. Google répond par une redirection (302) vers script.googleusercontent.com : fetch la suit. */
export const appelerScript = async (deps: Pick<Dependances, 'urlScript' | 'cle' | 'fetch' | 'journal' | 'delaiMs'>, fonction: string, args: unknown[]): Promise<Corps | null> => {
  const reponse = await deps.fetch(deps.urlScript!, {
    method: 'POST',
    // text/plain : Apps Script lit le corps tel quel (e.postData.contents).
    headers: { 'content-type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ cle: deps.cle, fonction, args }),
    redirect: 'follow',
    signal: AbortSignal.timeout(deps.delaiMs ?? DELAI_MAX_MS),
  });
  if (!reponse.ok) {
    deps.journal({ fonction, etape: 'apps-script-http', statut: reponse.status });
    return null;
  }
  try {
    const corps = (await reponse.json()) as Corps;
    if (corps && typeof corps === 'object' && typeof corps.ok === 'boolean') return corps;
  } catch {
    // Page HTML (erreur Google, script non déployé…) : traité plus bas.
  }
  deps.journal({ fonction, etape: 'apps-script-reponse-illisible', statut: reponse.status });
  return null;
};

export const traiterEspaceParents = async (requete: Request, deps: Dependances): Promise<Response> => {
  if (requete.method !== 'POST') return erreur(405, 'Méthode non permise.');
  if (!origineDuSite(requete)) return erreur(403, 'Origine refusée.');

  const corps = await lireCorps(requete);
  if (corps === 'trop-gros') return erreur(413, 'Envoi trop volumineux.');
  if (!corps) return erreur(400, 'Demande illisible.');
  const { fonction } = corps;

  if (fonction === 'seDeconnecter') return repondre(200, { ok: true, resultat: true }, cookieJeton(requete, ''));
  if (!SANS_CONNEXION.has(fonction) && !AVEC_CONNEXION.has(fonction)) return erreur(400, 'Fonction inconnue.');

  let args = corps.args;
  if (AVEC_CONNEXION.has(fonction)) {
    const jeton = lireCookie(requete);
    // Pas de cookie : inutile de déranger Apps Script, l'écran de connexion s'affiche tout de suite.
    if (!estJeton(jeton)) return erreur(200, ERREUR_CONNEXION, jeton ? cookieJeton(requete, '') : undefined);
    args = [jeton, ...args];
  }

  if (!deps.urlScript || !deps.cle) {
    deps.journal({ fonction, etape: 'configuration-manquante', statut: null });
    return erreur(503, INDISPONIBLE);
  }

  const debut = performance.now();
  const appeler = (f: string, a: unknown[]) => appelerScript(deps, f, a).catch(() => null);
  const dependances = deps.hybride ? { ...deps.hybride, appeler, journal: deps.journal, cleSite: deps.cle, fetch: deps.fetch } : null;
  let reponse: Corps | null = null;
  if (dependances) reponse = await traiterHybride(dependances, fonction, args);
  const chemin = { nom: reponse ? 'hybride' : 'apps-script', debut };

  if (!reponse) {
    try {
      reponse = await appelerScript(deps, fonction, args);
    } catch {
      deps.journal({ fonction, etape: 'apps-script-injoignable', statut: null });
      return erreur(502, INJOIGNABLE);
    }
    if (!reponse) return erreur(502, INJOIGNABLE);
    // Écriture faite directement dans le classeur (copie absente ou en panne) : la copie se remet à jour.
    if (dependances && reponse.ok && ECRITURES.has(fonction)) dependances.attendre(tirerInstantane(dependances));
    // Mission créée, modifiée ou annulée par un administrateur, demande de cercle : la copie se remet à jour tout de suite.
    if (dependances && reponse.ok && TOUJOURS_APPS_SCRIPT.has(fonction)) dependances.attendre(tirerInstantane(dependances, { forcer: true }));
  }

  if (!reponse.ok) {
    if (reponse.erreur.includes(ERREUR_CONNEXION)) return erreur(200, ERREUR_CONNEXION, cookieJeton(requete, ''));
    // Clé du site refusée par Apps Script : erreur de configuration (Vercel ou propriétés du script).
    if (reponse.erreur === 'Accès refusé.' || reponse.erreur === 'Fonction inconnue.') {
      deps.journal({ fonction, etape: 'apps-script-refus', statut: null });
      return erreur(503, INDISPONIBLE);
    }
    return erreur(200, reponse.erreur);
  }

  // Connexion réussie, ou chargement complet : le jeton (neuf ou renouvelé) va dans le cookie, jamais dans la page.
  if (fonction === 'validerCodeConnexion' || fonction === 'chargerTout') {
    const { jeton, ...reste } = (reponse.resultat ?? {}) as { jeton?: unknown } & Record<string, unknown>;
    if (!estJeton(jeton)) {
      deps.journal({ fonction, etape: 'jeton-absent', statut: null });
      return erreur(502, INJOIGNABLE);
    }
    const resultat = fonction === 'chargerTout' ? { ...reste, liens: deps.liens } : true;
    return repondre(200, { ok: true, resultat }, cookieJeton(requete, jeton), chemin);
  }
  return repondre(200, { ok: true, resultat: reponse.resultat }, undefined, chemin);
};
