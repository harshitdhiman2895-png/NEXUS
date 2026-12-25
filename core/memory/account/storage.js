"use strict";

const { app, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { validate } = require("../utils/validation");

function ensureEncryption() {

    if (!app.isReady()) {
        throw new Error("Electron is not ready.");
    }

    if (!safeStorage.isEncryptionAvailable()) {
        throw new Error("Secure memory storage unavailable.");
    }
}

function getAccountFile(uid) {

    if (
        typeof uid !== "string" ||
        !uid.trim() ||
        uid.length > 256
    ) {
        throw new Error("Invalid account.");
    }

    const accountHash = crypto
        .createHash("sha256")
        .update(uid)
        .digest("hex");

    const directory = path.join(
        app.getPath("userData"),
        "secure-memory"
    );

    fs.mkdirSync(directory, { recursive: true });

    return path.join(
        directory,
        accountHash + ".encrypted"
    );
}

function load(uid) {

    ensureEncryption();

    const file = getAccountFile(uid);

    if (!fs.existsSync(file)) {
        return [];
    }

    const encrypted = fs.readFileSync(file);

    const decrypted =
        safeStorage.decryptString(encrypted);

    const data = JSON.parse(decrypted);

    if (
        data.version !== 1 ||
        !Array.isArray(data.memories)
    ) {
        throw new Error("Invalid memory storage format.");
    }

    return data.memories.map(memory => {

        const validated = validate(memory);

        if (!validated) {
            throw new Error("Invalid stored memory.");
        }

        return validated;
    });
}

function save(uid, memories) {

    ensureEncryption();

    if (!Array.isArray(memories)) {
        throw new Error("Invalid memory collection.");
    }

    if (memories.length > 1000) {
        throw new Error("Memory storage limit reached.");
    }

    const validated = memories.map(memory => {

        const result = validate(memory);

        if (!result) {
            throw new Error("Invalid memory.");
        }

        return result;
    });

    const file = getAccountFile(uid);

    const temporaryFile =
        file + "." + crypto.randomUUID() + ".tmp";

    const data = JSON.stringify({
        version: 1,
        memories: validated
    });

    const encrypted =
        safeStorage.encryptString(data);

    try {

        fs.writeFileSync(
            temporaryFile,
            encrypted,
            { flag: "wx" }
        );

        fs.renameSync(temporaryFile, file);

    } finally {

        if (fs.existsSync(temporaryFile)) {
            fs.unlinkSync(temporaryFile);
        }
    }

    return true;
}

function upsert(uid, candidate) {

    const memory = validate(candidate);

    if (!memory) {
        throw new Error("Invalid memory candidate.");
    }

    const memories = load(uid);

    const index = memories.findIndex(
        item => item.key === memory.key
    );

    if (index >= 0) {

        memories[index] = memory;

    } else {

        memories.push(memory);
    }

    save(uid, memories);

    return memory;
}

function remove(uid, key) {

    if (
        typeof key !== "string" ||
        !/^[a-z0-9_-]{3,80}$/.test(key)
    ) {
        throw new Error("Invalid memory key.");
    }

    const memories = load(uid);

    const remaining = memories.filter(
        memory => memory.key !== key
    );

    if (remaining.length === memories.length) {
        return false;
    }

    save(uid, remaining);

    return true;
}

function clear(uid) {

    ensureEncryption();

    const file = getAccountFile(uid);

    if (fs.existsSync(file)) {
        fs.unlinkSync(file);
    }

    return true;
}

module.exports = {
    load,
    save,
    upsert,
    remove,
    clear
};
