"use strict";
const EXAMS = ["สอบกลางภาค", "สอบปลายภาค", "สอบจุดประสงค์", "อื่นๆ"], OTHER = EXAMS[3];
const CH = "กขคงจ", $app = document.getElementById("app"), $layer = document.getElementById("layer");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = v => String(Math.round(v * 100) / 100);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const title = s => [s.subject, s.room, s.exam].filter(Boolean).join(" ") || "ยังไม่ตั้งชื่อ";
const letter = a => a === null ? "ไม่ชัด" : a === OMR.OVER ? "เกิน" : a >= 0 ? CH[a] : "–";
// ข้อที่ไม่ได้เลือกเฉลย (-1) ไม่ตรวจและไม่นับในคะแนนเต็ม
const right = (s, ans) => ans.reduce((t, a, i) => t + (s.key[i] >= 0 && a === s.key[i] ? 1 : 0), 0);
const used = s => s.key.filter(k => k >= 0).length, full = s => num(used(s) * s.points), keyCh = k => k >= 0 ? CH[k] : "ไม่ตรวจ";
const span = a => a.reduce((r, q) => { const l = r[r.length - 1]; if (l && l[1] === q - 1) l[1] = q; else r.push([q, q]); return r; }, []).map(([x, y]) => x === y ? x + 1 : `${x + 1}–${y + 1}`).join(", ");
const skipped = s => span(s.key.map((k, i) => k < 0 ? i : -1).filter(i => i >= 0));
// ฝนเกิน 1 วงที่ครูยังไม่ได้ยืนยัน (seen = ข้อที่ครูยืนยันแล้ว)
const over = (s, o) => o.ans.map((a, i) => a === OMR.OVER && s.key[i] >= 0 && !(o.seen || []).includes(i) ? i : -1).filter(i => i >= 0);
const unread = (s, o) => o.ans.map((a, i) => a === null && s.key[i] >= 0 ? i : -1).filter(i => i >= 0);

