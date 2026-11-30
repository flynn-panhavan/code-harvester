const DEFAULTS = {
  showButtons: true, showPill: true, stripComment: false,
  latestOnly: true, wrapFolder: false, zipName: 'code-harvester', theme: 'auto', accent: 'terracotta'
};
const $ = (id) => document.getElementById(id);
const RESTRICTED = /^(chrome|edge|about|chrome-extension|devtools|view-source):|chromewebstore\.google\.com|chrome\.google\.com\/webstore/;
const MAX_VIEW_LINES = 1500;

let settings = { ...DEFAULTS };
let tabId = null;
let blocks = [];
let filter = '';
let loaded = false;
let sig = '';

const sel = new Set();      // selected block keys
const touched = new Set();  // keys the user toggled manually (never auto-changed)
const open = new Set();     // expanded code viewers
const names = {};           // user-edited file names
const rows = new Map();     // key -> row (DOM is patched in place, never rebuilt)

const key = (b) => `${tabId}:${b.id}`;
const baseName = (n) => n.split('/').pop();
const effName = (b) => ((names[key(b)] ?? b.filename) || '').trim() || b.filename;

/* ---------- file-type icons (Font Awesome; colour comes from the Ember accent chip) ---------- */
const TYPES = {
  js: 'fa-brands fa-js', mjs: 'fa-brands fa-js', cjs: 'fa-brands fa-js',
  jsx: 'fa-brands fa-react', tsx: 'fa-brands fa-react', ts: 'fa-brands fa-typescript',
  html: 'fa-brands fa-html5', css: 'fa-brands fa-css3-alt',
  scss: 'fa-brands fa-sass', sass: 'fa-brands fa-sass', less: 'fa-brands fa-less',
  py: 'fa-brands fa-python', java: 'fa-brands fa-java', php: 'fa-brands fa-php',
  rs: 'fa-brands fa-rust', go: 'fa-brands fa-golang', vue: 'fa-brands fa-vuejs',
  swift: 'fa-brands fa-swift', md: 'fa-brands fa-markdown',
  sh: 'fa-solid fa-terminal', bat: 'fa-solid fa-terminal', ps1: 'fa-solid fa-terminal',
  json: 'fa-solid fa-sliders', yml: 'fa-solid fa-sliders', toml: 'fa-solid fa-sliders',
  ini: 'fa-solid fa-sliders', xml: 'fa-solid fa-sliders',
  sql: 'fa-solid fa-database',
  txt: 'fa-solid fa-file-lines', log: 'fa-solid fa-file-lines', csv: 'fa-solid fa-file-lines'
};
const DEFAULT_TYPE = 'fa-solid fa-file-code';
function typeOf(name) {
  const n = name.toLowerCase();
  if (n.endsWith('dockerfile')) return 'fa-brands fa-docker';
  const ext = n.includes('.') ? n.split('.').pop() : '';
  return TYPES[ext] || DEFAULT_TYPE;
}

/* ---------- small helpers ---------- */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const icon = (cls) => el('i', cls);
const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
const setText = (node, t) => { if (node.textContent !== t) node.textContent = t; };

let toastTimer;
function toast(msg, kind) {
  const t = $('toast');
  t.querySelector('span').textContent = msg;
  t.classList.toggle('error', kind === 'error');
  t.classList.toggle('ok', kind !== 'error');
  t.querySelector('i').className = kind === 'error' ? 'fa-solid fa-triangle-exclamation' : 'fa-solid fa-circle-check';
  t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), kind === 'error' ? 3200 : 1800);
}

const ACCENTS = ['terracotta', 'blue', 'lavender', 'teal'];
function applyAccent() {
  const a = ACCENTS.includes(settings.accent) ? settings.accent : 'terracotta';
  document.documentElement.dataset.accent = a;
  document.querySelectorAll('#accentSeg .sw').forEach((b) => {
    const on = b.dataset.accent === a;
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  });
}

function applyTheme() {
  applyAccent();
  if (settings.theme === 'light' || settings.theme === 'dark') document.documentElement.dataset.theme = settings.theme;
  else delete document.documentElement.dataset.theme;
  const seg = $('themeSeg');
  const order = ['auto', 'light', 'dark'];
  seg.style.setProperty('--i', Math.max(0, order.indexOf(settings.theme)));
  seg.querySelectorAll('button').forEach((b) => {
    const on = b.dataset.theme === settings.theme;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on);
  });
}

