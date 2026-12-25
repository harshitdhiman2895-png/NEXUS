"use strict";

const { GoogleGenAI } = require("@google/genai");
const context = require("../utils/context");

module.exports = {
    name: "Google Gemini",

    requiresApiKey: true,

    capabilities: {
        chat: true,
        coding: true,
        vision: false,
        offline: false
    },

    async chat(request) {
        const apiKey = (
            request.apiKeys?.gemini ||
            process.env.GEMINI_API_KEY ||
            ""
        ).trim();

        if (!apiKey) {
            throw new Error("Gemini API key is missing.");
        }

        const model =
            request.models?.gemini ||
            process.env.GEMINI_MODEL ||
            "gemini-3.5-flash-lite";

        const ai = new GoogleGenAI({ apiKey });

        const response = await ai.models.generateContent({
            model,

            contents: context.getGeminiContents(request),

            config: {
                systemInstruction:
                    context.getSystemInstruction(request)
            }
        });

        if (!response.text) {
            throw new Error("Gemini returned an empty response.");
        }

        return {
            answer: response.text,
            model
        };
    }
};