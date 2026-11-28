const $ = (sel) => document.querySelector(sel);
const api = window.velo;

// Başlangıçtan itibaren tüm hataları günlükte göster
window.addEventListener('error', (e) => {
  const el = document.getElementById('log');
  if (el) el.insertAdjacentHTML('beforeend', `<div class="log-line err">Hata: ${e.message}</div>`);
});
window.addEventListener('unhandledrejection', (e) => {
  const el = document.getElementById('log');
  if (el) el.insertAdjacentHTML('beforeend', `<div class="log-line err">İşlem hatası: ${e.reason?.message || e.reason}</div>`);
});

if (!api) {
  document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById('log');
    if (el) el.insertAdjacentHTML('beforeend', '<div class="log-line err">Köprü (preload) yüklenemedi. Uygulamayı kapatıp npm start ile yeniden başlatın.</div>');
  });
}

const state = {
  connected: false,
  focus: 'local',
  local: { path: '', entries: [], sel: new Set(), sort: { key: 'name', dir: 1 }, filter: '' },
  remote: { path: '/', entries: [], sel: new Set(), sort: { key: 'name', dir: 1 }, filter: '' },
};

let nextTransferId = 1;
const transferEls = new Map();
let profiles = [];
let activeProfile = null;

/* ---------------- Yardımcılar ---------------- */

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

function fmtSize(n) {
  if (n == null || isNaN(n)) return '';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
  return `${n.toFixed(1)} ${units[i]}`;
}

const fmtDate = (t) => (t ? new Date(t).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '');

function log(msg, cls = '') {
  const box = $('#log');
  const el = document.createElement('div');
  el.className = `log-line ${cls}`;
  el.textContent = `[${new Date().toLocaleTimeString('tr-TR')}] ${msg}`;
  box.appendChild(el);
  box.scrollTop = box.scrollHeight;
}

const sepOf = (p) => (p.includes('\\') ? '\\' : '/');
const joinLocal = (dir, name) => (dir.endsWith(sepOf(dir)) ? dir + name : dir + sepOf(dir) + name);
const joinRemote = (dir, name) => (dir.endsWith('/') ? dir : dir + '/') + name;

function setStatus(text, on = false) {
  const el = $('#status');
  el.textContent = text;
  el.className = 'status' + (on ? ' on' : '');
}

/* Electron, window.prompt / confirm desteklemez; bu yüzden kendi modalımızı kullanıyoruz.
   input null ise onay penceresi (true/false), değilse metin girişi (string/null) döner. */
function openModal({ title, msg = '', input = null }) {
  return new Promise((resolve) => {
    const ov = $('#modal');
    const inp = $('#modal-input');
    const okBtn = $('#modal-ok');
    const cancelBtn = $('#modal-cancel');
    $('#modal-title').textContent = title;
    $('#modal-msg').textContent = msg;
    inp.classList.toggle('hidden', input === null);
    inp.value = input ?? '';
    ov.classList.remove('hidden');
    if (input !== null) { inp.focus(); inp.select(); } else { okBtn.focus(); }

    const ok = () => finish(input !== null ? inp.value.trim() || null : true);
    const cancel = () => finish(input !== null ? null : false);

    // Tek dinleyici: hem metin girişinde hem onay penceresinde Enter/Esc çalışır
    const onKey = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); ok(); }
      else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    };

    function finish(val) {
      ov.removeEventListener('keydown', onKey);
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      ov.classList.add('hidden');
      resolve(val);
    }

    ov.addEventListener('keydown', onKey);
    okBtn.onclick = ok;
    cancelBtn.onclick = cancel;
  });
}

/* ---------------- Panel render & gezinme ---------------- */

function visibleEntries(side) {
  const st = state[side];
  const showHidden = $('#showHidden').checked;
  const q = st.filter.trim().toLowerCase();
  const list = st.entries.filter(
    (e) => (showHidden || !e.name.startsWith('.')) && (!q || e.name.toLowerCase().includes(q))
  );
  const { key, dir } = st.sort;
  list.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1; // klasörler her zaman üstte
    let r;
    if (key === 'size') r = (a.size || 0) - (b.size || 0);
    else if (key === 'modify') r = (a.modify || 0) - (b.modify || 0);
    else r = a.name.localeCompare(b.name, 'tr', { sensitivity: 'base' });
    return r * dir;
  });
  return list;
}

function updateSortHeaders(side) {
  const st = state[side];
  document.querySelectorAll(`.pane[data-side="${side}"] th[data-key]`).forEach((th) => {
    th.dataset.label ??= th.textContent;
    const on = th.dataset.key === st.sort.key;
    th.textContent = th.dataset.label + (on ? (st.sort.dir > 0 ? ' ▲' : ' ▼') : '');
  });
}

