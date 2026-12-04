/* Éditeur des catégories de mails et de leurs mots-clés. */
(function () {
  const { esc } = App;
  let dirty = false;

  async function save(list) {
    App.categories = list;
    await App.db.replace('categories', list);
    dirty = true;
    App.$('#reclass-hint')?.removeAttribute('hidden');
  }

  // Le contenu des mails n'est pas gardé sur le PC : ils sont relus sur le serveur avec les nouveaux mots-clés.
  async function reread() {
    const btn = App.$('#view [data-reclass]');
    if (btn) { btn.disabled = true; btn.lastChild.textContent = ' Relecture en cours…'; }
    try {
      const n = await App.call('mail:reclassify');
      dirty = false;
      App.toast(n ? `${n} mail${n > 1 ? 's' : ''} reclassé${n > 1 ? 's' : ''}` : 'Mails relus : aucun changement de catégorie', 'ok');
    } catch (err) { App.toast(err.message, 'error'); }
    App.refreshIf('categories', 'mails');
  }

  // Mot-clé « fort » (étoile) : 3 points au lieu de 1. Cliquer l'étoile change le poids.
  const isStrong = (cat, k) => (cat.strong || []).some((s) => App.norm(s) === App.norm(k));
  function chips(cat, key) {
    return (cat[key] || []).map((k, i) => {
      const strong = key === 'keywords' && isStrong(cat, k);
      const star = key === 'keywords'
        ? `<button class="chip-star" data-star="${i}" title="${strong ? 'Mot fort : 3 points. Cliquer pour en faire un mot normal (1 point).' : 'Mot normal : 1 point. Cliquer pour en faire un mot fort (3 points).'}">${App.icon('star')}</button>` : '';
      return `<span class="chip ${key === 'exclude' ? 'ex' : ''} ${strong ? 'strong' : ''}">${star}${esc(k)}<button title="Retirer" data-rm="${key}" data-i="${i}">${App.icon('x')}</button></span>`;
    }).join('');
  }

  function cardHtml(c, i, total) {
    const f = c.fields || {};
    return `
      <div class="card cat-card" data-id="${c.id}">
        <div class="card-head">
          <div class="row">
            <input type="color" value="${c.color}" data-color title="Couleur">
            <input type="text" value="${esc(c.name)}" data-name style="font-weight:600;width:240px">
            <span class="pill" title="En cas d'égalité de points, la catégorie la plus haute l'emporte">ordre ${i + 1}</span>
          </div>
          <div class="row">
            <button class="icon-btn" data-move="-1" ${i === 0 ? 'disabled' : ''} title="Monter (plus prioritaire)">${App.icon('chevron-up')}</button>
            <button class="icon-btn" data-move="1" ${i === total - 1 ? 'disabled' : ''} title="Descendre">${App.icon('chevron-down')}</button>
            <button class="btn btn-sm btn-danger" data-del>Supprimer</button>
          </div>
        </div>
        <div class="stack">
          <div>
            <div class="small muted" style="margin-bottom:6px">Mots-clés : chaque mot trouvé donne des points à cette catégorie. ${App.icon('star')} mot fort = 3 points, mot normal = 1 point.</div>
            <div class="chips">${chips(c, 'keywords')}<input type="text" class="chip-input" data-add="keywords" placeholder="+ ajouter (Entrée)"></div>
          </div>
          <div>
            <div class="small muted" style="margin-bottom:6px">Mots d'exclusion : si l'un d'eux est trouvé, cette catégorie est ignorée</div>
            <div class="chips">${chips(c, 'exclude')}<input type="text" class="chip-input" data-add="exclude" placeholder="+ ajouter (Entrée)"></div>
          </div>
          <div class="row small" style="gap:16px;flex-wrap:wrap">
            <span class="muted">Chercher dans :</span>
            <label class="row"><input type="checkbox" data-field="subject" ${f.subject ? 'checked' : ''}> l'objet</label>
            <label class="row"><input type="checkbox" data-field="from" ${f.from ? 'checked' : ''}> l'expéditeur</label>
            <label class="row"><input type="checkbox" data-field="body" ${f.body ? 'checked' : ''}> le contenu</label>
            <span class="spacer" style="flex:1"></span>
            <label class="row"><input type="checkbox" data-notify ${c.notify ? 'checked' : ''}> ${App.icon('bell')} notification à l'arrivée</label>
            <label class="row"><input type="checkbox" data-enabled ${c.enabled !== false ? 'checked' : ''}> active</label>
          </div>
        </div>
      </div>`;
  }

  App.register('categories', {
    title: 'Catégories et mots-clés', icon: 'tags', parent: 'mails',
    async render(el) {
      App.categories = await App.db.list('categories');
      dirty = await App.call('mail:reclassPending');
      const list = App.categories;
      el.innerHTML = `
        <button class="btn btn-ghost back-link" data-back>${App.icon('arrow-left')} Retour aux mails</button>
        <div class="card">
          <div class="card-head"><h2>Comment ça marche ?</h2></div>
          <p class="muted small" style="margin:0 0 6px">
            Chaque catégorie <b>marque des points</b> avec ses mots-clés trouvés dans le mail ; <b>la mieux notée l'emporte</b>.
            Un mot fort (${App.icon('star')}) vaut 3 points, un mot normal 1 point. Un mot dans l'objet compte 3 fois plus, dans l'expéditeur 2 fois plus,
            dans les premières lignes un peu plus que dans le reste. Plusieurs mots différents trouvés donnent un bonus.
            Il faut au moins 1,5 point pour classer un mail. À égalité, la catégorie la plus haute l'emporte.
            Majuscules et accents sont ignorés (« Réservation » = « reservation ») ; seul le début du message (4 000 caractères) est analysé.
          </p>
          <div class="grid grid-3" style="margin-top:12px">
            <input type="text" placeholder="Objet d'un mail de test" data-t="subject">
            <input type="text" placeholder="Expéditeur (ex. noreply@booking.com)" data-t="from">
            <div class="row"><input type="text" placeholder="Extrait du contenu" data-t="text" style="flex:1"><button class="btn" data-test>Tester</button></div>
          </div>
          <div data-test-result class="small" style="margin-top:8px"></div>
        </div>
        <div class="toolbar" style="margin-top:16px">
          <button class="btn btn-primary" data-new>+ Nouvelle catégorie</button>
          <span class="spacer"></span>
          <span id="reclass-hint" class="small muted" ${dirty ? '' : 'hidden'}>Modifications enregistrées : relisez les mails pour les appliquer.</span>
          <button class="btn" data-reclass title="Relire les mails déjà reçus et leur appliquer les mots-clés (sauf ceux classés à la main)">${App.icon('refresh-ccw')} Relire les mails</button>
        </div>
        <div data-cards>${list.map((c, i) => cardHtml(c, i, list.length)).join('')}</div>`;
      bind(el);
    },
    // En quittant la page après une modification : proposition de relire les mails.
    leave() {
      if (App.selftesting) return;
      App.call('mail:reclassPending').then(async (pending) => {
        if (!pending || !App.cloudWritable) return;
        const ok = await App.modal({
          title: 'Relire les mails ?', submitLabel: 'Relire les mails', cancelLabel: 'Plus tard', onSubmit: () => true,
          html: '<p>Les mots-clés ou les catégories ont changé. Voulez-vous reclasser les mails déjà reçus ? Ceux classés à la main ne changent pas.</p><p class="small muted">Plus tard : la relecture se fera au prochain démarrage de l’application. Les autres PC relisent leurs mails tout seuls.</p>',
        });
        if (ok === true) reread();
      });
    },
    async selftest(el) {
      el.querySelector('[data-t="subject"]').value = 'Annulation de votre réservation';
      el.querySelector('[data-test]').click();
      await new Promise((r) => setTimeout(r, 100));
      const res = el.querySelector('[data-test-result]').textContent;
      if (!/Annulation/.test(res)) throw new Error('classement inattendu : ' + res);
      // Classement par points : « réservation » (mot banal) ne l'emporte plus sur « séminaire » + « groupe ».
      el.querySelector('[data-t="subject"]').value = 'Demande';
      el.querySelector('[data-t="text"]').value = 'Bonjour je souhaite prendre une reservation pour un séminaire d’entreprise, nous avons un groupe de 8 personnes';
      el.querySelector('[data-test]').click();
      await new Promise((r) => setTimeout(r, 150));
      const res2 = el.querySelector('[data-test-result]');
      if (!/Classé dans Groupes/.test(res2.textContent)) throw new Error('l’exemple du séminaire est mal classé : ' + res2.textContent);
      if (!res2.querySelector('.rank-row.win') || !/séminaire/.test(res2.textContent)) throw new Error('le détail des points ne s’affiche pas');
      console.log('SHOT categories-ranking');
      await new Promise((r) => setTimeout(r, 300));
      // Étoile : un mot devient fort puis redevient normal.
      const card = el.querySelector('.cat-card');
      const id = card.dataset.id;
      const word = App.categories.find((c) => c.id === id).keywords.find((k) => !(App.categories.find((c) => c.id === id).strong || []).some((x) => App.norm(x) === App.norm(k)));
      const idx = App.categories.find((c) => c.id === id).keywords.indexOf(word);
      el.querySelector(`.cat-card[data-id="${id}"] [data-star="${idx}"]`).click();
      await new Promise((r) => setTimeout(r, 300));
      let cat = (await App.db.list('categories')).find((c) => c.id === id);
      if (!(cat.strong || []).includes(word)) throw new Error('l’étoile ne rend pas le mot fort');
      App.$(`#view .cat-card[data-id="${id}"] [data-star="${idx}"]`).click();
      await new Promise((r) => setTimeout(r, 300));
      cat = (await App.db.list('categories')).find((c) => c.id === id);
      if ((cat.strong || []).includes(word)) throw new Error('l’étoile ne remet pas le mot en normal');
    },
  });

  function bind(el) {
    el.querySelector('[data-back]').addEventListener('click', () => App.go('mails'));
    const find = (target) => {
      const card = target.closest('.cat-card');
      return card ? App.categories.find((c) => c.id === card.dataset.id) : null;
    };

    el.querySelector('[data-test]').addEventListener('click', async () => {
      const sample = { subject: el.querySelector('[data-t=subject]').value, from: el.querySelector('[data-t=from]').value, text: el.querySelector('[data-t=text]').value };
      const r = await App.call('classify:test', sample);
      el.querySelector('[data-test-result]').innerHTML = (r.category
        ? `${App.icon('arrow-right')} Classé dans <b>${esc(r.category)}</b>`
        : `${App.icon('arrow-right')} ${r.list.length ? `Pas assez de points (il en faut ${r.min}) :` : 'Aucune catégorie ne correspond :'} le mail sera « Non classé ».`)
        + App.rankingHtml(r);
    });

    el.querySelector('[data-reclass]').addEventListener('click', reread);

    el.querySelector('[data-new]').addEventListener('click', async () => {
      const colors = ['#1f6feb', '#2f8f5b', '#d64545', '#e08a1e', '#7a5cff', '#14a3a3', '#a83279'];
      const list = [...App.categories, {
        id: crypto.randomUUID(), name: 'Nouvelle catégorie', color: colors[App.categories.length % colors.length],
        keywords: [], exclude: [], fields: { subject: true, from: false, body: true }, notify: false, enabled: true,
      }];
      await save(list);
      await App.refresh();
      const last = App.$$('.cat-card [data-name]').pop();
      last?.focus(); last?.select();
    });

    const cards = el.querySelector('[data-cards]');

    cards.addEventListener('keydown', async (e) => {
      const key = e.target.dataset.add;
      if (!key || e.key !== 'Enter') return;
      e.preventDefault();
      const cat = find(e.target);
      const words = e.target.value.split(/[,;]/).map((w) => w.trim()).filter(Boolean);
      if (!words.length) return;
      const existing = new Set((cat[key] || []).map(App.norm));
      cat[key] = [...(cat[key] || []), ...words.filter((w) => !existing.has(App.norm(w)))];
      await save(App.categories);
      await App.refresh();
      cards.querySelector(`.cat-card[data-id="${cat.id}"] [data-add="${key}"]`)?.focus();
    });

    cards.addEventListener('click', async (e) => {
      const cat = find(e.target);
      if (!cat) return;
      const star = e.target.closest('[data-star]');
      if (star) {
        const k = cat.keywords[Number(star.dataset.star)];
        cat.strong = isStrong(cat, k) ? (cat.strong || []).filter((s) => App.norm(s) !== App.norm(k)) : [...(cat.strong || []), k];
        await save(App.categories);
        return App.refresh();
      }
      const rm = e.target.closest('[data-rm]');
      if (rm) {
        const gone = cat[rm.dataset.rm][Number(rm.dataset.i)];
        if (rm.dataset.rm === 'keywords') cat.strong = (cat.strong || []).filter((s) => App.norm(s) !== App.norm(gone));
        cat[rm.dataset.rm].splice(Number(rm.dataset.i), 1);
        await save(App.categories);
        return App.refresh();
      }
      const mv = e.target.closest('[data-move]');
      if (mv) {
        const list = App.categories;
        const i = list.indexOf(cat);
        const j = i + Number(mv.dataset.move);
        if (j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]];
        await save(list);
        return App.refresh();
      }
      if (e.target.closest('[data-del]')) {
        if (!(await App.confirm(`Supprimer la catégorie « ${cat.name} » ? Les mails concernés deviendront « Non classés ».`))) return;
        await save(App.categories.filter((c) => c !== cat));
        return App.refresh();
      }
    });

    cards.addEventListener('change', async (e) => {
      const cat = find(e.target);
      if (!cat) return;
      const t = e.target;
      if (t.dataset.add !== undefined) return;
      if ('name' in t.dataset) cat.name = t.value.trim() || cat.name;
      else if ('color' in t.dataset) cat.color = t.value;
      else if (t.dataset.field) cat.fields = { ...cat.fields, [t.dataset.field]: t.checked };
      else if ('notify' in t.dataset) cat.notify = t.checked;
      else if ('enabled' in t.dataset) cat.enabled = t.checked;
      else return;
      await save(App.categories);
    });
  }
})();
