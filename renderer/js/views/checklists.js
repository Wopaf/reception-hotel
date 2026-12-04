/* Checklists quotidiennes (ouverture, passation, audit de nuit…) avec suivi par jour. */
(function () {
  const { esc } = App;
  const state = { selected: null, date: null };

  async function getRun(checklistId, date) {
    const runs = await App.db.list('checklistRuns');
    return runs.find((r) => r.checklistId === checklistId && r.date === date) || { checklistId, date, checked: {} };
  }

  // Création / modification : le nom, puis une ligne par tâche (déplaçable par glisser-déposer) et un bouton « Ajouter une tâche ».
  async function editChecklist(c = {}) {
    const taskHtml = (t = '') => `
      <div class="cl-task" draggable="true">
        <span class="sc-grip" title="Glisser pour changer l’ordre">${App.icon('grip-vertical')}</span>
        <input type="text" data-task value="${esc(t)}" maxlength="200" placeholder="Ex. : vérifier la caisse, allumer les lumières du hall…">
        <button type="button" class="icon-btn" data-task-del title="Retirer cette tâche">${App.icon('x')}</button>
      </div>`;
    return App.modal({
      title: c.id ? 'Modifier la checklist' : 'Nouvelle checklist', wide: true, cls: 'cl-modal',
      submitLabel: c.id ? 'Enregistrer' : 'Créer la checklist',
      html: `<div class="form">
        <label class="field full"><span>Nom de la checklist</span><input type="text" data-cl-name value="${esc(c.name || '')}" required placeholder="Ex. : Ouverture, Audit de nuit…"></label>
        <div class="field full"><span>Tâches</span>
          <div class="cl-tasks" data-tasks>${(c.items?.length ? c.items : ['']).map(taskHtml).join('')}</div>
          <button type="button" class="btn btn-sm cl-add" data-task-add>${App.icon('plus')} Ajouter une tâche</button>
          <p class="hint">Entrée dans une tâche en ajoute une nouvelle juste en dessous. Glissez-déposez pour changer l’ordre.</p>
        </div></div>`,
      onOpen(body) {
        const box = body.querySelector('[data-tasks]');
        const add = (after) => {
          const tmp = document.createElement('div');
          tmp.innerHTML = taskHtml();
          const row = tmp.firstElementChild;
          box.insertBefore(row, after ? after.nextSibling : null);
          row.querySelector('input').focus();
        };
        body.querySelector('[data-task-add]').addEventListener('click', () => add());
        box.addEventListener('click', (e) => {
          const del = e.target.closest('[data-task-del]');
          if (!del) return;
          del.closest('.cl-task').remove();
          if (!box.children.length) add();
        });
        box.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' || !e.target.matches('[data-task]')) return;
          e.preventDefault();
          add(e.target.closest('.cl-task'));
        });
        // Glisser-déposer (seulement par la poignée ou la ligne, pas en sélectionnant du texte dans le champ).
        let dragged = null;
        box.addEventListener('dragstart', (e) => {
          if (e.target.matches?.('input')) { e.preventDefault(); return; }
          dragged = e.target.closest('.cl-task');
          if (!dragged) return;
          dragged.classList.add('dragging');
          if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); }
        });
        box.addEventListener('dragover', (e) => {
          if (!dragged) return;
          e.preventDefault();
          const over = e.target.closest('.cl-task');
          if (!over || over === dragged) return;
          const r = over.getBoundingClientRect();
          box.insertBefore(dragged, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
        });
        box.addEventListener('drop', (e) => e.preventDefault());
        box.addEventListener('dragend', () => { dragged?.classList.remove('dragging'); dragged = null; });
        setTimeout(() => (c.id ? box.querySelector('input') : body.querySelector('[data-cl-name]'))?.focus(), 50);
      },
      onSubmit(body) {
        const name = body.querySelector('[data-cl-name]').value.trim();
        const items = [...body.querySelectorAll('[data-task]')].map((i) => i.value.trim()).filter(Boolean);
        if (!name) { App.toast('Indiquez un nom pour la checklist', 'error'); return false; }
        if (!items.length) { App.toast('Ajoutez au moins une tâche', 'error'); return false; }
        return App.db.upsert('checklists', { id: c.id, name, items });
      },
    });
  }

  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['fenêtre de création de checklist', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('checklists');
    const p = editChecklist();
    await wait(250);
    const m = App.$('.cl-modal');
    if (!m || m.querySelector('textarea')) throw new Error('la fenêtre utilise encore un grand champ de texte');
    m.querySelector('[data-cl-name]').value = 'Zz test';
    const first = m.querySelector('[data-task]');
    first.value = 'Tâche A';
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    m.querySelector('[data-task]:focus').value = 'Tâche B';
    m.querySelector('[data-task-add]').click();
    const rows = m.querySelectorAll('.cl-task');
    if (rows.length !== 3) throw new Error('« Ajouter une tâche » ou Entrée n’ajoute pas de ligne');
    rows[2].remove();
    // Changement d'ordre (comme un glisser-déposer) : B avant A.
    rows[1].dispatchEvent(new Event('dragstart', { bubbles: true }));
    rows[1].parentNode.insertBefore(rows[1], rows[0]);
    rows[1].dispatchEvent(new Event('dragend', { bubbles: true }));
    console.log('SHOT checklist-editor');
    await wait(300);
    m.querySelector('[type=submit]').click();
    const saved = await p;
    if (!saved || saved.items.join() !== 'Tâche B,Tâche A') throw new Error('les tâches ne sont pas enregistrées dans le bon ordre : ' + JSON.stringify(saved?.items));
    await App.db.remove('checklists', saved.id);
    await App.refresh();
  }]);
  App.extraSelftests.push(['barre de progression des checklists', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('checklists');
    await wait(200);
    if (/Historique/.test(App.$('#view').textContent)) throw new Error('l’historique est encore affiché');
    const cb = App.$$('#view [data-i]').find((x) => !x.checked);
    if (!cb) return;
    const width = () => parseFloat(getComputedStyle(App.$('#view [data-bar]')).width);
    const before = width();
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(200);
    const mid = width();
    await wait(900);
    const end = width();
    if (!(end > before)) throw new Error('la barre ne progresse pas');
    if (!(mid > before && mid < end)) throw new Error(`la barre saute au lieu de glisser (${Math.round(before)} → ${Math.round(mid)} → ${Math.round(end)} px)`);
    // Étapes numérotées 1, 2, 3… ; une étape faite affiche une coche à la place de son numéro.
    const nums = App.$$('#view .cl-item:not(.on) .cl-num').map((x) => x.textContent.trim());
    if (!nums.length || !nums.every((n) => /^\d+$/.test(n))) throw new Error('les étapes ne sont pas numérotées');
    if (!App.$('#view .cl-item.on .cl-num svg')) throw new Error('une étape faite n’affiche pas de coche');
    const card = App.$('#view .cl-wrap').getBoundingClientRect(), view = App.$('#view').getBoundingClientRect();
    if (Math.abs((card.left - view.left) - (view.right - card.right)) > 40) throw new Error('la checklist n’est pas centrée');
    console.log('SHOT checklist-design');
    await wait(400);
    const again = App.$$('#view [data-i]').find((x) => x.dataset.i === cb.dataset.i);
    again.checked = false;
    again.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(300);
  }]);

  App.register('checklists', {
    title: 'Checklists', icon: 'list-checks', heading: true,
    async render(el) {
      const lists = await App.db.list('checklists');
      state.date = state.date || App.today();
      if (!lists.some((c) => c.id === state.selected)) state.selected = lists[0]?.id || null;
      const c = lists.find((x) => x.id === state.selected);
      const run = c ? await getRun(c.id, state.date) : null;
      const done = c ? c.items.filter((_, i) => run.checked[i]).length : 0;
      const pct = c && c.items.length ? Math.round((done / c.items.length) * 100) : 0;

      el.classList.add('cl-page'); // la checklist est centrée verticalement dans la page
      el.innerHTML = `
        <div class="toolbar">
          <div class="tabs" style="margin:0;border:0">${lists.map((x) => `<button class="tab ${x.id === state.selected ? 'active' : ''}" data-sel="${x.id}">${esc(x.name)}</button>`).join('')}</div>
          <span class="spacer"></span>
          <button class="btn" data-new>+ Nouvelle checklist</button>
        </div>
        ${c ? `
        <div class="cl-wrap">
          <div class="card">
            <div class="card-head">
              <h2>${esc(c.name)}</h2>
              <div class="row">
                <input type="date" value="${state.date}" data-date>
                <button class="btn btn-sm" data-edit>${App.icon('pencil')} Modifier</button>
                <button class="btn btn-sm btn-danger" data-del>Supprimer</button>
              </div>
            </div>
            <div class="cl-prog-row"><div class="progress cl-progress ${pct === 100 ? 'full' : ''}"><div data-bar style="width:${state.shown ?? 0}%"></div></div><b class="cl-count">${done}/${c.items.length}</b></div>
            <ol class="cl-items">
            ${c.items.map((it, i) => {
              const ck = run.checked[i];
              // Numéro de l'étape (1, 2, 3…) ; une fois faite, il devient une coche.
              return `<li><label class="cl-item ${ck ? 'on' : ''}"><input type="checkbox" class="cl-cb" data-i="${i}" ${ck ? 'checked' : ''}>
                <span class="cl-num">${ck ? App.icon('check') : i + 1}</span>
                <span class="cl-text">${esc(it)}</span>
                ${ck ? `<span class="cl-by">${esc(ck.by || '')} · ${App.fmtTime(ck.at)}</span>` : ''}</label></li>`;
            }).join('')}
            </ol>
            ${pct === 100 ? `<div class="cl-done">${App.icon('circle-check')} Checklist terminée</div>` : ''}
          </div>
        </div>` : '<div class="empty card">Aucune checklist. Créez-en une.</div>'}`;

      // Barre de progression animée : elle part de la valeur affichée juste avant et glisse jusqu'à la nouvelle.
      const bar = el.querySelector('[data-bar]');
      // La page vient d'être redessinée : on attend qu'elle soit affichée pour faire glisser la barre de l'ancienne valeur à la nouvelle.
      if (bar) {
        state.shown = pct;
        setTimeout(() => { if (bar.isConnected) { void bar.offsetWidth; bar.style.width = `${pct}%`; } }, 30);
      }
      el.querySelectorAll('[data-sel]').forEach((b) => b.addEventListener('click', () => { state.selected = b.dataset.sel; state.shown = 0; App.refresh(); }));
      el.querySelector('[data-new]').addEventListener('click', async () => {
        const saved = await editChecklist();
        if (saved) { state.selected = saved.id; App.refresh(); }
      });
      if (!c) return;
      el.querySelector('[data-date]').addEventListener('change', (e) => { state.date = e.target.value || App.today(); state.shown = 0; App.refresh(); });
      el.querySelector('[data-edit]').addEventListener('click', async () => { if (await editChecklist(c)) App.refresh(); });
      el.querySelector('[data-del]').addEventListener('click', async () => {
        if (await App.confirm(`Supprimer la checklist « ${c.name} » ?`)) { await App.db.remove('checklists', c.id); state.selected = null; App.refresh(); }
      });
      el.querySelectorAll('[data-i]').forEach((cb) => cb.addEventListener('change', async () => {
        const fresh = await getRun(c.id, state.date);
        const checked = { ...fresh.checked };
        if (cb.checked) checked[cb.dataset.i] = { by: App.me(), at: new Date().toISOString() };
        else delete checked[cb.dataset.i];
        await App.db.upsert('checklistRuns', { ...fresh, checked });
        App.refresh();
      }));
    },
  });
})();
