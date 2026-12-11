/**
 * Pointage des présences du périscolaire : enfants et adultes encadrants, sur le téléphone de l'encadrant.
 *
 * Qui pointe :
 *  - les salariés (onglet salaries) : le matin et le soir. Le matin, les salariés actifs sont eux-mêmes
 *    présents d'office (affichés présents, jamais pointés, heures non comptées) ;
 *  - les parents « encadrant_peri » (onglet parents) : le soir seulement (le matin, ils voient sans modifier) ;
 *  - les bénévoles inscrits à une mission « Périscolaire » (onglet missions, cases benevole_N) : le jour de leur
 *    mission, comme un parent encadrant ;
 *  - les admins (ligne « admins » de parametres : numéros ou e-mails) : tout, et aussi les jours passés.
 * Les parents ne voient jamais les pointages.
 *
 * Deux moments par jour, déduits de peri_creneaux :
 *  - matin : les créneaux qui commencent avant midi (ex. matin 8h15–8h45) ;
 *  - soir  : les autres, réunis (ex. soir1 16h15–17h15 + soir2 17h15–18h15 = 16h15–18h15).
 * Un enfant est « inscrit » au soir s'il est inscrit à l'un des créneaux du soir (peri_inscriptions).
 *
 * Onglet peri_pointages (écrit uniquement par l'appli, ajout de lignes seulement) :
 *   horodatage | date | creneau | type | personne_id | arrivee | depart | statut | inscrit | par
 *  - creneau : matin ou soir ; type : enfant ou adulte ; personne_id : id enfant, parent (P…) ou salarié (S…) ;
 *  - statut : present ou absent (absent = pointage annulé) ; inscrit : oui ou non (non = hors inscription,
 *    ou remplaçant pour un adulte) ;
 *  - chaque ligne donne l'état COMPLET de la personne pour ce créneau. Pour une même date, un même créneau,
 *    un même type et une même personne, la ligne la plus récente gagne. « Récente » = horodatage, c'est-à-dire
 *    l'heure de la saisie sur le téléphone : une saisie faite hors ligne et envoyée plus tard n'écrase pas une
 *    correction faite entre-temps sur un autre téléphone.
 *
 * Corrections : tout encadrant le jour même jusqu'à minuit (Paris) ; ensuite seulement les admins.
 *
 * Facturation (onglet peri_synthese, voir recalculerSynthesePeri) : forfait selon le réel, réglages dans parametres.
 */
interface Reglage { parametre: string; valeur: string | number | boolean; remarque: string }

const PARAMETRES_POINTAGE: Reglage[] = [
  { parametre: 'admins', valeur: '', remarque: 'Numéros (ou e-mails) des administrateurs, séparés par des virgules : corrigent les pointages des jours passés' },
  { parametre: 'referents', valeur: '', remarque: 'Numéros (ou e-mails) des référents, séparés par des virgules : gèrent les missions dans l’appli (créer, modifier, annuler, y mettre ou retirer quelqu’un)' },
  { parametre: 'tarif_matin', valeur: 3, remarque: 'Périscolaire : prix d’un matin (€)' },
  { parametre: 'tarif_soir_court', valeur: 6, remarque: 'Périscolaire : prix d’un soir quand le parent arrive au plus tard à heure_bascule_soir (€)' },
  { parametre: 'tarif_soir_long', valeur: 9, remarque: 'Périscolaire : prix d’un soir quand le parent arrive après heure_bascule_soir (€)' },
  { parametre: 'heure_bascule_soir', valeur: '17:15', remarque: 'Périscolaire : départ jusqu’à cette heure comprise = soir court' },
  { parametre: 'heure_limite_matin', valeur: '08:35', remarque: 'Périscolaire : le matin n’est facturé que si l’enfant arrive avant cette heure (à cette heure pile : non facturé)' },
  { parametre: 'debut_facturation_soir', valeur: '16:20', remarque: 'Périscolaire : le soir n’est facturé que si l’enfant part à cette heure ou après (avant : tolérance)' },
  { parametre: 'adultes_min_soir', valeur: 2, remarque: 'Périscolaire : alerte sur l’écran de pointage tant que moins d’adultes sont présents le soir' },
  { parametre: 'recalculer_synthese_peri', valeur: false, remarque: 'Cocher pour recalculer peri_synthese tout de suite (elle se recalcule aussi chaque nuit)' },
  // Alertes Slack (voir Slack.ts) : case vide = alerte coupée.
  { parametre: 'slack_inscription_jour_meme', valeur: 'oui', remarque: 'Slack : alerte quand un enfant est inscrit le jour même. Vide = pas d’alerte' },
  { parametre: 'slack_manque_parents_veille', valeur: '18:00', remarque: 'Slack : heure, la veille, de l’alerte « il manque des parents » sur un créneau du soir. Vide = pas d’alerte' },
  { parametre: 'slack_manque_parents_jour', valeur: '08:00', remarque: 'Slack : heure, le jour même, de l’alerte « il manque des parents » sur un créneau du soir. Vide = pas d’alerte' },
  { parametre: 'slack_missions_a_pourvoir', valeur: '10:00', remarque: 'Slack : heure de l’alerte des missions (hors périscolaire) des 2 prochains jours où il manque du monde. Vide = pas d’alerte' },
  { parametre: 'slack_oublis_soir', valeur: '19:00', remarque: 'Slack : heure du rappel des oublis de pointage du jour (à corriger avant minuit). Vide = pas de message' },
];
/** Réglages d'anciennes versions, qui n'ont plus d'effet : installerPointage retire leurs lignes de parametres. */
const PARAMETRES_RETIRES = ['slack_resume_jour', 'slack_liste_midi', 'slack_rappel_soir', 'slack_semaine_vendredi'];
const HEURE_MIDI = '12:00';
const MAX_SAISIES_PAR_ENVOI = 100;
/** Une saisie faite hors ligne peut arriver en retard, mais pas plus de 12 heures après (au-delà : refusée). */
const RETARD_MAX_SAISIE_MS = 12 * 3600 * 1000;

/** Un moment de la journée : matin ou soir, réunissant les créneaux de peri_creneaux. */
interface Moment { debut: string; fin: string; codes: string[]; jours: number[] }
type Moments = Record<string, Moment | null>; // { matin, soir }

/** Un adulte qui peut être pointé : parent « encadrant_peri » ou salarié. */
interface Encadrant { id: string; nom: string; prenom: string; nomFamille: string; famille: string; salarie: boolean; stagiaire: boolean }

interface ContextePointage {
  creneaux: Moments;
  enfants: Enfant[];
  encadrants: Encadrant[]; // salariés et parents encadrant_peri
  tous: Encadrant[]; // salariés et tous les parents actifs (bénévoles des missions, qui n'ont pas forcément encadrant_peri)
  /** Lectures déjà faites pendant une série de saisies (inscriptions d'un jour, adultes prévus). */
  memo: Record<string, unknown>;
}

/** Une saisie envoyée par la page. */
interface Saisie {
  saisi_le?: number; cle?: string; essai?: boolean; // essai : ancien mode essai, supprimé (saisie refusée)
  date: string; creneau: string; type: string; personne_id: string; arrivee?: string; depart?: string; statut?: string;
}

/** Une ligne de peri_pointages, relue et normalisée. */
interface LignePointage {
  horodatage: string; date: string; creneau: string; type: string; personne_id: string;
  arrivee: string; depart: string; statut: string; inscrit: string; par: string;
  tri: string; // horodatage comparable
  ordre: number; // numéro de ligne dans l'onglet
}

interface PointageVu { statut: string; arrivee: string; depart: string; inscrit: string; horodatage: string }

/** stagiaire : ne compte pas dans le minimum d'adultes du soir (la page l'affiche à part). */
interface AdulteVu { id: string; nom: string; prevu: boolean; salarie: boolean; stagiaire: boolean; doffice?: boolean; pointage: PointageVu | null }

