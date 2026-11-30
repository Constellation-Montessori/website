/**
 * Messages Slack pour le suivi du périscolaire, postés dans un canal par un « webhook entrant ».
 *
 * Mise en place (une fois) :
 *  1. Dans Slack, créer une application avec un webhook entrant vers le canal (de préférence privé).
 *  2. Éditeur Apps Script → Paramètres du projet → Propriétés du script : ajouter SLACK_WEBHOOK_PERI = l'adresse
 *     du webhook (https://hooks.slack.com/services/…). Elle ne va ni dans le classeur ni dans le code : quiconque
 *     la connaît peut écrire dans le canal.
 *  3. Lancer installerPointage (ajoute les réglages slack_… et le déclencheur), puis essayerSlack.
 *
 * Les messages (heures réglables dans parametres, case vide = message coupé) :
 *  - slack_resume_jour      : résumé du jour, en blocs : matin, soir (enfants, adultes, alertes) ;
 *  - slack_liste_midi       : liste définitive du soir, figée à midi, et ce qui a changé depuis le résumé ;
 *  - slack_rappel_soir      : rappel aux encadrants du soir ;
 *  - slack_oublis_soir      : bilan du pointage du jour (départs non pointés, hors inscription, inscrits non pointés),
 *                             le soir, quand on peut encore corriger (jusqu'à minuit) ;
 *  - slack_semaine_vendredi : le vendredi, aperçu de la semaine suivante.
 * Rien les jours sans périscolaire ni les jours fermés (sauf l'aperçu du vendredi).
 *
 * Un déclencheur passe tous les quarts d'heure (surQuartDHeurePeri) : chaque message part au premier passage
 * après son heure, une seule fois par jour, et pas plus de 2 heures en retard. Un envoi raté est retenté au passage
 * suivant. Les enfants sont nommés « Prénom I. », sans montants.
 */
const PROPRIETE_WEBHOOK_SLACK = 'SLACK_WEBHOOK_PERI';
const PROPRIETE_ENVOIS_SLACK = 'SLACK_ENVOIS_PERI'; // { message: date du dernier envoi, soir|date: ids du résumé }
const RETARD_MAX_SLACK_MIN = 120;

/** Un bloc Slack (Block Kit) : en-tête, section, trait, note. */
type BlocSlack = Record<string, unknown>;
/** Un message : texte = résumé des notifications, blocs = la mise en page. */
interface MessageSlack { texte: string; blocs: BlocSlack[] }
/** Ce que le déclencheur garde d'un passage à l'autre : dernier envoi de chaque message, photo du soir. */
type EnvoisSlack = Record<string, string | string[]>;

const MESSAGES_SLACK: { parametre: string; nom: string; fabriquer: (date: string, essai?: boolean) => MessageSlack | null }[] = [
  { parametre: 'slack_resume_jour', nom: 'Résumé du jour', fabriquer: (date: string, essai?: boolean) => messageResumeJour_(date, essai) },
  { parametre: 'slack_liste_midi', nom: 'Liste de midi', fabriquer: (date: string) => messageListeMidi_(date) },
  { parametre: 'slack_rappel_soir', nom: 'Rappel du soir', fabriquer: (date: string) => messageRappelSoir_(date) },
  { parametre: 'slack_oublis_soir', nom: 'Pointage du jour', fabriquer: (date: string) => messageOublis_(date) },
  { parametre: 'slack_semaine_vendredi', nom: 'Semaine suivante (vendredi)', fabriquer: (date: string, essai?: boolean) => messageSemaineSuivante_(date, essai) },
];
// ---------------------------------------------------------------------------
// Déclencheur et essais depuis l'éditeur
// ---------------------------------------------------------------------------
/** Déclencheur (tous les quarts d'heure) : envoie les messages dont l'heure est passée. */
function surQuartDHeurePeri(): void {
  if (!webhookSlack_())
    return;
  const date = aujourdhui_();
  const maintenant = minutes_(Utilities.formatDate(new Date(), TZ, 'HH:mm'));
  for (const m of MESSAGES_SLACK) {
    const heure = heure_(String(parametre_(m.parametre, '')));
    if (!heure || envoisSlack_()[m.parametre] === date)
      continue;
    const retard = maintenant - minutes_(heure);
    if (retard < 0 || retard > RETARD_MAX_SLACK_MIN)
      continue;
    try {
      const message = m.fabriquer(date);
      if (message)
        envoyerSlack_(message);
      // Relu à chaque fois : le résumé du jour y a peut-être rangé la photo du soir.
      const envois = envoisSlack_();
      envois[m.parametre] = date;
      sauverEnvoisSlack_(envois);
    }
    catch (e) {
      // Retenté au prochain passage (tant qu'on reste dans les 2 heures).
      console.error(`Slack, ${m.parametre} : ${(e as Error).message}`);
    }
  }
}
/**
 * À lancer depuis l'éditeur après avoir posé SLACK_WEBHOOK_PERI : envoie un message d'essai, puis tous les messages
 * tels qu'ils seraient pour le prochain jour de périscolaire (marqués « essai »). N'empêche pas les vrais envois.
 */
