// Modèle hybride (src/lib/espace-parents/hybride.ts, moteur.ts, magasin.ts) face au banc d'Apps Script
// (apps-script/tests/banc.mjs) : l'instantané vient du vrai exporterEtat, les écritures sont recopiées par le vrai
// appliquerOperations, et le moteur du site fait tourner le même code compilé (apps-script/dist).
import { beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { creerCopie, envoyerFile, installerInstantane, tirerInstantane, traiterHybride, empreinte, type DependancesHybride } from '../src/lib/espace-parents/hybride';
import { MagasinMemoire } from '../src/lib/espace-parents/magasin';
import { creerMoteur, type EtatSynchro } from '../src/lib/espace-parents/moteur';
import { traiterEspaceParents } from '../src/lib/espace-parents/relais';

const RACINE = path.resolve(import.meta.dir, '..');
const DIST = path.join(RACINE, 'apps-script', 'dist');

// Compile l'appli Apps Script (le moteur et le banc lisent apps-script/dist).
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const compilation = Bun.spawnSync([process.execPath, tsc, '-p', path.join(RACINE, 'apps-script')]);
if (compilation.exitCode !== 0) throw new Error(`Compilation d'apps-script impossible :\n${compilation.stdout}`);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const banc: any = await import('../apps-script/tests/banc.mjs');
const sources = fs.readdirSync(DIST).filter((f) => f.endsWith('.js')).sort()
  .map((nom) => ({ nom, code: fs.readFileSync(path.join(DIST, nom), 'utf8') }));

type Corps = { ok: true; resultat: unknown } | { ok: false; erreur: string };

/** Un banc Apps Script tout neuf, le magasin du site rempli par son instantané, et les dépendances du modèle hybride. */
const preparer = async (heure = '09:00') => {
  banc.reglerHorloge(`${banc.JOUR_ESSAI}T${heure}`);
  const b = banc.creerServeur();
  const jetons = { lise: b.jeton('lise'), claire: b.jeton('claire'), thomas: b.jeton('thomas'), antoine: b.jeton('antoine') };
  const appelsScript: string[] = [];
  let panne = false;
  const travaux: Promise<unknown>[] = [];
  const journaux: string[] = [];
  const magasin = new MagasinMemoire();
  const deps: DependancesHybride = {
    magasin,
    moteur: creerMoteur(sources, banc.maintenant),
    secretJeton: b.proprietes.SECRET_JETON,
    appeler: async (fonction, args) => {
      appelsScript.push(fonction);
      if (panne) return null;
      return b.poster({ cle: banc.CLE_BANC, fonction, args }) as Corps;
    },
    attendre: (t) => { travaux.push(t); },
    journal: (e) => { journaux.push(e.etape); },
  };
  expect(await tirerInstantane(deps)).toBe(true);
  const finir = async () => { while (travaux.length) await travaux.shift(); };
  const site = async (fonction: string, args: unknown[]) => traiterHybride(deps, fonction, args);
  return { b, deps, magasin, jetons, appelsScript, journaux, finir, site, panne: (p: boolean) => { panne = p; } };
};

/** Sans le jeton (renouvelé : sa date d'expiration change à chaque appel). */
const sansJeton = (r: Corps | null) => {
  if (!r || !r.ok) return r;
  const { jeton, ...reste } = r.resultat as Record<string, unknown>;
  expect(typeof jeton).toBe('string');
  return reste;
};

beforeAll(() => { banc.reglerHorloge(`${banc.JOUR_ESSAI}T09:00`); });

describe('lectures depuis la copie', () => {
  test('chargerTout, getPeri, getPointage et getSemainePeri donnent la même chose qu’Apps Script, sans l’appeler', async () => {
    const t = await preparer('16:20');
    const appelsAvant = t.appelsScript.length;
    for (const [qui, fonction, args] of [
      ['lise', 'chargerTout', ['']],
      ['claire', 'chargerTout', ['']],
      ['antoine', 'chargerTout', ['']],
      ['lise', 'getPeri', ['', '2026-12-07']],
      ['lise', 'getPointage', ['', '', '']],
      ['claire', 'getSemainePeri', ['', '2026-11-30']],
    ] as const) {
      const jeton = t.jetons[qui];
      const attendu = t.b.site(fonction, [jeton, ...args]) as Corps; // le même code, sur le vrai classeur
      const obtenu = await t.site(fonction, [jeton, ...args]);
      expect(attendu.ok).toBe(true);
      expect(fonction === 'chargerTout' ? sansJeton(obtenu) : obtenu).toEqual(fonction === 'chargerTout' ? sansJeton(attendu) : attendu);
    }
    expect(t.appelsScript.length).toBe(appelsAvant);
  });

  test('un jeton d’une ancienne génération est refusé (deconnecterTout)', async () => {
    const t = await preparer();
    t.b.appeler('deconnecterTout', []);
    await tirerInstantane(t.deps);
    expect(await t.site('chargerTout', [t.jetons.lise, ''])).toEqual({ ok: false, erreur: 'CONNEXION_REQUISE' });
  });

  test('une semaine plus ancienne que la copie est refusée (la page ne la propose pas)', async () => {
    const t = await preparer();
    expect(await t.site('getSemainePeri', [t.jetons.claire, '', '2026-11-02'])).toEqual({ ok: false, erreur: expect.stringContaining('ne sont plus affichés') });
  });

  test('sans copie : elle est demandée à Apps Script tout de suite, puis la réponse vient d’elle', async () => {
    const t = await preparer();
    t.magasin.etat = null;
    const avant = t.appelsScript.length;
    expect((await t.site('chargerTout', [t.jetons.lise, '']))!.ok).toBe(true);
    expect(t.appelsScript.slice(avant)).toEqual(['exporterEtat']);
    expect(t.magasin.etat).not.toBeNull();
  });

  test('sans copie, plusieurs appels en même temps : un seul instantané, tous ont leur réponse', async () => {
    const t = await preparer();
    t.magasin.etat = null;
    const avant = t.appelsScript.length;
    const reponses = await Promise.all(['lise', 'claire', 'thomas'].map((qui) => t.site('chargerTout', [t.jetons[qui as 'lise'], ''])));
    expect(reponses.map((r) => r.ok)).toEqual([true, true, true]);
    expect(t.appelsScript.slice(avant)).toEqual(['exporterEtat']);
  });

  test('sans copie et Apps Script injoignable : « momentanément indisponible » tout de suite, et c’est signalé', async () => {
    const t = await preparer();
    t.magasin.etat = null;
    t.panne(true);
    const avant = t.appelsScript.length;
    const debut = Date.now();
    const indisponible = { ok: false, erreur: expect.stringContaining('momentanément indisponible') };
    expect(await t.site('chargerTout', [t.jetons.lise, ''])).toEqual(indisponible);
    // Pendant la pause, Apps Script n'est pas rappelé à chaque appel, et personne n'attend.
    expect(await t.site('chargerTout', [t.jetons.claire, ''])).toEqual(indisponible);
    expect(t.appelsScript.slice(avant)).toEqual(['exporterEtat']);
    expect(Date.now() - debut).toBeLessThan(2000);
    expect(t.journaux).toContain('hybride-sans-copie');
  });
});

describe('écritures', () => {
  test('changerPresence répond tout de suite, puis la ligne arrive dans le classeur', async () => {
    const t = await preparer();
    const lignesAvant = t.b.ss.getSheetByName('peri_inscriptions').objets().length;
    t.panne(true); // pour voir la file avant la recopie
    expect(await t.site('changerPresence', [t.jetons.lise, '', 'E01', '2026-12-07', 'matin', true])).toEqual({ ok: true, resultat: true });
    // Déjà visible depuis la copie, avant toute recopie.
    const vue = await t.site('getPeri', [t.jetons.lise, '', '2026-12-07']) as { ok: true; resultat: { jours: { date: string; presences: Record<string, Record<string, boolean>> }[] } };
    expect(vue.resultat.jours.find((j) => j.date === '2026-12-07')!.presences.E01.matin).toBe(true);
    await t.finir();
    expect(t.magasin.file.length).toBe(1);
    t.panne(false);
    await envoyerFile(t.deps);
    expect(t.magasin.file.length).toBe(0);
    const lignes = t.b.ss.getSheetByName('peri_inscriptions').objets();
    expect(lignes.length).toBe(lignesAvant + 1);
    expect(lignes.at(-1)).toMatchObject({ date: '2026-12-07', creneau: 'matin', enfant_id: 'E01', statut: 'present', par: 'P001 Lise MAROT' });
    // Le classeur dit la même chose que la copie.
    expect(t.b.appeler('getPeri', [t.jetons.lise, '', '2026-12-07'])).toEqual(vue.resultat);
  });

  test('les règles d’Apps Script s’appliquent : après midi, le jour même est refusé, rien n’est écrit', async () => {
    const t = await preparer('12:30');
    const r = await t.site('changerPresence', [t.jetons.lise, '', 'E01', banc.JOUR_ESSAI, 'soir2', true]);
    expect(r).toEqual({ ok: false, erreur: expect.stringContaining('midi') });
    expect(t.magasin.file.length).toBe(0);
  });

  test('inscription à une mission : la case et le journal arrivent dans le classeur', async () => {
    const t = await preparer();
    const tout = await t.site('chargerTout', [t.jetons.claire, '']) as { ok: true; resultat: { missions: { cle: string; intitule: string }[] } };
    const menage = tout.resultat.missions.find((m) => m.intitule === 'Ménage de la classe')!;
    const r = await t.site('inscrire', [t.jetons.claire, '', menage.cle]) as { ok: true; resultat: { cle: string; inscrits: string[] }[] };
    expect(r.ok).toBe(true);
    expect(r.resultat.find((m) => m.cle === menage.cle)!.inscrits).toEqual(['Claire BUREAU']);
    await t.finir();
    expect(t.b.ss.getSheetByName('missions').objets()[4].benevole_1).toBe('Claire BUREAU');
    expect(t.b.ss.getSheetByName('journal').objets()).toEqual([expect.objectContaining({ action: 'inscription', parent: 'Claire BUREAU' })]);
  });

  test('commentaire sur son inscription : visible tout de suite, puis écrit dans la case du classeur', async () => {
    const t = await preparer();
    const tout = await t.site('chargerTout', [t.jetons.claire, '']) as { ok: true; resultat: { missions: { cle: string; intitule: string }[] } };
    const { cle } = tout.resultat.missions.find((m) => m.intitule === 'Ménage de la classe')!;
    await t.site('inscrire', [t.jetons.claire, '', cle]);
    const r = await t.site('commenterInscription', [t.jetons.claire, '', 'J’arrive vers 14h', cle]) as { ok: true; resultat: { inscrits: string[] }[] };
    expect(r.resultat[0].inscrits).toEqual(['Claire BUREAU (J’arrive vers 14h)']);
    await t.finir();
    expect(t.b.ss.getSheetByName('missions').objets()[4].benevole_1).toBe('Claire BUREAU (J’arrive vers 14h)');
  });

  test('deux inscriptions en même temps sur la même mission prennent deux cases différentes', async () => {
    const t = await preparer();
    const tout = await t.site('chargerTout', [t.jetons.claire, '']) as { ok: true; resultat: { missions: { cle: string; intitule: string }[] } };
    const cle = tout.resultat.missions.find((m) => m.intitule === 'Ménage de la classe')!.cle;
    const [a, b] = await Promise.all([t.site('inscrire', [t.jetons.claire, '', cle]), t.site('inscrire', [t.jetons.lise, '', cle])]);
    expect(a!.ok && b!.ok).toBe(true);
    await t.finir();
    const m = t.b.ss.getSheetByName('missions').objets()[4];
    expect([m.benevole_1, m.benevole_2].sort()).toEqual(['Claire BUREAU', 'Lise MAROT']);
  });

  test('Apps Script injoignable : les écritures attendent dans la file, puis partent dans l’ordre', async () => {
    const t = await preparer();
    t.panne(true);
    await t.site('changerPresence', [t.jetons.lise, '', 'E01', '2026-12-07', 'matin', true]);
    await t.site('changerPresence', [t.jetons.lise, '', 'E01', '2026-12-07', 'matin', false]);
    await t.finir();
    expect(t.magasin.file.map((o) => o.seq)).toEqual([1, 2]);
    t.panne(false);
    await t.site('chargerTout', [t.jetons.lise, '']); // le premier passage relance l'envoi
    await t.finir();
    expect(t.magasin.file).toEqual([]);
    const lignes = t.b.ss.getSheetByName('peri_inscriptions').objets().filter((l: { date: string }) => l.date === '2026-12-07');
    expect(lignes.map((l: { statut: string }) => l.statut)).toEqual(['present', 'absent']);
  });

  test('case prise à la main entre-temps : Apps Script refuse, la personne est prévenue et la copie suit le classeur', async () => {
    const t = await preparer();
    const tout = await t.site('chargerTout', [t.jetons.claire, '']) as { ok: true; resultat: { missions: { cle: string; intitule: string }[] } };
    const cle = tout.resultat.missions.find((m) => m.intitule === 'Ménage de la classe')!.cle;
    t.panne(true);
    await t.site('inscrire', [t.jetons.claire, '', cle]);
    await t.finir();
    t.b.ss.getSheetByName('missions').lignes[5][7] = 'Marc DURAND'; // à la main, avant la recopie
    t.panne(false);
    await envoyerFile(t.deps);
    expect(t.b.ss.getSheetByName('missions').objets()[4].benevole_1).toBe('Marc DURAND');
    const apres = await t.site('chargerTout', [t.jetons.claire, '']) as { ok: true; resultat: { messages?: string[]; missions: { intitule: string; inscrits: string[] }[] } };
    expect(apres.resultat.messages).toEqual([expect.stringContaining('votre inscription à « Ménage de la classe »')]);
    expect(apres.resultat.missions.find((m) => m.intitule === 'Ménage de la classe')!.inscrits).toEqual(['Marc DURAND']);
    // Le message n'est montré qu'une fois.
    const encore = await t.site('chargerTout', [t.jetons.claire, '']) as { ok: true; resultat: { messages?: string[] } };
    expect(encore.resultat.messages).toBeUndefined();
  });

  test('un instantané arrivé avant la recopie garde les écritures en attente', async () => {
    const t = await preparer();
    t.panne(true);
    await t.site('changerPresence', [t.jetons.lise, '', 'E01', '2026-12-07', 'matin', true]);
    await t.finir();
    // Modification à la main ailleurs : Apps Script pousse un instantané sans cette écriture.
    t.b.ss.getSheetByName('fermetures').lignes.push(['2026-12-10', '2026-12-10', 'Grève']);
    const instantane = t.b.poster({ cle: banc.CLE_BANC, fonction: 'exporterEtat', args: [] }).resultat as EtatSynchro;
    expect(await installerInstantane(t.deps, instantane)).toBe(true);
    const vue = await t.site('getPeri', [t.jetons.lise, '', '2026-12-07']) as { ok: true; resultat: { jours: { date: string; fermeture: string; presences: Record<string, Record<string, boolean>> }[] } };
    expect(vue.resultat.jours.find((j) => j.date === '2026-12-07')!.presences.E01.matin).toBe(true);
    expect(vue.resultat.jours.find((j) => j.date === '2026-12-10')!.fermeture).toBe('Grève');
    // Un instantané plus ancien que celui en place est ignoré.
    expect(await installerInstantane(t.deps, { ...instantane, genere: '2000-01-01T00:00:00.000Z' })).toBe(false);
  });

  test('un instantané exporté juste avant la recopie (arrivé après) n’efface pas l’écriture de la copie', async () => {
    const t = await preparer();
    const tout = await t.site('chargerTout', [t.jetons.claire, '']) as { ok: true; resultat: { missions: { cle: string; intitule: string }[] } };
    const cle = tout.resultat.missions.find((m) => m.intitule === 'Ménage de la classe')!.cle;
    t.panne(true);
    await t.site('inscrire', [t.jetons.claire, '', cle]);
    await t.finir();
    // Apps Script exporte (sans l'inscription), puis la recopie passe avant que l'instantané n'arrive au site.
    const enRoute = t.b.poster({ cle: banc.CLE_BANC, fonction: 'exporterEtat', args: [] }).resultat as EtatSynchro;
    t.panne(false);
    await envoyerFile(t.deps);
    expect(t.magasin.file).toEqual([]);
    expect(t.magasin.faites.map((o) => o.seq)).toEqual([1]);
    expect(await installerInstantane(t.deps, enRoute)).toBe(true);
    const vue = await t.site('chargerTout', [t.jetons.lise, '']) as { ok: true; resultat: { missions: { cle: string; inscrits: string[] }[] } };
    expect(vue.resultat.missions.find((m) => m.cle === cle)!.inscrits).toEqual(['Claire BUREAU']);
    // Un instantané qui la contient fait oublier l'opération.
    expect(await tirerInstantane(t.deps)).toBe(true);
    expect(t.magasin.faites).toEqual([]);
    const encore = await t.site('chargerTout', [t.jetons.lise, '']) as { ok: true; resultat: { missions: { cle: string; inscrits: string[] }[] } };
    expect(encore.resultat.missions.find((m) => m.cle === cle)!.inscrits).toEqual(['Claire BUREAU']);
  });

  test('une opération refusée n’est pas gardée pour être rejouée', async () => {
    const t = await preparer();
    const tout = await t.site('chargerTout', [t.jetons.claire, '']) as { ok: true; resultat: { missions: { cle: string; intitule: string }[] } };
    const cle = tout.resultat.missions.find((m) => m.intitule === 'Ménage de la classe')!.cle;
    t.panne(true);
    await t.site('inscrire', [t.jetons.claire, '', cle]);
    await t.finir();
    t.b.ss.getSheetByName('missions').lignes[5][7] = 'Marc DURAND';
    t.panne(false);
    await envoyerFile(t.deps);
    expect(t.magasin.faites).toEqual([]);
  });

  test('pointage : enregistré depuis la copie puis recopié, la vue suit', async () => {
    const t = await preparer('16:40');
    const saisie = { cle: 'x1', saisi_le: banc.maintenant(), date: banc.JOUR_ESSAI, creneau: 'soir', type: 'enfant', personne_id: 'E01', arrivee: '16:15', depart: '', statut: 'present' };
    const r = await t.site('enregistrerPointages', [t.jetons.lise, '', [saisie]]) as { ok: true; resultat: { enregistrees: number } };
    expect(r.resultat.enregistrees).toBe(1);
    await t.finir();
    expect(t.b.ss.getSheetByName('peri_pointages').objets().at(-1)).toMatchObject({ personne_id: 'E01', statut: 'present' });
    const copie = await t.site('getPointage', [t.jetons.lise, '', '', '']);
    expect(copie).toEqual(t.b.site('getPointage', [t.jetons.lise, '', '', '']));
  });
});

describe('connexion par SMS depuis la copie', () => {
  const avec = (t: Awaited<ReturnType<typeof preparer>>, extra: Partial<DependancesHybride>) => ({ ...t.deps, ...extra });

  test('mode dev (clé CLE_SITE_DEV reconnue par son empreinte) : aucun SMS, 000000 connecte', async () => {
    const t = await preparer();
    const deps = avec(t, { cleSite: banc.CLE_BANC_DEV, fetch: async () => { throw new Error('aucun SMS en dev'); } });
    expect(await traiterHybride(deps, 'demanderCodeConnexion', ['06 00 00 00 01'])).toEqual({ ok: true, resultat: true });
    const r = await traiterHybride(deps, 'validerCodeConnexion', ['0600000001', '000000']) as { ok: true; resultat: { jeton: string } };
    expect(t.deps.moteur.telephoneDuJeton(t.magasin.etat!, r.resultat.jeton, { secretJeton: t.deps.secretJeton })).toBe('+33600000001');
    expect(t.appelsScript).toEqual(['exporterEtat']);
  });

  test('production : le SMS part par Brevo, le code connecte une seule fois, 5 essais au plus', async () => {
    const t = await preparer();
    const sms: { url: string; corps: { recipient: string; content: string; sender: string }; cle: string }[] = [];
    const deps = avec(t, {
      cleSite: banc.CLE_BANC, cleBrevo: 'cle-brevo',
      fetch: async (url, init) => {
        sms.push({ url, corps: JSON.parse(String(init.body)), cle: (init.headers as Record<string, string>)['api-key'] });
        return new Response('{}', { status: 201 });
      },
    });
    expect(await traiterHybride(deps, 'demanderCodeConnexion', ['0600000001'])).toEqual({ ok: true, resultat: true });
    await t.finir(); // le SMS part en arrière-plan (attendre)
    expect(sms).toHaveLength(1);
    expect(sms[0]).toMatchObject({ url: 'https://api.brevo.com/v3/transactionalSMS/sms', cle: 'cle-brevo', corps: { recipient: '33600000001', sender: 'Petons' } });
    const code = sms[0].corps.content.match(/code Espace parents : (\d{6})/)![1];
    expect(await traiterHybride(deps, 'validerCodeConnexion', ['0600000001', '000000'])).toEqual({ ok: false, erreur: expect.stringContaining('pas le bon') });
    const r = await traiterHybride(deps, 'validerCodeConnexion', ['0600000001', code]) as { ok: true; resultat: { jeton: string } };
    expect(r.ok).toBe(true);
    expect(await traiterHybride(deps, 'validerCodeConnexion', ['0600000001', code])).toEqual({ ok: false, erreur: expect.stringContaining('pas le bon') });
    // Numéro inconnu : même réponse, aucun SMS.
    expect(await traiterHybride(deps, 'demanderCodeConnexion', ['0611111111'])).toEqual({ ok: true, resultat: true });
    await t.finir();
    expect(sms).toHaveLength(1);
    // 5 essais faux : il faut redemander un code.
    await traiterHybride(deps, 'demanderCodeConnexion', ['0600000001']);
    for (let i = 0; i < 4; i++) await traiterHybride(deps, 'validerCodeConnexion', ['0600000001', '999999']);
    expect(await traiterHybride(deps, 'validerCodeConnexion', ['0600000001', '999999'])).toEqual({ ok: false, erreur: expect.stringContaining('Trop d’essais') });
    // 3 envois par heure.
    await traiterHybride(deps, 'demanderCodeConnexion', ['0600000001']);
    expect(await traiterHybride(deps, 'demanderCodeConnexion', ['0600000001'])).toEqual({ ok: false, erreur: expect.stringContaining('Trop de codes') });
    expect(t.appelsScript).toEqual(['exporterEtat']);
  });

  test('Brevo refuse : le code est retiré ; sans clé Brevo, la connexion est indisponible et c’est signalé', async () => {
    const t = await preparer();
    let contenu = '';
    const deps = avec(t, { cleSite: banc.CLE_BANC, cleBrevo: 'cle', fetch: async (_u, init) => { contenu = String(init.body); return new Response('non', { status: 400 }); } });
    expect(await traiterHybride(deps, 'demanderCodeConnexion', ['0600000001'])).toEqual({ ok: true, resultat: true });
    await t.finir();
    expect(t.journaux).toContain('sms-refuse');
    const code = JSON.parse(contenu).content.match(/: (\d{6})/)[1];
    expect(await traiterHybride(deps, 'validerCodeConnexion', ['0600000001', code])).toEqual({ ok: false, erreur: expect.stringContaining('pas le bon') });
    expect(await traiterHybride(avec(t, { cleSite: banc.CLE_BANC, cleBrevo: undefined, fetch: fetch }), 'demanderCodeConnexion', ['0600000001']))
      .toEqual({ ok: false, erreur: expect.stringContaining('momentanément indisponible') });
    expect(t.journaux).toContain('hybride-cle-brevo-manquante');
  });
});

describe('garde-fous', () => {
  test('secret des jetons différent de celui d’Apps Script : la copie ne sert pas, et c’est signalé', async () => {
    const t = await preparer();
    const deps = { ...t.deps, secretJeton: 'un-autre-secret' };
    const indisponible = { ok: false, erreur: expect.stringContaining('momentanément indisponible') };
    expect(await traiterHybride(deps, 'chargerTout', [t.jetons.lise, ''])).toEqual(indisponible);
    expect(await traiterHybride(deps, 'changerPresence', [t.jetons.lise, '', 'E01', '2026-12-07', 'matin', true])).toEqual(indisponible);
    expect(t.journaux).toContain('hybride-secret-jeton-different');
    // En mode dev, permis : il faut seulement se reconnecter.
    const dev = { ...deps, cleSite: banc.CLE_BANC_DEV };
    expect(await traiterHybride(dev, 'chargerTout', [t.jetons.lise, ''])).toEqual({ ok: false, erreur: 'CONNEXION_REQUISE' });
  });

  test('code embarqué différent de celui d’Apps Script : la copie sert, mais c’est signalé', async () => {
    const t = await preparer();
    const autre = [...sources.filter((s) => s.nom !== 'Version.js'), { nom: 'Version.js', code: "var VERSION_CODE = 'aaaa';" }];
    const deps = { ...t.deps, moteur: creerMoteur(autre, banc.maintenant) };
    expect(deps.moteur.versionCode).toBe('aaaa');
    t.magasin.etat!.meta.versionCode = 'bbbb';
    expect((await traiterHybride(deps, 'chargerTout', [t.jetons.lise, '']))!.ok).toBe(true);
    expect(t.journaux).toContain('hybride-version-differente');
  });

  test('file bloquée depuis plus de 30 minutes : les écritures sont refusées, les lectures continuent', async () => {
    const t = await preparer();
    t.panne(true);
    await t.site('changerPresence', [t.jetons.lise, '', 'E01', '2026-12-07', 'matin', true]);
    await t.finir();
    t.magasin.file[0].faitLe = new Date(Date.now() - 31 * 60_000).toISOString();
    const r = await t.site('changerPresence', [t.jetons.lise, '', 'E01', '2026-12-08', 'matin', true]);
    expect(r).toEqual({ ok: false, erreur: expect.stringContaining('momentanément indisponibles') });
    expect(t.magasin.file).toHaveLength(1);
    expect(t.journaux).toContain('hybride-file-bloquee');
    expect((await t.site('chargerTout', [t.jetons.lise, '']))!.ok).toBe(true);
    // Apps Script revient : la file part au passage suivant, les écritures reprennent.
    t.panne(false);
    await t.finir();
    await envoyerFile(t.deps);
    expect((await t.site('changerPresence', [t.jetons.lise, '', 'E01', '2026-12-08', 'matin', true]))!.ok).toBe(true);
  });

  test('instantané : un seul à la fois, et une pause après un échec (sauf tâche planifiée)', async () => {
    const t = await preparer();
    const avant = t.appelsScript.length;
    expect((await Promise.all([tirerInstantane(t.deps), tirerInstantane(t.deps)])).sort()).toEqual([false, true]);
    expect(t.appelsScript.length).toBe(avant + 1);
    t.panne(true);
    expect(await tirerInstantane(t.deps)).toBe(false);
    t.panne(false);
    expect(await tirerInstantane(t.deps)).toBe(false); // en pause : Apps Script n'est pas rappelé
    expect(t.appelsScript.length).toBe(avant + 2);
    expect(await tirerInstantane(t.deps, { forcer: true })).toBe(true);
    expect(await tirerInstantane(t.deps)).toBe(true); // pause levée par le succès
  });
});

describe('relais', () => {
  test('chargerTout passe par la copie : en-tête Server-Timing « hybride », cookie renouvelé, aucun appel à Google', async () => {
    const t = await preparer();
    let appelsGoogle = 0;
    const reponse = await traiterEspaceParents(
      new Request('https://www.ecolemontessorinantes.com/api/espace-parents', {
        method: 'POST',
        headers: { origin: 'https://www.ecolemontessorinantes.com', cookie: `petons_jeton=${t.jetons.lise}` },
        body: JSON.stringify({ fonction: 'chargerTout', args: [''] }),
      }),
      {
        urlScript: 'https://script.google.com/macros/s/TEST/exec', cle: banc.CLE_BANC,
        fetch: async () => { appelsGoogle++; return Response.json({ ok: false, erreur: 'non' }); },
        journal: () => undefined, liens: [],
        copie: creerCopie({ ...t.deps, attendre: () => undefined }),
      },
    );
    expect(appelsGoogle).toBe(0);
    expect(reponse.headers.get('server-timing')).toMatch(/^hybride;dur=\d+$/);
    expect(reponse.headers.get('set-cookie')).toContain('petons_jeton=ey');
    const corps = await reponse.json() as { ok: boolean; resultat: { personne: { nom: string }; jeton?: string } };
    expect(corps.resultat.personne.nom).toBe('Lise MAROT');
    expect(corps.resultat.jeton).toBeUndefined();
  });

  test('demanderCercle se fait sur la copie, le relais envoie le courriel (Brevo), puis la demande part au classeur', async () => {
    const t = await preparer();
    const fonctions: string[] = [];
    const brevo: { url: string; corps: Record<string, unknown> }[] = [];
    const travaux: Promise<unknown>[] = [];
    let reponseBrevo = 201;
    const relayer = (fonction: string, args: unknown[], qui: keyof typeof t.jetons = 'thomas', modele = 7) => traiterEspaceParents(
      new Request('https://www.ecolemontessorinantes.com/api/espace-parents', {
        method: 'POST',
        headers: { origin: 'https://www.ecolemontessorinantes.com', cookie: `petons_jeton=${t.jetons[qui]}` },
        body: JSON.stringify({ fonction, args }),
      }),
      {
        urlScript: 'https://script.google.com/macros/s/TEST/exec', cle: banc.CLE_BANC,
        fetch: async (url, options) => {
          const corps = JSON.parse(String(options?.body));
          if (url.startsWith('https://api.brevo.com/')) {
            brevo.push({ url, corps });
            return new Response('{}', { status: reponseBrevo });
          }
          fonctions.push(corps.fonction);
          return Response.json(t.b.poster(corps));
        },
        journal: () => undefined, liens: [],
        courriels: { cleApi: 'cle-brevo', demandeCercle: modele },
        copie: creerCopie({ ...t.deps, attendre: (p) => { travaux.push(p); } }),
      },
    );
    const reponse = await relayer('demanderCercle', ['', 'temps_accueil']);
    expect(reponse.headers.get('server-timing')).toMatch(/^hybride;/);
    expect(await reponse.json()).toEqual({ ok: true, resultat: { courriel: true } });
    expect(brevo).toHaveLength(1);
    expect(brevo[0].url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(brevo[0].corps).toMatchObject({
      templateId: 7,
      to: [{ email: 'claire@test.fr', name: 'Claire BUREAU' }],
      params: { parent: 'Thomas PETIT', cercle: 'Temps d’accueil' },
      replyTo: { email: 'thomas@test.fr', name: 'Thomas PETIT' },
    });
    // La demande est recopiée dans le classeur par appliquerOperations, sans appel direct à demanderCercle.
    await Promise.all(travaux);
    expect(fonctions).toEqual([]); // le relais n'a pas appelé Apps Script
    expect(t.appelsScript.slice(1)).toEqual(['appliquerOperations']); // après l'instantané de départ
    const demandes = t.b.ss.getSheetByName('demandes_cercles').objets() as { cercle: string; statut: string }[];
    expect(demandes.at(-1)).toMatchObject({ cercle: 'temps_accueil', statut: 'en_attente' });
    // La copie connaît la demande : chargerTout montre « Demande envoyée ».
    const tout = await (await relayer('chargerTout', [''])).json() as { resultat: { gouvernance: { cercles: { code: string; demande: boolean }[] }[] } };
    expect(tout.resultat.gouvernance[0].cercles.find((c) => c.code === 'temps_accueil')?.demande).toBe(true);
    // Brevo refuse : la demande est gardée, la page invite à prévenir le pôle.
    reponseBrevo = 400;
    expect(await (await relayer('demanderCercle', ['', 'temps_accueil'], 'claire')).json()).toEqual({ ok: true, resultat: { courriel: false } });
    // Modèle pas encore créé (0) : rien n'est envoyé à Brevo.
    reponseBrevo = 201;
    expect(await (await relayer('demanderCercle', ['', 'temps_accueil'], 'lise', 0)).json()).toEqual({ ok: true, resultat: { courriel: false } });
    expect(brevo).toHaveLength(2);
  });

  test('repondreDemandeCercle juste après la demande : le membre et la réponse arrivent dans le classeur', async () => {
    const t = await preparer();
    expect((await t.site('demanderCercle', [t.jetons.thomas, '', 'temps_accueil']))!.ok).toBe(true);
    const r = await t.site('repondreDemandeCercle', [t.jetons.claire, '', 'temps_accueil', 'P003', true]) as { ok: true; resultat: { cercles: { membres: { nom: string }[] }[] }[] };
    expect(r.resultat[0].cercles[1].membres).toEqual([expect.objectContaining({ nom: 'Thomas PETIT' })]);
    await t.finir();
    expect(t.journaux).not.toContain('hybride-refus');
    expect(t.b.ss.getSheetByName('cercle_membres').objets().at(-1)).toMatchObject({ cercle: 'temps_accueil', parent: 'P003' });
    expect(t.b.ss.getSheetByName('demandes_cercles').objets().at(-1)).toMatchObject({ statut: 'acceptee', par: 'P004 Claire BUREAU' });
    expect(await t.site('repondreDemandeCercle', [t.jetons.lise, '', 'finances', 'P002', true])).toEqual({ ok: false, erreur: expect.stringContaining('coordination du pôle') });
  });

  test('empreinte : la clé des messages ne contient pas le numéro', () => {
    expect(empreinte('+33600000001')).not.toContain('600000001');
  });
});

describe('Redis', () => {
  test('HGETALL sans désérialisation (tableau plat) ou en objet donne les mêmes lignes', async () => {
    const { pairesHash } = await import('../src/lib/espace-parents/magasin');
    expect(pairesHash(['2', '{"d":["a"]}', '1', '{"d":["id"]}'])).toEqual([['2', '{"d":["a"]}'], ['1', '{"d":["id"]}']]);
    expect(pairesHash({ 2: 'x' })).toEqual([['2', 'x']]);
    expect(pairesHash(null)).toEqual([]);
  });
});
