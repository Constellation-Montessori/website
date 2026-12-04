// Synchro de la copie du classeur (modèle hybride, docs/espace-parents.md) :
//  - POST : Apps Script pousse son instantané après une modification à la main (Synchro.ts, pousserEtat_),
//    avec la clé ESPACE_PARENTS_CLE_SYNCHRO (propriété CLE_SYNCHRO_SITE) ;
//  - GET : la tâche planifiée de Vercel (toutes les 15 minutes, vercel.json) renvoie la file en attente et
//    tire un instantané. Vercel l'appelle avec CRON_SECRET.
import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { CRON_SECRET, ESPACE_PARENTS_CLE_SYNCHRO } from 'astro:env/server';
import { dependancesHybrides } from '../../../lib/espace-parents/configuration';
import { envoyerFile, installerInstantane, tirerInstantane } from '../../../lib/espace-parents/hybride';
import type { EtatSynchro } from '../../../lib/espace-parents/moteur';

export const prerender = false;

const autorise = (requete: Request, cle: string | undefined): boolean => {
  const recue = Buffer.from((requete.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''));
  const attendue = Buffer.from(cle ?? '');
  return attendue.length >= 16 && recue.length === attendue.length && timingSafeEqual(recue, attendue);
};

const repondre = (statut: number, corps: unknown) => Response.json(corps, { status: statut, headers: { 'cache-control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (!autorise(request, ESPACE_PARENTS_CLE_SYNCHRO)) return repondre(401, { ok: false });
  const deps = dependancesHybrides();
  if (!deps) return repondre(503, { ok: false, erreur: 'Modèle hybride inactif.' });
  let instantane: EtatSynchro;
  try {
    instantane = (await request.json()) as EtatSynchro;
  } catch {
    return repondre(400, { ok: false });
  }
  const installe = await installerInstantane(deps, instantane);
  deps.attendre(envoyerFile(deps));
  return repondre(200, { ok: true, installe });
};

export const GET: APIRoute = async ({ request }) => {
  if (!autorise(request, CRON_SECRET)) return repondre(401, { ok: false });
  const deps = dependancesHybrides();
  if (!deps) return repondre(200, { ok: true, hybride: false });
  await envoyerFile(deps);
  const installe = await tirerInstantane(deps);
  return repondre(200, { ok: true, installe });
};
