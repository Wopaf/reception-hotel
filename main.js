const { app, BrowserWindow, ipcMain, Notification, safeStorage, shell, dialog, nativeImage, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Store } = require('./src/store');
const { MailService, PRESETS, humanError } = require('./src/mail');
const { detect } = require('./src/autodetect');
const config = require('./src/config');
const { classify } = require('./src/classifier');
const oauth = require('./src/oauth-ms');
const { createUpdater } = require('./src/updater');
const outgoing = require('./src/outgoing');
const { Clients } = require('./src/clients');
const { htmlToRich, sanitizeMailHtml } = require('./src/richtext');
const { MailHtmlStore } = require('./src/mailhtml');

const SELFTEST = process.argv.includes('--selftest');
if (SELFTEST) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'reception-selftest-')));

// Identifiant Windows de l'app (barre des tâches, notifications). La version de développement et les tests
// (lancés avec electron.exe) en ont un autre, sinon Windows leur associe l'icône d'Electron à la place du logo.
app.setAppUserModelId(app.isPackaged ? 'local.reception.hotel' : 'local.reception.hotel.dev');

let win;
let store;
let mail;
let clients;
let syncTimer;
let updater;
let ctxParams = null; // dernier clic droit (ce qu'il y avait sous la souris)

// ---------- Chiffrement des mots de passe (DPAPI Windows via safeStorage) ----------
const secrets = {
  encrypt(str) {
    if (!str) return '';
    if (safeStorage.isEncryptionAvailable()) return 'v1:' + safeStorage.encryptString(str).toString('base64');
    return 'plain:' + Buffer.from(str, 'utf8').toString('base64');
  },
  decrypt(enc) {
    if (!enc) return '';
    try {
      if (enc.startsWith('v1:')) return safeStorage.decryptString(Buffer.from(enc.slice(3), 'base64'));
      if (enc.startsWith('plain:')) return Buffer.from(enc.slice(6), 'base64').toString('utf8');
    } catch (err) {
      console.error('Déchiffrement impossible', err.message);
    }
    return '';
  },
};

// ---------- Menu du clic droit ----------
// Selon ce qu'il y a sous la souris : texte sélectionné, champ de saisie, image, lien, faute d'orthographe.
function contextMenu(p) {
  ctxParams = p;
  const items = [];
  const add = (id, label, icon, enabled = true) => items.push({ id, label, icon, enabled: !!enabled });
  const sep = () => { if (items.length && items[items.length - 1] !== '-') items.push('-'); };
  const f = p.editFlags || {};
  if (p.isEditable && p.misspelledWord) {
    const sugg = (p.dictionarySuggestions || []).slice(0, 5);
    for (const w of sugg) add('fix:' + w, w, 'spell-check');
    if (!sugg.length) add('none', 'Aucune suggestion', 'spell-check', false);
    add('learn', `Ajouter « ${p.misspelledWord} » au dictionnaire`, 'book-plus');
    sep();
  }
  const link = /^(https?:|mailto:)/i.test(p.linkURL || '') ? p.linkURL : '';
  if (link) {
    add('openLink', /^mailto:/i.test(link) ? 'Écrire à cette adresse…' : 'Ouvrir le lien…', 'external-link');
    add('copyLink', /^mailto:/i.test(link) ? 'Copier l’adresse mail' : 'Copier l’adresse du lien', 'link');
    sep();
  }
  if (p.mediaType === 'image' && p.srcURL) {
    add('copyImage', 'Copier l’image', 'image');
    add('saveImage', 'Enregistrer l’image sous…', 'image-down');
    if (/^https?:/i.test(p.srcURL)) add('copyImageUrl', 'Copier l’adresse de l’image', 'link');
    sep();
  }
  if (p.isEditable) {
    add('undo', 'Annuler', 'undo-2', f.canUndo);
    add('redo', 'Rétablir', 'redo-2', f.canRedo);
    sep();
    add('cut', 'Couper', 'scissors', f.canCut);
    add('copy', 'Copier', 'copy', f.canCopy);
    add('paste', 'Coller', 'clipboard-paste', f.canPaste);
    sep();
    add('selectAll', 'Tout sélectionner', 'text-select', f.canSelectAll);
  } else if ((p.selectionText || '').trim()) {
    add('copy', 'Copier', 'copy');
  }
  while (items[items.length - 1] === '-') items.pop();
  if (items.length) emit('ctx:menu', { items, x: p.x, y: p.y, linkURL: link, linkText: p.linkText || '' });
}

