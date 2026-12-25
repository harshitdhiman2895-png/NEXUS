"use strict";

const { ipcMain } = require("electron");
const path = require("path");
const { pathToFileURL } = require("url");
const { randomUUID } = require("node:crypto");

const { auth } = require("../cloud/firebase");
const session = require("../auth/session");
const sync = require("../cloud/sync");
const settings = require("../cloud/settings");

// NEXUS_MEMORY_CANCELLATION
const accountEngine = require("./account/engine");
const memoryConsent = require("./consent");
const vault = require("./account/vault");
const management = require("./management");

function registerMemoryIPC(getWindow) {

    const expectedURL = pathToFileURL(
        path.resolve(__dirname, "../../app/renderer/index.html")
    ).href;

    let activeView = null;
    let saving = false;

    function verify(event) {

        const win = getWindow();

        if (
            !win ||
            win.isDestroyed() ||
            event.sender !== win.webContents ||
            event.senderFrame !== win.webContents.mainFrame ||
            event.senderFrame.url !== expectedURL
        ) {
            throw new Error("Unauthorized request.");
        }
    }

    ipcMain.handle("nexus-memory-status", async event => {

        verify(event);

        try {

            await session.ready();

            if (!auth.currentUser) {

                activeView = null;

                return {
                    success: true,
                    signedIn: false,
                    automaticMemory: false,
                    cloudSync: false,
                    geminiRecall: false
                };
            }

            const account = sync.captureSession();

            const preferences = {
                automaticMemory:
                    memoryConsent.restoreLocalMemory(account),
                cloudSync:
                    vault.isCloudEnabled(account),
                geminiRecall: false
            };

            sync.assertSession(account);

            activeView = {
                token: randomUUID(),
                account
            };

            return {
                success: true,
                signedIn: true,
                token: activeView.token,
                ...preferences
            };

        } catch {

            activeView = null;

            return {
                success: false,
                error: "Memory settings unavailable."
            };
        }
    });

    ipcMain.handle(
        "nexus-memory-save-settings",
        async (event, payload) => {

            verify(event);

            if (saving) {
                return {
                    success: false,
                    error: "A settings update is already running."
                };
            }

            saving = true;

            try {

                if (
                    !payload ||
                    !activeView ||
                    payload.token !== activeView.token
                ) {
                    throw new Error(
                        "Settings session expired. Refresh settings."
                    );
                }

                const account = activeView.account;

                sync.assertSession(account);

                const fields = [
                    "automaticMemory",
                    "cloudSync",
                    "geminiRecall"
                ];

                for (const field of fields) {

                    if (typeof payload[field] !== "boolean") {
                        throw new Error("Invalid preference.");
                    }
                }

                const preferences = {
                    automaticMemory: payload.automaticMemory,
                    cloudSync: payload.cloudSync,
                    geminiRecall: payload.geminiRecall
                };

                accountEngine.invalidatePending();

                const wasAutomatic =
                    memoryConsent.canExtract(account);

                const wasCloud =
                    vault.isCloudEnabled(account);

                if (
                    preferences.automaticMemory &&
                    !wasAutomatic &&
                    payload.localConsentConfirmed !== true
                ) {
                    throw new Error("Local consent required.");
                }

                if (
                    preferences.cloudSync &&
                    !wasCloud &&
                    payload.cloudConsentConfirmed !== true
                ) {
                    throw new Error("Cloud consent required.");
                }

                if (!preferences.automaticMemory) {
                    memoryConsent.revokeLocalMemory(account);
                }

                if (wasCloud !== preferences.cloudSync) {

                    await vault.configure(
                        account,
                        preferences.cloudSync,
                        payload.cloudConsentConfirmed
                    );
                }

                sync.assertSession(account);

                accountEngine.invalidatePending();

                if (
                    preferences.automaticMemory &&
                    !wasAutomatic
                ) {
                    memoryConsent.authorizeLocalMemory(account);
                }

                const saved = {
                    automaticMemory:
                        memoryConsent.canExtract(account),
                    cloudSync:
                        vault.isCloudEnabled(account),
                    geminiRecall: false
                };

                sync.assertSession(account);

                console.log(
                    "[NEXUS MEMORY] Preferences saved."
                );

                return {
                    success: true,
                    ...saved
                };

            } catch {

                return {
                    success: false,
                    error: "Unable to save memory preferences. Refresh settings."
                };

            } finally {

                saving = false;
            }
        }
    );

    function getManagedAccount(token) {

        if (!activeView || token !== activeView.token) {
            throw new Error("Memory session expired.");
        }

        const account = activeView.account;

        sync.assertSession(account);

        return account;
    }

    ipcMain.handle("nexus-memory-list", async (event, payload) => {

        verify(event);

        try {

            const account = getManagedAccount(payload?.token);

            const memories = await management.list(account);

            sync.assertSession(account);

            return {
                success: true,
                memories
            };

        } catch {

            return {
                success: false,
                error: "Unable to load memories."
            };
        }
    });

    ipcMain.handle("nexus-memory-remove", async (event, payload) => {

        verify(event);

        try {

            const account = getManagedAccount(payload?.token);

            if (payload.confirmed !== true) {
                throw new Error("Confirmation required.");
            }

            const removed = await management.remove(
                payload.key,
                account
            );

            sync.assertSession(account);

            return {
                success: true,
                removed
            };

        } catch {

            return {
                success: false,
                error: "Unable to remove memory."
            };
        }
    });

    ipcMain.handle("nexus-memory-clear", async (event, payload) => {

        verify(event);

        try {

            const account = getManagedAccount(payload?.token);

            if (payload.confirmed !== true) {
                throw new Error("Confirmation required.");
            }

            await management.clear(account);

            sync.assertSession(account);

            return {
                success: true
            };

        } catch {

            return {
                success: false,
                error: "Unable to clear memories."
            };
        }
    });

}

module.exports = { registerMemoryIPC };
