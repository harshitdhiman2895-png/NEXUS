"use strict";

const privacy = require("../privacy");

const categories = new Set([
    "preference",
    "project",
    "skill",
    "goal",
    "workflow",
    "interest"
]);

function validate(memory) {
    if (!memory || typeof memory !== "object") {
        return null;
    }

    if (!categories.has(memory.category)) {
        return null;
    }

    if (
        typeof memory.key !== "string" ||
        typeof memory.content !== "string"
    ) {
        return null;
    }

    const key = memory.key
        .trim()
        .toLowerCase();

    const content = memory.content.trim();

    if (!/^[a-z0-9_-]{3,80}$/.test(key)) {
        return null;
    }

    if (!privacy.isSafe(content)) {
        return null;
    }

    return {
        key,
        content,
        category: memory.category
    };
}

module.exports = { validate };