/* Suivi des mails : dossiers (reçus, envoyés, archives, spam), catégories, statut, prise en charge, notes. */
(function () {
  const { esc } = App;
  const state = { box: 'inbox', cat: 'all', status: 'all', noteOpen: false, q: '', account: '', selected: null, mails: [], sent: [], selectedSent: null };

  App.loadMails = async () => {
    state.mails = await App.call('mail:list');
    state.mails.sort((a, b) => (a.date < b.date ? 1 : -1));
    App.updateMailBadge();
    return state.mails;
  };
  App.updateMailBadge = () => {
    const n = state.mails.filter((m) => m.status === 'todo' && !m.box).length;
    const el = document.getElementById('count-mails');
    if (el) el.textContent = n ? String(n) : '';
  };
  App.mailsCache = () => state.mails;
  // Mails de la boîte de réception (hors archives et spam).
  App.inboxMails = () => state.mails.filter((m) => !m.box);
  // Ouvre un mail précis (ex. depuis un dossier client) : filtres remis à zéro.
  App.openMail = (id) => {
    // Le mail peut être dans les archives ou les spams : on ouvre son dossier.
    const box = state.mails.find((m) => m.id === id)?.box || 'inbox';
    Object.assign(state, { box, cat: 'all', status: 'all', q: '', account: '', selected: id, noteOpen: false });
    return App.go('mails');
  };

  const STATUS_TABS = [
    ['all', 'Tous', () => true],
    ['todo', 'À traiter', (m) => m.status === 'todo'],
    ['doing', 'En cours', (m) => m.status === 'doing'],
    ['done', 'Traités', (m) => m.status === 'done'],
  ];

  const inBox = (m, box) => (box === 'inbox' ? !m.box : m.box === box);
  function filtered() {
    const inbox = state.box === 'inbox';
    const st = inbox ? STATUS_TABS.find((t) => t[0] === state.status)[2] : () => true;
    return state.mails.filter((m) =>
      inBox(m, state.box) && st(m) &&
      (!inbox || state.cat === 'all' || (state.cat === 'none' ? !App.categories.some((c) => c.id === m.categoryId) : m.categoryId === state.cat)) &&
      (!state.account || m.accountId === state.account) &&
      App.match(state.q, m.subject, m.from, m.fromName, m.snippet, m.note, m.assignee));
  }

  const BOXES = [
    ['inbox', 'Reçus', 'inbox'],
    ['sent', 'Envoyés', 'send'],
    ['archive', 'Archives', 'archive'],
    ['spam', 'Spam', 'shield-alert'],
    ['trash', 'Corbeille', 'trash-2'],
  ];
  const BOX_LABEL = { inbox: 'Reçus', sent: 'Envoyés', archive: 'Archives', spam: 'Spam', trash: 'Corbeille' };

  // Colonne de gauche : relève, dossiers, catégories (avec le nombre de mails non traités).
  function sideHtml() {
    const acc = (m) => !state.account || m.accountId === state.account;
    const inbox = state.mails.filter((m) => !m.box && acc(m));
    const open = inbox.filter((m) => m.status !== 'done');
    const boxCount = {
      inbox: open.filter((m) => m.status === 'todo').length,
      archive: state.mails.filter((m) => m.box === 'archive' && acc(m)).length,
      spam: state.mails.filter((m) => m.box === 'spam' && acc(m)).length,
      trash: state.mails.filter((m) => m.box === 'trash' && acc(m)).length,
    };
    const known = new Set(App.categories.map((c) => c.id));
    const cat = (id, name, n) => `<button type="button" class="mbox-item mbox-cat ${state.cat === id ? 'on' : ''}" data-cat="${id}" title="${esc(name)} : ${n} mail(s) non traité(s)"><span class="grow ellipsis">${esc(name)}</span>${n ? `<span class="n">${n}</span>` : ''}</button>`;
    return `
      <button type="button" class="btn mbox-sync" data-sync title="Relever les nouveaux mails maintenant">${App.icon('refresh-cw')} Actualiser</button>
      <div class="mbox-group">Dossiers</div>
      ${BOXES.map(([id, label, icon]) => `<button type="button" class="mbox-item ${state.box === id ? 'on' : ''}" data-b="${id}">${App.icon(icon)}<span class="grow">${label}</span>${boxCount[id] ? `<span class="n">${boxCount[id]}</span>` : ''}</button>`).join('')}
      ${state.box === 'inbox' ? `
      <div class="mbox-group">Catégories <button type="button" class="icon-btn" data-edit-cats title="Modifier les catégories et leurs mots-clés, reclasser les mails">${App.icon('settings')}</button></div>
      <div class="mbox-cats">
        ${cat('all', 'Toutes', open.length)}
        ${App.categories.filter((c) => c.enabled !== false).map((c) => cat(c.id, c.name, open.filter((m) => m.categoryId === c.id).length)).join('')}
        ${cat('none', 'Non classés', open.filter((m) => !known.has(m.categoryId)).length)}
      </div>` : ''}
      ${App.settings.accounts.length > 1 ? `<div class="mbox-group">Boîte mail</div>
        <select data-account><option value="">Toutes les boîtes</option>${App.settings.accounts.map((a) => `<option value="${a.id}" ${state.account === a.id ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select>` : ''}`;
  }

  function accountName(id) {
    const a = App.settings.accounts.find((x) => x.id === id);
    return a ? a.label : '';
  }

  // Intertitre de date de la liste : Aujourd'hui, Hier, Cette semaine, puis le mois.
  const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
  function groupOf(v) {
    const d = new Date(v);
    if (isNaN(d)) return 'Date inconnue';
    const today = dayStart(new Date());
    const day = dayStart(d);
    if (day >= today) return 'Aujourd’hui';
    if (day >= today - 86400000) return 'Hier';
    if (day >= today - 6 * 86400000) return 'Cette semaine';
    const m = d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return m.charAt(0).toUpperCase() + m.slice(1);
  }
  // Heure seule pour aujourd'hui et hier (l'intertitre donne le jour), sinon jour + date.
  function listDate(v) {
    const d = new Date(v);
    if (isNaN(d)) return '';
    if (dayStart(d) >= dayStart(new Date()) - 86400000) return App.fmtTime(d);
    return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  // Liste avec un intertitre à chaque changement de période.
  function grouped(items, row) {
    let last = null;
    return items.map((x) => {
      const g = groupOf(x.date);
      const head = g !== last ? `<div class="mail-group">${esc(g)}</div>` : '';
      last = g;
      return head + row(x);
    }).join('');
  }

  // Pastille aux initiales de l'expéditeur, toujours de la même couleur pour une même adresse.
  const AVATAR_COLORS = ['#8a6f5a', '#5f7a6b', '#6b6f8f', '#8f6a6a', '#7a7652', '#5d7d8a', '#8a6a84', '#6f8a5d', '#9a7b4f', '#5f6f7a'];
  App.avatarHtml = (name, email, cls = '') => {
    const base = String(name || email || '?').replace(/<[^>]*>/g, '').replace(/["'«»]/g, '').trim();
    const words = (name ? base.split(/\s+/) : base.split('@')[0].split(/[._-]+/)).filter((w) => /\p{L}|\d/u.test(w));
    const first = (w) => (w.match(/[\p{L}\d]/u) || ['?'])[0];
    const ini = (words.length > 1 && name ? first(words[0]) + first(words[words.length - 1]) : first(words[0] || '?')).toUpperCase();
    let h = 0;
    for (const c of String(email || base).toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return `<span class="avatar ${cls}" style="background:${AVATAR_COLORS[h % AVATAR_COLORS.length]}" aria-hidden="true">${esc(ini)}</span>`;
  };

  function listHtml(items) {
    if (!state.mails.length) {
      return `<div class="empty">Aucun mail pour l'instant.<br><br>${App.settings.accounts.length ? 'Cliquez sur « Actualiser ».' : '<button class="btn btn-primary" data-go-settings>Connecter une boîte mail</button>'}</div>`;
    }
    if (!items.length) {
      if (state.q) return '<div class="empty">Aucun mail ne correspond.</div>';
      if (state.box === 'archive') return `<div class="empty">${App.icon('archive')}<br>Aucun mail archivé.<br><span class="small">Archivez un mail traité avec le bouton ${App.icon('archive')} pour désencombrer les mails reçus.</span></div>`;
      if (state.box === 'trash') return `<div class="empty">${App.icon('trash-2')}<br>La corbeille est vide.</div>`;
      if (state.box === 'spam') return `<div class="empty">${App.icon('shield-alert')}<br>Aucun spam.<br><span class="small">Un mail indésirable ? Classez-le en spam avec le bouton ${App.icon('shield-alert')}.</span></div>`;
      return '<div class="empty">Aucun mail ne correspond.</div>';
    }
    const shown = items.slice(0, 400);
    return grouped(shown, (m) => `<div class="mail-item ${m.id === state.selected ? 'active' : ''} ${m.status === 'done' ? 'st-done-row' : ''}" data-id="${esc(m.id)}">
        ${App.avatarHtml(m.fromName, m.from)}
        <div class="mi-main">
          <div class="top"><span class="from ellipsis">${esc(m.fromName || m.from)}</span><span class="mi-date nowrap">${listDate(m.date)}</span></div>
          <div class="subj ellipsis">${esc(m.subject)}</div>
        </div>
      </div>`) + (items.length > shown.length ? `<div class="empty small">${items.length - shown.length} mails plus anciens non affichés : affinez la recherche.</div>` : '');
  }

  // Date et heure de réception / d'envoi, en haut à droite du mail.
  const mailDate = (v, verb) => {
    const d = new Date(v);
    if (isNaN(d)) return '';
    const day = d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    return `<span class="mail-date" title="${verb} le ${esc(App.fmtDateTime(v))}">${App.icon('clock')} ${esc(day)} · ${App.fmtTime(d)}</span>`;
  };

  async function detailHtml(id) {
    if (!id) return '<div class="empty">Sélectionnez un mail pour voir son contenu.</div>';
    const m = await App.call('mail:get', id);
    if (!m) return '<div class="empty">Mail introuvable.</div>';
    const acc = App.settings.accounts.find((a) => a.id === m.accountId);
    const catOpts = [{ value: '', label: '— Non classé —' }, ...App.categories.map((c) => ({ value: c.id, label: c.name }))];
    const why = m.manual ? 'Classé à la main' : m.matched ? `Mot-clé détecté : ${m.matched}` : 'Aucun mot-clé trouvé';
    const showNote = !!m.note; // les notes déjà écrites restent visibles
    const client = await App.call('clients:byEmail', m.from);
    const BOX_ICON = { archive: 'archive', spam: 'shield-alert', trash: 'trash-2' };
    const BOX_STATE = { archive: '<b>Archivé</b>', spam: 'Classé en <b>spam</b>', trash: 'Dans la <b>corbeille</b>' };
    const STATUSES = [['todo', 'À traiter', 'circle', 'Pas encore traité'], ['doing', 'En cours', 'hand', 'Je m’en occupe'], ['done', 'Traité', 'check', 'Marquer comme traité']];
    return `
      <div class="mail-scroll" data-scroll>
        ${m.box ? `<div class="box-banner">${App.icon(BOX_ICON[m.box])}<span>${BOX_STATE[m.box]}${m.movedAt ? ' le ' + App.fmtDateTime(m.movedAt) : ''}${m.serverFolder ? ` · dossier « ${esc(m.serverFolder)} » de la boîte mail` : ''}</span></div>` : ''}
        <div class="mail-head"><h2>${esc(m.subject)}</h2>${mailDate(m.date, 'Reçu')}</div>
        <div class="sender-wrap ${state.metaOpen ? 'open' : ''}" data-meta>
          <div class="sender">
            ${App.avatarHtml(m.fromName, m.from, 'avatar-lg')}
            <div class="sender-txt">
              <div class="sender-name ellipsis">${esc(m.fromName || m.from)}</div>
              ${m.fromName ? `<div class="sender-addr ellipsis">${esc(m.from)}</div>` : ''}
            </div>
            <button type="button" class="meta-toggle" data-meta-toggle title="Afficher le destinataire, la date, la boîte et la catégorie">Détails ${App.icon('chevron-down')}</button>
          </div>
          <div class="meta sender-meta">
            <span class="muted meta-x">À</span><span class="ellipsis meta-x">${esc(m.to)}</span>
            <span class="muted meta-x">Date</span><span class="meta-x">${App.fmtDateTime(m.date)}</span>
            <span class="muted meta-x">Boîte</span><span class="meta-x">${esc(acc ? acc.label : '')}</span>
            <span class="muted meta-x">Catégorie</span><span class="meta-x">${esc(why)}</span>
            ${m.attachments?.length ? `<span class="muted">Pièces</span><span>${App.icon('paperclip')} ${m.attachments.map(esc).join(', ')}</span>` : ''}
            ${m.replied ? `<span class="muted">Réponse</span><span>${App.icon('reply')} envoyée le ${App.fmtDateTime(m.replied.at)}${m.replied.by ? ' par ' + esc(m.replied.by) : ''}</span>` : ''}
          </div>
        </div>
        ${showNote ? `<div class="note-box" title="Note interne, visible seulement par l'équipe">${App.icon('notebook-pen')}<textarea data-f="note" rows="1" data-autogrow placeholder="Note interne pour l'équipe : rappelé le client, en attente de sa réponse…">${esc(m.note)}</textarea></div>` : ''}
        <div class="mail-body pre"${m.htmlChecked && !m.htmlKey ? '' : ` data-html-kind="mail" data-html-id="${esc(m.id)}"`}>${App.mailBodyHtml(m)}</div>
      </div>
      <div class="mail-actions">
        <div class="mact-row">
          ${m.box ? '' : `<div class="seg" role="group" aria-label="Statut">
            ${STATUSES.map(([v, l, , tip]) => `<button type="button" class="seg-btn ${m.status === v ? 'on' : ''}" data-status="${v}" title="${tip}">${l}</button>`).join('')}
          </div>`}
          <span class="spacer"></span>
          ${m.box ? '' : `<label class="chip-select" title="Pris en charge par"><span class="chip-label">${App.icon('user')}</span><select data-f="assignee"><button type="button"><selectedcontent></selectedcontent>${App.icon('chevron-down')}</button>${App.staffOptions(m.assignee, 'Personne')}</select></label>
          <label class="chip-select" title="Catégorie — ${esc(why)}"><span class="chip-label">${App.icon('tags')}</span><select data-f="categoryId"><button type="button"><selectedcontent></selectedcontent>${App.icon('chevron-down')}</button>${catOpts.map((o) => `<option value="${o.value}" ${o.value === (m.categoryId || '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`}
          ${m.box === 'trash' ? '' : `<button type="button" class="btn btn-primary" data-act="reply">${App.icon('reply')} Répondre</button>`}
          ${m.box ? `<button type="button" class="btn" data-act="restore" title="Remettre ce mail dans les mails reçus">${App.icon('archive-restore')} Remettre dans Reçus</button>` : ''}
          ${m.box === 'trash' ? `<button type="button" class="btn btn-danger" data-act="purge" title="Effacer ce mail pour de bon">${App.icon('trash-2')} Supprimer définitivement</button>` : ''}
          <div class="menu-wrap">
            <button type="button" class="btn btn-icon" data-menu title="Plus d'actions : dossier client, archiver, spam, supprimer">${App.icon('ellipsis')}</button>
            <div class="menu" hidden>
              ${client
                ? `<button type="button" data-act="open-client" data-client="${esc(client.id)}">${App.icon('folder-open')} Voir le dossier « ${esc(client.name)} »</button>`
                : `<button type="button" data-act="new-client">${App.icon('folder-plus')} Créer un dossier client</button>`}
              ${m.box === 'trash' ? '' : '<div class="menu-sep"></div>'}
              ${m.box ? '' : `<button type="button" data-act="archive">${App.icon('archive')} Archiver</button>
              <button type="button" data-act="spam">${App.icon('shield-alert')} Spam</button>`}
              ${m.box === 'trash' ? '' : `<button type="button" data-act="trash" class="danger">${App.icon('trash-2')} Supprimer</button>`}
            </div>
          </div>
        </div>
      </div>`;
  }

  async function update(id, patch) {
    const updated = await App.call('mail:update', id, patch);
    if (!updated) return;
    const i = state.mails.findIndex((m) => m.id === id);
    if (i >= 0) state.mails[i] = updated;
    App.updateMailBadge();
  }

  // ---------- Fenêtre de réponse (envoi depuis l'application) ----------
  // ---------- Fenêtre d'écriture d'un mail (réponse ou nouveau mail) ----------
  // opts : { title, to, subject, firstName, quote, done, accounts, send(draft), sentToast, after() }
  App.composeMail = async (opts) => {
    const templates = await App.db.list('templates');
    const { to = '', subject = '', firstName = '', quote = '' } = opts;
    const blank = `Bonjour${firstName ? ' ' + firstName : ''},\n\n\n\n${App.signature()}`;
    let editor;
    const banner = await App.call('banner:get');
    const accounts = opts.accounts ? App.settings.accounts : [];
    let sent = false;

    const toggle = (key, label, checked, extra = '') => `<label class="cz-toggle"><input type="checkbox" data-c="${key}" ${checked ? 'checked' : ''}><span class="cz-switch"></span><span>${label}</span>${extra}</label>`;
    await App.modal({
      title: opts.title || 'Nouveau mail', wide: true, cls: 'compose-modal', submitLabel: 'Envoyer',
      html: `
        <div class="compose cz">
          <div class="cz-fields">
            ${accounts.length > 1 ? `<label class="cz-row"><span class="cz-label">De</span><select data-c="account">${accounts.map((x) => `<option value="${esc(x.id)}">${esc(x.label)} — ${esc(x.user)}</option>`).join('')}</select></label>` : ''}
            <label class="cz-row"><span class="cz-label">À</span><input type="email" data-c="to" value="${esc(to)}" required placeholder="adresse@exemple.fr">
              <button type="button" class="cz-cc-btn" data-cc-btn>Cc</button></label>
            <label class="cz-row" data-cc-row hidden><span class="cz-label">Cc</span><input type="text" data-c="cc" placeholder="autre@exemple.fr (facultatif)"></label>
            ${/no-?reply|ne-pas-repondre|donotreply/i.test(to) ? `<div class="cz-warn">${App.icon('triangle-alert')}<span>Cette adresse n’accepte généralement pas les réponses (envoi automatique). Pour une réservation Booking, Expedia…, répondez plutôt via leur extranet.</span></div>` : ''}
            <label class="cz-row"><span class="cz-label">Objet</span><input type="text" data-c="subject" value="${esc(subject)}" required placeholder="Objet du mail" class="cz-subject"></label>
          </div>
          <div class="cz-tools">
            ${App.editorToolbarHtml()}
            <label class="cz-tpl" title="Partir d'un modèle de réponse">${App.icon('file-text')}<select data-c="tpl">
              <option value="">Modèle…</option>
              ${templates.map((t) => `<option value="${t.id}">${esc(t.group ? t.group + ' — ' : '')}${esc(t.name)}</option>`).join('')}
            </select></label>
          </div>
          <div class="cz-body"><div data-c="text"></div></div>
          <div class="cz-hint" data-c="hint"></div>
          <div class="send-blocked" data-c="error" hidden></div>
          <div class="cz-options">
            ${banner ? toggle('banner', 'Bannière de l’hôtel', true, `<img class="cz-banner" src="${banner}" alt="">`) : ''}
            ${quote ? toggle('quote', 'Joindre le message d’origine', true) : ''}
            ${opts.done != null ? toggle('done', 'Marquer comme traité après l’envoi', opts.done) : ''}
          </div>
        </div>`,
      onOpen(body) {
        const $ = (k) => body.querySelector(`[data-c="${k}"]`);
        editor = App.mountEditor($('text'), blank, body.querySelector('[data-rte-bar]'));
        body.querySelector('[data-cc-btn]').addEventListener('click', (e) => {
          body.querySelector('[data-cc-row]').hidden = false;
          e.target.hidden = true;
          $('cc').focus();
        });
        const refreshHint = () => {
          const missing = App.missingVars(editor.get());
          $('hint').innerHTML = missing.length ? `${App.icon('info')} À compléter avant l'envoi : ${missing.map(esc).join(', ')} — les dates se choisissent en cliquant sur le bouton calendrier.` : '';
          if (!missing.length) { $('error').hidden = true; editor.highlightMissing(false); }
        };
        $('tpl').addEventListener('change', (e) => {
          const t = templates.find((x) => x.id === e.target.value);
          if (t) {
            const filled = App.templateText(t, { nom: firstName, email: $('to').value.trim() });
            if (filled.html) editor.setHtml(filled.html); else editor.set(filled.body); // garde la mise en forme du modèle
            if (!$('subject').value.trim() && filled.subject) $('subject').value = filled.subject;
          } else editor.set(blank);
          refreshHint();
        });
        $('text').addEventListener('input', refreshHint);
        $('text').addEventListener('click', () => setTimeout(refreshHint, 400));
        setTimeout(() => {
          if (opts.focusTemplate) $('tpl').focus();
          else if (!subject) $('subject').focus();
          else editor.focusAfter();
        }, 50);
      },
      async onSubmit(body, form) {
        const $ = (k) => body.querySelector(`[data-c="${k}"]`);
        const msg = editor.get();
        const missing = App.missingVars(msg);
        if (missing.length) {
          // Envoi bloqué : message explicite dans la fenêtre, le mail reste ouvert.
          $('error').innerHTML = `${App.icon('triangle-alert')}<div><b>Envoi impossible : des variables n’ont pas été remplacées.</b><br>
            Complétez ou supprimez dans le message : ${missing.map((v) => `<button type="button" class="var-chip" data-flash="${esc(v)}" title="Montrer dans le message">${esc(v)}</button>`).join(' ')}</div>`;
          $('error').hidden = false;
          // Un clic sur une variable du message d'erreur la fait clignoter dans le message.
          $('error').onclick = (e) => {
            const chip = e.target.closest('[data-flash]');
            if (chip) editor.flashVars([chip.dataset.flash]);
          };
          editor.highlightMissing(true);
          $('error').scrollIntoView({ block: 'nearest' });
          editor.flashVars(missing);
          return false;
        }
        const btn = form.querySelector('[type=submit]');
        btn.disabled = true;
        btn.textContent = 'Envoi…';
        try {
          await opts.send({
            to: $('to').value.trim(), cc: $('cc').value.trim(), subject: $('subject').value.trim(),
            text: msg, html: editor.html(), quote: $('quote')?.checked ? quote.trimStart() : '', withBanner: !!$('banner')?.checked,
            markDone: !!$('done')?.checked, accountId: $('account')?.value || '', by: App.me(),
          });
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Envoyer';
          throw err;
        }
        sent = true;
        App.toast(opts.sentToast || 'Mail envoyé', 'ok');
      },
    });
    if (sent && opts.after) opts.after();
    return sent;
  };

  function composeReply(m, focusTemplate) {
    const quote = `\n\n-------- Message d'origine --------\nDe : ${m.fromName ? m.fromName + ' ' : ''}<${m.from}>\nDate : ${App.fmtDateTime(m.date)}\nObjet : ${m.subject}\n\n`
      + String(m.text || '').slice(0, 8000).split('\n').map((l) => '> ' + l).join('\n');
    return App.composeMail({
      title: 'Répondre', focusTemplate,
      to: m.replyTo || m.from,
      subject: /^re\s*:/i.test(m.subject) ? m.subject : 'RE: ' + m.subject,
      firstName: (m.fromName || '').trim(),
      quote, done: m.status !== 'done',
      send: (draft) => App.call('mail:send', m.id, draft),
      sentToast: 'Réponse envoyée',
      after: () => App.refreshIf('mails'),
    });
  }

  function webmailUrl(m, acc) {
    if (acc?.provider === 'gmail') {
      return m.messageId ? `https://mail.google.com/mail/u/0/#search/rfc822msgid:${encodeURIComponent(m.messageId)}` : 'https://mail.google.com/';
    }
    if (acc?.provider === 'outlook') return /@(outlook|hotmail|live|msn)\./i.test(acc.user) ? 'https://outlook.live.com/mail/' : 'https://outlook.office.com/mail/';
    return null;
  }

  // ---------- Mails envoyés (dossier « Envoyés » de chaque boîte) ----------
  const sentFiltered = () => state.sent.filter((s) => (!state.account || s.accountId === state.account)
    && App.match(state.q, s.subject, s.to, s.toName, s.snippet));

  function sentListHtml(items) {
    if (!items.length) {
      return `<div class="empty">${state.sent.length ? 'Aucun mail envoyé ne correspond.' : 'Aucun mail envoyé pour l’instant.<br><span class="small">Les mails du dossier « Envoyés » de la boîte apparaissent ici après chaque relève.</span>'}</div>`;
    }
    return grouped(items.slice(0, 400), (s) => `
      <div class="mail-item ${s.id === state.selectedSent ? 'active' : ''}" data-id="${esc(s.id)}">
        ${App.avatarHtml(s.toName && !s.toName.includes('@') ? s.toName : '', (String(s.to).match(/[^\s<>,"]+@[^\s<>,"]+/) || [s.to])[0])}
        <div class="mi-main">
          <div class="top"><span class="from ellipsis">${esc(s.toName || s.to)}</span><span class="mi-date nowrap">${listDate(s.date)}</span></div>
          <div class="subj ellipsis">${esc(s.subject)}</div>
        </div>
      </div>`);
  }

  async function sentDetailHtml(id) {
    if (!id) return '<div class="empty">Sélectionnez un mail envoyé pour voir son contenu.</div>';
    const s = await App.call('sent:get', id);
    if (!s) return '<div class="empty">Mail introuvable.</div>';
    const acc = App.settings.accounts.find((a) => a.id === s.accountId);
    return `
      <div class="cmdbar"><div class="cmd-row"><span class="pill">${App.icon('send')} Mail envoyé</span><span class="spacer"></span>
        <span class="small muted">${App.fmtDateTime(s.date)}</span></div></div>
      <div class="mail-scroll" data-scroll>
        <div class="mail-head"><h2>${esc(s.subject)}</h2>${mailDate(s.date, 'Envoyé')}</div>
        <div class="meta">
          <span class="muted">À</span><span>${esc(s.to)}</span>
          ${s.cc ? `<span class="muted">Cc</span><span>${esc(s.cc)}</span>` : ''}
          <span class="muted">Date</span><span>${App.fmtDateTime(s.date)}</span>
          <span class="muted">Boîte</span><span>${esc(acc ? acc.label : '')} · ${esc(s.folder || '')}</span>
          ${s.attachments?.length ? `<span class="muted">Pièces</span><span>${App.icon('paperclip')} ${s.attachments.map(esc).join(', ')}</span>` : ''}
        </div>
        <div class="mail-body pre"${s.htmlChecked && !s.htmlKey ? '' : ` data-html-kind="sent" data-html-id="${esc(s.id)}"`}>${App.mailBodyHtml(s)}</div>
      </div>`;
  }

  App.register('mails', {
    title: 'Mails', icon: 'mail', fit: true,
    async render(el) {
      await App.loadMails();
      if (state.selected && !state.mails.some((m) => m.id === state.selected)) state.selected = null;
      state.sent = (await App.call('sent:list')).sort((a, b) => (a.date < b.date ? 1 : -1));
      const sentMode = state.box === 'sent';
      const listHead = `
        <div class="mlist-head">
          <div class="mlist-title"><h2>${BOX_LABEL[state.box]}</h2><span class="small muted" data-count></span>
            ${state.box === 'trash' && state.mails.some((m) => m.box === 'trash') ? `<button type="button" class="btn btn-sm btn-danger" data-empty-trash>${App.icon('trash-2')} Vider la corbeille</button>` : ''}</div>
          <label class="mlist-search">${App.icon('search')}<input type="search" placeholder="${sentMode ? 'Rechercher (destinataire, objet…)' : 'Rechercher (expéditeur, objet, note…)'}" value="${esc(state.q)}" data-q></label>
        </div>
        ${state.box === 'inbox' ? `<div class="mail-tabs">${STATUS_TABS.map(([id, label]) => `<button class="tab ${state.status === id ? 'active' : ''}" data-st="${id}">${label}</button>`).join('')}</div>` : ''}`;

      if (sentMode && state.selectedSent && !state.sent.some((x) => x.id === state.selectedSent)) state.selectedSent = null;
      el.classList.add('mail-page');
      el.innerHTML = `
        <div class="mail-layout">
          <aside class="card mbox-side" data-side>${sideHtml()}</aside>
          <div class="card mail-list-card">
            ${listHead}
            <div class="mail-list" data-list>${sentMode ? sentListHtml(sentFiltered()) : listHtml(filtered())}</div>
          </div>
          <div class="card mail-detail" data-detail>${sentMode ? await sentDetailHtml(state.selectedSent) : await detailHtml(state.selected)}</div>
        </div>`;
      bindSide(el);
      if (sentMode) {
        const list = el.querySelector('[data-list]');
        const count = () => { el.querySelector('[data-count]').textContent = `${sentFiltered().length} mail(s)`; };
        count();
        el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; list.innerHTML = sentListHtml(sentFiltered()); count(); }));
        list.addEventListener('click', async (e) => {
          const item = e.target.closest('.mail-item');
          if (!item) return;
          state.selectedSent = item.dataset.id;
          list.querySelectorAll('.mail-item').forEach((x) => x.classList.toggle('active', x === item));
          el.querySelector('[data-detail]').innerHTML = await sentDetailHtml(state.selectedSent);
        });
        return;
      }
      bind(el);
    },
    async selftest(el) {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      el = App.$('#view'); // le conteneur de la page reste le même quand on change de dossier
      if (App.$('#view .cat-chips')) throw new Error('l’ancienne rangée de catégories est encore affichée');
      // Onglet « Envoyés » : liste, ouverture d'un mail envoyé, retour aux reçus.
      if (!el.querySelector('[data-sync]')) throw new Error('bouton Relever les mails absent');
      el.querySelector('[data-b="sent"]').click();
      await pause(300);
      const sentItems = el.querySelectorAll('.mail-item');
      if (sentItems.length < 2) throw new Error('les mails envoyés ne s’affichent pas');
      sentItems[0].click();
      await pause(200);
      if (!/chambre double disponible/.test(el.querySelector('[data-detail]').textContent)) throw new Error('le mail envoyé ne s’ouvre pas');
      console.log('SHOT sent');
      await pause(400);
      // Archives et spam : présents, ouverture, remise dans les mails reçus.
      App.$('#view [data-b="archive"]').click();
      await pause(300);
      if (!/Claire Morel/.test(App.$('#view [data-list]').textContent)) throw new Error('le mail archivé n’apparaît pas dans Archives');
      App.$('#view [data-b="spam"]').click();
      await pause(300);
      App.$('#view .mail-item').click();
      await pause(250);
      if (!App.$('#view [data-act="restore"]')) throw new Error('bouton « Remettre dans Reçus » absent');
      console.log('SHOT mails-spam');
      await pause(400);
      App.$('#view [data-act="restore"]').click();
      await pause(400);
      if (App.$('#view .mail-item')) throw new Error('le spam remis dans Reçus est encore dans Spam');
      App.$('#view [data-b="inbox"]').click();
      await pause(300);
      el = App.$('#view');
      if (!/Offre spéciale/.test(el.querySelector('[data-list]').textContent)) throw new Error('le mail remis n’est pas dans les mails reçus');
      el.querySelector('[data-cat="none"]').click();
      if (!el.querySelector('[data-cat="none"].on')) throw new Error('la catégorie ne s’active pas');
      el.querySelector('[data-cat="all"]').click();
      // Mise en forme et liens : gras / italique, lien bleu, confirmation avant d'ouvrir.
      [...el.querySelectorAll('.mail-item')].find((x) => /Marie Dupont/.test(x.textContent)).click();
      await pause(250);
      const body = el.querySelector('.mail-body');
      if (!body.querySelector('b') || !body.querySelector('i')) throw new Error('le gras / l’italique ne s’affichent pas');
      if (body.querySelectorAll('a.mail-link').length < 2) throw new Error('les liens ne sont pas cliquables');
      if (!el.querySelector('.mail-head .mail-date')) throw new Error('date du mail absente en haut à droite');
      el.querySelector('[data-meta-toggle]').click();
      if (!el.querySelector('[data-meta].open')) throw new Error('le dépliant « De » ne s’ouvre pas');
      body.querySelector('a.mail-link').click();
      await pause(200);
      if (!/www\.exemple\.fr|exemple\.fr/.test(App.$('.modal')?.textContent || '')) throw new Error('pas de confirmation avant d’ouvrir le lien');
      console.log('SHOT mails-link');
      await pause(400);
      App.$('.modal [data-close]').click();
      await App.mailViewSelfTest(); // mail HTML : cadre isolé, sans scripts, mise en page conservée
      el.querySelector('[data-meta-toggle]').click();
      const host = App.$('#view');
      if (host.scrollHeight > host.clientHeight + 1) throw new Error(`la page Mails défile (${host.scrollHeight} > ${host.clientHeight})`);
      const listEl = el.querySelector('.mail-list');
      if (getComputedStyle(listEl).overflowY !== 'auto') throw new Error('la liste des mails ne défile pas');
      el.querySelector('[data-st="all"]').click();
      el.querySelector('.mail-item')?.click();
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await wait(200);
      // Menu « ⋯ » : dossier client, archiver, spam, supprimer — et plus les anciennes options.
      el.querySelector('[data-menu]').click();
      if (el.querySelector('.menu').hidden) throw new Error('le menu ⋯ ne s’ouvre pas');
      const mr = el.querySelector('.menu').getBoundingClientRect();
      const top = document.elementFromPoint(mr.left + mr.width / 2, mr.top + 10);
      if (!top || !top.closest('.menu')) throw new Error('le menu ⋯ est caché derrière le mail');
      console.log('SHOT mails-menu');
      await wait(400);
      for (const gone of ['template', 'mailto', 'task', 'note', 'web', 'auto']) if (el.querySelector(`[data-act="${gone}"]`)) throw new Error('option retirée encore présente : ' + gone);
      if (el.querySelectorAll('.mact-row [data-act="archive"], .mact-row > [data-act="spam"], .mact-row > [data-act="trash"]').length !== 0 && !el.querySelector('.menu [data-act="archive"]')) throw new Error('Archiver / Spam / Supprimer ne sont pas dans le menu');
      el.querySelector('[data-act="new-client"]').click();
      await wait(250);
      if (!App.$('.modal [name="name"]')) throw new Error('« Créer un dossier client » n’ouvre pas la fenêtre');
      App.$('.modal [type=submit]').click();
      await wait(400);
      if (!el.querySelector('[data-act="open-client"]')) throw new Error('le menu ne propose pas « Voir le dossier » après création');
      // Statut « En cours » : attribue la personne à la réception
      el.querySelector('[data-status="doing"]').click();
      await wait(200);
      if (!el.querySelector('[data-status="doing"].on')) throw new Error('le statut ne change pas');
      // Fenêtre de réponse : ouverture, insertion d'un modèle, fermeture sans envoyer.
      if (!el.querySelector('[data-act="archive"]') || !el.querySelector('[data-act="spam"]') || !el.querySelector('[data-act="trash"]')) throw new Error('boutons Archiver / Spam / Supprimer absents');
      el.querySelector('[data-act="reply"]').click();
      await wait(300);
      const tpl = App.$('.compose [data-c="tpl"]');
      if (!tpl) throw new Error('la fenêtre de réponse ne s’ouvre pas');
      tpl.value = tpl.options[1].value;
      tpl.dispatchEvent(new Event('change'));
      const ed = App.$('.compose [data-c="text"]');
      if (!/Bonjour/.test(ed.textContent)) throw new Error('le modèle ne s’insère pas');
      // Mise en forme : gras sur le premier mot, puis liste à puces.
      if (App.$$('.compose .rte-btn').length < 10) throw new Error('la barre de mise en forme est absente');
      const firstLine = ed.querySelector('div');
      const r = document.createRange();
      r.selectNodeContents(firstLine);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      App.$('.compose [data-cmd="bold"]').click();
      App.$('.compose [data-cmd="insertUnorderedList"]').click();
      if (!ed.querySelector('b, strong') || !ed.querySelector('ul li')) throw new Error('le gras ou la liste ne s’appliquent pas : ' + ed.innerHTML.slice(0, 200));
      App.$('.compose [data-cmd="undo"]').click();
      App.$('.compose [data-cmd="undo"]').click();
      if (!App.$('.compose [data-c="banner"]')?.checked) throw new Error('la bannière n’apparaît pas dans la réponse');
      const dateBtns = ed.querySelectorAll('.var-date');
      if (dateBtns.length < 2) throw new Error('les dates du modèle ne sont pas des boutons calendrier');
      console.log('SHOT compose');
      await wait(400);
      // Envoi avec des variables non remplies : bloqué, message affiché, fenêtre toujours ouverte.
      App.$('.modal [type=submit]').click();
      await wait(150);
      const err = App.$('.compose [data-c="error"]');
      if (!err || err.hidden || !/Envoi impossible/.test(err.textContent)) throw new Error('le blocage de l’envoi ne s’affiche pas');
      console.log('SHOT compose-blocked');
      await wait(400);
      // Choix d'une date dans le calendrier : le bouton devient du texte.
      dateBtns[0].click();
      await wait(100);
      if (!document.querySelector('.dp-pop')) throw new Error('le calendrier ne s’ouvre pas');
      console.log('SHOT compose-calendar');
      await wait(400);
      App.datePickerPick('2027-03-12');
      await wait(50);
      if (!/12 mars 2027/.test(ed.textContent)) throw new Error('la date choisie ne s’insère pas : ' + ed.textContent.slice(0, 200));
      App.$('.modal [data-close]').click();
      await wait(200);
      // Archiver : le mail quitte les mails reçus et apparaît dans Archives.
      const subj = App.$('#view .mail-detail h2').textContent;
      App.$('#view [data-act="archive"]').click();
      await wait(400);
      App.$('#view [data-b="archive"]').click();
      await wait(300);
      if (!App.$('#view [data-list]').textContent.includes(subj)) throw new Error('le mail archivé n’apparaît pas dans Archives : ' + subj + ' / ' + App.$('#view [data-list]').textContent.slice(0, 300) + ' / toasts: ' + App.$('#toasts').textContent);
      // Corbeille : mettre un mail à la corbeille, le retrouver, le supprimer définitivement.
      App.$('#view [data-b="inbox"]').click();
      await wait(300);
      App.$('#view .mail-item').click();
      await wait(250);
      const trashed = App.$('#view .mail-detail h2').textContent;
      App.$('#view [data-act="trash"]').click();
      await wait(200);
      App.$('.modal [type=submit]').click();
      await wait(400);
      App.$('#view [data-b="trash"]').click();
      await wait(300);
      if (!App.$('#view [data-list]').textContent.includes(trashed)) throw new Error('le mail n’apparaît pas dans la Corbeille');
      App.$('#view .mail-item').click();
      await wait(250);
      console.log('SHOT mails-trash');
      await wait(400);
      App.$('#view [data-act="purge"]').click();
      await wait(200);
      if (!App.$('.modal')) throw new Error('pas de confirmation avant la suppression définitive');
      App.$('.modal [type=submit]').click();
      await wait(400);
      if (App.$('#view [data-list]').textContent.includes(trashed)) throw new Error('le mail n’est pas supprimé définitivement');
      App.$('#view [data-b="inbox"]').click();
      await wait(300);
    },
  });

  function bindSide(el) {
    el.querySelector('[data-empty-trash]')?.addEventListener('click', async (e) => {
      const items = state.mails.filter((m) => m.box === 'trash' && (!state.account || m.accountId === state.account));
      if (!(await App.confirm(`Supprimer définitivement les ${items.length} mail(s) de la corbeille ? Ils seront effacés de la boîte mail et ne pourront plus être récupérés.`, 'Vider la corbeille'))) return;
      e.target.disabled = true;
      let errors = 0;
      for (const m of items) { try { await App.call('mail:purge', m.id); } catch (_) { errors++; } }
      App.toast(errors ? `${errors} mail(s) n'ont pas pu être supprimés` : 'Corbeille vidée', errors ? 'error' : 'ok');
      state.selected = null;
      App.refresh();
    });
    const side = el.querySelector('[data-side]');
    side.addEventListener('click', (e) => {
      if (e.target.closest('[data-edit-cats]')) return App.go('categories');
      const b = e.target.closest('[data-b]');
      if (b && b.dataset.b !== state.box) { state.box = b.dataset.b; state.q = ''; state.selected = null; return App.refresh(); }
      const c = e.target.closest('[data-cat]');
      if (c) {
        state.cat = c.dataset.cat;
        side.querySelectorAll('[data-cat]').forEach((x) => x.classList.toggle('on', x === c));
        el.dispatchEvent(new CustomEvent('mails:filter'));
      }
    });
    side.querySelector('[data-account]')?.addEventListener('change', (e) => { state.account = e.target.value; App.refresh(); });
  }

  function bind(el) {
    const list = el.querySelector('[data-list]');
    const detail = el.querySelector('[data-detail]');
    const side = el.querySelector('[data-side]');
    const redrawList = () => {
      const top = side.scrollTop;
      const items = filtered();
      list.innerHTML = listHtml(items);
      side.innerHTML = sideHtml();
      side.scrollTop = top;
      el.querySelector('[data-count]').textContent = `${items.length} mail(s)`;
    };
    el.querySelector('[data-count]').textContent = `${filtered().length} mail(s)`;
    el.addEventListener('mails:filter', redrawList);

    el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => { state.q = e.target.value; redrawList(); }));
    el.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => {
      state.status = b.dataset.st;
      el.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('active', x === b));
      redrawList();
    }));
    list.addEventListener('click', async (e) => {
      if (e.target.closest('[data-go-settings]')) return App.openMailWizard();
      const item = e.target.closest('.mail-item');
      if (!item) return;
      state.selected = item.dataset.id;
      state.noteOpen = false;
      list.querySelectorAll('.mail-item').forEach((x) => x.classList.toggle('active', x === item));
      detail.innerHTML = await detailHtml(state.selected);
    });

    const redrawDetail = async () => {
      const top = detail.querySelector('[data-scroll]')?.scrollTop || 0;
      detail.innerHTML = await detailHtml(state.selected);
      const sc = detail.querySelector('[data-scroll]');
      if (sc) sc.scrollTop = top;
      redrawList();
    };
    // Menu « ⋯ » : se ferme dès qu'on clique ailleurs.
    const closeMenus = () => detail.querySelectorAll('.menu').forEach((x) => { x.hidden = true; });
    el.addEventListener('mousedown', (e) => { if (!e.target.closest('.menu-wrap')) closeMenus(); });
    // Mémorise si « Destinataire, date et boîte » est déplié, d'un mail à l'autre.
    // Petit bouton à gauche de « De » : affiche / masque le destinataire, la date et la boîte (mémorisé d'un mail à l'autre).
    detail.addEventListener('click', (e) => {
      if (!e.target.closest('[data-meta-toggle]')) return;
      state.metaOpen = !state.metaOpen;
      e.target.closest('[data-meta]').classList.toggle('open', state.metaOpen);
    });

    detail.addEventListener('change', async (e) => {
      const f = e.target.dataset.f;
      if (!f || !state.selected) return;
      const patch = { [f]: e.target.value || (f === 'categoryId' ? null : '') };
      await update(state.selected, patch);
      if (f === 'note') { App.toast('Note enregistrée', 'ok'); if (!e.target.value) { state.noteOpen = false; await redrawDetail(); } return; }
      if (f === 'assignee') { redrawList(); return; }
      await redrawDetail();
    });

    detail.addEventListener('click', async (e) => {
      const menuBtn = e.target.closest('[data-menu]');
      if (menuBtn) { const menu = menuBtn.nextElementSibling; const open = menu.hidden; closeMenus(); menu.hidden = !open; return; }
      const st = e.target.closest('[data-status]')?.dataset.status;
      if (st && state.selected) {
        const cur = state.mails.find((x) => x.id === state.selected);
        const patch = { status: st };
        if (st !== 'todo' && !cur?.assignee && App.me()) patch.assignee = App.me();
        await update(state.selected, patch);
        await redrawDetail();
        return;
      }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act || !state.selected) return;
      e.preventDefault();
      closeMenus();
      if (act === 'note') {
        state.noteOpen = true;
        await redrawDetail();
        detail.querySelector('[data-f="note"]')?.focus();
        return;
      }
      const m = await App.call('mail:get', state.selected);
      const acc = App.settings.accounts.find((a) => a.id === m.accountId);
      if (act === 'open-client') return App.openClient(e.target.closest('[data-client]').dataset.client);
      if (act === 'new-client') {
        if (await App.createClient({ name: m.fromName || m.from, emails: [m.from] })) await redrawDetail();
        return;
      }
      const to = m.replyTo || m.from;
      const reSubject = /^re\s*:/i.test(m.subject) ? m.subject : 'RE: ' + m.subject;
      if (act === 'done') { await update(m.id, { status: 'done', assignee: m.assignee || App.me() }); await redrawDetail(); }
      if (act === 'take') { await update(m.id, { status: 'doing', assignee: App.me() || m.assignee }); await redrawDetail(); }
      if (act === 'auto') { await update(m.id, { resetCategory: true }); await redrawDetail(); }
      if (act === 'reply') composeReply(m, false);
      if (act === 'template') composeReply(m, true);
      if (act === 'mailto') App.call('open:external', `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(reSubject)}`);
      if (['archive', 'spam', 'trash', 'restore', 'purge'].includes(act)) {
        if (act === 'trash' && !(await App.confirm('Mettre ce mail à la corbeille ? Vous pourrez le retrouver dans le dossier Corbeille, le remettre dans Reçus ou le supprimer définitivement.', 'Mettre à la corbeille'))) return;
        if (act === 'purge' && !(await App.confirm('Supprimer définitivement ce mail ? Il sera effacé de la boîte mail et ne pourra plus être récupéré.', 'Supprimer définitivement'))) return;
        // Le mail quitte la liste affichée : on ouvre le suivant.
        const ids = filtered().map((x) => x.id);
        const next = ids[ids.indexOf(m.id) + 1] || ids[ids.indexOf(m.id) - 1] || null;
        const btn = e.target.closest('[data-act]');
        if (btn.tagName === 'BUTTON') btn.disabled = true;
        try {
          await App.call(`mail:${act}`, m.id, App.me());
          App.toast({ purge: 'Mail supprimé définitivement', trash: 'Mail mis à la corbeille', archive: 'Mail rangé dans les Archives', spam: 'Mail rangé dans les Spam', restore: 'Mail remis dans les mails reçus' }[act], 'ok');
          state.selected = next;
          App.refresh();
        } catch (err) {
          if (btn.tagName === 'BUTTON') btn.disabled = false;
          App.toast(err.message, 'error');
        }
      }
      if (act === 'web') {
        const url = webmailUrl(m, acc);
        if (url) App.call('open:external', url); else App.toast('Pas de webmail connu pour cette boîte', 'error');
      }
      if (act === 'task') {
        App.editTask({ title: `Mail : ${m.subject}`, notes: `De : ${m.fromName} <${m.from}>` });
      }
    });
  }
})();
