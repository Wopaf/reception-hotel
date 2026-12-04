/* Éditeur du message : mise en forme (gras, italique, souligné, barré, listes, liens),
   et variables de date cliquables : {date} (et {date_xxx}, {arrivee}, {depart}) s'affiche comme un bouton,
   un clic ouvre le calendrier et la date choisie remplace le bouton par du texte. */
(function () {
  const { esc } = App;
  // Variables de date : {date}, {date_xxx}, et {arrivee} / {depart} des modèles de réservation.
  const NAMED = { arrivee: 'date d’arrivée', 'arrivée': 'date d’arrivée', depart: 'date de départ', 'départ': 'date de départ' };
  const isDateVar = (name) => name !== 'date_du_jour' && (/^date(_|$)/i.test(name) || name.toLowerCase() in NAMED);
  const dateLabel = (name) => {
    const n = name.toLowerCase();
    if (n === 'date') return 'Choisir une date';
    if (NAMED[n]) return `Choisir la ${NAMED[n]}`;
    return `Choisir : ${name.slice(5).replace(/_/g, ' ')}`;
  };
  const fmt = (d) => d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  // Texte simple (modèles, signature) → une ligne = un bloc, variables de date en boutons.
  const lineHtml = (line, withVars = true) => esc(line).replace(/\{([^}\s]+)\}/g, (all, name) => (withVars && isDateVar(name)
    ? `<button type="button" class="var-date" contenteditable="false" data-var="${esc(name)}" title="Cliquer pour choisir la date">${App.icon('calendar')}${esc(dateLabel(name))}</button>`
    : all));
  const toHtml = (text, withVars = true) => String(text).split('\n').map((l) => `<div>${lineHtml(l, withVars) || '<br>'}</div>`).join('');

  const BLOCK = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'H1', 'H2', 'H3']);
  const INLINE_TAG = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's' };
  const safeHref = (h) => (/^(https?:|mailto:)/i.test(String(h || '').trim()) ? String(h).trim() : '');

  // Polices et tailles proposées dans la barre d'outils (les mêmes sont acceptées à l'envoi : src/richtext.js).
  const FONTS = [
    ['arial', 'Arial', 'Arial,Helvetica,sans-serif'], ['calibri', 'Calibri', 'Calibri,Carlito,sans-serif'],
    ['georgia', 'Georgia', 'Georgia,serif'], ['times new roman', 'Times New Roman', '"Times New Roman",Times,serif'],
    ['verdana', 'Verdana', 'Verdana,Geneva,sans-serif'], ['tahoma', 'Tahoma', 'Tahoma,Geneva,sans-serif'],
    ['trebuchet ms', 'Trebuchet MS', '"Trebuchet MS",Helvetica,sans-serif'], ['courier new', 'Courier New', '"Courier New",Courier,monospace'],
  ];
  // Tailles : [valeur interne de l'éditeur (1 à 7), taille réelle, nom affiché].
  const SIZES = [[2, 12, 'Petit'], [3, 14, 'Normal'], [4, 16, 'Moyen'], [5, 18, 'Grand'], [6, 24, 'Très grand']];
  const fontKey = (v) => String(v || '').split(',')[0].replace(/["']/g, '').trim().toLowerCase();
  // Couleur sûre : #rrggbb ou rgb(…) ; transparent ou invisible = pas de couleur.
  const safeColor = (v) => {
    const c = String(v || '').trim().toLowerCase();
    if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/.test(c)) return c;
    const m = c.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([\d.]+)\s*)?\)$/);
    if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return '';
    return '#' + [m[1], m[2], m[3]].map((x) => Math.min(255, Number(x)).toString(16).padStart(2, '0')).join('');
  };
  // Style sûr d'un passage de texte : police de la liste, taille entre 10 et 36 px, couleur du texte et surlignage.
  function fontStyleOf(n) {
    const fam = FONTS.find(([k]) => k === fontKey(n.style?.fontFamily || n.getAttribute?.('face')));
    const px = parseFloat(n.style?.fontSize) || SIZES.find(([v]) => String(v) === n.getAttribute?.('size'))?.[1] || 0;
    const color = safeColor(n.style?.color || n.getAttribute?.('color'));
    const bg = safeColor(n.style?.backgroundColor);
    return [fam && `font-family:${fam[2]}`, px >= 10 && px <= 36 && `font-size:${Math.round(px)}px`, color && `color:${color}`, bg && `background-color:${bg}`].filter(Boolean).join(';');
  }
  // Alignement d'un paragraphe (gauche, centré, droite, justifié).
  const alignOf = (n) => (['left', 'center', 'right', 'justify'].includes(n.style?.textAlign) && n.style.textAlign !== 'left' ? n.style.textAlign : '');
  // Bloc de citation (barre à gauche) ou simple retrait (bouton « Augmenter le retrait »).
  const isQuote = (bq) => !bq.getAttribute('style') || /solid/.test(bq.style.borderLeftStyle || '');
  const QUOTE_STYLE = 'margin:6px 0;padding:2px 0 2px 12px;border-left:3px solid #c9c3b6;color:#555555';
  const INDENT_STYLE = 'margin:0 0 0 40px;border:none;padding:0';
  // Les balises <font> créées par le navigateur deviennent des <span style="…"> propres.
  function normalizeFonts(root) {
    root.querySelectorAll('font').forEach((f) => {
      const span = document.createElement('span');
      const st = fontStyleOf(f);
      if (st) span.setAttribute('style', st);
      span.append(...f.childNodes);
      f.replaceWith(span);
    });
  }

  // Version texte (pour vérifier les variables et pour la partie « texte brut » du mail).
  function toText(root) {
    let s = '';
    const walk = (node, list) => {
      node.childNodes.forEach((n) => {
        if (n.nodeType === Node.TEXT_NODE) { s += n.nodeValue.replace(/ /g, ' '); return; }
        if (n.nodeType !== Node.ELEMENT_NODE) return;
        if (n.dataset.var) { s += `{${n.dataset.var}}`; return; }
        if (n.tagName === 'BR') { s += '\n'; return; }
        if (n.tagName === 'HR') { s += (s && !s.endsWith('\n') ? '\n' : '') + '────────────\n'; return; }
        const block = BLOCK.has(n.tagName);
        if (block && s && !s.endsWith('\n')) s += '\n';
        if (n.tagName === 'LI') s += list && list.type === 'OL' ? `${++list.i}. ` : '• ';
        if (n.tagName === 'BLOCKQUOTE' && isQuote(n)) {
          const before = s.length;
          walk(n, list);
          s = s.slice(0, before) + s.slice(before).replace(/^(?=.)/gm, '> ');
          if (!s.endsWith('\n')) s += '\n';
          return;
        }
        if (n.tagName === 'A') {
          const before = s.length;
          walk(n, list);
          const label = s.slice(before).trim();
          const href = n.getAttribute('href') || '';
          if (href && label !== href && label !== href.replace(/^mailto:/, '')) s += ` (${href.replace(/^mailto:/, '')})`;
          return;
        }
        walk(n, n.tagName === 'UL' || n.tagName === 'OL' ? { type: n.tagName, i: 0 } : list);
        if (block && !s.endsWith('\n')) s += '\n';
      });
    };
    walk(root, null);
    return s.replace(/\n+$/, '');
  }

  // Version HTML propre pour l'envoi : seulement le texte, les retours à la ligne, gras, italique,
  // souligné, barré, police, taille, couleurs, alignement, listes, retraits, citations, lignes et liens (tout le reste est retiré).
  function toMailHtml(root) {
    const walk = (node) => {
      let h = '';
      node.childNodes.forEach((n) => {
        if (n.nodeType === Node.TEXT_NODE) { h += esc(n.nodeValue.replace(/ /g, ' ')).replace(/ {2}/g, ' &nbsp;'); return; }
        if (n.nodeType !== Node.ELEMENT_NODE) return;
        if (n.dataset.var) { h += `{${esc(n.dataset.var)}}`; return; }
        const t = n.tagName;
        if (t === 'BR') { h += '<br>'; return; }
        if (t === 'HR') { h += '<hr>'; return; }
        const inner = walk(n);
        if (INLINE_TAG[t]) { h += inner ? `<${INLINE_TAG[t]}>${inner}</${INLINE_TAG[t]}>` : ''; return; }
        if (t === 'A') { const href = safeHref(n.getAttribute('href')); h += href ? `<a href="${esc(href)}">${inner}</a>` : inner; return; }
        if (t === 'UL' || t === 'OL') { h += `<${t.toLowerCase()}>${inner}</${t.toLowerCase()}>`; return; }
        const al = alignOf(n);
        const alSt = al ? ` style="text-align:${al}"` : '';
        if (t === 'LI') { h += `<li${alSt}>${inner}</li>`; return; }
        if (t === 'BLOCKQUOTE') { h += `<blockquote style="${isQuote(n) ? QUOTE_STYLE : INDENT_STYLE}">${inner || '<div><br></div>'}</blockquote>`; return; }
        if (BLOCK.has(t)) { h += `<div${alSt}>${inner || '<br>'}</div>`; return; }
        // Balise de style (font, span…) : on garde le gras / italique éventuels, la police et la taille choisies.
        const st = n.style || {};
        let x = inner;
        const fs = fontStyleOf(n);
        if (fs && x) x = `<span style="${esc(fs)}">${x}</span>`;
        if (/bold|[6-9]00/.test(st.fontWeight || '')) x = `<b>${x}</b>`;
        if (st.fontStyle === 'italic') x = `<i>${x}</i>`;
        if (/underline/.test(st.textDecoration || '')) x = `<u>${x}</u>`;
        h += x;
      });
      return h;
    };
    return walk(root);
  }

  // Texte mis en forme enregistré (modèles de réponse) → contenu de l'éditeur.
  // Repasse par toMailHtml : seules les balises sûres sont gardées (gras, italique, listes, liens…).
  function fromHtml(html, withVars = true) {
    const doc = new DOMParser().parseFromString(`<body>${String(html || '')}</body>`, 'text/html');
    const box = document.createElement('div');
    box.innerHTML = toMailHtml(doc.body);
    if (withVars) {
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      const nodes = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/\{[^}\s]+\}/.test(n.nodeValue)) nodes.push(n);
      for (const n of nodes) {
        const tmp = document.createElement('span');
        tmp.innerHTML = lineHtml(n.nodeValue);
        n.replaceWith(...tmp.childNodes);
      }
    }
    return box.innerHTML || '<div><br></div>';
  }
  // Aperçu sûr d'un texte mis en forme (cartes des modèles).
  App.safeRichHtml = (html) => fromHtml(html, false);

  function pickDate(btn) {
    App.openDatePicker({
      anchor: btn,
      onPick(v) { if (v) btn.replaceWith(document.createTextNode(fmt(new Date(v + 'T12:00')))); },
    });
  }

  // ---------- Barre d'outils de mise en forme ----------
  const TEXT_COLORS = [
    ['#000000', 'Noir'], ['#595959', 'Gris foncé'], ['#8c8c8c', 'Gris'], ['#c0392b', 'Rouge'], ['#d35400', 'Orange'],
    ['#b7950b', 'Or'], ['#1e8449', 'Vert'], ['#1f5fbf', 'Bleu'], ['#1a3d6e', 'Bleu marine'], ['#7d3c98', 'Violet'],
  ];
  const HILITE_COLORS = [
    ['#fff59d', 'Jaune'], ['#c8f7c5', 'Vert'], ['#cde8ff', 'Bleu'], ['#ffd6e7', 'Rose'], ['#ffe0b2', 'Orange'], ['#e6e6e6', 'Gris'],
  ];
  const ALIGNS = [
    ['justifyLeft', 'text-align-start', 'Aligner à gauche (Ctrl + L)'],
    ['justifyCenter', 'text-align-center', 'Centrer (Ctrl + E)'],
    ['justifyRight', 'text-align-end', 'Aligner à droite (Ctrl + R)'],
    ['justifyFull', 'text-align-justify', 'Justifier (Ctrl + J)'],
  ];
  const btn = ([cmd, ic, title]) => `<button type="button" class="rte-btn" data-cmd="${cmd}" title="${esc(title)}" tabindex="-1">${App.icon(ic)}</button>`;
  const sep = '<span class="rte-sep"></span>';
  App.editorToolbarHtml = () => `
    <div class="rte-bar" data-rte-bar>
      <select class="rte-select rte-font" data-rte-font title="Police d’écriture" tabindex="-1">
        <option value="">Police</option>
        ${FONTS.map(([k, label, css]) => `<option value="${esc(k)}" style="font-family:${esc(css)}">${esc(label)}</option>`).join('')}
      </select>
      <select class="rte-select rte-size" data-rte-size title="Taille du texte" tabindex="-1">
        <option value="">Taille</option>
        ${SIZES.map(([v, px, label]) => `<option value="${v}">${esc(label)} · ${px}</option>`).join('')}
      </select>
      ${sep}
      <span class="rte-group">
        ${btn(['bold', 'bold', 'Gras (Ctrl + B)'])}${btn(['italic', 'italic', 'Italique (Ctrl + I)'])}${btn(['underline', 'underline', 'Souligné (Ctrl + U)'])}${btn(['strikeThrough', 'strikethrough', 'Barré'])}
      </span>
      ${sep}
      <span class="rte-group">
        <button type="button" class="rte-btn rte-drop" data-pop="color" title="Couleur du texte" tabindex="-1">${App.icon('baseline')}<span class="rte-swatch" data-swatch="color" style="background:#c0392b"></span></button>
        <button type="button" class="rte-btn rte-drop" data-pop="hilite" title="Surligner le texte" tabindex="-1">${App.icon('highlighter')}<span class="rte-swatch" data-swatch="hilite" style="background:#fff59d"></span></button>
      </span>
      ${sep}
      <span class="rte-group">
        <button type="button" class="rte-btn rte-drop" data-pop="align" title="Alignement du paragraphe" tabindex="-1"><span data-align-ic>${App.icon('text-align-start')}</span>${App.icon('chevron-down')}</button>
        ${btn(['insertUnorderedList', 'list', 'Liste à puces'])}${btn(['insertOrderedList', 'list-ordered', 'Liste numérotée'])}
        ${btn(['outdent', 'indent-decrease', 'Diminuer le retrait'])}${btn(['indent', 'indent-increase', 'Augmenter le retrait'])}
      </span>
      ${sep}
      <span class="rte-group">
        ${btn(['quote', 'text-quote', 'Citation (bloc avec une barre à gauche)'])}${btn(['insertHorizontalRule', 'separator-horizontal', 'Ligne de séparation'])}
        ${btn(['link', 'link', 'Ajouter ou modifier un lien (Ctrl + K)'])}${btn(['unlink', 'unlink', 'Retirer le lien'])}
      </span>
      ${sep}
      <span class="rte-group">
        ${btn(['removeFormat', 'remove-formatting', 'Effacer la mise en forme du texte sélectionné'])}${btn(['undo', 'undo-2', 'Annuler (Ctrl + Z)'])}${btn(['redo', 'redo-2', 'Rétablir (Ctrl + Y)'])}
      </span>
      <div class="rte-pop" data-pop-box="color" hidden>
        <div class="rte-pop-title">Couleur du texte</div>
        <div class="rte-colors">${TEXT_COLORS.map(([c, n]) => `<button type="button" class="rte-color" data-color="${c}" title="${esc(n)}" style="background:${c}" tabindex="-1"></button>`).join('')}</div>
      </div>
      <div class="rte-pop" data-pop-box="hilite" hidden>
        <div class="rte-pop-title">Surlignage</div>
        <div class="rte-colors">${HILITE_COLORS.map(([c, n]) => `<button type="button" class="rte-color" data-hilite="${c}" title="${esc(n)}" style="background:${c}" tabindex="-1"></button>`).join('')}</div>
        <button type="button" class="rte-pop-item" data-hilite="transparent" tabindex="-1">${App.icon('x')} Sans surlignage</button>
      </div>
      <div class="rte-pop rte-pop-align" data-pop-box="align" hidden>
        ${ALIGNS.map(([cmd, ic, title]) => `<button type="button" class="rte-pop-item" data-cmd="${cmd}" tabindex="-1">${App.icon(ic)} ${esc(title)}</button>`).join('')}
      </div>
      <div class="rte-link" data-rte-link hidden>
        ${App.icon('link')}<input type="text" placeholder="Adresse du lien : www.exemple.fr ou nom@exemple.fr" data-link-url>
        <button type="button" class="btn btn-sm btn-primary" data-link-ok>Ajouter</button>
        <button type="button" class="btn btn-sm" data-link-cancel>Annuler</button>
      </div>
    </div>`;

  // el : zone du message ; bar : barre d'outils (facultative).
  // opts.vars = false : les variables {date}… restent du texte (édition des modèles) ; opts.html : contenu mis en forme.
  App.mountEditor = (el, text = '', bar = null, opts = {}) => {
    const withVars = opts.vars !== false;
    el.classList.add('msg-editor');
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('spellcheck', 'true');
    el.innerHTML = opts.html ? fromHtml(opts.html, withVars) : toHtml(text, withVars);
    try { document.execCommand('defaultParagraphSeparator', false, 'div'); } catch (_) { /* ignoré */ }
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('.var-date');
      if (btn) { e.preventDefault(); pickDate(btn); }
    });
    // Collage : texte seul (pas de mise en forme étrangère qui casserait le mail).
    el.addEventListener('paste', (e) => {
      e.preventDefault();
      const t = (e.clipboardData || window.clipboardData).getData('text/plain');
      document.execCommand('insertHTML', false, esc(t).replace(/\r?\n/g, '<br>'));
    });

    let flashTimer = null; // clignotement des variables non remplacées
    let saved = null; // sélection mémorisée pendant la saisie d'un lien
    const linkBox = bar?.querySelector('[data-rte-link]');
    const openLink = () => {
      if (!linkBox) return;
      const sel = getSelection();
      saved = sel.rangeCount && el.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
      const a = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('a');
      linkBox.hidden = false;
      const input = linkBox.querySelector('[data-link-url]');
      input.value = a ? a.getAttribute('href').replace(/^mailto:/, '') : '';
      input.focus();
    };
    const closeLink = () => { if (linkBox) linkBox.hidden = true; el.focus(); };
    const applyLink = () => {
      let url = linkBox.querySelector('[data-link-url]').value.trim();
      linkBox.hidden = true;
      el.focus();
      if (saved) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(saved); }
      if (!url) { document.execCommand('unlink'); return; }
      if (!/^(https?:|mailto:)/i.test(url)) url = url.includes('@') && !url.includes('/') ? 'mailto:' + url : 'https://' + url;
      if (getSelection().isCollapsed) document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url.replace(/^mailto:/, ''))}</a>`);
      else document.execCommand('createLink', false, url);
    };
    const fontSel = bar?.querySelector('[data-rte-font]');
    const sizeSel = bar?.querySelector('[data-rte-size]');
    let lastRange = null; // dernière sélection dans le message : les menus Police / Taille prennent le focus
    const refreshState = () => {
      if (!bar) return;
      const sel = getSelection();
      const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      const inside = node && el.contains(node);
      bar.querySelectorAll('[data-cmd]').forEach((b) => {
        let on = false;
        try { on = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList', 'justifyCenter', 'justifyRight', 'justifyFull'].includes(b.dataset.cmd) && document.queryCommandState(b.dataset.cmd); } catch (_) { /* ignoré */ }
        if (b.dataset.cmd === 'quote') on = inside && !!quoteOf(node);
        if (b.dataset.cmd === 'unlink') b.disabled = !(inside && node.closest('a'));
        b.classList.toggle('on', !!on);
      });
      // Alignement : le bouton montre celui du paragraphe sous le curseur.
      const cur = ALIGNS.find(([cmd]) => cmd !== 'justifyLeft' && (() => { try { return document.queryCommandState(cmd); } catch (_) { return false; } })()) || ALIGNS[0];
      const alIc = bar.querySelector('[data-align-ic]');
      if (alIc && alIc.dataset.cur !== cur[0]) { alIc.dataset.cur = cur[0]; alIc.innerHTML = App.icon(cur[1]); }
      bar.querySelector('[data-pop="align"]')?.classList.toggle('on', cur[0] !== 'justifyLeft');
      // Police et taille du texte sous le curseur (vide = celle par défaut du mail).
      if (!inside) return;
      const styled = (prop) => { for (let x = node; x && x !== el; x = x.parentElement) if (x.style?.[prop]) return x.style[prop]; return ''; };
      if (fontSel) fontSel.value = FONTS.some(([k]) => k === fontKey(styled('fontFamily'))) ? fontKey(styled('fontFamily')) : '';
      if (sizeSel) { const px = parseFloat(styled('fontSize')); sizeSel.value = String(SIZES.find(([, p]) => p === px)?.[0] || ''); }
    };
    // Police ou taille choisie : appliquée au texte sélectionné (ou au texte tapé ensuite).
    const applyFont = (cmd, value) => {
      el.focus();
      if (lastRange) { const s = getSelection(); s.removeAllRanges(); s.addRange(lastRange); }
      try { document.execCommand('styleWithCSS', false, false); } catch (_) { /* ignoré */ }
      document.execCommand(cmd, false, value);
      normalizeFonts(el);
      refreshState();
    };
    // Couleur du texte ou surlignage (en style CSS, que les messageries affichent).
    const applyColor = (cmd, value) => {
      el.focus();
      if (lastRange) { const s = getSelection(); s.removeAllRanges(); s.addRange(lastRange); }
      try { document.execCommand('styleWithCSS', false, true); } catch (_) { /* ignoré */ }
      document.execCommand(cmd, false, value);
      try { document.execCommand('styleWithCSS', false, false); } catch (_) { /* ignoré */ }
      normalizeFonts(el);
      refreshState();
    };
    // Citation : le paragraphe passe dans un bloc avec une barre à gauche (ou en sort).
    const quoteOf = (n) => { for (let x = n; x && x !== el; x = x.parentElement) if (x.tagName === 'BLOCKQUOTE' && isQuote(x)) return x; return null; };
    const toggleQuote = () => {
      const s = getSelection();
      const n = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement);
      const q = n && quoteOf(n);
      if (q) { q.replaceWith(...q.childNodes); el.dispatchEvent(new Event('input', { bubbles: true })); return; }
      document.execCommand('formatBlock', false, 'blockquote');
    };
    const popBox = (name) => bar?.querySelector(`[data-pop-box="${name}"]`);
    const closePops = () => bar?.querySelectorAll('[data-pop-box]').forEach((p) => { p.hidden = true; });
    const openPop = (b) => {
      const box = popBox(b.dataset.pop);
      const was = !box.hidden;
      closePops();
      if (was) return;
      box.hidden = false;
      // Sous le bouton, sans dépasser de la barre.
      const br = bar.getBoundingClientRect(), r = b.getBoundingClientRect();
      box.style.top = `${r.bottom - br.top + 4}px`;
      box.style.left = `${Math.max(0, Math.min(r.left - br.left, br.width - box.offsetWidth))}px`;
    };
    if (bar) document.addEventListener('mousedown', (e) => { if (bar.isConnected && !bar.contains(e.target)) closePops(); });
    fontSel?.addEventListener('change', () => { if (fontSel.value) applyFont('fontName', fontSel.value); });
    sizeSel?.addEventListener('change', () => { if (sizeSel.value) applyFont('fontSize', sizeSel.value); });
    el.addEventListener('input', () => { if (el.querySelector('font')) normalizeFonts(el); });
    document.addEventListener('selectionchange', () => {
      const s = getSelection();
      if (el.isConnected && s.rangeCount && el.contains(s.anchorNode)) lastRange = s.getRangeAt(0).cloneRange();
    });
    if (bar) {
      bar.addEventListener('mousedown', (e) => { if (e.target.closest('[data-cmd], [data-pop], [data-color], [data-hilite]')) e.preventDefault(); }); // garde la sélection
      bar.addEventListener('click', (e) => {
        const pop = e.target.closest('[data-pop]');
        if (pop) { openPop(pop); return; }
        const col = e.target.closest('[data-color]');
        if (col) {
          closePops();
          bar.querySelector('[data-swatch="color"]').style.background = col.dataset.color;
          applyColor('foreColor', col.dataset.color);
          return;
        }
        const hl = e.target.closest('[data-hilite]');
        if (hl) {
          closePops();
          if (hl.dataset.hilite !== 'transparent') bar.querySelector('[data-swatch="hilite"]').style.background = hl.dataset.hilite;
          applyColor('hiliteColor', hl.dataset.hilite);
          return;
        }
        const b = e.target.closest('[data-cmd]');
        if (b) {
          closePops();
          el.focus();
          if (lastRange && !el.contains(getSelection().anchorNode)) { const s = getSelection(); s.removeAllRanges(); s.addRange(lastRange); }
          if (b.dataset.cmd === 'link') openLink();
          else if (b.dataset.cmd === 'quote') toggleQuote();
          else document.execCommand(b.dataset.cmd, false, null);
          refreshState();
          return;
        }
        if (e.target.closest('[data-link-ok]')) applyLink();
        if (e.target.closest('[data-link-cancel]')) closeLink();
      });
      linkBox?.querySelector('[data-link-url]').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); applyLink(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLink(); }
      });
      document.addEventListener('selectionchange', () => { if (el.isConnected && el.contains(getSelection().anchorNode)) refreshState(); });
    }
    el.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'k') { e.preventDefault(); openLink(); return; }
      // Raccourcis d'alignement, comme dans Word : Ctrl + L, E, R, J.
      const al = { l: 'justifyLeft', e: 'justifyCenter', r: 'justifyRight', j: 'justifyFull' }[k];
      if (al && !e.shiftKey) { e.preventDefault(); document.execCommand(al, false, null); refreshState(); }
    });

    return {
      get: () => toText(el),
      html: () => toMailHtml(el),
      set: (t) => { el.innerHTML = toHtml(t, withVars); },
      setHtml: (h) => { el.innerHTML = fromHtml(h, withVars); },
      // Place le curseur sur la première ligne vide (juste après « Bonjour X, »).
      focusAfter() {
        el.focus();
        const blank = [...el.children].find((d, i) => i > 0 && !d.textContent.trim() && !d.querySelector('.var-date'));
        const target = blank || el.lastElementChild || el;
        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(true);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      },
      highlightMissing(on) { el.classList.toggle('has-missing', !!on); },
      // Fait clignoter deux fois, lentement et en bleu, les variables indiquées (ex. ['{objet}']),
      // ou toutes les variables restantes si aucune n'est indiquée.
      flashVars(names) {
        const want = new Set(names && names.length ? names : App.missingVars(toText(el)));
        const ranges = [];
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          for (const m of n.nodeValue.matchAll(/\{[^}\s]+\}/g)) {
            if (!want.has(m[0])) continue;
            const r = document.createRange();
            r.setStart(n, m.index);
            r.setEnd(n, m.index + m[0].length);
            ranges.push(r);
          }
        }
        const btns = [...el.querySelectorAll('[data-var]')].filter((b) => want.has(`{${b.dataset.var}}`));
        if (!ranges.length && !btns.length) return;
        // Fait défiler le message jusqu'à la première variable concernée.
        const tops = [...ranges.map((r) => r.getBoundingClientRect().top), ...btns.map((b) => b.getBoundingClientRect().top)];
        const box = el.getBoundingClientRect();
        const first = Math.min(...tops);
        if (first < box.top || first > box.bottom - 30) el.scrollTop += first - box.top - 40;

        clearTimeout(flashTimer);
        const hl = typeof Highlight === 'function' && CSS.highlights ? new Highlight(...ranges) : null;
        const show = (on) => {
          if (hl) { if (on) CSS.highlights.set('var-flash', hl); else CSS.highlights.delete('var-flash'); }
          btns.forEach((b) => b.classList.toggle('var-flash', on));
        };
        // Allumé 700 ms, éteint 450 ms, allumé 700 ms, puis éteint.
        const steps = [[0, true], [700, false], [1150, true], [1850, false]];
        let i = 0;
        const next = () => {
          show(steps[i][1]);
          i += 1;
          if (i < steps.length) flashTimer = setTimeout(next, steps[i][0] - steps[i - 1][0]);
        };
        next();
      },
    };
  };

  App.missingVars = (text) => [...new Set(String(text).match(/\{[^}\s]+\}/g) || [])];
})();

// Test automatique : police et taille appliquées au texte sélectionné, et gardées dans le mail envoyé.
(function () {
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['police et taille du texte', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:20px;top:20px;width:600px;background:#fff;z-index:9999';
    box.innerHTML = App.editorToolbarHtml() + '<div data-ed></div>';
    document.body.appendChild(box);
    try {
      const ed = App.mountEditor(box.querySelector('[data-ed]'), 'Bonjour Madame Roux', box.querySelector('[data-rte-bar]'));
      const area = box.querySelector('[data-ed]');
      const pick = (word) => {
        const w = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
        let t = w.nextNode();
        while (t && !t.nodeValue.includes(word)) t = w.nextNode();
        const r = document.createRange();
        const i = t.nodeValue.indexOf(word);
        r.setStart(t, i); r.setEnd(t, i + word.length);
        area.focus();
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      };
      pick('Madame');
      await wait(50);
      const size = box.querySelector('[data-rte-size]');
      size.value = '6';
      size.dispatchEvent(new Event('change'));
      pick('Roux');
      await wait(50);
      const font = box.querySelector('[data-rte-font]');
      font.value = 'georgia';
      font.dispatchEvent(new Event('change'));
      await wait(50);
      const html = ed.html();
      if (!/font-size:24px[^"]*">Madame/.test(html)) throw new Error('la taille n’est pas appliquée : ' + html);
      if (!/font-family:Georgia[^"]*">Roux/.test(html)) throw new Error('la police n’est pas appliquée : ' + html);
      if (area.querySelector('font')) throw new Error('des balises <font> restent dans le message');
      pick('Madame');
      await wait(80);
      if (size.value !== '6') throw new Error('le menu Taille n’affiche pas la taille du texte sélectionné');
      // Couleur, surlignage, alignement, citation, retrait et ligne : gardés dans le mail.
      const bar = box.querySelector('[data-rte-bar]');
      const click = (sel) => { const b = bar.querySelector(sel); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); b.click(); };
      pick('Roux');
      click('[data-pop="color"]');
      if (bar.querySelector('[data-pop-box="color"]').hidden) throw new Error('la palette de couleurs ne s’ouvre pas');
      click('[data-color="#c0392b"]');
      pick('Bonjour');
      click('[data-pop="hilite"]');
      click('[data-hilite="#fff59d"]');
      await wait(30);
      let out = ed.html();
      if (!/color:#c0392b[^"]*">[^<]*Roux|color:#c0392b/.test(out)) throw new Error('la couleur du texte n’est pas gardée : ' + out);
      if (!/background-color:#fff59d/.test(out)) throw new Error('le surlignage n’est pas gardé : ' + out);
      pick('Bonjour');
      click('[data-pop="align"]');
      click('[data-pop-box="align"] [data-cmd="justifyCenter"]');
      await wait(30);
      if (!/text-align:center/.test(ed.html())) throw new Error('le centrage n’est pas gardé : ' + ed.html());
      if (!bar.querySelector('[data-pop="align"]').classList.contains('on')) throw new Error('le bouton d’alignement ne montre pas le centrage');
      ed.set('Ligne 1\nLigne 2\nLigne 3');
      pick('Ligne 1'); click('[data-cmd="quote"]');
      pick('Ligne 2'); click('[data-cmd="indent"]');
      pick('Ligne 3'); click('[data-cmd="insertHorizontalRule"]');
      await wait(30);
      out = ed.html();
      if (!/border-left:3px solid[^>]*>(<div>)?Ligne 1/.test(out)) throw new Error('la citation n’est pas gardée : ' + out);
      if (!/margin:0 0 0 40px[^>]*>(<div>)?Ligne 2/.test(out)) throw new Error('le retrait n’est pas gardé : ' + out);
      if (!/<hr>/.test(out)) throw new Error('la ligne de séparation n’est pas gardée : ' + out);
      // Relu tel quel (modèles, notes) : rien ne se perd.
      if (ed.setHtml(out), ed.html() !== out) throw new Error('la mise en forme change quand on la relit : ' + ed.html());
    } finally { box.remove(); }
  }]);
})();
