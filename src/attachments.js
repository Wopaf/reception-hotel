// Pièces jointes des mails (reçus, envoyés, rangés dans un dossier client).
// - Enregistrées à la relève dans le dossier « mails-pj » (un sous-dossier par mail), pour s'ouvrir sans attendre.
// - Pour les mails relevés avant cette fonction, elles sont récupérées une fois sur le serveur à la demande.
// - Les images intégrées au texte du mail (logos, signatures…) ne sont pas listées : elles s'affichent dans le mail.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_FILE = 40 * 1024 * 1024; // au-delà, non gardée sur le disque (récupérée sur le serveur si besoin)
const EXT = { 'application/pdf': 'pdf', 'text/calendar': 'ics', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'text/plain': 'txt', 'text/html': 'html', 'message/rfc822': 'eml' };

// Nom de fichier sans caractères interdits par Windows.
const safeName = (n) => String(n || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 120) || 'piece-jointe';

// Vraies pièces jointes d'un mail analysé (mailparser).
function realAttachments(parsed) {
  return (parsed?.attachments || []).filter((a) => !(a.related || (a.contentDisposition === 'inline' && a.contentId && /^image\//i.test(a.contentType || ''))));
}

function metaOf(parsed) {
  return realAttachments(parsed).map((a, i) => ({
    name: safeName(a.filename || `piece-jointe-${i + 1}${EXT[a.contentType] ? '.' + EXT[a.contentType] : ''}`),
    size: a.size || (a.content ? a.content.length : 0),
    type: a.contentType || '',
  }));
}

class AttachmentStore {
  constructor(dir) {
    this.dir = path.join(dir, 'mails-pj');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  static newKey() { return crypto.randomBytes(12).toString('hex'); }
  folder(key) { return path.join(this.dir, String(key).replace(/[^a-f0-9]/gi, '')); }
  file(key, i, name) { return path.join(this.folder(key), `${Number(i)}-${safeName(name)}`); }
  has(key, i, name) { return !!key && fs.existsSync(this.file(key, i, name)); }

  // Enregistre les pièces jointes d'un mail analysé. Renvoie { key, meta } (key vide s'il n'y en a pas).
  saveParsed(parsed) {
    const list = realAttachments(parsed);
    const meta = metaOf(parsed);
    if (!list.length) return { key: '', meta };
    const key = AttachmentStore.newKey();
    try {
      fs.mkdirSync(this.folder(key), { recursive: true });
      list.forEach((a, i) => {
        if (a.content && a.content.length <= MAX_FILE) fs.writeFileSync(this.file(key, i, meta[i].name), a.content);
      });
    } catch (err) {
      console.error('[Pièces jointes]', err.message);
    }
    return { key, meta };
  }

  // Copie des fichiers envoyés depuis l'application (pour les retrouver dans le dossier client).
  saveFiles(files) {
    if (!files?.length) return { key: '', meta: [] };
    const key = AttachmentStore.newKey();
    const meta = [];
    fs.mkdirSync(this.folder(key), { recursive: true });
    files.forEach((f, i) => {
      const name = safeName(path.basename(f));
      let size = 0;
      try { size = fs.statSync(f).size; fs.copyFileSync(f, this.file(key, i, name)); } catch (_) { /* fichier disparu */ }
      meta.push({ name, size, type: '' });
    });
    return { key, meta };
  }

  remove(key) {
    if (!key) return;
    try { fs.rmSync(this.folder(key), { recursive: true, force: true }); } catch (_) { /* déjà absent */ }
  }

  // Supprime les pièces jointes qui ne correspondent plus à aucun mail.
  prune(keys) {
    const keep = new Set([...keys].filter(Boolean).map((k) => String(k)));
    let names = [];
    try { names = fs.readdirSync(this.dir); } catch (_) { return; }
    for (const n of names) if (!keep.has(n)) this.remove(n);
  }
}

// Extensions qu'on ne lance jamais directement (programmes, scripts) : elles peuvent seulement être téléchargées.
const DANGEROUS = /\.(exe|msi|msp|bat|cmd|com|scr|pif|cpl|vbs|vbe|js|jse|wsf|wsh|ps1|psm1|hta|jar|lnk|reg|dll|application|gadget|msc|inf|url|iso|img|vhd|vhdx|appx|msix|appref-ms|docm|xlsm|pptm)$/i;

module.exports = { AttachmentStore, metaOf, safeName, DANGEROUS };
