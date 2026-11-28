/* Comptage de caisse : billets et pièces, fond de caisse, écart avec le logiciel. */
(function () {
  const { esc } = App;
  const DENOMS = [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
  const state = { counts: {}, expected: '', note: '' };

  const label = (d) => (d >= 1 ? `${d} €` : `${Math.round(d * 100)} c`);
  const round = (n) => Math.round(n * 100) / 100;
  const total = () => round(DENOMS.reduce((s, d) => s + d * (Number(state.counts[d]) || 0), 0));

  App.register('cash', {
    title: 'Caisse', icon: 'banknote',
    async render(el) {
      const history = (await App.db.list('cashCounts')).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 15);
      const float = Number(App.settings.cashFloat) || 0;
      el.innerHTML = `
        <div class="grid" style="grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)">
          <div class="card">
            <div class="card-head"><h2>Comptage</h2><button class="btn btn-sm" data-reset>Remettre à zéro</button></div>
            <div class="grid grid-2" style="gap:0 24px">
              ${[DENOMS.slice(0, 7), DENOMS.slice(7)].map((col) => `<div>${col.map((d) => `
                <div class="cash-row"><b class="row">${App.icon(d >= 5 ? 'banknote' : 'coins')} ${label(d)}</b><input type="number" min="0" step="1" data-d="${d}" value="${esc(state.counts[d] ?? '')}" placeholder="0"><span class="right muted" data-sub="${d}"></span></div>`).join('')}</div>`).join('')}
            </div>
          </div>
          <div>
            <div class="card">
              <div class="muted">Total compté</div>
              <div class="big-total" data-total></div>
              <div class="list-line"><span class="grow">Fond de caisse (à laisser)</span><b>${App.money(float)}</b></div>
              <div class="list-line"><span class="grow">À remettre / déposer</span><b data-deposit></b></div>
              <div class="list-line"><span class="grow">Espèces attendues selon le logiciel</span><input type="number" step="0.01" data-expected value="${esc(state.expected)}" style="width:120px;text-align:right" placeholder="facultatif"></div>
              <div class="list-line"><span class="grow">Écart</span><b data-gap>—</b></div>
              <textarea data-note rows="2" style="width:100%;margin-top:10px" placeholder="Remarque (ex. : écart expliqué par…)">${esc(state.note)}</textarea>
              <div class="row" style="margin-top:10px"><button class="btn btn-primary" data-save>Enregistrer le comptage</button><span class="small muted">par ${esc(App.me() || '—')}</span></div>
            </div>
            <div class="card">
              <h3 style="margin-bottom:8px">Derniers comptages</h3>
              ${history.length ? history.map((h) => `<div class="list-line">
                <span class="grow"><b>${App.money(h.total)}</b> <span class="small muted">${App.fmtDateTime(h.createdAt)} · ${esc(h.by || '')}</span>${h.note ? `<div class="small muted">${esc(h.note)}</div>` : ''}</span>
                ${h.gap !== null && h.gap !== undefined ? `<span class="pill ${h.gap === 0 ? 'st-done' : 'st-todo'}">écart ${App.money(h.gap)}</span>` : ''}
              </div>`).join('') : '<div class="muted small">Aucun comptage enregistré.</div>'}
            </div>
          </div>
        </div>`;

      const update = () => {
        for (const d of DENOMS) el.querySelector(`[data-sub="${d}"]`).textContent = state.counts[d] ? App.money(d * state.counts[d]) : '';
        const t = total();
        el.querySelector('[data-total]').textContent = App.money(t);
        el.querySelector('[data-deposit]').textContent = App.money(round(t - float));
        const gapEl = el.querySelector('[data-gap]');
        if (state.expected === '') { gapEl.textContent = '—'; gapEl.style.color = ''; return; }
        const gap = round(t - float - Number(state.expected));
        gapEl.textContent = (gap > 0 ? '+' : '') + App.money(gap);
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
      el.querySelector('[data-reset]').addEventListener('click', () => { state.counts = {}; state.expected = ''; state.note = ''; App.refresh(); });
      el.querySelector('[data-save]').addEventListener('click', async () => {
        const t = total();
        await App.db.upsert('cashCounts', {
          total: t, float, counts: { ...state.counts }, by: App.me(), note: state.note,
          expected: state.expected === '' ? null : Number(state.expected),
          gap: state.expected === '' ? null : round(t - float - Number(state.expected)),
        });
        state.counts = {}; state.expected = ''; state.note = '';
        App.toast('Comptage enregistré', 'ok');
        App.refresh();
      });
    },
    async selftest(el) {
      const i = el.querySelector('[data-d="20"]');
      i.value = '3';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      if (!/60/.test(el.querySelector('[data-total]').textContent)) throw new Error('total caisse incorrect');
      state.counts = {};
    },
  });
})();
