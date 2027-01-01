// Modèle hybride de l'Espace parents : le site répond depuis sa copie du classeur (Redis), puis recopie
// ses écritures dans le vrai classeur en arrière-plan. Voir docs/espace-parents.md.
//
//  - Lecture (chargerTout, getPeri…) : le code d'Apps Script tourne sur la copie (moteur.ts). Aucun appel à Google.
//  - Écriture (inscrire, changerPresence…) : sous un verrou partagé, même chose, puis les lignes changées vont
//    dans la copie et l'opération dans la file. La page a sa réponse ; la file part ensuite vers Apps Script
//    (appliquerOperations), après la réponse (waitUntil).
//  - Instantané : Apps Script pousse la copie après toute modification à la main (et le site la tire toutes les
//    15 minutes). Les opérations encore dans la file sont rejouées dessus avant de l'installer.
//
// C'est le seul chemin : les fonctions de la page ne sont jamais appelées sur Apps Script (seules la gestion des
// missions, exporterEtat et appliquerOperations le sont). Si la copie ne peut pas servir (Redis en panne, secret
// ou format différent…), la page reçoit « momentanément indisponible » et c'est écrit dans les journaux.
import crypto from 'node:crypto';
import type { Magasin, Operation } from './magasin';
import {
  PROTOCOLE, appliquerChangements, depuisSynchro, formaterDate, rejouerMutations,
  type EtatSynchro, type Meta, type Moteur, type RequeteReseau,
} from './moteur';

type Corps = { ok: true; resultat: unknown } | { ok: false; erreur: string };

