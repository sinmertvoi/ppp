/* «Сборка» — логика прототипа.
   Данные хранятся в localStorage как «база»: users, projects, roles, applications, members.
   Все изменения идут через tx(): работаем с копией базы и сохраняем её одним действием,
   поэтому связанные изменения (например, принятие заявки) выполняются согласованно. */
(function () {
  'use strict';

  var KEY = 'sborka_db_v1';
  var SESSION = 'sborka_session_v1';
  var STATUS = { pending: 'Ожидает', accepted: 'Принята', rejected: 'Отклонена', withdrawn: 'Отозвана' };
  var CATS = ['IT и разработка', 'Дизайн', 'Наука', 'Медиа', 'Инженерия', 'Социальные проекты', 'Другое'];

  var app = document.getElementById('app');
  var nav = document.getElementById('nav-links');
  var dlg = document.getElementById('dlg');
  var toastEl = document.getElementById('toast');
  var menuBtn = document.getElementById('menu-btn');

  var homeFilters = { q: '', cat: '', free: false };
  var appFilter = 'all';
  var draft = null; // черновик формы проекта

  /* ================= утилиты ================= */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid(p) { return p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function now() { return new Date().toISOString(); }
  function fmtDate(iso) {
    try { return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }); }
    catch (e) { return ''; }
  }
  function initials(name) {
    var p = String(name || '?').trim().split(/\s+/);
    return ((p[0] || '?')[0] + (p[1] ? p[1][0] : '')).toUpperCase();
  }
  function fail(msg) { var e = new Error(msg); e.userMessage = msg; throw e; }

  var toastTimer;
  function toast(msg, type) {
    toastEl.textContent = msg;
    toastEl.className = 'toast show ' + (type === 'error' ? 'error' : 'ok');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.className = 'toast'; }, 4000);
  }

  /* ================= «база данных» ================= */
  function seed() {
    var t = '2026-10-';
    var users = [
      { id: 'u1', name: 'Анна Лебедева', email: 'anna@example.com', about: 'Студентка 4 курса, веду проекты по цифровизации кампуса.', skills: ['менеджмент', 'UX'] },
      { id: 'u2', name: 'Игорь Смирнов', email: 'igor@example.com', about: 'Пишу на JavaScript и React, ищу командный проект.', skills: ['JavaScript', 'React', 'Git'] },
      { id: 'u3', name: 'Мария Ким', email: 'maria@example.com', about: 'Дизайнер интерфейсов, делаю прототипы в Figma.', skills: ['Figma', 'иллюстрация'] },
      { id: 'u4', name: 'Павел Орлов', email: 'pavel@example.com', about: 'Робототехника, Arduino, 3D-печать.', skills: ['C++', 'Arduino', '3D-печать'] }
    ];
    var projects = [
      { id: 'p1', authorId: 'u1', title: 'Приложение с расписанием кампуса', category: 'IT и разработка', status: 'open', createdAt: t + '01T09:00:00.000Z',
        description: 'Делаем мобильное веб-приложение: расписание пар, аудитории, уведомления об изменениях.\nНужны разработчик интерфейса и дизайнер. Работаем в удалённом формате, созвон раз в неделю.' },
      { id: 'p2', authorId: 'u4', title: 'Робот-сортировщик мусора', category: 'Инженерия', status: 'open', createdAt: t + '05T12:00:00.000Z',
        description: 'Собираем прототип робота, который распознаёт тип отходов и раскладывает их по контейнерам.\nНужны программист микроконтроллеров и механики.' },
      { id: 'p3', authorId: 'u1', title: 'Студенческий подкаст', category: 'Медиа', status: 'closed', createdAt: t + '02T15:00:00.000Z',
        description: 'Еженедельный подкаст об учёбе и карьере. Набор завершён, идёт запись первых выпусков.' }
    ];
    var roles = [
      { id: 'r1', projectId: 'p1', title: 'Frontend-разработчик', description: 'HTML, CSS, JavaScript. Опыт с React будет плюсом.', seats: 2 },
      { id: 'r2', projectId: 'p1', title: 'UI/UX-дизайнер', description: 'Макеты в Figma, дизайн-система.', seats: 1 },
      { id: 'r3', projectId: 'p2', title: 'Программист микроконтроллеров', description: 'Arduino/ESP32, C++.', seats: 1 },
      { id: 'r4', projectId: 'p2', title: 'Механик', description: 'Сборка корпуса, 3D-печать деталей.', seats: 2 },
      { id: 'r5', projectId: 'p3', title: 'Звукорежиссёр', description: 'Монтаж и сведение выпусков.', seats: 1 }
    ];
    var applications = [
      { id: 'a1', projectId: 'p1', roleId: 'r1', userId: 'u2', message: 'Здравствуйте! Занимаюсь фронтендом второй год, делал учебное SPA на React. Готов уделять проекту 8–10 часов в неделю.', status: 'pending', createdAt: t + '10T10:00:00.000Z', decidedAt: null },
      { id: 'a2', projectId: 'p1', roleId: 'r2', userId: 'u3', message: 'Привет! Нарисую макеты и соберу дизайн-систему. Портфолио пришлю по запросу.', status: 'accepted', createdAt: t + '08T11:00:00.000Z', decidedAt: t + '09T08:00:00.000Z' },
      { id: 'a3', projectId: 'p2', roleId: 'r3', userId: 'u2', message: 'Хочу попробовать себя в embedded-разработке, есть Arduino дома.', status: 'rejected', createdAt: t + '12T10:00:00.000Z', decidedAt: t + '13T10:00:00.000Z' },
      { id: 'a4', projectId: 'p3', roleId: 'r5', userId: 'u4', message: 'Умею монтировать звук в Audacity, готов помогать.', status: 'accepted', createdAt: t + '03T10:00:00.000Z', decidedAt: t + '04T10:00:00.000Z' }
    ];
    var members = [
      { id: 'm1', projectId: 'p1', roleId: 'r2', userId: 'u3', applicationId: 'a2', joinedAt: t + '09T08:00:00.000Z' },
      { id: 'm2', projectId: 'p3', roleId: 'r5', userId: 'u4', applicationId: 'a4', joinedAt: t + '04T10:00:00.000Z' }
    ];
    return { users: users, projects: projects, roles: roles, applications: applications, members: members };
  }

  function validShape(db) {
    return db && ['users', 'projects', 'roles', 'applications', 'members'].every(function (k) { return Array.isArray(db[k]); });
  }
  function load() {
    var db = null;
    try { db = JSON.parse(localStorage.getItem(KEY)); } catch (e) { db = null; }
    if (!validShape(db)) { db = seed(); try { save(db); } catch (e2) { /* хранилище недоступно */ } }
    return db;
  }
  function save(db) {
    try { localStorage.setItem(KEY, JSON.stringify(db)); }
    catch (e) { fail('Не удалось сохранить данные в браузере. Проверьте, что хранилище не отключено.'); }
  }
  /* Транзакция: изменения применяются к копии и записываются целиком. При ошибке база не меняется. */
  function tx(fn) {
    var db = clone(load());
    var res = fn(db);
    save(db);
    return res;
  }
  function run(fn) {
    try { return { ok: true, value: fn() }; }
    catch (e) {
      if (e && e.userMessage) { toast(e.userMessage, 'error'); }
      else { console.error(e); toast('Что-то пошло не так. Попробуйте ещё раз.', 'error'); }
      return { ok: false };
    }
  }

  /* ----- выборки ----- */
  function byId(arr, id) { for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i]; return null; }
  function rolesOf(db, pid) { return db.roles.filter(function (r) { return r.projectId === pid; }); }
  function membersOf(db, pid) { return db.members.filter(function (m) { return m.projectId === pid; }); }
  function takenSeats(db, rid) { return db.members.filter(function (m) { return m.roleId === rid; }).length; }
  function freeSeats(db, role) { return Math.max(0, role.seats - takenSeats(db, role.id)); }
  function appsOfProject(db, pid) { return db.applications.filter(function (a) { return a.projectId === pid; }); }
  function pendingCount(db, pid) { return appsOfProject(db, pid).filter(function (a) { return a.status === 'pending'; }).length; }
  function projectState(db, p) {
    var rs = rolesOf(db, p.id);
    var free = rs.reduce(function (s, r) { return s + freeSeats(db, r); }, 0);
    var total = rs.reduce(function (s, r) { return s + r.seats; }, 0);
    var key = p.status === 'closed' ? 'closed' : (free === 0 ? 'full' : 'open');
    var label = { open: 'Набор открыт', full: 'Мест нет', closed: 'Набор закрыт' }[key];
    return { key: key, label: label, free: free, total: total, accepting: key === 'open' };
  }
  function activeAppOfUser(db, pid, userId) {
    return db.applications.filter(function (a) {
      return a.projectId === pid && a.userId === userId && (a.status === 'pending' || a.status === 'accepted');
    })[0] || null;
  }

  /* ----- сессия ----- */
  function currentUser() {
    var id = null;
    try { id = localStorage.getItem(SESSION); } catch (e) { id = null; }
    return id ? byId(load().users, id) : null;
  }
  function setSession(id) {
    try { if (id) localStorage.setItem(SESSION, id); else localStorage.removeItem(SESSION); } catch (e) { /* ignore */ }
  }

  /* ================= операции (Н06–Н10) ================= */

  /* Н06. Подача заявки */
  function doApply(projectId, roleId, message) {
    var me = currentUser();
    if (!me) fail('Войдите, чтобы подать заявку.');
    return tx(function (db) {
      var p = byId(db.projects, projectId);
      var r = byId(db.roles, roleId);
      if (!p || !r || r.projectId !== p.id) fail('Вакансия не найдена.');
      if (p.authorId === me.id) fail('Автор не может подавать заявку в собственный проект.');
      if (p.status === 'closed') fail('Набор в проект закрыт, новые заявки не принимаются.');
      if (freeSeats(db, r) === 0) fail('На эту вакансию не осталось свободных мест.');
      if (membersOf(db, p.id).some(function (m) { return m.userId === me.id; })) fail('Вы уже участвуете в этом проекте.');
      if (activeAppOfUser(db, p.id, me.id)) fail('У вас уже есть активная заявка в этот проект. Отзовите её, чтобы подать другую.');
      var text = String(message || '').trim();
      if (text.length < 10) fail('Сопроводительное сообщение слишком короткое.');
      var a = { id: uid('a'), projectId: p.id, roleId: r.id, userId: me.id, message: text.slice(0, 1000), status: 'pending', createdAt: now(), decidedAt: null };
      db.applications.push(a);
      return a.id;
    });
  }

  /* Н07. Принятие / отклонение. Принятие: участник + занятое место + статус — одной транзакцией. */
  function doDecide(appId, decision) {
    var me = currentUser();
    if (!me) fail('Войдите в аккаунт.');
    return tx(function (db) {
      var a = byId(db.applications, appId);
      if (!a) fail('Заявка не найдена.');
      var p = byId(db.projects, a.projectId);
      if (!p || p.authorId !== me.id) fail('Обрабатывать заявки может только автор проекта.');
      if (a.status !== 'pending') fail('Заявка уже обработана: ' + STATUS[a.status].toLowerCase() + '.');
      if (decision === 'accepted') {
        var r = byId(db.roles, a.roleId);
        if (!r) fail('Вакансия заявки не найдена.');
        if (freeSeats(db, r) === 0) fail('На вакансию «' + r.title + '» нет свободных мест. Увеличьте число мест или отклоните заявку.');
        if (membersOf(db, p.id).some(function (m) { return m.userId === a.userId; })) fail('Этот человек уже в составе проекта.');
        db.members.push({ id: uid('m'), projectId: p.id, roleId: r.id, userId: a.userId, applicationId: a.id, joinedAt: now() });
        a.status = 'accepted';
      } else if (decision === 'rejected') {
        a.status = 'rejected';
      } else { fail('Неизвестное решение.'); }
      a.decidedAt = now();
    });
  }

  function doWithdraw(appId) {
    var me = currentUser();
    if (!me) fail('Войдите в аккаунт.');
    return tx(function (db) {
      var a = byId(db.applications, appId);
      if (!a || a.userId !== me.id) fail('Заявка не найдена.');
      if (a.status !== 'pending') fail('Отозвать можно только ожидающую заявку.');
      a.status = 'withdrawn';
      a.decidedAt = now();
    });
  }

  /* Н10. Закрытие / открытие набора. Данные не удаляются. */
  function doSetRecruiting(projectId, open) {
    var me = currentUser();
    return tx(function (db) {
      var p = byId(db.projects, projectId);
      if (!p || !me || p.authorId !== me.id) fail('Менять набор может только автор проекта.');
      p.status = open ? 'open' : 'closed';
      return p.status;
    });
  }

  /* Н09. Проверка и сохранение проекта */
  function validateDraft(db, d) {
    var errs = [];
    if (!d.title.trim()) errs.push({ key: 'title', msg: 'Введите название проекта.' });
    else if (d.title.trim().length > 100) errs.push({ key: 'title', msg: 'Название не длиннее 100 символов.' });
    if (d.description.trim().length < 20) errs.push({ key: 'description', msg: 'Опишите проект подробнее (не менее 20 символов).' });
    if (!d.roles.length) errs.push({ key: 'roles', msg: 'Добавьте хотя бы одну вакансию.' });
    d.roles.forEach(function (r, i) {
      if (!String(r.title).trim()) errs.push({ key: 'role-title-' + i, msg: 'Введите название вакансии.' });
      var n = Number(r.seats);
      if (String(r.seats).trim() === '' || !isFinite(n) || Math.floor(n) !== n || n < 1) {
        errs.push({ key: 'role-seats-' + i, msg: 'Число мест — целое число от 1.' });
      } else if (n > 50) {
        errs.push({ key: 'role-seats-' + i, msg: 'Не больше 50 мест.' });
      } else if (r.id) {
        var taken = takenSeats(db, r.id);
        if (n < taken) errs.push({ key: 'role-seats-' + i, msg: 'Нельзя меньше числа принятых участников: уже принято ' + taken + '.' });
      }
    });
    return errs;
  }

  function doSaveProject(d) {
    var me = currentUser();
    if (!me) fail('Войдите в аккаунт.');
    return tx(function (db) {
      var errs = validateDraft(db, d);
      if (errs.length) { var e = new Error('validation'); e.userMessage = errs[0].msg; e.errs = errs; throw e; }
      var p;
      if (d.id) {
        p = byId(db.projects, d.id);
        if (!p || p.authorId !== me.id) fail('Редактировать проект может только автор.');
        // удаление вакансий разрешено только без заявок и участников
        var keep = d.roles.filter(function (r) { return r.id; }).map(function (r) { return r.id; });
        rolesOf(db, p.id).forEach(function (r) {
          if (keep.indexOf(r.id) === -1) {
            var hasApps = db.applications.some(function (a) { return a.roleId === r.id; });
            var hasMembers = db.members.some(function (m) { return m.roleId === r.id; });
            if (hasApps || hasMembers) fail('Вакансию «' + r.title + '» нельзя удалить: с ней связаны заявки или участники.');
          }
        });
        db.roles = db.roles.filter(function (r) { return r.projectId !== p.id || keep.indexOf(r.id) !== -1; });
      } else {
        p = { id: uid('p'), authorId: me.id, status: 'open', createdAt: now() };
        db.projects.push(p);
      }
      p.title = d.title.trim();
      p.category = d.category;
      p.description = d.description.trim();
      d.roles.forEach(function (r) {
        var existing = r.id ? byId(db.roles, r.id) : null;
        if (existing) {
          existing.title = r.title.trim(); existing.description = r.description.trim(); existing.seats = Number(r.seats);
        } else {
          db.roles.push({ id: uid('r'), projectId: p.id, title: r.title.trim(), description: r.description.trim(), seats: Number(r.seats) });
        }
      });
      return p.id;
    });
  }

  /* ================= разметка ================= */
  function badge(cls, text) { return '<span class="badge badge-' + cls + '">' + esc(text) + '</span>'; }
  function stateBadge(st) { return badge(st.key, st.label); }
  function appBadge(status) { return badge(status, STATUS[status]); }

  function field(o) {
    var id = 'f-' + o.name, eid = 'e-' + o.name, hid = 'h-' + o.name;
    var desc = (o.hint ? hid + ' ' : '') + eid;
    var ctl;
    var common = ' id="' + id + '" name="' + esc(o.name) + '"' + (o.required ? ' required' : '') +
      ' aria-describedby="' + desc + '"' + (o.attrs ? ' ' + o.attrs : '');
    if (o.type === 'textarea') ctl = '<textarea' + common + (o.rows ? ' rows="' + o.rows + '"' : '') + '>' + esc(o.value) + '</textarea>';
    else if (o.type === 'select') {
      ctl = '<select' + common + '>' + o.options.map(function (op) {
        var v = typeof op === 'string' ? op : op.value, l = typeof op === 'string' ? op : op.label;
        return '<option value="' + esc(v) + '"' + (String(o.value) === String(v) ? ' selected' : '') + '>' + esc(l) + '</option>';
      }).join('') + '</select>';
    } else ctl = '<input type="' + (o.type || 'text') + '"' + common + ' value="' + esc(o.value) + '">';
    return '<div class="field"><label class="lbl" for="' + id + '">' + esc(o.label) + (o.required ? ' *' : '') + '</label>' +
      (o.hint ? '<span class="hint" id="' + hid + '">' + esc(o.hint) + '</span>' : '') + ctl +
      '<p class="err" id="' + eid + '" data-err="' + esc(o.name) + '"></p></div>';
  }

  function showErrors(form, errs) {
    form.querySelectorAll('[data-err]').forEach(function (p) { p.textContent = ''; });
    form.querySelectorAll('[aria-invalid]').forEach(function (i) { i.removeAttribute('aria-invalid'); });
    var first = null;
    errs.forEach(function (e) {
      var p = form.querySelector('[data-err="' + e.key + '"]');
      var inp = form.elements[e.key];
      if (p) p.textContent = e.msg;
      if (inp && inp.setAttribute) { inp.setAttribute('aria-invalid', 'true'); if (!first) first = inp; }
    });
    if (first) first.focus();
  }

  function emptyBlock(title, text, linkHref, linkText) {
    return '<div class="empty"><h3>' + esc(title) + '</h3><p>' + esc(text) + '</p>' +
      (linkHref ? '<a class="btn primary" href="' + linkHref + '">' + esc(linkText) + '</a>' : '') + '</div>';
  }

  /* две формы на странице входа используют одни и те же имена полей — делаем id уникальными */
  function fixDuplicateIds(root) {
    var seen = {};
    root.querySelectorAll('[id]').forEach(function (el) {
      if (!seen[el.id]) { seen[el.id] = 1; return; }
      var old = el.id, form = el.closest('form');
      if (!form) return;
      var suffix = '-' + form.dataset.form;
      el.id = old + suffix;
      var lab = form.querySelector('label[for="' + old + '"]');
      if (lab) lab.setAttribute('for', el.id);
      form.querySelectorAll('[aria-describedby]').forEach(function (n) {
        n.setAttribute('aria-describedby', n.getAttribute('aria-describedby').split(' ').map(function (t) {
          return form.querySelector('[id="' + t + suffix + '"]') ? t + suffix : t;
        }).join(' '));
      });
    });
  }

  /* ================= страницы ================= */
  function projectCard(db, p) {
    var st = projectState(db, p);
    var author = byId(db.users, p.authorId);
    var rs = rolesOf(db, p.id);
    return '<article class="card">' +
      '<div class="card-top"><span class="tag">' + esc(p.category) + '</span>' + stateBadge(st) + '</div>' +
      '<h3><a href="#/project/' + p.id + '">' + esc(p.title) + '</a></h3>' +
      '<p class="clamp">' + esc(p.description) + '</p>' +
      '<ul class="roles-mini">' + rs.map(function (r) {
        return '<li><span>' + esc(r.title) + '</span><b>' + freeSeats(db, r) + ' из ' + r.seats + '</b></li>';
      }).join('') + '</ul>' +
      '<p class="card-foot">Автор: ' + esc(author ? author.name : '—') + ' · ' + fmtDate(p.createdAt) + '</p></article>';
  }

  function filteredProjects(db) {
    var q = homeFilters.q.trim().toLowerCase();
    return db.projects.filter(function (p) {
      if (homeFilters.cat && p.category !== homeFilters.cat) return false;
      if (homeFilters.free && !projectState(db, p).accepting) return false;
      if (q) {
        var hay = (p.title + ' ' + p.description + ' ' + rolesOf(db, p.id).map(function (r) { return r.title; }).join(' ')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    }).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
  }

  function gridHtml(db) {
    var list = filteredProjects(db);
    if (!list.length) return emptyBlock('Ничего не найдено', 'Измените условия поиска или создайте свой проект.');
    return list.map(function (p) { return projectCard(db, p); }).join('');
  }

  function pageHome() {
    var db = load();
    var cats = [{ value: '', label: 'Все категории' }].concat(CATS.map(function (c) { return { value: c, label: c }; }));
    return {
      title: 'Сборка — найди команду для проекта',
      html: '<section class="hero"><h1>Найди команду для проекта</h1>' +
        '<p>Авторы студенческих проектов публикуют вакансии, а желающие выбирают подходящую и подают заявку.</p></section>' +
        '<div class="filters" role="search">' +
        '<div class="field grow"><label class="lbl" for="flt-q">Поиск</label><input id="flt-q" type="search" data-filter="q" value="' + esc(homeFilters.q) + '" placeholder="Название, описание или вакансия"></div>' +
        '<div class="field"><label class="lbl" for="flt-cat">Категория</label><select id="flt-cat" data-filter="cat">' +
        cats.map(function (c) { return '<option value="' + esc(c.value) + '"' + (homeFilters.cat === c.value ? ' selected' : '') + '>' + esc(c.label) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label class="lbl" for="flt-free">Показывать</label><select id="flt-free" data-filter="free">' +
        '<option value="">Все проекты</option><option value="1"' + (homeFilters.free ? ' selected' : '') + '>Только с открытым набором</option></select></div>' +
        '</div><div class="grid" id="grid" aria-live="polite">' + gridHtml(db) + '</div>'
    };
  }

  function needLogin() {
    toast('Войдите, чтобы открыть этот раздел.', 'error');
    location.hash = '#/login';
    return null;
  }

  function notFound() {
    return { title: 'Не найдено — Сборка', html: '<h1>Страница не найдена</h1><p><a href="#/">Вернуться к проектам</a></p>' };
  }

  function pageAuth() {
    if (currentUser()) { location.hash = '#/my/projects'; return null; }
    var db = load();
    return {
      title: 'Вход и регистрация — Сборка',
      html: '<h1>Вход и регистрация</h1><div class="two-col">' +
        '<section class="panel"><h2>Вход</h2><form data-form="login" novalidate>' +
        field({ name: 'email', label: 'Электронная почта', type: 'email', value: '', required: true, attrs: 'autocomplete="email"' }) +
        '<button class="btn primary" type="submit">Войти</button></form>' +
        '<h3>Демо-пользователи</h3><p class="muted small">Нажмите, чтобы войти без ввода данных.</p><ul class="demo">' +
        db.users.map(function (u) {
          return '<li><button class="link-btn" type="button" data-action="demo-login" data-id="' + u.id + '">' + esc(u.name) + '</button> <span class="muted small">' + esc(u.email) + '</span></li>';
        }).join('') + '</ul></section>' +
        '<section class="panel"><h2>Регистрация</h2><form data-form="register" novalidate>' +
        field({ name: 'name', label: 'Имя и фамилия', value: '', required: true, attrs: 'autocomplete="name"' }) +
        field({ name: 'email', label: 'Электронная почта', type: 'email', value: '', required: true, attrs: 'autocomplete="email"' }) +
        field({ name: 'about', label: 'О себе', type: 'textarea', value: '', hint: 'Автор проекта увидит этот текст вместе с вашей заявкой.' }) +
        field({ name: 'skills', label: 'Навыки', value: '', hint: 'Через запятую, например: Python, Figma' }) +
        '<button class="btn primary" type="submit">Создать аккаунт</button></form></section></div>'
    };
  }

  function pageProfile() {
    var me = currentUser();
    if (!me) return needLogin();
    return {
      title: 'Профиль — Сборка',
      html: '<h1>Мой профиль</h1><form class="panel narrow" data-form="profile" novalidate>' +
        field({ name: 'name', label: 'Имя и фамилия', value: me.name, required: true }) +
        '<p class="muted small">Почта: ' + esc(me.email) + '</p>' +
        field({ name: 'about', label: 'О себе', type: 'textarea', value: me.about || '', hint: 'Этот текст увидит автор проекта вместе с вашей заявкой.' }) +
        field({ name: 'skills', label: 'Навыки', value: (me.skills || []).join(', '), hint: 'Через запятую' }) +
        '<button class="btn primary" type="submit">Сохранить</button></form>'
    };
  }

  function pageProject(id) {
    var db = load(), me = currentUser();
    var p = byId(db.projects, id);
    if (!p) return notFound();
    var st = projectState(db, p);
    var author = byId(db.users, p.authorId);
    var rs = rolesOf(db, p.id);
    var isAuthor = !!me && me.id === p.authorId;
    var myActive = me ? activeAppOfUser(db, p.id, me.id) : null;
    var members = membersOf(db, p.id);
    var isMember = !!me && members.some(function (m) { return m.userId === me.id; });

    var rolesHtml = rs.map(function (r) {
      var free = freeSeats(db, r);
      var btn = '';
      if (!isAuthor) {
        if (!me) btn = '<a class="btn ghost small" href="#/login">Войдите, чтобы откликнуться</a>';
        else if (isMember || myActive) btn = '';
        else if (st.key === 'closed') btn = '<span class="muted small">Набор закрыт</span>';
        else if (free === 0) btn = '<span class="muted small">Мест нет</span>';
        else btn = '<button class="btn primary small" type="button" data-action="apply" data-project="' + p.id + '" data-role="' + r.id + '">Откликнуться</button>';
      }
      return '<li class="role"><div class="role-head"><h3>' + esc(r.title) + '</h3>' +
        '<span class="seats' + (free === 0 ? ' seats-zero' : '') + '">Свободно: ' + free + ' из ' + r.seats + '</span></div>' +
        (r.description ? '<p>' + esc(r.description) + '</p>' : '') + (btn ? '<div class="actions">' + btn + '</div>' : '') + '</li>';
    }).join('');

    var side;
    if (isAuthor) {
      var pc = pendingCount(db, p.id);
      side = '<h2>Вы автор проекта</h2>' +
        '<a class="btn primary" href="#/project/' + p.id + '/applications">Заявки' + (pc ? ' (ожидают: ' + pc + ')' : '') + '</a>' +
        '<a class="btn ghost" href="#/project/' + p.id + '/edit">Редактировать</a>' +
        '<button class="btn ghost" type="button" data-action="toggle-recruit" data-id="' + p.id + '">' + (p.status === 'closed' ? 'Открыть набор' : 'Закрыть набор') + '</button>' +
        '<p class="muted small">Закрытие набора не удаляет проект, участников и заявки — новые заявки просто не принимаются.</p>';
    } else if (!me) {
      side = '<h2>Хотите в команду?</h2><p>Войдите, чтобы выбрать вакансию и отправить заявку.</p><a class="btn primary" href="#/login">Войти или зарегистрироваться</a>';
    } else if (isMember) {
      side = '<h2>Вы в команде</h2><p class="ok-note">Ваша заявка принята.</p>';
    } else if (myActive) {
      side = '<h2>Ваша заявка</h2><p>' + appBadge(myActive.status) + '</p><p class="muted small">Отправлена ' + fmtDate(myActive.createdAt) + '.</p>' +
        '<a class="btn ghost" href="#/my/applications">Мои заявки</a>';
    } else if (st.key === 'closed') {
      side = '<h2>Набор закрыт</h2><p class="muted">Автор больше не принимает заявки.</p>';
    } else if (st.key === 'full') {
      side = '<h2>Мест нет</h2><p class="muted">Все вакансии заняты.</p>';
    } else {
      side = '<h2>Подать заявку</h2><p>Выберите вакансию и расскажите, чем можете помочь.</p>';
    }

    return {
      title: p.title + ' — Сборка',
      html: '<a class="back" href="#/">← Все проекты</a><div class="detail"><div>' +
        '<div class="card-top"><span class="tag">' + esc(p.category) + '</span>' + stateBadge(st) + '</div>' +
        '<h1>' + esc(p.title) + '</h1><p class="muted">Автор: ' + esc(author ? author.name : '—') + ' · создан ' + fmtDate(p.createdAt) + '</p>' +
        '<div class="prose">' + esc(p.description) + '</div>' +
        '<h2>Вакансии</h2><ul class="roles">' + rolesHtml + '</ul>' +
        '<h2>Состав проекта</h2>' + (members.length
          ? '<ul class="people">' + members.map(function (m) {
            var u = byId(db.users, m.userId), r = byId(db.roles, m.roleId);
            return '<li><span class="avatar" aria-hidden="true">' + esc(initials(u && u.name)) + '</span><div>' + esc(u ? u.name : '—') + '<small>' + esc(r ? r.title : '') + '</small></div></li>';
          }).join('') + '</ul>'
          : '<p class="muted">Пока никого, кроме автора.</p>') +
        '</div><aside class="side"><div class="panel">' + side + '</div></aside></div>'
    };
  }

  /* Н08. Заявки проекта (для автора) */
  function appCardForAuthor(db, a) {
    var u = byId(db.users, a.userId), r = byId(db.roles, a.roleId);
    var free = r ? freeSeats(db, r) : 0;
    var acts = '';
    if (a.status === 'pending') {
      acts = '<button class="btn primary small" type="button" data-action="decide" data-decision="accepted" data-id="' + a.id + '"' + (free === 0 ? ' disabled title="Нет свободных мест"' : '') + '>Принять</button>' +
        '<button class="btn ghost small" type="button" data-action="decide" data-decision="rejected" data-id="' + a.id + '">Отклонить</button>';
    }
    return '<li class="card row"><div>' +
      '<div class="profile-head"><span class="avatar" aria-hidden="true">' + esc(initials(u && u.name)) + '</span><div><h3>' + esc(u ? u.name : '—') + '</h3>' +
      '<span class="muted small">Вакансия: ' + esc(r ? r.title : '—') + ' · ' + fmtDate(a.createdAt) + '</span></div></div>' +
      '<p>' + appBadge(a.status) + '</p>' +
      (u && u.about ? '<p class="muted small">' + esc(u.about) + '</p>' : '') +
      (u && u.skills && u.skills.length ? '<ul class="chips">' + u.skills.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' : '') +
      '<blockquote>' + esc(a.message) + '</blockquote>' +
      (a.status === 'pending' && free === 0 ? '<p class="small" style="color:var(--warn)">На эту вакансию нет свободных мест: увеличьте число мест при редактировании или отклоните заявку.</p>' : '') +
      '</div><div class="actions">' + acts + '</div></li>';
  }

  function appsListHtml(db, p) {
    var all = appsOfProject(db, p.id).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
    var list = appFilter === 'all' ? all : all.filter(function (a) { return a.status === appFilter; });
    if (!list.length) return '<div class="grid">' + emptyBlock('Заявок нет', appFilter === 'all' ? 'Пока никто не откликнулся на ваш проект.' : 'Нет заявок со статусом «' + STATUS[appFilter].toLowerCase() + '».') + '</div>';
    return '<ul class="stack">' + list.map(function (a) { return appCardForAuthor(db, a); }).join('') + '</ul>';
  }

  function pageProjectApps(id) {
    var db = load(), me = currentUser();
    if (!me) return needLogin();
    var p = byId(db.projects, id);
    if (!p) return notFound();
    if (p.authorId !== me.id) { toast('Заявки проекта видит только его автор.', 'error'); location.hash = '#/project/' + id; return null; }
    var st = projectState(db, p);
    var all = appsOfProject(db, p.id);
    var opts = [{ value: 'all', label: 'Все (' + all.length + ')' }].concat(Object.keys(STATUS).map(function (k) {
      return { value: k, label: STATUS[k] + ' (' + all.filter(function (a) { return a.status === k; }).length + ')' };
    }));
    return {
      title: 'Заявки — ' + p.title,
      html: '<a class="back" href="#/project/' + p.id + '">← К проекту</a>' +
        '<div class="page-head"><div><h1>Заявки: ' + esc(p.title) + '</h1><p class="muted">' + stateBadge(st) + ' Свободных мест: ' + st.free + ' из ' + st.total + '</p></div>' +
        '<div class="field"><label class="lbl" for="apps-filter">Статус заявки</label><select id="apps-filter" data-apps-filter="' + p.id + '">' +
        opts.map(function (o) { return '<option value="' + o.value + '"' + (appFilter === o.value ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') +
        '</select></div></div><div id="apps-list" aria-live="polite">' + appsListHtml(db, p) + '</div>'
    };
  }

  function pageMyProjects() {
    var db = load(), me = currentUser();
    if (!me) return needLogin();
    var mine = db.projects.filter(function (p) { return p.authorId === me.id; }).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
    return {
      title: 'Мои проекты — Сборка',
      html: '<div class="page-head"><div><h1>Мои проекты</h1><p class="muted">Проекты, автором которых вы являетесь.</p></div>' +
        '<a class="btn primary" href="#/project/new">+ Создать проект</a></div>' +
        (mine.length ? '<ul class="stack">' + mine.map(function (p) {
          var st = projectState(db, p), pc = pendingCount(db, p.id), total = appsOfProject(db, p.id).length;
          return '<li class="card row"><div><div class="card-top"><span class="tag">' + esc(p.category) + '</span>' + stateBadge(st) + '</div>' +
            '<h3><a href="#/project/' + p.id + '">' + esc(p.title) + '</a></h3>' +
            '<p class="muted small">Участников: ' + membersOf(db, p.id).length + ' · свободно мест: ' + st.free + ' из ' + st.total + ' · заявок: ' + total + (pc ? ' (ожидают: ' + pc + ')' : '') + '</p></div>' +
            '<div class="actions"><a class="btn primary small" href="#/project/' + p.id + '/applications">Заявки' + (pc ? ' (' + pc + ')' : '') + '</a>' +
            '<a class="btn ghost small" href="#/project/' + p.id + '/edit">Редактировать</a>' +
            '<button class="btn ghost small" type="button" data-action="toggle-recruit" data-id="' + p.id + '">' + (p.status === 'closed' ? 'Открыть набор' : 'Закрыть набор') + '</button></div></li>';
        }).join('') + '</ul>' : '<div class="grid">' + emptyBlock('У вас пока нет проектов', 'Создайте первый проект и опишите, кого вы ищете.', '#/project/new', 'Создать проект') + '</div>')
    };
  }

  function pageMyApplications() {
    var db = load(), me = currentUser();
    if (!me) return needLogin();
    var mine = db.applications.filter(function (a) { return a.userId === me.id; }).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
    return {
      title: 'Мои заявки — Сборка',
      html: '<div class="page-head"><div><h1>Мои заявки</h1><p class="muted">Актуальный статус каждой вашей заявки.</p></div></div>' +
        (mine.length ? '<ul class="stack">' + mine.map(function (a) {
          var p = byId(db.projects, a.projectId), r = byId(db.roles, a.roleId);
          return '<li class="card row"><div><div class="card-top">' + appBadge(a.status) + '<span class="muted small">' + fmtDate(a.createdAt) + '</span></div>' +
            '<h3>' + (p ? '<a href="#/project/' + p.id + '">' + esc(p.title) + '</a>' : 'Проект недоступен') + '</h3>' +
            '<p class="muted small">Вакансия: ' + esc(r ? r.title : '—') + (a.decidedAt && a.status !== 'pending' ? ' · решение: ' + fmtDate(a.decidedAt) : '') + '</p>' +
            '<blockquote>' + esc(a.message) + '</blockquote></div>' +
            '<div class="actions">' + (a.status === 'pending' ? '<button class="btn ghost small" type="button" data-action="withdraw" data-id="' + a.id + '">Отозвать</button>' : '') +
            (p ? '<a class="btn ghost small" href="#/project/' + p.id + '">Открыть проект</a>' : '') + '</div></li>';
        }).join('') + '</ul>' : '<div class="grid">' + emptyBlock('Заявок пока нет', 'Выберите проект и вакансию, чтобы подать первую заявку.', '#/', 'Найти проект') + '</div>')
    };
  }

  /* ---------- форма проекта (создание и редактирование) ---------- */
  function emptyRole() { return { id: null, title: '', description: '', seats: 1 }; }

  function startDraft(db, p) {
    if (p) {
      draft = { id: p.id, title: p.title, category: p.category, description: p.description,
        roles: rolesOf(db, p.id).map(function (r) { return { id: r.id, title: r.title, description: r.description || '', seats: r.seats }; }) };
    } else {
      draft = { id: null, title: '', category: CATS[0], description: '', roles: [emptyRole()] };
    }
  }

  function projectFormHtml(db) {
    var d = draft;
    var roles = d.roles.map(function (r, i) {
      var taken = r.id ? takenSeats(db, r.id) : 0;
      var apps = r.id ? db.applications.filter(function (a) { return a.roleId === r.id; }).length : 0;
      var locked = taken > 0 || apps > 0;
      var minSeats = Math.max(1, taken);
      return '<fieldset><legend>Вакансия ' + (i + 1) + '</legend>' +
        field({ name: 'role-title-' + i, label: 'Название', value: r.title, required: true, attrs: 'data-rf="title" data-idx="' + i + '"' }) +
        field({ name: 'role-desc-' + i, label: 'Что нужно делать', type: 'textarea', rows: 2, value: r.description, attrs: 'data-rf="description" data-idx="' + i + '"' }) +
        field({ name: 'role-seats-' + i, label: 'Число мест', type: 'number', value: r.seats, required: true,
          hint: taken ? 'Принято участников: ' + taken + ' — меньше уменьшить нельзя.' : '',
          attrs: 'min="' + minSeats + '" max="50" step="1" inputmode="numeric" data-rf="seats" data-idx="' + i + '"' }) +
        '<div class="actions"><button class="btn ghost small" type="button" data-action="remove-role" data-idx="' + i + '"' +
        (locked ? ' disabled title="Нельзя удалить: есть заявки или участники"' : '') + '>Удалить вакансию</button>' +
        (locked ? '<span class="muted small">Заявок: ' + apps + ', участников: ' + taken + ' — вакансию нельзя удалить</span>' : '') + '</div></fieldset>';
    }).join('');
    return field({ name: 'title', label: 'Название проекта', value: d.title, required: true, attrs: 'maxlength="100" data-pf="title"' }) +
      field({ name: 'category', label: 'Категория', type: 'select', options: CATS, value: d.category, attrs: 'data-pf="category"' }) +
      field({ name: 'description', label: 'Описание', type: 'textarea', rows: 6, value: d.description, required: true, hint: 'Цель проекта, формат работы, сроки.', attrs: 'data-pf="description"' }) +
      '<h2>Вакансии</h2><p class="err" data-err="roles" id="e-roles"></p>' + roles +
      '<div class="actions"><button class="btn ghost" type="button" data-action="add-role">+ Добавить вакансию</button></div>';
  }

  function syncDraft() {
    var form = app.querySelector('form[data-form="project"]');
    if (!form || !draft) return;
    form.querySelectorAll('[data-pf]').forEach(function (el) { draft[el.dataset.pf] = el.value; });
    form.querySelectorAll('[data-rf]').forEach(function (el) {
      var r = draft.roles[Number(el.dataset.idx)];
      if (r) r[el.dataset.rf] = el.value;
    });
  }

  function rerenderProjectForm() {
    var holder = app.querySelector('#form-fields');
    holder.innerHTML = projectFormHtml(load());
  }

  function pageProjectForm(id) {
    var db = load(), me = currentUser();
    if (!me) return needLogin();
    var p = null;
    if (id) {
      p = byId(db.projects, id);
      if (!p) return notFound();
      if (p.authorId !== me.id) { toast('Редактировать проект может только автор.', 'error'); location.hash = '#/project/' + id; return null; }
    }
    startDraft(db, p);
    var back = p ? '#/project/' + p.id : '#/my/projects';
    return {
      title: (p ? 'Редактирование' : 'Новый проект') + ' — Сборка',
      html: '<a class="back" href="' + back + '">← Назад</a><h1>' + (p ? 'Редактирование проекта' : 'Новый проект') + '</h1>' +
        '<form class="panel narrow" data-form="project" novalidate><div id="form-fields">' + projectFormHtml(db) + '</div>' +
        '<div class="actions end"><a class="btn ghost" href="' + back + '">Отмена</a>' +
        '<button class="btn primary" type="submit">' + (p ? 'Сохранить изменения' : 'Опубликовать проект') + '</button></div></form>'
    };
  }

  /* ================= навигация и маршрутизатор ================= */
  function renderNav(name) {
    var me = currentUser();
    var cur = function (n) { return name === n ? ' aria-current="page"' : ''; };
    var h = '<a href="#/"' + cur('home') + '>Проекты</a>';
    if (me) {
      h += '<a href="#/my/projects"' + cur('my-projects') + '>Мои проекты</a>' +
        '<a href="#/my/applications"' + cur('my-applications') + '>Мои заявки</a>' +
        '<a href="#/profile"' + cur('profile') + '>Профиль</a>' +
        '<span class="nav-user" title="' + esc(me.name) + '">' + esc(me.name) + '</span>' +
        '<button class="btn ghost small" type="button" data-action="logout">Выйти</button>';
    } else {
      h += '<a class="btn primary small" href="#/login">Войти</a>';
    }
    nav.innerHTML = h;
  }

  function route() {
    var parts = (location.hash.replace(/^#/, '') || '/').split('?')[0].split('/').filter(Boolean);
    var name = 'other', page;
    if (!parts.length) { name = 'home'; page = pageHome(); }
    else if (parts[0] === 'login') { name = 'login'; page = pageAuth(); }
    else if (parts[0] === 'profile') { name = 'profile'; page = pageProfile(); }
    else if (parts[0] === 'my' && parts[1] === 'projects') { name = 'my-projects'; page = pageMyProjects(); }
    else if (parts[0] === 'my' && parts[1] === 'applications') { name = 'my-applications'; page = pageMyApplications(); }
    else if (parts[0] === 'project' && parts[1] === 'new') { name = 'my-projects'; page = pageProjectForm(null); }
    else if (parts[0] === 'project' && parts[1] && parts[2] === 'edit') { name = 'my-projects'; page = pageProjectForm(parts[1]); }
    else if (parts[0] === 'project' && parts[1] && parts[2] === 'applications') { name = 'my-projects'; page = pageProjectApps(parts[1]); }
    else if (parts[0] === 'project' && parts[1] && !parts[2]) { name = 'project'; page = pageProject(parts[1]); }
    else page = notFound();
    if (!page) return; // выполнено перенаправление, route() вызовется по hashchange
    if (parts[2] !== 'applications') appFilter = 'all';
    renderNav(name);
    app.innerHTML = page.html;
    fixDuplicateIds(app);
    document.title = page.title;
    nav.classList.remove('open');
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.setAttribute('aria-label', 'Открыть меню');
    window.scrollTo(0, 0);
    app.focus({ preventScroll: true });
  }

  /* перейти по адресу и гарантированно перерисовать страницу */
  function go(hash) {
    if (location.hash === hash) route(); else location.hash = hash;
  }

  /* ================= события ================= */
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var act = el.dataset.action;
    if (act === 'skip') { e.preventDefault(); app.focus(); return; }
    if (act === 'dlg-close') { dlg.close(); return; }

    if (act === 'logout') { setSession(null); toast('Вы вышли из аккаунта.'); go('#/'); return; }
    if (act === 'demo-login') { setSession(el.dataset.id); toast('Вы вошли в аккаунт.'); go('#/my/projects'); return; }

    if (act === 'reset-demo') {
      if (!window.confirm('Сбросить все данные и вернуть демо-набор?')) return;
      try { localStorage.removeItem(KEY); localStorage.removeItem(SESSION); } catch (er) { /* ignore */ }
      homeFilters = { q: '', cat: '', free: false };
      load();
      toast('Демо-данные восстановлены.');
      go('#/');
      return;
    }

    if (act === 'apply') {
      if (!currentUser()) { go('#/login'); return; }
      openApplyDialog(el.dataset.project, el.dataset.role);
      return;
    }

    if (act === 'decide') {
      var r = run(function () { return doDecide(el.dataset.id, el.dataset.decision); });
      if (r.ok) toast(el.dataset.decision === 'accepted' ? 'Заявка принята, участник добавлен в проект.' : 'Заявка отклонена.');
      route();
      return;
    }

    if (act === 'withdraw') {
      if (!window.confirm('Отозвать заявку?')) return;
      var w = run(function () { return doWithdraw(el.dataset.id); });
      if (w.ok) toast('Заявка отозвана.');
      route();
      return;
    }

    if (act === 'toggle-recruit') {
      var db = load(), p = byId(db.projects, el.dataset.id);
      if (!p) return;
      var willOpen = p.status === 'closed';
      if (!willOpen && !window.confirm('Закрыть набор? Проект, участники и заявки сохранятся, но новые заявки приниматься не будут.')) return;
      var t = run(function () { return doSetRecruiting(p.id, willOpen); });
      if (t.ok) {
        var db2 = load(), st = projectState(db2, byId(db2.projects, p.id));
        toast(willOpen ? (st.key === 'full' ? 'Набор открыт, но свободных мест пока нет.' : 'Набор снова открыт.') : 'Набор закрыт.');
      }
      route();
      return;
    }

    if (act === 'add-role') {
      syncDraft(); draft.roles.push(emptyRole()); rerenderProjectForm();
      var inputs = app.querySelectorAll('[data-rf="title"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
      return;
    }
    if (act === 'remove-role') {
      syncDraft();
      draft.roles.splice(Number(el.dataset.idx), 1);
      rerenderProjectForm();
      return;
    }
  });

  menuBtn.addEventListener('click', function () {
    var open = nav.classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    menuBtn.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
  });

  document.addEventListener('input', function (e) {
    var f = e.target.closest('[data-filter]');
    if (f && f.dataset.filter === 'q') { homeFilters.q = f.value; document.getElementById('grid').innerHTML = gridHtml(load()); }
  });
  document.addEventListener('change', function (e) {
    var f = e.target.closest('[data-filter]');
    if (f && f.dataset.filter !== 'q') {
      if (f.dataset.filter === 'cat') homeFilters.cat = f.value;
      if (f.dataset.filter === 'free') homeFilters.free = f.value === '1';
      document.getElementById('grid').innerHTML = gridHtml(load());
      return;
    }
    var af = e.target.closest('[data-apps-filter]');
    if (af) {
      appFilter = af.value;
      var db = load(), p = byId(db.projects, af.dataset.appsFilter);
      if (p) document.getElementById('apps-list').innerHTML = appsListHtml(db, p);
    }
  });

  function openApplyDialog(projectId, roleId) {
    var db = load(), p = byId(db.projects, projectId);
    if (!p) return;
    var avail = rolesOf(db, p.id).filter(function (r) { return freeSeats(db, r) > 0; });
    if (!avail.length) { toast('Свободных мест нет.', 'error'); return; }
    var sel = avail.some(function (r) { return r.id === roleId; }) ? roleId : avail[0].id;
    dlg.innerHTML = '<div class="dlg-body"><h2 id="dlg-title">Заявка в проект</h2><p class="muted">' + esc(p.title) + '</p>' +
      '<form data-form="apply" data-project="' + p.id + '" novalidate>' +
      field({ name: 'dlg-role', label: 'Вакансия', type: 'select', value: sel, options: avail.map(function (r) { return { value: r.id, label: r.title + ' (свободно ' + freeSeats(db, r) + ')' }; }) }) +
      field({ name: 'dlg-message', label: 'Сопроводительное сообщение', type: 'textarea', rows: 5, value: '', required: true, hint: 'От 10 до 1000 символов: чем можете помочь, какой у вас опыт.', attrs: 'maxlength="1000"' }) +
      '<div class="actions end"><button class="btn ghost" type="button" data-action="dlg-close">Отмена</button><button class="btn primary" type="submit">Отправить заявку</button></div></form></div>';
    dlg.showModal();
    var ta = dlg.querySelector('textarea'); if (ta) ta.focus();
  }

  function splitSkills(s) {
    return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 15);
  }

  document.addEventListener('submit', function (e) {
    var form = e.target.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    var kind = form.dataset.form;
    var v = function (n) { return form.elements[n] ? String(form.elements[n].value).trim() : ''; };

    if (kind === 'login') {
      var email = v('email').toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) return showErrors(form, [{ key: 'email', msg: 'Введите корректную почту.' }]);
      var u = load().users.filter(function (x) { return x.email.toLowerCase() === email; })[0];
      if (!u) return showErrors(form, [{ key: 'email', msg: 'Пользователь не найден. Зарегистрируйтесь или выберите демо-пользователя.' }]);
      setSession(u.id); toast('Добро пожаловать, ' + u.name + '!'); go('#/my/projects');
      return;
    }

    if (kind === 'register') {
      var errs = [], mail = v('email').toLowerCase();
      if (v('name').length < 2) errs.push({ key: 'name', msg: 'Введите имя.' });
      if (!/^\S+@\S+\.\S+$/.test(mail)) errs.push({ key: 'email', msg: 'Введите корректную почту.' });
      else if (load().users.some(function (x) { return x.email.toLowerCase() === mail; })) errs.push({ key: 'email', msg: 'Эта почта уже зарегистрирована.' });
      if (errs.length) return showErrors(form, errs);
      var res = run(function () {
        return tx(function (db) {
          var nu = { id: uid('u'), name: v('name'), email: mail, about: v('about'), skills: splitSkills(v('skills')) };
          db.users.push(nu); return nu.id;
        });
      });
      if (res.ok) { setSession(res.value); toast('Аккаунт создан.'); go('#/'); }
      return;
    }

    if (kind === 'profile') {
      if (v('name').length < 2) return showErrors(form, [{ key: 'name', msg: 'Введите имя.' }]);
      var me = currentUser();
      var rp = run(function () {
        return tx(function (db) {
          var usr = byId(db.users, me.id);
          usr.name = v('name'); usr.about = v('about'); usr.skills = splitSkills(v('skills'));
        });
      });
      if (rp.ok) { toast('Профиль сохранён.'); route(); }
      return;
    }

    if (kind === 'apply') {
      var message = v('dlg-message');
      if (message.length < 10) return showErrors(form, [{ key: 'dlg-message', msg: 'Напишите хотя бы 10 символов: чем вы можете помочь проекту.' }]);
      var ra = run(function () { return doApply(form.dataset.project, v('dlg-role'), message); });
      if (ra.ok) { dlg.close(); toast('Заявка отправлена. Статус можно отслеживать в разделе «Мои заявки».'); route(); }
      return;
    }

    if (kind === 'project') {
      syncDraft();
      var errs2 = validateDraft(load(), draft);
      if (errs2.length) return showErrors(form, errs2);
      var wasEdit = !!draft.id, savedId = null, ok = false;
      try { savedId = doSaveProject(draft); ok = true; }
      catch (er) {
        if (er && er.errs) showErrors(form, er.errs);
        else if (er && er.userMessage) toast(er.userMessage, 'error');
        else { console.error(er); toast('Не удалось сохранить проект.', 'error'); }
      }
      if (ok) { toast(wasEdit ? 'Изменения сохранены.' : 'Проект опубликован.'); go('#/project/' + savedId); }
    }
  });

  dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
  window.addEventListener('hashchange', route);

  /* ================= старт ================= */
  load();
  route();
})();
