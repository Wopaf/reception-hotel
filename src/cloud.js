// Synchronisation entre plusieurs PC via Firebase (Realtime Database), pensée pour rester dans le plan gratuit :
//  - les données restent enregistrées sur chaque PC (l'application marche hors connexion) ;
//  - seules les modifications sont envoyées (comparaison avec ce qui a déjà été envoyé), regroupées toutes les 1,5 s ;
//  - au démarrage, seuls les éléments modifiés depuis la dernière fois sont téléchargés (champ « u » = date du serveur) ;
//  - le contenu des mails, leurs pièces jointes et leur version HTML ne vont PAS dans Firebase : chaque PC les relève
//    lui-même sur la boîte mail. Seul le suivi des mails est partagé (statut, pris en charge par, note, rangement…).
//  - chaque élément est stocké sous forme de texte JSON (« d ») : aucun souci de caractères interdits ni de tableaux.
const fs = require('fs');
const path = require('path');

const ROOT = 'rh'; // dossier de l'application dans la base
// Collections partagées entre les PC.
const SYNCED = ['handover', 'reminders', 'lostFound', 'maintenance', 'checklists', 'checklistRuns', 'cashCounts', 'faq', 'templates', 'contacts', 'categories', 'clients'];
// Champs propres à chaque PC (jamais envoyés) : un rappel sonne sur chaque poste.
const LOCAL_FIELDS = { reminders: ['firedKey', 'lastFiredAt'] };
// Collections dont l'ordre compte (les catégories : la première qui correspond l'emporte) : la position est partagée aussi.
const ORDERED = ['categories'];
const byPos = (a, b) => (a.pos ?? Infinity) - (b.pos ?? Infinity);
// Réglages partagés (les autres — utilisateur en cours, zoom, son, menu compact, position des outils, raccourcis du menu —
// restent propres au PC : les raccourcis pointent vers des applications et dossiers de cet ordinateur).
const SHARED_SETTINGS = ['hotelName', 'cashFloat', 'staff', 'staffColors', 'staffThemes', 'signature', 'spamSenders',
  'syncIntervalMin', 'daysBack', 'retentionDays', 'toolNotes', 'mailBanner', 'mailHeader', 'signatureHtml', 'accounts'];
// Boîtes mail : les mots de passe (chiffrés avec la session Windows de chaque PC) et l'état de relève restent sur chaque PC.
const ACCOUNT_LOCAL = ['passwordEnc', 'refreshTokenEnc', 'lastSync', 'lastError'];
// Suivi d'un mail, partagé entre les PC.
const MAIL_FIELDS = ['status', 'assignee', 'note', 'categoryId', 'manual', 'matched', 'replied', 'box', 'movedAt', 'serverFolder', 'serverUid', 'serverUidValidity'];
const MAX_FILE = 700 * 1024; // images des mails : partagées si elles font moins de 700 Ko
const FILES = { banner: 'footer', header: 'header' }; // nom dans la base → type d'image
// Éléments de départ identiques sur chaque PC : clé qui repère un doublon.
const norm = (s) => String(s || '').trim().toLowerCase();
const DEDUPE = {
  categories: (x) => norm(x.name),
  templates: (x) => x.name && `${norm(x.group)}|${norm(x.name)}`,
  checklists: (x) => norm(x.name),
  faq: (x) => norm(x.question),
  contacts: (x) => x.name && `${norm(x.name)}|${norm(x.phone)}`,
};
const older = (a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id).localeCompare(String(b.id));

const enc = (id) => encodeURIComponent(String(id)).replace(/\./g, '%2E');
const dec = (k) => decodeURIComponent(k);
const omit = (o, keys) => { const r = { ...o }; for (const k of keys) delete r[k]; return r; };
const pick = (o, keys) => { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; };

