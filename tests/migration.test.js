/* Тест миграции v1 -> v2.
   Воспроизводит реальный баг: в localStorage лежит состояние первой,
   английской версии. Спред {...defaults, ...saved} отдавал приоритет
   сохранённому каталогу, поэтому английские названия переживали
   любой перевод исходников. */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const say = (...a) => fs.writeSync(1, a.join(' ') + '\n');
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); say('  ok   ' + name); pass++; }
  catch (e) { say('  FAIL ' + name + '\n       ' + e.message); fail++; } };
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m || ''} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

/* Состояние ровно в том виде, в каком его записала англоязычная версия. */
const V1_STATE = {
  schemaVersion: 1,
  unit: 'kg',
  sessions: [
    { id: 's1', date: '2026-06-01', entries: [{ exerciseId: 'bench', sets: [{ weight: 100, reps: 5 }] }] },
    { id: 's2', date: '2026-06-08', entries: [{ exerciseId: 'back-squat', sets: [{ weight: 140, reps: 5 }] }] }
  ],
  exercises: [
    { id: 'back-squat', name: 'Back Squat', pattern: 'squat', contributions: { quads: 1.0, glutes: 0.5 } },
    { id: 'bench', name: 'Bench Press', pattern: 'horizontal-push', contributions: { chest: 1.0, triceps: 0.5 } },
    { id: 'ohp', name: 'Overhead Press', pattern: 'vertical-push', contributions: { delts: 1.0 } },
    // Пользовательское упражнение, которого нет в поставке — обязано выжить.
    { id: 'my-custom-lift', name: 'Моя тяга на резине', pattern: 'isolation', contributions: { back: 1.0 } }
  ],
  ui: { tab: 'progress', progressExercise: 'bench' }
};

const vc = new VirtualConsole();
const charts = [];
const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '..', 'dist', 'trainlog.html'), 'utf8'), {
  runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://localhost/', virtualConsole: vc,
  beforeParse(w) {
    w.Chart = class { constructor(c, cfg) { charts.push(cfg); } destroy() {} };
    w.cowork = { askClaude: async () => 'ответ', callMcpTool: async () => ({}) };
    w.HTMLCanvasElement.prototype.getContext = () => ({});
    // Пишем «старое» состояние ДО того, как приложение стартует.
    w.localStorage.setItem('trainlog.state', JSON.stringify(V1_STATE));
  }
});
const { window } = dom, doc = window.document;
const $ = s => doc.querySelector(s);

setTimeout(() => { say('!! тест миграции завис'); process.exit(2); }, 20000).unref();

(async () => {
  if (doc.readyState !== 'complete') await new Promise(r => { window.addEventListener('load', r); setTimeout(r, 3000); });
  await new Promise(r => setTimeout(r, 60));

  const state = () => JSON.parse(window.localStorage.getItem('trainlog.state'));

  say('\n== Миграция v1 -> v2 ==');

  t('схема поднята до 6', () => eq(state().schemaVersion, 6));

  t('v6: шаблоны появились пустым списком, разминки в старых сессиях нет', () => {
    const st = state();
    ok(Array.isArray(st.templates) && st.templates.length === 0, 'нет списка шаблонов');
    eq(st.sessions[0].entries[0].sets[0].warmup, undefined);
  });

  t('v5: данные v1 были в килограммах и остались нетронутыми', () => {
    // Исходное состояние имело unit:'kg', поэтому конвертировать нечего.
    eq(state().sessions[0].entries[0].sets[0].weight, 100);
  });

  t('v4 добавила поля автономного режима', () => {
    const st = state();
    eq(typeof st.apiKey, 'string', 'нет поля ключа');
    eq(st.apiKey, '', 'ключ обязан быть пустым после миграции');
    ok(st.aiModel, 'нет модели по умолчанию');
  });

  t('v3 добавила профиль, чат и кэш, не тронув остальное', () => {
    const st = state();
    ok(st.profile && st.profile.experience, 'нет профиля');
    ok(Array.isArray(st.chat), 'нет истории чата');
    ok(st.aiCache && typeof st.aiCache === 'object', 'нет кэша ИИ');
    eq(st.unit, 'kg', 'единицы должны были сохраниться из v1');
  });

  t('английские названия ЗАМЕНЕНЫ русскими (сам баг)', () => {
    const st = state();
    const bench = st.exercises.find(e => e.id === 'bench');
    const squat = st.exercises.find(e => e.id === 'back-squat');
    eq(bench.name, 'Жим лёжа');
    eq(squat.name, 'Присед со штангой');
  });

  t('во всём каталоге не осталось латиницы', () => {
    const bad = state().exercises.filter(e => /[A-Za-z]{2,}/.test(e.name)).map(e => e.name);
    eq(bad.length, 0, 'осталось: ' + bad.join(', '));
  });

  t('расширенный каталог подхвачен целиком', () => {
    ok(state().exercises.length >= 50, 'всего ' + state().exercises.length);
  });

  t('пользовательское упражнение НЕ затёрто', () => {
    const mine = state().exercises.find(e => e.id === 'my-custom-lift');
    ok(mine, 'пользовательское упражнение пропало');
    eq(mine.name, 'Моя тяга на резине');
  });

  t('история сессий цела — id не менялись', () => {
    const st = state();
    eq(st.sessions.length, 2);
    eq(st.sessions[0].entries[0].exerciseId, 'bench');
    eq(st.sessions[0].entries[0].sets[0].weight, 100);
  });

  t('выбранное упражнение пережило миграцию', () => eq(state().ui.progressExercise, 'bench'));

  t('данные сессий рисуются после миграции', () => {
    ok(/Жим лёжа/.test($('#session-list').textContent), $('#session-list').textContent.slice(0, 80));
  });

  t('графики строятся на мигрированном состоянии', () => {
    doc.querySelector('.tab[data-tab="progress"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    ok(charts.length >= 1, 'график не построился');
  });

  t('обновлённые вклады мышц применились, а не остались урезанными v1', () => {
    // В v1 у жима было только {chest, triceps}; в поставке v2 добавлены дельты.
    const bench = state().exercises.find(e => e.id === 'bench');
    eq(bench.contributions.delts, 0.5, 'вклад дельт не обновился');
  });

  say('\n== Группировка списка ==');

  t('упражнения разложены по optgroup', () => {
    const groups = Array.from($('#exercise-picker').querySelectorAll('optgroup')).map(g => g.label);
    ok(groups.length >= 5, 'групп всего ' + groups.length);
    eq(groups.join('|'), 'Ноги|Грудь|Спина|Плечи|Руки|Кор и икры|Прочее');
  });

  t('пользовательское упражнение попало в «Прочее»', () => {
    const other = $('#exercise-picker').querySelector('optgroup[label="Прочее"]');
    ok(other, 'нет группы Прочее');
    ok(/Моя тяга на резине/.test(other.textContent));
  });

  t('все названия групп по-русски', () => {
    const bad = Array.from(doc.querySelectorAll('optgroup')).map(g => g.label).filter(l => /[A-Za-z]{2,}/.test(l));
    eq(bad.length, 0, bad.join(', '));
  });

  t('повторный запуск миграции ничего не ломает (идемпотентность)', () => {
    const before = window.localStorage.getItem('trainlog.state');
    window.dispatchEvent(new window.Event('storage'));
    eq(window.localStorage.getItem('trainlog.state'), before);
  });

  say(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})().catch(e => { say('ТЕСТ УПАЛ: ' + e.stack); process.exit(1); });
