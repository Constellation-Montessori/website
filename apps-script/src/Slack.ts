/**
 * Alertes Slack du périscolaire, postées dans un canal par un « webhook entrant ». Seulement l'important :
 *
 *  1. Inscription de dernier moment : un enfant vient d'être inscrit pour un créneau du jour même
 *     (possible jusqu'à HEURE_LIMITE_PERI, voir Peri.ts). Réglage : slack_inscription_jour_meme.
 *  2. Il manque des parents : un créneau du soir avec moins de bénévoles inscrits que benevoles_necessaires dans les
 *     missions « Périscolaire » (aucun, ou 1 seul quand il en faut 2).
 *     Envoyée la veille (slack_manque_parents_veille) et, si rien n'a changé, le jour même (slack_manque_parents_jour).
 *  3. Pointage à compléter : le soir à slack_oublis_soir (19:00), les départs non pointés et autres oublis du jour,
 *     tant que tout le monde peut encore les corriger (jusqu'à minuit).
 *  4. Missions à pourvoir : chaque jour à slack_missions_a_pourvoir (10:00), les missions hors périscolaire des 2 prochains
 *     jours où il manque du monde (ménage, entretien, surveillance du midi…).
 *
 * Rien à signaler = aucun message. Les réglages sont dans parametres ; case vide = alerte coupée.
 *
 * Mise en place (une fois) :
 *  1. Dans Slack, créer une application avec un webhook entrant vers le canal (de préférence privé).
 *  2. Éditeur Apps Script → Paramètres du projet → Propriétés du script : ajouter SLACK_WEBHOOK_PERI = l'adresse
 *     du webhook (https://hooks.slack.com/services/…). Elle ne va ni dans le classeur ni dans le code : quiconque
 *     la connaît peut écrire dans le canal.
 *  3. Lancer installerPointage (ajoute les réglages slack_… et le déclencheur), puis essayerSlack.
 *
 * Un déclencheur passe tous les quarts d'heure (surQuartDHeurePeri). Un envoi raté est retenté au passage suivant.
 * Les enfants sont nommés « Prénom I. ».
 */
const PROPRIETE_WEBHOOK_SLACK = 'SLACK_WEBHOOK_PERI';
const PROPRIETE_ENVOIS_SLACK = 'SLACK_ENVOIS_PERI';
const RETARD_MAX_SLACK_MIN = 120;

/**
 * Un message. texte : le résumé des notifications (téléphone). Affiché dans Slack : titre en gros, corps (mrkdwn),
 * puis le lien vers l'Espace parents et une note en petit.
 */
interface MessageSlack { texte: string; titre: string; corps: string; lien?: { ancre: string; libelle: string }; note?: string }
/** Gardé d'un passage à l'autre : date du dernier envoi de chaque alerte, dernière ligne lue de peri_inscriptions. */
type EnvoisSlack = Record<string, string | number>;
type CreneauPeri = ReturnType<typeof lireCreneauxPeri_>[number];
interface InscriptionTardive { enfant: string; date: string; creneau: CreneauPeri }

/** Messages envoyés à une heure réglée dans parametres (null = rien à signaler ce jour-là). */
const MESSAGES_A_HEURE: { parametre: string; fabriquer: (aujourdhui: string) => MessageSlack | null }[] = [
  { parametre: 'slack_manque_parents_veille', fabriquer: (d) => messageManqueParents_(ajouterJours_(d, 1)) },
  { parametre: 'slack_manque_parents_jour', fabriquer: (d) => messageManqueParents_(d) },
  { parametre: 'slack_missions_a_pourvoir', fabriquer: (d) => messageMissionsAPourvoir_(d) },
  { parametre: 'slack_oublis_soir', fabriquer: (d) => messageOublis_(d) },
];

// ---------------------------------------------------------------------------
// Déclencheur et essais depuis l'éditeur
// ---------------------------------------------------------------------------