function essayerSlack(): string {
  verifierLanceDepuisEditeur_();
  if (!webhookSlack_())
    throw new Error(`Ajoutez d’abord la propriété du script ${PROPRIETE_WEBHOOK_SLACK} (adresse du webhook Slack).`);
  const date = prochainJourPeri_(aujourdhui_(), momentsPeri_());
  envoyerSlack_(`🧪 Essai de l’Espace parents : les messages du périscolaire arriveront ici. Voici ceux du ${jourEnLettres_(date)}.`);
  const envoyes: string[] = [];
  for (const m of MESSAGES_SLACK) {
    const message = m.fabriquer(date, true);
    if (message) {
      message.blocs.unshift(note_(`🧪 _Essai · ${m.nom}_`));
      envoyerSlack_(message);
      envoyes.push(m.parametre);
    }
  }
  const bilan = `Slack : message d’essai envoyé, plus ${envoyes.length} message(s) du ${date} : ${envoyes.join(', ') || 'aucun'}.`;
  console.log(bilan);
  return bilan;
}
// ---------------------------------------------------------------------------
// Envoi
// ---------------------------------------------------------------------------
function webhookSlack_(): string {
  return PropertiesService.getScriptProperties().getProperty(PROPRIETE_WEBHOOK_SLACK) || '';
}
/** message : un texte simple, ou { texte, blocs } (blocs Slack ; texte = résumé pour les notifications). */
function envoyerSlack_(message: string | MessageSlack): void {
  const url = webhookSlack_();
  if (!/^https:\/\/hooks\.slack\.com\//.test(url))
    throw new Error(`${PROPRIETE_WEBHOOK_SLACK} ne ressemble pas à une adresse de webhook Slack (https://hooks.slack.com/…).`);
  const corps: Record<string, unknown> = typeof message === 'string'
    ? { text: message }
    : { text: message.texte, blocks: message.blocs };
  corps.unfurl_links = false;
  const r = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(corps),
    muteHttpExceptions: true,
  });
  if (r.getResponseCode() !== 200)
    throw new Error(`Slack a refusé le message (${r.getResponseCode()}) : ${r.getContentText()}`);
}
function envoisSlack_(): EnvoisSlack {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty(PROPRIETE_ENVOIS_SLACK) || '{}');
  }
  catch (e) {
    return {};
  }
}
function sauverEnvoisSlack_(envois: EnvoisSlack): void {
  // On ne garde que le dernier envoi de chaque message et la photo du soir des derniers jours.
  const limite = ajouterJours_(aujourdhui_(), -7);
  for (const k of Object.keys(envois))
    if (/^soir\|/.test(k) && k.slice(5) < limite)
      delete envois[k];
  PropertiesService.getScriptProperties().setProperty(PROPRIETE_ENVOIS_SLACK, JSON.stringify(envois));
}
// ---------------------------------------------------------------------------
// Les messages : { texte, blocs } (null = rien à envoyer ce jour-là)
// Principe : une idée par ligne, l'essentiel d'abord (nombre d'enfants, puis qui encadre, puis ce qui ne va pas).
// ---------------------------------------------------------------------------
/** Le jour dans la vue semaine (null : pas de périscolaire ou fermé). */
function jourPeri_(date: string): JourSemaine | null {
  const j = semainePeri_(date).jours.find((x) => x.date === date);
  return j && !j.fermeture && j.moments.length ? j : null;
}
/**
 * Résumé du matin, un bloc par moment :
 *   📋 Périscolaire · lundi 30 novembre
 *   ─────
 *   ☀️ MATIN · 8h15–8h45
 *   👧 Aucun enfant inscrit
 *   👤 Antoine S., Pauline D.
 *   ─────
 *   🌙 SOIR · 16h15–18h15
 *   👧 2 enfants · tous jusqu'à 17h15
 *   👤 Antoine S., Céline G., Stéphanie F.
 *   ✅ Encadrement suffisant        (ou ⚠️ 1 adulte prévu, il en faut 2)
 */
