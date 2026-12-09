/**
 * 客户端：在线素材墙 + 个人标识水印
 * 覆盖离线版里以 IndexedDB 为主的 LIB 层，改成走服务器 API。
 *
 * 依赖主 app.js 暴露的 window.__polaroid:
 *   watermark, libAdd, libLoad, libDel, libClearAll, getLib, getCfg, setAuthor
 * 以及 DOM：#libGrid #libEmpty #libCount #authorInput ...
 */

'use strict';

(() => {
  const API = '';                       // 同源，留空
  const LS_NAME = 'polaroid.author';
  const LS_TOKEN = 'polaroid.token';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  let me = { name: '', token: '', hash: '' };
  let GALLERY = [];                     // 服务器返回的公共素材
  let booted = false;

  /* ---------------- 身份 ---------------- */

  function loadIdentity() {
    try {
      me.name = localStorage.getItem(LS_NAME) || '';
      me.token = localStorage.getItem(LS_TOKEN) || '';
    } catch (_) {}
  }

  function saveIdentity(name, token, hash) {
    me.name = name;
    me.token = token;
    me.hash = hash || '';
    try {
      localStorage.setItem(LS_NAME, name);
      localStorage.setItem(LS_TOKEN, token);
    } catch (_) {}
  }

  async function postJson(url, body, method) {
    const r = await fetch(API + url, {
      method: method || 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || ('http_' + r.status));
    return data;
  }

  async function join(name) {
    const d = await postJson('/api/join', { name });
    saveIdentity(d.name, d.token, d.hash);
    return d;
  }

  /* ---------------- 头像：昵称生成的小标识 ---------------- */

  function hashToHue(hash) {
    const n = parseInt((hash || '0').slice(0, 8), 16) || 0;
    return n % 360;
  }

  function initials(name) {
    const s = String(name || '?').trim();
    if (!s) return '?';
    const arr = Array.from(s);
    // 中文取第一个字，英文取首字母
    return /[\u4e00-\u9fa5]/.test(arr[0]) ? arr[0] : arr[0].toUpperCase();
  }

  /* 生成头像 dataURL：渐变圆 + 首字，缓存到内存 */
  const avatarCache = new Map();
  function avatarCanvas(name, hash, size) {
    size = Math.max(8, Math.round(size));
    const key = name + '|' + (hash || '') + '|' + size;
    if (avatarCache.has(key)) return avatarCache.get(key);

    const hue = hashToHue(hash);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');

    const grad = g.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, `hsl(${hue}, 78%, 62%)`);
    grad.addColorStop(1, `hsl(${(hue + 48) % 360}, 72%, 48%)`);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    g.fill();

    g.fillStyle = 'rgba(255,255,255,.96)';
    g.font = `700 ${Math.round(size * 0.46)}px "Microsoft YaHei","PingFang SC",sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(initials(name), size / 2, size / 2 + size * 0.04);

    avatarCache.set(key, c);
    return c;
  }

  function avatarDataUrl(name, hash, size) {
    return avatarCanvas(name, hash, size || 64).toDataURL('image/png');
  }

  /* ---------------- 水印：右下角小图标 + 昵称 ---------------- */

  /* 覆盖主程序的 watermark，改成"小圆徽标 + 昵称"的组合 */
  function buildWatermark(img, name, hash, maxEdge) {
    maxEdge = maxEdge || 900;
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

    const base = Math.min(w, h);
    const fs = Math.max(9, Math.round(base * 0.042));        // 昵称字号
    const av = Math.round(fs * 1.55);                        // 头像直径
    const gap = Math.round(fs * 0.42);
    const padX = Math.round(fs * 0.55);
    const padY = Math.round(fs * 0.30);
    const margin = Math.round(base * 0.022);

    const label = String(name || '匿名');
    g.font = `600 ${fs}px "Microsoft YaHei","PingFang SC",sans-serif`;
    const tw = g.measureText(label).width;

    const boxH = Math.max(av, fs) + padY * 2;
    const boxW = av + gap + tw + padX * 2;
    const bx = w - boxW - margin;
    const by = h - boxH - margin;
    const r = boxH / 2;

    // 半透明药丸底
    g.save();
    g.globalAlpha = 0.52;
    g.fillStyle = 'rgba(8,10,16,0.92)';
    roundRectPath(g, bx, by, boxW, boxH, r);
    g.fill();
    g.globalAlpha = 0.9;
    g.strokeStyle = 'rgba(255,255,255,0.30)';
    g.lineWidth = Math.max(1, fs * 0.06);
    roundRectPath(g, bx, by, boxW, boxH, r);
    g.stroke();
    g.restore();

    // 头像圆（直接用 canvas，避免 Image 还没解码的问题）
    const avCanvas = avatarCanvas(name, hash, av);
    if (avCanvas) {
      g.save();
      g.beginPath();
      g.arc(bx + padX + av / 2, by + boxH / 2, av / 2, 0, Math.PI * 2);
      g.closePath();
      g.clip();
      g.drawImage(avCanvas, bx + padX, by + boxH / 2 - av / 2, av, av);
      g.restore();

      // 头像外圈描边，跟底色区分
      g.save();
      g.beginPath();
      g.arc(bx + padX + av / 2, by + boxH / 2, av / 2 - 0.5, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(255,255,255,0.55)';
      g.lineWidth = Math.max(1, av * 0.055);
      g.stroke();
      g.restore();
    }

    // 昵称
    g.save();
    g.font = `600 ${fs}px "Microsoft YaHei","PingFang SC",sans-serif`;
    g.fillStyle = 'rgba(255,255,255,0.96)';
    g.textBaseline = 'middle';
    g.fillText(label, bx + padX + av + gap, by + boxH / 2 + fs * 0.04);
    g.restore();

    return c.toDataURL('image/png');
  }

  /* 头像图片同步取用（保留给旧调用点） */
  const avatarImgCache = new Map();
  function avatarImgSync(name, hash, size) {
    const key = name + '|' + (hash || '') + '|' + size;
    if (avatarImgCache.has(key)) return avatarImgCache.get(key);
    const im = new Image();
    im.src = avatarDataUrl(name, hash, Math.max(32, Math.min(128, size * 2)));
    avatarImgCache.set(key, im);
    return im;
  }

  function roundRectPath(g, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  /* ---------------- 上传 ---------------- */

  async function ensureIdentity(name) {
    const want = String(name || '').trim();
    if (!want) throw new Error('empty_name');
    if (me.name === want && me.token) return me;
    const d = await join(want);
    return d;
  }

  function imgInfo(img) {
    return {
      w: img.naturalWidth || img.width || 0,
      h: img.naturalHeight || img.height || 0
    };
  }

  /* 把图片上传到服务器，返回 item */
  async function uploadImage(img, name, kind) {
    const d = await ensureIdentity(name);

    // 先做水印，再上传；水印后的尺寸最大 1100
    const marked = buildWatermark(img, d.name, d.hash, kind === 'photo' ? 1100 : 820);
    const info = imgInfo(img);

    const item = await postJson('/api/upload', {
      name: d.name,
      token: d.token,
      kind: kind === 'photo' ? 'photo' : 'sticker',
      data: marked,
      w: info.w,
      h: info.h
    });
    return item;
  }

  /* ---------------- 素材墙渲染 ---------------- */

  function timeAgo(ts) {
    const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
    if (s < 60) return s + ' 秒前';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
    return Math.floor(s / 86400) + ' 天前';
  }

  function renderGallery() {
    const grid = $('#libGrid');
    if (!grid) return;
    const empty = $('#libEmpty');
    const cnt = $('#libCount');

    grid.innerHTML = '';
    if (cnt) cnt.textContent = GALLERY.length + ' 张 · 全站可见';
    if (empty) empty.style.display = GALLERY.length ? 'none' : '';

    for (const it of GALLERY) {
      const mine = me.name && it.author === me.name;
      const cell = document.createElement('div');
      cell.className = 'lib-cell' + (mine ? ' mine' : '');
      cell.innerHTML = `
        <button class="lib-pick" title="${it.author} · ${timeAgo(it.ts)}">
          <img src="${it.url}" alt="${it.author}" loading="lazy">
          <span class="lib-badge">${it.kind === 'photo' ? '人物' : '贴图'}</span>
        </button>
        <span class="lib-author">
          <img class="lib-ava" src="${avatarDataUrl(it.author, it.hash, 28)}" alt="">
          ${it.author}${mine ? ' · 我' : ''}
        </span>
        ${mine ? '<button class="lib-del" title="删除我的这张">×</button>' : ''}`;

      cell.querySelector('.lib-pick').addEventListener('click', async () => {
        const hero = window.__polaroid;
        if (!hero) return;
        const img = await loadRemote(it.url);
        if (!img) return;
        if (it.kind === 'photo') {
          hero.setPhoto(img);
          toast('已套用 ' + it.author + ' 的人物图');
        } else {
          hero.setLayerImage('remote:' + it.id, img);
          toast('已套用 ' + it.author + ' 的贴图');
        }
      });

      const del = cell.querySelector('.lib-del');
      if (del) {
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!confirm('删掉你上传的这张？')) return;
          try {
            await postJson('/api/upload/' + it.id, { name: me.name, token: me.token }, 'DELETE');
            GALLERY = GALLERY.filter((x) => x.id !== it.id);
            renderGallery();
            toast('已删除');
          } catch (err) {
            toast('删除失败：' + (err.message === 'not_owner' ? '不是你上传的' : '请重试'));
          }
        });
      }

      grid.appendChild(cell);
    }
  }

  function loadRemote(url) {
    return new Promise((res) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = url;
    });
  }

  async function refreshGallery() {
    try {
      const r = await fetch(API + '/api/gallery', { cache: 'no-store' });
      const d = await r.json();
      GALLERY = Array.isArray(d.items) ? d.items : [];
      renderGallery();
    } catch (e) {
      const empty = $('#libEmpty');
      if (empty) {
        empty.style.display = '';
        empty.textContent = '素材墙连不上（服务器没启动或断网），本地的图仍可正常使用。';
      }
    }
  }

  /* ---------------- toast（复用主程序的样式） ---------------- */

  function toast(msg) {
    let el = document.querySelector('.toast');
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

  /* ---------------- 接管主程序 ---------------- */

  /* app.js 里查的是 window.POLAROID_ONLINE，先占位再补齐 */
  window.POLAROID_ONLINE = {
    uploadRemote: async (img, kind) => {
      const d = await ensureIdentity(me.name);
      const item = await uploadImage(img, d.name, kind);
      GALLERY.unshift(item);
      renderGallery();
      return 'remote:' + item.id;
    }
  };

  function patchHero() {
    const hero = window.__polaroid;
    if (!hero) return false;

    // 替换水印函数：现在是「小头像徽标 + 昵称」
    hero.watermark = (img, name, maxEdge) => buildWatermark(img, name || me.name, me.hash, maxEdge);

    // 供渲染层用的远程图缓存
    hero.setPhoto = (img) => {
      hero.applyPhoto(img);
      const as = $('#aspectSelect');
      if (as) as.value = 'auto';
      hero.render();
    };

    hero.setLayerImage = (key, img) => {
      hero.putLayerImage(key, img);
      hero.render();
    };

    return true;
  }

  /* ---------------- 昵称输入 ---------------- */

  function bindName() {
    const inp = $('#authorInput');
    if (!inp) return;
    inp.addEventListener('change', async () => {
      const v = inp.value.trim();
      if (!v) return;
      try {
        await join(v);
        toast('身份已设为「' + me.name + '」');
        await refreshGallery();
      } catch (e) {
        toast('昵称设置失败');
      }
    });
  }

  /* ---------------- 启动 ---------------- */

  async function boot() {
    loadIdentity();

    // 等主程序就绪（最多 8 秒）
    for (let i = 0; i < 80; i++) {
      if (window.__polaroid && window.__polaroid.render) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    if (!patchHero()) {
      console.warn('[online] 主程序未就绪');
    }

    const inp = $('#authorInput');
    if (inp && !inp.value) {
      // 首次访问：给个随机昵称
      const rnd = '访客' + Math.floor(1000 + Math.random() * 9000);
      inp.value = rnd;
    }
    if (inp) {
      try {
        await join(inp.value.trim() || ('访客' + Math.floor(1000 + Math.random() * 9000)));
      } catch (e) {
        console.warn('[online] join 失败', e);
      }
    }

    bindName();
    await refreshGallery();

    // 定时刷新（30 秒）
    setInterval(refreshGallery, 30000);

    const rb = $('#btnLibRefresh');
    if (rb) {
      const clone = rb.cloneNode(true);
      rb.parentNode.replaceChild(clone, rb);
      clone.addEventListener('click', async () => {
        await refreshGallery();
        toast('已刷新素材墙');
      });
    }

    const cb = $('#btnLibClear');
    if (cb) {
      cb.style.display = 'none';       // 公共墙不允许一键清空
    }

    booted = true;
    document.title = '拍立得 · 在线';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 0));
  } else {
    setTimeout(boot, 0);
  }

  window.__polaroidOnline = {
    getMe: () => ({ ...me }),
    getGallery: () => GALLERY.slice(),
    refresh: refreshGallery,
    avatar: avatarDataUrl,
    buildWatermark,
    join
  };
})();
