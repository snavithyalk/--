import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, signInWithPopup, GoogleAuthProvider, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
  where,
  writeBatch
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const firebaseConfig = {
  projectId: "com-navithya",
  appId: "1:20630095675:web:09d3bba70a54543458591e",
  apiKey: "AIzaSyBwRCQXILbIMjfbb-zhRXSRJXQHeKrxVkI",
  authDomain: "com-navithya.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-navithyananasala-5d367260-3d75-4efe-a751-c141890e7d18",
  storageBucket: "com-navithya.firebasestorage.app",
  messagingSenderId: "20630095675"
};

const ADMIN_EMAIL = "snavithya@gmail.com";
let db = null;
let auth = null;
let unsubStudents = null;
let unsubPayments = null;

try {
  const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
  db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  auth = getAuth(app);
  getDocFromServer(doc(db, "test", "connection")).catch(() => {});
} catch (e) {}

const googleProvider = new GoogleAuthProvider();
googleProvider.addScope("https://www.googleapis.com/auth/chat.spaces.readonly");
googleProvider.addScope("https://www.googleapis.com/auth/chat.messages");

function isAdminUser(u) {
  return Boolean(u && u.emailVerified && u.email && u.email.toLowerCase() === ADMIN_EMAIL);
}
function readLS(k, fb) { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : fb; } catch { return fb; } }
function getPayTs(p) { const m = String((p && p.id) || "").match(/(\d{10,})/); return m ? parseInt(m[1], 10) : 0; }
function sortPays(list) { return [...list].sort((a, b) => getPayTs(b) - getPayTs(a)); }
function reconcileApprovals(stus, pays) {
  const ordered = sortPays(pays);
  return stus.map(s => {
    const ref = String(s.refNo || "").trim();
    const latest = ordered.filter(p => String(p.studentRef || "").trim() === ref).find(p => p.status === "approved" || p.status === "rejected");
    if (latest && latest.status === "approved" && s.subscriptionStatus !== "approved") {
      return { ...s, subscriptionStatus: "approved" };
    }
    return s;
  });
}
function reportFsError(err, operationType, path) {
  const info = {
    error: err instanceof Error ? err.message : String(err),
    operationType,
    path,
    authInfo: {
      userId: auth && auth.currentUser ? auth.currentUser.uid : null,
      email: auth && auth.currentUser ? auth.currentUser.email : null,
      emailVerified: auth && auth.currentUser ? auth.currentUser.emailVerified : null
    }
  };
  console.error("Firestore Error:", JSON.stringify(info));
}

window.fbGoogleSignIn = async () => {
  if (!auth) return null;
  const res = await signInWithPopup(auth, googleProvider);
  return res.user;
};

