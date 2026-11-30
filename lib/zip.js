/* Tiny dependency-free ZIP writer + helpers.
   - build():      synchronous, "store" method (no compression)
   - buildAsync(): deflate-compresses each file via the built-in CompressionStream when it helps */
(function () {
  const table = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function sanitize(name) {
    const out = String(name || '')
      .replace(/\\/g, '/')
      .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
      .split('/')
      .filter((p) => p && p !== '.' && p !== '..')
      .join('/');
    return out || 'file.txt';
  }

  function uniq(files) {
    const seen = new Map();
    return files.map((f) => {
      let name = sanitize(f.name);
      const key = name.toLowerCase();
      if (seen.has(key)) {
        const n = seen.get(key) + 1;
        seen.set(key, n);
        const dot = name.lastIndexOf('.');
        const hasExt = dot > name.lastIndexOf('/') + 1;
        name = hasExt ? name.slice(0, dot) + '-' + n + name.slice(dot) : name + '-' + n;
      } else {
        seen.set(key, 1);
      }
      return Object.assign({}, f, { name });
    });
  }

  const enc = new TextEncoder();

  // entries: [{ name: Uint8Array, data: Uint8Array, method: 0|8, crc, size }]
  function assemble(entries) {
    const parts = [];
    const central = [];
    let offset = 0;
    const d = new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

    for (const e of entries) {
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true);
      h.setUint16(4, 20, true);
      h.setUint16(6, 0x0800, true); // UTF-8 names
      h.setUint16(8, e.method, true);
      h.setUint16(10, time, true);
      h.setUint16(12, date, true);
      h.setUint32(14, e.crc, true);
      h.setUint32(18, e.data.length, true);
      h.setUint32(22, e.size, true);
      h.setUint16(26, e.name.length, true);
      parts.push(h.buffer, e.name, e.data);

      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true);
      c.setUint16(4, (3 << 8) | 20, true); // made by: Unix, v2.0
      c.setUint16(6, 20, true);
      c.setUint16(8, 0x0800, true);
      c.setUint16(10, e.method, true);
      c.setUint16(12, time, true);
      c.setUint16(14, date, true);
      c.setUint32(16, e.crc, true);
      c.setUint32(20, e.data.length, true);
      c.setUint32(24, e.size, true);
      c.setUint16(28, e.name.length, true);
      c.setUint32(38, ((0o100644 << 16) >>> 0), true); // -rw-r--r--
      c.setUint32(42, offset, true);
      central.push(c.buffer, e.name);

      offset += 30 + e.name.length + e.data.length;
    }

    let cdSize = 0;
    central.forEach((b) => (cdSize += b.byteLength));
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
  }

  function prepare(f) {
    const raw = enc.encode(f.content);
    return { name: enc.encode(f.name), data: raw, method: 0, crc: crc32(raw), size: raw.length };
  }

  function build(files) {
    return assemble(files.map(prepare));
  }

  async function deflateRaw(bytes) {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(bytes).catch(() => {});
    writer.close().catch(() => {});
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  }

  async function buildAsync(files) {
    const canDeflate = typeof CompressionStream === 'function';
    const entries = [];
    for (const f of files) {
      const e = prepare(f);
      if (canDeflate && e.size > 256) {
        try {
          const z = await deflateRaw(e.data);
          if (z.length < e.size) { e.data = z; e.method = 8; }
        } catch (err) { /* keep stored copy */ }
      }
      entries.push(e);
    }
    return assemble(entries);
  }

  function save(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 1500);
  }

  // keep only the last occurrence of every (case-insensitive) name
  function latest(arr, nameOf) {
    const last = new Map();
    arr.forEach((x, i) => last.set(nameOf(x).toLowerCase(), i));
    return arr.filter((x, i) => last.get(nameOf(x).toLowerCase()) === i);
  }

  window.CHZip = { build, buildAsync, save, uniq, sanitize, latest };
})();
