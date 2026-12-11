# Les formulaires du site et Brevo

Les trois formulaires du site (contact, demande d’inscription, lettre d’information) envoient leurs données à **Brevo**. Brevo prévient l’école par e-mail, envoie un accusé de réception au visiteur et l’enregistre comme contact. Les e-mails sont rédigés dans des **modèles Brevo** : l’équipe peut les modifier sans toucher au code.

Ce guide dit **quoi configurer dans Brevo**, **où reporter les numéros** et **que faire quand quelque chose ne marche pas**.

## Ce que font les formulaires

| Formulaire | Page | Notification à l’école | Accusé de réception au visiteur | Liste Brevo | Lettre d’information |
| --- | --- | --- | --- | --- | --- |
| Contact | `contact-petons` | Oui | Oui | « Contact site » | Double confirmation, **seulement si la case est cochée** |
| Demande d’inscription | `inscriptions-petons` | Oui | Oui | « Demandes d’inscription » | Double confirmation, **seulement si la case est cochée** |
| Lettre d’information | `actualites-petons` | Non | Non (le mail de confirmation en tient lieu) | « Lettre d’information » | Double confirmation, toujours |

- La **double confirmation** : le visiteur reçoit un e-mail avec un lien. Il n’est abonné à la lettre qu’après avoir cliqué. Il arrive alors sur la page `lettre-confirmee`.
- La case « Je souhaite recevoir la lettre d’information des Petons » n’est **jamais cochée d’avance**.
- **Règle : la notification à l’école est indispensable, le reste se fait au mieux.** Si la notification ne part pas, le visiteur voit un message d’échec. Pour le formulaire de lettre d’information, la double confirmation est la seule étape et elle est indispensable : si elle échoue, le visiteur voit le message d’échec. Pour contact et inscription, si c’est l’enregistrement du contact, l’accusé ou la double confirmation qui échoue, le visiteur voit quand même « merci » (pour qu’il ne renvoie pas son message, ce qui doublerait la notification), et l’incident est noté dans les journaux (voir plus bas).
- **Repli sur la messagerie** : quand l’envoi échoue, la page affiche « L’envoi n’a pas abouti » avec les boutons « Ouvrir ma messagerie » et « Copier le message ». Le visiteur garde ainsi un moyen d’écrire à l’école. Attention : en cas de délai dépassé, Brevo a pu envoyer la notification quand même (le visiteur peut alors renvoyer son message par la messagerie, et l’école le recevra deux fois). Sans JavaScript, le formulaire ouvre directement la messagerie, comme avant.
- Les **accusés de réception** ont toujours `contact@ecolemontessorinantes.com` comme adresse de réponse (le site l’impose, quel que soit l’expéditeur choisi dans le modèle). Le visiteur peut donc répondre à l’accusé, par exemple pour joindre son CV.
- Les **notifications** ont comme adresse de réponse celle du visiteur : « Répondre » dans la boîte de l’école écrit directement à la personne.

## Candidatures et stages

Sur la page Contact, les sujets « Postuler dans l’équipe » et « Demander un stage » affichent des champs en plus (disponibilités, CV, lien). Ils passent par une route à part, `/api/candidature` : le formulaire des parents garde ses propres limites et ses propres réglages.

| | Règle |
| --- | --- |
| CV | PDF seulement, 3 Mo au plus, sans mot de passe. Joint à l’e-mail de l’école, sous le nom `CV-AAAA-MM-JJ.pdf`. Jamais dans l’accusé de réception |
| Lien | Une seule adresse en `https`, sans identifiant, port ni adresse IP |
| Fiche Brevo | Ajoutée à la liste « Candidatures ». **Les champs `CANDIDAT_*` d’une personne déjà dans la liste ne sont jamais modifiés par le site** : l’e-mail le signale, et la mise à jour se fait à la main |
| Conservation | 2 ans (annoncé sous le formulaire) |

### Ce que fait le dirigeant

