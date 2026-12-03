# Espace parents

La page https://www.ecolemontessorinantes.com/espace-parents est réservée aux familles et à l'équipe du périscolaire. On s'y connecte avec son numéro de mobile et un code reçu par SMS. Elle donne accès à :

- l'**Accueil** : une carte par rubrique, selon les droits de chacun : **Missions** (permanences, ménage…), **Périscolaire**, puis les liens de l'école (**Slack**, **Documents** de l'association) ;
- dans **Périscolaire**, des onglets : **Inscription** (parents), **Pointage** (encadrants), **Semaine** (salariés et administrateurs). Un seul onglet permis : pas de barre d'onglets.

Dans une rubrique, une barre « ‹ Accueil » ramène à l'Accueil, comme le bouton Retour du téléphone. Chaque rubrique a sa propre adresse : `#missions`, `#periscolaire`, `#periscolaire/pointage`, `#periscolaire/semaine`, `#liens-1` (2e rubrique de liens). Un lien ou un QR code peut donc ouvrir directement une rubrique. Pendant un créneau du périscolaire, un encadrant arrive directement sur le Pointage.

Les données restent dans le **Google Sheets** de l'association. C'est l'appli Google Apps Script (dépôt `app_petonsdanslherbe`) qui le lit et l'écrit. Le site, lui, n'est que la vitrine et le relais.

## Comment ça marche

```
Page /espace-parents  ──POST /api/espace-parents──▶  relais (fonction Vercel)  ──POST /exec──▶  Apps Script (doPost)  ──▶  Google Sheets
   (HTML public, vide)      { fonction, args }          cookie petons_jeton           { cle, fonction, args }
```

- **Une page à part** : pas d’en-tête ni de pied du site, juste le logo (retour au site) et l’appli.
- **Le HTML publié ne contient rien de privé** : l'écran de connexion et une appli vide. Tout le reste (missions, enfants, liens) arrive après connexion.
- **Le relais garde la connexion dans un cookie** `petons_jeton` : HttpOnly (invisible pour la page), Secure, SameSite=Lax, envoyé seulement à `/api/espace-parents`, valable **60 jours** et renouvelé à chaque visite.
  - Pourquoi : Safari sur iPhone efface au bout de 7 jours tout ce que la page range elle-même (`localStorage`, cookie posé en JavaScript). Un cookie posé par le serveur du même site n'a pas cette limite.
- **Apps Script ne répond qu'au site** : chaque appel porte une clé secrète (`ESPACE_PARENTS_CLE`), vérifiée par `doPost`. Seules les fonctions de la page sont appelables.
- **Les liens de l'Accueil** (Slack, documents) sont dans `src/lib/espace-parents/liens.ts`. Seul le relais importe ce fichier : les liens ne sont envoyés qu'aux personnes connectées, jamais publiés dans le HTML. `tests/espace-parents-page.test.ts` le vérifie.

| Fichier | Rôle |
| --- | --- |
| `src/pages/espace-parents.astro` | La page : logo, écran de connexion, appli (sans en-tête ni pied du site) |
| `src/scripts/espace-parents.js` | Le script de l'appli (repris de l'ancienne page Apps Script) ; il n'appelle que `/api/espace-parents` |
| `src/styles/espace-parents.css` | Ses styles (la page n'utilise pas ceux du site) |
| `src/lib/espace-parents/liens.ts` | Les liens de l'Accueil |
| `src/lib/espace-parents/relais.ts` | Le relais : contrôles, cookie, appel à Apps Script |
| `src/pages/api/espace-parents.ts` | La route Vercel, qui branche le relais sur les variables d'environnement |

## Modifier les liens de l'Accueil

Dans `src/lib/espace-parents/liens.ts`, une ligne `{ titre, url }` par lien, dans sa rubrique. L'adresse doit commencer par `https://`. Un lien sans adresse n'est pas affiché, et une rubrique sans lien affiché devient une carte grisée « Bientôt disponible ».

Chaque rubrique est une carte de l'Accueil. Avec une seule adresse (Slack), la carte l'ouvre directement ; avec plusieurs (Documents), elle ouvre la liste des liens.

Pour les documents, préférer un Google Drive en **partage restreint** : un lien envoyé à une famille peut être transféré.

## Variables d'environnement (Vercel)

| Variable | Production | Local (`.env`) |
| --- | --- | --- |
| `ESPACE_PARENTS_URL_SCRIPT` | URL `/exec` du déploiement public d'Apps Script | URL `/exec` d'un déploiement d'essai, ou `http://localhost:8787/exec` (banc d'essai) |
| `ESPACE_PARENTS_CLE` | Propriété `CLE_SITE` du script | Propriété `CLE_SITE_DEV` (mode dev), ou `cle-banc-dev` (banc d'essai) |

Les clés sont créées par la fonction `installerSite` dans l'éditeur Apps Script, puis lues dans **Paramètres du projet → Propriétés du script**.

- **Ne jamais mettre `CLE_SITE_DEV` en Production** : avec elle, le code `000000` connecte n'importe quel parent actif sans SMS.
- En **Preview**, ne la mettre que si les prévisualisations sont protégées (Vercel Deployment Protection).
- Sans ces variables, la page affiche « momentanément indisponible ».

## Essayer en local

Avec le **banc d'essai** de l'appli (faux classeur, aucune donnée réelle) :

```bash
# dans app_petonsdanslherbe
npm run banc                    # faux Apps Script sur http://localhost:8787/exec
```

```bash
# dans ce dépôt, avec dans .env :
#   ESPACE_PARENTS_URL_SCRIPT=http://localhost:8787/exec
#   ESPACE_PARENTS_CLE=cle-banc-dev
bun run dev
```

Ouvrir http://localhost:4321/espace-parents. Se connecter avec un numéro du banc (`tests/banc.mjs`, `TELEPHONES` : par exemple `06 00 00 01 01` pour un salarié, `06 00 00 00 02` pour un parent) et le code `000000`.

## Mise en ligne

L'ordre est détaillé dans `docs/mise-en-prod.md` du dépôt `app_petonsdanslherbe` :

1. pousser le script et lancer `installerSite` ;
2. tester avec un déploiement d'essai ;
3. poser les variables Vercel de Production ;
4. mettre ce site en ligne ;
5. faire renvoyer l'ancienne adresse de l'appli (celle déjà diffusée aux familles) vers `/espace-parents`.
