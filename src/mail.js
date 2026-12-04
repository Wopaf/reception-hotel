// Synchronisation des boîtes mail en IMAP (lecture seule : les mails ne sont ni
// déplacés, ni supprimés, ni marqués comme lus sur le serveur).
// Le contenu des mails n'est pas gardé sur le PC : il est lu à l'arrivée (classement, dossiers clients), puis retiré
// (« light » : restent l'expéditeur, l'objet, la date, et le nom des pièces jointes). À l'ouverture, il est
// relu sur le serveur et reste seulement en mémoire. Les pièces jointes, elles, ne sont jamais enregistrées (attachments.js). On ne retire jamais un contenu sans avoir vu le mail sur le serveur.
const { ImapFlow } = require('imapflow');
const { readMails, readFile } = require('./mailparts');
const crypto = require('crypto');
const { classify } = require('./classifier');
const { sanitize } = require('./mailhtml');
const { findSpecial } = require('./imap-util');
const { htmlToRich } = require('./richtext');
const oauth = require('./oauth-ms');

const PRESETS = {
  gmail: { host: 'imap.gmail.com', port: 993, secure: true, authType: 'password' },
  outlook: { host: 'outlook.office365.com', port: 993, secure: true, authType: 'oauth-ms' },
};

const MAX_PER_SYNC = 300;
const TEXT_LIMIT = 40000;
const BODY_CACHE = 40; // mails gardés en mémoire après lecture
const READ_IDLE = 90000; // connexion de lecture gardée ouverte, pour ouvrir le mail suivant sans attendre