interface VuePointage {
  date: string; aujourdhui: string; creneau: string; moments: Moments;
  ouvert: boolean; fermeture: string; modifiable: boolean; refus: string; admin: boolean; salarie: boolean;
  enfants: { id: string; prenom: string; nom: string; inscrit: boolean; pointage: PointageVu | null }[];
  adultes: AdulteVu[];
  inconnus: string[];
  tousEnfants: { id: string; prenom: string; nom: string; ambiance: string }[];
  tousAdultes: { id: string; nom: string; salarie: boolean; stagiaire: boolean }[];
  adultesMinSoir: number;
}

/** Vue de la semaine (salariés, admins) . */
interface AdultePrevu { nom: string; court: string; doffice: boolean; stagiaire: boolean }
interface Equipe { libelle: string; debut: string; fin: string; adultes: AdultePrevu[]; inconnus: string[]; besoin: number; nbEnfants: number }
interface CreneauSemaine { code: string; libelle: string; debut: string; fin: string; enfants: number }
interface EnfantSemaine { id: string; prenom: string; nom: string; codes: string[]; inscrit: boolean }
interface MomentSemaine { moment: string; debut: string; fin: string; creneaux: CreneauSemaine[]; enfants: EnfantSemaine[]; equipes: Equipe[] }
interface JourSemaine { date: string; jour: number; fermeture: string; moments: MomentSemaine[] }
interface SemainePeri { lundi: string; precedente: string; suivante: string; aujourdhui: string; jours: JourSemaine[] }
// ---------------------------------------------------------------------------
// Fonctions appelées depuis le navigateur
// ---------------------------------------------------------------------------
/** L'écran de pointage d'une date et d'un créneau (vides = aujourd'hui, créneau en cours). */
function getPointage(jeton: string, nomChoisi: string, date: string, creneau: string): VuePointage {
  const moi = encadrantConnecte_(jeton, nomChoisi);
  return vuePointage_(moi, date, creneau);
}
/**
 * Effectifs d'une semaine (salariés, stagiaires et admins) : enfants inscrits et adultes prévus, jour par jour
 * (peri_inscriptions + peri_encadrement), plus les enfants venus sans être inscrits (peri_pointages).
 */
function getSemainePeri(jeton: string, nomChoisi: string, lundi: string): SemainePeri {
  const moi = encadrantConnecte_(jeton, nomChoisi);
  if (!moi.salarie && !moi.stagiaire && !moi.admin)
    throw new Error('La vue de la semaine est réservée à l’équipe du périscolaire et aux administrateurs.');
  return semainePeri_(lundi);
}
/**
 * Enregistre des saisies (une ou plusieurs, dans l'ordre où elles ont été faites).
 * Chaque saisie : { saisi_le (millisecondes), date, creneau, type, personne_id, arrivee, depart, statut }.
 * Les saisies valables sont écrites, les autres sont renvoyées avec la raison : la page les retire de sa file
 * (sinon une seule saisie refusée bloquerait toutes les suivantes).
 */
function enregistrerPointages(jeton: string, nomChoisi: string, saisies: Saisie[]): {
  enregistrees: number; refusees: { saisi_le?: number; cle?: string; raison: string }[]; recues: number;
} {
  const moi = encadrantConnecte_(jeton, nomChoisi);
  const liste: Saisie[] = Array.isArray(saisies) ? saisies.slice(0, MAX_SAISIES_PAR_ENVOI) : [];
  const refusees: { saisi_le?: number; cle?: string; raison: string }[] = [];
  const lignes: Record<string, unknown>[] = [];
  const contexte = contextePointage_();
  for (const s of liste) {
    try {
      // Une saisie de l'ancien mode essai (restée sur un téléphone) n'est jamais enregistrée pour de vrai.
      if (s && s.essai)
        throw new Error('Saisie du mode essai, qui n’existe plus : ignorée.');
      lignes.push(verifierSaisie_(s, moi, contexte));
    }
    catch (e) {
      refusees.push({ saisi_le: s && s.saisi_le, cle: s && s.cle, raison: (e as Error).message });
    }
  }
  if (lignes.length) {
    avecVerrou_(() => {
      ajouterLignes_(ONGLETS.pointages, lignes);
      SpreadsheetApp.flush();
    });
  }
  return { enregistrees: lignes.length, refusees, recues: liste.length };
}
// ---------------------------------------------------------------------------
// Droits
// ---------------------------------------------------------------------------
function encadrantConnecte_(jeton: string, nom: string): Personne {
  const moi = personneConnectee_(jeton, nom);
  if (!moi.encadrant)
    throw new Error('Le pointage est réservé aux encadrants du périscolaire validés par les administrateurs.');
  return moi;
}
/** Est-ce un administrateur ? La ligne « admins » de parametres liste des numéros ou des e-mails. */
function estAdminPeri_(telephone: string, email: string): boolean {
  return estDansLaLigne_('admins', telephone, email);
}
/** Est-ce un référent (crée et modifie les missions) ? Ligne « referents » de parametres, comme « admins ». */
function estReferent_(telephone: string, email: string): boolean {
  return estDansLaLigne_('referents', telephone, email);
}
function estDansLaLigne_(parametre: string, telephone: string, email: string): boolean {
  const liste = String(parametre_(parametre, '')).split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
  const e = normaliserEmail_(email);
  return liste.some((x) => (x.indexOf('@') !== -1 ? !!e && normaliserEmail_(x) === e : normaliserTelephone_(x) === telephone));
}
/** Peut-on modifier ce créneau ce jour-là ? Renvoie la raison du refus, ou '' si c'est permis. */
function refusModification_(moi: Personne, date: string, creneau: string): string {
  const aujourdhui = aujourdhui_();
  if (date > aujourdhui)
    return 'On ne peut pas pointer un jour à venir.';
  else if (date < aujourdhui && !moi.admin)
    return 'Ce jour est passé : seuls les administrateurs peuvent encore corriger ses pointages.';
  if (creneau === 'matin' && !moi.salarie && !moi.admin)
    return 'Le matin est pointé par les salariés.';
  return '';
}
// ---------------------------------------------------------------------------
// Vue de l'écran
// ---------------------------------------------------------------------------
/** Tout ce qu'il faut lire une fois pour une vue ou une série de saisies. */
function contextePointage_(): ContextePointage {
  return {
    creneaux: momentsPeri_(),
    enfants: lireEnfants_().filter((e) => e.actif),
    encadrants: encadrantsPeri_(false),
    tous: encadrantsPeri_(true),
    memo: {},
  };
}
function vuePointage_(moi: Personne, dateDemandee: string, creneauDemande: string): VuePointage {
  const ctx = contextePointage_();
  const vraiJour = aujourdhui_();
  let date = dateIso_(dateDemandee) || vraiJour;
  if (date > vraiJour)
    date = vraiJour;
  if (date < vraiJour && !moi.admin)
    date = vraiJour;
  const aujourdhui = vraiJour;
  const maintenant = Utilities.formatDate(new Date(), TZ, 'HH:mm');
  const creneau = creneauDemande === 'matin' || creneauDemande === 'soir' ? creneauDemande
    : (date === aujourdhui && maintenant < HEURE_MIDI) || !ctx.creneaux.soir ? 'matin' : 'soir';
  const moment = ctx.creneaux[creneau];
  const jour = new Date(`${date}T12:00:00Z`).getUTCDay();
  const fermee = lireFermetures_().find((f) => date >= f.debut && date <= f.fin);
  const ouvert = !!moment && moment.jours.indexOf(jour) !== -1 && !fermee;
  const refus = refusModification_(moi, date, creneau);
  const etat = etatPointages_((l) => l.date === date && l.creneau === creneau);
  const presences = presencesDuJour_(date);
  const inscrit = (enfantId: string) => !!moment && moment.codes.some((c) => presences[`${date}|${c}|${enfantId}`]);
  // Enfants : les inscrits, plus ceux qui ont déjà un pointage (hors inscription).
  const enfants = ctx.enfants
    .filter((e) => (ouvert && inscrit(e.id)) || etat[`enfant|${e.id}`])
    .map((e) => ({ id: e.id, prenom: e.prenom, nom: e.nom, inscrit: inscrit(e.id), pointage: pointageVu_(etat[`enfant|${e.id}`]) }))
    .sort((a, b) => (a.prenom + a.nom).localeCompare(b.prenom + b.nom, 'fr'));
  // Adultes : les salariés du planning peri_encadrement et les bénévoles inscrits aux missions « Périscolaire »
  // de ce jour, plus ceux qui ont déjà un pointage (remplaçants).
  // Le matin, les salariés sont présents d'office (tous les matins, heures non comptées) : rien à pointer.
  const prevus = ouvert ? adultesPrevus_(date, creneau, ctx) : { ids: [] as string[], inconnus: [] as string[] };
  const doffice = (a: Encadrant) => creneau === 'matin' && a.salarie;
  const adultes: AdulteVu[] = ctx.tous
    .filter((a) => (ouvert && doffice(a)) || prevus.ids.indexOf(a.id) !== -1 || etat[`adulte|${a.id}`])
    .map((a): AdulteVu => doffice(a)
    ? { id: a.id, nom: a.nom, prevu: true, salarie: true, stagiaire: false, doffice: true, pointage: null }
    : { id: a.id, nom: a.nom, prevu: prevus.ids.indexOf(a.id) !== -1, salarie: a.salarie, stagiaire: a.stagiaire,
      pointage: pointageVu_(etat[`adulte|${a.id}`]) })
    .sort((a, b) => Number(!!b.doffice) - Number(!!a.doffice) || Number(b.prevu) - Number(a.prevu) || a.nom.localeCompare(b.nom, 'fr'));
  return {
    date,
    aujourdhui,
    creneau,
    moments: ctx.creneaux,
    ouvert,
    fermeture: fermee ? fermee.motif || 'Fermé' : '',
    modifiable: ouvert && !refus,
    refus: ouvert ? refus : '',
    admin: !!moi.admin,
    salarie: !!moi.salarie,
    enfants,
    adultes,
    inconnus: prevus.inconnus,
    // Pour « + Enfant non inscrit » et « + Remplaçant ».
    tousEnfants: ctx.enfants.map((e) => ({ id: e.id, prenom: e.prenom, nom: e.nom, ambiance: e.ambiance || '' }))
      .sort((a, b) => (a.prenom + a.nom).localeCompare(b.prenom + b.nom, 'fr')),
    tousAdultes: ctx.encadrants.filter((a) => !doffice(a)).map((a) => ({ id: a.id, nom: a.nom, salarie: a.salarie, stagiaire: a.stagiaire }))
      .sort((a, b) => a.nom.localeCompare(b.nom, 'fr')),
    // Pas de tarifs : ils ne servent qu'à la facturation (peri_synthese) et ne quittent pas le serveur.
    adultesMinSoir: tarifsPeri_().adultesMinSoir,
  };
}
/**
 * La semaine : pour chaque jour de périscolaire, chaque moment (matin, soir) avec
 *  - creneaux : les créneaux officiels (peri_creneaux) et le nombre d'enfants à chacun ;
 *  - enfants  : les inscrits du moment, avec les créneaux de chacun, et ceux pointés présents sans être inscrits
 *               (inscrit = false) : ils comptent dans tous les effectifs ;
 *  - equipes  : une par créneau officiel (le soir : 16h15–17h15, 17h15–18h15) avec les adultes prévus sur ce
 *               créneau : salariés du planning peri_encadrement, bénévoles inscrits aux missions « Périscolaire »
 *               de cette date, et le matin les salariés présents d'office ; le besoin (adultes_min_soir le soir).
 */
