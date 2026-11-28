// Connexion Outlook / Microsoft 365 par OAuth2 ("code d'appareil").
// Microsoft n'accepte plus les mots de passe simples en IMAP : l'utilisateur ouvre
// une page Microsoft, saisit un code et autorise l'application.
// Nécessite un "ID client" obtenu en inscrivant l'application dans Microsoft Entra (voir README).

const SCOPE = 'https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access';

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

// Connexion « en un clic » : une fenêtre affiche la page de connexion Microsoft,
// puis l'application récupère le code d'autorisation (flux « code + PKCE »).
// Nécessite, dans l'inscription Microsoft Entra, l'URI de redirection
// « http://localhost » de type « Applications mobiles et de bureau ».
const REDIRECT = 'http://localhost';
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function interactiveLogin({ clientId, tenant, loginHint, parent }) {
  const { BrowserWindow, session } = require('electron');
  const crypto = require('crypto');
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));
  const params = new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: REDIRECT, response_mode: 'query', scope: SCOPE,
    code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'select_account',
  });
  if (loginHint) params.set('login_hint', loginHint);

  return new Promise((resolve, reject) => {
    // Session vierge à chaque fois : on ne garde aucun cookie Microsoft dans l'application.
    const part = session.fromPartition(`oauth-ms-${Date.now()}`);
    const win = new BrowserWindow({
      parent, modal: !!parent, width: 520, height: 720, autoHideMenuBar: true, title: 'Connexion Microsoft',
      webPreferences: { session: part, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    let done = false;
    const finish = (err, code) => {
      if (done) return;
      done = true;
      if (!win.isDestroyed()) win.close();
      if (err) reject(err); else resolve(code);
    };
    const inspect = (e, url) => {
      let u;
      try { u = new URL(url); } catch { return; }
      if (u.protocol !== 'http:' || u.hostname !== 'localhost') return;
      if (e && e.preventDefault) e.preventDefault();
      if (u.searchParams.get('state') !== state) return finish(new Error('Réponse Microsoft inattendue, recommencez.'));
      const error = u.searchParams.get('error');
      if (error) {
        const desc = u.searchParams.get('error_description') || error;
        if (error === 'access_denied') return finish(new Error('Connexion annulée : l\'accès n\'a pas été accepté.'));
        return finish(new Error(desc.split(/\r?\n/)[0]));
      }
      finish(null, u.searchParams.get('code'));
    };
    win.webContents.on('will-redirect', inspect);
    win.webContents.on('will-navigate', inspect);
    win.webContents.on('did-start-navigation', (e) => inspect(null, e.url));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.on('closed', () => finish(new Error('Fenêtre de connexion fermée avant la fin.')));
    win.loadURL(`${base(tenant)}/authorize?${params}`);
  }).then(async (code) => {
    const { ok, json } = await post(`${base(tenant)}/token`, {
      grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: REDIRECT, code_verifier: verifier, scope: SCOPE,
    });
    if (!ok) throw new Error(json.error_description?.split(/\r?\n/)[0] || json.error || 'Échec de la connexion Microsoft');
    return json; // { access_token, refresh_token, expires_in }
  });
}

module.exports = { startDeviceCode, pollDeviceCode, refreshToken, interactiveLogin };
