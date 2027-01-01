// Relais de l'Espace parents (src/lib/espace-parents/relais.ts) : cookie de connexion, copie du classeur, gestion des
// missions sur Apps Script, liens. Sans réseau : une fausse copie et un faux Apps Script répondent.
// La copie elle-même (hybride.ts) est essayée face au banc d'Apps Script : tests/espace-parents-hybride.test.ts.
import { describe, expect, test } from 'bun:test';
import type { Fetch } from '../src/lib/brevo';
import { rubriquesAffichees, type Rubrique } from '../src/lib/espace-parents/liens';
import type { Copie } from '../src/lib/espace-parents/hybride';
import { DUREE_COOKIE_S, NOM_COOKIE, TAILLE_MAX_OCTETS, traiterEspaceParents } from '../src/lib/espace-parents/relais';

const JETON = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIrMzM2MDAwMDAwMDEifQ.c2lnbmF0dXJl';
const JETON_NEUF = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIrMzM2MDAwMDAwMDIifQ.bm91dmVsbGU';
const URL_SCRIPT = 'https://script.google.com/macros/s/TEST/exec';
const LIENS: Rubrique[] = [{ emoji: '💬', titre: 'Slack', description: '', liens: [{ titre: 'Ouvrir', url: 'https://petons.slack.com' }] }];

type Corps = { ok: true; resultat: unknown } | { ok: false; erreur: string };

/**
 * Fausse copie (fonctions de la page) qui répond `reponse`, et faux Apps Script (gestion des missions) qui répond
 * `script` (objet → JSON, Response telle quelle, Error → échec réseau).
 */
const preparer = (reponse: Corps = { ok: true, resultat: true }, { configure = true, script = { ok: true, resultat: [] } as unknown } = {}) => {
  const appels: { url: string; corps: { cle: string; fonction: string; args: unknown[] } }[] = [];
  const demandes: { fonction: string; args: unknown[] }[] = [];
  const evenements: unknown[] = [];
  let resynchros = 0;
  const fetch: Fetch = async (url, init) => {
    appels.push({ url, corps: JSON.parse(String(init.body)) });
    if (script instanceof Error) throw script;
    if (script instanceof Response) return script;
    return Response.json(script);
  };
  const copie: Copie = {
    repondre: async (fonction, args) => { demandes.push({ fonction, args }); return reponse; },
    resynchroniser: () => { resynchros++; },
  };
  const deps = {
    urlScript: configure ? URL_SCRIPT : undefined,
    cle: configure ? 'cle-site' : undefined,
    fetch,
    liens: LIENS,
    journal: (e: unknown) => evenements.push(e),
    copie: configure ? copie : undefined,
  };
  return { appels, demandes, evenements, deps, resynchros: () => resynchros };
};

