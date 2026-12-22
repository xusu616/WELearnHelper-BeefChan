const COURSE_DIRECTORY = "Intercultural Communication-An Integrated English Course 2";
const LONG_QUESTION = '[data-controltype="fillinglong"]';
const NEXT_BUTTON = 'footer .menubuttonbar > div.nextcmd[data-id="nextcmd"]';

export interface CourseQuestion {
    id: string;
    prompt: string;
    filled: boolean;
}

export interface CourseReading {
    pageId: string;
    context: string;
    questions: CourseQuestion[];
    canAdvance: boolean;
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

export function readCourse(document: Document): CourseReading {
    const page = activePage(document);
    const inputs = Array.from(page.querySelectorAll<HTMLElement>(LONG_QUESTION)).filter(rendered);
    const fields = inputs.map((control) => {
        const id = control.dataset.id;
        const field = control.querySelector("textarea");
        const prompt = control.parentElement?.innerText.trim();
        if (!id || !field || !rendered(field) || !prompt) {
            throw new Error("当前长文本题尚未加载完整。");
        }
        return { id, prompt, filled: field.value.trim().length > 0 };
    });
    if (new Set(fields.map(({ id }) => id)).size !== fields.length) {
        throw new Error("当前页有重复的题目编号，请手动处理。");
    }

    const context = [...new Set(inputs.map((question) => question.closest<HTMLElement>(".block_content")))]
        .flatMap((block) => block ? Array.from(block.querySelectorAll<HTMLElement>(".script_content")) : [])
        // Script is a collapsible transcript attached to this question block.
        .map((script) => (script.textContent ?? "").replace(/\s+/g, " ").trim())
        .filter((text) => /[A-Za-z]/.test(text))
        .join("\n\n");
    // Limit next-step detection to an explicitly rendered lesson with no answer widgets.
    const interactive = Array.from(page.querySelectorAll<HTMLElement>(
        'input:not([type="hidden"]),textarea,select,[contenteditable="true"],[data-controltype]',
    )).some((element) => {
        const type = element.dataset.controltype;
        return rendered(element) && (element.matches("input,textarea,select,[contenteditable]") ||
            !["group", "video", "audio", "toggle", "showdialog", "none"].includes(type ?? ""));
    });
    return { pageId: page.dataset.id!, context, questions: fields,
        canAdvance: fields.length === 0 && (!interactive || readingPage(page)) && Boolean(nextControl(document)) };
}

export function advanceEmptyPage(document: Document, expectedPage: string): void {
    const reading = readCourse(document);
    if (reading.pageId !== expectedPage || !reading.canAdvance) {
        throw new Error("当前页已变化，或有题目需要处理。请重新读取。");
    }
    nextControl(document)!.click();
}

export function fillCourse(document: Document, expected: CourseReading, answers: Answer[]): number {
    const reading = readCourse(document);
    if (JSON.stringify(reading.questions) !== JSON.stringify(expected.questions) ||
        reading.pageId !== expected.pageId || reading.context !== expected.context) {
        throw new Error("课件或作答状态已变化，请重新读取。");
    }
    const page = activePage(document);
    const writes = answers.map(({ id, text }) => {
        const control = Array.from(page.querySelectorAll<HTMLElement>(LONG_QUESTION))
            .find((element) => element.dataset.id === id && rendered(element));
        const field = control?.querySelector("textarea");
        if (!field || field.disabled || field.readOnly || field.value.trim() || !text.trim()) {
            throw new Error("有答案无法写入空白输入框，请重新读取。");
        }
        return { field, text };
    });
    // Use the native textarea and its input/change events, as a learner would.
    for (const { field, text } of writes) {
        field.value = text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return writes.length;
}

export function fillAndAdvance(document: Document, expected: CourseReading, answers: Answer[]): number {
    const next = nextControl(document);
    if (!next) throw new Error("当前课件的下节按钮不可用。");
    const pending = expected.questions.filter((question) => !question.filled);
    if (!expected.questions.length || answers.length !== pending.length ||
        pending.some((question) => answers.filter((answer) => answer.id === question.id).length !== 1)) {
        throw new Error("答案与当前页的空白题不一致。");
    }
    const count = fillCourse(document, expected, answers);
    const reading = readCourse(document);
    if (reading.pageId !== expected.pageId || reading.questions.some((question) => !question.filled) ||
        nextControl(document) !== next) {
        throw new Error("填写后课件状态已变化，请重新读取。");
    }
    next.click();
    return count;
}
