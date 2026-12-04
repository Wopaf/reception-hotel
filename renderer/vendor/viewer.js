// Affichage d'une pièce jointe dans un cadre isolé (voir src/preview.js) : aucun accès à l'application ni à internet.
// Les boutons sont dans l'application (renderer/js/viewer.js) ; ils parlent à ce cadre par messages.
const [, id, kind] = location.hash.slice(1).match(/^([a-f0-9]+)\/(\w+)$/) || [];
const scroll = document.getElementById('scroll');
const doc = document.getElementById('doc');
const send = (m) => parent.postMessage({ apercu: id, ...m }, '*');
const LIB = 'apercu://lecteur/pdfjs/';

let scale = 1; // 1 = taille réelle
let fit = true; // ajusté à la fenêtre
let rotation = 0;
let layout = () => {};
let fitScale = () => 1;
let currentPage = () => 1;
let pages = 1;

const report = () => send({ type: 'state', scale, fit, page: currentPage(), pages });
function apply(next, keepFit = false) {
  const x = (scroll.scrollLeft + scroll.clientWidth / 2) / (scroll.scrollWidth || 1);
  const y = scroll.scrollTop / (scroll.scrollHeight || 1);
  fit = keepFit;
  scale = Math.min(6, Math.max(0.1, next));
  layout();
  scroll.scrollTop = y * scroll.scrollHeight;
  scroll.scrollLeft = x * scroll.scrollWidth - scroll.clientWidth / 2;
  report();
}
const command = (c) => {
  if (c === 'in') apply(scale * 1.2);
  else if (c === 'out') apply(scale / 1.2);
  else if (c === 'fit') apply(fitScale(), true);
  else if (c === 'rotate') { rotation = (rotation + 90) % 360; apply(fit ? fitScale() : scale, fit); }
};

addEventListener('message', (e) => { if (e.source === parent) command(e.data?.cmd); });
addEventListener('contextmenu', (e) => e.preventDefault()); // pas de « Enregistrer l'image »
addEventListener('dragstart', (e) => e.preventDefault());
addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); command(e.deltaY < 0 ? 'in' : 'out'); } }, { passive: false });
addEventListener('keydown', (e) => {
  if (['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); send({ type: 'key', key: e.key }); } else if (e.ctrlKey && ['+', '=', '-', '0'].includes(e.key)) {
    e.preventDefault();
    command(e.key === '0' ? 'fit' : e.key === '-' ? 'out' : 'in');
  }
});
let queued = false;
scroll.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; report(); }); } });
let width = innerWidth;
addEventListener('resize', () => { if (fit && Math.abs(innerWidth - width) > 1) { width = innerWidth; apply(fitScale(), true); } });

async function showImage(blob) {
  const img = new Image();
  img.draggable = false;
  img.src = URL.createObjectURL(blob);
  await img.decode();
  const box = document.createElement('div');
  box.className = 'page image';
  box.append(img);
  doc.append(box);
  const size = () => (rotation % 180 ? [img.naturalHeight, img.naturalWidth] : [img.naturalWidth, img.naturalHeight]);
  fitScale = () => { const [w, h] = size(); return Math.min(1, (innerWidth - 36) / w, (innerHeight - 36) / h); };
  layout = () => {
    const [w, h] = size().map((n) => Math.round(n * scale));
    Object.assign(box.style, { width: `${w}px`, height: `${h}px` });
    const iw = img.naturalWidth * scale, ih = img.naturalHeight * scale;
    Object.assign(img.style, { width: `${iw}px`, height: `${ih}px`, left: `${(w - iw) / 2}px`, top: `${(h - ih) / 2}px`, transform: `rotate(${rotation}deg)` });
  };
}

async function showText(blob) {
  const pre = document.createElement('pre');
  pre.textContent = (await blob.text()).slice(0, 2000000);
  doc.append(pre);
  layout = () => { pre.style.fontSize = `${14 * scale}px`; };
}