- Ouvrir les CV dans l’**aperçu de Gmail**, sans les télécharger. Ne jamais déposer un CV sur VirusTotal : les fichiers y sont partagés avec des tiers.
- **Avant toute venue à l’école : vérifier l’identité, les diplômes et l’honorabilité.** Figurer dans la liste ne prouve rien : n’importe qui peut remplir le formulaire.
- Lire `CANDIDAT_NOM` et `CANDIDAT_TELEPHONE`, pas `NOM_COMPLET` ni `TELEPHONE`, que les formulaires des parents peuvent modifier. Ces champs restent **déclarés par la personne, et non vérifiés**.
- **« Déjà dans la liste » avec un autre numéro : n’appeler que le numéro déjà connu**, jamais celui du message. Quelqu’un peut se faire passer pour un remplaçant. Si deux fiches portent le même nom, vérifier avant d’appeler l’une ou l’autre.
- Deux fois par an : supprimer les dossiers de plus de 2 ans (`DATE_CANDIDATURE`) dans Brevo **et** dans la boîte mail. Supprimer le **contact**, pas seulement son appartenance à la liste : sinon, ses anciennes réponses restent.

### Mise en service

Suivre l’ordre : l’étape 4 active les candidatures, et l’étape 3 doit exister avant. Tant que l’étape 4 n’est pas faite, les candidatures restent en mode messagerie. Le reste du site n’est pas touché.

1. Dans Brevo, créer la liste **Candidatures**, puis six attributs : `CANDIDAT_NOM`, `CANDIDAT_TELEPHONE`, `TYPE_CANDIDATURE`, `DISPONIBILITES`, `LIEN_PROFIL` (type **texte**) et `DATE_CANDIDATURE` (type **date**). Puis les **afficher sur la fiche** : ouvrir un contact, roue dentée du bloc « Informations », et glisser les six attributs dans un groupe. Brevo les cache par défaut, et la fiche ne montrerait que `NOM_COMPLET` et `TELEPHONE`, que les formulaires des parents peuvent modifier.
2. Créer un modèle d’e-mail transactionnel avec `docs/modeles-brevo/notification-candidature.html`, et recoller `accuse-contact.html`, dont une phrase a changé. Garder l’écriture `{{ params.… }}` : avec l’ancien langage de modèle, Brevo ignore les pièces jointes sans rien signaler.
3. Dans Vercel, **Firewall**, créer une règle de limitation : 5 envois en 10 minutes par adresse IP, sur `/api/formulaire` et `/api/candidature`. C’est la seule limite au nombre d’envois.
4. Reporter les deux numéros dans `src/data/brevo.ts` (`candidatures`), puis redéployer.
5. Dans l’administration Google, Gmail, **Sécurité** : mettre en quarantaine les pièces jointes chiffrées ou contenant des scripts.
6. Dans Brevo, garder les journaux d’e-mails 3 mois, sans aperçus. Demander au support si les pièces jointes sont conservées.
7. Activer la double authentification sur Brevo et sur la messagerie.
8. Faire un envoi réel sur la prévisualisation, avec des candidats fictifs : PDF léger, PDF de presque 3 Mo, stage, puis une seconde candidature avec le même e-mail et un autre téléphone (la fiche ne doit pas changer). Vérifier que le CV s’ouvre, qu’un message contenant `{{ params.email }}` s’affiche tel quel, et que la même adresse en majuscules est reconnue. Puis supprimer les fiches de test.

## Configurer Brevo, pas à pas

À faire une fois, dans l’ordre. Tant que les étapes 5 et 6 ne sont pas faites, **rien n’est envoyé à Brevo** et les formulaires restent en mode messagerie : on peut donc publier le site avant d’avoir fini.

### 1. Authentifier le domaine et valider l’expéditeur