/**
 * Semaine montrée à l'équipe à l'ouverture : la semaine en cours tant qu'il y reste un jour de périscolaire (aujourd'hui
 * compris, toute la journée : le vendredi soir aussi), sinon la suivante. Pas la règle des parents (semaineParDefaut_),
 * qui passe à la semaine suivante dès que l'inscription du jour est fermée (midi).
 */
function semaineEquipeParDefaut_(lundiCourant: string, creneaux: { jours: number[] }[]): string {
  const aujourdhui = aujourdhui_();
  for (let i = 0; i < 7; i++) {
    const date = ajouterJours_(lundiCourant, i);
    if (date >= aujourdhui && creneaux.some((c) => c.jours.indexOf((i + 1) % 7) !== -1)) return lundiCourant;
  }
  return ajouterJours_(lundiCourant, 7);
}
function semainePeri_(lundiDemande: string): SemainePeri {
  const ctx = contextePointage_();
  const creneaux = lireCreneauxPeri_();
  const fermetures = lireFermetures_();
  const presences = lirePresences_();
  const minSoir = tarifsPeri_().adultesMinSoir;
  const lundi = lundiDe_(dateIso_(lundiDemande) || semaineEquipeParDefaut_(lundiDe_(aujourdhui_()), creneaux));
  const salaries = ctx.encadrants.filter((a) => a.salarie);
  const aujourdhui = aujourdhui_();
  // Semaine à venir : rien n'est encore pointé, inutile de lire l'onglet.
  const pointes = lundi > aujourdhui ? {} : etatPointages_();
  const jours: JourSemaine[] = [];
  for (let i = 0; i < 7; i++) {
    const date = ajouterJours_(lundi, i);
    const jour = (i + 1) % 7;
    const moments: MomentSemaine[] = [];
    for (const m of ['matin', 'soir']) {
      const moment = ctx.creneaux[m];
      if (!moment || moment.jours.indexOf(jour) === -1)
        continue;
      const duMoment = creneaux.filter((c) => moment.codes.indexOf(c.code) !== -1 && c.jours.indexOf(jour) !== -1);
      // Venus sans être inscrits : leurs créneaux d'après les heures pointées.
      const venus: Record<string, string[]> = {};
      for (const e of ctx.enfants) {
        const p = pointes[`${date}|${m}|enfant|${e.id}`];
        if (p && p.statut === 'present' && !duMoment.some((c) => presences[`${date}|${c.code}|${e.id}`]))
          venus[e.id] = creneauxPointes_(p, duMoment);
      }
      const inscrits = (code: string) => ctx.enfants
        .filter((e) => presences[`${date}|${code}|${e.id}`] || (venus[e.id] && venus[e.id].indexOf(code) !== -1)).map((e) => e.id);
      const parCode = duMoment.map((c) => ({ code: c.code, libelle: c.libelle, debut: c.debut, fin: c.fin, enfants: inscrits(c.code) }));
      const enfants = ctx.enfants
        .map((e) => ({ id: e.id, prenom: e.prenom, nom: e.nom, codes: parCode.filter((c) => c.enfants.indexOf(e.id) !== -1).map((c) => c.code),
          inscrit: !venus[e.id] }))
        .filter((e) => e.codes.length)
        .sort((a, b) => (a.prenom + a.nom).localeCompare(b.prenom + b.nom, 'fr'));
      const plages = plagesPrevues_(date, m, ctx);
      const parId: Record<string, Encadrant> = {};
      for (const a of ctx.tous) parId[a.id] = a;
      const equipes = parCode.map((c): Equipe => {
        const adultes: AdultePrevu[] = [];
        const inconnus: string[] = [];
        if (m === 'matin')
          for (const a of salaries)
            adultes.push({ nom: a.nom, court: nomCourt_(a.prenom, a.nomFamille), doffice: true, stagiaire: false });
        // Les plages du planning et des missions qui chevauchent ce créneau.
        const ici = plages.filter((p) => p.debut < c.fin && p.fin > c.debut);
        let besoin = 0;
        for (const p of ici) {
          for (const id of p.ids) {
            const a = parId[id];
            if (a && !adultes.some((x) => x.nom === a.nom))
              adultes.push({ nom: a.nom, court: nomCourt_(a.prenom, a.nomFamille), doffice: false, stagiaire: a.stagiaire });
          }
          for (const t of p.inconnus)
            if (inconnus.indexOf(t) === -1)
              inconnus.push(t);
          if (p.planning)
            besoin = Math.max(besoin, p.besoin);
        }
        return {
          libelle: c.libelle,
          debut: c.debut, fin: c.fin,
          adultes, inconnus,
          // Le soir, jamais moins que adultes_min_soir (la même règle que l'alerte de l'écran de pointage).
          besoin: m === 'soir' ? Math.max(besoin, minSoir) : besoin || 1,
          nbEnfants: c.enfants.length,
        };
      });
      moments.push({ moment: m, debut: moment.debut, fin: moment.fin, creneaux: parCode.map((c) => ({ ...c, enfants: c.enfants.length })), enfants, equipes });
    }
    if (!moments.length)
      continue;
    const fermee = fermetures.find((f) => date >= f.debut && date <= f.fin);
    jours.push({ date, jour, fermeture: fermee ? fermee.motif || 'Fermé' : '', moments: fermee ? [] : moments });
  }
  return { lundi, precedente: ajouterJours_(lundi, -7), suivante: ajouterJours_(lundi, 7), aujourdhui, jours };
}
/**
 * Les créneaux où un enfant pointé était là : de son arrivée à son départ. Pas encore parti : jusqu'à maintenant ;
 * départ oublié un jour passé : seulement le créneau de son arrivée. Toujours au moins un créneau.
 */
