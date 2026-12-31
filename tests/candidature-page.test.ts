// Candidatures sur les pages construites (à lancer après « bun run build »).
import { describe, expect, test } from 'bun:test';
import { DISPONIBILITES, LIEN_MAX, MOTIFS_REFUS } from '../src/lib/formulaires/candidature';
import { chargerHtml, DOSSIER_PAGES } from './outils/html';

const contact = await chargerHtml(`${DOSSIER_PAGES}/contact-petons.html`);
const equipe = await chargerHtml(`${DOSSIER_PAGES}/equipe-petons.html`);
const texte = (element: { text: string } | null) => (element?.text ?? '').replace(/\s+/g, ' ').trim();

describe('page Contact', () => {
  const carte = contact.querySelector('#rejoindre')!;
  const champs = contact.querySelector('#contact-form #candidature')!;
  const scripts = contact.querySelectorAll('script').map((script) => script.text).join('\n');

  test('présente le vivier de remplaçants avec le texte de l’école', () => {
    expect(texte(carte.querySelector('h3'))).toBe('Vous souhaitez rejoindre l’équipe ?');
    expect(texte(carte)).toContain('vivier d’éducateurs remplaçants');
    expect(texte(carte)).toContain('Déposer une candidature ne vaut pas promesse d’embauche.');
  });

  test('candidature et stage ont un bouton de même importance', () => {
    expect(carte.querySelectorAll('a.button[data-topic]').map((a) => [a.getAttribute('data-topic'), texte(a)])).toEqual([
      ['candidature', 'Déposer une candidature spontanée'],
      ['stage', 'Demander un stage'],
    ]);
  });

  test('les champs de candidature sont masqués pour les autres visiteurs', () => expect(champs.hasAttribute('hidden')).toBe(true));

  test('le CV est un PDF facultatif, le lien a la longueur du serveur', () => {
    const cv = champs.querySelector('input[name="cv"]')!;
    expect(cv.getAttribute('type')).toBe('file');
    expect(cv.getAttribute('accept')).toBe('.pdf,application/pdf');
    expect(cv.hasAttribute('required')).toBe(false);
    expect(texte(champs)).toContain('PDF, 3 Mo maximum, sans mot de passe.');
    expect(champs.querySelector('input[name="lien"]')!.getAttribute('maxlength')).toBe(String(LIEN_MAX));
  });

  test('les disponibilités sont celles du serveur, sans case cochée d’avance', () => {
    const cases = champs.querySelectorAll('input[name="disponibilites"]');
    expect(cases.map((c) => [c.getAttribute('value'), texte(c.closest('label'))])).toEqual(Object.entries(DISPONIBILITES));
    expect(cases.some((c) => c.hasAttribute('checked'))).toBe(false);
  });

  test('annonce la conservation des CV et le droit d’opposition', () => {
    const mention = texte(contact.querySelector('.form-privacy'));
    for (const extrait of ['3 ans', '2 ans', 'vous vous y opposez']) expect(mention).toContain(extrait);
  });

  test.each([...MOTIFS_REFUS])('le refus « %s » a son message', (motif) => expect(scripts).toMatch(new RegExp(`'?${motif}'?:\\{champ:`)));

  test('se resynchronise quand le navigateur restaure les champs (retour en arrière)', () => expect(scripts).toContain("addEventListener('pageshow',()=>{updateSubject();afficherCv();})"));

  test('n’invite plus à envoyer le CV après coup', () => expect(scripts).not.toContain('en répondant à l’accusé de réception'));
});

test('la page L’équipe mène au formulaire de candidature', () => {
  const section = equipe.querySelector('#rejoindre')!;
  expect(texte(section)).toContain('éducateurs remplaçants');
  expect(texte(section.querySelector('a[href="contact-petons?sujet=candidature#ecrire"]'))).toBe('Déposer une candidature');
});
