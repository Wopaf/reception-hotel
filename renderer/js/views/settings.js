/* Paramètres, rangés par catégorie : général, affichage, équipe, boîtes mail, réponses, mises à jour, données. */
(function () {
  const { esc } = App;
  const state = { sec: 'general' };
  const SECTIONS = [
    ['general', 'Général', 'hotel', 'Hôtel, caisse, son'],
    ['display', 'Affichage', 'eye', 'Taille de l’interface'],
    ['team', 'Équipe', 'users', 'Membres, couleurs, thèmes'],
    ['mailboxes', 'Boîtes mail', 'mail', 'Connexion et relève'],
    ['replies', 'Réponses aux mails', 'reply', 'Signature, modèles, bannière'],
    ['updates', 'Mises à jour', 'download', 'Version de l’application'],
    ['data', 'Données', 'database', 'Sauvegardes'],
  ];
  // Ouvre Paramètres directement sur une catégorie (ex. « Équipe » depuis le menu « À la réception »).
  App.openSettings = (sec) => { if (sec) state.sec = sec; return App.go('settings'); };

  App.register('settings', {
    title: 'Paramètres', icon: 'settings',
    async render(el) {
      await App.loadSettings();
      const s = App.settings;
      const banner = await App.call('banner:get');
      el.innerHTML = `
        <div class="settings-layout">
          <nav class="set-nav" data-set-nav>
            ${SECTIONS.map(([id, label, icon, hint]) => `<button type="button" class="set-nav-item ${state.sec === id ? 'on' : ''}" data-sec-btn="${id}">${App.icon(icon)}<span class="grow"><b>${label}</b><span class="small">${hint}</span></span>${id === 'updates' ? '<span class="count" data-upd-dot></span>' : ''}</button>`).join('')}
          </nav>
          <div class="set-content">
          <section class="set-section" data-sec="general" ${state.sec === 'general' ? '' : 'hidden'}>
        <div class="card">
          <div class="card-head"><h2>${App.icon('hotel')} Hôtel</h2></div>
          <div class="form" data-autosave>
            ${App.fieldHtml({ name: 'hotelName', label: 'Nom de l\'hôtel' }, s.hotelName)}
            ${App.fieldHtml({ name: 'cashFloat', label: 'Fond de caisse (€)', type: 'number', step: '0.01', hint: 'Montant à laisser dans la caisse après chaque comptage' }, s.cashFloat)}
            ${App.fieldHtml({ name: 'sound', label: 'Son pour les rappels', type: 'checkbox', full: true }, s.sound)}
          </div>
        </div>
          </section>
          <section class="set-section" data-sec="display" ${state.sec === 'display' ? '' : 'hidden'}>
        <div class="card">
          <div class="card-head"><h2>${App.icon('eye')} Affichage</h2></div>
          <div class="row" style="flex-wrap:wrap;gap:14px">
            <span>Taille de l'interface</span>
            <div class="seg" data-zoom>${[[0.9, 'Très petite'], [0.95, 'Petite'], [1, 'Normale'], [1.05, 'Grande'], [1.1, 'Très grande']].map(([v, l]) =>
              `<button type="button" class="seg-btn ${Math.abs((s.uiZoom || 1) - v) < 0.01 ? 'on' : ''}" data-z="${v}" title="${Math.round(v * 100)} %">${l}</button>`).join('')}</div>
            <span class="small muted" data-zoom-pct>${Math.round((s.uiZoom || 1) * 100)} %</span>
          </div>
          <p class="small muted" style="margin:10px 0 0">Agrandit ou réduit tout l'affichage (textes, boutons, listes). Raccourcis clavier : <span class="kbd">Ctrl</span> + <span class="kbd">+</span> pour agrandir, <span class="kbd">Ctrl</span> + <span class="kbd">−</span> pour réduire, <span class="kbd">Ctrl</span> + <span class="kbd">0</span> pour revenir à la normale.</p>
        </div>

          </section>
          <section class="set-section" data-sec="team" ${state.sec === 'team' ? '' : 'hidden'}>
        <div class="card">
          <div class="card-head"><h2>${App.icon('users')} Équipe de réception</h2></div>
          <div class="staff-list">${s.staff.map((n, i) => `
            <div class="staff-row" data-staff="${i}">
              <span class="who-avatar" style="${App.staffAvatarStyle(n)}">${esc(n.split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join(''))}</span>
              <span class="grow"><b class="staff-name">${esc(n)}</b><span class="staff-theme">Thème ${esc(App.THEMES.find((t) => t.id === App.staffTheme(n))?.name || 'Classique')}</span></span>
              <button class="btn btn-sm" data-edit-staff="${i}">${App.icon('pencil')} Modifier</button>
              <button class="icon-btn" data-rm-staff="${i}" title="Retirer ${esc(n)} de l’équipe">${App.icon('trash-2')}</button>
            </div>`).join('') || '<p class="muted small" style="margin:0">Aucun membre pour l’instant.</p>'}</div>
          <input type="text" class="chip-input" style="margin-top:12px;width:260px" data-add-staff placeholder="+ ajouter un prénom (Entrée)">
          <p class="small muted" style="margin:10px 0 0">Ces noms sont proposés dans « À la réception », la passation, les tâches… Ils permettent de savoir qui a fait quoi.
            « Modifier » permet de changer le nom, la couleur du rond avec l'initiale et le thème de l'application de chaque personne.</p>
        </div>

          </section>
          <section class="set-section" data-sec="mailboxes" ${state.sec === 'mailboxes' ? '' : 'hidden'}>
        <div class="card">
          <div class="card-head"><h2>${App.icon('mail')} Boîtes mail</h2><button class="btn btn-primary" data-add-acc>+ Ajouter une boîte</button></div>
          ${s.accounts.length ? s.accounts.map((a) => `
            <div class="list-line" data-acc="${a.id}">
              <div class="grow">
                <b>${esc(a.label)}</b> <span class="muted">${esc(a.user)}</span>
                <span class="pill">${a.provider === 'gmail' ? 'Gmail' : a.provider === 'outlook' ? 'Microsoft' : esc(a.host)}</span>
                ${a.authType === 'oauth-ms' ? (a.msConnected ? '<span class="pill st-done">connecté</span>' : '<span class="pill st-todo">non connecté</span>') : ''}
                <div class="small ${a.lastError ? '' : 'muted'}" style="${a.lastError ? 'color:var(--danger)' : ''}">
                  ${a.lastError ? App.icon('triangle-alert') + ' ' + esc(a.lastError) : a.lastSync ? 'Dernière relève : ' + App.fmtDateTime(a.lastSync) : 'Jamais relevée'}</div>
              </div>
              <button class="btn btn-sm" data-test>Tester</button>
              <button class="btn btn-sm" data-edit title="Refaire la connexion (mot de passe changé, session expirée…)">Reconnecter</button>
              <button class="btn btn-sm btn-danger" data-del>Retirer</button>
            </div>`).join('') : '<p class="muted">Aucune boîte connectée. Ajoutez la boîte Gmail et/ou Outlook de la réception.</p>'}
          <p class="small muted" style="margin:10px 0 0">L'application lit la boîte de réception et ne la modifie que sur votre demande : <b>répondre</b>, <b>archiver</b>
            ou <b>supprimer</b> (le mail va dans la corbeille de la boîte, il n'est jamais effacé définitivement).
            Les mots de passe sont chiffrés avec la protection de votre session Windows.</p>
        </div>

        <div class="card">
          <div class="card-head"><h2>${App.icon('refresh-cw')} Relève des mails</h2></div>
          <div class="form" data-autosave>
            ${App.fieldHtml({ name: 'syncIntervalMin', label: 'Relever les mails toutes les … minutes', type: 'number' }, s.syncIntervalMin)}
            ${App.fieldHtml({ name: 'daysBack', label: 'Récupérer les mails des … derniers jours', type: 'number', hint: 'À la première connexion et à chaque relève' }, s.daysBack)}
            ${App.fieldHtml({ name: 'retentionDays', label: 'Oublier les mails traités après … jours', type: 'number', hint: 'Seulement dans l\'application, pas sur le serveur. Les dossiers clients gardent leur historique.' }, s.retentionDays)}
          </div>
        </div>
          </section>
          <section class="set-section" data-sec="replies" ${state.sec === 'replies' ? '' : 'hidden'}>
        <div class="card">
          <div class="card-head"><h2>${App.icon('notebook-pen')} Signature</h2></div>
          <div class="form" data-autosave>
            ${App.fieldHtml({ name: 'signature', label: 'Signature ajoutée aux réponses ({signature} dans les modèles)', type: 'textarea', rows: 4, placeholder: 'La réception\nHôtel …\n01 23 45 67 89' }, s.signature)}
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h2>${App.icon('file-text')} Modèles de réponses</h2><button class="btn" data-go-templates>${App.icon('arrow-right')} Ouvrir les modèles de réponses</button></div>
          <p class="small muted" style="margin:0">Les textes prêts à l'emploi proposés quand on répond à un mail (confirmation, annulation, accès…). On peut les créer, les modifier et les classer par groupe.</p>
        </div>

        <div class="card">
          <div class="card-head"><h2>${App.icon('mail')} Bannière des mails</h2>
            <div class="row">
              <button class="btn" data-banner-choose>${App.icon('download')} ${banner ? 'Changer l’image…' : 'Importer une image…'}</button>
              ${banner ? `<button class="btn btn-danger" data-banner-remove>${App.icon('trash-2')} Retirer</button>` : ''}
            </div>
          </div>
          ${banner
            ? `<div class="banner-preview"><img src="${banner}" alt="Bannière"></div>`
            : '<div class="banner-preview empty">Aucune bannière pour l’instant.</div>'}
          <p class="small muted" style="margin:10px 0 0">L'image est ajoutée sous le message de chaque réponse envoyée depuis l'application (on peut la décocher au moment d'envoyer).
            Conseil : une image horizontale, par exemple 1200 × 300 pixels, au format PNG ou JPG. Elle s'affiche sur 600 pixels de large dans les mails.</p>
        </div>

          </section>
          <section class="set-section" data-sec="updates" ${state.sec === 'updates' ? '' : 'hidden'}>
        <div data-upd-card>${App.updateCardHtml()}</div>
          </section>
          <section class="set-section" data-sec="data" ${state.sec === 'data' ? '' : 'hidden'}>
        <div class="card">
          <div class="card-head"><h2>${App.icon('database')} Données</h2></div>
          <p class="small muted" style="margin-top:0">Toutes les données sont enregistrées sur ce PC. Une copie de sauvegarde est faite automatiquement chaque jour (30 jours conservés).</p>
          <div class="row"><button class="btn" data-export>Exporter une sauvegarde…</button><button class="btn" data-folder>Ouvrir le dossier des données</button></div>
        </div>
          </section>
          </div>
        </div>`;
      bind(el);
    },
  });

  // ---------- Fenêtre « Modifier » d'un membre : nom, couleur, thème ----------
  async function editMember(name) {
    const s = App.settings;
    let color = App.staffColor(name) || App.STAFF_COLORS[0];
    let theme = App.staffTheme(name);
    const initials = (n) => String(n || '?').split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
    const ok = await App.modal({
      title: `Modifier ${name}`, wide: true,
      html: `
        <div class="form">
          <label class="field full"><span>Prénom / nom</span><input type="text" data-m-name value="${esc(name)}" required></label>
          <div class="field full"><span>Couleur de la photo de profil</span>
            <div class="row" style="gap:14px">
              <span class="who-avatar" data-m-avatar style="background:${color};color:${App.textOn(color)}">${esc(initials(name))}</span>
              <div class="swatches" data-m-swatches>
                ${App.STAFF_COLORS.map((c) => `<button type="button" class="swatch ${c === color ? 'on' : ''}" data-color="${c}" style="background:${c}" title="Choisir cette couleur"></button>`).join('')}
                <label class="swatch swatch-custom ${!App.STAFF_COLORS.includes(color) ? 'on' : ''}" title="Autre couleur…" style="${!App.STAFF_COLORS.includes(color) ? `background:${color}` : ''}">+<input type="color" data-color-custom value="${color}"></label>
              </div>
            </div>
          </div>
          <div class="field full"><span>Thème de l'application</span>
            <div class="theme-grid" data-m-themes>
              ${App.THEMES.map((t) => `<button type="button" class="theme-card ${t.id === theme ? 'on' : ''}" data-theme-id="${t.id}">${App.themePreviewHtml(t)}<b>${esc(t.name)}</b><span class="small">${esc(t.desc)}</span></button>`).join('')}
            </div>
            <span class="hint">Le thème s'applique quand ${esc(name)} est choisi dans « À la réception ».</span>
          </div>
        </div>`,
      onOpen(body) {
        const avatar = body.querySelector('[data-m-avatar]');
        const paint = () => {
          avatar.style.background = color; avatar.style.color = App.textOn(color);
          body.querySelectorAll('[data-color]').forEach((b) => b.classList.toggle('on', b.dataset.color === color));
          const custom = body.querySelector('.swatch-custom');
          custom.classList.toggle('on', !App.STAFF_COLORS.includes(color));
          custom.style.background = App.STAFF_COLORS.includes(color) ? '' : color;
        };
        body.querySelector('[data-m-name]').addEventListener('input', (e) => { avatar.textContent = initials(e.target.value); });
        body.querySelector('[data-m-swatches]').addEventListener('click', (e) => { const b = e.target.closest('[data-color]'); if (b) { color = b.dataset.color; paint(); } });
        body.querySelector('[data-color-custom]').addEventListener('input', (e) => { color = e.target.value; paint(); });
        body.querySelector('[data-m-themes]').addEventListener('click', (e) => {
          const b = e.target.closest('[data-theme-id]');
          if (!b) return;
          theme = b.dataset.themeId;
          body.querySelectorAll('[data-theme-id]').forEach((x) => x.classList.toggle('on', x === b));
        });
      },
      async onSubmit(body) {
        const newName = body.querySelector('[data-m-name]').value.trim();
        if (newName !== name && s.staff.includes(newName)) { App.toast(`« ${newName} » fait déjà partie de l’équipe`, 'error'); return false; }
        if (newName !== name) await App.call('staff:rename', name, newName);
        await App.loadSettings();
        await App.saveSettings({
          staffColors: { ...(App.settings.staffColors || {}), [newName]: color },
          staffThemes: { ...(App.settings.staffThemes || {}), [newName]: theme },
        });
        return true;
      },
    });
    if (ok) { App.renderWho(); App.toast('Modifications enregistrées', 'ok'); App.refresh(); }
  }

  function bind(el) {
    const s = App.settings;
    App.bindUpdateCard(el.querySelector('[data-upd-card]'));
    el.querySelector('[data-banner-choose]').addEventListener('click', async () => {
      try {
        if (await App.call('banner:choose')) { App.toast('Bannière enregistrée', 'ok'); App.refresh(); }
      } catch (err) { App.toast(err.message, 'error'); }
    });
    el.querySelector('[data-banner-remove]')?.addEventListener('click', async () => {
      if (!(await App.confirm('Retirer la bannière ? Les prochains mails seront envoyés sans image.', 'Retirer'))) return;
      await App.call('banner:remove');
      App.refresh();
    });
    el.querySelector('[data-zoom]').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-z]');
      if (b) await App.call('ui:zoom', Number(b.dataset.z));
    });
    el.querySelector('[data-add-acc]').addEventListener('click', () => App.openMailWizard());
    el.querySelectorAll('[data-acc]').forEach((line) => {
      const acc = s.accounts.find((a) => a.id === line.dataset.acc);
      line.querySelector('[data-edit]').addEventListener('click', () => App.openMailWizard(acc.user));
      line.querySelector('[data-del]').addEventListener('click', async () => {
        if (!(await App.confirm(`Retirer la boîte « ${acc.label} » ? Ses mails et leur suivi seront effacés de l'application (pas du serveur).`, 'Retirer'))) return;
        await App.call('accounts:remove', acc.id);
        App.refresh();
      });
      line.querySelector('[data-test]').addEventListener('click', async (e) => {
        e.target.disabled = true;
        e.target.textContent = 'Test…';
        const r = await App.call('accounts:test', acc.id).catch((err) => ({ ok: false, error: err.message }));
        e.target.disabled = false;
        e.target.textContent = 'Tester';
        if (r.ok) App.toast(`Connexion réussie : ${r.messages} mails dans la boîte, dont ${r.unseen} non lus`, 'ok');
        else App.toast('Échec : ' + r.error, 'error');
      });
    });

    const staffInput = el.querySelector('[data-add-staff]');
    staffInput.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      const name = staffInput.value.trim();
      if (!name || s.staff.includes(name)) return;
      // Nouvelle personne : première couleur pas encore prise.
      const taken = new Set(Object.values(s.staffColors || {}));
      const color = App.STAFF_COLORS.find((c) => !taken.has(c)) || App.STAFF_COLORS[s.staff.length % App.STAFF_COLORS.length];
      await App.saveSettings({ staff: [...s.staff, name], staffColors: { ...(s.staffColors || {}), [name]: color } });
      App.renderWho();
      await App.refresh();
      App.$('#view [data-add-staff]')?.focus();
    });
    el.querySelectorAll('[data-rm-staff]').forEach((b) => b.addEventListener('click', async () => {
      const name = s.staff[Number(b.dataset.rmStaff)];
      if (!(await App.confirm(`Retirer ${name} de l’équipe ?`, 'Retirer'))) return;
      const colors = { ...(s.staffColors || {}) };
      delete colors[name];
      await App.saveSettings({ staff: s.staff.filter((x) => x !== name), staffColors: colors });
      App.renderWho();
      App.refresh();
    }));
    el.querySelectorAll('[data-edit-staff]').forEach((b) => b.addEventListener('click', () => editMember(s.staff[Number(b.dataset.editStaff)])));
    el.querySelector('[data-go-templates]').addEventListener('click', () => App.go('templates'));

    // Réglages enregistrés automatiquement dès qu'on modifie un champ.
    const GEN = [
      { name: 'hotelName' }, { name: 'signature' }, { name: 'cashFloat', type: 'number' }, { name: 'syncIntervalMin', type: 'number' },
      { name: 'daysBack', type: 'number' }, { name: 'retentionDays', type: 'number' }, { name: 'sound', type: 'checkbox' },
    ];
    el.querySelectorAll('[data-autosave]').forEach((box) => box.addEventListener('change', async (e) => {
      const f = GEN.find((x) => x.name === e.target.name);
      if (!f) return;
      let v = App.readForm(box, [f])[f.name];
      if (f.name === 'syncIntervalMin') v = Math.max(1, v || 5);
      if (f.name === 'daysBack') v = Math.min(365, Math.max(1, v || 30));
      if (f.name === 'retentionDays') v = Math.max(7, v || 120);
      if (f.name === 'cashFloat') v = v || 0;
      if (f.type === 'number') e.target.value = v;
      await App.saveSettings({ [f.name]: v });
      App.toast('Réglage enregistré', 'ok');
    }));
    el.querySelector('[data-set-nav]').addEventListener('click', (e) => {
      const b = e.target.closest('[data-sec-btn]');
      if (!b) return;
      state.sec = b.dataset.secBtn;
      el.querySelectorAll('[data-sec-btn]').forEach((x) => x.classList.toggle('on', x === b));
      el.querySelectorAll('[data-sec]').forEach((x) => { x.hidden = x.dataset.sec !== state.sec; });
      App.$('#view').scrollTop = 0;
    });
    const updDot = el.querySelector('[data-upd-dot]');
    if (updDot) updDot.textContent = App.$('#count-settings')?.textContent || '';
    el.querySelector('[data-export]').addEventListener('click', async () => {
      const p = await App.call('data:export');
      if (p) App.toast('Sauvegarde exportée : ' + p, 'ok');
    });
    el.querySelector('[data-folder]').addEventListener('click', () => App.call('data:folder'));
  }
})();

