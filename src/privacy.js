// Données d'un client (RGPD) : retrouver tout ce qui parle d'une personne, l'exporter ou l'effacer.
// Rien n'est choisi d'avance : deux clients peuvent avoir le même nom, quelqu'un vérifie chaque élément.
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const tokens = (s) => norm(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (v) => { const d = new Date(v || ''); return isNaN(d) ? '' : d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }); };

// Noms de l'équipe et champs techniques : ce n'est pas le client.
const SKIP = new Set(['id', 'author', 'by', 'who', 'doneBy', 'foundBy', 'reportedBy', 'addedBy', 'readBy', 'assignee', 'createdAt', 'updatedAt', 'ref', 'mailId', 'icon']);
const strings = (x) => (typeof x === 'string' ? [x] : Array.isArray(x) ? x.flatMap(strings) : x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => (SKIP.has(k) ? [] : strings(v))) : []);

// Ce que fait « Effacer » pour chaque type d'élément (vide : rien à faire depuis l'application).
const GROUPS = {
  clients: ['Dossiers clients', 'Le dossier et les mails qu’il contient sont supprimés'],
  entries: ['Mails dans d’autres dossiers clients', 'Le mail est retiré du dossier'],
  mails: ['Mails reçus', 'Le mail va dans la corbeille de la boîte mail ; videz-la ensuite'],
  trash: ['Mails déjà dans la corbeille', ''],
  sent: ['Mails envoyés', ''],
  lostFound: ['Objets perdus', 'Le client et la note sont effacés, l’objet reste'],
  handover: ['Passation', 'La note est supprimée'],
  maintenance: ['Maintenance', 'L’élément est supprimé'],
  reminders: ['Mes rappels', 'Le rappel est supprimé'],
  contacts: ['Répertoire', 'Le contact est supprimé'],
  cashCounts: ['Caisse', 'La note est effacée, le comptage reste'],
  toolNotes: ['Mes notes personnelles', ''],
};
const MANUAL = {
  trash: 'Page Mails → Corbeille → « Vider la corbeille »',
  sent: 'À supprimer dans la boîte mail (dossier Envoyés) ; l’application l’oubliera après le délai réglé',
  toolNotes: 'À retirer vous-même dans vos notes',
};

function matcher(q) {
  q = String(q || '').trim();
  if (q.replace(/\s/g, '').length < 3) throw new Error('Tapez au moins 3 caractères.');
  if (q.includes('@')) { const a = norm(q); return (fields) => fields.some((f) => norm(f).includes(a)); }
  // Nom : les mots se suivent, dans n'importe quel ordre (« Marie Dupont » = « DUPONT Marie »).
  const words = tokens(q).sort().join(' ');
  const n = tokens(q).length;
  if (!n) throw new Error('Tapez un nom ou une adresse mail.');
  return (fields) => fields.some((f) => {
    const t = tokens(f);
    for (let i = 0; i + n <= t.length; i++) if (t.slice(i, i + n).sort().join(' ') === words) return true;
    return false;
  });
}

// Mails de la boîte : on ne cherche pas dans le texte (il n'est pas gardé sur le PC).
const boxFields = (m) => mailFields({ ...m, text: '', snippet: '' });
const mailFields = (m) => [m.subject, m.from, m.fromName, m.to, m.toName, m.cc, m.text || m.snippet, m.note, ...(m.attachments || [])].map((x) => (typeof x === 'string' ? x : strings(x).join(' ')));

// Éléments trouvés, avec leur contenu complet (value) : jamais envoyé tel quel à l'interface.
function collect(data, q, me) {
  const hit = matcher(q);
  const own = new Set((data.settings.accounts || []).map((a) => norm(a.user)));
  const out = [];
  const add = (group, id, title, date, text, value) => out.push({ key: `${group}|${id}`, group, title: title || '(sans titre)', date: date || '', text: String(text || '').replace(/\s+/g, ' ').slice(0, 160), value });

  // Les adresses du dossier du client servent aussi à retrouver ses mails.
  const emails = new Set();
  const folders = (data.clients || []).filter((c) => hit([c.name, ...(c.emails || []), c.notes]));
  for (const c of folders) {
    if (hit([c.name, ...(c.emails || [])])) for (const e of c.emails || []) if (!own.has(norm(e))) emails.add(norm(e));
    add('clients', c.id, c.name, c.lastAt || c.createdAt, `${(c.emails || []).join(', ')} · ${(c.entries || []).length} mail(s)${c.notes ? ' · ' + c.notes : ''}`, c);
  }
  const byMail = (...f) => f.some((x) => [...emails].some((e) => norm(x).includes(e)));
  for (const c of data.clients || []) {
    if (folders.includes(c)) continue;
    for (const e of c.entries || []) if (hit([...mailFields(e), e.note?.text]) || byMail(e.from, e.to)) add('entries', `${c.id}|${e.id}`, `${e.subject} (dossier ${c.name})`, e.date, e.text, e);
  }
  for (const m of data.mails || []) if (hit(boxFields(m)) || byMail(m.from, m.to, m.cc)) add(m.box === 'trash' ? 'trash' : 'mails', m.id, m.subject, m.date, m.fromName || m.from, m);
  for (const m of data.sent || []) if (hit(boxFields(m)) || byMail(m.to, m.cc)) add('sent', m.id, m.subject, m.date, `À ${m.toName || m.to}`, m);
  const simple = {
    lostFound: (x) => x.item, handover: () => 'Note de passation', maintenance: (x) => x.title || x.issue || x.room || 'Maintenance',
    reminders: (x) => x.title, contacts: (x) => x.name, cashCounts: () => 'Comptage de caisse',
  };
  for (const [col, title] of Object.entries(simple)) {
    for (const x of data[col] || []) {
      if (col === 'reminders' && (x.by || x.who) && (x.by || x.who) !== me) continue; // les rappels sont personnels
      const f = strings(x);
      if (hit(f) || byMail(...f)) add(col, x.id, title(x), x.date || x.createdAt, f.filter((s) => !/^\d{4}-\d\d-\d\dT/.test(s)).join(' · '), x);
    }
  }
  (data.settings.toolNotes?.[me || '_'] || []).forEach((n, i) => { const f = strings(n); if (hit(f) || byMail(...f)) add('toolNotes', i, n.title || n.name || 'Note', n.updatedAt, f.join(' · '), n); });
  return out;
}

