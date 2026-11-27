# Espace parents · Les Petons — Web App Google Apps Script

Une page web toute simple, ouverte depuis le site de l'école ou le QR code de la porte. Chaque parent choisit son nom, voit les **missions à venir** (périscolaire, ménage, entretien…) et **s'inscrit ou se retire en un clic**.

**Le classeur « Planning des bénévoles » reste la source de vérité.** L'appli écrit le nom du parent dans une case « Bénévole 1 à 4 » de l'onglet `Missions`, exactement comme on le ferait à la main. Statuts, heures, calendrier et agenda continuent de se calculer comme avant. Si l'appli s'arrête, on continue dans le classeur, rien n'est perdu.

---

## Ce que fait l'appli

- Elle liste les lignes de `Missions` à partir d'aujourd'hui, groupées par jour, avec un filtre par type et un filtre « il manque du monde ».
- Chaque parent se connecte avec son e-mail. Il est reconnu grâce à l'onglet `app_parents` : son nom, ses droits, ses enfants.
- **Je m'inscris** écrit le nom dans la première case Bénévole libre. **Me retirer** vide la case.
- Une mission complète accepte encore du **renfort** tant qu'il reste une case libre.
- On ne peut plus s'inscrire ni se retirer **une fois l'heure de début passée** (heure de Paris).
- Chaque action est tracée dans l'onglet `app_journal`, créé automatiquement au premier usage.
- Les colonnes sont retrouvées **par leur en-tête** (ligne 5) : on peut en ajouter ou en déplacer sans casser l'appli. Il ne faut pas renommer « Date », « Type », « Mission », « Début », « Fin », « Bénévoles nécessaires », « Bénévole 1 à 4 ». Ces noms sont réglables en haut de `src/Code.ts`.
- Si quelqu'un trie ou modifie le classeur pendant qu'un parent a la page ouverte, l'appli le détecte, recharge la liste et lui demande de réessayer.

## 1. Installer l'outillage (une seule fois)

Il faut **Node.js 20 ou plus récent**.

```sh
npm install
npx clasp login     # se connecter avec le compte Google de l'association
```

Active ensuite l'API Apps Script sur https://script.google.com/home/usersettings (« Google Apps Script API » sur **On**).

## 2. Créer le projet Apps Script

> ⚠️ **Ne pas passer par Extensions → Apps Script du classeur.** Le classeur a déjà son propre script (menu « Bénévolat », formulaires, agenda). `clasp push` remplacerait tout son code. L'appli vit donc dans un **projet séparé**, qui ouvre le classeur par son ID.

1. Sur https://script.google.com, avec le compte de l'association : **Nouveau projet**, nommé « Espace parents ».
2. **⚙️ Paramètres du projet** : copie l'**ID du script**.
3. Toujours dans les paramètres, en bas : **Propriétés du script** → ajouter `SHEET_ID` avec l'ID du classeur (la partie de l'URL entre `/d/` et `/edit`) (le secret de connexion, `SECRET_JETON`, se crée tout seul).
4. En local :

```sh
cp .clasp.json.example .clasp.json   # puis ouvre .clasp.json et remplace le texte par l'ID du script
npm run push                         # compile et envoie le code
```

Pour une **démo**, mets dans `SHEET_ID` l'ID d'une **copie** du classeur : les essais n'écriront pas dans le vrai planning.

## 3. Publier la Web App

La première fois, dans l'éditeur Apps Script : **Déployer → Nouveau déploiement → Type : Application Web**.

- **Exécuter en tant que : Moi**, c'est-à-dire le compte de l'association, qui doit pouvoir **modifier** le classeur. Les parents, eux, n'ont pas besoin d'accéder au classeur.
- **Qui a accès** : voir le choix plus bas.

Google demande d'autoriser l'accès aux feuilles de calcul et l'envoi d'e-mails (pour les codes de connexion) : c'est normal. Copie ensuite l'URL `…/exec`. C'est elle qu'il faut mettre derrière le bouton « Espace parents » du site et dans le QR code.

Pour les mises à jour, il faut garder la même URL. Une seule fois, note l'ID du déploiement dans `.clasp.json` :

```sh
npx clasp list-deployments   # l'ID utile est celui qui n'est PAS marqué @HEAD
```

puis ajoute dans `.clasp.json` la ligne `"deploymentId": "<ID_DEPLOIEMENT>"` (voir `.clasp.json.example`). Ensuite, à chaque mise à jour :

```sh
npm run deploy -- "v0.26 ce qui a changé"   # compile, envoie, puis met à jour ce même déploiement
```

