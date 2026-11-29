// Publie une nouvelle version de l'application sur GitHub.
//
//   npm run release            → version corrective   (1.0.0 → 1.0.1)
//   npm run release -- minor   → nouvelle fonctionnalité (1.0.1 → 1.1.0)
//   npm run release -- major   → grosse refonte        (1.1.0 → 2.0.0)
//   npm run release -- current → republie la version actuelle sans la changer
//
// Avant de lancer : décrivez les nouveautés dans release-notes.md.
// Les applications installées verront la pastille « Mise à jour » dans les 4 heures
// (ou tout de suite via Paramètres → Rechercher une mise à jour).
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const run = (cmd, opts = {}) => execSync(cmd, { cwd: root, stdio: 'inherit', ...opts });
const out = (cmd) => execSync(cmd, { cwd: root, encoding: 'utf8' }).trim();
const fail = (msg) => { console.error('\n✖ ' + msg + '\n'); process.exit(1); };

const type = process.argv[2] || 'patch';
if (!['patch', 'minor', 'major', 'current'].includes(type)) fail(`Type inconnu « ${type} » : utilisez patch, minor, major ou current.`);

// 1. Notes de version
const notesFile = path.join(root, 'release-notes.md');
const notes = fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8').trim() : '';
if (!notes || /A COMPLETER|À COMPLÉTER/i.test(notes)) fail('Décrivez d\'abord les nouveautés dans release-notes.md.');

// 2. Accès GitHub
let token;
try { token = out('gh auth token'); } catch { fail('Connectez-vous à GitHub avec : gh auth login'); }

// 3. Numéro de version
if (type !== 'current') run(`npm version ${type} --no-git-tag-version`, { stdio: 'ignore' });
const version = require(path.join(root, 'package.json')).version;
console.log(`\n▶ Publication de la version ${version}\n`);

// 4. Enregistrement dans git et envoi sur GitHub
run('git add -A');
if (out('git status --porcelain')) run(`git commit -q -m "Version ${version}"`);
if (!out(`git tag --list v${version}`)) run(`git tag v${version}`);
run('git push -q');
run('git push -q --tags');

// 5. Création de la « Release » en brouillon AVANT la construction.
//    Sinon electron-builder envoie les fichiers en parallèle et peut créer deux releases.
const repo = require(path.join(root, 'package.json')).build.publish[0];
const slug = `${repo.owner}/${repo.repo}`;
const exists = (() => { try { out(`gh release view v${version} -R ${slug} --json tagName`); return true; } catch { return false; } })();
if (exists) run(`gh release edit v${version} -R ${slug} --draft --notes-file release-notes.md`, { stdio: 'ignore' });
else run(`gh release create v${version} -R ${slug} --draft --title "${version}" --notes-file release-notes.md`, { stdio: 'ignore' });

// 6. Construction de l'installateur et envoi des fichiers dans le brouillon
//    Construit dans dist/publication : l'application lancée depuis dist/win-unpacked n'est pas touchée
//    (elle peut rester ouverte pendant la publication).
run('npx electron-builder --win --publish always --config.directories.output=dist/publication', { env: { ...process.env, GH_TOKEN: token } });

// 7. Vérification puis publication du brouillon
const assets = JSON.parse(out(`gh release view v${version} -R ${slug} --json assets`)).assets.map((a) => a.name);
if (!assets.includes('latest.yml') || !assets.some((a) => a.endsWith('.exe'))) {
  fail(`Fichiers manquants dans la release (${assets.join(', ')}). Elle reste en brouillon : relancez « npm run release -- current ».`);
}
run(`gh release edit v${version} -R ${slug} --draft=false --latest`, { stdio: 'ignore' });
console.log(`\n✔ Version ${version} publiée : https://github.com/${slug}/releases/tag/v${version}\n`);
