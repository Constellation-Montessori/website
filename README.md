# Espace parents · Les Petons — Web App Google Apps Script

Une page web toute simple, ouverte depuis le site de l'école ou un QR code. Les familles y choisissent leur nom, puis s'inscrivent ou se retirent des **permanences périscolaires** et des **créneaux de ménage**.

**Le Google Sheets de l'association reste la source de vérité.** Si l'appli s'arrête, toutes les données restent dans le fichier, lisibles par tout le monde.

---

## 1. Préparer le Google Sheets

Le Sheets doit appartenir à un **compte Google de l'association**, pas au compte personnel d'un parent.

Ajoute trois onglets avec exactement ces noms. La ligne 1 contient les en-têtes. Les fichiers d'exemple sont dans `exemples/`.

| Onglet | Colonnes | Qui le remplit |
|---|---|---|
| `app_familles` | `nom` · `actif` (TRUE/FALSE) | Les responsables |
| `app_creneaux` | `id` · `type` (`periscolaire` ou `menage`) · `date` · `debut` · `fin` · `capacite` · `libelle` · `ouvert` (TRUE/FALSE, vide = ouvert) | Les responsables |
| `app_inscriptions` | `horodatage` · `creneau_id` · `famille` · `statut` (`active` / `annulee`) · `maj` | **L'appli uniquement** |

Quelques règles à respecter :

- **Chaque `id` doit être unique**, par exemple `P-2027-01-05` ou `M-2027-01-09-a`.
- Pour fermer un créneau, mets `ouvert` à `FALSE`. Il reste visible, mais plus personne ne peut s'y inscrire ou s'en retirer.
- Les inscriptions ne sont **jamais supprimées** : une désinscription passe le `statut` à `annulee`. On garde ainsi l'historique, utile pour compter les heures.
- **Protège les trois onglets** (Données → Protéger les feuilles et les plages). Pour les vues destinées aux humains (planning du mois, heures par famille…), crée d'autres onglets avec des formules `QUERY` ou `FILTER`.
- **Le partage** se fait avec les e-mails des familles concernées uniquement, sans « toute personne disposant du lien ».

## 2. Installer l'outillage (une seule fois)

Il faut **Node.js 20 ou plus récent**.

```sh
npm install
npx clasp login                       # ouvre le navigateur : se connecter avec le compte de l'association
```

Ensuite, active l'API Apps Script sur https://script.google.com/home/usersettings (« Google Apps Script API » sur **On**).

## 3. Relier le projet au Sheets

1. Dans le Sheets, va dans **Extensions → Apps Script**. Un projet rattaché au fichier se crée.
2. Dans ce projet, ouvre **⚙️ Paramètres du projet** et copie l'**ID du script**.
3. Copie `.clasp.json.example` en `.clasp.json` et colle l'ID dedans.

```sh
cp .clasp.json.example .clasp.json   # puis colle l'ID du script
npm run push                         # compile le TypeScript et envoie le code
```

## 4. Publier la Web App

La première fois, passe par l'éditeur Apps Script : **Déployer → Nouveau déploiement → Type : Application Web**.

- **Exécuter en tant que : Moi** (le compte de l'association). Les parents n'ont pas besoin d'accéder au Sheets.
- **Qui a accès** : voir le choix plus bas.

Copie l'URL `…/exec`. C'est elle qu'il faut mettre derrière le bouton « Espace parents » du site et dans le QR code.

Pour les mises à jour suivantes :

```sh
npx clasp deployments                          # récupère l'ID du déploiement existant
npm run build && npx clasp push && npx clasp deploy -i <ID_DEPLOIEMENT>   # garde la même URL
```

`npm run deploy` crée un **nouveau** déploiement, donc une nouvelle URL. Il ne sert que pour tester.

### Choix à faire : qui a accès ?

| Option (`appsscript.json` → `webapp.access`) | Pour | Contre |
|---|---|---|
| `ANYONE` (réglage actuel) : il faut être connecté à un compte Google | Filtre les passants qui scannent le QR code | Les familles sans compte Google ne peuvent pas s'inscrire |
| `ANYONE_ANONYMOUS` : aucun compte demandé | Aucune friction | N'importe qui ayant le lien voit les noms des familles inscrites |

Dans les deux cas, l'appli **ne sait pas qui est réellement connecté** : chaque famille choisit son nom dans la liste. Le choix est mémorisé sur le téléphone. C'est un fonctionnement basé sur la confiance, comme le tableur actuel, et chaque action est horodatée dans `app_inscriptions`.

## 5. Développer

```sh
npm run typecheck   # vérifie le TypeScript
npm run push        # compile et envoie
```

- `src/Code.ts` contient le code serveur. Les fonctions sans `_` final sont appelables depuis la page.
- `src/index.html` contient la page, avec son style et son script.
- Les écritures passent par `LockService` : deux familles ne peuvent pas prendre la dernière place en même temps.
- On ne peut plus s'inscrire ni se retirer **une fois l'heure de début passée**, heure de Paris. Le contrôle est fait côté serveur.
- Pour ajouter un type de créneau, ajoute une entrée dans `TYPES` (`src/Code.ts`) et utilise la même clé dans la colonne `type`.

Pour suivre les erreurs : dans l'éditeur Apps Script, ouvre **Exécutions**.

## 6. Pistes pour la suite

- **Inscription des enfants au périscolaire** : à concevoir à partir du fichier actuel (liste des enfants, jours, forfait ?).
- Un menu dans le Sheets pour **générer automatiquement les créneaux** d'un trimestre (lundi, mardi, jeudi, vendredi hors vacances).
- Un rappel par e-mail la veille d'une permanence (`MailApp` + déclencheur horaire).
- Un onglet « heures par famille » calculé par formule.
