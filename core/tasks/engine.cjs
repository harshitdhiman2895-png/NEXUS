"use strict";

const { randomUUID } = require("node:crypto");

const FINAL = new Set(["succeeded", "failed", "cancelled", "timed_out"]);
const MAX_JOBS = 50;

function jsonCopy(value, maxBytes) {
    const raw = JSON.stringify(value);
    if (typeof raw !== "string" || Buffer.byteLength(raw, "utf8") > maxBytes) {
        throw new Error("Task data is invalid or too large.");
    }
    return JSON.parse(raw);
}

// The registry is trusted local code; neither an AI nor a remote client can
// register handlers, run an arbitrary command, or change permissions here.
function createEngine(actions, { onEvent = () => {} } = {}) {
    const registry = new Map();
    for (const [name, action] of Object.entries(actions)) {
        if (!/^[a-z][a-z0-9_.-]{1,63}$/.test(name) ||
            typeof action.validate !== "function" ||
            typeof action.run !== "function" ||
            !Number.isInteger(action.timeoutMs) ||
            action.timeoutMs < 1 || action.timeoutMs > 3_600_000) {
            throw new Error("Invalid action definition.");
        }
        registry.set(name, Object.freeze({ ...action }));
    }

    const jobs = new Map();
    let active = null;
    let stopped = false;

    function snapshot(job) {
        return structuredClone(job.info);
    }

    function publish(job) {
        const state = snapshot(job);
        queueMicrotask(() => {
            try { Promise.resolve(onEvent(state)).catch(() => {}); }
            catch { /* Observers must not control task execution. */ }
        });
    }

    function finish(job, status, result = null) {
        if (FINAL.has(job.info.status)) return;
        job.info.status = status;
        job.info.finishedAt = new Date().toISOString();
        job.info.result = result;
        if (status === "succeeded") job.info.progress = 100;
        publish(job);
        job.resolve(snapshot(job));
    }

    function getJob(id) {
        const job = jobs.get(id);
        if (!job) throw new Error("Task not found.");
        return job;
    }

    async function pump() {
        if (active || stopped) return;
        const job = [...jobs.values()].find(item => item.info.status === "queued");
        if (!job) return;
        active = job;
        const action = registry.get(job.info.action);
        job.info.status = "running";
        job.info.startedAt = new Date().toISOString();
        publish(job);

        // Cancellation is cooperative: never claim a running action stopped
        // until its handler settles. Future process adapters must enforce
        // termination and cleanup themselves.
        const timer = setTimeout(() => {
            if (!job.controller.signal.aborted) {
                job.abortState = "timed_out";
                job.info.cancelRequested = true;
                job.controller.abort();
                publish(job);
            }
        }, action.timeoutMs);

        try {
            const result = await action.run(job.input, {
                signal: job.controller.signal,
                progress(percent) {
                    if (job.controller.signal.aborted || active !== job ||
                        job.info.status !== "running") return;
                    if (!Number.isFinite(percent)) return;
                    job.info.progress = Math.max(job.info.progress,
                        Math.max(0, Math.min(99, Math.floor(percent))));
                    publish(job);
                }
            });
            if (job.abortState) finish(job, job.abortState);
            else finish(job, "succeeded", jsonCopy(result, 64 * 1024));
        } catch {
            finish(job, job.abortState || "failed");
        } finally {
            clearTimeout(timer);
            active = null;
            queueMicrotask(pump);
        }
    }

    function submit(name, input = {}) {
        if (stopped) throw new Error("Task engine is stopped.");
        const action = registry.get(name);
        if (!action) throw new Error("Action is not registered.");
        const params = jsonCopy(input, 8192);
        if (action.validate(params) !== true) throw new Error("Invalid task input.");
        if (jobs.size >= MAX_JOBS) {
            const old = [...jobs.entries()].find(([, job]) => FINAL.has(job.info.status));
            if (!old) throw new Error("Task queue is full.");
            jobs.delete(old[0]);
        }
        const info = {
            id: randomUUID(), action: name, status: "queued",
            progress: 0, cancelRequested: false,
            createdAt: new Date().toISOString(),
            startedAt: null, finishedAt: null, result: null
        };
        const job = { info, input: params, controller: new AbortController(), abortState: null };
        job.done = new Promise(resolve => { job.resolve = resolve; });
        jobs.set(info.id, job);
        publish(job);
        queueMicrotask(pump);
        return snapshot(job);
    }

    function cancel(id) {
        const job = getJob(id);
        if (FINAL.has(job.info.status)) return snapshot(job);
        if (job.info.status === "queued") {
            job.info.cancelRequested = true;
            finish(job, "cancelled");
        } else if (!job.controller.signal.aborted) {
            job.abortState = "cancelled";
            job.info.cancelRequested = true;
            job.controller.abort();
            publish(job);
        }
        return snapshot(job);
    }

    return Object.freeze({
        submit,
        get: id => snapshot(getJob(id)),
        list: () => [...jobs.values()].map(snapshot),
        wait: async id => structuredClone(await getJob(id).done),
        cancel,
        stop() {
            stopped = true;
            for (const job of jobs.values()) {
                if (!FINAL.has(job.info.status)) cancel(job.info.id);
            }
        },
        resume() {
            stopped = false;
            queueMicrotask(pump);
        }
    });
}

module.exports = { createEngine };
