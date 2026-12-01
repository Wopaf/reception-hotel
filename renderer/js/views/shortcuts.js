/* Paramètres → Raccourcis : liens ajoutés au menu de gauche (site web, application ou dossier de l'ordinateur).
   Chaque raccourci : un nom, un pictogramme (parmi toute la bibliothèque Lucide) et une cible.
   L'ordre se change par glisser-déposer ; tout est enregistré aussitôt et le menu se met à jour. */
(function () {
  const { esc } = App;

  // Recherche de pictogrammes en français : mots courants → mots-clés anglais de la bibliothèque.
  const FR = {
    dossier: 'folder', dossiers: 'folder', fichier: 'file', fichiers: 'file', document: 'file text', documents: 'file text',
    maison: 'house home', accueil: 'home house concierge', hotel: 'hotel building', immeuble: 'building', batiment: 'building',
    lit: 'bed', chambre: 'bed door', cle: 'key', cles: 'key', porte: 'door', cadenas: 'lock', securite: 'shield lock',
    telephone: 'phone', portable: 'smartphone', mail: 'mail', courriel: 'mail', email: 'mail', message: 'message', discussion: 'message chat',
    calendrier: 'calendar', agenda: 'calendar', planning: 'calendar', horloge: 'clock', heure: 'clock', reveil: 'alarm',
    carte: 'map card', plan: 'map', adresse: 'map pin', localisation: 'map pin', lieu: 'map pin', monde: 'globe', internet: 'globe', web: 'globe', site: 'globe',
    lien: 'link', recherche: 'search', chercher: 'search', loupe: 'search',
    argent: 'banknote wallet coins', euro: 'euro', caisse: 'banknote', paiement: 'credit card', banque: 'landmark', facture: 'receipt', ticket: 'ticket',
    voiture: 'car', taxi: 'taxi car', avion: 'plane', train: 'train', bus: 'bus', velo: 'bike', parking: 'parking',
    restaurant: 'utensils', repas: 'utensils', nourriture: 'utensils food', cafe: 'coffee', boisson: 'wine glass', vin: 'wine', biere: 'beer', croissant: 'croissant',
    musique: 'music', video: 'video', photo: 'camera image', camera: 'camera', image: 'image', ecran: 'monitor', ordinateur: 'computer laptop monitor',
    imprimante: 'printer', imprimer: 'printer', telechargement: 'download', telecharger: 'download', envoyer: 'send', partager: 'share',
    utilisateur: 'user', personne: 'user', client: 'user', clients: 'users', equipe: 'users', groupe: 'users', contact: 'contact book',
    etoile: 'star', coeur: 'heart', favori: 'star bookmark', alerte: 'alert triangle', attention: 'alert triangle', aide: 'help', info: 'info',
    parametres: 'settings', reglages: 'settings', outil: 'wrench tool', outils: 'wrench tool', maintenance: 'wrench', reparation: 'wrench hammer',
    livre: 'book', note: 'notebook sticky note', notes: 'notebook sticky note', liste: 'list', tache: 'check list', valider: 'check',
    valise: 'luggage briefcase', bagage: 'luggage', bagages: 'luggage', cadeau: 'gift', panier: 'shopping cart', achat: 'shopping', magasin: 'store',
    lumiere: 'lightbulb', ampoule: 'lightbulb', wifi: 'wifi', menage: 'brush spray', nettoyage: 'brush spray', linge: 'shirt', piscine: 'waves', plage: 'umbrella waves',
    sport: 'dumbbell', sante: 'heart pulse stethoscope', pharmacie: 'pill', medecin: 'stethoscope', enfant: 'baby', animal: 'dog paw', chien: 'dog', chat: 'cat',
    graphique: 'chart', statistiques: 'chart', tableau: 'table sheet', calculatrice: 'calculator', cloche: 'bell', sonnette: 'bell concierge',
    meteo: 'cloud sun', soleil: 'sun', pluie: 'cloud rain', neige: 'snowflake', application: 'app window', appli: 'app window', jeu: 'gamepad',
    poubelle: 'trash', corbeille: 'trash', fleur: 'flower', arbre: 'tree', montagne: 'mountain', fete: 'party', anniversaire: 'cake',
  };
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

  let dragId = null;

  App.mountShortcuts = (root) => {
    const list = () => App.settings.shortcuts || [];
    const save = async (items) => {
      await App.saveSettings({ shortcuts: items });
      App.settings.shortcuts = (await App.call('settings:get')).shortcuts || [];
      App.renderNav();
      draw();
    };
    const kindOf = (t) => (/^(https?:|mailto:|www\.)/i.test(t) || /^[\w-]+(\.[\w-]+)+(\/|$)/.test(t) ? 'Site web'
      : /\.(exe|lnk|url|bat|cmd|appref-ms)$/i.test(t) ? 'Application' : 'Dossier ou fichier');

    const rowHtml = (x) => `
      <div class="sc-row" draggable="true" data-sc-id="${esc(x.id)}">
        <span class="sc-grip" title="Glisser pour déplacer (aussi dans un menu)">${App.icon('grip-vertical')}</span>
        <span class="sc-ico">${App.icon(x.icon)}</span>
        <span class="grow"><b class="ellipsis">${esc(x.name)}</b><span class="small muted ellipsis">${esc(kindOf(x.target))} · ${esc(x.target)}</span></span>
        <button type="button" class="icon-btn" data-sc-edit title="Modifier">${App.icon('pencil')}</button>
        <button type="button" class="icon-btn" data-sc-del title="Supprimer">${App.icon('trash-2')}</button>
      </div>`;
    const menuHtml = (m, kids) => `
      <div class="sc-group" draggable="true" data-sc-id="${esc(m.id)}" data-sc-menu-box>
        <div class="sc-row sc-menu-row">
          <span class="sc-grip" title="Glisser pour déplacer le menu">${App.icon('grip-vertical')}</span>
          <span class="sc-ico sc-ico-menu">${App.icon(m.icon)}</span>
          <span class="grow"><b class="ellipsis">${esc(m.name)}</b><span class="small muted">Menu · ${kids.length} raccourci${kids.length > 1 ? 's' : ''}</span></span>
          <button type="button" class="icon-btn" data-sc-edit title="Modifier le menu">${App.icon('pencil')}</button>
          <button type="button" class="icon-btn" data-sc-del title="Supprimer le menu">${App.icon('trash-2')}</button>
        </div>
        <div class="sc-sub" data-sc-sub="${esc(m.id)}">${kids.map(rowHtml).join('')}<div class="sc-sub-hint">${App.icon('corner-down-right')} Glissez des raccourcis ici</div></div>
      </div>`;

    const draw = () => {
      const items = list();
      const top = items.filter((x) => !x.parent || !items.some((m) => m.id === x.parent && m.type === 'menu'));
      root.innerHTML = `
        <div class="card">
          <div class="card-head"><h2>${App.icon('link')} Raccourcis du menu</h2>
            <div class="row">
              <button type="button" class="btn btn-sm" data-sc-new-menu>${App.icon('folder-plus')} Nouveau menu</button>
              <button type="button" class="btn btn-primary btn-sm" data-sc-new>${App.icon('plus')} Nouveau raccourci</button>
            </div></div>
          <p class="small muted" style="margin-top:0">Ajoutez au menu de gauche un site web (extranet Booking, logiciel de réservation…), une application ou un dossier de l'ordinateur.
            Les <b>menus</b> regroupent plusieurs raccourcis : glissez-déposez un raccourci dans un menu (ou hors d'un menu), et pour changer l'ordre.</p>
          <div class="sc-list" data-sc-list>
            ${top.map((x) => (x.type === 'menu' ? menuHtml(x, items.filter((k) => k.parent === x.id)) : rowHtml(x))).join('') || '<div class="sc-empty muted">Aucun raccourci pour l’instant.</div>'}
          </div>
        </div>`;
      // Pictogrammes pas encore chargés : on redessine une fois la bibliothèque complète prête.
      if (items.some((x) => !window.ICONS[x.icon])) App.loadAllIcons().then(() => { if (root.isConnected) draw(); }).catch(() => {});
    };

    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-sc-new]')) return edit();
      if (e.target.closest('[data-sc-new-menu]')) return edit(null, true);
      const row = e.target.closest('[data-sc-id]');
      if (!row) return;
      const sc = list().find((x) => x.id === row.dataset.scId);
      if (e.target.closest('[data-sc-edit]')) return edit(sc, sc.type === 'menu');
      if (!e.target.closest('[data-sc-del]')) return;
      if (sc.type === 'menu') {
        const n = list().filter((x) => x.parent === sc.id).length;
        if (!(await App.confirm(`Supprimer le menu « ${sc.name} » ?${n ? ` Ses ${n} raccourci${n > 1 ? 's' : ''} reste${n > 1 ? 'nt' : ''} dans le menu de gauche.` : ''}`, 'Supprimer'))) return;
        await save(list().filter((x) => x.id !== sc.id).map((x) => (x.parent === sc.id ? { ...x, parent: '' } : x)));
        App.toast('Menu supprimé', 'ok');
      } else if (await App.confirm(`Supprimer le raccourci « ${sc.name} » du menu ?`, 'Supprimer')) {
        await save(list().filter((x) => x.id !== sc.id));
        App.toast('Raccourci supprimé', 'ok');
      }
    });

    // ---------- Glisser-déposer : ordre, et rangement dans / hors des menus ----------
    root.addEventListener('dragstart', (e) => {
      const row = e.target.closest('[data-sc-id]');
      if (!row) return;
      e.stopPropagation();
      dragId = row.dataset.scId;
      row.classList.add('dragging');
      if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); }
    });
    root.addEventListener('dragover', (e) => {
      if (!dragId) return;
      e.preventDefault();
      const box = root.querySelector('[data-sc-list]');
      const dragged = box.querySelector(`[data-sc-id="${CSS.escape(dragId)}"]`);
      if (!dragged) return;
      const isMenu = dragged.matches('[data-sc-menu-box]');
      root.querySelectorAll('.sc-sub.over').forEach((z) => z.classList.remove('over'));
      const sub = e.target.closest('[data-sc-sub]');
      if (sub && !isMenu) {
        // Dans un menu : avant / après un raccourci du menu, ou à la fin.
        sub.classList.add('over');
        const over = e.target.closest('.sc-sub > [data-sc-id]');
        if (over && over !== dragged) {
          const r = over.getBoundingClientRect();
          sub.insertBefore(dragged, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
        } else if (!over && dragged.parentNode !== sub) sub.insertBefore(dragged, sub.querySelector('.sc-sub-hint'));
        return;
      }
      // Au premier niveau (un menu ne va jamais dans un autre menu).
      let over = e.target.closest('[data-sc-id]');
      if (over && over.parentNode !== box) over = over.closest('[data-sc-menu-box]');
      if (!over || over === dragged) return;
      const r = over.getBoundingClientRect();
      box.insertBefore(dragged, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
    });
    root.addEventListener('drop', (e) => e.preventDefault());
    root.addEventListener('dragend', async () => {
      if (!dragId) return;
      dragId = null;
      root.querySelectorAll('.dragging, .sc-sub.over').forEach((x) => x.classList.remove('dragging', 'over'));
      // Nouvel ordre : chaque menu suivi de ses raccourcis.
      const items = list();
      const byId = new Map(items.map((x) => [x.id, x]));
      const next = [];
      for (const el of root.querySelector('[data-sc-list]').children) {
        const x = byId.get(el.dataset.scId);
        if (!x) continue;
        if (x.type === 'menu') {
          next.push(x);
          for (const k of el.querySelectorAll('.sc-sub > [data-sc-id]')) { const c = byId.get(k.dataset.scId); if (c) next.push({ ...c, parent: x.id }); }
        } else next.push({ ...x, parent: '' });
      }
      const sig = (l) => l.map((x) => `${x.id}:${x.parent || ''}`).join();
      if (sig(next) === sig(items)) { draw(); return; }
      await save(next);
      App.toast('Raccourcis rangés', 'ok');
    });

    // ---------- Création / modification ----------
    async function edit(sc, isMenu = false) {
      const cur = isMenu
        ? { id: sc?.id || '', name: sc?.name || '', icon: sc?.icon || 'folder', type: 'menu' }
        : { id: sc?.id || '', name: sc?.name || '', icon: sc?.icon || 'link', target: sc?.target || '', parent: sc?.parent || '' };
      let icons = [];
      const saved = await App.modal({
        title: isMenu ? (sc ? 'Modifier le menu' : 'Nouveau menu de raccourcis') : (sc ? 'Modifier le raccourci' : 'Nouveau raccourci'), wide: true, cls: 'sc-modal',
        html: `
          <div class="form">
            <label class="field full"><span>Nom</span><input type="text" data-sc-name value="${esc(cur.name)}" required maxlength="60" placeholder="${isMenu ? 'Ex. : Extranets, Comptabilité, Outils…' : 'Ex. : Extranet Booking, Planning, Factures…'}"></label>
            ${isMenu ? '' : `<div class="field full"><span>Lien</span>
              <div class="sc-target">
                <input type="text" data-sc-target value="${esc(cur.target)}" required placeholder="Adresse d'un site (www.booking.com) ou chemin d'un dossier / d'une application">
                <button type="button" class="btn" data-pick="app">${App.icon('app-window')} Application…</button>
                <button type="button" class="btn" data-pick="folder">${App.icon('folder')} Dossier…</button>
              </div>
              <p class="hint">Un site web s'ouvre dans le navigateur ; une application ou un dossier s'ouvre sur cet ordinateur.</p>
            </div>`}
            <div class="field full"><span>Pictogramme</span>
              <div class="sc-picker">
                <div class="sc-picker-head">
                  <span class="sc-picked" data-picked title="Pictogramme choisi">${App.icon(cur.icon)}</span>
                  <input type="search" data-icon-q placeholder="Rechercher : maison, dossier, téléphone, calendrier, voiture… (ou en anglais)">
                  <span class="small muted nowrap" data-icon-count></span>
                </div>
                <div class="sc-icons" data-icons><div class="sc-loading"><div class="spinner"></div></div></div>
              </div>
            </div>
          </div>`,
        submitLabel: sc ? 'Enregistrer' : isMenu ? 'Créer le menu' : 'Ajouter au menu',
        async onOpen(body) {
          const grid = body.querySelector('[data-icons]');
          const count = body.querySelector('[data-icon-count]');
          const drawIcons = () => {
            const q = norm(body.querySelector('[data-icon-q]').value);
            const words = q.split(/\s+/).filter(Boolean);
            const terms = words.flatMap((w) => [w, ...(FR[w] || '').split(' ')]).filter(Boolean);
            const found = !terms.length ? icons : icons.filter(([name, , tags]) => {
              const hay = `${name} ${tags}`.toLowerCase();
              return words.every((w) => [w, ...(FR[w] || '').split(' ')].filter(Boolean).some((t) => hay.includes(t)));
            }).map((ic) => {
              // Les pictogrammes dont le nom correspond passent en premier (« maison » → house, home…).
              const parts = ic[0].split('-');
              const score = terms.reduce((n, t) => n + (ic[0] === t ? 6 : parts[0] === t ? 4 : parts.includes(t) ? 3 : ic[0].includes(t) ? 2 : 0), 0);
              return [ic, score];
            }).sort((a, b) => b[1] - a[1] || a[0][0].length - b[0][0].length).map(([ic]) => ic);
            count.textContent = `${found.length} pictogramme${found.length > 1 ? 's' : ''}`;
            grid.innerHTML = found.slice(0, 600).map(([name]) => `<button type="button" class="sc-icon ${name === cur.icon ? 'on' : ''}" data-icon-name="${name}" title="${name}">${App.icon(name)}</button>`).join('')
              || '<div class="sc-loading muted small">Aucun pictogramme ne correspond. Essayez un autre mot.</div>';
          };
          try {
            icons = await App.loadAllIcons();
            drawIcons();
          } catch (err) { grid.innerHTML = `<div class="sc-loading muted small">${esc(err.message)}</div>`; }
          body.querySelector('[data-icon-q]').addEventListener('input', App.debounce(drawIcons, 120));
          body.querySelector('[data-icon-q]').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
          grid.addEventListener('click', (e) => {
            const b = e.target.closest('[data-icon-name]');
            if (!b) return;
            cur.icon = b.dataset.iconName;
            grid.querySelectorAll('.sc-icon.on').forEach((x) => x.classList.remove('on'));
            b.classList.add('on');
            body.querySelector('[data-picked]').innerHTML = App.icon(cur.icon);
          });
          body.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', async () => {
            if (isMenu) return;
            const p = await App.call('shortcut:pick', b.dataset.pick);
            if (!p) return;
            body.querySelector('[data-sc-target]').value = p;
            // Nom proposé à partir du fichier ou du dossier choisi, si aucun nom n'est encore saisi.
            const name = body.querySelector('[data-sc-name]');
            if (!name.value.trim()) name.value = p.split(/[\\/]/).filter(Boolean).pop().replace(/\.(exe|lnk|url|bat|cmd|appref-ms)$/i, '');
          }));
        },
        onSubmit(body) {
          const name = body.querySelector('[data-sc-name]').value.trim();
          const newId = () => `sc-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
          if (isMenu) {
            if (!name) { App.toast('Indiquez un nom pour le menu', 'error'); return false; }
            return { ...cur, id: cur.id || newId(), name };
          }
          const target = body.querySelector('[data-sc-target]').value.trim();
          if (!name || !target) { App.toast('Indiquez un nom et un lien', 'error'); return false; }
          return { ...cur, id: cur.id || newId(), name, target };
        },
      });
      if (!saved || saved === true) return;
      const items = list();
      const i = items.findIndex((x) => x.id === saved.id);
      if (i >= 0) items[i] = saved; else items.push(saved);
      await save([...items]);
      App.toast(isMenu ? (sc ? 'Menu modifié' : 'Menu créé : glissez-y des raccourcis') : (sc ? 'Raccourci modifié' : 'Raccourci ajouté au menu'), 'ok');
    }

    draw();
  };

  // Test automatique : ajout d'un raccourci → il apparaît dans le menu de gauche ; ordre modifiable.
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['raccourcis du menu', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await App.openSettings('shortcuts');
    await wait(200);
    App.$('#view [data-sc-new]').click();
    await wait(300);
    const m = App.$('.sc-modal');
    if (!m) throw new Error('la fenêtre « Nouveau raccourci » ne s’ouvre pas');
    for (let i = 0; i < 40 && !m.querySelector('[data-icon-name]'); i++) await wait(50);
    if (m.querySelectorAll('[data-icon-name]').length < 300) throw new Error('la liste des pictogrammes est trop courte');
    m.querySelector('[data-sc-name]').value = 'Extranet Booking';
    m.querySelector('[data-sc-target]').value = 'www.booking.com';
    const q = m.querySelector('[data-icon-q]');
    q.value = 'maison';
    q.dispatchEvent(new Event('input'));
    await wait(300);
    const house = m.querySelector('[data-icon-name="house"]');
    if (!house) throw new Error('la recherche « maison » ne trouve pas le pictogramme maison');
    house.click();
    console.log('SHOT shortcut-editor');
    await wait(400);
    m.querySelector('[type=submit]').click();
    await wait(400);
    const navBtn = App.$('#nav [data-shortcut]');
    if (!navBtn || !/Extranet Booking/.test(navBtn.textContent)) throw new Error('le raccourci n’apparaît pas dans le menu de gauche');
    if (!navBtn.querySelector('svg').innerHTML.trim()) throw new Error('le pictogramme du raccourci ne s’affiche pas dans le menu');
    // Deuxième raccourci, puis changement d'ordre (comme un glisser-déposer).
    const s = App.settings.shortcuts;
    await App.saveSettings({ shortcuts: [...s, { id: 'sc-test2', name: 'Factures', icon: 'folder', target: 'C:\\Factures' }] });
    App.settings.shortcuts = (await App.call('settings:get')).shortcuts;
    await App.openSettings('shortcuts');
    await wait(200);
    const rows = App.$$('#view [data-sc-id]');
    if (rows.length !== 2) throw new Error('les raccourcis ne sont pas listés');
    rows[1].parentNode.insertBefore(rows[1], rows[0]);
    rows[1].dispatchEvent(new Event('dragstart', { bubbles: true }));
    rows[1].dispatchEvent(new Event('dragend', { bubbles: true }));
    await wait(400);
    if ((await App.call('settings:get')).shortcuts[0]?.name !== 'Factures') throw new Error('le nouvel ordre n’est pas enregistré');
    console.log('SHOT shortcuts-settings');
    await wait(400);
    // Menu de raccourcis : création (nom + pictogramme), puis un raccourci rangé dedans.
    App.$('#view [data-sc-new-menu]').click();
    await wait(300);
    const mm = App.$$('.sc-modal').pop();
    if (mm.querySelector('[data-sc-target]')) throw new Error('la fenêtre « Nouveau menu » demande un lien');
    mm.querySelector('[data-sc-name]').value = 'Extranets';
    mm.querySelector('[type=submit]').click();
    await wait(400);
    const menu = App.settings.shortcuts.find((x) => x.type === 'menu' && x.name === 'Extranets');
    if (!menu) throw new Error('le menu de raccourcis n’est pas créé');
    const sub = App.$(`#view [data-sc-sub="${menu.id}"]`);
    const row = App.$$('#view .sc-list > [data-sc-id]').find((r) => /Factures/.test(r.textContent));
    row.dispatchEvent(new Event('dragstart', { bubbles: true }));
    sub.insertBefore(row, sub.querySelector('.sc-sub-hint'));
    row.dispatchEvent(new Event('dragend', { bubbles: true }));
    await wait(400);
    const fact = (await App.call('settings:get')).shortcuts.find((x) => x.name === 'Factures');
    if (fact?.parent !== menu.id) throw new Error('le raccourci n’est pas rangé dans le menu');
    if (App.$('#nav [data-shortcut="sc-test2"]')) throw new Error('un raccourci rangé dans un menu reste au premier niveau du menu de gauche');
    const nb = App.$(`#nav [data-sc-menu="${menu.id}"]`);
    if (!nb) throw new Error('le menu de raccourcis n’apparaît pas dans le menu de gauche');
    nb.click();
    await wait(200);
    const fly = App.$('#sc-flyout');
    if (!fly || !/Factures/.test(fly.textContent)) throw new Error('le sous-menu ne s’ouvre pas ou ne contient pas le raccourci');
    console.log('SHOT shortcut-flyout');
    await wait(400);
    document.body.click();
    await wait(100);
    if (App.$('#sc-flyout')) throw new Error('le sous-menu ne se ferme pas');
    await App.saveSettings({ shortcuts: [] });
    App.settings.shortcuts = [];
    App.renderNav();
  }]);
})();
