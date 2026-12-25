"use strict";

const { db } = require("./firebase");
const sync = require("./sync");
const {
    doc, collection, getDocFromServer, getDocsFromServer,
    query, orderBy, limit, runTransaction, writeBatch, serverTimestamp
} = require("firebase/firestore");

function assertId(id) {
    if (typeof id !== "string" || !/^nexus-[a-f0-9-]{36}$/i.test(id)) {
        throw new Error("Invalid conversation ID.");
    }
}

function prefs(account) {
    sync.assertSession(account);
    return doc(db, "users", account.uid, "settings", "chatHistory");
}
function chats(account) {
    sync.assertSession(account);
    return collection(db, "users", account.uid, "chats");
}
function chat(account, id) {
    assertId(id);
    return doc(chats(account), id);
}
function turns(account, id) {
    return collection(chat(account, id), "turns");
}
function enabled(snapshot) {
    const data = snapshot.data();
    return data?.version === 1 && data.enabled === true;
}
async function getEnabled(account) {
    const snapshot = await getDocFromServer(prefs(account));
    sync.assertSession(account);
    return enabled(snapshot);
}
async function setEnabled(account, value) {
    const ref = prefs(account);
    await runTransaction(db, async tx => {
        sync.assertSession(account);
        await tx.get(ref);
        sync.assertSession(account);
        tx.set(ref, { version: 1, enabled: value === true, updatedAt: serverTimestamp() });
    });
    sync.assertSession(account);
    return value === true;
}
async function list(account) {
    const snapshot = await getDocsFromServer(chats(account));
    sync.assertSession(account);
    return snapshot.docs.map(item => {
        const d = item.data();
        return {
            id: item.id,
            title: d.deleted ? "Deletion needs retry" : (typeof d.title === "string" ? d.title.slice(0, 80) : "Conversation"),
            updatedAt: d.updatedAt?.toMillis?.() || 0,
            deleted: d.deleted === true,
            cleanupPending: d.cleanupPending === true
        };
    }).filter(item => /^nexus-[a-f0-9-]{36}$/i.test(item.id) && (!item.deleted || item.cleanupPending))
      .sort((a, b) => b.updatedAt - a.updatedAt);
}
function decodeTurns(snapshot) {
    const result = [];
    const docs = snapshot.docs.map(item => item.data())
        .sort((a, b) => a.sequence - b.sequence);
    for (const d of docs) {
        if (!Number.isSafeInteger(d.sequence) ||
            typeof d.user !== "string" || typeof d.assistant !== "string") {
            throw new Error("Saved conversation has invalid data.");
        }
        result.push({ role: "user", content: d.user });
        result.push({ role: "assistant", content: d.assistant });
    }
    return result;
}
function nextSequence(snapshot) {
    if (!snapshot.exists()) return 1;
    const d = snapshot.data();
    if (d.deleted === true) throw new Error("This conversation was deleted.");
    if (!Number.isSafeInteger(d.nextSequence) || d.nextSequence < 1) {
        throw new Error("Saved conversation has invalid metadata.");
    }
    return d.nextSequence;
}
async function load(account, id, recent = false) {
    const ref = chat(account, id);
    const meta = await getDocFromServer(ref);
    sync.assertSession(account);
    const next = nextSequence(meta);
    if (!meta.exists()) return { exists: false, next, messages: [] };
    const source = recent
        ? query(turns(account, id), orderBy("sequence", "desc"), limit(6))
        : query(turns(account, id), orderBy("sequence", "asc"));
    const snapshot = await getDocsFromServer(source);
    sync.assertSession(account);
    const latest = await getDocFromServer(ref);
    sync.assertSession(account);
    if (nextSequence(latest) !== next || !latest.exists()) {
        throw new Error("Conversation changed on another device. Reopen it.");
    }
    return { exists: true, next, messages: decodeTurns(snapshot) };
}
function firstTitle(user) {
    return Array.from(user.trim().replace(/\s+/g, " ")).slice(0, 65).join("") || "New chat";
}
async function append(account, id, expected, user, assistant) {
    if (typeof user !== "string" || typeof assistant !== "string" || !user.trim() || !assistant.trim()) {
        throw new Error("Invalid text turn.");
    }
    if (Buffer.byteLength(JSON.stringify([user, assistant]), "utf8") > 750 * 1024) {
        throw new Error("This response is too large to save in one cloud turn.");
    }
    const ref = chat(account, id);
    const pref = prefs(account);
    const turn = doc(turns(account, id), String(expected).padStart(12, "0"));
    await runTransaction(db, async tx => {
        sync.assertSession(account);
        const [permission, current] = await Promise.all([tx.get(pref), tx.get(ref)]);
        sync.assertSession(account);
        if (!enabled(permission)) throw new Error("Cloud chat saving is disabled.");
        if (nextSequence(current) !== expected) {
            throw new Error("Conversation changed on another device. Reopen it.");
        }
        if (current.exists()) {
            tx.update(ref, { nextSequence: expected + 1, updatedAt: serverTimestamp() });
        } else {
            tx.set(ref, {
                version: 1, title: firstTitle(user),
                nextSequence: expected + 1, deleted: false, updatedAt: serverTimestamp()
            });
        }
        tx.set(turn, { sequence: expected, user, assistant, createdAt: serverTimestamp() });
    });
    sync.assertSession(account);
}
async function rename(account, id, title) {
    if (typeof title !== "string" || !title.trim() || title.trim().length > 80) {
        throw new Error("Choose a title of 1 to 80 characters.");
    }
    const ref = chat(account, id);
    await runTransaction(db, async tx => {
        sync.assertSession(account);
        const snapshot = await tx.get(ref);
        sync.assertSession(account);
        if (!snapshot.exists()) throw new Error("Conversation not found.");
        nextSequence(snapshot);
        tx.update(ref, { title: title.trim(), updatedAt: serverTimestamp() });
    });
    sync.assertSession(account);
}
async function remove(account, id) {
    const ref = chat(account, id);
    // Retain a content-free marker so a stale device cannot recreate this ID.
    await runTransaction(db, async tx => {
        sync.assertSession(account);
        const snapshot = await tx.get(ref);
        sync.assertSession(account);
        if (!snapshot.exists()) throw new Error("Conversation not found.");
        tx.set(ref, { version: 1, deleted: true, cleanupPending: true, updatedAt: serverTimestamp() });
    });
    for (;;) {
        sync.assertSession(account);
        const page = await getDocsFromServer(query(turns(account, id), limit(200)));
        sync.assertSession(account);
        if (!page.docs.length) break;
        const batch = writeBatch(db);
        for (const item of page.docs) batch.delete(item.ref);
        await batch.commit();
    }
    sync.assertSession(account);
    await runTransaction(db, async tx => {
        sync.assertSession(account);
        const snapshot = await tx.get(ref);
        sync.assertSession(account);
        if (snapshot.data()?.deleted !== true) throw new Error("Deletion marker changed.");
        tx.update(ref, { cleanupPending: false, updatedAt: serverTimestamp() });
    });
    sync.assertSession(account);
}

module.exports = { assertId, getEnabled, setEnabled, list, load, append, rename, remove };
