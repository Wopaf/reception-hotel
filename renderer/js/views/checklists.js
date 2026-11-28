/* Checklists quotidiennes (ouverture, passation, audit de nuit…) avec suivi par jour. */
(function () {
  const { esc } = App;
  const state = { selected: null, date: null };

  async function getRun(checklistId, date) {
    const runs = await App.db.list('checklistRuns');
    return runs.find((r) => r.checklistId === checklistId && r.date === date) || { checklistId, date, checked: {} };
  }

  async function editChecklist(c = {}) {
    const fields = [
      { name: 'name', label: 'Nom de la checklist', required: true, full: true },
      { name: 'itemsText', label: 'Points à vérifier (un par ligne)', type: 'textarea', rows: 12, required: true },
    ];
    return App.formModal({
      title: c.id ? 'Modifier la checklist' : 'Nouvelle checklist', fields, wide: true,
      values: { ...c, itemsText: (c.items || []).join('\n') },
      onSave: (v) => App.db.upsert('checklists', {
        id: v.id, name: v.name, items: v.itemsText.split('\n').map((s) => s.trim()).filter(Boolean),
      }),
    });
  }

  App.register('checklists', {
    title: 'Checklists', icon: 'list-checks',
    async render(el) {
      const lists = await App.db.list('checklists');
      state.date = state.date || App.today();
      if (!lists.some((c) => c.id === state.selected)) state.selected = lists[0]?.id || null;
      const c = lists.find((x) => x.id === state.selected);
      const run = c ? await getRun(c.id, state.date) : null;
      const done = c ? c.items.filter((_, i) => run.checked[i]).length : 0;
      const pct = c && c.items.length ? Math.round((done / c.items.length) * 100) : 0;
      const runs = (await App.db.list('checklistRuns')).filter((r) => c && r.checklistId === c.id).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 10);

      el.innerHTML = `
        <div class="toolbar">
          <div class="tabs" style="margin:0;border:0">${lists.map((x) => `<button class="tab ${x.id === state.selected ? 'active' : ''}" data-sel="${x.id}">${esc(x.name)}</button>`).join('')}</div>
          <span class="spacer"></span>
          <button class="btn" data-new>+ Nouvelle checklist</button>
        </div>
        ${c ? `
        <div class="grid" style="grid-template-columns:minmax(0,2fr) minmax(0,1fr)">
          <div class="card">
            <div class="card-head">
              <h2>${esc(c.name)}</h2>
              <div class="row">
                <input type="date" value="${state.date}" data-date>
                <button class="btn btn-sm" data-edit>${App.icon('pencil')} Modifier</button>
                <button class="btn btn-sm btn-danger" data-del>Supprimer</button>
              </div>
            </div>
            <div class="row" style="margin-bottom:10px"><div class="progress" style="flex:1"><div style="width:${pct}%"></div></div><b>${done}/${c.items.length}</b></div>
            ${c.items.map((it, i) => {
              const ck = run.checked[i];
              return `<label class="check ${ck ? 'on' : ''}"><input type="checkbox" data-i="${i}" ${ck ? 'checked' : ''}><span style="flex:1">${esc(it)}</span>${ck ? `<span class="small muted">${esc(ck.by || '')} · ${App.fmtTime(ck.at)}</span>` : ''}</label>`;
            }).join('')}
            ${pct === 100 ? '<div class="pill st-done" style="margin-top:12px">' + App.icon('check') + ' Checklist terminée</div>' : ''}
          </div>
          <div class="card">
            <h3 style="margin-bottom:10px">Historique</h3>
            ${runs.length ? runs.map((r) => {
              const n = c.items.filter((_, i) => r.checked[i]).length;
              return `<div class="list-line"><span class="grow">${App.fmtDate(r.date)}</span><span class="pill ${n === c.items.length ? 'st-done' : 'st-doing'}">${n}/${c.items.length}</span></div>`;
            }).join('') : '<div class="muted small">Pas encore utilisée.</div>'}
          </div>
        </div>` : '<div class="empty card">Aucune checklist. Créez-en une.</div>'}`;

      el.querySelectorAll('[data-sel]').forEach((b) => b.addEventListener('click', () => { state.selected = b.dataset.sel; App.refresh(); }));
      el.querySelector('[data-new]').addEventListener('click', async () => {
        const saved = await editChecklist();
        if (saved) { state.selected = saved.id; App.refresh(); }
      });
      if (!c) return;
      el.querySelector('[data-date]').addEventListener('change', (e) => { state.date = e.target.value || App.today(); App.refresh(); });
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
