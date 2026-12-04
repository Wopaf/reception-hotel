/* Rappels : tâches à une heure précise (une fois ou répétées). À l'échéance, grande alerte bien visible
   avec un son, en plus de la notification Windows (la vérification se fait dans le processus principal). */
(function () {
  const { esc } = App;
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
  // Rappels personnels : chacun ne voit (et n'entend) que les siens.
  const mine = (r) => { const o = r.by || r.who || ''; return !o || o === App.me(); };
  const myReminders = async () => (await App.db.list('reminders')).filter(mine);
  const late = (r) => (!r.repeat || r.repeat === 'none') && !r.done && new Date(r.at).getTime() < Date.now();
  const dayLabel = (t) => {
    const diff = Math.round((startOfDay(t) - startOfDay(Date.now())) / DAY);
    if (diff === 0) return 'Aujourd’hui';
    if (diff === 1) return 'Demain';
    if (diff < 0) return 'En retard';
    const s = new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };

  // Fenêtre d'un rappel : d'abord l'heure, puis « Quand » (aujourd'hui, une date précise ou une répétition).
  // La date n'apparaît que si elle sert : date précise, ou jour de la semaine pour « Chaque semaine ».
  const WHEN = [
    ['today', 'Aujourd’hui'], ['date', 'À une date précise…'], ['daily', 'Tous les jours'], ['weekly', 'Chaque semaine…'],
  ];
  const pad = (n) => String(n).padStart(2, '0');
  async function edit(r) {
    const now = new Date();
    const next = new Date(Date.now() + 3600000); next.setMinutes(0, 0, 0);
    const base = r ? new Date(r.at) : next;
    const valid = !Number.isNaN(base.getTime());
    const b = valid ? base : next;
    const isToday = App.dateValue(b) === App.dateValue(now);
    const when = !r ? (isToday ? 'today' : 'date') : (r.repeat && r.repeat !== 'none' ? r.repeat : (isToday ? 'today' : 'date'));
    const time = `${pad(b.getHours())}:${pad(b.getMinutes())}`;
    const saved = await App.modal({
      title: r ? 'Modifier le rappel' : 'Nouveau rappel', wide: true,
      html: `
        <div class="form rem-form">
          <label class="field full"><span>À faire *</span><input type="text" name="title" required value="${esc(r?.title || '')}" placeholder="Ex. : ouvrir et mettre en place le spa"></label>
          <label class="field"><span>Heure *</span><input type="time" name="time" required value="${time}"></label>
          <label class="field"><span>Quand ?</span><select name="when">${[...WHEN, ...(when === 'weekdays' ? [['weekdays', 'Du lundi au vendredi']] : [])].map(([v, l]) => `<option value="${v}" ${v === when ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="field" data-date-field><span data-date-label>Date</span><input type="date" name="date" value="${App.dateValue(b)}"></label>
          <div class="field full rem-when-hint small muted" data-when-hint></div>
          <label class="field full"><span>Détails</span><textarea name="notes" rows="2" placeholder="Facultatif">${esc(r?.notes || '')}</textarea></label>
        </div>`,
      onOpen(body) {
        const $ = (n) => body.querySelector(`[name="${n}"]`);
        const sync = () => {
          const w = $('when').value;
          const show = w === 'date' || w === 'weekly';
          body.querySelector('[data-date-field]').hidden = !show;
          body.querySelector('[data-date-label]').textContent = w === 'weekly' ? 'À partir du (même jour chaque semaine)' : 'Date';
          // Aujourd'hui, mais l'heure est déjà passée : on prévient que le rappel sonnera tout de suite.
          const [h, m] = ($('time').value || '').split(':').map(Number);
          const t = new Date(); t.setHours(h || 0, m || 0, 0, 0);
          body.querySelector('[data-when-hint]').textContent = w === 'today' && $('time').value && t.getTime() < Date.now() - 60000
            ? 'Cette heure est déjà passée : le rappel sonnera dès l’enregistrement.' : '';
        };
        $('when').addEventListener('change', sync);
        $('time').addEventListener('input', sync);
        sync();
      },
      onSubmit: async (body) => {
        const v = (n) => body.querySelector(`[name="${n}"]`).value.trim();
        const w = v('when');
        const day = w === 'date' || w === 'weekly' ? v('date') : App.dateValue(new Date());
        if (!day) throw new Error('Choisissez la date du rappel.');
        const at = `${day}T${v('time')}`;
        const repeat = w === 'today' || w === 'date' ? 'none' : w;
        return App.db.upsert('reminders', {
          ...(r || {}), title: v('title'), notes: v('notes'), at, repeat,
          // Date ou répétition changée : le rappel pourra de nouveau sonner.
          ...(r && (r.at !== at || (r.repeat || 'none') !== repeat) ? { firedKey: '', done: false, snoozeUntil: 0 } : {}),
          ...(r && r.by ? {} : { by: App.me() }), // un ancien rappel sans propriétaire devient celui de la personne qui le modifie
        });
      },
    });
    if (saved) { App.toast(r ? 'Rappel modifié' : 'Rappel ajouté', 'ok'); App.refresh(); updateBadge(); }
  }

  async function updateBadge() {
    const n = (await myReminders()).filter((r) => {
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
    el.setAttribute('role', 'alert');
    el.innerHTML = `
      <div class="rem-alert-head">
        <span class="rem-alert-ico">${App.icon('bell-ring')}</span>
        <h2>Rappel</h2>
        <span class="rem-alert-time">${hhmm(r.dueAt || Date.now())}</span>
        <button type="button" class="icon-btn" data-ra="close" title="Fermer" aria-label="Fermer le rappel">${App.icon('x')}</button>
      </div>
      <div class="rem-alert-body">
        <div class="rem-alert-title">${esc(r.title)}</div>
        ${r.notes ? `<div class="rem-alert-notes">${esc(r.notes)}</div>` : ''}
      </div>
      <div class="rem-alert-actions">
        <button type="button" class="btn" data-ra="snooze">${App.icon('alarm-clock')} Dans 10 min</button>
        <button type="button" class="btn btn-primary" data-ra="done">${App.icon('check')} C’est fait</button>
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
      // Alerte de test (« Tester l'alerte ») : les boutons ferment simplement l'alerte, rien n'est enregistré.
      if (!r.test && act === 'done' && (!r.repeat || r.repeat === 'none')) await App.db.upsert('reminders', { id: r.id, done: true, doneAt: new Date().toISOString(), doneBy: App.me() });
      if (!r.test && act === 'snooze') { await App.db.upsert('reminders', { id: r.id, snoozeUntil: Date.now() + 10 * 60000 }); App.toast('Je vous le rappelle dans 10 minutes', 'ok'); }
      el.remove();
      alerts.delete(r.id);
      if (!alerts.size) { stopRing(); box.remove(); }
      updateBadge();
      App.refreshIf?.('reminders');
    });
  };

  // Changement de personne à la réception : les alertes de la personne précédente se ferment,
  // le compteur se met à jour et les rappels en attente de la nouvelle personne sonnent tout de suite.
  App.userChanged = () => {
    for (const el of alerts.values()) el.remove();
    alerts.clear();
    stopRing();
    document.getElementById('rem-alerts')?.remove();
    updateBadge();
    if (App.me()) App.call('reminders:check').catch(() => {});
  };

  App.register('reminders', {
    title: 'Rappels', icon: 'bell', heading: true,
    async render(el) {
      const all = await myReminders();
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
              ${r.notes ? `<span class="ellipsis">· ${esc(r.notes)}</span>` : ''}
            </div>
          </div>
          <div class="rem-acts">
            ${!r.done && (!r.repeat || r.repeat === 'none') ? `<button type="button" class="btn btn-sm btn-primary" data-r="done" title="Marquer comme fait">${App.icon('check')} Fait</button>` : ''}
            ${r.done ? `<button type="button" class="btn btn-sm" data-r="undo">${App.icon('undo-2')} Remettre</button>` : ''}
            <button type="button" class="icon-btn" data-r="edit" title="Modifier">${App.icon('pencil')}</button>
            <button type="button" class="icon-btn" data-r="del" title="Supprimer">${App.icon('trash-2')}</button>
          </div>
        </div>`;
      // Un seul panneau : les rappels à venir (par jour), puis les terminés en dessous.
      const groups = new Map();
      for (const x of todo) { const k = late(x.r) ? 'En retard' : dayLabel(x.t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
      const todoHtml = todo.length ? [...groups].map(([k, xs]) => `<div class="rem-group ${k === 'En retard' ? 'late' : ''}">${esc(k)}</div>${xs.map(rowHtml).join('')}`).join('')
        : `<div class="rem-empty">${App.icon('bell')}<b>Aucun rappel à venir</b><span>Ajoutez une tâche avec une heure : l’application vous préviendra au bon moment, même si elle est réduite. Vos rappels sont personnels : les autres membres de l’équipe ne les voient pas.</span></div>`;
      const doneHtml = done.length ? `<div class="rem-group rem-group-done">Terminés (${done.length})</div>${done.map((r) => rowHtml({ r, t: new Date(r.at).getTime() })).join('')}` : '';
      el.innerHTML = `
        <div class="toolbar">
          <span class="spacer"></span>
          <button class="btn" data-test-alert title="Afficher l’alerte d’un rappel, avec le son et la notification Windows, pour vérifier que tout fonctionne">${App.icon('bell-ring')} Tester l’alerte</button>
          <button class="btn btn-primary" data-new>${App.icon('plus')} Nouveau rappel</button>
        </div>
        <div class="card rem-list">${todoHtml}${doneHtml}</div>`;
      el.querySelector('[data-new]').addEventListener('click', () => edit());
      el.querySelector('[data-test-alert]').addEventListener('click', () => App.call('reminders:test'));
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
      if (!m || !m.querySelector('[name="title"]') || !m.querySelector('[name="time"]') || !m.querySelector('[name="when"]')) throw new Error('la fenêtre « Nouveau rappel » est incomplète');
      // L'heure d'abord ; la date n'apparaît qu'avec « À une date précise » ou « Chaque semaine ».
      const when = m.querySelector('[name="when"]');
      const dateField = m.querySelector('[data-date-field]');
      when.value = 'today'; when.dispatchEvent(new Event('change'));
      if (!dateField.hidden) throw new Error('la date s’affiche pour « Aujourd’hui »');
      when.value = 'date'; when.dispatchEvent(new Event('change'));
      if (dateField.hidden || getComputedStyle(dateField).display === 'none' || dateField.getBoundingClientRect().height < 30 || !dateField.querySelector('input, .dp-input, button')) throw new Error('la date ne s’affiche pas pour « À une date précise »');
      console.log('SHOT reminder-form-date');
      await wait(900);
      when.value = 'today'; when.dispatchEvent(new Event('change'));
      // Choix de l'heure : la fenêtre s'ouvre, on clique 09 puis 30.
      const tf = m.querySelector('.tp-field');
      if (!tf) throw new Error('le champ heure n’est pas remplacé par le choix de l’heure');
      tf.click();
      await wait(150);
      const tp = App.$('.tp-pop');
      if (!tp || tp.querySelectorAll('[data-h]').length !== 24 || tp.querySelectorAll('[data-m]').length !== 12) throw new Error('la fenêtre de choix de l’heure est incomplète');
      tp.querySelector('[data-h="9"]').click();
      if (!/^09/.test(m.querySelector('[name="time"]').value)) throw new Error('l’heure choisie n’est pas appliquée tout de suite');
      const key = (k) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      key('ArrowLeft'); key('ArrowDown');
      if (!/^10/.test(m.querySelector('[name="time"]').value)) throw new Error('les flèches du clavier ne changent pas l’heure');
      tp.querySelector('[data-col="h"]').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
      if (!/^09/.test(m.querySelector('[name="time"]').value)) throw new Error('la molette ne change pas l’heure');
      await wait(500);
      const hc = tp.querySelector('[data-col="h"]').getBoundingClientRect(), hb = tp.querySelector('[data-h="9"]').getBoundingClientRect();
      if (Math.abs((hc.top + hc.bottom) / 2 - (hb.top + hb.bottom) / 2) > 4) throw new Error('l’heure choisie n’est pas au milieu de sa colonne');
      console.log('SHOT time-picker');
      await wait(500);
      App.$('.tp-pop [data-m="30"]').click();
      await wait(100);
      if (App.$('.tp-pop')) throw new Error('la fenêtre ne se ferme pas après le choix des minutes');
      if (m.querySelector('[name="time"]').value !== '09:30') throw new Error('heure choisie mal enregistrée : ' + m.querySelector('[name="time"]').value);
      if (!/09 h 30/.test(tf.textContent)) throw new Error('le bouton n’affiche pas l’heure choisie');
      m.querySelector('[name="title"]').value = 'Ouvrir le spa';
      // Échéance passée d'une minute : il doit sonner tout de suite.
      const past = new Date(Date.now() - 60000);
      m.querySelector('[name="time"]').value = `${String(past.getHours()).padStart(2, '0')}:${String(past.getMinutes()).padStart(2, '0')}`;
      m.querySelector('[name="time"]').dispatchEvent(new Event('input'));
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
      // Même panneau : rappel à venir en haut, terminé en dessous.
      const soon = await App.db.upsert('reminders', { title: 'Rappel à venir', at: App.datetimeValue(new Date(Date.now() + 2 * DAY)), repeat: 'none', by: App.me() });
      await App.refresh();
      const listed = [...App.$$('#view .rem-list .rem-row')].map((x) => x.dataset.id);
      if (!listed.includes(soon.id) || listed.indexOf(r.id) < listed.indexOf(soon.id) || !App.$('#view .rem-group-done')) throw new Error('les rappels à venir et terminés ne sont pas dans le même panneau');
      console.log('SHOT reminders-both');
      await wait(400);
      await App.db.remove('reminders', soon.id);
      await App.db.remove('reminders', r.id);
      // « Tester l'alerte » : l'alerte s'affiche, et la fermer n'enregistre rien.
      const before = (await App.db.list('reminders')).length;
      App.$('#view [data-test-alert]').click();
      await wait(400);
      const ta = [...App.$$('.rem-alert')].find((x) => /Test de l’alerte/.test(x.textContent));
      if (!ta) throw new Error('« Tester l’alerte » n’affiche pas l’alerte');
      ta.querySelector('[data-ra="done"]').click();
      await wait(300);
      if ([...App.$$('.rem-alert')].some((x) => /Test de l’alerte/.test(x.textContent))) throw new Error('l’alerte de test ne se ferme pas');
      if ((await App.db.list('reminders')).length !== before) throw new Error('l’alerte de test a enregistré un rappel');
      // Rappels personnels : celui de Camille ne s'affiche pas et ne sonne pas quand Sami est à la réception.
      const me = App.me();
      const other = (App.settings.staff || []).find((n) => n !== me) || 'Quelqu’un';
      const perso = await App.db.upsert('reminders', { title: 'Rappel perso', at: App.datetimeValue(new Date(Date.now() - 60000)), repeat: 'none', by: me });
      try {
        await App.saveSettings({ currentUser: other });
        App.userChanged();
        await App.refresh();
        if (App.$('#view').textContent.includes('Rappel perso')) throw new Error('le rappel d’une autre personne est visible');
        if (await App.call('reminders:check')) throw new Error('le rappel d’une autre personne sonne');
        await App.saveSettings({ currentUser: me });
        App.userChanged();
        await wait(300);
        if (!App.$('.rem-alert') || !/Rappel perso/.test(App.$('.rem-alert').textContent)) throw new Error('le rappel ne sonne pas au retour de son propriétaire');
      } finally {
        await App.saveSettings({ currentUser: me });
        App.userChanged();
        await App.db.remove('reminders', perso.id);
      }
      await App.refresh();
    },
  });
})();