function messageResumeJour_(date: string, essai?: boolean): MessageSlack | null {
  const j = jourPeri_(date);
  if (!j)
    return null;
  const blocs: BlocSlack[] = [titre_(`📋 Périscolaire · ${jourEnLettres_(date)}`)];
  for (const m of j.moments)
    blocs.push(separateur_(), section_(blocMoment_(m)));
  const inconnus = inconnusDe_(j.moments);
  if (inconnus.length)
    blocs.push(note_(texteInconnus_(inconnus)));
  // Photo du soir, pour dire à midi ce qui a changé.
  const soir = j.moments.find((m) => m.moment === 'soir');
  if (soir && !essai) {
    const envois = envoisSlack_();
    envois[`soir|${date}`] = soir.enfants.map((e) => e.id);
    sauverEnvoisSlack_(envois);
  }
  const texte = `Périscolaire ${jourEnLettres_(date)} : ` + j.moments.map((m) => `${nomMoment_(m).toLowerCase()} ${nbEnfants_(m.enfants.length)}`).join(', ');
  return { texte, blocs };
}
/**
 * 12h05 (inscriptions fermées) :
 *   🌙 SOIR · liste définitive · lundi 30 novembre
 *   👧 2 enfants
 *   • Jusqu'à 17h15 (2) : Nils D., Noam D.
 *   ➕ Inscrit depuis ce matin : Inès M.
 */
function messageListeMidi_(date: string): MessageSlack | null {
  const j = jourPeri_(date);
  const soir = j && j.moments.find((m) => m.moment === 'soir');
  if (!soir)
    return null;
  const lignes = [`*🌙 SOIR · liste définitive*  _${jourEnLettres_(date)} · inscriptions fermées_`,
    `👧 *${majuscule_(nbEnfants_(soir.enfants.length))}*`];
  for (const g of groupesEnfants_(soir))
    lignes.push(`• ${g.titre} (${g.noms.length}) : ${g.noms.join(', ')}`);
  const avant = (envoisSlack_()[`soir|${date}`] || null) as string[] | null;
  if (avant) {
    const ids = soir.enfants.map((e) => e.id);
    const plus = soir.enfants.filter((e) => avant.indexOf(e.id) === -1);
    const moins = avant.filter((id) => ids.indexOf(id) === -1);
    const noms = nomsEnfants_();
    if (plus.length)
      lignes.push(`➕ ${plus.length > 1 ? 'Inscrits' : 'Inscrit'} depuis ce matin : *${plus.map((e) => nomCourt_(e.prenom, e.nom)).join(', ')}*`);
    if (moins.length)
      lignes.push(`➖ ${moins.length > 1 ? 'Désinscrits' : 'Désinscrit'} depuis ce matin : *${moins.map((id) => noms[id] || id).join(', ')}*`);
    if (!plus.length && !moins.length)
      lignes.push('_Aucun changement depuis ce matin._');
  }
  lignes.push(ligneEncadrement_(soir));
  return { texte: `Ce soir, liste définitive : ${nbEnfants_(soir.enfants.length)}`, blocs: [section_(lignes.join('\n'))] };
}
/**
 * 16h00 :
 *   🌙 CE SOIR · 16h15–18h15
 *   👧 2 enfants · tous jusqu'à 17h15
 *   👤 Antoine S., Céline G., Stéphanie F.
 *   📋 Pensez à pointer les arrivées et les départs → ouvrir le pointage
 */
function messageRappelSoir_(date: string): MessageSlack | null {
  const j = jourPeri_(date);
  const soir = j && j.moments.find((m) => m.moment === 'soir');
  if (!soir || !soir.enfants.length)
    return null;
  const lien = urlAppli_();
  const texte = blocMoment_(soir, 'CE SOIR') +
    `\n📋 Pensez à pointer les arrivées et les départs${lien ? ` → <${lien}|*ouvrir le pointage*>` : ' (onglet Pointage de l’Espace parents).'}`;
  return { texte: `Ce soir : ${nbEnfants_(soir.enfants.length)}. Pensez au pointage.`, blocs: [section_(texte)] };
}
/**
 * 19h00, bilan du pointage du jour (corrigeable par tous jusqu'à minuit) :
 *   ✏️ POINTAGE DU JOUR · jeudi 3 décembre
 *   • Soir · départ non pointé : Noé P.
 *   • Soir · venu sans inscription : Zoé D.
 *   (ou ✅ Complet, rien à corriger)
 */
