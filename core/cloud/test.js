"use strict";

const { app, shell } = require("electron");
const session = require("../auth/session");
const { auth } = require("./firebase");
const memories = require("./memories");

app.whenReady().then(async () => {
    try {
        await session.ready();

        if (!auth.currentUser) {
            console.log("[AUTH] Google sign-in required.");

            await session.signIn(
                url => shell.openExternal(url)
            );
        }

        if (!auth.currentUser) {
            throw new Error("Authentication failed.");
        }

        console.log("[PASS] Account authenticated.");

        const testKey = "test_" + require("crypto").randomUUID();

        try {
            await memories.saveMemory({
                key: testKey,
                content: "Synthetic cloud connectivity test.",
                category: "project"
            });

            console.log("[PASS] Cloud memory saved.");

            const saved = await memories.loadMemories();

            if (!saved.some(item => item.key === testKey)) {
                throw new Error("Test memory not found.");
            }

            console.log("[PASS] Cloud memory retrieved.");

        } finally {
            await memories.removeMemory(testKey);
            console.log("[PASS] Test memory deleted.");
        }

        console.log("[SUCCESS] Cloud memory test completed.");

    } catch (error) {
        console.error("[FAILED]", error.code || error.message);
        process.exitCode = 1;

    } finally {
        app.quit();
    }
});