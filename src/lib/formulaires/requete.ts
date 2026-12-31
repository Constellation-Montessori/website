// Contrôles de POST /api/formulaire et POST /api/candidature, dans l'ordre de la spec :
// méthode, origine, taille, configuration, anti-spam, validation, contenu (liens), puis envoi à Brevo.
import { candidaturesConfigurees, estConfiguree, type ConfigBrevo, type ConfigCandidatures } from '../../data/brevo';
import { creerClientBrevo, type Fetch } from '../brevo';
import { origineDuSite } from '../origine';
import { contientLien } from './antispam';
import { validerCandidature, type MotifRefus } from './candidature';
import { envoyerCandidature } from './envoi-candidature';
import { traiter, type Journal } from './traitement';
import { estSpam, valider, type Demande } from './validation';

export const TAILLE_MAX_OCTETS = 16384;
/** CV de 3 Mo en base64 (4 000 000 caractères) et textes, sous la limite de Vercel (4,5 Mo). */
export const TAILLE_MAX_CANDIDATURE = 4_100_000;

interface Dependances {
  readonly cleApi: string | undefined;
  readonly config: ConfigBrevo;
  readonly fetch: Fetch;
  readonly journal: Journal;
}

const repondre = (statut: number, motif?: MotifRefus | 'delai') =>
  Response.json({ ok: statut === 200, ...(motif ? { motif } : {}) }, { status: statut, headers: { 'cache-control': 'no-store', ...(statut === 405 ? { allow: 'POST' } : {}) } });

const lireCorps = async (requete: Request, tailleMax: number): Promise<string | null> => {
  if (Number(requete.headers.get('content-length') ?? 0) > tailleMax) return null;
  const texte = await requete.text();
  return new TextEncoder().encode(texte).length > tailleMax ? null : texte;
};

const lireJson = (texte: string): Record<string, unknown> | null => {
  try {
    const valeur: unknown = JSON.parse(texte);
    return valeur && typeof valeur === 'object' && !Array.isArray(valeur) ? (valeur as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Textes libres de chaque formulaire : un lien y est refusé. */
const textesLibres = (demande: Demande): string[] => {
  if (demande.formulaire === 'contact') return [demande.champs.name, demande.champs.organisation, demande.champs.message];
  if (demande.formulaire === 'inscription') return [demande.champs.parentName, demande.champs.schoolStart, demande.champs.message];
  return [];
};

interface Controles {
  readonly tailleMax: number;
  readonly configuree: boolean;
  /** Nom du formulaire dans les journaux, quand la demande n'est pas encore validée. */
  readonly nom: (corps: Record<string, unknown>) => string;
  readonly journal: Journal;
}

/** Contrôles communs aux deux routes : une réponse si la demande s'arrête là, sinon son contenu. */
const ouvrir = async (requete: Request, { tailleMax, configuree, nom, journal }: Controles): Promise<Response | { origine: string; corps: Record<string, unknown> }> => {
  if (requete.method !== 'POST') return repondre(405);

  const origine = origineDuSite(requete);
  if (!origine) return repondre(403);

  const texte = await lireCorps(requete, tailleMax);
  if (texte === null) return repondre(413);

  if (!configuree) return repondre(503);

  const corps = lireJson(texte);
  if (!corps) return repondre(400);

  if (estSpam(corps.piege, corps.dureeMs)) {
    journal({ formulaire: nom(corps), etape: 'antispam', statut: null });
    return repondre(200);
  }
  return { origine, corps };
};

export const traiterRequete = async (requete: Request, { cleApi, config, fetch, journal }: Dependances): Promise<Response> => {
  const ouverture = await ouvrir(requete, {
    tailleMax: TAILLE_MAX_OCTETS,
    configuree: Boolean(cleApi) && estConfiguree(config),
    nom: (corps) => String(corps.formulaire ?? '?').slice(0, 20),
    journal,
  });
  if (ouverture instanceof Response) return ouverture;
  const { origine, corps } = ouverture;

  const demande = valider(corps.formulaire, corps.champs);
  if (!demande) return repondre(400);

  // Refus expliqué au visiteur (422 et motif), contrairement au champ piège : une personne peut corriger et renvoyer.
  if (textesLibres(demande).some(contientLien)) {
    journal({ formulaire: demande.formulaire, etape: 'refus-lien', statut: null });
    return repondre(422, 'lien');
  }

  const client = creerClientBrevo({ cleApi: cleApi!, fetch });
  return repondre((await traiter(demande, { client, config, origine, journal })) === 'envoye' ? 200 : 502);
};

/** Candidatures et stages. Route à part : la limite de taille d'un CV ne s'applique pas au formulaire des parents. */
export const traiterRequeteCandidature = async (
  requete: Request,
  { cleApi, config, candidatures, fetch, journal, maintenant }: Dependances & { readonly candidatures: ConfigCandidatures; readonly maintenant: Date },
): Promise<Response> => {
  const ouverture = await ouvrir(requete, {
    tailleMax: TAILLE_MAX_CANDIDATURE,
    configuree: Boolean(cleApi) && estConfiguree(config) && candidaturesConfigurees(candidatures),
    nom: () => 'candidature',
    journal,
  });
  if (ouverture instanceof Response) return ouverture;
  const { origine, corps } = ouverture;

  const resultat = validerCandidature(corps.champs);
  if (!resultat) return repondre(400);
  if ('refus' in resultat) {
    journal({ formulaire: 'candidature', etape: `refus-${resultat.refus}`, statut: null });
    return repondre(422, resultat.refus);
  }

  const client = creerClientBrevo({ cleApi: cleApi!, fetch });
  const issue = await envoyerCandidature(resultat.ok, { client, config, candidatures, origine, journal, maintenant });
  if (issue === 'delai') return repondre(504, 'delai');
  return repondre(issue === 'envoye' ? 200 : 502);
};
