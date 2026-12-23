import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { advanceEmptyPage, fillCourse, fillAndAdvance, skipReadingPage, isInterculturalCourse, readCourse } from "../upstream/v1.1.0/src/ai/course.ts";
import { listModels, suggestAnswers } from "../upstream/v1.1.0/src/ai/provider.ts";
import { nextUnitEntry } from "../upstream/v1.1.0/src/ai/units.ts";

function fixture({ question = true, unknown = false, vocabulary = false, article = false, playback = false, blank = false, bank = false, submit = false, accept = false, confirm = undefined, nextAvailable = true, savedLabel = "尚未提交。" } = {}) {
    const clicks = [];
    const events = [];
    const layout = { visibility: "visible", pointerEvents: "auto" };
    const frame = { getComputedStyle: () => layout };
    const rendered = {
        closest: () => null,
        getClientRects: () => [{}],
        ownerDocument: { defaultView: frame },
    };
    const source = (text) => ({
        text, translation: "",
        get innerText() { return this.text + " " + this.translation; },
        get textContent() { return this.innerText; },
        cloneNode() {
            let translation = this.translation;
            return {
                get textContent() { return text + " " + translation; },
                querySelectorAll: (selector) => selector.includes(".immersive-translate-target-wrapper") && translation
                    ? [{ remove: () => { translation = ""; } }] : [],
            };
        },
    });
    const transcript = source("A short transcript.");
    const block = { querySelectorAll: () => [transcript] };
    let activeIndex = "";
    const textarea = {
        ...rendered, value: "", disabled: false, readOnly: bank, dataset: { index: "1" },
        focus: () => { throw new Error("Browser focus must not be required"); },
        dispatchEvent: (event) => { events.push(event.type); if (event.type === "focus") activeIndex = "1"; },
    };
    const control = {
        ...rendered, dataset: { id: "warmingup_1", controltype: "fillinglong" },
        parentElement: source("What does the dialogue show?"),
        querySelector: () => textarea,
        closest: (selector) => selector === ".block_content" ? block : null,
        matches: () => false,
    };
    const blankControl = {
        ...control, dataset: { id: "blank_1", controltype: "filling" },
        closest: (selector) => selector === ".ChooseBox" && bank ? {} : null,
        querySelectorAll: () => [textarea],
        cloneNode: () => ({ textContent: "The sky is [blank 1].", querySelectorAll: () => [] }),
    };
    const unknownControl = { ...control, dataset: { controltype: "future-quiz" } };
    const entry = { ...control, dataset: { controltype: "gotoembeddedpage" } };
    const player = { ...control, dataset: { controltype: "playmedia" } };
    const body = { ...rendered, querySelector: (selector) => playback && !selector.includes("playmedia") ? null : {} };
    const controls = [vocabulary ? entry : null, playback ? player : null,
        question ? (blank ? blankControl : control) : null, unknown ? unknownControl : null].filter(Boolean);
    const page = {
        ...rendered, dataset: { id: "course-page" },
        querySelectorAll: (selector) => selector === '[data-controltype="submit"]' ? (submit ? [submitButton] : [])
            : selector === '[data-controltype="submitinfo"]' ? (submit ? [receipt] : [])
            : selector === ".direction" ? []
            : selector === '[data-controltype="filling"]' ? (blank ? [blankControl] : [])
            : selector === '[data-controltype="choice"]' ? []
            : selector === "article.textjustify" ? (article ? [body] : [])
            : selector === ".wordslist > [data-controltype=gotoembeddedpage]"
            ? (vocabulary ? [entry] : []) : selector === '[data-controltype="fillinglong"]'
            ? (question && !blank ? [control] : []) : controls,
        getBoundingClientRect: () => ({ left: 0, right: 800 }),
    };
    const offscreen = { ...page, getBoundingClientRect: () => ({ left: 800, right: 1600 }) };
    let dialogOpen = false;
    const receipt = { textContent: savedLabel };
    const yes = { ...rendered, textContent: confirm?.button, click: () => {
        clicks.push("confirm"); dialogOpen = false; receipt.textContent = "已提交";
    } };
    const dialog = { ...rendered, querySelector: (selector) => selector === ".layui-layer-btn0" ? yes : { textContent: confirm.message } };
    const submitButton = { ...rendered, dataset: { confirm: "习题答案只能提交一次，您确定现在提交吗？" }, matches: () => false, click: () => {
        clicks.push("submit");
        dialogOpen = Boolean(confirm);
        if (accept) receipt.textContent = "首次答题正确率：100%";
    } };
    const next = { ...rendered, textContent: "下节", matches: () => false, click: () => clicks.push("next") };
    const availableNext = () => typeof nextAvailable === "function" ? nextAvailable(clicks) : nextAvailable;
    const option = { textContent: "A. blue", querySelectorAll: () => [],
        cloneNode: () => ({ textContent: "A. blue", querySelectorAll: () => [] }),
        click: () => { textarea.value = "A. blue"; events.push("native-choice"); } };
    const document = {
        body: {},
        readyState: "complete", documentElement: { clientWidth: 800 }, defaultView: frame,
        querySelector: (selector) => selector.endsWith(".currentIndex") ? { textContent: activeIndex } : null,
        querySelectorAll: (selector) => selector === ".layui-layer-dialog" ? (dialogOpen ? [dialog] : [])
            : selector === "#ChooseSheet .ChooseSheet_cell > li" ? (bank ? [option] : [])
            : selector.startsWith("footer") ? (availableNext() ? [next] : [])
            : [page, offscreen],
    };
    page.ownerDocument = document;
    page.contains = (node) => node === receipt;
    return { document, textarea, events, clicks, prompt: control.parentElement, transcript };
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

test("ignores translations inserted into a long question and its transcript between reading and writing", () => {
    const { document, textarea, prompt, transcript } = fixture();
    const reading = readCourse(document);
    prompt.translation = "对话说明了什么？";
    transcript.translation = "简短的对话文本。";
    assert.deepEqual(readCourse(document), reading);
    assert.equal(fillCourse(document, reading, [{ id: "warmingup_1", text: "An answer." }]), 1);
    assert.equal(textarea.value, "An answer.");
});

test("reads and fills an ordinary text blank with stable field identity", async () => {
    const { document, textarea, clicks } = fixture({ blank: true });
    const reading = readCourse(document);
    assert.equal(reading.questions.length, 1);
    assert.equal(reading.questions[0].id, "blank_1:1");
    assert.equal(reading.questions[0].kind, "blank");
    assert.match(reading.questions[0].prompt, /\[blank 1\]/);
    assert.deepEqual(await fillAndAdvance(document, reading, [{ id: "blank_1:1", text: "blue" }]), { count: 1, advanced: true });
    assert.equal(textarea.value, "blue");
    assert.deepEqual(clicks, ["next"]);
});

for (const audio of [false, true]) test(audio
    ? "fills audio true-false questions with F without contacting the model"
    : "answers native single choices, preserves selections and rejects an invalid option before writing", async () => {
    const { document, clicks } = fixture({ question: false, submit: true, accept: true });
    const page = document.querySelectorAll('[data-controltype="pagecontrol"]')[0];
    const textNode = (text) => ({ closest: () => null, cloneNode: () => ({ textContent: text, querySelectorAll: () => [] }) });
    const controls = ["q1", "q2"].map((id) => {
        const options = (audio ? ["T", "F"] : ["A. negative", "B. harmful"]).map((text, index) => ({
            ...textNode(text), selected: id === "q1" && index === 0,
            hasAttribute() { return this.selected; }, querySelectorAll: () => [],
            click() { options.forEach((option) => { option.selected = option === this; }); clicks.push(id + " " + text[0]); },
        }));
        const stem = { ...textNode("The action was destructive."), querySelectorAll: () => [textNode("destructive")] };
        return { ownerDocument: document, dataset: { id }, closest: () => null, matches: () => false,
            getClientRects: () => [{}], hasAttribute: () => false,
            querySelector: () => stem, querySelectorAll: () => options };
    });
    const originalQuery = page.querySelectorAll;
    page.querySelectorAll = (selector) => {
        if (selector === '[data-controltype="choice"]') return controls;
        if (audio && selector === 'audio,[data-controltype="audio"]') return [{}];
        if (audio && selector === ".direction") return [textNode("Listen to the audio and decide true (T) or false (F).")];
        return originalQuery(selector);
    };
    const reading = readCourse(document);
    assert.equal(reading.questions.length, 2);
    assert.equal(reading.questions[0].value, audio ? "T" : "A");
    assert.equal(reading.questions[1].filled, false);
    assert.match(reading.questions[1].prompt, /Marked words: destructive/);
    await assert.rejects(fillAndAdvance(document, reading, [{ id: "q2", text: "C" }]), /未匹配/);
    assert.deepEqual(clicks, []);
    const answers = audio ? await suggestAnswers({}, { ...reading, context: "" }) : [{ id: "q2", text: "B" }];
    assert.deepEqual(answers, [{ id: "q2", text: audio ? "F" : "B" }]);
    assert.deepEqual(await fillAndAdvance(document, reading, answers), { count: 1, advanced: true });
    assert.deepEqual(clicks, [audio ? "q2 F" : "q2 B", "submit", "next"]);
    assert.equal(readCourse(document).questions[1].value, audio ? "F" : "B");
});
test("selects a readonly word-bank blank through the picker focus event", async () => {
    const oldFocusEvent = globalThis.FocusEvent;
    globalThis.FocusEvent = class extends Event {};
    try {
        const { document, textarea, events, clicks } = fixture({ blank: true, bank: true });
        const reading = readCourse(document);
        assert.deepEqual(reading.questions[0].options, ["A. blue"]);
        await assert.rejects(() => fillAndAdvance(document, reading, [{ id: "blank_1:1", text: "unknown" }]), /词库选项/);
        assert.equal(textarea.value, "");
        assert.deepEqual(await fillAndAdvance(document, reading, [{ id: "blank_1:1", text: "A" }]), { count: 1, advanced: true });
        assert.equal(textarea.readOnly, true);
        assert.equal(textarea.value, "A. blue");
        assert.deepEqual(events, ["focus", "native-choice"]);
        assert.deepEqual(clicks, ["next"]);
    } finally {
        if (oldFocusEvent) globalThis.FocusEvent = oldFocusEvent;
        else delete globalThis.FocusEvent;
    }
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

test("fills complete answers before clicking the native next control", async () => {
    const { document, textarea, clicks, events } = fixture();
    const reading = readCourse(document);
    await assert.rejects(() => fillAndAdvance(document, reading, []), /不一致/);
    assert.equal(textarea.value, "");
    assert.deepEqual(await fillAndAdvance(document, reading, [{ id: "warmingup_1", text: "An answer." }]), { count: 1, advanced: true });
    assert.equal(textarea.value, "An answer.");
    assert.deepEqual(events, ["input", "change"]);
    assert.deepEqual(clicks, ["next"]);
    await assert.rejects(() => fillAndAdvance(document, reading, [{ id: "warmingup_1", text: "A duplicate." }]), /已变化/);
    assert.deepEqual(clicks, ["next"]);
});
test("skips an observed vocabulary list once and keeps question pages", () => {
    const words = fixture({ question: false, vocabulary: true });
    assert.equal(skipReadingPage(words.document), "course-page");
    assert.equal(skipReadingPage(words.document, "course-page"), undefined);
    assert.deepEqual(words.clicks, ["next"]);
    const question = fixture({ vocabulary: true });
    assert.equal(skipReadingPage(question.document), undefined);
    assert.deepEqual(question.clicks, []);
});
test("skips a known article view while retaining an article with a question", () => {
    const reading = fixture({ question: false, article: true });
    assert.equal(skipReadingPage(reading.document), "course-page");
    assert.deepEqual(reading.clicks, ["next"]);
    const exercise = fixture({ article: true });
    assert.equal(skipReadingPage(exercise.document), undefined);
    assert.deepEqual(exercise.clicks, []);
});
test("advances through a read-along article and keeps pages with listening questions", () => {
    const article = fixture({ question: false, article: true, playback: true });
    advanceEmptyPage(article.document, "course-page");
    assert.equal(skipReadingPage(article.document), "course-page");
    assert.deepEqual(article.clicks, ["next", "next"]);

    const listening = fixture({ article: true, playback: true, blank: true });
    const unknown = fixture({ question: false, article: true, playback: true, unknown: true });
    for (const exercise of [listening, unknown]) {
        assert.equal(readCourse(exercise.document).canAdvance, false);
        assert.equal(skipReadingPage(exercise.document), undefined);
        assert.deepEqual(exercise.clicks, []);
    }
});
for (const ordering of [false, true]) test(ordering
    ? "orders statements from an unnumbered story and rejects duplicate positions before writing"
    : "matches statements to numbered paragraphs and permits reuse in the native picker", async () => {
    const { document, clicks } = fixture({ question: false, submit: true, accept: true });
    const page = document.querySelectorAll('[data-controltype="pagecontrol"]')[0];
    const rendered = { ownerDocument: document, closest: () => null, getClientRects: () => [{}] };
    const textNode = (textContent) => ({ cloneNode: () => ({ textContent, querySelectorAll: () => [] }) });
    const controls = ["A.", "B."].map((label) => {
        const field = { ...rendered, value: "", readOnly: true, getClientRects: () => [] };
        const marker = { ...textNode(label), nextElementSibling: textNode("A statement about the first paragraph.") };
        const trigger = { ...rendered, click: () => { current = { label, field }; } };
        const control = {
            ...rendered, dataset: { id: "match_" + label }, matches: () => true,
            querySelectorAll: () => [field],
            querySelector: (selector) => selector.includes("matching_click") ? trigger : marker,
        };
        return { field, control };
    });
    let current;
    const choices = [1, 2].map((n) => ({
        ...rendered, querySelector: () => textNode("Para. " + n), querySelectorAll: () => [],
        click: () => { current.field.value = "Para. " + n; clicks.push("pick " + n); },
    }));
    const menu = {
        querySelectorAll: () => choices,
        parentElement: { querySelector: () => textNode(current.label + " Statement") },
    };
    const queryAll = page.querySelectorAll;
    page.querySelector = (selector) => selector === "#ulPart3Options" ? menu : undefined;
    page.querySelectorAll = (selector) => {
        if (selector === '[data-controltype="filling"]') return controls.map(({ control }) => control);
        if (selector === ".direction" && ordering) {
            return [textNode("The sentences are scrambled. Reorder them based on the sequence of the text.")];
        }
        if (selector === ".part3submited .block_content .p > div") {
            if (ordering) return [textNode("The story starts here."), textNode("The story finishes here.")];
            return [textNode("Para. 1 First paragraph."), textNode("Para. 2 Second paragraph.")];
        }
        return queryAll(selector);
    };
    const reading = readCourse(document);
    assert.match(reading.context, ordering ? /The story finishes here/ : /Para\. 2 Second paragraph/);
    assert.equal(reading.questions[0].prompt, "A. A statement about the first paragraph.");
    assert.equal(reading.questions[0].kind, ordering ? "ordering" : "paragraph");
    assert.deepEqual(reading.questions[0].options, ["1", "2"]);
    const answers = reading.questions.map(({ id }, index) => ({ id, text: ordering ? String(index + 1) : "1" }));
    if (ordering) {
        await assert.rejects(fillAndAdvance(document, reading, answers.map((answer) => ({ ...answer, text: "1" }))), /顺序号.*重复/);
        assert.deepEqual(clicks, []);
    }
    await assert.rejects(fillAndAdvance(document, reading, [answers[0], { ...answers[1], text: "3" }]), /不存在的段落/);
    assert.deepEqual(clicks, []);
    await fillAndAdvance(document, reading, answers);
    assert.deepEqual(controls.map(({ field }) => field.value), ["Para. 1", ordering ? "Para. 2" : "Para. 1"]);
    assert.deepEqual(clicks, ["pick 1", ordering ? "pick 2" : "pick 1", "submit", "next"]);
});
test("uses the original submit control before advancing an exercise page", async () => {
    const { document, textarea, clicks } = fixture({ blank: true, submit: true, accept: true });
    const reading = readCourse(document);
    await assert.rejects(() => fillAndAdvance(document, reading, []), /不一致/);
    assert.deepEqual(clicks, []);
    await fillAndAdvance(document, reading, [{ id: "blank_1:1", text: "blue" }]);
    assert.equal(textarea.value, "blue");
    assert.deepEqual(clicks, ["submit", "next"]);
});
test("checks for an in-unit next button after submission unlocks navigation", async () => {
    const answers = [{ id: "blank_1:1", text: "blue" }];
    const unlocked = fixture({ blank: true, submit: true, accept: true, nextAvailable: (clicks) => clicks.includes("submit") });
    const end = fixture({ blank: true, submit: true, accept: true, nextAvailable: false });
    for (const [page, advanced] of [[unlocked, true], [end, false]]) {
        const reading = readCourse(page.document);
        assert.equal(reading.hasNext, false);
        assert.deepEqual(await fillAndAdvance(page.document, reading, answers), { count: 1, advanced });
        assert.deepEqual(page.clicks, advanced ? ["submit", "next"] : ["submit"]);
    }
});
test("resumes from a saved warm-up whose receipt only shows the last answer time", async () => {
    const { document, textarea, clicks } = fixture({ submit: true, savedLabel: "最新答题时间：2026-12-23 14:42:18" });
    textarea.value = "An existing answer.";
    assert.deepEqual(await fillAndAdvance(document, readCourse(document), []), { count: 0, advanced: true });
    assert.deepEqual(clicks, ["next"]);
});
test("confirms either course submit prompt and advances only after its receipt", async () => {
    const previousObserver = globalThis.MutationObserver;
    let check;
    globalThis.MutationObserver = class {
        constructor(callback) { check = callback; }
        observe() {}
        disconnect() {}
    };
    try {
        for (const confirm of [
            { message: "习题答案只能提交一次，您确定现在提交吗？", button: "是" },
            { message: "您确定现在提交吗？", button: "确定" },
        ]) {
            const { document, clicks } = fixture({ blank: true, submit: true, confirm });
            const running = fillAndAdvance(document, readCourse(document), [{ id: "blank_1:1", text: "blue" }]);
            assert.deepEqual(clicks, ["submit", "confirm"]);
            check();
            await running;
            assert.deepEqual(clicks, ["submit", "confirm", "next"]);
        }
    } finally {
        if (previousObserver) globalThis.MutationObserver = previousObserver;
        else delete globalThis.MutationObserver;
    }
});
test("limits the course adapter to matching WE Learn courseware", () => {
    const source = "https://centercourseware.sflep.com/Intercultural%20Communication-An%20Integrated%20English%20Course%202/unit_01/main2.html";
    assert.equal(isInterculturalCourse(new URL(source)), true);
    assert.equal(isInterculturalCourse(new URL(source.replace("sflep.com", "example.com"))), false);
});

test("enters the first available entry of the next numbered unit only at the unit boundary", () => {
    const lesson = (id, unit, locked = false) => ({ id, unit, link: { closest: () => locked ? {} : null } });
    const start = lesson("u1-intro", "Unit 1 Living Interculturally");
    const end = lesson("u1-last", start.unit);
    const next = lesson("u2-intro", "Unit 2 Embracing Values");
    const last = lesson("u2-last", next.unit);
    const lessons = [start, end, next, last];
    assert.throws(() => nextUnitEntry(lessons, start.id), /还有课件/);
    assert.equal(nextUnitEntry(lessons, end.id), next);
    assert.equal(nextUnitEntry(lessons, last.id), null);
    assert.throws(() => nextUnitEntry(lessons, "other-course"), /未确认/);
    assert.throws(() => nextUnitEntry([start, end, lesson(next.id, next.unit, true), last], end.id), /不可用/);
    assert.equal(nextUnitEntry([start, end, lesson("u3-intro", "Unit 3 Visualizing Culture")], end.id), null);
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
