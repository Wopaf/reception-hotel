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
  'folder-open', 'folder-plus', 'minus', 'inbox', 'mail-plus', 'chevron-right', 'external-link', 'chevron-left', 'calendar-days', 'shield-alert', 'archive-restore', 'search',
  'bold', 'italic', 'underline', 'strikethrough', 'list', 'list-ordered', 'indent-decrease', 'indent-increase', 'link', 'remove-formatting', 'undo-2', 'redo-2', 'image',
  'scissors', 'clipboard-paste', 'text-select', 'book-plus', 'image-down',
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