// ---------- Accès à Firebase (remplaçable par une base en mémoire pour les tests) ----------
function firebaseBackend(config) {
  const { initializeApp, deleteApp } = require('firebase/app');
  const { getAuth, signInWithEmailAndPassword, initializeAuth, inMemoryPersistence } = require('firebase/auth');
  const db = require('firebase/database');
  const app = initializeApp(config, `rh-${Date.now()}`);
  let auth;
  try { auth = initializeAuth(app, { persistence: inMemoryPersistence }); } catch (_) { auth = getAuth(app); }
  const database = db.getDatabase(app, config.databaseURL);
  const subs = [];
  return {
    async signIn(email, password) { await signInWithEmailAndPassword(auth, email, password); },
    async write(p, val) { await db.set(db.ref(database, p), { ...val, u: db.serverTimestamp() }); },
    async remove(p) { await db.remove(db.ref(database, p)); },
    // Éléments d'une collection modifiés après « since » : [{ key, val }].
    async read(col, since) {
      const q = db.query(db.ref(database, `${ROOT}/c/${col}`), db.orderByChild('u'), db.startAt(since + 1));
      const snap = await db.get(q);
      const out = [];
      snap.forEach((ch) => { out.push({ key: ch.key, val: ch.val() }); });
      return out;
    },
    // Écoute les modifications suivantes (ajouts et changements).
    listen(col, since, cb) {
      const q = db.query(db.ref(database, `${ROOT}/c/${col}`), db.orderByChild('u'), db.startAt(since + 1));
      subs.push(db.onChildAdded(q, (s) => cb(s.key, s.val())), db.onChildChanged(q, (s) => cb(s.key, s.val())));
    },
    async readFile(name) { const s = await db.get(db.ref(database, `${ROOT}/files/${name}`)); return s.val(); },
    listenFile(name, cb) { subs.push(db.onValue(db.ref(database, `${ROOT}/files/${name}`), (s) => cb(s.val()))); },
    onConnection(cb) { subs.push(db.onValue(db.ref(database, '.info/connected'), (s) => cb(!!s.val()))); },
    async old(col, before, limit) {
      const q = db.query(db.ref(database, `${ROOT}/c/${col}`), db.orderByChild('u'), db.endAt(before), db.limitToFirst(limit));
      const snap = await db.get(q);
      const keys = [];
      snap.forEach((ch) => { keys.push(ch.key); });
      return keys;
    },
    async close() { subs.forEach((u) => { try { u(); } catch (_) { /* déjà arrêté */ } }); try { db.goOffline(database); } catch (_) { /* ignoré */ } await deleteApp(app).catch(() => {}); },
  };
}

// Base en mémoire partagée entre plusieurs instances : permet de tester la synchronisation entre « deux PC ».
function memoryBackend(shared) {
  const tick = () => (shared.clock = (shared.clock || 0) + 1);
  shared.data = shared.data || {};
  shared.listeners = shared.listeners || [];
  const node = (p) => p.split('/').reduce((o, k) => (o[k] ||= {}), shared.data);
  return {
    async signIn(email, password) { if (password !== (shared.password || 'secret')) { const e = new Error('mot de passe'); e.code = 'auth/invalid-credential'; throw e; } },
    async write(p, val) {
      const parts = p.split('/');
      const key = parts.pop();
      const v = { ...val, u: tick() };
      node(parts.join('/'))[key] = v;
      for (const l of shared.listeners) if (l.path === parts.join('/') && v.u > l.since) setTimeout(() => l.cb(key, v), 0);
    },
    async remove(p) { const parts = p.split('/'); const key = parts.pop(); delete node(parts.join('/'))[key]; },
    async read(col, since) { return Object.entries(node(`${ROOT}/c/${col}`)).filter(([, v]) => v.u > since).map(([key, val]) => ({ key, val })); },
    listen(col, since, cb) { shared.listeners.push({ path: `${ROOT}/c/${col}`, since, cb }); },
    async readFile(name) { return node(`${ROOT}/files`)[name] || null; },
    listenFile() {},
    onConnection(cb) { setTimeout(() => cb(true), 0); },
    async old() { return []; },
    async close() {},
  };
}

