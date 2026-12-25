"use strict";

const context = require("../utils/context");

module.exports = {
    name: "Anthropic Claude",

    requiresApiKey: true,

    capabilities: {
        chat: true,
        coding: true,
        vision: false,
        offline: false
    },

    async chat(request) {

        const apiKey =
            request.apiKeys?.claude ||
            process.env.ANTHROPIC_API_KEY;

        const model =
            request.models?.claude ||
            process.env.CLAUDE_MODEL;

        if (!apiKey) {
            throw new Error("Claude API key is missing.");
        }

        if (!model) {
            throw new Error("Claude model is not configured.");
        }

        const response = await fetch(
            "https://api.anthropic.com/v1/messages",
            {
                method: "POST",

                headers: {
                    "Content-Type": "application/json",
                    "x-api-key": apiKey,
                    "anthropic-version": "2023-06-01"
                },

                body: JSON.stringify({
                    model,
                    max_tokens: 4096,

                    system: context.getSystemInstruction(request),

                    messages: context.getMessages(request, false)
                }),

                signal: AbortSignal.timeout(120000)
            }
        );

        if (!response.ok) {
            throw new Error(`Claude request failed: ${response.status}`);
        }

        const data = await response.json();

        return {
            answer: data.content
                ?.filter(block => block.type === "text")
                .map(block => block.text)
                .join("\n"),

            model: data.model || model
        };
    }
};