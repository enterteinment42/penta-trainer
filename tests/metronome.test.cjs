// Тесты метронома (план PRACTICE-OS, Ч12): чистый тайминг из настоящего index.html.
// Никакой сети и звука: проверяем только арифметику щелчков.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function open() {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(HTML, {
    url: 'https://penta.test/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const fixed = new Date(2026, 11, 23, 12).getTime();
      const D = w.Date;
      w.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(fixed); } static now() { return fixed; } };
      w.URL.createObjectURL = () => 'blob:test';
      w.URL.revokeObjectURL = () => {};
    },
  });
  const w = dom.window;
  // const-объявления скрипта живут в лексической области окна, а не в его свойствах
  const val = name => w.eval(name);
  return { w, errors, val };
}

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} ≠ ${b}`);

test('режимы: четыре штуки, метки и длины цикла как в требовании', () => {
  const { val, errors } = open();
  const modes = val('MTR_MODES');
  assert.deepEqual(modes.map(m => m.id), ['none', '3-1', '2-2', '1-3']);
  assert.deepEqual(modes.map(m => m.label),
    ['Без пропаданий', '3 такта звучит, 1 молчит', '2 такта звучит, 2 молчит', '1 такт звучит, 3 молчит']);
  assert.deepEqual(modes.map(m => [m.sound, m.silent]), [[4, 0], [3, 1], [2, 2], [1, 3]]);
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
  assert.deepEqual(clicks.map(c => c.bar), [5, 5, 5, 5, 6, 6, 6, 6]);
  clicks.forEach((c, i) => near(c.time, ((5 * 4) + i) * beat, 'абсолютное время'));
  const shifted = w.mtrClickTimes(bpm, 'none', 0, 1);
  near(shifted[0].time, 0, 'нулевой такт начинается с 0');
  const silentBar = w.mtrClickTimes(bpm, '3-1', 3, 1);
  assert.deepEqual(silentBar, [], 'тихий такт не даёт щелчков');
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
        if (prevSilent) {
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
