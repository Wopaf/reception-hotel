// Synchronisation des boîtes mail en IMAP (lecture seule : les mails ne sont ni
// déplacés, ni supprimés, ni marqués comme lus sur le serveur).
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { classify } = require('./classifier');
const { findSpecial } = require('./imap-util');
const { htmlToRich } = require('./richtext');
const oauth = require('./oauth-ms');

const PRESETS = {
  gmail: { host: 'imap.gmail.com', port: 993, secure: true, authType: 'password' },
  outlook: { host: 'outlook.office365.com', port: 993, secure: true, authType: 'oauth-ms' },
};

const MAX_PER_SYNC = 300;
const TEXT_LIMIT = 40000;

class MailService {
  constructor({ store, secrets, emit, notify, afterSync, html, att }) {
    this.store = store;
    this.html = html; // MailHtmlStore : version HTML d'origine des mails (affichage fidèle)
    this.att = att; // AttachmentStore : pièces jointes enregistrées sur le disque
    this.secrets = secrets; // { encrypt(str), decrypt(str) }
    this.emit = emit; // (event, payload) => void
    this.notify = notify; // (title, body) => void
    this.afterSync = afterSync; // () => void : range les mails dans les dossiers clients
    this.tokens = new Map(); // accountId -> { accessToken, expires }
    this.running = false;
  }

  get settings() {
    return this.store.data.settings;
  }

  accountById(id) {
    return this.settings.accounts.find((a) => a.id === id);
  }

  async auth(acc) {
    if (acc.authType === 'oauth-ms') {
      const cached = this.tokens.get(acc.id);
      if (cached && cached.expires > Date.now() + 60000) return { user: acc.user, accessToken: cached.accessToken };
      const rt = this.secrets.decrypt(acc.refreshTokenEnc);
      if (!rt) throw new Error('Compte Microsoft non connecté : cliquez sur « Se connecter à Microsoft » dans Paramètres.');
      const tok = await oauth.refreshToken({ clientId: acc.msClientId, tenant: acc.msTenant, refreshToken: rt });
      this.tokens.set(acc.id, { accessToken: tok.access_token, expires: Date.now() + tok.expires_in * 1000 });
      if (tok.refresh_token) {
        acc.refreshTokenEnc = this.secrets.encrypt(tok.refresh_token);
        this.store.save();
      }
      return { user: acc.user, accessToken: tok.access_token };
    }
    const pass = this.secrets.decrypt(acc.passwordEnc);
    if (!pass) throw new Error('Mot de passe à saisir sur ce PC : Paramètres → Mails → « Reconnecter ».');
    return { user: acc.user, pass };
  }

  async client(acc, extra = {}) {
    const client = new ImapFlow({
      host: acc.host,
      port: Number(acc.port) || 993,
      secure: acc.secure !== false,
      auth: await this.auth(acc),
      logger: false,
      socketTimeout: 90000,
      ...extra,
    });
    client.on('error', (err) => console.error(`[IMAP ${acc.label}]`, err.message));
    await client.connect();
    return client;
  }

  async test(acc) {
    const client = await this.client(acc);
    try {
      const status = await client.status('INBOX', { messages: true, unseen: true });
      return { ok: true, messages: status.messages, unseen: status.unseen };
    } finally {
      await client.logout().catch(() => {});
    }
  }

  // ---------- Réception instantanée (IMAP IDLE) ----------
  // Une connexion reste ouverte sur la boîte de réception de chaque compte : le serveur prévient dès
  // qu'un mail arrive et l'application le relève aussitôt. Le relevé régulier reste en secours.
  watchAll() {
    this.watchers = this.watchers || new Map();
    // Boîte partagée par un autre PC mais dont le mot de passe n'a pas encore été saisi ici : pas de réception instantanée.
    const active = this.settings.accounts.filter((a) => a.enabled !== false && (a.passwordEnc || a.refreshTokenEnc));
    const ids = new Set(active.map((a) => a.id));
    for (const [id, w] of [...this.watchers]) {
      const acc = this.accountById(id);
      if (!ids.has(id) || w.sig !== watchSig(acc)) this.unwatch(id); // compte supprimé ou modifié
    }
    for (const acc of active) if (!this.watchers.has(acc.id)) this.watch(acc);
  }

