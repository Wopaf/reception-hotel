/* Registres génériques : objets trouvés, bagagerie, maintenance, répertoire. */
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

    App.register(cfg.id, {
      title: cfg.title, icon: cfg.icon,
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
            <tbody>${items.map((x) => `<tr data-id="${x.id}">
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
          }
        });
      },
    });

    App.registerBadges = App.registerBadges || [];
    App.registerBadges.push(async () => updateBadge(await App.db.list(cfg.collection)));
  }

  const nowLocal = () => App.datetimeValue(new Date());

  // ---------- Objets trouvés ----------
  makeRegister({
    id: 'lostFound', collection: 'lostFound', title: 'Objets trouvés', icon: 'package-search', newLabel: 'Objet trouvé', newTitle: 'Nouvel objet trouvé',
    empty: 'Aucun objet enregistré.',
    tabs: [
      { id: 'kept', label: 'En stock', filter: (x) => x.status === 'En stock' },
      { id: 'back', label: 'Rendus / envoyés', filter: (x) => x.status !== 'En stock' },
      { id: 'all', label: 'Tous', filter: () => true },
    ],
    badge: null,
    search: ['item', 'room', 'guest', 'location', 'notes', 'storage'],
    defaults: () => ({ date: nowLocal(), foundBy: App.me(), status: 'En stock' }),
    fields: [
      { name: 'item', label: 'Objet', required: true, placeholder: 'Ex. : chargeur iPhone blanc' },
      { name: 'date', label: 'Trouvé le', type: 'datetime' },
      { name: 'room', label: 'Chambre', placeholder: 'Ex. : 112' },
      { name: 'location', label: 'Autre lieu', placeholder: 'Ex. : salle petit-déjeuner' },
      { name: 'guest', label: 'Client probable', placeholder: 'Nom du client' },
      { name: 'foundBy', label: 'Trouvé par', type: 'staff' },
      { name: 'storage', label: 'Rangé où ?', placeholder: 'Ex. : boîte n°3, bagagerie' },
      { name: 'status', label: 'Statut', type: 'select', options: ['En stock', 'Rendu au client', 'Envoyé par courrier', 'Donné / détruit'] },
      { name: 'returnInfo', label: 'Restitution', full: true, placeholder: 'Ex. : envoyé le 12/03, Colissimo n°…' },
      { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 },
    ],
    columns: [
      { label: 'Trouvé le', render: (x) => `<span class="nowrap">${App.fmtDateTime(x.date)}</span>` },
      { label: 'Objet', render: (x) => `<b>${esc(x.item)}</b>${x.notes ? `<div class="small muted">${esc(x.notes)}</div>` : ''}` },
      { label: 'Lieu', render: (x) => esc([x.room && 'ch. ' + x.room, x.location].filter(Boolean).join(' · ')) },
      { label: 'Client', key: 'guest' },
      { label: 'Rangé', key: 'storage' },
      { label: 'Statut', render: (x) => `<span class="pill ${x.status === 'En stock' ? 'st-doing' : 'st-done'}">${esc(x.status)}</span>${x.returnInfo ? `<div class="small muted">${esc(x.returnInfo)}</div>` : ''}` },
    ],
    rowActions: (x) => (x.status === 'En stock' ? '<button class="btn btn-sm" data-act="back">Rendu</button> <button class="btn btn-sm" data-act="mail">Prévenir</button>' : ''),
    async onAction(act, x) {
      if (act === 'back') await App.db.upsert('lostFound', { id: x.id, status: 'Rendu au client', returnInfo: `Rendu le ${new Date().toLocaleDateString('fr-FR')}${App.me() ? ' par ' + App.me() : ''}` });
      if (act === 'mail') App.useTemplate({ nom: x.guest || '', objet: x.item });
    },
  });

  // ---------- Bagagerie ----------
  makeRegister({
    id: 'luggage', collection: 'luggage', title: 'Bagagerie', icon: 'luggage', newLabel: 'Déposer des bagages', newTitle: 'Dépôt de bagages',
    empty: 'Aucun bagage en consigne.',
    tabs: [
      { id: 'in', label: 'En consigne', filter: (x) => !x.out },
      { id: 'out', label: 'Récupérés', filter: (x) => !!x.out },
      { id: 'all', label: 'Tous', filter: () => true },
    ],
    badge: (x) => !x.out,
    search: ['ticket', 'guest', 'room', 'notes', 'place'],
    sort: (a, b) => Number(b.ticket) - Number(a.ticket),
    async defaults() {
      const all = await App.db.list('luggage');
      const max = all.reduce((m, x) => Math.max(m, Number(x.ticket) || 0), 0);
      return { ticket: max + 1, dateIn: nowLocal(), pieces: 1, by: App.me() };
    },
    fields: [
      { name: 'ticket', label: 'N° de ticket', type: 'number', required: true },
      { name: 'pieces', label: 'Nombre de bagages', type: 'number' },
      { name: 'guest', label: 'Client', required: true },
      { name: 'room', label: 'Chambre' },
      { name: 'dateIn', label: 'Déposé le', type: 'datetime' },
      { name: 'pickup', label: 'Récupération prévue', type: 'datetime' },
      { name: 'place', label: 'Emplacement', placeholder: 'Ex. : étagère B' },
      { name: 'by', label: 'Pris par', type: 'staff' },
      { name: 'notes', label: 'Description / notes', type: 'textarea', rows: 2, placeholder: 'Ex. : valise rouge + sac de golf' },
      { name: 'out', label: 'Récupéré le', type: 'datetime' },
    ],
    columns: [
      { label: 'Ticket', render: (x) => `<b style="font-size:16px">#${esc(x.ticket)}</b>` },
      { label: 'Client', render: (x) => `<b>${esc(x.guest)}</b>${x.room ? ` <span class="pill">ch. ${esc(x.room)}</span>` : ''}` },
      { label: 'Bagages', render: (x) => `${esc(x.pieces)}${x.notes ? `<div class="small muted">${esc(x.notes)}</div>` : ''}` },
      { label: 'Emplacement', key: 'place' },
      { label: 'Déposé', render: (x) => `<span class="nowrap">${App.fmtDateTime(x.dateIn)}</span>` },
      { label: 'Récupération', render: (x) => (x.out ? `<span class="pill st-done">Récupéré ${App.fmtDateTime(x.out)}</span>` : `<span class="nowrap">${App.fmtDateTime(x.pickup) || '—'}</span>`) },
    ],
    rowActions: (x) => `<button class="btn btn-sm" data-act="print">${App.icon('printer')} Ticket</button> ${x.out ? '' : '<button class="btn btn-sm btn-primary" data-act="out">Récupéré</button>'}`,
    async onAction(act, x) {
      if (act === 'out') await App.db.upsert('luggage', { id: x.id, out: nowLocal() });
      if (act === 'print') {
        const part = (who) => `<h1>${esc(App.settings.hotelName || 'Consigne bagages')}</h1><div>${who}</div><div class="big">N° ${esc(x.ticket)}</div>
          <div>Client : <b>${esc(x.guest)}</b> ${x.room ? '— ch. ' + esc(x.room) : ''}</div><div>Bagages : ${esc(x.pieces)} ${x.notes ? '— ' + esc(x.notes) : ''}</div>
          <div>Déposé le ${App.fmtDateTime(x.dateIn)}</div>`;
        App.printHtml('Ticket bagage ' + x.ticket, part('Partie client — à présenter pour récupérer vos bagages') + '<div class="cut"></div>' + part('Partie à attacher au bagage'));
      }
    },
  });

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
      if (act === 'fix') await App.db.upsert('maintenance', { id: x.id, status: 'Résolu', resolvedAt: nowLocal() });
    },
  });

  // ---------- Répertoire ----------
  const CONTACT_CATS = ['Urgences', 'Taxis / transports', 'Restaurants', 'Techniciens / dépannage', 'Fournisseurs', 'Direction / équipe', 'Tourisme / loisirs', 'Santé', 'Autre'];
  makeRegister({
    id: 'contacts', collection: 'contacts', title: 'Répertoire', icon: 'book-user', newLabel: 'Nouveau contact', newTitle: 'Nouveau contact',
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
