/* Choix de l'heure maison, aux couleurs de l'application, à la place du petit champ de Windows.
   Tous les champs <input type="time"> sont remplacés automatiquement par un bouton qui ouvre une fenêtre :
   deux colonnes à faire défiler (heures, minutes), comme sur un téléphone, et des raccourcis (« 15 min », « 1 h »…).
   Chaque choix est appliqué tout de suite ; cliquer sur les minutes ferme la fenêtre, Échap revient à l'heure de départ.
   Le champ d'origine (caché) garde la valeur « HH:MM » : le reste du code lit `input.value` comme avant. */
(function () {
  const { esc } = App;
  const pad = (n) => String(n).padStart(2, '0');
  const QUICK = [[15, '15 min'], [30, '30 min'], [60, '1 h'], [120, '2 h']];
  let current = null; // fenêtre ouverte : { pop, anchor, close }

  // value : 'HH:MM' ; onPick('HH:MM').
  App.openTimePicker = ({ anchor, value = '', onPick, onClose }) => {
    if (current) current.close();
    const now = new Date();
    const [h0, m0] = String(value || '').split(':').map(Number);
    const st = {
      h: Number.isFinite(h0) ? h0 : Math.min(23, now.getHours() + 1),
      m: Number.isFinite(m0) ? m0 : 0,
    };
    const pop = document.createElement('div');
    pop.className = 'dp-pop tp-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Choisir une heure');
    // Minutes de 5 en 5 ; une minute différente déjà choisie (ex. 14 h 07) garde sa place dans la liste.
    const LIST = {
      h: Array.from({ length: 24 }, (_, h) => h),
      m: [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), st.m])].sort((a, b) => a - b),
    };
    const colHtml = (k, label) => `<div class="tp-colbox"><div class="tp-label">${label}</div>
      <div class="tp-col" data-col="${k}" role="listbox" aria-label="${label}">${LIST[k].map((v) => `<button type="button" class="tp-cell" role="option" tabindex="-1" data-${k}="${v}">${pad(v)}</button>`).join('')}</div></div>`;
    pop.innerHTML = `<div class="tp-cols">${colHtml('h', 'Heure')}${colHtml('m', 'Minutes')}</div>
      <div class="tp-quick"><span class="tp-label">Dans</span>${QUICK.map(([m, l]) => `<button type="button" class="tp-chip" data-q="${m}">${l}</button>`).join('')}</div>`;

    const col = { h: pop.querySelector('[data-col="h"]'), m: pop.querySelector('[data-col="m"]') };
    let active = 'h'; // colonne commandée par les flèches du clavier
    const apply = () => onPick?.(`${pad(st.h)}:${pad(st.m)}`);
    const paint = (k, smooth) => {
      let on;
      for (const b of col[k].children) {
        const is = Number(b.dataset[k]) === st[k];
        b.classList.toggle('on', is);
        b.setAttribute('aria-selected', is);
        if (is) on = b;
      }
      if (on) col[k].scrollTo({ top: on.offsetTop - (col[k].clientHeight - on.offsetHeight) / 2, behavior: smooth ? 'smooth' : 'instant' });
    };
    const focusCol = (k) => { active = k; for (const c of ['h', 'm']) col[c].classList.toggle('active', c === k); };
    const set = (k, v) => {
      focusCol(k);
      if (st[k] !== v) { st[k] = v; apply(); }
      paint(k, true);
    };
    const step = (k, d) => {
      const l = LIST[k];
      set(k, l[Math.min(l.length - 1, Math.max(0, l.indexOf(st[k]) + d))]);
    };

    pop.addEventListener('mousedown', (e) => e.preventDefault()); // garde le focus en place
    pop.addEventListener('click', (e) => {
      const q = e.target.closest('[data-q]');
      if (q) {
        const t = new Date(Date.now() + Number(q.dataset.q) * 60000);
        st.h = t.getHours(); st.m = t.getMinutes();
        apply();
        return close();
      }
      const h = e.target.closest('[data-h]');
      if (h) { set('h', Number(h.dataset.h)); return focusCol('m'); } // l'heure d'abord, puis les minutes
      const m = e.target.closest('[data-m]');
      if (m) { set('m', Number(m.dataset.m)); close(); }
    });
    for (const k of ['h', 'm']) {
      // Molette : une ligne à la fois. Doigt (écran tactile) : la ligne arrêtée au milieu est choisie.
      let acc = 0;
      col[k].addEventListener('wheel', (e) => {
        e.preventDefault();
        acc += e.deltaY;
        if (Math.abs(acc) < 40) return;
        step(k, Math.sign(acc));
        acc = 0;
      }, { passive: false });
      let touched = false;
      col[k].addEventListener('touchstart', () => { touched = true; }, { passive: true });
      col[k].addEventListener('scrollend', () => {
        if (!touched) return;
        touched = false;
        const mid = col[k].scrollTop + col[k].clientHeight / 2;
        const b = [...col[k].children].reduce((best, x) => (Math.abs(x.offsetTop + x.offsetHeight / 2 - mid) < Math.abs(best.offsetTop + best.offsetHeight / 2 - mid) ? x : best));
        set(k, Number(b.dataset[k]));
      });
    }

    const place = () => {
      const r = anchor.getBoundingClientRect();
      const w = pop.offsetWidth;
      const hh = pop.offsetHeight;
      let top = r.bottom + 6;
      if (top + hh > window.innerHeight - 8) top = Math.max(8, r.top - hh - 6);
      pop.style.top = `${top}px`;
      pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    };
    const onDown = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
    // Flèches : haut / bas changent la valeur, gauche / droite la colonne. Entrée ferme ;
    // Échap remet l'heure de départ et ferme seulement ce choix (pas la fenêtre en dessous).
    const onKey = (e) => {
      const act = {
        Escape: () => { onPick?.(value); close(); },
        Enter: close,
        ArrowUp: () => step(active, -1),
        ArrowDown: () => step(active, 1),
        ArrowLeft: () => focusCol('h'),
        ArrowRight: () => focusCol('m'),
      }[e.key];
      if (e.key === 'Tab') return close();
      if (!act) return;
      e.stopPropagation();
      e.preventDefault();
      act();
    };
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

    document.body.appendChild(pop);
    paint('h');
    paint('m');
    focusCol('h');
    anchor.classList.add('open');
    place();
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place);
    current = { pop, anchor, close };
    return current;
  };

  // ---------- Remplacement automatique des champs heure ----------
  const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  function enhance(input) {
    if (input.dataset.tp) return;
    input.dataset.tp = '1';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dp-field tp-field';
    input.type = 'hidden';
    input.after(btn);
    const show = () => {
      const v = nativeValue.get.call(input);
      btn.innerHTML = `${App.icon('clock')}<span class="${v ? '' : 'ph'}">${esc(v ? v.replace(':', ' h ') : 'Choisir une heure')}</span>`;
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
      App.openTimePicker({
        anchor: btn, value: input.value,
        onPick(v) {
          input.value = v;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
        },
      });
    });
  }

  const SEL = 'input[type=time]';
  const scan = (root) => {
    if (root.nodeType !== 1) return;
    if (root.matches(SEL)) enhance(root);
    root.querySelectorAll(SEL).forEach(enhance);
  };
  new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach(scan))).observe(document.documentElement, { childList: true, subtree: true });
  scan(document.body);
})();
