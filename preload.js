const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('velo', {
  // Pencere kontrolleri
  winMinimize: () => ipcRenderer.send('win:minimize'),
  winMaximize: () => ipcRenderer.send('win:maximize'),
  winClose: () => ipcRenderer.send('win:close'),

  // Bağlantı
  connect: (cfg) => ipcRenderer.invoke('sftp:connect', cfg),
  disconnect: () => ipcRenderer.invoke('sftp:disconnect'),

  // Uzak işlemler
  remoteList: (dir) => ipcRenderer.invoke('sftp:list', dir),
  remoteMkdir: (p) => ipcRenderer.invoke('sftp:mkdir', p),
  remoteDelete: (p) => ipcRenderer.invoke('sftp:delete', p),
  remoteRename: (from, to) => ipcRenderer.invoke('sftp:rename', from, to),
  upload: (id, src, dst) => ipcRenderer.invoke('sftp:upload', id, src, dst),
  download: (id, src, dst) => ipcRenderer.invoke('sftp:download', id, src, dst),

  // Yerel işlemler
  localHome: () => ipcRenderer.invoke('local:home'),
  localParent: (p) => ipcRenderer.invoke('local:parent', p),
  localList: (dir) => ipcRenderer.invoke('local:list', dir),
  localMkdir: (p) => ipcRenderer.invoke('local:mkdir', p),
  localDelete: (p) => ipcRenderer.invoke('local:delete', p),
  localRename: (from, to) => ipcRenderer.invoke('local:rename', from, to),

  // Metin dosyası düzenleme
  localReadText: (p) => ipcRenderer.invoke('local:readText', p),
  localWriteText: (p, text) => ipcRenderer.invoke('local:writeText', p, text),
  remoteReadText: (p) => ipcRenderer.invoke('sftp:readText', p),
  remoteWriteText: (p, text) => ipcRenderer.invoke('sftp:writeText', p, text),
  localStat: (p) => ipcRenderer.invoke('local:stat', p),
  remoteStat: (p) => ipcRenderer.invoke('sftp:stat', p),

  // Kapatma koruması
  setDirty: (v) => ipcRenderer.send('app:setDirty', v),
  forceClose: () => ipcRenderer.send('app:forceClose'),
  onConfirmClose: (cb) => ipcRenderer.on('app:confirmClose', () => cb()),

  // Yardımcılar
  pickKey: () => ipcRenderer.invoke('dialog:pickKey'),
  loadProfiles: () => ipcRenderer.invoke('profiles:load'),
  saveProfiles: (list) => ipcRenderer.invoke('profiles:save', list),
  profileSecret: (name) => ipcRenderer.invoke('profiles:secret', name),

  // Olaylar
  onProgress: (cb) =>
    ipcRenderer.on('transfer:progress', (_e, data) => cb(data)),
  onDisconnected: (cb) => ipcRenderer.on('sftp:disconnected', () => cb()),
  onWindowState: (cb) =>
    ipcRenderer.on('win:state', (_e, maximized) => cb(maximized)),
});
