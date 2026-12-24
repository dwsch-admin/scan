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
const unread = (s, o) => o.ans.map((a, i) => a === null && s.key[i] >= 0 ? i : -1).filter(i => i >= 0);

/* ---------- ที่เก็บข้อมูลในมือถือ ---------- */
const DB = (() => {
  let p;
  const open = () => p || (p = new Promise((ok, no) => {
    const r = indexedDB.open("dsw-exam", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("sets", { keyPath: "id" }); r.result.createObjectStore("sheets", { keyPath: "id" }).createIndex("set", "setId"); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
  const tx = async (stores, mode, fn) => {
    const db = await open();
    return new Promise((ok, no) => { const t = db.transaction(stores, mode); let q = fn(t); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); });
  };
  return {
    all: st => tx([st], "readonly", t => t.objectStore(st).getAll()),
    get: (st, id) => tx([st], "readonly", t => t.objectStore(st).get(id)),
    put: (st, v) => tx([st], "readwrite", t => t.objectStore(st).put(v)),
    del: (st, id) => tx([st], "readwrite", t => t.objectStore(st).delete(id)),
    sheets: async id => (await tx(["sheets"], "readonly", t => t.objectStore("sheets").index("set").getAll(id))).sort((a, b) => a.time - b.time),
    delSet: id => tx(["sets", "sheets"], "readwrite", t => { t.objectStore("sets").delete(id); const c = t.objectStore("sheets").index("set").openCursor(IDBKeyRange.only(id)); c.onsuccess = () => { if (c.result) { c.result.delete(); c.result.continue(); } }; })
  };
})();

/* ---------- ส่วนช่วยแสดงผล ---------- */
let urls = [], cleanup = null, turn = 0;
const src = data => { const u = URL.createObjectURL(new Blob([data], { type: "image/jpeg" })); urls.push(u); return u; };
function page(head, body, back) {
  $app.innerHTML = `<header>${back !== undefined ? `<button class="back" aria-label="กลับ" data-go="${back}">‹</button>` : '<img src="logo.png" alt="ตราโรงเรียน">'}<h1>${esc(head).split(" ").map(w => `<span>${w}</span>`).join(" ")}</h1></header><main>${body}</main>`;
}
const on = (sel, fn, root = $app) => root.querySelectorAll(sel).forEach(e => e.addEventListener("click", () => fn(e)));
const go = h => { location.hash = h; };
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

async function route() {
  const my = ++turn;
  if (cleanup) { cleanup(); cleanup = null; }
  if (closeAsk) closeAsk(-1);
  const old = urls; urls = [];
  const [, name, id] = location.hash.split("/");
  const v = { set: setup, scan, report, item: items, key: editKey, sheet: sheetView, paper }[name] || home;
  try { await v(id, () => my === turn); } catch (e) { console.error(e); if (my === turn) page("เกิดข้อผิดพลาด", `<p class="err">เปิดหน้านี้ไม่ได้</p><p>${esc(e && e.message || e)}</p><p>ถ้าใช้โหมดส่วนตัว ให้เปิดด้วยโหมดปกติ</p>`, "#/"); }
  old.forEach(u => URL.revokeObjectURL(u));
  if (my === turn) scrollTo(0, 0);
}
addEventListener("hashchange", route);

/* ---------- 1. หน้าแรก ---------- */
async function home(_, live) {
  const sets = (await DB.all("sets")).sort((a, b) => b.created - a.created), n = {};
  for (const s of sets) n[s.id] = (await DB.sheets(s.id)).length;
  if (!live()) return;
  page("ระบบตรวจข้อสอบ โรงเรียนดงสว่างวิทยา", `<button id="new">สร้างชุดข้อสอบใหม่</button><button class="sec" data-go="#/paper">ดาวน์โหลดกระดาษคำตอบ</button><h2>ชุดข้อสอบของฉัน</h2>` +
    (sets.length ? sets.map(s => `<div class="card"><button class="open" data-go="#/${s.locked ? "report" : "set"}/${s.id}"><b>${esc(title(s))}</b><span class="mut">${s.locked && used(s) < s.n ? `ตรวจ ${used(s)} จาก ${s.n}` : s.n} ข้อ · ${s.locked ? (n[s.id] ? `ตรวจแล้ว ${n[s.id]} แผ่น` : "ยังไม่มีแผ่นที่ตรวจ") : "ยังไม่เริ่มสแกน"}</span></button><button class="sec cp" data-copy="${s.id}">คัดลอก</button></div>`).join("") : '<p class="mut">ยังไม่มีชุดข้อสอบ</p>'));
  on("#new", async () => { const s = { id: uid(), created: Date.now(), subject: "", room: "", exam: "", n: 30, points: 1, key: Array(30).fill(-1), locked: false }; await DB.put("sets", s); go("#/set/" + s.id); });
  on("[data-copy]", async b => { const s = sets.find(x => x.id === b.dataset.copy); const c = { ...s, id: uid(), created: Date.now(), room: "", key: s.key.slice(), locked: false }; await DB.put("sets", c); go("#/set/" + c.id); });
}

async function paper() {
  page("กระดาษคำตอบ", [30, 50].map(n => `<h2>แบบ ${n} ข้อ</h2><a class="dl" href="sheets/${n}-a4.png?v=13" download="กระดาษคำตอบ-${n}ข้อ-A4.png">A4 มี 2 ชุดต่อแผ่น</a><a class="dl" href="sheets/${n}-half.png?v=13" download="กระดาษคำตอบ-${n}ข้อ-ครึ่งA4.png">ครึ่ง A4 มี 1 ชุด</a>`).join("") + '<p>พิมพ์แล้วต้องเห็นจุดดำครบทั้งสี่มุม ถ้าขาด ให้เลือกพิมพ์แบบพอดีกับหน้ากระดาษ</p>', "#/");
}

/* ---------- 2. ตั้งค่าเฉลย ---------- */
let keyNote = null;
async function setup(id, live) {
  const s = await DB.get("sets", id);
  if (!live()) return;
  if (!s) return go("#/");
  if (s.locked) return go("#/report/" + id);
  const { text: note, bad = [] } = keyNote || {}; keyNote = null;
  const save = () => DB.put("sets", s);
  const rows = () => s.key.map((k, i) => `<div class="q ${bad.includes(i) ? "miss" : ""}" data-r="${i}"><b>${i + 1}</b>${[...CH].map((c, j) => `<button class="o ${k === j ? "on" : ""}" aria-pressed="${k === j}" aria-label="ข้อ ${i + 1} ${c}" data-q="${i}" data-c="${j}">${c}</button>`).join("")}</div>`).join("");
  page("ตั้งค่าเฉลย", `<label>วิชา<input id="subject" value="${esc(s.subject)}" autocomplete="off"></label><div class="two"><label>ชั้น/ห้อง<input id="room" value="${esc(s.room)}" autocomplete="off"></label><label>การสอบ<select id="exam"><option value="">เลือกการสอบ</option>${EXAMS.map(x => `<option ${x === (s.exam && !EXAMS.includes(s.exam) ? OTHER : s.exam) ? "selected" : ""}>${x}</option>`).join("")}</select></label></div><label id="otherBox" ${!s.exam || EXAMS.slice(0, 3).includes(s.exam) ? "hidden" : ""}>ระบุการสอบ (ไม่ใส่ก็ได้)<input id="other" value="${esc(EXAMS.includes(s.exam) ? "" : s.exam)}" autocomplete="off"></label>
<div class="row"><span>จำนวนข้อ</span><div class="seg">${[30, 50].map(n => `<button data-n="${n}" class="${s.n === n ? "on" : ""}" aria-pressed="${s.n === n}">${n}</button>`).join("")}</div></div>
<div class="row"><label for="points">คะแนนต่อข้อ</label><label style="width:110px"><input id="points" aria-label="คะแนนต่อข้อ" inputmode="decimal" value="${s.points === null ? "" : num(s.points)}"></label></div>
<button class="sec" id="photo">ถ่ายกระดาษเฉลย</button>${note ? `<p><b>${esc(note)}</b></p>` : ""}<p class="mut">หรือกดเลือกคำตอบที่ถูกของแต่ละข้อ ข้อที่ไม่เลือกจะไม่ถูกตรวจ แตะซ้ำเพื่อยกเลิก</p><div id="key">${rows()}</div>
<p id="sum" role="status"></p><p class="err" id="err" role="alert"></p><button id="start">ตรวจทานแล้ว เริ่มสแกน</button><button class="red" id="del">ลบชุดนี้</button>`, "#/");
  const sum = () => { const u = used(s); $app.querySelector("#sum").innerHTML = !u ? "ยังไม่ได้เลือกเฉลย" : `<b>จะตรวจ ${u} ข้อ${s.points ? ` คะแนนเต็ม ${full(s)}` : ""}</b>${u < s.n ? `<br>ไม่ตรวจข้อ ${skipped(s)}` : ""}`; };
  sum();
  for (const f of ["subject", "room"]) $app.querySelector("#" + f).addEventListener("input", e => { s[f] = e.target.value.trim(); save(); });
  const exam = $app.querySelector("#exam"), other = $app.querySelector("#other"), setExam = () => { $app.querySelector("#otherBox").hidden = exam.value !== OTHER; s.exam = exam.value === OTHER ? other.value.trim() || OTHER : exam.value; save(); };
  exam.addEventListener("change", setExam); other.addEventListener("input", setExam);
  $app.querySelector("#points").addEventListener("input", e => { const v = parseFloat(e.target.value.replace(",", ".")); s.points = v > 0 && v <= 1000 ? v : null; save(); sum(); });
  on("[data-n]", async b => {
    const n = +b.dataset.n; if (n === s.n) return;
    if (n < s.n && s.key.slice(n).some(k => k >= 0) && await ask("<h2>เปลี่ยนเป็น 30 ข้อ?</h2><p>เฉลยข้อ 31–50 จะถูกลบ</p>", [["เปลี่ยน"], ["ยกเลิก", "sec"]]) !== 0) return;
    s.key = Array.from({ length: n }, (_, i) => i < s.key.length ? s.key[i] : -1); s.n = n; await save(); route();
  });
  $app.querySelector("#key").addEventListener("click", e => {
    const b = e.target.closest("[data-q]"); if (!b) return;
    const q = +b.dataset.q, c = +b.dataset.c; s.key[q] = s.key[q] === c ? -1 : c; save(); sum();
    b.parentNode.classList.remove("miss");
    b.parentNode.querySelectorAll(".o").forEach(o => { const y = o === b && s.key[q] >= 0; o.classList.toggle("on", y); o.setAttribute("aria-pressed", y); });
  });
  on("#photo", async () => { await save(); go("#/scan/" + id + "/key"); });
  on("#del", async () => { if (await ask(`<h2>ลบชุดนี้?</h2><p>${esc(title(s))}</p><p>ลบแล้วกู้คืนไม่ได้</p>`, [["ลบ", "red"], ["ยกเลิก", "sec"]]) === 0) { await DB.delSet(id); go("#/"); } });
  on("#start", async () => {
    const err = $app.querySelector("#err");
    err.textContent = !s.subject ? "กรอกวิชาก่อน" : !s.points ? "กรอกคะแนนต่อข้อเป็นตัวเลขมากกว่า 0" : !used(s) ? "เลือกเฉลยอย่างน้อย 1 ข้อ" : "";
    if (err.textContent) return;
    if (await ask(`<h2>เฉลยถูกต้องและเริ่มสแกน?</h2><p>${esc(title(s))} · ตรวจ ${used(s)} ข้อ · ข้อละ ${num(s.points)} คะแนน · เต็ม ${full(s)}</p>${used(s) < s.n ? `<p class="err">ไม่ตรวจข้อ ${skipped(s)} เพราะไม่ได้เลือกเฉลย</p>` : ""}<p>${s.key.map((k, i) => k < 0 ? "" : `${i + 1}${CH[k]}`).filter(Boolean).join(" ")}</p><p class="mut">ถ้าพบว่าเฉลยผิดภายหลัง แก้ได้ที่หน้ารายงาน</p>`, [["เริ่มสแกน"], ["กลับไปตรวจทาน", "sec"]]) !== 0) return;
    s.locked = true; await save();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    go("#/scan/" + id);
  });
}

/* ---------- 3. สแกน ---------- */
const UNSURE = "กางกระดาษให้เรียบ และหลบเงาที่ทับมุม";
const jpeg = (cv, q) => new Promise((ok, no) => cv.toBlob(b => b ? b.arrayBuffer().then(ok, no) : no(new Error("บันทึกภาพไม่ได้")), "image/jpeg", q));
function crop(cv, x, y, w, h) { const c = document.createElement("canvas"), S = OMR.S; c.width = w * S; c.height = h * S; c.getContext("2d").drawImage(cv, x * S, y * S, w * S, h * S, 0, 0, w * S, h * S); return c; }
function qCrop(cv, n, q) { const L = OMR.LAYOUT[n], [x, y] = OMR.bubble(n, q, 0); return crop(cv, Math.max(0, x - 11), y - L.vp * 0.75, 15 + 4 * L.hp, L.vp * 1.5); }

async function scan(id, live) {
  const s = await DB.get("sets", id), keyMode = location.hash.endsWith("/key");
  if (!live()) return;
  if (!s || (!s.locked && !keyMode)) return go("#/");
  let list = keyMode ? [] : await DB.sheets(id);
  if (!live()) return;
  const exit = keyMode ? "#/set/" + id : "#/report/" + id;
  $app.innerHTML = `<div class="scan"><video playsinline muted autoplay></video><canvas></canvas><div class="aim" aria-hidden="true"><i></i><i></i><i></i><i></i></div><div class="top"><div class="row" style="justify-content:flex-start"><button class="back" aria-label="กลับ" data-go="${exit}">‹</button><b id="count"></b></div><div id="pop" role="status"></div></div><div class="bot"><div class="hint" id="hint" role="status">กำลังเปิดกล้อง…</div><button class="shut" id="shut" aria-label="ถ่ายเอง"></button><label id="file" hidden style="background:#fff;color:#1c2611;border-radius:12px;padding:12px 16px;font-weight:700">ถ่ายหรือเลือกรูปแทน<input type="file" accept="image/*" capture="environment" hidden></label></div></div>`;
  const $ = q => $app.querySelector(q), video = $("video"), ov = $("canvas"), hint = t => { if (live() && $("#hint").textContent !== t) $("#hint").textContent = t; };
  const count = () => { $("#count").textContent = keyMode ? "ถ่ายกระดาษเฉลย" : `ตรวจแล้ว ${list.length} แผ่น`; };
  count();
  const small = document.createElement("canvas"), big = document.createElement("canvas"), sc = small.getContext("2d", { willReadFrequently: true }), bc = big.getContext("2d", { willReadFrequently: true });
  let stream = null, stop = false, busy = false, prev = null, steady = 0, gone = 9, last = null, manual = false, reads = [], lost = 0, peek = 0, unsure = false, wake = null;
  cleanup = () => { stop = true; if (stream) stream.getTracks().forEach(t => t.stop()); if (wake) wake.release().catch(() => {}); };

  function look(srcEl, w, h) { // ดูภาพย่อ
    const k = Math.max(1, Math.max(w, h) / 800); small.width = Math.round(w / k); small.height = Math.round(h / k);
    sc.drawImage(srcEl, 0, 0, small.width, small.height);
    return { d: OMR.detect(OMR.toGray(sc.getImageData(0, 0, small.width, small.height).data, small.width, small.height), small.width, small.height), k: w / small.width };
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

  async function accept(r, byHand) { // คืน true เมื่อจบการทำงานกับแผ่นนี้
    if (r.n !== s.n) { hint(`กระดาษนี้เป็นแบบ ${r.n} ข้อ แต่ชุดนี้ใช้ ${s.n} ข้อ`); return false; }
    const cv = document.createElement("canvas"); cv.width = OMR.W; cv.height = OMR.H; cv.getContext("2d").putImageData(new ImageData(r.rgba, OMR.W, OMR.H), 0, 0);
    if (keyMode) {
      s.key = r.ans.map(a => a !== null && a >= 0 ? a : -1); s.keySig = r.sig; s.keyAns = s.key.slice(); await DB.put("sets", s);
      const bad = r.ans.map((a, i) => a === null || a === OMR.OVER ? i : -1).filter(i => i >= 0);
      keyNote = { bad, text: `อ่านเฉลยได้ ${used(s)} ข้อ กรุณาตรวจทาน` + (bad.length ? ` ข้อ ${span(bad)} อ่านไม่ชัดหรือฝนเกิน 1 วง ให้กดเลือกเอง` : "") };
      go(exit); return true;
    }
    const nameCv = crop(cv, 10, 27, 128, 19), nameImg = await jpeg(nameCv, 0.8);
    if (s.keySig && OMR.isSame({ ans: r.ans, sig: r.sig }, { ans: s.keyAns || s.key, sig: s.keySig }) && await ask(`<h2>แผ่นนี้เหมือนกระดาษเฉลย</h2><img class="name" alt="กรอบชื่อแผ่นนี้" src="${src(nameImg)}">`, [["ไม่บันทึก เป็นกระดาษเฉลย"], ["บันทึก เป็นของนักเรียน", "sec"]]) !== 1) { hint("วางกระดาษคำตอบของนักเรียน"); return true; }
    // เทียบซ้ำโดยไม่นับข้อที่ยังรอครูยืนยัน
    const same = list.findIndex(o => { const a = [], b = []; r.ans.forEach((v, i) => { if (v !== null && o.ans[i] !== null) { a.push(v); b.push(o.ans[i]); } }); return a.length > r.n / 2 && OMR.isSame({ ans: a, sig: r.sig }, { ans: b, sig: o.sig }); });
    if (same >= 0) {
      if (!byHand && last && list[same].id === last.id) { hint("แผ่นนี้ตรวจแล้ว ถ้าเป็นคนละแผ่น ให้กดปุ่มถ่าย"); return true; }
      const o = list[same];
      if (await ask(`<h2>อาจสแกนซ้ำกับแผ่นที่ ${same + 1}</h2><p>แผ่นที่กำลังสแกน</p><img class="name" alt="กรอบชื่อแผ่นใหม่" src="${src(nameImg)}"><p>แผ่นที่ ${same + 1} ได้ ${num(right(s, o.ans) * s.points)} คะแนน</p><img class="name" alt="กรอบชื่อแผ่นเดิม" src="${src(o.name)}">`, [["ไม่บันทึก แผ่นซ้ำ"], ["บันทึก เป็นคนละแผ่น", "sec"]]) !== 1) { hint("ไม่ได้บันทึกแผ่นซ้ำ"); return true; }
    }
    const need = r.ans.map((a, i) => a === null && s.key[i] >= 0 ? i : -1).filter(i => i >= 0);
    for (let k = 0; k < need.length; k++) {
      const v = await confirmQ(nameImg, qCrop(cv, s.n, need[k]).toDataURL("image/jpeg", 0.9), need[k], r.why[need[k]], k + 1, need.length);
      if (v === null) { hint("ยกเลิกแผ่นนี้แล้ว ไม่ได้บันทึก"); return true; }
      r.ans[need[k]] = v;
    }
    if (!live()) return true;
    const rec = { id: uid(), setId: id, time: Date.now(), ans: r.ans, name: nameImg, img: await jpeg(cv, 0.72), sig: r.sig };
    try { await DB.put("sheets", rec); } catch (e) { await ask("<h2>บันทึกไม่ได้</h2><p>พื้นที่ในมือถืออาจเต็ม แผ่นนี้ยังไม่ถูกบันทึก</p>", [["รับทราบ"]]); return true; }
    list.push(rec); last = rec; if (!live()) return true;
    count();
    $("#pop").innerHTML = `<div class="pop"><img alt="กรอบชื่อนักเรียน" src="${src(nameImg)}"><div class="score">${num(right(s, rec.ans) * s.points)}<small>/${full(s)}</small></div></div>`;
    if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(60);
    hint("บันทึกแล้ว วางแผ่นถัดไป"); return true;
  }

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
        const { d, k } = look(video, w, h); outline(d);
        if (!d) {
          lost++; prev = null; steady = 0; if (lost > 2) { reads = []; }
          if (lost > 3) { gone = 9; hint(lost > 25 ? "วางจุดดำสี่มุมให้ตรงมุมกรอบ" : last ? "วางแผ่นถัดไป" : keyMode ? "วางกระดาษเฉลยให้พอดีกรอบ" : "วางกระดาษคำตอบให้พอดีกรอบ"); }
          if (manual) hint("หาจุดดำไม่ครบสี่มุม ขยับให้เห็นทั้งแผ่น");
        } else {
          lost = 0;
          const mv = prev ? Math.max(...d.pts.map((p, i) => Math.hypot(p.x - prev.pts[i].x, p.y - prev.pts[i].y))) : 99;
          prev = d; steady = mv < small.width * 0.012 ? steady + 1 : 0;
          if (manual) { const r = shot(video, w, h, d, k); if (r) { gone = 0; reads = []; await accept(r, true); prev = null; } else hint(unsure ? UNSURE : "ภาพไม่ชัด ลองอีกครั้ง"); }
          else if (gone) {
            const mm = Math.hypot(d.pts[1].x - d.pts[0].x, d.pts[1].y - d.pts[0].y) * k / 138;
            if (mm < 3) hint("เข้าใกล้อีกนิด");
            else if (steady < 2) hint("ถือนิ่ง ๆ");
            else {
              const r = shot(video, w, h, d, k);
              if (unsure) hint(UNSURE);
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
function wirePick(root, set) { on("[data-v]", b => { root.querySelectorAll("[data-v]").forEach(o => { const y = o === b; o.classList.toggle("on", y); o.style.background = y ? "#29331f" : ""; o.style.color = y ? "#fff" : ""; o.setAttribute("aria-pressed", y); }); set(+b.dataset.v); }, root); }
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
let order = "scan";
async function report(id, live) {
  const s = await DB.get("sets", id), list = s ? await DB.sheets(id) : [];
  if (!live()) return; if (!s) return go("#/"); if (!s.locked) return go("#/set/" + id);
  const v = list.map((o, i) => ({ o, i, p: right(s, o.ans) * s.points }));
  if (order === "score") v.sort((a, b) => b.p - a.p || a.i - b.i);
  const avg = v.length ? v.reduce((t, x) => t + x.p, 0) / v.length : 0;
  page(title(s), tabs(id, 0) + (used(s) < s.n ? `<p>ตรวจ ${used(s)} ข้อ · ไม่ตรวจข้อ ${skipped(s)}</p>` : "") + `<button data-go="#/scan/${id}">${list.length ? "สแกนต่อ" : "เริ่มสแกน"}</button><button class="sec" data-go="#/key/${id}">แก้เฉลย</button>` + (list.length ? `<p>ตรวจแล้ว ${list.length} แผ่น · เฉลี่ย ${num(avg)} · สูงสุด ${num(Math.max(...v.map(x => x.p)))} · ต่ำสุด ${num(Math.min(...v.map(x => x.p)))}</p><button class="sec" id="xl">ดาวน์โหลด Excel</button><div class="row"><span>เรียงตาม</span><div class="seg"><button data-o="scan" class="${order === "scan" ? "on" : ""}">ลำดับสแกน</button><button data-o="score" class="${order === "score" ? "on" : ""}">คะแนน</button></div></div>` + v.map(x => `<button class="sheet" data-go="#/sheet/${x.o.id}"><img class="name" alt="กรอบชื่อแผ่นที่ ${x.i + 1}" src="${src(x.o.name)}"><span class="row"><span class="mut">แผ่นที่ ${x.i + 1}${unread(s, x.o).length ? ` <b class="err">ต้องดูข้อ ${span(unread(s, x.o))}</b>` : ""}</span><span class="score">${num(x.p)}<small>/${full(s)}</small></span></span></button>`).join("") : '<p class="mut">ยังไม่มีแผ่นที่ตรวจ</p>') + '<button class="red" id="del">ลบชุดนี้</button>', "#/");
  on("[data-o]", b => { order = b.dataset.o; route(); });
  on("#xl", b => excel(s, list, b));
  on("#del", async () => { if (await ask(`<h2>ลบชุดนี้และผลทั้งหมด?</h2><p>${esc(title(s))} · ${list.length} แผ่น</p><p><b>ลบแล้วกู้คืนไม่ได้</b></p>`, [["ลบทั้งหมด", "red"], ["ยกเลิก", "sec"]]) === 0) { await DB.delSet(id); go("#/"); } });
}

// แก้เฉลยหลังเริ่มสแกน: คะแนนทุกหน้าคำนวณจากเฉลยปัจจุบัน จึงปรับตามทันทีที่บันทึก
async function editKey(id, live) {
  const s = await DB.get("sets", id), list = s ? await DB.sheets(id) : [];
  if (!live()) return; if (!s) return go("#/"); if (!s.locked) return go("#/set/" + id);
  const key = s.key.slice(), back = "#/report/" + id;
  page("แก้เฉลย", `<p>${esc(title(s))} · ตรวจแล้ว ${list.length} แผ่น</p><p class="mut">วงสีเข้มคือเฉลยใหม่ วงขอบเขียวคือเฉลยเดิม แตะซ้ำเพื่อไม่ตรวจข้อนั้น</p><div id="key">${key.map((k, i) => `<div class="q"><b>${i + 1}</b>${[...CH].map((c, j) => `<button class="o ${k === j ? "on key" : ""}" aria-pressed="${k === j}" aria-label="ข้อ ${i + 1} ${c}" data-q="${i}" data-c="${j}">${c}</button>`).join("")}<small>${k < 0 ? "ไม่ตรวจ" : ""}</small></div>`).join("")}</div><button id="save" disabled>บันทึกเฉลย</button><button class="sec" data-go="${back}">ยกเลิก</button>`, back);
  const diff = () => key.map((k, i) => k !== s.key[i] ? i : -1).filter(i => i >= 0);
  on("[data-q]", b => {
    const q = +b.dataset.q, c = +b.dataset.c; key[q] = key[q] === c ? -1 : c;
    b.parentNode.querySelectorAll(".o").forEach(o => { const y = o === b && key[q] >= 0; o.classList.toggle("on", y); o.setAttribute("aria-pressed", y); });
    b.parentNode.querySelector("small").textContent = key[q] < 0 ? "ไม่ตรวจ" : key[q] !== s.key[q] ? "แก้" : "";
    $app.querySelector("#save").disabled = !diff().length || !used({ key });
  });
  on("#save", async () => {
    const d = diff(), next = { ...s, key }, up = list.filter(o => right(next, o.ans) > right(s, o.ans)).length, down = list.filter(o => right(next, o.ans) < right(s, o.ans)).length, look = list.filter(o => unread(next, o).length).length;
    if (await ask(`<h2>บันทึกเฉลยใหม่?</h2><p>${d.map(i => `ข้อ ${i + 1}: ${keyCh(s.key[i])} → <b>${keyCh(key[i])}</b>`).join("<br>")}</p>${used(s) !== used(next) ? `<p>คะแนนเต็ม ${full(s)} → <b>${full(next)}</b></p>` : ""}${look ? `<p class="err">มี ${look} แผ่นที่ข้อซึ่งเพิ่งเพิ่มเฉลยอ่านไม่ชัด ให้เปิดแผ่นนั้นแล้วเลือกคำตอบเอง</p>` : ""}<p>คะแนนเพิ่มขึ้น ${up} แผ่น ลดลง ${down} แผ่น เท่าเดิม ${list.length - up - down} แผ่น</p><p class="mut">ถ้าเคยดาวน์โหลด Excel ไว้ ให้ดาวน์โหลดใหม่</p>`, [["บันทึกและปรับคะแนน"], ["กลับไปแก้", "sec"]]) !== 0) return;
    await DB.put("sets", next); go(back);
  });
}

async function sheetView(id, live) {
  const o = await DB.get("sheets", id), s = o && await DB.get("sets", o.setId), list = s ? await DB.sheets(s.id) : [];
  if (!live()) return; if (!s) return go("#/");
  const at = list.findIndex(x => x.id === id) + 1;
  page(`แผ่นที่ ${at}`, `<img class="name" alt="กรอบชื่อนักเรียน" src="${src(o.name)}"><div class="score">${num(right(s, o.ans) * s.points)}<small>/${full(s)} · ถูก ${right(s, o.ans)} ข้อ</small></div><p class="mut">วงสีเข้มคือคำตอบที่อ่านได้ วงขอบเขียวคือเฉลย แตะข้อที่อ่านผิดเพื่อแก้</p><div>${o.ans.map((a, i) => `<div class="q"><b>${i + 1}</b>${[...CH].map((c, j) => `<button class="o ${a === j ? "on" : ""} ${s.key[i] === j ? "key" : ""}" ${s.key[i] < 0 ? "disabled" : `data-q="${i}"`} aria-label="แก้ข้อ ${i + 1}">${c}</button>`).join("")}<small>${s.key[i] < 0 ? "ไม่ตรวจ" : a === null ? "ไม่ชัด" : a === -1 ? "ไม่ตอบ" : a === -2 ? "เกิน" : a === s.key[i] ? "ถูก" : "ผิด"}</small></div>`).join("")}</div><h2>ภาพเต็มแผ่น</h2><img class="full" alt="ภาพกระดาษคำตอบ" src="${src(o.img)}"><button class="red" id="del">ลบแผ่นนี้</button>`, "#/report/" + s.id);
  const im = $app.querySelector(".full");
  on("[data-q]", b => {
    const q = +b.dataset.q; let v = o.ans[q];
    const c = document.createElement("canvas"); c.width = OMR.W; c.height = OMR.H; if (im.naturalWidth) c.getContext("2d").drawImage(im, 0, 0, OMR.W, OMR.H);
    $layer.innerHTML = `<div class="dlg" role="dialog" aria-modal="true"><h2>แก้ข้อ ${q + 1}</h2><img class="crop" alt="ภาพคำตอบข้อ ${q + 1}" src="${qCrop(c, s.n, q).toDataURL("image/jpeg", 0.9)}"><p>ตอนนี้อ่านเป็น ${v === null ? "ไม่ชัด" : v === -1 ? "ไม่ตอบ" : v === -2 ? "ตอบเกิน" : CH[v]}</p>${pickHtml(null)}<button id="ok" disabled>บันทึก</button><button class="sec" id="no">ยกเลิก</button></div>`;
    closeAsk = () => { $layer.innerHTML = ""; closeAsk = null; };
    wirePick($layer, x => { v = x; $layer.querySelector("#ok").disabled = false; });
    on("#no", () => closeAsk(), $layer);
    on("#ok", async () => { o.ans[q] = v; await DB.put("sheets", o); closeAsk(); const y = scrollY; await route(); scrollTo(0, y); }, $layer);
  });
  on("#del", async () => { if (await ask(`<h2>ลบแผ่นที่ ${at}?</h2><img class="name" alt="กรอบชื่อนักเรียน" src="${src(o.name)}"><p>ลบแล้วกู้คืนไม่ได้ แต่สแกนใหม่ได้</p>`, [["ลบ", "red"], ["ยกเลิก", "sec"]]) === 0) { await DB.del("sheets", id); go("#/report/" + s.id); } });
}

/* ---------- 6. วิเคราะห์รายข้อ ---------- */
function analyse(s, list, pct) {
  const r = list.map((o, i) => ({ o, i, p: right(s, o.ans) })).sort((a, b) => b.p - a.p || a.i - b.i), N = r.length;
  const g = N < 2 ? 0 : Math.max(1, Math.min(Math.floor(N / 2), Math.round(N * pct / 100))), hi = r.slice(0, g), lo = r.slice(N - g);
  const ok = (a, q) => a.filter(x => x.o.ans[q] === s.key[q]).length;
  return { g, rows: s.key.map((k, q) => { const c = [0, 1, 2, 3, 4, -1, -2].map(v => list.filter(o => o.ans[q] === v).length); return { q, k, c, p: N ? ok(r, q) / N : 0, r: g ? (ok(hi, q) - ok(lo, q)) / g : null }; }).filter(x => x.k >= 0) };
}
async function items(id, live) {
  const s = await DB.get("sets", id), list = s ? await DB.sheets(id) : [];
  if (!live()) return; if (!s) return go("#/");
  const pct = s.pct || 27, a = analyse(s, list, pct);
  page(title(s), tabs(id, 1) + (list.length ? `<div class="row"><span>กลุ่มสูง-ต่ำ</span><div class="seg">${[27, 33, 50].map(v => `<button data-p="${v}" class="${v === pct ? "on" : ""}">${v}%</button>`).join("")}</div></div><p class="mut">${a.g ? `กลุ่มสูง ${a.g} คน กลุ่มต่ำ ${a.g} คน จากทั้งหมด ${list.length} แผ่น` : "ต้องมีอย่างน้อย 2 แผ่นจึงคำนวณค่า r ได้"}</p><div class="wrap"><table><thead><tr><th>ข้อ</th>${[...CH].map(c => `<th>${c}</th>`).join("")}<th>ถูก</th><th>p</th><th>r</th></tr></thead><tbody>${a.rows.map(x => `<tr><td>${x.q + 1}</td>${x.c.slice(0, 5).map((v, j) => `<td class="${j === x.k ? "ok" : ""}">${v}</td>`).join("")}<td>${Math.round(x.p * 100)}%</td><td>${x.p.toFixed(2)}</td><td>${x.r === null ? "–" : x.r.toFixed(2)}</td></tr>`).join("")}</tbody></table></div><p class="mut">ช่องสีเขียวคือคำตอบที่ถูก ตัวเลขใต้ ก–จ คือจำนวนนักเรียนที่เลือก</p>` : '<p class="mut">ยังไม่มีแผ่นที่ตรวจ</p>'), "#/");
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
route();
