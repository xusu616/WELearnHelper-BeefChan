const COURSE_DIRECTORY = "Intercultural Communication-An Integrated English Course 2";
const BLANK_QUESTION = '[data-controltype="filling"]';
const LONG_QUESTION = '[data-controltype="fillinglong"]';
const NEXT_BUTTON = 'footer .menubuttonbar > div.nextcmd[data-id="nextcmd"]';

export interface CourseQuestion {
    id: string;
    prompt: string;
    filled: boolean;
    value?: string;
    kind?: "blank";
    options?: string[];
}

export interface CourseReading {
    pageId: string;
    context: string;
    questions: CourseQuestion[];
    canAdvance: boolean;
    hasNext: boolean;
}

export interface Answer {
    id: string;
    text: string;
}

export function isInterculturalCourse(url: URL): boolean {
    return url.origin === "https://centercourseware.sflep.com" &&
        url.pathname.split("/")[1] === encodeURIComponent(COURSE_DIRECTORY) &&
        /^\/unit_\d+\/main\d+\.html$/.test(url.pathname.replace(/^[^/]*\/[^/]*/, ""));
}

function rendered(element: HTMLElement): boolean {
    const computed = element.ownerDocument.defaultView!.getComputedStyle(element);
    return element.getClientRects().length > 0 && computed.visibility === "visible" &&
        !element.closest('[hidden],[aria-hidden="true"],[inert]');
}

function findActivePage(document: Document): HTMLElement | undefined {
    const pages = Array.from(document.querySelectorAll<HTMLElement>(
        '[data-controltype="pagecontrol"] > ul > li[data-controltype="page"][data-id]',
    ));
    const width = document.documentElement.clientWidth;
    const visible = pages.filter((page) => {
        const rect = page.getBoundingClientRect();
        // The player keeps off-screen slides mounted in a horizontal list.
        return rendered(page) && rect.left <= 1 && rect.right >= width - 1;
    });
    if (document.readyState !== "complete" || width <= 0 || visible.length !== 1) {
        return undefined;
    }
    return visible[0];
}

function activePage(document: Document): HTMLElement {
    const page = findActivePage(document);
    if (!page) throw new Error("课件尚未定位到唯一的当前页，请等切页完成再读取。");
    return page;
}

function readingPage(page: HTMLElement): boolean {
    const entries = Array.from(page.querySelectorAll<HTMLElement>(".wordslist > [data-controltype=gotoembeddedpage]"));
    const article = Array.from(page.querySelectorAll<HTMLElement>("article.textjustify"))
        .some((element) => rendered(element) && Boolean(element.querySelector(".text_writer")));
    const supportedControls = new Set(["group", "audio", "playmedia", "embeddedpagecontrol",
        "gotoembeddedpage", "showdialog", "container", "openclose", "mirrorcmd"]);
    const interactive = Array.from(page.querySelectorAll<HTMLElement>(
        "input:not([type=hidden]),textarea,select,[contenteditable=true],[data-controltype]",
    )).some((element) => rendered(element) &&
        (!element.dataset.controltype || !supportedControls.has(element.dataset.controltype)));
    return (entries.some(rendered) || article) && !interactive;
}

export function skipReadingPage(document: Document, previousPage?: string): string | undefined {
    const page = findActivePage(document);
    if (!page || page.dataset.id === previousPage || !readingPage(page)) return;
    const next = nextControl(document);
    if (!next) return;
    const id = page.dataset.id!;
    next.click();
    return id;
}

function nextControl(document: Document): HTMLElement | undefined {
    const controls = Array.from(document.querySelectorAll<HTMLElement>(NEXT_BUTTON))
        .filter((button) => rendered(button) && button.textContent?.trim() === "下节" &&
            !button.matches('.disabled,[disabled],[aria-disabled="true"]') &&
            document.defaultView!.getComputedStyle(button).pointerEvents !== "none");
    return controls.length === 1 ? controls[0] : undefined;
}

const TRANSLATION = ".immersive-translate-target-wrapper,.immersive-translate-target-inner";

