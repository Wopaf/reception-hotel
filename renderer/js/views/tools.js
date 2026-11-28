/* Petits outils : taxe de séjour, calcul de séjour, devises, horloges du monde, épellation. */
(function () {
  const { esc } = App;
  let clockTimer = null;
  let rates = null;

  const NATO = { A: 'Alfa', B: 'Bravo', C: 'Charlie', D: 'Delta', E: 'Echo', F: 'Foxtrot', G: 'Golf', H: 'Hotel', I: 'India', J: 'Juliett', K: 'Kilo', L: 'Lima', M: 'Mike', N: 'November', O: 'Oscar', P: 'Papa', Q: 'Quebec', R: 'Romeo', S: 'Sierra', T: 'Tango', U: 'Uniform', V: 'Victor', W: 'Whiskey', X: 'X-ray', Y: 'Yankee', Z: 'Zulu' };
  const FR = { A: 'Anatole', B: 'Berthe', C: 'Célestin', D: 'Désiré', E: 'Eugène', F: 'François', G: 'Gaston', H: 'Henri', I: 'Irma', J: 'Joseph', K: 'Kléber', L: 'Louis', M: 'Marcel', N: 'Nicolas', O: 'Oscar', P: 'Pierre', Q: 'Quintal', R: 'Raoul', S: 'Suzanne', T: 'Thérèse', U: 'Ursule', V: 'Victor', W: 'William', X: 'Xavier', Y: 'Yvonne', Z: 'Zoé' };
  const ZONES = ['Europe/Paris', 'Europe/London', 'Europe/Madrid', 'Europe/Berlin', 'Europe/Moscow', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'America/Montreal', 'America/Sao_Paulo', 'America/Mexico_City', 'Africa/Casablanca', 'Africa/Dakar', 'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Bangkok', 'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Tokyo', 'Asia/Seoul', 'Australia/Sydney', 'Pacific/Auckland', 'Indian/Reunion', 'America/Martinique', 'Pacific/Tahiti'];
  const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'JPY', 'CNY', 'AUD', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'BRL', 'MXN', 'INR', 'KRW', 'TRY', 'ZAR', 'HKD', 'SGD', 'NZD', 'THB', 'ILS'];
  const zoneName = (z) => z.split('/').pop().replace(/_/g, ' ');

  const num = (el, sel) => Number(el.querySelector(sel).value) || 0;

  App.register('tools', {
    title: 'Outils', icon: 'calculator',
    leave() { clearInterval(clockTimer); },
    async render(el) {
      const s = App.settings;
      const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
      el.innerHTML = `
        <div class="card">
          <div class="card-head"><h2>${App.icon('clock')} Horloges du monde</h2><div class="row"><select data-zone>${ZONES.filter((z) => !s.clocks.includes(z)).map((z) => `<option value="${z}">${zoneName(z)}</option>`).join('')}</select><button class="btn btn-sm" data-add-zone>Ajouter</button></div></div>
          <div class="grid grid-4" data-clocks></div>
        </div>
        <div class="grid grid-2" style="margin-top:16px">
          <div class="card">
            <h2 style="margin-bottom:12px">${App.icon('landmark')} Taxe de séjour</h2>
            <div class="form">
              <label class="field"><span>Tarif par personne et par nuit (€)</span><input type="number" step="0.01" data-tx-rate value="${s.cityTaxRate}"></label>
              <label class="field"><span>Taxe additionnelle (%)</span><input type="number" step="1" data-tx-add value="${s.cityTaxAddPercent}"></label>
              <label class="field"><span>Adultes (les mineurs sont exonérés)</span><input type="number" min="0" data-tx-adults value="2"></label>
              <label class="field"><span>Nuits</span><input type="number" min="0" data-tx-nights value="1"></label>
            </div>
            <div class="list-line" style="margin-top:12px"><span class="grow">Total taxe de séjour</span><span class="big-total" data-tx-total></span></div>
            <div class="small muted" data-tx-detail></div>
            <button class="btn btn-sm" data-tx-save style="margin-top:8px">Mémoriser ce tarif</button>
          </div>
          <div class="card">
            <h2 style="margin-bottom:12px">${App.icon('bed-double')} Séjour et prix</h2>
            <div class="form">
              <label class="field"><span>Arrivée</span><input type="date" data-st-in value="${App.today()}"></label>
              <label class="field"><span>Départ</span><input type="date" data-st-out value="${App.dateValue(tomorrow)}"></label>
              <label class="field"><span>Prix par nuit (€)</span><input type="number" step="0.01" data-st-price placeholder="0"></label>
              <label class="field"><span>Remise (%)</span><input type="number" step="1" data-st-disc value="0"></label>
            </div>
            <div class="list-line" style="margin-top:12px"><span class="grow" data-st-nights></span><span class="big-total" data-st-total></span></div>
            <div class="small muted" data-st-detail></div>
          </div>
          <div class="card">
            <h2 style="margin-bottom:12px">${App.icon('coins')} Convertisseur de devises</h2>
            <div class="row" style="flex-wrap:wrap">
              <input type="number" step="0.01" data-cv-amount value="100" style="width:120px">
              <select data-cv-from>${CURRENCIES.map((c) => `<option ${c === 'EUR' ? 'selected' : ''}>${c}</option>`).join('')}</select>
              <span class="muted">${App.icon('arrow-right')}</span>
              <select data-cv-to>${CURRENCIES.map((c) => `<option ${c === 'USD' ? 'selected' : ''}>${c}</option>`).join('')}</select>
              <button class="btn btn-sm" data-cv-swap title="Inverser">${App.icon('arrow-left-right')}</button>
            </div>
            <div class="big-total" style="margin-top:12px" data-cv-result>—</div>
            <div class="small muted" data-cv-info>Taux de la Banque centrale européenne (mis à jour chaque jour ouvré).</div>
          </div>
          <div class="card">
            <h2 style="margin-bottom:12px">${App.icon('spell-check')} Épeler un nom au téléphone</h2>
            <input type="text" data-sp placeholder="Tapez un nom, ex. : Dupont" style="width:100%">
            <div class="grid grid-2" style="margin-top:12px;gap:8px">
              <div><div class="small muted">International</div><div data-sp-nato class="pre"></div></div>
              <div><div class="small muted">Français</div><div data-sp-fr class="pre"></div></div>
            </div>
          </div>
        </div>`;

      // Horloges
      const drawClocks = () => {
        const box = el.querySelector('[data-clocks]');
        const now = new Date();
        box.innerHTML = App.settings.clocks.map((z) => {
          let t = '', d = '';
          try {
            t = now.toLocaleTimeString('fr-FR', { timeZone: z, hour: '2-digit', minute: '2-digit' });
            d = now.toLocaleDateString('fr-FR', { timeZone: z, weekday: 'long', day: 'numeric', month: 'short' });
          } catch (_) { t = '?'; }
          return `<div class="card world-clock"><div class="muted">${esc(zoneName(z))} <button class="icon-btn small" data-rm-zone="${z}" title="Retirer">${App.icon('x')}</button></div><div class="t">${t}</div><div class="small muted">${d}</div></div>`;
        }).join('');
      };
      drawClocks();
      clearInterval(clockTimer);
      clockTimer = setInterval(drawClocks, 10000);
      el.querySelector('[data-add-zone]').addEventListener('click', async () => {
        await App.saveSettings({ clocks: [...App.settings.clocks, el.querySelector('[data-zone]').value] });
        App.refresh();
      });
      el.querySelector('[data-clocks]').addEventListener('click', async (e) => {
        const z = e.target.closest('[data-rm-zone]')?.dataset.rmZone;
        if (!z) return;
        await App.saveSettings({ clocks: App.settings.clocks.filter((x) => x !== z) });
        App.refresh();
      });

      // Taxe de séjour
      const tax = () => {
        const rate = num(el, '[data-tx-rate]'), add = num(el, '[data-tx-add]');
        const adults = num(el, '[data-tx-adults]'), nights = num(el, '[data-tx-nights]');
        const perNight = Math.round(rate * (1 + add / 100) * 100) / 100;
        el.querySelector('[data-tx-total]').textContent = App.money(perNight * adults * nights);
        el.querySelector('[data-tx-detail]').textContent = `${App.money(perNight)} × ${adults} adulte(s) × ${nights} nuit(s)`;
      };
      ['rate', 'add', 'adults', 'nights'].forEach((k) => el.querySelector(`[data-tx-${k}]`).addEventListener('input', tax));
      tax();
      el.querySelector('[data-tx-save]').addEventListener('click', async () => {
        await App.saveSettings({ cityTaxRate: num(el, '[data-tx-rate]'), cityTaxAddPercent: num(el, '[data-tx-add]') });
        App.toast('Tarif mémorisé', 'ok');
      });

      // Séjour
      const stay = () => {
        const a = new Date(el.querySelector('[data-st-in]').value + 'T12:00');
        const b = new Date(el.querySelector('[data-st-out]').value + 'T12:00');
        const nights = Math.round((b - a) / 86400000);
        const price = num(el, '[data-st-price]'), disc = num(el, '[data-st-disc]');
        const opt = { weekday: 'long', day: 'numeric', month: 'long' };
        if (isNaN(nights) || nights <= 0) {
          el.querySelector('[data-st-nights]').textContent = 'Dates incorrectes';
          el.querySelector('[data-st-total]').textContent = '';
          el.querySelector('[data-st-detail]').textContent = '';
          return;
        }
        const totalPrice = Math.round(price * nights * (1 - disc / 100) * 100) / 100;
        el.querySelector('[data-st-nights]').innerHTML = `<b>${nights} nuit${nights > 1 ? 's' : ''}</b>`;
        el.querySelector('[data-st-total]').textContent = price ? App.money(totalPrice) : '';
        el.querySelector('[data-st-detail]').textContent = `Du ${a.toLocaleDateString('fr-FR', opt)} au ${b.toLocaleDateString('fr-FR', opt)}${price && disc ? ` · remise de ${App.money(price * nights - totalPrice)}` : ''}`;
      };
      ['in', 'out', 'price', 'disc'].forEach((k) => el.querySelector(`[data-st-${k}]`).addEventListener('input', stay));
      stay();

      // Devises
      const convert = async () => {
        const out = el.querySelector('[data-cv-result]');
        try {
          if (!rates) {
            out.textContent = '…';
            rates = await App.call('rates:get');
            rates.rates = { ...rates.rates, [rates.base || 'EUR']: 1 };
          }
          const from = el.querySelector('[data-cv-from]').value, to = el.querySelector('[data-cv-to]').value;
          const amount = num(el, '[data-cv-amount]');
          const value = (amount / rates.rates[from]) * rates.rates[to];
          out.textContent = isFinite(value) ? `${value.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ${to}` : 'Devise indisponible';
          el.querySelector('[data-cv-info]').textContent = `Taux BCE du ${App.fmtDate(rates.date)} · 1 ${from} = ${(rates.rates[to] / rates.rates[from]).toLocaleString('fr-FR', { maximumFractionDigits: 4 })} ${to}`;
        } catch (err) {
          out.textContent = '—';
          el.querySelector('[data-cv-info]').textContent = err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
        }
      };
      el.querySelector('[data-cv-amount]').addEventListener('input', App.debounce(convert, 250));
      el.querySelector('[data-cv-from]').addEventListener('change', convert);
      el.querySelector('[data-cv-to]').addEventListener('change', convert);
      el.querySelector('[data-cv-swap]').addEventListener('click', () => {
        const f = el.querySelector('[data-cv-from]'), t = el.querySelector('[data-cv-to]');
        [f.value, t.value] = [t.value, f.value];
        convert();
      });
      if (!App.selftesting) convert();

      // Épeler
      el.querySelector('[data-sp]').addEventListener('input', (e) => {
        const letters = App.norm(e.target.value).toUpperCase().split('');
        const spell = (map) => letters.map((ch) => (map[ch] ? `${ch} comme ${map[ch]}` : ch === ' ' ? '(espace)' : ch === '-' ? '(tiret)' : ch)).join('\n');
        el.querySelector('[data-sp-nato]').textContent = spell(NATO);
        el.querySelector('[data-sp-fr]').textContent = spell(FR);
      });
    },
  });
})();