/* ---------- ที่เก็บข้อมูลในมือถือ ---------- */
// แต่ละบัญชีมีที่เก็บของตัวเอง ทุกการแก้ไขจดไว้ใน out เพื่อส่งขึ้นบัญชีภายหลัง
const DB = (() => {
  let p = null, name = null;
  const OLD = "dsw-exam", openDB = n => new Promise((ok, no) => {
    const r = indexedDB.open(n, 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("sets", { keyPath: "id" }); d.createObjectStore("sheets", { keyPath: "id" }).createIndex("set", "setId"); if (n !== OLD) { d.createObjectStore("out", { keyPath: "key" }); d.createObjectStore("meta"); } };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const run = (db, stores, mode, fn) => new Promise((ok, no) => { const t = db.transaction(stores, mode); const q = fn(t); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); });
  const tx = async (stores, mode, fn) => { if (!name) throw new Error("ยังไม่ได้เข้าสู่ระบบ"); return run(await (p || (p = openDB(name))), stores, mode, fn); };
  const mark = (t, st, id, del) => t.objectStore("out").put({ key: st + "/" + id, st, id, del, mod: uid() });
  const wrote = v => { Cloud.changed(); return v; };
  const bySet = (t, id, fn) => { t.objectStore("sheets").index("set").openCursor(id).onsuccess = e => { const c = e.target.result; if (c) { fn(c.value); c.delete(); c.continue(); } }; };
  return {
    use(uid) { if (p) p.then(d => d.close(), () => {}); p = null; name = uid ? "dsw-exam-u-" + uid : null; },
    all: st => tx([st], "readonly", t => t.objectStore(st).getAll()),
    get: (st, id) => tx([st], "readonly", t => t.objectStore(st).get(id)),
    put: (st, v) => tx([st, "out"], "readwrite", t => { t.objectStore(st).put(v); mark(t, st, v.id, false); }).then(wrote),
    del: (st, id) => tx([st, "out"], "readwrite", t => { t.objectStore(st).delete(id); mark(t, st, id, true); }).then(wrote),
    sheets: async id => (await tx(["sheets"], "readonly", t => t.objectStore("sheets").index("set").getAll(id))).sort((a, b) => a.time - b.time),
    total: () => tx(["sheets"], "readonly", t => t.objectStore("sheets").count()),
    async stat(id) { // จำนวนแผ่นและเวลาแผ่นล่าสุด โดยไม่โหลดภาพทั้งชุด (รหัสแผ่นเรียงตามเวลา)
      const k = await tx(["sheets"], "readonly", t => t.objectStore("sheets").index("set").getAllKeys(id)), z = k.length && await this.get("sheets", k[k.length - 1]);
      return { n: k.length, last: z ? z.time : 0 };
    },
    delSet: id => tx(["sets", "sheets", "out"], "readwrite", t => { t.objectStore("sets").delete(id); mark(t, "sets", id, true); bySet(t, id, o => mark(t, "sheets", o.id, true)); }).then(wrote),
    pending: () => tx(["out"], "readonly", t => t.objectStore("out").count()),
    async outbox(n) { // รายการที่รอส่ง พร้อมข้อมูลล่าสุด
      const list = await tx(["out"], "readonly", t => t.objectStore("out").getAll(null, n)), r = [];
      for (const o of list) {
        const v = o.del ? null : await this.get(o.st, o.id);
        if (!v) { r.push({ o, rec: { st: o.st, id: o.id, del: true } }); continue; }
        const { name: pic, img, ...rest } = v; // ภาพเต็มแผ่นไม่ส่ง
        r.push({ o, rec: { st: o.st, id: o.id, del: false, j: JSON.stringify(rest), n: o.st === "sheets" ? pic : null } });
      }
      return r;
    },
    sent: list => tx(["out"], "readwrite", t => { const s = t.objectStore("out"); for (const { o } of list) s.get(o.key).onsuccess = e => { const c = e.target.result; if (c && c.mod === o.mod) s.delete(o.key); }; }),
    since: v => v === undefined ? tx(["meta"], "readonly", t => t.objectStore("meta").get("since")).then(x => x || 0) : tx(["meta"], "readwrite", t => { t.objectStore("meta").put(v, "since"); }),
    async merge(list) { // รับข้อมูลจากอีกเครื่อง เว้นรายการที่เครื่องนี้เพิ่งแก้และยังไม่ได้ส่ง
      let n = 0;
      await tx(["sets", "sheets", "out"], "readwrite", t => {
        for (const r of list) t.objectStore("out").get(r.st + "/" + r.id).onsuccess = e => {
          if (e.target.result) return;
          const s = t.objectStore(r.st);
          s.get(r.id).onsuccess = g => {
            const old = g.target.result;
            if (r.del) { if (old) { n++; s.delete(r.id); if (r.st === "sets") bySet(t, r.id, () => {}); } return; }
            const v = JSON.parse(r.j); if (r.st === "sheets") v.name = r.n;
            if (old) { const { name: a, img, ...rest } = old; if (JSON.stringify(rest) === r.j) return; if (img) v.img = img; }
            n++; s.put(v);
          };
        };
      });
      return n;
    },
    async old() { const d = await openDB(OLD); try { return { sets: await run(d, ["sets"], "readonly", t => t.objectStore("sets").getAll()), sheets: await run(d, ["sheets"], "readonly", t => t.objectStore("sheets").getAll()) }; } finally { d.close(); } },
    async adopt() { // ย้ายข้อมูลที่ทำก่อนมีบัญชีเข้าบัญชีนี้
      const o = await this.old();
      await tx(["sets", "sheets", "out"], "readwrite", t => { for (const st of ["sets", "sheets"]) for (const v of o[st]) { t.objectStore(st).put(v); mark(t, st, v.id, false); } });
      const d = await openDB(OLD); try { await run(d, ["sets", "sheets"], "readwrite", t => { t.objectStore("sets").clear(); t.objectStore("sheets").clear(); }); } finally { d.close(); }
      Cloud.changed();
    }
  };
})();

/* ---------- ส่วนช่วยแสดงผล ---------- */
let urls = [], cleanup = null, turn = 0;
const src = data => { const u = URL.createObjectURL(new Blob([data], { type: "image/jpeg" })); urls.push(u); return u; };
function page(head, body, back) {
  $app.innerHTML = `<header>${back !== undefined ? `<button class="back" aria-label="กลับ" data-go="${back}">‹</button>` : '<img src="logo.png" alt="ตราโรงเรียน">'}<h1>${esc(head).split(" ").map(w => `<span>${w}</span>`).join(" ")}</h1></header><main>${body}</main>`;
}
const on = (sel, fn, root = $app) => root.querySelectorAll(sel).forEach(e => e.addEventListener("click", () => fn(e)));
let dirty = ""; // หน้าที่มีการแก้ไขค้างอยู่ (hash)
const go = h => { if (dirty && h !== dirty) leaveTo(h); else location.hash = h; };
document.addEventListener("click", e => { const b = e.target.closest("[data-go]"); if (b) go(b.dataset.go); });

function ask(html, buttons) { // คืนค่าของปุ่มที่กด
  return new Promise(ok => {
    $layer.innerHTML = `<div class="dlg" role="dialog" aria-modal="true">${html}${buttons.map(([t, c], i) => `<button class="${c || ""}" data-b="${i}">${t}</button>`).join("")}</div>`;
    closeAsk = v => { $layer.innerHTML = ""; closeAsk = null; ok(v); };
    on("[data-b]", b => closeAsk(+b.dataset.b), $layer);
    $layer.querySelector("[data-b]").focus({ preventScroll: true });
  });
}
let closeAsk = null;

/* ---------- แท็บด้านล่าง ---------- */
const TABS = [["หน้าแรก", "#/", ["", "paper"], '<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>'], ["ชุดข้อสอบ", "#/sets", ["sets", "set", "answers", "key", "report", "item", "sheet", "clean"], '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>'], ["สแกน", "#/go", ["go"], '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/>'], ["บัญชี", "#/me", ["me"], '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7"/>']];
const $tabs = document.createElement("nav"); $tabs.id = "tabs"; $tabs.setAttribute("aria-label", "เมนูหลัก"); document.body.append($tabs);
function tabbar(name) { // หน้า login และหน้ากล้องไม่แสดงแถบ
  const at = name === null ? -1 : TABS.findIndex(t => t[2].includes(name));
  document.body.classList.toggle("tabbed", at >= 0);
  $tabs.innerHTML = at < 0 ? "" : TABS.map(([t, h, , d], i) => `<button data-go="${h}" class="${i === at ? "on" : ""}" ${i === at ? 'aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>${t}</button>`).join("");
}

async function route() {
  const my = ++turn; dirty = "";
  if (cleanup) { cleanup(); cleanup = null; }
  if (closeAsk) closeAsk(-1);
  const old = urls; urls = [];
  if (Cloud.gate()) { tabbar(null); old.forEach(u => URL.revokeObjectURL(u)); return; }
  const [, name, id] = location.hash.split("/"); tabbar(name || "");
  const v = { set: setup, answers, scan, report, item: items, key: editSet, sheet: sheetView, paper, me: Cloud.account, clean, sets: setList, go: pickScan }[name] || home;
  try { await v(id, () => my === turn); } catch (e) { console.error(e); if (my === turn) page("เกิดข้อผิดพลาด", `<p class="err">เปิดหน้านี้ไม่ได้</p><p>${esc(e && e.message || e)}</p><p>ถ้าใช้โหมดส่วนตัว ให้เปิดด้วยโหมดปกติ</p>`, "#/"); }
  old.forEach(u => URL.revokeObjectURL(u));
  if (my === turn) scrollTo(0, 0);
}
// ออกจากหน้าที่แก้ค้างไว้: ถามก่อนเสมอ ไม่ว่าจะกดแท็บ ปุ่มกลับ หรือปุ่มย้อนของเครื่อง
async function leaveTo(to) {
  if (closeAsk) closeAsk(-1);
  if (await ask("<h2>ยังไม่ได้บันทึก</h2><p>ถ้าออกตอนนี้ สิ่งที่แก้ไว้จะหายไป</p>", [["อยู่หน้านี้ต่อ"], ["ออกโดยไม่บันทึก", "red"]]) === 1) { dirty = ""; go(to); }
}
addEventListener("hashchange", () => {
  const to = location.hash;
  if (!dirty) return route();
  if (to !== dirty) { history.pushState(null, "", location.href.split("#")[0] + dirty); leaveTo(to); } // ปุ่มย้อนของเครื่อง
});
addEventListener("beforeunload", e => { if (dirty) e.preventDefault(); });

/* ---------- 1. หน้าแรก ---------- */
const DAY = 864e5, LIMIT = { sheets: 2000, sets: 60 }, LIFE = 180 * DAY, WARN = 30 * DAY;
const thai = t => new Date(t).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
const nf = n => n.toLocaleString("en-US");
const due = (s, st) => Math.max((st.last || s.created) + LIFE, s.keep || 0), gone = (s, st) => Math.max(due(s, st), s.warn + WARN), ending = (s, st) => s.warn && Date.now() >= due(s, st) - WARN;
// เตือนก่อนลบอย่างน้อย 30 วันเสมอ เรียกหลังซิงก์เสร็จเท่านั้น จึงรู้ว่าอีกเครื่องกดเก็บต่อหรือสแกนเพิ่มแล้วหรือยัง
async function tidy() {
  let changed = false; const now = Date.now();
  for (const s of await DB.all("sets")) {
    const st = await DB.stat(s.id);
    if (now < due(s, st) - WARN) { if (s.warn) { delete s.warn; await DB.put("sets", s); changed = true; } }
    else if (!s.warn) { s.warn = now; await DB.put("sets", s); changed = true; }
    else if (now > gone(s, st)) { await DB.delSet(s.id); changed = true; }
  }
  return changed;
}
const keepOn = async id => { const s = await DB.get("sets", id); if (!s) return; s.keep = Date.now() + LIFE; delete s.warn; await DB.put("sets", s); };
const xlOf = async (id, b) => { const s = await DB.get("sets", id); if (s) excel(s, await DB.sheets(id), b); };
const tooMany = what => ask(`<h2>ครบ ${nf(LIMIT[what])} ${what === "sets" ? "ชุด" : "แผ่น"}แล้ว</h2><p>ลบชุดเก่าที่ไม่ใช้ก่อน แล้วจึงเพิ่มใหม่ได้</p>`, [["ไปหน้าลบชุดเก่า"], ["ปิด", "sec"]]).then(v => { if (v === 0) go("#/clean"); });

async function withStat() { // ใช้ล่าสุดอยู่บน
  const v = []; for (const s of await DB.all("sets")) v.push({ s, ...await DB.stat(s.id) });
  return v.sort((a, b) => Math.max(b.last, b.s.created) - Math.max(a.last, a.s.created));
}
const about = x => `${x.s.locked && used(x.s) < x.s.n ? `ตรวจ ${used(x.s)} จาก ${x.s.n}` : x.s.n} ข้อ · ${x.s.locked ? (x.n ? `ตรวจแล้ว ${nf(x.n)} แผ่น` : "ยังไม่มีแผ่นที่ตรวจ") : used(x.s) ? "ยังไม่เริ่มตรวจ" : "ยังไม่ได้ตั้งเฉลย"}`;
const pickRow = (x, h) => `<button class="item" data-go="${h}"><span><b>${esc(title(x.s))}</b><span class="mut">${about(x)}</span></span><i aria-hidden="true">›</i></button>`;

const greet = h => h < 5 || h >= 19 ? "สวัสดีตอนค่ำ" : h < 11 ? "สวัสดีตอนเช้า" : h < 13 ? "สวัสดีตอนเที่ยง" : h < 16 ? "สวัสดีตอนบ่าย" : "สวัสดีตอนเย็น";
async function home(_, live) {
  const v = await withStat(); if (!live()) return;
  const busy = v.some(x => x.last > Date.now() - 3 * DAY); // เพิ่งสแกนใน 3 วันนี้ = ช่วงตรวจข้อสอบ
  page("ระบบตรวจข้อสอบ โรงเรียนดงสว่างวิทยา", `<div><p class="hello">ยินดีต้อนรับ <b>${esc(Cloud.user.teacher)}</b></p><p class="mut">${greet(new Date().getHours())}${busy ? " สู้ ๆ กับการตรวจข้อสอบ" : ""}</p></div><button class="sec big" data-go="#/paper">ดาวน์โหลดกระดาษคำตอบ</button><button class="big" id="new">สร้างชุดข้อสอบใหม่</button>`);
  on("#new", () => newSet(v.length));
}
async function newSet(count) {
  if (count >= LIMIT.sets) return tooMany("sets");
  const s = { id: uid(), created: Date.now(), subject: "", room: "", exam: "", n: 30, points: 1, key: Array(30).fill(-1), locked: false }; await DB.put("sets", s); go("#/set/" + s.id);
}

// สร้างชุดใหม่จากชุดเดิมสำหรับห้องอื่น ไม่เอาแผ่นที่สแกนและคะแนนไปด้วย
async function repeatSet(id) {
  const s = await DB.get("sets", id); if (!s) return;
  if ((await DB.all("sets")).length >= LIMIT.sets) return tooMany("sets");
  const c = { ...s, id: uid(), created: Date.now(), room: "", key: s.key.slice(), locked: false }; delete c.warn; delete c.keep;
  await DB.put("sets", c); keyNote = { text: `ทำซ้ำจาก ${title(s)} แล้ว เลือกชั้นและห้องใหม่` }; go("#/set/" + c.id);
}
async function setList(_, live) {
  const v = await withStat(), sum = v.reduce((t, x) => t + x.n, 0), near = sum >= LIMIT.sheets * 0.9 || v.length >= LIMIT.sets * 0.9;
  const old = await DB.old().catch(() => ({ sets: [], sheets: [] })); if (!live()) return;
  const card = x => { const end = ending(x.s, x); return `<div class="card"><button class="open" data-go="#/${x.s.locked ? "report" : "set"}/${x.s.id}"><b>${esc(title(x.s))}</b><span class="mut">${about(x)}</span></button>${end ? `<p class="err">จะถูกลบอัตโนมัติ ${thai(gone(x.s, x))}</p><div class="two">${x.n ? `<button class="sec" data-xl="${x.s.id}">โหลด Excel</button>` : ""}<button class="sec" data-keep="${x.s.id}">เก็บต่อ 6 เดือน</button></div>` : ""}</div>`; };
  page("ชุดข้อสอบ", `<div class="row"><span class="mut">${v.length ? `${v.length} ชุด` : "ยังไม่มีชุดข้อสอบ กด + เพื่อสร้าง"}</span><span class="acts">${v.length ? `<button class="sec ico" data-go="#/clean" aria-label="ลบชุดเก่า" title="ลบชุดเก่า"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg></button>` : ""}<button class="ico" id="new" aria-label="สร้างชุดข้อสอบใหม่" title="สร้างชุดข้อสอบใหม่"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button></span></div>${old.sets.length ? `<div class="card"><b>พบชุดข้อสอบ ${old.sets.length} ชุดที่ทำไว้ก่อนมีบัญชี</b><span class="mut">${old.sheets.length} แผ่น ย้ายแล้วจะเห็นได้เฉพาะบัญชีนี้</span><button class="sec" id="adopt">ย้ายเข้าบัญชีนี้</button></div>` : ""}${v.length ? `${near ? `<p class="err">ใกล้เต็มแล้ว ใช้ไป ${nf(sum)} จาก ${nf(LIMIT.sheets)} แผ่น · ${v.length} จาก ${LIMIT.sets} ชุด</p>` : ""}${v.map(card).join("")}` : ""}`);
  on("#new", () => newSet(v.length));
  on("[data-xl]", b => xlOf(b.dataset.xl, b));
  on("[data-keep]", async b => { b.disabled = true; await keepOn(b.dataset.keep); route(); });
  on("#adopt", async b => { b.disabled = true; await DB.adopt(); route(); });
}

async function pickScan(_, live) {
  const v = await withStat(); if (!live()) return;
  const a = v.filter(x => x.s.locked), b = v.filter(x => !x.s.locked);
  page("สแกน", (a.length ? `<p class="mut">เลือกชุดที่จะตรวจ แล้วกล้องจะเปิดทันที</p><div class="list">${a.map(x => pickRow(x, "#/scan/" + x.s.id)).join("")}</div>` : `<p class="mut">${b.length ? "ยังไม่มีชุดที่พร้อมสแกน เปิดชุดด้านล่างแล้วกดสแกน" : "ยังไม่มีชุดข้อสอบ สร้างชุดก่อนจึงจะสแกนได้"}</p>`) + (b.length ? `<h2>ยังไม่เริ่มตรวจ</h2><div class="list">${b.map(x => pickRow(x, "#/set/" + x.s.id)).join("")}</div>` : "") + (v.length ? "" : '<button id="new">สร้างชุดข้อสอบใหม่</button>'));
  on("#new", () => newSet(v.length));
}

async function paper() {
  page("กระดาษคำตอบ", [20, 30, 40, 50].map(n => `<h2>แบบ ${n} ข้อ</h2><a class="dl" href="sheets/${n}-a4.png?v=59" download="กระดาษคำตอบ-${n}ข้อ-A4.png">A4 มี 2 ชุดต่อแผ่น</a><a class="dl" href="sheets/${n}-half.png?v=59" download="กระดาษคำตอบ-${n}ข้อ-ครึ่งA4.png">ครึ่ง A4 มี 1 ชุด</a>`).join("") + '<p>พิมพ์แล้วต้องเห็นจุดดำครบทั้งสี่มุม ถ้าขาด ให้เลือกพิมพ์แบบพอดีกับหน้ากระดาษ</p>', "#/");
}

/* ---------- 2. ตั้งค่าเฉลย ---------- */
let keyNote = null;
// ชั้น/ห้องเก็บรวมเป็นข้อความเดียว เช่น ม.4/1 ข้อความแบบเดิมที่ไม่ตรงรายการยังเก็บไว้เป็นตัวเลือก
const GRADES = [1, 2, 3, 4, 5, 6].map(n => "ม." + n), ROOMS = ["1", "2", "3"];
const splitRoom = v => { const m = /^(ม\.[1-6])(?:\/([1-3]))?$/.exec(v); return m ? [m[1], m[2] || ""] : [v, ""]; };
const opts = (list, on, first) => `<option value="">${first}</option>${(on && !list.includes(on) ? [on, ...list] : list).map(x => `<option ${x === on ? "selected" : ""}>${esc(x)}</option>`).join("")}`;
const roomHtml = v => { const [g, r] = splitRoom(v); return `<label>ชั้น<select id="grade">${opts(GRADES, g, "ไม่ระบุ")}</select></label><label>ห้อง<select id="room">${opts(ROOMS, r, "ไม่ระบุ")}</select></label>`; };
const infoHtml = s => `<label>วิชา<input id="subject" value="${esc(s.subject)}" autocomplete="off"></label><div class="two">${roomHtml(s.room)}</div><label>การสอบ<select id="exam"><option value="">เลือกการสอบ</option>${EXAMS.map(x => `<option ${x === (s.exam && !EXAMS.includes(s.exam) ? OTHER : s.exam) ? "selected" : ""}>${x}</option>`).join("")}</select></label><label id="otherBox" ${!s.exam || EXAMS.slice(0, 3).includes(s.exam) ? "hidden" : ""}>ระบุการสอบ (ไม่ใส่ก็ได้)<input id="other" value="${esc(EXAMS.includes(s.exam) ? "" : s.exam)}" autocomplete="off"></label>`;
const pointsHtml = s => `<div class="row"><label for="points">คะแนนต่อข้อ</label><span class="pts"><span class="seg">${[0.5, 1].map(p => `<button data-pt="${p}" class="${s.points === p ? "on" : ""}" aria-pressed="${s.points === p}">${p}</button>`).join("")}</span><label><input id="points" aria-label="คะแนนต่อข้อ" inputmode="decimal" value="${s.points === null ? "" : num(s.points)}"></label></span></div>`;
function wireInfo(s, changed) {
  $app.querySelector("#subject").addEventListener("input", e => { s.subject = e.target.value.trim(); changed(); });
  const grade = $app.querySelector("#grade"), room = $app.querySelector("#room"), setRoom = () => { const g = grade.value, list = GRADES.includes(g); room.disabled = !list; if (!list) room.value = ""; s.room = list && room.value ? g + "/" + room.value : g; };
  setRoom(); for (const e of [grade, room]) e.addEventListener("change", () => { setRoom(); changed(); });
  const exam = $app.querySelector("#exam"), other = $app.querySelector("#other"), setExam = () => { $app.querySelector("#otherBox").hidden = exam.value !== OTHER; s.exam = exam.value === OTHER ? other.value.trim() || OTHER : exam.value; changed(); };
  exam.addEventListener("change", setExam); other.addEventListener("input", setExam);
  const pts = $app.querySelector("#points"), setPts = v => { s.points = v > 0 && v <= 1000 ? v : null; $app.querySelectorAll("[data-pt]").forEach(b => { const y = +b.dataset.pt === s.points; b.classList.toggle("on", y); b.setAttribute("aria-pressed", y); }); changed(); };
  pts.addEventListener("input", () => setPts(parseFloat(pts.value.replace(",", "."))));
  on("[data-pt]", b => { pts.value = b.dataset.pt; setPts(+b.dataset.pt); });
}
// หน้าของชุดที่ยังไม่เริ่มตรวจ: ข้อมูลชุดและปุ่มเริ่มตรวจ เฉลยอยู่ในหน้าแยก
async function setup(id, live) {
  const s = await DB.get("sets", id);
  if (!live()) return;
  if (!s) return go("#/");
  if (s.locked) return go("#/report/" + id);
  const note = keyNote && !keyNote.bad ? keyNote.text : ""; if (note) keyNote = null;
  const save = () => DB.put("sets", s), u = used(s);
  page("ตรวจข้อสอบ", `${note ? `<p><b>${esc(note)}</b></p>` : ""}${u ? `<button class="big" data-start><svg viewBox="0 0 24 24" aria-hidden="true">${TABS[2][3]}</svg>สแกน</button>` : ""}<p class="err" id="err" role="alert"></p>${infoHtml(s)}
<div class="row"><span>จำนวนข้อ</span><div class="seg">${[20, 30, 40, 50].map(n => `<button data-n="${n}" class="${s.n === n ? "on" : ""}" aria-pressed="${s.n === n}">${n}</button>`).join("")}</div></div>
${pointsHtml(s)}
${u ? `<div class="card"><div class="row"><b>เฉลย</b><span class="mut">ตั้งแล้ว ${u} จาก ${s.n} ข้อ</span></div>${u < s.n ? `<p class="mut">ไม่ตรวจข้อ ${skipped(s)}</p>` : ""}<button class="sec" data-go="#/answers/${id}">ตั้งค่าเฉลย</button></div>` : `<button class="big" data-go="#/answers/${id}">ตั้งค่าเฉลย</button>`}
`, "#/sets");
  wireInfo(s, save);
  on("[data-n]", async b => {
    const n = +b.dataset.n; if (n === s.n) return;
    if (n < s.n && s.key.slice(n).some(k => k >= 0) && await ask(`<h2>เปลี่ยนเป็น ${n} ข้อ?</h2><p>เฉลยข้อ ${n + 1}–${s.n} จะถูกลบ</p>`, [["เปลี่ยน"], ["ยกเลิก", "sec"]]) !== 0) return;
    s.key = Array.from({ length: n }, (_, i) => i < s.key.length ? s.key[i] : -1); s.n = n; await save(); route();
  });
  on("[data-start]", async () => {
    const err = $app.querySelector("#err");
    err.textContent = !s.subject ? "กรอกวิชาก่อน" : !s.points ? "กรอกคะแนนต่อข้อเป็นตัวเลขมากกว่า 0" : !used(s) ? "ตั้งค่าเฉลยก่อน อย่างน้อย 1 ข้อ" : "";
    if (err.textContent) return err.scrollIntoView({ block: "center" });
    if (await ask(`<h2>เฉลยถูกต้องและเริ่มสแกน?</h2><p>${esc(title(s))} · ตรวจ ${used(s)} ข้อ · ข้อละ ${num(s.points)} คะแนน · เต็ม ${full(s)}</p>${used(s) < s.n ? `<p class="err">ไม่ตรวจข้อ ${skipped(s)} เพราะไม่ได้เลือกเฉลย</p>` : ""}<p>${s.key.map((k, i) => k < 0 ? "" : `${i + 1}${CH[k]}`).filter(Boolean).join(" ")}</p><p class="mut">ถ้าพบว่าเฉลยผิดภายหลัง แก้ได้ที่หน้าคะแนน</p>`, [["เริ่มสแกน"], ["กลับไปตรวจทาน", "sec"]]) !== 0) return;
    s.locked = true; await save();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    go("#/scan/" + id);
  });
}
async function answers(id, live) {
  const s = await DB.get("sets", id);
  if (!live()) return;
  if (!s) return go("#/");
  if (s.locked) return go("#/key/" + id);
  const { text: note, bad = [] } = keyNote || {}; keyNote = null;
  page("ตั้งค่าเฉลย", `<p>${esc(title(s))} · ${s.n} ข้อ</p><button class="sec" id="photo">ถ่ายกระดาษเฉลย</button>${note ? `<p><b>${esc(note)}</b></p>` : ""}<p class="mut">หรือกดเลือกคำตอบที่ถูกของแต่ละข้อ ข้อที่ไม่เลือกจะไม่ถูกตรวจ แตะซ้ำเพื่อยกเลิก</p><div id="key">${s.key.map((k, i) => `<div class="q ${bad.includes(i) ? "miss" : ""}"><b>${i + 1}</b>${[...CH].map((c, j) => `<button class="o ${k === j ? "on" : ""}" aria-pressed="${k === j}" aria-label="ข้อ ${i + 1} ${c}" data-q="${i}" data-c="${j}">${c}</button>`).join("")}</div>`).join("")}</div><p id="sum" role="status"></p><button id="done">เสร็จแล้ว</button>`, "#/set/" + id);
  const sum = () => { const u = used(s); $app.querySelector("#sum").innerHTML = !u ? "ยังไม่ได้เลือกเฉลย" : `<b>จะตรวจ ${u} ข้อ${s.points ? ` คะแนนเต็ม ${full(s)}` : ""}</b>${u < s.n ? `<br>ไม่ตรวจข้อ ${skipped(s)}` : ""}`; };
  sum();
  $app.querySelector("#key").addEventListener("click", e => {
    const b = e.target.closest("[data-q]"); if (!b) return;
    const q = +b.dataset.q, c = +b.dataset.c; s.key[q] = s.key[q] === c ? -1 : c; DB.put("sets", s); sum();
    b.parentNode.classList.remove("miss");
    b.parentNode.querySelectorAll(".o").forEach(o => { const y = o === b && s.key[q] >= 0; o.classList.toggle("on", y); o.setAttribute("aria-pressed", y); });
  });
  on("#photo", () => go("#/scan/" + id + "/key"));
  on("#done", async () => { // บอกข้อที่ยังไม่มีเฉลยก่อนออก
    const u = used(s), left = s.key.map((k, i) => k < 0 ? i : -1).filter(i => i >= 0);
    if (left.length && await ask(u ? `<h2>ยังไม่ได้เฉลย ${left.length} ข้อ</h2><p class="err">ข้อ ${skipped(s)}</p><p>ข้อที่ไม่มีเฉลยจะไม่ถูกตรวจ และไม่นับในคะแนนเต็ม</p>` : "<h2>ยังไม่ได้เลือกเฉลยเลย</h2><p>ต้องมีเฉลยอย่างน้อย 1 ข้อจึงจะสแกนได้</p>", [["กลับไปเลือกต่อ"], [u ? "ไม่ตรวจข้อเหล่านี้" : "ไว้ตั้งทีหลัง", "sec"]]) !== 1) {
      if (!live()) return;
      const q = $app.querySelectorAll("#key .q"); left.forEach(i => q[i].classList.add("miss")); q[left[0]].scrollIntoView({ block: "center" }); return;
    }
    go("#/set/" + id);
  });
}

/* ---------- 3. สแกน ---------- */
const UNSURE = "กางกระดาษให้เรียบ และหลบเงาที่ทับมุม";
const jpeg = (cv, q) => new Promise((ok, no) => cv.toBlob(b => b ? b.arrayBuffer().then(ok, no) : no(new Error("บันทึกภาพไม่ได้")), "image/jpeg", q));
// ภาพชื่อเก็บออนไลน์ จึงย่อให้เล็กที่สุดเท่าที่ยังอ่านชื่อออก
function shrink(cv, k) { const c = document.createElement("canvas"); c.width = Math.round(cv.width * k); c.height = Math.round(cv.height * k); const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(cv, 0, 0, c.width, c.height); return c; }
function crop(cv, x, y, w, h) { const c = document.createElement("canvas"), S = OMR.S; c.width = w * S; c.height = h * S; c.getContext("2d").drawImage(cv, x * S, y * S, w * S, h * S, 0, 0, w * S, h * S); return c; }
function qCrop(cv, n, q) { const L = OMR.LAYOUT[n], [x, y] = OMR.bubble(n, q, 0); const h = Math.min(L.vp, 8); return crop(cv, Math.max(0, x - 11), y - h * 0.75, 15 + 4 * L.hp, h * 1.5); }

// สั่นตอนสแกน: ผ่าน = สั้น 1 ครั้ง, มีข้อต้องดู = ยาว 2 ครั้ง (iPhone ไม่ให้เว็บสั่งสั่น)
const buzz = look => { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(look ? [180, 100, 180] : 60); };
async function scan(id, live) {
  const s = await DB.get("sets", id), keyMode = location.hash.endsWith("/key");
  if (!live()) return;
  if (!s || (!s.locked && !keyMode)) return go("#/");
  let list = keyMode ? [] : await DB.sheets(id);
  if (!live()) return;
  const exit = keyMode ? "#/answers/" + id : "#/report/" + id;
  $app.innerHTML = `<div class="scan"><video playsinline muted autoplay></video><canvas></canvas><div class="aim" aria-hidden="true"><i></i><i></i><i></i><i></i></div><div class="top"><div class="row" style="justify-content:flex-start"><button class="back" aria-label="กลับ" data-go="${exit}">‹</button><b id="count"></b>${keyMode ? "" : `<span class="tools"><button class="fin" id="fin" hidden>เสร็จ</button></span>`}</div><div id="pop" role="status"></div></div><div class="bot"><div class="hint warn" id="tip" role="status" hidden></div><div class="hint" id="hint" role="status">กำลังเปิดกล้อง…</div><button class="shut" id="shut" aria-label="ถ่ายเอง"></button><label id="file" hidden style="background:#fff;color:#2a1518;border-radius:12px;padding:12px 16px;font-weight:700">ถ่ายหรือเลือกรูปแทน<input type="file" accept="image/*" capture="environment" hidden></label></div></div>`;
  const $ = q => $app.querySelector(q), video = $("video"), ov = $("canvas"), hint = t => { if (live() && $("#hint").textContent !== t) $("#hint").textContent = t; };
  const count = () => { $("#count").textContent = keyMode ? "ถ่ายกระดาษเฉลย" : `ตรวจแล้ว ${list.length} แผ่น`; if (!keyMode) $("#fin").hidden = !list.length; };
  count();
  const small = document.createElement("canvas"), big = document.createElement("canvas"), sc = small.getContext("2d", { willReadFrequently: true }), bc = big.getContext("2d", { willReadFrequently: true });
  let stream = null, stop = false, busy = false, prev = null, steady = 0, gone = 9, last = null, manual = false, reads = [], lost = 0, peek = 0, unsure = false, wake = null;
  cleanup = () => { stop = true; if (stream) stream.getTracks().forEach(t => t.stop()); if (wake) wake.release().catch(() => {}); };

  function look(srcEl, w, h) { // ดูภาพย่อ
    const k = Math.max(1, Math.max(w, h) / 800); small.width = Math.round(w / k); small.height = Math.round(h / k);
    sc.drawImage(srcEl, 0, 0, small.width, small.height);
    return { d: OMR.detect(OMR.toGray(sc.getImageData(0, 0, small.width, small.height).data, small.width, small.height), small.width, small.height), k: w / small.width };
  }
  // จุดดำ 4 มุมเทียบกับกรอบเล็ง: มุมที่เห็นแล้วเปลี่ยนเป็นสีเขียว
  const NAMES = ["ซ้ายบน", "ขวาบน", "ขวาล่าง", "ซ้ายล่าง"];
  function seenCorners(d) {
    const a = $(".aim").getBoundingClientRect(), v = video.getBoundingClientRect(), z = Math.max(v.width / small.width, v.height / small.height);
    const X = x => (x - v.left - v.width / 2) / z + small.width / 2, Y = y => (y - v.top - v.height / 2) / z + small.height / 2, near = a.width / z * 0.14, side = a.width / z * 6 / 148, p = OMR.spots().filter(o => o.sq > 0.41 && o.a > side * side * 0.5 && o.a < side * side * 1.9), e = 7.5 / 148 * a.width;
    const sure = !!d && d.pts.every(o => o.sq > 0.36); // มุมที่เป็นวงคำตอบไม่นับ
    const got = [[a.left + e, a.top + e], [a.right - e, a.top + e], [a.right - e, a.bottom - e], [a.left + e, a.bottom - e]].map(([x, y]) => sure || p.some(o => Math.hypot(o.x - X(x), o.y - Y(y)) < near));
    $app.querySelectorAll(".aim i").forEach((i, n) => i.classList.toggle("ok", got[n])); return got;
  }
  function where(got) { // บอกตำแหน่งเมื่อเห็นจุดดำบางมุม
    const miss = NAMES.filter((_, i) => !got[i]);
    return miss.length === 4 ? "" : !miss.length ? "กางกระดาษให้เรียบ ถือกล้องให้ตรง" : miss.length === 1 ? `ปรับจุดดำมุม${miss[0]}ให้เข้ากรอบ` : "ปรับจุดดำให้ตรงกรอบทั้ง 4 มุม";
  }
  let dim = 0;
  function light(seen) { // แสงน้อย: ดูความสว่างของส่วนที่สว่างที่สุดในกรอบ
    if (++dim % 5) return; // ตรวจทุก 5 ภาพก็พอ
    const w = small.width, h = small.height, p = sc.getImageData(w * 0.2 | 0, h * 0.2 | 0, w * 0.6 | 0, h * 0.6 | 0).data, v = [];
    for (let i = 0; i < p.length; i += 4 * 97) v.push(p[i] * 0.3 + p[i + 1] * 0.59 + p[i + 2] * 0.11);
    v.sort((a, b) => a - b); const top = v[Math.floor(v.length * 0.9)], t = $("#tip");
    const low = top < (seen ? 95 : 35) || (!t.hidden && top < (seen ? 110 : 45)); // เผื่อช่วงไว้ไม่ให้ข้อความกะพริบ
    if (low && t.hidden) t.textContent = "แสงน้อย เปิดไฟหรือย้ายไปที่สว่าง"; t.hidden = !low;
  }
  function shot(srcEl, w, h, d, k) { big.width = w; big.height = h; bc.drawImage(srcEl, 0, 0, w, h); const r = OMR.process(bc.getImageData(0, 0, w, h), d, k); unsure = !!(r && r.unsure); return unsure ? null : r; }
  function outline(d) {
    const w = small.width, h = small.height; if (ov.width !== w || ov.height !== h) { ov.width = w; ov.height = h; }
    const c = ov.getContext("2d"); c.clearRect(0, 0, w, h); $(".aim").classList.toggle("on", !!d); if (!d) return;
    c.strokeStyle = "#b6e07f"; c.lineWidth = 5; c.beginPath(); d.pts.forEach((p, i) => i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)); c.closePath(); c.stroke();
  }
  // รวมผลหลายภาพ: ข้อที่อ่านไม่ตรงกันให้ครูยืนยัน
  function merge(a, b) {
    const m = b; m.ans.forEach((v, i) => { if (v !== a.ans[i]) { if (!m.why[i]) m.why[i] = a.why[i] || "unclear"; m.ans[i] = null; } }); return m;
  }

  function showLast() {
    $("#pop").innerHTML = `<button class="pop" id="last"><span><img alt="กรอบชื่อแผ่นล่าสุด" src="${src(last.name)}"><small>แตะเพื่อดูหรือลบแผ่นนี้</small></span><span class="score">${num(right(s, last.ans) * s.points)}<small>/${full(s)}</small></span></button>`;
    on("#last", openLast);
  }
  on("#fin", finish);
  async function finish() { // การ์ดสรุปเมื่อครูกดว่าตรวจเสร็จ
    if (busy) return; busy = true;
    const p = list.map(o => right(s, o.ans) * s.points), look = list.filter(o => unread(s, o).length || over(s, o).length).length;
    const bits = matchMedia("(prefers-reduced-motion: reduce)").matches ? "" : `<div class="conf" aria-hidden="true">${Array.from({ length: 36 }, (_, i) => `<i style="left:${(i * 37) % 100}%;--d:${(i % 9) * 0.09}s;--r:${(i * 83) % 360}deg;--c:${["#7a1f2b", "#c8102e", "#e8b4bb", "#d9a441"][i % 4]}"></i>`).join("")}</div>`;
    const v = await ask(`${bits}<h2 class="mid">ตรวจเสร็จแล้ว ${list.length} แผ่น</h2><p class="mid">${esc(title(s))}</p><div class="nums"><span><b>${num(p.reduce((a, b) => a + b, 0) / p.length)}</b>เฉลี่ย</span><span><b>${num(Math.max(...p))}</b>สูงสุด</span><span><b>${num(Math.min(...p))}</b>ต่ำสุด</span></div><p class="mid mut">คะแนนเต็ม ${full(s)}</p>${look ? `<p class="mid err">มี ${look} แผ่นต้องดู</p>` : ""}`, [["ดูคะแนน"], ["ดาวน์โหลด Excel", "sec"], ["สแกนต่อ", "sec"]]);
    if (!live()) return;
    if (v === 0 || v === 1) { if (v === 1) excel(s, list, {}); return go("#/report/" + id); }
    busy = false;
  }
  async function openLast() { // หยุดอ่านกล้องระหว่างที่หน้าต่างเปิดอยู่
    if (busy) return; busy = true;
    const o = last, no = list.findIndex(x => x.id === o.id) + 1, img = `<img class="name" alt="กรอบชื่อแผ่นที่ ${no}" src="${src(o.name)}">`;
    const v = await ask(`<h2>แผ่นที่ ${no} · ได้ ${num(right(s, o.ans) * s.points)}/${full(s)}</h2>${img}`, [["สแกนต่อ"], ["ดูและแก้คำตอบ", "sec"], ["ลบแผ่นนี้", "red"]]);
    if (!live()) return;
    if (v === 1) { fromScan = { set: id, sheet: o.id }; return go("#/sheet/" + o.id); }
    if (v === 2 && await ask(`<h2>ลบแผ่นที่ ${no}?</h2>${img}<p>ลบแล้วกู้คืนไม่ได้ แต่สแกนใหม่ได้</p>`, [["ลบ", "red"], ["ยกเลิก", "sec"]]) === 0) {
      await DB.del("sheets", o.id); if (!live()) return;
      list = list.filter(x => x.id !== o.id); $("#pop").innerHTML = ""; count(); gone = 0; // กันกล้องบันทึกแผ่นเดิมซ้ำทันที
      hint("ลบแล้ว วางแผ่นถัดไป หรือกดปุ่มถ่ายเพื่อสแกนแผ่นเดิมใหม่");
    }
    busy = false;
  }

  async function accept(r, byHand) { // คืน true เมื่อจบการทำงานกับแผ่นนี้
    if (r.n !== s.n) { hint(`กระดาษนี้เป็นแบบ ${r.n} ข้อ แต่ชุดนี้ใช้ ${s.n} ข้อ`); return false; }
    const cv = document.createElement("canvas"); cv.width = OMR.W; cv.height = OMR.H; cv.getContext("2d").putImageData(new ImageData(r.rgba, OMR.W, OMR.H), 0, 0);
    if (keyMode) {
      s.key = r.ans.map(a => a !== null && a >= 0 ? a : -1); s.keySig = r.sig; s.keyAns = s.key.slice(); await DB.put("sets", s);
      const bad = r.ans.map((a, i) => a === null || a === OMR.OVER ? i : -1).filter(i => i >= 0);
      keyNote = { bad, text: `อ่านเฉลยได้ ${used(s)} ข้อ กรุณาตรวจทาน` + (bad.length ? ` ข้อ ${span(bad)} อ่านไม่ชัดหรือฝนเกิน 1 วง ให้กดเลือกเอง` : "") };
      go(exit); return true;
    }
    if (await DB.total() >= LIMIT.sheets) { hint(`ครบ ${nf(LIMIT.sheets)} แผ่นแล้ว แผ่นนี้ไม่ได้บันทึก`); await tooMany("sheets"); return true; }
    const nameImg = await jpeg(shrink(crop(cv, 10, 27, 128, 19), 0.7), 0.5);
    if (s.keySig && OMR.isSame({ ans: r.ans, sig: r.sig }, { ans: s.keyAns || s.key, sig: s.keySig }) && await ask(`<h2>แผ่นนี้เหมือนกระดาษเฉลย</h2><img class="name" alt="กรอบชื่อแผ่นนี้" src="${src(nameImg)}">`, [["ไม่บันทึก เป็นกระดาษเฉลย"], ["บันทึก เป็นของนักเรียน", "sec"]]) !== 1) { hint("วางกระดาษคำตอบของนักเรียน"); return true; }
    // เทียบซ้ำโดยไม่นับข้อที่ยังรอครูยืนยัน
    const same = list.findIndex(o => { const a = [], b = []; r.ans.forEach((v, i) => { if (v !== null && o.ans[i] !== null) { a.push(v); b.push(o.ans[i]); } }); return a.length > r.n / 2 && OMR.isSame({ ans: a, sig: r.sig }, { ans: b, sig: o.sig }); });
    if (same >= 0) {
      if (!byHand && last && list[same].id === last.id) { hint("แผ่นนี้ตรวจแล้ว ถ้าเป็นคนละแผ่น ให้กดปุ่มถ่าย"); return true; }
      const o = list[same];
      if (await ask(`<h2>อาจสแกนซ้ำกับแผ่นที่ ${same + 1}</h2><p>แผ่นที่กำลังสแกน</p><img class="name" alt="กรอบชื่อแผ่นใหม่" src="${src(nameImg)}"><p>แผ่นที่ ${same + 1} ได้ ${num(right(s, o.ans) * s.points)} คะแนน</p><img class="name" alt="กรอบชื่อแผ่นเดิม" src="${src(o.name)}">`, [["ไม่บันทึก แผ่นซ้ำ"], ["บันทึก เป็นคนละแผ่น", "sec"]]) !== 1) { hint("ไม่ได้บันทึกแผ่นซ้ำ"); return true; }
    }
    const need = r.ans.map((a, i) => a === null && s.key[i] >= 0 ? i : -1).filter(i => i >= 0);
    const seen = []; if (need.length) buzz(true);    for (let k = 0; k < need.length; k++) {
      const v = await confirmQ(nameImg, qCrop(cv, s.n, need[k]).toDataURL("image/jpeg", 0.9), need[k], r.why[need[k]], k + 1, need.length);
      if (v === null) { hint("ยกเลิกแผ่นนี้แล้ว ไม่ได้บันทึก"); return true; }
      r.ans[need[k]] = v; seen.push(need[k]);
    }
    if (!live()) return true;
    const rec = { id: uid(), setId: id, time: Date.now(), ans: r.ans, name: nameImg, img: await jpeg(cv, 0.72), sig: r.sig, seen };
    try { await DB.put("sheets", rec); } catch (e) { await ask("<h2>บันทึกไม่ได้</h2><p>พื้นที่ในมือถืออาจเต็ม แผ่นนี้ยังไม่ถูกบันทึก</p>", [["รับทราบ"]]); return true; }
    list.push(rec); last = rec; if (!live()) return true;
    count();
    showLast();
    buzz(over(s, rec).length > 0);
    hint(over(s, rec).length ? `บันทึกแล้ว แต่ฝนเกินข้อ ${span(over(s, rec))}` : "บันทึกแล้ว วางแผ่นถัดไป"); return true;
  }

  if (!keyMode && fromScan && fromScan.set === id) { last = list.find(o => o.id === fromScan.sheet) || null; if (last) showLast(); }
  fromScan = null;

  async function fromFile(f) {
    if (busy) return; busy = true; hint("กำลังอ่าน…");
    try {
      const im = await createImageBitmap(f), k = Math.min(1, 2400 / Math.max(im.width, im.height)), c = document.createElement("canvas"); c.width = im.width * k; c.height = im.height * k; c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      const v = look(c, c.width, c.height), r = v.d && shot(c, c.width, c.height, v.d, v.k);
      if (!r) hint(unsure ? UNSURE : "หาจุดดำไม่ครบสี่มุม ลองถ่ายใหม่"); else await accept(r, true);
    } catch (e) { console.error(e); hint("เปิดรูปนี้ไม่ได้"); }
    busy = false;
  }
  $("#file input").addEventListener("change", e => { if (e.target.files[0]) fromFile(e.target.files[0]); e.target.value = ""; });
  on("#shut", () => { manual = true; });

  try {
    if (!navigator.mediaDevices) throw new Error("no camera");
    const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 2048 }, height: { ideal: 1536 } } });
    if (stop) { st.getTracks().forEach(t => t.stop()); return; }
    stream = st; video.srcObject = st; await video.play();
    if (navigator.wakeLock) navigator.wakeLock.request("screen").then(w => { if (stop) w.release(); else wake = w; }).catch(() => {});
  } catch (e) {
    if (!live()) return;
    console.warn(e); hint(e.name === "NotAllowedError" ? "ยังไม่ได้อนุญาตให้ใช้กล้อง" : "เปิดกล้องไม่ได้"); $("#file").hidden = false; $(".aim").hidden = true; $("#shut").hidden = true; return;
  }

  async function tick() {
    if (stop) return;
    const w = video.videoWidth, h = video.videoHeight;
    if (!busy && w && !document.hidden) {
      busy = true;
      try {
        const { d, k } = look(video, w, h); outline(d); const got = seenCorners(d); light(got.filter(Boolean).length > 1);
        if (!d) {
          lost++; prev = null; steady = 0; if (lost > 2) { reads = []; }
          if (lost > 3) { gone = 9; hint((lost > 8 && where(got)) || (last ? "วางแผ่นถัดไป" : `วางกระดาษ${keyMode ? "เฉลย" : "คำตอบ"} ให้จุดดำ 4 มุมตรงกรอบ`)); }
          if (manual) hint("หาจุดดำไม่ครบสี่มุม ขยับให้เห็นทั้งแผ่น");
        } else {
          lost = 0; const tell = got.includes(false) ? where(got) : "";
          const mv = prev ? Math.max(...d.pts.map((p, i) => Math.hypot(p.x - prev.pts[i].x, p.y - prev.pts[i].y))) : 99;
          prev = d; steady = mv < small.width * 0.012 ? steady + 1 : 0;
          if (manual) { const r = shot(video, w, h, d, k); if (r) { gone = 0; reads = []; await accept(r, true); prev = null; } else hint(unsure ? UNSURE : "ภาพไม่ชัด ลองอีกครั้ง"); }
          else if (gone) {
            const mm = Math.hypot(d.pts[1].x - d.pts[0].x, d.pts[1].y - d.pts[0].y) * k / d.mm;
            if (mm < 3) hint(tell || "เข้าใกล้อีกนิด");
            else if (steady < 2) hint(tell || "ถือนิ่ง ๆ");
            else {
              const r = shot(video, w, h, d, k);
              if (unsure) hint(tell || UNSURE);
              else if (r && r.sharp < 12) hint("ภาพไม่ชัด รอโฟกัส");
              else if (r) {
                const eq = reads.find(o => o.n === r.n && o.ans.every((a, i) => a === r.ans[i]));
                reads.push({ n: r.n, ans: r.ans.slice(), why: r.why.slice() });
                if (eq || reads.length >= 4) { const f = eq ? r : merge(reads[reads.length - 2], r); reads = []; if (await accept(f, false)) gone = 0; prev = null; steady = 0; }
              }
            }
          } else if (steady >= 2 && last && ++peek % 6 === 0) { // เลื่อนแผ่นใหม่มาแทนโดยจุดดำไม่เคยหายจากจอ
            const r = shot(video, w, h, d, k);
            if (r && r.sharp >= 12 && !OMR.isSame({ ans: r.ans.map((a, i) => a === null || last.ans[i] === null ? last.ans[i] : a), sig: r.sig }, last)) gone = 9;
          }
        }
      } catch (e) { console.error(e); hint("อ่านไม่สำเร็จ ลองใหม่"); }
      manual = false; busy = false;
    }
    if (!stop) setTimeout(tick, 70);
  }
  tick();
}

