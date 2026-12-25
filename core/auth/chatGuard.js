"use strict";

let activeRequests = 0;
let transitioning = false;
let generation = 0;

function beginRequest() {

    if (transitioning) {
        throw new Error("Account transition in progress.");
    }

    activeRequests++;

    const requestGeneration = generation;
    let finished = false;

    return Object.freeze({

        assertValid() {

            if (
                finished ||
                transitioning ||
                requestGeneration !== generation
            ) {
                throw new Error("Chat session expired.");
            }
        },

        finish() {

            if (finished) return;

            finished = true;
            activeRequests--;
        }
    });
}

function beginTransition() {

    if (transitioning) {
        throw new Error("Account transition already active.");
    }

    if (activeRequests > 0) {
        throw new Error("Wait for the current AI request to finish.");
    }

    transitioning = true;
    generation++;
}

function endTransition() {
    generation++;
    transitioning = false;
}

function getStatus() {

    return {
        activeRequests,
        transitioning,
        generation
    };
}

module.exports = {
    beginRequest,
    beginTransition,
    endTransition,
    getStatus
};
