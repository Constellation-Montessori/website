// Envoie une candidature validée : e-mail à l'école avec le CV joint, puis fiche dans la liste « Candidatures ».
// Une adresse e-mail saisie n'est pas vérifiée : une fiche déjà dans la liste n'est donc jamais modifiée. Sinon,
// un inconnu pourrait remplacer le téléphone d'un remplaçant que l'école connaît (consignes : docs/formulaires-brevo.md).
import type { ConfigBrevo, ConfigCandidatures } from '../../data/brevo';
import type { ClientBrevo } from '../brevo';
import { DISPONIBILITES, type Candidature } from './candidature';
import { neutraliser, ouiNon, statutDe, type Journal } from './traitement';
import { SUJETS } from './validation';

/** Délai laissé à Brevo pour recevoir un e-mail avec un CV de 3 Mo. */
export const DELAI_CV_MS = 30_000;

interface Dependances {
  readonly client: ClientBrevo;
  readonly config: ConfigBrevo;
  readonly candidatures: ConfigCandidatures;
  readonly origine: string;
  readonly journal: Journal;
  readonly maintenant: Date;
}

const ETAT_FICHE = {
  absente: 'Nouvelle adresse e-mail : vérifiez que la fiche est bien dans la liste Candidatures.',
  presente: 'Déjà dans la liste, fiche non modifiée. N’appelez pas le numéro de ce message : utilisez celui de la fiche.',
  inconnue: 'Fiche non enregistrée : ajoutez-la à la main dans la liste Candidatures.',
} as const;

/** AAAA-MM-JJ, à l'heure de l'école. */
const jourAParis = (date: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(date);

/** « delai » : Brevo n'a pas répondu à temps, l'e-mail est peut-être parti. */
export const envoyerCandidature = async (
  candidature: Candidature,
  { client, config, candidatures, origine, journal, maintenant }: Dependances,
): Promise<'envoye' | 'echec' | 'delai'> => {
  const { name, email, phone, organisation, subject, message, newsletter, lien, cv } = candidature;
  const consigner = (etape: string, erreur: unknown) => journal({ formulaire: 'candidature', etape, statut: statutDe(erreur) });
  const auMieux = async (etape: string, action: () => Promise<void>) => {
    try {
      await action();
    } catch (erreur) {
      consigner(etape, erreur);
    }
  };

  let fiche: keyof typeof ETAT_FICHE;
  let inconnuDeBrevo = false;
  try {
    const connu = await client.lireContact(email);
    inconnuDeBrevo = connu === null;
    fiche = connu?.listes.includes(candidatures.liste) ? 'presente' : 'absente';
  } catch (erreur) {
    consigner('lecture', erreur);
    fiche = 'inconnue';
  }

  const candidat = { email, nom: name };
  const type = SUJETS[subject];
  const jour = jourAParis(maintenant);
  const disponibilites = candidature.disponibilites.map((cle) => DISPONIBILITES[cle]).join(', ');
  try {
    await client.envoyerModele({
      modele: candidatures.modeleNotification,
      a: config.ecole,
      repondreA: candidat,
      params: neutraliser({
        type, nom: name, email, telephone: phone, structure: organisation, disponibilites,
        domaine: lien?.domaine ?? '', lien: lien?.adresse ?? '', cv: ouiNon(cv !== null), fiche: ETAT_FICHE[fiche], message, lettre: ouiNon(newsletter),
      }),
      ...(cv ? { piecesJointes: [{ nom: `CV-${jour}.pdf`, contenu: cv }], delaiMs: DELAI_CV_MS } : {}),
    });
  } catch (erreur) {
    consigner('notification', erreur);
    return statutDe(erreur) === null ? 'delai' : 'echec';
  }

  await Promise.all([
    (async () => {
      if (fiche === 'absente') {
        // Champs propres aux candidats : NOM_COMPLET et TELEPHONE sont aussi écrits par le formulaire des parents.
        const attributs = { CANDIDAT_NOM: name, CANDIDAT_TELEPHONE: phone, TYPE_CANDIDATURE: type, DISPONIBILITES: disponibilites, LIEN_PROFIL: lien?.adresse ?? '', DATE_CANDIDATURE: jour };
        await auMieux('contact', async () => {
          // Contact connu dans une autre liste : relu juste avant l'écriture, car l'envoi du CV a pu durer 30 s.
          if (!inconnuDeBrevo && (await client.lireContact(email))?.listes.includes(candidatures.liste)) return;
          await client.enregistrerContact({ email, attributs, listes: [candidatures.liste], creerSeulement: inconnuDeBrevo });
        });
      }
      if (newsletter) {
        await auMieux('confirmation', () =>
          client.demanderConfirmation({ email, listes: [config.listes.lettre], modele: config.modeles.confirmationLettre, redirection: `${origine}/${config.pageConfirmationLettre}` }));
      }
    })(),
    // Adresse non vérifiée : ni texte libre (nom du destinataire compris), ni CV dans l'accusé (voir traitement.ts).
    auMieux('accuse', () => client.envoyerModele({ modele: config.modeles.accuseContact, a: { email }, repondreA: config.ecole, params: neutraliser({ sujet: type }) })),
  ]);
  return 'envoye';
};
