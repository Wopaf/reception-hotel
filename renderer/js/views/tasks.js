/* Tâches et rappels : réveils, taxis, rappels clients… avec alerte à l'heure prévue. */
(function () {
  const { esc } = App;
  const TYPES = ['Rappel', 'Réveil', 'Taxi', 'Rappeler un client', 'Commande / livraison', 'Ménage / chambre', 'Autre'];
  const ICONS = { 'Réveil': 'alarm-clock', 'Taxi': 'car-taxi-front', 'Rappeler un client': 'phone', 'Commande / livraison': 'package', 'Ménage / chambre': 'brush', 'Rappel': 'bell', 'Autre': 'circle' };
  const state = { tab: 'open', q: '' };

  const FIELDS = [
    { name: 'title', label: 'Quoi ?', required: true, full: true, placeholder: 'Ex. : Réveil M. Martin' },
    { name: 'type', label: 'Type', type: 'select', options: TYPES },
    { name: 'due', label: 'Pour quand ?', type: 'datetime', hint: 'Une alerte sonne à cette heure-là' },
    { name: 'room', label: 'Chambre', placeholder: 'Ex. : 204' },
    { name: 'assignee', label: 'Pour qui ?', type: 'staff', placeholder: 'Toute l\'équipe' },
    { name: 'repeat', label: 'Répétition', type: 'select', options: [{ value: 'none', label: 'Une seule fois' }, { value: 'daily', label: 'Tous les jours' }, { value: 'weekly', label: 'Toutes les semaines' }] },
    { name: 'notes', label: 'Détails', type: 'textarea', rows: 3 },
  ];

  App.editTask = async (values = {}) => {
    const v = { type: 'Rappel', repeat: 'none', due: App.datetimeValue(new Date(Date.now() + 3600000)), ...values };
    const saved = await App.formModal({
      title: values.id ? 'Modifier la tâche' : 'Nouvelle tâche / rappel',
      fields: FIELDS, values: v,
      onSave: (data) => {
        if (values.id && data.due !== values.due) data.notified = false;
        return App.db.upsert('tasks', data);
      },
    });
    if (saved) { App.toast('Tâche enregistrée', 'ok'); App.refreshIf('tasks', 'dashboard'); App.updateTaskBadge(); }
  };

  const isLate = (t) => !t.done && t.due && new Date(t.due) < new Date();
  const isToday = (t) => t.due && new Date(t.due).toDateString() === new Date().toDateString();

  App.updateTaskBadge = async (tasks) => {
    tasks = tasks || (await App.db.list('tasks'));
    const n = tasks.filter((t) => !t.done && (isLate(t) || isToday(t))).length;
    const el = document.getElementById('count-tasks');
    if (el) el.textContent = n ? String(n) : '';
  };

  App.toggleTask = async (t) => {
    const done = !t.done;
    await App.db.upsert('tasks', { id: t.id, done, doneAt: done ? new Date().toISOString() : null, doneBy: done ? App.me() : '' });
    if (done && t.repeat && t.repeat !== 'none' && t.due) {
      const next = new Date(t.due);
      do next.setDate(next.getDate() + (t.repeat === 'weekly' ? 7 : 1)); while (next < new Date());
      const { id, createdAt, updatedAt, doneAt, doneBy, ...rest } = t;
      await App.db.upsert('tasks', { ...rest, due: App.datetimeValue(next), done: false, notified: false });
      App.toast('Prochaine occurrence créée le ' + App.fmtDateTime(next), 'ok');
    }
    App.updateTaskBadge();
  };

  App.taskLine = (t) => `
    <div class="task ${t.done ? 'done' : ''} ${isLate(t) ? 'late' : ''}" data-id="${t.id}">
      <input type="checkbox" data-toggle ${t.done ? 'checked' : ''} title="Fait">
      <div style="flex:1;min-width:0">
        <div class="title">${App.icon(ICONS[t.type] || 'circle')} <b>${esc(t.title)}</b> ${t.room ? `<span class="pill">ch. ${esc(t.room)}</span>` : ''} ${t.repeat && t.repeat !== 'none' ? '<span class="small muted">' + App.icon('repeat') + '</span>' : ''}</div>
        <div class="small muted"><span class="when">${t.due ? App.fmtDateTime(t.due) : 'Sans échéance'}${isLate(t) ? ' — en retard' : ''}</span>${t.assignee ? ` · ${App.icon('user')} ${esc(t.assignee)}` : ''}${t.done && t.doneBy ? ` · fait par ${esc(t.doneBy)}` : ''}</div>
        ${t.notes ? `<div class="small pre" style="margin-top:4px">${esc(t.notes)}</div>` : ''}
      </div>
      <button class="icon-btn" data-edit title="Modifier">${App.icon('pencil')}</button>
      <button class="icon-btn" data-del title="Supprimer">${App.icon('trash-2')}</button>
    </div>`;

  App.bindTaskLines = (root, tasks) => {
    root.addEventListener('click', async (e) => {
      const line = e.target.closest('.task');
      if (!line) return;
      const t = tasks.find((x) => x.id === line.dataset.id);
      if (!t) return;
      if (e.target.closest('[data-toggle]')) { await App.toggleTask(t); App.refresh(); }
      else if (e.target.closest('[data-edit]')) App.editTask(t);
      else if (e.target.closest('[data-del]')) {
        if (await App.confirm(`Supprimer « ${t.title} » ?`)) { await App.db.remove('tasks', t.id); App.refresh(); App.updateTaskBadge(); }
      }
    });
  };

  const TABS = [
    ['open', 'À faire', (t) => !t.done],
    ['today', 'Aujourd\'hui', (t) => !t.done && (isToday(t) || isLate(t))],
    ['late', 'En retard', isLate],
    ['done', 'Terminées', (t) => t.done],
    ['all', 'Toutes', () => true],
  ];

  App.register('tasks', {
    title: 'Tâches et rappels', icon: 'alarm-clock',
    async render(el) {
      const all = await App.db.list('tasks');
      App.updateTaskBadge(all);
      const filter = TABS.find((t) => t[0] === state.tab)[2];
      const items = all.filter((t) => filter(t) && App.match(state.q, t.title, t.room, t.notes, t.assignee))
        .sort((a, b) => (state.tab === 'done' ? (a.doneAt < b.doneAt ? 1 : -1) : String(a.due || '9').localeCompare(String(b.due || '9'))));
      el.innerHTML = `
        <div class="card">
          <div class="row" style="flex-wrap:wrap">
            <select data-qt>${TYPES.map((t) => `<option>${t}</option>`).join('')}</select>
            <input type="text" data-qtitle placeholder="Ajout rapide : ex. Taxi pour l'aéroport" style="flex:1;min-width:220px">
            <input type="text" data-qroom placeholder="Chambre" style="width:90px">
            <input type="datetime-local" data-qdue value="${App.datetimeValue(new Date(Date.now() + 3600000))}">
            <button class="btn btn-primary" data-qadd>Ajouter</button>
            <button class="btn" data-new>Formulaire complet…</button>
          </div>
        </div>
        <div class="toolbar" style="margin-top:16px">
          <div class="tabs" style="margin:0;border:0">${TABS.map(([id, label, f]) => `<button class="tab ${state.tab === id ? 'active' : ''}" data-tab="${id}">${label}<span class="n">${all.filter(f).length}</span></button>`).join('')}</div>
          <span class="spacer"></span>
          <input type="search" class="search" placeholder="Rechercher" value="${esc(state.q)}" data-q>
          ${state.tab === 'done' && items.length ? '<button class="btn btn-danger" data-purge>Supprimer les terminées</button>' : ''}
        </div>
        <div class="card" style="padding:4px 0" data-list>${items.length ? items.map(App.taskLine).join('') : '<div class="empty">' + App.icon('thumbs-up') + ' Rien ici</div>'}</div>`;

      App.bindTaskLines(el.querySelector('[data-list]'), all);
      el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; App.refresh(); }));
      el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; App.refresh(); }, 300));
      el.querySelector('[data-new]').addEventListener('click', () => App.editTask({ type: el.querySelector('[data-qt]').value }));
      const quickAdd = async () => {
        const title = el.querySelector('[data-qtitle]').value.trim();
        if (!title) return App.toast('Indiquez la tâche', 'error');
        await App.db.upsert('tasks', {
          title, type: el.querySelector('[data-qt]').value, room: el.querySelector('[data-qroom]').value.trim(),
          due: el.querySelector('[data-qdue]').value, repeat: 'none', notes: '', assignee: '',
        });
        App.toast('Ajouté', 'ok');
        App.refresh();
      };
      el.querySelector('[data-qadd]').addEventListener('click', quickAdd);
      el.querySelector('[data-qtitle]').addEventListener('keydown', (e) => { if (e.key === 'Enter') quickAdd(); });
      el.querySelector('[data-purge]')?.addEventListener('click', async () => {
        if (!(await App.confirm(`Supprimer définitivement les ${items.length} tâches terminées affichées ?`))) return;
        for (const t of items) await App.db.remove('tasks', t.id);
        App.refresh();
      });
    },
    async selftest(el) {
      el.querySelector('[data-qtitle]').value = 'Test réveil';
      el.querySelector('[data-qadd]').click();
      await new Promise((r) => setTimeout(r, 200));
      const tasks = await App.db.list('tasks');
      if (!tasks.some((t) => t.title === 'Test réveil')) throw new Error('tâche non créée');
    },
  });
})();
