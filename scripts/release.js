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

// 5. Construction de l'installateur et publication de la « Release » GitHub
run('npx electron-builder --win --publish always', { env: { ...process.env, GH_TOKEN: token } });

const repo = require(path.join(root, 'package.json')).build.publish[0];
console.log(`\n✔ Version ${version} publiée : https://github.com/${repo.owner}/${repo.repo}/releases/tag/v${version}\n`);
