/* Тесты правил диагностики.
   Для каждого правила проверяется И срабатывание на своём сценарии,
   И молчание на чужом — иначе правило, срабатывающее всегда,
   выглядело бы «работающим». */
const { SEED_EXERCISES, Estimator } = require('../src/core.js');
const { Diagnostics, EVIDENCE, EXPERIENCE_LEVELS } = require('../src/evidence.js');

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); console.log('  ok   ' + n); pass++; }
  catch (e) { console.log('  FAIL ' + n + '\n       ' + e.message); fail++; } };
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m || ''} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

const NOW = '2026-08-04';
// Локальное форматирование: toISOString() переводит в UTC и при ненулевом
// смещении часового пояса сдвигает дату на сутки, ломая расчёт «сколько дней назад».
const iso = d => {
  const x = new Date(NOW + 'T00:00:00');
  x.setDate(x.getDate() - d);
  const p = n => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
};
const S = (dayAgo, entries) => ({ id: 's' + dayAgo + Math.random(), date: iso(dayAgo), entries });
const set = (w, r, rpe) => (rpe ? { weight: w, reps: r, rpe } : { weight: w, reps: r });

const run = (sessions, profile) => Diagnostics.run({
  sessions, exercises: SEED_EXERCISES,
  profile: profile || { experience: 'intermediate', goal: 'hypertrophy' },
  unit: 'kg', now: NOW
});
const ids = res => res.findings.map(f => f.id);
const has = (res, id) => ids(res).some(x => x === id || x.startsWith(id + ':'));
const find = (res, id) => res.findings.find(f => f.id === id || f.id.startsWith(id + ':'));

/* Сбалансированная база, на которой большинство правил должны молчать. */
function balanced() {
  const s = [];
  for (let w = 0; w < 4; w++) {
    s.push(S(w * 7 + 1, [
      { exerciseId: 'bench', sets: [set(100, 5, 8), set(100, 6, 8), set(95, 8, 8), set(95, 8, 8)] },
      { exerciseId: 'barbell-row', sets: [set(80, 8, 8), set(80, 10, 8), set(75, 12, 8), set(75, 12, 8)] },
      { exerciseId: 'lateral-raise', sets: [set(12, 15, 8), set(12, 14, 8), set(12, 14, 8), set(12, 14, 8)] },
      { exerciseId: 'curl', sets: [set(30, 10, 8), set(30, 12, 8), set(30, 12, 8), set(30, 12, 8)] }
    ]));
    s.push(S(w * 7 + 4, [
      { exerciseId: 'back-squat', sets: [set(140, 5, 8), set(140, 6, 8), set(130, 8, 8), set(130, 8, 8)] },
      { exerciseId: 'rdl', sets: [set(100, 8, 8), set(100, 10, 8), set(100, 10, 8)] },
      { exerciseId: 'leg-curl', sets: [set(50, 12, 8), set(50, 12, 8), set(50, 12, 8)] },
      { exerciseId: 'ohp', sets: [set(55, 6, 8), set(55, 7, 8), set(50, 10, 8)] },
      { exerciseId: 'calf-raise', sets: [set(80, 12, 8), set(80, 15, 8), set(80, 15, 8), set(80, 15, 8)] }
    ]));
  }
  return s;
}

console.log('\n== Нормировка объёма ==');

t('недельный объём нормируется на длину окна, а не на число бакетов', () => {
  // 4 подхода жима в неделю на протяжении 4 недель -> ровно 4.0 на грудь.
  const res = run(balanced());
  const chest = res.context.avgVolume.chest;
  if (Math.abs(chest - 4) > 0.01)
    throw new Error(`ожидалось 4.0, получено ${chest.toFixed(2)} — похоже, делим на число понедельничных бакетов`);
});

console.log('\n== Каждое правило: срабатывает на своём ==');

t('перекос жим/тяга', () => {
  const s = [];
  for (let w = 0; w < 4; w++) s.push(S(w * 7 + 1, [
    { exerciseId: 'bench', sets: Array(5).fill(0).map(() => set(100, 5, 8)) },
    { exerciseId: 'incline-bench', sets: Array(4).fill(0).map(() => set(70, 8, 8)) }
  ]));
  const r = run(s);
  ok(has(r, 'push-pull-imbalance'), ids(r).join(', '));
  eq(find(r, 'push-pull-imbalance').severity, 'warn');
});

t('перекос квадрицепс/бицепс бедра', () => {
  const s = [];
  for (let w = 0; w < 4; w++) s.push(S(w * 7 + 1, [
    { exerciseId: 'leg-extension', sets: Array(8).fill(0).map(() => set(60, 12, 8)) },
    { exerciseId: 'leg-curl', sets: [set(50, 12, 8)] }
  ]));
  ok(has(run(s), 'quad-ham-imbalance'));
});