function sourceText(element: HTMLElement, identifyBlanks = false): string {
    const copy = element.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(TRANSLATION + ",[data-itemtype=result],script,style").forEach((node) => node.remove());
    const indices = new Map<string, number>();
    copy.querySelectorAll("textarea,input").forEach((field, index) => {
        const id = identifyBlanks ? field.closest<HTMLElement>(BLANK_QUESTION)?.dataset.id : undefined;
        const counter = id ? (indices.get(id) ?? 0) + 1 : index + 1;
        if (id) indices.set(id, counter);
        field.replaceWith(element.ownerDocument.createTextNode("[blank " + (id ? id + ":" : "") + counter + "]"));
    });
    return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

function wordOptions(document: Document): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>("#ChooseSheet .ChooseSheet_cell > li"));
}

function courseFields(page: HTMLElement) {
    const fields = Array.from(page.querySelectorAll<HTMLElement>(LONG_QUESTION)).filter(rendered).map((control) => {
        const field = control.querySelector("textarea");
        if (!control.dataset.id || !field || !rendered(field)) throw new Error("当前长文本题尚未加载完整。");
        return { control, field: field as HTMLInputElement | HTMLTextAreaElement, id: control.dataset.id,
            prompt: control.parentElement!.innerText.trim(), kind: undefined as "blank" | undefined,
            options: undefined as string[] | undefined };
    });
    for (const control of Array.from(page.querySelectorAll<HTMLElement>(BLANK_QUESTION)).filter(rendered)) {
        const inputs = Array.from(control.querySelectorAll<HTMLInputElement>("input[data-itemtype=input]")).filter(rendered);
        if (!control.dataset.id || !inputs.length) throw new Error("当前填空题尚未加载完整。");
        const options = control.closest(".ChooseBox") ? wordOptions(page.ownerDocument).map((option) => sourceText(option)) : undefined;
        if (options && !options.length) throw new Error("当前填空题的词库尚未加载完整。");
        const prompt = sourceText(control);
        const standalone = Boolean(prompt.replace(/\[blank \d+\]/g, "").trim());
        for (const [index, field] of inputs.entries()) {
            const id = control.dataset.id + ":" + (index + 1);
            fields.push({ control, field, id,
                prompt: standalone ? prompt + " — Fill blank " + (index + 1) + "." : "Fill [blank " + id + "] in the passage.",
                kind: "blank", options });
        }
    }
    return fields;
}
export function readCourse(document: Document): CourseReading {
    const page = activePage(document);
    const inputs = courseFields(page);
    const fields: CourseQuestion[] = inputs.map(({ id, prompt, field, kind, options }) => ({
        id, prompt, filled: field.value.trim().length > 0, value: field.value,
        ...(kind ? { kind } : {}), ...(options ? { options } : {}),
    }));
    if (new Set(fields.map(({ id }) => id)).size !== fields.length) {
        throw new Error("当前页有重复的题目编号，请手动处理。");
    }

    const scriptContext = [...new Set(inputs.map(({ control }) => control.closest<HTMLElement>(".block_content")))]
        .flatMap((block) => block ? Array.from(block.querySelectorAll<HTMLElement>(".script_content")) : [])
        // Script is a collapsible transcript attached to this question block.
        .map((script) => (script.textContent ?? "").replace(/\s+/g, " ").trim())
        .filter((text) => /[A-Za-z]/.test(text))
        .join("\n\n");
    const directions = Array.from(page.querySelectorAll<HTMLElement>(".direction")).map((direction) => sourceText(direction)).join("\n");
    const reusable = document.querySelector("#ChooseSheet")?.hasAttribute("data-multi");
    const bank = fields.some((question) => question.options?.length)
        ? "Word bank (" + (reusable ? "options may repeat" : "use each option once") + "): " + wordOptions(document).map((option) => sourceText(option)).join("; ") : "";
    const passages = [...new Set(inputs.flatMap(({ control, kind }) => {
        const passage = kind === "blank" ? control.closest<HTMLElement>(".p.filling.choosebox_text") : null;
        return passage ? [passage] : [];
    }))].map((passage) => sourceText(passage, true)).join("\n");
    const context = [scriptContext, directions, passages, bank].filter(Boolean).join("\n\n");
    // Limit next-step detection to an explicitly rendered lesson with no answer widgets.
    const interactive = Array.from(page.querySelectorAll<HTMLElement>(
        'input:not([type="hidden"]),textarea,select,[contenteditable="true"],[data-controltype]',
    )).some((element) => {
        const type = element.dataset.controltype;
        return rendered(element) && (element.matches("input,textarea,select,[contenteditable]") ||
            !["group", "video", "audio", "toggle", "showdialog", "none"].includes(type ?? ""));
    });
    const hasNext = Boolean(nextControl(document));
    return { pageId: page.dataset.id!, context, questions: fields, hasNext,
        canAdvance: fields.length === 0 && (!interactive || readingPage(page)) && hasNext };
}

