"use strict";

const { validTopic } = require("./research.cjs");
const { createNexusTaskEngine } = require("./agent.cjs");

const TYPES = Object.freeze([
    "system.summary", "application.launch", "project.syntax-check", "research.topic"
]);
const APP_NAMES = Object.freeze({
    notepad: /\bnotepad\b/i,
    calculator: /\bcalculator\b/i,
    explorer: /\b(?:file explorer|explorer)\b/i
});
const CHECK_FILES = Object.freeze({
    engine: /\b(?:engine|task engine)\b/i,
    desktop: /\b(?:desktop|desktop tasks)\b/i,
    preload: /\bpreload\b/i,
    backend: /\b(?:backend|main\.js)\b/i
});
const PLAN_SCHEMA = {
    type: "object", additionalProperties: false, required: ["status", "steps"],
    properties: {
        status: { type: "string", enum: ["ready", "unsupported"] },
        steps: {
            type: "array", maxItems: 4,
            items: {
                type: "object", additionalProperties: false,
                required: ["action", "value"],
                properties: {
                    action: { type: "string", enum: TYPES },
                    value: { type: "string", maxLength: 120 }
                }
            }
        }
    }
};
const INSTRUCTION = [
    "You are a task planner for a local desktop assistant.",
    "Convert only the user's explicitly requested tasks into the provided JSON plan schema.",
    "Available actions: system.summary (value empty); application.launch (value notepad, calculator, explorer);",
    "project.syntax-check (value engine, desktop, preload, backend); research.topic (value a short public educational topic quoted verbatim from the request).",
    "Use multiple steps only if the user asks for them. Preserve the requested order. Never add an unrelated action.",
    "If any requested task cannot be done with these tools, return status unsupported and an empty steps array.",
    "Never print code, terminal commands, URLs, credentials, or secret data. No arbitrary shell, downloads, account access, or changes to settings.",
    "Do not produce steps for unsafe, age-restricted, or unlawful objectives.",
    "For a request about research, do not add a call or notification: calling is not available; if asked to call, return unsupported.",
    "Return JSON only. The user will review the exact plan before it runs.",
    JSON.stringify(PLAN_SCHEMA)
].join("\n");

function normalizedRequest(request) {
    if (typeof request !== "string" || request.trim().length < 3 ||
        request.trim().length > 600 || /[\p{Cc}\p{Cf}]/u.test(request)) {
        throw new Error("Enter a short, plain-text task request.");
    }
    return request.trim();
}

