/**
 * 拍立得 · 在线版服务器
 * 零依赖（只用 Node 内置模块），一个文件跑起来。
 *
 * 功能：
 *  - 托管静态页面
 *  - 上传接口：图片以 base64 JSON 提交（免 multipart 解析）
 *  - 公共素材墙：所有上传对所有人可见
 *  - 身份：昵称 + HMAC 令牌，只能删自己的图
 *
 * 启动：node server.js
 * 环境变量：
 *  PORT     端口，默认 3000
 *  SECRET   令牌密钥，生产环境务必改
 *  DATA_DIR 数据目录，默认 ./data
 *  BASE_URL 对外地址，用于生成绝对链接（可选）
 */

'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const PORT = parseInt(process.env.PORT || '3000', 10);
const SECRET = process.env.SECRET || 'polaroid-studio-change-me';
// 云托管（Render 等）磁盘只读，默认落 /tmp；本机开发仍用项目内 data/
const DATA_DIR = process.env.DATA_DIR || (process.env.NODE_ENV === 'production'
  ? '/tmp/polaroid-data'
  : path.join(__dirname, 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const BASE_URL = (process.env.BASE_URL || '').replace(/\/$/, '');

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;   // base64 原文上限 ≈ 9MB 图片
const MAX_ITEMS = 5000;                      // 素材墙上限，超过淘汰最旧
const ALLOWED_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif'
};

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/* ---------------- 数据层 ---------------- */

let db = { items: [] };

function loadDb() {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.items)) db = parsed;
  } catch (_) {
    db = { items: [] };
  }
}

let saveTimer = 0;
function saveDbSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = 0;
    const tmp = DB_FILE + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(db), 'utf8');
      fs.renameSync(tmp, DB_FILE);
    } catch (e) {
      console.error('保存 db 失败', e.message);
    }
  }, 200);
}

loadDb();

/* ---------------- 身份 ---------------- */

function normName(raw) {
  return String(raw || '').replace(/[\s\u0000-\u001f]/g, '').slice(0, 16) || '';
}

function signToken(name) {
  const h = crypto.createHmac('sha256', SECRET).update('user:' + name).digest('hex');
  return h.slice(0, 32);
}

function verifyToken(name, token) {
  if (!name || !token) return false;
  const want = signToken(name);
  const a = Buffer.from(String(token), 'utf8');
  const b = Buffer.from(want, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/* 昵称哈希 -> 稳定色相，前端也用它画头像 */
function nameHash(name) {
  return crypto.createHash('sha256').update('avatar:' + name).digest('hex').slice(0, 16);
}

/* ---------------- 工具 ---------------- */

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
};

/* 可 gzip 的文本类扩展名 */
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.ttf', '.woff2']);

/* gzip 结果缓存：key = 绝对路径|mtime|size，value = Buffer 或 null */
const gzCache = new Map();

function acceptsGzip(req) {
  return String(req.headers['accept-encoding'] || '').toLowerCase().indexOf('gzip') >= 0;
}

/* 取（并缓存）某文件的 gzip 版本；失败返回 null */
function getGz(absPath, st) {
  const key = absPath + '|' + st.mtimeMs + '|' + st.size;
  if (gzCache.has(key)) return gzCache.get(key);
  let gz = null;
  try {
    const raw = fs.readFileSync(absPath);
    if (raw.length >= 1024) gz = zlib.gzipSync(raw, { level: 9 });
  } catch (_) { gz = null; }
  gzCache.set(key, gz);
  if (gzCache.size > 64) {
    const first = gzCache.keys().next().value;
    gzCache.delete(first);
  }
  return gz;
}

function serveFile(req, res, absPath, cacheSec) {
  fs.stat(absPath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404');
      return;
    }
    const ext = path.extname(absPath).toLowerCase();
    const headers = {
      'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream',
      'Cache-Control': cacheSec ? `public, max-age=${cacheSec}` : 'no-cache',
      'Vary': 'Accept-Encoding'
    };

    // 只有客户端明确接受 gzip、且文件是可压缩文本时才压缩
    if (COMPRESSIBLE.has(ext) && st.size >= 1024 && acceptsGzip(req)) {
      const gz = getGz(absPath, st);
      if (gz) {
        headers['Content-Encoding'] = 'gzip';
        headers['Content-Length'] = gz.length;
        res.writeHead(200, headers);
        res.end(gz);
        return;
      }
    }

    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    fs.createReadStream(absPath).pipe(res);
  });
}

/* ---------------- 接口 ---------------- */

function handleJoin(req, res) {
  readBody(req, 4096).then((buf) => {
    let body;
    try { body = JSON.parse(buf.toString('utf8')); } catch (_) { return json(res, 400, { error: 'bad_json' }); }
    const name = normName(body.name);
    if (!name) return json(res, 400, { error: 'empty_name' });
    json(res, 200, {
      name,
      token: signToken(name),
      hash: nameHash(name)
    });
  }).catch(() => json(res, 400, { error: 'bad_request' }));
}

function handleGallery(req, res) {
  const list = db.items.slice().sort((a, b) => b.ts - a.ts);
  json(res, 200, {
    count: list.length,
    items: list.map((it) => ({
      id: it.id,
      url: it.url,
      author: it.author,
      hash: it.hash,
      kind: it.kind,
      w: it.w,
      h: it.h,
      ts: it.ts
    }))
  });
}

