"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createEngine } = require("./engine.cjs");
const { getResearchActions, researchTopic, readJson, wikiUrl, crossrefUrl } = require("./research.cjs");

const wiki = { query: { pages: [{ pageid: 100, title: "NASA", extract: "Example educational source excerpt.", index: 1 }] } };
const paper = { message: { items: [{ DOI: "10.1234/example", title: ["Example paper"], published: { "date-parts": [[2020]] }, "container-title": ["Journal"] }] } };

test("research collects and deduplicates several public sources", async () => {
    const urls = [], updates = [];
    const result = await researchTopic("NASA", {
        signal: new AbortController().signal,
        progress: n => updates.push(n)
    }, async url => {
        urls.push(url);
        return url.hostname === "en.wikipedia.org" ? wiki : paper;
    });
    assert.equal(urls.length, 4);
    assert.equal(result.evidence.length, 2);
    assert.equal(result.evidence[1].kind, "bibliographic-metadata");
    assert.equal(result.suggestedOfficialReferences.length, 4);
    assert.equal(result.status, "collected");
    assert.ok(updates.every((value, i) => i === 0 || value > updates[i - 1]));
});

test("partial provider failures are disclosed", async () => {
    const result = await researchTopic("photosynthesis", { signal: new AbortController().signal },
        async url => {
            if (url.hostname === "api.crossref.org") throw new Error("offline");
            return wiki;
        });
    assert.equal(result.status, "partial");
    assert.equal(result.warnings.length, 1);
    assert.equal(result.evidence.length, 1);
});

test("all sources unavailable does not claim research success", async () => {
    await assert.rejects(() => researchTopic("NASA", { signal: new AbortController().signal },
        async () => { throw new Error("offline"); }), /No research sources/);
});

test("invalid topics and arbitrary URL parameters are rejected", () => {
    const engine = createEngine(getResearchActions());
    assert.throws(() => engine.submit("research.topic", { topic: "https://example.com" }), /Invalid/);
    assert.throws(() => engine.submit("research.topic", { topic: "NASA", url: "http://127.0.0.1" }), /Invalid/);
});

test("fixed URLs, encoded queries and redirect blocking", async () => {
    const url = wikiUrl("Space & science");
    assert.equal(url.origin, "https://en.wikipedia.org");
    assert.equal(url.searchParams.get("gsrsearch"), "Space & science");
    assert.equal(crossrefUrl("NASA").hostname, "api.crossref.org");
    const signal = new AbortController().signal;
    await assert.rejects(() => readJson(new URL("http://127.0.0.1/"), signal, async () => {
        throw new Error("should not reach transport");
    }), /not approved/);
    const data = await readJson(url, signal, async (requested, options) => {
        assert.equal(requested.href, url.href);
        assert.equal(options.redirect, "error");
        assert.equal(options.credentials, "omit");
        return new Response(JSON.stringify(wiki), { headers: { "content-type": "application/json" } });
    });
    assert.deepEqual(data, wiki);
});

test("oversized responses rejected", async () => {
    await assert.rejects(() => readJson(wikiUrl("NASA"), new AbortController().signal,
        async () => new Response("x".repeat(2 * 1024 * 1024 + 1), {
            headers: { "content-type": "application/json" }
        })), /exceeded limit/);
});

test("cancellation stops subsequent source requests", async () => {
    const controller = new AbortController();
    let count = 0;
    await assert.rejects(() => researchTopic("NASA", { signal: controller.signal }, async () => {
        count++;
        controller.abort();
        return wiki;
    }));
    assert.equal(count, 1);
});