/* ---------- 4. ยืนยันคำตอบ ---------- */
function pickHtml(sel) { return `<div class="pick">${[...CH].map((c, j) => `<button class="o ${sel === j ? "on" : ""}" data-v="${j}">${c}</button>`).join("")}</div><div class="two"><button class="sec ${sel === -1 ? "on" : ""}" data-v="-1">ไม่ตอบ</button><button class="sec" data-v="-2">ตอบเกิน</button></div>`; }
function wirePick(root, set) { on("[data-v]", b => { root.querySelectorAll("[data-v]").forEach(o => { const y = o === b; o.classList.toggle("on", y); o.style.background = y ? "#4a0f19" : ""; o.style.color = y ? "#fff" : ""; o.setAttribute("aria-pressed", y); }); set(+b.dataset.v); }, root); }
function confirmQ(nameImg, img, q, why, k, of) {
  return new Promise(ok => {
    let v = null;
    $layer.innerHTML = `<div class="dlg" role="dialog" aria-modal="true"><img class="name" alt="กรอบชื่อนักเรียน" src="${src(nameImg)}"><h2>ข้อ ${q + 1} ${why === "cross" ? "พบรอยขีดฆ่า" : "รอยไม่ชัด"}${of > 1 ? ` (${k}/${of})` : ""}</h2><img class="crop" alt="ภาพคำตอบข้อ ${q + 1}" src="${img}"><p>นักเรียนตอบข้อไหน?</p>${pickHtml(null)}<button id="ok" disabled>ยืนยัน</button><button class="red" id="no">ทิ้งแผ่นนี้ ไม่บันทึก</button></div>`;
    closeAsk = () => { $layer.innerHTML = ""; closeAsk = null; ok(null); };
    wirePick($layer, x => { v = x; $layer.querySelector("#ok").disabled = false; });
    on("#ok", () => { $layer.innerHTML = ""; closeAsk = null; ok(v); }, $layer);
    on("#no", () => closeAsk(), $layer);
  });
}

