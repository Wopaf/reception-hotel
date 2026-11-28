// Détection automatique de la messagerie à partir de l'adresse e-mail.
// Ordre : domaines connus → enregistrements MX du domaine (DNS) → annuaire de
// configuration de Thunderbird (Mozilla). Seul le nom de domaine est envoyé à
// l'extérieur, jamais l'adresse complète ni le mot de passe.
const dns = require('dns').promises;

const GOOGLE = ['gmail.com', 'googlemail.com'];
const MICROSOFT = ['outlook.com', 'outlook.fr', 'hotmail.com', 'hotmail.fr', 'live.com', 'live.fr', 'msn.com'];

// Fournisseurs courants en France (serveur IMAP connu d'avance).
const IMAP_KNOWN = {
  'orange.fr': { name: 'Orange', host: 'imap.orange.fr' },
  'wanadoo.fr': { name: 'Orange', host: 'imap.orange.fr' },
  'free.fr': { name: 'Free', host: 'imap.free.fr' },
  'sfr.fr': { name: 'SFR', host: 'imap.sfr.fr' },
  'neuf.fr': { name: 'SFR', host: 'imap.sfr.fr' },
  'laposte.net': { name: 'La Poste', host: 'imap.laposte.net' },
  'gmx.fr': { name: 'GMX', host: 'imap.gmx.com' },
  'gmx.com': { name: 'GMX', host: 'imap.gmx.com' },
  'yahoo.fr': { name: 'Yahoo', host: 'imap.mail.yahoo.com', appPassword: 'https://login.yahoo.com/account/security' },
  'yahoo.com': { name: 'Yahoo', host: 'imap.mail.yahoo.com', appPassword: 'https://login.yahoo.com/account/security' },
  'icloud.com': { name: 'iCloud', host: 'imap.mail.me.com', appPassword: 'https://account.apple.com/account/manage' },
  'me.com': { name: 'iCloud', host: 'imap.mail.me.com', appPassword: 'https://account.apple.com/account/manage' },
};

// Hébergeurs reconnus d'après leurs serveurs MX (adresses au nom de l'hôtel).
const MX_HOSTS = [
  { match: /(^|\.)(google|googlemail)\.com$/, result: { provider: 'gmail', name: 'Google Workspace', workspace: true } },
  { match: /(^|\.)outlook\.com$/, result: { provider: 'outlook', name: 'Microsoft 365', business: true } },
  { match: /(^|\.)ovh\.net$/, result: { provider: 'imap', name: 'OVH', host: 'ssl0.ovh.net' } },
  { match: /(^|\.)(ionos|1and1|kundenserver)\.(fr|de|com)$/, result: { provider: 'imap', name: 'IONOS', host: 'imap.ionos.fr' } },
  { match: /(^|\.)gandi\.net$/, result: { provider: 'imap', name: 'Gandi', host: 'mail.gandi.net' } },
  { match: /(^|\.)o2switch\.net$/, result: { provider: 'imap', name: 'o2switch', host: null } },
];

const HOST_RE = /^[a-z0-9.-]+\.[a-z]{2,}$/i;

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

async function lookupIspdb(domain) {
  try {
    const res = await fetch(`https://autoconfig.thunderbird.net/v1.1/${encodeURIComponent(domain)}`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const xml = await res.text();
    const block = xml.match(/<incomingServer type="imap">([\s\S]*?)<\/incomingServer>/i);
    if (!block) return null;
    const get = (tag) => (block[1].match(new RegExp(`<${tag}>([^<]+)</${tag}>`, 'i')) || [])[1]?.trim();
    const host = get('hostname');
    if (!host || !HOST_RE.test(host)) return null;
    const name = (xml.match(/<displayShortName>([^<]+)<\/displayShortName>/i) || [])[1]?.trim();
    const result = { provider: 'imap', name: name || domain, host, port: Number(get('port')) || 993, secure: get('socketType') !== 'STARTTLS' };
    // Serveur d'envoi (SMTP), pour pouvoir répondre depuis l'application.
    const out = xml.match(/<outgoingServer type="smtp">([\s\S]*?)<\/outgoingServer>/i);
    if (out) {
      const og = (tag) => (out[1].match(new RegExp(`<${tag}>([^<]+)</${tag}>`, 'i')) || [])[1]?.trim();
      const smtpHost = og('hostname');
      if (smtpHost && HOST_RE.test(smtpHost)) Object.assign(result, { smtpHost, smtpPort: Number(og('port')) || 465, smtpSecure: og('socketType') === 'SSL' });
    }
    return result;
  } catch {
    return null;
  }
}

async function detect(email) {
  const domain = String(email || '').trim().toLowerCase().split('@')[1];
  if (!domain || !HOST_RE.test(domain)) throw new Error('Adresse e-mail invalide.');

  if (GOOGLE.includes(domain)) return { provider: 'gmail', name: 'Gmail', domain };
  if (MICROSOFT.includes(domain)) return { provider: 'outlook', name: 'Outlook / Hotmail', domain };
  if (IMAP_KNOWN[domain]) return { provider: 'imap', port: 993, secure: true, ...IMAP_KNOWN[domain], domain };

  let mx = [];
  try {
    mx = (await withTimeout(dns.resolveMx(domain), 6000)).sort((a, b) => a.priority - b.priority).map((r) => r.exchange.toLowerCase());
  } catch { /* pas d'enregistrement MX ou pas de connexion */ }

  for (const host of mx) {
    const hit = MX_HOSTS.find((h) => h.match.test(host));
    if (hit) {
      const r = { port: 993, secure: true, ...hit.result, domain };
      if (r.provider === 'imap' && !r.host) Object.assign(r, (await lookupIspdb(domain)) || { host: null });
      return r;
    }
  }

  // Annuaire Thunderbird : d'abord le domaine, puis le domaine de l'hébergeur du MX.
  const fromDomain = await lookupIspdb(domain);
  if (fromDomain) return { ...fromDomain, domain };
  if (mx[0]) {
    const mxBase = mx[0].split('.').slice(-2).join('.');
    const fromMx = await lookupIspdb(mxBase);
    if (fromMx) return { ...fromMx, domain };
  }

  return { provider: 'imap', name: null, host: null, port: 993, secure: true, unknown: true, domain };
}

module.exports = { detect };