function find(data, q, me) {
  const items = collect(data, q, me);
  return Object.entries(GROUPS).map(([id, [label, effect]]) => ({
    id, label, effect: effect || MANUAL[id], erasable: !!effect,
    items: items.filter((x) => x.group === id).map(({ value, ...x }) => x).sort((a, b) => String(b.date).localeCompare(String(a.date))),
  })).filter((g) => g.items.length);
}

// Page lisible dans n'importe quel navigateur.
const LABELS = { name: 'Nom', emails: 'Adresses mail', email: 'Adresse mail', phone: 'Téléphone', notes: 'Notes', note: 'Note', text: 'Texte', title: 'Titre', item: 'Objet', location: 'Lieu', room: 'Chambre', storage: 'Rangé', status: 'État', returnInfo: 'Sortie', guestName: 'Nom du client', guestEmail: 'Mail du client', guest: 'Client', date: 'Date', description: 'Description', category: 'Catégorie' };
const line = (k, v) => (v ? `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>` : '');
const names = (list) => (list || []).map((a) => (typeof a === 'string' ? a : a.name || a.filename || '')).filter(Boolean).join(', ');
const mailHtml = (m) => `<table>${line('Date', day(m.date))}${line('De', m.fromName ? `${m.fromName} <${m.from}>` : m.from)}${line('À', m.to)}${line('Copie', m.cc)}${line('Objet', m.subject)}${line('Pièces jointes', names(m.attMeta?.length ? m.attMeta : m.attachments))}${line('Texte', m.text || m.snippet)}${line('Note interne', typeof m.note === 'string' ? m.note : m.note?.text)}</table>`;
function itemHtml({ group, value: v }) {
  if (['mails', 'trash', 'sent', 'entries'].includes(group)) return mailHtml(v);
  if (group === 'clients') return `<table>${line('Nom', v.name)}${line('Adresses mail', (v.emails || []).join(', '))}${line('Notes', v.notes)}</table>${(v.entries || []).map(mailHtml).join('')}`;
  return `<table>${Object.entries(v).filter(([k]) => !SKIP.has(k)).map(([k, x]) => line(LABELS[k] || k, /^\d{4}-\d\d-\d\dT/.test(x) ? day(x) : typeof x === 'string' || typeof x === 'number' ? x : strings(x).join(' · '))).join('')}</table>`;
}
// readText(kind, mail) : texte complet d'un mail, relu sur le serveur.
async function exportHtml(data, q, me, keys, hotel, readText) {
  const want = new Set(keys);
  const items = collect(data, q, me).filter((x) => want.has(x.key));
  for (const x of items) {
    if (!['mails', 'trash', 'sent'].includes(x.group) || !x.value.light) continue;
    let text = '';
    try { text = await readText(x.group === 'sent' ? 'sent' : 'mail', x.value); } catch (_) { /* signalé ci-dessous */ }
    x.value = { ...x.value, text: text || '[Le texte n’a pas pu être lu dans la boîte mail.]' };
  }
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Données : ${esc(q)}</title><style>
body{font:14px/1.5 system-ui,sans-serif;max-width:860px;margin:30px auto;padding:0 20px;color:#222}h2{margin-top:34px;border-bottom:1px solid #ccc}
table{width:100%;border-collapse:collapse;margin:12px 0 20px;border:1px solid #ddd}th{width:150px;text-align:left;vertical-align:top;color:#666;font-weight:600}th,td{padding:5px 10px;border-bottom:1px solid #eee;white-space:pre-wrap;overflow-wrap:anywhere}</style></head>
<body><h1>Données concernant « ${esc(q)} »</h1><p>${hotel ? esc(hotel) + ' · ' : ''}Export du ${esc(day(new Date()))} · ${items.length} élément(s)</p>
${Object.entries(GROUPS).map(([id, [label]]) => { const l = items.filter((x) => x.group === id); return l.length ? `<h2>${esc(label)} (${l.length})</h2>${l.map(itemHtml).join('')}` : ''; }).join('')}</body></html>`;
}

async function erase({ store, clients, moveMail, by }, keys) {
  let done = 0;
  const errors = [];
  for (const key of keys) {
    const [group, id, sub] = key.split('|');
    if (!GROUPS[group]?.[1]) continue;
    try {
      const item = ['clients', 'entries'].includes(group) ? clients.get(id) : (store.data[group] || []).find((x) => x.id === id);
      if (!item) { done++; continue; } // déjà supprimé par un collègue
      if (group === 'clients') clients.remove(id);
      else if (group === 'entries') clients.removeEntry(id, sub);
      else if (group === 'mails') { if (item.box !== 'trash') await moveMail(item, 'trash', by); }
      else if (group === 'lostFound') store.upsert('lostFound', { id, guestKnown: false, guestName: '', guestEmail: '', guest: '', notes: '', guestErasedAt: new Date().toISOString() });
      else if (group === 'cashCounts') store.upsert('cashCounts', { id, note: '' });
      else store.remove(group, id);
      done++;
    } catch (err) { errors.push(err.message || String(err)); }
  }
  return { done, errors };
}

module.exports = { find, exportHtml, erase };
