import { describe, expect, test } from 'bun:test';
import { controlerCv, controlerLien, CV_TAILLE_MAX, DISPONIBILITES, validerCandidature } from '../src/lib/formulaires/candidature';

const pdf = (suite = '', nom = 'cv.pdf') => ({ nom, contenu: Buffer.from('%PDF-1.7\n' + suite).toString('base64') });
const base = { name: 'Camille', email: 'c@b.fr', phone: '', organisation: '', subject: 'candidature', message: 'Bonjour', newsletter: false, disponibilites: ['ponctuel'], lien: '', cv: null };

describe('controlerLien', () => {
  test.each([
    ['linkedin.com/in/camille', { domaine: 'linkedin.com', adresse: 'https://linkedin.com/in/camille' }],
    ['https://www.linkedin.com/in/camille', { domaine: 'www.linkedin.com', adresse: 'https://www.linkedin.com/in/camille' }],
    ['HTTPS://Exemple.fr', { domaine: 'exemple.fr', adresse: 'https://exemple.fr/' }],
    ['www.a.fr/x?u=https://b.fr', { domaine: 'www.a.fr', adresse: 'https://www.a.fr/x?u=https://b.fr' }],
    ['', null],
  ])('accepte « %s »', (texte, attendu) => expect(controlerLien(texte)).toEqual(attendu));

  // Un nom imitant un site connu avec d'autres alphabets s'affiche sous sa forme technique (xn--).
  test('dévoile un domaine imité', () => expect(controlerLien('https://lіnkedin.com')).toMatchObject({ domaine: expect.stringContaining('xn--') }));

  test.each([
    'http://a.fr', 'https://linkedin.com@evil.ru/x', 'https://a.fr:8080/', 'https://10.0.0.1/a', 'https://[::1]/', 'https://2130706433/',
    'javascript:alert(1)', 'mailto:a@b.fr', 'ftp://a.fr', 'localhost', 'a.fr b.fr', 'a.fr\nb.fr', 'a.fr\tb', `${'x'.repeat(301)}.fr`,
  ])('refuse « %s »', (texte) => expect(controlerLien(texte)).toBe('lien-profil'));
});

describe('controlerCv', () => {
  test.each([
    ['PDF', pdf(), { contenu: pdf().contenu }],
    ['extension en majuscules et accents', pdf('', 'Résumé.PDF'), { contenu: pdf().contenu }],
    ['absent', null, null],
    ['Word', { nom: 'cv.docx', contenu: 'UEsDBA==' }, { refus: 'cv-type' }],
    ['PDF sans la bonne extension', pdf('', 'cv.pdf.exe'), { refus: 'cv-type' }],
    ['ZIP renommé', { nom: 'cv.pdf', contenu: 'UEsDBA==' }, { refus: 'cv-type' }],
    ['exécutable renommé', { nom: 'cv.pdf', contenu: 'TVqQAA==' }, { refus: 'cv-type' }],
    ['vide', { nom: 'cv.pdf', contenu: '' }, { refus: 'cv-type' }],
    ['base64 invalide', { nom: 'cv.pdf', contenu: '%%%' }, { refus: 'cv-type' }],
    ['base64 suivi d’autre chose', { nom: 'cv.pdf', contenu: `${pdf().contenu}\n<x>` }, { refus: 'cv-type' }],
    ['chiffré', pdf('trailer << /Encrypt 5 0 R >>'), { refus: 'cv-chiffre' }],
    ['chiffré, mention déguisée', pdf('trailer << /#45ncr#79pt 5 0 R >>'), { refus: 'cv-chiffre' }],
    ['trop lourd', pdf('x'.repeat(CV_TAILLE_MAX)), { refus: 'cv-taille' }],
  ])('%s', (_cas, cv, attendu) => expect(controlerCv(cv)).toEqual(attendu as never));

  test('accepte exactement 3 000 000 octets', () => {
    const contenu = Buffer.alloc(CV_TAILLE_MAX, 'x');
    contenu.write('%PDF-');
    expect(controlerCv({ nom: 'cv.pdf', contenu: contenu.toString('base64') })).toHaveProperty('contenu');
  });
});

describe('validerCandidature', () => {
  test('accepte une candidature sans CV ni lien', () => {
    expect(validerCandidature(base)).toEqual({ ok: { ...base, subject: 'candidature', disponibilites: ['ponctuel'], lien: null, cv: null } as never });
  });

  test('accepte un stage avec CV et lien', () => {
    const resultat = validerCandidature({ ...base, subject: 'stage', disponibilites: [], lien: 'a.fr', cv: pdf() });
    expect(resultat).toMatchObject({ ok: { subject: 'stage', lien: { domaine: 'a.fr' }, cv: pdf().contenu } });
  });

  test('CV, lien et disponibilités absents : facultatifs', () => {
    const { disponibilites: _d, lien: _l, cv: _c, ...minimum } = base;
    expect(validerCandidature(minimum)).toMatchObject({ ok: { disponibilites: [], lien: null, cv: null } });
  });

  test.each([
    ['lien dans le message', { message: 'voir www.a.fr' }, 'lien'],
    ['lien dans le nom', { name: 'www.a.fr' }, 'lien'],
    ['lien dans la structure', { organisation: 'www.a.fr' }, 'lien'],
    ['lien dans le téléphone', { phone: 'https://linkedin.com@pirate.ru/x' }, 'lien'],
    ['mauvais lien de profil', { lien: 'http://a.fr' }, 'lien-profil'],
    ['mauvais CV', { cv: { nom: 'a.docx', contenu: 'UEsDBA==' } }, 'cv-type'],
  ])('refuse en l’expliquant : %s', (_cas, ajout, refus) => expect(validerCandidature({ ...base, ...ajout })).toEqual({ refus } as never));

  test.each([
    ['autre sujet', { subject: 'information' }],
    ['disponibilités pour un stage', { subject: 'stage' }],
    ['disponibilité inconnue', { disponibilites: ['nuit'] }],
    ['disponibilité répétée', { disponibilites: ['ponctuel', 'ponctuel'] }],
    ['disponibilité héritée d’un objet', { disponibilites: ['toString'] }],
    ['CV mal formé', { cv: 'JVBERi0=' }],
    ['e-mail invalide', { email: 'non' }],
    ['message vide', { message: ' ' }],
  ])('rejette : %s', (_cas, ajout) => expect(validerCandidature({ ...base, ...ajout })).toBeNull());

  test('accepte un téléphone en clair', () => expect(validerCandidature({ ...base, phone: '06 12 34 56 78 (le soir)' })).toHaveProperty('ok'));

  test('un nom reste sur une ligne, sans caractère invisible de sens de lecture', () => {
    expect(validerCandidature({ ...base, name: 'Camille\r\nBcc: x\u202Eabc' })).toMatchObject({ ok: { name: 'Camille Bcc: x abc' } });
  });

  // Deux millions d'éléments tiennent dans 4,1 Mo : une erreur par élément coûtait plus d'un Go de mémoire.
  test('rejette une liste géante sans l’examiner', () => {
    const debut = performance.now();
    expect(validerCandidature({ ...base, disponibilites: new Array(2_000_000).fill(0) })).toBeNull();
    expect(performance.now() - debut).toBeLessThan(150);
  });

  test('rejette autre chose qu’un objet', () => expect(validerCandidature(undefined)).toBeNull());
});

test('trois disponibilités, dans l’ordre du formulaire', () => expect(Object.keys(DISPONIBILITES)).toEqual(['ponctuel', 'semaines', 'regulier']));
