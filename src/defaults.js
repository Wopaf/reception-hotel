// Données de départ : catégories de mails, modèles, checklists… Tout est modifiable dans l'application.
const crypto = require('crypto');

const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();

// Mots-clés « forts » des catégories de départ (3 points au lieu de 1) : ceux qui disent clairement de quoi parle le mail.
// Les mots banals (réservation, chambre…) restent normaux pour ne pas l'emporter sur un mot parlant (séminaire…).
const STRONG_DEFAULTS = {
  'Annulation': ['annulation', 'annulée', 'cancellation', 'cancelled', 'canceled', 'stornierung', 'cancelación'],
  'Modification': ['modification', 'changement de date', 'changement de réservation', 'amendment', 'change of reservation'],
  'Réclamation': ['réclamation', 'plainte', 'inadmissible', 'remboursement', 'complaint', 'refund'],
  'Objet perdu': ['objet perdu', 'objets trouvés', 'lost and found', 'left behind'],
  'Réservation': ['new booking'],
  'Groupes / Séminaires': ['groupe', 'séminaire', 'seminaire', 'conférence', 'salle de réunion', 'mariage', 'group booking', 'seminar', 'meeting room'],
  'Facturation': ['facture', 'invoice', 'note de frais'],
  "Demande d'information": ['disponibilité', 'availability'],
  'Publicité / Newsletter': ['newsletter', 'se désabonner', 'désinscrire', 'unsubscribe', 'webinar'],
};

function cat(name, color, keywords, opts = {}) {
  return {
    id: id(),
    name,
    color,
    keywords,
    strong: (STRONG_DEFAULTS[name] || []).filter((k) => keywords.includes(k)),
    exclude: opts.exclude || [],
    fields: { subject: true, from: opts.from ?? false, body: opts.body ?? true },
    notify: opts.notify ?? false,
    enabled: true,
    createdAt: now(),
  };
}

