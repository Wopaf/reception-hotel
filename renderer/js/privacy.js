/* Confidentialité : consignes pour l'équipe, code PIN et verrouillage, recherche des données d'un client (Paramètres → Confidentialité). */
(function () {
  const { esc } = App;

  // À augmenter si les consignes changent vraiment : tout le monde devra les relire.
  App.PRIVACY_VERSION = 1;
  App.privacyRead = (name) => (App.settings.privacyReads?.[name]?.v || 0) >= App.PRIVACY_VERSION;

  const part = (icon, title, body) => `<h3>${App.icon(icon)} ${title}</h3>${body}`;
  const ul = (...items) => `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  App.privacyHtml = () => [
    part('info', 'À quoi sert l’application', '<p>Organiser la réception et gérer les mails. Les réservations et les paiements restent dans le logiciel de l’hôtel.</p>'),
    part('database', 'Où sont les données', ul(
      '<b>Sur ce PC :</b> la liste des mails (expéditeur, destinataire, objet, date, noms des pièces jointes), les rappels, les raccourcis, les notes personnelles, les réglages, les sauvegardes et une copie des données partagées.',
      '<b>Sur Firebase (Google), si la synchronisation est activée :</b> passation, checklists, objets perdus, maintenance, caisse, dossiers clients, modèles, catégories, infos clients, répertoire, suivi des mails et équipe.',
      '<b>Dans la boîte mail seulement :</b> le contenu des mails et les pièces jointes. Ils sont lus à l’ouverture et ne sont pas enregistrés sur le PC.',
      'Les mails échangés avec un client qui a un dossier y sont rangés <b>automatiquement</b> : leur texte est donc gardé dans le dossier, sur les PC et sur Firebase (jamais leurs pièces jointes, seulement leur nom).',
      'L’application enregistre le nom de la personne qui crée ou traite un élément.')),
    part('circle-check', 'À faire', ul(
      'Choisir son propre nom, et garder son code PIN pour soi.',
      'Verrouiller le PC en partant : touches Windows + L.',
      'Écrire le strict nécessaire, avec des mots neutres.',
      'Supprimer les dossiers et les notes devenus inutiles.')),
    part('ban', 'À ne pas faire', ul(
      'Noter un numéro de carte bancaire, un mot de passe ou un numéro de pièce d’identité.',
      'Noter une information de santé, d’origine ou de religion, ou un jugement sur un client.',
      'Utiliser l’application sous le nom d’un collègue.',
      'Enregistrer ou envoyer des données de clients en dehors du travail.')),
    part('triangle-alert', 'En cas de problème', `<p>Mail contenant des informations sensibles, PC perdu ou volé, erreur d’envoi, client qui demande ses données : prévenir <b>tout de suite</b> ${App.settings.privacyContact ? `<b>${esc(App.settings.privacyContact)}</b>` : 'le responsable de l’hôtel'}.</p>`),
  ].join('');

  App.mountPrivacy = (root) => {
    const s = App.settings;
    const me = App.me();
    const card = (icon, title, desc, body, action = '') => `<div class="card set-card"><div class="set-card-head"><h2>${App.icon(icon)} ${title}</h2>${action}</div>${desc ? `<p class="set-desc">${desc}</p>` : ''}${body}</div>`;
    const row = (label, hint, ctl) => `<div class="set-row"><div class="set-row-txt"><b>${label}</b><span>${hint}</span></div><div class="set-row-ctl">${ctl}</div></div>`;
    root.innerHTML = card('shield-check', 'Consignes pour l’équipe', 'À lire par chaque personne à sa première connexion.', `<div class="pv">${App.privacyHtml()}</div>
        <div class="pv-reads">${(s.staff || []).map((n) => `<span class="pill ${App.privacyRead(n) ? 'st-done' : ''}">${esc(n)} : ${App.privacyRead(n) ? 'lu le ' + esc(App.fmtDate(s.privacyReads[n].at)) : 'pas encore lu'}</span>`).join('')}</div>`)
      + card('lock', 'Accès', '', `
        ${row('Personne à prévenir', 'Nom et téléphone, affichés dans les consignes sur tous les PC', `<input type="text" class="set-text" data-pv-contact value="${esc(s.privacyContact || '')}" placeholder="Ex. : Mme Roux, 06 …">`)}
        ${row('Verrouillage automatique', 'Après ce temps sans toucher à la souris ni au clavier du PC. 0 : jamais. Réglage propre à ce PC.', `<span class="set-num"><input type="number" data-pv-lock min="0" max="120" value="${esc(s.autoLockMin ?? 5)}"><i>min</i></span>`)}
        ${me ? row('Mon code PIN', 'Demandé à la connexion et pour déverrouiller', `<button type="button" class="btn btn-sm" data-pv-pin>${(s.pinNames || []).includes(me) ? 'Changer mon code' : 'Créer mon code'}</button>`) : ''}`)
      + card('user', 'Données d’un client', '', row('Rechercher, exporter ou effacer', 'Quand un client demande à voir ses données ou à les faire effacer', '<button type="button" class="btn btn-sm" data-pv-find>Rechercher un client…</button>'));
    root.querySelector('[data-pv-contact]').addEventListener('change', async (e) => {
      try { await App.saveSettings({ privacyContact: e.target.value.trim().slice(0, 120) }); App.toast('Réglage enregistré', 'ok'); App.refresh(); }
      catch (err) { e.target.value = s.privacyContact || ''; App.toast(err.message, 'error'); }
    });
    root.querySelector('[data-pv-lock]').addEventListener('change', async (e) => {
      const n = e.target.value === '' ? 5 : Math.min(120, Math.max(0, Math.round(Number(e.target.value) || 0)));
      e.target.value = n;
      await App.saveSettings({ autoLockMin: n });
      App.toast('Réglage enregistré', 'ok');
    });
    root.querySelector('[data-pv-pin]')?.addEventListener('click', () => App.changePin());
    root.querySelector('[data-pv-find]').addEventListener('click', () => App.openClientData());
  };

  // ---------- Données d'un client ----------
  App.openClientData = () => App.modal({
    title: 'Données d’un client', cls: 'pv-modal', cancelLabel: 'Fermer',
    html: `<div class="pv-search"><input type="search" data-pv-q placeholder="Nom complet ou adresse mail" aria-label="Nom complet ou adresse mail"><button type="button" class="btn btn-primary" data-pv-go>Rechercher</button></div>
      <p class="small muted">Vérifiez chaque élément : deux clients peuvent avoir le même nom. Si vous ne trouvez pas tout, essayez aussi l’adresse mail.</p><div data-pv-res></div>`,
    onOpen(body) {
      const res = body.querySelector('[data-pv-res]');
      const input = body.querySelector('[data-pv-q]');
      let q = '';
      const picked = () => [...res.querySelectorAll('[data-key]:checked')];
      const search = async () => {
        try {
          const groups = await App.call('privacy:find', input.value.trim(), App.me());
          q = input.value.trim();
          res.innerHTML = groups.length ? groups.map((g) => `<div class="pv-group"><div class="pv-group-head"><b>${esc(g.label)} (${g.items.length})</b><span class="small muted">${g.erasable ? 'Effacer : ' : ''}${esc(g.effect)}</span></div>
            ${g.items.map((x) => `<label class="pv-item"><input type="checkbox" data-key="${esc(x.key)}" ${g.erasable ? 'data-erasable' : ''}><span><b>${esc(x.title)}</b><span class="small muted">${esc(x.text)}</span></span><span class="small muted nowrap">${esc(App.fmtDate(x.date))}</span></label>`).join('')}</div>`).join('')
            + `<div class="pv-acts"><button type="button" class="btn btn-sm" data-pv-all>Tout cocher</button><span class="grow small muted" data-pv-n></span><button type="button" class="btn" data-pv-export>${App.icon('download')} Exporter</button><button type="button" class="btn btn-danger" data-pv-erase>${App.icon('trash-2')} Effacer</button></div>`
            : '<div class="empty">Rien trouvé dans l’application.</div>';
          count();
        } catch (err) { App.toast(err.message, 'error'); }
      };
      const count = () => { const n = res.querySelector('[data-pv-n]'); if (n) n.textContent = `${picked().length} élément(s) coché(s)`; };
      body.querySelector('[data-pv-go]').addEventListener('click', search);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
      res.addEventListener('change', count);
      res.addEventListener('click', async (e) => {
        if (e.target.closest('[data-pv-all]')) { const all = [...res.querySelectorAll('[data-key]')]; const on = all.some((x) => !x.checked); all.forEach((x) => { x.checked = on; }); return count(); }
        const exp = e.target.closest('[data-pv-export]');
        const del = e.target.closest('[data-pv-erase]');
        if (!exp && !del) return;
        if (!picked().length) return App.toast('Cochez d’abord les éléments concernés', 'error');
        try {
          if (exp) {
            const file = await App.call('privacy:export', q, App.me(), picked().map((x) => x.dataset.key));
            if (file) App.toast('Fichier enregistré. Relisez-le avant de l’envoyer : il peut citer d’autres personnes.', 'ok');
            return;
          }
          const keys = picked().filter((x) => x.hasAttribute('data-erasable')).map((x) => x.dataset.key);
          const manual = picked().length - keys.length;
          if (!keys.length) return App.toast('Ces éléments sont à effacer à la main : voir l’indication au-dessus de chaque liste', 'error');
          if (!(await App.confirm(`Effacer ${keys.length} élément(s), sur tous les PC ?${manual ? ` ${manual} autre(s) resteront à effacer à la main.` : ''} La sauvegarde automatique de chaque PC peut garder ces données jusqu’à son remplacement, un prochain jour où l’application est lancée.`, 'Effacer'))) return;
          const r = await App.busy('Effacement…', () => App.call('privacy:erase', keys, App.me()));
          await App.loadMails();
          App.toast(r.errors.length ? `${r.done} effacé(s), ${r.errors.length} échec(s) : ${r.errors[0]}` : `${r.done} élément(s) effacé(s)`, r.errors.length ? 'error' : 'ok');
          await search(); // ce qui reste éventuellement
        } catch (err) { App.toast(err.message, 'error'); }
      });
    },
  });

  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['données d’un client', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const note = await App.db.upsert('handover', { text: 'Appeler Mme DUPONT Marie demain', author: 'Zoé' });
    const other = await App.db.upsert('handover', { text: 'Marie a vu M. Dupont', author: 'Zoé' }); // mots séparés : une autre personne
    const lost = await App.db.upsert('lostFound', { item: 'Écharpe', status: 'En stock', date: new Date().toISOString(), guestKnown: true, guestName: 'Marie Dupont', guestEmail: 'marie.dupont@exemple.fr' });
    await App.openSettings('privacy');
    await wait(250);
    console.log('SHOT set-privacy'); await wait(400);
    App.$('#view [data-pv-find]').click();
    await wait(150);
    const m = App.$('.pv-modal');
    m.querySelector('[data-pv-q]').value = 'marie dupont';
    m.querySelector('[data-pv-go]').click();
    await wait(300);
    const keys = () => [...m.querySelectorAll('[data-key]')].map((x) => x.dataset.key);
    for (const g of ['clients|', 'mails|', 'lostFound|' + lost.id, 'handover|' + note.id]) if (!keys().some((k) => k.startsWith(g))) throw new Error('non trouvé : ' + g);
    if (keys().includes('handover|' + other.id)) throw new Error('une autre personne est proposée');
    if (m.querySelector('[data-key]:checked')) throw new Error('un élément est coché d’avance');
    m.querySelector('[data-pv-all]').click();
    console.log('SHOT privacy-find'); await wait(400);
    const html = await App.call('privacy:export', 'marie dupont', App.me(), keys());
    if (!/marie\.dupont@exemple\.fr/.test(html) || !/Écharpe/.test(html) || /M\. Dupont/.test(html)) throw new Error('export incorrect');
    const folder = keys().find((k) => k.startsWith('clients|')).split('|')[1];
    const mails = keys().filter((k) => k.startsWith('mails|')).map((k) => k.slice(6));
    m.querySelector('[data-pv-erase]').click();
    await wait(200);
    App.$$('.modal').pop().querySelector('[type=submit]').click();
    await wait(900);
    const l = (await App.db.list('lostFound')).find((x) => x.id === lost.id);
    if (!l || l.guestName || l.guestEmail) throw new Error('objet trouvé : client non effacé, ou objet supprimé');
    const ho = (await App.db.list('handover')).map((x) => x.id);
    if (ho.includes(note.id) || !ho.includes(other.id)) throw new Error('passation : mauvaise note supprimée');
    if ((await App.call('clients:list')).some((c) => c.id === folder)) throw new Error('dossier client non supprimé');
    if (mails.some((id) => App.mailsCache().find((x) => x.id === id)?.box !== 'trash')) throw new Error('les mails ne sont pas dans la corbeille');
    console.log('SHOT privacy-rest'); await wait(400);
    m.querySelector('.modal-foot [data-close]').click();
    await App.db.remove('handover', other.id);
    await App.db.remove('lostFound', lost.id);
  }]);
})();
