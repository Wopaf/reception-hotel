// Partage entre plusieurs PC via Firebase (Realtime Database), pensé pour rester dans le plan gratuit.
// Firebase est la RÉFÉRENCE des données partagées ; chaque PC en garde une copie de lecture :
//  - passation, checklists, objets trouvés, maintenance, dossiers, modèles, catégories… : modifiables seulement en ligne
//    (hors connexion, la dernière copie reste consultable) ;
//  - caisse : utilisable hors connexion, l'historique part dans Firebase dès que la connexion revient ;
//  - suivi des mails (statut, pris en charge par, note, rangement) : partagé ; les mails sont relevés par chaque PC.
//    Attention : le texte des mails rangés dans un dossier client fait partie du dossier, donc de Firebase ;
//  - équipe (membres, couleurs, thèmes) : partagée. Rappels, raccourcis et tous les autres réglages : propres à chaque PC.
// Une suppression n'est JAMAIS déduite de l'absence d'un élément : seules celles demandées par quelqu'un sont envoyées
// (markDeleted). Un PC qui a perdu ses données les retélécharge.
// Seules les modifications circulent (champ « u » = date du serveur) ; chaque élément est stocké en texte JSON (« d »).
const fs = require('fs');
const path = require('path');

const ROOT = 'rh'; // dossier de l'application dans la base
// Collections partagées entre les PC.
const SYNCED = ['handover', 'lostFound', 'maintenance', 'checklists', 'checklistRuns', 'cashCounts', 'faq', 'templates', 'contacts', 'categories', 'clients'];
// Modifiables seulement quand Firebase est joignable (la caisse, elle, fonctionne aussi hors connexion).
const ONLINE_ONLY = SYNCED.filter((c) => c !== 'cashCounts');
const OFFLINE_MSG = 'Sans internet, vous ne pouvez pas créer ou modifier : les données sont seulement consultables.';
// Anciennes versions de l'application : elles devinaient les suppressions. Au-delà de ce nombre d'un coup, on les refuse.
const MAX_OLD_DELETES = 10;
// Collections dont l'ordre compte (les catégories : la première qui correspond l'emporte) : la position est partagée aussi.
const ORDERED = ['categories'];
const byPos = (a, b) => (a.pos ?? Infinity) - (b.pos ?? Infinity);
// Réglages partagés : l'équipe uniquement. Tous les autres restent propres au PC.
// (staffPins : empreintes des codes PIN ; privacyReads : qui a lu les consignes ; privacyContact : personne à prévenir)
const SHARED_SETTINGS = ['staff', 'staffColors', 'staffThemes', 'staffRenames', 'staffPins', 'privacyReads', 'privacyContact', 'mailSections'];
// Suivi d'un mail, partagé entre les PC.
// « status » n'est plus affiché : gardé seulement pour les PC pas encore mis à jour.
const MAIL_FIELDS = ['status', 'assignee', 'note', 'categoryId', 'section', 'manual', 'matched', 'replied', 'box', 'movedAt', 'serverFolder', 'serverUid', 'serverUidValidity'];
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
    onConnection(cb) { setTimeout(() => cb(true), 0); },
    async old() { return []; },
    async close() {},
  };
}

class Cloud {
  constructor({ store, secrets, emit, dir, onRemote, backendFactory }) {
    this.store = store;
    this.secrets = secrets;
    this.emit = emit;
    this.dir = dir;
    this.onRemote = onRemote || (() => {});
    this.backendFactory = backendFactory || firebaseBackend;
    this.configFile = path.join(dir, 'cloud.json');
    this.stateFile = path.join(dir, 'cloud-state.json');
    this.cfg = readJson(this.configFile);
    this.state = readJson(this.stateFile) || { pushed: {}, seen: {}, pending: {} };
    this.state.pushed ||= {}; this.state.seen ||= {}; this.state.pending ||= {};
    this.state.deletes ||= {}; // suppressions demandées, pas encore confirmées par Firebase
    if (store.recovered) this.state.full = true; // données locales perdues ou restaurées : tout relire depuis Firebase
    this.oldDeletes = [];
    this.backend = null;
    this.live = false;
    this.online = false;
    this.error = '';
    this.outTimer = null;
    this.inTimer = null;
    this.changedCols = new Set();
    this.inflight = new Map(); // « col|id » → valeur précédente (envoi en cours, pas encore confirmé par Firebase)
  }

