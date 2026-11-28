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
  constructor({ store, secrets, emit, notify, afterSync }) {
    this.store = store;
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
    if (!pass) throw new Error('Mot de passe manquant pour ce compte.');
    return { user: acc.user, pass };
  }

  async client(acc) {
    const client = new ImapFlow({
      host: acc.host,
      port: Number(acc.port) || 993,
      secure: acc.secure !== false,
      auth: await this.auth(acc),
      logger: false,
      socketTimeout: 90000,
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

  async syncAll() {
    if (this.running) return { skipped: true };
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
        fresh.push({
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
        });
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
  }
}

// Mise en forme simple (gras, italique, liens) tirée de la version HTML du mail, s'il y en a une.
function richOf(parsed) {
  try { return parsed.html ? htmlToRich(parsed.html) : ''; } catch (_) { return ''; }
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
