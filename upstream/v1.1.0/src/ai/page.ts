import type { Answer, CourseCompletion, CourseReading } from "./course";
import { listModels, normalizeBase, PROVIDER_KEY, suggestAnswers } from "./provider";
import type { Provider } from "./provider";

const parameters = new URL(location.href).searchParams;
const tabId = Number(parameters.get("tab"));
if (parameters.get("embedded") === "1") document.body.classList.add("embedded");
const form = document.querySelector<HTMLFormElement>("#provider")!;
const base = document.querySelector<HTMLInputElement>("#base")!;
const key = document.querySelector<HTMLInputElement>("#key")!;
const choices = document.querySelector<HTMLDivElement>("#models")!;
const fetchModels = document.querySelector<HTMLButtonElement>("#load-models")!;
const model = document.querySelector<HTMLSelectElement>("#model")!;
const read = document.querySelector<HTMLButtonElement>("#read")!;
const ask = document.querySelector<HTMLButtonElement>("#ask")!;
const stop = document.querySelector<HTMLButtonElement>("#stop")!;
const advanceEmptyKey = "welearnAiAdvanceEmpty";
const runKey = "welearnAiRun:" + tabId;
let running: AbortController | undefined;
const advanceEmpty = document.querySelector<HTMLInputElement>("#advance-empty")!;
const next = document.querySelector<HTMLButtonElement>("#next")!;
const results = document.querySelector<HTMLDivElement>("#results")!;
const status = document.querySelector<HTMLParagraphElement>("#status")!;

let saved: Provider | undefined;
let catalog: { base: string; key: string; models: string[] } | undefined;
let reading: CourseReading | undefined;
let answers: Answer[] = [];

function showStatus(message: string, error = false): void {
    status.textContent = message;
    status.dataset.error = String(error);
}

function updateActions(): void {
    read.disabled = tabId <= 0 || !Number.isInteger(tabId);
    ask.disabled = !saved?.enabled.includes(model.value);
    stop.hidden = !running;
    next.hidden = reading?.canAdvance !== true;
}

function renderModels(models: string[], enabled: string[]): void {
    const selected = new Set(enabled);
    choices.replaceChildren(...models.map((id) => {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "checkbox";
        input.value = id;
        input.checked = selected.has(id);
        label.append(input, document.createTextNode(id));
        return label;
    }));
}

function renderReading(): void {
    const answerById = new Map(answers.map((answer) => [answer.id, answer.text]));
    results.replaceChildren(...(reading?.questions ?? []).map((question) => {
        const item = document.createElement("article");
        const prompt = document.createElement("strong");
        prompt.textContent = question.prompt;
        item.append(prompt);
        const answer = answerById.get(question.id);
        if (answer || question.filled) {
            const paragraph = document.createElement("p");
            paragraph.textContent = answer ?? "已有答案";
            item.append(paragraph);
        }
        return item;
    }));
}

async function interact<T>(message: object, options: chrome.tabs.MessageSendOptions = {}): Promise<T> {
    const reply = await chrome.tabs.sendMessage(tabId, message, options) as { value?: T; error?: string } | undefined;
    if (reply?.error) throw new Error(reply.error);
    if (reply?.value === undefined) throw new Error("请从已打开的 WE Learn 课件启动 AI 助手。");
    return reply.value;
}

async function run(operation: () => Promise<void>): Promise<void> {
    const controls = Array.from(document.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>(
        "input,button,select",
    ));
    controls.forEach((control) => { control.disabled = control !== stop; });
    try {
        await operation();
    } catch (error) {
        const message = error instanceof Error ? error.message : "操作失败。";
        showStatus(/Receiving end does not exist/.test(message)
            ? "请打开受支持的 WE Learn 课件，刷新后从课件里的「AI 答题」进入。"
            : message, true);
    } finally {
        controls.forEach((control) => control.disabled = false);
        updateActions();
    }
}

