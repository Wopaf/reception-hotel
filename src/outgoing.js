// Actions qui MODIFIENT la boîte mail : envoyer une réponse, archiver, mettre à la corbeille.
// La suppression déplace toujours le mail dans la Corbeille de la boîte (récupérable),
// elle n'efface jamais définitivement.
const nodemailer = require('nodemailer');
const MailComposer = require('nodemailer/lib/mail-composer');
const { sanitizeMailHtml } = require('./richtext');

// Serveurs d'envoi (SMTP) des fournisseurs courants.
const SMTP_PRESETS = {
  gmail: { host: 'smtp.gmail.com', port: 465, secure: true },
  outlook: { host: 'smtp.office365.com', port: 587, secure: false }, // STARTTLS
};
const SMTP_BY_IMAP = {
  'imap.orange.fr': { host: 'smtp.orange.fr', port: 465, secure: true },
  'imap.free.fr': { host: 'smtp.free.fr', port: 465, secure: true },
  'imap.sfr.fr': { host: 'smtp.sfr.fr', port: 465, secure: true },
  'imap.laposte.net': { host: 'smtp.laposte.net', port: 465, secure: true },
  'imap.gmx.com': { host: 'mail.gmx.com', port: 465, secure: true },
  'imap.mail.yahoo.com': { host: 'smtp.mail.yahoo.com', port: 465, secure: true },
  'imap.mail.me.com': { host: 'smtp.mail.me.com', port: 587, secure: false },
  'ssl0.ovh.net': { host: 'ssl0.ovh.net', port: 465, secure: true },
  'imap.ionos.fr': { host: 'smtp.ionos.fr', port: 465, secure: true },
  'mail.gandi.net': { host: 'mail.gandi.net', port: 465, secure: true },
};

function smtpConfig(acc) {
  if (acc.smtpHost) return { host: acc.smtpHost, port: Number(acc.smtpPort) || 465, secure: acc.smtpSecure !== false };
  if (SMTP_PRESETS[acc.provider]) return SMTP_PRESETS[acc.provider];
  if (SMTP_BY_IMAP[acc.host]) return SMTP_BY_IMAP[acc.host];
  // À défaut : même serveur que la réception, en remplaçant « imap. » par « smtp. ».
  return { host: String(acc.host || '').replace(/^imap\./, 'smtp.'), port: 465, secure: true };
}

async function transport(mailService, acc) {
  const auth = await mailService.auth(acc);
  const cfg = smtpConfig(acc);
  return nodemailer.createTransport({
    ...cfg,
    auth: auth.accessToken ? { type: 'OAuth2', user: auth.user, accessToken: auth.accessToken } : { user: auth.user, pass: auth.pass },
    connectionTimeout: 20000,
    greetingTimeout: 20000,
  });
}

function compile(mail) {
  return new Promise((resolve, reject) => {
    new MailComposer(mail).compile().build((err, msg) => (err ? reject(err) : resolve(msg)));
  });
}

// Trouve un dossier par son rôle (\Trash, \Archive, \Sent, \All) — les noms varient selon la langue.
const { findSpecial } = require('./imap-util');

