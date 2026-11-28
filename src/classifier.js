// Classement des mails par mots-clés.
// - Insensible aux majuscules et aux accents ("Réservation" = "reservation").
// - Les catégories sont testées dans l'ordre : la première qui correspond l'emporte.
// - Un mot-clé d'exclusion présent empêche la catégorie de s'appliquer.
// - Seuls les BODY_LIMIT premiers caractères du corps sont analysés, pour éviter
//   les faux positifs dus aux pieds de mail (conditions d'annulation, mentions légales…).

const BODY_LIMIT = 4000;

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ');
}

function haystack(mail, fields) {
  const parts = [];
  if (fields.subject) parts.push(mail.subject);
  if (fields.from) parts.push(mail.fromName, mail.from);
  if (fields.body) parts.push(String(mail.text || '').slice(0, BODY_LIMIT));
  return norm(parts.join(' \n '));
}

function classify(mail, categories) {
  for (const cat of categories) {
    if (cat.enabled === false) continue;
    const hay = haystack(mail, cat.fields || { subject: true, body: true });
    const excluded = (cat.exclude || []).some((k) => norm(k).trim() && hay.includes(norm(k).trim()));
    if (excluded) continue;
    const hit = (cat.keywords || []).find((k) => norm(k).trim() && hay.includes(norm(k).trim()));
    if (hit) return { categoryId: cat.id, matched: hit };
  }
  return { categoryId: null, matched: null };
}

module.exports = { classify, norm, BODY_LIMIT };