/** Déclencheur (tous les quarts d'heure). Une alerte en échec n'empêche pas les autres. */
function surQuartDHeurePeri(): void {
  if (!webhookSlack_()) return;
  const essayer = (nom: string, f: () => void) => {
    try { f(); } catch (e) { console.error(`Slack, ${nom} : ${(e as Error).message}`); }
  };
  for (const m of MESSAGES_A_HEURE) essayer(m.parametre, () => envoyerAHeure_(m.parametre, m.fabriquer));
  essayer('slack_inscription_jour_meme', alerterInscriptionsTardives_);
}

/**
 * À lancer depuis l'éditeur après avoir posé SLACK_WEBHOOK_PERI : envoie un exemple d'inscription de dernier moment
 * (enfant fictif) et l'alerte « il manque des parents » du prochain jour de périscolaire. N'empêche pas les vrais envois.
 */
function essayerSlack(): string {
  verifierLanceDepuisEditeur_();
  if (!webhookSlack_()) throw new Error(`Ajoutez d’abord la propriété du script ${PROPRIETE_WEBHOOK_SLACK} (adresse du webhook Slack).`);
  const date = prochainJourPeri_(aujourdhui_(), momentsPeri_());
  const essai = (m: MessageSlack) => envoyerSlack_({ ...m, texte: `Essai : ${m.texte}`, titre: `🧪 Essai · ${m.titre}` });
  const creneau = creneauxDuJour_(date)[0];
  if (creneau) essai(messageTardif_([{ enfant: 'Prénom N. (exemple)', date, creneau }]));
  const manque = messageManqueParents_(date);
  if (manque) essai(manque);
  const bilan = `Slack : exemple d’inscription de dernier moment ${creneau ? 'envoyé' : 'impossible (aucun créneau)'} ; `
    + `${date} : ${manque ? 'alerte « il manque des parents » envoyée' : 'assez de parents sur chaque créneau du soir, pas d’alerte'}.`;
  console.log(bilan);
  return bilan;
}

/** Part au premier passage après l'heure réglée, une fois par jour, et pas plus de 2 heures en retard. */
function envoyerAHeure_(parametre: string, fabriquer: (aujourdhui: string) => MessageSlack | null): void {
  const aujourdhui = aujourdhui_();
  const heure = heure_(String(parametre_(parametre, '')));
  if (!heure || envoisSlack_()[parametre] === aujourdhui) return;
  const retard = minutes_(Utilities.formatDate(new Date(), TZ, 'HH:mm')) - minutes_(heure);
  if (retard < 0 || retard > RETARD_MAX_SLACK_MIN) return;
  const message = fabriquer(aujourdhui);
  if (message) envoyerSlack_(message);
  noterEnvoiSlack_(parametre, aujourdhui);
}

// ---------------------------------------------------------------------------
// Alerte 1 : inscription de dernier moment
// ---------------------------------------------------------------------------

/**
 * Regarde les lignes ajoutées à peri_inscriptions depuis le dernier passage (l'onglet n'est écrit qu'en ajout).
 * Une case cochée puis décochée entre deux passages ne donne rien ; une fratrie donne un seul message.
 */
