'use strict';

/* =========================================================
   «Сборка» — клиент (front end).
   Часть 1. Связь с сервером: все данные и правила живут на сервере (server.js + SQLite).
   Часть 2. Интерфейс: страницы, формы, события.
   ========================================================= */

const CATEGORIES = ['Учёба', 'Стартап', 'Хакатон', 'Творчество', 'Исследование'];
const APP_STATUS = { pending: 'На рассмотрении', accepted: 'Принята', rejected: 'Отклонена', withdrawn: 'Отозвана' };
const APP_ICON = { pending: '◔', accepted: '✔', rejected: '✖', withdrawn: '↩' };
const STATE_LABEL = { open: 'Набор открыт', closed: 'Набор закрыт', full: 'Мест нет' };
const STATE_ICON = { open: '●', closed: '■', full: '▲' };

/* ---------- утилиты ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + Math.random().toString(36).slice(2, 9);
const fmtDate = iso => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' });
const initials = n => n.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const splitList = s => [...new Set(String(s || '').split(',').map(x => x.trim()).filter(Boolean))];
const plural = (n, [a, b, c]) => { const m = n % 100, d = n % 10; if (m > 10 && m < 20) return c; if (d === 1) return a; if (d > 1 && d < 5) return b; return c; };
const seatsText = n => `${n} ${plural(n, ['место', 'места', 'мест'])}`;

/* ---------- вспомогательные выборки ---------- */
const getUser = id => db.users.find(u => u.id === id);
const getProject = id => db.projects.find(p => p.id === id);
const roleAccepted = (p, r) => db.members.filter(m => m.projectId === p.id && m.roleId === r.id).length;
const roleFree = (p, r) => r.seats - roleAccepted(p, r);
const projectFree = p => p.roles.reduce((s, r) => s + roleFree(p, r), 0);
const projectState = p => (!p.recruiting ? 'closed' : projectFree(p) <= 0 ? 'full' : 'open');
const pendingCount = p => db.applications.filter(a => a.projectId === p.id && a.status === 'pending').length;

/* =========================================================
   ЧАСТЬ 1. Связь с сервером
   Каждый метод возвращает { ok:true, ... } или { ok:false, error, errors }
   ========================================================= */
let db = { users: [], projects: [], members: [], applications: [] };   // копия данных с сервера
let current = null;                                                    // вошедший пользователь

async function request(method, url, body) {
  try {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin'
    });
    return await res.json();
  } catch (e) {
    return { ok: false, offline: true, error: 'Нет связи с сервером. Запущен ли «node server.js»?' };
  }
}

async function refresh() {
  const r = await request('GET', '/api/state');
  if (r.ok) {
    db = { users: r.users, projects: r.projects, members: r.members, applications: r.applications };
    current = r.me;
  }
  return r;
}

/* изменение данных на сервере и сразу обновление локальной копии */
async function mutate(method, url, body) {
  const r = await request(method, url, body === undefined ? {} : body);
  if (r.ok) await refresh();
  return r;
}

