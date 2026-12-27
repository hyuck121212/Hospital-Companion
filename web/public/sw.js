// 한 번 연 뒤에는 인터넷이 끊겨도 병원 찾기·길 계산·말로 쓰기가 되게 한다. 지도 그림과 실시간 도착은 저장하지 않는다.
const V = '__BUILD__', SHELL = 'hc-shell-' + V, DATA = 'hc-data-' + V, MODEL = 'hc-model-v1', FILES = ['__FILES__']; // 빌드가 화면 파일 목록을 채운다
self.addEventListener('install', e => e.waitUntil(Promise.all([caches.open(SHELL).then(c => c.addAll(FILES)), caches.open(DATA).then(c => c.addAll(['data/hospitals.json', 'data/transit.json', 'data/walk.bin', 'data/meta.json']))]).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('hc-') && ![SHELL, DATA, MODEL].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const put = (name, r) => { if (r.ok && r.status === 200) { const c = r.clone(); caches.open(name).then(x => x.put(e.request, c)).catch(() => {}); } return r; };
  const store = /\/(models|ort)\//.test(u.pathname) ? MODEL : /\/data\//.test(u.pathname) ? DATA : /\/assets\//.test(u.pathname) ? SHELL : null;
  if (store) e.respondWith(caches.match(e.request, { ignoreVary: true }).then(r => r || fetch(e.request).then(x => put(store, x))));
  else e.respondWith(fetch(e.request).then(r => put(SHELL, r)).catch(() => caches.match(e.request, { ignoreVary: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('./') : Response.error()))));
});
