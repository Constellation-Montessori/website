// Relais de l'Espace parents vers Google Apps Script : voir docs/espace-parents.md.
// Toute la logique est dans src/lib/espace-parents/relais.ts (testée sans Astro ni réseau).
import type { APIRoute } from 'astro';
import { ESPACE_PARENTS_CLE, ESPACE_PARENTS_URL_SCRIPT } from 'astro:env/server';
import { rubriquesAffichees } from '../../lib/espace-parents/liens';
import { traiterEspaceParents } from '../../lib/espace-parents/relais';

export const prerender = false;

const liens = rubriquesAffichees();

export const ALL: APIRoute = ({ request }) =>
  traiterEspaceParents(request, {
    urlScript: ESPACE_PARENTS_URL_SCRIPT,
    cle: ESPACE_PARENTS_CLE,
    fetch: (url, init) => fetch(url, init),
    liens,
    // Journaux Vercel : jamais les arguments, les numéros ni les jetons.
    journal: (evenement) => console.warn('[espace-parents]', JSON.stringify(evenement)),
  });