  watch(acc) {
    const w = { stop: false, client: null, retry: 0, timer: null, seen: false, sig: watchSig(acc) };
    this.watchers.set(acc.id, w);
    const run = async () => {
      if (w.stop) return;
      let client = null;
      try {
        // IDLE relancé toutes les 4 minutes : certains serveurs coupent une connexion trop silencieuse.
        client = await this.client(this.accountById(acc.id) || acc, { maxIdleTime: 4 * 60000, socketTimeout: 10 * 60000 });
        w.client = client;
        if (w.stop) { await client.logout().catch(() => {}); return; }
        await client.mailboxOpen('INBOX', { readOnly: true });
        w.retry = 0;
        if (w.seen) this.kick(); // reconnecté (veille, coupure internet) : relève ce qui est arrivé entre-temps
        w.seen = true;
        client.on('exists', () => this.kick());
        client.idle().catch(() => {}); // attente des nouveaux mails tout de suite (sinon au bout de 15 s)
        await new Promise((resolve) => client.once('close', resolve));
      } catch (err) {
        console.error(`[Réception instantanée ${acc.label || acc.user}]`, err.message);
        try { client?.close(); } catch (_) { /* déjà fermée */ }
      }
      w.client = null;
      if (w.stop) return;
      // Nouvel essai : 10 s, 20 s, 40 s… jusqu'à 5 minutes entre deux essais.
      w.timer = setTimeout(run, Math.min(5 * 60000, 10000 * 2 ** Math.min(w.retry++, 5)));
    };
    run();
  }

  unwatch(id) {
    const w = this.watchers?.get(id);
    if (!w) return;
    w.stop = true;
    clearTimeout(w.timer);
    if (w.client) w.client.logout().catch(() => { try { w.client?.close(); } catch (_) { /* ignoré */ } });
    this.watchers.delete(id);
  }

  unwatchAll() {
    for (const id of [...(this.watchers?.keys() || [])]) this.unwatch(id);
  }

  // Relève rapide après une alerte du serveur (regroupe plusieurs mails arrivés ensemble).
  kick() {
    clearTimeout(this.kickTimer);
    this.kickTimer = setTimeout(() => this.syncAll().catch((e) => console.error(e)), 800);
  }

  async syncAll() {
    // Relève déjà en cours : on en refait une juste après, pour ne pas rater un mail arrivé pendant.
    if (this.running) { this.again = true; return { skipped: true }; }
    this.running = true;
    this.emit('sync:status', { running: true });
    let added = 0;
    const errors = [];
    try {
      for (const acc of this.settings.accounts) {
        if (acc.enabled === false) continue;
        try {
          added += await this.syncAccount(acc);
          acc.lastError = '';
        } catch (err) {
          acc.lastError = humanError(err);
          errors.push(`${acc.label || acc.user} : ${acc.lastError}`);
        }
        acc.lastSync = new Date().toISOString();
      }
      this.prune();
      if (this.afterSync) { try { this.afterSync(); } catch (err) { console.error('[Dossiers]', err); } }
      this.store.save();
    } finally {
      this.running = false;
      this.emit('sync:status', { running: false, added, errors, at: new Date().toISOString() });
      if (added) this.emit('mails:changed', {});
      if (this.again) { this.again = false; setTimeout(() => this.syncAll().catch(() => {}), 300); }
    }
    return { added, errors };
  }