function creneauxPointes_(p: LignePointage, creneaux: { code: string; debut: string; fin: string }[]): string[] {
  const fin = p.depart || (p.date === aujourdhui_() ? Utilities.formatDate(new Date(), TZ, 'HH:mm') : '');
  const codes = creneaux.filter((c) => p.arrivee < (c.fin || '24:00') && fin > c.debut).map((c) => c.code);
  if (codes.length || !creneaux.length) return codes;
  return [(creneaux.filter((c) => p.arrivee < (c.fin || '24:00'))[0] || creneaux[creneaux.length - 1]).code];
}
/** « Léo » + « MAROT » → « Léo M. » (Slack : pas de noms de famille en entier). */
function nomCourt_(prenom: string, nom: string): string {
  const i = String(nom || '').trim().charAt(0).toUpperCase();
  return `${String(prenom || '').trim()}${i ? ` ${i}.` : ''}`.trim();
}
/** « 16h15-17h15 », « 16:15 – 18:15 », « 16h15 à 17h15 » → ['16:15', '17:15'] ; sinon les heures du moment. */
function plageHoraire_(texte: string, moment: Moment): [string, string] {
  const h = String(texte || '').match(/(\d{1,2})\s*[:h]\s*(\d{2})?\D+?(\d{1,2})\s*[:h]\s*(\d{2})?/);
  if (!h)
    return [moment.debut, moment.fin];
  const f = (a: string, b: string | undefined) => `${a.padStart(2, '0')}:${b || '00'}`;
  return [f(h[1], h[2]), f(h[3], h[4])];
}
function pointageVu_(l: LignePointage | undefined): PointageVu | null {
  return l ? { statut: l.statut, arrivee: l.arrivee, depart: l.depart, inscrit: l.inscrit, horodatage: l.tri } : null;
}
/**
 * Les deux moments de la journée, d'après peri_creneaux :
 * { matin: { debut, fin, codes: ['matin'], jours: [1, 2, 4, 5] }, soir: { debut, fin, codes: ['soir1', 'soir2'], jours } }.
 * Un moment sans créneau vaut null.
 */
function momentsPeri_(): Moments {
  const res: Moments = { matin: null, soir: null };
  for (const c of lireCreneauxPeri_()) {
    if (!c.debut)
      continue;
    const m = c.debut < HEURE_MIDI ? 'matin' : 'soir';
    const r = res[m] || (res[m] = { debut: c.debut, fin: c.fin || c.debut, codes: [], jours: [] });
    if (c.debut < r.debut)
      r.debut = c.debut;
    if ((c.fin || c.debut) > r.fin)
      r.fin = c.fin || c.debut;
    r.codes.push(c.code);
    for (const j of c.jours)
      if (r.jours.indexOf(j) === -1)
        r.jours.push(j);
  }
  return res;
}
/**
 * Les adultes qui peuvent être pointés : parents actifs « encadrant_peri », salariés et stagiaires actifs.
 * tousLesParents = true : aussi les parents non cochés (pour le diagnostic de verifierClasseur).
 */
function encadrantsPeri_(tousLesParents: boolean): Encadrant[] {
  const parents = lireParents_().filter((p) => p.actif && (p.encadrant || tousLesParents))
    .map((p): Encadrant => {
    // Prénom : colonne prenom, sinon premier mot du nom. Nom de famille : colonne famille, sinon le reste du nom.
    const prenom = p.prenom || p.nom.split(' ')[0];
    const reste = clePersonne_(p.nom).indexOf(clePersonne_(prenom) + ' ') === 0 ? p.nom.slice(prenom.length).trim() : p.nom;
    return { id: p.id, nom: p.nom, prenom, nomFamille: p.famille || reste, famille: p.famille, salarie: false, stagiaire: false };
  });
  const salaries = lireSalaries_().filter((s) => s.actif)
    .map((s): Encadrant => ({ id: s.id, nom: s.nom, prenom: s.prenom, nomFamille: s.nomFamille, famille: '', salarie: !s.stagiaire,
      stagiaire: s.stagiaire }));
  return salaries.concat(parents);
}
/** Une plage d'encadrement prévue : une ligne du planning peri_encadrement (salariés) ou une mission « Périscolaire ». */
interface PlagePrevue { debut: string; fin: string; ids: string[]; inconnus: string[]; besoin: number; planning: boolean }

/**
 * Qui encadre, un jour et un moment donnés :
 *  - les salariés : planning peri_encadrement, pour ce jour de la semaine. Les cases adulte_N contiennent des noms,
 *    rapprochés par le nom complet (« Antoine LEROY », aussi annoté « … (16h15-17h15) ») ou « Prénom I. » ;
 *  - les bénévoles : missions « Périscolaire » de cette date (onglet missions, cases benevole_N), rapprochés
 *    de tous les parents actifs (ils n'ont pas forcément la case encadrant_peri).
 * Les noms introuvables sont rendus à part (affichés « à ajouter comme remplaçant »).
 */
function plagesPrevues_(date: string, moment: string, ctx: ContextePointage): PlagePrevue[] {
  const cle = `plages|${date}|${moment}`;
  if (ctx.memo[cle]) return ctx.memo[cle] as PlagePrevue[];
  const m = ctx.creneaux[moment];
  const plages: PlagePrevue[] = [];
  if (!m) return plages;
  const jour = new Date(`${date}T12:00:00Z`).getUTCDay();
  const rapprocher = (textes: string[], qui: Encadrant[]) => {
    const ids: string[] = [];
    const inconnus: string[] = [];
    for (const t of textes) {
      const a = trouverAdulte_(t, qui);
      if (a) { if (ids.indexOf(a.id) === -1) ids.push(a.id); }
      else if (inconnus.indexOf(t) === -1) inconnus.push(t);
    }
    return { ids, inconnus };
  };
  for (const l of lignesEnCache_(ONGLETS.encadrement)) {
    if (jourNumero_(l.jour) !== jour || momentEncadrement_(l) !== moment) continue;
    const [debut, fin] = plageHoraire_(l.horaires || l.creneau, m);
    const textes = Object.keys(l).filter((x) => /^adulte_\d+$/.test(x)).sort().map((k) => l[k]).filter(Boolean);
    plages.push({ debut, fin, ...rapprocher(textes, ctx.encadrants), besoin: nombre_(l.adultes_necessaires, 0), planning: true });
  }
  for (const mi of missionsPeriDuJour_(date)) {
    if ((mi.debut < HEURE_MIDI ? 'matin' : 'soir') !== moment) continue;
    plages.push({ debut: mi.debut, fin: mi.fin || m.fin, ...rapprocher(mi.noms, ctx.tous), besoin: mi.necessaires, planning: false });
  }
  ctx.memo[cle] = plages;
  return plages;
}

