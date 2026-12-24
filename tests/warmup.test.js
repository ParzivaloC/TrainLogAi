/* Тесты ядра дневника MVP:
   - разминочные подходы не попадают в объём, 1ПМ, тоннаж, диагностику и рекорды;
   - упражнения с весом тела сохраняются с нулевым отягощением;
   - личные рекорды считаются по рабочим подходам;
   - импорт очищает опасные id и мусор, миграция v5 -> v6 поднимает схему.
*/
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const say = (...a) => fs.writeSync(1, a.join(' ') + '\n');
let pass = 0, fail = 0;
const t = async (n, f) => {
  try { await f(); say('  ok   ' + n); pass++; }
  catch (e) { say('  FAIL ' + n + '\n       ' + e.message); fail++; }
};
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m || ''} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

const core = require('../src/domain/core.js');
const { SetRules, BackupValidator } = require('../src/domain/session.js');
const { PersonalRecords } = require('../src/domain/records.js');
const { Diagnostics } = require('../src/domain/evidence.js');
const { WorkoutStore } = require('../src/data/store.js');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'dist', 'trainlog.html'), 'utf8');

function boot(seed) {
  const vc = new VirtualConsole();
  const errs = [];
  vc.on('jsdomError', e => { if (!/not implemented/i.test(e.message)) errs.push(e.message); });
  const d = new JSDOM(HTML, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://localhost/', virtualConsole: vc,
    beforeParse(w) {
      w.Chart = class { constructor() {} destroy() {} };
      w.HTMLCanvasElement.prototype.getContext = () => ({});
      w.confirm = () => true;
      w.alert = m => { w.__alert = m; };
      w.cowork = { askClaude: async () => 'ответ', callMcpTool: async () => ({}) };
      if (seed) w.localStorage.setItem('trainlog.state', JSON.stringify(seed));
    }
  });
  const w = d.window, doc = w.document;
  return {
    w, doc, errs,
    $: s => doc.querySelector(s),
    click: el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })),
    setVal: (el, v, ev = 'change') => { el.value = v; el.dispatchEvent(new w.Event(ev, { bubbles: true })); },
    state: () => JSON.parse(w.localStorage.getItem('trainlog.state'))
  };
}
const ready = async w => {
  if (w.document.readyState !== 'complete')
    await new Promise(r => { w.addEventListener('load', r); setTimeout(r, 3000); });
  await new Promise(r => setTimeout(r, 80));
};
const tick = ms => new Promise(r => setTimeout(r, ms));
const exDef = id => core.SEED_EXERCISES.find(e => e.id === id);

setTimeout(() => { say('!! тест завис'); process.exit(2); }, 30000).unref();