  async syncAccount(acc) {
    const mails = this.store.data.mails;
    const categories = this.store.data.categories;
    const client = await this.client(acc);
    const fresh = [];
    let sentCount = 0;
    try {
      const lock = await client.getMailboxLock('INBOX');
      try {
        const uidValidity = String(client.mailbox.uidValidity);
        const since = new Date(Date.now() - (this.settings.daysBack || 30) * 86400000);
        const uids = (await client.search({ since }, { uid: true })) || [];
        const known = new Set(
          mails.filter((m) => m.accountId === acc.id && m.uidValidity === uidValidity && !m.box).map((m) => m.uid),
        );
        const todo = uids.filter((u) => !known.has(u)).sort((a, b) => a - b).slice(-MAX_PER_SYNC);
        if (todo.length) {
          const raw = await client.fetchAll(todo.join(','), { uid: true, source: true, internalDate: true }, { uid: true });
          for (const msg of raw) {
            const parsed = await simpleParser(msg.source).catch(() => null);
            if (!parsed) continue;
            const from = parsed.from?.value?.[0] || {};
            const text = (parsed.text || '').slice(0, TEXT_LIMIT);
            const mail = {
              id: `${acc.id}:${uidValidity}:${msg.uid}`,
              accountId: acc.id,
              uid: msg.uid,
              uidValidity,
              messageId: parsed.messageId || '',
              references: [].concat(parsed.references || []).join(' '),
              date: (parsed.date || msg.internalDate || new Date()).toISOString(),
              from: from.address || '',
              fromName: from.name || '',
              to: parsed.to?.text || '',
              replyTo: parsed.replyTo?.value?.[0]?.address || '',
              subject: parsed.subject || '(sans objet)',
              text,
              rich: richOf(parsed),
              snippet: text.replace(/\s+/g, ' ').trim().slice(0, 220),
              attachments: (parsed.attachments || []).map((a) => a.filename).filter(Boolean),
              status: 'todo',
              assignee: '',
              note: '',
              manual: false,
              addedAt: new Date().toISOString(),
            };
            // Si le serveur a renuméroté la boîte (UIDVALIDITY changé), on retrouve le mail
            // déjà connu par son Message-ID et on conserve son suivi.
            const existing = mail.messageId && mails.find((m) => m.accountId === acc.id && m.messageId === mail.messageId);
            if (existing) {
              Object.assign(existing, { id: mail.id, uid: mail.uid, uidValidity });
              for (const k of ['box', 'serverFolder', 'serverUid', 'serverUidValidity', 'movedAt']) delete existing[k];
              continue;
            }
            Object.assign(mail, classify(mail, categories));
            this.attachHtml(mail, parsed);
            fresh.push(mail);
          }
        }
      } finally {
        lock.release();
      }
      mails.push(...fresh);
      // Dossier « Envoyés » : un souci ici ne doit pas empêcher la relève de la boîte de réception.
      try { sentCount = await this.syncSent(client, acc); } catch (err) { console.error(`[Envoyés ${acc.label}]`, err.message); }
    } finally {
      await client.logout().catch(() => {});
    }
    this.notifyNew(fresh, acc);
    return fresh.length + sentCount;
  }

  // Relève les mails envoyés (dossier « Envoyés » de la boîte), y compris ceux envoyés depuis Outlook ou Gmail.
  async syncSent(client, acc) {
    const path = await findSpecial(client, '\\Sent');
    if (!path) return 0;
    const sent = this.store.data.sent;
    const fresh = [];
    const lock = await client.getMailboxLock(path);
    try {
      const uidValidity = String(client.mailbox.uidValidity);
      const since = new Date(Date.now() - (this.settings.daysBack || 30) * 86400000);
      const uids = (await client.search({ since }, { uid: true })) || [];
      const known = new Set(sent.filter((s) => s.accountId === acc.id && s.uidValidity === uidValidity).map((s) => s.uid));
      const todo = uids.filter((u) => !known.has(u)).sort((a, b) => a - b).slice(-MAX_PER_SYNC);
      if (!todo.length) return 0;
      const raw = await client.fetchAll(todo.join(','), { uid: true, source: true, internalDate: true }, { uid: true });
      for (const msg of raw) {
        const parsed = await simpleParser(msg.source).catch(() => null);
        if (!parsed) continue;
        const text = (parsed.text || '').slice(0, TEXT_LIMIT);
        const firstTo = parsed.to?.value?.[0] || {};
        const item = {
          id: `${acc.id}:sent:${uidValidity}:${msg.uid}`,
          accountId: acc.id, uid: msg.uid, uidValidity, folder: path,
          messageId: parsed.messageId || '',
          inReplyTo: parsed.inReplyTo || '',
          date: (parsed.date || msg.internalDate || new Date()).toISOString(),
          to: parsed.to?.text || '',
          toName: firstTo.name || firstTo.address || '',
          cc: parsed.cc?.text || '',
          subject: parsed.subject || '(sans objet)',
          text,
          rich: richOf(parsed),
          snippet: text.replace(/\s+/g, ' ').trim().slice(0, 220),
          attachments: (parsed.attachments || []).map((a) => a.filename).filter(Boolean),
        };
        this.attachHtml(item, parsed);
        fresh.push(item);
      }
    } finally {
      lock.release();
    }
    sent.push(...fresh);
    // Une réponse trouvée dans « Envoyés » marque le mail d'origine comme répondu.
    for (const s of fresh) {
      const orig = s.inReplyTo && this.store.data.mails.find((m) => m.messageId === s.inReplyTo);
      if (orig && !orig.replied) orig.replied = { at: s.date, by: '' };
    }
    return fresh.length;
  }

