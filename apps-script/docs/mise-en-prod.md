# Mise en prod de l'Espace parents

Ce guide décrit le passage du projet Apps Script de l'**école** en production : la migration des données vers le nouveau classeur, puis le premier déploiement public.

Tout se fait dans l'**éditeur Apps Script du projet de l'école**, connecté avec le **compte de l'école**. Pour lancer une fonction : la choisir dans la liste en haut de l'éditeur, cliquer **Exécuter**, puis lire le journal d'exécution en bas.

Le code est envoyé dans le projet par `npm run push` (depuis le compte perso, éditeur du projet). Le déploiement, lui, se fait toujours dans l'éditeur avec le compte de l'école, jamais avec `clasp deploy`.

**Où on en est** : le projet de l'école a été autorisé, `CLE_API_BREVO` est posée, et le classeur de prod a été créé (`creerClasseurProd`) puis migré une première fois. Il reste la répétition avec le pointage, puis le jour J.

## A. Répétition (quelques jours avant)

**0. Envoyer le dernier code**

Depuis le dépôt, à jour de `main` :

```bash
cp .clasp.ecole.json .clasp.json
```

```bash
npm run push
```

Dans l'éditeur, recharger la page : les fichiers doivent être à jour (par exemple `Pointage.gs` et `Slack.gs` présents).

**1. Vérifier les propriétés du script**

Dans ⚙️ **Paramètres du projet**, section **Propriétés du script** :

- `CLASSEUR_ID` : l'ID du **nouveau** classeur de prod.
- `ANCIEN_CLASSEUR_ID` : le « Planning des bénévoles » actuel.
- `SHEET_ID` : le classeur pilote, d'où viennent les parents, les enfants et les inscriptions au périscolaire.
- `CLE_API_BREVO` : doit être présente. Dans Brevo, vérifier qu'il reste des **crédits SMS** pour le jour J (au moins un SMS par famille, plus une marge).
- `EXPEDITEUR_SMS` : facultative (par défaut « Petons »), 11 caractères au plus, lettres et chiffres.
- `MODE_DEV` ne sert plus : si elle est là, la supprimer.
- `CLE_SITE` et `CLE_SITE_DEV` : les clés qui autorisent le site de l'école à appeler le script. Lancer **`installerSite`** pour les créer (relançable, ne change jamais une clé existante).
- `SLACK_WEBHOOK_PERI` : seulement si on veut les messages Slack.

**2. Lancer `migrerDonnees`**

Si Google demande une autorisation, l'accepter. Le journal affiche ensuite le bilan (nombre de missions, de parents…) et le résultat de `verifierClasseur`.

