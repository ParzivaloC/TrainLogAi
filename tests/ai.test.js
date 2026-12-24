/* Сквозные тесты ИИ-слоя: чат, авто-анализ, подсказки, кэш.
   Перехватываем askClaude, чтобы проверять И факт вызова, И что именно
   уходит в модель — состав среза важнее самого факта запроса. */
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

const calls = [];
let reply = 'РАЗБОР ОТ МОДЕЛИ';

const vc = new VirtualConsole();
const jsErrors = [];
vc.on('jsdomError', e => { if (!/not implemented/i.test(e.message)) jsErrors.push(e.message); });

const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '..', 'dist', 'trainlog.html'), 'utf8'), {
  runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://localhost/', virtualConsole: vc,
  beforeParse(w) {
    w.Chart = class { constructor() {} destroy() {} };
    w.HTMLCanvasElement.prototype.getContext = () => ({});
    w.confirm = () => true;
    w.cowork = {
      askClaude: async (prompt, data) => { calls.push({ prompt, data }); return reply; },
      callMcpTool: async () => ({})
    };
  }
});
const { window } = dom, doc = window.document;
const $ = s => doc.querySelector(s);
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const setVal = (el, v, ev = 'change') => { el.value = v; el.dispatchEvent(new window.Event(ev, { bubbles: true })); };
const tick = ms => new Promise(r => setTimeout(r, ms));
const tab = name => click(doc.querySelector(`.tab[data-tab="${name}"]`));

setTimeout(() => { say('!! тест ИИ завис'); process.exit(2); }, 25000).unref();