/* ---------- 5. รายงานคะแนน ---------- */
const tabs = (id, i) => `<div class="seg"><button class="${i ? "" : "on"}" data-go="#/report/${id}">คะแนน</button><button class="${i ? "on" : ""}" data-go="#/item/${id}">วิเคราะห์รายข้อ</button></div>`;
let order = "scan", onlyLook = "", fromScan = null; // onlyLook = ชุดที่กำลังกรองแผ่นต้องดู, fromScan = แผ่นที่เปิดดูจากหน้ากล้อง
async function report(id, live) {
  const s = await DB.get("sets", id), list = s ? await DB.sheets(id) : [];
  if (!live()) return; if (!s) return go("#/"); if (!s.locked) return go("#/set/" + id);
  fromScan = null;
  let v = list.map((o, i) => ({ o, i, p: right(s, o.ans) * s.points }));
  if (order === "score") v.sort((a, b) => b.p - a.p || a.i - b.i);
  const avg = v.length ? v.reduce((t, x) => t + x.p, 0) / v.length : 0, top = v.map(x => x.p), look = v.filter(x => unread(s, x.o).length || over(s, x.o).length), only = onlyLook === id && look.length > 0;
  if (only) v = look;
  page(title(s), tabs(id, 0) + (used(s) < s.n ? `<p>ตรวจ ${used(s)} ข้อ · ไม่ตรวจข้อ ${skipped(s)}</p>` : "") + `<button class="big" data-go="#/scan/${id}"><svg viewBox="0 0 24 24" aria-hidden="true">${TABS[2][3]}</svg>${list.length ? "สแกนต่อ" : "สแกน"}</button><button class="sec" data-go="#/key/${id}">แก้ไขชุดข้อมูล</button>` + (list.length ? `<p>ตรวจแล้ว ${list.length} แผ่น · เฉลี่ย ${num(avg)} · สูงสุด ${num(Math.max(...top))} · ต่ำสุด ${num(Math.min(...top))}</p>${look.length ? `<div class="look"><span><b>มี ${look.length} แผ่นต้องดู</b><span>${only ? "กำลังแสดงเฉพาะแผ่นเหล่านี้" : "มีข้ออ่านไม่ชัดหรือฝนเกิน 1 วง"}</span></span><button class="sec me" id="look">${only ? "ดูทั้งหมด" : "ดูแผ่นเหล่านี้"}</button></div>` : ""}<button class="sec" id="xl">ดาวน์โหลด Excel</button><div class="row"><span>เรียงตาม</span><div class="seg"><button data-o="scan" class="${order === "scan" ? "on" : ""}">ลำดับสแกน</button><button data-o="score" class="${order === "score" ? "on" : ""}">คะแนน</button></div></div>` + v.map(x => `<button class="sheet" data-go="#/sheet/${x.o.id}"><img class="name" alt="กรอบชื่อแผ่นที่ ${x.i + 1}" src="${src(x.o.name)}"><span class="row"><span class="mut">แผ่นที่ ${x.i + 1}${unread(s, x.o).length ? ` <b class="err">อ่านไม่ชัดข้อ ${span(unread(s, x.o))}</b>` : ""}${over(s, x.o).length ? ` <b class="err">ฝนเกินข้อ ${span(over(s, x.o))}</b>` : ""}</span><span class="score">${num(x.p)}<small>/${full(s)}</small></span></span></button>`).join("") : '<p class="mut">ยังไม่มีแผ่นที่ตรวจ</p>') + '<div class="two"><button class="sec" id="again">ทำซ้ำ</button><button class="red" id="del">ลบชุดนี้</button></div><p class="mut">ทำซ้ำ คือสร้างชุดใหม่ที่ใช้เฉลยเดิม สำหรับห้องอื่น</p>', "#/sets");
  on("#again", () => repeatSet(id));
  on("#look", async () => { onlyLook = only ? "" : id; const y = scrollY; await route(); scrollTo(0, y); });
  on("[data-o]", b => { order = b.dataset.o; route(); });
  on("#xl", b => excel(s, list, b));
  on("#del", async () => { if (await ask(`<h2>ลบชุดนี้และผลทั้งหมด?</h2><p>${esc(title(s))} · ${list.length} แผ่น</p><p><b>ลบแล้วกู้คืนไม่ได้</b></p>`, [["ลบทั้งหมด", "red"], ["ยกเลิก", "sec"]]) === 0) { await DB.delSet(id); go("#/sets"); } });
}