function renderPane(side) {
  const st = state[side];
  $(`#${side}-path`).value = st.path;
  const body = $(`#${side}-body`);
  body.innerHTML = '';

  for (const e of visibleEntries(side)) {
    const tr = document.createElement('tr');
    tr.draggable = true;
    if (st.sel.has(e.name)) tr.classList.add('sel');
    const icon = e.isDir ? '📁' : e.type === 'link' ? '🔗' : '📄';
    tr.innerHTML = `
      <td class="name">${icon} ${esc(e.name)}</td>
      <td class="num">${e.isDir ? '' : fmtSize(e.size)}</td>
      <td>${fmtDate(e.modify)}</td>`;
    tr.onclick = (ev) => select(side, e.name, ev);
    tr.ondblclick = () => {
      if (e.isDir) navigate(side, e.path);
      else openEditor(side, e);
    };
    tr.ondragstart = (ev) => {
      // Sürüklenen satır seçili değilse yalnızca onu seç
      if (!st.sel.has(e.name)) {
        st.sel = new Set([e.name]);
        body.querySelectorAll('tr').forEach((r) => r.classList.remove('sel'));
        tr.classList.add('sel');
      }
      ev.dataTransfer.setData('application/x-velo', side);
      ev.dataTransfer.effectAllowed = 'copy';
    };
    body.appendChild(tr);
  }
  updateSortHeaders(side);
}

function select(side, name, ev) {
  const st = state[side];
  if (ev.ctrlKey || ev.metaKey) {
    st.sel.has(name) ? st.sel.delete(name) : st.sel.add(name);
  } else {
    st.sel.clear();
    st.sel.add(name);
  }
  renderPane(side);
}

function getSelected(side) {
  return state[side].entries.filter((e) => state[side].sel.has(e.name));
}

async function loadLocal(p) {
  try {
    const entries = await api.localList(p);
    Object.assign(state.local, { path: p, entries, sel: new Set() });
    renderPane('local');
  } catch (e) {
    log(`Yerel klasör açılamadı: ${e.message}`, 'err');
  }
}

async function loadRemote(p) {
  if (!state.connected) return log('Önce sunucuya bağlanın', 'err');
  try {
    const list = await api.remoteList(p);
    const entries = list.map((f) => ({
      name: f.name,
      type: f.type,
      isDir: f.type === 'dir',
      size: f.size,
      modify: f.modify,
      path: joinRemote(p, f.name),
    }));
    Object.assign(state.remote, { path: p, entries, sel: new Set() });
    renderPane('remote');
  } catch (e) {
    log(`Uzak klasör açılamadı: ${e.message}`, 'err');
  }
}

function navigate(side, p) {
  return side === 'local' ? loadLocal(p) : loadRemote(p);
}

async function goUp(side) {
  if (side === 'local') {
    const parent = await api.localParent(state.local.path);
    return loadLocal(parent);
  }
  const parts = state.remote.path.split('/').filter(Boolean);
  parts.pop();
  return loadRemote('/' + parts.join('/'));
}

function refresh(side) {
  return side === 'local' ? loadLocal(state.local.path) : loadRemote(state.remote.path);
}

/* ---------------- Dosya işlemleri (panel düğmeleri) ---------------- */

async function mkdir(side) {
  if (side === 'remote' && !state.connected) return log('Önce sunucuya bağlanın', 'err');
  const name = await openModal({ title: 'Yeni klasör', msg: 'Klasör adı:', input: '' });
  if (!name) return;
  try {
    if (side === 'local') await api.localMkdir(joinLocal(state.local.path, name));
    else await api.remoteMkdir(joinRemote(state.remote.path, name));
    log(`Klasör oluşturuldu: ${name}`, 'ok');
    refresh(side);
  } catch (e) {
    log(`Klasör oluşturulamadı: ${e.message}`, 'err');
  }
}

async function rename(side) {
  const items = getSelected(side);
  if (items.length !== 1) return log('Yeniden adlandırmak için tek bir öğe seçin', 'err');
  const it = items[0];
  const newName = await openModal({ title: 'Yeniden adlandır', msg: 'Yeni ad:', input: it.name });
  if (!newName || newName === it.name) return;
  try {
    if (side === 'local') {
      const dir = state.local.path;
      await api.localRename(it.path, joinLocal(dir, newName));
    } else {
      const dir = state.remote.path;
      await api.remoteRename(it.path, joinRemote(dir, newName));
    }
    log(`Yeniden adlandırıldı: ${it.name} → ${newName}`, 'ok');
    refresh(side);
  } catch (e) {
    log(`Yeniden adlandırma hatası: ${e.message}`, 'err');
  }
}

