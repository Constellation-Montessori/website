/**
 * Essais automatiques du pointage, sur le vrai code compilé (dist/) et un faux classeur (voir banc.mjs).
 *   npm test
 */
import assert from 'node:assert/strict';
import { creerServeur, reglerHorloge, versInstant, maintenant, JOUR_ESSAI, TELEPHONES, CLE_BANC, CLE_BANC_DEV } from './banc.mjs';

let ok = 0;
const essais = [];
const essai = (nom, f) => essais.push([nom, f]);

function nouveau(heure = '16:20') {
  reglerHorloge(`${JOUR_ESSAI}T${heure}`);
  const b = creerServeur();
  const j = (qui) => b.jeton(qui);
  return {
    b,
    vue: (qui, nom, date = '', creneau = '') => b.appeler('getPointage', [j(qui), nom, date, creneau]),
    tout: (qui, nom = '') => b.appeler('chargerTout', [j(qui), nom]),
    saisir: (qui, nom, saisies) => b.appeler('enregistrerPointages', [j(qui), nom, saisies]),
    pointages: () => b.ss.getSheetByName('peri_pointages').objets(),
    synthese: () => { b.appeler('recalculerSynthesePeri', []); return b.ss.getSheetByName('peri_synthese').objets(); },
  };
}
const s = (o) => ({ saisi_le: maintenant(), date: JOUR_ESSAI, statut: 'present', arrivee: '', depart: '', ...o });

essai('connexion : un salarié se connecte, est encadrant, voit les missions mais pas les inscriptions des enfants', () => {
  const t = nouveau();
  const r = t.tout('antoine');
  assert.deepEqual({ ...r.personne }, { id: 'S001', nom: 'Antoine LEROY', benevole: true, parent: false, salarie: true, stagiaire: false, encadrant: true, admin: false, referent: false });
  assert.deepEqual([...r.missions], [...t.tout('lise').missions]);
  assert.equal(r.peri, null);
  assert.equal(r.pointage.creneau, 'soir');
});
essai('connexion : un salarié inactif ne reçoit pas de code par SMS', () => {
  const t = nouveau();
  t.b.appeler('demanderCodeConnexion', [TELEPHONES.ancien]);
  t.b.appeler('demanderCodeConnexion', [TELEPHONES.antoine]);
  assert.deepEqual(t.b.sms.map((m) => '+' + m.recipient), [TELEPHONES.antoine]);
});
/** Appel par le site (sur sa copie, comme moteur.ts), en production ou en mode dev. Renvoie le résultat, ou lève l'erreur reçue. */
const site = (t, fonction, args, enDev = false) => {
  const r = t.b.site(fonction, args, enDev);
  if (!r.ok) throw new Error(r.erreur);
  return r.resultat;
};
const dev = (t, fonction, args) => site(t, fonction, args, true);
/** Appel par le site à Apps Script (doPost, clé de production) : gestion des missions et synchro. */
const script = (t, fonction, args) => {
  const r = t.b.poster({ cle: CLE_BANC, fonction, args });
  if (!r.ok) throw new Error(r.erreur);
  return r.resultat;
};

