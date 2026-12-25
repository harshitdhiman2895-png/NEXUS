"use strict";

const { auth } = require("./firebase");
const { onAuthStateChanged } = require("firebase/auth");

let activeUid = auth.currentUser?.uid || null;
let generation = 0;
let transitioning = false;

onAuthStateChanged(auth, user => {

    const nextUid = user?.uid || null;

    if (nextUid !== activeUid) {
        activeUid = nextUid;
        generation++;

        console.log("[NEXUS SYNC] Account context changed.");
    }
});

function captureSession() {

    const uid = auth.currentUser?.uid;

    if (transitioning || !uid || uid !== activeUid) {
        throw new Error("Account session unavailable.");
    }

    return Object.freeze({
        uid,
        generation
    });
}

function isSessionValid(session) {

    return Boolean(
        !transitioning &&
        session &&
        auth.currentUser &&
        session.uid === auth.currentUser.uid &&
        session.uid === activeUid &&
        session.generation === generation
    );
}

function assertSession(session) {

    if (!isSessionValid(session)) {
        throw new Error("Account session changed.");
    }
}

function invalidateSession() {
    generation++;
}

function beginTransition() {

    if (transitioning) {
        throw new Error("Account transition already active.");
    }

    transitioning = true;
    invalidateSession();

    console.log("[NEXUS SYNC] Account transition started.");
}

function endTransition() {

    activeUid = auth.currentUser?.uid || null;
    invalidateSession();
    transitioning = false;

    console.log("[NEXUS SYNC] Account transition completed.");
}

module.exports = {
    captureSession,
    isSessionValid,
    assertSession,
    invalidateSession,
    beginTransition,
    endTransition
};
