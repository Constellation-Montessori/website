// Configuration serveur de l'Espace parents (variables Vercel ou .env local) : relais et modèle hybride.
// Importé seulement par les routes /api/espace-parents et /api/espace-parents/synchro. Voir docs/espace-parents.md.
import { waitUntil } from '@vercel/functions';
import {
  ESPACE_PARENTS_CLE, ESPACE_PARENTS_CLE_BREVO_SMS, ESPACE_PARENTS_HYBRIDE, ESPACE_PARENTS_PREFIXE_REDIS, ESPACE_PARENTS_SECRET_JETON, ESPACE_PARENTS_SLACK_WEBHOOK,
  ESPACE_PARENTS_URL_SCRIPT,
  KV_REST_API_TOKEN, KV_REST_API_URL, UPSTASH_REDIS_REST_TOKEN, UPSTASH_REDIS_REST_URL,
} from 'astro:env/server';
import { ALERTES_SLACK, creerAlerteur } from './alertes';
import type { DependancesHybride } from './hybride';
import { MagasinMemoire, MagasinRedis, type Magasin } from './magasin';
import { creerMoteur, type Moteur } from './moteur';
import { appelerScript } from './relais';

// Le code de l'appli Apps Script, compilé au build (« bun run build » lance d'abord tsc -p apps-script).
const fichiers = import.meta.glob('../../../apps-script/dist/*.js', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const sources = Object.keys(fichiers).sort().map((f) => ({ nom: f.split('/').pop()!, code: fichiers[f] }));

/**
 * Ce qui demande d'agir (pas un simple retard) : écrit en erreur, pour le retrouver avec le filtre « Error »
 * des journaux Vercel. Voir docs/espace-parents.md, « Surveiller ».
 */
const ALERTES = new Set([
  'hybride-file-bloquee', 'hybride-secret-jeton-different', 'hybride-version-differente',
  'hybride-apps-script-trop-ancien', 'hybride-acces-refuse', 'hybride-incomplet', 'synchro-refusee',
]);

/**
 * Journaux Vercel : jamais les arguments, les numéros ni les jetons. Les étapes graves partent aussi sur Slack
 * (alertes.ts), après la réponse.
 */
export const journal = (evenement: { fonction: string; etape: string; statut: number | null }) => {
  (ALERTES.has(evenement.etape) ? console.error : console.warn)('[espace-parents]', JSON.stringify(evenement));
  if (ALERTES_SLACK[evenement.etape]) waitUntil(alerter(evenement.etape, evenement.statut).catch(() => undefined));
};

export const configurationScript = {
  urlScript: ESPACE_PARENTS_URL_SCRIPT,
  cle: ESPACE_PARENTS_CLE,
  fetch: (url: string, init: RequestInit) => fetch(url, init),
  journal,
};

// Un seul magasin par instance : il garde la dernière copie lue (MagasinRedis.lireEtat).
let magasinRedis: MagasinRedis | null = null;

const creerMagasin = (): Magasin | null => {
  const url = UPSTASH_REDIS_REST_URL || KV_REST_API_URL;
  const token = UPSTASH_REDIS_REST_TOKEN || KV_REST_API_TOKEN;
  if (url && token) return (magasinRedis ??= new MagasinRedis(url, token, ESPACE_PARENTS_PREFIXE_REDIS || 'ep'));
  // En local sans Redis : une copie en mémoire, gardée tant que « bun run dev » tourne.
  if (import.meta.env.DEV) {
    const g = globalThis as { magasinEspaceParents?: Magasin };
    return (g.magasinEspaceParents ??= new MagasinMemoire());
  }
  return null;
};

// Alertes Slack : seulement sur Vercel (jamais depuis « bun run dev »), si le webhook est posé.
// Sans Redis, les alertes déjà envoyées sont retenues par l'instance.
const marquesSansRedis = new MagasinMemoire();
const alerter = creerAlerteur({
  webhook: import.meta.env.DEV ? undefined : ESPACE_PARENTS_SLACK_WEBHOOK,
  fetch: (url, init) => fetch(url, init),
  magasin: () => creerMagasin() ?? marquesSansRedis,
});

let moteur: Moteur | null = null;
let incompletSignale = false;

/**
 * Activé (on) mais impossible à lancer : écrit une fois par instance, sinon tout passerait par Apps Script
 * sans rien dire (déploiement plus ancien que les variables Redis, variable mal nommée…).
 */
const signalerIncomplet = (statut: number) => {
  if (incompletSignale) return;
  incompletSignale = true;
  journal({ fonction: 'configuration', etape: 'hybride-incomplet', statut });
};

/** Le modèle hybride, s'il est activé (ESPACE_PARENTS_HYBRIDE=on) et complet ; sinon tout passe par Apps Script. */
export const hybride = (): Omit<DependancesHybride, 'appeler' | 'journal' | 'cleSite' | 'fetch'> | undefined => {
  if (ESPACE_PARENTS_HYBRIDE !== 'on') return undefined;
  // statut : 1 = ESPACE_PARENTS_SECRET_JETON manquant, 2 = code d'Apps Script absent du build, 3 = Redis introuvable.
  if (!ESPACE_PARENTS_SECRET_JETON) return signalerIncomplet(1), undefined;
  if (!sources.length) return signalerIncomplet(2), undefined;
  const magasin = creerMagasin();
  if (!magasin) return signalerIncomplet(3), undefined;
  moteur ??= creerMoteur(sources);
  return {
    magasin, moteur, secretJeton: ESPACE_PARENTS_SECRET_JETON, cleBrevo: ESPACE_PARENTS_CLE_BREVO_SMS,
    attendre: (travail) => waitUntil(travail),
  };
};

/** Dépendances complètes (avec l'appel à Apps Script), pour la route de synchro. */
export const dependancesHybrides = (): DependancesHybride | undefined => {
  const h = hybride();
  return h && { ...h, journal, appeler: (f, a) => appelerScript(configurationScript, f, a).catch(() => null) };
};