export interface DependancesHybride {
  readonly magasin: Magasin;
  readonly moteur: Moteur;
  /** SECRET_JETON d'Apps Script : les jetons sont vérifiés et signés ici comme là-bas. */
  readonly secretJeton: string;
  /** Appelle une fonction d'Apps Script (doPost avec la clé du site). null : injoignable. */
  readonly appeler: (fonction: string, args: unknown[]) => Promise<Corps | null>;
  /** Continue un travail après la réponse (waitUntil de Vercel). */
  readonly attendre: (travail: Promise<unknown>) => void;
  readonly journal: (evenement: { fonction: string; etape: string; statut: number | null }) => void;
  /** Clé du site (ESPACE_PARENTS_CLE) : comparée à l'empreinte de CLE_SITE_DEV de l'instantané (mode dev). */
  readonly cleSite?: string;
  /** Clé API Brevo pour les SMS de connexion. Indispensable hors mode dev. */
  readonly cleBrevo?: string;
  /** Pour envoyer le SMS (API Brevo). */
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

export const LECTURES = new Set(['chargerTout', 'getPeri', 'getPointage', 'getSemainePeri']);
export const ECRITURES = new Set([
  'inscrire', 'desinscrire', 'commenterInscription', 'changerPresence', 'copierSemaine', 'enregistrerPointages', 'demanderCercle',
  'repondreDemandeCercle',
]);
export const CONNEXION = new Set(['demanderCodeConnexion', 'validerCodeConnexion']);

const OCCUPE = 'Beaucoup de monde en même temps, réessayez dans un instant.';
const ECHEC_ECRITURE = 'L’enregistrement n’a pas pu se faire. Rechargez la page et réessayez.';
const FILE_BLOQUEE = 'Les inscriptions sont momentanément indisponibles. Réessayez un peu plus tard.';
const INDISPONIBLE = 'L’Espace parents est momentanément indisponible. Réessayez un peu plus tard.';
const indisponible = (): Corps => ({ ok: false, erreur: INDISPONIBLE });

/** Au-delà, la file ne part plus (Apps Script en panne, mal déployé…) : on n'y ajoute plus rien. */
export const FILE_BLOQUEE_MS = 30 * 60_000;
/**
 * Après un instantané impossible, les demandes ordinaires (copie vide) attendent avant de réessayer : sans copie,
 * Apps Script serait rappelé à chaque appel (environ 7 s à chaque fois). Court, pour repartir vite quand il revient.
 */
const PAUSE_INSTANTANE_S = 60;
/** Copie vide : un appel la tire ; les autres l'attendent jusqu'à ce délai, plutôt que de répondre « indisponible ». */
export const ATTENTE_COPIE_MS = 25_000;
/** Rangé avec le cache de la connexion (ep:cache:…), sous un nom qu'Apps Script n'utilise pas. */
const CLE_PAUSE_INSTANTANE = 'site|pause-instantane';

/** Clé des messages de refus d'une personne : une empreinte de son numéro, jamais le numéro. */
export const empreinte = (telephone: string) => crypto.createHash('sha256').update(`refus|${telephone}`).digest('hex').slice(0, 32);
const sha256 = (texte: string) => crypto.createHash('sha256').update(texte).digest('hex');

/** La clé du site est CLE_SITE_DEV (son empreinte est dans l'instantané) : connexion sans SMS, code 000000. */
const modeDev = (deps: DependancesHybride, meta: Meta) => !!(meta.empreinteCleDev && deps.cleSite && sha256(deps.cleSite) === meta.empreinteCleDev);

/** Avertissements déjà écrits par cette instance (une fois suffit). */
const signales = new Set<string>();
const signalerUneFois = (deps: DependancesHybride, etape: string) => {
  if (signales.has(etape)) return;
  signales.add(etape);
  deps.journal({ fonction: 'exporterEtat', etape, statut: null });
};

/**
 * La copie peut-elle servir ? Même format qu'Apps Script, et même secret des jetons : sinon un jeton signé ici
 * serait refusé par Apps Script (et inversement), et les parents seraient déconnectés au hasard. En mode dev,
 * un secret différent est permis (il faut seulement se reconnecter).
 */
const copieUtilisable = (deps: DependancesHybride, meta: Meta): boolean => {
  if (meta.protocole !== PROTOCOLE) return false;
  if (meta.empreinteSecretJeton && sha256(deps.secretJeton) !== meta.empreinteSecretJeton && !modeDev(deps, meta)) {
    signalerUneFois(deps, 'hybride-secret-jeton-different');
    return false;
  }
  // Le site embarque une autre version du code qu'Apps Script : les règles peuvent différer. On continue, mais on le dit.
  if (meta.versionCode && deps.moteur.versionCode && meta.versionCode !== deps.moteur.versionCode) {
    signalerUneFois(deps, 'hybride-version-differente');
  }
  return true;
};

/** Jours plus anciens que la copie (la page ne les propose pas) : refusés. */
const horsFenetre = (fonction: string, args: unknown[], debut: string): boolean => {
  const date = fonction === 'getSemainePeri' || fonction === 'getPointage' ? String(args[2] ?? '') : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date < debut;
};

/** « votre inscription à « Ménage » du ven. 04/12/2026 à 18:30 », pour le message de refus. */
const libelle = (fonction: string, op: Pick<Operation, 'mutations'>): string => {
  const c = op.mutations.find((m) => m.type === 'case');
  const mission = c && c.type === 'case' ? ` à « ${c.controle.mission ?? ''} » du ${c.controle.date ?? ''} à ${c.controle.debut ?? ''}` : '';
  if (fonction === 'inscrire') return `votre inscription${mission}`;
  if (fonction === 'desinscrire') return `votre désinscription${mission}`;
  if (fonction === 'commenterInscription') return `votre commentaire${mission}`;
  if (fonction === 'enregistrerPointages') return 'un pointage du périscolaire';
  if (fonction === 'demanderCercle') return 'votre demande pour rejoindre un cercle';
  if (fonction === 'repondreDemandeCercle') return 'votre réponse à une demande pour rejoindre un cercle';
  return 'un changement d’inscription au périscolaire';
};

const messageRefus = (op: Operation, raison: string) =>
  `Désolé : ${op.libelle} (${formaterDate(new Date(op.faitLe), 'dd/MM à HH:mm')}) n’a pas pu être enregistré${['desinscrire', 'demanderCercle', 'repondreDemandeCercle'].includes(op.fonction) ? 'e' : ''} `
  + `dans le classeur. ${raison} Vérifiez et recommencez si besoin.`;

const enPause = async (deps: DependancesHybride) => !!(await deps.magasin.lireCache([CLE_PAUSE_INSTANTANE]))[CLE_PAUSE_INSTANTANE];

/**
 * La copie, prête à servir, ou null (c'est alors écrit dans les journaux). Absente (première fois, Redis vidé) :
 * « tirer » la demande tout de suite à Apps Script (quelques secondes), sauf sous le verrou des écritures.
 * Si un autre appel la tire déjà, on l'attend ; s'il échoue (pause posée), on s'arrête.
 */
const lireCopie = async (deps: DependancesHybride, fonction: string, tirer: boolean) => {
  try {
    let lu = await deps.magasin.lireEtat();
    if (!lu && tirer) {
      const fin = Date.now() + ATTENTE_COPIE_MS;
      const installe = await tirerInstantane(deps);
      lu = await deps.magasin.lireEtat();
      while (!lu && !installe && Date.now() < fin && !(await enPause(deps))) {
        await new Promise((r) => setTimeout(r, 250));
        lu = await deps.magasin.lireEtat();
      }
    }
    if (!lu) {
      deps.journal({ fonction, etape: 'hybride-sans-copie', statut: null });
      return null;
    }
    return copieUtilisable(deps, lu.etat.meta) ? lu : null;
  } catch {
    deps.journal({ fonction, etape: 'hybride-lecture-impossible', statut: null });
    return null;
  }
};

/** Réponse depuis la copie, pour toute fonction de la page (sauf la gestion des missions, voir relais.ts). */
export const traiterHybride = async (deps: DependancesHybride, fonction: string, args: unknown[]): Promise<Corps> => {
  if (CONNEXION.has(fonction)) return traiterConnexion(deps, fonction, args);
  if (!LECTURES.has(fonction) && !ECRITURES.has(fonction)) return { ok: false, erreur: 'Fonction inconnue.' };

  if (LECTURES.has(fonction)) {
    const lu = await lireCopie(deps, fonction, true);
    if (!lu) return indisponible();
    if (horsFenetre(fonction, args, lu.etat.meta.fenetre.debut)) {
      return { ok: false, erreur: `Les jours avant le ${formaterDate(new Date(`${lu.etat.meta.fenetre.debut}T12:00:00Z`), 'dd/MM')} ne sont plus affichés ici : voir le classeur.` };
    }
    if (lu.enAttente) deps.attendre(envoyerFile(deps)); // une file restée en panne repart au premier passage
    const { reponse, telephone } = deps.moteur.executer(lu.etat, fonction, args, {
      secretJeton: deps.secretJeton, avecTelephone: fonction === 'chargerTout',
    });
    if (fonction === 'chargerTout' && reponse.ok) {
      const messages = telephone ? await deps.magasin.prendreRefus(empreinte(telephone)).catch(() => []) : [];
      if (messages.length) (reponse.resultat as Record<string, unknown>).messages = messages;
    }
    return reponse;
  }

  // Écriture : tout se passe sous le verrou, sur l'état relu sous ce verrou.
  let liberer: (() => Promise<void>) | null;
  try {
    liberer = await deps.magasin.prendreVerrou('ecriture', 10_000, 8_000);
  } catch {
    deps.journal({ fonction, etape: 'hybride-verrou-impossible', statut: null });
    return indisponible();
  }
  if (!liberer) return { ok: false, erreur: OCCUPE };
  let enregistree = false;
  let enCours = false;
  try {
    const lu = await lireCopie(deps, fonction, false);
    if (!lu) return indisponible();
    // La file ne part plus depuis longtemps : refuser plutôt qu'accepter des écritures qui n'arriveraient pas
    // dans le classeur.
    if (lu.plusAncienne && Date.now() - Date.parse(lu.plusAncienne) > FILE_BLOQUEE_MS) {
      deps.journal({ fonction, etape: 'hybride-file-bloquee', statut: Math.round((Date.now() - Date.parse(lu.plusAncienne)) / 60_000) });
      deps.attendre(envoyerFile(deps));
      return { ok: false, erreur: FILE_BLOQUEE };
    }
    // dev : demanderCercle marque alors son courriel « dev » (le relais ne l'envoie pas), comme Apps Script.
    const { reponse, changements, mutations, telephone } = deps.moteur.executer(lu.etat, fonction, args, {
      secretJeton: deps.secretJeton, avecTelephone: true, dev: modeDev(deps, lu.etat.meta),
    });
    if (reponse.ok && mutations.length) {
      enCours = true; // à partir d'ici, ne plus laisser Apps Script écrire une seconde fois
      await deps.magasin.enregistrer(changements, {
        faitLe: new Date().toISOString(), fonction, pour: empreinte(telephone ?? ''), libelle: libelle(fonction, { mutations }), mutations,
      });
      enregistree = true;
    }
    return reponse;
  } catch {
    deps.journal({ fonction, etape: 'hybride-ecriture-impossible', statut: null });
    return enCours ? { ok: false, erreur: ECHEC_ECRITURE } : indisponible();
  } finally {
    await liberer().catch(() => undefined);
    if (enregistree) deps.attendre(envoyerFile(deps));
  }
};

/**
 * Connexion par SMS (demanderCodeConnexion, validerCodeConnexion) : le code d'Apps Script tourne sur la copie,
 * avec son cache (codes, nombre d'envois) lu et écrit dans Redis sous un verrou par numéro. Le SMS qu'il demande
 * est envoyé ensuite par le site ; si Brevo refuse, le code est retiré (comme envoyerSms_ dans Apps Script).
 */
const traiterConnexion = async (deps: DependancesHybride, fonction: string, args: unknown[]): Promise<Corps> => {
  const lu = await lireCopie(deps, fonction, true);
  if (!lu) return indisponible();
  const { meta } = lu.etat;
  const dev = modeDev(deps, meta);
  if (!dev && (!deps.cleBrevo || !deps.fetch)) { // pas de quoi envoyer le SMS
    deps.journal({ fonction, etape: 'hybride-cle-brevo-manquante', statut: null });
    return indisponible();
  }
  const options = {
    secretJeton: deps.secretJeton, dev, reseau: true,
    proprietes: { CLE_API_BREVO: dev ? '' : deps.cleBrevo ?? '', EXPEDITEUR_SMS: meta.expediteurSms || 'Petons' },
  };
  const cles = deps.moteur.clesConnexion(lu.etat, String(args[0] ?? ''), options);
  const liberer = cles.length ? await deps.magasin.prendreVerrou(`connexion:${cles[1]}`, 10_000, 5_000).catch(() => null) : null;
  if (cles.length && !liberer) return { ok: false, erreur: OCCUPE };
  let execution;
  try {
    execution = deps.moteur.executer(lu.etat, fonction, args, { ...options, cacheInitial: await deps.magasin.lireCache(cles) });
    await deps.magasin.ecrireCache(execution.cache);
  } catch {
    deps.journal({ fonction, etape: 'hybride-connexion-impossible', statut: null });
    return { ok: false, erreur: 'La connexion est momentanément indisponible. Réessayez dans un instant.' };
  } finally {
    await liberer?.().catch(() => undefined);
  }
  // Le SMS part après la réponse : un numéro connu (SMS) et un numéro inconnu (aucun SMS) répondent aussi vite.
  // La réponse ne dépend pas de l'envoi (comme dans Apps Script) ; un envoi raté retire seulement le code.
  if (execution.requetes.length) deps.attendre(envoyerSms(deps, fonction, execution.requetes, cles.slice(1)));
  return execution.reponse;
};

const envoyerSms = async (deps: DependancesHybride, fonction: string, requetes: RequeteReseau[], clesCode: string[]): Promise<void> => {
  for (const r of requetes) {
    let envoye = false;
    try {
      const reponse = await deps.fetch!(r.url, {
        method: (r.options.method ?? 'get').toUpperCase(),
        headers: { ...(r.options.contentType ? { 'content-type': r.options.contentType } : {}), ...r.options.headers },
        body: r.options.payload,
        signal: AbortSignal.timeout(10_000),
      });
      envoye = reponse.ok;
    } catch {
      envoye = false;
    }
    if (!envoye) {
      deps.journal({ fonction, etape: 'sms-refuse', statut: null });
      await deps.magasin.ecrireCache({ poses: {}, retirees: clesCode }).catch(() => undefined);
    }
  }
};

/** Ce dont le relais a besoin (relais.ts) : répondre depuis la copie, et la recopier après une écriture d'Apps Script. */
export interface Copie {
  repondre(fonction: string, args: unknown[]): Promise<Corps>;
  /** Après la gestion des missions (faite par Apps Script) : la copie se remet à jour tout de suite. */
  resynchroniser(): void;
}

export const creerCopie = (deps: DependancesHybride): Copie => ({
  repondre: (fonction, args) => traiterHybride(deps, fonction, args),
  resynchroniser: () => deps.attendre(tirerInstantane(deps, { forcer: true })),
});

/**
 * Recopie la file dans le classeur (appliquerOperations), par paquets, dans l'ordre. Un seul envoi à la fois.
 * Opération refusée par Apps Script : message pour la personne, et nouvel instantané (la copie s'était écartée du classeur).
 */
export const envoyerFile = async (deps: DependancesHybride): Promise<void> => {
  let liberer: (() => Promise<void>) | null = null;
  try {
    liberer = await deps.magasin.prendreVerrou('envoi', 60_000, 0);
    if (!liberer) return; // un autre envoi est en cours : il prendra aussi les nouvelles opérations
    for (let tour = 0; tour < 10; tour++) {
      const ops = await deps.magasin.lireFile(50);
      if (!ops.length) return;
      const r = await deps.appeler('appliquerOperations', [ops.map(({ seq, faitLe, fonction, mutations }) => ({ seq, faitLe, fonction, mutations }))]);
      if (!r || !r.ok) {
        const attente = Date.now() - Date.parse(ops[0].faitLe);
        // Au-delà de FILE_BLOQUEE_MS, les écritures sont refusées : c'est une alerte, plus un simple retard.
        deps.journal({
          fonction: 'appliquerOperations',
          etape: attente > FILE_BLOQUEE_MS ? 'hybride-file-bloquee' : 'hybride-envoi-echec',
          statut: Math.round(attente / 60_000),
        });
        if (r && !r.ok && r.erreur === 'Fonction inconnue.') signalerUneFois(deps, 'hybride-apps-script-trop-ancien');
        return; // on réessaiera : au prochain passage, ou au plus tard dans 15 minutes
      }
      const { derniere, resultats } = r.resultat as { derniere: number; resultats: { seq: number; ok: boolean; raison?: string }[] };
      const refusees = resultats.filter((x) => !x.ok);
      for (const x of refusees) {
        const op = ops.find((o) => o.seq === x.seq);
        if (op) await deps.magasin.ajouterRefus(op.pour, messageRefus(op, x.raison ?? ''));
      }
      await deps.magasin.retirerFile(derniere, new Set(refusees.map((x) => x.seq)));
      if (refusees.length) {
        deps.journal({ fonction: 'appliquerOperations', etape: 'hybride-refus', statut: refusees.length });
        await tirerInstantane(deps, { forcer: true });
      }
      if (ops.length < 50) return;
    }
  } catch {
    deps.journal({ fonction: 'appliquerOperations', etape: 'hybride-envoi-erreur', statut: null });
  } finally {
    await liberer?.().catch(() => undefined);
  }
};

/**
 * Demande l'instantané à Apps Script et l'installe. Un seul à la fois (exporterEtat tient le verrou d'Apps Script
 * environ 7 s) ; après un échec, les demandes ordinaires (copie vide) attendent une minute. « forcer » (tâche
 * planifiée, opération refusée) ignore cette pause, pas le verrou.
 */
export const tirerInstantane = async (deps: DependancesHybride, { forcer = false } = {}): Promise<boolean> => {
  let liberer: (() => Promise<void>) | null = null;
  try {
    if (!forcer && (await deps.magasin.lireCache([CLE_PAUSE_INSTANTANE]))[CLE_PAUSE_INSTANTANE]) return false;
    liberer = await deps.magasin.prendreVerrou('instantane', 60_000, 0);
    if (!liberer) return false; // un autre est en route
    const r = await deps.appeler('exporterEtat', []);
    if (!r || !r.ok) {
      deps.journal({ fonction: 'exporterEtat', etape: 'hybride-instantane-echec', statut: null });
      if (r && !r.ok && r.erreur === 'Fonction inconnue.') signalerUneFois(deps, 'hybride-apps-script-trop-ancien');
      if (r && !r.ok && r.erreur === 'Accès refusé.') signalerUneFois(deps, 'hybride-acces-refuse');
      await deps.magasin.ecrireCache({ poses: { [CLE_PAUSE_INSTANTANE]: { valeur: '1', secondes: PAUSE_INSTANTANE_S } }, retirees: [] });
      return false;
    }
    const installe = await installerInstantane(deps, r.resultat as EtatSynchro);
    if (forcer) await deps.magasin.ecrireCache({ poses: {}, retirees: [CLE_PAUSE_INSTANTANE] });
    return installe;
  } catch {
    deps.journal({ fonction: 'exporterEtat', etape: 'hybride-instantane-erreur', statut: null });
    return false;
  } finally {
    await liberer?.().catch(() => undefined);
  }
};

/**
 * Installe un instantané (poussé par Apps Script ou tiré par le site). Les opérations qu'il ne contient pas
 * encore (seq > celle de l'instantané) sont rejouées dessus : celles de la file, et aussi celles recopiées
 * pendant que l'instantané était en route (exporté juste avant leur recopie). Celles qui ne s'appliquent plus
 * seront refusées par Apps Script. Un instantané plus ancien que celui en place est ignoré.
 */
export const installerInstantane = async (deps: Pick<DependancesHybride, 'magasin' | 'journal'>, brut: EtatSynchro): Promise<boolean> => {
  if (!brut || brut.protocole !== PROTOCOLE || !brut.onglets) {
    deps.journal({ fonction: 'exporterEtat', etape: 'hybride-instantane-format', statut: null });
    return false;
  }
  const liberer = await deps.magasin.prendreVerrou('ecriture', 30_000, 20_000);
  if (!liberer) return false;
  try {
    const actuelle = await deps.magasin.lireMeta();
    if (actuelle && actuelle.genere > brut.genere) return false;
    let etat = depuisSynchro(brut);
    // La file d'abord, puis les faites : une opération qui passe de l'une à l'autre entre les deux lectures
    // est vue deux fois (dédoublonnée), jamais zéro.
    const file = await deps.magasin.lireFile();
    const faites = await deps.magasin.lireFaites();
    const parSeq = new Map([...faites, ...file].map((op) => [op.seq, op]));
    for (const op of [...parSeq.values()].sort((a, b) => a.seq - b.seq)) {
      if (op.seq <= etat.meta.seq) continue;
      const changements = rejouerMutations(etat, op.mutations);
      if (changements) etat = appliquerChangements(etat, changements);
    }
    await deps.magasin.installerEtat(etat);
    return true;
  } finally {
    await liberer().catch(() => undefined);
  }
};
