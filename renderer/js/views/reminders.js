/* Rappels : tâches à une heure précise (une fois ou répétées). À l'échéance, grande alerte bien visible
   avec un son, en plus de la notification Windows (la vérification se fait dans le processus principal). */
(function () {
  const { esc } = App;
  const state = { tab: 'todo' };
  const REPEATS = [
    ['none', 'Une seule fois'], ['daily', 'Tous les jours'], ['weekdays', 'Du lundi au vendredi'], ['weekly', 'Chaque semaine'],
  ];
  const repeatLabel = (r) => (REPEATS.find(([v]) => v === (r.repeat || 'none')) || REPEATS[0])[1];
  const DAY = 86400000;
  const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const hhmm = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  // Prochaine échéance à afficher (pour un rappel répété : aujourd'hui s'il n'a pas encore sonné, sinon le jour suivant qui convient).
  function nextTime(r, now = Date.now()) {
    const base = new Date(r.at);
    if (Number.isNaN(base.getTime())) return null;
    if (!r.repeat || r.repeat === 'none') return base.getTime();
    for (let i = 0; i < 8; i++) {
      const d = new Date(now + i * DAY);
      d.setHours(base.getHours(), base.getMinutes(), 0, 0);
      if (d.getTime() < base.getTime() - 60000) continue;
      const dow = d.getDay();
      if (r.repeat === 'weekdays' && (dow === 0 || dow === 6)) continue;
      if (r.repeat === 'weekly' && dow !== base.getDay()) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (i === 0 && (r.firedKey === key || d.getTime() < now - 60000)) continue;
      return d.getTime();
    }
    return null;
  }
  const late = (r) => (!r.repeat || r.repeat === 'none') && !r.done && new Date(r.at).getTime() < Date.now();
  const dayLabel = (t) => {
    const diff = Math.round((startOfDay(t) - startOfDay(Date.now())) / DAY);
    if (diff === 0) return 'Aujourd’hui';
    if (diff === 1) return 'Demain';
    if (diff < 0) return 'En retard';
    const s = new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };

  const FIELDS = [
    { name: 'title', label: 'À faire', required: true, full: true, placeholder: 'Ex. : ouvrir et mettre en place le spa' },
    { name: 'at', label: 'Quand ?', type: 'datetime', required: true },
    { name: 'repeat', label: 'Répéter', type: 'select', options: REPEATS.map(([value, label]) => ({ value, label })) },
    { name: 'who', label: 'Pour', type: 'staff', placeholder: 'Toute l’équipe' },
    { name: 'notes', label: 'Détails', type: 'textarea', rows: 2, full: true, placeholder: 'Facultatif' },
  ];
  async function edit(r) {
    const next = new Date(Date.now() + 3600000); next.setMinutes(0, 0, 0);
    const saved = await App.formModal({
      title: r ? 'Modifier le rappel' : 'Nouveau rappel', fields: FIELDS, wide: true,
      values: r ? { ...r } : { at: App.datetimeValue(next), repeat: 'none', who: '' },
      onSave: (v) => App.db.upsert('reminders', {
        ...(r || {}), ...v,
        // Date ou répétition changée : le rappel pourra de nouveau sonner.
        ...(r && (r.at !== v.at || r.repeat !== v.repeat) ? { firedKey: '', done: false, snoozeUntil: 0 } : {}),
        ...(r ? {} : { by: App.me() }),
      }),
    });
    if (saved) { App.toast(r ? 'Rappel modifié' : 'Rappel ajouté', 'ok'); App.refresh(); updateBadge(); }
  }

  async function updateBadge() {
    const n = (await App.db.list('reminders')).filter((r) => {
      const t = nextTime(r);
      return !r.done && t && t < startOfDay(Date.now()) + DAY;
    }).length;
    const el = document.getElementById('count-reminders');
    if (el) el.textContent = n ? String(n) : '';
  }
  App.registerBadges = App.registerBadges || [];
  App.registerBadges.push(updateBadge);

  // ---------- Alerte à l'échéance ----------
  const alerts = new Map(); // id → élément
  let ring = null;
  const stopRing = () => { clearInterval(ring); ring = null; };
  App.showReminderAlert = (r) => {
    alerts.get(r.id)?.remove();
    let box = document.getElementById('rem-alerts');
    if (!box) { box = document.createElement('div'); box.id = 'rem-alerts'; box.className = 'rem-alerts'; document.body.appendChild(box); }
    const el = document.createElement('div');
    el.className = 'rem-alert';
    el.innerHTML = `
      <div class="rem-alert-ico">${App.icon('bell-ring')}</div>
      <div class="rem-alert-body">
        <div class="rem-alert-time">Rappel · ${hhmm(r.dueAt || Date.now())}${r.who ? ` · pour ${esc(r.who)}` : ''}</div>
        <div class="rem-alert-title">${esc(r.title)}</div>
        ${r.notes ? `<div class="rem-alert-notes">${esc(r.notes)}</div>` : ''}
        <div class="rem-alert-actions">
          <button type="button" class="btn btn-primary" data-ra="done">${App.icon('check')} C’est fait</button>
          <button type="button" class="btn" data-ra="snooze">${App.icon('alarm-clock')} Dans 10 min</button>
          <button type="button" class="btn btn-ghost" data-ra="close">Fermer</button>
        </div>
      </div>`;
    box.appendChild(el);
    alerts.set(r.id, el);
    App.beep();
    // Le son se répète toutes les 20 secondes (5 fois au plus) tant que personne n'a réagi.
    stopRing();
    let n = 0;
    ring = setInterval(() => { if (!alerts.size || ++n > 4) return stopRing(); App.beep(); }, 20000);
    el.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-ra]')?.dataset.ra;
      if (!act) return;
      if (act === 'done' && (!r.repeat || r.repeat === 'none')) await App.db.upsert('reminders', { id: r.id, done: true, doneAt: new Date().toISOString(), doneBy: App.me() });
      if (act === 'snooze') { await App.db.upsert('reminders', { id: r.id, snoozeUntil: Date.now() + 10 * 60000 }); App.toast('Je vous le rappelle dans 10 minutes', 'ok'); }
      el.remove();
      alerts.delete(r.id);
      if (!alerts.size) { stopRing(); box.remove(); }
      updateBadge();
      App.refreshIf?.('reminders');
    });
  };

  App.register('reminders', {
    title: 'Rappels', icon: 'bell',
    async render(el) {
      const all = await App.db.list('reminders');
      const todo = all.filter((r) => !r.done).map((r) => ({ r, t: nextTime(r) })).filter((x) => x.t).sort((a, b) => a.t - b.t);
      const done = all.filter((r) => r.done).sort((a, b) => String(b.doneAt || '').localeCompare(String(a.doneAt || '')));
      const rowHtml = ({ r, t }) => `
        <div class="rem-row ${late(r) ? 'late' : ''} ${r.done ? 'done' : ''}" data-id="${esc(r.id)}">
          <div class="rem-time">${t ? hhmm(t) : '—'}</div>
          <div class="rem-main">
            <div class="rem-title">${esc(r.title)}</div>
            <div class="rem-meta">
              ${r.repeat && r.repeat !== 'none' ? `<span class="rem-tag">${App.icon('repeat')} ${esc(repeatLabel(r))}</span>` : ''}
              ${late(r) ? `<span class="rem-tag late">${App.icon('alarm-clock')} En retard</span>` : ''}
              ${r.done ? `<span class="rem-tag ok">${App.icon('check')} Fait${r.doneBy ? ' par ' + esc(r.doneBy) : ''}</span>` : ''}
              <span>${r.who ? `Pour ${esc(r.who)}` : 'Toute l’équipe'}</span>
              ${r.notes ? `<span class="ellipsis">· ${esc(r.notes)}</span>` : ''}
            </div>
          </div>
          <div class="rem-acts">
            ${!r.done && (!r.repeat || r.repeat === 'none') ? `<button type="button" class="btn btn-sm" data-r="done" title="Marquer comme fait">${App.icon('check')} Fait</button>` : ''}
            ${r.done ? `<button type="button" class="btn btn-sm" data-r="undo">${App.icon('undo-2')} Remettre</button>` : ''}
            <button type="button" class="icon-btn" data-r="edit" title="Modifier">${App.icon('pencil')}</button>
            <button type="button" class="icon-btn" data-r="del" title="Supprimer">${App.icon('trash-2')}</button>
          </div>
        </div>`;
      let body = '';
      if (state.tab === 'todo') {
        const groups = new Map();
        for (const x of todo) { const k = late(x.r) ? 'En retard' : dayLabel(x.t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
        body = todo.length ? [...groups].map(([k, xs]) => `<div class="rem-group ${k === 'En retard' ? 'late' : ''}">${esc(k)}</div>${xs.map(rowHtml).join('')}`).join('')
          : `<div class="rem-empty">${App.icon('bell')}<b>Aucun rappel à venir</b><span>Ajoutez une tâche avec une heure : l’application vous préviendra au bon moment, même si elle est réduite.</span></div>`;
      } else {
        body = done.length ? done.map((r) => rowHtml({ r, t: new Date(r.at).getTime() })).join('') : '<div class="rem-empty"><span>Aucun rappel terminé.</span></div>';
      }
      el.innerHTML = `
        <div class="toolbar">
          <div class="tabs" style="margin:0;border:0">
            <button class="tab ${state.tab === 'todo' ? 'active' : ''}" data-tab="todo">À venir<span class="n">${todo.length}</span></button>
            <button class="tab ${state.tab === 'done' ? 'active' : ''}" data-tab="done">Terminés<span class="n">${done.length}</span></button>
          </div>
          <span class="spacer"></span>
          <button class="btn btn-primary" data-new>${App.icon('plus')} Nouveau rappel</button>
        </div>
        <div class="card rem-list">${body}</div>`;
      el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; App.refresh(); }));
      el.querySelector('[data-new]').addEventListener('click', () => edit());
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-r]');
        const row = e.target.closest('.rem-row');
        if (!row) return;
        const r = all.find((x) => x.id === row.dataset.id);
        const act = b?.dataset.r || 'edit';
        if (act === 'edit') return edit(r);
        if (act === 'done') await App.db.upsert('reminders', { id: r.id, done: true, doneAt: new Date().toISOString(), doneBy: App.me() });
        if (act === 'undo') await App.db.upsert('reminders', { id: r.id, done: false, firedKey: '' });
        if (act === 'del') { if (!(await App.confirm(`Supprimer le rappel « ${r.title} » ?`, 'Supprimer'))) return; await App.db.remove('reminders', r.id); }
        App.refresh();
        updateBadge();
      });
      updateBadge();
    },
    async selftest() {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      App.$('#view [data-new]').click();
      await wait(250);
      const m = App.$('.modal');
      if (!m || !m.querySelector('[name="title"]') || !m.querySelector('[name="repeat"]')) throw new Error('la fenêtre « Nouveau rappel » est incomplète');
      m.querySelector('[name="title"]').value = 'Ouvrir le spa';
      // Échéance passée d'une minute : il doit sonner tout de suite.
      const at = m.querySelector('[name="at"]');
      at.value = App.datetimeValue(new Date(Date.now() - 60000));
      at.dispatchEvent(new Event('change', { bubbles: true }));
      m.querySelector('[type=submit]').click();
      await wait(400);
      const r = (await App.db.list('reminders')).find((x) => x.title === 'Ouvrir le spa');
      if (!r) throw new Error('le rappel n’est pas enregistré');
      if (!App.$('#view .rem-row')) throw new Error('le rappel n’apparaît pas dans la liste');
      console.log('SHOT reminders-list');
      await wait(300);
      if (!(await App.call('reminders:check'))) throw new Error('le rappel arrivé à échéance ne se déclenche pas');
      await wait(300);
      const alert = App.$('.rem-alert');
      if (!alert || !/Ouvrir le spa/.test(alert.textContent)) throw new Error('l’alerte du rappel ne s’affiche pas');
      console.log('SHOT reminder-alert');
      await wait(400);
      if (await App.call('reminders:check')) throw new Error('le rappel sonne deux fois');
      alert.querySelector('[data-ra="snooze"]').click();
      await wait(300);
      if (!((await App.db.list('reminders')).find((x) => x.id === r.id)?.snoozeUntil > Date.now())) throw new Error('« Dans 10 min » ne reporte pas le rappel');
      await App.db.upsert('reminders', { id: r.id, snoozeUntil: Date.now() - 1000 });
      await App.call('reminders:check');
      await wait(300);
      App.$('.rem-alert [data-ra="done"]').click();
      await wait(300);
      if (!(await App.db.list('reminders')).find((x) => x.id === r.id)?.done) throw new Error('« C’est fait » ne termine pas le rappel');
      await App.db.remove('reminders', r.id);
      await App.refresh();
    },
  });
})();