class Cloud {
  constructor({ store, secrets, emit, dir, bannerPath, onRemote, backendFactory }) {
    this.store = store;
    this.secrets = secrets;
    this.emit = emit;
    this.dir = dir;
    this.bannerPath = bannerPath;
    this.onRemote = onRemote || (() => {});
    this.backendFactory = backendFactory || firebaseBackend;
    this.configFile = path.join(dir, 'cloud.json');
    this.stateFile = path.join(dir, 'cloud-state.json');
    this.cfg = readJson(this.configFile);
    this.state = readJson(this.stateFile) || { pushed: {}, seen: {}, pending: {} };
    this.state.pushed ||= {}; this.state.seen ||= {}; this.state.pending ||= {};
    this.backend = null;
    this.live = false;
    this.online = false;
    this.error = '';
    this.outTimer = null;
    this.inTimer = null;
    this.changedCols = new Set();
    this.bannerSig = '';
    this.inflight = new Map(); // « col|id » → valeur précédente (envoi en cours, pas encore confirmé par Firebase)
  }

  get configured() { return !!(this.cfg && this.cfg.config && this.cfg.email); }
  status() {
    return {
      configured: this.configured, skipped: !!this.store.data.settings.cloudSkipped, connected: this.live, online: this.online,
      email: this.cfg?.email || '', projectId: this.cfg?.config?.projectId || '', error: this.error, lastSyncAt: this.state.lastSyncAt || '',
    };
  }

  // ---------- Adaptateurs : chaque « collection » partagée sait se lister et appliquer une modification venue d'un autre PC ----------
  adapters() {
    const d = this.store.data;
    const list = {};
    for (const col of SYNCED) {
      const local = LOCAL_FIELDS[col] || [];
      list[col] = {
        deletable: true,
        items: () => (d[col] || []).map((x, i) => {
          const value = local.length ? omit(x, local) : x;
          return { id: x.id, value: ORDERED.includes(col) ? { ...value, pos: i } : value };
        }),
        apply: (id, value) => {
          const arr = d[col];
          const i = arr.findIndex((x) => x.id === id);
          if (value === null) { if (i >= 0) arr.splice(i, 1); return; }
          if (i >= 0) arr[i] = { ...value, ...pick(arr[i], local) }; else arr.push(value);
          if (ORDERED.includes(col)) { // range l'élément reçu à sa place, l'ordre actuel servant de référence pour les autres
            let j = 0;
            for (const x of arr) if (x.id === id) { if (typeof x.pos === 'number') x.pos -= 0.5; } else x.pos = j++;
            arr.sort(byPos); // à égalité, l'élément reçu passe devant celui qui occupait sa place
          }
        },
      };
    }
    list.settings = {
      deletable: false,
      items: () => SHARED_SETTINGS.filter((k) => d.settings[k] !== undefined).map((k) => ({
        id: k, value: k === 'accounts' ? (d.settings.accounts || []).map((a) => omit(a, ACCOUNT_LOCAL)) : d.settings[k],
      })),
      apply: (id, value) => {
        if (value === null || !SHARED_SETTINGS.includes(id)) return;
        if (id === 'accounts') {
          const prev = new Map((d.settings.accounts || []).map((a) => [a.id, a]));
          d.settings.accounts = (value || []).map((a) => ({ ...a, ...pick(prev.get(a.id) || {}, ACCOUNT_LOCAL) }));
        } else d.settings[id] = value;
      },
    };
    list.mailstate = {
      deletable: false,
      items: () => {
        const pushed = this.state.pushed.mailstate || {};
        return (d.mails || []).filter((m) => pushed[m.id] || (m.status && m.status !== 'todo') || m.assignee || m.note || m.manual || m.replied || m.box)
          .map((m) => ({ id: m.id, value: { ...pick(m, MAIL_FIELDS), date: m.date } }));
      },
      apply: (id, value) => {
        if (value === null) return;
        const m = (d.mails || []).find((x) => x.id === id);
        if (!m) { this.state.pending[id] = value; return; } // pas encore relevé sur ce PC : appliqué plus tard
        applyMail(m, value);
      },
    };
    return list;
  }

