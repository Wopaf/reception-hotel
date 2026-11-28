/* Comptage de caisse : billets et pièces, fond de caisse, écart avec le logiciel. */
(function () {
  const { esc } = App;
  const BILLS = [500, 200, 100, 50, 20, 10, 5];
  const COINS = [2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
  const DENOMS = [...BILLS, ...COINS];
  const state = { counts: {}, expected: '', note: '' };

  const label = (d) => (d >= 1 ? `${d} €` : `${Math.round(d * 100)} c`);
  const round = (n) => Math.round(n * 100) / 100;
  const sumOf = (counts) => round(DENOMS.reduce((s, d) => s + d * (Number(counts[d]) || 0), 0));
  const total = () => sumOf(state.counts);
  const gapText = (gap) => (gap > 0 ? '+' : '') + App.money(gap);

  const rowHtml = (d) => `
    <div class="cash-line ${Number(state.counts[d]) ? 'has' : ''}" data-line="${d}">
      <span class="denom ${d >= 5 ? 'bill' : 'coin'}">${label(d)}</span>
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
          <tbody>${used.map((d) => `<tr><td><span class="denom sm ${d >= 5 ? 'bill' : 'coin'}">${label(d)}</span></td><td class="right">× ${h.counts[d]}</td><td class="right">${App.money(d * h.counts[d])}</td></tr>`).join('')}</tbody>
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
    title: 'Caisse', icon: 'banknote', fit: true,
    async render(el) {
      const history = (await App.db.list('cashCounts')).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      const float = Number(App.settings.cashFloat) || 0;
      el.innerHTML = `
        <div class="cash-layout">
          <div class="card cash-count">
            <div class="card-head"><h2>Comptage</h2><button class="btn btn-sm" data-reset>${App.icon('rotate-cw')} Tout remettre à zéro</button></div>
            <p class="small muted" style="margin:0 0 12px">Appuyez sur <b>+</b> ou <b>−</b> pour chaque billet ou pièce, ou tapez directement le nombre.</p>
            <div class="cash-cols">
              <div class="cash-col"><h3 class="cash-group">${App.icon('banknote')} Billets</h3>${BILLS.map(rowHtml).join('')}</div>
              <div class="cash-col"><h3 class="cash-group">${App.icon('coins')} Pièces</h3>${COINS.map(rowHtml).join('')}</div>
            </div>
          </div>
          <div class="cash-side">
            <div class="card cash-total">
              <div class="muted">Total compté</div>
              <div class="big-total" data-total></div>
              <div class="list-line"><span class="grow">Fond de caisse (à laisser)</span><b>${App.money(float)}</b></div>
              <div class="list-line"><span class="grow">À remettre / déposer</span><b data-deposit></b></div>
              <div class="list-line"><span class="grow">Espèces attendues selon le logiciel</span><input type="number" step="0.01" data-expected value="${esc(state.expected)}" style="width:120px;text-align:right" placeholder="facultatif"></div>
              <div class="list-line"><span class="grow">Écart</span><b data-gap>—</b></div>
              <textarea data-note rows="2" style="width:100%;margin-top:10px" placeholder="Remarque (ex. : écart expliqué par…)">${esc(state.note)}</textarea>
              <div class="row" style="margin-top:10px"><button class="btn btn-primary" data-save>${App.icon('check')} Enregistrer le comptage</button><span class="small muted">par ${esc(App.me() || '—')}</span></div>
            </div>
            <div class="card cash-hist-card">
              <h3 style="margin-bottom:8px">Comptages enregistrés${history.length ? ` <span class="small muted">(${history.length})</span>` : ''}</h3>
              ${history.length ? `<div class="cash-history">${history.slice(0, 100).map((h) => `
                <div class="cash-hist" data-hist="${esc(h.id)}" title="Voir le détail">
                  <span class="grow"><b>${App.money(h.total)}</b> <span class="small muted">${App.fmtDateTime(h.createdAt)}${h.by ? ' · ' + esc(h.by) : ''}</span>${h.note ? `<div class="small muted ellipsis">${esc(h.note)}</div>` : ''}</span>
                  ${h.gap !== null && h.gap !== undefined ? `<span class="pill ${h.gap === 0 ? 'st-done' : 'st-todo'}">écart ${gapText(h.gap)}</span>` : ''}
                  <button type="button" class="icon-btn" data-hist-view title="Voir le détail">${App.icon('eye')}</button>
                </div>`).join('')}</div>` : '<div class="muted small">Aucun comptage enregistré.</div>'}
            </div>
          </div>
        </div>`;

      const update = () => {
        for (const d of DENOMS) {
          const n = Number(state.counts[d]) || 0;
          el.querySelector(`[data-sub="${d}"]`).textContent = n ? App.money(d * n) : '';
          el.querySelector(`[data-line="${d}"]`).classList.toggle('has', !!n);
        }
        const t = total();
        el.querySelector('[data-total]').textContent = App.money(t);
        el.querySelector('[data-deposit]').textContent = App.money(round(t - float));
        const gapEl = el.querySelector('[data-gap]');
        if (state.expected === '') { gapEl.textContent = '—'; gapEl.style.color = ''; return; }
        const gap = round(t - float - Number(state.expected));
        gapEl.textContent = gapText(gap);
        gapEl.style.color = gap === 0 ? 'var(--ok)' : 'var(--danger)';
      };
      update();

      el.addEventListener('input', (e) => {
        if (e.target.dataset.d) state.counts[e.target.dataset.d] = e.target.value === '' ? '' : Math.max(0, Math.floor(Number(e.target.value)));
        if ('expected' in e.target.dataset) state.expected = e.target.value;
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
        const hist = e.target.closest('[data-hist]');
        if (hist) {
          const h = history.find((x) => x.id === hist.dataset.hist);
          await showDetail(h);
        }
      });
      el.querySelector('[data-reset]').addEventListener('click', async () => {
        if (total() && !(await App.confirm('Remettre tout le comptage à zéro ?', 'Remettre à zéro'))) return;
        state.counts = {}; state.expected = ''; state.note = '';
        App.refresh();
      });
      el.querySelector('[data-save]').addEventListener('click', async () => {
        const t = total();
        if (!t && !(await App.confirm('Le comptage est vide (0 €). L’enregistrer quand même ?', 'Enregistrer'))) return;
        const counts = {};
        for (const d of DENOMS) if (Number(state.counts[d])) counts[d] = Number(state.counts[d]);
        await App.db.upsert('cashCounts', {
          total: t, float, counts, by: App.me(), note: state.note,
          expected: state.expected === '' ? null : Number(state.expected),
          gap: state.expected === '' ? null : round(t - float - Number(state.expected)),
        });
        state.counts = {}; state.expected = ''; state.note = '';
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
      // Enregistrer, ouvrir le détail, supprimer avec confirmation.
      el.querySelector('[data-save]').click();
      await wait(400);
      const row = App.$('#view [data-hist]');
      if (!row) throw new Error('le comptage enregistré n’apparaît pas');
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
