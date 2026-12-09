/* =========================================================
   拍立得手写模板 · Polaroid Studio v1.1
   纯本地 Canvas 渲染，无后端、无上传。
   支持：人物图自由摆放/旋转、多层贴图（各自位置旋转调色）、右下文字。
   ========================================================= */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const TAU = Math.PI * 2;

  /* ---------------- 默认配置 ---------------- */
  const DEFAULT_LAYER = {
    key: 'pink',
    w: 0.26,
    bx: 0.025,
    by: 0.105,
    rot: -6,
    opacity: 1,
    hue: 0,
    sat: 1,
    bright: 1,
    blur: 0,
    tint: '#ff7fb0',
    tintAmt: 0,
    blend: 'source-over',
    flip: 'none',
    anchor: 'bottom'
  };

  const DEFAULT = {
    paper: {
      w: 1100,
      margin: 0.069,
      topMargin: 0.0625,
      bottomBand: 0.415,
      radius: 0.014,
      grain: 0.30,
      edge: 0.28,
      color: '#fbfaf7',
      shadow: true,
      pad: true,
      brackets: false,
      rot: 0
    },
    photo: {
      aspect: 'auto',
      fit: 'cover',
      zoom: 1,
      ox: 0,
      oy: 0,
      rot: 0,
      rotMode: 'inside',
      brightness: 1,
      contrast: 1,
      saturate: 1,
      warm: 0.14,
      vignette: 0.20,
      radius: 0.005
    },
    layers: [clone(DEFAULT_LAYER)],
    text: {
      content: 'To Daigo ♡',
      font: 'Dancing Script',
      size: 0.086,
      weight: 700,
      spacing: 0.02,
      bx: 0.925,
      by: 0.082,
      rot: -3,
      lineHeight: 1.16,
      jitter: 0.85,
      opacity: 1,
      color: '#ef9ab5',
      align: 'right',
      heart: true,
      shadow: false
    }
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  const cfg = clone(DEFAULT);
  let activeLayer = 0;
  let exportFormat = 'png';

  const getPath = (p) => p.split('.').reduce((o, k) => (o == null ? o : o[k]), cfg);
  const setPath = (p, v) => {
    const ks = p.split('.');
    const last = ks.pop();
    let o = cfg;
    for (const k of ks) o = o[k];
    o[last] = v;
  };
  const L_ = () => cfg.layers[activeLayer];

  /* ---------------- 资源 ---------------- */
  const ASSETS = window.POLAROID_ASSETS || { stickers: [], samples: [] };
  const stickerSrc = {};         // key -> dataURL
  const stickerImgs = {};        // key -> HTMLImageElement
  const stickerList = [];        // [{key,name}]
  const customStickerCache = {}; // dataURL -> img
  let photoImg = null;
  const customFonts = [];
  // FONT_AVAILABLE 在「字体」小节声明

  function loadImg(src) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('图片载入失败'));
      im.src = src;
    });
  }

  function imgForLayer(layer) {
    const k = layer.key || '';
    if (k.indexOf('data:') === 0 || k.indexOf('blob:') === 0) return customStickerCache[k] || null;
    if (k.indexOf('lib:') === 0) return customStickerCache[k] || null;
    if (k.indexOf('remote:') === 0) return customStickerCache[k] || null;
    return stickerImgs[k] || null;
  }

  function isRemoteKey(k) {
    return typeof k === 'string' && (k.indexOf('remote:') === 0 || k.indexOf('lib:') === 0);
  }

  async function initAssets() {
    for (const s of ASSETS.stickers) {
      stickerList.push({ key: s.key, name: s.name });
      stickerSrc[s.key] = s.src;
      try { stickerImgs[s.key] = await loadImg(s.src); } catch (e) { console.warn(e); }
    }
    buildSwatches();
    if (ASSETS.samples && ASSETS.samples[0]) {
      try { photoImg = await loadImg(ASSETS.samples[0].src); } catch (e) { console.warn(e); }
    }
    buildLayerList();
    render();
  }

  /* ---------------- 字体 ---------------- */
  // 浏览器不允许枚举系统字体，只能"量宽度"猜。候选名单来自 assets/fonts.js
  const SYS_FONTS = (window.POLAROID_FONTS && window.POLAROID_FONTS.all) || [];

  // 兜底：万一 fonts.js 没生成，至少这几款手写体还能用
  const FONT_CANDIDATES = [
    { name: 'Dancing Script', stack: `"Dancing Script","Segoe Script",cursive` },
    { name: 'Segoe Script', stack: `"Segoe Script",cursive` },
    { name: 'Segoe Print', stack: `"Segoe Print",cursive` },
    { name: 'Bradley Hand ITC', stack: `"Bradley Hand ITC",cursive` },
    { name: 'Ink Free', stack: `"Ink Free",cursive` },
    { name: '华文行楷', stack: `"华文行楷","STXingkai",cursive` },
    { name: '楷体', stack: `"楷体","KaiTi",serif` },
    { name: 'Microsoft YaHei', stack: `"Microsoft YaHei",sans-serif` }
  ];

  let FONT_AVAILABLE = [];       // [{name, stack}]
  let fontConfirmTimer = 0;

  // 中文名 -> 系统里同时存在的英文族名（有些字体内外名不同）
  const FONT_ALIAS = {
    '微软雅黑': ['Microsoft YaHei', 'Microsoft YaHei UI'],
    '微软雅黑 Light': ['Microsoft YaHei Light'],
    '等线': ['DengXian'],
    '等线 Light': ['DengXian Light'],
    '宋体': ['SimSun'],
    '新宋体': ['NSimSun'],
    '黑体': ['SimHei'],
    '楷体': ['KaiTi'],
    '仿宋': ['FangSong'],
    '隶书': ['LiSu'],
    '幼圆': ['YouYuan'],
    '华文细黑': ['STXihei'],
    '华文黑体': ['STHeiti'],
    '华文中宋': ['STZhongsong'],
    '华文楷体': ['STKaiti'],
    '华文琥珀': ['STHupo'],
    '华文彩云': ['STCaiyun'],
    '华文新魏': ['STXinwei'],
    '华文行楷': ['STXingkai'],
    '华文隶书': ['STLiti'],
    '华文仿宋': ['STFangsong'],
    '方正舒体': ['FZShuTi'],
    '方正姚体': ['FZYaoti']
  };

  function fontStack(name) {
    // 自定义上传的字体
    const c = customFonts.find((x) => x.name === name);
    if (c) return `"${c.family}",cursive`;
    // 系统字体：沿用它自己 + 常见兜底
    const alias = FONT_ALIAS[name];
    if (alias && alias.length) {
      return alias.map((a) => `"${a}"`).concat([`"${name}"`]).join(',') + ',cursive';
    }
    return `"${name}",cursive`;
  }

  function buildFontSelect(filter) {
    const sel = $('#fontSelect');
    if (!sel) return;

    const prev = cfg.text.font;
    const q = (filter == null ? ($('#fontSearch') ? $('#fontSearch').value : '') : filter).trim().toLowerCase();
    const match = (n) => !q || n.toLowerCase().includes(q);

    sel.innerHTML = '';

    const groups = [];
    const hand = FONT_AVAILABLE.filter((f) => f.hand && match(f.name));
    const rest = FONT_AVAILABLE.filter((f) => !f.hand && match(f.name));
    const mine = customFonts.filter((c) => match(c.name));

    if (mine.length) groups.push({ label: '✦ 我载入的字体', items: mine.map((c) => ({ name: c.name, stack: `"${c.family}",cursive` })) });
    if (hand.length) groups.push({ label: '✦ 手写 / 装饰体', items: hand.map((f) => ({ name: f.name, stack: f.stack })) });
    if (rest.length) groups.push({ label: `系统字体（${rest.length}）`, items: rest.map((f) => ({ name: f.name, stack: f.stack })) });

    for (const g of groups) {
      const og = document.createElement('optgroup');
      og.label = g.label;
      for (const it of g.items) {
        const o = document.createElement('option');
        o.value = it.name;
        o.textContent = it.name;
        o.style.fontFamily = it.stack;
        og.appendChild(o);
      }
      sel.appendChild(og);
    }

    const has = (n) => FONT_AVAILABLE.some((f) => f.name === n) || customFonts.some((c) => c.name === n);
    if (has(prev)) {
      cfg.text.font = prev;
      sel.value = prev;
    } else if (groups.length && groups[0].items.length) {
      // 搜索导致当前字体不在列表里时，不强行改字体，只是下拉显示第一项
      sel.selectedIndex = 0;
    }
    updateFontHint();
  }

  function updateFontHint() {
    const el = $('#fontCount');
    if (el) el.textContent = `${FONT_AVAILABLE.length + customFonts.length} 款可用`;
  }

  /* 逐个探测字体是否真的存在。
     浏览器没有枚举 API，只能用「画出来比对」的办法：
     先量宽度，再比对像素签名，两层都对不上才算真存在。 */
  async function detectFonts() {
    const PROBE = '字体To Daigo手写漢♡26Aa';
    const W = 520, H = 96;

    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.textBaseline = 'top';

    const measure = (family) => {
      g.font = `72px ${family}`;
      return g.measureText(PROBE).width;
    };

    // 像素签名：宽高都固定，只比较字形有没有画出来
    const signature = (family) => {
      g.clearRect(0, 0, W, H);
      g.font = `72px ${family}`;
      g.fillStyle = '#000';
      g.fillText(PROBE, 4, 8);
      const d = g.getImageData(0, 0, W, H).data;
      let sig = 0;
      for (let i = 3; i < d.length; i += 4 * 5) {
        sig = (sig * 33 + (d[i] > 96 ? 1 : 0)) | 0;
      }
      return sig;
    };

    // 5 个兜底族的基准（字体不存在时浏览器就退回这些）
    const GENERICS = ['monospace', 'serif', 'sans-serif', 'cursive', 'fantasy'];
    const baseW = GENERICS.map((f) => measure(f));
    const baseS = GENERICS.map((f) => signature(f));

    const isFallback = (w, s) => {
      for (let i = 0; i < GENERICS.length; i++) {
        if (Math.abs(w - baseW[i]) < 0.6 && s === baseS[i]) return true;
      }
      return false;
    };

    const handSet = new Set(((window.POLAROID_FONTS || {}).priority) || []);
    const ok = [];
    const seen = new Set();

    const test = (name) => {
      const alias = FONT_ALIAS[name];
      const tries = (alias && alias.length ? alias.concat([name]) : [name]);
      for (const fam of tries) {
        const css = `"${fam}",__polaroid_missing__`;
        const w = measure(css);
        const s = signature(css);
        if (!isFallback(w, s)) return true;
      }
      return false;
    };

    const push = (name, hand) => {
      if (!name || seen.has(name)) return;
      seen.add(name);
      ok.push({ name, stack: fontStack(name), hand });
    };

    for (const name of SYS_FONTS) {
      if (test(name)) push(name, handSet.has(name));
    }

    if (!ok.length) {
      for (const f of FONT_CANDIDATES) push(f.name, true);
    }

    // 手写/装饰组排前面
    ok.sort((a, b) => (b.hand ? 1 : 0) - (a.hand ? 1 : 0));

    FONT_AVAILABLE = ok;
    buildFontSelect();

    withTimeout(loadStoredFonts(), 1500).then(() => buildFontSelect()).catch(() => {});
  }

  function withTimeout(p, ms) {
    return Promise.race([
      Promise.resolve(p).catch(() => {}),
      new Promise((r) => setTimeout(r, ms))
    ]);
  }

  /* ---------------- .ttc 拆包（取第一支字体） ---------------- */
  function extractFirstTTC(raw) {
    const dv = new DataView(raw);
    if (raw.byteLength < 12) return null;
    const tag = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
    if (tag !== 'ttcf') return null;
    const numFonts = dv.getUint32(8, false);
    if (!numFonts) return null;
    const off0 = dv.getUint32(12, false);      // 第一支的 sfnt 偏移
    // 拷贝单支 sfnt：读 offset table + 表目录 + 所有表数据
    const sfntVer = dv.getUint32(off0, false);
    const numTables = dv.getUint16(off0 + 4, false);
    const recSize = 16;
    const headerLen = 12 + numTables * recSize;
    const tables = [];
    for (let i = 0; i < numTables; i++) {
      const p = off0 + 12 + i * recSize;
      tables.push({
        tag: String.fromCharCode(dv.getUint8(p), dv.getUint8(p + 1), dv.getUint8(p + 2), dv.getUint8(p + 3)),
        checksum: dv.getUint32(p + 4, false),
        offset: dv.getUint32(p + 8, false),
        length: dv.getUint32(p + 12, false)
      });
    }
    let total = headerLen;
    for (const t of tables) total += (t.length + 3) & ~3;
    const out = new Uint8Array(total);
    const odv = new DataView(out.buffer);
    odv.setUint32(0, sfntVer, false);
    odv.setUint16(4, numTables, false);
    // searchRange / entrySelector / rangeShift
    let pow = 1, sel = 0;
    while (pow * 2 <= numTables) { pow *= 2; sel++; }
    odv.setUint16(6, pow * 16, false);
    odv.setUint16(8, sel, false);
    odv.setUint16(10, numTables * 16 - pow * 16, false);
    let cursor = headerLen;
    for (let i = 0; i < tables.length; i++) {
      const t = tables[i];
      const p = 12 + i * recSize;
      for (let k = 0; k < 4; k++) out[p + k] = t.tag.charCodeAt(k);
      odv.setUint32(p + 4, t.checksum, false);
      odv.setUint32(p + 8, cursor, false);
      odv.setUint32(p + 12, t.length, false);
      out.set(new Uint8Array(raw, t.offset, t.length), cursor);
      cursor += (t.length + 3) & ~3;
    }
    return out;
  }

  /* ---------------- 字体本地持久化（IndexedDB） ---------------- */
  const IDB_NAME = 'polaroid-studio';
  const IDB_STORE = 'fonts';
  const LIB_STORE = 'library';
  const IDB_VER = 2;

  function idbOpen() {
    return new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('no idb'));
      const rq = indexedDB.open(IDB_NAME, IDB_VER);
      rq.onupgradeneeded = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE, { keyPath: 'name' });
        if (!db.objectStoreNames.contains(LIB_STORE)) {
          const st = db.createObjectStore(LIB_STORE, { keyPath: 'id' });
          st.createIndex('ts', 'ts');
        }
      };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
  }

  async function idbPut(rec) {
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(rec);
      tx.oncomplete = () => res(true);
      tx.onerror = () => rej(tx.error);
    });
  }

  async function idbAll() {
    const db = await idbOpen();
    return new Promise((res, rej) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const rq = tx.objectStore(IDB_STORE).getAll();
      rq.onsuccess = () => res(rq.result || []);
      rq.onerror = () => rej(rq.error);
    });
  }

  async function saveFontToStore(name, family, buf) {
    try {
      await idbPut({ name, family, data: buf, ts: Date.now() });
    } catch (e) { /* 隐私模式下可能失败，忽略 */ }
  }

  /* ---------------- 素材库：本机 IndexedDB ---------------- */
  let LIB = [];                       // 内存镜像
  let authorName = '';

  function libOpenStore(mode) {
    return idbOpen().then((db) => db.transaction(LIB_STORE, mode).objectStore(LIB_STORE));
  }

  async function libLoad() {
    try {
      if (!window.indexedDB) { LIB = []; return LIB; }
      const list = await new Promise((res, rej) => {
        libOpenStore('readonly').then((st) => {
          const rq = st.getAll();
          rq.onsuccess = () => res(rq.result || []);
          rq.onerror = () => rej(rq.error);
        }).catch(rej);
      });
      LIB = list.sort((a, b) => b.ts - a.ts);
      // 把素材图注册进内存缓存，图层里引用 lib:xxx 的才能画出来
      for (const rec of LIB) {
        const k = 'lib:' + rec.id;
        if (!customStickerCache[k]) {
          try { customStickerCache[k] = await loadImg(rec.src); } catch (_) { /* 跳过坏图 */ }
        }
      }
    } catch (_) {
      LIB = [];
    }
    return LIB;
  }

  async function libPut(rec) {
    try {
      await new Promise((res, rej) => {
        libOpenStore('readwrite').then((st) => {
          const rq = st.put(rec);
          rq.onsuccess = () => res(true);
          rq.onerror = () => rej(rq.error);
        }).catch(rej);
      });
      const i = LIB.findIndex((x) => x.id === rec.id);
      if (i >= 0) LIB[i] = rec; else LIB.unshift(rec);
      LIB.sort((a, b) => b.ts - a.ts);
    } catch (_) { /* 存不进去不影响本次使用 */ }
  }

  async function libDel(id) {
    try {
      await new Promise((res, rej) => {
        libOpenStore('readwrite').then((st) => {
          const rq = st.delete(id);
          rq.onsuccess = () => res(true);
          rq.onerror = () => rej(rq.error);
        }).catch(rej);
      });
    } catch (_) { /* 忽略 */ }
    LIB = LIB.filter((x) => x.id !== id);
    // 正在用这张的话，回落到内置贴图
    for (const ly of cfg.layers) {
      if (ly.key === 'lib:' + id) ly.key = 'pink';
    }
    delete customStickerCache['lib:' + id];
  }

  async function libClearAll() {
    try {
      await new Promise((res, rej) => {
        libOpenStore('readwrite').then((st) => {
          const rq = st.clear();
          rq.onsuccess = () => res(true);
          rq.onerror = () => rej(rq.error);
        }).catch(rej);
      });
    } catch (_) { /* 忽略 */ }
    for (const k of Object.keys(customStickerCache)) delete customStickerCache[k];
    LIB = [];
    for (const ly of cfg.layers) {
      if (ly.key && ly.key.indexOf('lib:') === 0) ly.key = 'pink';
    }
  }

  /* 把署名打在图片右下角 */
  function watermark(img, author, maxEdge = 900) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const sc = Math.min(1, maxEdge / Math.max(iw, ih));
    const w = Math.max(2, Math.round(iw * sc));
    const h = Math.max(2, Math.round(ih * sc));

    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, w, h);

    const name = (author || '').trim() || '匿名';
    const fs = Math.max(10, Math.round(Math.min(w, h) * 0.055));
    g.save();
    g.font = `600 ${fs}px "Microsoft YaHei","PingFang SC",sans-serif`;
    const label = '@' + name;
    const tw = g.measureText(label).width;
    const padX = fs * 0.55;
    const padY = fs * 0.32;
    const bx = w - tw - padX * 2 - fs * 0.35;
    const by = h - fs - padY * 2 - fs * 0.35;
    const r = (fs + padY * 2) / 2;

    // 半透明底
    g.globalAlpha = 0.42;
    g.fillStyle = '#0b0d12';
    roundRect(g, bx, by, tw + padX * 2, fs + padY * 2, r);
    g.fill();

    // 文字
    g.globalAlpha = 0.92;
    g.fillStyle = '#ffffff';
    g.textBaseline = 'middle';
    g.fillText(label, bx + padX, by + (fs + padY * 2) / 2 + fs * 0.04);
    g.restore();

    return c.toDataURL('image/png');
  }

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  /* 把一张上传的图存进素材库（带署名） */
  async function libAdd(img, fileName, kind) {
    const id = newId();
    const marked = watermark(img, authorName, kind === 'photo' ? 1100 : 760);
    const rec = {
      id,
      name: fileName || (kind === 'photo' ? '人物图' : '贴图'),
      kind,
      author: (authorName || '').trim() || '匿名',
      ts: Date.now(),
      src: marked
    };
    await libPut(rec);
    customStickerCache['lib:' + id] = await loadImg(marked);
    renderLibrary();
    return 'lib:' + id;
  }

  function renderLibrary() {
    const grid = $('#libGrid');
    const empty = $('#libEmpty');
    const cnt = $('#libCount');
    if (!grid) return;
    grid.innerHTML = '';
    if (cnt) cnt.textContent = LIB.length + ' 张';
    if (empty) empty.style.display = LIB.length ? 'none' : '';

    for (const rec of LIB) {
      const cell = document.createElement('div');
      cell.className = 'lib-cell';
      cell.innerHTML = `
        <button class="lib-pick" title="使用这张">
          <img src="${rec.src}" alt="${rec.name}" loading="lazy">
          <span class="lib-badge">${rec.kind === 'photo' ? '人物' : '贴图'}</span>
        </button>
        <span class="lib-author">@${rec.author}</span>
        <button class="lib-del" title="删除">×</button>`;

      cell.querySelector('.lib-pick').addEventListener('click', async () => {
        if (rec.kind === 'photo') {
          photoImg = await loadImg(rec.src);
          cfg.photo.aspect = 'auto';
          const as = $('#aspectSelect');
          if (as) as.value = 'auto';
          render();
          toast('已套用人物图');
        } else {
          L_().key = 'lib:' + rec.id;
          if (!customStickerCache['lib:' + rec.id]) {
            customStickerCache['lib:' + rec.id] = await loadImg(rec.src);
          }
          buildLayerList();
          syncSwatchState();
          render();
          toast('已套用贴图');
        }
      });

      cell.querySelector('.lib-del').addEventListener('click', async (e) => {
        e.stopPropagation();
        await libDel(rec.id);
        renderLibrary();
        buildLayerList();
        render();
        toast('已删除');
      });

      grid.appendChild(cell);
    }
  }

  function loadAuthor() {
    try {
      authorName = localStorage.getItem('polaroid.author') || '';
    } catch (_) { authorName = ''; }
    if (!authorName) authorName = '梦羽逐风';
    const inp = $('#authorInput');
    if (inp) inp.value = authorName;
  }

  function saveAuthor(v) {
    authorName = v;
    try { localStorage.setItem('polaroid.author', v); } catch (_) { /* 忽略 */ }
  }

  async function loadStoredFonts() {
    try {
      if (!window.indexedDB) return;
      const list = await idbAll();
      for (const rec of list) {
        try {
          const ff = new FontFace(rec.family, rec.data);
          await ff.load();
          document.fonts.add(ff);
          if (!customFonts.some((c) => c.name === rec.name)) {
            customFonts.push({ name: rec.name, family: rec.family });
          }
        } catch (_) { /* 单支坏了跳过 */ }
      }
    } catch (_) { /* 不支持 IDB 时静默 */ }
  }

  /* ---------------- 布局 ---------------- */
  let L = null;

  function photoAspect() {
    if (cfg.photo.aspect === 'auto') {
      if (photoImg && photoImg.naturalWidth) return photoImg.naturalHeight / photoImg.naturalWidth;
      return 0.9;
    }
    return parseFloat(cfg.photo.aspect) || 1;
  }

  function layout() {
    const W = cfg.paper.w;
    const m = cfg.paper.margin * W;
    const top = cfg.paper.topMargin * W;
    const photoW = Math.max(40, W - 2 * m);
    const photoH = photoW * photoAspect();
    const band = cfg.paper.bottomBand * W;
    const H = top + photoH + band;
    L = { W, H, m, top, photoW, photoH, band };
    return L;
  }

  /* ---------------- 纸纹 ---------------- */
  let grainPattern = null;
  function buildGrain() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const img = g.createImageData(256, 256);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 128 + (Math.random() - 0.5) * 150;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    grainPattern = c;
  }

  function grainFill(ctx, W, H, strength, pxScale = 1) {
    if (!grainPattern || strength <= 0.001) return;
    const pat = ctx.createPattern(grainPattern, 'repeat');
    try {
      const s = 1 / Math.max(0.2, pxScale);
      pat.setTransform(new DOMMatrix([s, 0, 0, s, 0, 0]));
    } catch (_) { /* 忽略 */ }
    ctx.save();
    ctx.globalAlpha = clamp(strength, 0, 1);
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  /* ---------------- 绘制工具 ---------------- */
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function hash(i, salt) {
    const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
    return x - Math.floor(x) - 0.5;
  }

  function heartPath(ctx, cx, cy, s) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + s * 0.34);
    ctx.bezierCurveTo(cx - s * 0.62, cy - s * 0.08, cx - s * 0.30, cy - s * 0.62, cx, cy - s * 0.24);
    ctx.bezierCurveTo(cx + s * 0.30, cy - s * 0.62, cx + s * 0.62, cy - s * 0.08, cx, cy + s * 0.34);
    ctx.closePath();
  }

  /* ---------------- 图层几何 ---------------- */
  function layerBox(layer) {
    const img = imgForLayer(layer);
    const sw = layer.w * L.W;
    const ratio = img ? (img.naturalHeight || img.height) / (img.naturalWidth || img.width) : 1.2;
    const sh = sw * ratio;
    const x = layer.bx * L.W;
    const base = layer.anchor === 'photo' ? L.top + L.photoH : L.H;
    const bottomY = base - (layer.by === 0 ? 0.02 : layer.by) * L.W;
    const y = bottomY - sh;
    return { x, y, w: sw, h: sh, cx: x + sw / 2, cy: y + sh / 2 };
  }

  function photoBox() {
    const px = L.m;
    const py = L.top;
    return { x: px, y: py, w: L.photoW, h: L.photoH, cx: px + L.photoW / 2, cy: py + L.photoH / 2 };
  }

  /* 点是否落在旋转后的矩形内（局部坐标反算） */
  function hitRect(pt, box, rotDeg, tol = 0) {
    const a = (-rotDeg * Math.PI) / 180;
    const dx = pt.x - box.cx;
    const dy = pt.y - box.cy;
    const lx = dx * Math.cos(a) - dy * Math.sin(a);
    const ly = dx * Math.sin(a) + dy * Math.cos(a);
    return Math.abs(lx) <= box.w / 2 + tol && Math.abs(ly) <= box.h / 2 + tol;
  }

  function toLocal(pt, box, rotDeg) {
    const a = (-rotDeg * Math.PI) / 180;
    const dx = pt.x - box.cx;
    const dy = pt.y - box.cy;
    return {
      x: dx * Math.cos(a) - dy * Math.sin(a),
      y: dx * Math.sin(a) + dy * Math.cos(a)
    };
  }

  /* ---------------- 主渲染 ---------------- */
  function scene(ctx, opts = {}) {
    const W = L.W, H = L.H;
    const pxScale = opts.pxScale || 1;
    const radius = cfg.paper.radius * W;

    /* 纸张 */
    ctx.save();
    if (cfg.paper.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.46)';
      ctx.shadowBlur = W * 0.055;
      ctx.shadowOffsetY = W * 0.02;
    }
    roundRect(ctx, 0, 0, W, H, radius);
    ctx.fillStyle = cfg.paper.color;
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundRect(ctx, 0, 0, W, H, radius);
    ctx.clip();
    grainFill(ctx, W, H, cfg.paper.grain * 0.20, pxScale);
    const grad = ctx.createLinearGradient(0, 0, W * 0.35, H);
    grad.addColorStop(0, 'rgba(255,255,255,0.30)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0)');
    grad.addColorStop(1, 'rgba(120,110,95,0.06)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();

    if (cfg.paper.edge > 0.001) {
      ctx.save();
      roundRect(ctx, 0.5, 0.5, W - 1, H - 1, radius);
      ctx.strokeStyle = `rgba(120,112,100,${0.10 + cfg.paper.edge * 0.20})`;
      ctx.lineWidth = Math.max(1, W * 0.0012);
      ctx.stroke();
      ctx.restore();
    }

    /* 照片 */
    drawPhoto(ctx, pxScale);

    /* 贴图层 */
    for (let i = 0; i < cfg.layers.length; i++) {
      drawLayer(ctx, cfg.layers[i], i === activeLayer && opts.handles, pxScale);
    }

    /* 文字 */
    drawText(ctx, W, H);

    /* 交互手柄 */
    if (opts.handles) drawHandles(ctx);
  }

  function drawPhoto(ctx, pxScale) {
    const b = photoBox();
    const pr = cfg.photo.radius * L.W;
    const rot = (cfg.photo.rot * Math.PI) / 180;

    ctx.save();
    roundRect(ctx, b.x, b.y, b.w, b.h, pr);
    ctx.clip();
    ctx.fillStyle = '#d9d5cd';
    ctx.fillRect(b.x, b.y, b.w, b.h);

    if (photoImg) {
      ctx.save();
      ctx.translate(b.cx, b.cy);
      ctx.rotate(rot);
      ctx.translate(-b.cx, -b.cy);

      const iw = photoImg.naturalWidth || photoImg.width;
      const ih = photoImg.naturalHeight || photoImg.height;
      const base = cfg.photo.fit === 'contain'
        ? Math.min(b.w / iw, b.h / ih)
        : Math.max(b.w / iw, b.h / ih);
      const s = base * cfg.photo.zoom;
      const dw = iw * s;
      const dh = ih * s;
      const dx = b.x + (b.w - dw) / 2 + cfg.photo.ox * b.w;
      const dy = b.y + (b.h - dh) / 2 + cfg.photo.oy * b.h;

      const f = [];
      if (cfg.photo.brightness !== 1) f.push(`brightness(${cfg.photo.brightness})`);
      if (cfg.photo.contrast !== 1) f.push(`contrast(${cfg.photo.contrast})`);
      if (cfg.photo.saturate !== 1) f.push(`saturate(${cfg.photo.saturate})`);
      ctx.filter = f.length ? f.join(' ') : 'none';
      if (cfg.photo.fit === 'contain') {
        ctx.fillStyle = '#171a20';
        ctx.fillRect(b.x, b.y, b.w, b.h);
      }
      ctx.drawImage(photoImg, dx, dy, dw, dh);
      ctx.filter = 'none';
      ctx.restore();

      if (cfg.photo.warm > 0.001) {
        ctx.globalCompositeOperation = 'soft-light';
        ctx.fillStyle = `rgba(255,170,96,${cfg.photo.warm})`;
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.globalCompositeOperation = 'source-over';
      }
      if (cfg.photo.vignette > 0.001) {
        const g2 = ctx.createRadialGradient(
          b.cx, b.cy, Math.min(b.w, b.h) * 0.28,
          b.cx, b.cy, Math.max(b.w, b.h) * 0.78
        );
        g2.addColorStop(0, 'rgba(0,0,0,0)');
        g2.addColorStop(1, `rgba(0,0,0,${cfg.photo.vignette})`);
        ctx.fillStyle = g2;
        ctx.fillRect(b.x, b.y, b.w, b.h);
      }
    } else {
      ctx.fillStyle = '#9aa0a8';
      ctx.font = `${b.w * 0.045}px "Microsoft YaHei",sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('请上传人物图', b.cx, b.cy);
    }
    ctx.restore();

    if (cfg.paper.brackets) {
      const len = Math.min(b.w, b.h) * 0.09;
      const inset = L.W * 0.012;
      const lw = Math.max(1.5, L.W * 0.005);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.lineWidth = lw;
      ctx.lineCap = 'square';
      const x0 = b.x + inset, y0 = b.y + inset;
      const x1 = b.x + b.w - inset, y1 = b.y + b.h - inset;
      const pts = [
        [x0, y0 + len, x0, y0, x0 + len, y0],
        [x1 - len, y0, x1, y0, x1, y0 + len],
        [x0, y1 - len, x0, y1, x0 + len, y1],
        [x1 - len, y1, x1, y1, x1, y1 - len]
      ];
      for (const p of pts) {
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(p[2], p[3]);
        ctx.lineTo(p[4], p[5]);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /* 贴图：先离屏做色彩处理，再旋转贴上去 */
  function tintedLayerCanvas(layer, img, w, h, pxScale) {
    const needTint = layer.tintAmt > 0.001;
    const needHue = Math.abs(layer.hue) > 0.5;
    const needSat = Math.abs(layer.sat - 1) > 0.005;
    const needBright = Math.abs(layer.bright - 1) > 0.005;
    const needBlur = layer.blur > 0.001;
    if (!(needTint || needHue || needSat || needBright || needBlur)) return img;

    const off = document.createElement('canvas');
    off.width = Math.max(2, Math.round(w * pxScale));
    off.height = Math.max(2, Math.round(h * pxScale));
    const oc = off.getContext('2d');

    // 1) 色相/饱和/明度/模糊 走 ctx.filter
    const fs = [];
    if (needHue) fs.push(`hue-rotate(${layer.hue}deg)`);
    if (needSat) fs.push(`saturate(${layer.sat})`);
    if (needBright) fs.push(`brightness(${layer.bright})`);
    if (needBlur) fs.push(`blur(${(layer.blur * pxScale).toFixed(2)}px)`);
    oc.filter = fs.length ? fs.join(' ') : 'none';
    oc.drawImage(img, 0, 0, off.width, off.height);
    oc.filter = 'none';

    // 2) 染色：用 source-atop 保住 alpha
    if (needTint) {
      oc.globalCompositeOperation = 'source-atop';
      oc.globalAlpha = clamp(layer.tintAmt, 0, 1);
      oc.fillStyle = layer.tint;
      oc.fillRect(0, 0, off.width, off.height);
      oc.globalAlpha = 1;
      oc.globalCompositeOperation = 'source-over';
    }
    return off;
  }

  function drawLayer(ctx, layer, isActive, pxScale) {
    const img = imgForLayer(layer);
    if (!img) return;
    const b = layerBox(layer);
    const src = tintedLayerCanvas(layer, img, b.w, b.h, pxScale);

    ctx.save();
    ctx.globalAlpha = clamp(layer.opacity, 0, 1);
    ctx.globalCompositeOperation = layer.blend || 'source-over';
    ctx.translate(b.cx, b.cy);
    ctx.rotate((layer.rot * Math.PI) / 180);
    let sx = 1, sy = 1;
    if (layer.flip === 'x' || layer.flip === 'xy') sx = -1;
    if (layer.flip === 'y' || layer.flip === 'xy') sy = -1;
    ctx.scale(sx, sy);
    ctx.drawImage(src, -b.w / 2, -b.h / 2, b.w, b.h);
    ctx.restore();
  }

  function drawText(ctx, W, H) {
    const t = cfg.text;
    const body = (t.content || '').replace(/♡/g, '').replace(/\s+$/, '');
    if (!body && !t.heart) return;

    const size = t.size * W;
    const family = fontStack(t.font);
    ctx.save();
    ctx.globalAlpha = clamp(t.opacity, 0.02, 1);
    ctx.font = `${t.weight} ${size}px ${family}`;
    ctx.fillStyle = t.color;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    const lines = body.split('\n');
    const spacingPx = t.spacing * size;
    const lineH = size * t.lineHeight;

    const measure = (line) => {
      const chars = Array.from(line);
      let w = 0;
      for (const ch of chars) w += ctx.measureText(ch).width + spacingPx;
      return Math.max(0, w - spacingPx);
    };
    const widths = lines.map(measure);
    const heartSize = t.heart ? size * 0.74 : 0;
    const heartGap = t.heart ? size * 0.26 : 0;
    widths[widths.length - 1] += heartSize + heartGap;

    const maxW = Math.max(...widths, 1);
    const anchorX = t.bx * W;
    const blockH = lineH * lines.length;
    const bottomY = H - t.by * W;
    const topY = bottomY - blockH;

    let baseX;
    if (t.align === 'right') baseX = anchorX - maxW;
    else if (t.align === 'center') baseX = anchorX - maxW / 2;
    else baseX = anchorX;

    const cx = baseX + maxW / 2;
    const cy = topY + blockH / 2;

    ctx.translate(cx, cy);
    ctx.rotate((t.rot * Math.PI) / 180);
    ctx.translate(-cx, -cy);

    if (t.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.18)';
      ctx.shadowBlur = size * 0.12;
      ctx.shadowOffsetY = size * 0.03;
    }

    const jit = t.jitter;
    const drawLine = (line, wLine, lineIdx) => {
      const baseline = bottomY - (lines.length - 1 - lineIdx) * lineH - size * 0.22;
      let x;
      if (t.align === 'right') x = anchorX - wLine;
      else if (t.align === 'center') x = anchorX - wLine / 2;
      else x = anchorX;

      const chars = Array.from(line);
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        const cw = ctx.measureText(ch).width;
        if (i === 0 && ch === ' ') { x += cw + spacingPx; continue; }
        const seed = lineIdx * 1000 + i;
        ctx.save();
        ctx.translate(x + cw / 2 + hash(seed, 2) * size * 0.014 * jit,
                      baseline + hash(seed, 3) * size * 0.030 * jit);
        ctx.rotate(hash(seed, 1) * 0.035 * jit);
        ctx.fillText(ch, -cw / 2, 0);
        ctx.restore();
        x += cw + spacingPx;
      }
      return x;
    };

    lines.forEach((line, i) => {
      const wLine = widths[i] - (i === lines.length - 1 ? heartSize + heartGap : 0);
      const endX = drawLine(line, wLine, i);
      if (t.heart && i === lines.length - 1) {
        const baseline = bottomY - size * 0.22;
        heartPath(ctx, endX + heartGap + heartSize / 2, baseline - size * 0.26, heartSize);
        ctx.fill();
      }
    });

    ctx.restore();
  }

  /* ---------------- 交互手柄（选中层 / 照片） ---------------- */
  function drawHandles(ctx) {
    const s = 1 / Math.max(0.2, viewScale());
    const lw = 2 * s;
    const layer = L_();
    const b = layerBox(layer);
    ctx.save();
    ctx.setLineDash([6 * s, 5 * s]);
    ctx.lineWidth = lw;
    ctx.strokeStyle = 'rgba(242,160,189,0.95)';
    ctx.translate(b.cx, b.cy);
    ctx.rotate((layer.rot * Math.PI) / 180);
    ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
    ctx.setLineDash([]);

    // 四角缩放点
    const hs = 5 * s;
    ctx.fillStyle = '#f2a0bd';
    for (const [px, py] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      ctx.beginPath();
      ctx.arc(px * b.w / 2, py * b.h / 2, hs, 0, TAU);
      ctx.fill();
    }
    // 旋转手柄（上方延伸 + 圆点）
    const armLen = 26 * s;
    ctx.beginPath();
    ctx.moveTo(0, -b.h / 2);
    ctx.lineTo(0, -b.h / 2 - armLen);
    ctx.strokeStyle = 'rgba(242,160,189,0.95)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -b.h / 2 - armLen, 7 * s, 0, TAU);
    ctx.fillStyle = '#7fd6d0';
    ctx.fill();
    ctx.restore();
  }

  /* ---------------- 画布尺寸 & 显示 ---------------- */
  const canvas = $('#canvas');
  const ctx = canvas.getContext('2d');
  const wrap = $('#canvasWrap');
  let viewS = 1;

  function viewScale() { return viewS; }

  function padPx() { return cfg.paper.pad ? L.W * 0.055 : 0; }

  /* 整张纸旋转后，外接矩形尺寸（用于画布/导出画布大小） */
  function outerSize() {
    const pad = padPx();
    const w = L.W + pad * 2;
    const h = L.H + pad * 2;
    const a = (cfg.paper.rot * Math.PI) / 180;
    const c = Math.abs(Math.cos(a));
    const s = Math.abs(Math.sin(a));
    return { w: w * c + h * s, h: w * s + h * c, pad, rot: a };
  }

  function fitCanvas() {
    layout();
    const o = outerSize();
    const rect = wrap.getBoundingClientRect();
    const availW = Math.max(80, rect.width - 36);
    const availH = Math.max(80, rect.height - 36);
    const fit = Math.min(availW / o.w, availH / o.h);
    viewS = fit;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(o.w * fit * dpr);
    canvas.height = Math.round(o.h * fit * dpr);
    canvas.style.width = Math.round(o.w * fit) + 'px';
    canvas.style.height = Math.round(o.h * fit) + 'px';
  }

  /* 把世界坐标（纸张本地）摆进画布：平移到中心 + 旋转 */
  function applyPaperTransform(g, o) {
    g.translate(o.w / 2, o.h / 2);
    g.rotate(o.rot);
    g.translate(-(o.pad + L.W / 2), -(o.pad + L.H / 2));
  }

  let raf = 0;
  function render() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      fitCanvas();
      const o = outerSize();
      const s = canvas.width / o.w;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.scale(s, s);
      applyPaperTransform(ctx, o);
      scene(ctx, { pxScale: s, handles: true });
    });
  }

  /* ---------------- 导出 ---------------- */
  function exportCanvas(scale) {
    layout();
    const o = outerSize();
    const c = document.createElement('canvas');
    c.width = Math.round(o.w * scale);
    c.height = Math.round(o.h * scale);
    const g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.scale(scale, scale);
    applyPaperTransform(g, o);
    scene(g, { pxScale: scale, handles: false });
    return c;
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }

  function download() {
    const scale = parseInt($('#scaleSelect').value, 10) || 2;
    const c = exportCanvas(scale);
    const type = exportFormat === 'jpeg' ? 'image/jpeg' : 'image/png';
    const ext = exportFormat === 'jpeg' ? 'jpg' : 'png';
    const name = `polaroid-${stamp()}.${ext}`;
    const isTouch = matchMedia('(hover: none) and (pointer: coarse)').matches;

    c.toBlob((blob) => {
      if (!blob) return toast('导出失败');
      const url = URL.createObjectURL(blob);

      // 桌面：直接触发下载
      if (!isTouch) {
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        toast('已导出 ' + c.width + '×' + c.height);
        return;
      }

      // 手机：先试 a[download]，再弹预览层让用户长按保存（iOS Safari 用这条）
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.rel = 'noopener';
      try { a.click(); } catch (_) { /* 忽略，用预览兜底 */ }
      showSaveSheet(url, name, c.width, c.height);
    }, type, 0.94);
  }

  /* 手机保存兜底层：长按图片 → 存储到相册 */
  function showSaveSheet(url, name, w, h) {
    const old = document.getElementById('saveSheet');
    if (old) old.remove();

    const mask = document.createElement('div');
    mask.id = 'saveSheet';
    mask.className = 'save-sheet';
    mask.innerHTML = `
      <div class="ss-card">
        <div class="ss-head">
          <b>已生成 ${w}×${h}</b>
          <button class="ss-x" aria-label="关闭">×</button>
        </div>
        <img src="${url}" alt="导出的拍立得" />
        <div class="ss-tip">长按图片 → 选「存储图像 / 保存图片」即可存到相册</div>
        <div class="ss-btns">
          <a class="btn primary" href="${url}" download="${name}" target="_blank" rel="noopener">再次下载</a>
          <button class="btn ghost" data-close>关闭</button>
        </div>
      </div>`;
    document.body.appendChild(mask);
    const close = () => { mask.remove(); };
    mask.addEventListener('click', (e) => {
      if (e.target === mask || e.target.hasAttribute('data-close') || e.target.classList.contains('ss-x')) close();
    });
  }

  async function copyImage() {
    try {
      const c = exportCanvas(2);
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast('已复制到剪贴板');
    } catch (e) {
      toast('浏览器没给复制权限，请用下载');
    }
  }

  /* ---------------- UI ---------------- */
  function toast(msg) {
    let el = $('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('on'), 1700);
  }

  function fmtVal(v, fmt, step) {
    if (fmt === 'int') return String(Math.round(v));
    if (fmt === 'pct2') return (v * 100).toFixed(1) + '%';
    if (Math.abs(v) >= 100) return String(Math.round(v));
    return v.toFixed(step < 0.01 ? 3 : 2);
  }

  const sliders = [];
  function buildSliders() {
    $$('.slider').forEach((el) => {
      const key = el.dataset.key;
      const min = parseFloat(el.dataset.min);
      const max = parseFloat(el.dataset.max);
      const step = parseFloat(el.dataset.step);
      const label = el.dataset.label || key;
      const fmt = el.dataset.fmt || '';
      el.innerHTML = `<div class="lab"><span>${label}</span><b></b></div>
        <input type="range" min="${min}" max="${max}" step="${step}" />`;
      const input = el.querySelector('input');
      const out = el.querySelector('b');
      input.addEventListener('input', () => {
        const v = parseFloat(input.value);
        if (key.indexOf('layer.') === 0) {
          L_()[key.slice(6)] = v;
        } else {
          setPath(key, v);
        }
        out.textContent = fmtVal(v, fmt, step);
        render();
      });
      sliders.push({ key, input, out, fmt, step });
    });
  }

  function syncSliders() {
    sliders.forEach((s) => {
      const v = s.key.indexOf('layer.') === 0 ? L_()[s.key.slice(6)] : getPath(s.key);
      if (typeof v !== 'number') return;
      s.input.value = v;
      s.out.textContent = fmtVal(v, s.fmt, s.step);
    });
  }

  function bindSeg(sel, path, after) {
    const el = $(sel);
    if (!el) return;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      $$('button', el).forEach((x) => x.classList.toggle('on', x === b));
      if (path) {
        if (path.indexOf('layer.') === 0) L_()[path.slice(6)] = b.dataset.v;
        else setPath(path, b.dataset.v);
      }
      if (after) after(b.dataset.v);
      render();
    });
  }

  function syncSegs() {
    const pairs = [
      ['#fitSeg', 'photo.fit'],
      ['#flipSeg', 'layer.flip'],
      ['#alignSeg', 'text.align'],
      ['#anchorSeg', 'layer.anchor']
    ];
    for (const [sel, path] of pairs) {
      let cur;
      if (path.indexOf('layer.') === 0) cur = String(L_()[path.slice(6)]);
      else cur = String(getPath(path));
      $$(sel + ' button').forEach((b) => b.classList.toggle('on', b.dataset.v === cur));
    }
    $$('#formatSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === exportFormat));
  }

  /* 贴图色卡 */
  function buildSwatches() {
    const box = $('#swatches');
    box.innerHTML = '';
    for (const s of stickerList) {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.title = s.name;
      b.dataset.key = s.key;
      const im = document.createElement('img');
      im.src = stickerSrc[s.key] || '';
      im.alt = s.name;
      b.appendChild(im);
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = s.name;
      b.appendChild(nm);
      b.addEventListener('click', () => {
        L_().key = s.key;
        buildLayerList();
        syncSwatchState();
        render();
      });
      box.appendChild(b);
    }
    syncSwatchState();
  }

  function syncSwatchState() {
    const box = $('#swatches');
    if (!box) return;
    const cur = L_().key;
    $$('.swatch', box).forEach((x) => x.classList.toggle('on', x.dataset.key === cur));
  }

  function isLibKey(k) {
    return typeof k === 'string' && k.indexOf('lib:') === 0;
  }

  /* 图层列表 */
  function buildLayerList() {
    const box = $('#layerList');
    if (!box) return;
    box.innerHTML = '';
    cfg.layers.forEach((ly, i) => {
      const b = document.createElement('button');
      b.className = 'lay' + (i === activeLayer ? ' on' : '');
      const im = imgForLayer(ly);
      let thumbSrc = '';
      if (im) {
        if (isRemoteKey(ly.key)) thumbSrc = im.src;
        else if (ly.key && ly.key.indexOf('data:') === 0) thumbSrc = ly.key;
        else thumbSrc = stickerSrc[ly.key] || im.src;
      }
      const tag = isRemoteKey(ly.key) ? ' · 库' : '';
      b.innerHTML = `<span class="thumb">${thumbSrc ? `<img src="${thumbSrc}" alt="">` : ''}</span>
        <span class="meta"><b>贴图 ${i + 1}${tag}</b><em>${Math.round(ly.w * 100)}% · ${Math.round(ly.rot)}°</em></span>`;
      b.addEventListener('click', () => {
        activeLayer = i;
        buildLayerList();
        syncSliders();
        syncSegs();
        syncSwatchState();
        render();
      });
      box.appendChild(b);
    });
  }

  function buildQuickColors() {
    const box = $('#quickColors');
    const colors = ['#ef9ab5', '#e2738f', '#f0a6a0', '#7fd6d0', '#8fa8e0', '#f2c76b', '#2b2b2b'];
    box.innerHTML = '';
    for (const c of colors) {
      const b = document.createElement('button');
      b.className = 'qc';
      b.style.background = c;
      b.title = c;
      b.addEventListener('click', () => setTextColor(c));
      box.appendChild(b);
    }
  }

  function setTextColor(c) {
    cfg.text.color = c;
    $('#textColor').value = c;
    $('#textColorHex').value = c;
    render();
  }

  /* ---------------- 预设 ---------------- */
  const PRESETS = [
    {
      name: '樱粉（参考）',
      patch: {
        layers: [Object.assign(clone(DEFAULT_LAYER), { key: 'pink', w: 0.26, bx: 0.025, by: 0.105, rot: -6, tintAmt: 0 })],
        text: {
          content: 'To Daigo ♡', color: '#ef9ab5', font: 'Dancing Script', size: 0.086,
          bx: 0.925, by: 0.082, rot: -3, align: 'right', heart: true, jitter: 0.85, lineHeight: 1.16
        },
        photo: { rot: 0 },
        paper: { color: '#fbfaf7', brackets: false, bottomBand: 0.415 }
      }
    },
    {
      name: '梗图排版',
      patch: {
        layers: [Object.assign(clone(DEFAULT_LAYER), { key: 'teal', w: 0.24, bx: 0.035, by: 0.06, rot: 0, opacity: 0.42, blur: 0.5 })],
        text: {
          content: '当有人\n想要一对\n立体的巨乳的时候\n你就把这张图给他',
          color: '#3a3a3a', font: 'Microsoft YaHei', size: 0.060,
          bx: 0.965, by: 0.043, rot: 0, align: 'right', heart: false,
          jitter: 0.18, lineHeight: 1.34, spacing: 0.015
        },
        paper: { color: '#ffffff', brackets: false, grain: 0.12, bottomBand: 0.46 }
      }
    },
    {
      name: '双贴图夹击',
      patch: {
        layers: [
          Object.assign(clone(DEFAULT_LAYER), { key: 'pink', w: 0.27, bx: 0.02, by: 0.075, rot: -12 }),
          Object.assign(clone(DEFAULT_LAYER), { key: 'pink', w: 0.27, bx: 0.72, by: 0.075, rot: 10, flip: 'x' })
        ],
        text: {
          content: 'free sample.\ncome get the rest. -Y',
          color: '#333333', font: 'Segoe Script', size: 0.058,
          bx: 0.34, by: 0.075, rot: 0, align: 'left', heart: false,
          jitter: 0.6, lineHeight: 1.3
        },
        paper: { color: '#ffffff', bottomBand: 0.42 }
      }
    },
    {
      name: '手写署名',
      patch: {
        layers: [Object.assign(clone(DEFAULT_LAYER), { key: 'pink', w: 0.24, bx: 0.70, by: 0.05, rot: 8, opacity: 0.9 })],
        text: {
          content: '[ Itsuka Shiori ]', color: '#333333', font: 'Bradley Hand ITC',
          size: 0.052, bx: 0.52, by: 0.055, rot: 0, align: 'left', heart: false, jitter: 1.1
        },
        paper: { color: '#ffffff', bottomBand: 0.30 }
      }
    },
    {
      name: '酒红', patch: { layers: [Object.assign(clone(DEFAULT_LAYER), { key: 'wine' })], text: { color: '#c0395f' }, paper: { color: '#fdf9f6' } }
    },
    {
      name: '青瓷', patch: { layers: [Object.assign(clone(DEFAULT_LAYER), { key: 'teal' })], text: { color: '#4fb3ae' }, paper: { color: '#f8fbfa' } }
    },
    {
      name: '琥珀', patch: { layers: [Object.assign(clone(DEFAULT_LAYER), { key: 'gold' })], text: { color: '#d99a2b' }, paper: { color: '#fdfaf2' } }
    },
    {
      name: '霓虹紫', patch: { layers: [Object.assign(clone(DEFAULT_LAYER), { key: 'purple' })], text: { color: '#8b6bd9' }, paper: { color: '#faf9fd' } }
    }
  ];

  function deepPatch(dst, src) {
    for (const k of Object.keys(src)) {
      if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k])) {
        if (!dst[k] || typeof dst[k] !== 'object') dst[k] = {};
        deepPatch(dst[k], src[k]);
      } else {
        dst[k] = clone(src[k]);
      }
    }
  }

  function buildPresets() {
    const box = $('#presets');
    if (!box) return;
    box.innerHTML = '';
    PRESETS.forEach((p) => {
      const b = document.createElement('button');
      b.className = 'preset';
      const c = (p.patch.text && p.patch.text.color) || '#ef9ab5';
      b.innerHTML = `<i style="background:${c}"></i>${p.name}`;
      b.addEventListener('click', () => {
        deepPatch(cfg, p.patch);
        activeLayer = 0;
        buildLayerList();
        syncAllUI();
        render();
        toast('已套用「' + p.name + '」');
      });
      box.appendChild(b);
    });
  }

  /* ---------------- 绑定 ---------------- */
  function bindAll() {
    const ta = $('#textInput');
    ta.value = cfg.text.content;
    ta.addEventListener('input', () => { cfg.text.content = ta.value; render(); });

    $('#fontSelect').addEventListener('change', (e) => { cfg.text.font = e.target.value; render(); });

    const tc = $('#textColor'), th = $('#textColorHex');
    tc.value = cfg.text.color; th.value = cfg.text.color;
    tc.addEventListener('input', () => { th.value = tc.value; cfg.text.color = tc.value; render(); });
    th.addEventListener('change', () => {
      const v = th.value.trim();
      if (/^#?[0-9a-fA-F]{6}$/.test(v)) {
        const c = v.startsWith('#') ? v : '#' + v;
        tc.value = c; cfg.text.color = c; th.value = c; render();
      } else th.value = cfg.text.color;
    });

    const pc = $('#paperColor'), ph = $('#paperColorHex');
    pc.value = cfg.paper.color; ph.value = cfg.paper.color;
    pc.addEventListener('input', () => { ph.value = pc.value; cfg.paper.color = pc.value; render(); });
    ph.addEventListener('change', () => {
      const v = ph.value.trim();
      if (/^#?[0-9a-fA-F]{6}$/.test(v)) {
        const c = v.startsWith('#') ? v : '#' + v;
        pc.value = c; cfg.paper.color = c; ph.value = c; render();
      } else ph.value = cfg.paper.color;
    });

    const nt = $('#tintColor'), nth = $('#tintColorHex');    nt.value = L_().tint; nth.value = L_().tint;
    nt.addEventListener('input', () => {
      nth.value = nt.value; L_().tint = nt.value;
      if (L_().tintAmt < 0.05) { L_().tintAmt = 0.85; syncSliders(); }
      render();
    });
    nth.addEventListener('change', () => {
      const v = nth.value.trim();
      if (/^#?[0-9a-fA-F]{6}$/.test(v)) {
        const c = v.startsWith('#') ? v : '#' + v;
        nt.value = c; nth.value = c; L_().tint = c; render();
      } else nth.value = L_().tint;
    });

    bindSeg('#fitSeg', 'photo.fit');
    bindSeg('#flipSeg', 'layer.flip');
    bindSeg('#alignSeg', 'text.align');
    bindSeg('#anchorSeg', 'layer.anchor');
    bindSeg('#formatSeg', null, (v) => { exportFormat = v; });

    $('#aspectSelect').addEventListener('change', (e) => {
      cfg.photo.aspect = e.target.value === 'auto' ? 'auto' : parseFloat(e.target.value);
      render();
    });
    $('#blendSelect').addEventListener('change', (e) => { L_().blend = e.target.value; render(); });

    $('#heartChk').addEventListener('change', (e) => { cfg.text.heart = e.target.checked; render(); });
    $('#textShadowChk').addEventListener('change', (e) => { cfg.text.shadow = e.target.checked; render(); });
    $('#shadowChk').addEventListener('change', (e) => { cfg.paper.shadow = e.target.checked; render(); });
    $('#padChk').addEventListener('change', (e) => { cfg.paper.pad = e.target.checked; render(); });
    $('#bracketsChk').addEventListener('change', (e) => { cfg.paper.brackets = e.target.checked; render(); });

    /* 人物图 */
    $('#btnUploadPhoto').addEventListener('click', () => $('#photoInput').click());
    $('#photoInput').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) {
        const raw = await loadImg(URL.createObjectURL(f));
        photoImg = raw;
        cfg.photo.aspect = 'auto';
        $('#aspectSelect').value = 'auto';
        render();
        const online = window.POLAROID_ONLINE;
        if (online && online.uploadRemote) {
          try {
            await online.uploadRemote(raw, 'photo');
            toast('人物图已上传，右下角带你的标识');
          } catch (err) {
            await libAdd(raw, f.name, 'photo');
            toast('上传失败，只存在本机了');
          }
        } else {
          await libAdd(raw, f.name, 'photo');
          toast('已替换人物图（已存进素材库）');
        }
      }
      e.target.value = '';
    });
    $('#btnSamplePhoto').addEventListener('click', async () => {
      if (ASSETS.samples && ASSETS.samples[0]) {
        photoImg = await loadImg(ASSETS.samples[0].src);
        cfg.photo.aspect = 'auto';
        $('#aspectSelect').value = 'auto';
        render();
        toast('已切回示例图');
      }
    });

    /* 图层操作 */
    $('#btnAddLayer').addEventListener('click', () => {
      const base = clone(L_());
      base.bx = clamp(base.bx + 0.12, -0.2, 0.95);
      base.rot = base.rot + 8;
      cfg.layers.push(base);
      activeLayer = cfg.layers.length - 1;
      buildLayerList();
      syncSliders(); syncSegs(); syncSwatchState();
      render();
    });
    $('#btnDupLayer').addEventListener('click', () => {
      cfg.layers.splice(activeLayer + 1, 0, clone(L_()));
      activeLayer += 1;
      buildLayerList(); syncSliders(); render();
    });
    $('#btnDelLayer').addEventListener('click', () => {
      if (cfg.layers.length <= 1) { toast('至少留一张贴图'); return; }
      cfg.layers.splice(activeLayer, 1);
      activeLayer = clamp(activeLayer, 0, cfg.layers.length - 1);
      buildLayerList(); syncSliders(); syncSegs(); syncSwatchState(); render();
    });

    $('#btnUploadSticker').addEventListener('click', () => $('#stickerInput').click());
    $('#stickerInput').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) {
        const raw = await loadImg(URL.createObjectURL(f));
        const online = window.POLAROID_ONLINE;
        let key = null;
        if (online && online.uploadRemote) {
          try {
            key = await online.uploadRemote(raw, 'sticker');
            toast('贴图已上传，右下角带你的标识');
          } catch (err) {
            key = await libAdd(raw, f.name, 'sticker');
            toast('上传失败，只存在本机了');
          }
        } else {
          key = await libAdd(raw, f.name, 'sticker');
          toast('已换成自定义贴图');
        }
        if (key) {
          L_().key = key;
          buildLayerList(); syncSwatchState(); render();
        }
      }
      e.target.value = '';
    });

    /* 字体 */
    const fontInput = $('#fontInput');
    $('#btnUploadFont').addEventListener('click', () => fontInput.click());

    const search = $('#fontSearch');
    if (search) {
      search.addEventListener('input', () => buildFontSelect(search.value));
    }

    const reloadBtn = $('#btnFontReload');
    if (reloadBtn) reloadBtn.addEventListener('click', async () => {
      toast('正在重新检测字体…');
      await detectFonts();
      render();
      toast('检测完成：' + FONT_AVAILABLE.length + ' 款系统字体');
    });

    fontInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;

      let okCount = 0;
      let lastName = '';
      for (const f of files) {
        try {
          let blob = f;
          // .ttc 是字体集合，浏览器 FontFace 不吃，拆出第一支
          if (/\.ttc$/i.test(f.name)) {
            const raw = await f.arrayBuffer();
            const one = extractFirstTTC(raw);
            if (!one) throw new Error('ttc');
            blob = new Blob([one]);
          }
          const buf = await blob.arrayBuffer();
          const family = 'UF' + Date.now() + '_' + okCount;
          const ff = new FontFace(family, buf);
          await ff.load();
          document.fonts.add(ff);
          const name = (f.name || '自定义字体').replace(/\.(ttf|otf|ttc|woff2?)$/i, '');
          customFonts.push({ name, family });
          await saveFontToStore(name, family, buf);
          lastName = name;
          okCount++;
        } catch (err) {
          console.warn('字体载入失败', f.name, err);
        }
      }

      buildFontSelect();
      if (lastName) {
        cfg.text.font = lastName;
        const sel = $('#fontSelect');
        if (sel) sel.value = lastName;
      }
      render();
      toast(okCount ? `已载入 ${okCount} 款字体` : '这些字体读不了，换 .ttf / .otf 试试');
      e.target.value = '';
    });

    /* 导出 / 配置 */
    $('#btnDownload').addEventListener('click', download);
    $('#btnCopy').addEventListener('click', copyImage);

    $('#btnSaveCfg').addEventListener('click', () => {
      const payload = {
        app: 'polaroid-studio', version: 1,
        cfg: clone(cfg), exportFormat,
        photo: photoImg ? photoImg.src : null
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `polaroid-config-${stamp()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('配置已保存');
    });

    $('#btnLoadCfg').addEventListener('click', () => $('#cfgInput').click());
    $('#cfgInput').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) {
        try {
          const data = JSON.parse(await f.text());
          if (data.cfg) {
            const c = data.cfg;
            for (const k of ['paper', 'photo', 'text']) if (c[k]) Object.assign(cfg[k], c[k]);
            if (Array.isArray(c.layers) && c.layers.length) cfg.layers = c.layers;
            activeLayer = 0;
          }
          exportFormat = data.exportFormat || 'png';
          if (data.photo) { try { photoImg = await loadImg(data.photo); } catch (_) {} }
          buildLayerList();
          syncAllUI();
          render();
          toast('配置已载入');
        } catch (err) {
          toast('配置文件读不了');
        }
      }
      e.target.value = '';
    });

    $('#btnReset').addEventListener('click', () => {
      const keepPhoto = photoImg;
      const d = clone(DEFAULT);
      for (const k of Object.keys(d)) cfg[k] = d[k];
      activeLayer = 0;
      customStickerCacheClear();
      if (keepPhoto) photoImg = keepPhoto;
      else if (ASSETS.samples && ASSETS.samples[0]) loadImg(ASSETS.samples[0].src).then((im) => { photoImg = im; render(); });
      buildLayerList();
      syncAllUI();
      render();
      toast('已恢复默认');
    });

    /* 提示词 */
    const pb = $('#promptBox');
    if (pb) {
      pb.value = PROMPT_POS;
      $('#btnCopyPrompt').addEventListener('click', () => copyText(PROMPT_POS));
      $('#btnCopyNeg').addEventListener('click', () => copyText(PROMPT_NEG));
    }

    /* 素材库 */
    const ai = $('#authorInput');
    if (ai) {
      ai.value = authorName;
      ai.addEventListener('input', () => saveAuthor(ai.value));
      ai.addEventListener('change', () => saveAuthor(ai.value.trim()));
    }
    const rb = $('#btnLibRefresh');
    if (rb) rb.addEventListener('click', async () => {
      await libLoad();
      renderLibrary();
      toast('已刷新');
    });
    const cb = $('#btnLibClear');
    if (cb) cb.addEventListener('click', async () => {
      if (!LIB.length) { toast('素材库是空的'); return; }
      if (!confirm('清空全部 ' + LIB.length + ' 张上传记录？此操作不可撤销。')) return;
      await libClearAll();
      renderLibrary();
      buildLayerList();
      render();
      toast('素材库已清空');
    });
  }

  const PROMPT_POS =
    'polaroid photo, instant film, white paper frame, thick bottom border, ' +
    '1girl, solo, upper body, looking at viewer, soft smile, detailed face, glossy skin, ' +
    'handwritten signature at bottom right, colorful watercolor mark at bottom left, ' +
    'vignette, warm film grade, highres, best quality';
  const PROMPT_NEG =
    'lowres, blurry, bad anatomy, extra digits, watermark, text overlay mess, jpeg artifacts, ' +
    'cropped head, multiple girls, deformed hands';

  function copyText(t) {
    navigator.clipboard.writeText(t).then(() => toast('已复制')).catch(() => toast('复制失败'));
  }

  function customStickerCacheClear() {
    for (const k of Object.keys(customStickerCache)) delete customStickerCache[k];
  }

  function syncAllUI() {
    syncSliders();
    $('#textInput').value = cfg.text.content;
    $('#textColor').value = cfg.text.color;
    $('#textColorHex').value = cfg.text.color;
    $('#paperColor').value = cfg.paper.color;
    $('#paperColorHex').value = cfg.paper.color;
    $('#tintColor').value = L_().tint;
    $('#tintColorHex').value = L_().tint;
    $('#heartChk').checked = cfg.text.heart;
    $('#textShadowChk').checked = cfg.text.shadow;
    $('#shadowChk').checked = cfg.paper.shadow;
    $('#padChk').checked = cfg.paper.pad;
    $('#bracketsChk').checked = cfg.paper.brackets;
    $('#aspectSelect').value = typeof cfg.photo.aspect === 'string' ? cfg.photo.aspect : String(cfg.photo.aspect);
    $('#blendSelect').value = L_().blend;
    if ($('#fontSelect').options.length) $('#fontSelect').value = cfg.text.font;
    syncSegs();
    syncSwatchState();
  }

  /* ---------------- 画布交互：拖动 / 旋转 / 缩放 ---------------- */
  function canvasToLayout(ev) {
    const r = canvas.getBoundingClientRect();
    const nx = (ev.clientX - r.left) / r.width;
    const ny = (ev.clientY - r.top) / r.height;
    const o = outerSize();
    const qx = nx * o.w;
    const qy = ny * o.h;
    // 逆变换：先减中心，反向旋转，再加回纸张偏移
    const a = -o.rot;
    const dx = qx - o.w / 2;
    const dy = qy - o.h / 2;
    const lx = dx * Math.cos(a) - dy * Math.sin(a);
    const ly = dx * Math.sin(a) + dy * Math.cos(a);
    return { x: lx + o.pad + L.W / 2, y: ly + o.pad + L.H / 2 };
  }

  let drag = null;

  function handleHit(pt) {
    const layer = L_();
    const b = layerBox(layer);
    const s = 1 / Math.max(0.15, viewS);
    const armLen = 26 * s;
    const rotHandleR = 10 * s;
    // 旋转手柄位置（世界坐标）
    const a = (layer.rot * Math.PI) / 180;
    const hx = b.cx + Math.sin(a) * (b.h / 2 + armLen) * -1 * 0;
    // 用局部坐标更稳
    const lo = toLocal(pt, b, layer.rot);
    const handleLocalY = -b.h / 2 - armLen;
    const dx = lo.x, dy = lo.y - handleLocalY;
    if (Math.sqrt(dx * dx + dy * dy) <= rotHandleR) return { type: 'rotate' };
    // 四角缩放手柄
    const tol = 10 * s;
    for (const [px, py] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      if (Math.abs(lo.x - px * b.w / 2) < tol && Math.abs(lo.y - py * b.h / 2) < tol) return { type: 'scale', corner: [px, py] };
    }
    return null;
  }

  canvas.addEventListener('pointermove', (ev) => {
    if (drag) return;
    const pt = canvasToLayout(ev);
    const h = handleHit(pt);
    canvas.style.cursor = h ? (h.type === 'rotate' ? 'grab' : 'nwse-resize') : 'default';
  });

  canvas.addEventListener('pointerdown', (ev) => {
    if (!L) layout();
    const pt = canvasToLayout(ev);
    const h = handleHit(pt);

    if (h) {
      const layer = L_();
      const b = layerBox(layer);
      drag = {
        mode: h.type,
        startRot: layer.rot,
        startW: layer.w,
        startDist: Math.hypot(pt.x - b.cx, pt.y - b.cy),
        cx: b.cx, cy: b.cy,
        startAngle: Math.atan2(pt.y - b.cy, pt.x - b.cx)
      };
      canvas.setPointerCapture(ev.pointerId);
      return;
    }

    // 命中哪一层（从最上层往下找）
    let hitIdx = -1;
    for (let i = cfg.layers.length - 1; i >= 0; i--) {
      const ly = cfg.layers[i];
      const b = layerBox(ly);
      if (hitRect(pt, b, ly.rot, 0)) { hitIdx = i; break; }
    }

    if (hitIdx >= 0) {
      if (hitIdx !== activeLayer) {
        activeLayer = hitIdx;
        buildLayerList(); syncSliders(); syncSegs(); syncSwatchState();
      }
      const ly = L_();
      drag = {
        mode: 'moveLayer',
        sx: pt.x, sy: pt.y,
        bx: ly.bx, by: ly.by
      };
    } else if (photoImg && hitRect(pt, photoBox(), 0)) {
      drag = {
        mode: 'movePhoto',
        sx: pt.x, sy: pt.y,
        ox: cfg.photo.ox, oy: cfg.photo.oy
      };
    } else {
      drag = null;
      render();
      return;
    }
    canvas.setPointerCapture(ev.pointerId);
    canvas.classList.add('dragging');
    render();
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const pt = canvasToLayout(ev);
    if (drag.mode === 'moveLayer') {
      const ly = L_();
      ly.bx = clamp(drag.bx + (pt.x - drag.sx) / L.W, -0.3, 1.2);
      ly.by = clamp(drag.by - (pt.y - drag.sy) / L.W, -0.4, 1.1);
      syncSliders();
    } else if (drag.mode === 'movePhoto') {
      cfg.photo.ox = clamp(drag.ox + (pt.x - drag.sx) / L.photoW, -1.5, 1.5);
      cfg.photo.oy = clamp(drag.oy + (pt.y - drag.sy) / L.photoH, -1.5, 1.5);
      syncSliders();
    } else if (drag.mode === 'rotate') {
      const ang = Math.atan2(pt.y - drag.cy, pt.x - drag.cx);
      let deg = drag.startRot + ((ang - drag.startAngle) * 180) / Math.PI;
      while (deg > 180) deg -= 360;
      while (deg < -180) deg += 360;
      L_().rot = Math.round(deg * 2) / 2;
      syncSliders();
    } else if (drag.mode === 'scale') {
      const d = Math.hypot(pt.x - drag.cx, pt.y - drag.cy);
      const ratio = d / Math.max(1, drag.startDist);
      L_().w = clamp(drag.startW * ratio, 0.03, 0.9);
      syncSliders();
    }
    render();
  });

  const endDrag = () => {
    if (!drag) return;
    drag = null;
    canvas.classList.remove('dragging');
    render();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  /* 滚轮缩放选中层 */
  canvas.addEventListener('wheel', (ev) => {
    const ly = L_();
    const b = layerBox(ly);
    const pt = canvasToLayout(ev);
    if (!hitRect(pt, b, ly.rot, 6)) return;
    ev.preventDefault();
    const k = ev.deltaY > 0 ? 0.96 : 1.04;
    ly.w = clamp(ly.w * k, 0.03, 0.9);
    syncSliders();
    render();
  }, { passive: false });

  /* ---------------- 拖放导入 ---------------- */
  ;['dragenter', 'dragover'].forEach((t) => {
    wrap.addEventListener(t, (e) => {
      e.preventDefault();
      wrap.classList.add('dragover');
    });
  });
  ;['dragleave', 'drop'].forEach((t) => {
    wrap.addEventListener(t, (e) => {
      e.preventDefault();
      if (t === 'dragleave' && e.relatedTarget && wrap.contains(e.relatedTarget)) return;
      wrap.classList.remove('dragover');
    });
  });
  wrap.addEventListener('drop', async (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f || !f.type.startsWith('image/')) return;
    const raw = await loadImg(URL.createObjectURL(f));
    photoImg = raw;
    cfg.photo.aspect = 'auto';
    const as = $('#aspectSelect');
    if (as) as.value = 'auto';
    render();
    const online = window.POLAROID_ONLINE;
    if (online && online.uploadRemote) {
      try {
        await online.uploadRemote(raw, 'photo');
        toast('已上传，右下角带你的标识');
      } catch (err) {
        await libAdd(raw, f.name, 'photo');
        toast('上传失败，只存在本机了');
      }
    } else {
      await libAdd(raw, f.name, 'photo');
      toast('已替换人物图');
    }
  });

  /* ---------------- URL 参数 ---------------- */
  function applyUrlConfig() {
    const q = new URLSearchParams(location.search);
    if (q.get('preset')) {
      const p = PRESETS[parseInt(q.get('preset'), 10)];
      if (p) deepPatch(cfg, p.patch);
    }
    if (q.get('t') !== null) cfg.text.content = q.get('t');
    if (q.get('layers')) {
      const n = clamp(parseInt(q.get('layers'), 10) || 1, 1, 6);
      cfg.layers = [];
      for (let i = 0; i < n; i++) cfg.layers.push(clone(DEFAULT_LAYER));
    }
    if (q.has('photoRot')) cfg.photo.rot = parseFloat(q.get('photoRot')) || 0;
    if (q.has('paperRot')) cfg.paper.rot = parseFloat(q.get('paperRot')) || 0;
    // 调试用：?font=华文行楷 直接指定字体，用来核对系统字体真能画出来
    if (q.get('font')) cfg.text.font = q.get('font');
  }

  /* 调试：?libtest=1 往素材库里塞两张测试图，用来肉眼核对署名与列表 */
  async function debugLibTest() {
    const q = new URLSearchParams(location.search);
    if (q.get('libtest') !== '1') return;
    try {
      if (ASSETS.samples && ASSETS.samples[0]) {
        const im = await loadImg(ASSETS.samples[0].src);
        await libAdd(im, 'sample-photo', 'photo');
      }
      const st = stickerImgs['pink'];
      if (st) await libAdd(st, 'pink-sticker', 'sticker');
      renderLibrary();
      document.title = 'lib:' + LIB.length + '|author:' + authorName;
    } catch (e) {
      document.title = 'libtest-fail:' + e.message;
    }
  }

  /* 调试：?debug=panel&sec=font 只显示右侧面板某个区块，方便截图核对 */
  function debugPanel() {
    const q = new URLSearchParams(location.search);
    if (q.get('debug') !== 'panel') return;
    const want = q.get('sec') || 'font';
    const stage = document.querySelector('.stage');
    if (stage) stage.style.display = 'none';
    const app = document.querySelector('.app');
    if (app) { app.style.gridTemplateColumns = '1fr'; app.style.height = 'auto'; }
    const panel = document.querySelector('.panel');
    if (panel) { panel.style.borderLeft = '0'; panel.style.height = 'auto'; panel.style.overflow = 'visible'; }

    const details = Array.from(document.querySelectorAll('.panel details'));
    let idx = 0;
    details.forEach((d) => {
      const t = (d.querySelector('summary') || {}).textContent || '';
      const hit = t.indexOf(want) >= 0 || want === 'all';
      d.open = hit;
      if (hit) idx = details.indexOf(d);
      else d.style.display = 'none';
    });
    if (want !== 'all') {
      details.forEach((d, i) => { if (i !== idx) d.style.display = 'none'; });
    }
    document.querySelectorAll('.presets, .quickstart').forEach((e) => { e.style.display = 'none'; });
    document.title = 'panel:' + want;
  }

  /* 调试：?debug=export 直接把导出结果按窗口宽度铺满 */
  function debugExport() {
    const q = new URLSearchParams(location.search);
    if (q.get('debug') !== 'export') return;
    const scale = parseFloat(q.get('s')) || 1;
    const c = exportCanvas(scale);
    document.documentElement.style.cssText = 'margin:0;background:#0a0c11';
    document.body.style.cssText = 'margin:0;background:#0a0c11;width:100%';
    document.body.innerHTML = '';
    c.style.cssText = 'display:block;width:100%;height:auto';
    document.body.appendChild(c);
    document.title = `${c.width}x${c.height}`;
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    layout();
    loadAuthor();
    applyUrlConfig();
    buildGrain();
    buildSliders();
    buildQuickColors();
    buildPresets();
    bindAll();

    // 调试钩子：方便在控制台/自动化里检查
    window.__polaroid = {
      libAdd, libLoad, libDel, libClearAll, watermark,
      getLib: () => LIB,
      getCfg: () => cfg,
      setAuthor: (v) => { saveAuthor(v); authorName = v; const i = $('#authorInput'); if (i) i.value = v; },

      /* 给 online.js 用的接口 */
      render,
      applyPhoto: (img) => {
        photoImg = img;
        cfg.photo.aspect = 'auto';
        const as = $('#aspectSelect');
        if (as) as.value = 'auto';
      },
      putLayerImage: (key, img) => {
        customStickerCache[key] = img;
        L_().key = key;
        buildLayerList();
        syncSwatchState();
      },
      getPhoto: () => photoImg,
      toast
    };

    // 三条线各跑各的：素材库/字体挂掉绝不影响出图
    const step = (name, fn) => {
      try { return Promise.resolve(fn()).catch((e) => { console.warn('[polaroid] ' + name, e); }); }
      catch (e) { console.warn('[polaroid] ' + name, e); return Promise.resolve(); }
    };

    // 1) 内置素材：最要紧，先起
    step('assets', initAssets).then(() => {
      try {
        buildLayerList();
        syncAllUI();
      } catch (e) { console.warn(e); }
      render();
      debugPanel();
      debugExport();
    });

    // 2) 素材库：IndexedDB 可能被禁用/卡住，限时 2s，超时就算了
    step('library', () => withTimeout(libLoad(), 2000)).then(() => {
      try { renderLibrary(); buildLayerList(); render(); } catch (e) { console.warn(e); }
      return step('libtest', debugLibTest);
    });

    // 3) 字体探测 + 本地字体
    step('fonts', () => withTimeout(detectFonts(), 2500)).then(() => {
      try { buildFontSelect(); syncAllUI(); } catch (e) { console.warn(e); }
      render();
    });

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => render()).catch(() => {});
    }
    const ro = new ResizeObserver(() => render());
    ro.observe(wrap);
    window.addEventListener('resize', () => render());
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