function defaultData() {
  return {
    version: 1,
    settings: {
      hotelName: '',
      staff: [],
      staffColors: {},
      clientsIgnored: [],
      currentUser: '',
      accounts: [],
      syncIntervalMin: 5,
      daysBack: 30,
      retentionDays: 120,
      lfReturnedMonths: 3, // objets trouvés : durées de conservation (Paramètres → Données)
      lfKeptMonths: 12,
      clientMonths: 36, // dossiers clients : délai après le dernier échange
      autoLockMin: 5, // verrouillage après ce temps sans activité sur le PC (0 : jamais)
      cityTaxRate: 1.0,
      cityTaxAddPercent: 0,
      cashFloat: 150,
      clocks: ['Europe/Paris', 'Europe/London', 'America/New_York', 'Asia/Tokyo'],
      sound: false, // sons désactivés par défaut (Paramètres → Général)
      uiZoom: 0.9, // interface à 90 % par défaut
      zoomDefault90: true,
    },
    // Classement par points (voir classifier.js) ; à égalité, la catégorie la plus haute l'emporte.
    categories: [
      cat('Annulation', '#d64545',
        ['annulation', 'annulée', 'annule', 'cancellation', 'cancelled', 'canceled', 'stornierung', 'cancelación'],
        { body: false, notify: true }),
      cat('Modification', '#e08a1e',
        ['modification', 'modifiée', 'changement de date', 'changement de réservation', 'modified', 'amendment', 'change of reservation'],
        { body: false }),
      cat('Réclamation', '#a83279',
        ['réclamation', 'plainte', 'mécontent', 'insatisfait', 'déçu', 'inadmissible', 'remboursement', 'complaint', 'refund', 'disappointed'],
        { notify: true }),
      cat('Objet perdu', '#7a5cff',
        ['oublié', 'oubliée', 'objet perdu', 'objets trouvés', 'lost and found', 'left behind', 'forgot', 'perdu']),
      // Objet + expéditeur seulement : le mot « réservation » apparaît dans le corps de presque tous les mails clients.
      cat('Réservation', '#2f8f5b',
        ['réservation', 'reservation', 'booking', 'new booking', 'buchung', 'reserva'],
        { body: false, from: true, notify: true }),
      cat('Groupes / Séminaires', '#1f7ae0',
        ['groupe', 'séminaire', 'seminaire', 'conférence', 'salle de réunion', 'mariage', 'devis', 'group booking', 'seminar', 'meeting room']),
      cat('Facturation', '#6b7a8f',
        ['facture', 'invoice', 'paiement', 'payment', 'virement', 'reçu', 'receipt', 'note de frais', 'commission']),
      cat('Demande d\'information', '#14a3a3',
        ['disponibilité', 'availability', 'parking', 'petit-déjeuner', 'petit déjeuner', 'breakfast', 'animaux', 'chien', 'horaires', 'check-in', 'navette', 'accès']),
      cat('Publicité / Newsletter', '#9aa3ad',
        ['newsletter', 'se désabonner', 'désinscrire', 'unsubscribe', 'promotion', 'webinar', 'offre spéciale']),
    ],
    mails: [],
    sent: [],
    clients: [],
    handover: [],
    tasks: [],
    templates: [
      { id: id(), name: 'Confirmation de réservation', group: 'Réservations', subject: 'Confirmation de votre réservation',
        body: 'Bonjour {nom},\n\nNous avons le plaisir de vous confirmer votre réservation du {arrivee} au {depart}.\n\nL\'enregistrement est possible à partir de 15h et le départ jusqu\'à 11h.\n\nAu plaisir de vous accueillir,\n{signature}', createdAt: now() },
      { id: id(), name: 'Annulation prise en compte', group: 'Réservations', subject: 'Annulation de votre réservation',
        body: 'Bonjour {nom},\n\nNous vous confirmons l\'annulation de votre réservation du {arrivee}.\n\nNous espérons avoir le plaisir de vous accueillir prochainement.\n\nCordialement,\n{signature}', createdAt: now() },
      { id: id(), name: 'Accès et parking', group: 'Informations', subject: 'Informations pratiques',
        body: 'Bonjour {nom},\n\nVoici les informations pour accéder à l\'hôtel :\n- Adresse : …\n- Parking : …\n- Transports : …\n\nN\'hésitez pas à nous contacter pour toute question.\n\n{signature}', createdAt: now() },
      { id: id(), name: 'Objet retrouvé', group: 'Après séjour', subject: 'Votre objet oublié',
        body: 'Bonjour {nom},\n\nNous avons bien retrouvé votre objet ({objet}). Nous pouvons vous l\'envoyer par courrier (frais de port à votre charge) ou le tenir à votre disposition à la réception.\n\nCordialement,\n{signature}', createdAt: now() },
      { id: id(), name: 'Réponse à un avis / réclamation', group: 'Après séjour', subject: 'Suite à votre séjour',
        body: 'Bonjour {nom},\n\nNous vous remercions pour votre retour et sommes sincèrement désolés que votre séjour n\'ait pas été à la hauteur de vos attentes.\n\n…\n\nBien cordialement,\n{signature}', createdAt: now() },
    ],
    contacts: [
      { id: id(), name: 'SAMU', category: 'Urgences', phone: '15', email: '', notes: '', createdAt: now() },
      { id: id(), name: 'Police secours', category: 'Urgences', phone: '17', email: '', notes: '', createdAt: now() },
      { id: id(), name: 'Pompiers', category: 'Urgences', phone: '18', email: '', notes: '', createdAt: now() },
      { id: id(), name: 'Numéro d\'urgence européen', category: 'Urgences', phone: '112', email: '', notes: '', createdAt: now() },
    ],
    lostFound: [],
    luggage: [],
    maintenance: [],
    faq: [
      { id: id(), question: 'Heure du petit-déjeuner ?', answer: 'À compléter : ex. 7h00 – 10h30 en semaine, 7h30 – 11h00 le week-end.', createdAt: now() },
      { id: id(), question: 'Code wifi ?', answer: 'À compléter.', createdAt: now() },
    ],
    checklists: [
      { id: id(), name: 'Ouverture (matin)', items: ['Lire le cahier de passation', 'Vérifier les mails reçus', 'Compter le fond de caisse', 'Imprimer la liste des arrivées / départs', 'Vérifier les réveils et taxis du jour'], createdAt: now() },
      { id: id(), name: 'Passation (soir)', items: ['Rédiger la note de passation', 'Mettre à jour les tâches en cours', 'Compter la caisse', 'Vérifier les arrivées tardives'], createdAt: now() },
      { id: id(), name: 'Audit de nuit', items: ['Clôture de la journée dans le logiciel hôtelier', 'Sauvegarde / impression des rapports', 'Ronde de sécurité', 'Préparer les factures des départs', 'Vérifier les no-show'], createdAt: now() },
    ],
    checklistRuns: [],
    cashCounts: [],
  };
}

// Catégories créées avant le classement par points (pas encore de liste « strong ») : on leur donne les mots forts de départ,
// une seule fois (une liste vide, même voulue, n'est plus jamais touchée).
function applyStrongDefaults(categories) {
  let n = 0;
  for (const c of categories || []) {
    if (Array.isArray(c.strong)) continue;
    const words = new Set((STRONG_DEFAULTS[c.name] || []).map((w) => w.toLowerCase()));
    c.strong = (c.keywords || []).filter((k) => words.has(String(k).toLowerCase()));
    n++;
  }
  return n;
}

module.exports = { defaultData, applyStrongDefaults, STRONG_DEFAULTS };