  notifyNew(fresh, acc) {
    if (!fresh.length || !acc.lastSync) return; // pas de notification lors de la toute première synchronisation
    if (this.isBlocked) fresh = fresh.filter((m) => !this.isBlocked(m.from)); // expéditeurs indésirables : pas de notification
    const cats = new Map(this.store.data.categories.map((c) => [c.id, c]));
    const important = fresh.filter((m) => cats.get(m.categoryId)?.notify);
    for (const m of important.slice(0, 5)) {
      this.notify(`${cats.get(m.categoryId).name} — ${m.fromName || m.from}`, m.subject);
    }
    if (important.length > 5) this.notify('Nouveaux mails importants', `${important.length} mails à traiter`);
  }

  reclassify() {
    const categories = this.store.data.categories;
    let changed = 0;
    for (const m of this.store.data.mails) {
      if (m.manual) continue;
      const r = classify(m, categories);
      if (r.categoryId !== m.categoryId || r.matched !== m.matched) {
        Object.assign(m, r);
        changed++;
      }
    }
    this.store.save();
    return changed;
  }

  // Enregistre la version HTML d'origine (si le mail en a une) et les pièces jointes, et les relie au mail.
  attachHtml(item, parsed) {
    // Pièces jointes : enregistrées une seule fois (un dossier client peut déjà pointer vers elles).
    if (this.att && !(item.attKey && item.attMeta)) {
      const { key, meta } = this.att.saveParsed(parsed);
      item.attKey = key;
      item.attMeta = meta;
      item.attachments = meta.map((a) => a.name);
    }
    if (!this.html) return;
    const key = this.html.saveParsed(parsed);
    if (key) { this.html.remove(item.htmlKey); item.htmlKey = key; }
    item.htmlChecked = true;
  }

  // Version HTML d'un mail ou d'un mail envoyé. Pour les mails relevés avant cette fonction,
  // elle est récupérée une seule fois sur le serveur, puis gardée.
  // Mail rangé dans un dossier client : version HTML du mail d'origine (reçu ou envoyé),
  // gardée ensuite avec le dossier même si le mail d'origine est effacé de l'application.
  async entryHtml(entryId) {
    if (!this.html) return null;
    const entry = (this.store.data.clients || []).flatMap((c) => c.entries || []).find((x) => x.id === entryId);
    if (!entry) return null;
    if (entry.htmlKey) {
      const h = this.html.load(entry.htmlKey);
      if (h) return h;
    }
    const same = (x) => x.id === entry.mailId || (entry.ref && x.messageId === entry.ref);
    const m = this.store.data.mails.find(same);
    const s = m ? null : (this.store.data.sent || []).find(same);
    if (!m && !s) return null;
    const h = await this.htmlOf(m ? 'mail' : 'sent', (m || s).id);
    const key = (m || s).htmlKey;
    if (h && key && entry.htmlKey !== key) { entry.htmlKey = key; this.store.save(); }
    return h;
  }

  htmlOf(kind, id) {
    this.htmlJobs = this.htmlJobs || new Map();
    const k = `${kind}:${id}`;
    if (!this.htmlJobs.has(k)) this.htmlJobs.set(k, this._htmlOf(kind, id).finally(() => this.htmlJobs.delete(k)));
    return this.htmlJobs.get(k);
  }

