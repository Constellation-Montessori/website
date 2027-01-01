# Contexte projet — Espace parents · Les Petons dans l'Herbe

> Ce récapitulatif sert de contexte pour Claude Code. L'appli vit dans le dossier `apps-script/` du dépôt du site (`Constellation-Montessori/website`, monorepo depuis décembre 2026 ; l'ancien dépôt `app_petons_espaceparents` est archivé, son historique est conservé ici).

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

## Ce dossier : `apps-script/` (ex-dépôt `app_petons_espaceparents`) (v0.30, + PR #1 et #2 de Mathieu Derval, 2026-11-30)

**Stack** : TypeScript compilé avec `tsc` (`module: none`, pour obtenir des fonctions globales comme le veut Apps Script), puis envoyé avec `@google/clasp` 3.4.1 et `@types/google-apps-script`. TypeScript est figé en 5.9.3.

```
src/Classeur.ts     # structure (ONGLETS, COLONNES), classeur_ (propriété CLASSEUR_ID), lecture par en-tête (lireLignes_, ajouterLignes_), verrou, dates
src/Code.ts         # fonctionsSite_ (page, sur la copie du site), doPost (clé CLE_SITE / CLE_SITE_DEV, fonctionsAppsScript_ : gestion
                    # des missions et synchro), doGet (renvoie vers le site),
                    # chargerTout, missions (inscrire, desinscrire, modifierMissions_)
src/Recurrentes.ts  # missions_recurrentes → missions, chaque nuit (surNuitPeri) ou creerMissionsRecurrentes (éditeur)
src/Connexion.ts    # code par SMS (demanderCodeConnexion, validerCodeConnexion), JWT HS256, identifier_
                    # propriétés : SECRET_JETON (créé tout seul), GENERATION_JETONS, EXPEDITEUR_SMS ; CLE_API_BREVO vient du site
                    # (ESPACE_PARENTS_CLE_BREVO_SMS, donnée au moteur), qui envoie le SMS
                    # mode dev = appel du site avec la clé CLE_SITE_DEV (requeteDev_, posé par doPost) : aucun SMS, code 000000
src/Parents.ts      # onglets parents et salaries (lireParents_, parentDuTelephone_)
src/Peri.ts         # périscolaire enfants : getPeri, changerPresence, copierSemaine (une ou plusieurs ids : fratrie)
src/Pointage.ts     # pointage du périscolaire (encadrants) : getPointage, enregistrerPointages, getSemainePeri,
                    # synthèse/facturation (recalculerSynthesePeri), installerPointage
src/Synchro.ts      # copie du classeur sur le site (modèle hybride) : exporterEtat (instantané), appliquerOperations (écritures
                    # du site recopiées, une fois, dans l'ordre : DERNIERE_OP), signalerModification_ / pousserEtat_ (URL_SYNCHRO_SITE,
                    # CLE_SYNCHRO_SITE), synchroniserSite (éditeur). PROTOCOLE_SYNCHRO = PROTOCOLE de src/lib/espace-parents/moteur.ts
src/Slack.ts        # alertes Slack du périscolaire (webhook SLACK_WEBHOOK_PERI), déclencheur surQuartDHeurePeri, essayerSlack
src/Gouvernance.ts  # cercles par pôle (vueGouvernance_ → chargerTout.gouvernance), demanderCercle (ligne + courriel au coordinateur
                    # renvoyé au relais du site, qui l'envoie par Brevo), poserGouvernance (éditeur), carte du 27/10/2026
tests/              # banc.mjs (code compilé de dist/ sur un faux classeur) et essais.mjs : npm test
src/Outils.ts       # éditeur : verifierClasseur, scinderMissionsPeriscolaire, deconnecterTout ; déclencheur surModificationClasseur
src/Migration.ts    # éditeur, une seule fois : creerClasseurProd, migrerDonnees, terminerMigration (à supprimer après la bascule)
                    # La page est sur le site de l'école, à la racine du dépôt : src/pages/espace-parents.astro,
                    # src/scripts/espace-parents.js, src/styles/espace-parents.css, relais src/lib/espace-parents/relais.ts
appsscript.json     # Europe/Paris, V8, scopes spreadsheets + userinfo.email + script.scriptapp + script.external_request, webapp USER_DEPLOYING / ANYONE_ANONYMOUS
.clasp.json.example # scriptId + rootDir: dist + deploymentId (.clasp.json est ignoré par git)
```

