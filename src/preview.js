// Aperçu d'une pièce jointe dans l'application, en mémoire seulement : aucun fichier n'est créé.
// Le fichier est affiché dans un cadre isolé (iframe « sandbox ») : sans accès à l'application, à internet, ni aux téléchargements.
// Il est servi par une adresse interne, « apercu:// », qui n'existe que pendant l'affichage.
const { protocol } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SCHEME = 'apercu';
// Types affichables. Le type vient de cette liste, jamais du mail.
const TYPES = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  txt: 'text/plain', csv: 'text/plain', ics: 'text/plain', log: 'text/plain',
};
const typeOf = (name) => TYPES[path.extname(String(name || '')).slice(1).toLowerCase()] || '';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm' };
const CSP = `default-src 'none'; script-src ${SCHEME}://lecteur 'wasm-unsafe-eval'; connect-src ${SCHEME}:; img-src blob: data:; font-src blob: data: ${SCHEME}:; style-src 'unsafe-inline'`;
const ROOT = path.join(__dirname, '..', 'renderer', 'vendor');

// À appeler avant que l'application soit prête.
const registerScheme = () => protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

const files = new Map(); // numéro secret -> { type, data }

function serve() {
  protocol.handle(SCHEME, async (req) => {
    const url = new URL(req.url);
    const headers = { 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'content-security-policy': CSP };
    if (url.hostname !== 'lecteur') {
      const f = files.get(url.hostname);
      return f ? new Response(f.data, { headers: { ...headers, 'content-type': f.type } }) : new Response('', { status: 404, headers });
    }
    // Le lecteur lui-même (renderer/vendor), et rien d'autre.
    const file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
    if (!file.startsWith(ROOT + path.sep)) return new Response('', { status: 403, headers });
    try { return new Response(await fs.promises.readFile(file), { headers: { ...headers, 'content-type': MIME[path.extname(file)] || 'application/octet-stream' } }); } catch (_) { return new Response('', { status: 404, headers }); }
  });
}

// Prépare un fichier pour l'affichage : { id, kind }.
function add({ name, data }) {
  let type = typeOf(name);
  if (!type) throw new Error('Ce type de fichier ne peut pas être affiché.');
  if (type === 'application/pdf' && !data.subarray(0, 1024).includes('%PDF-')) throw new Error('Ce fichier n’est pas un vrai PDF : il n’est pas affiché.');
  if (type === 'text/plain') {
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(data); } catch (_) { text = new TextDecoder('windows-1252').decode(data); }
    data = Buffer.from(text, 'utf8');
  }
  const id = crypto.randomBytes(16).toString('hex');
  files.set(id, { type, data });
  return { id, kind: type === 'application/pdf' ? 'pdf' : type.split('/')[0] };
}

// Aperçu fermé : le fichier quitte la mémoire. Sans numéro : tous (verrouillage, changement d'utilisateur).
function close(id) { if (id) files.delete(id); else files.clear(); }

module.exports = { registerScheme, serve, typeOf, add, close, count: () => files.size, SCHEME };
