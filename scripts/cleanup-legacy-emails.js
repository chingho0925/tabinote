// 一次性清理：把舊房間主文件裡的 Gmail 搬到 rooms/{id}/memberEmails/{uid}，再清空主文件欄位。
// 用法：  GOOGLE_APPLICATION_CREDENTIALS=serviceAccount.json node cleanup-legacy-emails.js          （預覽，不寫入）
//         GOOGLE_APPLICATION_CREDENTIALS=serviceAccount.json node cleanup-legacy-emails.js --apply  （實際寫入）
// 需先 npm i firebase-admin。
const admin = require("firebase-admin");
admin.initializeApp();
const db = admin.firestore();
const APPLY = process.argv.includes("--apply");

(async () => {
  const snap = await db.collection("rooms").get();
  let rooms = 0, emailsMoved = 0;
  for (const d of snap.docs) {
    const r = d.data();
    const emails = {};
    const patch = {};
    for (const [uid, m] of Object.entries(r.members || {})) {
      if (m && m.email) { emails[uid] = m.email; patch[`members.${uid}.email`] = ""; }
    }
    if (r.ownerEmail) {
      if (r.ownerUid && !emails[r.ownerUid]) emails[r.ownerUid] = r.ownerEmail;
      patch.ownerEmail = "";
    }
    for (const [uid, info] of Object.entries(r.bannedInfo || {})) {
      if (info && info.email) { emails[uid] = emails[uid] || info.email; patch[`bannedInfo.${uid}.email`] = ""; }
    }
    if (!Object.keys(patch).length) continue;
    rooms++; emailsMoved += Object.keys(emails).length;
    console.log(`${APPLY ? "[寫入]" : "[預覽]"} ${d.id}：${Object.keys(emails).length} 個信箱、${Object.keys(patch).length} 個欄位`);
    if (!APPLY) continue;

    const batch = db.batch();
    for (const [uid, email] of Object.entries(emails)) {
      const ref = d.ref.collection("memberEmails").doc(uid);
      if (!(await ref.get()).exists) batch.set(ref, { email, updatedAt: new Date().toISOString() });
    }
    batch.update(d.ref, patch);
    await batch.commit();
  }
  console.log(`完成：${rooms} 個房間、${emailsMoved} 個信箱${APPLY ? "已處理" : "待處理（加上 --apply 才會寫入）"}`);
})().catch(e => { console.error(e); process.exit(1); });
