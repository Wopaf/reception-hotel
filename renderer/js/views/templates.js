/* Modèles de réponses avec variables {nom}, {arrivee}… et fiche d'infos clients (FAQ). */
(function () {
  const { esc } = App;
  const state = { q: '' };
  const AUTO = {
    signature: () => App.settings.signature || `La réception${App.settings.hotelName ? '\n' + App.settings.hotelName : ''}`,
    date_du_jour: () => new Date().toLocaleDateString('fr-FR'),
    hotel: () => App.settings.hotelName || '',
    moi: () => App.me(),
  };

  const varsOf = (tpl) => [...new Set([...(`${tpl.subject || ''} ${tpl.body || ''}`).matchAll(/\{([\wÀ-ſ]+)\}/g)].map((m) => m[1]))];
  const fill = (str, vals) => String(str || '').replace(/\{([\wÀ-ſ]+)\}/g, (all, k) => (vals[k] ? vals[k] : all));

  // Ouvre l'assistant : choix du modèle, saisie des variables, puis copie ou envoi vers la messagerie.
  App.useTemplate = async (prefill = {}, templateId) => {
    const templates = await App.db.list('templates');
    if (!templates.length) return App.toast('Aucun modèle : créez-en un dans « Modèles de réponses »', 'error');
    let current = templates.find((t) => t.id === templateId) || templates[0];
    let vals = {};

    const varsHtml = () => {
      const vars = varsOf(current);
      return vars.map((v) => {
        const preset = vals[v] ?? (AUTO[v] ? AUTO[v]() : prefill[v] || '');
        vals[v] = preset;
        return `<label class="field"><span>{${esc(v)}}</span>${v === 'signature'
          ? `<textarea data-var="${esc(v)}" rows="2">${esc(preset)}</textarea>`
          : `<input type="text" data-var="${esc(v)}" value="${esc(preset)}">`}</label>`;
      }).join('') || '<p class="muted small full">Ce modèle n\'a pas de variable.</p>';
    };

    await App.modal({
      title: 'Utiliser un modèle', wide: true, submitLabel: 'Copier le texte',
      html: `
        <div class="form">
          <label class="field full"><span>Modèle</span><select data-tpl>${templates.map((t) => `<option value="${t.id}" ${t.id === current.id ? 'selected' : ''}>${esc(t.group ? t.group + ' — ' : '')}${esc(t.name)}</option>`).join('')}</select></label>
        </div>
        <div class="form" data-vars style="margin-top:12px">${varsHtml()}</div>
        <div class="form" style="margin-top:12px">
          <label class="field full"><span>Objet</span><input type="text" data-subject></label>
          <label class="field full"><span>Texte (modifiable avant de copier)</span><textarea data-out rows="10"></textarea></label>
          <label class="field"><span>Destinataire</span><input type="email" data-to value="${esc(prefill.email || '')}" placeholder="client@exemple.com"></label>
          <div class="field" style="justify-content:flex-end"><button type="button" class="btn" data-mailto>${App.icon('send')} Ouvrir dans la messagerie</button></div>
        </div>`,
      onOpen(body) {
        const render = () => {
          body.querySelector('[data-subject]').value = prefill.subject || fill(current.subject, vals);
          body.querySelector('[data-out]').value = fill(current.body, vals);
        };
        render();
        body.querySelector('[data-tpl]').addEventListener('change', (e) => {
          current = templates.find((t) => t.id === e.target.value);
          body.querySelector('[data-vars]').innerHTML = varsHtml();
          render();
        });
        body.querySelector('[data-vars]').addEventListener('input', (e) => {
          if (!e.target.dataset.var) return;
          vals[e.target.dataset.var] = e.target.value;
          render();
        });
        body.querySelector('[data-mailto]').addEventListener('click', () => {
          const to = body.querySelector('[data-to]').value.trim();
          const subject = body.querySelector('[data-subject]').value;
          const text = body.querySelector('[data-out]').value;
          navigator.clipboard.writeText(text);
          App.call('open:external', `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text.slice(0, 1800))}`);
          App.toast('Messagerie ouverte (le texte est aussi copié)', 'ok');
        });
      },
      onSubmit: async (body) => { await App.copy(body.querySelector('[data-out]').value); },
    });
  };

  const FIELDS = [
    { name: 'name', label: 'Nom du modèle', required: true },
    { name: 'group', label: 'Rubrique', placeholder: 'Ex. : Réservations' },
    { name: 'subject', label: 'Objet du mail', full: true },
    { name: 'body', label: 'Texte', type: 'textarea', rows: 12, required: true,
      hint: 'Variables possibles : {nom}, {arrivee}, {depart}, {chambre}… n\'importe quel mot entre accolades. Remplies automatiquement : {signature}, {date_du_jour}, {hotel}, {moi}.' },
  ];

  App.register('templates', {
    title: 'Modèles de réponses', icon: 'file-text',
    async render(el) {
      const all = (await App.db.list('templates')).filter((t) => App.match(state.q, t.name, t.group, t.body, t.subject));
      const groups = {};
      for (const t of all.sort((a, b) => a.name.localeCompare(b.name))) (groups[t.group || 'Divers'] ||= []).push(t);
      el.innerHTML = `
        <div class="toolbar">
          <input type="search" class="search" placeholder="Rechercher un modèle" value="${esc(state.q)}" data-q>
          <span class="spacer"></span>
          <button class="btn btn-primary" data-new>+ Nouveau modèle</button>
        </div>
        ${Object.keys(groups).sort().map((g) => `
          <h3 class="muted" style="margin:18px 0 8px">${esc(g)}</h3>
          <div class="grid grid-3">${groups[g].map((t) => `
            <div class="card" data-id="${t.id}" style="display:flex;flex-direction:column">
              <div class="card-head"><h3>${esc(t.name)}</h3>
                <div class="nowrap"><button class="icon-btn" data-edit title="Modifier">${App.icon('pencil')}</button><button class="icon-btn" data-del title="Supprimer">${App.icon('trash-2')}</button></div></div>
              <div class="small muted pre" style="flex:1;max-height:110px;overflow:hidden">${esc(t.body)}</div>
              <div class="row" style="margin-top:10px"><button class="btn btn-sm btn-primary" data-use>Utiliser</button><button class="btn btn-sm" data-copy>Copier tel quel</button></div>
            </div>`).join('')}</div>`).join('') || '<div class="empty card">Aucun modèle.</div>'}`;

      el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; App.refresh(); }, 300));
      el.querySelector('[data-new]').addEventListener('click', async () => {
        if (await App.formModal({ title: 'Nouveau modèle', fields: FIELDS, wide: true, onSave: (v) => App.db.upsert('templates', v) })) App.refresh();
      });
      el.addEventListener('click', async (e) => {
        const card = e.target.closest('[data-id]');
        if (!card) return;
        const t = all.find((x) => x.id === card.dataset.id);
        if (e.target.closest('[data-use]')) App.useTemplate({}, t.id);
        else if (e.target.closest('[data-copy]')) App.copy(t.body);
        else if (e.target.closest('[data-edit]')) {
          if (await App.formModal({ title: 'Modifier le modèle', fields: FIELDS, values: t, wide: true, onSave: (v) => App.db.upsert('templates', v) })) App.refresh();
        } else if (e.target.closest('[data-del]')) {
          if (await App.confirm(`Supprimer le modèle « ${t.name} » ?`)) { await App.db.remove('templates', t.id); App.refresh(); }
        }
      });
    },
  });

  // ---------- Infos clients (FAQ) ----------
  const faqState = { q: '' };
  const FAQ_FIELDS = [
    { name: 'question', label: 'Question / sujet', required: true, full: true, placeholder: 'Ex. : Où se garer ?' },
    { name: 'answer', label: 'Réponse', type: 'textarea', rows: 6, required: true },
    { name: 'tags', label: 'Mots-clés (pour la recherche)', full: true, placeholder: 'Ex. : parking voiture stationnement' },
  ];
  App.register('faq', {
    title: 'Infos clients', icon: 'lightbulb',
    async render(el) {
      const all = (await App.db.list('faq')).filter((f) => App.match(faqState.q, f.question, f.answer, f.tags))
        .sort((a, b) => a.question.localeCompare(b.question));
      el.innerHTML = `
        <div class="toolbar">
          <input type="search" class="search" style="min-width:380px" placeholder="Une question de client ? Tapez un mot : parking, wifi, musée…" value="${esc(faqState.q)}" data-q>
          <span class="spacer"></span>
          <button class="btn btn-primary" data-new>+ Ajouter une info</button>
        </div>
        <div class="grid grid-2">${all.map((f) => `
          <div class="card" data-id="${f.id}">
            <div class="card-head"><h3>${esc(f.question)}</h3>
              <div class="nowrap"><button class="icon-btn" data-copy title="Copier la réponse">${App.icon('copy')}</button><button class="icon-btn" data-edit title="Modifier">${App.icon('pencil')}</button><button class="icon-btn" data-del title="Supprimer">${App.icon('trash-2')}</button></div></div>
            <div class="pre">${esc(f.answer)}</div>
            ${f.tags ? `<div class="small muted" style="margin-top:8px">${esc(f.tags)}</div>` : ''}
          </div>`).join('') || '<div class="empty card" style="grid-column:1/-1">Aucune info trouvée.</div>'}</div>`;
      const q = el.querySelector('[data-q]');
      q.addEventListener('input', App.debounce((e) => { faqState.q = e.target.value; App.refresh().then(() => { const n = App.$('#view [data-q]'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 300));
      el.querySelector('[data-new]').addEventListener('click', async () => {
        if (await App.formModal({ title: 'Nouvelle info', fields: FAQ_FIELDS, onSave: (v) => App.db.upsert('faq', v) })) App.refresh();
      });
      el.addEventListener('click', async (e) => {
        const card = e.target.closest('[data-id]');
        if (!card) return;
        const f = all.find((x) => x.id === card.dataset.id);
        if (e.target.closest('[data-copy]')) App.copy(f.answer);
        else if (e.target.closest('[data-edit]')) {
          if (await App.formModal({ title: 'Modifier', fields: FAQ_FIELDS, values: f, onSave: (v) => App.db.upsert('faq', v) })) App.refresh();
        } else if (e.target.closest('[data-del]')) {
          if (await App.confirm('Supprimer cette info ?')) { await App.db.remove('faq', f.id); App.refresh(); }
        }
      });
    },
  });
})();
