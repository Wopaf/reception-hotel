/* Mises à jour : pastille de notification, fenêtre « Nouveautés », installation. */
(function () {
  const { esc } = App;
  App.update = { status: 'idle' };
  let installedNotes = ''; // notes de la version installée (Paramètres → Mises à jour)
  let liveModal = null; // fonction de rafraîchissement de la fenêtre ouverte

  // Ne garde que la mise en forme simple des notes de version (titres, listes, gras…).
  const ALLOWED = new Set(['H1', 'H2', 'H3', 'H4', 'P', 'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'CODE', 'PRE', 'BR', 'HR', 'A', 'BLOCKQUOTE']);
  const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'IMG', 'SVG', 'VIDEO', 'AUDIO', 'FORM', 'INPUT', 'BUTTON', 'LINK', 'META']);
  App.sanitizeHtml = (html) => {
    const doc = new DOMParser().parseFromString(`<div>${html || ''}</div>`, 'text/html');
    const walk = (node) => {
      for (const el of Array.from(node.children)) {
        if (DROP.has(el.tagName)) { el.remove(); continue; }
        walk(el);
        if (!ALLOWED.has(el.tagName)) { el.replaceWith(...el.childNodes); continue; }
        const href = el.tagName === 'A' ? el.getAttribute('href') : null;
        for (const a of Array.from(el.attributes)) el.removeAttribute(a.name);
        if (href && /^https:\/\//i.test(href)) el.setAttribute('data-ext', href);
      }
    };
    const root = doc.body.firstChild;
    walk(root);
    return root.innerHTML;
  };

  const notesHtml = (notes) => {
    const clean = App.sanitizeHtml(notes).trim();
    return clean
      ? `<div class="release-notes">${clean}</div>`
      : '<p class="muted">Aucune note de version n\'a été fournie pour cette mise à jour.</p>';
  };
  const bindLinks = (root) => root.addEventListener('click', (e) => {
    const a = e.target.closest('[data-ext]');
    if (a) { e.preventDefault(); App.call('open:external', a.dataset.ext); }
  });

  function progressHtml(s) {
    if (s.status === 'ready') return `<div class="update-ready">${App.icon('circle-check')} Téléchargée et prête à être installée.</div>`;
    if (s.status === 'downloading') return `<div class="small muted" style="margin-bottom:6px">Téléchargement en cours… ${s.percent || 0} %</div><div class="progress"><div style="width:${s.percent || 0}%"></div></div>`;
    return '';
  }

  // Fenêtre de la mise à jour disponible.
  App.showUpdate = () => {
    const s = App.update;
    if (!s.version) return;
    App.modal({
      title: `Mise à jour disponible`, wide: true, cancelLabel: 'Plus tard', submitLabel: 'Installer et redémarrer',
      html: `
        <div class="update-head">
          <div class="update-icon">${App.icon('sparkles')}</div>
          <div><div class="update-version">Version ${esc(s.version)}</div>
          <div class="small muted">Vous utilisez la version ${esc(s.current)}${s.releaseDate ? ` · publiée le ${App.fmtDate(s.releaseDate)}` : ''}</div></div>
        </div>
        <h3 style="margin:18px 0 8px">Nouveautés</h3>
        ${notesHtml(s.notes)}
        <div data-progress style="margin-top:16px">${progressHtml(s)}</div>
        <p class="small muted" style="margin-bottom:0">L'application va se fermer quelques secondes puis redémarrer. Vos données sont conservées.</p>`,
      onOpen(body) {
        bindLinks(body);
        const submit = body.closest('form').querySelector('[type=submit]');
        liveModal = (st) => {
          if (!body.isConnected) { liveModal = null; return; }
          body.querySelector('[data-progress]').innerHTML = progressHtml(st);
          submit.disabled = st.status !== 'ready';
        };
        liveModal(s);
      },
      onSubmit: async () => {
        await App.call('update:install');
        App.toast('Installation de la mise à jour…', 'ok');
      },
    });
  };

  // Fenêtre « Quoi de neuf » au premier lancement après une mise à jour.
  App.showWhatsNew = (p) => App.modal({
    title: 'Mise à jour installée', wide: true, cancelLabel: '', submitLabel: 'Super, merci !', onSubmit: () => true,
    html: `
      <div class="update-head">
        <div class="update-icon">${App.icon('circle-check')}</div>
        <div><div class="update-version">Version ${esc(p.version)}</div><div class="small muted">Voici ce qui a changé :</div></div>
      </div>
      <div style="margin-top:16px">${notesHtml(p.notes)}</div>`,
    onOpen: (body) => bindLinks(body),
  });

  App.applyUpdateState = (s) => {
    App.update = s;
    const visible = ['downloading', 'ready'].includes(s.status) && s.version;
    const btn = App.$('#update-btn');
    btn.hidden = !visible;
    if (visible) {
      App.$('#update-label').textContent = s.status === 'ready' ? `Mise à jour ${s.version}` : `Mise à jour ${s.percent || 0} %`;
      btn.classList.toggle('ready', s.status === 'ready');
    }
    const badge = document.getElementById('count-settings');
    if (badge) badge.textContent = visible ? '1' : '';
    if (liveModal) liveModal(s);
    const card = App.$('#view [data-upd-card]');
    if (card) { card.innerHTML = App.updateCardHtml(); App.bindUpdateCard(card); }
  };

  // Bloc « Mises à jour » de l'écran Paramètres.
  App.updateCardHtml = () => {
    const s = App.update;
    const line = {
      dev: 'Mode développement : les mises à jour ne fonctionnent que dans l\'application installée.',
      idle: 'Vérification automatique au démarrage puis toutes les 15 minutes.',
      checking: 'Recherche d\'une mise à jour…',
      none: `L'application est à jour.${s.lastCheck ? ` Dernière vérification : ${App.fmtDateTime(s.lastCheck)}` : ''}`,
      downloading: `La version ${esc(s.version)} est en cours de téléchargement (${s.percent || 0} %).`,
      ready: `La version <b>${esc(s.version)}</b> est prête à être installée.`,
      error: `Impossible de vérifier les mises à jour : ${esc(s.error)}`,
    }[s.status] || '';
    return `
      <div class="card">
        <div class="card-head"><h2>${App.icon('download')} Mises à jour</h2>
          <div class="row">
            ${s.version && ['downloading', 'ready'].includes(s.status) ? `<button class="btn ${s.status === 'ready' ? '' : 'btn-primary'}" data-upd-show>${App.icon('sparkles')} Voir les nouveautés</button>` : ''}
            ${s.status === 'ready' ? `<button class="btn btn-primary" data-upd-install>${App.icon('download')} Installer et redémarrer</button>` : ''}
            ${s.status === 'ready' ? '' : `<button class="btn" data-upd-check ${s.status === 'dev' || s.status === 'checking' ? 'disabled' : ''}>${App.icon('rotate-cw')} Rechercher une mise à jour</button>`}
          </div>
        </div>
        <div>Version installée : <b>${esc(s.current || '')}</b></div>
        <div class="small ${s.status === 'error' ? '' : 'muted'}" style="margin-top:4px;${s.status === 'error' ? 'color:var(--danger)' : ''}">${line}</div>
        <h3 style="margin:20px 0 8px">Dernière mise à jour installée</h3>
        ${notesHtml(installedNotes)}
      </div>`;
  };
  App.bindUpdateCard = (el) => {
    if (!el.dataset.links) { el.dataset.links = '1'; bindLinks(el); } // le bloc est redessiné : un seul écouteur
    el.querySelector('[data-upd-show]')?.addEventListener('click', App.showUpdate);
    el.querySelector('[data-upd-install]')?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      App.toast('Installation de la mise à jour…', 'ok');
      await App.call('update:install');
    });
    el.querySelector('[data-upd-check]')?.addEventListener('click', async () => {
      const s = await App.call('update:check');
      if (s.status === 'none') App.toast('L\'application est à jour', 'ok');
    });
  };

  // Test automatique : simule une mise à jour prête et vérifie la fenêtre et le filtrage des notes.
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['mise à jour', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.openSettings('updates');
    if (!App.$('#view [data-upd-card] .release-notes li')) throw new Error('notes de la version installée absentes des paramètres');
    console.log('SHOT update-installed');
    await wait(400);
    await App.call('update:simulate');
    await wait(200);
    if (App.$('#update-btn').hidden) throw new Error('pastille de mise à jour non affichée');
    // Menu compact (replié) : le picto reste visible dans le bouton.
    const side = App.$('.sidebar');
    const wasOpen = side.classList.contains('open');
    side.classList.remove('open');
    await wait(300);
    const b = App.$('#update-btn').getBoundingClientRect();
    const ic = App.$('#update-btn svg')?.getBoundingClientRect();
    if (!ic || ic.width < 8 || ic.left < b.left || ic.right > b.right) throw new Error('picto de mise à jour invisible en mode compact');
    console.log('SHOT update-compact');
    await wait(300);
    if (wasOpen) side.classList.add('open');
    App.$('#update-btn').click();
    await wait(200);
    const notes = App.$('.modal .release-notes');
    if (!notes || !notes.querySelector('li strong')) throw new Error('notes de version non affichées');
    if (notes.querySelector('script,img,[onclick],[href]')) throw new Error('notes non filtrées : ' + notes.innerHTML);
    if (App.$('.modal [type=submit]').disabled) throw new Error('bouton Installer désactivé');
    console.log('SHOT update-modal');
    await wait(400);
    App.$('.modal [data-close]').click();
    if (!App.$('#view [data-upd-install]')) throw new Error('bouton « Installer et redémarrer » absent des paramètres');
    console.log('SHOT update-settings');
    await wait(400);
  }]);

  App.initUpdates = async () => {
    App.$('#update-btn').addEventListener('click', App.showUpdate);
    installedNotes = await App.call('update:notes').catch(() => '');
    App.applyUpdateState(await App.call('update:get'));
    const p = await App.call('update:whatsnew');
    if (p) App.showWhatsNew(p);
  };
})();
