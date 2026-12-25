"use strict";

const engine = require("./engine");
const registry = require("./registry");

const providers = {
    gemini: require("./providers/gemini"),
    ollama: require("./providers/ollama"),
    openai: require("./providers/openai"),
    claude: require("./providers/claude"),
    deepseek: require("./providers/deepseek"),
    groq: require("./providers/groq")
};

for (const [id, provider] of Object.entries(providers)) {
    registry.registerProvider(id, provider);
}

module.exports = engine;