1. Dans Brevo, ouvrir **Expéditeurs, domaines et IP dédiées → Domaines**, ajouter **ecolemontessorinantes.com** et suivre les consignes pour authentifier le domaine (Brevo indique les enregistrements à ajouter chez l’hébergeur du nom de domaine).
2. Dans la même rubrique, ajouter et valider l’expéditeur **contact@ecolemontessorinantes.com**.

Sans cela, les e-mails risquent d’arriver en courrier indésirable, voire de ne pas arriver.

### 2. Créer les trois listes

Dans les contacts de Brevo, créer trois listes :

- **Contact site**
- **Demandes d’inscription**
- **Lettre d’information**

Noter le **numéro** de chaque liste (colonne **ID**).

### 3. Créer les attributs de contact

Dans **Contacts → Paramètres → Attributs**, créer cinq attributs de type **texte**, avec exactement ces noms (majuscules et tiret bas compris) :

| Attribut | Rempli par |
| --- | --- |
| `NOM_COMPLET` | contact et inscription |
| `TELEPHONE` | contact et inscription |
| `STRUCTURE` | contact |
| `RENTREE_SOUHAITEE` | inscription |
| `TRANCHE_AGE` | inscription |

**Attention : un attribut inconnu de Brevo fait échouer l’enregistrement du contact.** L’école est quand même prévenue, mais le visiteur n’est pas ajouté à la liste. Un champ laissé vide n’est pas envoyé : il n’efface pas une valeur déjà connue.

### 4. Créer les modèles

Les modèles de la V1, aux couleurs du site, sont prêts dans `docs/modeles-brevo/` : un fichier HTML par modèle, à coller dans l’éditeur HTML de Brevo (« Coder votre propre modèle »), et le logo `logo-email.png`, à téléverser dans Brevo puis à référencer à la place de `logo-email.png`. Pour les modifier, changer `docs/modeles-brevo/generer.ts` puis lancer `bun docs/modeles-brevo/generer.ts`.

Créer **quatre modèles d’e-mail transactionnel** (les deux notifications et les deux accusés de réception) **et un modèle de double confirmation** (double opt-in ; type de modèle à confirmer dans Brevo), et noter le **numéro** de chacun. Dans le texte, chaque information du visiteur s’écrit avec des doubles accolades, par exemple `{{ params.nom }}`.

| Modèle | Destinataire | Informations disponibles |
| --- | --- | --- |
| Notification contact | l’école | `nom`, `email`, `telephone`, `structure`, `sujet`, `message`, `lettre` |
| Accusé de réception contact | le visiteur | `sujet` |
| Notification inscription | l’école | `nom`, `email`, `telephone`, `rentree`, `age`, `message`, `lettre` |
| Accusé de réception inscription | le visiteur | `age` |
| Double confirmation | le visiteur | aucune (voir ci-dessous) |

- **Les accusés de réception n’ont pas d’autre information** que `sujet` (contact) ou `age` (inscription), et ces deux valeurs viennent de listes fermées. C’est voulu : l’adresse du destinataire est saisie par le visiteur, donc l’accusé peut partir vers n’importe quelle adresse. S’il reprenait ce que le visiteur a écrit (nom, message…), le formulaire pourrait servir à envoyer un texte choisi à un tiers, depuis l’adresse de l’école. Le modèle d’accusé doit donc rester un texte fixe (« Nous avons bien reçu votre demande… ») ; ne pas y mettre le nom ni le message. Les notifications à l’école, elles, gardent toutes les informations.
- `sujet` est le libellé lisible choisi par le visiteur (« Postuler dans l’équipe », « Organiser une visite »…).
- `lettre` vaut `oui` ou `non` : la case « lettre d’information » était-elle cochée ?
- `rentree` et `age` sont les réponses du formulaire d’inscription (`rentree` n’existe que dans la notification). Ils sont vides si le visiteur n’a rien indiqué.
- Exemple de début de notification de contact :

  ```
  Nouveau message de {{ params.nom }} ({{ params.email }})
  Téléphone : {{ params.telephone }}
  Structure : {{ params.structure }}
  Sujet : {{ params.sujet }}
  Lettre d’information demandée : {{ params.lettre }}
  ```

