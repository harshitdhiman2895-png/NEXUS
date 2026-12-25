"use strict";

const path = require("path");

require("dotenv").config({
    path: path.resolve(__dirname, "../../.env")
});

const {
    initializeApp,
    getApps,
    getApp
} = require("firebase/app");

const { getAuth } = require("firebase/auth");
const { getFirestore } = require("firebase/firestore");

const firebaseConfig = {
    apiKey: process.env.FIREBASE_API_KEY,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN,
    projectId: process.env.FIREBASE_PROJECT_ID,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.FIREBASE_APP_ID,
    measurementId: process.env.FIREBASE_MEASUREMENT_ID
};

for (const field of ["apiKey", "authDomain", "projectId", "appId"]) {
    if (!firebaseConfig[field]?.trim()) {
        throw new Error(`Missing Firebase configuration: ${field}`);
    }
}

const firebaseApp = getApps().some(
    app => app.name === "[DEFAULT]"
)
    ? getApp()
    : initializeApp(firebaseConfig);

const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);

console.log("[NEXUS CLOUD] Firebase initialized.");
console.log("[NEXUS CLOUD] Authentication SDK ready.");
console.log("[NEXUS CLOUD] Firestore SDK ready.");

module.exports = {
    firebaseApp,
    auth,
    db
};