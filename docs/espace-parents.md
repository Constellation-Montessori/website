# Espace parents

La page https://www.ecolemontessorinantes.com/espace-parents est réservée aux familles et à l'équipe du périscolaire. On s'y connecte avec son numéro de mobile et un code reçu par SMS. Elle donne accès à :

- l'**Accueil** : une carte par rubrique, selon les droits de chacun : **Missions** (permanences, ménage…), **Périscolaire**, puis les liens de l'école (**Slack**, **Documents** de l'association) ;
- dans **Périscolaire**, des onglets : **Inscription** (parents), **Pointage** (encadrants), **Semaine** (salariés et administrateurs). Un seul onglet permis : pas de barre d'onglets.

Dans une rubrique, une barre « ‹ Accueil » ramène à l'Accueil, comme le bouton Retour du téléphone. Chaque rubrique a sa propre adresse : `#missions`, `#periscolaire`, `#periscolaire/pointage`, `#periscolaire/semaine`, `#liens-1` (2e rubrique de liens). Un lien ou un QR code peut donc ouvrir directement une rubrique. Pendant un créneau du périscolaire, un encadrant arrive directement sur le Pointage.

Les données restent dans le **Google Sheets** de l'association. C'est l'appli Google Apps Script (dossier `apps-script/` de ce dépôt) qui le lit et l'écrit, et c'est elle qui porte toutes les règles (midi, places, pointage…). Pour répondre vite, le site garde une **copie** du classeur dans Redis et y fait tourner ce même code (voir « Modèle hybride » plus bas).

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
| `src/lib/espace-parents/hybride.ts` | Modèle hybride : lectures et écritures sur la copie, file recopiée dans le classeur, instantanés, connexion |
| `src/lib/espace-parents/moteur.ts` | Fait tourner le code compilé d'`apps-script/dist` sur un faux classeur rempli depuis la copie |
| `src/lib/espace-parents/magasin.ts` | La copie : Redis (Upstash) en production, mémoire en essai et en local |
| `src/lib/espace-parents/configuration.ts` | Variables d'environnement, code d'Apps Script embarqué, magasin |
| `src/lib/espace-parents/alertes.ts` | Alertes Slack du modèle hybride (file bloquée, clé refusée…) |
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
- **Écritures** (`inscrire`, `desinscrire`, `changerPresence`, `copierSemaine`, `enregistrerPointages`) : sous un verrou partagé (deux parents ne prennent jamais la même case), les règles d'Apps Script tournent sur la copie ; si elles acceptent, les lignes changées vont dans la copie et l'opération dans une file. La page a sa réponse tout de suite ; la file part ensuite vers Apps Script (`appliquerOperations`), qui la recopie dans le classeur **une seule fois** et **dans l'ordre**.
- **Connexion** (`demanderCodeConnexion`, `validerCodeConnexion`) : même code, avec son cache (codes, envois) dans Redis ; le SMS part par l'API Brevo depuis le site, après la réponse (un numéro connu ou inconnu répond aussi vite). Il faut pour cela `ESPACE_PARENTS_CLE_BREVO_SMS` : sans elle, hors mode dev, la connexion passe par Apps Script (environ 5 s). Le mode dev est reconnu par l'empreinte de `CLE_SITE_DEV` que donne l'instantané.
- **Modifications à la main** : le déclencheur `onChange` d'Apps Script pousse un instantané au site en quelques secondes ; la tâche planifiée (Vercel Schedules) en tire un toutes les 15 minutes (filet de sécurité ; elle n'en tire pas si le dernier a moins de 10 minutes). Sans `URL_SYNCHRO_SITE` côté Apps Script et `ESPACE_PARENTS_CLE_SYNCHRO` côté Vercel, seule la tâche planifiée fait ce travail. Les opérations que l'instantané ne contient pas encore sont rejouées dessus avant de l'installer : celles de la file, et celles recopiées pendant qu'il était en route (`ep:faites`, oubliées dès qu'un instantané les contient).
- **Un seul instantané à la fois** (`exporterEtat` occupe Apps Script environ 7 s) ; après un échec, la copie vide ou le repli attendent 5 minutes avant de redemander.
- **File bloquée** : si la plus ancienne opération attend depuis plus de 30 minutes (Apps Script en panne, mal déployé…), le site refuse les nouvelles écritures (« momentanément indisponibles ») au lieu d'accepter ce qui n'arriverait pas dans le classeur ; les lectures continuent. Tout repart dès que la file passe.
- **Mêmes secrets, même code** : l'instantané donne l'empreinte de `SECRET_JETON` et du code compilé (`versionCode`). Secret différent de `ESPACE_PARENTS_SECRET_JETON` : la copie ne sert pas (sauf en mode dev). Code différent : la copie sert, avec une alerte dans le journal.
- **Conflit** (une case de mission prise à la main avant la recopie) : Apps Script refuse toute l'opération ; la personne voit un message à son prochain chargement de la page, et la copie reprend l'état du classeur.
- **Ce que la copie contient** : les onglets utiles aux fonctions du site (`exporterEtat`, `apps-script/src/Synchro.ts`), sans les colonnes inutiles des parents (seulement id, noms, e-mail, téléphone, cases) ; les inscriptions, pointages et missions à partir du lundi de la semaine précédente. La base Upstash doit rester en Europe.
- **Repli** : sans copie (base vide, Redis en panne, format ou secret différent), ou pour une semaine plus ancienne que la copie (`getSemainePeri`, `getPointage`), le relais appelle Apps Script comme avant. `ESPACE_PARENTS_HYBRIDE` (vide ou autre que `on`) coupe tout le modèle hybride. Avec `on` mais une pièce manquante (secret, Redis introuvable), le modèle reste éteint et le journal le dit (`hybride-incomplet`).
- **Voir quel chemin a répondu** : en-tête `Server-Timing` de `/api/espace-parents` dans l'onglet Réseau du navigateur : `hybride;dur=…` ou `apps-script;dur=…`.
- **Une seule règle à retenir** : toute modification d'Apps Script qui touche une fonction du site doit être **déployée côté Apps Script ET côté site** (le site embarque le code compilé). Si le format de l'instantané ou des opérations change, augmenter `PROTOCOLE_SYNCHRO` (`Synchro.ts`) et `PROTOCOLE` (`moteur.ts`) ensemble : tant que les deux ne sont pas égaux, le site passe par Apps Script.

