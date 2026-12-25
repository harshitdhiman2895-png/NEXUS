require("dotenv").config({ path: require("path").resolve(__dirname, "../../.env") });

const { app, BrowserWindow, ipcMain, shell, desktopCapturer, screen } = require("electron");
const path = require("path");
const fs = require("fs");
const dns = require("dns").promises;
const { spawn, execFileSync } = require("child_process");
const si = require("systeminformation");
const { GoogleGenAI } = require("@google/genai");
const universalAI = require("../ai");
const intelligentMemory = require("../memory");
const memoryClassifier = require("../memory/classifier");

let memoryTaskActive = false;

const nexusAccountMemory = require("../memory/account/engine");
const nexusAccountRecall = require("../memory/account/recall");
const nexusMemorySync = require("../cloud/sync");

const { AsyncLocalStorage } = require("node:async_hooks");

const memoryRequestContext = new AsyncLocalStorage();

function scheduleIntelligentMemory(message) {

    const context = memoryRequestContext.getStore();

    if (
        !context ||
        !context.account ||
        !nexusMemorySync.isSessionValid(context.account) ||
        context.revision !== nexusAccountMemory.getMemoryRevision()
    ) {
        return;
    }

    try {

        const account = nexusMemorySync.captureSession();

        nexusAccountMemory.processMessage(
            message,
            account
        ).catch(() => {

            console.warn(
                "[NEXUS MEMORY] Background extraction unavailable."
            );

        });

    } catch {

        // Guests and unavailable account sessions
        // must not collect automatic memories.

    }
}

function getIntelligentMemoryContext(message, provider) {

    return "";

    if (!intelligentMemory.isEnabled()) {
        return "";
    }

    // Keep automatically retrieved memories local for now.
    if (provider !== "ollama") {
        return "";
    }

    try {
        return intelligentMemory.buildContext(message);
    } catch {
        return "";
    }
}

let mainWindow;
let modeWindow = null;
let activeModeTimer = null;

// =========================
// VS CODE WORKSPACE BRIDGE
// =========================

const GENERATED_IMAGES_DIR = path.join(__dirname, "generated_images");

function getWorkspaceRoot() {
    return runtimeConfig.workspacePath && fs.existsSync(runtimeConfig.workspacePath)
        ? runtimeConfig.workspacePath
        : __dirname;
}

function resolveSafeWorkspacePath(relPath = "") {
    const root = path.resolve(getWorkspaceRoot());
    const cleaned = String(relPath || "").trim().replace(/^[/\\]+/, "");
    const resolved = path.resolve(root, cleaned || ".");
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
        throw new Error("Path outside VS Code workspace is not allowed.");
    }
    return resolved;
}

function listWorkspaceEntries(subDir = "", maxDepth = 2) {
    const target = resolveSafeWorkspacePath(subDir);
    if (!fs.existsSync(target)) {
        return [];
    }

    const ignored = new Set(["node_modules", ".git", "generated_images", "__pycache__"]);
    const results = [];

    function walk(dir, depth) {
        if (depth > maxDepth) return;
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
            if (ignored.has(entry.name)) continue;
            const full = path.join(dir, entry.name);
            const rel = path.relative(getWorkspaceRoot(), full);
            if (entry.isDirectory()) {
                results.push(`[DIR]  ${rel}`);
                walk(full, depth + 1);
            } else {
                results.push(`[FILE] ${rel}`);
            }
        }
    }

    walk(target, 1);
    return results.slice(0, 80);
}

function openInVSCode(relPath = "") {
    const targetPath = relPath ? resolveSafeWorkspacePath(relPath) : getWorkspaceRoot();
    spawn("code", [targetPath], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        shell: true
    }).unref();
    return `Opened "${path.relative(getWorkspaceRoot(), targetPath) || "."}" in VS Code.`;
}