  async _htmlOf(kind, id) {
    if (!this.html) return null;
    const list = kind === 'sent' ? (this.store.data.sent || []) : this.store.data.mails;
    const item = list.find((x) => x.id === id);
    if (!item) return null;
    if (item.htmlKey) {
      const h = this.html.load(item.htmlKey);
      if (h) return h;
    }
    if (item.htmlChecked && !item.htmlKey) return null;
    // Mail déjà cherché sans succès sur le serveur : on ne réessaie pas avant 6 heures.
    if (item.htmlMissingAt && Date.now() - new Date(item.htmlMissingAt).getTime() < 6 * 3600000) return null;
    const parsed = await this.fetchParsed(kind, item);
    if (!parsed) return null;
    this.attachHtml(item, parsed);
    this.store.save();
    return item.htmlKey ? this.html.load(item.htmlKey) : null;
  }

  // Lit un mail (reçu ou envoyé) sur le serveur et l'analyse. null s'il est introuvable ou si le serveur est injoignable.
  async fetchParsed(kind, item) {
    const acc = this.accountById(item.accountId);
    if (!acc) return null;
    // Emplacement connu sur le serveur : boîte de réception, dossier d'archive / spam, ou dossier « Envoyés ».
    const folder = kind === 'sent' ? item.folder : item.box ? item.serverFolder : 'INBOX';
    const uid = kind === 'sent' ? item.uid : item.box ? item.serverUid : item.uid;
    const validity = kind === 'sent' ? item.uidValidity : item.box ? item.serverUidValidity : item.uidValidity;
    const client = await this.client(acc);
    try {
      // Lit le mail dans un dossier : par son numéro si possible, sinon par son Message-ID.
      const fetchIn = async (path, knownUid, knownValidity) => {
        if (!path) return null;
        let lock;
        try { lock = await client.getMailboxLock(path); } catch (_) { return null; }
        try {
          let u = knownUid && (!knownValidity || String(client.mailbox.uidValidity) === String(knownValidity)) ? knownUid : null;
          let msg = u ? await client.fetchOne(String(u), { source: true }, { uid: true }) : null;
          if (!msg?.source && item.messageId) {
            const uids = await client.search({ header: { 'message-id': item.messageId } }, { uid: true });
            u = uids && uids.length ? uids[uids.length - 1] : null;
            msg = u ? await client.fetchOne(String(u), { source: true }, { uid: true }) : null;
          }
          return msg?.source || null;
        } finally {
          lock.release();
        }
      };
      // Le mail a pu être déplacé directement dans la messagerie (archivé, supprimé, spam) : on le cherche aussi là.
      let source = await fetchIn(folder, uid, validity);
      if (!source && item.messageId) {
        const tried = new Set([folder]);
        for (const special of ['\\All', '\\Archive', '\\Trash', '\\Junk', '\\Sent']) {
          const path = await findSpecial(client, special).catch(() => null);
          if (!path || tried.has(path)) continue;
          tried.add(path);
          source = await fetchIn(path, null, null);
          if (source) break;
        }
      }
      if (!source) { item.htmlMissingAt = new Date().toISOString(); return null; }
      const parsed = await simpleParser(source).catch(() => null);
      if (parsed) delete item.htmlMissingAt;
      return parsed;
    } finally {
      await client.logout().catch(() => {});
    }
  }

