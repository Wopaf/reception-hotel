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
        <div class="toolbar">
          <button class="btn btn-primary" data-new>${App.icon('plus')} Nouvelle tâche / rappel</button>
          <div class="tabs" style="margin:0;border:0">${TABS.map(([id, label, f]) => `<button class="tab ${state.tab === id ? 'active' : ''}" data-tab="${id}">${label}<span class="n">${all.filter(f).length}</span></button>`).join('')}</div>
          <span class="spacer"></span>
          <input type="search" class="search" placeholder="Rechercher" value="${esc(state.q)}" data-q>
          ${state.tab === 'done' && items.length ? '<button class="btn btn-danger" data-purge>Supprimer les terminées</button>' : ''}
        </div>
        <div class="card" style="padding:4px 0" data-list>${items.length ? items.map(App.taskLine).join('') : '<div class="empty">' + App.icon('thumbs-up') + ' Rien ici</div>'}</div>`;

      App.bindTaskLines(el.querySelector('[data-list]'), all);
      el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; App.refresh(); }));
      el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; App.refresh(); }, 300));
      el.querySelector('[data-new]').addEventListener('click', () => App.editTask());
      el.querySelector('[data-purge]')?.addEventListener('click', async () => {
        if (!(await App.confirm(`Supprimer définitivement les ${items.length} tâches terminées affichées ?`))) return;
        for (const t of items) await App.db.remove('tasks', t.id);
        App.refresh();
      });
    },
    async selftest(el) {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      if (el.querySelector('[data-qtitle]')) throw new Error('le panneau d’ajout rapide est encore sur la page');
      el.querySelector('[data-new]').click();
      await wait(200);
      App.$('.modal [name="title"]').value = 'Test réveil';
      // Calendrier maison : ouverture, choix d'un jour, de l'heure, validation.
      const field = App.$('.modal .dp-field');
      if (!field) throw new Error('le champ date n’utilise pas le nouveau calendrier');
      field.click();
      await wait(150);
      const pop = App.$('.dp-pop');
      if (!pop) throw new Error('le calendrier ne s’ouvre pas');
      pop.querySelector('[data-nav="1"]').click();
      [...pop.querySelectorAll('.dp-day:not(.out)')].find((d) => d.textContent === '15').click();
      pop.querySelector('[data-t="h"][data-d="1"]').click();
      console.log('SHOT calendar');
      await wait(400);
      pop.querySelector('[data-ok]').click();
      const due = App.$('.modal [name="due"]').value;
      if (!/^\d{4}-\d{2}-15T\d{2}:\d{2}$/.test(due)) throw new Error('date choisie incorrecte : ' + due);
      if (!/15/.test(field.textContent)) throw new Error('le champ n’affiche pas la date choisie');
      App.$('.modal [type=submit]').click();
      await wait(400);
      const tasks = await App.db.list('tasks');
      if (!tasks.some((t) => t.title === 'Test réveil' && t.due === due)) throw new Error('tâche non créée');
    },
  });
})();
