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

  // Version texte (pour vérifier les variables et pour la partie « texte brut » du mail).
  function toText(root) {
    let s = '';
    const walk = (node, list) => {
      node.childNodes.forEach((n) => {
        if (n.nodeType === Node.TEXT_NODE) { s += n.nodeValue.replace(/ /g, ' '); return; }
        if (n.nodeType !== Node.ELEMENT_NODE) return;
        if (n.dataset.var) { s += `{${n.dataset.var}}`; return; }
        if (n.tagName === 'BR') { s += '\n'; return; }
        const block = BLOCK.has(n.tagName);
        if (block && s && !s.endsWith('\n')) s += '\n';
        if (n.tagName === 'LI') s += list && list.type === 'OL' ? `${++list.i}. ` : '• ';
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
  // souligné, barré, listes et liens (tout le reste est retiré).
  function toMailHtml(root) {
    const walk = (node) => {
      let h = '';
      node.childNodes.forEach((n) => {
        if (n.nodeType === Node.TEXT_NODE) { h += esc(n.nodeValue.replace(/ /g, ' ')).replace(/ {2}/g, ' &nbsp;'); return; }
        if (n.nodeType !== Node.ELEMENT_NODE) return;
        if (n.dataset.var) { h += `{${esc(n.dataset.var)}}`; return; }
        const t = n.tagName;
        if (t === 'BR') { h += '<br>'; return; }
        const inner = walk(n);
        if (INLINE_TAG[t]) { h += inner ? `<${INLINE_TAG[t]}>${inner}</${INLINE_TAG[t]}>` : ''; return; }
        if (t === 'A') { const href = safeHref(n.getAttribute('href')); h += href ? `<a href="${esc(href)}">${inner}</a>` : inner; return; }
        if (t === 'UL' || t === 'OL') { h += `<${t.toLowerCase()}>${inner}</${t.toLowerCase()}>`; return; }
        if (t === 'LI') { h += `<li>${inner}</li>`; return; }
        if (BLOCK.has(t)) { h += `<div>${inner || '<br>'}</div>`; return; }
        // Balise de style (font, span…) : on ne garde que le gras / italique éventuels.
        const st = n.style || {};
        let x = inner;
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
  const TOOLS = [
    ['bold', 'bold', 'Gras (Ctrl + B)'],
    ['italic', 'italic', 'Italique (Ctrl + I)'],
    ['underline', 'underline', 'Souligné (Ctrl + U)'],
    ['strikeThrough', 'strikethrough', 'Barré'],
    '|',
    ['insertUnorderedList', 'list', 'Liste à puces'],
    ['insertOrderedList', 'list-ordered', 'Liste numérotée'],
    ['outdent', 'indent-decrease', 'Diminuer le retrait'],
    ['indent', 'indent-increase', 'Augmenter le retrait'],
    '|',
    ['link', 'link', 'Lien (Ctrl + K)'],
    ['removeFormat', 'remove-formatting', 'Effacer la mise en forme'],
    '|',
    ['undo', 'undo-2', 'Annuler (Ctrl + Z)'],
    ['redo', 'redo-2', 'Rétablir (Ctrl + Y)'],
  ];
  App.editorToolbarHtml = () => `
    <div class="rte-bar" data-rte-bar>
      ${TOOLS.map((t) => (t === '|' ? '<span class="rte-sep"></span>' : `<button type="button" class="rte-btn" data-cmd="${t[0]}" title="${esc(t[2])}" tabindex="-1">${App.icon(t[1])}</button>`)).join('')}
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
    const refreshState = () => {
      if (!bar) return;
      bar.querySelectorAll('[data-cmd]').forEach((b) => {
        let on = false;
        try { on = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'].includes(b.dataset.cmd) && document.queryCommandState(b.dataset.cmd); } catch (_) { /* ignoré */ }
        b.classList.toggle('on', !!on);
      });
    };
    if (bar) {
      bar.addEventListener('mousedown', (e) => { if (e.target.closest('[data-cmd]')) e.preventDefault(); }); // garde la sélection
      bar.addEventListener('click', (e) => {
        const b = e.target.closest('[data-cmd]');
        if (b) {
          el.focus();
          if (b.dataset.cmd === 'link') openLink();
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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openLink(); }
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
