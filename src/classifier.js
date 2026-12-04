// Classement des mails par mots-clés, avec des points.
// - Insensible aux majuscules et aux accents ("Réservation" = "reservation").
// - Toutes les catégories marquent des points ; la mieux notée l'emporte (à égalité : la plus haute dans la liste).
//   Ex. « une réservation pour un séminaire, groupe de 8 personnes » : Groupes / Séminaires bat Réservation.
// - Un mot-clé « fort » (cat.strong) vaut 3 points, un mot-clé normal 1 point.
// - L'endroit compte : objet ×3, expéditeur ×2, début du texte ×1,5, reste du texte ×1.
//   Un même mot ne compte qu'une fois (à son meilleur endroit) : un pied de mail répétitif ne fausse rien.
// - Plusieurs mots-clés différents trouvés : +1 point par mot en plus.
// - En dessous de MIN_SCORE, le mail reste « Non classé » (un mot banal perdu dans le texte ne suffit pas).
// - Un mot-clé d'exclusion présent empêche la catégorie de s'appliquer.
// - Seuls les BODY_LIMIT premiers caractères du corps sont analysés (pieds de mail, mentions légales…).

const BODY_LIMIT = 4000;
const BODY_START = 400; // « début du texte » : les premières lignes, là où le client dit ce qu'il veut
const STRONG = 3;
const NORMAL = 1;
const WHERE = { subject: 3, from: 2, start: 1.5, body: 1 };
const WHERE_LABEL = { subject: 'objet', from: 'expéditeur', start: 'texte', body: 'texte' };
const MIN_SCORE = 1.5;

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ');
}

// Les zones du mail à fouiller pour une catégorie, de la plus parlante à la moins parlante.
function zones(mail, fields) {
  const z = [];
  if (fields.subject) z.push(['subject', norm(mail.subject)]);
  if (fields.from) z.push(['from', norm(`${mail.fromName || ''} ${mail.from || ''}`)]);
  if (fields.body) {
    const body = norm(String(mail.text || '').slice(0, BODY_LIMIT));
    z.push(['start', body.slice(0, BODY_START)], ['body', body]);
  }
  return z;
}

// Points d'une catégorie pour un mail : { score, hits: [{ word, strong, where, points }] } ou null (exclue / rien trouvé).
function scoreCategory(mail, cat) {
  if (cat.enabled === false) return null;
  const z = zones(mail, cat.fields || { subject: true, body: true });
  const all = z.map(([, t]) => t).join(' \n ');
  if ((cat.exclude || []).some((k) => norm(k).trim() && all.includes(norm(k).trim()))) return null;
  const strong = new Set((cat.strong || []).map((k) => norm(k).trim()));
  const hits = [];
  const seen = new Set(); // « séminaire » et « seminaire » : un seul mot
  for (const k of cat.keywords || []) {
    const w = norm(k).trim();
    if (!w || seen.has(w)) continue;
    seen.add(w);
    const zone = z.find(([, t]) => t.includes(w)); // meilleur endroit où le mot apparaît
    if (!zone) continue;
    const isStrong = strong.has(w);
    hits.push({ word: k, strong: isStrong, where: zone[0], points: (isStrong ? STRONG : NORMAL) * WHERE[zone[0]] });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => b.points - a.points);
  const score = hits.reduce((n, h) => n + h.points, 0) + (hits.length - 1); // bonus : plusieurs indices différents
  return { score: Math.round(score * 10) / 10, hits };
}

// Toutes les catégories notées, de la meilleure à la moins bonne (pour « Pourquoi cette catégorie ? »).
function explain(mail, categories) {
  const out = [];
  categories.forEach((cat, order) => {
    const r = scoreCategory(mail, cat);
    if (r) out.push({ id: cat.id, name: cat.name, color: cat.color, order, ...r });
  });
  return out.sort((a, b) => b.score - a.score || a.order - b.order);
}

function classify(mail, categories) {
  const best = explain(mail, categories)[0];
  if (!best || best.score < MIN_SCORE) return { categoryId: null, matched: null };
  return { categoryId: best.id, matched: best.hits[0].word };
}

module.exports = { classify, explain, scoreCategory, norm, BODY_LIMIT, MIN_SCORE, WHERE_LABEL };
