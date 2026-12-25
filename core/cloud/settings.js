"use strict";

const { db } = require("./firebase");
const sync = require("./sync");

const {
    doc,
    getDocFromServer,
    setDoc,
    serverTimestamp
} = require("firebase/firestore");

async function getMemorySettings(account = sync.captureSession()) {

    sync.assertSession(account);

    const snapshot = await getDocFromServer(
        doc(db, "users", account.uid, "settings", "memory")
    );

    sync.assertSession(account);

    const data = snapshot.data() || {};

    return {
        automaticMemory: data.automaticMemory === true,
        cloudSync: data.cloudSync === true,
        geminiRecall: data.geminiRecall === true
    };
}

async function saveMemorySettings(
    settings,
    account = sync.captureSession()
) {

    sync.assertSession(account);

    if (!settings || typeof settings !== "object") {
        throw new Error("Invalid memory settings.");
    }

    const preferences = {
        automaticMemory: settings.automaticMemory === true,
        cloudSync: settings.cloudSync === true,
        geminiRecall: settings.geminiRecall === true
    };

    sync.assertSession(account);

    await setDoc(
        doc(db, "users", account.uid, "settings", "memory"),
        {
            ...preferences,
            updatedAt: serverTimestamp()
        }
    );

    sync.assertSession(account);

    return preferences;
}

module.exports = {
    getMemorySettings,
    saveMemorySettings
};