/* ---------- talking to the page ---------- */
const ask = (msg) => chrome.tabs.sendMessage(tabId, msg);

async function fetchBlocks(tab) {
  if (RESTRICTED.test(tab.url || '')) return null;
  try {
    return await ask({ type: 'CH_GET' });
  } catch (e) {
    try { // tab was opened before the extension was installed
      await chrome.scripting.insertCSS({ target: { tabId }, files: ['content.css'] });
      await chrome.scripting.executeScript({ target: { tabId }, files: ['lib/zip.js', 'content.js'] });
      return await ask({ type: 'CH_GET' });
    } catch (e2) {
      return null;
    }
  }
}

/* the content script's code is only fetched when needed (download / copy / preview) */
async function codesFor(list) {
  const res = await ask({ type: 'CH_CODE', ids: list.map((b) => b.id) });
  return (res && res.codes) || {};
}

/* live channel: the page tells us when code changes (and knows the panel is open) */
let port = null, portTab = null;
function connectPort() {
  if (port && portTab === tabId) return;
  disconnectPort();
  try {
    const p = chrome.tabs.connect(tabId, { name: 'ch-panel' });
    p.onMessage.addListener((m) => { if (m && m.type === 'changed') reload(); });
    p.onDisconnect.addListener(() => { void chrome.runtime.lastError; if (port === p) { port = null; portTab = null; } });
    port = p; portTab = tabId;
  } catch (e) { /* page not reachable */ }
}
function disconnectPort() {
  if (port) { try { port.disconnect(); } catch (e) { /* already gone */ } }
  port = null; portTab = null;
}

let loading = false, queued = false;
async function load() {
  if (loading) { queued = true; return; }
  loading = true;
  try { await loadOnce(); } finally {
    loading = false;
    if (queued) { queued = false; load(); }
  }
}

async function loadOnce() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  if (tab.id !== tabId) {
    tabId = tab.id;
    disconnectPort();
    blocks = []; loaded = false; sig = '';
    rows.forEach((r) => r.el.remove());
    rows.clear();
    showSkeleton();
  }
  const res = await fetchBlocks(tab);

  if (!res) {
    blocks = []; loaded = true; sig = '';
    disconnectPort();
    setText($('siteText'), 'Not available on this page');
    const restricted = RESTRICTED.test(tab.url || '');
    return showEmpty('fa-solid fa-ban', restricted ? 'Page not supported' : 'Reload this tab',
      restricted ? 'Chrome does not allow extensions on this page. Open a normal website to use Code Harvester.' : 'Reload this tab once so Code Harvester can attach to it.');
  }
  connectPort();

  blocks = res.blocks || [];
  // versions: same file name appearing more than once -> later = newer
  const groups = {};
  blocks.forEach((b) => (groups[b.filename.toLowerCase()] ||= []).push(b));
  Object.values(groups).forEach((g) => g.forEach((b, i) => { b.version = i + 1; b.total = g.length; b.latest = i === g.length - 1; }));

  const newSig = blocks.map((b) => `${b.id}:${b.rev}:${b.filename}`).join('|');
  if (loaded && sig && newSig !== sig) markLive();
  sig = newSig;
  loaded = true;

  autoSelect();
  setText($('siteText'), res.host || 'this page');
  render();
}

let liveTimer;
function markLive() {
  $('live').hidden = false;
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => ($('live').hidden = true), 2200);
}

function autoSelect() {
  blocks.forEach((b) => {
    const k = key(b);
    if (touched.has(k)) return;
    (settings.latestOnly ? b.latest : true) ? sel.add(k) : sel.delete(k);
  });
}

/* ---------- rendering ---------- */
function showSkeleton() {
  $('skeleton').hidden = false;
  $('list').hidden = true; $('empty').hidden = true; $('noMatch').hidden = true;
  $('stats').replaceChildren();
  $('selectBar').hidden = true; $('actionBar').hidden = true;
}

function showEmpty(ico, title, msg) {
  rows.forEach((r) => r.el.remove());
  rows.clear();
  $('skeleton').hidden = true;
  $('empty').hidden = false;
  $('emptyIco').className = ico;
  setText($('emptyTitle'), title);
  setText($('emptyMsg'), msg);
  $('list').hidden = true; $('noMatch').hidden = true;
  $('selectBar').hidden = true;
  $('stats').replaceChildren();
  $('actionBar').hidden = true;
}

