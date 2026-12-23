// Тесты «Занятий»: настоящий index.html, действия только через видимые кнопки и поля.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const KEY = 'penta-trainer-practice';
const WED = [2026, 11, 23, 12]; // среда, ближайший понедельник — 28.12

function open(storage = {}, now = WED) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(HTML, {
    url: 'https://penta.test/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const fixed = new Date(...now).getTime();
      const D = w.Date;
      w.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(fixed); } static now() { return fixed; } };
      w.URL.createObjectURL = () => 'blob:test';
      w.URL.revokeObjectURL = () => {};
      for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
    },
  });
  const w = dom.window, d = w.document;
  const p = {
    w, d, errors,
    panel: () => d.getElementById('prPanel'),
    text: () => d.getElementById('prPanel').textContent,
    button(label, root = d) {
      const b = [...root.querySelectorAll('button')].filter(x => !x.closest('[hidden]') && x.textContent.trim() === label);
      assert.ok(b.length, `нет кнопки «${label}»`);
      return b[0];
    },
    has: (label) => [...d.querySelectorAll('#prPanel button')].some(x => x.textContent.trim() === label),
    click(label, root) { p.button(label, root).click(); },
    field(label) {
      const l = [...d.querySelectorAll('#prPanel label')].find(x => x.textContent.trim().startsWith(label));
      assert.ok(l, `нет поля «${label}»`);
      return d.getElementById(l.htmlFor);
    },
    type(label, value) {
      const f = p.field(label); f.value = value;
      f.dispatchEvent(new w.Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    },
    song: (title, nth = 0) => [...d.querySelectorAll('#prPanel .pr-song')].filter(x => x.querySelector('.pr-song-title').textContent === title)[nth],
    focus: () => d.querySelector('#prPanel .pr-focus').textContent,
    store: () => JSON.parse(w.localStorage.getItem(KEY)),
    dump: () => Object.fromEntries(Object.keys(w.localStorage).map(k => [k, w.localStorage.getItem(k)])),
    failWrites(on) {
      const proto = Object.getPrototypeOf(w.localStorage);
      p.orig ??= proto.setItem;
      proto.setItem = on ? () => { throw new Error('QuotaExceededError'); } : p.orig;
    },
    add(title, chip) {
      p.click('Добавить песню'); p.type('Название', title);
      if (chip) p.click(chip);
      p.click('Сохранить');
    },
  };
  return p;
}
const start = (...a) => { const p = open(...a); p.click('Занятия'); return p; };

test('Jingle Bells к понедельнику переживает перезапуск', () => {
  const p = start();
  p.add('Jingle Bells', 'К понедельнику · 28.12');
  const q = start({ [KEY]: p.w.localStorage.getItem(KEY) });
  for (const s of ['Jingle Bells', 'К понедельнику, 28 декабря', 'Сыграть целиком']) assert.ok(q.focus().includes(s), s);
  assert.deepEqual([...p.errors, ...q.errors], []);
});

test('фрагмент: та же цель переходит на припев, срок и фокус остаются', () => {
  const p = start();
  p.add('Jingle Bells', 'К понедельнику · 28.12');
  const before = p.store().goals[0];
  p.click('+ Фрагмент', p.song('Jingle Bells'));
  p.type('Название фрагмента', 'Припев'); p.click('Сохранить');
  assert.equal(p.store().goals[0].sectionId, before.sectionId, 'без согласия цель не меняется');
  p.click('Да, перевести');
  p.click('Изменить', p.song('Jingle Bells'));
  p.type('Что сделать', 'Войти в припев без остановки'); p.click('Сохранить');
  const q = start(p.dump()), st = q.store(), g = st.goals[0];
  assert.equal(st.goals.length, 1);
  assert.equal(g.id, before.id); assert.equal(g.dueDate, '2026-12-28');
  assert.equal(st.focusByInstrument.guitar, g.id);
  assert.equal(st.sections.find(s => s.id === g.sectionId).label, 'Припев');
  assert.ok(q.focus().includes('Припев') && q.focus().includes('Войти в припев без остановки'));
});

