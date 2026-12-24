const { Estimator, VolumeAnalyzer, StallDetector, SEED_EXERCISES, MUSCLES } = require('../src/core.js');

let pass = 0, fail = 0;
const near = (a, b, tol = 0.01) => Math.abs(a - b) < tol;

function t(name, fn) {
  try { fn(); console.log('  ok   ' + name); pass++; }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + e.message); fail++; }
}
function eq(a, b, msg) { if (a !== b) throw new Error((msg || '') + ` expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function approx(a, b, msg, tol) { if (!near(a, b, tol === undefined ? 0.01 : tol)) throw new Error((msg || '') + ` expected ~${b}, got ${a}`); }

console.log('\n== Estimator: formula arithmetic ==');

t('Epley 100x5 = 116.667', () => approx(Estimator.estimate(100, 5, 'isolation').epley, 116.6667));
t('Brzycki 100x5 = 112.5', () => approx(Estimator.estimate(100, 5, 'isolation').brzycki, 112.5));
t('Marzagao 100x5 = 117.52 (посчитано вручную по формуле препринта)', () => {
  // k(100) = -2.55 + 4.58*ln(100) = 18.539 ; (5-1)^0.85 = 3.2482
  // 1RM = 100 * (1 + 3.2482/18.539) = 117.52
  approx(Estimator.estimate(100, 5, 'isolation').marzagao, 117.518, 0.01);
});
t('точка = медиана трёх формул = 116.667 (Эпли посередине)', () =>
  approx(Estimator.estimate(100, 5, 'isolation').point, 116.6667));
t('полоса = от Бжицки до Марзагао = 5.02', () =>
  approx(Estimator.estimate(100, 5, 'isolation').spread, 5.018, 0.01));
t('используются все три формулы', () =>
  eq(Estimator.estimate(100, 5, 'isolation').formulasUsed, 3));
t('low/high bracket the mean', () => {
  const e = Estimator.estimate(100, 5, 'isolation');
  if (!(e.low < e.mean && e.mean < e.high)) throw new Error('band does not bracket mean');
});

t('r=1 returns weight exactly on BOTH formulas (Epley special-cased)', () => {
  const e = Estimator.estimate(140, 1, 'isolation');
  approx(e.epley, 140, 'epley'); approx(e.brzycki, 140, 'brzycki'); approx(e.spread, 0, 'spread');
});

t('Brzycki pole at r=37 yields null; Эпли и Марзагао продолжают работать', () => {
  const e = Estimator.estimate(100, 40, 'isolation');
  eq(e.brzycki, null, 'brzycki');
  approx(e.epley, 233.3333, 'epley');
  eq(e.formulasUsed, 2, 'должно остаться две формулы');
  // Медиана двух = их среднее
  approx(e.point, (e.epley + e.marzagao) / 2, 'point');
});

t('invalid inputs return null', () => {
  eq(Estimator.estimate(0, 5, 'isolation'), null, 'zero weight');
  eq(Estimator.estimate(100, 0, 'isolation'), null, 'zero reps');
  eq(Estimator.estimate(100, -3, 'isolation'), null, 'negative reps');
  eq(Estimator.estimate('abc', 5, 'isolation'), null, 'non-numeric');
});

console.log('\n== Estimator: confidence gating ==');

t('r=1 -> measured', () => eq(Estimator.estimate(100, 1, 'isolation').confidence, 'measured'));
t('r=5 -> good', () => eq(Estimator.estimate(100, 5, 'isolation').confidence, 'good'));
t('r=10 -> good (upper boundary of validated range)', () => eq(Estimator.estimate(100, 10, 'isolation').confidence, 'good'));
t('r=11 -> low (first rep past validation)', () => eq(Estimator.estimate(100, 11, 'isolation').confidence, 'low'));
t('r=15 -> low', () => eq(Estimator.estimate(100, 15, 'isolation').confidence, 'low'));
t('r=16 -> unreliable', () => eq(Estimator.estimate(100, 16, 'isolation').confidence, 'unreliable'));

t('squat pattern demotes good -> low', () => {
  const e = Estimator.estimate(100, 5, 'squat');
  eq(e.confidence, 'low');
  if (!e.reasons.some(r => /DiStasio/.test(r))) throw new Error('missing squat citation in reasons');
});
t('squat pattern does NOT demote a measured single', () => eq(Estimator.estimate(200, 1, 'squat').confidence, 'measured'));
t('squat pattern at r=20 stays unreliable', () => eq(Estimator.estimate(100, 20, 'squat').confidence, 'unreliable'));
t('good estimate carries no warning reasons', () => eq(Estimator.estimate(100, 5, 'isolation').reasons.length, 0));

console.log('\n== Estimator: bestSet ranking ==');

t('picks the higher e1RM among two good sets', () => {
  const b = Estimator.bestSet([{ weight: 100, reps: 5 }, { weight: 110, reps: 3 }], 'isolation');
  eq(b.set.weight, 110);
  // Бжицки 116.471 < Марзагао 120.448 < Эпли 121.000 -> медиана = Марзагао
  approx(b.est.point, 120.448, 'медиана', 0.01);
});

t('prefers a usable estimate over a higher unreliable one', () => {
  // 50x25 means out at ~120.8 (higher) but is unreliable; 100x5 at 114.6 is good.
  const b = Estimator.bestSet([{ weight: 50, reps: 25 }, { weight: 100, reps: 5 }], 'isolation');
  eq(b.set.weight, 100, 'should reject the unreliable higher estimate');
});

t('falls back to an unreliable set when nothing better exists', () => {
  const b = Estimator.bestSet([{ weight: 50, reps: 25 }], 'isolation');
  eq(b.set.weight, 50); eq(b.est.confidence, 'unreliable');
});

t('empty / all-invalid set list returns null', () => {
  eq(Estimator.bestSet([], 'isolation'), null);
  eq(Estimator.bestSet([{ weight: 0, reps: 0 }], 'isolation'), null);
});

console.log('\n== VolumeAnalyzer: week bucketing ==');

t('Thu 2026-07-30 anchors to Mon 2026-07-27', () => eq(VolumeAnalyzer.weekStart('2026-07-30'), '2026-07-27'));
t('a Monday anchors to itself', () => eq(VolumeAnalyzer.weekStart('2026-07-27'), '2026-07-27'));
t('a Sunday anchors back to the prior Monday', () => eq(VolumeAnalyzer.weekStart('2026-07-26'), '2026-07-20'));
t('week bucketing crosses a month boundary correctly', () => eq(VolumeAnalyzer.weekStart('2026-08-02'), '2026-07-27'));

console.log('\n== VolumeAnalyzer: fractional set counting ==');

const sessions = [{
  id: 's1', date: '2026-07-30',
  entries: [
    { exerciseId: 'bench', sets: [{ weight: 100, reps: 5 }, { weight: 100, reps: 5 }, { weight: 100, reps: 5 }] },
    { exerciseId: 'ohp',   sets: [{ weight: 60, reps: 8 }, { weight: 60, reps: 8 }] }
  ]
}];
const wv = VolumeAnalyzer.weeklyVolume(sessions, SEED_EXERCISES);

t('direct chest volume = 3 sets x 1.0', () => approx(wv['2026-07-27'].chest, 3));
t('delts accumulate across lifts: bench 3x0.5 + ohp 2x1.0 = 3.5', () => approx(wv['2026-07-27'].delts, 3.5));
t('triceps as indirect only: 3x0.5 + 2x0.5 = 2.5', () => approx(wv['2026-07-27'].triceps, 2.5));
t('core from ohp only = 1.0', () => approx(wv['2026-07-27'].core, 1));
t('untouched muscles are absent, not zero-filled', () => eq(wv['2026-07-27'].quads, undefined));

t('unknown exerciseId is skipped, not counted', () => {
  const v = VolumeAnalyzer.weeklyVolume(
    [{ date: '2026-07-30', entries: [{ exerciseId: 'nope', sets: [{ weight: 1, reps: 1 }] }] }], SEED_EXERCISES);
  eq(Object.keys(v['2026-07-27']).length, 0);
});

t('tonnage = 3x100x5 + 2x60x8 = 2460', () => approx(VolumeAnalyzer.sessionTonnage(sessions[0]), 2460));

console.log('\n== VolumeAnalyzer: dose-response regimes ==');

t('0 sets -> none',              () => eq(VolumeAnalyzer.regime(0).key, 'none'));
t('3 sets -> minimal',           () => eq(VolumeAnalyzer.regime(3).key, 'minimal'));
t('4 sets -> steep (min dose)',  () => eq(VolumeAnalyzer.regime(4).key, 'steep'));
t('10 sets -> steep',            () => eq(VolumeAnalyzer.regime(10).key, 'steep'));
t('11 sets -> diminishing',      () => eq(VolumeAnalyzer.regime(11).key, 'diminishing'));
t('20 sets -> diminishing',      () => eq(VolumeAnalyzer.regime(20).key, 'diminishing'));
t('25 sets -> flat, NOT an overreaching alarm', () => {
  const r = VolumeAnalyzer.regime(25);
  eq(r.key, 'flat');
  if (/вред|перетрен|превыш|слишком|сократ|снизь/i.test(r.note))
    throw new Error('regime note implies an unsupported MRV ceiling: ' + r.note);
});
t('every regime label and note is Russian (no latin words leaked)', () => {
  for (const n of [0, 3, 7, 15, 25]) {
    const r = VolumeAnalyzer.regime(n);
    if (/[A-Za-z]{3,}/.test(r.label + ' ' + r.note))
      throw new Error(`untranslated text at ${n} sets: ${r.label} / ${r.note}`);
  }
});
t('every confidence label is Russian', () => {
  for (const [reps, pat] of [[1, 'isolation'], [5, 'isolation'], [12, 'isolation'], [20, 'isolation'], [5, 'squat']]) {
    const e = Estimator.estimate(100, reps, pat);
    if (/[A-Za-z]{3,}/.test(e.confidenceLabel)) throw new Error('untranslated label: ' + e.confidenceLabel);
    // "DiStasio" is a cited surname and is allowed inside reasons.
    const stripped = e.reasons.join(' ').replace(/DiStasio/g, '');
    if (/[A-Za-z]{3,}/.test(stripped)) throw new Error('untranslated reason: ' + stripped);
  }
});
t('all seeded exercise and muscle names are Russian', () => {
  for (const e of SEED_EXERCISES)
    if (/[A-Za-z]{2,}/.test(e.name)) throw new Error('untranslated exercise: ' + e.name);
  for (const m of MUSCLES)
    if (/[A-Za-z]{2,}/.test(m.label)) throw new Error('untranslated muscle: ' + m.label);
});

console.log('\n== Estimator v2: третья формула и единицы ==');

t('единицы не влияют на результат: кг и фунты дают один и тот же максимум', () => {
  const kg = Estimator.estimate(100, 5, 'horizontal-push', { unit: 'kg' });
  const lb = Estimator.estimate(100 / 0.45359237, 5, 'horizontal-push', { unit: 'lb' });
  approx(kg.point, lb.point * 0.45359237, 'конвертация', 1e-9);
});

t('без нормализации ln(w) сломал бы Марзагао — проверяем, что этого не происходит', () => {
  // Наивный вызов «как есть» в фунтах дал бы другой ответ.
  const naive = 220.46 * (1 + Math.pow(4, 0.85) / Math.max(0.5, -2.55 + 4.58 * Math.log(220.46)));
  const correct = Estimator.estimate(220.46, 5, 'horizontal-push', { unit: 'lb' }).marzagao;
  if (Math.abs(naive - correct) < 0.5) throw new Error('нормализация единиц не применяется');
});

t('ограничитель k >= 0.5 не даёт формуле взорваться на сверхлёгких весах', () => {
  for (const w of [0.5, 1, 1.5, 1.74, 1.75, 2]) {
    const e = Estimator.estimate(w, 10, 'isolation');
    if (!Number.isFinite(e.marzagao) || e.marzagao <= 0)
      throw new Error(`w=${w}: получено ${e.marzagao}`);
    if (e.marzagao < w) throw new Error(`w=${w}: максимум ниже рабочего веса`);
  }
});

t('на упражнениях с весом тела Марзагао не применяется', () => {
  const e = Estimator.estimate(20, 8, 'vertical-pull', { bodyweight: true });
  eq(e.marzagao, null);
  eq(e.formulasUsed, 2);
  if (!e.reasons.some(r => /вес(ом)? тела/i.test(r))) throw new Error('нет оговорки про вес тела');
});

t('упражнения на время не оцениваются вовсе', () =>
  eq(Estimator.estimate(0, 60, 'isolation', { estimable: false }), null));

t('на базовых движениях третья формула почти не сдвигает точку', () => {
  for (const [w, r] of [[100, 5], [140, 5], [180, 3]]) {
    const e = Estimator.estimate(w, r, 'hinge');
    if (e.spreadPct > 6) throw new Error(`${w}x${r}: расхождение ${e.spreadPct.toFixed(1)} %`);
  }
});

t('на лёгкой изоляции расхождение велико и понижает уверенность', () => {
  const e = Estimator.estimate(10, 12, 'isolation');
  if (e.spreadPct < 25) throw new Error('ожидалось большое расхождение, получено ' + e.spreadPct.toFixed(1));
  eq(e.confidence, 'unreliable', 'должна сработать демотация по расхождению');
  if (!e.reasons.some(r => /расходятся/.test(r))) throw new Error('нет пояснения про расхождение формул');
});

t('одноповторный максимум не демотируется расхождением (расхождения нет)', () => {
  const e = Estimator.estimate(150, 1, 'squat');
  eq(e.spread, 0); eq(e.confidence, 'measured');
});

console.log('\n== Exercise catalogue integrity ==');

t('catalogue is substantially larger than the original 17', () => {
  if (SEED_EXERCISES.length < 50) throw new Error('only ' + SEED_EXERCISES.length + ' exercises');
});

t('names contain no latin lookalike characters (C vs С, T vs Т)', () => {
  // Cyrillic А, В, Е, К, М, Н, О, Р, С, Т, У, Х render identically to latin.
  // A single stray latin glyph would be invisible but would break search and sorting.
  for (const e of SEED_EXERCISES) {
    const bad = e.name.match(/[^Ѐ-ӿ\s\-0-9]/g);
    if (bad) throw new Error(`«${e.name}» contains non-Cyrillic: ${JSON.stringify(bad)}`);
  }
});

t('every exercise id is unique', () => {
  const ids = SEED_EXERCISES.map(e => e.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  eq(dupes.length, 0, 'duplicate ids: ' + dupes.join(', '));
});

t('ids that pre-date v2 are preserved so session history survives', () => {
  // These were referenced by sessions logged under schema v1.
  for (const id of ['back-squat', 'front-squat', 'leg-press', 'deadlift', 'rdl', 'leg-curl',
                    'bench', 'incline-bench', 'ohp', 'dip', 'barbell-row', 'pullup',
                    'lat-pulldown', 'curl', 'pushdown', 'lateral-raise', 'calf-raise'])
    if (!SEED_EXERCISES.some(e => e.id === id)) throw new Error('v1 id dropped: ' + id);
});

t('every exercise declares a group and a pattern', () => {
  for (const e of SEED_EXERCISES) {
    if (!e.group) throw new Error('no group: ' + e.name);
    if (!e.pattern) throw new Error('no pattern: ' + e.name);
  }
});

t('contributions reference only known muscles, weighted 0.5 or 1.0', () => {
  const known = new Set(MUSCLES.map(m => m.id));
  for (const e of SEED_EXERCISES) {
    const entries = Object.entries(e.contributions || {});
    if (!entries.length) throw new Error('no contributions: ' + e.name);
    for (const [m, w] of entries) {
      if (!known.has(m)) throw new Error(`${e.name}: unknown muscle «${m}»`);
      if (w !== 0.5 && w !== 1.0) throw new Error(`${e.name}: weight ${w} is neither direct nor indirect`);
    }
  }
});

t('every exercise has at least one direct (1.0) muscle', () => {
  for (const e of SEED_EXERCISES)
    if (!Object.values(e.contributions).includes(1.0))
      throw new Error('no primary mover: ' + e.name);
});

t('every muscle group is trainable by at least one exercise', () => {
  for (const m of MUSCLES) {
    const direct = SEED_EXERCISES.filter(e => e.contributions[m.id] === 1.0);
    if (!direct.length) throw new Error('no direct exercise for ' + m.label);
  }
});

t('squat demotion keys off pattern, and squat-pattern lifts exist', () => {
  const squats = SEED_EXERCISES.filter(e => e.pattern === 'squat');
  if (squats.length < 3) throw new Error('expected several squat-pattern lifts');
  eq(Estimator.estimate(100, 5, squats[0].pattern).confidence, 'low');
});

console.log('\n== StallDetector ==');

const mk = (date, w, r) => ({ date, entries: [{ exerciseId: 'bench', sets: [{ weight: w, reps: r }] }] });

t('flags a genuine plateau', () => {
  const s = [mk('2026-06-01', 100, 5), mk('2026-06-08', 102, 5), mk('2026-06-15', 102, 5),
             mk('2026-06-22', 102, 5), mk('2026-06-29', 102, 5), mk('2026-07-06', 102, 5)];
  const pts = StallDetector.series(s, 'bench', 'horizontal-push');
  eq(pts.length, 6, 'series length');
  eq(StallDetector.isStalled(pts).stalled, true);
});

t('does not flag steady progression', () => {
  const s = [mk('2026-06-01', 100, 5), mk('2026-06-08', 102, 5), mk('2026-06-15', 105, 5),
             mk('2026-06-22', 107, 5), mk('2026-06-29', 110, 5), mk('2026-07-06', 112, 5)];
  const pts = StallDetector.series(s, 'bench', 'horizontal-push');
  const r = StallDetector.isStalled(pts);
  eq(r.stalled, false);
  if (!(r.gainPct > 1.5)) throw new Error('expected gain above the noise floor, got ' + r.gainPct);
});

t('abstains when data is too sparse', () => {
  const pts = StallDetector.series([mk('2026-06-01', 100, 5), mk('2026-06-08', 102, 5)], 'bench', 'horizontal-push');
  const r = StallDetector.isStalled(pts);
  eq(r.stalled, false);
  if (!/недостаточно точек/.test(r.reason)) throw new Error('expected an abstention reason, got: ' + r.reason);
});

t('series is chronologically sorted regardless of input order', () => {
  const pts = StallDetector.series([mk('2026-07-06', 110, 5), mk('2026-06-01', 100, 5)], 'bench', 'horizontal-push');
  eq(pts[0].date, '2026-06-01');
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