// แก้เฉลยหลังเริ่มสแกน: คะแนนทุกหน้าคำนวณจากเฉลยปัจจุบัน จึงปรับตามทันทีที่บันทึก
async function editSet(id, live) {
  const s = await DB.get("sets", id), list = s ? await DB.sheets(id) : [];
  if (!live()) return; if (!s) return go("#/"); if (!s.locked) return go("#/set/" + id);
  const d = { ...s, key: s.key.slice() }, key = d.key, back = "#/report/" + id;
  page("แก้ไขชุดข้อมูล", `${infoHtml(s)}${pointsHtml(s)}<p class="mut">แบบ ${s.n} ข้อ เปลี่ยนจำนวนข้อไม่ได้ เพราะต้องตรงกับกระดาษที่ใช้สอบ</p><h2>เฉลย</h2><p class="mut">วงสีเข้มคือเฉลยใหม่ วงขอบเขียวคือเฉลยเดิม แตะซ้ำเพื่อไม่ตรวจข้อนั้น</p><div id="key">${key.map((k, i) => `<div class="q"><b>${i + 1}</b>${[...CH].map((c, j) => `<button class="o ${k === j ? "on key" : ""}" aria-pressed="${k === j}" aria-label="ข้อ ${i + 1} ${c}" data-q="${i}" data-c="${j}">${c}</button>`).join("")}<small>${k < 0 ? "ไม่ตรวจ" : ""}</small></div>`).join("")}</div><div class="stick"><p class="err" id="err" role="alert"></p><div class="two"><button class="sec" data-go="${back}">ยกเลิก</button><button id="save" disabled>บันทึก</button></div></div>`, back);
  const diff = () => key.map((k, i) => k !== s.key[i] ? i : -1).filter(i => i >= 0);
  const check = () => {
    const err = !d.subject ? "กรอกวิชาก่อน" : !d.points ? "กรอกคะแนนต่อข้อเป็นตัวเลขมากกว่า 0" : !used(d) ? "เลือกเฉลยอย่างน้อย 1 ข้อ" : "";
    $app.querySelector("#err").textContent = err;
    const edited = diff().length > 0 || ["subject", "room", "exam", "points"].some(f => d[f] !== s[f]);
    dirty = edited ? location.hash : "";
    $app.querySelector("#save").disabled = !!err || !edited;
  };
  wireInfo(d, check);
  on("[data-q]", b => {
    const q = +b.dataset.q, c = +b.dataset.c; key[q] = key[q] === c ? -1 : c;
    b.parentNode.querySelectorAll(".o").forEach(o => { const y = o === b && key[q] >= 0; o.classList.toggle("on", y); o.setAttribute("aria-pressed", y); });
    b.parentNode.querySelector("small").textContent = key[q] < 0 ? "ไม่ตรวจ" : key[q] !== s.key[q] ? "แก้" : "";
    check();
  });
  on("#save", async () => {
    const df = diff(), pt = x => o => right(x, o.ans) * x.points, was = pt(s), now = pt(d);
    if (list.length && (df.length || d.points !== s.points)) { // กระทบคะแนน ให้ยืนยันก่อน
      const up = list.filter(o => now(o) > was(o)).length, down = list.filter(o => now(o) < was(o)).length, look = list.filter(o => unread(d, o).length).length;
      if (await ask(`<h2>บันทึกและปรับคะแนน?</h2>${df.length ? `<p>${df.map(i => `ข้อ ${i + 1}: ${keyCh(s.key[i])} → <b>${keyCh(key[i])}</b>`).join("<br>")}</p>` : ""}${d.points !== s.points ? `<p>ข้อละ ${num(s.points)} → <b>${num(d.points)}</b> คะแนน</p>` : ""}${full(s) !== full(d) ? `<p>คะแนนเต็ม ${full(s)} → <b>${full(d)}</b></p>` : ""}${look ? `<p class="err">มี ${look} แผ่นที่อ่านบางข้อไม่ชัด ให้เปิดแผ่นนั้นแล้วเลือกคำตอบเอง</p>` : ""}<p>คะแนนเพิ่มขึ้น ${up} แผ่น ลดลง ${down} แผ่น เท่าเดิม ${list.length - up - down} แผ่น</p><p class="mut">ถ้าเคยดาวน์โหลด Excel ไว้ ให้ดาวน์โหลดใหม่</p>`, [["บันทึกและปรับคะแนน"], ["กลับไปแก้", "sec"]]) !== 0) return;
    }
    await DB.put("sets", d); dirty = ""; go(back);
  });
}

