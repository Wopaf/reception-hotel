/* Paramètres : boîtes mail, équipe, réglages généraux, données. */
(function () {
  const { esc } = App;

  const HELP = {
    gmail: `<b>Gmail :</b> la validation en deux étapes doit être activée sur le compte Google. Créez ensuite un <b>mot de passe d'application</b>
      sur <a href="#" data-ext="https://myaccount.google.com/apppasswords">myaccount.google.com/apppasswords</a> et collez-le ici (16 lettres).
      Pour Google Workspace, l'administrateur doit autoriser l'IMAP.`,
    outlook: `<b>Outlook / Microsoft 365 :</b> Microsoft impose une connexion sécurisée (OAuth). Il faut un <b>ID d'application (client)</b> Microsoft,
      obtenu une seule fois en inscrivant l'application dans Microsoft Entra (procédure dans le fichier README). Après avoir enregistré le compte,
      cliquez sur « Se connecter à Microsoft ».`,
    imap: `<b>Autre hébergeur :</b> renseignez le serveur IMAP fourni par votre hébergeur (ex. ssl0.ovh.net, imap.orange.fr, imap.ionos.fr), port 993.`,
  };

  async function editAccount(acc = {}) {
    let provider = acc.provider || 'gmail';
    const html = () => `
      <div class="form">
        <label class="field full"><span>Type de boîte</span><select name="provider">
          <option value="gmail" ${provider === 'gmail' ? 'selected' : ''}>Gmail / Google Workspace</option>
          <option value="outlook" ${provider === 'outlook' ? 'selected' : ''}>Outlook / Hotmail / Microsoft 365</option>
          <option value="imap" ${provider === 'imap' ? 'selected' : ''}>Autre (IMAP)</option>
        </select></label>
        <div class="full small" style="background:var(--sand-2);border:1px solid var(--line);border-radius:var(--radius-sm);padding:10px;line-height:1.5" data-help>${HELP[provider]}</div>
        <label class="field"><span>Nom affiché *</span><input type="text" name="label" value="${esc(acc.label || '')}" placeholder="Ex. : Réservations Gmail" required></label>
        <label class="field"><span>Adresse e-mail *</span><input type="email" name="user" value="${esc(acc.user || '')}" required></label>
        <div class="full form" data-pw style="padding:0">
          <label class="field"><span>Mot de passe ${provider === 'gmail' ? 'd\'application' : ''}</span><input type="password" name="password" placeholder="${acc.hasPassword ? '•••••• (inchangé)' : ''}" autocomplete="new-password"></label>
          <div></div>
        </div>
        <div class="full form" data-ms style="padding:0">
          <label class="field"><span>ID d'application (client) Microsoft</span><input type="text" name="msClientId" value="${esc(acc.msClientId || '')}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"></label>
          <label class="field"><span>Annuaire (tenant)</span><input type="text" name="msTenant" value="${esc(acc.msTenant || 'common')}"><span class="hint">Laissez « common » sauf indication contraire</span></label>
        </div>
        <div class="full form" data-imap style="padding:0">
          <label class="field"><span>Serveur IMAP</span><input type="text" name="host" value="${esc(acc.host || '')}" placeholder="imap.exemple.fr"></label>
          <label class="field"><span>Port</span><input type="number" name="port" value="${esc(acc.port || 993)}"></label>
        </div>
      </div>`;

    return App.modal({
      title: acc.id ? 'Modifier la boîte mail' : 'Ajouter une boîte mail', wide: true, html: html(),
      onOpen(body) {
        const apply = () => {
          body.querySelector('[data-help]').innerHTML = HELP[provider];
          body.querySelector('[data-pw]').hidden = provider === 'outlook';
          body.querySelector('[data-ms]').hidden = provider !== 'outlook';
          body.querySelector('[data-imap]').hidden = provider !== 'imap';
        };
        apply();
        body.querySelector('[name=provider]').addEventListener('change', (e) => { provider = e.target.value; apply(); });
        body.addEventListener('click', (e) => {
          const a = e.target.closest('[data-ext]');
          if (a) { e.preventDefault(); App.call('open:external', a.dataset.ext); }
        });
      },
      async onSubmit(body) {
        const get = (n) => body.querySelector(`[name=${n}]`).value.trim();
        const data = { id: acc.id, provider, label: get('label'), user: get('user'), password: get('password') };
        if (provider === 'outlook') Object.assign(data, { authType: 'oauth-ms', msClientId: get('msClientId'), msTenant: get('msTenant') || 'common' });
        else data.authType = 'password';
        if (provider === 'imap') Object.assign(data, { host: get('host'), port: Number(get('port')) || 993 });
        if (!acc.hasPassword && provider !== 'outlook' && !data.password) throw new Error('Le mot de passe est obligatoire');
        if (provider === 'imap' && !data.host) throw new Error('Le serveur IMAP est obligatoire');
        if (provider === 'outlook' && !data.msClientId) throw new Error('L\'ID d\'application Microsoft est obligatoire (voir README)');
        return App.call('accounts:save', data);
      },
    });
  }

  async function connectMicrosoft(acc) {
    let res;
    try {
      res = await App.call('oauth:ms:start', acc.id);
    } catch (err) {
      return App.toast(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error');
    }
    navigator.clipboard.writeText(res.userCode).catch(() => {});
    App.modal({
      title: 'Connexion à Microsoft', cancelLabel: 'Fermer',
      html: `<p>Une page Microsoft vient de s'ouvrir dans votre navigateur.</p>
        <p>Saisissez ce code (déjà copié, faites <span class="kbd">Ctrl</span>+<span class="kbd">V</span>) :</p>
        <div style="font-size:30px;font-weight:700;letter-spacing:4px;text-align:center;margin:16px 0">${esc(res.userCode)}</div>
        <p class="small muted">Connectez-vous ensuite avec <b>${esc(acc.user)}</b> et acceptez l'accès. Cette fenêtre se fermera toute seule.
        Si la page ne s'est pas ouverte : <a href="#" data-ext="${esc(res.url)}">${esc(res.url)}</a></p>`,
      onOpen(body, close) {
        body.querySelector('[data-ext]').addEventListener('click', (e) => { e.preventDefault(); App.call('open:external', res.url); });
        App.onOauthDone = (p) => {
          if (p.id !== acc.id) return;
          close(true);
          App.onOauthDone = null;
          if (p.ok) { App.toast('Compte Microsoft connecté', 'ok'); App.call('mail:sync'); } else App.toast('Échec : ' + p.error, 'error');
          App.refreshIf('settings');
        };
      },
    });
  }

  App.register('settings', {
    title: 'Paramètres', icon: 'settings',
    async render(el) {
      await App.loadSettings();
      const s = App.settings;
      el.innerHTML = `
        <div data-upd-card>${App.updateCardHtml()}</div>

        <div class="card">
          <div class="card-head"><h2>${App.icon('mail')} Boîtes mail</h2><button class="btn btn-primary" data-add-acc>+ Ajouter une boîte</button></div>
          ${s.accounts.length ? s.accounts.map((a) => `
            <div class="list-line" data-acc="${a.id}">
              <div class="grow">
                <b>${esc(a.label)}</b> <span class="muted">${esc(a.user)}</span>
                <span class="pill">${a.provider === 'gmail' ? 'Gmail' : a.provider === 'outlook' ? 'Microsoft' : esc(a.host)}</span>
                ${a.authType === 'oauth-ms' ? (a.msConnected ? '<span class="pill st-done">connecté</span>' : '<span class="pill st-todo">non connecté</span>') : ''}
                <div class="small ${a.lastError ? '' : 'muted'}" style="${a.lastError ? 'color:var(--danger)' : ''}">
                  ${a.lastError ? App.icon('triangle-alert') + ' ' + esc(a.lastError) : a.lastSync ? 'Dernière relève : ' + App.fmtDateTime(a.lastSync) : 'Jamais relevée'}</div>
              </div>
              ${a.authType === 'oauth-ms' ? '<button class="btn btn-sm btn-primary" data-ms>Se connecter à Microsoft</button>' : ''}
              <button class="btn btn-sm" data-test>Tester</button>
              <button class="btn btn-sm" data-edit>Modifier</button>
              <button class="btn btn-sm btn-danger" data-del>Retirer</button>
            </div>`).join('') : '<p class="muted">Aucune boîte connectée. Ajoutez la boîte Gmail et/ou Outlook de la réception.</p>'}
          <p class="small muted" style="margin:10px 0 0">L'application ne fait que <b>lire</b> la boîte de réception : elle ne supprime, ne déplace et ne marque rien sur le serveur.
            Les mots de passe sont chiffrés avec la protection de votre session Windows.</p>
        </div>

        <div class="card">
          <div class="card-head"><h2>${App.icon('users')} Équipe de réception</h2></div>
          <div class="chips">${s.staff.map((n, i) => `<span class="chip">${esc(n)}<button data-rm-staff="${i}">${App.icon('x')}</button></span>`).join('')}
            <input type="text" class="chip-input" data-add-staff placeholder="+ ajouter un prénom (Entrée)"></div>
          <p class="small muted" style="margin:10px 0 0">Ces noms sont proposés dans « À la réception », la passation, les tâches… Ils permettent de savoir qui a fait quoi.</p>
        </div>

        <div class="card">
          <div class="card-head"><h2>${App.icon('hotel')} Réglages généraux</h2><button class="btn btn-primary" data-save-gen>Enregistrer</button></div>
          <div class="form">
            ${App.fieldHtml({ name: 'hotelName', label: 'Nom de l\'hôtel' }, s.hotelName)}
            ${App.fieldHtml({ name: 'cashFloat', label: 'Fond de caisse (€)', type: 'number', step: '0.01' }, s.cashFloat)}
            ${App.fieldHtml({ name: 'signature', label: 'Signature des modèles de réponse ({signature})', type: 'textarea', rows: 3, placeholder: 'La réception\nHôtel …\n01 23 45 67 89' }, s.signature)}
            ${App.fieldHtml({ name: 'syncIntervalMin', label: 'Relever les mails toutes les … minutes', type: 'number' }, s.syncIntervalMin)}
            ${App.fieldHtml({ name: 'daysBack', label: 'Récupérer les mails des … derniers jours', type: 'number', hint: 'À la première connexion et à chaque relève' }, s.daysBack)}
            ${App.fieldHtml({ name: 'retentionDays', label: 'Oublier les mails traités après … jours', type: 'number', hint: 'Seulement dans l\'application, pas sur le serveur' }, s.retentionDays)}
            ${App.fieldHtml({ name: 'sound', label: 'Son pour les rappels', type: 'checkbox' }, s.sound)}
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>${App.icon('database')} Données</h2></div>
          <p class="small muted" style="margin-top:0">Toutes les données sont enregistrées sur ce PC. Une copie de sauvegarde est faite automatiquement chaque jour (30 jours conservés).</p>
          <div class="row"><button class="btn" data-export>Exporter une sauvegarde…</button><button class="btn" data-folder>Ouvrir le dossier des données</button></div>
        </div>`;
      bind(el);
    },
  });

  function bind(el) {
    const s = App.settings;
    App.bindUpdateCard(el.querySelector('[data-upd-card]'));
    el.querySelector('[data-add-acc]').addEventListener('click', async () => {
      const acc = await editAccount();
      if (!acc) return;
      App.toast('Boîte enregistrée', 'ok');
      await App.refresh();
      if (acc.authType === 'oauth-ms') connectMicrosoft(acc);
      else App.syncNow();
    });
    el.querySelectorAll('[data-acc]').forEach((line) => {
      const acc = s.accounts.find((a) => a.id === line.dataset.acc);
      line.querySelector('[data-edit]').addEventListener('click', async () => { if (await editAccount(acc)) App.refresh(); });
      line.querySelector('[data-ms]')?.addEventListener('click', () => connectMicrosoft(acc));
      line.querySelector('[data-del]').addEventListener('click', async () => {
        if (!(await App.confirm(`Retirer la boîte « ${acc.label} » ? Ses mails et leur suivi seront effacés de l'application (pas du serveur).`, 'Retirer'))) return;
        await App.call('accounts:remove', acc.id);
        App.refresh();
      });
      line.querySelector('[data-test]').addEventListener('click', async (e) => {
        e.target.disabled = true;
        e.target.textContent = 'Test…';
        const r = await App.call('accounts:test', acc.id).catch((err) => ({ ok: false, error: err.message }));
        e.target.disabled = false;
        e.target.textContent = 'Tester';
        if (r.ok) App.toast(`Connexion réussie : ${r.messages} mails dans la boîte, dont ${r.unseen} non lus`, 'ok');
        else App.toast('Échec : ' + r.error, 'error');
      });
    });

    const staffInput = el.querySelector('[data-add-staff]');
    staffInput.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      const name = staffInput.value.trim();
      if (!name || s.staff.includes(name)) return;
      await App.saveSettings({ staff: [...s.staff, name] });
      App.renderWho();
      await App.refresh();
      App.$('#view [data-add-staff]')?.focus();
    });
    el.querySelectorAll('[data-rm-staff]').forEach((b) => b.addEventListener('click', async () => {
      await App.saveSettings({ staff: s.staff.filter((_, i) => i !== Number(b.dataset.rmStaff)) });
      App.renderWho();
      App.refresh();
    }));

    el.querySelector('[data-save-gen]').addEventListener('click', async () => {
      const fields = [
        { name: 'hotelName' }, { name: 'signature' }, { name: 'cashFloat', type: 'number' }, { name: 'syncIntervalMin', type: 'number' },
        { name: 'daysBack', type: 'number' }, { name: 'retentionDays', type: 'number' }, { name: 'sound', type: 'checkbox' },
      ];
      const v = App.readForm(el, fields);
      v.syncIntervalMin = Math.max(1, v.syncIntervalMin || 5);
      v.daysBack = Math.min(365, Math.max(1, v.daysBack || 30));
      v.retentionDays = Math.max(7, v.retentionDays || 120);
      v.cashFloat = v.cashFloat || 0;
      await App.saveSettings(v);
      App.$('#hotel-name').textContent = v.hotelName || 'Réception';
      App.toast('Réglages enregistrés', 'ok');
    });
    el.querySelector('[data-export]').addEventListener('click', async () => {
      const p = await App.call('data:export');
      if (p) App.toast('Sauvegarde exportée : ' + p, 'ok');
    });
    el.querySelector('[data-folder]').addEventListener('click', () => App.call('data:folder'));
  }
})();