- **Retours à la ligne du message.** Dans le modèle, mettre `{{ params.message }}` dans un bloc dont le style contient `white-space: pre-line`, sinon le message s’affiche sur une seule ligne :

  ```html
  <div style="white-space: pre-line;">{{ params.message }}</div>
  ```

- **Accusé de réception de contact.** Il sert aussi aux candidatures et aux stages. Il peut rappeler qu’on peut envoyer un CV en répondant : la réponse arrive à `contact@ecolemontessorinantes.com`.
- **Double confirmation.** Le modèle doit contenir un **bouton (ou un lien) dont l’adresse est `{{ params.DOIurl }}`**. Brevo remplace cette adresse par le lien de confirmation propre à chaque personne. Sans elle, personne ne peut confirmer son abonnement.

**Espace parents : demande pour rejoindre un cercle.** Un sixième modèle transactionnel, `docs/modeles-brevo/demande-cercle.html`, prévient le coordinateur d’un pôle quand un parent demande à rejoindre un de ses cercles (rubrique Gouvernance de l’Espace parents). Son objet est dans le modèle : `Espace parents : {{ params.parent }} demande à rejoindre le cercle {{ params.cercle }}`. Le destinataire vient du classeur (jamais d’une saisie), et « Répondre » écrit au parent quand son e-mail est connu.

| Modèle | Destinataire | Informations disponibles |
| --- | --- | --- |
| Demande de cercle | le coordinateur du pôle | `coordinateur`, `parent`, `parent_id`, `cercle`, `cercle_code`, `pole`, `email_parent` (vide si le parent n’a pas d’e-mail dans le classeur : le modèle le dit avec `{% if params.email_parent %}`) |

Son numéro va dans `modelesEspaceParents.demandeCercle` (`src/data/brevo.ts`), à part des autres : tant qu’il vaut `0`, les formulaires marchent, seul ce courriel ne part pas.

### 5. Reporter les numéros dans le code

Ouvrir `src/data/brevo.ts` et remplacer les `0` par les numéros relevés. Exemple (numéros inventés) :

```ts
export const brevo: ConfigBrevo = {
  ecole: { email: contact.email, nom: 'Les Petons dans l’Herbe' },
  listes: { contact: 4, inscription: 5, lettre: 6 },
  modeles: {
    notificationContact: 11,
    accuseContact: 12,
    notificationInscription: 13,
    accuseInscription: 14,
    confirmationLettre: 15,
  },
  pageConfirmationLettre: 'lettre-confirmee',
};
```

Un `0` signifie « pas encore configuré » : tant qu’il en reste un, le site répond « service indisponible » et les formulaires restent en mode messagerie. Ne rien changer d’autre dans ce fichier. Ces numéros ne sont pas secrets.

### 6. Créer la clé API et la ranger dans Vercel

1. Dans Brevo, créer une **clé API dédiée**, nommée « site ecolemontessorinantes.com ». La copier tout de suite, par précaution.
2. Dans Vercel, ouvrir le projet, **Settings → Environment Variables**, et ajouter **`BREVO_API_KEY`** avec cette valeur, pour **Production** et **Preview**.
3. **Redéployer** le site (une variable ajoutée n’est prise en compte qu’au déploiement suivant).
4. Vérifier dans Brevo (**Sécurité → IP autorisées**) que le **blocage des adresses IP inconnues est désactivé**. Les adresses IP de Vercel ne sont pas prévisibles (à confirmer) : si le blocage est actif, Brevo risque de refuser les envois du site. L’existence de cette option dans le compte de l’école reste à confirmer.

Ne jamais écrire la clé dans le code, dans un message ou dans un fichier envoyé au dépôt.

## Tester en local

