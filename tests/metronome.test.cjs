// Тесты метронома (план PRACTICE-OS, Ч12): чистый тайминг из настоящего index.html.
// Никакой сети и звука: проверяем только арифметику щелчков.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const LIVE = [];
afterEach(() => { while (LIVE.length) { try { LIVE.pop().close(); } catch (e) {} } });

// Управляемый AudioContext: currentTime меняем руками, узлы — заглушки без звука.
function fakeAudio(w) {
  class Param {
    constructor() { this.value = 0; }
    setValueAtTime() { return this; }
    exponentialRampToValueAtTime() { return this; }
    linearRampToValueAtTime() { return this; }
  }
  class Node {
    constructor(ctx) { this.ctx = ctx; }
    connect() { return this; }
    disconnect() {}
  }
  class Osc extends Node {
    constructor(ctx) { super(ctx); this.type = ''; this.frequency = new Param(); }
    start() {} stop() {}
  }
  class Gain extends Node { constructor(ctx) { super(ctx); this.gain = new Param(); } }
  class Comp extends Node {
    constructor(ctx) {
      super(ctx);
      this.threshold = new Param(); this.knee = new Param(); this.ratio = new Param();
      this.attack = new Param(); this.release = new Param();
    }
  }
  class Filter extends Node {
    constructor(ctx) { super(ctx); this.type = ''; this.frequency = new Param(); this.Q = new Param(); this.gain = new Param(); }
  }
  class Src extends Node {
    constructor(ctx) { super(ctx); this.buffer = null; this.detune = new Param(); this.playbackRate = new Param(); }
    start() {} stop() {}
  }
  return class FakeAudioContext {
    constructor() {
      this.currentTime = 0; this.state = 'running'; this.sampleRate = 44100;
      this.destination = new Node(this);
      w.__audioCtxs.push(this);
    }
    resume() { this.state = 'running'; }
    createOscillator() { return new Osc(this); }
    createGain() { return new Gain(this); }
    createDynamicsCompressor() { return new Comp(this); }
    createBiquadFilter() { return new Filter(this); }
    createBuffer(ch, len) { const data = new Float32Array(len); return { getChannelData() { return data; } }; }
    createBufferSource() { return new Src(this); }
  };
}