  // Suivi reçu pour des mails pas encore relevés sur ce PC : appliqué dès qu'ils arrivent.
  applyPending() {
    const ids = Object.keys(this.state.pending);
    if (!ids.length) return 0;
    let n = 0;
    for (const m of this.store.data.mails || []) {
      const v = this.state.pending[m.id];
      if (!v) continue;
      applyMail(m, v);
      delete this.state.pending[m.id];
      n++;
    }
    if (n) { this.saveState(); this.store.save(); }
    return n;
  }

  // ---------- Connexion ----------
  async connect({ config, email, password }) {
    const c = normalizeConfig(config);
    if (!c.apiKey || !c.databaseURL) throw new Error('Configuration Firebase incomplète : il faut au moins « apiKey » et « databaseURL » (Realtime Database).');
    if (!email || !password) throw new Error('Indiquez l’adresse et le mot de passe du compte de l’hôtel.');
    await this.stop();
    const backend = this.backendFactory(c);
    try {
      await backend.signIn(email, password);
      await backend.read('settings', Number.MAX_SAFE_INTEGER - 2); // vérifie le droit de lecture
    } catch (err) {
      await backend.close();
      throw new Error(humanCloudError(err));
    }
    await backend.close();
    this.cfg = { config: c, email, passEnc: this.secrets.encrypt(password) };
    writeJson(this.configFile, this.cfg);
    // Nouvelle base : on repart de zéro pour la comparaison (tout est fusionné).
    this.state = { pushed: {}, seen: {}, pending: {} };
    this.saveState();
    delete this.store.data.settings.cloudSkipped;
    await this.start();
    return this.status();
  }

  async disconnect() {
    await this.stop();
    try { fs.unlinkSync(this.configFile); } catch (_) { /* déjà absent */ }
    this.cfg = null;
    this.state = { pushed: {}, seen: {}, pending: {} };
    this.saveState();
    this.emitStatus();
    return this.status();
  }

  async start() {
    if (!this.configured) return false;
    await this.stop();
    this.error = '';
    try {
      const backend = this.backendFactory(this.cfg.config);
      await backend.signIn(this.cfg.email, this.secrets.decrypt(this.cfg.passEnc));
      this.backend = backend;
      backend.onConnection((ok) => { this.online = ok; this.emitStatus(); if (ok) this.scheduleOut(200); });
      const ads = this.adapters();
      // 1) Ce qui a changé ailleurs depuis la dernière fois.
      for (const col of Object.keys(ads)) {
        const since = this.state.seen[col] || 0;
        for (const { key, val } of await backend.read(col, since)) this.receive(col, key, val, ads);
      }
      await this.syncBannerIn();
      this.flushIn(true);
      // Doublons déjà présents (PC connectés avant cette correction) : nettoyés, et la suppression part avec l'envoi ci-dessous.
      if (this.dedupe()) {
        this.applying = true;
        this.store.save();
        this.applying = false;
        this.onRemote(Object.keys(DEDUPE));
        this.emit('cloud:changed', { cols: Object.keys(DEDUPE) });
      }
      // 2) Puis les modifications en direct.
      for (const col of Object.keys(ads)) backend.listen(col, this.state.seen[col] || 0, (key, val) => this.receive(col, key, val));
      for (const name of Object.keys(FILES)) backend.listenFile(name, (v) => this.applyFile(name, v));
      this.live = true;
      // 3) Ce qui a changé ici (ou tout, à la première connexion).
      this.syncOut();
      this.cleanup().catch(() => {});
      this.dropUnshared().catch(() => {});
      this.emitStatus();
      return true;
    } catch (err) {
      this.error = humanCloudError(err);
      console.error('[Firebase]', err.message);
      this.emitStatus();
      return false;
    }
  }