test('пустое название не сохраняется, HTML остаётся текстом', () => {
  const p = start();
  p.click('Добавить песню'); p.type('Название', '   '); p.click('Сохранить');
  assert.ok(p.text().includes('Напиши название'));
  assert.equal(p.w.localStorage.getItem(KEY), null);
  p.type('Название', '<img src=x onerror=alert(1)>'); p.click('Сохранить');
  assert.ok(p.focus().includes('<img src=x'));
  assert.equal(p.panel().querySelector('img'), null);
});

test('две одноимённые песни независимы', () => {
  const p = start();
  p.add('Блюз', 'К понедельнику · 28.12'); p.add('Блюз');
  p.click('В архив', p.song('Блюз', 1));
  const s = p.store().songs;
  assert.equal(new Set(s.map(x => x.id)).size, 2);
  assert.equal(s.filter(x => x.archived).length, 1);
});

test('архив и возврат: цель, срок и фрагменты целы', () => {
  const p = start();
  p.add('Jingle Bells', 'К понедельнику · 28.12');
  const goals = p.store().goals;
  p.click('В архив', p.song('Jingle Bells'));
  assert.equal(p.store().focusByInstrument.guitar, null);
  p.click('Архив (1)'); p.click('Вернуть');
  assert.deepEqual(p.store().goals, goals);
  assert.ok(p.focus().includes('Jingle Bells'));
});

test('главную цель выбирают явно', () => {
  const p = start();
  p.add('Первая'); p.add('Вторая');
  assert.ok(p.focus().includes('Первая'));
  p.click('Сделать главной', p.song('Вторая'));
  assert.ok(start(p.dump()).focus().includes('Вторая'));
});

test('гитара и барабаны: отдельные песни и фокус', () => {
  const p = start();
  p.add('Гитарная'); p.click('🥁 Барабаны');
  assert.equal(p.song('Гитарная'), undefined);
  p.add('Барабанная', 'К понедельнику · 28.12');
  const q = start(p.dump());
  assert.ok(q.focus().includes('Барабанная'), 'выбор инструмента запомнен');
  q.click('🎸 Гитара');
  assert.ok(q.focus().includes('Гитарная'));
  assert.deepEqual(q.store().songs.map(s => s.instrument), ['guitar', 'drums']);
});

test('сбой записи: текст на месте, повтор срабатывает', () => {
  const p = start();
  p.click('Добавить песню'); p.type('Название', 'Песня'); p.failWrites(true); p.click('Сохранить');
  assert.ok(p.text().includes('Не сохранено'));
  assert.equal(p.field('Название').value, 'Песня');
  p.failWrites(false); p.click('Сохранить');
  assert.equal(p.store().songs.length, 1);
  p.failWrites(true); p.click('В архив', p.song('Песня'));
  assert.ok(p.song('Песня'));
  p.failWrites(false); p.click('Повторить');
  assert.equal(p.store().songs[0].archived, true);
});

test('изменения из другой вкладки не затираются', () => {
  const p = start(); p.add('Общая');
  const other = start(p.dump()); other.add('Из другой вкладки');
  p.click('Добавить песню'); p.type('Название', 'Моя');
  p.w.localStorage.setItem(KEY, other.w.localStorage.getItem(KEY));
  p.click('Сохранить');
  assert.ok(p.text().includes('в другой вкладке'));
  assert.equal(p.store().songs.length, 2);
  p.click('Загрузить свежие данные');
  assert.equal(p.field('Название').value, 'Моя');
  p.click('Сохранить');
  assert.deepEqual(p.store().songs.map(s => s.title), ['Общая', 'Из другой вкладки', 'Моя']);
});

test('повреждённые и более новые данные не затираются', () => {
  for (const raw of ['{битый', '{"version":99,"songs":[]}', '{"version":1,"songs":[{"id":"a"}]}', 'null']) {
    const p = start({ [KEY]: raw });
    assert.ok(p.has('Скачать данные'), raw);
    assert.ok(!p.has('Добавить песню'));
    assert.equal(p.w.localStorage.getItem(KEY), raw);
    assert.deepEqual(p.errors, []);
  }
  const p = start({ [KEY]: '{битый' });
  p.click('Начать заново');
  assert.equal(p.w.localStorage.getItem(KEY + '-backup'), '{битый');
  p.add('Новая');
  assert.equal(p.store().songs.length, 1);
});