function messageOublis_(date: string): MessageSlack | null {
  const j = jourPeri_(date);
  if (!j)
    return null;
  const titre = `*✏️ POINTAGE DU JOUR*  _${jourEnLettres_(date)}_`;
  const etat = etatPointages_((l) => l.date === date);
  const noms = nomsEnfants_();
  const adultes: Record<string, string> = {};
  for (const a of encadrantsPeri_(false))
    adultes[a.id] = nomCourt_(a.prenom, a.nomFamille);
  const nom = (l: LignePointage) => (l.type === 'enfant' ? noms[l.personne_id] : adultes[l.personne_id]) || l.personne_id;
  const lignes: string[] = [];
  for (const m of j.moments) {
    const duMoment = Object.keys(etat).map((k) => etat[k]).filter((l) => l.creneau === m.moment);
    const ajouter = (libelle: string, pluriel: string, liste: string[]) => {
      if (liste.length)
        lignes.push(`• ${nomMoment_(m)} · ${liste.length > 1 ? pluriel : libelle} : ${liste.join(', ')}`);
    };
    if (!duMoment.length) {
      if (m.enfants.length)
        lignes.push(`• ${nomMoment_(m)} · rien n’a été pointé (${nbEnfants_(m.enfants.length)} ${m.enfants.length > 1 ? 'inscrits' : 'inscrit'})`);
      continue;
    }
    const presents = duMoment.filter((l) => l.statut === 'present');
    // Le matin, le départ des enfants n'est pas pointé (c'est l'heure d'entrée en classe).
    ajouter('départ non pointé', 'départs non pointés', presents.filter((l) => !l.depart && (m.moment === 'soir' || l.type === 'adulte')).map(nom));
    ajouter('venu sans inscription', 'venus sans inscription', presents.filter((l) => l.type === 'enfant' && l.inscrit === 'non').map(nom));
    const vus = duMoment.filter((l) => l.type === 'enfant').map((l) => l.personne_id);
    ajouter('inscrit mais pas pointé (absent ?)', 'inscrits mais pas pointés (absents ?)',
      m.enfants.filter((e) => vus.indexOf(e.id) === -1).map((e) => nomCourt_(e.prenom, e.nom)));
  }
  const jour = jourEnLettres_(date);
  if (!Object.keys(etat).length && !j.moments.some((m) => m.enfants.length))
    return null; // personne d'inscrit, rien de pointé : rien à dire
  if (!lignes.length)
    return { texte: `Pointage du ${jour} : complet`, blocs: [section_(`${titre}\n✅ Complet, rien à corriger.`)] };
  return {
    texte: `Pointage du ${jour} : ${lignes.length > 1 ? `${lignes.length} points` : '1 point'} à vérifier`,
    blocs: [
      section_(`${titre}\n${lignes.join('\n')}`),
      note_('Corrigeable dans l’appli jusqu’à minuit (onglet 📋 Pointage) ; ensuite, seulement par les administrateurs.'),
    ],
  };
}

/**
 * Vendredi 14h00 : un petit tableau des enfants inscrits par jour, puis l'état de l'encadrement.
 *   📅 Semaine prochaine (7 – 11 déc.) · enfants inscrits
 *   ```
 *               matin  soir
 *   lun. 7        0      1
 *   jeu. 10       0      2   ⚠
 *   ```
 *   ⚠️ Jeu. 10 déc., soir : 1 adulte prévu, il en faut 2
 */
