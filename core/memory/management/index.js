
"use strict";

const vault = require("../account/vault");
const accountEngine = require("../account/engine");
const sync = require("../../cloud/sync");
const session = require("../../auth/session");

async function getAccount() {
    await session.ready();
    return sync.captureSession();
}

async function list(account) {
    sync.assertSession(account);
    return vault.list(account);
}

async function remove(key, account) {
    sync.assertSession(account);
    accountEngine.invalidatePending();
    return vault.remove(account, key);
}

async function clear(account) {
    sync.assertSession(account);
    accountEngine.invalidatePending();
    return vault.clear(account);
}

module.exports = {
    getAccount,
    list,
    remove,
    clear
};
