/* Code PIN de chaque personne, consignes à lire à la première connexion, et verrouillage.
   Un seul écran, par-dessus tout le reste : ce qui est en cours dans l'application (mail en train d'être écrit…) reste intact dessous. */
(function () {
  const { esc } = App;
  const initials = (n) => String(n || '').split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const hasPin = (name) => (App.settings.pinNames || []).includes(name);
  const oldPin = (name) => (App.settings.pinOld || []).includes(name); // ancien code, peut-être de 5 ou 6 chiffres
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let open = false;

  // Au démarrage, Firebase met quelques secondes à répondre : on l'attend avant de demander de créer un code.
  // Sans internet, la personne entre quand même ; la question reviendra la prochaine fois.
  async function waitWritable(wait) {
    if (App.cloudWritable) return true;
    wait();
    for (let i = 0; i < 40 && !App.cloudWritable; i++) await sleep(250);
    if (App.cloudWritable) await App.loadSettings(); // un code a pu être créé sur un autre PC
    return App.cloudWritable;
  }

  // Résultat : true (identité vérifiée), false (retour), 'switch' (changer d'utilisateur depuis l'écran verrouillé).
  function overlay(name, lock) {
    const el = document.createElement('div');
    el.className = 'login auth';
    el.id = 'auth';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    document.body.appendChild(el);
    const behind = [...document.body.children].filter((x) => x !== el && !x.inert);
    behind.forEach((x) => { x.inert = true; });
    let finish;
    const result = new Promise((r) => { finish = r; });
    // Le clavier ne commande plus rien derrière l'écran (Échap fermerait un mail en cours d'écriture).
    const onKey = (e) => { e.stopImmediatePropagation(); if (e.key === 'Escape' && !lock) finish(false); };
    for (const t of ['keydown', 'keyup', 'keypress']) window.addEventListener(t, onKey, true);
    const close = () => {
      for (const t of ['keydown', 'keyup', 'keypress']) window.removeEventListener(t, onKey, true);
      behind.forEach((x) => { x.inert = false; });
      el.remove();
    };

    const form = ({ title, hint = '', fields, button, links = '', submit, onLink }) => {
      el.innerHTML = `<form class="auth-form" novalidate>
        <span class="login-avatar" style="${App.staffAvatarStyle(name)}">${esc(initials(name))}</span>
        <h1 class="login-title">${esc(title)}</h1>${hint ? `<div class="auth-hint">${esc(hint)}</div>` : ''}
        ${fields}<div class="auth-err" role="alert"></div>
        ${button ? `<button type="submit" class="btn btn-primary">${button}</button>` : ''}
        <div class="auth-links">${links}</div></form>`;
      const f = el.querySelector('form');
      const err = (t) => { el.querySelector('.auth-err').textContent = t; };
      let busy = false;
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (busy) return;
        clearTimeout(timer);
        busy = true;
        try { const msg = await submit([...f.querySelectorAll('input')].map((i) => i.value)); if (msg) { err(msg); f.querySelectorAll('input').forEach((i) => { i.value = ''; }); pins.forEach(dots); f.querySelector('input')?.focus(); } }
        catch (x) { err(x.message || String(x)); }
        busy = false;
      });
      f.querySelector('.auth-links').addEventListener('click', (e) => { const b = e.target.closest('[data-link]'); if (b) onLink(b.dataset.link, b); });
      // Code : 4 chiffres tapés, et c'est validé (ou on passe à la case suivante).
      const pins = [...f.querySelectorAll('[data-pin]')];
      let timer;
      // Les points sont dessinés par-dessus la case : 4 à peine visibles, remplis un par un.
      const dots = (i) => i.parentNode.querySelectorAll('.pin-dots i').forEach((d, k) => d.classList.toggle('on', k < i.value.length));
      pins.forEach((i, n) => i.addEventListener('input', () => {
        clearTimeout(timer);
        i.value = i.value.replace(/\D/g, '');
        dots(i);
        if (i.value) err('');
        if (i.value.length < 4) return;
        const next = () => (pins[n + 1] ? pins[n + 1].focus() : f.requestSubmit());
        // Ancien code : sa longueur est inconnue, on attend la fin de la frappe.
        if (i.value.length < i.maxLength) timer = setTimeout(next, 900);
        else if (pins[n + 1]) next();
        else timer = setTimeout(next, 180); // le temps de voir le dernier point
      }));
      setTimeout(() => f.querySelector('input')?.focus(), 40);
    };
    const link = (id, text) => `<button type="button" class="login-link" data-link="${id}">${text}</button>`;
    const pinInput = (ph, max = 4) => `<span class="pin-box"><input type="password" data-pin inputmode="numeric" maxlength="${max}" autocomplete="off" aria-label="${ph}"><span class="pin-dots" aria-hidden="true">${'<i></i>'.repeat(max)}</span></span><span class="auth-label" aria-hidden="true">${ph}</span>`;
    const refused = (r) => (r.gone ? 'Ce code a été réinitialisé. Changez d’utilisateur pour en créer un nouveau.' : r.wait ? `Trop d’essais. Réessayez dans ${r.wait} secondes.` : `Incorrect. Encore ${r.left} essai${r.left > 1 ? 's' : ''}.`);

    const ask = () => form({
      title: lock ? 'Session verrouillée' : name, hint: lock ? name : '',
      fields: pinInput('Code PIN', oldPin(name) ? 6 : 4),
      links: (lock ? link('switch', 'Changer d’utilisateur') : link('back', 'Retour')) + link('forgot', 'Code oublié ?'),
      submit: async ([pin]) => { const r = await App.call('pin:check', name, pin); if (!r.ok) return refused(r);
        if (r.renew) return create(pin); // ancien code trop long : un nouveau à 4 chiffres
        if (oldPin(name)) await App.loadSettings();
        await after(); },
      onLink: (id, b) => {
        if (id === 'back') return finish(false);
        if (id === 'forgot') return forgot();
        // Une fenêtre ouverte (mail en cours d'écriture…) serait perdue : on prévient avant.
        if (App.$('#modal-root').childElementCount && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Saisie en cours perdue : confirmer'; return; }
        finish('switch');
      },
    });
    const create = (current = '') => form({
      title: current ? 'Choisissez un nouveau code' : 'Créez votre code', hint: `${current ? 'Les codes ont maintenant 4 chiffres. ' : '4 chiffres, à ne donner à personne. '}Il sera demandé à chaque connexion.`,
      fields: pinInput('Votre code') + pinInput('Encore une fois'), links: link('back', 'Retour'),
      submit: async ([a, b]) => {
        if (a !== b) return 'Les deux codes sont différents.';
        await App.call('pin:set', name, a, current);
        await App.loadSettings();
        await after();
      },
      onLink: () => finish(false),
    });
    const forgot = async () => {
      const info = await App.call('pin:resetInfo');
      const what = { cloud: 'Entrez le mot de passe du compte Firebase de l’hôtel (demandez-le au responsable).', mail: 'Entrez le mot de passe d’une boîte mail connectée à l’application.', none: 'Aucun mot de passe n’est enregistré sur ce PC : le code peut être effacé directement.' }[info.kind];
      form({
        title: 'Code oublié', hint: `${what} Vous choisirez ensuite un nouveau code.`,
        fields: info.kind === 'none' ? '' : '<input type="password" autocomplete="off" aria-label="Mot de passe" placeholder="Mot de passe">', button: 'Effacer le code', links: link('back', 'Retour'),
        submit: async ([pw]) => {
          const r = await App.call('pin:reset', name, pw);
          if (!r.ok) return refused(r);
          await App.loadSettings();
          create();
        },
        onLink: ask,
      });
    };
    const waiting = () => { el.innerHTML = '<div class="auth-form"><div class="spinner"></div><div class="auth-hint">Connexion à Firebase…</div></div>'; };
    // Première connexion : les consignes, une seule fois par personne (tous PC confondus).
    const after = async () => {
      if (lock || App.privacyRead(name) || !(await waitWritable(waiting)) || App.privacyRead(name)) return finish(true);
      el.innerHTML = `<div class="auth-read"><h1>Avant de commencer : les règles de confidentialité</h1>
        <div class="auth-read-body pv">${App.privacyHtml()}</div>
        <div class="auth-read-foot"><button type="button" class="btn" data-no>Retour</button><button type="button" class="btn btn-primary" data-yes>J’ai lu et compris</button></div></div>`;
      el.querySelector('[data-no]').addEventListener('click', () => finish(false));
      el.querySelector('[data-yes]').addEventListener('click', async () => {
        await App.call('privacy:read', name, App.PRIVACY_VERSION).catch(() => {}); // connexion coupée entre-temps : redemandé la prochaine fois
        await App.loadSettings();
        finish(true);
      });
    };
    (async () => {
      if (hasPin(name)) return ask();
      if (!(await waitWritable(waiting))) return finish(true);
      return hasPin(name) ? ask() : create();
    })().catch((e) => { console.error(e); finish(false); });
    return result.finally(close);
  }

  App.authUser = async (name) => {
    if (App.selftesting && !App.testAuth) return true; // les autres tests changent de personne sans code
    if (open) return false;
    open = true;
    try { return (await overlay(name, false)) === true; } finally { open = false; }
  };
  App.lock = async () => {
    const me = App.me();
    if (open || !me || !hasPin(me) || App.$('#login')) return;
    open = true;
    App.closeViewer();
    App.call('preview:close').catch(() => {}); // pièces jointes affichées
    let r;
    try { r = await overlay(me, true); } finally { open = false; }
    if (r !== 'switch') return;
    App.$('#modal-root').replaceChildren();
    App.logout();
  };

  // Paramètres → Confidentialité → « Changer mon code ».
  App.changePin = async () => {
    const me = App.me();
    if (!hasPin(me)) { if (await App.authUser(me)) { App.renderWho(); App.refresh(); } return; }
    const box = (n, l, max = 4) => `<label class="field full"><span>${l}</span><input type="password" name="${n}" inputmode="numeric" maxlength="${max}" autocomplete="off" required></label>`;
    const ok = await App.modal({
      title: 'Changer mon code PIN', html: `<div class="form">${box('cur', 'Code actuel', oldPin(me) ? 6 : 4)}${box('a', 'Nouveau code (4 chiffres)')}${box('b', 'Nouveau code, encore une fois')}</div>`,
      onSubmit: async (body) => {
        const v = (n) => body.querySelector(`[name="${n}"]`).value;
        if (v('a') !== v('b')) throw new Error('Les deux nouveaux codes sont différents.');
        return App.call('pin:set', me, v('a'), v('cur'));
      },
    });
    if (ok) App.toast('Code PIN modifié', 'ok');
  };

  App.extraSelftests = App.extraSelftests || [];
  App.extraSelftests.push(['code PIN et verrouillage', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const me = App.me();
    const $ = (s) => App.$('#auth ' + s);
    const type = async (...vals) => { App.$$('#auth input').forEach((i, n) => { i.value = vals[n]; }); $('form').requestSubmit(); await wait(350); };
    const err = () => $('.auth-err')?.textContent || '';
    const tap = async (v) => { const i = $('[data-pin]'); for (const c of v) { i.value += c; i.dispatchEvent(new Event('input')); } await wait(550); };
    App.testAuth = true;
    try {
      // Première connexion : création du code, puis consignes.
      let res;
      App.authUser(me).then((r) => { res = r; });
      await wait(200);
      if (App.$$('#auth [data-pin]').length !== 2) throw new Error('la création du code n’est pas demandée');
      await type('1234', '1234');
      if (!/trop facile/.test(err())) throw new Error('un code trop simple est accepté');
      await type('2580', '2581');
      if (!/différents/.test(err())) throw new Error('deux codes différents sont acceptés');
      console.log('SHOT pin-create'); await wait(400);
      await type('2580', '2580');
      if (!$('[data-yes]')) throw new Error('les consignes ne sont pas affichées à la première connexion');
      console.log('SHOT privacy-read'); await wait(400);
      $('[data-yes]').click();
      await wait(300);
      if (res !== true || App.$('#auth') || !App.privacyRead(me)) throw new Error('la première connexion n’aboutit pas');
      const raw = JSON.stringify(await App.call('settings:get'));
      if (/staffPins|"h":/.test(raw)) throw new Error('l’empreinte du code est envoyée à l’interface');
      // Verrouillage : la fenêtre ouverte est conservée, Échap ne la ferme pas.
      App.modal({ title: 'Saisie en cours', html: '<textarea data-keep></textarea>', onSubmit: () => true });
      App.$('[data-keep]').value = 'brouillon';
      if (await App.call('test:idle', 60)) throw new Error('verrouillé trop tôt');
      await App.call('test:idle', 301);
      await wait(300);
      if (!$('[data-pin]') || !App.$('#modal-root').inert) throw new Error('l’application ne se verrouille pas');
      if ($('[type=submit]') || $('[data-pin]').maxLength !== 4) throw new Error('le bouton « Entrer » est encore là, ou le code accepte plus de 4 chiffres');
      const lit = () => App.$$('#auth .pin-dots i.on').length;
      if (App.$$('#auth .pin-dots i').length !== 4 || lit()) throw new Error('les 4 points vides ne sont pas affichés');
      await tap('12'); if (lit() !== 2) throw new Error('les points ne suivent pas la saisie');
      console.log('SHOT lock'); await wait(1200);
      $('[data-pin]').value = ''; $('[data-pin]').dispatchEvent(new Event('input')); if (lit()) throw new Error('les points ne s’effacent pas');
      $('[data-pin]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await type('9999');
      if (!/Encore 4 essais/.test(err())) throw new Error('mauvais code : ' + err());
      $('[data-link="switch"]').click();
      if (!App.$('#auth') || !/confirmer/.test($('[data-link="switch"]').textContent)) throw new Error('pas d’avertissement avant de perdre la saisie');
      await tap('258');
      if (!App.$('#auth')) throw new Error('déverrouillé avec 3 chiffres');
      await tap('0');
      if (App.$('#auth') || App.$('[data-keep]')?.value !== 'brouillon' || App.$('#modal-root').inert) throw new Error('le déverrouillage ne rend pas la saisie en cours');
      App.$('.modal [data-close]').click();
      // Cinq erreurs : attente, même avec le bon code.
      App.lock();
      await wait(200);
      for (let i = 0; i < 5; i++) await type('0000');
      await type('2580');
      if (!/Réessayez dans/.test(err())) throw new Error('les essais ne sont pas limités');
      // Code oublié (ici sans Firebase ni mot de passe de boîte mail connu), puis nouveau code.
      $('[data-link="forgot"]').click();
      await wait(200);
      console.log('SHOT pin-forgot'); await wait(400);
      await type('');
      await type('1973', '1973');
      if (App.$('#auth')) throw new Error('le nouveau code ne déverrouille pas : ' + err());
      // Retrait de l'équipe : le code disparaît.
      const staff = App.settings.staff;
      await App.saveSettings({ staff: staff.filter((n) => n !== me) });
      await App.saveSettings({ staff });
      await App.loadSettings();
      if ((App.settings.pinNames || []).length) throw new Error('le code reste après le retrait de la personne');
    } finally { App.testAuth = false; App.renderWho(); }
  }]);
})();
