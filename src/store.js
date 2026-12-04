// Stockage local des données dans un fichier JSON (un seul PC).
// Écriture atomique (fichier temporaire + renommage) et sauvegarde quotidienne automatique.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { defaultData } = require('./defaults');

const COLLECTIONS = [
  'categories', 'mails', 'handover', 'tasks', 'templates', 'contacts',
  'lostFound', 'luggage', 'maintenance', 'checklists', 'checklistRuns', 'cashCounts', 'faq', 'sent', 'clients', 'reminders',
];

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'data.json');
    this.backupDir = path.join(dir, 'sauvegardes');
    fs.mkdirSync(this.backupDir, { recursive: true });
    this.data = this._load();
    // Nouvelles collections (ex. rappels) : toujours présentes, même dans un fichier plus ancien ou tout neuf.
    for (const c of COLLECTIONS) if (!Array.isArray(this.data[c])) this.data[c] = [];
    this._timer = null;
    if (this.recovered) this.flush(); // le fichier redevient sain avant la sauvegarde du jour
    this._dailyBackup();
  }

  _load() {
    const defaults = defaultData();
    const parse = (file) => {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('contenu invalide');
      const data = { ...defaults, ...raw };
      data.settings = { ...defaults.settings, ...(raw.settings || {}) };
      for (const c of COLLECTIONS) if (!Array.isArray(data[c])) data[c] = defaults[c] || [];
      return data;
    };
    const exists = fs.existsSync(this.file);
    if (exists) try {
      return parse(this.file);
    } catch (err) {
      // Fichier corrompu : on le met de côté, puis on reprend la dernière sauvegarde lisible.
      const bad = this.file + '.corrompu-' + Date.now();
      try { fs.copyFileSync(this.file, bad); } catch (_) { /* ignore */ }
      console.error('data.json illisible, copie conservée dans', bad, err.message);
    }
    for (const f of this._backups().reverse()) {
      try {
        const data = parse(path.join(this.backupDir, f));
        this.recovered = f.slice(5, 15); // date de la sauvegarde reprise
        return data;
      } catch (_) { /* sauvegarde illisible : la précédente */ }
    }
    if (exists) this.recovered = 'vide';
    return defaults;
  }

  _backups() {
    return fs.readdirSync(this.backupDir).filter((f) => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  }

  _dailyBackup() {
    if (!fs.existsSync(this.file)) return;
    const day = new Date().toISOString().slice(0, 10);
    const target = path.join(this.backupDir, `data-${day}.json`);
    if (!fs.existsSync(target)) {
      // Avec Firebase, les mails ne sont pas copiés : ils se retéléchargent depuis la boîte, et leur suivi depuis Firebase.
      // Sans Firebase, leur suivi n'existe que sur ce PC : ils restent dans la sauvegarde.
      const light = fs.existsSync(path.join(this.dir, 'cloud.json')) ? { ...this.data, mails: [], sent: [] } : this.data;
      const tmp = target + '.tmp';
      const fd = fs.openSync(tmp, 'w');
      try { fs.writeFileSync(fd, JSON.stringify(light), 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, target);
    }
    // Une seule sauvegarde : l'ancienne n'est retirée qu'une fois la nouvelle écrite en entier.
    // (après une reprise, on garde tout ce jour-là : la sauvegarde reprise peut encore servir)
    if (!this.recovered) for (const f of this._backups()) if (f < path.basename(target)) fs.unlinkSync(path.join(this.backupDir, f));
  }

  save() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 300);
    if (this.onSave) this.onSave(); // synchronisation entre PC (Firebase)
  }

  flush() {
    clearTimeout(this._timer);
    const tmp = this.file + '.tmp';
    // Écrit réellement sur le disque avant de remplacer l'ancien fichier (coupure de courant).
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeFileSync(fd, JSON.stringify(this.data), 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, this.file);
  }

  static newId() {
    return crypto.randomUUID();
  }

  isCollection(name) {
    return COLLECTIONS.includes(name);
  }

  list(name) {
    return this.data[name];
  }

  upsert(name, item) {
    const arr = this.data[name];
    const now = new Date().toISOString();
    if (item.id) {
      const i = arr.findIndex((x) => x.id === item.id);
      if (i >= 0) {
        arr[i] = { ...arr[i], ...item, updatedAt: now };
        this.save();
        return arr[i];
      }
    }
    const created = { ...item, id: item.id || Store.newId(), createdAt: now, updatedAt: now };
    arr.push(created);
    this.save();
    return created;
  }

  remove(name, id) {
    this.data[name] = this.data[name].filter((x) => x.id !== id);
    this.onDelete?.(name, id); // suppression voulue : la seule qui soit transmise aux autres PC
    this.save();
  }

  replace(name, items) {
    const keep = new Set(items.map((x) => x.id));
    for (const x of this.data[name]) if (!keep.has(x.id)) this.onDelete?.(name, x.id);
    this.data[name] = items;
    this.save();
  }
}

module.exports = { Store, COLLECTIONS };