async function showPdf(blob) {
  const pdfjs = await import(`${LIB}build/pdf.min.mjs`);
  globalThis.pdfjsWorker = await import(`${LIB}build/pdf.worker.min.mjs`); // calcul dans ce cadre : pas de processus à part
  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, enableXfa: false, useWorkerFetch: false,
    cMapUrl: `${LIB}cmaps/`, cMapPacked: true, standardFontDataUrl: `${LIB}standard_fonts/`, wasmUrl: `${LIB}wasm/`, iccUrl: `${LIB}iccs/`,
  }).promise;
  pages = pdf.numPages;
  const first = await pdf.getPage(1);
  const list = [];
  const CSS = 96 / 72; // points PDF → pixels
  const boxes = new Map();
  const draw = async (p) => {
    const run = (p.run = (p.run || 0) + 1);
    p.task?.cancel();
    p.page ||= p.n === 1 ? first : await pdf.getPage(p.n);
    if (run !== p.run || !p.near) return;
    const turn = (p.page.rotate + rotation) % 360;
    const base = p.page.getViewport({ scale: 1, rotation: turn });
    if (p.w !== base.width || p.h !== base.height) { p.w = base.width; p.h = base.height; place(p); }
    // Netteté de l'écran, sans dépasser une image de 16 millions de points.
    const want = scale * CSS * devicePixelRatio;
    const s = Math.min(want, Math.sqrt(16e6 / (base.width * base.height)));
    const canvas = document.createElement('canvas');
    const viewport = p.page.getViewport({ scale: s, rotation: turn });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    p.task = p.page.render({ canvas, viewport });
    try { await p.task.promise; } catch (_) { return; } // annulé (zoom, défilement) ou page abîmée
    if (run === p.run && p.near) p.el.replaceChildren(canvas);
  };
  const place = (p) => Object.assign(p.el.style, { width: `${Math.round(p.w * scale * CSS)}px`, height: `${Math.round(p.h * scale * CSS)}px` });
  // Seules les pages visibles (et leurs voisines) sont dessinées.
  const eye = new IntersectionObserver((list2) => {
    for (const e of list2) {
      const p = boxes.get(e.target);
      p.near = e.isIntersecting;
      if (p.near) draw(p); else { p.run = (p.run || 0) + 1; p.task?.cancel(); p.el.replaceChildren(); }
    }
  }, { root: scroll, rootMargin: '600px' });
  const v = first.getViewport({ scale: 1 });
  for (let n = 1; n <= pages; n++) {
    const el = document.createElement('div');
    el.className = 'page';
    const p = { n, el, w: v.width, h: v.height };
    boxes.set(el, p);
    list.push(p);
    doc.append(el);
  }
  fitScale = () => Math.min(1.2, (scroll.clientWidth - 36) / ((rotation % 180 ? v.height : v.width) * CSS));
  let last = 0;
  layout = () => {
    if (last !== rotation) { for (const p of list) if ((rotation - last) % 180) [p.w, p.h] = [p.h, p.w]; last = rotation; }
    for (const p of list) { place(p); if (p.near) draw(p); }
  };
  currentPage = () => {
    const mid = scroll.scrollTop + scroll.clientHeight / 2;
    return (list.find((p) => p.el.offsetTop + p.el.offsetHeight + 14 >= mid) || list[list.length - 1]).n;
  };
  scale = fitScale();
  layout();
  list.forEach((p) => eye.observe(p.el));
}

(async () => {
  const res = await fetch(`apercu://${id}/fichier`);
  if (!res.ok) throw new Error('absent');
  const blob = await res.blob();
  await { pdf: showPdf, image: showImage, text: showText }[kind](blob);
  apply(fitScale(), true);
  scroll.focus();
  send({ type: 'ready' });
})().catch((e) => {
  console.error(e?.message || e);
  send({ type: 'error', text: e?.name === 'PasswordException' ? 'Ce PDF est protégé par un mot de passe.' : 'Ce fichier ne peut pas être affiché : il est peut-être abîmé.' });
});
