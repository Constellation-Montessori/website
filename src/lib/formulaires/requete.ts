// Contrôles de POST /api/formulaire, dans l'ordre de la spec :
// méthode, origine, taille, configuration, anti-spam, validation, contenu (liens), puis envoi à Brevo.
import { estConfiguree, type ConfigBrevo } from '../../data/brevo';
import { creerClientBrevo, type Fetch } from '../brevo';
import { origineDuSite } from '../origine';
import { contientLien } from './antispam';
import { traiter, type Journal } from './traitement';
import { estSpam, valider, type Demande } from './validation';

export const TAILLE_MAX_OCTETS = 16384;

interface Dependances {
  readonly cleApi: string | undefined;
  readonly config: ConfigBrevo;
  readonly fetch: Fetch;
  readonly journal: Journal;
}

const repondre = (statut: number, motif?: 'lien') =>
  Response.json({ ok: statut === 200, ...(motif ? { motif } : {}) }, { status: statut, headers: { 'cache-control': 'no-store', ...(statut === 405 ? { allow: 'POST' } : {}) } });

const lireCorps = async (requete: Request): Promise<string | null> => {
  if (Number(requete.headers.get('content-length') ?? 0) > TAILLE_MAX_OCTETS) return null;
  const texte = await requete.text();
  return new TextEncoder().encode(texte).length > TAILLE_MAX_OCTETS ? null : texte;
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

export const traiterRequete = async (requete: Request, { cleApi, config, fetch, journal }: Dependances): Promise<Response> => {
  if (requete.method !== 'POST') return repondre(405);

  const origine = origineDuSite(requete);
  if (!origine) return repondre(403);

  const texte = await lireCorps(requete);
  if (texte === null) return repondre(413);

  if (!cleApi || !estConfiguree(config)) return repondre(503);

  const corps = lireJson(texte);
  if (!corps) return repondre(400);

  if (estSpam(corps.piege, corps.dureeMs)) {
    journal({ formulaire: String(corps.formulaire ?? '?').slice(0, 20), etape: 'antispam', statut: null });
    return repondre(200);
  }

  const demande = valider(corps.formulaire, corps.champs);
  if (!demande) return repondre(400);

  // Refus expliqué au visiteur (422 et motif), contrairement au champ piège : une personne peut corriger et renvoyer.
  if (textesLibres(demande).some(contientLien)) {
    journal({ formulaire: demande.formulaire, etape: 'refus-lien', statut: null });
    return repondre(422, 'lien');
  }

  const client = creerClientBrevo({ cleApi, fetch });
  return repondre((await traiter(demande, { client, config, origine, journal })) === 'envoye' ? 200 : 502);
};
