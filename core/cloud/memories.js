"use strict";

const { db } = require("./firebase");
const sync = require("./sync");

const {
    collection,
    doc,
    getDocsFromServer,
    setDoc,
    deleteDoc,
    serverTimestamp
} = require("firebase/firestore");

const { validate } = require("../memory/utils/validation");

function memoryCollection(uid) {
    return collection(db, "users", uid, "memories");
}

async function saveMemory(candidate, account = sync.captureSession()) {

    sync.assertSession(account);

    const memory = validate(candidate);

    if (!memory) {
        throw new Error("Invalid memory.");
    }

    const reference = doc(
        memoryCollection(account.uid),
        memory.key
    );

    sync.assertSession(account);

    await setDoc(reference, {
        key: memory.key,
        content: memory.content,
        category: memory.category,
        updatedAt: serverTimestamp()
    });

    sync.assertSession(account);

    return {
        success: true,
        key: memory.key
    };
}

async function loadMemories(account = sync.captureSession()) {

    sync.assertSession(account);

    const snapshot = await getDocsFromServer(
        memoryCollection(account.uid)
    );

    sync.assertSession(account);

    const memories = snapshot.docs
        .map(document => validate(document.data()))
        .filter(Boolean);

    console.log(
        "[NEXUS FIREBASE] Server documents:",
        snapshot.docs.length
    );

    console.log(
        "[NEXUS FIREBASE] Valid memories:",
        memories.length
    );

    return memories;
}

async function removeMemory(key, account = sync.captureSession()) {

    sync.assertSession(account);

    if (
        typeof key !== "string" ||
        !/^[a-z0-9_-]{3,80}$/.test(key)
    ) {
        throw new Error("Invalid memory key.");
    }

    await deleteDoc(
        doc(memoryCollection(account.uid), key)
    );

    sync.assertSession(account);

    return true;
}

module.exports = {
    saveMemory,
    loadMemories,
    removeMemory
};
