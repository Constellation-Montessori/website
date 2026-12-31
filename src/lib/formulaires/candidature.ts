// Contrôle d'une candidature ou d'une demande de stage reçue par /api/candidature.
// Règles et consignes pour l'école : docs/formulaires-brevo.md (« Candidatures et stages »).
import { z } from 'astro/zod';
import { contientLien } from './antispam';
import { caseLettre, email, ligneFacultative, ligneRequise, LIMITES, requis } from './validation';

/** Taille maximale du CV, en octets (3 Mo). */
export const CV_TAILLE_MAX = 3_000_000;
export const LIEN_MAX = 300;

/** Cases de contact-petons.astro, avec leur libellé. */
export const DISPONIBILITES = {
  ponctuel: 'Un remplacement d’un ou deux jours',
  semaines: 'Un remplacement de plusieurs jours ou semaines',
  regulier: 'Une collaboration régulière, à temps partiel ou à temps plein',
} as const;
export type Disponibilite = keyof typeof DISPONIBILITES;

/** Refus expliqués au visiteur (textes : FormSubmitScript.astro). */
export const MOTIFS_REFUS = ['lien', 'lien-profil', 'cv-type', 'cv-taille', 'cv-chiffre'] as const;
export type MotifRefus = (typeof MOTIFS_REFUS)[number];

export interface Candidature {
  readonly name: string;
  readonly email: string;
  readonly phone: string;
  readonly organisation: string;
  readonly subject: 'candidature' | 'stage';
  readonly message: string;
  readonly newsletter: boolean;
  readonly disponibilites: ReadonlyArray<Disponibilite>;
  /** `domaine` est le vrai domaine visité : il est affiché à l'école à côté de l'adresse. */
  readonly lien: { readonly domaine: string; readonly adresse: string } | null;
  /** Contenu du PDF en base64. Le nom donné par le visiteur n'est jamais conservé. */
  readonly cv: string | null;
}

/** Lien de profil : une seule adresse en https, sans identifiant (linkedin.com@pirate.ru), port ni adresse IP. */
export const controlerLien = (texte: string): Candidature['lien'] | 'lien-profil' => {
  if (texte === '') return null;
  if (texte.length > LIEN_MAX || /\s/.test(texte)) return 'lien-profil';
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(texte) ? texte : `https://${texte}`);
  } catch {
    return 'lien-profil';
  }
  const domaine = url.hostname;
  const adresseIp = domaine.startsWith('[') || /^[\d.]+$/.test(domaine);
  const admis = url.protocol === 'https:' && !url.username && !url.password && !url.port && !adresseIp && domaine.includes('.');
  return admis ? { domaine, adresse: url.href } : 'lien-profil';
};

/**
 * CV : un PDF, vérifié par son extension et son en-tête. Un PDF chiffré est refusé, car la messagerie
 * de l'école ne peut pas l'analyser. Ce contrôle ne remplace pas un antivirus (consignes : docs/formulaires-brevo.md).
 */
export const controlerCv = (cv: { nom: string; contenu: string } | null): { contenu: string } | { refus: MotifRefus } | null => {
  if (!cv) return null;
  const { nom, contenu } = cv;
  if (!/\.pdf$/i.test(nom) || contenu.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(contenu)) return { refus: 'cv-type' };
  const octets = Buffer.from(contenu, 'base64');
  if (octets.length > CV_TAILLE_MAX) return { refus: 'cv-taille' };
  if (octets.subarray(0, 5).toString('latin1') !== '%PDF-') return { refus: 'cv-type' };
  // Dans un PDF, « /Encrypt » peut aussi s'écrire avec des codes : « /#45ncrypt ».
  const texte = octets.toString('latin1').replace(/#([0-9a-f]{2})/gi, (_code, hexa: string) => String.fromCharCode(Number.parseInt(hexa, 16)));
  if (texte.includes('/Encrypt')) return { refus: 'cv-chiffre' };
  return { contenu };
};

const schema = z
  .object({
    name: ligneRequise(LIMITES.contact.name),
    email: email(LIMITES.contact.email),
    phone: ligneFacultative(LIMITES.contact.phone),
    organisation: ligneFacultative(LIMITES.contact.organisation),
    subject: z.enum(['candidature', 'stage']),
    message: requis(LIMITES.contact.message),
    newsletter: caseLettre,
    // Longueur contrôlée avant Zod : il crée une erreur par élément, même avec .max(), et une liste de
    // 4 Mo occupait plus d'un Go de mémoire.
    disponibilites: z.preprocess(
      (valeur) => (Array.isArray(valeur) && valeur.length > Object.keys(DISPONIBILITES).length ? null : valeur),
      z.array(z.enum(Object.keys(DISPONIBILITES) as [Disponibilite, ...Disponibilite[]])).default([]),
    ),
    lien: z.string().trim().default(''),
    cv: z.object({ nom: z.string(), contenu: z.string() }).nullable().default(null),
  })
  .refine(({ subject, disponibilites }) => subject === 'candidature' || disponibilites.length === 0)
  .refine(({ disponibilites }) => new Set(disponibilites).size === disponibilites.length);

/** Candidature nettoyée, refus à expliquer au visiteur, ou null si la demande est invalide. */
export const validerCandidature = (champs: unknown): { ok: Candidature } | { refus: MotifRefus } | null => {
  const resultat = schema.safeParse(champs);
  if (!resultat.success) return null;
  const { lien: texteLien, cv: fichier, ...reste } = resultat.data;
  if ([reste.name, reste.phone, reste.organisation, reste.message].some(contientLien)) return { refus: 'lien' };
  const lien = controlerLien(texteLien);
  if (lien === 'lien-profil') return { refus: lien };
  const cv = controlerCv(fichier);
  if (cv && 'refus' in cv) return cv;
  return { ok: { ...reste, lien, cv: cv?.contenu ?? null } };
};
