"use strict";

const registry = require("./registry");

class AIEngine {
    constructor() {
        this.primary = "gemini";
        this.backup = "ollama";
    }

    configure(options = {}) {
        const primary = options.primary ?? this.primary;
        const backup = options.backup ?? this.backup;

        if (!registry.hasProvider(primary)) {
            throw new Error("Invalid primary provider.");
        }

        if (backup !== "none" && !registry.hasProvider(backup)) {
            throw new Error("Invalid backup provider.");
        }

        if (primary === backup) {
            throw new Error("Primary and backup providers must be different.");
        }

        this.primary = primary;
        this.backup = backup;
    }

    async execute(providerId, request) {
        const provider = registry.getProvider(providerId);

        if (!provider) {
            throw new Error("Provider not registered.");
        }

        const startTime = Date.now();

        const providerRequest = {
            message: request.message,
            history: request.history || [],
            systemInstruction: request.systemInstruction || "",
            models: {
                [providerId]: request.models?.[providerId]
            },
            apiKeys: {
                [providerId]: request.apiKeys?.[providerId]
            }
        };

        const result = await provider.chat(providerRequest);

        const answer = typeof result === "string"
            ? result
            : result?.answer;

        if (typeof answer !== "string" || !answer.trim()) {
            throw new Error("Provider returned an empty response.");
        }

        return {
            success: true,
            answer: answer.trim(),
            provider: providerId,
            model: result?.model || request.models?.[providerId] || null,
            responseTime: Date.now() - startTime
        };
    }

    async chat(request) {
        if (
            !request ||
            typeof request.message !== "string" ||
            !request.message.trim()
        ) {
            throw new Error("Invalid AI request.");
        }

        const primary = this.primary;
        const backup = this.backup;
        const startTime = Date.now();

        try {
            const result = await this.execute(primary, request);

            return {
                ...result,
                totalResponseTime: Date.now() - startTime,
                fallbackUsed: false
            };

        } catch (primaryError) {

            console.warn(`[NEXUS AI] ${primary} failed.`);

            if (
                !backup ||
                backup === "none" ||
                backup === primary ||
                request.allowFallback !== true
            ) {
                throw primaryError;
            }

            try {
                const result = await this.execute(backup, request);

                return {
                    ...result,
                    totalResponseTime: Date.now() - startTime,
                    fallbackUsed: true,
                    originalProvider: primary
                };

            } catch {
                throw new Error(
                    "Both configured AI providers are unavailable."
                );
            }
        }
    }

    getProviders() {
        return registry.listProviders();
    }

    getConfiguration() {
        return {
            primary: this.primary,
            backup: this.backup
        };
    }
}

module.exports = new AIEngine();