function messageSemaineSuivante_(date: string, essai?: boolean): MessageSlack | null {
  if (!essai && new Date(`${date}T12:00:00Z`).getUTCDay() !== 5)
    return null;
  const s = semainePeri_(ajouterJours_(lundiDe_(date), 7));
  if (!s.jours.length)
    return null;
  const premier = s.jours[0].date;
  const dernier = s.jours[s.jours.length - 1].date;
  const manques: string[] = [];
  const col = (t: string, n: number) => String(t).padStart(n);
  const tableau = [`${''.padEnd(10)}${col('matin', 7)}${col('soir', 7)}`];
  for (const j of s.jours) {
    const jour = jourEnLettres_(j.date, true).replace(/ \S+$/, ''); // « lun. 7 »
    if (j.fermeture) {
      tableau.push(`${jour.padEnd(10)}  fermé (${j.fermeture})`);
      continue;
    }
    const nb = (moment: string) => { const m = j.moments.find((x) => x.moment === moment); return m ? String(m.enfants.length) : '–'; };
    let alerte = '';
    for (const m of j.moments)
      for (const p of manquesMoment_(m)) {
        manques.push(`⚠️ *${majuscule_(jourEnLettres_(j.date, true))}, ${nomMoment_(m).toLowerCase()}${p.plage}* : ${p.texte}`);
        alerte = '   ⚠';
      }
    tableau.push(`${jour.padEnd(10)}${col(nb('matin'), 7)}${col(nb('soir'), 7)}${alerte}`);
  }
  const blocs = [
    titre_(`📅 Semaine prochaine · ${jourEnLettres_(premier, true)} – ${jourEnLettres_(dernier, true)}`),
    separateur_(),
    section_('*👧 ENFANTS INSCRITS*\n```\n' + tableau.join('\n') + '\n```'),
    separateur_(),
    section_(`*👤 ENCADREMENT*\n${manques.length ? manques.join('\n') : '✅ Suffisant tous les jours au planning.'}`),
  ];
  const inconnus = inconnusDe_(([] as MomentSemaine[]).concat(...s.jours.map((j) => j.moments)));
  if (inconnus.length)
    blocs.push(note_(texteInconnus_(inconnus)));
  return { texte: `Semaine prochaine : enfants inscrits par jour${manques.length ? ' (il manque des adultes)' : ''}`, blocs };
}
// ---------------------------------------------------------------------------
// Morceaux de messages
// ---------------------------------------------------------------------------
const titre_ = (t: string): BlocSlack => ({ type: 'header', text: { type: 'plain_text', text: t.slice(0, 150), emoji: true } });
const section_ = (t: string): BlocSlack => ({ type: 'section', text: { type: 'mrkdwn', text: t.slice(0, 3000) } });
const separateur_ = (): BlocSlack => ({ type: 'divider' });
const note_ = (t: string): BlocSlack => ({ type: 'context', elements: [{ type: 'mrkdwn', text: t.slice(0, 3000) }] });
const iconeMoment_ = (m: MomentSemaine) => (m.moment === 'matin' ? '☀️' : '🌙');
const nomMoment_ = (m: MomentSemaine) => (m.moment === 'matin' ? 'Matin' : 'Soir');
const majuscule_ = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const nbEnfants_ = (n: number) => (n ? `${n} ${n > 1 ? 'enfants' : 'enfant'}` : 'aucun enfant');
/**
 * Un moment en bloc :
 *   ☀️ MATIN · 8h15–8h45
 *   👧 2 enfants · tous jusqu'à 17h15
 *   👤 Antoine S., Pauline D.
 *   ✅ Encadrement suffisant   (le soir, ou dès qu'il manque quelqu'un)
 */
