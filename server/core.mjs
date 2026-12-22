// Основа агента: база, вход, роли, журнал действий, копии, раздача страниц. Без сторонних библиотек.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const SESSION_MS = 12 * 3600e3;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
export class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
export const bad = (msg, extra) => new HttpError(400, msg, extra);
export const str = (v, max = 500) => String(v == null ? '' : v).trim().slice(0, max);
export const now = () => new Date().toISOString();
export const isDate = s => /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s));
export const lc = s => str(s, 1e6).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');

const BASE_SCHEMA = `
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, login TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL,
  pass TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, must_change INTEGER NOT NULL DEFAULT 0, extra TEXT NOT NULL DEFAULT '{}', created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, entity TEXT NOT NULL DEFAULT '', info TEXT NOT NULL DEFAULT '');
`;

export function openDb(file, schema) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(BASE_SCHEMA + schema);
  const cache = new Map(), prep = sql => { let s = cache.get(sql); if (!s) cache.set(sql, s = db.prepare(sql)); return s; };
  let depth = 0;
  return {
    get: (sql, ...a) => prep(sql).get(...a), all: (sql, ...a) => prep(sql).all(...a), run: (sql, ...a) => prep(sql).run(...a),
    tx(fn) {
      if (depth) return fn();
      db.exec('BEGIN IMMEDIATE'); depth = 1;
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { depth = 0; }
    },
    copyTo(f) { fs.rmSync(f, { force: true }); db.prepare('VACUUM INTO ?').run(f); },
    close() { cache.clear(); db.close(); }
  };
}

function hashPass(p) { const s = crypto.randomBytes(16); return s.toString('hex') + '$' + crypto.scryptSync(p, s, 32).toString('hex'); }
function checkPass(p, stored) { const [s, h] = stored.split('$'); return crypto.timingSafeEqual(crypto.scryptSync(p, Buffer.from(s, 'hex'), 32), Buffer.from(h, 'hex')); }
const DUMMY = hashPass('нет такого пользователя');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

