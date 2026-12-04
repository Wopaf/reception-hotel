// Pièces jointes des mails : jamais enregistrées sur le PC ni sur Firebase.
// - À la relève, seuls leur nom, leur taille et leur type sont lus (voir mailparts.js).
// - Au clic, les PDF, images et textes s'affichent en mémoire dans une fenêtre isolée (voir preview.js) ; les autres ne s'ouvrent pas.
const fs = require('fs');
const path = require('path');

// Nom de fichier sans caractères interdits par Windows.
const safeName = (n) => String(n || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 120) || 'piece-jointe';

// Dossier des versions précédentes, qui gardaient les fichiers : effacé.
function removeOldFiles(dir) {
  try { fs.rmSync(path.join(dir, 'mails-pj'), { recursive: true, force: true }); } catch (err) { console.error('[Pièces jointes]', err.message); } // fichier ouvert : au prochain démarrage
}

module.exports = { safeName, removeOldFiles };