test('даты: понедельник, конец года, прошедший срок', () => {
  const mon = start({}, [2026, 11, 28, 9]);
  mon.click('Добавить песню');
  assert.ok(mon.has('Сегодня · 28.12') && mon.has('Через неделю · 04.01'));
  const sun = start({}, [2026, 11, 27, 23, 59]);
  sun.click('Добавить песню');
  assert.ok(sun.has('К понедельнику · 28.12'));
  const p = start(); p.add('Песня', 'К понедельнику · 28.12');
  assert.ok(start(p.dump(), [2026, 11, 28, 0, 1]).focus().includes('Сегодня'));
  assert.ok(start(p.dump(), [2026, 11, 29, 0, 1]).focus().includes('Было к понедельнику, 28 декабря'));
});

test('прежние данные и вкладка не меняются, закрытие возвращает фокус', () => {
  const old = {
    'penta-trainer-state': JSON.stringify({ selKey: 'E', activeTab: 'caged' }),
    'penta-trainer-myjams': JSON.stringify([{ name: 'Am – F', genre: 'rock', chords: [{ d: 9, q: 'i' }, { d: 5, q: 'I' }] }]),
    'penta-trainer-backing': JSON.stringify({ name: 'x.mp3', loopA: 1, loopB: 2, vol: 0.5 }),
  };
  const p = open(old), before = p.dump();
  p.click('Занятия'); p.add('Песня'); p.click('В архив', p.song('Песня'));
  const after = p.dump(); delete after[KEY];
  assert.deepEqual(after, before);
  p.panel().dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(p.panel().hidden, true);
  assert.equal(p.d.activeElement.textContent.trim(), 'Занятия');
  assert.ok(p.d.getElementById('tab-caged').classList.contains('active'));
  for (const b of p.d.querySelectorAll('.tab-btn')) b.click();
  assert.equal(p.d.querySelectorAll('.tab-btn').length, 5);
  assert.deepEqual(p.errors, []);
});

test('ввод даты не пересоздаёт поле, кнопки дат отражают выбор', () => {
  const p = start(); p.click('Добавить песню'); p.type('Название', 'Песня');
  const f = p.field('Дата');
  p.type('Дата', '2026-12-28');
  assert.equal(p.field('Дата'), f);
  assert.ok(p.button('К понедельнику · 28.12').classList.contains('on'));
  p.click('Без даты');
  assert.equal(f.value, '');
  p.type('Дата', '2027-01-15'); p.click('Сохранить');
  assert.equal(p.store().goals[0].dueDate, '2027-01-15');
  assert.ok(p.focus().includes('К пятнице, 15 января 2027'));
});

// ── Ч2: что сыграть сегодня
function withChorus() {
  const p = start(); p.add('Jingle Bells', 'К понедельнику · 28.12');
  p.click('+ Фрагмент', p.song('Jingle Bells')); p.type('Название фрагмента', 'Припев'); p.click('Сохранить'); p.click('Да, перевести');
  return p;
}

test('выбор задания: главная, ближайший срок, последняя добавленная', () => {
  const { w } = open();
  const goal = (id, x = {}) => ({ id, instrument: 'guitar', sectionId: 'x-' + (x.song || id), status: 'active', dueDate: null, ...x });
  const st = (goals, focus = null, archived = []) => ({
    focusByInstrument: { guitar: focus }, goals,
    songs: goals.map(g => ({ id: 's-' + g.id, archived: archived.includes(g.id) })),
    sections: goals.map(g => ({ id: 'x-' + g.id, songId: 's-' + g.id })),
  });
  const pick = (...a) => { const r = w.prChooseGoal(st(...a), 'guitar', '2026-12-23'); return r && [r.goal.id, r.why].join(); };
  const a = goal('a', { dueDate: '2027-01-04' }), b = goal('b', { dueDate: '2026-12-28' }), c = goal('c'), old = goal('old', { dueDate: '2026-12-21' });
  assert.equal(pick([a, b, c], 'c'), 'c,focus');
  assert.equal(pick([a, b, c]), 'b,date');
  assert.equal(pick([old, a]), 'a,date', 'просроченная не вытесняет предстоящую');
  assert.equal(pick([b, goal('b2', { dueDate: '2026-12-28' })]), 'b,date', 'при равенстве порядок стабилен');
  assert.equal(pick([goal('t', { dueDate: '2026-12-23' }), b]), 't,date', 'сегодня — ещё не прошло');
  assert.equal(pick([old, c]), 'c,last');
  assert.equal(pick([a, b], 'b', ['b']), 'a,date', 'архив');
  assert.equal(pick([a, { ...b, status: 'done' }], 'b'), 'a,date', 'завершённая');
  assert.equal(pick([{ ...a, instrument: 'drums' }]), null, 'чужой инструмент');
  assert.equal(pick([]), null);
});

