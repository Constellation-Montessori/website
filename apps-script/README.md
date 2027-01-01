# Espace parents · Les Petons — Web App Google Apps Script

Une page web toute simple, ouverte depuis le site de l'école ou le QR code de la porte. Chaque parent se connecte avec son numéro de mobile, voit les **missions à venir** (périscolaire, ménage, entretien…), **s'inscrit ou se retire en un clic**, inscrit ses **enfants au périscolaire**, et consulte les **cercles de l'association** pour demander à en rejoindre un.

**Le classeur Google Sheets reste la source de vérité.** L'appli écrit le nom du parent dans une case `benevole_1` à `benevole_4` de l'onglet `missions`, exactement comme on le ferait à la main. Si l'appli s'arrête, on continue dans le classeur, rien n'est perdu.

---

## Le classeur

Il est créé par la fonction `creerClasseurProd` (voir « Passer au classeur de prod ») et appartient au compte de l'association. Tous les onglets ont leurs **en-têtes en ligne 1, en minuscules avec des `_`**. Les colonnes sont retrouvées par leur en-tête : on peut en ajouter ou les déplacer, mais pas renommer celles ci-dessous.

| Onglet | Colonnes | Qui le remplit |
|---|---|---|
| `missions` | `date` · `type` · `mission` · `debut` · `fin` · `lieu` · `benevoles_necessaires` · `benevole_1` … `benevole_4` · `remarques` | Les administrateurs ajoutent les missions ; l'appli écrit les noms dans `benevole_N` |
| `missions_recurrentes` | `type` · `mission` · `jours` · `debut` · `fin` · `lieu` · `benevoles_necessaires` · `remarques` · `du` · `au` · `cree_jusqu_au` | Les administrateurs : une ligne par mission qui se répète (voir ci-dessous). `cree_jusqu_au` est rempli par l'appli |
| `parents` | `id` · `famille` · `prenom` · `nom` · `email` · `telephone` · `actif` ☑ · `benevole_valide` ☑ · `missions_souhaitees` · `disponibilites` · `competences` · `frequence` · `remarques` | Les administrateurs, et le formulaire de recensement une fois rebranché |
| `enfants` | `id` · `prenom` · `nom` · `ambiance` · `parents` · `actif` ☑ | Les administrateurs |
| `peri_creneaux` | `code` · `libelle` · `debut` · `fin` · `jours` | Les administrateurs (3 créneaux par défaut) |
| `peri_inscriptions` | `horodatage` · `date` · `creneau` · `enfant_id` · `statut` · `par` | **L'appli uniquement** : une ligne par changement, la dernière compte |
| `fermetures` | `debut` · `fin` · `motif` | Les administrateurs (vacances, ponts) |
| `peri_encadrement` | `jour` · `creneau` · `horaires` · `adultes_necessaires` · `adulte_1` … `adulte_3` · `duree_h` | **Importé** du classeur de recensement périscolaire ; seule `duree_h` se remplit à la main |
| `parametres` | `parametre` · `valeur` · `remarque` : `engagement_famille_h` (20), `semaines_periscolaire` (36), `url_recensement_periscolaire` | Les administrateurs |
| `heures` | `nom` · `famille` · `heures_missions` · `heures_periscolaire` · `total_benevole` · `total_famille` · `engagement_famille` · `reste_a_faire_famille` | **Calculé** par formules, rien à remplir |
| `journal` | `horodatage` · `action` · `parent` · `date_mission` · `debut` · `mission` · `ligne` | **L'appli uniquement** |
| `poles` | `code` · `nom` · `mission` · `fonction` · `coordinateur` · `adjoint` | Les coordinateurs de pôle (voir « La gouvernance ») |
| `cercles` | `code` · `pole` · `nom` · `mission` · `responsabilites` · `limites` · `slack` | Les coordinateurs de pôle |
| `cercle_membres` | `cercle` · `parent` · `role` | Les coordinateurs de pôle |
| `demandes_cercles` | `horodatage` · `cercle` · `parent` · `statut` · `par` | L'appli ajoute les demandes et les réponses ; rien à y faire à la main |
| `salaries` | `id` (`S001`…) · `prenom` · `nom` · `telephone` · `email` · `actif` ☑ | Les administrateurs : les salariés du périscolaire, qui se connectent par SMS comme les parents |
| `peri_pointages` | `horodatage` · `date` · `creneau` · `type` · `personne_id` · `arrivee` · `depart` · `statut` · `inscrit` · `par` | **L'appli uniquement** : une ligne par saisie, la plus récente gagne |
| `peri_synthese` | `section` · `mois` · `annee_scolaire` · `personne_id` · `nom` · `famille` · `matins` · `soirs_court` · `soirs_long` · `montant_eur` · `hors_inscription` · `anomalies` · `heures` | **Calculé** chaque nuit (facturation par enfant, heures par salarié et par bénévole) |

