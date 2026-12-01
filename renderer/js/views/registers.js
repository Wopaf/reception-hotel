/* Registres génériques : maintenance, répertoire (les objets trouvés ont leur propre page : lostfound.js). */
(function () {
  const { esc } = App;

  App.printHtml = (title, html) => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
      <style>body{font-family:"Segoe UI",sans-serif;margin:16px}h1{font-size:20px;margin:0 0 6px}.big{font-size:56px;font-weight:800;margin:8px 0}.cut{border-top:2px dashed #999;margin:28px 0}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px;text-align:left;font-size:12px}</style>
      </head><body>${html}</body></html>`);
    doc.close();
    setTimeout(() => { frame.contentWindow.print(); setTimeout(() => frame.remove(), 1000); }, 100);
  };

  function makeRegister(cfg) {
    const state = { tab: cfg.tabs ? cfg.tabs[0].id : 'all', q: '' };

    const updateBadge = (items) => {
      if (!cfg.badge) return;
      const el = document.getElementById('count-' + cfg.id);
      const n = items.filter(cfg.badge).length;
      if (el) el.textContent = n ? String(n) : '';
    };

    const edit = async (values) => {
      const isNew = !values.id;
      const v = isNew ? { ...(cfg.defaults ? await cfg.defaults() : {}), ...values } : values;
      const saved = await App.formModal({
        title: isNew ? cfg.newTitle : 'Modifier', fields: cfg.fields, values: v, wide: cfg.wide,
        onSave: (data) => App.db.upsert(cfg.collection, data),
      });
      if (saved) { App.toast('Enregistré', 'ok'); App.refresh(); }
    };

    // Fiche d'une ligne (si cfg.detail) : comme pour les objets trouvés, un clic sur la ligne l'ouvre.
    const show = async (x) => {
      const d = cfg.detail;
      const row = ([label, value]) => (value ? `<div class="lf-row"><span class="muted">${esc(label)}</span><span>${value}</span></div>` : '');
      await App.modal({
        title: d.title, cls: 'lf-modal', cancelLabel: 'Fermer',
        html: `
          <div class="lf-detail-head">
            <span class="lf-ico lg">${App.icon(d.icon)}</span>
            <div class="grow"><h3>${esc(d.heading(x))}</h3>${d.pills(x)}</div>
          </div>
          <div class="lf-rows">${d.rows(x).map(row).join('')}</div>
          <div class="lf-actions">
            <button type="button" class="btn" data-d="edit">${App.icon('pencil')} Modifier</button>
            ${d.actions ? d.actions(x) : ''}
            <span class="spacer"></span>
            <button type="button" class="icon-btn lf-del" data-d="del" title="Supprimer">${App.icon('trash-2')}</button>
          </div>`,
        onOpen(body, close) {
          body.addEventListener('click', async (e) => {
            const b = e.target.closest('[data-d], [data-act]');
            if (!b) return;
            if (b.dataset.d === 'edit') { close(); return edit(x); }
            if (b.dataset.d === 'del') {
              if (!(await App.confirm('Supprimer cette ligne ?', 'Supprimer'))) return;
              await App.db.remove(cfg.collection, x.id);
              App.toast('Supprimé', 'ok');
            } else if (b.dataset.act && cfg.onAction) await cfg.onAction(b.dataset.act, x);
            close();
            App.refresh();
          });
        },
      });
    };

    App.register(cfg.id, {
      title: cfg.title, icon: cfg.icon, parent: cfg.parent,
      async render(el) {
        const all = await App.db.list(cfg.collection);
        updateBadge(all);
        const tab = cfg.tabs ? cfg.tabs.find((t) => t.id === state.tab) : null;
        const items = all
          .filter((x) => (!tab || tab.filter(x)) && App.match(state.q, ...cfg.search.map((k) => x[k])))
          .sort(cfg.sort || ((a, b) => (a.createdAt < b.createdAt ? 1 : -1)));
        el.innerHTML = `
          ${cfg.intro ? `<p class="muted" style="margin:0 0 12px">${cfg.intro}</p>` : ''}
          <div class="toolbar">
            ${cfg.tabs ? `<div class="tabs" style="margin:0;border:0">${cfg.tabs.map((t) => `<button class="tab ${state.tab === t.id ? 'active' : ''}" data-tab="${t.id}">${esc(t.label)}<span class="n">${all.filter(t.filter).length}</span></button>`).join('')}</div>` : ''}
            <input type="search" class="search" placeholder="Rechercher" value="${esc(state.q)}" data-q>
            <span class="spacer"></span>
            ${cfg.toolbar ? cfg.toolbar(items) : ''}
            <button class="btn btn-primary" data-new>+ ${esc(cfg.newLabel)}</button>
          </div>
          ${items.length ? `
          <div class="table-wrap"><table class="table">
            <thead><tr>${cfg.columns.map((c) => `<th>${esc(c.label)}</th>`).join('')}<th></th></tr></thead>
            <tbody>${items.map((x) => `<tr data-id="${x.id}" ${cfg.detail ? 'class="row-click" title="Cliquer pour voir le détail"' : ''}>
              ${cfg.columns.map((c) => `<td>${c.render ? c.render(x) : esc(x[c.key])}</td>`).join('')}
              <td class="actions">${cfg.rowActions ? cfg.rowActions(x) : ''}
                <button class="icon-btn" data-edit title="Modifier">${App.icon('pencil')}</button>
                <button class="icon-btn" data-del title="Supprimer">${App.icon('trash-2')}</button></td>
            </tr>`).join('')}</tbody>
          </table></div>` : `<div class="empty card">${esc(cfg.empty || 'Rien à afficher.')}</div>`}`;

        el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; App.refresh(); }));
        el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => {
          state.q = e.target.value;
          App.refresh().then(() => { const n = App.$('#view [data-q]'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); });
        }, 300));
        el.querySelector('[data-new]').addEventListener('click', () => edit({}));
        el.addEventListener('click', async (e) => {
          const tool = e.target.closest('[data-tool]');
          if (tool && cfg.onTool) return cfg.onTool(tool.dataset.tool, items);
          const row = e.target.closest('tr[data-id]');
          if (!row) return;
          const x = all.find((i) => i.id === row.dataset.id);
          const act = e.target.closest('[data-act]');
          if (act && cfg.onAction) { await cfg.onAction(act.dataset.act, x); return App.refresh(); }
          if (e.target.closest('[data-edit]')) return edit(x);
          if (e.target.closest('[data-del]')) {
            if (await App.confirm('Supprimer cette ligne ?')) { await App.db.remove(cfg.collection, x.id); App.refresh(); }
            return;
          }
          if (cfg.detail && !e.target.closest('button, a, input, select')) show(x);
        });
      },
    });

    App.registerBadges = App.registerBadges || [];
    App.registerBadges.push(async () => updateBadge(await App.db.list(cfg.collection)));
  }

  const nowLocal = () => App.datetimeValue(new Date());

  // ---------- Maintenance ----------
  const PRIOS = ['Urgent', 'Normal', 'Quand possible'];
  makeRegister({
    id: 'maintenance', collection: 'maintenance', title: 'Maintenance', icon: 'wrench', newLabel: 'Signaler un problème', newTitle: 'Nouveau problème technique',
    empty: 'Aucun problème signalé.',
    tabs: [
      { id: 'open', label: 'À réparer', filter: (x) => x.status !== 'Résolu' },
      { id: 'done', label: 'Résolus', filter: (x) => x.status === 'Résolu' },
      { id: 'all', label: 'Tous', filter: () => true },
    ],
    badge: (x) => x.status !== 'Résolu' && x.priority === 'Urgent',
    search: ['room', 'issue', 'reportedBy', 'notes', 'assignedTo'],
    sort: (a, b) => PRIOS.indexOf(a.priority) - PRIOS.indexOf(b.priority) || (a.createdAt < b.createdAt ? 1 : -1),
    defaults: () => ({ date: nowLocal(), reportedBy: App.me(), priority: 'Normal', status: 'Signalé', roomBlocked: false }),
    fields: [
      { name: 'room', label: 'Chambre / lieu', required: true, placeholder: 'Ex. : 305 ou ascenseur' },
      { name: 'priority', label: 'Priorité', type: 'select', options: PRIOS },
      { name: 'issue', label: 'Problème', type: 'textarea', rows: 3, required: true, placeholder: 'Ex. : la climatisation ne refroidit plus' },
      { name: 'reportedBy', label: 'Signalé par', type: 'staff' },
      { name: 'date', label: 'Signalé le', type: 'datetime' },
      { name: 'assignedTo', label: 'Confié à', placeholder: 'Technicien, prestataire…' },
      { name: 'status', label: 'Statut', type: 'select', options: ['Signalé', 'En cours', 'En attente de pièce', 'Résolu'] },
      { name: 'roomBlocked', label: 'Chambre hors service (ne pas vendre)', type: 'checkbox', full: true },
      { name: 'notes', label: 'Suivi', type: 'textarea', rows: 2 },
    ],
    columns: [
      { label: 'Lieu', render: (x) => `<b>${esc(x.room)}</b>${x.roomBlocked && x.status !== 'Résolu' ? '<div><span class="pill st-todo">' + App.icon('ban') + ' Hors service</span></div>' : ''}` },
      { label: 'Priorité', render: (x) => `<span class="pill ${x.priority === 'Urgent' ? 'st-todo' : x.priority === 'Normal' ? 'st-doing' : ''}">${esc(x.priority)}</span>` },
      { label: 'Problème', render: (x) => `${esc(x.issue)}${x.notes ? `<div class="small muted">${esc(x.notes)}</div>` : ''}` },
      { label: 'Signalé', render: (x) => `<span class="nowrap">${App.fmtDateTime(x.date)}</span><div class="small muted">${esc(x.reportedBy)}</div>` },
      { label: 'Confié à', key: 'assignedTo' },
      { label: 'Statut', render: (x) => `<span class="pill ${x.status === 'Résolu' ? 'st-done' : 'st-doing'}">${esc(x.status)}</span>` },
    ],
    rowActions: (x) => (x.status !== 'Résolu' ? '<button class="btn btn-sm btn-primary" data-act="fix">Résolu</button>' : ''),
    toolbar: () => '<button class="btn" data-tool="print">' + App.icon('printer') + ' Imprimer la liste</button>',
    onTool(tool, items) {
      if (tool !== 'print') return;
      const rows = items.map((x) => `<tr><td>${esc(x.room)}</td><td>${esc(x.priority)}</td><td>${esc(x.issue)}</td><td>${esc(x.status)}</td><td>${esc(x.assignedTo || '')}</td></tr>`).join('');
      App.printHtml('Maintenance', `<h1>Maintenance — ${new Date().toLocaleDateString('fr-FR')}</h1><table><tr><th>Lieu</th><th>Priorité</th><th>Problème</th><th>Statut</th><th>Confié à</th></tr>${rows}</table>`);
    },
    async onAction(act, x) {
      if (act === 'fix') { await App.db.upsert('maintenance', { id: x.id, status: 'Résolu', resolvedAt: nowLocal() }); App.toast('Problème marqué comme résolu', 'ok'); }
      if (act === 'reopen') { await App.db.upsert('maintenance', { id: x.id, status: 'Signalé', resolvedAt: '' }); App.toast('Problème rouvert', 'ok'); }
    },
    detail: {
      title: 'Maintenance', icon: 'wrench',
      heading: (x) => x.room,
      pills: (x) => `<span class="pill ${x.status === 'Résolu' ? 'st-done' : 'st-doing'}">${esc(x.status)}</span>
        <span class="pill ${x.priority === 'Urgent' ? 'st-todo' : x.priority === 'Normal' ? 'st-doing' : ''}">${esc(x.priority)}</span>
        ${x.roomBlocked && x.status !== 'Résolu' ? `<span class="pill st-todo">${App.icon('ban')} Hors service</span>` : ''}`,
      rows: (x) => [
        ['Problème', esc(x.issue)],
        ['Signalé le', esc(App.fmtDateTime(x.date))],
        ['Signalé par', esc(x.reportedBy)],
        ['Confié à', esc(x.assignedTo)],
        ['Suivi', esc(x.notes)],
        ['Résolu le', x.status === 'Résolu' && x.resolvedAt ? esc(App.fmtDateTime(x.resolvedAt)) : ''],
      ],
      actions: (x) => (x.status !== 'Résolu'
        ? `<button type="button" class="btn btn-primary" data-act="fix">${App.icon('check')} Résolu</button>`
        : `<button type="button" class="btn" data-act="reopen">${App.icon('undo-2')} Rouvrir</button>`),
    },
  });

  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['fiche maintenance', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const tmp = await App.db.upsert('maintenance', { room: 'Zz 999', issue: 'Fuite test', priority: 'Normal', status: 'Signalé', date: nowLocal() });
    App.views.maintenance && (await App.go('maintenance'));
    const tr = App.$(`#view tr[data-id="${tmp.id}"]`);
    if (!tr) throw new Error('la ligne de maintenance n’apparaît pas');
    tr.querySelector('td').click();
    await wait(250);
    const m = App.$('.lf-modal');
    if (!m || !/Fuite test/.test(m.textContent)) throw new Error('la fiche de maintenance ne s’ouvre pas au clic');
    console.log('SHOT maintenance-detail');
    await wait(300);
    m.querySelector('[data-act="fix"]').click();
    await wait(400);
    if ((await App.db.list('maintenance')).find((x) => x.id === tmp.id)?.status !== 'Résolu') throw new Error('« Résolu » depuis la fiche ne fonctionne pas');
    await App.db.remove('maintenance', tmp.id);
    await App.refresh();
  }]);

  // ---------- Répertoire ----------
  const CONTACT_CATS = ['Urgences', 'Taxis / transports', 'Restaurants', 'Techniciens / dépannage', 'Fournisseurs', 'Direction / équipe', 'Tourisme / loisirs', 'Santé', 'Autre'];
  makeRegister({
    id: 'contacts', parent: 'dashboard', collection: 'contacts', title: 'Répertoire', icon: 'book-user', newLabel: 'Nouveau contact', newTitle: 'Nouveau contact',
    empty: 'Aucun contact.',
    tabs: [{ id: 'all', label: 'Tous', filter: () => true }, ...CONTACT_CATS.map((c) => ({ id: c, label: c, filter: (x) => x.category === c }))],
    search: ['name', 'category', 'phone', 'email', 'notes', 'address'],
    sort: (a, b) => CONTACT_CATS.indexOf(a.category) - CONTACT_CATS.indexOf(b.category) || a.name.localeCompare(b.name),
    defaults: () => ({ category: 'Autre' }),
    fields: [
      { name: 'name', label: 'Nom', required: true },
      { name: 'category', label: 'Catégorie', type: 'select', options: CONTACT_CATS },
      { name: 'phone', label: 'Téléphone', type: 'tel' },
      { name: 'email', label: 'E-mail', type: 'email' },
      { name: 'address', label: 'Adresse', full: true },
      { name: 'notes', label: 'Notes', type: 'textarea', rows: 2, placeholder: 'Horaires, tarifs négociés, code client…' },
    ],
    columns: [
      { label: 'Nom', render: (x) => `<b>${esc(x.name)}</b>${x.address ? `<div class="small muted">${esc(x.address)}</div>` : ''}` },
      { label: 'Catégorie', render: (x) => `<span class="pill">${esc(x.category)}</span>` },
      { label: 'Téléphone', render: (x) => (x.phone ? `<span class="nowrap" style="font-size:15px;font-weight:600">${esc(x.phone)}</span>` : '') },
      { label: 'E-mail', render: (x) => (x.email ? `<a href="#" data-act="mail">${esc(x.email)}</a>` : '') },
      { label: 'Notes', render: (x) => `<span class="small">${esc(x.notes)}</span>` },
    ],
    rowActions: (x) => (x.phone ? '<button class="btn btn-sm" data-act="copy">' + App.icon('copy') + ' N°</button>' : ''),
    async onAction(act, x) {
      if (act === 'copy') App.copy(x.phone, 'Numéro copié');
      if (act === 'mail') App.call('open:external', 'mailto:' + x.email);
    },
  });
})();
