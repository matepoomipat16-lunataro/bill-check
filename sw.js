/* Service Worker — ระบบเช็คสินค้าตามบิล v1.5.0
 * เก็บตัวหน้าเว็บ + ไลบรารี (SheetJS, html5-qrcode, ฟอนต์) ไว้ในเครื่อง
 * → เปิดแอปได้ทันที และเปิดได้แม้ไม่มีสัญญาณ
 * ไม่เก็บการเรียก Google Apps Script (ข้อมูลร้านเก็บแยกใน localStorage ของหน้าเว็บ)
 * แก้เลข CACHE ทุกครั้งที่ออกเวอร์ชันใหม่ เพื่อให้มือถือโหลดไฟล์ใหม่
 */
var CACHE = 'billcheck-v1.5.0';
var CORE = [
  './',
  './index.html',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(CORE); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (/script\.google(usercontent)?\.com$/.test(url.hostname)) return; // ข้อมูลจาก API ไม่เก็บ

  // หน้าเว็บ: ใช้ของใหม่จากเน็ตก่อน ถ้าไม่มีเน็ตใช้ของในเครื่อง
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(function (res) {
      var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put('./index.html', copy); });
      return res;
    }).catch(function () { return caches.match('./index.html'); }));
    return;
  }

  // ไลบรารี/ฟอนต์: ใช้ของในเครื่องก่อน (เร็ว) แล้วอัพเดทเบื้องหลัง
  e.respondWith(caches.match(req).then(function (hit) {
    var net = fetch(req).then(function (res) {
      if (res && (res.ok || res.type === 'opaque')) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    }).catch(function () { return hit; });
    return hit || net;
  }));
});
