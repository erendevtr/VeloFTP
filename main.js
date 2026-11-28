const { app, BrowserWindow, ipcMain, dialog, Menu, safeStorage } = require('electron');
const path = require('path');
const fsp = require('fs/promises');
const os = require('os');
const SftpClient = require('ssh2-sftp-client');

let win = null;
let sftp = null;
let editorDirty = false; // renderer'dan gelen "kaydedilmemiş değişiklik var" bilgisi
let forceClose = false;

const profilesFile = () => path.join(app.getPath('userData'), 'profiles.json');
const knownHostsFile = () => path.join(app.getPath('userData'), 'known_hosts.json');

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    backgroundColor: '#1e1f22',
    title: 'VeloFTP',
    frame: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('maximize', () => send('win:state', true));
  win.on('unmaximize', () => send('win:state', false));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('close', (e) => {
    if (!forceClose && editorDirty) {
      e.preventDefault();
      send('app:confirmClose');
    }
  });
  win.on('closed', () => {
    win = null;
  });
}

Menu.setApplicationMenu(null);

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', async () => {
  await closeSftp();
  if (process.platform !== 'darwin') app.quit();
});

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}

async function closeSftp() {
  if (sftp) {
    try {
      await sftp.end();
    } catch (_) {
      /* bağlantı zaten kapanmış olabilir */
    }
    sftp = null;
  }
}

function requireSftp() {
  if (!sftp) throw new Error('Sunucuya bağlı değil');
  return sftp;
}

/* ---------------- Known hosts (TOFU) ---------------- */

async function loadKnownHosts() {
  try {
    return JSON.parse(await fsp.readFile(knownHostsFile(), 'utf8'));
  } catch (_) {
    return {};
  }
}

async function saveKnownHosts(map) {
  await fsp.writeFile(knownHostsFile(), JSON.stringify(map, null, 2), 'utf8');
}

/* ---------------- Yardımcılar (uzak / yerel) ---------------- */

async function mkdirSafe(client, dir) {
  if (!(await client.exists(dir))) {
    await client.mkdir(dir, true);
  }
}

async function uploadDir(client, src, dst, progress) {
  await mkdirSafe(client, dst);
  const items = await fsp.readdir(src, { withFileTypes: true });
  for (const item of items) {
    const s = path.join(src, item.name);
    const t = path.posix.join(dst, item.name);
    let isDir = item.isDirectory();
    let isFile = item.isFile();
    if (item.isSymbolicLink()) {
      const st = await fsp.stat(s).catch(() => null);
      isDir = !!st && st.isDirectory();
      isFile = !!st && st.isFile();
    }
    if (isDir) {
      await uploadDir(client, s, t, progress);
    } else if (isFile) {
      await client.fastPut(s, t, { step: progress });
    }
  }
}

async function downloadDir(client, src, dst, progress) {
  await fsp.mkdir(dst, { recursive: true });
  const items = await client.list(src);
  for (const item of items) {
    const s = path.posix.join(src, item.name);
    const t = path.join(dst, item.name);
    let type = item.type;
    if (type === 'l') {
      // Sembolik linki hedefine göre işle
      const target = await client.stat(s).catch(() => null);
      if (target) type = target.isDirectory ? 'd' : '-';
    }
    if (type === 'd') {
      await downloadDir(client, s, t, progress);
    } else if (type === '-') {
      await client.fastGet(s, t, { step: progress });
    }
  }
}

/* ---------------- SFTP bağlantısı ---------------- */

