"use strict";

const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");
const { createEngine } = require("./engine.cjs");

const APP_NAMES = Object.freeze({
    notepad: "notepad.exe",
    calculator: "calc.exe",
    explorer: "explorer.exe"
});
const CHECK_FILES = Object.freeze({
    engine: "core/tasks/engine.cjs",
    desktop: "core/tasks/desktop.cjs",
    preload: "app/preload/preload.js",
    backend: "core/jarvis/main.js"
});

function onlyField(input, field, choices) {
    return input !== null && typeof input === "object" &&
        !Array.isArray(input) && Object.keys(input).length === 1 &&
        typeof input[field] === "string" && Object.hasOwn(choices, input[field]);
}

function noFields(input) {
    return input !== null && typeof input === "object" &&
        !Array.isArray(input) && Object.keys(input).length === 0;
}

function resolveWindowsApp(app, systemRoot = process.env.SystemRoot) {
    if (!Object.hasOwn(APP_NAMES, app)) throw new Error("Application not approved.");
    if (typeof systemRoot !== "string" || !path.win32.isAbsolute(systemRoot)) {
        throw new Error("Windows directory unavailable.");
    }
    return path.win32.join(systemRoot, "System32", APP_NAMES[app]);
}

// A Windows launch is complete once the process is accepted and the
// independent, time-bounded window check finishes. Never wait for the GUI
// application to exit. Only fixed application and process names are allowed.
const PROCESS_NAMES=Object.freeze({
    notepad: "'notepad'",
    calculator: "'CalculatorApp','Calculator','calc'",
    explorer: "'explorer'"
});
function probeWindow(app, signal, {
    exec=execFile, systemRoot=process.env.SystemRoot
}={}) {
    if(!Object.hasOwn(PROCESS_NAMES,app)||!path.win32.isAbsolute(systemRoot||""))return Promise.resolve(false);
    const exe=path.win32.join(systemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
    const code="$session=(Get-Process -Id $PID).SessionId; $until=[DateTime]::UtcNow.AddMilliseconds(2200); do { " +
      "$p=Get-Process -Name "+PROCESS_NAMES[app]+" -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session -and $_.MainWindowHandle -ne 0 }; " +
      "if ($p) { [Console]::Write('OPEN'); exit 0 }; Start-Sleep -Milliseconds 120 " +
      "} while ([DateTime]::UtcNow -lt $until); exit 1";
    return new Promise(resolve=>{
        if(signal.aborted)return resolve(false);
        let child,settled=false;
        const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener("abort",abort);resolve(value)};
        const abort=()=>{try{child?.kill()}catch{}finish(false)};
        const timer=setTimeout(abort,3500);
        signal.addEventListener("abort",abort,{once:true});
        try{
            child=exec(exe,["-NoLogo","-NoProfile","-NonInteractive","-Command",code],{windowsHide:true,timeout:3400,maxBuffer:4096},(err,stdout)=>finish(!err&&String(stdout).trim()==="OPEN"));
            if(signal.aborted)abort();
        }catch{finish(false)}
    });
}

async function launchApp(app, signal, {
    platform=process.platform, systemRoot=process.env.SystemRoot,
    stat=fs.statSync, launch=spawn, confirm=probeWindow
}={}) {
    signal.throwIfAborted();
    if(platform!=="win32")throw new Error("Windows application required.");
    const executable=resolveWindowsApp(app,systemRoot);
    if(!stat(executable).isFile())throw new Error("Application unavailable.");
    await new Promise((resolve,reject)=>{
        const child=launch(executable,[],{shell:false,detached:true,stdio:"ignore",windowsHide:false});
        let settled=false;
        const cleanup=()=>{clearTimeout(timer);signal.removeEventListener("abort",abort)};
        const finish=(err)=>{
            if(settled)return;settled=true;cleanup();
            if(err){reject(err);return}
            // A positive PID proves Windows accepted the process creation.
            // unref is housekeeping, not a condition for task completion.
            try{child.unref()}catch{}
            resolve();
        };
        const abort=()=>{if(settled)return;try{child.kill()}catch{}finish(signal.reason||new Error("Cancelled"))};
        const timer=setTimeout(()=>finish(new Error("Windows launch acceptance could not be verified")),1500);
        child.on("error",finish);
        child.once("spawn",()=>{if(signal.aborted)abort();else finish()});
        child.once("exit",()=>{if(!settled)finish(new Error("Application did not start"))});
        signal.addEventListener("abort",abort,{once:true});
        if(signal.aborted)abort();
        else if(Number.isInteger(child.pid)&&child.pid>0)finish();
    });
    signal.throwIfAborted();
    console.log("[NEXUS MOBILE 3.4] Launch accepted:",app);
    // Enforce a final deadline even if an OS window probe does not return.
    const probeController=new AbortController();
    let windowConfirmed=false;
    try{
        windowConfirmed=await new Promise(resolve=>{
            let settled=false;
            const finish=value=>{
                if(settled)return;
                settled=true;clearTimeout(timer);signal.removeEventListener("abort",abort);
                resolve(value===true);
            };
            const abort=()=>{probeController.abort();finish(false)};
            const timer=setTimeout(abort,4000);
            signal.addEventListener("abort",abort,{once:true});
            if(signal.aborted){abort();return}
            Promise.resolve().then(()=>confirm(app,probeController.signal,{systemRoot})).then(finish,()=>finish(false));
        });
    }catch{}
    signal.throwIfAborted();
    console.log("[NEXUS MOBILE 3.4] Window verified:",app,windowConfirmed);
    return {app,launchRequested:true,windowConfirmed};
}