function emit(event, payload) {
  if (win && !win.isDestroyed()) win.webContents.send('event', event, payload);
}

function notify(title, body) {
  if (Notification.isSupported()) {
    const n = new Notification({ title, body, silent: !store.data.settings.sound, icon: path.join(__dirname, 'assets', 'logo_noir_fond_blanc.png') });
    n.on('click', () => { if (win) { win.show(); win.focus(); } });
    n.show();
  }
}

// ---------- Comptes (on ne renvoie jamais les mots de passe à l'interface) ----------
function publicAccount(a) {
  const { passwordEnc, refreshTokenEnc, ...rest } = a;
  return { ...rest, hasPassword: !!passwordEnc, msConnected: !!refreshTokenEnc };
}

function sanitizeAccount(input, previous = {}) {
  const preset = PRESETS[input.provider] || {};
  const acc = {
    ...previous,
    id: previous.id || Store.newId(),
    label: String(input.label || input.user || 'Boîte mail').trim(),
    provider: input.provider || 'imap',
    user: String(input.user || '').trim(),
    host: String(input.host || preset.host || '').trim(),
    port: Number(input.port || preset.port || 993),
    secure: input.secure !== false,
    authType: input.authType || preset.authType || 'password',
    msClientId: String(input.msClientId || previous.msClientId || '').trim(),
    msTenant: String(input.msTenant || previous.msTenant || 'common').trim(),
    enabled: input.enabled !== false,
  };
  if (input.password) acc.passwordEnc = secrets.encrypt(input.password);
  return acc;
}

// ---------- Synchronisation automatique ----------
function scheduleSync() {
  clearInterval(syncTimer);
  const min = Math.max(1, Number(store.data.settings.syncIntervalMin) || 5);
  syncTimer = setInterval(() => mail.syncAll().catch((e) => console.error(e)), min * 60000);
}

// ---------- Rappels des tâches ----------
function checkReminders() {
  const now = Date.now();
  let changed = false;
  for (const t of store.data.tasks) {
    if (t.done || t.notified || !t.due) continue;
    if (new Date(t.due).getTime() <= now) {
      t.notified = true;
      changed = true;
      notify(`Rappel${t.room ? ' — ch. ' + t.room : ''}`, t.title);
      emit('task:due', t);
    }
  }
  if (changed) {
    store.save();
    emit('tasks:changed', {});
  }
}

