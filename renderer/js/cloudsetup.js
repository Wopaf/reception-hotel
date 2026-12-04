/* Écran « Connexion à Firebase » : partage de l'application entre plusieurs PC.
   Affiché avant l'écran de choix de l'utilisateur tant qu'aucune connexion n'est enregistrée (sauf « sans synchronisation »),
   et depuis Paramètres → Données. */
(function () {
  const { esc } = App;
  // Accès réservé au compte de l'hôtel : un autre compte créé dans le projet Firebase ne peut rien lire.
  const rules = (email) => `{
  "rules": {
    "rh": {
      ".read": "auth != null && auth.token.email == '${email}'",
      ".write": "auth != null && auth.token.email == '${email}'",
      "c": { "$col": { ".indexOn": ["u"] } }
    }
  }
}`;

  // opts.fromSettings : ouvert depuis les Paramètres (bouton « Annuler » au lieu de « sans synchronisation »).
  App.showCloudSetup = (opts = {}) => new Promise((resolve) => {
    App.$('#cloud-setup')?.remove();
    const el = document.createElement('div');
    el.id = 'cloud-setup';
    el.className = 'login cloud-setup';
    el.innerHTML = `
      <div class="login-box cs-box">
        <img class="login-logo" src="../assets/logo_blanc_trans.png" alt="">
        <div class="login-hotel">Plusieurs PC, les mêmes données</div>
        <h1 class="login-title">Connexion à Firebase</h1>
        <form class="cs-form" data-cs-form>
          <div class="cs-config-head">
            <span>Configuration Firebase</span>
            <button type="button" class="btn btn-sm cs-open" data-cs-console title="Ouvre la console Firebase dans le navigateur : Paramètres du projet → Vos applications → bloc « firebaseConfig »">${App.icon('external-link')} Ouvrir Firebase pour copier la configuration</button>
          </div>
          <label class="cs-field cs-field-config">
            <textarea data-cs-config rows="6" spellcheck="false" placeholder="Collez ici le bloc « firebaseConfig » de la console Firebase :
const firebaseConfig = {
  apiKey: &quot;…&quot;,
  databaseURL: &quot;https://…firebasedatabase.app&quot;,
  projectId: &quot;…&quot;, …
};"></textarea></label>
          <div class="cs-row">
            <label class="cs-field"><span>Adresse du compte créé dans Firebase</span><input type="email" data-cs-email placeholder="reception@votre-hotel.fr" autocomplete="off"></label>
            <label class="cs-field"><span>Mot de passe du compte créé dans Firebase</span><input type="password" data-cs-pass autocomplete="off"></label>
          </div>
          <p class="cs-note">${App.icon('info')}<span>Le compte de l’hôtel que vous avez créé dans Firebase → <b>Authentication</b> → <b>Utilisateurs</b> (pas votre compte Google, ni une boîte mail). C’est le même sur tous les PC.</span></p>
          <div class="cs-error" data-cs-error hidden></div>
          <div class="cs-actions">
            <button type="submit" class="btn btn-primary cs-submit" data-cs-submit>${App.icon('cloud')} Se connecter</button>
            <button type="button" class="login-link" data-cs-skip>${opts.fromSettings ? 'Annuler' : 'Continuer sans synchronisation (ce PC uniquement)'}</button>
          </div>
        </form>
        <details class="cs-help">
          <summary>${App.icon('info')} Comment préparer Firebase ? (une seule fois, gratuit)</summary>
          <ol>
            <li>Sur <b>console.firebase.google.com</b>, créez un projet (plan gratuit « Spark », pas besoin de carte bancaire).</li>
            <li><b>Créer → Realtime Database</b> → « Créer une base de données », région Europe, mode verrouillé.</li>
            <li>Dans l’onglet <b>Règles</b> de la base, remplacez tout par le texte ci-dessous, puis <b>Publier</b> :
              <pre class="cs-rules" data-cs-rules>${esc(rules('adresse-du-compte@votre-hotel.fr'))}</pre>
              <button type="button" class="btn btn-sm cs-copy" data-cs-copy>${App.icon('copy')} Copier les règles</button></li>
            <li><b>Créer → Authentication</b> → « Commencer » → méthode <b>Adresse e-mail/Mot de passe</b> → Activer.
              Onglet <b>Utilisateurs</b> → « Ajouter un utilisateur » : c’est le compte de l’hôtel, le même sur tous les PC.</li>
            <li><b>Paramètres du projet</b> (roue dentée) → « Vos applications » → icône <b>&lt;/&gt;</b> (Web) → donnez un nom → copiez le bloc
              <b>firebaseConfig</b> et collez-le ci-dessus. Il doit contenir <b>databaseURL</b> (sinon, ajoutez l’adresse affichée en haut de la Realtime Database).</li>
          </ol>
          <p>Les mails, leurs pièces jointes et les mots de passe des boîtes mail ne sont pas envoyés dans Firebase : chaque PC relève lui-même les mails
            (il faudra saisir le mot de passe de chaque boîte une fois par PC). Seul leur suivi est partagé (statut, pris en charge par, notes…).</p>
        </details>
      </div>`;
    document.body.appendChild(el);
    const $ = (s) => el.querySelector(s);
    setTimeout(() => $('[data-cs-config]').focus(), 60);
    const close = (val) => { el.classList.add('leaving'); setTimeout(() => el.remove(), 260); resolve(val); };
    // Les règles reprennent l'adresse saisie plus haut (Firebase la garde en minuscules).
    const myRules = () => rules($('[data-cs-email]').value.trim().toLowerCase().replace(/['"\\]/g, '') || 'adresse-du-compte@votre-hotel.fr');
    $('[data-cs-email]').addEventListener('input', () => { $('[data-cs-rules]').textContent = myRules(); });
    $('[data-cs-copy]').addEventListener('click', () => {
      if (!$('[data-cs-email]').value.includes('@')) return App.toast('Indiquez d’abord l’adresse du compte de l’hôtel, plus haut : les règles lui sont réservées', 'error');
      App.copy(myRules(), 'Règles copiées');
    });
    // Console Firebase : la configuration se trouve dans Paramètres du projet → Vos applications.
    // Page « Paramètres du projet » : directement celle du projet s'il est déjà connu, sinon Firebase demande de choisir le projet (« _ »).
    $('[data-cs-console]').addEventListener('click', () => {
      const id = ($('[data-cs-config]').value.match(/projectId["']?\s*:\s*["']([\w-]+)["']/) || [])[1] || '_';
      App.call('open:external', `https://console.firebase.google.com/project/${id}/settings/general/`);
      App.toast(id === '_'
        ? 'Choisissez votre projet : Firebase ouvre ses paramètres. Le bloc firebaseConfig est en bas, dans « Vos applications ».'
        : 'Le bloc firebaseConfig est en bas de la page, dans « Vos applications ».', 'ok');
    });
    $('[data-cs-skip]').addEventListener('click', async () => {
      if (!opts.fromSettings) await App.call('cloud:skip');
      close(false);
    });
    $('[data-cs-form]').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('[data-cs-submit]');
      const err = $('[data-cs-error]');
      err.hidden = true;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner sm"></span> Connexion et synchronisation…`;
      try {
        await App.call('cloud:connect', { config: $('[data-cs-config]').value, email: $('[data-cs-email]').value.trim(), password: $('[data-cs-pass]').value });
        await App.loadSettings();
        App.renderNav(); App.renderWho(); App.renderToolbar?.();
        App.toast('Synchronisation activée : les données sont partagées entre les PC', 'ok');
        close(true);
      } catch (ex) {
        err.innerHTML = `${App.icon('triangle-alert')}<span>${esc(ex.message)}</span>`;
        err.hidden = false;
        btn.disabled = false;
        btn.innerHTML = `${App.icon('cloud')} Se connecter`;
      }
    });
  });

  // Carte « Synchronisation entre PC » (Paramètres → Données).
  App.cloudCardHtml = (st) => {
    const pill = !st.configured ? '<span class="pill">Non configurée</span>'
      : st.error ? `<span class="pill st-todo">${App.icon('triangle-alert')} Problème</span>`
        : st.connected && st.online ? `<span class="pill st-done">${App.icon('cloud')} Connectée</span>`
          : `<span class="pill st-doing">${App.icon('cloud-off')} Hors ligne</span>`;
    const row = (label, hint, ctl) => `<div class="set-row"><div class="set-row-txt"><b>${label}</b>${hint ? `<span>${hint}</span>` : ''}</div><div class="set-row-ctl">${ctl}</div></div>`;
    return `<div class="card set-card" data-cloud-card>
      <div class="set-card-head"><h2>${App.icon('cloud')} Synchronisation entre PC</h2>${pill}</div>
      <p class="set-desc">Avec Firebase, tous les PC de la réception partagent les mêmes données (passation, checklists, historique de caisse, objets perdus, maintenance, dossiers clients, modèles, catégories, suivi des mails et équipe).
        Les rappels, les raccourcis et les autres paramètres restent propres à chaque PC. Sans internet, les données partagées sont seulement consultables, sauf la caisse.</p>
      ${st.configured ? `
        ${row('Projet Firebase', esc(st.projectId || '—'), '')}
        ${row('Compte de l’hôtel', esc(st.email), '')}
        ${row('Dernière synchronisation', st.lastSyncAt ? esc(App.fmtDateTime(st.lastSyncAt)) : 'Jamais', `<button class="btn btn-sm" data-cloud-retry>${App.icon('refresh-cw')} Reconnecter</button>`)}
        ${st.error ? `<div class="set-err cloud-err">${App.icon('triangle-alert')} ${esc(st.error)}</div>` : ''}
        ${row('Arrêter la synchronisation', 'Ce PC garde ses données mais ne les partage plus.', `<button class="btn btn-sm btn-danger" data-cloud-off>Se déconnecter de Firebase</button>`)}`
        : row('Connecter ce PC', 'Il faut la configuration Firebase et le compte de l’hôtel (voir l’aide de l’écran de connexion).', `<button class="btn btn-sm btn-primary" data-cloud-on>${App.icon('cloud')} Connecter à Firebase</button>`)}
    </div>`;
  };
  App.bindCloudCard = (root) => {
    root.querySelector('[data-cloud-on]')?.addEventListener('click', async () => { if (await App.showCloudSetup({ fromSettings: true })) App.refresh(); });
    root.querySelector('[data-cloud-retry]')?.addEventListener('click', async () => {
      const st = await App.call('cloud:retry');
      App.toast(st.connected ? 'Synchronisation reconnectée' : st.error || 'Connexion impossible', st.connected ? 'ok' : 'error');
      App.refreshIf('settings');
    });
    root.querySelector('[data-cloud-off]')?.addEventListener('click', async () => {
      if (!(await App.confirm('Arrêter la synchronisation sur ce PC ? Ses données restent ici, mais ne seront plus partagées avec les autres PC.', 'Se déconnecter'))) return;
      await App.call('cloud:disconnect');
      App.toast('Synchronisation arrêtée sur ce PC', 'ok');
      App.refresh();
    });
  };

  // Test : l'écran s'affiche, refuse un mauvais mot de passe, puis se connecte (base de test en mémoire).
  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['connexion Firebase', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const p = App.showCloudSetup({ fromSettings: true });
    await wait(200);
    const el = App.$('#cloud-setup');
    if (!el) throw new Error('l’écran de connexion à Firebase ne s’affiche pas');
    el.querySelector('[data-cs-config]').value = 'const firebaseConfig = { apiKey: "test", databaseURL: "https://test.firebaseio.com", projectId: "hotel-test" };';
    el.querySelector('[data-cs-email]').value = 'reception@hotel.fr';
    el.querySelector('[data-cs-pass]').value = 'mauvais';
    el.querySelector('[data-cs-form]').requestSubmit();
    await wait(400);
    if (el.querySelector('[data-cs-error]').hidden || !/incorrect/.test(el.querySelector('[data-cs-error]').textContent)) throw new Error('un mauvais mot de passe n’est pas signalé clairement');
    console.log('SHOT cloud-setup');
    await wait(300);
    el.querySelector('[data-cs-pass]').value = 'secret';
    el.querySelector('[data-cs-form]').requestSubmit();
    if (!(await p)) throw new Error('la connexion à Firebase échoue');
    const st = await App.call('cloud:status');
    if (!st.configured || !st.connected) throw new Error('la synchronisation n’est pas active après la connexion');
    await App.openSettings('data');
    await wait(300);
    if (!/Connectée/.test(App.$('#view [data-cloud-card]').textContent)) throw new Error('Paramètres → Données n’indique pas que la synchronisation est active');
    console.log('SHOT cloud-settings');
    await wait(300);
    // Une note ajoutée « sur un autre PC » apparaît toute seule dans la page Passation.
    await App.go('handover');
    await App.call('test:cloudRemote', 'handover', { id: 'remote-1', text: 'Note venue d’un autre PC', author: 'Sami', createdAt: new Date().toISOString(), readBy: [] });
    for (let i = 0; i < 20 && !/autre PC/.test(App.$('#view').textContent); i++) await wait(100);
    if (!/autre PC/.test(App.$('#view').textContent)) throw new Error('une modification faite sur un autre PC n’apparaît pas');
    // Sans connexion : message, boutons bloqués, enregistrement refusé ; la caisse et les rappels fonctionnent.
    await App.call('test:cloudOnline', false);
    await wait(150);
    if (App.$('#netbar').hidden || !/créer ou modifier/.test(App.$('#netbar').textContent)) throw new Error('la page Passation ne dit pas qu’on ne peut pas modifier sans internet');
    if (!/autre PC/.test(App.$('#view').textContent)) throw new Error('les notes ne sont plus consultables sans internet');
    console.log('SHOT cloud-readonly');
    await wait(400);
    App.$('#view [data-new]').click();
    await wait(200);
    if (App.$('.modal')) throw new Error('on peut encore créer une note sans internet');
    for (const col of ['handover', 'checklists', 'checklistRuns', 'lostFound', 'maintenance', 'templates', 'categories']) {
      if (await App.db.upsert(col, { id: 'interdit' }).then(() => true, () => false)) throw new Error('modification acceptée sans internet : ' + col);
    }
    if (await App.call('clients:save', { name: 'Interdit' }).then(() => true, () => false)) throw new Error('dossier créé sans internet');
    for (const col of ['cashCounts', 'reminders']) await App.db.remove(col, (await App.db.upsert(col, { title: 'ok', counts: {}, total: 0 })).id);
    await App.call('test:cloudOnline', true);
    await wait(150);
    if (!App.$('#netbar').hidden) throw new Error('le message reste affiché quand la connexion revient');
    await App.db.remove('handover', 'remote-1');
    await App.call('cloud:disconnect');
  }]);
})();
