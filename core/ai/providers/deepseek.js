"use strict";

const context = require("../utils/context");

module.exports = {
    name: "DeepSeek",

    requiresApiKey: true,

    capabilities: {
        chat: true,
        coding: true,
        vision: false,
        offline: false
    },

    async chat(request) {

        const apiKey =
            request.apiKeys?.deepseek ||
            process.env.DEEPSEEK_API_KEY;

        const model =
            request.models?.deepseek ||
            process.env.DEEPSEEK_MODEL;

        if (!apiKey) {
            throw new Error("DeepSeek API key is missing.");
        }

        if (!model) {
            throw new Error("DeepSeek model is not configured.");
        }

        const response = await fetch(
            "https://api.deepseek.com/chat/completions",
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
            throw new Error(`DeepSeek request failed: ${response.status}`);
        }

        const data = await response.json();

        return {
            answer: data.choices?.[0]?.message?.content,
            model: data.model || model
        };
    }
};