function alerterInscriptionsTardives_(): void {
  const derniere = feuille_(ONGLETS.inscriptions).getLastRow();
  const vues = envoisSlack_().inscriptions;
  const active = parametre_('slack_inscription_jour_meme', '') !== '';
  // Premier passage, alerte coupée ou lignes supprimées à la main : on repart de la fin, sans alerter sur le passé.
  if (typeof vues !== 'number' || !active || derniere < vues) { noterEnvoiSlack_('inscriptions', derniere); return; }
  if (derniere === vues) return;

  const lignes = lireLignes_(ONGLETS.inscriptions);
  const avant: Record<string, boolean> = {};
  const apres: Record<string, boolean> = {};
  let lue = derniere;
  for (const l of lignes) {
    const n = Number(l._ligne);
    const statut = l.statut.toLowerCase();
    lue = Math.max(lue, n);
    if (statut !== 'present' && statut !== 'absent') continue;
    (n <= vues ? avant : apres)[`${dateIso_(l.date)}|${l.creneau}|${l.enfant_id}`] = statut === 'present';
  }

  const aujourdhui = aujourdhui_();
  const maintenant = Utilities.formatDate(new Date(), TZ, 'HH:mm');
  const noms: Record<string, string> = {};
  for (const e of lireEnfants_()) noms[e.id] = nomCourt_(e.prenom, e.nom);
  const tardives: InscriptionTardive[] = [];
  for (const cle of Object.keys(apres)) {
    const [date, code, enfantId] = cle.split('|');
    if (date !== aujourdhui || !apres[cle] || avant[cle]) continue;
    const creneau = creneauxDuJour_(date).find((c) => c.code === code);
    if (!creneau || (creneau.fin || creneau.debut) <= maintenant) continue; // créneau déjà terminé
    tardives.push({ enfant: noms[enfantId] || enfantId, date, creneau });
  }
  if (tardives.length) envoyerSlack_(messageTardif_(tardives));
  noterEnvoiSlack_('inscriptions', lue); // seulement après l'envoi : en cas de panne de Slack, on recommence
}

/**
 *   🔔 Inscription de dernier moment                       (titre)
 *   • *Inès M.* · aujourd’hui, 17h15–18h15
 *   ⚠️ *17h15–18h15* · il manque *1 parent* (1 inscrit sur 2)   (seulement s'il en manque, avec le lien)
 */
function messageTardif_(tardives: InscriptionTardive[]): MessageSlack {
  const groupes: { date: string; creneau: CreneauPeri; noms: string[] }[] = [];
  for (const t of tardives) {
    let g = groupes.find((x) => x.date === t.date && x.creneau.code === t.creneau.code);
    if (!g) groupes.push(g = { date: t.date, creneau: t.creneau, noms: [] });
    g.noms.push(t.enfant);
  }
  groupes.sort((a, b) => (a.date + a.creneau.debut).localeCompare(b.date + b.creneau.debut));
  const quand = (g: { date: string; creneau: CreneauPeri }) => `${quandJour_(g.date)}, ${plageLisible_(g.creneau)}`;
  const lignes = groupes.map((g) => `• *${g.noms.join(', ')}* · ${quand(g)}`);
  let manque = false;
  for (const g of groupes) {
    const m = manqueParents_(g.date, g.creneau);
    if (m) { manque = true; lignes.push(`⚠️ *${plageLisible_(g.creneau)}* · ${texteManque_(m)}`); }
  }
  return {
    texte: `Inscription de dernier moment : ${groupes.map((g) => `${g.noms.join(', ')} (${quand(g)})`).join(' ; ')}`,
    titre: '🔔 Inscription de dernier moment',
    corps: lignes.join('\n'),
    lien: manque ? { ancre: 'missions', libelle: 'S’inscrire à la mission' } : undefined,
  };
}

// ---------------------------------------------------------------------------
// Alerte 2 : il manque des parents
// ---------------------------------------------------------------------------

/**
 *   🚨 Il manque des parents demain soir                   (titre)
 *   _Vendredi 4 décembre_
 *   🟠 *16h15–17h15* · il manque *1 parent* (1 inscrit sur 2) · 3 enfants inscrits
 *   🔴 *17h15–18h15* · il manque *2 parents* · aucun enfant pour l’instant
 *   👉 S’inscrire à la mission
 * null s'il y a assez de parents sur chaque créneau du soir, ou s'il n'y a pas de périscolaire ce jour-là.
 */
