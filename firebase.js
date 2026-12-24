/* เชื่อมต่อ Firebase ของโรงเรียน ค่าในนี้เปิดเผยได้ การป้องกันข้อมูลอยู่ที่กฎของฐานข้อมูล */
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, updateDoc, collection, query, where, orderBy, limit, startAfter, getDocs, writeBatch, serverTimestamp, Timestamp, Bytes } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore-lite.js";

const app = initializeApp({
  apiKey: "AIzaSyCHwWYsphsTTVnHlJYCYJXywOiCmdWYzqo",
  authDomain: "dw-exam-a0249.firebaseapp.com",
  projectId: "dw-exam-a0249",
  appId: "1:197765734993:web:2876a4d9580d6d968e4e70"
});
const auth = getAuth(app), db = getFirestore(app);
auth.languageCode = "th";
const items = uid => collection(db, "teachers", uid, "items");

export const onUser = fn => onAuthStateChanged(auth, u => fn(u && { uid: u.uid, email: u.email, name: u.displayName || "" }));
export const signIn = () => { const p = new GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" }); return signInWithPopup(auth, p); };
export const leave = () => signOut(auth);
export const teacher = async uid => { const d = await getDoc(doc(db, "teachers", uid)); return d.exists() ? { name: d.data().name } : null; };
export const register = (uid, name, code) => setDoc(doc(db, "teachers", uid), { name, code, at: serverTimestamp() });
export const rename = (uid, name) => updateDoc(doc(db, "teachers", uid), { name });
// list: [{ st, id, del, j, n }]
export async function push(uid, list) {
  const b = writeBatch(db);
  for (const r of list) {
    const v = { st: r.st, del: !!r.del, ts: serverTimestamp() };
    if (!r.del) { v.j = r.j; if (r.n) v.n = Bytes.fromUint8Array(new Uint8Array(r.n)); }
    b.set(doc(items(uid), r.st + "_" + r.id), v);
  }
  await b.commit();
}
// เรียก each ทีละหน้า คืนเวลาล่าสุดเป็นมิลลิวินาที
export async function pull(uid, since, each) {
  let last = null, max = since;
  for (;;) {
    const c = [where("ts", ">", Timestamp.fromMillis(since)), orderBy("ts"), limit(100)]; if (last) c.push(startAfter(last));
    const s = await getDocs(query(items(uid), ...c));
    if (s.empty) return max;
    await each(s.docs.map(d => { const v = d.data(); max = Math.max(max, v.ts.toMillis()); return { st: v.st, id: d.id.slice(v.st.length + 1), del: v.del, j: v.j, n: v.n ? v.n.toUint8Array().slice().buffer : null }; }));
    if (s.size < 100) return max;
    last = s.docs[s.size - 1];
  }
}