const statEls = {};
function renderStats() {
  const lines = blocks.reduce((s, b) => s + b.lines, 0);
  const bytes = blocks.reduce((s, b) => s + b.bytes, 0);
  const data = [['blocks', 'fa-solid fa-layer-group', plural(blocks.length, 'block')],
                ['lines', 'fa-solid fa-code', plural(lines, 'line')],
                ['size', 'fa-solid fa-file-lines', fmtSize(bytes)]];
  data.forEach(([id, ic, text]) => {
    let s = statEls[id];
    if (!s || !s.isConnected) {
      s = statEls[id] = el('span', 'stat');
      s.append(icon(ic), el('span'));
      $('stats').appendChild(s);
    }
    setText(s.lastChild, text);
  });
}

function matches(b) {
  const q = filter.trim().toLowerCase();
  return !q || effName(b).toLowerCase().includes(q) || b.language.toLowerCase().includes(q);
}

function render() {
  if (!blocks.length) {
    return showEmpty('fa-solid fa-code', 'No code found', 'Open a chat or page that has code blocks. New code appears here while the AI is still writing.');
  }
  $('skeleton').hidden = true;
  $('empty').hidden = true;
  $('list').hidden = false;
  $('selectBar').hidden = false;
  if ($('settingsView').hidden) $('actionBar').hidden = false;

  renderStats();
  reconcile();
  syncBar();
}

/* Keep one DOM row per block: create what is new, patch what changed, drop what is gone. */
function reconcile() {
  const list = $('list');
  const seen = new Set();
  const fresh = rows.size === 0;
  let prev = null, shown = 0, n = 0;
  blocks.forEach((b) => {
    const k = key(b);
    seen.add(k);
    let row = rows.get(k);
    if (!row) {
      row = createRow(k);
      rows.set(k, row);
      if (fresh || loaded) {
        row.el.classList.add('enter');
        row.el.style.setProperty('--i', Math.min(n++, 8));
        row.el.addEventListener('animationend', () => row.el.classList.remove('enter'), { once: true });
      }
    }
    patchRow(row, b);
    if (!row.el.hidden) shown++;
    const ref = prev ? prev.nextSibling : list.firstChild;
    if (row.el !== ref) list.insertBefore(row.el, ref);
    prev = row.el;
  });
  rows.forEach((row, k) => { if (!seen.has(k)) { row.el.remove(); rows.delete(k); } });
  $('noMatch').hidden = shown > 0;
}

