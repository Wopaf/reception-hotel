/* Objets trouvés : liste avec pictogrammes (choisis d'après le nom de l'objet), client éventuel et bouton pour le contacter. */
(function () {
  const { esc } = App;
  const state = { tab: 'kept', q: '' };

  // Mots du nom de l'objet → pictogramme. Les règles les plus précises d'abord.
  const RULES = [
    [/telephone|portable|smartphone|iphone|samsung|android|mobile/, 'smartphone'],
    [/ordinateur|laptop|macbook|\bpc\b/, 'laptop'],
    [/tablette|ipad|liseuse|kindle/, 'tablet'],
    [/ecouteur|casque|airpods|enceinte/, 'headphones'],
    [/chargeur|adaptateur|prise|batterie externe|powerbank/, 'plug-zap'],
    [/cable|fil usb|usb/, 'cable'],
    [/appareil photo|camera|camescope|gopro/, 'camera'],
    [/console|manette|nintendo|switch|game ?boy/, 'gamepad-2'],
    [/lunette/, 'glasses'],
    [/montre/, 'watch'],
    [/bague|collier|bracelet|boucle|bijou|pendentif|alliance|broche/, 'gem'],
    [/cle|clef|badge|trousseau/, 'key'],
    [/portefeuille|porte-monnaie|porte monnaie|porte-carte|billet|argent/, 'wallet'],
    [/carte bancaire|carte bleue|\bcb\b|carte de credit|carte vitale/, 'credit-card'],
    [/passeport|carte d.identite|permis|piece d.identite|\bcni\b/, 'id-card'],
    [/valise|bagage/, 'luggage'],
    [/sac a dos|cartable/, 'backpack'],
    [/sac|pochette|cabas|tote/, 'shopping-bag'],
    [/sacoche|mallette|attache-case|porte-document/, 'briefcase'],
    [/chaussure|basket|botte|sandale|tong|escarpin|mocassin|chausson|pantoufle/, 'footprints'],
    [/chaussette|pull|veste|manteau|chemise|t-shirt|tee-shirt|tshirt|pantalon|jean|robe|jupe|echarpe|foulard|gant|bonnet|casquette|chapeau|maillot|short|pyjama|sweat|gilet|blouson|doudoune|vetement|cravate|ceinture|soutien|culotte|calecon|slip|peignoir/, 'shirt'],
    [/parapluie|ombrelle/, 'umbrella'],
    [/livre|roman|carnet|cahier|agenda|bd\b|magazine/, 'book'],
    [/document|papier|dossier|lettre|facture|ordonnance|billet de train|billet d.avion/, 'file-text'],
    [/stylo|crayon|feutre/, 'pen-line'],
    [/medicament|pilule|comprime|traitement|insuline|ventoline/, 'pill'],
    [/parfum|maquillage|trousse de toilette|brosse|peigne|rasoir|creme|deodorant|shampo|seche-cheveux|lisseur/, 'spray-can'],
    [/bouteille|gourde|thermos|tasse|mug|biberon/, 'glass-water'],
    [/jouet|peluche|doudou|poupee|lego|figurine|ballon/, 'toy-brick'],
  ];
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  App.lostIcon = (name) => (RULES.find(([re]) => re.test(norm(name))) || [null, 'package'])[1];

  // Noms connus → adresse mail : dossiers clients d'abord, puis expéditeurs des mails reçus.
  async function knownPeople() {
    const map = new Map();
    const add = (name, email) => {
      name = String(name || '').trim(); email = String(email || '').trim();
      if (!name || !email.includes('@') || name.includes('@')) return;
      const k = norm(name);
      if (!map.has(k)) map.set(k, { name, email });
    };
    try { for (const c of await App.call('clients:list')) add(c.name, (c.emails || [])[0]); } catch (_) { /* pas de dossiers */ }
    for (const m of App.mailsCache?.() || []) add(m.fromName, m.from);
    return map;
  }
  const guestOf = (x) => (x.guestKnown && x.guestName ? x.guestName : '');

  // Écrire au client : nouveau mail, objet pré-rempli.
  async function contact(x) {
    if (!x.guestEmail) return;
    await App.composeMail({
      title: 'Contacter le client', to: x.guestEmail, accounts: true,
      subject: `Objet trouvé : ${x.item}`,
      firstName: x.guestName || '',
      send: (draft) => App.call('mail:compose', draft),
      sentToast: 'Mail envoyé au client',
    });
  }

  const nowLocal = () => App.datetimeValue(new Date());
  const placeOf = (x) => x.location || (x.room ? `Chambre ${x.room}` : '');
  const kept = (x) => !x.status || x.status === 'En stock';

  const FIELDS = [
    { name: 'item', label: 'Objet', required: true, full: true, placeholder: 'Ex. : chargeur de téléphone blanc, écharpe bleue…' },
    { name: 'location', label: 'Où a-t-il été trouvé ?', full: true, placeholder: 'Ex. : chambre 112, salle du petit-déjeuner, hall…' },
    { name: 'date', label: 'Trouvé le', type: 'datetime' },
    { name: 'foundBy', label: 'Trouvé par', type: 'staff' },
    { name: 'storage', label: 'Rangé où ?', placeholder: 'Ex. : boîte n°3, bagagerie' },
    { name: 'notes', label: 'Notes', type: 'textarea', rows: 2, full: true },
  ];

  // Nouvel objet ou modification : le pictogramme se met à jour pendant qu'on tape le nom de l'objet.
  async function edit(x) {
    const values = x ? { ...x, location: placeOf(x) } : { date: nowLocal(), foundBy: App.me(), status: 'En stock' };
    const saved = await App.modal({
      title: x ? 'Modifier l’objet' : 'Nouvel objet trouvé', cls: 'lf-modal',
      html: `<div class="lf-form-head"><span class="lf-ico lg" data-lf-preview>${App.icon(App.lostIcon(values.item))}</span>
          <span class="small muted">Le pictogramme est choisi automatiquement d’après le nom de l’objet.</span></div>
        ${App.formHtml(FIELDS, values)}
        <div class="lf-guest">
          <div class="lf-guest-head"><span>Client</span>
            <div class="seg" data-guest-mode>
              <button type="button" class="seg-btn ${values.guestKnown ? '' : 'on'}" data-known="0">Client inconnu</button>
              <button type="button" class="seg-btn ${values.guestKnown ? 'on' : ''}" data-known="1">Client connu</button>
            </div>
          </div>
          <div class="lf-guest-fields" data-guest-fields ${values.guestKnown ? '' : 'hidden'}>
            <label class="field"><span>Nom du client</span><input type="text" data-guest-name list="lf-people" value="${esc(values.guestName || '')}" placeholder="Ex. : Marie Dupont" autocomplete="off"></label>
            <label class="field"><span>Adresse mail</span><input type="email" data-guest-email value="${esc(values.guestEmail || '')}" placeholder="adresse@exemple.fr"></label>
            <datalist id="lf-people"></datalist>
            <span class="lf-guest-hint small muted" data-guest-hint></span>
          </div>
        </div>`,
      submitLabel: x ? 'Enregistrer' : 'Ajouter l’objet',
      async onOpen(body) {
        const item = body.querySelector('[name="item"]');
        item.addEventListener('input', () => { body.querySelector('[data-lf-preview]').innerHTML = App.icon(App.lostIcon(item.value)); });
        // Client inconnu / connu
        body.querySelector('[data-guest-mode]').addEventListener('click', (e) => {
          const b = e.target.closest('[data-known]');
          if (!b) return;
          body.querySelectorAll('[data-known]').forEach((x) => x.classList.toggle('on', x === b));
          body.querySelector('[data-guest-fields]').hidden = b.dataset.known !== '1';
          if (b.dataset.known === '1') body.querySelector('[data-guest-name]').focus();
        });
        // Nom connu dans les mails ou les dossiers → adresse mail remplie automatiquement.
        const people = await knownPeople();
        body.querySelector('#lf-people').innerHTML = [...people.values()].map((p) => `<option value="${esc(p.name)}">${esc(p.email)}</option>`).join('');
        const nameIn = body.querySelector('[data-guest-name]');
        const mailIn = body.querySelector('[data-guest-email]');
        const hint = body.querySelector('[data-guest-hint]');
        let auto = '';
        nameIn.addEventListener('input', () => {
          const found = people.get(norm(nameIn.value.trim()));
          if (found && (!mailIn.value || mailIn.value === auto)) {
            mailIn.value = found.email; auto = found.email;
            hint.textContent = 'Adresse trouvée dans les mails reçus.';
          } else if (!found && mailIn.value === auto) {
            mailIn.value = ''; auto = ''; hint.textContent = '';
          }
        });
        mailIn.addEventListener('input', () => { auto = ''; hint.textContent = ''; });
      },
      onSubmit: (body) => {
        const v = App.readForm(body, FIELDS);
        const known = body.querySelector('[data-known="1"]').classList.contains('on');
        const guestName = body.querySelector('[data-guest-name]').value.trim();
        const guestEmail = body.querySelector('[data-guest-email]').value.trim();
        if (known && guestEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail)) throw new Error('Adresse mail du client invalide.');
        Object.assign(v, known && (guestName || guestEmail) ? { guestKnown: true, guestName, guestEmail } : { guestKnown: false, guestName: '', guestEmail: '' });
        const data = { ...(x || { status: 'En stock' }), ...v };
        if (x?.room && v.location !== placeOf(x)) delete data.room; // l'ancien champ « chambre » est remplacé par le lieu
        return App.db.upsert('lostFound', data);
      },
    });
    if (saved) { App.toast(x ? 'Objet modifié' : 'Objet ajouté', 'ok'); App.refresh(); }
  }

  // Fiche d'un objet : informations, puis Modifier / Rendu / Supprimer.
  async function show(x) {
    const row = (label, value) => (value ? `<div class="lf-row"><span class="muted">${label}</span><span>${esc(value)}</span></div>` : '');
    await App.modal({
      title: 'Objet trouvé', cls: 'lf-modal', cancelLabel: 'Fermer',
      html: `
        <div class="lf-detail-head">
          <span class="lf-ico lg">${App.icon(App.lostIcon(x.item))}</span>
          <div class="grow"><h3>${esc(x.item)}</h3>${kept(x) ? '<span class="pill st-doing">En stock</span>' : `<span class="pill st-done">${esc(x.status)}</span>`}</div>
        </div>
        <div class="lf-rows">
          ${row('Trouvé le', App.fmtDateTime(x.date))}
          ${row('Lieu', placeOf(x))}
          ${row('Client', x.guestKnown ? [x.guestName, x.guestEmail].filter(Boolean).join(' · ') : 'Client inconnu')}
          ${row('Trouvé par', x.foundBy)}
          ${row('Rangé', x.storage)}
          ${row('Notes', x.notes)}
          ${!kept(x) ? row('Rendu', x.returnInfo) : ''}
        </div>
        <div class="lf-actions">
          <button type="button" class="btn" data-lf="edit">${App.icon('pencil')} Modifier</button>
          ${x.guestEmail ? `<button type="button" class="btn" data-lf="contact">${App.icon('send')} Contacter le client</button>` : ''}
          ${kept(x)
            ? `<button type="button" class="btn btn-primary" data-lf="back">${App.icon('check')} Rendu au client</button>`
            : `<button type="button" class="btn" data-lf="restock">${App.icon('undo-2')} Remettre en stock</button>`}
          <span class="spacer"></span>
          <button type="button" class="icon-btn lf-del" data-lf="del" title="Supprimer cet objet">${App.icon('trash-2')}</button>
        </div>`,
      onOpen(body, close) {
        body.addEventListener('click', async (e) => {
          const act = e.target.closest('[data-lf]')?.dataset.lf;
          if (!act) return;
          if (act === 'edit') { close(); return edit(x); }
          if (act === 'contact') { close(); return contact(x); }
          if (act === 'back') {
            await App.db.upsert('lostFound', { id: x.id, status: 'Rendu au client', returnInfo: `Rendu le ${new Date().toLocaleDateString('fr-FR')}${App.me() ? ' par ' + App.me() : ''}` });
            App.toast('Objet marqué comme rendu', 'ok');
          }
          if (act === 'restock') { await App.db.upsert('lostFound', { id: x.id, status: 'En stock', returnInfo: '' }); App.toast('Objet remis en stock', 'ok'); }
          if (act === 'del') {
            if (!(await App.confirm(`Supprimer « ${x.item} » des objets trouvés ?`, 'Supprimer'))) return;
            await App.db.remove('lostFound', x.id);
            App.toast('Objet supprimé', 'ok');
          }
          close();
          App.refresh();
        });
      },
    });
  }

  App.register('lostFound', {
    title: 'Objets trouvés', icon: 'package-search',
    async render(el) {
      const all = (await App.db.list('lostFound')).sort((a, b) => String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || '')));
      const TABS = [['kept', 'En stock', kept], ['back', 'Rendus', (x) => !kept(x)], ['all', 'Tous', () => true]];
      const tab = TABS.find((t) => t[0] === state.tab) || TABS[0];
      const items = all.filter((x) => tab[2](x) && App.match(state.q, x.item, x.location, x.room, x.notes, x.storage, x.foundBy, x.guestName, x.guestEmail));
      el.innerHTML = `
        <div class="toolbar">
          <div class="tabs" style="margin:0;border:0">${TABS.map(([id, label, f]) => `<button class="tab ${state.tab === id ? 'active' : ''}" data-tab="${id}">${label}<span class="n">${all.filter(f).length}</span></button>`).join('')}</div>
          <label class="mlist-search lf-search">${App.icon('search')}<input type="search" placeholder="Rechercher un objet, un lieu, un client…" value="${esc(state.q)}" data-q></label>
          <span class="spacer"></span>
          <button class="btn btn-primary" data-new>${App.icon('plus')} Objet trouvé</button>
        </div>
        ${items.length ? `<div class="lf-list card">${items.map((x) => `
          <div class="lf-item ${kept(x) ? '' : 'returned'}" data-id="${esc(x.id)}" role="button" tabindex="0">
            <span class="lf-ico sm">${App.icon(App.lostIcon(x.item))}</span>
            <span class="lf-main">
              <span class="lf-name">${esc(x.item)}</span>
              <span class="lf-meta">${esc(App.fmtShort(x.date))}${placeOf(x) ? ' · ' + esc(placeOf(x)) : ''}${x.storage ? ' · rangé : ' + esc(x.storage) : ''}</span>
            </span>
            <span class="lf-guest-cell">${guestOf(x) ? `${App.icon('user')}<span class="ellipsis">${esc(guestOf(x))}</span>` : '<span class="muted">Client inconnu</span>'}</span>
            ${kept(x) ? '<span class="pill st-doing">En stock</span>' : '<span class="pill st-done">Rendu</span>'}
            ${x.guestEmail ? `<button type="button" class="btn btn-sm" data-contact="${esc(x.id)}" title="Écrire à ${esc(x.guestEmail)}">${App.icon('send')} Contacter</button>` : '<span class="lf-nocontact"></span>'}
          </div>`).join('')}</div>`
          : `<div class="empty card">${App.icon('package-search')}<br>${state.q ? 'Aucun objet ne correspond.' : state.tab === 'kept' ? 'Aucun objet en stock.' : 'Aucun objet.'}</div>`}`;
      el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { state.tab = b.dataset.tab; App.refresh(); }));
      el.querySelector('[data-q]').addEventListener('input', App.debounce((e) => {
        state.q = e.target.value;
        App.refresh().then(() => { const n = App.$('#view [data-q]'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); });
      }, 300));
      el.querySelector('[data-new]').addEventListener('click', () => edit());
      el.addEventListener('click', (e) => {
        const c = e.target.closest('[data-contact]');
        if (c) return contact(all.find((x) => x.id === c.dataset.contact));
        const row = e.target.closest('.lf-item');
        if (row) show(all.find((x) => x.id === row.dataset.id));
      });
      el.addEventListener('keydown', (e) => {
        const row = e.target.closest('.lf-item');
        if (row && e.key === 'Enter') show(all.find((x) => x.id === row.dataset.id));
      });
    },
    async selftest() {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      // Pictogrammes choisis d'après le nom.
      for (const [name, icon] of [['chaussette rouge', 'shirt'], ['Chargeur de téléphone', 'smartphone'], ['chargeur ordinateur', 'laptop'], ['Écharpe en laine', 'shirt'], ['Lunettes de soleil', 'glasses'], ['truc bizarre', 'package']]) {
        if (App.lostIcon(name) !== icon) throw new Error(`« ${name} » donne le pictogramme ${App.lostIcon(name)} au lieu de ${icon}`);
      }
      App.$('#view [data-new]').click();
      await wait(250);
      const m = App.$('.lf-modal');
      if (!m) throw new Error('la fenêtre « Nouvel objet trouvé » ne s’ouvre pas');
      for (const gone of ['room', 'guest', 'status', 'returnInfo']) if (m.querySelector(`[name="${gone}"]`)) throw new Error(`le champ « ${gone} » est encore dans le formulaire`);
      const item = m.querySelector('[name="item"]');
      item.value = 'Chaussette bleue';
      item.dispatchEvent(new Event('input'));
      m.querySelector('[name="location"]').value = 'Chambre 204';
      if (!m.querySelector('[data-known="0"]').classList.contains('on') || !m.querySelector('[data-guest-fields]').hidden) throw new Error('« Client inconnu » n’est pas choisi par défaut');
      // Client connu : son nom est dans les mails → l'adresse est remplie toute seule.
      const sender = App.mailsCache().find((x) => x.fromName && x.from && !x.fromName.includes('@'));
      m.querySelector('[data-known="1"]').click();
      await wait(150);
      if (m.querySelector('[data-guest-fields]').hidden) throw new Error('les champs du client connu ne s’affichent pas');
      if (sender) {
        const n = m.querySelector('[data-guest-name]');
        n.value = sender.fromName;
        n.dispatchEvent(new Event('input'));
        if (m.querySelector('[data-guest-email]').value !== sender.from) throw new Error('l’adresse du client connu n’est pas remplie automatiquement');
      }
      console.log('SHOT lostfound-form');
      await wait(300);
      m.querySelector('[type=submit]').click();
      await wait(400);
      const row = [...App.$$('#view .lf-item')].find((c) => /Chaussette bleue/.test(c.textContent));
      if (!row) throw new Error('le nouvel objet n’apparaît pas dans la liste');
      if (!row.querySelector('.lf-ico svg').innerHTML.includes(window.ICONS.shirt.slice(0, 30))) throw new Error('la chaussette n’a pas le pictogramme de vêtement');
      if (sender && !row.querySelector('[data-contact]')) throw new Error('pas de bouton « Contacter » pour un objet avec adresse mail');
      console.log('SHOT lostfound-list');
      await wait(300);
      if (sender) {
        row.querySelector('[data-contact]').click();
        await wait(400);
        const cm = App.$$('.modal').pop();
        if (!cm || cm.querySelector('[data-c="to"]').value !== sender.from || !/Chaussette bleue/.test(cm.querySelector('[data-c="subject"]').value)) throw new Error('la fenêtre pour contacter le client n’est pas pré-remplie');
        cm.querySelector('.modal-foot [data-close]').click();
        await wait(200);
      }
      const saved = (await App.db.list('lostFound')).find((x) => x.item === 'Chaussette bleue');
      if (saved) await App.db.remove('lostFound', saved.id);
      await App.refresh();
    },
  });
})();
