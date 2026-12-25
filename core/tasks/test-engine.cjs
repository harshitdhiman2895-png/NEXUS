"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { createEngine } = require("./engine.cjs");
const { createDesktopTaskEngine } = require("./actions.cjs");

function definition(run, timeoutMs = 1000) {
    return { validate: input => typeof input?.value === "string", run, timeoutMs };
}

test("actual read-only PC summary and completion result", async () => {
    const engine = createDesktopTaskEngine();
    const job = engine.submit("system.summary");
    const done = await engine.wait(job.id);
    assert.equal(done.status, "succeeded");
    assert.equal(done.progress, 100);
    assert.ok(done.result.logicalProcessors > 0);
    assert.ok(done.result.memoryTotalMB > 0);
    console.log("[NEXUS TASK] System report:", done.result);
});

test("unregistered actions and invalid input rejected", () => {
    const engine = createDesktopTaskEngine();
    assert.throws(() => engine.submit("terminal.exec", {}), /not registered/);
    assert.throws(() => engine.submit("system.summary", { extra: true }), /Invalid/);
    assert.throws(() => engine.submit("system.summary", "bad"), /Invalid/);
});

test("queue runs sequentially and emits completion events", async () => {
    const order = [], events = [];
    const engine = createEngine({
        "demo.work": definition(async (input, { progress, signal }) => {
            order.push("start:" + input.value);
            progress(50);
            await delay(5, undefined, { signal });
            order.push("end:" + input.value);
            return input.value;
        })
    }, { onEvent: event => events.push(event) });
    const a = engine.submit("demo.work", { value: "a" });
    const b = engine.submit("demo.work", { value: "b" });
    await Promise.all([engine.wait(a.id), engine.wait(b.id)]);
    assert.deepEqual(order, ["start:a", "end:a", "start:b", "end:b"]);
    assert.equal(events.filter(event => event.status === "succeeded").length, 2);
});

test("queued cancellation prevents execution", async () => {
    const engine = createEngine({ "demo.work": definition(async () => {
        throw new Error("Should not execute");
    }) });
    const job = engine.submit("demo.work", { value: "x" });
    engine.cancel(job.id);
    assert.equal((await engine.wait(job.id)).status, "cancelled");
});

test("running cancellation and emergency stop", async () => {
    const engine = createEngine({
        "demo.work": definition(async (_input, { signal }) => {
            await delay(100, undefined, { signal });
            return "done";
        })
    });
    const a = engine.submit("demo.work", { value: "a" });
    await Promise.resolve();
    assert.equal(engine.get(a.id).status, "running");
    const b = engine.submit("demo.work", { value: "b" });
    engine.stop();
    assert.equal((await engine.wait(a.id)).status, "cancelled");
    assert.equal((await engine.wait(b.id)).status, "cancelled");
    assert.throws(() => engine.submit("demo.work", { value: "c" }), /stopped/);
    engine.resume();
    const c = engine.submit("demo.work", { value: "c" });
    assert.equal((await engine.wait(c.id)).status, "succeeded");
});

test("timeout and failed tasks never report success", async () => {
    const engine = createEngine({
        "demo.slow": definition(async (_input, { signal }) => {
            await delay(100, undefined, { signal });
            return true;
        }, 10),
        "demo.fail": definition(async () => { throw new Error("private detail"); })
    });
    const a = engine.submit("demo.slow", { value: "a" });
    const b = engine.submit("demo.fail", { value: "b" });
    assert.equal((await engine.wait(a.id)).status, "timed_out");
    assert.equal((await engine.wait(b.id)).status, "failed");
});
