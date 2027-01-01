# Espace parents

La page https://www.ecolemontessorinantes.com/espace-parents est réservée aux familles et à l'équipe du périscolaire. On s'y connecte avec son numéro de mobile et un code reçu par SMS. Elle donne accès à :

- l'**Accueil** : une carte par rubrique, selon les droits de chacun : **Missions** (permanences, ménage…), **Périscolaire**, **Gouvernance** (les cercles de l'association, et « Demander à rejoindre », qui prévient le coordinateur du pôle par un courriel Brevo envoyé par le site ; il accepte ou refuse dans la même rubrique), puis les liens de l'école (**Slack**, **Documents** de l'association) ;
- dans **Périscolaire**, des onglets : **Inscription** (parents), **Pointage** (encadrants), **Semaine** (salariés et administrateurs). Un seul onglet permis : pas de barre d'onglets.

Dans une rubrique, une barre « ‹ Accueil » ramène à l'Accueil, comme le bouton Retour du téléphone. Chaque rubrique a sa propre adresse : `#missions`, `#periscolaire`, `#periscolaire/pointage`, `#periscolaire/semaine`, `#gouvernance`, `#liens-1` (2e rubrique de liens). Un lien ou un QR code peut donc ouvrir directement une rubrique. Pendant un créneau du périscolaire, un encadrant arrive directement sur le Pointage.

Les données restent dans le **Google Sheets** de l'association. C'est l'appli Google Apps Script (dossier `apps-script/` de ce dépôt) qui le lit et l'écrit, et c'est elle qui porte toutes les règles (midi, places, pointage…). Pour répondre vite, le site garde une **copie** du classeur dans Redis et y fait tourner ce même code : c'est elle qui répond à la page, toujours (voir « Modèle hybride » plus bas). Apps Script recopie les écritures dans le classeur, envoie la copie au site, et fait la gestion des missions.

## Comment ça marche

```
Page /espace-parents  ──POST /api/espace-parents──▶  relais (fonction Vercel)  ──▶  copie du classeur (Redis) + code d'Apps Script
   (HTML public, vide)      { fonction, args }          cookie petons_jeton      gestion des missions seulement ──POST /exec──▶ Apps Script (doPost)
```

- **Une page à part** : pas d’en-tête ni de pied du site, juste le logo (retour au site) et l’appli.
- **Le HTML publié ne contient rien de privé** : l'écran de connexion et une appli vide. Tout le reste (missions, enfants, liens) arrive après connexion.
- **Le relais garde la connexion dans un cookie** `petons_jeton` : HttpOnly (invisible pour la page), Secure, SameSite=Lax, envoyé seulement à `/api/espace-parents`, valable **60 jours** et renouvelé à chaque visite.
  - Pourquoi : Safari sur iPhone efface au bout de 7 jours tout ce que la page range elle-même (`localStorage`, cookie posé en JavaScript). Un cookie posé par le serveur du même site n'a pas cette limite.
- **Apps Script ne répond qu'au site** : chaque appel porte une clé secrète (`ESPACE_PARENTS_CLE`), vérifiée par `doPost`. Seules la gestion des missions (administrateurs et référents) et la synchro (`exporterEtat`, `appliquerOperations`) sont appelables : les fonctions de la page ne tournent que sur la copie du site.
- **Les liens de l'Accueil** (Slack, documents) sont dans `src/lib/espace-parents/liens.ts`. Seul le relais importe ce fichier : les liens ne sont envoyés qu'aux personnes connectées, jamais publiés dans le HTML. `tests/espace-parents-page.test.ts` le vérifie.