Corriger ce qu'il signale **dans les fichiers d'origine** (l'ancien planning et le classeur pilote), pas dans le nouveau classeur : la migration finale le remplacera. En particulier, un parent actif **sans numéro de téléphone ne pourra pas se connecter**.

Dans le nouveau classeur, ouvrir l'onglet `peri_encadrement` et cliquer sur **Autoriser l'accès** dans la case A2 (à faire une seule fois, avec le compte de l'école).

**3. Lancer `installerPointage`**

Le classeur de prod a été créé avant le pointage, il lui manque donc les onglets `salaries`, `peri_pointages` et `peri_synthese`. Cette fonction les ajoute, avec les réglages du pointage et tous les déclencheurs.

**4. Remplir les données du pointage pour le test**

- L'onglet `salaries`, avec les numéros de téléphone au format +33….
- La ligne `admins` de l'onglet `parametres`.
- La case `encadrant_peri` de une ou deux personnes dans l'onglet `parents`.

**Noter dans un coin** la ligne `admins` et la liste des encadrants : la migration finale les effacera (voir B.4).

**5. Tester avec le site, sur un déploiement d'essai**

La page de l'Espace parents est maintenant sur le site de l'école (`/espace-parents`, à la racine de ce dépôt) : le script ne fait plus que répondre au site (`doPost`). L'URL `/dev` ne sert donc plus.

- Dans **Déployer → Nouveau déploiement** (Application Web, « Exécuter en tant que : Moi », « Tout le monde »), créer un déploiement **« Essai site »** et copier son URL `/exec`. Ce n'est pas l'URL publique : on peut la mettre à jour à chaque essai (**Gérer les déploiements → ✏️ → Nouvelle version**).
- Dans le site, en local : fichier `.env` avec `ESPACE_PARENTS_URL_SCRIPT` = cette URL et `ESPACE_PARENTS_CLE` = la valeur de `CLE_SITE_DEV`, puis `bun run dev` et ouvrir http://localhost:4321/espace-parents (voir `docs/espace-parents.md` du site).

Vérifier :

- la connexion avec le code **000000** : avec la clé de dev, aucun SMS ne part (le vrai SMS se teste à l'étape 7, avec la clé de production) ;
- une inscription à une mission, « Seulement 1 h ? », puis une désinscription ;
- le périscolaire d'un enfant (cocher une case, puis la décocher) ;
- le pointage, avec un compte encadrant ;
- `essayerSlack`, si le webhook est posé.

Les données saisies pendant ces tests seront écrasées par la migration finale, **sauf les pointages** : `migrerDonnees` ne touche pas `peri_pointages`. Le jour J, avant la mise en ligne, vider ses lignes (en gardant les en-têtes), puis cocher `recalculer_synthese_peri`, sinon ces essais seraient facturés.

## B. Jour J

**1. Geler l'ancien planning**

Prévenir les parents qu'à partir de maintenant on ne touche plus à l'ancien Google Sheets.

**2. Lancer `migrerDonnees`**

C'est la migration finale, qui reprend les données les plus fraîches.

**3. Lancer `terminerMigration`**

Elle bloque `migrerDonnees` pour toujours, ce qui protège les vraies données.

**4. Relancer `installerPointage`**

⚠️ C'est indispensable : `migrerDonnees` **remplace** les onglets `parametres` et `parents`. La ligne `admins` est donc vide, les cases `encadrant_peri` sont décochées, et les réglages du pointage (tarifs, heures des messages Slack…) sont revenus à leurs valeurs par défaut. L'onglet `salaries`, lui, est conservé. `installerPointage` repose les formules et réinstalle tous les déclencheurs.

Il faut ensuite **remplir à nouveau** la ligne `admins` et les cases `encadrant_peri` (notées en A.4), et reprendre les réglages qu'on avait changés.

**5. Lancer `verifierClasseur`**

Corriger ce qu'il signale, en particulier les numéros en double et les noms introuvables.

**6. Créer le déploiement**

Dans **Déployer → Nouveau déploiement**, choisir le type ⚙️ **Application Web**, puis :

- Description : « Mise en ligne »
- **Exécuter en tant que : Moi (compte de l'école)**
- **Qui a accès : Tout le monde**

Cliquer sur Déployer et **copier l'URL `/exec`**.

**7. Brancher le site sur l'URL `/exec`**

Dans Vercel (projet du site), **Settings → Environment Variables**, environnement **Production** :

- `ESPACE_PARENTS_URL_SCRIPT` : l'URL `/exec` du déploiement public ;
- `ESPACE_PARENTS_CLE` : la valeur de `CLE_SITE` (jamais `CLE_SITE_DEV`).

Puis mettre en ligne le site avec la page `/espace-parents` (fusion de la pull request du site), ou le redéployer si la page y est déjà.

**8. Tester et brancher le QR code**

Ouvrir https://www.ecolemontessorinantes.com/espace-parents sur un téléphone en navigation privée, se connecter par **vrai SMS** et faire une inscription. Vérifier aussi que le code 000000 est refusé.

Le QR code de la porte et les liens pointent maintenant vers cette adresse.

L'ancienne appli (déploiement figé en v29) a une URL `/exec` déjà diffusée aux familles. Pour qu'elle renvoie vers le site, déployer dans ce projet-là une version dont `doGet` redirige : le plus simple est d'y pousser ce code (son `doGet` renvoie vers `/espace-parents`), puis **Gérer les déploiements → ✏️ → Nouvelle version**.

**9. Rebrancher le formulaire de recensement**

- Ouvrir le formulaire, onglet **Réponses**, menu ⋮, **Sélectionner la destination des réponses**, puis **Classeur existant** : choisir le nouveau classeur.
- Envoyer une réponse de test : un parent doit apparaître dans `parents`, avec `benevole_valide` décoché. Supprimer ensuite cette ligne.

**10. Partage du classeur**

Il doit appartenir au compte de l'association et être partagé seulement avec des e-mails précis (les administrateurs), sans l'option « toute personne disposant du lien ». Les familles n'en ont pas besoin : elles passent par l'appli.

**11. Archiver l'ancien planning**

Le mettre en lecture seule et ajouter un bandeau « ne plus utiliser ».

**12. Prévenir les familles**

Les messages sont prêts dans [message-parents.md](message-parents.md) : un pour toutes les familles, un pour les encadrants du périscolaire, un court pour WhatsApp ou une affiche. Y mettre l'URL `/exec` et la personne à contacter.

Les jours suivants, surveiller l'onglet `journal` et les **Exécutions** de l'éditeur (erreurs en rouge), et répondre aux parents qui ne reçoivent pas de SMS : le plus souvent, leur numéro manque ou est faux dans `parents`.

## C. Après (quand tout tourne)

- Supprimer les propriétés `SHEET_ID`, `ANCIEN_CLASSEUR_ID` et `CODE_ECOLE`.
- Supprimer `src/Migration.ts` du dépôt et ce guide, puis mettre à jour `CLAUDE.md`.
- **Les mises à jour suivantes** suivent toujours le même chemin :
  1. `npm run push` (avec `.clasp.json` pointé sur le projet de l'école) ;
  2. tester sur `@HEAD` ;
  3. dans **Déployer → Gérer les déploiements**, cliquer sur ✏️, choisir **Version : Nouvelle version**, puis Déployer.

  L'URL ne change pas. Ne jamais créer un *nouveau* déploiement : cela donnerait une autre URL et casserait le QR code.

## Si ça se passe mal après la mise en ligne

L'ancien planning existe toujours. On peut demander aux parents d'y revenir le temps de corriger, puis reporter leurs changements à la main dans le nouveau classeur, puisque `migrerDonnees` est bloquée.
