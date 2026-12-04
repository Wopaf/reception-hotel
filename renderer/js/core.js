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

  // Son des notifications : petit carillon de deux notes (réglage « Son des notifications »).
  let audioCtx = null;
  App.beep = () => {
    if (App.settings && App.settings.sound === false) return;
    try {
      audioCtx = audioCtx || new AudioContext();
      const ctx = audioCtx;
      if (ctx.state === 'suspended') ctx.resume();
      [[0, 784], [0.16, 1175]].forEach(([t, f]) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.6);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + t);
        o.stop(ctx.currentTime + t + 0.62);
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

  App.catPill = (catId) => {
    const c = App.categories.find((x) => x.id === catId);
    if (!c) return '<span class="pill">Non classé</span>';
    return `<span class="pill">${App.esc(c.name)}</span>`;
  };

  // ---------- Menu déroulant des membres de l'équipe ----------
  // La valeur actuelle est conservée même si la personne a été retirée de l'équipe.
  App.staffOptions = (value = '', emptyLabel = '— Personne —') => {
    const staff = App.settings?.staff || [];
    const names = value && !staff.includes(value) ? [...staff, value] : staff;
    return `<option value="">${App.esc(emptyLabel)}</option>`
      + names.map((n) => `<option value="${App.esc(n)}" ${n === value ? 'selected' : ''}>${App.esc(n)}</option>`).join('')
      + (staff.length ? '' : '<option value="" disabled>Ajoutez l’équipe dans Paramètres</option>');
  };

  // ---------- Contenu d'un mail : gras, italique, liens cliquables ----------
  const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;
  // Texte simple : *gras* et _italique_ (habitude des mails en texte brut) et adresses web en liens.
  App.mailBodyHtml = (m) => {
    if (m.rich) return m.rich; // déjà nettoyé à la relève (seulement <b>, <i> et liens)
    return App.esc(m.text || m.snippet || (m.partial ? '(contenu pas encore récupéré dans la boîte mail)' : '(mail vide)'))
      .replace(/(^|[\s(])\*([^*\n]{1,120}?)\*(?=[\s.,;:!?)]|$)/gm, '$1<b>$2</b>')
      .replace(/(^|[\s(])_([^_\n]{1,120}?)_(?=[\s.,;:!?)]|$)/gm, '$1<i>$2</i>')
      .replace(URL_RE, (u) => `<a class="mail-link" href="#" data-href="${u}">${u}</a>`);
  };

  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (_) { return ''; } };
  // Toujours une confirmation avec avertissement avant d'ouvrir un lien reçu par mail.
  App.openLink = async (url, label = '') => {
    const mail = /^mailto:/i.test(url);
    const host = mail ? url.replace(/^mailto:/i, '').split('?')[0] : hostOf(url);
    // Texte du lien qui annonce une autre adresse que la vraie destination (technique d'hameçonnage).
    const shown = hostOf(/^https?:\/\//i.test(label.trim()) ? label.trim() : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(label.trim()) ? 'https://' + label.trim() : '');
    const mismatch = !mail && shown && host && shown !== host && !host.endsWith('.' + shown) && !shown.endsWith('.' + host);
    const ok = await App.modal({
      title: mail ? 'Écrire à cette adresse ?' : 'Ouvrir ce lien ?',
      submitLabel: mail ? 'Ouvrir ma messagerie' : 'Ouvrir le lien',
      html: `
        <div class="link-warn">
          <p style="margin-top:0">${mail ? 'Votre logiciel de messagerie va s’ouvrir pour écrire à :' : 'Ce lien va s’ouvrir dans votre navigateur internet. Il mène vers le site :'}</p>
          <div class="link-host">${App.icon(mail ? 'mail' : 'globe')} ${App.esc(host || url)}</div>
          ${mail ? '' : `<div class="link-url">${App.esc(url)}</div>`}
          ${mismatch ? `<div class="link-alert danger">${App.icon('triangle-alert')}<div><b>Attention, lien trompeur :</b> le texte du lien affiche « ${App.esc(shown)} » mais il mène en réalité vers « ${App.esc(host)} ». C’est souvent le signe d’un mail frauduleux.</div></div>` : ''}
          <div class="link-alert">${App.icon('shield-alert')}<div>N’ouvrez que les liens d’expéditeurs de confiance. Après avoir cliqué sur un lien reçu par mail, ne saisissez jamais de mot de passe ni de numéro de carte bancaire.</div></div>
        </div>`,
      danger: mismatch,
      onSubmit: () => true,
    });
    if (ok === true) App.call('open:external', url).catch((err) => App.toast(err.message, 'error'));
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a.mail-link');
    if (!a) return;
    e.preventDefault();
    const url = a.dataset.href || '';
    if (/^(https?:|mailto:)/i.test(url)) App.openLink(url, a.textContent || '');
  });

  // ---------- Menu flottant « ⋯ » ----------
  // items : [{ label, icon, danger, run }]. Se ferme au clic ailleurs ou avec Échap.
  App.popMenu = (anchor, items) => {
    App.$$('.pop-menu').forEach((m) => m.remove());
    const menu = document.createElement('div');
    menu.className = 'menu pop-menu';
    menu.innerHTML = items.map((it, i) => (it === '-' ? '<div class="menu-sep"></div>' : it.title ? `<div class="menu-title">${App.esc(it.title)}</div>`
      : `<button type="button" data-i="${i}" class="${it.danger ? 'danger' : ''}">${App.icon(it.icon)} ${App.esc(it.label)}</button>`)).join('');
    document.body.appendChild(menu);
    // anchor : un élément (menu sous l'élément) ou un point { x, y } (menu du clic droit, à la souris).
    const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, top: anchor.y - 4, bottom: anchor.y - 4 };
    const top = r.bottom + 4 + menu.offsetHeight > window.innerHeight - 8 ? r.top - menu.offsetHeight - 4 : r.bottom + 4;
    menu.style.top = `${Math.max(8, top)}px`;
    menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8))}px`;
    const close = () => { menu.remove(); document.removeEventListener('mousedown', onDown, true); window.removeEventListener('keydown', onKey, true); };
    const onDown = (e) => { if (!menu.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      close();
      items[Number(b.dataset.i)].run();
    });
    return menu;
  };

  // ---------- Roue de chargement au centre de l'écran ----------
  // App.busy('Rangement…', async (set) => { … set('2 / 5') … }) : bloque l'écran le temps de l'opération.
  App.busy = async (label, fn) => {
    const ov = document.createElement('div');
    ov.className = 'busy-overlay';
    ov.innerHTML = `<div class="busy-box" role="status" aria-live="polite"><div class="spinner"></div><div class="busy-label"></div><div class="busy-sub"></div></div>`;
    ov.querySelector('.busy-label').textContent = label;
    document.body.appendChild(ov);
    const set = (sub) => { ov.querySelector('.busy-sub').textContent = sub || ''; };
    try { return await fn(set); } finally { ov.remove(); }
  };

  // ---------- Menu du clic droit ----------
  // Le contenu est choisi par l'application principale (texte sélectionné, champ, image, lien…) ;
  // le menu est affiché ici au style de l'application, à l'endroit du clic.
  App.lastContextPoint = null;
  document.addEventListener('contextmenu', (e) => { App.lastContextPoint = { x: e.clientX, y: e.clientY, t: Date.now() }; }, true);
  App.showContextMenu = ({ items, x, y, linkURL, linkText }) => {
    App.$$('.pop-menu').forEach((m) => m.remove());
    const zoom = App.settings?.uiZoom || 1;
    const last = App.lastContextPoint;
    const pt = last && Date.now() - last.t < 1500 ? last : { x: x / zoom, y: y / zoom };
    const menu = document.createElement('div');
    menu.className = 'menu pop-menu ctx-menu';
    menu.innerHTML = items.map((it, i) => (it === '-' ? '<div class="menu-sep"></div>'
      : `<button type="button" data-i="${i}" ${it.enabled ? '' : 'disabled'}>${App.icon(it.icon)} ${App.esc(it.label)}</button>`)).join('');
    document.body.appendChild(menu);
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    menu.style.left = `${Math.max(8, Math.min(pt.x, window.innerWidth - w - 8))}px`;
    menu.style.top = `${Math.max(8, pt.y + h > window.innerHeight - 8 ? pt.y - h : pt.y)}px`;
    const close = () => {
      menu.remove();
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', close, true);
    };
    const onDown = (e) => { if (!menu.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    // Le champ ou le texte sélectionné garde le focus : « Coller » colle au bon endroit.
    menu.addEventListener('mousedown', (e) => e.preventDefault());
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b || b.disabled) return;
      const it = items[Number(b.dataset.i)];
      close();
      if (it.id === 'openLink') App.openLink(linkURL, linkText);
      else App.call('ctx:do', it.id).catch((err) => App.toast(err.message, 'error'));
    });
  };

  // Test automatique : clic droit sur un champ avec du texte sélectionné → Copier / Coller…, puis copie.
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['clic droit', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('templates');
    const input = App.$('#view [data-q]');
    input.value = 'texte à copier';
    input.focus();
    input.select();
    const r = input.getBoundingClientRect();
    await App.call('test:rightclick', r.left + 20, r.top + r.height / 2);
    let menu;
    for (let i = 0; i < 40 && !(menu = App.$('.ctx-menu')); i++) await wait(50);
    if (!menu) throw new Error('le menu du clic droit ne s’ouvre pas');
    const labels = [...menu.querySelectorAll('button')].map((b) => b.textContent.trim());
    for (const want of ['Couper', 'Copier', 'Coller', 'Tout sélectionner']) if (!labels.includes(want)) throw new Error(`« ${want} » manque dans le menu (${labels.join(', ')})`);
    await wait(400);
    console.log('SHOT context-menu');
    await wait(500);
    [...menu.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Copier').click();
    await wait(200);
    if (App.$('.ctx-menu')) throw new Error('le menu ne se ferme pas après le choix');
    const clip = await App.call('test:clipboard');
    if (clip !== 'texte à copier') throw new Error(`la copie ne fonctionne pas (presse-papiers : « ${clip} »)`);
    input.value = '';
  }]);

  // ---------- Couleur de chaque membre de l'équipe ----------
  App.STAFF_COLORS = ['#d64545', '#e08a1e', '#d4b106', '#2f8f5b', '#14a3a3', '#1f7ae0', '#7a5cff', '#a83279', '#e05d9b', '#8a6a4f', '#6b7a8f', '#f2e8d5'];
  App.staffColor = (name) => App.settings?.staffColors?.[name] || '';
  // Texte blanc sur fond foncé, noir sur fond clair.
  App.textOn = (hex) => {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return '#fff';
    const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16));
    return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#1a1a1a' : '#fff';
  };
  App.staffAvatarStyle = (name) => {
    const c = App.staffColor(name);
    return c ? `background:${c};color:${App.textOn(c)}` : '';
  };

  // ---------- Thèmes de l'application (un par membre de l'équipe) ----------
  App.THEMES = [
    { id: 'classic', name: 'Classique', desc: 'Noir, blanc et crème (par défaut)', side: '#3a3833', bg: '#f6f5f2', card: '#ebe8e2', primary: '#38362f' },
    { id: 'slate', name: 'Ardoise', desc: 'Gris-bleu graphite, sobre et moderne', side: 'linear-gradient(180deg,#2b333d,#36414e)', bg: '#f3f5f7', card: '#e4e8ed', primary: '#46566a' },
    { id: 'honey', name: 'Miel', desc: 'Brun chaud et doré, chaleureux', side: 'linear-gradient(180deg,#4a3a24,#5e4a2c)', bg: '#faf7f0', card: '#f2e8d2', primary: '#b8862b' },
    { id: 'sage', name: 'Sauge', desc: 'Vert doux et naturel', side: '#3f5a4a', bg: '#f3f5f0', card: '#e5ebdf', primary: '#5a7d63' },
    { id: 'terracotta', name: 'Terracotta', desc: 'Chaleureux : ocre et brique', side: '#8c4a32', bg: '#faf5f0', card: '#f5e6da', primary: '#c2643f' },
    { id: 'ocean', name: 'Océan', desc: 'Bleu marine et bleu doux, reposant', side: '#1f3b57', bg: '#f2f6f9', card: '#e1ebf2', primary: '#2f6f9a' },
    { id: 'bordeaux', name: 'Bordeaux', desc: 'Élégant : bordeaux et rose poudré', side: '#5a2433', bg: '#faf6f5', card: '#f2e4e4', primary: '#8c3049' },
    { id: 'lagoon', name: 'Lagon', desc: 'Bleu-vert cyan et vert d’eau, frais', side: 'linear-gradient(180deg,#1d4f55,#24676a)', bg: '#f1f8f7', card: '#dcefec', primary: '#2a8a8c' },
  ];
  // Thème d'une personne (un thème retiré de l'application revient à « Classique »).
  App.staffTheme = (name) => { const id = App.settings?.staffThemes?.[name]; return App.THEMES.some((t) => t.id === id) ? id : 'classic'; };
  // Le thème suit la personne choisie dans « À la réception ».
  App.applyTheme = (id = App.me() ? App.staffTheme(App.me()) : 'classic') => {
    if (id === 'classic') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = id;
  };
  App.themePreviewHtml = (t) => `<span class="theme-prev" style="background:${t.bg}"><span class="tp-side" style="background:${t.side}"></span>
    <span class="tp-main"><span class="tp-card" style="background:#fff"></span><span class="tp-card" style="background:${t.card}"></span><span class="tp-btn" style="background:${t.primary}"></span></span></span>`;

  // ---------- Recherche tolérante aux fautes de frappe ----------
  // Distance de Levenshtein (nombre de lettres à changer, ajouter ou retirer).
  const lev = (a, b) => {
    if (a === b) return 0;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  };
  const tolerance = (len) => (len <= 3 ? 0 : len <= 5 ? 1 : 2);
  // Score de 0 (pas trouvé) à 1 (trouvé tel quel). Chaque mot tapé doit se retrouver dans le texte,
  // éventuellement avec une ou deux fautes (« parkign » trouve « parking », « wiffi » trouve « wifi »).
  App.fuzzyScore = (query, text) => {
    const qWords = App.norm(query).split(/[^a-z0-9]+/).filter((w) => w.length > 1 || /\d/.test(w));
    if (!qWords.length) return 1;
    const t = App.norm(text);
    const words = t.split(/[^a-z0-9]+/).filter(Boolean);
    let score = 0;
    for (const q of qWords) {
      if (t.includes(q)) { score += 1; continue; }
      const tol = tolerance(q.length);
      let best = Infinity;
      for (const w of words) {
        // Compare au mot entier et à son début (le mot est peut-être en cours de frappe).
        best = Math.min(best, lev(q, w), w.length > q.length ? lev(q, w.slice(0, q.length)) : Infinity);
        if (best === 0) break;
      }
      if (best > tol) return 0;
      score += 1 - best / (q.length + 1);
    }
    return score / qWords.length;
  };

  // ---------- Liste des membres de l'équipe (auto-complétion) ----------
  App.renderStaffList = () => {
    let dl = document.getElementById('staff-list');
    if (!dl) { dl = document.createElement('datalist'); dl.id = 'staff-list'; document.body.appendChild(dl); }
    dl.innerHTML = (App.settings?.staff || []).map((s) => `<option value="${App.esc(s)}">`).join('');
  };

  // ---------- Modales ----------
  App.modal = ({ title, html, wide, cls = '', submitLabel = 'Enregistrer', cancelLabel = 'Annuler', onSubmit, onOpen, danger }) =>
    new Promise((resolve) => {
      const root = App.$('#modal-root');
      const wrap = document.createElement('div');
      wrap.className = 'modal-backdrop';
      wrap.innerHTML = `
        <form class="modal ${wide ? 'wide' : ''} ${cls}" novalidate>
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
      const onKey = (e) => { if (e.key === 'Escape' && root.lastElementChild === wrap) close(undefined); }; // fenêtres empilées : seule celle du dessus se ferme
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
        input = `<select name="${f.name}" ${req}>${App.staffOptions(v, f.placeholder || '— Personne —')}</select>`;
        break;
      case 'datetime':
        input = `<input type="datetime-local" name="${f.name}" value="${App.esc(v)}" ${req}>`;
        break;
      default:
        input = `<input type="${f.type || 'text'}" name="${f.name}" value="${App.esc(v)}" ${req} ${ph} ${f.step ? `step="${f.step}"` : ''}>`;
    }
    return `<label class="field ${f.full || f.type === 'textarea' ? 'full' : ''}"><span>${App.esc(f.label)}${f.required ? ' *' : ''}</span>${input}${f.hint ? `<span class="hint">${App.esc(f.hint)}</span>` : ''}</label>`;
  };
  // Rappel sous les champs de note partagés (voir Paramètres → Confidentialité).
  App.PRIVACY_HINT = 'Pas de numéro de carte, de pièce d’identité ni d’information de santé.';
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

  // Bibliothèque complète des pictogrammes (choix du pictogramme d'un raccourci) : chargée une seule fois, à la demande.
  let allIcons = null;
  App.loadAllIcons = () => {
    if (!allIcons) {
      allIcons = new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = 'js/icons-all.js';
        sc.onload = () => {
          for (const [name, svg] of window.ICONS_ALL || []) if (!window.ICONS[name]) window.ICONS[name] = svg;
          resolve(window.ICONS_ALL || []);
        };
        sc.onerror = () => { allIcons = null; reject(new Error('Pictogrammes introuvables')); };
        document.head.appendChild(sc);
      });
    }
    return allIcons;
  };

  App.renderNav = () => {
    const nav = App.$('#nav');
    const shortcuts = App.settings?.shortcuts || [];
    // Pictogramme d'un raccourci pas encore chargé : on charge la bibliothèque complète, puis on redessine le menu.
    if (shortcuts.some((x) => !window.ICONS[x.icon])) App.loadAllIcons().then(() => { if (shortcuts.some((x) => window.ICONS[x.icon])) App.renderNav(); }).catch(() => {});
    const groupHtml = (g) => `
      <div class="nav-group">${App.esc(g.group)}</div>
      ${g.items.map((id) => {
        const v = App.views[id];
        return `<button class="nav-item ${App.current === id ? 'active' : ''}" data-view="${id}"><span class="ico">${App.icon(v.icon)}</span><span class="lbl">${App.esc(v.title)}</span><span class="count" id="count-${id}"></span></button>`;
      }).join('')}`;
    // Paramètres reste toujours tout en bas du menu, après les raccourcis.
    const last = App.nav.filter((g) => g.items.includes('settings'));
    nav.innerHTML = App.nav.filter((g) => !last.includes(g)).map(groupHtml).join('')
      + (shortcuts.length ? `<div class="nav-group nav-group-sc">Raccourcis<button type="button" class="nav-sc-set" data-sc-settings title="Gérer les raccourcis" aria-label="Gérer les raccourcis">${App.icon('settings')}</button></div>${shortcuts.filter((x) => !x.parent).map((x) => (x.type === 'menu' ? `
        <button class="nav-item nav-shortcut nav-sc-menu" data-sc-menu="${App.esc(x.id)}" title="${App.esc(x.name)}"><span class="ico">${App.icon(x.icon)}</span><span class="lbl">${App.esc(x.name)}</span><span class="nav-sc-mark">${App.icon('chevron-right')}</span></button>` : `
        <button class="nav-item nav-shortcut" data-shortcut="${App.esc(x.id)}" title="${App.esc(x.name)} — ${App.esc(x.target)}"><span class="ico">${App.scIconHtml(x)}</span><span class="lbl">${App.esc(x.name)}</span><span class="nav-sc-mark">${App.icon('external-link')}</span></button>`)).join('')}` : '')
      + last.map(groupHtml).join('');
    App.$$('.nav-item[data-view]', nav).forEach((b) => b.addEventListener('click', () => {
      App.go(b.dataset.view);
      // Chaque clic sur « Mails » relève les nouveaux mails.
      if (b.dataset.view === 'mails' && App.syncNow) App.syncNow();
    }));
    App.$('[data-sc-settings]', nav)?.addEventListener('click', () => App.openSettings('shortcuts'));
    App.$$('.nav-item[data-shortcut]', nav).forEach((b) => b.addEventListener('click', () => {
      App.call('shortcut:open', b.dataset.shortcut).catch((err) => App.toast(err.message, 'error'));
    }));
    App.$$('.nav-item[data-sc-menu]', nav).forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); App.toggleScMenu(b); }));
    App.loadScIcons(); // icônes des fichiers / applications pas encore chargées : le menu se redessine une fois prêtes
  };

  // ---------- Icône d'un raccourci ----------
  // « Icône du fichier » cochée : la vraie icône Windows de l'application, du fichier ou du dossier ; sinon le pictogramme choisi.
  App.scIcons = new Map(); // chemin → image (ou null : pas d'icône, on garde le pictogramme)
  App.scIconHtml = (x) => {
    const src = x.fileIcon ? App.scIcons.get(x.target) : null;
    return src ? `<img class="sc-img" src="${App.esc(src)}" alt="">` : App.icon(x.icon || 'file');
  };
  let scIconsLoading = false;
  App.loadScIcons = async () => {
    if (scIconsLoading) return;
    const todo = [...new Set((App.settings?.shortcuts || []).filter((x) => x.fileIcon && x.target && !App.scIcons.has(x.target)).map((x) => x.target))];
    if (!todo.length) return;
    scIconsLoading = true;
    try {
      for (const t of todo) App.scIcons.set(t, await App.call('shortcut:icon', t).catch(() => null));
    } finally { scIconsLoading = false; }
    App.renderNav();
    App.onScIcons?.(); // page des raccourcis ouverte : elle se redessine aussi
  };

  // Sous-menu d'un menu de raccourcis : volet à droite du menu, à la couleur du thème.
  App.scMenuOpen = false;
  App.closeScMenu = () => {
    const f = document.getElementById('sc-flyout');
    if (!f) return;
    f.remove();
    App.$$('.nav-sc-menu.on').forEach((b) => b.classList.remove('on'));
    App.scMenuOpen = false;
    App.collapseSidebar?.();
  };
  App.toggleScMenu = (btn) => {
    const id = btn.dataset.scMenu;
    const was = document.getElementById('sc-flyout')?.dataset.menu;
    App.closeScMenu();
    if (was === id) return;
    const all = App.settings?.shortcuts || [];
    const menu = all.find((x) => x.id === id);
    const kids = all.filter((x) => x.parent === id);
    const f = document.createElement('div');
    f.id = 'sc-flyout';
    f.className = 'sc-flyout';
    f.dataset.menu = id;
    f.innerHTML = `<div class="sc-fly-title">${App.icon(menu?.icon || 'folder')}<span>${App.esc(menu?.name || '')}</span></div>
      ${kids.map((x) => `<button type="button" class="sc-fly-item" data-shortcut="${App.esc(x.id)}" title="${App.esc(x.target)}"><span class="ico">${App.scIconHtml(x)}</span><span class="lbl">${App.esc(x.name)}</span><span class="nav-sc-mark">${App.icon('external-link')}</span></button>`).join('')
        || '<div class="sc-fly-empty">Menu vide : glissez-y des raccourcis dans Paramètres → Raccourcis.</div>'}`;
    document.body.appendChild(f);
    btn.classList.add('on');
    App.scMenuOpen = true;
    const side = App.$('.sidebar').getBoundingClientRect();
    const r = btn.getBoundingClientRect();
    f.style.left = `${Math.round(side.right + 6)}px`;
    f.style.top = `${Math.round(Math.max(8, Math.min(r.top - 6, window.innerHeight - f.offsetHeight - 8)))}px`;
    f.addEventListener('click', (e) => {
      const b = e.target.closest('[data-shortcut]');
      if (!b) return;
      App.call('shortcut:open', b.dataset.shortcut).catch((err) => App.toast(err.message, 'error'));
      App.closeScMenu();
    });
  };
  document.addEventListener('click', (e) => { if (App.scMenuOpen && !e.target.closest('#sc-flyout, [data-sc-menu]')) App.closeScMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && App.scMenuOpen) App.closeScMenu(); });

  // ---------- Connexion internet ----------
  // Bandeau en haut des pages qui en ont besoin (vue avec « needsNet » : le message propre à la page).
  App.online = true;
  // Pages dont les données sont dans Firebase : sans connexion, on consulte mais on ne crée ni ne modifie rien.
  const READ_ONLY_MSG = 'Sans internet, vous ne pouvez pas créer ou modifier. Les dernières données reçues restent consultables.';
  const CLOUD_PAGES = ['handover', 'checklists', 'lostFound', 'maintenance', 'clients', 'templates', 'categories'];
  const WRITE_BTN = '[data-new], [data-edit], [data-del], [data-read], [data-read-all], .cl-item, [data-act], [data-d="edit"], [data-d="del"], [data-lf="edit"], [data-lf="back"], [data-lf="restock"], [data-lf="del"], [data-lf-review], [data-cl-review], [data-more], [data-note-edit], [data-note-del], [data-del-entry]';
  const WRITE_PAGE = { templates: '[data-id]', categories: '.cat-card button, .cat-card input, .cat-card label, [data-reclass]' };
  const WRITE_OTHER = '[data-faq-new], [data-faq-edit], [data-faq-del], [data-add-staff-btn], [data-rm-staff], [data-edit-staff]'; // tableau de bord, équipe
  App.cloudWritable = true;
  App.readOnly = () => !App.cloudWritable && CLOUD_PAGES.includes(App.current);
  App.setCloudWritable = (ok) => { App.cloudWritable = !!ok; App.updateNetbar(); };
  document.addEventListener('click', (e) => {
    if (App.cloudWritable || !e.target.closest?.('#view, .lf-modal')) return;
    const sel = App.readOnly() ? [WRITE_BTN, WRITE_PAGE[App.current], WRITE_OTHER].filter(Boolean).join(', ') : WRITE_OTHER;
    if (!e.target.closest(sel)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    App.toast('Sans internet, vous ne pouvez pas créer ou modifier', 'error');
  }, true);
  // Modification refusée par l'application (ex. connexion perdue pendant la saisie) : toujours expliquée.
  window.addEventListener('unhandledrejection', (e) => { if (/^Sans internet/.test(e.reason?.message || '')) App.toast(e.reason.message, 'error'); });
  App.updateNetbar = () => {
    const bar = App.$('#netbar');
    if (!bar) return;
    const ro = App.readOnly();
    const msg = ro ? READ_ONLY_MSG : App.views[App.current]?.needsNet;
    const show = ro || (!App.online && !!msg);
    App.$('#view')?.classList.toggle('cloud-ro', ro);
    bar.hidden = !show;
    if (show) bar.innerHTML = `${App.icon('wifi-off')}<div class="grow"><b>${ro && App.online ? 'Connexion à Firebase en attente' : 'Pas de connexion internet'}</b><span>${App.esc(msg)}</span></div><button type="button" class="btn btn-sm" data-net-retry>Réessayer</button>`;
  };
  App.setOnline = (ok) => {
    const was = App.online;
    App.online = !!ok;
    App.updateNetbar();
    if (was === false && App.online) App.toast('Connexion internet rétablie', 'ok');
  };
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-net-retry]');
    if (!b) return;
    b.disabled = true;
    b.textContent = 'Vérification…';
    const ok = await App.call('net:check').catch(() => false);
    App.setOnline(ok);
    if (!ok) { App.toast('Toujours pas de connexion internet', 'error'); App.updateNetbar(); }
  });
  // Windows signale un changement de réseau : on vérifie tout de suite.
  window.addEventListener('online', () => App.call('net:check').then(App.setOnline).catch(() => {}));
  window.addEventListener('offline', () => App.call('net:check').then(App.setOnline).catch(() => {}));

  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['sans connexion internet', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.call('test:net', false);
    await wait(150);
    await App.go('mails');
    const bar = App.$('#netbar');
    if (bar.hidden || !/Pas de connexion internet/.test(bar.textContent)) throw new Error('pas d’avertissement sur la page Mails sans internet');
    console.log('SHOT offline-mails');
    await wait(400);
    await App.go('clients');
    if (bar.hidden) throw new Error('pas d’avertissement sur la page Dossiers sans internet');
    await App.go('dashboard');
    if (!bar.hidden) throw new Error('l’avertissement s’affiche sur une page qui n’a pas besoin d’internet');
    await App.go('mails');
    await App.call('test:net', true);
    await wait(150);
    if (!bar.hidden) throw new Error('l’avertissement reste affiché quand la connexion revient');
  }]);

  App.go = async (id) => {
    const v = App.views[id];
    if (!v) return;
    if (App.current && App.views[App.current].leave) App.views[App.current].leave();
    App.current = id;
    // Un écran hors menu (ex. Catégories) garde son écran « parent » (ex. Mails) en surbrillance.
    App.$$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === (v.parent || id)));
    App.$('#foot-settings')?.classList.toggle('on', id === 'settings'); // Paramètres : bouton en bas du menu
    document.title = 'Réception Hôtel'; // titre de la fenêtre fixe, quelle que soit la page
    App.updateNetbar();
    await App.renderInto(id, true);
  };
  // Chaque rendu se fait dans un conteneur neuf : les anciens écouteurs d'événements disparaissent avec lui.
  App.renderInto = async (id, resetScroll) => {
    const host = App.$('#view');
    const top = host.scrollTop;
    const el = document.createElement('div');
    await App.views[id].render(el);
    if (App.current !== id) return;
    // Écran « plein cadre » (ex. Mails) : la page ne défile pas, seules ses zones internes défilent.
    const v = App.views[id];
    host.classList.toggle('fit', !!v.fit);
    // Titre de la page (option heading), au-dessus du contenu.
    const head = v.heading ? Object.assign(document.createElement('header'), { className: 'page-title', innerHTML: `${App.icon(v.icon)}<h1>${App.esc(v.heading === true ? v.title : v.heading)}</h1>` }) : null;
    host.replaceChildren(...(head ? [head] : []), el);
    if (App.applySyncState) App.applySyncState();
    host.scrollTop = resetScroll ? 0 : top;
  };
  App.refresh = async () => {
    if (App.current) await App.renderInto(App.current, false);
  };
  App.refreshIf = (...ids) => { if (ids.includes(App.current)) App.refresh(); };

  // Petit test automatique : affiche chaque écran et signale les erreurs.
  App.selftest = async (only = '') => {
    const wanted = only ? only.split(',').map((x) => x.trim()) : null;
    window.addEventListener('error', (e) => App.errors.push(e.message));
    window.addEventListener('unhandledrejection', (e) => App.errors.push(String(e.reason?.message || e.reason)));
    // Tous les écrans : ceux du menu et ceux accessibles seulement depuis un autre écran.
    const ids = [...new Set([...App.nav.flatMap((g) => g.items), ...Object.keys(App.views)])].filter((id) => !wanted || wanted.includes(id));
    for (const id of ids) {
      try { await App.go(id); console.log('vue ok : ' + id); } catch (err) { App.errors.push(`${id}: ${err.message}`); }
      console.log('SHOT ' + id);
      await new Promise((r) => setTimeout(r, 400));
      if (App.views[id].selftest) {
        try { await App.views[id].selftest(App.$('#view')); console.log('scénario ok : ' + id); } catch (err) { App.errors.push(`${id} (scénario): ${err.stack || err.message}`); }
        console.log('SHOT ' + id + '-2');
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    for (const [name, fn] of (App.extraSelftests || []).filter(([n]) => !wanted || wanted.includes(n))) {
      try { await fn(); console.log('scénario ok : ' + name); } catch (err) { App.errors.push(`${name}: ${err.stack || err.message}`); }
    }
    await new Promise((r) => setTimeout(r, 300));
    console.log(App.errors.length ? 'SELFTEST FAIL\n' + App.errors.join('\n') : 'SELFTEST OK');
  };
})();