  get configured() { return !!(this.cfg && this.cfg.config && this.cfg.email); }
  // Peut-on créer / modifier les données qui vivent dans Firebase ?
  get writable() { return !this.configured || (this.live && this.online); }
  assertWritable(col) { if (ONLINE_ONLY.includes(col) && !this.writable) throw new Error(OFFLINE_MSG); }
  status() {
    return {
      configured: this.configured, skipped: !!this.store.data.settings.cloudSkipped, connected: this.live, online: this.online, writable: this.writable,
      email: this.cfg?.email || '', projectId: this.cfg?.config?.projectId || '', error: this.error, lastSyncAt: this.state.lastSyncAt || '',
    };
  }

  // ---------- Adaptateurs : chaque « collection » partagée sait se lister et appliquer une modification venue d'un autre PC ----------
  adapters() {
    const d = this.store.data;
    const list = {};
    for (const col of SYNCED) {
      list[col] = {
        deletable: true,
        items: () => (d[col] || []).map((x, i) => ({ id: x.id, value: ORDERED.includes(col) ? { ...x, pos: i } : x })),
        apply: (id, value) => {
          const arr = d[col];
          const i = arr.findIndex((x) => x.id === id);
          if (value === null) { if (i >= 0) arr.splice(i, 1); return; }
          if (i >= 0) arr[i] = value; else arr.push(value);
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
      items: () => SHARED_SETTINGS.filter((k) => d.settings[k] !== undefined).map((k) => ({ id: k, value: d.settings[k] })),
      apply: (id, value) => {
        if (value === null || !SHARED_SETTINGS.includes(id)) return;
        d.settings[id] = value;
      },
    };
    list.mailstate = {
      deletable: false,
      items: () => {
        const pushed = this.state.pushed.mailstate || {};
        // Suivi reçu mais pas encore appliqué (mail tout juste relevé) : celui de Firebase l'emporte, on n'envoie rien.
        const waiting = (m) => this.state.pending[this.mailKey(m.id)] || this.state.pending[m.id];
        return (d.mails || []).filter((m) => !waiting(m)).filter((m) => pushed[this.mailKey(m.id)] || pushed[m.id] || (m.status && m.status !== 'todo') || m.assignee || m.note || m.manual || m.replied || m.box || m.section)
          .map((m) => ({ id: this.mailKey(m.id), value: { ...pick(m, MAIL_FIELDS), date: m.date } }));
      },
      apply: (id, value) => {
        if (value === null) return;
        const m = (d.mails || []).find((x) => x.id === id || this.mailKey(x.id) === id);
        if (!m) { this.state.pending[id] = value; return; } // pas encore relevé sur ce PC : appliqué plus tard
        applyMail(m, value);
      },
    };
    return list;
  }

  // Les boîtes mail sont propres à chaque PC (leur identifiant interne aussi) : un mail partagé est donc repéré par
  // l'adresse de la boîte. « idBoîte:uidValidity:uid » → « @adresse:uidValidity:uid ».
  mailKey(id) {
    const acc = (this.store.data.settings.accounts || []).find((a) => a.user && String(id).startsWith(a.id + ':'));
    return acc ? `@${norm(acc.user)}${String(id).slice(acc.id.length)}` : id;
  }

  // Suivi reçu pour des mails pas encore relevés sur ce PC : appliqué dès qu'ils arrivent.
  applyPending() {
    const ids = Object.keys(this.state.pending);
    if (!ids.length) return 0;
    let n = 0;
    for (const m of this.store.data.mails || []) {
      const key = this.state.pending[this.mailKey(m.id)] ? this.mailKey(m.id) : m.id;
      const v = this.state.pending[key];
      if (!v) continue;
      applyMail(m, v);
      delete this.state.pending[key];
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
    if (this.starting) await this.starting;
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
    this.state = { pushed: {}, seen: {}, pending: {}, deletes: {} };
    this.saveState();
    delete this.store.data.settings.cloudSkipped;
    await this.start();
    return this.status();
  }

  async disconnect() {
    if (this.starting) await this.starting;
    await this.stop();
    try { fs.unlinkSync(this.configFile); } catch (_) { /* déjà absent */ }
    this.cfg = null;
    this.state = { pushed: {}, seen: {}, pending: {}, deletes: {} };
    this.saveState();
    this.emitStatus();
    return this.status();
  }

  start() {
    if (!this.configured) return Promise.resolve(false);
    this.starting ||= this.open().finally(() => { this.starting = null; });
    return this.starting;
  }

  // Avant de se connecter : la copie locale correspond-elle à ce qui a été échangé ? Sinon (fichier perdu, abîmé, ancien),
  // la collection est entièrement relue : Firebase est la référence. Rien n'est jamais supprimé à cause d'un manque local.
  checkCopy(ads) {
    for (const [col, ad] of Object.entries(ads)) {
      const pushed = this.state.pushed[col] || {};
      const local = new Map(ad.items().map((x) => [x.id, x.value]));
      const gone = this.state.deletes[col] || {};
      const lost = (ad.deletable || col === 'settings') && Object.keys(pushed).some((id) => !gone[id] && (!local.has(id) || JSON.stringify(local.get(id)) !== pushed[id]));
      if (this.state.full || lost) { this.state.seen[col] = 0; this.state.pushed[col] = {}; }
    }
    this.state.full = false;
    this.saveState();
  }

  async open() {
    await this.stop();
    this.error = '';
    let backend;
    try {
      backend = this.backendFactory(this.cfg.config);
      await backend.signIn(this.cfg.email, this.secrets.decrypt(this.cfg.passEnc));
      this.backend = backend;
      backend.onConnection((ok) => { if (this.backend !== backend) return; this.online = ok; this.emitStatus(); if (ok) this.scheduleOut(200); });
      const ads = this.adapters();
      this.checkCopy(ads);
      // 1) Ce qui a changé ailleurs depuis la dernière fois (ou tout, si la copie locale n'est pas fiable).
      const drop = [];
      for (const col of Object.keys(ads)) {
        const since = this.state.seen[col] || 0;
        const rows = (await backend.read(col, since)).sort((a, b) => a.val.u - b.val.u);
        for (const { key, val } of rows) this.receive(col, key, val, ads, !since);
        if (!since && DEDUPE[col] && rows.length) drop.push([col, rows]);
      }
      this.flushIn(true);
      let cleaned = this.dedupe();
      // Éléments « de départ » jamais modifiés ici et absents de Firebase (ex. supprimés par l'équipe) : pas remis en ligne.
      for (const [col, rows] of drop) {
        const keep = new Set();
        for (const { key, val } of rows) if (!val.x) { keep.add(dec(key)); try { keep.add('k:' + DEDUPE[col](JSON.parse(val.d))); } catch (_) { /* illisible */ } }
        const arr = this.store.data[col];
        const left = arr.filter((x) => x.updatedAt || keep.has(x.id) || keep.has('k:' + DEDUPE[col](x)));
        if (left.length !== arr.length) { this.store.data[col] = left; cleaned++; }
      }
      if (cleaned) {
        this.applying = true;
        this.store.save();
        this.applying = false;
        this.onRemote(Object.keys(DEDUPE));
        this.emit('cloud:changed', { cols: Object.keys(DEDUPE) });
      }
      // 2) Puis les modifications en direct.
      for (const col of Object.keys(ads)) backend.listen(col, this.state.seen[col] || 0, (key, val) => this.receive(col, key, val));
      this.live = true;
      this.retries = 0;
      // 3) Ce qui a changé ici (ou tout, à la première connexion).
      this.syncOut();
      this.cleanup().catch(() => {});
      this.emitStatus();
      return true;
    } catch (err) {
      this.error = humanCloudError(err);
      console.error('[Firebase]', err.message);
      if (this.backend === backend) this.backend = null;
      if (backend) await backend.close().catch(() => {});
      // Pas de connexion au démarrage : nouvel essai tout seul (15 s, 30 s… jusqu'à 2 min), sauf mot de passe refusé.
      if (!/^auth\/(invalid|wrong|user|operation|too-many)/.test(err.code || '')) {
        clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => this.start(), Math.min(120000, (this.retryBase || 15000) * 2 ** Math.min(this.retries = (this.retries || 0) + 1, 4) / 2));
      }
      this.emitStatus();
      return false;
    }
  }

  async stop() {
    clearTimeout(this.outTimer);
    clearTimeout(this.retryTimer);
    this.live = false;
    this.online = false;
    if (this.backend) { const b = this.backend; this.backend = null; await b.close(); }
  }

  // ---------- Réception ----------
  // full : lecture complète de la collection (copie locale absente ou pas fiable).
  receive(col, key, val, ads = this.adapters(), full = false) {
    if (!val) return;
    const id = dec(key);
    if (val.u > (this.state.seen[col] || 0)) this.state.seen[col] = val.u;
    const pushed = (this.state.pushed[col] ||= {});
    if (val.x) { // supprimé sur un autre PC
      if (!(id in pushed) && !ads[col].items().some((x) => x.id === id)) return;
      if (!val.v && !full) { // suppression « devinée » par une ancienne version : vérifiée par paquet
        this.oldDeletes.push([col, id]);
        clearTimeout(this.oldTimer);
        this.oldTimer = setTimeout(() => this.settleOldDeletes(), 1500);
        return;
      }
      delete pushed[id];
      ads[col].apply(id, null);
    } else {
      if (pushed[id] === val.d) return; // déjà à jour (ou notre propre envoi)
      pushed[id] = val.d;
      let value;
      try { value = JSON.parse(val.d); } catch (_) { return; }
      if (this.state.deletes[col]?.[id]) return; // supprimé ici, l'envoi de la suppression est en cours
      // Lecture complète : une modification faite ici et pas encore envoyée (plus récente) est gardée, puis envoyée.
      if (full && SYNCED.includes(col)) {
        const mine = (this.store.data[col] || []).find((x) => x.id === id);
        if (mine && String(mine.updatedAt || '') > String(value.updatedAt || '')) return;
      }
      ads[col].apply(id, value);
    }
    this.changedCols.add(col);
    clearTimeout(this.inTimer);
    this.inTimer = setTimeout(() => this.flushIn(), 250);
  }

  // Beaucoup de suppressions d'un coup venant d'une ancienne version = un PC qui a perdu ses données :
  // on garde tout et on remet les éléments dans Firebase. Quelques-unes = de vraies suppressions.
  settleOldDeletes() {
    const list = this.oldDeletes.splice(0);
    const ads = this.adapters();
    const refuse = list.length > MAX_OLD_DELETES;
    for (const [col, id] of list) {
      delete this.state.pushed[col]?.[id];
      if (!refuse) { ads[col].apply(id, null); this.changedCols.add(col); }
    }
    if (refuse) { console.error(`[Firebase] ${list.length} suppressions suspectes refusées`); this.saveState(); this.scheduleOut(300); } else this.flushIn();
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
        // Un élément de départ jamais modifié (sans updatedAt) ne remplace jamais une version personnalisée.
        if ((item.updatedAt || '') > (first.updatedAt || '')) {
          const fresh = { ...item, id: first.id, createdAt: first.createdAt };
          for (const f of Object.keys(first)) delete first[f];
          Object.assign(first, fresh);
        }
        remap[item.id] = first.id;
      }
      const gone = Object.keys(remap);
      if (!gone.length) continue;
      d[col] = d[col].filter((x) => !(x.id in remap));
      for (const id of gone) if (this.state.pushed[col]?.[id]) this.markDeleted(col, id);
      removed += gone.length;
      if (col === 'categories') for (const m of d.mails || []) if (m.categoryId in remap) m.categoryId = remap[m.categoryId];
      if (col === 'checklists') for (const r of d.checklistRuns || []) if (r.checklistId in remap) r.checklistId = remap[r.checklistId];
    }
    return removed;
  }