/** Adultes prévus un jour sur un moment (toutes plages confondues). */
function adultesPrevus_(date: string, moment: string, ctx: ContextePointage): { ids: string[]; inconnus: string[] } {
  const ids: string[] = [];
  const inconnus: string[] = [];
  for (const p of plagesPrevues_(date, moment, ctx)) {
    for (const id of p.ids) if (ids.indexOf(id) === -1) ids.push(id);
    for (const t of p.inconnus) if (inconnus.indexOf(t) === -1) inconnus.push(t);
  }
  return { ids, inconnus };
}

/**
 * Missions « Périscolaire » d'une date (type qui contient « périscolaire » : « Périscolaire », « Accueil périscolaire »…),
 * avec les noms inscrits dans les cases benevole_N. Gardé 10 minutes en cache, vidé dès qu'un parent s'inscrit
 * ou se retire (modifierMissions_) et à chaque modification du classeur.
 */
function missionsPeriDuJour_(date: string): { debut: string; fin: string; noms: string[]; necessaires: number }[] {
  return enCache_(cleMissionsPeri_(date), 600, () => lireLignes_(ONGLETS.missions)
    .filter((l) => dateIso_(l.date) === date && estMissionPeri_(l.type))
    .map((l) => ({
      debut: heure_(l.debut),
      fin: heure_(l.fin),
      noms: Object.keys(l).filter((k) => CASE_BENEVOLE.test(k)).sort().map((k) => l[k]).filter(Boolean),
      necessaires: nombre_(l.benevoles_necessaires, 0),
    })));
}
/** « Périscolaire », « Accueil périscolaire »… */
function estMissionPeri_(type: string): boolean {
  return clePersonne_(type).indexOf('periscolaire') !== -1;
}
const cleMissionsPeri_ = (date: string) => `missionsPeri|${date}`;

/** Après une inscription ou un retrait : ces jours-là, la liste des bénévoles du périscolaire est relue. */
function viderMissionsPeri_(dates: string[]): void {
  const d = dates.map(dateIso_).filter((x, i, t) => x && t.indexOf(x) === i);
  if (d.length) CacheService.getScriptCache().removeAll(d.map((x) => cleCache_(cleMissionsPeri_(x))));
}

/** Ce parent est-il inscrit à une mission « Périscolaire » ce jour-là ? Il peut alors pointer ce jour-là. */
function benevolePeriLe_(parentId: string, date: string): boolean {
  const missions = missionsPeriDuJour_(date);
  if (!missions.length) return false;
  const moi = encadrantsPeri_(true).filter((a) => a.id === parentId);
  return !!moi.length && missions.some((mi) => mi.noms.some((n) => !!trouverAdulte_(n, moi)));
}

/** Ce salarié est-il déjà au planning peri_encadrement, ce jour-là, sur une plage qui recouvre ces heures ? */
function auPlanningPeri_(salarieId: string, date: string, debut: string, fin: string): boolean {
  return plagesPrevues_(date, debut < HEURE_MIDI ? 'matin' : 'soir', contextePointage_())
    .some((p) => p.planning && p.ids.indexOf(salarieId) !== -1 && p.debut < (fin || '24:00') && p.fin > debut);
}

/** « Matin », « Soir 1 », « 16h15-17h15 »… → matin ou soir. */
function momentEncadrement_(l: Ligne): string {
  const c = clePersonne_(l.creneau);
  if (c.indexOf('mat') !== -1)
    return 'matin';
  if (c.indexOf('soir') !== -1)
    return 'soir';
  const h = heure_(l.horaires) || heure_(l.creneau);
  return h && h < HEURE_MIDI ? 'matin' : 'soir';
}
function trouverAdulte_(texte: string, encadrants: Encadrant[]): Encadrant | null {
  const t = clePersonne_(texte);
  const complet = encadrants.find((a) => { const n = clePersonne_(a.nom); return t === n || t.indexOf(n + ' ') === 0; });
  if (complet)
    return complet;
  // Planning du recensement : « Antoine S. », « Alexandra. M », « Lise M. (16h15-17h15) », ou « Pauline » seul.
  // Prénom + initiale du nom de famille, ou prénom seul ; il faut une seule personne qui corresponde.
  const mots = t.replace(/\(.*$/, '').replace(/\./g, ' ').split(/\s+/).filter(Boolean);
  if (!mots.length)
    return null;
  const prenom = mots[0];
  const initiale = mots[1] ? mots[1][0] : '';
  const memes = encadrants.filter((a) => clePersonne_(a.prenom) === prenom &&
    (!initiale || clePersonne_(a.nomFamille).indexOf(initiale) === 0));
  return memes.length === 1 ? memes[0] : null;
}
// ---------------------------------------------------------------------------
// Lecture et écriture des pointages
// ---------------------------------------------------------------------------
/**
 * État final des pointages : etat["type|personne_id"] (filtre = sur quelles lignes) ou, sans filtre,
 * etat["date|creneau|type|personne_id"]. La ligne la plus récente (horodatage) gagne ; à égalité, la plus basse.
 */
function etatPointages_(filtre?: (l: LignePointage) => boolean, onglet?: string): Record<string, LignePointage> {
  const lignes = lireLignes_(onglet || ONGLETS.pointages)
    .map((l): LignePointage => ({ horodatage: l.horodatage, date: dateIso_(l.date), creneau: l.creneau.toLowerCase(),
      type: l.type.toLowerCase(), personne_id: l.personne_id.trim(), arrivee: heure_(l.arrivee), depart: heure_(l.depart),
      statut: l.statut.toLowerCase(), inscrit: l.inscrit.toLowerCase(), par: l.par, tri: horodatageTri_(l.horodatage), ordre: Number(l._ligne) }))
    .filter((l) => l.date && l.personne_id && (!filtre || filtre(l)));
  lignes.sort((a, b) => a.tri.localeCompare(b.tri) || a.ordre - b.ordre);
  const etat: Record<string, LignePointage> = {};
  for (const l of lignes)
    etat[filtre ? `${l.type}|${l.personne_id}` : `${l.date}|${l.creneau}|${l.type}|${l.personne_id}`] = l;
  return etat;
}
/** « 03/12/2026 16:21:05 », « 2026-12-03 16:21:05 »… → « 2026-12-03 16:21:05 » (comparable). */
function horodatageTri_(texte: string): string {
  const t = String(texte || '');
  const d = dateIso_(t);
  const h = t.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/) || t.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  return `${d || '0000-00-00'} ${h ? `${h[1].padStart(2, '0')}:${h[2]}:${h[3] || '00'}` : '00:00:00'}`;
}
/** Vérifie une saisie de la page et la transforme en ligne de peri_pointages. Lève une erreur lisible sinon. */
function verifierSaisie_(s: Saisie, moi: Personne, ctx: ContextePointage): Record<string, unknown> {
  if (!s || typeof s !== 'object')
    throw new Error('Saisie illisible.');
  const date = dateIso_(s.date);
  const creneau = String(s.creneau || '');
  const type = String(s.type || '');
  const id = normaliserId_(s.personne_id);
  if (!date || (creneau !== 'matin' && creneau !== 'soir') || (type !== 'enfant' && type !== 'adulte') || !id)
    throw new Error('Saisie incomplète.');
  const moment = ctx.creneaux[creneau];
  if (!moment)
    throw new Error('Ce créneau n’existe pas.');
  // Le jour de la saisie : celui où elle a été faite sur le téléphone (une saisie faite à 18h et envoyée
  // après minuit faute de réseau reste une saisie du jour même), sans croire un téléphone trop en avance.
  const maintenant = Date.now();
  const saisiLe = Math.min(Number(s.saisi_le) || maintenant, maintenant);
  if (maintenant - saisiLe > RETARD_MAX_SAISIE_MS && !moi.admin)
    throw new Error('Saisie trop ancienne (restée trop longtemps sans réseau) : prévenez les administrateurs.');
  const jourSaisie = Utilities.formatDate(new Date(saisiLe), TZ, 'yyyy-MM-dd');
  if (date > jourSaisie)
    throw new Error('On ne peut pas pointer un jour à venir.');
  if (date < jourSaisie && !moi.admin)
    throw new Error('Ce jour est passé : seuls les administrateurs peuvent encore corriger ses pointages.');
  if (creneau === 'matin' && !moi.salarie && !moi.admin)
    throw new Error('Le matin est pointé par les salariés.');
  const jour = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (moment.jours.indexOf(jour) === -1)
    throw new Error('Pas de périscolaire ce jour-là.');
  const statut = String(s.statut || '');
  if (statut !== 'present' && statut !== 'absent')
    throw new Error('Statut inconnu.');
  const arrivee = s.arrivee ? heure_(s.arrivee) : '';
  const depart = s.depart ? heure_(s.depart) : '';
  if ((s.arrivee && !arrivee) || (s.depart && !depart))
    throw new Error('Heure illisible.');
  if (statut === 'present' && !arrivee)
    throw new Error('Heure d’arrivée manquante.');
  if (arrivee && depart && depart < arrivee)
    throw new Error('Le départ ne peut pas être avant l’arrivée.');
  let inscrit: boolean;
  if (type === 'enfant') {
    if (!ctx.enfants.some((e) => normaliserId_(e.id) === id))
      throw new Error('Enfant inconnu ou inactif.');
    const cle = `presences|${date}`;
    const presences = (ctx.memo[cle] || (ctx.memo[cle] = presencesDuJour_(date))) as Record<string, boolean>;
    const enfantId = (ctx.enfants.find((e) => normaliserId_(e.id) === id) as Enfant).id;
    inscrit = moment.codes.some((c) => presences[`${date}|${c}|${enfantId}`]);
    return ligneDePointage_(saisiLe, date, creneau, type, enfantId, arrivee, depart, statut, inscrit, moi);
  }
  const prevus = adultesPrevus_(date, creneau, ctx);
  inscrit = prevus.ids.indexOf(id) !== -1;
  // Un adulte pointé : salarié, parent encadrant_peri, ou bénévole inscrit à une mission « Périscolaire » ce jour-là.
  const adulte = ctx.encadrants.find((a) => a.id === id) || (inscrit ? ctx.tous.find((a) => a.id === id) : undefined);
  if (!adulte)
    throw new Error('Cet adulte n’est pas encadrant du périscolaire.');
  if (creneau === 'matin' && adulte.salarie)
    throw new Error('Les salariés sont présents d’office le matin : rien à pointer.');
  return ligneDePointage_(saisiLe, date, creneau, type, id, arrivee, depart, statut, inscrit, moi);
}
function ligneDePointage_(saisiLe: number, date: string, creneau: string, type: string, id: string, arrivee: string, depart: string,
  statut: string, inscrit: boolean, moi: Personne): Record<string, unknown> {
  return {
    horodatage: new Date(saisiLe), date, creneau, type, personne_id: id, arrivee, depart, statut,
    inscrit: inscrit ? 'oui' : 'non', par: `${moi.id} ${moi.nom}`,
  };
}
// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------
/** Valeur d'une ligne de parametres (texte affiché), ou « defaut ». */
function parametre_(nom: string, defaut: string | number): string | number {
  const l = lignesEnCache_(ONGLETS.parametres).find((x) => x.parametre === nom);
  return l && l.valeur !== '' ? l.valeur : defaut;
}
function nombre_(texte: unknown, defaut: number): number {
  const n = Number(String(texte).replace(',', '.').replace(/[^\d.]/g, ''));
  return String(texte).trim() !== '' && !isNaN(n) ? n : defaut;
}
interface Tarifs {
  matin: number; soirCourt: number; soirLong: number; bascule: string; adultesMinSoir: number;
  limiteMatin: string; debutSoir: string;
}

