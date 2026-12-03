// Page /espace-parents : réservée aux familles (rien de privé dans le HTML publié), absente des moteurs de recherche,
// présente dans le menu. Lancer « bun run build » avant.
import { expect, test } from 'bun:test';
import { chargerHtml, DOSSIER_PAGES } from './outils/html';
import { rubriques } from '../src/lib/espace-parents/liens';

const page = await chargerHtml(`${DOSSIER_PAGES}/espace-parents.html`);

test('la page n’est pas indexée, ni dans le sitemap', async () => {
  expect(page.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex');
  expect(await Bun.file(`${DOSSIER_PAGES}/sitemap.xml`).text()).not.toContain('espace-parents');
});

test('« Espace parents » est dans le menu de chaque page', async () => {
  const accueil = await chargerHtml(`${DOSSIER_PAGES}/index.html`);
  expect(accueil.querySelectorAll('a[href="espace-parents"]').length).toBeGreaterThan(0);
});

test('le HTML publié ne contient que l’écran de connexion et l’appli vide', () => {
  expect(page.querySelector('#ecran-connexion form#form-telephone')).not.toBeNull();
  expect(page.querySelector('#hub-cartes')?.innerHTML.trim()).toBe('');
  expect(page.querySelector('#liens-liste')?.innerHTML.trim()).toBe('');
});

test('aucun lien de l’Accueil (Slack, documents) n’est publié en dehors de la fonction serveur', async () => {
  const adresses = rubriques.flatMap((r) => r.liens.map((l) => l.url)).filter((url) => url !== '');
  const fichiers = [...new Bun.Glob('**/*.{html,js,css,txt,xml,json}').scanSync(DOSSIER_PAGES)];
  for (const fichier of fichiers) {
    const texte = await Bun.file(`${DOSSIER_PAGES}/${fichier}`).text();
    for (const url of adresses) expect({ fichier, publie: texte.includes(url) }).toEqual({ fichier, publie: false });
  }
  // Seul le relais importe les liens : jamais une page, un composant ou un script de page.
  for (const fichier of new Bun.Glob('src/{pages,components,scripts}/**/*.{astro,ts,js}').scanSync('.')) {
    if (fichier.replace(/\\/g, '/') === 'src/pages/api/espace-parents.ts') continue;
    expect({ fichier, importe: (await Bun.file(fichier).text()).includes('espace-parents/liens') }).toEqual({ fichier, importe: false });
  }
});

test('le script de la page ne parle qu’au relais du site (plus de google.script.run, aucun jeton gardé)', async () => {
  const script = await Bun.file('src/scripts/espace-parents.js').text();
  expect(script).toContain("const API = '/api/espace-parents';");
  expect(script).not.toContain('google.script');
  expect(script).not.toContain('petons.jeton');
  expect(script).not.toContain('document.cookie');
});
