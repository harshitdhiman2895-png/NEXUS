"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DATA_DIR = path.join(
    process.env.LOCALAPPDATA || require("os").homedir(),
    "NEXUS",
    "data"
);

const MEMORY_FILE = path.join(DATA_DIR, "memories.json");

function load() {
    if (!fs.existsSync(MEMORY_FILE)) {
        return [];
    }

    const data = JSON.parse(
        fs.readFileSync(MEMORY_FILE, "utf8")
    );

    if (!Array.isArray(data.memories)) {
        throw new Error("Invalid memory database.");
    }

    return data.memories;
}

function save(memories) {
    fs.mkdirSync(DATA_DIR, { recursive: true });

    const temporaryFile = MEMORY_FILE + ".tmp";

    fs.writeFileSync(
        temporaryFile,
        JSON.stringify({
            version: 1,
            memories
        }, null, 2),
        "utf8"
    );

    fs.renameSync(temporaryFile, MEMORY_FILE);
}

function upsert(memory) {
    const memories = load();

    const existing = memories.find(
        item => item.key === memory.key
    );

    const now = new Date().toISOString();

    if (existing) {
        existing.content = memory.content;
        existing.category = memory.category;
        existing.updatedAt = now;

        save(memories);

        return {
            action: "updated",
            memory: existing
        };
    }

    const entry = {
        id: crypto.randomUUID(),
        key: memory.key,
        content: memory.content,
        category: memory.category,
        createdAt: now,
        updatedAt: now
    };

    memories.push(entry);
    save(memories);

    return {
        action: "created",
        memory: entry
    };
}

function remove(id) {
    const memories = load();
    const filtered = memories.filter(
        item => item.id !== id
    );

    if (filtered.length === memories.length) {
        return false;
    }

    save(filtered);
    return true;
}

function clear() {
    save([]);
}

module.exports = {
    load,
    upsert,
    remove,
    clear,
    MEMORY_FILE
};