export function advanceEmptyPage(document: Document, expectedPage: string): void {
    const reading = readCourse(document);
    if (reading.pageId !== expectedPage || !reading.canAdvance) {
        throw new Error("当前页已变化，或有题目需要处理。请重新读取。");
    }
    nextControl(document)!.click();
}

function optionMatches(option: string, answer: string): boolean {
    const clean = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
    const label = /^([a-z])\s*\.\s*(.+)$/i.exec(clean(option));
    const proposed = clean(answer);
    if (!label) return clean(option) === proposed;
    if (proposed === label[2]) return true;
    const selection = /^([a-z])(?:\s*[.):]\s*(.*))?$/i.exec(proposed);
    return Boolean(selection && selection[1] === label[1] && (!selection[2] || selection[2] === label[2]));
}

export function fillCourse(document: Document, expected: CourseReading, answers: Answer[]): number {
    const reading = readCourse(document);
    if (JSON.stringify(reading.questions) !== JSON.stringify(expected.questions) ||
        reading.pageId !== expected.pageId || reading.context !== expected.context) {
        throw new Error("课件或作答状态已变化，请重新读取。");
    }
    const page = activePage(document);
    const current = courseFields(page);
    const writes = answers.map(({ id, text }) => {
        const item = current.find((candidate) => candidate.id === id);
        const field = item?.field;
        if (!item || !field || field.disabled || field.value.trim() || !text.trim() ||
            (field.readOnly && !item.options)) {
            throw new Error("有答案无法写入空白输入框，请重新读取。");
        }
        let option: HTMLElement | undefined;
        if (item.options) {
            const matches = wordOptions(document).filter((candidate) => optionMatches(sourceText(candidate), text));
            if (matches.length !== 1) throw new Error("第 " + (current.indexOf(item) + 1) + " 道题的 AI 答案没有匹配到唯一的词库选项。");
            option = matches[0];
        }
        return { field, text, option };
    });
    const selectedOptions = writes.flatMap((write) => write.option ? [write.option] : []);
    if (selectedOptions.length && !document.querySelector("#ChooseSheet")?.hasAttribute("data-multi")) {
        const used = current.filter((item) => item.field.value.trim()).map((item) => item.field.value);
        if (new Set(selectedOptions).size !== selectedOptions.length || selectedOptions.some((option) =>
            used.some((answer) => optionMatches(sourceText(option), answer)))) {
            throw new Error("词库选项重复或已被其他题目使用，请重新生成。");
        }
    }
    for (const { field, text, option } of writes) {
        if (option) {
            // The picker listens to focus; the AI iframe can retain browser focus.
            field.dispatchEvent(new FocusEvent("focus"));
            const index = document.querySelector("#ChooseSheet .currentIndex")?.textContent?.trim();
            if (index !== field.dataset.index) throw new Error("词库未定位到当前空格，请重新读取。");
            // The native picker reads textContent, so temporarily detach translated copies.
            const translated = Array.from(option.querySelectorAll<HTMLElement>(".immersive-translate-target-wrapper"))
                .filter((node) => !node.parentElement?.closest(".immersive-translate-target-wrapper"));
            const detached = translated.map((node) => {
                const placeholder = document.createComment("translation");
                node.replaceWith(placeholder);
                return { node, placeholder };
            });
            try { option.click(); } finally {
                for (const { node, placeholder } of detached) placeholder.replaceWith(node);
            }
            if (!field.value.trim()) throw new Error("词库选项未写入课件，请重新读取。");
        } else {
            field.value = text;
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(new Event("change", { bubbles: true }));
        }
    }
    return writes.length;
}

