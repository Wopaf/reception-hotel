/* Barre d'outils en bas du menu (pictogrammes seuls) et fenêtres flottantes déplaçables :
   calculatrice et calendrier. Les fenêtres restent au-dessus de l'application sans la bloquer,
   se déplacent en tirant leur barre de titre, s'agrandissent par les bords et se rouvrent à la même place,
   à la même taille, pour chaque membre de l'équipe. */
(function () {
  const { esc } = App;

  // ---------- Fenêtres flottantes ----------
  // Déplaçables (barre de titre) et redimensionnables (bords et coins), comme une fenêtre Windows.
  // Position et taille enregistrées pour chaque membre de l'équipe (nom choisi dans « À la réception »).
  const wins = new Map(); // id → élément
  let z = 300;
  let active = null; // fenêtre au premier plan (reçoit le clavier)

  const profile = () => App.me() || '_';
  const loadGeom = (id) => App.settings?.toolWins?.[profile()]?.[id] || null;
  const saveGeom = (id, w) => {
    const all = { ...(App.settings.toolWins || {}) };
    const mine = { ...(all[profile()] || {}) };
    mine[id] = { left: w.offsetLeft, top: w.offsetTop, width: w.offsetWidth, ...(w.dataset.sized ? { height: w.offsetHeight } : {}) };
    all[profile()] = mine;
    App.saveSettings({ toolWins: all }).catch(() => {});
  };

  const front = (w) => { w.style.zIndex = String(++z); active = w; };
  const clamp = (w, left, top) => {
    // La fenêtre reste entièrement visible (sauf si elle est plus grande que l'écran).
    const r = w.getBoundingClientRect();
    w.style.left = `${Math.round(Math.max(0, Math.min(left, window.innerWidth - r.width)))}px`;
    w.style.top = `${Math.round(Math.max(0, Math.min(top, window.innerHeight - r.height)))}px`;
  };
  const closeWin = (id) => {
    const w = wins.get(id);
    if (!w) return;
    if (w.flushNotes) w.flushNotes();
    saveGeom(id, w);
    w.remove();
    wins.delete(id);
    if (active === w) active = null;
    App.renderToolbar();
  };
  App.isToolOpen = (id) => wins.has(id);
  App.closeAllTools = () => [...wins.keys()].forEach(closeWin);

  // Ouvre (ou referme, si déjà ouverte) une fenêtre flottante.
  // width : taille normale ; minWidth / maxWidth : limites. Les proportions (largeur / hauteur) restent celles
  // de la taille normale : la fenêtre s'agrandit sans se déformer.
  App.floatWin = ({ id, title, icon, width = 300, minWidth = 220, maxWidth = 520, html, onOpen }) => {
    if (wins.has(id)) { closeWin(id); return null; }
    const geom = loadGeom(id);
    const w = document.createElement('div');
    w.className = 'fwin';
    w.dataset.fwin = id;
    w.style.width = `${width}px`;
    w.innerHTML = `
      <div class="fwin-head" data-drag>${App.icon(icon)}<b>${esc(title)}</b>
        <button type="button" class="icon-btn" data-fclose title="Fermer">${App.icon('x')}</button></div>
      <div class="fwin-body"></div>
      ${['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((d) => `<div class="fwin-rz rz-${d}" data-rz="${d}"></div>`).join('')}`;
    w.querySelector('.fwin-body').innerHTML = html;
    document.body.appendChild(w);
    wins.set(id, w);
    if (onOpen) onOpen(w.querySelector('.fwin-body'), w);
    // Proportions fixes, mesurées à la taille normale ; puis la taille enregistrée (dans les limites).
    const ratio = width / w.offsetHeight;
    const fit = (wd) => {
      const maxByScreen = Math.min(window.innerWidth, window.innerHeight * ratio);
      return Math.round(Math.max(minWidth, Math.min(wd, maxWidth, maxByScreen)));
    };
    const size = (wd) => { w.style.width = `${wd}px`; w.style.height = `${Math.round(wd / ratio)}px`; };
    size(fit(geom?.width || width));
    w.dataset.sized = '1';
    // Dernière place connue, sinon en bas à gauche, à côté du menu (une fois le contenu dessiné, pour connaître sa hauteur).
    const offset = [...wins.keys()].indexOf(id) * 28;
    clamp(w, geom ? geom.left : 84 + offset, geom ? geom.top : window.innerHeight - w.offsetHeight - 24 - offset);
    front(w);

    // Déplacement en tirant la barre de titre (aucun changement d'apparence pendant le déplacement).
    w.querySelector('[data-drag]').addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      const head = e.currentTarget;
      try { head.setPointerCapture(e.pointerId); } catch (_) { /* pointeur simulé */ }
      const dx = e.clientX - w.offsetLeft;
      const dy = e.clientY - w.offsetTop;
      const move = (ev) => clamp(w, ev.clientX - dx, ev.clientY - dy);
      const up = () => {
        head.removeEventListener('pointermove', move);
        head.removeEventListener('pointerup', up);
        saveGeom(id, w);
      };
      head.addEventListener('pointermove', move);
      head.addEventListener('pointerup', up);
    });

    // Redimensionnement par les bords et les coins.
    w.querySelectorAll('[data-rz]').forEach((h) => h.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try { h.setPointerCapture(e.pointerId); } catch (_) { /* pointeur simulé */ }
      const d = h.dataset.rz;
      const r0 = { left: w.offsetLeft, top: w.offsetTop, width: w.offsetWidth, height: w.offsetHeight, x: e.clientX, y: e.clientY };
      const move = (ev) => {
        const dx = ev.clientX - r0.x;
        const dy = ev.clientY - r0.y;
        // Nouvelle largeur d'après le bord tiré ; en coin, le mouvement le plus grand l'emporte. La hauteur suit les proportions.
        const byX = d.includes('e') ? r0.width + dx : d.includes('w') ? r0.width - dx : null;
        const byY = d.includes('s') ? (r0.height + dy) * ratio : d.includes('n') ? (r0.height - dy) * ratio : null;
        const cand = byX === null ? byY : byY === null ? byX : (Math.abs(byX - r0.width) > Math.abs(byY - r0.width) ? byX : byY);
        const wd = fit(cand);
        const ht = Math.round(wd / ratio);
        // Le bord opposé à celui qu'on tire reste en place.
        const left = d.includes('w') ? r0.left + r0.width - wd : r0.left;
        const top = d.includes('n') ? r0.top + r0.height - ht : r0.top;
        size(wd);
        clamp(w, left, top);
      };
      const up = () => {
        h.removeEventListener('pointermove', move);
        h.removeEventListener('pointerup', up);
        saveGeom(id, w);
      };
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up);
    }));

    w.addEventListener('pointerdown', () => front(w), true);
    w.querySelector('[data-fclose]').addEventListener('click', () => closeWin(id));
    App.renderToolbar();
    return w;
  };
  // Fenêtre de l'application redimensionnée : les outils restent visibles.
  window.addEventListener('resize', () => wins.forEach((w) => clamp(w, w.offsetLeft, w.offsetTop)));

  // ---------- Calculatrice ----------
  function openCalculator() {
    const KEYS = [
      ['C', 'clear', 'fn'], ['±', 'sign', 'fn'], ['%', 'pct', 'fn'], ['÷', '/', 'op'],
      ['7', '7'], ['8', '8'], ['9', '9'], ['×', '*', 'op'],
      ['4', '4'], ['5', '5'], ['6', '6'], ['−', '-', 'op'],
      ['1', '1'], ['2', '2'], ['3', '3'], ['+', '+', 'op'],
      ['⌫', 'back', 'fn'], ['0', '0'], [',', '.'], ['=', '=', 'eq'],
    ];
    const SYM = { '+': '+', '-': '−', '*': '×', '/': '÷' };
    const st = { display: '0', acc: null, op: null, fresh: true, expr: '' };
    const fmt = (v) => {
      if (v === 'Erreur') return v;
      const [i, d] = String(v).split('.');
      const int = i.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
      return `${i.startsWith('-') ? '−' : ''}${int}${d !== undefined ? ',' + d : ''}`;
    };
    const num = () => parseFloat(st.display) || 0;
    const clean = (r) => (Number.isFinite(r) ? String(parseFloat(r.toPrecision(12))) : 'Erreur');
    const compute = (a, op, b) => clean(op === '+' ? a + b : op === '-' ? a - b : op === '*' ? a * b : b === 0 ? NaN : a / b);
    const press = (k, body) => {
      if (st.display === 'Erreur' && k !== 'clear') { Object.assign(st, { display: '0', acc: null, op: null, fresh: true, expr: '' }); }
      if (/^[0-9]$/.test(k) || k === '.') {
        if (st.fresh) { st.display = k === '.' ? '0.' : k; st.fresh = false; } else if (st.display.replace(/[-.]/g, '').length < 15 && !(k === '.' && st.display.includes('.'))) {
          st.display = st.display === '0' && k !== '.' ? k : st.display + k;
        }
      } else if (['+', '-', '*', '/'].includes(k)) {
        if (st.op && !st.fresh) st.display = compute(st.acc, st.op, num());
        st.acc = num(); st.op = k; st.fresh = true;
        st.expr = `${fmt(st.display)} ${SYM[k]}`;
      } else if (k === '=') {
        if (!st.op) return draw(body);
        const b = num();
        st.expr = `${fmt(clean(st.acc))} ${SYM[st.op]} ${fmt(clean(b))} =`;
        st.display = compute(st.acc, st.op, b);
        st.op = null; st.acc = null; st.fresh = true;
      } else if (k === 'pct') {
        st.display = clean(st.op ? (st.acc * num()) / 100 : num() / 100);
        st.fresh = false;
      } else if (k === 'sign') {
        st.display = st.display.startsWith('-') ? st.display.slice(1) : st.display === '0' ? '0' : '-' + st.display;
      } else if (k === 'back') {
        if (st.fresh) return;
        st.display = st.display.length > 1 && st.display !== '-0' ? st.display.slice(0, -1).replace(/^-$/, '0') : '0';
      } else if (k === 'clear') {
        Object.assign(st, { display: '0', acc: null, op: null, fresh: true, expr: '' });
      }
      draw(body);
    };
    const draw = (body) => {
      body.querySelector('[data-calc-expr]').textContent = st.expr;
      const d = body.querySelector('[data-calc-out]');
      d.textContent = fmt(st.display);
      d.classList.toggle('long', d.textContent.length > 11);
      body.querySelectorAll('[data-k]').forEach((b) => b.classList.toggle('on', st.fresh && b.dataset.k === st.op));
    };
    App.floatWin({
      id: 'calc', title: 'Calculatrice', icon: 'calculator', width: 264, minWidth: 230, maxWidth: 420,
      html: `
        <div class="calc">
          <button type="button" class="calc-screen" data-calc-copy title="Cliquer pour copier le résultat">
            <span class="calc-copy">${App.icon('copy')}</span>
            <span class="calc-expr" data-calc-expr></span><span class="calc-out" data-calc-out>0</span>
          </button>
          <div class="calc-keys">${KEYS.map(([l, k, t]) => `<button type="button" class="calc-key ${t || 'num'}" data-k="${k}">${l}</button>`).join('')}</div>
        </div>`,
      onOpen(body, w) {
        draw(body);
        body.addEventListener('click', (e) => {
          const b = e.target.closest('[data-k]');
          if (b) return press(b.dataset.k, body);
          if (e.target.closest('[data-calc-copy]')) App.copy(st.display.replace('.', ','), 'Résultat copié');
        });
        // Clavier : chiffres, + − × ÷, Entrée, Retour arrière, Échap.
        w.calcKey = (e) => {
          const map = { Enter: '=', '=': '=', Backspace: 'back', Escape: 'clear', Delete: 'clear', ',': '.', '.': '.', '%': 'pct', x: '*', X: '*' };
          const k = map[e.key] || (/^[0-9+\-*/]$/.test(e.key) ? e.key : null);
          if (!k) return false;
          press(k, body);
          // Retour visuel au clavier : la touche s'enfonce brièvement.
          const key = body.querySelector(`[data-k="${k === '.' ? '.' : k}"]`);
          if (key) { key.classList.add('hit'); setTimeout(() => key.classList.remove('hit'), 120); }
          return true;
        };
      },
    });
  }
  // Le clavier va à la calculatrice quand c'est la fenêtre au premier plan (et qu'on n'écrit pas ailleurs).
  document.addEventListener('keydown', (e) => {
    if (!active || !active.calcKey || !active.isConnected || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (document.querySelector('.modal-backdrop')) return;
    if (active.calcKey(e)) e.preventDefault();
  });

  // ---------- Calendrier ----------
  function openCalendar() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const st = { y: today.getFullYear(), m: today.getMonth(), start: null, end: null };
    const DAY = 86400000;
    const weekNo = (d) => {
      const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
      const day = t.getUTCDay() || 7;
      t.setUTCDate(t.getUTCDate() + 4 - day);
      return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
    };
    const long = (d) => d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const short = (d) => d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
    const days = (a, b) => Math.round((b - a) / DAY);
    const info = () => {
      if (st.start && st.end) {
        const n = days(st.start, st.end);
        return `<b>Du ${esc(short(st.start))} au ${esc(short(st.end))}</b><span>${n} nuit${n > 1 ? 's' : ''} · ${n + 1} jours</span>`;
      }
      const d = st.start || today;
      const diff = days(today, d);
      const rel = diff === 0 ? 'Aujourd’hui' : diff === 1 ? 'Demain' : diff === -1 ? 'Hier' : diff > 0 ? `Dans ${diff} jours` : `Il y a ${-diff} jours`;
      const s = long(d);
      return `<b>${esc(s.charAt(0).toUpperCase() + s.slice(1))}</b><span>${rel} · semaine ${weekNo(d)}${st.start ? ' · cliquez une 2ᵉ date pour compter les nuits' : ''}</span>`;
    };
    const draw = (body) => {
      const first = new Date(st.y, st.m, 1);
      const shift = (first.getDay() + 6) % 7; // lundi en premier
      const startGrid = new Date(st.y, st.m, 1 - shift);
      const title = first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
      let html = '<div class="cal-wk cal-h"></div>' + ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => `<div class="cal-h">${d}</div>`).join('');
      for (let r = 0; r < 6; r++) {
        const rowStart = new Date(startGrid); rowStart.setDate(startGrid.getDate() + r * 7);
        if (r > 3 && rowStart.getMonth() !== st.m) break;
        html += `<div class="cal-wk" title="Semaine ${weekNo(rowStart)}">${weekNo(rowStart)}</div>`;
        for (let c = 0; c < 7; c++) {
          const d = new Date(rowStart); d.setDate(rowStart.getDate() + c);
          const t = d.getTime();
          const inRange = st.start && st.end && t > st.start.getTime() && t < st.end.getTime();
          const cls = [
            d.getMonth() !== st.m ? 'out' : '', t === today.getTime() ? 'today' : '', c >= 5 ? 'we' : '',
            st.start && t === st.start.getTime() ? 'sel start' : '', st.end && t === st.end.getTime() ? 'sel end' : '', inRange ? 'range' : '',
          ].join(' ');
          html += `<button type="button" class="cal-d ${cls}" data-d="${t}">${d.getDate()}</button>`;
        }
      }
      body.querySelector('[data-cal-title]').textContent = title.charAt(0).toUpperCase() + title.slice(1);
      body.querySelector('[data-cal-grid]').innerHTML = html;
      body.querySelector('[data-cal-info]').innerHTML = info();
      body.querySelector('[data-cal-clear]').hidden = !st.start;
    };
    App.floatWin({
      id: 'cal', title: 'Calendrier', icon: 'calendar-days', width: 320, minWidth: 290, maxWidth: 560,
      html: `
        <div class="cal">
          <div class="cal-nav">
            <button type="button" class="icon-btn" data-cal-move="-1" title="Mois précédent">${App.icon('chevron-left')}</button>
            <b data-cal-title></b>
            <button type="button" class="icon-btn" data-cal-move="1" title="Mois suivant">${App.icon('chevron-right')}</button>
            <button type="button" class="btn btn-sm" data-cal-today>Aujourd’hui</button>
          </div>
          <div class="cal-grid" data-cal-grid></div>
          <div class="cal-info"><div class="cal-info-txt" data-cal-info></div><button type="button" class="btn btn-sm" data-cal-clear hidden>Effacer</button></div>
        </div>`,
      onOpen(body) {
        draw(body);
        body.addEventListener('click', (e) => {
          const mv = e.target.closest('[data-cal-move]');
          if (mv) { const d = new Date(st.y, st.m + Number(mv.dataset.calMove), 1); st.y = d.getFullYear(); st.m = d.getMonth(); return draw(body); }
          if (e.target.closest('[data-cal-today]')) { st.y = today.getFullYear(); st.m = today.getMonth(); return draw(body); }
          if (e.target.closest('[data-cal-clear]')) { st.start = null; st.end = null; return draw(body); }
          const b = e.target.closest('[data-d]');
          if (!b) return;
          const d = new Date(Number(b.dataset.d));
          // 1er clic : arrivée ; 2e clic : départ (le nombre de nuits s'affiche) ; clic suivant : nouvelle arrivée.
          if (!st.start || st.end || d <= st.start) { st.start = d; st.end = null; } else st.end = d;
          if (d.getMonth() !== st.m) { st.y = d.getFullYear(); st.m = d.getMonth(); }
          draw(body);
        });
      },
    });
  }

  // ---------- Notes ----------
  // Plusieurs notes renommables, enregistrées pour chaque membre de l'équipe (réglage toolNotes[profil]).
  const loadNotes = () => (App.settings?.toolNotes?.[profile()] || []).map((n) => ({ ...n }));
  const saveNotes = (list) => {
    const all = { ...(App.settings.toolNotes || {}) };
    all[profile()] = list;
    return App.saveSettings({ toolNotes: all }).catch(() => {});
  };
  const newNoteId = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  function openNotes() {
    let notes = loadNotes();
    let editor = null; // éditeur mis en forme (gras, italique, police, taille…), comme pour les mails
    if (!notes.length) notes = [{ id: newNoteId(), title: 'Note 1', text: '' }];
    let cur = notes[0].id;
    let timer = null;
    const persist = () => { clearTimeout(timer); timer = setTimeout(() => saveNotes(notes), 400); };
    const flush = () => { clearTimeout(timer); return saveNotes(notes); };
    const note = () => notes.find((n) => n.id === cur) || notes[0];
    const drawTabs = (body) => {
      body.querySelector('[data-note-tabs]').innerHTML = notes.map((n) => `
        <button type="button" class="note-tab ${n.id === cur ? 'on' : ''}" data-note="${esc(n.id)}" title="${esc(n.title)} — double-clic pour renommer">${App.icon(n.id === cur ? 'folder-open' : 'folder')}<span>${esc(n.title || 'Sans titre')}</span></button>`).join('')
        + `<button type="button" class="note-tab note-add" data-note-add title="Nouvelle note">${App.icon('plus')}</button>`;
    };
    const draw = (body) => {
      drawTabs(body);
      const n = note();
      body.querySelector('[data-note-title]').value = n.title;
      if (n.html) editor.setHtml(n.html); else editor.set(n.text || '');
      const ed = body.querySelector('[data-note-text]');
      if (!ed.textContent.trim() && !ed.querySelector('li, img')) ed.innerHTML = ''; // note vide : le texte d'aide s'affiche
      body.querySelector('[data-note-del]').hidden = notes.length < 2 && !n.text;
    };
    const w = App.floatWin({
      id: 'notes', title: 'Notes', icon: 'sticky-note', width: 720, minWidth: 620, maxWidth: 1100,
      html: `
        <div class="notes">
          <div class="note-tabs" data-note-tabs></div>
          <div class="note-head">
            <input type="text" class="note-title" data-note-title maxlength="60" placeholder="Nom de la note" title="Renommer la note">
            <button type="button" class="icon-btn" data-note-del title="Supprimer cette note">${App.icon('trash-2')}</button>
          </div>
          <div class="note-rte">${App.editorToolbarHtml()}<div class="note-text" data-note-text data-placeholder="Écrivez ici… (enregistré automatiquement)"></div></div>
          <div class="note-foot small muted">${App.icon('user')} Notes de ${esc(App.me() || 'ce poste')}</div>
        </div>`,
      onOpen(body) {
        editor = App.mountEditor(body.querySelector('[data-note-text]'), '', body.querySelector('[data-rte-bar]'), { vars: false });
        draw(body);
        body.addEventListener('click', async (e) => {
          const t = e.target.closest('[data-note]');
          if (t) { cur = t.dataset.note; draw(body); return; }
          if (e.target.closest('[data-note-add]')) {
            const n = { id: newNoteId(), title: `Note ${notes.length + 1}`, text: '', html: '' };
            notes.push(n); cur = n.id; flush(); draw(body);
            const ti = body.querySelector('[data-note-title]'); ti.focus(); ti.select();
            return;
          }
          if (e.target.closest('[data-note-del]')) {
            const n = note();
            if (n.text && !(await App.confirm(`Supprimer la note « ${n.title || 'Sans titre'} » ?`, 'Supprimer'))) return;
            notes = notes.filter((x) => x.id !== n.id);
            if (!notes.length) notes = [{ id: newNoteId(), title: 'Note 1', text: '' }];
            cur = notes[0].id; flush(); draw(body);
          }
        });
        // Double-clic sur un onglet : renommer.
        body.addEventListener('dblclick', (e) => {
          if (!e.target.closest('[data-note]')) return;
          const ti = body.querySelector('[data-note-title]'); ti.focus(); ti.select();
        });
        body.querySelector('[data-note-title]').addEventListener('input', (e) => { note().title = e.target.value; drawTabs(body); persist(); });
        body.querySelector('[data-note-title]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); body.querySelector('[data-note-text]').focus(); } });
        body.querySelector('[data-note-text]').addEventListener('input', () => {
          // Texte simple (recherche, confidentialité) et version mise en forme (affichage).
          note().text = editor.get(); note().html = editor.html(); note().at = new Date().toISOString();
          body.querySelector('[data-note-del]').hidden = false; persist();
        });
      },
    });
    if (w) w.flushNotes = flush;
  }

  // ---------- Les indispensables : raccourcis clavier Windows ----------
  const KEYS_DOC = [
    ['Les indispensables', 'star', [
      ['Ctrl+C', 'Copier'], ['Ctrl+V', 'Coller'], ['Ctrl+X', 'Couper'], ['Ctrl+Z', 'Annuler la dernière action'], ['Ctrl+Y', 'Rétablir'],
      ['Ctrl+A', 'Tout sélectionner'], ['Ctrl+S', 'Enregistrer'], ['Ctrl+F', 'Rechercher dans la page ou le document'], ['Ctrl+P', 'Imprimer'],
      ['Win+V', 'Historique du presse-papiers (retrouver un texte copié avant)'], ['Win+Maj+S', 'Capture d’écran d’une zone'],
    ]],
    ['Fenêtres', 'app-window', [
      ['Alt+Tab', 'Passer d’une fenêtre à l’autre'], ['Win+D', 'Afficher le bureau (et revenir)'], ['Win+L', 'Verrouiller le poste'],
      ['Win+←', 'Coller la fenêtre à gauche de l’écran'], ['Win+→', 'Coller la fenêtre à droite de l’écran'], ['Win+↑', 'Agrandir la fenêtre'],
      ['Win+↓', 'Réduire la fenêtre'], ['Alt+F4', 'Fermer la fenêtre'], ['Win+Tab', 'Voir toutes les fenêtres ouvertes'], ['F11', 'Plein écran'],
    ]],
    ['Système et dépannage', 'wrench', [
      ['Ctrl+Maj+Échap', 'Gestionnaire des tâches (fermer un programme bloqué)'], ['Win+I', 'Paramètres de Windows'], ['Win+R', 'Exécuter une commande'],
      ['Win+X', 'Menu des outils système'], ['Win+P', 'Choisir l’affichage sur un 2ᵉ écran / projecteur'], ['Win+Ctrl+Maj+B', 'Relancer l’affichage si l’écran se fige'],
      ['Ctrl+Alt+Suppr', 'Verrouiller, changer d’utilisateur, gestionnaire des tâches'],
    ]],
  ];
  const kbd = (combo) => combo.split(/\+(?!$)/).map((k) => `<kbd>${esc(k)}</kbd>`).join('<i>+</i>');
  function openKeys() {
    const st = { q: '', cat: 'Les indispensables' }; // filtre « Les indispensables » actif par défaut
    const norm = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const draw = (body) => {
      const q = norm(st.q.trim());
      const groups = KEYS_DOC.filter(([name]) => !st.cat || st.cat === name || q)
        .map(([name, ic, rows]) => [name, ic, rows.filter(([k, d]) => !q || norm(`${k} ${d}`).includes(q))])
        .filter(([, , rows]) => rows.length);
      body.querySelector('[data-keys-cats]').innerHTML = [['', 'Tout'], ...KEYS_DOC.map(([n]) => [n, n])].map(([id, l]) =>
        `<button type="button" class="keys-cat ${st.cat === id && !q ? 'on' : ''}" data-keys-cat="${esc(id)}">${esc(l)}</button>`).join('');
      body.querySelector('[data-keys-list]').innerHTML = groups.map(([name, ic, rows]) => `
        <div class="keys-group"><h4>${App.icon(ic)} ${esc(name)}</h4>
          ${rows.map(([k, d]) => `<div class="keys-row"><span class="keys-combo">${kbd(k)}</span><span class="keys-desc">${esc(d)}</span></div>`).join('')}
        </div>`).join('') || `<div class="keys-none">${App.icon('search')} Aucun raccourci trouvé.</div>`;
    };
    App.floatWin({
      id: 'keys', title: 'Les indispensables', icon: 'keyboard', width: 400, minWidth: 330, maxWidth: 720,
      html: `
        <div class="keys">
          <label class="keys-search">${App.icon('search')}<input type="search" data-keys-q placeholder="Rechercher : copier, capture, onglet…"></label>
          <div class="keys-cats" data-keys-cats></div>
          <div class="keys-list" data-keys-list></div>
        </div>`,
      onOpen(body) {
        draw(body);
        body.querySelector('[data-keys-q]').addEventListener('input', (e) => { st.q = e.target.value; draw(body); });
        body.addEventListener('click', (e) => {
          const c = e.target.closest('[data-keys-cat]');
          if (!c) return;
          st.cat = c.dataset.keysCat; st.q = ''; body.querySelector('[data-keys-q]').value = '';
          draw(body); body.querySelector('[data-keys-list]').scrollTop = 0;
        });
      },
    });
  }

  // ---------- Barre d'outils (bas du menu) ----------
  const TOOLS = [
    { id: 'calc', icon: 'calculator', label: 'Calculatrice', open: openCalculator },
    { id: 'cal', icon: 'calendar-days', label: 'Calendrier', open: openCalendar },
    { id: 'notes', icon: 'sticky-note', label: 'Notes', open: openNotes },
    { id: 'keys', icon: 'keyboard', label: 'Les indispensables : raccourcis clavier Windows', open: openKeys },
  ];
  App.renderToolbar = () => {
    const bar = App.$('#tool-bar');
    if (!bar) return;
    bar.innerHTML = TOOLS.map((t) => `<button type="button" class="tool-btn ${wins.has(t.id) ? 'on' : ''}" data-tool="${t.id}" title="${esc(t.label)}" aria-label="${esc(t.label)}">${App.icon(t.icon)}</button>`).join('');
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#tool-bar [data-tool]');
    if (!b) return;
    TOOLS.find((t) => t.id === b.dataset.tool)?.open();
  });

  // Test automatique : la calculatrice calcule, le calendrier compte les nuits, les fenêtres se déplacent.
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['notes et indispensables', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const backup = App.settings.toolNotes;
    App.$('#tool-bar [data-tool="notes"]').click();
    await wait(150);
    let w = App.$('.fwin[data-fwin="notes"]');
    if (!w) throw new Error('la fenêtre Notes ne s’ouvre pas');
    const type = (sel, v) => {
      const n = w.querySelector(sel);
      if (n.isContentEditable) n.innerHTML = `<div>${v}</div>`; else n.value = v;
      n.dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (w.offsetWidth <= w.offsetHeight) throw new Error('la fenêtre Notes n’est pas en format paysage');
    if (!w.querySelector('[data-rte-bar] [data-cmd="bold"]') || !w.querySelector('[data-rte-size]')) throw new Error('la barre de mise en forme manque dans les notes');
    type('[data-note-text]', 'Appeler le plombier');
    type('[data-note-title]', 'À faire');
    w.querySelector('[data-note-add]').click();
    await wait(100);
    type('[data-note-text]', 'Seconde note');
    if (w.querySelectorAll('[data-note]').length !== 2) throw new Error('impossible d’avoir plusieurs notes');
    if (!/À faire/.test(w.querySelector('[data-note-tabs]').textContent)) throw new Error('la note n’est pas renommée');
    await wait(400);
    // La confirmation de suppression passe devant la fenêtre Notes.
    w.querySelector('[data-note-del]').click();
    await wait(200);
    const cm = App.$('.modal');
    if (!cm) throw new Error('pas de confirmation avant de supprimer une note remplie');
    const r = cm.getBoundingClientRect();
    if (!cm.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 20))) throw new Error('la confirmation de suppression est derrière la note');
    cm.querySelector('[data-cancel], .btn:not([type=submit])').click();
    await wait(200);
    if (w.querySelectorAll('[data-note]').length !== 2) throw new Error('annuler la suppression a quand même supprimé la note');
    console.log('SHOT notes');
    await wait(300);
    App.$('#tool-bar [data-tool="notes"]').click(); // fermer = enregistrer
    await wait(300);
    const mine = App.settings.toolNotes?.[App.me() || '_'] || [];
    if (mine.length !== 2 || mine[0].title !== 'À faire' || mine[0].text !== 'Appeler le plombier') throw new Error('les notes ne sont pas enregistrées sur le profil : ' + JSON.stringify(mine));
    App.$('#tool-bar [data-tool="notes"]').click();
    await wait(150);
    w = App.$('.fwin[data-fwin="notes"]');
    if (w.querySelector('[data-note-text]').textContent !== 'Appeler le plombier') throw new Error('les notes ne reviennent pas à la réouverture');
    App.$('#tool-bar [data-tool="notes"]').click();
    await App.saveSettings({ toolNotes: backup || {} });
    // Les indispensables : recherche
    App.$('#tool-bar [data-tool="keys"]').click();
    await wait(150);
    const k = App.$('.fwin[data-fwin="keys"]');
    if (!k || !k.querySelector('.keys-cat.on[data-keys-cat="Les indispensables"]') || k.querySelectorAll('.keys-group').length !== 1) throw new Error('le filtre « Les indispensables » n’est pas actif par défaut');
    const q = k.querySelector('[data-keys-q]');
    q.value = 'capture'; q.dispatchEvent(new Event('input'));
    if (!/Win/.test(k.querySelector('.keys-list').textContent) || k.querySelectorAll('.keys-row').length > 3) throw new Error('la recherche des raccourcis ne filtre pas');
    q.value = ''; q.dispatchEvent(new Event('input'));
    console.log('SHOT keys');
    await wait(300);
    App.$('#tool-bar [data-tool="keys"]').click();
    // Bouton réglages à côté de « Raccourcis » dans le menu (si des raccourcis existent).
    const set = App.$('[data-sc-settings]');
    if (set) { set.click(); await wait(300); if (App.current !== 'settings' || App.$('#view [data-sec="shortcuts"]').hidden) throw new Error('le bouton ne mène pas aux réglages des raccourcis'); }
  }]);
  App.extraSelftests.push(['outils flottants', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    if (App.$('.nav-item[data-view="tools"]')) throw new Error('la page Outils est encore dans le menu');
    App.$('#tool-bar [data-tool="calc"]').click();
    await wait(150);
    const calc = App.$('.fwin[data-fwin="calc"]');
    if (!calc) throw new Error('la calculatrice ne s’ouvre pas');
    for (const k of ['1', '2', '*', '3', '=']) calc.querySelector(`[data-k="${k}"]`).click();
    if (calc.querySelector('[data-calc-out]').textContent !== '36') throw new Error(`12 × 3 ne donne pas 36 (${calc.querySelector('[data-calc-out]').textContent})`);
    for (const k of ['clear', '1', '/', '4', '=']) calc.querySelector(`[data-k="${k}"]`).click();
    if (calc.querySelector('[data-calc-out]').textContent !== '0,25') throw new Error('1 ÷ 4 ne donne pas 0,25');
    // Déplacement de la fenêtre en tirant sa barre de titre.
    const head = calc.querySelector('[data-drag]');
    const r = head.getBoundingClientRect();
    const before = calc.offsetLeft;
    head.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + 40, clientY: r.top + 10, pointerId: 1 }));
    head.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + 240, clientY: r.top + 10, pointerId: 1 }));
    head.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left + 240, clientY: r.top + 10, pointerId: 1 }));
    if (calc.offsetLeft <= before) throw new Error('la calculatrice ne se déplace pas');
    // Agrandissement par le coin en bas à droite, puis taille retrouvée à la réouverture (profil de l'utilisateur).
    const grip = calc.querySelector('[data-rz="se"]');
    const g = grip.getBoundingClientRect();
    const w0 = calc.offsetWidth;
    const startTop = Math.max(0, calc.offsetTop - 150);
    calc.style.top = `${startTop}px`;
    const g2 = grip.getBoundingClientRect();
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: g2.left + 5, clientY: g2.top + 5, pointerId: 2 }));
    grip.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: g2.left + 85, clientY: g2.top + 65, pointerId: 2 }));
    grip.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: g2.left + 85, clientY: g2.top + 65, pointerId: 2 }));
    void g;
    await wait(300);
    if (calc.offsetWidth < w0 + 60) throw new Error(`la calculatrice ne s’agrandit pas (${w0} → ${calc.offsetWidth})`);
    const saved = (await App.call('settings:get')).toolWins?.[App.me() || '_']?.calc;
    if (!saved || Math.abs(saved.width - calc.offsetWidth) > 1 || !saved.height) throw new Error('la taille de la calculatrice n’est pas enregistrée sur le profil');
    const bigW = calc.offsetWidth;
    App.$('#tool-bar [data-tool="calc"]').click();
    App.$('#tool-bar [data-tool="calc"]').click();
    await wait(150);
    if (Math.abs(App.$('.fwin[data-fwin="calc"]').offsetWidth - bigW) > 1) throw new Error('la calculatrice ne se rouvre pas à la même taille');
    console.log('SHOT tools-resized');
    await wait(300);
    App.$('#tool-bar [data-tool="cal"]').click();
    await wait(150);
    const cal = App.$('.fwin[data-fwin="cal"]');
    if (!cal) throw new Error('le calendrier ne s’ouvre pas');
    const day = (i) => cal.querySelectorAll('.cal-d:not(.out)')[i]; // la grille est redessinée à chaque clic
    day(9).click();
    day(13).click();
    if (!/4 nuits/.test(cal.querySelector('[data-cal-info]').textContent)) throw new Error('le calendrier ne compte pas les nuits : ' + cal.querySelector('[data-cal-info]').textContent);
    await wait(300);
    console.log('SHOT tools-floating');
    await wait(400);
    App.$('#tool-bar [data-tool="calc"]').click();
    App.$('#tool-bar [data-tool="cal"]').click();
    if (App.$('.fwin')) throw new Error('un 2e clic sur l’outil ne referme pas sa fenêtre');
  }]);
})();
