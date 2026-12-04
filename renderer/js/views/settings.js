/* Paramètres, rangés par catégorie : général (et affichage), raccourcis, équipe, mails (boîtes et réponses), confidentialité, mises à jour, données. */
(function () {
  const { esc } = App;
  const state = { sec: 'general' };
  const SECTIONS = [
    ['general', 'Général', 'hotel', 'Hôtel, caisse, son, affichage'],
    ['shortcuts', 'Raccourcis', 'link', 'Liens du menu de gauche'],
    ['team', 'Équipe', 'users', 'Membres, couleurs, thèmes'],
    ['mails', 'Mails', 'mail', 'Boîtes, signature, modèles'],
    ['privacy', 'Confidentialité', 'shield-check', 'Consignes, code PIN, clients'],
    ['updates', 'Mises à jour', 'download', 'Version de l’application'],
    ['data', 'Données', 'database', 'Synchronisation, sauvegardes'],
  ];
  // Ouvre Paramètres directement sur une catégorie (ex. « Équipe » depuis le menu « À la réception »).
  // Anciennes catégories regroupées : Affichage → Général ; Boîtes mail et Réponses aux mails → Mails.
  const MERGED = { display: 'general', mailboxes: 'mails', replies: 'mails' };
  App.openSettings = (sec) => { if (sec) state.sec = MERGED[sec] || sec; return App.go('settings'); };

  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['sections des paramètres', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (const [id] of SECTIONS) {
      await App.openSettings(id);
      await wait(250);
      const sec = App.$(`#view [data-sec="${id}"]`);
      if (!sec || sec.hidden || !sec.textContent.trim()) throw new Error(`la section « ${id} » des paramètres est vide`);
      console.log('SHOT set-' + id);
      await wait(350);
      const c = App.$('#view .set-content');
      if (c.scrollHeight > c.clientHeight + 40) { c.scrollTop = c.scrollHeight; await wait(150); console.log('SHOT set-' + id + '-bas'); await wait(350); c.scrollTop = 0; }
    }
  }]);
  App.extraSelftests.push(['ordre de l’équipe', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const before = [...(App.settings.staff || [])];
    if (before.length < 2) return;
    await App.openSettings('team');
    await wait(200);
    const box = App.$('#view [data-staff-list]');
    const rows = [...box.querySelectorAll('[data-staff-name]')];
    if (!rows[1].querySelector('.sc-grip') || rows[1].getAttribute('draggable') !== 'true') throw new Error('les membres de l’équipe ne se déplacent pas par glisser-déposer');
    console.log('SHOT team-order');
    await wait(300);
    rows[1].dispatchEvent(new Event('dragstart', { bubbles: true }));
    box.insertBefore(rows[1], rows[0]);
    rows[1].dispatchEvent(new Event('dragend', { bubbles: true }));
    await wait(400);
    if (App.settings.staff[0] !== before[1]) throw new Error('le nouvel ordre de l’équipe n’est pas enregistré');
    await App.saveSettings({ staff: before });
    App.renderWho();
  }]);
  App.register('settings', {
    title: 'Paramètres', icon: 'settings', fit: true,
    async render(el) {
      await App.loadSettings();
      const s = App.settings;
      const banner = await App.call('banner:get');
      const header = await App.call('banner:get', 'header');
      const cloudSt = await App.call('cloud:status').catch(() => ({}));
      // Briques communes : carte (titre, action à droite, explication), ligne de réglage, nombre avec unité, interrupteur.
      const card = (icon, title, desc, body, action = '') => `<div class="card set-card">
        <div class="set-card-head"><h2>${App.icon(icon)} ${title}</h2>${action}</div>
        ${desc ? `<p class="set-desc">${desc}</p>` : ''}${body}</div>`;
      const row = (label, hint, control) => `<div class="set-row"><div class="set-row-txt"><b>${label}</b>${hint ? `<span>${hint}</span>` : ''}</div><div class="set-row-ctl">${control}</div></div>`;
      const num = (name, v, unit, attrs = '') => `<span class="set-num"><input type="number" name="${name}" value="${esc(v ?? '')}" ${attrs}><i>${unit}</i></span>`;
      const toggle = (attr, on) => `<label class="set-switch"><input type="checkbox" ${attr} ${on ? 'checked' : ''}><span class="cz-switch"></span></label>`;
      el.innerHTML = `
        <div class="settings-layout">
          <nav class="set-nav" data-set-nav>
            ${SECTIONS.map(([id, label, icon, hint]) => `<button type="button" class="set-nav-item ${state.sec === id ? 'on' : ''}" data-sec-btn="${id}">${App.icon(icon)}<span class="grow"><b>${label}</b><span class="small">${hint}</span></span>${id === 'updates' ? '<span class="count" data-upd-dot></span>' : ''}</button>`).join('')}
          </nav>
          <div class="set-content">
          <section class="set-section" data-sec="general" ${state.sec === 'general' ? '' : 'hidden'}>
            ${card('hotel', 'Hôtel', '', `<div data-autosave>
              ${row('Nom de l’hôtel', 'Affiché sur l’écran d’accueil et dans les mails', `<input type="text" class="set-text" name="hotelName" value="${esc(s.hotelName || '')}" placeholder="Hôtel …">`)}
              ${row('Fond de caisse', 'Montant à laisser dans la caisse après chaque comptage', num('cashFloat', s.cashFloat, '€', 'step="0.01" min="0"'))}
            </div>`)}
            ${card('eye', 'Affichage', '', `
              ${row('Taille de l’interface', `Textes, boutons et listes. Au clavier : <span class="kbd">Ctrl</span> <span class="kbd">+</span> / <span class="kbd">Ctrl</span> <span class="kbd">−</span> / <span class="kbd">Ctrl</span> <span class="kbd">0</span>`,
                `<div class="seg" data-zoom>${[0.8, 0.9, 1, 1.1, 1.2].map((v) =>
                  `<button type="button" class="seg-btn ${Math.abs((s.uiZoom || 0.9) - v) < 0.01 ? 'on' : ''}" data-z="${v}" title="${v === 0.9 ? 'Taille par défaut' : `Taille de l’interface : ${Math.round(v * 100)} %`}">${Math.round(v * 100)} %</button>`).join('')}</div>`)}
              ${row('Menu compact', 'Seulement les icônes : le menu s’ouvre au passage de la souris. Désactivé, il reste toujours ouvert.', toggle('data-compact-menu', s.compactMenu !== false))}
            `)}
            ${card('bell', 'Notifications', '', `<div data-autosave>
              ${row('Son des notifications', 'Un son accompagne les notifications de nouveaux mails importants', `<button type="button" class="btn btn-sm" data-sound-test title="Écouter le son des notifications">${App.icon('volume-2')} Tester</button>${toggle('name="sound"', s.sound !== false)}`)}
            </div>`)}
          </section>
          <section class="set-section" data-sec="shortcuts" ${state.sec === 'shortcuts' ? '' : 'hidden'}>
            <div data-sc-root></div>
          </section>
          <section class="set-section" data-sec="team" ${state.sec === 'team' ? '' : 'hidden'}>
            ${card('users', 'Équipe de réception', 'Ces noms sont proposés dans « À la réception », la passation, les tâches… « Modifier » change le nom, la couleur et le thème de chaque personne. Glissez-déposez pour changer l’ordre.', `
              <div class="staff-list" data-staff-list>${s.staff.map((n, i) => `
                <div class="staff-row" draggable="true" data-staff="${i}" data-staff-name="${esc(n)}">
                  <span class="sc-grip" title="Glisser pour changer l’ordre">${App.icon('grip-vertical')}</span>
                  <span class="who-avatar" style="${App.staffAvatarStyle(n)}">${esc(n.split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join(''))}</span>
                  <span class="grow"><b class="staff-name">${esc(n)}</b><span class="staff-theme">Thème ${esc(App.THEMES.find((t) => t.id === App.staffTheme(n))?.name || 'Classique')}</span></span>
                  <button class="btn btn-sm" data-edit-staff="${i}">${App.icon('pencil')} Modifier</button>
                  <button class="icon-btn" data-rm-staff="${i}" title="Retirer ${esc(n)} de l’équipe">${App.icon('trash-2')}</button>
                </div>`).join('') || '<p class="set-empty">Aucun membre pour l’instant.</p>'}</div>
              <div class="set-add">
                <input type="text" data-add-staff placeholder="Prénom du nouveau membre">
                <button type="button" class="btn" data-add-staff-btn>${App.icon('plus')} Ajouter</button>
              </div>`)}
          </section>
          <section class="set-section" data-sec="mails" ${state.sec === 'mails' ? '' : 'hidden'}>
            ${card('mail', 'Boîtes mail', 'L’application lit la boîte de réception et ne la modifie que sur votre demande : répondre, archiver ou supprimer (le mail va dans la corbeille de la boîte). Les mots de passe sont chiffrés avec votre session Windows.', `
              <div class="set-list">${s.accounts.length ? s.accounts.map((a) => `
                <div class="set-item" data-acc="${a.id}">
                  <span class="set-item-ico">${App.icon('mail')}</span>
                  <div class="grow">
                    <div class="set-item-title"><b>${esc(a.label)}</b><span class="pill">${a.provider === 'gmail' ? 'Gmail' : a.provider === 'outlook' ? 'Microsoft' : esc(a.host)}</span>
                      ${a.authType === 'oauth-ms' ? (a.msConnected ? '<span class="pill st-done">connecté</span>' : '<span class="pill st-todo">non connecté</span>') : ''}</div>
                    <div class="set-item-sub">${esc(a.user)} · <span class="${a.lastError ? 'set-err' : ''}">${a.lastError ? App.icon('triangle-alert') + ' ' + esc(a.lastError) : a.lastSync ? 'Dernière relève : ' + App.fmtDateTime(a.lastSync) : 'Jamais relevée'}</span></div>
                  </div>
                  <button class="btn btn-sm" data-test>Tester</button>
                  <button class="btn btn-sm" data-edit title="Refaire la connexion (mot de passe changé, session expirée…)">Reconnecter</button>
                  <button class="icon-btn" data-del title="Retirer cette boîte">${App.icon('trash-2')}</button>
                </div>`).join('') : '<p class="set-empty">Aucune boîte connectée. Ajoutez la boîte Gmail et/ou Outlook de la réception.</p>'}</div>`,
              `<button class="btn btn-sm btn-primary" data-add-acc>${App.icon('plus')} Ajouter une boîte</button>`)}
            ${card('refresh-cw', 'Relève des mails', '', `<div data-autosave>
              ${row('Fréquence de relève', 'Les nouveaux mails arrivent aussi instantanément quand la boîte le permet', num('syncIntervalMin', s.syncIntervalMin, 'min', 'min="1"'))}
              ${row('Période récupérée', 'Mails des derniers jours, à la première connexion et à chaque relève', num('daysBack', s.daysBack, 'jours', 'min="1" max="365"'))}
              ${row('Oublier les mails après', 'Seulement dans l’application, pas sur le serveur (au moins la période récupérée). Les dossiers clients gardent leur historique.', num('retentionDays', s.retentionDays, 'jours', 'min="7"'))}
            </div>`)}
            ${card('notebook-pen', 'Signature', 'Ajoutée aux réponses, et à la place de {signature} dans les modèles. Mise en forme possible : gras, italique, liens…', `
              <div class="set-sig">
                <div class="cz-tools set-sig-tools">${App.editorToolbarHtml()}</div>
                <div class="set-sig-body"><div data-sig-editor></div></div>
              </div>`)}
            ${card('image', 'En-tête et pied de page des mails', 'Images ajoutées en haut et en bas de chaque mail envoyé depuis l’application (on peut les décocher au moment d’envoyer). Conseil : images horizontales, par exemple 1200 × 300 pixels, PNG ou JPG.', `
              <div class="set-banners">
                ${[['header', 'En-tête', 'En haut du mail', header], ['footer', 'Pied de page', 'Sous le message', banner]].map(([kind, label, hint, img]) => `
                  <div class="set-banner-slot">
                    <div class="set-banner-head"><span><b>${label}</b><span class="small muted"> · ${hint}</span></span>
                      <span class="row">
                        <button class="btn btn-sm" data-banner-choose="${kind}">${App.icon('upload')} ${img ? 'Changer…' : 'Importer…'}</button>
                        ${img ? `<button class="icon-btn" data-banner-remove="${kind}" title="Retirer l’image">${App.icon('trash-2')}</button>` : ''}
                      </span></div>
                    ${img ? `<div class="banner-preview set-banner"><img src="${img}" alt="${label}"></div>` : `<div class="banner-preview empty set-banner">Aucune image.</div>`}
                  </div>`).join('')}
              </div>`)}
            ${card('file-text', 'Modèles de réponses', '', row('Textes prêts à l’emploi', 'Proposés quand on répond à un mail (confirmation, annulation, accès…) ; classés par groupe.', `<button class="btn btn-sm" data-go-templates>Ouvrir les modèles ${App.icon('arrow-right')}</button>`))}
            ${card('shield-alert', 'Expéditeurs indésirables', 'Leurs mails vont directement dans Spam (aussi dans la boîte mail), sans notification. Un mail classé en spam ajoute son expéditeur ici ; « Remettre dans la boîte de réception » l’en retire.', `
              <div class="spam-add set-add">
                <input type="text" data-spam-new placeholder="Adresse (pub@exemple.fr) ou domaine entier (@exemple.fr)">
                <button type="button" class="btn" data-spam-add>${App.icon('plus')} Bloquer</button>
              </div>
              <div class="spam-list" data-spam-list>${(s.spamSenders || []).length
                ? (s.spamSenders || []).map((a) => `<span class="spam-chip">${App.icon(a.startsWith('@') ? 'globe' : 'user')}<span>${esc(a)}</span><button type="button" class="icon-btn" data-spam-rm="${esc(a)}" title="Ne plus bloquer ${esc(a)}">${App.icon('x')}</button></span>`).join('')
                : '<span class="set-empty">Aucun expéditeur bloqué pour l’instant.</span>'}</div>`)}
          </section>
          <section class="set-section" data-sec="privacy" ${state.sec === 'privacy' ? '' : 'hidden'}>
            <div data-privacy-root></div>
          </section>
          <section class="set-section" data-sec="updates" ${state.sec === 'updates' ? '' : 'hidden'}>
            <div data-upd-card>${App.updateCardHtml()}</div>
          </section>
          <section class="set-section" data-sec="data" ${state.sec === 'data' ? '' : 'hidden'}>
            ${App.cloudCardHtml(cloudSt)}
            ${card('history', 'Durées de conservation', 'Passé ce délai, les éléments sont proposés à la vérification. Rien n’est effacé sans votre accord. Réglage propre à ce PC.', `<div data-autosave>
              ${row('Dossiers clients', 'Après le dernier échange : proposer de supprimer le dossier', num('clientMonths', s.clientMonths, 'mois', 'min="1" max="120"'))}
              ${row('Objets perdus rendus', 'Proposer d’effacer le nom et l’adresse du client ; l’objet reste dans l’historique', num('lfReturnedMonths', s.lfReturnedMonths, 'mois', 'min="1" max="120"'))}
              ${row('Objets perdus jamais réclamés', 'Demander ce que l’objet est devenu : donné, jeté, remis aux autorités ou gardé', num('lfKeptMonths', s.lfKeptMonths, 'mois', 'min="1" max="120"'))}
            </div>`)}
            ${card('database', 'Données', 'Les données sont enregistrées sur ce PC, sauf le contenu des mails, lu dans la boîte mail à l’ouverture. Une copie de sauvegarde est faite automatiquement chaque jour où l’application est lancée ; elle remplace la précédente. Les mails n’y sont pas copiés si Firebase est activé : ils se retéléchargent depuis la boîte mail.', `
              ${row('Exporter une sauvegarde', 'Une copie complète à garder sur une clé USB ou un autre ordinateur', '<button class="btn btn-sm" data-export>Exporter…</button>')}
              ${row('Dossier des données', 'Les fichiers de l’application et les sauvegardes automatiques', '<button class="btn btn-sm" data-folder>Ouvrir le dossier</button>')}`)}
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
    App.bindCloudCard(el);
    App.mountPrivacy(el.querySelector('[data-privacy-root]'));
    el.querySelectorAll('[data-banner-choose]').forEach((b) => b.addEventListener('click', async () => {
      try {
        if (await App.call('banner:choose', b.dataset.bannerChoose)) { App.toast('Image enregistrée', 'ok'); App.refresh(); }
      } catch (err) { App.toast(err.message, 'error'); }
    }));
    el.querySelectorAll('[data-banner-remove]').forEach((b) => b.addEventListener('click', async () => {
      const header = b.dataset.bannerRemove === 'header';
      if (!(await App.confirm(`Retirer ${header ? 'l’en-tête' : 'le pied de page'} ? Les prochains mails seront envoyés sans cette image.`, 'Retirer'))) return;
      await App.call('banner:remove', b.dataset.bannerRemove);
      App.refresh();
    }));
    // Signature : même éditeur que pour écrire un mail ; enregistrée automatiquement (texte simple + version mise en forme).
    const sigHost = el.querySelector('[data-sig-editor]');
    if (sigHost) {
      const sigDefault = `La réception${s.hotelName ? '\n' + s.hotelName : ''}`;
      const sig = App.mountEditor(sigHost, s.signature || sigDefault, el.querySelector('.set-sig-tools [data-rte-bar]') || el.querySelector('.set-sig-tools'),
        { vars: false, ...(s.signatureHtml ? { html: s.signatureHtml } : {}) });
      let sigTimer = null;
      const saveSig = async () => {
        await App.saveSettings({ signature: sig.get().trim(), signatureHtml: sig.html() });
        App.toast('Signature enregistrée', 'ok');
      };
      sigHost.addEventListener('input', () => { clearTimeout(sigTimer); sigTimer = setTimeout(saveSig, 900); });
      sigHost.addEventListener('blur', () => { if (sigTimer) { clearTimeout(sigTimer); sigTimer = null; saveSig(); } });
      el.sigEditor = sig;
    }
    el.querySelector('[data-compact-menu]').addEventListener('change', async (e) => {
      await App.saveSettings({ compactMenu: e.target.checked });
      App.applyMenuMode();
      App.toast(e.target.checked ? 'Menu compact activé' : 'Menu toujours ouvert', 'ok');
    });
    el.querySelector('[data-zoom]').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-z]');
      if (b) await App.call('ui:zoom', Number(b.dataset.z));
    });
    el.querySelector('[data-add-acc]').addEventListener('click', () => App.openMailWizard());
    el.querySelector('[data-sound-test]').addEventListener('click', () => {
      if (App.settings.sound === false) App.toast('Le son des notifications est désactivé', 'error');
      else App.beep();
    });
    // Expéditeurs indésirables : ajout (adresse ou @domaine) et retrait.
    const spamAdd = async () => {
      const input = el.querySelector('[data-spam-new]');
      const v = input.value.trim();
      if (!v) return;
      const added = await App.call('spam:block', v.includes('@') ? v : '@' + v);
      if (!added) return App.toast('Adresse non valide, ou déjà bloquée', 'error');
      App.toast(`${added} bloqué`, 'ok');
      await App.loadSettings();
      App.refresh();
    };
    el.querySelector('[data-spam-add]').addEventListener('click', spamAdd);
    el.querySelector('[data-spam-new]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); spamAdd(); } });
    el.querySelector('[data-spam-list]').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-spam-rm]');
      if (!b) return;
      await App.call('spam:unblock', b.dataset.spamRm);
      App.toast(`${b.dataset.spamRm} n’est plus bloqué`, 'ok');
      await App.loadSettings();
      App.refresh();
    });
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
    el.querySelector('[data-add-staff-btn]').addEventListener('click', () => staffInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })));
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
    // Ordre de l'équipe : glisser-déposer, comme pour les raccourcis (l'ordre est repris partout : accueil, menus…).
    const staffBox = el.querySelector('[data-staff-list]');
    let dragStaff = null;
    staffBox.addEventListener('dragstart', (e) => {
      const row = e.target.closest('[data-staff-name]');
      if (!row) return;
      dragStaff = row;
      row.classList.add('dragging');
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', row.dataset.staffName); }
    });
    staffBox.addEventListener('dragover', (e) => {
      if (!dragStaff) return;
      e.preventDefault();
      const over = e.target.closest('[data-staff-name]');
      if (!over || over === dragStaff) return;
      const r = over.getBoundingClientRect();
      staffBox.insertBefore(dragStaff, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
    });
    staffBox.addEventListener('drop', (e) => e.preventDefault());
    staffBox.addEventListener('dragend', async () => {
      if (!dragStaff) return;
      dragStaff.classList.remove('dragging');
      dragStaff = null;
      const order = [...staffBox.querySelectorAll('[data-staff-name]')].map((r) => r.dataset.staffName);
      if (order.join('|') === s.staff.join('|')) return;
      await App.saveSettings({ staff: order });
      App.renderWho();
      App.toast('Ordre de l’équipe enregistré', 'ok');
      App.refresh();
    });
    el.querySelector('[data-go-templates]').addEventListener('click', () => App.go('templates'));

    // Réglages enregistrés automatiquement dès qu'on modifie un champ.
    const GEN = [
      { name: 'hotelName' }, { name: 'signature' }, { name: 'cashFloat', type: 'number' }, { name: 'syncIntervalMin', type: 'number' },
      { name: 'daysBack', type: 'number' }, { name: 'retentionDays', type: 'number' }, { name: 'lfReturnedMonths', type: 'number' }, { name: 'lfKeptMonths', type: 'number' }, { name: 'clientMonths', type: 'number' }, { name: 'sound', type: 'checkbox' },
    ];
    el.querySelectorAll('[data-autosave]').forEach((box) => box.addEventListener('change', async (e) => {
      const f = GEN.find((x) => x.name === e.target.name);
      if (!f) return;
      let v = App.readForm(box, [f])[f.name];
      if (f.name === 'syncIntervalMin') v = Math.max(1, v || 5);
      if (f.name === 'daysBack') v = Math.min(365, Math.max(1, v || 30));
      if (f.name === 'retentionDays') v = Math.max(7, v || 120);
      if (f.name === 'lfReturnedMonths') v = Math.min(120, Math.max(1, Math.round(v || 3)));
      if (f.name === 'lfKeptMonths') v = Math.min(120, Math.max(1, Math.round(v || 12)));
      if (f.name === 'clientMonths') v = Math.min(120, Math.max(1, Math.round(v || 36)));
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
    if (App.mountShortcuts) App.mountShortcuts(el.querySelector('[data-sc-root]'));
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
    App.$('.modal [data-theme-id="slate"]').click();
    App.$('.modal [data-m-name]').value = me + ' B.';
    console.log('SHOT staff-edit');
    await wait(400);
    App.$('.modal [type=submit]').click();
    await wait(500);
    const st = await App.call('settings:get');
    if (st.currentUser !== me + ' B.' || !st.staff.includes(me + ' B.')) throw new Error('le nom n’est pas changé');
    if (st.staffColors[me + ' B.'] !== '#a83279') throw new Error('couleur non enregistrée');
    if (getComputedStyle(App.$('#who-avatar')).backgroundColor !== 'rgb(168, 50, 121)') throw new Error('la couleur n’apparaît pas dans le rond « À la réception »');
    if (document.documentElement.dataset.theme !== 'slate') throw new Error('le thème n’est pas appliqué');
    console.log('SHOT theme-slate');
    await wait(400);
    for (const t of ['honey', 'sage', 'terracotta', 'ocean', 'bordeaux', 'lagoon']) { App.applyTheme(t); await App.go('dashboard'); await wait(200); console.log('SHOT theme-' + t); await wait(400); }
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
    if (App.$('#view [data-sec-btn="display"], #view [data-sec-btn="mailboxes"], #view [data-sec-btn="replies"]')) throw new Error('les anciens onglets Affichage / Boîtes mail / Réponses existent encore');
    if (!App.$('#view [data-sec="general"] [data-zoom]')) throw new Error('le panneau Affichage n’est pas dans Général');
    App.$('#view [data-sec-btn="mails"]').click();
    if (App.$('#view [data-sec="mails"]').hidden) throw new Error('la catégorie ne s’affiche pas');
    if (!App.$('#view [data-sec="mails"] [data-add-acc]') || !App.$('#view [data-sec="mails"] [data-go-templates]')) throw new Error('l’onglet Mails ne regroupe pas boîtes mail et réponses');
    App.$('#view [data-go-templates]').click();
    await wait(300);
    if (App.current !== 'templates') throw new Error('le lien n’ouvre pas les modèles de réponses');
    if (App.$('.nav-item[data-view="templates"]')) throw new Error('Modèles de réponses est encore dans le menu');
  }]);
})();