**Scripts** : `npm run typecheck` · `npm test` · `npm run banc` · `npm run build` · `npm run push` · `npm run deploy -- "description"`. `deploy` (`outils/deployer.js`) met à jour **le déploiement existant** dont l'ID est dans `.clasp.json` (`deploymentId`), pour garder la même URL `/exec` ; sans cet ID il refuse de déployer. `push` seul ne touche pas l'appli publique (seulement `@HEAD`, « Tester les déploiements »).

**Fonctions visibles dans l'éditeur** : seules `verifierClasseur`, `scinderMissionsPeriscolaire`, `deconnecterTout`, `installerPointage`, `recalculerSynthesePeri`, `essayerSlack`, `installerSite`, `synchroniserSite`, `creerMissionsRecurrentes`, `poserGouvernance` et les trois de migration sont destinées aux administrateurs. Les autres fonctions publiques sont celles de la page (`fonctionsSite_`, que le site fait tourner sur sa copie), celles que le site appelle ici (`fonctionsAppsScript_`, via `doPost`) ou les déclencheurs. Ne pas en ajouter sans raison : tout ce qui n'est pas appelé par la page ou les administrateurs prend un `_` final.

### Le classeur de l'appli (fichier vierge créé par `creerClasseurProd`)

Choix de Mégane (2026-11-27) : **repartir d'un fichier vierge** plutôt que de rester branché sur l'ancien « Planning des bénévoles » (en-têtes en ligne 5, formules, script lié, formulaire « Saisie Mission », synchro Agenda). Ce qui n'est pas repris : le formulaire, la synchro Agenda, les statuts 🟢🟠🔴. Les heures sont refaites dans l'onglet `heures`.

- **En-têtes en ligne 1, en `snake_case` minuscules** ; colonnes retrouvées par en-tête (`positions_`, `cleColonne_` : « Bénévole 1 » ≡ `benevole_1`). La liste des colonnes est dans `COLONNES` (`Classeur.ts`), seule source de vérité.

