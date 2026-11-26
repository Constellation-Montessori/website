/**
 * Copie src/index.html dans dist/ en y intégrant le logo.
 *
 * Apps Script ne sert qu'un seul fichier HTML : pas de fichier image à côté.
 * Le logo (assets/logo.jpg) est donc inséré directement dans la page,
 * à la place du repère {{LOGO}}, sous forme de « data URI ».
 * Pour changer de logo : remplacer assets/logo.jpg, puis npm run build.
 */
const fs = require('fs');
const path = require('path');

const racine = path.join(__dirname, '..');
const logo = fs.readFileSync(path.join(racine, 'assets', 'logo.jpg')).toString('base64');
const page = fs.readFileSync(path.join(racine, 'src', 'index.html'), 'utf8');
if (!page.includes('{{LOGO}}')) throw new Error('Repère {{LOGO}} introuvable dans src/index.html');

fs.writeFileSync(path.join(racine, 'dist', 'index.html'), page.split('{{LOGO}}').join(`data:image/jpeg;base64,${logo}`));
console.log(`dist/index.html construit (logo : ${Math.round(logo.length / 1024)} Ko).`);
