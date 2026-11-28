/* Tableau de bord : l'essentiel du moment en un coup d'œil. */
(function () {
  const { esc } = App;

  App.register('dashboard', {
    title: 'Tableau de bord', icon: 'layout-dashboard',
    async render(el) {
      const [mails, tasks, notes, luggage, maint] = await Promise.all([
        App.loadMails(), App.db.list('tasks'), App.db.list('handover'), App.db.list('luggage'), App.db.list('maintenance'),
      ]);
      const now = new Date();
      const endOfDay = new Date(); endOfDay.setHours(23, 59, 59, 999);
      const todo = mails.filter((m) => m.status === 'todo');
      const doing = mails.filter((m) => m.status === 'doing');
      const notifyCats = new Set(App.categories.filter((c) => c.notify).map((c) => c.id));
      const urgentMails = todo.filter((m) => notifyCats.has(m.categoryId)).slice(0, 6);
      const dueTasks = tasks.filter((t) => !t.done && t.due && new Date(t.due) <= endOfDay).sort((a, b) => a.due.localeCompare(b.due));
      const lateCount = dueTasks.filter((t) => new Date(t.due) < now).length;
      const unread = App.me() ? App.unreadHandover(notes) : [];
      const lastNotes = notes.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 3);
      const stored = luggage.filter((x) => !x.out);
      const openMaint = maint.filter((x) => x.status !== 'Résolu');
      const blocked = openMaint.filter((x) => x.roomBlocked);

      const byCat = {};
      for (const m of [...todo, ...doing]) byCat[m.categoryId || ''] = (byCat[m.categoryId || ''] || 0) + 1;

      const hello = App.me() ? `Bonjour ${esc(App.me())}` : 'Bonjour';
      el.innerHTML = `
        <div class="row" style="justify-content:space-between;margin-bottom:16px">
          <div><h2 style="font-size:20px">${hello}</h2><div class="muted">${now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div></div>
          ${App.me() ? '' : '<div class="small muted">Astuce : choisissez votre nom en haut à droite (ajoutez l\'équipe dans Paramètres).</div>'}
        </div>
        <div class="grid grid-4">
          <div class="card stat" data-go="mails"><span class="l">${App.icon('mail')} Mails à traiter</span><span class="v">${todo.length}</span><span class="small muted">${doing.length} en cours</span></div>
          <div class="card stat" data-go="tasks"><span class="l">${App.icon('alarm-clock')} Tâches du jour</span><span class="v">${dueTasks.length}</span><span class="small" style="color:${lateCount ? 'var(--danger)' : 'var(--muted)'}">${lateCount} en retard</span></div>
          <div class="card stat" data-go="handover"><span class="l">${App.icon('notebook-pen')} Notes non lues</span><span class="v">${App.me() ? unread.length : '—'}</span><span class="small muted">${notes.length} notes au total</span></div>
          <div class="card stat" data-go="maintenance"><span class="l">${App.icon('wrench')} Maintenance</span><span class="v">${openMaint.length}</span><span class="small" style="color:${blocked.length ? 'var(--danger)' : 'var(--muted)'}">${blocked.length} chambre(s) hors service</span></div>
        </div>

        <div class="grid grid-2" style="margin-top:16px">
          <div>
            <div class="card">
              <div class="card-head"><h2>${App.icon('alarm-clock')} À faire aujourd'hui</h2><button class="btn btn-sm" data-new-task>+ Rappel</button></div>
              <div data-tasks>${dueTasks.length ? dueTasks.map(App.taskLine).join('') : '<div class="muted small">Rien de prévu pour aujourd\'hui.</div>'}</div>
            </div>
            <div class="card">
              <div class="card-head"><h2>${App.icon('flame')} Mails importants à traiter</h2><button class="btn btn-sm" data-go="mails">Tout voir</button></div>
              ${urgentMails.length ? urgentMails.map((m) => `<div class="list-line" data-go="mails"><div class="grow"><div class="ellipsis"><b>${esc(m.fromName || m.from)}</b> — ${esc(m.subject)}</div><div class="row small" style="margin-top:3px">${App.catPill(m.categoryId)} <span class="muted">${App.fmtShort(m.date)}</span></div></div></div>`).join('') : '<div class="muted small">Aucun mail important en attente.</div>'}
              ${Object.keys(byCat).length ? `<div class="chips" style="margin-top:12px">${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${App.catPill(id)}<b class="small" style="margin-right:8px">${n}</b>`).join('')}</div>` : ''}
            </div>
          </div>
          <div>
            <div class="card">
              <div class="card-head"><h2>${App.icon('notebook-pen')} Dernières notes de passation</h2><button class="btn btn-sm" data-go="handover">Ouvrir</button></div>
              ${lastNotes.length ? lastNotes.map((n) => `<div class="list-line"><div class="grow">
                <div class="small muted">${n.important ? '<span class="pill st-todo">' + App.icon('triangle-alert') + '</span> ' : ''}<b>${esc(n.author || '—')}</b> · ${esc(n.shift || '')} · ${App.fmtDateTime(n.createdAt)}</div>
                <div class="pre" style="max-height:90px;overflow:hidden">${esc(n.text)}</div></div></div>`).join('') : '<div class="muted small">Aucune note.</div>'}
            </div>
            <div class="card">
              <div class="card-head"><h2>${App.icon('luggage')} Bagagerie</h2><button class="btn btn-sm" data-go="luggage">Ouvrir</button></div>
              ${stored.length ? stored.slice(0, 6).map((x) => `<div class="list-line"><b>#${esc(x.ticket)}</b><span class="grow">${esc(x.guest)} ${x.room ? '· ch. ' + esc(x.room) : ''}</span><span class="small muted">${x.pickup ? 'retrait ' + App.fmtDateTime(x.pickup) : ''}</span></div>`).join('') : '<div class="muted small">Aucun bagage en consigne.</div>'}
            </div>
            ${blocked.length ? `<div class="card"><h2 style="margin-bottom:8px">${App.icon('ban')} Chambres hors service</h2>${blocked.map((x) => `<div class="list-line"><b>${esc(x.room)}</b><span class="grow">${esc(x.issue)}</span></div>`).join('')}</div>` : ''}
          </div>
        </div>`;

      el.addEventListener('click', (e) => {
        const go = e.target.closest('[data-go]');
        if (go && !e.target.closest('.task')) App.go(go.dataset.go);
      });
      el.querySelector('[data-new-task]').addEventListener('click', () => App.editTask());
      App.bindTaskLines(el.querySelector('[data-tasks]'), tasks);
    },
  });
})();