  async stop() {
    clearTimeout(this.outTimer);
    this.live = false;
    if (this.backend) { const b = this.backend; this.backend = null; await b.close(); }
  }

  // ---------- Réception ----------
  receive(col, key, val, ads = this.adapters()) {
    if (!val) return;
    const id = dec(key);
    if (val.u > (this.state.seen[col] || 0)) this.state.seen[col] = val.u;
    const pushed = (this.state.pushed[col] ||= {});
    if (val.x) { // supprimé sur un autre PC
      if (!(id in pushed) && !ads[col].items().some((x) => x.id === id)) return;
      delete pushed[id];
      ads[col].apply(id, null);
    } else {
      if (pushed[id] === val.d) return; // déjà à jour (ou notre propre envoi)
      pushed[id] = val.d;
      let value;
      try { value = JSON.parse(val.d); } catch (_) { return; }
      ads[col].apply(id, value);
    }
    this.changedCols.add(col);
    clearTimeout(this.inTimer);
    this.inTimer = setTimeout(() => this.flushIn(), 250);
  }

  flushIn(silent) {
    clearTimeout(this.inTimer);
    const cols = [...this.changedCols];
    this.changedCols.clear();
    this.state.lastSyncAt = new Date().toISOString();
    this.saveState();
    if (!cols.length) return;
    const merged = this.dedupe(cols);
    this.applying = true;
    this.store.save();
    this.applying = false;
    if (merged) this.scheduleOut(500); // envoie la suppression des doublons aux autres PC
    this.onRemote(cols);
    if (!silent) this.emit('cloud:changed', { cols });
  }

  // ---------- Doublons ----------
  // Chaque PC crée ses propres catégories, modèles, checklists… de départ (avec des identifiants différents) :
  // à la première connexion, ils s'additionnent. On garde un seul exemplaire de chaque, choisi de la même façon
  // sur tous les PC (le plus ancien), en reprenant le contenu le plus récemment modifié.
  dedupe(cols = Object.keys(DEDUPE)) {
    const d = this.store.data;
    let removed = 0;
    for (const col of cols) {
      const keyOf = DEDUPE[col];
      if (!keyOf || !Array.isArray(d[col])) continue;
      const keep = new Map();
      const remap = {};
      for (const item of [...d[col]].sort(older)) {
        const k = keyOf(item);
        if (!k) continue;
        const first = keep.get(k);
        if (!first) { keep.set(k, item); continue; }
        if ((item.updatedAt || item.createdAt || '') > (first.updatedAt || first.createdAt || '')) {
          const fresh = { ...item, id: first.id, createdAt: first.createdAt };
          for (const f of Object.keys(first)) delete first[f];
          Object.assign(first, fresh);
        }
        remap[item.id] = first.id;
      }
      const gone = Object.keys(remap);
      if (!gone.length) continue;
      d[col] = d[col].filter((x) => !(x.id in remap));
      removed += gone.length;
      if (col === 'categories') for (const m of d.mails || []) if (m.categoryId in remap) m.categoryId = remap[m.categoryId];
      if (col === 'checklists') for (const r of d.checklistRuns || []) if (r.checklistId in remap) r.checklistId = remap[r.checklistId];
    }
    return removed;
  }

  // ---------- Envoi (seulement ce qui a changé) ----------
  scheduleOut(delay = 1500) {
    if (!this.live) return;
    clearTimeout(this.outTimer);
    this.outTimer = setTimeout(() => this.syncOut(), delay);
  }

