"use strict";

const blockedPatterns = [
    /\bpassword\b/i,
    /\bpasscode\b/i,
    /\bapi[\s_-]?key\b/i,
    /\baccess[\s_-]?token\b/i,
    /\bsecret[\s_-]?key\b/i,
    /\bcredit card\b/i,
    /\bdebit card\b/i,
    /\bbank account\b/i,
    /\baadhaar\b/i,
    /\bprivate key\b/i,
    /\botp\b/i,
    /\bmedical\b/i,
    /\bdiagnosis\b/i,
    /\breligion\b/i,
    /\bsexual\b/i,
    /\bpolitical affiliation\b/i,
    /\b\d{10,19}\b/,
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
    /\b(?:sk-|AIza|ghp_)[A-Za-z0-9_-]+/
];

function isSafe(content) {
    if (typeof content !== "string") {
        return false;
    }

    const text = content.trim();

    if (!text || text.length > 300) {
        return false;
    }

    return !blockedPatterns.some(
        pattern => pattern.test(text)
    );
}

module.exports = { isSafe };