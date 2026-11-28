/* Noyau de l'interface : navigation, utilitaires, modales, formulaires. */
(function () {
  const App = {
    views: {},
    nav: [],
    current: null,
    settings: null,
    categories: [],
    errors: [],
  };
  window.App = App;

  // ---------- Accès aux données ----------
  App.call = (channel, ...args) => window.api.invoke(channel, ...args).catch((err) => {
    throw new Error(String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  });
  App.db = {
    list: (col) => App.call('col:list', col),
    upsert: (col, item) => App.call('col:upsert', col, item),
    remove: (col, id) => App.call('col:remove', col, id),
    replace: (col, items) => App.call('col:replace', col, items),
  };

  App.loadSettings = async () => {
    App.settings = await App.call('settings:get');
    App.categories = await App.db.list('categories');
    App.renderStaffList();
    return App.settings;
  };
  App.saveSettings = async (patch) => {
    await App.call('settings:set', patch);
    Object.assign(App.settings, patch);
    App.renderStaffList();
  };
  App.me = () => App.settings?.currentUser || '';

  // ---------- Pictogrammes (Lucide, voir renderer/js/icons.js) ----------
  App.icon = (name, cls = '') =>
    `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${(window.ICONS || {})[name] || ''}</svg>`;
  // Remplace les <i data-icon="nom"></i> présents dans le HTML statique.
  App.hydrateIcons = (root = document) => {
    App.$$('[data-icon]', root).forEach((el) => { el.outerHTML = App.icon(el.dataset.icon, el.className); });
  };

  // ---------- Utilitaires ----------
  App.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  App.$ = (sel, root = document) => root.querySelector(sel);
  App.$$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  App.norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  App.match = (q, ...values) => !q || values.some((v) => App.norm(v).includes(App.norm(q)));

  const pad = (n) => String(n).padStart(2, '0');
  App.today = () => App.dateValue(new Date());
  App.dateValue = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  App.datetimeValue = (d) => `${App.dateValue(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  App.fmtDate = (v) => {
    if (!v) return '';
    const d = new Date(v.length === 10 ? v + 'T12:00' : v);
    return isNaN(d) ? v : d.toLocaleDateString('fr-FR');
  };
  App.fmtDateTime = (v) => {
    if (!v) return '';
    const d = new Date(v);
    return isNaN(d) ? v : d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  };
  App.fmtTime = (v) => new Date(v).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  App.fmtShort = (v) => {
    const d = new Date(v);
    if (isNaN(d)) return '';
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return App.fmtTime(d);
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Hier ' + App.fmtTime(d);
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
  };
  App.money = (n) => (Number(n) || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
  App.debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  App.copy = async (text, msg = 'Copié dans le presse-papiers') => {
    await navigator.clipboard.writeText(text);
    App.toast(msg, 'ok');
  };

  App.beep = () => {
    if (App.settings && App.settings.sound === false) return;
    try {
      const ctx = new AudioContext();
      [0, 0.25, 0.5].forEach((t, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.frequency.value = i === 2 ? 1046 : 880;
        g.gain.setValueAtTime(0.18, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.22);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + t);
        o.stop(ctx.currentTime + t + 0.23);
      });
    } catch (_) { /* pas de son disponible */ }
  };

  App.toast = (msg, type = '') => {
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    App.$('#toasts').appendChild(el);
    setTimeout(() => el.remove(), type === 'error' ? 6000 : 3000);
  };

  App.statusPill = (st) => {
    const map = { todo: ['st-todo', 'À traiter'], doing: ['st-doing', 'En cours'], done: ['st-done', 'Traité'] };
    const [cls, label] = map[st] || map.todo;
    return `<span class="pill ${cls}">${label}</span>`;
  };
  App.catPill = (catId) => {
    const c = App.categories.find((x) => x.id === catId);
    if (!c) return '<span class="pill"><span class="dot" style="background:#b8c0cc"></span>Non classé</span>';
    return `<span class="pill" style="background:${c.color}1f;color:${c.color}"><span class="dot" style="background:${c.color}"></span>${App.esc(c.name)}</span>`;
  };

  // ---------- Liste des membres de l'équipe (auto-complétion) ----------
  App.renderStaffList = () => {
    let dl = document.getElementById('staff-list');
    if (!dl) { dl = document.createElement('datalist'); dl.id = 'staff-list'; document.body.appendChild(dl); }
    dl.innerHTML = (App.settings?.staff || []).map((s) => `<option value="${App.esc(s)}">`).join('');
  };

  // ---------- Modales ----------
  App.modal = ({ title, html, wide, submitLabel = 'Enregistrer', cancelLabel = 'Annuler', onSubmit, onOpen, danger }) =>
    new Promise((resolve) => {
      const root = App.$('#modal-root');
      const wrap = document.createElement('div');
      wrap.className = 'modal-backdrop';
      wrap.innerHTML = `
        <form class="modal ${wide ? 'wide' : ''}" novalidate>
          <div class="modal-head"><h2>${App.esc(title)}</h2><button type="button" class="icon-btn" data-close>${App.icon('x')}</button></div>
          <div class="modal-body">${html}</div>
          <div class="modal-foot">
            ${cancelLabel ? `<button type="button" class="btn" data-close>${App.esc(cancelLabel)}</button>` : ''}
            ${onSubmit ? `<button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${App.esc(submitLabel)}</button>` : ''}
          </div>
        </form>`;
      root.appendChild(wrap);
      const form = wrap.querySelector('form');
      const body = wrap.querySelector('.modal-body');
      const close = (val) => { wrap.remove(); document.removeEventListener('keydown', onKey); resolve(val); };
      const onKey = (e) => { if (e.key === 'Escape') close(undefined); };
      document.addEventListener('keydown', onKey);
      wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(undefined); });
      App.$$('[data-close]', wrap).forEach((b) => b.addEventListener('click', () => close(undefined)));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!onSubmit) return close(true);
        const missing = App.$$('[required]', form).find((i) => !String(i.value).trim());
        if (missing) { missing.focus(); App.toast('Veuillez remplir les champs obligatoires', 'error'); return; }
        try {
          const r = await onSubmit(body, form);
          if (r !== false) close(r === undefined ? true : r);
        } catch (err) {
          App.toast(err.message || String(err), 'error');
        }
      });
      if (onOpen) onOpen(body, close);
      const first = form.querySelector('input:not([type=hidden]):not([type=checkbox]), textarea, select');
      if (first) setTimeout(() => first.focus(), 30);
    });

  App.confirm = (message, label = 'Supprimer') =>
    App.modal({ title: 'Confirmation', html: `<p>${App.esc(message)}</p>`, submitLabel: label, danger: true, onSubmit: () => true })
      .then((r) => r === true);

  // ---------- Formulaires ----------
  // champ : { name, label, type, options, required, placeholder, full, hint, rows }
  App.fieldHtml = (f, value) => {
    const v = value ?? f.default ?? '';
    const req = f.required ? 'required' : '';
    const ph = f.placeholder ? `placeholder="${App.esc(f.placeholder)}"` : '';
    let input;
    switch (f.type) {
      case 'textarea':
        input = `<textarea name="${f.name}" rows="${f.rows || 4}" ${req} ${ph}>${App.esc(v)}</textarea>`;
        break;
      case 'select': {
        const opts = (typeof f.options === 'function' ? f.options() : f.options).map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
        input = `<select name="${f.name}" ${req}>${opts.map((o) => `<option value="${App.esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${App.esc(o.label)}</option>`).join('')}</select>`;
        break;
      }
      case 'checkbox':
        return `<label class="field check-field ${f.full ? 'full' : ''}"><input type="checkbox" name="${f.name}" ${v ? 'checked' : ''}><span>${App.esc(f.label)}</span></label>`;
      case 'staff':
        input = `<input type="text" name="${f.name}" list="staff-list" value="${App.esc(v)}" ${req} ${ph} autocomplete="off">`;
        break;
      case 'datetime':
        input = `<input type="datetime-local" name="${f.name}" value="${App.esc(v)}" ${req}>`;
        break;
      default:
        input = `<input type="${f.type || 'text'}" name="${f.name}" value="${App.esc(v)}" ${req} ${ph} ${f.step ? `step="${f.step}"` : ''}>`;
    }
    return `<label class="field ${f.full || f.type === 'textarea' ? 'full' : ''}"><span>${App.esc(f.label)}${f.required ? ' *' : ''}</span>${input}${f.hint ? `<span class="hint">${App.esc(f.hint)}</span>` : ''}</label>`;
  };
  App.formHtml = (fields, values = {}) => `<div class="form">${fields.map((f) => App.fieldHtml(f, values[f.name])).join('')}</div>`;
  App.readForm = (root, fields) => {
    const out = {};
    for (const f of fields) {
      const el = root.querySelector(`[name="${f.name}"]`);
      if (!el) continue;
      if (f.type === 'checkbox') out[f.name] = el.checked;
      else if (f.type === 'number') out[f.name] = el.value === '' ? '' : Number(el.value);
      else out[f.name] = el.value.trim();
    }
    return out;
  };
  App.formModal = ({ title, fields, values = {}, onSave, wide, submitLabel }) =>
    App.modal({
      title, wide, submitLabel,
      html: App.formHtml(fields, values),
      onSubmit: async (body) => onSave({ ...values, ...App.readForm(body, fields) }),
    });

  // ---------- Navigation ----------
  App.register = (id, def) => { App.views[id] = def; };

  App.renderNav = () => {
    const nav = App.$('#nav');
    nav.innerHTML = App.nav.map((g) => `
      <div class="nav-group">${App.esc(g.group)}</div>
      ${g.items.map((id) => {
        const v = App.views[id];
        return `<button class="nav-item ${App.current === id ? 'active' : ''}" data-view="${id}"><span class="ico">${App.icon(v.icon)}</span>${App.esc(v.title)}<span class="count" id="count-${id}"></span></button>`;
      }).join('')}`).join('');
    App.$$('.nav-item', nav).forEach((b) => b.addEventListener('click', () => App.go(b.dataset.view)));
  };

  App.go = async (id) => {
    const v = App.views[id];
    if (!v) return;
    if (App.current && App.views[App.current].leave) App.views[App.current].leave();
    App.current = id;
    App.$$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === id));
    App.$('#view-title').textContent = v.title;
    await App.renderInto(id, true);
  };
  // Chaque rendu se fait dans un conteneur neuf : les anciens écouteurs d'événements disparaissent avec lui.
  App.renderInto = async (id, resetScroll) => {
    const host = App.$('#view');
    const top = host.scrollTop;
    const el = document.createElement('div');
    await App.views[id].render(el);
    if (App.current !== id) return;
    host.replaceChildren(el);
    host.scrollTop = resetScroll ? 0 : top;
  };
  App.refresh = async () => {
    if (App.current) await App.renderInto(App.current, false);
  };
  App.refreshIf = (...ids) => { if (ids.includes(App.current)) App.refresh(); };

  // Petit test automatique : affiche chaque écran et signale les erreurs.
  App.selftest = async () => {
    window.addEventListener('error', (e) => App.errors.push(e.message));
    window.addEventListener('unhandledrejection', (e) => App.errors.push(String(e.reason?.message || e.reason)));
    for (const g of App.nav) {
      for (const id of g.items) {
        try { await App.go(id); console.log('vue ok : ' + id); } catch (err) { App.errors.push(`${id}: ${err.message}`); }
        console.log('SHOT ' + id);
        await new Promise((r) => setTimeout(r, 400));
        if (App.views[id].selftest) {
          try { await App.views[id].selftest(App.$('#view')); console.log('scénario ok : ' + id); } catch (err) { App.errors.push(`${id} (scénario): ${err.stack || err.message}`); }
          console.log('SHOT ' + id + '-2');
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }
    for (const [name, fn] of App.extraSelftests || []) {
      try { await fn(); console.log('scénario ok : ' + name); } catch (err) { App.errors.push(`${name}: ${err.stack || err.message}`); }
    }
    await new Promise((r) => setTimeout(r, 300));
    console.log(App.errors.length ? 'SELFTEST FAIL\n' + App.errors.join('\n') : 'SELFTEST OK');
  };
})();
