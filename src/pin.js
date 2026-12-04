// Code PIN de chaque membre de l'équipe.
// Le code n'est jamais enregistré : seulement une empreinte (scrypt, avec sel), partagée entre les PC avec l'équipe.
// Elle ne quitte jamais le processus principal : l'interface sait seulement qui a un code (pinNames).
// Les essais ratés sont comptés sur ce PC (pinFails), même si l'application est relancée.
const crypto = require('crypto');

const MAX_TRIES = 5;
const WAIT_MS = 60000;
const EASY = new Set(['1234', '4321']);

const digest = (pin, salt) => crypto.scryptSync(String(pin), salt, 32);
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function checkFormat(pin) {
  if (!/^\d{4}$/.test(String(pin || ''))) throw new Error('Le code doit contenir 4 chiffres.');
  if (EASY.has(pin) || /^(\d)\1+$/.test(pin)) throw new Error('Ce code est trop facile à deviner.');
}

class Pins {
  constructor({ store, resetPasswords }) {
    this.store = store;
    this.resetPasswords = resetPasswords; // mots de passe acceptés pour « Code oublié » (compte Firebase, sinon boîtes mail)
  }

  get all() { return this.store.data.settings.staffPins || {}; }
  names() { return Object.keys(this.all); }
  // Anciens codes (4 à 6 chiffres, longueur inconnue) : l'écran de connexion en tient compte jusqu'à la prochaine entrée.
  old() { return Object.keys(this.all).filter((n) => this.all[n].n !== 4); }

  // Essai limité : 5 erreurs, puis une minute d'attente à chaque nouvelle erreur.
  attempt(key, test) {
    const s = this.store.data.settings;
    const fails = { ...(s.pinFails || {}) };
    const f = fails[key] || { n: 0, until: 0 };
    // (une horloge reculée ne peut pas bloquer plus longtemps que prévu)
    const wait = Math.min(WAIT_MS, f.until - Date.now());
    if (wait > 0) return { ok: false, wait: Math.ceil(wait / 1000) };
    const ok = test();
    if (ok) delete fails[key];
    else {
      const n = f.n + 1;
      fails[key] = { n, until: n >= MAX_TRIES ? Date.now() + WAIT_MS : 0 };
    }
    s.pinFails = fails;
    this.store.save();
    return ok ? { ok: true } : { ok: false, wait: fails[key].until ? WAIT_MS / 1000 : 0, left: Math.max(0, MAX_TRIES - fails[key].n) };
  }

  check(name, pin) {
    const p = this.all[name];
    if (!p) return { ok: false, gone: true }; // code réinitialisé, ou personne retirée de l'équipe
    return this.attempt(name, () => same(digest(pin, p.s), Buffer.from(p.h, 'hex')));
  }

  // Ancien code vérifié : il a bien 4 chiffres, on le note. Sinon la personne en choisit un nouveau (renvoie true).
  upgrade(name, pin) {
    const p = this.all[name];
    if (!p || p.n === 4) return false;
    if (String(pin).length !== 4) return true;
    this.store.data.settings.staffPins = { ...this.all, [name]: { ...p, n: 4 } };
    this.store.save();
    return false;
  }

  set(name, pin, current) {
    if (!(this.store.data.settings.staff || []).includes(name)) throw new Error('Cette personne ne fait plus partie de l’équipe.');
    checkFormat(String(pin || ''));
    if (this.all[name]) {
      const r = this.check(name, current || '');
      if (!r.ok) throw new Error(r.wait ? `Trop d’essais : réessayez dans ${r.wait} secondes.` : 'Le code actuel est incorrect.');
    }
    const salt = crypto.randomBytes(16).toString('hex');
    this.store.data.settings.staffPins = { ...this.all, [name]: { s: salt, h: digest(pin, salt).toString('hex'), n: 4 } };
    this.store.save();
    return true;
  }

  // Code oublié : il faut le mot de passe du compte de l'hôtel ; la personne choisit ensuite un nouveau code.
  reset(name, password) {
    const { list } = this.resetPasswords();
    const r = list.length ? this.attempt('#reset', () => list.some((p) => same(String(password || ''), p))) : { ok: true };
    if (!r.ok) return r;
    this.remove(name);
    return r;
  }

  remove(name) {
    const all = { ...this.all };
    delete all[name];
    this.store.data.settings.staffPins = all;
    this.store.save();
  }
}

module.exports = { Pins };
