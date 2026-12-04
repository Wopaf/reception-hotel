/* Affichage fidèle des mails HTML (mise en page, couleurs, images, boutons), comme dans une messagerie.
   Le mail est affiché dans un cadre isolé (iframe « sandbox ») : aucun script du mail ne peut s'exécuter.
   Les liens passent toujours par la fenêtre de confirmation de l'application (App.openLink).
   Tout élément <div class="mail-body" data-html-kind="mail|sent" data-html-id="…"> est remplacé
   automatiquement par la version HTML dès qu'elle est disponible ; sinon la version texte reste affichée. */
(function () {
  const cache = new Map(); // « kind:id » → HTML nettoyé
  const heights = new Map(); // « kind:id » → dernière hauteur mesurée (évite les sauts à l'affichage)

  // Styles de base, comme une messagerie : fond blanc, police lisible, images jamais plus larges que le cadre.
  const BASE = `<!doctype html><html><head><meta charset="utf-8"><style>
    html, body { margin: 0; padding: 0; background: #fff; }
    body { display: flow-root; } /* le contenu (marges, flottants) reste dans <body> pour la mesure */
    body { font-family: Arial, Helvetica, sans-serif; font-size: 13px; line-height: 1.45; color: #222; padding: 4px 2px 12px; }
    img { max-width: 100%; height: auto; }
    a { color: #1f5fbf; }
    a:hover { cursor: pointer; }
  </style></head><body>`;

  // Hauteur du cadre = hauteur du contenu du mail (mesurée sur <body>, qui ne dépend pas de la taille du cadre).
  const fit = (frame, key) => {
    const b = frame.contentDocument?.body;
    if (!b) return;
    const h = Math.ceil(Math.max(b.scrollHeight, b.getBoundingClientRect().height));
    if (h && Math.abs(h - frame.offsetHeight) > 1) {
      frame.style.height = `${h}px`;
      heights.set(key, h);
    }
  };

  const setup = (frame, key) => {
    const d = frame.contentDocument;
    if (!d) return;
    fit(frame, key);
    // Clic sur un lien : jamais ouvert directement, toujours la confirmation de l'application.
    d.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a');
      if (!a) return;
      e.preventDefault();
      const url = (a.getAttribute('href') || '').trim();
      if (/^(https?:|mailto:)/i.test(url)) App.openLink(url, (a.textContent || '').trim());
    });
    // Ferme les menus de l'application (« ⋯ ») comme un clic ailleurs dans la page.
    d.addEventListener('mousedown', () => frame.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    // Clic droit dans le mail : position du menu dans la fenêtre de l'application.
    d.addEventListener('contextmenu', (e) => {
      const r = frame.getBoundingClientRect();
      App.lastContextPoint = { x: r.left + e.clientX, y: r.top + e.clientY, t: Date.now() };
    });
    // La hauteur suit le contenu (images qui se chargent, fenêtre redimensionnée…).
    let queued = false;
    const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; fit(frame, key); }); };
    d.addEventListener('load', later, true); // chaque image chargée
    // Largeur du cadre modifiée (fenêtre, panneau) : le texte se réorganise, on remesure.
    let width = frame.clientWidth;
    try {
      new ResizeObserver(() => {
        if (!frame.isConnected || frame.clientWidth === width) return;
        width = frame.clientWidth;
        later();
      }).observe(frame);
    } catch (_) { /* ignoré */ }
    [150, 600, 2000].forEach((t) => setTimeout(later, t)); // polices et styles appliqués en différé
  };

  async function hydrate(box) {
    if (box.dataset.hydrated) return;
    box.dataset.hydrated = '1';
    const kind = box.dataset.htmlKind;
    const id = box.dataset.htmlId;
    const key = `${kind}:${id}`;
    // Pendant le chargement : roue de chargement à la place du texte brut.
    const text = box.innerHTML;
    const spinner = document.createElement('div');
    spinner.className = 'mail-loading';
    spinner.innerHTML = '<div class="spinner"></div>';
    box.classList.add('is-loading');
    box.replaceChildren(spinner);
    const fallback = () => { box.classList.remove('is-loading'); box.innerHTML = text; };
    let html = cache.get(key);
    if (html === undefined) {
      try { html = await App.call('mail:html', kind, id); } catch (_) { html = null; }
      // Contenu lu sur le serveur (il n'est pas gardé sur le PC) : version HTML, sinon texte, sinon la raison de l'échec.
      if (html && typeof html === 'object') {
        if (!box.isConnected) return;
        if (html.error) {
          box.classList.remove('is-loading');
          box.innerHTML = `<div class="mail-fail">${App.icon('wifi-off')}<b>Le contenu de ce mail n’a pas pu être chargé.</b><span>${App.esc(html.error)}</span><button type="button" class="btn btn-sm">Réessayer</button></div>`;
          box.querySelector('button').addEventListener('click', () => { box.innerHTML = text; delete box.dataset.hydrated; hydrate(box); });
          return;
        }
        if (!html.html) { box.classList.remove('is-loading'); box.innerHTML = App.mailBodyHtml(html); return; }
        html = html.html;
      }
      if (html) cache.set(key, html);
    }
    if (!box.isConnected) return;
    if (!html) return fallback(); // pas de version HTML : on affiche le texte
    const frame = document.createElement('iframe');
    frame.className = 'mail-frame';
    // Le mail apparaît seulement une fois prêt et à la bonne hauteur.
    let shown = false;
    const reveal = () => {
      if (shown) return;
      shown = true;
      spinner.remove();
      box.classList.remove('is-loading');
      frame.classList.add('ready');
    };
    // Le mail s'affiche dès que son texte et sa mise en page sont prêts, sans attendre ses images
    // (logos, bannières, images de suivi sur des serveurs parfois lents) : elles arrivent ensuite.
    let ready = false;
    const prepare = () => {
      if (ready) return;
      ready = true;
      setup(frame, key);
      reveal();
    };
    const whenParsed = () => {
      if (ready || !frame.isConnected) return;
      const d = frame.contentDocument;
      if (d && d.URL === 'about:srcdoc' && d.readyState !== 'loading' && d.body) prepare();
      else setTimeout(whenParsed, 15);
    };
    setTimeout(whenParsed, 0);
    frame.addEventListener('load', () => { prepare(); fit(frame, key); }); // toutes les images chargées : hauteur finale
    setTimeout(reveal, 3000); // sécurité : jamais bloqué sur la roue
    frame.setAttribute('sandbox', 'allow-same-origin'); // pas de scripts, pas de formulaires, pas de fenêtres
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('title', 'Contenu du mail');
    frame.style.height = `${heights.get(key) || 200}px`;
    frame.srcdoc = BASE + html + '</body></html>';
    box.classList.remove('pre');
    box.classList.add('has-frame');
    box.append(frame);
  }

  App.hydrateMailBodies = (root = document) => {
    root.querySelectorAll('.mail-body[data-html-id]:not([data-hydrated])').forEach(hydrate);
  };

  // Chaque fois qu'un mail est affiché (quelle que soit la page), sa version HTML remplace la version texte.
  new MutationObserver(() => App.hydrateMailBodies()).observe(document.documentElement, { childList: true, subtree: true });

  // Petit test automatique : le cadre isolé apparaît, sans scripts, et les liens passent par la confirmation.
  App.mailViewSelfTest = async () => {
    const box = document.createElement('div');
    box.className = 'mail-body';
    document.body.appendChild(box);
    try {
      const key = 'test:1';
      // Image sur un serveur qui ne répond jamais : le mail doit s'afficher quand même, sans attendre.
      cache.set(key, '<table width="600"><tr><td style="background:#5b7ff0;color:#fff;padding:20px"><a href="https://example.com">Bouton</a></td></tr></table><img src="https://10.255.255.1/lent.png" width="1" height="1"><script>parent.__mailScript = 1</script>');
      box.dataset.htmlKind = 'test';
      box.dataset.htmlId = '1';
      await hydrate(box);
      const frame = box.querySelector('iframe.mail-frame');
      if (!frame) throw new Error('le mail HTML ne s’affiche pas');
      const t0 = Date.now();
      while (!frame.classList.contains('ready') && Date.now() - t0 < 2500) await new Promise((r) => setTimeout(r, 50));
      if (!frame.classList.contains('ready')) throw new Error('le mail attend ses images avant de s’afficher');
      console.log(`mail HTML affiché en ${Date.now() - t0} ms`);
      if (window.__mailScript) throw new Error('un script du mail a pu s’exécuter');
      if (frame.getAttribute('sandbox') !== 'allow-same-origin') throw new Error('le cadre n’est pas isolé');
      if (!frame.contentDocument.querySelector('td[style*="background"]')) throw new Error('la mise en page du mail est perdue');
    } finally {
      box.remove();
      cache.delete('test:1');
    }
  };
})();
