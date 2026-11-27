# Contexte projet — Espace parents · Les Petons dans l'Herbe

> Ce récapitulatif sert de contexte pour Claude Code. Le placer à la racine du dépôt `megane-lepalud/app_petonsdanslherbe` sous le nom `CLAUDE.md`.

## L'école et le besoin

- **Les Petons dans l'Herbe** est une école Montessori associative à Nantes. Son site est https://www.ecolemontessorinantes.com.
- L'association fonctionne en **cercles** (groupes de parents avec une mission), **pôles**, **conseil** et **assemblée**, sur le principe de subsidiarité.
- **Le besoin urgent** : un hub simple, accessible par un **gros QR code sur la porte de l'école**, qui permet en un ou deux clics de :
  1. inscrire son enfant au périscolaire ;
  2. voir le planning des missions à venir (permanences des parents au périscolaire, ménage) ;
  3. s'inscrire à ces missions.
- **Aujourd'hui**, tout est géré dans un **Google Sheets** : présences des parents au périscolaire et missions de ménage. Il est difficile à utiliser sur téléphone.

## Les projets en présence

### 1. « Espace parents » sur le site web (proposé par une parente)

- Une page de connexion (e-mail et mot de passe) qui n'est pas encore activée.
- Un hub avec quatre cartes :
  - **Slack de l'école** ;
  - **Association & documents** (gouvernance, statuts, règlement, carte des cercles, chartes, via PDF et liens Google Drive) ;
  - **Périscolaire** — « Bientôt disponible » ;
  - **Ménage** — « Bientôt disponible ».
- Le design est soigné : couleurs bleu-vert foncé, orange et crème, polices Kalam et Nunito.
- **Limites** : les trois actions demandées sont justement les parties pas encore faites, et la connexion freine l'usage via QR code. Les documents sont aujourd'hui publics et devraient être protégés.

### 2. L'appli `pauchevalier/appli-petons`, dépôt privé de Pauline

- **Stack** : React, TypeScript, Vite, Supabase (Auth et PostgreSQL avec RLS), spécifications OpenSpec. Le code est très documenté et testé, et visiblement écrit avec des agents de code IA. Il compte une seule contributrice, avec environ 30 commits en novembre 2026.
- **Périmètre** : uniquement les **permanences des parents bénévoles au périscolaire du soir**.
  - Lundi, mardi, jeudi et vendredi, de 16 h 15 à 18 h 15, avec 2 parents par soirée.
  - Inscription ou désinscription possible strictement avant 16 h 15, heure de Paris.
  - Les parents doivent être habilités par le président ou le vice-président.
  - Les heures sont comptées après la soirée.
- **Hors périmètre** : l'inscription des enfants et le ménage.
- **État** : la création de compte, la connexion et le générateur de calendrier (vacances zone B, jours fériés, trimestres) sont faits. Le planning hebdomadaire n'est qu'un prototype avec des données fictives. **La réservation, l'enregistrement du planning et l'administration ne sont pas faits.**
- **Limites** : le projet est très ambitieux pour une association, la fonction clé manque encore, et tout dépend d'une seule personne, ce qui le rend difficile à reprendre.

## Décision et orientation (portées par Mégane)

- **Point d'entrée** : le lien « Espace parents » sur le site, qui redirige vers les outils. La connexion n'est demandée que selon la destination : un outil demande sa propre connexion ; les documents de l'association restent **à protéger**, le mécanisme est à définir.
- **Pour le besoin urgent** (périscolaire enfants et parents, ménage) : une **Web App Google Apps Script** posée au-dessus du Google Sheets existant.
  - **Pérennité** : si l'appli tombe, le fichier reste là et tout le monde sait s'en servir.
  - Le Sheets passe en **partage restreint aux e-mails des familles**, sans « toute personne disposant du lien ».
  - Il doit appartenir à un **compte Google de l'association**, pas à un compte personnel.
- L'appli Petons de Pauline reste une **cible possible à long terme**, si les besoins dépassent ce que le tableur sait faire. Un message de retour bienveillant a été préparé pour l'équipe.

