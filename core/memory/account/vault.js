
"use strict";

const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const local = require("./storage");
const cloud = require("../../cloud/memories");
const sync = require("../../cloud/sync");
const { db } = require("../../cloud/firebase");
const { validate } = require("../utils/validation");

const {
    doc,
    runTransaction,
    serverTimestamp
} = require("firebase/firestore");

let queue = Promise.resolve();

function serialize(operation) {
    const result = queue.then(operation);

    queue = result.catch(() => {});

    return result;
}

function preferenceFile(account) {
    sync.assertSession(account);

    const directory = path.join(
        app.getPath("userData"),
        "cloud-memory-preferences"
    );

    fs.mkdirSync(directory, { recursive: true });

    const hash = crypto
        .createHash("sha256")
        .update(account.uid)
        .digest("hex");

    return path.join(directory, hash + ".json");
}

function isCloudEnabled(account) {
    const file = preferenceFile(account);

    if (!fs.existsSync(file)) {
        return false;
    }

    const data = JSON.parse(
        fs.readFileSync(file, "utf8")
    );

    return data.enabled === true;
}

function writeMode(account, enabled) {
    const file = preferenceFile(account);
    const temp = file + "." + crypto.randomUUID() + ".tmp";

    try {
        fs.writeFileSync(
            temp,
            JSON.stringify({ enabled }),
            { flag: "wx" }
        );

        fs.renameSync(temp, file);
    } finally {
        if (fs.existsSync(temp)) {
            fs.unlinkSync(temp);
        }
    }
}

function reference(account, key) {
    return doc(
        db,
        "users",
        account.uid,
        "memories",
        key
    );
}

function cloudData(memory) {
    return {
        key: memory.key,
        content: memory.content,
        category: memory.category,
        updatedAt: serverTimestamp()
    };
}

async function configure(account, enabled, confirmed) {

    return serialize(async () => {

        sync.assertSession(account);

        if (isCloudEnabled(account) === enabled) {
            return enabled;
        }

        if (!enabled) {
            writeMode(account, false);
            return false;
        }

        if (confirmed !== true) {
            throw new Error("Cloud consent required.");
        }

        await cloud.loadMemories(account);

        const memories = local.load(account.uid);

        // Import local memories while preserving existing
        // cloud values for matching keys.

        for (const memory of memories) {

            sync.assertSession(account);

            const ref = reference(account, memory.key);

            await runTransaction(db, async transaction => {

                sync.assertSession(account);

                const snapshot = await transaction.get(ref);

                sync.assertSession(account);

                if (!snapshot.exists()) {
                    transaction.set(ref, cloudData(memory));
                }
            });
        }

        sync.assertSession(account);

        // Move local data only after the cloud import succeeds.

        if (memories.length > 0) {
            local.clear(account.uid);
        }

        writeMode(account, true);

        console.log("[NEXUS MEMORY] Cloud memory enabled.");

        return true;
    });
}

async function list(account) {
    return serialize(async () => {
        sync.assertSession(account);

        const useCloud = isCloudEnabled(account);

        console.log(
            "[NEXUS MEMORY] Reading from: " +
            (useCloud ? "FIREBASE" : "LOCAL")
        );

        let memories;

        try {

            memories = useCloud
                ? await cloud.loadMemories(account)
                : local.load(account.uid);

        } catch (error) {

            console.error(
                "[NEXUS MEMORY] Read failed:",
                error.code || error.name
            );

            throw error;
        }

        console.log(
            "[NEXUS MEMORY] Memories retrieved:",
            memories.length
        );

        sync.assertSession(account);

        return memories;
    });
}

async function upsert(account, candidate, stillValid) {

    return serialize(async () => {

        sync.assertSession(account);

        if (!stillValid()) return null;

        const memory = validate(candidate);

        if (!memory) return null;

        if (!isCloudEnabled(account)) {
            return local.upsert(account.uid, memory);
        }

        const ref = reference(account, memory.key);

        const saved = await runTransaction(
            db,
            async transaction => {

                sync.assertSession(account);

                await transaction.get(ref);

                sync.assertSession(account);

                if (!stillValid()) return false;

                transaction.set(ref, cloudData(memory));

                return true;
            }
        );

        sync.assertSession(account);

        return saved ? memory : null;
    });
}

async function deleteCloudMemory(account, key) {

    sync.assertSession(account);

    const ref = reference(account, key);

    return runTransaction(db, async transaction => {

        sync.assertSession(account);

        const snapshot = await transaction.get(ref);

        sync.assertSession(account);

        if (!snapshot.exists()) return false;

        transaction.delete(ref);

        return true;
    });
}

async function remove(account, key) {

    return serialize(async () => {

        sync.assertSession(account);

        if (
            typeof key !== "string" ||
            !/^[a-z0-9_-]{3,80}$/.test(key)
        ) {
            throw new Error("Invalid memory key.");
        }

        const removed = isCloudEnabled(account)
            ? await deleteCloudMemory(account, key)
            : local.remove(account.uid, key);

        sync.assertSession(account);

        return removed;
    });
}

async function clear(account) {

    return serialize(async () => {

        sync.assertSession(account);

        if (isCloudEnabled(account)) {

            const memories = await cloud.loadMemories(account);

            for (const memory of memories) {
                await deleteCloudMemory(account, memory.key);
            }

        } else {
            local.clear(account.uid);
        }

        sync.assertSession(account);

        return true;
    });
}

module.exports = {
    configure,
    isCloudEnabled,
    list,
    upsert,
    remove,
    clear
};