function createRow(k) {
  const row = { k, b: null, el: el('div', 'item sg-card is-hover'), r: {}, icKey: '', chipSig: '', wasOpen: false, vtoken: 0, wantRev: null, shownRev: null, showAll: false, text: '' };
  const r = row.r;

  const top = el('div', 'top-row');
  r.cb = document.createElement('input');
  r.cb.type = 'checkbox';
  r.cb.className = 'cb';
  r.cb.setAttribute('aria-label', 'Include this file');
  r.cb.addEventListener('change', () => {
    touched.add(k);
    r.cb.checked ? sel.add(k) : sel.delete(k);
    row.el.classList.toggle('off', !r.cb.checked);
    syncBar();
  });

  r.fi = el('span', 'ft sg-icon-chip');
  r.fiIcon = el('i');
  r.fiIcon.setAttribute('aria-hidden', 'true');
  r.fi.appendChild(r.fiIcon);

  r.input = el('input', 'name');
  r.input.spellcheck = false;
  r.input.autocomplete = 'off';
  r.input.setAttribute('aria-label', 'File name');
  r.input.addEventListener('input', () => { names[k] = r.input.value; patchIcon(row); });
  r.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') r.input.blur(); });
  r.input.addEventListener('blur', () => { if (!r.input.value.trim()) { delete names[k]; patchRow(row, row.b); } });

  const mk = (cls, ic, title, fn) => {
    const btn = el('button', 'sg-icon-btn mini ' + cls);
    btn.type = 'button';
    btn.title = title;
    btn.setAttribute('aria-label', title);
    const ico = icon(ic);
    ico.setAttribute('aria-hidden', 'true');
    btn.appendChild(ico);
    btn.addEventListener('click', () => fn(btn));
    return btn;
  };
  r.toggle = mk('toggle', 'fa-solid fa-chevron-down', 'View code', () => {
    open.has(k) ? open.delete(k) : open.add(k);
    patchRow(row, row.b);
  });
  const locate = mk('', 'fa-solid fa-crosshairs', 'Show on page', () => ask({ type: 'CH_LOCATE', id: row.b.id }).catch(() => {}));
  const copy = mk('', 'fa-solid fa-copy', 'Copy code', async (btn) => {
    try {
      const codes = await codesFor([row.b]);
      await navigator.clipboard.writeText(codes[row.b.id] ?? '');
      btn.classList.add('ok');
      btn.firstChild.className = 'fa-solid fa-check';
      toast('Copied to clipboard');
      setTimeout(() => { btn.classList.remove('ok'); btn.firstChild.className = 'fa-solid fa-copy'; }, 1400);
    } catch (e) { toast('Could not copy. Reload the tab and try again.', 'error'); }
  });
  const dl = mk('dl', 'fa-solid fa-download', 'Download this file', () => downloadOne(row.b));
  const acts = el('div', 'acts');
  acts.append(r.toggle, locate, copy, dl);
  top.append(r.cb, r.fi, r.input, acts);

  r.meta = el('div', 'meta');

  // code viewer (filled lazily when expanded)
  const wrap = el('div', 'viewer-wrap sg-collapse');
  wrap.inert = true;
  const clip = el('div', 'viewer-clip sg-collapse-inner');
  r.viewer = el('div', 'viewer');
  r.gutter = el('pre', 'gutter');
  r.code = el('pre', 'code');
  r.viewer.append(r.gutter, r.code);
  r.more = el('button', 'more');
  r.more.type = 'button';
  r.more.hidden = true;
  r.more.addEventListener('click', () => { row.showAll = true; paintViewer(row); });
  clip.append(r.viewer, r.more);
  wrap.appendChild(clip);
  r.wrap = wrap;

  row.el.append(top, r.meta, wrap);
  return row;
}

function patchIcon(row) {
  const ic = typeOf(effName(row.b));
  if (row.icKey !== ic) { row.icKey = ic; row.r.fiIcon.className = ic; }
}

function patchRow(row, b) {
  const { k, r } = row;
  row.b = b;
  const on = sel.has(k);
  const isOpen = open.has(k);

  if (r.cb.checked !== on) r.cb.checked = on;
  row.el.classList.toggle('off', !on);
  const name = effName(b);
  if (document.activeElement !== r.input && r.input.value !== name) r.input.value = name;
  patchIcon(row);

  const csig = [b.language, b.lines, b.bytes, b.version, b.total, b.latest, b.detected].join('|');
  if (csig !== row.chipSig) {
    row.chipSig = csig;
    const chips = [];
    const chip = (cls, text, title) => {
      const c = el('span', cls);
      c.textContent = text;
      if (title) c.title = title;
      chips.push(c);
    };
    chip('sg-chip', b.language);
    chip('sg-chip sg-mono', plural(b.lines, 'line'));
    chip('sg-chip sg-mono', fmtSize(b.bytes));
    if (b.total > 1) {
      b.latest ? chip('sg-badge ok', `Latest v${b.version} of ${b.total}`, 'Newest version of this file')
               : chip('sg-badge warn', `Older v${b.version} of ${b.total}`, 'The file was rewritten later in the chat');
    }
    if (!b.detected) chip('sg-chip', 'Name guessed', 'No file name was found. Rename it above if you like.');
    r.meta.replaceChildren(...chips);
  }

  row.el.hidden = !matches(b);

  if (isOpen !== row.wasOpen) {
    row.wasOpen = isOpen;
    row.el.classList.toggle('open', isOpen);
    SGM.setOpen(r.wrap, isOpen);
    r.toggle.title = isOpen ? 'Hide code' : 'View code';
    r.toggle.setAttribute('aria-label', r.toggle.title);
    r.toggle.setAttribute('aria-expanded', String(isOpen));
    if (!isOpen) { // free the text once the collapse animation is done
      clearTimeout(row.freeTimer);
      row.freeTimer = setTimeout(() => {
        if (open.has(k)) return;
        r.gutter.textContent = ''; r.code.textContent = '';
        row.text = ''; row.shownRev = null; row.wantRev = null; row.showAll = false; r.more.hidden = true;
      }, 560);
    }
  }
  if (isOpen && row.wantRev !== b.rev) fillViewer(row, b);
}