// กระดาษของนักเรียนพร้อมเครื่องหมายถูกผิด หน่วยใน SVG เป็นมิลลิเมตร
function paperView(s, o) {
  const L = OMR.LAYOUT[s.n], wide = L.hp > 8, w = wide ? 13.6 : 10.6, z = wide ? 1 : 0.72, G = "#1a8f3c", R = "#d3122a";
  const mark = o.ans.map((a, i) => {
    const k = s.key[i], [x, y] = OMR.bubble(s.n, i, 0), m = x - w, ok = a === k, c = ok ? G : R;
    const dot = !o.img && a >= 0 ? `<circle cx="${x + a * L.hp}" cy="${y}" r="${L.r * 0.9}" fill="#333"/>` : "";
    if (k < 0) return dot;
    const ring = a >= 0 ? `<circle cx="${x + a * L.hp}" cy="${y}" r="${L.r + 0.7}" fill="none" stroke="${c}" stroke-width=".95"/>` : "";
    const sign = a === null ? `<text x="${m}" y="${y + 1.7 * z}" font-size="${5 * z}" font-weight="700" text-anchor="middle" fill="#b35c00">?</text>` : `<path transform="translate(${m} ${y}) scale(${z})" d="${ok ? "M-1.9 .1l1.4 1.6 2.6-3.6" : "M-1.6-1.6l3.2 3.2m0-3.2l-3.2 3.2"}" fill="none" stroke="${c}" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"/>`;
    const say = a === null ? "ไม่ชัด" : a === -1 ? "ไม่ตอบ" : a === -2 ? "ตอบเกิน" : `ตอบ ${CH[a]} ${ok ? "ถูก" : "ผิด"}`;
    return dot + `<g data-q="${i}" role="button" tabindex="0" aria-label="ข้อ ${i + 1} ${say} แตะเพื่อแก้"><rect x="${m - 2 * z}" y="${y - L.vp / 2}" width="${w + 4 * L.hp + 2 * z + L.r + 0.7}" height="${L.vp}" fill="transparent"/>${ring}${sign}</g>`;
  }).join("");
  return `<div class="paper"><img ${o.img ? 'class="full"' : ""} alt="กระดาษคำตอบของนักเรียน" src="${o.img ? src(o.img) : `sheets/${s.n}-half.png?v=59`}"><svg viewBox="0 0 148 210">${o.img ? "" : `<image x="10" y="27" width="128" height="19" preserveAspectRatio="none" href="${src(o.name)}"/>`}${mark}</svg></div>`;
}
async function sheetView(id, live) {
  const o = await DB.get("sheets", id), s = o && await DB.get("sets", o.setId), list = s ? await DB.sheets(s.id) : [];
  if (!live()) return; if (!s) return go("#/");
  const at = list.findIndex(x => x.id === id) + 1, cam = fromScan && fromScan.sheet === id;
  const p = x => right(s, x.ans), seq = list.map((x, i) => ({ x, i })).filter(({ x }) => onlyLook !== s.id || x.id === id || unread(s, x).length || over(s, x).length);
  if (order === "score") seq.sort((a, b) => p(b.x) - p(a.x) || a.i - b.i);
  const k = seq.findIndex(v => v.x.id === id), step = (v, t) => `<button class="sec me" ${v ? `data-step="${v.x.id}"` : "disabled"}>${t}</button>`;
  page(`แผ่นที่ ${at}`, `${cam || seq.length < 2 ? "" : `<div class="row">${step(seq[k - 1], "‹ ก่อนหน้า")}<span class="mut">${k + 1} จาก ${seq.length}</span>${step(seq[k + 1], "ถัดไป ›")}</div>`}<div class="score">${num(right(s, o.ans) * s.points)}<small>/${full(s)} · ถูก ${right(s, o.ans)} ข้อ</small></div>${paperView(s, o)}${over(s, o).length ? `<div class="look"><span><b>ฝนเกินข้อ ${span(over(s, o))}</b><span>แตะข้อนั้นเพื่อเลือกคำตอบ หรือยืนยันว่าตอบเกิน</span></span></div>` : ""}<p class="mut">แตะข้อที่ระบบอ่านผิดเพื่อแก้${o.img ? "" : " ภาพถ่ายจริงอยู่ในเครื่องที่สแกน หน้านี้จึงแสดงคำตอบบนกระดาษเปล่า"}</p>${cam ? `<button data-go="#/scan/${s.id}">กลับไปสแกนต่อ</button>` : ""}<button class="red" id="del">ลบแผ่นนี้</button>`, (cam ? "#/scan/" : "#/report/") + s.id);
  on("[data-step]", b => location.replace(location.href.split("#")[0] + "#/sheet/" + b.dataset.step)); // ไม่สะสมในปุ่มย้อนของเครื่อง
  const im = $app.querySelector(".full");
  $app.querySelectorAll("g[data-q]").forEach(g => g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); g.dispatchEvent(new MouseEvent("click", { bubbles: true })); } }));
  on("[data-q]", b => {
    const q = +b.dataset.q; let v = o.ans[q];
    const c = document.createElement("canvas"); c.width = OMR.W; c.height = OMR.H; if (im && im.naturalWidth) c.getContext("2d").drawImage(im, 0, 0, OMR.W, OMR.H);
    $layer.innerHTML = `<div class="dlg" role="dialog" aria-modal="true"><h2>แก้ข้อ ${q + 1}</h2>${im ? `<img class="crop" alt="ภาพคำตอบข้อ ${q + 1}" src="${qCrop(c, s.n, q).toDataURL("image/jpeg", 0.9)}">` : ""}<p>เฉลย ${CH[s.key[q]]} · ตอนนี้อ่านเป็น ${v === null ? "ไม่ชัด" : v === -1 ? "ไม่ตอบ" : v === -2 ? "ตอบเกิน" : CH[v]}</p>${pickHtml(null)}<button id="ok" disabled>บันทึก</button><button class="sec" id="no">ยกเลิก</button></div>`;
    closeAsk = () => { $layer.innerHTML = ""; closeAsk = null; };
    wirePick($layer, x => { v = x; $layer.querySelector("#ok").disabled = false; });
    on("#no", () => closeAsk(), $layer);
    on("#ok", async () => { o.ans[q] = v; o.seen = [...new Set([...(o.seen || []), q])]; await DB.put("sheets", o); closeAsk(); const y = scrollY; await route(); scrollTo(0, y); }, $layer);
  });
  on("#del", async () => { if (await ask(`<h2>ลบแผ่นที่ ${at}?</h2><img class="name" alt="กรอบชื่อนักเรียน" src="${src(o.name)}"><p>ลบแล้วกู้คืนไม่ได้ แต่สแกนใหม่ได้</p>`, [["ลบ", "red"], ["ยกเลิก", "sec"]]) === 0) { await DB.del("sheets", id); go("#/report/" + s.id); } });
}