1. Copier `.env.example` en `.env` et y coller une clé API Brevo (`BREVO_API_KEY=…`). Le fichier `.env` n’est pas envoyé au dépôt.
2. Lancer `bun run dev`, puis ouvrir http://localhost:4321.
3. Envoyer **chaque formulaire** avec une adresse de test que vous pouvez lire : contact, inscription (une fois case cochée, une fois non cochée), lettre.
4. Vérifier :
   - l’école reçoit la notification, et « Répondre » écrit bien à l’adresse de test ;
   - l’adresse de test reçoit l’accusé de réception, et « Répondre » écrit à `contact@ecolemontessorinantes.com` ;
   - le contact apparaît dans la bonne liste de Brevo, avec ses attributs ;
   - la lettre : le mail de confirmation arrive, et le clic mène à la page « lettre confirmée ».

Le temps est mesuré par le navigateur depuis l’ouverture de la page (pas par l’horloge du serveur ni de l’ordinateur). Si l’on clique sur « Envoyer » moins de 3 secondes après l’ouverture, le site attend le temps restant avant d’envoyer : le bouton affiche « Envoi en cours… » un instant de plus, sans autre conséquence.

## Que se passe-t-il si…

| Situation | Ce que voit le visiteur | Ce qu’il faut savoir |
| --- | --- | --- |
| **La configuration est incomplète** (clé absente, un numéro à `0`) | « L’envoi n’a pas abouti » + repli messagerie | La route répond 503. C’est l’état normal avant les étapes 5 et 6. |
| **Brevo est en panne ou refuse l’étape indispensable** (clé invalide, IP refusée, modèle supprimé…) : la notification pour contact et inscription, la double confirmation pour la lettre | « L’envoi n’a pas abouti » + repli messagerie | La route répond 502. Le plus souvent, la notification n’est pas partie (contact et inscription) ou le mail de confirmation n’est pas parti (lettre). Mais si Brevo a seulement répondu trop lentement (délai de 8 secondes), l’envoi a pu aboutir quand même : vérifier dans l’historique des envois de Brevo avant de refaire quoi que ce soit. |
| **Brevo échoue après la notification** (contact, accusé ou double confirmation), pour contact et inscription uniquement | « Merci », comme si tout allait bien | L’école a reçu la notification. L’incident est dans les journaux : le contact ou l’accusé est à refaire à la main. |
| **Un robot remplit le formulaire** (champ caché rempli, ou envoi trop rapide) | « Merci » | Rien n’est envoyé (« envoi trop rapide » : durée de moins de 3 secondes, mesurée dans le navigateur, absente ou invalide). Le robot ne sait pas qu’il a été repéré. Une ligne `antispam` est notée dans les journaux. |
| **Le message contient un lien ou une adresse de site** | Une alerte rouge sous le champ du message (« Votre message n’est pas parti : … le formulaire n’accepte pas les liens… »), le champ est encadré et le curseur y revient | Rien n’est envoyé à Brevo (la route répond 422). Contrairement au robot, le visiteur est prévenu : une personne retire le lien et renvoie, ou écrit à l’adresse indiquée. Une ligne `refus-lien` est notée dans les journaux. Voir « Protection contre le spam ». |
| **Le message dépasse la taille permise** ou un champ est invalide | « L’envoi n’a pas abouti » + repli messagerie | Les limites sont les mêmes que celles des champs de la page. |

Pour les candidatures, s’ajoutent :

| Situation | Ce que voit le visiteur | Ce qu’il faut savoir |
| --- | --- | --- |
| **CV ou lien refusé** | Une alerte rouge sous le champ concerné, sans perdre le reste | Route 422. Journaux : `refus-cv-type`, `refus-cv-taille`, `refus-cv-chiffre`, `refus-lien-profil` |
| **Brevo ne répond pas à temps** | « Votre candidature est peut-être déjà partie » | Route 504. Vérifier dans Brevo si l’e-mail est parti |
| **La fiche n’a pas pu être créée** (attribut absent, par exemple) | « Merci » | L’e-mail et le CV sont arrivés, mais la personne n’est pas dans la liste : l’ajouter à la main. Journaux : `contact` |
| **La liste n’a pas pu être lue** | « Merci » | L’e-mail demande d’ajouter la fiche à la main. Journaux : `lecture` |