(async () => {
  if (doc.readyState !== 'complete') await new Promise(r => { window.addEventListener('load', r); setTimeout(r, 3000); });
  await tick(60);

  say('\n== Модель не трогается без спроса ==');
  await t('при загрузке askClaude не вызывается', () => eq(calls.length, 0));

  tab('coach'); tab('volume'); tab('profile'); tab('log');
  await tick(100);
  await t('переключение вкладок само по себе не вызывает модель', () => eq(calls.length, 0));

  say('\n== Профиль ==');
  await t('вкладка профиля отрисована с тремя полями', () => {
    tab('profile');
    ok($('#profile-experience') && $('#profile-goal') && $('#profile-bodyweight'));
  });
  await t('смена стажа сохраняется и обновляет ориентир', () => {
    setVal($('#profile-experience'), 'advanced');
    eq(JSON.parse(window.localStorage.getItem('trainlog.state')).profile.experience, 'advanced');
    ok(/0\.1[–-]0\.5/.test($('#profile-hint').textContent), $('#profile-hint').textContent);
  });
  await t('вес тела сохраняется как число, пустое поле — как null', () => {
    setVal($('#profile-bodyweight'), '82.5');
    eq(JSON.parse(window.localStorage.getItem('trainlog.state')).profile.bodyweight, 82.5);
    setVal($('#profile-bodyweight'), '');
    eq(JSON.parse(window.localStorage.getItem('trainlog.state')).profile.bodyweight, null);
    setVal($('#profile-bodyweight'), '82.5');
  });
  await t('доказательная база показана с оговорками и ссылками', () => {
    const txt = $('#evidence-list').textContent;
    ok(/Оговорка/.test(txt), 'нет оговорок');
    ok($('#evidence-list').querySelectorAll('a[href^="https:"]').length >= 8, 'мало ссылок на источники');
  });

  say('\n== Данные и диагностика ==');
  tab('data');
  click($('#wipe'));
  click($('#load-demo'));
  await tick(60);
  await t('демо-данные загружены', () =>
    ok(JSON.parse(window.localStorage.getItem('trainlog.state')).sessions.length >= 16));

  tab('coach');
  await tick(60);
  await t('находки диагностики отрисованы БЕЗ обращения к модели', () => {
    ok($('#coach-findings').querySelectorAll('.finding').length > 0, 'находок нет');
    eq(calls.length, 0, 'диагностика не должна вызывать модель');
  });
  await t('у каждой находки показано основание и оговорка', () => {
    const f = $('#coach-findings').querySelector('.finding');
    ok(/Основание:/.test(f.textContent), 'нет основания');
    ok(/Оговорка:/.test(f.textContent), 'нет оговорки');
  });
  await t('сводка по важности заполнена', () => ok(/Найдено:/.test($('#diag-summary').textContent)));

  say('\n== Состав среза, уходящего в модель ==');
  click($('#coach-review'));
  await tick(120);
  await t('разбор вызвал модель ровно один раз', () => eq(calls.length, 1));

  await t('в промпт зашиты тон, язык и жёсткие рамки', () => {
    const p = calls[0].prompt;
    ok(/Отвечай ПО-РУССКИ/.test(p), 'не зафиксирован язык');
    ok(/прямой и техничный/.test(p), 'не задан тон');
    ok(/убывающ/.test(p), 'нет рамки про объём');
    ok(/5[–-]30 повторов/.test(p), 'нет рамки про диапазон повторов');
    ok(/разгрузку по календарю не назначай/i.test(p), 'нет рамки про делоад');
  });

  await t('в данных есть профиль, находки, объём и доказательная база', () => {
    const d = calls[0].data[0];
    ok(d['профиль'], 'нет профиля');
    ok(Array.isArray(d['находки_диагностики']), 'нет находок');
    ok(d['объём_по_мышцам'], 'нет объёма');
    ok(Array.isArray(d['доказательная_база']) && d['доказательная_база'].length >= 8, 'нет доказательной базы');
  });

  await t('доказательная база уходит ВМЕСТЕ с оговорками', () => {
    const base = calls[0].data[0]['доказательная_база'];
    ok(base.every(f => f['оговорка'] && f['сила_доказательства']),
       'оговорка и сила доказательства обязаны идти с каждым тезисом');
  });

  await t('находки несут числа, а не только текст', () => {
    const f = calls[0].data[0]['находки_диагностики'];
    ok(f.length, 'находок нет');
    ok(f.every(x => x['числа'] && typeof x['числа'] === 'object'), 'находка без чисел');
  });

  await t('ответ модели отрисован', () => ok(/РАЗБОР ОТ МОДЕЛИ/.test($('#coach-out').textContent)));

  say('\n== Кэш ==');
  click($('#coach-review'));
  await tick(120);
  await t('повторный запрос на тех же данных берётся из кэша', () => {
    eq(calls.length, 1, 'модель вызвана повторно вместо кэша');
    ok(/из кэша/.test($('#coach-out').textContent), 'не помечено как кэш');
  });

  await t('кэш складывается в состояние и переживает перезагрузку', () => {
    const c = JSON.parse(window.localStorage.getItem('trainlog.state')).aiCache;
    ok(Object.keys(c).length >= 1, 'кэш пуст');
  });

  click($('#coach-stall'));
  await tick(120);
  await t('другой вид разбора — отдельный ключ кэша, модель вызывается', () => eq(calls.length, 2));

  say('\n== Чат ==');
  reply = 'ОТВЕТ В ЧАТЕ';
  setVal($('#chat-input'), 'почему стоит жим?', 'input');
  click($('#chat-send'));
  await tick(150);
  await t('вопрос и ответ попали в историю', () => {
    const chat = JSON.parse(window.localStorage.getItem('trainlog.state')).chat;
    eq(chat.length, 2);
    eq(chat[0].role, 'user'); eq(chat[0].text, 'почему стоит жим?');
    eq(chat[1].role, 'ai');
  });
  await t('оба сообщения отрисованы', () => {
    ok(/почему стоит жим/.test($('#chat-log').textContent));
    ok(/ОТВЕТ В ЧАТЕ/.test($('#chat-log').textContent));
  });
  await t('в модель ушёл и вопрос, и предыдущий диалог, и контекст данных', () => {
    const d = calls[calls.length - 1].data[0];
    eq(d['вопрос'], 'почему стоит жим?');
    ok(Array.isArray(d['диалог']), 'нет истории диалога');
    ok(d['находки_диагностики'], 'чат обязан видеть находки');
  });

  const before = calls.length;
  setVal($('#chat-input'), 'почему стоит жим?', 'input');
  click($('#chat-send'));
  await tick(150);
  await t('повтор того же вопроса НЕ берётся из кэша — контекст диалога изменился', () => {
    const chatCalls = calls.filter(c => c.data[0] && c.data[0]['вопрос'] === 'почему стоит жим?');
    eq(chatCalls.length, 2, 'второй запрос обязан уйти в модель, а не в кэш');
    ok(calls.length > before, 'вызовов не прибавилось');
  });

  await t('пустой ввод не отправляется', () => {
    const n = calls.length;
    setVal($('#chat-input'), '   ', 'input');
    click($('#chat-send'));
    eq(calls.length, n);
  });

  await t('очистка диалога работает', () => {
    click($('#chat-clear'));
    eq(JSON.parse(window.localStorage.getItem('trainlog.state')).chat.length, 0);
    ok(/Спроси что угодно/.test($('#chat-log').textContent));
  });

  say('\n== Авто-анализ на вкладке «Прогресс» ==');
  reply = 'ДИНАМИКА РАЗОБРАНА';
  tab('progress');
  await tick(1200);
  // Смена упражнения даёт новый срез, которого ещё нет в кэше.
  const beforeAuto = calls.length;
  setVal($('#progress-exercise'), 'back-squat');
  await tick(1400);              // дебаунс 800 мс + запас
  await t('авто-анализ запускается сам, без нажатия кнопки', () => {
    ok(calls.length > beforeAuto, 'модель не вызвана');
    ok(/ДИНАМИКА РАЗОБРАНА/.test($('#auto-analysis').textContent), $('#auto-analysis').textContent.slice(0, 80));
  });

  await t('в срез авто-анализа входят уверенность и расхождение формул', () => {
    const d = calls[calls.length - 1].data[0];
    ok(d['история'] && d['история'].length, 'нет истории');
    ok(d['история'][0]['уверенность'], 'нет уверенности');
    ok('расхождение_формул_проц' in d['история'][0], 'нет расхождения формул');
  });

  const n2 = calls.length;
  tab('log'); tab('progress');
  await tick(1200);
  await t('возврат на вкладку без изменения данных не тратит инференс', () => eq(calls.length, n2));

  await t('кнопка «Обновить» принудительно обходит кэш', () => {
    const n = calls.length;
    click($('#auto-refresh'));
    return tick(200).then(() => { if (calls.length !== n + 1) throw new Error('принудительный пересчёт не сработал'); });
  });
  await tick(250);

  say('\n== Подсказка при вводе подхода ==');
  tab('log');
  setVal($('#exercise-picker'), 'bench');
  click($('#add-exercise'));
  const w0 = doc.querySelector('input[data-e="0"][data-s="0"][data-f="weight"]');
  const r0 = doc.querySelector('input[data-e="0"][data-s="0"][data-f="reps"]');
  // Демо-данные заканчиваются на жиме 88 кг x 5, поэтому такой же подход — рядовой.
  const n3 = calls.length;
  setVal(w0, '88', 'input'); setVal(r0, '5', 'input');
  setVal(r0, '5', 'change');
  await tick(50);
  await t('детерминированная подсказка появляется мгновенно и без модели', () => {
    const h = $('#hint-0-0');
    ok(h && h.textContent.trim().length > 10, 'подсказка пуста: ' + (h && h.textContent));
    ok(/лучш|прошл/i.test(h.textContent), h.textContent);
    eq(calls.length, n3, 'рядовой подход не должен дёргать модель');
  });

  await t('на рядовом подходе модель не подключается и спустя задержку', async () => {
    await tick(1700);
    eq(calls.length, n3);
  });

  // А вот заметно выбивающийся подход обязан получить пояснение от модели.
  reply = 'ПОЯСНЕНИЕ К ПОДХОДУ';
  const n4 = calls.length;
  setVal(w0, '115', 'input'); setVal(r0, '5', 'input');
  setVal(r0, '5', 'change');
  await tick(60);
  await t('необычный подход сразу помечается детерминированно', () => {
    ok(/выше|лучш/i.test($('#hint-0-0').textContent), $('#hint-0-0').textContent);
    eq(calls.length, n4, 'мгновенная часть обязана быть без модели');
  });
  await t('и только потом, с задержкой, дополняется моделью', async () => {
    await tick(1800);
    eq(calls.length, n4 + 1, 'модель должна подключиться ровно один раз');
    ok(/ПОЯСНЕНИЕ К ПОДХОДУ/.test($('#hint-0-0').textContent), $('#hint-0-0').textContent);
  });

  say('\n== Устойчивость ==');
  await t('отказ модели не роняет интерфейс', () => {
    const orig = window.cowork.askClaude;
    window.cowork.askClaude = async () => { throw new Error('сеть недоступна'); };
    tab('coach');
    click($('#coach-review'));
    return tick(200).then(() => {
      ok(/Не удалось обратиться к модели/.test($('#coach-out').textContent), $('#coach-out').textContent);
      ok(!$('#coach-review').disabled, 'кнопка осталась заблокированной');
      window.cowork.askClaude = orig;
    });
  });
  await tick(300);

  await t('за весь прогон не было необработанных ошибок JS', () => eq(jsErrors.length, 0, jsErrors.join(' | ')));

  say(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})().catch(e => { say('ТЕСТ УПАЛ: ' + e.stack); process.exit(1); });
