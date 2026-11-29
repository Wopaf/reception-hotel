/* Infobulles maison : remplacent les infobulles grises de Windows pour tout élément ayant un attribut « title ».
   Au survol, le texte du « title » est déplacé dans « data-tip » (pour que Windows n'affiche plus la sienne)
   et une bulle au style de l'application apparaît au-dessus de l'élément (ou en dessous s'il n'y a pas la place). */
(function () {
  const DELAY = 900; // délai avant apparition (ms)
  const GAP = 8; // distance entre l'élément et la bulle (px)
  let tip = null;
  let current = null;
  let timer = null;

  const bubble = () => {
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'tip';
      tip.setAttribute('role', 'tooltip');
      document.body.appendChild(tip);
    }
    return tip;
  };

  // Récupère l'élément à infobulle sous la souris et convertit son « title ».
  const target = (node) => {
    const el = node && node.closest ? node.closest('[title], [data-tip]') : null;
    if (!el || el === document.documentElement || el.tagName === 'IFRAME') return null;
    const t = el.getAttribute('title');
    if (t !== null) {
      el.removeAttribute('title');
      if (t.trim()) {
        el.dataset.tip = t;
        if (!el.hasAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', t);
      } else delete el.dataset.tip;
    }
    return el.dataset.tip ? el : null;
  };

  const place = (el) => {
    const t = bubble();
    t.textContent = el.dataset.tip;
    t.classList.remove('show', 'below');
    t.style.left = '0px';
    t.style.top = '0px';
    const r = el.getBoundingClientRect();
    const w = t.offsetWidth;
    const h = t.offsetHeight;
    let below = r.top - h - GAP < 4;
    let top = below ? r.bottom + GAP : r.top - h - GAP;
    if (below && top + h > innerHeight - 4) { below = false; top = Math.max(4, r.top - h - GAP); }
    const left = Math.min(Math.max(4, r.left + r.width / 2 - w / 2), innerWidth - w - 4);
    // Position de la petite flèche, toujours pointée vers le centre de l'élément.
    t.style.setProperty('--arrow-x', `${Math.min(Math.max(10, r.left + r.width / 2 - left), w - 10)}px`);
    t.style.left = `${left}px`;
    t.style.top = `${top}px`;
    t.classList.toggle('below', below);
    t.classList.add('show');
  };

  const hide = () => {
    clearTimeout(timer);
    current = null;
    if (tip) tip.classList.remove('show');
  };

  const showFor = (el, delay) => {
    if (el === current) return;
    hide();
    current = el;
    timer = setTimeout(() => { if (current === el && el.isConnected) place(el); }, delay);
  };

  document.addEventListener('mouseover', (e) => {
    const el = target(e.target);
    if (el) showFor(el, tip && tip.classList.contains('show') ? 80 : DELAY);
    else if (current && !current.contains(e.target)) hide();
  });
  document.addEventListener('mouseout', (e) => {
    if (current && !current.contains(e.relatedTarget)) hide();
  });
  // Au clavier (touche Tab), la bulle apparaît aussi.
  document.addEventListener('focusin', (e) => {
    const el = target(e.target);
    if (el && el === e.target && el.matches(':focus-visible')) showFor(el, DELAY);
  });
  document.addEventListener('focusout', (e) => { if (e.target === current) hide(); });
  document.addEventListener('mousedown', hide, true);
  document.addEventListener('keydown', hide, true);
  document.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
  window.addEventListener('resize', hide);
  // Si l'élément survolé disparaît (page rechargée, fenêtre fermée), on retire la bulle.
  setInterval(() => { if (current && !current.isConnected) hide(); }, 500);
})();