function readProviderFields() {
    const url = normalizeBase(base.value);
    return { base: url.href, key: key.value.trim(),
        permission: { origins: [url.protocol + "//" + url.hostname + "/*"] } };
}

fetchModels.addEventListener("click", () => void run(async () => {
    const provider = readProviderFields();
    if (!(await chrome.permissions.request(provider.permission))) {
        throw new Error("未授权访问模型接口。");
    }
    showStatus("正在读取模型列表…");
    const models = await listModels(provider);
    const sameProvider = catalog?.base === provider.base && catalog.key === provider.key;
    const checked = sameProvider ? selectedModels() : [];
    catalog = { base: provider.base, key: provider.key, models };
    renderModels(models, checked);
    showStatus("读取到 " + models.length + " 个模型，请勾选后保存。");
}));

function selectedModels(): string[] {
    return Array.from(choices.querySelectorAll<HTMLInputElement>("input:checked")).map((input) => input.value);
}

form.addEventListener("submit", (event) => {
    event.preventDefault();
    void run(async () => {
        const provider = readProviderFields();
        if (!catalog || catalog.base !== provider.base || catalog.key !== provider.key) {
            throw new Error("接口地址或密钥已修改，请重新读取模型列表。");
        }
        const enabled = selectedModels();
        if (!enabled.length) throw new Error("请至少勾选一个模型。");
        const active = enabled.includes(model.value) ? model.value : enabled[0];
        saved = { base: provider.base, key: provider.key, available: catalog.models, enabled, model: active };
        await chrome.storage.local.set({ [PROVIDER_KEY]: saved });
        renderActiveModels(saved);
        showStatus("模型设置已保存。");
    });
});

function renderActiveModels(provider: Provider): void {
    model.replaceChildren(...provider.enabled.map((id) => new Option(id, id)));
    model.value = provider.model;
}

read.addEventListener("click", () => void run(async () => {
    const shouldAdvance = advanceEmpty.checked;
    answers = [];
    reading = undefined;
    renderReading();
    showStatus("正在读取当前课件页…");
    reading = await interact<CourseReading>({ type: "welearn-ai-read" });
    if (reading.canAdvance && shouldAdvance) {
        await interact({ type: "welearn-ai-next", pageId: reading.pageId });
        reading = undefined;
        showStatus("当前页无作答控件，已点击下节。");
        return;
    }
    renderReading();
    showStatus(reading.questions.length ? "已读取 " + reading.questions.length + " 道题。"
        : reading.canAdvance ? "当前页无作答控件，可以进入下节。" : "当前页没有已适配的题目。");
}));

async function waitForCoursePage(signal: AbortSignal, previous?: string, target?: string): Promise<CourseReading> {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
        signal.throwIfAborted();
        try {
            const current = await interact<CourseReading>({ type: "welearn-ai-read" });
            if (current.pageId !== previous && (!target || current.pageId === target)) return current;
        } catch (error) {
            if (!(error instanceof Error) || !/切页完成|Receiving end does not exist|message port closed/i.test(error.message)) throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
    }
    throw new Error("课件未进入预期页面，连续答题已停止。");
}

type RunSettings = { model: string; advanceEmpty: boolean };

