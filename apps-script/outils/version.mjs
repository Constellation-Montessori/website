// Écrit dist/Version.js : l'empreinte du code compilé (VERSION_CODE), après tsc.
// Le même calcul tourne au build d'Apps Script (npm run build, avant clasp push) et au build du site
// (bun run build:apps-script) : si les deux codes diffèrent, le site le signale dans ses journaux
// (modèle hybride, voir docs/espace-parents.md à la racine du dépôt).
// Les fins de ligne sont ignorées (le build Windows écrit des CRLF, Vercel des LF).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const hash = crypto.createHash('sha256');
for (const nom of fs.readdirSync(dist).filter((f) => f.endsWith('.js') && f !== 'Version.js').sort()) {
  hash.update(`${nom}\n${fs.readFileSync(path.join(dist, nom), 'utf8').replace(/\r/g, '')}\n`);
}
const version = hash.digest('hex').slice(0, 16);
fs.writeFileSync(path.join(dist, 'Version.js'), `// Écrit par outils/version.mjs au build : ne pas modifier.\nvar VERSION_CODE = '${version}';\n`);
console.log(`VERSION_CODE = ${version}`);
