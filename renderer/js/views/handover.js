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

  // Pastille colorée d'un membre de l'équipe (mêmes couleurs que « À la réception »).
  const initials = (name) => String(name || '?').split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const staffDot = (name, cls = '') => `<span class="note-av ${cls}" style="${App.staffAvatarStyle(name)}" title="${esc(name)}">${esc(initials(name))}</span>`;
  // Qui a lu la note, et qui ne l'a pas encore lue (seulement pour les notes des 3 derniers jours).
  function readsHtml(n) {
    const read = n.readBy || [];
    const recent = Date.now() - new Date(n.createdAt).getTime() < 3 * 86400000;
    const missing = recent ? (App.settings.staff || []).filter((s) => s !== n.author && !read.includes(s)) : [];
    if (!read.length && !missing.length) return '';
    return `<div class="note-reads">
      ${read.length ? `<span class="note-reads-grp"><span class="small muted">Lu par</span>${read.map((r) => staffDot(r)).join('')}</span>` : ''}
      ${missing.length ? `<span class="note-reads-grp"><span class="small muted">Pas encore lue par</span>${missing.map((r) => staffDot(r, 'unread')).join('')}</span>`
        : recent && read.length ? '<span class="note-reads-grp small note-all-read">✓ Lue par toute l’équipe</span>' : ''}
    </div>`;
  }

  function noteHtml(n) {
    const me = App.me();
    const read = n.readBy || [];
    const canRead = me && n.author !== me && !read.includes(me);
    // Une note de la ligne du temps : pastille de l'auteur à gauche (sur le trait), carte à droite.
    return `
      <div class="ho-item ${n.important ? 'important' : ''} ${canRead ? 'unread' : ''}">
        <div class="ho-rail">${staffDot(n.author || '?', 'lg')}</div>
        <div class="card note ho-card ${n.important ? 'important' : ''}" data-id="${n.id}">
          <div class="note-head">
            <b>${esc(n.author || 'Anonyme')}</b>
            <span class="muted small" title="${esc(App.fmtDateTime(n.createdAt))}">${App.fmtTime(new Date(n.createdAt))}</span>
            ${n.important ? `<span class="pill st-todo">${App.icon('triangle-alert')} Important</span>` : ''}
            ${canRead ? '<span class="ho-new">Nouveau</span>' : ''}
            <span style="flex:1"></span>
            ${canRead ? `<button class="btn btn-sm btn-primary" data-read>${App.icon('check')} J’ai lu</button>` : ''}
            <span class="ho-actions">
              <button class="icon-btn" data-edit title="Modifier">${App.icon('pencil')}</button>
              <button class="icon-btn" data-del title="Supprimer">${App.icon('trash-2')}</button>
            </span>
          </div>
          <div class="pre ho-text">${esc(n.text)}</div>
          ${readsHtml(n)}
        </div>
      </div>`;
  }

  // Intertitre de la ligne du temps : « Aujourd'hui · Soir », « Hier · Matin », « vendredi 27 novembre · Nuit ».
  function dayLabel(v) {
    const d = new Date(v);
    const day = new Date(d); day.setHours(0, 0, 0, 0);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((today - day) / 86400000);
    if (diff === 0) return 'Aujourd’hui';
    if (diff === 1) return 'Hier';
    const s = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  // Les notes regroupées par jour et par service, chaque groupe avec son trait vertical.
  function groupedHtml(notes) {
    const groups = [];
    for (const n of notes) {
      const key = `${dayLabel(n.createdAt)}${n.shift ? ' · ' + n.shift : ''}`;
      if (!groups.length || groups[groups.length - 1].key !== key) groups.push({ key, items: [] });
      groups[groups.length - 1].items.push(n);
    }
    return groups.map((g) => `
      <section class="ho-day">
        <div class="ho-group">${esc(g.key)}</div>
        <div class="ho-tl">${g.items.map(noteHtml).join('')}</div>
      </section>`).join('');
  }

  // ---------- Résumé à la prise de poste ----------
  // Quand quelqu'un choisit son nom dans « À la réception » : les notes qu'il n'a pas encore lues, importantes d'abord.
  App.showShiftSummary = async (force) => {
    const me = App.me();
    if (!me || (App.selftesting && !force)) return; // pendant les tests, seulement quand un test le demande
    const unread = App.unreadHandover(await App.db.list('handover'))
      .sort((a, b) => (Number(!!b.important) - Number(!!a.important)) || (a.createdAt < b.createdAt ? 1 : -1));
    if (!unread.length) return;
    const ok = await App.modal({
      title: `Passation : ${unread.length} note${unread.length > 1 ? 's' : ''} à lire`, wide: true, cls: 'shift-modal',
      submitLabel: 'J’ai tout lu', cancelLabel: 'Plus tard',
      html: `<p class="shift-intro">Bonjour ${esc(me)}, voici ce que l’équipe a noté depuis votre dernier passage.</p>
        <div class="shift-list">${unread.map((n) => `
          <div class="shift-note ${n.important ? 'important' : ''}">
            <div class="shift-note-head">
              ${n.important ? `<span class="pill st-todo">${App.icon('triangle-alert')} Important</span>` : ''}
              ${staffDot(n.author || '?')}<b>${esc(n.author || 'Anonyme')}</b>
              <span class="small muted">${esc(dayLabel(n.createdAt))}${n.shift ? ' · ' + esc(n.shift) : ''} · ${App.fmtTime(new Date(n.createdAt))}</span>
            </div>
            <div class="pre">${esc(n.text)}</div>
          </div>`).join('')}</div>`,
      onSubmit: () => true,
    });
    if (ok) {
      for (const n of unread) await App.db.upsert('handover', { id: n.id, readBy: [...(n.readBy || []), me] });
      App.updateHandoverBadge();
      App.toast('Passation lue', 'ok');
      App.refresh();
    }
  };

  App.register('handover', {
    title: 'Passation', icon: 'notebook-pen', heading: true,
    async render(el) {
      const all = (await App.db.list('handover')).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      App.updateHandoverBadge(all);
      const limit = state.range === 'all' ? 0 : Date.now() - Number(state.range) * 86400000;
      const notes = all.filter((n) => new Date(n.createdAt).getTime() >= limit &&
        (!state.onlyImportant || n.important) && App.match(state.q, n.text, n.author));
      const unreadCount = App.me() ? App.unreadHandover(all).length : 0;
      const RANGES = [['1', '24 h'], ['3', '3 jours'], ['7', '7 jours'], ['30', '30 jours'], ['all', 'Tout']];
      el.innerHTML = `
        <div class="ho-page">
          <div class="ho-bar">
            <label class="mlist-search ho-search">${App.icon('search')}<input type="search" placeholder="Rechercher dans les notes…" value="${esc(state.q)}" data-q></label>
            <div class="seg" data-range title="Période affichée">${RANGES.map(([v, l]) => `<button type="button" class="seg-btn ${state.range === v ? 'on' : ''}" data-r="${v}">${l}</button>`).join('')}</div>
            <label class="cz-toggle" title="N’afficher que les notes importantes"><input type="checkbox" data-only ${state.onlyImportant ? 'checked' : ''}><span class="cz-switch"></span><span>Importantes</span></label>
            <span class="spacer"></span>
            ${App.me()
              ? (unreadCount ? `<button class="btn" data-read-all>${App.icon('check')} Tout marquer comme lu <span class="ho-count">${unreadCount}</span></button>` : `<span class="small ho-uptodate">${App.icon('circle-check')} Tout est lu</span>`)
              : '<span class="small muted">Choisissez votre nom dans « À la réception » pour suivre les notes lues.</span>'}
            <button class="btn btn-primary" data-new>${App.icon('plus')} Nouvelle note</button>
          </div>
          <div data-list>${notes.length ? groupedHtml(notes) : `<div class="empty card ho-empty">${App.icon('notebook-pen')}<br>Aucune note sur la période.</div>`}</div>
        </div>`;
      bind(el, all);
    },
    async selftest(el) {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      if (el.querySelector('[data-text]')) throw new Error('le panneau d’édition est encore sur la page');
      el.querySelector('[data-new]').click();
      await wait(200);
      const ta = App.$('.modal [name="text"]');
      if (!ta) throw new Error('la fenêtre « Nouvelle note » ne s’ouvre pas');
      ta.value = 'Note de test : colis pour la 112.';
      console.log('SHOT handover-modal');
      await wait(400);
      App.$('.modal [type=submit]').click();
      await wait(400);
      if (!/colis pour la 112/.test(App.$('#view').textContent)) throw new Error('la note publiée n’apparaît pas');
      // Ligne du temps : intertitres par jour et par service ; « Lu par » / « Pas encore lue par ».
      if (!App.$('#view .ho-group') || !/Aujourd’hui/.test(App.$('#view .ho-group').textContent)) throw new Error('les notes ne sont pas regroupées par jour et par service');
      if (!App.$('#view .note-reads .note-av.unread')) throw new Error('« Pas encore lue par » n’apparaît pas');
      console.log('SHOT handover-timeline');
      await wait(400);
      // Résumé à la prise de poste : une note d'un autre membre, pas encore lue.
      const other = (App.settings.staff || []).find((x) => x !== App.me());
      if (other) {
        await App.db.upsert('handover', { text: 'Test résumé : livraison à 15 h', author: other, shift: 'Matin', important: true, readBy: [], createdAt: new Date().toISOString() });
        App.showShiftSummary(true);
        await wait(300);
        const m = App.$('.shift-modal');
        if (!m || !/livraison à 15 h/.test(m.textContent)) throw new Error('le résumé de prise de poste ne montre pas les notes non lues');
        console.log('SHOT shift-summary');
        await wait(400);
        m.querySelector('[type=submit]').click();
        await wait(400);
        if (App.unreadHandover(await App.db.list('handover')).length) throw new Error('« J’ai tout lu » ne marque pas les notes comme lues');
      }
    },
  });

  const NOTE_FIELDS = [
    { name: 'text', label: 'Note', type: 'textarea', rows: 7, required: true, placeholder: 'Ce que l’équipe suivante doit savoir : clients particuliers, problèmes en cours, colis attendus, chambres bloquées…', hint: App.PRIVACY_HINT },
    { name: 'author', label: 'Auteur', type: 'staff', placeholder: '— Choisir —' },
    { name: 'shift', label: 'Service', type: 'select', options: SHIFTS },
    { name: 'important', label: 'Important : à lire en priorité', type: 'checkbox', full: true },
  ];
  // Nouvelle note (ou modification) dans une fenêtre.
  async function editNote(n) {
    const saved = await App.formModal({
      title: n ? 'Modifier la note' : 'Nouvelle note de passation', wide: true,
      submitLabel: n ? 'Enregistrer' : 'Publier la note',
      fields: NOTE_FIELDS,
      values: n || { author: App.me(), shift: guessShift(), important: false, readBy: [] },
      onSave: (v) => App.db.upsert('handover', v),
    });
    if (saved) { App.toast(n ? 'Note enregistrée' : 'Note publiée', 'ok'); App.refresh(); }
  }

  App.newHandoverNote = () => editNote();

  function bind(el, all) {
    el.querySelector('[data-new]').addEventListener('click', () => editNote());
    el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; App.refresh(); }, 300));
    el.querySelector('[data-range]').addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) { state.range = b.dataset.r; App.refresh(); } });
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
        editNote(n);
      }
    });
  }
})();
