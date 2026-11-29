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
  // Texte d'un modèle avec les variables connues remplies ; les autres ({arrivee}…) restent à compléter.
  // Variables dans la version mise en forme : valeurs protégées, retours à la ligne en <br>.
  const fillHtml = (str, vals) => String(str || '').replace(/\{([\wÀ-ſ]+)\}/g, (all, k) => (vals[k] ? esc(vals[k]).replace(/\r?\n/g, '<br>') : all));
  App.templateText = (tpl, vals = {}) => {
    const all = { ...Object.fromEntries(Object.entries(AUTO).map(([k, f]) => [k, f()])), ...vals };
    return { subject: fill(tpl.subject, all), body: fill(tpl.body, all), html: tpl.html ? fillHtml(tpl.html, all) : '' };
  };

  // Fenêtre de création / modification d'un modèle : même éditeur que pour écrire un mail
  // (gras, italique, souligné, barré, listes, retraits, liens). Le texte simple est gardé à côté
  // pour la recherche, la copie et l'ouverture dans la messagerie.
  async function editTemplate(t = {}) {
    let editor;
    const saved = await App.modal({
      title: t.id ? 'Modifier le modèle' : 'Nouveau modèle', wide: true, cls: 'tpl-modal',
      html: `
        <div class="form">
          <label class="field"><span>Nom du modèle</span><input type="text" data-t="name" value="${esc(t.name || '')}" required></label>
          <label class="field"><span>Rubrique</span><input type="text" data-t="group" value="${esc(t.group || '')}" placeholder="Ex. : Réservations"></label>
          <label class="field full"><span>Objet du mail</span><input type="text" data-t="subject" value="${esc(t.subject || '')}"></label>
          <div class="field full"><span>Texte</span>
            <div class="tpl-rte">${App.editorToolbarHtml()}<div data-t="body"></div></div>
            <p class="hint">Variables possibles : {nom}, {arrivee}, {depart}, {chambre}… n'importe quel mot entre accolades. Remplies automatiquement : {signature}, {date_du_jour}, {hotel}, {moi}.</p>
          </div>
        </div>`,
      onOpen(body) {
        editor = App.mountEditor(body.querySelector('[data-t="body"]'), t.body || '', body.querySelector('[data-rte-bar]'), { vars: false, html: t.html || '' });
      },
      async onSubmit(body) {
        const val = (k) => body.querySelector(`[data-t="${k}"]`).value.trim();
        const text = editor.get().trim();
        if (!text) { App.toast('Le texte du modèle est vide', 'error'); return false; }
        return App.db.upsert('templates', { ...t, name: val('name'), group: val('group'), subject: val('subject'), body: text, html: editor.html() });
      },
    });
    if (saved) App.refresh();
  }
  App.signature = () => AUTO.signature();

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


  App.register('templates', {
    title: 'Modèles de réponses', icon: 'file-text', parent: 'settings',
    async render(el) {
      const all = (await App.db.list('templates')).filter((t) => App.match(state.q, t.name, t.group, t.body, t.subject));
      const groups = {};
      for (const t of all.sort((a, b) => a.name.localeCompare(b.name))) (groups[t.group || 'Divers'] ||= []).push(t);
      el.innerHTML = `
        <div class="toolbar">
          <button class="btn" data-back title="Retour aux paramètres">${App.icon('arrow-left')} Paramètres</button>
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
              <div class="small muted tpl-preview ${t.html ? '' : 'pre'}">${t.html ? App.safeRichHtml(t.html) : esc(t.body)}</div>
              <div class="row" style="margin-top:10px"><button class="btn btn-sm btn-primary" data-use>Utiliser</button><button class="btn btn-sm" data-copy>Copier tel quel</button></div>
            </div>`).join('')}</div>`).join('') || '<div class="empty card">Aucun modèle.</div>'}`;

      el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; App.refresh(); }, 300));
      el.querySelector('[data-back]').addEventListener('click', () => App.openSettings('replies'));
      el.querySelector('[data-new]').addEventListener('click', () => editTemplate());
      el.addEventListener('click', async (e) => {
        const card = e.target.closest('[data-id]');
        if (!card) return;
        const t = all.find((x) => x.id === card.dataset.id);
        if (e.target.closest('[data-use]')) App.useTemplate({}, t.id);
        else if (e.target.closest('[data-copy]')) App.copy(t.body);
        else if (e.target.closest('[data-edit]')) editTemplate(t);
        else if (e.target.closest('[data-del]')) {
          if (await App.confirm(`Supprimer le modèle « ${t.name} » ?`)) { await App.db.remove('templates', t.id); App.refresh(); }
        }
      });
    },
  });

  // Test automatique : un modèle écrit avec du gras garde sa mise en forme, à l'enregistrement et dans un mail.
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['modèle mis en forme', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('templates');
    App.$('#view [data-new]').click();
    await wait(200);
    const m = App.$('.tpl-modal');
    if (!m || !m.querySelector('[data-rte-bar] [data-cmd="bold"]')) throw new Error('l’éditeur des modèles n’a pas la barre de mise en forme');
    m.querySelector('[data-t="name"]').value = 'Test gras';
    const ed = m.querySelector('.msg-editor');
    ed.innerHTML = '<div>Bonjour {nom}, <b>parking gratuit</b> le {date}</div>';
    if (ed.querySelector('.var-date')) throw new Error('la variable {date} devient un bouton dans le modèle');
    console.log('SHOT template-editor');
    await wait(500);
    m.querySelector('[type=submit]').click();
    await wait(300);
    const t = (await App.db.list('templates')).find((x) => x.name === 'Test gras');
    if (!t || !/<b>parking gratuit<\/b>/.test(t.html || '')) throw new Error('le gras n’est pas enregistré');
    if (!/parking gratuit/.test(t.body)) throw new Error('la version texte du modèle manque');
    const filled = App.templateText(t, { nom: 'Marie <test>' });
    if (!/Bonjour Marie &lt;test&gt;/.test(filled.html)) throw new Error('les variables ne sont pas remplies (ou pas protégées) dans la version mise en forme');
    if (!App.$('#view .tpl-preview b')) throw new Error('l’aperçu du modèle perd le gras');
    await App.db.remove('templates', t.id);
  }]);

  // ---------- Infos clients (FAQ) ----------
  const faqState = { q: '' };
  const FAQ_FIELDS = [
    { name: 'question', label: 'Question / sujet', required: true, full: true, placeholder: 'Ex. : Où se garer ?' },
    { name: 'answer', label: 'Réponse', type: 'textarea', rows: 6, required: true },
  ];
  App.register('faq', {
    title: 'Infos clients', icon: 'lightbulb',
    async render(el) {
      // Recherche sur la question / le sujet, tolérante aux fautes de frappe ; les plus proches d'abord.
      const all = (await App.db.list('faq'))
        .map((f) => ({ f, score: App.fuzzyScore(faqState.q, f.question) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.f.question.localeCompare(b.f.question))
        .map((x) => x.f);
      el.innerHTML = `
        <div class="toolbar">
          <input type="search" class="search" style="min-width:380px" placeholder="Une question de client ? Tapez un mot du sujet : parking, wifi, musée…" value="${esc(faqState.q)}" data-q>
          <span class="spacer"></span>
          <button class="btn btn-primary" data-new>+ Ajouter une info</button>
        </div>
        <div class="grid grid-2">${all.map((f) => `
          <div class="card" data-id="${f.id}">
            <div class="card-head"><h3>${esc(f.question)}</h3>
              <div class="nowrap"><button class="icon-btn" data-copy title="Copier la réponse">${App.icon('copy')}</button><button class="icon-btn" data-edit title="Modifier">${App.icon('pencil')}</button><button class="icon-btn" data-del title="Supprimer">${App.icon('trash-2')}</button></div></div>
            <div class="pre">${esc(f.answer)}</div>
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
          if (await App.formModal({ title: 'Modifier', fields: FAQ_FIELDS, values: f, onSave: ({ tags, ...v }) => App.db.upsert('faq', { ...v, tags: '' }) })) App.refresh();
        } else if (e.target.closest('[data-del]')) {
          if (await App.confirm('Supprimer cette info ?')) { await App.db.remove('faq', f.id); App.refresh(); }
        }
      });
    },
    async selftest() {
      // Tolérance aux fautes : « wiffi » trouve « Code wifi ? », « petit dejeuné » trouve le petit-déjeuner.
      for (const [q, want] of [['wiffi', /wifi/i], ['petit dejeuné', /petit-déjeuner/i], ['code wi', /wifi/i]]) {
        faqState.q = q;
        await App.refresh();
        if (!want.test(App.$('#view .grid').textContent)) throw new Error(`la recherche « ${q} » ne trouve rien`);
      }
      faqState.q = 'zzzz';
      await App.refresh();
      if (App.$('#view .grid [data-id]')) throw new Error('la recherche trouve des infos qui ne correspondent pas');
      faqState.q = '';
      await App.refresh();
    },
  });
})();
