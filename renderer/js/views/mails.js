/* Suivi des mails : dossiers (reçus, envoyés, archives, spam), catégories, statut, prise en charge, notes. */
(function () {
  const { esc } = App;
  const state = { box: 'inbox', cat: 'all', who: '', status: 'all', noteOpen: false, q: '', account: '', selected: null, mails: [], sent: [], selectedSent: null, clientNames: new Map(), multi: new Set(), anchor: null };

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
    App.updateMailBadge();
    return state.mails;
  };
  App.updateMailBadge = () => {
    const n = state.mails.filter((m) => m.status === 'todo' && !m.box).length;
    const el = document.getElementById('count-mails');
    if (el) el.textContent = n ? String(n) : '';
  };
  App.mailsCache = () => state.mails;
  // Mails de la boîte de réception (hors archives et spam).
  App.inboxMails = () => state.mails.filter((m) => !m.box);
  // Ouvre un mail précis (ex. depuis un dossier client) : filtres remis à zéro.
  // Ouvre un mail envoyé (ex. depuis un dossier client), dans le dossier « Envoyés ».
  App.openSent = (id) => {
    Object.assign(state, { box: 'sent', cat: 'all', q: '', account: '', selectedSent: id });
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
          Débloquer un expéditeur ne déplace pas ses mails déjà dans Spam : utilisez « Remettre dans Reçus » pour ceux qui vous intéressent.</p>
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
    const box = state.mails.find((m) => m.id === id)?.box || 'inbox';
    Object.assign(state, { box, cat: 'all', status: 'all', q: '', account: '', selected: id, noteOpen: false });
    return App.go('mails');
  };

  const STATUS_TABS = [
    ['all', 'Tous', () => true],
    ['todo', 'À traiter', (m) => m.status === 'todo'],
    ['doing', 'En cours', (m) => m.status === 'doing'],
    ['done', 'Traités', (m) => m.status === 'done'],
  ];

  const inBox = (m, box) => (box === 'inbox' ? !m.box : m.box === box);
  // Filtre de catégorie, valable dans tous les dossiers (Reçus, Envoyés, Archives, Spam, Corbeille).
  // Filtre « Pris en charge par » : '' = tous, '-' = personne, sinon le prénom.
  const whoOk = (m) => !state.who || (state.who === '-' ? !m.assignee : m.assignee === state.who);
  const catOk = (catId) => state.cat === 'all' || (state.cat === 'none' ? !App.categories.some((c) => c.id === catId) : catId === state.cat);
  // Un mail envoyé prend la catégorie du mail auquel il répond.
  const sentCat = (s) => (s.inReplyTo && state.mails.find((m) => m.messageId === s.inReplyTo)?.categoryId) || null;
  // anyStatus : sans le filtre de statut (pour compter les mails de chaque onglet Tous / À traiter / En cours / Traités).
  function filtered(anyStatus) {
    const inbox = state.box === 'inbox';
    const st = inbox && !anyStatus ? STATUS_TABS.find((t) => t[0] === state.status)[2] : () => true;
    return state.mails.filter((m) =>
      inBox(m, state.box) && st(m) && catOk(m.categoryId) && whoOk(m) &&
      (!state.account || m.accountId === state.account) &&
      App.match(state.q, m.subject, m.from, m.fromName, m.snippet, m.note, m.assignee));
  }

  const BOXES = [
    ['inbox', 'Reçus', 'inbox'],
    ['sent', 'Envoyés', 'send'],
    ['archive', 'Archives', 'archive'],
    ['spam', 'Spam', 'shield-alert'],
    ['trash', 'Corbeille', 'trash-2'],
  ];
  const BOX_LABEL = { inbox: 'Reçus', sent: 'Envoyés', archive: 'Archives', spam: 'Spam', trash: 'Corbeille' };

  // Colonne de gauche : relève, dossiers, catégories (avec le nombre de mails non traités).
  function sideHtml() {
    const acc = (m) => !state.account || m.accountId === state.account;
    const inbox = state.mails.filter((m) => !m.box && acc(m));
    const open = inbox.filter((m) => m.status !== 'done');
    const boxCount = {
      inbox: open.filter((m) => m.status === 'todo').length,
      archive: state.mails.filter((m) => m.box === 'archive' && acc(m)).length,
      spam: state.mails.filter((m) => m.box === 'spam' && acc(m)).length,
      trash: state.mails.filter((m) => m.box === 'trash' && acc(m)).length,
    };
    const known = new Set(App.categories.map((c) => c.id));
    // Nombres par catégorie : mails non traités dans Reçus, tous les mails du dossier ailleurs.
    const pool = state.box === 'inbox' ? open.map((m) => m.categoryId)
      : state.box === 'sent' ? state.sent.filter(acc).map(sentCat)
        : state.mails.filter((m) => m.box === state.box && acc(m)).map((m) => m.categoryId);
    const what = state.box === 'inbox' ? 'mail(s) non traité(s)' : `mail(s) dans ${BOX_LABEL[state.box]}`;
    const cat = (id, name, n) => `<button type="button" class="mbox-item mbox-cat ${state.cat === id ? 'on' : ''}" data-cat="${id}" title="${esc(name)} : ${n} ${what}"><span class="grow ellipsis">${esc(name)}</span>${n ? `<span class="n">${n}</span>` : ''}</button>`;
    return `
      <button type="button" class="btn mbox-sync" data-sync title="Relever les nouveaux mails maintenant">${App.icon('refresh-cw')} Actualiser</button>
      <div class="mbox-group">Dossiers</div>
      ${BOXES.map(([id, label, icon]) => `<button type="button" class="mbox-item ${state.box === id ? 'on' : ''}" data-b="${id}">${App.icon(icon)}<span class="grow">${label}</span>${boxCount[id] ? `<span class="n">${boxCount[id]}</span>` : ''}</button>`).join('')}
      <div class="mbox-group">Catégories <button type="button" class="icon-btn" data-edit-cats title="Modifier les catégories et leurs mots-clés, reclasser les mails">${App.icon('settings')}</button></div>
      <div class="mbox-cats">
        ${cat('all', 'Toutes', pool.length)}
        ${App.categories.filter((c) => c.enabled !== false).map((c) => cat(c.id, c.name, pool.filter((id) => id === c.id).length)).join('')}
        ${cat('none', 'Non classés', pool.filter((id) => !known.has(id)).length)}
      </div>
      ${state.box === 'sent' ? '' : (() => {
        // Pris en charge par : nombre de mails (non traités dans Reçus) pour chaque personne de l'équipe.
        const mailsHere = state.box === 'inbox' ? open : state.mails.filter((m) => m.box === state.box && acc(m));
        const staff = App.settings.staff || [];
        const names = [...staff, ...new Set(mailsHere.map((m) => m.assignee).filter((n) => n && !staff.includes(n)))];
        const ini = (n) => String(n).split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
        const who = (id, label, n, avatar) => `<button type="button" class="mbox-item mbox-cat mbox-who ${state.who === id ? 'on' : ''}" data-who-f="${esc(id)}" title="${esc(label)} : ${n} ${what}">${avatar}<span class="grow ellipsis">${esc(label)}</span>${n ? `<span class="n">${n}</span>` : ''}</button>`;
        return `<div class="mbox-group">Pris en charge par</div>
          <div class="mbox-cats">
            ${who('', 'Tout le monde', mailsHere.length, `<span class="who-dot all">${App.icon('users')}</span>`)}
            ${names.map((n) => who(n, n === App.me() ? `${n} (moi)` : n, mailsHere.filter((m) => m.assignee === n).length, `<span class="who-dot" style="${App.staffAvatarStyle(n)}">${esc(ini(n))}</span>`)).join('')}
            ${who('-', 'Personne', mailsHere.filter((m) => !m.assignee).length, `<span class="who-dot none">${App.icon('user')}</span>`)}
          </div>`;
      })()}
      ${App.settings.accounts.length > 1 ? `<div class="mbox-group">Boîte mail</div>
        <select data-account><option value="">Toutes les boîtes</option>${App.settings.accounts.map((a) => `<option value="${a.id}" ${state.account === a.id ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select>` : ''}`;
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
  const AVATAR_COLORS = ['#8a6f5a', '#5f7a6b', '#6b6f8f', '#8f6a6a', '#7a7652', '#5d7d8a', '#8a6a84', '#6f8a5d', '#9a7b4f', '#5f6f7a'];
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
      if (state.box === 'archive') return `<div class="empty">${App.icon('archive')}<br>Aucun mail archivé.<br><span class="small">Archivez un mail traité avec le bouton ${App.icon('archive')} pour désencombrer les mails reçus.</span></div>`;
      if (state.box === 'trash') return `<div class="empty">${App.icon('trash-2')}<br>La corbeille est vide.</div>`;
      if (state.box === 'spam') return `<div class="empty">${App.icon('shield-alert')}<br>Aucun spam.<br><span class="small">Un mail indésirable ? Classez-le en spam avec le bouton ${App.icon('shield-alert')}.</span></div>`;
      return '<div class="empty">Aucun mail ne correspond.</div>';
    }
    const shown = items.slice(0, 400);
    return grouped(shown, (m) => `<div class="mail-item ${m.id === state.selected && !state.multi.size ? 'active' : ''} ${state.multi.has(m.id) ? 'checked' : ''} ${m.status === 'done' && !m.box ? 'st-done-row' : ''}" data-id="${esc(m.id)}">
        <span class="mi-pick" data-pick title="Sélectionner (ou Ctrl + clic, Maj + clic)">${App.avatarHtml(clientName(m.from) || m.fromName, m.from)}<span class="mi-check">${App.icon('check')}</span></span>
        <div class="mi-main">
          <div class="top"><span class="from ellipsis">${esc(m.fromName || m.from)}</span><span class="mi-date nowrap">${listDate(m.date)}</span></div>
          <div class="subj ellipsis">${esc(m.subject)}</div>
        </div>
      </div>`) + (items.length > shown.length ? `<div class="empty small">${items.length - shown.length} mails plus anciens non affichés : affinez la recherche.</div>` : '');
  }

  // Date et heure de réception / d'envoi, en haut à droite du mail.
  const mailDate = (v, verb) => {
    const d = new Date(v);
    if (isNaN(d)) return '';
    const day = d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    return `<span class="mail-date" title="${verb} le ${esc(App.fmtDateTime(v))}">${App.icon('clock')} ${esc(day)} · ${App.fmtTime(d)}</span>`;
  };

  // Texte affiché sous la roue de chargement pendant un déplacement.
  const MOVE_LABEL = { archive: 'Rangement dans les Archives…', spam: 'Rangement dans les Spam…', trash: 'Mise à la corbeille…', restore: 'Retour dans les mails reçus…', purge: 'Suppression définitive…' };

  // Plusieurs mails cochés : actions groupées (statut, prise en charge, catégorie, archiver, spam, supprimer…).
  function bulkHtml() {
    const n = state.multi.size;
    const inbox = state.box === 'inbox';
    const catOpts = [{ value: '', label: '— Non classé —' }, ...App.categories.map((c) => ({ value: c.id, label: c.name }))];
    return `
      <div class="mail-scroll bulk" data-scroll>
        <div class="bulk-head">
          <span class="bulk-n">${n}</span>
          <div class="grow"><h2>${n} mails sélectionnés</h2><div class="small muted">Ctrl + clic pour ajouter ou retirer un mail, Maj + clic pour une série.</div></div>
          <button type="button" class="btn btn-sm" data-bulk="all">Tout sélectionner</button>
          <button type="button" class="btn btn-sm" data-bulk="clear">${App.icon('x')} Désélectionner</button>
        </div>
        ${inbox ? `
        <div class="bulk-sec"><div class="bulk-label">Statut</div>
          <div class="seg">${[['todo', 'À traiter'], ['doing', 'En cours'], ['done', 'Traité']].map(([v, l]) => `<button type="button" class="seg-btn" data-bulk-status="${v}">${l}</button>`).join('')}</div></div>
        <div class="bulk-sec"><div class="bulk-label">Pris en charge par</div>
          <select data-bulk-f="assignee"><option value="__" selected disabled>Choisir…</option>${App.staffOptions('', 'Personne')}</select></div>
        <div class="bulk-sec"><div class="bulk-label">Catégorie</div>
          <select data-bulk-f="categoryId"><option value="__" selected disabled>Choisir…</option>${catOpts.map((o) => `<option value="${o.value}">${esc(o.label)}</option>`).join('')}</select></div>` : ''}
        <div class="bulk-sec"><div class="bulk-label">Ranger</div>
          <div class="row" style="flex-wrap:wrap;gap:8px">
            ${state.box === 'inbox' ? `<button type="button" class="btn" data-bulk="archive">${App.icon('archive')} Archiver</button>
              <button type="button" class="btn" data-bulk="spam">${App.icon('shield-alert')} Spam</button>
              <button type="button" class="btn btn-danger" data-bulk="trash">${App.icon('trash-2')} Supprimer</button>` : ''}
            ${state.box !== 'inbox' ? `<button type="button" class="btn" data-bulk="restore">${App.icon('archive-restore')} Remettre dans Reçus</button>` : ''}
            ${state.box === 'archive' || state.box === 'spam' ? `<button type="button" class="btn btn-danger" data-bulk="trash">${App.icon('trash-2')} Supprimer</button>` : ''}
            ${state.box === 'trash' ? `<button type="button" class="btn btn-danger" data-bulk="purge">${App.icon('trash-2')} Supprimer définitivement</button>` : ''}
          </div>
          ${state.box === 'inbox' ? '<p class="small muted" style="margin:8px 0 0">« Spam » ajoute aussi les expéditeurs à la liste des expéditeurs indésirables.</p>' : ''}
        </div>
      </div>`;
  }

  async function detailHtml(id) {
    if (!id) return '<div class="empty">Sélectionnez un mail pour voir son contenu.</div>';
    const m = await App.call('mail:get', id);
    if (!m) return '<div class="empty">Mail introuvable.</div>';
    const acc = App.settings.accounts.find((a) => a.id === m.accountId);
    const catOpts = [{ value: '', label: '— Non classé —' }, ...App.categories.map((c) => ({ value: c.id, label: c.name }))];
    const why = m.manual ? 'Classé à la main' : m.matched ? `Mot-clé détecté : ${m.matched}` : 'Aucun mot-clé trouvé';
    const showNote = !!m.note; // les notes déjà écrites restent visibles
    const client = await App.call('clients:byEmail', m.from);
    const BOX_ICON = { archive: 'archive', spam: 'shield-alert', trash: 'trash-2' };
    const BOX_STATE = { archive: '<b>Archivé</b>', spam: 'Classé en <b>spam</b>', trash: 'Dans la <b>corbeille</b>' };
    const STATUSES = [['todo', 'À traiter', 'circle', 'Pas encore traité'], ['doing', 'En cours', 'hand', 'Je m’en occupe'], ['done', 'Traité', 'check', 'Marquer comme traité']];
    return `
      <div class="mail-scroll" data-scroll>
        ${m.box ? `<div class="box-banner">${App.icon(BOX_ICON[m.box])}<span>${BOX_STATE[m.box]}${m.movedAt ? ' le ' + App.fmtDateTime(m.movedAt) : ''}${m.serverFolder ? ` · dossier « ${esc(m.serverFolder)} » de la boîte mail` : ''}</span></div>` : ''}
        <div class="mail-head"><h2>${esc(m.subject)}</h2>${mailDate(m.date, 'Reçu')}</div>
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
            <span class="muted meta-x">Catégorie</span><span class="meta-x">${esc(why)}</span>
            ${m.replied ? `<span class="muted">Réponse</span><span>${App.icon('reply')} envoyée le ${App.fmtDateTime(m.replied.at)}${m.replied.by ? ' par ' + esc(m.replied.by) : ''}</span>` : ''}
          </div>
        </div>
        ${showNote ? `<div class="note-box" title="Note interne, visible seulement par l'équipe">${App.icon('notebook-pen')}<textarea data-f="note" rows="1" data-autogrow placeholder="Note interne pour l'équipe : rappelé le client, en attente de sa réponse…">${esc(m.note)}</textarea></div>` : ''}
        ${App.attachmentsHtml('mail', m.id, m)}
        <div class="mail-body pre"${m.htmlChecked && !m.htmlKey ? '' : ` data-html-kind="mail" data-html-id="${esc(m.id)}"`}>${App.mailBodyHtml(m)}</div>
      </div>
      <div class="mail-actions">
        <div class="mact-row">
          ${m.box ? '' : `<div class="seg" role="group" aria-label="Statut">
            ${STATUSES.map(([v, l, , tip]) => `<button type="button" class="seg-btn ${m.status === v ? 'on' : ''}" data-status="${v}" title="${tip}">${l}</button>`).join('')}
          </div>`}
          <span class="spacer"></span>
          ${m.box ? '' : `<label class="chip-select" title="Pris en charge par"><span class="chip-label">${App.icon('user')}</span><select data-f="assignee"><button type="button"><selectedcontent></selectedcontent>${App.icon('chevron-down')}</button>${App.staffOptions(m.assignee, 'Personne')}</select></label>
          <label class="chip-select" title="Catégorie — ${esc(why)}"><span class="chip-label">${App.icon('tags')}</span><select data-f="categoryId"><button type="button"><selectedcontent></selectedcontent>${App.icon('chevron-down')}</button>${catOpts.map((o) => `<option value="${o.value}" ${o.value === (m.categoryId || '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`}
          ${m.box === 'trash' ? '' : `<button type="button" class="btn btn-primary" data-act="reply">${App.icon('reply')} Répondre</button>`}
          ${m.box ? `<button type="button" class="btn" data-act="restore" title="Remettre ce mail dans les mails reçus">${App.icon('archive-restore')} Remettre dans Reçus</button>` : ''}
          ${m.box === 'trash' ? `<button type="button" class="btn btn-danger" data-act="purge" title="Effacer ce mail pour de bon">${App.icon('trash-2')} Supprimer définitivement</button>` : ''}
          <div class="menu-wrap">
            <button type="button" class="btn btn-icon" data-menu title="Plus d'actions : dossier client, archiver, spam, supprimer">${App.icon('ellipsis')}</button>
            <div class="menu" hidden>
              ${client
                ? `<button type="button" data-act="open-client" data-client="${esc(client.id)}">${App.icon('folder-open')} Voir le dossier « ${esc(client.name)} »</button>`
                : `<button type="button" data-act="new-client">${App.icon('folder-plus')} Créer un dossier client</button>`}
              <button type="button" data-act="pdf">${App.icon('file-down')} Télécharger en PDF</button>
              ${m.box === 'trash' ? '' : '<div class="menu-sep"></div>'}
              ${m.box ? '' : `<button type="button" data-act="archive">${App.icon('archive')} Archiver</button>
              <button type="button" data-act="spam">${App.icon('shield-alert')} Spam</button>`}
              ${m.box === 'trash' ? '' : `<button type="button" data-act="trash" class="danger">${App.icon('trash-2')} Supprimer</button>`}
            </div>
          </div>
        </div>
      </div>`;
  }

  async function update(id, patch) {
    const updated = await App.call('mail:update', id, patch);
    if (!updated) return;
    const i = state.mails.findIndex((m) => m.id === id);
    if (i >= 0) state.mails[i] = updated;
    App.updateMailBadge();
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
  // Bande des pièces jointes d'un mail : un clic ouvre le fichier, l'icône le télécharge.
  App.attachmentsHtml = (kind, id, item) => {
    const names = item?.attachments || [];
    if (!names.length) return '';
    const meta = item.attMeta || [];
    return `<div class="att-strip" data-att-kind="${kind}" data-att-id="${esc(id)}">
      <div class="att-head">${App.icon('paperclip')} ${names.length} pièce${names.length > 1 ? 's' : ''} jointe${names.length > 1 ? 's' : ''}</div>
      <div class="att-list">${names.map((n, i) => `
        <div class="att-card" data-att-i="${i}" data-att-name="${esc(n)}">
          <button type="button" class="att-open" data-att-open title="Ouvrir « ${esc(n)} »">
            <span class="att-ico">${App.icon(App.fileIcon(n))}</span>
            <span class="att-txt"><span class="att-name">${esc(n)}</span><span class="att-size">${[extOf(n), App.fmtSize(meta[i]?.size)].filter(Boolean).join(' · ')}</span></span>
          </button>
          <button type="button" class="icon-btn att-dl" data-att-save title="Télécharger">${App.icon('download')}</button>
        </div>`).join('')}</div>
    </div>`;
  };
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-att-open], [data-att-save]');
    if (!btn) return;
    const card = btn.closest('.att-card');
    const strip = btn.closest('.att-strip');
    if (!card || !strip || card.classList.contains('loading')) return;
    const args = [strip.dataset.attKind, strip.dataset.attId, Number(card.dataset.attI), card.dataset.attName];
    card.classList.add('loading');
    try {
      if (btn.matches('[data-att-open]')) await App.call('att:open', ...args);
      else {
        const saved = await App.call('att:save', ...args);
        if (saved) App.toast(`Pièce jointe enregistrée : ${saved.split(/[\\/]/).pop()}`, 'ok');
      }
    } catch (err) {
      App.toast(err.message, 'error');
    } finally {
      card.classList.remove('loading');
    }
  });

  // ---------- Fenêtre de réponse (envoi depuis l'application) ----------
  // ---------- Fenêtre d'écriture d'un mail (réponse ou nouveau mail) ----------
  // opts : { title, to, subject, firstName, quote, done, accounts, send(draft), sentToast, after() }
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
            ${opts.done != null ? toggle('done', 'Marquer comme traité après l’envoi', opts.done) : ''}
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
            markDone: !!$('done')?.checked, accountId: $('account')?.value || '', by: App.me(),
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

  function composeReply(m, focusTemplate) {
    const quote = `\n\n-------- Message d'origine --------\nDe : ${m.fromName ? m.fromName + ' ' : ''}<${m.from}>\nDate : ${App.fmtDateTime(m.date)}\nObjet : ${m.subject}\n\n`
      + String(m.text || '').slice(0, 8000).split('\n').map((l) => '> ' + l).join('\n');
    return App.composeMail({
      title: 'Répondre', focusTemplate,
      to: m.replyTo || m.from,
      subject: /^re\s*:/i.test(m.subject) ? m.subject : 'RE: ' + m.subject,
      firstName: (m.fromName || '').trim(),
      quote, done: m.status !== 'done',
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
  const sentFiltered = () => state.sent.filter((s) => (!state.account || s.accountId === state.account) && catOk(sentCat(s))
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
    if (!id) return '<div class="empty">Sélectionnez un mail envoyé pour voir son contenu.</div>';
    const s = await App.call('sent:get', id);
    if (!s) return '<div class="empty">Mail introuvable.</div>';
    const acc = App.settings.accounts.find((a) => a.id === s.accountId);
    return `
      <div class="cmdbar"><div class="cmd-row"><span class="pill">${App.icon('send')} Mail envoyé</span><span class="spacer"></span>
        <span class="small muted">${App.fmtDateTime(s.date)}</span></div></div>
      <div class="mail-scroll" data-scroll>
        <div class="mail-head"><h2>${esc(s.subject)}</h2>${mailDate(s.date, 'Envoyé')}</div>
        <div class="meta">
          <span class="muted">À</span><span>${esc(s.to)}</span>
          ${s.cc ? `<span class="muted">Cc</span><span>${esc(s.cc)}</span>` : ''}
          <span class="muted">Date</span><span>${App.fmtDateTime(s.date)}</span>
          <span class="muted">Boîte</span><span>${esc(acc ? acc.label : '')} · ${esc(s.folder || '')}</span>
        </div>
        ${App.attachmentsHtml('sent', s.id, s)}
        <div class="mail-body pre"${s.htmlChecked && !s.htmlKey ? '' : ` data-html-kind="sent" data-html-id="${esc(s.id)}"`}>${App.mailBodyHtml(s)}</div>
      </div>`;
  }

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

  App.extraSelftests.push(['filtre « pris en charge par »', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('mails');
    const name = (App.settings.staff || [])[0];
    const m = state.mails.find((x) => !x.box && x.status !== 'done');
    if (!name || !m) return;
    const before = m.assignee || '';
    await update(m.id, { assignee: name });
    state.box = 'inbox'; state.status = 'all'; state.cat = 'all'; state.who = '';
    await App.refresh();
    const btn = App.$(`#view [data-who-f="${CSS.escape(name)}"]`);
    if (!btn) throw new Error('le filtre « Pris en charge par » n’apparaît pas');
    btn.click();
    await wait(250);
    const ids = App.$$('#view [data-list] .mail-item').map((x) => x.dataset.id);
    if (!ids.includes(m.id) || ids.some((id) => state.mails.find((x) => x.id === id)?.assignee !== name)) throw new Error('le filtre par personne ne garde pas seulement ses mails');
    console.log('SHOT mails-who');
    await wait(300);
    App.$('#view [data-who-f="-"]').click();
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
    const strip = App.$('#view .att-strip');
    if (!strip || !/Facture test\.pdf/.test(strip.textContent)) throw new Error('les pièces jointes ne s’affichent pas dans le mail');
    if (!/PDF/.test(strip.querySelector('.att-size').textContent)) throw new Error('le type du fichier n’est pas indiqué');
    console.log('SHOT attachments');
    await wait(300);
    const opened = await App.call('att:open', 'mail', m.id, 0, meta[0].name);
    if (!/Facture test\.pdf$/.test(opened)) throw new Error('la pièce jointe ne s’ouvre pas');
    const saved = await App.call('att:save', 'mail', m.id, 0, meta[0].name);
    if (!saved) throw new Error('la pièce jointe ne se télécharge pas');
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
      if (state.selected && !state.mails.some((m) => m.id === state.selected)) state.selected = null;
      state.sent = (await App.call('sent:list')).sort((a, b) => (a.date < b.date ? 1 : -1));
      state.clientNames = new Map();
      for (const c of await App.call('clients:list').catch(() => [])) for (const e of c.emails || []) state.clientNames.set(String(e).toLowerCase(), c.name);
      const sentMode = state.box === 'sent';
      const listHead = `
        <div class="mlist-head">
          <div class="mlist-title"><h2>${BOX_LABEL[state.box]}</h2><span class="small muted" data-count></span>
            ${state.box === 'trash' && state.mails.some((m) => m.box === 'trash') ? `<button type="button" class="btn btn-sm btn-danger" data-empty-trash>${App.icon('trash-2')} Vider la corbeille</button>` : ''}
            ${state.box === 'spam' ? `<button type="button" class="btn btn-sm" data-manage-spam title="Voir et modifier la liste des expéditeurs indésirables">${App.icon('shield-alert')} Gérer les spams</button>` : ''}</div>
          <label class="mlist-search">${App.icon('search')}<input type="search" placeholder="${sentMode ? 'Rechercher (destinataire, objet…)' : 'Rechercher (expéditeur, objet, note…)'}" value="${esc(state.q)}" data-q></label>
        </div>
        ${state.box === 'inbox' ? `<div class="mail-tabs">${STATUS_TABS.map(([id, label]) => `<button class="tab ${state.status === id ? 'active' : ''}" data-st="${id}">${label}<span class="n" data-st-n="${id}"></span></button>`).join('')}</div>` : ''}`;

      if (sentMode && state.selectedSent && !state.sent.some((x) => x.id === state.selectedSent)) state.selectedSent = null;
      el.classList.add('mail-page');
      el.innerHTML = `
        <div class="mail-layout">
          <aside class="card mbox-side" data-side>${sideHtml()}</aside>
          <div class="card mail-list-card">
            ${listHead}
            <div class="mail-list" data-list>${sentMode ? sentListHtml(sentFiltered()) : listHtml(filtered())}</div>
          </div>
          <div class="card mail-detail" data-detail>${sentMode ? await sentDetailHtml(state.selectedSent) : (state.multi.size > 1 ? bulkHtml() : await detailHtml(state.selected))}</div>
        </div>`;
      bindSide(el);
      if (sentMode) {
        const list = el.querySelector('[data-list]');
        const count = () => { el.querySelector('[data-count]').textContent = `${sentFiltered().length} mail(s)`; };
        count();
        el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; list.innerHTML = sentListHtml(sentFiltered()); count(); }));
        el.addEventListener('mails:filter', () => { list.innerHTML = sentListHtml(sentFiltered()); count(); });
        list.addEventListener('click', async (e) => {
          const item = e.target.closest('.mail-item');
          if (!item) return;
          state.selectedSent = item.dataset.id;
          list.querySelectorAll('.mail-item').forEach((x) => x.classList.toggle('active', x === item));
          el.querySelector('[data-detail]').innerHTML = await sentDetailHtml(state.selectedSent);
        });
        return;
      }
      bind(el);
    },
    async selftest(el) {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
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
      // Archives et spam : présents, ouverture, remise dans les mails reçus.
      App.$('#view [data-b="archive"]').click();
      await pause(300);
      if (!/Claire Morel/.test(App.$('#view [data-list]').textContent)) throw new Error('le mail archivé n’apparaît pas dans Archives');
      App.$('#view [data-b="spam"]').click();
      await pause(300);
      App.$('#view .mail-item').click();
      await pause(250);
      if (!App.$('#view [data-act="restore"]')) throw new Error('bouton « Remettre dans Reçus » absent');
      console.log('SHOT mails-spam');
      await pause(400);
      App.$('#view [data-act="restore"]').click();
      await pause(400);
      if (App.$('#view .mail-item')) throw new Error('le spam remis dans Reçus est encore dans Spam');
      App.$('#view [data-b="inbox"]').click();
      await pause(300);
      el = App.$('#view');
      if (!/Offre spéciale/.test(el.querySelector('[data-list]').textContent)) throw new Error('le mail remis n’est pas dans les mails reçus');
      el.querySelector('[data-cat="none"]').click();
      if (!el.querySelector('[data-cat="none"].on')) throw new Error('la catégorie ne s’active pas');
      el.querySelector('[data-cat="all"]').click();
      // Mise en forme et liens : gras / italique, lien bleu, confirmation avant d'ouvrir.
      [...el.querySelectorAll('.mail-item')].find((x) => /Marie Dupont/.test(x.textContent)).click();
      await pause(250);
      const body = el.querySelector('.mail-body');
      if (!body.querySelector('b') || !body.querySelector('i')) throw new Error('le gras / l’italique ne s’affichent pas');
      if (body.querySelectorAll('a.mail-link').length < 2) throw new Error('les liens ne sont pas cliquables');
      if (!el.querySelector('.mail-head .mail-date')) throw new Error('date du mail absente en haut à droite');
      el.querySelector('[data-meta-toggle]').click();
      if (!el.querySelector('[data-meta].open')) throw new Error('le dépliant « De » ne s’ouvre pas');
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
      el.querySelector('[data-st="all"]').click();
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
      if (el.querySelectorAll('.mact-row [data-act="archive"], .mact-row > [data-act="spam"], .mact-row > [data-act="trash"]').length !== 0 && !el.querySelector('.menu [data-act="archive"]')) throw new Error('Archiver / Spam / Supprimer ne sont pas dans le menu');
      el.querySelector('[data-act="new-client"]').click();
      await wait(250);
      if (!App.$('.modal [name="name"]')) throw new Error('« Créer un dossier client » n’ouvre pas la fenêtre');
      App.$('.modal [type=submit]').click();
      await wait(400);
      if (!el.querySelector('[data-act="open-client"]')) throw new Error('le menu ne propose pas « Voir le dossier » après création');
      // Statut « En cours » : attribue la personne à la réception
      el.querySelector('[data-status="doing"]').click();
      await wait(200);
      if (!el.querySelector('[data-status="doing"].on')) throw new Error('le statut ne change pas');
      // Fenêtre de réponse : ouverture, insertion d'un modèle, fermeture sans envoyer.
      if (!el.querySelector('[data-act="archive"]') || !el.querySelector('[data-act="spam"]') || !el.querySelector('[data-act="trash"]')) throw new Error('boutons Archiver / Spam / Supprimer absents');
      el.querySelector('[data-act="reply"]').click();
      await wait(300);
      const tpl = App.$('.compose [data-c="tpl"]');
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
      // Archiver : le mail quitte les mails reçus et apparaît dans Archives.
      const subj = App.$('#view .mail-detail h2').textContent;
      App.$('#view [data-act="archive"]').click();
      await wait(400);
      App.$('#view [data-b="archive"]').click();
      await wait(300);
      if (!App.$('#view [data-list]').textContent.includes(subj)) throw new Error('le mail archivé n’apparaît pas dans Archives : ' + subj + ' / ' + App.$('#view [data-list]').textContent.slice(0, 300) + ' / toasts: ' + App.$('#toasts').textContent);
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
      if (e.target.closest('[data-edit-cats]')) return App.go('categories');
      const b = e.target.closest('[data-b]');
      if (b && b.dataset.b !== state.box) { state.box = b.dataset.b; state.q = ''; state.selected = null; state.multi.clear(); return App.refresh(); }
      const c = e.target.closest('[data-cat]');
      if (c) {
        state.cat = c.dataset.cat;
        side.querySelectorAll('[data-cat]').forEach((x) => x.classList.toggle('on', x === c));
        el.dispatchEvent(new CustomEvent('mails:filter'));
      }
      const w = e.target.closest('[data-who-f]');
      if (w) {
        state.who = w.dataset.whoF;
        side.querySelectorAll('[data-who-f]').forEach((x) => x.classList.toggle('on', x === w));
        el.dispatchEvent(new CustomEvent('mails:filter'));
      }
    });
    side.querySelector('[data-account]')?.addEventListener('change', (e) => { state.account = e.target.value; App.refresh(); });
  }

  function bind(el) {
    const list = el.querySelector('[data-list]');
    const detail = el.querySelector('[data-detail]');
    const side = el.querySelector('[data-side]');
    // Nombre de mails à côté de chaque onglet (selon la catégorie, la boîte et la recherche choisies).
    const tabCounts = () => {
      const base = filtered(true);
      for (const [id, , test] of STATUS_TABS) {
        const n = el.querySelector(`[data-st-n="${id}"]`);
        if (n) n.textContent = String(base.filter(test).length);
      }
    };
    const redrawList = () => {
      const top = side.scrollTop;
      const items = filtered();
      list.innerHTML = listHtml(items);
      side.innerHTML = sideHtml();
      side.scrollTop = top;
      el.querySelector('[data-count]').textContent = `${items.length} mail(s)`;
      tabCounts();
    };
    el.querySelector('[data-count]').textContent = `${filtered().length} mail(s)`;
    tabCounts();
    el.addEventListener('mails:filter', redrawList);

    el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; redrawList(); }));
    el.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => {
      state.status = b.dataset.st;
      el.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('active', x === b));
      redrawList();
    }));
    // Affiche la sélection : mails cochés dans la liste ; à droite, le mail ouvert ou les actions groupées.
    const showSelection = async () => {
      if (state.multi.size === 1) { state.selected = [...state.multi][0]; state.multi.clear(); }
      list.querySelectorAll('.mail-item').forEach((x) => {
        x.classList.toggle('checked', state.multi.has(x.dataset.id));
        x.classList.toggle('active', !state.multi.size && x.dataset.id === state.selected);
      });
      // Clics rapides : seul le dernier compte (un mail encore en chargement n'écrase pas la sélection suivante).
      const seq = ++selSeq;
      const html = state.multi.size > 1 ? bulkHtml() : await detailHtml(state.selected);
      if (seq === selSeq) detail.innerHTML = html;
    };
    let selSeq = 0;
    list.addEventListener('click', async (e) => {
      if (e.target.closest('[data-go-settings]')) return App.openMailWizard();
      const item = e.target.closest('.mail-item');
      if (!item) return;
      const id = item.dataset.id;
      const ids = filtered().map((x) => x.id);
      if (e.shiftKey && (state.anchor || state.selected)) {
        // Maj + clic : toute la série entre le dernier mail choisi et celui-ci.
        const a = ids.indexOf(state.anchor || state.selected);
        const b = ids.indexOf(id);
        if (a >= 0 && b >= 0) { state.multi = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1)); }
        window.getSelection()?.removeAllRanges();
      } else if (e.ctrlKey || e.metaKey || e.target.closest('[data-pick]')) {
        // Ctrl + clic ou clic sur la pastille : ajoute / retire ce mail de la sélection.
        if (!state.multi.size && state.selected && state.selected !== id) state.multi.add(state.selected);
        if (state.multi.has(id)) state.multi.delete(id); else state.multi.add(id);
        state.anchor = id;
        if (!state.multi.size) { state.selected = null; }
      } else {
        state.multi.clear();
        state.selected = id;
        state.anchor = id;
        state.noteOpen = false;
      }
      await showSelection();
    });
    // Actions groupées sur les mails cochés.
    const runBulk = async (act, value) => {
      const ids = [...state.multi];
      if (!ids.length) return;
      if (act === 'all') { state.multi = new Set(filtered().map((x) => x.id)); return showSelection(); }
      if (act === 'clear') { state.multi.clear(); return showSelection(); }
      if (act === 'trash' && !(await App.confirm(`Mettre ${ids.length} mails à la corbeille ?`, 'Mettre à la corbeille'))) return;
      if (act === 'purge' && !(await App.confirm(`Supprimer définitivement ${ids.length} mails ? Ils seront effacés de la boîte mail.`, 'Supprimer définitivement'))) return;
      detail.querySelectorAll('button, select').forEach((x) => { x.disabled = true; });
      let errors = 0;
      const one = async (id) => {
        try {
          if (act === 'status') {
            const cur = state.mails.find((x) => x.id === id);
            await update(id, { status: value, ...(value !== 'todo' && !cur?.assignee && App.me() ? { assignee: App.me() } : {}) });
          } else if (act === 'field') {
            await update(id, value);
          } else {
            await App.call(`mail:${act}`, id, App.me());
          }
        } catch (_) { errors++; }
      };
      if (MOVE_LABEL[act]) {
        // Déplacements sur le serveur : 3 en même temps, avec l'avancement sous la roue.
        await App.busy(`${MOVE_LABEL[act].replace('…', '')} de ${ids.length} mails…`, async (set) => {
          let done = 0;
          set(`0 / ${ids.length}`);
          const queue = [...ids];
          const worker = async () => { while (queue.length) { await one(queue.shift()); set(`${++done} / ${ids.length}`); } };
          await Promise.all([worker(), worker(), worker()]);
        });
      } else {
        for (const id of ids) await one(id);
      }
      const label = { status: 'mis à jour', field: 'mis à jour', archive: 'rangés dans les Archives', spam: 'rangés dans les Spam', trash: 'mis à la corbeille', restore: 'remis dans les mails reçus', purge: 'supprimés définitivement' }[act];
      App.toast(errors ? `${ids.length - errors} mails ${label}, ${errors} en erreur` : `${ids.length} mails ${label}`, errors ? 'error' : 'ok');
      state.multi.clear();
      state.selected = null;
      await App.refresh();
    };
    detail.addEventListener('click', (e) => {
      const b = e.target.closest('[data-bulk]');
      if (b) return runBulk(b.dataset.bulk);
      const st = e.target.closest('[data-bulk-status]');
      if (st) return runBulk('status', st.dataset.bulkStatus);
    });
    detail.addEventListener('change', (e) => {
      const f = e.target.dataset.bulkF;
      if (!f || e.target.value === '__') return;
      runBulk('field', { [f]: e.target.value || (f === 'categoryId' ? null : '') });
    });
    // Clic droit sur un mail de la liste : il s'ouvre, puis les mêmes actions que le menu « ⋯ »
    // (Répondre, dossier client, Archiver, Spam, Supprimer…), qui passent par les boutons du mail ouvert.
    const ACT_ICONS = { pdf: 'file-down', reply: 'reply', restore: 'archive-restore', purge: 'trash-2', 'open-client': 'folder-open', 'new-client': 'folder-plus', archive: 'archive', spam: 'shield-alert', trash: 'trash-2' };
    list.addEventListener('contextmenu', async (e) => {
      const item = e.target.closest('.mail-item');
      if (!item) return;
      e.preventDefault();
      const point = { x: e.clientX, y: e.clientY };
      if (state.multi.size > 1 && state.multi.has(item.dataset.id)) {
        const n = state.multi.size;
        const inboxBox = state.box === 'inbox';
        return App.popMenu(point, [
          ...(inboxBox ? [
            { label: `Marquer ${n} mails « Traité »`, icon: 'check', run: () => runBulk('status', 'done') },
            '-',
            { label: 'Archiver', icon: 'archive', run: () => runBulk('archive') },
            { label: 'Spam', icon: 'shield-alert', run: () => runBulk('spam') },
            { label: 'Supprimer', icon: 'trash-2', danger: true, run: () => runBulk('trash') },
          ] : [
            { label: 'Remettre dans Reçus', icon: 'archive-restore', run: () => runBulk('restore') },
            state.box === 'trash'
              ? { label: 'Supprimer définitivement', icon: 'trash-2', danger: true, run: () => runBulk('purge') }
              : { label: 'Supprimer', icon: 'trash-2', danger: true, run: () => runBulk('trash') },
          ]),
          '-',
          { label: 'Désélectionner', icon: 'x', run: () => runBulk('clear') },
        ]);
      }
      if (state.multi.size) { state.multi.clear(); list.querySelectorAll('.mail-item.checked').forEach((x) => x.classList.remove('checked')); }
      if (state.selected !== item.dataset.id) {
        state.selected = item.dataset.id;
        state.noteOpen = false;
        list.querySelectorAll('.mail-item').forEach((x) => x.classList.toggle('active', x === item));
        detail.innerHTML = await detailHtml(state.selected);
      }
      const main = [...detail.querySelectorAll('.mact-row > [data-act]')];
      const more = [...detail.querySelectorAll('.menu [data-act], .menu .menu-sep')];
      const items = [];
      const push = (b) => {
        if (b.classList.contains('menu-sep')) { if (items.length && items[items.length - 1] !== '-') items.push('-'); return; }
        items.push({ label: b.textContent.trim(), icon: ACT_ICONS[b.dataset.act] || 'ellipsis', danger: ['trash', 'purge'].includes(b.dataset.act), run: () => b.click() });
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
        App.$('#view [data-cat="all"]')?.click();
        App.$('#view [data-st="all"]')?.click();
        await wait(300);
        let items = App.$$('#view [data-list] .mail-item');
        if (items.length < 4) throw new Error('pas assez de mails de démonstration');
        click(items[0]);
        await wait(200);
        click(items[1], { ctrlKey: true });
        await wait(200);
        if (App.$$('#view .mail-item.checked').length !== 2 || !App.$('#view .bulk')) throw new Error('Ctrl + clic ne sélectionne pas plusieurs mails');
        click(items[3], { shiftKey: true });
        await wait(200);
        if (App.$$('#view .mail-item.checked').length !== 3) throw new Error(`Maj + clic ne sélectionne pas la série (${App.$$('#view .mail-item.checked').length})`);
        console.log('SHOT multi-select');
        await wait(400);
        const ids = App.$$('#view .mail-item.checked').map((x) => x.dataset.id);
        App.$('#view [data-bulk-status="doing"]').click();
        await wait(600);
        const after = await App.call('mail:list');
        if (!ids.every((id) => after.find((m) => m.id === id)?.status === 'doing')) throw new Error('le statut groupé n’est pas appliqué');
        // Spam groupé : les expéditeurs sont bloqués.
        items = App.$$('#view [data-list] .mail-item');
        click(items[0].querySelector('[data-pick]'));
        click(items[1].querySelector('[data-pick]'));
        await wait(200);
        const spamIds = App.$$('#view .mail-item.checked').map((x) => x.dataset.id);
        if (spamIds.length !== 2) throw new Error('le clic sur la pastille ne coche pas le mail');
        const senders = spamIds.map((id) => App.mailsCache().find((m) => m.id === id).from.toLowerCase());
        if (!App.$('#view [data-bulk="spam"]')) throw new Error('bouton Spam groupé absent : ' + (App.$('#view [data-detail]').textContent || '').replace(/\s+/g, ' ').slice(0, 200));
        App.$('#view [data-bulk="spam"]').click();
        await wait(800);
        let st = await App.call('settings:get');
        if (!senders.every((a) => (st.spamSenders || []).includes(a))) throw new Error('les expéditeurs classés en spam ne sont pas bloqués');
        // « Remettre dans Reçus » : l'expéditeur est débloqué.
        await App.call('mail:restore', spamIds[0]);
        st = await App.call('settings:get');
        if ((st.spamSenders || []).includes(senders[0])) throw new Error('l’expéditeur reste bloqué après « Remettre dans Reçus »');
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
        for (const b of ['sent', 'archive', 'trash']) {
          App.$(`#view [data-b="${b}"]`).click();
          await wait(300);
          if (!App.$('#view [data-cat="all"]')) throw new Error(`pas de catégories dans le dossier « ${b} »`);
        }
        App.$('#view [data-b="sent"]').click();
        await wait(300);
        const all = App.$$('#view [data-list] .mail-item').length;
        App.$('#view [data-cat="none"]').click();
        await wait(200);
        const none = App.$$('#view [data-list] .mail-item').length;
        App.$('#view [data-cat="all"]').click();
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
        for (const want of ['Répondre', 'Archiver', 'Spam', 'Supprimer']) if (!labels.includes(want)) throw new Error(`« ${want} » manque (${labels.join(', ')})`);
        if (!labels.some((l) => /dossier/i.test(l))) throw new Error('pas d’option de dossier client');
        if (!App.$('#view .mail-item.active') || App.$('#view .mail-item.active') !== App.$$('#view .mail-item')[0]) throw new Error('le mail cliqué n’est pas ouvert');
        console.log('SHOT mail-context-menu');
        await wait(400);
        const subj = it.querySelector('.subj').textContent;
        [...menu.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Archiver').click();
        await wait(600);
        if ([...App.$$('#view .mail-item .subj')].some((s) => s.textContent === subj)) throw new Error('« Archiver » depuis le clic droit ne range pas le mail');
      }]);
    }

    const redrawDetail = async () => {
      const top = detail.querySelector('[data-scroll]')?.scrollTop || 0;
      detail.innerHTML = await detailHtml(state.selected);
      const sc = detail.querySelector('[data-scroll]');
      if (sc) sc.scrollTop = top;
      redrawList();
    };
    // Menu « ⋯ » : se ferme dès qu'on clique ailleurs.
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
      const st = e.target.closest('[data-status]')?.dataset.status;
      if (st && state.selected) {
        const cur = state.mails.find((x) => x.id === state.selected);
        const patch = { status: st };
        if (st !== 'todo' && !cur?.assignee && App.me()) patch.assignee = App.me();
        await update(state.selected, patch);
        await redrawDetail();
        return;
      }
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
      if (act === 'done') { await update(m.id, { status: 'done', assignee: m.assignee || App.me() }); await redrawDetail(); }
      if (act === 'take') { await update(m.id, { status: 'doing', assignee: App.me() || m.assignee }); await redrawDetail(); }
      if (act === 'auto') { await update(m.id, { resetCategory: true }); await redrawDetail(); }
      if (act === 'reply') composeReply(m, false);
      if (act === 'template') composeReply(m, true);
      if (act === 'mailto') App.call('open:external', `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(reSubject)}`);
      if (['archive', 'spam', 'trash', 'restore', 'purge'].includes(act)) {
        if (act === 'trash' && !(await App.confirm('Mettre ce mail à la corbeille ? Vous pourrez le retrouver dans le dossier Corbeille, le remettre dans Reçus ou le supprimer définitivement.', 'Mettre à la corbeille'))) return;
        if (act === 'purge' && !(await App.confirm('Supprimer définitivement ce mail ? Il sera effacé de la boîte mail et ne pourra plus être récupéré.', 'Supprimer définitivement'))) return;
        // Le mail quitte la liste affichée : on ouvre le suivant.
        const ids = filtered().map((x) => x.id);
        const next = ids[ids.indexOf(m.id) + 1] || ids[ids.indexOf(m.id) - 1] || null;
        const btn = e.target.closest('[data-act]');
        if (btn.tagName === 'BUTTON') btn.disabled = true;
        try {
          const res = await App.busy(MOVE_LABEL[act], () => App.call(`mail:${act}`, m.id, App.me()));
          App.toast(act === 'spam' && res?.blocked ? `Mail rangé dans les Spam — ${res.blocked} est maintenant bloqué`
            : { purge: 'Mail supprimé définitivement', trash: 'Mail mis à la corbeille', archive: 'Mail rangé dans les Archives', spam: 'Mail rangé dans les Spam', restore: act === 'restore' && m.box === 'spam' ? 'Mail remis dans les mails reçus — expéditeur débloqué' : 'Mail remis dans les mails reçus' }[act], 'ok');
          state.selected = next;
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