const requete = (
  corps: unknown,
  { origine = 'https://www.ecolemontessorinantes.com' as string | null, cookie = '', methode = 'POST', url = 'https://www.ecolemontessorinantes.com/api/espace-parents' } = {},
) =>
  new Request(url, {
    method: methode,
    headers: {
      'content-type': 'application/json',
      ...(origine ? { origin: origine } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: methode === 'POST' ? (typeof corps === 'string' ? corps : JSON.stringify(corps)) : undefined,
  });

const avecCookie = (corps: unknown, jeton = JETON) => requete(corps, { cookie: `autre=1; ${NOM_COOKIE}=${jeton}` });
const lire = async (r: Response) => ({ statut: r.status, corps: (await r.json()) as Record<string, unknown>, cookie: r.headers.get('set-cookie') });

describe('contrôles', () => {
  test('refuse une autre méthode que POST', async () => {
    const { deps, appels } = preparer();
    expect((await traiterEspaceParents(requete(null, { methode: 'GET' }), deps)).status).toBe(405);
    expect(appels).toEqual([]);
  });

  test('refuse une requête venue d’un autre site, ou sans origine', async () => {
    const { deps, appels } = preparer();
    const corps = { fonction: 'demanderCodeConnexion', args: ['0600000001'] };
    expect((await traiterEspaceParents(requete(corps, { origine: 'https://pirate.example' }), deps)).status).toBe(403);
    expect((await traiterEspaceParents(requete(corps, { origine: null }), deps)).status).toBe(403);
    expect(appels).toEqual([]);
  });

  test('refuse un envoi trop gros ou illisible', async () => {
    const { deps } = preparer();
    const gros = { fonction: 'enregistrerPointages', args: ['', 'x'.repeat(TAILLE_MAX_OCTETS)] };
    expect((await traiterEspaceParents(avecCookie(gros), deps)).status).toBe(413);
    expect((await traiterEspaceParents(requete('pas du json'), deps)).status).toBe(400);
    expect((await traiterEspaceParents(requete({ fonction: 'chargerTout', args: 'x' }), deps)).status).toBe(400);
  });

  test('refuse une fonction qui n’est pas sur la liste (fonctions de l’éditeur, privées, synchro…)', async () => {
    const { deps, appels, demandes } = preparer();
    for (const fonction of ['deconnecterTout', 'exporterEtat', 'appliquerOperations', 'signerJeton_', 'installerSite', 'constructor']) {
      const r = await lire(await traiterEspaceParents(avecCookie({ fonction, args: [] }), deps));
      expect(r).toMatchObject({ statut: 400, corps: { ok: false } });
    }
    expect(appels).toEqual([]);
    expect(demandes).toEqual([]);
  });

  test('sans configuration (variables Vercel absentes) : 503, sans appel', async () => {
    const { deps, appels, evenements } = preparer(undefined, { configure: false });
    const r = await lire(await traiterEspaceParents(requete({ fonction: 'demanderCodeConnexion', args: ['0600000001'] }), deps));
    expect(r.statut).toBe(503);
    expect(appels).toEqual([]);
    expect(evenements).toEqual([{ fonction: 'demanderCodeConnexion', etape: 'configuration-manquante', statut: null }]);
  });
});

describe('connexion et cookie', () => {
  test('demanderCodeConnexion : la copie répond, sans jeton, sans appeler Apps Script', async () => {
    const { deps, appels, demandes } = preparer();
    const r = await traiterEspaceParents(requete({ fonction: 'demanderCodeConnexion', args: ['0600000001'] }), deps);
    expect(await lire(r)).toEqual({ statut: 200, corps: { ok: true, resultat: true }, cookie: null });
    expect(r.headers.get('server-timing')).toMatch(/^hybride;dur=\d+$/);
    expect(demandes).toEqual([{ fonction: 'demanderCodeConnexion', args: ['0600000001'] }]);
    expect(appels).toEqual([]);
  });

  test('validerCodeConnexion : le jeton va dans un cookie HttpOnly de 60 jours, jamais dans la réponse', async () => {
    const { deps } = preparer({ ok: true, resultat: { jeton: JETON } });
    const r = await traiterEspaceParents(requete({ fonction: 'validerCodeConnexion', args: ['0600000001', '123456'] }), deps);
    const texte = await r.text();
    expect(texte).not.toContain(JETON);
    expect(JSON.parse(texte)).toEqual({ ok: true, resultat: true });
    const cookie = r.headers.get('set-cookie')!;
    expect(cookie).toContain(`${NOM_COOKIE}=${JETON}`);
    expect(cookie).toContain(`Max-Age=${DUREE_COOKIE_S}`);
    expect(DUREE_COOKIE_S).toBe(60 * 24 * 3600);
    for (const attribut of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api/espace-parents']) expect(cookie).toContain(attribut);
  });

  test('en local (http://localhost), le cookie n’est pas Secure', async () => {
    const { deps } = preparer({ ok: true, resultat: { jeton: JETON } });
    const r = await traiterEspaceParents(
      requete({ fonction: 'validerCodeConnexion', args: ['0600000001', '000000'] }, { url: 'http://localhost:4321/api/espace-parents', origine: 'http://localhost:4321' }),
      deps,
    );
    expect(r.headers.get('set-cookie')).not.toContain('Secure');
  });

  test('code refusé : le message est transmis, aucun cookie', async () => {
    const { deps } = preparer({ ok: false, erreur: 'Ce code n’est pas le bon, ou il a expiré.' });
    const r = await lire(await traiterEspaceParents(requete({ fonction: 'validerCodeConnexion', args: ['0600000001', '111111'] }), deps));
    expect(r).toEqual({ statut: 200, corps: { ok: false, erreur: 'Ce code n’est pas le bon, ou il a expiré.' }, cookie: null });
  });

  test('sans cookie : CONNEXION_REQUISE tout de suite, sans rien demander', async () => {
    const { deps, demandes } = preparer();
    const r = await lire(await traiterEspaceParents(requete({ fonction: 'chargerTout', args: [''] }), deps));
    expect(r).toEqual({ statut: 200, corps: { ok: false, erreur: 'CONNEXION_REQUISE' }, cookie: null });
    expect(demandes).toEqual([]);
  });

  test('cookie abîmé : effacé, CONNEXION_REQUISE, sans rien demander', async () => {
    const { deps, demandes } = preparer();
    const r = await lire(await traiterEspaceParents(avecCookie({ fonction: 'chargerTout', args: [''] }, 'pas-un-jeton'), deps));
    expect(r.corps).toEqual({ ok: false, erreur: 'CONNEXION_REQUISE' });
    expect(r.cookie).toContain('Max-Age=0');
    expect(demandes).toEqual([]);
  });

  test('le jeton du cookie est ajouté en premier argument', async () => {
    const { deps, demandes, appels } = preparer({ ok: true, resultat: [] });
    const r = await lire(await traiterEspaceParents(avecCookie({ fonction: 'inscrire', args: ['', '12|2026-12-03|16:15|Périscolaire'] }), deps));
    expect(r).toEqual({ statut: 200, corps: { ok: true, resultat: [] }, cookie: null });
    expect(demandes).toEqual([{ fonction: 'inscrire', args: [JETON, '', '12|2026-12-03|16:15|Périscolaire'] }]);
    expect(appels).toEqual([]);
  });

  test('chargerTout : cookie renouvelé avec le jeton neuf, jeton retiré, liens ajoutés', async () => {
    const { deps } = preparer({ ok: true, resultat: { jeton: JETON_NEUF, personne: { nom: 'Lise' }, missions: [] } });
    const r = await traiterEspaceParents(avecCookie({ fonction: 'chargerTout', args: [''] }), deps);
    const texte = await r.text();
    expect(texte).not.toContain(JETON_NEUF);
    expect(JSON.parse(texte)).toEqual({ ok: true, resultat: { personne: { nom: 'Lise' }, missions: [], liens: LIENS } });
    expect(r.headers.get('set-cookie')).toContain(`${NOM_COOKIE}=${JETON_NEUF}`);
  });

  test('jeton refusé (expiré, numéro retiré) : cookie effacé, CONNEXION_REQUISE, aucun lien', async () => {
    const { deps } = preparer({ ok: false, erreur: 'CONNEXION_REQUISE' });
    const r = await lire(await traiterEspaceParents(avecCookie({ fonction: 'chargerTout', args: [''] }), deps));
    expect(r.corps).toEqual({ ok: false, erreur: 'CONNEXION_REQUISE' });
    expect(r.cookie).toContain(`${NOM_COOKIE}=;`);
    expect(r.cookie).toContain('Max-Age=0');
    expect(JSON.stringify(r.corps)).not.toContain('slack');
  });

  test('seDeconnecter : cookie effacé, sans rien demander', async () => {
    const { deps, appels, demandes } = preparer();
    const r = await lire(await traiterEspaceParents(avecCookie({ fonction: 'seDeconnecter' }), deps));
    expect(r.corps).toEqual({ ok: true, resultat: true });
    expect(r.cookie).toContain('Max-Age=0');
    expect(appels).toEqual([]);
    expect(demandes).toEqual([]);
  });

  test('erreur métier (mission complète…) : message transmis tel quel', async () => {
    const { deps } = preparer({ ok: false, erreur: 'Désolé, il n’y a plus de case libre sur cette mission.' });
    const r = await lire(await traiterEspaceParents(avecCookie({ fonction: 'inscrire', args: ['', 'x'] }), deps));
    expect(r).toEqual({ statut: 200, corps: { ok: false, erreur: 'Désolé, il n’y a plus de case libre sur cette mission.' }, cookie: null });
  });
});

describe('gestion des missions (Apps Script)', () => {
  test('part à Apps Script avec la clé du site et le jeton, puis la copie se remet à jour', async () => {
    const { deps, appels, demandes, resynchros } = preparer();
    const r = await traiterEspaceParents(avecCookie({ fonction: 'annulerMission', args: ['', 'cle-mission'] }), deps);
    expect(await lire(r)).toEqual({ statut: 200, corps: { ok: true, resultat: [] }, cookie: null });
    expect(r.headers.get('server-timing')).toMatch(/^apps-script;dur=\d+$/);
    expect(appels).toEqual([{ url: URL_SCRIPT, corps: { cle: 'cle-site', fonction: 'annulerMission', args: [JETON, '', 'cle-mission'] } }]);
    expect(demandes).toEqual([]);
    expect(resynchros()).toBe(1);
  });

  test('refus métier : message transmis, la copie ne bouge pas', async () => {
    const { deps, resynchros } = preparer(undefined, { script: { ok: false, erreur: 'Cette mission a déjà commencé.' } });
    const r = await lire(await traiterEspaceParents(avecCookie({ fonction: 'creerMission', args: ['', {}] }), deps));
    expect(r.corps).toEqual({ ok: false, erreur: 'Cette mission a déjà commencé.' });
    expect(resynchros()).toBe(0);
  });

  test('Google injoignable ou délai dépassé : 502 avec « réseau »', async () => {
    const { deps, evenements } = preparer(undefined, { script: new TypeError('fetch failed') });
    const r = await lire(await traiterEspaceParents(avecCookie({ fonction: 'modifierMission', args: ['', [], {}] }), deps));
    expect(r.statut).toBe(502);
    expect(String(r.corps.erreur)).toContain('réseau');
    expect(evenements).toEqual([{ fonction: 'modifierMission', etape: 'apps-script-injoignable', statut: null }]);
  });

  test('réponse HTML de Google (script non déployé…) : 502', async () => {
    const { deps } = preparer(undefined, { script: new Response('<html>Erreur</html>', { status: 200, headers: { 'content-type': 'text/html' } }) });
    expect((await traiterEspaceParents(avecCookie({ fonction: 'designerPersonne', args: ['', 'P001', 'x'] }), deps)).status).toBe(502);
  });

  test('clé du site refusée par Apps Script : 503 (erreur de configuration), journalisée', async () => {
    const { deps, evenements } = preparer(undefined, { script: { ok: false, erreur: 'Accès refusé.' } });
    const r = await lire(await traiterEspaceParents(avecCookie({ fonction: 'retirerPersonne', args: ['', 'Lise', 'x'] }), deps));
    expect(r.statut).toBe(503);
    expect(evenements).toEqual([{ fonction: 'retirerPersonne', etape: 'apps-script-refus', statut: null }]);
  });

  test('les journaux ne contiennent ni jeton ni numéro', async () => {
    const { deps, evenements } = preparer({ ok: true, resultat: { pas: 'de jeton' } }, { script: new TypeError('fetch failed') });
    await traiterEspaceParents(requete({ fonction: 'validerCodeConnexion', args: ['0600000001', '123456'] }), deps);
    await traiterEspaceParents(avecCookie({ fonction: 'annulerMission', args: ['', '0600000001'] }), deps);
    expect(evenements.length).toBeGreaterThan(0);
    expect(JSON.stringify(evenements)).not.toMatch(/0600000001|123456|eyJ/);
  });
});

describe('liens de l’Accueil', () => {
  test('seuls les liens https sont affichés, et une rubrique vide reste (carte « Bientôt disponible »)', () => {
    expect(
      rubriquesAffichees([
        { emoji: '💬', titre: 'Slack', description: '', liens: [{ titre: 'À compléter', url: '' }] },
        { emoji: '📚', titre: 'Docs', description: '', liens: [{ titre: 'Statuts', url: 'https://drive.google.com/x' }, { titre: 'Faux', url: 'javascript:alert(1)' }] },
      ]),
    ).toEqual([
      { emoji: '💬', titre: 'Slack', description: '', liens: [] },
      { emoji: '📚', titre: 'Docs', description: '', liens: [{ titre: 'Statuts', url: 'https://drive.google.com/x' }] },
    ]);
  });
});