### L'onglet `parents`

| Colonne | Rôle |
|---|---|
| `id` | Identifiant court et unique : `P001`, `P002`… C'est lui qu'on écrit dans la colonne `parents` de l'onglet `enfants` (ex. `P001 ; P014`) : pas de faute de frappe possible. |
| `nom` | Nom affiché. C'est ce nom qui est écrit dans les missions et qui compte les heures. La liste déroulante des cases `benevole_N` vient de cette colonne. |
| `email` | Adresse du recensement, gardée pour les administrateurs. Elle ne sert pas à se connecter. |
| `telephone` | Le numéro qui reçoit le code de connexion, en E.164 (`+336…`). |
| `actif` | ☑ = peut se connecter. Décocher coupe l'accès dès que la copie du site est à jour (quelques secondes), sans redéployer. |
| `benevole_valide` | ☑ = peut s'inscrire aux missions (habilité par les administrateurs). |

- `id`, `nom`, `telephone`, `actif` et `benevole_valide` servent à l'appli. L'e-mail est gardé dans le classeur pour les administrateurs, comme le reste (famille, infos du recensement) : l'appli ne les montre jamais. `famille` sert au total par famille dans `heures`.
- Un numéro égale un parent. `verifierClasseur` signale un numéro en double.

### Qui voit quoi ?

| Condition | Donne accès à |
|---|---|
| `benevole_valide` coché (parents), ou salarié actif (`salaries`) | La carte 🙋 Missions |
| Son id figure dans la colonne `parents` d'un enfant actif | 🧒 Périscolaire, onglet Inscription |
| `encadrant_peri` coché (parents), salarié actif (`salaries`), numéro/e-mail dans la ligne `admins` de `parametres`, ou inscrit ce jour-là à une mission « Périscolaire » | 🧒 Périscolaire, onglet 📋 Pointage |
| Salarié actif, ou numéro/e-mail dans la ligne `admins` | 🧒 Périscolaire, onglet 📅 Semaine |

Tout le monde voit aussi la carte 🌳 Gouvernance (dès que les onglets des cercles existent) et les cartes Slack et Documents de l'Accueil (liens gérés dans le site, `src/lib/espace-parents/liens.ts`).

### La gouvernance (les cercles)

La rubrique **Gouvernance** de l'Espace parents montre la carte des cercles, regroupés par pôle. Pour chaque pôle : sa mission et sa coordination. Chaque cercle est replié : on voit son nom, sa raison d'être et le nombre de membres. En l'ouvrant : les responsabilités et limites, les membres (référents d'abord), le lien vers son canal Slack et un bouton **Demander à rejoindre**.

