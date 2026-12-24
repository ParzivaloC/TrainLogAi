/* End-to-end smoke test of the built artifact under jsdom.
   Stubs Chart.js and window.cowork; drives the real DOM handlers. */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); console.log('  ok   ' + name); pass++; }
  catch (e) { console.log('  FAIL ' + name + '\n       ' + e.message); fail++; } };
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m || ''} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

const vc = new VirtualConsole();
const jsErrors = [];
vc.on('jsdomError', e => { if (!/not implemented/i.test(e.message)) jsErrors.push(e.message); });
vc.on('error', (...a) => jsErrors.push(a.join(' ')));

const chartInstances = [], downloads = [];
const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '..', 'dist', 'trainlog.html'), 'utf8'), {
  runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://localhost/', virtualConsole: vc,
  beforeParse(w) {
    w.Chart = class {
      constructor(ctx, cfg) { this.cfg = cfg; this.destroyed = false; chartInstances.push(this); }
      destroy() { this.destroyed = true; }
    };
    // Cyrillic on purpose: also proves the render path does not mangle UTF-8.
    w.cowork = { askClaude: async () => 'ЗАГЛУШКА АНАЛИЗА', callMcpTool: async () => ({}) };
    w.alert = m => { w.__alert = m; };
    w.confirm = () => true;
    w.HTMLCanvasElement.prototype.getContext = () => ({});
    w.URL.createObjectURL = () => 'blob:x';
    w.URL.revokeObjectURL = () => {};
    w.HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
  }
});
const { window } = dom;
const doc = window.document;
const $ = s => doc.querySelector(s);
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const setVal = (el, v, ev = 'input') => { el.value = v; el.dispatchEvent(new window.Event(ev, { bubbles: true })); };

setTimeout(() => { console.error('\nFATAL: smoke test hung (30s)'); process.exit(2); }, 30000).unref();