### Lire les journaux dans Vercel

Dans Vercel, ouvrir le projet, **Logs**, et chercher **`[formulaire]`**. Chaque ligne ressemble à :

```
[formulaire] {"formulaire":"contact","etape":"accuse","statut":400}
```

- `formulaire` : `contact`, `inscription` ou `lettre`.
- `etape` : ce qui a échoué : `notification`, `contact`, `accuse`, `confirmation`, `antispam` (robot écarté en silence), ou `refus-lien` (message contenant un lien, refusé avec explication au visiteur).
- `statut` : le code de réponse de Brevo (`null` s’il n’y en a pas : Brevo n’a pas répondu à temps, ou c’est un robot).

Les journaux ne contiennent **jamais** de nom, d’adresse ni de message : seulement ces trois informations. Pour retrouver une demande qui n’a pas abouti, consulter l’historique des envois dans Brevo ou demander à la personne de renvoyer son message.

Codes à connaître (indicatifs, ceux de Brevo) : `401` ou `403` clé API invalide ou adresse IP refusée ; `400` informations refusées (souvent un attribut non créé à l’étape 3) ; `404` numéro de liste ou de modèle inexistant ; `null` pas de réponse de Brevo (délai de 8 secondes dépassé).

## Protection contre le spam

Deux protections, toutes gratuites et invisibles pour un visiteur ordinaire (logique : `src/lib/formulaires/validation.ts` et `antispam.ts`) :

| Protection | Arrête | Ce que voit l’expéditeur |
| --- | --- | --- |
| Champ caché et durée minimale de 3 secondes | Les robots simples, qui remplissent tous les champs ou envoient sans ouvrir la page | « Merci » (rien n’est envoyé) |
| **Pas de lien dans les textes libres** (nom, structure, rentrée souhaitée, message) : `http://`, `www.`, `exemple.com`, `wa.me/…` | La publicité envoyée depuis de vrais navigateurs (les spams de novembre 2026 contenaient tous un lien) | Une alerte rouge sous le champ du message |

- Une **adresse e-mail** dans le message n’est pas un lien : elle est acceptée.
- **Conséquence pour l’école** : un partenaire ne peut pas coller l’adresse de son site dans le formulaire. Le message d’explication l’invite à la retirer ou à écrire par sa messagerie. Un candidat a un champ réservé pour son lien.
- **Mesurer l’effet** : dans les journaux Vercel, compter les lignes `refus-lien`. Si de vrais visiteurs se plaignent, la liste des extensions reconnues est dans `src/lib/formulaires/antispam.ts`.
- Le **téléphone** n’est pas contrôlé : le champ est facultatif, un spammeur le laisse vide, et un format imposé gênerait les parents (deux numéros, « le soir »…).

**Si le spam continue** (messages sans lien), l’étape suivante est un captcha invisible, **Cloudflare Turnstile** : gratuit, sans case à cocher ni image à déchiffrer dans la plupart des cas, sans cookie publicitaire. Il demande un compte Cloudflare (gratuit), une clé publique dans les pages, une clé secrète dans Vercel (comme `BREVO_API_KEY`) et une mention dans le texte sous les formulaires. La limitation du nombre d’envois par adresse IP se règle dans le pare-feu de Vercel : voir « Candidatures et stages », « Mise en service ».

## Hébergement Docker / nginx

Le site publié par Vercel contient une petite partie serveur : les routes `/api/formulaire` et `/api/candidature`. Les pages, elles, restent du HTML statique, construit dans `dist/client`.