### Clés Redis

Préfixe `ep` (variable `ESPACE_PARENTS_PREFIXE_REDIS` pour partager une base entre deux environnements) : `ep:meta` (instantané en cours), `ep:g<n>:<onglet>` (lignes ; `ep:generation` compte les générations), `ep:version` (change à chaque modification de la copie : chaque instance Vercel garde la dernière copie lue tant qu'il ne bouge pas), `ep:seq` et `ep:file` (opérations à recopier), `ep:faites` (déjà recopiées, en attente d'un instantané qui les contient), `ep:refus:<empreinte>` (messages, 30 jours), `ep:cache:<clé>` (codes de connexion, et `site|pause-instantane`), `ep:verrou:<nom>` (`ecriture`, `envoi`, `instantane`, `connexion:…`), `ep:marque:alerte:<étape>` (alertes Slack déjà envoyées). Vider la base n'est pas grave : le site repasse par Apps Script et tire un nouvel instantané. **Seule perte possible : les opérations de la file pas encore recopiées** (regarder `ep:file` avant).

### Surveiller

**Les alertes graves arrivent sur Slack**, dans le canal du périscolaire : le site les poste lui-même avec `ESPACE_PARENTS_SLACK_WEBHOOK` (même adresse que `SLACK_WEBHOOK_PERI` d'Apps Script, en Production seulement). C'est le site qui prévient, pas Apps Script : la file bloquée arrive justement quand Apps Script ne répond plus. Chaque alerte n'est envoyée qu'une fois par période (2 h pour la file bloquée, 12 h pour les autres : marque `ep:marque:alerte:…` dans Redis), puis rappelée si le problème dure. La fin d'un blocage de la file est annoncée (`hybride-file-repartie`). Aucun numéro, nom ni jeton dans les messages.

Les journaux Vercel de `/api/espace-parents` et `/api/espace-parents/synchro` notent toutes les étapes, préfixées `[espace-parents]` (jamais les numéros ni les jetons). Celles qui demandent d'agir sont écrites en **erreur** (filtre « Error ») ; toutes, sauf `synchro-refusee`, partent aussi sur Slack. En Hobby, Vercel ne garde qu'**une heure** de journaux : `npx vercel logs --since 59m`.

| Étape | Signification | Que faire |
| --- | --- | --- |
| `hybride-incomplet` | `ESPACE_PARENTS_HYBRIDE=on`, mais le modèle ne peut pas démarrer : tout passe par Apps Script (statut 1 = `ESPACE_PARENTS_SECRET_JETON` manquant, 2 = code d'Apps Script absent du build, 3 = Redis introuvable) | 3 : vérifier les variables Redis (`KV_REST_API_URL`/`TOKEN` ou `UPSTASH_REDIS_REST_URL`/`TOKEN`, sans préfixe), et redéployer **après** les avoir ajoutées |
| `hybride-acces-refuse` | Apps Script refuse la clé du site : aucun instantané | Vérifier `ESPACE_PARENTS_CLE` (`CLE_SITE` du script) |
| `hybride-file-bloquee` | Les écritures n'arrivent plus dans le classeur depuis plus de 30 min (statut = minutes) ; le site les refuse | Vérifier le déploiement Apps Script et `ESPACE_PARENTS_URL_SCRIPT`, `ESPACE_PARENTS_CLE` |
| `hybride-apps-script-trop-ancien` | Apps Script ne connaît pas `exporterEtat` ou `appliquerOperations` | Déployer la nouvelle version d'Apps Script |
| `hybride-secret-jeton-different` | `ESPACE_PARENTS_SECRET_JETON` ≠ `SECRET_JETON` du script : la copie ne sert pas | Recopier `SECRET_JETON` dans Vercel |
| `hybride-version-differente` | Le site et Apps Script n'ont pas le même code compilé | Déployer le même commit des deux côtés |
| `synchro-refusee` (pas sur Slack : l'adresse est publique, n'importe qui peut l'appeler) | `/api/espace-parents/synchro` appelé sans la bonne clé (statut 401) : `fonction` dit `synchro POST` (Apps Script) ou `synchro GET` (tâche planifiée) | POST : `ESPACE_PARENTS_CLE_SYNCHRO` doit valoir `CLE_SYNCHRO_SITE`. GET : vérifier `CRON_SECRET` (16 caractères au moins) |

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
| `ESPACE_PARENTS_HYBRIDE` | `on` pour le modèle hybride | `on` (copie en mémoire sans Redis) ou vide |
| `ESPACE_PARENTS_SECRET_JETON` | Propriété `SECRET_JETON` du script, à l'identique (sinon la copie ne sert pas) | N'importe quelle longue valeur avec `CLE_SITE_DEV` (il faudra se reconnecter) ; avec `CLE_SITE`, le vrai `SECRET_JETON` |
| `ESPACE_PARENTS_CLE_SYNCHRO` | Propriété `CLE_SYNCHRO_SITE` du script | Inutile (Apps Script ne peut pas joindre localhost) |
| `ESPACE_PARENTS_CLE_BREVO_SMS` | Clé API Brevo des SMS (comme `CLE_API_BREVO` du script) | Inutile en mode dev |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` (ou `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) | Posées par l'intégration Upstash du Marketplace (les `KV_…`) ; sans préfixe ajouté | Vides : copie en mémoire |
| `ESPACE_PARENTS_PREFIXE_REDIS` | Vide (`ep`) | Vide ; un autre préfixe pour partager une base entre deux environnements |
| `ESPACE_PARENTS_SLACK_WEBHOOK` | La même adresse que `SLACK_WEBHOOK_PERI` du script (alertes graves, voir « Surveiller ») ; **Production seulement**, sinon les essais écriraient dans le canal | Vide (aucune alerte depuis `bun run dev`) |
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

Ouvrir http://localhost:4321/espace-parents. Se connecter avec un numéro du banc (`tests/banc.mjs`, `TELEPHONES` : par exemple `06 00 00 01 01` pour un salarié, `06 00 00 00 02` pour un parent) et le code `000000`.

Pour essayer le modèle hybride en local, ajouter `ESPACE_PARENTS_HYBRIDE=on` et `ESPACE_PARENTS_SECRET_JETON=` (une longue valeur au hasard) : sans Redis, la copie est gardée en mémoire tant que `bun run dev` tourne. Il faut alors la clé `CLE_SITE_DEV` (ou `cle-banc-dev`) : avec un secret inventé, seul le mode dev accepte la copie, et il faut se reconnecter (code `000000`). Avec `CLE_SITE`, mettre le vrai `SECRET_JETON`. L'adresse doit être celle d'un déploiement qui connaît `exporterEtat` (code à jour).

La première ouverture passe par Apps Script et tire l'instantané ; les suivantes répondent depuis la copie (`Server-Timing: hybride`). Apps Script ne peut pas joindre `localhost` : pour voir une modification faite à la main, relancer `bun run dev` (la copie repart de zéro), ou faire le travail de la tâche planifiée avec `CRON_SECRET` posé dans `.env` (après 10 minutes, sinon l'instantané est jugé récent) :

```bash
curl -H "Authorization: Bearer <CRON_SECRET>" http://localhost:4321/api/espace-parents/synchro
```

Les essais automatiques (`bun run test`) compilent `apps-script/` et font tourner le modèle hybride face au banc : mêmes vues qu'Apps Script, écritures recopiées dans le faux classeur, conflits, connexion (`tests/espace-parents-hybride.test.ts`).

## Mise en ligne

**Apps Script d'abord, le site ensuite**, et le même commit des deux côtés (le détail côté Apps Script est dans `apps-script/docs/mise-en-prod.md`) :

1. pousser le script (`npm run push`, qui écrit aussi `dist/Version.js`) et lancer `installerSite`, puis poser `URL_SYNCHRO_SITE` ;
2. tester avec un déploiement d'essai, puis mettre à jour le déploiement public de l'école (dans l'éditeur, compte de l'école) ;
3. poser **toutes** les variables Vercel de Production du tableau ci-dessus : `ESPACE_PARENTS_URL_SCRIPT`, `ESPACE_PARENTS_CLE`, `ESPACE_PARENTS_HYBRIDE=on`, `ESPACE_PARENTS_SECRET_JETON`, `ESPACE_PARENTS_CLE_SYNCHRO`, `ESPACE_PARENTS_CLE_BREVO_SMS`, `ESPACE_PARENTS_SLACK_WEBHOOK`, `CRON_SECRET`, et Upstash (Storage → Upstash Redis, région Europe) ;
4. mettre ce site en ligne **après** l'ajout des variables (sinon redéployer), puis lancer `synchroniserSite` dans l'éditeur : il doit répondre « Instantané envoyé au site. ». Dans l'onglet Réseau, un rechargement de la page doit montrer `Server-Timing: hybride`, et le filtre « Error » des journaux doit rester vide ;
5. **vérifier la tâche planifiée** après une demi-heure : `npx vercel schedules executions list espace-parents-synchro` doit montrer des passages `succeeded` toutes les 15 minutes (voir « Surveiller ») ;
6. faire renvoyer l'ancienne adresse de l'appli (celle déjà diffusée aux familles) vers `/espace-parents`.