/* ---------- ลบชุดเก่า ---------- */
// หลอดโควตา ใช้ในหน้าบัญชีและหน้าลบชุดเก่า เป็นสีแดงเมื่อใช้ถึง 90%
const bar = (n, max, u) => `<div><div class="row"><span>${u}</span><b>${nf(n)} / ${nf(max)}</b></div><div class="bar"><i class="${n >= max * 0.9 ? "hot" : ""}" style="width:${Math.min(100, n / max * 100)}%"></i></div></div>`;
const quota = (sheets, sets) => `<div class="card">${bar(sheets, LIMIT.sheets, "แผ่น")}${bar(sets, LIMIT.sets, "ชุด")}</div>`;
async function clean(_, live) {
  const v = []; for (const s of await DB.all("sets")) v.push({ s, ...await DB.stat(s.id) });
  v.sort((a, b) => (a.last || a.s.created) - (b.last || b.s.created));
  if (!live()) return;
  const sum = v.reduce((t, x) => t + x.n, 0);
  page("ลบชุดเก่า", `${quota(sum, v.length)}<p class="mut">เรียงจากเก่าสุด โหลด Excel เก็บคะแนนไว้ก่อนลบ ชุดที่ไม่ได้สแกนเพิ่ม 6 เดือนจะถูกลบเอง โดยเตือนล่วงหน้า 30 วัน</p>${v.length ? v.map(x => `<div class="card pickset"><label><input type="checkbox" value="${x.s.id}"><span><b>${esc(title(x.s))}</b><span class="mut">${x.n ? `${nf(x.n)} แผ่น · สแกนล่าสุด ${thai(x.last)}` : `ยังไม่มีแผ่นที่ตรวจ · สร้าง ${thai(x.s.created)}`}</span>${ending(x.s, x) ? `<span class="err">จะถูกลบอัตโนมัติ ${thai(gone(x.s, x))}</span>` : ""}</span></label>${x.n ? `<button class="sec cp" data-xl="${x.s.id}">Excel</button>` : ""}</div>`).join("") : '<p class="mut">ยังไม่มีชุดข้อสอบ</p>'}<div class="stick"><button class="red" id="wipe" disabled>เลือกชุดที่จะลบ</button></div>`, "#/sets");
  const boxes = [...$app.querySelectorAll(".pickset input")], w = document.getElementById("wipe");
  const chosen = () => { const ids = boxes.filter(b => b.checked).map(b => b.value); return v.filter(x => ids.includes(x.s.id)); };
  const show = () => { const c = chosen(); w.disabled = !c.length; w.textContent = c.length ? `ลบ ${c.length} ชุด (${nf(c.reduce((t, x) => t + x.n, 0))} แผ่น)` : "เลือกชุดที่จะลบ"; };
  boxes.forEach(b => b.addEventListener("change", show)); show();
  on("[data-xl]", b => xlOf(b.dataset.xl, b));
  on("#wipe", async () => {
    const c = chosen(); if (!c.length) return;
    if (await ask(`<h2>ลบ ${c.length} ชุดและผลทั้งหมด?</h2><ul>${c.map(x => `<li>${esc(title(x.s))} · ${nf(x.n)} แผ่น</li>`).join("")}</ul><p><b>ลบแล้วกู้คืนไม่ได้</b> และหายจากทุกเครื่องที่ใช้บัญชีนี้ โหลด Excel เก็บไว้หรือยัง</p>`, [["ลบทั้งหมด", "red"], ["ยกเลิก", "sec"]]) !== 0) return;
    w.disabled = true; for (const x of c) await DB.delSet(x.s.id);
    if (live()) route();
  });
}

