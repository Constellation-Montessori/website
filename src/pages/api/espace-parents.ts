// Relais de l'Espace parents vers Google Apps Script (et sa copie dans Redis) : voir docs/espace-parents.md.
// Toute la logique est dans src/lib/espace-parents/ (relais.ts, hybride.ts : testés sans Astro ni réseau).
import type { APIRoute } from 'astro';
import { BREVO_API_KEY } from 'astro:env/server';
import { modelesEspaceParents } from '../../data/brevo';
import { configurationScript, hybride } from '../../lib/espace-parents/configuration';
import { rubriquesAffichees } from '../../lib/espace-parents/liens';
import { traiterEspaceParents } from '../../lib/espace-parents/relais';

export const prerender = false;

const liens = rubriquesAffichees();

export const ALL: APIRoute = ({ request }) =>
  traiterEspaceParents(request, {
    ...configurationScript, liens, hybride: hybride(),
    courriels: { cleApi: BREVO_API_KEY, demandeCercle: modelesEspaceParents.demandeCercle },
  });
