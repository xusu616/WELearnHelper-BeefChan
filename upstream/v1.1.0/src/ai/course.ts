const COURSE_DIRECTORY = "Intercultural Communication-An Integrated English Course 2";
const BLANK_QUESTION = '[data-controltype="filling"]';
const LONG_QUESTION = '[data-controltype="fillinglong"]';
const CHOICE_QUESTION = '[data-controltype="choice"]';
const PARAGRAPH_QUESTION = BLANK_QUESTION + ".matching_subject";
const PARAGRAPH_MENU = "#ulPart3Options";
const NEXT_BUTTON = 'footer .menubuttonbar > div.nextcmd[data-id="nextcmd"]';

export interface CourseQuestion {
    id: string;
    prompt: string;
    filled: boolean;
    value?: string;
    kind?: "blank" | "paragraph" | "choice" | "ordering" | "audio-tf";
    options?: string[];
}

export interface CourseReading {
    pageId: string;
    context: string;
    questions: CourseQuestion[];
    canAdvance: boolean;
    hasNext: boolean;
    questionFree: boolean;
}

export interface Answer {
    id: string;
    text: string;
}

export interface CourseCompletion {
    count: number;
    advanced: boolean;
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

const PASSIVE_CONTROLS = new Set(["group", "video", "audio", "playmedia", "toggle", "showdialog", "none"]);
const READING_CONTROLS = new Set([...PASSIVE_CONTROLS, "embeddedpagecontrol",
    "gotoembeddedpage", "container", "openclose", "mirrorcmd"]);
const ANSWER_FIELDS = 'input:not([type="hidden"]),textarea,select,[contenteditable="true"]';

function hasExerciseControls(page: HTMLElement, passiveControls: ReadonlySet<string>): boolean {
    return Array.from(page.querySelectorAll<HTMLElement>(ANSWER_FIELDS + ",[data-controltype]"))
        .some((element) => rendered(element) && (element.matches(ANSWER_FIELDS) ||
            !passiveControls.has(element.dataset.controltype ?? "")));
}

function readingPage(page: HTMLElement): boolean {
    const entries = Array.from(page.querySelectorAll<HTMLElement>(".wordslist > [data-controltype=gotoembeddedpage]"));
    const article = Array.from(page.querySelectorAll<HTMLElement>("article.textjustify"))
        .some((element) => rendered(element) && Boolean(element.querySelector('.text_writer,[data-controltype="playmedia"]')));
    return (entries.some(rendered) || article) && !hasExerciseControls(page, READING_CONTROLS);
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
            !button.matches('.disabled,[disabled],[aria-disabled="true"],[data-disabled="1"]') &&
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

function paragraphNumber(text: string): string | undefined {
    return /^(?:para(?:graph)?\.?\s*)?([1-9]\d*)\.?$/i.exec(text.trim())?.[1];
}

function paragraphOptions(menu: HTMLElement) {
    const options = Array.from(menu.querySelectorAll<HTMLElement>(":scope > li"), (element) => {
        const heading = element.querySelector<HTMLElement>("h5");
        return { element, number: heading && paragraphNumber(sourceText(heading)) };
    });
    if (!options.length || options.some(({ number }) => !number) ||
        new Set(options.map(({ number }) => number)).size !== options.length) {
        throw new Error("段落匹配题的选项尚未加载完整。");
    }
    return options as { element: HTMLElement; number: string }[];
}

type CourseField = Pick<CourseQuestion, "id" | "prompt" | "kind" | "options"> & {
    control: HTMLElement;
    field: HTMLInputElement | HTMLTextAreaElement;
    matching?: { menu: HTMLElement; trigger: HTMLElement; label: string };
};

function courseFields(page: HTMLElement) {
    const directions = Array.from(page.querySelectorAll<HTMLElement>(".direction"), (element) => sourceText(element)).join("\n");
    const ordering = /\breorder\b/i.test(directions) && /\b(sequence|order)\b/i.test(directions);
    const fields: CourseField[] = Array.from(page.querySelectorAll<HTMLElement>(LONG_QUESTION)).filter(rendered).map((control) => {
        const field = control.querySelector("textarea");
        if (!control.dataset.id || !field || !rendered(field)) throw new Error("当前长文本题尚未加载完整。");
        return { control, field, id: control.dataset.id, prompt: sourceText(control.parentElement!) };
    });
    for (const control of Array.from(page.querySelectorAll<HTMLElement>(BLANK_QUESTION)).filter(rendered)) {
        const inputs = Array.from(control.querySelectorAll<HTMLInputElement>("input[data-itemtype=input]"));
        if (!control.dataset.id) throw new Error("当前填空题尚未加载完整。");
        if (control.matches(PARAGRAPH_QUESTION)) {
            const menu = page.querySelector<HTMLElement>(PARAGRAPH_MENU);
            const trigger = control.querySelector<HTMLElement>('[data-itemtype="matching_click"]');
            const marker = control.querySelector<HTMLElement>('[data-itemtype="sn"]');
            const label = marker && sourceText(marker);
            const statement = marker?.nextElementSibling as HTMLElement | undefined;
            if (!menu || !trigger || !rendered(trigger) || !label || !statement || inputs.length !== 1) {
                throw new Error("当前段落匹配题尚未加载完整。");
            }
            fields.push({ control, field: inputs[0], id: control.dataset.id + ":1",
                prompt: label + " " + sourceText(statement), kind: ordering ? "ordering" : "paragraph",
                options: paragraphOptions(menu).map(({ number }) => number), matching: { menu, trigger, label } });
            continue;
        }
        const visibleInputs = inputs.filter(rendered);
        if (!visibleInputs.length) throw new Error("当前填空题尚未加载完整。");
        const options = control.closest(".ChooseBox") ? wordOptions(page.ownerDocument).map((option) => sourceText(option)) : undefined;
        if (options && !options.length) throw new Error("当前填空题的词库尚未加载完整。");
        const prompt = sourceText(control);
        const standalone = Boolean(prompt.replace(/\[blank \d+\]/g, "").trim());
        for (const [index, field] of visibleInputs.entries()) {
            const id = control.dataset.id + ":" + (index + 1);
            fields.push({ control, field, id,
                prompt: standalone ? prompt + " — Fill blank " + (index + 1) + "." : "Fill [blank " + id + "] in the passage.",
                kind: "blank", options });
        }
    }
    return fields;
}

function courseChoices(page: HTMLElement) {
    const audio = page.querySelectorAll('audio,[data-controltype="audio"]').length > 0;
    const listening = Array.from(page.querySelectorAll<HTMLElement>(".direction"))
        .some((element) => /\blisten\b/i.test(sourceText(element)));
    return Array.from(page.querySelectorAll<HTMLElement>(CHOICE_QUESTION)).filter(rendered).map((control) => {
        const stem = control.querySelector<HTMLElement>('[data-itemtype="stem"]');
        const options = Array.from(control.querySelectorAll<HTMLElement>('[data-itemtype="options"] > li'));
        const selected = options.filter((option) => option.hasAttribute("data-choiced"));
        if (!control.dataset.id || !stem || options.length < 2 || selected.length > 1 ||
            control.hasAttribute("data-multi")) {
            throw new Error("当前单选题结构尚未适配或未加载完整。");
        }
        const labels = options.map((option) => sourceText(option));
        const trueFalse = labels.length === 2 && labels.includes("T") && labels.includes("F");
        if (!trueFalse && labels.some((label) => !/^[A-Z]\.\s*\S/i.test(label))) {
            throw new Error("当前单选题的选项编号未加载完整。");
        }
        const targets = Array.from(stem.querySelectorAll<HTMLElement>("span,u,em,strong"))
            .filter((element) => !element.closest(TRANSLATION))
            .map((element) => sourceText(element)).filter(Boolean);
        const prompt = sourceText(stem) + (targets.length ? "\nMarked words: " + [...new Set(targets)].join(", ") : "");
        const value = selected.length ? /^[A-Z]/i.exec(sourceText(selected[0]))![0].toUpperCase() : "";
        const question: CourseQuestion = { id: control.dataset.id, prompt,
            kind: trueFalse && audio && listening ? "audio-tf" : "choice",
            options: labels, filled: Boolean(value), value };
        return { control, options, question };
    });
}

export function readCourse(document: Document): CourseReading {
    const page = activePage(document);
    const inputs = courseFields(page);
    const choices = courseChoices(page);
    const fields: CourseQuestion[] = inputs.map(({ id, prompt, field, kind, options }) => ({
        id, prompt, filled: field.value.trim().length > 0, value: field.value,
        ...(kind ? { kind } : {}), ...(options ? { options } : {}),
    }));
    fields.push(...choices.map(({ question }) => question));
    if (new Set(fields.map(({ id }) => id)).size !== fields.length) {
        throw new Error("当前页有重复的题目编号，请手动处理。");
    }

    const controls = [...inputs, ...choices];
    const scriptContext = [...new Set(controls.map(({ control }) => control.closest<HTMLElement>(".block_content")))]
        .flatMap((block) => block ? Array.from(block.querySelectorAll<HTMLElement>(".script_content")) : [])
        // Script is a collapsible transcript attached to this question block.
        .map((script) => sourceText(script))
        .filter((text) => /[A-Za-z]/.test(text))
        .join("\n\n");
    const directions = Array.from(page.querySelectorAll<HTMLElement>(".direction")).map((direction) => sourceText(direction)).join("\n");
    const reusable = document.querySelector("#ChooseSheet")?.hasAttribute("data-multi");
    const bank = fields.some((question) => question.kind === "blank" && question.options?.length)
        ? "Word bank (" + (reusable ? "options may repeat" : "use each option once") + "): " + wordOptions(document).map((option) => sourceText(option)).join("; ") : "";
    const matching = fields.filter((question) => question.kind === "paragraph" || question.kind === "ordering");
    const numbered = matching.length ? Array.from(page.querySelectorAll<HTMLElement>(".part3submited .block_content .p > div"),
        (paragraph) => sourceText(paragraph)) : [];
    const paragraphLabels = new Set(numbered.map((paragraph) => /^Para\.\s*(\d+)\b/i.exec(paragraph)?.[1]));
    if (matching.some((question) => question.kind === "paragraph" && question.options?.some((number) => !paragraphLabels.has(number)))) {
        throw new Error("段落匹配题的编号正文尚未加载完整。");
    }
    if (matching.some((question) => question.kind === "ordering") && !numbered.some(Boolean)) {
        throw new Error("排序题的故事正文尚未加载完整。");
    }
    const passages = [...new Set(inputs.flatMap(({ control, kind }) => {
        const passage = kind === "blank" ? control.closest<HTMLElement>(".p.filling.choosebox_text") : null;
        return passage ? [passage] : [];
    }))].map((passage) => sourceText(passage, true)).join("\n");
    const context = [scriptContext, directions, numbered.join("\n"), passages, bank].filter(Boolean).join("\n\n");
    const hasNext = Boolean(nextControl(document));
    const questionFree = fields.length === 0 && (!hasExerciseControls(page, PASSIVE_CONTROLS) || readingPage(page));
    return { pageId: page.dataset.id!, context, questions: fields, hasNext, questionFree,
        canAdvance: hasNext && questionFree };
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

function clickOption(option: HTMLElement): void {
    // Native pickers read textContent, including any translation markup added by other extensions.
    const translated = Array.from(option.querySelectorAll<HTMLElement>(".immersive-translate-target-wrapper"))
        .filter((node) => !node.parentElement?.closest(".immersive-translate-target-wrapper"));
    const detached = translated.map((node) => {
        const placeholder = option.ownerDocument.createComment("translation");
        node.replaceWith(placeholder);
        return { node, placeholder };
    });
    try { option.click(); } finally {
        for (const { node, placeholder } of detached) placeholder.replaceWith(node);
    }
}

export function fillCourse(document: Document, expected: CourseReading, answers: Answer[]): number {
    const reading = readCourse(document);
    if (JSON.stringify(reading.questions) !== JSON.stringify(expected.questions) ||
        reading.pageId !== expected.pageId || reading.context !== expected.context) {
        throw new Error("课件或作答状态已变化，请重新读取。");
    }
    const page = activePage(document);
    const current = courseFields(page);
    const choices = courseChoices(page);
    const ordering = current.filter(({ kind }) => kind === "ordering");
    if (ordering.length) {
        const positions = ordering.flatMap(({ id, field }) => {
            const answer = answers.find((candidate) => candidate.id === id);
            const value = answer ? answer.text : field.value;
            return value.trim() ? [paragraphNumber(value)] : [];
        });
        if (positions.some((position) => !position) || new Set(positions).size !== positions.length) {
            throw new Error("排序题的顺序号无效或重复，请重新生成。");
        }
    }
    const choiceWrites = answers.filter(({ id }) => choices.some(({ question }) => question.id === id)).map(({ id, text }) => {
        const choice = choices.find(({ question }) => question.id === id)!;
        const matches = choice.options.filter((option) => optionMatches(sourceText(option), text));
        if (choice.question.filled || matches.length !== 1 ||
            choice.control.matches('.disabled,[disabled],[aria-disabled="true"],[data-disabled="1"]')) {
            throw new Error("AI 答案未匹配到唯一可选的单选题选项。");
        }
        return { choice, option: matches[0] };
    });
    const writes = answers.filter(({ id }) => !choices.some(({ question }) => question.id === id)).map(({ id, text }) => {
        const item = current.find((candidate) => candidate.id === id);
        const field = item?.field;
        if (!item || !field || field.disabled || field.value.trim() || !text.trim() ||
            (field.readOnly && !item.options)) {
            throw new Error("有答案无法写入空白输入框，请重新读取。");
        }
        const { matching } = item;
        if (matching) {
            const number = paragraphNumber(text);
            const option = paragraphOptions(matching.menu).find((candidate) => candidate.number === number);
            if (!option) throw new Error("AI 返回了不存在的段落编号，请重新生成。");
            return { field, text, paragraph: { ...matching, ...option } };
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
    for (const { choice, option } of choiceWrites) {
        clickOption(option);
        const selected = choice.options.filter((candidate) => candidate.hasAttribute("data-choiced"));
        if (selected.length !== 1 || selected[0] !== option) {
            throw new Error("单选题的选择未写入课件，请重新读取。");
        }
    }
    for (const { field, text, option, paragraph } of writes) {
        if (paragraph) {
            paragraph.trigger.click();
            const title = paragraph.menu.parentElement?.querySelector<HTMLElement>("h6.unit_test_answersheet_tit");
            if (!title || !sourceText(title).startsWith(paragraph.label + " ") || !rendered(paragraph.element)) {
                throw new Error("段落选单未定位到当前陈述，请重新读取。");
            }
            clickOption(paragraph.element);
            if (paragraphNumber(field.value) !== paragraph.number) {
                throw new Error("段落编号未写入当前陈述，请重新读取。");
            }
        } else if (option) {
            // The picker listens to focus; the AI iframe can retain browser focus.
            field.dispatchEvent(new FocusEvent("focus"));
            const index = document.querySelector("#ChooseSheet .currentIndex")?.textContent?.trim();
            if (index !== field.dataset.index) throw new Error("词库未定位到当前空格，请重新读取。");
            clickOption(option);
            if (!field.value.trim()) throw new Error("词库选项未写入课件，请重新读取。");
        } else {
            field.value = text;
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(new Event("change", { bubbles: true }));
        }
    }
    if (writes.some(({ paragraph }) => paragraph)) {
        const close = page.querySelector<HTMLElement>("#ChooseSheetClose");
        if (close && rendered(close)) close.click();
    }
    return writes.length + choiceWrites.length;
}

function submitted(info: HTMLElement): boolean {
    const text = info.textContent?.trim() ?? "";
    const hasReceipt = /(?:已提交|提交成功|答题正确率\s*[：:]\s*\d|提交次数\s*[：:]\s*[1-9])/.test(text) ||
        /最新答题时间\s*[：:]\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}/.test(text);
    return hasReceipt && !/(?:未提交|失败)/.test(text);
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

export async function fillAndAdvance(document: Document, expected: CourseReading, answers: Answer[], signal?: AbortSignal): Promise<CourseCompletion> {
    signal?.throwIfAborted();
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
    if (activePage(document) !== page || reading.questions.some((question) => !question.filled)) {
        throw new Error("填写后课件状态已变化，请重新读取。");
    }
    if (submit && !alreadySubmitted) {
        const confirm = submit.dataset.confirm?.trim() || "您确定现在提交吗？";
        if (!submitConfirmation(document, confirm)) submit.click();
        await waitForSubmission(page, receipt, confirm, signal);
    }
    signal?.throwIfAborted();
    if (activePage(document) !== page) {
        throw new Error("课件已切换，请重新读取。");
    }
    const next = nextControl(document);
    next?.click();
    return { count, advanced: Boolean(next) };
}