function messageManqueParents_(date: string): MessageSlack | null {
  const manques = creneauxDuJour_(date).map((c) => ({ c, m: manqueParents_(date, c) }))
    .filter((x): x is { c: CreneauPeri; m: ManqueParents } => !!x.m);
  if (!manques.length) return null;
  const presences = presencesDuJour_(date);
  const actifs = lireEnfants_().filter((e) => e.actif);
  const lignes = manques.map(({ c, m }) => {
    const n = actifs.filter((e) => presences[`${date}|${c.code}|${e.id}`]).length;
    return `${m.inscrits ? '🟠' : '🔴'} *${plageLisible_(c)}* · ${texteManque_(m)} · `
      + `${n ? `${n} enfant${n > 1 ? 's' : ''} inscrit${n > 1 ? 's' : ''}` : 'aucun enfant pour l’instant'}`;
  });
  const quand = quandJour_(date);
  const proche = quand === 'aujourd’hui' || quand === 'demain';
  return {
    texte: `Il manque des parents ${jourEnLettres_(date)} : ${manques.map(({ c, m }) => `${plageLisible_(c)} (${texteManque_(m).replace(/\*/g, '')})`).join(', ')}`,
    titre: `🚨 Il manque des parents ${quand === 'aujourd’hui' ? 'ce soir' : quand === 'demain' ? 'demain soir' : jourEnLettres_(date)}`,
    corps: (proche ? `_${majuscule_(jourEnLettres_(date))}_\n` : '') + lignes.join('\n'),
    lien: { ancre: 'missions', libelle: 'S’inscrire à la mission' },
  };
}

interface ManqueParents { inscrits: number; besoin: number }

/**
 * Combien de parents sont inscrits et combien il en faut, ou null s'il y en a assez. Compte les noms des missions
 * « Périscolaire » qui recouvrent le créneau ; sans mission (ou sans nombre), il en faut au moins 1.
 * Les salariés du planning ne comptent pas, sauf celui qui s'inscrit à la mission (il remplace un parent). Le matin est tenu par les salariés : jamais d'alerte.
 */
function manqueParents_(date: string, c: CreneauPeri): ManqueParents | null {
  if (c.debut < HEURE_MIDI) return null;
  const missions = missionsPeriDuJour_(date).filter((m) => m.debut < (c.fin || '24:00') && (m.fin || '24:00') > c.debut);
  const inscrits = missions.reduce((n, m) => n + m.noms.length, 0);
  const besoin = Math.max(1, missions.reduce((n, m) => n + m.necessaires, 0));
  return inscrits >= besoin ? null : { inscrits, besoin };
}

/** « il manque *2 parents* », « il manque *1 parent* (1 inscrit sur 2) ». */
function texteManque_(m: ManqueParents): string {
  const n = m.besoin - m.inscrits;
  return `il manque *${n} parent${n > 1 ? 's' : ''}*${m.inscrits ? ` (${m.inscrits} inscrit${m.inscrits > 1 ? 's' : ''} sur ${m.besoin})` : ''}`;
}

// ---------------------------------------------------------------------------
// Message 4 : missions à pourvoir (ménage, entretien, surveillance du midi…)
// ---------------------------------------------------------------------------

/** Combien de jours à l'avance (demain, après-demain). */
const JOURS_MISSIONS_A_POURVOIR = 2;

/**
 *   🙋 Missions à pourvoir                                 (titre)
 *   *Demain, vendredi 4 décembre*
 *   • *Ménage de la classe* · 18h30–20h · École · il manque *2 personnes*
 *
 *   *Samedi 5 décembre*
 *   • *Récupérer du sable* · horaires à définir · il manque *1 personne*
 *   👉 S’inscrire à une mission
 * Les missions « Périscolaire » ont leur propre alerte (message 2). null s'il ne manque personne.
 */
function messageMissionsAPourvoir_(aujourdhui: string): MessageSlack | null {
  const fin = ajouterJours_(aujourdhui, JOURS_MISSIONS_A_POURVOIR);
  const manques = missionsAVenir_().filter((m) => m.date > aujourdhui && m.date <= fin && !estMissionPeri_(m.type)
    && m.inscrits.length < m.necessaires);
  if (!manques.length) return null;
  const blocs: string[] = [];
  let date = '';
  for (const m of manques) {
    if (m.date !== date) {
      date = m.date;
      const quand = quandJour_(date);
      blocs.push(`${blocs.length ? '\n' : ''}*${quand === 'demain' ? `Demain, ${jourEnLettres_(date)}` : majuscule_(jourEnLettres_(date))}*`);
    }
    const n = m.necessaires - m.inscrits.length;
    const horaires = m.debut ? (m.fin ? `${heureLisible_(m.debut)}–${heureLisible_(m.fin)}` : `dès ${heureLisible_(m.debut)}`) : 'horaires à définir';
    blocs.push(`• *${m.intitule}* · ${horaires}${m.lieu ? ` · ${m.lieu}` : ''} · il manque *${n} personne${n > 1 ? 's' : ''}*`);
  }
  return {
    texte: `Missions à pourvoir : ${manques.map((m) => `${jourEnLettres_(m.date)} ${m.intitule}`).join(', ')}`,
    titre: '🙋 Missions à pourvoir',
    corps: blocs.join('\n'),
    lien: { ancre: 'missions', libelle: 'S’inscrire à une mission' },
  };
}

