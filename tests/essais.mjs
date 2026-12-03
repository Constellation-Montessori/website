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

essai('connexion : un salarié se connecte, est encadrant, ne voit ni missions ni périscolaire', () => {
  const t = nouveau();
  const r = t.tout('antoine');
  assert.deepEqual({ ...r.personne }, { id: 'S001', nom: 'Antoine LEROY', benevole: false, parent: false, salarie: true, encadrant: true, admin: false });
  assert.deepEqual(r.missions, []);
  assert.equal(r.peri, null);
  assert.equal(r.pointage.creneau, 'soir');
});
essai('connexion : un salarié inactif ne reçoit pas de code par SMS', () => {
  const t = nouveau();
  t.b.appeler('demanderCodeConnexion', [TELEPHONES.ancien]);
  t.b.appeler('demanderCodeConnexion', [TELEPHONES.antoine]);
  assert.deepEqual(t.b.sms.map((m) => '+' + m.recipient), [TELEPHONES.antoine]);
});
/** Appel par le site (doPost), avec la clé de production ou de dev. Renvoie le résultat, ou lève l'erreur reçue. */
const site = (t, fonction, args, cle = CLE_BANC) => {
  const r = t.b.poster({ cle, fonction, args });
  if (!r.ok) throw new Error(r.erreur);
  return r.resultat;
};
const dev = (t, fonction, args) => site(t, fonction, args, CLE_BANC_DEV);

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
essai('doPost : seules les fonctions de la page sont appelables (pas l’éditeur, pas les privées)', () => {
  const t = nouveau();
  for (const fonction of ['deconnecterTout', 'viderCache', 'installerSite', 'recalculerSynthesePeri', 'signerJeton_', 'doPost', 'constructor', 'toString']) {
    assert.deepEqual(t.b.poster({ cle: CLE_BANC, fonction, args: [] }), { ok: false, erreur: 'Fonction inconnue.' });
  }
  assert.equal(t.b.proprietes.GENERATION_JETONS, undefined);
});
essai('doPost : les fonctions connectées vérifient le jeton (CONNEXION_REQUISE sinon)', () => {
  const t = nouveau();
  assert.throws(() => site(t, 'chargerTout', ['', '']), /CONNEXION_REQUISE/);
  assert.throws(() => site(t, 'getPeri', ['faux.jeton.x', '', '']), /CONNEXION_REQUISE/);
  const r = site(t, 'chargerTout', [t.b.jeton('marc'), '']);
  assert.equal(r.personne.id, 'P002');
  assert.ok(r.jeton && r.jeton.split('.').length === 3);
});
essai('installerSite : crée les deux clés une seule fois', () => {
  const t = nouveau();
  delete t.b.proprietes.CLE_SITE; delete t.b.proprietes.CLE_SITE_DEV;
  assert.match(t.b.appeler('installerSite', []), /Clés créées : CLE_SITE, CLE_SITE_DEV/);
  const { CLE_SITE, CLE_SITE_DEV } = t.b.proprietes;
  assert.ok(CLE_SITE.length >= 32 && CLE_SITE_DEV.length >= 32 && CLE_SITE !== CLE_SITE_DEV);
  assert.match(t.b.appeler('installerSite', []), /existaient déjà/);
  assert.equal(t.b.proprietes.CLE_SITE, CLE_SITE);
  assert.equal(t.b.poster({ cle: CLE_SITE, fonction: 'demanderCodeConnexion', args: [TELEPHONES.antoine] }).ok, true);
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
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:15' }), // 6 €
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E02', arrivee: '16:15', depart: '17:16' }), // 9 €
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E03', arrivee: '16:15' }),                  // départ non pointé
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E04', arrivee: '16:15', depart: '16:50' }), // hors inscription, 6 €
    s({ creneau: 'soir', type: 'adulte', personne_id: 'S001', arrivee: '16:05', depart: '18:20' }),
    s({ creneau: 'soir', type: 'adulte', personne_id: 'P001', arrivee: '16:15', depart: '17:45' }),
  ]);
  const syn = t.synthese();
  const ligne = (section, id) => syn.find((l) => l.section === section && l.personne_id === id);
  assert.deepEqual([ligne('enfant', 'E01').matins, ligne('enfant', 'E01').soirs_court, ligne('enfant', 'E01').montant_eur], ['1', '1', '9']);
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
essai('semaine : effectifs attendus pour salariés et admins, refusée aux bénévoles', () => {
  const t = nouveau('16:20');
  const sem = (qui, lundi = '') => t.b.appeler('getSemainePeri', [t.b.jeton(qui), '', lundi]);
  assert.throws(() => sem('lise'), /réservée aux salariés/);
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
  // Un admin aussi, et n'importe quelle semaine.
  assert.equal(sem('claire', '2026-12-09').lundi, '2026-12-07');
});
essai('Slack : résumé, liste de midi avec changements, rappel, oublis, semaine ; une fois par jour, retenté si panne', () => {
  const t = nouveau('07:00');
  const b = t.b;
  b.appeler('installerPointage', []);
  const passer = (quand) => { reglerHorloge(quand); b.appeler('surQuartDHeurePeri', []); };
  // Tout le texte d'un message : résumé de notification + textes des blocs.
  const contenu = (m) => [m.text, ...(m.blocks || []).flatMap((x) => [x.text && x.text.text, ...(x.fields || []).map((f) => f.text),
    ...(x.elements || []).map((e) => e.text)])].filter(Boolean).join('\n');
  const dernier = () => contenu(b.slack[b.slack.length - 1]);
  // Sans webhook : rien.
  passer(`${JOUR_ESSAI}T07:30`);
  assert.equal(b.slack.length, 0);
  b.proprietes.SLACK_WEBHOOK_PERI = 'https://hooks.slack.com/services/T/B/X';
  passer(`${JOUR_ESSAI}T07:15`);
  assert.equal(b.slack.length, 0); // trop tôt
  passer(`${JOUR_ESSAI}T07:30`);
  passer(`${JOUR_ESSAI}T07:45`);
  assert.equal(b.slack.length, 1); // une seule fois
  const resume = b.slack[0];
  assert.equal(resume.text, 'Périscolaire jeudi 3 décembre : matin 2 enfants, soir 4 enfants');
  // Un titre, puis un bloc par moment, séparés par des traits.
  assert.deepEqual(resume.blocks.map((x) => x.type), ['header', 'divider', 'section', 'divider', 'section', 'context']);
  assert.equal(resume.blocks[2].text.text, '*☀️ MATIN* · 8h15–8h45\n👧 *2 enfants*\n👤 Antoine L., Pauline R.');
  assert.equal(resume.blocks[4].text.text, '*🌙 SOIR* · 16h15–18h15\n👧 *4 enfants* · 2 jusqu’à 17h15, 2 de 17h15 à 18h15\n' +
    '👤 Antoine L., Lise M.\n✅ Encadrement suffisant');
  assert.equal(contenu(resume).split('Bob INCONNU').length, 2); // une seule fois
  assert.doesNotMatch(contenu(resume), /MAROT|€/); // pas de noms de famille, pas de montants
  // Un parent inscrit Inès au soir2 : la liste de midi le dit.
  reglerHorloge(`${JOUR_ESSAI}T10:00`);
  b.appeler('changerPresence', [b.jeton('lise'), '', ['E06'], JOUR_ESSAI, 'soir2', true]);
  b.slack.panne = true;
  passer(`${JOUR_ESSAI}T12:15`);
  assert.equal(b.slack.length, 2); // tenté, refusé par Slack…
  b.slack.panne = false;
  passer(`${JOUR_ESSAI}T12:30`);
  assert.equal(b.slack.length, 3); // …retenté au passage suivant
  assert.match(dernier(), /🌙 SOIR · liste définitive/);
  assert.match(dernier(), /👧 \*5 enfants\*/);
  assert.match(dernier(), /➕ Inscrit depuis ce matin : \*Inès M\.\*/);
  assert.match(dernier(), /• Jusqu’à 17h15 \(2\) : Léo M\., Noé P\./);
  assert.match(dernier(), /• De 17h15 à 18h15 \(3\) : Inès M\., Jules B\., Mia D\./);
  passer(`${JOUR_ESSAI}T16:00`);
  assert.match(dernier(), /🌙 CE SOIR\* · 16h15–18h15\n👧 \*5 enfants\* · 2 jusqu’à 17h15, 3 de 17h15 à 18h15\n👤 Antoine L\., Lise M\./);
  assert.match(dernier(), /<https:\/\/script\.google\.com\/[^|]+\|\*ouvrir le pointage\*>/);
  reglerHorloge(`${JOUR_ESSAI}T17:00`);
  t.saisir('antoine', '', [
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '17:10' }),
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E03', arrivee: '16:15' }),
    s({ creneau: 'soir', type: 'enfant', personne_id: 'E04', arrivee: '16:15', depart: '17:00' }),
  ]);
  passer(`${JOUR_ESSAI}T19:00`);
  const oublis = dernier();
  assert.match(oublis, /Pointage du jeudi 3 décembre : 4 points à vérifier/);
  assert.match(oublis, /✏️ POINTAGE DU JOUR\*  _jeudi 3 décembre_/);
  assert.match(oublis, /• Matin · rien n’a été pointé \(2 enfants inscrits\)/);
  assert.match(oublis, /• Soir · départ non pointé : Noé P\./);
  assert.match(oublis, /• Soir · venu sans inscription : Zoé D\./);
  assert.match(oublis, /• Soir · inscrits mais pas pointés \(absents \?\) : Inès M\., Jules B\., Mia D\./);
  assert.match(oublis, /jusqu’à minuit/);
  // Le vendredi : aperçu de la semaine suivante (le jeudi, non).
  assert.ok(!b.slack.some((m) => /Semaine prochaine/.test(contenu(m))));
  // Lundi suivant : Léo inscrit au soir, personne au planning ce soir-là → alerte.
  reglerHorloge('2026-12-04T13:00');
  b.appeler('changerPresence', [b.jeton('lise'), '', ['E01'], '2026-12-07', 'soir1', true]);
  passer('2026-12-04T14:00');
  const semaine = b.slack[b.slack.length - 1];
  assert.match(semaine.blocks[0].text.text, /Semaine prochaine · lun\. 7 déc\. – ven\. 11 déc\./);
  assert.match(semaine.blocks[2].text.text, /^\*👧 ENFANTS INSCRITS\*\n```\n/);
  assert.match(semaine.blocks[2].text.text, /\nlun\. 7 +0 +1   ⚠\n/);
  assert.equal(semaine.blocks[2].text.text.split('\n').length, 8); // titre + ``` + en-tête + 4 jours + ```
  assert.match(semaine.blocks[4].text.text, /👤 ENCADREMENT\*\n⚠️ \*Lun\. 7 déc\., soir 16h15–17h15\* : personne au planning, il en faut 2/);

  // Une case vide dans parametres coupe le message.
  const n = b.slack.length;
  const feuille = b.ss.getSheetByName('parametres');
  const i = feuille.lignes.findIndex((l) => l[0] === 'slack_rappel_soir');
  feuille.lignes[i][1] = '';
  b.cache.clear();
  passer('2026-12-04T16:00');
  assert.equal(b.slack.length, n);
  // Essai depuis l'éditeur : chaque message est marqué « Essai ».
  b.slack.length = 0;
  b.appeler('essayerSlack', []);
  assert.match(b.slack[0].text, /Essai de l’Espace parents/);
  assert.ok(b.slack.slice(1).every((m) => m.blocks[0].type === 'context' && /Essai ·/.test(m.blocks[0].elements[0].text)));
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
  assert.deepEqual(sal.lignes[0], ['id', 'prenom', 'nom', 'email', 'actif', 'telephone']);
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
  b.appeler('viderCache', []);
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

for (const [nom, f] of essais) {
  try { f(); ok++; console.log(`✓ ${nom}`); }
  catch (e) { console.log(`✗ ${nom}\n  ${e.stack.split('\n').slice(0, 3).join('\n  ')}`); process.exitCode = 1; }
}
console.log(`\n${ok}/${essais.length} essais réussis`);
