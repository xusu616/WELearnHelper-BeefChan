import { isInterculturalCourse } from "../../../ai/course";
import { RequestMessagePayload } from "../request/types";
import { IExtensionMessage } from "./types";

async function handleContentMessage(
    message: IExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: any) => void,
) {
    const {
        payload: { url, init },
    } = message;

    const messageToContent: IExtensionMessage<RequestMessagePayload> = {
        extensionName: message.extensionName,
        sessionId: message.sessionId,
        sessionSource: "background",
        sessionTarget: "content",
        type: "request",
        payload: undefined as any,
    };

    try {
        const response = await fetch(url, init);

        messageToContent.payload = {
            // 只能发送jsonable的数据，Promise不行
            text: await response.text(),
            ok: response.ok,
        };
    } catch (error) {
        console.error(error);

        messageToContent.payload = {
            text: `fetch error: ${error}`,
            ok: false,
        };
    }

    console.log("[background] : messageToContent");
    console.log(messageToContent);

    sendResponse(messageToContent);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "welearn-open-ai" && sender.id === chrome.runtime.id &&
        sender.tab?.id !== undefined && sender.url && isInterculturalCourse(new URL(sender.url))) {
        const tabId = sender.tab.id;
        if (!message.restore) { sendResponse({ tabId }); return; }
        const key = "welearnAiRun:" + tabId;
        void chrome.storage.session.get(key).then((stored) => sendResponse(stored[key] ? { tabId } : null));
        return true;
    }
    if (message?.extensionName !== "eocs-helper" || message.type !== "request") return;
    handleContentMessage(message, sender, sendResponse);

    return true;
});


void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
chrome.action.onClicked.addListener((tab) => {
    if (tab.id !== undefined) {
        void chrome.tabs.sendMessage(tab.id, { type: "welearn-ai-open-window" });
    }
});

chrome.tabs.onRemoved.addListener((tabId) => {
    void chrome.storage.session.remove("welearnAiRun:" + tabId);
});
