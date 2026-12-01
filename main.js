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
const { AttachmentStore, DANGEROUS } = require('./src/attachments');
const { dueOccurrence } = require('./src/reminders');
const { Cloud, memoryBackend } = require('./src/cloud');

const SELFTEST = process.argv.includes('--selftest');
// Le son des notifications peut être joué sans clic préalable dans la fenêtre.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
let attStore = null; // pièces jointes enregistrées (dossier « mails-pj »)
let cloud = null; // synchronisation entre PC (Firebase)
const cloudTestBase = { password: 'secret' }; // tests automatiques : « Firebase » en mémoire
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

// Raccourcis : seulement ce qu'il faut (nom, pictogramme, cible), avec des longueurs raisonnables.
// Raccourcis du menu : liens (cible) et menus (type « menu », qui regroupent des liens via « parent »).
function cleanShortcuts(list) {
  const items = (Array.isArray(list) ? list : []).slice(0, 80).map((x) => ({
    id: String(x.id || '').slice(0, 40) || require('crypto').randomUUID(),
    name: String(x.name || '').trim().slice(0, 60) || (x.type === 'menu' ? 'Menu' : 'Raccourci'),
    icon: /^[a-z0-9-]{1,60}$/.test(String(x.icon || '')) ? x.icon : (x.type === 'menu' ? 'folder' : 'link'),
    ...(x.type === 'menu' ? { type: 'menu' } : { target: String(x.target || '').trim().slice(0, 2000), parent: String(x.parent || '').slice(0, 40) }),
  })).filter((x) => x.type === 'menu' || x.target);
  const menus = new Set(items.filter((x) => x.type === 'menu').map((x) => x.id));
  for (const x of items) if (x.parent !== undefined && !menus.has(x.parent)) x.parent = '';
  return items;
}
// « www.site.fr » ou « site.fr » → https://… ; un chemin de l'ordinateur reste tel quel.
function shortcutTarget(t) {
  t = String(t || '').trim().replace(/^"(.*)"$/, '$1');
  if (/^(https?:|mailto:)/i.test(t)) return t;
  if (/^[a-z]:[\\/]|^\\\\/i.test(t)) return t; // C:\… ou \\serveur\…
  if (/^[\w-]+(\.[\w-]+)+(\/|$)/i.test(t)) return 'https://' + t;
  return t;
}