async function del(side) {
  const items = getSelected(side);
  if (!items.length) return log('Silmek için öğe seçin', 'err');
  const ok = await openModal({
    title: 'Silme onayı',
    msg: `${items.length} öğe kalıcı olarak silinecek. Emin misiniz?`,
  });
  if (!ok) return;
  for (const it of items) {
    try {
      if (side === 'local') await api.localDelete(it.path);
      else await api.remoteDelete(it.path);
      log(`Silindi: ${it.name}`, 'ok');
    } catch (e) {
      log(`Silinemedi (${it.name}): ${e.message}`, 'err');
    }
  }
  refresh(side);
}

/* ---------------- Kod editörü (sekmeli, CodeMirror) ---------------- */

// ed.tabs: açık dosyalar. Her sekmenin kendi EditorState'i vardır, böylece
// geri al geçmişi ve imleç sekmeler arasında korunur.
const ed = { tabs: [], active: null, view: null };

const sideLabel = (side) => (side === 'local' ? 'Yerel' : 'Uzak');

function statFile(tab) {
  return tab.side === 'local' ? api.localStat(tab.path) : api.remoteStat(tab.path);
}

function readFileText(tab) {
  return tab.side === 'local' ? api.localReadText(tab.path) : api.remoteReadText(tab.path);
}

function writeFileText(tab, text) {
  return tab.side === 'local'
    ? api.localWriteText(tab.path, text)
    : api.remoteWriteText(tab.path, text);
}

function currentDoc(tab) {
  const st = tab === ed.active ? ed.view.state : tab.state;
  return st.doc.toString();
}

function anyDirty() {
  return ed.tabs.some((t) => t.dirty);
}

function syncDirtyToMain() {
  api.setDirty(anyDirty());
}

function makeHooks(tab) {
  return {
    onChange: () => {
      if (!tab.dirty) {
        tab.dirty = true;
        renderTabs();
        syncDirtyToMain();
      }
    },
    onCursor: (st) => {
      if (ed.active === tab) updateStatus(st);
    },
    onSave: () => saveTab(tab),
    onClose: () => closeTab(tab),
    onNext: () => cycleTab(1),
  };
}

function renderTabs() {
  const box = $('#editor-tabs');
  box.innerHTML = '';
  for (const t of ed.tabs) {
    const el = document.createElement('div');
    el.className = 'etab' + (t === ed.active ? ' active' : '') + (t.dirty ? ' dirty' : '');
    el.title = `${sideLabel(t.side)} · ${t.path}`;
    el.innerHTML = `<span class="etab-name">${esc(t.name)}</span><button class="etab-x" title="Kapat (Ctrl+W)">×</button>`;
    el.onclick = (e) => {
      if (e.target.classList.contains('etab-x')) closeTab(t);
      else activateTab(t);
    };
    box.appendChild(el);
  }
}

function updateStatus(st) {
  const head = st.selection.main.head;
  const line = st.doc.lineAt(head);
  $('#ed-pos').textContent = `Ln ${line.number}, Col ${head - line.from + 1}`;
  $('#ed-lines').textContent = `${st.doc.lines} satır`;
  $('#ed-lang').textContent = window.CM.langLabel(ed.active ? ed.active.name : '');
  $('#ed-path').textContent = ed.active ? `${sideLabel(ed.active.side)} · ${ed.active.path}` : '';
}

function setExtBanner() {
  $('#editor-ext').classList.toggle('hidden', !(ed.active && ed.active.extChanged));
}

function activateTab(tab) {
  if (ed.active && ed.view) ed.active.state = ed.view.state;
  ed.active = tab;
  if (!ed.view) {
    ed.view = new window.CM.EditorView({ parent: $('#editor-body'), state: tab.state });
  } else {
    ed.view.setState(tab.state);
  }
  renderTabs();
  updateStatus(tab.state);
  setExtBanner();
  ed.view.focus();
}

function cycleTab(dir) {
  if (ed.tabs.length < 2 || !ed.active) return;
  const i = ed.tabs.indexOf(ed.active);
  activateTab(ed.tabs[(i + dir + ed.tabs.length) % ed.tabs.length]);
}

async function openEditor(side, item) {
  if (side === 'remote' && !state.connected) return log('Önce sunucuya bağlanın', 'err');

  const existing = ed.tabs.find((t) => t.side === side && t.path === item.path);
  if (existing) return activateTab(existing);

  try {
    const { text, mtime } = await (side === 'local'
      ? api.localReadText(item.path)
      : api.remoteReadText(item.path));
    const tab = { side, path: item.path, name: item.name, mtime, dirty: false, extChanged: false, extMtime: null, state: null };
    tab.state = window.CM.createState ? window.CM.createState(text, item.name, makeHooks(tab)) : null;
    ed.tabs.push(tab);
    $('#editor').classList.remove('hidden');
    activateTab(tab);
  } catch (e) {
    log(`Dosya açılamadı (${item.name}): ${e.message}`, 'err');
  }
}