(async () => {

  say('\n== Домен: разминка исключена из расчётов ==');

  {
    const sessions = [
      { date: '2026-03-02', entries: [{ exerciseId: 'bench', sets: [
        { weight: 60, reps: 10, warmup: true },
        { weight: 80, reps: 8, warmup: true },
        { weight: 100, reps: 5 },
        { weight: 100, reps: 5 }
      ] }] },
      { date: '2026-03-05', entries: [{ exerciseId: 'bench', sets: [
        { weight: 50, reps: 10, warmup: true }
      ] }] }
    ];

    await t('недельный объём считает только рабочие подходы', () => {
      const wv = core.VolumeAnalyzer.weeklyVolume(sessions, core.SEED_EXERCISES);
      eq(wv['2026-03-02'].chest, 2, 'chest');
      eq(wv['2026-03-02'].triceps, 1, 'triceps');
      eq(wv['2026-03-02'].delts, 1, 'delts');
    });

    await t('тоннаж сессии не включает разминку', () => {
      eq(core.VolumeAnalyzer.sessionTonnage(sessions[0]), 1000);
      eq(core.VolumeAnalyzer.sessionTonnage(sessions[1]), 0);
    });

    await t('лучший подход для 1ПМ не выбирает разминочный', () => {
      const def = exDef('bench');
      const best = core.Estimator.bestSet(sessions[0].entries[0].sets, def.pattern, { unit: 'kg' });
      ok(best, 'нет лучшего подхода');
      eq(best.set.weight, 100, 'выбран разминочный вес');
      eq(core.Estimator.bestSet([{ weight: 200, reps: 3, warmup: true }], def.pattern, { unit: 'kg' }), null);
    });

    await t('серия плато не строится по одной разминке', () => {
      const def = exDef('bench');
      const pts = core.StallDetector.series(sessions, 'bench', def, 'kg');
      eq(pts.length, 1, 'точек серии');
      eq(pts[0].set.weight, 100);
    });

    await t('диагностика видит только рабочие подходы', () => {
      const recent = [];
      for (let i = 0; i < 3; i++) recent.push({
        date: `2026-03-0${i + 2}`,
        entries: [{ exerciseId: 'bench', sets: [
          { weight: 60, reps: 10, warmup: true },
          { weight: 100, reps: 5, rpe: 8 },
          { weight: 100, reps: 5, rpe: 8 },
          { weight: 95, reps: 6, rpe: 8 }
        ] }]
      });
      const r = Diagnostics.run({ sessions: recent, exercises: core.SEED_EXERCISES,
        profile: { experience: 'intermediate', goal: 'both' }, unit: 'kg', now: '2026-03-10' });
      eq(r.errors.length, 0, JSON.stringify(r.errors));
      eq(r.context.recentSets.length, 9, 'рабочих подходов за 4 недели');
      ok(r.context.recentSets.every(s => !s.warmup), 'разминка просочилась в срез');
      ok(!r.findings.some(f => f.id === 'no-effort-data'), 'разминка без усилия создала ложную находку');
      // 3 рабочих подхода × 3 сессии = 9 за неделю, окно 4 недели → 9 / 4.
      nearVol(r.context.avgVolume.chest, 9 / 4, 'объём груди за неделю');
    });

    await t('рекорды не учитывают разминку', () => {
      const def = exDef('bench');
      const rec = PersonalRecords.bestForExercise(sessions, 'bench', def, 'kg');
      ok(rec, 'нет рекордов');
      eq(rec.weight.weight, 100, 'рекорд веса');
      eq(rec.weight.reps, 5);
      eq(rec.reps.reps, 5);
      eq(rec.setsCount, 2);
      ok(rec.e1rm && rec.e1rm.value > 100, 'нет оценки 1ПМ');
      const onlyWarm = [{ date: '2026-03-02', entries: [{ exerciseId: 'bench', sets: [{ weight: 120, reps: 3, warmup: true }] }] }];
      eq(PersonalRecords.bestForExercise(onlyWarm, 'bench', def, 'kg'), null);
    });
  }

  function nearVol(a, b, m) { if (Math.abs(a - b) > 1e-9) throw new Error(`${m}: expected ${b}, got ${a}`); }

  say('\n== Домен: вес тела, правила подхода, миграция v6 ==');

  await t('вес тела: ноль и пустой вес допустимы, отрицательный — нет', () => {
    const bw = exDef('pushup');
    ok(SetRules.isValid({ weight: 0, reps: 10 }, bw), '0 для веса тела');
    ok(SetRules.isValid({ weight: '', reps: 10 }, bw), 'пустой вес для веса тела');
    eq(SetRules.normalize({ weight: '', reps: 10 }, bw).weight, 0);
    ok(!SetRules.isValid({ weight: -1, reps: 10 }, bw), 'отрицательный вес');
    ok(!SetRules.isValid({ weight: 0, reps: 0 }, bw), 'ноль повторов');
    ok(!SetRules.isValid({ weight: 0, reps: 10 }, exDef('bench')), '0 для штанги недопустим');
    ok(!SetRules.isValid({ weight: '', reps: 10 }, exDef('bench')), 'пустой вес для штанги недопустим');
    const n = SetRules.normalize({ weight: 5, reps: 8, rpe: 9, warmup: true, hack: 1 }, bw);
    eq(JSON.stringify(n), JSON.stringify({ weight: 5, reps: 8, rpe: 9, warmup: true }));
  });

  await t('рекорды веса тела: повторы фиксируются, 1ПМ без внешнего веса не считается', () => {
    const bw = exDef('pushup');
    const sessions = [
      { date: '2026-03-02', entries: [{ exerciseId: 'pushup', sets: [{ weight: 0, reps: 12 }, { weight: 10, reps: 6 }, { weight: 20, reps: 3, warmup: true }] }] }
    ];
    const rec = PersonalRecords.bestForExercise(sessions, 'pushup', bw, 'kg');
    eq(rec.reps.reps, 12);
    eq(rec.weight.weight, 10);
    eq(rec.weight.reps, 6);
    ok(rec.e1rm && rec.e1rm.weight === 10, '1ПМ должен считаться по внешнему отягощению');
  });

  await t('миграция v5 -> v6: флаг warmup нормализован, шаблоны добавлены', () => {
    const raw = JSON.stringify({
      schemaVersion: 5, unit: 'kg',
      sessions: [{ id: 's1', date: '2026-03-02', entries: [{ exerciseId: 'bench', sets: [
        { weight: 100, reps: 5, warmup: 'yes' },
        { weight: 60, reps: 8, warmup: true }
      ] }] }]
    });
    let written = null;
    const store = new WorkoutStore({ read: () => raw, write: v => { written = v; } });
    store.init();
    eq(store.get().schemaVersion, 6);
    ok(Array.isArray(store.get().templates) && store.get().templates.length === 0);
    const sets = store.get().sessions[0].entries[0].sets;
    eq(sets[0].warmup, undefined, 'нестроковый флаг должен исчезнуть');
    eq(sets[1].warmup, true);
    eq(sets[0].weight, 100);
    store.save();
    ok(written && JSON.parse(written).schemaVersion === 6);
  });

  await t('валидатор резервной копии убирает опасные id и мусор', () => {
    let written = null;
    const store = new WorkoutStore({ read: () => null, write: v => { written = v; } });
    store.init();
    store.setApiKey('sk-local');
    const dirty = {
      schemaVersion: 5, unit: 'kg', apiKey: 'sk-evil',
      exercises: [
        { id: 'bench', name: 'Жим лёжа', group: 'Грудь', pattern: 'horizontal-push', contributions: { chest: 1, triceps: 0.5, delts: 0.5 } },
        { id: 'evil"><img src=x onerror=1>', name: 'Злое', contributions: { chest: 1 } },
        { id: 'no-contrib', name: 'Пустое', contributions: { chest: 9 } },
        { id: 'my-press', name: 'Мой жим', group: 'Грудь', pattern: 'horizontal-push', contributions: { chest: 1 }, custom: true, extra: 'x' }
      ],
      sessions: [
        { id: '"><script>alert(1)</script>', date: '2026-01-05', extra: 'мусор', entries: [
          { exerciseId: 'bench', sets: [
            { weight: 100, reps: 5, extra: 'x', rpe: 8 },
            { weight: -5, reps: 5 },
            { weight: 100, reps: 0 }
          ] },
          { exerciseId: '<img src=x>', sets: [{ weight: 50, reps: 5 }] }
        ] },
        { id: 'bad-date', date: 'не дата', entries: [{ exerciseId: 'bench', sets: [{ weight: 100, reps: 5 }] }] },
        { id: 'dup', date: '2026-01-06', entries: [{ exerciseId: 'my-press', sets: [{ weight: 40, reps: 8 }] }] },
        { id: 'dup', date: '2026-01-07', entries: [{ exerciseId: 'my-press', sets: [{ weight: 42.5, reps: 6, warmup: false }] }] }
      ],
      templates: [
        { id: 't1', name: 'День A', entries: [{ exerciseId: 'my-press', sets: [{ weight: 40, reps: 8 }] }, { exerciseId: 'нет-такого', sets: [{ weight: 10, reps: 1 }] }] },
        { id: 't2', name: 'Пустой', entries: [] }
      ]
    };
    store.replaceAll(dirty);
    const st = store.get();
    eq(st.apiKey, 'sk-local', 'чужой ключ не принимается');
    ok(!st.exercises.some(e => /[<>"]/.test(e.id)), 'опасный id упражнения остался');
    ok(st.exercises.some(e => e.id === 'bench'), 'bench потерян');
    ok(st.exercises.some(e => e.id === 'my-press' && e.extra === undefined), 'своё упражнение потеряно или не очищено');
    ok(!st.exercises.some(e => e.id === 'no-contrib'), 'упражнение без валидных мышц должно быть отброшено');
    eq(st.sessions.length, 3, 'сессий после очистки');
    const evil = st.sessions.find(s => s.date === '2026-01-05');
    ok(evil && !/[<>"]/.test(evil.id), 'опасный id сессии остался: ' + (evil && evil.id));
    eq(evil.extra, undefined, 'лишние поля сессии не сохраняются');
    eq(evil.entries.length, 1, 'запись с несуществующим упражнением должна исчезнуть');
    eq(JSON.stringify(evil.entries[0].sets), JSON.stringify([{ weight: 100, reps: 5, rpe: 8 }]));
    ok(!st.sessions.some(s => s.date === 'не дата'), 'сессия с невалидной датой осталась');
    const ids = st.sessions.map(s => s.id);
    eq(new Set(ids).size, ids.length, 'id сессий должны быть уникальны');
    eq(st.templates.length, 1, 'пустой шаблон отбрасывается');
    eq(st.templates[0].entries.length, 1, 'запись с неизвестным упражнением убирается из шаблона');
    eq(st.templates[0].entries[0].exerciseId, 'my-press');
    ok(written && JSON.parse(written).schemaVersion === 6);
  });

  say('\n== Интерфейс: разминка и вес тела ==');

  {
    const c = boot();
    await ready(c.w);
    c.setVal(c.$('#exercise-picker'), 'bench');
    c.click(c.$('#add-exercise'));
    // Подход 1 — разминочный: 80 × 10.
    const w0 = c.doc.querySelector('input[data-e="0"][data-s="0"][data-f="weight"]');
    const r0 = c.doc.querySelector('input[data-e="0"][data-s="0"][data-f="reps"]');
    c.setVal(w0, '80', 'input');
    c.setVal(r0, '10', 'input');
    const cb0 = c.doc.querySelector('input[data-e="0"][data-s="0"][data-f="warmup"]');
    ok(cb0, 'нет флажка разминки');
    const cellBefore = w0.closest('tr').children[4].textContent;
    ok(/кг/.test(cellBefore), 'до отметки 1ПМ должен считаться: ' + cellBefore);
    cb0.checked = true;
    cb0.dispatchEvent(new c.w.Event('input', { bubbles: true }));
    await t('разминочный подход помечается и не показывает 1ПМ', () => {
      eq(w0.closest('tr').children[4].textContent, '—');
      ok(w0.closest('tr').classList.contains('warmup-row'), 'строка не подсвечена');
    });

    // Подход 2 — рабочий: 100 × 5.
    c.click(c.doc.querySelector('[data-act="add-set"]'));
    const w1 = c.doc.querySelector('input[data-e="0"][data-s="1"][data-f="weight"]');
    const r1 = c.doc.querySelector('input[data-e="0"][data-s="1"][data-f="reps"]');
    const cb1 = c.doc.querySelector('input[data-e="0"][data-s="1"][data-f="warmup"]');
    cb1.checked = false;
    cb1.dispatchEvent(new c.w.Event('input', { bubbles: true }));
    c.setVal(w1, '100', 'input');
    c.setVal(r1, '5', 'input');
    c.click(c.$('#save-session'));

    await t('сессия сохраняет разминочный и рабочий подходы с флагом', () => {
      const st = c.state();
      eq(st.sessions.length, 1);
      const sets = st.sessions[0].entries[0].sets;
      eq(sets.length, 2);
      eq(JSON.stringify(sets[0]), JSON.stringify({ weight: 80, reps: 10, warmup: true }));
      eq(JSON.stringify(sets[1]), JSON.stringify({ weight: 100, reps: 5 }));
    });

    await t('тоннаж и список сессий не учитывают разминку', () => {
      const txt = c.$('#session-list').textContent;
      ok(/Жим лёжа ×1 \(\+1 разм\.\)/.test(txt), txt);
      ok(/500 кг всего/.test(txt), txt);
    });

    await t('личные рекорды строятся по рабочим подходам', () => {
      c.click(c.doc.querySelector('.tab[data-tab="progress"]'));
      const txt = c.$('#records-list').textContent;
      ok(/Жим лёжа/.test(txt), txt);
      ok(/100\.0 кг × 5/.test(txt), txt);
      ok(!/80[.,]0/.test(txt), 'разминочный вес попал в рекорды: ' + txt);
    });

    await t('правка сессии сохраняет флаг разминки', () => {
      c.click(c.doc.querySelector('.tab[data-tab="log"]'));
      c.click(c.doc.querySelector('[data-act="edit-session"]'));
      const cbs = c.doc.querySelectorAll('input[data-f="warmup"]');
      eq(cbs.length, 2);
      eq(cbs[0].checked, true, 'разминка потерялась в черновике');
      eq(cbs[1].checked, false, 'рабочий подход стал разминкой');
      ok(c.doc.querySelectorAll('#draft-entries tr.warmup-row').length === 1);
      c.click(c.$('#save-session'));
      const st = c.state();
      eq(st.sessions.length, 1);
      eq(st.sessions[0].entries[0].sets[0].warmup, true);
      eq(st.sessions[0].entries[0].sets[1].warmup, undefined);
    });

    await t('ошибок JS при работе с разминкой нет', () => eq(c.errs.length, 0, c.errs.join(' | ')));
  }

  {
    const c = boot();
    await ready(c.w);
    c.setVal(c.$('#exercise-picker'), 'pushup');
    c.click(c.$('#add-exercise'));
    // Вес пустой — для веса тела это 0.
    c.setVal(c.doc.querySelector('input[data-e="0"][data-s="0"][data-f="reps"]'), '10', 'input');
    c.click(c.$('#save-session'));

    await t('отжимания с пустым весом сохраняются как 0 кг', () => {
      const st = c.state();
      eq(st.sessions.length, 1);
      eq(JSON.stringify(st.sessions[0].entries[0].sets[0]), JSON.stringify({ weight: 0, reps: 10 }));
      ok(/Отжимания от пола ×1/.test(c.$('#session-list').textContent), c.$('#session-list').textContent);
      ok(/0 кг всего/.test(c.$('#session-list').textContent), c.$('#session-list').textContent);
    });

    await t('рекорды для веса тела без отягощения показывают повторы', () => {
      c.click(c.doc.querySelector('.tab[data-tab="progress"]'));
      const txt = c.$('#records-list').textContent;
      ok(/без отягощения × 10/.test(txt), txt);
      ok(/10 повт\./.test(txt), txt);
    });

    await t('ошибок JS при сохранении веса тела нет', () => eq(c.errs.length, 0, c.errs.join(' | ')));
  }

  {
    const c = boot();
    await ready(c.w);
    c.setVal(c.$('#exercise-picker'), 'pushup');
    c.click(c.$('#add-exercise'));
    c.setVal(c.doc.querySelector('input[data-f="weight"]'), '0', 'input');
    c.setVal(c.doc.querySelector('input[data-f="reps"]'), '10', 'input');
    c.click(c.$('#save-session'));
    await t('вес тела с явным нулём тоже сохраняется', () => {
      const st = c.state();
      eq(st.sessions.length, 1);
      eq(st.sessions[0].entries[0].sets[0].weight, 0);
    });
  }

  {
    const c = boot();
    await ready(c.w);
    c.setVal(c.$('#exercise-picker'), 'bench');
    c.click(c.$('#add-exercise'));
    c.setVal(c.doc.querySelector('input[data-f="weight"]'), '0', 'input');
    c.setVal(c.doc.querySelector('input[data-f="reps"]'), '5', 'input');
    c.click(c.$('#save-session'));
    await t('штанга с нулевым весом не сохраняется', () => {
      eq(c.state().sessions.length, 0);
      ok(/Нечего сохранять/.test(c.w.__alert || ''), 'нет предупреждения: ' + c.w.__alert);
    });
  }

  say('\n== Интерфейс: безопасный импорт ==');

  {
    const c = boot();
    await ready(c.w);
    const backup = {
      schemaVersion: 5, unit: 'kg', apiKey: 'sk-evil',
      sessions: [
        { id: 'x"><img src=x onerror="window.__xss=1">', date: '2026-03-02', entries: [
          { exerciseId: 'bench', sets: [{ weight: 100, reps: 5, warmup: true }, { weight: 100, reps: 5 }, { weight: 0, reps: 5 }] }
        ] },
        { id: 'bad', date: 'кривая дата', entries: [{ exerciseId: 'bench', sets: [{ weight: 50, reps: 5 }] }] }
      ],
      templates: [{ id: 't1', name: 'Жим', entries: [{ exerciseId: 'bench', sets: [{ weight: 100, reps: 5 }] }] }]
    };
    const File = c.w.File;
    const input = c.$('#import-file');
    Object.defineProperty(input, 'files', { value: [new File([JSON.stringify(backup)], 'b.json', { type: 'application/json' })] });
    input.dispatchEvent(new c.w.Event('change', { bubbles: true }));
    await tick(200);

    await t('опасный id сессии заменён безопасным, инъекция не сработала', () => {
      const st = c.state();
      eq(st.sessions.length, 1, 'невалидная сессия должна быть отброшена');
      const id = st.sessions[0].id;
      ok(/^[A-Za-zА-Яа-яЁё0-9_-]{1,64}$/u.test(id), 'id: ' + id);
      ok(!c.doc.querySelector('#session-list img'), 'в список попал тег img');
      eq(c.w.__xss, undefined);
    });

    await t('при импорте разминка сохраняется, недопустимый нулевой вес отброшен', () => {
      const sets = c.state().sessions[0].entries[0].sets;
      eq(sets.length, 2);
      eq(JSON.stringify(sets[0]), JSON.stringify({ weight: 100, reps: 5, warmup: true }));
      eq(JSON.stringify(sets[1]), JSON.stringify({ weight: 100, reps: 5 }));
      eq(c.state().templates.length, 1);
      eq(c.state().templates[0].entries[0].exerciseId, 'bench');
    });

    await t('чужой ключ из файла не принимается', () => eq(c.state().apiKey, ''));
    await t('ошибок JS при импорте нет', () => eq(c.errs.length, 0, c.errs.join(' | ')));
  }

  say(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})().catch(e => { say('ТЕСТ УПАЛ: ' + e.stack); process.exit(1); });
