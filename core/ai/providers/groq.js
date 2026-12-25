"use strict";

const context = require("../utils/context");

module.exports = {
    name: "Groq",

    requiresApiKey: true,

    capabilities: {
        chat: true,
        coding: true,
        vision: false,
        offline: false
    },

    async chat(request) {

        const apiKey =
            request.apiKeys?.groq ||
            process.env.GROQ_API_KEY;

        const model =
            request.models?.groq ||
            process.env.GROQ_MODEL;

        if (!apiKey) {
            throw new Error("Groq API key is missing.");
        }

        if (!model) {
            throw new Error("Groq model is not configured.");
        }

        const response = await fetch(
            "https://api.groq.com/openai/v1/chat/completions",
            {
                method: "POST",

                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${apiKey}`
                },

                body: JSON.stringify({
                    model,

                    messages: context.getMessages(request)
                }),

                signal: AbortSignal.timeout(120000)
            }
        );

        if (!response.ok) {
            throw new Error(`Groq request failed: ${response.status}`);
        }

        const data = await response.json();

        return {
            answer: data.choices?.[0]?.message?.content,
            model: data.model || model
        };
    }
};