// Alertes Slack du modèle hybride : ce qui empêche l'Espace parents de bien marcher, dans le canal du périscolaire
// (même webhook que SLACK_WEBHOOK_PERI d'Apps Script). Voir docs/espace-parents.md, « Surveiller ».
//
// C'est le site qui prévient, pas Apps Script : l'alerte la plus grave (file bloquée) arrive justement quand
// Apps Script ne répond plus. Une alerte n'est envoyée qu'une fois par période (marque dans Redis, partagée par
// toutes les instances Vercel), et la fin d'un blocage de la file est annoncée.
// Jamais de numéro, de nom ni de jeton dans les messages.
import type { Magasin } from './magasin';

const DOC = 'voir docs/espace-parents.md, « Surveiller »';

interface Alerte {
  /** Pas de nouvel envoi pendant ce temps (une alerte toujours vraie est rappelée ensuite). */
  rappelS: number;
  texte: (statut: number | null) => string;
}

const HEURE = 3600;

export const ALERTES_SLACK: Record<string, Alerte> = {
  'hybride-file-bloquee': {
    rappelS: 2 * HEURE,
    texte: (minutes) => `:rotating_light: *Espace parents* : les inscriptions faites sur le site n'arrivent plus dans le classeur `
      + `depuis ${minutes ?? '?'} min. En attendant, le site refuse les nouvelles inscriptions. `
      + `Vérifier le déploiement Apps Script et les variables ESPACE_PARENTS_URL_SCRIPT / ESPACE_PARENTS_CLE (${DOC}).`,
  },
  'hybride-file-repartie': {
    rappelS: 0,
    texte: () => ':white_check_mark: *Espace parents* : les inscriptions arrivent de nouveau dans le classeur, et le site les accepte.',
  },
  'hybride-acces-refuse': {
    rappelS: 12 * HEURE,
    texte: () => `:rotating_light: *Espace parents* : Apps Script refuse la clé du site. L'Espace parents ne fonctionne plus. `
      + `Vérifier ESPACE_PARENTS_CLE (= CLE_SITE du script) dans Vercel (${DOC}).`,
  },
  'hybride-apps-script-trop-ancien': {
    rappelS: 12 * HEURE,
    texte: () => `:warning: *Espace parents* : le déploiement Apps Script est plus ancien que le site (exporterEtat ou `
      + `appliquerOperations inconnus). Le site marche, mais lentement. Déployer la nouvelle version d'Apps Script (${DOC}).`,
  },
  'hybride-secret-jeton-different': {
    rappelS: 12 * HEURE,
    texte: () => `:warning: *Espace parents* : ESPACE_PARENTS_SECRET_JETON (Vercel) n'est pas le SECRET_JETON du script. `
      + `Le site marche, mais lentement. Recopier SECRET_JETON dans Vercel, puis redéployer (${DOC}).`,
  },
  'hybride-version-differente': {
    rappelS: 12 * HEURE,
    texte: () => `:warning: *Espace parents* : le site et Apps Script n'ont pas la même version du code. `
      + `Déployer le même commit des deux côtés (${DOC}).`,
  },
  'hybride-incomplet': {
    rappelS: 12 * HEURE,
    texte: (raison) => `:warning: *Espace parents* : le modèle hybride est activé mais ne peut pas démarrer (`
      + `${raison === 1 ? 'ESPACE_PARENTS_SECRET_JETON manquant' : raison === 2 ? 'code Apps Script absent du build' : 'Redis introuvable'}). `
      + `Le site marche, mais lentement. Corriger les variables Vercel, puis redéployer (${DOC}).`,
  },
};

export interface DependancesAlertes {
  /** Webhook Slack (ESPACE_PARENTS_SLACK_WEBHOOK) ; absent = aucune alerte. */
  readonly webhook?: string;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Pour ne pas répéter une alerte entre instances (Redis, ou la mémoire de l'instance sans Redis). */
  readonly magasin: () => Magasin;
}

/** Envoie l'alerte Slack d'une étape du journal, si elle en a une et si elle n'a pas déjà été envoyée récemment. */
export const creerAlerteur = (deps: DependancesAlertes) => async (etape: string, statut: number | null): Promise<void> => {
  const alerte = ALERTES_SLACK[etape];
  if (!alerte || !deps.webhook) return;
  const magasin = deps.magasin();
  if (etape === 'hybride-file-repartie') {
    // Annoncé seulement si le blocage l'avait été (et le prochain blocage sera annoncé tout de suite).
    if (!(await magasin.effacerMarque('alerte:hybride-file-bloquee'))) return;
  } else if (!(await magasin.marquer(`alerte:${etape}`, alerte.rappelS))) {
    return;
  }
  let envoye = false;
  try {
    const r = await deps.fetch(deps.webhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: alerte.texte(statut) }),
      signal: AbortSignal.timeout(5_000),
    });
    envoye = r.ok;
  } catch {
    envoye = false;
  }
  // Slack injoignable : retirer la marque pour réessayer à la prochaine occasion, au lieu de se taire des heures.
  if (!envoye && etape !== 'hybride-file-repartie') await magasin.effacerMarque(`alerte:${etape}`).catch(() => false);
};
