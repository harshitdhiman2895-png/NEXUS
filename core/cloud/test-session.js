"use strict";

const { app, shell } = require("electron");
const assert = require("node:assert/strict");

const session = require("../auth/session");
const { auth } = require("./firebase");
const sync = require("./sync");
const memories = require("./memories");
const settings = require("./settings");

app.whenReady().then(async () => {

    try {

        await session.ready();

        if (!auth.currentUser) {

            await session.signIn(url => {

                if (new URL(url).origin !== "https://accounts.google.com") {
                    throw new Error("Invalid login URL.");
                }

                return shell.openExternal(url);
            });
        }

        sync.beginTransition();
        sync.endTransition();

        const account = sync.captureSession();

        assert.equal(sync.isSessionValid(account), true);

        console.log("[PASS] Active session validated.");

        await settings.getMemorySettings(account);

        console.log("[PASS] Account settings accessible.");

        sync.beginTransition();

        try {

            assert.equal(sync.isSessionValid(account), false);

            console.log("[PASS] Old session invalidated.");

            assert.throws(() => sync.captureSession());

            console.log("[PASS] New operations blocked during transition.");

            await assert.rejects(
                () => memories.loadMemories(account),
                /Account session changed/
            );

            console.log("[PASS] Stale memory access blocked.");

            await assert.rejects(
                () => settings.getMemorySettings(account),
                /Account session changed/
            );

            console.log("[PASS] Stale settings access blocked.");

        } finally {

            sync.endTransition();
        }

        assert.equal(sync.isSessionValid(account), false);

        console.log("[PASS] Old session remains invalid.");

        const freshAccount = sync.captureSession();

        assert.equal(sync.isSessionValid(freshAccount), true);

        console.log("[PASS] New session validated.");

        console.log("[SUCCESS] All session protection tests passed.");

    } catch (error) {

        console.error("[FAILED]", error.message);
        process.exitCode = 1;

    } finally {

        app.quit();
    }
});
