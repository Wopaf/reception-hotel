// Génère renderer/js/icons.js à partir des pictogrammes Lucide (licence ISC).
// Pour ajouter un pictogramme : ajoutez son nom ci-dessous (voir https://lucide.dev/icons),
// puis lancez `npm run icons`.
const fs = require('fs');
const path = require('path');

const NAMES = [
  'concierge-bell', 'refresh-cw', 'refresh-ccw', 'layout-dashboard', 'mail', 'tags', 'notebook-pen', 'file-text',
  'alarm-clock', 'list-checks', 'package-search', 'luggage', 'wrench', 'book-user', 'lightbulb', 'banknote',
  'calculator', 'settings', 'reply', 'arrow-left-right', 'chevron-up', 'chevron-down', 'triangle-alert', 'ban',
  'hand', 'pencil', 'check', 'x', 'arrow-right', 'globe', 'party-popper', 'landmark', 'hotel', 'thumbs-up', 'user',
  'users', 'coins', 'database', 'copy', 'paperclip', 'phone', 'package', 'repeat', 'volume-2', 'bell', 'spell-check',
  'flame', 'clock', 'printer', 'trash-2', 'car-taxi-front', 'bed-double', 'brush', 'circle', 'plus', 'send',
  'download', 'sparkles', 'circle-check', 'rotate-cw', 'info', 'eye', 'ellipsis', 'arrow-left', 'chevrons-up-down', 'archive', 'calendar',
  'folder-open', 'folder-plus', 'minus', 'inbox', 'mail-plus', 'chevron-right', 'history', 'sticky-note', 'keyboard', 'star', 'type', 'file', 'file-image', 'file-spreadsheet', 'file-archive', 'file-audio', 'file-video', 'log-out', 'upload', 'volume-2', 'corner-down-right', 'bell-ring', 'cloud', 'cloud-off', 'external-link', 'chevron-left', 'calendar-days', 'shield-alert', 'archive-restore', 'search',
  'bold', 'italic', 'underline', 'strikethrough', 'list', 'list-ordered', 'indent-decrease', 'indent-increase', 'link', 'remove-formatting', 'undo-2', 'redo-2', 'image',
  'scissors', 'clipboard-paste', 'text-select', 'book-plus', 'image-down', 'grip-vertical', 'app-window', 'folder', 'wifi-off', 'file-down',
  'zoom-in', 'zoom-out', 'move-horizontal', 'shirt', 'footprints', 'smartphone', 'plug-zap', 'laptop', 'tablet', 'headphones', 'glasses', 'key', 'wallet', 'credit-card', 'briefcase', 'gem', 'watch', 'book', 'id-card', 'umbrella', 'toy-brick', 'pill', 'spray-can', 'camera', 'glass-water', 'backpack', 'shopping-bag', 'gamepad-2', 'cable', 'pen-line', 'undo-2', 'pin', 'pin-off', 'funnel-x', 'lock', 'shield-check',
  'user-check', 'baseline', 'highlighter', 'text-align-start', 'text-align-center', 'text-align-end', 'text-align-justify', 'text-quote', 'separator-horizontal', 'unlink',
];

const dir = path.join(__dirname, '..', 'node_modules', 'lucide-static', 'icons');
const icons = {};
for (const name of NAMES) {
  const svg = fs.readFileSync(path.join(dir, name + '.svg'), 'utf8');
  icons[name] = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).replace(/\s*\n\s*/g, '').trim();
}

const out = `/* Pictogrammes Lucide (https://lucide.dev), licence ISC. Fichier généré par scripts/build-icons.js. */
window.ICONS = ${JSON.stringify(icons, null, 0).replace(/","/g, '",\n  "')};
`;
fs.writeFileSync(path.join(__dirname, '..', 'renderer', 'js', 'icons.js'), out);
console.log(`${NAMES.length} pictogrammes écrits dans renderer/js/icons.js`);

// Bibliothèque complète (choix du pictogramme d'un raccourci) : chargée seulement quand on en a besoin.
// Chaque entrée : [nom, dessin, mots-clés anglais].
const tags = require(path.join(__dirname, '..', 'node_modules', 'lucide-static', 'tags.json'));
const all = [];
for (const name of Object.keys(tags)) {
  const file = path.join(dir, name + '.svg');
  if (!fs.existsSync(file)) continue;
  const svg = fs.readFileSync(file, 'utf8');
  const inner = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).replace(/\s*\n\s*/g, '').trim();
  all.push([name, inner, (tags[name] || []).join(' ')]);
}
fs.writeFileSync(path.join(__dirname, '..', 'renderer', 'js', 'icons-all.js'),
  `/* Tous les pictogrammes Lucide (https://lucide.dev), licence ISC. Fichier généré par scripts/build-icons.js. */\nwindow.ICONS_ALL = ${JSON.stringify(all)};\n`);
console.log(`${all.length} pictogrammes écrits dans renderer/js/icons-all.js`);
