// Route des candidatures et demandes de stage : voir docs/formulaires-brevo.md.
// Toute la logique est dans src/lib/formulaires/requete.ts (testée sans Astro ni réseau).
import type { APIRoute } from 'astro';
import { BREVO_API_KEY } from 'astro:env/server';
import { brevo, candidatures } from '../../data/brevo';
import { traiterRequeteCandidature } from '../../lib/formulaires/requete';

export const prerender = false;

export const ALL: APIRoute = ({ request }) =>
  traiterRequeteCandidature(request, {
    cleApi: BREVO_API_KEY,
    config: brevo,
    candidatures,
    fetch: (url, init) => fetch(url, init),
    // Journaux Vercel : jamais le contenu des champs, le nom du fichier ni le lien.
    journal: (evenement) => console.warn('[formulaire]', JSON.stringify(evenement)),
    maintenant: new Date(),
  });