/* opts: dataDir, name (имя базы), cookie, schema, roles, defaults (настройки), cleanSettings, publicDir, ollama */
export function createCore(opts) {
  const { dataDir, name, cookie, roles, publicDir } = opts, ollama = opts.ollama || 'http://127.0.0.1:11434';
  const dir = n => path.join(dataDir, n);
  for (const d of ['files', 'backups']) fs.mkdirSync(dir(d), { recursive: true });
  const db = openDb(dir(name + '.db'), opts.schema);
  let settings = null;
  const getSettings = () => settings || (settings = { ...opts.defaults, ...JSON.parse((db.get("SELECT v FROM settings WHERE k='org'") || { v: '{}' }).v) });
  const audit = (u, action, entity = '', info = '') => db.run('INSERT INTO audit(ts, who, action, entity, info) VALUES(?,?,?,?,?)', now(), u ? u.name : '—', action, String(entity), str(info, 1000));
  const pub = r => ({ id: r.id, login: r.login, name: r.name, role: r.role, active: !!r.active, mustChange: !!r.must_change, extra: JSON.parse(r.extra) });

  const fails = new Map();
  const throttle = k => { const f = fails.get(k); if (f && f.n >= 5 && Date.now() < f.until) throw new HttpError(429, 'Слишком много попыток входа. Подождите минуту.'); };
  const fail = k => { const f = fails.get(k) || { n: 0, until: 0 }; fails.set(k, { n: Date.now() > f.until ? 1 : f.n + 1, until: Date.now() + 60e3 }); if (fails.size > 5000) fails.clear(); };
  const newPass = p => { if (typeof p !== 'string' || p.length < 8 || p.length > 200) throw bad('Пароль должен быть от 8 символов'); return hashPass(p); };
  const newLogin = l => { l = lc(l); if (!/^[a-zа-я0-9._-]{3,40}$/i.test(l)) throw bad('Логин: от 3 символов, буквы, цифры, точка, дефис'); return l; };
  function startSession(res, uid) {
    const t = crypto.randomBytes(32).toString('hex');
    db.run('DELETE FROM sessions WHERE expires < ?', Date.now());
    db.run('INSERT INTO sessions(hash, user_id, expires) VALUES(?,?,?)', sha(t), uid, Date.now() + SESSION_MS);
    res.setHeader('Set-Cookie', `${cookie}=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`);
  }
  function auth(req) {
    const m = new RegExp(`(?:^|;\\s*)${cookie}=([0-9a-f]{64})`).exec(req.headers.cookie || '');
    if (!m) return null;
    const h = sha(m[1]), r = db.get('SELECT u.*, s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires > ? AND u.active = 1', h, Date.now());
    if (!r) return null;
    if (r.expires - Date.now() < SESSION_MS / 2) db.run('UPDATE sessions SET expires = ? WHERE hash = ?', Date.now() + SESSION_MS, h);
    return Object.assign(pub(r), { hash: h });
  }

  const routes = [];
  /* on('PUT programs/:id/plan', ['admin'], handler, {raw, limit}). Роли null — любой вошедший. */
  const on = (spec, allow, fn, o = {}) => { const [m, p] = spec.split(' '); routes.push({ m, parts: p.split('/'), allow, fn, ...o }); };
  const readBody = (req, limit) => new Promise((ok, no) => {
    const a = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { no(new HttpError(413, 'Слишком большой файл')); req.resume(); } else a.push(c); });
    req.on('end', () => ok(Buffer.concat(a))); req.on('error', no);
  });
  const send = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

  /* Запрос к локальной модели. Закрыли страницу — модель останавливается. */
  function llm(pathName, body, res) {
    return new Promise((ok, no) => {
      const u = new URL(ollama + pathName), data = body ? JSON.stringify(body) : '';
      const rq = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {} }, r => {
        const a = []; r.on('data', c => a.push(c)); r.on('error', no);
        r.on('end', () => { try { const j = JSON.parse(Buffer.concat(a).toString('utf8')); if (r.statusCode !== 200 || j.error) no(new HttpError(502, 'ИИ не справился: ' + str(j.error || r.statusCode, 200))); else ok(j); } catch { no(new HttpError(502, 'ИИ ответил непонятно')); } });
      });
      rq.on('error', () => no(new HttpError(502, 'ИИ не подключён. Всё остальное работает без него.')));
      if (res) res.on('close', () => { if (!res.writableEnded) rq.destroy(); });
      if (data) rq.write(data);
      rq.end();
    });
  }

  const ADMIN = ['admin'];
  on('GET users', ADMIN, () => db.all('SELECT * FROM users ORDER BY name').map(pub));
  const saveUser = ({ u, p, body: b }) => {
    const prev = p.id ? db.get('SELECT * FROM users WHERE id = ?', +p.id) : null;
    if (p.id && !prev) throw new HttpError(404, 'Сотрудник не найден');
    const role = Object.hasOwn(roles, b.role) ? b.role : prev ? prev.role : '', nm = str(b.name, 120) || (prev && prev.name);
    if (!nm || !role) throw bad('Укажите имя и роль');
    const extra = b.extra ? JSON.stringify(opts.cleanExtra(b.extra)) : prev ? prev.extra : '{}';
    if (!prev) {
      const login = newLogin(b.login), pass = newPass(b.password);
      if (db.get('SELECT 1 FROM users WHERE login = ?', login)) throw bad('Такой логин уже есть');
      db.run('INSERT INTO users(login, name, role, pass, must_change, extra, created) VALUES(?,?,?,?,1,?,?)', login, nm, role, pass, extra, now());
      audit(u, 'Добавлен сотрудник', '', `${nm} (${login})`);
    } else {
      const active = b.active === undefined ? !!prev.active : !!b.active, pass = b.password ? newPass(b.password) : null;
      if (prev.id === u.id && (!active || role !== 'admin')) throw bad('Нельзя отключить самого себя или снять с себя права администратора');
      db.tx(() => {
        db.run('UPDATE users SET name=?, role=?, active=?, extra=? WHERE id=?', nm, role, active ? 1 : 0, extra, prev.id);
        if (pass) db.run('UPDATE users SET pass=?, must_change=1 WHERE id=?', pass, prev.id);
        if (!active || pass) db.run('DELETE FROM sessions WHERE user_id = ?', prev.id);
        audit(u, 'Изменён сотрудник', '', nm + (pass ? ', новый пароль' : '') + (active ? '' : ', отключён'));
      });
    }
    return { ok: true };
  };
  on('POST users', ADMIN, saveUser); on('PUT users/:id', ADMIN, saveUser);
  on('PUT settings', ADMIN, ({ u, body }) => {
    const s = opts.cleanSettings(body);
    db.run("INSERT INTO settings(k, v) VALUES('org', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", JSON.stringify(s));
    settings = null; audit(u, 'Изменены настройки'); if (opts.onSettings) opts.onSettings(); return getSettings();
  });
  on('GET audit', ADMIN, () => { const l = db.all('SELECT ts, who, action, entity, info FROM audit ORDER BY id DESC LIMIT 300'); return opts.auditView ? opts.auditView(l) : l; });
  on('GET backup', ADMIN, ({ u, res }) => {
    const f = dir('backups/download-' + crypto.randomUUID() + '.db');
    db.copyTo(f); audit(u, 'Скачана копия базы');
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}-${now().slice(0, 10)}.db"`, 'Cache-Control': 'no-store' });
    const s = fs.createReadStream(f); s.on('close', () => fs.rm(f, { force: true }, () => { })); res.on('close', () => s.destroy()); s.pipe(res);
  });
  on('GET ai', null, async () => ({ models: ((await llm('/api/tags')).models || []).map(m => m.name).filter(n => !/embed/i.test(n)) }));

  async function api(req, res, url) {
    const parts = url.pathname.slice(5).split('/').map(decodeURIComponent), m = req.method;
    if (m !== 'GET' && req.headers.origin) { let h = ''; try { h = new URL(req.headers.origin).host; } catch { } if (h !== req.headers.host) throw new HttpError(403, 'Запрос с чужого сайта'); }
    const json = async limit => {
      if (!/^application\/json/.test(req.headers['content-type'] || '')) throw bad('Ожидался JSON');
      let j; try { j = JSON.parse((await readBody(req, limit)).toString('utf8')); } catch (e) { if (e instanceof HttpError) throw e; throw bad('Повреждённый запрос'); }
      if (!j || typeof j !== 'object') throw bad('Пустой запрос');
      return j;
    };
    const key = m + ' ' + parts.join('/'), local = /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || ''), empty = () => !db.get('SELECT 1 FROM users LIMIT 1');
    if (key === 'GET state') { const u = auth(req); if (u) delete u.hash; return send(res, 200, { setup: empty(), local, user: u, settings: u ? getSettings() : null, roles }); }
    if (key === 'POST setup') {
      if (!empty()) throw new HttpError(403, 'Администратор уже создан');
      if (!local) throw new HttpError(403, 'Первую настройку выполняют на компьютере, где стоит программа');
      const b = await json(1e4), login = newLogin(b.login), pass = newPass(b.password), nm = str(b.name, 120);
      if (!nm) throw bad('Укажите имя');
      const id = Number(db.run("INSERT INTO users(login, name, role, pass, created) VALUES(?,?,'admin',?,?)", login, nm, pass, now()).lastInsertRowid);
      audit({ name: nm }, 'Создан администратор'); startSession(res, id); return send(res, 200, { ok: true });
    }
    if (key === 'POST login') {
      const b = await json(1e4), login = lc(b.login), k = login + '|' + req.socket.remoteAddress; throttle(k);
      const r = db.get('SELECT * FROM users WHERE login = ? AND active = 1', login), ok = checkPass(String(b.password || ''), r ? r.pass : DUMMY);
      if (!r || !ok) { fail(k); audit(null, 'Неудачный вход', '', login); throw new HttpError(401, 'Неверный логин или пароль'); }
      fails.delete(k); audit(r, 'Вход'); startSession(res, r.id); return send(res, 200, { ok: true });
    }
    const u = auth(req);
    if (!u) throw new HttpError(401, 'Войдите в систему');
    if (key === 'POST logout') { db.run('DELETE FROM sessions WHERE hash = ?', u.hash); res.setHeader('Set-Cookie', `${cookie}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`); return send(res, 200, { ok: true }); }
    if (key === 'POST password') {
      const b = await json(1e4), k = u.login + '|' + req.socket.remoteAddress; throttle(k);
      if (!checkPass(String(b.old || ''), db.get('SELECT pass FROM users WHERE id = ?', u.id).pass)) { fail(k); throw bad('Текущий пароль указан неверно'); }
      if (b.password === b.old) throw bad('Новый пароль совпадает со старым');
      db.run('UPDATE users SET pass = ?, must_change = 0 WHERE id = ?', newPass(b.password), u.id);
      db.run('DELETE FROM sessions WHERE user_id = ? AND hash <> ?', u.id, u.hash); audit(u, 'Сменил пароль'); return send(res, 200, { ok: true });
    }
    if (u.mustChange) throw new HttpError(403, 'Сначала смените временный пароль', { mustChange: true });
    for (const r of routes) {
      if (r.m !== m || r.parts.length !== parts.length) continue;
      const p = {};
      if (!r.parts.every((x, i) => x[0] === ':' ? (p[x.slice(1)] = parts[i], true) : x === parts[i])) continue;
      if (r.allow && !r.allow.includes(u.role)) throw new HttpError(403, 'Недостаточно прав для этого действия');
      const body = m === 'GET' || m === 'DELETE' ? null : r.raw ? await readBody(req, r.limit || 25e6) : await json(r.limit || 5e6);
      const out = await r.fn({ u, p, q: url.searchParams, body, req, res });
      if (out !== undefined) send(res, 200, out);
      return;
    }
    throw new HttpError(404, 'Нет такого адреса');
  }

  function serveStatic(res, pathname) {
    const root = path.resolve(publicDir), file = path.resolve(root, pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '')), type = MIME[path.extname(file)];
    if (!type || !file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }); fs.createReadStream(file).pipe(res);
  }
  const server = http.createServer(async (req, res) => {
    for (const [k, v] of [['X-Content-Type-Options', 'nosniff'], ['X-Frame-Options', 'DENY'], ['Referrer-Policy', 'no-referrer'],
      ['Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"]]) res.setHeader(k, v);
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else if (req.method === 'GET') serveStatic(res, url.pathname);
      else { res.writeHead(405); res.end(); }
    } catch (e) {
      const known = e instanceof HttpError || e instanceof URIError;
      if (!known) console.error(now(), req.method, req.url, e);
      if (res.headersSent || res.destroyed) return res.destroy();
      send(res, e.status || (known ? 400 : 500), { error: e instanceof HttpError ? e.message : 'Ошибка на сервере. Данные не изменены.', ...(e.extra || {}) });
    }
  });
  server.requestTimeout = 0;
  const backup = () => { try {
    const f = `${name}-${new Date().toLocaleDateString('sv-SE')}.db`; if (!fs.existsSync(dir('backups/' + f))) db.copyTo(dir('backups/' + f));
    for (const x of fs.readdirSync(dir('backups')).filter(x => /-\d{4}-\d\d-\d\d\.db$/.test(x)).sort().slice(0, -30)) fs.rmSync(dir('backups/' + x), { force: true });
  } catch (e) { console.error('Копия не создана:', e.message); } };
  backup(); const timer = setInterval(backup, 3600e3); timer.unref();
  return { db, on, audit, llm, getSettings, server, file: id => dir('files/' + path.basename(String(id))),
    close: () => new Promise(r => { clearInterval(timer); server.closeAllConnections(); server.close(() => { db.close(); r(); }); }) };
}
