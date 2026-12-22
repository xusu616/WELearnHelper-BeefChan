import { advanceEmptyPage, fillAndAdvance, isInterculturalCourse, readCourse } from "./course";

if (isInterculturalCourse(new URL(location.href))) {
    const extensionPage = chrome.runtime.getURL("ai.html");

    async function openWindow(): Promise<void> {
        const reply = await chrome.runtime.sendMessage({ type: "welearn-open-ai" });
        const url = extensionPage + "?tab=" + reply.tabId + "&embedded=1";
        window.dispatchEvent(new CustomEvent("welearn-ai-window", { detail: url }));
    }

    document.addEventListener("click", (event) => {
        if (event.target instanceof Element &&
            event.target.closest("#eocs-helper #welearn-open-ai")) {
            void openWindow();
        }
    }, true);

    chrome.runtime.onMessage.addListener((message, sender, respond) => {
        if (message?.type === "welearn-ai-open-window" && sender.id === chrome.runtime.id && !sender.tab) {
            void openWindow();
            return;
        }
        if (sender.id !== chrome.runtime.id || sender.url?.split("?")[0] !== extensionPage) return;
        try {
            switch (message?.type) {
                case "welearn-ai-read":
                    respond({ value: readCourse(document) });
                    break;
                case "welearn-ai-complete":
                    void fillAndAdvance(document, message.reading, message.answers).then(
                        (value) => respond({ value }),
                        (error) => respond({ error: error instanceof Error ? error.message : "课件提交失败。" }),
                    );
                    return true;
                case "welearn-ai-next":
                    advanceEmptyPage(document, message.pageId);
                    respond({ value: true });
                    break;
            }
        } catch (error) {
            respond({ error: error instanceof Error ? error.message : "课件操作失败。" });
        }
    });
}
