/* Suivi des mails : dossiers (reçus, envoyés, archives, spam), catégories, prise en charge, notes. */
(function () {
  const { esc } = App;
  const state = { reading: false, listTop: 0, box: 'inbox', cat: 'all', who: '', noteOpen: false, q: '', account: '', selected: null, mails: [], sent: [], selectedSent: null, clientNames: new Map(), multi: new Set(), anchor: null };

  // Une boîte mail est « connectée » sur ce PC quand son mot de passe (ou sa connexion Microsoft) y est enregistré.
  App.mailConnected = () => (App.settings.accounts || []).some((a) => a.enabled !== false && (a.hasPassword || a.msConnected || a.demo));
  // Pages Mails et Dossiers sans boîte mail : un message et un bouton vers les réglages, au centre de la page.
  App.mailGate = (el, what) => {
    if (App.mailConnected()) return false;
    el.classList.remove('mail-page');
    const some = (App.settings.accounts || []).length;
    el.innerHTML = `
      <div class="mail-gate">
        <div class="mail-gate-ic">${App.icon('mail')}</div>
        <h2>${some ? 'Boîte mail à connecter sur ce PC' : 'Aucune boîte mail connectée'}</h2>
        <p>${some ? `Saisissez le mot de passe de la boîte mail dans les paramètres pour afficher ${what}.` : `Connectez la boîte mail de l’hôtel pour afficher ${what}.`}</p>
        <button type="button" class="btn btn-primary" data-gate-settings>${App.icon('settings')} Paramètres des mails</button>
      </div>`;
    el.querySelector('[data-gate-settings]').addEventListener('click', () => App.openSettings('mails'));
    return true;
  };

  App.loadMails = async () => {
    state.mails = await App.call('mail:list');
    state.mails.sort((a, b) => (a.date < b.date ? 1 : -1));
    return state.mails;
  };
  App.mailsCache = () => state.mails;
  // Mails de la boîte de réception (hors archives et spam).
  App.inboxMails = () => state.mails.filter((m) => !m.box);
  // Ouvre un mail précis (ex. depuis un dossier client) : filtres remis à zéro.
  // Ouvre un mail envoyé (ex. depuis un dossier client), dans le dossier « Envoyés ».
  App.openSent = (id) => {
    Object.assign(state, { box: 'sent', cat: 'all', q: '', account: '', selectedSent: id, reading: true });
    return App.go('mails');
  };
  // ---------- Gérer les spams : expéditeurs bloqués, déblocage, blocage ----------
  App.openSpamManager = async () => {
    await App.loadSettings();
    const addr = (a) => String(a || '').trim().toLowerCase();
    const matches = (entry, from) => {
      const f = addr(from);
      if (!entry.startsWith('@')) return f === entry;
      const d = f.slice(f.indexOf('@'));
      return d === entry || d.endsWith('.' + entry.slice(1));
    };
    const spamMails = () => state.mails.filter((m) => m.box === 'spam');
    const body = (root) => {
      const list = App.settings.spamSenders || [];
      // Expéditeurs présents dans Spam, mais pas encore bloqués.
      const loose = new Map();
      for (const m of spamMails()) {
        const f = addr(m.from);
        if (f && !list.some((e) => matches(e, f))) loose.set(f, (loose.get(f) || 0) + 1);
      }
      root.querySelector('[data-spm-list]').innerHTML = list.length ? list.map((e) => {
        const n = spamMails().filter((m) => matches(e, m.from)).length;
        return `<div class="spm-row">
          <span class="spm-ic">${App.icon(e.startsWith('@') ? 'globe' : 'user')}</span>
          <span class="grow"><b class="ellipsis">${esc(e)}</b><span class="small muted">${e.startsWith('@') ? 'Domaine entier · ' : ''}${n ? `${n} mail${n > 1 ? 's' : ''} dans Spam` : 'aucun mail dans Spam'}</span></span>
          <button type="button" class="btn btn-sm" data-spm-unblock="${esc(e)}">${App.icon('x')} Débloquer</button>
        </div>`;
      }).join('') : '<div class="spm-empty">Aucun expéditeur bloqué pour l’instant.</div>';
      root.querySelector('[data-spm-loose]').innerHTML = loose.size ? `
        <div class="bulk-label">Dans le dossier Spam, pas encore bloqués</div>
        ${[...loose].sort((a, b) => b[1] - a[1]).map(([f, n]) => `<div class="spm-row">
          <span class="spm-ic">${App.icon('mail')}</span>
          <span class="grow"><b class="ellipsis">${esc(f)}</b><span class="small muted">${n} mail${n > 1 ? 's' : ''} dans Spam</span></span>
          <button type="button" class="btn btn-sm" data-spm-block="${esc(f)}">${App.icon('shield-alert')} Bloquer</button>
        </div>`).join('')}` : '';
      root.querySelector('[data-spm-count]').textContent = list.length ? `${list.length} bloqué${list.length > 1 ? 's' : ''}` : '';
    };
    await App.modal({
      title: 'Gérer les spams', wide: true, cls: 'spam-modal', cancelLabel: 'Fermer',
      html: `
        <p class="small muted" style="margin:0 0 12px">Les mails des expéditeurs bloqués vont directement dans <b>Spam</b> (aussi dans la boîte mail), sans notification.
          Débloquer un expéditeur ne déplace pas ses mails déjà dans Spam : utilisez « Remettre dans la boîte de réception » pour ceux qui vous intéressent.</p>
        <div class="spam-add">
          <input type="text" data-spm-new placeholder="Bloquer une adresse (pub@exemple.fr) ou un domaine entier (@exemple.fr)">
          <button type="button" class="btn btn-primary" data-spm-add>${App.icon('plus')} Bloquer</button>
        </div>
        <div class="bulk-label spm-title">Expéditeurs bloqués <span data-spm-count></span></div>
        <div class="spm-list" data-spm-list></div>
        <div class="spm-list spm-loose" data-spm-loose></div>`,
      onOpen(root) {
        body(root);
        const refresh = async (msg) => { await App.loadSettings(); body(root); if (msg) App.toast(msg, 'ok'); };
        const add = async () => {
          const input = root.querySelector('[data-spm-new]');
          const v = input.value.trim();
          if (!v) return;
          const added = await App.call('spam:block', v.includes('@') ? v : '@' + v);
          if (!added) return App.toast('Adresse non valide, ou déjà bloquée', 'error');
          input.value = '';
          refresh(`${added} bloqué`);
        };
        root.querySelector('[data-spm-add]').addEventListener('click', add);
        root.querySelector('[data-spm-new]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
        root.addEventListener('click', async (e) => {
          const un = e.target.closest('[data-spm-unblock]');
          if (un) { await App.call('spam:unblock', un.dataset.spmUnblock); return refresh(`${un.dataset.spmUnblock} n’est plus bloqué`); }
          const bl = e.target.closest('[data-spm-block]');
          if (bl) { await App.call('spam:block', bl.dataset.spmBlock); return refresh(`${bl.dataset.spmBlock} bloqué`); }
        });
      },
    });
    App.refreshIf('mails', 'settings');
  };

  App.openMail = (id) => {
    // Le mail peut être dans les archives ou les spams : on ouvre son dossier.
    const mail = state.mails.find((m) => m.id === id);
    const box = mail ? boxOf(mail) : 'inbox';
    Object.assign(state, { box, cat: 'all', who: '', q: '', account: '', selected: id, noteOpen: false, reading: true });
    state.multi.clear();
    return App.go('mails');
  };

  // Sections de la page Mails : les quatre obligatoires, et celles créées par l'équipe (réglage partagé « mailSections »).
  // Un mail rangé dans une section créée reste dans la boîte de réception du serveur : seul l'affichage change (champ « section »).
  const BOXES = [
    ['inbox', 'Boîte de réception', 'inbox'],
    ['sent', 'Envoyés', 'send'],
    ['spam', 'Spam', 'shield-alert'],
    ['trash', 'Corbeille', 'trash-2'],
  ];
  // Archives n'est plus une section : elle ne s'affiche, en dernier, que tant qu'il reste des mails archivés auparavant.
  const OLD_ARCHIVE = ['archive', 'Archives', 'archive'];
  const LAST = ['sent', 'spam', 'trash']; // toujours en dernier, en bas du menu
  const isLast = (id) => LAST.includes(id);
  const isFixed = (id) => id === 'archive' || BOXES.some((b) => b[0] === id);
  const customs = () => (App.settings.mailSections || []).filter((s) => !isFixed(s.id));
  // Toutes les sections, dans l'ordre choisi : [id, nom, pictogramme].
  const sections = () => {
    const saved = (App.settings.mailSections || []).filter((s) => s.id !== 'archive').map((s) => {
      const [, name, icon] = BOXES.find((b) => b[0] === s.id) || [s.id, s.name, 'folder'];
      return [s.id, name, s.icon || icon];
    });
    const all = [...saved, ...BOXES.filter((b) => !saved.some((s) => s[0] === b[0])), ...(state.mails.some((m) => m.box === 'archive') ? [OLD_ARCHIVE] : [])];
    return [...all.filter(([id]) => !isLast(id)), ...LAST.map((id) => all.find((x) => x[0] === id))];
  };
  // Section supprimée : ses mails reviennent d'eux-mêmes dans la boîte de réception.
  const boxOf = (m) => m.box || (m.section && customs().some((s) => s.id === m.section) ? m.section : 'inbox');
  // Reçus ou section créée : mails de la boîte de réception, avec les mêmes actions.
  const isInbox = (box) => box === 'inbox' || !isFixed(box);
  const inBox = (m, box) => boxOf(m) === box;
  const sectionOptions = (cur) => [['', 'Boîte de réception'], ...customs().map((s) => [s.id, s.name])].map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');

  // Menus « Déplacer vers » : toutes les sections, dans l'ordre choisi, sauf Envoyés et celle où le mail est déjà.
  const moveTargets = (cur) => sections().filter(([id]) => id !== cur && id !== 'sent' && id !== 'archive');
  const moveAct = (id) => (['spam', 'trash'].includes(id) ? id : 'section');

  // Fenêtre « Sections des mails » : créer, renommer, supprimer, déplacer par glisser-déposer.
  App.editMailSections = async () => {
    const row = ([id, name, icon]) => `<div class="staff-row sec-row ${isLast(id) ? 'sec-last' : ''}" draggable="${!isLast(id)}" data-sec-id="${esc(id)}" data-sec-icon="${esc(icon)}">
        <span class="sc-grip" ${isLast(id) ? '' : 'title="Glisser pour déplacer"'}>${App.icon('grip-vertical')}</span><button type="button" class="icon-btn sec-ico" data-sec-pick title="Changer le pictogramme" aria-label="Changer le pictogramme de ${esc(name)}">${App.icon(icon)}</button>
        ${isFixed(id) ? `<span class="grow">${esc(name)}</span><span class="small muted" title="Cette section ne peut pas être supprimée">${App.icon('lock')}</span>`
          : `<input type="text" class="grow" data-sec-name value="${esc(name)}" maxlength="40" aria-label="Nom de la section"><button type="button" class="icon-btn" data-sec-del title="Supprimer la section">${App.icon('trash-2')}</button>`}
      </div>`;
    const saved = await App.modal({
      title: 'Sections des mails', cls: 'sections-modal', submitLabel: 'Enregistrer',
      html: `<p class="small muted" style="margin:0 0 12px">Glissez les sections pour changer leur ordre (Envoyés, Spam et Corbeille restent en bas). Cliquez sur un pictogramme pour le changer. Les sections sont les mêmes sur tous les PC.</p>
        <div class="staff-list" data-sec-list>${sections().filter(([id]) => id !== 'archive').map(row).join('')}</div>
        <div class="spam-add" style="margin:12px 0 0"><input type="text" data-sec-new maxlength="40" placeholder="Nom de la nouvelle section"><button type="button" class="btn" data-sec-add>${App.icon('plus')} Ajouter</button></div>
        <p class="small muted" style="margin:12px 0 0">Si vous supprimez une section, ses mails reviennent dans la boîte de réception.</p>`,
      onOpen(root) {
        const list = root.querySelector('[data-sec-list]');
        const input = root.querySelector('[data-sec-new]');
        const add = () => {
          const name = input.value.trim();
          if (!name) return;
          list.querySelector('.sec-last').insertAdjacentHTML('beforebegin', row(['sec-' + crypto.randomUUID(), name, 'folder']));
          input.value = '';
          input.focus();
        };
        root.querySelector('[data-sec-add]').addEventListener('click', add);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
        list.addEventListener('click', async (e) => {
          const line = e.target.closest('[data-sec-id]');
          if (e.target.closest('[data-sec-del]')) return line.remove();
          if (!e.target.closest('[data-sec-pick]')) return;
          const icon = await App.pickIcon(line.dataset.secIcon);
          if (typeof icon !== 'string' || !icon) return;
          line.dataset.secIcon = icon;
          line.querySelector('[data-sec-pick]').innerHTML = App.icon(icon);
        });
        // Un champ de texte dans une ligne déplaçable : sans ceci, on ne peut pas y sélectionner du texte à la souris.
        list.addEventListener('mousedown', (e) => { const r = e.target.closest('[data-sec-id]'); if (r) r.draggable = !e.target.closest('input') && !isLast(r.dataset.secId); });
        let drag = null;
        list.addEventListener('dragstart', (e) => {
          drag = e.target.closest?.('[data-sec-id]');
          if (!drag) return;
          drag.classList.add('dragging');
          if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag.dataset.secId); }
        });
        list.addEventListener('dragover', (e) => {
          if (!drag) return;
          e.preventDefault();
          const over = e.target.closest('[data-sec-id]');
          if (!over || over === drag) return;
          if (isLast(over.dataset.secId)) return list.insertBefore(drag, list.querySelector('.sec-last'));
          const r = over.getBoundingClientRect();
          list.insertBefore(drag, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
        });
        list.addEventListener('drop', (e) => e.preventDefault());
        list.addEventListener('dragend', () => { drag?.classList.remove('dragging'); drag = null; });
      },
      async onSubmit(root) {
        const pending = root.querySelector('[data-sec-new]').value.trim(); // nom tapé sans cliquer sur « Ajouter »
        const list = [...root.querySelectorAll('[data-sec-id]')].map((r) => ({ id: r.dataset.secId, icon: r.dataset.secIcon, name: r.querySelector('[data-sec-name]')?.value.trim() }));
        if (pending) list.push({ id: 'sec-' + crypto.randomUUID(), name: pending });
        const names = new Set(BOXES.map((b) => b[1].toLowerCase()));
        for (const s of list.filter((x) => !isFixed(x.id))) {
          if (!s.name) { App.toast('Donnez un nom à chaque section', 'error'); return false; }
          if (names.has(s.name.toLowerCase())) { App.toast(`La section « ${s.name} » existe déjà`, 'error'); return false; }
          names.add(s.name.toLowerCase());
        }
        await App.saveSettings({ mailSections: list.map((s) => (isFixed(s.id) ? { id: s.id, icon: s.icon } : s)) });
        return true;
      },
    });
    if (!saved) return;
    App.toast('Sections enregistrées', 'ok');
    App.refreshIf('mails');
  };
  // Filtre de catégorie, valable dans tous les dossiers (Reçus, Envoyés, Archives, Spam, Corbeille).
  // Filtre « Pris en charge par » : '' = tous, '-' = personne, sinon le prénom.
  const whoOk = (m) => !state.who || (state.who === '-' ? !m.assignee : m.assignee === state.who);
  const catIs = (cat, catId) => cat === 'all' || (cat === 'none' ? !App.categories.some((c) => c.id === catId) : catId === cat);
  const catOk = (catId) => catIs(state.cat, catId);
  // Un mail envoyé prend la catégorie du mail auquel il répond.
  const sentCat = (s) => (s.inReplyTo && state.mails.find((m) => m.messageId === s.inReplyTo)?.categoryId) || null;
  function filtered(cat = state.cat) {
    return state.mails.filter((m) =>
      inBox(m, state.box) && catIs(cat, m.categoryId) && whoOk(m) &&
      (!state.account || m.accountId === state.account) &&
      App.match(state.q, m.subject, m.from, m.fromName, m.snippet, m.note, m.assignee));
  }

  // Nombre de mails de chaque type, dans la section ouverte (personne et recherche comprises).
  function catCounts() {
    const ids = (state.box === 'sent' ? sentFiltered('all').map(sentCat) : filtered('all').map((m) => m.categoryId));
    return (cat) => ids.filter((id) => catIs(cat, id)).length;
  }

  // Filtres, à droite de la recherche : type (catégorie) et personne en charge (pas dans Envoyés).
  function filtersHtml() {
    const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
    const count = catCounts();
    const cat = (v, label) => `<option value="${esc(v)}" ${v === state.cat ? 'selected' : ''}><span class="ellipsis">${esc(label)}</span><span class="opt-n" data-n="${esc(v)}">${count(v)}</span></option>`;
    const menu = (key, icon, title, on, options) => `<label class="chip-select ${on ? 'on' : ''}" title="${title}"><span class="chip-label">${App.icon(icon)}</span><select data-filter="${key}" aria-label="${title}"><button type="button"><selectedcontent></selectedcontent>${App.icon('chevron-down')}</button>${options}</select></label>`;
    // L'équipe, plus les personnes qui suivent encore un mail de ce dossier.
    const staff = App.settings.staff || [];
    const names = [...new Set([...staff, ...state.mails.filter((m) => inBox(m, state.box)).map((m) => m.assignee), state.who].filter((n) => n && n !== '-'))];
    const filterOn = state.cat !== 'all' || (state.box !== 'sent' && state.who !== '');
    return `
      ${filterOn ? `<button type="button" class="btn btn-icon" data-reset-filters title="Réinitialiser les filtres" aria-label="Réinitialiser les filtres">${App.icon('funnel-x')}</button>` : ''}
      ${menu('cat', 'tags', 'Filtrer par type', state.cat !== 'all', cat('all', 'Tous les types') + App.categories.filter((c) => c.enabled !== false).map((c) => cat(c.id, c.name)).join('') + cat('none', 'Non classés'))}
      ${state.box === 'sent' ? '' : menu('who', 'user', 'Filtrer par personne en charge', state.who !== '', opt('', 'Tout le monde', state.who) + names.map((n) => opt(n, n === App.me() ? `${n} (moi)` : n, state.who)).join('') + opt('-', 'Personne', state.who))}
      <button type="button" class="btn btn-icon" data-edit-cats title="Modifier les types et leurs mots-clés, reclasser les mails" aria-label="Modifier les types">${App.icon('settings')}</button>`;
  }

  // Colonne de gauche : relève et sections.
  function sideHtml() {
    const acc = (m) => !state.account || m.accountId === state.account;
    const boxCount = {};
    for (const m of state.mails) if (acc(m)) boxCount[boxOf(m)] = (boxCount[boxOf(m)] || 0) + 1;
    const item = ([id, label, icon]) => `<button type="button" class="mbox-item ${state.box === id ? 'on' : ''}" data-b="${esc(id)}">${App.icon(icon)}<span class="grow ellipsis">${esc(label)}</span>${boxCount[id] ? `<span class="n">${boxCount[id]}</span>` : ''}</button>`;
    return `
      <button type="button" class="btn mbox-sync" data-sync title="Relever les nouveaux mails maintenant">${App.icon('refresh-cw')} Actualiser</button>
      <div class="mbox-group" title="Tous les mails, toutes sections comprises"><span class="grow">Mails</span><button type="button" class="icon-btn" data-edit-sections title="Modifier les sections : en créer, les renommer, changer leur ordre">${App.icon('settings')}</button></div>
      ${sections().filter(([id]) => !isLast(id)).map(item).join('')}
      ${App.settings.accounts.length > 1 ? `<div class="mbox-group">Boîte mail</div>
        <select data-account><option value="">Toutes les boîtes</option>${App.settings.accounts.map((a) => `<option value="${a.id}" ${state.account === a.id ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select>` : ''}
      <div class="mbox-last">${sections().filter(([id]) => isLast(id)).map(item).join('')}</div>`;
  }

  function accountName(id) {
    const a = App.settings.accounts.find((x) => x.id === id);
    return a ? a.label : '';
  }

  // Intertitre de date de la liste : Aujourd'hui, Hier, Cette semaine, puis le mois.
  const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
  function groupOf(v) {
    const d = new Date(v);
    if (isNaN(d)) return 'Date inconnue';
    const today = dayStart(new Date());
    const day = dayStart(d);
    if (day >= today) return 'Aujourd’hui';
    if (day >= today - 86400000) return 'Hier';
    if (day >= today - 6 * 86400000) return 'Cette semaine';
    const m = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return m.charAt(0).toUpperCase() + m.slice(1);
  }
  // Heure seule pour aujourd'hui et hier (l'intertitre donne le jour), sinon jour + date.
  function listDate(v) {
    const d = new Date(v);
    if (isNaN(d)) return '';
    if (dayStart(d) >= dayStart(new Date()) - 86400000) return App.fmtTime(d);
    return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  // Liste avec un intertitre à chaque changement de période.
  function grouped(items, row) {
    let last = null;
    return items.map((x) => {
      const g = groupOf(x.date);
      const head = g !== last ? `<div class="mail-group">${esc(g)}</div>` : '';
      last = g;
      return head + row(x);
    }).join('');
  }

  // Pastille aux initiales de l'expéditeur, toujours de la même couleur pour une même adresse.
  const AVATAR_COLORS = ['#da448d', '#318d6d', '#6872db', '#d75656', '#cb5c2e', '#2d8dac', '#bb509f', '#56913c', '#8e56f0', '#3e83dc', '#318982']; // vives, un peu adoucies ; initiales blanches lisibles
  App.avatarHtml = (name, email, cls = '') => {
    const base = String(name || email || '?').replace(/<[^>]*>/g, '').replace(/["'«»]/g, '').trim();
    const words = (name ? base.split(/\s+/) : base.split('@')[0].split(/[._-]+/)).filter((w) => /\p{L}|\d/u.test(w));
    const first = (w) => (w.match(/[\p{L}\d]/u) || ['?'])[0];
    const ini = (words.length > 1 && name ? first(words[0]) + first(words[words.length - 1]) : first(words[0] || '?')).toUpperCase();
    let h = 0;
    // Couleur d'après le nom (comme dans les Dossiers), sinon d'après l'adresse.
    for (const c of String(name || email || base).toLowerCase().trim()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return `<span class="avatar ${cls}" style="background:${AVATAR_COLORS[h % AVATAR_COLORS.length]}" aria-hidden="true">${esc(ini)}</span>`;
  };

  // Nom du dossier client d'une adresse : même vignette (initiales et couleur) que dans la page Dossiers.
  const clientName = (email) => state.clientNames.get(String(email || '').toLowerCase().trim()) || '';

  function listHtml(items) {
    if (!state.mails.length) {
      return `<div class="empty">Aucun mail pour l'instant.<br><br>${App.settings.accounts.length ? 'Cliquez sur « Actualiser ».' : '<button class="btn btn-primary" data-go-settings>Connecter une boîte mail</button>'}</div>`;
    }
    if (!items.length) {
      if (state.q) return '<div class="empty">Aucun mail ne correspond.</div>';
      if (state.box === 'trash') return `<div class="empty">${App.icon('trash-2')}<br>La corbeille est vide.</div>`;
      if (state.box === 'spam') return `<div class="empty">${App.icon('shield-alert')}<br>Aucun spam.<br><span class="small">Un mail indésirable ? Classez-le en spam avec le bouton ${App.icon('shield-alert')}.</span></div>`;
      if (!isFixed(state.box) && !state.mails.some((m) => inBox(m, state.box))) return `<div class="empty">${App.icon('folder')}<br>Aucun mail dans cette section.<br><span class="small">Pour en ranger un : clic droit sur un mail de la boîte de réception, puis « Déplacer vers ».</span></div>`;
      return '<div class="empty">Aucun mail ne correspond.</div>';
    }
    const shown = items.slice(0, 400);
    return grouped(shown, (m) => `<div class="mail-item ${m.id === state.selected && !state.multi.size ? 'active' : ''} ${state.multi.has(m.id) ? 'checked' : ''}" data-id="${esc(m.id)}">
        <span class="mi-pick">${App.avatarHtml(clientName(m.from) || m.fromName, m.from)}<span class="mi-check">${App.icon('check')}</span></span>
        <div class="mi-main">
          <div class="top"><span class="from ellipsis">${esc(m.fromName || m.from)}</span><span class="mi-date nowrap">${listDate(m.date)}</span></div>
          <div class="subj ellipsis">${esc(m.subject)}</div>
        </div>
        <span class="mi-box" data-pick data-box role="checkbox" aria-checked="${state.multi.has(m.id)}" title="Cocher pour sélectionner plusieurs mails">${App.icon('check')}</span>
      </div>`) + (items.length > shown.length ? `<div class="empty small">${items.length - shown.length} mails plus anciens non affichés : affinez la recherche.</div>` : '');
  }

  // Classement par points : le score de chaque catégorie et les mots trouvés (outil de test, « Pourquoi ? »).
  App.rankingHtml = (r) => {
    if (!r?.list?.length) return '';
    return `<div class="rank">${r.list.map((x, i) => `
      <div class="rank-row ${i === 0 && x.score >= r.min ? 'win' : ''}">
        <span class="rank-dot" style="background:${esc(x.color || '#999')}"></span>
        <span class="rank-name">${esc(x.name)}</span>
        <span class="rank-pts">${String(x.score).replace('.', ',')} pt${x.score >= 2 ? 's' : ''}</span>
        <span class="rank-hits">${x.hits.map((h) => `<span class="rank-hit ${h.strong ? 'strong' : ''}" title="${h.strong ? 'Mot fort' : 'Mot normal'} trouvé dans ${esc(h.where)} : ${String(h.points).replace('.', ',')} pt">${h.strong ? App.icon('star') : ''}${esc(h.word)} <small>${esc(h.where)}</small></span>`).join('')}</span>
      </div>`).join('')}
      ${r.list.length && r.list[0].score < r.min ? `<div class="small muted">Il faut au moins ${String(r.min).replace('.', ',')} points pour classer un mail.</div>` : ''}
    </div>`;
  };
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-why]');
    if (!b) return;
    const box = b.parentElement.querySelector('[data-why-box]');
    if (!box.hidden) { box.hidden = true; return; }
    let r;
    try { r = await App.call('classify:explain', b.dataset.why); } catch (err) { return App.toast(err.message, 'error'); }
    box.innerHTML = r.list.length ? App.rankingHtml(r) : '<span class="small muted">Aucun mot-clé de catégorie dans ce mail.</span>';
    box.hidden = false;
  });

  // Date et heure de réception / d'envoi, en haut à droite du mail.
  const mailDate = (v, verb) => {
    const d = new Date(v);
    if (isNaN(d)) return '';
    const day = d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    return `<span class="mail-date" title="${verb} le ${esc(App.fmtDateTime(v))}">${App.icon('clock')} ${esc(day)} · ${App.fmtTime(d)}</span>`;
  };

  // Texte affiché sous la roue de chargement pendant un déplacement.
  const MOVE_LABEL = { archive: 'Rangement dans les Archives…', spam: 'Rangement dans les Spam…', trash: 'Mise à la corbeille…', restore: 'Retour dans la boîte de réception…', purge: 'Suppression définitive…' };

  // Plusieurs mails cochés : actions groupées (prise en charge, catégorie, archiver, spam, supprimer…).
  function bulkHtml() {
    const n = state.multi.size;
    const inbox = isInbox(state.box);
    const catOpts = [{ value: '', label: '— Non classé —' }, ...App.categories.map((c) => ({ value: c.id, label: c.name }))];
    return `
      <div class="bulk">
        <b class="bulk-count">${n} mail${n > 1 ? 's' : ''} sélectionné${n > 1 ? 's' : ''}</b>
        <button type="button" class="btn btn-sm" data-bulk="all">Tout sélectionner</button>
        <button type="button" class="btn btn-sm" data-bulk="clear">${App.icon('x')} Désélectionner</button>
        <span class="spacer"></span>
        ${inbox ? `
        <select data-bulk-f="assignee" aria-label="Pris en charge par"><option value="__" selected disabled>Pris en charge par…</option>${App.staffOptions('', 'Personne')}</select>
        ${customs().length ? `<select data-bulk-f="section" aria-label="Déplacer vers"><option value="__" selected disabled>Déplacer vers…</option>${sectionOptions(null)}</select>` : ''}
        <select data-bulk-f="categoryId" aria-label="Type"><option value="__" selected disabled>Type…</option>${catOpts.map((o) => `<option value="${o.value}">${esc(o.label)}</option>`).join('')}</select>` : ''}
            ${inbox ? `<button type="button" class="btn" data-bulk="spam" title="Bloque aussi les expéditeurs">${App.icon('shield-alert')} Spam</button>
              <button type="button" class="btn btn-danger" data-bulk="trash">${App.icon('trash-2')} Supprimer</button>` : ''}
            ${!inbox ? `<button type="button" class="btn" data-bulk="restore">${App.icon('archive-restore')} Remettre dans la boîte de réception</button>` : ''}
            ${state.box === 'archive' || state.box === 'spam' ? `<button type="button" class="btn btn-danger" data-bulk="trash">${App.icon('trash-2')} Supprimer</button>` : ''}
            ${state.box === 'trash' ? `<button type="button" class="btn btn-danger" data-bulk="purge">${App.icon('trash-2')} Supprimer définitivement</button>` : ''}
      </div>`;
  }

  // En-tête fixe du mail ouvert : retour à la liste, objet, date (toujours visible, même en descendant dans le mail).
  const headHtml = (subject = '', date = '') => `<div class="mail-head mail-top"><button type="button" class="btn" data-back title="Revenir à la liste des mails">${App.icon('arrow-left')} Retour</button><h2>${esc(subject)}</h2>${date}</div>`;
  async function detailHtml(id) {
    if (!id) return '';
    const m = await App.call('mail:get', id);
    if (!m) return headHtml() + '<div class="empty">Mail introuvable.</div>';
    const acc = App.settings.accounts.find((a) => a.id === m.accountId);
    const catOpts = [{ value: '', label: '— Non classé —' }, ...App.categories.map((c) => ({ value: c.id, label: c.name }))];
    const why = m.manual ? 'Classé à la main' : m.matched ? `Mot-clé détecté : ${m.matched}` : 'Aucun mot-clé trouvé';
    const whyBtn = `<button type="button" class="link-btn why-btn" data-why="${esc(m.id)}">Pourquoi ?</button>`;
    const showNote = !!m.note; // les notes déjà écrites restent visibles
    const client = await App.call('clients:byEmail', m.from);
    const BOX_ICON = { archive: 'archive', spam: 'shield-alert', trash: 'trash-2' };
    const BOX_STATE = { archive: '<b>Archivé</b>', spam: 'Classé en <b>spam</b>', trash: 'Dans la <b>corbeille</b>' };
    return `${headHtml(m.subject, mailDate(m.date, 'Reçu'))}
      <div class="mail-scroll" data-scroll>
        ${m.box ? `<div class="box-banner">${App.icon(BOX_ICON[m.box])}<span>${BOX_STATE[m.box]}${m.movedAt ? ' le ' + App.fmtDateTime(m.movedAt) : ''}${m.serverFolder ? ` · dossier « ${esc(m.serverFolder)} » de la boîte mail` : ''}</span></div>` : ''}
        <div class="sender-wrap ${state.metaOpen ? 'open' : ''}" data-meta>
          <div class="sender">
            ${App.avatarHtml(clientName(m.from) || m.fromName, m.from, 'avatar-lg')}
            <div class="sender-txt">
              <div class="sender-name ellipsis">${esc(m.fromName || m.from)}</div>
              ${m.fromName ? `<div class="sender-addr ellipsis">${esc(m.from)}</div>` : ''}
            </div>
            <button type="button" class="meta-toggle" data-meta-toggle title="Afficher le destinataire, la date, la boîte et la catégorie">Détails ${App.icon('chevron-down')}</button>
          </div>
          <div class="meta sender-meta">
            <span class="muted meta-x">À</span><span class="ellipsis meta-x">${esc(m.to)}</span>
            <span class="muted meta-x">Date</span><span class="meta-x">${App.fmtDateTime(m.date)}</span>
            <span class="muted meta-x">Boîte</span><span class="meta-x">${esc(acc ? acc.label : '')}</span>
            <span class="muted meta-x">Catégorie</span><span class="meta-x">${esc(why)} ${whyBtn}<div class="why-box" data-why-box hidden></div></span>
            ${m.replied ? `<span class="muted">Réponse</span><span>${App.icon('reply')} envoyée le ${App.fmtDateTime(m.replied.at)}${m.replied.by ? ' par ' + esc(m.replied.by) : ''}</span>` : ''}
          </div>
        </div>
        ${showNote ? `<div class="note-box" title="Note interne, visible seulement par l'équipe">${App.icon('notebook-pen')}<textarea data-f="note" rows="1" data-autogrow placeholder="Note interne pour l'équipe : rappelé le client, en attente de sa réponse…">${esc(m.note)}</textarea></div>` : ''}
        <div class="mail-body pre"${m.htmlChecked && !m.htmlKey ? '' : ` data-html-kind="mail" data-html-id="${esc(m.id)}"`}>${App.mailBodyHtml(m)}</div>
      </div>
      ${App.attachmentsBar('mail', m.id, m)}
      <div class="mail-actions">
        <div class="mact-row">
          ${m.box === 'trash' ? '' : `<button type="button" class="btn btn-primary" data-act="reply">${App.icon('reply')} Répondre</button>`}
          <span class="spacer"></span>
          ${m.box ? '' : `<div class="menu-wrap">
            <button type="button" class="btn" data-menu>${App.icon('folder')} Déplacer vers ${App.icon('chevron-down')}</button>
            <div class="menu" hidden>
              <div class="menu-title">Déplacer vers</div>
              ${moveTargets(boxOf(m)).map(([id, name, icon]) => `<button type="button" data-act="${moveAct(id)}" data-sec="${esc(id)}" title="${esc(name)}"${id === 'trash' ? ' class="danger"' : ''}>${App.icon(icon)} <span class="ellipsis">${esc(name)}</span></button>`).join('')}
            </div>
          </div>`}
          ${m.box ? '' : `<label class="chip-select" title="Pris en charge par"><span class="chip-label">${App.icon('user')}</span><select data-f="assignee"><button type="button"><selectedcontent></selectedcontent>${App.icon('chevron-down')}</button>${App.staffOptions(m.assignee, 'Personne')}</select></label>
          <label class="chip-select" title="Catégorie — ${esc(why)}"><span class="chip-label">${App.icon('tags')}</span><select data-f="categoryId"><button type="button"><selectedcontent></selectedcontent>${App.icon('chevron-down')}</button>${catOpts.map((o) => `<option value="${o.value}" ${o.value === (m.categoryId || '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`}
          ${client
            ? `<button type="button" class="btn" data-act="open-client" data-client="${esc(client.id)}" title="Voir le dossier « ${esc(client.name)} »">${App.icon('folder-open')} Voir le dossier</button>`
            : `<button type="button" class="btn" data-act="new-client" title="Créer un dossier client pour cet expéditeur">${App.icon('folder-plus')} Créer un dossier</button>`}
          <button type="button" class="btn" data-act="pdf">${App.icon('file-down')} Télécharger en PDF</button>
          ${m.box && m.box !== 'trash' ? `<button type="button" class="btn btn-danger" data-act="trash">${App.icon('trash-2')} Supprimer</button>` : ''}
          ${m.box ? `<button type="button" class="btn" data-act="restore" title="Remettre ce mail dans la boîte de réception">${App.icon('archive-restore')} Remettre dans la boîte de réception</button>` : ''}
          ${m.box === 'trash' ? `<button type="button" class="btn btn-danger" data-act="purge" title="Effacer ce mail pour de bon">${App.icon('trash-2')} Supprimer définitivement</button>` : ''}
        </div>
      </div>`;
  }

  async function update(id, patch) {
    const updated = await App.call('mail:update', id, patch);
    if (!updated) return;
    const i = state.mails.findIndex((m) => m.id === id);
    if (i >= 0) state.mails[i] = updated;
  }

  // ---------- Pièces jointes ----------
  const ATT_TYPES = [
    [/\.(pdf)$/i, 'file-text'], [/\.(jpe?g|png|gif|webp|bmp|heic|tiff?)$/i, 'file-image'], [/\.(xlsx?|xlsm|csv|ods)$/i, 'file-spreadsheet'],
    [/\.(zip|rar|7z|gz|tar)$/i, 'file-archive'], [/\.(mp3|wav|m4a|ogg)$/i, 'file-audio'], [/\.(mp4|mov|avi|mkv|webm)$/i, 'file-video'],
    [/\.(docx?|odt|rtf|txt|pptx?|odp|ics|eml)$/i, 'file-text'],
  ];
  App.fileIcon = (name) => (ATT_TYPES.find(([re]) => re.test(name || '')) || [null, 'file'])[1];
  App.fmtSize = (b) => (!b ? '' : b < 1024 ? `${b} o` : b < 1048576 ? `${Math.round(b / 1024)} Ko` : `${(b / 1048576).toFixed(1).replace('.', ',')} Mo`);
  const extOf = (n) => (String(n).match(/\.([a-z0-9]{1,5})$/i) || [, ''])[1].toUpperCase();
  // Pièces jointes d'un mail, liste complète (dans la fenêtre « Toutes les pièces jointes ») :
  // un clic affiche l'aperçu (en mémoire : rien n'est enregistré sur le PC).
  const attListHtml = (kind, id, item) => {
    const names = item?.attachments || [];
    const meta = item.attMeta || [];
    return `<div class="att-strip" data-att-kind="${kind}" data-att-id="${esc(id)}">
      <div class="att-list">${names.map((n, i) => `
        <div class="att-card" data-att-i="${i}" data-att-name="${esc(n)}">
          <button type="button" class="att-open" data-att-open title="Ouvrir « ${esc(n)} »">
            <span class="att-ico">${App.icon(App.fileIcon(n))}</span>
            <span class="att-txt"><span class="att-name">${esc(n)}</span><span class="att-size">${[extOf(n), App.fmtSize(meta[i]?.size)].filter(Boolean).join(' · ')}</span></span>
          </button>
        </div>`).join('')}</div>
    </div>`;
  };
  // Barre compacte, fixée en bas du mail (sous le texte, au-dessus des boutons) : une pastille par fichier
  // (un clic l'ouvre) et « Voir toutes les pièces jointes » pour la liste complète.
  App.attachmentsHtml = (kind, id, item) => {
    const names = item?.attachments || [];
    if (!names.length) return '';
    const meta = item.attMeta || [];
    return `<div class="att-strip att-bar" data-att-kind="${kind}" data-att-id="${esc(id)}">
      <span class="att-bar-n" title="${names.length} pièce${names.length > 1 ? 's' : ''} jointe${names.length > 1 ? 's' : ''}">${App.icon('paperclip')}${names.length}</span>
      <div class="att-chips">${names.map((n, i) => `
        <div class="att-card att-chip" data-att-i="${i}" data-att-name="${esc(n)}">
          <button type="button" class="att-open" data-att-open title="Ouvrir « ${esc(n)} »${meta[i]?.size ? ` (${App.fmtSize(meta[i].size)})` : ''}">
            <span class="att-ico">${App.icon(App.fileIcon(n))}</span><span class="att-name">${esc(n)}</span>
          </button>
        </div>`).join('')}</div>
      <button type="button" class="btn btn-sm att-all" data-att-all>${App.icon('eye')} Voir toutes les pièces jointes</button>
    </div>`;
  };
  App.showAllAttachments = (kind, id, item) => App.modal({
    title: `${item.attachments.length} pièce${item.attachments.length > 1 ? 's' : ''} jointe${item.attachments.length > 1 ? 's' : ''}`,
    wide: true, cls: 'att-modal', cancelLabel: '', submitLabel: 'Fermer', onSubmit: () => true,
    html: `<div class="small muted att-modal-hint">Cliquez sur un PDF, une image ou un texte pour l’afficher. Par sécurité, rien n’est enregistré sur ce PC et les autres fichiers ne s’ouvrent pas.</div>${attListHtml(kind, id, item)}`,
  });
  // Les mails affichés sont gardés ici pour retrouver leurs pièces jointes au clic sur « Voir toutes ».
  const attItems = new Map();
  App.attachmentsBar = (kind, id, item) => { if (item?.attachments?.length) attItems.set(`${kind}:${id}`, item); return App.attachmentsHtml(kind, id, item); };
  document.addEventListener('click', (e) => {
    const all = e.target.closest('[data-att-all]');
    if (!all) return;
    const bar = all.closest('.att-bar');
    const item = attItems.get(`${bar.dataset.attKind}:${bar.dataset.attId}`);
    if (item) App.showAllAttachments(bar.dataset.attKind, bar.dataset.attId, item);
  });
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-att-open]');
    const strip = btn?.closest('.att-strip');
    if (!strip) return;
    const names = [...strip.querySelectorAll('.att-card')].map((c) => c.dataset.attName);
    App.viewAttachments(strip.dataset.attKind, strip.dataset.attId, names, Number(btn.closest('.att-card').dataset.attI));
  });

  // ---------- Fenêtre de réponse (envoi depuis l'application) ----------
  // ---------- Fenêtre d'écriture d'un mail (réponse ou nouveau mail) ----------
  // opts : { title, to, subject, firstName, quote, accounts, send(draft), sentToast, after() }
  App.composeMail = async (opts) => {
    const templates = await App.db.list('templates');
    const { to = '', subject = '', firstName = '', quote = '' } = opts;
    const blank = `Bonjour${firstName ? ' ' + firstName : ''},\n\n\n\n${App.signature()}`;
    // Signature mise en forme (Paramètres → Mails) : le message vierge la reprend avec son gras, son italique…
    const blankHtml = App.settings.signatureHtml
      ? `<div>Bonjour${firstName ? ' ' + esc(firstName) : ''},</div><div><br></div><div><br></div><div><br></div>${App.settings.signatureHtml}` : '';
    let editor;
    const banner = await App.call('banner:get');
    const header = await App.call('banner:get', 'header');
    const accounts = opts.accounts ? App.settings.accounts : [];
    let sent = false;
    let files = []; // { path, name, size }
    const MAX_SEND = 20 * 1024 * 1024;

    const toggle = (key, label, checked, extra = '') => `<label class="cz-toggle"><input type="checkbox" data-c="${key}" ${checked ? 'checked' : ''}><span class="cz-switch"></span><span>${label}</span>${extra}</label>`;
    await App.modal({
      title: opts.title || 'Nouveau mail', wide: true, cls: 'compose-modal', submitLabel: 'Envoyer',
      html: `
        <div class="compose cz">
          <div class="cz-fields">
            ${accounts.length > 1 ? `<label class="cz-row"><span class="cz-label">De</span><select data-c="account">${accounts.map((x) => `<option value="${esc(x.id)}">${esc(x.label)} — ${esc(x.user)}</option>`).join('')}</select></label>` : ''}
            <label class="cz-row"><span class="cz-label">À</span><input type="email" data-c="to" value="${esc(to)}" required placeholder="adresse@exemple.fr">
              <button type="button" class="cz-cc-btn" data-cc-btn>Cc</button></label>
            <label class="cz-row" data-cc-row hidden><span class="cz-label">Cc</span><input type="text" data-c="cc" placeholder="autre@exemple.fr (facultatif)"></label>
            ${/no-?reply|ne-pas-repondre|donotreply/i.test(to) ? `<div class="cz-warn">${App.icon('triangle-alert')}<span>Cette adresse n’accepte généralement pas les réponses (envoi automatique). Pour une réservation Booking, Expedia…, répondez plutôt via leur extranet.</span></div>` : ''}
            <label class="cz-row"><span class="cz-label">Objet</span><input type="text" data-c="subject" value="${esc(subject)}" required placeholder="Objet du mail" class="cz-subject"></label>
          </div>
          <div class="cz-tools">
            ${App.editorToolbarHtml()}
            <label class="cz-tpl" title="Partir d'un modèle de réponse">${App.icon('file-text')}<select data-c="tpl"><button type="button"><selectedcontent></selectedcontent>${App.icon('chevron-down')}</button>
              <option value="">Modèle…</option>
              ${templates.map((t) => `<option value="${t.id}">${esc(t.group ? t.group + ' — ' : '')}${esc(t.name)}</option>`).join('')}
            </select></label>
            <button type="button" class="cz-attach" data-attach title="Joindre des fichiers (ou glissez-les dans la fenêtre)">${App.icon('paperclip')} Joindre</button>
          </div>
          <div class="cz-body">
            ${header ? `<img class="cz-head-img" data-c="headimg" src="${header}" alt="En-tête de l’hôtel">` : ''}
            <div data-c="text"></div>
            ${banner ? `<img class="cz-foot-img" data-c="footimg" src="${banner}" alt="Pied de page de l’hôtel">` : ''}
          </div>
          <div class="cz-files" data-c="files" hidden></div>
          <div class="cz-drop" data-c="drop">${App.icon('paperclip')}<span>Déposez les fichiers pour les joindre au mail</span></div>
          <div class="cz-hint" data-c="hint"></div>
          <div class="send-blocked" data-c="error" hidden></div>
          <div class="cz-options">
            ${banner || header ? toggle('banner', header && banner ? 'En-tête et pied de page' : header ? 'En-tête de l’hôtel' : 'Pied de page de l’hôtel', true,
              `${header ? `<img class="cz-banner" src="${header}" alt="" title="En-tête">` : ''}${banner ? `<img class="cz-banner" src="${banner}" alt="" title="Pied de page">` : ''}`) : ''}
            ${quote ? toggle('quote', 'Joindre le message d’origine', true) : ''}
          </div>
        </div>`,
      onOpen(body) {
        const $ = (k) => body.querySelector(`[data-c="${k}"]`);
        editor = App.mountEditor($('text'), blank, body.querySelector('[data-rte-bar]'), blankHtml ? { html: blankHtml } : {});
        // En-tête et pied de page visibles dans le mail en cours d'écriture, comme le client les recevra.
        $('banner')?.addEventListener('change', (e) => {
          for (const k of ['headimg', 'footimg']) if ($(k)) $(k).hidden = !e.target.checked;
        });
        body.querySelector('[data-cc-btn]').addEventListener('click', (e) => {
          body.querySelector('[data-cc-row]').hidden = false;
          e.target.hidden = true;
          $('cc').focus();
        });
        const refreshHint = () => {
          const missing = App.missingVars(editor.get());
          $('hint').innerHTML = missing.length ? `${App.icon('info')} À compléter avant l'envoi : ${missing.map(esc).join(', ')} — les dates se choisissent en cliquant sur le bouton calendrier.` : '';
          if (!missing.length) { $('error').hidden = true; editor.highlightMissing(false); }
        };
        $('tpl').addEventListener('change', (e) => {
          const t = templates.find((x) => x.id === e.target.value);
          if (t) {
            const filled = App.templateText(t, { nom: firstName, email: $('to').value.trim() });
            if (filled.html) editor.setHtml(filled.html); else editor.set(filled.body); // garde la mise en forme du modèle
            if (!$('subject').value.trim() && filled.subject) $('subject').value = filled.subject;
          } else if (blankHtml) editor.setHtml(blankHtml); else editor.set(blank);
          refreshHint();
        });
        // Pièces jointes : liste, total, suppression.
        const drawFiles = () => {
          const total = files.reduce((n, f) => n + f.size, 0);
          $('files').hidden = !files.length;
          $('files').innerHTML = files.map((f, i) => `
            <span class="cz-file" title="${esc(f.path)}">${App.icon(App.fileIcon(f.name))}<span class="ellipsis">${esc(f.name)}</span><small>${App.fmtSize(f.size)}</small>
              <button type="button" data-file-del="${i}" title="Retirer">${App.icon('x')}</button></span>`).join('')
            + (total > MAX_SEND ? `<span class="cz-file-warn">${App.icon('triangle-alert')} ${App.fmtSize(total)} : trop lourd (20 Mo au maximum)</span>` : '');
        };
        const addFiles = (list) => {
          for (const f of list) if (f && !files.some((x) => x.path === f.path)) files.push(f);
          drawFiles();
        };
        body.querySelector('[data-attach]').addEventListener('click', async () => addFiles(await App.call('att:pick')));
        $('files').addEventListener('click', (e) => {
          const d = e.target.closest('[data-file-del]');
          if (d) { files.splice(Number(d.dataset.fileDel), 1); drawFiles(); }
        });
        // Glisser-déposer des fichiers depuis l'explorateur Windows.
        const modal = body.closest('.modal') || body;
        let depth = 0;
        const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
        modal.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; modal.classList.add('cz-dragging'); }, true);
        modal.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); }, true);
        modal.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; if (--depth <= 0) { depth = 0; modal.classList.remove('cz-dragging'); } }, true);
        modal.addEventListener('drop', async (e) => {
          if (!hasFiles(e)) return;
          e.preventDefault(); e.stopPropagation();
          depth = 0; modal.classList.remove('cz-dragging');
          const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile?.(f)).filter(Boolean);
          if (paths.length) addFiles(await App.call('att:stat', paths));
        }, true);
        body.drawFiles = drawFiles;
        $('text').addEventListener('input', refreshHint);
        $('text').addEventListener('click', () => setTimeout(refreshHint, 400));
        setTimeout(() => {
          if (opts.focusTemplate) $('tpl').focus();
          else if (!subject) $('subject').focus();
          else editor.focusAfter();
        }, 50);
      },
      async onSubmit(body, form) {
        const $ = (k) => body.querySelector(`[data-c="${k}"]`);
        const msg = editor.get();
        const missing = App.missingVars(msg);
        if (missing.length) {
          // Envoi bloqué : message explicite dans la fenêtre, le mail reste ouvert.
          $('error').innerHTML = `${App.icon('triangle-alert')}<div><b>Envoi impossible : des variables n’ont pas été remplacées.</b><br>
            Complétez ou supprimez dans le message : ${missing.map((v) => `<button type="button" class="var-chip" data-flash="${esc(v)}" title="Montrer dans le message">${esc(v)}</button>`).join(' ')}</div>`;
          $('error').hidden = false;
          // Un clic sur une variable du message d'erreur la fait clignoter dans le message.
          $('error').onclick = (e) => {
            const chip = e.target.closest('[data-flash]');
            if (chip) editor.flashVars([chip.dataset.flash]);
          };
          editor.highlightMissing(true);
          $('error').scrollIntoView({ block: 'nearest' });
          editor.flashVars(missing);
          return false;
        }
        if (files.reduce((n, f) => n + f.size, 0) > MAX_SEND) {
          $('error').innerHTML = `${App.icon('triangle-alert')}<div><b>Pièces jointes trop lourdes.</b><br>20 Mo au maximum par mail : retirez un fichier ou envoyez-le dans un second mail.</div>`;
          $('error').hidden = false;
          return false;
        }
        const btn = form.querySelector('[type=submit]');
        btn.disabled = true;
        btn.textContent = files.length ? 'Envoi des pièces jointes…' : 'Envoi…';
        try {
          await opts.send({
            to: $('to').value.trim(), cc: $('cc').value.trim(), subject: $('subject').value.trim(),
            text: msg, html: editor.html(), quote: $('quote')?.checked ? quote.trimStart() : '', withBanner: !!$('banner')?.checked,
            accountId: $('account')?.value || '', by: App.me(),
            files: files.map((f) => f.path),
          });
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Envoyer';
          throw err;
        }
        sent = true;
        App.toast(opts.sentToast || 'Mail envoyé', 'ok');
      },
    });
    if (sent && opts.after) opts.after();
    return sent;
  };

  async function composeReply(m, focusTemplate) {
    // Le texte d'origine est relu sur le serveur ; s'il n'est plus disponible, la réponse part sans citation.
    if (m.light) try { m = await App.call('mail:full', m.id); } catch (_) { App.toast('Texte d’origine indisponible : il ne sera pas cité dans la réponse', 'error'); }
    const quote = `\n\n-------- Message d'origine --------\nDe : ${m.fromName ? m.fromName + ' ' : ''}<${m.from}>\nDate : ${App.fmtDateTime(m.date)}\nObjet : ${m.subject}\n\n`
      + String(m.text || '').slice(0, 8000).split('\n').map((l) => '> ' + l).join('\n');
    return App.composeMail({
      title: 'Répondre', focusTemplate,
      to: m.replyTo || m.from,
      subject: /^re\s*:/i.test(m.subject) ? m.subject : 'RE: ' + m.subject,
      firstName: (m.fromName || '').trim(),
      quote,
      send: (draft) => App.call('mail:send', m.id, draft),
      sentToast: 'Réponse envoyée',
      after: () => App.refreshIf('mails'),
    });
  }

  function webmailUrl(m, acc) {
    if (acc?.provider === 'gmail') {
      return m.messageId ? `https://mail.google.com/mail/u/0/#search/rfc822msgid:${encodeURIComponent(m.messageId)}` : 'https://mail.google.com/';
    }
    if (acc?.provider === 'outlook') return /@(outlook|hotmail|live|msn)\./i.test(acc.user) ? 'https://outlook.live.com/mail/' : 'https://outlook.office.com/mail/';
    return null;
  }

  // ---------- Mails envoyés (dossier « Envoyés » de chaque boîte) ----------
  const sentFiltered = (cat = state.cat) => state.sent.filter((s) => (!state.account || s.accountId === state.account) && catIs(cat, sentCat(s))
    && App.match(state.q, s.subject, s.to, s.toName, s.snippet));

  function sentListHtml(items) {
    if (!items.length) {
      return `<div class="empty">${state.sent.length ? 'Aucun mail envoyé ne correspond.' : 'Aucun mail envoyé pour l’instant.<br><span class="small">Les mails du dossier « Envoyés » de la boîte apparaissent ici après chaque relève.</span>'}</div>`;
    }
    return grouped(items.slice(0, 400), (s) => `
      <div class="mail-item ${s.id === state.selectedSent ? 'active' : ''}" data-id="${esc(s.id)}">
        ${(() => { const to = (String(s.to).match(/[^\s<>,"]+@[^\s<>,"]+/) || [s.to])[0]; return App.avatarHtml(clientName(to) || (s.toName && !s.toName.includes('@') ? s.toName : ''), to); })()}
        <div class="mi-main">
          <div class="top"><span class="from ellipsis">${esc(s.toName || s.to)}</span><span class="mi-date nowrap">${listDate(s.date)}</span></div>
          <div class="subj ellipsis">${esc(s.subject)}</div>
        </div>
      </div>`);
  }

  async function sentDetailHtml(id) {
    if (!id) return '';
    const s = await App.call('sent:get', id);
    if (!s) return headHtml() + '<div class="empty">Mail introuvable.</div>';
    const acc = App.settings.accounts.find((a) => a.id === s.accountId);
    return `${headHtml(s.subject, mailDate(s.date, 'Envoyé'))}
      <div class="mail-scroll" data-scroll>
        <div class="meta">
          <span class="muted">À</span><span>${esc(s.to)}</span>
          ${s.cc ? `<span class="muted">Cc</span><span>${esc(s.cc)}</span>` : ''}
          <span class="muted">Date</span><span>${App.fmtDateTime(s.date)}</span>
          <span class="muted">Boîte</span><span>${esc(acc ? acc.label : '')} · ${esc(s.folder || '')}</span>
        </div>
        <div class="mail-body pre"${s.htmlChecked && !s.htmlKey ? '' : ` data-html-kind="sent" data-html-id="${esc(s.id)}"`}>${App.mailBodyHtml(s)}</div>
      </div>
      ${App.attachmentsBar('sent', s.id, s)}`;
  }

  // Pour les tests : choisit une valeur dans un menu de filtre.
  const pick = (key, value) => { const x = App.$(`#view [data-filter="${key}"]`); x.value = value; x.dispatchEvent(new Event('change', { bubbles: true })); };
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['sans boîte mail', async () => {
    const saved = App.settings.accounts;
    try {
      for (const [list, label] of [[[], 'aucune boîte'], [[{ id: 'x', label: 'X', user: 'x@x.fr', enabled: true }], 'mot de passe absent']]) {
        App.settings.accounts = list;
        for (const page of ['mails', 'clients']) {
          await App.go(page);
          const gate = App.$('#view .mail-gate');
          if (!gate) throw new Error(`${page} (${label}) : le message n’apparaît pas`);
          if (App.$('#view .mail-item, #view .mlist-head')) throw new Error(`${page} (${label}) : la liste reste visible`);
          const r = gate.getBoundingClientRect(), v = App.$('#view').getBoundingClientRect();
          if (Math.abs((r.top + r.bottom) / 2 - (v.top + v.bottom) / 2) > 60) throw new Error(`${page} : message pas centré`);
          console.log(`SHOT gate-${page}`);
          await new Promise((res) => setTimeout(res, 300));
        }
      }
      App.$('#view [data-gate-settings]').click();
      await new Promise((res) => setTimeout(res, 300));
      if (App.current !== 'settings') throw new Error('le bouton n’ouvre pas les paramètres');
    } finally {
      App.settings.accounts = saved;
    }
  }]);

  App.extraSelftests.push(['mail en grand', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    Object.assign(state, { box: 'inbox', cat: 'all', who: '', q: '', selected: null, reading: false });
    state.multi.clear();
    await App.go('mails');
    const shown = (q) => !!App.$('#view ' + q)?.offsetHeight;
    if (!shown('.mail-list-card') || shown('.mail-detail')) throw new Error('la liste n’est pas seule au départ');
    console.log('SHOT grand-liste'); await wait(400);
    App.$('#view .mail-item').click(); await wait(400);
    if (shown('.mail-list-card') || !shown('.mail-detail .mail-body')) throw new Error('le mail ne remplace pas la liste');
    console.log('SHOT grand-mail'); await wait(400);
    App.$('#view [data-back]').click(); await wait(100);
    if (!shown('.mail-list-card') || shown('.mail-detail')) throw new Error('« Retour » ne revient pas à la liste');
    App.$('#view .mail-item [data-box]').click(); await wait(200);
    if (!shown('.mail-list-card') || !shown('[data-bulk-bar] .bulk')) throw new Error('la barre de sélection ne s’affiche pas');
    console.log('SHOT grand-selection'); await wait(400);
    App.$('#view [data-bulk="clear"]').click(); await wait(100);
    App.$('#view [data-b="sent"]').click(); await wait(300);
    App.$('#view .mail-item').click(); await wait(300);
    if (shown('.mail-list-card') || !shown('.mail-detail .mail-body')) throw new Error('le mail envoyé ne s’affiche pas en grand');
    App.$('#view [data-back]').click(); await wait(100);
    App.$('#view [data-b="inbox"]').click(); await wait(300);
  }]);
  App.extraSelftests.push(['sections des mails', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    state.box = 'inbox'; state.cat = 'all'; state.who = ''; state.q = ''; state.selected = null; state.multi.clear();
    await App.go('mails');
    const order = () => App.$$('#view [data-b]').map((b) => b.querySelector('.grow').textContent).join(',');
    if (order() !== 'Boîte de réception,Archives,Envoyés,Spam,Corbeille') throw new Error('ordre de départ : ' + order());
    App.$('#view [data-edit-sections]').click();
    await wait(250);
    const box = App.$('.sections-modal [data-sec-list]');
    if (box.querySelectorAll('[data-sec-del]').length) throw new Error('une section obligatoire peut être supprimée');
    App.$('.sections-modal [data-sec-new]').value = 'Groupes <b>';
    App.$('.sections-modal [data-sec-add]').click();
    const rows = box.querySelectorAll('[data-sec-id]');
    rows[1].dispatchEvent(new Event('dragstart', { bubbles: true }));
    rows[0].dispatchEvent(new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY: rows[0].getBoundingClientRect().top + 1 }));
    rows[1].dispatchEvent(new Event('dragend', { bubbles: true }));
    const line = box.querySelector('[data-sec-id="inbox"]');
    line.querySelector('[data-sec-pick]').click();
    await wait(900);
    console.log('SHOT sections-picto'); await wait(500);
    App.$('.icon-modal [data-icon-q]').value = 'rocket';
    App.$('.icon-modal [data-icon-q]').dispatchEvent(new Event('input'));
    await wait(300);
    App.$('.icon-modal [data-icon-name="rocket"]').click();
    await wait(300);
    if (App.$('.icon-modal') || line.dataset.secIcon !== 'rocket' || !App.$('.sections-modal')) throw new Error('le pictogramme ne change pas');
    console.log('SHOT sections-modal');
    await wait(400);
    App.$('.sections-modal [type=submit]').click();
    await wait(500);
    if (order() !== 'Groupes <b>,Boîte de réception,Archives,Envoyés,Spam,Corbeille') throw new Error('section créée ou déplacée : ' + order());
    if ((await App.call('settings:get')).mailSections.find((s) => s.id === 'inbox').icon !== 'rocket' || !App.$('#view [data-b="inbox"] svg').innerHTML.trim()) throw new Error('le pictogramme n’est pas enregistré');
    const id = customs()[0].id;
    const m = state.mails.find((x) => !x.box);
    App.$(`#view .mail-item[data-id="${CSS.escape(m.id)}"]`).click();
    await wait(300);
    if (App.$('#view [data-f="section"]')) throw new Error('le bouton de section est encore en bas du mail');
    App.$('#view [data-menu]').click();
    await wait(100);
    if (App.$('#view .menu .menu-title')?.textContent !== 'Déplacer vers') throw new Error('« Déplacer vers » absent du menu ⋯');
    if (!App.$('#view .mact-row > [data-act="pdf"]')) throw new Error('les boutons du mail manquent');
    console.log('SHOT sections-menu');
    await wait(400);
    App.$('#view [data-menu]').click();
    const row = App.$(`#view .mail-item[data-id="${CSS.escape(m.id)}"]`);
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 420, clientY: 140 }));
    await wait(300);
    const pop = App.$('.pop-menu');
    if (pop?.querySelector('.menu-title')?.textContent !== 'Déplacer vers') throw new Error('« Déplacer vers » absent du clic droit');
    const listed = [...pop.querySelectorAll('.menu-title ~ button')].map((b) => b.textContent.trim()).join(',');
    if (listed !== 'Groupes <b>,Spam,Corbeille') throw new Error('ordre de « Déplacer vers » : ' + listed);
    console.log('SHOT sections-clic-droit');
    await wait(400);
    [...pop.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Groupes <b>').click();
    await wait(300);
    if (App.$(`#view .mail-item[data-id="${CSS.escape(m.id)}"]`)) throw new Error('le mail déplacé est encore dans la boîte de réception');
    App.$(`#view [data-b="${id}"]`).click();
    await wait(300);
    if (App.$$('#view .mail-item').length !== 1 || !App.$(`#view .mail-item[data-id="${CSS.escape(m.id)}"]`)) throw new Error('le mail n’est pas dans sa section');
    App.$('#view .mail-item').click();
    await wait(300);
    if (!App.$('#view [data-act="spam"]') || App.$('#view [data-act="restore"]')) throw new Error('les actions du mail manquent dans une section');
    console.log('SHOT sections');
    await wait(400);
    // Suppression de la section : le mail revient dans la boîte de réception.
    App.$('#view [data-edit-sections]').click();
    await wait(250);
    App.$('.sections-modal [data-sec-del]').click();
    App.$('.sections-modal [type=submit]').click();
    await wait(500);
    if (state.box !== 'inbox' || !App.$(`#view .mail-item[data-id="${CSS.escape(m.id)}"]`)) throw new Error('le mail ne revient pas dans la boîte de réception');
    await update(m.id, { section: '' });
    await App.saveSettings({ mailSections: [] });
  }]);
  App.extraSelftests.push(['filtre « pris en charge par »', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('mails');
    const name = (App.settings.staff || [])[0];
    const m = state.mails.find((x) => !x.box);
    if (!name || !m) return;
    const before = m.assignee || '';
    await update(m.id, { assignee: name });
    state.box = 'inbox'; state.cat = 'all'; state.who = '';
    await App.refresh();
    pick('who', name);
    await wait(250);
    const ids = App.$$('#view [data-list] .mail-item').map((x) => x.dataset.id);
    if (!ids.includes(m.id) || ids.some((id) => state.mails.find((x) => x.id === id)?.assignee !== name)) throw new Error('le filtre par personne ne garde pas seulement ses mails');
    console.log('SHOT mails-who');
    await wait(300);
    pick('who', '-');
    await wait(200);
    if (App.$$('#view [data-list] .mail-item').some((x) => x.dataset.id === m.id)) throw new Error('« Personne » affiche un mail pris en charge');
    state.who = '';
    await update(m.id, { assignee: before });
    await App.refresh();
  }]);
  App.extraSelftests.push(['pièces jointes', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('mails');
    const m = App.mailsCache().find((x) => !x.box);
    const meta = await App.call('test:attachment', m.id);
    await App.loadMails?.();
    await App.openMail(m.id);
    await wait(500);
    // Barre compacte fixée en bas du mail (hors de la zone qui défile), puis toutes les pièces jointes dans une fenêtre.
    const strip = App.$('#view .att-bar');
    if (!strip || !/Facture test\.pdf/.test(strip.textContent)) throw new Error('les pièces jointes ne s’affichent pas dans le mail');
    if (strip.closest('[data-scroll]')) throw new Error('la barre des pièces jointes défile avec le mail');
    const scroller = App.$('#view [data-detail] [data-scroll]');
    if (scroller && strip.getBoundingClientRect().top < scroller.getBoundingClientRect().bottom - 1) throw new Error('la barre des pièces jointes n’est pas sous le texte du mail');
    console.log('SHOT attachments');
    await wait(300);
    strip.querySelector('[data-att-all]').click();
    await wait(300);
    const all = App.$('.att-modal .att-strip');
    if (!all || !/Facture test\.pdf/.test(all.textContent) || all.querySelector('[data-att-save]')) throw new Error('la fenêtre « toutes les pièces jointes » est incomplète');
    if (!/PDF/.test(all.querySelector('.att-size').textContent)) throw new Error('le type du fichier n’est pas indiqué');
    console.log('SHOT attachments-all');
    await wait(300);
    App.$('.att-modal [type=submit]').click();
    await wait(200);
    // Visionneur : PDF, fichier refusé, image, texte, puis fermeture.
    App.$('#view .att-bar [data-att-open]').click();
    const V = (s) => App.$('.viewer ' + s);
    const ready = async () => { for (let n = 0; n < 60 && !V('iframe.ready'); n++) await wait(100); await wait(400); return App.call('test:preview'); };
    let seen = await ready();
    if (!seen.canvas || seen.saved || seen.count !== 1) throw new Error('le PDF ne s’affiche pas : ' + JSON.stringify(seen));
    if (!seen.noNet || !seen.noApp || seen.api !== 'undefinedundefined' || !seen.process) throw new Error('le cadre n’est pas isolé : ' + JSON.stringify(seen));
    if (!/Page 1 \/ \d/.test(V('.viewer-page').textContent)) throw new Error('numéro de page : ' + V('.viewer-page').textContent);
    const zoom = V('.viewer-zoom').textContent;
    V('[data-v="in"]').click(); await wait(400);
    if (V('.viewer-zoom').textContent === zoom) throw new Error('le zoom ne marche pas');
    console.log('SHOT viewer-pdf'); await wait(400);
    V('[data-v="next"]').click(); await wait(300);
    if (!/Par sécurité/.test(V('.viewer-msg')?.textContent || '')) throw new Error('un fichier Word peut s’ouvrir');
    console.log('SHOT viewer-refus'); await wait(400);
    V('[data-v="next"]').click();
    seen = await ready();
    if (!seen.img || seen.count !== 1) throw new Error('l’image ne s’affiche pas : ' + JSON.stringify(seen));
    V('[data-v="rotate"]').click(); await wait(300);
    console.log('SHOT viewer-image'); await wait(400);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    seen = await ready();
    if (seen.text !== 'Arrivée à 18 h') throw new Error('le texte ne s’affiche pas : ' + JSON.stringify(seen));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await wait(200);
    if (App.$('.viewer') || (await App.call('test:preview')).count) throw new Error('l’aperçu reste en mémoire après la fermeture');
    let refused = false;
    try { await App.call('att:open', 'mail', 'inconnu', 0, 'x.exe'); } catch (_) { refused = true; }
    if (!refused) throw new Error('une pièce jointe introuvable ne donne pas d’erreur');
    // Fenêtre d'écriture : joindre un fichier, le voir, le retirer.
    const p = App.composeMail({ title: 'Test', to: 'test@example.com', subject: 'Test', send: async () => {} });
    await wait(300);
    const mod = App.$$('.modal').pop();
    mod.querySelector('[data-attach]').click();
    await wait(300);
    if (!/reception-test-piece-jointe\.txt/.test(mod.querySelector('[data-c="files"]').textContent)) throw new Error('le fichier joint n’apparaît pas dans la fenêtre d’écriture');
    console.log('SHOT compose-attachment');
    await wait(300);
    mod.querySelector('[data-file-del]').click();
    if (!mod.querySelector('[data-c="files"]').hidden) throw new Error('le fichier joint ne se retire pas');
    mod.querySelector('.modal-foot [data-close], [data-close].btn').click();
    await p;
  }]);

  App.register('mails', {
    title: 'Mails', icon: 'mail', fit: true,
    needsNet: 'Les nouveaux mails ne peuvent pas être relevés ni envoyés. Les mails déjà reçus restent consultables.',
    async render(el) {
      if (App.mailGate(el, 'les mails')) return;
      await App.loadMails();
      if (sections().some((x) => !window.ICONS[x[2]])) await App.loadAllIcons().catch(() => {}); // pictogramme choisi dans la grande bibliothèque
      if (!sections().some(([id]) => id === state.box)) { state.box = 'inbox'; state.multi.clear(); }
      if (state.selected && !state.mails.some((m) => m.id === state.selected)) state.selected = null;
      state.sent = (await App.call('sent:list')).sort((a, b) => (a.date < b.date ? 1 : -1));
      state.clientNames = new Map();
      for (const c of await App.call('clients:list').catch(() => [])) for (const e of c.emails || []) state.clientNames.set(String(e).toLowerCase(), c.name);
      const sentMode = state.box === 'sent';
      // Le dossier ouvert est déjà visible à gauche : pas de titre ici, seulement les actions propres au dossier.
      const boxAction = state.box === 'trash' && state.mails.some((m) => m.box === 'trash') ? `<button type="button" class="btn btn-sm btn-danger" data-empty-trash>${App.icon('trash-2')} Vider la corbeille</button>`
        : state.box === 'spam' ? `<button type="button" class="btn btn-sm" data-manage-spam title="Voir et modifier la liste des expéditeurs indésirables">${App.icon('shield-alert')} Gérer les spams</button>` : '';
      const listHead = `
        <div class="mlist-head">
          ${boxAction ? `<div class="mlist-title">${boxAction}</div>` : ''}
          <div class="mlist-row"><label class="mlist-search">${App.icon('search')}<input type="search" placeholder="Rechercher" value="${esc(state.q)}" data-q></label>
            <div class="mlist-filters" data-filters>${filtersHtml()}</div></div>
        </div>`;

      if (sentMode && state.selectedSent && !state.sent.some((x) => x.id === state.selectedSent)) state.selectedSent = null;
      if (!(sentMode ? state.selectedSent : state.selected)) state.reading = false;
      el.classList.add('mail-page');
      el.innerHTML = `
        <div class="mail-layout one ${state.reading ? 'reading' : ''}">
          <aside class="card mbox-side" data-side>${sideHtml()}</aside>
          <div class="card mail-list-card">
            ${listHead}
            <div data-bulk-bar>${!sentMode && state.multi.size ? bulkHtml() : ''}</div>
            <div class="mail-list" data-list>${sentMode ? sentListHtml(sentFiltered()) : listHtml(filtered())}</div>
          </div>
          <div class="card mail-detail" data-detail>${!state.reading ? '' : sentMode ? await sentDetailHtml(state.selectedSent) : await detailHtml(state.selected)}</div>
        </div>`;
      bindSide(el);
      // Liste ou mail en grand ; au retour, la liste est là où on l'avait laissée.
      const listBox = el.querySelector('[data-list]');
      const setReading = (on) => {
        state.reading = on;
        el.querySelector('.mail-layout').classList.toggle('reading', on);
        if (on) return;
        el.querySelector('[data-detail]').innerHTML = '';
        listBox.scrollTop = state.listTop;
      };
      listBox.addEventListener('scroll', () => { if (!state.reading && listBox.isConnected) state.listTop = listBox.scrollTop; });
      const top = state.listTop;
      requestAnimationFrame(() => { if (!state.reading) listBox.scrollTop = top; });
      el.querySelector('[data-detail]').addEventListener('click', (e) => { if (e.target.closest('[data-back]')) setReading(false); });
      el.addEventListener('mails:filter', () => { state.listTop = 0; setReading(false); el.querySelector('[data-filters]').innerHTML = filtersHtml(); });
      if (sentMode) {
        const list = el.querySelector('[data-list]');
        el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; list.innerHTML = sentListHtml(sentFiltered()); }));
        el.addEventListener('mails:filter', () => {
          const side = el.querySelector('[data-side]'), top = side.scrollTop;
          list.innerHTML = sentListHtml(sentFiltered());
          side.innerHTML = sideHtml();
          side.scrollTop = top;
        });
        list.addEventListener('click', async (e) => {
          const item = e.target.closest('.mail-item');
          if (!item) return;
          state.selectedSent = item.dataset.id;
          list.querySelectorAll('.mail-item').forEach((x) => x.classList.toggle('active', x === item));
          el.querySelector('[data-detail]').innerHTML = await sentDetailHtml(state.selectedSent);
          setReading(true);
        });
        return;
      }
      bind(el, setReading);
    },
    async selftest(el) {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      if (App.$('#view .mlist-head h2, #view [data-count]')) throw new Error('le titre du dossier ou le nombre de mails est encore au-dessus de la liste');
      if (App.$('#view [data-total]')) throw new Error('le nombre total de mails est encore à droite de « Mails »');
      if (App.$('#view .mbox-cat, #view [data-fold], #view [data-side] [data-edit-cats]')) throw new Error('des filtres sont encore dans le menu de gauche');
      if (App.$('#view [data-reset-filters]')) throw new Error('« Réinitialiser » s’affiche sans filtre');
      pick('cat', 'none');
      await pause(60);
      const nOpt = App.$('#view [data-filter="cat"] option[value="none"] .opt-n');
      if (Number(nOpt?.textContent) !== App.$$('#view [data-list] .mail-item').length) throw new Error('le nombre de mails du type est faux : ' + nOpt?.textContent);
      const sel = App.$('#view [data-filter="cat"]');
      const sr = sel.getBoundingClientRect();
      await App.call('test:rightclick', sr.left + 30, sr.top + 12, 'left');
      await pause(300);
      console.log('SHOT mails-types');
      await pause(500);
      pick('who', '-');
      await pause(60);
      const want = state.mails.filter((m) => inBox(m, 'inbox') && catOk(m.categoryId) && !m.assignee).length;
      if (App.$$('#view [data-list] .mail-item').length !== want || App.$$('#view .mlist-filters .chip-select.on').length !== 2) throw new Error('les filtres ne s’appliquent pas');
      console.log('SHOT mails-filtres');
      await pause(400);
      App.$('#view [data-reset-filters]').click();
      await pause(60);
      if (state.cat !== 'all' || state.who !== '' || App.$('#view [data-reset-filters]')
        || App.$$('#view [data-list] .mail-item').length !== state.mails.filter((m) => !m.box).length) throw new Error('le bouton ne réinitialise pas les filtres');
      el = App.$('#view'); // le conteneur de la page reste le même quand on change de dossier
      if (App.$('#view .cat-chips')) throw new Error('l’ancienne rangée de catégories est encore affichée');
      // Onglet « Envoyés » : liste, ouverture d'un mail envoyé, retour aux reçus.
      if (!el.querySelector('[data-sync]')) throw new Error('bouton Relever les mails absent');
      el.querySelector('[data-b="sent"]').click();
      await pause(300);
      const sentItems = el.querySelectorAll('.mail-item');
      if (sentItems.length < 2) throw new Error('les mails envoyés ne s’affichent pas');
      sentItems[0].click();
      await pause(200);
      if (!/chambre double disponible/.test(el.querySelector('[data-detail]').textContent)) throw new Error('le mail envoyé ne s’ouvre pas');
      console.log('SHOT sent');
      await pause(400);
      // Archives et spam : présents, ouverture, remise dans la boîte de réception.
      App.$('#view [data-b="archive"]').click();
      await pause(300);
      if (!/Claire Morel/.test(App.$('#view [data-list]').textContent)) throw new Error('le mail archivé n’apparaît pas dans Archives');
      App.$('#view [data-b="spam"]').click();
      await pause(300);
      App.$('#view .mail-item').click();
      await pause(250);
      if (!App.$('#view [data-act="restore"]')) throw new Error('bouton « Remettre dans la boîte de réception » absent');
      console.log('SHOT mails-spam');
      await pause(400);
      App.$('#view [data-act="restore"]').click();
      await pause(400);
      if (App.$('#view .mail-item')) throw new Error('le spam remis dans la boîte de réception est encore dans Spam');
      App.$('#view [data-b="inbox"]').click();
      await pause(300);
      el = App.$('#view');
      if (!/Offre spéciale/.test(el.querySelector('[data-list]').textContent)) throw new Error('le mail remis n’est pas dans la boîte de réception');
      // Mise en forme et liens : gras / italique, lien bleu, confirmation avant d'ouvrir.
      [...el.querySelectorAll('.mail-item')].find((x) => /Marie Dupont/.test(x.textContent)).click();
      await pause(250);
      const body = el.querySelector('.mail-body');
      if (!body.querySelector('b') || !body.querySelector('i')) throw new Error('le gras / l’italique ne s’affichent pas');
      if (body.querySelectorAll('a.mail-link').length < 2) throw new Error('les liens ne sont pas cliquables');
      if (!el.querySelector('.mail-head .mail-date')) throw new Error('date du mail absente en haut à droite');
      el.querySelector('[data-meta-toggle]').click();
      if (!el.querySelector('[data-meta].open')) throw new Error('le dépliant « De » ne s’ouvre pas');
      // « Pourquoi ? » : le score de chaque catégorie pour ce mail.
      el.querySelector('[data-why]').click();
      await pause(250);
      const whyBox = el.querySelector('[data-why-box]');
      if (whyBox.hidden || !whyBox.querySelector('.rank-row')) throw new Error('« Pourquoi ? » n’affiche pas les points des catégories');
      console.log('SHOT mail-why');
      await pause(300);
      body.querySelector('a.mail-link').click();
      await pause(200);
      if (!/www\.exemple\.fr|exemple\.fr/.test(App.$('.modal')?.textContent || '')) throw new Error('pas de confirmation avant d’ouvrir le lien');
      console.log('SHOT mails-link');
      await pause(400);
      App.$('.modal [data-close]').click();
      await App.mailViewSelfTest(); // mail HTML : cadre isolé, sans scripts, mise en page conservée
      el.querySelector('[data-meta-toggle]').click();
      const host = App.$('#view');
      if (host.scrollHeight > host.clientHeight + 1) throw new Error(`la page Mails défile (${host.scrollHeight} > ${host.clientHeight})`);
      const listEl = el.querySelector('.mail-list');
      if (getComputedStyle(listEl).overflowY !== 'auto') throw new Error('la liste des mails ne défile pas');
      el.querySelector('.mail-item')?.click();
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await wait(200);
      // Menu « ⋯ » : dossier client, archiver, spam, supprimer — et plus les anciennes options.
      el.querySelector('[data-menu]').click();
      if (el.querySelector('.menu').hidden) throw new Error('le menu ⋯ ne s’ouvre pas');
      const mr = el.querySelector('.menu').getBoundingClientRect();
      const top = document.elementFromPoint(mr.left + mr.width / 2, mr.top + 10);
      if (!top || !top.closest('.menu')) throw new Error('le menu ⋯ est caché derrière le mail');
      console.log('SHOT mails-menu');
      await wait(400);
      for (const gone of ['template', 'mailto', 'task', 'note', 'web', 'auto']) if (el.querySelector(`[data-act="${gone}"]`)) throw new Error('option retirée encore présente : ' + gone);
      if (el.querySelector('[data-act="archive"]')) throw new Error('« Archives » est encore proposé');
      el.querySelector('[data-act="new-client"]').click();
      await wait(250);
      if (!App.$('.modal [name="name"]')) throw new Error('« Créer un dossier client » n’ouvre pas la fenêtre');
      App.$('.modal [type=submit]').click();
      await wait(400);
      if (!el.querySelector('[data-act="open-client"]')) throw new Error('le menu ne propose pas « Voir le dossier » après création');
      // Fenêtre de réponse : ouverture, insertion d'un modèle, fermeture sans envoyer.
      if (!el.querySelector('[data-act="spam"]') || !el.querySelector('[data-act="trash"]')) throw new Error('boutons Archiver / Spam / Supprimer absents');
      el.querySelector('[data-act="reply"]').click();
      await wait(300);
      const tpl = App.$('.compose [data-c="tpl"]');
      if (App.$('.compose [data-c="done"]')) throw new Error('« Marquer comme traité » est encore proposé');
      if (!tpl) throw new Error('la fenêtre de réponse ne s’ouvre pas');
      tpl.value = tpl.options[1].value;
      tpl.dispatchEvent(new Event('change'));
      const ed = App.$('.compose [data-c="text"]');
      if (!/Bonjour/.test(ed.textContent)) throw new Error('le modèle ne s’insère pas');
      // Mise en forme : gras sur le premier mot, puis liste à puces.
      if (App.$$('.compose .rte-btn').length < 10) throw new Error('la barre de mise en forme est absente');
      const firstLine = ed.querySelector('div');
      const r = document.createRange();
      r.selectNodeContents(firstLine);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      App.$('.compose [data-cmd="bold"]').click();
      App.$('.compose [data-cmd="insertUnorderedList"]').click();
      if (!ed.querySelector('b, strong') || !ed.querySelector('ul li')) throw new Error('le gras ou la liste ne s’appliquent pas : ' + ed.innerHTML.slice(0, 200));
      App.$('.compose [data-cmd="undo"]').click();
      App.$('.compose [data-cmd="undo"]').click();
      if (!App.$('.compose [data-c="banner"]')?.checked) throw new Error('la bannière n’apparaît pas dans la réponse');
      const foot = App.$('.compose [data-c="footimg"]');
      if (!foot || foot.hidden) throw new Error('le pied de page n’est pas visible dans le mail en cours d’écriture');
      App.$('.compose [data-c="banner"]').click();
      if (!foot.hidden) throw new Error('le pied de page reste visible une fois décoché');
      App.$('.compose [data-c="banner"]').click();
      const dateBtns = ed.querySelectorAll('.var-date');
      if (dateBtns.length < 2) throw new Error('les dates du modèle ne sont pas des boutons calendrier');
      console.log('SHOT compose');
      await wait(400);
      // Envoi avec des variables non remplies : bloqué, message affiché, fenêtre toujours ouverte.
      App.$('.modal [type=submit]').click();
      await wait(150);
      const err = App.$('.compose [data-c="error"]');
      if (!err || err.hidden || !/Envoi impossible/.test(err.textContent)) throw new Error('le blocage de l’envoi ne s’affiche pas');
      console.log('SHOT compose-blocked');
      await wait(400);
      // Choix d'une date dans le calendrier : le bouton devient du texte.
      dateBtns[0].click();
      await wait(100);
      if (!document.querySelector('.dp-pop')) throw new Error('le calendrier ne s’ouvre pas');
      console.log('SHOT compose-calendar');
      await wait(400);
      App.datePickerPick('2027-03-12');
      await wait(50);
      if (!/12 mars 2027/.test(ed.textContent)) throw new Error('la date choisie ne s’insère pas : ' + ed.textContent.slice(0, 200));
      App.$('.modal [data-close]').click();
      await wait(200);
      // Dernier mail archivé remis dans la boîte de réception : la section Archives disparaît.
      App.$('#view [data-b="archive"]').click();
      await wait(300);
      App.$('#view .mail-item').click();
      await wait(250);
      App.$('#view [data-act="restore"]').click();
      await wait(500);
      if (App.$('#view [data-b="archive"]')) throw new Error('la section Archives vide est encore affichée');
      // Corbeille : mettre un mail à la corbeille, le retrouver, le supprimer définitivement.
      App.$('#view [data-b="inbox"]').click();
      await wait(300);
      App.$('#view .mail-item').click();
      await wait(250);
      const trashed = App.$('#view .mail-detail h2').textContent;
      App.$('#view [data-act="trash"]').click();
      await wait(200);
      App.$('.modal [type=submit]').click();
      await wait(400);
      App.$('#view [data-b="trash"]').click();
      await wait(300);
      if (!App.$('#view [data-list]').textContent.includes(trashed)) throw new Error('le mail n’apparaît pas dans la Corbeille');
      App.$('#view .mail-item').click();
      await wait(250);
      console.log('SHOT mails-trash');
      await wait(400);
      App.$('#view [data-act="purge"]').click();
      await wait(200);
      if (!App.$('.modal')) throw new Error('pas de confirmation avant la suppression définitive');
      App.$('.modal [type=submit]').click();
      await wait(400);
      if (App.$('#view [data-list]').textContent.includes(trashed)) throw new Error('le mail n’est pas supprimé définitivement');
      App.$('#view [data-b="inbox"]').click();
      await wait(300);
    },
  });

  function bindSide(el) {
    el.querySelector('[data-manage-spam]')?.addEventListener('click', () => App.openSpamManager());
    el.querySelector('[data-empty-trash]')?.addEventListener('click', async (e) => {
      const items = state.mails.filter((m) => m.box === 'trash' && (!state.account || m.accountId === state.account));
      if (!(await App.confirm(`Supprimer définitivement les ${items.length} mail(s) de la corbeille ? Ils seront effacés de la boîte mail et ne pourront plus être récupérés.`, 'Vider la corbeille'))) return;
      e.target.disabled = true;
      let errors = 0;
      for (const m of items) { try { await App.call('mail:purge', m.id); } catch (_) { errors++; } }
      App.toast(errors ? `${errors} mail(s) n'ont pas pu être supprimés` : 'Corbeille vidée', errors ? 'error' : 'ok');
      state.selected = null;
      App.refresh();
    });
    const side = el.querySelector('[data-side]');
    side.addEventListener('click', (e) => {
      if (e.target.closest('[data-edit-sections]')) return App.editMailSections();
      const b = e.target.closest('[data-b]');
      if (b && b.dataset.b !== state.box) { Object.assign(state, { box: b.dataset.b, q: '', selected: null, selectedSent: null, reading: false, listTop: 0 }); state.multi.clear(); return App.refresh(); }
      if (b) return el.dispatchEvent(new CustomEvent('mails:filter')); // dossier déjà ouvert : retour à la liste
    });
    const filters = el.querySelector('[data-filters]');
    filters.addEventListener('click', (e) => {
      if (e.target.closest('[data-edit-cats]')) return App.go('categories');
      if (!e.target.closest('[data-reset-filters]')) return;
      state.cat = 'all'; state.who = '';
      el.dispatchEvent(new CustomEvent('mails:filter'));
    });
    // Les nombres sont recalculés à l'ouverture du menu (mail reclassé, recherche en cours…).
    const recount = () => { const count = catCounts(); filters.querySelectorAll('option [data-n]').forEach((x) => { x.textContent = count(x.dataset.n); }); };
    filters.addEventListener('pointerdown', recount);
    filters.addEventListener('focusin', recount);
    filters.addEventListener('change', (e) => {
      const key = e.target.dataset.filter;
      if (!key) return;
      state[key] = e.target.value;
      el.dispatchEvent(new CustomEvent('mails:filter'));
    });
    side.addEventListener('change', (e) => { if (e.target.matches('[data-account]')) { state.account = e.target.value; App.refresh(); } });
  }

  function bind(el, setReading) {
    const bar = el.querySelector('[data-bulk-bar]');
    const list = el.querySelector('[data-list]');
    const detail = el.querySelector('[data-detail]');
    const side = el.querySelector('[data-side]');
    const redrawList = () => {
      const top = side.scrollTop;
      const items = filtered();
      list.innerHTML = listHtml(items);
      side.innerHTML = sideHtml();
      side.scrollTop = top;
    };
    el.addEventListener('mails:filter', redrawList);

    el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; redrawList(); }));
    // Affiche la sélection : mails cochés dans la liste ; à droite, le mail ouvert ou les actions groupées.
    const showSelection = async (open = false) => {
      list.querySelectorAll('.mail-item').forEach((x) => {
        const on = state.multi.has(x.dataset.id);
        x.classList.toggle('checked', on);
        x.querySelector('[data-box]')?.setAttribute('aria-checked', String(on));
        x.classList.toggle('active', !state.multi.size && x.dataset.id === state.selected);
      });
      // Clics rapides : seul le dernier compte (un mail encore en chargement n'écrase pas la sélection suivante).
      const seq = ++selSeq;
      bar.innerHTML = state.multi.size ? bulkHtml() : '';
      if (!open) return setReading(false);
      const html = await detailHtml(state.selected);
      if (seq !== selSeq) return;
      setReading(true); // d'abord visible : le mail mesure sa hauteur
      detail.innerHTML = html;
    };
    let selSeq = 0;
    list.addEventListener('click', async (e) => {
      if (e.target.closest('[data-go-settings]')) return App.openMailWizard();
      const item = e.target.closest('.mail-item');
      if (!item) return;
      const id = item.dataset.id;
      const ids = filtered().map((x) => x.id);
      let open = false;
      if (e.shiftKey && (state.anchor || state.selected)) {
        // Maj + clic : toute la série entre le dernier mail choisi et celui-ci.
        const a = ids.indexOf(state.anchor || state.selected);
        const b = ids.indexOf(id);
        if (a >= 0 && b >= 0) { state.multi = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1)); }
        window.getSelection()?.removeAllRanges();
      } else if (e.ctrlKey || e.metaKey || e.target.closest('[data-pick]')) {
        // Ctrl + clic ou clic sur la case à cocher : ajoute / retire ce mail de la sélection.
        if (state.multi.has(id)) state.multi.delete(id); else state.multi.add(id);
        state.anchor = id;
      } else {
        state.multi.clear();
        state.selected = id;
        open = true;
        state.anchor = id;
        state.noteOpen = false;
      }
      await showSelection(open);
    });
    // Actions groupées sur les mails cochés.
    const runBulk = async (act, value) => {
      const ids = [...state.multi];
      if (!ids.length) return;
      if (act === 'all') { state.multi = new Set(filtered().map((x) => x.id)); return showSelection(); }
      if (act === 'clear') { state.multi.clear(); return showSelection(); }
      const count = (n) => `${n} mail${n > 1 ? 's' : ''}`;
      if (act === 'trash' && !(await App.confirm(`Mettre ${count(ids.length)} à la corbeille ?`, 'Mettre à la corbeille'))) return;
      if (act === 'purge' && !(await App.confirm(`Supprimer définitivement ${count(ids.length)} ? Cette suppression se fait aussi dans la boîte mail.`, 'Supprimer définitivement'))) return;
      bar.querySelectorAll('button, select').forEach((x) => { x.disabled = true; });
      let errors = 0;
      const one = async (id) => {
        try {
          if (act === 'field') {
            await update(id, value);
          } else {
            await App.call(`mail:${act}`, id, App.me());
          }
        } catch (_) { errors++; }
      };
      if (MOVE_LABEL[act]) {
        // Déplacements sur le serveur : 3 en même temps, avec l'avancement sous la roue.
        await App.busy(`${MOVE_LABEL[act].replace('…', '')} de ${count(ids.length)}…`, async (set) => {
          let done = 0;
          set(`0 / ${ids.length}`);
          const queue = [...ids];
          const worker = async () => { while (queue.length) { await one(queue.shift()); set(`${++done} / ${ids.length}`); } };
          await Promise.all([worker(), worker(), worker()]);
        });
      } else {
        for (const id of ids) await one(id);
      }
      const label = { field: 'mis à jour', archive: 'rangés dans les Archives', spam: 'rangés dans les Spam', trash: 'mis à la corbeille', restore: 'remis dans la boîte de réception', purge: 'supprimés définitivement' }[act];
      App.toast(errors ? `${count(ids.length - errors)} ${label}, ${errors} en erreur` : `${count(ids.length)} ${ids.length > 1 ? label : label.replace('és', 'é')}`, errors ? 'error' : 'ok');
      state.multi.clear();
      state.selected = null;
      await App.refresh();
    };
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-bulk]');
      if (b) return runBulk(b.dataset.bulk);
    });
    bar.addEventListener('change', (e) => {
      const f = e.target.dataset.bulkF;
      if (!f || e.target.value === '__') return;
      runBulk('field', { [f]: e.target.value || (f === 'categoryId' ? null : '') });
    });
    // Clic droit sur un mail de la liste, sans l'ouvrir : les mêmes actions que le menu « ⋯ »
    // (Répondre, dossier client, Archiver, Spam, Supprimer…), qui passent par les boutons du mail ouvert.
    const ACT_ICONS = { section: 'folder', pdf: 'file-down', reply: 'reply', restore: 'archive-restore', purge: 'trash-2', 'open-client': 'folder-open', 'new-client': 'folder-plus', archive: 'archive', spam: 'shield-alert', trash: 'trash-2' };
    list.addEventListener('contextmenu', async (e) => {
      const item = e.target.closest('.mail-item');
      if (!item) return;
      e.preventDefault();
      const point = { x: e.clientX, y: e.clientY };
      if (state.multi.size > 1 && state.multi.has(item.dataset.id)) {
        const inboxBox = isInbox(state.box);
        return App.popMenu(point, [
          ...(inboxBox ? [
            { title: 'Déplacer vers' },
            ...moveTargets(state.box).map(([id, name, icon]) => ({ label: name, icon, danger: id === 'trash', run: () => (moveAct(id) === 'section' ? runBulk('field', { section: id === 'inbox' ? '' : id }) : runBulk(id)) })),
          ] : [
            { label: 'Remettre dans la boîte de réception', icon: 'archive-restore', run: () => runBulk('restore') },
            state.box === 'trash'
              ? { label: 'Supprimer définitivement', icon: 'trash-2', danger: true, run: () => runBulk('purge') }
              : { label: 'Supprimer', icon: 'trash-2', danger: true, run: () => runBulk('trash') },
          ]),
          '-',
          { label: 'Désélectionner', icon: 'x', run: () => runBulk('clear') },
        ]);
      }
      if (state.multi.size) { state.multi.clear(); bar.innerHTML = ''; list.querySelectorAll('.mail-item.checked').forEach((x) => x.classList.remove('checked')); }
      state.selected = item.dataset.id;
      state.noteOpen = false;
      list.querySelectorAll('.mail-item').forEach((x) => x.classList.toggle('active', x === item));
      const seq = ++selSeq;
      const html = await detailHtml(state.selected);
      if (seq !== selSeq) return;
      detail.innerHTML = html;
      const main = [...detail.querySelectorAll('.mact-row > [data-act]')].sort((a, b) => (b.dataset.act === 'reply') - (a.dataset.act === 'reply'));
      const more = [...detail.querySelectorAll('.menu [data-act], .menu .menu-sep, .menu .menu-title')];
      const items = [];
      const push = (b) => {
        if (b.classList.contains('menu-title')) { items.push({ title: b.textContent }); return; }
        if (b.classList.contains('menu-sep')) { if (items.length && items[items.length - 1] !== '-') items.push('-'); return; }
        items.push({ label: b.textContent.trim(), icon: sections().find(([id]) => id === b.dataset.sec)?.[2] || ACT_ICONS[b.dataset.act] || 'ellipsis', danger: ['trash', 'purge'].includes(b.dataset.act), run: () => b.click() });
      };
      main.forEach(push);
      if (main.length && more.length) items.push('-');
      more.forEach(push);
      while (items[items.length - 1] === '-') items.pop();
      if (items.length) App.popMenu(point, items);
    });

    App.extraSelftests = App.extraSelftests || [];
    if (!App.extraSelftests.some(([n]) => n === 'sélection multiple et spam')) {
      App.extraSelftests.push(['sélection multiple et spam', async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const click = (elm, opts = {}) => elm.dispatchEvent(new MouseEvent('click', { bubbles: true, ...opts }));
        await App.go('mails');
        App.$('#view [data-b="inbox"]').click();
        await wait(300);
        pick('cat', 'all');
        await wait(300);
        let items = App.$$('#view [data-list] .mail-item');
        if (items.length < 4) throw new Error('pas assez de mails de démonstration');
        click(items[0], { ctrlKey: true });
        await wait(200);
        click(items[1], { ctrlKey: true });
        await wait(200);
        if (App.$$('#view .mail-item.checked').length !== 2 || !App.$('#view .bulk')) throw new Error('Ctrl + clic ne sélectionne pas plusieurs mails');
        click(items[3], { shiftKey: true });
        await wait(200);
        if (App.$$('#view .mail-item.checked').length !== 3) throw new Error(`Maj + clic ne sélectionne pas la série (${App.$$('#view .mail-item.checked').length})`);
        console.log('SHOT multi-select');
        await wait(400);
        if (App.$('#view [data-bulk-status]')) throw new Error('les états sont encore proposés');
        App.$('#view [data-bulk="clear"]').click();
        await wait(200);
        // Case à cocher à droite : seuls les mails cochés sont sélectionnés (pas celui qui était ouvert).
        items = App.$$('#view [data-list] .mail-item');
        // Autour de la case (coins de la ligne, à gauche de la case) : c'est bien la case qui reçoit le clic.
        const zr = items[0].getBoundingClientRect(), br = items[0].querySelector('[data-box]').getBoundingClientRect();
        for (const [x, y] of [[zr.right - 3, zr.top + 3], [zr.right - 3, zr.bottom - 4], [br.left - 12, br.top + 10]]) if (!document.elementFromPoint(x, y)?.closest('[data-box]')) throw new Error('cliquer autour de la case ne la coche pas');
        if (Math.round(br.width) !== 20 || document.elementFromPoint(br.left - 60, br.top + 10)?.closest('[data-box]')) throw new Error('la case a changé de taille, ou sa zone est trop grande');
        click(items[2]);
        await wait(200);
        const nChecked = () => App.$$('#view .mail-item.checked').length;
        click(items[0].querySelector('[data-box]'));
        await wait(200);
        if (nChecked() !== 1 || !items[0].classList.contains('checked')) throw new Error(`la case ne coche que le mail choisi (${nChecked()} cochés)`);
        click(items[1].querySelector('[data-box]'));
        await wait(200);
        if (nChecked() !== 2 || !App.$('#view .bulk')) throw new Error('deux cases cochées ne donnent pas la sélection multiple');
        console.log('SHOT mail-checkboxes');
        await wait(300);
        click(items[1].querySelector('[data-box]'));
        await wait(200);
        if (nChecked() !== 1) throw new Error('décocher une case ne retire pas le mail de la sélection');
        click(items[0].querySelector('[data-box]'));
        await wait(200);
        if (nChecked() !== 0) throw new Error('la dernière case ne se décoche pas');
        click(items[0]);
        await wait(200);
        // Spam groupé : les expéditeurs sont bloqués.
        items = App.$$('#view [data-list] .mail-item');
        click(items[0].querySelector('.avatar'));
        await wait(200);
        if (nChecked() !== 0) throw new Error('la vignette du contact coche encore le mail');
        click(items[0].querySelector('[data-box]'));
        click(items[1].querySelector('[data-box]'));
        await wait(200);
        const spamIds = App.$$('#view .mail-item.checked').map((x) => x.dataset.id);
        if (spamIds.length !== 2) throw new Error('la case à cocher ne coche pas le mail');
        const senders = spamIds.map((id) => App.mailsCache().find((m) => m.id === id).from.toLowerCase());
        if (!App.$('#view [data-bulk="spam"]')) throw new Error('bouton Spam groupé absent : ' + (App.$('#view [data-detail]').textContent || '').replace(/\s+/g, ' ').slice(0, 200));
        App.$('#view [data-bulk="spam"]').click();
        await wait(800);
        let st = await App.call('settings:get');
        if (!senders.every((a) => (st.spamSenders || []).includes(a))) throw new Error('les expéditeurs classés en spam ne sont pas bloqués');
        // « Remettre dans la boîte de réception » : l'expéditeur est débloqué.
        await App.call('mail:restore', spamIds[0]);
        st = await App.call('settings:get');
        if ((st.spamSenders || []).includes(senders[0])) throw new Error('l’expéditeur reste bloqué après « Remettre dans la boîte de réception »');
        // Domaine bloqué : les mails de ce domaine vont tout seuls dans Spam.
        const marie = (await App.call('mail:list')).find((m) => /exemple\.fr$/.test(m.from) && !m.box);
        if (marie) {
          await App.call('spam:block', '@exemple.fr');
          await App.call('test:autospam');
          if ((await App.call('mail:list')).find((m) => m.id === marie.id)?.box !== 'spam') throw new Error('un mail d’un domaine bloqué ne va pas dans Spam');
          await App.call('spam:unblock', '@exemple.fr');
          await App.call('mail:restore', marie.id);
        }
        // Dossier Spam : bouton « Gérer les spams » à droite du titre, qui ouvre la fenêtre de gestion.
        App.$('#view [data-b="spam"]').click();
        await wait(300);
        const mgr = App.$('#view .mlist-title [data-manage-spam]');
        if (!mgr) throw new Error('bouton « Gérer les spams » absent du dossier Spam');
        mgr.click();
        await wait(300);
        if (!App.$('.spam-modal [data-spm-list] [data-spm-unblock]')) throw new Error('la fenêtre « Gérer les spams » ne liste pas les expéditeurs bloqués');
        console.log('SHOT spam-manager');
        await wait(400);
        App.$('.spam-modal [data-close]').click();
        await wait(200);
        App.$('#view [data-b="inbox"]').click();
        await wait(200);
        await App.openSettings('mails');
        await wait(300);
        if (!App.$('#view [data-spam-list] .spam-chip')) throw new Error('la liste des expéditeurs indésirables n’apparaît pas dans Paramètres');
        console.log('SHOT spam-settings');
        await wait(400);
      }]);
    }
    if (!App.extraSelftests.some(([n]) => n === 'catégories et vignettes')) {
      App.extraSelftests.push(['catégories et vignettes', async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        await App.go('mails');
        const colorOf = (root, name) => [...root.querySelectorAll('.mail-item, .client-row')].find((x) => x.textContent.includes(name))?.querySelector('.avatar')?.style.background;
        const inMails = colorOf(App.$('#view'), 'Marie Dupont');
        for (const b of ['sent', 'spam', 'trash']) {
          App.$(`#view [data-b="${b}"]`).click();
          await wait(300);
          if (!App.$('#view [data-filter="cat"]')) throw new Error(`pas de catégories dans le dossier « ${b} »`);
        }
        App.$('#view [data-b="sent"]').click();
        await wait(300);
        const all = App.$$('#view [data-list] .mail-item').length;
        pick('cat', 'none');
        await wait(200);
        const none = App.$$('#view [data-list] .mail-item').length;
        pick('cat', 'all');
        await wait(200);
        if (none >= all && all > 1) throw new Error('le filtre de catégorie ne filtre pas les mails envoyés');
        App.$('#view [data-b="inbox"]').click();
        await wait(300);
        await App.go('clients');
        await wait(300);
        const inClients = colorOf(App.$('#view'), 'Marie Dupont');
        if (inMails && inClients && inMails !== inClients) throw new Error(`vignette de couleur différente (Mails ${inMails}, Dossiers ${inClients})`);
      }]);
    }
    if (!App.extraSelftests.some(([n]) => n === 'clic droit mail')) {
      App.extraSelftests.push(['clic droit mail', async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        state.reading = false;
        await App.go('mails');
        const it = App.$('#view .mail-item');
        const r = it.getBoundingClientRect();
        await App.call('test:rightclick', r.left + 60, r.top + r.height / 2);
        let menu;
        for (let i = 0; i < 40 && !(menu = App.$('.pop-menu')); i++) await wait(50);
        if (!menu) throw new Error('le clic droit sur un mail n’ouvre pas de menu');
        await wait(300);
        if (App.$$('.pop-menu').length !== 1) throw new Error('deux menus s’ouvrent en même temps');
        const labels = [...menu.querySelectorAll('button')].map((b) => b.textContent.trim());
        for (const want of ['Répondre', 'Spam', 'Corbeille']) if (!labels.includes(want)) throw new Error(`« ${want} » manque (${labels.join(', ')})`);
        if (!labels.some((l) => /dossier/i.test(l))) throw new Error('pas d’option de dossier client');
        if (!App.$('#view .mail-item.active') || App.$('#view .mail-item.active') !== App.$$('#view .mail-item')[0]) throw new Error('le mail cliqué n’est pas ouvert');
        console.log('SHOT mail-context-menu');
        await wait(400);
        const subj = it.querySelector('.subj').textContent;
        [...menu.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Spam').click();
        await wait(600);
        if ([...App.$$('#view .mail-item .subj')].some((s) => s.textContent === subj)) throw new Error('« Spam » depuis le clic droit ne range pas le mail');
      }]);
    }

    const redrawDetail = async () => {
      const top = detail.querySelector('[data-scroll]')?.scrollTop || 0;
      detail.innerHTML = await detailHtml(state.selected);
      const sc = detail.querySelector('[data-scroll]');
      if (sc) sc.scrollTop = top;
      redrawList();
    };
    // Menu « Déplacer vers » : se ferme dès qu'on clique ailleurs.
    const closeMenus = () => detail.querySelectorAll('.menu').forEach((x) => { x.hidden = true; });
    el.addEventListener('mousedown', (e) => { if (!e.target.closest('.menu-wrap')) closeMenus(); });
    // Mémorise si « Destinataire, date et boîte » est déplié, d'un mail à l'autre.
    // Petit bouton à gauche de « De » : affiche / masque le destinataire, la date et la boîte (mémorisé d'un mail à l'autre).
    detail.addEventListener('click', (e) => {
      if (!e.target.closest('[data-meta-toggle]')) return;
      state.metaOpen = !state.metaOpen;
      e.target.closest('[data-meta]').classList.toggle('open', state.metaOpen);
    });

    detail.addEventListener('change', async (e) => {
      const f = e.target.dataset.f;
      if (!f || !state.selected) return;
      const patch = { [f]: e.target.value || (f === 'categoryId' ? null : '') };
      await update(state.selected, patch);
      if (f === 'note') { App.toast('Note enregistrée', 'ok'); if (!e.target.value) { state.noteOpen = false; await redrawDetail(); } return; }
      if (f === 'assignee') { redrawList(); return; }
      await redrawDetail();
    });

    detail.addEventListener('click', async (e) => {
      const menuBtn = e.target.closest('[data-menu]');
      if (menuBtn) { const menu = menuBtn.nextElementSibling; const open = menu.hidden; closeMenus(); menu.hidden = !open; return; }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act || !state.selected) return;
      e.preventDefault();
      closeMenus();
      if (act === 'note') {
        state.noteOpen = true;
        await redrawDetail();
        detail.querySelector('[data-f="note"]')?.focus();
        return;
      }
      if (act === 'section') {
        const sec = e.target.closest('[data-sec]').dataset.sec;
        await update(state.selected, { section: sec === 'inbox' ? '' : sec });
        state.selected = null;
        setReading(false);
        redrawList();
        App.toast(`Mail déplacé vers « ${sections().find(([id]) => id === sec)?.[1] || 'Boîte de réception'} »`, 'ok');
        return;
      }
      const m = await App.call('mail:get', state.selected);
      const acc = App.settings.accounts.find((a) => a.id === m.accountId);
      if (act === 'open-client') return App.openClient(e.target.closest('[data-client]').dataset.client);
      if (act === 'pdf') {
        // Choix : avec ou sans l'en-tête du mail (objet, expéditeur, destinataire, date).
        const opts = await App.modal({
          title: 'Télécharger en PDF', cls: 'pdf-modal', submitLabel: 'Enregistrer le PDF…',
          html: `<label class="cz-toggle pdf-opt"><input type="checkbox" data-pdf-header checked><span class="cz-switch"></span>
              <span><b>Inclure l’en-tête du mail</b><span class="small muted">Objet, expéditeur, destinataire et date, au-dessus du contenu.</span></span></label>`,
          onSubmit: (body) => ({ header: body.querySelector('[data-pdf-header]').checked }),
        });
        if (!opts || opts === true) return;
        try {
          const file = await App.call('mail:pdf', m.id, opts);
          if (file) App.toast(`Mail enregistré en PDF : ${file.split(/[\\/]/).pop()}`, 'ok');
        } catch (err) { App.toast(err.message, 'error'); }
        return;
      }
      if (act === 'new-client') {
        if (await App.createClient({ name: m.fromName || m.from, emails: [m.from] })) await redrawDetail();
        return;
      }
      const to = m.replyTo || m.from;
      const reSubject = /^re\s*:/i.test(m.subject) ? m.subject : 'RE: ' + m.subject;
      if (act === 'auto') { await update(m.id, { resetCategory: true }); await redrawDetail(); }
      if (act === 'reply') composeReply(m, false);
      if (act === 'template') composeReply(m, true);
      if (act === 'mailto') App.call('open:external', `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(reSubject)}`);
      if (['archive', 'spam', 'trash', 'restore', 'purge'].includes(act)) {
        if (act === 'trash' && !(await App.confirm('Mettre ce mail à la corbeille ? Vous pourrez le retrouver dans le dossier Corbeille, le remettre dans la boîte de réception ou le supprimer définitivement.', 'Mettre à la corbeille'))) return;
        if (act === 'purge' && !(await App.confirm('Supprimer définitivement ce mail ? Il sera effacé de la boîte mail et ne pourra plus être récupéré.', 'Supprimer définitivement'))) return;
        const btn = e.target.closest('[data-act]');
        if (btn.tagName === 'BUTTON') btn.disabled = true;
        try {
          const res = await App.busy(MOVE_LABEL[act], () => App.call(`mail:${act}`, m.id, App.me()));
          App.toast(act === 'spam' && res?.blocked ? `Mail rangé dans les Spam — ${res.blocked} est maintenant bloqué`
            : { purge: 'Mail supprimé définitivement', trash: 'Mail mis à la corbeille', archive: 'Mail rangé dans les Archives', spam: 'Mail rangé dans les Spam', restore: act === 'restore' && m.box === 'spam' ? 'Mail remis dans la boîte de réception — expéditeur débloqué' : 'Mail remis dans la boîte de réception' }[act], 'ok');
          state.selected = null; // le mail quitte le dossier affiché : retour à la liste
          state.reading = false;
          App.refresh();
        } catch (err) {
          if (btn.tagName === 'BUTTON') btn.disabled = false;
          App.toast(err.message, 'error');
        }
      }
      if (act === 'web') {
        const url = webmailUrl(m, acc);
        if (url) App.call('open:external', url); else App.toast('Pas de webmail connu pour cette boîte', 'error');
      }
    });
  }
})();
