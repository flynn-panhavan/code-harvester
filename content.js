(() => {
  if (window.__codeHarvesterLoaded) return;
  window.__codeHarvesterLoaded = true;

  const DEFAULTS = {
    showButtons: true, showPill: true, stripComment: false,
    latestOnly: true, wrapFolder: false, zipName: 'code-harvester', theme: 'auto', accent: 'terracotta'
  };
  let settings = { ...DEFAULTS };
  let pillDismissed = false;
  let seq = 0;
  let lastCount = 0;
  const ports = new Set(); // open side panels

  /* ---------- language / extension tables ---------- */
  const LANGS = {
    javascript: 'js', js: 'js', jsx: 'jsx', typescript: 'ts', ts: 'ts', tsx: 'tsx', node: 'js',
    python: 'py', py: 'py', html: 'html', css: 'css', scss: 'scss', sass: 'sass', less: 'less',
    json: 'json', bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh', powershell: 'ps1', ps1: 'ps1',
    bat: 'bat', batch: 'bat', java: 'java', kotlin: 'kt', swift: 'swift', c: 'c', cpp: 'cpp',
    'c++': 'cpp', csharp: 'cs', 'c#': 'cs', cs: 'cs', go: 'go', golang: 'go', rust: 'rs', rs: 'rs',
    ruby: 'rb', rb: 'rb', php: 'php', sql: 'sql', yaml: 'yml', yml: 'yml', xml: 'xml',
    markdown: 'md', md: 'md', vue: 'vue', svelte: 'svelte', dart: 'dart', lua: 'lua', r: 'r',
    perl: 'pl', scala: 'scala', toml: 'toml', ini: 'ini', txt: 'txt', text: 'txt', plaintext: 'txt',
    diff: 'diff', graphql: 'graphql', csv: 'csv', svg: 'svg', mjs: 'mjs', cjs: 'cjs', h: 'h', hpp: 'hpp'
  };
  const SPECIAL_LANG_NAMES = { dockerfile: 'Dockerfile', makefile: 'Makefile' };
  const KNOWN_EXT = new Set([
    ...Object.values(LANGS), 'lock', 'env', 'cfg', 'conf', 'gradle', 'properties', 'tsv', 'log', 'mdx', 'gitignore'
  ]);

  const extOf = (n) => (n.split('.').pop() || '').toLowerCase();
  const FILE_RE = /(?:^|[\s`'"*(\[#:])((?:[\w.\-]+\/)*[\w\-]+(?:\.[\w\-]+)*\.[A-Za-z0-9]{1,8})(?=$|[\s`'"*)\],;:!?.])/g;
  const SPECIAL_RE = /(?:^|[\s`'"*(\[#:])((?:[\w.\-]+\/)*(?:Dockerfile|Makefile|Procfile)|\.(?:gitignore|env|dockerignore|prettierrc|eslintrc))(?=$|[\s`'"*)\],;:!?.])/g;

  function lastFilename(text) {
    let found = null;
    let idx = -1;
    for (const m of text.matchAll(FILE_RE)) {
      if (KNOWN_EXT.has(extOf(m[1])) && m.index >= idx) { found = m[1]; idx = m.index; }
    }
    for (const m of text.matchAll(SPECIAL_RE)) {
      if (m.index >= idx) { found = m[1]; idx = m.index; }
    }
    return found;
  }

  /* ---------- detection ---------- */
  function filenameFromCode(code) {
    const lines = code.split('\n', 4).slice(0, 3);
    for (const raw of lines) {
      const l = raw.trim();
      if (!l) continue;
      const m = l.match(/^(?:\/\/|\/\*+|#|--|;|%|<!--)\s*(?:file\s*name|filename|file|path)?\s*[:=\-]?\s*([\w\-.\/\\]+\.[A-Za-z0-9]{1,8})\s*(?:\*\/|-->)?$/i);
      if (m && KNOWN_EXT.has(extOf(m[1]))) return { name: m[1].replace(/\\/g, '/'), line: raw };
    }
    return null;
  }

  function filenameFromContext(container) {
    let el = container;
    for (let hops = 0; el && el !== document.body && hops < 3; hops++) {
      let prev = el.previousElementSibling;
      while (prev) {
        if (prev.matches('pre') || prev.querySelector('pre')) return null;
        const t = (prev.innerText || '').trim();
        if (t) return lastFilename(t.slice(-300));
        prev = prev.previousElementSibling;
      }
      el = el.parentElement;
    }
    return null;
  }

  function findContainer(pre) {
    const wrap = pre.closest('.md-code-block, [class*="code-block" i], [class*="CodeBlock"]');
    if (wrap) return wrap;
    const p = pre.parentElement;
    if (p && p !== document.body && p.children.length <= 3) return p;
    return pre;
  }

  /* Analyse one <pre>. `prev` is the previous result for the same element: while a block is
     streaming, its header / surrounding text does not change, so we skip re-reading it. */
  function analyze(pre, container, prev) {
    const codeEl = pre.querySelector('code') || pre;
    const code = (codeEl.innerText ?? codeEl.textContent ?? '').replace(/ /g, ' ').replace(/\r/g, '').replace(/\n+$/, '');

    let language = '';
    const cm = `${codeEl.className || ''} ${pre.className || ''}`.match(/(?:language|lang)-([\w+#.\-]+)/i);
    if (cm) language = cm[1].toLowerCase();

    let headerName = (prev && prev.headerName) || null;
    if (!headerName && container !== pre) {
      for (const child of container.children) {
        if (child === pre || child.contains(pre) || child.classList.contains('ch-root')) continue;
        for (const line of (child.innerText || '').split('\n')) {
          const t = line.trim();
          if (!t) continue;
          if (!headerName && lastFilename(t) === t) headerName = t;
          else if (!language && /^[a-z+#.\-0-9]{1,15}$/i.test(t) && LANGS[t.toLowerCase()] !== undefined) language = t.toLowerCase();
        }
      }
    }

    const inCode = filenameFromCode(code);
    let ctxName = (prev && prev.ctxName) || null;
    let rawName = (inCode && inCode.name) || headerName || '';
    if (!rawName) {
      ctxName = ctxName || filenameFromContext(container);
      rawName = ctxName || '';
    }
    const ext = LANGS[language] || (rawName ? extOf(rawName) : '');
    return { pre, container, code, language, ext, rawName, headerName, ctxName, commentLine: inCode ? inCode.line : null };
  }

  const cache = new WeakMap(); // <pre> -> { sig, info }

  function collect() {
    const pres = document.getElementsByTagName('pre');
    const items = [];
    for (let i = 0; i < pres.length; i++) {
      const pre = pres[i];
      const container = findContainer(pre);
      // textContent is far cheaper than innerText (no layout) — only re-analyse when it changed
      const sig = pre.textContent.length + ':' + (container === pre ? '' : container.textContent.length);
      let ent = cache.get(pre);
      if (!ent || ent.sig !== sig) {
        ent = { sig, info: analyze(pre, container, ent && ent.info) };
        cache.set(pre, ent);
      }
      const info = ent.info;
      info.container = container;
      if (!info.code.trim()) continue;
      if (!pre.dataset.chId) pre.dataset.chId = String(++seq);
      items.push(info);
    }
    items.forEach((it, i) => {
      it.detected = !!it.rawName;
      it.filename = CHZip.sanitize(it.rawName || SPECIAL_LANG_NAMES[it.language] || `snippet-${i + 1}.${it.ext || 'txt'}`);
    });
    return items;
  }

  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  /* final file content + stats, memoised per analysed block */
  function outputOf(it) {
    if (it._out && it._strip === settings.stripComment) return it._out;
    let code = it.code;
    if (settings.stripComment && it.commentLine) {
      const i = code.indexOf(it.commentLine);
      if (i !== -1) code = (code.slice(0, i) + code.slice(i + it.commentLine.length)).replace(/^\n+/, '');
    }
    if (!code.endsWith('\n')) code += '\n';
    let lines = 0;
    for (let i = code.indexOf('\n'); i !== -1; i = code.indexOf('\n', i + 1)) lines++;
    it._strip = settings.stripComment;
    return (it._out = { code, lines, bytes: new Blob([code]).size, rev: code.length + '.' + hash(code) });
  }

  /* ---------- actions ---------- */
  function saveOne(it) {
    const base = it.filename.split('/').pop();
    CHZip.save(new Blob([outputOf(it).code], { type: 'text/plain;charset=utf-8' }), base);
    toast(`Saved ${base}`);
    const btn = it.container.querySelector(':scope > .ch-btn');
    if (btn) {
      btn.classList.add('ch-done');
      setTimeout(() => btn.classList.remove('ch-done'), 1600);
    }
  }

  async function saveAll() {
    let items = collect();
    if (!items.length) return toast('No code blocks found');
    if (settings.latestOnly) items = CHZip.latest(items, (i) => i.filename);
    if (items.length === 1) return saveOne(items[0]);
    const zipName = (settings.zipName || 'code-harvester').trim() || 'code-harvester';
    const folder = settings.wrapFolder ? zipName + '/' : '';
    const files = CHZip.uniq(items.map((it) => ({ name: folder + it.filename, content: outputOf(it).code })));
    CHZip.save(await CHZip.buildAsync(files), `${zipName}.zip`);
    toast(`Zipped ${files.length} files`);
  }

  /* ---------- UI ---------- */
  // Ember Glass follows the theme chosen in the side panel (auto = follow the system)
  const mark = (el) => { el.dataset.chTheme = settings.theme || 'auto'; el.dataset.chAccent = settings.accent || 'terracotta'; return el; };
  const remark = () => document.querySelectorAll('.ch-root').forEach(mark);

  let toastEl, toastText, toastTimer;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'ch-toast ch-root';
      mark(toastEl);
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      toastEl.innerHTML = '<i class="ch-i ch-i-check"></i><span></span>';
      toastText = toastEl.querySelector('span');
      document.documentElement.appendChild(toastEl);
    }
    toastText.textContent = msg;
    requestAnimationFrame(() => toastEl.classList.add('ch-show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('ch-show'), 2200);
  }

  let pill, pillBadge;
  function updatePill(count) {
    // The side panel already offers everything the pill does, so hide the pill while it is open.
    const show = settings.showPill && !pillDismissed && count > 0 && ports.size === 0;
    if (!show) { if (pill) pill.style.display = 'none'; return; }
    if (!pill) {
      pill = document.createElement('div');
      pill.className = 'ch-pill ch-root';
      mark(pill);
      pill.innerHTML =
        '<button type="button" class="ch-pill-main" title="Download all code (Alt+Shift+D)" aria-label="Download all code"><i class="ch-i ch-i-download"></i><span>Harvest</span><b class="ch-pill-badge"></b></button>' +
        '<button type="button" class="ch-pill-side" title="Open side panel (Alt+Shift+H)" aria-label="Open side panel"><i class="ch-i ch-i-panel"></i></button>' +
        '<button type="button" class="ch-pill-x" title="Hide" aria-label="Hide this button"><i class="ch-i ch-i-xmark"></i></button>';
      pillBadge = pill.querySelector('.ch-pill-badge');
      pill.querySelector('.ch-pill-main').addEventListener('click', saveAll);
      pill.querySelector('.ch-pill-side').addEventListener('click', () => {
        try { chrome.runtime.sendMessage({ type: 'CH_OPEN_PANEL' }); } catch (e) { /* extension reloaded */ }
      });
      pill.querySelector('.ch-pill-x').addEventListener('click', () => { pillDismissed = true; pill.style.display = 'none'; });
      document.documentElement.appendChild(pill);
    }
    pill.style.display = '';
    const txt = String(count);
    if (pillBadge.textContent !== txt) {
      const first = !pillBadge.textContent;
      pillBadge.textContent = txt;
      if (!first) {
        pillBadge.classList.remove('ch-bump'); void pillBadge.offsetWidth; pillBadge.classList.add('ch-bump');
      }
    }
  }

  function decorate(items) {
    if (!settings.showButtons) {
      document.querySelectorAll('.ch-btn').forEach((b) => b.remove());
      return;
    }
    const hosts = new Set();
    items.forEach((it) => {
      const host = it.container;
      hosts.add(host);
      let btn = host.querySelector(':scope > .ch-btn');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ch-btn ch-root';
        mark(btn);
        const id = it.pre.dataset.chId;
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const cur = collect().find((x) => x.pre.dataset.chId === id);
          if (cur) saveOne(cur);
        });
        if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
        host.appendChild(btn);
      }
      const label = it.filename.split('/').pop();
      if (btn.dataset.label !== label) {
        btn.dataset.label = label;
        btn.setAttribute('aria-label', `Download ${label}`);
      }
    });
    // drop buttons whose block disappeared (hosts can also be the <pre> itself)
    document.querySelectorAll('.ch-btn').forEach((b) => { if (!hosts.has(b.parentElement)) b.remove(); });
  }

  /* tell open side panels that something changed */
  let lastSig = '';
  function notify(items) {
    const sig = items.map((it) => it.pre.dataset.chId + ':' + it.filename + ':' + it.code.length).join('|');
    if (sig === lastSig) return;
    lastSig = sig;
    ports.forEach((p) => { try { p.postMessage({ type: 'changed' }); } catch (e) { ports.delete(p); } });
  }

  function scan() {
    dirty = false;
    const items = collect();
    lastCount = items.length;
    decorate(items);
    updatePill(items.length);
    notify(items);
  }

  /* ---------- observe (works with streaming chats) ---------- */
  let timer = 0, lastRun = 0, dirty = false;
  const MIN_GAP = 400; // at most ~2.5 scans/second while a chat is streaming

  function schedule() {
    if (timer) return;
    if (document.hidden) { dirty = true; return; }
    const wait = Math.max(120, MIN_GAP - (performance.now() - lastRun));
    timer = setTimeout(() => {
      timer = 0;
      const run = () => { lastRun = performance.now(); scan(); };
      if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 600 }); else run();
    }, wait);
  }

  const isOurs = (n) => n.nodeType === 1 && n.classList.contains('ch-root');
  const hasPre = (list) => {
    for (const n of list) if (n.nodeType === 1 && (n.tagName === 'PRE' || n.querySelector('pre'))) return true;
    return false;
  };
  function relevant(m) {
    if (m.type === 'childList') {
      const n = m.addedNodes.length + m.removedNodes.length;
      if (n && [...m.addedNodes, ...m.removedNodes].every(isOurs)) return false; // our own buttons
    }
    const t = m.target;
    const el = t.nodeType === 1 ? t : t.parentElement;
    if (!el) return false;
    if (el.closest('pre')) return true; // text streaming into a code block
    return m.type === 'childList' && (hasPre(m.addedNodes) || hasPre(m.removedNodes));
  }
  const observer = new MutationObserver((muts) => {
    for (const m of muts) if (relevant(m)) { schedule(); return; }
  });

  document.addEventListener('visibilitychange', () => { if (!document.hidden && dirty) schedule(); });

  /* ---------- messaging with the side panel / background ---------- */
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'ch-panel') return;
    ports.add(port);
    updatePill(lastCount);
    port.onDisconnect.addListener(() => { ports.delete(port); updatePill(lastCount); });
  });

  chrome.runtime.onMessage.addListener((msg, _sender, send) => {
    if (!msg) return false;
    if (msg.type === 'CH_GET') {
      // metadata only — code is fetched on demand (CH_CODE) so streaming updates stay light
      send({
        host: location.hostname,
        title: document.title,
        blocks: collect().map((it) => {
          const o = outputOf(it);
          return {
            id: it.pre.dataset.chId, filename: it.filename, detected: it.detected,
            language: it.language || it.ext || 'text', lines: o.lines, bytes: o.bytes, rev: o.rev
          };
        })
      });
    } else if (msg.type === 'CH_CODE') {
      const want = new Set(msg.ids || []);
      const codes = {};
      collect().forEach((it) => { if (want.has(it.pre.dataset.chId)) codes[it.pre.dataset.chId] = outputOf(it).code; });
      send({ codes });
    } else if (msg.type === 'CH_LOCATE') {
      const pre = document.querySelector(`pre[data-ch-id="${CSS.escape(msg.id)}"]`);
      if (pre) {
        const host = findContainer(pre);
        host.scrollIntoView({ behavior: 'smooth', block: 'center' });
        host.classList.add('ch-flash');
        setTimeout(() => host.classList.remove('ch-flash'), 1800);
      }
      send({ ok: true });
    } else if (msg.type === 'CH_DOWNLOAD_ALL') {
      saveAll();
      send({ ok: true });
    }
    return false;
  });

  chrome.storage.sync.get(DEFAULTS, (s) => {
    settings = { ...DEFAULTS, ...s };
    scan();
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true });
  });
  chrome.storage.onChanged.addListener((changes) => {
    let rescan = false;
    for (const k in changes) {
      settings[k] = changes[k].newValue;
      if (k === 'theme' || k === 'accent') remark();
      if (k !== 'theme' && k !== 'accent' && k !== 'zipName' && k !== 'wrapFolder' && k !== 'latestOnly') rescan = true;
    }
    if (rescan) scan();
  });
})();
