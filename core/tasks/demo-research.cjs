"use strict";
const { createNexusTaskEngine } = require("./agent.cjs");

async function main() {
    const args = process.argv.slice(2);
    if (args.length !== 1) throw new Error('Usage: node core/tasks/demo-research.cjs "NASA"');
    const engine = createNexusTaskEngine({
        onEvent: job => console.log("[NEXUS RESEARCH]", job.status, job.progress + "%")
    });
    process.once("SIGINT", () => {
        console.log("[NEXUS RESEARCH] Cancellation requested.");
        engine.stop();
    });
    const task = engine.submit("research.topic", { topic: args[0] });
    const result = await engine.wait(task.id);
    if (result.status !== "succeeded") throw new Error("Research ended: " + result.status +
        ". Check public internet access and try another educational topic.");
    console.log("[RESEARCH RESULT]", JSON.stringify(result.result, null, 2));
}
main().catch(error => {
    console.error("[FAILED]", error.message);
    process.exitCode = 1;
});
