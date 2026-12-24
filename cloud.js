"use strict";
/* บัญชีครูและการซิงก์: เก็บในมือถือก่อนเสมอ แล้วส่งขึ้นบัญชีเมื่อมีเน็ต */
const Cloud = (() => {
  let api = null, user = null, state = "load", problem = "", timer = null, running = null, again = false, lastPull = 0, retry = 5000, sure = false; // sure = Google ยืนยันบัญชีในรอบนี้แล้ว
  const status = { text: "", bad: false };
  const flag = u => "dsw-ok-" + u.uid, store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { } } };
  const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Object.assign(new Error("หมดเวลา"), { code: "timeout" })), ms))]);
  const denied = e => /permission-denied|unauthenticated/.test(e && e.code || "");

  function say(text, bad) { status.text = text; status.bad = !!bad; const e = document.getElementById("sync"); if (e) { e.textContent = text; e.className = bad ? "err" : "mut"; } }

  // บัญชีล่าสุดของเครื่องนี้ที่ยังไม่ได้ออกจากระบบ ใช้เปิดข้อมูลในเครื่องตอนไม่มีเน็ต
  const LAST = "dsw-last", recent = () => { try { const u = JSON.parse(store.get(LAST)); return u && u.uid && store.get(flag(u)) !== null ? u : null; } catch { return null; } };
  const local = () => { const u = recent(); if (!u || sure || state === "in") return false; enter(u); return true; };
  let loading = null;
  const load = () => api ? Promise.resolve() : loading || (loading = (async () => {
    api = window.CLOUD_API || await within(import("./firebase.js?v=59"), 20000);
    api.onUser(u => { sure = true; store.set(LAST, u && JSON.stringify({ uid: u.uid, email: u.email, name: u.name })); if (user && u && user.uid === u.uid && state === "in") sync(); else enter(u); });
  })().finally(() => { loading = null; }));
  async function start() {
    state = "load"; problem = ""; route();
    setTimeout(local, navigator.onLine === false ? 1000 : 5000);
    try { await load(); } catch (e) { console.error(e); if (state === "in" || local()) return; state = "fail"; problem = "เชื่อมต่อระบบบัญชีไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่"; return route(); }
  }
  async function enter(u) {
    if (user && u && user.uid === u.uid && state === "in") return;
    user = u; clearTimeout(timer); lastPull = 0; retry = 5000; say("");
    if (!u) { state = "out"; DB.use(null); return route(); }
    DB.use(u.uid);
    const known = store.get(flag(u));
    if (known !== null) { u.teacher = known; return begin(); }
    state = "load"; route();
    try {
      const t = await within(api.teacher(u.uid), 20000); if (user !== u) return;
      if (t) { u.teacher = t.name; store.set(flag(u), t.name); return begin(); }
      state = "new"; route();
    } catch (e) { if (user !== u) return; console.error(e); state = "fail"; problem = "อ่านข้อมูลบัญชีไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่"; route(); }
  }
  function begin() { state = "in"; route(); sync(); }
  async function register(name, code) {
    const u = user;
    await within(api.register(u.uid, name, code), 20000);
    if (user !== u) return;
    u.teacher = name; store.set(flag(u), name); begin();
  }

  const soon = ms => { clearTimeout(timer); timer = setTimeout(sync, ms); };
  function changed() { if (state !== "in") return; say("รอส่งขึ้นบัญชี…"); soon(2000); }
  function sync() {
    if (state !== "in") return Promise.resolve();
    if (running) { again = true; return running; }
    clearTimeout(timer);
    return running = work().finally(() => { running = null; if (again) { again = false; soon(500); } });
  }
  async function work() {
    const u = user, mine = () => user === u && state === "in";
    try {
      if (navigator.onLine !== false && !api) await load();
      if (navigator.onLine === false || !sure) throw Object.assign(new Error("offline"), { code: "unavailable" });
      say("กำลังซิงก์…");
      for (;;) {
        const out = await DB.outbox(10); if (!mine()) return; if (!out.length) break;
        await within(api.push(u.uid, out.map(x => x.rec)), 60000); if (!mine()) return;
        await DB.sent(out);
      }
      if (Date.now() - lastPull > 300000) {
        const since = await DB.since(); let n = 0;
        // เผื่อเวลา 1 นาที กันรายการที่บันทึกพร้อมกันจากอีกเครื่องตกหล่น
        const max = await within(api.pull(u.uid, Math.max(0, since - 60000), async list => { if (mine()) n += await DB.merge(list); }), 180000); if (!mine()) return;
        await DB.since(max); lastPull = Date.now();
        if (await tidy()) { n++; again = true; } if (!mine()) return;
        if (n && /^(#\/?|#\/report\/.*|#\/sets|#\/go|)$/.test(location.hash) && !document.querySelector(".dlg")) { await route(); if (!mine()) return; }
      }
      retry = 5000; say((await DB.outbox(1)).length ? "รอส่งขึ้นบัญชี…" : "บันทึกขึ้นบัญชีแล้ว");
    } catch (e) {
      if (!mine()) return;
      const n = await DB.pending();
      if (denied(e)) { console.error(e); store.set(flag(u), null); return say("บัญชีนี้ไม่มีสิทธิ์บันทึก ข้อมูลยังอยู่ในเครื่องนี้ ให้ติดต่อผู้ดูแลบัญชีโรงเรียน", true); }
      if (e.code !== "unavailable") console.warn(e);
      say(n ? `ยังไม่ได้ส่งขึ้นบัญชี ${n} รายการ จะส่งเองเมื่อต่อเน็ตได้` : "ยังไม่ได้ซิงก์ จะลองใหม่เมื่อต่อเน็ตได้", n > 0);
      soon(retry); retry = Math.min(retry * 2, 300000);
    }
  }
  addEventListener("online", () => { retry = 5000; sync(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });

  /* ---------- หน้าเข้าสู่ระบบ ---------- */
  const ETC = "อื่นๆ", PRE = ["นาย", "นาง", "นางสาว", ETC];
  const inApp = () => /\bLine\/|FBAN|FBAV|Instagram|MessengerLite/i.test(navigator.userAgent);
  function gate() { // คืน true เมื่อยังเข้าใช้ไม่ได้
    if (state === "in") return false;
    const T = "ระบบตรวจข้อสอบ โรงเรียนดงสว่างวิทยา";
    if (state === "load") page(T, '<p class="mut" role="status">กำลังเปิด…</p>');
    if (state === "fail") { page(T, `<p class="err">${problem}</p><button id="again">ลองใหม่</button>`); on("#again", () => user ? enter(user) : start()); }
    if (state === "out") {
      const line = /\bLine\//i.test(navigator.userAgent);
      page(T, '<div class="login"><img src="logo.png" alt=""><h2>เข้าสู่ระบบสำหรับครู</h2>' + (inApp() ? `<p>หน้านี้เปิดอยู่ในแอปอื่น Google จึงไม่ให้เข้าสู่ระบบ</p>${line ? `<a class="dl" href="${esc(location.origin + location.pathname)}?openExternalBrowser=1">เปิดในเบราว์เซอร์</a>` : "<p>ให้เปิดลิงก์นี้ใน Safari หรือ Chrome</p>"}` : '<button id="in">เข้าด้วย Google</button><p class="mut">ใช้ Gmail ของคุณ ครั้งแรกต้องมีรหัสโรงเรียน</p>') + '<p class="err" id="err" role="alert"></p></div>');
      on("#in", async b => {
        const err = document.getElementById("err"); b.disabled = true; err.textContent = "";
        try { await api.signIn(); } catch (e) {
          const c = e && e.code || ""; console.warn(c);
          err.textContent = /popup-closed|cancelled/.test(c) ? "" : /popup-blocked/.test(c) ? "เบราว์เซอร์ปิดกั้นหน้าต่าง Google ให้อนุญาตป๊อปอัปแล้วกดอีกครั้ง" : /network/.test(c) ? "ไม่มีอินเทอร์เน็ต" : /user-disabled/.test(c) ? "บัญชีนี้ถูกปิดการใช้งาน" : "เข้าสู่ระบบไม่ได้ ลองใหม่อีกครั้ง";
        }
        b.disabled = false;
      });
    }
    if (state === "new") {
      page("ลงทะเบียนครู", `<p class="mut">${esc(user.email || "")}</p><label>คำนำหน้า<select id="pre"><option value="">เลือกคำนำหน้า</option>${PRE.map(t => `<option>${t}</option>`).join("")}</select></label><label id="preBox" hidden>ระบุคำนำหน้า<input id="preText" maxlength="20" autocomplete="off"></label><label>ชื่อ-นามสกุลครู<input id="name" maxlength="60" autocomplete="name" value="${esc(user.name)}"></label><label>รหัสโรงเรียน<input id="code" maxlength="60" autocomplete="off" autocapitalize="off" spellcheck="false"></label><p class="mut">ระบบจะเก็บชุดข้อสอบ เฉลย คำตอบ และภาพกรอบชื่อนักเรียนไว้ในบัญชีของคุณบนอินเทอร์เน็ต ครูคนอื่นมองไม่เห็น แต่ผู้ดูแลบัญชีของโรงเรียนเปิดดูได้</p><p class="err" id="err" role="alert"></p><button id="join">ลงทะเบียน</button><button class="sec" id="other">ใช้บัญชี Google อื่น</button>`);
      const pre = document.getElementById("pre"), own = document.getElementById("preText");
      pre.onchange = () => { document.getElementById("preBox").hidden = pre.value !== ETC; if (pre.value === ETC) own.focus(); };
      on("#other", () => api.leave());
      on("#join", async b => {
        const name = document.getElementById("name").value.trim(), code = document.getElementById("code").value.trim(), err = document.getElementById("err");
        const lead = pre.value === ETC ? own.value.trim() : pre.value;
        err.textContent = !pre.value ? "เลือกคำนำหน้า" : !lead ? "ระบุคำนำหน้า" : !name ? "กรอกชื่อครู" : !code ? "กรอกรหัสโรงเรียน" : ""; if (err.textContent) return;
        b.disabled = true;
        try { await register(lead + name, code); } catch (e) { console.warn(e && e.code); b.disabled = false; err.textContent = denied(e) ? "รหัสโรงเรียนไม่ถูกต้อง" : "ลงทะเบียนไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่"; }
      });
    }
    return true;
  }
  const HELP = "dongsawangsch@gmail.com"; // อีเมลรับแจ้งปัญหา
  async function account(_, live) {
    const total = await DB.total(), k = (await DB.all("sets")).length; if (!live()) return;
    const mail = `mailto:${HELP}?subject=${encodeURIComponent("แจ้งปัญหาระบบตรวจข้อสอบ")}&body=${encodeURIComponent(`ปัญหาที่พบ:\r\n\r\nเกิดที่หน้าไหน หรือกดอะไรก่อนเกิดปัญหา:\r\n\r\n\r\nข้อมูลเครื่อง: ${navigator.userAgent}`)}`;
    page("บัญชีของฉัน", `<div id="who"></div><p>${esc(user.email || "")}</p><p id="sync" class="${status.bad ? "err" : "mut"}" role="status">${esc(status.text)}</p><button class="sec" id="now">ซิงก์ตอนนี้</button>${total ? `<div class="card stat"><span>ตรวจไปแล้ว<b>${nf(total)}</b>แผ่น</span><span>ประหยัดเวลาไปแล้ว<b>${total < 60 ? total : nf(Math.round(total / 60))}</b>${total < 60 ? "นาที" : "ชั่วโมง"}</span><small>ประมาณแผ่นละ 1 นาที นับเฉพาะแผ่นที่ยังเก็บอยู่</small></div>` : ""}<b>โควตาที่ใช้ไป</b>${quota(total, k)}<p class="mut">ภาพเต็มแผ่นเก็บเฉพาะในเครื่องที่สแกน นอกนั้นตามไปทุกเครื่องที่เข้าด้วยบัญชีนี้</p><a class="dl" id="report" href="${esc(mail)}">แจ้งปัญหาระบบ</a><p class="mut">ส่งอีเมลถึง ${HELP}</p><button class="red" id="bye">ออกจากระบบ</button><p class="by">ผู้พัฒนา นายอนันต์ธวัฒน์ แสงศิรินาวิน<br>v.26.1</p>`);
    on("#now", () => { lastPull = 0; sync(); });
    const who = document.getElementById("who");
    const view = () => { who.innerHTML = `<div class="row"><span><span class="mut">ชื่อ-นามสกุลครู</span><br><b class="hello">${esc(user.teacher)}</b></span><button class="sec me" id="edit">แก้ไข</button></div>`; on("#edit", edit, who); };
    const edit = () => {
      who.innerHTML = `<label>ชื่อ-นามสกุลครู<input id="name" maxlength="80" value="${esc(user.teacher)}"></label><p class="err" id="nameErr" role="alert"></p><div class="two"><button class="sec" id="cancel">ยกเลิก</button><button id="save">บันทึก</button></div>`;
      const box = who.querySelector("#name"), err = who.querySelector("#nameErr"); box.focus();
      on("#cancel", view, who);
      on("#save", async b => {
        const v = box.value.trim(); if (!v) { err.textContent = "กรอกชื่อก่อน"; return; }
        b.disabled = true; err.textContent = "";
        try { await within(api.rename(user.uid, v), 20000); user.teacher = v; store.set(flag(user), v); if (live()) view(); } catch (e) { console.warn(e); err.textContent = "บันทึกไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่"; b.disabled = false; }
      }, who);
    };
    view();
    on("#bye", async () => {
      const left = await DB.pending();
      if (await ask(`<h2>ออกจากระบบ?</h2>${left ? `<p class="err">ยังมี ${left} รายการที่ไม่ได้ส่งขึ้นบัญชี ต้องเข้าด้วยบัญชีนี้ในเครื่องนี้อีกครั้งจึงจะส่งต่อ</p>` : "<p>ข้อมูลอยู่ในบัญชีแล้ว เข้าใหม่ได้ทุกเมื่อ</p>"}`, [["ออกจากระบบ", "red"], ["ยกเลิก", "sec"]]) !== 0) return;
      if (!api) return ask("<h2>ออกจากระบบไม่ได้ตอนนี้</h2><p>ต่ออินเทอร์เน็ตแล้วลองใหม่</p>", [["รับทราบ"]]);
      location.hash = "#/"; await api.leave();
    });
  }
  return { start, gate, changed, sync, account, status, get user() { return user; }, get state() { return state; } };
})();
