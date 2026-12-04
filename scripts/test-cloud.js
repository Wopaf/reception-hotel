// Test de la synchronisation entre deux « PC » qui partagent une même base (en mémoire, sans Firebase).
// Lancer : node scripts/test-cloud.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { Cloud, memoryBackend } = require('../src/cloud');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shared = { password: 'secret' };
const secrets = { encrypt: (s) => `enc:${s}`, decrypt: (s) => String(s || '').replace(/^enc:/, '') };

function makePc(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rh-cloud-${name}-`));
  const store = {
    data: {
      settings: { hotelName: '', staff: [], accounts: [], currentUser: name, uiZoom: 1 },
      mails: [], handover: [], reminders: [], lostFound: [], maintenance: [], checklists: [], checklistRuns: [], cashCounts: [],
      faq: [], templates: [], contacts: [], categories: [], clients: [],
    },
    save() { if (!this.cloud?.applying) this.cloud?.scheduleOut(20); },
  };
  const events = [];
  const cloud = new Cloud({
    store, secrets, dir, emit: (e, p) => events.push([e, p]), backendFactory: () => memoryBackend(shared),
  });
  store.cloud = cloud;
  store.del = (col, id) => { store.data[col] = store.data[col].filter((x) => x.id !== id); cloud.markDeleted(col, id); store.save(); };
  return { store, cloud, events, dir };
}

(async () => {
  const A = makePc('A');
  const B = makePc('B');
  // PC A a déjà des données avant la connexion : elles doivent partir dans la base.
  A.store.data.settings.hotelName = 'Hôtel Test';
  A.store.data.settings.staff = ['Camille', 'Sami'];
  A.store.data.settings.staffColors = { 'Camille B.': '#123456' }; // nom avec un point : clé interdite dans Firebase
  A.store.data.settings.accounts = [{ id: 'acc1', label: 'Réception', user: 'r@h.fr', passwordEnc: 'secretA', lastSync: 'x' }];
  A.store.data.settings.shortcuts = [{ id: 'sc1', name: 'Planning', icon: 'folder', target: 'C:\\Planning' }];
  A.store.data.handover.push({ id: 'h1', text: 'Note de A', updatedAt: '1' });
  A.store.data.checklistRuns.push({ id: 'r1', checked: { 0: { by: 'A' }, 2: { by: 'A' } } });
  A.store.data.reminders.push({ id: 'rem1', title: 'Spa', firedKey: '2026-12-01' });
  A.store.data.categories.push({ id: 'catA', name: 'Annulation', createdAt: '2026-01-01' });
  A.store.data.mails.push({ id: 'acc1:1:10', status: 'todo', date: '2026-12-01' }, { id: 'acc1:1:11', status: 'doing', assignee: 'Camille', date: '2026-12-01' });

  await assert.rejects(A.cloud.connect({ config: { apiKey: 'k', databaseURL: 'https://x' }, email: 'h@h.fr', password: 'faux' }), /incorrect/);
  await A.cloud.connect({ config: 'const firebaseConfig = { apiKey: "k", databaseURL: "https://x.firebaseio.com", projectId: "x" };', email: 'h@h.fr', password: 'secret' });
  assert.equal(A.cloud.status().connected, true);
  await wait(50);
  // PC B : une autre note avant de se connecter ; il doit tout recevoir et envoyer la sienne.
  B.store.data.handover.push({ id: 'h2', text: 'Note de B', updatedAt: '1' });
  B.store.data.categories.push({ id: 'catB', name: 'Annulation', createdAt: '2026-02-01', updatedAt: '2026-03-01', color: 'rouge' });
  B.store.data.settings.accounts = [{ id: 'accB', label: 'Ancien nom', user: 'r@h.fr', passwordEnc: 'secretB' }];
  await B.cloud.connect({ config: { apiKey: 'k', databaseURL: 'https://x' }, email: 'h@h.fr', password: 'secret' });
  await wait(100);
  assert.equal(B.store.data.settings.hotelName, '', 'les réglages restent propres au PC');
  assert.deepEqual(B.store.data.settings.staff, ['Camille', 'Sami'], 'équipe partagée');
  assert.deepEqual(B.store.data.settings.staffColors, { 'Camille B.': '#123456' }, 'clé avec un point conservée');
  assert.equal(B.store.data.settings.currentUser, 'B', 'l’utilisateur en cours reste propre au PC');
  assert.equal(B.store.data.settings.shortcuts, undefined, 'les raccourcis du menu restent propres au PC');
  assert.equal(B.store.data.settings.accounts[0].label, 'Ancien nom', 'les boîtes mail restent propres au PC');
  assert.equal(B.store.data.settings.accounts[0].passwordEnc, 'secretB', 'le mot de passe reste propre au PC');
  assert.ok(B.store.data.handover.find((x) => x.id === 'h1'), 'note de A reçue par B');
  assert.deepEqual(B.store.data.checklistRuns[0].checked, { 0: { by: 'A' }, 2: { by: 'A' } }, 'objet à clés numériques intact');
  assert.equal(B.store.data.reminders.length, 0, 'les rappels restent propres au PC');
  assert.ok(!JSON.stringify(shared.data).includes('Spa'), 'aucun rappel dans Firebase');
  await wait(100);
  assert.ok(A.store.data.handover.find((x) => x.id === 'h2'), 'note de B reçue par A (en direct)');
  for (const pc of [A, B]) {
    assert.deepEqual(pc.store.data.categories.map((c) => c.id), ['catA'], 'catégories de départ en double fusionnées');
    assert.equal(pc.store.data.categories[0].color, 'rouge', 'le contenu le plus récent est gardé');
  }
  // Catégories identiques partout : ajout, modification et ordre (priorité) suivent d'un PC à l'autre.
  A.store.data.categories.push({ id: 'catC', name: 'Réservation', keywords: ['booking'] });
  A.store.save();
  await wait(400);
  assert.deepEqual(B.store.data.categories.map((c) => c.id), ['catA', 'catC'], 'catégorie ajoutée reçue');
  B.store.data.categories.reverse();
  B.store.data.categories[0].keywords = ['booking', 'résa'];
  B.store.save();
  await wait(400);
  assert.deepEqual(A.store.data.categories.map((c) => c.id), ['catC', 'catA'], 'ordre des catégories partagé');
  assert.deepEqual(A.store.data.categories[0].keywords, ['booking', 'résa'], 'mots-clés modifiés reçus');
  // Suivi des mails : B n'a pas encore relevé le mail → appliqué plus tard.
  assert.ok(B.cloud.state.pending['@r@h.fr:1:11'], 'suivi mis en attente');
  B.store.data.mails.push({ id: 'accB:1:11', status: 'todo', date: '2026-12-01' });
  assert.equal(B.cloud.applyPending(), 1);
  assert.equal(B.store.data.mails[0].assignee, 'Camille', 'suivi appliqué au mail relevé ensuite');
  // Modification en direct sur B → reçue par A ; suppression sur A → supprimée sur B.
  B.store.data.mails[0].status = 'done';
  B.store.save();
  A.store.del('handover', 'h1');
  await wait(150);
  assert.equal(A.store.data.mails.find((m) => m.id === 'acc1:1:11').status, 'done', 'statut du mail reçu en direct');
  assert.ok(!B.store.data.handover.find((x) => x.id === 'h1'), 'suppression reçue');
  A.store.data.settings.mailSections = [{ id: 'inbox' }, { id: 'sec-1', name: 'Groupes' }, { id: 'sent' }];
  A.store.data.mails.find((m) => m.id === 'acc1:1:11').section = 'sec-1';
  A.store.save();
  await wait(400);
  assert.deepEqual(B.store.data.settings.mailSections, A.store.data.settings.mailSections, 'sections des mails partagées, dans l’ordre');
  assert.equal(B.store.data.mails[0].section, 'sec-1', 'mail rangé dans la même section sur l’autre PC');
  // Pas de renvoi inutile : rien n'a changé → rien à envoyer.
  assert.equal(A.cloud.syncOut(), 0, 'aucun envoi quand rien ne change');
  assert.equal(B.cloud.syncOut(), 0, 'aucun envoi quand rien ne change (B)');
  // Redémarrage de B : ne télécharge que ce qui a changé depuis.
  B.cloud.flushState();
  await B.cloud.stop();
  const B2 = new Cloud({ store: B.store, secrets, dir: B.dir, emit: () => {}, backendFactory: () => memoryBackend(shared) });
  B.store.cloud = B2;
  let reads = 0;
  const realRead = memoryBackend(shared).read;
  B2.backendFactory = () => { const be = memoryBackend(shared); const r = be.read; be.read = async (...a) => { const out = await r(...a); reads += out.length; return out; }; return be; };
  await B2.start();
  assert.equal(reads, 0, `rien à retélécharger au redémarrage (${reads} élément(s))`);
  assert.equal(B2.syncOut(), 0, 'rien à renvoyer au redémarrage');

  // ---------- Pannes (avec le vrai fichier de données) ----------
  const { Store } = require('../src/store');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-pannes-'));
  const sh = { password: 'secret' };
  const login = { config: { apiKey: 'k', databaseURL: 'https://x' }, email: 'h@h.fr', password: 'secret' };
  const real = (name, factory) => {
    const dir = path.join(base, name);
    fs.mkdirSync(dir, { recursive: true });
    const store = new Store(dir);
    const cloud = new Cloud({ store, secrets, dir, emit: () => {}, backendFactory: factory || (() => memoryBackend(sh)) });
    cloud.retryBase = 100;
    store.onSave = () => { if (!cloud.applying) cloud.scheduleOut(20); };
    store.onDelete = (c, id) => cloud.markDeleted(c, id);
    return { dir, store, cloud };
  };
  const off = async (pc) => { pc.store.flush(); pc.cloud.flushState(); await pc.cloud.stop(); };
  const err = console.error; console.error = () => {};
  let P = real('P'); const Q = real('Q');
  P.store.data.settings.staff = ['Camille'];
  await P.cloud.connect(login); await Q.cloud.connect(login);
  for (let i = 0; i < 30; i++) P.store.upsert('handover', { id: 'n' + i, text: 'note ' + i });
  const perso = P.store.data.templates[0].id;
  P.store.upsert('templates', { id: perso, body: 'PERSONNALISÉ' });
  const removedCat = P.store.data.categories[0];
  P.store.remove('categories', removedCat.id);
  await wait(500);
  assert.equal(Q.store.data.handover.length, 30);
  const intact = (label) => {
    for (const [n, x] of [['P', P], ['Q', Q]]) {
      assert.equal(x.store.data.handover.length, 30, `${label} : notes de ${n}`);
      assert.deepEqual(x.store.data.settings.staff, ['Camille'], `${label} : équipe de ${n}`);
      assert.equal(x.store.data.templates.filter((t) => t.body === 'PERSONNALISÉ').length, 1, `${label} : modèle personnalisé de ${n}`);
      assert.ok(!x.store.data.categories.some((c) => c.name === removedCat.name), `${label} : une catégorie supprimée revient sur ${n}`);
    }
  };
  intact('avant panne');
  const wipeBackups = () => { for (const f of fs.readdirSync(path.join(P.dir, 'sauvegardes'))) fs.unlinkSync(path.join(P.dir, 'sauvegardes', f)); };
  // 1) Fichier vidé, aucune sauvegarde ; 2) fichier disparu ; 3) fichier vidé, vieille sauvegarde reprise.
  await off(P); wipeBackups(); fs.writeFileSync(path.join(P.dir, 'data.json'), '');
  P = real('P'); await P.cloud.start(); await wait(700); intact('fichier vide');
  await off(P); wipeBackups(); fs.unlinkSync(path.join(P.dir, 'data.json'));
  P = real('P'); await P.cloud.start(); await wait(700); intact('fichier disparu');
  await off(P); wipeBackups();
  const old = JSON.parse(fs.readFileSync(path.join(P.dir, 'data.json'), 'utf8'));
  old.handover = old.handover.slice(0, 5).map((x) => ({ ...x, text: 'ANCIEN', updatedAt: '2020-01-01' }));
  old.settings.staff = ['Vieux']; old.settings.hotelName = 'Repris';
  fs.writeFileSync(path.join(P.dir, 'sauvegardes', 'data-2026-01-01.json'), JSON.stringify(old));
  fs.writeFileSync(path.join(P.dir, 'data.json'), '{"mails":[');
  P = real('P');
  assert.equal(P.store.recovered, '2026-01-01', 'sauvegarde reprise');
  assert.equal(P.store.data.settings.hotelName, 'Repris');
  await P.cloud.start(); await wait(700); intact('vieille sauvegarde');
  assert.ok(![...P.store.data.handover, ...Q.store.data.handover].some((x) => x.text === 'ANCIEN'), 'une vieille version a remplacé la récente');
  // 4) Suppression voulue juste avant la fermeture : envoyée au redémarrage.
  P.store.remove('handover', 'n0'); P.cloud.live = false; await off(P);
  P = real('P'); await P.cloud.start(); await wait(500);
  assert.ok(![P, Q].some((x) => x.store.data.handover.some((n) => n.id === 'n0')), 'suppression voulue transmise');
  // 5) Démarrage sans internet : lecture seule, caisse utilisable, puis reprise toute seule.
  await off(P);
  let net = false;
  P = real('P', () => { const b = memoryBackend(sh); const s = b.signIn; b.signIn = async (...a) => { if (!net) throw new Error('network'); return s(...a); }; return b; });
  await P.cloud.start();
  assert.equal(P.cloud.writable, false);
  assert.throws(() => P.cloud.assertWritable('handover'), /Sans internet/);
  P.cloud.assertWritable('cashCounts'); P.cloud.assertWritable('reminders');
  P.store.upsert('cashCounts', { id: 'caisse1', total: 150 });
  assert.equal(P.store.data.handover.length, 29, 'notes consultables hors connexion');
  net = true; await wait(1200);
  assert.ok(P.cloud.writable, 'la synchronisation repart seule');
  assert.ok(Q.store.data.cashCounts.some((x) => x.id === 'caisse1'), 'caisse saisie hors connexion envoyée');
  // 6) Un PC resté sur l'ancienne version envoie des suppressions devinées : refusées en masse, acceptées à l'unité.
  const be = memoryBackend(sh);
  for (let i = 1; i < 30; i++) await be.write('rh/c/handover/n' + i, { x: 1 });
  await wait(2600);
  assert.equal(Q.store.data.handover.length, 29, 'suppressions en masse refusées');
  assert.ok(!Object.values(sh.data.rh.c.handover).some((v) => v.x && !v.v), 'notes remises dans Firebase');
  await be.write('rh/c/handover/n1', { x: 1 });
  await wait(2200);
  assert.equal(Q.store.data.handover.length, 28, 'suppression isolée acceptée');
  // 7) Une seule sauvegarde, sans les mails ; après une reprise, le suivi revient de Firebase sans être écrasé.
  const acc = { id: 'boite', user: 'hotel@exemple.fr' };
  const mailOf = (status) => ({ id: 'boite:1:7', accountId: 'boite', uid: 7, date: new Date().toISOString(), subject: 'Devis', status, assignee: '', note: '' });
  P.store.data.settings.accounts = [acc];
  P.store.data.mails.push({ ...mailOf('done'), assignee: 'Camille' });
  P.store.save(); await wait(400);
  const bdir = path.join(P.dir, 'sauvegardes');
  await off(P); wipeBackups();
  for (const d of ['2026-01-01', '2026-01-02']) fs.writeFileSync(path.join(bdir, `data-${d}.json`), '{}');
  P = real('P');
  assert.equal(fs.readdirSync(bdir).length, 1, 'une seule sauvegarde');
  const saved = JSON.parse(fs.readFileSync(path.join(bdir, fs.readdirSync(bdir)[0]), 'utf8'));
  assert.equal(saved.mails.length, 0, 'mails absents de la sauvegarde');
  assert.equal(P.store.data.mails.length, 1, 'mails toujours dans l’application');
  assert.equal(saved.settings.accounts.length, 1);
  await off(P); fs.writeFileSync(path.join(P.dir, 'data.json'), '{"mails":[');
  P = real('P');
  assert.ok(P.store.recovered && P.store.data.mails.length === 0, 'sauvegarde reprise');
  await P.cloud.start(); await wait(300);
  P.store.data.mails.push(mailOf('todo')); P.store.save(); await wait(300); // relevé de nouveau, suivi pas encore appliqué
  P.cloud.applyPending(); await wait(300);
  assert.equal(P.store.data.mails[0].status, 'done', 'suivi repris de Firebase');
  assert.equal(P.store.data.mails[0].assignee, 'Camille');
  assert.ok(Object.values(sh.data.rh.c.mailstate).every((v) => JSON.parse(v.d).status === 'done'), 'suivi intact dans Firebase');
  console.error = err;
  console.log('Synchronisation : tous les tests sont passés (échanges et pannes).');
  process.exit(0);
})().catch((e) => { console.error('ÉCHEC :', e.message); process.exit(1); });
