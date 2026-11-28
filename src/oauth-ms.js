// Connexion Outlook / Microsoft 365 par OAuth2 ("code d'appareil").
// Microsoft n'accepte plus les mots de passe simples en IMAP : l'utilisateur ouvre
// une page Microsoft, saisit un code et autorise l'application.
// Nécessite un "ID client" obtenu en inscrivant l'application dans Microsoft Entra (voir README).

const SCOPE = 'https://outlook.office.com/IMAP.AccessAsUser.All offline_access';

function base(tenant) {
  return `https://login.microsoftonline.com/${encodeURIComponent(tenant || 'common')}/oauth2/v2.0`;
}

async function post(url, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, json };
}

async function startDeviceCode({ clientId, tenant }) {
  const { ok, json } = await post(`${base(tenant)}/devicecode`, { client_id: clientId, scope: SCOPE });
  if (!ok) throw new Error(json.error_description || json.error || 'Échec de la demande de code Microsoft');
  return json; // { device_code, user_code, verification_uri, expires_in, interval, message }
}

async function pollDeviceCode({ clientId, tenant, deviceCode, interval, expiresIn }) {
  const deadline = Date.now() + (expiresIn || 900) * 1000;
  let wait = (interval || 5) * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, wait));
    const { ok, json } = await post(`${base(tenant)}/token`, {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      client_id: clientId,
      device_code: deviceCode,
    });
    if (ok) return json;
    if (json.error === 'authorization_pending') continue;
    if (json.error === 'slow_down') { wait += 5000; continue; }
    throw new Error(json.error_description || json.error || 'Autorisation refusée');
  }
  throw new Error('Le code a expiré, recommencez la connexion.');
}

async function refreshToken({ clientId, tenant, refreshToken: rt }) {
  const { ok, json } = await post(`${base(tenant)}/token`, {
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: rt,
    scope: SCOPE,
  });
  if (!ok) throw new Error(json.error_description || json.error || 'Session Microsoft expirée, reconnectez le compte.');
  return json; // { access_token, refresh_token, expires_in }
}

module.exports = { startDeviceCode, pollDeviceCode, refreshToken };