function handleUpload(req, res) {
  readBody(req, MAX_UPLOAD_BYTES).then((buf) => {
    let body;
    try { body = JSON.parse(buf.toString('utf8')); } catch (_) { return json(res, 400, { error: 'bad_json' }); }

    const name = normName(body.name);
    const token = String(body.token || '');
    if (!verifyToken(name, token)) return json(res, 403, { error: 'bad_token' });

    const m = /^data:([^;]+);base64,(.+)$/.exec(String(body.data || ''));
    if (!m) return json(res, 400, { error: 'bad_data' });

    const mime = m[1].toLowerCase();
    const ext = ALLOWED_MIME[mime];
    if (!ext) return json(res, 415, { error: 'bad_type', allow: Object.keys(ALLOWED_MIME) });

    let raw;
    try { raw = Buffer.from(m[2], 'base64'); } catch (_) { return json(res, 400, { error: 'bad_base64' }); }
    if (!raw.length) return json(res, 400, { error: 'empty' });
    if (raw.length > 9 * 1024 * 1024) return json(res, 413, { error: 'too_large' });

    // 校验文件头，防止伪装
    const sigOk =
      (ext === 'png' && raw[0] === 0x89 && raw[1] === 0x50) ||
      (ext === 'jpg' && raw[0] === 0xff && raw[1] === 0xd8) ||
      (ext === 'gif' && raw.slice(0, 3).toString() === 'GIF') ||
      (ext === 'webp' && raw.slice(0, 4).toString() === 'RIFF' && raw.slice(8, 12).toString() === 'WEBP');
    if (!sigOk) return json(res, 415, { error: 'signature_mismatch' });

    const id = crypto.randomBytes(9).toString('base64url');
    const fileName = id + '.' + ext;
    fs.writeFileSync(path.join(UPLOAD_DIR, fileName), raw);

    const item = {
      id,
      file: fileName,
      url: '/uploads/' + fileName,
      author: name,
      hash: nameHash(name),
      kind: body.kind === 'photo' ? 'photo' : 'sticker',
      w: parseInt(body.w, 10) || 0,
      h: parseInt(body.h, 10) || 0,
      ts: Date.now()
    };

    db.items.push(item);

    // 超过上限淘汰最旧
    if (db.items.length > MAX_ITEMS) {
      const drop = db.items.splice(0, db.items.length - MAX_ITEMS);
      for (const d of drop) {
        try { fs.unlinkSync(path.join(UPLOAD_DIR, d.file)); } catch (_) {}
      }
    }

    saveDbSoon();

    json(res, 200, {
      id: item.id,
      url: item.url,
      author: item.author,
      hash: item.hash,
      kind: item.kind,
      w: item.w,
      h: item.h,
      ts: item.ts
    });
  }).catch((e) => {
    if (e.message === 'TOO_LARGE') return json(res, 413, { error: 'too_large' });
    json(res, 500, { error: 'server_error' });
  });
}

function handleDelete(req, res, id) {
  readBody(req, 4096).then((buf) => {
    let body;
    try { body = JSON.parse(buf.toString('utf8') || '{}'); } catch (_) { body = {}; }
    const name = normName(body.name);
    const token = String(body.token || '');
    if (!verifyToken(name, token)) return json(res, 403, { error: 'bad_token' });

    const idx = db.items.findIndex((x) => x.id === id);
    if (idx < 0) return json(res, 404, { error: 'not_found' });

    const item = db.items[idx];
    if (item.author !== name) return json(res, 403, { error: 'not_owner' });

    db.items.splice(idx, 1);
    try { fs.unlinkSync(path.join(UPLOAD_DIR, item.file)); } catch (_) {}
    saveDbSoon();
    json(res, 200, { ok: true });
  }).catch(() => json(res, 400, { error: 'bad_request' }));
}

/* ---------------- 路由 ---------------- */

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const p = decodeURIComponent(u.pathname);

  // CORS 预检
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400'
    });
    return res.end();
  }

  if (p === '/api/join' && req.method === 'POST') return handleJoin(req, res);
  if (p === '/api/gallery' && req.method === 'GET') return handleGallery(req, res);
  if (p === '/api/upload' && req.method === 'POST') return handleUpload(req, res);

  const delMatch = /^\/api\/upload\/([\w-]+)$/.exec(p);
  if (delMatch && req.method === 'DELETE') return handleDelete(req, res, delMatch[1]);

  if (p === '/api/health') {
    return json(res, 200, { ok: true, count: db.items.length, uptime: process.uptime() });
  }

  // 上传的图片
  if (p.startsWith('/uploads/')) {
    const safe = path.basename(p);
    if (!/^[\w.-]+$/.test(safe)) {
      res.writeHead(400); return res.end('bad');
    }
    return serveFile(req, res, path.join(UPLOAD_DIR, safe), 604800);
  }

  // 静态资源
  let rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const abs = path.join(PUBLIC_DIR, rel);
  if (!abs.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); return res.end('forbidden');
  }
  const isAsset = /\.(js|css|woff2?|ttf|png|jpg|svg|webp)$/i.test(rel);
  serveFile(req, res, abs, isAsset ? 3600 : 0);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('拍立得 在线版已启动');
  console.log('  本机:   http://127.0.0.1:' + PORT);
  console.log('  局域网: http://<本机IP>:' + PORT);
  console.log('  数据:   ' + DATA_DIR);
  console.log('  已有素材: ' + db.items.length + ' 张');
  if (BASE_URL) console.log('  对外:   ' + BASE_URL);
});

process.on('SIGTERM', () => { saveDbSoon(); setTimeout(() => process.exit(0), 300); });
process.on('SIGINT', () => { saveDbSoon(); setTimeout(() => process.exit(0), 300); });