## Ce dépôt : `app_petonsdanslherbe` (v0.3)

**Stack** : TypeScript compilé avec `tsc` (`module: none`, pour obtenir des fonctions globales comme le veut Apps Script), puis envoyé avec `@google/clasp` 3.4.1 et `@types/google-apps-script`. TypeScript est figé en 5.9.3.

```
src/Code.ts         # serveur : doGet, chargerTout, missions (inscrire, desinscrire), cache, verrou
                    # propriétés de script : SHEET_ID
src/Connexion.ts    # connexion : code par e-mail (demanderCodeConnexion, validerCodeConnexion), jeton signé HMAC, identifier_
src/Parents.ts      # onglet app_parents (lireParents_, parentsDeLEmail_), importerParents, verifierParents (éditeur)
                    # propriétés de script : SECRET_JETON (créé tout seul), GENERATION_JETONS
src/Peri.ts         # périscolaire enfants : getPeri, changerPresence, copierSemaine
src/Installation.ts # à lancer depuis l'éditeur : installerPeriscolaire (prod), installerDemoPeriscolaire (test), installerConnexion, deconnecterTout (+ importerParents, verifierParents dans Parents.ts), activerViderCacheAuto, viderCache
src/index.html      # page mobile (HTML/CSS/JS inline, google.script.run)
appsscript.json     # Europe/Paris, V8, scopes spreadsheets + userinfo.email + script.scriptapp + script.send_mail, webapp USER_DEPLOYING / ANYONE_ANONYMOUS
.clasp.json.example # scriptId + rootDir: dist (.clasp.json est ignoré par git)
apercu/             # aperçu local avec données fictives (ignoré par git)
```

**Scripts** : `npm run typecheck` · `npm run build` · `npm run push` · `npm run deploy -- "description"`. `deploy` (`outils/deployer.js`) met à jour **le déploiement existant** dont l'ID est dans `.clasp.json` (`deploymentId`), pour garder la même URL `/exec` ; sans cet ID il refuse de déployer.

### Le classeur existant : « Planning des bénévoles »

L'appli se branche **directement** sur le classeur que les parents utilisent déjà. Pas d'onglets `app_*` de données, pas de migration.

- **`Missions`** : en-têtes en **ligne 5**, une ligne par mission datée. Colonnes utiles : `Date` (format `ddd dd/mm/yyyy`), `Type` (Périscolaire, Ménage, Entretien, Tâches administratives…), `Mission`, `Début`, `Fin`, `Lieu`, `Bénévoles nécessaires`, `Bénévole 1` à `Bénévole 4` (cases jaunes, liste déroulante sur `Bénévoles!D6:D`), `Remarques`. Le reste (statut 🟢🟠🔴, inscrits, durée, calendrier, échéance) est calculé par formules. L'onglet est protégé sauf les cases Bénévole et Remarques. Les lignes ne sont **pas triées** (ajoutées via un Google Form « Saisie Mission »).
- **`Bénévoles`** : en-têtes en ligne 5, alimenté par le formulaire de recensement. Contient e-mails et téléphones : **ne jamais les exposer dans l'appli**. Colonne utilisée : `Nom affiché` (vérifie qu'un bénévole validé peut écrire son nom dans `Missions`). Ses e-mails ne servent qu'à `importerParents`.
- **`Périscolaire`** : semaine type de l'encadrement régulier (matin, soir 1, soir 2), liée à un autre classeur de recensement périscolaire. Hors périmètre de l'appli pour l'instant.
- Le classeur a **son propre script lié** (menu « Bénévolat », création de formulaires, synchro Google Agenda, protections). **Ne jamais faire `clasp push` dans ce script lié** : l'appli est un projet Apps Script **autonome** qui ouvre le classeur via la propriété de script `SHEET_ID`.
- Seul ajout de l'appli : l'onglet `app_journal` (horodatage, action, bénévole, mission), créé au premier usage.

### Règles implémentées