  syncOut() {
    if (!this.live || !this.backend) return 0;
    const ads = this.adapters();
    let sent = 0;
    for (const [col, ad] of Object.entries(ads)) {
      const pushed = (this.state.pushed[col] ||= {});
      const present = new Set();
      for (const { id, value } of ad.items()) {
        if (!id) continue;
        present.add(id);
        const json = JSON.stringify(value);
        if (pushed[id] === json) continue;
        const k = `${col}|${id}`;
        if (!this.inflight.has(k)) this.inflight.set(k, pushed[id]);
        pushed[id] = json;
        sent++;
        this.backend.write(`${ROOT}/c/${col}/${enc(id)}`, { d: json })
          .then(() => { if (pushed[id] === json) this.inflight.delete(k); })
          .catch((err) => { if (pushed[id] === json) delete pushed[id]; this.inflight.delete(k); this.fail(err); });
      }
      if (!ad.deletable) continue;
      for (const id of Object.keys(pushed)) {
        if (present.has(id)) continue;
        delete pushed[id];
        sent++;
        this.backend.write(`${ROOT}/c/${col}/${enc(id)}`, { x: 1 }).catch((err) => this.fail(err)); // « supprimé » (marque légère)
      }
    }
    this.syncBannerOut();
    if (sent) { this.state.lastSyncAt = new Date().toISOString(); this.saveState(); }
    return sent;
  }

  fail(err) {
    this.error = humanCloudError(err);
    this.emitStatus();
  }

  // ---------- Images des mails : pied de page (« banner ») et en-tête (« header ») ----------
  fileSig(name) {
    try { const st = fs.statSync(this.bannerPath(FILES[name])); return `${st.size}-${st.mtimeMs}`; } catch (_) { return 'none'; }
  }
  syncBannerOut() {
    if (!this.backend) return;
    this.fileSigs ||= {};
    this.state.files ||= {};
    for (const name of Object.keys(FILES)) {
      const sig = this.fileSig(name);
      if (sig === this.fileSigs[name]) continue;
      this.fileSigs[name] = sig;
      let d = '';
      if (sig !== 'none') {
        const buf = fs.readFileSync(this.bannerPath(FILES[name]));
        if (buf.length > MAX_FILE) continue;
        d = buf.toString('base64');
      }
      if ((this.state.files[name] || '') === d) continue;
      this.state.files[name] = d;
      this.saveState();
      this.backend.write(`${ROOT}/files/${name}`, { d }).catch((err) => this.fail(err));
    }
  }
  async syncBannerIn() {
    for (const name of Object.keys(FILES)) {
      try { this.applyFile(name, await this.backend.readFile(name)); } catch (_) { /* pas d'image */ }
    }
  }
  applyFile(name, v) {
    this.state.files ||= {};
    this.fileSigs ||= {};
    if (!v || typeof v.d !== 'string' || v.d === (this.state.files[name] || '')) return;
    this.state.files[name] = v.d;
    const file = this.bannerPath(FILES[name]);
    if (v.d) fs.writeFileSync(file, Buffer.from(v.d, 'base64'));
    else { try { fs.unlinkSync(file); } catch (_) { /* absent */ } }
    this.fileSigs[name] = this.fileSig(name);
    this.saveState();
    this.emit('cloud:changed', { cols: ['banner'] });
  }

  // Réglages qui ne sont plus partagés (ex. raccourcis du menu) : retirés de la base s'ils y avaient été envoyés.
  async dropUnshared() {
    const pushed = this.state.pushed.settings || {};
    for (const key of Object.keys(pushed)) {
      if (SHARED_SETTINGS.includes(key) || !this.backend) continue;
      await this.backend.remove(`${ROOT}/c/settings/${enc(key)}`);
      delete pushed[key];
      this.saveState();
    }
  }

