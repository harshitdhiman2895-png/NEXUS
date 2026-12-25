"use strict";

const context = require("../utils/context");

module.exports = {

    name: "Ollama",

    requiresApiKey: false,

    capabilities: {
        chat: true,
        coding: true,
        vision: false,
        offline: true
    },

    async chat(request) {

        const model =
            request.models?.ollama ||
            process.env.OLLAMA_MODEL ||
            "qwen2.5:7b";

        const messages = context.getMessages(request);

        const response = await fetch(
            "http://127.0.0.1:11434/api/chat",
            {
                method: "POST",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    model,
                    messages,
                    stream: false,
                    keep_alive: "30m"
                }),

                signal: AbortSignal.timeout(120000)
            }
        );

        if (!response.ok) {
            throw new Error(
                `Ollama request failed: ${response.status}`
            );
        }

        const data = await response.json();

        if (!data.message?.content) {
            throw new Error("Ollama returned an empty response.");
        }

        return {
            answer: data.message.content,
            model: data.model || model
        };
    }
};