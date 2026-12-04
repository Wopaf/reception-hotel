// Version HTML d'origine des mails (mise en page, couleurs, images, boutons…), pour un affichage fidèle.
// - Nettoyée : scripts, cadres, formulaires, objets, redirections et attributs « on… » sont retirés.
// - Les images jointes au mail (cid:) sont intégrées directement dans la page.
// - Stockée dans un fichier par mail (dossier « mails-html ») pour ne pas alourdir data.json.
// L'affichage se fait ensuite dans un cadre isolé où aucun script ne peut s'exécuter.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseDocument } = require('htmlparser2');
const render = require('dom-serializer').default;

const REMOVE = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base', 'meta', 'link', 'noscript', 'portal', 'template']);
const UNWRAP = new Set(['form']); // on garde le contenu, pas le formulaire
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'background', 'poster', 'xlink:href', 'srcset']);
const MAX_HTML = 1500000; // ~1,5 Mo par mail
const MAX_INLINE_IMG = 2000000; // images jointes de plus de 2 Mo : non intégrées

const safeUrl = (v) => !/^\s*(javascript|vbscript|data:text\/html|file):/i.test(String(v || ''));

function sanitize(html, attachments = []) {
  if (!html) return '';
  const cid = new Map();
  for (const a of attachments) {
    if (!a.contentId || !a.content || a.size > MAX_INLINE_IMG || !/^image\//i.test(a.contentType || '')) continue;
    cid.set(String(a.contentId).replace(/^<|>$/g, ''), `data:${a.contentType};base64,${Buffer.from(a.content).toString('base64')}`);
  }
  const doc = parseDocument(String(html), { decodeEntities: true });
  const walk = (node) => {
    for (const n of [...(node.children || [])]) {
      if (n.type === 'script' || n.type === 'directive' || n.type === 'comment') { removeNode(n); continue; }
      if (n.type === 'style') continue;
      if (n.type !== 'tag') continue;
      const name = n.name.toLowerCase();
      if (REMOVE.has(name)) { removeNode(n); continue; }
      for (const k of Object.keys(n.attribs || {})) {
        const key = k.toLowerCase();
        const v = n.attribs[k];
        if (key.startsWith('on') || key === 'srcdoc' || key === 'formaction' || key === 'http-equiv') { delete n.attribs[k]; continue; }
        if (URL_ATTRS.has(key) && !safeUrl(v)) { delete n.attribs[k]; continue; }
        if (key === 'src' && /^cid:/i.test(v)) {
          const data = cid.get(v.slice(4).replace(/^<|>$/g, ''));
          if (data) n.attribs[k] = data; else delete n.attribs[k];
        }
        if (key === 'style' && /expression\s*\(|javascript:/i.test(v)) delete n.attribs[k];
      }
      // Les liens s'ouvriront toujours via la confirmation de l'application.
      if (name === 'a') delete n.attribs.target;
      walk(n);
      if (UNWRAP.has(name)) unwrap(n);
    }
  };
  walk(doc);
  const out = render(doc, { encodeEntities: 'utf8' });
  return out.length > MAX_HTML ? '' : out;
}

function removeNode(n) {
  const p = n.parent;
  if (!p) return;
  p.children.splice(p.children.indexOf(n), 1);
}
function unwrap(n) {
  const p = n.parent;
  if (!p) return;
  const kids = n.children || [];
  kids.forEach((k) => { k.parent = p; });
  p.children.splice(p.children.indexOf(n), 1, ...kids);
}

class MailHtmlStore {
  constructor(dir) {
    this.dir = path.join(dir, 'mails-html');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  // Nom de fichier stable, conservé sur le mail même si son identifiant change.
  static newKey() { return crypto.randomBytes(12).toString('hex'); }

  file(key) { return path.join(this.dir, `${String(key).replace(/[^a-f0-9]/gi, '')}.html`); }

  // Enregistre la version HTML d'un mail analysé (mailparser). Renvoie la clé, ou '' s'il n'y en a pas.
  saveParsed(parsed) {
    if (!parsed?.html) return '';
    let clean = '';
    try { clean = sanitize(parsed.html, parsed.attachments || []); } catch (_) { return ''; }
    if (!clean.trim()) return '';
    const key = MailHtmlStore.newKey();
    try { fs.writeFileSync(this.file(key), clean, 'utf8'); } catch (_) { return ''; }
    return key;
  }

  load(key) {
    if (!key) return null;
    try { return fs.readFileSync(this.file(key), 'utf8'); } catch (_) { return null; }
  }

  // Retire les images jointes intégrées à la page (données « data: »).
  dropImages(keys) {
    for (const key of new Set(keys.filter(Boolean))) {
      const h = this.load(key);
      if (h && /="data:image\//.test(h)) try { fs.writeFileSync(this.file(key), h.replace(/\s[a-z:]+="data:image\/[^"]*"/gi, ''), 'utf8'); } catch (_) { /* au prochain affichage, rien de grave */ }
    }
  }

  remove(key) {
    if (!key) return;
    try { fs.unlinkSync(this.file(key)); } catch (_) { /* déjà absent */ }
  }

  // Supprime les fichiers qui ne correspondent plus à aucun mail.
  prune(keys) {
    const keep = new Set([...keys].filter(Boolean).map((k) => `${k}.html`));
    let names = [];
    try { names = fs.readdirSync(this.dir); } catch (_) { return; }
    for (const f of names) if (f.endsWith('.html') && !keep.has(f)) { try { fs.unlinkSync(path.join(this.dir, f)); } catch (_) { /* ignoré */ } }
  }
}

module.exports = { sanitize, MailHtmlStore };