function resolveCheckFile(root, id) {
    if (!Object.hasOwn(CHECK_FILES, id)) throw new Error("File not approved.");
    const canonicalRoot = fs.realpathSync(root);
    const target = fs.realpathSync(path.join(canonicalRoot, CHECK_FILES[id]));
    const rel = path.relative(canonicalRoot, target);
    if (!rel || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
        throw new Error("File is outside the NEXUS workspace.");
    }
    const stats = fs.statSync(target);
    if (!stats.isFile() || stats.size > 4 * 1024 * 1024) {
        throw new Error("File unavailable or too large.");
    }
    return target;
}

function checkSyntax(root, fileId, signal) {
    signal.throwIfAborted();
    // This stage runs via Node.js. Electron integration will use a separate
    // reviewed process adapter instead of spawning another Electron window.
    if (process.versions.electron) throw new Error("Use the local Node task runner.");
    const target = resolveCheckFile(root, fileId);

    return new Promise((resolve, reject) => {
        const env = { ...process.env };
        for (const key of Object.keys(env)) {
            if (/^(NODE_OPTIONS|NODE_PATH|NODE_V8_COVERAGE|NODE_COMPILE_CACHE|NODE_DEBUG|ELECTRON_RUN_AS_NODE)$/i.test(key)) {
                delete env[key];
            }
        }

        // --check parses exactly one known project file. It does not execute
        // that file or allow input to provide flags, paths, or shell commands.
        const child = spawn(process.execPath, ["--check", target], {
            cwd: root, shell: false, env, stdio: ["ignore", "ignore", "ignore"],
            windowsHide: true
        });
        const abort = () => { try { child.kill(); } catch {} };
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();

        let launchError = null;
        child.once("error", error => { launchError = error; });
        child.once("close", (code, childSignal) => {
            signal.removeEventListener("abort", abort);
            if (signal.aborted) return reject(signal.reason);
            if (launchError || childSignal || !Number.isInteger(code)) {
                return reject(new Error("Syntax checker unavailable."));
            }
            resolve({
                file: CHECK_FILES[fileId],
                syntaxValid: code === 0,
                exitCode: code
            });
        });
    });
}

function getDesktopActions(root = path.resolve(__dirname, "../..")) {
    return {
        "system.summary": {
            validate: noFields,
            timeoutMs: 5000,
            async run(_input, { signal, progress }) {
                signal.throwIfAborted();
                progress(50);
                return {
                    platform: os.platform(),
                    logicalProcessors: os.cpus().length,
                    memoryTotalMB: Math.round(os.totalmem() / 1048576),
                    memoryAvailableMB: Math.round(os.freemem() / 1048576),
                    uptimeSeconds: Math.floor(os.uptime())
                };
            }
        },
        "application.launch": {
            validate: input => onlyField(input, "app", APP_NAMES),
            timeoutMs: 10000,
            async run(input, { signal, progress }) {
                progress(20);
                return launchApp(input.app, signal);
            }
        },
        "project.syntax-check": {
            validate: input => onlyField(input, "fileId", CHECK_FILES),
            timeoutMs: 15000,
            async run(input, { signal, progress }) {
                progress(25);
                return checkSyntax(root, input.fileId, signal);
            }
        }
    };
}
function createExtendedDesktopEngine(options) {
    return createEngine(getDesktopActions(), options);
}
module.exports = { createExtendedDesktopEngine, getDesktopActions, resolveCheckFile, resolveWindowsApp, checkSyntax, launchApp, probeWindow };