| Onglet | Colonnes |
|---|---|
| `missions` | `date` (vraie date, format `ddd dd/mm/yyyy`) · `type` · `mission` · `debut` · `fin` (texte `HH:mm`) · `lieu` · `benevoles_necessaires` · `benevole_1`…`benevole_4` (liste déroulante sur `parents!B2:B`, saisie libre acceptée) · `remarques` |
| `missions_recurrentes` | `type` · `mission` · `jours` · `debut` · `fin` · `lieu` · `benevoles_necessaires` · `remarques` · `du` · `au` · `cree_jusqu_au`. Un modèle par ligne ; l'appli crée les dates `missions_recurrentes_semaines` (6) semaines à l'avance (hors `fermetures` pour les types Périscolaire et Surveillance du midi : `TYPES_ECOLE_OUVERTE`), et ne revient jamais sur une date déjà traitée (`cree_jusqu_au`) |
| `parents` | `id` (`P001`…) · `famille` · `prenom` · `nom` · `email` · `telephone` · `actif` ☑ · `benevole_valide` ☑ · `missions_souhaitees` · `disponibilites` · `competences` · `frequence` · `remarques` · `encadrant_peri` ☑ (pointe le périscolaire du soir). `telephone` (E.164) est la clé de connexion. Sont requises (`COLONNES_REQUISES`) : `id`, `nom`, `telephone`, `actif`, `benevole_valide`. L'e-mail et le reste viennent du recensement et ne sont jamais montrés |
| `enfants` | `id` · `prenom` · `nom` · `ambiance` · `parents` (ids séparés par « ; », ou noms des parents dans n'importe quel ordre, sans tenir compte des accents) · `actif` ☑ |
| `peri_creneaux` | `code` · `libelle` · `debut` · `fin` · `jours` |
| `peri_inscriptions` | `horodatage` · `date` (texte `yyyy-MM-dd`) · `creneau` · `enfant_id` · `statut` (`present` / `absent`) · `par` (« P001 Nom »). **Écrit uniquement par l'appli ; la dernière ligne gagne.** |
| `fermetures` | `debut` · `fin` · `motif` |
| `peri_encadrement` | `jour` · `creneau` · `horaires` · `adultes_necessaires` · `adulte_1..3` (A2 : `IMPORTRANGE` + `CHOOSECOLS` du classeur de recensement périscolaire, onglet Encadrement!A5:N16) · `duree_h` (saisi, recopié par la migration) |
| `parametres` | `parametre` · `valeur` · `remarque` : `engagement_famille_h`, `semaines_periscolaire`, `url_recensement_periscolaire`, et (posés par `installerPointage`) `admins`, `referents`, `tarif_matin` (3), `tarif_soir_court` (6), `tarif_soir_long` (9), `heure_bascule_soir` (17:15), `adultes_min_soir` (2), case `recalculer_synthese_peri`, `slack_inscription_jour_meme` (oui), `slack_manque_parents_veille` (18:00), `slack_manque_parents_jour` (08:00), `slack_oublis_soir` (19:00) (case vide = alerte coupée) |
| `heures` | `nom` · `famille` · `heures_missions` · `heures_periscolaire` · `total_benevole` · `total_famille` · `engagement_famille` · `reste_a_faire_famille` : formules `MAP/LAMBDA` posées par `poserFormules_` (reproduit le calcul de l'ancien onglet Bénévoles ; missions de l'année scolaire passées et à venir ; nom exact ou annoté). `poserFormule_` repose la formule avec des `;` si Sheets affiche `#ERROR!` (classeur fr) |
| `journal` | `horodatage` · `action` · `parent` · `date_mission` · `debut` · `mission` · `ligne` |
| `salaries` | `id` (`S001`…) · `prenom` · `nom` · `telephone` · `email` · `actif` ☑ · `statut` (vide = salarié, « stagiaire » : pointe le soir, pas d'office le matin, ne compte pas dans `adultes_min_soir`, pas de missions, section `stagiaire` de `peri_synthese`). Requises : `id`, `prenom`, `nom`, `telephone`, `actif` (`installerPointage` ajoute les colonnes manquantes à un ancien onglet). Se connectent par SMS ; un numéro égale une personne (parent prioritaire) |
| `peri_pointages` | `horodatage` (heure de saisie sur le téléphone) · `date` · `creneau` (matin/soir) · `type` (enfant/adulte) · `personne_id` · `arrivee` · `depart` · `statut` · `inscrit` · `par`. **Ajout seul, la ligne la plus récente gagne.** |
| `poles` | `code` · `nom` · `mission` · `fonction` (au CA) · `coordinateur` · `adjoint` (ids parents) |
| `cercles` | `code` · `pole` (code) · `nom` · `mission` · `responsabilites` (une par ligne de cellule) · `limites` · `slack` (https seulement) |
| `cercle_membres` | `cercle` (code) · `parent` (id, ou texte libre affiché tel quel) · `role` (`referent` / `membre` / texte libre) |
| `demandes_cercles` | `horodatage` · `cercle` · `parent` (« P001 Nom ») · `statut` (`en_attente` / `acceptee` / `refusee`) · `par` (qui a répondu). **Ajout seul, la ligne la plus récente gagne** (par cercle et personne) : `demanderCercle`, `repondreDemandeCercle` |
| `peri_synthese` | `section` · `mois` · `annee_scolaire` · `personne_id` · `nom` · `famille` · `matins` · `soirs_court` · `soirs_long` · `montant_eur` · `hors_inscription` · `anomalies` · `heures` · `creneaux_offerts`. Recalculée chaque nuit par `recalculerSynthesePeri` : sections enfant (forfaits, montant, anomalies), salarie et benevole (heures). Pour le suivi : les heures des bénévoles viennent des missions |

### Migration (en cours au 2026-11-27)

- L'appli publique (déploiement figé en **v29**) tourne encore sur l'**ancienne structure** (`app_*`, `Missions` en ligne 5) avec la propriété `SHEET_ID` → copie pilote. Le code actuel (v30+) lit **`CLASSEUR_ID`** : les deux cohabitent tant qu'on n'a pas redéployé.
- `creerClasseurProd` (et `installerDeclencheurs`, à relancer après l'ajout d'un déclencheur) crée le fichier, pose `CLASSEUR_ID` et **remplace tous les déclencheurs** par trois, sur le nouveau fichier : `onOpen` → `surOuvertureClasseur` (filtre `masquerMissionsPassees_` sur la colonne date, formule `=($A2="")+($A2>=TODAY())` sans séparateur pour marcher en fr), et `onChange` → `surModificationClasseur` (vide le cache) et `onFormSubmit` → `surReponseRecensement` (formulaire de recensement : met à jour ou ajoute un parent, `benevole_valide` décoché pour un nouveau ; valeurs positionnelles Famille, Prénom, E-mail, Téléphone, Missions, Disponibilités, Compétences, Fréquence, Remarques ; nom = « Prénom FAMILLE »). Le formulaire est encore relié à l'ancien fichier : bascule plus tard.
- Projet Apps Script de l'**école** (Workspace for Education, `clasp` bloqué) : créé par l'école, partagé en éditeur avec le compte perso de Mégane, qui fait `npm run push`. Exécutions et déploiement **par le compte de l'école dans l'éditeur**, jamais `clasp deploy`.
- `migrerDonnees` lit `ANCIEN_CLASSEUR_ID` (Missions de l'année scolaire, Bénévoles avec toutes les infos du recensement, Paramètres par libellé, durées de Périscolaire) et `SHEET_ID` (pilote : `app_parents`, `app_enfants`, `app_peri_creneaux`, `app_fermetures`, état final des `app_peri_inscriptions` à venir), puis **remplace** le contenu du nouveau fichier. Relançable ; bloquée après `terminerMigration` (propriété `MIGRATION_TERMINEE`).

### Règles implémentées

- **Tout est lu via `getDisplayValues()`** : sinon Sheets renvoie les heures comme des dates de 1899, décalées de quelques minutes par le fuseau de Paris de l'époque.
- Chaque mission a une clé `ligne|date|début|intitulé`. Avant d'écrire, sous `LockService.getScriptLock()`, le serveur relit la ligne et vérifie que la clé correspond toujours (sinon : « le planning a été modifié »).
- Inscription : première case `benevole_N` vide. Renfort possible quand c'est complet, tant qu'il reste une case. Désinscription : on vide la case. Chaque action va dans `journal`.
- **Désigner** (admins, `designerPersonne` / `retirerPersonne`, panneau « Modifier » d'une carte) : un admin met un parent actif, un salarié ou un stagiaire actif sur une mission (ou une seule heure d'une soirée), dans la première case libre, ou retire quelqu'un. Journal : `désignation : Nom` / `retrait : Nom`. `chargerTout` envoie aux admins `designables` (id, nom, rôle).
- **Commentaire** (`commenterInscription`, petit lien « ✎ » juste après « Vous » sur une carte) : 60 caractères au plus, écrit dans sa case après le nom, entre parenthèses (« Céline MARTIN (j'arrive vers 14h) »), comme une case annotée ; vide = effacé. Parenthèses et retours à la ligne retirés. Modifiable jusqu'au début de la mission. Écriture du mode hybride (`ECRITURES` de `hybride.ts`). Journal : `commentaire : …` / `commentaire effacé`. La page l'affiche en italique sous le nom.
- Une case peut contenir un nom annoté (« Camille EXEMPLE (16h15-17h15) ») : elle compte pour ce nom.
- **Soirée de périscolaire = deux lignes** (`16:15–17:15` et `17:15–18:15`, type « Périscolaire », même date), réunies sur une carte par la page (`grouperMissions`). `inscrire` / `desinscrire` reçoivent une ou plusieurs clés : tout est vérifié sous le même verrou avant d'écrire (tout ou rien). La carte montre une pastille par adulte attendu et les noms (« Vous » d'abord) : **une seule ligne pour toute la soirée** tant que les deux heures ont les mêmes inscrits ; une ligne par heure (« 16h15 ●● … », « 17h15 ●○ … ») seulement si quelqu'un ne fait qu'une heure ou si l'on déplie « Une heure seulement ? », puis un seul bouton « Je m'inscris » : **par défaut les deux heures** (même si une heure est complète : renfort). « Une heure seulement ? », à côté du bouton, ajoute un petit « Cette heure » sur les heures qui manquent de monde. « Je m'inscris aussi à 17h15 » quand on fait déjà l'autre heure. Sa propre ligne finit par « ✎ commentaire » (ou « ✎ » s'il y en a un). Dès qu'une ligne a un commentaire, une personne par ligne avec le commentaire sous le nom ; un commentaire n'est montré qu'une fois par carte (première heure où la personne apparaît) ; se retirer se fait dans « Mes prochaines missions » ; « modifier » (admins) est au bout de la ligne horaire · lieu ; complet : « + Venir en renfort ». `scinderMissionsPeriscolaire` (éditeur, relançable, aussi appelée par `migrerDonnees`) coupe les lignes 16:15–18:15 restantes ; `verifierClasseur` les signale.
- Plus de modification à partir de l'heure de début, heure de Paris.
- **Heures facultatives** (sauf Périscolaire) : `debut` et `fin` vides = « Horaires à définir » sur la page (modifiable jusqu'au soir, 0 h dans `heures`) ; `debut` seul = « à partir de 14:00 » ; jamais `fin` sans `debut`. Pareil dans `missions_recurrentes`.
- **Accès sans compte Google** (`ANYONE_ANONYMOUS`), protégé par une **connexion par SMS** (`src/Connexion.ts`, Brevo) :
  - le parent tape son numéro → code à 6 chiffres envoyé par Brevo (`UrlFetchApp`), gardé 10 min dans `CacheService` (5 essais puis il faut en redemander un, 3 envois par numéro et par heure, même réponse que le numéro soit connu ou non) ;
  - **la page est sur le site de l'école** (`/espace-parents`, Vercel). Elle appelle `/api/espace-parents` (relais du site), qui répond depuis sa copie du classeur en y faisant tourner les fonctions de `fonctionsSite_` (le SMS est envoyé par le site). Seule la gestion des missions arrive ici, par `doPost` avec `{ cle, fonction, args }` (réponse `{ ok, resultat | erreur }`) ; `doPost` refuse toute clé autre que `CLE_SITE` / `CLE_SITE_DEV` (« Accès refusé. ») et toute fonction hors de `fonctionsAppsScript_` (« Fonction inconnue. ») ;
  - **mode dev** : le site utilise la clé `CLE_SITE_DEV` (`.env` local seulement, reconnue sur la copie par son empreinte ; `requeteDev_`) : aucun SMS ne part, pas de limite d'envois, et `000000` connecte une personne active. Avec `CLE_SITE`, `000000` est toujours refusé. L'URL `/dev` ne sert plus ;
  - code bon → **JWT** HS256 avec le numéro, l'expiration (60 jours) et `GENERATION_JETONS` ; le relais du site le garde dans un **cookie HttpOnly de 60 jours posé par le serveur** (Safari sur iPhone efface au bout de 7 jours le `localStorage` et les cookies posés en JavaScript), et le renouvelle à chaque `chargerTout`. La page ne voit jamais le jeton ;
  - chaque fonction publique reçoit `(jeton, nom, …)` : `identifier_` vérifie le jeton et retrouve le parent actif du numéro (le `nom` envoyé par la page est ignoré). Jeton refusé : erreur `CONNEXION_REQUISE`, la page revient à l'écran de connexion.
- **Un numéro égale un parent.** `verifierClasseur` signale les numéros en double.
- **Droits** : `benevole` (missions) = `benevole_valide` coché, ou salarié actif (une mission « Périscolaire » lui est refusée s'il est déjà au planning `peri_encadrement` sur ce créneau : `auPlanningPeri_`) ; `parent` = son **id** figure dans la colonne `parents` d'un enfant actif. `salarie` = actif dans `salaries` ; `encadrant` = `encadrant_peri` coché, salarié ou admin ; `admin` = numéro ou e-mail dans la ligne `admins` ; `referent` = numéro ou e-mail dans la ligne `referents` (gère les missions comme un admin : créer, modifier, annuler, y mettre ou retirer quelqu'un ; rien d'autre). `chargerTout` renvoie `jeton` renouvelé, une seule personne `{ id, nom, benevole, parent, salarie, encadrant, admin, referent }` et, pour un encadrant, le pointage du jour. Les cartes de l'Accueil et les onglets du Périscolaire n'apparaissent que selon ces rôles : Missions (bénévole, salarié, admin ou référent), Périscolaire → Inscription (parent), Pointage (encadrant), Semaine (salarié ou admin). Gouvernance : pour tous, dès que `chargerTout` renvoie `gouvernance` (pôles et cercles, sans id ni e-mail ; `null` si les onglets manquent ou sont illisibles).
- **Gouvernance** (`src/Gouvernance.ts`) : `poles`, `cercles`, `cercle_membres`, `demandes_cercles` (onglets facultatifs, lus vides avant `poserGouvernance`). Les 4 onglets sont dans `COLONNES_SYNCHRO`. `demanderCercle` (écriture du site, comme `inscrire`, donc aussi sur la copie) : sous verrou, refus si déjà membre ou déjà `en_attente`, ligne ajoutée, puis renvoie `{ courriel: { a, repondreA, params, dev } }` (coordinateur et e-mail du parent) ou `{ courriel: null }` sans coordinateur ni e-mail. **Aucun envoi ici** : le relais du site (`relais.ts`) envoie le modèle Brevo `modelesEspaceParents.demandeCercle` (`src/data/brevo.ts`, clé `BREVO_API_KEY` des formulaires) et ne renvoie à la page que `{ courriel: true/false }`. Faux (pas de coordinateur, modèle à 0, Brevo en échec) : la page affiche « Enregistrée ✓ » et invite à prévenir le pôle. Mode dev : `dev: true`, rien ne part. `repondreDemandeCercle` (Accepter / Refuser, bloc « Demandes à traiter » en haut de la rubrique) : coordinateur ou adjoint du pôle, ou admin (`repondPourLePole_`) ; ajoute la ligne dans `cercle_membres` si accepté, et la réponse dans `demandes_cercles`. Seulement des ajouts, jamais de case modifiée : l'affichage de `horodatage` diffère entre la copie et le classeur, `appliquerOperations` refuserait. `CercleVue.aTraiter` n'est rempli que pour ces personnes.

### Périscolaire des enfants (`src/Peri.ts`)

Design choisi : **une grille par semaine et par enfant** (lignes = lundi, mardi, jeudi, vendredi ; colonnes = Matin 8h15–8h45, Soir 1 16h15–17h15, Soir 2 17h15–18h15), plus un bouton « Recopier cette semaine sur les N semaines suivantes ». Le parent voit l'onglet « Inscription » du Périscolaire seulement s'il a au moins un enfant rattaché.

- **Règle : modifiable jusqu'à midi le jour même** (heure de Paris). Pas de limite de places.
- **Semaine affichée à l'ouverture** (`semaineParDefaut_`) : la semaine en cours, ou la suivante si tous ses jours de périscolaire sont passés (vendredi après midi, week-end). La flèche « ‹ » permet de revenir à la semaine en cours.
- **Fratrie** : une case coche tous les enfants du parent (`changerPresence` / `copierSemaine` reçoivent une ou plusieurs ids) ; une case orange signale qu'un seul enfant est inscrit.
- Le serveur revérifie : enfant rattaché à l'id du parent, jour à venir et ouvert, avant midi, créneau existant ce jour-là.
- Calculs de dates en UTC à midi.

### Pointage du périscolaire (`src/Pointage.ts`, `src/Slack.ts`)

- **Qui** : encadrant = `encadrant_peri` coché (parents), salarié actif (`salaries`), bénévole inscrit ce jour-là à une mission « Périscolaire », ou admin (ligne `admins` de `parametres` : numéros ou e-mails). Matin pointé par les salariés, soir par tout encadrant. Corrections jusqu'à minuit, ensuite admins seulement. Le matin, les salariés sont présents d'office (heures du matin non comptées).
- **Pré-remplissage** : enfants de `peri_inscriptions`, adultes : salariés de `peri_encadrement` (noms complets ou « Prénom I. ») et bénévoles des missions « Périscolaire » du jour (`missionsPeriDuJour_`, cache vidé à chaque inscription). Plus de mode essai. Alerte tant que moins de `adultes_min_soir` adultes le soir.
- **Hors ligne** : file d'envoi dans `localStorage` (`petons.pointage.file`), un envoi à la fois, renvoi sans danger (chaque saisie porte l'état complet).
- **Facturation** : `tarif_matin` ; soir ≤ `heure_bascule_soir` → `tarif_soir_court`, après → `tarif_soir_long` ; départ non pointé = anomalie, non facturé. Parent de l'enfant pointé présent comme encadrant = créneau offert, heure par heure le soir (`creneauxOfferts_` ; l'heure restante au `tarif_soir_court`). Aucun montant n'est affiché dans l'appli. Les parents ne voient jamais les pointages.
- **Semaine** (`getSemainePeri`) : effectifs attendus, pour salariés et admins ; les enfants pointés présents sans être inscrits comptent aussi (`inscrit: false`). À l'ouverture : la semaine en cours jusqu'au vendredi soir inclus (`semaineEquipeParDefaut_`), puis la suivante ; pas la règle de midi des parents.
- **Slack** : seulement l'important (choix du 2026-12-03, les autres messages de routine ont été retirés) : enfant inscrit pour le jour même (lignes ajoutées à `peri_inscriptions` depuis le dernier passage), et moins de parents inscrits que `benevoles_necessaires` sur un créneau du soir (veille et jour même), et oublis de pointage du jour à 19 h (gardé pour le démarrage). Réglages dans `parametres` (`slack_…`), un déclencheur tous les quarts d'heure ; enfants nommés « Prénom I. ».
- **Mise en place** : `installerPointage` (éditeur, relançable) crée les onglets, la colonne `encadrant_peri`, les réglages de `parametres`, repose les formules et installe les déclencheurs. Ensuite : remplir `salaries` (numéros), la ligne `admins`, et la propriété `SLACK_WEBHOOK_PERI` si on veut Slack (`essayerSlack` envoie un essai).
- Déclencheurs ajoutés par `installerDeclencheur_` : `surNuitPeri` (2 h), `surEditionClasseur` (case `recalculer_synthese_peri`), `surQuartDHeurePeri`.

### Performance : modèle hybride (décembre 2026, seul chemin depuis le 12/12/2026)

- **Le site répond depuis une copie du classeur dans Redis** (Upstash), en faisant tourner **ce code compilé** (`dist/`) sur un faux classeur (`src/lib/espace-parents/moteur.ts` à la racine du dépôt). C'est le seul chemin : plus de repli sur Apps Script (copie inutilisable = « momentanément indisponible »), et plus de cache Google des onglets (il ne servait qu'aux appels directs). Lectures, écritures et connexion ne passent jamais par Google (côté serveur : 110 à 185 ms mesurées sur Vercel avec Upstash pour la connexion, 8 à 35 ms en local sans Redis ; contre 1,5 à 7 s) ; les écritures sont recopiées ensuite par `appliquerOperations`. Détails : `docs/espace-parents.md` (racine).
- **Conséquences pour ce code** :
  - les fonctions du site ne doivent utiliser que ce que simule le moteur : `getDataRange`, `getRange(l, c, n, m)` avec `getDisplayValues`/`getValues`/`setValue(s)`, `getLastRow`/`getLastColumn`/`getMaxRows`/`insertRowsAfter`, `CacheService`, `PropertiesService` (CLASSEUR_ID, SECRET_JETON, GENERATION_JETONS), `Utilities`, `UrlFetchApp` (seulement le SMS de connexion). Pas de `MailApp` : un courriel est renvoyé au relais du site, qui l'envoie (voir Gouvernance). Autre chose (formules, formats, `appendRow`…) : l'ajouter au moteur, sinon la fonction échoue sur le site ;
  - un nouvel onglet ou une nouvelle colonne lue par une fonction du site doit être ajouté à `COLONNES_SYNCHRO` (`Synchro.ts`) ;
  - les règles d'horaire sont jugées sur le site au moment de l'action ; `appliquerOperations` ne revérifie que la case d'une mission (`controle`, `avant`) ;
  - toute fonction de l'éditeur ou tout déclencheur qui modifie le classeur appelle `signalerModification_()` (pousse l'instantané) ; `onChange` ne voit pas les écritures d'un script ;
  - changer une fonction du site = **redéployer le site aussi** (il embarque `dist/`) ; quel côté d'abord : « Mises à jour » dans `docs/espace-parents.md` (racine). Format de l'instantané ou des opérations changé : augmenter `PROTOCOLE_SYNCHRO` et `PROTOCOLE` (moteur.ts) ensemble ;
  - `npm run build` écrit `dist/Version.js` (`outils/version.mjs`, empreinte du code compilé, fins de ligne ignorées) ; l'instantané la donne (`versionCode`) avec l'empreinte de `SECRET_JETON`. Le site écrit une alerte dans ses journaux si son code diffère, et n'utilise pas la copie si le secret diffère (sauf en mode dev).
- Le banc (`npm test`) couvre `exporterEtat`, `appliquerOperations` (renvoi, conflit) et la poussée ; le site a ses essais face au banc (`tests/espace-parents-hybride.test.ts`, racine).

### Performance côté page

- **Un seul appel au démarrage** (`chargerTout`), et la page affiche d'abord le dernier **instantané** gardé en `localStorage` (`petons.instantane`), puis les données fraîches.
- **Modification à la main** : le déclencheur `onChange` → `surModificationClasseur` pousse l'instantané au site (`signalerModification_`). `synchroniserSite` (éditeur) le fait tout de suite.
- **Jours anciens** : la copie commence au lundi de la semaine précédente (`debutFenetreSynchro_`) ; la page ne propose rien de plus ancien (Pointage, Semaine).
- **Rafraîchissement côté page** (`rafraichir`) : au retour sur la page (`visibilitychange`, `focus`) et toutes les 2 minutes, au plus une relecture par 30 s, jamais pendant une action en cours ; garde la semaine du périscolaire affichée.
- `changerPresence` ne renvoie que `true` (la page affiche le changement tout de suite) ; une inscription à une mission ne lit que la ligne des en-têtes et la ligne visée.

### Interface

- Écran de connexion (numéro de mobile, puis code à 6 chiffres validé dès qu'il est complet), puis l'**Accueil** avec « Bonjour … · Se déconnecter » : une carte par rubrique (Missions, Périscolaire, puis Slack et Documents, liens envoyés par le relais du site depuis `src/lib/espace-parents/liens.ts`). Dans une rubrique, une barre « ‹ Accueil » ; le Périscolaire a des onglets Inscription / Pointage / Semaine. Chaque rubrique a son adresse (`#missions`, `#periscolaire/pointage`…) : le bouton Retour du téléphone ramène à l'Accueil. Pendant un créneau du périscolaire, un encadrant arrive sur le Pointage.
- **Missions : bascule Liste / Semaine** (mémorisée en `localStorage`, `petons.vueMissions`). La vue Semaine est un calendrier : une colonne par jour, une étiquette par carte (une soirée de périscolaire = une étiquette), point orange s'il manque du monde, cadre si on y est inscrit ; toucher un jour affiche ses cartes avec les mêmes boutons que la liste. Une seule fonction construit les cartes des deux vues (`creerCarte`). Conteneur élargi sur ordinateur.
- Filtres derrière un bouton « Filtres » qui ouvre un panneau par le bas (types à cocher, interrupteur « il manque du monde » activé par défaut).
- **Chaque attente du serveur montre une roue** (`.roue`) : plein écran à l'ouverture (`afficherChargement`), dans le bouton (`boutonEnAttente` / `boutonPret` : envoi et vérification du code, inscription, recopie), sur la grille du périscolaire (`grilleEnAttente` : changement de semaine, recopie), dans la liste des missions (`charger`), et sur chaque case cochée avec la ligne « Enregistrement de N modifications… » puis « Enregistré ✓ » (`afficherEnregistrement`).
- Pas de message de succès : la confirmation se fait **sur le bouton** (« Inscrit·e ✓ », « Retiré·e ✓ », « Recopié ✓ » pendant 2 s). Seules les erreurs s'affichent en message.
- Toutes les tailles de police des boutons à `1rem`. Éviter le raccourci `font: … inherit` : il est invalide et ignoré par les navigateurs.

### Prochaines étapes possibles

0. Gouvernance : déployer, `poserGouvernance`, puis remplir coordinateurs, membres et liens Slack ; côté site, créer le modèle Brevo `docs/modeles-brevo/demande-cercle.html` et reporter son numéro dans `modelesEspaceParents` (`src/data/brevo.ts`).
0. Mettre en service le périscolaire (PR #1 et #2, envoyées sur `@HEAD` seulement, pas encore déployées) : `installerPointage`, remplir `salaries` et `admins`, éventuellement `SLACK_WEBHOOK_PERI`, tester avec un déploiement d'essai et le site en local, puis déployer.
1. Bascule en prod : suivre pas à pas [docs/mise-en-prod.md](docs/mise-en-prod.md) (migration, `installerPointage` à relancer après la migration finale, déploiement depuis l'éditeur avec le compte de l'école), puis supprimer `SHEET_ID`, `ANCIEN_CLASSEUR_ID`, `CODE_ECOLE`, `src/Migration.ts` et ce guide.
2. Mettre l'URL `/exec` dans les variables Vercel du site (`ESPACE_PARENTS_URL_SCRIPT`, `ESPACE_PARENTS_CLE` = `CLE_SITE`), et `https://www.ecolemontessorinantes.com/espace-parents` dans le QR code.
3. Afficher à chaque parent ses heures (onglet `heures`).
4. Saisir les missions depuis l'appli (remplace l'ancien formulaire « Saisie Mission »).

## Préférences de travail

- **Interface et textes en français.** Le code est commenté en français et les identifiants sont en français, comme c'est déjà le cas.
- **Rester simple et facile à reprendre par un parent non développeur.** Le Sheets reste la source de vérité.
- **Jamais de push direct sur `main`** : branche + pull request (squash merge seul sur GitHub, hook `outils/hooks/pre-push` installé par `npm install`).
- Les données concernent de vraies familles : **ne jamais commiter de données réelles ni le fichier `.clasp.json`**.