// ---------- IPC ----------
function registerIpc() {
  const handle = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...args));
  const assertCol = (name) => {
    if (!store.isCollection(name) || name === 'mails' || name === 'sent' || name === 'clients') throw new Error('Collection inconnue : ' + name);
  };

  handle('col:list', (name) => { assertCol(name); return store.list(name); });
  handle('col:upsert', (name, item) => { assertCol(name); return store.upsert(name, item); });
  handle('col:remove', (name, id) => { assertCol(name); store.remove(name, id); return true; });
  handle('col:replace', (name, items) => { assertCol(name); store.replace(name, items); return true; });

  handle('settings:get', () => {
    const { accounts, ...rest } = store.data.settings;
    return { ...rest, accounts: accounts.map(publicAccount) };
  });
  handle('settings:set', (patch) => {
    const { accounts, ...rest } = patch; // les comptes passent par accounts:*
    Object.assign(store.data.settings, rest);
    store.save();
    if ('syncIntervalMin' in rest) scheduleSync();
    return true;
  });

  // Renomme un membre de l'équipe partout : réglages, mails pris en charge, passation, tâches, registres…
  handle('staff:rename', (from, to) => {
    from = String(from || '').trim(); to = String(to || '').trim();
    const s = store.data.settings;
    if (!from || !to || from === to) return true;
    if (s.staff.includes(to)) throw new Error(`« ${to} » fait déjà partie de l’équipe.`);
    s.staff = s.staff.map((n) => (n === from ? to : n));
    for (const k of ['staffColors', 'staffThemes']) {
      if (s[k] && from in s[k]) { s[k][to] = s[k][from]; delete s[k][from]; }
    }
    if (s.currentUser === from) s.currentUser = to;
    const FIELDS = ['assignee', 'author', 'doneBy', 'foundBy', 'by', 'reportedBy', 'addedBy'];
    for (const col of ['mails', 'handover', 'tasks', 'lostFound', 'luggage', 'maintenance', 'cashCounts', 'checklistRuns']) {
      for (const it of store.data[col] || []) {
        for (const f of FIELDS) if (it[f] === from) it[f] = to;
        if (Array.isArray(it.readBy)) it.readBy = it.readBy.map((n) => (n === from ? to : n));
        if (it.replied && it.replied.by === from) it.replied.by = to;
      }
    }
    for (const c of store.data.clients || []) for (const e of c.entries || []) if (e.addedBy === from) e.addedBy = to;
    store.save();
    return true;
  });

  handle('accounts:save', (input) => {
    const list = store.data.settings.accounts;
    const i = list.findIndex((a) => a.id === input.id);
    const acc = sanitizeAccount(input, i >= 0 ? list[i] : {});
    if (i >= 0) list[i] = acc; else list.push(acc);
    mail.tokens.delete(acc.id);
    store.save();
    if (!SELFTEST) mail.watchAll(); // réception instantanée avec les nouveaux réglages
    return publicAccount(acc);
  });
  handle('accounts:remove', (id) => {
    store.data.settings.accounts = store.data.settings.accounts.filter((a) => a.id !== id);
    mail.unwatch(id);
    mail.prune();
    store.save();
    emit('mails:changed', {});
    return true;
  });
  handle('accounts:test', async (id) => {
    const acc = mail.accountById(id);
    if (!acc) throw new Error('Compte introuvable');
    try {
      return await mail.test(acc);
    } catch (err) {
      return { ok: false, error: err.responseText || err.message };
    }
  });
  // ---------- Assistant de connexion d'une boîte mail ----------
  handle('wizard:detect', (email) => detect(email));
  handle('wizard:msConfigured', () => !!config.MS_CLIENT_ID);

  // Teste la boîte AVANT de l'enregistrer : un mauvais mot de passe ne laisse pas de compte cassé.
  handle('wizard:connect', async (draft) => {
    const user = String(draft.email || '').trim();
    const existing = store.data.settings.accounts.find((a) => a.user.toLowerCase() === user.toLowerCase());
    const acc = {
      ...(existing || {}),
      id: existing?.id || Store.newId(),
      label: String(draft.label || existing?.label || user).trim(),
      provider: draft.provider,
      user,
      host: draft.provider === 'gmail' ? PRESETS.gmail.host : draft.provider === 'outlook' ? PRESETS.outlook.host : String(draft.host || '').trim(),
      port: Number(draft.port) || 993,
      smtpHost: draft.smtpHost || existing?.smtpHost || undefined,
      smtpPort: draft.smtpPort || existing?.smtpPort || undefined,
      smtpSecure: draft.smtpSecure ?? existing?.smtpSecure,
      secure: draft.secure !== false,
      authType: draft.provider === 'outlook' ? 'oauth-ms' : 'password',
      enabled: true,
      lastError: '',
    };
    try {
      if (acc.authType === 'oauth-ms') {
        acc.msClientId = String(draft.msClientId || config.MS_CLIENT_ID || '').trim();
        acc.msTenant = config.MS_TENANT;
        if (!acc.msClientId) return { ok: false, error: 'La connexion Microsoft n\'est pas encore configurée dans cette version de l\'application.' };
        const tok = await oauth.interactiveLogin({ clientId: acc.msClientId, tenant: acc.msTenant, loginHint: user, parent: win });
        acc.refreshTokenEnc = secrets.encrypt(tok.refresh_token);
        mail.tokens.set(acc.id, { accessToken: tok.access_token, expires: Date.now() + tok.expires_in * 1000 });
        delete acc.passwordEnc;
      } else {
        const password = String(draft.password || '').replace(acc.provider === 'gmail' ? /\s+/g : /^\s+|\s+$/g, '');
        if (!password) return { ok: false, error: 'Le mot de passe est vide.' };
        if (!acc.host) return { ok: false, error: 'Le serveur de messagerie est inconnu.' };
        acc.passwordEnc = secrets.encrypt(password);
        delete acc.refreshTokenEnc;
      }
      const res = await mail.test(acc);
      // Vérifie aussi l'envoi (sans bloquer : la lecture des mails fonctionne quand même).
      let smtpError = '';
      try { await outgoing.verifySmtp(mail, acc); } catch (err) { smtpError = humanError(err); }
      const list = store.data.settings.accounts;
      const i = list.findIndex((a) => a.id === acc.id);
      if (i >= 0) list[i] = acc; else list.push(acc);
      store.save();
      mail.syncAll().catch(() => {});
      if (!SELFTEST) mail.watchAll();
      return { ok: true, account: publicAccount(acc), messages: res.messages, unseen: res.unseen, smtpError };
    } catch (err) {
      mail.tokens.delete(acc.id);
      return { ok: false, error: humanError(err), auth: !!(err?.authenticationFailed || /AUTHENTICATE|credentials|LOGIN/i.test(err?.responseText || err?.message || '')) };
    }
  });

  handle('accounts:rename', (id, label) => {
    const acc = mail.accountById(id);
    if (acc && String(label || '').trim()) { acc.label = String(label).trim(); store.save(); }
    return true;
  });

  handle('mail:list', () => store.data.mails.map(({ text, rich, ...m }) => m));
  handle('sent:list', () => (store.data.sent || []).map(({ text, rich, ...m }) => m));
  handle('sent:get', (id) => (store.data.sent || []).find((x) => x.id === id) || null);
  handle('mail:get', (id) => store.data.mails.find((m) => m.id === id) || null);
  // Version HTML d'origine (affichage fidèle). null si le mail n'en a pas ou si le serveur est injoignable.
  handle('mail:html', async (kind, id) => {
    try { return kind === 'entry' ? await mail.entryHtml(id) : await mail.htmlOf(kind === 'sent' ? 'sent' : 'mail', id); } catch (err) { console.error('[HTML]', err.message); return null; }
  });
  handle('mail:update', (id, patch) => {
    const m = store.data.mails.find((x) => x.id === id);
    if (!m) return null;
    const allowed = ['status', 'assignee', 'note', 'categoryId'];
    for (const k of allowed) if (k in patch) m[k] = patch[k];
    if ('categoryId' in patch) { m.manual = true; m.matched = null; }
    if (patch.resetCategory) { m.manual = false; Object.assign(m, classify(m, store.data.categories)); }
    m.updatedAt = new Date().toISOString();
    store.save();
    const { text, rich, ...rest } = m;
    return rest;
  });
  // ---------- Actions qui modifient la boîte mail ----------
  const mailAndAccount = (id) => {
    const m = store.data.mails.find((x) => x.id === id);
    if (!m) throw new Error('Mail introuvable.');
    const acc = mail.accountById(m.accountId);
    if (!acc) throw new Error('La boîte de ce mail n’est plus connectée.');
    return { m, acc };
  };
  handle('mail:send', async (id, draft) => {
    const { m, acc } = mailAndAccount(id);
    if (!String(draft.to || '').includes('@')) throw new Error('Adresse du destinataire invalide.');
    try {
      const banner = bannerPath();
      await outgoing.sendReply(mail, acc, m, {
        to: draft.to, cc: draft.cc, subject: draft.subject, text: draft.text, html: draft.html, quote: draft.quote,
        fromName: store.data.settings.hotelName || acc.label,
        bannerPath: draft.withBanner !== false && fs.existsSync(banner) ? banner : null,
      });
    } catch (err) {
      throw new Error('Envoi impossible : ' + humanError(err));
    }
    m.replied = { at: new Date().toISOString(), by: draft.by || '' };
    if (draft.markDone) { m.status = 'done'; m.assignee = m.assignee || draft.by || ''; }
    m.updatedAt = new Date().toISOString();
    store.save();
    // Relève quelques secondes plus tard pour faire apparaître la réponse dans « Envoyés ».
    setTimeout(() => mail.syncAll().catch(() => {}), 4000);
    return true;
  });
  // Nouveau mail (pas une réponse), par exemple depuis un dossier client.
  // Il est rangé tout de suite dans le dossier ; la relève suivante le retrouve dans « Envoyés » sans doublon.
  handle('mail:compose', async (draft) => {
    const list = store.data.settings.accounts;
    const acc = (draft.accountId && mail.accountById(draft.accountId)) || list[0];
    if (!acc) throw new Error('Aucune boîte mail connectée : ajoutez-en une dans Paramètres → Boîtes mail.');
    if (!String(draft.to || '').includes('@')) throw new Error('Adresse du destinataire invalide.');
    const messageId = `<${Store.newId()}@${String(acc.user).split('@')[1] || 'reception.local'}>`;
    if (!SELFTEST) {
      try {
        const banner = bannerPath();
        await outgoing.sendReply(mail, acc, {}, {
          to: draft.to, cc: draft.cc, subject: draft.subject, text: draft.text, html: draft.html, quote: '',
          fromName: store.data.settings.hotelName || acc.label,
          bannerPath: draft.withBanner !== false && fs.existsSync(banner) ? banner : null,
          messageId,
        });
      } catch (err) {
        throw new Error('Envoi impossible : ' + humanError(err));
      }
      setTimeout(() => mail.syncAll().catch(() => {}), 4000);
    }
    // Dans le dossier, le mail garde sa mise en forme (gras, italique, liens…).
    if (draft.clientId) clients.addSent(draft.clientId, { ...draft, messageId, rich: draft.html ? htmlToRich(sanitizeMailHtml(draft.html)) : '' });
    return true;
  });

  // Archiver / spam : le mail est déplacé dans la boîte mail et reste visible dans l'application
  // (dossiers « Archives » et « Spam »). Corbeille : déplacé puis retiré de l'application.
  for (const kind of ['archive', 'spam', 'trash']) {
    handle(`mail:${kind}`, async (id, by) => {
      const { m, acc } = mailAndAccount(id);
      let res;
      try {
        res = SELFTEST ? { folder: { spam: 'Spam', trash: 'Corbeille' }[kind] || 'Archives', uid: null, uidValidity: null } : await outgoing.moveTo(mail, acc, m, kind);
      } catch (err) { throw new Error(humanError(err)); }
      {
        // Le mail reste visible dans l'application (dossier Archives, Spam ou Corbeille).
        Object.assign(m, { box: kind, serverFolder: res.folder, serverUid: res.uid, serverUidValidity: res.uidValidity, movedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
        // Archivé = considéré comme traité ; spam = sort des mails à traiter.
        if (kind !== 'trash' && m.status !== 'done') { m.status = 'done'; if (kind === 'archive' && !m.assignee) m.assignee = by || ''; }
        if (kind === 'spam') clients.forget(m);
      }
      store.save();
      return res.folder;
    });
  }
  // Suppression définitive (depuis la Corbeille) : effacé de la boîte mail et de l'application.
  handle('mail:purge', async (id) => {
    const m = store.data.mails.find((x) => x.id === id);
    if (!m) return true;
    const acc = mail.accountById(m.accountId);
    if (acc && !SELFTEST) {
      try { await outgoing.purge(mail, acc, m); } catch (err) { throw new Error('Suppression impossible : ' + humanError(err)); }
    }
    store.data.mails = store.data.mails.filter((x) => x.id !== id);
    // (sa version HTML est effacée au prochain ménage, sauf si un dossier client la garde)
    store.save();
    return true;
  });
  handle('mail:restore', async (id) => {
    const { m, acc } = mailAndAccount(id);
    if (!m.box) return true;
    try {
      if (!SELFTEST) await outgoing.restore(mail, acc, m);
    } catch (err) { throw new Error(humanError(err)); }
    const wasSpam = m.box === 'spam';
    for (const k of ['box', 'serverFolder', 'serverUid', 'serverUidValidity', 'movedAt']) delete m[k];
    if (wasSpam) { m.status = 'todo'; clients.update(); }
    m.updatedAt = new Date().toISOString();
    store.save();
    // La relève suivante retrouve le mail dans la boîte de réception (même Message-ID) et met à jour son numéro.
    if (!SELFTEST) setTimeout(() => mail.syncAll().catch(() => {}), 1500);
    return true;
  });
  handle('mail:sync', () => mail.syncAll());
  // ---------- Dossiers clients ----------
  handle('clients:list', () => clients.summaries());
  handle('clients:byEmail', (email) => { const c = clients.findByEmail(email); return c ? { id: c.id, name: c.name } : null; });
  handle('clients:get', (id) => clients.get(id));
  handle('clients:save', (input) => { const { entries, ...c } = clients.save(input); return c; });
  handle('clients:remove', (id) => clients.remove(id));
  handle('clients:addEntry', (id, input) => clients.addEntry(id, input));
  handle('clients:removeEntry', (id, entryId) => clients.removeEntry(id, entryId));
  handle('mail:reclassify', () => mail.reclassify());
  handle('mail:syncing', () => mail.running);
  handle('classify:test', (sample) => {
    const r = classify(sample, store.data.categories);
    const cat = store.data.categories.find((c) => c.id === r.categoryId);
    return { category: cat ? cat.name : null, matched: r.matched };
  });

  handle('rates:get', async () => {
    const urls = ['https://api.frankfurter.dev/v1/latest?base=EUR', 'https://api.frankfurter.app/latest?from=EUR'];
    for (const u of urls) {
      try {
        const res = await fetch(u, { signal: AbortSignal.timeout(8000) });
        if (res.ok) return await res.json();
      } catch (_) { /* essai suivant */ }
    }
    throw new Error('Taux de change indisponibles (pas de connexion ?)');
  });

  // ---------- Mises à jour ----------
  handle('update:get', () => updater.state());
  handle('update:check', () => updater.check());
  handle('update:install', () => { store.flush(); updater.install(); return true; });
  // « Quoi de neuf » : notes de la version qui vient d'être installée (une seule fois).
  handle('update:whatsnew', () => {
    const p = store.data.settings.pendingUpdate;
    if (p && p.version === app.getVersion()) {
      store.data.settings.pendingUpdate = null;
      store.save();
      return p;
    }
    return null;
  });
  if (SELFTEST) {
    // Tests : vrai clic droit à un endroit de la fenêtre, et lecture du presse-papiers.
    handle('test:rightclick', (x, y) => {
      const z = win.webContents.getZoomFactor();
      const pos = { x: Math.round(x * z), y: Math.round(y * z), button: 'right', clickCount: 1 };
      win.webContents.sendInputEvent({ type: 'mouseDown', ...pos });
      win.webContents.sendInputEvent({ type: 'mouseUp', ...pos });
      return true;
    });
    handle('test:clipboard', () => clipboard.readText());
    handle('update:simulate', () => emit('update:state', {
      status: 'ready', current: app.getVersion(), version: '9.9.9', percent: 100,
      notes: '<h2>Nouveautés</h2><ul><li><strong>Nouvel écran</strong> de test</li><li>Correction <a href="https://exemple.com" onclick="alert(1)">lien</a></li></ul><script>alert(1)</script><img src=x onerror=alert(1)>',
    }));
  }

  // ---------- Bannière de l'hôtel ajoutée aux mails envoyés ----------
  const bannerData = () => {
    const p = bannerPath();
    return fs.existsSync(p) ? 'data:image/png;base64,' + fs.readFileSync(p).toString('base64') : null;
  };
  handle('banner:get', bannerData);
  handle('banner:choose', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Choisir la bannière des mails',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return null;
    let img = nativeImage.createFromPath(filePaths[0]);
    if (img.isEmpty()) throw new Error('Cette image ne peut pas être lue. Essayez un fichier PNG ou JPG.');
    // Largeur limitée à 1200 px (affichée à 600 px dans les mails) : nette sur tous les écrans et légère à envoyer.
    if (img.getSize().width > 1200) img = img.resize({ width: 1200, quality: 'best' });
    fs.writeFileSync(bannerPath(), img.toPNG());
    const { width, height } = img.getSize();
    store.data.settings.mailBanner = { width, height, updatedAt: new Date().toISOString() };
    store.save();
    return bannerData();
  });
  handle('banner:remove', () => {
    if (fs.existsSync(bannerPath())) fs.unlinkSync(bannerPath());
    store.data.settings.mailBanner = null;
    store.save();
    return true;
  });

  // ---------- Taille de l'interface (zoom global) ----------
  handle('ui:zoom', (factor) => setZoom(factor));

  // Action choisie dans le menu du clic droit (affiché par l'interface, au style de l'application).
  handle('ctx:do', (id) => {
    const wc = win?.webContents;
    const p = ctxParams;
    if (!wc || !p) return false;
    if (String(id).startsWith('fix:')) { wc.replaceMisspelling(String(id).slice(4)); return true; }
    switch (id) {
      case 'undo': case 'redo': case 'cut': case 'copy': case 'paste': case 'selectAll': wc[id](); break;
      case 'learn': wc.session.addWordToSpellCheckerDictionary(p.misspelledWord); break;
      case 'copyImage': wc.copyImageAt(p.x, p.y); break;
      case 'saveImage': wc.downloadURL(p.srcURL); break;
      case 'copyImageUrl': clipboard.writeText(p.srcURL); break;
      case 'copyLink': clipboard.writeText(p.linkURL.replace(/^mailto:/i, '').split('?')[0]); break;
      default: return false;
    }
    return true;
  });
  handle('open:external', (url) => {
    if (/^(https?:|mailto:|tel:)/i.test(url)) shell.openExternal(url);
    return true;
  });
  handle('data:folder', () => shell.openPath(app.getPath('userData')));
  handle('data:export', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Exporter une sauvegarde',
      defaultPath: `reception-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePath) return false;
    store.flush();
    fs.copyFileSync(store.file, filePath);
    return filePath;
  });
}

// Fichier de la bannière, rangé avec les données de l'application.
function bannerPath() {
  return path.join(app.getPath('userData'), 'banniere.png');
}

function setZoom(factor) {
  const f = Math.round(Math.min(1.2, Math.max(0.8, Number(factor) || 1)) * 10) / 10;
  store.data.settings.uiZoom = f;
  store.save();
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor(f);
  emit('ui:zoom', f);
  return f;
}

// ---------- Fenêtre ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1050,
    minHeight: 650,
    title: 'Réception Hôtel',
    icon: path.join(__dirname, 'assets', 'logo_noir_fond_blanc.png'),
    backgroundColor: '#f4f6f9',
    autoHideMenuBar: true,
    show: !SELFTEST || !!process.env.SELFTEST_SHOTS,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('context-menu', (_e, p) => contextMenu(p));

  if (SELFTEST) {
    win.webContents.on('console-message', async (e) => {
      const msg = e.message;
      console.log(`[renderer] ${msg}`);
      if (msg.startsWith('SHOT ') && process.env.SELFTEST_SHOTS) {
        try {
          const img = await win.webContents.capturePage();
          fs.writeFileSync(path.join(process.env.SELFTEST_SHOTS, msg.slice(5) + '.png'), img.toPNG());
        } catch (err) { console.log('capture impossible', msg, err.message); }
      }
      if (/^SELFTEST (OK|FAIL)/.test(msg)) {
        process.exitCode = msg.startsWith('SELFTEST OK') ? 0 : 1;
        app.quit();
      }
    });
    win.webContents.on('did-finish-load', () => {
      win.webContents.executeJavaScript(`App.selftest(${JSON.stringify(process.env.SELFTEST_ONLY || '')})`); // SELFTEST_ONLY=mails,cash : seulement ces écrans
    });
    setTimeout(() => { console.log('SELFTEST timeout'); process.exitCode = 2; app.quit(); }, 60000);
  }

  // Taille de l'interface : réglage mémorisé, et raccourcis Ctrl + / Ctrl − / Ctrl 0.
  win.webContents.on('did-finish-load', () => setZoom(Number(store.data.settings.uiZoom) || 1)); // ramène les anciennes tailles (ex. « Énorme ») dans les limites
  win.webContents.on('before-input-event', (e, input) => {
    if (!input.control || input.type !== 'keyDown') return;
    const cur = Number(store.data.settings.uiZoom) || 1;
    if (['+', '=', 'Add'].includes(input.key)) { e.preventDefault(); setZoom(cur + 0.1); }
    else if (['-', 'Subtract'].includes(input.key)) { e.preventDefault(); setZoom(cur - 0.1); }
    else if (input.key === '0') { e.preventDefault(); setZoom(1); }
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));
  clients = new Clients(store);
  mail = new MailService({ store, secrets, emit, notify, html: new MailHtmlStore(app.getPath('userData')), afterSync: () => { if (clients.update()) emit('clients:changed', {}); } });
  if (SELFTEST) {
    require('./src/demo').seedDemo(store).forEach((l) => console.log('[classement] ' + l));
    store.data.settings.clientsAutoRemoved = true;
    clients.save({ name: 'Marie Dupont', emails: ['marie.dupont@exemple.fr'], notes: 'Cliente fidèle, préfère une chambre au calme.' });
    clients.save({ name: 'Jean Martin', emails: ['j.martin@exemple.fr'] });
    fs.copyFileSync(path.join(__dirname, 'assets', 'logo_noir_fond_blanc.png'), bannerPath()); // bannière de démonstration
  }
  // Dossiers clients : retire une fois ceux créés automatiquement par l'ancienne version, puis range les mails.
  try { clients.removeOldAuto(); clients.update(); } catch (err) { console.error('[Dossiers]', err); }
  updater = createUpdater({ emit, store });
  registerIpc();
  createWindow();
  if (!SELFTEST) {
    scheduleSync();
    setTimeout(() => mail.syncAll().catch((e) => console.error(e)), 3000);
    setTimeout(() => mail.watchAll(), 5000); // réception instantanée des nouveaux mails
    setInterval(checkReminders, 20000);
    setTimeout(checkReminders, 2000);
  }
});

app.on('before-quit', () => { if (store) store.flush(); if (mail) mail.unwatchAll(); });
app.on('window-all-closed', () => app.quit());
