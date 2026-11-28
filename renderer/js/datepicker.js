/* Calendrier maison, aux couleurs de l'application, à la place du calendrier de Windows.
   Tous les champs <input type="date"> et <input type="datetime-local"> sont remplacés automatiquement
   par un bouton qui ouvre ce calendrier ; le champ d'origine (caché) garde la valeur, donc le reste
   du code continue de lire `input.value` et d'écouter « input » / « change » comme avant. */
(function () {
  const { esc } = App;
  const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
  const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  let current = null; // calendrier ouvert : { pop, anchor, close, commit }

  // ---------- Fenêtre du calendrier ----------
  // value : 'AAAA-MM-JJ' ou 'AAAA-MM-JJTHH:MM' ; time : avec choix de l'heure ; onPick(valeur) ('' = effacé).
  App.openDatePicker = ({ anchor, value = '', time = false, required = false, onPick, onClose }) => {
    if (current) current.close();
    const [datePart, timePart] = String(value || '').split('T');
    const init = datePart ? new Date(datePart + 'T12:00') : new Date();
    const now = new Date();
    const st = {
      sel: datePart && !isNaN(init) ? datePart : '',
      y: (isNaN(init) ? now : init).getFullYear(),
      m: (isNaN(init) ? now : init).getMonth(),
      h: timePart ? Number(timePart.slice(0, 2)) : Math.min(23, now.getHours() + 1),
      min: timePart ? Number(timePart.slice(3, 5)) : 0,
    };
    const pop = document.createElement('div');
    pop.className = 'dp-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Choisir une date');

    const render = () => {
      const first = new Date(st.y, st.m, 1);
      const start = new Date(st.y, st.m, 1 - ((first.getDay() + 6) % 7)); // lundi de la 1re semaine
      const today = ymd(new Date());
      const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
      pop.innerHTML = `
        <div class="dp-head">
          <button type="button" class="dp-nav" data-nav="-1" title="Mois précédent">${App.icon('chevron-left')}</button>
          <div class="dp-title">${MONTHS[st.m]} <span>${st.y}</span></div>
          <button type="button" class="dp-nav" data-nav="1" title="Mois suivant">${App.icon('chevron-right')}</button>
        </div>
        <div class="dp-grid">
          ${WEEKDAYS.map((w) => `<span class="dp-wd">${w}</span>`).join('')}
          ${days.map((d) => {
            const v = ymd(d);
            const cls = [d.getMonth() !== st.m && 'out', v === today && 'today', v === st.sel && 'on', d.getDay() % 6 === 0 && 'we'].filter(Boolean).join(' ');
            return `<button type="button" class="dp-day ${cls}" data-day="${v}">${d.getDate()}</button>`;
          }).join('')}
        </div>
        ${time ? `
        <div class="dp-time">
          <span class="dp-time-label">${App.icon('clock')} Heure</span>
          <div class="stepper dp-step">
            <button type="button" class="step" data-t="h" data-d="-1" title="Heure précédente">${App.icon('minus')}</button>
            <input type="text" inputmode="numeric" maxlength="2" data-ti="h" value="${pad(st.h)}" aria-label="Heure">
            <button type="button" class="step plus" data-t="h" data-d="1" title="Heure suivante">${App.icon('plus')}</button>
          </div>
          <b>:</b>
          <div class="stepper dp-step">
            <button type="button" class="step" data-t="min" data-d="-5" title="5 minutes de moins">${App.icon('minus')}</button>
            <input type="text" inputmode="numeric" maxlength="2" data-ti="min" value="${pad(st.min)}" aria-label="Minutes">
            <button type="button" class="step plus" data-t="min" data-d="5" title="5 minutes de plus">${App.icon('plus')}</button>
          </div>
        </div>` : ''}
        <div class="dp-foot">
          <button type="button" class="dp-link" data-today>${time ? 'Maintenant' : 'Aujourd’hui'}</button>
          ${!required && value ? '<button type="button" class="dp-link" data-clear>Effacer</button>' : ''}
          <span class="spacer"></span>
          ${time ? '<button type="button" class="btn btn-sm" data-cancel>Annuler</button><button type="button" class="btn btn-sm btn-primary" data-ok>Valider</button>' : ''}
        </div>`;
    };

    const commit = (v) => { onPick?.(v); close(); };
    const timeValue = () => `${st.sel}T${pad(st.h)}:${pad(st.min)}`;
    const readTimeInputs = () => {
      pop.querySelectorAll('[data-ti]').forEach((i) => {
        const n = parseInt(i.value, 10);
        if (!isNaN(n)) st[i.dataset.ti] = Math.max(0, Math.min(i.dataset.ti === 'h' ? 23 : 59, n));
      });
    };

    pop.addEventListener('mousedown', (e) => { if (!e.target.closest('input')) e.preventDefault(); }); // garde le focus en place
    pop.addEventListener('click', (e) => {
      const nav = e.target.closest('[data-nav]');
      if (nav) {
        readTimeInputs();
        st.m += Number(nav.dataset.nav);
        if (st.m < 0) { st.m = 11; st.y--; }
        if (st.m > 11) { st.m = 0; st.y++; }
        return render();
      }
      const day = e.target.closest('[data-day]');
      if (day) {
        st.sel = day.dataset.day;
        if (!time) return commit(st.sel);
        readTimeInputs();
        const d = new Date(st.sel + 'T12:00');
        st.y = d.getFullYear(); st.m = d.getMonth();
        return render();
      }
      const step = e.target.closest('[data-t]');
      if (step) {
        readTimeInputs();
        const k = step.dataset.t;
        const max = k === 'h' ? 24 : 60;
        const d = Number(step.dataset.d);
        st[k] = k === 'min' ? (Math.round(st[k] / 5) * 5 + d + max) % max : (st[k] + d + max) % max;
        pop.querySelector(`[data-ti="${k}"]`).value = pad(st[k]);
        return;
      }
      if (e.target.closest('[data-today]')) {
        const n = new Date();
        if (!time) return commit(ymd(n));
        st.sel = ymd(n); st.y = n.getFullYear(); st.m = n.getMonth(); st.h = n.getHours(); st.min = n.getMinutes();
        return render();
      }
      if (e.target.closest('[data-clear]')) return commit('');
      if (e.target.closest('[data-cancel]')) return close();
      if (e.target.closest('[data-ok]')) {
        readTimeInputs();
        if (!st.sel) { App.toast('Choisissez un jour dans le calendrier', 'error'); return; }
        commit(timeValue());
      }
    });
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('[data-ti]')) { e.preventDefault(); pop.querySelector('[data-ok]')?.click(); }
    });

    const place = () => {
      const r = anchor.getBoundingClientRect();
      const w = pop.offsetWidth;
      const h = pop.offsetHeight;
      let top = r.bottom + 6;
      if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
      pop.style.top = `${top}px`;
      pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    };
    const onDown = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
    // Échap ferme le calendrier seulement (pas la fenêtre en dessous).
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
    function close() {
      if (current?.pop !== pop) return;
      current = null;
      pop.remove();
      anchor.classList.remove('open');
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', place);
      onClose?.();
    }

    render();
    document.body.appendChild(pop);
    anchor.classList.add('open');
    place();
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    current = { pop, anchor, close, commit };
    return current;
  };
  // Pour les tests automatiques : choisit directement une valeur dans le calendrier ouvert.
  App.datePickerPick = (v) => current?.commit(v);

  // ---------- Remplacement automatique des champs date ----------
  const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  const fmt = (v, time) => {
    if (!v) return '';
    const d = new Date(time ? v : v + 'T12:00');
    if (isNaN(d)) return v;
    const date = d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    return time ? `${date} · ${App.fmtTime(d)}` : date;
  };

  function enhance(input) {
    if (input.dataset.dp) return;
    const time = input.type === 'datetime-local';
    input.dataset.dp = time ? 'datetime' : 'date';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dp-field';
    if (input.style.cssText) btn.style.cssText = input.style.cssText;
    input.type = 'hidden';
    input.after(btn);
    const show = () => {
      const v = nativeValue.get.call(input);
      btn.innerHTML = `${App.icon('calendar-days')}<span class="${v ? '' : 'ph'}">${esc(v ? fmt(v, time) : time ? 'Choisir une date et une heure' : 'Choisir une date')}</span>`;
    };
    // Une valeur posée par le code (input.value = …) met aussi le bouton à jour.
    Object.defineProperty(input, 'value', {
      configurable: true,
      get() { return nativeValue.get.call(this); },
      set(v) { nativeValue.set.call(this, v); show(); },
    });
    show();
    btn.addEventListener('click', () => {
      if (current?.anchor === btn) return current.close();
      App.openDatePicker({
        anchor: btn, time, value: input.value, required: input.required,
        onPick(v) {
          input.value = v;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        },
      });
    });
  }

  const SEL = 'input[type=date], input[type=datetime-local]';
  const scan = (root) => {
    if (root.nodeType !== 1) return;
    if (root.matches(SEL)) enhance(root);
    root.querySelectorAll(SEL).forEach(enhance);
  };
  new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach(scan))).observe(document.documentElement, { childList: true, subtree: true });
  scan(document.body);
})();
