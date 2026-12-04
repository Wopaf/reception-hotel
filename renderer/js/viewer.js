/* Visionneur de pièces jointes, par-dessus la page : PDF, images et textes.
   Le fichier reste en mémoire, dans un cadre isolé (renderer/vendor/viewer.js) ; ici, seulement la barre de boutons. */
(function () {
  const { esc } = App;
  let cur = null; // visionneur ouvert

  App.closeViewer = () => {
    if (!cur) return;
    const v = cur;
    cur = null;
    v.seq++;
    v.el.remove();
    window.removeEventListener('message', v.onMessage);
    window.removeEventListener('keydown', v.onKey, true);
    if (v.id) App.call('preview:close', v.id).catch(() => {});
    v.back?.focus?.();
  };

  // names : pièces jointes du mail ; index : celle à afficher d'abord.
  App.viewAttachments = (kind, mailId, names, index = 0) => {
    App.closeViewer();
    const el = document.createElement('div');
    el.className = 'viewer';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Pièce jointe');
    const btn = (id, icon, title) => `<button type="button" class="icon-btn" data-v="${id}" title="${title}" aria-label="${title}">${App.icon(icon)}</button>`;
    el.innerHTML = `
      <div class="viewer-bar">
        <span class="viewer-ico"></span><span class="viewer-name ellipsis"></span><span class="viewer-n"></span>
        <span class="spacer"></span>
        <span class="viewer-tools"><span class="viewer-page"></span>${btn('out', 'zoom-out', 'Réduire')}<span class="viewer-zoom"></span>${btn('in', 'zoom-in', 'Agrandir')}${btn('fit', 'move-horizontal', 'Ajuster à la fenêtre')}${btn('rotate', 'rotate-cw', 'Tourner')}</span>
        ${btn('close', 'x', 'Fermer (Échap)')}
      </div>
      <div class="viewer-body">
        <div class="viewer-stage"></div>
        ${names.length > 1 ? `<button type="button" class="viewer-nav prev" data-v="prev" title="Pièce jointe précédente" aria-label="Pièce jointe précédente">${App.icon('chevron-left')}</button>
        <button type="button" class="viewer-nav next" data-v="next" title="Pièce jointe suivante" aria-label="Pièce jointe suivante">${App.icon('chevron-right')}</button>` : ''}
      </div>`;
    const $ = (s) => el.querySelector(s);
    el.addEventListener('click', (e) => { if (e.target === el) App.closeViewer(); }); // clic dans la marge
    const stage = $('.viewer-stage');
    const tools = $('.viewer-tools');
    const v = { el, seq: 0, id: '', back: document.activeElement };
    let frame = null;
    let i = index;

    const fail = (text) => {
      tools.hidden = true;
      stage.innerHTML = `<div class="viewer-msg">${App.icon('file')}<b>Aperçu impossible</b><span>${esc(text)}</span></div>`;
      frame = null;
    };
    const show = async (n) => {
      i = n;
      const seq = ++v.seq;
      const old = v.id;
      v.id = '';
      frame = null;
      if (old) App.call('preview:close', old).catch(() => {});
      $('.viewer-ico').innerHTML = App.icon(App.fileIcon(names[i]));
      $('.viewer-name').textContent = names[i];
      $('.viewer-n').textContent = names.length > 1 ? `${i + 1} sur ${names.length}` : '';
      for (const [k, off] of [['prev', i === 0], ['next', i === names.length - 1]]) { const b = $(`[data-v="${k}"]`); if (b) b.disabled = off; }
      tools.hidden = true;
      stage.innerHTML = '<div class="viewer-msg"><div class="spinner"></div></div>';
      try {
        const r = await App.call('att:open', kind, mailId, i, names[i]);
        if (seq !== v.seq) { if (r) App.call('preview:close', r.id).catch(() => {}); return; } // fermé ou changé entre-temps
        if (!r) return App.closeViewer(); // session verrouillée
        v.id = r.id;
        frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts'); // isolé : ni application, ni téléchargement, ni fenêtre
        frame.setAttribute('referrerpolicy', 'no-referrer');
        frame.title = names[i];
        frame.src = `apercu://lecteur/viewer.html#${r.id}/${r.kind}`;
        stage.append(frame);
        $('.viewer-page').hidden = r.kind !== 'pdf';
        $('[data-v="rotate"]').hidden = r.kind === 'text';
      } catch (err) { if (seq === v.seq) fail(err.message); }
    };
    const step = (d) => { if (names[i + d] !== undefined) show(i + d); };

    v.onMessage = (e) => {
      if (!frame || e.source !== frame.contentWindow || e.data?.apercu !== v.id) return;
      const m = e.data;
      if (m.type === 'ready') { stage.querySelector('.viewer-msg')?.remove(); frame.classList.add('ready'); tools.hidden = false; frame.focus(); }
      if (m.type === 'error') fail(String(m.text || ''));
      if (m.type === 'key') onKey(String(m.key));
      if (m.type === 'state') {
        $('.viewer-zoom').textContent = `${Math.round(Number(m.scale) * 100)} %`;
        $('.viewer-page').textContent = `Page ${Number(m.page)} / ${Number(m.pages)}`;
      }
    };
    const onKey = (key) => {
      if (key === 'Escape') App.closeViewer();
      else if (key === 'ArrowLeft') step(-1);
      else if (key === 'ArrowRight') step(1);
      else return false;
      return true;
    };
    v.onKey = (e) => {
      if (App.$('#auth') || e.target.closest?.('.rem-alerts')) return;
      if (onKey(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]')?.dataset.v;
      if (b === 'close') App.closeViewer();
      else if (b === 'prev') step(-1);
      else if (b === 'next') step(1);
      else if (b && frame) frame.contentWindow.postMessage({ cmd: b }, '*');
    });
    window.addEventListener('message', v.onMessage);
    window.addEventListener('keydown', v.onKey, true);
    document.body.appendChild(el);
    cur = v;
    $('[data-v="close"]').focus();
    show(i);
  };
})();
