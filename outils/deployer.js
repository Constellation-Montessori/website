/**
 * Met à jour la Web App déjà publiée, sans changer son URL.
 *
 * L'URL …/exec (derrière le bouton « Espace parents » et le QR code) est liée
 * à un déploiement. On met donc toujours à jour ce même déploiement,
 * dont l'ID est noté dans .clasp.json (clé « deploymentId »).
 * Pour le retrouver : npx clasp list-deployments (celui qui n'est pas @HEAD).
 *
 * Usage : npm run deploy -- "description de la version"   (description facultative)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const fichier = path.join(__dirname, '..', '.clasp.json');
const config = JSON.parse(fs.readFileSync(fichier, 'utf8'));
const id = config.deploymentId;
if (!id || id.startsWith('COLLER_ICI')) {
  console.error('Pas de « deploymentId » dans .clasp.json.\n' +
    'Lancez npx clasp list-deployments, puis copiez l\'ID du déploiement (pas celui @HEAD) dans .clasp.json.\n' +
    'Rien n\'a été déployé, pour ne pas créer une nouvelle URL.');
  process.exit(1);
}

const description = process.argv.slice(2).join(' ') || new Date().toISOString().slice(0, 10);
execFileSync('npx', ['clasp', 'deploy', '-i', id, '--description', description], { stdio: 'inherit' });
