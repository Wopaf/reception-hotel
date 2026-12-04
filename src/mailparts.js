// Lecture d'un mail partie par partie (IMAP BODYSTRUCTURE).
// Seuls les en-têtes et le texte sont demandés au serveur : les pièces jointes n'en sortent pas (on ne lit que leur nom et leur taille).
// Le mail est reconstitué sans elles, puis analysé normalement par mailparser.
const { simpleParser } = require('mailparser');
const { safeName } = require('./attachments');

const MAX_TEXT = 3 * 1024 * 1024; // par partie de texte
const MAX_INLINE = 3 * 1024 * 1024; // image intégrée au texte (logo, signature)
const MAX_PREVIEW = 35 * 1024 * 1024; // pièce jointe affichée (taille encodée)
const EXT = { 'application/pdf': 'pdf', 'text/calendar': 'ics', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'text/plain': 'txt', 'text/html': 'html', 'message/rfc822': 'eml' };

const nameOf = (n) => n.dispositionParameters?.filename || n.parameters?.name || '';
const isText = (n) => /^text\/(plain|html)$/.test(n.type || '') && n.disposition !== 'attachment' && !nameOf(n);
const isInlineImage = (n) => /^image\//.test(n.type || '') && !!n.id && n.disposition !== 'attachment';

// Parties d'un mail : { files } = vraies pièces jointes [{ part, name, size, type }].
function split(root) {
  const files = [];
  const walk = (n) => {
    if (/^multipart\//.test(n.type || '')) return (n.childNodes || []).forEach(walk);
    if (isText(n) || isInlineImage(n) || /^application\/(pgp|pkcs7|x-pkcs7)-signature$/.test(n.type || '')) return;
    const i = files.length + 1;
    files.push({
      part: n.part || '', encoding: n.encoding || '',
      name: safeName(nameOf(n) || `piece-jointe-${i}${EXT[n.type] ? '.' + EXT[n.type] : ''}`),
      size: n.encoding === 'base64' ? Math.floor((n.size || 0) * 0.73) : n.size || 0, // taille réelle, approchée
      type: n.type || '',
    });
  };
  if (root) walk(root);
  return files;
}

const clean = (s) => String(s || '').replace(/[\r\n"\\]/g, '');
const bodyKey = (part) => part || 'text'; // mail d'une seule partie

// Reconstitue le mail avec les seules parties lues, dans la même structure (texte / HTML / images intégrées).
function rebuild(headers, root, get) {
  const out = [];
  const raw = (headers ? headers.toString('latin1') : '').replace(/\r\n[ \t]+/g, (m) => '\u0000' + m);
  for (const line of raw.split(/(?<!\u0000)\r\n/)) if (line && !/^(content-|mime-version)/i.test(line)) out.push(line.replace(/\u0000/g, ''));
  out.push('MIME-Version: 1.0');
  let n = 0;
  const node = (x) => {
    if (/^multipart\//.test(x.type || '')) {
      const kids = (x.childNodes || []).map(node).filter(Boolean);
      if (!kids.length) return '';
      const b = `=_rh_${++n}_${Math.random().toString(36).slice(2)}`;
      return `Content-Type: ${clean(x.type)}; boundary="${b}"\r\n\r\n${kids.map((k) => `--${b}\r\n${k}\r\n`).join('')}--${b}--\r\n`;
    }
    const body = get(x);
    if (!body) return '';
    return [`Content-Type: ${clean(x.type)}${x.parameters?.charset ? `; charset="${clean(x.parameters.charset)}"` : ''}${/flowed/i.test(x.parameters?.format || '') ? `; format=flowed${/yes/i.test(x.parameters.delsp || '') ? '; delsp=yes' : ''}` : ''}`,
      x.encoding ? `Content-Transfer-Encoding: ${clean(x.encoding)}` : '',
      x.id ? `Content-ID: ${clean(x.id)}` : '',
      isInlineImage(x) ? 'Content-Disposition: inline' : ''].filter(Boolean).join('\r\n') + `\r\n\r\n${body.toString('latin1')}`;
  };
  return Buffer.from(`${out.join('\r\n')}\r\n${(root && node(root)) || 'Content-Type: text/plain\r\n\r\n'}`, 'latin1');
}

// Lit des mails du dossier ouvert, sans leurs pièces jointes : [{ uid, internalDate, parsed, files }].
// inline : avec les images intégrées au texte (affichage d'un mail, en mémoire).
async function readMails(client, uids, { inline = false } = {}) {
  const raw = await client.fetchAll([].concat(uids).join(','), { uid: true, headers: true, bodyStructure: true, internalDate: true }, { uid: true });
  const out = [];
  for (const msg of raw) {
    const want = [];
    const walk = (n) => {
      if (/^multipart\//.test(n.type || '')) return (n.childNodes || []).forEach(walk);
      if (isText(n)) want.push({ key: bodyKey(n.part), start: 0, maxLength: MAX_TEXT });
      else if (inline && isInlineImage(n) && (n.size || 0) <= MAX_INLINE) want.push(bodyKey(n.part));
    };
    if (msg.bodyStructure) walk(msg.bodyStructure);
    const got = want.length ? await client.fetchOne(String(msg.uid), { uid: true, bodyParts: want }, { uid: true }) : null;
    if (want.length && !got) continue; // supprimé entre-temps
    const parts = got?.bodyParts || new Map();
    const parsed = await simpleParser(rebuild(msg.headers, msg.bodyStructure, (n) => parts.get(bodyKey(n.part)))).catch(() => null);
    out.push({ uid: msg.uid, internalDate: msg.internalDate, parsed, files: split(msg.bodyStructure).map(({ part, encoding, ...f }) => f) });
  }
  return out;
}

// Contenu d'une pièce jointe, en mémoire seulement (aperçu). null si elle n'est pas dans ce mail.
async function readFile(client, uid, i, name) {
  const msg = await client.fetchOne(String(uid), { uid: true, bodyStructure: true }, { uid: true });
  const files = split(msg?.bodyStructure);
  const f = files[i]?.name === name || !name ? files[i] : files.find((x) => x.name === name);
  if (!f) return null;
  if (f.size > MAX_PREVIEW * 0.73) throw new Error('Cette pièce jointe est trop lourde pour l’aperçu (25 Mo au maximum).');
  const key = bodyKey(f.part);
  const got = await client.fetchOne(String(uid), { uid: true, bodyParts: [key] }, { uid: true });
  const body = got?.bodyParts?.get(key);
  if (!body) return null;
  const parsed = await simpleParser(Buffer.concat([Buffer.from(`Content-Type: application/octet-stream\r\nContent-Disposition: attachment\r\nContent-Transfer-Encoding: ${clean(f.encoding) || '7bit'}\r\n\r\n`), body]));
  return { name: f.name, data: parsed.attachments?.[0]?.content || Buffer.alloc(0) };
}

module.exports = { readMails, readFile };