async function fillViewer(row, b) {
  row.wantRev = b.rev;
  const token = ++row.vtoken;
  try {
    const codes = await codesFor([b]);
    if (token !== row.vtoken || !open.has(row.k)) return;
    row.text = (codes[b.id] ?? '').replace(/\n$/, '');
    row.shownRev = b.rev;
    paintViewer(row);
  } catch (e) {
    row.wantRev = null;
    row.r.code.textContent = 'Could not read this block — reload the tab and try again.';
  }
}

function paintViewer(row) {
  const { r } = row;
  let lines = row.text.split('\n');
  const total = lines.length;
  const cut = !row.showAll && total > MAX_VIEW_LINES;
  if (cut) lines = lines.slice(0, MAX_VIEW_LINES);
  const nums = new Array(lines.length);
  for (let i = 0; i < nums.length; i++) nums[i] = i + 1;
  r.gutter.textContent = nums.join('\n');
  r.code.textContent = lines.join('\n');
  r.more.hidden = !cut;
  if (cut) r.more.textContent = `Show remaining ${(total - MAX_VIEW_LINES).toLocaleString()} lines`;
}

function syncBar() {
  const picked = blocks.filter((b) => sel.has(key(b)));
  const n = picked.length;
  setText($('selCount'), n ? `${n} of ${blocks.length} selected` : 'Select all');
  const vis = blocks.filter(matches);
  const visOn = vis.filter((b) => sel.has(key(b))).length;
  const all = $('all');
  all.checked = visOn === vis.length && visOn > 0;
  all.indeterminate = visOn > 0 && visOn < vis.length;
  const one = n === 1;
  $('dlFiles').hidden = one;
  if ($('dlZip').dataset.state === 'idle') {
    SGM.swapText($('zipLabel'), one ? 'Download file' : 'Download ZIP');
    SGM.swapText($('zipChip'), n > 1 ? plural(n, 'file') : '');
  }
  $('dlZip').disabled = n === 0 || $('dlZip').dataset.state === 'busy';
  $('dlFiles').disabled = n === 0;
  if ($('latestToggle').checked !== !!settings.latestOnly) $('latestToggle').checked = !!settings.latestOnly;
}

/* ---------- downloads ---------- */
const chosen = () => blocks.filter((b) => sel.has(key(b)));

async function downloadOne(b) {
  try {
    const codes = await codesFor([b]);
    if (codes[b.id] == null) throw new Error('gone');
    CHZip.save(new Blob([codes[b.id]], { type: 'text/plain;charset=utf-8' }), baseName(CHZip.sanitize(effName(b))));
    toast(`Saved ${baseName(effName(b))}`);
    return true;
  } catch (e) { toast('Could not read the page. Reload the tab and try again.', 'error'); return false; }
}

async function gather() {
  const picked = chosen();
  const codes = await codesFor(picked);
  return picked.filter((b) => codes[b.id] != null).map((b) => ({ b, code: codes[b.id] }));
}

$('dlFiles').addEventListener('click', async () => {
  try {
    const got = await gather();
    const files = CHZip.uniq(got.map(({ b, code }) => ({ name: baseName(CHZip.sanitize(effName(b))), content: code })));
    files.forEach((f, i) => setTimeout(() => CHZip.save(new Blob([f.content], { type: 'text/plain;charset=utf-8' }), f.name), i * 200));
    toast(`Saving ${plural(files.length, 'file')}…`);
  } catch (e) { toast('Could not read the page. Reload the tab and try again.', 'error'); }
});

const zipBtn = SGM.button($('dlZip'), { idle: 'Download ZIP', busy: 'Zipping…', done: 'Saved', error: 'Try again' });
$('dlZip').addEventListener('click', async () => {
  zipBtn.set('busy');
  try {
    const got = await gather();
    if (!got.length) return zipBtn.set('idle');
    if (got.length === 1) { zipBtn.set((await downloadOne(got[0].b)) ? 'done' : 'error'); return setTimeout(syncBar, 2700); }
    const zipName = (settings.zipName || 'code-harvester').trim() || 'code-harvester';
    const folder = settings.wrapFolder ? zipName + '/' : '';
    const files = CHZip.uniq(got.map(({ b, code }) => ({ name: folder + effName(b), content: code })));
    CHZip.save(await CHZip.buildAsync(files), `${zipName}.zip`);
    toast(`Zipped ${plural(files.length, 'file')}`);
    zipBtn.set('done');
    setTimeout(syncBar, 2700); // the button returns to idle, so refresh its label and count
  } catch (e) { toast('Could not read the page. Reload the tab and try again.', 'error'); zipBtn.set('error'); setTimeout(syncBar, 1900); }
  finally { syncBar(); }
});