test('шаги фрагмента: запоминаются, можно вернуться, новый фрагмент начинает сначала', () => {
  const p = withChorus();
  p.click('2. С соседними тактами');
  const q = start(p.dump());
  assert.ok(q.focus().includes('вместе с тактами до и после'));
  assert.equal(q.button('2. С соседними тактами').getAttribute('aria-pressed'), 'true');
  q.click('3. Прогон'); assert.ok(q.focus().includes('без остановок'));
  q.click('1. Фрагмент'); assert.ok(!q.focus().includes('без остановок'));
  q.click('3. Прогон');
  q.click('+ Фрагмент', q.song('Jingle Bells')); q.type('Название фрагмента', 'Куплет'); q.click('Сохранить'); q.click('Да, перевести');
  assert.equal(q.button('1. Фрагмент').getAttribute('aria-pressed'), 'true');
  const whole = start(); whole.add('Целая');
  assert.ok(!whole.has('1. Фрагмент') && whole.has('Получилось'));
});

test('«Получилось»: отмена, следующее задание, новая цель', () => {
  const p = withChorus(); p.add('Вторая');
  p.click('3. Прогон');
  assert.equal(p.store().goals[0].status, 'active', 'прогон сам цель не завершает');
  p.click('Получилось');
  assert.equal(p.store().goals[0].status, 'done');
  assert.ok(p.focus().includes('Вторая'));
  p.click('Отменить');
  assert.equal(p.store().goals[0].status, 'active');
  assert.ok(p.focus().includes('Jingle Bells'));
  p.click('Получилось'); p.click('В архив', p.song('Вторая'));
  assert.ok(p.text().includes('Все цели выполнены'));
  p.click('Новая цель', p.song('Jingle Bells'));
  p.type('Что сделать', 'Сыграть быстрее'); p.click('Сохранить');
  const q = start(p.dump()), st = q.store();
  assert.ok(q.focus().includes('Сыграть быстрее'));
  assert.equal(st.songs.length, 2); assert.equal(st.goals.length, 3);
  assert.equal(st.goals[0].status, 'done', 'прежний результат сохранён');
  assert.equal(new Set(st.goals.map(g => g.id)).size, 3);
});

test('прошедший срок: перенос и «Оставить», дата сама не меняется', () => {
  const p = start(); p.add('Песня', 'К понедельнику · 28.12'); const saved = p.dump();
  assert.ok(!start(saved, [2026, 11, 28, 23, 59]).has('Оставить'));
  const late = [2027, 0, 6, 12];
  const q = start(saved, late);
  assert.equal(q.store().goals[0].dueDate, '2026-12-28');
  q.click('Перенести на понедельник · 11.01');
  assert.equal(q.store().goals[0].dueDate, '2027-01-11');
  assert.ok(!q.has('Оставить'));
  const k = start(saved, late); k.click('Оставить');
  const k2 = start(k.dump(), late);
  assert.ok(!k2.has('Оставить')); assert.equal(k2.store().goals[0].dueDate, '2026-12-28');
  const mon = start(saved, [2027, 0, 4, 9]);
  assert.ok(mon.has('Перенести на сегодня · 04.01') && mon.has('Перенести через неделю · 11.01'));
});