async function saveTab(tab) {
  const text = currentDoc(tab);
  try {
    // Kaydetmeden önce dosyanın dışarıda değişip değişmediğine bak
    const cur = await statFile(tab);
    if (tab.mtime != null && cur.mtime !== tab.mtime) {
      const ok = await openModal({
        title: 'Dosya değişmiş',
        msg: `${tab.name} kaydedildikten sonra başka biri tarafından değiştirilmiş. Yine de üzerine yazılsın mı?`,
      });
      if (!ok) return;
    }
    await writeFileText(tab, text);
    const after = await statFile(tab);
    tab.mtime = after.mtime;
    tab.extChanged = false;
    tab.dirty = false;
    renderTabs();
    setExtBanner();
    syncDirtyToMain();
    log(`Kaydedildi: ${tab.name}`, 'ok');
    refresh(tab.side);
  } catch (e) {
    log(`Kaydedilemedi (${tab.name}): ${e.message}`, 'err');
  }
}

async function reloadTab(tab) {
  if (tab.dirty && !(await openModal({
    title: 'Kaydedilmemiş değişiklikler',
    msg: `${tab.name} için yaptığınız değişiklikler silinecek ve dosyanın diskteki hali yüklenecek. Devam edilsin mi?`,
  }))) return;
  try {
    const { text, mtime } = await readFileText(tab);
    const st = tab === ed.active ? ed.view.state : tab.state;
    const changes = { from: 0, to: st.doc.length, insert: text };
    if (tab === ed.active) {
      ed.view.dispatch({ changes });
    } else {
      tab.state = st.update({ changes }).state;
    }
    tab.dirty = false;
    tab.mtime = mtime;
    tab.extChanged = false;
    renderTabs();
    setExtBanner();
    syncDirtyToMain();
    log(`Yeniden yüklendi: ${tab.name}`, 'ok');
  } catch (e) {
    log(`Yeniden yüklenemedi (${tab.name}): ${e.message}`, 'err');
  }
}

async function closeTab(tab) {
  if (tab.dirty && !(await openModal({
    title: 'Kaydedilmemiş değişiklikler',
    msg: `${tab.name} kaydedilmedi. Kapatılsın mı? Değişiklikler silinecek.`,
  }))) return;

  const i = ed.tabs.indexOf(tab);
  ed.tabs.splice(i, 1);
  if (ed.active === tab) {
    ed.active = null;
    const next = ed.tabs[i] || ed.tabs[i - 1];
    if (next) {
      activateTab(next);
    } else {
      ed.view.destroy();
      ed.view = null;
      $('#editor').classList.add('hidden');
    }
  }
  renderTabs();
  syncDirtyToMain();
}

async function closeEditor() {
  // Tüm sekmeleri sırayla kapat; kaydedilmemiş olanlarda onay iste
  while (ed.tabs.length) {
    const before = ed.tabs.length;
    await closeTab(ed.active || ed.tabs[0]);
    if (ed.tabs.length === before) return; // kullanıcı vazgeçti
  }
}

// Aktif sekmenin dış değişikliğini periyodik kontrol et
function startExternalWatch() {
  setInterval(async () => {
    const tab = ed.active;
    if (!tab) return;
    if (tab.side === 'remote' && !state.connected) return;
    try {
      const s = await statFile(tab);
      const changed = tab.mtime != null && s.mtime !== tab.mtime;
      if (changed && !tab.extChanged) {
        tab.extChanged = true;
        tab.extMtime = s.mtime;
      } else if (!changed) {
        tab.extChanged = false;
      }
      setExtBanner();
    } catch (_) { /* bağlantı yoksa sessizce geç */ }
  }, 4000);
}

async function newFile(side) {
  if (side === 'remote' && !state.connected) return log('Önce sunucuya bağlanın', 'err');
  const name = await openModal({ title: 'Yeni dosya', msg: 'Dosya adı:', input: '' });
  if (!name) return;
  const dir = side === 'local' ? state.local.path : state.remote.path;
  const full = side === 'local' ? joinLocal(dir, name) : joinRemote(dir, name);
  try {
    let exists = true;
    try {
      await (side === 'local' ? api.localStat(full) : api.remoteStat(full));
    } catch (_) { exists = false; }
    if (exists) return log(`Bu adda bir öğe zaten var: ${name}`, 'err');
    await writeFileText({ side, path: full }, '');
    await refresh(side);
    await openEditor(side, { name, path: full });
  } catch (e) {
    log(`Dosya oluşturulamadı: ${e.message}`, 'err');
  }
}

function wireEditor() {
  $('#editor-save').onclick = () => ed.active && saveTab(ed.active);
  $('#editor-close').onclick = closeEditor;
  $('#editor-reload').onclick = () => ed.active && reloadTab(ed.active);
  $('#editor-ignore').onclick = () => {
    if (!ed.active) return;
    ed.active.mtime = ed.active.extMtime;
    ed.active.extChanged = false;
    setExtBanner();
  };
  // Kapatma penceresi: kaydedilmemiş değişiklik varsa onay sor
  api.onConfirmClose(async () => {
    const ok = await openModal({
      title: 'Kaydedilmemiş değişiklikler',
      msg: 'Kaydedilmemiş değişiklikler var. Uygulamadan çıkılsın mı?',
    });
    if (ok) api.forceClose();
  });
  startExternalWatch();
}

