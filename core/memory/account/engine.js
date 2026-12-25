"use strict";

const vault = require("./vault");
const consent = require("../consent");
const extractor = require("../extractor");
const classifier = require("../classifier");
const sync = require("../../cloud/sync");

const { validate } = require("../utils/validation");

let processing = false;
let revision = 0;

function getMemoryRevision() {
    return revision;
}

function invalidatePending() {
    revision++;
}

async function processMessage(message, account) {

    if (
        processing ||
        typeof message !== "string" ||
        !message.trim() ||
        message.length > 300
    ) {
        return [];
    }

    processing = true;

    const currentRevision = revision;

    try {

        sync.assertSession(account);

        if (!(await consent.canExtract(account))) {
            return [];
        }

        if (currentRevision !== revision) {
            return [];
        }

        const candidates = await extractor.extract(
            message,
            classifier.classify
        );

        sync.assertSession(account);

        if (currentRevision !== revision) {
            return [];
        }

        if (!(await consent.canExtract(account))) {
            return [];
        }

        sync.assertSession(account);

        if (currentRevision !== revision) {
            return [];
        }

        if (!Array.isArray(candidates)) {
            return [];
        }

        const saved = [];

        for (const candidate of candidates.slice(0, 3)) {

            sync.assertSession(account);

            if (currentRevision !== revision) {
                break;
            }

            const memory = validate(candidate);

            if (!memory) continue;

            const result = await vault.upsert(
                account,
                memory,
                () =>
                    currentRevision === revision &&
                    consent.canExtract(account)
            );

            if (result) saved.push(result);
        }

        if (saved.length > 0) {
            console.log(
                "[NEXUS MEMORY] " +
                saved.length +
                " memory operation(s) completed."
            );
        }

        return saved;

    } catch {

        console.warn(
            "[NEXUS MEMORY] Extraction unavailable."
        );

        return [];

    } finally {

        processing = false;
    }
}

function isProcessing() {
    return processing;
}

module.exports = {
    getMemoryRevision,
    processMessage,
    invalidatePending,
    isProcessing
};
