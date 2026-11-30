# Mise en prod de l'Espace parents

Ce guide décrit le passage du projet Apps Script de l'**école** en production : la migration des données vers le nouveau classeur, puis le premier déploiement public.

Tout se fait dans l'**éditeur Apps Script du projet de l'école**, connecté avec le **compte de l'école**. Pour lancer une fonction : la choisir dans la liste en haut de l'éditeur, cliquer **Exécuter**, puis lire le journal d'exécution en bas.

Le code est envoyé dans le projet par `npm run push` (depuis le compte perso, éditeur du projet). Le déploiement, lui, se fait toujours dans l'éditeur avec le compte de l'école, jamais avec `clasp deploy`.

## A. Répétition (quelques jours avant)

**1. Vérifier les propriétés du script**

Dans ⚙️ **Paramètres du projet**, section **Propriétés du script** :

- `CLASSEUR_ID` : l'ID du **nouveau** classeur de prod.
- `ANCIEN_CLASSEUR_ID` : le « Planning des bénévoles » actuel.
- `SHEET_ID` : le classeur pilote, d'où viennent les parents, les enfants et les inscriptions au périscolaire.
- `CLE_API_BREVO` : doit être présente.
- `EXPEDITEUR_SMS` : facultative (par défaut « Petons »).
- **`MODE_DEV` ne doit pas exister.** Si elle est là, la supprimer, sinon le code 000000 connecte n'importe qui.
- `SLACK_WEBHOOK_PERI` : seulement si on veut les messages Slack.

**2. Lancer `migrerDonnees`**

Si Google demande une autorisation, l'accepter. Le journal affiche ensuite le bilan (nombre de missions, de parents…) et le résultat de `verifierClasseur`.

**3. Lancer `installerPointage`**

Le classeur de prod a été créé avant le pointage, il lui manque donc les onglets `salaries`, `peri_pointages` et `peri_synthese`. Cette fonction les ajoute, avec les réglages du pointage et tous les déclencheurs.

**4. Remplir les données du pointage pour le test**

- L'onglet `salaries`, avec les numéros de téléphone au format +33….
- La ligne `admins` de l'onglet `parametres`.
- La case `encadrant_peri` de une ou deux personnes dans l'onglet `parents`.

**5. Tester sur `@HEAD`**

Dans **Déployer → Tester les déploiements**, ouvrir l'URL `/dev` sur un téléphone et vérifier :

- la connexion par **vrai SMS** ;
- une inscription à une mission, « Seulement 1 h ? », puis une désinscription ;
- le périscolaire d'un enfant (cocher une case, puis la décocher) ;
- le pointage, avec un compte encadrant ;
- `essayerSlack`, si le webhook est posé.

Les données saisies pendant ces tests seront écrasées par la migration finale, ce n'est pas un problème.

## B. Jour J

**1. Geler l'ancien planning**

Prévenir les parents qu'à partir de maintenant on ne touche plus à l'ancien Google Sheets.

**2. Lancer `migrerDonnees`**

C'est la migration finale, qui reprend les données les plus fraîches.

**3. Lancer `terminerMigration`**

Elle bloque `migrerDonnees` pour toujours, ce qui protège les vraies données.

**4. Relancer `installerPointage`**

⚠️ C'est indispensable : `migrerDonnees` **remplace** les onglets `parametres` et `parents`. Les réglages du pointage, la ligne `admins` et les cases `encadrant_peri` ont donc été effacés. L'onglet `salaries`, lui, est conservé.

Il faut ensuite **remplir à nouveau** la ligne `admins` et les cases `encadrant_peri`.

**5. Lancer `verifierClasseur`**

Corriger ce qu'il signale, en particulier les numéros en double et les noms introuvables.

**6. Créer le déploiement**

Dans **Déployer → Nouveau déploiement**, choisir le type ⚙️ **Application Web**, puis :

- Description : « Mise en ligne »
- **Exécuter en tant que : Moi (compte de l'école)**
- **Qui a accès : Tout le monde**

Cliquer sur Déployer et **copier l'URL `/exec`**.

**7. Tester l'URL `/exec`**

L'ouvrir sur un téléphone en navigation privée, se connecter par SMS et faire une inscription.

**8. Brancher l'URL**

La mettre derrière le bouton « Espace parents » du site et dans le QR code de la porte.

**9. Rebrancher le formulaire de recensement**

- Ouvrir le formulaire, onglet **Réponses**, menu ⋮, **Sélectionner la destination des réponses**, puis **Classeur existant** : choisir le nouveau classeur.
- Envoyer une réponse de test : un parent doit apparaître dans `parents`, avec `benevole_valide` décoché. Supprimer ensuite cette ligne.

**10. Partage du classeur**

Il doit appartenir au compte de l'association et être partagé seulement avec des e-mails précis, sans l'option « toute personne disposant du lien ».

**11. Archiver l'ancien planning**

Le mettre en lecture seule et ajouter un bandeau « ne plus utiliser ».

**12. Prévenir les familles**

Leur envoyer le lien et expliquer la connexion par SMS.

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
