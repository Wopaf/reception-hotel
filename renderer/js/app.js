/* Démarrage de l'application. */
(function () {
  const { esc } = App;

  App.nav = [
    { group: 'Accueil', items: ['dashboard'] },
    { group: 'Communication', items: ['mails', 'categories', 'handover', 'templates'] },
    { group: 'Organisation', items: ['tasks', 'checklists'] },
    { group: 'Registres', items: ['lostFound', 'luggage', 'maintenance'] },
    { group: 'Infos et outils', items: ['contacts', 'faq', 'cash', 'tools'] },
    { group: 'Réglages', items: ['settings'] },
  ];

  App.renderWho = () => {
    const sel = App.$('#current-user');
    const staff = App.settings.staff || [];
    const me = App.me();
    const names = me && !staff.includes(me) ? [...staff, me] : staff;
    sel.innerHTML = `<option value="">— choisir —</option>${names.map((n) => `<option ${n === me ? 'selected' : ''}>${esc(n)}</option>`).join('')}`;
  };

  App.syncNow = async () => {
    App.manualSync = true;
    try {
      await App.call('mail:sync');
    } catch (err) {
      App.toast(err.message, 'error');
    }
  };

  function setSyncing(running) {
    const btn = App.$('#sync-btn');
    btn.disabled = running;
    App.$('#sync-label').textContent = running ? 'Relève en cours…' : 'Relever les mails';
  }

  function tickClock() {
    const d = new Date();
    App.$('#clock').textContent = d.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' }) + '  ' +
      d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  // Bandeau d'alerte quand un rappel arrive à échéance.
  const dueQueue = [];
  function showDueBanner() {
    const box = App.$('#banner');
    const t = dueQueue[0];
    if (!t) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="banner">${App.icon('alarm-clock')} <strong>Rappel${t.room ? ' — ch. ' + esc(t.room) : ''} : ${esc(t.title)}</strong>
      ${dueQueue.length > 1 ? `<span class="small muted">+${dueQueue.length - 1} autre(s)</span>` : ''}
      <button class="btn btn-sm btn-primary" data-b="done">${App.icon('check')} Fait</button>
      <button class="btn btn-sm" data-b="snooze">Dans 10 min</button>
      <button class="btn btn-sm" data-b="ok">OK</button></div>`;
    box.querySelector('[data-b=done]').onclick = async () => { await App.toggleTask(t); next(); };
    box.querySelector('[data-b=snooze]').onclick = async () => {
      await App.db.upsert('tasks', { id: t.id, due: App.datetimeValue(new Date(Date.now() + 600000)), notified: false });
      next();
    };
    box.querySelector('[data-b=ok]').onclick = next;
    function next() { dueQueue.shift(); showDueBanner(); App.refreshIf('tasks', 'dashboard'); App.updateTaskBadge(); }
  }

  window.api.on((event, payload) => {
    switch (event) {
      case 'sync:status':
        setSyncing(payload.running);
        if (!payload.running) {
          if (payload.added) App.toast(`${payload.added} nouveau(x) mail(s)`, 'ok');
          const errKey = (payload.errors || []).join('|');
          if (errKey && (errKey !== App.lastSyncErrors || App.manualSync)) App.toast('Relève des mails : ' + payload.errors.join(' — '), 'error');
          App.lastSyncErrors = errKey;
          App.manualSync = false;
          App.refreshIf('settings');
        }
        break;
      case 'mails:changed':
        App.loadMails().then(() => App.refreshIf('mails', 'dashboard'));
        break;
      case 'task:due':
        dueQueue.push(payload);
        App.beep();
        showDueBanner();
        App.updateTaskBadge();
        break;
      case 'tasks:changed':
        App.refreshIf('tasks', 'dashboard');
        break;
      case 'update:state':
        App.applyUpdateState(payload);
        break;
      case 'oauth:done':
        if (App.onOauthDone) App.onOauthDone(payload);
        else App.refreshIf('settings');
        break;
      default:
    }
  });

  async function updateAllBadges() {
    await App.loadMails();
    await App.updateTaskBadge();
    await App.updateHandoverBadge();
    for (const fn of App.registerBadges || []) await fn();
  }

  async function init() {
    await App.loadSettings();
    App.hydrateIcons();
    App.$('#hotel-name').textContent = App.settings.hotelName || 'Réception';
    App.renderNav();
    App.renderWho();
    App.$('#current-user').addEventListener('change', async (e) => {
      await App.saveSettings({ currentUser: e.target.value });
      App.updateHandoverBadge();
      App.refresh();
    });
    App.$('#sync-btn').addEventListener('click', App.syncNow);
    setSyncing(await App.call('mail:syncing'));
    tickClock();
    setInterval(tickClock, 5000);
    setInterval(() => { App.updateTaskBadge(); }, 60000);
    await App.go('dashboard');
    await updateAllBadges();
    await App.initUpdates();
  }

  const selftest = App.selftest;
  App.selftest = async () => {
    App.selftesting = true;
    await ready;
    return selftest();
  };
  const ready = init().catch((err) => {
    App.$('#view').innerHTML = `<div class="card"><h2>Erreur au démarrage</h2><pre>${esc(err.stack || err.message)}</pre></div>`;
    throw err;
  });
})();
