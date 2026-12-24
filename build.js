/* Две цели сборки из одного исходника:
   1. dist/trainlog.html — артефакт Cowork. Chart.js подключается тегом
      с CDN и проверкой целостности.
   2. dist/pwa/index.html — автономное приложение. Chart.js вшит в файл,
      манифест, service worker и иконки копируются из src/pwa. Ни одного
      обращения в сеть при запуске — в зале связи может не быть.

   Сборка детерминирована: dist/ можно удалить целиком, и npm run build
   восстановит обе цели только из src/ и node_modules/.
*/
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const SRC  = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const PWA_STATIC = ['manifest.webmanifest', 'sw.js', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];

/* Порядок важен: каждый следующий слой использует классы предыдущих. */
const SOURCES = [
  'domain/catalog.js',
  'domain/units.js',
  'domain/timer.js',
  'domain/session.js',
  'domain/core.js',
  'domain/records.js',
  'domain/evidence.js',
  'data/store.js',
  'app.js'
];

const stripNodeOnly = t => t.replace(/\/\*__NODE_ONLY_START__\*\/[\s\S]*?\/\*__NODE_ONLY_END__\*\//g, '');
const stripExports  = t => t.replace(/\nif \(typeof module[\s\S]*$/m, '');

let js = '';
for (const rel of SOURCES) {
  const file = path.join(SRC, rel);
  if (!fs.existsSync(file)) { console.error('FATAL: нет исходника ' + rel); process.exit(1); }
  let code = stripNodeOnly(fs.readFileSync(file, 'utf8'));
  code = stripExports(code);
  if (/\brequire\s*\(/.test(code) || /module\.exports/.test(code)) {
    console.error('FATAL: в бандл просочился Node-код из ' + rel); process.exit(1);
  }
  js += `\n/* ===== ${rel} ===== */\n` + code + '\n';
}

const shell = fs.readFileSync(path.join(SRC, 'shell.html'), 'utf8');
if (/<\/script>/i.test(js)) { console.error('FATAL: литерал </script> в коде сломает вставку'); process.exit(1); }
const base = shell.replace('/*__CORE__*/', () => js).replace('/*__APP__*/', '');
if (base.includes('__CORE__') || base.includes('__APP__')) { console.error('FATAL: плейсхолдер не подставлен'); process.exit(1); }

/* ---------- цель 1: артефакт ---------- */
fs.mkdirSync(DIST, { recursive: true });
fs.writeFileSync(path.join(DIST, 'trainlog.html'), base);
console.log('dist/trainlog.html (артефакт) —', (base.length / 1024).toFixed(1), 'КБ');

/* ---------- цель 2: PWA ---------- */
const CDN_TAG = /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/chart\.js[^>]*><\/script>/;
if (!CDN_TAG.test(base)) { console.error('FATAL: тег Chart.js не найден — нечего заменять'); process.exit(1); }

const chartPath = path.join(ROOT, 'node_modules', 'chart.js', 'dist', 'chart.umd.js');
if (!fs.existsSync(chartPath)) {
  console.error('FATAL: нет ' + chartPath + '. Выполни: npm install chart.js@4.5.0');
  process.exit(1);
}
const chart = fs.readFileSync(chartPath, 'utf8');
if (/<\/script>/i.test(chart)) { console.error('FATAL: в Chart.js есть литерал </script>'); process.exit(1); }

let pwa = base.replace(CDN_TAG,
  '<link rel="manifest" href="manifest.webmanifest">\n' +
  '<link rel="icon" href="icon-192.png">\n' +
  '<link rel="apple-touch-icon" href="icon-192.png">\n' +
  '<script>/* Chart.js 4.5.0 вшит целиком: приложение обязано работать без сети */\n' +
  chart + '\n</script>');

// Регистрация service worker — только для настоящего хостинга.
pwa = pwa.replace('</body>', `<script>
// Service worker нужен только веб-версии: он даёт офлайн на хостинге.
//
// В приложении Capacitor его регистрировать НЕЛЬЗЯ. Страница там грузится
// с https://localhost, то есть условие протокола выполнилось бы, и worker
// закэшировал бы index.html. После установки нового APK пользователь
// продолжал бы видеть старую версию из кэша. Файлы там и так локальные,
// офлайн работает без всякого кэша.
const insideNativeApp = !!(window.Capacitor || window.cordova);
if ('serviceWorker' in navigator && !insideNativeApp &&
    (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW не зарегистрирован:', e));
  });
} else if (insideNativeApp && 'serviceWorker' in navigator) {
  // Снимаем worker, если он остался от сборки, сделанной до этой правки.
  navigator.serviceWorker.getRegistrations()
    .then(rs => rs.forEach(r => r.unregister()))
    .catch(() => {});
}
</script>
</body>`);

// Статические файлы PWA копируются сборщиком, а не лежат в dist/ вручную.
const pwaDir = path.join(DIST, 'pwa');
fs.rmSync(pwaDir, { recursive: true, force: true });
fs.mkdirSync(pwaDir, { recursive: true });
for (const f of PWA_STATIC) {
  const from = path.join(SRC, 'pwa', f);
  if (!fs.existsSync(from)) { console.error('FATAL: нет статического файла src/pwa/' + f); process.exit(1); }
  fs.copyFileSync(from, path.join(pwaDir, f));
}
fs.writeFileSync(path.join(pwaDir, 'index.html'), pwa);
console.log('dist/pwa/index.html (автономное) —', (pwa.length / 1024).toFixed(1), 'КБ, Chart.js вшит');
console.log('dist/pwa: скопированы ' + PWA_STATIC.join(', '));

if (/cdn\.jsdelivr|https:\/\/cdn\./.test(pwa.replace(/https:\/\/(pubmed|peerj|arxiv|www|opensiuc|sportrxiv|journals|link)[^"']*/g, ''))) {
  console.error('FATAL: в PWA осталась ссылка на CDN — офлайн сломается');
  process.exit(1);
}
console.log('проверка: внешних скриптов в PWA нет');
