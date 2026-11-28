/* Suivi des mails : classement par catégorie, statut, prise en charge, notes. */
(function () {
  const { esc } = App;
  const state = { cat: 'all', status: 'open', q: '', account: '', selected: null, mails: [] };

  App.loadMails = async () => {
    state.mails = await App.call('mail:list');
    state.mails.sort((a, b) => (a.date < b.date ? 1 : -1));
    App.updateMailBadge();
    return state.mails;
  };
  App.updateMailBadge = () => {
    const n = state.mails.filter((m) => m.status === 'todo').length;
    const el = document.getElementById('count-mails');
    if (el) el.textContent = n ? String(n) : '';
  };
  App.mailsCache = () => state.mails;

  const STATUS_TABS = [
    ['open', 'À traiter + en cours', (m) => m.status !== 'done'],
    ['todo', 'À traiter', (m) => m.status === 'todo'],
    ['doing', 'En cours', (m) => m.status === 'doing'],
    ['done', 'Traités', (m) => m.status === 'done'],
    ['all', 'Tous', () => true],
  ];

  function filtered() {
    const st = STATUS_TABS.find((t) => t[0] === state.status)[2];
    return state.mails.filter((m) =>
      st(m) &&
      (state.cat === 'all' || (state.cat === 'none' ? !App.categories.some((c) => c.id === m.categoryId) : m.categoryId === state.cat)) &&
      (!state.account || m.accountId === state.account) &&
      App.match(state.q, m.subject, m.from, m.fromName, m.snippet, m.note, m.assignee));
  }

  function catsHtml() {
    const open = state.mails.filter((m) => m.status !== 'done');
    const count = (fn) => open.filter(fn).length || '';
    const known = new Set(App.categories.map((c) => c.id));
    const row = (id, color, name, n) =>
      `<button class="cat-btn ${state.cat === id ? 'active' : ''}" data-cat="${id}">${color ? `<span class="dot" style="background:${color}"></span>` : '<span class="dot" style="background:transparent;border:1px solid #b8c0cc"></span>'}${esc(name)}<span class="n">${n}</span></button>`;
    return [
      row('all', '', 'Toutes les catégories', count(() => true)),
      ...App.categories.filter((c) => c.enabled !== false).map((c) => row(c.id, c.color, c.name, count((m) => m.categoryId === c.id))),
      row('none', '#b8c0cc', 'Non classés', count((m) => !known.has(m.categoryId))),
    ].join('') + `<div style="margin-top:12px"><button class="btn btn-sm" data-edit-cats>${App.icon('pencil')} Modifier les mots-clés</button></div>`;
  }

  function accountName(id) {
    const a = App.settings.accounts.find((x) => x.id === id);
    return a ? a.label : '';
  }

  function listHtml(items) {
    if (!state.mails.length) {
      return `<div class="empty">Aucun mail pour l'instant.<br><br>${App.settings.accounts.length ? 'Cliquez sur « Relever les mails » en haut.' : '<button class="btn btn-primary" data-go-settings>Connecter une boîte mail</button>'}</div>`;
    }
    if (!items.length) return '<div class="empty">Aucun mail ne correspond.</div>';
    const shown = items.slice(0, 400);
    return shown.map((m) => {
      const c = App.categories.find((x) => x.id === m.categoryId);
      return `<div class="mail-item ${m.id === state.selected ? 'active' : ''} ${m.status === 'done' ? 'st-done-row' : ''}" data-id="${esc(m.id)}" style="border-left-color:${c ? c.color : '#d5dae2'}">
        <div class="top"><span class="from ellipsis">${esc(m.fromName || m.from)}</span><span class="small muted nowrap">${App.fmtShort(m.date)}</span></div>
        <div class="subj ellipsis">${esc(m.subject)}</div>
        <div class="row small">${App.catPill(m.categoryId)} ${m.status !== 'todo' ? App.statusPill(m.status) : ''} ${m.assignee ? `<span class="muted">${App.icon('user')} ${esc(m.assignee)}</span>` : ''} ${m.attachments?.length ? '<span class="muted">' + App.icon('paperclip') + '</span>' : ''}</div>
      </div>`;
    }).join('') + (items.length > shown.length ? `<div class="empty small">${items.length - shown.length} mails plus anciens non affichés : affinez la recherche.</div>` : '');
  }

  async function detailHtml(id) {
    if (!id) return '<div class="empty">Sélectionnez un mail pour voir son contenu.</div>';
    const m = await App.call('mail:get', id);
    if (!m) return '<div class="empty">Mail introuvable.</div>';
    const acc = App.settings.accounts.find((a) => a.id === m.accountId);
    const catOpts = [{ value: '', label: '— Non classé —' }, ...App.categories.map((c) => ({ value: c.id, label: c.name }))];
    return `
      <div class="card-head" style="align-items:flex-start">
        <h2 style="line-height:1.35">${esc(m.subject)}</h2>
      </div>
      <div class="row" style="flex-wrap:wrap">${App.catPill(m.categoryId)}
        ${m.manual ? '<span class="small muted">classé à la main</span>' : m.matched ? `<span class="small muted">mot-clé détecté : <b>${esc(m.matched)}</b></span>` : ''}
      </div>
      <div class="meta">
        <span class="muted">De</span><span>${esc(m.fromName)} &lt;${esc(m.from)}&gt;</span>
        <span class="muted">À</span><span class="ellipsis">${esc(m.to)}</span>
        <span class="muted">Date</span><span>${App.fmtDateTime(m.date)}</span>
        <span class="muted">Boîte</span><span>${esc(acc ? acc.label : '')}</span>
        ${m.attachments?.length ? `<span class="muted">Pièces</span><span>${App.icon('paperclip')} ${m.attachments.map(esc).join(', ')}</span>` : ''}
      </div>
      <div class="follow">
        <label>Statut<select data-f="status">
          ${[['todo', 'À traiter'], ['doing', 'En cours'], ['done', 'Traité']].map(([v, l]) => `<option value="${v}" ${m.status === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></label>
        <label>Pris en charge par<input type="text" list="staff-list" data-f="assignee" value="${esc(m.assignee)}" placeholder="Nom"></label>
        <label>Catégorie<select data-f="categoryId">${catOpts.map((o) => `<option value="${o.value}" ${o.value === (m.categoryId || '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>
        <label style="grid-column:1/-1">Note interne<textarea data-f="note" rows="2" placeholder="Ex. : rappelé le client, en attente de sa réponse…">${esc(m.note)}</textarea></label>
      </div>
      <div class="toolbar" style="margin-top:12px">
        ${m.status !== 'done' ? '<button class="btn btn-primary" data-act="done">' + App.icon('check') + ' Marquer traité</button>' : ''}
        ${m.status === 'todo' ? '<button class="btn" data-act="take">' + App.icon('hand') + ' Je m\'en occupe</button>' : ''}
        <button class="btn" data-act="reply">${App.icon('reply')} Répondre</button>
        <button class="btn" data-act="template">${App.icon('file-text')} Répondre avec un modèle</button>
        <button class="btn" data-act="task">${App.icon('alarm-clock')} Créer un rappel</button>
        <button class="btn" data-act="web">${App.icon('globe')} Ouvrir le webmail</button>
        ${m.manual ? '<button class="btn btn-ghost btn-sm" data-act="auto">Reclasser automatiquement</button>' : ''}
      </div>
      <div class="mail-body pre">${esc(m.text || m.snippet || '(mail vide)')}</div>`;
  }

  async function update(id, patch) {
    const updated = await App.call('mail:update', id, patch);
    if (!updated) return;
    const i = state.mails.findIndex((m) => m.id === id);
    if (i >= 0) state.mails[i] = updated;
    App.updateMailBadge();
  }

  function webmailUrl(m, acc) {
    if (acc?.provider === 'gmail') {
      return m.messageId ? `https://mail.google.com/mail/u/0/#search/rfc822msgid:${encodeURIComponent(m.messageId)}` : 'https://mail.google.com/';
    }
    if (acc?.provider === 'outlook') return /@(outlook|hotmail|live|msn)\./i.test(acc.user) ? 'https://outlook.live.com/mail/' : 'https://outlook.office.com/mail/';
    return null;
  }

  App.register('mails', {
    title: 'Mails', icon: 'mail',
    async render(el) {
      await App.loadMails();
      if (state.selected && !state.mails.some((m) => m.id === state.selected)) state.selected = null;
      const accOpts = App.settings.accounts.length > 1
        ? `<select data-account><option value="">Toutes les boîtes</option>${App.settings.accounts.map((a) => `<option value="${a.id}" ${state.account === a.id ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select>` : '';
      el.innerHTML = `
        <div class="toolbar">
          <input type="search" class="search" placeholder="Rechercher (expéditeur, objet, note…)" value="${esc(state.q)}" data-q>
          ${accOpts}
          <div class="tabs" style="margin:0;border:0">${STATUS_TABS.map(([id, label]) => `<button class="tab ${state.status === id ? 'active' : ''}" data-st="${id}">${label}</button>`).join('')}</div>
          <span class="spacer"></span>
          <button class="btn" data-reclass title="Réappliquer les mots-clés à tous les mails non classés à la main">${App.icon('refresh-ccw')} Reclasser</button>
        </div>
        <div class="mail-layout">
          <div class="card mail-cats" data-cats>${catsHtml()}</div>
          <div class="card mail-list" data-list>${listHtml(filtered())}</div>
          <div class="card mail-detail" data-detail>${await detailHtml(state.selected)}</div>
        </div>`;
      bind(el);
    },
    async selftest(el) {
      el.querySelector('[data-cat="none"]').click();
      el.querySelector('[data-cat="all"]').click();
      el.querySelector('[data-st="all"]').click();
      el.querySelector('.mail-item')?.click();
      await new Promise((r) => setTimeout(r, 200));
    },
  });

  function bind(el) {
    const list = el.querySelector('[data-list]');
    const detail = el.querySelector('[data-detail]');
    const cats = el.querySelector('[data-cats]');
    const redrawList = () => { list.innerHTML = listHtml(filtered()); cats.innerHTML = catsHtml(); };

    el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; redrawList(); }));
    el.querySelector('[data-account]')?.addEventListener('change', (e) => { state.account = e.target.value; redrawList(); });
    el.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => {
      state.status = b.dataset.st;
      el.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('active', x === b));
      redrawList();
    }));
    el.querySelector('[data-reclass]').addEventListener('click', async () => {
      const n = await App.call('mail:reclassify');
      App.toast(`${n} mail(s) reclassé(s)`, 'ok');
      App.refresh();
    });
    cats.addEventListener('click', (e) => {
      if (e.target.closest('[data-edit-cats]')) return App.go('categories');
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      state.cat = b.dataset.cat;
      redrawList();
    });
    list.addEventListener('click', async (e) => {
      if (e.target.closest('[data-go-settings]')) return App.go('settings');
      const item = e.target.closest('.mail-item');
      if (!item) return;
      state.selected = item.dataset.id;
      list.querySelectorAll('.mail-item').forEach((x) => x.classList.toggle('active', x === item));
      detail.innerHTML = await detailHtml(state.selected);
    });

    const redrawDetail = async () => { detail.innerHTML = await detailHtml(state.selected); redrawList(); };

    detail.addEventListener('change', async (e) => {
      const f = e.target.dataset.f;
      if (!f || !state.selected) return;
      const patch = { [f]: e.target.value || (f === 'categoryId' ? null : '') };
      if (f === 'status' && e.target.value !== 'todo' && !detail.querySelector('[data-f=assignee]').value && App.me()) patch.assignee = App.me();
      await update(state.selected, patch);
      if (f === 'note') { App.toast('Note enregistrée', 'ok'); return; }
      if (f === 'assignee') { redrawList(); return; }
      await redrawDetail();
    });

    detail.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act || !state.selected) return;
      const m = await App.call('mail:get', state.selected);
      const acc = App.settings.accounts.find((a) => a.id === m.accountId);
      const to = m.replyTo || m.from;
      const reSubject = /^re\s*:/i.test(m.subject) ? m.subject : 'RE: ' + m.subject;
      if (act === 'done') { await update(m.id, { status: 'done', assignee: m.assignee || App.me() }); await redrawDetail(); }
      if (act === 'take') { await update(m.id, { status: 'doing', assignee: App.me() || m.assignee }); await redrawDetail(); }
      if (act === 'auto') { await update(m.id, { resetCategory: true }); await redrawDetail(); }
      if (act === 'reply') App.call('open:external', `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(reSubject)}`);
      if (act === 'template') {
        App.useTemplate({ nom: m.fromName || '', email: to, subject: reSubject });
      }
      if (act === 'web') {
        const url = webmailUrl(m, acc);
        if (url) App.call('open:external', url); else App.toast('Pas de webmail connu pour cette boîte', 'error');
      }
      if (act === 'task') {
        App.editTask({ title: `Mail : ${m.subject}`, notes: `De : ${m.fromName} <${m.from}>` });
      }
    });
  }
})();
