"use strict";

const { app, ipcMain, dialog } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const session = require("../auth/session");
const sync = require("../cloud/sync");
const chatGuard = require("../auth/chatGuard");
const { createLocalProvider } = require("./local-provider.cjs");
const { planRequest, executePlan } = require("./planner.cjs");
const { createTaskController } = require("./controller.cjs");
const { createElectronTaskEngine } = require("./electron-engine.cjs");

const expectedURL = pathToFileURL(path.resolve(__dirname, "../../app/renderer/index.html")).href;
const labels = {
    "system.summary": "Read system information",
    "application.launch": "Launch approved application",
    "project.syntax-check": "Check project code syntax",
    "research.topic": "Research public topic"
};

function registerTaskIPC(getWindow) {
    const controller = createTaskController({
        assertSession: sync.assertSession,
        beginGuard: chatGuard.beginRequest,
        planRequest, executePlan,
        provider: createLocalProvider(),
        createRunner: createElectronTaskEngine
    });

    function verify(event) {
        const win = getWindow();
        if (!win || win.isDestroyed() || !event.senderFrame ||
            event.sender !== win.webContents ||
            event.senderFrame !== win.webContents.mainFrame ||
            event.senderFrame.url !== expectedURL) {
            throw new Error("Unauthorized request.");
        }
        return win;
    }

    function handle(channel, operation) {
        ipcMain.handle(channel, async (event, payload) => {
            verify(event);
            try {
                await session.ready();
                const win = verify(event);
                const account = sync.captureSession();
                const result = operation(account, payload, win);
                sync.assertSession(account);
                return { success: true, ...result };
            } catch {
                return { success: false, error: "Task request unavailable. Sign in and wait for any account transition to finish." };
            }
        });
    }

    handle("nexus-task-status", account => controller.status(account));
    handle("nexus-task-plan", (account, payload) => {
        if (typeof payload !== "string") throw new Error("Invalid task.");
        return controller.start(account, payload);
    });
    handle("nexus-task-run", (account, id, win) => {
        if (typeof id !== "string") throw new Error("Invalid task ID.");
        return controller.run(account, id, async plan => {
            if (win.isDestroyed()) return false;
            const detail = plan.steps.map((step, index) =>
                (index + 1) + ". " + labels[step.action] + (step.value ? ": " + step.value : "")
            ).join("\n") + "\n\nResearch queries are sent to public source APIs. Tasks and results remain local. Completed actions cannot be undone by cancellation.";
            const result = await dialog.showMessageBox(win, {
                type: "question", title: "Approve NEXUS task", message: "Run these planned actions?",
                detail, buttons: ["Cancel", "Run task"], defaultId: 0, cancelId: 0, noLink: true
            });
            return result.response === 1 && !win.isDestroyed();
        });
    });
    handle("nexus-task-cancel", (account, id) => {
        if (typeof id !== "string") throw new Error("Invalid task ID.");
        return controller.cancel(account, id);
    });
    app.on("before-quit", () => controller.shutdown());
    return controller;
}
module.exports = { registerTaskIPC };
