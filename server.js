'use strict';
/* =========================================================
   «Сборка» — сервер (back end).
   Без внешних библиотек: http + встроенный SQLite (node:sqlite) + crypto.
   Запуск:  node server.js   →  http://localhost:3000
   ========================================================= */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); }
catch (e) {
  console.error('Нужен Node.js версии 22.13 или новее (там есть встроенный SQLite). Сейчас: ' + process.version);
  process.exit(1);
}

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'sborka.db');
const PUBLIC_DIR = path.join(__dirname, 'public');
const CATEGORIES = ['Учёба', 'Стартап', 'Хакатон', 'Творчество', 'Исследование'];
const SESSION_DAYS = 30;

/* ---------- база данных ---------- */
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    bio           TEXT NOT NULL DEFAULT '',
    skills        TEXT NOT NULL DEFAULT '[]',
    interests     TEXT NOT NULL DEFAULT '[]',
    created_at    TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS projects (
    id          TEXT PRIMARY KEY,
    author_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    description TEXT NOT NULL,
    goal        TEXT NOT NULL,
    category    TEXT NOT NULL,
    recruiting  INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS roles (
    id         TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    skills     TEXT NOT NULL DEFAULT '[]',
    desc       TEXT NOT NULL DEFAULT '',
    seats      INTEGER NOT NULL CHECK (seats BETWEEN 1 AND 20),
    position   INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS applications (
    id         TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    role_id    TEXT NOT NULL REFERENCES roles(id)    ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
    status     TEXT NOT NULL CHECK (status IN ('pending','accepted','rejected','withdrawn')),
    message    TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS members (
    id         TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    role_id    TEXT NOT NULL REFERENCES roles(id)    ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
    app_id     TEXT,
    UNIQUE (project_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_roles_project ON roles(project_id);
  CREATE INDEX IF NOT EXISTS idx_apps_project  ON applications(project_id);
  CREATE INDEX IF NOT EXISTS idx_apps_user     ON applications(user_id);
`);

const q = (sql) => db.prepare(sql);
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

/* ---------- утилиты ---------- */
const uid = (p) => p + crypto.randomBytes(5).toString('hex');
const now = () => new Date().toISOString();
const json = (s) => { try { return JSON.parse(s); } catch { return []; } };
const splitList = (s) => [...new Set(String(s || '').split(',').map((x) => x.trim()).filter(Boolean))];
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return salt.toString('hex') + ':' + hash.toString('hex');
}
function checkPassword(password, stored) {
  const [saltHex, hashHex] = String(stored).split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

/* ---------- ответы ---------- */
class HttpError extends Error {
  constructor(status, error, errors) { super(error || 'error'); this.status = status; this.error = error || ''; this.errors = errors; }
}
const bad = (error, errors) => new HttpError(400, error, errors);
const unauthorized = (m = 'Войдите в аккаунт') => new HttpError(401, m);
const forbidden = (m) => new HttpError(403, m);
const notFound = (m = 'Не найдено') => new HttpError(404, m);

function send(res, status, body, headers = {}) {
  const data = (typeof body === 'string' || Buffer.isBuffer(body)) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Length': Buffer.byteLength(data), ...headers });
  res.end(data);
}

/* ---------- сессии ---------- */
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha(token), userId, exp);
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`);
}
function endSession(req, res) {
  const token = parseCookies(req).sid;
  if (token) q('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
}
function currentUser(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const row = q(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha(token), now());
  return row || null;
}

/* ---------- простое ограничение частоты (защита от подбора пароля) ---------- */
const hits = new Map();
function rateLimit(req, key, max, windowMs) {
  const k = key + ':' + (req.socket.remoteAddress || '');
  const t = Date.now();
  const arr = (hits.get(k) || []).filter((x) => t - x < windowMs);
  arr.push(t); hits.set(k, arr);
  if (arr.length > max) throw new HttpError(429, 'Слишком много попыток. Подождите несколько минут.');
}

/* ---------- выборки ---------- */
const publicUser = (u) => ({ id: u.id, name: u.name, bio: u.bio, skills: json(u.skills), interests: json(u.interests) });

function roleAccepted(roleId) { return q('SELECT COUNT(*) AS n FROM members WHERE role_id = ?').get(roleId).n; }

function buildState(me) {
  const users = q('SELECT * FROM users ORDER BY created_at').all().map(publicUser);
  const roles = q('SELECT * FROM roles ORDER BY position').all();
  const projects = q('SELECT * FROM projects').all().map((p) => ({
    id: p.id, authorId: p.author_id, title: p.title, description: p.description, goal: p.goal,
    category: p.category, recruiting: !!p.recruiting, createdAt: p.created_at,
    roles: roles.filter((r) => r.project_id === p.id)
      .map((r) => ({ id: r.id, title: r.title, skills: json(r.skills), desc: r.desc, seats: r.seats }))
  }));
  const members = q('SELECT * FROM members').all()
    .map((m) => ({ id: m.id, projectId: m.project_id, roleId: m.role_id, userId: m.user_id, appId: m.app_id }));
  // заявки видят только: их отправитель и автор проекта
  const applications = me
    ? q(`SELECT * FROM applications
         WHERE user_id = ? OR project_id IN (SELECT id FROM projects WHERE author_id = ?)`).all(me.id, me.id)
        .map((a) => ({ id: a.id, projectId: a.project_id, roleId: a.role_id, userId: a.user_id, status: a.status, message: a.message, createdAt: a.created_at }))
    : [];
  return {
    ok: true,
    me: me ? { ...publicUser(me), email: me.email } : null,
    users, projects, members, applications
  };
}

/* ---------- обработчики API (все правила — здесь, на сервере) ---------- */
const handlers = {};
const route = (method, pattern, fn) => handlers[method + ' ' + pattern] = fn;

route('GET', '/api/state', ({ me }) => buildState(me));

route('POST', '/api/register', ({ req, res, body }) => {
  rateLimit(req, 'auth', 20, 5 * 60 * 1000);
  const errors = {};
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (name.length < 2) errors.name = 'Введите имя (минимум 2 символа)';
  else if (name.length > 60) errors.name = 'Не длиннее 60 символов';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) errors.email = 'Введите почту в формате name@example.ru';
  else if (q('SELECT 1 FROM users WHERE email = ?').get(email)) errors.email = 'Эта почта уже зарегистрирована';
  if (password.length < 6) errors.password = 'Пароль — минимум 6 символов';
  else if (password.length > 200) errors.password = 'Пароль слишком длинный';
  if (Object.keys(errors).length) throw bad('', errors);
  const id = uid('u');
  q('INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, name, email, hashPassword(password), now());
  startSession(res, id);
  return { ok: true, id };
});

route('POST', '/api/login', ({ req, res, body }) => {
  rateLimit(req, 'auth', 20, 5 * 60 * 1000);
  const email = String(body.email || '').trim().toLowerCase();
  const u = q('SELECT * FROM users WHERE email = ?').get(email);
  if (!u || !checkPassword(String(body.password || ''), u.password_hash)) throw bad('Неверная почта или пароль');
  startSession(res, u.id);
  return { ok: true, id: u.id };
});

route('POST', '/api/logout', ({ req, res }) => { endSession(req, res); return { ok: true }; });

route('PUT', '/api/profile', ({ me, body }) => {
  if (!me) throw unauthorized('Войдите, чтобы изменить профиль');
  const errors = {};
  const name = String(body.name || '').trim();
  const bio = String(body.bio || '').trim();
  if (name.length < 2) errors.name = 'Введите имя (минимум 2 символа)';
  else if (name.length > 60) errors.name = 'Не длиннее 60 символов';
  if (bio.length > 300) errors.bio = 'Не длиннее 300 символов';
  if (Object.keys(errors).length) throw bad('', errors);
  q('UPDATE users SET name = ?, bio = ?, skills = ?, interests = ? WHERE id = ?').run(
    name, bio,
    JSON.stringify(splitList(body.skills).slice(0, 15)),
    JSON.stringify(splitList(body.interests).slice(0, 15)),
    me.id
  );
  return { ok: true, id: me.id };
});

function validateProject(d) {
  const e = {};
  const title = String(d.title || '').trim(), desc = String(d.description || '').trim(), goal = String(d.goal || '').trim();
  if (!title) e.title = 'Введите название'; else if (title.length < 3) e.title = 'Минимум 3 символа'; else if (title.length > 80) e.title = 'Не длиннее 80 символов';
  if (!desc) e.description = 'Введите описание'; else if (desc.length > 1000) e.description = 'Не длиннее 1000 символов';
  if (!goal) e.goal = 'Укажите цель или ожидаемый результат'; else if (goal.length > 300) e.goal = 'Не длиннее 300 символов';
  if (!CATEGORIES.includes(d.category)) e.category = 'Выберите категорию';
  const roles = Array.isArray(d.roles) ? d.roles : [];
  if (!roles.length) e.roles = 'Добавьте хотя бы одну вакансию';
  if (roles.length > 15) e.roles = 'Не больше 15 вакансий';
  roles.forEach((r, i) => {
    const rt = String(r.title || '').trim();
    if (!rt) e[`roles.${i}.title`] = 'Введите название роли'; else if (rt.length > 50) e[`roles.${i}.title`] = 'Не длиннее 50 символов';
    const s = String(r.seats ?? '').trim();
    if (!/^\d+$/.test(s) || +s < 1 || +s > 20) e[`roles.${i}.seats`] = 'Целое число от 1 до 20';
    if (String(r.desc || '').trim().length > 300) e[`roles.${i}.desc`] = 'Не длиннее 300 символов';
  });
  return e;
}

function saveProject(me, projectId, d) {
  if (!me) throw unauthorized('Войдите, чтобы сохранить проект');
  const errors = validateProject(d);
  const dRoles = Array.isArray(d.roles) ? d.roles : [];
  let p = null, oldRoles = [];
  if (projectId) {
    p = q('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!p) throw notFound('Проект не найден');
    if (p.author_id !== me.id) throw forbidden('Изменять проект может только его автор');
    oldRoles = q('SELECT * FROM roles WHERE project_id = ?').all(p.id);
    const keep = new Set(dRoles.filter((r) => r.id).map((r) => r.id));
    for (const old of oldRoles) {
      const linked = q('SELECT 1 FROM applications WHERE role_id = ?').get(old.id) || q('SELECT 1 FROM members WHERE role_id = ?').get(old.id);
      if (!keep.has(old.id) && linked) errors.roles = `Нельзя удалить вакансию «${old.title}»: с ней связаны заявки или участники`;
    }
    dRoles.forEach((r, i) => {
      const old = r.id && oldRoles.find((x) => x.id === r.id);
      if (old && !errors[`roles.${i}.seats`] && +r.seats < roleAccepted(old.id)) {
        errors[`roles.${i}.seats`] = `Нельзя меньше числа принятых участников (${roleAccepted(old.id)})`;
      }
    });
  }
  if (Object.keys(errors).length) throw bad('', errors);

  return tx(() => {
    const id = p ? p.id : uid('p');
    const f = [String(d.title).trim(), String(d.description).trim(), String(d.goal).trim(), d.category];
    if (p) q('UPDATE projects SET title = ?, description = ?, goal = ?, category = ? WHERE id = ?').run(...f, id);
    else q('INSERT INTO projects (id, author_id, title, description, goal, category, recruiting, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)').run(id, me.id, ...f, now());

    const keptIds = new Set();
    dRoles.forEach((r, i) => {
      const old = r.id && oldRoles.find((x) => x.id === r.id);
      const vals = [String(r.title).trim(), JSON.stringify(splitList(r.skills).slice(0, 10)), String(r.desc || '').trim(), +r.seats, i];
      if (old) { q('UPDATE roles SET title = ?, skills = ?, desc = ?, seats = ?, position = ? WHERE id = ?').run(...vals, old.id); keptIds.add(old.id); }
      else q('INSERT INTO roles (id, project_id, title, skills, desc, seats, position) VALUES (?, ?, ?, ?, ?, ?, ?)').run(uid('r'), id, ...vals);
    });
    for (const old of oldRoles) if (!keptIds.has(old.id)) q('DELETE FROM roles WHERE id = ?').run(old.id);
    return { ok: true, id };
  });
}
route('POST', '/api/projects', ({ me, body }) => saveProject(me, null, body));
route('PUT', '/api/projects/:id', ({ me, body, params }) => saveProject(me, params.id, body));

route('POST', '/api/projects/:id/toggle-recruiting', ({ me, params }) => {
  if (!me) throw unauthorized();
  const p = q('SELECT * FROM projects WHERE id = ?').get(params.id);
  if (!p) throw notFound('Проект не найден');
  if (p.author_id !== me.id) throw forbidden('Только автор может менять статус набора');
  const next = p.recruiting ? 0 : 1;
  q('UPDATE projects SET recruiting = ? WHERE id = ?').run(next, p.id);
  return { ok: true, recruiting: !!next };
});

route('POST', '/api/projects/:id/apply', ({ me, body, params }) => tx(() => {
  if (!me) throw unauthorized('Войдите, чтобы подать заявку');
  const p = q('SELECT * FROM projects WHERE id = ?').get(params.id);
  if (!p) throw notFound('Проект не найден');
  if (p.author_id === me.id) throw bad('Нельзя подать заявку в собственный проект');
  if (q('SELECT 1 FROM members WHERE project_id = ? AND user_id = ?').get(p.id, me.id)) throw bad('Вы уже в составе этого проекта');
  if (!p.recruiting) throw bad('Набор закрыт');
  const role = q('SELECT * FROM roles WHERE id = ? AND project_id = ?').get(String(body.roleId || ''), p.id);
  if (!role) throw bad('', { role: 'Выберите вакансию' });
  if (role.seats - roleAccepted(role.id) <= 0) throw bad('', { role: 'В этой вакансии нет свободных мест' });
  if (q("SELECT 1 FROM applications WHERE project_id = ? AND user_id = ? AND status = 'pending'").get(p.id, me.id)) throw bad('У вас уже есть заявка на рассмотрении в этом проекте');
  const msg = String(body.message || '').trim();
  if (!msg) throw bad('', { message: 'Напишите сопроводительное сообщение' });
  if (msg.length > 500) throw bad('', { message: 'Не длиннее 500 символов' });
  q("INSERT INTO applications (id, project_id, role_id, user_id, status, message, created_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
    .run(uid('a'), p.id, role.id, me.id, msg, now());
  return { ok: true };
}));

function loadApp(me, id) {
  if (!me) throw unauthorized();
  const a = q('SELECT * FROM applications WHERE id = ?').get(id);
  if (!a) throw notFound('Заявка не найдена');
  return a;
}

route('POST', '/api/applications/:id/withdraw', ({ me, params }) => {
  const a = loadApp(me, params.id);
  if (a.user_id !== me.id) throw forbidden('Отозвать можно только свою заявку');
  if (a.status !== 'pending') throw bad('Отозвать можно только заявку на рассмотрении');
  q("UPDATE applications SET status = 'withdrawn' WHERE id = ?").run(a.id);
  return { ok: true };
});

route('POST', '/api/applications/:id/accept', ({ me, params }) => tx(() => {
  const a = loadApp(me, params.id);
  const p = q('SELECT * FROM projects WHERE id = ?').get(a.project_id);
  if (p.author_id !== me.id) throw forbidden('Обрабатывать заявки может только автор проекта');
  if (a.status !== 'pending') throw bad('Заявка уже обработана');
  if (!p.recruiting) throw bad('Набор закрыт. Откройте набор, чтобы принять заявку');
  const role = q('SELECT * FROM roles WHERE id = ?').get(a.role_id);
  if (!role || role.seats - roleAccepted(role.id) <= 0) throw bad('Свободных мест в этой вакансии нет');
  if (q('SELECT 1 FROM members WHERE project_id = ? AND user_id = ?').get(p.id, a.user_id)) throw bad('Этот человек уже в составе');
  q("UPDATE applications SET status = 'accepted' WHERE id = ?").run(a.id);
  q('INSERT INTO members (id, project_id, role_id, user_id, app_id) VALUES (?, ?, ?, ?, ?)').run(uid('m'), p.id, role.id, a.user_id, a.id);
  return { ok: true };
}));

route('POST', '/api/applications/:id/reject', ({ me, params }) => {
  const a = loadApp(me, params.id);
  const p = q('SELECT * FROM projects WHERE id = ?').get(a.project_id);
  if (p.author_id !== me.id) throw forbidden('Обрабатывать заявки может только автор проекта');
  if (a.status !== 'pending') throw bad('Заявка уже обработана');
  q("UPDATE applications SET status = 'rejected' WHERE id = ?").run(a.id);
  return { ok: true };
});

/* ---------- маршрутизатор ---------- */
function matchRoute(method, pathname) {
  for (const key of Object.keys(handlers)) {
    const [m, pattern] = key.split(' ');
    if (m !== method) continue;
    const names = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
    const hit = pathname.match(re);
    if (hit) return { fn: handlers[key], params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(hit[i + 1])])) };
  }
  return null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 100 * 1024) { reject(new HttpError(413, 'Слишком большой запрос')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' ? v : {}); }
      catch { reject(bad('Некорректный JSON')); }
    });
    req.on('error', reject);
  });
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
};