Sans `deploymentId`, `npm run deploy` s'arrête sans rien publier, pour ne jamais créer une nouvelle URL par erreur.

### Accès : sans compte Google, avec un code reçu par e-mail

La page est ouverte à **tout le monde** (`appsscript.json` → `webapp.access` : `ANYONE_ANONYMOUS`), pour que les parents sans compte Google puissent s'en servir. Au déploiement, choisis donc **Qui a accès : Tout le monde**.

Rien n'est montré sans **connexion** :

1. Le parent tape son **adresse e-mail**. Si elle est connue, il reçoit un **code à 6 chiffres**, valable 10 minutes, envoyé par le compte de l'association.
2. Il tape le code. Le téléphone garde alors un **jeton signé** : il reste connecté 60 jours, renouvelés à chaque visite.
3. À chaque action, le serveur vérifie le jeton et en déduit **qui** est connecté : on ne peut plus choisir le nom de quelqu'un d'autre.

**Qui peut se connecter ? L'onglet `app_parents`**, une ligne par parent :

| Colonne | Rôle |
|---|---|
| `id` | Identifiant court et unique : `P001`, `P002`… C'est lui qu'on écrit dans `app_enfants`. |
| `nom` | Nom affiché. Pour un bénévole, **exactement** le « Nom affiché » de l'onglet `Bénévoles`, car c'est ce nom qui est écrit dans les cases de `Missions` et qui compte les heures. |
| `email` | L'adresse qui reçoit le code de connexion. |
| `actif` | ☑ = peut se connecter. Décocher coupe l'accès en 10 minutes au plus, sans redéployer. |
| `benevole_valide` | ☑ = peut s'inscrire aux missions (habilité par le bureau). |

- On peut ajouter d'autres colonnes (téléphone, remarques…) : l'appli les ignore.
- Une même adresse peut servir à **deux parents** (un couple) : la page demande alors « Qui êtes-vous ? » parmi ces deux noms seulement.
- Pour **déconnecter tous les téléphones** (secret divulgué, par exemple) : fonction `deconnecterTout` dans l'éditeur.

**Mise en place**, dans l'éditeur Apps Script, fichier **Installation** ou **Parents** :

1. `installerConnexion` : crée l'onglet `app_parents` (avec les cases à cocher) et le secret de signature.
2. `importerParents` : ajoute chaque bénévole de l'onglet `Bénévoles` avec un nouvel id et son e-mail du recensement, `actif` et `benevole_valide` cochés. Elle remplace aussi les noms de parents déjà écrits dans `app_enfants` par leurs ids. Relancer n'ajoute que les nouveaux bénévoles.
3. Compléter à la main : les parents qui ne sont pas bénévoles, les cases `benevole_valide` à décocher.
4. `verifierParents` : liste les incohérences (id en double, e-mail manquant, enfant rattaché à un id inconnu ou inactif, bénévole validé dont le nom n'est pas dans `Bénévoles`). À relancer après chaque gros changement.

**Protections :** au plus 3 codes par adresse et par heure, 5 essais par code, et la même réponse que l'adresse soit connue ou non (on ne peut pas tester qui est à l'école). Le secret de signature est dans **Propriétés du script** → `SECRET_JETON` : ne jamais le partager. L'appli n'affiche **ni e-mail ni téléphone**, et chaque action est horodatée dans `app_journal`.

Quota d'e-mails de Google : environ 100 par jour avec un compte Gmail, 1 500 avec Google Workspace. Comme chacun ne se reconnecte que tous les 60 jours au plus, c'est largement suffisant.

### Le message « Google n'a pas validé cette application »

Il ne s'affiche **qu'à la personne qui publie**, une fois, quand elle autorise le script : **Paramètres avancés → Accéder à Espace parents → Autoriser**. Les parents ne le voient jamais, car la page tourne avec le compte de celle ou celui qui l'a publiée.

## Le périscolaire des enfants

Un parent qui a des enfants rattachés voit un onglet **🧒 Périscolaire** : une grille par semaine et par enfant (lundi, mardi, jeudi, vendredi × Matin, Soir 1, Soir 2). Il touche une case pour inscrire ou désinscrire, jusqu'à **midi le jour même**. Un bouton recopie la semaine sur les suivantes.

### Qui voit quoi ?

Une fois connecté, chacun a des accès selon `app_parents` et `app_enfants` :

| Condition | Donne accès à |
|---|---|
| `benevole_valide` coché dans `app_parents` | 🙋 Missions |
| Son id figure dans la colonne `parents` d'un enfant actif de `app_enfants` | 🧒 Périscolaire |