t('заброшенные группы сворачиваются в ОДНУ находку, а не в десять', () => {
  const s = [S(60, [{ exerciseId: 'bench', sets: [set(100, 5, 8)] }, { exerciseId: 'back-squat', sets: [set(140, 5, 8)] }]),
             S(55, [{ exerciseId: 'bench', sets: [set(100, 5, 8)] }])];
  const r = run(s);
  const dropped = r.findings.filter(f => f.id === 'muscles-dropped');
  eq(dropped.length, 1, 'должна быть ровно одна свёрнутая находка');
  ok(dropped[0].numbers.muscles.length > 1, 'внутри должен быть список групп');
});

t('усилие не записывается', () => {
  const s = [];
  for (let w = 0; w < 4; w++) s.push(S(w * 7 + 1, [
    { exerciseId: 'bench', sets: Array(5).fill(0).map(() => set(100, 5)) },
    { exerciseId: 'barbell-row', sets: Array(5).fill(0).map(() => set(80, 8)) }
  ]));
  const f = find(run(s), 'no-effort-data');
  ok(f, 'правило не сработало');
  eq(f.evidenceId, 'autoregulation');
});

t('постоянная работа в отказ', () => {
  const s = [];
  for (let w = 0; w < 4; w++) s.push(S(w * 7 + 1, [
    { exerciseId: 'bench', sets: Array(4).fill(0).map(() => set(100, 5, 10)) },
    { exerciseId: 'barbell-row', sets: Array(4).fill(0).map(() => set(80, 8, 10)) }
  ]));
  ok(has(run(s), 'always-failure'));
});

t('далеко от отказа при малом объёме', () => {
  const s = [];
  for (let w = 0; w < 4; w++) s.push(S(w * 7 + 1, [
    { exerciseId: 'bench', sets: Array(5).fill(0).map(() => set(60, 5, 6)) },
    { exerciseId: 'barbell-row', sets: Array(5).fill(0).map(() => set(50, 8, 6)) }
  ]));
  ok(has(run(s), 'far-from-failure'));
});

t('плато при НИЗКОМ объёме -> дефицит стимула', () => {
  const s = [];
  for (let w = 0; w < 8; w++) s.push(S((7 - w) * 7 + 1, [{ exerciseId: 'bench', sets: [set(100, 5, 7)] }]));
  const f = find(run(s), 'stall-low-volume');
  ok(f, 'не сработало: ' + ids(run(s)).join(', '));
  eq(f.severity, 'high');
  eq(f.evidenceId, 'volume-dose');
});

t('плато при ВЫСОКОМ объёме и усилии -> утомление, и это ДРУГАЯ находка', () => {
  const s = [];
  for (let w = 0; w < 8; w++) s.push(S((7 - w) * 7 + 1, [
    { exerciseId: 'bench', sets: Array(8).fill(0).map(() => set(100, 5, 9.5)) },
    { exerciseId: 'db-bench', sets: Array(6).fill(0).map(() => set(40, 10, 9.5)) }
  ]));
  const r = run(s);
  ok(has(r, 'stall-fatigue'), ids(r).join(', '));
  ok(!has(r, 'stall-low-volume'), 'две противоположные причины не должны срабатывать одновременно');
  eq(find(r, 'stall-fatigue').evidenceId, 'deload');
});

t('скачок веса за одну сессию', () => {
  const s = [S(21, [{ exerciseId: 'bench', sets: [set(100, 5, 8)] }]),
             S(14, [{ exerciseId: 'bench', sets: [set(130, 5, 8)] }])];
  const f = find(run(s), 'load-jump');
  ok(f, 'не сработало');
  eq(f.numbers.jumpPct, 30);
});

t('неправдоподобный темп зависит от указанного стажа', () => {
  const s = [];
  // ~2.6 %/мес: за потолком опытного (0.5×3=1.5), но внутри нормы новичка (4×3=12).
  for (let w = 0; w < 6; w++) s.push(S((5 - w) * 7 + 1, [{ exerciseId: 'bench', sets: [set(100 + w * 0.6, 5, 8)] }]));
  ok(has(run(s, { experience: 'advanced', goal: 'strength' }), 'implausible-progress'),
     'для опытного такой темп обязан быть отмечен');
  ok(!has(run(s, { experience: 'novice', goal: 'strength' }), 'implausible-progress'),
     'для новичка такой темп нормален и отмечаться НЕ должен');
});

t('перерыв в тренировках', () => {
  const f = find(run([S(40, [{ exerciseId: 'bench', sets: [set(100, 5, 8)] }])]), 'training-gap');
  ok(f); eq(f.numbers.days, 40);
});

t('однообразный диапазон повторов — только к сведению, не замечание', () => {
  const s = [];
  for (let w = 0; w < 4; w++) s.push(S(w * 7 + 1, [
    { exerciseId: 'bench', sets: Array(5).fill(0).map(() => set(100, 5, 8)) },
    { exerciseId: 'barbell-row', sets: Array(5).fill(0).map(() => set(80, 5, 8)) }
  ]));
  const f = find(run(s), 'narrow-rep-range');
  ok(f, 'не сработало');
  eq(f.severity, 'info', 'для гипертрофии 5–30 эквивалентны — это НЕ ошибка');
});