window.fbSave = async (colName, docId, data) => {
  const user = auth && auth.currentUser;
  if (!db || !user || !user.emailVerified) return false;
  const cleanId = String(docId).trim();
  const clean = JSON.parse(JSON.stringify(data));
  delete clean.createdAt;
  delete clean.updatedAt;

  try {
    const targetRef = doc(db, colName, cleanId);
    const snap = await getDoc(targetRef);
    if (colName === "students") {
      const ownerUid = snap.exists() && snap.data().ownerUid ? snap.data().ownerUid : user.uid;
      clean.ownerUid = ownerUid;
      clean.lastStoppedSubject = String(clean.lastStoppedSubject || "");
      const rankRef = doc(db, "studentRanks", cleanId);
      const batch = writeBatch(db);
      if (!snap.exists()) {
        batch.set(targetRef, {
          ...clean,
          subscriptionStatus: isAdminUser(user) ? (clean.subscriptionStatus || "none") : "none",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        batch.set(rankRef, {
          refNo: clean.refNo,
          fullName: clean.fullName,
          grade: clean.grade,
          freeScore: clean.freeScore || 0,
          paidScore: clean.paidScore || 0,
          finalMcqScore: clean.finalMcqScore || 0,
          ownerUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } else {
        const updateData = isAdminUser(user) && ownerUid !== user.uid
          ? {
              subscriptionStatus: clean.subscriptionStatus,
              fullName: clean.fullName,
              grade: clean.grade,
              unlockedGrades: clean.unlockedGrades || [],
              nextSubjectReadyAt: clean.nextSubjectReadyAt ?? null,
              updatedAt: serverTimestamp()
            }
          : {
              freeUsed: clean.freeUsed || 0,
              freeScore: clean.freeScore || 0,
              paidCount: clean.paidCount || 0,
              paidScore: clean.paidScore || 0,
              finalMcqScore: clean.finalMcqScore || 0,
              finalSubmitted: Boolean(clean.finalSubmitted),
              seenIds: Array.isArray(clean.seenIds) ? clean.seenIds.slice(-2000) : [],
              lockedSubject: clean.lockedSubject ?? null,
              lastStoppedSubject: clean.lastStoppedSubject,
              subjectStats: clean.subjectStats || {},
              grade: clean.grade,
              updatedAt: serverTimestamp()
            };
        batch.update(targetRef, updateData);
        batch.update(rankRef, {
          fullName: clean.fullName,
          grade: clean.grade,
          freeScore: clean.freeScore || 0,
          paidScore: clean.paidScore || 0,
          finalMcqScore: clean.finalMcqScore || 0,
          updatedAt: serverTimestamp()
        });
      }
      await batch.commit();
      return true;
    }

    if (colName === "payments") {
      if (!snap.exists()) {
        await setDoc(targetRef, {
          ...clean,
          status: "pending",
          ownerUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } else if (isAdminUser(user)) {
        await updateDoc(targetRef, { status: clean.status, updatedAt: serverTimestamp() });
      }
      return true;
    }
    return false;
  } catch (e) {
    reportFsError(e, "write", colName + "/" + cleanId);
    return false;
  }
};

window.fbDelete = async (colName, docId) => {
  const user = auth && auth.currentUser;
  if (!db || !user || !isAdminUser(user)) return;
  try {
    await deleteDoc(doc(db, colName, String(docId)));
    if (colName === "students") await deleteDoc(doc(db, "studentRanks", String(docId)));
  } catch (e) {
    reportFsError(e, "delete", colName + "/" + docId);
  }
};

window.fbSyncPull = async () => {
  const user = auth && auth.currentUser;
  const pill = document.getElementById("fb-status-pill");
  if (!db || !user || !user.emailVerified) {
    if (pill) pill.innerText = "Local Mode (Sign in with Google for Cloud Sync)";
    return;
  }
  try {
    const admin = isAdminUser(user);
    const stuQ = admin ? query(collection(db, "students"), limit(200)) : query(collection(db, "students"), where("ownerUid", "==", user.uid), limit(50));
    const payQ = admin ? query(collection(db, "payments"), limit(200)) : query(collection(db, "payments"), where("ownerUid", "==", user.uid), limit(50));
    let stus = readLS("navithya_v4_students", []);
    let pays = readLS("navithya_v4_payments", []);
    const [stuSnap, paySnap] = await Promise.all([getDocs(stuQ), getDocs(payQ)]);
    if (!paySnap.empty) {
      const plist = [];
      paySnap.forEach(d => plist.push(d.data()));
      pays = sortPays(plist);
      localStorage.setItem("navithya_v4_payments", JSON.stringify(pays));
    }
    if (!stuSnap.empty) {
      const list = [];
      stuSnap.forEach(d => list.push(d.data()));
      stus = list;
    }
    if (stus.length > 0 && pays.length > 0) {
      stus = reconcileApprovals(stus, pays);
      localStorage.setItem("navithya_v4_students", JSON.stringify(stus));
    }
    if (pill) pill.innerText = "Firebase Cloud Synced (com-navithya)";
    if (typeof window.refreshActiveView === "function") window.refreshActiveView();
  } catch (e) {
    reportFsError(e, "list", "students/payments");
    if (pill) pill.innerText = "Local Mode (Check Firestore Rules)";
  }
};

function startListeners(user) {
  if (unsubStudents) { unsubStudents(); unsubStudents = null; }
  if (unsubPayments) { unsubPayments(); unsubPayments = null; }
  if (!db || !user || !user.emailVerified) return;
  const admin = isAdminUser(user);
  const stuQ = admin ? query(collection(db, "students"), limit(200)) : query(collection(db, "students"), where("ownerUid", "==", user.uid), limit(50));
  const payQ = admin ? query(collection(db, "payments"), limit(200)) : query(collection(db, "payments"), where("ownerUid", "==", user.uid), limit(50));
  unsubStudents = onSnapshot(stuQ, snap => {
    if (snap.empty) return;
    const list = [];
    snap.forEach(d => list.push(d.data()));
    const pays = sortPays(readLS("navithya_v4_payments", []));
    localStorage.setItem("navithya_v4_students", JSON.stringify(reconcileApprovals(list, pays)));
    if (typeof window.refreshActiveView === "function") window.refreshActiveView();
  }, err => reportFsError(err, "list", "students"));
  unsubPayments = onSnapshot(payQ, snap => {
    if (snap.empty) return;
    const plist = [];
    snap.forEach(d => plist.push(d.data()));
    const pays = sortPays(plist);
    const stus = reconcileApprovals(readLS("navithya_v4_students", []), pays);
    localStorage.setItem("navithya_v4_payments", JSON.stringify(pays));
    localStorage.setItem("navithya_v4_students", JSON.stringify(stus));
    if (typeof window.refreshActiveView === "function") window.refreshActiveView();
  }, err => reportFsError(err, "list", "payments"));
}

if (auth) {
  onAuthStateChanged(auth, user => {
    startListeners(user);
    window.fbSyncPull();
  });
}
