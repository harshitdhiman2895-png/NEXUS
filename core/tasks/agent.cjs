"use strict";
const { createEngine } = require("./engine.cjs");
const { getDesktopActions } = require("./desktop.cjs");
const { getResearchActions } = require("./research.cjs");

function createNexusTaskEngine(options) {
    return createEngine({ ...getDesktopActions(), ...getResearchActions() }, options);
}
module.exports = { createNexusTaskEngine };
