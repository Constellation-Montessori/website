// Liens de l'Accueil de l'Espace parents (Slack, documents de l'association…).
//
// Ils ne sont envoyés qu'aux personnes connectées : seul le relais (relais.ts, fonction serveur Vercel) importe
// ce fichier. Ne jamais l'importer depuis une page ou un composant, sinon les liens deviendraient publics
// (tests/espace-parents-page.test.ts le vérifie).
//
// Chaque rubrique est une carte de l'Accueil : avec un seul lien, la carte l'ouvre directement ;
// avec plusieurs, elle ouvre la liste des liens.
// Pour ajouter un lien : une ligne { titre, url } dans la bonne rubrique (url complète en https://).
// Un lien sans adresse n'est pas affiché ; une rubrique sans lien affiché devient une carte « Bientôt disponible ».

export interface Lien {
  readonly titre: string;
  readonly url: string;
  /** Petite précision affichée après le titre (ex. « PDF »). */
  readonly detail?: string;
}

export interface Rubrique {
  readonly emoji: string;
  /** Logo affiché à la place de l'emoji sur la carte de l'Accueil (logos connus : voir ICONES dans src/scripts/espace-parents.js). */
  readonly icone?: "slack";
  readonly titre: string;
  readonly description: string;
  readonly liens: ReadonlyArray<Lien>;
}

export const rubriques: ReadonlyArray<Rubrique> = [
  {
    emoji: "💬",
    icone: "slack",
    titre: "Slack de l’école",
    description:
      "Les échanges entre parents et avec l’équipe, par cercle et par sujet.",
    liens: [
      {
        titre: "Ouvrir Slack",
        url: "https://ecolelespetons.slack.com",
      },
    ],
  },
  {
    emoji: "🌳",
    titre: "Gouvernance",
    description: "Le fonctionnement de l’association et la carte des cercles.",
    liens: [
      // À COMPLÉTER : adresse de la page ou du document.
      { titre: "Gouvernance et carte des cercles", url: "" },
    ],
  },
  {
    emoji: "📚",
    titre: "Documents",
    description: "Statuts, règlement intérieur et chartes.",
    liens: [
      // À COMPLÉTER : adresses des documents (PDF ou Google Drive en partage restreint).
      { titre: "Statuts de l’association", url: "", detail: "PDF" },
      { titre: "Règlement intérieur", url: "", detail: "PDF" },
      { titre: "Chartes", url: "" },
      {
        titre: "Dossier partagé de l’association",
        url: "",
        detail: "Google Drive",
      },
    ],
  },
];

/** Les rubriques prêtes à afficher : seulement les liens en https:// (une rubrique sans lien s'affiche « Bientôt disponible »). */
export const rubriquesAffichees = (
  toutes: ReadonlyArray<Rubrique> = rubriques,
): Rubrique[] =>
  toutes.map((r) => ({
    ...r,
    liens: r.liens.filter((l) => /^https:\/\/\S+$/.test(l.url)),
  }));
