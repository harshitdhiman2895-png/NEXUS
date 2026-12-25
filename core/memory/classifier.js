"use strict";

const ollama = require("../ai/providers/ollama");

let queue = Promise.resolve();

function classify(request) {

    const task = queue.then(async () => {

        return await ollama.chat({
            message: request.message,
            systemInstruction: request.systemInstruction,
            history: [],
            models: {
                ollama: process.env.OLLAMA_MODEL || "qwen2.5:7b"
            }
        });

    });

    queue = task.catch(() => {});

    return task;
}

module.exports = { classify };