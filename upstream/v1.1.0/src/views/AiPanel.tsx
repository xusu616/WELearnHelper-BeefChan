import { useEffect, useRef, useState } from "react";
import { Rnd } from "react-rnd";
import { animated, config, useSpring } from "@react-spring/web";
import Close from "@icon-park/react/es/icons/Close";
import { MenuButton } from "./components/MenuButton";

export function AiPanel() {
    const [url, setUrl] = useState("");
    const [size, setSize] = useState({ width: Math.min(540, window.innerWidth - 32), height: 320 });
    const [position, setPosition] = useState({ x: Math.max(16, window.innerWidth - 570), y: 32 });
    const frame = useRef<HTMLIFrameElement>(null);
    const lastContentHeight = useRef(0);
    const [open, setOpen] = useState(false);
    const [display, setDisplay] = useState(false);
    const openRef = useRef(open);
    openRef.current = open;
    const spring = useSpring({
        opacity: open ? 1 : 0,
        scale: open ? 1 : 0,
        config: config.wobbly,
        onRest: () => { if (!openRef.current) setDisplay(false); },
    });

    useEffect(() => {
        const show = (event: Event) => {
            const source = (event as CustomEvent<string>).detail;
            if (typeof source !== "string" ||
                !/^chrome-extension:\/\/[a-p]{32}\/ai\.html\?tab=\d+&embedded=1$/.test(source)) return;
            setUrl(source);
            setDisplay(true);
            setOpen(true);
        };
        window.addEventListener("welearn-ai-window", show);
        return () => window.removeEventListener("welearn-ai-window", show);
    }, []);

    useEffect(() => {
        if (!url) return;
        const fit = () => {
            const contentHeight = lastContentHeight.current;
            if (!contentHeight) return;
            const headerHeight = frame.current?.previousElementSibling?.getBoundingClientRect().height ?? 58;
            const height = Math.min(contentHeight + headerHeight + 2, window.innerHeight - 32);
            setSize((current) => ({ width: Math.min(current.width, window.innerWidth - 32), height }));
            setPosition((current) => ({
                x: Math.max(16, Math.min(current.x, window.innerWidth - Math.min(size.width, window.innerWidth - 32) - 16)),
                y: Math.max(16, Math.min(current.y, window.innerHeight - height - 16)),
            }));
        };
        const receive = (event: MessageEvent) => {
            if (event.source !== frame.current?.contentWindow || event.origin !== new URL(url).origin ||
                event.data?.type !== "welearn-ai-height") return;
            const height = event.data.height;
            if (!Number.isFinite(height) || height <= 0) return;
            lastContentHeight.current = height;
            fit();
        };
        window.addEventListener("message", receive);
        window.addEventListener("resize", fit);
        return () => {
            window.removeEventListener("message", receive);
            window.removeEventListener("resize", fit);
        };
    }, [url, size.width]);

    if (!url) return null;

    return (
        <Rnd
            size={size}
            position={position}
            onDragStop={(_event, data) => setPosition({ x: data.x, y: data.y })}
            onResizeStop={(_event, _direction, element, _delta, point) => {
                setSize({ width: element.offsetWidth, height: element.offsetHeight });
                setPosition(point);
            }}
            minWidth={Math.min(350, window.innerWidth - 32)}
            maxWidth="calc(100vw - 32px)"
            minHeight={220}
            maxHeight="calc(100vh - 32px)"
            bounds="window"
            dragHandleClassName="welearn-ai-heading"
            cancel="button,iframe"
            style={{ zIndex: 2147482100, display: display ? "block" : "none", pointerEvents: open ? "auto" : "none" }}
        >
            <animated.section id="welearn-ai-window" aria-label="AI 答题悬浮窗" style={{
                ...spring, display: "flex", flexDirection: "column", height: "100%",
                background: "#fff", border: "1px solid #dce5ec", borderRadius: 16,
                boxShadow: "0 16px 52px rgba(32,55,75,.16),0 2px 8px rgba(32,55,75,.05)",
                overflow: "hidden", transformOrigin: "top right",
            }}>
                <header className="welearn-ai-heading" style={{
                    display: "flex", justifyContent: "space-between", alignItems: "center",
                    padding: "14px 16px", color: "#182c3c", cursor: "grab", borderBottom: "1px solid #e0e7ee",
                }}>
                    <strong style={{ fontSize: 16 }}>AI 答题</strong>
                    <MenuButton type="button" aria-label="收起 AI 答题" onClick={() => setOpen(false)}>
                        <Close size="22" fill="#b94444" />
                    </MenuButton>
                </header>
                <iframe ref={frame} id="welearn-ai-frame" title="AI 答题" src={url} style={{
                    width: "100%", flex: 1, minHeight: 0, border: 0, background: "#f2f6f8",
                }} />
            </animated.section>
        </Rnd>
    );
}