| Fichier | Rôle |
| --- | --- |
| `src/pages/espace-parents.astro` | La page : logo, écran de connexion, appli (sans en-tête ni pied du site) |
| `src/scripts/espace-parents.js` | Le script de l'appli (repris de l'ancienne page Apps Script) ; il n'appelle que `/api/espace-parents` |
| `src/styles/espace-parents.css` | Ses styles (la page n'utilise pas ceux du site) |
| `src/lib/espace-parents/liens.ts` | Les liens de l'Accueil |
| `src/lib/espace-parents/relais.ts` | Le relais : contrôles, cookie, réponse de la copie, gestion des missions envoyée à Apps Script |
| `src/pages/api/espace-parents.ts` | La route Vercel, qui branche le relais sur les variables d'environnement |
| `src/lib/espace-parents/hybride.ts` | Modèle hybride : lectures et écritures sur la copie, file recopiée dans le classeur, instantanés, connexion |
| `src/lib/espace-parents/moteur.ts` | Fait tourner le code compilé d'`apps-script/dist` sur un faux classeur rempli depuis la copie |
| `src/lib/espace-parents/magasin.ts` | La copie : Redis (Upstash) en production, mémoire en essai et en local |
| `src/lib/espace-parents/configuration.ts` | Variables d'environnement, code d'Apps Script embarqué, magasin |
| `src/lib/espace-parents/alertes.ts` | Alertes Slack quand l'Espace parents demande d'agir |
| `src/pages/api/espace-parents/synchro.ts` | Instantané poussé par Apps Script (POST) et tâche planifiée toutes les 15 minutes (GET) |

## Modèle hybride (copie du classeur dans Redis)

Chaque appel à Apps Script coûte de 1,5 à 7 secondes, quoi qu'on fasse : environ 1,2 s de trajet fixe chez Google, plus la lecture du classeur. Le site garde donc une copie des onglets utiles et répond depuis elle : **110 à 185 ms** côté serveur mesurées sur Vercel avec Upstash (connexion), au lieu de 1,5 à 7 s. Ce que voit et vérifie la page vient toujours du **même code** qu'Apps Script : le site fait tourner `apps-script/dist` (compilé au build) sur un faux classeur rempli depuis la copie.

```
page ──▶ /api/espace-parents ──▶ copie (Redis) + code d'Apps Script  ──▶ réponse
                                   │ écriture : lignes changées dans la copie + opération dans la file
                                   └─(après la réponse)──▶ Apps Script appliquerOperations ──▶ classeur
Apps Script ── modification à la main (onChange), nuit, outils ──▶ POST /api/espace-parents/synchro (instantané)
Vercel (toutes les 15 min) ──▶ GET /api/espace-parents/synchro : renvoie la file, tire un instantané (sauf s'il a moins de 10 min)
```

- **Lectures** (`chargerTout`, `getPeri`, `getPointage`, `getSemainePeri`) : depuis la copie, sans appeler Google.
- **Écritures** (`inscrire`, `desinscrire`, `commenterInscription`, `changerPresence`, `copierSemaine`, `enregistrerPointages`, `demanderCercle`, `repondreDemandeCercle`) : sous un verrou partagé (deux parents ne prennent jamais la même case), les règles d'Apps Script tournent sur la copie ; si elles acceptent, les lignes changées vont dans la copie et l'opération dans une file. La page a sa réponse tout de suite ; la file part ensuite vers Apps Script (`appliquerOperations`), qui la recopie dans le classeur **une seule fois** et **dans l'ordre**.
- **Demande pour rejoindre un cercle** (`demanderCercle`) : une écriture comme les autres. Le code d'Apps Script enregistre la ligne dans la copie et renvoie le courriel à envoyer ; le relais l'envoie avec le modèle Brevo `modelesEspaceParents.demandeCercle` (`src/data/brevo.ts`) et ne renvoie à la page que `{ courriel: true/false }`, jamais l'adresse du coordinateur. Tant que le numéro du modèle vaut 0, rien ne part (`courriel-non-configure` dans les journaux) ; Brevo en échec : `courriel-refuse`. Dans les deux cas, la demande est gardée et la page invite le parent à prévenir le pôle.
- **Connexion** (`demanderCodeConnexion`, `validerCodeConnexion`) : même code, avec son cache (codes, envois) dans Redis ; le SMS part par l'API Brevo depuis le site, après la réponse (un numéro connu ou inconnu répond aussi vite). Il faut pour cela `ESPACE_PARENTS_CLE_BREVO_SMS` : sans elle, hors mode dev, la connexion est impossible (`hybride-cle-brevo-manquante`). Le mode dev est reconnu par l'empreinte de `CLE_SITE_DEV` que donne l'instantané.
- **Modifications à la main** : le déclencheur `onChange` d'Apps Script pousse un instantané au site en quelques secondes ; la tâche planifiée (Vercel Schedules) en tire un toutes les 15 minutes (filet de sécurité ; elle n'en tire pas si le dernier a moins de 10 minutes). Sans `URL_SYNCHRO_SITE` côté Apps Script et `ESPACE_PARENTS_CLE_SYNCHRO` côté Vercel, seule la tâche planifiée fait ce travail. Les opérations que l'instantané ne contient pas encore sont rejouées dessus avant de l'installer : celles de la file, et celles recopiées pendant qu'il était en route (`ep:faites`, oubliées dès qu'un instantané les contient).
- **Un seul instantané à la fois** (`exporterEtat` occupe Apps Script environ 7 s) ; après un échec, une copie vide attend une minute avant de redemander. Pendant qu'un appel tire la copie, les autres l'attendent (25 s au plus) au lieu de répondre « indisponible ».
- **Gestion des missions** (`creerMission`, `modifierMission`, `annulerMission`, `designerPersonne`, `retirerPersonne`) : la seule partie de la page qui appelle Apps Script (elle ajoute et supprime des lignes, ce que la file ne sait pas recopier). La copie se remet à jour juste après (`tirerInstantane` forcé).
- **File bloquée** : si la plus ancienne opération attend depuis plus de 30 minutes (Apps Script en panne, mal déployé…), le site refuse les nouvelles écritures (« momentanément indisponibles ») au lieu d'accepter ce qui n'arriverait pas dans le classeur ; les lectures continuent. Tout repart dès que la file passe.
- **Mêmes secrets, même code** : l'instantané donne l'empreinte de `SECRET_JETON` et du code compilé (`versionCode`). Secret différent de `ESPACE_PARENTS_SECRET_JETON` : la copie ne sert pas (sauf en mode dev). Code différent : la copie sert, avec une alerte dans le journal.
- **Conflit** (une case de mission prise à la main avant la recopie) : Apps Script refuse toute l'opération ; la personne voit un message à son prochain chargement de la page, et la copie reprend l'état du classeur.
- **Ce que la copie contient** : les onglets utiles aux fonctions du site (`exporterEtat`, `apps-script/src/Synchro.ts`), sans les colonnes inutiles des parents (seulement id, noms, e-mail, téléphone, cases) ; les inscriptions, pointages et missions à partir du lundi de la semaine précédente. La base Upstash doit rester en Europe.
- **Pas de repli sur Apps Script** : copie vide (première fois, base vidée), elle est demandée à Apps Script tout de suite (quelques secondes), puis la réponse vient d'elle. Si elle ne peut pas servir (Redis en panne, format ou secret différent, variable manquante), la page affiche « momentanément indisponible » et le journal le dit (voir « Surveiller »). Les jours plus anciens que la copie ne sont plus consultables dans l'appli (la flèche « ‹ » du Pointage et de la Semaine s'arrête au lundi de la semaine précédente) : ils restent dans le classeur (`peri_pointages`, `peri_synthese`).
- **Voir quel chemin a répondu** : en-tête `Server-Timing` de `/api/espace-parents` dans l'onglet Réseau du navigateur : `hybride;dur=…` ou `apps-script;dur=…`.
- **Une seule règle à retenir** : toute modification d'Apps Script qui touche une fonction du site doit être **déployée côté Apps Script ET côté site** (le site embarque le code compilé). Si le format de l'instantané ou des opérations change, augmenter `PROTOCOLE_SYNCHRO` (`Synchro.ts`) et `PROTOCOLE` (`moteur.ts`) ensemble : tant que les deux ne sont pas égaux, la copie ne sert pas et l'Espace parents est indisponible : déployer les deux côtés ensemble. L'ordre à suivre est dans « Mises à jour », plus bas.

### Clés Redis

Préfixe `ep` (variable `ESPACE_PARENTS_PREFIXE_REDIS` pour partager une base entre deux environnements) : `ep:meta` (instantané en cours), `ep:g<n>:<onglet>` (lignes ; `ep:generation` compte les générations), `ep:version` (change à chaque modification de la copie : chaque instance Vercel garde la dernière copie lue tant qu'il ne bouge pas), `ep:seq` et `ep:file` (opérations à recopier), `ep:faites` (déjà recopiées, en attente d'un instantané qui les contient), `ep:refus:<empreinte>` (messages, 30 jours), `ep:cache:<clé>` (codes de connexion, et `site|pause-instantane`), `ep:verrou:<nom>` (`ecriture`, `envoi`, `instantane`, `connexion:…`). Vider la base n'est pas grave : le site tire un nouvel instantané au premier appel (quelques secondes). **Seule perte possible : les opérations de la file pas encore recopiées** (regarder `ep:file` avant).

### Surveiller

Les journaux Vercel de `/api/espace-parents` et `/api/espace-parents/synchro` notent les étapes, préfixées `[espace-parents]` (jamais les numéros ni les jetons). Celles qui demandent d'agir sont écrites en **erreur** (filtre « Error ») et, si `ESPACE_PARENTS_SLACK_ALERTES` est posée, envoyées dans un canal Slack des administrateurs (au plus un message par étape et par heure, sans numéro ni nom : `src/lib/espace-parents/alertes.ts`). En Hobby, Vercel ne garde qu'**une heure** de journaux (`npx vercel logs --since 59m`) : sans Slack, une panne la nuit passe inaperçue.

| Étape | Signification | Que faire |
| --- | --- | --- |
| `configuration-manquante` | `ESPACE_PARENTS_URL_SCRIPT`, `ESPACE_PARENTS_CLE` ou la copie manquent : rien ne répond (503) | Poser les variables, puis redéployer |
| `hybride-incomplet` | La copie ne peut pas démarrer : rien ne répond (statut 1 = `ESPACE_PARENTS_SECRET_JETON` manquant, 2 = code d'Apps Script absent du build, 3 = Redis introuvable) | 3 : vérifier les variables Redis (`KV_REST_API_URL`/`TOKEN` ou `UPSTASH_REDIS_REST_URL`/`TOKEN`, sans préfixe), et redéployer **après** les avoir ajoutées |
| `hybride-sans-copie` | Pas de copie, et Apps Script n'a pas pu en donner une : « momentanément indisponible » | Vérifier le déploiement Apps Script (`exporterEtat`), puis `synchroniserSite` dans l'éditeur |
| `hybride-lecture-impossible` | Redis ne répond pas : « momentanément indisponible » | Vérifier Upstash (console, quotas) |
| `hybride-cle-brevo-manquante` | `ESPACE_PARENTS_CLE_BREVO_SMS` absente : personne ne peut se connecter (hors mode dev) | Poser la variable, puis redéployer |
| `hybride-acces-refuse` | Apps Script refuse la clé du site : aucun instantané | Vérifier `ESPACE_PARENTS_CLE` (`CLE_SITE` du script) |
| `hybride-file-bloquee` | Les écritures n'arrivent plus dans le classeur depuis plus de 30 min (statut = minutes) ; le site les refuse | Vérifier le déploiement Apps Script et `ESPACE_PARENTS_URL_SCRIPT`, `ESPACE_PARENTS_CLE` |
| `hybride-apps-script-trop-ancien` | Apps Script ne connaît pas `exporterEtat` ou `appliquerOperations` | Déployer la nouvelle version d'Apps Script |
| `hybride-secret-jeton-different` | `ESPACE_PARENTS_SECRET_JETON` ≠ `SECRET_JETON` du script : la copie ne sert pas, l'Espace parents est indisponible | Recopier `SECRET_JETON` dans Vercel |
| `hybride-version-differente` | Le site et Apps Script n'ont pas le même code compilé | Déployer le même commit des deux côtés |
| `synchro-refusee` | `/api/espace-parents/synchro` appelé sans la bonne clé (statut 401) : `fonction` dit `synchro POST` (Apps Script) ou `synchro GET` (tâche planifiée) | POST : `ESPACE_PARENTS_CLE_SYNCHRO` doit valoir `CLE_SYNCHRO_SITE`. GET : vérifier `CRON_SECRET` (16 caractères au moins) |

La tâche planifiée n'écrit rien quand tout va bien. Pour la vérifier (depuis le dossier relié au projet par `npx vercel link`) :

```bash
npx vercel schedules inspect espace-parents-synchro          # déclarée et active (*/15, GET)
npx vercel schedules executions list espace-parents-synchro  # chaque passage, son statut, le taux d'erreur
npx vercel schedules invoke espace-parents-synchro           # un passage tout de suite
```

Dans la console Upstash (Data Browser), le champ `genere` de `ep:meta` doit avancer au moins toutes les 15 à 25 minutes.

## Modifier les liens de l'Accueil

Dans `src/lib/espace-parents/liens.ts`, une ligne `{ titre, url }` par lien, dans sa rubrique. L'adresse doit commencer par `https://`. Un lien sans adresse n'est pas affiché, et une rubrique sans lien affiché devient une carte grisée « Bientôt disponible ».

Chaque rubrique est une carte de l'Accueil. Avec une seule adresse (Slack), la carte l'ouvre directement ; avec plusieurs (Documents), elle ouvre la liste des liens.

Pour les documents, préférer un Google Drive en **partage restreint** : un lien envoyé à une famille peut être transféré.

## Variables d'environnement (Vercel)

| Variable | Production | Local (`.env`) |
| --- | --- | --- |
| `ESPACE_PARENTS_URL_SCRIPT` | URL `/exec` du déploiement public d'Apps Script | URL `/exec` d'un déploiement d'essai, ou `http://localhost:8787/exec` (banc d'essai) |
| `ESPACE_PARENTS_CLE` | Propriété `CLE_SITE` du script | Propriété `CLE_SITE_DEV` (mode dev), ou `cle-banc-dev` (banc d'essai) |
| `ESPACE_PARENTS_SECRET_JETON` | Propriété `SECRET_JETON` du script, à l'identique (sinon la copie ne sert pas) | N'importe quelle longue valeur avec `CLE_SITE_DEV` (il faudra se reconnecter) ; avec `CLE_SITE`, le vrai `SECRET_JETON` |
| `ESPACE_PARENTS_CLE_SYNCHRO` | Propriété `CLE_SYNCHRO_SITE` du script | Inutile (Apps Script ne peut pas joindre localhost) |
| `ESPACE_PARENTS_CLE_BREVO_SMS` | Clé API Brevo des SMS : indispensable, sans elle personne ne peut se connecter | Inutile en mode dev |
| `ESPACE_PARENTS_SLACK_ALERTES` | Webhook entrant Slack d'un canal **privé** des administrateurs (pas celui du périscolaire) : les alertes de « Surveiller » | Vide |
| `BREVO_API_KEY` | Celle des formulaires du site (`docs/formulaires-brevo.md`) : sert aussi au courriel « demande de cercle » au coordinateur du pôle | Inutile en mode dev |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` (ou `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) | Posées par l'intégration Upstash du Marketplace (les `KV_…`) ; sans préfixe ajouté | Vides : copie en mémoire |
| `ESPACE_PARENTS_PREFIXE_REDIS` | Vide (`ep`) | Vide ; un autre préfixe pour partager une base entre deux environnements |
| `CRON_SECRET` | Valeur au hasard, **16 caractères au moins** (Vercel l'envoie à la tâche planifiée) | Facultative : pour lancer la synchro à la main (voir « Essayer en local ») |

Les clés sont créées par la fonction `installerSite` dans l'éditeur Apps Script, puis lues dans **Paramètres du projet → Propriétés du script**.

- **Ne jamais mettre `CLE_SITE_DEV` en Production** : avec elle, le code `000000` connecte n'importe quel parent actif sans SMS.
- En **Preview**, ne la mettre que si les prévisualisations sont protégées (Vercel Deployment Protection).
- Sans `ESPACE_PARENTS_URL_SCRIPT` et `ESPACE_PARENTS_CLE`, la page affiche « momentanément indisponible ».
- Côté Apps Script, ajouter à la main la propriété `URL_SYNCHRO_SITE` = `https://www.ecolemontessorinantes.com/api/espace-parents/synchro`, et côté Vercel `ESPACE_PARENTS_CLE_SYNCHRO` = `CLE_SYNCHRO_SITE` (créée par `installerSite`). Il faut les deux : sans l'une ou l'autre, les modifications à la main n'arrivent qu'avec la tâche des 15 minutes (et, sans la clé, chaque envoi d'Apps Script est noté `synchro-refusee`). `synchroniserSite` (éditeur) pousse un instantané tout de suite pour vérifier la liaison.
- **Changer `SECRET_JETON`** déconnecte tout le monde : le mettre à jour aussi dans Vercel (sinon la copie ne sert plus : `hybride-secret-jeton-different`).
- **Une variable ajoutée ou changée ne compte qu'au déploiement suivant** : redéployer (`npx vercel redeploy <url>`).

## Essayer en local

Avec le **banc d'essai** de l'appli (faux classeur, aucune donnée réelle) :

```bash
# dans apps-script/
npm run banc                    # faux Apps Script sur http://localhost:8787/exec
```

```bash
# dans ce dépôt, avec dans .env :
#   ESPACE_PARENTS_URL_SCRIPT=http://localhost:8787/exec
#   ESPACE_PARENTS_CLE=cle-banc-dev
bun run dev
```

Ajouter aussi `ESPACE_PARENTS_SECRET_JETON=` (une longue valeur au hasard) : sans Redis, la copie est gardée en mémoire tant que `bun run dev` tourne. Avec un secret inventé, seul le mode dev accepte la copie (clé `CLE_SITE_DEV` ou `cle-banc-dev`), et il faut se reconnecter (code `000000`). Avec `CLE_SITE`, mettre le vrai `SECRET_JETON`. L'adresse doit être celle d'un déploiement qui connaît `exporterEtat` (code à jour).

Ouvrir http://localhost:4321/espace-parents. Se connecter avec un numéro du banc (`tests/banc.mjs`, `TELEPHONES` : par exemple `06 00 00 01 01` pour un salarié, `06 00 00 00 02` pour un parent) et le code `000000`.

La première ouverture tire l'instantané (quelques secondes) ; tout répond ensuite depuis la copie (`Server-Timing: hybride`). Apps Script ne peut pas joindre `localhost` : pour voir une modification faite à la main, relancer `bun run dev` (la copie repart de zéro), ou faire le travail de la tâche planifiée avec `CRON_SECRET` posé dans `.env` (après 10 minutes, sinon l'instantané est jugé récent) :

```bash
curl -H "Authorization: Bearer <CRON_SECRET>" http://localhost:4321/api/espace-parents/synchro
```

Les essais automatiques (`bun run test`) compilent `apps-script/` et font tourner le modèle hybride face au banc : mêmes vues qu'Apps Script, écritures recopiées dans le faux classeur, conflits, connexion (`tests/espace-parents-hybride.test.ts`).

## Mise en ligne

Toujours **le même commit des deux côtés**. L'ordre n'est pas le même pour une première installation et pour une mise à jour.

### Première installation

**Apps Script d'abord, le site ensuite** : le site a besoin de l'adresse et des clés du script (le détail côté Apps Script est dans `apps-script/docs/mise-en-prod.md`).


1. pousser le script (`npm run push`, qui écrit aussi `dist/Version.js`) et lancer `installerSite`, puis poser `URL_SYNCHRO_SITE` ;
2. tester avec un déploiement d'essai, puis mettre à jour le déploiement public de l'école (dans l'éditeur, compte de l'école) ;
3. poser **toutes** les variables Vercel de Production du tableau ci-dessus : `ESPACE_PARENTS_URL_SCRIPT`, `ESPACE_PARENTS_CLE`, `ESPACE_PARENTS_SECRET_JETON`, `ESPACE_PARENTS_CLE_SYNCHRO`, `ESPACE_PARENTS_CLE_BREVO_SMS`, `ESPACE_PARENTS_SLACK_ALERTES`, `CRON_SECRET`, et Upstash (Storage → Upstash Redis, région Europe) ;
4. mettre ce site en ligne **après** l'ajout des variables (sinon redéployer), puis lancer `synchroniserSite` dans l'éditeur : il doit répondre « Instantané envoyé au site. ». Dans l'onglet Réseau, un rechargement de la page doit montrer `Server-Timing: hybride`, et le filtre « Error » des journaux doit rester vide ;
5. **vérifier la tâche planifiée** après une demi-heure : `npx vercel schedules executions list espace-parents-synchro` doit montrer des passages `succeeded` toutes les 15 minutes (voir « Surveiller ») ;
6. faire renvoyer l'ancienne adresse de l'appli (celle déjà diffusée aux familles) vers `/espace-parents`.

### Mises à jour

| Ce qui change | Ordre |
| --- | --- |
| Seulement le site (page, styles, relais, liens) | Le site suffit |
| Le code d'Apps Script, cas courant | **Le site d'abord**, Apps Script juste après |
| Un onglet ou une colonne en plus que le site doit lire, ou la gestion des missions | **Apps Script d'abord**, le site juste après : la copie doit déjà contenir l'onglet, et le script connaître la fonction |
| `PROTOCOLE_SYNCHRO` et `PROTOCOLE` | Les deux à la suite, à une heure creuse : l'Espace parents est indisponible entre les deux |

Entre les deux déploiements, l'alerte `hybride-version-differente` est normale. Elle doit cesser une fois les deux côtés à jour et un nouvel instantané reçu (`synchroniserSite` dans l'éditeur l'envoie tout de suite).

### Passage à la copie seule (à supprimer une fois fait)

Pour la version qui retire `ESPACE_PARENTS_HYBRIDE` et ajoute la Gouvernance, **le site passe d'abord** : l'ancien site s'adresse encore à Apps Script quand sa copie ne peut pas servir, et le nouveau script refuse ces appels. Les onglets de la Gouvernance peuvent arriver après : sans eux, sa carte n'est pas affichée.

1. dans Vercel (Production), vérifier que `ESPACE_PARENTS_SECRET_JETON`, `ESPACE_PARENTS_CLE_BREVO_SMS` et Redis sont posés : sans eux, il n'y a plus de secours par Apps Script. Ajouter `ESPACE_PARENTS_SLACK_ALERTES` ;
2. mettre le site en ligne, puis se connecter et vérifier `Server-Timing: hybride` ;
3. pousser le script et mettre à jour le déploiement public (**Gérer les déploiements → ✏️ → Nouvelle version**), puis lancer `synchroniserSite` ;
4. pour la Gouvernance : lancer `poserGouvernance`, remplir les coordinateurs et les membres, et créer le modèle Brevo de la demande de cercle (`docs/formulaires-brevo.md`) ;
5. supprimer ce qui ne sert plus : la variable `ESPACE_PARENTS_HYBRIDE` (Vercel et `.env`) et la propriété du script `CLE_API_BREVO`.

Pour revenir en arrière après l'étape 3, remettre aussi l'ancienne version d'Apps Script : l'ancien site en a besoin.