/* ---------------- Aktarımlar (kuyruk, çakışma, klavye) ---------------- */

const MAX_PARALLEL = 3;
const jobQueue = [];
let runningJobs = 0;
let lastCfg = null; // otomatik yeniden bağlanma için; yalnızca bellekte tutulur

function actBtn(txt, title, fn) {
  const b = document.createElement('button');
  b.className = 'btn icon';
  b.textContent = txt;
  b.title = title;
  b.onclick = fn;
  return b;
}

function renderActions(job) {
  const el = transferEls.get(job.id);
  if (!el) return;
  const box = el.querySelector('.tact');
  box.innerHTML = '';
  if (job.status === 'pending') box.appendChild(actBtn('✕', 'İptal', () => cancelJob(job)));
  if (job.status === 'error') box.appendChild(actBtn('↻', 'Yeniden dene', () => retryJob(job)));
}

function setJobStatus(job, status, text) {
  job.status = status;
  const el = transferEls.get(job.id);
  if (el) {
    el.classList.toggle('ok', status === 'done');
    el.classList.toggle('err', status === 'error');
    el.querySelector('.tstat').textContent = text;
    if (status === 'done') el.querySelector('.bar > div').style.width = '100%';
  }
  renderActions(job);
}

function enqueueJob(job) {
  job.id = nextTransferId++;
  job.status = 'pending';
  const el = document.createElement('div');
  el.className = 'tr';
  el.innerHTML = `
    <span class="tname">${esc(job.label)}</span>
    <div class="bar"><div></div></div>
    <span class="tstat">Bekliyor…</span>
    <span class="tact"></span>`;
  $('#transfers').prepend(el);
  transferEls.set(job.id, el);
  renderActions(job);
  jobQueue.push(job);
  pumpQueue();
}

// En fazla MAX_PARALLEL aktarım aynı anda çalışır
function pumpQueue() {
  while (runningJobs < MAX_PARALLEL && jobQueue.length) {
    const job = jobQueue.shift();
    if (job.status !== 'pending') continue; // iptal edilmiş
    runningJobs++;
    runJob(job).finally(() => {
      runningJobs--;
      pumpQueue();
    });
  }
}

async function runJob(job) {
  job.status = 'running';
  renderActions(job);
  try {
    if (job.kind === 'upload') await api.upload(job.id, job.src, job.dst);
    else await api.download(job.id, job.src, job.dst);
    setJobStatus(job, 'done', 'Tamamlandı');
    log(`${job.name} ${job.kind === 'upload' ? 'yüklendi' : 'indirildi'}`, 'ok');
  } catch (e) {
    setJobStatus(job, 'error', 'Hata');
    log(`${job.name}: ${e.message}`, 'err');
  } finally {
    const side = job.kind === 'upload' ? 'remote' : 'local';
    if (side === 'local' || state.connected) refresh(side);
  }
}

function cancelJob(job) {
  if (job.status !== 'pending') return; // çalışan aktarım iptal edilemez
  setJobStatus(job, 'cancelled', 'İptal edildi');
  log(`İptal edildi: ${job.name}`);
}

function retryJob(job) {
  enqueueJob({ kind: job.kind, src: job.src, dst: job.dst, name: job.name, label: job.label });
}

/* Seçimli onay penceresi: "Üzerine yaz" / "Yeniden adlandır" / "Atla" */
function openChoice({ title, msg, ok, alt, cancel }) {
  return new Promise((resolve) => {
    const ov = $('#modal');
    const okB = $('#modal-ok');
    const altB = $('#modal-alt');
    const canB = $('#modal-cancel');
    $('#modal-title').textContent = title;
    $('#modal-msg').textContent = msg;
    $('#modal-input').classList.add('hidden');
    okB.textContent = ok;
    altB.textContent = alt;
    altB.classList.remove('hidden');
    canB.textContent = cancel;
    ov.classList.remove('hidden');
    okB.focus();

    const finish = (v) => {
      ov.removeEventListener('keydown', onKey);
      okB.onclick = null;
      altB.onclick = null;
      canB.onclick = null;
      altB.classList.add('hidden');
      okB.textContent = 'Tamam';
      canB.textContent = 'İptal';
      ov.classList.add('hidden');
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); finish('cancel'); }
    };
    ov.addEventListener('keydown', onKey);
    okB.onclick = () => finish('ok');
    altB.onclick = () => finish('alt');
    canB.onclick = () => finish('cancel');
  });
}

async function existsAt(side, p) {
  try {
    await (side === 'local' ? api.localStat(p) : api.remoteStat(p));
    return true;
  } catch (_) {
    return false;
  }
}