  // Fichier d'une pièce jointe (mail reçu, envoyé, ou rangé dans un dossier client) : { path, name }.
  // Récupérée sur le serveur si elle n'est pas encore sur le disque (mails relevés avant cette fonction).
  async attachmentFile(kind, id, i, name) {
    if (!this.att) throw new Error('Pièces jointes indisponibles.');
    const pick = (it) => {
      const meta = it.attMeta || [];
      let n = Number(i);
      if (name && meta[n]?.name !== name) { const k = meta.findIndex((a) => a.name === name); if (k >= 0) n = k; }
      return meta[n] && this.att.has(it.attKey, n, meta[n].name) ? { path: this.att.file(it.attKey, n, meta[n].name), name: meta[n].name } : null;
    };
    if (kind === 'entry') {
      const entry = (this.store.data.clients || []).flatMap((c) => c.entries || []).find((x) => x.id === id);
      if (!entry) throw new Error('Mail introuvable dans le dossier.');
      const own = pick(entry);
      if (own) return own;
      const same = (x) => x.id === entry.mailId || (entry.ref && x.messageId === entry.ref);
      const m = this.store.data.mails.find(same);
      const sm = m ? null : (this.store.data.sent || []).find(same);
      if (!m && !sm) throw new Error('Pièce jointe indisponible : le mail d’origine n’est plus dans l’application.');
      const r = await this.attachmentFile(m ? 'mail' : 'sent', (m || sm).id, i, name);
      // Le dossier garde ses pièces jointes, même quand le mail d'origine sera effacé de l'application.
      Object.assign(entry, { attKey: (m || sm).attKey, attMeta: (m || sm).attMeta, attachments: (m || sm).attachments });
      this.store.save();
      return r;
    }
    const list = kind === 'sent' ? (this.store.data.sent || []) : this.store.data.mails;
    const item = list.find((x) => x.id === id);
    if (!item) throw new Error('Mail introuvable.');
    const ready = pick(item);
    if (ready) return ready;
    delete item.htmlMissingAt; // demande explicite : on réessaie le serveur
    const parsed = await this.fetchParsed(kind, item);
    if (!parsed) throw new Error('Pièce jointe indisponible : le mail est introuvable sur le serveur, ou pas de connexion internet.');
    if (this.att && item.attKey) this.att.remove(item.attKey);
    delete item.attKey; delete item.attMeta;
    this.attachHtml(item, parsed);
    this.store.save();
    const got = pick(item);
    if (!got) throw new Error('Pièce jointe introuvable dans ce mail (elle est peut-être trop lourde).');
    return got;
  }

  // Supprime de l'application (pas du serveur) les mails traités trop anciens
  // et ceux des comptes supprimés.
  prune() {
    const limit = Date.now() - (this.settings.retentionDays || 120) * 86400000;
    const accounts = new Set(this.settings.accounts.map((a) => a.id));
    // Mails archivés ou en spam : oubliés comme les mails traités, après le même délai.
    this.store.data.mails = this.store.data.mails.filter(
      (m) => accounts.has(m.accountId) && !((m.status === 'done' || m.box) && new Date(m.date).getTime() < limit),
    );
    this.store.data.sent = (this.store.data.sent || []).filter(
      (s) => accounts.has(s.accountId) && new Date(s.date).getTime() >= limit,
    );
    // Versions HTML des mails oubliés : supprimées aussi.
    // (celles des mails rangés dans un dossier client sont gardées tant que le dossier les contient)
    const entries = (this.store.data.clients || []).flatMap((c) => c.entries || []);
    if (this.html) this.html.prune([...this.store.data.mails, ...this.store.data.sent, ...entries].map((x) => x.htmlKey));
    if (this.att) this.att.prune([...this.store.data.mails, ...this.store.data.sent, ...entries].map((x) => x.attKey));
  }
}

// Mise en forme simple (gras, italique, liens) tirée de la version HTML du mail, s'il y en a une.
function richOf(parsed) {
  try { return parsed.html ? htmlToRich(parsed.html) : ''; } catch (_) { return ''; }
}

// Réglages de connexion d'un compte : s'ils changent, la réception instantanée se reconnecte.
function watchSig(acc) {
  if (!acc) return '';
  return JSON.stringify([acc.host, acc.port, acc.secure, acc.user, acc.authType, acc.passwordEnc || '', acc.enabled !== false]);
}

function humanError(err) {
  const msg = err?.responseText || err?.message || String(err);
  if (err?.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|LOGIN failed/i.test(msg)) {
    return 'Identifiants refusés (vérifiez l\'adresse et le mot de passe d\'application).';
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(msg)) return 'Serveur introuvable ou pas de connexion internet.';
  if (/ETIMEDOUT|timeout/i.test(msg)) return 'Le serveur ne répond pas (délai dépassé).';
  return msg;
}

module.exports = { MailService, PRESETS, humanError };