  // Ménage (une fois par semaine au plus) : suivi des très vieux mails, que plus aucun PC n'affiche.
  async cleanup() {
    const last = this.state.cleanedAt ? new Date(this.state.cleanedAt).getTime() : 0;
    if (Date.now() - last < 7 * 86400000 || !this.backend) return;
    this.state.cleanedAt = new Date().toISOString();
    this.saveState();
    const days = (this.store.data.settings.retentionDays || 120) + 60;
    for (const key of await this.backend.old('mailstate', Date.now() - days * 86400000, 300)) {
      await this.backend.remove(`${ROOT}/c/mailstate/${key}`);
      delete this.state.pushed.mailstate?.[dec(key)];
    }
  }

  // État enregistré sur le disque : sans les envois pas encore confirmés (ils seront refaits au prochain démarrage).
  diskState() {
    if (!this.inflight.size) return this.state;
    const pushed = {};
    for (const [col, m] of Object.entries(this.state.pushed)) pushed[col] = { ...m };
    for (const [k, prev] of this.inflight) {
      const cut = k.indexOf('|');
      const col = k.slice(0, cut);
      const id = k.slice(cut + 1);
      if (prev === undefined) delete pushed[col]?.[id]; else if (pushed[col]) pushed[col][id] = prev;
    }
    return { ...this.state, pushed };
  }
  saveState() {
    clearTimeout(this.stateTimer);
    this.stateTimer = setTimeout(() => writeJson(this.stateFile, this.diskState()), 500);
  }
  flushState() { clearTimeout(this.stateTimer); writeJson(this.stateFile, this.diskState()); }
  emitStatus() { this.emit('cloud:status', this.status()); }
}

function applyMail(m, v) {
  for (const k of MAIL_FIELDS) { if (v[k] === undefined) delete m[k]; else m[k] = v[k]; }
  if (!m.status) m.status = 'todo';
}

// Colle tel quel le bloc « firebaseConfig » de la console Firebase (ou du JSON) : on en extrait les champs utiles.
function normalizeConfig(input) {
  if (input && typeof input === 'object') return pick(input, ['apiKey', 'authDomain', 'databaseURL', 'projectId', 'appId', 'storageBucket', 'messagingSenderId']);
  const text = String(input || '');
  const out = {};
  for (const k of ['apiKey', 'authDomain', 'databaseURL', 'projectId', 'appId', 'storageBucket', 'messagingSenderId']) {
    const m = text.match(new RegExp(`["']?${k}["']?\\s*:\\s*["']([^"']+)["']`));
    if (m) out[k] = m[1].trim();
  }
  if (!out.databaseURL && out.projectId) out.databaseURL = `https://${out.projectId}-default-rtdb.europe-west1.firebasedatabase.app`;
  if (!out.authDomain && out.projectId) out.authDomain = `${out.projectId}.firebaseapp.com`;
  return out;
}

function humanCloudError(err) {
  const code = err?.code || '';
  const msg = err?.message || String(err);
  if (/invalid-credential|wrong-password|user-not-found|invalid-email|invalid-login/.test(code + msg)) return 'Adresse ou mot de passe du compte Firebase incorrect.';
  if (/network|ENOTFOUND|EAI_AGAIN|offline|timeout/i.test(code + msg)) return 'Pas de connexion internet (ou Firebase injoignable).';
  if (/api-key|API key/i.test(code + msg)) return 'Clé « apiKey » refusée : vérifiez la configuration Firebase copiée.';
  if (/permission|PERMISSION_DENIED/i.test(code + msg)) return 'Accès refusé par la base : vérifiez les règles de la Realtime Database (voir l’aide).';
  if (/operation-not-allowed/.test(code)) return 'La connexion par adresse mail n’est pas activée dans Firebase (Authentication → Méthode de connexion).';
  if (/too-many-requests/.test(code)) return 'Trop d’essais : patientez quelques minutes.';
  return msg;
}

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }
function writeJson(f, v) { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(v), 'utf8'); fs.renameSync(tmp, f); }

module.exports = { Cloud, memoryBackend, normalizeConfig, SYNCED, SHARED_SETTINGS };
