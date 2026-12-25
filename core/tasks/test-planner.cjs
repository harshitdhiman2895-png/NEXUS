"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createLocalProvider } = require("./local-provider.cjs");
const { planRequest, validatePlan, executePlan } = require("./planner.cjs");

const signal = new AbortController().signal;
const request = "Check my PC memory and open calculator";
const plan = {
    status: "ready",
    steps: [{ action: "system.summary", value: "" }, { action: "application.launch", value: "calculator" }]
};
test("desktop multi-step plans do not require an AI provider", async () => {
    const output = await planRequest(request, {
        signal,
        provider: { async complete({ messages, schema }) {
            throw new Error("Desktop planner must not call AI");
        }}
    });
    assert.deepEqual(output, plan);
});

test("unregistered commands, hidden fields and unrelated actions fail closed", () => {
    assert.throws(() => validatePlan({ status: "ready", steps: [{ action:"terminal.exec",value:"anything" }] }, request));
    assert.throws(() => validatePlan({ status: "ready", steps: [{ action:"system.summary",value:"",confirmed:true }] }, request));
    assert.throws(() => validatePlan(plan, "Check my PC memory"));
    assert.throws(() => validatePlan({ status: "ready", steps:[{action:"research.topic",value:"unrelated"}] }, "Research NASA"));
    assert.throws(() => validatePlan({ status: "ready", steps:[{action:"application.launch",value:"notepad"}] }, request));
});

test("unsupported tasks have no executable plan", () => {
    assert.deepEqual(validatePlan({ status: "unsupported", steps: [] }, "Do an unavailable task"),
        { status: "unsupported", steps: [] });
    assert.throws(() => validatePlan({ status: "unsupported", steps: plan.steps }, request));
});

test("execution requires local confirmation and preserves order", async () => {
    const called = [];
    const engine = { submit(action, input) { called.push({ action, input }); return {id: called.length}; },
        async wait() { return {status:"succeeded",result:{ok:true}}; }, stop() {} };
    await assert.rejects(() => executePlan(request, plan, { confirmed:false, signal, engine }), /confirm/);
    assert.equal(called.length, 0);
    const result = await executePlan(request, plan, { confirmed:true, signal, engine });
    assert.equal(result.status, "completed");
    assert.deepEqual(called, [{action:"system.summary",input:{}},{action:"application.launch",input:{app:"calculator"}}]);
});

test("real system summary through the approved plan", async () => {
    const result = await executePlan("Check system memory", {
        status:"ready",steps:[{action:"system.summary",value:""}]
    }, { confirmed:true, signal });
    assert.equal(result.status, "completed");
    assert.ok(result.results[0].result.memoryTotalMB > 0);
});

test("execution stops on failure", async () => {
    let calls = 0;
    const engine = { submit(){ return {id:++calls}; }, async wait(){ return {status:"failed"}; }, stop(){} };
    const result = await executePlan(request, plan, { confirmed:true, signal, engine });
    assert.equal(result.status, "failed");
    assert.equal(calls, 1);
});

test("local model endpoint and structured output request are fixed", async () => {
    const provider = createLocalProvider(async (url, init) => {
        assert.equal(url, "http://127.0.0.1:11434/api/chat");
        assert.equal(init.redirect, "error");
        const body = JSON.parse(init.body);
        assert.equal(body.model, "qwen2.5:7b");
        assert.equal(body.stream, false);
        assert.equal(body.format.type, "object");
        return new Response(JSON.stringify({done:true,message:{content:JSON.stringify({status:"ready",steps:[{action:"research.topic",value:"NASA"}]})}}));
    });
    assert.deepEqual(await planRequest("Research NASA", {provider,signal}), {status:"ready",steps:[{action:"research.topic",value:"NASA"}]});
});

test("partial, reversed, negated and unsupported desktop requests cannot execute", async () => {
    assert.throws(() => validatePlan({status:"ready",steps:[plan.steps[1]]},request));
    assert.throws(() => validatePlan({status:"ready",steps:[...plan.steps].reverse()},request));
    for (const text of ["Do not open calculator", "Can you open calculator?", "Open calculator and download a file", "Check my PC memory and call me"]) {
        assert.equal((await planRequest(text,{signal})).status,"unsupported");
    }
});
