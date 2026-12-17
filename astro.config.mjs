// @ts-check
import { defineConfig, envField } from 'astro/config';
import vercel from '@astrojs/vercel';
import { redirections } from './src/data/redirections';
import { redirectionsVercel } from './src/integrations/redirections-vercel';
import { imagesAdaptees } from './src/integrations/images-adaptees';

export default defineConfig({
  // Domaine public du site : sert aux balises canonical, au sitemap, à robots.txt et au JSON-LD.
  // Domaine principal en www depuis le 12 octobre 2026 (voir docs/plan-de-redirection.md, §3) ; le domaine
  // nu redirige vers lui dans Vercel. En cas de changement, modifier cette seule ligne : rien d'autre à modifier.
  site: 'https://www.ecolemontessorinantes.com',
  // Pages écrites en chenilles-petons.html, publiées sans extension à /chenilles-petons
  // (src/integrations/redirections-vercel.ts). Sans barre finale : /chenilles-petons/ redirige vers /chenilles-petons.
  build: { format: 'file' },
  trailingSlash: 'never',
  // Toutes les pages restent statiques ; seules src/pages/api/formulaire.ts et src/pages/api/espace-parents(/synchro).ts
  // tournent sur Vercel (prerender = false).
  adapter: vercel(),
  integrations: [
    {
      // L'adaptateur Vercel impose build.format: 'directory' (contact-petons/index.html). Cette intégration,
      // placée après lui, rétablit le format « file » (contact-petons.html), que les tests lisent dans dist/client.
      name: 'pages-en-fichiers-html',
      hooks: {
        'astro:config:setup': ({ updateConfig }) => updateConfig({ build: { format: 'file' } }),
      },
    },
    // Adresses sans « .html » et redirections de l’ancien site WordPress : src/data/redirections.ts
    // (plan : docs/plan-de-redirection.md).
    redirectionsVercel(redirections),
    // Versions WebP de chaque image à plusieurs tailles, et srcset dans les pages : src/integrations/images-adaptees.ts.
    imagesAdaptees(),
  ],
  vite: {
    build: {
      rolldownOptions: {
        treeshake: {
          // @astrojs/vercel 11.0.13 : la fonction serveur importe des constantes du fichier principal de
          // l’adaptateur, ce qui y laisse `import "rolldown"` (outil de build, module natif absent sur Vercel)
          // et `import "@vercel/routing-utils"`. La fonction plantait au chargement (« Cannot find native
          // binding », erreur 500). Ces deux paquets n’ont aucun effet de bord : on retire ces imports.
          // Vérifié par tests/fonction-vercel.test.ts.
          moduleSideEffects: [{ test: /^(rolldown|@vercel\/routing-utils)$/, external: true, sideEffects: false }],
        },
      },
    },
  },
  env: {
    schema: {
      // Clé API Brevo : variables d'environnement Vercel, ou fichier .env en local. Voir docs/formulaires-brevo.md.
      BREVO_API_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Espace parents (relais vers Google Apps Script) : voir docs/espace-parents.md.
      // Adresse /exec du déploiement Apps Script, et clé CLE_SITE (production) ou CLE_SITE_DEV (local, mode dev).
      ESPACE_PARENTS_URL_SCRIPT: envField.string({ context: 'server', access: 'secret', optional: true }),
      ESPACE_PARENTS_CLE: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Modèle hybride (copie du classeur dans Redis, src/lib/espace-parents/hybride.ts) : « on » pour l'activer.
      ESPACE_PARENTS_HYBRIDE: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Propriété SECRET_JETON d'Apps Script : le site vérifie et renouvelle les jetons de connexion lui-même.
      ESPACE_PARENTS_SECRET_JETON: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Propriété CLE_SYNCHRO_SITE d'Apps Script : autorise Apps Script à pousser son instantané (/api/espace-parents/synchro).
      ESPACE_PARENTS_CLE_SYNCHRO: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Clé API Brevo des SMS de connexion envoyés par le site (même compte que la propriété CLE_API_BREVO
      // d'Apps Script). Sans elle, la connexion passe par Apps Script.
      ESPACE_PARENTS_CLE_BREVO_SMS: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Alertes Slack du modèle hybride (même webhook que SLACK_WEBHOOK_PERI d'Apps Script), en Production seulement.
      ESPACE_PARENTS_SLACK_WEBHOOK: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Préfixe des clés Redis (« ep » par défaut) : à changer pour partager une base entre deux environnements.
      ESPACE_PARENTS_PREFIXE_REDIS: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Upstash Redis (Marketplace Vercel) : l'intégration pose l'une ou l'autre paire.
      UPSTASH_REDIS_REST_URL: envField.string({ context: 'server', access: 'secret', optional: true }),
      UPSTASH_REDIS_REST_TOKEN: envField.string({ context: 'server', access: 'secret', optional: true }),
      KV_REST_API_URL: envField.string({ context: 'server', access: 'secret', optional: true }),
      KV_REST_API_TOKEN: envField.string({ context: 'server', access: 'secret', optional: true }),
      // Tâche planifiée de Vercel (vercel.json, « schedules ») : Vercel l'envoie en « Authorization: Bearer ».
      CRON_SECRET: envField.string({ context: 'server', access: 'secret', optional: true }),
    },
  },
});