function tarifsPeri_(): Tarifs {
  return {
    matin: nombre_(parametre_('tarif_matin', 3), 3),
    soirCourt: nombre_(parametre_('tarif_soir_court', 6), 6),
    soirLong: nombre_(parametre_('tarif_soir_long', 9), 9),
    bascule: heure_(String(parametre_('heure_bascule_soir', '17:15'))) || '17:15',
    adultesMinSoir: nombre_(parametre_('adultes_min_soir', 2), 2),
    limiteMatin: heure_(String(parametre_('heure_limite_matin', '08:35'))) || '08:35',
    debutSoir: heure_(String(parametre_('debut_facturation_soir', '16:20'))) || '16:20',
  };
}
/**
 * Montant d'un pointage d'enfant (état final) :
 *  - absent (ou pas pointé) : 0 € ;
 *  - matin présent : tarif_matin, si l'arrivée est avant heure_limite_matin (8h35) ;
 *  - soir : départ ≤ heure_bascule_soir → tarif_soir_court, après → tarif_soir_long ;
 *  - soir sans départ : 0 € et anomalie « départ non pointé » (rien n'est deviné : un admin corrige) ;
 *  - hors facturation (horsFacture) : arrivé le matin à heure_limite_matin ou après, ou parti le soir avant
 *    debut_facturation_soir (tolérance pour un parent en retard). Compté dans l'effectif, absent de la synthèse.
 * Un de ses parents encadrait (pointé présent) : ses créneaux sont offerts, voir creneauxOfferts_. Le soir, s'il reste
 * une heure sans le parent, elle est facturée tarif_soir_court.
 */
function facturer_(l: LignePointage, tarifs: Tarifs, moments: Moments, parentsPointes: LignePointage[]): {
  montant: number; forfait: string; offerts: number; anomalie: string; horsFacture?: boolean;
} {
  if (!l || l.statut !== 'present')
    return { montant: 0, forfait: '', offerts: 0, anomalie: '' };
  if (l.creneau === 'soir' && !l.depart)
    return { montant: 0, forfait: '', offerts: 0, anomalie: 'départ non pointé' };
  if ((l.creneau === 'matin' && l.arrivee && l.arrivee >= tarifs.limiteMatin) || (l.creneau === 'soir' && l.depart < tarifs.debutSoir))
    return { montant: 0, forfait: '', offerts: 0, anomalie: '', horsFacture: true };
  const { total, offerts } = creneauxOfferts_(l, tarifs, moments, parentsPointes);
  // Sans l'heure de départ du parent, on ne sait pas ce qu'il a encadré : facturé normalement, et signalé.
  const anomalie = parentsPointes.some((p) => !p.arrivee || !p.depart) ? 'départ du parent bénévole non pointé' : '';
  if (offerts && offerts === total)
    return { montant: 0, forfait: '', offerts, anomalie };
  if (l.creneau === 'matin')
    return { montant: tarifs.matin, forfait: 'matin', offerts, anomalie };
  return offerts || l.depart <= tarifs.bascule ? { montant: tarifs.soirCourt, forfait: 'soir_court', offerts, anomalie }
    : { montant: tarifs.soirLong, forfait: 'soir_long', offerts, anomalie };
}
/**
 * Les créneaux où l'enfant était là (le matin, ou chaque heure du soir, coupée à heure_bascule_soir), et combien sont
 * offerts : un de ses parents était pointé présent au moins la moitié du temps que l'enfant y a passé
 * (un parent pointé à 16h20, ou parti à 17h20, ne change donc rien).
 */
