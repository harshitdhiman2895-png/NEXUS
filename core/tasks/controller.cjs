"use strict";

const { randomUUID } = require("node:crypto");

const BUSY = new Set(["planning", "confirming", "running", "cancelling"]);
const TERMINAL = new Set(["completed", "partial", "failed", "timed_out", "cancelled", "unsupported", "needs_attention"]);

function sameAccount(a, b) {
    return Boolean(a && b && a.uid === b.uid && a.generation === b.generation);
}

function createTaskController({ assertSession, beginGuard, planRequest, executePlan, provider, createRunner }) {
    let current = null;
    let serial = 0;

    function snapshot(record) {
        if (!record) return { state: "idle", revision: serial, steps: [] };
        return structuredClone({
            id: record.id, state: record.state, revision: record.revision,
            steps: record.plan?.steps || [], progress: record.progress,
            result: record.result, notice: record.notice
        });
    }
    function update(record, changes) {
        Object.assign(record, changes);
        record.revision = ++serial;
    }
    function verify(record, guard) {
        guard.assertValid();
        assertSession(record.account);
        record.abort.signal.throwIfAborted();
        if (current !== record) throw new Error("Task no longer active.");
    }
    function owned(account, id) {
        assertSession(account);
        if (!current || !sameAccount(current.account, account) || current.id !== id) {
            throw new Error("Task session expired.");
        }
        return current;
    }
    function validRequest(text) {
        return typeof text === "string" && text.trim().length >= 3 &&
            text.trim().length <= 600 && !/[\p{Cc}\p{Cf}]/u.test(text);
    }

    function status(account) {
        assertSession(account);
        if (!sameAccount(current?.account, account)) {
            if (current && BUSY.has(current.state)) current.abort.abort();
            else if (current) { current = null; serial++; }
            return snapshot(null);
        }
        return snapshot(current);
    }

    function start(account, text) {
        assertSession(account);
        if (!validRequest(text)) throw new Error("Enter a short plain-text task.");
        if (current && BUSY.has(current.state)) throw new Error("A task is already active.");
        if (current && sameAccount(current.account, account) && current.state === "awaiting_approval") {
            throw new Error("Run or cancel the current plan first.");
        }
        const guard = beginGuard();
        const record = {
            id: randomUUID(), account: Object.freeze({ uid: account.uid, generation: account.generation }),
            request: text.trim(), abort: new AbortController(), plan: null, progress: null,
            result: null, notice: "", state: "planning", revision: ++serial
        };
        current = record;
        void (async () => {
            try {
                verify(record, guard);
                const plan = await planRequest(record.request, { provider, signal: record.abort.signal });
                verify(record, guard);
                update(record, {
                    plan,
                    state: plan.status === "ready" ? "awaiting_approval" : "unsupported",
                    notice: plan.status === "ready" ? "Review the planned actions." : "These tools cannot fully complete that request."
                });
            } catch {
                update(record, {
                    state: record.abort.signal.aborted ? "cancelled" : "failed",
                    notice: record.abort.signal.aborted ? "Planning cancelled." :
                        "Planning unavailable. Check that your local Ollama model is running."
                });
            } finally { guard.finish(); }
        })();
        return snapshot(record);
    }

    function run(account, id, confirm) {
        const record = owned(account, id);
        if (record.state !== "awaiting_approval") throw new Error("No plan ready to execute.");
        const guard = beginGuard();
        update(record, { state: "confirming", notice: "Waiting for local approval." });
        void (async () => {
            try {
                verify(record, guard);
                const approved = await confirm(record.plan);
                verify(record, guard);
                if (approved !== true) {
                    update(record, { state: "awaiting_approval", notice: "Plan not approved." });
                    return;
                }
                update(record, { state: "running", notice: "Executing approved plan…" });
                const engine = createRunner(event => {
                    if (current === record && BUSY.has(record.state)) {
                        update(record, { progress: {
                            action: event.action, status: event.status,
                            percent: event.progress, cancelling: event.cancelRequested === true
                        } });
                    }
                });
                const result = await executePlan(record.request, record.plan, {
                    confirmed: true, signal: record.abort.signal, engine
                });
                guard.assertValid();
                assertSession(record.account);
                update(record, {
                    state: record.abort.signal.aborted ? "cancelled" : result.status,
                    result, notice: record.abort.signal.aborted ? "Cancellation requested; completed side effects are not undone." : ""
                });
            } catch {
                update(record, {
                    state: record.abort.signal.aborted ? "cancelled" : "failed",
                    notice: record.abort.signal.aborted ? "Task cancelled." : "Task execution unavailable."
                });
            } finally { guard.finish(); }
        })();
        return snapshot(record);
    }

    function cancel(account, id) {
        const record = owned(account, id);
        if (record.state === "awaiting_approval") {
            record.abort.abort();
            update(record, { state: "cancelled", notice: "No actions executed." });
        } else if (BUSY.has(record.state)) {
            record.abort.abort();
            update(record, { state: "cancelling", notice: "Stopping pending work…" });
        }
        return snapshot(record);
    }

    function shutdown() {
        if (current && !TERMINAL.has(current.state)) current.abort.abort();
    }

    return Object.freeze({ start, status, run, cancel, shutdown });
}
module.exports = { createTaskController };