/*
  Dönüş değerleri:
  - { ok: true, home }                       bağlantı kuruldu
  - { ok: false, hostKey: { status, fingerprint, previous } }
        status: 'unknown' (ilk kez görülen sunucu) veya 'changed' (kayıtlı anahtarla uyuşmuyor)
        Kullanıcı onaylarsa cfg.trustFingerprint ile tekrar çağrılır.
*/
ipcMain.handle('sftp:connect', async (_e, cfg) => {
  await closeSftp();

  const port = Number(cfg.port) || 22;
  const hostId = `${cfg.host}:${port}`;
  const known = await loadKnownHosts();
  const storedFp = known[hostId] || null;

  let presentedFp = null;
  let hostRejected = false;

  const client = new SftpClient();
  const options = {
    host: cfg.host,
    port,
    username: cfg.username,
    readyTimeout: 15000,
    retries: 0,
    hostHash: 'sha256',
    // ssh2 bu fonksiyonu sunucunun anahtar parmak izi (hex) ile çağırır.
    hostVerifier: (fp) => {
      presentedFp = fp;
      const trusted =
        (storedFp !== null && fp === storedFp) ||
        (!!cfg.trustFingerprint && cfg.trustFingerprint === fp);
      if (!trusted) hostRejected = true;
      return trusted;
    },
  };

  try {
    if (cfg.authType === 'key') {
      options.privateKey = await fsp.readFile(cfg.keyPath);
      if (cfg.passphrase) options.passphrase = cfg.passphrase;
    } else {
      options.password = cfg.password;
    }
    await client.connect(options);
  } catch (err) {
    try { await client.end(); } catch (_) { /* yok say */ }
    if (hostRejected) {
      return {
        ok: false,
        hostKey: {
          status: storedFp ? 'changed' : 'unknown',
          fingerprint: presentedFp,
          previous: storedFp,
        },
      };
    }
    throw err;
  }

  // Doğrulama geçti: yeni veya değişmiş anahtarı kalıcı olarak kaydet.
  if (presentedFp && known[hostId] !== presentedFp) {
    known[hostId] = presentedFp;
    await saveKnownHosts(known);
  }

  client.on('error', () => {});
  client.on('close', () => {
    if (sftp === client) sftp = null;
    send('sftp:disconnected');
  });

  sftp = client;
  const home = await client.cwd();
  return { ok: true, home };
});

ipcMain.handle('sftp:disconnect', async () => {
  await closeSftp();
  return true;
});

ipcMain.handle('sftp:list', async (_e, dir) => {
  const items = await requireSftp().list(dir);
  return items.map((f) => ({
    name: f.name,
    type: f.type === 'd' ? 'dir' : f.type === 'l' ? 'link' : 'file',
    size: f.size,
    modify: f.modifyTime,
  }));
});

ipcMain.handle('sftp:mkdir', async (_e, p) => {
  return requireSftp().mkdir(p, false);
});

ipcMain.handle('sftp:delete', async (_e, p) => {
  const c = requireSftp();
  const type = await c.exists(p);
  if (type === 'd') return c.rmdir(p, true);
  return c.delete(p);
});

ipcMain.handle('sftp:rename', async (_e, from, to) => {
  return requireSftp().rename(from, to);
});

ipcMain.handle('sftp:upload', async (_e, id, src, dst) => {
  const c = requireSftp();
  const st = await fsp.stat(src);
  const progress = (transferred, _chunk, total) =>
    send('transfer:progress', { id, transferred, total });

  if (st.isDirectory()) {
    await uploadDir(c, src, dst, progress);
  } else {
    await c.fastPut(src, dst, { step: progress });
  }
  return true;
});

ipcMain.handle('sftp:download', async (_e, id, src, dst) => {
  const c = requireSftp();
  const progress = (transferred, _chunk, total) =>
    send('transfer:progress', { id, transferred, total });

  if ((await c.exists(src)) === 'd') {
    await downloadDir(c, src, dst, progress);
  } else {
    await c.fastGet(src, dst, { step: progress });
  }
  return true;
});

/* ---------------- Pencere kontrolleri (özel başlık çubuğu) ---------------- */

