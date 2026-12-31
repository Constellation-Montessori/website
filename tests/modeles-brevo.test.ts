// Le site envoie les textes des visiteurs tels quels : c'est Brevo qui neutralise le HTML des `params`.
// Un filtre comme « | safe » dans un modèle désactiverait cette protection.
import { expect, test } from 'bun:test';
import { Glob } from 'bun';

const fichiers = [...new Glob('*.html').scanSync('docs/modeles-brevo')];

test('les modèles sont trouvés', () => expect(fichiers.length).toBeGreaterThanOrEqual(6));

test.each(fichiers)('%s affiche les params sans filtre', async (fichier) => {
  const modele = await Bun.file(`docs/modeles-brevo/${fichier}`).text();
  for (const variable of modele.match(/\{\{.*?\}\}/g) ?? []) expect(variable).toMatch(/^\{\{ params\.\w+ \}\}$/);
  expect(modele).not.toContain('{%');
});
