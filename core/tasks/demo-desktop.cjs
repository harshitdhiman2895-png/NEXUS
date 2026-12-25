"use strict";
const { createExtendedDesktopEngine } = require("./desktop.cjs");

async function main() {
    const args = process.argv.slice(2);
    const engine = createExtendedDesktopEngine({
        onEvent(job) {
            console.log("[NEXUS TASK]", job.status, job.action, job.progress + "%");
        }
    });
    let job;
    if (args[0] === "check" && args.length === 2) {
        job = engine.submit("project.syntax-check", { fileId: args[1] });
    } else if (args[0] === "launch" && args.length === 2) {
        job = engine.submit("application.launch", { app: args[1] });
    } else if (args[0] === "system" && args.length === 1) {
        job = engine.submit("system.summary");
    } else {
        throw new Error("Usage: demo-desktop.cjs check engine | desktop | preload | backend; launch notepad | calculator | explorer; system");
    }
    const final = await engine.wait(job.id);
    if (final.status !== "succeeded") throw new Error("Task ended: " + final.status);
    console.log("[RESULT]", JSON.stringify(final.result, null, 2));
    if (final.result?.syntaxValid === false) process.exitCode = 1;
}
main().catch(error => {
    console.error("[FAILED]", error.message);
    process.exitCode = 1;
});
