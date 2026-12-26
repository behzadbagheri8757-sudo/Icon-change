/* Bagheri 190.0 RC1. Regenerate the asset inventory with node tools/shell.cjs. */
const SCOPE=self.registration.scope;
const PREFIX='bagheri:'+encodeURIComponent(SCOPE)+':';
// BEGIN ASSETS
const REVISION="190.0-rc3-reports-polish-20261224";
const PRECACHE_URLS=[
  "css/00-chrome.css",
  "css/10-disclosure.css",
  "css/app.css",
  "css/ios26.css",
  "css/shamsi-calendar.css",
  "css/visual-grammar-components.css",
  "css/visual-grammar-pages.css",
  "css/visual-grammar.css",
  "fonts/vazirmatn-num.woff2",
  "icons/apple-touch-icon.png",
  "icons/icon-152.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "index.html",
  "js/app.js",
  "js/backup.js",
  "js/boot.js",
  "js/calc.js",
  "js/computation-bank.js",
  "js/db.js",
  "js/delivery-promises.js",
  "js/game-config.js",
  "js/game-logic.js",
  "js/icons.js",
  "js/integrity.js",
  "js/intelligence/ack.js",
  "js/intelligence/action.js",
  "js/intelligence/baseline_manager.js",
  "js/intelligence/feedback.js",
  "js/intelligence/interpretation.js",
  "js/intelligence/persistence.js",
  "js/intelligence/priority.js",
  "js/intelligence/risk.js",
  "js/intelligence/seasonality.js",
  "js/intelligence/signals.js",
  "js/intelligence/sku_intelligence.js",
  "js/intelligence/watch_lifecycle.js",
  "js/location.js",
  "js/models.js",
  "js/nav.js",
  "js/payment-promises.js",
  "js/pin-lock.js",
  "js/prospect-core.js",
  "js/prospect-db.js",
  "js/prospect-scoring.js",
  "js/router.js",
  "js/settlements.js",
  "js/shamsi-calendar.js",
  "js/stock.js",
  "js/sw-register.js",
  "js/theme.js",
  "js/ui-detent-sheet.js",
  "js/ui-location-sheet.js",
  "js/ui-segmented.js",
  "js/ui.js",
  "js/view.host.js",
  "js/views/checks.js",
  "js/views/customer.js",
  "js/views/customers.js",
  "js/views/dashboard.js",
  "js/views/delivery-promises.js",
  "js/views/evaluation.js",
  "js/views/game-center.js",
  "js/views/inventory.js",
  "js/views/invoice.js",
  "js/views/invoices.js",
  "js/views/locations.js",
  "js/views/more.js",
  "js/views/payment-promises.js",
  "js/views/payments.js",
  "js/views/products.js",
  "js/views/prospect-routes.js",
  "js/views/prospect.js",
  "js/views/prospects.js",
  "js/views/reports.js",
  "js/views/settings.js",
  "js/views/supplier.js",
  "js/views/suppliers.js",
  "js/views/visit-plan.js",
  "js/views/visits.js",
  "js/views/watches.js",
  "js/visit-plan.js",
  "logo-export.png",
  "manifest.json",
  "tools/qa.js",
  "vendor/html2canvas.min.js",
  "vendor/xlsx.full.min.js"
];
// END ASSETS
const CACHE_NAME=PREFIX+REVISION;
const assets=new Set(PRECACHE_URLS.map(path=>new URL(path,SCOPE).href));
self.addEventListener('install',event=>{
  // Cache.addAll commits the set as a unit. The incumbent continues serving active forms.
  event.waitUntil(caches.open(CACHE_NAME).then(c=>c.addAll([...assets].map(url=>new Request(url,{cache:'reload'})))));
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE_NAME)await caches.delete(key);
    await self.clients.claim();
  })());
});
async function serveAsset(url){
  const cache=await caches.open(CACHE_NAME);
  const hit=await cache.match(url);
  if(hit)return hit;
  try{
    const response=await fetch(url,{cache:'reload'});
    if(response.ok)try{await cache.put(url,response.clone())}catch(e){console.warn('cache repair failed',e)}
    return response;
  }catch{return new Response('ارجاع آفلاین در دسترس نیست',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}})}
}
self.addEventListener('fetch',event=>{
  const r=event.request;
  if(r.method!=='GET'||!r.url.startsWith(SCOPE))return;
  const url=new URL(r.url);url.search='';url.hash='';
  const href=url.href===SCOPE?new URL('index.html',SCOPE).href:url.href;
  if(assets.has(href))event.respondWith(serveAsset(href));
});
self.addEventListener('message',event=>{
  if(event.data?.type!=='CHECK_SHELL'||!event.ports[0])return;
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE_NAME);
    const keys=new Set((await cache.keys()).map(req=>req.url));
    event.ports[0].postMessage({ready:[...assets].every(url=>keys.has(url)),revision:REVISION});
  })());
});