// "dosya.txt" → "dosya (1).txt", boş olan ilk ad
async function uniqueName(side, dir, name) {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 1; ; i++) {
    const cand = `${base} (${i})${ext}`;
    const p = side === 'local' ? joinLocal(dir, cand) : joinRemote(dir, cand);
    if (!(await existsAt(side, p))) return cand;
  }
}

async function planTransfer(kind, it) {
  const dstSide = kind === 'upload' ? 'remote' : 'local';
  const dir = kind === 'upload' ? state.remote.path : state.local.path;
  const join = (name) => (dstSide === 'remote' ? joinRemote(dir, name) : joinLocal(dir, name));

  let name = it.name;
  let dst = join(name);
  // Klasörler birleştirilir (üzerine yazma sorulmaz); dosyalarda çakışma sorulur
  if (!it.isDir && (await existsAt(dstSide, dst))) {
    const choice = await openChoice({
      title: 'Dosya zaten var',
      msg: `"${it.name}" hedef klasörde zaten var. Ne yapılsın?`,
      ok: 'Üzerine yaz',
      alt: 'Yeniden adlandır',
      cancel: 'Atla',
    });
    if (choice === 'cancel') return log(`Atlandı: ${it.name}`);
    if (choice === 'alt') {
      name = await uniqueName(dstSide, dir, it.name);
      dst = join(name);
    }
  }
  enqueueJob({
    kind,
    src: it.path,
    dst,
    name,
    label: `${kind === 'upload' ? '↑' : '↓'} ${name}`,
  });
}

async function doUpload() {
  if (!state.connected) return log('Önce sunucuya bağlanın', 'err');
  const items = getSelected('local');
  if (!items.length) return log('Yerel panelde dosya seçin', 'err');
  for (const it of items) await planTransfer('upload', it);
}

async function doDownload() {
  if (!state.connected) return log('Önce sunucuya bağlanın', 'err');
  const items = getSelected('remote');
  if (!items.length) return log('Uzak panelde dosya seçin', 'err');
  for (const it of items) await planTransfer('download', it);
}

/* Kopan bağlantıyı en fazla 3 kez, 3 sn arayla yeniden kur */
async function autoReconnect(cfg) {
  if (!cfg) return;
  for (let i = 1; i <= 3; i++) {
    log(`Yeniden bağlanılıyor (${i}/3)…`);
    await new Promise((r) => setTimeout(r, 3000));
    if (state.connected) return;
    try {
      const res = await api.connect(cfg);
      if (res.ok) {
        setConnUI(true);
        lastCfg = cfg;
        log('Yeniden bağlandı', 'ok');
        await loadRemote(res.home);
        return;
      }
    } catch (_) { /* sonraki denemeye geç */ }
  }
  log('Yeniden bağlanılamadı', 'err');
}

/* Klavye kısayolları: F5 yenile, Delete sil, F2 yeniden adlandır, Enter aç,
   Backspace üst klasör, Ctrl+A tümünü seç. Odak, son tıklanan panele göre. */
