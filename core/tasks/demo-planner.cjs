"use strict";

const { createInterface } = require("node:readline/promises");
const { stdin, stdout } = require("node:process");
const { createLocalProvider } = require("./local-provider.cjs");
const { planRequest, executePlan } = require("./planner.cjs");

async function main() {
    const args = process.argv.slice(2);
    if (args.length !== 1) throw new Error('Usage: node core/tasks/demo-planner.cjs "Check my PC memory"');
    const controller = new AbortController();
    process.once("SIGINT", () => controller.abort());
    const provider = createLocalProvider();
    console.log("[NEXUS AI] Planning with local", provider.model);
    const plan = await planRequest(args[0], { provider, signal: controller.signal });
    if (plan.status === "unsupported") {
        console.log("[NEXUS AI] This task cannot be fully completed with the currently installed tools.");
        return;
    }
    console.log("[PLAN]", JSON.stringify(plan.steps, null, 2));
    if (!stdin.isTTY) throw new Error("Use an interactive terminal to confirm the plan.");
    const rl = createInterface({ input: stdin, output: stdout });
    let answer;
    try {
        answer = await rl.question("Run this plan? Public research topics will be sent to public source APIs. [y/N] ",
            { signal: controller.signal });
    } finally { rl.close(); }
    if (!/^y(?:es)?$/i.test(answer.trim())) {
        console.log("[CANCELLED] Nothing was executed.");
        return;
    }
    const result = await executePlan(args[0], plan, {
        confirmed: true, signal: controller.signal,
        onEvent: event => console.log("[TASK]", event.status, event.action, event.progress + "%")
    });
    console.log("[RESULT]", JSON.stringify(result, null, 2));
    if (result.status !== "completed") process.exitCode = 1;
}

main().catch(error => {
    console.error("[FAILED]", error.message);
    process.exitCode = 1;
});