essai('connexion : avec la clé de production, SMS envoyé, 000000 refusé, 3 envois par heure au plus', () => {
  const t = nouveau();
  t.b.proprietes.MODE_DEV = '1'; // l'ancienne propriété n'a plus d'effet
  t.b.service.url = 'https://script.google.com/macros/s/TEST/dev'; // l'URL /dev non plus : seule la clé compte
  site(t, 'demanderCodeConnexion', [TELEPHONES.antoine]);
  assert.equal(t.b.sms.length, 1);
  assert.throws(() => site(t, 'validerCodeConnexion', [TELEPHONES.antoine, '000000']), /pas le bon/);
  site(t, 'demanderCodeConnexion', [TELEPHONES.antoine]);
  site(t, 'demanderCodeConnexion', [TELEPHONES.antoine]);
  assert.throws(() => site(t, 'demanderCodeConnexion', [TELEPHONES.antoine]), /Trop de codes/);
  assert.equal(t.b.sms.length, 3);
});
essai('connexion : le vrai code reçu par SMS connecte, une seule fois', () => {
  const t = nouveau();
  site(t, 'demanderCodeConnexion', [TELEPHONES.antoine]);
  const code = t.b.sms[0].content.match(/\d{6}/)[0];
  const { jeton } = site(t, 'validerCodeConnexion', [TELEPHONES.antoine, code]);
  assert.equal(site(t, 'chargerTout', [jeton, '']).personne.nom, 'Antoine LEROY');
  assert.throws(() => site(t, 'validerCodeConnexion', [TELEPHONES.antoine, code]), /pas le bon/);
});
essai('connexion : le SMS finit par « @domaine #code » (proposé par l’iPhone) et tient en un seul SMS', () => {
  const t = nouveau();
  site(t, 'demanderCodeConnexion', [TELEPHONES.antoine]);
  const texte = t.b.sms[0].content;
  const code = texte.match(/\d{6}/)[0];
  assert.equal(texte.split('\n').pop(), `@www.ecolemontessorinantes.com #${code}`);
  assert.ok(texte.length <= 160);
  assert.match(texte, /^[\x20-\x7e\n]+$/); // sans accent : un caractère hors alphabet SMS réduirait la limite à 70
});
essai('connexion : avec la clé de dev, aucun SMS, pas de limite, 000000 connecte une personne active seulement', () => {
  const t = nouveau();
  for (let i = 0; i < 5; i++) dev(t, 'demanderCodeConnexion', [TELEPHONES.antoine]);
  assert.equal(t.b.sms.length, 0);
  assert.ok(dev(t, 'validerCodeConnexion', [TELEPHONES.antoine, '000000']).jeton);
  assert.throws(() => dev(t, 'validerCodeConnexion', [TELEPHONES.ancien, '000000']), /pas le bon/);
  assert.throws(() => dev(t, 'validerCodeConnexion', ['+33699999999', '000000']), /pas le bon/);
});
essai('connexion : le mode dev ne déteint pas sur l’appel suivant (clé de production)', () => {
  const t = nouveau();
  dev(t, 'demanderCodeConnexion', [TELEPHONES.antoine]);
  assert.throws(() => site(t, 'validerCodeConnexion', [TELEPHONES.antoine, '000000']), /pas le bon/);
  // Une clé refusée remet aussi le mode dev à zéro.
  dev(t, 'demanderCodeConnexion', [TELEPHONES.antoine]);
  assert.equal(t.b.poster({ cle: 'mauvaise', fonction: 'demanderCodeConnexion', args: [TELEPHONES.antoine] }).ok, false);
  assert.throws(() => t.b.appeler('validerCodeConnexion', [TELEPHONES.antoine, '000000']), /pas le bon/);
});
essai('connexion : ni le mode dev ni une clé Brevo manquante ne comptent dans la limite de 3 envois', () => {
  const t = nouveau();
  for (let i = 0; i < 5; i++) dev(t, 'demanderCodeConnexion', [TELEPHONES.antoine]);
  delete t.b.proprietes.CLE_API_BREVO;
  assert.throws(() => site(t, 'demanderCodeConnexion', [TELEPHONES.antoine]), /momentanément indisponible/);
  t.b.proprietes.CLE_API_BREVO = 'cleEssai';
  for (let i = 0; i < 3; i++) site(t, 'demanderCodeConnexion', [TELEPHONES.antoine]);
  assert.equal(t.b.sms.length, 3);
  assert.throws(() => site(t, 'demanderCodeConnexion', [TELEPHONES.antoine]), /Trop de codes/);
});
essai('doPost : sans la clé du site, ou avec une mauvaise, rien ne répond', () => {
  const t = nouveau();
  for (const cle of [undefined, '', 'mauvaise', CLE_BANC + 'x']) {
    assert.deepEqual(t.b.poster({ cle, fonction: 'demanderCodeConnexion', args: [TELEPHONES.antoine] }), { ok: false, erreur: 'Accès refusé.' });
  }
  assert.equal(t.b.poster('pas du json').ok, false);
  assert.equal(t.b.sms.length, 0);
  // Propriétés absentes (installerSite pas encore lancé) : tout est refusé, même une clé vide.
  delete t.b.proprietes.CLE_SITE; delete t.b.proprietes.CLE_SITE_DEV;
  assert.deepEqual(t.b.poster({ cle: '', fonction: 'demanderCodeConnexion', args: [] }), { ok: false, erreur: 'Accès refusé.' });
});
essai('doPost : seules la gestion des missions et la synchro sont appelables (pas la page, pas l’éditeur, pas les privées)', () => {
  const t = nouveau();
  for (const fonction of ['chargerTout', 'demanderCodeConnexion', 'inscrire', 'deconnecterTout', 'installerSite', 'recalculerSynthesePeri',
    'signerJeton_', 'doPost', 'constructor', 'toString']) {
    assert.deepEqual(t.b.poster({ cle: CLE_BANC, fonction, args: [] }), { ok: false, erreur: 'Fonction inconnue.' });
  }
  assert.equal(t.b.proprietes.GENERATION_JETONS, undefined);
});
essai('les fonctions connectées vérifient le jeton (CONNEXION_REQUISE sinon)', () => {
  const t = nouveau();
  assert.deepEqual(t.b.poster({ cle: CLE_BANC, fonction: 'annulerMission', args: ['', ''] }), { ok: false, erreur: 'CONNEXION_REQUISE' });
  assert.throws(() => site(t, 'chargerTout', ['', '']), /CONNEXION_REQUISE/);
  assert.throws(() => site(t, 'getPeri', ['faux.jeton.x', '', '']), /CONNEXION_REQUISE/);
  const r = site(t, 'chargerTout', [t.b.jeton('marc'), '']);
  assert.equal(r.personne.id, 'P002');
  assert.ok(r.jeton && r.jeton.split('.').length === 3);
});
essai('installerSite : crée les trois clés une seule fois', () => {
  const t = nouveau();
  delete t.b.proprietes.CLE_SITE; delete t.b.proprietes.CLE_SITE_DEV; delete t.b.proprietes.CLE_SYNCHRO_SITE;
  assert.match(t.b.appeler('installerSite', []), /Clés créées : CLE_SITE, CLE_SITE_DEV, CLE_SYNCHRO_SITE/);
  const { CLE_SITE, CLE_SITE_DEV, CLE_SYNCHRO_SITE } = t.b.proprietes;
  assert.ok(CLE_SITE.length >= 32 && CLE_SITE_DEV.length >= 32 && CLE_SITE !== CLE_SITE_DEV);
  assert.ok(CLE_SYNCHRO_SITE.length >= 32 && CLE_SYNCHRO_SITE !== CLE_SITE);
  assert.match(t.b.appeler('installerSite', []), /Les trois clés existaient déjà/);
  assert.equal(t.b.proprietes.CLE_SITE, CLE_SITE);
  assert.equal(t.b.poster({ cle: CLE_SITE, fonction: 'exporterEtat', args: [] }).ok, true);
});
essai('doGet : l’ancienne adresse renvoie vers l’Espace parents du site', () => {
  const t = nouveau();
  const page = t.b.ctx.doGet();
  assert.match(page.contenu, /https:\/\/www\.ecolemontessorinantes\.com\/espace-parents/);
});
essai('un parent non encadrant ne reçoit jamais de pointage et ne peut pas en lire', () => {
  const t = nouveau();
  const r = t.tout('marc');
  assert.equal(r.pointage, null);
  assert.ok(r.peri);
  assert.throws(() => t.vue('marc', ''), /réservé aux encadrants/);
  assert.throws(() => t.saisir('marc', '', [s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15' })]), /réservé/);
});
essai('vue du soir : inscrits soir1 OU soir2, dernière ligne d’inscription gagne, adultes prévus et inconnus', () => {
  const t = nouveau();
  const v = t.vue('antoine', '');
  assert.equal(v.creneau, 'soir');
  assert.deepEqual(v.moments.soir, { debut: '16:15', fin: '18:15', codes: ['soir1', 'soir2'], jours: [1, 2, 4, 5] });
  assert.deepEqual(v.enfants.map((e) => e.id), ['E05', 'E01', 'E02', 'E03']); // Jules, Léo, Mia, Noé ; pas Inès (désinscrite)
  assert.deepEqual(v.adultes.map((a) => a.id), ['S001', 'P001']);
  assert.deepEqual(v.inconnus, ['Bob INCONNU']);
  assert.equal(v.modifiable, true);
  // Les tarifs ne quittent pas le serveur.
  assert.equal(v.tarifs, undefined);
  assert.doesNotMatch(JSON.stringify(v), /soirLong|tarif/);
  assert.equal(v.adultesMinSoir, 2);
});
essai('vue du matin à 8h20 : ouverte par défaut, bénévole en lecture seule, salarié modifiable', () => {
  const t = nouveau('08:20');
  const vs = t.vue('pauline', '');
  assert.equal(vs.creneau, 'matin');
  assert.equal(vs.modifiable, true);
  assert.deepEqual(vs.enfants.map((e) => e.id), ['E01', 'E02']);
  // Le matin, tous les salariés actifs sont présents d'office (pas S003, inactif), et ne sont pas proposés en remplaçant.
  assert.deepEqual(vs.adultes.map((a) => [a.id, !!a.doffice]), [['S001', true], ['S002', true]]);
  assert.ok(vs.tousAdultes.every((a) => !a.salarie));
  // Le soir, rien ne change : les salariés se pointent.
  assert.ok(!t.vue('pauline', '', JOUR_ESSAI, 'soir').adultes.some((a) => a.doffice));
  const vb = t.vue('lise', '');
  assert.equal(vb.modifiable, false);
  assert.match(vb.refus, /salariés/);
  const r = t.saisir('lise', '', [s({ creneau: 'matin', type: 'enfant', personne_id: 'E01', arrivee: '08:20', depart: '08:45' })]);
  assert.equal(r.enregistrees, 0);
  assert.match(r.refusees[0].raison, /salariés/);
});
essai('écriture : ajout de lignes, inscrit calculé par le serveur, « par » renseigné', () => {
  const t = nouveau();
  const r = t.saisir('antoine', '', [
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15' }),
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E04', arrivee: '16:15' }), // Zoé, pas inscrite
    s({ creneau: 'soir', type: 'adulte', personne_id: 'P003', arrivee: '16:10' }), // remplaçant
  ]);
  assert.equal(r.enregistrees, 3);
  const p = t.pointages();
  assert.deepEqual(p.map((l) => [l.personne_id, l.inscrit, l.par]),
    [['E01', 'oui', 'S001 Antoine LEROY'], ['E04', 'non', 'S001 Antoine LEROY'], ['P003', 'non', 'S001 Antoine LEROY']]);
  const v = t.vue('lise', '');
  assert.ok(v.enfants.find((e) => e.id === 'E04').pointage); // hors inscription, mais affiché
  assert.ok(v.adultes.find((a) => a.id === 'P003'));
});
essai('saisies refusées une par une sans bloquer les autres', () => {
  const t = nouveau();
  const r = t.saisir('antoine', '', [
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E99', arrivee: '16:15' }),
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E07', arrivee: '16:15' }), // inactif
    s({ creneau: 'soir', type: 'adulte', personne_id: 'P002', arrivee: '16:15' }), // pas encadrant
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '17:00', depart: '16:30' }),
    s({ date: '2026-12-04', creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15' }), // demain
    s({ date: '2026-12-02', creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15' }), // mercredi passé
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E02', arrivee: '16:15' }),
  ]);
  assert.equal(r.enregistrees, 1);
  assert.equal(r.refusees.length, 6);
  assert.deepEqual(t.pointages().map((l) => l.personne_id), ['E02']);
});
essai('la saisie la plus récente gagne (horodatage), même envoyée en retard', () => {
  const t = nouveau();
  const tot = versInstant(`${JOUR_ESSAI}T17:00`), tard = versInstant(`${JOUR_ESSAI}T17:05`);
  reglerHorloge(`${JOUR_ESSAI}T17:10`);
  // Le téléphone B corrige à 17:05 et envoie tout de suite ; le téléphone A (hors ligne) avait pointé à 17:00.
  t.saisir('lise', '', [s({ saisi_le: tard, creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:05' })]);
  t.saisir('antoine', '', [s({ saisi_le: tot, creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:00' })]);
  const v = t.vue('antoine', '');
  assert.equal(v.enfants.find((e) => e.id === 'E01').pointage.depart, '17:05');
});
essai('après minuit : un encadrant ne corrige plus la veille, une saisie de la veille envoyée en retard passe, un admin corrige', () => {
  const t = nouveau('18:00');
  const hier18h = maintenant();
  reglerHorloge('2026-12-04T00:30');
  const tardive = t.saisir('antoine', '', [s({ saisi_le: hier18h, creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:50' })]);
  assert.equal(tardive.enregistrees, 1);
  const r = t.saisir('antoine', '', [s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:00' })]);
  assert.match(r.refusees[0].raison, /seuls les administrateurs/);
  assert.equal(t.vue('antoine', '', JOUR_ESSAI, 'soir').date, '2026-12-04'); // ramené à aujourd'hui
  const va = t.vue('claire', '', JOUR_ESSAI, 'soir');
  assert.equal(va.date, JOUR_ESSAI);
  assert.equal(va.modifiable, true);
  const ra = t.saisir('claire', '', [s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:00' })]);
  assert.equal(ra.enregistrees, 1);
});
essai('facturation et synthèse : 3 € / 6 € / 9 €, bascule 17:15 incluse, absent 0 €, départ non pointé signalé et non facturé', () => {
  const t = nouveau('08:20');
  t.saisir('pauline', '', [
    s({ creneau: 'matin', type: 'enfant', personne_id: 'E01', arrivee: '08:20', depart: '08:45' }),
    s({ creneau: 'matin', type: 'enfant', personne_id: 'E02', statut: 'absent' }),
    s({ creneau: 'matin', type: 'adulte', personne_id: 'S002', arrivee: '08:10', depart: '08:50' }), // refusé : présente d'office
  ]);
  assert.equal(t.pointages().filter((l) => l.type === 'adulte').length, 0);
  // Une ancienne ligne de matin d'un salarié (écrite avant ce changement) n'est pas comptée non plus.
  const feuille = t.b.ss.getSheetByName('peri_pointages');
  feuille.poser(feuille.getLastRow() + 1, 1, '');
  feuille.lignes[feuille.lignes.length - 1] = ['2026-12-03 08:50:00', JOUR_ESSAI, 'matin', 'adulte', 'S002', '08:10', '08:50', 'present', 'oui', 'S002'];
  reglerHorloge(`${JOUR_ESSAI}T18:20`);
  t.saisir('antoine', '', [
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:15' }), // offert : Lise, sa mère, encadre
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E02', arrivee: '16:15', depart: '17:16' }), // 9 €
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E03', arrivee: '16:15' }),                  // départ non pointé
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E04', arrivee: '16:15', depart: '16:50' }), // hors inscription, 6 €
    s({ creneau: 'soir', type: 'adulte', personne_id: 'S001', arrivee: '16:05', depart: '18:20' }),
    s({ creneau: 'soir', type: 'adulte', personne_id: 'P001', arrivee: '16:15', depart: '17:45' }),
  ]);
  const syn = t.synthese();
  const ligne = (section, id) => syn.find((l) => l.section === section && l.personne_id === id);
  assert.deepEqual([ligne('enfant', 'E01').matins, ligne('enfant', 'E01').soirs_court, ligne('enfant', 'E01').montant_eur], ['1', '0', '3']);
  assert.equal(ligne('enfant', 'E01').famille, 'MAROT');
  assert.deepEqual([ligne('enfant', 'E02').matins, ligne('enfant', 'E02').soirs_long, ligne('enfant', 'E02').montant_eur], ['0', '1', '9']);
  assert.equal(ligne('enfant', 'E03').montant_eur, '0');
  assert.match(ligne('enfant', 'E03').anomalies, /départ non pointé 03\/12 soir/);
  assert.equal(ligne('enfant', 'E04').hors_inscription, '1');
  assert.equal(ligne('enfant', 'E04').montant_eur, '6');
  assert.equal(ligne('enfant', 'E05'), undefined); // inscrit, jamais venu : 0 €, pas de ligne
  assert.equal(ligne('salarie', 'S001').heures, '2.25');
  assert.equal(ligne('salarie', 'S002'), undefined); // son matin ne compte pas
  assert.equal(ligne('benevole', 'P001').heures, '1.5');
  assert.equal(ligne('benevole', 'P001').nom, 'Lise MAROT');
  assert.equal(ligne('enfant', 'E01').mois, '2026-12');
  assert.equal(ligne('enfant', 'E01').annee_scolaire, '2026-2027');
  // Un admin corrige le départ manquant le lendemain : facturé au recalcul.
  reglerHorloge('2026-12-04T09:00');
  t.saisir('claire', '', [s({ creneau: 'soir', type: 'enfant', personne_id: 'E03', arrivee: '16:15', depart: '18:00' })]);
  const apres = t.synthese().find((l) => l.section === 'enfant' && l.personne_id === 'E03');
  assert.equal(apres.montant_eur, '9');
  assert.equal(apres.anomalies, '');
});
essai('facturation : les créneaux encadrés par un parent de l’enfant (pointé présent) sont offerts, heure par heure', () => {
  // Léo (E01) et Inès (E06) sont les enfants de Lise (P001) ; Noé (E03) non.
  const soir = (parent, depart = '18:15') => {
    const t = nouveau('18:30');
    t.saisir('antoine', '', [
      ...['E01', 'E06', 'E03'].map((id) => s({ creneau: 'soir', type: 'enfant', personne_id: id, arrivee: '16:15', depart })),
      ...(parent ? [s({ creneau: 'soir', type: 'adulte', personne_id: 'P001', ...parent })] : []),
    ]);
    const syn = t.synthese();
    return ['E01', 'E06', 'E03'].map((id) => {
      const l = syn.find((x) => x.section === 'enfant' && x.personne_id === id);
      return [l.montant_eur, l.soirs_court, l.soirs_long, l.creneaux_offerts, l.anomalies].join('|');
    });
  };
  const court = '6|1|0|0|', long = '9|0|1|0|', uneHeure = '6|1|0|1|', deux = '0|0|0|2|', une = '0|0|0|1|';
  assert.deepEqual(soir(null), [long, long, long]);
  assert.deepEqual(soir({ arrivee: '16:15', depart: '18:15' }), [deux, deux, long]); // toute la soirée, fratrie comprise
  assert.deepEqual(soir({ arrivee: '16:20', depart: '17:20' }), [uneHeure, uneHeure, long]); // la 1re heure, à 5 minutes près
  assert.deepEqual(soir({ arrivee: '17:10', depart: '18:15' }), [uneHeure, uneHeure, long]); // la 2e heure
  assert.deepEqual(soir({ arrivee: '16:15', depart: '17:15' }, '17:15'), [une, une, court]);
  assert.deepEqual(soir({ arrivee: '16:15', depart: '17:20' }, '17:20'), [deux, deux, long]); // part avec ses enfants
  assert.deepEqual(soir({ statut: 'absent' }), [long, long, long]); // inscrit mais absent : facturé
  // Départ du parent oublié : facturé normalement et signalé.
  assert.deepEqual(soir({ arrivee: '16:15' })[0], '9|0|1|0|départ du parent bénévole non pointé 03/12 soir');
});
essai('facturation : matin offert aussi ; colonne creneaux_offerts ajoutée à un ancien onglet', () => {
  const t = nouveau('08:50');
  const syn = t.b.ss.getSheetByName('peri_synthese');
  assert.equal(syn.lignes[0].indexOf('creneaux_offerts'), -1);
  t.b.ss.getSheetByName('peri_pointages').lignes.push(
    ['2026-12-03 08:20:00', JOUR_ESSAI, 'matin', 'enfant', 'E01', '08:15', '', 'present', 'oui', 'S002'],
    ['2026-12-03 08:20:00', JOUR_ESSAI, 'matin', 'enfant', 'E02', '08:15', '', 'present', 'oui', 'S002'],
    ['2026-12-03 08:50:00', JOUR_ESSAI, 'matin', 'adulte', 'P001', '08:15', '08:45', 'present', 'non', 'S002']);
  const l = t.synthese().filter((x) => x.section === 'enfant');
  assert.deepEqual(l.map((x) => [x.personne_id, x.montant_eur, x.matins, x.creneaux_offerts]).sort(), [['E01', '0', '0', '1'], ['E02', '3', '1', '0']]);
  assert.equal(syn.lignes[0].filter((x) => x === 'creneaux_offerts').length, 1);
  t.synthese();
  assert.equal(syn.lignes[0].filter((x) => x === 'creneaux_offerts').length, 1);
});
essai('facturation : matin seulement avant 8h35, soir seulement à partir de 16h20 ; sinon aucune ligne', () => {
  const t = nouveau('18:30');
  t.b.ss.getSheetByName('peri_pointages').lignes.push(
    ['2026-12-03 08:34:00', JOUR_ESSAI, 'matin', 'enfant', 'E01', '08:34', '', 'present', 'oui', 'S002'], // 3 €
    ['2026-12-03 08:35:00', JOUR_ESSAI, 'matin', 'enfant', 'E02', '08:35', '', 'present', 'oui', 'S002'], // pas facturé
    ['2026-12-03 16:19:00', JOUR_ESSAI, 'soir', 'enfant', 'E03', '16:15', '16:19', 'present', 'oui', 'S001'], // tolérance
    ['2026-12-03 16:20:00', JOUR_ESSAI, 'soir', 'enfant', 'E04', '16:15', '16:20', 'present', 'non', 'S001']); // 6 €
  const syn = t.synthese().filter((x) => x.section === 'enfant');
  assert.deepEqual(syn.map((x) => [x.personne_id, x.montant_eur, x.matins, x.soirs_court]).sort(),
    [['E01', '3', '1', '0'], ['E04', '6', '0', '1']]);
  // Les heures se règlent dans parametres.
  const p = t.b.ss.getSheetByName('parametres');
  p.lignes.push(['heure_limite_matin', '08:40', ''], ['debut_facturation_soir', '16:15', '']);
  t.b.cache.clear();
  assert.deepEqual(t.synthese().filter((x) => x.section === 'enfant').map((x) => x.personne_id).sort(), ['E01', 'E02', 'E03', 'E04']);
});
essai('tarifs et bascule lus dans parametres', () => {
  const t = nouveau('18:20');
  const p = t.b.ss.getSheetByName('parametres');
  const i = p.lignes.findIndex((l) => l[0] === 'heure_bascule_soir');
  p.lignes[i][1] = '17:30';
  p.lignes[p.lignes.findIndex((l) => l[0] === 'tarif_soir_court')][1] = '6,50 €';
  t.b.cache.clear();
  t.saisir('antoine', '', [s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:25' })]);
  assert.equal(t.synthese().find((l) => l.personne_id === 'E01').montant_eur, '6.5');
});
essai('case « recalculer_synthese_peri » : relance le calcul puis se décoche', () => {
  const t = nouveau('18:20');
  t.saisir('antoine', '', [s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:00' })]);
  const p = t.b.ss.getSheetByName('parametres');
  const ligne = p.lignes.findIndex((l) => l[0] === 'recalculer_synthese_peri') + 1;
  p.poser(ligne, 2, true);
  t.b.ctx.surEditionClasseur({ range: p.getRange(ligne, 2) });
  assert.equal(p.getRange(ligne, 2).getDisplayValue(), 'FALSE');
  assert.match(p.getRange(ligne, 3).getDisplayValue(), /Dernier calcul/);
  assert.equal(t.b.ss.getSheetByName('peri_synthese').objets().length, 1);
});
essai('installerPointage sur un classeur sans les nouveaux onglets : les crée, ajoute la colonne et les réglages', () => {
  const t = nouveau();
  const ss = t.b.ss;
  ss.feuilles = ss.feuilles.filter((f) => ['salaries', 'peri_pointages', 'peri_synthese'].indexOf(f.nom) === -1);
  const par = ss.getSheetByName('parents');
  par.lignes.forEach((l) => l.pop()); // plus de colonne encadrant_peri
  const pm = ss.getSheetByName('parametres');
  pm.lignes = pm.lignes.slice(0, 4);
  t.b.cache.clear();
  // Sans la colonne ni l'onglet salaries, l'appli marche encore (Thomas n'est plus encadrant ;
  // Lise, inscrite à une mission Périscolaire aujourd'hui, l'est encore).
  assert.equal(t.tout('thomas').pointage, null);
  t.b.appeler('installerPointage', []);
  assert.ok(ss.getSheetByName('salaries') && ss.getSheetByName('peri_pointages') && ss.getSheetByName('peri_synthese'));
  assert.equal(par.lignes[0][par.lignes[0].length - 1], 'encadrant_peri');
  assert.ok(pm.objets().some((l) => l.parametre === 'admins'));
  // Heures : le périscolaire vient des missions (déjà dans heures_missions), sans double comptage.
  const heures = ss.getSheetByName('heures').lignes;
  const formule = (c) => heures[1][heures[0].indexOf(c)];
  assert.match(formule('heures_periscolaire'), /riscolaire/);
  assert.doesNotMatch(formule('heures_periscolaire'), /peri_synthese/);
  assert.equal(formule('total_benevole'), '=MAP(C2:C,LAMBDA(c,IF(c="","",c)))');
  const avant = pm.lignes.length;
  t.b.appeler('installerPointage', []); // relançable
  assert.equal(pm.lignes.length, avant);
});
essai('planning au format « Prénom I. » : rapproché par prénom + initiale, ambiguïté refusée', () => {
  const t = nouveau();
  const enc = t.b.ss.getSheetByName('peri_encadrement');
  enc.lignes.push(['Mardi', 'Soir 2', '17h15-18h15', 2, 'Antoine L.', 'Alexandra. M', 'Lise M. (17h15-18h15)', 1]);
  t.b.ss.getSheetByName('salaries').lignes.push(['S004', 'Alexandra', 'MOREAU', '+33600000104', '', true], ['S005', 'Antoine', 'SIMON', '+33600000105', '', true]);
  t.b.cache.clear();
  const enc2 = t.b.ctx.encadrantsPeri_();
  const qui = (x) => (t.b.ctx.trouverAdulte_(x, enc2) || { id: null }).id;
  assert.equal(qui('Antoine L.'), 'S001');
  assert.equal(qui('Antoine S.'), 'S005');
  assert.equal(qui('Antoine'), null); // deux Antoine : ambigu
  assert.equal(qui('Alexandra. M'), 'S004');
  assert.equal(qui('Lise M. (17h15-18h15)'), 'P001');
  assert.equal(qui('Thomas P.'), 'P003');
  assert.equal(qui('Céline G.'), null);
});
essai('enfants.parents : ids ou noms dans n’importe quel ordre ; nom inconnu signalé', () => {
  const t = nouveau();
  const enf = t.b.ss.getSheetByName('enfants');
  enf.lignes.push(['E90', 'Lise', 'HAUCHECORNE', '', 'MAROT LISE ; DURAND Marc', true]);
  enf.lignes.push(['E91', 'Andrea', 'COISNE', '', 'TROTTA VALENTINA ; Petit Thomas', true]);
  enf.lignes.push(['E92', 'Lina', 'SOUFIANI', '', 'BENNANI NADA', true]);
  t.b.cache.clear();
  const e = (id) => t.b.ctx.lireEnfants_().find((x) => x.id === id);
  assert.deepEqual([...e('E90').parents], ['P001', 'P002']);
  assert.deepEqual([...e('E91').parents], ['TROTTA VALENTINA', 'P003']);
  // Lise (P001) voit son enfant dans le périscolaire.
  assert.ok(t.tout('lise').peri.enfants.some((x) => x.id === 'E90'));
  const bilan = t.b.appeler('verifierClasseur', []);
  assert.match(bilan, /E91 \(Andrea\) : « TROTTA VALENTINA » n’est pas dans l’onglet parents \(sans gravité/);
  assert.match(bilan, /E92 \(Lina\) : aucun de ses parents n’est dans l’onglet parents \(« BENNANI NADA » introuvable\)/);
  assert.doesNotMatch(bilan, /E90/);
});
essai('cache des inscriptions du jour : une inscription faite par un parent se voit tout de suite au pointage', () => {
  const t = nouveau('09:00');
  const ids = () => t.vue('antoine', '', JOUR_ESSAI, 'soir').enfants.map((e) => e.id);
  assert.ok(ids().indexOf('E04') === -1);
  t.b.appeler('changerPresence', [t.b.jeton('marc'), '', 'E04', JOUR_ESSAI, 'soir1', true]);
  assert.ok(ids().indexOf('E04') !== -1);
  const r = t.saisir('antoine', '', [s({ creneau: 'soir', type: 'enfant', personne_id: 'E04', arrivee: '16:15', saisi_le: maintenant() })]);
  assert.equal(t.pointages()[0].inscrit, 'oui');
  assert.equal(r.enregistrees, 1);
});
essai('fratrie : une case inscrit tous les enfants, recopie pour chacun, refus si un enfant n’est pas le sien', () => {
  const t = nouveau('09:00');
  const j = t.b.jeton('lise');
  t.b.appeler('changerPresence', [j, '', ['E01', 'E06'], '2026-12-04', 'soir2', true]);
  const p = () => t.b.ctx.lirePresences_();
  assert.equal(p()['2026-12-04|soir2|E01'], true);
  assert.equal(p()['2026-12-04|soir2|E06'], true);
  assert.throws(() => t.b.appeler('changerPresence', [j, '', ['E01', 'E02'], '2026-12-04', 'matin', true]), /pas rattaché/);
  assert.equal(p()['2026-12-04|matin|E01'], undefined); // rien d'écrit
  // Un seul id (ancienne page) : toujours accepté.
  t.b.appeler('changerPresence', [j, '', 'E06', '2026-12-04', 'matin', true]);
  assert.equal(p()['2026-12-04|matin|E06'], true);
  // Recopie de la semaine du 30/11 pour les deux : chacun garde son propre modèle.
  const r = t.b.appeler('copierSemaine', [j, '', ['E01', 'E06'], '2026-11-30', 1]);
  assert.ok(r.modifies > 0);
  assert.equal(p()['2026-12-11|matin|E06'], true);   // vendredi 4 → vendredi 11, Inès le matin
  assert.equal(p()['2026-12-11|matin|E01'], undefined); // Léo n'y était pas : rien d'écrit
  assert.equal(p()['2026-12-11|soir2|E01'], true);
});
// Missions récurrentes : midi(t) crée l'onglet et y met des lignes, dates(t) = les missions du midi créées.
const MIDI = ['Surveillance du midi', '', 'lundi, mardi, jeudi, vendredi', '12:00', '13:30', 'École', 2, '', '', '', ''];
function midi(t, ...lignes) {
  t.b.appeler('creerMissionsRecurrentes', []);
  const f = t.b.ss.getSheetByName('missions_recurrentes');
  f.lignes.push(...lignes.map((l) => l.slice()));
  return f;
}
const dates = (t) => t.b.ss.getSheetByName('missions').objets().filter((m) => m.type === 'Surveillance du midi')
  .map((m) => m.date.replace(/^(\d\d)\/(\d\d)\/(\d{4}).*/, '$3-$2-$1'));
const laNuit = (t, jour) => { reglerHorloge(`${jour}T02:10`); t.b.cache.clear(); t.b.appeler('surNuitPeri', []); };
essai('missions récurrentes : créées 6 semaines à l’avance, jours respectés, fermetures pour les missions liées à l’école', () => {
  const t = nouveau('09:00');
  t.b.appeler('surNuitPeri', []); // sans l'onglet : rien, pas d'erreur
  t.b.ss.getSheetByName('fermetures').lignes.push(['19/12/2026', '03/01/2027', 'Noël']);
  const f = midi(t, MIDI, ['Périscolaire', 'Renfort du soir', 'lundi', '16:15', '17:15', 'École', 1, '', '', '', ''],
    ['Ménage', 'Ménage du lundi', 'lundi', '18:30', '19:30', 'École', 1, '', '', '', '']);
  t.b.appeler('creerMissionsRecurrentes', []);
  const d = dates(t);
  assert.equal(d[0], '2026-12-04'); // dès demain
  assert.equal(d[d.length - 1], '2027-01-14'); // 6 semaines
  assert.ok(d.every((x) => [1, 2, 4, 5].includes(new Date(`${x}T12:00:00Z`).getUTCDay())));
  // La surveillance du midi et le périscolaire sautent les vacances de Noël ; le ménage, non.
  assert.ok(!d.some((x) => x >= '2026-12-19' && x <= '2027-01-03'));
  assert.equal(d.length, 1 + 4 + 4 + 4 + 3);
  const lundis = (mission) => t.b.ss.getSheetByName('missions').objets().filter((m) => m.mission === mission).map((m) => m.date.slice(0, 10));
  assert.deepEqual(lundis('Renfort du soir'), ['07/12/2026', '14/12/2026', '04/01/2027', '11/01/2027']);
  assert.deepEqual(lundis('Ménage du lundi'), ['07/12/2026', '14/12/2026', '21/12/2026', '28/12/2026', '04/01/2027', '11/01/2027']);
  assert.equal(f.lignes[1][10], '2027-01-14');
  const m = t.tout('lise').missions.find((x) => x.type === 'Surveillance du midi');
  assert.deepEqual([m.intitule, m.debut, m.fin, m.lieu, m.necessaires, m.casesLibres], ['Surveillance du midi', '12:00', '13:30', 'École', 2, 4]);
  assert.deepEqual([...t.b.appeler('inscrire', [t.b.jeton('lise'), '', m.cle])[0].inscrits], ['Lise MAROT']);
});
essai('missions récurrentes : pas de doublon, une mission supprimée ne revient pas, la suite arrive chaque nuit', () => {
  const t = nouveau('09:00');
  const f = midi(t, MIDI);
  const missions = t.b.ss.getSheetByName('missions');
  // Déjà saisie à la main : pas recréée.
  missions.lignes.push(['ven. 04/12/2026', 'Surveillance du midi', 'surveillance du midi', '12:00', '13:30', 'École', 2, 'Lise MAROT', '', '', '', '']);
  laNuit(t, '2026-12-03');
  const n = dates(t).length;
  assert.equal(new Set(dates(t)).size, n);
  missions.lignes.splice(missions.lignes.findIndex((l) => l[1] === 'Surveillance du midi' && l[7] === ''), 1);
  laNuit(t, '2026-12-03');
  assert.equal(dates(t).length, n - 1);
  laNuit(t, '2026-12-04'); // un jour de plus : vendredi 15 janvier
  assert.equal(dates(t).length, n);
  assert.equal(dates(t).pop(), '2027-01-15');
  // Case vidée : la mission supprimée revient, toujours sans doublon.
  f.lignes[1][10] = '';
  laNuit(t, '2026-12-04');
  assert.equal(dates(t).length, new Set(dates(t)).size);
});
essai('missions récurrentes : période du / au, nombre de semaines, lignes mal remplies signalées', () => {
  const t = nouveau('09:00');
  const avec = (o) => { const l = MIDI.slice(); for (const k of Object.keys(o)) l[k] = o[k]; return l; };
  midi(t, avec({ 8: '07/12/2026', 9: '11/12/2026' }), avec({ 2: 'du lundi au vendredi' }), avec({ 3: '' }), avec({ 8: '11/12/2026', 9: '07/12/2026' }));
  const bilan = t.b.appeler('creerMissionsRecurrentes', []);
  assert.deepEqual(dates(t), ['2026-12-07', '2026-12-08', '2026-12-10', '2026-12-11']);
  assert.match(bilan, /4 mission\(s\) créée\(s\)/);
  assert.match(bilan, /ligne 3 : jours illisibles[^]*ligne 4 : horaires illisibles[^]*ligne 5 : dates du \/ au/);
  assert.match(t.b.appeler('verifierClasseur', []), /missions_recurrentes, ligne 3/);
  laNuit(t, '2026-12-14'); // période finie
  assert.equal(dates(t).length, 4);

  const t2 = nouveau('09:00');
  midi(t2, MIDI);
  t2.b.ss.getSheetByName('parametres').lignes.find((l) => l[0] === 'missions_recurrentes_semaines')[1] = 1;
  laNuit(t2, '2026-12-03');
  assert.deepEqual(dates(t2), ['2026-12-04', '2026-12-07', '2026-12-08', '2026-12-10']);
});
essai('un onglet plein (1000 lignes) est agrandi', () => {
  const t = nouveau('09:00');
  const f = t.b.ss.getSheetByName('peri_inscriptions');
  while (f.lignes.length < 1000) f.lignes.push(f.lignes[1].slice());
  t.b.appeler('changerPresence', [t.b.jeton('lise'), '', ['E06'], '2026-12-07', 'soir1', true]);
  assert.equal(f.getLastRow(), 1001);
});
essai('semaine : un enfant venu sans être inscrit est compté, aux heures pointées', () => {
  const t = nouveau('17:30');
  const soir = (date = JOUR_ESSAI) => t.b.appeler('getSemainePeri', [t.b.jeton('antoine'), '', date]).jours.find((j) => j.date === date).moments.find((m) => m.moment === 'soir');
  const enf = (id, arrivee, depart, statut = 'present') => t.saisir('antoine', '', [s({ creneau: 'soir', type: 'enfant', personne_id: id, arrivee, depart, statut })]);
  const nb = () => soir().creneaux.map((c) => c.enfants);
  assert.deepEqual([...nb()], [2, 2]);
  enf('E04', '16:20', '17:10'); // Zoé, pas inscrite : première heure seulement
  enf('E06', '16:20', ''); // Inès, désinscrite, encore là à 17h30 : les deux heures
  enf('E01', '16:15', ''); // Léo, inscrit : pas compté deux fois
  assert.deepEqual([...nb()], [4, 3]);
  const v = soir();
  assert.equal(v.enfants.length, 6);
  assert.deepEqual(v.enfants.filter((e) => !e.inscrit).map((e) => [e.id, [...e.codes]]).sort(), [['E04', ['soir1']], ['E06', ['soir1', 'soir2']]]);
  assert.deepEqual(v.equipes.map((q) => q.nbEnfants), [4, 3]);
  // Le lendemain, départ d'Inès jamais pointé : seulement le créneau de son arrivée.
  reglerHorloge('2026-12-04T10:00');
  assert.deepEqual([...nb()], [4, 2]);
  reglerHorloge(`${JOUR_ESSAI}T17:40`);
  enf('E04', '', '', 'absent'); // pointée par erreur
  assert.deepEqual([...nb()], [3, 3]);
  assert.deepEqual(soir('2026-12-04').enfants.map((e) => [e.id, e.inscrit]), [['E01', true]]);
});
essai('semaine : effectifs attendus pour salariés et admins, refusée aux bénévoles', () => {
  const t = nouveau('16:20');
  const sem = (qui, lundi = '') => t.b.appeler('getSemainePeri', [t.b.jeton(qui), '', lundi]);
  assert.throws(() => sem('lise'), /réservée à l’équipe du périscolaire/);
  assert.throws(() => sem('marc'), /réservé aux encadrants/);
  const v = sem('antoine');
  assert.equal(v.lundi, '2026-11-30');
  assert.deepEqual(v.jours.map((j) => j.date), ['2026-11-30', '2026-12-01', '2026-12-03', '2026-12-04']); // pas le mercredi
  const jeudi = v.jours.find((j) => j.date === JOUR_ESSAI);
  const [matin, soir] = jeudi.moments;
  assert.deepEqual(matin.enfants.map((e) => e.id), ['E01', 'E02']);
  // Le matin : les salariés d'office, plus le planning (Pauline, déjà comptée).
  assert.deepEqual(matin.equipes[0].adultes.map((a) => [a.nom, a.doffice]), [['Antoine LEROY', true], ['Pauline ROUX', true]]);
  assert.deepEqual(soir.creneaux.map((c) => [c.code, c.enfants]), [['soir1', 2], ['soir2', 2]]);
  assert.deepEqual([...soir.enfants.find((e) => e.id === 'E02').codes], ['soir2']);
  // Le soir : une équipe par créneau. Antoine (planning, salarié) + Lise (mission Périscolaire, bénévole).
  assert.deepEqual(soir.equipes.map((q) => [q.debut, q.fin, q.adultes.map((a) => a.nom), q.besoin, q.nbEnfants]),
    [['16:15', '17:15', ['Antoine LEROY', 'Lise MAROT'], 2, 2], ['17:15', '18:15', ['Antoine LEROY', 'Lise MAROT'], 2, 2]]);
  assert.deepEqual([...soir.equipes[0].inconnus], ['Bob INCONNU']);
  // Vendredi : Thomas ne s'est inscrit que de 16h15 à 17h15.
  const vendredi = v.jours.find((j) => j.date === '2026-12-04').moments.find((m) => m.moment === 'soir');
  assert.deepEqual(vendredi.equipes.map((q) => q.adultes.map((a) => a.nom)), [['Antoine LEROY', 'Thomas PETIT'], ['Antoine LEROY']]);
  // Sans planning ni mission (lundi soir) : équipes vides, besoin = adultes_min_soir.
  const lundi = v.jours[0].moments.find((m) => m.moment === 'soir');
  assert.deepEqual(lundi.equipes.map((q) => [q.adultes.length, q.besoin]), [[0, 2], [0, 2]]);
  // Semaine montrée par défaut : la semaine en cours jusqu'au vendredi soir (pas la règle de midi des parents), puis la suivante.
  reglerHorloge('2026-12-04T17:00');
  assert.equal(sem('antoine').lundi, '2026-11-30');
  reglerHorloge('2026-12-05T09:00');
  assert.equal(sem('antoine').lundi, '2026-12-07');
  reglerHorloge(`${JOUR_ESSAI}T16:20`);
  // Un admin aussi, et n'importe quelle semaine.
  assert.equal(sem('claire', '2026-12-09').lundi, '2026-12-07');
});
// Slack : un serveur avec le webhook et les réglages par défaut, et passer(quand) = un passage du déclencheur.
function avecSlack(heure) {
  const t = nouveau(heure);
  const b = t.b;
  b.appeler('installerPointage', []);
  b.proprietes.SLACK_WEBHOOK_PERI = 'https://hooks.slack.com/services/T/B/X';
  // Les missions à pourvoir (hors périscolaire) ont leur propre essai : coupées ici pour ne pas mélanger les messages.
  b.ss.getSheetByName('parametres').lignes.find((l) => l[0] === 'slack_missions_a_pourvoir')[1] = '';
  return {
    ...t,
    passer: (quand) => { reglerHorloge(quand); b.appeler('surQuartDHeurePeri', []); },
    // Le message tel qu'affiché : titre, corps, lien, note, une ligne par bloc.
    corps: () => b.slack.map((m) => m.blocks.map((x) => (x.text || x.elements[0]).text).join('\n')),
    cocher: (quand, ids, date, creneau, present = true) => { reglerHorloge(quand); b.appeler('changerPresence', [b.jeton('lise'), '', ids, date, creneau, present]); },
    regler: (nom, valeur) => { b.ss.getSheetByName('parametres').lignes.find((l) => l[0] === nom)[1] = valeur; b.cache.clear(); },
  };
}
essai('Slack : il manque des parents, la veille et le jour même, une fois par jour, retenté si panne', () => {
  const t = avecSlack('17:00');
  const { b } = t;
  // Jeudi 17h : le vendredi 17h15–18h15 n'a personne (16h15–17h15 : Thomas). Antoine, salarié, ne compte pas.
  t.passer('2026-12-03T17:45');
  assert.equal(b.slack.length, 0); // trop tôt
  b.slack.panne = true;
  t.passer('2026-12-03T18:00');
  b.slack.panne = false;
  b.slack.length = 0;
  t.passer('2026-12-03T18:15'); // retenté
  t.passer('2026-12-03T18:30');
  assert.deepEqual(t.corps(), ['🚨 Il manque des parents demain soir\n_Vendredi 4 décembre_\n'
    + '🔴 *17h15–18h15* · il manque *1 parent* · aucun enfant pour l’instant\n'
    + '👉 <https://www.ecolemontessorinantes.com/espace-parents#missions|*S’inscrire à la mission*>']);
  // Le jour même, toujours personne.
  t.passer('2026-12-04T08:00');
  assert.equal(b.slack.length, 2);
  assert.match(t.corps()[1], /^🚨 Il manque des parents ce soir\n_Vendredi 4 décembre_\n/);
  // Vendredi soir : pas d'école le samedi. Dimanche soir : lundi n'a aucune mission, les deux créneaux du soir sont signalés.
  t.passer('2026-12-04T18:00');
  assert.equal(b.slack.length, 2);
  t.passer('2026-12-06T18:00');
  assert.match(t.corps()[2], /demain soir\n_Lundi 7 décembre_\n🔴 \*16h15–17h15\*.*\n🔴 \*17h15–18h15\*/);
  assert.doesNotMatch(t.corps()[2], /\*8h15/); // le matin est tenu par les salariés
});
essai('Slack : pas d’alerte « il manque des parents » s’il y en a assez, si l’école est fermée ou si la case est vide', () => {
  const t = avecSlack('07:00');
  t.passer(`${JOUR_ESSAI}T08:00`); // Lise est inscrite aux deux heures du jeudi
  assert.equal(t.b.slack.length, 0);
  t.b.ss.getSheetByName('fermetures').lignes.push(['2026-12-07', '2026-12-08', 'Pont']);
  t.b.cache.clear();
  t.passer('2026-12-06T18:00');
  assert.equal(t.b.slack.length, 0);
  t.regler('slack_manque_parents_veille', '');
  t.passer('2026-12-09T18:00');
  assert.equal(t.b.slack.length, 0);
});
essai('Slack : un seul parent alors qu’il en faut deux → alerte ; deux → rien', () => {
  const t = avecSlack('17:00');
  const missions = t.b.ss.getSheetByName('missions').lignes;
  const besoin = missions[0].indexOf('benevoles_necessaires');
  const duVendredi = missions.filter((l) => /^ven\. 04\/12/.test(l[0]) && l[1] === 'Périscolaire');
  for (const l of duVendredi) l[besoin] = 2;
  duVendredi[1][besoin + 1] = 'Thomas PETIT';
  duVendredi[1][besoin + 2] = 'Lise MAROT';
  t.b.cache.clear();
  t.passer('2026-12-03T18:00');
  assert.equal(t.b.slack.length, 1);
  assert.match(t.corps()[0], /\n🟠 \*16h15–17h15\* · il manque \*1 parent\* \(1 inscrit sur 2\) · 1 enfant inscrit\n👉/);
  duVendredi[0][besoin + 2] = 'Lise MAROT';
  t.b.cache.clear();
  t.passer('2026-12-04T08:00');
  assert.equal(t.b.slack.length, 1);
});
essai('Slack : inscription d’enfant au dernier moment, une seule fois, fratrie groupée', () => {
  const t = avecSlack('09:00');
  const { b } = t;
  t.passer('2026-12-03T09:00'); // premier passage : rien sur le passé
  assert.equal(b.slack.length, 0);
  // Le jour même pour le soir : alerte. Pour le lundi suivant : non.
  t.cocher('2026-12-03T10:00', ['E06'], '2026-12-03', 'soir2');
  t.cocher('2026-12-03T10:01', ['E01'], '2026-12-07', 'soir1');
  b.slack.panne = true;
  t.passer('2026-12-03T10:15');
  b.slack.panne = false;
  b.slack.length = 0;
  t.passer('2026-12-03T10:30'); // retenté après la panne
  t.passer('2026-12-03T10:45');
  assert.deepEqual(t.corps(), ['🔔 Inscription de dernier moment\n• *Inès M.* · aujourd’hui, 17h15–18h15']);
  assert.doesNotMatch(JSON.stringify(b.slack), /MAROT/); // pas de nom de famille
  // Décoché puis recoché entre deux passages, ou coché puis décoché : rien de neuf.
  t.cocher('2026-12-03T11:00', ['E06'], '2026-12-03', 'soir2', false);
  t.cocher('2026-12-03T11:01', ['E06'], '2026-12-03', 'soir2');
  t.cocher('2026-12-03T11:02', ['E06'], '2026-12-03', 'soir1');
  t.cocher('2026-12-03T11:03', ['E06'], '2026-12-03', 'soir1', false);
  t.passer('2026-12-03T11:15');
  assert.equal(b.slack.length, 1);
  // La veille au soir pour le lendemain : pas d'alerte, même tard.
  t.regler('slack_manque_parents_veille', '');
  t.cocher('2026-12-03T21:00', ['E06'], '2026-12-04', 'soir1');
  t.passer('2026-12-03T21:15');
  assert.equal(b.slack.length, 1);
  // Le jour même pour le matin, frère et sœur : une seule ligne.
  t.cocher('2026-12-04T07:30', ['E01', 'E06'], '2026-12-04', 'matin');
  t.passer('2026-12-04T07:45');
  assert.equal(t.corps()[1], '🔔 Inscription de dernier moment\n• *Léo M., Inès M.* · aujourd’hui, 8h15–8h45');
  // Un créneau du soir sans parent : c'est dit dans la même alerte.
  t.regler('slack_manque_parents_jour', '');
  t.cocher('2026-12-04T11:00', ['E06'], '2026-12-04', 'soir2');
  t.passer('2026-12-04T11:15');
  assert.match(t.corps()[2], /• \*Inès M\.\* · aujourd’hui, 17h15–18h15\n⚠️ \*17h15–18h15\* · il manque \*1 parent\*\n👉 .*S’inscrire à la mission/);
  // Un matin déjà terminé, coché après coup : pas d'alerte.
  t.cocher('2026-12-07T10:00', ['E06'], '2026-12-07', 'matin');
  t.passer('2026-12-07T10:15');
  assert.equal(b.slack.length, 3);
  // Case vide : coupé, et pas de rattrapage quand on la remplit de nouveau.
  t.regler('slack_inscription_jour_meme', '');
  t.cocher('2026-12-07T11:00', ['E06'], '2026-12-07', 'soir2');
  t.passer('2026-12-07T11:15');
  t.regler('slack_inscription_jour_meme', 'oui');
  t.passer('2026-12-07T11:30');
  assert.equal(b.slack.length, 3);
});
// Gestion des missions par les administrateurs (GestionMissions.ts). Claire est admin, Lise non.
const gerer = (t, qui, fonction, ...args) => t.b.appeler(fonction, [t.b.jeton(qui), '', ...args]);
const lignesMissions = (t) => t.b.ss.getSheetByName('missions').objets();
const MENAGE = { type: 'Ménage', intitule: 'Grand ménage', date: '2026-12-10', debut: '18:30', fin: '20:00', lieu: 'École', necessaires: 3, remarques: 'Apporter des gants' };
essai('gestion des missions : un admin crée une mission ; refus pour les autres et pour les saisies impossibles', () => {
  const t = nouveau('09:00');
  assert.throws(() => gerer(t, 'lise', 'creerMission', MENAGE), /Seuls les administrateurs/);
  const r = gerer(t, 'claire', 'creerMission', MENAGE);
  const m = r.find((x) => x.intitule === 'Grand ménage');
  assert.deepEqual([m.date, m.debut, m.fin, m.type, m.lieu, m.necessaires, m.remarques, m.casesLibres],
    ['2026-12-10', '18:30', '20:00', 'Ménage', 'École', 3, 'Apporter des gants', 4]);
  // Bénévoles : la mission apparaît et on peut s'y inscrire.
  assert.deepEqual([...gerer(t, 'lise', 'inscrire', m.cle)[0].inscrits], ['Lise MAROT']);
  const j = t.b.ss.getSheetByName('journal').objets().pop();
  assert.equal(j.action, 'inscription');
  assert.ok(t.b.ss.getSheetByName('journal').objets().some((l) => l.action === 'création' && l.parent === 'Claire BUREAU' && l.mission === 'Grand ménage'));
  const refus = (o, motif) => assert.throws(() => gerer(t, 'claire', 'creerMission', { ...MENAGE, ...o }), motif);
  refus({}, /existe déjà/);
  refus({ date: '2026-12-02' }, /déjà passées/);
  refus({ date: '2026-12-03', debut: '08:00', fin: '08:30' }, /déjà passées/);
  refus({ fin: '18:00' }, /fin doit être après/);
  refus({ type: '' }, /type/);
  refus({ necessaires: 5 }, /de 1 à 4/);
  refus({ date: 'demain' }, /illisible/);
  refus({ type: 'Périscolaire', date: '2026-12-09', debut: '16:15', fin: '17:15' }, /pas de périscolaire le mercredi/);
  t.b.ss.getSheetByName('fermetures').lignes.push(['2026-12-11', '2026-12-11', 'Pont']);
  t.b.cache.clear();
  refus({ type: 'Périscolaire', date: '2026-12-11', debut: '16:15', fin: '17:15' }, /fermée ce jour-là \(Pont\)/);
  refus({ type: 'Surveillance du midi', date: '2026-12-11', debut: '12:00', fin: '13:30' }, /fermée ce jour-là/);
  // Le ménage, l'entretien… peuvent se faire un jour de fermeture.
  assert.ok(gerer(t, 'claire', 'creerMission', { ...MENAGE, date: '2026-12-11' }).some((m) => m.date === '2026-12-11'));
});
essai('référents : gèrent les missions comme un admin (créer, modifier, désigner, retirer, annuler)', () => {
  const t = nouveau('09:00');
  assert.deepEqual([t.tout('marc').personne.referent, t.tout('marc').personne.admin, t.tout('lise').personne.referent], [true, false, false]);
  const m = gerer(t, 'marc', 'creerMission', MENAGE).find((x) => x.intitule === 'Grand ménage');
  assert.ok(m);
  const apres = gerer(t, 'marc', 'modifierMission', [m.cle], { ...MENAGE, lieu: 'Grenier' }).find((x) => x.intitule === 'Grand ménage');
  assert.equal(apres.lieu, 'Grenier');
  const avecLise = gerer(t, 'marc', 'designerPersonne', 'P001', apres.cle).find((x) => x.intitule === 'Grand ménage');
  assert.deepEqual([...avecLise.inscrits], ['Lise MAROT']);
  const sansLise = gerer(t, 'marc', 'retirerPersonne', 'Lise MAROT', avecLise.cle).find((x) => x.intitule === 'Grand ménage');
  assert.deepEqual([...sansLise.inscrits], []);
  assert.ok(!gerer(t, 'marc', 'annulerMission', sansLise.cle).some((x) => x.intitule === 'Grand ménage'));
  assert.ok(t.b.ss.getSheetByName('journal').objets().some((l) => l.parent === 'Marc DURAND' && l.mission === 'Grand ménage' && /annul/.test(l.action)));
  assert.throws(() => gerer(t, 'lise', 'annulerMission', m.cle), /administrateurs et les référents/);
  assert.throws(() => gerer(t, 'lise', 'creerMission', { ...MENAGE, intitule: 'Autre' }), /administrateurs et les référents/);
  assert.ok(t.tout('marc').designables.length > 0);
  assert.deepEqual([...t.tout('lise').designables], []);
});
essai('gestion des missions : heures facultatives (« horaires à définir »), sauf pour le périscolaire', () => {
  const t = nouveau('09:00');
  const cree = (o) => gerer(t, 'claire', 'creerMission', { ...MENAGE, ...o }).find((m) => m.intitule === o.intitule);
  const sans = cree({ intitule: 'Rangement', debut: '', fin: '' });
  assert.deepEqual([sans.debut, sans.fin, sans.modifiable], ['', '', true]);
  assert.deepEqual([...gerer(t, 'lise', 'inscrire', sans.cle).find((m) => m.intitule === 'Rangement').inscrits], ['Lise MAROT']);
  const seul = cree({ intitule: 'Taille des haies', debut: '14:00', fin: '' });
  assert.deepEqual([seul.debut, seul.fin], ['14:00', '']);
  // Aujourd'hui sans heure : encore possible (jusqu'au soir).
  assert.ok(cree({ intitule: 'Courses', date: '2026-12-03', debut: '', fin: '' }));
  const refus = (o, motif) => assert.throws(() => gerer(t, 'claire', 'creerMission', { ...MENAGE, ...o }), motif);
  refus({ intitule: 'Rangement', debut: '', fin: '' }, /existe déjà le 2026-12-10\./);
  refus({ intitule: 'Autre', debut: '', fin: '20:00' }, /aussi l’heure de début/);
  refus({ intitule: 'Autre', debut: 'midi', fin: '' }, /illisibles/);
  refus({ type: 'Périscolaire', intitule: 'Permanence du soir', date: '2026-12-07', debut: '', fin: '' }, /du périscolaire/);
  // Modèle répété sans heures : accepté ; ses dates n'ont pas d'heure non plus.
  midi(t, ['Arrosage', '', 'lundi', '', '', 'Jardin', 1, '', '', '', '']);
  assert.doesNotMatch(t.b.appeler('creerMissionsRecurrentes', []), /ligne 2/);
  assert.ok(lignesMissions(t).some((l) => l.type === 'Arrosage' && l.debut === '' && l.fin === ''));
});
essai('gestion des missions : une soirée de périscolaire fait deux lignes ; une répétition crée un modèle et ses dates', () => {
  const t = nouveau('09:00');
  // Sans l'onglet missions_recurrentes : refusé, et rien n'est écrit.
  const avant = lignesMissions(t).length;
  assert.throws(() => gerer(t, 'claire', 'creerMission', { ...MENAGE, repeterJusquAu: '2026-12-31' }), /missions_recurrentes n’existe pas/);
  assert.equal(lignesMissions(t).length, avant);
  midi(t); // crée l'onglet missions_recurrentes
  gerer(t, 'claire', 'creerMission', { type: 'Périscolaire', intitule: 'Permanence du soir', date: '2026-12-07', debut: '16:15', fin: '18:15', lieu: 'École', necessaires: 2 });
  const soir = lignesMissions(t).filter((l) => /07\/12\/2026/.test(l.date));
  assert.deepEqual(soir.map((l) => `${l.debut}-${l.fin}`), ['16:15-17:15', '17:15-18:15']);
  // Chaque mardi jusqu'au 29/12, vacances de Noël comprises (le ménage n'est pas lié à l'école ouverte).
  t.b.ss.getSheetByName('fermetures').lignes.push(['19/12/2026', '03/01/2027', 'Noël']);
  t.b.cache.clear();
  gerer(t, 'claire', 'creerMission', { ...MENAGE, date: '2026-12-08', repeterJusquAu: '2026-12-29' });
  const dates = lignesMissions(t).filter((l) => l.mission === 'Grand ménage').map((l) => l.date.slice(0, 10));
  assert.deepEqual(dates, ['08/12/2026', '15/12/2026', '22/12/2026', '29/12/2026']);
  const modele = t.b.ss.getSheetByName('missions_recurrentes').objets().pop();
  assert.deepEqual([modele.type, modele.mission, modele.jours, modele.debut, modele.fin, modele.cree_jusqu_au],
    ['Ménage', 'Grand ménage', 'mardi', '18:30', '20:00', '2026-12-29']);
  assert.throws(() => gerer(t, 'claire', 'creerMission', { ...MENAGE, date: '2026-12-09', repeterJusquAu: '2026-12-09' }), /finir après/);
});
essai('gestion des missions : modifier une mission, ou seulement lieu, nombre et remarques d’une soirée', () => {
  const t = nouveau('09:00');
  const menage = t.tout('claire').missions.find((m) => m.type === 'Ménage');
  assert.throws(() => gerer(t, 'lise', 'modifierMission', [menage.cle], { debut: '18:00' }), /Seuls les administrateurs/);
  const r = gerer(t, 'claire', 'modifierMission', [menage.cle], { debut: '18:00', fin: '19:30', necessaires: 1, remarques: 'Seau dans le placard' });
  const apres = r.find((m) => m.type === 'Ménage');
  assert.deepEqual([apres.date, apres.debut, apres.fin, apres.necessaires, apres.remarques], ['2026-12-04', '18:00', '19:30', 1, 'Seau dans le placard']);
  // L'ancienne clé ne vaut plus (l'heure a changé).
  assert.throws(() => gerer(t, 'claire', 'modifierMission', [menage.cle], { lieu: 'Jardin' }), /modifié entre-temps/);
  // Soirée du vendredi : deux clés.
  const soir = r.filter((m) => m.date === '2026-12-04' && m.type === 'Périscolaire').map((m) => m.cle);
  assert.throws(() => gerer(t, 'claire', 'modifierMission', soir, { debut: '16:00' }), /seuls le lieu/);
  const r2 = gerer(t, 'claire', 'modifierMission', soir, { necessaires: 2, lieu: 'Préau' });
  assert.deepEqual(r2.filter((m) => m.date === '2026-12-04' && m.type === 'Périscolaire').map((m) => [m.debut, m.necessaires, m.lieu, m.inscrits.length]),
    [['16:15', 2, 'Préau', 1], ['17:15', 2, 'Préau', 0]]);
  // Une mission déjà commencée ne se modifie plus ici.
  reglerHorloge('2026-12-03T16:30');
  const jeudi = t.tout('claire').missions.find((m) => m.date === JOUR_ESSAI && m.debut === '16:15');
  assert.throws(() => gerer(t, 'claire', 'modifierMission', [jeudi.cle], { lieu: 'Préau' }), /déjà commencé/);
});
essai('gestion des missions : annuler une mission la retire et note les inscrits dans le journal', () => {
  const t = nouveau('09:00');
  const jardin = t.tout('claire').missions.find((m) => m.intitule === 'Jardin');
  assert.throws(() => gerer(t, 'lise', 'annulerMission', jardin.cle), /Seuls les administrateurs/);
  const avant = lignesMissions(t).length;
  const r = gerer(t, 'claire', 'annulerMission', jardin.cle);
  assert.ok(!r.some((m) => m.intitule === 'Jardin'));
  assert.equal(lignesMissions(t).length, avant - 1);
  const j = t.b.ss.getSheetByName('journal').objets().pop();
  assert.deepEqual([j.action, j.parent, j.date_mission, j.mission], ['annulation (inscrits : Claire BUREAU)', 'Claire BUREAU', '2026-12-08', 'Jardin']);
  // Les deux heures d'une soirée d'un coup.
  const soir = r.filter((m) => m.date === '2026-12-04' && m.type === 'Périscolaire').map((m) => m.cle);
  const r2 = gerer(t, 'claire', 'annulerMission', ...soir);
  assert.ok(!r2.some((m) => m.date === '2026-12-04' && m.type === 'Périscolaire'));
  assert.ok(r2.some((m) => m.type === 'Ménage')); // le reste est intact
});
essai('désigner : un admin met une personne (stagiaire, parent…) sur une mission, et peut la retirer', () => {
  const t = nouveau('09:00');
  const tout = t.tout('claire');
  // La liste des personnes désignables : seulement pour les admins, sans les inactifs.
  assert.ok(tout.designables.some((p) => p.id === 'S004' && p.nom === 'Inès STAGE' && p.role === 'stagiaire'));
  assert.ok(tout.designables.some((p) => p.id === 'P002' && p.role === ''));
  assert.ok(!tout.designables.some((p) => p.id === 'S003'));
  assert.deepEqual([...t.tout('lise').designables], []);
  const soir = tout.missions.filter((m) => m.date === '2026-12-04' && m.type === 'Périscolaire').map((m) => m.cle);
  assert.throws(() => gerer(t, 'lise', 'designerPersonne', 'S004', ...soir), /Seuls les administrateurs/);
  // Les deux heures de la soirée de vendredi d'un coup.
  const r = gerer(t, 'claire', 'designerPersonne', 'S004', ...soir);
  assert.deepEqual(r.filter((m) => m.date === '2026-12-04' && m.type === 'Périscolaire').map((m) => [...m.inscrits]),
    [['Thomas PETIT', 'Inès STAGE'], ['Inès STAGE']]);
  const j = t.b.ss.getSheetByName('journal').objets().pop();
  assert.deepEqual([j.action, j.parent, j.date_mission], ['désignation : Inès STAGE', 'Claire BUREAU', '2026-12-04']);
  assert.throws(() => gerer(t, 'claire', 'designerPersonne', 'S004', soir[1]), /Inès STAGE est déjà sur cette mission/);
  // Un salarié déjà au planning de ce soir-là compterait pour deux.
  assert.throws(() => gerer(t, 'claire', 'designerPersonne', 'S001', soir[1]), /Antoine LEROY encadre déjà le périscolaire/);
  assert.throws(() => gerer(t, 'claire', 'designerPersonne', 'S003', soir[1]), /pas \(ou plus\) active/);
  // Un parent qui n'est pas bénévole validé peut quand même être désigné par un admin.
  const menage = r.find((m) => m.type === 'Ménage');
  assert.deepEqual([...gerer(t, 'claire', 'designerPersonne', 'P002', menage.cle).find((m) => m.cle === menage.cle).inscrits], ['Marc DURAND']);
  // Retirer : la case se vide, c'est noté dans le journal.
  const r2 = gerer(t, 'claire', 'retirerPersonne', 'Inès STAGE', soir[1]);
  assert.deepEqual([...r2.find((m) => m.cle === soir[1]).inscrits], []);
  assert.equal(t.b.ss.getSheetByName('journal').objets().pop().action, 'retrait : Inès STAGE');
  assert.throws(() => gerer(t, 'claire', 'retirerPersonne', 'Inès STAGE', soir[1]), /n’est plus sur cette mission/);
  assert.throws(() => gerer(t, 'lise', 'retirerPersonne', 'Thomas PETIT', soir[0]), /Seuls les administrateurs/);
  // Plus de case libre.
  const jardin = r2.find((m) => m.intitule === 'Jardin');
  for (const id of ['P001', 'P003', 'P002']) gerer(t, 'claire', 'designerPersonne', id, jardin.cle);
  assert.throws(() => gerer(t, 'claire', 'designerPersonne', 'S004', jardin.cle), /plus de case libre/);
});
essai('commentaire : un bénévole inscrit ajoute, change ou efface un commentaire après son nom', () => {
  const t = nouveau('09:00');
  const soir = t.tout('thomas').missions.filter((m) => m.date === '2026-12-04' && m.type === 'Périscolaire').map((m) => m.cle);
  // Thomas n'est inscrit qu'à 16h15 : on ne commente que là où l'on est.
  assert.throws(() => gerer(t, 'thomas', 'commenterInscription', 'J’arrive vers 16h30', ...soir), /Votre nom n’apparaît pas/);
  const r = gerer(t, 'thomas', 'commenterInscription', '  J’arrive (vers)\n16h30 ', soir[0]);
  assert.deepEqual([...r[0].inscrits], ['Thomas PETIT (J’arrive vers 16h30)']);
  assert.equal(t.b.ss.getSheetByName('journal').objets().pop().action, 'commentaire : J’arrive vers 16h30');
  // Toujours reconnu comme inscrit : un nouveau commentaire remplace l'ancien, et on peut se retirer.
  assert.deepEqual([...gerer(t, 'thomas', 'commenterInscription', 'Avec Léo', soir[0])[0].inscrits], ['Thomas PETIT (Avec Léo)']);
  assert.throws(() => gerer(t, 'thomas', 'inscrire', soir[0]), /déjà inscrit/);
  // Vide : le commentaire est effacé.
  assert.deepEqual([...gerer(t, 'thomas', 'commenterInscription', ' ', soir[0])[0].inscrits], ['Thomas PETIT']);
  assert.equal(t.b.ss.getSheetByName('journal').objets().pop().action, 'commentaire effacé');
  assert.throws(() => gerer(t, 'thomas', 'commenterInscription', 'x'.repeat(61), soir[0]), /trop long/);
  assert.deepEqual([...gerer(t, 'thomas', 'desinscrire', soir[0])[0].inscrits], []);
});
essai('fermeture ajoutée après coup : la nuit retire périscolaire et midi sans inscrit, verifierClasseur signale les autres', () => {
  const t = nouveau('09:00');
  t.b.ss.getSheetByName('missions').lignes.push(['lun. 07/12/2026', 'Surveillance du midi', 'Surveillance du midi', '12:00', '13:30', 'École', 2, '', '', '', '', '']);
  t.b.ss.getSheetByName('fermetures').lignes.push(['2026-12-04', '2026-12-08', 'Pont']);
  laNuit(t, '2026-12-04');
  const restent = lignesMissions(t).map((l) => `${l.date} ${l.mission} ${l.debut}`);
  // Vendredi : 16:15 (Thomas inscrit) reste, 17:15 (personne) est retiré, le midi du lundi aussi.
  // Le ménage et le jardin ne sont jamais touchés.
  assert.deepEqual(restent, ['jeu. 03/12/2026 Permanence du soir 16:15', 'jeu. 03/12/2026 Permanence du soir 17:15',
    'ven. 04/12/2026 Permanence du soir 16:15', 'ven. 04/12/2026 Ménage de la classe 18:30', 'mar. 08/12/2026 Jardin 09:00']);
  assert.equal(t.b.ss.getSheetByName('journal').objets().filter((l) => l.action === 'retrait (école fermée)').length, 2);
  const bilan = t.b.appeler('verifierClasseur', []);
  assert.match(bilan, /le 2026-12-04, l’école est fermée mais « Permanence du soir » 16:15–17:15 a des inscrits \(Thomas PETIT\)/);
  assert.doesNotMatch(bilan, /Jardin|Ménage/);
});
essai('Slack : missions à pourvoir des 2 prochains jours, hors périscolaire', () => {
  const t = avecSlack('09:00');
  t.regler('slack_missions_a_pourvoir', '10:00');
  t.regler('slack_manque_parents_jour', ''); // le périscolaire a son alerte à lui
  t.passer('2026-12-03T10:00');
  // Vendredi 4 : ménage (2 personnes manquent). Mardi 8 : trop loin. Le périscolaire a son alerte à lui.
  assert.deepEqual(t.corps(), ['🙋 Missions à pourvoir\n*Demain, vendredi 4 décembre*\n'
    + '• *Ménage de la classe* · 18h30–20h · École · il manque *2 personnes*\n'
    + '👉 <https://www.ecolemontessorinantes.com/espace-parents#missions|*S’inscrire à une mission*>']);
  t.passer('2026-12-03T10:15');
  assert.equal(t.b.slack.length, 1); // une fois par jour
  // Dimanche 6 : lundi rien, mardi le jardin manque de 2 personnes (horaires pas encore fixés : dit en toutes lettres).
  const jardinSansHeures = t.b.ss.getSheetByName('missions').lignes.find((l) => l[2] === 'Jardin');
  const heures = jardinSansHeures.slice(3, 5);
  jardinSansHeures[3] = ''; jardinSansHeures[4] = '';
  t.passer('2026-12-06T10:00');
  assert.match(t.corps()[1], /\n\*Mardi 8 décembre\*\n• \*Jardin\* · horaires à définir · Jardin · il manque \*2 personnes\*\n/);
  [jardinSansHeures[3], jardinSansHeures[4]] = heures;
  // Lundi 7 : mardi encore ; mercredi 9 rien. Tout pourvu : pas de message.
  const jardin = t.b.ss.getSheetByName('missions').lignes.find((l) => l[2] === 'Jardin');
  jardin[8] = 'Lise MAROT'; jardin[9] = 'Thomas PETIT';
  t.passer('2026-12-07T10:00');
  assert.equal(t.b.slack.length, 2);
});
essai('Slack : oublis de pointage à 19 h, rien si tout est complet', () => {
  const t = avecSlack('17:00');
  t.saisir('antoine', '', [
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '16:55' }),
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E03', arrivee: '16:15' }),
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E04', arrivee: '16:15', depart: '16:50' }),
    s({ creneau: 'soir', type: 'adulte', personne_id: 'P001', arrivee: '16:15' }),
  ]);
  t.regler('slack_manque_parents_veille', '');
  t.passer(`${JOUR_ESSAI}T18:45`);
  assert.equal(t.b.slack.length, 0);
  t.passer(`${JOUR_ESSAI}T19:00`);
  t.passer(`${JOUR_ESSAI}T19:15`);
  assert.deepEqual(t.corps(), ['✏️ Pointage à compléter · jeudi 3 décembre\n• *Matin* · rien n’a été pointé (2 enfants inscrits)\n' +
    '• *Soir* · départs non pointés : Noé P., Lise M.\n• *Soir* · venu sans inscription : Zoé D.\n' +
    '• *Soir* · inscrits mais pas pointés (absents ?) : Jules B., Mia D.\n' +
    '👉 <https://www.ecolemontessorinantes.com/espace-parents#periscolaire/pointage|*Compléter le pointage*>\n' +
    'Tout encadrant peut le corriger jusqu’à minuit, ensuite seulement les administrateurs.']);
  // Lundi : personne d'inscrit, rien de pointé.
  t.passer('2026-12-07T19:00');
  assert.equal(t.b.slack.length, 1);
  // Vendredi : seul Léo est inscrit, et son pointage est complet.
  reglerHorloge('2026-12-04T17:30');
  t.saisir('antoine', '', [s({ date: '2026-12-04', creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:10' })]);
  t.passer('2026-12-04T19:00');
  assert.equal(t.b.slack.length, 1);
});
essai('Slack : rien sans webhook ; installerPointage retire les anciens réglages ; essayerSlack', () => {
  const t = nouveau('08:00');
  const { b } = t;
  const params = b.ss.getSheetByName('parametres');
  params.lignes.splice(3, 0, ['slack_resume_jour', '07:30', ''], ['slack_liste_midi', '12:05', '']);
  params.lignes.push(['slack_semaine_vendredi', '14:00', '']);
  const avant = params.lignes.filter((l) => !/^slack_/.test(l[0])).map((l) => l[0]);
  b.appeler('installerPointage', []);
  assert.deepEqual(params.lignes.map((l) => l[0]),
    [...avant, 'heure_limite_matin', 'debut_facturation_soir', 'slack_inscription_jour_meme', 'slack_manque_parents_veille', 'slack_manque_parents_jour', 'slack_missions_a_pourvoir', 'slack_oublis_soir']);
  b.appeler('surQuartDHeurePeri', []);
  assert.equal(b.slack.length, 0);
  assert.throws(() => b.appeler('essayerSlack', []), /SLACK_WEBHOOK_PERI/);
  b.proprietes.SLACK_WEBHOOK_PERI = 'https://hooks.slack.com/services/T/B/X';
  reglerHorloge('2026-12-04T08:00');
  b.appeler('essayerSlack', []);
  assert.equal(b.slack.length, 2);
  assert.ok(b.slack.every((m) => /^Essai : /.test(m.text) && /^🧪 Essai · /.test(m.blocks[0].text.text)));
  // L'essai n'empêche pas le vrai envoi.
  b.appeler('surQuartDHeurePeri', []);
  assert.equal(b.slack.length, 3);
});
essai('connexion par téléphone : admin reconnu par numéro ou e-mail ; un salarié qui a le numéro d’un parent est signalé', () => {
  const t = nouveau();
  const b = t.b;
  // Claire est admin par son e-mail (ligne parents) ; Thomas le devient par son numéro.
  assert.equal(t.tout('claire').personne.admin, true);
  assert.equal(t.tout('thomas').personne.admin, false);
  const params = b.ss.getSheetByName('parametres');
  params.lignes.find((l) => l[0] === 'admins')[1] = `claire@test.fr, ${TELEPHONES.thomas.replace('+33', '0')}`;
  b.cache.clear();
  assert.equal(t.tout('thomas').personne.admin, true);
  // Un numéro inconnu ne reçoit pas de code ; un salarié actif, si.
  b.appeler('demanderCodeConnexion', ['+33699999999']);
  b.appeler('demanderCodeConnexion', [TELEPHONES.pauline]);
  assert.deepEqual(b.sms.map((m) => '+' + m.recipient), [TELEPHONES.pauline]);
  // Salarié qui a le numéro d'un parent : c'est le parent qui se connecte, verifierClasseur le dit.
  b.ss.getSheetByName('salaries').lignes.push(['S009', 'Lise', 'MAROT', TELEPHONES.lise, '', true]);
  b.cache.clear();
  assert.equal(t.tout('lise').personne.id, 'P001');
  assert.match(b.appeler('verifierClasseur', []), /S009 \(Lise MAROT\) a le numéro du parent P001/);
});
essai('installerPointage ajoute la colonne telephone à un ancien onglet salaries (connexion par e-mail)', () => {
  const t = nouveau();
  const b = t.b;
  const sal = b.ss.getSheetByName('salaries');
  sal.lignes = [['id', 'prenom', 'nom', 'email', 'actif'], ['S001', 'Antoine', 'LEROY', 'antoine@exemple.fr', true]];
  const bilan = b.appeler('installerPointage', []);
  assert.match(bilan, /colonne\(s\) ajoutée\(s\) à salaries : telephone/);
  assert.deepEqual(sal.lignes[0], ['id', 'prenom', 'nom', 'email', 'actif', 'telephone', 'statut']);
  assert.match(b.appeler('verifierClasseur', []), /S001 \(Antoine LEROY\) est actif mais n’a pas de numéro/);
});
essai('bénévoles du périscolaire : lus dans les missions « Périscolaire », peuvent pointer le jour de leur mission', () => {
  const t = nouveau('16:20');
  const b = t.b;
  // Lise (encadrant_peri) est inscrite à la mission du soir : elle est prévue, sans être dans peri_encadrement.
  const vl = t.vue('antoine', '');
  assert.deepEqual(vl.adultes.map((a) => [a.id, a.prevu]), [['S001', true], ['P001', true]]);
  // Marc n'a ni encadrant_peri ni benevole_valide : pas de pointage…
  assert.equal(t.tout('marc').pointage, null);
  // …jusqu'à ce qu'il soit inscrit à une mission Périscolaire aujourd'hui (saisie à la main dans le classeur).
  const mi = b.ss.getSheetByName('missions');
  mi.lignes.find((l) => l[0] === 'jeu. 03/12/2026' && l[3] === '17:15')[8] = 'Marc DURAND';
  const r = t.tout('marc');
  assert.equal(r.personne.encadrant, true);
  assert.ok(r.pointage.adultes.some((a) => a.id === 'P002' && a.prevu));
  // Il peut pointer ce soir (lui-même et un enfant), mais pas le matin (réservé aux salariés).
  const res = t.saisir('marc', '', [
    s({ creneau: 'soir', type: 'adulte', personne_id: 'P002', arrivee: '17:10' }),
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E02', arrivee: '17:15' }),
    s({ creneau: 'matin', type: 'enfant', personne_id: 'E01', arrivee: '08:20' }),
  ]);
  assert.deepEqual([res.enregistrees, res.refusees.length], [2, 1]);
  assert.equal(t.pointages().find((l) => l.personne_id === 'P002').inscrit, 'oui');
  // Le lendemain, plus de mission : plus de pointage.
  reglerHorloge('2026-12-04T16:20');
  assert.equal(t.tout('marc').pointage, null);
  // Un parent ni encadrant ni inscrit ne peut pas être pointé comme adulte.
  assert.match(t.saisir('antoine', '', [s({ date: '2026-12-04', creneau: 'soir', type: 'adulte', personne_id: 'P004', arrivee: '16:15' })]).refusees[0].raison,
    /pas encadrant/);
});
essai('salariés et missions : inscription et retrait comme un parent', () => {
  const t = nouveau();
  const menage = t.tout('antoine').missions.find((x) => x.type === 'Ménage');
  // Vendredi, Antoine est au planning du soir : ça n'empêche pas une mission qui n'est pas du périscolaire.
  assert.deepEqual([...t.b.appeler('inscrire', [t.b.jeton('antoine'), '', menage.cle])[0].inscrits], ['Antoine LEROY']);
  assert.deepEqual([...t.b.appeler('desinscrire', [t.b.jeton('antoine'), '', menage.cle])[0].inscrits], []);
  // Un parent sans benevole_valide reste refusé.
  assert.throws(() => t.b.appeler('inscrire', [t.b.jeton('marc'), '', menage.cle]), /réservées aux bénévoles/);
});
essai('salariés et missions : remplacer un parent le soir, sauf si on y travaille déjà ; heures pointées payées', () => {
  const t = nouveau('09:00');
  const soir = (date) => t.tout('pauline').missions.filter((x) => x.date === date && x.type === 'Périscolaire').map((x) => x.cle);
  // Antoine est au planning du vendredi soir : refusé, et rien n'est écrit.
  assert.throws(() => t.b.appeler('inscrire', [t.b.jeton('antoine'), '', ...soir('2026-12-04')]), /Vous encadrez déjà/);
  assert.ok(!JSON.stringify(t.tout('lise').missions).includes('Antoine'));
  // Pauline n'est qu'au planning du jeudi matin : elle peut prendre le jeudi soir.
  t.b.appeler('inscrire', [t.b.jeton('pauline'), '', ...soir(JOUR_ESSAI)]);
  const adulte = t.b.appeler('getPointage', [t.b.jeton('pauline'), '', JOUR_ESSAI, 'soir']).adultes.find((a) => a.id === 'S002');
  assert.ok(adulte.prevu && adulte.salarie);
  assert.doesNotMatch(t.b.appeler('verifierClasseur', []), /Pauline ROUX/);
  // Ses heures pointées vont aux salariés, pas aux bénévoles.
  reglerHorloge(`${JOUR_ESSAI}T18:20`);
  t.saisir('pauline', '', [s({ creneau: 'soir', type: 'adulte', personne_id: 'S002', arrivee: '16:15', depart: '18:15' })]);
  const lignes = t.synthese().filter((l) => l.personne_id === 'S002');
  assert.deepEqual(lignes.map((l) => [l.section, l.heures]), [['salarie', '2']]);
});
essai('stagiaires : pointent le soir, pas le matin, pas de missions, à part dans le minimum d’adultes et la synthèse', () => {
  const t = nouveau('16:20');
  const r = t.tout('ines');
  assert.deepEqual({ ...r.personne }, { id: 'S004', nom: 'Inès STAGE', benevole: false, parent: false, salarie: false, stagiaire: true, encadrant: true, admin: false, referent: false });
  assert.deepEqual([...r.missions], []);
  const m = t.tout('lise').missions[0];
  assert.throws(() => t.b.appeler('inscrire', [t.b.jeton('ines'), '', m.cle]), /réservées aux bénévoles/);
  // Au planning du jeudi soir (« Inès S. ») : prévue, marquée stagiaire, et proposée comme remplaçante ailleurs.
  t.b.ss.getSheetByName('peri_encadrement').lignes.find((l) => l[0] === 'Jeudi' && l[1] === 'Soir')[6] = 'Inès S.';
  t.b.cache.clear();
  const v = t.vue('ines', '');
  const ines = v.adultes.find((a) => a.id === 'S004');
  assert.deepEqual([ines.prevu, ines.salarie, ines.stagiaire], [true, false, true]);
  assert.ok(v.tousAdultes.some((a) => a.id === 'S004' && a.stagiaire));
  // Elle pointe les enfants le soir…
  t.saisir('ines', '', [s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15' })]);
  assert.equal(t.pointages().pop().par.indexOf('S004'), 0);
  // …et voit la semaine, où elle est à part.
  const equipe = t.b.appeler('getSemainePeri', [t.b.jeton('ines'), '', '']).jours.find((j) => j.date === JOUR_ESSAI)
    .moments.find((x) => x.moment === 'soir').equipes[0];
  assert.ok(equipe.adultes.some((a) => a.nom === 'Inès STAGE' && a.stagiaire));
  // Le matin : pas présente d'office, ne pointe pas (sauf correction par un admin), mais ses heures comptent.
  reglerHorloge(`${JOUR_ESSAI}T08:30`);
  const matin = t.vue('ines', '', JOUR_ESSAI, 'matin');
  assert.ok(!matin.adultes.some((a) => a.id === 'S004'));
  assert.match(matin.refus, /pointé par les salariés/);
  t.saisir('pauline', '', [s({ creneau: 'matin', type: 'adulte', personne_id: 'S004', arrivee: '08:15', depart: '08:45' })]);
  reglerHorloge(`${JOUR_ESSAI}T18:30`);
  t.saisir('ines', '', [s({ creneau: 'soir', type: 'adulte', personne_id: 'S004', arrivee: '16:15', depart: '18:15' })]);
  const lignes = t.synthese().filter((l) => l.personne_id === 'S004');
  assert.deepEqual(lignes.map((l) => [l.section, l.heures]), [['stagiaire', '2.5']]);
});
essai('stagiaires : statut inconnu signalé par verifierClasseur', () => {
  const t = nouveau('09:00');
  t.b.ss.getSheetByName('salaries').lignes.find((l) => l[0] === 'S002')[6] = 'intérimaire';
  t.b.cache.clear();
  const bilan = t.b.appeler('verifierClasseur', []);
  assert.match(bilan, /S002 \(Pauline ROUX\), statut « intérimaire » inconnu/);
  assert.doesNotMatch(bilan, /S004/);
});
essai('inscription à une mission Périscolaire depuis l’appli : visible tout de suite au pointage', () => {
  const t = nouveau('10:00');
  const b = t.b;
  // Vue de vendredi soir lue une fois (mise en cache) : Thomas seul de 16h15 à 17h15.
  reglerHorloge('2026-12-04T10:00');
  const avant = t.vue('antoine', '', '2026-12-04', 'soir');
  assert.ok(!avant.adultes.some((a) => a.id === 'P004'));
  // Claire (bénévole validée) s'inscrit à la permanence du vendredi depuis l'onglet Missions.
  const m = t.tout('claire').missions.find((x) => x.date === '2026-12-04' && x.type === 'Périscolaire');
  b.appeler('inscrire', [b.jeton('claire'), '', m.cle]);
  const apres = t.vue('antoine', '', '2026-12-04', 'soir');
  assert.ok(apres.adultes.some((a) => a.id === 'P004' && a.prevu));
});
essai('verifierClasseur signale les noms de peri_encadrement introuvables', () => {
  const t = nouveau();
  assert.match(t.b.appeler('verifierClasseur', []), /« Bob INCONNU ».*aucun parent actif ni salarié/);
  // Un parent du planning dont la case n'est pas cochée : on le nomme.
  t.b.ss.getSheetByName('peri_encadrement').lignes.push(['Lundi', 'Soir 2', '', 1, 'Claire B.', 'Marc X.', '', 1]);
  const bilan = t.b.appeler('verifierClasseur', []);
  assert.match(bilan, /« Claire B\. ».*Claire BUREAU \(P004\).*encadrant_peri n'est pas cochée/);
  assert.match(bilan, /« Marc X\. ».*Marc DURAND \(P002, nom de famille lu : « DURAND »\)/);
});

essai('verifierClasseur signale une mission Périscolaire un jour sans périscolaire (samedi)', () => {
  const t = nouveau();
  assert.doesNotMatch(t.b.appeler('verifierClasseur', []), /un jour sans périscolaire/);
  // La deuxième heure du vendredi tapée avec la date du lendemain, et un ménage le samedi (normal).
  t.b.ss.getSheetByName('missions').lignes.push(
    ['sam. 05/12/2026', 'Périscolaire', 'Permanence du soir', '17:15', '18:15', 'École', 1, '', '', '', '', ''],
    ['sam. 05/12/2026', 'Ménage', 'Ménage des ambiances', '10:00', '13:00', 'École', 2, '', '', '', '', '']);
  const bilan = t.b.appeler('verifierClasseur', []);
  assert.match(bilan, /le 2026-12-05 \(samedi\), « Permanence du soir » 17:15–18:15 est une mission Périscolaire un jour sans périscolaire/);
  assert.doesNotMatch(bilan, /Ménage des ambiances.*sans périscolaire/);
});

// ---------------------------------------------------------------------------
// Synchro avec le cache du site (Synchro.ts)
// ---------------------------------------------------------------------------
essai('synchro : exporterEtat envoie les onglets utiles, sans les colonnes inutiles ni les vieilles lignes', () => {
  const t = nouveau('09:00');
  const ins = t.b.ss.getSheetByName('peri_inscriptions');
  ins.lignes.push([new Date('2026-10-01T10:00:00Z'), '2026-10-05', 'matin', 'E01', 'present', 'P001 Lise MAROT']); // trop vieille
  const e = script(t, 'exporterEtat', []);
  assert.equal(e.protocole, 1);
  assert.equal(e.seq, 0);
  assert.equal(e.fenetre.debut, '2026-11-23');
  assert.deepEqual(e.onglets.parents[0][1], ['id', 'famille', 'prenom', 'nom', 'email', 'telephone', 'actif', 'benevole_valide', 'encadrant_peri']);
  assert.equal(e.onglets.parents[1][2][6], true); // case « actif » en valeur brute
  assert.equal(e.onglets.journal.length, 1); // l'en-tête seulement
  assert.equal(e.onglets.heures, undefined);
  // Inscriptions : la dernière ligne de chaque case, renumérotées, sans la vieille.
  const ines = e.onglets.peri_inscriptions.filter((l) => l[1][3] === 'E06');
  assert.equal(ines.length, 1);
  assert.equal(ines[0][1][4], 'absent');
  assert.ok(!e.onglets.peri_inscriptions.some((l) => l[1][1] === '2026-10-05'));
  assert.deepEqual(e.onglets.peri_inscriptions.map((l) => l[0]), e.onglets.peri_inscriptions.map((_, i) => i + 1));
  // Missions : numéros de ligne réels gardés (clé des missions).
  assert.deepEqual(e.onglets.missions.map((l) => l[0]), [1, 2, 3, 4, 5, 6, 7]);
});

const opInscription = (seq, avant = '', apres = 'Claire BUREAU') => ({ seq, faitLe: '2026-12-03T08:00:00.000Z', fonction: 'inscrire', mutations: [
  { type: 'case', onglet: 'missions', ligne: 6, colonne: 'benevole_1', avant, apres,
    controle: { date: 'ven. 04/12/2026', mission: 'Ménage de la classe', debut: '18:30' } },
  { type: 'ajout', onglet: 'journal', lignes: [{ horodatage: { $date: '2026-12-03T08:00:00.000Z' }, action: 'inscription', parent: 'Claire BUREAU',
    date_mission: '2026-12-04', debut: '18:30', mission: 'Ménage de la classe', ligne: 6 }] },
] });

essai('synchro : appliquerOperations recopie les écritures du site, une seule fois chacune', () => {
  const t = nouveau('09:00');
  const op2 = { seq: 2, faitLe: '2026-12-03T08:01:00.000Z', fonction: 'changerPresence', mutations: [
    { type: 'ajout', onglet: 'peri_inscriptions', lignes: [{ horodatage: { $date: '2026-12-03T08:01:00.000Z' }, date: '2026-12-07',
      creneau: 'matin', enfant_id: 'E01', statut: 'present', par: 'P001 Lise MAROT' }] }] };
  const r = script(t, 'appliquerOperations', [[op2, opInscription(1)]]);
  assert.deepEqual(r, { derniere: 2, resultats: [{ seq: 1, ok: true }, { seq: 2, ok: true }] });
  const m = t.b.ss.getSheetByName('missions').objets()[4];
  assert.equal(m.benevole_1, 'Claire BUREAU');
  const journal = t.b.ss.getSheetByName('journal');
  assert.equal(journal.objets().length, 1);
  assert.ok(journal.lignes[1][0] instanceof Date || typeof journal.lignes[1][0] === 'object'); // vraie date dans le classeur
  assert.equal(t.b.ss.getSheetByName('peri_inscriptions').objets().at(-1).date, '2026-12-07');
  // Renvoi (réponse perdue) : rien n'est écrit deux fois.
  const r2 = script(t, 'appliquerOperations', [[opInscription(1), op2]]);
  assert.deepEqual(r2.resultats.map((x) => x.ok), [true, true]);
  assert.equal(journal.objets().length, 1);
  assert.equal(script(t, 'exporterEtat', []).seq, 2);
});

essai('synchro : une case de mission modifiée à la main entre-temps refuse toute l’opération', () => {
  const t = nouveau('09:00');
  const missions = t.b.ss.getSheetByName('missions');
  missions.lignes[5][7] = 'Marc DURAND'; // quelqu'un a pris la case à la main
  const r = script(t, 'appliquerOperations', [[opInscription(1)]]);
  assert.equal(r.resultats[0].ok, false);
  assert.match(r.resultats[0].raison, /modifiée entre-temps/);
  assert.equal(missions.objets()[4].benevole_1, 'Marc DURAND');
  assert.equal(t.b.ss.getSheetByName('journal').objets().length, 0); // rien de l'opération n'est écrit
  // Ligne déplacée à la main (autre mission à cette ligne) : refusée aussi.
  const r2 = script(t, 'appliquerOperations', [[{ ...opInscription(2), mutations: [{ ...opInscription(2).mutations[0], ligne: 7 }] }]]);
  assert.match(r2.resultats[0].raison, /planning a été modifié/);
  assert.equal(r2.derniere, 2);
});

essai('synchro : une modification à la main pousse l’instantané au site', () => {
  const t = nouveau('09:00');
  t.b.appeler('surModificationClasseur', [{ changeType: 'EDIT' }]);
  assert.equal(t.b.slack.length, 0); // pas d'adresse du site : rien n'est envoyé
  t.b.proprietes.URL_SYNCHRO_SITE = 'https://site.test/api/espace-parents/synchro';
  t.b.proprietes.CLE_SYNCHRO_SITE = 'cle-synchro';
  t.b.appeler('surModificationClasseur', [{ changeType: 'EDIT' }]);
  assert.equal(t.b.slack.length, 1);
  assert.equal(t.b.slack[0].url, 'https://site.test/api/espace-parents/synchro');
  assert.equal(t.b.slack[0].protocole, 1);
  assert.ok(t.b.slack[0].onglets.missions);
});

essai('gouvernance : chargerTout envoie les pôles, les cercles, les membres et les demandes de la personne', () => {
  const t = nouveau();
  const g = t.tout('lise').gouvernance;
  assert.deepEqual(g.map((p) => p.nom), ['Pédagogie & Vie de l’école', 'Opérations']);
  assert.equal(g[0].coordinateur, 'Claire BUREAU');
  assert.equal(g[1].coordinateur, '');
  const ev = g[0].cercles[0];
  assert.deepEqual([...ev.responsabilites], ['Organiser les fêtes', 'Gérer la logistique']);
  assert.deepEqual(ev.membres.map((m) => [m.nom, m.referent]), [['Thomas PETIT', true], ['Lise MAROT', false]]);
  assert.equal(ev.membre, true);
  assert.equal(ev.slack, 'https://slack.test/evenements');
  assert.equal(g[0].cercles[1].slack, ''); // pas en https:// : pas de lien
  assert.deepEqual(g[1].cercles[0].membres.map((m) => m.nom), ['l’équipe éducative']);
  assert.equal(t.tout('marc').gouvernance[1].cercles[0].demande, true);
  assert.equal(g[1].cercles[0].demande, false);
  // Sans les onglets : null, et le reste de la page s'affiche.
  for (const o of ['poles', 'cercles', 'cercle_membres', 'demandes_cercles']) t.b.ss.feuilles.splice(t.b.ss.feuilles.findIndex((x) => x.nom === o), 1);
  t.b.cache.clear();
  const r = t.tout('lise');
  assert.equal(r.gouvernance, null);
  assert.ok(r.missions.length);
});

essai('gouvernance : demanderCercle ajoute une ligne en attente et renvoie le courriel au coordinateur ; pas deux fois', () => {
  const t = nouveau();
  const { courriel } = t.b.appeler('demanderCercle', [t.b.jeton('marc'), '', 'Événements']);
  const demandes = t.b.ss.getSheetByName('demandes_cercles').objets();
  assert.equal(demandes.length, 2);
  assert.equal(demandes[1].cercle, 'evenements');
  assert.equal(demandes[1].parent, 'P002 Marc DURAND');
  assert.equal(demandes[1].statut, 'en_attente');
  // Le site envoie ce courriel (modèle Brevo) : Apps Script n'envoie rien.
  assert.deepEqual(courriel.a, { email: 'claire@test.fr', nom: 'Claire BUREAU' });
  assert.deepEqual(courriel.repondreA, { email: 'marc@test.fr', nom: 'Marc DURAND' });
  assert.equal(courriel.params.parent, 'Marc DURAND');
  assert.equal(courriel.params.cercle, 'Événements');
  assert.match(courriel.params.contact, /répondez simplement/);
  assert.equal(courriel.dev, false);
  assert.equal(t.tout('marc').gouvernance[0].cercles[0].demande, true);
  assert.throws(() => t.b.appeler('demanderCercle', [t.b.jeton('marc'), '', 'evenements']), /déjà envoyée/);
  assert.throws(() => t.b.appeler('demanderCercle', [t.b.jeton('lise'), '', 'evenements']), /déjà partie/);
  assert.throws(() => t.b.appeler('demanderCercle', [t.b.jeton('lise'), '', 'inconnu']), /n’existe plus/);
  // Pôle sans coordinateur : la demande est gardée, sans courriel.
  assert.deepEqual(t.b.appeler('demanderCercle', [t.b.jeton('lise'), '', 'finances']), { courriel: null });
  // Mode dev (clé CLE_SITE_DEV) : le courriel est marqué dev, le site ne l'envoie pas.
  assert.equal(dev(t, 'demanderCercle', [t.b.jeton('thomas'), '', 'temps_accueil']).courriel.dev, true);
});

essai('gouvernance : la coordination du pôle accepte ou refuse une demande dans la page', () => {
  const t = nouveau();
  const onglet = (nom) => t.b.ss.getSheetByName(nom);
  const repondre = (qui, cercle, id, accepter) => t.b.appeler('repondreDemandeCercle', [t.b.jeton(qui), '', cercle, id, accepter]);
  const aTraiter = (qui) => t.tout(qui).gouvernance.flatMap((p) => p.cercles).flatMap((c) => c.aTraiter.map((d) => `${c.code} ${d.id} ${d.nom}`));
  // Opérations n'a pas de coordinateur : seule Claire (admin) voit la demande de Marc. Thomas devient ensuite coordinateur.
  assert.deepEqual(aTraiter('claire'), ['finances P002 Marc DURAND']);
  assert.deepEqual(aTraiter('thomas'), []);
  assert.throws(() => repondre('thomas', 'finances', 'P002', true), /coordination du pôle/);
  onglet('poles').lignes[2][4] = 'P003';
  assert.deepEqual(aTraiter('thomas'), ['finances P002 Marc DURAND']);
  assert.deepEqual(aTraiter('lise'), []);
  assert.throws(() => repondre('marc', 'finances', 'P002', true), /coordination du pôle/); // pas sa propre demande
  t.b.appeler('demanderCercle', [t.b.jeton('marc'), '', 'temps_accueil']);
  assert.deepEqual(aTraiter('thomas'), ['finances P002 Marc DURAND']); // pas celles d'un autre pôle
  assert.throws(() => repondre('thomas', 'temps_accueil', 'P002', true), /coordination du pôle/);

  const finances = repondre('thomas', 'finances', 'P002', true)[1].cercles[0];
  assert.deepEqual(finances.membres.map((m) => m.nom), ['l’équipe éducative', 'Marc DURAND']);
  assert.equal(finances.aTraiter.length, 0);
  assert.deepEqual({ ...onglet('cercle_membres').objets().pop() }, { cercle: 'finances', parent: 'P002', role: 'membre' });
  assert.equal(onglet('demandes_cercles').objets().pop().statut, 'acceptee');
  assert.equal(onglet('demandes_cercles').objets().pop().par, 'P003 Thomas PETIT');
  assert.equal(t.tout('marc').gouvernance[1].cercles[0].membre, true);
  assert.throws(() => repondre('thomas', 'finances', 'P002', true), /déjà reçu une réponse/);

  // Refus : pas de membre en plus, et la personne peut redemander.
  const avant = onglet('cercle_membres').objets().length;
  repondre('claire', 'temps_accueil', 'P002', false);
  assert.equal(onglet('cercle_membres').objets().length, avant);
  assert.equal(t.tout('marc').gouvernance[0].cercles[1].demande, false);
  t.b.appeler('demanderCercle', [t.b.jeton('marc'), '', 'temps_accueil']);
  assert.equal(t.tout('marc').gouvernance[0].cercles[1].demande, true);

  // Un salarié (pas d'id dans parents) : inscrit par son nom, et reconnu comme membre.
  t.b.appeler('demanderCercle', [t.b.jeton('antoine'), '', 'finances']);
  repondre('thomas', 'finances', aTraiter('thomas')[0].split(' ')[1], true);
  assert.equal(t.tout('antoine').gouvernance[1].cercles[0].membre, true);
});

essai('gouvernance : verifierClasseur signale le pôle sans coordinateur et le lien Slack invalide', () => {
  const t = nouveau();
  const bilan = t.b.appeler('verifierClasseur', []);
  assert.match(bilan, /poles : Opérations n’a pas de coordinateur/);
  assert.match(bilan, /cercles : Temps d’accueil, le lien Slack « pas-un-lien »/);
  // « l’équipe éducative » : texte libre, affiché tel quel, pas une erreur.
  assert.doesNotMatch(bilan, /cercle_membres/);
  t.b.ss.getSheetByName('cercle_membres').lignes.push(['evenements', 'P099', 'membre']);
  t.b.cache.clear();
  assert.match(t.b.appeler('verifierClasseur', []), /cercle_membres : ligne 5, « P099 » n’est pas un parent actif/);
});

for (const [nom, f] of essais) {
  try { f(); ok++; console.log(`✓ ${nom}`); }
  catch (e) { console.log(`✗ ${nom}\n  ${e.stack.split('\n').slice(0, 3).join('\n  ')}`); process.exitCode = 1; }
}
console.log(`\n${ok}/${essais.length} essais réussis`);
