// Contrôle d'origine des routes serveur (/api/formulaire, /api/espace-parents) : on n'accepte que les requêtes
// envoyées par une page du site lui-même (protection contre les envois depuis un autre site).

/** Origine de la requête si elle vient du même site (production, prévisualisation Vercel ou localhost), sinon null. */
export const origineDuSite = (requete: Request): string | null => {
  const origine = requete.headers.get('origin');
  if (!origine) return null;
  try {
    return new URL(origine).host === new URL(requete.url).host ? new URL(origine).origin : null;
  } catch {
    return null;
  }
};