class MailService {
  constructor({ store, secrets, emit, notify, afterSync, html }) {
    this.store = store;
    this.html = html; // MailHtmlStore : version HTML d'origine des mails (affichage fidèle)
    this.secrets = secrets; // { encrypt(str), decrypt(str) }
    this.emit = emit; // (event, payload) => void
    this.notify = notify; // (title, body) => void
    this.afterSync = afterSync; // () => void : range les mails dans les dossiers clients
    this.tokens = new Map(); // accountId -> { accessToken, expires }
    this.running = false;
    this.bodies = new Map(); // « mail:id » -> contenu lu sur le serveur (mémoire seulement)
    this.readers = new Map(); // connexions de lecture
    this.confirmed = new Set(); // mails vus sur le serveur pendant cette relève
    this.reclassAfter = 0;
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
      let filed = true;
      if (this.afterSync) { try { this.afterSync(); } catch (err) { filed = false; console.error('[Dossiers]', err); } }
      if (filed) this.lighten(); // une fois les mails classés et rangés, leur contenu quitte le PC
      this.store.save();
    } finally {
      this.running = false;
      this.emit('sync:status', { running: false, added, errors, at: new Date().toISOString() });
      if (added) this.emit('mails:changed', {});
      if (this.again) { this.again = false; setTimeout(() => this.syncAll().catch(() => {}), 300); }
      this.autoReclassify().catch((e) => console.error('[Classement]', e.message));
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
          const raw = await readMails(client, todo); // sans les pièces jointes
          for (const msg of raw) {
            const { parsed } = msg;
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
              attachments: [],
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
            this.attachHtml(mail, parsed, msg.files);
            fresh.push(mail);
          }
        }
      } finally {
        lock.release();
      }
      mails.push(...fresh);
      // Dossier « Envoyés » : un souci ici ne doit pas empêcher la relève de la boîte de réception.
      try { sentCount = await this.syncSent(client, acc); } catch (err) { console.error(`[Envoyés ${acc.label}]`, err.message); }
      try { await this.verify(client, acc); } catch (err) { console.error(`[Vérification ${acc.label}]`, err.message); }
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
      const raw = await readMails(client, todo); // sans les pièces jointes
      for (const msg of raw) {
        const { parsed } = msg;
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
          attachments: [],
        };
        this.attachHtml(item, parsed, msg.files);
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
    if (important.length > 5) this.notify('Nouveaux mails importants', `${important.length} nouveaux mails`);
  }

  // ---------- Contenu des mails : jamais gardé sur le PC ----------
  listOf(kind) { return kind === 'sent' ? (this.store.data.sent || []) : this.store.data.mails; }

  // Emplacement connu sur le serveur : boîte de réception, dossier d'archive / spam, ou dossier « Envoyés ».
  where(kind, item) {
    if (kind === 'sent') return { folder: item.folder, uid: item.uid, validity: item.uidValidity };
    if (item.box) return { folder: item.serverFolder, uid: item.serverUid, validity: item.serverUidValidity };
    return { folder: 'INBOX', uid: item.uid, validity: item.uidValidity };
  }

  // Regroupe des mails par dossier du serveur : Map dossier -> [{ kind, item, uid, validity }].
  byFolder(refs) {
    const map = new Map();
    for (const { kind, item } of refs) {
      const w = this.where(kind, item);
      if (!w.folder) continue;
      if (!map.has(w.folder)) map.set(w.folder, []);
      map.get(w.folder).push({ kind, item, uid: w.uid, validity: w.validity });
    }
    return map;
  }

  // Quels mails encore complets sur ce PC sont bien présents sur le serveur ? Seuls ceux-là seront allégés.
  async verify(client, acc) {
    const refs = ['mail', 'sent'].flatMap((kind) => this.listOf(kind).filter((x) => x.accountId === acc.id && !x.light).map((item) => ({ kind, item })));
    for (const [folder, list] of this.byFolder(refs)) {
      let lock;
      try { lock = await client.getMailboxLock(folder); } catch (_) { continue; }
      try {
        const validity = String(client.mailbox.uidValidity);
        const all = new Set((await client.search({ all: true }, { uid: true })) || []);
        for (const r of list) {
          let ok = r.uid && String(r.validity) === validity && all.has(Number(r.uid));
          if (!ok && r.item.messageId) ok = ((await client.search({ header: { 'message-id': r.item.messageId } }, { uid: true })) || []).length > 0;
          if (ok) this.confirmed.add(`${r.kind}:${r.item.id}`);
        }
      } finally { lock.release(); }
    }
  }

  lighten() {
    const entries = (this.store.data.clients || []).flatMap((c) => c.entries || []);
    const refs = new Map(entries.map((e) => [e.ref, e]));
    for (const kind of ['mail', 'sent']) {
      for (const x of this.listOf(kind)) {
        if (x.light) delete x.snippet; // gardé par une version précédente
        if (x.light || !this.confirmed.has(`${kind}:${x.id}`)) continue;
        const e = refs.get(x.messageId || x.id); // le dossier client garde sa propre version
        if (e && x.htmlKey && !e.htmlKey) e.htmlKey = x.htmlKey;
        for (const k of ['text', 'rich', 'snippet', 'htmlKey', 'attKey', 'htmlChecked', 'htmlMissingAt']) delete x[k];
        x.light = true;
      }
    }
    this.confirmed.clear();
    // Une seule fois : images jointes au texte, gardées dans les dossiers clients par les versions précédentes.
    // (seulement si le mail est toujours sur le serveur, où elles sont relues à l'affichage)
    if (this.html && !this.settings.htmlNoImg) {
      const light = new Set([...this.store.data.mails, ...(this.store.data.sent || [])].filter((x) => x.light).map((x) => x.messageId || x.id));
      this.html.dropImages(entries.filter((e) => light.has(e.ref)).map((e) => e.htmlKey));
      this.settings.htmlNoImg = true;
    }
    this.pruneFiles();
  }

  // Connexion de lecture, gardée un court moment pour ouvrir plusieurs mails à la suite.
  async read(acc, fn) {
    let r = this.readers.get(acc.id);
    if (r && (!r.client.usable || r.sig !== watchSig(acc))) { this.closeReader(acc.id); r = null; }
    if (!r) {
      r = { client: await this.client(acc), sig: watchSig(acc), n: 0 };
      const other = this.readers.get(acc.id); // ouverte entre-temps par un autre clic
      if (other?.client.usable) { r.client.logout().catch(() => {}); r = other; } else this.readers.set(acc.id, r);
    }
    clearTimeout(r.timer);
    r.n++;
    try { return await fn(r.client); } finally {
      r.n--;
      if (!r.n) r.timer = setTimeout(() => this.closeReader(acc.id, r), READ_IDLE);
    }
  }

  closeReader(id, only) {
    const r = this.readers.get(id);
    if (!r || (only && r !== only)) return;
    this.readers.delete(id);
    clearTimeout(r.timer);
    r.client.logout().catch(() => {});
  }

  // Contenu d'un mail allégé, lu sur le serveur : { text, rich, html }. Gardé en mémoire seulement.
  body(kind, id) {
    const k = `${kind}:${id}`;
    const known = this.bodies.get(k);
    if (known) { this.bodies.delete(k); this.bodies.set(k, known); return known; } // le plus récent en dernier
    const job = (async () => {
      const item = this.listOf(kind).find((x) => x.id === id);
      if (!item) throw new Error('Mail introuvable.');
      const parsed = (await this.fetchMail(kind, item, { inline: true }))?.parsed; // images du texte comprises, en mémoire
      if (!parsed) throw new Error('Ce mail n’est plus sur le serveur de messagerie : son contenu ne peut pas être affiché.');
      let html = '';
      if (parsed.html) try { html = sanitize(parsed.html, parsed.attachments || []).trim(); } catch (_) { /* version texte */ }
      return { text: (parsed.text || '').slice(0, TEXT_LIMIT), rich: richOf(parsed), html };
    })();
    this.bodies.set(k, job);
    job.catch(() => this.bodies.delete(k)); // nouvel essai à la prochaine ouverture
    while (this.bodies.size > BODY_CACHE) this.bodies.delete(this.bodies.keys().next().value);
    return job;
  }

  // Contenu d'un mail, qu'il soit encore sur le PC ou non.
  async content(kind, id) {
    const item = this.listOf(kind).find((x) => x.id === id);
    if (!item) throw new Error('Mail introuvable.');
    try {
      if (item.light) return await this.body(kind, id);
    } catch (err) { throw new Error(humanError(err)); }
    let html = null;
    try { html = await this.htmlOf(kind, id); } catch (_) { /* hors connexion : version texte */ }
    return { text: item.text || '', rich: item.rich || '', html };
  }

  // Lit le texte de plusieurs mails d'un coup. each(kind, item, parsed) ; parsed = null si introuvable.
  async readMany(refs, each) {
    for (const acc of this.settings.accounts) {
      const mine = refs.filter((r) => r.item.accountId === acc.id);
      if (!mine.length || acc.enabled === false || !(acc.passwordEnc || acc.refreshTokenEnc)) continue;
      await this.read(acc, async (client) => {
        for (const [folder, list] of this.byFolder(mine)) {
          const left = new Map(list.map((r) => [Number(r.uid), r]));
          let lock = null;
          try { lock = await client.getMailboxLock(folder); } catch (_) { /* dossier disparu */ }
          if (lock) try {
            const validity = String(client.mailbox.uidValidity);
            const uids = list.filter((r) => r.uid && String(r.validity) === validity).map((r) => Number(r.uid));
            for (let i = 0; i < uids.length; i += 25) {
              for (const msg of await readMails(client, uids.slice(i, i + 25))) {
                const r = left.get(Number(msg.uid));
                if (!r) continue;
                left.delete(Number(msg.uid));
                await each(r.kind, r.item, msg.parsed);
              }
            }
          } finally { lock.release(); }
          for (const r of list) if ([...left.values()].includes(r) || !r.uid) await each(r.kind, r.item, null);
        }
      });
    }
  }

  // ---------- Mots-clés modifiés : les mails sont relus ----------
  // Empreinte des règles de classement : si elle change, les mails déjà reçus doivent être relus.
  catSig() {
    const rules = this.store.data.categories.map((c) => [c.id, c.enabled !== false, c.keywords || [], c.strong || [], c.exclude || [], c.fields || {}]);
    return crypto.createHash('sha1').update(JSON.stringify(rules)).digest('hex');
  }

  // Après une relève, ou quand un autre PC a changé les mots-clés. Sur le PC où on les modifie, l'application demande d'abord.
  async autoReclassify() {
    const s = this.settings;
    if (!s.catSig) { s.catSig = this.catSig(); this.store.save(); return 0; } // les mails présents sont déjà classés avec ces mots-clés
    if (s.catSig === this.catSig() || this.localEdit || Date.now() < this.reclassAfter) return 0;
    this.reclassAfter = Date.now() + 30 * 60000; // serveur injoignable : pas d'essai à chaque relève
    const n = await this.reclassify();
    this.reclassAfter = 0;
    if (n) this.emit('mails:changed', {});
    return n;
  }

  // Modifications reçues d'un autre PC : on attend qu'elles soient finies avant de relire.
  reclassifySoon() {
    clearTimeout(this.reclassTimer);
    this.reclassTimer = setTimeout(() => { this.reclassAfter = 0; this.autoReclassify().catch((e) => console.error('[Classement]', e.message)); }, 15000);
  }

  reclassify() {
    this.reclassJob ||= this._reclassify().finally(() => { this.reclassJob = null; });
    return this.reclassJob;
  }

  async _reclassify() {
    const sig = this.catSig();
    const categories = this.store.data.categories;
    let changed = 0;
    const apply = (m, text) => {
      if (m.manual) return; // classé à la main entre-temps
      const r = classify({ ...m, text }, categories);
      if (r.categoryId !== m.categoryId || r.matched !== m.matched) { Object.assign(m, r); changed++; }
    };
    const todo = [];
    for (const m of this.store.data.mails) {
      if (m.manual) continue;
      if (!m.light) apply(m, m.text);
      else if (m.box !== 'spam' && m.box !== 'trash') todo.push({ kind: 'mail', item: m });
    }
    try {
      // Mail introuvable sur le serveur : il garde sa catégorie.
      await this.readMany(todo, (kind, m, parsed) => { if (parsed) apply(m, (parsed.text || '').slice(0, TEXT_LIMIT)); });
    } catch (err) {
      this.store.save();
      throw new Error('Les mails n’ont pas pu être relus : ' + humanError(err));
    }
    if (this.catSig() === sig) { this.settings.catSig = sig; this.localEdit = false; }
    this.store.save();
    return changed;
  }

  // ---------- Dossiers clients : contenu à compléter ----------
  // Un mail allégé ajouté à un dossier y arrive sans son contenu : son texte est relu sur le serveur (pas ses pièces jointes).
  fillEntries() {
    this.fillJob ||= this._fillEntries().finally(() => { this.fillJob = null; });
    return this.fillJob;
  }

  async _fillEntries() {
    const find = (id) => (this.store.data.clients || []).flatMap((c) => c.entries || []).find((e) => e.id === id);
    const todo = (this.store.data.clients || []).flatMap((c) => c.entries || []).filter((e) => e.partial);
    let n = 0;
    for (const { id, ref, mailId } of todo) {
      const same = (x) => x.id === mailId || (ref && x.messageId === ref);
      const m = this.store.data.mails.find(same);
      const kind = m ? 'mail' : 'sent';
      const item = m || (this.store.data.sent || []).find(same);
      if (!item) continue; // ce PC n'a pas ce mail : un autre le complétera
      let got;
      try { got = await this.fetchMail(kind, item); } catch (err) { console.error('[Dossiers]', err.message); break; } // hors connexion : plus tard
      const parsed = got?.parsed;
      const e = find(id); // le dossier a pu changer pendant la lecture
      if (!parsed || !e?.partial) continue;
      e.text = (parsed.text || '').slice(0, 20000);
      const rich = richOf(parsed);
      e.rich = rich.length < 40000 ? rich : '';
      Object.assign(e, { attMeta: got.files, attachments: got.files.map((a) => a.name) });
      const htmlKey = this.html ? this.html.saveParsed(parsed) : '';
      if (htmlKey) e.htmlKey = htmlKey;
      delete e.partial;
      n++;
      this.store.save();
    }
    return n;
  }

  // Fermeture : rien de ce qui a été ouvert ne reste sur le PC.
  closeSession() {
    for (const id of [...this.readers.keys()]) this.closeReader(id);
    this.bodies.clear();
  }

  // Enregistre la version HTML (si le mail en a une, sans ses images jointes) et note le nom des pièces jointes.
  attachHtml(item, parsed, files) {
    if (files) Object.assign(item, { attMeta: files, attachments: files.map((a) => a.name) });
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
    const { kind, item } = this.origin(entry);
    // Mail encore dans la boîte : relu avec ses images. Sinon, la version du dossier (sans images jointes).
    if (item?.light) try { const h = (await this.body(kind, item.id)).html; if (h) return h; } catch (_) { /* version du dossier */ }
    if (entry.htmlKey) {
      const h = this.html.load(entry.htmlKey);
      if (h) return h;
    }
    if (!item || item.light) return null;
    const m = kind === 'mail' ? item : null;
    const s = m ? null : item;
    const h = await this.htmlOf(m ? 'mail' : 'sent', (m || s).id);
    const key = (m || s).htmlKey;
    if (h && key && entry.htmlKey !== key) { entry.htmlKey = key; this.store.save(); }
    return h;
  }

  // Mail d'origine d'un mail rangé dans un dossier client.
  origin(entry) {
    const same = (x) => x.id === entry.mailId || (entry.ref && x.messageId === entry.ref);
    const m = this.store.data.mails.find(same);
    return m ? { kind: 'mail', item: m } : { kind: 'sent', item: (this.store.data.sent || []).find(same) };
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
    const got = await this.fetchMail(kind, item);
    if (!got?.parsed) { item.htmlMissingAt = new Date().toISOString(); return null; }
    delete item.htmlMissingAt;
    this.attachHtml(item, got.parsed, got.files);
    this.store.save();
    return item.htmlKey ? this.html.load(item.htmlKey) : null;
  }

  // Lit un mail (reçu ou envoyé) sur le serveur, sans ses pièces jointes : { parsed, files }, ou null s'il est introuvable.
  fetchMail(kind, item, opts) {
    return this.locate(kind, item, async (client, uid) => (await readMails(client, uid, opts))[0] || null);
  }

  // Trouve un mail sur le serveur et exécute fn(client, uid) dans son dossier. null s'il est introuvable.
  async locate(kind, item, fn) {
    const acc = this.accountById(item.accountId);
    if (!acc) return null;
    const { folder, uid, validity } = this.where(kind, item);
    return this.read(acc, async (client) => {
      // Par son numéro si possible, sinon par son Message-ID.
      const tryIn = async (path, knownUid, knownValidity) => {
        if (!path) return null;
        let lock;
        try { lock = await client.getMailboxLock(path); } catch (_) { return null; }
        try {
          const u = knownUid && (!knownValidity || String(client.mailbox.uidValidity) === String(knownValidity)) ? knownUid : null;
          const r = u && (await client.fetchOne(String(u), { uid: true }, { uid: true })) ? await fn(client, u) : null;
          if (r || !item.messageId) return r;
          const uids = await client.search({ header: { 'message-id': item.messageId } }, { uid: true });
          return uids && uids.length ? await fn(client, uids[uids.length - 1]) : null;
        } finally {
          lock.release();
        }
      };
      // Le mail a pu être déplacé directement dans la messagerie (archivé, supprimé, spam) : on le cherche aussi là.
      let found = await tryIn(folder, uid, validity);
      if (!found && item.messageId) {
        const tried = new Set([folder]);
        for (const special of ['\\All', '\\Archive', '\\Trash', '\\Junk', '\\Sent']) {
          const path = await findSpecial(client, special).catch(() => null);
          if (!path || tried.has(path)) continue;
          tried.add(path);
          found = await tryIn(path, null, null);
          if (found) break;
        }
      }
      return found;
    });
  }

  // Contenu d'une pièce jointe, en mémoire seulement : { name, data }.
  async attachmentData(kind, id, i, name) {
    let item;
    if (kind === 'entry') {
      const entry = (this.store.data.clients || []).flatMap((c) => c.entries || []).find((x) => x.id === id);
      if (!entry) throw new Error('Mail introuvable dans le dossier.');
      ({ kind, item } = this.origin(entry));
      if (!item) throw new Error('Pièce jointe indisponible : le mail d’origine n’est plus dans l’application.');
    } else item = this.listOf(kind).find((x) => x.id === id);
    if (!item) throw new Error('Mail introuvable.');
    let file;
    try { file = await this.locate(kind, item, (client, uid) => readFile(client, uid, Number(i), name)); } catch (err) { throw new Error(humanError(err)); }
    if (!file) throw new Error('Pièce jointe introuvable : le mail n’est plus sur le serveur de messagerie.');
    return file;
  }

  // Supprime de l'application (pas du serveur) les mails trop anciens
  // et ceux des comptes supprimés.
  prune() {
    // Jamais moins que la période relevée : un mail oublié reviendrait à la relève suivante.
    const limit = Date.now() - Math.max(this.settings.retentionDays || 120, (this.settings.daysBack || 30) + 1) * 86400000;
    const accounts = new Set(this.settings.accounts.map((a) => a.id));
    this.store.data.mails = this.store.data.mails.filter(
      (m) => accounts.has(m.accountId) && !(new Date(m.date).getTime() < limit),
    );
    this.store.data.sent = (this.store.data.sent || []).filter(
      (s) => accounts.has(s.accountId) && new Date(s.date).getTime() >= limit,
    );
    this.pruneFiles();
  }

  pruneFiles() {
    // Versions HTML des mails oubliés : supprimées aussi.
    // (celles des mails rangés dans un dossier client sont gardées tant que le dossier les contient)
    const entries = (this.store.data.clients || []).flatMap((c) => c.entries || []);
    if (this.html) this.html.prune([...this.store.data.mails, ...this.store.data.sent, ...entries].map((x) => x.htmlKey));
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
