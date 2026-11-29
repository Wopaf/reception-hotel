/* Démarrage de l'application. */
(function () {
  const { esc } = App;

  App.nav = [
    { group: 'Accueil', items: ['dashboard'] },
    { group: 'Communication', items: ['mails', 'clients'] },
    { group: 'Organisation', items: ['handover', 'tasks', 'checklists'] },
    { group: 'Registres', items: ['lostFound', 'luggage', 'maintenance'] },
    { group: 'Infos et outils', items: ['contacts', 'faq', 'cash', 'tools'] },
    { group: 'Réglages', items: ['settings'] },
  ];

  // ---------- « À la réception » : carte + menu déroulant personnalisé ----------
  const initialsOf = (name) => String(name || '').split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

  App.renderWho = () => {
    App.applyTheme();
    const staff = App.settings.staff || [];
    const me = App.me();
    const names = me && !staff.includes(me) ? [...staff, me] : staff;
    const av = App.$('#who-avatar');
    av.innerHTML = me ? esc(initialsOf(me)) : App.icon('user');
    av.style.cssText = me ? App.staffAvatarStyle(me) : '';
    App.$('#who-name').textContent = me || 'Choisir…';
    App.$('#who-card').classList.toggle('empty', !me);
    App.$('#who-menu').innerHTML = `
      <div class="who-menu-title">Qui est à la réception ?</div>
      ${names.length ? names.map((n) => `
        <button type="button" class="who-opt ${n === me ? 'on' : ''}" role="option" aria-selected="${n === me}" data-who="${esc(n)}">
          <span class="who-avatar sm" style="${App.staffAvatarStyle(n)}">${esc(initialsOf(n))}</span><span class="grow">${esc(n)}</span>${n === me ? App.icon('check') : ''}
        </button>`).join('') : '<div class="who-menu-empty">Aucun membre dans l’équipe pour l’instant.</div>'}
      <div class="who-sep"></div>
      ${me ? `<button type="button" class="who-opt muted-opt" data-who="">${App.icon('x')}<span class="grow">Personne</span></button>` : ''}
      <button type="button" class="who-opt muted-opt" data-manage>${App.icon('users')}<span class="grow">Gérer l’équipe…</span></button>`;
  };

  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['menu compact', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const side = App.$('.sidebar');
    if (side.getBoundingClientRect().width > 80) throw new Error('le menu n’est pas replié');
    console.log('SHOT sidebar-compact');
    await wait(400);
    side.dispatchEvent(new MouseEvent('mouseenter'));
    const tops = App.$$('.nav-item').map((b) => Math.round(b.getBoundingClientRect().top));
    await wait(450);
    if (App.$$('.nav-item').some((b, i) => Math.round(b.getBoundingClientRect().top) !== tops[i])) throw new Error('les boutons du menu bougent en hauteur quand il s’ouvre');
    if (side.getBoundingClientRect().width < 200) throw new Error('le menu ne s’élargit pas au survol');
    if (App.$('.main').getBoundingClientRect().left > 80) throw new Error('le contenu se décale quand le menu s’élargit');
    console.log('SHOT sidebar-open');
    await wait(400);
    side.dispatchEvent(new MouseEvent('mouseleave'));
    await wait(500);
    if (side.getBoundingClientRect().width > 80) throw new Error('le menu ne se replie pas');
  }]);
  App.extraSelftests.push(['menu « À la réception »', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('tasks');
    App.$('#who-card').click();
    await wait(150);
    if (App.$('#who-menu').hidden) throw new Error('le menu ne s’ouvre pas');
    console.log('SHOT who-menu');
    await wait(400);
    const other = App.$$('#who-menu [data-who]').find((b) => b.dataset.who && b.dataset.who !== App.me());
    if (other) {
      other.click();
      await wait(200);
      if (App.$('#who-name').textContent !== other.dataset.who) throw new Error('le choix n’est pas appliqué');
    }
    if (!App.$('#who-menu').hidden) throw new Error('le menu ne se referme pas');
  }]);

  function initWho() {
    const card = App.$('#who-card');
    const menu = App.$('#who-menu');
    const opts = () => App.$$('.who-opt', menu);
    const open = (focusCurrent) => {
      menu.hidden = false;
      card.setAttribute('aria-expanded', 'true');
      if (focusCurrent) (menu.querySelector('.who-opt.on') || opts()[0])?.focus();
    };
    const close = () => { menu.hidden = true; card.setAttribute('aria-expanded', 'false'); App.collapseSidebar?.(); };
    const choose = async (name) => {
      close();
      await App.saveSettings({ currentUser: name });
      App.renderWho();
      App.updateHandoverBadge();
      App.refresh();
      if (name) App.toast(`Bonjour ${name}`, 'ok');
    };

    card.addEventListener('click', () => (menu.hidden ? open(false) : close()));
    card.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); open(true); } });
    menu.addEventListener('click', (e) => {
      if (e.target.closest('[data-manage]')) { close(); return App.openSettings('team'); }
      const opt = e.target.closest('[data-who]');
      if (opt) choose(opt.dataset.who);
    });
    // Clavier : flèches pour naviguer, Échap pour fermer.
    menu.addEventListener('keydown', (e) => {
      const list = opts();
      const i = list.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
      if (e.key === 'Escape') { close(); card.focus(); }
    });
    document.addEventListener('mousedown', (e) => { if (!e.target.closest('.who-wrap')) close(); });
  }

  // ---------- Menu de gauche compact : il s'élargit au survol de la souris ----------
  function initSidebar() {
    const side = App.$('.sidebar');
    let timer;
    const whoOpen = () => !App.$('#who-menu').hidden;
    side.addEventListener('mouseenter', () => { clearTimeout(timer); timer = setTimeout(() => side.classList.add('open'), 70); });
    side.addEventListener('mouseleave', () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (!whoOpen()) side.classList.remove('open'); }, 120);
    });
    // Le menu « À la réception » refermé alors que la souris est déjà partie : le menu se replie.
    App.collapseSidebar = () => { if (!side.matches(':hover')) side.classList.remove('open'); };
  }

  App.syncNow = async () => {
    App.manualSync = true;
    try {
      await App.call('mail:sync');
    } catch (err) {
      App.toast(err.message, 'error');
    }
  };

  // Tous les boutons « relever / actualiser les mails » portent data-sync : ils tournent pendant la relève.
  function setSyncing(running) {
    App.syncing = running;
    App.$$('[data-sync]').forEach((b) => { b.disabled = running; b.classList.toggle('busy', running); });
  }
  App.applySyncState = () => setSyncing(!!App.syncing);

  function tickClock() {
    const d = new Date();
    App.$('#clock').innerHTML = `<b>${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</b>`
      + `<span>${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</span>`;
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
      case 'clients:changed':
        App.refreshIf('clients');
        break;
      case 'tasks:changed':
        App.refreshIf('tasks', 'dashboard');
        break;
      case 'ctx:menu':
        App.showContextMenu(payload);
        break;
      case 'ui:zoom':
        // Met à jour le réglage affiché (aussi quand on utilise Ctrl + / Ctrl −).
        if (App.settings) App.settings.uiZoom = payload;
        App.$$('#view [data-z]').forEach((b) => b.classList.toggle('on', Math.abs(Number(b.dataset.z) - payload) < 0.01));
        App.$$('#view [data-zoom-pct]').forEach((x) => { x.textContent = Math.round(payload * 100) + ' %'; });
        break;
      case 'update:state':
        App.applyUpdateState(payload);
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
    App.renderNav();
    App.renderWho();
    initWho();
    initSidebar();
    document.addEventListener('click', (e) => { if (e.target.closest('[data-sync]')) App.syncNow(); });
    setSyncing(await App.call('mail:syncing'));
    tickClock();
    setInterval(tickClock, 5000);
    setInterval(() => { App.updateTaskBadge(); }, 60000);
    await App.go('dashboard');
    await updateAllBadges();
    await App.initUpdates();
  }

  const selftest = App.selftest;
  App.selftest = async (only) => {
    App.selftesting = true;
    await ready;
    return selftest(only);
  };
  const ready = init().catch((err) => {
    App.$('#view').innerHTML = `<div class="card"><h2>Erreur au démarrage</h2><pre>${esc(err.stack || err.message)}</pre></div>`;
    throw err;
  });
})();