Un parent qui remplit les deux conditions voit les deux onglets. Un parent non bénévole ne voit que le périscolaire, un bénévole sans enfant ne voit que les missions.

### Mettre en place (une seule fois)

1. Dans **Propriétés du script**, vérifier que `SHEET_ID` est bien l'ID du classeur visé.
2. Dans l'éditeur Apps Script, fichier **Installation**, choisir la fonction puis **Exécuter** :
   - `installerPeriscolaire` pour le **vrai** classeur : crée les onglets vides et les 3 créneaux ;
   - `installerDemoPeriscolaire` pour un classeur **de test** : ajoute des enfants fictifs, rattachés aux premiers parents de `app_parents` (lancer `importerParents` avant), et un parent fictif non bénévole `P900`.
   Ces fonctions ne créent que les onglets absents et refusent de tourner depuis la page web.
3. Remplir `app_enfants` : un enfant par ligne, et dans `parents` le ou les **ids** de `app_parents`, séparés par « ; » (ex. `P001 ; P014`). Puis lancer `verifierParents`.
4. Remplir `app_fermetures` : une ligne par période de vacances ou de fermeture (`debut`, `fin`, `motif`).

| Onglet | Qui le remplit |
|---|---|
| `app_enfants` | Le bureau |
| `app_peri_creneaux` | Le bureau (horaires et jours modifiables) |
| `app_peri_inscriptions` | **L'appli uniquement** : une ligne par changement, la dernière ligne compte |
| `app_fermetures` | Le bureau |

### Mises à jour et cache

Pour aller vite, la page garde en mémoire les bénévoles, les enfants, les créneaux et les fermetures. **Dès qu'on modifie l'un de ces onglets à la main, cette mémoire est vidée automatiquement** et la page voit le changement au chargement suivant. Les missions et les inscriptions ne sont jamais mises en mémoire : elles sont toujours lues en direct.

Ce vidage automatique s'active **une seule fois** depuis l'éditeur Apps Script : fichier **Installation**, fonction **`activerViderCacheAuto`**, puis **Exécuter**. Relancez-la si vous changez `SHEET_ID`. Sans elle, la mémoire se vide quand même toute seule au bout de 10 minutes, ou avec **`viderCache`**.

| Onglet modifié | Effet |
|---|---|
| `Bénévoles`, `Calcul`, réponses au formulaire | La liste des noms de bénévoles est relue |
| `app_parents` | Les parents, leurs e-mails et leurs droits sont relus |
| `app_enfants` | Les enfants et la liste des parents sont relus |
| `app_peri_creneaux`, `app_fermetures` | Les créneaux ou les fermetures sont relus |
| Ligne ou colonne ajoutée ou supprimée, onglet renommé | Tout est relu |

**Missions et inscriptions** (`Missions`, `app_peri_inscriptions`) ne sont jamais mises en mémoire côté serveur. Une mission ajoutée ou une inscription faite directement dans le fichier apparaît :
- à la prochaine ouverture de la page ;
- quand on revient sur la page laissée ouverte (téléphone en veille, autre appli…), au plus une fois toutes les 30 secondes ;
- et toutes les 2 minutes tant que la page est affichée.

## 4. Développer

```sh
npm run typecheck   # vérifie le TypeScript
npm run push        # compile et envoie
```

- `src/Code.ts` contient le code serveur. Les fonctions sans `_` final (`chargerTout`, `getMissions`, `inscrire`, `desinscrire`…) sont appelables depuis la page : elles prennent toutes le **jeton de connexion** puis le nom choisi en premiers arguments, et vérifient que ce nom est bien lié à l'adresse du jeton. Les autres sont privées.
- `src/Connexion.ts` contient la connexion : code par e-mail, jeton signé.
- `src/Parents.ts` lit l'onglet `app_parents` et contient `importerParents` et `verifierParents`.
- `src/index.html` contient la page, avec son style et son script.
- Les écritures passent par `LockService` : deux parents ne peuvent pas prendre la même case en même temps.

Pour suivre les erreurs : dans l'éditeur Apps Script, ouvre **Exécutions**.

## 5. Pistes pour la suite

- Intégrer la page dans le site de l'école : adresse courte pour le QR code, et en général plus de bandeau « créée par un utilisateur de Google Apps Script ».
- Un rappel par e-mail la veille d'une mission (`MailApp` et un déclencheur horaire). Le classeur sait déjà inviter les bénévoles dans un Google Agenda.
- Afficher ses heures et son reste à faire (colonnes déjà calculées dans `Bénévoles`).