L’image **Docker/nginx** (`Dockerfile.vercel`) ne copie que ces pages statiques : elle n’a **pas de partie serveur**. Les formulaires y fonctionnent donc en **mode messagerie** (le visiteur voit « L’envoi n’a pas abouti » et utilise « Ouvrir ma messagerie »). C’est voulu : le visiteur peut toujours écrire par sa messagerie, mais rien n’est envoyé à Brevo.

## Points à surveiller

### Le HTML dans les textes des visiteurs

**Brevo neutralise lui-même** le contenu des `params` : le site envoie donc les textes tels quels. Vérifié par un envoi réel le 31 décembre 2026. Le site les neutralisait aussi, et `Tom & Jerry` s’affichait `Tom &amp; Jerry`.

Un visiteur ne peut donc pas glisser de code HTML dans un e-mail, **à condition de ne jamais écrire `| safe`** (ni un autre filtre qui désactive cette protection) après un `params` dans un modèle Brevo.

Après toute modification des modèles, envoyer un message contenant `Tom & Jerry <3 "bonjour" <b>gras</b>` : il doit s’afficher exactement ainsi, sans texte en gras.

### Premier test réel (prévisualisation Vercel)

À faire une fois, sur le déploiement de prévisualisation (la clé `BREVO_API_KEY` doit être définie pour l’environnement Preview) :

- [ ] Les adresses des pages (par exemple `/contact-petons`), `/` et `/api/formulaire` répondent (cette dernière avec un `GET` : 405, c’est normal).
- [ ] Le contrôle d’origine accepte les vrais envois. **Si chaque envoi aboutit au repli messagerie et que les journaux montrent un 403**, l’adresse du site vue par la fonction n’est pas celle du navigateur (par exemple derrière un domaine personnalisé ou un proxy) : prévenir Philippe, la comparaison est dans `src/lib/formulaires/requete.ts` (`origineDuSite`).
- [ ] Double confirmation pour une **adresse déjà abonnée** à la lettre : noter ce que Brevo répond (erreur, ou nouveau mail de confirmation) et vérifier que le visiteur voit un message cohérent.
- [ ] Brevo accepte les **paramètres vides** (téléphone, structure, rentrée, âge laissés vides) sans refuser l’envoi.
- [ ] **Caractères spéciaux dans les objets d’e-mail** : si l’objet d’un modèle utilise `{{ params.* }}` (par exemple `{{ params.sujet }}`), vérifier que `’`, `&`, `<` s’affichent correctement et ne sont pas neutralisés deux fois dans l’objet.
- [ ] **Durée de la fonction** (Fluid compute / `maxDuration` dans Vercel) : une fonction qui s’arrête avant la fin (504) alors que la notification est déjà partie ferait croire à un échec ; chaque appel Brevo est limité à 8 secondes, la durée maximale de la fonction doit être supérieure au total des appels en série (jusqu’à environ 24 secondes : notification, contact, confirmation ; environ 62 secondes pour une candidature avec CV).

### Prérequis avant la mise en ligne

- [ ] Domaine **ecolemontessorinantes.com** authentifié dans Brevo (étape 1).
- [ ] Restriction par adresses IP de la clé API **désactivée** (étape 6). L’existence de cette option dans le compte de l’école est à confirmer.
- [ ] Numéros reportés dans `src/data/brevo.ts` et `BREVO_API_KEY` ajoutée dans Vercel, puis site redéployé.
- [ ] Premier test réel des trois formulaires, y compris la vérification du HTML ci-dessus.

### Durée de conservation

Les mentions sous les formulaires annoncent une conservation des informations **3 ans après le dernier échange** (durée validée par l’école le 9 octobre 2026). Elle doit rester identique dans les mentions du site et dans la pratique : purger ou anonymiser les contacts plus anciens dans Brevo, ou modifier les mentions des pages si la durée change.

### Hors périmètre

Une page complète de politique de confidentialité et mentions légales et un CAPTCHA ne sont pas en place. Pour ce dernier, voir « Protection contre le spam ».