// ── Находки код-ревью Ч2
test('ревью 1: «Получилось», архив и сбой записи не стирают чужой черновик', () => {
  const p = start(); p.add('Первая'); p.add('Вторая');
  p.click('Добавить песню'); p.type('Название', 'Черновик');
  p.failWrites(true); p.click('Получилось');
  assert.equal(p.field('Название').value, 'Черновик');
  p.failWrites(false); p.click('Повторить');
  assert.equal(p.store().goals[0].status, 'done');
  assert.equal(p.field('Название').value, 'Черновик');
  p.click('Отменить');
  assert.equal(p.store().goals[0].status, 'active');
  p.click('В архив', p.song('Вторая'));
  assert.equal(p.field('Название').value, 'Черновик');
  p.click('Сохранить');
  assert.deepEqual(p.store().songs.map(s => s.title), ['Первая', 'Вторая', 'Черновик']);
  p.click('Изменить', p.song('Первая')); p.click('Получилось');
  assert.ok(!p.has('Сохранить'), 'форма завершённой цели закрыта');
});

test('ревью 2: перенос срока не откатывается открытой формой', () => {
  const p = start(); p.add('Песня', 'К понедельнику · 28.12');
  const q = start(p.dump(), [2027, 0, 6, 12]);
  q.click('Изменить', q.song('Песня')); q.type('Название', 'Новое имя');
  q.click('Перенести на понедельник · 11.01');
  assert.equal(q.field('Дата').value, '2027-01-11');
  assert.equal(q.field('Название').value, 'Новое имя');
  q.click('Сохранить');
  assert.equal(q.store().goals[0].dueDate, '2027-01-11');
});

test('ревью 3: новая цель не вытесняет ближайшую по сроку', () => {
  const p = start(); p.add('A'); p.add('B', 'К понедельнику · 28.12');
  p.click('Получилось'); p.add('C');
  assert.ok(p.focus().includes('Ближайшая по сроку') && p.focus().includes('B'));
  p.click('Новая цель', p.song('A')); p.click('Сохранить');
  assert.ok(p.focus().includes('Ближайшая по сроку'));
  p.click('В архив', p.song('C')); p.click('Архив (1)'); p.click('Вернуть');
  assert.equal(p.store().focusByInstrument.guitar, null);
});

test('ревью 4: повторный Enter не завершает следующую цель', () => {
  const p = start(); p.add('A'); p.add('B');
  const b = p.button('Получилось'); b.focus(); b.click();
  assert.equal(p.d.activeElement.textContent, 'Отменить');
  const held = new p.w.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
  p.d.activeElement.dispatchEvent(held);
  assert.ok(held.defaultPrevented, 'удержание клавиши не нажимает кнопки');
});

// вторая вкладка записала своё, пока в первой открыта форма
function sync(p, other) {
  p.w.localStorage.setItem(KEY, other.w.localStorage.getItem(KEY));
  p.click('Сохранить'); p.click('Загрузить свежие данные'); p.click('Сохранить');
}

test('ревью 5: цель завершили в другой вкладке — текст не теряется', () => {
  const p = start(); p.add('Песня'); const other = start(p.dump());
  p.click('Изменить', p.song('Песня')); p.type('Что сделать', 'Моя задача'); p.type('Дата', '2027-01-15');
  other.click('Получилось'); sync(p, other);
  assert.equal(p.field('Что сделать').value, 'Моя задача');
  p.click('Сохранить как новую цель');
  assert.deepEqual(p.store().goals.map(x => [x.status, x.action, x.dueDate]),
    [['done', 'Сыграть целиком', null], ['active', 'Моя задача', '2027-01-15']]);
  assert.ok(!p.has('Сохранить'));
});

test('ревью 6: «Новая цель» не перезаписывает цель из другой вкладки молча', () => {
  const p = start(); p.add('Песня'); p.click('Получилось'); const other = start(p.dump());
  p.click('Новая цель'); p.type('Что сделать', 'Моя');
  other.click('Новая цель'); other.type('Что сделать', 'Чужая'); other.click('Сохранить');
  sync(p, other);
  assert.equal(p.store().goals[1].action, 'Чужая');
  assert.ok(p.text().includes('«Чужая»'));
  p.click('Заменить моей');
  assert.deepEqual(p.store().goals.map(g => g.action), ['Сыграть целиком', 'Моя']);
});
