"use strict";
const os = require("node:os");
const { createEngine } = require("./engine.cjs");

function empty(input) {
    return input !== null && typeof input === "object" &&
        !Array.isArray(input) && Object.keys(input).length === 0;
}

// Only this read-only action is enabled in the first stage.
function createDesktopTaskEngine(options) {
    return createEngine({
        "system.summary": {
            validate: empty,
            timeoutMs: 5000,
            async run(_input, { signal, progress }) {
                signal.throwIfAborted();
                progress(50);
                const total = os.totalmem();
                const free = os.freemem();
                return {
                    platform: os.platform(),
                    logicalProcessors: os.cpus().length,
                    memoryTotalMB: Math.round(total / 1048576),
                    memoryAvailableMB: Math.round(free / 1048576),
                    uptimeSeconds: Math.floor(os.uptime())
                };
            }
        }
    }, options);
}
module.exports = { createDesktopTaskEngine };