function creneauxOfferts_(l: LignePointage, tarifs: Tarifs, moments: Moments, parentsPointes: LignePointage[]): { total: number; offerts: number } {
  const m = moments[l.creneau];
  if (!m)
    return { total: 0, offerts: 0 };
  const tranches = l.creneau === 'soir' ? [['00:00', tarifs.bascule], [tarifs.bascule, '24:00']] : [['00:00', '24:00']];
  let total = 0;
  let offerts = 0;
  for (const [debut, fin] of tranches) {
    const de = Math.max(minutes_(debut), minutes_(l.arrivee || m.debut));
    const a = Math.min(minutes_(fin), minutes_(l.depart || m.fin));
    if (a <= de)
      continue;
    total++;
    const couvert = parentsPointes.some((p) => p.arrivee && p.depart
      && Math.min(a, minutes_(p.depart)) - Math.max(de, minutes_(p.arrivee)) >= (a - de) / 2);
    if (couvert)
      offerts++;
  }
  return { total, offerts };
}
// ---------------------------------------------------------------------------
// Synthèse (onglet peri_synthese)
// ---------------------------------------------------------------------------
/**
 * Recalcule entièrement l'onglet peri_synthese à partir de peri_pointages (état final de chaque pointage).
 * Lancé chaque nuit (déclencheur), en cochant « recalculer_synthese_peri » dans parametres, ou depuis l'éditeur.
 *
 * Une ligne par personne et par mois :
 *  - section enfant   : matins, soirs_court, soirs_long, montant_eur, hors_inscription (nombre de créneaux),
 *                       anomalies (« départ non pointé 12/11 », non facturé tant qu'un admin n'a pas corrigé),
 *                       creneaux_offerts (un de ses parents encadrait, pointé présent : non facturés) ;
 *  - section salarie  : heures réellement pointées (départ − arrivée), le soir seulement : le matin, les
 *                       salariés sont présents d'office et ces heures ne comptent pas ;
 *  - section stagiaire : heures pointées des stagiaires (onglet salaries, statut « stagiaire »), matin compris ;
 *  - section benevole : idem, pour les parents encadrants. Ce sont elles qui remplissent heures_periscolaire
 *                       de l'onglet heures (nom = celui de l'onglet parents).
 */
interface LigneSynthese {
  section: string; mois: string; annee_scolaire: string; personne_id: string; nom: string; famille: string;
  matins: number; soirs_court: number; soirs_long: number; montant_eur: number; hors_inscription: number; anomalies: string[]; heures: number;
  creneaux_offerts: number;
}

function recalculerSynthesePeri(): string {
  const tarifs = tarifsPeri_();
  const moments = momentsPeri_();
  const etat = etatPointages_();
  const enfants: Record<string, Enfant> = {};
  for (const e of lireEnfants_())
    enfants[e.id] = e;
  const parents: Record<string, Parent> = {};
  for (const p of lireParents_())
    parents[p.id] = p;
  const salaries: Record<string, Salarie> = {};
  for (const s of lireSalaries_())
    salaries[s.id] = s;
  const lignes: Record<string, LigneSynthese> = {};
  const ligne = (section: string, mois: string, id: string, nom: string, famille: string): LigneSynthese => {
    const cle = `${section}|${mois}|${id}`;
    return lignes[cle] || (lignes[cle] = {
      section, mois, annee_scolaire: anneeScolaire_(`${mois}-01`), personne_id: id, nom, famille,
      matins: 0, soirs_court: 0, soirs_long: 0, montant_eur: 0, hors_inscription: 0, anomalies: [], heures: 0, creneaux_offerts: 0,
    });
  };
  const cles = Object.keys(etat).sort();
  for (const k of cles) {
    const l = etat[k];
    const mois = l.date.slice(0, 7);
    const jj = `${l.date.slice(8, 10)}/${l.date.slice(5, 7)}`;
    if (l.type === 'enfant') {
      const e = enfants[l.personne_id];
      const nom = e ? [e.prenom, e.nom].filter(Boolean).join(' ') : l.personne_id;
      const famille = e ? e.parents.map((id) => (parents[id] && parents[id].famille) || '').filter(Boolean)[0] || '' : '';
      const parentsPointes = (e ? e.parents : []).map((id) => etat[`${l.date}|${l.creneau}|adulte|${id}`])
        .filter((x) => x && x.statut === 'present');
      const f = facturer_(l, tarifs, moments, parentsPointes);
      // Absent, ou présent hors des heures facturées (avant 16h20 le soir, à partir de 8h35 le matin) : pas de ligne.
      if (l.statut !== 'present' || f.horsFacture)
        continue;
      const s = ligne('enfant', mois, l.personne_id, nom, famille);
      if (f.forfait === 'matin')
        s.matins++;
      if (f.forfait === 'soir_court')
        s.soirs_court++;
      if (f.forfait === 'soir_long')
        s.soirs_long++;
      s.montant_eur += f.montant;
      s.creneaux_offerts += f.offerts;
      if (l.inscrit === 'non')
        s.hors_inscription++;
      if (f.anomalie)
        s.anomalies.push(`${f.anomalie} ${jj} ${l.creneau}`);
    }
    else if (l.type === 'adulte' && l.statut === 'present') {
      const salarie = /^S/.test(l.personne_id) && salaries[l.personne_id];
      const stagiaire = !!salarie && salarie.stagiaire;
      // Le matin des salariés n'est pas compté (présents d'office, déjà dans leur temps de travail). Celui des stagiaires, si.
      if (l.creneau === 'matin' && /^S/.test(l.personne_id) && !stagiaire)
        continue;
      const p = parents[l.personne_id];
      const nom = salarie ? salarie.nom : p ? p.nom : l.personne_id;
      const s = ligne(stagiaire ? 'stagiaire' : salarie ? 'salarie' : 'benevole', mois, l.personne_id, nom, p ? p.famille : '');
      if (!l.arrivee || !l.depart) {
        s.anomalies.push(`départ non pointé ${jj} ${l.creneau}`);
        continue;
      }
      s.heures += (minutes_(l.depart) - minutes_(l.arrivee)) / 60;
    }
  }
  const ordre: Record<string, number> = { enfant: 0, salarie: 1, stagiaire: 2, benevole: 3 };
  const res = Object.keys(lignes).map((k) => lignes[k])
    .sort((a, b) => ordre[a.section] - ordre[b.section] || a.mois.localeCompare(b.mois) || a.nom.localeCompare(b.nom, 'fr'))
    .map((s) => ({ ...s, anomalies: s.anomalies.join(' ; '), heures: Math.round(s.heures * 100) / 100,
    montant_eur: Math.round(s.montant_eur * 100) / 100 }));
  avecVerrou_(() => {
    const sh = feuille_(ONGLETS.synthese);
    // Onglet créé par une ancienne version : on ajoute les colonnes apparues depuis.
    const presentes = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getDisplayValues()[0].map(cleColonne_);
    for (const c of COLONNES[ONGLETS.synthese].filter((x) => presentes.indexOf(x) === -1))
      sh.getRange(1, sh.getLastColumn() + 1).setValue(c).setFontWeight('bold');
    if (sh.getLastRow() > 1)
      sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
    if (res.length) {
      const entetes = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(cleColonne_);
      positions_(entetes, ONGLETS.synthese, COLONNES[ONGLETS.synthese]);
      const plage = sh.getRange(2, 1, res.length, entetes.length);
      // mois et annee_scolaire en texte : sinon Sheets transforme « 2026-11 » en date.
      for (const c of ['mois', 'annee_scolaire'])
        sh.getRange(2, entetes.indexOf(c) + 1, res.length, 1).setNumberFormat('@');
      plage.setValues(res.map((o) => entetes.map((c) => { const v = (o as Record<string, unknown>)[c]; return v === undefined ? '' : v; })));
    }
    SpreadsheetApp.flush();
  });
  const bilan = `peri_synthese recalculée : ${res.length} ligne(s).`;
  console.log(bilan);
  return bilan;
}
/** Déclencheur de nuit : missions récurrentes (Recurrentes.ts), puis synthèse. L'un en échec n'empêche pas l'autre. */
function surNuitPeri(): void {
  try {
    console.log(retirerMissionsFermees_());
  }
  catch (e) {
    console.error(`Fermetures : ${(e as Error).message}`);
  }
  try {
    console.log(ajouterMissionsRecurrentes_());
  }
  catch (e) {
    console.error(`Missions récurrentes : ${(e as Error).message}`);
  }
  recalculerSynthesePeri();
  signalerModification_(); // missions récurrentes ajoutées, nouveau jour : le site reçoit l'instantané
}
/**
 * Déclencheur « modification » du classeur : la case « recalculer_synthese_peri » de parametres, une fois cochée,
 * relance le calcul puis se décoche. (Un menu ne marche pas ici : le script n'est pas rattaché au classeur.)
 */
