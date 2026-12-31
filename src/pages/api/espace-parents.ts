// Relais de l'Espace parents : répond depuis la copie du classeur (Redis), voir docs/espace-parents.md.
// Toute la logique est dans src/lib/espace-parents/ (relais.ts, hybride.ts : testés sans Astro ni réseau).
import type { APIRoute } from 'astro';
import { BREVO_API_KEY } from 'astro:env/server';
import { modelesEspaceParents } from '../../data/brevo';
import { configurationScript, dependancesHybrides } from '../../lib/espace-parents/configuration';
import { creerCopie } from '../../lib/espace-parents/hybride';
import { rubriquesAffichees } from '../../lib/espace-parents/liens';
import { traiterEspaceParents } from '../../lib/espace-parents/relais';

export const prerender = false;

const liens = rubriquesAffichees();

export const ALL: APIRoute = ({ request }) => {
  const hybride = dependancesHybrides();
  return traiterEspaceParents(request, {
    ...configurationScript, liens, copie: hybride && creerCopie(hybride),
    courriels: { cleApi: BREVO_API_KEY, demandeCercle: modelesEspaceParents.demandeCercle },
  });
};