ipcMain.on('win:minimize', () => win && win.minimize());
ipcMain.on('win:maximize', () => {
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on('win:close', () => win && win.close());
ipcMain.on('app:setDirty', (_e, v) => { editorDirty = !!v; });
ipcMain.on('app:forceClose', () => {
  forceClose = true;
  if (win) win.close();
});

/* ---------------- Yerel dosya işlemleri ---------------- */

ipcMain.handle('local:home', () => os.homedir());

ipcMain.handle('local:parent', (_e, p) => path.dirname(p));

ipcMain.handle('local:list', async (_e, dir) => {
  const items = await fsp.readdir(dir, { withFileTypes: true });
  const out = [];
  for (const d of items) {
    const full = path.join(dir, d.name);
    try {
      const st = await fsp.stat(full);
      out.push({
        name: d.name,
        path: full,
        isDir: st.isDirectory(),
        size: st.size,
        modify: st.mtimeMs,
      });
    } catch (_) {
      /* erişilemeyen öğeleri atla */
    }
  }
  return out;
});

ipcMain.handle('local:mkdir', (_e, p) => fsp.mkdir(p));

ipcMain.handle('local:delete', (_e, p) =>
  fsp.rm(p, { recursive: true, force: true })
);

ipcMain.handle('local:rename', (_e, from, to) => fsp.rename(from, to));

/* ---------------- Metin dosyası düzenleme ---------------- */

const MAX_EDIT_BYTES = 50 * 1024 * 1024;

function toText(buf) {
  if (buf.includes(0)) throw new Error('İkili dosya metin olarak düzenlenemez');
  return buf.toString('utf8');
}

ipcMain.handle('local:stat', async (_e, p) => {
  const st = await fsp.stat(p);
  return { mtime: st.mtimeMs, size: st.size };
});

ipcMain.handle('local:readText', async (_e, p) => {
  const st = await fsp.stat(p);
  if (st.size > MAX_EDIT_BYTES) throw new Error('Dosya 50 MB üstü, düzenlenemez');
  return { text: toText(await fsp.readFile(p)), mtime: st.mtimeMs };
});

ipcMain.handle('local:writeText', (_e, p, text) =>
  fsp.writeFile(p, text, 'utf8')
);

ipcMain.handle('sftp:stat', async (_e, p) => {
  const st = await requireSftp().stat(p);
  return { mtime: st.modifyTime, size: st.size };
});

ipcMain.handle('sftp:readText', async (_e, p) => {
  const c = requireSftp();
  const st = await c.stat(p);
  if (st.size > MAX_EDIT_BYTES) throw new Error('Dosya 50 MB üstü, düzenlenemez');
  return { text: toText(await c.get(p)), mtime: st.modifyTime };
});

ipcMain.handle('sftp:writeText', async (_e, p, text) => {
  await requireSftp().put(Buffer.from(text, 'utf8'), p);
  return true;
});

/* ---------------- Dosya seçici ve profiller ---------------- */

ipcMain.handle('dialog:pickKey', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'showHiddenFiles'],
    title: 'Özel anahtar dosyasını seçin',
  });
  return r.canceled ? null : r.filePaths[0];
});

async function readProfilesRaw() {
  try {
    return JSON.parse(await fsp.readFile(profilesFile(), 'utf8'));
  } catch (_) {
    return [];
  }
}

// Şifreler işletim sisteminin şifreleme anahtarıyla şifrelenip ayrı bir alanda saklanır
ipcMain.handle('profiles:load', async () => {
  const list = await readProfilesRaw();
  return list.map(({ pwEnc, ...rest }) => ({ ...rest, remembered: !!pwEnc }));
});

ipcMain.handle('profiles:save', async (_e, list) => {
  const old = await readProfilesRaw();
  const out = list.map((p) => {
    const { password, remembered, ...rest } = p;
    if (!remembered) return rest;
    if (password) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Bu sistemde şifreler güvenli biçimde saklanamıyor');
      }
      return { ...rest, pwEnc: safeStorage.encryptString(password).toString('base64') };
    }
    const prev = old.find((o) => o.name === p.name);
    return prev && prev.pwEnc ? { ...rest, pwEnc: prev.pwEnc } : rest;
  });
  await fsp.writeFile(profilesFile(), JSON.stringify(out, null, 2), 'utf8');
  return true;
});

ipcMain.handle('profiles:secret', async (_e, name) => {
  const p = (await readProfilesRaw()).find((o) => o.name === name);
  if (!p || !p.pwEnc) return null;
  return safeStorage.decryptString(Buffer.from(p.pwEnc, 'base64'));
});
