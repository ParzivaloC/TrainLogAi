/* Полный аудит локализации: текстовые узлы, атрибуты, конфиги Chart.js,
   строки диалогов, имена файлов и форматы дат. Ничего не whitelist-им заранее —
   сначала смотрим, что реально осталось. */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

// Синхронный вывод: при kill по таймауту буферизованный stdout теряется.
const say = (...a) => fs.writeSync(1, a.join(' ') + '\n');
const step = s => say('· ' + s);

const vc = new VirtualConsole();
const charts = [], dialogs = [], downloads = [];

step('строим JSDOM');
const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '..', 'dist', 'trainlog.html'), 'utf8'), {
  runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://localhost/', virtualConsole: vc,
  beforeParse(w) {
    w.Chart = class { constructor(c, cfg) { this.cfg = cfg; charts.push(cfg); } destroy() {} };
    w.cowork = { askClaude: async () => 'ответ', callMcpTool: async () => ({}) };
    w.alert = m => dialogs.push('alert: ' + m);
    w.confirm = m => { dialogs.push('confirm: ' + m); return true; };
    w.HTMLCanvasElement.prototype.getContext = () => ({});
    w.URL.createObjectURL = () => 'blob:x';
    w.URL.revokeObjectURL = () => {};
    // Перехватываем на прототипе, а не подменяя document.createElement:
    // подмена createElement ломает внутренние вызовы jsdom.
    w.HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
  }
});
step('JSDOM построен');
const { window } = dom; const doc = window.document;
const $ = s => doc.querySelector(s);
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const setVal = (el, v, ev = 'change') => { el.value = v; el.dispatchEvent(new window.Event(ev, { bubbles: true })); };

const LATIN = /[A-Za-z]{2,}/g;
const findings = [];
const report = (where, text) => {
  const hits = String(text).match(LATIN);
  if (hits) findings.push({ where, text: String(text).slice(0, 120), hits: [...new Set(hits)] });
};

setTimeout(() => { say('!! аудит завис'); process.exit(2); }, 20000).unref();

(async () => {
  step('ждём load');
  if (doc.readyState !== 'complete') await new Promise(r => { window.addEventListener('load', r); setTimeout(r, 3000); });
  await new Promise(r => setTimeout(r, 50));

  // Заполняем данными, чтобы отрисовались все динамические ветки.
  step('демо-данные');      click($('#load-demo'));
  step('вкладка Прогресс'); click(doc.querySelector('.tab[data-tab="progress"]'));
  step('вкладка Объём');    click(doc.querySelector('.tab[data-tab="volume"]'));
  step('черновик');         setVal($('#exercise-picker'), 'bench'); click($('#add-exercise'));
  step('Тренер');           click(doc.querySelector('.tab[data-tab="coach"]')); click($('#coach-review'));
  await new Promise(r => setTimeout(r, 40));
  step('экспорт');          click(doc.querySelector('.tab[data-tab="data"]')); click($('#export'));
  step('пустое сохранение');click(doc.querySelector('.tab[data-tab="log"]')); click($('#save-session'));
  step('удаление сессии');
  const delBtn = doc.querySelector('button[data-act="del-session"]');
  if (delBtn) click(delBtn);           // -> confirm
  step('обход DOM');

  say('\n=== 1. ТЕКСТОВЫЕ УЗЛЫ ===');
  const walker = doc.createTreeWalker(doc.body, window.NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    if (n.parentElement.closest('script,style')) continue;
    const s = n.textContent.trim();
    if (s) report('текст <' + n.parentElement.tagName.toLowerCase() + '>',
                  s.replace(/DiStasio|Cowork|Anthropic|Haiku|Sonnet/g, ''));
  }

  say('=== 2. ВИДИМЫЕ АТРИБУТЫ ===');
  // Разрешено: фамилия в цитате, имена собственные и обязательный префикс ключа.
  const ALLOWED = /DiStasio|Cowork|Anthropic|Haiku|Sonnet|sk-ant-/g;
  for (const el of doc.querySelectorAll('*')) {
    for (const a of ['title', 'placeholder', 'aria-label', 'alt', 'label']) {
      const v = el.getAttribute(a);
      if (v) report(`${a}=<${el.tagName.toLowerCase()}>`, v.replace(ALLOWED, ''));
    }
  }

  say('=== 3. КОНФИГИ CHART.JS ===');
  charts.forEach((cfg, i) => {
    (cfg.data.datasets || []).forEach(d => report(`график#${i} dataset.label`, d.label || ''));
    (cfg.data.labels || []).forEach(l => report(`график#${i} подпись оси`, l));
    for (const [ax, o] of Object.entries(cfg.options.scales || {}))
      if (o.title && o.title.text) report(`график#${i} ось ${ax}`, o.title.text);
  });

  say('=== 4. ТУЛТИПЫ ГРАФИКОВ (вызываем колбэки) ===');
  charts.forEach((cfg, i) => {
    const cb = cfg.options.plugins && cfg.options.plugins.tooltip && cfg.options.plugins.tooltip.callbacks;
    if (cb && cb.afterBody) {
      try { (cb.afterBody([{ dataIndex: 0 }]) || []).forEach(line => report(`график#${i} тултип`, line)); }
      catch (e) { say('   !! тултип упал: ' + e.message); }
    }
  });

  say('=== 5. ДИАЛОГИ ===');
  // Срезаем служебный префикс аудита, иначе он сам себя ловит как латиницу.
  dialogs.forEach(d => report('диалог', d.replace(/^(alert|confirm): /, '')));

  say('=== 6. ИМЯ ФАЙЛА ЭКСПОРТА ===');
  // Расширение .json — часть формата, а не текст интерфейса.
  downloads.forEach(d => report('имя файла', String(d).replace(/\.json$/, '')));

  say('=== 7. ФОРМАТ ДАТ ===');
  const dateCells = Array.from(doc.querySelectorAll('#progress-table td, #session-list strong'))
    .map(e => e.textContent.trim()).filter(t => /^\d{4}-\d{2}-\d{2}$/.test(t));
  if (dateCells.length) say(`   ISO-формат вместо русского: ${dateCells.length} шт., напр. ${dateCells[0]}`);
  const axisDates = charts.flatMap(c => c.data.labels || []).filter(l => /^\d{4}-\d{2}-\d{2}$/.test(l));
  if (axisDates.length) say(`   ISO-даты на оси графика: ${axisDates.length} шт., напр. ${axisDates[0]}`);
  say(`   <input type="date"> — нативный виджет, локаль берётся из ОС/браузера`);

  say('\n=== НАЙДЕНО ЛАТИНИЦЫ: ' + findings.length + ' ===');
  const byToken = {};
  for (const f of findings) for (const h of f.hits) (byToken[h] = byToken[h] || []).push(f.where);
  for (const [tok, wheres] of Object.entries(byToken).sort((a, b) => b[1].length - a[1].length))
    say(`  «${tok}» ×${wheres.length}  — ${[...new Set(wheres)].slice(0, 3).join(', ')}`);
  say('');
  process.exit(0);
})().catch(e => { say("АУДИТ УПАЛ: " + e.stack); process.exit(1); });