const Api = {
  me: () => current,
  register: d => mutate('POST', '/api/register', d),
  login: (email, password) => mutate('POST', '/api/login', { email, password }),
  async logout() { await request('POST', '/api/logout', {}); await refresh(); },
  saveProfile: d => mutate('PUT', '/api/profile', d),
  saveProject: (id, d) => (id ? mutate('PUT', '/api/projects/' + id, d) : mutate('POST', '/api/projects', d)),
  toggleRecruiting: id => mutate('POST', `/api/projects/${id}/toggle-recruiting`),
  apply: (projectId, roleId, message) => mutate('POST', `/api/projects/${projectId}/apply`, { roleId, message }),
  withdraw: id => mutate('POST', `/api/applications/${id}/withdraw`),
  accept: id => mutate('POST', `/api/applications/${id}/accept`),
  reject: id => mutate('POST', `/api/applications/${id}/reject`),
  /* Заявки проекта сервер отдаёт только автору, поэтому проверка тут — только для удобства интерфейса. */
  applicationsOf(projectId) {
    const p = getProject(projectId);
    if (!current || !p || p.authorId !== current.id) return null;
    return db.applications.filter(a => a.projectId === projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
};

/* =========================================================
   ЧАСТЬ 2. Интерфейс
   ========================================================= */
const state = { next: null, filters: filtersFromUrl(), appFilter: '' };

function filtersFromUrl() {
  const sp = new URLSearchParams(location.search);
  const pick = k => sp.get(k) || '';
  return { q: pick('q'), category: pick('category'), skill: pick('skill'), status: pick('status'), sort: pick('sort') === 'old' ? 'old' : 'new' };
}

const badge = st => `<span class="badge badge-${st}"><span aria-hidden="true">${STATE_ICON[st]}</span> ${STATE_LABEL[st]}</span>`;
const appBadge = s => `<span class="badge badge-${s}"><span aria-hidden="true">${APP_ICON[s]}</span> ${APP_STATUS[s]}</span>`;
const avatar = u => `<span class="avatar" aria-hidden="true">${esc(initials(u.name))}</span>`;
const chips = arr => (arr.length ? `<ul class="chips">${arr.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : '');
const userLink = u => `<a href="#/user/${u.id}">${esc(u.name)}</a>`;
const go = hash => { if (location.hash === hash) route(); else location.hash = hash; };
const field = (label, control, key, hint = '') =>
  `<label class="field"><span class="lbl">${label}</span>${control}${hint ? `<span class="hint">${hint}</span>` : ''}<span class="err" data-err="${key}" role="alert"></span></label>`;

let toastTimer;
function toast(msg, type = 'ok') {
  const t = $('#toast');
  t.textContent = msg; t.className = `toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 4500);
}
function openDialog(html) { const d = $('#dlg'); d.innerHTML = `<div class="dlg-body">${html}</div>`; if (!d.open) d.showModal(); }
function closeDialog() { const d = $('#dlg'); if (d.open) d.close(); }

function showErrors(form, errors = {}) {
  form.querySelectorAll('[data-err]').forEach(el => { el.textContent = ''; });
  form.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  let first = null;
  for (const [key, msg] of Object.entries(errors)) {
    let box;
    const m = key.match(/^roles\.(\d+)\.(\w+)$/);
    if (m) { const row = form.querySelectorAll('.role-row')[+m[1]]; box = row && row.querySelector(`[data-err="r-${m[2]}"]`); }
    else box = form.querySelector(`[data-err="${key}"]`);
    if (!box) continue;
    box.textContent = msg;
    const input = (box.closest('label') && box.closest('label').querySelector('input,select,textarea')) || null;
    if (input) { input.setAttribute('aria-invalid', 'true'); first = first || input; }
  }
  if (first) first.focus();
}

/* ---------- шапка ---------- */
function renderNav(key) {
  const me = Api.me();
  const link = (href, label, k) => `<a href="${href}"${key === k ? ' aria-current="page"' : ''}>${label}</a>`;
  $('#nav-links').innerHTML =
    link('#/', 'Каталог', 'catalog') +
    (me ? link('#/my-projects', 'Мои проекты', 'my-projects') + link('#/my-applications', 'Мои заявки', 'my-applications') + link('#/profile', 'Профиль', 'profile') : '') +
    '<a class="btn primary small nav-create" href="#/project/new">+ Создать проект</a>' +
    (me ? `<a class="nav-user" href="#/user/${me.id}">${esc(me.name)}</a><button class="btn ghost small" type="button" data-action="logout">Выйти</button>` : link('#/login', 'Войти', 'login'));
}

/* ---------- страницы ---------- */
function viewCatalog() {
  const f = state.filters;
  const skills = [...new Set(db.projects.flatMap(p => p.roles.flatMap(r => r.skills)))].sort((a, b) => a.localeCompare(b, 'ru'));
  const opt = (v, l, cur) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(l)}</option>`;
  return `
  <section class="catalog-hero" aria-labelledby="catalog-hero-title">
    <div class="catalog-hero-copy">
      <p class="eyebrow"><span class="eyebrow-dot"></span> Здесь рождаются команды</p>
      <h1 id="catalog-hero-title" tabindex="-1">Большие идеи<br><em>начинаются</em><br>здесь</h1>
      <p class="catalog-lead">Находи команду для своей идеи<br class="desktop-break"> или присоединяйся к проекту.</p>
      <div class="hero-actions"><a class="btn primary" href="#/project/new">Создать проект <span aria-hidden="true">→</span></a><a class="hero-secondary" href="#/" data-action="scroll-catalog">Твоя следующая команда — здесь</a></div>
    </div>
    <div class="catalog-hero-art" aria-hidden="true">
      <img src="hero.jpg" alt="" width="872" height="542" decoding="async">
    </div>
  </section>
  <form id="filters" class="filters catalog-filters" role="search" aria-label="Поиск и фильтры" novalidate>
    <label class="field search-field"><span class="search-input-wrap"><span class="search-symbol" aria-hidden="true">⌕</span><input type="search" name="q" value="${esc(f.q)}" placeholder="Поиск по проектам..."></span></label>
    <label class="field"><span class="visually-hidden">Категория</span><select name="category">${opt('', 'Категория', f.category)}${CATEGORIES.map(c => opt(c, c, f.category)).join('')}</select></label>
    <label class="field"><span class="visually-hidden">Навык</span><select name="skill">${opt('', 'Навык', f.skill)}${skills.map(s => opt(s, s, f.skill)).join('')}</select></label>
    <label class="field"><span class="visually-hidden">Статус</span><select name="status">${opt('', 'Статус', f.status)}${Object.keys(STATE_LABEL).map(k => opt(k, STATE_LABEL[k], f.status)).join('')}</select></label>
    <label class="field sort-field"><span class="visually-hidden">Сортировка</span><select name="sort">${opt('new', 'Сортировка', f.sort)}${opt('old', 'Сначала старые', f.sort)}</select></label>
    <button class="filter-reset" type="button" data-action="reset-filters"><span aria-hidden="true">⌕</span></button>
  </form>
  <section class="catalog-section" aria-labelledby="catalog-title">
    <div class="catalog-section-head">
      <div><p class="section-kicker"><span></span> Открытые возможности</p><h2 id="catalog-title">Найди свой проект</h2></div>
    </div>
    <div class="results-heading"><p id="count" class="results-count" aria-live="polite"></p><span class="results-caption">ПРОЕКТЫ СООБЩЕСТВА</span></div>
    <div id="list" class="grid catalog-grid"></div>
  </section>`;
}

function filteredProjects() {
  const f = state.filters, q = f.q.trim().toLowerCase();
  const list = db.projects.filter(p =>
    (!q || p.title.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)) &&
    (!f.category || p.category === f.category) &&
    (!f.skill || p.roles.some(r => r.skills.some(s => s.toLowerCase() === f.skill.toLowerCase()))) &&
    (!f.status || projectState(p) === f.status));
  return list.sort((a, b) => (f.sort === 'old' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)));
}

function projectCard(p) {
  const author = getUser(p.authorId), free = p.roles.filter(r => roleFree(p, r) > 0);
  const rolePreview = free.slice(0, 2);
  return `<article class="card project-card">
    <div class="project-card-top"><span class="tag">${esc(p.category)}</span>${badge(projectState(p))}</div>
    <h3><a href="#/project/${p.id}">${esc(p.title)}</a></h3>
    <p class="project-description">${esc(p.description)}</p>
    <div class="project-roles-block">
      <div class="project-roles-label">КОГО ИЩУТ</div>
      ${rolePreview.length ? `<ul class="roles-mini">${rolePreview.map(r => `<li><span>${esc(r.title)}</span><b>${seatsText(roleFree(p, r))}</b></li>`).join('')}</ul>` : '<p class="muted small">Свободных вакансий пока нет</p>'}
      ${free.length > 2 ? `<span class="more-roles">+ ещё ${free.length - 2}</span>` : ''}
    </div>
    <div class="project-card-footer"><span class="project-author">${userLink(author)}</span><span class="project-date">${fmtDate(p.createdAt)}</span><a class="card-arrow" href="#/project/${p.id}" aria-label="Открыть проект ${esc(p.title)}">↗</a></div>
  </article>`;
}

function updateCatalog() {
  const list = filteredProjects();
  $('#count').textContent = `${list.length} ${plural(list.length, ['проект', 'проекта', 'проектов'])}`;
  if (!db.projects.length) {
    $('#list').innerHTML = `<div class="empty catalog-empty"><div class="empty-mark" aria-hidden="true">✳</div><p class="empty-kicker">НАЧИНАЕМ С ЧИСТОГО ЛИСТА</p><h3>Здесь пока нет проектов</h3><p>Стань первым: опубликуй свою идею, опиши кого ищешь — и собери команду.</p><a class="btn primary" href="#/project/new">Опубликовать первый проект <span aria-hidden="true">↗</span></a></div>`;
    return;
  }
  $('#list').innerHTML = list.length ? list.map(projectCard).join('') :
    `<div class="empty catalog-empty"><div class="empty-mark" aria-hidden="true">⌕</div><h3>По этому запросу ничего не нашлось</h3><p>Попробуй изменить параметры поиска или сбросить фильтры.</p><button class="btn ghost" type="button" data-action="reset-filters">Сбросить фильтры</button></div>`;
}

function viewProject(id) {
  const p = getProject(id); if (!p) return viewNotFound();
  const me = Api.me(), st = projectState(p), author = getUser(p.authorId);
  const members = db.members.filter(m => m.projectId === p.id);
  const isAuthor = !!me && me.id === p.authorId;
  const myMember = me && members.find(m => m.userId === me.id);
  const myPending = me && db.applications.find(a => a.projectId === p.id && a.userId === me.id && a.status === 'pending');
  const myLast = me && db.applications.filter(a => a.projectId === p.id && a.userId === me.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const canApply = !!me && !isAuthor && !myMember && !myPending && p.recruiting;
  const firstFree = p.roles.find(r => roleFree(p, r) > 0);

  let side;
  if (isAuthor) {
    side = `<p>Это ваш проект.</p>
      <a class="btn primary" href="#/project/${p.id}/applications">Заявки${pendingCount(p) ? ` (${pendingCount(p)})` : ''}</a>
      <a class="btn ghost" href="#/project/${p.id}/edit">Редактировать</a>
      <button class="btn ghost" type="button" data-action="toggle-recruiting" data-id="${p.id}">${p.recruiting ? 'Закрыть набор' : 'Открыть набор'}</button>`;
  } else if (!me) {
    side = `<p>Чтобы подать заявку, войдите в аккаунт.</p><a class="btn primary" href="#/login" data-action="need-login">Войти</a>`;
  } else if (myMember) {
    const role = p.roles.find(r => r.id === myMember.roleId);
    side = `<p class="ok-note">✔ Вы в составе проекта${role ? `: ${esc(role.title)}` : ''}.</p>`;
  } else if (myPending) {
    side = `<p>Ваша заявка на рассмотрении у автора.</p><button class="btn ghost" type="button" data-action="withdraw" data-id="${myPending.id}">Отозвать заявку</button>`;
  } else if (!p.recruiting) {
    side = `<p>Набор закрыт. Новые заявки сейчас не принимаются.</p>`;
  } else if (!firstFree) {
    side = `<p>Все места заняты. Новые заявки не принимаются.</p>`;
  } else {
    side = `<p>Выберите вакансию и расскажите, чем можете помочь.</p><button class="btn primary" type="button" data-action="apply" data-project="${p.id}" data-role="${firstFree.id}">Подать заявку</button>
      ${myLast ? `<p class="muted small">Прошлая заявка: ${APP_STATUS[myLast.status].toLowerCase()}. Можно подать новую.</p>` : ''}`;
  }

  const rolesHtml = p.roles.map(r => {
    const free = roleFree(p, r), who = members.filter(m => m.roleId === r.id).map(m => getUser(m.userId));
    return `<li class="role">
      <div class="role-head"><h3>${esc(r.title)}</h3><span class="seats ${free > 0 ? '' : 'seats-zero'}">${free > 0 ? `Свободно ${free} из ${r.seats}` : 'Мест нет'}</span></div>
      ${chips(r.skills)}${r.desc ? `<p>${esc(r.desc)}</p>` : ''}
      ${who.length ? `<p class="muted small">В роли: ${who.map(userLink).join(', ')}</p>` : ''}
      ${canApply && free > 0 ? `<button class="btn ghost small" type="button" data-action="apply" data-project="${p.id}" data-role="${r.id}">Откликнуться на «${esc(r.title)}»</button>` : ''}
    </li>`;
  }).join('');

  return `<a class="back" href="#/">← К каталогу</a>
  <div class="detail">
    <div>
      <div class="card-top"><span class="tag">${esc(p.category)}</span>${badge(st)}</div>
      <h1 tabindex="-1">${esc(p.title)}</h1>
      <p class="muted">Автор: ${userLink(author)} · опубликован ${fmtDate(p.createdAt)}</p>
      <p class="prose">${esc(p.description)}</p>
      <h2>Ожидаемый результат</h2><p class="prose">${esc(p.goal)}</p>
      <h2>Вакансии</h2><ul class="roles">${rolesHtml}</ul>
    </div>
    <aside class="side">
      <section class="panel" aria-label="Действия">${side}</section>
      <section class="panel" aria-label="Состав проекта"><h2>Состав</h2>
        <ul class="people">
          <li>${avatar(author)}<span>${userLink(author)}<small>Автор</small></span></li>
          ${members.map(m => { const u = getUser(m.userId), r = p.roles.find(x => x.id === m.roleId); return `<li>${avatar(u)}<span>${userLink(u)}<small>${esc(r ? r.title : '')}</small></span></li>`; }).join('')}
        </ul>
        ${members.length ? '' : '<p class="muted small">Пока в составе только автор.</p>'}
      </section>
    </aside>
  </div>`;
}

function viewLogin() {
  return `<h1 tabindex="-1">Вход и регистрация</h1>
  <div class="two-col">
    <section class="panel"><h2>Войти</h2>
      <form data-form="login" novalidate>
        ${field('Почта', '<input type="email" name="email" autocomplete="email" required>', 'email')}
        ${field('Пароль', '<input type="password" name="password" autocomplete="current-password" required>', 'password')}
        <p class="err" data-err="_form" role="alert"></p>
        <button class="btn primary" type="submit">Войти</button>
      </form>
    </section>
    <section class="panel"><h2>Создать аккаунт</h2>
      <form data-form="register" novalidate>
        ${field('Имя', '<input type="text" name="name" autocomplete="name" required>', 'name')}
        ${field('Почта', '<input type="email" name="email" autocomplete="email" required>', 'email')}
        ${field('Пароль', '<input type="password" name="password" autocomplete="new-password" required>', 'password', 'Минимум 6 символов')}
        <button class="btn primary" type="submit">Зарегистрироваться</button>
      </form>
    </section>
  </div>`;
}

function viewProfile() {
  const me = Api.me();
  return `<h1 tabindex="-1">Мой профиль</h1>
  <p class="muted">Почта для входа: <b>${esc(me.email)}</b> · <a href="#/user/${me.id}">как видят вашу страницу другие</a></p>
  <section class="panel narrow">
    <form data-form="profile" novalidate>
      ${field('Имя для отображения', `<input type="text" name="name" value="${esc(me.name)}" maxlength="60" required>`, 'name')}
      ${field('О себе', `<textarea name="bio" rows="3" maxlength="300">${esc(me.bio)}</textarea>`, 'bio', 'Коротко: чем занимаетесь и что хотите попробовать')}
      ${field('Навыки', `<input type="text" name="skills" value="${esc(me.skills.join(', '))}">`, 'skills', 'Через запятую: HTML, Figma, Python')}
      ${field('Интересы', `<input type="text" name="interests" value="${esc(me.interests.join(', '))}">`, 'interests', 'Через запятую')}
      <button class="btn primary" type="submit">Сохранить профиль</button>
    </form>
  </section>`;
}

function viewUser(id) {
  const u = getUser(id); if (!u) return viewNotFound();
  const authored = db.projects.filter(p => p.authorId === u.id);
  const joined = db.members.filter(m => m.userId === u.id).map(m => ({ p: getProject(m.projectId), r: getProject(m.projectId).roles.find(r => r.id === m.roleId) }));
  return `<a class="back" href="#/">← К каталогу</a>
  <section class="panel narrow">
    <div class="profile-head">${avatar(u)}<h1 tabindex="-1">${esc(u.name)}</h1>${Api.me() && Api.me().id === u.id ? '<a class="btn ghost small" href="#/profile">Редактировать</a>' : ''}</div>
    <p class="prose">${u.bio ? esc(u.bio) : '<span class="muted">Пользователь пока ничего не рассказал о себе.</span>'}</p>
    ${u.skills.length ? `<h2>Навыки</h2>${chips(u.skills)}` : ''}
    ${u.interests.length ? `<h2>Интересы</h2>${chips(u.interests)}` : ''}
    <h2>Проекты автора</h2>
    ${authored.length ? `<ul class="plain">${authored.map(p => `<li><a href="#/project/${p.id}">${esc(p.title)}</a> ${badge(projectState(p))}</li>`).join('')}</ul>` : '<p class="muted">Своих проектов пока нет.</p>'}
    <h2>Участвует в проектах</h2>
    ${joined.length ? `<ul class="plain">${joined.map(x => `<li><a href="#/project/${x.p.id}">${esc(x.p.title)}</a> <span class="muted">— ${esc(x.r ? x.r.title : '')}</span></li>`).join('')}</ul>` : '<p class="muted">Пока не состоит в чужих проектах.</p>'}
  </section>`;
}

function viewMyProjects() {
  const me = Api.me();
  const mine = db.projects.filter(p => p.authorId === me.id);
  const joined = db.members.filter(m => m.userId === me.id).map(m => getProject(m.projectId));
  return `<div class="page-head"><h1 tabindex="-1">Мои проекты</h1><a class="btn primary" href="#/project/new">+ Новый проект</a></div>
  ${mine.length ? `<div class="stack">${mine.map(p => {
    const members = db.members.filter(m => m.projectId === p.id).length;
    return `<article class="card row">
      <div>
        <div class="card-top">${badge(projectState(p))}<span class="tag">${esc(p.category)}</span></div>
        <h3><a href="#/project/${p.id}">${esc(p.title)}</a></h3>
        <p class="muted small">Заявок на рассмотрении: <b>${pendingCount(p)}</b> · Участников: <b>${members}</b> · Свободных мест: <b>${projectFree(p)}</b></p>
      </div>
      <div class="actions">
        <a class="btn primary small" href="#/project/${p.id}/applications">Заявки</a>
        <a class="btn ghost small" href="#/project/${p.id}/edit">Редактировать</a>
        <button class="btn ghost small" type="button" data-action="toggle-recruiting" data-id="${p.id}">${p.recruiting ? 'Закрыть набор' : 'Открыть набор'}</button>
      </div></article>`;
  }).join('')}</div>` : `<div class="empty"><h2>У вас пока нет проектов</h2><p>Опишите идею и вакансии — и вас смогут найти участники.</p><a class="btn primary" href="#/project/new">Создать проект</a></div>`}
  <h2>Проекты, где я участник</h2>
  ${joined.length ? `<ul class="plain">${joined.map(p => `<li><a href="#/project/${p.id}">${esc(p.title)}</a></li>`).join('')}</ul>` : '<p class="muted">Вы пока не состоите в чужих проектах.</p>'}`;
}

function viewMyApplications() {
  const me = Api.me();
  const mine = db.applications.filter(a => a.userId === me.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return `<h1 tabindex="-1">Мои заявки</h1>
  ${mine.length ? `<div class="stack">${mine.map(a => {
    const p = getProject(a.projectId), r = p.roles.find(x => x.id === a.roleId);
    return `<article class="card row">
      <div>
        <div class="card-top">${appBadge(a.status)}</div>
        <h3><a href="#/project/${p.id}">${esc(p.title)}</a></h3>
        <p class="muted small">Вакансия: ${esc(r ? r.title : '—')} · Отправлена ${fmtDate(a.createdAt)}</p>
        <p class="clamp">${esc(a.message)}</p>
      </div>
      <div class="actions">${a.status === 'pending' ? `<button class="btn ghost small" type="button" data-action="withdraw" data-id="${a.id}">Отозвать</button>` : ''}</div>
    </article>`;
  }).join('')}</div>` : `<div class="empty"><h2>Заявок пока нет</h2><p>Найдите проект в каталоге и откликнитесь на подходящую вакансию.</p><a class="btn primary" href="#/">Перейти в каталог</a></div>`}`;
}

function appsListHtml(projectId) {
  const p = getProject(projectId), all = Api.applicationsOf(projectId) || [];
  const list = all.filter(a => !state.appFilter || a.status === state.appFilter);
  if (!list.length) return `<div class="empty"><h2>Заявок нет</h2><p>${all.length ? 'С таким статусом заявок нет. Выберите другой фильтр.' : 'Пока никто не откликнулся на этот проект.'}</p></div>`;
  return `<div class="stack">${list.map(a => {
    const u = getUser(a.userId), r = p.roles.find(x => x.id === a.roleId);
    const canAccept = p.recruiting && r && roleFree(p, r) > 0;
    return `<article class="card">
      <div class="card-top">${appBadge(a.status)}<span class="muted small">${fmtDate(a.createdAt)}</span></div>
      <div class="profile-head">${avatar(u)}<div><h3>${userLink(u)}</h3><p class="muted small">Вакансия: ${esc(r ? r.title : '—')}</p></div></div>
      ${chips(u.skills)}
      <blockquote>${esc(a.message)}</blockquote>
      ${a.status === 'pending' ? `<div class="actions">
        <button class="btn primary small" type="button" data-action="accept" data-id="${a.id}"${canAccept ? '' : ' disabled'}>Принять</button>
        <button class="btn ghost small" type="button" data-action="reject" data-id="${a.id}">Отклонить</button>
        ${canAccept ? '' : `<span class="muted small">${p.recruiting ? 'В этой вакансии нет свободных мест.' : 'Набор закрыт — откройте его, чтобы принять заявку.'}</span>`}
      </div>` : ''}
    </article>`;
  }).join('')}</div>`;
}

function viewApplications(id) {
  const p = getProject(id); if (!p) return viewNotFound();
  if (!Api.applicationsOf(id)) return viewForbidden();
  return `<a class="back" href="#/my-projects">← Мои проекты</a>
  <div class="page-head"><div><h1 tabindex="-1">Заявки: ${esc(p.title)}</h1>
    <p class="muted">${badge(projectState(p))} Свободных мест: <b>${projectFree(p)}</b></p></div>
    <label class="field"><span class="lbl">Статус заявки</span>
      <select id="app-filter" data-project="${p.id}"><option value="">Все</option>${Object.keys(APP_STATUS).map(k => `<option value="${k}"${state.appFilter === k ? ' selected' : ''}>${APP_STATUS[k]}</option>`).join('')}</select></label>
  </div>
  <div id="apps-list">${appsListHtml(id)}</div>`;
}

const roleRow = (r = {}) => `<fieldset class="role-row" data-role-id="${esc(r.id || '')}">
  <legend class="role-legend">Вакансия</legend>
  ${field('Название роли', `<input type="text" data-f="title" value="${esc(r.title || '')}" maxlength="50">`, 'r-title')}
  ${field('Нужные навыки', `<input type="text" data-f="skills" value="${esc((r.skills || []).join(', '))}">`, 'r-skills', 'Через запятую: HTML, CSS')}
  ${field('Задачи', `<textarea data-f="desc" rows="2" maxlength="300">${esc(r.desc || '')}</textarea>`, 'r-desc')}
  ${field('Количество мест', `<input type="text" inputmode="numeric" data-f="seats" value="${esc(r.seats ?? 1)}">`, 'r-seats')}
  <button class="btn ghost small" type="button" data-action="remove-role">Удалить вакансию</button>
</fieldset>`;

function viewProjectForm(id) {
  const p = id ? getProject(id) : null;
  if (id && !p) return viewNotFound();
  if (p && p.authorId !== Api.me().id) return viewForbidden();
  const v = p || { title: '', description: '', goal: '', category: '', roles: [{}] };
  return `<a class="back" href="${p ? '#/project/' + p.id : '#/my-projects'}">← Назад</a>
  <h1 tabindex="-1">${p ? 'Редактирование проекта' : 'Новый проект'}</h1>
  <section class="panel narrow">
    <form data-form="project" data-id="${p ? p.id : ''}" novalidate>
      ${field('Название', `<input type="text" name="title" value="${esc(v.title)}" maxlength="80">`, 'title')}
      ${field('Категория', `<select name="category"><option value="">Выберите…</option>${CATEGORIES.map(c => `<option${v.category === c ? ' selected' : ''}>${c}</option>`).join('')}</select>`, 'category')}
      ${field('Описание', `<textarea name="description" rows="4" maxlength="1000">${esc(v.description)}</textarea>`, 'description')}
      ${field('Цель или ожидаемый результат', `<textarea name="goal" rows="2" maxlength="300">${esc(v.goal)}</textarea>`, 'goal')}
      <h2>Вакансии</h2>
      <p class="hint">Нужна хотя бы одна вакансия. Число мест нельзя уменьшить ниже числа принятых участников.</p>
      <div id="roles-box">${v.roles.map(roleRow).join('')}</div>
      <p class="err" data-err="roles" role="alert"></p>
      <button class="btn ghost" type="button" data-action="add-role">+ Добавить вакансию</button>
      <p class="err" data-err="_form" role="alert"></p>
      <div class="actions end"><a class="btn ghost" href="${p ? '#/project/' + p.id : '#/my-projects'}">Отмена</a><button class="btn primary" type="submit">${p ? 'Сохранить' : 'Опубликовать проект'}</button></div>
    </form>
  </section>`;
}

const viewNotFound = () => `<div class="empty"><h1 tabindex="-1">Страница не найдена</h1><p>Такой записи нет или она была удалена.</p><a class="btn primary" href="#/">В каталог</a></div>`;
const viewForbidden = () => `<div class="empty"><h1 tabindex="-1">Нет доступа</h1><p>Эта страница доступна только автору проекта.</p><a class="btn primary" href="#/">В каталог</a></div>`;

/* ---------- маршрутизация ---------- */
function route() {
  const parts = (location.hash.replace(/^#/, '') || '/').split('?')[0].split('/').filter(Boolean);
  const me = Api.me();
  const [a, b, c] = parts;
  let key = 'catalog', html;
  const protectedRoute = a === 'profile' || a === 'my-projects' || a === 'my-applications' || (a === 'project' && (b === 'new' || c === 'edit' || c === 'applications'));
  if (protectedRoute && !me) { state.next = location.hash; go('#/login'); return; }

  if (!a) html = viewCatalog();
  else if (a === 'login') { key = 'login'; html = me ? (go('#/'), '') : viewLogin(); if (me) return; }
  else if (a === 'profile') { key = 'profile'; html = viewProfile(); }
  else if (a === 'user' && b) { key = 'user'; html = viewUser(b); }
  else if (a === 'my-projects') { key = 'my-projects'; html = viewMyProjects(); }
  else if (a === 'my-applications') { key = 'my-applications'; html = viewMyApplications(); }
  else if (a === 'project' && b === 'new') { key = 'new'; html = viewProjectForm(null); }
  else if (a === 'project' && b && c === 'edit') { key = 'edit'; html = viewProjectForm(b); }
  else if (a === 'project' && b && c === 'applications') { key = 'apps'; html = viewApplications(b); }
  else if (a === 'project' && b && !c) { key = 'project'; html = viewProject(b); }
  else html = viewNotFound();

  renderNav(key);
  $('#app').innerHTML = html;
  if (key === 'catalog') updateCatalog();
  $('#nav-links').classList.remove('open');
  $('#menu-btn').setAttribute('aria-expanded', 'false');
  window.scrollTo(0, 0);
  const h = $('#app h1'); if (h) h.focus({ preventScroll: true });
}

/* ---------- формы ---------- */
const forms = {
  async login(f) {
    const r = await Api.login(f.elements.email.value, f.elements.password.value);
    if (!r.ok) return showErrors(f, { _form: r.error });
    toast(`Здравствуйте, ${r.user.name}!`);
    const next = state.next || '#/'; state.next = null; go(next);
  },
  async register(f) {
    const r = await Api.register({ name: f.elements.name.value, email: f.elements.email.value, password: f.elements.password.value });
    if (!r.ok) return showErrors(f, r.errors);
    toast('Аккаунт создан и сохранён в базе. Заполните профиль — так вас легче найти.');
    state.next = null; go('#/profile');
  },
  async profile(f) {
    const r = await Api.saveProfile({ name: f.elements.name.value, bio: f.elements.bio.value, skills: f.elements.skills.value, interests: f.elements.interests.value });
    if (!r.ok) return showErrors(f, r.errors || { name: r.error });
    toast('Профиль сохранён'); go('#/user/' + r.id);
  },
  async project(f) {
    const get = n => f.querySelector(`[name="${n}"]`).value;
    const roles = [...f.querySelectorAll('.role-row')].map(row => ({
      id: row.dataset.roleId || '',
      title: row.querySelector('[data-f="title"]').value,
      skills: row.querySelector('[data-f="skills"]').value,
      desc: row.querySelector('[data-f="desc"]').value,
      seats: row.querySelector('[data-f="seats"]').value
    }));
    const r = await Api.saveProject(f.dataset.id || null, { title: get('title'), category: get('category'), description: get('description'), goal: get('goal'), roles });
    if (!r.ok) return showErrors(f, r.errors || { _form: r.error });
    toast(f.dataset.id ? 'Изменения сохранены' : 'Проект опубликован');
    go('#/project/' + r.id);
  },
  async apply(f) {
    const r = await Api.apply(f.dataset.project, f.elements.role.value, f.elements.message.value);
    if (!r.ok) return showErrors(f, r.errors || { _form: r.error });
    closeDialog(); toast('Заявка отправлена. Статус можно смотреть в разделе «Мои заявки».'); route();
  }
};

function openApply(projectId, roleId) {
  const p = getProject(projectId);
  const free = p.roles.filter(r => roleFree(p, r) > 0);
  openDialog(`<h2 id="dlg-title">Заявка в проект «${esc(p.title)}»</h2>
    <form data-form="apply" data-project="${p.id}" novalidate>
      ${field('Вакансия', `<select name="role">${free.map(r => `<option value="${r.id}"${r.id === roleId ? ' selected' : ''}>${esc(r.title)} (свободно ${roleFree(p, r)})</option>`).join('')}</select>`, 'role')}
      ${field('Сопроводительное сообщение', '<textarea name="message" rows="4" maxlength="500" placeholder="Чем можете помочь проекту?"></textarea>', 'message', 'Сообщение увидят только автор проекта и вы')}
      <p class="err" data-err="_form" role="alert"></p>
      <div class="actions end"><button class="btn ghost" type="button" data-action="close-dialog">Отмена</button><button class="btn primary" type="submit">Отправить заявку</button></div>
    </form>`);
  const ta = $('#dlg textarea'); if (ta) ta.focus();
}

function confirmDialog(title, text, action, id) {
  openDialog(`<h2 id="dlg-title">${esc(title)}</h2><p>${esc(text)}</p>
    <div class="actions end"><button class="btn ghost" type="button" data-action="close-dialog">Отмена</button><button class="btn primary" type="button" data-action="${action}" data-id="${esc(id || '')}">Подтвердить</button></div>`);
}

/* ---------- события ---------- */
function result(r, okMsg) {
  if (r.ok) { if (okMsg) toast(okMsg); route(); }
  else toast(r.error || 'Не удалось выполнить действие', 'error');
}

const actions = {
  skip() { $('#app').focus(); },
  async logout() { await Api.logout(); toast('Вы вышли из аккаунта'); go('#/'); },
  'need-login'() { state.next = location.hash; },
  'scroll-catalog'() { const t = $('#catalog-title'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  'reset-filters'() { state.filters = { q: '', category: '', skill: '', status: '', sort: 'new' }; route(); },
  'close-dialog'() { closeDialog(); },
  apply(el) { openApply(el.dataset.project, el.dataset.role); },
  withdraw(el) { confirmDialog('Отозвать заявку?', 'Заявка получит статус «Отозвана». После этого вы сможете подать новую, если набор открыт.', 'confirm-withdraw', el.dataset.id); },
  async 'confirm-withdraw'(el) { closeDialog(); result(await Api.withdraw(el.dataset.id), 'Заявка отозвана'); },
  async accept(el) { result(await Api.accept(el.dataset.id), 'Заявка принята: участник добавлен в состав'); },
  async reject(el) { result(await Api.reject(el.dataset.id), 'Заявка отклонена'); },
  async 'toggle-recruiting'(el) {
    const p = getProject(el.dataset.id), closing = p && p.recruiting;
    result(await Api.toggleRecruiting(el.dataset.id), closing ? 'Набор закрыт. Участники и заявки сохранены.' : 'Набор открыт');
  },
  'add-role'() { $('#roles-box').insertAdjacentHTML('beforeend', roleRow({})); const rows = document.querySelectorAll('.role-row'); renumber(); rows[rows.length - 1].querySelector('input').focus(); },
  'remove-role'(el) { el.closest('.role-row').remove(); renumber(); },
};

function renumber() { document.querySelectorAll('.role-row .role-legend').forEach((l, i) => { l.textContent = `Вакансия ${i + 1}`; }); }

async function bootstrap() {
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]'); if (!el) return;
    const fn = actions[el.dataset.action]; if (!fn) return;
    if (el.dataset.action === 'skip' || el.dataset.action === 'scroll-catalog') e.preventDefault();
    if (el.disabled) return;
    fn(el);
  });

  document.addEventListener('submit', async e => {
    const f = e.target.closest('form[data-form]'); if (!f) return;
    e.preventDefault();
    const btn = f.querySelector('[type="submit"]');
    if (btn && btn.disabled) return;          // защита от двойной отправки
    if (btn) btn.disabled = true;
    try { await forms[f.dataset.form](f); } finally { if (btn) btn.disabled = false; }
  });

  document.addEventListener('input', e => {
    if (!e.target.closest('#filters')) return;
    state.filters[e.target.name] = e.target.value; updateCatalog();
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'app-filter') { state.appFilter = e.target.value; $('#apps-list').innerHTML = appsListHtml(e.target.dataset.project); }
  });

  $('#dlg').addEventListener('click', e => { if (e.target === $('#dlg')) closeDialog(); });
  $('#menu-btn').addEventListener('click', () => {
    const nav = $('#nav-links'), open = nav.classList.toggle('open');
    $('#menu-btn').setAttribute('aria-expanded', String(open));
  });
  window.addEventListener('hashchange', () => { state.appFilter = ''; route(); });

  $('#app').innerHTML = '<p class="muted loading">Загрузка…</p>';
  const r = await refresh();
  if (!r.ok) {
    $('#app').innerHTML = `<div class="empty"><h1 tabindex="-1">Сервер недоступен</h1>
      <p>Сайт хранит данные в базе на сервере. Откройте папку проекта в терминале и выполните <code>node server.js</code>,
      затем зайдите на <b>http://localhost:3000</b> (не открывайте index.html двойным щелчком).</p>
      <button class="btn primary" type="button" onclick="location.reload()">Повторить</button></div>`;
    return;
  }
  route();
}

if (typeof document !== 'undefined' && document.getElementById('app')) bootstrap();