async function handleApi(req, res, url) {
  const found = matchRoute(req.method, url.pathname);
  if (!found) throw notFound('Неизвестный адрес API');
  // защита от CSRF: изменяющие запросы принимаем только как JSON (чужие сайты так отправить не могут)
  if (req.method !== 'GET' && !String(req.headers['content-type'] || '').includes('application/json') && req.headers['content-length'] !== '0' && req.headers['content-length'] !== undefined) {
    throw new HttpError(415, 'Нужен Content-Type: application/json');
  }
  const body = req.method === 'GET' ? {} : await readBody(req);
  const me = currentUser(req);
  const out = found.fn({ req, res, me, body, params: found.params });
  send(res, 200, out, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp' };

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    send(res, 200, data, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
    else send(res, 405, 'Method not allowed');
  } catch (e) {
    if (e instanceof HttpError) {
      send(res, e.status, { ok: false, error: e.error, errors: e.errors }, { 'Content-Type': 'application/json; charset=utf-8' });
    } else {
      console.error(e);
      send(res, 500, { ok: false, error: 'Внутренняя ошибка сервера' }, { 'Content-Type': 'application/json; charset=utf-8' });
    }
  }
});

// чистим просроченные сессии при старте и раз в час
const cleanup = () => q('DELETE FROM sessions WHERE expires_at < ?').run(now());
cleanup(); setInterval(cleanup, 3600e3).unref();

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Сборка запущена: http://localhost:${PORT}`);
  console.log(`База данных: ${DB_FILE}`);
});
