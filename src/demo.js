// Données fictives utilisées uniquement par le test automatique (npm run selftest).
const { classify } = require('./classifier');

function seedDemo(store) {
  const d = store.data;
  const acc = { id: 'demo', label: 'Réception (démo)', provider: 'gmail', user: 'reception@exemple.com', host: 'imap.gmail.com', port: 993, authType: 'password', enabled: true };
  d.settings.accounts = [acc];
  d.settings.staff = ['Camille', 'Sami', 'Léa'];
  d.settings.currentUser = 'Camille';
  d.settings.hotelName = 'Hôtel Démo';
  const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
  const samples = [
    ['Booking.com', 'noreply@booking.com', 'Nouvelle réservation : 12345678', 'Vous avez une nouvelle réservation pour 2 nuits. Conditions d\'annulation : gratuite jusqu\'à 48 h.'],
    ['Expedia', 'noreply@expedia.com', 'Cancellation – Reservation 99887', 'The reservation has been cancelled by the guest.'],
    ['Marie Dupont', 'marie.dupont@exemple.fr', 'Demande de disponibilité pour juillet', 'Bonjour, auriez-vous une chambre double du 12 au 15 juillet ? Avez-vous un parking ?'],
    ['Jean Martin', 'j.martin@exemple.fr', 'Chargeur oublié chambre 204', 'Bonjour, j\'ai oublié mon chargeur dans la chambre 204 ce matin.'],
    ['Comptabilité Fournisseur', 'compta@fournisseur.fr', 'Facture n°2026-118', 'Veuillez trouver ci-joint notre facture du mois.'],
    ['Paul Leroy', 'p.leroy@exemple.com', 'Très déçu de notre séjour', 'Le bruit était inadmissible, je demande un remboursement partiel.'],
    ['Entreprise Alpha', 'events@alpha.fr', 'Séminaire 25 personnes en mars', 'Nous souhaitons un devis pour un séminaire avec salle de réunion.'],
    ['Super Promo', 'news@promo.fr', 'Offre spéciale -50%', 'Cliquez ici. Se désabonner.'],
    ['Inconnu', 'contact@exemple.org', 'Bonjour', 'Petit message sans mot-clé particulier.'],
  ];
  d.mails = samples.map(([fromName, from, subject, text], i) => {
    const m = {
      id: `demo:1:${i + 1}`, accountId: 'demo', uid: i + 1, uidValidity: '1', messageId: `<demo${i}@exemple>`,
      date: ago(i * 5 + 1), from, fromName, to: acc.user, replyTo: '', subject, text, snippet: text.slice(0, 220),
      attachments: i === 4 ? ['facture.pdf'] : [], status: i === 6 ? 'doing' : i === 7 ? 'done' : 'todo',
      assignee: i === 6 ? 'Sami' : '', note: '', manual: false, addedAt: ago(0),
    };
    return Object.assign(m, classify(m, d.categories));
  });
  const soon = new Date(Date.now() + 2 * 3600000);
  const pad = (n) => String(n).padStart(2, '0');
  const local = (x) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
  d.tasks = [
    { id: 't1', title: 'Réveil M. Bernard', type: 'Réveil', room: '312', due: local(new Date(Date.now() - 600000)), repeat: 'none', notified: true, createdAt: ago(3) },
    { id: 't2', title: 'Taxi pour la gare', type: 'Taxi', room: '108', due: local(soon), repeat: 'none', createdAt: ago(2) },
  ];
  d.handover = [
    { id: 'h1', text: 'Client de la 215 arrive tard (vers 23h30), clé laissée dans l\'enveloppe.\nColis attendu pour Mme Roux.', author: 'Sami', shift: 'Soir', important: true, readBy: [], createdAt: ago(10) },
  ];
  d.luggage = [{ id: 'l1', ticket: 1, guest: 'Mme Roux', room: '215', pieces: 2, dateIn: local(new Date()), createdAt: ago(1) }];
  d.maintenance = [{ id: 'm1', room: '305', issue: 'Climatisation en panne', priority: 'Urgent', status: 'Signalé', roomBlocked: true, date: local(new Date()), createdAt: ago(4) }];
  return d.mails.map((m) => `${m.subject} → ${d.categories.find((c) => c.id === m.categoryId)?.name || 'Non classé'} (${m.matched || '-'})`);
}

module.exports = { seedDemo };
