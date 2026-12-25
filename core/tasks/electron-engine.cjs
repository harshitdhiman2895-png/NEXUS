"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createEngine } = require("./engine.cjs");
const { getDesktopActions, resolveCheckFile } = require("./desktop.cjs");
const { getResearchActions } = require("./research.cjs");

const CHECK_FILES = Object.freeze({
    engine: "core/tasks/engine.cjs",
    desktop: "core/tasks/desktop.cjs",
    preload: "app/preload/preload.js",
    backend: "core/jarvis/main.js"
});

function devNodeExecutable() {
    if (!process.versions.electron) return process.execPath;
    // Development stage: use the installed Node executable from the standard
    // Windows installation directory. Never resolve a command from user input.
    if (process.platform !== "win32") throw new Error("Local Node development runtime required.");
    for (const base of [process.env.ProgramW6432, process.env.ProgramFiles]) {
        if (base && path.isAbsolute(base)) {
            const target = path.join(base, "nodejs", "node.exe");
            try { if (fs.statSync(target).isFile()) return target; } catch {}
        }
    }
    throw new Error("Node.js development runtime unavailable.");
}

function syntaxCheck(root, fileId, signal) {
    signal.throwIfAborted();
    const target = resolveCheckFile(root, fileId);
    const executable = devNodeExecutable();
    const env = {};
    for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR"]) {
        if (typeof process.env[key] === "string") env[key] = process.env[key];
    }
    return new Promise((resolve, reject) => {
        const child = spawn(executable, ["--check", target], {
            shell: false, cwd: root, env, windowsHide: true, stdio: "ignore"
        });
        const abort = () => { try { child.kill(); } catch {} };
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
        let launchError;
        child.once("error", error => { launchError = error; });
        child.once("close", (code, terminationSignal) => {
            signal.removeEventListener("abort", abort);
            if (signal.aborted) return reject(signal.reason);
            if (launchError || terminationSignal || !Number.isInteger(code)) {
                return reject(new Error("Local syntax checker unavailable."));
            }
            resolve({ file: CHECK_FILES[fileId], syntaxValid: code === 0, exitCode: code });
        });
    });
}

function createElectronTaskEngine(onEvent, root = path.resolve(__dirname, "../..")) {
    const desktop = getDesktopActions(root);
    const originalCheck = desktop["project.syntax-check"];
    desktop["project.syntax-check"] = {
        ...originalCheck,
        async run(input, { signal, progress }) {
            progress(25);
            return syntaxCheck(root, input.fileId, signal);
        }
    };
    return createEngine({ ...desktop, ...getResearchActions() }, { onEvent });
}
module.exports = { createElectronTaskEngine };
