
"use strict";

const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const sync = require("../../cloud/sync");

const CONSENT_VERSION = 1;

let permission = null;

function consentFile(account) {
    sync.assertSession(account);

    const directory = path.join(
        app.getPath("userData"),
        "memory-consent"
    );

    fs.mkdirSync(directory, { recursive: true });

    const hash = crypto
        .createHash("sha256")
        .update(account.uid)
        .digest("hex");

    return path.join(directory, hash + ".json");
}

function hasPersistentConsent(account) {
    try {
        const file = consentFile(account);

        if (!fs.existsSync(file)) return false;

        const data = JSON.parse(
            fs.readFileSync(file, "utf8")
        );

        return (
            data.version === CONSENT_VERSION &&
            data.enabled === true
        );
    } catch {
        return false;
    }
}

function authorizeLocalMemory(account) {
    sync.assertSession(account);

    const file = consentFile(account);
    const temporary = file + "." + crypto.randomUUID() + ".tmp";

    try {
        fs.writeFileSync(
            temporary,
            JSON.stringify({
                version: CONSENT_VERSION,
                enabled: true
            }),
            { flag: "wx" }
        );

        fs.renameSync(temporary, file);
    } finally {
        if (fs.existsSync(temporary)) {
            fs.unlinkSync(temporary);
        }
    }

    permission = Object.freeze({
        uid: account.uid,
        generation: account.generation
    });
}

function restoreLocalMemory(account) {
    sync.assertSession(account);

    permission = null;

    if (hasPersistentConsent(account)) {
        permission = Object.freeze({
            uid: account.uid,
            generation: account.generation
        });
    }

    return canExtract(account);
}

function revokeLocalMemory(account) {
    permission = null;

    if (account) {
        sync.assertSession(account);

        const file = consentFile(account);

        if (fs.existsSync(file)) {
            fs.unlinkSync(file);
        }
    }
}

function canExtract(account) {
    return Boolean(
        sync.isSessionValid(account) &&
        permission &&
        permission.uid === account.uid &&
        permission.generation === account.generation
    );
}

module.exports = {
    authorizeLocalMemory,
    restoreLocalMemory,
    revokeLocalMemory,
    canExtract
};
