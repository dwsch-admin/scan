"use strict";
/* เก็บไฟล์แอปไว้ในเครื่อง ให้เปิดได้ตอนไม่มีเน็ต ข้อมูลครูและนักเรียนไม่ผ่านไฟล์นี้
   เปลี่ยน V ให้ตรงกับ ?v= ทุกครั้งที่อัปเดตแอป */
const V = 58, NAME = "dsw-scan-" + V, SDK = "https://www.gstatic.com/firebasejs/13.5.1/";
const FILES = ["./", "logo.png", ...["style.css", "omr.js", "xlsx.js", "cloud.js", "app.js", "firebase.js"].map(f => f + "?v=" + V), ...["app", "auth", "firestore-lite"].map(f => SDK + "firebase-" + f + ".js")];

self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" }))))); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => /^dsw-scan-/.test(k) && k !== NAME).map(k => caches.delete(k)))).then(() => self.clients.claim())));

async function open_(req) { // หน้าแอป: ใช้รุ่นใหม่จากเน็ตก่อน ถ้าไม่มีเน็ตหรือช้าเกิน 4 วินาทีใช้ที่เก็บไว้
  const kept = await caches.match("./", { cacheName: NAME });
  if (!kept) return fetch(req);
  try {
    const r = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(no, 4000))]);
    return r.ok ? r : kept;
  } catch { return kept; }
}
async function file(req) { // ไฟล์มีเลขรุ่นกำกับ จึงใช้ที่เก็บไว้ได้เลย
  const c = await caches.open(NAME), hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok && r.type !== "opaque") c.put(req, r.clone()).catch(() => {});
  return r;
}
self.addEventListener("fetch", e => {
  const q = e.request, u = new URL(q.url);
  if (q.method !== "GET") return;
  if (q.mode === "navigate") { if (u.origin === location.origin && (u.pathname === new URL("./", location).pathname || u.pathname === new URL("index.html", location).pathname)) e.respondWith(open_(q)); return; }
  if (u.href.startsWith(new URL("./", location).href) || u.href.startsWith(SDK)) e.respondWith(file(q));
});