function blocMoment_(m: MomentSemaine, titre?: string): string {
  const n = m.enfants.length;
  const rep = repartitionSoir_(m).replace(/^\((.*)\)$/, '$1');
  return [
    `*${iconeMoment_(m)} ${titre || nomMoment_(m).toUpperCase()}* · ${heureLisible_(m.debut)}–${heureLisible_(m.fin)}`,
    `👧 ${n ? `*${nbEnfants_(n)}*${rep ? ` · ${rep}` : ''}` : 'Aucun enfant inscrit'}`,
    `👤 ${adultesTexte_(m)}`,
    m.moment === 'soir' || manquesMoment_(m).length ? ligneEncadrement_(m) : '',
  ].filter(Boolean).join('\n');
}
/** « ✅ Encadrement suffisant » ou « ⚠️ 1 adulte prévu, il en faut 2 » (par partie du soir s'il y a lieu). */
function ligneEncadrement_(m: MomentSemaine): string {
  const manques = manquesMoment_(m);
  if (!manques.length)
    return m.enfants.length ? '✅ Encadrement suffisant' : '';
  return manques.map((p) => `⚠️ *${p.texte}*${p.plage ? ` (${p.plage.trim()})` : ''}`).join('\n');
}
/** Le soir en plusieurs créneaux : « (tous jusqu'à 17h15) » ou « (2 jusqu'à 17h15, 3 jusqu'à 18h15) ». */
function repartitionSoir_(m: MomentSemaine): string {
  if (m.creneaux.length < 2 || !m.enfants.length)
    return '';
  const g = groupesEnfants_(m);
  if (g.length === 1)
    return `(${m.enfants.length > 1 ? 'tous' : ''} ${g[0].titre.charAt(0).toLowerCase() + g[0].titre.slice(1)})`.replace('( ', '(');
  return `(${g.map((x) => `${x.noms.length} ${x.titre.charAt(0).toLowerCase() + x.titre.slice(1)}`).join(', ')})`;
}
/** Les adultes prévus sur le moment (toutes lignes du planning confondues), en « Prénom I. ». */
function adultesMoment_(m: MomentSemaine): string[] {
  const res: string[] = [];
  for (const q of m.equipes)
    for (const a of q.adultes)
      if (res.indexOf(a.court) === -1)
        res.push(a.court);
  return res;
}
function adultesTexte_(m: MomentSemaine): string {
  const a = adultesMoment_(m);
  return a.length ? a.join(', ') : '_personne au planning_';
}
/** Ce qui manque sur un moment : [{ plage, texte }] (« 1 adulte prévu, il en faut 2 »). */
function manquesMoment_(m: MomentSemaine): { plage: string; texte: string }[] {
  const res: { plage: string; texte: string }[] = [];
  for (const q of m.equipes) {
    if (!(q.nbEnfants > 0 && q.adultes.length < q.besoin))
      continue;
    res.push({
      plage: m.equipes.length > 1 ? ` ${heureLisible_(q.debut)}–${heureLisible_(q.fin)}` : '',
      texte: `${q.adultes.length ? `${q.adultes.length} ${q.adultes.length > 1 ? 'adultes prévus' : 'adulte prévu'}` : 'personne au planning'}, il en faut ${q.besoin}`,
    });
  }
  return res;
}
function inconnusDe_(moments: MomentSemaine[]): string[] {
  const res: string[] = [];
  for (const m of moments)
    for (const q of m.equipes)
      for (const t of q.inconnus)
        if (res.indexOf(t) === -1)
          res.push(t);
  return res;
}
function texteInconnus_(inconnus: string[]): string {
  return `❓ Au planning mais pas reconnu par l’appli : *${inconnus.join(', ')}* (nom à vérifier dans peri_encadrement, ou case encadrant_peri à cocher).`;
}
/**
 * Les enfants du moment, regroupés selon l'heure où ils partent : « Jusqu'à 17h15 », « Jusqu'à 18h15 »
 * (ou « De 17h15 à 18h15 » s'ils n'arrivent qu'au second créneau). Groupes dans l'ordre des horaires.
 */
function groupesEnfants_(m: MomentSemaine): { titre: string; tri: string; noms: string[] }[] {
  const groupes: { titre: string; tri: string; noms: string[] }[] = [];
  for (const e of m.enfants) {
    const cs = e.codes.map((c) => m.creneaux.find((y) => y.code === c)).filter((c): c is CreneauSemaine => !!c);
    const debut = cs.reduce((a, c) => (c.debut < a ? c.debut : a), cs[0].debut);
    const fin = cs.reduce((a, c) => (c.fin > a ? c.fin : a), cs[0].fin);
    const titre = debut === m.debut ? `Jusqu’à ${heureLisible_(fin)}` : `De ${heureLisible_(debut)} à ${heureLisible_(fin)}`;
    let g = groupes.find((x) => x.titre === titre);
    if (!g)
      groupes.push(g = { titre, tri: `${debut}${fin}`, noms: [] });
    g.noms.push(nomCourt_(e.prenom, e.nom));
  }
  return groupes.sort((a, b) => a.tri.localeCompare(b.tri));
}
function nomsEnfants_(): Record<string, string> {
  const res: Record<string, string> = {};
  for (const e of lireEnfants_())
    res[e.id] = nomCourt_(e.prenom, e.nom);
  return res;
}
/** « jeudi 3 décembre » (court : « jeu. 3 déc. »). */
function jourEnLettres_(date: string, court?: boolean): string {
  const d = new Date(`${date}T12:00:00Z`);
  const jours = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const mois = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const moisCourts = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  return court
    ? `${jours[d.getUTCDay()].slice(0, 3)}. ${d.getUTCDate()} ${moisCourts[d.getUTCMonth()]}`
    : `${jours[d.getUTCDay()]} ${d.getUTCDate()} ${mois[d.getUTCMonth()]}`;
}
/** « 08:15 » → « 8h15 ». */
function heureLisible_(h: string): string {
  return String(h || '').replace(/^0/, '').replace(':', 'h');
}
function pluriel_(n: number, un: string, plusieurs: string): string {
  return `${n} ${n > 1 ? plusieurs : un}`;
}
function urlAppli_(): string {
  try {
    return ScriptApp.getService().getUrl() || '';
  }
  catch (e) {
    return '';
  }
}