- **Mise en place** : lancer `poserGouvernance` une fois. Elle crée les quatre onglets et y inscrit les 3 pôles et les 12 cercles de la carte du 27/10/2026. Relancée, elle ne touche pas aux lignes déjà saisies.
- **`poles`** : `coordinateur` et `adjoint` sont des **ids** de l'onglet `parents` (`P001`). Vide = « à désigner ». `fonction` est la fonction au CA (Secrétaire, Trésorier, Président).
- **`cercles`** : `pole` est le code du pôle. Dans `responsabilites`, une responsabilité par ligne de la cellule (Ctrl+Entrée pour aller à la ligne). `slack` : l'adresse du canal, qui doit commencer par `https://`, sinon le lien n'est pas affiché.
- **`cercle_membres`** : une ligne par personne et par cercle. `parent` est un id (ou un texte libre, affiché tel quel, ex. « l’équipe éducative ») ; `role` vaut `referent` ou `membre` (un autre texte est affiché tel quel). Un cercle sans référent affiche « pas encore désigné·e ».
- **Demander à rejoindre** ajoute une ligne `en_attente` dans `demandes_cercles`, puis le coordinateur du pôle est prévenu par courriel (à son e-mail de l'onglet `parents` ; il peut répondre directement au parent). Le courriel est envoyé par le site de l'école, avec Brevo (modèle « demande de cercle », voir `docs/formulaires-brevo.md` à la racine du dépôt), pas par Apps Script. Sans coordinateur ou sans e-mail, ou tant que le modèle Brevo n'est pas créé, la demande reste dans le classeur et le parent est invité à prévenir le pôle. En mode dev (clé `CLE_SITE_DEV`), aucun courriel ne part.
- **Répondre à une demande** : le courriel contient un lien vers la rubrique Gouvernance. En haut, « Demandes à traiter » montre chaque demande avec **Accepter** et **Refuser**, au coordinateur du pôle, à son adjoint et aux administrateurs (qui répondent pour un pôle sans coordinateur). Accepter ajoute la personne dans `cercle_membres` comme membre ; chaque réponse ajoute une ligne dans `demandes_cercles` (la dernière ligne compte). L'appli ne prévient pas la personne de la réponse. Tant qu'il n'y en a pas, elle voit « Demande envoyée ».
- **Dans le classeur**, à la main : nommer un référent (`role` = `referent`), retirer quelqu'un d'un cercle, ou ajouter une personne qui n'a pas fait de demande (onglet `cercle_membres`).

## Les missions qui se répètent

Pour la surveillance du midi, le ménage régulier… on ne saisit pas chaque date. Une ligne dans **`missions_recurrentes`** suffit :

| type | jours | debut | fin | benevoles_necessaires | du | au |
|---|---|---|---|---|---|---|
| Surveillance du midi | lundi, mardi, jeudi, vendredi | 12:00 | 13:30 | 2 | 04/01/2027 | 02/07/2027 |

Chaque nuit, l'appli ajoute les dates dans `missions`, 6 semaines à l'avance (`missions_recurrentes_semaines` dans `parametres`), en sautant l'onglet `fermetures`. Ensuite, ce sont des missions comme les autres.

- **Annuler un jour** : supprimer sa ligne dans `missions`, elle ne reviendra pas.
- **Changer les horaires ou le nombre de bénévoles** : seules les dates pas encore créées suivent.
- **Fermeture ajoutée après coup** : supprimer à la main les missions déjà créées ces jours-là.
- **Missions déjà saisies à la main** : mettre dans `du` le lendemain de la dernière, pour éviter les doublons si le nom diffère.
- **Périscolaire du soir** : deux lignes, 16:15–17:15 et 17:15–18:15. Pour le midi, ne pas mettre le mot « périscolaire » dans le type.

Pour commencer : lancer `creerMissionsRecurrentes` (crée l'onglet), remplir les lignes, puis relancer la fonction ou attendre la nuit.

## Le pointage du périscolaire

L'onglet **📋 Pointage** (dans 🧒 Périscolaire) sert à l'adulte qui encadre, sur son téléphone :
- les enfants inscrits du créneau (matin ou soir) sont déjà listés : on touche l'enfant à son arrivée, puis « Parent arrivé » à son départ ; un enfant venu sans inscription s'ajoute depuis la liste ;
- les adultes prévus : les salariés de `peri_encadrement`, et les bénévoles inscrits aux missions « Périscolaire » du jour (cases `benevole_N` de `missions`) ; le matin, les salariés actifs sont présents d'office (leurs heures du matin ne sont pas comptées) ; une alerte reste affichée tant qu'il y a moins de `adultes_min_soir` adultes le soir ;
- sans réseau, les saisies attendent sur le téléphone et partent toutes seules au retour du réseau ;
- un salarié peut remplacer un parent un soir : il s'inscrit à la mission « Périscolaire » comme un parent (refusé s'il est déjà au planning `peri_encadrement` sur ce créneau), et ses heures pointées vont dans la section `salarie` de `peri_synthese` ;
- le matin est pointé par les salariés, le soir par tout encadrant ; on corrige jusqu'à minuit, ensuite seuls les administrateurs (ligne `admins`) corrigent les jours passés ;
- l'onglet **📅 Semaine** (salariés et administrateurs) : les effectifs de la semaine (inscrits, plus les enfants pointés sans être inscrits), avec les manques d'adultes.

Facturation (`peri_synthese`, recalculée chaque nuit ou en cochant `recalculer_synthese_peri`) : `tarif_matin` le matin ; le soir, `tarif_soir_court` si le parent arrive au plus tard à `heure_bascule_soir`, `tarif_soir_long` après ; un départ non pointé est signalé et non facturé. **Parent bénévole** : quand un des parents de l'enfant est pointé présent comme encadrant, le créneau est offert (colonne `creneaux_offerts`). Le soir, chaque heure compte à part : s'il encadre une heure et que l'enfant en reste deux, l'autre heure est facturée `tarif_soir_court`. Les heures des bénévoles viennent des missions (pas du pointage, pour ne pas les compter deux fois). Aucun montant n'est affiché dans l'appli.

**Alertes Slack** (facultatif), seulement l'important :
- **inscription de dernier moment** : un enfant est inscrit pour le jour même (`slack_inscription_jour_meme`) ; l'alerte arrive dans le quart d'heure ;
- **il manque des parents** sur un créneau du soir : aucun, ou moins que `benevoles_necessaires` (missions « Périscolaire » ; les salariés du planning ne comptent pas) : la veille à 18 h (`slack_manque_parents_veille`) et le jour même à 8 h (`slack_manque_parents_jour`) ;
- **pointage à compléter** : à 19 h (`slack_oublis_soir`), les départs non pointés et autres oublis du jour, modifiables jusqu'à minuit. Pas de message si tout est complet.

Réglages dans `parametres`, case vide = alerte coupée. Mettre l'adresse d'un webhook entrant Slack dans la propriété du script `SLACK_WEBHOOK_PERI`, lancer `installerPointage` (ajoute les réglages), puis `essayerSlack`.

### L'onglet `heures`

Une ligne par parent actif, calculée automatiquement, comme dans l'ancien « Planning des bénévoles » :
- `heures_missions` : durée des missions de l'année scolaire (depuis le 1er septembre, passées et à venir) où figure le nom. Un nom annoté (« Camille EXEMPLE (16h15-17h15) ») compte pour la durée complète ;
- `heures_periscolaire` : dont missions « Périscolaire », déjà comptées dans `heures_missions` (pour information) ; `total_benevole` = `heures_missions` ;
- `total_benevole`, `total_famille` (somme des parents de la même `famille`), `engagement_famille` (paramètre), `reste_a_faire_famille` (0 au minimum).

`peri_encadrement` est importé avec `IMPORTRANGE` : la première fois, ouvrez l'onglet et cliquez sur **Autoriser l'accès** dans la case A2. Le compte de l'école doit pouvoir lire le classeur de recensement périscolaire.

### Le formulaire de recensement

Il alimente encore l'ancien fichier. Pour le basculer : dans le formulaire, **Réponses → ⋮ → Sélectionner la destination des réponses → Classeur existant** → le nouveau classeur. Ensuite, chaque réponse met à jour la ligne du parent (même « Prénom FAMILLE ») ou ajoute un nouveau parent, `actif` coché et `benevole_valide` **décoché** : les administrateurs valident. Les questions doivent rester dans cet ordre : Famille, Prénom, E-mail, Téléphone, Missions souhaitées, Disponibilités, Compétences, Fréquence, Remarques.

## Ce que fait l'appli

- Elle liste les missions à partir d'aujourd'hui, groupées par jour, avec un filtre par type et un filtre « il manque du monde ».
- **Je m'inscris** écrit le nom dans la première case `benevole_N` libre. **Me retirer** vide la case. Une mission complète accepte encore du **renfort** tant qu'il reste une case libre.
- Une **soirée de périscolaire** est faite de deux lignes dans `missions` (16:15–17:15 et 17:15–18:15), réunies sur une seule carte. **Je m'inscris** vaut pour les deux heures ; **Par créneau** permet de n'en prendre qu'une.
- On ne peut plus s'inscrire ni se retirer **une fois l'heure de début passée** (heure de Paris).
- Le **périscolaire** : une grille par semaine et par enfant (lundi, mardi, jeudi, vendredi × Matin, Soir 1, Soir 2). On touche une case pour inscrire ou désinscrire, jusqu'à **midi le jour même**. Un bouton recopie la semaine sur les suivantes.
- Si quelqu'un trie ou modifie le classeur pendant qu'un parent a la page ouverte, l'appli le détecte, recharge la liste et lui demande de réessayer.

## Connexion : sans compte Google, avec un code reçu par SMS

La page est sur le **site de l'école** : https://www.ecolemontessorinantes.com/espace-parents (à la racine de ce dépôt, voir `docs/espace-parents.md`). Elle ne parle jamais directement à ce script : elle appelle le serveur du site (`/api/espace-parents`, Vercel), qui appelle `doPost` avec une **clé du site** (`CLE_SITE`). Sans cette clé, le script ne répond pas. L'ancienne adresse `/exec` renvoie vers la page du site.

Pour répondre vite, le site garde une **copie** des onglets utiles (Redis) et y fait tourner ce même code : la plupart des appels ne viennent donc plus jusqu'ici. Le script envoie cette copie au site (`exporterEtat`, après chaque modification à la main) et recopie dans le classeur les écritures faites sur le site (`appliquerOperations`). Voir `src/Synchro.ts` et la section « Modèle hybride » de `docs/espace-parents.md` (racine).

Le script reste ouvert à **tout le monde** (`appsscript.json` → `ANYONE_ANONYMOUS`) pour que le site puisse l'appeler, mais rien n'est montré sans connexion :

1. Le parent tape son **numéro de mobile**. S'il est dans `parents` et `actif`, il reçoit un **code à 6 chiffres**, valable 10 minutes, par SMS (Brevo).
2. Il tape le code. Le serveur du site garde alors un **JWT signé** dans un cookie protégé (HttpOnly, posé par le serveur : Safari sur iPhone ne l'efface pas au bout de 7 jours) : l'appareil reste connecté 60 jours, renouvelés à chaque visite.
3. À chaque action, le serveur vérifie le jeton et en déduit **qui** est connecté : on ne peut pas choisir le nom de quelqu'un d'autre.

**Protections :** au plus 3 codes par numéro et par heure, 5 essais par code (ensuite, il faut en redemander un), et la même réponse que le numéro soit connu ou non.

**Propriétés du script** : `SECRET_JETON` (secret de signature, créé tout seul : ne jamais le partager), `EXPEDITEUR_SMS` (nom affiché sur le SMS, 11 lettres ou chiffres, `Petons` par défaut ; le SMS est envoyé par le site avec sa clé Brevo `ESPACE_PARENTS_CLE_BREVO_SMS`, la propriété `CLE_API_BREVO` ne sert plus). `CLE_SITE`, `CLE_SITE_DEV` et `CLE_SYNCHRO_SITE` (créées par `installerSite`) : les clés du site. `CLE_SITE` va dans la variable Vercel `ESPACE_PARENTS_CLE` (Production), `CLE_SYNCHRO_SITE` dans `ESPACE_PARENTS_CLE_SYNCHRO`. `URL_SYNCHRO_SITE` (à poser à la main) : l'adresse où pousser la copie, `https://www.ecolemontessorinantes.com/api/espace-parents/synchro`. `DERNIERE_OP` (tenue par le script) : la dernière écriture du site recopiée ; ne pas y toucher. **Mode dev** : avec `CLE_SITE_DEV` (seulement dans le `.env` local du site), aucun SMS ne part et le code `000000` connecte ; avec `CLE_SITE`, les SMS partent toujours et `000000` est refusé.

## Les fonctions de l'éditeur Apps Script

On choisit la fonction dans la liste en haut de l'éditeur, puis **Exécuter**. Le résultat s'affiche dans le journal d'exécution. Ces fonctions refusent de tourner depuis la page web.

| Fonction | Quand |
|---|---|
| `verifierClasseur` | Après chaque gros changement : liste les incohérences (id en double, numéro manquant ou incomplet, numéro partagé, enfant rattaché à un parent inconnu ou inactif, nom inscrit sur une mission qui n'est pas dans `parents`, pôle sans coordinateur ou sans e-mail, cercle d'un pôle inconnu, membre inconnu…). Ne modifie rien. |
| `poserGouvernance` | Une fois : crée les onglets des cercles et y inscrit la carte du 27/10/2026. Relançable sans risque. |
| `scinderMissionsPeriscolaire` | Coupe chaque soirée de périscolaire encore sur une ligne (16:15–18:15) en deux lignes. Un nom va sur les deux, sauf s'il est annoté « (16h15-17h15) » ou « (17h15-18h15) ». Relançable. |
| `deconnecterTout` | En cas de problème : tous les appareils devront redemander un code. |
| `creerMissionsRecurrentes` | La première fois : crée l'onglet `missions_recurrentes`. Ensuite : crée tout de suite les missions qui se répètent (sinon chaque nuit). Relançable. |
| `installerSite` | Une fois : crée les clés `CLE_SITE`, `CLE_SITE_DEV` et `CLE_SYNCHRO_SITE` qui relient le script et le site de l'école (à copier dans Vercel et dans le `.env` local du site). Relançable : une clé existante n'est jamais changée. |
| `synchroniserSite` | Envoie tout de suite la copie du classeur au site (après une correction, ou pour vérifier la liaison) : doit répondre « Instantané envoyé au site. ». |
| `installerDeclencheurs` | Remet en place les automatismes du classeur (envoi de la copie au site après une modification à la main, formulaire de recensement, missions passées masquées à l'ouverture). À lancer une fois après une mise à jour qui en ajoute un. |
| `creerClasseurProd`, `migrerDonnees`, `terminerMigration` | Une seule fois, pour passer au classeur de prod (ci-dessous). |
| `installerPointage` | Une fois, pour le pointage du périscolaire : crée `salaries`, `peri_pointages`, `peri_synthese`, la colonne `encadrant_peri`, les réglages, et réinstalle les déclencheurs. Relançable. |
| `recalculerSynthesePeri` | Recalcule `peri_synthese` tout de suite (sinon chaque nuit). |
| `essayerSlack` | Envoie dans le canal Slack un exemple d'inscription de dernier moment et, s'il y a lieu, l'alerte « il manque des parents » du prochain jour de périscolaire. |

Les autres fonctions de la liste (`chargerTout`, `inscrire`, `getPeri`…) sont appelées par le site, via `doPost` : il ne sert à rien de les lancer à la main.

## Passer au classeur de prod

À faire **avec le compte Google de l'association** : le classeur créé lui appartiendra.

1. **Créer le classeur** : lancer `creerClasseurProd`. Le journal donne son adresse. Il est privé et son ID est noté dans la propriété `CLASSEUR_ID`.
2. **Indiquer les anciens fichiers** dans **Propriétés du script** :
   - `ANCIEN_CLASSEUR_ID` : l'ID du « Planning des bénévoles » actuel (la partie de l'URL entre `/d/` et `/edit`). On y prend les missions de l'année scolaire et les bénévoles ;
   - `SHEET_ID` : le classeur du pilote, déjà en place. On y prend `app_parents`, `app_enfants`, les créneaux, les fermetures et les inscriptions à venir.
3. **Copier les données** : lancer `migrerDonnees`. Elle **remplace** le contenu du nouveau classeur à chaque lancement : on peut la relancer autant qu'on veut, et il faut la relancer juste avant la mise en ligne pour avoir les dernières missions. Elle reprend : tous les bénévoles de `Bénévoles` avec leurs infos du recensement (nouvel id, `actif` et `benevole_valide` cochés), les missions de l'année scolaire, les réglages de `Paramètres` et les durées des créneaux de `Périscolaire`. Le bilan liste les points à vérifier.
4. **Tester** : **Déployer → Tester les déploiements** ouvre la nouvelle version sur le nouveau classeur, sans toucher à l'appli publique.
5. **Mettre en ligne** :
   - relancer `migrerDonnees`, puis `terminerMigration` (elle bloque `migrerDonnees` pour ne jamais écraser les vraies données) ;
   - déployer la nouvelle version : `npm run deploy -- "description"`, ou **Déployer → Gérer les déploiements → ✏️ → Nouvelle version** ;
   - supprimer les propriétés `SHEET_ID`, `ANCIEN_CLASSEUR_ID` et `CODE_ECOLE` si elle existe encore.

Ce qui n'est **pas** repris de l'ancien classeur : le formulaire « Saisie Mission » (on ajoute les missions directement dans l'onglet `missions`), la synchronisation Google Agenda et les statuts 🟢🟠🔴. Le formulaire de recensement, lui, se rebranche (voir plus haut).

## Missions passées masquées

À chaque ouverture du classeur, un filtre sur l'onglet `missions` masque les missions dont la date est passée (les lignes sans date restent visibles pour en saisir de nouvelles). Pour les revoir : **Données → Retirer le filtre**, ou modifier le filtre de la colonne `date`. Le filtre revient à la prochaine ouverture.

## Mises à jour faites à la main

Pour aller vite, le site de l'école garde une **copie** du classeur et répond depuis elle. **Dès qu'on modifie le classeur à la main, la copie est renvoyée au site automatiquement**, en quelques secondes (déclencheur installé par `creerClasseurProd` ; `synchroniserSite` le fait tout de suite). Sinon, le site la redemande toutes les 15 minutes.

Une mission ajoutée ou une inscription faite directement dans le fichier apparaît dans la page à la prochaine ouverture, au retour sur la page (au plus une fois toutes les 30 secondes), et toutes les 2 minutes tant que la page est affichée.

## Développer

Il faut **Node.js 20 ou plus récent**.

```sh
npm install
npx clasp login                      # avec le compte Google de l'association
cp .clasp.json.example .clasp.json   # puis y mettre l'ID du script et l'ID du déploiement
npm run typecheck                    # vérifie le TypeScript
npm test                             # compile et lance les essais automatiques (faux classeur, aucune donnée réelle)
npm run banc                         # faux Apps Script sur http://localhost:8787/exec (faux classeur), pour le site en local
npm run push                         # compile et envoie le code (sans toucher à l'appli publique)
npm run deploy -- "v0.30 ce qui a changé"   # envoie et met à jour l'appli publique, même URL
```

Active l'API Apps Script sur https://script.google.com/home/usersettings. L'ID du déploiement s'obtient avec `npx clasp list-deployments` (celui qui n'est **pas** `@HEAD`). Sans lui, `npm run deploy` s'arrête sans rien publier, pour ne jamais créer une nouvelle URL par erreur.

Première publication, dans l'éditeur : **Déployer → Nouveau déploiement → Application Web**, **Exécuter en tant que : Moi** (le compte de l'association), **Qui a accès : Tout le monde**. Google demande d'autoriser l'accès aux feuilles de calcul, et les requêtes vers l'extérieur (envoi des SMS). Après une mise à jour qui ajoute une autorisation, lancer une fonction dans l'éditeur (par exemple `verifierClasseur`) avec le compte qui publie, pour l'accepter : sinon l'appli publiée s'arrête sur une erreur d'autorisation. Le message « Google n'a pas validé cette application » ne s'affiche qu'à la personne qui publie : **Paramètres avancés → Accéder à Espace parents → Autoriser**.

| Fichier | Contenu |
|---|---|
| `src/Classeur.ts` | Les onglets et leurs colonnes, la lecture par en-tête, le verrou, les dates |
| `src/Code.ts` | `doPost` (appels du site), `doGet` (renvoie vers le site), `chargerTout`, les missions (`inscrire`, `desinscrire`) |
| `src/Recurrentes.ts` | Missions qui se répètent : création des dates dans `missions` |
| `src/Connexion.ts` | Code par SMS (Brevo), JWT signé, identification à chaque appel |
| `src/Parents.ts` | Lecture de l'onglet `parents` |
| `src/Peri.ts` | Périscolaire des enfants (`getPeri`, `changerPresence`, `copierSemaine`) |
| `src/Outils.ts` | Fonctions des administrateurs : `verifierClasseur`, `scinderMissionsPeriscolaire`, `deconnecterTout` |
| `src/Pointage.ts` | Pointage du périscolaire, vue de la semaine, synthèse et facturation, `installerPointage` |
| `src/Slack.ts` | Alertes Slack du périscolaire |
| `src/Gouvernance.ts` | Les cercles par pôle, `demanderCercle`, `poserGouvernance` et la carte du 27/10/2026 |
| `src/Migration.ts` | Passage au classeur de prod ; pourra être supprimé ensuite |
| `tests/` | Banc d'essai (`banc.mjs` : le code compilé sur un faux classeur en mémoire, servi comme un faux `/exec` pour le site) et essais automatiques (`essais.mjs`) |

Les fonctions dont le nom finit par `_` sont privées : la page ne peut pas les appeler. Les écritures passent par `LockService` : deux parents ne peuvent pas prendre la même case en même temps. Pour suivre les erreurs : **Exécutions** dans l'éditeur.

### Contribuer : toujours par une pull request

On ne pousse jamais directement sur `main` : chaque changement passe par une branche et une pull request, sans validation obligatoire. Le but est de garder un historique lisible.

```sh
git switch -c ma-branche
git push -u origin ma-branche
gh pr create            # ou depuis github.com
```

- `npm install` installe un hook git (`outils/hooks/pre-push`) qui refuse un push direct sur `main`.
- Sur GitHub, seul le **squash merge** est permis : une pull request devient un seul commit sur `main`, avec son titre. La branche est supprimée après le merge.
- C'est un garde-fou, pas un verrou : le dépôt est privé sur un compte gratuit, et GitHub n'y permet pas de vraie protection de branche.

## Pistes pour la suite

- Afficher à chaque parent ses heures (déjà dans l'onglet `heures`).
- Un rappel par e-mail la veille d'une mission (`MailApp` et un déclencheur horaire).
- Saisir les missions depuis l'appli, à la place de l'ancien formulaire.
