"use strict";

const context = require("../utils/context");

module.exports = {
    name: "OpenAI",

    requiresApiKey: true,

    capabilities: {
        chat: true,
        coding: true,
        vision: false,
        offline: false
    },

    async chat(request) {

        const apiKey =
            request.apiKeys?.openai ||
            process.env.OPENAI_API_KEY;

        const model =
            request.models?.openai ||
            process.env.OPENAI_MODEL;

        if (!apiKey) {
            throw new Error("OpenAI API key is missing.");
        }

        if (!model) {
            throw new Error("OpenAI model is not configured.");
        }

        const response = await fetch(
            "https://api.openai.com/v1/chat/completions",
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
            throw new Error(`OpenAI request failed: ${response.status}`);
        }

        const data = await response.json();

        return {
            answer: data.choices?.[0]?.message?.content,
            model: data.model || model
        };
    }
};