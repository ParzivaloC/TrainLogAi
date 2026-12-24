/* Service worker: приложение обязано открываться без сети.
   Стратегия осознанно разная для разных типов запросов.

   Оболочка (index.html, иконки, манифест) — «сначала кэш».
   Это не просто ускорение: в зале связи обычно нет, и сеть-первым
   давала бы таймаут на каждом запуске. Обновление подтягивается фоном.

   Запросы к api.anthropic.com не кэшируются и не перехватываются
   вовсе: ответ модели зависит от данных на момент запроса,
   а кэшировать их на уровне сети означало бы выдавать устаревшие разборы.
   Кэш ответов модели живёт в самом приложении, по хешу среза данных.
*/
const VERSION = 'trainlog-v1';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(VERSION)
      // Отдельные файлы могут отсутствовать — не роняем установку целиком.
      .then(cache => Promise.allSettled(SHELL.map(u => cache.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Обращения к модели идут мимо кэша — всегда живой запрос.
  if (url.hostname === 'api.anthropic.com') return;

  // Чужие источники (ссылки на исследования) не кэшируем.
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then(hit => {
      // Фоновое обновление: пользователь видит кэш мгновенно,
      // а следующий запуск получит свежую версию.
      const fromNetwork = fetch(req).then(res => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => null);

      if (hit) { event.waitUntil(fromNetwork); return hit; }

      return fromNetwork.then(res => {
        if (res) return res;
        // Офлайн и мимо кэша: для навигации отдаём оболочку.
        if (req.mode === 'navigate') return caches.match('./index.html');
        return new Response('Нет сети и нет кэша', { status: 504, statusText: 'Offline' });
      });
    })
  );
});
