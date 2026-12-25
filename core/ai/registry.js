"use strict";

const providers = new Map();

function registerProvider(id, provider) {
    if (typeof id !== "string" || !id.trim()) {
        throw new Error("Invalid provider ID.");
    }

    if (!provider || typeof provider.chat !== "function") {
        throw new Error(`Invalid provider: ${id}`);
    }

    providers.set(id.toLowerCase(), provider);

    console.log(`[NEXUS AI] Registered provider: ${id}`);
}

function getProvider(id) {
    return providers.get(String(id).toLowerCase()) || null;
}

function hasProvider(id) {
    return providers.has(String(id).toLowerCase());
}

function listProviders() {
    return Array.from(providers.entries()).map(([id, provider]) => ({
        id,
        name: provider.name || id,
        requiresApiKey: provider.requiresApiKey !== false,
        capabilities: provider.capabilities || {}
    }));
}

module.exports = {
    registerProvider,
    getProvider,
    hasProvider,
    listProviders
};