- Les colonnes sont retrouvées **par leur en-tête**, pas par leur position.
- **Tout est lu via `getDisplayValues()`** : sinon Sheets renvoie les heures comme des dates de 1899, décalées de quelques minutes par le fuseau de Paris de l'époque.
- Chaque mission a une clé `ligne|date|début|intitulé`. Avant d'écrire, sous `LockService.getScriptLock()`, le serveur relit la ligne et vérifie que la clé correspond toujours (sinon : « le planning a été modifié »).
- Inscription : première case Bénévole vide. Renfort possible quand c'est complet, tant qu'il reste une case. Désinscription : on vide la case.
- Une case peut contenir un nom annoté (« Lise MAROT (16h15-17h15) ») : elle compte pour ce nom.
- Plus de modification à partir de l'heure de début, heure de Paris.
- **Accès sans compte Google** (`ANYONE_ANONYMOUS`), protégé par une **connexion par e-mail** (`src/Connexion.ts`, remplace l'ancien code école) :
  - le parent tape son e-mail → code à 6 chiffres envoyé par `MailApp`, gardé 10 min dans `CacheService` (5 essais, 3 envois par adresse et par heure, même réponse que l'adresse soit connue ou non) ;
  - code bon → **jeton** `base64(données).base64(HMAC-SHA256)` avec e-mail, expiration (60 jours) et `GENERATION_JETONS` ; gardé en `localStorage` (`petons.jeton`) et renouvelé par chaque `chargerTout` ;
  - chaque fonction publique reçoit `(jeton, nom, …)` : `identifier_` / `personneConnectee_` vérifient le jeton et que le nom est lié à l'adresse. Jeton refusé : erreur `CONNEXION_REQUISE`, la page revient à l'écran de connexion ;
  - **une seule liste de parents** : onglet `app_parents` (`id` · `nom` · `email` · `actif` · `benevole_valide`, colonnes trouvées par en-tête en ligne 1, cases à cocher ; cache 10 min, clé `parents`). Seuls les parents `actif` se connectent ; `benevole_valide` donne les missions (`benevoleConnecte_`) ; le `nom` d'un bénévole doit être identique au « Nom affiché » de `Bénévoles`.
- **L'identité vient de l'adresse e-mail** : si plusieurs noms partagent l'adresse, le parent choisit parmi eux seulement (mémorisé en `localStorage`).
- Les fonctions dont le nom finit par `_` sont privées.

### Périscolaire des enfants (`src/Peri.ts`)

**Droits** (`identifier_`, `Connexion.ts`) : `benevole` = `benevole_valide` coché ; `parent` = son **id** figure dans la colonne `parents` d'un enfant actif de `app_enfants`. `chargerTout` renvoie `jeton` renouvelé et `personnes: { id, nom, benevole, parent }[]` (seulement celles de l'adresse connectée) ; les onglets Missions/Périscolaire n'apparaissent que pour une personne qui a les deux rôles.

Design choisi : **une grille par semaine et par enfant** (lignes = lundi, mardi, jeudi, vendredi ; colonnes = Matin 8h15–8h45, Soir 1 16h15–17h15, Soir 2 17h15–18h15), plus un bouton « Recopier cette semaine sur les N semaines suivantes ». Le parent voit l'onglet « Périscolaire » seulement s'il a au moins un enfant rattaché.

| Onglet | Colonnes |
|---|---|
| `app_parents` | `id` (`P001`…) · `nom` · `email` · `actif` ☑ · `benevole_valide` ☑ — voir `src/Parents.ts` |
| `app_enfants` | `id` · `prenom` · `nom` · `ambiance` · `parents` (**ids** de `app_parents`, séparés par « ; ») · `actif` |
| `app_peri_creneaux` | `code` · `libelle` · `debut` · `fin` · `jours` · `places` (inutilisé) |
| `app_peri_inscriptions` | `horodatage` · `date` · `creneau` · `enfant_id` · `statut` (`present` / `absent`) · `par` (« P001 Nom ») · `maj`. **Écrit uniquement par l'appli ; la dernière ligne gagne.** |
| `app_fermetures` | `debut` · `fin` · `motif` (vacances, ponts) |

- **Règle : modifiable jusqu'à midi le jour même** (heure de Paris). Pas de limite de places.
- Le serveur revérifie : enfant rattaché à l'id du parent, jour à venir et ouvert, avant midi, créneau existant ce jour-là.
- Dates et heures stockées en **texte** (`yyyy-MM-dd`, `HH:mm`) ; calculs de dates en UTC à midi.
- **Installation** : `installerPeriscolaire` (structure seule, pour la prod) et `installerDemoPeriscolaire` (enfants fictifs) ne créent que les onglets absents. Elles refusent de tourner hors de l'éditeur (`verifierLanceDepuisEditeur_`, d'où le scope `userinfo.email`).