// ---------------------------------------------------------------------------
// Message 3 : pointage à compléter
// ---------------------------------------------------------------------------

/**
 *   ✏️ Pointage à compléter · jeudi 3 décembre             (titre)
 *   • *Soir* · départ non pointé : Noé P.
 *   • *Soir* · venu sans inscription : Zoé D.
 *   👉 Compléter le pointage
 *   (en petit) Tout encadrant peut le corriger jusqu'à minuit…
 * null si tout est complet, ou s'il n'y a pas de périscolaire ce jour-là.
 */
function messageOublis_(date: string): MessageSlack | null {
  const jour = semainePeri_(date).jours.find((x) => x.date === date);
  if (!jour || jour.fermeture) return null;
  const etat = etatPointages_((l) => l.date === date);
  const noms: Record<string, string> = {};
  for (const e of lireEnfants_()) noms[e.id] = nomCourt_(e.prenom, e.nom);
  for (const a of encadrantsPeri_(true)) noms[a.id] = nomCourt_(a.prenom, a.nomFamille);
  const lignes: string[] = [];
  for (const m of jour.moments) {
    const moment = m.moment === 'matin' ? 'Matin' : 'Soir';
    const pointes = Object.keys(etat).map((k) => etat[k]).filter((l) => l.creneau === m.moment);
    const presents = pointes.filter((l) => l.statut === 'present');
    const ajouter = (un: string, plusieurs: string, ids: string[]) => {
      if (ids.length) lignes.push(`• *${moment}* · ${ids.length > 1 ? plusieurs : un} : ${ids.map((id) => noms[id] || id).join(', ')}`);
    };
    if (!pointes.length) {
      if (m.enfants.length) lignes.push(`• *${moment}* · rien n’a été pointé (${m.enfants.length} enfant${m.enfants.length > 1 ? 's inscrits' : ' inscrit'})`);
      continue;
    }
    // Le matin, le départ des enfants n'est pas pointé (c'est l'heure d'entrée en classe).
    ajouter('départ non pointé', 'départs non pointés',
      presents.filter((l) => !l.depart && (m.moment === 'soir' || l.type === 'adulte')).map((l) => l.personne_id));
    ajouter('venu sans inscription', 'venus sans inscription',
      presents.filter((l) => l.type === 'enfant' && l.inscrit === 'non').map((l) => l.personne_id));
    ajouter('inscrit mais pas pointé (absent ?)', 'inscrits mais pas pointés (absents ?)',
      m.enfants.map((e) => e.id).filter((id) => !pointes.some((l) => l.type === 'enfant' && l.personne_id === id)));
  }
  if (!lignes.length) return null;
  return {
    texte: `Pointage du ${jourEnLettres_(date)} : ${lignes.length} point${lignes.length > 1 ? 's' : ''} à compléter avant minuit`,
    titre: `✏️ Pointage à compléter · ${jourEnLettres_(date)}`,
    corps: lignes.join('\n'),
    lien: { ancre: 'periscolaire/pointage', libelle: 'Compléter le pointage' },
    note: 'Tout encadrant peut le corriger jusqu’à minuit, ensuite seulement les administrateurs.',
  };
}

// ---------------------------------------------------------------------------
// Envoi
// ---------------------------------------------------------------------------

