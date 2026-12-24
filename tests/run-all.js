/* Последовательный прогон всех наборов с общим итогом.
   Последовательно, а не параллельно: каждый набор поднимает
   свой JSDOM, и параллельный запуск исказил бы замеры времени. */
const { execFileSync } = require('child_process');
const path = require('path');

const SUITES = [
  ['unit',        'Формулы, объём, каталог'],
  ['diagnostics', 'Правила поиска ошибок'],
  ['ai',          'Слой модели: чат, кэш, подсказки'],
  ['fixes',       'Единицы, свои упражнения, правка сессий'],
  ['warmup',      'Разминка, вес тела, рекорды, импорт'],
  ['history',     'Шаблоны, повтор, календарь, таймер'],
  ['pwa',         'Автономная сборка и режимы модели'],
  ['smoke',       'Сквозной прогон интерфейса'],
  ['migration',   'Миграции хранилища']
];

let total = 0, failed = 0;
for (const [name, desc] of SUITES) {
  const file = path.join(__dirname, `${name}.test.js`);
  process.stdout.write(`${name.padEnd(12)} ${desc.padEnd(38)} `);
  try {
    const out = execFileSync(process.execPath, [file], { encoding: 'utf8', timeout: 60000 });
    const m = out.match(/(\d+) passed, (\d+) failed/);
    if (!m) { console.log('НЕТ ИТОГА'); failed++; continue; }
    total += +m[1];
    if (+m[2] > 0) {
      failed++; console.log(`${m[1]} ok, ${m[2]} ПАДЕНИЙ`);
      // Только строки падений: полный вывод набора заваливает консоль.
      out.split('\n').filter(l => /FAIL/.test(l) || /^\s{7}/.test(l)).forEach(l => console.log('   ' + l.trim()));
    }
    else console.log(`${m[1]} ok`);
  } catch (e) {
    failed++;
    console.log('СБОЙ ЗАПУСКА');
    const txt = (e.stdout || '') + (e.stderr || '');
    // Стек модуля бесполезен — показываем первую содержательную строку.
    const first = txt.split('\n').find(l => /Error|error|FAIL/.test(l)) || txt.split('\n')[0];
    console.log('   ' + (first || '').trim().slice(0, 160));
  }
}
console.log('\n' + '-'.repeat(64));
console.log(failed ? `ПРОВАЛ: наборов с падениями — ${failed}` : `ВСЁ ЗЕЛЁНОЕ: ${total} тестов`);
process.exit(failed ? 1 : 0);
