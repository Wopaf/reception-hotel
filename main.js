const { app, BrowserWindow, powerMonitor, ipcMain, Notification, safeStorage, shell, dialog, nativeImage, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Store } = require('./src/store');
const { MailService, PRESETS, humanError } = require('./src/mail');
const { detect } = require('./src/autodetect');
const config = require('./src/config');
const { classify, explain, MIN_SCORE, WHERE_LABEL } = require('./src/classifier');
const { applyStrongDefaults } = require('./src/defaults');
const oauth = require('./src/oauth-ms');
const { createUpdater, installedNotes } = require('./src/updater');
const outgoing = require('./src/outgoing');
const { Clients } = require('./src/clients');
const { htmlToRich, sanitizeMailHtml } = require('./src/richtext');
const { MailHtmlStore } = require('./src/mailhtml');
const { removeOldFiles, safeName: safeFileName } = require('./src/attachments');
const preview = require('./src/preview');
const { dueOccurrence, isMine } = require('./src/reminders');
const { Pins } = require('./src/pin');
const privacy = require('./src/privacy');
const { Cloud, memoryBackend, SHARED_SETTINGS, OFFLINE_MSG } = require('./src/cloud');

const SELFTEST = process.argv.includes('--selftest');
// Le son des notifications peut être joué sans clic préalable dans la fenêtre.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
preview.registerScheme();
const TEST_PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 45>>stream\nBT /F1 24 Tf 40 100 Td (Facture test) Tj ET  \nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
let testFile = null; // tests automatiques : pièce jointe fictive
let lockCount = 0; // change à chaque verrouillage : une pièce jointe en cours de chargement ne s'affiche plus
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
let pins; // codes PIN de l'équipe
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
// Sections de la page Mails, dans l'ordre : les quatre obligatoires toujours présentes, puis celles de l'équipe.
function cleanSections(list) {
  const fixed = ['inbox', 'sent', 'spam', 'trash'];
  const seen = new Set();
  const items = (Array.isArray(list) ? list : []).filter((s) => s && !seen.has(s.id) && seen.add(s.id)).map((s) => ({
    ...(fixed.includes(s.id) ? { id: s.id } : { id: String(s.id || ''), name: String(s.name || '').trim().slice(0, 40) }),
    ...(/^[a-z0-9-]{1,60}$/.test(String(s.icon || '')) ? { icon: s.icon } : {}),
  })).filter((s) => fixed.includes(s.id) || (/^sec-[\w-]{1,60}$/.test(s.id) && s.name));
  return [...items, ...fixed.filter((id) => !seen.has(id)).map((id) => ({ id }))].slice(0, 45);
}
function cleanShortcuts(list) {
  const items = (Array.isArray(list) ? list : []).slice(0, 80).map((x) => ({
    id: String(x.id || '').slice(0, 40) || require('crypto').randomUUID(),
    name: String(x.name || '').trim().slice(0, 60) || (x.type === 'menu' ? 'Menu' : 'Raccourci'),
    icon: /^[a-z0-9-]{1,60}$/.test(String(x.icon || '')) ? x.icon : (x.type === 'menu' ? 'folder' : 'link'),
    ...(x.type === 'menu' ? { type: 'menu' } : { target: String(x.target || '').trim().slice(0, 2000), parent: String(x.parent || '').slice(0, 40), fileIcon: !!x.fileIcon }),
  })).filter((x) => x.type === 'menu' || x.target);
  const menus = new Set(items.filter((x) => x.type === 'menu').map((x) => x.id));
  for (const x of items) if (x.parent !== undefined && !menus.has(x.parent)) x.parent = '';
  return items;
}
// Programme visé par un raccourci du menu : le .exe lui-même, ou celui d'un raccourci Windows (.lnk). Sinon null.
function appExeOf(t) {
  if (/\.exe$/i.test(t)) return t;
  if (/\.lnk$/i.test(t)) {
    try { const l = shell.readShortcutLink(t); if (/\.exe$/i.test(l.target || '')) return l.target; } catch (_) { /* raccourci illisible */ }
  }
  return null;
}
// Si ce programme est déjà ouvert avec une fenêtre : la rouvre si elle est réduite et la met au premier plan.
// Recherche par chemin complet, puis par nom du programme (ex. le Bloc-notes de Windows 11 tourne depuis un autre dossier).
// Renvoie true si une fenêtre a été ramenée, false sinon (le programme sera alors lancé normalement).
function focusRunningApp(exe) {
  if (process.platform !== 'win32') return Promise.resolve(false);
  const script = `
$exe = $env:RH_EXE; $name = [IO.Path]::GetFileNameWithoutExtension($exe)
$all = Get-Process -Name $name -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
$p = $all | Where-Object { $_.Path -ieq $exe } | Select-Object -First 1
if (-not $p) { $p = $all | Select-Object -First 1 }
if (-not $p) { 'none'; exit }
Add-Type -Namespace RH -Name Win -MemberDefinition '
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int n);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'
$h = $p.MainWindowHandle
if ([RH.Win]::IsIconic($h)) { [void][RH.Win]::ShowWindowAsync($h, 9) } else { [void][RH.Win]::ShowWindowAsync($h, 5) }
[RH.Win]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [RH.Win]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
[void][RH.Win]::SetForegroundWindow($h)
'shown'`;
  return new Promise((resolve) => {
    const { execFile } = require('child_process');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { env: { ...process.env, RH_EXE: exe }, windowsHide: true, timeout: 8000 },
      (err, out) => resolve(!err && /shown/.test(String(out))));
  });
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
    if (ok && cloud && cloud.configured && !cloud.live) cloud.start(); // et Firebase se reconnecte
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
  if (m.section) m.section = ''; // remis plus tard : il revient dans la boîte de réception
  if (kind === 'archive' && !m.assignee) m.assignee = by || '';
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