async function answerCourse(provider: Provider, settings: RunSettings, signal: AbortSignal) {
    showStatus("正在读取当前课件页…");
    let current = await waitForCoursePage(signal);
    while (!signal.aborted) {
        reading = current;
        answers = [];
        renderReading();
        let advanced = current.hasNext;
        if (current.questions.length === 0) {
            if (!current.questionFree || !settings.advanceEmpty) {
                showStatus(current.questionFree ? "已停在无题页。" : "当前页没有已适配的题目，连续答题已停止。");
                return;
            }
            if (current.hasNext) await interact({ type: "welearn-ai-next", pageId: current.pageId });
        } else {
            if (current.questions.some((question) => !question.filled)) {
                const pending = current.questions.filter((question) => !question.filled);
                showStatus(pending.every((question) => question.kind === "audio-tf")
                    ? "音频判断题按设置全部选择 F。"
                    : "正在生成 " + pending.length + " 道题的答案…");
                answers = await suggestAnswers({ ...provider, model: settings.model }, current, signal);
                renderReading();
            }
            signal.throwIfAborted();
            showStatus("正在填写并确认提交…");
            const completed = await interact<CourseCompletion>({ type: "welearn-ai-complete", reading: current, answers });
            advanced = completed.advanced;
            const { count } = completed;
            showStatus("本节已处理 " + count + " 道空白题。");
        }
        signal.throwIfAborted();
        let target: string | undefined;
        if (advanced) {
            showStatus("等待下一节加载…");
        } else {
            const next = await interact<{ pageId: string; unit: string } | null>(
                { type: "welearn-ai-next-unit", pageId: current.pageId }, { frameId: 0 },
            );
            if (!next) {
                showStatus("已到课程末尾，连续答题结束。");
                return;
            }
            target = next.pageId;
            showStatus("正在进入 " + next.unit + "…");
        }
        current = await waitForCoursePage(signal, current.pageId, target);
    }
}

function start(settings: RunSettings, restore: boolean): void {
    const provider = saved;
    if (!provider?.enabled.includes(settings.model) || running || !tabId) return;
    const controller = new AbortController();
    running = controller;
    stop.hidden = false;
    void run(async () => {
        try {
            await navigator.locks.request(runKey, { signal: controller.signal }, async () => {
                if (restore) {
                    const cached = await chrome.storage.session.get(runKey);
                    if (!cached[runKey]) return;
                } else {
                    await chrome.storage.session.set({ [runKey]: settings });
                }
                try {
                    await answerCourse(provider, settings, controller.signal);
                } finally {
                    await chrome.storage.session.remove(runKey);
                }
            });
        } catch (error) {
            if (!controller.signal.aborted) throw error;
            showStatus("已停止连续答题。");
        } finally {
            running = undefined;
        }
    });
}

ask.addEventListener("click", () => start({ model: model.value, advanceEmpty: advanceEmpty.checked }, false));
stop.addEventListener("click", () => {
    running?.abort();
    void chrome.storage.session.remove(runKey);
    void interact({ type: "welearn-ai-stop" }).catch(() => {});
});

advanceEmpty.addEventListener("change", () => {
    void chrome.storage.local.set({ [advanceEmptyKey]: advanceEmpty.checked });
});

next.addEventListener("click", () => void run(async () => {
    await interact({ type: "welearn-ai-next", pageId: reading?.pageId });
    reading = undefined;
    answers = [];
    renderReading();
    showStatus("已点击下节。待课件加载后重新读取。");
}));

void run(async () => {
    const stored = await chrome.storage.local.get([PROVIDER_KEY, advanceEmptyKey]);
    advanceEmpty.checked = stored[advanceEmptyKey] !== false;
    saved = stored[PROVIDER_KEY] as Provider | undefined;
    if (!saved) { document.querySelector<HTMLDetailsElement>("#model-settings")!.open = true; return; }
    base.value = saved.base;
    key.value = saved.key;
    catalog = { base: saved.base, key: saved.key, models: saved.available };
    renderModels(saved.available, saved.enabled);
    renderActiveModels(saved);
    const active = (await chrome.storage.session.get(runKey))[runKey] as RunSettings | undefined;
    if (active && parameters.get("embedded") === "1") {
        model.value = active.model;
        setTimeout(() => start(active, true), 0);
    }
});

if (parameters.get("embedded") === "1") {
    const main = document.querySelector("main")!;
    const reportSize = () => {
        window.parent.postMessage({ type: "welearn-ai-height", height: Math.ceil(main.getBoundingClientRect().height) },
            "https://centercourseware.sflep.com");
    };
    new ResizeObserver(reportSize).observe(main);
    reportSize();
}
