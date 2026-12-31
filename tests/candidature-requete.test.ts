import { describe, expect, test } from 'bun:test';
import type { ConfigBrevo } from '../src/data/brevo';
import type { Fetch } from '../src/lib/brevo';
import { CV_TAILLE_MAX } from '../src/lib/formulaires/candidature';
import { TAILLE_MAX_CANDIDATURE, traiterRequeteCandidature } from '../src/lib/formulaires/requete';

const config: ConfigBrevo = {
  ecole: { email: 'contact@ecolemontessorinantes.com', nom: 'Les Petons dans l’Herbe' },
  listes: { contact: 1, inscription: 2, lettre: 3 },
  modeles: { notificationContact: 4, accuseContact: 5, notificationInscription: 6, accuseInscription: 7, confirmationLettre: 8 },
  pageConfirmationLettre: 'lettre-confirmee',
};

const preparer = (reponse: () => Promise<Response> = async () => new Response(null, { status: 404 })) => {
  const appels: string[] = [];
  const evenements: unknown[] = [];
  // Lecture de la fiche : inconnue (404). Envois : la réponse voulue par le test, 201 par défaut.
  const fetch: Fetch = async (url, init) => {
    appels.push(url);
    if (init.method === 'GET') return new Response(null, { status: 404 });
    return reponse();
  };
  const deps = { cleApi: 'cle' as string | undefined, config, candidatures: { liste: 9, modeleNotification: 10 }, fetch, journal: (e: unknown) => evenements.push(e), maintenant: new Date('2026-12-31T10:00:00Z') };
  return { appels, evenements, deps };
};
const accepte = async () => new Response(null, { status: 201 });

const champs = { name: 'Camille', email: 'c@b.fr', phone: '', organisation: '', subject: 'candidature', message: 'Bonjour', newsletter: false, disponibilites: [], lien: '', cv: null as unknown };
const demande = { champs, piege: '', dureeMs: 10_000 };
const requete = (corps: unknown = demande, { methode = 'POST', origine = 'https://site.fr' as string | null } = {}) =>
  new Request('https://site.fr/api/candidature', {
    method: methode,
    headers: { 'content-type': 'application/json', ...(origine ? { origin: origine } : {}) },
    body: methode === 'POST' ? (typeof corps === 'string' ? corps : JSON.stringify(corps)) : undefined,
  });

describe('traiterRequeteCandidature', () => {
  test('envoie une candidature', async () => {
    const { appels, deps } = preparer(accepte);
    const reponse = await traiterRequeteCandidature(requete(), deps);
    expect([reponse.status, await reponse.json(), reponse.headers.get('cache-control')]).toEqual([200, { ok: true }, 'no-store']);
    expect(appels[0]).toBe('https://api.brevo.com/v3/contacts/c%40b.fr');
    expect(appels[1]).toBe('https://api.brevo.com/v3/smtp/email');
  });

  test('accepte un CV de 3 000 000 octets et des textes au maximum', async () => {
    const octets = Buffer.alloc(CV_TAILLE_MAX, 'x');
    octets.write('%PDF-');
    const { deps } = preparer(accepte);
    const corps = { ...demande, champs: { ...champs, message: 'é'.repeat(3000), cv: { nom: 'cv.pdf', contenu: octets.toString('base64') } } };
    expect((await traiterRequeteCandidature(requete(corps), deps)).status).toBe(200);
  });

  test.each([
    ['autre méthode', requete(undefined, { methode: 'GET' }), 405, { ok: false }],
    ['autre site', requete(demande, { origine: 'https://pirate.example' }), 403, { ok: false }],
    ['origine absente', requete(demande, { origine: null }), 403, { ok: false }],
    ['trop volumineux', requete({ ...demande, bourrage: 'x'.repeat(TAILLE_MAX_CANDIDATURE) }), 413, { ok: false }],
    ['JSON illisible', requete('{non'), 400, { ok: false }],
    ['sujet de parent', requete({ ...demande, champs: { ...champs, subject: 'information' } }), 400, { ok: false }],
    ['lien dans le message', requete({ ...demande, champs: { ...champs, message: 'www.a.fr' } }), 422, { ok: false, motif: 'lien' }],
    ['lien de profil', requete({ ...demande, champs: { ...champs, lien: 'http://a.fr' } }), 422, { ok: false, motif: 'lien-profil' }],
    ['faux PDF', requete({ ...demande, champs: { ...champs, cv: { nom: 'cv.pdf', contenu: 'UEsDBA==' } } }), 422, { ok: false, motif: 'cv-type' }],
    ['robot', requete({ ...demande, piege: 'x' }), 200, { ok: true }],
    ['robot trop rapide', requete({ ...demande, dureeMs: 10 }), 200, { ok: true }],
  ])('%s : aucun appel à Brevo', async (_cas, envoi, statut, corps) => {
    const { appels, deps } = preparer(accepte);
    const reponse = await traiterRequeteCandidature(envoi, deps);
    expect([reponse.status, await reponse.json()] as unknown[]).toEqual([statut, corps]);
    expect(appels).toEqual([]);
  });

  test.each([
    ['clé absente', { cleApi: undefined }],
    ['modèle absent', { candidatures: { liste: 9, modeleNotification: 0 } }],
    ['liste absente', { candidatures: { liste: 0, modeleNotification: 10 } }],
    ['réglages communs incomplets', { config: { ...config, listes: { ...config.listes, lettre: 0 } } }],
  ])('répond 503 : %s', async (_cas, ajout) => {
    const { appels, deps } = preparer(accepte);
    expect((await traiterRequeteCandidature(requete(), { ...deps, ...ajout })).status).toBe(503);
    expect(appels).toEqual([]);
  });

  test('répond 502 quand Brevo refuse', async () => {
    const { deps } = preparer(async () => new Response(null, { status: 400 }));
    expect((await traiterRequeteCandidature(requete(), deps)).status).toBe(502);
  });

  test('répond 504 quand Brevo ne répond pas : l’e-mail est peut-être parti', async () => {
    const { deps } = preparer(async () => { throw new TypeError('délai'); });
    const reponse = await traiterRequeteCandidature(requete(), deps);
    expect([reponse.status, await reponse.json()] as unknown[]).toEqual([504, { ok: false, motif: 'delai' }]);
  });

  test('un refus est consigné par son motif, sans son contenu', async () => {
    const { evenements, deps } = preparer(accepte);
    await traiterRequeteCandidature(requete({ ...demande, champs: { ...champs, lien: 'http://a.fr' } }), deps);
    expect(evenements).toEqual([{ formulaire: 'candidature', etape: 'refus-lien-profil', statut: null }]);
  });
});
