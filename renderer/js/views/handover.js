/* Cahier de passation / main courante entre les équipes. */
(function () {
  const { esc } = App;
  const state = { q: '', onlyImportant: false, range: '7' };
  const SHIFTS = ['Matin', 'Après-midi', 'Soir', 'Nuit'];

  function guessShift() {
    const h = new Date().getHours();
    if (h >= 6 && h < 12) return 'Matin';
    if (h >= 12 && h < 18) return 'Après-midi';
    if (h >= 18 && h < 23) return 'Soir';
    return 'Nuit';
  }

  App.unreadHandover = (notes) => {
    const me = App.me();
    const limit = Date.now() - 3 * 86400000;
    return notes.filter((n) => new Date(n.createdAt).getTime() > limit && n.author !== me && !(n.readBy || []).includes(me));
  };
  App.updateHandoverBadge = async (notes) => {
    notes = notes || (await App.db.list('handover'));
    const el = document.getElementById('count-handover');
    if (el) el.textContent = App.me() ? String(App.unreadHandover(notes).length || '') : '';
  };

  function noteHtml(n) {
    const me = App.me();
    const read = n.readBy || [];
    const canRead = me && n.author !== me && !read.includes(me);
    return `
      <div class="card note ${n.important ? 'important' : ''}" data-id="${n.id}">
        <div class="note-head">
          ${n.important ? '<span class="pill st-todo">' + App.icon('triangle-alert') + ' Important</span>' : ''}
          <span class="pill">${esc(n.shift || '')}</span>
          <b>${esc(n.author || 'Anonyme')}</b>
          <span class="muted small">${App.fmtDateTime(n.createdAt)}</span>
          <span style="flex:1"></span>
          ${canRead ? '<button class="btn btn-sm btn-primary" data-read>' + App.icon('check') + ' J\'ai lu</button>' : ''}
          <button class="icon-btn" data-edit title="Modifier">${App.icon('pencil')}</button>
          <button class="icon-btn" data-del title="Supprimer">${App.icon('trash-2')}</button>
        </div>
        <div class="pre">${esc(n.text)}</div>
        ${read.length ? `<div class="small muted" style="margin-top:8px">Lu par : ${read.map(esc).join(', ')}</div>` : ''}
      </div>`;
  }

  App.register('handover', {
    title: 'Passation', icon: 'notebook-pen',
    async render(el) {
      const all = (await App.db.list('handover')).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      App.updateHandoverBadge(all);
      const limit = state.range === 'all' ? 0 : Date.now() - Number(state.range) * 86400000;
      const notes = all.filter((n) => new Date(n.createdAt).getTime() >= limit &&
        (!state.onlyImportant || n.important) && App.match(state.q, n.text, n.author));
      el.innerHTML = `
        <div class="card">
          <h2 style="margin-bottom:10px">Nouvelle note de passation</h2>
          <textarea data-text rows="4" style="width:100%" placeholder="Ce que l'équipe suivante doit savoir : clients particuliers, problèmes en cours, colis attendus, chambres bloquées…"></textarea>
          <div class="toolbar" style="margin:10px 0 0">
            <label class="row small">Auteur <input type="text" list="staff-list" data-author value="${esc(App.me())}" style="width:160px"></label>
            <label class="row small">Service <select data-shift>${SHIFTS.map((s) => `<option ${s === guessShift() ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
            <label class="row small"><input type="checkbox" data-important> ${App.icon('triangle-alert')} Important</label>
            <span class="spacer"></span>
            <button class="btn btn-primary" data-post>Publier la note</button>
          </div>
        </div>
        <div class="toolbar" style="margin-top:18px">
          <input type="search" class="search" placeholder="Rechercher dans les notes" value="${esc(state.q)}" data-q>
          <select data-range>
            ${[['1', 'Dernières 24 h'], ['3', '3 derniers jours'], ['7', '7 derniers jours'], ['30', '30 derniers jours'], ['all', 'Tout l\'historique']].map(([v, l]) => `<option value="${v}" ${state.range === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
          <label class="row small"><input type="checkbox" data-only ${state.onlyImportant ? 'checked' : ''}> Importantes seulement</label>
          <span class="spacer"></span>
          ${App.me() ? '<button class="btn" data-read-all>' + App.icon('check') + ' Tout marquer comme lu</button>' : '<span class="small muted">Choisissez votre nom en haut à droite pour suivre les notes lues.</span>'}
        </div>
        <div data-list>${notes.length ? notes.map(noteHtml).join('') : '<div class="empty card">Aucune note sur la période.</div>'}</div>`;
      bind(el, all);
    },
  });

  function bind(el, all) {
    el.querySelector('[data-post]').addEventListener('click', async () => {
      const text = el.querySelector('[data-text]').value.trim();
      if (!text) return App.toast('La note est vide', 'error');
      const author = el.querySelector('[data-author]').value.trim();
      await App.db.upsert('handover', {
        text, author, shift: el.querySelector('[data-shift]').value,
        important: el.querySelector('[data-important]').checked, readBy: [],
      });
      App.toast('Note publiée', 'ok');
      App.refresh();
    });
    el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; App.refresh(); }, 300));
    el.querySelector('[data-range]').addEventListener('change', (e) => { state.range = e.target.value; App.refresh(); });
    el.querySelector('[data-only]').addEventListener('change', (e) => { state.onlyImportant = e.target.checked; App.refresh(); });
    el.querySelector('[data-read-all]')?.addEventListener('click', async () => {
      for (const n of App.unreadHandover(all)) await App.db.upsert('handover', { id: n.id, readBy: [...(n.readBy || []), App.me()] });
      App.refresh();
    });
    el.querySelector('[data-list]').addEventListener('click', async (e) => {
      const card = e.target.closest('.note');
      if (!card) return;
      const n = all.find((x) => x.id === card.dataset.id);
      if (e.target.closest('[data-read]')) {
        await App.db.upsert('handover', { id: n.id, readBy: [...(n.readBy || []), App.me()] });
        App.refresh();
      } else if (e.target.closest('[data-del]')) {
        if (await App.confirm('Supprimer cette note ?')) { await App.db.remove('handover', n.id); App.refresh(); }
      } else if (e.target.closest('[data-edit]')) {
        const fields = [
          { name: 'text', label: 'Note', type: 'textarea', rows: 6, required: true },
          { name: 'author', label: 'Auteur', type: 'staff' },
          { name: 'shift', label: 'Service', type: 'select', options: SHIFTS },
          { name: 'important', label: 'Important', type: 'checkbox' },
        ];
        await App.formModal({ title: 'Modifier la note', fields, values: n, onSave: (v) => App.db.upsert('handover', v) });
        App.refresh();
      }
    });
  }
})();
