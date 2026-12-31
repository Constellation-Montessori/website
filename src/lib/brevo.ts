// Client minimal de l'API Brevo v3 : contacts, e-mails transactionnels par modèle, double confirmation.
// Le fetch est injecté pour que les tests n'appellent jamais Brevo.
const API = 'https://api.brevo.com/v3';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface Destinataire {
  readonly email: string;
  readonly nom?: string;
}

/** Fichier joint : `contenu` est en base64. */
export interface PieceJointe {
  readonly nom: string;
  readonly contenu: string;
}

interface EnvoiModele {
  readonly modele: number;
  readonly a: Destinataire;
  readonly repondreA?: Destinataire;
  readonly params: Record<string, string>;
  readonly piecesJointes?: ReadonlyArray<PieceJointe>;
  /** Délai propre à cet envoi : un fichier joint est plus long à transmettre. */
  readonly delaiMs?: number;
}

export interface ClientBrevo {
  /** Listes d'un contact, ou null s'il est inconnu de Brevo. */
  lireContact(email: string): Promise<{ listes: number[] } | null>;
  /** `creerSeulement` : échoue si le contact existe déjà, au lieu de le modifier. */
  enregistrerContact(contact: { email: string; attributs: Record<string, string>; listes: number[]; creerSeulement?: boolean }): Promise<void>;
  envoyerModele(envoi: EnvoiModele): Promise<void>;
  demanderConfirmation(demande: { email: string; listes: number[]; modele: number; redirection: string }): Promise<void>;
}

/** Échec d'un appel : `statut` vaut null quand Brevo n'a pas répondu (réseau, délai dépassé). */
export class ErreurBrevo extends Error {
  constructor(
    readonly operation: string,
    readonly statut: number | null,
  ) {
    super(`Brevo ${operation} : ${statut ?? 'pas de réponse'}`);
  }
}

const versBrevo = ({ email, nom }: Destinataire) => (nom ? { email, name: nom } : { email });
const sansVides = (attributs: Record<string, string>) => Object.fromEntries(Object.entries(attributs).filter(([, valeur]) => valeur !== ''));

export const creerClientBrevo = ({ cleApi, fetch, delaiMs = 8000 }: { cleApi: string; fetch: Fetch; delaiMs?: number }): ClientBrevo => {
  const requeter = async (operation: string, chemin: string, init: RequestInit, delai = delaiMs): Promise<Response> => {
    try {
      return await fetch(`${API}${chemin}`, {
        ...init,
        headers: { 'api-key': cleApi, 'content-type': 'application/json', accept: 'application/json' },
        signal: AbortSignal.timeout(delai),
      });
    } catch {
      throw new ErreurBrevo(operation, null);
    }
  };
  const appeler = async (operation: string, chemin: string, corps: unknown, delai?: number): Promise<void> => {
    const reponse = await requeter(operation, chemin, { method: 'POST', body: JSON.stringify(corps) }, delai);
    if (!reponse.ok) throw new ErreurBrevo(operation, reponse.status);
  };

  return {
    lireContact: async (email) => {
      const reponse = await requeter('lecture', `/contacts/${encodeURIComponent(email)}`, { method: 'GET' });
      if (reponse.status === 404) return null;
      if (!reponse.ok) throw new ErreurBrevo('lecture', reponse.status);
      const fiche = (await reponse.json().catch(() => null)) as { listIds?: unknown } | null;
      // Réponse inattendue : une erreur, jamais « absent de la liste ».
      if (!Array.isArray(fiche?.listIds)) throw new ErreurBrevo('lecture', null);
      return { listes: fiche.listIds as number[] };
    },
    enregistrerContact: ({ email, attributs, listes, creerSeulement = false }) =>
      appeler('contact', '/contacts', { email, attributes: sansVides(attributs), listIds: listes, updateEnabled: !creerSeulement }),
    envoyerModele: ({ modele, a, repondreA, params, piecesJointes, delaiMs: delai }) =>
      appeler(
        'email',
        '/smtp/email',
        {
          templateId: modele,
          to: [versBrevo(a)],
          ...(repondreA ? { replyTo: versBrevo(repondreA) } : {}),
          params,
          ...(piecesJointes?.length ? { attachment: piecesJointes.map(({ nom, contenu }) => ({ name: nom, content: contenu })) } : {}),
        },
        delai,
      ),
    demanderConfirmation: ({ email, listes, modele, redirection }) =>
      appeler('confirmation', '/contacts/doubleOptinConfirmation', { email, includeListIds: listes, templateId: modele, redirectionUrl: redirection }),
  };
};
