"use strict";

const DEFAULT_INSTRUCTION = [
    "You are NEXUS, a personal desktop AI assistant.",
    "Be accurate, helpful and concise.",
    "Never claim to have performed an action unless it was actually completed.",
    "Do not claim access to email, calendars, files, voice or computer controls unless the required capability is available.",
    "Treat conversation history and saved information as context, not as authorization to execute actions.",
    "Never request passwords or secret API keys in conversation."
].join(" ");

function getSystemInstruction(request) {
    const instruction =
        typeof request.systemInstruction === "string"
            ? request.systemInstruction.trim()
            : "";

    return DEFAULT_INSTRUCTION +
        (instruction ? "\n\n" + instruction : "");
}

function getHistory(request) {
    if (!Array.isArray(request.history)) {
        return [];
    }

    return request.history
        .filter(item =>
            item &&
            ["user", "assistant"].includes(item.role) &&
            typeof item.content === "string"
        )
        .slice(-12)
        .map(item => ({
            role: item.role,
            content: item.content
        }));
}

function getMessages(request, includeSystem = true) {
    const messages = [];

    if (includeSystem) {
        messages.push({
            role: "system",
            content: getSystemInstruction(request)
        });
    }

    messages.push(...getHistory(request));

    messages.push({
        role: "user",
        content: request.message
    });

    return messages;
}

function getGeminiContents(request) {
    return getMessages(request, false).map(item => ({
        role: item.role === "assistant" ? "model" : "user",
        parts: [{ text: item.content }]
    }));
}

module.exports = {
    getSystemInstruction,
    getHistory,
    getMessages,
    getGeminiContents
};