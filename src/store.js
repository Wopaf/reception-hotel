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
    this._dailyBackup();
  }

  _load() {
    const defaults = defaultData();
    if (!fs.existsSync(this.file)) return defaults;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const data = { ...defaults, ...raw };
      data.settings = { ...defaults.settings, ...(raw.settings || {}) };
      for (const c of COLLECTIONS) if (!Array.isArray(data[c])) data[c] = defaults[c] || [];
      return data;
    } catch (err) {
      // Fichier corrompu : on le met de côté et on repart des valeurs par défaut.
      const bad = this.file + '.corrompu-' + Date.now();
      try { fs.copyFileSync(this.file, bad); } catch (_) { /* ignore */ }
      console.error('data.json illisible, copie conservée dans', bad, err);
      return defaults;
    }
  }

  _dailyBackup() {
    if (!fs.existsSync(this.file)) return;
    const day = new Date().toISOString().slice(0, 10);
    const target = path.join(this.backupDir, `data-${day}.json`);
    if (!fs.existsSync(target)) fs.copyFileSync(this.file, target);
    const files = fs.readdirSync(this.backupDir).filter((f) => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    while (files.length > 30) fs.unlinkSync(path.join(this.backupDir, files.shift()));
  }

  save() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 300);
    if (this.onSave) this.onSave(); // synchronisation entre PC (Firebase)
  }

  flush() {
    clearTimeout(this._timer);
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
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
    this.save();
  }

  replace(name, items) {
    this.data[name] = items;
    this.save();
  }
}

module.exports = { Store, COLLECTIONS };
