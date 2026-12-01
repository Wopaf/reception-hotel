/* Dossiers clients : un dossier par client, avec l'historique complet des échanges.
   Même disposition que la page Mails : clients à gauche, mails du dossier au milieu, mail ouvert à droite. */
(function () {
  const { esc } = App;
  const state = { q: '', selected: null, entry: null };

  const initials = (name) => String(name || '?').split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const sorted = (c) => [...(c.entries || [])].sort((a, b) => (a.date < b.date ? 1 : -1));

  // Ouvre un dossier précis (ex. depuis le menu « ⋯ » d'un mail).
  App.openClient = (id) => { state.selected = id; state.entry = null; state.q = ''; return App.go('clients'); };

  // ---------- Colonne de gauche : les clients ----------
  function sideHtml(all) {
    const items = all.filter((c) => App.match(state.q, c.name, ...(c.emails || []), c.notes));
    return `
      <button type="button" class="btn mbox-sync" data-new>${App.icon('folder-plus')} Nouveau dossier</button>
      <label class="mlist-search side-search">${App.icon('search')}<input type="search" placeholder="Rechercher un client" value="${esc(state.q)}" data-q></label>
      <div class="mbox-group">Clients <span>${all.length}</span></div>
      <div data-clients>${clientsHtml(items)}</div>`;
  }
  function clientsHtml(items) {
    if (!items.length) return `<div class="side-empty">${state.q ? 'Aucun client ne correspond.' : 'Aucun dossier pour l’instant.<br>Créez-en un ici, ou depuis un mail avec le menu « ⋯ » → « Créer un dossier client ».'}</div>`;
    return items.map((c) => `
      <div class="mbox-item client-row ${c.id === state.selected ? 'on' : ''}" data-id="${esc(c.id)}" title="${esc((c.emails || []).join(', '))}" role="button" tabindex="0">
        ${App.avatarHtml ? App.avatarHtml(c.name, (c.emails || [])[0], 'avatar-sm') : `<span class="client-avatar sm">${esc(initials(c.name))}</span>`}
        <span class="grow ellipsis">${esc(c.name)}</span>
        <button type="button" class="client-more" data-more title="Actions du dossier">${App.icon('ellipsis')}</button>
      </div>`).join('');
  }

  // ---------- Colonne du milieu : les mails du dossier ----------
  function listHtml(c) {
    if (!c) return '<div class="empty">Choisissez un client à gauche pour voir l’historique de vos échanges.</div>';
    const entries = sorted(c);
    const nIn = entries.filter((e) => e.dir === 'in').length;
    return `
      <div class="mlist-head">
        <div class="mlist-title">
          <h2 class="ellipsis">${esc(c.name)}</h2>
        </div>
        <div class="small muted ellipsis">${esc((c.emails || []).join(', ') || 'Pas d’adresse mail')} · ${entries.length} mail${entries.length > 1 ? 's' : ''} (${nIn} reçu${nIn > 1 ? 's' : ''}, ${entries.length - nIn} envoyé${entries.length - nIn > 1 ? 's' : ''})</div>
        ${c.notes ? `<div class="client-notes"><span>${esc(c.notes)}</span></div>` : ''}
      </div>
      <div class="mail-list conv-list" data-list>
        ${entries.length ? [...entries].reverse().map((e) => `${e.note?.text ? `
          <div class="conv-note ${e.dir === 'in' ? 'in' : 'out'}" data-note-entry="${esc(e.id)}" title="Note interne, visible seulement par l'équipe">
            <div class="grow"><div class="conv-note-text">${esc(e.note.text)}</div>
              <div class="conv-note-meta">${e.note.by ? esc(e.note.by) + ' · ' : ''}${App.fmtShort(e.note.at)}</div></div>
            <button type="button" class="icon-btn" data-note-edit title="Modifier la note">${App.icon('pencil')}</button>
            <button type="button" class="icon-btn" data-note-del title="Supprimer la note">${App.icon('trash-2')}</button>
          </div>` : ''}
          <div class="bubble ${e.dir === 'in' ? 'in' : 'out'} ${e.id === state.entry ? 'active' : ''}" data-entry="${esc(e.id)}">
            <div class="bubble-subj ellipsis">${e.attachments?.length ? App.icon('paperclip') + ' ' : ''}${esc(e.subject)}</div>
            <div class="bubble-text">${esc(String(e.text || '').replace(/\s+/g, ' ').slice(0, 160))}</div>
          </div>
          <div class="bubble-meta ${e.dir === 'in' ? 'in' : 'out'}">${e.dir === 'in' ? esc((e.from || c.name).replace(/\s*<.*>$/, '')) : 'Réception'} · ${App.fmtShort(e.date)}${e.source === 'manual' ? ' · ajouté à la main' : ''}</div>`).join('') : `<div class="empty">Aucun mail dans ce dossier.<br><br><button class="btn" data-act="add">${App.icon('mail-plus')} Ajouter un mail</button></div>`}
      </div>
      <div class="conv-compose">
        ${(c.emails || []).length
          ? `<button type="button" class="btn btn-primary" data-write>${App.icon('send')} Écrire un mail à ${esc(c.name)}</button>`
          : `<span class="small muted">Ajoutez une adresse mail au dossier (menu « ⋯ » → Modifier) pour pouvoir lui écrire.</span>`}
      </div>`;
  }

  // Mail d'origine d'un mail du dossier, encore présent dans la page Mails : reçu (Reçus, Archives…) ou envoyé (Envoyés).
  let sentList = [];
  function mailTarget(e) {
    if (e.dir === 'in') return e.mailId && App.mailsCache().some((m) => m.id === e.mailId) ? { kind: 'mail', id: e.mailId } : null;
    const s = sentList.find((x) => x.id === e.mailId || (e.ref && x.messageId === e.ref));
    return s ? { kind: 'sent', id: s.id } : null;
  }
  const openTarget = (t) => (t.kind === 'sent' ? App.openSent(t.id) : App.openMail(t.id));

  // ---------- Colonne de droite : le mail ouvert ----------
  function entryHtml(c, e) {
    if (!c) return '<div class="empty">Aucun dossier ouvert.</div>';
    if (!e) return '<div class="empty">Sélectionnez un mail pour voir son contenu.</div>';
    const isIn = e.dir === 'in';
    const d = new Date(e.date);
    const live = mailTarget(e);
    return `
      <div class="mail-scroll" data-scroll>
        <div class="mail-head"><h2>${esc(e.subject)}</h2>${isNaN(d) ? '' : `<span class="mail-date" title="${isIn ? 'Reçu' : 'Envoyé'} le ${esc(App.fmtDateTime(e.date))}">${App.icon('clock')} ${esc(d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))} · ${App.fmtTime(d)}</span>`}</div>
        <div class="meta">
          ${isIn ? `<span class="muted">De</span><span>${esc(e.from || c.name)}</span>` : `<span class="muted">À</span><span>${esc(e.to || c.name)}</span>`}
          <span class="muted">Sens</span><span>${isIn ? `${App.icon('inbox')} Reçu du client` : `${App.icon('send')} Envoyé au client`}</span>
          ${e.source === 'manual' ? `<span class="muted">Ajout</span><span>Ajouté à la main${e.addedBy ? ' par ' + esc(e.addedBy) : ''}</span>` : ''}
        </div>
        ${App.attachmentsHtml('entry', e.id, e)}
        <div class="mail-body pre"${e.mailId || (e.ref && !String(e.ref).startsWith('manual:')) ? ` data-html-kind="entry" data-html-id="${esc(e.id)}"` : ''}>${App.mailBodyHtml(e)}</div>
      </div>
      <div class="mail-actions">
        <div class="mact-row">
          ${live ? `<button type="button" class="btn" data-open-kind="${live.kind}" data-open-id="${esc(live.id)}">${App.icon('external-link')} Ouvrir dans Mails</button>` : ''}
          <span class="spacer"></span>
          <button type="button" class="btn" data-del-entry title="Retirer ce mail du dossier (il reste dans la boîte mail)">${App.icon('trash-2')} Retirer du dossier</button>
        </div>
      </div>`;
  }

  // Test automatique : PDF d'un mail, et « Ouvrir dans Mails » sur un mail envoyé du dossier.
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['pdf et mails envoyés', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('mails');
    const first = App.mailsCache().find((m) => !m.box);
    const file = await App.call('mail:pdf', first.id);
    if (!/\.pdf$/.test(file || '')) throw new Error('le PDF du mail n’est pas créé');
    const bare = await App.call('mail:pdf', first.id, { header: false });
    if (!/\.pdf$/.test(bare || '')) throw new Error('le PDF sans en-tête n’est pas créé');
    await App.go('clients');
    await wait(200);
    const marie = [...App.$$('#view .client-row')].find((x) => /Marie Dupont/.test(x.textContent));
    if (marie && !marie.classList.contains('on')) { marie.click(); await wait(400); }
    const out = App.$('#view .bubble.out');
    if (!out) throw new Error('aucun mail envoyé dans le dossier de démonstration');
    out.click();
    await wait(200);
    const btn = App.$('#view [data-open-kind="sent"]');
    if (!btn) throw new Error('« Ouvrir dans Mails » absent pour un mail envoyé');
    btn.click();
    await wait(500);
    if (App.current !== 'mails' || !App.$('#view [data-b="sent"].on') || !App.$('#view [data-list] .mail-item.active')) throw new Error('le mail envoyé ne s’ouvre pas dans « Envoyés »');
    App.$('#view [data-b="inbox"]').click();
    await wait(300);
  }]);

  // Test automatique : clic droit sur un mail du dossier → « Ajouter une note » → note visible au-dessus du mail.
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['note sur un mail du dossier', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.go('clients');
    await wait(200);
    const marie = [...App.$$('#view .client-row')].find((x) => /Marie Dupont/.test(x.textContent));
    if (marie && !marie.classList.contains('on')) { marie.click(); await wait(400); }
    const bubble = App.$('#view [data-entry]');
    if (!bubble) throw new Error('aucun mail dans le dossier de démonstration');
    const r = bubble.getBoundingClientRect();
    await App.call('test:rightclick', r.left + 30, r.top + r.height / 2);
    let menu;
    for (let i = 0; i < 40 && !(menu = App.$('.pop-menu')); i++) await wait(50);
    if (!menu) throw new Error('le clic droit sur un mail du dossier n’ouvre pas de menu');
    const add = [...menu.querySelectorAll('button')].find((b) => /Ajouter une note/.test(b.textContent));
    if (!add) throw new Error('« Ajouter une note » absent du menu');
    add.click();
    await wait(200);
    const ta = App.$('.modal [data-note-text]');
    if (!ta) throw new Error('la fenêtre de note ne s’ouvre pas');
    ta.value = 'Rappelé le client, devis envoyé';
    const mr = App.$('.modal').getBoundingClientRect();
    if (Math.abs((mr.top + mr.bottom) / 2 - window.innerHeight / 2) > 30) throw new Error('la fenêtre n’est pas centrée verticalement');
    console.log('SHOT note-modal');
    await wait(400);
    App.$('.modal [type=submit]').click();
    await wait(500);
    const note = App.$('#view .conv-note');
    if (!note || !/devis envoyé/.test(note.textContent)) throw new Error('la note ne s’affiche pas dans la conversation');
    if (note.nextElementSibling !== App.$('#view .bubble.active')) throw new Error('la note n’est pas juste au-dessus de son mail dans la conversation');
    if (App.$('#view [data-detail] .conv-note, #view [data-detail] .entry-note')) throw new Error('la note est encore affichée dans la colonne de droite');
    console.log('SHOT client-note');
    await wait(400);
  }]);

  // ---------- Créer / modifier un dossier ----------
  const CLIENT_FIELDS = [
    { name: 'name', label: 'Nom du client', required: true, full: true, placeholder: 'Ex. : Marie Dupont' },
    { name: 'emails', label: 'Adresse(s) mail', full: true, placeholder: 'Ex. : marie.dupont@exemple.fr', hint: 'Plusieurs adresses possibles, séparées par une virgule. Les mails reçus de ces adresses, et ceux qu’on leur envoie, sont rangés automatiquement dans le dossier.' },
    { name: 'notes', label: 'Notes', type: 'textarea', rows: 3, placeholder: 'Ex. : client fidèle, préfère une chambre au calme…' },
  ];
  async function editClient(c = {}) {
    const saved = await App.modal({
      title: c.id ? 'Modifier le dossier' : 'Nouveau dossier client',
      html: App.formHtml(CLIENT_FIELDS, { ...c, emails: (c.emails || []).join(', ') }),
      submitLabel: c.id ? 'Enregistrer' : 'Créer le dossier',
      onSubmit: (body) => App.call('clients:save', { id: c.id, ...App.readForm(body, CLIENT_FIELDS) }),
    });
    if (saved && saved.id) App.toast(c.id ? 'Dossier enregistré' : 'Dossier créé', 'ok');
    return saved && saved.id ? saved : null;
  }
  // Créer un dossier depuis un mail (menu « ⋯ ») : nom et adresse déjà remplis.
  App.createClient = (values) => editClient({ name: values.name, emails: values.emails });

  // ---------- Ajouter un mail à la main ----------
  async function addMail(c) {
    const mails = App.mailsCache();
    const sent = await App.call('sent:list');
    const emails = [...(c.emails || [])];
    const mine = (addr) => emails.some((e) => App.norm(addr).includes(e));
    // Les mails de ce client en premier, puis tous les autres.
    const pool = [
      ...mails.map((m) => ({ kind: 'mailId', id: m.id, dir: 'in', who: m.fromName || m.from, addr: m.from, subject: m.subject, date: m.date, ref: m.messageId || m.id })),
      ...sent.map((x) => ({ kind: 'sentId', id: x.id, dir: 'out', who: x.toName || x.to, addr: x.to, subject: x.subject, date: x.date, ref: x.messageId || x.id })),
    ].sort((a, b) => (mine(a.addr) ? 0 : 1) - (mine(b.addr) ? 0 : 1) || (a.date < b.date ? 1 : -1));
    const inFolder = new Set((c.entries || []).map((e) => e.ref));
    let mode = 'pick';
    let picked = null;
    const pickList = (q) => {
      const items = pool.filter((p) => App.match(q, p.who, p.addr, p.subject)).slice(0, 80);
      return items.length ? items.map((p) => `
        <button type="button" class="pick-mail ${picked === p ? 'on' : ''} ${inFolder.has(p.ref) ? 'already' : ''}" data-pick="${esc(p.kind + ':' + p.id)}" ${inFolder.has(p.ref) ? 'disabled title="Déjà dans le dossier"' : ''}>
          ${App.icon(p.dir === 'in' ? 'inbox' : 'send')}
          <span class="grow" style="min-width:0"><span class="ellipsis" style="display:block"><b>${esc(p.who)}</b> — ${esc(p.subject)}</span>
          <span class="small muted">${p.dir === 'in' ? 'Reçu' : 'Envoyé'} le ${App.fmtDateTime(p.date)}${inFolder.has(p.ref) ? ' · déjà dans le dossier' : ''}</span></span>
          ${picked === p ? App.icon('check') : ''}
        </button>`).join('') : '<div class="empty small">Aucun mail ne correspond.</div>';
    };
    const ok = await App.modal({
      title: `Ajouter un mail au dossier « ${c.name} »`, wide: true, submitLabel: 'Ajouter au dossier',
      html: `
        <div class="seg" data-mode style="margin-bottom:14px">
          <button type="button" class="seg-btn on" data-m="pick">${App.icon('mail')} Choisir un mail de la boîte</button>
          <button type="button" class="seg-btn" data-m="write">${App.icon('pencil')} Saisir / coller un mail</button>
        </div>
        <div data-pane="pick">
          <input type="search" class="search" style="width:100%" placeholder="Rechercher un mail (expéditeur, destinataire, objet…)" data-pq>
          <div class="pick-list" data-plist>${pickList('')}</div>
        </div>
        <div data-pane="write" hidden>
          <div class="form">
            <label class="field"><span>Sens</span><select data-w="dir"><option value="in">Reçu du client</option><option value="out">Envoyé au client</option></select></label>
            <label class="field"><span>Date</span><input type="datetime-local" data-w="date" value="${App.datetimeValue(new Date())}"></label>
            <label class="field full"><span>Objet</span><input type="text" data-w="subject" placeholder="Objet du mail"></label>
            <label class="field full"><span>Texte du mail</span><textarea data-w="text" rows="9" placeholder="Collez ou tapez le contenu du mail…"></textarea></label>
          </div>
        </div>`,
      onOpen(body) {
        const list = body.querySelector('[data-plist]');
        const q = body.querySelector('[data-pq]');
        q.addEventListener('input', () => { list.innerHTML = pickList(q.value); });
        list.addEventListener('click', (e) => {
          const b = e.target.closest('[data-pick]');
          if (!b) return;
          const [kind, ...rest] = b.dataset.pick.split(':');
          picked = pool.find((p) => p.kind === kind && p.id === rest.join(':'));
          list.innerHTML = pickList(q.value);
        });
        body.querySelector('[data-mode]').addEventListener('click', (e) => {
          const b = e.target.closest('[data-m]');
          if (!b) return;
          mode = b.dataset.m;
          body.querySelectorAll('[data-m]').forEach((x) => x.classList.toggle('on', x === b));
          body.querySelectorAll('[data-pane]').forEach((x) => { x.hidden = x.dataset.pane !== mode; });
          (mode === 'pick' ? q : body.querySelector('[data-w="subject"]')).focus();
        });
      },
      async onSubmit(body) {
        if (mode === 'pick') {
          if (!picked) { App.toast('Choisissez un mail dans la liste', 'error'); return false; }
          return App.call('clients:addEntry', c.id, { [picked.kind]: picked.id, by: App.me() });
        }
        const w = (k) => body.querySelector(`[data-w="${k}"]`).value;
        if (!w('subject').trim() && !w('text').trim()) { App.toast('Le mail est vide', 'error'); return false; }
        return App.call('clients:addEntry', c.id, { dir: w('dir'), date: w('date'), subject: w('subject'), text: w('text'), by: App.me() });
      },
    });
    if (ok && ok.id) { state.entry = ok.id; App.toast('Mail ajouté au dossier', 'ok'); App.refresh(); }
  }

  async function deleteClient(c) {
    const n = (c.entries || []).length;
    if (!(await App.confirm(`Supprimer le dossier de « ${c.name} »${n ? ` et son historique (${n} mail${n > 1 ? 's' : ''})` : ''} ? Les mails restent dans la boîte mail.`))) return;
    await App.call('clients:remove', c.id);
    if (state.selected === c.id) state.selected = null;
    App.toast('Dossier supprimé', 'ok');
    App.refresh();
  }

  App.register('clients', {
    title: 'Dossiers', icon: 'folder-open', fit: true,
    needsNet: 'Impossible d’écrire un mail au client pour le moment. Les dossiers et les mails déjà reçus restent consultables.',
    async render(el) {
      if (App.mailGate(el, 'les dossiers clients')) return;
      await App.loadMails();
      sentList = await App.call('sent:list').catch(() => []);
      // Dossiers rangés par dernière activité : le dernier mail reçu ou envoyé en haut.
      const all = (await App.call('clients:list')).sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || '')) || a.name.localeCompare(b.name, 'fr'));
      if (state.selected && !all.some((c) => c.id === state.selected)) state.selected = null;
      if (!state.selected && all.length) state.selected = all[0].id;
      const c = state.selected ? await App.call('clients:get', state.selected) : null;
      const entries = c ? sorted(c) : [];
      if (c && !entries.some((e) => e.id === state.entry)) state.entry = entries[0]?.id || null;
      const entry = entries.find((e) => e.id === state.entry) || null;

      el.classList.add('mail-page');
      el.innerHTML = `
        <div class="mail-layout">
          <aside class="card mbox-side" data-side>${sideHtml(all)}</aside>
          <div class="card mail-list-card" data-mid>${listHtml(c)}</div>
          <div class="card mail-detail" data-detail>${entryHtml(c, entry)}</div>
        </div>`;

      const side = el.querySelector('[data-side]');
      side.querySelector('[data-q]').addEventListener('input', App.debounce((e) => {
        state.q = e.target.value;
        side.querySelector('[data-clients]').innerHTML = clientsHtml(all.filter((x) => App.match(state.q, x.name, ...(x.emails || []), x.notes)));
      }));
      const clientActions = async (id, anchor) => {
        const cl = await App.call('clients:get', id);
        App.popMenu(anchor, [
          { label: 'Ajouter un mail au dossier', icon: 'mail-plus', run: () => addMail(cl) },
          { label: 'Modifier le dossier', icon: 'pencil', run: async () => { if (await editClient(cl)) App.refresh(); } },
          '-',
          { label: 'Supprimer le dossier', icon: 'trash-2', danger: true, run: () => deleteClient(cl) },
        ]);
      };
      side.addEventListener('click', async (e) => {
        const more = e.target.closest('[data-more]');
        if (more) { e.stopPropagation(); return clientActions(more.closest('[data-id]').dataset.id, more); }
        if (e.target.closest('[data-new]')) {
          const saved = await editClient();
          if (saved) { state.selected = saved.id; state.entry = null; App.refresh(); }
          return;
        }
        const row = e.target.closest('[data-id]');
        if (row && row.dataset.id !== state.selected) { state.selected = row.dataset.id; state.entry = null; App.refresh(); }
      });
      el.querySelector('[data-mid]').addEventListener('click', async (e) => {
        const noteEl = e.target.closest('[data-note-entry]');
        if (noteEl && e.target.closest('[data-note-edit]')) return editNote(noteEl.dataset.noteEntry);
        if (noteEl && e.target.closest('[data-note-del]')) return deleteNote(noteEl.dataset.noteEntry);
        // Clic sur la note : ouvre le mail qu'elle accompagne.
        const item = e.target.closest('[data-entry]') || (noteEl && el.querySelector(`[data-entry="${CSS.escape(noteEl.dataset.noteEntry)}"]`));
        if (item) {
          state.entry = item.dataset.entry;
          el.querySelectorAll('[data-entry]').forEach((x) => x.classList.toggle('active', x === item));
          el.querySelector('[data-detail]').innerHTML = entryHtml(c, entries.find((x) => x.id === state.entry));
          return;
        }
        if (e.target.closest('[data-act="add"]')) addMail(c);
        // Écrire un nouveau mail au client : il apparaît ensuite dans la conversation.
        if (e.target.closest('[data-write]')) {
          App.composeMail({
            title: `Nouveau mail à ${c.name}`, to: c.emails[0], firstName: c.name, accounts: true,
            send: (draft) => App.call('mail:compose', { ...draft, clientId: c.id }),
            sentToast: 'Mail envoyé',
            after: () => { state.entry = null; App.refresh(); },
          });
        }
      });
      // La conversation s'ouvre sur les derniers échanges (en bas).
      const conv = el.querySelector('[data-list]');
      if (conv) requestAnimationFrame(() => { const act = conv.querySelector('.bubble.active'); conv.scrollTop = act ? act.offsetTop - conv.clientHeight / 2 : conv.scrollHeight; });
      // Note interne sur un mail : fenêtre de saisie, puis affichage au-dessus du mail.
      const editNote = async (entryId) => {
        const en = entries.find((x) => x.id === entryId);
        if (!en) return;
        const saved = await App.modal({
          title: en.note?.text ? 'Modifier la note' : 'Ajouter une note', cls: 'note-modal',
          html: `
            <div class="note-edit">
              <div class="note-edit-mail">
                <span class="note-edit-ic">${App.icon(en.dir === 'in' ? 'inbox' : 'send')}</span>
                <div class="grow">
                  <div class="note-edit-subj ellipsis">${esc(en.subject)}</div>
                  <div class="small muted">${en.dir === 'in' ? 'Reçu du client' : 'Envoyé au client'} · ${esc(App.fmtDateTime(en.date))}</div>
                </div>
              </div>
              <textarea data-note-text rows="6" placeholder="Ex. : rappelé le client, chambre 12 confirmée, attend un devis…">${esc(en.note?.text || '')}</textarea>
              <div class="note-edit-foot">${App.icon('eye')} Visible seulement par l’équipe, au-dessus du mail dans la conversation.</div>
            </div>`,
          submitLabel: 'Enregistrer',
          onOpen: (body) => setTimeout(() => body.querySelector('[data-note-text]').focus(), 40),
          onSubmit: (body) => App.call('clients:entryNote', c.id, entryId, body.querySelector('[data-note-text]').value, App.me()),
        });
        if (saved) { state.entry = entryId; App.toast('Note enregistrée', 'ok'); App.refresh(); }
      };
      const deleteNote = async (entryId) => {
        if (!(await App.confirm('Supprimer la note de ce mail ?', 'Supprimer'))) return;
        await App.call('clients:entryNote', c.id, entryId, '', App.me());
        state.entry = entryId;
        App.refresh();
      };
      // Clic droit sur un mail de la conversation : il s'ouvre, puis note, « Ouvrir dans Mails », « Retirer du dossier ».
      el.querySelector('[data-mid]').addEventListener('contextmenu', (e) => {
        const noteEl = e.target.closest('[data-note-entry]');
        const item = e.target.closest('[data-entry]') || (noteEl && el.querySelector(`[data-entry="${CSS.escape(noteEl.dataset.noteEntry)}"]`));
        if (!item) return;
        e.preventDefault();
        const id = item.dataset.entry;
        if (state.entry !== id) {
          state.entry = id;
          el.querySelectorAll('[data-entry]').forEach((x) => x.classList.toggle('active', x === item));
          el.querySelector('[data-detail]').innerHTML = entryHtml(c, entries.find((x) => x.id === id));
        }
        const en = entries.find((x) => x.id === id);
        const live = mailTarget(en);
        App.popMenu({ x: e.clientX, y: e.clientY }, [
          en.note?.text
            ? { label: 'Modifier la note', icon: 'notebook-pen', run: () => editNote(id) }
            : { label: 'Ajouter une note', icon: 'notebook-pen', run: () => editNote(id) },
          ...(en.note?.text ? [{ label: 'Supprimer la note', icon: 'x', run: () => deleteNote(id) }] : []),
          ...(live ? ['-', { label: 'Ouvrir dans Mails', icon: 'external-link', run: () => openTarget(live) }] : []),
          '-',
          { label: 'Retirer du dossier', icon: 'trash-2', danger: true, run: () => el.querySelector('[data-del-entry]')?.click() },
        ]);
      });
      el.querySelector('[data-detail]').addEventListener('click', async (e) => {
        const open = e.target.closest('[data-open-id]');
        if (open) return openTarget({ kind: open.dataset.openKind, id: open.dataset.openId });
        if (e.target.closest('[data-del-entry]') && await App.confirm('Retirer ce mail du dossier ? Le mail reste dans la boîte mail.', 'Retirer')) {
          await App.call('clients:removeEntry', c.id, state.entry);
          state.entry = null;
          App.refresh();
        }
      });
    },
    async selftest() {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const view = App.$('#view');
      const rows = view.querySelectorAll('.client-row');
      if (rows.length < 2) throw new Error(`les dossiers ne s’affichent pas (${rows.length})`);
      if ([...rows].some((r) => /Expedia|Paul Leroy|Entreprise Alpha/i.test(r.textContent))) throw new Error('un dossier a été créé automatiquement');
      [...rows].find((r) => /Marie Dupont/.test(r.textContent)).click();
      await wait(300);
      const items = view.querySelectorAll('[data-entry]');
      if (items.length < 2) throw new Error('l’historique (reçu + envoyé) ne s’affiche pas');
      if (!view.querySelector('.bubble.in') || !view.querySelector('.bubble.out')) throw new Error('la conversation (reçus à gauche, envoyés à droite) ne s’affiche pas');
      if (view.querySelector('.client-row .n')) throw new Error('la pastille du nombre de mails est encore affichée');
      if (!view.querySelector('[data-detail] .mail-body')) throw new Error('le mail ne s’affiche pas à droite');
      items[1].click();
      await wait(200);
      if (!view.querySelector('[data-entry].active') || view.querySelector('.conv-body')) throw new Error('le mail ne s’ouvre pas dans la colonne de droite');
      // Ajout manuel d'un mail saisi à la main, depuis le menu « ⋯ » du client.
      view.querySelector('.client-row.on [data-more]').click();
      await wait(250);
      if (!App.$('.pop-menu')) throw new Error('le menu ⋯ du dossier ne s’ouvre pas');
      console.log('SHOT clients-menu');
      await wait(400);
      App.$('.pop-menu [data-i="0"]').click();
      await wait(250);
      App.$('.modal [data-m="write"]').click();
      App.$('.modal [data-w="subject"]').value = 'Appel téléphonique';
      App.$('.modal [data-w="text"]').value = 'Le client a confirmé par téléphone.';
      App.$('.modal [type=submit]').click();
      await wait(400);
      if (!/Appel téléphonique/.test(view.querySelector('[data-detail]').textContent)) throw new Error('le mail ajouté à la main n’apparaît pas');
      // Écrire un mail depuis le dossier : il s'ajoute à la conversation, à droite.
      view.querySelector('[data-write]').click();
      await wait(300);
      if (App.$('.modal [data-c="to"]').value !== 'marie.dupont@exemple.fr') throw new Error('l’adresse du client n’est pas remplie');
      App.$('.modal [data-c="subject"]').value = 'Votre séjour en juillet';
      console.log('SHOT clients-compose');
      await wait(400);
      App.$('.modal [type=submit]').click();
      await wait(500);
      const last = [...view.querySelectorAll('.bubble')].pop();
      if (!last || !last.classList.contains('out') || !/Votre séjour en juillet/.test(last.textContent)) throw new Error('le mail écrit n’apparaît pas à droite dans la conversation');
      console.log('SHOT clients-view');
      await wait(400);
      // Création d'un dossier
      view.querySelector('[data-new]').click();
      await wait(200);
      App.$('.modal [name="name"]').value = 'Client test';
      App.$('.modal [name="emails"]').value = 'test@exemple.fr';
      App.$('.modal [type=submit]').click();
      await wait(400);
      if (!/Client test/.test(view.querySelector('[data-side]').textContent)) throw new Error('le nouveau dossier n’apparaît pas');
    },
  });
})();
