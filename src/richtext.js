// Transforme le HTML d'un mail en une mise en forme simple et sûre : texte, retours à la ligne,
// gras, italique et liens. Tout le reste (images, styles, scripts, formulaires…) est ignoré.
// Le résultat ne contient que les balises <b>, <i> et <a class="mail-link" data-href="…">.
const { parseDocument } = require('htmlparser2');

const SKIP = new Set(['style', 'script', 'head', 'title', 'meta', 'link', 'noscript', 'template', 'svg', 'object', 'iframe', 'button', 'select', 'input', 'textarea']);
const BLOCK = new Set(['p', 'div', 'table', 'tr', 'ul', 'ol', 'blockquote', 'section', 'article', 'header', 'footer', 'center', 'pre', 'form', 'dl', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'address', 'figure', 'main', 'nav', 'aside']);
const PARA = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'table', 'ul', 'ol']);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const LIMIT = 60000;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeHref = (h) => {
  const v = String(h || '').trim();
  return /^(https?:|mailto:)/i.test(v) ? v : '';
};
// Adresses web écrites en clair dans le texte → liens.
const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;
const linkify = (escaped) => escaped.replace(URL_RE, (u) => `<a class="mail-link" href="#" data-href="${u}">${u}</a>`);

function htmlToRich(html) {
  if (!html) return '';
  const doc = parseDocument(String(html), { decodeEntities: true });
  let out = '';
  let nl = 0; // retours à la ligne en attente
  let lineStart = true;
  let stop = false;

  const flush = () => {
    if (nl && out) { out += '\n'.repeat(nl); lineStart = true; }
    nl = 0;
  };
  const newline = (n) => { if (out) nl = Math.max(nl, n); };
  const text = (t, ctx) => {
    let s = t.replace(/ /g, ' ');
    if (!ctx.pre) s = s.replace(/\s+/g, ' ');
    if (lineStart || nl) s = s.replace(/^ +/, '');
    if (!s) return;
    flush();
    out += ctx.link ? esc(s) : linkify(esc(s));
    lineStart = s.endsWith('\n');
    if (out.length > LIMIT) stop = true;
  };
  const styleOf = (node) => String(node.attribs?.style || '').toLowerCase();

  const walk = (node, ctx) => {
    if (stop) return;
    if (node.type === 'text') return text(node.data, ctx);
    if (node.type === 'script' || node.type === 'style' || node.type === 'comment' || node.type === 'directive') return;
    if (node.type !== 'tag' && node.type !== 'root') {
      if (node.children) node.children.forEach((c) => walk(c, ctx));
      return;
    }
    const name = (node.name || '').toLowerCase();
    if (SKIP.has(name)) return;
    if (name === 'br') { flush(); out += '\n'; lineStart = true; return; }
    if (name === 'img') return;
    const style = styleOf(node);
    const bold = !ctx.bold && (name === 'b' || name === 'strong' || HEADINGS.has(name) || /font-weight\s*:\s*(bold|[6-9]00)/.test(style));
    const italic = !ctx.italic && (name === 'i' || name === 'em' || /font-style\s*:\s*italic/.test(style));
    const href = name === 'a' && !ctx.link ? safeHref(node.attribs?.href) : '';
    if (BLOCK.has(name)) newline(PARA.has(name) ? 2 : 1);
    if (name === 'li') { newline(1); flush(); out += '• '; lineStart = false; }
    if (name === 'td' || name === 'th') { if (!lineStart) out += ' '; }
    const next = { ...ctx, pre: ctx.pre || name === 'pre', bold: ctx.bold || bold, italic: ctx.italic || italic, link: ctx.link || !!href };
    let open = '';
    let close = '';
    if (href) { open += `<a class="mail-link" href="#" data-href="${esc(href)}">`; close = '</a>' + close; }
    if (bold) { open += '<b>'; close = '</b>' + close; }
    if (italic) { open += '<i>'; close = '</i>' + close; }
    if (open) { flush(); out += open; }
    (node.children || []).forEach((c) => walk(c, next));
    if (close) out += close;
    if (BLOCK.has(name) || name === 'li') newline(PARA.has(name) ? 2 : 1);
  };
  walk(doc, { pre: false, bold: false, italic: false, link: false });
  return out
    .replace(/<(b|i)><\/\1>/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// HTML écrit dans l'éditeur de l'application → HTML de mail sûr : seulement texte, retours à la ligne,
// gras, italique, souligné, barré, listes et liens (http, https, mailto).
const MAIL_TAGS = { b: 'b', strong: 'b', i: 'i', em: 'i', u: 'u', s: 's', strike: 's', del: 's', ul: 'ul', ol: 'ol', li: 'li', div: 'div', p: 'div' };
function sanitizeMailHtml(html) {
  if (!html) return '';
  const doc = parseDocument(String(html), { decodeEntities: true });
  const walk = (node) => (node.children || []).map((n) => {
    if (n.type === 'text') return esc(n.data);
    if (n.type !== 'tag') return '';
    const name = n.name.toLowerCase();
    if (name === 'br') return '<br>';
    const inner = walk(n);
    if (name === 'a') {
      const href = safeHref(n.attribs?.href);
      return href ? `<a href="${esc(href)}" style="color:#1f5fbf;text-decoration:underline">${inner}</a>` : inner;
    }
    const tag = MAIL_TAGS[name];
    if (!tag) return inner;
    if (tag === 'div') return `<div>${inner || '<br>'}</div>`;
    if (tag === 'ul' || tag === 'ol') return `<${tag} style="margin:6px 0;padding-left:24px">${inner}</${tag}>`;
    return `<${tag}>${inner}</${tag}>`;
  }).join('');
  return walk(doc).slice(0, 200000);
}

module.exports = { htmlToRich, sanitizeMailHtml };
