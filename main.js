const { app, BrowserWindow, ipcMain, Notification, safeStorage, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Store } = require('./src/store');
const { MailService, PRESETS } = require('./src/mail');
const { classify } = require('./src/classifier');
const oauth = require('./src/oauth-ms');
const { createUpdater } = require('./src/updater');

const SELFTEST = process.argv.includes('--selftest');
if (SELFTEST) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'reception-selftest-')));

app.setAppUserModelId('local.reception.hotel');

let win;
let store;
let mail;
let syncTimer;
let updater;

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

function emit(event, payload) {
  if (win && !win.isDestroyed()) win.webContents.send('event', event, payload);
}

function notify(title, body) {
  if (Notification.isSupported()) {
    const n = new Notification({ title, body, silent: !store.data.settings.sound });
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
    if (!store.isCollection(name) || name === 'mails') throw new Error('Collection inconnue : ' + name);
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

  handle('accounts:save', (input) => {
    const list = store.data.settings.accounts;
    const i = list.findIndex((a) => a.id === input.id);
    const acc = sanitizeAccount(input, i >= 0 ? list[i] : {});
    if (i >= 0) list[i] = acc; else list.push(acc);
    mail.tokens.delete(acc.id);
    store.save();
    return publicAccount(acc);
  });
  handle('accounts:remove', (id) => {
    store.data.settings.accounts = store.data.settings.accounts.filter((a) => a.id !== id);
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
  handle('oauth:ms:start', async (id) => {
    const acc = mail.accountById(id);
    if (!acc) throw new Error('Compte introuvable');
    if (!acc.msClientId) throw new Error('Renseignez d\'abord l\'ID client (application) Microsoft.');
    const dc = await oauth.startDeviceCode({ clientId: acc.msClientId, tenant: acc.msTenant });
    shell.openExternal(dc.verification_uri);
    oauth.pollDeviceCode({
      clientId: acc.msClientId, tenant: acc.msTenant, deviceCode: dc.device_code,
      interval: dc.interval, expiresIn: dc.expires_in,
    }).then((tok) => {
      acc.refreshTokenEnc = secrets.encrypt(tok.refresh_token);
      mail.tokens.set(acc.id, { accessToken: tok.access_token, expires: Date.now() + tok.expires_in * 1000 });
      store.save();
      emit('oauth:done', { id, ok: true });
    }).catch((err) => emit('oauth:done', { id, ok: false, error: err.message }));
    return { userCode: dc.user_code, url: dc.verification_uri };
  });

  handle('mail:list', () => store.data.mails.map(({ text, ...m }) => m));
  handle('mail:get', (id) => store.data.mails.find((m) => m.id === id) || null);
  handle('mail:update', (id, patch) => {
    const m = store.data.mails.find((x) => x.id === id);
    if (!m) return null;
    const allowed = ['status', 'assignee', 'note', 'categoryId'];
    for (const k of allowed) if (k in patch) m[k] = patch[k];
    if ('categoryId' in patch) { m.manual = true; m.matched = null; }
    if (patch.resetCategory) { m.manual = false; Object.assign(m, classify(m, store.data.categories)); }
    m.updatedAt = new Date().toISOString();
    store.save();
    const { text, ...rest } = m;
    return rest;
  });
  handle('mail:sync', () => mail.syncAll());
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
    handle('update:simulate', () => emit('update:state', {
      status: 'ready', current: app.getVersion(), version: '9.9.9', percent: 100,
      notes: '<h2>Nouveautés</h2><ul><li><strong>Nouvel écran</strong> de test</li><li>Correction <a href="https://exemple.com" onclick="alert(1)">lien</a></li></ul><script>alert(1)</script><img src=x onerror=alert(1)>',
    }));
  }

  handle('open:external', (url) => {
    if (/^(https:|mailto:|tel:)/i.test(url)) shell.openExternal(url);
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

// ---------- Fenêtre ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1050,
    minHeight: 650,
    title: 'Réception Hôtel',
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
      win.webContents.executeJavaScript('App.selftest()');
    });
    setTimeout(() => { console.log('SELFTEST timeout'); process.exitCode = 2; app.quit(); }, 30000);
  }

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));
  mail = new MailService({ store, secrets, emit, notify });
  if (SELFTEST) require('./src/demo').seedDemo(store).forEach((l) => console.log('[classement] ' + l));
  updater = createUpdater({ emit, store });
  registerIpc();
  createWindow();
  if (!SELFTEST) {
    scheduleSync();
    setTimeout(() => mail.syncAll().catch((e) => console.error(e)), 3000);
    setInterval(checkReminders, 20000);
    setTimeout(checkReminders, 2000);
  }
});

app.on('before-quit', () => { if (store) store.flush(); });
app.on('window-all-closed', () => app.quit());
