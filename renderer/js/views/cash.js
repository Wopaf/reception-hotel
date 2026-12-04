/* Comptage de caisse : billets et pièces, fond de caisse, écart avec le logiciel. */
(function () {
  const { esc } = App;
  const BILLS = [500, 200, 100, 50, 20, 10, 5];
  const COINS = [2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
  const DENOMS = [...BILLS, ...COINS];
  const state = { counts: {}, note: '' };

  const label = (d) => (d >= 1 ? `${d} €` : `${Math.round(d * 100)} c`);
  const round = (n) => Math.round(n * 100) / 100;
  const sumOf = (counts) => round(DENOMS.reduce((s, d) => s + d * (Number(counts[d]) || 0), 0));
  const total = () => sumOf(state.counts);
  const gapText = (gap) => (gap > 0 ? '+' : '') + App.money(gap);

  const rowHtml = (d) => `
    <div class="cash-line ${Number(state.counts[d]) ? 'has' : ''}" data-line="${d}">
      <span class="denom ${d >= 5 ? 'bill' : 'coin'}" data-v="${d}">${label(d)}</span>
      <div class="stepper">
        <button type="button" class="step" data-step="-1" data-for="${d}" title="Retirer 1" aria-label="Retirer un ${label(d)}">${App.icon('minus')}</button>
        <input type="number" min="0" step="1" inputmode="numeric" data-d="${d}" value="${esc(state.counts[d] ?? '')}" placeholder="0" aria-label="Nombre de ${label(d)}">
        <button type="button" class="step plus" data-step="1" data-for="${d}" title="Ajouter 1" aria-label="Ajouter un ${label(d)}">${App.icon('plus')}</button>
      </div>
      <span class="cash-sub" data-sub="${d}"></span>
    </div>`;

  // ---------- Détail d'un comptage enregistré ----------
  async function showDetail(h) {
    const used = DENOMS.filter((d) => Number(h.counts?.[d]));
    await App.modal({
      title: `Comptage du ${App.fmtDateTime(h.createdAt)}`,
      cancelLabel: 'Fermer',
      html: `
        <div class="cash-detail-head">
          <div><div class="muted small">Total compté</div><div class="big-total" style="margin:2px 0 0">${App.money(h.total)}</div></div>
          <div class="right small muted">${h.by ? `Compté par <b>${esc(h.by)}</b><br>` : ''}${App.fmtDateTime(h.createdAt)}</div>
        </div>
        ${used.length ? `<table class="table cash-table">
          <thead><tr><th>Valeur</th><th class="right">Nombre</th><th class="right">Montant</th></tr></thead>
          <tbody>${used.map((d) => `<tr><td><span class="denom sm ${d >= 5 ? 'bill' : 'coin'}" data-v="${d}">${label(d)}</span></td><td class="right">× ${h.counts[d]}</td><td class="right">${App.money(d * h.counts[d])}</td></tr>`).join('')}</tbody>
        </table>` : '<p class="muted">Aucun billet ni pièce saisi.</p>'}
        <div class="cash-summary">
          <div class="list-line"><span class="grow">Fond de caisse (laissé)</span><b>${App.money(h.float)}</b></div>
          <div class="list-line"><span class="grow">À remettre / déposer</span><b>${App.money(round(h.total - (h.float || 0)))}</b></div>
          ${h.expected !== null && h.expected !== undefined ? `<div class="list-line"><span class="grow">Espèces attendues selon le logiciel</span><b>${App.money(h.expected)}</b></div>
          <div class="list-line"><span class="grow">Écart</span><b style="color:${h.gap === 0 ? 'var(--ok)' : 'var(--danger)'}">${gapText(h.gap)}</b></div>` : ''}
        </div>
        ${h.note ? `<div class="note-box" style="margin-top:12px">${App.icon('notebook-pen')}<div class="pre">${esc(h.note)}</div></div>` : ''}
        <div class="row" style="margin-top:16px"><button type="button" class="btn btn-danger" data-del-count>${App.icon('trash-2')} Supprimer ce comptage</button></div>`,
      onOpen(body, close) {
        body.querySelector('[data-del-count]').addEventListener('click', async () => {
          if (await deleteCount(h)) close(true);
        });
      },
    });
  }

  async function deleteCount(h) {
    if (!(await App.confirm(`Supprimer définitivement le comptage du ${App.fmtDateTime(h.createdAt)} (${App.money(h.total)}) ?`))) return false;
    await App.db.remove('cashCounts', h.id);
    App.toast('Comptage supprimé', 'ok');
    App.refresh();
    return true;
  }

  App.register('cash', {
    title: 'Caisse', icon: 'banknote', fit: true, heading: true,
    async render(el) {
      const history = (await App.db.list('cashCounts')).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      const float = Number(App.settings.cashFloat) || 0;
      const dayOf = (v) => new Date(v).toLocaleDateString('fr-FR', { day: 'numeric' });
      const monOf = (v) => new Date(v).toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '');
      const gapPill = (gap) => (gap === null || gap === undefined ? ''
        : `<span class="cash-gap ${gap === 0 ? 'ok' : gap > 0 ? 'over' : 'under'}">${gap === 0 ? App.icon('check') + ' Juste' : gapText(gap)}</span>`);
      el.innerHTML = `
        <div class="cash-layout">
          <div class="card cash-count">
            <div class="card-head"><h2>Comptage</h2>
              <div class="row">
                <button class="btn btn-sm" data-hist-open title="Voir les comptages déjà enregistrés">${App.icon('history')} Comptages enregistrés${history.length ? `<span class="cash-hist-n">${history.length}</span>` : ''}</button>
                <button class="btn btn-sm" data-reset>${App.icon('rotate-cw')} Remettre à zéro</button>
              </div></div>
            <div class="cash-cols">
              <div class="cash-col"><h3 class="cash-group">${App.icon('banknote')} Billets<span class="cash-group-sum" data-gsum="bills"></span></h3>${BILLS.map(rowHtml).join('')}</div>
              <div class="cash-col"><h3 class="cash-group">${App.icon('coins')} Pièces<span class="cash-group-sum" data-gsum="coins"></span></h3>${COINS.map(rowHtml).join('')}</div>
            </div>
          </div>
          <div class="cash-side">
            <div class="card cash-total">
              <div class="cash-hero">
                <span class="cash-hero-label">Total compté</span>
                <div class="big-total" data-total></div>
                <span class="cash-hero-pieces" data-pieces></span>
              </div>
              <div class="cash-calc">
                <div class="cash-calc-line"><span>Fond de caisse <span class="muted">(à laisser)</span></span><b>− ${App.money(float)}</b></div>
                <div class="cash-calc-line strong"><span>À remettre / déposer</span><b data-deposit></b></div>
              </div>
              <textarea data-note rows="2" placeholder="Remarque (facultatif)">${esc(state.note)}</textarea>
              <button class="btn btn-primary cash-save" data-save>${App.icon('check')} Enregistrer le comptage</button>
              <div class="cash-by small muted">Compté par <b>${esc(App.me() || '—')}</b></div>
            </div>
          </div>
        </div>`;

      // Historique : dans une fenêtre, ouverte par le bouton « Comptages enregistrés ».
      const histHtml = () => (history.length ? `<div class="cash-history cash-history-modal">${history.slice(0, 200).map((h) => `
        <div class="cash-hist" data-hist="${esc(h.id)}" title="Voir le détail">
          <span class="cash-date"><b>${dayOf(h.createdAt)}</b><span>${monOf(h.createdAt)}</span></span>
          <span class="grow">
            <span class="cash-hist-top"><b>${App.money(h.total)}</b>${gapPill(h.gap)}</span>
            <span class="small muted">${App.fmtTime(h.createdAt)}${h.by ? ' · ' + esc(h.by) : ''}</span>
            ${h.note ? `<div><span class="cash-note-badge" title="${esc(h.note)}">${App.icon('notebook-pen')}<span class="ellipsis">${esc(h.note)}</span></span></div>` : ''}
          </span>
          ${App.icon('chevron-right')}
        </div>`).join('')}</div>` : `<div class="cash-empty">${App.icon('history')}<span>Aucun comptage enregistré.</span></div>`);
      const openHistory = () => App.modal({
        title: 'Comptages enregistrés', cls: 'cash-hist-modal', cancelLabel: 'Fermer',
        html: histHtml(),
        onOpen(body, close) {
          body.addEventListener('click', (e) => {
            const row = e.target.closest('[data-hist]');
            if (!row) return;
            close();
            showDetail(history.find((x) => x.id === row.dataset.hist));
          });
        },
      });
      el.querySelector('[data-hist-open]').addEventListener('click', openHistory);

      const update = () => {
        for (const d of DENOMS) {
          const n = Number(state.counts[d]) || 0;
          el.querySelector(`[data-sub="${d}"]`).textContent = n ? App.money(d * n) : '';
          el.querySelector(`[data-line="${d}"]`).classList.toggle('has', !!n);
        }
        const t = total();
        const nb = (list) => list.reduce((x, d) => x + (Number(state.counts[d]) || 0), 0);
        const b = nb(BILLS), c = nb(COINS);
        // Total de chaque catégorie, à droite de son titre.
        const part = (list) => round(list.reduce((x, d) => x + d * (Number(state.counts[d]) || 0), 0));
        el.querySelector('[data-gsum="bills"]').textContent = b ? App.money(part(BILLS)) : '';
        el.querySelector('[data-gsum="coins"]').textContent = c ? App.money(part(COINS)) : '';
        el.querySelector('[data-pieces]').textContent = b || c ? `${b} billet${b > 1 ? 's' : ''} · ${c} pièce${c > 1 ? 's' : ''}` : 'Rien de compté pour l’instant';
        el.querySelector('[data-total]').textContent = App.money(t);
        el.querySelector('[data-deposit]').textContent = App.money(round(t - float));
      };
      update();

      el.addEventListener('input', (e) => {
        if (e.target.dataset.d) state.counts[e.target.dataset.d] = e.target.value === '' ? '' : Math.max(0, Math.floor(Number(e.target.value)));
        if ('note' in e.target.dataset) state.note = e.target.value;
        update();
      });
      el.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !e.target.dataset.d) return;
        const inputs = [...el.querySelectorAll('[data-d]')];
        inputs[inputs.indexOf(e.target) + 1]?.focus();
      });
      el.addEventListener('click', async (e) => {
        const step = e.target.closest('[data-step]');
        if (step) {
          const d = step.dataset.for;
          const n = Math.max(0, (Number(state.counts[d]) || 0) + Number(step.dataset.step));
          state.counts[d] = n || '';
          el.querySelector(`[data-d="${d}"]`).value = n || '';
          update();
          return;
        }
      });
      el.querySelector('[data-reset]').addEventListener('click', async () => {
        if (total() && !(await App.confirm('Remettre tout le comptage à zéro ?', 'Remettre à zéro'))) return;
        state.counts = {}; state.note = '';
        App.refresh();
      });
      el.querySelector('[data-save]').addEventListener('click', async () => {
        const t = total();
        if (!t && !(await App.confirm('Le comptage est vide (0 €). L’enregistrer quand même ?', 'Enregistrer'))) return;
        const counts = {};
        for (const d of DENOMS) if (Number(state.counts[d])) counts[d] = Number(state.counts[d]);
        await App.db.upsert('cashCounts', {
          total: t, float, counts, by: App.me(), note: state.note,
        });
        state.counts = {}; state.note = '';
        App.toast('Comptage enregistré', 'ok');
        App.refresh();
      });
    },
    async selftest(el) {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const i = el.querySelector('[data-d="20"]');
      i.value = '3';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      if (!/60/.test(el.querySelector('[data-total]').textContent)) throw new Error('total caisse incorrect');
      // Boutons + et − : 3 × 20 € + 1 = 80 €, puis 1 × 50 € − 1 = 0.
      el.querySelector('[data-step="1"][data-for="20"]').click();
      el.querySelector('[data-step="1"][data-for="50"]').click();
      el.querySelector('[data-step="-1"][data-for="50"]').click();
      el.querySelector('[data-step="-1"][data-for="50"]').click();
      if (!/80,00/.test(el.querySelector('[data-total]').textContent)) throw new Error('les boutons + / − ne comptent pas juste : ' + el.querySelector('[data-total]').textContent);
      if (/Attendu selon le logiciel/.test(el.textContent)) throw new Error('« Attendu selon le logiciel » est encore affiché');
      // Remarque gardée avec le comptage.
      const note = el.querySelector('[data-note]');
      note.value = 'Test de remarque';
      note.dispatchEvent(new Event('input', { bubbles: true }));
      // Enregistrer, ouvrir le détail, supprimer avec confirmation.
      el.querySelector('[data-save]').click();
      for (let i = 0; i < 40 && !App.$('#view .cash-hist-n'); i++) await wait(50); // enregistré : la page est redessinée
      if (App.$('#view .cash-hist-card')) throw new Error('l’historique occupe encore une colonne de la page');
      App.$('#view [data-hist-open]').click();
      for (let i = 0; i < 40 && !App.$('.cash-hist-modal [data-hist]'); i++) await wait(50);
      const row = App.$('.cash-hist-modal [data-hist]');
      if (!row) throw new Error('le comptage enregistré n’apparaît pas dans « Comptages enregistrés »');
      if (!row.querySelector('.cash-note-badge')) throw new Error('remarque absente de l’historique');
      console.log('SHOT cash-list');
      await wait(300);
      row.click();
      await wait(250);
      if (!/× 4/.test(App.$('.modal').textContent)) throw new Error('le détail du comptage ne s’affiche pas');
      console.log('SHOT cash-detail');
      await wait(300);
      App.$('.modal [data-del-count]').click();
      await wait(250);
      const modals = App.$$('.modal');
      if (modals.length < 2) throw new Error('pas de fenêtre de confirmation avant la suppression');
      modals[modals.length - 1].querySelector('[type=submit]').click();
      await wait(400);
      if (App.$('#view [data-hist]')) throw new Error('le comptage n’est pas supprimé');
      if (App.$('.modal')) throw new Error('la fenêtre de détail reste ouverte');
      state.counts = {};
    },
  });
})();
