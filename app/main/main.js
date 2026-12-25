const { app, BrowserWindow } = require("electron");
const path = require("path");

let mainWindow = null;
let jarvis = null;

function createWindow() {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.focus();
        return;
    }

    mainWindow = new BrowserWindow({
        width: 1400,
        height: 850,
        minWidth: 1000,
        minHeight: 650,
        backgroundColor: "#080b12",
        title: "NEXUS",
        autoHideMenuBar: true,

        webPreferences: {
            preload: path.join(__dirname, "../preload/preload.js"),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true
        }
    });

    if (!jarvis) {
        jarvis = require("../../core/jarvis/main.js");
    }

    jarvis.initializeJarvis({
        mainWindow
    });

    mainWindow.loadFile(
        path.join(__dirname, "../renderer/index.html")
    );

    mainWindow.on("closed", () => {
        mainWindow = null;
        jarvis.setMainWindow(null);
    });

    console.log("[NEXUS] Main window created.");
}

app.whenReady().then(() => {
    createWindow();

    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
}).catch(error => {
    console.error("[NEXUS] Startup failed:", error);
    app.quit();
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        app.quit();
    }
});

const { registerNexusAuth } = require("../../core/auth");

registerNexusAuth(() => mainWindow);

const { registerMemoryIPC } = require("../../core/memory/ipc");

registerMemoryIPC(() => mainWindow);



// NEXUS_STAGE9E_TASK_MAIN
const { registerTaskIPC } = require("../../core/tasks/ipc.cjs");
const nxTaskController = registerTaskIPC(() => mainWindow);
require("../../core/mobile/bridge.cjs").install(() => mainWindow, nxTaskController);
