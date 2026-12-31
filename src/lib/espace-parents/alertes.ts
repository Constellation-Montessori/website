// Alertes Slack de l'Espace parents : quand une étape « qui demande d'agir » arrive dans le journal
// (configuration.ts, ALERTES), un message part dans un canal Slack des administrateurs (variable
// ESPACE_PARENTS_SLACK_ALERTES, un webhook entrant). Vercel ne garde qu'une heure de journaux en Hobby :
// sans ce message, une panne la nuit passerait inaperçue. Voir docs/espace-parents.md, « Surveiller ».
//
// Au plus un message par étape et par heure : retenu dans Redis (toutes les instances le voient) et, si Redis
// ne répond pas (c'est peut-être la panne signalée), dans la mémoire de l'instance.
// Le message ne contient que l'étape et son statut : jamais de numéro, de jeton ni de nom.
import type { Magasin } from './magasin';

export const DELAI_ALERTE_S = 3600;

/** Ce qui s'est passé, en une phrase, et ce que ça change pour les familles. */
const MESSAGES: Record<string, string> = {
  'configuration-manquante': 'variables Vercel manquantes (adresse ou clé d’Apps Script) : l’Espace parents ne répond plus.',
  'hybride-incomplet': 'la copie du classeur ne peut pas démarrer (secret des jetons, code d’Apps Script ou Redis manquant) : l’Espace parents ne répond plus.',
  'hybride-sans-copie': 'pas de copie du classeur, et Apps Script n’a pas pu en donner une : l’Espace parents est indisponible.',
  'hybride-lecture-impossible': 'Redis (Upstash) ne répond pas : l’Espace parents est indisponible.',
  'hybride-cle-brevo-manquante': 'clé Brevo des SMS absente : plus personne ne peut se connecter.',
  'hybride-file-bloquee': 'les écritures n’arrivent plus dans le classeur depuis plus de 30 minutes : les inscriptions sont refusées.',
  'hybride-secret-jeton-different': 'le secret des jetons du site diffère de celui d’Apps Script : l’Espace parents est indisponible.',
  'hybride-version-differente': 'le site et Apps Script n’ont pas le même code : déployer le même commit des deux côtés.',
  'hybride-apps-script-trop-ancien': 'Apps Script ne connaît pas la synchro : déployer sa nouvelle version.',
  'hybride-acces-refuse': 'Apps Script refuse la clé du site : plus aucune copie du classeur n’arrive.',
  'synchro-refusee': 'la synchro du classeur a été refusée (mauvaise clé) : la copie n’est plus mise à jour.',
};

export interface DependancesAlertes {
  /** Adresse du webhook Slack ; vide = pas d'alerte. */
  readonly webhook: string | undefined;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Pour ne pas répéter l'alerte d'une instance à l'autre ; null si Redis n'est pas configuré. */
  readonly magasin: () => Magasin | null;
}

/** Étapes déjà envoyées par cette instance : étape → fin du délai (ms). */
const envoyees = new Map<string, number>();

/** Envoie l'alerte si elle n'est pas déjà partie dans l'heure. Ne lève jamais d'erreur. */
export const alerter = async (deps: DependancesAlertes, evenement: { fonction: string; etape: string; statut: number | null }): Promise<void> => {
  if (!deps.webhook) return;
  const { etape, statut } = evenement;
  if ((envoyees.get(etape) ?? 0) > Date.now()) return;
  envoyees.set(etape, Date.now() + DELAI_ALERTE_S * 1000);
  try {
    const magasin = deps.magasin();
    if (magasin) {
      const cle = `site|alerte|${etape}`;
      if ((await magasin.lireCache([cle]))[cle]) return;
      await magasin.ecrireCache({ poses: { [cle]: { valeur: '1', secondes: DELAI_ALERTE_S } }, retirees: [] });
    }
  } catch {
    // Redis en panne : la mémoire de l'instance suffit à ne pas répéter le message.
  }
  const texte = `⚠️ Espace parents : ${MESSAGES[etape] ?? etape}${statut !== null ? ` (statut ${statut})` : ''}`
    + `\nÉtape « ${etape} » : voir docs/espace-parents.md, section « Surveiller ». Prochain rappel dans une heure au plus tôt.`;
  try {
    await deps.fetch(deps.webhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: texte }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Slack injoignable : l'erreur reste dans les journaux Vercel.
  }
};

/** Pour les essais : oublie les alertes déjà envoyées par cette instance. */
export const oublierAlertes = () => envoyees.clear();
