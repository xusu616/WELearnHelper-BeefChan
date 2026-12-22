import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { advanceEmptyPage, fillCourse, isInterculturalCourse, readCourse } from "../upstream/v1.1.0/src/ai/course.ts";
import { listModels, suggestAnswers } from "../upstream/v1.1.0/src/ai/provider.ts";

function fixture({ question = true, unknown = false } = {}) {
    const clicks = [];
    const events = [];
    const layout = { visibility: "visible", pointerEvents: "auto" };
    const frame = { getComputedStyle: () => layout };
    const rendered = {
        closest: () => null,
        getClientRects: () => [{}],
        ownerDocument: { defaultView: frame },
    };
    const transcript = { textContent: "A short transcript.", getClientRects: () => [] };
    const block = { querySelectorAll: () => [transcript] };
    const textarea = {
        ...rendered, value: "", disabled: false, readOnly: false,
        dispatchEvent: (event) => events.push(event.type),
    };
    const control = {
        ...rendered, dataset: { id: "warmingup_1", controltype: "fillinglong" },
        parentElement: { innerText: "What does the dialogue show?" },
        querySelector: () => textarea,
        closest: (selector) => selector === ".block_content" ? block : null,
        matches: () => false,
    };
    const unknownControl = { ...control, dataset: { controltype: "future-quiz" } };
    const page = {
        ...rendered, dataset: { id: "course-page" },
        querySelectorAll: (selector) => selector === '[data-controltype="fillinglong"]'
            ? (question ? [control] : []) : (question ? [control] : unknown ? [unknownControl] : []),
        getBoundingClientRect: () => ({ left: 0, right: 800 }),
    };
    const offscreen = { ...page, getBoundingClientRect: () => ({ left: 800, right: 1600 }) };
    const next = { ...rendered, textContent: "下节", matches: () => false, click: () => clicks.push("next") };
    const document = {
        readyState: "complete", documentElement: { clientWidth: 800 }, defaultView: frame,
        querySelectorAll: (selector) => selector.startsWith("footer") ? [next] : [page, offscreen],
    };
    return { document, textarea, events, clicks };
}

test("reads the active slide and fills a blank question after review", () => {
    const { document, textarea, events } = fixture();
    const reading = readCourse(document);
    assert.equal(reading.canAdvance, false);
    assert.equal(reading.questions[0].id, "warmingup_1");
    assert.equal(reading.context, "A short transcript.");
    assert.equal(fillCourse(document, reading, [{ id: "warmingup_1", text: "An example answer." }]), 1);
    assert.equal(textarea.value, "An example answer.");
    assert.deepEqual(events, ["input", "change"]);
    assert.throws(() => fillCourse(document, reading, [{ id: "warmingup_1", text: "Overwrite." }]), /已变化/);
});

test("advances only an identified, question-free slide", () => {
    const empty = fixture({ question: false });
    const blocked = fixture({ question: false, unknown: true });
    assert.throws(() => advanceEmptyPage(empty.document, "different"), /已变化/);
    assert.throws(() => advanceEmptyPage(blocked.document, "course-page"), /已变化/);
    advanceEmptyPage(empty.document, "course-page");
    assert.deepEqual(empty.clicks, ["next"]);
    assert.deepEqual(blocked.clicks, []);
});

test("limits the course adapter to matching WE Learn courseware", () => {
    const source = "https://centercourseware.sflep.com/Intercultural%20Communication-An%20Integrated%20English%20Course%202/unit_01/main2.html";
    assert.equal(isInterculturalCourse(new URL(source)), true);
    assert.equal(isInterculturalCourse(new URL(source.replace("sflep.com", "example.com"))), false);
});

test("lists models and validates suggestions through an OpenAI-compatible endpoint", async () => {
    const captured = [];
    const server = createServer(async (request, response) => {
        response.setHeader("Content-Type", "application/json");
        if (request.url === "/v1/models") {
            response.end(JSON.stringify({ data: [{ id: "model-b" }, { id: "model-a" }, { id: "model-a" }] }));
            return;
        }
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        captured.push({ url: request.url, authorization: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks)) });
        response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
            answers: [{ id: "warmingup_1", text: "An example answer." }],
        }) } }] }));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
        const provider = {
            base: "http://127.0.0.1:" + server.address().port + "/v1",
            key: "test-only", available: ["model-a", "model-b"], enabled: ["model-a"], model: "model-a",
        };
        const { document } = fixture();
        assert.deepEqual(await listModels(provider), ["model-a", "model-b"]);
        assert.deepEqual(await suggestAnswers(provider, readCourse(document)), [{ id: "warmingup_1", text: "An example answer." }]);
        assert.equal(captured[0].url, "/v1/chat/completions");
        assert.equal(captured[0].authorization, "Bearer test-only");
        assert.equal(captured[0].body.model, "model-a");
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
