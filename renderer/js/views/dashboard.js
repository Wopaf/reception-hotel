/* Tableau de bord : l'essentiel du moment en un coup d'œil. */
(function () {
  const { esc } = App;

  const initials = (s) => String(s || '?').split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

  // Tuile chiffrée cliquable en haut de page. alert : la tuile passe en mode « attention ».
  const tile = ({ go, icon, label, value, sub, alert }) => `
    <button type="button" class="dash-tile ${alert ? 'alert' : ''}" data-go="${go}">
      <span class="dash-tile-ic">${App.icon(icon)}</span>
      <span class="dash-tile-txt">
        <span class="dash-tile-v">${value}</span>
        <span class="dash-tile-l">${label}</span>
        <span class="dash-tile-s">${sub}</span>
      </span>
      <span class="dash-tile-go">${App.icon('arrow-right')}</span>
    </button>`;

  const panel = (icon, title, action, body, cls = '') => `
    <section class="card dash-panel ${cls}">
      <div class="dash-panel-head"><h2>${App.icon(icon)} ${title}</h2>${action || ''}</div>
      <div class="dash-panel-body">${body}</div>
    </section>`;

  App.register('dashboard', {
    title: 'Tableau de bord', icon: 'layout-dashboard',
    async render(el) {
      const [mails, tasks, notes, luggage, maint] = await Promise.all([
        App.loadMails(), App.db.list('tasks'), App.db.list('handover'), App.db.list('luggage'), App.db.list('maintenance'),
      ]);
      const now = new Date();
      const endOfDay = new Date(); endOfDay.setHours(23, 59, 59, 999);
      const inbox = mails.filter((m) => !m.box); // hors archives et spam
      const todo = inbox.filter((m) => m.status === 'todo');
      const doing = inbox.filter((m) => m.status === 'doing');
      const notifyCats = new Set(App.categories.filter((c) => c.notify).map((c) => c.id));
      // Mails à traiter : les catégories importantes d'abord, puis les plus récents.
      const toShow = [...todo].sort((a, b) => (notifyCats.has(b.categoryId) - notifyCats.has(a.categoryId)) || (a.date < b.date ? 1 : -1)).slice(0, 7);
      const dueTasks = tasks.filter((t) => !t.done && t.due && new Date(t.due) <= endOfDay).sort((a, b) => a.due.localeCompare(b.due));
      const lateCount = dueTasks.filter((t) => new Date(t.due) < now).length;
      const unread = App.me() ? App.unreadHandover(notes) : [];
      const unreadIds = new Set(unread.map((n) => n.id));
      const lastNotes = [...notes].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 3);
      const stored = luggage.filter((x) => !x.out);
      const openMaint = maint.filter((x) => x.status !== 'Résolu');
      const blocked = openMaint.filter((x) => x.roomBlocked);

      // Répartition des mails non traités par catégorie (barres).
      const byCat = {};
      for (const m of [...todo, ...doing]) byCat[m.categoryId || ''] = (byCat[m.categoryId || ''] || 0) + 1;
      const catRows = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
      const catMax = Math.max(1, ...catRows.map((r) => r[1]));
      const catName = (id) => App.categories.find((c) => c.id === id)?.name || 'Non classé';

      const h = now.getHours();
      const hello = `${h < 18 && h >= 5 ? 'Bonjour' : 'Bonsoir'}${App.me() ? ' ' + esc(App.me()) : ''}`;

      const mailsBody = toShow.length ? `<div class="dash-mails">${toShow.map((m) => `
          <button type="button" class="dash-mail" data-mail="${esc(m.id)}">
            <span class="client-avatar">${esc(initials(m.fromName || m.from))}</span>
            <span class="grow">
              <span class="dash-mail-top"><b class="ellipsis">${esc(m.fromName || m.from)}</b><span class="small muted nowrap">${App.fmtShort(m.date)}</span></span>
              <span class="ellipsis dash-mail-subj">${esc(m.subject)}</span>
            </span>
            ${App.catPill(m.categoryId)}
          </button>`).join('')}</div>`
        : `<div class="dash-empty">${App.icon('circle-check')} Tous les mails sont traités.</div>`;
      const catsBody = catRows.length ? `<div class="dash-bars">${catRows.map(([id, n]) => `
          <div class="dash-bar"><span class="ellipsis">${esc(catName(id))}</span><span class="dash-bar-track"><span style="width:${Math.round((n / catMax) * 100)}%"></span></span><b>${n}</b></div>`).join('')}</div>` : '';

      const tasksBody = dueTasks.length ? `<div class="dash-timeline">${dueTasks.map((t) => {
        const late = new Date(t.due) < now;
        return `<div class="dash-task ${late ? 'late' : ''}" data-task="${esc(t.id)}">
            <span class="dash-time">${App.fmtTime(t.due)}</span>
            <span class="dash-dot"></span>
            <span class="grow"><span class="dash-task-title"><b class="ellipsis">${esc(t.title)}</b>${t.room ? `<span class="pill">ch. ${esc(t.room)}</span>` : ''}</span>
              <span class="small ${late ? '' : 'muted'}">${late ? 'En retard' : esc(t.type || '')}${t.assignee ? ' · ' + esc(t.assignee) : ''}</span></span>
            <button type="button" class="btn btn-sm" data-done title="Marquer comme fait">${App.icon('check')} Fait</button>
          </div>`;
      }).join('')}</div>` : `<div class="dash-empty">${App.icon('thumbs-up')} Rien de prévu pour le reste de la journée.</div>`;

      const notesBody = lastNotes.length ? lastNotes.map((n) => `
          <div class="dash-note ${n.important ? 'important' : ''} ${unreadIds.has(n.id) ? 'unread' : ''}" data-go="handover">
            <div class="small muted">${n.important ? `<span class="pill st-todo">${App.icon('triangle-alert')} Important</span> ` : ''}${unreadIds.has(n.id) ? '<span class="pill">Non lue</span> ' : ''}<b>${esc(n.author || '—')}</b> · ${esc(n.shift || '')} · ${App.fmtShort(n.createdAt)}</div>
            <div class="dash-note-text">${esc(n.text)}</div>
          </div>`).join('') : `<div class="dash-empty">${App.icon('notebook-pen')} Aucune note de passation.</div>`;

      const roomsBody = `
        ${stored.length ? stored.slice(0, 5).map((x) => `<div class="list-line" data-go="luggage">${App.icon('luggage')}<b>#${esc(x.ticket)}</b><span class="grow ellipsis">${esc(x.guest)}${x.room ? ' · ch. ' + esc(x.room) : ''}</span><span class="small muted nowrap">${x.pickup ? 'retrait ' + App.fmtShort(x.pickup) : ''}</span></div>`).join('') : ''}
        ${blocked.map((x) => `<div class="list-line" data-go="maintenance">${App.icon('ban')}<b>${esc(x.room)}</b><span class="grow ellipsis">${esc(x.issue)}</span><span class="pill st-todo">Hors service</span></div>`).join('')}
        ${!stored.length && !blocked.length ? `<div class="dash-empty">${App.icon('circle-check')} Aucun bagage en consigne, aucune chambre bloquée.</div>` : ''}`;

      el.innerHTML = `
        <div class="dash">
          <header class="dash-head">
            <div>
              <h1 class="dash-hello">${hello}</h1>
              <div class="dash-date">${now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
            </div>
            <div class="row">
              <button class="btn" data-new-note>${App.icon('notebook-pen')} Note de passation</button>
              <button class="btn btn-primary" data-new-task>${App.icon('plus')} Rappel</button>
            </div>
          </header>
          ${App.me() ? '' : `<div class="dash-tip">${App.icon('info')} Choisissez votre nom dans « À la réception », en haut du menu, pour suivre les notes lues et savoir qui fait quoi.</div>`}
          ${App.settings.accounts.length ? '' : `<div class="card connect-cta">
            <span class="update-icon">${App.icon('mail')}</span>
            <div class="grow"><h3>Aucune boîte mail connectée</h3><div class="muted small">Un assistant vous guide pas à pas : il suffit de connaître l'adresse mail et son mot de passe.</div></div>
            <button class="btn btn-primary" data-connect-mail>Connecter une boîte mail</button></div>`}

          <div class="dash-tiles">
            ${tile({ go: 'mails', icon: 'mail', label: 'Mails à traiter', value: todo.length, sub: `${doing.length} en cours`, alert: false })}
            ${tile({ go: 'tasks', icon: 'alarm-clock', label: 'Tâches du jour', value: dueTasks.length, sub: lateCount ? `${lateCount} en retard` : 'Aucun retard', alert: lateCount > 0 })}
            ${tile({ go: 'handover', icon: 'notebook-pen', label: 'Notes non lues', value: App.me() ? unread.length : '—', sub: `${notes.length} note${notes.length > 1 ? 's' : ''} au total`, alert: unread.some((n) => n.important) })}
            ${tile({ go: 'maintenance', icon: 'wrench', label: 'Problèmes ouverts', value: openMaint.length, sub: blocked.length ? `${blocked.length} chambre${blocked.length > 1 ? 's' : ''} hors service` : 'Aucune chambre bloquée', alert: blocked.length > 0 })}
          </div>

          <div class="dash-grid">
            <div class="dash-col">
              ${panel('mail', 'Mails à traiter', `<button class="btn btn-sm" data-go="mails">Tout voir ${App.icon('arrow-right')}</button>`, mailsBody + catsBody)}
            </div>
            <div class="dash-col">
              ${panel('alarm-clock', 'Aujourd’hui', `<button class="btn btn-sm" data-go="tasks">Toutes les tâches</button>`, tasksBody)}
              ${panel('notebook-pen', 'Passation', `<button class="btn btn-sm" data-go="handover">Ouvrir</button>`, notesBody)}
              ${panel('luggage', 'Bagages et chambres', '', roomsBody)}
            </div>
          </div>
        </div>`;

      el.addEventListener('click', async (e) => {
        const mail = e.target.closest('[data-mail]');
        if (mail) return App.openMail(mail.dataset.mail);
        const task = e.target.closest('[data-task]');
        if (task) {
          const t = tasks.find((x) => x.id === task.dataset.task);
          if (e.target.closest('[data-done]')) { await App.toggleTask(t); App.toast('Tâche faite', 'ok'); return App.refresh(); }
          return App.editTask(t);
        }
        const go = e.target.closest('[data-go]');
        if (go) App.go(go.dataset.go);
      });
      el.querySelector('[data-new-task]').addEventListener('click', () => App.editTask());
      el.querySelector('[data-new-note]').addEventListener('click', () => App.newHandoverNote());
      el.querySelector('[data-connect-mail]')?.addEventListener('click', () => App.openMailWizard());
    },
    async selftest(el) {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      if (el.querySelectorAll('.dash-tile').length !== 4) throw new Error('tuiles du tableau de bord absentes');
      if (!el.querySelector('.dash-mail')) throw new Error('mails à traiter absents');
      if (!el.querySelector('.dash-task')) throw new Error('tâches du jour absentes');
      el.querySelector('[data-new-note]').click();
      await wait(200);
      if (!App.$('.modal [name="text"]')) throw new Error('le bouton « Note de passation » n’ouvre pas la fenêtre');
      App.$('.modal [data-close]').click();
      await wait(100);
      App.$('#view').scrollTop = 0;
      console.log('SHOT dashboard-view');
      await wait(400);
    },
  });
})();
