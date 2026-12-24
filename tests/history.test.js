/* Тесты функций MVP: шаблоны, «повторить прошлую», календарь и история,
   поиск по упражнению, таймер отдыха. Плюс доменные тесты RestSchedule. */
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

const { RestSchedule } = require('../src/domain/timer.js');
const { SEED_EXERCISES } = require('../src/domain/catalog.js');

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
      w.prompt = () => 'Шаблон';
      w.cowork = { askClaude: async () => 'ответ', callMcpTool: async () => ({}) };
      if (seed) w.localStorage.setItem('trainlog.state', JSON.stringify(seed));
    }
  });
  const w = d.window, doc = w.document;
  return {
    w, doc, errs,
    $: s => doc.querySelector(s),
    $$: s => Array.from(doc.querySelectorAll(s)),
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

function addExercise(c, id) {
  c.setVal(c.$('#exercise-picker'), id);
  c.click(c.$('#add-exercise'));
}
function fillSet(c, ei, si, weight, reps) {
  const w = c.doc.querySelector(`input[data-e="${ei}"][data-s="${si}"][data-f="weight"]`);
  const r = c.doc.querySelector(`input[data-e="${ei}"][data-s="${si}"][data-f="reps"]`);
  if (weight !== null) c.setVal(w, String(weight), 'input');
  if (reps !== null) c.setVal(r, String(reps), 'input');
}
function setWarmup(c, ei, si, checked) {
  const cb = c.doc.querySelector(`input[data-e="${ei}"][data-s="${si}"][data-f="warmup"]`);
  cb.checked = checked;
  cb.dispatchEvent(new c.w.Event('input', { bubbles: true }));
}

setTimeout(() => { say('!! тест завис'); process.exit(2); }, 30000).unref();

(async () => {

  say('\n== Домен: таймер отдыха ==');

  await t('по умолчанию база отдыхает 3 минуты, изоляция — 1,5 минуты', () => {
    eq(RestSchedule.defaultSeconds(SEED_EXERCISES.find(e => e.id === 'bench')), 180);
    eq(RestSchedule.defaultSeconds(SEED_EXERCISES.find(e => e.id === 'pushdown')), 90);
    eq(RestSchedule.defaultSeconds(null), 120);
  });
  await t('формат времени и подписи пресетов', () => {
    eq(RestSchedule.format(0), '00:00');
    eq(RestSchedule.format(65), '01:05');
    eq(RestSchedule.format(59.2), '01:00');
    eq(RestSchedule.format(-5), '00:00');
    eq(RestSchedule.presetLabel(90), '1:30');
    eq(RestSchedule.presetLabel(180), '3:00');
  });

  say('\n== Шаблоны, «повторить прошлую» и единицы ==');

  {
    const c = boot();
    await ready(c.w);
    c.w.prompt = () => 'День жима';

    addExercise(c, 'bench');
    fillSet(c, 0, 0, 60, 10);
    setWarmup(c, 0, 0, true);
    c.click(c.doc.querySelector('[data-act="add-set"]'));
    setWarmup(c, 0, 1, false);
    fillSet(c, 0, 1, 100, 5);
    c.click(c.$('#save-template'));

    await t('шаблон сохраняет упражнения, вес и пометку разминки', () => {
      const st = c.state();
      eq(st.templates.length, 1);
      eq(st.templates[0].name, 'День жима');
      eq(st.templates[0].entries.length, 1);
      eq(st.templates[0].entries[0].exerciseId, 'bench');
      eq(JSON.stringify(st.templates[0].entries[0].sets),
        JSON.stringify([{ weight: 60, reps: 10, warmup: true }, { weight: 100, reps: 5 }]));
      ok(/День жима/.test(c.$('#template-list').textContent), c.$('#template-list').textContent);
      ok(/Жим лёжа ×1 \(\+1 разм\.\)/.test(c.$('#template-list').textContent), c.$('#template-list').textContent);
    });

    // Сохраняем тренировку из этого же черновика.
    c.click(c.$('#save-session'));

    await t('после сохранения сессии автозапускается таймер отдыха (база — 3 минуты)', () => {
      eq(c.state().sessions.length, 1);
      const box = c.$('#rest-timer');
      ok(box.classList.contains('running'), 'таймер не запущен: ' + box.className);
      eq(c.$('#rest-stop').disabled, false);
      ok(/0[23]:\d\d/.test(c.$('#rest-timer-display').textContent), c.$('#rest-timer-display').textContent);
      ok(/Жим лёжа/.test(c.$('#rest-timer-info').textContent), c.$('#rest-timer-info').textContent);
    });

    await t('применение шаблона заполняет черновик в единицах интерфейса', () => {
      c.click(c.doc.querySelector('#template-list [data-act="use-template"]'));
      eq(c.$$('#draft-entries .entry').length, 1);
      const boxes = c.$$('#draft-entries input[data-f="warmup"]');
      eq(boxes.length, 2);
      eq(boxes[0].checked, true, 'разминка не перенеслась');
      eq(boxes[1].checked, false);
      eq(c.doc.querySelector('input[data-e="0"][data-s="0"][data-f="weight"]').value, '60');
      eq(c.doc.querySelector('input[data-e="0"][data-s="1"][data-f="weight"]').value, '100');
      ok(/Шаблон «День жима»/.test(c.$('#draft-mode').textContent), c.$('#draft-mode').textContent);
    });

    c.click(c.$('#save-session'));
    await t('сессия из шаблона сохраняется один в один', () => {
      const st = c.state();
      eq(st.sessions.length, 2);
      eq(JSON.stringify(st.sessions[1].entries[0].sets),
        JSON.stringify([{ weight: 60, reps: 10, warmup: true }, { weight: 100, reps: 5 }]));
    });

    await t('«Повторить прошлую» копирует последнюю сессию в черновик', () => {
      c.click(c.$('#repeat-last'));
      eq(c.$$('#draft-entries .entry').length, 1);
      eq(c.$$('#draft-entries input[data-f="warmup"]')[0].checked, true);
      eq(c.doc.querySelector('input[data-e="0"][data-s="1"][data-f="weight"]').value, '100');
      ok(/Повтор сессии от/.test(c.$('#draft-mode').textContent), c.$('#draft-mode').textContent);
    });

    c.click(c.$('#save-session'));
    await t('повтор сохраняется как новая сессия', () => eq(c.state().sessions.length, 3));

    await t('повтор в фунтах пересчитывает вес туда и обратно', () => {
      c.setVal(c.$('#unit-toggle'), 'lb');
      c.click(c.$('#repeat-last'));
      const w = parseFloat(c.doc.querySelector('input[data-e="0"][data-s="1"][data-f="weight"]').value);
      near(w, 100 / 0.45359237, 0.02, 'вес в фунтах');
      c.click(c.$('#save-session'));
      const st = c.state();
      eq(st.sessions.length, 4);
      near(st.sessions[3].entries[0].sets[1].weight, 100, 0.01, 'вес обратно в кг');
    });

    await t('шаблон удаляется', () => {
      c.click(c.doc.querySelector('#template-list [data-act="del-template"]'));
      eq(c.state().templates.length, 0);
      ok(/Шаблонов пока нет/.test(c.$('#template-list').textContent), c.$('#template-list').textContent);
    });

    await t('ошибок JS при работе с шаблонами и повтором нет', () => eq(c.errs.length, 0, c.errs.join(' | ')));
  }

  say('\n== Календарь, история, поиск и таймер ==');

  {
    const c = boot();
    await ready(c.w);

    // Сессия 1: 2 марта 2026, жим лёжа.
    c.setVal(c.$('#draft-date'), '2026-03-02');
    addExercise(c, 'bench');
    fillSet(c, 0, 0, 100, 5);
    c.click(c.$('#save-session'));

    await t('после сохранения календарь показывает месяц сессии и отмечает день', () => {
      eq(c.$('#cal-title').textContent, 'Март 2026');
      const days = c.$$('.cal-day.has-session').map(b => b.dataset.date);
      eq(days.join(','), '2026-03-02');
      ok(c.doc.querySelector('.cal-day[data-date="2026-03-02"]').classList.contains('has-session'));
      ok(/Записей за месяц: 1/.test(c.$('#cal-summary').textContent), c.$('#cal-summary').textContent);
    });

    // Сессия 2: 4 марта 2026, изоляция.
    c.setVal(c.$('#draft-date'), '2026-03-04');
    addExercise(c, 'pushdown');
    fillSet(c, 0, 0, 30, 12);
    c.click(c.$('#save-session'));

    await t('таймер для изоляции запускается на 1:30', () => {
      eq(c.$('#rest-timer-display').textContent, '01:30');
      ok(c.$('#rest-timer').classList.contains('running'));
      ok(/Разгибания на блоке/.test(c.$('#rest-timer-info').textContent), c.$('#rest-timer-info').textContent);
      eq(c.$('#rest-stop').disabled, false);
    });

    await t('кнопка «Стоп» сбрасывает таймер', () => {
      c.click(c.$('#rest-stop'));
      eq(c.$('#rest-timer-display').textContent, '--:--');
      eq(c.$('#rest-stop').disabled, true);
      ok(!c.$('#rest-timer').classList.contains('running'));
      ok(/Таймер отдыха/.test(c.$('#rest-timer-info').textContent));
    });

    await t('ручной пресет запускает таймер на выбранное время', () => {
      c.click(c.doc.querySelector('#rest-timer [data-rest="120"]'));
      eq(c.$('#rest-timer-display').textContent, '02:00');
      ok(c.$('#rest-timer').classList.contains('running'));
      eq(c.$('#rest-stop').disabled, false);
      c.click(c.$('#rest-stop'));
      eq(c.$('#rest-timer-display').textContent, '--:--');
    });

    await t('в календаре отмечены оба дня', () => {
      const days = c.$$('.cal-day.has-session').map(b => b.dataset.date).sort();
      eq(days.join(','), '2026-03-02,2026-03-04');
      ok(/Записей за месяц: 2/.test(c.$('#cal-summary').textContent), c.$('#cal-summary').textContent);
    });

    await t('клик по дню фильтрует историю', () => {
      eq(c.$$('#session-list .row').length, 2);
      c.click(c.doc.querySelector('.cal-day[data-date="2026-03-02"]'));
      eq(c.$$('#session-list .row').length, 1);
      ok(/Жим лёжа/.test(c.$('#session-list').textContent));
      ok(!/Разгибания на блоке/.test(c.$('#session-list').textContent), 'лишняя сессия в фильтре');
      ok(/день 02\.03\.2026/.test(c.$('#history-filter-label').textContent), c.$('#history-filter-label').textContent);
      ok(c.doc.querySelector('.cal-day[data-date="2026-03-02"]').classList.contains('selected'));
    });

    await t('переключение на другой день показывает только его сессию', () => {
      c.click(c.doc.querySelector('.cal-day[data-date="2026-03-04"]'));
      eq(c.$$('#session-list .row').length, 1);
      ok(/Разгибания на блоке/.test(c.$('#session-list').textContent));
      ok(!/Жим лёжа/.test(c.$('#session-list').textContent), 'сессия другого дня осталась');
      ok(/день 04\.03\.2026/.test(c.$('#history-filter-label').textContent));
    });

    await t('повторный клик по выбранному дню снимает фильтр', () => {
      c.click(c.doc.querySelector('.cal-day[data-date="2026-03-04"]'));
      eq(c.$$('#session-list .row').length, 2);
      eq(c.$('#history-filter-label').textContent, '');
      eq(c.$$('.cal-day.selected').length, 0);
    });

    await t('поиск по упражнению фильтрует историю', () => {
      c.setVal(c.$('#history-search'), 'жим', 'input');
      eq(c.$$('#session-list .row').length, 1);
      ok(/Жим лёжа/.test(c.$('#session-list').textContent));
      ok(/поиск «жим»/.test(c.$('#history-filter-label').textContent), c.$('#history-filter-label').textContent);
    });

    await t('день и поиск работают вместе; пустой результат сообщает об этом', () => {
      c.click(c.doc.querySelector('.cal-day[data-date="2026-03-04"]'));
      eq(c.$$('#session-list .row').length, 0);
      ok(/Ничего не найдено/.test(c.$('#session-list').textContent), c.$('#session-list').textContent);
    });

    await t('кнопка «Все сессии» сбрасывает и день, и поиск', () => {
      c.click(c.$('#cal-clear'));
      eq(c.$$('#session-list .row').length, 2);
      eq(c.$('#history-search').value, '');
      eq(c.$('#history-filter-label').textContent, '');
      eq(c.$$('.cal-day.selected').length, 0);
    });

    await t('стрелки переключают месяцы календаря', () => {
      c.click(c.$('#cal-next'));
      eq(c.$('#cal-title').textContent, 'Апрель 2026');
      eq(c.$$('.cal-day.has-session').length, 0);
      c.click(c.$('#cal-prev'));
      c.click(c.$('#cal-prev'));
      eq(c.$('#cal-title').textContent, 'Февраль 2026');
      c.click(c.$('#cal-next'));
      eq(c.$('#cal-title').textContent, 'Март 2026');
      eq(c.$$('.cal-day.has-session').length, 2);
    });

    await t('ошибок JS при работе с календарём и таймером нет', () => eq(c.errs.length, 0, c.errs.join(' | ')));
  }

  say(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})().catch(e => { say('ТЕСТ УПАЛ: ' + e.stack); process.exit(1); });