// ---------- Connexion internet ----------
// Vraie vérification (pas seulement « carte réseau branchée ») : connexion rapide à deux serveurs très fiables.
let netOnline = true;
function probe(host) {
  return new Promise((resolve) => {
    const sock = require('net').connect({ host, port: 443, timeout: 4000 });
    const done = (ok) => { sock.destroy(); resolve(ok); };
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}
async function checkNet() {
  const ok = (await Promise.all(['1.1.1.1', '8.8.8.8'].map(probe))).some(Boolean);
  if (ok !== netOnline) {
    netOnline = ok;
    emit('net:status', ok);
    if (ok && mail) mail.kick(); // connexion revenue : relève tout de suite
  }
  return ok;
}

// ---------- Déplacer un mail (Archives, Spam, Corbeille) ----------
// Sur le serveur, puis dans l'application (le mail reste visible dans le dossier correspondant).
async function moveMail(m, kind, by) {
  const acc = mail.accountById(m.accountId);
  if (!acc) throw new Error('Boîte mail introuvable pour ce mail.');
  let res;
  try {
    res = SELFTEST ? { folder: { spam: 'Spam', trash: 'Corbeille' }[kind] || 'Archives', uid: null, uidValidity: null } : await outgoing.moveTo(mail, acc, m, kind);
  } catch (err) { throw new Error(humanError(err)); }
  Object.assign(m, { box: kind, serverFolder: res.folder, serverUid: res.uid, serverUidValidity: res.uidValidity, movedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  // Archivé = considéré comme traité ; spam = sort des mails à traiter.
  if (kind !== 'trash' && m.status !== 'done') { m.status = 'done'; if (kind === 'archive' && !m.assignee) m.assignee = by || ''; }
  if (kind === 'spam') clients.forget(m);
  store.save();
  return res.folder;
}

// ---------- Expéditeurs indésirables ----------
// Adresses complètes (pub@exemple.fr) ou domaines entiers (@exemple.fr).
const normAddr = (a) => String(a || '').trim().toLowerCase().replace(/^.*<([^>]+)>.*$/, '$1');
function cleanSpamList(list) {
  return [...new Set((Array.isArray(list) ? list : []).map(normAddr)
    .map((x) => (x.includes('@') ? x : '@' + x))
    .filter((x) => /^[^\s@]*@[^\s@]+\.[^\s@]+$/.test(x)))].slice(0, 2000);
}
const spamList = () => store.data.settings.spamSenders || [];
function isBlocked(addr) {
  const a = normAddr(addr);
  if (!a.includes('@')) return false;
  const domain = a.slice(a.indexOf('@'));
  return spamList().some((x) => x === a || (x.startsWith('@') && (domain === x || domain.endsWith('.' + x.slice(1)))));
}
function blockSender(addr) {
  const a = normAddr(addr);
  if (!a.includes('@') || isBlocked(a)) return '';
  store.data.settings.spamSenders = cleanSpamList([...spamList(), a]);
  store.save();
  emit('settings:changed', {});
  return a;
}
function unblockSender(addr) {
  const a = normAddr(addr);
  const before = spamList().length;
  // Retire l'adresse (un domaine entier n'est retiré que si c'est lui qu'on demande : « @domaine.fr »).
  store.data.settings.spamSenders = spamList().filter((x) => x !== a);
  if (spamList().length !== before) { store.save(); emit('settings:changed', {}); }
  return true;
}
// Après chaque relève : les nouveaux mails des expéditeurs indésirables vont directement dans Spam.
let autoSpamRunning = false;
async function autoSpam() {
  if (autoSpamRunning) return;
  const todo = store.data.mails.filter((m) => !m.box && !m.spamChecked && isBlocked(m.from));
  for (const m of store.data.mails) if (!m.box && !m.spamChecked) m.spamChecked = true;
  if (!todo.length) return;
  autoSpamRunning = true;
  let moved = 0;
  try {
    for (const m of todo) {
      try { await moveMail(m, 'spam', ''); m.autoSpam = true; moved++; } catch (err) { console.error('[Spam auto]', err.message); }
    }
  } finally {
    autoSpamRunning = false;
    store.save();
    if (moved) emit('mails:changed', {});
  }
}

function emit(event, payload) {
  if (win && !win.isDestroyed()) win.webContents.send('event', event, payload);
}

function notify(title, body) {
  if (Notification.isSupported()) {
    // Son : activé par défaut (réglage « Son des notifications »). Il est joué par l'application elle-même,
    // pour être entendu même si Windows coupe le son des notifications ; la notification Windows reste donc silencieuse.
    if (store.data.settings.sound !== false) emit('sound:play', {});
    const n = new Notification({ title, body, silent: true, icon: path.join(__dirname, 'assets', 'logo_noir_fond_blanc.png') });
    n.on('click', () => { if (win) { win.show(); win.focus(); } });
    n.show();
  }
}

// ---------- Rappels ----------
// Vérifiés toutes les 15 secondes : à l'échéance, notification Windows, fenêtre ramenée au premier plan
// et clignotante, et grande alerte dans l'application (avec son).
function checkReminders() {
  const now = Date.now();
  let fired = 0;
  for (const r of store.data.reminders || []) {
    const occ = dueOccurrence(r, now);
    if (!occ) continue;
    if (occ.snooze) delete r.snoozeUntil; else r.firedKey = occ.key;
    r.lastFiredAt = new Date(now).toISOString();
    fired++;
    const at = new Date(occ.time).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    notify(`Rappel — ${at}`, r.title + (r.who ? ` (pour ${r.who})` : ''));
    emit('reminder:due', { ...r, dueAt: occ.time });
  }
  if (!fired) return 0;
  store.save();
  emit('reminders:changed', {});
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.flashFrame(true);
  }
  return fired;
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
    if ('shortcuts' in rest) rest.shortcuts = cleanShortcuts(rest.shortcuts);
    if ('spamSenders' in rest) rest.spamSenders = cleanSpamList(rest.spamSenders);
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

  // ---------- Pièces jointes ----------
  const MAX_SEND = 20 * 1024 * 1024; // la plupart des messageries refusent au-delà de 20 à 25 Mo
  const fileInfo = (f) => {
    try {
      const st = fs.statSync(f);
      return st.isFile() ? { path: f, name: path.basename(f), size: st.size } : null;
    } catch (_) { return null; }
  };
  const checkFiles = (files) => {
    const list = (Array.isArray(files) ? files : []).map(String).map(fileInfo);
    if (list.some((x) => !x)) throw new Error('Un fichier joint est introuvable : il a peut-être été déplacé ou supprimé.');
    const total = list.reduce((n, x) => n + x.size, 0);
    if (total > MAX_SEND) throw new Error(`Pièces jointes trop lourdes (${(total / 1048576).toFixed(1)} Mo) : 20 Mo au maximum par mail.`);
    return list.map((x) => x.path);
  };
  // Choisir des fichiers à joindre (fenêtre Windows « Ouvrir »).
  handle('att:pick', async () => {
    if (SELFTEST) {
      const f = path.join(os.tmpdir(), 'reception-test-piece-jointe.txt');
      fs.writeFileSync(f, 'Pièce jointe de test');
      return [fileInfo(f)];
    }
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Joindre des fichiers', properties: ['openFile', 'multiSelections'] });
    return canceled ? [] : filePaths.map(fileInfo).filter(Boolean);
  });
  // Fichiers glissés dans la fenêtre d'écriture : nom et taille.
  handle('att:stat', (paths) => (Array.isArray(paths) ? paths : []).map(String).map(fileInfo).filter(Boolean));
  // Ouvrir une pièce jointe avec le programme habituel de Windows (lecteur PDF, visionneuse d'images…).
  handle('att:open', async (kind, id, i, name) => {
    const f = await mail.attachmentFile(kind, id, i, name);
    if (DANGEROUS.test(f.name)) throw new Error(`Par sécurité, « ${f.name} » ne peut pas être ouvert directement (programme ou script). Téléchargez-le si vous êtes sûr de sa provenance.`);
    if (SELFTEST) return f.path;
    const err = await shell.openPath(f.path);
    if (err) throw new Error('Impossible d’ouvrir ce fichier : ' + err);
    return f.path;
  });
  // Télécharger (enregistrer sous…) une pièce jointe, dans « Téléchargements » par défaut.
  handle('att:save', async (kind, id, i, name) => {
    const f = await mail.attachmentFile(kind, id, i, name);
    const { canceled, filePath } = SELFTEST ? { filePath: path.join(os.tmpdir(), `reception-test-${Date.now()}-${f.name}`) } : await dialog.showSaveDialog(win, {
      title: 'Enregistrer la pièce jointe',
      defaultPath: path.join(app.getPath('downloads'), f.name),
    });
    if (canceled || !filePath) return '';
    fs.copyFileSync(f.path, filePath);
    return filePath;
  });
  // Afficher le fichier téléchargé dans l'explorateur.
  handle('app:selftest', () => SELFTEST);
  // ---------- Synchronisation entre PC (Firebase) ----------
  handle('cloud:status', () => cloud.status());
  handle('cloud:connect', (input) => cloud.connect(input || {}));
  handle('cloud:disconnect', () => cloud.disconnect());
  handle('cloud:retry', async () => { await cloud.start(); return cloud.status(); });
  // « Utiliser sans synchronisation » : ce PC seulement (on peut connecter Firebase plus tard dans Paramètres → Données).
  handle('cloud:skip', () => { store.data.settings.cloudSkipped = true; store.save(); return cloud.status(); });
  handle('reminders:check', () => checkReminders());
  handle('app:version', () => app.getVersion());
  handle('att:reveal', (p) => { if (p && fs.existsSync(p)) shell.showItemInFolder(p); return true; });

  handle('mail:list', () => store.data.mails.map(({ text, rich, ...m }) => m));
  handle('sent:list', () => (store.data.sent || []).map(({ text, rich, ...m }) => m));
  handle('sent:get', (id) => (store.data.sent || []).find((x) => x.id === id) || null);
  handle('mail:get', (id) => store.data.mails.find((m) => m.id === id) || null);
  // Version HTML d'origine (affichage fidèle). null si le mail n'en a pas ou si le serveur est injoignable.
  handle('mail:html', async (kind, id) => {
    try { return kind === 'entry' ? await mail.entryHtml(id) : await mail.htmlOf(kind === 'sent' ? 'sent' : 'mail', id); } catch (err) { console.error('[HTML]', err.message); return null; }
  });
  // Télécharger un mail en PDF : en-tête (objet, de, à, date) puis le contenu avec sa mise en forme d'origine.
  // opts.header = false : seulement le contenu du mail, sans l'en-tête (objet, de, à, date).
  handle('mail:pdf', async (id, opts = {}) => {
    const m = store.data.mails.find((x) => x.id === id);
    if (!m) throw new Error('Mail introuvable.');
    let html = null;
    try { html = await mail.htmlOf('mail', id); } catch (_) { /* hors connexion : version texte */ }
    const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const date = new Date(m.date).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const body = html || `<div style="white-space:pre-wrap">${esc(m.text || m.snippet || '')}</div>`;
    const page = `<!doctype html><html><head><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; font-src data: https:">
      <style>
        body { font-family: Arial, Helvetica, sans-serif; font-size: 13px; color: #222; margin: 0; }
        .pdf-head { border-bottom: 1px solid #ccc; padding-bottom: 12px; margin-bottom: 18px; }
        .pdf-head h1 { font-size: 18px; margin: 0 0 10px; }
        .pdf-head table { border-collapse: collapse; font-size: 12px; }
        .pdf-head td { padding: 2px 12px 2px 0; vertical-align: top; }
        .pdf-head td:first-child { color: #777; }
        .pdf-body img { max-width: 100%; height: auto; }
      </style></head><body>
      ${opts.header === false ? '' : `<div class="pdf-head"><h1>${esc(m.subject)}</h1><table>
        <tr><td>De</td><td>${esc(m.fromName ? `${m.fromName} <${m.from}>` : m.from)}</td></tr>
        <tr><td>À</td><td>${esc(m.to)}</td></tr>
        <tr><td>Date</td><td>${esc(date)}</td></tr>
        ${m.attachments?.length ? `<tr><td>Pièces jointes</td><td>${esc(m.attachments.join(', '))}</td></tr>` : ''}
      </table></div>`}
      <div class="pdf-body">${body}</div></body></html>`;
    const safeName = String(m.subject || 'mail').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'mail';
    const { canceled, filePath } = SELFTEST ? { filePath: path.join(os.tmpdir(), `reception-test-${Date.now()}.pdf`) } : await dialog.showSaveDialog(win, {
      title: 'Enregistrer le mail en PDF',
      defaultPath: path.join(app.getPath('documents'), `${safeName}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return '';
    // Fenêtre invisible, sans scripts ni accès à l'application : sert seulement à mettre en page le PDF.
    const tmp = path.join(os.tmpdir(), `reception-mail-${Date.now()}.html`);
    fs.writeFileSync(tmp, page, 'utf8');
    const pdfWin = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
    try {
      await pdfWin.loadFile(tmp);
      const data = await pdfWin.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } });
      fs.writeFileSync(filePath, data);
    } finally {
      pdfWin.destroy();
      fs.unlink(tmp, () => {});
    }
    return filePath;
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
    const files = checkFiles(draft.files);
    try {
      const banner = bannerPath();
      const header = bannerPath('header');
      await outgoing.sendReply(mail, acc, m, {
        to: draft.to, cc: draft.cc, subject: draft.subject, text: draft.text, html: draft.html, quote: draft.quote,
        fromName: store.data.settings.hotelName || acc.label,
        bannerPath: draft.withBanner !== false && fs.existsSync(banner) ? banner : null,
        headerPath: draft.withBanner !== false && fs.existsSync(header) ? header : null,
        files,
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
    const files = checkFiles(draft.files);
    if (!SELFTEST) {
      try {
        const banner = bannerPath();
        const header = bannerPath('header');
        await outgoing.sendReply(mail, acc, {}, {
          to: draft.to, cc: draft.cc, subject: draft.subject, text: draft.text, html: draft.html, quote: '',
          fromName: store.data.settings.hotelName || acc.label,
          bannerPath: draft.withBanner !== false && fs.existsSync(banner) ? banner : null,
          headerPath: draft.withBanner !== false && fs.existsSync(header) ? header : null,
          messageId, files,
        });
      } catch (err) {
        throw new Error('Envoi impossible : ' + humanError(err));
      }
      setTimeout(() => mail.syncAll().catch(() => {}), 4000);
    }
    // Dans le dossier, le mail garde sa mise en forme (gras, italique, liens…).
    if (draft.clientId) {
      const att = files.length ? attStore.saveFiles(files) : { key: '', meta: [] };
      clients.addSent(draft.clientId, { ...draft, messageId, rich: draft.html ? htmlToRich(sanitizeMailHtml(draft.html)) : '', attKey: att.key, attMeta: att.meta });
    }
    return true;
  });

  // Archiver / spam : le mail est déplacé dans la boîte mail et reste visible dans l'application
  // (dossiers « Archives » et « Spam »). Corbeille : déplacé puis retiré de l'application.
  for (const kind of ['archive', 'spam', 'trash']) {
    handle(`mail:${kind}`, async (id, by) => {
      const { m } = mailAndAccount(id);
      const folder = await moveMail(m, kind, by);
      // Classé en spam à la main : l'expéditeur rejoint la liste des expéditeurs indésirables.
      const blocked = kind === 'spam' ? blockSender(m.from) : '';
      return { folder, blocked };
    });
  }
  // Expéditeurs indésirables (Paramètres → Mails).
  handle('spam:block', (addr) => blockSender(addr));
  handle('spam:unblock', (addr) => unblockSender(addr));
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
    for (const k of ['box', 'serverFolder', 'serverUid', 'serverUidValidity', 'movedAt', 'autoSpam']) delete m[k];
    // « Ce n'est pas un spam » : l'expéditeur sort de la liste des indésirables.
    if (wasSpam) { m.status = 'todo'; unblockSender(m.from); clients.update(); }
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
  handle('clients:entryNote', (id, entryId, text, by) => clients.setEntryNote(id, entryId, text, by));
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
    // Tests : simule une coupure / le retour de la connexion internet.
    handle('test:net', (ok) => { netOnline = !!ok; emit('net:status', netOnline); return true; });
    // Tests : vrai clic droit à un endroit de la fenêtre, et lecture du presse-papiers.
    handle('test:rightclick', (x, y) => {
      const z = win.webContents.getZoomFactor();
      const pos = { x: Math.round(x * z), y: Math.round(y * z), button: 'right', clickCount: 1 };
      win.webContents.sendInputEvent({ type: 'mouseDown', ...pos });
      win.webContents.sendInputEvent({ type: 'mouseUp', ...pos });
      return true;
    });
    handle('test:clipboard', () => clipboard.readText());
    // Simule une modification faite sur un autre PC (écrite directement dans la base de test).
    handle('test:cloudRemote', (col, item) => memoryBackend(cloudTestBase).write(`rh/c/${col}/${encodeURIComponent(item.id)}`, { d: JSON.stringify(item) }));
    handle('test:attachment', (id) => {
      const m = store.data.mails.find((x) => x.id === id);
      const f = path.join(os.tmpdir(), 'Facture test.pdf');
      fs.writeFileSync(f, '%PDF-1.4 test');
      const { key, meta } = attStore.saveFiles([f]);
      Object.assign(m, { attKey: key, attMeta: meta, attachments: meta.map((a) => a.name) });
      store.save();
      return meta;
    });
    handle('test:autospam', async () => { for (const m of store.data.mails) delete m.spamChecked; await autoSpam(); return true; });
    handle('update:simulate', () => emit('update:state', {
      status: 'ready', current: app.getVersion(), version: '9.9.9', percent: 100,
      notes: '<h2>Nouveautés</h2><ul><li><strong>Nouvel écran</strong> de test</li><li>Correction <a href="https://exemple.com" onclick="alert(1)">lien</a></li></ul><script>alert(1)</script><img src=x onerror=alert(1)>',
    }));
  }

  // ---------- Bannière de l'hôtel ajoutée aux mails envoyés ----------
  const bannerData = (kind) => {
    const p = bannerPath(kind);
    return fs.existsSync(p) ? 'data:image/png;base64,' + fs.readFileSync(p).toString('base64') : null;
  };
  handle('banner:get', (kind) => bannerData(kind));
  handle('banner:choose', async (kind = 'footer') => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: kind === 'header' ? 'Choisir l’en-tête des mails' : 'Choisir le pied de page des mails',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] }],
      properties: ['openFile'],
    });
    if (canceled || !filePaths[0]) return null;
    let img = nativeImage.createFromPath(filePaths[0]);
    if (img.isEmpty()) throw new Error('Cette image ne peut pas être lue. Essayez un fichier PNG ou JPG.');
    // Largeur limitée à 1200 px (affichée à 600 px dans les mails) : nette sur tous les écrans et légère à envoyer.
    if (img.getSize().width > 1200) img = img.resize({ width: 1200, quality: 'best' });
    fs.writeFileSync(bannerPath(kind), img.toPNG());
    const { width, height } = img.getSize();
    store.data.settings[kind === 'header' ? 'mailHeader' : 'mailBanner'] = { width, height, updatedAt: new Date().toISOString() };
    store.save();
    return bannerData(kind);
  });
  handle('banner:remove', (kind = 'footer') => {
    if (fs.existsSync(bannerPath(kind))) fs.unlinkSync(bannerPath(kind));
    store.data.settings[kind === 'header' ? 'mailHeader' : 'mailBanner'] = null;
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
  // Raccourcis du menu de gauche : site web (navigateur), application ou dossier de l'ordinateur.
  handle('shortcut:open', async (id) => {
    const sc = (store.data.settings.shortcuts || []).find((x) => x.id === id);
    if (!sc) throw new Error('Raccourci introuvable.');
    const t = shortcutTarget(sc.target);
    if (/^(https?:|mailto:)/i.test(t)) { await shell.openExternal(t); return true; }
    if (!fs.existsSync(t)) throw new Error(`Introuvable sur cet ordinateur : ${t}`);
    const err = await shell.openPath(t);
    if (err) throw new Error(`Impossible d'ouvrir « ${sc.name} » : ${err}`);
    return true;
  });
  handle('shortcut:pick', async (kind) => {
    const res = await dialog.showOpenDialog(win, kind === 'folder'
      ? { title: 'Choisir un dossier', properties: ['openDirectory'] }
      : { title: 'Choisir une application ou un fichier', properties: ['openFile'], defaultPath: process.env.ProgramFiles || undefined,
        filters: [{ name: 'Applications et raccourcis', extensions: ['exe', 'lnk', 'url', 'bat', 'cmd', 'appref-ms'] }, { name: 'Tous les fichiers', extensions: ['*'] }] });
    return res.canceled ? '' : res.filePaths[0] || '';
  });
  handle('net:status', () => netOnline);
  handle('net:check', () => (SELFTEST ? netOnline : checkNet()));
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
// Images des mails : « footer » = pied de page (bannière historique), « header » = en-tête.
function bannerPath(kind = 'footer') {
  return path.join(app.getPath('userData'), kind === 'header' ? 'entete.png' : 'banniere.png');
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
  attStore = new AttachmentStore(app.getPath('userData'));
  mail = new MailService({ store, secrets, emit, notify, html: new MailHtmlStore(app.getPath('userData')), att: attStore, afterSync: () => {
    if (cloud && cloud.applyPending()) emit('mails:changed', {}); // suivi partagé reçu avant que ce PC ait relevé le mail
    if (clients.update()) emit('clients:changed', {});
    autoSpam();
  } });
  // Synchronisation entre plusieurs PC : chaque enregistrement envoie ce qui a changé ; ce qui arrive d'un autre PC est appliqué ici.
  cloud = new Cloud({
    store, secrets, emit, dir: app.getPath('userData'), bannerPath,
    backendFactory: SELFTEST ? () => memoryBackend(cloudTestBase) : undefined, // tests : base en mémoire
    onRemote: (cols) => {
      if (cols.includes('settings')) { scheduleSync(); if (!SELFTEST) mail.watchAll(); }
      if (cols.includes('categories')) mail.reclassify();
      if (cols.includes('mailstate') || cols.includes('categories')) emit('mails:changed', {});
      if (cols.includes('clients')) emit('clients:changed', {});
      if (cols.includes('reminders')) emit('reminders:changed', {});
    },
  });
  store.onSave = () => { if (!cloud.applying) cloud.scheduleOut(); };
  mail.isBlocked = isBlocked;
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
    checkNet();
    setInterval(checkNet, 15000); // connexion internet : vérifiée toutes les 15 secondes
    setInterval(checkReminders, 15000); // rappels
    setTimeout(checkReminders, 4000);
    cloud.start(); // synchronisation entre PC (si Firebase est configuré)
  }
});

app.on('before-quit', () => { if (store) store.flush(); if (cloud) { cloud.syncOut(); cloud.flushState(); } if (mail) mail.unwatchAll(); });
app.on('window-all-closed', () => app.quit());
