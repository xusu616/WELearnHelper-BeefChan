import { advanceEmptyPage, fillCourse, isInterculturalCourse, readCourse } from "./course";

if (isInterculturalCourse(new URL(location.href))) {
    const extensionPage = chrome.runtime.getURL("ai.html");

    document.addEventListener("click", (event) => {
        if (event.isTrusted && event.target instanceof Element &&
            event.target.closest("#eocs-helper #welearn-open-ai")) {
            void chrome.runtime.sendMessage({ type: "welearn-open-ai" });
        }
    }, true);

    chrome.runtime.onMessage.addListener((message, sender, respond) => {
        if (sender.id !== chrome.runtime.id || sender.url?.split("?")[0] !== extensionPage) return;
        try {
            switch (message?.type) {
                case "welearn-ai-read":
                    respond({ value: readCourse(document) });
                    break;
                case "welearn-ai-fill":
                    respond({ value: fillCourse(document, message.reading, message.answers) });
                    break;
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
