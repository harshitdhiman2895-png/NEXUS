"use strict";

function tokenize(text) {
    return new Set(
        String(text)
            .toLowerCase()
            .match(/[a-z0-9]{3,}/g) || []
    );
}

function retrieve(memories, query, limit = 5) {
    const queryWords = tokenize(query);

    return memories
        .map(memory => {
            const words = tokenize(
                memory.key + " " + memory.content
            );

            let score = 0;

            for (const word of queryWords) {
                if (words.has(word)) {
                    score++;
                }
            }

            return { memory, score };
        })
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(item => item.memory);
}

module.exports = { retrieve };