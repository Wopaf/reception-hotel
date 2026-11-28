// Outils IMAP partagés.

// Trouve un dossier par son rôle (\Trash, \Archive, \Sent, \All) — les noms varient selon la langue.
// On regarde le rôle annoncé par le serveur, sinon le drapeau du dossier (parfois envoyé sans « \ »).
async function findSpecial(client, role) {
  const boxes = await client.list();
  const bare = role.replace(/^\\/, '');
  return (boxes.find((b) => b.specialUse === role)
    || boxes.find((b) => [...(b.flags || [])].some((f) => f.replace(/^\\/, '') === bare)))?.path || null;
}

module.exports = { findSpecial };
