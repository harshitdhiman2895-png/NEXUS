"use strict";

// This is the only concrete planner provider shipped in Stage 9D.
// The planner itself accepts a provider interface, not vendor credentials.
const MODEL = "qwen2.5:7b";
const URL = "http://127.0.0.1:11434/api/chat";
const MAX_RESPONSE = 128 * 1024;

function createLocalProvider(fetcher = globalThis.fetch) {
    return Object.freeze({
        id: "ollama-local",
        model: MODEL,
        async complete({ messages, schema, signal }) {
            signal.throwIfAborted();
            const combined = AbortSignal.any([signal, AbortSignal.timeout(180000)]);
            const response = await fetcher(URL, {
                method: "POST", redirect: "error", credentials: "omit", signal: combined,
                headers: { "Content-Type": "application/json", "Accept": "application/json" },
                body: JSON.stringify({
                    model: MODEL, messages, stream: false, format: schema,
                    options: { temperature: 0, num_ctx: 4096, num_predict: 450 },
                    keep_alive: "5m"
                })
            });
            if (!response.ok || !response.body ||
                Number(response.headers.get("content-length")) > MAX_RESPONSE) {
                await response.body?.cancel().catch(() => {});
                throw new Error("Local model unavailable. Check Ollama and the installed model.");
            }
            const reader = response.body.getReader();
            let size = 0;
            const chunks = [];
            try {
                while (true) {
                    combined.throwIfAborted();
                    const { done, value } = await reader.read();
                    if (done) break;
                    size += value.byteLength;
                    if (size > MAX_RESPONSE) throw new Error("Local model response too large.");
                    chunks.push(Buffer.from(value));
                }
                const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
                if (result.done !== true || typeof result.message?.content !== "string") {
                    throw new Error("Incomplete local model response.");
                }
                return result.message.content;
            } finally {
                await reader.cancel().catch(() => {});
                reader.releaseLock();
            }
        }
    });
}

module.exports = { createLocalProvider };
