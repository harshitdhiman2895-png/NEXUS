"use strict";

const { app, safeStorage } = require("electron");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const storage = require("./storage");

const accountA = "test-a-" + crypto.randomUUID();
const accountB = "test-b-" + crypto.randomUUID();

function pass(message) {
    console.log("[PASS] " + message);
}

app.whenReady().then(() => {

    try {

        assert.equal(
            safeStorage.isEncryptionAvailable(),
            true
        );

        pass("Windows encryption available.");

        assert.deepEqual(storage.load(accountA), []);

        pass("New account starts with empty memory.");

        const memory = {
            key: "preferred_language",
            content: "Prefers JavaScript.",
            category: "preference"
        };

        storage.upsert(accountA, memory);

        assert.equal(
            storage.load(accountA)[0].content,
            memory.content
        );

        pass("Encrypted memory saved and retrieved.");

        const hash = crypto
            .createHash("sha256")
            .update(accountA)
            .digest("hex");

        const file = path.join(
            app.getPath("userData"),
            "secure-memory",
            hash + ".encrypted"
        );

        const raw = fs.readFileSync(file);

        assert.equal(
            raw.includes(Buffer.from(memory.content)),
            false
        );

        pass("Memory content not visible as plaintext.");

        assert.deepEqual(storage.load(accountB), []);

        pass("Account isolation verified.");

        storage.upsert(accountB, {
            key: "preferred_language",
            content: "Prefers Python.",
            category: "preference"
        });

        assert.equal(
            storage.load(accountA)[0].content,
            "Prefers JavaScript."
        );

        assert.equal(
            storage.load(accountB)[0].content,
            "Prefers Python."
        );

        pass("Separate account memories verified.");

        storage.upsert(accountA, {
            key: "preferred_language",
            content: "Prefers TypeScript.",
            category: "preference"
        });

        assert.equal(storage.load(accountA).length, 1);

        assert.equal(
            storage.load(accountA)[0].content,
            "Prefers TypeScript."
        );

        pass("Existing memory updated without duplication.");

        assert.equal(
            storage.remove(accountA, "preferred_language"),
            true
        );

        assert.deepEqual(storage.load(accountA), []);

        pass("Individual memory deletion verified.");

        storage.clear(accountB);

        assert.deepEqual(storage.load(accountB), []);

        pass("Clear all memories verified.");

        console.log(
            "\n[SUCCESS] All secure memory storage tests passed."
        );

    } catch (error) {

        console.error("[FAIL]", error.message);
        process.exitCode = 1;

    } finally {

        for (const uid of [accountA, accountB]) {

            try {
                storage.clear(uid);
            } catch {
                console.warn("[WARNING] Test cleanup failed.");
                process.exitCode = 1;
            }
        }

        app.exit(process.exitCode || 0);
    }
});
