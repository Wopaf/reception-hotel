// Mises à jour automatiques depuis les « Releases » GitHub (electron-updater).
// La nouvelle version est téléchargée en arrière-plan ; l'installation se fait
// quand l'utilisateur clique sur « Installer et redémarrer » (ou à la fermeture de l'app).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const CHECK_EVERY_MS = 15 * 60 * 1000; // toutes les 15 minutes

function normalizeNotes(notes) {
  if (!notes) return '';
  if (Array.isArray(notes)) return notes.map((n) => `<h3>Version ${n.version}</h3>${n.note || ''}`).join('');
  return String(notes);
}

// Notes de la version installée : release-notes.md est embarqué dans l'application (lisible sans internet).
// Conversion simple du Markdown utilisé dans ce fichier : titres, listes, gras et paragraphes.
function installedNotes() {
  let md = '';
  try { md = fs.readFileSync(path.join(__dirname, '..', 'release-notes.md'), 'utf8'); } catch (_) { return ''; }
  const inline = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  let html = '';
  let inList = false;
  for (const line of md.split(/\r?\n/)) {
    const item = line.match(/^\s*[-*]\s+(.*)/);
    if (!!item !== inList && (item || line.trim())) { html += item ? '<ul>' : '</ul>'; inList = !!item; }
    const title = line.match(/^#{1,4}\s+(.*)/);
    if (item) html += `<li>${inline(item[1])}</li>`;
    else if (title) html += `<h3>${inline(title[1])}</h3>`;
    else if (line.trim()) html += `<p>${inline(line.trim())}</p>`;
  }
  return html + (inList ? '</ul>' : '');
}

function createUpdater({ emit, store }) {
  const state = { status: 'idle', current: app.getVersion(), version: null, notes: '', percent: 0, error: '' };
  const set = (patch) => {
    Object.assign(state, patch);
    emit('update:state', { ...state });
  };

  if (!app.isPackaged) {
    set({ status: 'dev' });
    return { state: () => ({ ...state }), check: async () => state, install: () => {} };
  }

  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;

  autoUpdater.on('checking-for-update', () => {
    if (!['downloading', 'ready'].includes(state.status)) set({ status: 'checking', error: '' });
  });
  autoUpdater.on('update-not-available', () => set({ status: 'none', lastCheck: new Date().toISOString() }));
  autoUpdater.on('update-available', (info) => set({
    status: 'downloading', version: info.version, notes: normalizeNotes(info.releaseNotes), percent: 0,
    releaseDate: info.releaseDate, lastCheck: new Date().toISOString(),
  }));
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent || 0) }));
  autoUpdater.on('update-downloaded', (info) => {
    const notes = normalizeNotes(info.releaseNotes) || state.notes;
    set({ status: 'ready', version: info.version, notes, percent: 100 });
    // Mémorisé pour afficher « Quoi de neuf » au premier lancement de la nouvelle version.
    store.data.settings.pendingUpdate = { version: info.version, notes };
    store.save();
  });
  autoUpdater.on('error', (err) => {
    if (state.status === 'ready') return;
    set({ status: 'error', error: err?.message?.split('\n')[0] || String(err) });
  });

  const check = async () => {
    try { await autoUpdater.checkForUpdates(); } catch (err) { set({ status: 'error', error: err.message.split('\n')[0] }); }
    return { ...state };
  };

  setTimeout(check, 15000);
  // Vérification régulière, sauf si une mise à jour est déjà en téléchargement ou prête à installer.
  setInterval(() => { if (!['checking', 'downloading', 'ready'].includes(state.status)) check(); }, CHECK_EVERY_MS);

  return {
    state: () => ({ ...state }),
    check,
    install: () => { if (state.status === 'ready') autoUpdater.quitAndInstall(false, true); },
  };
}

module.exports = { createUpdater, installedNotes };