/* ---------- 6. วิเคราะห์รายข้อ ---------- */
function analyse(s, list, pct) {
  const r = list.map((o, i) => ({ o, i, p: right(s, o.ans) })).sort((a, b) => b.p - a.p || a.i - b.i), N = r.length;
  const g = N < 2 ? 0 : Math.max(1, Math.min(Math.floor(N / 2), Math.round(N * pct / 100))), hi = r.slice(0, g), lo = r.slice(N - g);
  const ok = (a, q) => a.filter(x => x.o.ans[q] === s.key[q]).length;
  return { g, rows: s.key.map((k, q) => { const c = [0, 1, 2, 3, 4, -1, -2].map(v => list.filter(o => o.ans[q] === v).length); return { q, k, c, p: N ? ok(r, q) / N : 0, r: g ? (ok(hi, q) - ok(lo, q)) / g : null }; }).filter(x => x.k >= 0) };
}
// เกณฑ์ที่ใช้กันทั่วไป: p 0.20–0.80 และ r ตั้งแต่ 0.20 ขึ้นไป
const tagP = p => { p = +p.toFixed(2); return p > 0.8 ? ["easy", "ง่ายไป"] : p < 0.2 ? ["bad", "ยากไป"] : ["good", "เหมาะสม"]; };
const tagR = r => { r = +r.toFixed(2); return r < 0 ? ["bad", "ติดลบ"] : r < 0.2 ? ["bad", "ควรปรับ"] : r < 0.4 ? ["fair", "พอใช้"] : ["good", "ดี"]; };
const mark = (v, [c, t]) => `<span class="tag ${c}"><b>${v.toFixed(2)}</b>${t}</span>`;
const GUIDE = `<div class="card guide"><b>p คือความยากง่าย ควรอยู่ที่ 0.20–0.80</b><p><i class="tag good">เหมาะสม</i> 0.20–0.80</p><p><i class="tag easy">ง่ายไป</i> มากกว่า 0.80 เกือบทุกคนตอบถูก</p><p><i class="tag bad">ยากไป</i> น้อยกว่า 0.20 แทบไม่มีคนตอบถูก</p><b>r คืออำนาจจำแนก ควรตั้งแต่ 0.20 ขึ้นไป</b><p class="mut">บอกว่าข้อนั้นแยกเด็กเก่งกับเด็กอ่อนได้ดีแค่ไหน</p><p><i class="tag good">ดี</i> 0.40 ขึ้นไป</p><p><i class="tag fair">พอใช้</i> 0.20–0.39</p><p><i class="tag bad">ควรปรับ</i> 0.00–0.19 แยกแทบไม่ได้</p><p><i class="tag bad">ติดลบ</i> เด็กอ่อนตอบถูกมากกว่าเด็กเก่ง ให้ตรวจเฉลยก่อน</p></div>`;
function spread(s, list) { // แบ่ง 5 ระดับตามร้อยละของข้อที่ตรวจจริง จึงใช้ได้กับทุกจำนวนข้อ
  const u = used(s), N = list.length, at = p => Math.ceil(u * p / 100 - 1e-9), sc = c => num(c * s.points), got = list.map(o => right(s, o.ans));
  const rows = [[80, "80% ขึ้นไป"], [70, "70–79%"], [60, "60–69%"], [50, "50–59%"], [0, "ต่ำกว่า 50%"]].map(([p, t], i, l) => { const lo = at(p), hi = i ? at(l[i - 1][0]) - 1 : u; return { t, lo, hi, n: got.filter(c => c >= lo && c <= hi).length }; });
  const top = Math.max(...rows.map(x => x.n)), half = got.filter(c => c >= at(50)).length;
  return `<div class="card"><b>การกระจายคะแนน</b><p>ได้ครึ่งหนึ่งขึ้นไป <b>${half} จาก ${N} คน</b> (${Math.round(half / N * 100)}%)</p><div class="hist">${rows.map(x => { const v = x.lo > x.hi ? "–" : x.lo === x.hi ? sc(x.lo) : `${sc(x.lo)}–${sc(x.hi)}`; return `<div><span>${x.t}<small>${v === "–" ? "ไม่มีคะแนนช่วงนี้" : v + " คะแนน"}</small></span><i><u style="width:${x.n / top * 100}%"></u></i><b>${x.n} คน</b></div>`; }).join("")}</div><span class="mut">คิดจาก ${u} ข้อที่ตรวจ คะแนนเต็ม ${full(s)}</span></div>`;
}
function hardest(s, list, rows) { // 3 ข้อที่ผิดมากที่สุด พร้อมตัวเลือกที่ถูกหลอกมากที่สุด
  const v = rows.map(x => ({ x, bad: x.c.reduce((t, n, j) => t + (j === x.k ? 0 : n), 0) })).filter(v => v.bad).sort((a, b) => b.bad - a.bad || a.x.q - b.x.q).slice(0, 3);
  const name = [...CH].map(c => "เลือก " + c).concat("ไม่ตอบ", "ฝนเกิน 1 วง");
  return v.length ? `<div class="card"><b>ข้อที่ผิดมากที่สุด</b>${v.map(({ x, bad }) => { const m = Math.max(...x.c.map((n, j) => j === x.k ? 0 : n)), j = x.c.findIndex((n, j) => j !== x.k && n === m); return `<div class="hard"><b>ข้อ ${x.q + 1}</b><span>ผิด ${bad} จาก ${list.length} คน<span class="mut">เฉลย ${CH[x.k]} · ที่ผิดส่วนใหญ่${name[j]} (${m} คน)</span></span></div>`; }).join("")}</div>` : "";
}
async function items(id, live) {
  const s = await DB.get("sets", id), list = s ? await DB.sheets(id) : [];
  if (!live()) return; if (!s) return go("#/");
  const pct = s.pct || 27, a = analyse(s, list, pct);
  page(title(s), tabs(id, 1) + (list.length ? `${spread(s, list)}${hardest(s, list, a.rows)}<h2>ค่า p และ r รายข้อ</h2><div class="row"><span>กลุ่มสูง-ต่ำ</span><div class="seg">${[27, 33, 50].map(v => `<button data-p="${v}" class="${v === pct ? "on" : ""}">${v}%</button>`).join("")}</div></div><p class="mut">${a.g ? `กลุ่มสูง ${a.g} คน กลุ่มต่ำ ${a.g} คน จากทั้งหมด ${list.length} แผ่น` : "ต้องมีอย่างน้อย 2 แผ่นจึงคำนวณค่า r ได้"}${list.length < 30 ? " · แผ่นยังน้อย ให้ดูค่าเป็นแนวทาง" : ""}</p>${GUIDE}<div class="wrap"><table><thead><tr><th>ข้อ</th>${[...CH].map(c => `<th>${c}</th>`).join("")}<th>ถูก</th><th>p</th><th>r</th></tr></thead><tbody>${a.rows.map(x => `<tr><td>${x.q + 1}</td>${x.c.slice(0, 5).map((v, j) => `<td class="${j === x.k ? "ok" : ""}">${v}</td>`).join("")}<td>${Math.round(x.p * 100)}%</td><td>${mark(x.p, tagP(x.p))}</td><td>${x.r === null ? "–" : mark(x.r, tagR(x.r))}</td></tr>`).join("")}</tbody></table></div><p class="mut">ช่องสีเขียวคือคำตอบที่ถูก ตัวเลขใต้ ก–จ คือจำนวนนักเรียนที่เลือก</p>` : '<p class="mut">ยังไม่มีแผ่นที่ตรวจ</p>'), "#/sets");
  on("[data-p]", async b => { s.pct = +b.dataset.p; await DB.put("sets", s); route(); });
}

/* ---------- Excel ---------- */
function workbook(s, list) {
  const pct = s.pct || 27, a = analyse(s, list, pct), H = v => ({ v, s: 1 }), C = v => ({ v, s: 2 });
  const qs = s.key.map((k, i) => i).filter(i => s.key[i] >= 0);
  const rows = [[{ v: title(s), s: 5 }], [`${qs.length} ข้อ ข้อละ ${num(s.points)} คะแนน ตรวจ ${list.length} แผ่น${qs.length < s.n ? ` ไม่ตรวจข้อ ${skipped(s)}` : ""}`], [H("แผ่นที่"), H("ชื่อ-นามสกุล / ชั้น / เลขที่"), H("คะแนน"), H("คะแนนเต็ม"), ...qs.map(q => H(q + 1))], [C(""), C("เฉลย"), C(""), C(""), ...qs.map(q => ({ v: CH[s.key[q]], s: 3 }))]];
  const heights = {}, images = [];
  list.forEach((o, i) => { heights[rows.length] = 45; images.push({ row: rows.length, col: 1, data: new Uint8Array(o.name), w: 350, h: 52 }); rows.push([C(i + 1), "", C(Math.round(right(s, o.ans) * s.points * 100) / 100), C(Math.round(qs.length * s.points * 100) / 100), ...qs.map(q => ({ v: letter(o.ans[q]), s: o.ans[q] === s.key[q] ? 3 : 2 }))]); });
  const D = v => ({ v: v === null ? "–" : Math.round(v * 100) / 100, s: 4 });
  const it = [[{ v: title(s), s: 5 }], [a.g ? `กลุ่มสูง-ต่ำ ${pct}% กลุ่มละ ${a.g} คน` : "มีไม่ถึง 2 แผ่น จึงไม่คำนวณค่า r"], ["ข้อ", "เฉลย", ...CH, "ไม่ตอบ", "ตอบเกิน", "ร้อยละที่ตอบถูก", "ค่า p", "ค่า r"].map(H), ...a.rows.map(x => [C(x.q + 1), C(CH[x.k]), ...x.c.map((v, j) => ({ v, s: j === x.k ? 3 : 2 })), D(x.p * 100), D(x.p), D(x.r)])];
  return XLSX.build([{ name: "คะแนน", cols: [8, 51, 10, 12, ...qs.map(() => 5.5)], rows, heights, images, freeze: [3, 4] }, { name: "วิเคราะห์รายข้อ", cols: [7, 8, 7, 7, 7, 7, 7, 9, 10, 17, 9, 9], rows: it, freeze: [1, 3] }]);
}
function excel(s, list, btn) {
  btn.disabled = true;
  try {
    const u = URL.createObjectURL(workbook(s, list)), a = document.createElement("a");
    a.href = u; a.download = title(s).replace(/[\\/:*?"<>|]/g, "-") + ".xlsx"; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
  } catch (e) { console.error(e); ask("<h2>สร้างไฟล์ไม่ได้</h2><p>ลองใหม่อีกครั้ง ข้อมูลยังอยู่ครบ</p>", [["รับทราบ"]]); }
  btn.disabled = false;
}
Cloud.start();
if (navigator.serviceWorker && !window.CLOUD_API) navigator.serviceWorker.register("sw.js").catch(e => console.warn(e)); // เปิดแอปได้ตอนไม่มีเน็ต