ipcMain.handle("jarvis-workspace-list", async (event, subDir = "") => {
    try {
        return { success: true, root: getWorkspaceRoot(), entries: listWorkspaceEntries(subDir) };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle("jarvis-workspace-read", async (event, relPath) => {
    try {
        const fullPath = resolveSafeWorkspacePath(relPath);
        if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
            return { success: false, error: "File not found in workspace." };
        }
        const content = fs.readFileSync(fullPath, "utf8").slice(0, 12000);
        return { success: true, path: relPath, content };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle("jarvis-workspace-write", async (event, payload) => {
    try {
        const fullPath = resolveSafeWorkspacePath(payload?.relPath);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, String(payload?.content ?? ""), "utf8");
        return { success: true, path: payload?.relPath };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

ipcMain.handle("jarvis-workspace-open-vscode", async (event, relPath = "") => {
    try {
        const msg = openInVSCode(relPath);
        return { success: true, message: msg };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// =========================
// CLOSE OTHER WINDOWS
// =========================

const MODE_APPS = {
    gaming: {
        label: "Gaming Mode",
        apps: {
            steam: {
                label: "Steam",
                keepProcesses: ["steam", "steamwebhelper"],
                launch: () => shell.openExternal("steam://open/main")
            },
            epic: {
                label: "Epic Games Launcher",
                keepProcesses: ["epicgameslauncher", "epicwebhelper"],
                launch: () => shell.openExternal("com.epicgames.launcher://")
            },
            xbox: {
                label: "Xbox App",
                keepProcesses: ["xboxpcapp", "xboxapp"],
                launch: () => shell.openExternal("xbox://")
            }
        }
    },
    editing: {
        label: "Editing Mode",
        apps: {
            capcut: {
                label: "CapCut",
                keepProcesses: ["capcut"],
                launch: () => {
                    const localCapCut = path.join(
                        process.env.LOCALAPPDATA || "",
                        "CapCut",
                        "Apps",
                        "CapCut.exe"
                    );
                    if (fs.existsSync(localCapCut)) {
                        spawn(localCapCut, [], { detached: true, stdio: "ignore" }).unref();
                    } else {
                        openApp("CapCut");
                    }
                }
            },
            clipchamp: {
                label: "Clipchamp",
                keepProcesses: ["clipchamp"],
                launch: () => shell.openExternal("ms-clipchamp:")
            },
            resolve: {
                label: "DaVinci Resolve",
                keepProcesses: ["resolve"],
                launch: () => {
                    const resolvePath = "C:\\Program Files\\Blackmagic Design\\DaVinci Resolve\\Resolve.exe";
                    if (fs.existsSync(resolvePath)) {
                        spawn(resolvePath, [], { detached: true, stdio: "ignore" }).unref();
                    } else {
                        openApp("Resolve");
                    }
                }
            }
        }
    },
    coding: {
        label: "Coding Mode",
        apps: {
            vscode: {
                label: "VS Code",
                keepProcesses: ["code"],
                launch: () => openInVSCode("")
            },
            terminal: {
                label: "Windows Terminal",
                keepProcesses: ["windowsterminal"],
                launch: () => openApp("wt.exe")
            },
            cmd: {
                label: "Command Prompt",
                keepProcesses: ["cmd"],
                launch: () => openApp("cmd.exe")
            }
        }
    }
};

async function activateMode(mode) {
    const selectedMode = MODE_APPS[mode];

    if (!selectedMode) {
        return "Unknown mode.";
    }

    if (activeModeTimer) {
        clearTimeout(activeModeTimer);
        activeModeTimer = null;
    }

    if (modeWindow && !modeWindow.isDestroyed()) {
        modeWindow.close();
        modeWindow = null;
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.minimize();
    }

    modeWindow = new BrowserWindow({
        fullscreen: true,
        frame: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        backgroundColor: "#030509",
        show: false,

        webPreferences: {
            preload: path.resolve(__dirname, "../../app/preload/preload.js"),
            contextIsolation: true,
            nodeIntegration: false
        }
    });

    const transitionWindow = modeWindow;

    transitionWindow.loadFile(
        path.join(__dirname, "mode.html"),
        {
            query: { mode }
        }
    );

    transitionWindow.once("ready-to-show", () => {
        if (transitionWindow.isDestroyed()) {
            return;
        }
        transitionWindow.show();
        transitionWindow.focus();
    });

    return `${selectedMode.label} activated. Select your application on screen.`;
}

ipcMain.handle("jarvis-launch-mode-app", async (event, payload) => {
    const mode = String(payload?.mode || "").toLowerCase();
    const appId = String(payload?.appId || "").toLowerCase();

    const selectedMode = MODE_APPS[mode];
    const selectedApp = selectedMode?.apps?.[appId];

    if (!selectedApp) {
        return { success: false, error: "Invalid mode or application." };
    }

    // NEXUS never closes other applications during mode switching.

    if (modeWindow && !modeWindow.isDestroyed()) {
        modeWindow.close();
        modeWindow = null;
    }

    try {
        selectedApp.launch();
    } catch (error) {
        console.error("Mode app launch error:", error);
    }

    return {
        success: true,
        launched: selectedApp.label
    };
});

ipcMain.handle("jarvis-cancel-mode", async () => {
    if (modeWindow && !modeWindow.isDestroyed()) {
        modeWindow.close();
        modeWindow = null;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.restore();
        mainWindow.focus();
    }
    return { success: true };
});

let ollamaProcess = null;

let ollamaStartedByJarvis = false;

// =========================
// PERSISTENT MEMORY (DISK)
// =========================

const MEMORY_FILE = path.join(__dirname, "memory", "memory.json");

function ensureMemoryFile() {
    fs.mkdirSync(path.dirname(MEMORY_FILE), { recursive: true });
    try {
        if (!fs.existsSync(MEMORY_FILE)) {
            fs.writeFileSync(
                MEMORY_FILE,
                JSON.stringify({ memories: [] }, null, 2),
                "utf8"
            );
            console.log("[MEMORY] Created new memory file at:", MEMORY_FILE);
        }
    } catch (error) {
        console.error("[MEMORY] File creation error:", error.message);
    }
}

function loadMemories() {

    // NEXUS_LEGACY_MEMORY_DISABLED
    return [];

    try {
        ensureMemoryFile();

        const raw = fs.readFileSync(MEMORY_FILE, "utf8");
        const data = JSON.parse(raw);

        const list = Array.isArray(data.memories)
            ? data.memories.filter(item => typeof item === "string")
            : [];

        console.log(`[MEMORY] Loaded ${list.length} item(s) from ${MEMORY_FILE}`);
        return list;
    } catch (error) {
        console.error("[MEMORY] Loading error:", error.message);
        return [];
    }
}

function saveMemoryQuiet(memory) {

    return false;

    const cleaned = String(memory || "").trim();

    if (!cleaned || cleaned.length > 500) {
        return false;
    }

    const memories = loadMemories();

    if (
        memories.some(
            item => item.toLowerCase() === cleaned.toLowerCase()
        )
    ) {
        return false;
    }

    memories.push(cleaned);

    try {
        fs.writeFileSync(
            MEMORY_FILE,
            JSON.stringify({ memories }, null, 2),
            "utf8"
        );

        console.log(`[MEMORY] Auto-saved to ${MEMORY_FILE}: "${cleaned}"`);
        return true;
    } catch (error) {
        console.error("[MEMORY] Auto-save error:", error.message);
        return false;
    }
}

function saveMemory(memory) {

    return "Legacy memory storage is disabled. Use NEXUS Memory & Personalization in Settings.";

    const cleaned = String(memory || "").trim();

    if (!cleaned) {
        return "Tell me what you want me to remember.";
    }

    if (cleaned.length > 500) {
        return "Please keep each memory under 500 characters.";
    }

    const memories = loadMemories();

    if (
        memories.some(
            item => item.toLowerCase() === cleaned.toLowerCase()
        )
    ) {
        return "I already remember that.";
    }

    memories.push(cleaned);

    try {
        fs.writeFileSync(
            MEMORY_FILE,
            JSON.stringify({ memories }, null, 2),
            "utf8"
        );

        console.log(`[MEMORY] Saved to ${MEMORY_FILE}: "${cleaned}"`);
        return `I'll remember that: ${cleaned}`;
    } catch (error) {
        console.error("[MEMORY] Saving error:", error.message);
        return "I couldn't save that memory.";
    }
}

function handleMemoryCommand(message) {
    const text = message.trim();
    const lower = text.toLowerCase();

    const showMemoryCommands = [
        "what do you remember",
        "what do you remember?",
        "show my memories",
        "show memories",
        "list my memories",
        "what have you remembered",
        "what have you remembered?",
        "do you remember anything",
        "do you remember anything?"
    ];

    if (showMemoryCommands.includes(lower)) {
        const memories = loadMemories();

        if (memories.length === 0) {
            return {
                handled: true,
                answer:
                    "I don't have any saved memories yet. " +
                    "You can just tell me things like 'My name is Harshit' or say 'Remember that...'."
            };
        }

        return {
            handled: true,
            answer:
                "Here is what I remember:\n" +
                memories.map((item, index) =>
                    `${index + 1}. ${item}`
                ).join("\n")
        };
    }

    if (!text.endsWith("?")) {
        const patterns = [
            /^(?:please\s+)?remember\s+that\s+(.+)$/i,
            /^(?:please\s+)?remember\s*:\s*(.+)$/i,
            /^(?:please\s+)?remember\s+(.+)$/i,
            /^save\s+memory\s*:?\s*(.+)$/i,
            /^save\s+this\s*:?\s*(.+)$/i,
            /^don'?t\s+forget\s+(?:that\s+)?(.+)$/i,
            /^keep\s+in\s+mind\s+(?:that\s+)?(.+)$/i
        ];

        for (const pattern of patterns) {
            const match = text.match(pattern);

            if (match && match[1]) {
                return {
                    handled: true,
                    answer: saveMemory(match[1])
                };
            }
        }
    }

    return { handled: false, answer: "" };
}

// =========================
// OLLAMA
// =========================

function startOllama() {
    const ollamaPath =
        "C:\\Users\\pc\\AppData\\Local\\Programs\\Ollama\\ollama.exe";

    try {
        ollamaProcess = spawn(ollamaPath, ["serve"], {
            detached: false,
            stdio: "ignore",
            windowsHide: true
        });

        ollamaStartedByJarvis = true;

        ollamaProcess.on("error", (error) => {
            console.error("Ollama startup error:", error);
        });

        ollamaProcess.on("exit", () => {
            ollamaProcess = null;
            ollamaStartedByJarvis = false;
        });

        console.log("Ollama server startup requested.");
    } catch (error) {
        console.error("Could not start Ollama:", error);
    }
}

function stopOllama() {
    if (ollamaProcess && ollamaStartedByJarvis) {
        try {
            ollamaProcess.kill();
            console.log("Ollama process stopped.");
        } catch (error) {
            console.error("Could not stop Ollama:", error);
        }
    }

    ollamaProcess = null;
    ollamaStartedByJarvis = false;
}

// =========================
// NEXUS window creation is owned by NEXUS.

// OPEN WINDOWS APPS
// =========================

function openApp(command) {
    spawn("cmd.exe", ["/c", "start", "", command], {
        detached: true,
        stdio: "ignore",
        windowsHide: true
    }).unref();
}

// =========================
// BRIGHTNESS
// =========================

function changeBrightness(action) {
    try {
        execFileSync(
            "powershell.exe",
            [
                "-NoProfile",
                "-Command",
                `
                $monitor = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop
                $brightness = $monitor.CurrentBrightness

                if ("${action}" -eq "up") {
                    $brightness = [Math]::Min(100, $brightness + 10)
                } else {
                    $brightness = [Math]::Max(0, $brightness - 10)
                }

                $method = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop
                $method.WmiSetBrightness(1, $brightness)
                `
            ],
            {
                encoding: "utf8",
                timeout: 5000
            }
        );

        return action === "up"
            ? "Increasing brightness"
            : "Decreasing brightness";

    } catch (error) {
        console.error("Brightness error:", error.message);

        return "I couldn't change the brightness. Your display may not support this control.";
    }
}

// =========================
// VOLUME
// =========================

function changeVolume(action) {
    const keys = {
        up: 175,
        down: 174,
        mute: 173
    };

    const key = keys[action];

    if (!key) {
        return "Unknown volume command.";
    }

    try {
        spawn(
            "powershell.exe",
            [
                "-NoProfile",
                "-Command",
                `(New-Object -ComObject WScript.Shell).SendKeys([char]${key})`
            ],
            {
                detached: true,
                stdio: "ignore",
                windowsHide: true
            }
        ).unref();

        if (action === "up") return "Increasing volume";
        if (action === "down") return "Decreasing volume";

        return "Toggling mute";

    } catch (error) {
        console.error("Volume error:", error);

        return "I couldn't control the volume.";
    }
}

// =========================
// MEDIA
// =========================

function mediaControl(action) {
    const keys = {
        playpause: 179,
        next: 176,
        previous: 177
    };

    const key = keys[action];

    if (!key) {
        return "Unknown media command.";
    }

    try {
        spawn(
            "powershell.exe",
            [
                "-NoProfile",
                "-Command",
                `(New-Object -ComObject WScript.Shell).SendKeys([char]${key})`
            ],
            {
                detached: true,
                stdio: "ignore",
                windowsHide: true
            }
        ).unref();

        if (action === "playpause") return "Toggling play and pause";
        if (action === "next") return "Playing next track";

        return "Playing previous track";

    } catch (error) {
        console.error("Media error:", error);

        return "I couldn't control media.";
    }
}

// =========================
// SYSTEM INFORMATION COMMANDS
// =========================

async function checkNetworkConnected() {
    try {
        await Promise.race([
            dns.lookup("dns.google"),
            new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2500))
        ]);
        return true;
    } catch {
        return false;
    }
}

async function getSystemStatus(type) {
    try {
        if (type === "cpu") {
            const cpu = await si.currentLoad();
            return `CPU usage is ${cpu.currentLoad.toFixed(1)} percent.`;
        }

        if (type === "ram") {
            const memory = await si.mem();
            const usedGB = (memory.active / 1024 ** 3).toFixed(1);
            const totalGB = (memory.total / 1024 ** 3).toFixed(1);
            const percentage = ((memory.active / memory.total) * 100).toFixed(1);
            return `RAM usage is ${percentage} percent, ${usedGB} GB of ${totalGB} GB used.`;
        }

        if (type === "battery") {
            const battery = await si.battery();
            if (!battery.hasBattery) {
                return "Your PC does not have a battery.";
            }
            return `Battery is at ${battery.percent} percent and is currently ${
                battery.isCharging ? "charging" : "not charging"
            }.`;
        }

        if (type === "disk") {
            const disks = await si.fsSize();
            if (!disks.length) {
                return "I couldn't read your disk information.";
            }
            return `Your main disk is ${disks[0].use.toFixed(1)} percent full.`;
        }

        if (type === "gpu") {
            const graphics = await si.graphics();
            const gpu = graphics.controllers?.[0];
            if (!gpu) {
                return "I couldn't detect a GPU.";
            }
            return `Your GPU is ${gpu.model || "detected"}.${
                Number.isFinite(Number(gpu.utilizationGpu))
                    ? ` GPU usage is ${Number(gpu.utilizationGpu).toFixed(1)} percent.`
                    : " GPU utilization is not available."
            }`;
        }

        if (type === "system") {
            const [cpu, memory, battery, online] = await Promise.all([
                si.currentLoad(),
                si.mem(),
                si.battery(),
                checkNetworkConnected()
            ]);

            const ramPercent = ((memory.active / memory.total) * 100).toFixed(1);
            let result =
                `CPU ${cpu.currentLoad.toFixed(1)} percent. ` +
                `RAM ${ramPercent} percent. ` +
                `Network ${online ? "Connected" : "Offline"}.`;

            if (battery.hasBattery) {
                result += ` Battery ${battery.percent} percent${
                    battery.isCharging ? " and charging." : "."
                }`;
            }

            return result;
        }

        return null;
    } catch (error) {
        console.error("System information error:", error);
        return "I couldn't read the system information.";
    }
}

// =========================
// PC & WORKSPACE COMMAND HANDLER
// =========================

async function handlePCCommand(message) {
    const lower = message.toLowerCase().trim();

    // VS CODE WORKSPACE BRIDGE COMMANDS
    if (
        lower.includes("list workspace files") ||
        lower.includes("show workspace files") ||
        lower.includes("show project files") ||
        lower.includes("workspace files")
    ) {
        const files = listWorkspaceEntries("");
        return files.length
            ? `Workspace (${getWorkspaceRoot()}):\n` + files.join("\n")
            : `Workspace (${getWorkspaceRoot()}) is empty.`;
    }

    if (
        lower.includes("open in vscode") ||
        lower.includes("open in vs code") ||
        lower.includes("open workspace in vscode") ||
        lower.includes("open workspace in vs code")
    ) {
        return openInVSCode("");
    }

    const readMatch = message.match(/^(?:read|inspect|show)\s+(?:workspace\s+)?file\s+(.+)$/i);
    if (readMatch && readMatch[1]) {
        try {
            const rel = readMatch[1].trim().replace(/^["']|["']$/g, "");
            const fullPath = resolveSafeWorkspacePath(rel);
            if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
                return `File "${rel}" was not found in the workspace.`;
            }
            const content = fs.readFileSync(fullPath, "utf8").slice(0, 6000);
            return `File: ${rel}\n\n${content}`;
        } catch (err) {
            return `Workspace read error: ${err.message}`;
        }
    }

    // GAMING MODE
    if (
        lower.includes("gaming mode") ||
        lower.includes("game mode") ||
        lower.includes("start gaming") ||
        lower.includes("launch my games")
    ) {
        return activateMode("gaming");
    }

    // EDITING MODE
    if (
        lower.includes("editing mode") ||
        lower.includes("edit mode") ||
        lower.includes("start editing") ||
        lower.includes("prepare my editing setup")
    ) {
        return activateMode("editing");
    }

    // CODING MODE
    if (
        lower.includes("coding mode") ||
        lower.includes("start coding mode") ||
        lower.includes("prepare my coding setup") ||
        lower.includes("set up my coding environment") ||
        lower.includes("open everything for coding")
    ) {
        return activateMode("coding");
    }

    // MULTI-ACTION: PREPARE WRITING SETUP
    if (
        lower.includes("prepare my writing setup") ||
        lower.includes("set up for writing")
    ) {
        openApp("notepad.exe");
        return "Opening Notepad. Your writing setup is ready.";
    }

    // SMART NATURAL-LANGUAGE COMMANDS
    if (
        lower.includes("let's do some coding") ||
        lower.includes("lets do some coding") ||
        lower.includes("i want to code") ||
        lower.includes("let me code") ||
        lower.includes("start coding")
    ) {
        return openInVSCode("");
    }

    if (
        lower.includes("i want to play a game") ||
        lower.includes("let's play a game") ||
        lower.includes("lets play a game") ||
        lower.includes("i want to game")
    ) {
        shell.openExternal("steam://open/main");
        return "Opening Steam. Game time.";
    }

    if (
        lower.includes("i need to write something") ||
        lower.includes("let me write") ||
        lower.includes("start writing") ||
        lower.includes("open a writing app")
    ) {
        openApp("notepad.exe");
        return "Opening Notepad. Ready to write.";
    }

    if (
        lower.includes("how is my pc doing") ||
        lower.includes("how is my computer doing") ||
        lower.includes("check my pc") ||
        lower.includes("give me a pc report") ||
        lower.includes("how is my system")
    ) {
        return getSystemStatus("system");
    }

    if (
        lower.includes("make it quieter") ||
        lower.includes("lower the sound") ||
        lower.includes("reduce the volume") ||
        lower.includes("turn it down")
    ) {
        return changeVolume("down");
    }

    if (
        lower.includes("make it louder") ||
        lower.includes("increase the sound") ||
        lower.includes("turn it up")
    ) {
        return changeVolume("up");
    }

    // MEMORY COMMANDS
    // Memory questions are handled by account recall.

    if (
        lower.includes("cpu usage") ||
        lower.includes("cpu status") ||
        lower.includes("how much cpu") ||
        lower.includes("processor usage")
    ) {
        return getSystemStatus("cpu");
    }

    if (
        lower.includes("ram usage") ||
        lower.includes("memory usage") ||
        lower.includes("ram status") ||
        lower.includes("how much ram")
    ) {
        return getSystemStatus("ram");
    }

    if (
        lower.includes("battery") ||
        lower.includes("battery status") ||
        lower.includes("battery percentage")
    ) {
        return getSystemStatus("battery");
    }

    if (
        lower.includes("disk usage") ||
        lower.includes("disk space") ||
        lower.includes("storage usage") ||
        lower.includes("how much storage")
    ) {
        return getSystemStatus("disk");
    }

    if (
        lower.includes("gpu usage") ||
        lower.includes("gpu status") ||
        lower.includes("graphics card")
    ) {
        return getSystemStatus("gpu");
    }

    if (
        lower.includes("system status") ||
        lower.includes("pc status") ||
        lower.includes("computer status") ||
        lower.includes("system information")
    ) {
        return getSystemStatus("system");
    }

    if (
        lower.includes("open notepad") ||
        lower.includes("open notes") ||
        lower.includes("open notebook") ||
        lower.includes("i need to write") ||
        lower.includes("i want to write")
    ) {
        openApp("notepad.exe");
        return "Opening Notepad";
    }

    if (
        lower.includes("open calculator") ||
        lower.includes("open calc")
    ) {
        openApp("calc.exe");
        return "Opening Calculator";
    }

    if (
        lower.includes("open file explorer") ||
        lower.includes("open explorer") ||
        lower.includes("show my files") ||
        lower.includes("open my files")
    ) {
        openApp("explorer.exe");
        return "Opening File Explorer";
    }

    if (
        lower.includes("open vs code") ||
        lower.includes("open vscode") ||
        lower.includes("open code editor") ||
        lower.includes("open my code editor")
    ) {
        return openInVSCode("");
    }

    if (
        lower.includes("open chrome") ||
        lower === "chrome" ||
        lower.includes("open browser") ||
        lower.includes("my browser")
    ) {
        openApp("chrome");
        return "Opening Chrome";
    }

    if (
        lower.includes("open steam") ||
        lower.includes("start steam") ||
        lower.includes("i want to play") ||
        lower.includes("play something")
    ) {
        shell.openExternal("steam://open/main");
        return "Opening Steam";
    }

    if (
        lower === "open google" ||
        lower.includes("open google website")
    ) {
        shell.openExternal("https://www.google.com");
        return "Opening Google";
    }

    if (
        lower.includes("open youtube") ||
        lower === "youtube"
    ) {
        shell.openExternal("https://www.youtube.com");
        return "Opening YouTube";
    }

    if (
        lower.includes("volume up") ||
        lower.includes("increase volume") ||
        lower.includes("turn the volume up") ||
        lower.includes("make volume louder")
    ) {
        return changeVolume("up");
    }

    if (
        lower.includes("volume down") ||
        lower.includes("decrease volume") ||
        lower.includes("turn the volume down") ||
        lower.includes("make volume lower")
    ) {
        return changeVolume("down");
    }

    if (lower.includes("mute")) {
        return changeVolume("mute");
    }

    if (
        lower.includes("brightness up") ||
        lower.includes("increase brightness") ||
        lower.includes("turn brightness up")
    ) {
        return changeBrightness("up");
    }

    if (
        lower.includes("brightness down") ||
        lower.includes("decrease brightness") ||
        lower.includes("turn brightness down")
    ) {
        return changeBrightness("down");
    }

    if (
        lower.includes("play music") ||
        lower.includes("pause music") ||
        lower.includes("play pause") ||
        lower.includes("pause the music")
    ) {
        return mediaControl("playpause");
    }

    if (
        lower.includes("next song") ||
        lower.includes("next track") ||
        lower.includes("skip song")
    ) {
        return mediaControl("next");
    }

    if (
        lower.includes("previous song") ||
        lower.includes("previous track") ||
        lower.includes("go back song")
    ) {
        return mediaControl("previous");
    }

    if (
        lower.includes("lock my pc") ||
        lower.includes("lock the pc") ||
        lower === "lock computer" ||
        lower.includes("lock my computer")
    ) {
        spawn(
            "rundll32.exe",
            ["user32.dll,LockWorkStation"],
            {
                detached: true,
                stdio: "ignore",
                windowsHide: true
            }
        ).unref();
        return "Locking your PC";
    }

    if (
        lower.includes("open settings") ||
        lower.includes("open windows settings")
    ) {
        shell.openExternal("ms-settings:");
        return "Opening Windows Settings";
    }

    return null;
}

// =========================
// LIVE RUNTIME AI CONFIG
// =========================

const runtimeConfig = {
    provider: "gemini",
    backup: "ollama",
    geminiModel: (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim(),
    imageModel: (process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-lite-image").trim(),
    ollamaModel: "qwen2.5:7b",
    theme: "cyber-cyan",
    coreAnimation: "orbital",
    workspacePath: path.resolve(__dirname, "../..")
};

ipcMain.handle("jarvis-get-config", () => {
    return { ...runtimeConfig };
});

ipcMain.handle("jarvis-set-config", (event, partial) => {
    if (partial && typeof partial === "object") {
        if (partial.provider) runtimeConfig.provider = String(partial.provider);
        if (partial.backup) runtimeConfig.backup = String(partial.backup);
        if (partial.geminiModel) runtimeConfig.geminiModel = String(partial.geminiModel);
        if (partial.imageModel) runtimeConfig.imageModel = String(partial.imageModel);
        if (partial.ollamaModel) runtimeConfig.ollamaModel = String(partial.ollamaModel);
        if (partial.theme) runtimeConfig.theme = String(partial.theme);
        if (partial.coreAnimation) runtimeConfig.coreAnimation = String(partial.coreAnimation);
        if (partial.workspacePath) runtimeConfig.workspacePath = String(partial.workspacePath);
    }
    console.log("[CONFIG] Updated runtime AI config:", runtimeConfig);
    return { ...runtimeConfig };
});

// =========================
// MODE DETECTORS (IMAGE GEN, SEARCH GROUNDING, DEEP RESPONSE, STEP-BY-STEP CODE)
// =========================

function looksLikeImageGenerationRequest(message) {
    const text = String(message || "").trim();
    return (
        /^(?:please\s+)?(?:generate|create|draw|make|render|design)\s+(?:an?\s+)?(?:image|picture|photo|illustration|artwork|wallpaper|logo|diagram)\b/i.test(text) ||
        /\b(?:generate|create|draw|make)\s+(?:an?\s+)?(?:image|picture|photo|illustration|diagram)\s+(?:of|for|showing)\b/i.test(text)
    );
}

function looksLikeWebSearchRequest(message) {
    return /\b(search|google|latest|current|today|news|price of|weather in|score|who won|release date|update on|2026|trending|live)\b/i.test(
        String(message || "")
    );
}

function looksLikeDeepResponseRequest(message) {
    return /\b(deep dive|in detail|explain deeply|comprehensive|architecture|how does .+ work|why does|pros and cons|trade-offs|compare .+ and .+|break down)\b/i.test(
        String(message || "")
    );
}

function looksLikeCodeGenerationRequest(message) {
    return /\b(write code|generate code|code for|create a script|build a|implement|function in|program in|snippet for|step by step code|step-by-step code)\b/i.test(
        String(message || "")
    );
}

// =========================
// AI ROUTER (GEMINI PRIMARY + OLLAMA BACKUP)
// =========================

const sessionChats = new Map();
const pendingScreenshots = new Map();

const AI_RESPONSE_SCHEMA = {
    type: "object",
    properties: {
        reply: {
            type: "string",
            description: "The natural, helpful assistant response to the user."
        },
        extracted_memories: {
            type: "array",
            items: { type: "string" },
            description:
                "New personal facts revealed by the user in their latest message (name, city, preferences, projects) as concise third-person statements, or [] if none or already saved."
        }
    },
    required: ["reply", "extracted_memories"]
};

function looksLikePersonalInfo(message) {
    return /\b(my name is|i am|i'm|im|i like|i love|i hate|i live|i work|my favorite|call me)\b/i.test(
        String(message || "")
    );
}

function getChatHistory(chatId = "default") {
    const key = String(chatId || "default");
    if (!sessionChats.has(key)) {
        sessionChats.set(key, []);
    }
    return sessionChats.get(key);
}

function buildOtherSessionChatsContext(currentChatId, message = "") {
    if (!/\b(other chat|earlier chat|previous chat|another chat|other tab|previous tab)\b/i.test(message)) {
        return "";
    }

    const currentKey = String(currentChatId || "default");
    const summaries = [];

    for (const [key, messages] of sessionChats.entries()) {
        if (key === currentKey || !messages.length) continue;
        const recent = messages.slice(-4).map((m) =>
            `${m.role === "user" ? "User" : "NEXUS"}: ${m.content}`
        ).join("\n");
        summaries.push(`Earlier chat tab (${key}):\n${recent}`);
    }

    if (!summaries.length) {
        return "";
    }

    return "\n\nOther open session chats:\n" + summaries.join("\n---\n");
}

function buildSystemInstruction(currentChatId = "default", message = "", useJson = false) {
    const memoryContext = getIntelligentMemoryContext(
        message,
        runtimeConfig.provider
    );

    const otherChatsContext = "";

    let modeGuidance = "Answer the exact question directly with clean line breaks and numbered steps or bullets when helpful, without filler intros.";

    if (looksLikeCodeGenerationRequest(message)) {
        modeGuidance =
            "Provide step-by-step code generation: break the solution into clear numbered steps (Step 1, Step 2, Step 3...), explain what each step does concisely, and provide clean, complete, runnable code blocks.";
    } else if (looksLikeDeepResponseRequest(message)) {
        modeGuidance =
            "Provide a Gemini-style deep response: organize with clear section headers, explain underlying concepts and mechanics thoroughly, cover trade-offs or edge cases, and conclude with a concise practical takeaway.";
    }

    const memoryRule = useJson
        ? "Extract any new personal facts from the user's latest message into extracted_memories (concise third-person statements, or [] if none)."
        : "Answer in plain text directly.";

    return (
        "You are NEXUS, a direct personal desktop AI on Windows. " +
        modeGuidance + " " +
        "If the user replies 'next', 'ok next', 'continue', or 'more', immediately give the next stage of the active topic. " +
        "Use thread history and saved memories naturally. " +
        memoryRule + "\n\n" +
        memoryContext +
        otherChatsContext
    );
}

function commitTurnToHistory(chatId, userMessage, assistantReply) {
    const key = String(chatId || "default");
    const history = getChatHistory(key);

    history.push({ role: "user", content: userMessage });
    history.push({ role: "assistant", content: assistantReply });

    sessionChats.set(key, history.slice(-12));
}

function parseStructuredAIOutput(rawText) {
    const text = String(rawText || "").trim();
    if (!text) {
        return { reply: "", extractedMemories: [] };
    }

    try {
        const parsed = JSON.parse(text);
        const reply = typeof parsed?.reply === "string"
            ? parsed.reply.trim()
            : text;
        const extractedMemories = Array.isArray(parsed?.extracted_memories)
            ? parsed.extracted_memories.filter((item) => typeof item === "string" && item.trim())
            : [];
        return { reply, extractedMemories };
    } catch {
        return { reply: text, extractedMemories: [] };
    }
}

async function generateImageWithGemini(prompt, chatId = "default") {
    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) throw new Error("GEMINI_API_KEY is not configured in .env.");
    if (typeof GoogleGenAI !== "function") throw new Error("GoogleGenAI SDK constructor is unavailable.");

    const candidateModels = Array.from(
        new Set([
            runtimeConfig.imageModel,
            "gemini-3.1-flash-lite-image",
            "gemini-nano-banana-2.1",
            "gemini-3.1-flash-image",
            "gemini-2.5-flash-image"
        ].filter(Boolean))
    );

    const ai = new GoogleGenAI({ apiKey });
    let lastError = null;

    for (const imgModel of candidateModels) {
        try {
            console.log(`[IMAGE GEN] Trying model: ${imgModel}`);
            const response = await ai.models.generateContent({
                model: imgModel,
                contents: prompt,
                config: {
                    responseModalities: ["IMAGE", "TEXT"]
                }
            });

            const parts = response?.candidates?.[0]?.content?.parts || [];
            let savedPath = "";
            let dataUrl = "";
            let caption = "";

            fs.mkdirSync(GENERATED_IMAGES_DIR, { recursive: true });

            for (const part of parts) {
                if (part.text) {
                    caption += part.text.trim() + "\n";
                }
                if (part.inlineData && part.inlineData.data) {
                    const mimeType = part.inlineData.mimeType || "image/png";
                    const ext = mimeType.includes("jpeg") || mimeType.includes("jpg") ? "jpg" : "png";
                    const fileName = `jarvis_${Date.now()}.${ext}`;
                    savedPath = path.join(GENERATED_IMAGES_DIR, fileName);
                    const buffer = Buffer.from(part.inlineData.data, "base64");
                    fs.writeFileSync(savedPath, buffer);
                    dataUrl = `data:${mimeType};base64,${part.inlineData.data}`;
                }
            }

            if (dataUrl) {
                const summaryText = `${caption.trim() || `Generated with ${imgModel}`}\nSaved to: ${savedPath}`;
                commitTurnToHistory(chatId, `[Image Generation] ${prompt}`, summaryText);
                return {
                    text: summaryText,
                    imageDataUrl: dataUrl,
                    savedPath
                };
            }

            lastError = new Error(`${imgModel} returned text only without image data.`);
        } catch (err) {
            console.error(`[IMAGE GEN] ${imgModel} failed:`, err.message);
            lastError = err;
        }
    }

    throw new Error(`Image generation failed: ${lastError?.message || "No image model succeeded."}`);
}

function formatGroundingCitations(response) {
    const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const seen = new Set();
    const sources = [];

    for (const chunk of chunks) {
        const uri = chunk?.web?.uri;
        const title = chunk?.web?.title || uri;
        if (uri && !seen.has(uri)) {
            seen.add(uri);
            sources.push(`• ${title} — ${uri}`);
        }
    }

    if (!sources.length) return "";
    return "\n\nSources (Google Search Grounding):\n" + sources.slice(0, 5).join("\n");
}

async function askGeminiWithPendingScreenshot(message, chatId, base64Jpeg) {
    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    const model = (runtimeConfig.geminiModel || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();

    if (!apiKey) throw new Error("GEMINI_API_KEY is not configured in .env.");
    if (typeof GoogleGenAI !== "function") throw new Error("GoogleGenAI SDK constructor is unavailable.");

    const history = getChatHistory(chatId);
    const ai = new GoogleGenAI({ apiKey });

    const contents = [
        ...history.map((item) => ({
            role: item.role === "assistant" ? "model" : "user",
            parts: [{ text: item.content }]
        })),
        {
            role: "user",
            parts: [
                { text: message },
                {
                    inlineData: {
                        mimeType: "image/jpeg",
                        data: base64Jpeg
                    }
                }
            ]
        }
    ];

    const config = {
        systemInstruction: buildSystemInstruction(chatId, message, false)
    };

    if (looksLikeWebSearchRequest(message)) {
        config.tools = [{ googleSearch: {} }];
    }

    const response = await ai.models.generateContent({
        model,
        contents,
        config
    });

    const baseReply = String(response?.text || "").trim();
    if (!baseReply) throw new Error("Empty response returned from Gemini.");
    const reply = baseReply + formatGroundingCitations(response);
    commitTurnToHistory(chatId, `[Regarding captured screenshot] ${message}`, reply);
    return reply;
}

async function askGemini(message, chatId = "default") {
    const key = String(chatId || "default");
    if (pendingScreenshots.has(key)) {
        const base64Jpeg = pendingScreenshots.get(key);
        pendingScreenshots.delete(key);
        return await askGeminiWithPendingScreenshot(message, key, base64Jpeg);
    }

    if (looksLikeImageGenerationRequest(message)) {
        return await generateImageWithGemini(message, key);
    }

    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    const model = (runtimeConfig.geminiModel || process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();

    if (!apiKey) throw new Error("GEMINI_API_KEY is not configured in .env.");
    if (!model) throw new Error("GEMINI_MODEL is not configured.");
    if (typeof GoogleGenAI !== "function") throw new Error("GoogleGenAI SDK constructor is unavailable.");

    const history = getChatHistory(chatId);
    const useSearchGrounding = looksLikeWebSearchRequest(message);
    const extractMemoryMode = false;

    const ai = new GoogleGenAI({ apiKey });

    const contents = [
        ...history.map((item) => ({
            role: item.role === "assistant" ? "model" : "user",
            parts: [{ text: item.content }]
        })),
        {
            role: "user",
            parts: [{ text: message }]
        }
    ];

    const config = {
        systemInstruction: buildSystemInstruction(chatId, message, extractMemoryMode)
    };

    if (useSearchGrounding) {
        config.tools = [{ googleSearch: {} }];
    } else if (extractMemoryMode) {
        config.responseMimeType = "application/json";
        config.responseSchema = AI_RESPONSE_SCHEMA;
    }

    const response = await ai.models.generateContent({
        model,
        contents,
        config
    });

    if (extractMemoryMode) {
        const { reply, extractedMemories } = parseStructuredAIOutput(response?.text);
        if (!reply) throw new Error("Empty response returned from Gemini.");
        for (const fact of extractedMemories) {
            saveMemoryQuiet(fact);
        }
        commitTurnToHistory(chatId, message, reply);
        return reply;
    }

    const baseReply = String(response?.text || "").trim();
    if (!baseReply) throw new Error("Empty response returned from Gemini.");
    const reply = useSearchGrounding ? baseReply + formatGroundingCitations(response) : baseReply;
    commitTurnToHistory(chatId, message, reply);
    return reply;
}

async function askOllama(message, chatId = "default") {
    const history = getChatHistory(chatId);
    const extractMemoryMode = false;

    const messagesToSend = [
        {
            role: "system",
            content: buildSystemInstruction(chatId, message, extractMemoryMode)
        },
        ...history,
        {
            role: "user",
            content: message
        }
    ];

    const body = {
        model: runtimeConfig.ollamaModel || "qwen2.5:7b",
        messages: messagesToSend,
        stream: false,
        keep_alive: "30m"
    };

    if (extractMemoryMode) {
        body.format = AI_RESPONSE_SCHEMA;
    }

    const response = await fetch("http://127.0.0.1:11434/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45000)
    });

    if (!response.ok) {
        throw new Error(`Ollama returned HTTP ${response.status}`);
    }

    const data = await response.json();
    const raw = data?.message?.content;
    if (!raw) throw new Error("Invalid response from Ollama");

    if (extractMemoryMode) {
        const { reply, extractedMemories } = parseStructuredAIOutput(raw);
        if (!reply) throw new Error("Empty response returned from Ollama.");
        for (const fact of extractedMemories) {
            saveMemoryQuiet(fact);
        }
        commitTurnToHistory(chatId, message, reply);
        return reply;
    }

    const reply = String(raw).trim();
    if (!reply) throw new Error("Empty response returned from Ollama.");
    commitTurnToHistory(chatId, message, reply);
    return reply;
}

async function askAI(message, chatId = "default") {
    const key = String(chatId || "default");

    const localHistoryRequest = memoryRequestContext.getStore()?.localHistory === true;
    const primary = localHistoryRequest ? "ollama" : runtimeConfig.provider;
    const backup = localHistoryRequest ? "none" : runtimeConfig.backup;

    // Preserve specialized features.
    if (
        pendingScreenshots.has(key) ||
        looksLikeImageGenerationRequest(message) ||
        looksLikeWebSearchRequest(message)
    ) {
        if (primary !== "gemini") {
            return "This feature currently requires Gemini. Select Gemini in Settings before continuing.";
        }

        return await askLegacyAI(message, key);
    }

    const recallState = memoryRequestContext.getStore();

    const directAnswer =
        await nexusAccountRecall.answerDirectQuestion(
            message,
            recallState,
            nexusAccountMemory.getMemoryRevision
        );

    if (directAnswer !== null) {
        return directAnswer;
    }

    const memoryContext = primary === "ollama"
        ? await nexusAccountRecall.buildContext(
            message,
            recallState,
            nexusAccountMemory.getMemoryRevision
        )
        : "";

    const sendChat = primary === "ollama"
        ? request => {

            const safeContext =
                nexusAccountRecall.canRecall(
                    recallState,
                    nexusAccountMemory.getMemoryRevision
                )
                ? memoryContext
                : "";

            return universalAI.chat({
                ...request,
                allowFallback: false,
                systemInstruction: [
                    "You are NEXUS, a helpful Windows desktop assistant.",
                    "Use personal information explicitly stated by the user in the current conversation or supplied in saved memory context.",
                    "Never invent personal facts or treat earlier assistant claims as proof.",
                    "If personal information is unavailable, say that you do not know it.",
                    "Answer clearly and accurately.",
                    "Never claim to have performed an action unless it actually occurred.",
                    safeContext
                ].filter(Boolean).join("\n\n")
            });
        }
        : universalAI.chat.bind(universalAI);

    universalAI.configure({
        primary,
        backup
    });

    const models = {
        gemini: runtimeConfig.geminiModel,
        ollama: runtimeConfig.ollamaModel,
        openai: process.env.OPENAI_MODEL,
        claude: process.env.CLAUDE_MODEL,
        deepseek: process.env.DEEPSEEK_MODEL,
        groq: process.env.GROQ_MODEL
    };

    // Do not automatically transfer local conversations
    // or saved memories to another cloud provider.
    const allowFallback =
        backup === "ollama" &&
        primary !== "ollama";

    const result = await sendChat({
        message,
        history: getChatHistory(key),
        systemInstruction: buildSystemInstruction(
            key,
            message,
            false
        ),
        models,
        allowFallback
    });

    commitTurnToHistory(
        key,
        message,
        result.answer
    );

    console.log(
        `[NEXUS AI] Provider: ${result.provider} | ` +
        `Model: ${result.model} | ` +
        `Time: ${result.totalResponseTime}ms | ` +
        `Fallback: ${result.fallbackUsed}`
    );

    scheduleIntelligentMemory(message);

    return result.answer;
}

async function askLegacyAI(message, chatId = "default") {
    if (looksLikeImageGenerationRequest(message)) {
        return await generateImageWithGemini(message, chatId);
    }

    const primaryFn = runtimeConfig.provider === "ollama" ? askOllama : askGemini;
    const backupFn =
        runtimeConfig.backup === "none"
            ? null
            : runtimeConfig.backup === "gemini"
            ? askGemini
            : askOllama;

    try {
        return await primaryFn(message, chatId);
    } catch (primaryError) {
        console.error("Primary AI failed:", primaryError);

        if (!backupFn || backupFn === primaryFn) {
            throw new Error(`Primary AI (${runtimeConfig.provider}) failed: ${primaryError.message}`);
        }

        try {
            return await backupFn(message, chatId);
        } catch (backupError) {
            console.error("Backup AI failed:", backupError);
            throw new Error("Both primary and backup AI providers are currently unavailable.");
        }
    }
}

// =========================
// VISION AI (SCREENSHOT CAPTURE + PROMPT FOR USER INTENT)
// =========================

async function capturePrimaryScreenBase64() {
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.size;

    const wasVisible = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible();
    if (wasVisible) {
        mainWindow.minimize();
        await new Promise((r) => setTimeout(r, 260));
    }

    try {
        const sources = await desktopCapturer.getSources({
            types: ["screen"],
            thumbnailSize: {
                width: Math.min(width, 1600),
                height: Math.min(height, 900)
            }
        });

        const primarySource =
            sources.find((s) => String(s.display_id) === String(primaryDisplay.id)) ||
            sources[0];

        if (!primarySource || primarySource.thumbnail.isEmpty()) {
            throw new Error("Could not capture screen image.");
        }

        const jpegBuffer = primarySource.thumbnail.toJPEG(82);
        return jpegBuffer.toString("base64");
    } finally {
        if (wasVisible && mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.restore();
            mainWindow.focus();
        }
    }
}

const nexusChatGuard = require("../auth/chatGuard");
const nexusAuthSession = require("../auth/session");

function guardedChatHandler(handler) {
    return async (event, ...args) => {

        let request = null;

        try {
            if (
                !mainWindow ||
                mainWindow.isDestroyed() ||
                event.sender !== mainWindow.webContents ||
                event.senderFrame !== mainWindow.webContents.mainFrame ||
                event.senderFrame.url !== require("url").pathToFileURL(
                    path.resolve(__dirname, "../../app/renderer/index.html")
                ).href
            ) {
                throw new Error("Unauthorized chat request.");
            }

            await nexusAuthSession.ready();

            request = nexusChatGuard.beginRequest();

            let memoryAccount = null;

            try {
                memoryAccount = nexusMemorySync.captureSession();
            } catch {
                // Guest session.
            }

            const memoryContext = Object.freeze({
                account: memoryAccount,
                revision: nexusAccountMemory.getMemoryRevision()
            });

            const result = await memoryRequestContext.run(
                memoryContext,
                () => handler(event, ...args)
            );

            request.assertValid();

            return result;

        } catch (error) {

            return {
                success: false,
                error: error.message
            };

        } finally {

            if (request) {
                request.finish();
            }
        }
    };
}

ipcMain.handle("jarvis-vision-chat", guardedChatHandler(async (event, payload) => {
    try {
        const chatId = String(payload?.chatId || "home-main");
        const base64Jpeg = await capturePrimaryScreenBase64();
        pendingScreenshots.set(chatId, base64Jpeg);

        const promptQuestion =
            "Screenshot captured. What should I tell you, or what are you looking for from this screenshot?";

        commitTurnToHistory(chatId, "[Clicked Screenshot]", promptQuestion);

        return {
            success: true,
            answer: promptQuestion
        };
    } catch (error) {
        console.error("VISION AI ERROR:", error);
        return { success: false, error: "VISION AI ERROR: " + error.message };
    }
}));

// =========================
// IPC - CHAT
// =========================

// NEXUS_PERSISTENT_CHAT_HISTORY
const nexusChatHistory = require("../cloud/chats");
let activeChatHistoryView = null;
const protectedChatIds = new Set();
const unconfirmedChatIds = new Set();

function historyAccount(payload) {
    const view = activeChatHistoryView;
    const current = memoryRequestContext.getStore()?.account;
    if (!view || payload?.token !== view.token || !current ||
        view.account.uid !== current.uid ||
        view.account.generation !== current.generation) {
        throw new Error("Chat history session expired. Refresh history.");
    }
    nexusMemorySync.assertSession(view.account);
    return view.account;
}

ipcMain.handle("nexus-chats-status", guardedChatHandler(async () => {
    const account = memoryRequestContext.getStore()?.account;
    if (!account) {
        activeChatHistoryView = null;
        return { success: true, signedIn: false, enabled: false };
    }
    const enabled = await nexusChatHistory.getEnabled(account);
    nexusMemorySync.assertSession(account);
    activeChatHistoryView = {
        account,
        token: require("node:crypto").randomUUID()
    };
    return { success: true, signedIn: true, enabled, token: activeChatHistoryView.token };
}));

ipcMain.handle("nexus-chats-enable", guardedChatHandler(async (event, payload) => {
    const account = historyAccount(payload);
    if (typeof payload.enabled !== "boolean" ||
        (payload.enabled && payload.confirmed !== true)) {
        throw new Error("Confirmation required to enable chat saving.");
    }
    const enabled = await nexusChatHistory.setEnabled(account, payload.enabled);
    return { success: true, enabled };
}));

ipcMain.handle("nexus-chats-list", guardedChatHandler(async (event, payload) => {
    const account = historyAccount(payload);
    return { success: true, chats: await nexusChatHistory.list(account) };
}));

ipcMain.handle("nexus-chats-load", guardedChatHandler(async (event, payload) => {
    const account = historyAccount(payload);
    const state = await nexusChatHistory.load(account, payload.id);
    if (!state.exists) throw new Error("Conversation not found.");
    protectedChatIds.add(payload.id);
    unconfirmedChatIds.delete(payload.id);
    // The transcript is displayed in the trusted renderer.
    // AI context is restored only by guardedPersistentChatHandler.
    return { success: true, messages: state.messages };
}));

ipcMain.handle("nexus-chats-rename", guardedChatHandler(async (event, payload) => {
    await nexusChatHistory.rename(historyAccount(payload), payload.id, payload.title);
    return { success: true };
}));

ipcMain.handle("nexus-chats-delete", guardedChatHandler(async (event, payload) => {
    const account = historyAccount(payload);
    if (payload.confirmed !== true) throw new Error("Confirm deletion first.");
    await nexusChatHistory.remove(account, payload.id);
    sessionChats.delete(payload.id);
    pendingScreenshots.delete(payload.id);
    protectedChatIds.add(payload.id);
    unconfirmedChatIds.delete(payload.id);
    return { success: true };
}));

function guardedPersistentChatHandler(handler) {
    return guardedChatHandler(async (event, payload, legacyChatId) => {
        const id = typeof payload === "object" && payload !== null
            ? String(payload.chatId || "default")
            : String(legacyChatId || "default");

        const expectedHistory = payload?.historyEnabled === true;
        if (!expectedHistory) {
            if (payload?.resumeSaved === true || protectedChatIds.has(id)) {
                throw new Error("Enable chat saving to continue this conversation, or start a new temporary chat.");
            }
            return handler(event, payload, legacyChatId);
        }

        const account = historyAccount({ token: payload.historyToken });
        nexusChatHistory.assertId(id);

        if (runtimeConfig.provider !== "ollama") {
            throw new Error("Select Ollama to continue a saved conversation.");
        }
        const text = typeof payload.message === "string" ? payload.message.trim() : "";
        if (!text) throw new Error("No message received.");
        if (unconfirmedChatIds.has(id)) {
            throw new Error("The previous save was not confirmed. Reopen the saved conversation or start a new chat.");
        }
        if (!(await nexusChatHistory.getEnabled(account))) {
            throw new Error("Chat saving is disabled on this account. Refresh chat history.");
        }
        const state = await nexusChatHistory.load(account, id, true);
        if (!state.exists && payload.resumeSaved === true) {
            throw new Error("Conversation no longer exists.");
        }

        nexusMemorySync.assertSession(account);
        protectedChatIds.add(id);
        sessionChats.set(id, state.messages.slice(-12));

        // Keep recalled chat context confined to the local Ollama route,
        // even if the provider selection changes while this request runs.
        const requestContext = Object.freeze({
            ...memoryRequestContext.getStore(),
            localHistory: true
        });
        const hadScreenCapture = pendingScreenshots.has(id);
        const result = await memoryRequestContext.run(
            requestContext,
            () => handler(event, payload, legacyChatId)
        );
        nexusMemorySync.assertSession(account);

        if (!result?.success) return result;
        if (hadScreenCapture || result.imageDataUrl || typeof result.answer !== "string") {
            return { ...result, historySaved: false, historyNotice: "This turn is excluded from text chat history." };
        }
        try {
            await nexusChatHistory.append(account, id, state.next, text, result.answer);
            console.log("[NEXUS CHAT] Text turn saved to Firestore.");
            return { ...result, historySaved: true };
        } catch (error) {
            console.warn("[NEXUS CHAT] Cloud save not confirmed:", error.code || error.name);
            unconfirmedChatIds.add(id);
            return { ...result, historySaved: false,
                historyNotice: "Cloud save was not confirmed. Reopen this chat or start a new one." };
        }
    });
}


ipcMain.handle("jarvis-chat", guardedPersistentChatHandler(async (event, payload, legacyChatId) => {

    // NEXUS_ACCOUNT_RECALL_PRIORITY

    const recallMessage =
        typeof payload === "string"
            ? payload
            : payload?.message;

    if (typeof recallMessage === "string") {

        const accountMemoryAnswer =
            await nexusAccountRecall.answerDirectQuestion(
                recallMessage,
                memoryRequestContext.getStore(),
                nexusAccountMemory.getMemoryRevision
            );

        if (accountMemoryAnswer !== null) {
            return {
                success: true,
                answer: accountMemoryAnswer
            };
        }
    }

    try {
        let message = "";
        let chatId = "default";

        if (typeof payload === "string") {
            message = payload;
            if (legacyChatId) {
                chatId = String(legacyChatId);
            }
        } else if (payload && typeof payload === "object") {
            message = typeof payload.message === "string" ? payload.message : "";
            if (payload.chatId) {
                chatId = String(payload.chatId);
            }
        }

        if (!message.trim()) {
            return {
                success: false,
                error: "No command received."
            };
        }

        const pcResponse = await handlePCCommand(message);

        if (pcResponse) {
            return {
                success: true,
                answer: pcResponse
            };
        }

        const aiResult = await askAI(message, chatId);

        if (aiResult && typeof aiResult === "object" && aiResult.imageDataUrl) {
            return {
                success: true,
                answer: aiResult.text,
                imageDataUrl: aiResult.imageDataUrl,
                savedPath: aiResult.savedPath
            };
        }

        return {
            success: true,
            answer: aiResult
        };

    } catch (error) {
        console.error("NEXUS ERROR:", error);

        return {
            success: false,
            error: "NEXUS ERROR: " + error.message
        };
    }
}));

// =========================
// Voice recognition has been removed from NEXUS.

let systemStatusCache = {
    success: false,
    cpu: null,
    ram: null,
    gpu: null,
    disk: null,
    battery: null,
    charging: false,
    networkConnected: false
};

let systemStatusRefreshInProgress = false;
let lastSystemStatusRefresh = 0;

async function refreshSystemStatus() {
    if (systemStatusRefreshInProgress) {
        return;
    }

    systemStatusRefreshInProgress = true;

    try {
        const [cpuResult, memoryResult, netResult] = await Promise.allSettled([
            si.currentLoad(),
            si.mem(),
            checkNetworkConnected()
        ]);

        const next = {
            ...systemStatusCache,
            success: true
        };

        if (cpuResult.status === "fulfilled") {
            next.cpu = Number(
                cpuResult.value.currentLoad.toFixed(1)
            );
        }

        if (memoryResult.status === "fulfilled") {
            const memory = memoryResult.value;

            next.ram = Number(
                ((memory.active / memory.total) * 100).toFixed(1)
            );
        }

        if (netResult.status === "fulfilled") {
            next.networkConnected = Boolean(netResult.value);
        }

        const optional = await Promise.allSettled([
            si.graphics(),
            si.fsSize(),
            si.battery()
        ]);

        if (optional[0].status === "fulfilled") {
            const gpu = optional[0].value.controllers?.[0];

            next.gpu =
                gpu && Number.isFinite(Number(gpu.utilizationGpu))
                    ? Number(gpu.utilizationGpu.toFixed(1))
                    : null;

        } else {
            next.gpu = null;
        }

        if (optional[1].status === "fulfilled") {
            const disk = optional[1].value?.[0];

            next.disk =
                disk && Number.isFinite(Number(disk.use))
                    ? Number(disk.use.toFixed(1))
                    : null;

        } else {
            next.disk = null;
        }

        if (optional[2].status === "fulfilled") {
            const battery = optional[2].value;

            next.battery = battery?.hasBattery
                ? battery.percent
                : null;

            next.charging = battery?.hasBattery
                ? Boolean(battery.isCharging)
                : false;

        } else {
            next.battery = null;
            next.charging = false;
        }

        systemStatusCache = next;
        lastSystemStatusRefresh = Date.now();

    } catch (error) {
        console.error("LIVE SYSTEM MONITOR ERROR:", error);

        systemStatusCache = {
            ...systemStatusCache,
            success: false
        };

    } finally {
        systemStatusRefreshInProgress = false;
    }
}

ipcMain.handle("jarvis-system-status", async () => {
    if (systemStatusCache.success) {
        const cached = {
            ...systemStatusCache
        };

        if (
            Date.now() - lastSystemStatusRefresh > 15000 &&
            !systemStatusRefreshInProgress
        ) {
            refreshSystemStatus().catch((error) => {
                console.error(
                    "Background monitor refresh error:",
                    error
                );
            });
        }

        return cached;
    }

    await refreshSystemStatus();

    return {
        ...systemStatusCache
    };
});

// =========================

// ======================================
// NEXUS SERVICE INITIALIZATION
// ======================================

let jarvisInitialized = false;
let systemMonitorInterval = null;

function setMainWindow(window) {
    if (!window || window.isDestroyed()) {
        mainWindow = null;
        return;
    }

    mainWindow = window;
}

function initializeJarvis(options = {}) {
    if (options.mainWindow) {
        setMainWindow(options.mainWindow);
    }

    if (jarvisInitialized) {
        return true;
    }

    jarvisInitialized = true;

    ensureMemoryFile();

    // Start Ollama if needed. NEXUS will never forcibly stop it.
    fetch("http://127.0.0.1:11434/api/tags", {
        signal: AbortSignal.timeout(3000)
    }).then(response => {
        if (!response.ok) throw new Error("Ollama unavailable");
        console.log("[NEXUS] Existing Ollama server detected.");
    }).catch(() => {
        startOllama();
    });

    refreshSystemStatus().catch(error => {
        console.error("Initial system monitor error:", error);
    });

    systemMonitorInterval = setInterval(() => {

        if (
            !mainWindow ||
            mainWindow.isDestroyed() ||
            mainWindow.isMinimized()
        ) {
            return;
        }

        refreshSystemStatus().catch(error => {
            console.error(
                "System monitor refresh error:",
                error
            );
        });

    }, 15000);

    console.log("[NEXUS] Initialized inside NEXUS.");

    return true;
}


function resetAccountChats() {
    activeChatHistoryView = null;
    protectedChatIds.clear();
    unconfirmedChatIds.clear();

    sessionChats.clear();
    pendingScreenshots.clear();

    console.log("[NEXUS CHAT] Temporary account data cleared.");
}

module.exports = {
    initializeJarvis,
    setMainWindow,
    resetAccountChats
};