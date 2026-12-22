// Runs in Chrome’s isolated content-script world, where extension APIs are available.
const script = document.createElement("script");
script.src = chrome.runtime.getURL("index.js");
script.className = "injected-js";
document.documentElement.appendChild(script);
