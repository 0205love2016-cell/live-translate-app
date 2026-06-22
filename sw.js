const CACHE_NAME = 'live-translate-v1';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/config.js',
  './js/languages.js',
  './js/audio.js',
  './js/playback.js',
  './js/websocket.js',
  './js/app.js',
  './audio-worklet/pcm-processor.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

// 安裝 Service Worker 並快取資源
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('[Service Worker] Caching app shell');
        return cache.addAll(ASSETS);
      })
      .then(() => self.skipWaiting())
  );
});

// 啟用 Service Worker 並清理舊快取
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME) {
            console.log('[Service Worker] Removing old cache', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 攔截請求並使用快取（Stale-While-Revalidate 策略）
self.addEventListener('fetch', event => {
  // 只攔截 HTTP/HTTPS 請求，避免對 chrome-extension 或是 WebSocket 等其他協議造成干擾
  if (!event.request.url.startsWith(self.location.origin)) {
    return;
  }
  
  event.respondWith(
    caches.match(event.request).then(cachedResponse => {
      if (cachedResponse) {
        // 發起網路請求在背景更新快取（Stale-While-Revalidate）
        fetch(event.request)
          .then(networkResponse => {
            if (networkResponse.status === 200) {
              caches.open(CACHE_NAME).then(cache => {
                cache.put(event.request, networkResponse);
              });
            }
          })
          .catch(() => {
            // 背景更新失敗（可能處於離線狀態），不用報錯
          });
        return cachedResponse;
      }
      
      // 若快取無資源，則直接透過網路取得
      return fetch(event.request);
    })
  );
});