t('весь объём мышцы в один день — info со ссылкой на нейтральность частоты', () => {
  const s = [];
  for (let w = 0; w < 4; w++) s.push(S(w * 7 + 1, [
    { exerciseId: 'bench', sets: Array(13).fill(0).map(() => set(100, 5, 8)) },
    { exerciseId: 'barbell-row', sets: Array(13).fill(0).map(() => set(80, 8, 8)) }
  ]));
  const f = find(run(s), 'volume-concentration');
  ok(f, 'не сработало');
  eq(f.severity, 'info');
  eq(f.evidenceId, 'frequency-neutral');
});

console.log('\n== Каждое правило: молчит на чужом ==');

t('сбалансированный план не даёт находок важности high', () => {
  const r = run(balanced());
  const high = r.findings.filter(f => f.severity === 'high');
  eq(high.length, 0, 'ложные срабатывания: ' + high.map(f => f.id).join(', '));
});

t('сбалансированный план не даёт перекосов и работы в отказ', () => {
  const r = run(balanced());
  for (const id of ['push-pull-imbalance', 'quad-ham-imbalance', 'always-failure',
                    'far-from-failure', 'no-effort-data', 'muscles-dropped', 'training-gap'])
    ok(!has(r, id), 'ложное срабатывание: ' + id);
});

t('пустые данные не роняют диагностику', () => {
  const r = run([]);
  ok(Array.isArray(r.findings));
});

t('мусорные данные не роняют диагностику', () => {
  const r = run([{ date: 'не-дата', entries: null }, { date: '2026-07-01' },
                 { date: '2026-07-02', entries: [{ exerciseId: 'нет-такого', sets: [{ weight: 'x', reps: null }] }] }]);
  ok(Array.isArray(r.findings));
});

console.log('\n== Целостность связей с доказательной базой ==');

t('каждое правило ссылается на существующую запись базы', () => {
  const mk = f => { const s = []; for (let w = 0; w < 8; w++) s.push(S((7 - w) * 7 + 1, f(w))); return s; };
  const scenarios = [
    balanced(),
    [S(40, [{ exerciseId: 'bench', sets: [set(100, 5)] }])],
    mk(() => [{ exerciseId: 'bench', sets: [set(100, 5, 10)] }]),
    mk(() => [{ exerciseId: 'bench', sets: Array(8).fill(0).map(() => set(100, 5, 9.5)) },
              { exerciseId: 'db-bench', sets: Array(6).fill(0).map(() => set(40, 10, 9.5)) }]),
    mk(() => [{ exerciseId: 'bench', sets: Array(6).fill(0).map(() => set(100, 5, 8)) },
              { exerciseId: 'barbell-row', sets: Array(6).fill(0).map(() => set(80, 5, 8)) }]),
    [S(21, [{ exerciseId: 'bench', sets: [set(100, 5, 8)] }]), S(14, [{ exerciseId: 'bench', sets: [set(140, 5, 8)] }])]
  ];
  const seen = new Set();
  for (const sc of scenarios) for (const f of run(sc).findings) {
    ok(EVIDENCE.findings[f.evidenceId], `${f.id} ссылается на несуществующее основание «${f.evidenceId}»`);
    seen.add(f.evidenceId);
  }
  ok(seen.size >= 4, 'сценарии задействовали слишком мало оснований');
});

t('у каждой находки есть числа, подтверждающие её', () => {
  for (const f of run(balanced()).findings)
    ok(f.numbers && Object.keys(f.numbers).length, f.id + ' без чисел');
});

t('вся доказательная база на русском и с оговорками', () => {
  for (const [id, f] of Object.entries(EVIDENCE.findings)) {
    const txt = f.claim + ' ' + f.detail + ' ' + f.caveat + ' ' + f.strength;
    // Разрешены: фамилии в цитатах, названия источников и математическая нотация.
    const latin = txt
      .replace(/DiStasio|Robinson|Refalo|Steele|Schoenfeld|Marzag[aã]o|Delphi|PeerJ|Barbell Medicine|Nuzzo/g, '')
      .replace(/\bln\b|\bES\b|\bU\b|\bn\b/g, '')
      .match(/[A-Za-z]{2,}/g);
    ok(!latin, `${id}: непереведённое ${JSON.stringify(latin)}`);
    ok(f.caveat && f.caveat.length > 20, id + ': оговорка обязательна');
    ok(f.url && /^https:/.test(f.url), id + ': нужен источник');
  }
});

t('уровни стажа не пересекаются и убывают', () => {
  const lv = [EXPERIENCE_LEVELS.novice, EXPERIENCE_LEVELS.intermediate, EXPERIENCE_LEVELS.advanced];
  for (let i = 1; i < lv.length; i++)
    ok(lv[i].monthlyGainPct[1] <= lv[i - 1].monthlyGainPct[0],
       `коридоры ${lv[i - 1].label} и ${lv[i].label} пересекаются`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