// Dossiers clients : relit sur le serveur le texte des mails qui viennent d'y être rangés.
function fillFolders() {
  if (SELFTEST || !cloud?.writable) return;
  mail.fillEntries().then((n) => { if (n) emit('clients:changed', {}); }).catch((e) => console.error('[Dossiers]', e.message));
}

function emit(event, payload) {
  if (win && !win.isDestroyed()) win.webContents.send('event', event, payload);
}

// Verrouillage automatique : PC sans activité (souris, clavier) depuis le délai réglé.
// C'est l'activité du PC qui compte : travailler dans le logiciel de réservation ne verrouille pas l'application.
function lockIfIdle(sec) {
  const min = Number(store.data.settings.autoLockMin ?? 5);
  if (min > 0 && sec >= min * 60) { emit('app:lock', {}); return true; }
  return false;
}

function notify(title, body) {
  if (Notification.isSupported()) {
    // Son : désactivé par défaut (réglage « Son des notifications »). Il est joué par l'application elle-même,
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
  const me = store.data.settings.currentUser || '';
  for (const r of store.data.reminders || []) {
    if (!isMine(r, me)) continue; // rappel d'une autre personne : il sonnera quand elle sera à la réception
    const occ = dueOccurrence(r, now);
    if (!occ) continue;
    if (occ.snooze) delete r.snoozeUntil; else r.firedKey = occ.key;
    r.lastFiredAt = new Date(now).toISOString();
    fired++;
    const at = new Date(occ.time).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    notify(`Rappel — ${at}`, r.title);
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
  handle('col:upsert', (name, item) => { assertCol(name); cloud.assertWritable(name); return store.upsert(name, item); });
  handle('col:remove', (name, id) => { assertCol(name); cloud.assertWritable(name); store.remove(name, id); return true; });
  handle('col:replace', (name, items) => {
    assertCol(name); cloud.assertWritable(name); store.replace(name, items);
    if (name === 'categories') mail.localEdit = mail.settings.catSig !== mail.catSig(); // l'application propose de relire les mails
    return true;
  });

  handle('settings:get', () => {
    const { accounts, staffPins, pinFails, ...rest } = store.data.settings; // les empreintes des codes restent ici
    return { ...rest, pinNames: pins.names(), pinOld: pins.old(), accounts: accounts.map(publicAccount) };
  });
  handle('settings:set', (patch) => {
    const { accounts, staffPins, pinFails, pinNames, pinOld, catSig, ...rest } = patch; // les comptes passent par accounts:*, les codes par pin:*
    // L'équipe est dans Firebase : modifiable seulement en ligne.
    if (!cloud.writable && SHARED_SETTINGS.some((k) => k in rest && JSON.stringify(rest[k]) !== JSON.stringify(store.data.settings[k]))) throw new Error(OFFLINE_MSG);
    if ('shortcuts' in rest) rest.shortcuts = cleanShortcuts(rest.shortcuts);
    if ('mailSections' in rest) rest.mailSections = cleanSections(rest.mailSections);
    if ('spamSenders' in rest) rest.spamSenders = cleanSpamList(rest.spamSenders);
    Object.assign(store.data.settings, rest);
    if (rest.staff) { // personne retirée de l'équipe : son code et sa lecture des consignes aussi
      for (const k of ['staffPins', 'privacyReads']) {
        const all = store.data.settings[k];
        if (all && Object.keys(all).some((n) => !rest.staff.includes(n))) store.data.settings[k] = Object.fromEntries(Object.entries(all).filter(([n]) => rest.staff.includes(n)));
      }
    }
    store.save();
    if ('syncIntervalMin' in rest) scheduleSync();
    return true;
  });

  // Renomme un membre de l'équipe partout : réglages, mails pris en charge, passation, tâches, registres…
  handle('staff:rename', (from, to) => {
    from = String(from || '').trim(); to = String(to || '').trim();
    const s = store.data.settings;
    if (!from || !to || from === to) return true;
    if (!cloud.writable) throw new Error(OFFLINE_MSG);
    if (s.staff.includes(to)) throw new Error(`« ${to} » fait déjà partie de l’équipe.`);
    s.staff = s.staff.map((n) => (n === from ? to : n));
    for (const k of ['staffColors', 'staffThemes', 'staffPins', 'privacyReads']) {
      if (s[k] && from in s[k]) { s[k][to] = s[k][from]; delete s[k][from]; }
    }
    renameLocal(s, from, to);
    if (s.currentUser === from) s.currentUser = to;
    const FIELDS = ['assignee', 'author', 'doneBy', 'foundBy', 'by', 'reportedBy', 'addedBy'];
    for (const col of ['mails', 'handover', 'tasks', 'lostFound', 'luggage', 'maintenance', 'cashCounts', 'checklistRuns', 'reminders']) {
      for (const it of store.data[col] || []) {
        for (const f of FIELDS) if (it[f] === from) it[f] = to;
        if (Array.isArray(it.readBy)) it.readBy = it.readBy.map((n) => (n === from ? to : n));
        if (it.replied && it.replied.by === from) it.replied.by = to;
      }
    }
    for (const c of store.data.clients || []) for (const e of c.entries || []) if (e.addedBy === from) e.addedBy = to;
    // Les rappels restent sur chaque PC : les autres PC apprennent le nouveau nom pour renommer les leurs.
    const ren = { id: Store.newId(), from, to };
    s.staffRenames = [...(s.staffRenames || []), ren].slice(-50);
    s.renamesDone = [...(s.renamesDone || []), ren.id].slice(-200);
    store.save();
    return true;
  });

  // ---------- Codes PIN et verrouillage ----------
  handle('pin:check', (name, pin) => {
    const r = pins.check(name, pin);
    return r.ok && cloud.writable ? { ...r, renew: pins.upgrade(name, pin) } : r;
  });
  handle('pin:set', (name, pin, current) => { if (!cloud.writable) throw new Error(OFFLINE_MSG); return pins.set(name, pin, current); });
  handle('pin:resetInfo', () => ({ kind: pins.resetPasswords().kind, writable: cloud.writable }));
  handle('pin:reset', (name, password) => { if (!cloud.writable) throw new Error(OFFLINE_MSG); return pins.reset(name, password); });
  // ---------- Confidentialité ----------
  handle('privacy:read', (name, v) => {
    if (!cloud.writable) throw new Error(OFFLINE_MSG);
    store.data.settings.privacyReads = { ...(store.data.settings.privacyReads || {}), [name]: { v, at: new Date().toISOString() } };
    store.save();
    return true;
  });
  handle('privacy:find', (q, me) => privacy.find(store.data, q, me));
  handle('privacy:export', async (q, me, keys) => {
    const html = await privacy.exportHtml(store.data, q, me, keys, store.data.settings.hotelName, async (kind, m) => (await mail.content(kind, m.id)).text);
    let file = path.join(app.getPath('userData'), 'export-client-test.html');
    if (!SELFTEST) {
      const r = await dialog.showSaveDialog(win, { title: 'Exporter les données du client', defaultPath: 'donnees-client.html', filters: [{ name: 'Page web', extensions: ['html'] }] });
      if (r.canceled || !r.filePath) return '';
      file = r.filePath;
    }
    fs.writeFileSync(file, html, 'utf8');
    return SELFTEST ? html : file;
  });
  handle('privacy:erase', async (keys, by) => {
    if (!cloud.writable) throw new Error(OFFLINE_MSG);
    const r = await privacy.erase({ store, clients, moveMail, by }, keys);
    emit('mails:changed', {});
    emit('clients:changed', {});
    return r;
  });

  handle('cloud:writable', () => cloud.writable);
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
  // Aperçu d'une pièce jointe : lue dans la boîte mail et affichée en mémoire, jamais enregistrée sur le PC.
  handle('att:open', async (kind, id, i, name) => {
    if (!preview.typeOf(name)) throw new Error('Par sécurité, seuls les PDF, les images et les textes s’affichent. Ouvrez ce mail sur le site de votre messagerie pour voir les autres fichiers.');
    const at = lockCount;
    const f = SELFTEST && testFile ? testFile[name] : await mail.attachmentData(kind, id, i, name);
    if (at !== lockCount) return false; // session verrouillée pendant le chargement
    return preview.add({ name, data: f.data });
  });
  handle('preview:close', (id) => { if (!id) lockCount++; preview.close(id); return true; });
  handle('app:selftest', () => SELFTEST);
  // ---------- Synchronisation entre PC (Firebase) ----------
  handle('cloud:status', () => cloud.status());
  handle('cloud:connect', (input) => cloud.connect(input || {}));
  handle('cloud:disconnect', () => cloud.disconnect());
  handle('cloud:retry', async () => { await cloud.start(); return cloud.status(); });
  // « Utiliser sans synchronisation » : ce PC seulement (on peut connecter Firebase plus tard dans Paramètres → Données).
  handle('cloud:skip', () => { store.data.settings.cloudSkipped = true; store.save(); return cloud.status(); });
  handle('reminders:check', () => checkReminders());
  // « Tester l'alerte » : notification Windows et grande alerte, comme un vrai rappel, sans rien enregistrer.
  handle('reminders:test', () => {
    const at = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    notify(`Rappel — ${at}`, 'Test de l’alerte : tout fonctionne !');
    emit('reminder:due', { id: 'test-alerte', test: true, title: 'Test de l’alerte : tout fonctionne !', notes: 'Voici à quoi ressemble un rappel quand son heure arrive. Cliquez sur un bouton pour fermer.', dueAt: Date.now() });
    if (win && !win.isDestroyed()) win.flashFrame(true);
    return true;
  });
  handle('app:version', () => app.getVersion());

  handle('mail:list', () => store.data.mails.map(({ text, rich, ...m }) => m));
  handle('sent:list', () => (store.data.sent || []).map(({ text, rich, ...m }) => m));
  handle('sent:get', (id) => (store.data.sent || []).find((x) => x.id === id) || null);
  handle('mail:get', (id) => store.data.mails.find((m) => m.id === id) || null);
  // Mail complet, pour citer son texte dans une réponse.
  handle('mail:full', async (id) => {
    const m = store.data.mails.find((x) => x.id === id);
    return m && { ...m, text: m.light ? (await mail.content('mail', id)).text : m.text };
  });
  // Version HTML d'origine (affichage fidèle). null si le mail n'en a pas ou si le serveur est injoignable.
  // Mail dont le contenu n'est pas sur le PC : { html, text, rich } ou { error }.
  handle('mail:html', async (kind, id) => {
    const light = kind !== 'entry' && mail.listOf(kind).find((x) => x.id === id)?.light;
    if (light) try { return await mail.content(kind, id); } catch (err) { return { error: err.message }; }
    try { return kind === 'entry' ? await mail.entryHtml(id) : await mail.htmlOf(kind === 'sent' ? 'sent' : 'mail', id); } catch (err) { console.error('[HTML]', err.message); return null; }
  });
  // Télécharger un mail en PDF : en-tête (objet, de, à, date) puis le contenu avec sa mise en forme d'origine.
  // opts.header = false : seulement le contenu du mail, sans l'en-tête (objet, de, à, date).
  handle('mail:pdf', async (id, opts = {}) => {
    const m = store.data.mails.find((x) => x.id === id);
    if (!m) throw new Error('Mail introuvable.');
    const { html, text } = await mail.content('mail', id);
    const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const date = new Date(m.date).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const body = html || `<div style="white-space:pre-wrap">${esc(text || m.snippet || '')}</div>`;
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
  handle('mail:update', async (id, patch) => {
    const m = store.data.mails.find((x) => x.id === id);
    if (!m) return null;
    const text = patch.resetCategory && m.light ? (await mail.content('mail', id)).text : m.text;
    const allowed = ['section', 'assignee', 'note', 'categoryId'];
    for (const k of allowed) if (k in patch) m[k] = patch[k];
    if ('categoryId' in patch) { m.manual = true; m.matched = null; }
    if (patch.resetCategory) { m.manual = false; Object.assign(m, classify({ ...m, text }, store.data.categories)); }
    m.updatedAt = new Date().toISOString();
    store.save();
    const { text: _t, rich, ...rest } = m;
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
    m.assignee = m.assignee || draft.by || ''; // celui qui répond prend le mail en charge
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
      const attMeta = files.map((f) => ({ name: safeFileName(path.basename(f)), size: fileInfo(f)?.size || 0, type: '' })); // le fichier n'est pas copié
      clients.addSent(draft.clientId, { ...draft, messageId, rich: draft.html ? htmlToRich(sanitizeMailHtml(draft.html)) : '', attMeta });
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
    if (wasSpam) { unblockSender(m.from); clients.update(); fillFolders(); }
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
  handle('clients:save', (input) => { cloud.assertWritable('clients');  const { entries, ...c } = clients.save(input); fillFolders(); return c; });
  handle('clients:pin', (id, pinned) => { cloud.assertWritable('clients'); return clients.setPinned(id, pinned); });
  handle('clients:keep', (id, until) => { cloud.assertWritable('clients'); return clients.keep(id, until); });
  handle('clients:remove', (id) => { cloud.assertWritable('clients'); return clients.remove(id); });
  handle('clients:addEntry', (id, input) => { cloud.assertWritable('clients'); const e = clients.addEntry(id, input); fillFolders(); return e; });
  handle('clients:removeEntry', (id, entryId) => { cloud.assertWritable('clients'); return clients.removeEntry(id, entryId); });
  handle('clients:entryNote', (id, entryId, text, by) => { cloud.assertWritable('clients'); return clients.setEntryNote(id, entryId, text, by); });
  handle('mail:reclassify', () => mail.reclassify());
  handle('mail:reclassPending', () => !!mail.settings.catSig && mail.settings.catSig !== mail.catSig());
  handle('mail:syncing', () => mail.running);
  // Classement par points : la catégorie choisie et le score de chacune (outil de test, « Pourquoi cette catégorie ? »).
  const ranking = (m) => {
    const list = explain(m, store.data.categories).map((x) => ({
      name: x.name, color: x.color, score: x.score,
      hits: x.hits.map((h) => ({ word: h.word, strong: h.strong, where: WHERE_LABEL[h.where], points: h.points })),
    }));
    return { list, min: MIN_SCORE };
  };
  handle('classify:test', (sample) => {
    const r = classify(sample, store.data.categories);
    const cat = store.data.categories.find((c) => c.id === r.categoryId);
    return { category: cat ? cat.name : null, matched: r.matched, ...ranking(sample) };
  });
  handle('classify:explain', async (id) => {
    const m = store.data.mails.find((x) => x.id === id);
    return m ? ranking(m.light ? { ...m, text: (await mail.content('mail', id)).text } : m) : { list: [], min: MIN_SCORE };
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
  handle('update:notes', () => installedNotes());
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
    handle('test:idle', (sec) => lockIfIdle(sec));
    handle('test:oldClient', (id, at) => { Object.assign(clients.get(id), { createdAt: at, lastAt: at }); store.save(); });
    handle('test:net', (ok) => { netOnline = !!ok; emit('net:status', netOnline); return true; });
    // Tests : vrai clic droit à un endroit de la fenêtre, et lecture du presse-papiers.
    handle('test:rightclick', (x, y, button = 'right') => {
      const z = win.webContents.getZoomFactor();
      const pos = { x: Math.round(x * z), y: Math.round(y * z), button, clickCount: 1 };
      win.webContents.sendInputEvent({ type: 'mouseDown', ...pos });
      win.webContents.sendInputEvent({ type: 'mouseUp', ...pos });
      return true;
    });
    handle('test:clipboard', () => clipboard.readText());
    // Simule une modification faite sur un autre PC (écrite directement dans la base de test).
    handle('test:cloudOnline', (ok) => { cloud.online = !!ok; cloud.emitStatus(); return true; });
    handle('test:cloudRemote', (col, item) => memoryBackend(cloudTestBase).write(`rh/c/${col}/${encodeURIComponent(item.id)}`, { d: JSON.stringify(item) }));
    handle('test:attachment', (id) => {
      const m = store.data.mails.find((x) => x.id === id);
      const attMeta = [{ name: 'Facture test.pdf', size: 1200, type: 'application/pdf' }, { name: 'macro.docm', size: 900, type: '' }, { name: 'photo.png', size: 900, type: '' }, { name: 'note.txt', size: 9, type: '' }];
      Object.assign(m, { attMeta, attachments: attMeta.map((a) => a.name) });
      const bmp = nativeImage.createFromPath(path.join(__dirname, 'assets', 'logo_noir_fond_blanc.png')).toPNG();
      testFile = { 'Facture test.pdf': { data: process.env.SELFTEST_PDF ? fs.readFileSync(process.env.SELFTEST_PDF) : Buffer.from(TEST_PDF) }, 'photo.png': { data: bmp }, 'note.txt': { data: Buffer.from('Arrivée à 18 h', 'latin1') } };
      store.save();
      return attMeta;
    });
    // Cadre de l'aperçu : ce qu'il contient et ce qu'il peut atteindre.
    handle('test:preview', async () => {
      const f = win.webContents.mainFrame.framesInSubtree.find((x) => /^apercu:/.test(x.url));
      if (!f) return { count: preview.count() };
      const r = await f.executeJavaScript(`(async () => {
        const no = async (fn) => { try { await fn(); return false; } catch (_) { return true; } };
        return {
          canvas: !!document.querySelector('canvas'), img: document.querySelector('img')?.naturalWidth || 0, text: document.querySelector('pre')?.textContent || '',
          noNet: await no(() => fetch('https://example.com')), noApp: await no(() => parent.document.body), api: typeof window.api + typeof require,
        };
      })()`);
      return { ...r, count: preview.count(), process: f.processId !== win.webContents.mainFrame.processId, saved: fs.existsSync(path.join(app.getPath('userData'), 'mails-pj')) };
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
    // Application déjà ouverte : sa fenêtre revient au premier plan au lieu d'en lancer une autre.
    const exe = appExeOf(t);
    if (exe && (await focusRunningApp(exe))) return true;
    const err = await shell.openPath(t);
    if (err) throw new Error(`Impossible d'ouvrir « ${sc.name} » : ${err}`);
    return true;
  });
  handle('shortcut:pick', async (kind) => {
    const res = await dialog.showOpenDialog(win, kind === 'folder'
      ? { title: 'Choisir un dossier', properties: ['openDirectory'] }
      : kind === 'file'
      ? { title: 'Choisir un fichier', properties: ['openFile'], defaultPath: app.getPath('documents') }
      : { title: 'Choisir une application ou un fichier', properties: ['openFile'], defaultPath: process.env.ProgramFiles || undefined,
        filters: [{ name: 'Applications et raccourcis', extensions: ['exe', 'lnk', 'url', 'bat', 'cmd', 'appref-ms'] }, { name: 'Tous les fichiers', extensions: ['*'] }] });
    return res.canceled ? '' : res.filePaths[0] || '';
  });
  // Applications installées sur ce PC : celles du menu Démarrer de Windows (pour tous les utilisateurs et pour celui-ci).
  // Les désinstalleurs, aides et fichiers « Lisez-moi » sont écartés ; un même nom n'apparaît qu'une fois.
  let appsCache = null;
  handle('apps:list', async (refresh) => {
    if (appsCache && !refresh) return appsCache;
    const roots = [
      path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    ];
    const SKIP = /(uninstall|d[ée]sinstall|remove|readme|lisez|help|aide|manual|manuel|documentation|license|licence|release notes|website|site web|support|faq)/i;
    const found = new Map();
    const walk = async (dir, depth) => {
      let list = [];
      try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const d of list) {
        const p = path.join(dir, d.name);
        if (d.isDirectory()) { if (depth < 4) await walk(p, depth + 1); continue; }
        if (!/\.(lnk|url|appref-ms)$/i.test(d.name)) continue;
        const name = d.name.replace(/\.(lnk|url|appref-ms)$/i, '').trim();
        if (!name || SKIP.test(name)) continue;
        const key = name.toLowerCase();
        if (!found.has(key)) found.set(key, { name, path: p, folder: path.relative(roots.find((r) => p.startsWith(r)) || dir, dir) });
      }
    };
    for (const r of roots) await walk(r, 0);
    appsCache = [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
    return appsCache;
  });
  // Icône Windows d'une application, d'un fichier ou d'un dossier (raccourcis du menu) ; null pour un site web.
  // Pour un raccourci Windows (.lnk), l'icône de l'application visée, sans la petite flèche.
  handle('shortcut:icon', async (target) => {
    let t = shortcutTarget(target);
    if (!t || /^(https?:|mailto:)/i.test(t) || !fs.existsSync(t)) return null;
    // Chemins écrits avec des variables Windows (%ProgramFiles%\…, %SystemRoot%\…) : remplacées par leur valeur.
    const expand = (p) => String(p || '').replace(/%([^%]+)%/g, (all, v) => process.env[v] ?? process.env[v.toUpperCase()] ?? all);
    // Où chercher l'image, dans l'ordre : l'icône choisie pour le raccourci, puis le programme visé, puis le fichier lui-même.
    const sources = [];
    if (/\.lnk$/i.test(t)) {
      try {
        const l = shell.readShortcutLink(t);
        sources.push(expand(l.icon), expand(l.target));
      } catch (_) { /* raccourci illisible : icône du .lnk */ }
    } else if (/\.url$/i.test(t)) {
      // Raccourci Internet (jeux Steam, sites…) : l'icône indiquée dans le fichier (ligne « IconFile= »).
      try {
        const m = fs.readFileSync(t, 'utf8').match(/^IconFile=(.+)$/im);
        if (m) sources.push(expand(m[1].trim()));
      } catch (_) { /* icône du .url */ }
    }
    sources.push(t);
    for (const src of sources) {
      if (!src || !fs.existsSync(src)) continue;
      try {
        // Fichier .ico (ou image) : lu tel quel ; sinon l'icône que Windows affiche pour ce fichier.
        const img = /\.(ico|png)$/i.test(src) ? nativeImage.createFromPath(src) : await app.getFileIcon(src, { size: 'large' });
        if (!img.isEmpty()) return img.resize({ width: 48, height: 48, quality: 'best' }).toDataURL();
      } catch (_) { /* source suivante */ }
    }
    return null;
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

const DEFAULT_ZOOM = 0.9; // taille de l'interface par défaut : 90 %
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
    backgroundColor: '#3a3833', // même couleur que l'écran de connexion : pas de flash à l'ouverture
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
  // Cadres (mail affiché, pièce jointe) : ils ne peuvent pas aller ailleurs.
  win.webContents.on('will-frame-navigate', (e) => { if (!/^(apercu:\/\/lecteur\/|about:)/.test(e.url)) e.preventDefault(); });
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
  // Taille par défaut : 90 %. Passage unique des installations restées à 100 % (taille par défaut d'avant) ;
  // ensuite, le choix fait dans les réglages est respecté.
  if (!store.data.settings.zoomDefault90) {
    if (Number(store.data.settings.uiZoom || 1) === 1) store.data.settings.uiZoom = DEFAULT_ZOOM;
    store.data.settings.zoomDefault90 = true;
    store.save();
  }
  // Sons désactivés par défaut : passage unique des installations où ils étaient activés d'office ; ensuite, le choix fait dans les réglages est respecté.
  if (!store.data.settings.soundDefaultOff) {
    store.data.settings.sound = false;
    store.data.settings.soundDefaultOff = true;
    store.save();
  }
  win.webContents.on('did-finish-load', () => setZoom(Number(store.data.settings.uiZoom) || DEFAULT_ZOOM)); // ramène les anciennes tailles (ex. « Énorme ») dans les limites
  win.webContents.on('before-input-event', (e, input) => {
    if (!input.control || input.type !== 'keyDown') return;
    const cur = Number(store.data.settings.uiZoom) || DEFAULT_ZOOM;
    if (['+', '=', 'Add'].includes(input.key)) { e.preventDefault(); setZoom(cur + 0.1); }
    else if (['-', 'Subtract'].includes(input.key)) { e.preventDefault(); setZoom(cur - 0.1); }
    else if (input.key === '0') { e.preventDefault(); setZoom(DEFAULT_ZOOM); }
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// Une seule fenêtre à la fois : deux applications ouvertes s'effaceraient mutuellement leurs données.
const single = SELFTEST || app.requestSingleInstanceLock();
if (!single) app.quit();
let relaunching = false;
app.on('second-instance', () => {
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return; }
  // Rouverte pendant qu'elle se ferme (derniers envois vers Firebase) : elle redémarre dès que la fermeture est finie.
  if (win && !relaunching) { relaunching = true; app.relaunch(); }
});

// Un membre renommé sur un autre PC : ses rappels, qui sont sur ce PC, suivent.
// Réglages gardés sur ce PC pour chaque personne : ils suivent son nouveau nom (sans écraser ceux d'un nom déjà présent).
function renameLocal(s, from, to) {
  for (const k of ['mailFilters', 'toolNotes', 'toolWins']) {
    if (s[k] && from in s[k] && !(to in s[k])) { s[k][to] = s[k][from]; delete s[k][from]; }
  }
}
function applyRenames() {
  const s = store.data.settings;
  const done = new Set(s.renamesDone || []);
  for (const { id, from, to } of s.staffRenames || []) {
    if (done.has(id)) continue;
    for (const x of store.data.reminders || []) for (const f of ['by', 'who', 'doneBy']) if (x[f] === from) x[f] = to;
    for (const f of ['currentUser', 'lastUser']) if (s[f] === from) s[f] = to;
    renameLocal(s, from, to);
    done.add(id);
  }
  s.renamesDone = [...done].slice(-200);
}

app.whenReady().then(() => {
  if (!single) return;
  store = new Store(app.getPath('userData'));
  if (applyStrongDefaults(store.data.categories)) store.save(); // classement par points : mots forts des catégories existantes
  clients = new Clients(store);
  removeOldFiles(app.getPath('userData'));
  preview.serve();
  mail = new MailService({ store, secrets, emit, notify, html: new MailHtmlStore(app.getPath('userData')), afterSync: () => {
    if (cloud && cloud.applyPending()) emit('mails:changed', {}); // suivi partagé reçu avant que ce PC ait relevé le mail
    if (clients.update()) emit('clients:changed', {});
    fillFolders();
    autoSpam();
  } });
  if (!SELFTEST && !mail.settings.catSig) { mail.settings.catSig = mail.catSig(); store.save(); }
  // Synchronisation entre plusieurs PC : chaque enregistrement envoie ce qui a changé ; ce qui arrive d'un autre PC est appliqué ici.
  cloud = new Cloud({
    store, secrets, emit, dir: app.getPath('userData'),
    backendFactory: SELFTEST ? () => memoryBackend(cloudTestBase) : undefined, // tests : base en mémoire
    onRemote: (cols) => {
      if (cols.includes('settings')) { applyRenames(); store.save(); }
      if (cols.includes('categories')) mail.reclassifySoon(); // mots-clés changés sur un autre PC : les mails sont relus
      if (cols.includes('mailstate') || cols.includes('categories')) emit('mails:changed', {});
      if (cols.includes('clients')) emit('clients:changed', {});
    },
  });
  store.onSave = () => { if (!cloud.applying) cloud.scheduleOut(); };
  store.onDelete = (name, id) => cloud.markDeleted(name, id);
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
  pins = new Pins({ store, resetPasswords: () => {
    if (cloud.configured) return { kind: 'cloud', list: [secrets.decrypt(cloud.cfg.passEnc)].filter(Boolean) };
    const list = store.data.settings.accounts.map((a) => secrets.decrypt(a.passwordEnc)).filter(Boolean);
    return { kind: list.length ? 'mail' : 'none', list };
  } });
  registerIpc();
  createWindow();
  if (!SELFTEST) {
    scheduleSync();
    setTimeout(() => mail.syncAll().catch((e) => console.error(e)), 3000);
    setTimeout(() => mail.watchAll(), 5000); // réception instantanée des nouveaux mails
    checkNet();
    setInterval(checkNet, 15000); // connexion internet : vérifiée toutes les 15 secondes
    setInterval(checkReminders, 15000); // rappels
    setInterval(() => lockIfIdle(powerMonitor.getSystemIdleTime()), 10000);
    for (const ev of ['lock-screen', 'suspend']) powerMonitor.on(ev, () => emit('app:lock', {})); // Windows + L, mise en veille
    setTimeout(checkReminders, 4000);
    cloud.start(); // synchronisation entre PC (si Firebase est configuré)
    if (store.recovered) {
      dialog.showMessageBox(win, {
        type: 'warning', title: 'Réception Hôtel', buttons: ['OK'],
        message: 'Le fichier de données de ce PC était absent ou abîmé.',
        detail: (store.recovered === 'vide' ? 'Aucune sauvegarde lisible n’a été trouvée sur ce PC.' : `La sauvegarde du ${store.recovered.split('-').reverse().join('/')} a été reprise.`)
          + (cloud.configured ? ' Les données partagées sont retéléchargées depuis Firebase.' : ''),
      }).catch(() => {});
    }
  }
});

let drained = false;
app.on('before-quit', (e) => {
  if (!store) return;
  store.flush();
  if (cloud && !drained && !SELFTEST) {
    cloud.syncOut();
    if (cloud.busy) { // derniers envois vers Firebase (3 secondes au plus), puis fermeture
      e.preventDefault();
      cloud.drain().finally(() => { drained = true; app.quit(); });
      return;
    }
  }
  if (cloud) cloud.flushState();
  if (mail) { mail.unwatchAll(); mail.closeSession(); }
  preview.close();
});
app.on('window-all-closed', () => app.quit());
