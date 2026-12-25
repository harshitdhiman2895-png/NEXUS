
"use strict";

const { ipcMain, shell } = require("electron");
const { auth } = require("../cloud/firebase");
const session = require("./session");
const sync = require("../cloud/sync");
const chatGuard = require("./chatGuard");

// NEXUS_MEMORY_CANCELLATION
const accountEngine = require("../memory/account/engine");
const memoryConsent = require("../memory/consent");
const path = require("path");
const { pathToFileURL } = require("url");


function beginAccountTransition() {

    chatGuard.beginTransition();

    accountEngine.invalidatePending();
    memoryConsent.revokeLocalMemory();

    try {
        sync.beginTransition();
    } catch (error) {
        chatGuard.endTransition();
        throw error;
    }
}

function endAccountTransition() {

    try {

        const backend = require("../jarvis/main");

        backend.resetAccountChats();

    } finally {

        try {
            sync.endTransition();
        } finally {
            chatGuard.endTransition();
        }
    }
}

function registerNexusAuth(getWindow) {

    const expectedURL = pathToFileURL(
        path.resolve(__dirname, "../../app/renderer/index.html")
    ).href;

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


    function refreshAccountWindow() {

        const win = getWindow();

        if (win && !win.isDestroyed()) {
            win.webContents.reload();
        }
    }

    function profile() {
        const user = auth.currentUser;

        if (!user) return null;

        return {
            displayName: user.displayName || "NEXUS User",
            email: user.email || ""
        };
    }

    ipcMain.handle("nexus-auth-status", async event => {
        verify(event);
        await session.ready();
        return profile();
    });

    ipcMain.handle("nexus-auth-login", async event => {
        verify(event);

        try {
            await session.ready();
            beginAccountTransition();

            try {
                await session.signIn(url => {
                    const target = new URL(url);

                    if (target.origin !== "https://accounts.google.com") {
                        throw new Error("Invalid login URL.");
                    }

                    return shell.openExternal(url);
                });
            } finally {
                endAccountTransition();
                refreshAccountWindow();
            }

            console.log("[NEXUS AUTH] Signed in.");

            return {
                success: true,
                user: profile()
            };

        } catch {
            return {
                success: false,
                error: "Google sign-in failed or was cancelled."
            };
        }
    });

    ipcMain.handle("nexus-auth-logout", async event => {
        verify(event);

        try {
            await session.ready();
            beginAccountTransition();

            try {
                await session.logout();
            } finally {
                endAccountTransition();
                refreshAccountWindow();
            }

            console.log("[NEXUS AUTH] Signed out.");

            return { success: true };

        } catch {
            return {
                success: false,
                error: "Sign-out failed."
            };
        }
    });
}

module.exports = { registerNexusAuth };