(async () => {
  // The load event may already have fired by the time we get here.
  if (doc.readyState !== 'complete')
    await new Promise(r => { window.addEventListener('load', r); setTimeout(r, 3000); });
  await new Promise(r => setTimeout(r, 60));

  console.log('\n== Boot ==');
  t('no uncaught JS errors during boot', () => eq(jsErrors.length, 0, jsErrors.join(' | ')));
  t('exercise pickers populated from seed list', () => {
    ok($('#exercise-picker').options.length >= 15, 'picker options: ' + $('#exercise-picker').options.length);
    eq($('#progress-exercise').options.length, $('#exercise-picker').options.length);
  });
  t('log tab active by default', () => ok($('#tab-log').classList.contains('active')));
  t('empty state shown before any input', () => ok(/Пока пусто/.test($('#draft-entries').textContent)));
  t('document language is declared as Russian', () => eq(doc.documentElement.lang, 'ru'));

  console.log('\n== Logging flow ==');
  setVal($('#draft-date'), '2026-07-30', 'change');
  setVal($('#exercise-picker'), 'bench', 'change');
  click($('#add-exercise'));
  t('adding an exercise renders one set row', () => {
    eq(doc.querySelectorAll('#draft-entries .entry').length, 1);
    eq(doc.querySelectorAll('#draft-entries tbody tr:not(.hint-row)').length, 1);
    eq(doc.querySelectorAll('#draft-entries tr.hint-row').length, 1, 'у каждого подхода своя строка подсказки');
  });

  const w0 = doc.querySelector('input[data-e="0"][data-s="0"][data-f="weight"]');
  const r0 = doc.querySelector('input[data-e="0"][data-s="0"][data-f="reps"]');
  setVal(w0, '100'); setVal(r0, '5');
  t('live e1RM cell updates in place to the computed mean', () => {
    const cell = w0.closest('tr').children[4];
    // Точка теперь медиана трёх формул: Бжицки 112.5 < Эпли 116.7 < Марзагао 117.5
    eq(cell.textContent, '116.7 кг');
  });
  t('typing does not re-render and steal focus', () => {
    ok(doc.contains(w0), 'the original input node was replaced');
  });

  click(doc.querySelector('button[data-act="add-set"][data-e="0"]'));
  t('new set inherits the previous set values', () => {
    eq(doc.querySelectorAll('#draft-entries tbody tr:not(.hint-row)').length, 2);
    eq(doc.querySelector('input[data-e="0"][data-s="1"][data-f="weight"]').value, '100');
  });

  setVal($('#exercise-picker'), 'back-squat', 'change');
  click($('#add-exercise'));
  setVal(doc.querySelector('input[data-e="1"][data-s="0"][data-f="weight"]'), '140');
  setVal(doc.querySelector('input[data-e="1"][data-s="0"][data-f="reps"]'), '5');

  click($('#save-session'));
  t('session persisted and draft cleared', () => {
    eq(JSON.parse(window.localStorage.getItem('trainlog.state')).sessions.length, 1);
    ok(/Пока пусто/.test($('#draft-entries').textContent), 'draft not cleared');
  });
  t('saved session appears in the list with tonnage', () => {
    ok(/30\.07\.2026/.test($('#session-list').textContent), 'expected dd.mm.yyyy, got: ' + $('#session-list').textContent.slice(0, 60));
    ok(/Жим лёжа ×2/.test($('#session-list').textContent), $('#session-list').textContent);
    ok(/1700 кг всего/.test($('#session-list').textContent), $('#session-list').textContent); // 100*5*2 + 140*5
  });

  console.log('\n== Validation guards ==');
  click($('#add-exercise'));
  click($('#save-session'));
  t('refuses to save a session with no complete sets', () => {
    ok(/Нечего сохранять/.test(window.__alert || ''), 'no alert raised');
    eq(JSON.parse(window.localStorage.getItem('trainlog.state')).sessions.length, 1);
  });
  click(doc.querySelector('button[data-act="del-entry"][data-e="0"]'));

  console.log('\n== Tabs & charts ==');
  click(doc.querySelector('.tab[data-tab="progress"]'));
  t('progress tab builds a chart only once visible', () => {
    ok($('#tab-progress').classList.contains('active'));
    ok(chartInstances.length >= 1, 'no chart constructed');
  });
  t('e1RM chart carries the uncertainty band datasets', () => {
    const c = chartInstances[chartInstances.length - 1];
    eq(c.cfg.data.datasets.length, 3);
    eq(c.cfg.data.datasets[0].fill, '+1');
    eq(c.cfg.options.maintainAspectRatio, false);
    eq(c.cfg.options.responsive, true);
    eq(c.cfg.data.datasets[2].label, '1ПМ (медиана)');
  });

  setVal($('#progress-exercise'), 'back-squat', 'change');
  t('squat estimate surfaces the Low confidence badge in Russian', () => {
    ok(/Низкая/.test($('#progress-table').textContent), $('#progress-table').textContent);
  });
  t('switching exercise destroys the prior chart (no leak)', () => {
    const destroyed = chartInstances.filter(c => c.destroyed).length;
    ok(destroyed >= 1, 'no chart was destroyed on re-render');
  });

  click(doc.querySelector('.tab[data-tab="volume"]'));
  t('volume chart renders horizontally with regime colouring', () => {
    const c = chartInstances[chartInstances.length - 1];
    eq(c.cfg.options.indexAxis, 'y');
    ok(Array.isArray(c.cfg.data.datasets[0].backgroundColor));
  });
  t('volume table reports fractional sets', () => {
    ok(/Грудь/.test($('#volume-table').textContent));
    ok(/Трицепс/.test($('#volume-table').textContent), 'indirect muscle missing');
  });
  t('no MRV / overtraining alarm language in USER-VISIBLE text', () => {
    // textContent includes inline <script> source, which legitimately contains
    // "не утверждай, что число подходов слишком большое" inside the Coach prompt. Strip it.
    const clone = doc.body.cloneNode(true);
    clone.querySelectorAll('script').forEach(s => s.remove());
    ok(!/перетрен|слишком (большой|много) объ|превысил/i.test(clone.textContent),
       'unsupported ceiling language present');
  });

  console.log('\n== Coach (askClaude) ==');
  click(doc.querySelector('.tab[data-tab="coach"]'));
  t('askClaude does NOT fire on load or tab switch', () => eq($('#coach-out').textContent.trim(), ''));
  click($('#coach-review'));
  await new Promise(r => setTimeout(r, 40));
  t('button press invokes askClaude and renders the answer without mangling Cyrillic', () => {
    ok(/ЗАГЛУШКА АНАЛИЗА/.test($('#coach-out').textContent), $('#coach-out').textContent);
  });
  t('coach prompt instructs the model to answer in Russian', () => {
    const src = Array.from(doc.querySelectorAll('script')).map(s => s.textContent).join('');
    ok(/Отвечай ПО-РУССКИ/.test(src), 'общий блок тона обязан фиксировать язык для всех запросов');
  });
  t('coach buttons re-enabled after the call resolves', () => eq($('#coach-review').disabled, false));

  console.log('\n== Persistence & data tab ==');
  click(doc.querySelector('.tab[data-tab="data"]'));
  click($('#wipe')); // isolate the demo fixture from the manually logged session above
  click($('#load-demo'));
  t('demo data loads 16 sessions (8 weeks x 2 days)', () => {
    eq(JSON.parse(window.localStorage.getItem('trainlog.state')).sessions.length, 16);
  });
  t('demo bench data trips the stall detector', () => {
    setVal($('#progress-exercise'), 'bench', 'change');
    click(doc.querySelector('.tab[data-tab="progress"]'));
    ok(/Плато/.test($('#stall-verdict').textContent), $('#stall-verdict').textContent);
  });
  t('demo squat data reads as progressing', () => {
    setVal($('#progress-exercise'), 'back-squat', 'change');
    ok(/Прогресс/.test($('#stall-verdict').textContent), $('#stall-verdict').textContent);
  });

  t('unit toggle propagates to labels in Russian', () => {
    setVal($('#unit-toggle'), 'lb', 'change');
    click(doc.querySelector('.tab[data-tab="log"]'));
    ok(/фн всего/.test($('#session-list').textContent), $('#session-list').textContent);
    setVal($('#unit-toggle'), 'kg', 'change');
    ok(/кг всего/.test($('#session-list').textContent), $('#session-list').textContent);
  });

  console.log('\n== Localisation sweep ==');
  t('ZERO latin in UI text apart from proper nouns', () => {
    // Имена собственные переводить нельзя: это названия продуктов и моделей.
    const PROPER = /Cowork|Anthropic|Haiku|Sonnet|DiStasio/g;
    const clone = doc.body.cloneNode(true);
    clone.querySelectorAll('script').forEach(s => s.remove());
    const leftovers = clone.textContent.replace(PROPER, '').match(/[A-Za-z]{2,}/g);
    ok(!leftovers, 'untranslated tokens: ' + JSON.stringify([...new Set(leftovers || [])]));
  });
  t('ZERO latin in visible attributes, apart from the cited surname', () => {
    // "DiStasio" is an author surname inside a citation and must stay as printed.
    const bad = [];
    for (const el of doc.querySelectorAll('*'))
      for (const a of ['title', 'placeholder', 'aria-label', 'alt']) {
        // sk-ant- — обязательный префикс ключа Anthropic, он должен быть виден как есть.
        const v = (el.getAttribute(a) || '').replace(/DiStasio|sk-ant-|Cowork|Anthropic/g, '');
        if (/[A-Za-z]{2,}/.test(v)) bad.push(`${a}="${v.slice(0, 60)}"`);
      }
    eq(bad.length, 0, bad.join(' | '));
  });
  t('page title and heading are Russian', () => {
    eq(doc.title, 'Дневник тренировок');
    eq(doc.querySelector('h1').textContent, 'Дневник тренировок');
  });
  t('all six tab labels are Russian', () => {
    const labels = Array.from(doc.querySelectorAll('.tab')).map(t => t.textContent);
    eq(labels.join('|'), 'Журнал|Прогресс|Объём|Тренер|Профиль|Данные');
  });
  t('every exercise option is Russian', () => {
    const bad = Array.from($('#exercise-picker').options).map(o => o.textContent).filter(x => /[A-Za-z]{2,}/.test(x));
    eq(bad.length, 0, 'untranslated: ' + bad.join(', '));
  });

  console.log('\n== Date localisation ==');
  t('session list shows ДД.ММ.ГГГГ, never ISO', () => {
    const dates = Array.from(doc.querySelectorAll('#session-list strong')).map(e => e.textContent.trim());
    ok(dates.length, 'no sessions rendered');
    const iso = dates.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
    eq(iso.length, 0, 'ISO leaked: ' + iso.join(', '));
    ok(dates.every(d => /^\d{2}\.\d{2}\.\d{4}$/.test(d)), 'unexpected format: ' + dates[0]);
  });
  t('progress table shows ДД.ММ.ГГГГ', () => {
    click(doc.querySelector('.tab[data-tab="progress"]'));
    const first = doc.querySelector('#progress-table tbody td');
    ok(/^\d{2}\.\d{2}\.\d{4}$/.test(first.textContent.trim()), 'got: ' + first.textContent);
  });
  t('chart axis uses short Russian dates like «30 июл»', () => {
    const labels = chartInstances[chartInstances.length - 1].cfg.data.labels;
    ok(labels.every(l => /^\d{1,2} (янв|фев|мар|апр|мая|июн|июл|авг|сен|окт|ноя|дек)$/.test(l)),
       'got: ' + JSON.stringify(labels.slice(0, 3)));
  });
  t('sort order still keyed on ISO, not the display string', () => {
    // Display is dd.mm.yyyy which sorts wrong lexically; the store must stay ISO.
    const st = JSON.parse(window.localStorage.getItem('trainlog.state'));
    const dates = st.sessions.map(s => s.date);
    ok(dates.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)), 'store must keep ISO dates');
    eq(dates.join(','), dates.slice().sort().join(','), 'sessions not chronologically sorted');
  });
  t('export filename is Russian with a .json extension', () => {
    click(doc.querySelector('.tab[data-tab="data"]'));
    click($('#export'));
    const name = downloads[downloads.length - 1];
    ok(/^дневник-тренировок-\d{4}-\d{2}-\d{2}\.json$/.test(name), 'got: ' + name);
  });

  t('state survives a reload from localStorage', () => {
    const raw = window.localStorage.getItem('trainlog.state');
    const parsed = JSON.parse(raw);
    eq(parsed.schemaVersion, 6);
    ok(parsed.sessions.length > 0);
  });

  t('erase resets to a clean default state', () => {
    click(doc.querySelector('.tab[data-tab="data"]'));
    click($('#wipe'));
    eq(JSON.parse(window.localStorage.getItem('trainlog.state')).sessions.length, 0);
  });

  t('still no uncaught JS errors after full interaction sweep', () => eq(jsErrors.length, 0, jsErrors.join(' | ')));

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