### Performance

- **Un seul appel au démarrage** (`chargerTout`), et la page affiche d'abord le dernier **instantané** gardé en `localStorage` (`petons.instantane`), puis les données fraîches.
- **Cache Google (`CacheService`) de 10 minutes** pour ce qui change rarement : bénévoles, enfants, créneaux, fermetures. Les missions et les inscriptions sont toujours lues en direct.
- **Vidage automatique** par déclencheurs installables sur le classeur (`activerViderCacheAuto`, scope `script.scriptapp`) : `surModificationClasseur` (onEdit, vide seulement les clés de l'onglet modifié via `clesCachePourOnglet_`), `surChangementClasseur` (onChange structurel : tout), `surReponseFormulaire` (onFormSubmit : bénévoles). Ces gestionnaires ignorent les appels sans événement. `viderCache` (éditeur) force la relecture à la main.
- **Rafraîchissement côté page** (`rafraichir`) : au retour sur la page (`visibilitychange`, `focus`) et toutes les 2 minutes, au plus une relecture par 30 s, jamais pendant une action en cours ; garde la semaine du périscolaire affichée.
- `changerPresence` ne renvoie que `true` (la page affiche le changement tout de suite) ; une inscription à une mission ne lit que la ligne des en-têtes et la ligne visée.

### Interface

- Écran de connexion (e-mail, puis code à 6 chiffres validé dès qu'il est complet), « Qui êtes-vous ? » seulement si l'adresse a plusieurs noms, puis les missions avec « Bonjour … · Se déconnecter » (ou « Ce n'est pas moi » si plusieurs noms).
- Filtres derrière un bouton « Filtres » qui ouvre un panneau par le bas (types à cocher, interrupteur « il manque du monde » activé par défaut).
- Pas de message de succès : la confirmation se fait **sur le bouton** (« Inscrit·e ✓ », « Retiré·e ✓ », « Recopié ✓ » pendant 2 s). Seules les erreurs s'affichent en message.
- Toutes les tailles de police des boutons à `1rem`. Éviter le raccourci `font: … inherit` : il est invalide et ignoré par les navigateurs.

### Décisions ouvertes

- **Bandeau Google** « Cette application a été créée par un utilisateur de Google Apps Script » : disparaît en général si la page est intégrée dans le site de l'école (iframe + `setXFrameOptionsMode(ALLOWALL)`), à tester.

### Prochaines étapes possibles

1. Déployer la Web App sur une copie du classeur pour la démo, puis sur le vrai, exécutée avec le compte de l'association.
2. Mettre l'URL `/exec` derrière le bouton « Espace parents » du site et dans le QR code.
3. Mettre en production le périscolaire : `SHEET_ID` du vrai classeur, puis `installerPeriscolaire`, puis remplir `app_enfants` et `app_fermetures`.
4. Afficher à chaque parent ses heures et son reste à faire (déjà calculés dans `Bénévoles`).

## Préférences de travail

- **Interface et textes en français.** Le code est commenté en français et les identifiants sont en français, comme c'est déjà le cas.
- **Rester simple et facile à reprendre par un parent non développeur.** Le Sheets reste la source de vérité.
- Les données concernent de vraies familles : **ne jamais commiter de données réelles ni le fichier `.clasp.json`**.
