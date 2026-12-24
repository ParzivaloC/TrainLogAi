/* Тесты автономной сборки: офлайн-целостность, манифест, service worker
   и три режима работы модели (Cowork / свой ключ / без модели). */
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

const P = f => path.join(__dirname, '..', 'dist', 'pwa', f);
const html = fs.readFileSync(P('index.html'), 'utf8');

setTimeout(() => { say('!! тест PWA завис'); process.exit(2); }, 25000).unref();

(async () => {

  say('\n== Офлайн-целостность ==');

  await t('в автономной сборке нет ни одного внешнего скрипта или стиля', () => {
    const tags = html.match(/<(script|link)[^>]*(src|href)="https?:\/\/[^"]+"/gi) || [];
    // Ссылки на исследования в подвале — это <a>, они допустимы и не блокируют запуск.
    const blocking = tags.filter(x => !/rel="noopener"/.test(x));
    eq(blocking.length, 0, 'блокирующие внешние ресурсы: ' + blocking.join(' | '));
  });

  await t('Chart.js вшит в файл целиком, а не подключён', () => {
    ok(!/cdn\.jsdelivr/.test(html), 'осталась ссылка на CDN');
    ok(/Chart\.js v4\.5\.0|chart\.js v4\.5\.0/i.test(html) || html.length > 250000,
       'библиотека не похожа на вшитую');
  });

  await t('манифест подключён и иконки на месте', () => {
    ok(/<link rel="manifest" href="manifest\.webmanifest">/.test(html));
    for (const f of ['manifest.webmanifest', 'sw.js', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'])
      ok(fs.existsSync(P(f)), 'нет файла ' + f);
  });

  say('\n== Манифест ==');
  const man = JSON.parse(fs.readFileSync(P('manifest.webmanifest'), 'utf8'));

  await t('обязательные поля установки заполнены', () => {
    ok(man.name && man.short_name, 'нет имени');
    eq(man.display, 'standalone', 'без standalone не будет своего окна');
    ok(man.start_url, 'нет start_url');
    eq(man.lang, 'ru');
  });

  await t('есть иконка 192 и 512 — минимум для установки на Android', () => {
    const sizes = man.icons.map(i => i.sizes);
    ok(sizes.includes('192x192'), 'нет 192');
    ok(sizes.includes('512x512'), 'нет 512');
  });

  await t('есть maskable-иконка, иначе Android обрежет её в круге', () => {
    ok(man.icons.some(i => i.purpose === 'maskable'), 'нет maskable');
  });

  await t('пути в манифесте относительные — иначе сломается на GitHub Pages в подпапке', () => {
    ok(!man.start_url.startsWith('/'), 'start_url абсолютный: ' + man.start_url);
    ok(!man.scope.startsWith('/'), 'scope абсолютный: ' + man.scope);
    man.icons.forEach(i => ok(!i.src.startsWith('/'), 'иконка по абсолютному пути: ' + i.src));
  });

  say('\n== Service worker ==');
  const sw = fs.readFileSync(P('sw.js'), 'utf8');

  await t('оболочка кэшируется, включая манифест и иконки', () => {
    ok(/index\.html/.test(sw) && /manifest\.webmanifest/.test(sw) && /icon-192/.test(sw));
  });
  await t('запросы к модели НЕ кэшируются', () => {
    ok(/api\.anthropic\.com/.test(sw), 'нет исключения для api.anthropic.com');
    ok(/hostname === 'api\.anthropic\.com'\)\s*return/.test(sw), 'исключение не возвращает управление сети');
  });
  await t('старые версии кэша удаляются при активации', () => ok(/caches\.delete/.test(sw)));
  await t('навигация в офлайне падает обратно на оболочку', () => ok(/req\.mode === 'navigate'/.test(sw)));
  await t('регистрация SW не выполняется вне защищённого источника', () => {
    ok(/location\.protocol === 'https:'/.test(html), 'нет проверки протокола');
    ok(/localhost/.test(html), 'нет исключения для локальной отладки');
  });
  await t('в приложении Capacitor SW НЕ регистрируется — иначе APK застрянет на старой версии', () => {
    // Страница там живёт на https://localhost, и проверки протокола мало.
    ok(/window\.Capacitor/.test(html), 'нет проверки на нативное приложение');
    ok(/!insideNativeApp/.test(html), 'проверка есть, но не влияет на регистрацию');
    ok(/unregister/.test(html), 'нет снятия worker, оставшегося от прежней сборки');
  });

  say('\n== Мобильная вёрстка (структурные проверки) ==');
  // Отрисовать страницу здесь нечем: jsdom не считает layout.
  // Поэтому проверяем требования, которые проверяемы статически.
  const css = (html.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
  const mobile = (css.match(/@media \(max-width: 700px\)\s*\{[\s\S]*?\n\}/) || [])[0] || '';

  await t('viewport учитывает вырез экрана', () =>
    ok(/viewport-fit=cover/.test(html), 'нет viewport-fit=cover'));
  await t('задан цвет темы — иначе строка состояния будет белой', () =>
    ok(/<meta name="theme-color"/.test(html)));
  await t('есть мобильная секция стилей', () => ok(mobile.length > 200, 'медиазапрос не найден'));
  await t('навигация переезжает вниз под большой палец', () => {
    ok(/nav\s*\{[^}]*position:\s*fixed/.test(mobile), 'nav не зафиксирована');
    ok(/bottom:\s*0/.test(mobile), 'nav не прижата к низу');
  });
  await t('учтены безопасные зоны экрана', () =>
    ok(/env\(safe-area-inset-bottom\)/.test(mobile), 'нет отступа под системную панель'));
  await t('таблица подходов превращается в сетку, а не скроллится вбок', () =>
    ok(/table\.sets[^{]*\{[^}]*display:\s*block/.test(mobile) && /grid-template-columns/.test(mobile)));
  await t('поля ввода не мельче 16px — иначе браузер зумит страницу при фокусе', () =>
    ok(/font-size:\s*16px/.test(mobile), 'нет правила 16px для полей'));
  await t('широкие таблицы данных прокручиваются внутри себя', () =>
    ok(/overflow-x:\s*auto/.test(mobile), 'нет горизонтальной прокрутки для таблиц'));
  await t('числовым полям задана числовая клавиатура', () => {
    const n = (html.match(/inputmode="(decimal|numeric)"/g) || []).length;
    ok(n >= 3, 'найдено только ' + n + ' полей с числовой клавиатурой');
  });
  await t('есть отдельная сетка для узких экранов', () =>
    ok(/@media \(max-width: 359px\)/.test(css), 'нет правил для экранов уже 360px'));

  say('\n== Режимы работы модели ==');

  /** Поднимает приложение с заданным окружением. */
  function boot({ cowork, fetchImpl } = {}) {
    const vc = new VirtualConsole();
    const errs = [];
    vc.on('jsdomError', e => { if (!/not implemented/i.test(e.message)) errs.push(e.message); });
    const d = new JSDOM(html, {
      runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://example.github.io/trainlog/',
      virtualConsole: vc,
      beforeParse(w) {
        w.HTMLCanvasElement.prototype.getContext = () => ({});
        w.confirm = () => true;
        if (cowork) w.cowork = cowork;
        if (fetchImpl) w.fetch = fetchImpl;
      }
    });
    return { dom: d, w: d.window, doc: d.window.document, errs };
  }
  const ready = async w => {
    if (w.document.readyState !== 'complete')
      await new Promise(r => { w.addEventListener('load', r); setTimeout(r, 3000); });
    await new Promise(r => setTimeout(r, 80));
  };

  /* --- режим 1: без модели вообще --- */
  {
    const { w, doc, errs } = boot({});
    await ready(w);
    const $ = s => doc.querySelector(s);
    const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));

    await t('без Cowork и без ключа приложение запускается без ошибок', () => eq(errs.length, 0, errs.join(' | ')));

    await t('состояние модели показано как недоступное', () => {
      click(doc.querySelector('.tab[data-tab="profile"]'));
      ok(/недоступна/.test($('#ai-state').textContent), $('#ai-state').textContent);
    });

    await t('кнопки разборов и чата заблокированы', () => {
      click(doc.querySelector('.tab[data-tab="coach"]'));
      for (const sel of ['#coach-review', '#coach-stall', '#coach-next', '#chat-send'])
        eq($(sel).disabled, true, sel + ' должен быть заблокирован');
    });

    await t('ГЛАВНОЕ: диагностика полностью работает без модели', () => {
      click(doc.querySelector('.tab[data-tab="data"]'));
      click($('#load-demo'));
      click(doc.querySelector('.tab[data-tab="coach"]'));
      ok($('#coach-findings').querySelectorAll('.finding').length > 0, 'находок нет');
      ok(/Основание:/.test($('#coach-findings').textContent), 'нет ссылки на доказательную базу');
    });

    await t('графики и оценка максимума тоже работают', () => {
      click(doc.querySelector('.tab[data-tab="progress"]'));
      ok($('#progress-table').textContent.length > 50, 'таблица прогресса пуста');
      ok(/Плато|Прогресс/.test($('#stall-verdict').textContent), $('#stall-verdict').textContent);
    });

    await t('нажатие на заблокированную кнопку не роняет приложение', () => {
      click(doc.querySelector('.tab[data-tab="coach"]'));
      $('#coach-review').disabled = false;         // имитируем обход блокировки
      click($('#coach-review'));
      return new Promise(r => setTimeout(r, 80)).then(() => {
        ok(/нет доступа к модели|ключ/i.test($('#coach-out').textContent), $('#coach-out').textContent);
        eq(errs.length, 0, errs.join(' | '));
      });
    });
  }

  /* --- режим 2: свой ключ --- */
  {
    const requests = [];
    const fetchImpl = async (url, opts) => {
      requests.push({ url: String(url), opts });
      return {
        ok: true, status: 200,
        json: async () => ({ content: [{ type: 'text', text: 'ОТВЕТ ПО КЛЮЧУ' }] })
      };
    };
    const { w, doc, errs } = boot({ fetchImpl });
    await ready(w);
    const $ = s => doc.querySelector(s);
    const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const setVal = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('change', { bubbles: true })); };

    click(doc.querySelector('.tab[data-tab="data"]'));
    click($('#load-demo'));
    click(doc.querySelector('.tab[data-tab="profile"]'));
    setVal($('#api-key'), 'sk-ant-test-000');

    await t('после ввода ключа режим переключается', () =>
      ok(/свой ключ/.test($('#ai-state').textContent), $('#ai-state').textContent));

    await t('поле ключа маскируется сразу после ввода', () =>
      ok(/^•+$/.test($('#api-key').value), 'ключ остался в поле открытым: ' + $('#api-key').value));

    click(doc.querySelector('.tab[data-tab="coach"]'));
    await t('кнопки разборов разблокированы', () => eq($('#coach-review').disabled, false));

    click($('#coach-review'));
    await new Promise(r => setTimeout(r, 150));

    await t('запрос ушёл напрямую в Anthropic', () => {
      eq(requests.length, 1, 'ожидался ровно один запрос');
      eq(requests[0].url, 'https://api.anthropic.com/v1/messages');
      eq(requests[0].opts.method, 'POST');
    });

    await t('заголовки корректны, включая явное согласие на вызов из браузера', () => {
      const h = requests[0].opts.headers;
      eq(h['x-api-key'], 'sk-ant-test-000');
      eq(h['anthropic-version'], '2023-06-01');
      eq(h['anthropic-dangerous-direct-browser-access'], 'true');
    });

    await t('в теле — выбранная модель и весь контекст с доказательной базой', () => {
      const body = JSON.parse(requests[0].opts.body);
      ok(/^claude-/.test(body.model), 'модель не задана: ' + body.model);
      ok(body.max_tokens > 0);
      const content = body.messages[0].content;
      ok(/Отвечай ПО-РУССКИ/.test(content), 'не зафиксирован язык');
      ok(/доказательная_база/.test(content), 'нет доказательной базы');
      ok(/находки_диагностики/.test(content), 'нет находок диагностики');
    });

    await t('ответ модели отрисован', () =>
      ok(/ОТВЕТ ПО КЛЮЧУ/.test($('#coach-out').textContent), $('#coach-out').textContent));

    await t('КЛЮЧ НЕ ПОПАДАЕТ В РЕЗЕРВНУЮ КОПИЮ', () => {
      const st = JSON.parse(w.localStorage.getItem('trainlog.state'));
      eq(st.apiKey, 'sk-ant-test-000', 'ключ должен храниться локально');
      // Экспорт обязан его вырезать: файл уезжает в облако или мессенджер.
      const exported = w.eval('JSON.stringify(Store.exportable())');
      ok(!/sk-ant-test-000/.test(exported), 'ключ утёк в экспорт!');
      ok(/sessions/.test(exported), 'экспорт пустой');
    });

    await t('удаление ключа возвращает режим без модели', () => {
      click(doc.querySelector('.tab[data-tab="profile"]'));
      click($('#api-key-clear'));
      eq(JSON.parse(w.localStorage.getItem('trainlog.state')).apiKey, '');
      ok(/недоступна/.test($('#ai-state').textContent));
    });

    await t('за прогон не было необработанных ошибок', () => eq(errs.length, 0, errs.join(' | ')));
  }

  /* --- режим 3: ошибки API --- */
  {
    let status = 401;
    const fetchImpl = async () => ({
      ok: false, status,
      json: async () => ({ error: { message: 'invalid x-api-key' } })
    });
    const { w, doc } = boot({ fetchImpl });
    await ready(w);
    const $ = s => doc.querySelector(s);
    const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const setVal = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('change', { bubbles: true })); };

    click(doc.querySelector('.tab[data-tab="data"]'));
    click($('#load-demo'));
    click(doc.querySelector('.tab[data-tab="profile"]'));
    setVal($('#api-key'), 'sk-ant-bad');
    click(doc.querySelector('.tab[data-tab="coach"]'));
    click($('#coach-review'));
    await new Promise(r => setTimeout(r, 150));

    await t('неверный ключ объясняется человеческим языком, а не кодом 401', () => {
      const txt = $('#coach-out').textContent;
      ok(/[Кк]люч отклонён/.test(txt), txt);
      ok(!/401/.test(txt), 'показан голый код ошибки');
    });

    await t('кнопки разблокируются после ошибки', () => eq($('#coach-review').disabled, false));
  }

  say('\n== Нативный HTTP в приложении Capacitor ==');
  {
    const native = [];
    const { w, doc } = boot({
      fetchImpl: async () => { throw new Error('CORS: предполётный запрос отклонён'); }
    });
    // Мост Capacitor появляется до старта приложения.
    w.CapacitorHttp = {
      post: async opts => { native.push(opts); return { status: 200, data: { content: [{ text: 'ЧЕРЕЗ НАТИВНЫЙ МОСТ' }] } }; }
    };
    await ready(w);
    const $ = s => doc.querySelector(s);
    const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const setVal = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('change', { bubbles: true })); };

    click(doc.querySelector('.tab[data-tab="data"]'));
    click($('#load-demo'));
    click(doc.querySelector('.tab[data-tab="profile"]'));
    setVal($('#api-key'), 'sk-ant-native');
    click(doc.querySelector('.tab[data-tab="coach"]'));
    click($('#coach-review'));
    await new Promise(r => setTimeout(r, 150));

    await t('при наличии моста запрос идёт мимо fetch — иначе CORS уронил бы его', () => {
      eq(native.length, 1, 'нативный мост не использован');
      eq(native[0].url, 'https://api.anthropic.com/v1/messages');
      eq(native[0].headers['x-api-key'], 'sk-ant-native');
      ok(native[0].data && native[0].data.messages, 'тело запроса не передано объектом');
    });
    await t('ответ из нативного моста отрисован', () =>
      ok(/ЧЕРЕЗ НАТИВНЫЙ МОСТ/.test($('#coach-out').textContent), $('#coach-out').textContent));
  }

  await t('коды ошибок переводятся в понятные сообщения', async () => {
    for (const [status, expect] of [[401, /отклонён/], [429, /много запросов/], [529, /перегружен/], [500, /стороне сервиса/]]) {
      const { w, doc } = boot({ fetchImpl: async () => ({ ok: false, status, json: async () => ({}) }) });
      await ready(w);
      const $ = s => doc.querySelector(s);
      const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      const setVal = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('change', { bubbles: true })); };
      click(doc.querySelector('.tab[data-tab="data"]')); click($('#load-demo'));
      click(doc.querySelector('.tab[data-tab="profile"]')); setVal($('#api-key'), 'sk-ant-x');
      click(doc.querySelector('.tab[data-tab="coach"]')); click($('#coach-review'));
      await new Promise(r => setTimeout(r, 120));
      const txt = $('#coach-out').textContent;
      ok(expect.test(txt), `код ${status}: получено «${txt.slice(0, 90)}»`);
      ok(!new RegExp('\\b' + status + '\\b').test(txt), `код ${status} показан пользователю как есть`);
    }
  });

  say(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})().catch(e => { say('ТЕСТ УПАЛ: ' + e.stack); process.exit(1); });
