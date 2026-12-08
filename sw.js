// Service worker minimal : permet d'installer le site comme une appli.
// Il ne met rien en cache, pour que les pronos soient toujours à jour.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