/* Test automatique : réglage de la taille de l'interface. */
(function () {
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['taille de l’interface', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.openSettings('display');
    if (App.$('#view [data-z="1.5"]')) throw new Error('la taille « Énorme » existe encore');
    const before = window.innerWidth;
    App.$('#view [data-z="1.1"]').click();
    await wait(300);
    if ((await App.call('settings:get')).uiZoom !== 1.1) throw new Error('réglage non enregistré');
    if (!(window.innerWidth < before * 0.95)) throw new Error(`l’affichage n’a pas grossi (${before} → ${window.innerWidth})`);
    if (!App.$('#view [data-z="1.1"].on')) throw new Error('le bouton choisi n’est pas en surbrillance');
    console.log('SHOT zoom');
    await wait(400);
    App.$('#view [data-z="1"]').click();
    await wait(300);
  }]);
  App.extraSelftests.push(['couleur des membres de l’équipe', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.openSettings('team');
    if (App.$('#view [data-go-templates]') === null) throw new Error('lien vers les modèles de réponses absent');
    const me = App.me();
    const i = App.settings.staff.indexOf(me);
    if (App.$('#view .staff-row .swatch')) throw new Error('les couleurs sont encore affichées dans la liste');
    App.$(`#view [data-edit-staff="${i}"]`).click();
    await wait(250);
    App.$('.modal [data-color="#a83279"]').click();
    App.$('.modal [data-theme-id="dynamic"]').click();
    App.$('.modal [data-m-name]').value = me + ' B.';
    console.log('SHOT staff-edit');
    await wait(400);
    App.$('.modal [type=submit]').click();
    await wait(500);
    const st = await App.call('settings:get');
    if (st.currentUser !== me + ' B.' || !st.staff.includes(me + ' B.')) throw new Error('le nom n’est pas changé');
    if (st.staffColors[me + ' B.'] !== '#a83279') throw new Error('couleur non enregistrée');
    if (getComputedStyle(App.$('#who-avatar')).backgroundColor !== 'rgb(168, 50, 121)') throw new Error('la couleur n’apparaît pas dans le rond « À la réception »');
    if (document.documentElement.dataset.theme !== 'dynamic') throw new Error('le thème n’est pas appliqué');
    console.log('SHOT theme-dynamic');
    await wait(400);
    for (const t of ['pastel', 'sage', 'terracotta']) { App.applyTheme(t); await App.go('dashboard'); await wait(200); console.log('SHOT theme-' + t); await wait(400); }
    App.applyTheme();
    await App.openSettings('team');
    // Réglage enregistré automatiquement (sans bouton « Enregistrer »).
    await App.openSettings('general');
    const hn = App.$('#view [name="hotelName"]');
    hn.value = 'Hôtel Test';
    hn.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(300);
    if ((await App.call('settings:get')).hotelName !== 'Hôtel Test') throw new Error('le nom de l’hôtel n’est pas enregistré automatiquement');
    console.log('SHOT settings-general');
    await wait(400);
    App.$('#view [data-sec-btn="replies"]').click();
    if (App.$('#view [data-sec="replies"]').hidden) throw new Error('la catégorie ne s’affiche pas');
    App.$('#view [data-go-templates]').click();
    await wait(300);
    if (App.current !== 'templates') throw new Error('le lien n’ouvre pas les modèles de réponses');
    if (App.$('.nav-item[data-view="templates"]')) throw new Error('Modèles de réponses est encore dans le menu');
  }]);
})();
