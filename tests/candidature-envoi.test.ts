import { describe, expect, test } from 'bun:test';
import type { ConfigBrevo } from '../src/data/brevo';
import { ErreurBrevo, type ClientBrevo } from '../src/lib/brevo';
import type { Candidature } from '../src/lib/formulaires/candidature';
import { DELAI_CV_MS, envoyerCandidature } from '../src/lib/formulaires/envoi-candidature';
import type { Journal } from '../src/lib/formulaires/traitement';

const config: ConfigBrevo = {
  ecole: { email: 'contact@ecolemontessorinantes.com', nom: 'Les Petons dans l’Herbe' },
  listes: { contact: 11, inscription: 12, lettre: 13 },
  modeles: { notificationContact: 21, accuseContact: 22, notificationInscription: 23, accuseInscription: 24, confirmationLettre: 25 },
  pageConfirmationLettre: 'lettre-confirmee',
};
const candidatures = { liste: 17, modeleNotification: 27 };

type Appel = [methode: keyof ClientBrevo, argument: any];
/** Faux client : `fiche` est la réponse de lireContact ; `echecs` donne le statut des étapes en erreur. */
const faux = ({ fiche = null as { listes: number[] } | null, echecs = {} as Partial<Record<string, number | null>> } = {}) => {
  const appels: Appel[] = [];
  const evenements: Parameters<Journal>[0][] = [];
  const agir = async (methode: keyof ClientBrevo, etape: string, argument: unknown) => {
    appels.push([methode, argument]);
    if (etape in echecs) throw new ErreurBrevo(etape, echecs[etape] ?? null);
  };
  const client: ClientBrevo = {
    lireContact: async (email) => { await agir('lireContact', 'lecture', email); return fiche; },
    enregistrerContact: (contact) => agir('enregistrerContact', 'contact', contact),
    envoyerModele: (envoi) => agir('envoyerModele', envoi.modele === 27 ? 'notification' : 'accuse', envoi),
    demanderConfirmation: (demande) => agir('demanderConfirmation', 'confirmation', demande),
  };
  const deps = { client, config, candidatures, origine: 'https://www.ecolemontessorinantes.com', journal: (e: Parameters<Journal>[0]) => evenements.push(e), maintenant: new Date('2026-12-31T23:30:00Z') };
  const de = (methode: keyof ClientBrevo) => appels.filter(([m]) => m === methode).map(([, argument]) => argument);
  return { appels, evenements, deps, de };
};

const candidature: Candidature = {
  name: 'Camille <b>M</b>', email: 'c@b.fr', phone: '06 00', organisation: '', subject: 'candidature', message: 'Bonjour', newsletter: false,
  disponibilites: ['ponctuel', 'regulier'], lien: { domaine: 'linkedin.com', adresse: 'https://linkedin.com/in/camille' }, cv: 'JVBERi0=',
};