  // ---------- Envoi (seulement ce qui a changé) ----------
  // Quelqu'un a supprimé cet élément : noté sur le disque jusqu'à ce que Firebase confirme.
  markDeleted(col, id) {
    if (!this.configured || !SYNCED.includes(col)) return;
    (this.state.deletes[col] ||= {})[id] = 1;
    delete this.state.pushed[col]?.[id];
    this.saveState();
  }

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
      for (const { id, value } of ad.items()) {
        if (!id) continue;
        const json = JSON.stringify(value);
        if (pushed[id] === json) continue;
        const k = `${col}|${id}`;
        if (!this.inflight.has(k)) this.inflight.set(k, pushed[id]);
        pushed[id] = json;
        sent++;
        this.backend.write(`${ROOT}/c/${col}/${enc(id)}`, { d: json })
          .then(() => { if (pushed[id] === json) this.inflight.delete(k); this.error = ''; this.saveState(); })
          .catch((err) => { if (pushed[id] === json) delete pushed[id]; this.inflight.delete(k); this.fail(err); });
      }
    }
    for (const [col, ids] of Object.entries(this.state.deletes)) {
      for (const id of Object.keys(ids)) {
        const k = `x|${col}|${id}`;
        this.deleting ||= new Set();
        if (this.deleting.has(k)) continue;
        this.deleting.add(k);
        sent++;
        // Marque légère « supprimé » ; v: 2 = suppression demandée par quelqu'un.
        this.backend.write(`${ROOT}/c/${col}/${enc(id)}`, { x: 1, v: 2 })
          .then(() => { delete ids[id]; this.saveState(); })
          .catch((err) => this.fail(err))
          .finally(() => this.deleting.delete(k));
      }
    }
    if (sent) { this.state.lastSyncAt = new Date().toISOString(); this.saveState(); }
    return sent;
  }

  // À la fermeture : laisse quelques instants aux derniers envois.
  get busy() { return this.live && this.online && (this.inflight.size > 0 || Object.values(this.state.deletes).some((x) => Object.keys(x).length)); }
  async drain(ms = 3000) {
    this.syncOut();
    const end = Date.now() + ms;
    while (this.busy && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  }

  fail(err) {
    this.error = humanCloudError(err);
    this.emitStatus();
  }

  // Ménage (une fois par semaine au plus) : suivi des très vieux mails, que plus aucun PC n'affiche.
  async cleanup() {
    const last = this.state.cleanedAt ? new Date(this.state.cleanedAt).getTime() : 0;
    if (Date.now() - last < 7 * 86400000 || !this.backend) return;
    this.state.cleanedAt = new Date().toISOString();
    this.saveState();
    const days = Math.max(this.store.data.settings.retentionDays || 120, this.store.data.settings.daysBack || 30) + 60;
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

module.exports = { Cloud, memoryBackend, normalizeConfig, SYNCED, ONLINE_ONLY, SHARED_SETTINGS, OFFLINE_MSG };