function webhookSlack_(): string {
  return PropertiesService.getScriptProperties().getProperty(PROPRIETE_WEBHOOK_SLACK) || '';
}

function envoyerSlack_(message: MessageSlack): void {
  const url = webhookSlack_();
  if (!/^https:\/\/hooks\.slack\.com\//.test(url)) {
    throw new Error(`${PROPRIETE_WEBHOOK_SLACK} ne ressemble pas à une adresse de webhook Slack (https://hooks.slack.com/…).`);
  }
  const r = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      text: message.texte,
      blocks: blocsSlack_(message),
      unfurl_links: false,
    }),
    muteHttpExceptions: true,
  });
  if (r.getResponseCode() !== 200) throw new Error(`Slack a refusé le message (${r.getResponseCode()}) : ${r.getContentText()}`);
}

function envoisSlack_(): EnvoisSlack {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty(PROPRIETE_ENVOIS_SLACK) || '{}');
  } catch (e) {
    return {};
  }
}

/** Ne garde que les clés encore utilisées (les anciennes versions en rangeaient d'autres). */
function noterEnvoiSlack_(cle: string, valeur: string | number): void {
  const avant = envoisSlack_();
  if (avant[cle] === valeur) return;
  const envois: EnvoisSlack = {};
  for (const k of ['inscriptions'].concat(MESSAGES_A_HEURE.map((m) => m.parametre))) if (avant[k] !== undefined) envois[k] = avant[k];
  envois[cle] = valeur;
  PropertiesService.getScriptProperties().setProperty(PROPRIETE_ENVOIS_SLACK, JSON.stringify(envois));
}

// ---------------------------------------------------------------------------
/** Titre en gros (bloc header), corps, lien en gras, note en petit (bloc context). */
function blocsSlack_(m: MessageSlack): object[] {
  const texte = (t: string) => ({ type: 'mrkdwn', text: t.slice(0, 3000) });
  const blocs: object[] = [
    { type: 'header', text: { type: 'plain_text', text: m.titre.slice(0, 150), emoji: true } },
    { type: 'section', text: texte(m.corps) },
  ];
  if (m.lien) blocs.push({ type: 'section', text: texte(`👉 <${URL_ESPACE_PARENTS}#${m.lien.ancre}|*${m.lien.libelle}*>`) });
  if (m.note) blocs.push({ type: 'context', elements: [texte(m.note)] });
  return blocs;
}

// ---------------------------------------------------------------------------
// Petits utilitaires
// ---------------------------------------------------------------------------

/** Les créneaux du périscolaire ce jour-là (vide : pas de périscolaire, ou école fermée). */
function creneauxDuJour_(date: string): CreneauPeri[] {
  if (!date || lireFermetures_().some((f) => date >= f.debut && date <= f.fin)) return [];
  const jour = new Date(`${date}T12:00:00Z`).getUTCDay();
  return lireCreneauxPeri_().filter((c) => c.debut && c.jours.indexOf(jour) !== -1);
}

/** « jeudi 3 décembre ». */
function jourEnLettres_(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const mois = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  return `${NOMS_JOURS[d.getUTCDay()]} ${d.getUTCDate()} ${mois[d.getUTCMonth()]}`;
}

/** « 16h15–17h15 », « 10h–13h ». */
function plageLisible_(c: CreneauPeri): string {
  return c.fin ? `${heureLisible_(c.debut)}–${heureLisible_(c.fin)}` : heureLisible_(c.debut);
}

/** « 08:15 » → « 8h15 », « 10:00 » → « 10h ». */
function heureLisible_(x: string): string {
  return x.replace(/^0(?=\d)/, '').replace(/:00$/, 'h').replace(':', 'h');
}

/** « aujourd’hui », « demain », sinon « jeudi 3 décembre ». */
function quandJour_(date: string): string {
  const aujourdhui = aujourdhui_();
  return date === aujourdhui ? 'aujourd’hui' : date === ajouterJours_(aujourdhui, 1) ? 'demain' : jourEnLettres_(date);
}

function majuscule_(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
