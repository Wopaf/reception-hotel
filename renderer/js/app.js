/* Démarrage de l'application. */
(function () {
  const { esc } = App;

  App.nav = [
    { group: 'Accueil', items: ['dashboard'] },
    { group: 'Communication', items: ['mails', 'clients'] },
    { group: 'Organisation', items: ['handover', 'reminders', 'checklists', 'cash', 'lostFound', 'maintenance'] },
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
      <button type="button" class="who-opt muted-opt" data-manage>${App.icon('users')}<span class="grow">Gérer l’équipe…</span></button>
      ${me && (App.settings.pinNames || []).includes(me) ? `<button type="button" class="who-opt muted-opt" data-lock>${App.icon('lock')}<span class="grow">Verrouiller</span></button>` : ''}
      ${me ? `<button type="button" class="who-opt muted-opt who-logout" data-logout>${App.icon('log-out')}<span class="grow">Se déconnecter</span></button>` : ''}`;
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
  // Les boutons du menu (pages et raccourcis) ne bougent pas en hauteur quand le menu s'ouvre.
  App.extraSelftests.push(['menu stable à l’ouverture', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const side = App.$('.sidebar');
    const backup = App.settings.shortcuts || [];
    await App.saveSettings({ shortcuts: [{ id: 'm1', name: 'Menu', icon: 'folder', type: 'menu' }, { id: 's1', name: 'Booking', icon: 'link', target: 'www.booking.com' }] });
    App.settings.shortcuts = (await App.call('settings:get')).shortcuts;
    App.renderNav();
    const tops = () => App.$$('#nav .nav-item, #nav .nav-group').map((e) => Math.round(e.getBoundingClientRect().top)).join(',');
    const closed = tops();
    side.classList.add('open');
    await wait(500);
    const opened = tops();
    side.classList.remove('open');
    await App.saveSettings({ shortcuts: backup });
    App.settings.shortcuts = (await App.call('settings:get')).shortcuts;
    App.renderNav();
    if (closed !== opened) throw new Error(`des boutons du menu bougent à l’ouverture (${closed} → ${opened})`);
  }]);
  App.extraSelftests.push(['menu replié après un clic', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const side = App.$('.sidebar');
    side.dispatchEvent(new MouseEvent('mouseenter'));
    await wait(450);
    if (!side.classList.contains('open')) throw new Error('le menu ne s’ouvre pas au survol');
    App.$('.nav-item[data-view="mails"]').click();
    await wait(100);
    if (side.classList.contains('open')) throw new Error('le menu ne se replie pas après un clic');
    side.dispatchEvent(new MouseEvent('mousemove'));
    await wait(100);
    if (side.classList.contains('open')) throw new Error('le menu se rouvre tout de suite après le clic');
    await wait(1000);
    side.dispatchEvent(new MouseEvent('mousemove'));
    await wait(100);
    if (!side.classList.contains('open')) throw new Error('le menu ne se rouvre pas après le délai');
    side.dispatchEvent(new MouseEvent('mouseleave'));
    await wait(400);
    await App.go('dashboard');
  }]);
  App.extraSelftests.push(['menu compact (réglage)', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.openSettings('general');
    const cb = App.$('#view [data-compact-menu]');
    if (!cb || !cb.checked) throw new Error('l’option « Menu compact » est absente ou pas activée par défaut');
    cb.checked = false; cb.dispatchEvent(new Event('change'));
    await wait(400);
    const side = App.$('.sidebar');
    if (side.getBoundingClientRect().width < 200) throw new Error('menu compact désactivé : le menu ne reste pas ouvert');
    if (App.$('.main').getBoundingClientRect().left < 200) throw new Error('menu toujours ouvert : il recouvre le contenu');
    side.dispatchEvent(new MouseEvent('mouseleave'));
    await wait(300);
    if (side.getBoundingClientRect().width < 200) throw new Error('le menu se replie alors que le mode compact est désactivé');
    console.log('SHOT menu-pinned');
    await wait(300);
    cb.checked = true; cb.dispatchEvent(new Event('change'));
    await wait(400);
    if (side.getBoundingClientRect().width > 80) throw new Error('menu compact réactivé : le menu ne se replie pas');
  }]);
  App.extraSelftests.push(['menu « À la réception »', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('dashboard');
    App.$('#who-card').click();
    await wait(150);
    if (App.$('#who-menu').hidden) throw new Error('le menu ne s’ouvre pas');
    console.log('SHOT who-menu');
    await wait(400);
    const other = App.$$('#who-menu [data-who]').find((b) => b.dataset.who && b.dataset.who !== App.me());
    if (other) {
      const who = other.dataset.who;
      App.$('#who-card').click(); // referme le menu
      await App.go('mails');
      App.$('#tool-bar [data-tool="calc"]')?.click();
      App.$('#who-card').click();
      await wait(150);
      App.$$('#who-menu [data-who]').find((b) => b.dataset.who === who).click();
      await wait(250);
      if (App.$('#who-name').textContent !== who) throw new Error('le choix n’est pas appliqué');
      if (App.current !== 'dashboard') throw new Error('le tableau de bord n’est pas affiché après le changement d’utilisateur');
      if (App.$('.fwin')) throw new Error('les outils restent ouverts après le changement d’utilisateur');
    }
    if (!App.$('#who-menu').hidden) throw new Error('le menu ne se referme pas');
  }]);

  // ---------- Écran d'accueil : choix de l'utilisateur ----------
  // Fond sombre à la couleur du thème ; s'il n'y a encore personne dans l'équipe, on propose de créer un profil.
  App.showLogin = () => new Promise((resolve) => {
    App.$('#login')?.remove();
    const staff = App.settings.staff || [];
    const last = App.settings.lastUser || App.me();
    const hotel = App.settings.hotelName || 'Réception Hôtel';
    const el = document.createElement('div');
    el.id = 'login';
    el.className = 'login';
    const createForm = (first) => `
      <form class="login-create" data-login-create>
        <label class="login-label">${first ? 'Bienvenue ! Créez votre profil pour commencer.' : 'Nouvel utilisateur'}</label>
        <div class="login-create-row">
          <input type="text" data-login-name maxlength="40" placeholder="Votre prénom" autocomplete="off" required>
          <button type="submit" class="btn btn-primary">${App.icon('arrow-right')} ${first ? 'Commencer' : 'Créer'}</button>
        </div>
        ${first ? '' : '<button type="button" class="login-link" data-login-back>Retour</button>'}
      </form>`;
    const draw = (creating) => {
      el.innerHTML = `
        <div class="login-box">
          <img class="login-logo" src="../assets/logo_blanc_trans.png" alt="">
          <div class="login-hotel">${esc(hotel)}</div>
          <h1 class="login-title">${staff.length ? 'Qui est à la réception ?' : 'Bienvenue'}</h1>
          ${staff.length && !creating ? `
            <div class="login-users">${staff.map((n) => `
              <button type="button" class="login-user ${n === last ? 'last' : ''}" data-login-user="${esc(n)}">
                <span class="login-avatar" style="${App.staffAvatarStyle(n)}">${esc(initialsOf(n))}</span>
                <span class="login-name">${esc(n)}</span>
              </button>`).join('')}
            </div>` : createForm(!staff.length)}
          <div class="login-clock" data-login-clock></div>
        </div>
        <div class="login-version" data-login-version></div>`;
      App.call('app:version').then((v) => { const n = el.querySelector('[data-login-version]'); if (n && v) n.textContent = `Version ${v}`; }).catch(() => {});
      const t = new Date();
      el.querySelector('[data-login-clock]').textContent = t.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) + ' · ' + t.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      setTimeout(() => el.querySelector('[data-login-name]')?.focus(), 50); // pas de focus automatique sur une carte : toutes identiques
    };
    const enter = async (name) => {
      if (!(await App.authUser(name))) return; // code PIN, puis consignes à lire la première fois
      await App.saveSettings({ currentUser: name, lastUser: name });
      // (l'écran a pu être redessiné entre-temps par une modification de l'équipe venue d'un autre PC)
      App.$$('#login').forEach((x) => { x.classList.add('leaving'); setTimeout(() => x.remove(), 260); });
      App.renderWho();
      App.renderToolbar?.();
      App.updateHandoverBadge();
      App.userChanged?.();
      await App.go('dashboard');
      App.toast(`Bonjour ${name}`, 'ok');
      setTimeout(() => App.showShiftSummary?.(), 400);
      resolve(name);
    };
    el.addEventListener('click', (e) => {
      const u = e.target.closest('[data-login-user]');
      if (u) return enter(u.dataset.loginUser);
      if (e.target.closest('[data-login-new]')) return draw(true);
      if (e.target.closest('[data-login-back]')) return draw(false);
    });
    el.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = el.querySelector('[data-login-name]').value.trim().replace(/\s+/g, ' ');
      if (!name) return;
      const list = App.settings.staff || [];
      if (!list.some((n) => n.toLowerCase() === name.toLowerCase())) await App.saveSettings({ staff: [...list, name] });
      enter(list.find((n) => n.toLowerCase() === name.toLowerCase()) || name);
    });
    draw(false);
    document.body.appendChild(el);
  });
  // Déconnexion : les outils ouverts (notes…) se ferment, retour à l'écran de choix.
  App.logout = async () => {
    App.closeViewer();
    App.call('preview:close').catch(() => {}); // pièces jointes affichées
    App.closeAllTools?.();
    await App.saveSettings({ currentUser: '' });
    App.renderWho();
    App.userChanged?.();
    return App.showLogin();
  };
  App.extraSelftests.push(['écran de connexion', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const before = App.me();
    const backupStaff = App.settings.staff;
    App.$('#who-card').click();
    await wait(150);
    if (!App.$('#who-menu [data-logout]')) throw new Error('pas de bouton « Se déconnecter » dans le menu utilisateur');
    App.$('#who-menu [data-logout]').click();
    await wait(300);
    const lg = App.$('#login');
    if (!lg || !lg.querySelector('[data-login-user]')) throw new Error('l’écran de choix de l’utilisateur ne s’affiche pas');
    if (App.me()) throw new Error('la déconnexion ne retire pas l’utilisateur');
    console.log('SHOT login');
    await wait(400);
    // Équipe vide : on propose de créer un profil.
    await App.saveSettings({ staff: [] });
    App.showLogin();
    await wait(200);
    const form = App.$('#login [data-login-create]');
    if (!form) throw new Error('sans utilisateur, la création de profil n’est pas proposée');
    console.log('SHOT login-empty');
    await wait(300);
    App.$('#login [data-login-name]').value = 'Testeur';
    form.requestSubmit();
    await wait(500);
    if (App.me() !== 'Testeur' || !(App.settings.staff || []).includes('Testeur')) throw new Error('le profil créé n’est pas enregistré');
    await App.saveSettings({ staff: backupStaff, currentUser: before });
    App.renderWho();
    await wait(300);
    App.$$('#login').forEach((x) => x.remove());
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
      if (name === App.me()) return;
      if (name && !(await App.authUser(name))) return;
      // Changement d'utilisateur : les outils ouverts (notes…) se ferment et on repart du tableau de bord, en une fois.
      App.closeAllTools?.();
      await App.saveSettings({ currentUser: name });
      App.renderWho();
      App.renderToolbar?.();
      App.updateHandoverBadge();
      App.userChanged?.();
      await App.go('dashboard');
      if (name) App.toast(`Bonjour ${name}`, 'ok');
      // Prise de poste : résumé des notes de passation pas encore lues.
      if (name) setTimeout(() => App.showShiftSummary?.(), 300);
    };

    card.addEventListener('click', () => (menu.hidden ? open(false) : close()));
    card.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); open(true); } });
    menu.addEventListener('click', (e) => {
      if (e.target.closest('[data-manage]')) { close(); return App.openSettings('team'); }
      if (e.target.closest('[data-lock]')) { close(); return App.lock(); }
      if (e.target.closest('[data-logout]')) { close(); return App.logout(); }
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
    // Mode compact (réglage, activé par défaut) : icônes seules, le menu s'ouvre au survol. Sinon il reste toujours ouvert.
    const compact = () => App.settings.compactMenu !== false;
    App.applyMenuMode = () => {
      document.body.classList.toggle('menu-pinned', !compact());
      side.classList.toggle('open', !compact() || side.matches(':hover'));
    };
    // Clic sur une page du menu : il se replie aussitôt et ne se rouvre pas tout de suite, même si la souris est encore dessus.
    // Il se rouvre en ressortant puis en revenant, ou en bougeant la souris dessus après un petit délai.
    let pausedAt = 0;
    const REOPEN_DELAY = 900;
    side.addEventListener('click', (e) => {
      if (!compact() || !e.target.closest('.nav-item, #foot-settings') || e.target.closest('[data-sc-menu]')) return;
      clearTimeout(timer);
      pausedAt = Date.now();
      side.classList.remove('open');
    });
    side.addEventListener('mousemove', () => {
      if (!compact() || !pausedAt || side.classList.contains('open')) return;
      if (Date.now() - pausedAt < REOPEN_DELAY) return;
      pausedAt = 0;
      side.classList.add('open');
    });
    side.addEventListener('mouseenter', () => { if (!compact() || pausedAt) return; clearTimeout(timer); timer = setTimeout(() => side.classList.add('open'), 70); });
    side.addEventListener('mouseleave', () => {
      pausedAt = 0;
      if (!compact()) return;
      clearTimeout(timer);
      timer = setTimeout(() => { if (!whoOpen() && !App.scMenuOpen) side.classList.remove('open'); }, 120);
    });
    // Le menu « À la réception » refermé alors que la souris est déjà partie : le menu se replie.
    App.collapseSidebar = () => { if (compact() && !side.matches(':hover')) side.classList.remove('open'); };
    App.applyMenuMode();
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
      + `<span>${d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })}</span>`; // ex. « Dim. 29 nov. »
  }

  // Bandeau d'alerte quand un rappel arrive à échéance.
  window.api.on((event, payload) => {
    switch (event) {
      case 'reminder:due':
        App.showReminderAlert?.(payload);
        break;
      case 'reminders:changed':
        for (const fn of App.registerBadges || []) fn();
        App.refreshIf('reminders');
        break;
      case 'cloud:changed':
        onCloudChanged(payload?.cols || []);
        break;
      case 'cloud:status':
        App.setCloudWritable(payload?.writable !== false);
        if (App.current === 'settings' && App.$('#view [data-cloud-card]')) App.refreshIf('settings');
        break;
      case 'app:lock':
        App.lock();
        break;
      case 'sound:play':
        App.beep();
        break;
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
      case 'settings:changed':
        // Liste des expéditeurs indésirables modifiée (ex. un mail classé en spam) : la page Paramètres se met à jour.
        App.loadSettings().then(() => App.refreshIf('settings'));
        break;
      case 'mails:changed':
        App.loadMails().then(() => App.refreshIf('mails', 'dashboard'));
        break;
      case 'clients:changed':
        App.refreshIf('clients');
        break;
      case 'net:status':
        App.setOnline(payload);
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

  // Données modifiées sur un autre PC : on recharge ce qui est concerné, sans déranger quelqu'un qui est en train d'écrire.
  const VIEW_COLS = {
    dashboard: ['handover', 'lostFound', 'clients', 'faq', 'contacts', 'mailstate', 'settings', 'reminders'], mails: ['mailstate', 'categories', 'settings'],
    clients: ['clients'], handover: ['handover'], reminders: ['reminders'], checklists: ['checklists', 'checklistRuns'], cash: ['cashCounts', 'settings'],
    lostFound: ['lostFound'], maintenance: ['maintenance'], contacts: ['contacts'], templates: ['templates'], settings: ['settings', 'banner', 'categories'], categories: ['categories'],
  };
  let cloudPending = false;
  async function onCloudChanged(cols) {
    if (cols.includes('settings')) {
      await App.loadSettings();
      App.renderNav(); App.renderWho(); App.renderToolbar?.();
      if (App.$('#login')) App.showLogin(); // nouveaux membres de l'équipe sur l'écran d'accueil
    }
    if (cols.includes('categories')) App.categories = await App.db.list('categories');
    for (const fn of App.registerBadges || []) fn();
    App.updateHandoverBadge?.();
    if (!(VIEW_COLS[App.current] || []).some((c) => cols.includes(c))) return;
    const typing = document.activeElement?.closest?.('#view input, #view textarea, #view select, #view [contenteditable="true"]');
    if (typing || App.$('.modal-backdrop')) { cloudPending = true; return; }
    App.refresh();
  }
  // Rafraîchissement mis de côté : fait dès que la personne a fini d'écrire.
  document.addEventListener('focusout', () => setTimeout(() => {
    if (!cloudPending || App.$('.modal-backdrop') || document.activeElement?.closest?.('#view input, #view textarea')) return;
    cloudPending = false;
    App.refresh();
  }, 300));

  async function updateAllBadges() {
    await App.loadMails();
    await App.updateHandoverBadge();
    for (const fn of App.registerBadges || []) await fn();
  }

  // Fond uni du démarrage (index.html) : évite de voir l'application avant l'écran de connexion.
  const uncover = () => App.$('#boot-cover')?.remove();

  async function init() {
    await App.loadSettings();
    App.hydrateIcons();
    App.renderNav();
    App.renderToolbar(); // outils (calculatrice, calendrier) en bas du menu
    App.setCloudWritable(await App.call('cloud:writable').catch(() => true));
    App.call('net:status').then(App.setOnline).catch(() => {}); // connexion internet au démarrage
    App.renderWho();
    initWho();
    initSidebar();
    document.addEventListener('click', (e) => { if (e.target.closest('[data-sync]')) App.syncNow(); });
    setSyncing(await App.call('mail:syncing'));
    tickClock();
    setInterval(tickClock, 5000);
    App.$('#foot-settings')?.addEventListener('click', () => App.go('settings'));
    await App.go('dashboard');
    if (!window.SELFTEST_MODE && !(await App.call('app:selftest').catch(() => false))) {
      const cs = await App.call('cloud:status').catch(() => ({ configured: true }));
      if (!cs.configured && !cs.skipped) await App.showCloudSetup();
      App.showLogin();
      setTimeout(uncover, 400); // une fois l'écran de connexion complètement apparu
    } else uncover();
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
    uncover(); // sinon le message d'erreur resterait caché
    App.$('#view').innerHTML = `<div class="card"><h2>Erreur au démarrage</h2><pre>${esc(err.stack || err.message)}</pre></div>`;
    throw err;
  });
})();