function open(storage = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(HTML, {
    url: 'https://penta.test/', runScripts: 'dangerously', pretendToBeVisual: false, virtualConsole: vc,
    beforeParse(w) {
      const fixed = new Date(2026, 11, 23, 12).getTime();
      const D = w.Date;
      w.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(fixed); } static now() { return fixed; } };
      w.URL.createObjectURL = () => 'blob:test';
      w.URL.revokeObjectURL = () => {};
      w.__audioCtxs = [];
      const Ctx = fakeAudio(w);
      w.AudioContext = Ctx; w.webkitAudioContext = Ctx;
      for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
    },
  });
  const w = dom.window; LIVE.push(w);
  // const-объявления скрипта живут в лексической области окна, а не в его свойствах
  const val = name => w.eval(name);
  return { w, errors, val };
}

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} ≠ ${b}`);

test('режимы: четыре штуки, метки и длины цикла как в требовании', () => {
  const { val, errors } = open();
  const modes = val('MTR_MODES');
  assert.deepEqual(Array.from(modes, m => m.id), ['none', '3-1', '2-2', '1-3']);
  assert.deepEqual(Array.from(modes, m => m.label),
    ['Без пропаданий', '3 такта звучит, 1 молчит', '2 такта звучит, 2 молчит', '1 такт звучит, 3 молчит']);
  assert.deepEqual(Array.from(modes, m => [m.sound, m.silent]), [[4, 0], [3, 1], [2, 2], [1, 3]]);
  assert.deepEqual([val('MTR_MIN_BPM'), val('MTR_MAX_BPM'), val('MTR_DEFAULT_BPM')], [40, 240, 100]);
  assert.deepEqual(errors, []);
});

test('mtrMode: неизвестный и пустой режим — «Без пропаданий»', () => {
  const { w } = open();
  for (const bad of [undefined, null, '', 'nope', '4-0']) {
    assert.equal(w.mtrMode(bad).id, 'none', String(bad));
  }
  assert.equal(w.mtrMode('2-2').label, '2 такта звучит, 2 молчит');
  assert.equal(w.mtrMode('1-3').silent, 3);
});

test('mtrClampBpm: округление и границы 40–240', () => {
  const { w } = open();
  const cases = [[39, 40], [40, 40], [240, 240], [241, 240], [0, 40], [-10, 40], [100.4, 100], [100.5, 101],
    ['120', 120], ['abc', 100], [NaN, 100], [Infinity, 100], [null, 40]];
  for (const [input, want] of cases) assert.equal(w.mtrClampBpm(input), want, String(input));
  near(w.mtrBeatLen(40), 1.5, '40 bpm — 1,5 с на долю');
  near(w.mtrBeatLen(240), 0.25, '240 bpm — 0,25 с на долю');
  near(w.mtrBeatLen(120), 0.5, '120 bpm — 0,5 с на долю');
});

test('mtrBarSilent: цикл каждого режима, «Без пропаданий» молчит никогда', () => {
  const { w } = open();
  const pattern = id => Array.from({ length: 12 }, (_, i) => w.mtrBarSilent(id, i));
  assert.deepEqual(pattern('none'), Array(12).fill(false));
  assert.deepEqual(pattern('3-1'), [false, false, false, true, false, false, false, true, false, false, false, true]);
  assert.deepEqual(pattern('2-2'), [false, false, true, true, false, false, true, true, false, false, true, true]);
  assert.deepEqual(pattern('1-3'), [false, true, true, true, false, true, true, true, false, true, true, true]);
  assert.deepEqual(pattern('unknown'), Array(12).fill(false), 'неизвестный режим не молчит');
});

test('mtrClickTimes: 4 доли в звучащем такте, акцент только на первой', () => {
  const { w } = open();
  for (const id of ['none', '3-1', '2-2', '1-3']) {
    const clicks = w.mtrClickTimes(100, id, 0, 12);
    assert.ok(clicks.length > 0, id);
    const sounding = clicks.filter(c => !w.mtrBarSilent(id, c.bar));
    assert.equal(clicks.length, sounding.length, `${id}: в тишине щелчков нет`);
    for (const c of clicks) {
      assert.ok([0, 1, 2, 3].includes(c.beat), `${id}: доля 0–3`);
      assert.equal(c.accent, c.beat === 0, `${id}: акцент только на 0`);
    }
    const byBar = new Map();
    for (const c of clicks) byBar.set(c.bar, (byBar.get(c.bar) || []).concat(c));
    for (const [bar, list] of byBar) {
      assert.deepEqual(list.map(c => c.beat), [0, 1, 2, 3], `${id}, такт ${bar}: все четыре доли`);
      assert.ok(!w.mtrBarSilent(id, bar), `${id}, такт ${bar}: щелчки только в звучащих тактах`);
    }
  }
});

test('mtrClickTimes: времена считаются от абсолютного такта 0 и startBar', () => {
  const { w } = open();
  const bpm = 120, beat = 60 / bpm;
  const clicks = w.mtrClickTimes(bpm, 'none', 5, 2);
  assert.deepEqual([...clicks.map(c => c.bar)], [5, 5, 5, 5, 6, 6, 6, 6]);
  clicks.forEach((c, i) => near(c.time, ((5 * 4) + i) * beat, 'абсолютное время'));
  const shifted = w.mtrClickTimes(bpm, 'none', 0, 1);
  near(shifted[0].time, 0, 'нулевой такт начинается с 0');
  const silentBar = w.mtrClickTimes(bpm, '3-1', 3, 1);
  assert.equal(silentBar.length, 0, 'тихий такт не даёт щелчков');
});

test('mtrClickTimes: после тишины первый щелчок точно в долю — 40, 180 и 240 bpm', () => {
  const { w } = open();
  for (const bpm of [40, 180, 240]) {
    const beat = 60 / bpm;
    for (const id of ['3-1', '2-2', '1-3']) {
      const cycle = w.mtrMode(id).sound + w.mtrMode(id).silent;
      const clicks = w.mtrClickTimes(bpm, id, 0, cycle * 3);
      assert.ok(clicks.length > 0, `${bpm}/${id}`);
      for (const c of clicks) {
        near(c.time, ((c.bar * 4) + c.beat) * beat, `${bpm}/${id}: сетка не съезжает`);
      }
      for (const c of clicks.filter(x => x.beat === 0)) {
        near(c.time, c.bar * 4 * beat, `${bpm}/${id}, такт ${c.bar}: первая доля на месте`);
      }
      // такт сразу после хвоста тишины: первый щелчок ровно на barIndex * 4 * 60 / bpm
      for (let bar = 0; bar < cycle * 3; bar++) {
        const prevSilent = w.mtrBarSilent(id, bar - 1);
        const first = clicks.find(c => c.bar === bar && c.beat === 0);
        if (prevSilent && !w.mtrBarSilent(id, bar)) {
          assert.ok(first, `${bpm}/${id}: после тишины такт ${bar} звучит`);
          near(first.time, bar * 4 * 60 / bpm, `${bpm}/${id}: возврат в долю после тишины`);
          near(first.time / beat, bar * 4, `${bpm}/${id}: целое число долей от нуля`);
        }
        if (!w.mtrBarSilent(id, bar)) {
          const list = clicks.filter(c => c.bar === bar);
          assert.equal(list.length, 4, `${bpm}/${id}, такт ${bar}: ровно четыре доли`);
          for (let i = 1; i < list.length; i++) near(list[i].time - list[i - 1].time, beat, `${bpm}/${id}: шаг доли`);
        }
      }
    }
  }
});

// ── Ч2: настройки метронома у песни и блок в карточке задания
const PRKEY = 'penta-trainer-practice';
function prStateRaw(songs, sections, goals) {
  return JSON.stringify({ version: 1, revision: 0, selectedInstrument: 'guitar',
    focusByInstrument: { guitar: null, bass: null, drums: null }, songs, sections, goals, questions: [] });
}
const OLD_SONG = { id: 's1', title: 'Старая песня', instrument: 'guitar', archived: false };
const OLD_SECTION = { id: 'sec1', songId: 's1', label: 'Целиком', whole: true };
const OLD_GOAL = { id: 'g1', instrument: 'guitar', sectionId: 'sec1', action: 'Сыграть целиком',
  kind: 'practice', dueDate: null, stage: 'start', status: 'active', helperSongIds: [] };

function practice(storage) {
  const { w, errors, val } = open(storage);
  const d = w.document;
  d.getElementById('prOpen').click();
  const click = label => {
    const b = [...d.querySelectorAll('#prPanel button')]
      .find(x => !x.closest('[hidden]') && x.textContent.trim() === label);
    assert.ok(b, `нет кнопки «${label}»`);
    b.click();
  };
  const on = label => {
    const b = [...d.querySelectorAll('#prPanel button')].find(x => x.textContent.trim() === label);
    return !!b && b.classList.contains('on');
  };
  return { w, d, errors, val, click, on };
}
const settings = (w, id) => {
  const song = w.eval('prState').songs.find(s => s.id === id);
  const s = w.mtrSettings(song);
  return { bpm: s.bpm, mode: s.mode };
};
const storedSongs = w => JSON.parse(w.localStorage.getItem(PRKEY)).songs;

test('старые записи без метронома открываются как раньше: 100 и «Без пропаданий»', () => {
  const raw = prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]);
  const p = practice({ [PRKEY]: raw });
  assert.equal(p.val('prLoad'), 'ok');
  assert.equal(p.val('prValid')(p.val('prState')), true);
  assert.deepEqual(settings(p.w, 's1'), { bpm: 100, mode: 'none' });
  assert.ok(p.d.getElementById('prPanel').textContent.includes('100 bpm'));
  assert.ok(p.on('Без пропаданий'));
  assert.equal(p.d.querySelector('.pr-metro-silence').hidden, true);
  assert.equal(storedSongs(p.w)[0].metronome, undefined, 'просто открытие ничего не записывает');
  assert.deepEqual(p.errors, []);
});

test('кнопки темпа −5/−1/+1/+5 и все режимы сохраняются после закрытия и перезагрузки', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  p.click('−5'); assert.equal(settings(p.w, 's1').bpm, 95);
  p.click('−1'); assert.equal(settings(p.w, 's1').bpm, 94);
  p.click('+1'); assert.equal(settings(p.w, 's1').bpm, 95);
  p.click('+5'); assert.equal(settings(p.w, 's1').bpm, 100);
  for (const [id, label] of [['3-1', '3 такта звучит, 1 молчит'], ['2-2', '2 такта звучит, 2 молчит'],
    ['1-3', '1 такт звучит, 3 молчит'], ['none', 'Без пропаданий']]) {
    p.click(label);
    assert.equal(settings(p.w, 's1').mode, id, label);
  }
  p.click('2 такта звучит, 2 молчит');
  const saved = { bpm: storedSongs(p.w)[0].metronome.bpm, mode: storedSongs(p.w)[0].metronome.mode };
  assert.deepEqual(saved, { bpm: 100, mode: '2-2' });

  p.click('✕');
  p.d.getElementById('prOpen').click();
  assert.ok(p.d.getElementById('prPanel').textContent.includes('100 bpm'));
  assert.ok(p.on('2 такта звучит, 2 молчит'));

  const raw = p.w.localStorage.getItem(PRKEY);
  const q = practice({ [PRKEY]: raw });
  assert.deepEqual(settings(q.w, 's1'), { bpm: 100, mode: '2-2' });
  assert.ok(q.on('2 такта звучит, 2 молчит'));
  assert.deepEqual(q.errors, []);
});

test('метроном появляется в сохранённой песне только после изменения', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  assert.equal(storedSongs(p.w)[0].metronome, undefined);
  p.click('+1');
  assert.deepEqual({ ...storedSongs(p.w)[0].metronome }, { bpm: 101, mode: 'none' });
});

test('две песни и разные инструменты хранят темп и режим независимо', () => {
  const songs = [
    { id: 's1', title: 'Гитара 1', instrument: 'guitar', archived: false },
    { id: 's2', title: 'Гитара 2', instrument: 'guitar', archived: false },
    { id: 's3', title: 'Барабаны', instrument: 'drums', archived: false },
  ];
  const sections = songs.map((s, i) => ({ id: 'sec' + i, songId: s.id, label: 'Целиком', whole: true }));
  const goals = songs.map((s, i) => ({ id: 'g' + i, instrument: s.instrument, sectionId: 'sec' + i,
    action: 'Сыграть целиком', kind: 'practice', dueDate: null, stage: 'start', status: 'active', helperSongIds: [] }));
  const p = practice({ [PRKEY]: prStateRaw(songs, sections, goals) });
  p.w.mtrSet('s1', { bpm: 120 });
  p.w.mtrSet('s2', { bpm: 60, mode: '2-2' });
  p.w.mtrSet('s3', { bpm: 180, mode: '1-3' });
  assert.deepEqual(settings(p.w, 's1'), { bpm: 120, mode: 'none' });
  assert.deepEqual(settings(p.w, 's2'), { bpm: 60, mode: '2-2' });
  assert.deepEqual(settings(p.w, 's3'), { bpm: 180, mode: '1-3' });
  assert.equal(storedSongs(p.w).length, 3);
  assert.deepEqual({ ...storedSongs(p.w)[2].metronome }, { bpm: 180, mode: '1-3' });
});

test('Старт/Стоп включают движок и не пишут настройки', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  assert.equal(p.val('mtr').running, false);
  p.click('Старт');
  assert.equal(p.val('mtr').running, true);
  assert.equal(p.val('mtr').songId, 's1');
  assert.equal(p.d.querySelector('.pr-metro-silence').hidden, true, 'в звучащем такте подписи нет');
  assert.equal(storedSongs(p.w)[0].metronome, undefined);
  // перерисовка панели (например, смена темпа) не останавливает метроном
  p.click('+1');
  assert.equal(p.val('mtr').running, true);
  assert.ok([...p.d.querySelectorAll('#prPanel button')].some(b => b.textContent.trim() === 'Стоп'));
  p.click('Стоп');
  assert.equal(p.val('mtr').running, false);
  assert.equal(p.d.querySelector('.pr-metro-silence').hidden, true);
});

// ── Ч3: движок на AudioContext, визуал тишины и живой старт/стоп
const startClick = (p, label) => p.click(label);

test('интеграция: щелчки только в звучащих тактах, шаг ровно 60/bpm на 40, 180 и 240', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  const clicks = [];
  p.w.metroClick = (when, accent) => clicks.push({ when, accent });
  const ctx = p.w.getCtx();
  const look = p.val('MTR_LOOKAHEAD');
  for (const bpm of [40, 180, 240]) {
    p.w.mtrStop();
    ctx.currentTime = 0;
    p.w.mtrSet('s1', { bpm, mode: '2-2' });
    clicks.length = 0;
    p.w.mtrStart('s1');
    const startTime = p.val('mtr').startTime;
    const beat = 60 / bpm, barLen = beat * 4, total = barLen * 8;
    for (let t = 0; t <= total; t += 0.02) { ctx.currentTime = t; p.w.mtrSchedule(); }
    const expected = p.w.mtrClickTimes(bpm, '2-2', 0, 64)
      .filter(c => startTime + c.time < ctx.currentTime + look)
      .map(c => ({ when: startTime + c.time, accent: c.accent }));
    assert.ok(expected.length > 0, `${bpm}: щелчки есть`);
    assert.equal(clicks.length, expected.length, `${bpm}: число щелчков`);
    clicks.forEach((c, i) => {
      assert.ok(Math.abs(c.when - expected[i].when) < 1e-9, `${bpm}: время щелчка ${i} (${c.when} ≠ ${expected[i].when})`);
      assert.equal(c.accent, expected[i].accent, `${bpm}: акцент щелчка ${i}`);
    });
    // в молчащих тактах 2–3 и 6–7 нет ни одного щелчка
    for (const silentBar of [2, 3, 6, 7]) {
      const from = startTime + silentBar * barLen, to = from + barLen;
      assert.equal(clicks.filter(c => c.when >= from && c.when < to).length, 0, `${bpm}: тишина в такте ${silentBar}`);
    }
    // после стопа новых щелчков нет
    p.w.mtrStop();
    const before = clicks.length;
    for (let t = total; t <= total + barLen * 4; t += 0.02) { ctx.currentTime = t; p.w.mtrSchedule(); }
    assert.equal(clicks.length, before, `${bpm}: после Стоп планирование прекращается`);
  }
});

test('визуал: в звучащем такте горит текущая доля, в тишине — ни одной', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  p.w.mtrSet('s1', { bpm: 100, mode: '1-3' });
  const ctx = p.w.getCtx();
  startClick(p, 'Старт');
  const lit = () => [...p.d.querySelectorAll('#prPanel .pr-metro-beat.on')].map(d => d.dataset.beat);
  const silence = () => p.d.querySelector('.pr-metro-silence');
  const beat = 0.6, barLen = beat * 4, startTime = p.val('mtr').startTime;
  ctx.currentTime = startTime + 0.1; p.w.mtrVisual();
  assert.deepEqual(lit(), ['0'], 'звучащий такт: горит первая доля');
  assert.equal(silence().hidden, true);
  ctx.currentTime = startTime + barLen + 0.1; p.w.mtrVisual(); // такт 1 молчит
  assert.deepEqual(lit(), [], 'в тишине не горит ни одна доля');
  assert.equal(silence().hidden, false);
  assert.ok(silence().textContent.includes('Тишина, держи темп'));
  ctx.currentTime = startTime + barLen * 4 + 0.1; p.w.mtrVisual(); // такт 4 снова звучит
  assert.equal(lit().length, 1);
  assert.equal(silence().hidden, true);
  p.click('Стоп');
  assert.deepEqual(lit(), [], 'стоп гасит подсветку');
  assert.equal(silence().hidden, true);
});

// ── Ч4: тап-темп «Настучать»
test('mtrTapBpm: ровные удары дают средний темп', () => {
  const { w } = open();
  near(w.mtrTapBpm([0, 500]), 120, 'два удара по 500 мс');
  near(w.mtrTapBpm([0, 500, 1000, 1500]), 120, 'четыре ровных удара');
  near(w.mtrTapBpm([0, 250, 500]), 240, 'быстрые удары');
  near(w.mtrTapBpm([0, 1500]), 40, 'медленный край 40');
});

test('mtrTapBpm: неровные удары усредняются по последним до 5', () => {
  const { w } = open();
  // интервалы 400, 600, 500 -> среднее 500 -> 120
  near(w.mtrTapBpm([0, 400, 1000, 1500]), 120, 'неровные интервалы');
  // шесть ударов: берём только последние пять (интервалы 100 по 4) -> 600 -> зажим 240
  near(w.mtrTapBpm([0, 900, 1000, 1100, 1200, 1300]), 240, 'окно в 5 ударов');
});

test('mtrTapBpm: пауза больше 1,5 с начинает счёт заново', () => {
  const { w } = open();
  near(w.mtrTapBpm([0, 500, 4000, 4500]), 120, 'пауза 3500 мс отбрасывает старые удары');
  assert.equal(w.mtrTapBpm([0, 500, 4000]), null, 'после паузы один удар — темпа нет');
  near(w.mtrTapBpm([0, 400, 800, 4200, 4400]), 240, 'считаются только удары после паузы (быстро — зажим 240)');
});

test('mtrTapBpm: зажим 40–240 и меньше двух ударов — null', () => {
  const { w } = open();
  near(w.mtrTapBpm([0, 100]), 240, 'слишком быстро — 240');
  near(w.mtrTapBpm([0, 1500]), 40, 'слишком медленно — 40');
  assert.equal(w.mtrTapBpm([0]), null, 'один удар');
  assert.equal(w.mtrTapBpm([]), null, 'пусто');
  assert.equal(w.mtrTapBpm(null), null, 'не массив');
  assert.equal(w.mtrTapBpm([0, 0]), null, 'нулевой интервал не считается');
});

test('«Настучать»: первый удар не меняет темп, второй считает и сохраняет', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  let now = 1000000;
  p.w.Date.now = () => now;
  p.click('Настучать');
  assert.equal(settings(p.w, 's1').bpm, 100, 'первый удар темп не меняет');
  assert.equal(storedSongs(p.w)[0].metronome, undefined, 'первый удар ничего не пишет');
  assert.ok(p.d.getElementById('prPanel').textContent.includes('Ещё 1 удар'), 'подсказка после первого удара');
  now += 500;
  p.click('Настучать');
  assert.equal(settings(p.w, 's1').bpm, 120, 'второй удар задаёт темп');
  assert.deepEqual({ ...storedSongs(p.w)[0].metronome }, { bpm: 120, mode: 'none' });
  now += 500;
  p.click('Настучать');
  assert.equal(settings(p.w, 's1').bpm, 120, 'третий удар уточняет среднее');
});

test('«Настучать»: длинная пауза и закрытие панели сбрасывают удары', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  let now = 2000000;
  p.w.Date.now = () => now;
  p.click('Настучать');
  now += 500; p.click('Настучать');
  assert.equal(settings(p.w, 's1').bpm, 120);
  now += 3000; // пауза больше 1,5 с
  p.click('Настучать');
  assert.equal(settings(p.w, 's1').bpm, 120, 'после паузы один удар не меняет темп');
  assert.ok(p.d.getElementById('prPanel').textContent.includes('Ещё 1 удар'));
  // закрыть и открыть панель — удары забыты, первый удар снова не меняет темп
  p.click('✕');
  p.d.getElementById('prOpen').click();
  now += 400;
  p.click('Настучать');
  assert.equal(settings(p.w, 's1').bpm, 120, 'после закрытия накопленные удары сброшены');
  assert.ok(p.d.getElementById('prPanel').textContent.includes('Ещё 1 удар'));
});

// ── Ч5: метроном и джем не звучат вместе; закрытие и сворачивание гасят метроном
test('старт метронома останавливает джем, старт джема останавливает метроном', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  const player = p.val('player');
  player.running = true; // джем якобы играет
  p.click('Старт');
  assert.equal(player.running, false, 'старт метронома погасил джем');
  assert.equal(p.val('mtr').running, true, 'метроном запущен');

  // теперь джем стартует поверх работающего метронома
  p.w.requestAnimationFrame = () => 1;
  p.w.cancelAnimationFrame = () => {};
  const prog = p.w.eval('PROGRESSIONS_MINOR[0]');
  const card = p.d.createElement('div');
  p.w.startPlayer(prog, 0, card);
  assert.equal(p.val('mtr').running, false, 'старт джема погасил метроном');
  assert.equal(player.running, true, 'джем запущен');
  p.w.stopPlayer();
});

test('закрытие панели кнопкой ✕ и Escape останавливает метроном', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  p.click('Старт');
  assert.equal(p.val('mtr').running, true);
  p.click('✕');
  assert.equal(p.val('mtr').running, false, '✕ остановил метроном');

  p.d.getElementById('prOpen').click();
  p.click('Старт');
  assert.equal(p.val('mtr').running, true);
  p.d.getElementById('prPanel').dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(p.val('mtr').running, false, 'Escape остановил метроном');
});

test('скрытие вкладки (visibilitychange) и pagehide останавливают метроном', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  p.click('Старт');
  assert.equal(p.val('mtr').running, true);
  Object.defineProperty(p.d, 'hidden', { configurable: true, get: () => true });
  p.d.dispatchEvent(new p.w.Event('visibilitychange'));
  assert.equal(p.val('mtr').running, false, 'сворачивание остановило метроном');

  p.d.getElementById('prOpen').click();
  p.click('Старт');
  assert.equal(p.val('mtr').running, true);
  p.w.dispatchEvent(new p.w.Event('pagehide'));
  assert.equal(p.val('mtr').running, false, 'pagehide остановил метроном');
});

// ── В-16 / N-288: метроном ставит по одной доле, «Стоп» и смена темпа гасят поставленное
test('метроном ставит доли по одной и «Стоп» глушит уже поставленные щелчки', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  const ctx = p.w.getCtx();
  ctx.currentTime = 0;
  const clicks = [];
  p.w.metroClick = (when, accent) => {
    const c = { when, accent, stopped: false };
    clicks.push(c);
    return () => { c.stopped = true; };
  };
  p.w.mtrStart('s1');
  assert.equal(clicks.length, 1, 'вперёд ставится только одна доля, а не весь такт');
  for (let t = 0; t < 3; t += 0.02) { ctx.currentTime = t; p.w.mtrSchedule(); }
  ctx.currentTime = 3;
  p.w.mtrSchedule();
  const future = clicks.filter(c => c.when > ctx.currentTime);
  assert.ok(future.length > 0, 'на момент стопа есть поставленные будущие щелчки');
  p.w.mtrStop();
  assert.ok(future.every(c => c.stopped), '«Стоп» остановил все будущие щелчки');
  const count = clicks.length;
  for (let t = 3; t < 9; t += 0.02) { ctx.currentTime = t; p.w.mtrSchedule(); }
  assert.equal(clicks.length, count, 'после «Стоп» новых щелчков нет');
});

test('смена темпа останавливает старые щелчки до старта новых', () => {
  const p = practice({ [PRKEY]: prStateRaw([OLD_SONG], [OLD_SECTION], [OLD_GOAL]) });
  const ctx = p.w.getCtx();
  ctx.currentTime = 0;
  const clicks = [];
  p.w.metroClick = (when) => {
    const c = { when, stopped: false };
    clicks.push(c);
    return () => { c.stopped = true; };
  };
  p.w.mtrSet('s1', { bpm: 40 });
  p.w.mtrStart('s1');
  assert.ok(clicks.length >= 1);
  const old = clicks[clicks.length - 1];
  p.w.mtrSet('s1', { bpm: 120 });
  assert.equal(old.stopped, true, 'щелчок старого темпа погашен при смене темпа');
  assert.equal(p.val('mtr').running, true, 'метроном продолжает играть на новом темпе');
});

test('metroClick регистрируется в activeStops и снимается по стопу', () => {
  const { w, val } = open();
  const ctx = w.getCtx();
  ctx.currentTime = 0;
  const stop = w.metroClick(1, false);
  assert.ok(val('activeStops').has(stop), 'щелчок попал в activeStops');
  stop();
  assert.equal(val('activeStops').has(stop), false, 'после стопа снят с учёта');
});

test('смена инструмента останавливает метроном прежней песни, у барабанов есть блок', () => {
  const songs = [
    { id: 's1', title: 'Гитара 1', instrument: 'guitar', archived: false },
    { id: 's3', title: 'Барабаны', instrument: 'drums', archived: false },
  ];
  const sections = songs.map((s, i) => ({ id: 'sec' + i, songId: s.id, label: 'Целиком', whole: true }));
  const goals = songs.map((s, i) => ({ id: 'g' + i, instrument: s.instrument, sectionId: 'sec' + i,
    action: 'Сыграть целиком', kind: 'practice', dueDate: null, stage: 'start', status: 'active', helperSongIds: [] }));
  const p = practice({ [PRKEY]: prStateRaw(songs, sections, goals) });
  p.click('Старт');
  assert.equal(p.val('mtr').running, true);
  p.click('🥁 Барабаны');
  assert.equal(p.val('mtr').running, false, 'смена инструмента погасила метроном прежней песни');
  assert.ok(p.d.querySelector('#prPanel .pr-metro[data-song="s3"]'), 'у барабанов есть блок метронома');
  assert.equal([...p.d.querySelectorAll('#prPanel button')].some(b => b.textContent.trim() === 'Стоп'), false,
    'скрытого «Стоп» прежней песни на экране нет');
});