function onGlobalKey(e) {
  if (!$('#modal').classList.contains('hidden')) return;
  if (!$('#editor').classList.contains('hidden')) return;
  const tag = e.target.tagName;
  if (['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(tag)) return;

  const side = state.focus;
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'F5') {
    e.preventDefault();
    refresh(side);
  } else if (e.key === 'Delete') {
    e.preventDefault();
    del(side);
  } else if (e.key === 'F2') {
    e.preventDefault();
    rename(side);
  } else if (e.key === 'Backspace') {
    e.preventDefault();
    goUp(side);
  } else if (e.key === 'Enter') {
    const it = getSelected(side)[0];
    if (!it) return;
    e.preventDefault();
    if (it.isDir) navigate(side, it.path);
    else openEditor(side, it);
  } else if (ctrl && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    state[side].sel = new Set(visibleEntries(side).map((x) => x.name));
    renderPane(side);
  }
}

function wireGlobal() {
  $('#showHidden').onchange = () => {
    renderPane('local');
    renderPane('remote');
  };
  document.addEventListener('keydown', onGlobalKey);
}

/* ---------------- Bağlantı ---------------- */

function readForm() {
  return {
    host: $('#host').value.trim(),
    port: $('#port').value,
    username: $('#username').value.trim(),
    authType: $('#authType').value,
    password: $('#password').value,
    keyPath: $('#keyPath').value.trim(),
    passphrase: $('#passphrase').value,
  };
}

function updateAuthUI() {
  const isKey = $('#authType').value === 'key';
  $('#keyRow').classList.toggle('hidden', !isKey);
  $('#password').classList.toggle('hidden', isKey);
}

function setConnUI(on) {
  state.connected = on;
  $('#connectBtn').classList.toggle('hidden', on);
  $('#disconnectBtn').classList.toggle('hidden', !on);
  setStatus(on ? 'Bağlı' : 'Bağlı değil', on);
  if (!on) {
    Object.assign(state.remote, { path: '/', entries: [], sel: new Set() });
    renderPane('remote');
  }
}

// Parmak izini okunabilir biçime getirir: "ab:cd:ef:..."
const fmtFingerprint = (hex) => (hex ? hex.match(/.{1,2}/g).join(':') : '(yok)');

let connecting = false;

async function connect(extra = {}) {
  if (connecting) return;
  const cfg = { ...readForm(), ...extra };
  if (!cfg.host || !cfg.username) return log('Sunucu ve kullanıcı adı gerekli', 'err');
  if (!cfg.password && cfg.authType === 'password' && activeProfile && activeProfile.remembered) {
    cfg.password = (await api.profileSecret(activeProfile.name)) || '';
  }

  connecting = true;
  $('#connectBtn').disabled = true;
  $('#connectBtn').textContent = 'Bağlanıyor…';
  setStatus('Bağlanılıyor…');
  log(`Bağlanılıyor: ${cfg.username}@${cfg.host}:${cfg.port || 22}`);

  let hostKey = null;
  try {
    const res = await api.connect(cfg);
    if (res.ok) {
      setConnUI(true);
      lastCfg = { ...cfg, trustFingerprint: undefined };
      log(`Bağlandı: ${cfg.username}@${cfg.host}`, 'ok');
      await loadRemote(res.home);
    } else {
      setConnUI(false);
      hostKey = res.hostKey;
    }
  } catch (e) {
    setConnUI(false);
    log(`Bağlantı hatası: ${e.message || e}`, 'err');
  } finally {
    connecting = false;
    $('#connectBtn').disabled = false;
    $('#connectBtn').textContent = 'Bağlan';
  }

  // Sunucu anahtarı kararı, meşgul bayrağı kapandıktan sonra alınır.
  if (hostKey) return handleHostKey(hostKey, cfg);
}

/* Sunucu anahtarı kararı: ilk görülen sunucu için onay, değişmiş anahtar için uyarı + çift onay */
async function handleHostKey(hk, cfg) {
  const where = `${cfg.host}:${cfg.port || 22}`;
  const fp = fmtFingerprint(hk.fingerprint);

  if (hk.status === 'unknown') {
    const trust = await openModal({
      title: 'Sunucu anahtarı doğrulama',
      msg: `${where} için ilk bağlantı.\nSunucu parmak izi (SHA-256):\n${fp}\n\nBu anahtara güvenip kaydetmek istiyor musunuz?`,
    });
    if (!trust) return log('Bağlantı iptal edildi: sunucu anahtarı onaylanmadı', 'err');
    return connect({ trustFingerprint: hk.fingerprint });
  }

  // status === 'changed'
  const first = await openModal({
    title: 'UYARI: Sunucu anahtarı değişti',
    msg: `${where} sunucusunun anahtarı kayıtlı olandan farklı.\n\nKayıtlı: ${fmtFingerprint(hk.previous)}\nYeni:    ${fp}\n\nSunucu yeniden kurulmuş olabilir; ancak ortadaki bir saldırgan (MITM) da olabilir. Devam etmek istiyor musunuz?`,
  });
  if (!first) return log('Bağlantı iptal edildi: anahtar değişikliği reddedildi', 'err');

  const second = await openModal({
    title: 'Son onay',
    msg: 'Yeni anahtara güvenmeyi ve eskisini değiştirmeyi onaylıyor musunuz?',
  });
  if (!second) return log('Bağlantı iptal edildi', 'err');
  log(`Sunucu anahtarı güncellendi: ${where}`, 'ok');
  return connect({ trustFingerprint: hk.fingerprint });
}

async function disconnect() {
  lastCfg = null; // kullanıcı kestiyse otomatik yeniden bağlanma yok
  setConnUI(false); // önce durumu güncelle ki kasıtlı kapanış "koptu" sanılmasın
  await api.disconnect();
  log('Bağlantı kesildi');
}

/* ---------------- Profiller (şifre kaydedilmez) ---------------- */

function renderProfiles() {
  const sel = $('#profiles');
  sel.innerHTML = '<option value="">— Kayıtlı profiller —</option>';
  profiles.forEach((p, i) => sel.add(new Option(p.name, i)));
}

function applyProfile(idx) {
  const p = profiles[idx];
  if (!p) return;
  $('#host').value = p.host || '';
  $('#port').value = p.port || '22';
  $('#username').value = p.username || '';
  $('#authType').value = p.authType || 'password';
  $('#keyPath').value = p.keyPath || '';
  $('#profileName').value = p.name || '';
  $('#remember').checked = !!p.remembered;
  activeProfile = p;
  updateAuthUI();
}

async function saveProfile() {
  const cfg = readForm();
  const name = $('#profileName').value.trim() || cfg.host;
  if (!name) return log('Profil için bir ad girin', 'err');
  const remember = $('#remember').checked;
  const entry = {
    name,
    host: cfg.host,
    port: cfg.port,
    username: cfg.username,
    authType: cfg.authType,
    keyPath: cfg.keyPath,
    remembered: remember,
    password: remember ? cfg.password : undefined,
  };
  const idx = profiles.findIndex((p) => p.name === name);
  if (idx >= 0) profiles[idx] = entry;
  else profiles.push(entry);
  await api.saveProfiles(profiles);
  renderProfiles();
  log(`Profil kaydedildi: ${name}`, 'ok');
}

async function deleteProfile() {
  const idx = $('#profiles').value;
  if (idx === '') return;
  const removed = profiles.splice(Number(idx), 1)[0];
  await api.saveProfiles(profiles);
  renderProfiles();
  log(`Profil silindi: ${removed.name}`);
}

/* ---------------- Başlatma ---------------- */

function wirePane(side) {
  const pane = document.querySelector(`.pane[data-side="${side}"]`);
  const st = state[side];
  pane.querySelector('.up').onclick = () => goUp(side);
  pane.querySelector('.refresh').onclick = () => refresh(side);
  pane.querySelector('.mkdir').onclick = () => mkdir(side);
  pane.querySelector('.newfile').onclick = () => newFile(side);
  pane.querySelector('.rename').onclick = () => rename(side);
  pane.querySelector('.del').onclick = () => del(side);
  pane.querySelector('.path').onkeydown = (e) => {
    if (e.key === 'Enter') navigate(side, e.target.value.trim());
  };
  const filt = pane.querySelector('.filter');
  filt.oninput = () => {
    st.filter = filt.value;
    renderPane(side);
  };
  pane.onmousedown = () => { state.focus = side; };
  pane.querySelectorAll('th[data-key]').forEach((th) => {
    th.onclick = () => {
      const key = th.dataset.key;
      st.sort = st.sort.key === key ? { key, dir: -st.sort.dir } : { key, dir: 1 };
      renderPane(side);
    };
  });
  // Sürükle-bırak: diğer panelden gelen öğeleri bu panele bırak
  pane.ondragover = (e) => {
    if (!e.dataTransfer.types.includes('application/x-velo')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    pane.classList.add('dragover');
  };
  pane.ondragleave = (e) => {
    if (!pane.contains(e.relatedTarget)) pane.classList.remove('dragover');
  };
  pane.ondrop = (e) => {
    e.preventDefault();
    pane.classList.remove('dragover');
    const from = e.dataTransfer.getData('application/x-velo');
    if (!from || from === side) return;
    state.focus = side;
    if (side === 'remote') doUpload();
    else doDownload();
  };
}

async function init() {
  wirePane('local');
  wirePane('remote');
  wireGlobal();

  wireEditor();
  $('#btnUpload').onclick = doUpload;
  $('#btnDownload').onclick = doDownload;
  $('#connectBtn').onclick = () => connect();

  // Pencere kontrolleri (özel başlık çubuğu)
  $('#winMin').onclick = () => api.winMinimize();
  $('#winMax').onclick = () => api.winMaximize();
  $('#winClose').onclick = () => api.winClose();
  api.onWindowState((maximized) => {
    $('#winMax').title = maximized ? 'Geri al' : 'Büyüt';
  });

  // Beklenmeyen hataları da günlükte göster
  $('#disconnectBtn').onclick = disconnect;
  $('#authType').onchange = updateAuthUI;
  $('#browseKey').onclick = async () => {
    const p = await api.pickKey();
    if (p) $('#keyPath').value = p;
  };
  $('#password').onkeydown = (e) => { if (e.key === 'Enter') connect(); };
  $('#saveProfile').onclick = saveProfile;
  $('#delProfile').onclick = deleteProfile;
  $('#profiles').onchange = (e) => applyProfile(e.target.value);

  api.onProgress(({ id, transferred, total }) => {
    const el = transferEls.get(id);
    if (!el) return;
    const pct = total ? Math.min(100, (transferred / total) * 100) : 0;
    el.querySelector('.bar > div').style.width = `${pct.toFixed(1)}%`;
    el.querySelector('.tstat').textContent = `${fmtSize(transferred)} / ${fmtSize(total)}`;
  });

  api.onDisconnected(() => {
    if (!state.connected) return; // zaten kullanıcı tarafından kesildi
    setConnUI(false);
    log('Sunucu bağlantısı koptu', 'err');
    autoReconnect(lastCfg);
  });

  profiles = await api.loadProfiles();
  renderProfiles();
  updateAuthUI();

  const home = await api.localHome();
  await loadLocal(home);
  renderPane('remote');
  log('VeloFTP hazır. Sunucuya bağlanın.', 'ok');
}

init();