describe('envoyerCandidature', () => {
  test('nouvelle fiche : lit la liste, prévient l’école avec le CV, puis enregistre et accuse réception', async () => {
    const { appels, de, deps } = faux();
    expect(await envoyerCandidature(candidature, deps)).toBe('envoye');
    expect(appels.map(([methode]) => methode)).toEqual(['lireContact', 'envoyerModele', 'enregistrerContact', 'envoyerModele']);
    expect(de('envoyerModele')[0]).toEqual({
      modele: 27,
      a: { email: 'contact@ecolemontessorinantes.com', nom: 'Les Petons dans l’Herbe' },
      repondreA: { email: 'c@b.fr', nom: 'Camille <b>M</b>' },
      params: {
        type: 'Postuler dans l’équipe', nom: 'Camille &lt;b&gt;M&lt;/b&gt;', email: 'c@b.fr', telephone: '06 00', structure: '',
        disponibilites: 'Un remplacement d’un ou deux jours, Une collaboration régulière, à temps partiel ou à temps plein',
        domaine: 'linkedin.com', lien: 'https://linkedin.com/in/camille', cv: 'oui', fiche: 'Nouvelle adresse e-mail : vérifiez que la fiche est bien dans la liste Candidatures.', message: 'Bonjour', lettre: 'non',
      },
      // 23 h 30 en temps universel : déjà le lendemain à Paris.
      piecesJointes: [{ nom: 'CV-2027-01-01.pdf', contenu: 'JVBERi0=' }],
      delaiMs: DELAI_CV_MS,
    });
    expect(de('enregistrerContact')).toEqual([{
      email: 'c@b.fr',
      attributs: {
        CANDIDAT_NOM: 'Camille <b>M</b>', CANDIDAT_TELEPHONE: '06 00', TYPE_CANDIDATURE: 'Postuler dans l’équipe',
        DISPONIBILITES: 'Un remplacement d’un ou deux jours, Une collaboration régulière, à temps partiel ou à temps plein',
        LIEN_PROFIL: 'https://linkedin.com/in/camille', DATE_CANDIDATURE: '2027-01-01',
      },
      listes: [17],
      // Inconnue de Brevo : la création échoue si un autre envoi a créé la fiche entre-temps.
      creerSeulement: true,
    }]);
  });

  test('fiche déjà dans la liste : jamais modifiée, et l’école est prévenue', async () => {
    const { de, deps } = faux({ fiche: { listes: [4, 17] } });
    expect(await envoyerCandidature(candidature, deps)).toBe('envoye');
    expect(de('enregistrerContact')).toEqual([]);
    expect(de('envoyerModele')[0].params.fiche).toBe('Déjà dans la liste, fiche non modifiée. N’appelez pas le numéro de ce message : utilisez celui de la fiche.');
  });

  test('fiche connue dans une autre liste : enregistrée', async () => {
    const { de, deps } = faux({ fiche: { listes: [4] } });
    await envoyerCandidature(candidature, deps);
    expect(de('enregistrerContact')).toEqual([expect.objectContaining({ creerSeulement: false })]);
  });

  test('fiche ajoutée par un autre envoi pendant l’e-mail : non modifiée', async () => {
    const { de, deps } = faux({ fiche: { listes: [4] } });
    let lectures = 0;
    const lireContact = async () => ({ listes: ++lectures === 1 ? [4] : [4, 17] });
    await envoyerCandidature(candidature, { ...deps, client: { ...deps.client, lireContact } });
    expect(lectures).toBe(2);
    expect(de('enregistrerContact')).toEqual([]);
  });

  test('un texte écrit comme une variable de modèle n’est pas interprétable par Brevo', async () => {
    const { de, deps } = faux();
    await envoyerCandidature({ ...candidature, message: '{{ params.email }} {% if %}' }, deps);
    expect(de('envoyerModele')[0].params.message).toBe('&#123;&#123; params.email &#125;&#125; &#123;% if %&#125;');
  });

  test('lecture impossible : la candidature part, sans rien écrire dans la liste', async () => {
    const { de, evenements, deps } = faux({ echecs: { lecture: 500 } });
    expect(await envoyerCandidature(candidature, deps)).toBe('envoye');
    expect(de('enregistrerContact')).toEqual([]);
    expect(de('envoyerModele')[0].params.fiche).toBe('Fiche non enregistrée : ajoutez-la à la main dans la liste Candidatures.');
    expect(evenements).toEqual([{ formulaire: 'candidature', etape: 'lecture', statut: 500 }]);
  });

  test('l’accusé ne contient que le sujet, jamais le CV', async () => {
    const { de, deps } = faux();
    await envoyerCandidature(candidature, deps);
    expect(de('envoyerModele')[1]).toEqual({ modele: 22, a: { email: 'c@b.fr' }, repondreA: config.ecole, params: { sujet: 'Postuler dans l’équipe' } });
  });

  test.each([[500, 'echec'], [null, 'delai']] as const)('notification en erreur (%s) : %s, sans autre appel', async (statut, attendu) => {
    const { appels, evenements, deps } = faux({ echecs: { notification: statut } });
    expect(await envoyerCandidature(candidature, deps)).toBe(attendu);
    expect(appels.map(([methode]) => methode)).toEqual(['lireContact', 'envoyerModele']);
    expect(evenements).toEqual([{ formulaire: 'candidature', etape: 'notification', statut }]);
  });

  test('stage sans CV ni lien', async () => {
    const { de, deps } = faux();
    await envoyerCandidature({ ...candidature, subject: 'stage', disponibilites: [], lien: null, cv: null }, deps);
    const notification = de('envoyerModele')[0];
    expect(notification).not.toHaveProperty('piecesJointes');
    expect(notification).not.toHaveProperty('delaiMs');
    expect(notification.params).toMatchObject({ type: 'Demander un stage', disponibilites: '', domaine: '', lien: '', cv: 'non' });
  });

  test('lettre demandée : double confirmation après l’enregistrement', async () => {
    const { appels, de, deps } = faux();
    await envoyerCandidature({ ...candidature, newsletter: true }, deps);
    expect(de('demanderConfirmation')).toEqual([{ email: 'c@b.fr', listes: [13], modele: 25, redirection: 'https://www.ecolemontessorinantes.com/lettre-confirmee' }]);
    const ordre = appels.map(([methode]) => methode);
    expect(ordre.indexOf('demanderConfirmation')).toBeGreaterThan(ordre.indexOf('enregistrerContact'));
  });

  test('un échec après la notification est consigné, sans donnée personnelle', async () => {
    const { evenements, deps } = faux({ echecs: { contact: 400, accuse: null, confirmation: 500 } });
    expect(await envoyerCandidature({ ...candidature, newsletter: true }, deps)).toBe('envoye');
    expect(evenements.map(({ etape }) => etape).sort()).toEqual(['accuse', 'confirmation', 'contact']);
    for (const donnee of ['c@b.fr', 'linkedin', 'Camille', 'remplacement', 'CV-']) expect(JSON.stringify(evenements)).not.toContain(donnee);
  });
});