/* ---------- toolbar / list controls ---------- */
$('all').addEventListener('change', (e) => {
  blocks.filter(matches).forEach((b) => {
    touched.add(key(b));
    e.target.checked ? sel.add(key(b)) : sel.delete(key(b));
  });
  reconcile();
  syncBar();
});

const applyFilter = debounce(() => { reconcile(); syncBar(); }, 90);
$('search').addEventListener('input', (e) => {
  filter = e.target.value;
  $('clearSearch').hidden = !filter;
  applyFilter();
});
function clearFilter() {
  $('search').value = ''; filter = ''; $('clearSearch').hidden = true;
  reconcile(); syncBar();
}
$('clearSearch').addEventListener('click', () => { clearFilter(); $('search').focus(); });

function rescan() {
  const b = $('rescan');
  b.classList.remove('spin'); void b.offsetWidth; b.classList.add('spin');
  load();
}
$('rescan').addEventListener('click', rescan);
$('emptyRescan').addEventListener('click', rescan);

function showSettings(on) {
  if (on === !$('settingsView').hidden) return;
  const v = on ? $('settingsView') : $('listView');
  $('settingsView').hidden = !on;
  $('listView').hidden = on;
  $('actionBar').hidden = on || !blocks.length;
  const btn = $('settingsBtn');
  btn.setAttribute('aria-pressed', String(on));
  v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter');
}
$('settingsBtn').addEventListener('click', () => showSettings($('settingsView').hidden));
$('backBtn').addEventListener('click', () => showSettings(false));
$('shortcutsBtn').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && $('settingsView').hidden) {
    e.preventDefault();
    $('search').focus();
  } else if (e.key === 'Escape') {
    if (!$('settingsView').hidden) showSettings(false);
    else if (filter) { clearFilter(); }
    else if (typing) e.target.blur();
  }
});

/* ---------- settings ---------- */
const BOOLS = ['showButtons', 'showPill', 'stripComment', 'latestOnly', 'wrapFolder'];
function syncSettingsUI() {
  BOOLS.forEach((k) => { if ($(k).checked !== !!settings[k]) $(k).checked = !!settings[k]; });
  $('latestToggle').checked = !!settings.latestOnly;
  if (document.activeElement !== $('zipName')) $('zipName').value = settings.zipName;
  applyTheme();
}
BOOLS.forEach((k) => $(k).addEventListener('change', () => chrome.storage.sync.set({ [k]: $(k).checked })));
$('latestToggle').addEventListener('change', () => chrome.storage.sync.set({ latestOnly: $('latestToggle').checked }));
// chrome.storage.sync is rate-limited — write once typing pauses, not on every keystroke
const saveZipName = debounce(() => chrome.storage.sync.set({ zipName: $('zipName').value }), 400);
$('zipName').addEventListener('input', saveZipName);
document.querySelectorAll('#accentSeg .sw').forEach((b) => b.addEventListener('click', () => chrome.storage.sync.set({ accent: b.dataset.accent })));
document.querySelectorAll('#themeSeg button').forEach((b) => b.addEventListener('click', () => chrome.storage.sync.set({ theme: b.dataset.theme })));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  for (const k in changes) settings[k] = changes[k].newValue;
  syncSettingsUI();
  if ('latestOnly' in changes) { touched.clear(); autoSelect(); }
  if ('stripComment' in changes) setTimeout(load, 250); // content script re-reads its settings first
  else if (blocks.length) { reconcile(); syncBar(); }
});

/* ---------- follow the active tab + live updates ---------- */
const reload = debounce(load, 200);
chrome.tabs.onActivated.addListener(reload);
chrome.tabs.onUpdated.addListener((id, info) => {
  if (id === tabId && (info.status === 'complete' || info.url)) setTimeout(reload, 300);
});
chrome.windows.onFocusChanged.addListener(reload);

(async function init() {
  settings = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
  syncSettingsUI();
  showSkeleton();
  load();
})();
