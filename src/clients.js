// Dossiers clients : un dossier par client, avec l'historique complet des échanges.
// Les dossiers sont créés à la main (menu « ⋯ » d'un mail, ou page Dossiers). Ensuite, les mails
// (reçus et envoyés) y sont copiés : l'historique reste consultable même quand
// l'application « oublie » les vieux mails.
const crypto = require('crypto');

const TEXT_LIMIT = 20000;

const norm = (a) => String(a || '').trim().toLowerCase();
// Extrait toutes les adresses d'un champ « À » (ex. « Marie <m@x.fr>, p@y.fr »).
const addresses = (s) => (String(s || '').match(/[^\s<>,;"']+@[^\s<>,;"']+/g) || []).map(norm);

function snapshot(m, dir) {
  return {
    id: crypto.randomUUID(),
    ref: m.messageId || m.id,
    mailId: m.id,
    dir, // 'in' = reçu du client, 'out' = envoyé au client
    date: m.date,
    from: dir === 'in' ? (m.fromName ? `${m.fromName} <${m.from}>` : m.from) : '',
    to: dir === 'out' ? m.to : '',
    subject: m.subject || '(sans objet)',
    text: String(m.text || m.snippet || '').slice(0, TEXT_LIMIT),
    rich: m.rich && m.rich.length < TEXT_LIMIT * 2 ? m.rich : '',
    attachments: m.attachments || [],
    ...(m.attMeta?.length ? { attMeta: m.attMeta } : {}), // nom, taille et type seulement
    ...(m.htmlKey ? { htmlKey: m.htmlKey } : {}),
    ...(m.light ? { partial: true } : {}), // contenu relu ensuite sur le serveur (MailService.fillEntries)
    source: 'auto',
    addedAt: new Date().toISOString(),
  };
}

class Clients {
  constructor(store) {
    this.store = store;
  }

  get list() {
    if (!Array.isArray(this.store.data.clients)) this.store.data.clients = [];
    return this.store.data.clients;
  }

  // Parcourt les mails reçus et envoyés et range les nouveaux échanges dans le dossier du client
  // (repéré par son adresse mail). Ne crée pas de dossier. Sans effet sur les mails déjà rangés.
  update() {
    const data = this.store.data;
    const own = new Set(data.settings.accounts.map((a) => norm(a.user)));
    const byEmail = new Map();
    for (const c of this.list) for (const e of c.emails || []) byEmail.set(norm(e), c);
    // hiddenRefs : mails retirés à la main du dossier, à ne pas y remettre.
    const refsOf = new Map(this.list.map((c) => [c, new Set([...(c.entries || []).map((x) => x.ref), ...(c.hiddenRefs || [])])]));
    let changed = 0;

    const add = (c, m, dir) => {
      const refs = refsOf.get(c);
      const ref = m.messageId || m.id;
      if (refs.has(ref)) return;
      refs.add(ref);
      (c.entries ||= []).push(snapshot(m, dir));
      c.lastAt = !c.lastAt || m.date > c.lastAt ? m.date : c.lastAt;
      changed++;
    };

    for (const m of [...data.mails].sort((a, b) => (a.date < b.date ? -1 : 1))) {
      const addr = norm(m.from);
      if (!addr || own.has(addr) || m.box === 'spam') continue;
      const c = byEmail.get(addr);
      if (c) add(c, m, 'in');
    }
    // Mails envoyés : rangés dans le dossier du destinataire.
    for (const s of data.sent || []) {
      const done = new Set();
      for (const addr of addresses(`${s.to}, ${s.cc || ''}`)) {
        const c = byEmail.get(addr);
        if (c && !done.has(c)) { done.add(c); add(c, s, 'out'); }
      }
    }
    if (changed) this.store.save();
    return changed;
  }

  // Une seule fois : retire les dossiers créés automatiquement par l'ancienne version
  // (sans note, sans mail ajouté à la main). Les mails, eux, restent dans la boîte.
  removeOldAuto() {
    const s = this.store.data.settings;
    if (s.clientsAutoRemoved) return 0;
    const before = this.list.length;
    this.store.data.clients = this.list.filter((c) => !(c.auto && !c.notes && !(c.entries || []).some((e) => e.source === 'manual')));
    s.clientsAutoRemoved = true;
    this.store.save();
    return before - this.list.length;
  }

  // Dossier d'une adresse mail (pour le menu « ⋯ » d'un mail).
  findByEmail(email) {
    const e = norm(email);
    return this.list.find((c) => (c.emails || []).includes(e)) || null;
  }

  summaries() {
    return this.list.map(({ entries, hiddenRefs, ...c }) => ({
      ...c,
      count: (entries || []).length,
      lastAt: (entries || []).reduce((d, x) => (x.date > d ? x.date : d), c.lastAt || c.createdAt || ''),
      lastSubject: [...(entries || [])].sort((a, b) => (a.date < b.date ? 1 : -1))[0]?.subject || '',
    }));
  }

  get(id) {
    return this.list.find((c) => c.id === id) || null;
  }

  save(input) {
    const emails = [...new Set((Array.isArray(input.emails) ? input.emails : addresses(input.emails)).map(norm).filter((e) => e.includes('@')))];
    const name = String(input.name || '').trim() || emails[0] || 'Client sans nom';
    const now = new Date().toISOString();
    let c = input.id && this.get(input.id);
    if (c) Object.assign(c, { name, emails, notes: String(input.notes || ''), updatedAt: now });
    else {
      c = { id: crypto.randomUUID(), name, emails, notes: String(input.notes || ''), auto: false, entries: [], createdAt: now, updatedAt: now };
      this.list.push(c);
    }
    // Une adresse ajoutée à la main n'est plus ignorée.
    const s = this.store.data.settings;
    if (s.clientsIgnored?.length) s.clientsIgnored = s.clientsIgnored.filter((e) => !emails.includes(norm(e)));
    this.update(); // range tout de suite les mails des adresses ajoutées
    this.store.save();
    return c;
  }

  // Dossier épinglé : affiché au-dessus de la liste des clients (pour toute l'équipe).
  setPinned(id, pinned) {
    const c = this.get(id);
    if (!c) throw new Error('Dossier introuvable.');
    c.pinned = !!pinned;
    c.updatedAt = new Date().toISOString();
    this.store.save();
    return c.pinned;
  }

  // « Garder 1 an de plus » : le dossier n'est plus proposé à la suppression avant cette date.
  keep(id, until) {
    const c = this.get(id);
    if (!c) return false;
    c.keepUntil = until;
    c.updatedAt = new Date().toISOString();
    this.store.save();
    return true;
  }

  remove(id) {
    const c = this.get(id);
    if (!c) return false;
    this.store.data.clients = this.list.filter((x) => x.id !== id);
    this.store.onDelete?.('clients', id);
    this.store.save();
    return true;
  }

  // Ajout manuel : un mail de l'application (reçu ou envoyé) ou un mail saisi à la main.
  addEntry(id, input) {
    const c = this.get(id);
    if (!c) throw new Error('Dossier introuvable.');
    let entry;
    if (input.mailId || input.sentId) {
      const m = input.mailId ? this.store.data.mails.find((x) => x.id === input.mailId) : (this.store.data.sent || []).find((x) => x.id === input.sentId);
      if (!m) throw new Error('Mail introuvable.');
      entry = snapshot(m, input.mailId ? 'in' : 'out');
      if ((c.entries || []).some((x) => x.ref === entry.ref)) throw new Error('Ce mail est déjà dans le dossier.');
    } else {
      const text = String(input.text || '').trim();
      if (!text && !String(input.subject || '').trim()) throw new Error('Le mail est vide.');
      entry = {
        id: crypto.randomUUID(), ref: 'manual:' + crypto.randomUUID(), mailId: null,
        dir: input.dir === 'out' ? 'out' : 'in',
        date: input.date ? new Date(input.date).toISOString() : new Date().toISOString(),
        from: input.dir === 'out' ? '' : String(input.from || c.name),
        to: input.dir === 'out' ? String(input.from || c.name) : '',
        subject: String(input.subject || '').trim() || '(sans objet)',
        text: text.slice(0, TEXT_LIMIT), attachments: [],
      };
    }
    entry.source = 'manual';
    entry.addedBy = input.by || '';
    (c.entries ||= []).push(entry);
    c.updatedAt = new Date().toISOString();
    this.store.save();
    return entry;
  }

  // Mail classé en spam : retiré des dossiers.
  forget(m) {
    const ref = m.messageId || m.id;
    let changed = false;
    for (const c of this.list) {
      const before = (c.entries || []).length;
      c.entries = (c.entries || []).filter((x) => !(x.ref === ref && x.source !== 'manual'));
      if (c.entries.length !== before) changed = true;
    }
    if (changed) this.store.save();
  }

  // Mail écrit depuis le dossier : rangé tout de suite (même Message-ID que dans « Envoyés »).
  addSent(id, d) {
    const c = this.get(id);
    if (!c) return null;
    const entry = {
      id: crypto.randomUUID(), ref: d.messageId, mailId: null, dir: 'out', date: new Date().toISOString(),
      from: '', to: [d.to, d.cc].filter(Boolean).join(', '), subject: d.subject || '(sans objet)',
      text: String(d.text || '').slice(0, TEXT_LIMIT), rich: d.rich || '', attachments: (d.attMeta || []).map((a) => a.name),
      ...(d.attMeta?.length ? { attMeta: d.attMeta } : {}), source: 'app', addedBy: d.by || '', addedAt: new Date().toISOString(),
    };
    (c.entries ||= []).push(entry);
    c.updatedAt = entry.date;
    this.store.save();
    return entry;
  }

  // Note interne sur un mail du dossier (affichée au-dessus du mail). Texte vide = note supprimée.
  setEntryNote(id, entryId, text, by = '') {
    const c = this.get(id);
    const e = c && (c.entries || []).find((x) => x.id === entryId);
    if (!e) throw new Error('Mail introuvable dans ce dossier.');
    const t = String(text || '').trim().slice(0, 4000);
    if (t) e.note = { text: t, by: String(by || ''), at: new Date().toISOString() };
    else delete e.note;
    c.updatedAt = new Date().toISOString();
    this.store.save();
    return e;
  }

  removeEntry(id, entryId) {
    const c = this.get(id);
    if (!c) return false;
    const e = (c.entries || []).find((x) => x.id === entryId);
    if (e && e.source !== 'manual') c.hiddenRefs = [...(c.hiddenRefs || []), e.ref];
    c.entries = (c.entries || []).filter((x) => x.id !== entryId);
    c.updatedAt = new Date().toISOString();
    this.store.save();
    return true;
  }
}

module.exports = { Clients, addresses };
