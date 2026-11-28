/* Assistant pas à pas pour connecter une boîte mail, pensé pour quelqu'un qui n'est pas informaticien. */
(function () {
  const { esc } = App;
  const ext = (url, label, primary) => `<button type="button" class="btn ${primary ? 'btn-primary' : ''}" data-ext="${esc(url)}">${App.icon('globe')} ${esc(label)}</button>`;

  App.openMailWizard = (prefillEmail = '') => {
    const s = { step: 'email', email: prefillEmail, info: null, password: '', host: '', port: 993, msClientId: '', result: null, error: null };
    let body;

    const stepper = () => {
      const idx = { email: 0, detecting: 0, provider: 1, connecting: 1, error: 1, done: 2 }[s.step];
      return `<div class="wiz-steps">${['Adresse', 'Connexion', 'Terminé'].map((l, i) => `
        <div class="wiz-step ${i < idx ? 'past' : ''} ${i === idx ? 'now' : ''}"><span>${i < idx ? App.icon('check') : i + 1}</span>${l}</div>`).join('<div class="wiz-line"></div>')}</div>`;
    };

    const providerName = () => s.info?.name || s.info?.domain || '';

    // ---------- Contenu de chaque étape ----------
    const views = {
      email: () => `
        <h3 class="wiz-title">Quelle est l'adresse mail à connecter ?</h3>
        <p class="muted">L'application va trouver toute seule où se trouve cette boîte mail.</p>
        <input type="email" class="wiz-input" data-email value="${esc(s.email)}" placeholder="reception@votre-hotel.fr" autocomplete="off">
        <div class="wiz-actions"><button type="button" class="btn btn-primary" data-primary data-go="detect">Continuer ${App.icon('arrow-right')}</button></div>`,

      detecting: () => `<div class="wiz-wait"><div class="spinner"></div>Recherche de votre messagerie…</div>`,

      connecting: () => `<div class="wiz-wait"><div class="spinner"></div>${s.info.provider === 'outlook'
        ? 'Terminez la connexion dans la fenêtre Microsoft…'
        : 'Connexion à la boîte mail…'}</div>`,

      provider: () => {
        const p = s.info.provider;
        const head = `<div class="wiz-found">${App.icon('circle-check')} <div>Adresse : <b>${esc(s.email)}</b><br><span class="muted">Messagerie trouvée : <b>${esc(providerName() || 'inconnue')}</b></span></div>
          <button type="button" class="btn btn-sm btn-ghost" data-go="email">Changer</button></div>`;

        if (p === 'gmail') {
          return `${head}
            <p>Google demande un <b>mot de passe spécial pour les applications</b>. Cela prend 2 minutes, une seule fois.</p>
            <ol class="wiz-list">
              <li><b>Ouvrez la page Google</b> et connectez-vous avec <b>${esc(s.email)}</b> si on vous le demande.
                <div class="wiz-sub">${ext('https://myaccount.google.com/apppasswords', 'Ouvrir la page Google', true)}</div></li>
              <li>Si Google affiche « <i>Le paramètre que vous recherchez n'est pas disponible</i> », activez d'abord la <b>validation en deux étapes</b>, puis revenez à l'étape 1.
                <div class="wiz-sub">${ext('https://myaccount.google.com/signinoptions/twosv', 'Activer la validation en deux étapes')}</div>
                ${s.info.workspace ? '<div class="small muted wiz-sub">Adresse professionnelle Google Workspace : si l\'option reste introuvable, l\'administrateur Google de l\'hôtel doit l\'autoriser.</div>' : ''}</li>
              <li>Dans « <i>Nom de l'application</i> », tapez <b>Réception</b> puis cliquez sur <b>Créer</b>.</li>
              <li>Google affiche un <b>code de 16 lettres</b>. Copiez-le et collez-le ici :
                <div class="wiz-sub"><input type="text" class="wiz-input mono" data-password value="${esc(s.password)}" placeholder="abcd efgh ijkl mnop" autocomplete="off" spellcheck="false"></div></li>
            </ol>
            <div class="wiz-actions"><button type="button" class="btn btn-primary" data-primary data-go="connect">Connecter la boîte</button></div>`;
        }

        if (p === 'outlook') {
          if (!s.msConfigured) {
            return `${head}
              <div class="wiz-note">${App.icon('info')} <div>La connexion aux boîtes Microsoft n'est <b>pas encore activée</b> dans cette version de l'application.
              Elle arrivera avec une prochaine mise à jour : vous serez prévenu par la pastille « Mise à jour ».</div></div>
              <details class="wiz-adv"><summary>Je suis l'administrateur : saisir un ID d'application Microsoft</summary>
                <input type="text" class="wiz-input mono" data-msid value="${esc(s.msClientId)}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx">
                <div class="wiz-actions"><button type="button" class="btn" data-go="connect">Continuer avec cet ID</button></div>
              </details>`;
          }
          return `${head}
            <p>Cliquez sur le bouton ci-dessous : une <b>fenêtre Microsoft</b> va s'ouvrir.</p>
            <ol class="wiz-list">
              <li>Connectez-vous avec <b>${esc(s.email)}</b> et son mot de passe habituel.</li>
              <li>Microsoft demande d'autoriser l'accès aux mails : cliquez sur <b>Accepter</b>.</li>
              <li>La fenêtre se ferme toute seule. C'est tout !</li>
            </ol>
            ${s.info.business ? '<p class="small muted">Adresse professionnelle Microsoft 365 : si Microsoft affiche « <i>Approbation de l\'administrateur requise</i> », la personne qui gère le compte Microsoft 365 de l\'hôtel doit accepter une seule fois.</p>' : ''}
            <div class="wiz-actions"><button type="button" class="btn btn-primary btn-lg" data-primary data-go="connect">Se connecter avec Microsoft</button></div>`;
        }

        // Autres messageries (IMAP)
        const known = !s.info.unknown && s.info.host;
        return `${head}
          ${known ? '' : `<div class="wiz-note">${App.icon('info')} <div>Nous n'avons pas pu trouver automatiquement les réglages de cette messagerie.
            Demandez à la personne qui gère vos e-mails (hébergeur, prestataire informatique) le <b>serveur IMAP</b> de la boîte, puis saisissez-le ci-dessous.</div></div>`}
          ${s.info.appPassword ? `<p>${esc(providerName())} demande un <b>mot de passe d'application</b> : créez-en un sur la page de sécurité du compte, puis collez-le ci-dessous.</p>
            <div class="wiz-sub" style="margin-bottom:14px">${ext(s.info.appPassword, `Ouvrir la page ${providerName()}`, true)}</div>`
            : '<p>Saisissez le <b>mot de passe de la boîte mail</b> : celui que vous utilisez pour lire vos mails sur le webmail.</p>'}
          <label class="field"><span class="small muted">Mot de passe</span>
            <div class="row"><input type="password" class="wiz-input" data-password value="${esc(s.password)}" autocomplete="new-password" style="flex:1">
            <button type="button" class="btn" data-toggle-pw title="Afficher / masquer">${App.icon('eye')} Afficher</button></div></label>
          <details class="wiz-adv" ${known ? '' : 'open'}><summary>Réglages du serveur ${known ? '(déjà remplis)' : ''}</summary>
            <div class="row" style="margin-top:8px">
              <input type="text" class="wiz-input" data-host value="${esc(s.host)}" placeholder="imap.exemple.fr" style="flex:1">
              <input type="number" class="wiz-input" data-port value="${esc(s.port)}" style="width:100px">
            </div>
          </details>
          <div class="wiz-actions"><button type="button" class="btn btn-primary" data-primary data-go="connect">Connecter la boîte</button></div>`;
      },

      error: () => {
        const p = s.info.provider;
        const tips = [];
        if (p === 'gmail' && s.error.auth) tips.push('Vérifiez que vous avez collé le <b>code de 16 lettres</b> créé par Google, et non votre mot de passe Google habituel.', 'Si besoin, créez un nouveau code : l\'ancien peut être supprimé sans risque.');
        else if (p === 'outlook') tips.push('Vérifiez que vous vous êtes connecté avec la bonne adresse (<b>' + esc(s.email) + '</b>).', 'Si l\'erreur parle d\'IMAP ou d\'autorisation : l\'accès IMAP est peut-être désactivé pour cette boîte. La personne qui gère Microsoft 365 peut l\'activer.');
        else if (s.error.auth) tips.push('Vérifiez le mot de passe : essayez-le sur le webmail de votre messagerie.', 'Attention aux majuscules et aux espaces en trop.');
        else tips.push('Vérifiez que l\'ordinateur est bien connecté à internet.', 'Vérifiez le serveur dans « Réglages du serveur ».');
        return `
          <div class="wiz-error">${App.icon('triangle-alert')} <div><b>La connexion n'a pas fonctionné.</b><br><span class="small">${esc(s.error.message)}</span></div></div>
          <p style="margin-bottom:6px"><b>Que faire ?</b></p>
          <ul class="wiz-tips">${tips.map((t) => `<li>${t}</li>`).join('')}</ul>
          <div class="wiz-actions"><button type="button" class="btn" data-go="email">Changer d'adresse</button><button type="button" class="btn btn-primary" data-primary data-go="provider">Réessayer</button></div>`;
      },

      done: () => `
        <div class="wiz-done">
          <div class="wiz-done-icon">${App.icon('circle-check')}</div>
          <h3 class="wiz-title">C'est fait, la boîte est connectée !</h3>
          <p class="muted"><b>${esc(s.email)}</b> · ${s.result.messages ?? '?'} mails dans la boîte de réception.<br>
          Les mails des ${App.settings.daysBack || 30} derniers jours vont apparaître dans l'onglet <b>Mails</b> d'ici quelques instants.</p>
        </div>
        ${s.result.smtpError ? `<div class="wiz-note">${App.icon('info')} <div><b>La lecture fonctionne, mais pas encore l'envoi.</b> Vous pourrez lire, classer, archiver et supprimer les mails ;
          pour répondre depuis l'application, ${s.info.provider === 'outlook' ? 'la personne qui gère Microsoft 365 doit activer « SMTP authentifié » pour cette boîte' : 'vérifiez le serveur d’envoi auprès de votre hébergeur'}.
          <div class="small muted" style="margin-top:4px">Détail : ${esc(s.result.smtpError)}</div></div></div>` : ''}
        <label class="field"><span class="small muted">Nom affiché dans l'application (facultatif)</span>
          <input type="text" class="wiz-input" data-label value="${esc(s.result.account.label)}"></label>
        <div class="wiz-actions"><button type="button" class="btn" data-go="finish">Terminer</button><button type="button" class="btn btn-primary" data-primary data-go="mails">Voir les mails ${App.icon('arrow-right')}</button></div>`,
    };

    const render = () => {
      body.innerHTML = stepper() + `<div class="wiz-body">${views[s.step]()}</div>`;
      const first = body.querySelector('[data-email], [data-password], [data-host]:not([value=""])') || body.querySelector('input');
      if (first && ['email', 'provider'].includes(s.step)) setTimeout(() => first.focus(), 30);
    };
    const read = () => {
      const v = (sel) => body.querySelector(sel)?.value;
      if (v('[data-email]') !== undefined) s.email = v('[data-email]').trim();
      if (v('[data-password]') !== undefined) s.password = v('[data-password]');
      if (v('[data-host]') !== undefined) s.host = v('[data-host]').trim();
      if (v('[data-port]') !== undefined) s.port = Number(v('[data-port]')) || 993;
      if (v('[data-msid]') !== undefined) s.msClientId = v('[data-msid]').trim();
    };

    // ---------- Actions ----------
    const actions = {
      email: () => { s.step = 'email'; render(); },
      provider: () => { s.step = 'provider'; render(); },
      async detect() {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email)) return App.toast('Cette adresse e-mail ne semble pas correcte', 'error');
        s.step = 'detecting'; render();
        try {
          s.info = await App.call('wizard:detect', s.email);
          s.msConfigured = await App.call('wizard:msConfigured');
          s.host = s.info.host || ''; s.port = s.info.port || 993; s.password = '';
          s.step = 'provider';
        } catch (err) {
          App.toast(err.message, 'error');
          s.step = 'email';
        }
        render();
      },
      async connect() {
        const p = s.info.provider;
        if (p !== 'outlook' && !s.password.trim()) return App.toast('Collez ou saisissez le mot de passe', 'error');
        if (p === 'imap' && !s.host) return App.toast('Indiquez le serveur IMAP', 'error');
        if (p === 'outlook' && !s.msConfigured && !s.msClientId) return App.toast('Saisissez l\'ID d\'application', 'error');
        s.step = 'connecting'; render();
        const r = await App.call('wizard:connect', {
          email: s.email, provider: p, password: s.password, host: s.host, port: s.port, msClientId: s.msClientId,
          smtpHost: s.info.smtpHost, smtpPort: s.info.smtpPort, smtpSecure: s.info.smtpSecure,
        }).catch((err) => ({ ok: false, error: err.message }));
        if (r.ok) { s.result = r; s.step = 'done'; App.refreshIf('settings'); } else { s.error = { message: r.error, auth: r.auth }; s.step = 'error'; }
        render();
      },
      async finish(goMails) {
        const label = body.querySelector('[data-label]')?.value.trim();
        if (label && label !== s.result.account.label) await App.call('accounts:rename', s.result.account.id, label);
        await App.loadSettings();
        close();
        if (goMails) App.go('mails'); else App.refreshIf('settings', 'dashboard', 'mails');
      },
      mails() { return actions.finish(true); },
    };

    let close;
    App.modal({
      title: 'Connecter une boîte mail', wide: true, cancelLabel: 'Fermer', html: '',
      onOpen(b, c) {
        body = b; close = c;
        body.classList.add('wizard');
        render();
        if (prefillEmail) actions.detect();
        body.addEventListener('click', (e) => {
          const ex = e.target.closest('[data-ext]');
          if (ex) { e.preventDefault(); App.call('open:external', ex.dataset.ext); return; }
          if (e.target.closest('[data-toggle-pw]')) {
            const i = body.querySelector('[data-password]');
            i.type = i.type === 'password' ? 'text' : 'password';
            return;
          }
          const go = e.target.closest('[data-go]')?.dataset.go;
          if (go && actions[go]) { read(); actions[go](); }
        });
        // Entrée = bouton principal (et surtout pas fermeture de la fenêtre).
        body.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); body.querySelector('[data-primary]')?.click(); }
        });
      },
    });
  };

  // Test automatique : adresse Gmail → étape « mot de passe d'application ».
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['assistant boîte mail', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    App.openMailWizard();
    await wait(100);
    const input = App.$('.wizard [data-email]');
    input.value = 'reception@gmail.com';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(400);
    if (!App.$('.wizard [data-password]')) throw new Error('étape Gmail non affichée : ' + App.$('.wizard').textContent.slice(0, 200));
    if (!App.$('.modal-backdrop')) throw new Error('la fenêtre s\'est fermée sur Entrée');
    console.log('SHOT wizard-gmail');
    await wait(400);
    App.$('.wizard [data-go="email"]').click();
    await wait(50);
    App.$('.wizard [data-email]').value = 'reception@hotmail.fr';
    App.$('.wizard [data-go="detect"]').click();
    await wait(400);
    console.log('SHOT wizard-outlook');
    await wait(400);
    App.$('.modal [data-close]').click();
  }]);
})();
