// Rappels : calcul des échéances (une fois, tous les jours, du lundi au vendredi, chaque semaine).
// Utilisé par le processus principal, qui vérifie toutes les 15 secondes et déclenche l'alerte.

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const REPEAT_WINDOW = 12 * 3600000; // un rappel répété manqué de plus de 12 h n'est plus signalé

// Occurrence à signaler maintenant (ou null) : { key, time }.
function dueOccurrence(r, now = Date.now()) {
  if (r.snoozeUntil && now >= r.snoozeUntil) return { key: `snooze-${r.snoozeUntil}`, time: r.snoozeUntil, snooze: true };
  if (r.snoozeUntil && now < r.snoozeUntil) return null;
  const base = new Date(r.at);
  if (Number.isNaN(base.getTime())) return null;
  const repeat = r.repeat || 'none';
  if (repeat === 'none') {
    if (r.done || base.getTime() > now) return null;
    const occ = { key: 'once', time: base.getTime() };
    return r.firedKey === occ.key ? null : occ;
  }
  const d = new Date(now);
  d.setHours(base.getHours(), base.getMinutes(), 0, 0);
  if (d.getTime() > now || d.getTime() < base.getTime() - 60000 || now - d.getTime() > REPEAT_WINDOW) return null;
  const dow = d.getDay();
  if (repeat === 'weekdays' && (dow === 0 || dow === 6)) return null;
  if (repeat === 'weekly' && dow !== base.getDay()) return null;
  const occ = { key: dayKey(d), time: d.getTime() };
  return r.firedKey === occ.key ? null : occ;
}

// Les rappels sont personnels : celui qui l'a créé (ou, pour un ancien rappel, la personne indiquée dans « Pour »).
// Un ancien rappel sans personne reste visible par tous.
const reminderOwner = (r) => r.by || r.who || '';
const isMine = (r, user) => !reminderOwner(r) || reminderOwner(r) === user;

module.exports = { dueOccurrence, dayKey, reminderOwner, isMine };
