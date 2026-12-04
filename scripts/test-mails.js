// Contenu des mails non gardé sur le PC : test avec une fausse boîte mail (aucune connexion). node scripts/test-mails.js
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');
const { MailService } = require('../src/mail');
const { Clients } = require('../src/clients');
const { MailHtmlStore } = require('../src/mailhtml');
const { removeOldFiles } = require('../src/attachments');
const privacy = require('../src/privacy');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-mails-'));
const date = new Date(Date.now() - 3600000);
const src = (id, from, to, subject, text) => Buffer.from([
  `Message-ID: <${id}>`, `From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Date: ${date.toUTCString()}`, 'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary=B', '', '--B', 'Content-Type: multipart/alternative; boundary=A', '',
  '--A', 'Content-Type: text/plain; charset=utf-8', '', text, '--A', 'Content-Type: text/html; charset=utf-8', '', `<p><b>${text}</b></p>`, '--A--',
  '--B', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename="devis.pdf"', '', 'PDF-SECRET', '--B--', ''].join('\r\n'));
const LONG = 'Bonjour. ' + 'mot '.repeat(80);
const server = {
  INBOX: new Map([
    [1, src('a@x', 'Marie <marie@x.fr>', 'h@h.fr', 'Question', LONG + 'zanzibar MARQUE1')],
    [2, src('b@x', 'Paul <paul@x.fr>', 'h@h.fr', 'Bonjour', LONG + 'zanzibar MARQUE2')],
  ]),
  Sent: new Map([[1, src('s@x', 'h@h.fr', 'paul@x.fr', 'RE: Bonjour', LONG + 'MARQUE3')]]),
};
let online = true;
let connections = 0;
let pdfReads = 0;
const STRUCT = { type: 'multipart/mixed', childNodes: [
  { part: '1', type: 'multipart/alternative', childNodes: [{ part: '1.1', type: 'text/plain', parameters: { charset: 'utf-8' }, encoding: '8bit' }, { part: '1.2', type: 'text/html', parameters: { charset: 'utf-8' }, encoding: '8bit' }] },
  { part: '2', type: 'application/pdf', encoding: '7bit', size: 10, disposition: 'attachment', dispositionParameters: { filename: 'devis.pdf' } }] };
const fake = () => {
  let box;
  return {
    usable: true, mailbox: { uidValidity: 1n },
    async list() { return [{ path: 'Sent', specialUse: '\\Sent' }]; },
    async getMailboxLock(p) { if (!server[p]) throw Error('absent'); box = server[p]; return { release() {} }; },
    async search(q) { return [...box].filter(([, s]) => !q.header || s.includes(q.header['message-id'])).map(([u]) => u); },
    async fetchAll(list) { return String(list).split(',').map(Number).filter((u) => box.has(u)).map((uid) => ({ uid, internalDate: date, bodyStructure: STRUCT, headers: Buffer.from(String(box.get(uid)).split('\r\n\r\n')[0]) })); },
    async fetchOne(u, q) {
      if (!box.has(Number(u))) return false;
      const s = String(box.get(Number(u)));
      const parts = { 1.1: s.split('utf-8\r\n\r\n')[1].split('\r\n--A')[0], 1.2: s.split('utf-8\r\n\r\n')[2].split('\r\n--A')[0], 2: 'PDF-SECRET' };
      const keys = (q.bodyParts || []).map((k) => k.key || k);
      if (keys.includes('2')) pdfReads++;
      return { uid: Number(u), bodyStructure: STRUCT, bodyParts: new Map(keys.map((k) => [k, Buffer.from(parts[k])])) };
    },
    async logout() { this.usable = false; },
  };
};

(async () => {
  const store = new Store(dir);
  const clients = new Clients(store);
  store.data.settings.accounts = [{ id: 'b', user: 'h@h.fr', label: 'H', passwordEnc: 'x' }];
  store.data.categories = [{ id: 'c1', name: 'C1', keywords: ['zanzibar'], strong: ['zanzibar'], fields: { subject: true, body: true } }];
  clients.save({ name: 'Marie', emails: ['marie@x.fr'] });
  // Mail complet d'une version précédente, disparu du serveur : il ne doit pas perdre son texte.
  store.data.mails.push({ id: 'b:1:99', accountId: 'b', uid: 99, uidValidity: '1', messageId: '<perdu@x>', date: date.toISOString(), from: 'z@z.fr', subject: 'Perdu', text: 'GARDE', status: 'todo' });
  fs.mkdirSync(path.join(dir, 'mails-pj', 'abc'), { recursive: true }); // version précédente
  fs.writeFileSync(path.join(dir, 'mails-pj', 'abc', '0-x.pdf'), 'PDF-SECRET');
  removeOldFiles(dir);
  const html = new MailHtmlStore(dir);
  const mail = new MailService({ store, secrets: {}, emit() {}, notify() {}, html, afterSync: () => clients.update() });
  mail.client = async () => { if (!online) throw Error('getaddrinfo ENOTFOUND'); connections++; return fake(); };
  const disk = () => {
    store.flush();
    const out = [];
    const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) if (f.isDirectory()) walk(path.join(d, f.name)); else out.push(fs.readFileSync(path.join(d, f.name), 'utf8')); };
    walk(dir);
    return out.join('\n');
  };
  const get = (id) => store.data.mails.find((m) => m.messageId === `<${id}@x>`);

  const r = await mail.syncAll();
  assert.deepEqual(r.errors, []);
  assert.ok(get('a').light && get('b').light && store.data.sent[0].light, 'mails allégés');
  assert.ok(!('snippet' in get('b')) && !('snippet' in store.data.sent[0]) && !disk().includes('Bonjour. mot mot mot mot mot mot mot"'), 'pas d’extrait');
  assert.equal(get('b').categoryId, 'c1', 'classé par un mot du texte');
  assert.deepEqual(get('b').attachments, ['devis.pdf']);
  assert.equal(get('perdu').text, 'GARDE', 'mail absent du serveur : contenu conservé');
  const d = disk();
  assert.ok(!d.includes('MARQUE2') && !d.includes('MARQUE3'), 'le texte ne reste pas sur le disque');
  assert.ok(d.includes('MARQUE1'), 'le dossier client garde son mail');
  assert.ok(!fs.existsSync(path.join(dir, 'mails-pj')) && !d.includes('PDF-SECRET'), 'aucune pièce jointe sur le disque');
  assert.equal(pdfReads, 0, 'aucune pièce jointe demandée au serveur');

  // Ouverture : contenu lu sur le serveur, en mémoire, avec une seule connexion pour plusieurs mails.
  get('b').snippet = 'ancien extrait';
  connections = 0;
  const c = await mail.content('mail', get('b').id);
  assert.ok(c.text.includes('MARQUE2') && c.html.includes('MARQUE2'));
  assert.ok((await mail.content('sent', store.data.sent[0].id)).text.includes('MARQUE3'));
  assert.equal(connections, 1, 'connexion réutilisée');
  assert.equal((await mail.attachmentData('mail', get('b').id, 0, 'devis.pdf')).data.toString(), 'PDF-SECRET');
  await mail.syncAll();
  assert.ok(!disk().includes('PDF-SECRET'), 'aperçu en mémoire seulement');
  assert.ok(!disk().includes('ancien extrait'), 'ancien extrait retiré');
  assert.ok(!disk().includes('MARQUE2'), 'ouvrir un mail ne l’écrit pas sur le disque');
  assert.equal(store.data.mails.length, 3, 'pas de doublon');

  // Export des données d'un client : texte complet relu.
  const keys = privacy.find(store.data, 'paul@x.fr', '').flatMap((g) => g.items.map((i) => i.key));
  const page = await privacy.exportHtml(store.data, 'paul@x.fr', '', keys, '', async (k, m) => (await mail.content(k, m.id)).text);
  assert.ok(page.includes('MARQUE2') && page.includes('MARQUE3'), 'export complet');

  // Mail allégé ajouté ensuite à un dossier : complété depuis le serveur.
  const p = clients.save({ name: 'Paul', emails: ['paul@x.fr'] });
  assert.equal(clients.get(p.id).entries.filter((e) => e.partial).length, 2);
  assert.equal(await mail.fillEntries(), 2);
  for (const e of clients.get(p.id).entries) assert.ok(/MARQUE[23]/.test(e.text) && !e.partial && !e.attKey && e.attMeta[0].name === 'devis.pdf', 'dossier complet');
  assert.equal((await mail.attachmentData('entry', clients.get(p.id).entries[0].id, 0, 'devis.pdf')).data.toString(), 'PDF-SECRET');
  assert.ok(!disk().includes('PDF-SECRET') && pdfReads === 2, 'dossier sans fichier');

  // Mots-clés changés : mails relus ; hors connexion, rien ne change et la relecture est retentée.
  store.data.categories[0].keywords = ['absent'];
  store.data.categories[0].strong = [];
  mail.localEdit = true;
  assert.equal(await mail.autoReclassify(), 0, 'sur ce PC, on demande d’abord');
  mail.closeSession();
  online = false;
  await assert.rejects(mail.reclassify(), /pas pu être relus/);
  assert.equal(get('b').categoryId, 'c1');
  await assert.rejects(mail.content('mail', get('b').id), /connexion internet/);
  online = true;
  mail.localEdit = false;
  assert.equal(await mail.autoReclassify(), 2, 'relecture automatique');
  assert.equal(get('b').categoryId, null);
  assert.equal(await mail.autoReclassify(), 0, 'pas relu une seconde fois');

  // Mail supprimé du serveur : message clair, il reste dans la liste.
  server.INBOX.delete(2);
  mail.bodies.clear();
  await assert.rejects(mail.content('mail', get('b').id), /plus sur le serveur/);
  mail.closeSession();
  await assert.rejects(mail.attachmentData('mail', get('b').id, 0, 'devis.pdf'), /plus sur le serveur/);
  mail.closeSession();
  clearTimeout(store._timer);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('Mails : tous les tests sont passés.');
  process.exit(0);
})().catch((e) => { console.error('ÉCHEC :', e); process.exit(1); });