function surEditionClasseur(e: GoogleAppsScript.Events.SheetsOnEdit): void {
  if (!e || !e.range)
    return;
  const sh = e.range.getSheet();
  if (sh.getName() !== ONGLETS.parametres || !estVrai_(e.range.getDisplayValue()))
    return;
  const ligne = sh.getRange(e.range.getRow(), 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  const entetes = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0].map(cleColonne_);
  const colValeur = entetes.indexOf('valeur');
  if (ligne[entetes.indexOf('parametre')] !== 'recalculer_synthese_peri' || e.range.getColumn() !== colValeur + 1)
    return;
  let bilan: string;
  try {
    bilan = recalculerSynthesePeri();
  }
  catch (err) {
    bilan = `Échec du calcul : ${(err as Error).message}`;
  }
  e.range.setValue(false);
  const colRemarque = entetes.indexOf('remarque');
  if (colRemarque !== -1)
    sh.getRange(e.range.getRow(), colRemarque + 1)
      .setValue(`Cocher pour recalculer peri_synthese. Dernier calcul : ${Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy HH:mm')} (${bilan})`);
}
// ---------------------------------------------------------------------------
// Mise en place (depuis l'éditeur)
// ---------------------------------------------------------------------------
/**
 * À lancer une fois depuis l'éditeur, sur le classeur existant. Relançable sans risque :
 *  - crée les onglets salaries, peri_pointages et peri_synthese s'ils manquent ;
 *  - ajoute la colonne encadrant_peri (cases à cocher) à l'onglet parents si elle manque ;
 *  - ajoute les réglages du pointage à parametres s'ils manquent (sans toucher aux valeurs existantes) ;
 *  - retire de parametres les réglages Slack des anciennes versions (PARAMETRES_RETIRES) ;
 *  - repose les formules (heures_periscolaire = heures pointées par les bénévoles) ;
 *  - réinstalle les déclencheurs (dont le recalcul de nuit de la synthèse).
 */
function installerPointage(): string {
  verifierLanceDepuisEditeur_();
  const ss = classeur_();
  const bilan = creerOngletsPointage_(ss);
  poserFormules_();
  installerDeclencheur_();
  signalerModification_();
  bilan.push('formules reposées, déclencheurs réinstallés');
  const texte = `Pointage du périscolaire installé :\n- ${bilan.join('\n- ')}\n\n`
    + 'Pensez à remplir la ligne « admins » de parametres et l’onglet salaries (avec les numéros de téléphone).';
  console.log(texte);
  return texte;
}
function creerOngletsPointage_(ss: GoogleAppsScript.Spreadsheet.Spreadsheet): string[] {
  const bilan: string[] = [];
  const salaries = ss.getSheetByName(ONGLETS.salaries);
  if (!salaries) {
    const sh = nouvelOnglet_(ss, ONGLETS.salaries);
    formaterColonne_(sh, ONGLETS.salaries, 'telephone', '@');
    casesACocher_(sh, ONGLETS.salaries, ['actif']);
    bilan.push('onglet salaries créé');
  } else {
    // Onglet créé par une ancienne version (connexion par e-mail) : il lui manque la colonne telephone.
    const entetes = salaries.getRange(1, 1, 1, Math.max(1, salaries.getLastColumn())).getDisplayValues()[0].map(cleColonne_);
    const manquantes = COLONNES[ONGLETS.salaries].filter((c) => entetes.indexOf(c) === -1);
    manquantes.forEach((c, i) => {
      const col = salaries.getLastColumn() + 1;
      salaries.getRange(1, col).setValue(c).setFontWeight('bold');
      if (c === 'telephone') salaries.getRange(2, col, 1000, 1).setNumberFormat('@');
      if (c === 'actif') salaries.getRange(2, col, 1000, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
      if (i === manquantes.length - 1) {
        bilan.push(`colonne(s) ajoutée(s) à salaries : ${manquantes.map((x) => (x === 'statut'
          ? 'statut (vide = salarié, « stagiaire » pour un stagiaire)' : `${x} (à remplir)`)).join(', ')}`);
      }
    });
  }
  if (!ss.getSheetByName(ONGLETS.pointages)) {
    const sh = nouvelOnglet_(ss, ONGLETS.pointages);
    for (const c of ['date', 'arrivee', 'depart'])
      formaterColonne_(sh, ONGLETS.pointages, c, '@');
    sh.protect().setDescription('Écrit uniquement par l’appli').setWarningOnly(true);
    bilan.push('onglet peri_pointages créé');
  }
  if (!ss.getSheetByName(ONGLETS.synthese)) {
    const sh = nouvelOnglet_(ss, ONGLETS.synthese);
    sh.protect().setDescription('Calculé automatiquement chaque nuit').setWarningOnly(true);
    bilan.push('onglet peri_synthese créé');
  }
  const parents = ss.getSheetByName(ONGLETS.parents);
  if (parents) {
    const entetes = parents.getRange(1, 1, 1, parents.getLastColumn()).getDisplayValues()[0].map(cleColonne_);
    if (entetes.indexOf('encadrant_peri') === -1) {
      const col = parents.getLastColumn() + 1;
      parents.getRange(1, col).setValue('encadrant_peri').setFontWeight('bold');
      parents.getRange(2, col, 1000, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
      bilan.push('colonne encadrant_peri ajoutée à parents');
    }
  }
  const parametres = ss.getSheetByName(ONGLETS.parametres);
  if (parametres) {
    const existants = parametres.getDataRange().getDisplayValues().map((l) => l[0]);
    const manquants = PARAMETRES_POINTAGE.filter((p) => existants.indexOf(p.parametre) === -1);
    if (manquants.length) {
      ajouterLignes_(ONGLETS.parametres, manquants as unknown as Record<string, unknown>[]);
      bilan.push(`réglages ajoutés à parametres : ${manquants.map((p) => p.parametre).join(', ')}`);
    }
    // De bas en haut : supprimer une ligne décale les suivantes.
    const retires: number[] = [];
    parametres.getDataRange().getDisplayValues().map((l) => l[0]).forEach((nom, i) => {
      if (PARAMETRES_RETIRES.indexOf(nom) !== -1) retires.unshift(i + 1);
    });
    for (const n of retires) parametres.deleteRow(n);
    if (retires.length) bilan.push(`${retires.length} ancien(s) réglage(s) Slack retiré(s) de parametres`);
    // Case à cocher du recalcul à la demande.
    const lignes = parametres.getDataRange().getDisplayValues();
    const i = lignes.findIndex((l) => l[0] === 'recalculer_synthese_peri');
    const colValeur = lignes[0].map(cleColonne_).indexOf('valeur');
    if (i > 0 && colValeur !== -1)
      parametres.getRange(i + 1, colValeur + 1).setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  }
  if (!bilan.length)
    bilan.push('onglets, colonne et réglages déjà en place');
  return bilan;
}
// ---------------------------------------------------------------------------
// Petits utilitaires
// ---------------------------------------------------------------------------
/** Premier jour de périscolaire à partir de « depuis » (inclus), hors fermetures. Pour essayerSlack. */
function prochainJourPeri_(depuis: string, moments: Moments): string {
  const jours = ([] as number[]).concat(moments.matin ? moments.matin.jours : [], moments.soir ? moments.soir.jours : []);
  const fermetures = lireFermetures_();
  for (let i = 0; i < 60; i++) {
    const d = ajouterJours_(depuis, i);
    const j = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (jours.indexOf(j) !== -1 && !fermetures.some((f) => d >= f.debut && d <= f.fin))
      return d;
  }
  return depuis;
}
function minutes_(h: string): number {
  const m = String(h).match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}
/** « 2026-11-03 » → « 2026-2027 ». */
function anneeScolaire_(iso: string): string {
  const debut = Number(rentreeScolaire_(iso).slice(0, 4));
  return `${debut}-${debut + 1}`;
}
