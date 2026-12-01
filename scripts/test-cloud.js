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
    store, secrets, dir, emit: (e, p) => events.push([e, p]), bannerPath: () => path.join(dir, 'banniere.png'),
    backendFactory: () => memoryBackend(shared),
  });
  store.cloud = cloud;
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
  B.store.data.settings.accounts = [{ id: 'acc1', label: 'Ancien nom', user: 'r@h.fr', passwordEnc: 'secretB' }];
  await B.cloud.connect({ config: { apiKey: 'k', databaseURL: 'https://x' }, email: 'h@h.fr', password: 'secret' });
  await wait(100);
  assert.equal(B.store.data.settings.hotelName, 'Hôtel Test', 'réglage partagé reçu');
  assert.deepEqual(B.store.data.settings.staffColors, { 'Camille B.': '#123456' }, 'clé avec un point conservée');
  assert.equal(B.store.data.settings.currentUser, 'B', 'l’utilisateur en cours reste propre au PC');
  assert.equal(B.store.data.settings.shortcuts, undefined, 'les raccourcis du menu restent propres au PC');
  assert.equal(B.store.data.settings.accounts[0].label, 'Réception', 'boîte mail partagée');
  assert.equal(B.store.data.settings.accounts[0].passwordEnc, 'secretB', 'le mot de passe reste propre au PC');
  assert.ok(B.store.data.handover.find((x) => x.id === 'h1'), 'note de A reçue par B');
  assert.deepEqual(B.store.data.checklistRuns[0].checked, { 0: { by: 'A' }, 2: { by: 'A' } }, 'objet à clés numériques intact');
  assert.equal(B.store.data.reminders[0].firedKey, undefined, 'l’état « a sonné » reste propre au PC');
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
  assert.ok(B.cloud.state.pending['acc1:1:11'], 'suivi mis en attente');
  B.store.data.mails.push({ id: 'acc1:1:11', status: 'todo', date: '2026-12-01' });
  assert.equal(B.cloud.applyPending(), 1);
  assert.equal(B.store.data.mails[0].assignee, 'Camille', 'suivi appliqué au mail relevé ensuite');
  // Modification en direct sur B → reçue par A ; suppression sur A → supprimée sur B.
  B.store.data.mails[0].status = 'done';
  B.store.save();
  A.store.data.handover = A.store.data.handover.filter((x) => x.id !== 'h1');
  A.store.save();
  await wait(150);
  assert.equal(A.store.data.mails.find((m) => m.id === 'acc1:1:11').status, 'done', 'statut du mail reçu en direct');
  assert.ok(!B.store.data.handover.find((x) => x.id === 'h1'), 'suppression reçue');
  // Pas de renvoi inutile : rien n'a changé → rien à envoyer.
  assert.equal(A.cloud.syncOut(), 0, 'aucun envoi quand rien ne change');
  assert.equal(B.cloud.syncOut(), 0, 'aucun envoi quand rien ne change (B)');
  // Redémarrage de B : ne télécharge que ce qui a changé depuis.
  B.cloud.flushState();
  await B.cloud.stop();
  const B2 = new Cloud({ store: B.store, secrets, dir: B.dir, emit: () => {}, bannerPath: () => path.join(B.dir, 'banniere.png'), backendFactory: () => memoryBackend(shared) });
  B.store.cloud = B2;
  let reads = 0;
  const realRead = memoryBackend(shared).read;
  B2.backendFactory = () => { const be = memoryBackend(shared); const r = be.read; be.read = async (...a) => { const out = await r(...a); reads += out.length; return out; }; return be; };
  await B2.start();
  assert.equal(reads, 0, `rien à retélécharger au redémarrage (${reads} élément(s))`);
  assert.equal(B2.syncOut(), 0, 'rien à renvoyer au redémarrage');
  console.log('Synchronisation : tous les tests sont passés.');
  process.exit(0);
})().catch((e) => { console.error('ÉCHEC :', e.message); process.exit(1); });
