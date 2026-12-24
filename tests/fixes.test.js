/* Тесты закрытых дыр:
   1. Смена единиц раньше переименовывала данные вместо конвертации.
   2. Каталог упражнений был жёстко зашит.
   3. Сохранённую сессию нельзя было исправить.
   4. Переполнение хранилища терялось молча.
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
const near = (a, b, tol, m) => { if (Math.abs(a - b) > tol) throw new Error(`${m || ''} expected ~${b}, got ${a}`); };
const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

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

setTimeout(() => { say('!! тест завис'); process.exit(2); }, 25000).unref();

(async () => {

  say('\n== Дыра 1: смена единиц портила данные ==');

  {
    const c = boot();
    await ready(c.w);
    c.setVal(c.$('#exercise-picker'), 'bench');
    c.click(c.$('#add-exercise'));
    c.setVal(c.doc.querySelector('input[data-f="weight"]'), '100', 'input');
    c.setVal(c.doc.querySelector('input[data-f="reps"]'), '5', 'input');
    c.click(c.$('#save-session'));

    await t('вес сохраняется в килограммах', () =>
      eq(c.state().sessions[0].entries[0].sets[0].weight, 100));

    const before = JSON.stringify(c.state().sessions);
    c.setVal(c.$('#unit-toggle'), 'lb');

    await t('ГЛАВНОЕ: переключение на фунты НЕ меняет сохранённые числа', () =>
      eq(JSON.stringify(c.state().sessions), before, 'данные были переписаны при смене единиц'));

    await t('но отображение пересчитывается: 500 кг = 1102 фн', () =>
      ok(/1102 фн всего/.test(c.$('#session-list').textContent), c.$('#session-list').textContent));

    c.setVal(c.$('#unit-toggle'), 'kg');
    await t('возврат к килограммам даёт исходную величину без потерь', () => {
      eq(JSON.stringify(c.state().sessions), before);
      ok(/500 кг всего/.test(c.$('#session-list').textContent), c.$('#session-list').textContent);
    });

    await t('оценка максимума в фунтах равна оценке в килограммах после перевода', () => {
      // Читаем именно ячейку 1ПМ: свободный поиск чисел цеплял бы дату 20.07.2026.
      const e1rm = () => {
        c.click(c.doc.querySelector('.tab[data-tab="progress"]'));
        const cell = c.doc.querySelector('#progress-table tbody tr td:nth-child(3)');
        ok(cell, 'таблица прогресса пуста');
        return parseFloat(cell.textContent);
      };
      c.setVal(c.$('#unit-toggle'), 'kg');
      const kg = e1rm();
      c.setVal(c.$('#unit-toggle'), 'lb');
      const lb = e1rm();
      c.setVal(c.$('#unit-toggle'), 'kg');   // восстанавливаем ДО возможного падения ниже
      near(lb * 0.45359237, kg, 0.5, 'оценка максимума не совпала между единицами');
    });

    await t('черновик тоже пересчитывается, а не переименовывается', () => {
      c.setVal(c.$('#unit-toggle'), 'kg');   // тест не должен зависеть от предыдущего
      c.click(c.doc.querySelector('.tab[data-tab="log"]'));
      c.setVal(c.$('#exercise-picker'), 'bench');
      c.click(c.$('#add-exercise'));
      c.setVal(c.doc.querySelector('input[data-f="weight"]'), '100', 'input');
      c.setVal(c.$('#unit-toggle'), 'lb');
      const v = parseFloat(c.doc.querySelector('input[data-f="weight"]').value);
      near(v, 220.46, 0.5, 'черновик не пересчитан');
      c.setVal(c.$('#unit-toggle'), 'kg');
      near(parseFloat(c.doc.querySelector('input[data-f="weight"]').value), 100, 0.1);
    });

    await t('за прогон не было ошибок JS', () => eq(c.errs.length, 0, c.errs.join(' | ')));
  }

  say('\n== Миграция старых данных, записанных в фунтах ==');

  {
    // Состояние v4: пользователь вёл дневник в фунтах.
    const seed = {
      schemaVersion: 4, unit: 'lb', apiKey: '', aiModel: 'claude-haiku-4-5-20251001',
      profile: { experience: 'intermediate', bodyweight: 200, goal: 'both' },
      chat: [], aiCache: { old: { answer: 'устарело', ts: 1 } },
      sessions: [{ id: 's1', date: '2026-07-01', entries: [{ exerciseId: 'bench', sets: [{ weight: 220.46, reps: 5 }] }] }],
      exercises: [], ui: { tab: 'log', progressExercise: 'bench' }
    };
    const c = boot(seed);
    await ready(c.w);

    await t('фунты переведены в килограммы ровно один раз', () =>
      near(c.state().sessions[0].entries[0].sets[0].weight, 100, 0.02,
           'вес не сконвертирован при миграции'));

    await t('вес тела тоже переведён', () =>
      near(c.state().profile.bodyweight, 90.72, 0.05));

    await t('единицы отображения сохранены — пользователь по-прежнему видит фунты', () => {
      eq(c.state().unit, 'lb');
      ok(/220\.5 фн|220 фн/.test(c.$('#session-list').textContent) ||
         /1102|1102\.3/.test(c.$('#session-list').textContent),
         c.$('#session-list').textContent);
    });

    await t('кэш ответов модели сброшен: он считался по испорченным числам', () =>
      eq(Object.keys(c.state().aiCache).length, 0));

    await t('повторный запуск не конвертирует второй раз', async () => {
      const after = c.state();
      const c2 = boot(after);
      await ready(c2.w);
      near(c2.state().sessions[0].entries[0].sets[0].weight, 100, 0.02,
           'двойная конвертация — вес уехал');
    });
  }

  say('\n== Дыра 2: нельзя было добавить своё упражнение ==');

  {
    const c = boot();
    await ready(c.w);
    c.click(c.doc.querySelector('.tab[data-tab="data"]'));

    await t('форма конструктора отрисована со всеми мышцами', () => {
      eq(c.doc.querySelectorAll('#muscle-picker .mp').length, 10);
      ok(c.$('#new-ex-name') && c.$('#new-ex-group') && c.$('#new-ex-pattern'));
    });

    await t('без названия не сохраняет', () => {
      c.click(c.$('#new-ex-save'));
      ok(/Укажи название/.test(c.w.__alert || ''), 'нет предупреждения');
    });

    await t('без прямой мышцы не сохраняет: объём не с чем связать', () => {
      c.setVal(c.$('#new-ex-name'), 'Тяга на резине', 'input');
      c.click(c.$('#new-ex-save'));
      ok(/хотя бы одну мышцу/.test(c.w.__alert || ''), c.w.__alert);
    });

    await t('нажатие переключает мышцу: нет -> прямо -> косвенно -> нет', () => {
      const back = () => c.doc.querySelector('.mp[data-muscle="back"]');
      c.click(back());
      ok(back().classList.contains('mp-direct'), 'первое нажатие должно давать «прямо»');
      c.click(back());
      ok(back().classList.contains('mp-indirect'), 'второе — «косвенно»');
      c.click(back());
      ok(!back().className.includes('mp-direct') && !back().className.includes('mp-indirect'), 'третье — сброс');
      c.click(back());   // возвращаем «прямо»
    });

    await t('упражнение добавляется и сразу доступно для записи', () => {
      c.click(c.doc.querySelector('.mp[data-muscle="biceps"]'));   // прямо
      c.click(c.doc.querySelector('.mp[data-muscle="biceps"]'));   // косвенно
      c.setVal(c.$('#new-ex-group'), 'Спина');
      c.setVal(c.$('#new-ex-pattern'), 'horizontal-pull');
      c.click(c.$('#new-ex-save'));

      const ex = c.state().exercises.find(e => e.name === 'Тяга на резине');
      ok(ex, 'упражнение не сохранено');
      eq(ex.custom, true);
      eq(ex.contributions.back, 1);
      eq(ex.contributions.biceps, 0.5);
      eq(ex.pattern, 'horizontal-pull');
      ok(/Тяга на резине/.test(c.$('#exercise-picker').textContent), 'нет в списке выбора');
    });

    await t('своё упражнение попадает в раздел, который выбрали', () => {
      const grp = c.$('#exercise-picker').querySelector('optgroup[label="Спина"]');
      ok(grp && /Тяга на резине/.test(grp.textContent), 'не в разделе «Спина»');
    });

    await t('повторное название отклоняется', () => {
      c.setVal(c.$('#new-ex-name'), 'Тяга на резине', 'input');
      c.click(c.doc.querySelector('.mp[data-muscle="back"]'));
      c.click(c.$('#new-ex-save'));
      ok(/уже есть/.test(c.w.__alert || ''), c.w.__alert);
    });

    await t('своё упражнение считается в объёме как обычное', () => {
      const id = c.state().exercises.find(e => e.name === 'Тяга на резине').id;
      c.click(c.doc.querySelector('.tab[data-tab="log"]'));
      c.setVal(c.$('#exercise-picker'), id);
      c.click(c.$('#add-exercise'));
      c.setVal(c.doc.querySelector('input[data-f="weight"]'), '40', 'input');
      c.setVal(c.doc.querySelector('input[data-f="reps"]'), '12', 'input');
      c.click(c.$('#save-session'));
      c.click(c.doc.querySelector('.tab[data-tab="volume"]'));
      ok(/Спина/.test(c.$('#volume-table').textContent), c.$('#volume-table').textContent);
    });

    await t('используемое упражнение не удаляется молча', () => {
      const id = c.state().exercises.find(e => e.name === 'Тяга на резине').id;
      c.click(c.doc.querySelector('.tab[data-tab="data"]'));
      c.click(c.doc.querySelector(`button[data-act="del-custom"][data-id="${id}"]`));
      ok(/Нельзя удалить/.test(c.w.__alert || ''), c.w.__alert);
      ok(c.state().exercises.some(e => e.id === id), 'упражнение всё же удалили');
    });

    await t('за прогон не было ошибок JS', () => eq(c.errs.length, 0, c.errs.join(' | ')));
  }

  say('\n== Дыра 3: сохранённую сессию нельзя было исправить ==');

  {
    const c = boot();
    await ready(c.w);
    c.setVal(c.$('#draft-date'), '2026-07-20');
    c.setVal(c.$('#exercise-picker'), 'bench');
    c.click(c.$('#add-exercise'));
    c.setVal(c.doc.querySelector('input[data-f="weight"]'), '100', 'input');
    c.setVal(c.doc.querySelector('input[data-f="reps"]'), '5', 'input');
    c.click(c.$('#save-session'));
    const id = c.state().sessions[0].id;

    await t('в списке есть кнопка правки', () =>
      ok(c.doc.querySelector('button[data-act="edit-session"]'), 'кнопки нет'));

    await t('правка загружает сессию в черновик и помечает режим', () => {
      c.click(c.doc.querySelector('button[data-act="edit-session"]'));
      eq(c.doc.querySelector('input[data-f="weight"]').value, '100');
      ok(/Правка записи/.test(c.$('#draft-mode').textContent), c.$('#draft-mode').textContent);
      ok(/Сохранить изменения/.test(c.$('#save-session').textContent));
    });

    await t('оригинал не пропадает, пока правка не сохранена', () =>
      eq(c.state().sessions.length, 1, 'сессия исчезла в процессе правки'));

    await t('сохранение ЗАМЕНЯЕТ запись, а не создаёт вторую', () => {
      c.setVal(c.doc.querySelector('input[data-f="weight"]'), '105', 'input');
      c.click(c.$('#save-session'));
      eq(c.state().sessions.length, 1, 'появился дубликат');
      eq(c.state().sessions[0].entries[0].sets[0].weight, 105);
      eq(c.state().sessions[0].id, id, 'идентификатор записи изменился');
    });

    await t('после сохранения режим правки снимается', () => {
      eq(c.$('#draft-mode').textContent.trim(), '');
      ok(/Сохранить сессию/.test(c.$('#save-session').textContent));
    });

    await t('отмена правки не трогает запись', () => {
      c.click(c.doc.querySelector('button[data-act="edit-session"]'));
      c.setVal(c.doc.querySelector('input[data-f="weight"]'), '999', 'input');
      c.click(c.$('#cancel-edit'));
      eq(c.state().sessions[0].entries[0].sets[0].weight, 105, 'отменённая правка всё же применилась');
      eq(c.$('#draft-mode').textContent.trim(), '');
    });

    await t('правка в фунтах сохраняет килограммы', () => {
      c.setVal(c.$('#unit-toggle'), 'lb');
      c.click(c.doc.querySelector('button[data-act="edit-session"]'));
      near(parseFloat(c.doc.querySelector('input[data-f="weight"]').value), 231.5, 1,
           'черновик показал килограммы вместо фунтов');
      c.click(c.$('#save-session'));
      near(c.state().sessions[0].entries[0].sets[0].weight, 105, 0.1,
           'после правки в фунтах в хранилище оказались не килограммы');
      c.setVal(c.$('#unit-toggle'), 'kg');
    });

    await t('за прогон не было ошибок JS', () => eq(c.errs.length, 0, c.errs.join(' | ')));
  }

  say('\n== Дыра 4: переполнение хранилища ==');

  {
    const c = boot();
    await ready(c.w);
    await t('ошибка записи показывается пользователю, а не теряется в консоли', () => {
      // setItem объявлен на прототипе Storage, подмена на экземпляре не сработает.
      const proto = Object.getPrototypeOf(c.w.localStorage);
      const orig = proto.setItem;
      proto.setItem = () => { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; };
      c.setVal(c.$('#exercise-picker'), 'bench');
      c.click(c.$('#add-exercise'));
      c.setVal(c.doc.querySelector('input[data-f="weight"]'), '100', 'input');
      c.setVal(c.doc.querySelector('input[data-f="reps"]'), '5', 'input');
      c.click(c.$('#save-session'));
      proto.setItem = orig;
      ok(/не удалось сохранить|места|хранилищ/i.test(c.w.__alert || ''),
         'пользователь не предупреждён о потере данных: ' + c.w.__alert);
    });
  }

  say('\n== Ревью 2026-09: регрессии ==');

  {
    const c = boot();
    await ready(c.w);
    // Раньше блок конструктора упражнений был вложен в обработчик поля ключа:
    // каждая смена ключа навешивала ещё один обработчик на выбор мышц.
    c.click(c.doc.querySelector('.tab[data-tab="profile"]'));
    c.setVal(c.$('#api-key'), 'sk-ant-1');
    c.setVal(c.$('#api-key'), 'sk-ant-2');
    c.click(c.doc.querySelector('.tab[data-tab="data"]'));
    c.click(c.doc.querySelector('#muscle-picker button[data-muscle="chest"]'));
    await t('смена ключа не дублирует обработчики конструктора', () =>
      ok(/прямо/.test(c.doc.querySelector('#muscle-picker button[data-muscle="chest"]').textContent),
         'один клик переключил мышцу больше одного раза'));

    // Импорт резервной копии не должен стирать ключ и должен обновить поля.
    const backup = { schemaVersion: 5, unit: 'lb', sessions: [], profile: { experience: 'advanced', bodyweight: 80, goal: 'strength' } };
    const File = c.w.File;
    const input = c.$('#import-file');
    Object.defineProperty(input, 'files', { value: [new File([JSON.stringify(backup)], 'b.json', { type: 'application/json' })] });
    input.dispatchEvent(new c.w.Event('change', { bubbles: true }));
    await tick(150);
    await t('импорт сохраняет ключ модели', () => ok(c.w.localStorage.getItem('trainlog.state').includes('sk-ant-2'), 'ключ потерян'));
    await t('после импорта переключатель единиц показывает единицы из файла', () => eq(c.$('#unit-toggle').value, 'lb'));
    await t('после импорта профиль в форме обновлён', () => eq(c.$('#profile-experience').value, 'advanced'));
    await t('за прогон не было ошибок JS', () => eq(c.errs.length, 0, c.errs.join(' | ')));
  }

  {
    // Миграция v4 -> v5 в фунтах: пустой вес тела не должен становиться нулём.
    const c = boot({ schemaVersion: 4, unit: 'lb', sessions: [], profile: { experience: 'novice', bodyweight: null, goal: 'both' } });
    await ready(c.w);
    await t('миграция не превращает пустой вес тела в 0', () => eq(c.state().profile.bodyweight, null));
  }

  {
    const core = require('../src/core.js');
    const w = { '2026-01-05': { chest: 10 }, '2026-02-02': { chest: 10 } };
    const tr = core.VolumeAnalyzer.trend(w, 4);
    await t('тренд объёма учитывает недели без тренировок нулями', () => near(tr.muscles.chest.avg, 2.5, 1e-9));
    await t('«прошлая неделя» — это календарная неделя, а не предыдущая записанная', () => eq(tr.muscles.chest.delta, 10));

    const { Diagnostics } = require('../src/evidence.js');
    const S = (date, rpe) => ({ date, entries: [{ exerciseId: 'bench', sets: Array.from({ length: 5 }, () => ({ weight: 60, reps: 8, rpe })) }] });
    const r = Diagnostics.run({ sessions: [S('2026-03-02', ''), S('2026-03-05', null)], exercises: core.SEED_EXERCISES,
      profile: { experience: 'intermediate', goal: 'both' }, unit: 'kg', now: '2026-03-06' });
    await t('пустое усилие не считается усилием 0', () => {
      ok(!r.findings.some(f => f.id === 'far-from-failure'), 'ложная находка far-from-failure');
      ok(r.findings.some(f => f.id === 'no-effort-data'), 'нет находки no-effort-data');
    });

    const mk = (date, wt) => ({ date, entries: [{ exerciseId: 'bench', sets: [{ weight: wt, reps: 5 }] }] });
    const lb = Diagnostics.run({ sessions: [mk('2026-03-02', 100), mk('2026-03-05', 120)], exercises: core.SEED_EXERCISES,
      profile: { experience: 'intermediate', goal: 'both' }, unit: 'lb', now: '2026-03-06' });
    const kg = Diagnostics.run({ sessions: [mk('2026-03-02', 100), mk('2026-03-05', 120)], exercises: core.SEED_EXERCISES,
      profile: { experience: 'intermediate', goal: 'both' }, unit: 'kg', now: '2026-03-06' });
    await t('диагностика считает 1ПМ в кг независимо от единиц показа', () =>
      eq(JSON.stringify(lb.context.stalls[0].points.map(p => p.point)), JSON.stringify(kg.context.stalls[0].points.map(p => p.point))));
    await t('скачок веса подписан в единицах пользователя', () => {
      const f = lb.findings.find(x => x.id.startsWith('load-jump'));
      ok(f && /220\.5 фн → 264\.6 фн/.test(f.detail), f && f.detail);
    });
  }

  say(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})().catch(e => { say('ТЕСТ УПАЛ: ' + e.stack); process.exit(1); });