function submitted(info: HTMLElement): boolean {
    const text = info.textContent?.trim() ?? "";
    return /(?:已提交|提交成功|答题正确率\s*[：:]\s*\d|提交次数\s*[：:]\s*[1-9])/.test(text) && !/(?:未提交|失败)/.test(text);
}

function submitConfirmation(document: Document, expected: string): HTMLElement | undefined {
    const buttons = Array.from(document.querySelectorAll<HTMLElement>(".layui-layer-dialog")).flatMap((dialog) => {
        const message = dialog.querySelector(".layui-layer-content")?.textContent?.trim() ?? "";
        const button = dialog.querySelector<HTMLElement>(".layui-layer-btn0");
        return rendered(dialog) && (message === expected || message.includes("提交")) &&
            button && rendered(button) && /^(是|确定|确认)$/.test(button.textContent?.trim() ?? "") ? [button] : [];
    });
    return buttons.length === 1 ? buttons[0] : undefined;
}

function waitForSubmission(page: HTMLElement, info: HTMLElement, confirmation: string | undefined, signal?: AbortSignal): Promise<void> {
    if (submitted(info)) return Promise.resolve();
    const document = page.ownerDocument;
    const expected = confirmation?.trim() || "您确定现在提交吗？";
    return new Promise((resolve, reject) => {
        let confirmed = false;
        const observer = new MutationObserver(check);
        const timer = setTimeout(() => finish(new Error("尚未确认课件已保存答案，已停留在当前节。")), 10000);
        const abort = () => finish(new Error("已停止连续答题。"));
        function finish(error?: Error) {
            clearTimeout(timer);
            observer.disconnect();
            signal?.removeEventListener("abort", abort);
            if (error) reject(error);
            else resolve();
        }
        function check() {
            if (signal?.aborted) return abort();
            if (page.contains(info) && submitted(info)) return finish();
            if (confirmed) return;
            const yes = submitConfirmation(document, expected);
            if (!yes) return;
            confirmed = true;
            yes.click();
        }
        observer.observe(document.body, { childList: true, subtree: true, characterData: true,
            attributes: true, attributeFilter: ["style", "class", "hidden"] });
        signal?.addEventListener("abort", abort, { once: true });
        check();
    });
}

export async function fillAndAdvance(document: Document, expected: CourseReading, answers: Answer[], signal?: AbortSignal): Promise<number> {
    signal?.throwIfAborted();
    const next = nextControl(document);
    const pending = expected.questions.filter((question) => !question.filled);
    if (!expected.questions.length || answers.length !== pending.length ||
        pending.some((question) => answers.filter((answer) => answer.id === question.id).length !== 1)) {
        throw new Error("答案与当前页的空白题不一致。");
    }
    const page = activePage(document);
    const submits = Array.from(page.querySelectorAll<HTMLElement>('[data-controltype="submit"]'));
    const receipts = Array.from(page.querySelectorAll<HTMLElement>('[data-controltype="submitinfo"]'));
    if (submits.length > 1 || (submits.length && receipts.length !== 1)) {
        throw new Error("无法确定本节唯一的提交按钮和提交状态。");
    }
    const submit = submits[0];
    const receipt = receipts[0];
    const alreadySubmitted = receipt && submitted(receipt);
    if (submit && !alreadySubmitted && (!rendered(submit) ||
        submit.matches('.disabled,[disabled],[aria-disabled="true"],[data-disabled="1"]'))) {
        throw new Error("当前课件的提交按钮不可用。");
    }
    if (alreadySubmitted && answers.length) throw new Error("本节已有提交记录，无法填写剩余空格。");
    const count = fillCourse(document, expected, answers);
    const reading = readCourse(document);
    if (reading.pageId !== expected.pageId || reading.questions.some((question) => !question.filled) ||
        nextControl(document) !== next) {
        throw new Error("填写后课件状态已变化，请重新读取。");
    }
    if (submit && !alreadySubmitted) {
        const confirm = submit.dataset.confirm?.trim() || "您确定现在提交吗？";
        if (!submitConfirmation(document, confirm)) submit.click();
        await waitForSubmission(page, receipt, confirm, signal);
    }
    signal?.throwIfAborted();
    if (activePage(document) !== page || nextControl(document) !== next) {
        throw new Error("课件已切换，请重新读取。");
    }
    next?.click();
    return count;
}