async function withInbox(mailService, acc, mail, fn) {
  const client = await mailService.client(acc);
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      if (String(client.mailbox.uidValidity) !== String(mail.uidValidity)) {
        throw new Error('La boîte a changé depuis la dernière relève : relevez les mails puis réessayez.');
      }
      return await fn(client);
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

const escHtml = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nl2br = (s) => escHtml(s).replace(/\r?\n/g, '<br>');

// Version HTML de la réponse : texte, bannière de l'hôtel (image intégrée), puis message d'origine en retrait.
function buildHtml({ text, html, quote, bannerAlt, hasBanner, hasHeader }) {
  const body = html ? sanitizeMailHtml(html) : nl2br(text);
  return (hasHeader ? `<div style="margin-bottom:18px"><img src="cid:entete-hotel" alt="${escHtml(bannerAlt)}" style="display:block;max-width:600px;width:100%;height:auto;border:0"></div>` : '')
    + `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#222">${body}</div>`
    + (hasBanner ? `<div style="margin-top:18px"><img src="cid:banniere-hotel" alt="${escHtml(bannerAlt)}" style="display:block;max-width:600px;width:100%;height:auto;border:0"></div>` : '')
    + (quote ? `<div style="margin-top:22px;padding-left:12px;border-left:3px solid #ddd;color:#666;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5">${nl2br(quote.replace(/^> ?/gm, ''))}</div>` : '');
}

async function sendReply(mailService, acc, original, { to, cc, subject, text, html, quote, fromName, bannerPath, headerPath, messageId, files = [] }) {
  const references = [original.references, original.messageId].filter(Boolean).join(' ').trim();
  const raw = await compile({
    from: { name: fromName || acc.label || acc.user, address: acc.user },
    to, cc: cc || undefined, subject,
    text: text + (quote ? `\n\n${quote}` : ''),
    html: buildHtml({ text, html, quote, bannerAlt: fromName, hasBanner: !!bannerPath, hasHeader: !!headerPath }),
    attachments: [
      ...(headerPath ? [{ filename: 'entete.png', path: headerPath, cid: 'entete-hotel', contentDisposition: 'inline' }] : []),
      ...(bannerPath ? [{ filename: 'banniere.png', path: bannerPath, cid: 'banniere-hotel', contentDisposition: 'inline' }] : []),
      ...files.map((f) => ({ filename: require('path').basename(f), path: f })),
    ],
    messageId: messageId || undefined,
    inReplyTo: original.messageId || undefined,
    references: references || undefined,
  });
  const smtp = await transport(mailService, acc);
  try {
    await smtp.sendMail({ envelope: { from: acc.user, to: [to, cc].filter(Boolean).join(',') }, raw });
  } finally {
    smtp.close();
  }
  // Gmail et Microsoft rangent eux-mêmes la réponse dans « Envoyés » ; pour les autres, on dépose une copie.
  if (acc.provider === 'imap') {
    try {
      const client = await mailService.client(acc);
      try {
        const sent = await findSpecial(client, '\\Sent');
        if (sent) await client.append(sent, raw, ['\\Seen']);
      } finally {
        await client.logout().catch(() => {});
      }
    } catch (err) {
      console.error('Copie dans Envoyés impossible :', err.message);
    }
  }
}

// Dossier de destination selon le rangement voulu (les noms varient selon la boîte et la langue).
async function destination(client, acc, kind) {
  if (kind === 'trash') {
    const dest = await findSpecial(client, '\\Trash');
    if (!dest) throw new Error('Dossier « Corbeille » introuvable dans cette boîte mail.');
    return dest;
  }
  if (kind === 'spam') {
    let dest = await findSpecial(client, '\\Junk');
    if (!dest) dest = (await client.list()).find((b) => /^(junk|spam|courrier ind[ée]sirable|ind[ée]sirables?)$/i.test(b.name))?.path;
    if (!dest) { dest = 'Spam'; await client.mailboxCreate(dest); }
    return dest;
  }
  // Gmail : « Tous les messages » = archiver. Ailleurs : dossier Archive (créé s'il n'existe pas).
  let dest = acc.provider === 'gmail' ? await findSpecial(client, '\\All') : await findSpecial(client, '\\Archive');
  if (!dest) {
    dest = 'Archives';
    const exists = (await client.list()).some((b) => b.path === dest);
    if (!exists) await client.mailboxCreate(dest);
  }
  return dest;
}

// Retrouve un mail dans un dossier par son Message-ID (quand le serveur ne donne pas le nouveau numéro).
async function findUid(client, folder, messageId) {
  if (!messageId) return null;
  const lock = await client.getMailboxLock(folder);
  try {
    const uids = await client.search({ header: { 'message-id': messageId } }, { uid: true });
    return uids && uids.length ? { uid: uids[uids.length - 1], uidValidity: String(client.mailbox.uidValidity) } : null;
  } finally {
    lock.release();
  }
}

// Déplace un mail de la boîte de réception vers archive / spam / corbeille.
// Renvoie le dossier et le numéro du mail dans ce dossier (pour pouvoir le remettre ensuite).
async function moveTo(mailService, acc, mail, kind) {
  const client = await mailService.client(acc);
  try {
    const dest = await destination(client, acc, kind);
    let res;
    const lock = await client.getMailboxLock('INBOX');
    try {
      if (String(client.mailbox.uidValidity) !== String(mail.uidValidity)) {
        throw new Error('La boîte a changé depuis la dernière relève : relevez les mails puis réessayez.');
      }
      res = await client.messageMove(String(mail.uid), dest, { uid: true });
      if (!res) throw new Error('Le serveur a refusé de déplacer le mail.');
    } finally {
      lock.release();
    }
    let uid = res.uidMap?.get?.(Number(mail.uid)) || null;
    let uidValidity = res.uidValidity ? String(res.uidValidity) : null;
    if (!uid) {
      const found = await findUid(client, dest, mail.messageId).catch(() => null);
      if (found) ({ uid, uidValidity } = found);
    }
    return { folder: dest, uid, uidValidity };
  } finally {
    await client.logout().catch(() => {});
  }
}

// Remet un mail archivé ou classé en spam dans la boîte de réception.
async function restore(mailService, acc, mail) {
  if (!mail.serverFolder) throw new Error('Emplacement du mail inconnu sur le serveur.');
  const client = await mailService.client(acc);
  try {
    let uid = mail.serverUid;
    const lock = await client.getMailboxLock(mail.serverFolder);
    try {
      if (!uid || (mail.serverUidValidity && String(client.mailbox.uidValidity) !== String(mail.serverUidValidity))) {
        const uids = mail.messageId ? await client.search({ header: { 'message-id': mail.messageId } }, { uid: true }) : [];
        uid = uids && uids.length ? uids[uids.length - 1] : null;
      }
      if (!uid) throw new Error('Mail introuvable dans le dossier « ' + mail.serverFolder + ' » de la boîte mail.');
      // Gmail : « Tous les messages » contient aussi la boîte de réception → on remet l'étiquette (copie), sans rien effacer.
      const all = acc.provider === 'gmail' && mail.serverFolder === await findSpecial(client, '\\All');
      const res = all
        ? await client.messageCopy(String(uid), 'INBOX', { uid: true })
        : await client.messageMove(String(uid), 'INBOX', { uid: true });
      if (!res) throw new Error('Le serveur a refusé de déplacer le mail.');
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

async function verifySmtp(mailService, acc) {
  const smtp = await transport(mailService, acc);
  try {
    await smtp.verify();
  } finally {
    smtp.close();
  }
}

// Supprime définitivement un mail de la corbeille de la boîte mail.
async function purge(mailService, acc, mail) {
  if (!mail.serverFolder) return;
  const client = await mailService.client(acc);
  try {
    const lock = await client.getMailboxLock(mail.serverFolder);
    try {
      let uid = mail.serverUid;
      if (!uid || (mail.serverUidValidity && String(client.mailbox.uidValidity) !== String(mail.serverUidValidity))) {
        const uids = mail.messageId ? await client.search({ header: { 'message-id': mail.messageId } }, { uid: true }) : [];
        uid = uids && uids.length ? uids[uids.length - 1] : null;
      }
      // Déjà vidé de la corbeille côté serveur (vidage automatique) : rien à faire.
      if (uid) await client.messageDelete(String(uid), { uid: true });
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

module.exports = { sendReply, moveTo, restore, purge, verifySmtp, smtpConfig };
