import { deepEqual, doesNotMatch, equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const dist = process.argv[2] ?? fileURLToPath(new URL("../upstream/v1.1.0/dist", import.meta.url));
const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const pageScript = readFileSync(join(dist, "index.js"), "utf8");
const loader = readFileSync(join(dist, "inject.js"), "utf8");

equal(manifest.content_scripts.flatMap(({ js }) => js).includes("inject.js"), true);
doesNotMatch(pageScript, /\.getURL\s*\(\s*["']index\.js["']/, "The page script must not try to inject itself.");

const inserted = [];
runInNewContext(loader, {
    chrome: { runtime: { getURL: (file) => `chrome-extension://test-id/${file}` } },
    document: {
        createElement: (tagName) => ({ tagName }),
        documentElement: { appendChild: (element) => inserted.push(element) },
    },
});
deepEqual(inserted.map(({ tagName, src }) => ({ tagName, src })), [{
    tagName: "script",
    src: "chrome-extension://test-id/index.js",
}]);
console.log("Extension loader and page startup boundary verified.");