function exactKeys(value, keys) {
    return value !== null && typeof value === "object" && !Array.isArray(value) &&
        Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

// Parse complete, bounded desktop requests. Never silently drop a clause.
function parseDesktopRequest(request) {
    const text = normalizedRequest(request);
    const clauses = text.replace(/[.!]$/, "").split(/\s*(?:,\s*(?:and\s+)?|\s+and\s+then\s+|\s+and\s+|\s+then\s+)\s*/i);
    if (clauses.length > 4) return null;
    const steps = [];
    for (let clause of clauses) {
        clause = clause.trim().replace(/^please\s+/i, "");
        let step;
        if (/^(?:check|show|report|read)\s+(?:my\s+)?(?:(?:pc|computer|system)\s+)?(?:memory|ram|cpu|uptime|system information|system status)$/i.test(clause) || /^(?:check|show|report)\s+(?:my\s+)?(?:pc|computer|system)$/i.test(clause)) {
            step = {action:"system.summary",value:""};
        } else {
            const launch = /^(?:open|launch|start)\s+(notepad|calculator|file explorer|explorer)$/i.exec(clause);
            const check = /^(?:check|validate)\s+(?:the\s+)?(engine|task engine|desktop|desktop tasks|preload|backend|main\.js)(?:\s+syntax)?$/i.exec(clause);
            if (launch) step = {action:"application.launch",value:launch[1].toLowerCase().replace("file explorer","explorer")};
            else if (check) step = {action:"project.syntax-check",value:check[1].toLowerCase().replace("task engine","engine").replace("desktop tasks","desktop").replace("main.js","backend")};
            else return null;
        }
        if (steps.some(x => x.action === step.action && x.value === step.value)) return null;
        steps.push(step);
    }
    return {status:"ready",steps};
}

function validatePlan(plan, request) {
    request = normalizedRequest(request);
    if (!exactKeys(plan, ["status", "steps"]) ||
        !["ready", "unsupported"].includes(plan.status) || !Array.isArray(plan.steps)) {
        throw new Error("The AI returned an invalid plan.");
    }
    if (plan.status === "unsupported") {
        if (plan.steps.length !== 0) throw new Error("Invalid unsupported plan.");
        return { status: "unsupported", steps: [] };
    }
    if (plan.steps.length < 1 || plan.steps.length > 4) throw new Error("Invalid step count.");
    const seen = new Set();
    const steps = plan.steps.map(step => {
        if (!exactKeys(step, ["action", "value"]) || !TYPES.includes(step.action) ||
            typeof step.value !== "string") throw new Error("Unknown action or invalid parameter.");
        const { action, value } = step;
        if (action === "system.summary") {
            if (value !== "" || !/\b(?:system|pc|computer|ram|memory|uptime|processor|cpu)\b/i.test(request)) {
                throw new Error("System report was not explicitly requested.");
            }
        } else if (action === "application.launch") {
            if (!Object.hasOwn(APP_NAMES, value) || !APP_NAMES[value].test(request) ||
                !/\b(?:open|launch|start)\b/i.test(request)) {
                throw new Error("Application launch was not explicitly requested.");
            }
        } else if (action === "project.syntax-check") {
            if (!Object.hasOwn(CHECK_FILES, value) || !CHECK_FILES[value].test(request) ||
                !/\b(?:check|validate|syntax|parse)\b/i.test(request)) {
                throw new Error("Project syntax check was not explicitly requested.");
            }
        } else if (action === "research.topic") {
            if (!validTopic(value) || value !== value.trim() ||
                !request.toLowerCase().includes(value.toLowerCase()) ||
                !/\b(?:research|find|learn|explain|tell|study|search|look up)\b/i.test(request)) {
                throw new Error("Research topic must be part of the explicit request.");
            }
        }
        const key = JSON.stringify([action, value.toLowerCase()]);
        if (seen.has(key)) throw new Error("Duplicate task step.");
        seen.add(key);
        return Object.freeze({ action, value });
    });
    const expected = parseDesktopRequest(request);
    if (expected) {
        if (JSON.stringify(steps) !== JSON.stringify(expected.steps)) throw new Error("Plan does not cover the complete request in order.");
    } else {
        // Only a single explicitly phrased research request may use the model.
        const research = /^research\s+(.+)$/i.exec(request);
        if (!research || steps.length !== 1 || steps[0].action !== "research.topic" ||
            research[1].trim().toLowerCase() !== steps[0].value.toLowerCase() ||
            /\b(?:and then|then|and open|and launch|and call|and download|and delete|and check|and send|and run)\b/i.test(research[1])) {
            throw new Error("Request is not fully supported by the current task grammar.");
        }
    }
    return Object.freeze({ status: "ready", steps: Object.freeze(steps) });
}

async function planRequest(request, { provider, signal }) {
    const text = normalizedRequest(request);
    signal.throwIfAborted();
    const direct = parseDesktopRequest(text);
    if (direct) return validatePlan(direct, text);
    if (!/^research\s+/i.test(text) || /\b(?:and then|then|and open|and launch|and call|and download|and delete|and check|and send|and run)\b/i.test(text)) return {status:"unsupported",steps:[]};
    if (!provider || typeof provider.complete !== "function") throw new Error("No task-planning provider available.");
    const raw = await provider.complete({
        messages: [{ role: "system", content: INSTRUCTION }, { role: "user", content: text }],
        schema: structuredClone(PLAN_SCHEMA), signal
    });
    signal.throwIfAborted();
    if (typeof raw !== "string" || raw.length > 8000) throw new Error("Invalid AI plan response.");
    let plan;
    try { plan = JSON.parse(raw); }
    catch { throw new Error("AI did not return valid task JSON."); }
    return validatePlan(plan, text);
}

function jobInput(step) {
    switch (step.action) {
        case "system.summary": return {};
        case "application.launch": return { app: step.value };
        case "project.syntax-check": return { fileId: step.value };
        case "research.topic": return { topic: step.value };
        default: throw new Error("Unregistered action.");
    }
}

// Approval is a local caller's explicit boolean following plan review,
// never a field supplied by the AI. Future remote callers need their own
// authenticated authorization boundary before calling this function.
async function executePlan(request, plan, { confirmed, signal, onEvent, engine } = {}) {
    const checked = validatePlan(plan, request);
    if (confirmed !== true || checked.status !== "ready") throw new Error("Review and confirm a supported plan first.");
    signal.throwIfAborted();
    const runner = engine || createNexusTaskEngine({ onEvent });
    const results = [];
    let incomplete = false;
    const cancel = () => runner.stop();
    signal.addEventListener("abort", cancel, { once: true });
    try {
        for (const step of checked.steps) {
            if (signal.aborted) return { status: "cancelled", results };
            const job = runner.submit(step.action, jobInput(step));
            const result = await runner.wait(job.id);
            results.push(result);
            if (result.status !== "succeeded") return { status: result.status, results };
            if (result.result?.syntaxValid === false) return { status: "needs_attention", results };
            if (result.result?.status === "partial") incomplete = true;
        }
        return { status: incomplete ? "partial" : "completed", results };
    } finally {
        signal.removeEventListener("abort", cancel);
    }
}

module.exports = { planRequest, validatePlan, executePlan };
