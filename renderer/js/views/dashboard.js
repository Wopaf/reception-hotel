/* Tableau de bord : l'essentiel du moment en un coup d'œil. */
(function () {
  const { esc } = App;

  const initials = (s) => String(s || '?').split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

  const panel = (icon, title, action, body, cls = '') => `
    <section class="card dash-panel ${cls}">
      <div class="dash-panel-head"><h2>${App.icon(icon)} ${title}</h2>${action || ''}</div>
      <div class="dash-panel-body">${body}</div>
    </section>`;

  App.register('dashboard', {
    title: 'Tableau de bord', icon: 'layout-dashboard',
    async render(el) {
      const [mails, notes, contacts, faq, lost, folders] = await Promise.all([
        App.loadMails(), App.db.list('handover'), App.db.list('contacts'), App.db.list('faq'), App.db.list('lostFound'), App.call('clients:list'),
      ]);
      const now = new Date();
      const clientsDue = App.clientsToReview(folders).length;
      const lostDue = App.lostToReview(lost).length; // durée de conservation dépassée
      const inbox = mails.filter((m) => !m.box); // hors archives et spam
      const toShow = [...inbox].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 7); // les plus récents
      const unread = App.me() ? App.unreadHandover(notes) : [];
      const unreadIds = new Set(unread.map((n) => n.id));
      const lastNotes = [...notes].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 3);

      // Répartition des mails reçus par catégorie (barres).
      const byCat = {};
      for (const m of inbox) byCat[m.categoryId || ''] = (byCat[m.categoryId || ''] || 0) + 1;
      const catRows = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
      const catMax = Math.max(1, ...catRows.map((r) => r[1]));
      const catName = (id) => App.categories.find((c) => c.id === id)?.name || 'Non classé';


      const mailsBody = toShow.length ? `<div class="dash-mails">${toShow.map((m) => `
          <button type="button" class="dash-mail" data-mail="${esc(m.id)}">
            <span class="client-avatar">${esc(initials(m.fromName || m.from))}</span>
            <span class="grow">
              <span class="dash-mail-top"><b class="ellipsis">${esc(m.fromName || m.from)}</b><span class="small muted nowrap">${App.fmtShort(m.date)}</span></span>
              <span class="ellipsis dash-mail-subj">${esc(m.subject)}</span>
            </span>
            ${App.catPill(m.categoryId)}
          </button>`).join('')}</div>`
        : `<div class="dash-empty">${App.icon('mail')} Aucun mail reçu.</div>`;
      const catsBody = catRows.length ? `<div class="dash-bars">${catRows.map(([id, n]) => `
          <div class="dash-bar"><span class="ellipsis">${esc(catName(id))}</span><span class="dash-bar-track"><span style="width:${Math.round((n / catMax) * 100)}%"></span></span><b>${n}</b></div>`).join('')}</div>` : '';

      const notesBody = lastNotes.length ? lastNotes.map((n) => `
          <div class="dash-note ${n.important ? 'important' : ''} ${unreadIds.has(n.id) ? 'unread' : ''}" data-go="handover">
            <div class="small muted">${n.important ? `<span class="pill st-todo">${App.icon('triangle-alert')} Important</span> ` : ''}${unreadIds.has(n.id) ? '<span class="pill">Non lue</span> ' : ''}<b>${esc(n.author || '—')}</b> · ${esc(n.shift || '')} · ${App.fmtShort(n.createdAt)}</div>
            <div class="dash-note-text">${esc(n.text)}</div>
          </div>`).join('') : `<div class="dash-empty">${App.icon('notebook-pen')} Aucune note de passation.</div>`;

      // Répertoire : les numéros de téléphone, rangés par catégorie (urgences en premier). Un clic copie le numéro.
      const CAT_ORDER = ['Urgences', 'Taxis / transports', 'Restaurants', 'Techniciens / dépannage', 'Fournisseurs', 'Direction / équipe', 'Tourisme / loisirs', 'Santé', 'Autre'];
      const withPhone = contacts.filter((x) => String(x.phone || '').trim());
      const groups = {};
      for (const x of withPhone) (groups[x.category || 'Autre'] ||= []).push(x);
      const order = Object.keys(groups).sort((a, b) => ((CAT_ORDER.indexOf(a) + 1) || 99) - ((CAT_ORDER.indexOf(b) + 1) || 99) || a.localeCompare(b, 'fr'));
      const dirBody = withPhone.length ? `
        <label class="dash-dir-search">${App.icon('search')}<input type="search" data-dir-q placeholder="Rechercher un contact, une catégorie…"></label>
        <div class="dash-dir">${order.map((g) => `
          <div class="dash-dir-group" data-dir-group>
            <div class="dash-dir-cat">${esc(g)}</div>
            ${groups[g].sort((a, b) => a.name.localeCompare(b.name, 'fr')).map((x) => `
              <button type="button" class="dash-dir-row" data-copy-phone="${esc(x.phone)}" data-dir-text="${esc(`${x.name} ${g} ${x.phone} ${x.notes || ''}`)}" title="Cliquer pour copier le numéro${x.notes ? ' — ' + esc(x.notes) : ''}">
                <span class="grow ellipsis"><b>${esc(x.name)}</b>${x.notes ? `<span class="small muted"> · ${esc(x.notes)}</span>` : ''}</span>
                <span class="dash-dir-phone nowrap">${esc(x.phone)}</span>
                <span class="dash-dir-copy">${App.icon('copy')}</span>
              </button>`).join('')}
          </div>`).join('')}
          <div class="dash-empty" data-dir-none hidden>${App.icon('search')} Aucun contact ne correspond.</div>
        </div>`
        : `<div class="dash-empty">${App.icon('book-user')} Aucun numéro dans le répertoire. <button class="btn btn-sm" data-go="contacts">Ajouter un contact</button></div>`;

      // Infos clients : toutes les infos, recherche tolérante aux fautes ; un clic copie la réponse,
      // les boutons au survol permettent de modifier ou supprimer (c'est le seul endroit où on les gère).
      const faqRows = (q) => {
        const found = faq.map((f) => ({ f, score: App.fuzzyScore(q, `${f.question} ${q ? f.answer : ''}`) }))
          .filter((x) => x.score > 0)
          .sort((a, b) => b.score - a.score || a.f.question.localeCompare(b.f.question, 'fr'));
        return found.map(({ f }) => `
          <div class="dash-faq-row" role="button" tabindex="0" data-copy-answer="${esc(f.id)}" title="Cliquer pour copier la réponse">
            <span class="dash-faq-q"><b class="ellipsis">${esc(f.question)}</b>
              <span class="dash-faq-acts">
                <button type="button" class="icon-btn" data-faq-copy="${esc(f.id)}" title="Copier la réponse">${App.icon('copy')}</button>
                <button type="button" class="icon-btn" data-faq-edit="${esc(f.id)}" title="Modifier">${App.icon('pencil')}</button>
                <button type="button" class="icon-btn" data-faq-del="${esc(f.id)}" title="Supprimer">${App.icon('trash-2')}</button>
              </span></span>
            <span class="dash-faq-a">${esc(f.answer)}</span>
          </div>`).join('') || `<div class="dash-empty">${App.icon('search')} Aucune info trouvée.</div>`;
      };
      const faqBody = faq.length ? `
        <label class="dash-dir-search">${App.icon('search')}<input type="search" data-faq-q placeholder="Une question de client ? Parking, wifi, petit-déjeuner…"></label>
        <div class="dash-faq" data-faq-list>${faqRows('')}</div>`
        : `<div class="dash-empty">${App.icon('lightbulb')} Aucune info client pour l’instant. <button class="btn btn-sm" data-faq-new>${App.icon('plus')} Ajouter une info</button></div>`;

      el.innerHTML = `
        <div class="dash">
          <header class="dash-head dash-clock">
            <div class="dash-time" data-dash-time></div>
            <div class="dash-date" data-dash-date></div>
          </header>
          ${App.me() ? '' : `<div class="dash-tip">${App.icon('info')} Choisissez votre nom dans « À la réception », en haut du menu, pour suivre les notes lues et savoir qui fait quoi.</div>`}
          ${App.settings.accounts.length ? '' : `<div class="card connect-cta">
            <span class="update-icon">${App.icon('mail')}</span>
            <div class="grow"><h3>Aucune boîte mail connectée</h3><div class="muted small">Un assistant vous guide pas à pas : il suffit de connaître l'adresse mail et son mot de passe.</div></div>
            <button class="btn btn-primary" data-connect-mail>Connecter une boîte mail</button></div>`}

          <!-- Passation en haut de page, sur toute la largeur : la première chose à lire en arrivant. -->
          ${panel('notebook-pen', 'Passation', `<button class="btn btn-sm" data-go="handover">Tout voir ${App.icon('arrow-right')}</button>`, notesBody, 'dash-handover')}

          ${lostDue ? `<div class="dash-tip">${App.icon('history')}<span class="grow">${lostDue} objet${lostDue > 1 ? 's' : ''} trouvé${lostDue > 1 ? 's' : ''} à vérifier : la durée de conservation est dépassée.</span><button type="button" class="btn btn-sm" data-lf-due>Vérifier</button></div>` : ''}
          ${clientsDue ? `<div class="dash-tip">${App.icon('history')}<span class="grow">${clientsDue} dossier${clientsDue > 1 ? 's' : ''} client${clientsDue > 1 ? 's' : ''} à vérifier : la durée de conservation est dépassée.</span><button type="button" class="btn btn-sm" data-cl-due>Vérifier</button></div>` : ''}
          <div class="dash-grid">
            <div class="dash-col">
              ${panel('mail', 'Derniers mails reçus', `<button class="btn btn-sm" data-go="mails">Tout voir ${App.icon('arrow-right')}</button>`, mailsBody + catsBody)}
            </div>
            <div class="dash-col">
              ${panel('book-user', 'Répertoire', `<button class="btn btn-sm" data-go="contacts">Tout voir ${App.icon('arrow-right')}</button>`, dirBody, 'dash-directory')}
              ${panel('lightbulb', 'Infos clients', `<button class="btn btn-sm" data-faq-new title="Ajouter une info client">${App.icon('plus')} Ajouter</button>`, faqBody, 'dash-faq-panel')}
            </div>
          </div>
        </div>`;

      el.addEventListener('click', async (e) => {
        if (e.target.closest('[data-cl-due]')) { await App.go('clients'); App.$('#view [data-cl-review]')?.click(); return; }
        if (e.target.closest('[data-lf-due]')) { await App.go('lostFound'); App.$('#view [data-lf-review]')?.click(); return; }
        const mail = e.target.closest('[data-mail]');
        if (mail) return App.openMail(mail.dataset.mail);
        if (e.target.closest('[data-faq-new]')) { if (await App.newFaq()) { App.toast('Info ajoutée', 'ok'); App.refresh(); } return; }
        const fEdit = e.target.closest('[data-faq-edit]');
        if (fEdit) { if (await App.editFaq(faq.find((f) => f.id === fEdit.dataset.faqEdit))) { App.toast('Info modifiée', 'ok'); App.refresh(); } return; }
        const fDel = e.target.closest('[data-faq-del]');
        if (fDel) {
          const f = faq.find((x) => x.id === fDel.dataset.faqDel);
          if (f && await App.confirm(`Supprimer l’info « ${f.question} » ?`, 'Supprimer')) { await App.db.remove('faq', f.id); App.toast('Info supprimée', 'ok'); App.refresh(); }
          return;
        }
        const ans = e.target.closest('[data-copy-answer]') || e.target.closest('[data-faq-copy]');
        if (ans) return App.copy(faq.find((f) => f.id === (ans.dataset.copyAnswer || ans.dataset.faqCopy))?.answer || '', 'Réponse copiée');
        const phone = e.target.closest('[data-copy-phone]');
        if (phone) return App.copy(phone.dataset.copyPhone, `Numéro copié : ${phone.dataset.copyPhone}`);
        const go = e.target.closest('[data-go]');
        if (go) App.go(go.dataset.go);
      });
      el.querySelector('[data-faq-q]')?.addEventListener('input', App.debounce((e) => { el.querySelector('[data-faq-list]').innerHTML = faqRows(e.target.value); }, 150));
      // Recherche dans le répertoire (nom, catégorie, numéro, notes).
      el.querySelector('[data-dir-q]')?.addEventListener('input', (e) => {
        const q = e.target.value;
        let any = false;
        el.querySelectorAll('[data-dir-group]').forEach((g) => {
          let shown = 0;
          g.querySelectorAll('[data-copy-phone]').forEach((r) => { const ok = App.match(q, r.dataset.dirText); r.hidden = !ok; if (ok) shown++; });
          g.hidden = !shown;
          if (shown) any = true;
        });
        el.querySelector('[data-dir-none]').hidden = any;
      });
      // Heure et date en haut, mises à jour tant que le tableau de bord est affiché.
      const tick = () => {
        const d = new Date();
        el.querySelector('[data-dash-time]').textContent = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        el.querySelector('[data-dash-date]').textContent = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      };
      tick();
      const timer = setInterval(() => (el.isConnected ? tick() : clearInterval(timer)), 5000);
      el.querySelector('[data-connect-mail]')?.addEventListener('click', () => App.openMailWizard());
    },
    async selftest(el) {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      if (el.querySelector('.dash-tile')) throw new Error('les tuiles chiffrées sont encore affichées');
      if (!el.querySelector('.dash-handover') || el.querySelector('.dash-handover').compareDocumentPosition(el.querySelector('.dash-grid')) !== Node.DOCUMENT_POSITION_FOLLOWING) throw new Error('la passation n’est pas en haut du tableau de bord');
      if (!el.querySelector('.dash-mail')) throw new Error('derniers mails absents');
      if (!el.querySelector('.dash-directory [data-copy-phone]')) throw new Error('les numéros du répertoire ne s’affichent pas');
      if (el.querySelector('.dash-task')) throw new Error('les tâches sont encore affichées à droite');
      const faqPanel = el.querySelector('.dash-faq-panel');
      if (!faqPanel || faqPanel.compareDocumentPosition(el.querySelector('.dash-directory')) !== Node.DOCUMENT_POSITION_PRECEDING) throw new Error('le panneau Infos clients n’est pas sous le répertoire');
      const fq = el.querySelector('[data-faq-q]');
      fq.value = 'wiffi';
      fq.dispatchEvent(new Event('input'));
      await wait(300);
      if (!/wifi/i.test(el.querySelector('[data-faq-list]').textContent)) throw new Error('la recherche des infos clients ne trouve pas « wifi »');
      fq.value = '';
      fq.dispatchEvent(new Event('input'));
      await wait(250);
      // Gestion complète depuis le tableau de bord : modifier puis supprimer une info.
      const tmp = await App.db.upsert('faq', { question: 'Zz test info', answer: 'Réponse test' });
      await App.refresh();
      const v = App.$('#view');
      if (App.$('.nav-item[data-view="faq"]')) throw new Error('la page Infos clients est encore dans le menu');
      if (App.$('.nav-item[data-view="contacts"]')) throw new Error('le Répertoire est encore dans le menu');
      if (!v.querySelector('[data-go="contacts"]')) throw new Error('le tableau de bord ne mène plus au Répertoire');
      if (v.querySelector('[data-go="faq"]')) throw new Error('le bouton « Tout voir » des infos clients est encore là');
      v.querySelector(`[data-faq-edit="${tmp.id}"]`).click();
      await wait(250);
      const m = App.$('.modal');
      if (!m) throw new Error('la fenêtre de modification de l’info ne s’ouvre pas');
      m.querySelector('[name="answer"]').value = 'Réponse modifiée';
      m.querySelector('[type=submit]').click();
      await wait(400);
      if ((await App.db.list('faq')).find((f) => f.id === tmp.id)?.answer !== 'Réponse modifiée') throw new Error('l’info n’est pas modifiée');
      App.$('#view').querySelector(`[data-faq-del="${tmp.id}"]`).click();
      await wait(250);
      const ms = App.$$('.modal');
      ms[ms.length - 1].querySelector('[type=submit]').click();
      await wait(400);
      if ((await App.db.list('faq')).some((f) => f.id === tmp.id)) throw new Error('l’info n’est pas supprimée');
      const q = el.querySelector('[data-dir-q]');
      q.value = 'zzzz';
      q.dispatchEvent(new Event('input'));
      if (el.querySelector('[data-dir-none]').hidden) throw new Error('la recherche du répertoire ne filtre pas');
      q.value = '';
      q.dispatchEvent(new Event('input'));
      if (App.$('#view [data-new-note]') || App.$('#view .dash-hello')) throw new Error('« Bonjour » ou le bouton « Note de passation » sont encore en haut du tableau de bord');
      if (!/^\d{2}:\d{2}$/.test(App.$('#view [data-dash-time]').textContent)) throw new Error('l’heure ne s’affiche pas en haut du tableau de bord');
      App.$('#view').scrollTop = 0;
      console.log('SHOT dashboard-view');
      await wait(400);
    },
  });
})();
