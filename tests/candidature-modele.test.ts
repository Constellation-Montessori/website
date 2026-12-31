// Modèle Brevo « Notification candidature » : produit par « bun docs/modeles-brevo/generer.ts ».
import { expect, test } from 'bun:test';

const modele = await Bun.file('docs/modeles-brevo/notification-candidature.html').text().catch(() => '');

test('affiche toutes les informations envoyées par le site', () => {
  for (const param of ['type', 'nom', 'email', 'telephone', 'structure', 'disponibilites', 'domaine', 'lien', 'cv', 'fiche', 'message', 'lettre']) {
    expect(modele).toContain(`{{ params.${param} }}`);
  }
});

test('met en garde contre le fichier et rappelle les vérifications', () => {
  expect(modele).toContain('CV envoyé par un inconnu : ouvrez-le dans l’aperçu de Gmail, sans le télécharger');
  expect(modele).toContain('Avant toute venue à l’école, vérifiez l’identité, les diplômes et l’honorabilité');
});

test('ne place aucune valeur du visiteur dans une balise', () => {
  expect(modele).not.toBe('');
  expect(modele).not.toMatch(/<[^>]*params\./);
});
