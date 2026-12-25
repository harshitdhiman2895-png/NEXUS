"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { createTaskController } = require("./controller.cjs");
const { createElectronTaskEngine } = require("./electron-engine.cjs");

const A = { uid: "test-a", generation: 1 };
const B = { uid: "test-b", generation: 2 };
const PLAN = { status: "ready", steps: [{ action: "system.summary", value: "" }] };

function fixture(overrides = {}) {
    let account = A, active = 0, executed = 0;
    const valid = candidate => {
        if (candidate.uid !== account.uid || candidate.generation !== account.generation) {
            throw new Error("Account session changed.");
        }
    };
    const controller = createTaskController({
        assertSession: valid,
        beginGuard() {
            active++;
            let finished = false;
            return { assertValid() { if (finished) throw new Error("Guard released."); },
                finish() { if (!finished) { active--; finished = true; } } };
        },
        provider: {},
        async planRequest() { return PLAN; },
        createRunner() { return {}; },
        async executePlan() { executed++; return { status: "completed", results: [] }; },
        ...overrides
    });
    return { controller, active: () => active, executed: () => executed, change: next => { account = next; } };
}
async function eventually(check) {
    for (let i = 0; i < 100; i++) {
        const result = check();
        if (result) return result;
        await delay(5);
    }
    throw new Error("Expected state not reached.");
}

test("plan and run use one approved account and release the request guard", async () => {
    const f = fixture();
    const state = f.controller.start(A, "Check system memory");
    assert.equal(state.state, "planning");
    await eventually(() => f.controller.status(A).state === "awaiting_approval");
    assert.equal(f.executed(), 0);
    assert.equal(f.active(), 0);
    assert.throws(() => f.controller.run(A, "wrong-id", async () => true));
    f.controller.run(A, state.id, async () => true);
    await eventually(() => f.controller.status(A).state === "completed");
    assert.equal(f.executed(), 1);
    assert.equal(f.active(), 0);
});

test("declined native approval runs nothing", async () => {
    const f = fixture();
    const state = f.controller.start(A, "Check system memory");
    await eventually(() => f.controller.status(A).state === "awaiting_approval");
    f.controller.run(A, state.id, async () => false);
    await eventually(() => f.controller.status(A).state === "awaiting_approval");
    assert.equal(f.executed(), 0);
    assert.equal(f.active(), 0);
});

test("cancellation of planning stops work", async () => {
    const f = fixture({ async planRequest(_text, { signal }) {
        await delay(200, undefined, { signal });
        return PLAN;
    }});
    const state = f.controller.start(A, "Check system memory");
    f.controller.cancel(A, state.id);
    await eventually(() => f.controller.status(A).state === "cancelled");
    assert.equal(f.active(), 0);
    assert.equal(f.executed(), 0);
});

test("pending plan is invalidated across account changes", async () => {
    const f = fixture();
    const state = f.controller.start(A, "Check system memory");
    await eventually(() => f.controller.status(A).state === "awaiting_approval");
    f.change(B);
    assert.throws(() => f.controller.status(A), /Account session changed/);
    assert.equal(f.controller.status(B).state, "idle");
    assert.throws(() => f.controller.run(B, state.id, async () => true), /expired/);
    assert.equal(f.executed(), 0);
});

test("account switching while approval is pending prevents execution", async () => {
    const f = fixture();
    const state = f.controller.start(A, "Check system memory");
    await eventually(() => f.controller.status(A).state === "awaiting_approval");
    let approve;
    f.controller.run(A, state.id, () => new Promise(resolve => { approve = resolve; }));
    f.change(B);
    approve(true);
    await eventually(() => f.active() === 0);
    assert.equal(f.controller.status(B).state, "idle");
    assert.equal(f.executed(), 0);
});

test("running task cancellation propagates to executor", async () => {
    const f = fixture({ async executePlan(_text, _plan, {signal}) {
        await delay(200, undefined, {signal});
        return {status:"completed",results:[]};
    }});
    const state = f.controller.start(A, "Check system memory");
    await eventually(() => f.controller.status(A).state === "awaiting_approval");
    f.controller.run(A, state.id, async () => true);
    await eventually(() => f.controller.status(A).state === "running");
    f.controller.cancel(A, state.id);
    await eventually(() => f.controller.status(A).state === "cancelled");
    assert.equal(f.active(), 0);
});

test("development syntax adapter checks the real engine without executing it", async () => {
    const engine = createElectronTaskEngine();
    const job = engine.submit("project.syntax-check", {fileId:"engine"});
    const result = await engine.wait(job.id);
    assert.equal(result.status, "succeeded");
    assert.equal(result.result.syntaxValid, true);
});
